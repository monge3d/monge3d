// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <string>
#include <vector>

#include "assembly_support.hpp"
#include "drawing_model.hpp"

using namespace assembled;

namespace {

// A block on the origin with a flat-bottomed blind hole from its top, its drawing on an A3 sheet at
// 1:1 with a front view whose origin is at `at`.
struct Part {
  Session session{"test"};
  std::uint32_t part = 0;
  std::uint32_t doc = 0;
  std::uint32_t sheet = 0;
  std::uint32_t front = 0;

  Part(double dx, double dy, double dz, double holeDiameter, double holeDepth, std::array<double, 2> at) {
    part = blockPart(session, "part", dx, dy, dz);
    if (holeDiameter > 0.0) {
      const Json hole = {{"points", {{{"type", "point"}, {"at", {dx / 2.0, dy / 2.0, dz}}}}}, {"diameter", holeDiameter}, {"depthLimit", "value"},
                         {"depth", holeDepth},                                               {"tipAngle", 0.0},        {"direction", "normalToFace"}};
      REQUIRE(errorOf(call(session, "feature.add", {{"doc", part}, {"type", "hole"}, {"params", hole}})).empty());
    }
    const Json created = call(session, "drawing.create", {{"part", part}});
    REQUIRE(errorOf(created).empty());
    doc = created["doc"].get<std::uint32_t>();
    sheet = created["sheet"].get<std::uint32_t>();
    front = ok("drawingView.add", {{"sheet", sheet}, {"orientation", "front"}, {"origin", {at[0], at[1]}}})["id"].get<std::uint32_t>();
  }

  Json run(const std::string& method, Json params) {
    params["doc"] = doc;
    return call(session, method, params);
  }
  Json ok(const std::string& method, Json params) {
    Json result = run(method, std::move(params));
    INFO(method << " " << result.dump().substr(0, 400));
    REQUIRE(errorOf(result).empty());
    return result;
  }
  Json state() { return call(session, "doc.state", {{"doc", doc}}); }
  Json view(std::uint32_t id) {
    const Json all = state();
    for (const Json& one : all["drawing"]["views"]) {
      if (one["id"] == id) {
        return one;
      }
    }
    FAIL("no view " << id);
    return {};
  }
};

struct Curves {
  int count = 0;
  double length = 0.0;
};

Curves hiddenOf(const Json& laid) {
  Curves found;
  for (const auto& [category, curves] : laid["curves"].items()) {
    if (category.starts_with("hidden")) {
      for (const Json& curve : curves) {
        ++found.count;
        found.length += curve["length"].get<double>();
      }
    }
  }
  return found;
}

std::vector<std::string> textsOf(const Json& laid) {
  std::vector<std::string> texts;
  for (const Json& item : laid["items"]) {
    if (item["kind"] == "text") {
      texts.push_back(item["text"].get<std::string>());
    }
  }
  return texts;
}

bool contains(const std::vector<std::string>& list, const std::string& wanted) { return std::find(list.begin(), list.end(), wanted) != list.end(); }

double width(const Json& laid) { return laid["bounds"]["max"][0].get<double>() - laid["bounds"]["min"][0].get<double>(); }

double totalArea(const Json& laid) {
  double area = 0.0;
  for (const Json& region : laid["regions"]) {
    area += region["area"].get<double>();
  }
  return area;
}

// The straight lines of a laid view that run upright at x on the sheet.
std::vector<Json> uprightAt(const Json& laid, double x) {
  std::vector<Json> found;
  for (const Json& curve : laid["curves"]["visibleSharp"]) {
    if (curve["type"] == "line" && std::abs(curve["start"][0].get<double>() - x) < 1e-6 && std::abs(curve["end"][0].get<double>() - x) < 1e-6) {
      found.push_back({{"source", curve["source"]}});
    }
  }
  return found;
}

std::string exported(Session& session, std::uint32_t doc, std::uint32_t sheet, std::uint32_t format) {
  protocol::Writer body;
  body.u32(doc);
  body.u32(sheet);
  body.u32(format);
  std::uint16_t status = 0;
  const auto response = exchange(session, std::move(body), protocol::Opcode::ExportDrawing, status);
  REQUIRE(status == 0);
  protocol::Reader reader{std::span<const std::byte>(response).subspan(8)};
  const auto bytes = reader.array<char>();
  return {bytes.begin(), bytes.end()};
}

int countOf(const std::string& text, const std::string& wanted) {
  int count = 0;
  for (std::size_t at = text.find(wanted); at != std::string::npos; at = text.find(wanted, at + 1)) {
    ++count;
  }
  return count;
}

}  // namespace

