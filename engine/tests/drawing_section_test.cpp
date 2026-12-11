// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

#include <array>
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <numbers>
#include <set>
#include <string>
#include <tuple>
#include <vector>

#include "assembly_support.hpp"
#include "drawing_model.hpp"

using namespace assembled;

namespace {

Json holeAt(double x, double y, double diameter) {
  return {{"points", {{{"type", "point"}, {"at", {x, y, 20.0}}}}}, {"diameter", diameter}, {"depthLimit", "throughBody"}, {"direction", "normalToFace"}};
}

// A block on the origin, 20 high, with holes through it; its drawing on an A3 sheet at 1:1 with a
// top view whose origin is at (100, 180).
struct Holed {
  Session session{"test"};
  std::uint32_t part = 0;
  std::uint32_t doc = 0;
  std::uint32_t sheet = 0;
  std::uint32_t top = 0;

  Holed(double dx, double dy, const std::vector<std::array<double, 3>>& holes) {
    part = blockPart(session, "holed", dx, dy, 20.0);
    for (const auto& [x, y, diameter] : holes) {
      REQUIRE(errorOf(call(session, "feature.add", {{"doc", part}, {"type", "hole"}, {"params", holeAt(x, y, diameter)}})).empty());
    }
    const Json created = call(session, "drawing.create", {{"part", part}});
    REQUIRE(errorOf(created).empty());
    doc = created["doc"].get<std::uint32_t>();
    sheet = created["sheet"].get<std::uint32_t>();
    top = ok("drawingView.add", {{"sheet", sheet}, {"orientation", "top"}, {"origin", {100.0, 180.0}}})["id"].get<std::uint32_t>();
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
  Json drawing() { return call(session, "doc.state", {{"doc", doc}})["drawing"]; }
  Json viewOf(std::uint32_t id) {
    const Json all = drawing();
    for (const Json& view : all["views"]) {
      if (view["id"] == id) {
        return view;
      }
    }
    FAIL("no view " << id);
    return {};
  }
};

double totalArea(const Json& laid) {
  double area = 0.0;
  for (const Json& region : laid["regions"]) {
    area += region["area"].get<double>();
  }
  return area;
}

struct Lines {
  int count = 0;
  double length = 0.0;
};

Lines itemsOn(const Json& laid, const std::string& layer, const std::string& kind = "line") {
  Lines lines;
  for (const Json& item : laid["items"]) {
    if (item["layer"] == layer && item["kind"] == kind) {
      ++lines.count;
      const auto& p = item["points"];
      for (std::size_t k = 1; k < p.size(); ++k) {
        lines.length += std::hypot(p[k][0].get<double>() - p[k - 1][0].get<double>(), p[k][1].get<double>() - p[k - 1][1].get<double>());
      }
    }
  }
  return lines;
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

double curveLength(const Json& laid) {
  double total = 0.0;
  for (const auto& [category, curves] : laid["curves"].items()) {
    for (const Json& curve : curves) {
      total += curve["length"].get<double>();
    }
  }
  return total;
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

bool contains(const std::vector<std::string>& list, const std::string& wanted) { return std::find(list.begin(), list.end(), wanted) != list.end(); }

}  // namespace

TEST_CASE("a simple section of a block with a hole hatches the two faces of the cut and draws its line on the parent") {
  Holed h(60.0, 40.0, {{30.0, 20.0, 10.0}});
  const Json added = h.ok("drawingView.add", {{"type", "section"}, {"parent", h.top}, {"side", "below"}, {"distance", 60.0}, {"line", {{"points", {{30.0, 20.0}}}}}});
  const auto section = added["id"].get<std::uint32_t>();
  const Json stored = h.viewOf(section);
  REQUIRE(stored["label"] == "A");
  REQUIRE(stored["name"] == "SECTION@2");
  REQUIRE(stored["reversed"] == false);
  REQUIRE(stored["hatch"] == Json{{"spacing", 3.0}, {"angle", 45.0}});

  const Json laid = h.ok("drawingView.curves", {{"id", section}});
  // First angle, below a top view: seen from +y, the cut at y = 20 shows x 0 to 60 and the 20 of the height.
  REQUIRE_THAT(laid["bounds"]["min"][0].get<double>(), WithinAbs(100.0, 1e-6));
  REQUIRE_THAT(laid["bounds"]["max"][0].get<double>(), WithinAbs(160.0, 1e-6));
  REQUIRE_THAT(laid["bounds"]["max"][1].get<double>() - laid["bounds"]["min"][1].get<double>(), WithinAbs(20.0, 1e-6));
  REQUIRE(laid["regions"].size() == 2);
  for (const Json& region : laid["regions"]) {
    REQUIRE_THAT(region["area"].get<double>(), WithinAbs(25.0 * 20.0, 1e-6));
  }
  // 45 degree lines 3 apart over 1000 mm2: about 1000 / 3 of length.
  const Lines hatch = itemsOn(laid, "HATCH");
  REQUIRE(hatch.length > 0.9 * 1000.0 / 3.0);
  REQUIRE(hatch.length < 1.1 * 1000.0 / 3.0);
  REQUIRE(hatch.count > 10);
  for (const Json& item : laid["items"]) {
    if (item["layer"] == "HATCH") {
      const auto& p = item["points"];
      const double angle = std::atan2(p[1][1].get<double>() - p[0][1].get<double>(), p[1][0].get<double>() - p[0][0].get<double>()) * 180.0 / std::numbers::pi;
      REQUIRE_THAT(std::fmod(angle + 360.0, 180.0), WithinAbs(45.0, 1e-6));
    }
  }
  REQUIRE(contains(textsOf(laid), "SECTION A-A"));
  // The outline of the cut is named after the faces it bounds, one of them a face of the cut.
  bool ofCut = false;
  for (const Json& curve : laid["curves"]["visibleSharp"]) {
    REQUIRE(curve["source"].is_object());
    ofCut = ofCut || curve["source"]["ref"]["name"].get<std::string>().find("section:cut:") != std::string::npos;
  }
  REQUIRE(ofCut);

  // On the parent: chain thin across, thick at both ends, two arrows looking along -y and two letters.
  const Json parent = h.ok("drawingView.curves", {{"id", h.top}});
  REQUIRE(itemsOn(parent, "SECTION", "arrow").count == 2);
  const auto texts = textsOf(parent);
  REQUIRE(std::count(texts.begin(), texts.end(), "A") == 2);
  int chains = 0;
  for (const Json& item : parent["items"]) {
    chains += item.value("dash", "") == "chain" ? 1 : 0;
    if (item["kind"] == "arrow") {
      // The tip is on the line y = 200 on the sheet, the arrow pointing down.
      REQUIRE_THAT(item["points"][0][1].get<double>(), WithinAbs(200.0, 1e-6));
      REQUIRE(item["points"][1][1].get<double>() > 200.0);
    }
  }
  REQUIRE(chains == 1);
  REQUIRE(itemsOn(h.ok("drawingView.curves", {{"id", h.top}}), "HATCH").count == 0);

  // Reverse Cut Direction: seen from -y, the cut keeps y > 20, the same two faces.
  h.ok("drawingView.update", {{"id", section}, {"reversed", true}});
  const Json reversed = h.ok("drawingView.curves", {{"id", section}});
  REQUIRE(reversed["regions"].size() == 2);
  REQUIRE_THAT(totalArea(reversed), WithinAbs(1000.0, 1e-6));
  const Json flipped = h.ok("drawingView.curves", {{"id", h.top}});
  for (const Json& item : flipped["items"]) {
    if (item["kind"] == "arrow") {
      REQUIRE(item["points"][1][1].get<double>() < 200.0);
    }
  }
}

TEST_CASE("a stepped section cuts through two holes at two depths, hides its bends and stays aligned when moved") {
  Holed h(60.0, 40.0, {{15.0, 12.0, 8.0}, {45.0, 28.0, 8.0}});
  const auto section =
      h.ok("drawingView.add", {{"type", "section"}, {"parent", h.top}, {"origin", {130.0, 110.0}}, {"line", {{"points", {{45.0, 28.0}, {15.0, 12.0}}}}}})["id"].get<std::uint32_t>();
  const Json stored = h.viewOf(section);
  REQUIRE(stored["side"] == "below");
  REQUIRE(stored["line"]["points"] == Json{{15.0, 12.0}, {45.0, 28.0}});
  const Json laid = h.ok("drawingView.curves", {{"id", section}});
  REQUIRE(laid["regions"].size() == 4);
  for (const Json& region : laid["regions"]) {
    REQUIRE_THAT(region["area"].get<double>(), WithinAbs(11.0 * 20.0, 1e-6));
  }
  // The bend at x = 30 joins two faces of the cut: no line is drawn there.
  for (const Json& curve : laid["curves"]["visibleSharp"]) {
    const bool atBend = curve["type"] == "line" && std::abs(curve["start"][0].get<double>() - 130.0) < 1e-6 && std::abs(curve["end"][0].get<double>() - 130.0) < 1e-6;
    REQUIRE_FALSE(atBend);
  }
  const Lines hatch = itemsOn(laid, "HATCH");
  REQUIRE(hatch.length > 0.85 * 880.0 / 3.0);
  REQUIRE(hatch.length < 1.15 * 880.0 / 3.0);
  // On the parent: thick at both ends and at the two corners of the bend, thin between.
  const Json parent = h.ok("drawingView.curves", {{"id", h.top}});
  int thick = 0;
  int chains = 0;
  for (const Json& item : parent["items"]) {
    if (item["layer"] == "SECTION" && (item["kind"] == "line" || item["kind"] == "polyline")) {
      if (item.value("dash", "") == "chain") {
        ++chains;
      } else if (item["width"] == 0.5) {
        ++thick;
      }
    }
  }
  REQUIRE(thick == 4);
  REQUIRE(chains == 3);

  // Moved along its axis only, as a projected view.
  const double before = h.drawing()["views"][1]["frame"]["origin"][0].get<double>();
  h.ok("drawingView.update", {{"id", section}, {"origin", {100.0, 90.0}}});
  const Json moved = h.drawing()["views"][1];
  REQUIRE(moved["frame"]["origin"][0].get<double>() == before);
  REQUIRE(moved["frame"]["origin"][1].get<double>() == 90.0);
  REQUIRE(errorOf(h.run("drawingView.update", {{"id", section}, {"origin", {300.0, 180.0}}})).size() > 0);
}

TEST_CASE("a detail view clips the curves of its parent exactly at its circle, one ISO scale step larger") {
  Holed h(100.0, 60.0, {{50.0, 30.0, 20.0}});
  const auto whole = h.ok("drawingView.add", {{"type", "detail"}, {"parent", h.top}, {"center", {50.0, 30.0}}, {"radius", 15.0}, {"origin", {300.0, 200.0}}})["id"].get<std::uint32_t>();
  const Json stored = h.viewOf(whole);
  REQUIRE(stored["scale"] == 2.0);
  REQUIRE(stored["label"] == "A");
  REQUIRE(stored["name"] == "DETAIL@2");
  const Json laid = h.ok("drawingView.curves", {{"id", whole}});
  // The hole, whole, at 2:1; the edges of the block are all further than 15.
  REQUIRE_THAT(curveLength(laid), WithinAbs(2.0 * 2.0 * std::numbers::pi * 10.0, 1e-6));
  REQUIRE_THAT(laid["bounds"]["min"][0].get<double>(), WithinAbs(270.0, 1e-9));
  REQUIRE_THAT(laid["bounds"]["max"][1].get<double>(), WithinAbs(230.0, 1e-9));
  REQUIRE(contains(textsOf(laid), "DETAIL A (2:1)"));

  // Across the hole: the arc nearer the centre of the detail, the circles 15 apart.
  const auto across = h.ok("drawingView.add", {{"type", "detail"}, {"parent", h.top}, {"center", {50.0, 45.0}}, {"radius", 12.0}, {"origin", {300.0, 100.0}}, {"scale", "5:1"}})["id"].get<std::uint32_t>();
  const double half = std::acos((15.0 * 15.0 + 10.0 * 10.0 - 12.0 * 12.0) / (2.0 * 15.0 * 10.0));
  REQUIRE_THAT(curveLength(h.ok("drawingView.curves", {{"id", across}})), WithinAbs(5.0 * 2.0 * half * 10.0, 1e-6));
  REQUIRE(h.viewOf(across)["label"] == "B");

  // At a corner of the block: two edges, 10 each.
  const auto corner = h.ok("drawingView.add", {{"type", "detail"}, {"parent", h.top}, {"center", {0.0, 0.0}}, {"radius", 10.0}, {"origin", {200.0, 60.0}}, {"scale", 1.0}})["id"].get<std::uint32_t>();
  REQUIRE_THAT(curveLength(h.ok("drawingView.curves", {{"id", corner}})), WithinAbs(20.0, 1e-9));

  // The boundary and letter of each on the parent.
  const Json parent = h.ok("drawingView.curves", {{"id", h.top}});
  int circles = 0;
  for (const Json& item : parent["items"]) {
    circles += item["kind"] == "arc" ? 1 : 0;
  }
  REQUIRE(circles == 3);
  REQUIRE(contains(textsOf(parent), "C"));

  // Moved anywhere and changed; the part changed, the clip follows.
  h.ok("drawingView.update", {{"id", corner}, {"origin", {250.0, 50.0}}, {"radius", 5.0}});
  REQUIRE_THAT(curveLength(h.ok("drawingView.curves", {{"id", corner}})), WithinAbs(10.0, 1e-9));
  REQUIRE(errorOf(call(h.session, "feature.update", {{"doc", h.part}, {"id", 2}, {"params", holeAt(50.0, 30.0, 16.0)}})).empty());
  REQUIRE_THAT(curveLength(h.ok("drawingView.curves", {{"id", whole}})), WithinAbs(2.0 * 2.0 * std::numbers::pi * 8.0, 1e-6));
}

TEST_CASE("a detail of a section view enlarges its hatch, clipped at the circle; labels follow the language of the drawing") {
  Holed h(60.0, 40.0, {{30.0, 20.0, 10.0}});
  const auto section = h.ok("drawingView.add", {{"type", "section"}, {"parent", h.top}, {"side", "below"}, {"distance", 60.0}, {"line", {{"points", {{30.0, 20.0}}}}}})["id"].get<std::uint32_t>();
  const auto detail = h.ok("drawingView.add", {{"type", "detail"}, {"parent", section}, {"center", {25.0, -10.0}}, {"radius", 6.0}, {"origin", {300.0, 100.0}}})["id"].get<std::uint32_t>();
  const Json laid = h.ok("drawingView.curves", {{"id", detail}});
  for (const Json& item : laid["items"]) {
    if (item["layer"] == "HATCH") {
      for (const Json& p : item["points"]) {
        REQUIRE(std::hypot(p[0].get<double>() - 300.0, p[1].get<double>() - 100.0) <= 12.0 + 1e-6);
      }
    }
  }
  // Half the circle is cut material: at 2:1, about the half disc of radius 12 over 3 of spacing.
  const double expected = std::numbers::pi * 12.0 * 12.0 / 2.0 / 3.0;
  REQUIRE(itemsOn(laid, "HATCH").length > 0.85 * expected);
  REQUIRE(itemsOn(laid, "HATCH").length < 1.15 * expected);
  // The areas of the regions within the boundary, at full scale: half the disc of radius 6.
  REQUIRE_THAT(totalArea(laid), WithinAbs(std::numbers::pi * 36.0 / 2.0, 1e-2));

  h.ok("drawing.updateTitleBlock", {{"fields", {{"language", "fr"}}}});
  REQUIRE(contains(textsOf(h.ok("drawingView.curves", {{"id", section}})), "COUPE A-A"));
  REQUIRE(contains(textsOf(h.ok("drawingView.curves", {{"id", detail}})), "D\xc3\x89TAIL B (2:1)"));
}

TEST_CASE("section and detail views are one step of undo each, saved and opened again, and go with their parent") {
  Holed h(60.0, 40.0, {{30.0, 20.0, 10.0}});
  const auto section = h.ok("drawingView.add", {{"type", "section"}, {"parent", h.top}, {"side", "right"}, {"distance", 90.0}, {"line", {{"points", {{30.0, 20.0}}}}}})["id"].get<std::uint32_t>();
  const auto detail = h.ok("drawingView.add", {{"type", "detail"}, {"parent", h.top}, {"center", {30.0, 20.0}}, {"radius", 8.0}, {"origin", {300.0, 60.0}}})["id"].get<std::uint32_t>();
  const Json both = h.drawing();
  REQUIRE(both["views"].size() == 3);
  // Right of the parent: the section line runs vertically, through x = 30.
  const Json laid = h.ok("drawingView.curves", {{"id", section}});
  REQUIRE(laid["regions"].size() == 2);
  REQUIRE_THAT(totalArea(laid), WithinAbs(30.0 * 20.0, 1e-6));

  const Json saved = call(h.session, "doc.save", {{"doc", h.doc}});
  Session other{"test"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  REQUIRE(errorOf(opened).empty());
  const auto doc = opened["doc"].get<std::uint32_t>();
  REQUIRE(call(other, "doc.state", {{"doc", doc}})["drawing"] == both);
  const Json again = call(other, "drawingView.curves", {{"doc", doc}, {"id", section}});
  REQUIRE(again["regions"] == laid["regions"]);
  REQUIRE(again["items"] == laid["items"]);

  REQUIRE(errorOf(h.run("doc.undo", Json::object())).empty());
  REQUIRE(h.drawing()["views"].size() == 2);
  REQUIRE(errorOf(h.run("doc.undo", Json::object())).empty());
  REQUIRE(h.drawing()["views"].size() == 1);
  REQUIRE(errorOf(h.run("doc.redo", Json::object())).empty());
  REQUIRE(errorOf(h.run("doc.redo", Json::object())).empty());
  REQUIRE(h.drawing() == both);

  // Deleting the parent takes its section and detail views with it, in one step.
  h.ok("drawingView.remove", {{"id", h.top}});
  REQUIRE(h.drawing()["views"].empty());
  REQUIRE(errorOf(h.run("doc.undo", Json::object())).empty());
  REQUIRE(h.drawing() == both);
  h.ok("drawingView.remove", {{"id", detail}});
  REQUIRE(h.drawing()["views"].size() == 2);

  // A file whose section view lost its line is refused whole.
  Json broken = Json::parse(saved["content"].get<std::string>());
  broken["parts"][0]["content"]["drawing"]["views"][1].erase("line");
  REQUIRE(call(other, "doc.load", {{"content", broken.dump()}})["error"] == "the drawing of this file cannot be read");
}

TEST_CASE("requests a section or detail view cannot honour are refused and change nothing") {
  Holed h(60.0, 40.0, {{30.0, 20.0, 10.0}});
  const auto detail = h.ok("drawingView.add", {{"type", "detail"}, {"parent", h.top}, {"center", {30.0, 20.0}}, {"radius", 8.0}, {"origin", {300.0, 60.0}}})["id"].get<std::uint32_t>();
  const Json before = call(h.session, "doc.state", {{"doc", h.doc}});
  const Json line = {{"points", {{30.0, 20.0}}}};
  const std::vector<Json> refused{
      {{"type", "section"}, {"parent", h.top}, {"side", "below"}, {"distance", 60.0}},
      {{"type", "section"}, {"parent", h.top}, {"side", "below"}, {"distance", 60.0}, {"line", {{"points", Json::array()}}}},
      {{"type", "section"}, {"parent", h.top}, {"side", "below"}, {"distance", 60.0}, {"line", {{"points", {{10.0, 5.0}, {10.0, 30.0}}}}}},
      {{"type", "section"}, {"parent", h.top}, {"side", "below"}, {"distance", 60.0}, {"line", line}, {"scale", 2.0}},
      {{"type", "section"}, {"parent", h.top}, {"side", "below"}, {"distance", 60.0}, {"line", line}, {"label", "O"}},
      {{"type", "section"}, {"parent", h.top}, {"side", "below"}, {"distance", 60.0}, {"line", line}, {"label", "A"}},
      {{"type", "section"}, {"parent", h.top}, {"side", "below"}, {"distance", 60.0}, {"line", line}, {"hatch", {{"spacing", 0.1}}}},
      {{"type", "section"}, {"parent", detail}, {"side", "below"}, {"distance", 60.0}, {"line", line}},
      {{"type", "projected"}, {"parent", detail}, {"side", "below"}, {"distance", 60.0}},
      {{"type", "detail"}, {"parent", detail}, {"center", {0.0, 0.0}}, {"radius", 3.0}, {"origin", {50.0, 50.0}}},
      {{"type", "detail"}, {"parent", h.top}, {"center", {0.0, 0.0}}, {"radius", -3.0}, {"origin", {50.0, 50.0}}},
      {{"type", "detail"}, {"parent", h.top}, {"center", {0.0, 0.0}}, {"radius", 3.0}},
      {{"type", "detail"}, {"parent", h.top}, {"center", {0.0, 0.0}}, {"radius", 3.0}, {"origin", {50.0, 50.0}}, {"options", {{"hidden", true}}}},
  };
  for (const Json& params : refused) {
    INFO(params.dump());
    REQUIRE_FALSE(errorOf(h.run("drawingView.add", params)).empty());
  }
  REQUIRE_FALSE(errorOf(h.run("drawingView.update", {{"id", detail}, {"parent", 9}})).empty());
  REQUIRE_FALSE(errorOf(h.run("drawingView.update", {{"id", detail}, {"scale", 0.0}})).empty());
  REQUIRE(call(h.session, "doc.state", {{"doc", h.doc}}) == before);
}

TEST_CASE("an exported sheet holds the hatch, the chain section line, its arrows and the labels") {
  Holed h(60.0, 40.0, {{30.0, 20.0, 10.0}});
  const auto section = h.ok("drawingView.add", {{"type", "section"}, {"parent", h.top}, {"side", "below"}, {"distance", 60.0}, {"line", {{"points", {{30.0, 20.0}}}}}})["id"].get<std::uint32_t>();
  h.ok("drawingView.add", {{"type", "detail"}, {"parent", h.top}, {"center", {30.0, 20.0}}, {"radius", 8.0}, {"origin", {300.0, 60.0}}});
  const int hatch = itemsOn(h.ok("drawingView.curves", {{"id", section}}), "HATCH").count;
  const std::string svg = exported(h.session, h.doc, h.sheet, 0);
  REQUIRE(svg.find("<g id=\"HATCH\"") != std::string::npos);
  REQUIRE(svg.find(">SECTION A-A</text>") != std::string::npos);
  REQUIRE(svg.find(">DETAIL B (2:1)</text>") != std::string::npos);
  // ISO 128-2 type 04.1 on A3: 6, 0.75, 0.125, 0.75.
  REQUIRE(svg.find("stroke-dasharray=\"6 0.75 0.125 0.75\"") != std::string::npos);
  const auto hatchGroup = svg.substr(svg.find("<g id=\"HATCH\""), svg.find("<g id=\"SECTION\"") - svg.find("<g id=\"HATCH\""));
  int lines = 0;
  for (std::size_t at = hatchGroup.find("<line "); at != std::string::npos; at = hatchGroup.find("<line ", at + 1)) {
    ++lines;
  }
  REQUIRE(lines == hatch);

  const std::string dxf = exported(h.session, h.doc, h.sheet, 2);
  REQUIRE(dxf.find("ISO04W100") != std::string::npos);
  REQUIRE(dxf.find("\nHATCH\n") != std::string::npos);
  REQUIRE(dxf.find("\nSECTION A-A\n") != std::string::npos);
  const std::string pdf = exported(h.session, h.doc, h.sheet, 1);
  REQUIRE(pdf.find("(SECTION A-A) Tj") != std::string::npos);
  REQUIRE(pdf.find("[6 0.75 0.125 0.75] 0 d") != std::string::npos);
}

namespace {

// References to the straight lines of a laid view that run vertically at x on the sheet, a silhouette named by a point near it.
std::vector<Json> verticalAt(const Json& laid, double x) {
  std::vector<Json> found;
  for (const auto& [category, curves] : laid["curves"].items()) {
    for (const Json& curve : curves) {
      if (curve["type"] == "line" && std::abs(curve["start"][0].get<double>() - x) < 1e-6 && std::abs(curve["end"][0].get<double>() - x) < 1e-6) {
        Json reference = {{"source", curve["source"]}};
        if (curve["source"].contains("silhouette")) {
          reference["near"] = {x, (curve["start"][1].get<double>() + curve["end"][1].get<double>()) / 2.0};
        }
        found.push_back(reference);
      }
    }
  }
  return found;
}

double measured(Holed& h, std::uint32_t view, const Json& references, const Json& position) {
  const auto id = h.ok("drawingDimension.add", {{"view", view}, {"references", references}, {"position", position}})["id"];
  const Json list = h.ok("drawingDimension.list", Json::object());
  for (const Json& laid : list["dimensions"]) {
    if (laid["id"] == id) {
      return laid["value"].get<double>();
    }
  }
  FAIL("no dimension " << id);
  return 0.0;
}

}  // namespace

TEST_CASE("the sides of a hole cut through its axis are named and give its diameter, and the wall beside it") {
  Holed h(60.0, 40.0, {{30.0, 20.0, 10.0}});
  const auto section = h.ok("drawingView.add", {{"type", "section"}, {"parent", h.top}, {"side", "below"}, {"distance", 60.0}, {"line", {{"points", {{30.0, 20.0}}}}}})["id"].get<std::uint32_t>();
  const Json laid = h.ok("drawingView.curves", {{"id", section}});
  const std::vector<Json> left = verticalAt(laid, 125.0);
  const std::vector<Json> right = verticalAt(laid, 135.0);
  const std::vector<Json> outside = verticalAt(laid, 100.0);
  REQUIRE(left.size() == 1);
  REQUIRE(right.size() == 1);
  REQUIRE(outside.size() == 1);
  REQUIRE(left[0]["source"].is_object());
  REQUIRE_THAT(measured(h, section, {left[0], right[0]}, {130.0, 90.0}), WithinAbs(10.0, 1e-6));
  REQUIRE_THAT(measured(h, section, {outside[0], left[0]}, {112.0, 90.0}), WithinAbs(25.0, 1e-6));
}

TEST_CASE("an edge oblique to the cut is dimensioned as far as the cut leaves it") {
  Holed h(60.0, 40.0, {});
  const double c = std::cos(std::numbers::pi / 6.0);
  const double s = std::sin(std::numbers::pi / 6.0);
  const auto turned = h.ok("drawingView.add", {{"sheet", h.sheet}, {"orientation", {{"direction", {0.0, 0.0, -1.0}}, {"up", {s, c, 0.0}}}}, {"origin", {100.0, 200.0}}})["id"].get<std::uint32_t>();
  const Json parent = h.ok("drawingView.curves", {{"id", turned}});
  const double cx = (parent["bounds"]["min"][0].get<double>() + parent["bounds"]["max"][0].get<double>()) / 2.0 - 100.0;
  const double cy = (parent["bounds"]["min"][1].get<double>() + parent["bounds"]["max"][1].get<double>()) / 2.0 - 200.0;
  const auto section = h.ok("drawingView.add", {{"type", "section"}, {"parent", turned}, {"side", "below"}, {"distance", 90.0}, {"line", {{"points", {{cx, cy}}}}}})["id"].get<std::uint32_t>();
  const Json laid = h.ok("drawingView.curves", {{"id", section}});
  int checked = 0;
  int cut = 0;
  for (const Json& curve : laid["curves"]["visibleSharp"]) {
    const std::string name = curve["source"]["ref"]["name"].get<std::string>();
    if (curve["type"] != "line" || name.find("section:cut:") != std::string::npos || curve["length"].get<double>() < 1.0) {
      continue;
    }
    const auto& a = curve["start"];
    const auto& b = curve["end"];
    const double length = curve["length"].get<double>();
    INFO(name << " " << length);
    REQUIRE_THAT(measured(h, section, {{{"source", curve["source"]}}}, {(a[0].get<double>() + b[0].get<double>()) / 2.0, std::max(a[1].get<double>(), b[1].get<double>()) + 8.0}),
                 WithinAbs(length, 1e-6));
    ++checked;
    // Not one of the whole edges of the block seen in the view: the cut ended it.
    const bool whole = std::abs(length - 60.0 * c) < 1e-6 || std::abs(length - 40.0 * s) < 1e-6 || std::abs(length - 20.0) < 1e-6 || std::abs(length - 60.0 * s) < 1e-6 || std::abs(length - 40.0 * c) < 1e-6;
    cut += whole ? 0 : 1;
  }
  REQUIRE(checked > 0);
  REQUIRE(cut > 0);
}

TEST_CASE("a small detail circle on a long ellipse finds its crossings") {
  const Json ellipse = {{"type", "ellipse"}, {"center", {0.0, 0.0}}, {"majorRadius", 250.0}, {"minorRadius", 50.0}, {"rotation", 0.0},
                        {"startAngle", 0.0}, {"endAngle", 360.0}, {"start", {250.0, 0.0}}, {"end", {250.0, 0.0}}, {"length", 1.0}, {"source", nullptr}};
  const Json projection = {{"curves", {{"visibleSharp", {ellipse}}}}, {"bounds", {{"min", {-250.0, -50.0}}, {"max", {250.0, 50.0}}}}};
  const Json clipped = model::drawing::clipDetail(projection, {{"center", {0.0, 50.0}}, {"radius", 0.3}});
  double length = 0.0;
  for (const Json& curve : clipped["curves"]["visibleSharp"]) {
    length += curve["length"].get<double>();
  }
  // Where the ellipse is flattest it runs straight across the circle, through its centre.
  REQUIRE_THAT(length, WithinAbs(0.6, 1e-3));
}

TEST_CASE("a section of a section cuts the whole of the part, past what its parent leaves") {
  Holed h(60.0, 20.0, {});
  // A tower 130 high on the back of the block, which section A takes away from its view.
  REQUIRE(errorOf(call(h.session, "feature.add", {{"doc", h.part}, {"type", "block"}, {"params", {{"origin", {{"type", "point"}, {"at", {20.0, 15.0, 20.0}}}}, {"dx", 20.0}, {"dy", 5.0}, {"dz", 130.0}, {"boolean", "unite"}}}})).empty());
  const auto a = h.ok("drawingView.add", {{"type", "section"}, {"parent", h.top}, {"side", "below"}, {"distance", 60.0}, {"line", {{"points", {{30.0, 10.0}}}}}})["id"].get<std::uint32_t>();
  const Json first = h.ok("drawingView.curves", {{"id", a}});
  REQUIRE_THAT(first["bounds"]["max"][1].get<double>() - first["bounds"]["min"][1].get<double>(), WithinAbs(20.0, 1e-6));
  const auto b = h.ok("drawingView.add", {{"type", "section"}, {"parent", a}, {"side", "right"}, {"distance", 100.0}, {"line", {{"points", {{30.0, -10.0}}}}}})["id"].get<std::uint32_t>();
  const Json second = h.ok("drawingView.curves", {{"id", b}});
  // The block, 20 by 20, and the whole tower, 5 by 130.
  REQUIRE_THAT(totalArea(second), WithinAbs(20.0 * 20.0 + 5.0 * 130.0, 1e-6));
}

TEST_CASE("a section that would show nothing is refused; one the part empties later stays where it is and draws nothing") {
  Holed h(60.0, 40.0, {});
  REQUIRE(errorOf(h.run("drawingView.add", {{"type", "section"}, {"parent", h.top}, {"side", "below"}, {"distance", 60.0}, {"line", {{"points", {{30.0, 50.0}}}}}})) ==
          "the section line crosses no material: move it across the part");
  REQUIRE(errorOf(h.run("drawingView.add", {{"type", "section"}, {"parent", h.top}, {"side", "below"}, {"distance", 60.0}, {"line", {{"points", {{30.0, -5.0}}}}}})) ==
          "the section takes away all the view shows: reverse its cut direction or move its line");
  REQUIRE(h.drawing()["views"].size() == 1);
  const auto section =
      h.ok("drawingView.add", {{"type", "section"}, {"parent", h.top}, {"side", "below"}, {"distance", 60.0}, {"reversed", true}, {"line", {{"points", {{30.0, 30.0}}}}}})["id"].get<std::uint32_t>();
  REQUIRE_FALSE(errorOf(h.run("drawingView.update", {{"id", section}, {"line", {{"points", {{30.0, 50.0}}}}}})).empty());
  REQUIRE(errorOf(call(h.session, "feature.update", {{"doc", h.part}, {"id", 1}, {"params", {{"dx", 60.0}, {"dy", 20.0}, {"dz", 20.0}}}})).empty());
  const Json laid = h.ok("drawingView.curves", {{"id", section}});
  REQUIRE(laid["empty"] == true);
  REQUIRE(laid["regions"].empty());
  REQUIRE(itemsOn(laid, "HATCH").count == 0);
  REQUIRE_THAT(laid["bounds"]["max"][0].get<double>() - laid["bounds"]["min"][0].get<double>(), WithinAbs(60.0, 1e-6));
  REQUIRE_THAT(laid["bounds"]["max"][1].get<double>() - laid["bounds"]["min"][1].get<double>(), WithinAbs(20.0, 1e-6));
}

TEST_CASE("a face of the part on the cut is not hatched") {
  Holed h(60.0, 40.0, {});
  // A block on the back half of the top: its front face lies on the plane y = 20 the section cuts at.
  REQUIRE(errorOf(call(h.session, "feature.add", {{"doc", h.part}, {"type", "block"}, {"params", {{"origin", {{"type", "point"}, {"at", {0.0, 20.0, 20.0}}}}, {"dx", 30.0}, {"dy", 20.0}, {"dz", 20.0}, {"boolean", "unite"}}}})).empty());
  const auto section = h.ok("drawingView.add", {{"type", "section"}, {"parent", h.top}, {"side", "above"}, {"distance", 80.0}, {"line", {{"points", {{30.0, 20.0}}}}}})["id"].get<std::uint32_t>();
  const Json laid = h.ok("drawingView.curves", {{"id", section}});
  // Seen from below the line, the cut keeps y > 20: only the block below the step is cut, 60 by 20.
  REQUIRE_THAT(totalArea(laid), WithinAbs(60.0 * 20.0, 1e-6));
}

TEST_CASE("a half section cuts one side of the bend, hatches only that half and parts the halves by a centre line") {
  Holed h(60.0, 40.0, {{30.0, 20.0, 10.0}});
  const Json line = {{"method", "half"}, {"points", {{30.0, 20.0}}}, {"half", "high"}};
  const auto section = h.ok("drawingView.add", {{"type", "section"}, {"parent", h.top}, {"side", "below"}, {"distance", 60.0}, {"line", line}})["id"].get<std::uint32_t>();
  REQUIRE(h.viewOf(section)["line"] == line);
  const Json laid = h.ok("drawingView.curves", {{"id", section}});
  // The whole width is shown, only x 35 to 60 (past the hole) is a face of the cut.
  REQUIRE_THAT(laid["bounds"]["min"][0].get<double>(), WithinAbs(100.0, 1e-6));
  REQUIRE_THAT(laid["bounds"]["max"][0].get<double>(), WithinAbs(160.0, 1e-6));
  REQUIRE(laid["regions"].size() == 1);
  REQUIRE_THAT(totalArea(laid), WithinAbs(25.0 * 20.0, 1e-6));
  const Lines hatch = itemsOn(laid, "HATCH");
  REQUIRE(hatch.length > 0.85 * 500.0 / 3.0);
  REQUIRE(hatch.length < 1.15 * 500.0 / 3.0);
  for (const Json& item : laid["items"]) {
    if (item["layer"] == "HATCH") {
      REQUIRE(item["points"][0][0].get<double>() >= 135.0 - 1e-6);
      REQUIRE(item["points"][1][0].get<double>() >= 135.0 - 1e-6);
    }
  }
  // The centre line at x = 30 of the part, chain thin, 3 past the view.
  int centre = 0;
  for (const Json& item : laid["items"]) {
    if (item.value("dash", "") == "chain") {
      ++centre;
      REQUIRE_THAT(item["points"][0][0].get<double>(), WithinAbs(130.0, 1e-6));
      REQUIRE_THAT(item["points"][1][0].get<double>(), WithinAbs(130.0, 1e-6));
      REQUIRE_THAT(std::abs(item["points"][1][1].get<double>() - item["points"][0][1].get<double>()), WithinAbs(26.0, 1e-6));
    }
  }
  REQUIRE(centre == 1);
  REQUIRE(contains(textsOf(laid), "SECTION A-A"));

  // On the parent: one arrow and one letter, at the end of the cut past x = 60; the bend at (130, 200).
  const Json parent = h.ok("drawingView.curves", {{"id", h.top}});
  REQUIRE(itemsOn(parent, "SECTION", "arrow").count == 1);
  const auto texts = textsOf(parent);
  REQUIRE(std::count(texts.begin(), texts.end(), "A") == 1);
  bool corner = false;
  for (const Json& item : parent["items"]) {
    if (item["kind"] == "arrow") {
      REQUIRE(item["points"][0][0].get<double>() > 160.0);
      REQUIRE_THAT(item["points"][0][1].get<double>(), WithinAbs(200.0, 1e-6));
    }
    if (item["layer"] == "SECTION" && (item["kind"] == "polyline" || item["kind"] == "line")) {
      for (const Json& p : item["points"]) {
        corner = corner || (std::abs(p[0].get<double>() - 130.0) < 1e-6 && std::abs(p[1].get<double>() - 200.0) < 1e-6);
      }
    }
  }
  REQUIRE(corner);

  // The other half: x 0 to 25.
  h.ok("drawingView.update", {{"id", section}, {"line", {{"method", "half"}, {"points", {{30.0, 20.0}}}, {"half", "low"}}}});
  REQUIRE_THAT(totalArea(h.ok("drawingView.curves", {{"id", section}})), WithinAbs(25.0 * 20.0, 1e-6));

  // Refused whole: no side, a side for a simple line, an unknown method, three points.
  const Json before = h.drawing();
  REQUIRE(errorOf(h.run("drawingView.update", {{"id", section}, {"line", {{"method", "half"}, {"points", {{30.0, 20.0}}}}}})).find("half") != std::string::npos);
  REQUIRE(!errorOf(h.run("drawingView.update", {{"id", section}, {"line", {{"points", {{30.0, 20.0}}}, {"half", "low"}}}})).empty());
  REQUIRE(!errorOf(h.run("drawingView.update", {{"id", section}, {"line", {{"method", "folded"}, {"points", {{30.0, 20.0}}}}}})).empty());
  REQUIRE(!errorOf(h.run("drawingView.update", {{"id", section}, {"line", {{"method", "half"}, {"points", {{1.0, 2.0}, {3.0, 4.0}, {5.0, 6.0}}}, {"half", "low"}}}})).empty());
  REQUIRE(h.drawing() == before);

  // Saved and opened again as it was.
  const Json saved = call(h.session, "doc.save", {{"doc", h.doc}});
  Session other{"test"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  REQUIRE(errorOf(opened).empty());
  REQUIRE(call(other, "doc.state", {{"doc", opened["doc"]}})["drawing"] == before);
}

TEST_CASE("a revolved section turns its second leg into the plane of the first") {
  // Leg one from the centre up through a hole at (30, 50); leg two at 210 degrees through a hole 15 out.
  const double c = std::cos(210.0 * std::numbers::pi / 180.0);
  const double s = std::sin(210.0 * std::numbers::pi / 180.0);
  Holed h(60.0, 60.0, {{30.0, 50.0, 6.0}, {30.0 + 15.0 * c, 30.0 + 15.0 * s, 6.0}});
  const Json line = {{"method", "revolved"}, {"points", {{30.0, 30.0}, {30.0 + 15.0 * c, 30.0 + 15.0 * s}}}};
  const auto section = h.ok("drawingView.add", {{"type", "section"}, {"parent", h.top}, {"side", "right"}, {"distance", 90.0}, {"line", line}})["id"].get<std::uint32_t>();
  const Json laid = h.ok("drawingView.curves", {{"id", section}});
  // Leg one: 30 long less the hole; leg two: to x = 0, 30 / cos 30 long, less its hole; 20 high.
  REQUIRE(laid["regions"].size() == 4);
  REQUIRE_THAT(totalArea(laid), WithinAbs((30.0 - 6.0) * 20.0 + (30.0 / std::cos(std::numbers::pi / 6.0) - 6.0) * 20.0, 1e-4));
  // Laid in one plane: the faces of the cut span 30 up and 30 / cos 30 down from the rotation point.
  double low = 1e9;
  double high = -1e9;
  for (const Json& item : laid["items"]) {
    if (item["layer"] == "HATCH") {
      for (const Json& p : item["points"]) {
        low = std::min(low, p[1].get<double>());
        high = std::max(high, p[1].get<double>());
      }
    }
  }
  REQUIRE_THAT(high - low, WithinAbs(30.0 + 30.0 / std::cos(std::numbers::pi / 6.0), 1.5));

  // On the parent: two arrows, the second across its leg.
  const Json parent = h.ok("drawingView.curves", {{"id", h.top}});
  REQUIRE(itemsOn(parent, "SECTION", "arrow").count == 2);
  int across = 0;
  for (const Json& item : parent["items"]) {
    if (item["kind"] == "arrow") {
      const auto& p = item["points"];
      const double dx = p[0][0].get<double>() - (p[1][0].get<double>() + p[2][0].get<double>()) / 2.0;
      const double dy = p[0][1].get<double>() - (p[1][1].get<double>() + p[2][1].get<double>()) / 2.0;
      const double length = std::hypot(dx, dy);
      across += std::abs((dx * c + dy * s) / length) < 1e-6 && std::abs(dx / length) > 0.1 && std::abs(dy / length) > 0.1 ? 1 : 0;
    }
  }
  REQUIRE(across == 1);
  REQUIRE(errorOf(h.run("drawingView.update", {{"id", section}, {"line", {{"method", "revolved"}, {"points", {{30.0, 30.0}}}}}})).find("revolved") != std::string::npos);

  // Opened again with the same hatch; undone and redone.
  const Json saved = call(h.session, "doc.save", {{"doc", h.doc}});
  Session other{"test"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  REQUIRE(errorOf(opened).empty());
  REQUIRE(call(other, "drawingView.curves", {{"doc", opened["doc"]}, {"id", section}})["regions"] == laid["regions"]);
  REQUIRE(errorOf(h.run("doc.undo", Json::object())).empty());
  REQUIRE(h.drawing()["views"].size() == 1);
  REQUIRE(errorOf(h.run("doc.redo", Json::object())).empty());
  REQUIRE(h.ok("drawingView.curves", {{"id", section}})["regions"] == laid["regions"]);
}

TEST_CASE("a rectangular detail view clips exactly at its sides, draws its boundary on the parent and holds a hatch within it") {
  Holed h(100.0, 60.0, {{50.0, 30.0, 20.0}});
  const auto whole = h.ok("drawingView.add", {{"type", "detail"}, {"parent", h.top}, {"boundary", "rectangular"}, {"center", {50.0, 30.0}}, {"size", {30.0, 24.0}},
                                              {"origin", {300.0, 200.0}}})["id"]
                         .get<std::uint32_t>();
  const Json stored = h.viewOf(whole);
  REQUIRE(stored["boundary"] == "rectangular");
  REQUIRE_FALSE(stored.contains("radius"));
  REQUIRE(stored["scale"] == 2.0);
  const Json laid = h.ok("drawingView.curves", {{"id", whole}});
  REQUIRE_THAT(curveLength(laid), WithinAbs(2.0 * 2.0 * std::numbers::pi * 10.0, 1e-6));
  REQUIRE_THAT(laid["bounds"]["min"][0].get<double>(), WithinAbs(270.0, 1e-9));
  REQUIRE_THAT(laid["bounds"]["max"][1].get<double>(), WithinAbs(224.0, 1e-9));
  REQUIRE(contains(textsOf(laid), "DETAIL A (2:1)"));
  bool frame = false;
  for (const Json& item : laid["items"]) {
    if (item["kind"] == "polyline" && item["layer"] == "SECTION" && item.value("closed", false)) {
      frame = item["points"] == Json{{270.0, 176.0}, {330.0, 176.0}, {330.0, 224.0}, {270.0, 224.0}};
    }
  }
  REQUIRE(frame);
  // On the parent, at 1:1 from (100, 180): the rectangle from (135, 198) to (165, 222), its letter past the upper right corner.
  const Json parent = h.ok("drawingView.curves", {{"id", h.top}});
  bool marked = false;
  for (const Json& item : parent["items"]) {
    if (item["kind"] == "polyline" && item["layer"] == "SECTION") {
      marked = item["points"] == Json{{135.0, 198.0}, {165.0, 198.0}, {165.0, 222.0}, {135.0, 222.0}};
    }
    if (item["kind"] == "text" && item["text"] == "A") {
      REQUIRE(item["at"][0].get<double>() > 165.0);
      REQUIRE(item["at"][1].get<double>() > 222.0);
    }
  }
  REQUIRE(marked);

  // Across the hole: the arc above y = 34, cut exactly at the side, at 5:1.
  const auto across = h.ok("drawingView.add", {{"type", "detail"}, {"parent", h.top}, {"boundary", "rectangular"}, {"center", {50.0, 38.0}}, {"size", {40.0, 8.0}},
                                               {"origin", {300.0, 100.0}}, {"scale", "5:1"}})["id"]
                          .get<std::uint32_t>();
  REQUIRE_THAT(curveLength(h.ok("drawingView.curves", {{"id", across}})), WithinAbs(5.0 * 10.0 * (std::numbers::pi - 2.0 * std::asin(0.4)), 1e-6));

  // Refused whole without its size or radius, or with the wrong one; switched to a circle, undone.
  const Json before = h.drawing();
  REQUIRE(!errorOf(h.run("drawingView.update", {{"id", whole}, {"radius", 5.0}})).empty());
  REQUIRE(!errorOf(h.run("drawingView.update", {{"id", whole}, {"boundary", "circular"}})).empty());
  REQUIRE(!errorOf(h.run("drawingView.update", {{"id", whole}, {"size", {0.0, 4.0}}})).empty());
  REQUIRE(!errorOf(h.run("drawingView.update", {{"id", whole}, {"boundary", "oval"}})).empty());
  REQUIRE(h.drawing() == before);
  h.ok("drawingView.update", {{"id", whole}, {"boundary", "circular"}, {"radius", 15.0}});
  REQUIRE_FALSE(h.viewOf(whole).contains("size"));
  REQUIRE_THAT(h.ok("drawingView.curves", {{"id", whole}})["bounds"]["max"][1].get<double>(), WithinAbs(230.0, 1e-9));
  REQUIRE(errorOf(h.run("doc.undo", Json::object())).empty());
  REQUIRE(h.drawing() == before);

  // A detail of a section, seen from +y with z down: the hatch of x 30 to 40 of the left face only.
  const auto section = h.ok("drawingView.add", {{"type", "section"}, {"parent", h.top}, {"side", "below"}, {"distance", 80.0}, {"line", {{"points", {{50.0, 30.0}}}}}})["id"].get<std::uint32_t>();
  const auto ofCut = h.ok("drawingView.add", {{"type", "detail"}, {"parent", section}, {"boundary", "rectangular"}, {"center", {35.0, -10.0}}, {"size", {10.0, 30.0}},
                                              {"origin", {60.0, 60.0}}})["id"]
                         .get<std::uint32_t>();
  const Json cut = h.ok("drawingView.curves", {{"id", ofCut}});
  REQUIRE_THAT(totalArea(cut), WithinAbs(10.0 * 20.0, 1e-6));
  REQUIRE(itemsOn(cut, "HATCH").count > 5);
  for (const Json& item : cut["items"]) {
    if (item["layer"] == "HATCH") {
      for (const Json& p : item["points"]) {
        REQUIRE(p[0].get<double>() >= 50.0 - 1e-6);
        REQUIRE(p[0].get<double>() <= 70.0 + 1e-6);
      }
    }
  }

  // Saved and opened again.
  const Json saved = call(h.session, "doc.save", {{"doc", h.doc}});
  Session other{"test"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  REQUIRE(errorOf(opened).empty());
  REQUIRE(call(other, "drawingView.curves", {{"doc", opened["doc"]}, {"id", ofCut}})["items"] == cut["items"]);
}

namespace {

// The horizontal or vertical thin lines of a layer among the items of a view, at a coordinate of the sheet.
int strokesAt(const Json& laid, const std::string& layer, int axis, double at) {
  int count = 0;
  for (const Json& item : laid["items"]) {
    if (item["layer"] == layer && item["kind"] == "line") {
      const auto& p = item["points"];
      count += std::abs(p[0][axis].get<double>() - at) < 1e-6 && std::abs(p[1][axis].get<double>() - at) < 1e-6 ? 1 : 0;
    }
  }
  return count;
}

Json threadedAt(double x, double y) {
  return {{"points", {{{"type", "point"}, {"at", {x, y, 20.0}}}}}, {"type", "threaded"}, {"size", "M6"}, {"threadDepthType", "custom"}, {"threadDepth", 15.0},
          {"depthLimit", "throughBody"}, {"direction", "normalToFace"}};
}

}  // namespace

TEST_CASE("the second leg of a revolved section is measured, threaded and called out where it is turned") {
  const double c = std::cos(210.0 * std::numbers::pi / 180.0);
  const double s = std::sin(210.0 * std::numbers::pi / 180.0);
  Holed h(60.0, 60.0, {{30.0, 50.0, 6.0}, {30.0 + 15.0 * c, 30.0 + 15.0 * s, 6.0}});
  const Json line = {{"method", "revolved"}, {"points", {{30.0, 30.0}, {30.0 + 15.0 * c, 30.0 + 15.0 * s}}}};
  const auto section = h.ok("drawingView.add", {{"type", "section"}, {"parent", h.top}, {"side", "right"}, {"distance", 90.0}, {"line", line}})["id"].get<std::uint32_t>();
  const Json laid = h.ok("drawingView.curves", {{"id", section}});
  // The faces of the cut, laid in one plane: from y = 60 down to 30 - 30 / cos 30, at 1:1 from y = 180.
  double low = 1e9;
  double high = -1e9;
  const double legTwo = 30.0 / std::cos(std::numbers::pi / 6.0);
  Json outer;
  for (const Json& curve : laid["curves"]["visibleSharp"]) {
    if (curve["type"] == "line" && curve["source"]["ref"]["name"].get<std::string>().find("section:cut:") != std::string::npos) {
      for (const char* end : {"start", "end"}) {
        low = std::min(low, curve[end][1].get<double>());
        high = std::max(high, curve[end][1].get<double>());
      }
    }
    // The edges of the second leg past its hole, named on the turned copy of the body.
    if (curve["type"] == "line" && curve["source"]["ref"]["body"].get<std::string>().ends_with("@turned") &&
        std::abs(curve["length"].get<double>() - (legTwo - 18.0)) < 1e-6) {
      outer = curve;
    }
  }
  REQUIRE_THAT(high - low, WithinAbs(30.0 + legTwo, 1e-6));
  REQUIRE_THAT(high, WithinAbs(240.0, 1e-6));
  REQUIRE(outer.is_object());
  const Json references = {{{"source", outer["source"]}, {"point", "start"}}, {{"source", outer["source"]}, {"point", "end"}}};
  REQUIRE_THAT(measured(h, section, references, {outer["start"][0].get<double>() + 15.0, 184.0}), WithinAbs(legTwo - 18.0, 1e-6));
  // The hole of the second leg narrowed: the dimension follows the turned edge.
  REQUIRE(errorOf(call(h.session, "feature.update", {{"doc", h.part}, {"id", 3}, {"params", holeAt(30.0 + 15.0 * c, 30.0 + 15.0 * s, 4.0)}})).empty());
  const Json list = h.ok("drawingDimension.list", Json::object());
  REQUIRE_THAT(list["dimensions"].back()["value"].get<double>(), WithinAbs(legTwo - 17.0, 1e-6));

  // Threaded instead: the roots of the turned M6 drawn 15 below the rotation point, at y 195 -+ 3, not where it was.
  REQUIRE(errorOf(call(h.session, "feature.update", {{"doc", h.part}, {"id", 3}, {"params", threadedAt(30.0 + 15.0 * c, 30.0 + 15.0 * s)}})).empty());
  const Json threaded = h.ok("drawingView.curves", {{"id", section}});
  REQUIRE(strokesAt(threaded, "VISIBLE", 1, 192.0) >= 1);
  REQUIRE(strokesAt(threaded, "VISIBLE", 1, 198.0) >= 1);
  REQUIRE(strokesAt(threaded, "VISIBLE", 1, 180.0 + 30.0 + 15.0 * s - 3.0) == 0);
  // Where the cut runs through the axis of a hole, the wall meets it along the outline of the wall, drawn
  // once as that silhouette: two lines 20 long on each leg, the hole of the second where it is turned.
  const auto wallsAt = [&](const Json& curves, double y) {
    Json found = Json::array();
    for (const auto& [category, list] : curves.items()) {
      for (const Json& curve : list) {
        if (curve["type"] == "line" && std::abs(curve["start"][1].get<double>() - y) < 1e-6 && std::abs(curve["end"][1].get<double>() - y) < 1e-6) {
          found.push_back({category, curve["length"], curve["source"]});
        }
      }
    }
    return found;
  };
  for (const auto& [curves, y, body] : {std::tuple{&laid, 227.0, "1"}, std::tuple{&laid, 233.0, "1"}, std::tuple{&laid, 192.0, "1@turned"},
                                        std::tuple{&laid, 198.0, "1@turned"}, std::tuple{&threaded, 192.5, "1@turned"}, std::tuple{&threaded, 197.5, "1@turned"}}) {
    const Json walls = wallsAt((*curves)["curves"], y);
    INFO("at y " << y << ": " << walls.dump());
    REQUIRE(walls.size() == 1);
    REQUIRE(walls[0][0] == "visibleSilhouette");
    REQUIRE_THAT(walls[0][1].get<double>(), WithinAbs(20.0, 1e-6));
    REQUIRE(walls[0][2]["silhouette"]["face"]["ref"]["body"] == body);
  }
  // A callout on the outline of the turned hole: the M6 found where it is turned, 15 below the rotation
  // point, its leader ending on the outline.
  const Json callout = h.ok("drawingAnnotation.preview", {{"kind", "holeCallout"},
                                                          {"view", section},
                                                          {"origin", {240.0, 150.0}},
                                                          {"leaders", {{{"reference", {{"source", wallsAt(threaded["curves"], 192.5)[0][2]}, {"near", {200.0, 192.5}}}},
                                                                        {"at", {200.0, 192.5}}}}}});
  REQUIRE(callout["lines"][0].get<std::string>().starts_with("M6"));
  REQUIRE_THAT(callout["hole"]["center"][1].get<double>(), WithinAbs(15.0, 1e-6));
  REQUIRE_THAT(callout["box"][0].get<double>(), WithinAbs(200.0, 1e-6));
  REQUIRE_THAT(callout["box"][3].get<double>(), WithinAbs(192.5, 1e-6));
}

TEST_CASE("a half section draws the root of a thread at its bend cut on the cut side and hidden on the other, and refuses a bend off the part") {
  Holed h(60.0, 40.0, {});
  REQUIRE(errorOf(call(h.session, "feature.add", {{"doc", h.part}, {"type", "hole"}, {"params", threadedAt(30.0, 20.0)}})).empty());
  const auto section = h.ok("drawingView.add", {{"type", "section"}, {"parent", h.top}, {"side", "below"}, {"distance", 60.0},
                                                {"line", {{"method", "half"}, {"points", {{30.0, 20.0}}}, {"half", "high"}}}})["id"]
                           .get<std::uint32_t>();
  // M6 roots 3 each side of x = 130: the one at 133 cut, the one at 127 behind the half left whole.
  const Json laid = h.ok("drawingView.curves", {{"id", section}});
  REQUIRE(strokesAt(laid, "VISIBLE", 0, 133.0) == 1);
  REQUIRE(strokesAt(laid, "VISIBLE", 0, 127.0) == 0);
  REQUIRE(strokesAt(laid, "HIDDEN", 0, 127.0) == 0);
  h.ok("drawingView.update", {{"id", section}, {"options", {{"hidden", true}}}});
  const Json hidden = h.ok("drawingView.curves", {{"id", section}});
  REQUIRE(strokesAt(hidden, "VISIBLE", 0, 133.0) == 1);
  REQUIRE(strokesAt(hidden, "HIDDEN", 0, 127.0) == 1);

  // A detail across the bend keeps the centre line, cut at its boundary: at 2:1, 2 x 16 long.
  const auto detail = h.ok("drawingView.add", {{"type", "detail"}, {"parent", section}, {"boundary", "rectangular"}, {"center", {30.0, -10.0}}, {"size", {20.0, 16.0}},
                                               {"origin", {300.0, 60.0}}})["id"]
                          .get<std::uint32_t>();
  int centre = 0;
  const Json detailLaid = h.ok("drawingView.curves", {{"id", detail}});
  for (const Json& item : detailLaid["items"]) {
    if (item.value("dash", "") == "chain") {
      ++centre;
      REQUIRE_THAT(item["points"][0][0].get<double>(), WithinAbs(300.0, 1e-6));
      REQUIRE_THAT(std::abs(item["points"][1][1].get<double>() - item["points"][0][1].get<double>()), WithinAbs(32.0, 1e-6));
    }
  }
  REQUIRE(centre == 1);

  // The bend left of the part with the right half cut is a simple section: refused, nothing changed.
  const Json before = h.drawing();
  REQUIRE(errorOf(h.run("drawingView.update", {{"id", section}, {"line", {{"method", "half"}, {"points", {{30.0, 20.0}, {-5.0, 20.0}}}, {"half", "high"}}}}))
              .find("bend") != std::string::npos);
  REQUIRE(h.drawing() == before);
}

TEST_CASE("a rectangular detail cuts an arc at a corner it passes through and keeps nothing of an arc tangent to a side") {
  Holed h(100.0, 60.0, {{50.0, 30.0, 20.0}});
  const double k = 10.0 / std::numbers::sqrt2;
  // From x 50 to the point at 45 degrees, from that point up: the arc from 45 to 90 degrees.
  const auto corner = h.ok("drawingView.add", {{"type", "detail"}, {"parent", h.top}, {"boundary", "rectangular"}, {"center", {50.0 + k / 2.0, (30.0 + k + 60.0) / 2.0}},
                                               {"size", {k, 60.0 - 30.0 - k}}, {"origin", {300.0, 200.0}}})["id"]
                          .get<std::uint32_t>();
  const Json atCorner = h.ok("drawingView.curves", {{"id", corner}});
  double arc = 0.0;
  for (const auto& [category, curves] : atCorner["curves"].items()) {
    for (const Json& curve : curves) {
      arc += curve["type"] == "circle" ? curve["length"].get<double>() : 0.0;
    }
  }
  REQUIRE_THAT(arc, WithinAbs(2.0 * 10.0 * std::numbers::pi / 4.0, 1e-6));
  // The circle touches y = 40 at one point only: nothing of it is inside.
  const auto tangent = h.ok("drawingView.add", {{"type", "detail"}, {"parent", h.top}, {"boundary", "rectangular"}, {"center", {50.0, 45.0}}, {"size", {40.0, 10.0}},
                                                {"origin", {300.0, 100.0}}})["id"]
                           .get<std::uint32_t>();
  REQUIRE_THAT(curveLength(h.ok("drawingView.curves", {{"id", tangent}})), WithinAbs(0.0, 1e-6));
}

TEST_CASE("an auxiliary view is projected square to an inclined hinge line, lettered, and stays aligned along its axis") {
  Holed h(60.0, 60.0, {{30.0, 30.0, 10.0}});
  const double r = std::sqrt(0.5);
  // Hinge along the diagonal (1, 1) of the top view; the view placed up and to the left, 80 away.
  const auto aux = h.ok("drawingView.add", {{"type", "projected"}, {"parent", h.top}, {"hinge", {1.0, 1.0}}, {"origin", {100.0 - 80.0 * r + 3.0, 180.0 + 80.0 * r + 3.0}}})["id"]
                       .get<std::uint32_t>();
  const Json stored = h.viewOf(aux);
  REQUIRE_FALSE(stored.contains("side"));
  REQUIRE_THAT(stored["direction"][0].get<double>(), WithinAbs(-r, 1e-12));
  REQUIRE_THAT(stored["direction"][1].get<double>(), WithinAbs(r, 1e-12));
  REQUIRE_THAT(stored["distance"].get<double>(), WithinAbs(80.0, 1e-9));
  REQUIRE(stored["label"] == "A");
  REQUIRE_THAT(stored["frame"]["origin"][0].get<double>(), WithinAbs(100.0 - 80.0 * r, 1e-9));
  REQUIRE_THAT(stored["frame"]["origin"][1].get<double>(), WithinAbs(180.0 + 80.0 * r, 1e-9));
  // Seen across the diagonal: the block 60 sqrt 2 wide along the hinge and 20 deep, the hinge keeping
  // its slope on the sheet, so its box is (60 sqrt 2 + 20) / sqrt 2 each way.
  const Json laid = h.ok("drawingView.curves", {{"id", aux}});
  const double side = (60.0 * std::numbers::sqrt2 + 20.0) * r;
  REQUIRE_THAT(laid["bounds"]["max"][0].get<double>() - laid["bounds"]["min"][0].get<double>(), WithinAbs(side, 1e-6));
  REQUIRE_THAT(laid["bounds"]["max"][1].get<double>() - laid["bounds"]["min"][1].get<double>(), WithinAbs(side, 1e-6));
  REQUIRE(contains(textsOf(laid), "VIEW A"));
  // A dimension on it: an edge 20 deep, a corner of the block.
  Json corner;
  for (const Json& curve : laid["curves"]["visibleSharp"]) {
    if (curve["type"] == "line" && std::abs(curve["length"].get<double>() - 20.0) < 1e-6) {
      corner = curve;
    }
  }
  REQUIRE(corner.is_object());
  REQUIRE_THAT(measured(h, aux, {{{"source", corner["source"]}, {"point", "start"}}, {{"source", corner["source"]}, {"point", "end"}}}, {40.0, 260.0}),
               WithinAbs(20.0, 1e-6));
  // On the parent, first angle: the arrow on the side the view is seen from, down and to the right,
  // pointing up and to the left, and its letter.
  const Json parent = h.ok("drawingView.curves", {{"id", h.top}});
  REQUIRE(itemsOn(parent, "SECTION", "arrow").count == 1);
  REQUIRE(contains(textsOf(parent), "A"));
  for (const Json& item : parent["items"]) {
    if (item["kind"] == "arrow") {
      const auto& p = item["points"];
      REQUIRE(p[0][0].get<double>() > 130.0);
      REQUIRE(p[0][1].get<double>() < 210.0);
      const double dx = p[0][0].get<double>() - (p[1][0].get<double>() + p[2][0].get<double>()) / 2.0;
      const double dy = p[0][1].get<double>() - (p[1][1].get<double>() + p[2][1].get<double>()) / 2.0;
      REQUIRE_THAT((dx * -r + dy * r) / std::hypot(dx, dy), WithinAbs(1.0, 1e-9));
    }
  }

  // Moved along its axis only: the part of the move across it is dropped; behind its parent, refused.
  h.ok("drawingView.update", {{"id", aux}, {"origin", {100.0 - 100.0 * r + 5.0, 180.0 + 100.0 * r + 5.0}}});
  REQUIRE_THAT(h.viewOf(aux)["distance"].get<double>(), WithinAbs(100.0, 1e-9));
  const Json before = h.drawing();
  REQUIRE(!errorOf(h.run("drawingView.update", {{"id", aux}, {"origin", {150.0, 150.0}}})).empty());
  REQUIRE(!errorOf(h.run("drawingView.add", {{"type", "projected"}, {"parent", h.top}, {"hinge", {0.0, 0.0}}, {"origin", {10.0, 10.0}}})).empty());
  REQUIRE(!errorOf(h.run("drawingView.add", {{"type", "projected"}, {"parent", h.top}, {"hinge", {1.0, 1.0}}, {"origin", {110.0, 190.0}}})).empty());
  REQUIRE(!errorOf(h.run("drawingView.add", {{"type", "projected"}, {"parent", h.top}, {"side", "right"}, {"distance", 90.0}, {"label", "B"}})).empty());
  REQUIRE(!errorOf(h.run("drawingView.add", {{"type", "projected"}, {"parent", h.top}, {"direction", {1.0, 0.0}}, {"distance", 90.0}})).empty());
  REQUIRE(h.drawing() == before);
  // A hinge along an axis gives the orthographic view, with its side and no letter.
  const auto right = h.ok("drawingView.add", {{"type", "projected"}, {"parent", h.top}, {"hinge", {0.0, 2.0}}, {"origin", {200.0, 170.0}}})["id"].get<std::uint32_t>();
  REQUIRE(h.viewOf(right)["side"] == "right");
  REQUIRE_FALSE(h.viewOf(right).contains("label"));
  // Edited by a new hinge line: the steeper hinge (1, 2), the view staying on its side.
  h.ok("drawingView.update", {{"id", aux}, {"hinge", {1.0, 2.0}}});
  REQUIRE_THAT(h.viewOf(aux)["direction"][0].get<double>(), WithinAbs(-2.0 / std::sqrt(5.0), 1e-12));
  REQUIRE(errorOf(h.run("doc.undo", Json::object())).empty());
  REQUIRE_THAT(h.viewOf(aux)["direction"][0].get<double>(), WithinAbs(-r, 1e-12));

  // A section along the inclined hinge, through the hole: the diagonal 60 sqrt 2 less the hole, 20 deep.
  const auto cut = h.ok("drawingView.add", {{"type", "section"}, {"parent", h.top}, {"hinge", {1.0, 1.0}}, {"origin", {100.0 + 90.0 * r, 180.0 - 90.0 * r}},
                                            {"line", {{"points", {{30.0, 30.0}}}}}})["id"]
                       .get<std::uint32_t>();
  REQUIRE_THAT(totalArea(h.ok("drawingView.curves", {{"id", cut}})), WithinAbs((60.0 * std::numbers::sqrt2 - 10.0) * 20.0, 1e-6));
  REQUIRE(!errorOf(h.run("drawingView.add", {{"type", "section"}, {"parent", h.top}, {"hinge", {1.0, 1.0}}, {"origin", {100.0 + 90.0 * r, 180.0 - 90.0 * r}},
                                             {"line", {{"method", "half"}, {"points", {{30.0, 30.0}}}, {"half", "low"}}}}))
               .empty());
  // Reverse Cut Direction on a hinge at 120 degrees: seen from the other side, the hinge keeps its slope
  // on the sheet instead of being mirrored to 60 degrees.
  const double c120 = std::cos(120.0 * std::numbers::pi / 180.0);
  const double s120 = std::sin(120.0 * std::numbers::pi / 180.0);
  const auto inclined = h.ok("drawingView.add", {{"type", "section"}, {"parent", h.top}, {"hinge", {c120, s120}}, {"origin", {100.0 + 90.0 * s120, 180.0 - 90.0 * c120}},
                                                 {"line", {{"points", {{30.0, 30.0}}}}}})["id"]
                            .get<std::uint32_t>();
  const auto hingeSlope = [&](std::uint32_t id) {
    const Json frame = h.viewOf(id)["frame"];
    const std::array<double, 3> hinge{c120, s120, 0.0};
    const auto along = [&](const char* axis) {
      return hinge[0] * frame[axis][0].get<double>() + hinge[1] * frame[axis][1].get<double>() + hinge[2] * frame[axis][2].get<double>();
    };
    return std::fmod(std::atan2(along("up"), along("right")) * 180.0 / std::numbers::pi + 360.0, 180.0);
  };
  const auto sight = [&](std::uint32_t id) {
    const Json frame = h.viewOf(id)["frame"];
    const auto r3 = frame["right"].get<std::array<double, 3>>();
    const auto u3 = frame["up"].get<std::array<double, 3>>();
    return std::array<double, 3>{u3[1] * r3[2] - u3[2] * r3[1], u3[2] * r3[0] - u3[0] * r3[2], u3[0] * r3[1] - u3[1] * r3[0]};
  };
  REQUIRE_THAT(hingeSlope(inclined), WithinAbs(120.0, 1e-9));
  const auto before120 = sight(inclined);
  h.ok("drawingView.update", {{"id", inclined}, {"reversed", true}});
  REQUIRE_THAT(hingeSlope(inclined), WithinAbs(120.0, 1e-9));
  for (std::size_t k = 0; k < 3; ++k) {
    REQUIRE_THAT(sight(inclined)[k], WithinAbs(-before120[k], 1e-12));
  }
  // A new hinge along the axis the view is placed on, without an origin, is refused saying so.
  REQUIRE(errorOf(h.run("drawingView.update", {{"id", inclined}, {"hinge", {s120, -c120}}})).find("give an origin") != std::string::npos);
  REQUIRE(errorOf(h.run("drawingView.add", {{"type", "projected"}, {"parent", h.top}, {"hinge", {1.0, 1.0}}})).find("needs its origin") != std::string::npos);

  // A view of a delayed parent is delayed too, made from what its parent keeps.
  h.ok("drawingView.update", {{"id", h.top}, {"options", {{"autoUpdate", false}}}});
  const auto delayed = h.ok("drawingView.add", {{"type", "projected"}, {"parent", h.top}, {"hinge", {1.0, -1.0}}, {"origin", {100.0 + 70.0 * r, 180.0 + 70.0 * r}}})["id"]
                           .get<std::uint32_t>();
  REQUIRE(h.viewOf(delayed)["options"]["autoUpdate"] == false);
  REQUIRE(errorOf(call(h.session, "feature.update", {{"doc", h.part}, {"id", 2}, {"params", holeAt(30.0, 30.0, 20.0)}})).empty());
  const Json held = h.ok("drawingView.curves", {{"id", delayed}});
  REQUIRE_THAT(held["bounds"]["max"][0].get<double>() - held["bounds"]["min"][0].get<double>(), WithinAbs(side, 1e-6));

  // Saved and opened again as it was.
  const Json all = h.drawing();
  const Json saved = call(h.session, "doc.save", {{"doc", h.doc}});
  Session other{"test"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  REQUIRE(errorOf(opened).empty());
  REQUIRE(call(other, "doc.state", {{"doc", opened["doc"]}})["drawing"]["views"].size() == all["views"].size());
  REQUIRE(call(other, "drawingView.curves", {{"doc", opened["doc"]}, {"id", aux}})["bounds"] == h.ok("drawingView.curves", {{"id", aux}})["bounds"]);
  // Its parent removed: the auxiliary view stays as a base view of its orientation, without its letter.
  h.ok("drawingView.remove", {{"id", h.top}});
  REQUIRE(h.viewOf(aux)["type"] == "base");
  REQUIRE_FALSE(h.viewOf(aux).contains("label"));
  REQUIRE(errorOf(h.run("doc.undo", Json::object())).empty());
  REQUIRE(h.viewOf(aux)["label"] == "A");
}

TEST_CASE("a point to point section unfolds its legs end to end along its hinge line") {
  // Legs through the hole at (20, 20), then across to the hole at (80, 40), then out.
  Holed h(100.0, 60.0, {{20.0, 20.0, 10.0}, {80.0, 40.0, 10.0}});
  const double legTwo = std::hypot(60.0, 20.0);
  const Json line = {{"method", "pointToPoint"}, {"points", {{-10.0, 20.0}, {20.0, 20.0}, {80.0, 40.0}, {110.0, 40.0}}}};
  const auto section = h.ok("drawingView.add", {{"type", "section"}, {"parent", h.top}, {"side", "below"}, {"distance", 90.0}, {"line", line}})["id"].get<std::uint32_t>();
  REQUIRE(h.viewOf(section)["line"] == line);
  const Json laid = h.ok("drawingView.curves", {{"id", section}});
  // Each leg's cut, 20 deep: 15 to the first hole, the middle leg less two half holes, 15 past the second.
  REQUIRE(laid["regions"].size() == 3);
  REQUIRE_THAT(totalArea(laid), WithinAbs((15.0 + legTwo - 10.0 + 15.0) * 20.0, 1e-6));
  // Laid end to end: the faces of the cut from x = 0 of the part, 30 + legTwo + 10 long on the sheet.
  double low = 1e9;
  double high = -1e9;
  Json middle;
  for (const Json& curve : laid["curves"]["visibleSharp"]) {
    if (curve["type"] != "line") {
      continue;
    }
    if (curve["source"]["ref"]["name"].get<std::string>().find("section:cut:") != std::string::npos) {
      for (const char* end : {"start", "end"}) {
        low = std::min(low, curve[end][0].get<double>());
        high = std::max(high, curve[end][0].get<double>());
      }
    }
    if (curve["source"]["ref"]["body"].get<std::string>().ends_with("@leg2") && std::abs(curve["length"].get<double>() - (legTwo - 10.0)) < 1e-6) {
      middle = curve;
    }
  }
  REQUIRE_THAT(high - low, WithinAbs(30.0 + legTwo + 10.0, 1e-6));
  REQUIRE_THAT(low, WithinAbs(100.0, 1e-6));
  REQUIRE(middle.is_object());
  // The legs of one body hatched alike.
  std::set<long> angles;
  for (const Json& item : laid["items"]) {
    if (item["layer"] == "HATCH") {
      const auto& p = item["points"];
      const double degrees = std::atan2(p[1][1].get<double>() - p[0][1].get<double>(), p[1][0].get<double>() - p[0][0].get<double>()) * 180.0 / std::numbers::pi;
      angles.insert(std::lround(degrees + 360.0) % 180);
    }
  }
  REQUIRE(angles == std::set<long>{45});
  REQUIRE(contains(textsOf(laid), "SECTION A-A"));
  // Dimensioned on the middle leg, where it is unfolded; the second hole narrowed, the dimension follows.
  REQUIRE_THAT(measured(h, section, {{{"source", middle["source"]}, {"point", "start"}}, {{"source", middle["source"]}, {"point", "end"}}},
                        {middle["start"][0].get<double>() + 10.0, 120.0}),
               WithinAbs(legTwo - 10.0, 1e-6));
  REQUIRE(errorOf(call(h.session, "feature.update", {{"doc", h.part}, {"id", 3}, {"params", holeAt(80.0, 40.0, 8.0)}})).empty());
  REQUIRE_THAT(h.ok("drawingDimension.list", Json::object())["dimensions"].back()["value"].get<double>(), WithinAbs(legTwo - 9.0, 1e-6));
  // On the parent: the line through the points, two arrows, two letters.
  const Json parent = h.ok("drawingView.curves", {{"id", h.top}});
  REQUIRE(itemsOn(parent, "SECTION", "arrow").count == 2);
  const auto texts = textsOf(parent);
  REQUIRE(std::count(texts.begin(), texts.end(), "A") == 2);

  // Refused whole: one point, a leg turning back, a leg along the direction of sight, two points alike.
  const Json before = h.drawing();
  REQUIRE(errorOf(h.run("drawingView.update", {{"id", section}, {"line", {{"method", "pointToPoint"}, {"points", {{1.0, 2.0}}}}}})).find("two points") != std::string::npos);
  REQUIRE(errorOf(h.run("drawingView.update", {{"id", section}, {"line", {{"method", "pointToPoint"}, {"points", {{0.0, 20.0}, {50.0, 20.0}, {40.0, 30.0}, {90.0, 30.0}}}}}}))
              .find("forward") != std::string::npos);
  REQUIRE(!errorOf(h.run("drawingView.update", {{"id", section}, {"line", {{"method", "pointToPoint"}, {"points", {{0.0, 20.0}, {50.0, 20.0}, {50.0, 40.0}, {90.0, 40.0}}}}}}))
               .empty());
  REQUIRE(!errorOf(h.run("drawingView.update", {{"id", section}, {"line", {{"method", "pointToPoint"}, {"points", {{0.0, 20.0}, {0.0, 20.0}}}}}})).empty());
  REQUIRE(h.drawing() == before);

  // A dimension on the third leg, which a line of two legs no longer has: retained, as on a lost `@turned` copy.
  Json third;
  const Json three = h.ok("drawingView.curves", {{"id", section}});
  for (const Json& curve : three["curves"]["visibleSharp"]) {
    if (curve["type"] == "line" && curve["source"]["ref"]["body"].get<std::string>().ends_with("@leg3")) {
      third = curve;
    }
  }
  REQUIRE(third.is_object());
  const auto onThird = h.ok("drawingDimension.add", {{"view", section},
                                                     {"references", {{{"source", third["source"]}, {"point", "start"}}, {{"source", third["source"]}, {"point", "end"}}}},
                                                     {"position", {third["start"][0].get<double>(), 125.0}}})["id"];

  // Saved and opened again with the same cut; changed, undone and redone.
  const Json again = h.ok("drawingView.curves", {{"id", section}});
  const Json saved = call(h.session, "doc.save", {{"doc", h.doc}});
  Session other{"test"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  REQUIRE(errorOf(opened).empty());
  REQUIRE(call(other, "drawingView.curves", {{"doc", opened["doc"]}, {"id", section}})["regions"] == again["regions"]);
  h.ok("drawingView.update", {{"id", section}, {"line", {{"method", "pointToPoint"}, {"points", {{-10.0, 10.0}, {110.0, 10.0}}}}}});
  REQUIRE(h.ok("drawingView.curves", {{"id", section}})["regions"].size() == 1);
  const Json listed = h.ok("drawingDimension.list", Json::object());
  int seen = 0;
  for (const Json& laid : listed["dimensions"]) {
    if (laid["id"] == onThird) {
      REQUIRE(laid["state"] == "retained");
      ++seen;
    }
  }
  REQUIRE(seen == 1);
  REQUIRE(errorOf(h.run("doc.undo", Json::object())).empty());
  REQUIRE(h.ok("drawingView.curves", {{"id", section}})["regions"] == again["regions"]);
  REQUIRE(errorOf(h.run("doc.redo", Json::object())).empty());
  REQUIRE(h.ok("drawingView.curves", {{"id", section}})["regions"].size() == 1);
}

TEST_CASE("each body cut by a section keeps its hatch, whatever another body becomes") {
  // Three separate blocks; the section below the top view, cut at y = 10, takes the first whole away.
  Session session{"test"};
  const auto part = newPart(session, "three");
  REQUIRE(errorOf(call(session, "feature.add", {{"doc", part}, {"type", "block"}, {"params", {{"origin", {0.0, 30.0, 0.0}}, {"dx", 20.0}, {"dy", 20.0}, {"dz", 10.0}}}})).empty());
  for (const double x : {30.0, 60.0}) {
    REQUIRE(errorOf(call(session, "feature.add",
                         {{"doc", part}, {"type", "block"}, {"params", {{"origin", {x, 0.0, 0.0}}, {"dx", 20.0}, {"dy", 20.0}, {"dz", 10.0}, {"boolean", "none"}}}}))
                .empty());
  }
  const Json created = call(session, "drawing.create", {{"part", part}});
  REQUIRE(errorOf(created).empty());
  const auto& doc = created["doc"];
  const auto top = call(session, "drawingView.add", {{"doc", doc}, {"sheet", created["sheet"]}, {"orientation", "top"}, {"origin", {100.0, 180.0}}})["id"];
  const Json section = call(session, "drawingView.add", {{"doc", doc}, {"type", "section"}, {"parent", top}, {"side", "below"}, {"distance", 90.0}, {"line", {{"points", {{50.0, 10.0}}}}}});
  REQUIRE(errorOf(section).empty());
  const Json laid = call(session, "drawingView.curves", {{"doc", doc}, {"id", section["id"]}});
  REQUIRE(laid["regions"].size() == 2);
  REQUIRE_THAT(totalArea(laid), WithinAbs(2.0 * 20.0 * 10.0, 1e-6));
  // The second and third bodies: 135 and 45 degrees, told apart.
  std::set<long> angles;
  for (const Json& item : laid["items"]) {
    if (item["layer"] == "HATCH") {
      const auto& p = item["points"];
      const double degrees = std::atan2(p[1][1].get<double>() - p[0][1].get<double>(), p[1][0].get<double>() - p[0][0].get<double>()) * 180.0 / std::numbers::pi;
      angles.insert(std::lround(degrees + 360.0) % 180);
    }
  }
  REQUIRE(angles == std::set<long>{45, 135});
}