TEST_CASE("view settings draw hidden lines dashed, follow into the views made from it, and add the view and scale labels") {
  Part p(60.0, 40.0, 20.0, 10.0, 10.0, {100.0, 150.0});
  const auto right = p.ok("drawingView.add", {{"type", "projected"}, {"parent", p.front}, {"side", "right"}, {"distance", 80.0}})["id"].get<std::uint32_t>();
  REQUIRE(hiddenOf(p.ok("drawingView.curves", {{"id", p.front}})).count == 0);

  p.ok("drawingView.update", {{"id", p.front}, {"options", {{"hidden", true}}}});
  // The blind hole seen from the front: its two sides, 10 deep, and its flat bottom, 10 across.
  const Curves hidden = hiddenOf(p.ok("drawingView.curves", {{"id", p.front}}));
  REQUIRE(hidden.count == 3);
  REQUIRE_THAT(hidden.length, WithinAbs(30.0, 1e-6));
  // The projected view had the display of its parent: it follows.
  REQUIRE(p.view(right)["options"]["hidden"] == true);
  REQUIRE(hiddenOf(p.ok("drawingView.curves", {{"id", right}})).count == 3);
  // A child set otherwise keeps its own value; one that agrees with its parent follows it.
  p.ok("drawingView.update", {{"id", right}, {"options", {{"smooth", true}}}});
  REQUIRE(p.view(right)["options"]["hidden"] == true);
  p.ok("drawingView.update", {{"id", p.front}, {"options", {{"smooth", true}}}});
  p.ok("drawingView.update", {{"id", right}, {"options", {{"hidden", false}}}});
  p.ok("drawingView.update", {{"id", p.front}, {"options", {{"smooth", false}}}});
  REQUIRE(p.view(right)["options"]["smooth"] == false);
  p.ok("drawingView.update", {{"id", right}, {"options", {{"smooth", true}}}});
  p.ok("drawingView.update", {{"id", p.front}, {"options", {{"hidden", false}}}});
  REQUIRE(p.view(right)["options"]["hidden"] == false);
  REQUIRE(p.view(right)["options"]["smooth"] == true);
  p.ok("drawingView.update", {{"id", p.front}, {"options", {{"hidden", true}}}});

  REQUIRE(textsOf(p.ok("drawingView.curves", {{"id", p.front}})).empty());
  p.ok("drawingView.update", {{"id", p.front}, {"options", {{"label", true}, {"scaleLabel", true}}}});
  const auto texts = textsOf(p.ok("drawingView.curves", {{"id", p.front}}));
  REQUIRE(contains(texts, "FRONT@1"));
  REQUIRE(contains(texts, "SCALE 1:1"));
  REQUIRE(p.view(p.front)["options"]["hidden"] == true);

  // Hidden lines are thin and dashed in every export: ISO 128-2 type 02.1 on A3, 3 and 0.75.
  const std::string svg = exported(p.session, p.doc, p.sheet, 0);
  REQUIRE(svg.find("stroke-dasharray=\"3 0.75\"") != std::string::npos);
  REQUIRE(svg.find(">SCALE 1:1</text>") != std::string::npos);

  // Saved and opened again; a step of undo each; a bad option refused.
  const Json saved = call(p.session, "doc.save", {{"doc", p.doc}});
  Session other{"test"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  REQUIRE(errorOf(opened).empty());
  REQUIRE(call(other, "doc.state", {{"doc", opened["doc"]}})["drawing"] == p.state()["drawing"]);
  REQUIRE(errorOf(p.run("doc.undo", Json::object())).empty());
  REQUIRE_FALSE(p.view(p.front)["options"].contains("label"));
  const Json before = p.state();
  REQUIRE_FALSE(errorOf(p.run("drawingView.update", {{"id", p.front}, {"options", {{"label", "yes"}}}})).empty());
  REQUIRE_FALSE(errorOf(p.run("drawingView.update", {{"id", p.front}, {"options", {{"dashed", true}}}})).empty());
  REQUIRE(p.state() == before);
}

TEST_CASE("a view break shortens a 400 mm bar by the span taken away less its gap; a dimension across it still reads 400") {
  Part p(400.0, 30.0, 30.0, 0.0, 0.0, {10.0, 150.0});
  const auto below = p.ok("drawingView.add", {{"type", "projected"}, {"parent", p.front}, {"side", "below"}, {"distance", 60.0}})["id"].get<std::uint32_t>();
  const Json whole = p.ok("drawingView.curves", {{"id", p.front}});
  REQUIRE_THAT(width(whole), WithinAbs(400.0, 1e-6));
  const int paths = countOf(exported(p.session, p.doc, p.sheet, 0), "<path");

  p.ok("drawingView.update", {{"id", p.front}, {"breaks", Json::array({Json{{"direction", "horizontal"}, {"from", 100.0}, {"to", 300.0}}})}});
  REQUIRE(p.view(p.front)["breaks"] == Json::array({Json{{"direction", "horizontal"}, {"from", 100.0}, {"to", 300.0}, {"style", "zigzag"}, {"gap", 10.0}}}));
  const Json broken = p.ok("drawingView.curves", {{"id", p.front}});
  REQUIRE_THAT(width(broken), WithinAbs(400.0 - 200.0 + 10.0, 1e-6));
  // The long edges are cut at the break lines: on the sheet, they stop at x 110 and start again at 120.
  int pieces = 0;
  for (const Json& curve : broken["curves"]["visibleSharp"]) {
    const double x0 = std::min(curve["start"][0].get<double>(), curve["end"][0].get<double>());
    const double x1 = std::max(curve["start"][0].get<double>(), curve["end"][0].get<double>());
    REQUIRE((x1 <= 110.0 + 1e-6 || x0 >= 120.0 - 1e-6));
    pieces += std::abs(x1 - x0) > 1.0 ? 1 : 0;
  }
  REQUIRE(pieces == 4);
  // Two break lines, a straight thin line with a zigzag each, 10 apart.
  int lines = 0;
  for (const Json& item : broken["items"]) {
    if (item["kind"] == "polyline") {
      ++lines;
      REQUIRE(item["points"].size() == 6);
      REQUIRE_THAT(item["width"].get<double>(), WithinAbs(0.25, 1e-9));
    }
  }
  REQUIRE(lines == 2);
  // Propagated to the projected view below, which shares its horizontal axis.
  REQUIRE_THAT(width(p.ok("drawingView.curves", {{"id", below}})), WithinAbs(210.0, 1e-6));

  // A dimension from end to end: drawn across the break, it reads what the model measures.
  const auto ends = uprightAt(broken, 10.0);
  const auto others = uprightAt(broken, 220.0);
  REQUIRE(ends.size() == 1);
  REQUIRE(others.size() == 1);
  const auto dimension = p.ok("drawingDimension.add", {{"view", p.front}, {"references", {ends[0], others[0]}}, {"position", {150.0, 200.0}}, {"type", "horizontal"}})["id"];
  const Json list = p.ok("drawingDimension.list", Json::object());
  REQUIRE(list["dimensions"].size() == 1);
  const Json& laid = list["dimensions"][0];
  REQUIRE(laid["id"] == dimension);
  REQUIRE_THAT(laid["value"].get<double>(), WithinAbs(400.0, 1e-6));
  REQUIRE(laid["text"] == "400");
  REQUIRE_THAT(laid["position"][0].get<double>(), WithinAbs(150.0, 1e-6));

  // A freehand break line is a wave; the parent stops propagating; two breaks shorten twice.
  p.ok("drawingView.update", {{"id", p.front},
                              {"propagateBreaks", false},
                              {"breaks", Json::array({Json{{"direction", "horizontal"}, {"from", 50.0}, {"to", 150.0}, {"style", "freehand"}},
                                                      Json{{"direction", "horizontal"}, {"from", 250.0}, {"to", 350.0}, {"gap", 5.0}}})}});
  const Json twice = p.ok("drawingView.curves", {{"id", p.front}});
  REQUIRE_THAT(width(twice), WithinAbs(400.0 - 100.0 + 10.0 - 100.0 + 5.0, 1e-6));
  REQUIRE_THAT(width(p.ok("drawingView.curves", {{"id", below}})), WithinAbs(400.0, 1e-6));
  REQUIRE_THAT(p.ok("drawingDimension.list", Json::object())["dimensions"][0]["value"].get<double>(), WithinAbs(400.0, 1e-6));
  const std::string svg = exported(p.session, p.doc, p.sheet, 0);
  REQUIRE(countOf(svg, "<path") == paths + 4);
  REQUIRE(countOf(exported(p.session, p.doc, p.sheet, 2), "LWPOLYLINE") >= 4);

  // Saved and opened again, undone, redone.
  const Json saved = call(p.session, "doc.save", {{"doc", p.doc}});
  Session other{"test"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  REQUIRE(errorOf(opened).empty());
  const Json reopened = call(other, "drawingView.curves", {{"doc", opened["doc"]}, {"id", p.front}});
  REQUIRE(reopened["bounds"] == twice["bounds"]);
  REQUIRE(reopened["items"] == twice["items"]);
  const Json after = p.state();
  REQUIRE(errorOf(p.run("doc.undo", Json::object())).empty());
  REQUIRE(p.view(p.front)["breaks"].size() == 1);
  REQUIRE_FALSE(p.view(p.front).contains("propagateBreaks"));
  REQUIRE(errorOf(p.run("doc.redo", Json::object())).empty());
  REQUIRE(p.state()["drawing"] == after["drawing"]);
  p.ok("drawingView.update", {{"id", p.front}, {"breaks", Json::array()}});
  REQUIRE_FALSE(p.view(p.front).contains("breaks"));
  REQUIRE_THAT(width(p.ok("drawingView.curves", {{"id", p.front}})), WithinAbs(400.0, 1e-6));
}

TEST_CASE("view breaks a view cannot take are refused and change nothing") {
  Part p(400.0, 30.0, 30.0, 0.0, 0.0, {10.0, 150.0});
  const auto detail = p.ok("drawingView.add", {{"type", "detail"}, {"parent", p.front}, {"center", {20.0, 15.0}}, {"radius", 10.0}, {"origin", {300.0, 60.0}}})["id"];
  const Json before = p.state();
  const auto breaking = [](Json one) { return Json::array({std::move(one)}); };
  const std::vector<Json> refused{
      {{"id", detail}, {"breaks", breaking({{"direction", "horizontal"}, {"from", 100.0}, {"to", 300.0}})}},
      {{"id", p.front}, {"breaks", breaking({{"direction", "across"}, {"from", 100.0}, {"to", 300.0}})}},
      {{"id", p.front}, {"breaks", breaking({{"direction", "horizontal"}, {"from", 100.0}})}},
      {{"id", p.front}, {"breaks", breaking({{"direction", "horizontal"}, {"from", 100.0}, {"to", 300.0}, {"style", "wood"}})}},
      {{"id", p.front}, {"breaks", breaking({{"direction", "horizontal"}, {"from", 100.0}, {"to", 300.0}, {"gap", 0.0}})}},
      {{"id", p.front}, {"breaks", breaking({{"direction", "horizontal"}, {"from", -10.0}, {"to", 300.0}})}},
      {{"id", p.front}, {"breaks", breaking({{"direction", "horizontal"}, {"from", 100.0}, {"to", 105.0}})}},
      {{"id", p.front}, {"breaks", breaking({{"direction", "vertical"}, {"from", 5.0}, {"to", 40.0}})}},
      {{"id", p.front},
       {"breaks", Json::array({Json{{"direction", "horizontal"}, {"from", 100.0}, {"to", 200.0}}, Json{{"direction", "horizontal"}, {"from", 150.0}, {"to", 300.0}}})}},
      {{"id", p.front}, {"propagateBreaks", 1}},
  };
  for (const Json& params : refused) {
    INFO(params.dump());
    REQUIRE_FALSE(errorOf(p.run("drawingView.update", params)).empty());
  }
  REQUIRE(p.state() == before);
}

TEST_CASE("a break-out section opens a block over its blind hole down to the axis of the hole, hatched, its boundary drawn") {
  // 80 x 60 x 30, a hole 20 across and 20 deep from the middle of the top: hidden in the front view.
  Part p(80.0, 60.0, 30.0, 20.0, 20.0, {100.0, 150.0});
  const auto top = p.ok("drawingView.add", {{"sheet", p.sheet}, {"orientation", "top"}, {"origin", {250.0, 150.0}}})["id"].get<std::uint32_t>();
  // The rim of the hole, seen whole from above: its centre gives the depth, as base point.
  Json rim;
  const Json topCurves = p.ok("drawingView.curves", {{"id", top}});
  for (const Json& curve : topCurves["curves"]["visibleSharp"]) {
    if (curve["type"] == "circle" && std::abs(curve["radius"].get<double>() - 10.0) < 1e-6) {
      rim = curve["source"];
    }
  }
  REQUIRE(rim.is_object());
  const Json boundary = {{20.0, 5.0}, {60.0, 5.0}, {60.0, 35.0}, {20.0, 35.0}};
  const Json breakOut = {{"boundary", boundary}, {"depth", {{"source", rim}, {"point", "center"}}}};
  p.ok("drawingView.update", {{"id", p.front}, {"breakOuts", Json::array({breakOut})}});
  const Json stored = p.view(p.front)["breakOuts"][0];
  REQUIRE(stored["spline"] == false);
  REQUIRE(stored["reversed"] == false);
  // Seen from the front, the eye towards -y: the axis of the hole at y = 30 lies at -30.
  REQUIRE_THAT(stored["at"].get<double>(), WithinAbs(-30.0, 1e-9));

  const Json laid = p.ok("drawingView.curves", {{"id", p.front}});
  // The plane y = 30 inside x 20..60, z 5..30, less the hole, x 30..50, z 10..30.
  REQUIRE_THAT(totalArea(laid), WithinAbs(40.0 * 25.0 - 20.0 * 20.0, 1e-6));
  int hatch = 0;
  int boundaries = 0;
  for (const Json& item : laid["items"]) {
    hatch += item["layer"] == "HATCH" ? 1 : 0;
    if (item["kind"] == "polyline") {
      // The freehand line lies within the material: the part ends at z 30, the boundary drawn up to there.
      ++boundaries;
      REQUIRE_FALSE(item.value("closed", false));
      double length = 0.0;
      for (std::size_t k = 0; k < item["points"].size(); ++k) {
        REQUIRE(item["points"][k][1].get<double>() <= 180.0 + 1e-3);
        if (k > 0) {
          length += std::hypot(item["points"][k][0].get<double>() - item["points"][k - 1][0].get<double>(),
                               item["points"][k][1].get<double>() - item["points"][k - 1][1].get<double>());
        }
      }
      REQUIRE_THAT(length, WithinAbs(25.0 + 40.0 + 25.0, 1e-2));
    }
  }
  REQUIRE(hatch > 10);
  REQUIRE(boundaries == 1);
  // A detail of the break-out shows its boundary, cut at its circle.
  const auto detail = p.ok("drawingView.add", {{"type", "detail"}, {"parent", p.front}, {"center", {40.0, 5.0}}, {"radius", 8.0}, {"origin", {300.0, 60.0}}})["id"];
  const Json enlarged = p.ok("drawingView.curves", {{"id", detail}});
  int inCircle = 0;
  for (const Json& item : enlarged["items"]) {
    if (item["kind"] == "polyline") {
      ++inCircle;
      for (const Json& point : item["points"]) {
        REQUIRE(std::hypot(point[0].get<double>() - 300.0, point[1].get<double>() - 60.0) <= 16.0 + 1e-6);
      }
    }
  }
  REQUIRE(inCircle == 1);
  p.ok("drawingView.remove", {{"id", detail}});
  // The bottom of the hole, cut through its axis, is an edge of what the cut leaves: 20 long, dimensioned.
  Json bottom;
  for (const Json& curve : laid["curves"]["visibleSharp"]) {
    if (curve["type"] == "line" && std::abs(curve["start"][1].get<double>() - 160.0) < 1e-6 && std::abs(curve["end"][1].get<double>() - 160.0) < 1e-6 &&
        std::abs(curve["length"].get<double>() - 20.0) < 1e-6) {
      bottom = curve["source"];
    }
  }
  REQUIRE(bottom.is_object());
  p.ok("drawingDimension.add", {{"view", p.front}, {"references", {{{"source", bottom}}}}, {"position", {140.0, 120.0}}});
  REQUIRE_THAT(p.ok("drawingDimension.list", Json::object())["dimensions"][0]["value"].get<double>(), WithinAbs(20.0, 1e-6));

  // Exported: the boundary and the hatch in every format.
  const std::string svg = exported(p.session, p.doc, p.sheet, 0);
  REQUIRE(svg.find("<g id=\"HATCH\"") != std::string::npos);
  REQUIRE(exported(p.session, p.doc, p.sheet, 2).find("\nHATCH\n") != std::string::npos);
  REQUIRE_FALSE(exported(p.session, p.doc, p.sheet, 1).empty());

  // Edited: a spline through the same corners, reversed, a number for the depth. What lies behind the
  // plane is taken away: the face it leaves looks away from the eye, and nothing is hatched.
  p.ok("drawingView.update", {{"id", p.front}, {"breakOuts", Json::array({Json{{"boundary", boundary}, {"spline", true}, {"depth", -30.0}, {"reversed", true}}})}});
  const Json reversed = p.ok("drawingView.curves", {{"id", p.front}});
  REQUIRE(reversed["regions"].empty());
  bool spline = false;
  for (const Json& item : reversed["items"]) {
    REQUIRE(item["layer"] != "HATCH");
    spline = spline || (item["kind"] == "polyline" && item["points"].size() > 20);
  }
  REQUIRE(spline);

  // Saved, opened, undone; deleted.
  const Json saved = call(p.session, "doc.save", {{"doc", p.doc}});
  Session other{"test"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  REQUIRE(errorOf(opened).empty());
  REQUIRE(call(other, "drawingView.curves", {{"doc", opened["doc"]}, {"id", p.front}})["items"] == reversed["items"]);
  REQUIRE(errorOf(p.run("doc.undo", Json::object())).empty());
  REQUIRE_THAT(totalArea(p.ok("drawingView.curves", {{"id", p.front}})), WithinAbs(600.0, 1e-6));
  p.ok("drawingView.update", {{"id", p.front}, {"breakOuts", Json::array()}});
  REQUIRE_FALSE(p.view(p.front).contains("breakOuts"));
  REQUIRE_FALSE(p.ok("drawingView.curves", {{"id", p.front}}).contains("regions"));
}

TEST_CASE("break-out sections that take nothing away or are badly made are refused and change nothing") {
  Part p(80.0, 60.0, 30.0, 20.0, 20.0, {100.0, 150.0});
  const auto section =
      p.ok("drawingView.add", {{"type", "section"}, {"parent", p.front}, {"side", "right"}, {"distance", 120.0}, {"line", {{"points", {{40.0, 15.0}}}}}})["id"];
  const Json before = p.state();
  const Json square = {{20.0, 5.0}, {60.0, 5.0}, {60.0, 25.0}, {20.0, 25.0}};
  const auto with = [](const Json& id, Json breakOut) { return Json{{"id", id}, {"breakOuts", Json::array({std::move(breakOut)})}}; };
  Json missing = Json::object();
  missing["boundary"] = square;
  Json lost = {{"boundary", square}, {"depth", -30.0}};
  lost["depth"] = {{"source", {{"type", "edge"}, {"name", "nothing"}, {"body", "1"}}}, {"point", "center"}};
  const std::vector<Json> refused{
      with(section, {{"boundary", square}, {"depth", -30.0}}),
      with(p.front, {{"boundary", Json::array({Json::array({200.0, 5.0}), Json::array({260.0, 5.0}), Json::array({260.0, 25.0})})}, {"depth", -30.0}}),
      with(p.front, {{"boundary", square}, {"depth", 10.0}}),
      with(p.front, {{"boundary", Json::array({Json::array({20.0, 5.0}), Json::array({60.0, 25.0}), Json::array({60.0, 5.0}), Json::array({20.0, 25.0})})},
                     {"depth", -30.0}}),
      with(p.front, {{"boundary", Json::array({Json::array({20.0, 5.0}), Json::array({60.0, 5.0})})}, {"depth", -30.0}}),
      with(p.front, missing),
      with(p.front, lost),
      with(p.front, {{"boundary", square}, {"depth", -30.0}, {"colour", "red"}}),
  };
  for (const Json& params : refused) {
    INFO(params.dump());
    REQUIRE_FALSE(errorOf(p.run("drawingView.update", params)).empty());
  }
  REQUIRE(p.state() == before);
}

TEST_CASE("a break-out keeps the depth of an edge lost since, and a second one takes its depth on an edge of the first cut") {
  Part p(80.0, 60.0, 30.0, 20.0, 20.0, {100.0, 150.0});
  const auto top = p.ok("drawingView.add", {{"sheet", p.sheet}, {"orientation", "top"}, {"origin", {250.0, 150.0}}})["id"].get<std::uint32_t>();
  Json rim;
  const Json topCurves = p.ok("drawingView.curves", {{"id", top}});
  for (const Json& curve : topCurves["curves"]["visibleSharp"]) {
    if (curve["type"] == "circle" && std::abs(curve["radius"].get<double>() - 10.0) < 1e-6) {
      rim = curve["source"];
    }
  }
  REQUIRE(rim.is_object());
  const Json square = {{20.0, 5.0}, {60.0, 5.0}, {60.0, 35.0}, {20.0, 35.0}};
  const Json first = {{"boundary", square}, {"depth", {{"source", rim}, {"point", "center"}}}};
  p.ok("drawingView.update", {{"id", p.front}, {"breakOuts", Json::array({first})}});

  // A second break-out on the top view, its depth the bottom of the hole as the first cut shows it: z 10.
  Json bottom;
  const Json cut = p.ok("drawingView.curves", {{"id", p.front}});
  for (const Json& curve : cut["curves"]["visibleSharp"]) {
    if (curve["type"] == "line" && std::abs(curve["start"][1].get<double>() - 160.0) < 1e-6 && std::abs(curve["length"].get<double>() - 20.0) < 1e-6) {
      bottom = curve["source"];
    }
  }
  REQUIRE(bottom.is_object());
  REQUIRE(bottom.dump().find("section:cut:") != std::string::npos);
  const Json corner = {{5.0, 5.0}, {20.0, 5.0}, {20.0, 20.0}, {5.0, 20.0}};
  p.ok("drawingView.update", {{"id", top}, {"breakOuts", Json::array({Json{{"boundary", corner}, {"depth", {{"source", bottom}, {"point", "start"}}}}})}});
  REQUIRE_THAT(p.view(top)["breakOuts"][0]["at"].get<double>(), WithinAbs(10.0, 1e-9));
  REQUIRE_THAT(totalArea(p.ok("drawingView.curves", {{"id", top}})), WithinAbs(15.0 * 15.0, 1e-6));

  // The hole suppressed in the part: its rim is lost; the break-out keeps where it was found, and stays editable.
  REQUIRE(errorOf(call(p.session, "feature.suppress", {{"doc", p.part}, {"id", 2}, {"suppressed", true}})).empty());
  Json moved = first;
  moved["boundary"] = Json{{22.0, 5.0}, {58.0, 5.0}, {58.0, 35.0}, {22.0, 35.0}};
  p.ok("drawingView.update", {{"id", p.front}, {"breakOuts", Json::array({moved})}});
  REQUIRE_THAT(p.view(p.front)["breakOuts"][0]["at"].get<double>(), WithinAbs(-30.0, 1e-9));
  REQUIRE_THAT(totalArea(p.ok("drawingView.curves", {{"id", p.front}})), WithinAbs(36.0 * 25.0, 1e-6));
  // A new break-out on the lost edge is refused, and changes nothing.
  const Json before = p.state();
  REQUIRE_FALSE(errorOf(p.run("drawingView.update", {{"id", p.front}, {"breakOuts", Json::array({moved, first})}})).empty());
  REQUIRE(p.state() == before);
  // A source that is not an edge is refused.
  Json bad = first;
  bad["depth"]["source"] = {{"occurrence", {1}}};
  REQUIRE_FALSE(errorOf(p.run("drawingView.update", {{"id", p.front}, {"breakOuts", Json::array({bad})}})).empty());
  REQUIRE(p.state() == before);
}

TEST_CASE("a broken section view keeps its hatch out of the gap and its true areas; breaks across each other leave their gaps empty") {
  Part p(400.0, 30.0, 30.0, 0.0, 0.0, {10.0, 230.0});
  const auto section = p.ok("drawingView.add", {{"type", "section"}, {"parent", p.front}, {"side", "below"}, {"distance", 80.0}, {"line", {{"points", {{200.0, 15.0}}}}}})["id"].get<std::uint32_t>();
  const Json whole = p.ok("drawingView.curves", {{"id", section}});
  REQUIRE_THAT(totalArea(whole), WithinAbs(400.0 * 30.0, 1e-6));
  p.ok("drawingView.update", {{"id", section}, {"breaks", Json::array({Json{{"direction", "horizontal"}, {"from", 100.0}, {"to", 300.0}}})}});
  const Json broken = p.ok("drawingView.curves", {{"id", section}});
  REQUIRE_THAT(totalArea(broken), WithinAbs(400.0 * 30.0, 1e-6));
  REQUIRE(broken["regions"].size() == whole["regions"].size());
  // On the sheet the gap runs from x 110 to 120: no hatch line enters it.
  int hatch = 0;
  for (const Json& item : broken["items"]) {
    if (item["layer"] != "HATCH") {
      continue;
    }
    ++hatch;
    for (const Json& point : item["points"]) {
      const double x = point[0].get<double>();
      REQUIRE((x <= 110.0 + 1e-6 || x >= 120.0 - 1e-6));
    }
  }
  REQUIRE(hatch > 50);

  // A vertical break besides: each break line stops at the gap of the other.
  p.ok("drawingView.update", {{"id", p.front},
                              {"breaks", Json::array({Json{{"direction", "horizontal"}, {"from", 100.0}, {"to", 300.0}},
                                                      Json{{"direction", "vertical"}, {"from", 5.0}, {"to", 25.0}, {"gap", 5.0}}})}});
  const Json crossed = p.ok("drawingView.curves", {{"id", p.front}});
  int lines = 0;
  for (const Json& item : crossed["items"]) {
    if (item["kind"] != "polyline") {
      continue;
    }
    ++lines;
    for (const Json& point : item["points"]) {
      const double x = point[0].get<double>();
      const double y = point[1].get<double>();
      // Near the lines of the horizontal break, none in the vertical gap; near those of the vertical one, none in the horizontal gap.
      if (x > 107.0 && x < 123.0) {
        REQUIRE_FALSE((y > 235.0 + 1e-6 && y < 240.0 - 1e-6));
      }
      if (y > 234.0 && y < 241.0) {
        REQUIRE_FALSE((x > 110.0 + 1e-6 && x < 120.0 - 1e-6));
      }
    }
  }
  REQUIRE(lines == 8);
}

TEST_CASE("a change of scale or orientation that would leave a view break invalid is refused") {
  Part p(400.0, 30.0, 30.0, 0.0, 0.0, {10.0, 150.0});
  p.ok("drawingView.update", {{"id", p.front}, {"breaks", Json::array({Json{{"direction", "horizontal"}, {"from", 100.0}, {"to", 300.0}}})}});
  const Json before = p.state();
  // At 1:50 the 200 taken away are 4 on the sheet, less than the gap; seen from the right the view is 30 wide.
  REQUIRE(errorOf(p.run("drawingView.update", {{"id", p.front}, {"scale", "1:50"}})).find("invalid") != std::string::npos);
  REQUIRE_FALSE(errorOf(p.run("drawingView.update", {{"id", p.front}, {"orientation", "right"}})).empty());
  REQUIRE_FALSE(errorOf(p.run("sheet.update", {{"id", p.sheet}, {"scale", "1:50"}})).empty());
  REQUIRE(p.state() == before);
  p.ok("drawingView.update", {{"id", p.front}, {"scale", "1:2"}});
}
