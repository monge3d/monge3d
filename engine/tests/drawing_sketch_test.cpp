// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

#include <array>
#include <cmath>
#include <cstdint>
#include <numbers>
#include <span>
#include <string>

#include "assembly_support.hpp"
#include "drawing_model.hpp"

using namespace assembled;

namespace {

// A block 100 x 50 x 20 on the origin, its drawing on an A3 sheet at 1:1 with a front view whose origin is at (200, 150).
struct Sketched {
  Session session{"test"};
  std::uint32_t part = 0;
  std::uint32_t doc = 0;
  std::uint32_t sheet = 0;
  std::uint32_t front = 0;

  Sketched() {
    part = blockPart(session, "part", 100.0, 50.0, 20.0);
    const Json created = call(session, "drawing.create", {{"part", part}});
    REQUIRE(errorOf(created).empty());
    doc = created["doc"].get<std::uint32_t>();
    sheet = created["sheet"].get<std::uint32_t>();
    front = ok("drawingView.add", {{"sheet", sheet}, {"orientation", "front"}, {"origin", {200.0, 150.0}}})["id"].get<std::uint32_t>();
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

  // The visible horizontal line of the front view highest on the sheet: the top edge of the block.
  Json topEdge() {
    const Json laid = ok("drawingView.curves", {{"id", front}});
    Json best;
    for (const Json& curve : laid["curves"]["visibleSharp"]) {
      if (curve["type"] == "line" && std::abs(curve["start"][1].get<double>() - curve["end"][1].get<double>()) < 1e-6 &&
          (best.is_null() || curve["start"][1].get<double>() > best["start"][1].get<double>())) {
        best = curve;
      }
    }
    REQUIRE_FALSE(best.is_null());
    return best;
  }
};

Json point(std::uint32_t id, double x, double y) { return {{"id", id}, {"type", "point"}, {"x", x}, {"y", y}}; }
Json line(std::uint32_t id, std::uint32_t p1, std::uint32_t p2) { return {{"id", id}, {"type", "line"}, {"p1", p1}, {"p2", p2}}; }

// A line 30 long kept 10 above the edge `source`, which the sketch references as line 3.
Json overEdge(const Json& source) {
  Json referenced = line(3, 1, 2);
  referenced["reference"] = {{"source", source}};
  return {{"entities", {point(1, 0.0, 0.0), point(2, 1.0, 0.0), referenced, point(4, 20.0, 26.0), point(5, 45.0, 29.0), line(6, 4, 5)}},
          {"constraints",
           {{{"id", 1}, {"type", "parallel"}, {"refs", {6, 3}}},
            {{"id", 2}, {"type", "pointLineDistance"}, {"refs", {4, 3}}, {"value", 10.0}},
            {{"id", 3}, {"type", "length"}, {"refs", {6}}, {"value", 30.0}}}}};
}

const Json& entity(const Json& sketch, std::uint32_t id) {
  for (const Json& one : sketch["entities"]) {
    if (one["id"] == id) {
      return one;
    }
  }
  FAIL("no entity " << id);
  static const Json none;
  return none;
}

// The one line the laid sketch draws, on the sheet.
std::array<std::array<double, 2>, 2> drawnLine(const Json& listed) {
  REQUIRE(listed["sketches"].size() == 1);
  const Json& items = listed["sketches"][0]["items"];
  REQUIRE(items.size() == 1);
  REQUIRE(items[0]["kind"] == "line");
  return {items[0]["points"][0].get<std::array<double, 2>>(), items[0]["points"][1].get<std::array<double, 2>>()};
}

// A sheet written as DXF through the request the interface sends.
std::string dxfOf(Session& session, std::uint32_t doc, std::uint32_t sheet) {
  protocol::Writer body;
  body.u32(doc);
  body.u32(sheet);
  body.u32(static_cast<std::uint32_t>(model::drawing::ExportFormat::Dxf));
  std::uint16_t status = 0;
  const auto response = exchange(session, std::move(body), protocol::Opcode::ExportDrawing, status);
  REQUIRE(status == 0);
  protocol::Reader reader{std::span<const std::byte>(response).subspan(8)};
  const auto bytes = reader.array<char>();
  return {bytes.begin(), bytes.end()};
}

std::size_t countOf(const std::string& text, const std::string& word) {
  std::size_t count = 0;
  for (std::size_t at = text.find(word); at != std::string::npos; at = text.find(word, at + 1)) {
    ++count;
  }
  return count;
}

}  // namespace

TEST_CASE("a sketch of a view holds to the edge it references, is drawn on the sheet and follows the edge through an update, a save and a reopening") {
  Sketched t;
  const Json edge = t.topEdge();
  const double top = edge["start"][1].get<double>();
  REQUIRE_THAT(top, WithinAbs(170.0, 1e-6));
  Json params = overEdge(edge["source"]);
  params["view"] = t.front;
  const Json set = t.ok("drawingSketch.set", params);
  REQUIRE(set["solved"] == true);
  REQUIRE(set["failed"].empty());
  // In the view at full scale: the edge runs at z 20, the line 10 above it, 30 long.
  CHECK_THAT(entity(set, 1)["y"].get<double>(), WithinAbs(20.0, 1e-6));
  CHECK_THAT(entity(set, 4)["y"].get<double>(), WithinAbs(30.0, 1e-6));
  CHECK_THAT(entity(set, 5)["y"].get<double>(), WithinAbs(30.0, 1e-6));
  CHECK_THAT(std::abs(entity(set, 5)["x"].get<double>() - entity(set, 4)["x"].get<double>()), WithinAbs(30.0, 1e-6));

  const Json listed = t.ok("drawingSketch.list", {{"sheet", t.sheet}});
  REQUIRE(listed["sketches"][0]["entities"].size() == 6);
  REQUIRE(listed["sketches"][0]["lost"].empty());
  auto drawn = drawnLine(listed);
  CHECK_THAT(drawn[0][1], WithinAbs(180.0, 1e-6));
  CHECK_THAT(drawn[1][1], WithinAbs(180.0, 1e-6));
  CHECK_THAT(std::abs(drawn[1][0] - drawn[0][0]), WithinAbs(30.0, 1e-6));

  // The part grows 5 taller: its top edge rises, and the line with it, on the side it was.
  REQUIRE(errorOf(call(t.session, "feature.update", {{"doc", t.part}, {"id", 1}, {"params", {{"dx", 100.0}, {"dy", 50.0}, {"dz", 25.0}}}})).empty());
  t.ok("drawing.updateViews", {{"views", {t.front}}});
  drawn = drawnLine(t.ok("drawingSketch.list", {{"sheet", t.sheet}}));
  CHECK_THAT(drawn[0][1], WithinAbs(185.0, 1e-6));
  CHECK_THAT(drawn[1][1], WithinAbs(185.0, 1e-6));
  CHECK_THAT(std::abs(drawn[1][0] - drawn[0][0]), WithinAbs(30.0, 1e-6));

  const Json saved = call(t.session, "doc.save", {{"doc", t.doc}});
  REQUIRE(errorOf(saved).empty());
  Session other{"test"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  REQUIRE(errorOf(opened).empty());
  const Json reopened = call(other, "drawingSketch.list", {{"doc", opened["doc"]}});
  REQUIRE(errorOf(reopened).empty());
  const auto again = drawnLine(reopened);
  CHECK_THAT(again[0][1], WithinAbs(185.0, 1e-6));
  CHECK_THAT(std::abs(again[1][0] - again[0][0]), WithinAbs(30.0, 1e-6));

  // Its view gone, the sketch goes with it.
  t.ok("drawingView.remove", {{"id", t.front}});
  CHECK_FALSE(t.drawing().contains("sketches"));
}

TEST_CASE("a sketch of the sheet is drawn and exported where it is, and an empty one takes it away") {
  Sketched t;
  const std::string before = dxfOf(t.session, t.doc, t.sheet);
  const Json circle = {{"id", 2}, {"type", "circle"}, {"center", 1}, {"radius", 12.0}};
  const Json set = t.ok("drawingSketch.set", {{"sheet", t.sheet},
                                              {"entities", {point(1, 50.0, 60.0), circle}},
                                              {"constraints", {{{"id", 1}, {"type", "radius"}, {"refs", {2}}, {"value", 15.0}}}}});
  REQUIRE(set["solved"] == true);
  CHECK(set["dof"] == 2);
  const Json listed = t.ok("drawingSketch.list", {});
  REQUIRE(listed["sketches"].size() == 1);
  const Json& items = listed["sketches"][0]["items"];
  REQUIRE(items.size() == 1);
  CHECK(items[0]["kind"] == "arc");
  CHECK_THAT(items[0]["radius"].get<double>(), WithinAbs(15.0, 1e-6));
  CHECK_THAT(items[0]["center"][0].get<double>(), WithinAbs(50.0, 1e-6));
  CHECK_THAT(items[0]["center"][1].get<double>(), WithinAbs(60.0, 1e-6));
  const std::string after = dxfOf(t.session, t.doc, t.sheet);
  CHECK(countOf(after, "\nCIRCLE") == countOf(before, "\nCIRCLE") + 1);

  t.ok("drawingSketch.set", {{"sheet", t.sheet}, {"entities", Json::array()}, {"constraints", Json::array()}});
  CHECK_FALSE(t.drawing().contains("sketches"));
  CHECK(t.ok("drawingSketch.list", {})["sketches"].empty());
}

TEST_CASE("a reference curve of a drawing sketch is neither laid out nor exported outside its editing") {
  Sketched t;
  const std::string before = dxfOf(t.session, t.doc, t.sheet);
  const Json circle = {{"id", 2}, {"type", "circle"}, {"center", 1}, {"radius", 12.0}};
  const Json reference = {{"id", 3}, {"type", "circle"}, {"center", 1}, {"radius", 20.0}, {"construction", true}};
  t.ok("drawingSketch.set", {{"sheet", t.sheet}, {"entities", {point(1, 50.0, 60.0), circle, reference}}, {"constraints", Json::array()}});
  const Json listed = t.ok("drawingSketch.list", {});
  const Json& items = listed["sketches"][0]["items"];
  REQUIRE(items.size() == 1);
  CHECK(items[0]["entity"] == 2);
  CHECK_THAT(items[0]["radius"].get<double>(), WithinAbs(12.0, 1e-6));
  CHECK(t.drawing()["sketches"][0]["entities"].size() == 3);
  CHECK(countOf(dxfOf(t.session, t.doc, t.sheet), "\nCIRCLE") == countOf(before, "\nCIRCLE") + 1);
}

TEST_CASE("a sketch of a drawing is refused what it cannot hold, the drawing left as it was") {
  Sketched t;
  const Json edge = t.topEdge();
  const Json before = t.drawing();
  Json onSheet = overEdge(edge["source"]);
  onSheet["sheet"] = t.sheet;
  CHECK(errorOf(t.run("drawingSketch.set", onSheet)) == "only the sketch of a view references its edges");
  Json both = overEdge(edge["source"]);
  both["sheet"] = t.sheet;
  both["view"] = t.front;
  CHECK(errorOf(t.run("drawingSketch.set", both)) == "a sketch of a drawing belongs to a sheet or to a view: name one");
  Json lost = overEdge({{"edge", "nothing:9"}});
  lost["view"] = t.front;
  CHECK_FALSE(errorOf(t.run("drawingSketch.set", lost)).empty());
  CHECK(errorOf(t.run("drawingSketch.set", {{"view", 99}, {"entities", Json::array()}, {"constraints", Json::array()}})) == "the drawing has no view 99");
  CHECK(t.drawing() == before);
}

TEST_CASE("a curve of a view's sketch is not drawn across the span a break of the view takes away, and each item names its entity") {
  Sketched t;
  t.ok("drawingView.update", {{"id", t.front}, {"breaks", Json::array({Json{{"direction", "horizontal"}, {"from", 30.0}, {"to", 70.0}}})}});
  t.ok("drawingSketch.set", {{"view", t.front}, {"entities", {point(1, 0.0, 30.0), point(2, 100.0, 30.0), line(3, 1, 2)}}, {"constraints", Json::array()}});
  const Json listed = t.ok("drawingSketch.list", {{"sheet", t.sheet}});
  const Json& items = listed["sketches"][0]["items"];
  REQUIRE(items.size() == 2);
  double drawn = 0.0;
  for (const Json& item : items) {
    CHECK(item["entity"] == 3);
    REQUIRE(item["kind"] == "line");
    drawn += std::abs(item["points"][1][0].get<double>() - item["points"][0][0].get<double>());
  }
  // 100 long, 40 of it taken away; the two pieces stand the gap of 10 apart.
  CHECK_THAT(drawn, WithinAbs(60.0, 1e-6));
  const double between = std::abs(items[1]["points"][0][0].get<double>() - items[0]["points"][1][0].get<double>());
  CHECK_THAT(between, WithinAbs(10.0, 1e-6));
}

TEST_CASE("a sketch of the sheet keeps its coordinate system, its reference dimensions and its next id, and draws only its own curves") {
  Sketched t;
  Json xAxis = line(4, 1, 2);
  xAxis["construction"] = true;
  Json yAxis = line(5, 1, 3);
  yAxis["construction"] = true;
  const Json csys = {{"origin", 1}, {"xEnd", 2}, {"yEnd", 3}, {"x", 4}, {"y", 5}};
  const Json references = Json::array({Json{{"id", 20}, {"type", "length"}, {"refs", {8}}}});
  Json params = {{"sheet", t.sheet},
                 {"entities", {point(1, 0.0, 0.0), point(2, 100.0, 0.0), point(3, 0.0, 100.0), xAxis, yAxis, point(6, 40.0, 50.0), point(7, 90.0, 50.0), line(8, 6, 7)}},
                 {"constraints",
                  {{{"id", 9}, {"type", "fixed"}, {"refs", {1}}},
                   {{"id", 10}, {"type", "fixed"}, {"refs", {2}}},
                   {{"id", 11}, {"type", "fixed"}, {"refs", {3}}},
                   {{"id", 12}, {"type", "horizontal"}, {"refs", {8}}},
                   {{"id", 13}, {"type", "length"}, {"refs", {8}}, {"value", 30.0}}}},
                 {"csys", csys},
                 {"references", references},
                 {"nextId", 21}};
  const Json set = t.ok("drawingSketch.set", params);
  REQUIRE(set["solved"] == true);
  // The line alone is free: four coordinates less its direction and its length.
  CHECK(set["dof"] == 2);
  const Json stored = t.drawing()["sketches"][0];
  CHECK(stored["csys"] == csys);
  CHECK(stored["references"] == references);
  CHECK(stored["nextId"] == 21);

  const Json listed = t.ok("drawingSketch.list", {});
  REQUIRE(listed["sketches"].size() == 1);
  const Json& laid = listed["sketches"][0];
  CHECK(laid["csys"] == csys);
  CHECK(laid["nextId"] == 21);
  const auto drawn = drawnLine(listed);
  CHECK(laid["items"][0]["entity"] == 8);
  CHECK_THAT(std::hypot(drawn[1][0] - drawn[0][0], drawn[1][1] - drawn[0][1]), WithinAbs(30.0, 1e-6));
  CHECK_THAT(drawn[0][1], WithinAbs(drawn[1][1], 1e-9));

  const Json before = t.drawing();
  Json wrong = params;
  wrong["csys"]["x"] = 99;
  CHECK(errorOf(t.run("drawingSketch.set", wrong)) == "the coordinate system of a sketch names five of its entities: origin, xEnd, yEnd, x and y");
  Json badNext = params;
  badNext["nextId"] = -1;
  CHECK(errorOf(t.run("drawingSketch.set", badNext)) == "the next id of a sketch is a whole number");
  CHECK(t.drawing() == before);
}

namespace {

// A rectangle of four lines on shared corners, in millimetres of the view, entities 1 to 8.
Json rectangle(double x0, double y0, double x1, double y1) {
  return {{"entities", {point(1, x0, y0), point(2, x1, y0), point(3, x1, y1), point(4, x0, y1), line(5, 1, 2), line(6, 2, 3), line(7, 3, 4), line(8, 4, 1)}},
          {"constraints", Json::array()}};
}

double polygonArea(const Json& points) {
  double area = 0.0;
  for (std::size_t k = 0; k < points.size(); ++k) {
    const Json& a = points[k];
    const Json& b = points[(k + 1) % points.size()];
    area += a[0].get<double>() * b[1].get<double>() - a[1].get<double>() * b[0].get<double>();
  }
  return std::abs(area) / 2.0;
}

double regionsArea(const Json& laid) {
  double area = 0.0;
  for (const Json& region : laid["regions"]) {
    area += region["area"].get<double>();
  }
  return area;
}

}  // namespace

TEST_CASE("the curves of a view's sketch bound a crosshatch, about a point or picked, and the hatch follows the sketch") {
  Sketched t;
  // Beside the block, 20 x 10 in the view at 1:1: on the sheet 320..340 by 150..160.
  Json params = rectangle(120.0, 0.0, 140.0, 10.0);
  params["view"] = t.front;
  t.ok("drawingSketch.set", params);
  const auto hatchOf = [&](std::uint32_t id) {
    const Json listed = t.ok("drawingAnnotation.list", Json::object());
    for (const Json& one : listed["annotations"]) {
      if (one["id"] == id) {
        return one;
      }
    }
    FAIL("no annotation " << id);
    return Json();
  };
  const auto around = t.ok("drawingAnnotation.add", {{"kind", "crosshatch"}, {"view", t.front}, {"boundary", {{"point", {330.0, 155.0}}}}})["id"].get<std::uint32_t>();
  const Json laid = hatchOf(around);
  REQUIRE(laid["state"] == "upToDate");
  REQUIRE(laid["loops"] == 1);
  REQUIRE_THAT(laid["filledArea"].get<double>(), WithinAbs(200.0, 1e-6));

  const Json sources = Json::array({{{"sketch", 5}}, {{"sketch", 6}}, {{"sketch", 7}}, {{"sketch", 8}}});
  const auto picked = t.ok("drawingAnnotation.add", {{"kind", "areaFill"}, {"view", t.front}, {"boundary", {{"curves", sources}}}})["id"].get<std::uint32_t>();
  REQUIRE_THAT(hatchOf(picked)["filledArea"].get<double>(), WithinAbs(200.0, 1e-6));

  // Widened to 30: both regions are found again in the sketch as it is now.
  params = rectangle(120.0, 0.0, 150.0, 10.0);
  params["view"] = t.front;
  t.ok("drawingSketch.set", params);
  CHECK_THAT(hatchOf(around)["filledArea"].get<double>(), WithinAbs(300.0, 1e-6));
  CHECK_THAT(hatchOf(picked)["filledArea"].get<double>(), WithinAbs(300.0, 1e-6));
  // Taken away: neither region is found, both hatches are retained.
  t.ok("drawingSketch.set", {{"view", t.front}, {"entities", Json::array()}, {"constraints", Json::array()}});
  CHECK(hatchOf(around)["state"] == "retained");
  CHECK(hatchOf(picked)["state"] == "retained");
}

TEST_CASE("a break-out section bounded by curves of the view's sketch cuts inside their loop and follows the sketch") {
  Sketched t;
  Json params = rectangle(20.0, 5.0, 40.0, 15.0);
  params["view"] = t.front;
  t.ok("drawingSketch.set", params);
  const Json ids = Json::array({5, 6, 7, 8});
  const auto bounded = [](const Json& curves) { return Json::array({Json{{"sketch", curves}, {"boundary", Json::array()}, {"depth", -10.0}}}); };
  t.ok("drawingView.update", {{"id", t.front}, {"breakOuts", bounded(ids)}});
  const auto stored = [&]() {
    const Json drawing = t.drawing();
    for (const Json& view : drawing["views"]) {
      if (view["id"] == t.front) {
        return view["breakOuts"][0];
      }
    }
    FAIL("no view");
    return Json();
  };
  REQUIRE(stored()["sketch"] == ids);
  REQUIRE(stored()["boundary"].size() == 4);
  REQUIRE_THAT(polygonArea(stored()["boundary"]), WithinAbs(200.0, 1e-9));
  // The face the cut leaves at the depth plane, hatched: the loop of the sketch at 1:1.
  REQUIRE_THAT(regionsArea(t.ok("drawingView.curves", {{"id", t.front}})), WithinAbs(200.0, 1e-6));

  params = rectangle(20.0, 5.0, 50.0, 15.0);
  params["view"] = t.front;
  t.ok("drawingSketch.set", params);
  CHECK_THAT(polygonArea(stored()["boundary"]), WithinAbs(300.0, 1e-9));
  CHECK_THAT(regionsArea(t.ok("drawingView.curves", {{"id", t.front}})), WithinAbs(300.0, 1e-6));

  // One line taken out: the loop no longer closes, the break-out keeps the boundary it had.
  Json open = params;
  open["entities"].erase(open["entities"].size() - 1);
  t.ok("drawingSketch.set", open);
  CHECK_THAT(polygonArea(stored()["boundary"]), WithinAbs(300.0, 1e-9));
  CHECK(errorOf(t.run("drawingView.update", {{"id", t.front}, {"breakOuts", bounded(ids)}})) == "a break-out section is bounded by lines, arcs and circles of the sketch of its view");
  CHECK(errorOf(t.run("drawingView.update", {{"id", t.front}, {"breakOuts", bounded(Json::array({5, 6, 7}))}})) == "the sketch curves of a break-out section make one closed loop");

  // A circle alone, 5 in radius: 48 chords, which the cut follows.
  const Json circle = {{"view", t.front}, {"entities", {point(1, 30.0, 10.0), {{"id", 2}, {"type", "circle"}, {"center", 1}, {"radius", 5.0}}}}, {"constraints", Json::array()}};
  t.ok("drawingSketch.set", circle);
  t.ok("drawingView.update", {{"id", t.front}, {"breakOuts", bounded(Json::array({2}))}});
  const double chords = 0.5 * 48.0 * 25.0 * std::sin(2.0 * std::numbers::pi / 48.0);
  CHECK(stored()["boundary"].size() == 48);
  CHECK_THAT(polygonArea(stored()["boundary"]), WithinAbs(chords, 1e-9));
  CHECK_THAT(regionsArea(t.ok("drawingView.curves", {{"id", t.front}})), WithinAbs(chords, 1e-3));
}

namespace {

std::string exported(Session& session, std::uint32_t doc, std::uint32_t sheet, model::drawing::ExportFormat format) {
  protocol::Writer body;
  body.u32(doc);
  body.u32(sheet);
  body.u32(static_cast<std::uint32_t>(format));
  std::uint16_t status = 0;
  const auto response = exchange(session, std::move(body), protocol::Opcode::ExportDrawing, status);
  REQUIRE(status == 0);
  protocol::Reader reader{std::span<const std::byte>(response).subspan(8)};
  const auto bytes = reader.array<char>();
  return {bytes.begin(), bytes.end()};
}

const Json& shownFor(const Json& laid, std::uint32_t constraint) {
  for (const Json& one : laid["dimensions"]) {
    if (one["constraint"] == constraint) {
      return one;
    }
  }
  FAIL("no dimension for constraint " << constraint);
  static const Json none;
  return none;
}

}  // namespace

TEST_CASE("a finished sketch shows its dimensions as drawing dimensions, and its constraint symbols when asked, on the sheet and in SVG and DXF") {
  Sketched t;
  const std::string before = exported(t.session, t.doc, t.sheet, model::drawing::ExportFormat::Dxf);
  const Json circle = {{"id", 8}, {"type", "circle"}, {"center", 7}, {"radius", 10.0}};
  Json params = {{"sheet", t.sheet},
                 {"entities", {point(1, 40.0, 50.0), point(2, 90.0, 50.0), line(3, 1, 2), point(7, 150.0, 100.0), circle}},
                 {"constraints",
                  {{{"id", 4}, {"type", "fixed"}, {"refs", {1}}},
                   {{"id", 5}, {"type", "horizontal"}, {"refs", {3}}},
                   {{"id", 6}, {"type", "length"}, {"refs", {3}}, {"value", 30.0}, {"label", {55.0, 40.0}}},
                   {{"id", 9}, {"type", "radius"}, {"refs", {8}}, {"value", 12.0}}}},
                 {"references", Json::array({Json{{"id", 10}, {"type", "hdistance"}, {"refs", {1, 7}}, {"label", {100.0, 130.0}}}})}};
  REQUIRE(t.ok("drawingSketch.set", params)["solved"] == true);
  Json laid = t.ok("drawingSketch.list", {})["sketches"][0];
  REQUIRE(laid["dimensions"].size() == 3);
  CHECK(laid["symbols"].empty());

  const Json& length = shownFor(laid, 6);
  CHECK(length["text"] == "30");
  CHECK(length["type"] == "aligned");
  CHECK(length["reference"] == false);
  CHECK_THAT(length["value"].get<double>(), WithinAbs(30.0, 1e-6));
  // The text at its label, a text gap above the dimension line, which runs at the label's height.
  CHECK_THAT(length["textPosition"][0].get<double>(), WithinAbs(55.0, 1e-6));
  CHECK_THAT(length["textPosition"][1].get<double>(), WithinAbs(41.0, 1e-6));
  CHECK_THAT(length["dimensionLine"]["start"][1].get<double>(), WithinAbs(40.0, 1e-6));
  CHECK(length["arrows"].size() == 2);
  CHECK(length["extensionLines"].size() == 2);
  CHECK(length["label"] == Json::array({55.0, 40.0}));

  const Json& radius = shownFor(laid, 9);
  CHECK(radius["text"] == "R12");
  CHECK(radius["type"] == "radius");
  // Never placed: beyond the rim, the label given back where it was laid.
  CHECK(std::hypot(radius["label"][0].get<double>() - 150.0, radius["label"][1].get<double>() - 100.0) > 12.0);

  const Json& reference = shownFor(laid, 10);
  CHECK(reference["text"] == "(110)");
  CHECK(reference["type"] == "horizontal");
  CHECK(reference["reference"] == true);

  const std::string dxf = exported(t.session, t.doc, t.sheet, model::drawing::ExportFormat::Dxf);
  CHECK(countOf(dxf, "\nTEXT") == countOf(before, "\nTEXT") + 3);
  CHECK(dxf.find("\nR12\n") != std::string::npos);
  CHECK(dxf.find("\n(110)\n") != std::string::npos);
  CHECK(countOf(dxf, "\nSOLID") >= countOf(before, "\nSOLID") + 5);
  const std::string svg = exported(t.session, t.doc, t.sheet, model::drawing::ExportFormat::Svg);
  CHECK(svg.find(">30</text>") != std::string::npos);
  CHECK(svg.find(">R12</text>") != std::string::npos);

  params["constraintSymbols"] = true;
  t.ok("drawingSketch.set", params);
  laid = t.ok("drawingSketch.list", {})["sketches"][0];
  CHECK(laid["constraintSymbols"] == true);
  REQUIRE(laid["symbols"].size() == 2);
  CHECK(laid["symbols"][0]["kind"] == "fixed");
  CHECK(laid["symbols"][1]["kind"] == "horizontal");
  CHECK(laid["symbols"][1]["constraint"] == 5);
  // The bar of Horizontal beside the middle of the line, above it.
  const Json& bar = laid["symbols"][1]["items"][0];
  CHECK(bar["kind"] == "line");
  CHECK_THAT((bar["points"][0][0].get<double>() + bar["points"][1][0].get<double>()) / 2.0, WithinAbs(55.0, 1e-6));
  CHECK(bar["points"][0][1].get<double>() > 50.0);
  CHECK(countOf(exported(t.session, t.doc, t.sheet, model::drawing::ExportFormat::Dxf), "\nLINE") > countOf(dxf, "\nLINE"));

  params["constraintSymbols"] = "yes";
  CHECK_FALSE(errorOf(t.run("drawingSketch.set", params)).empty());

  // On a sheet in inches the values are written in inches, like the other dimensions of the drawing.
  t.ok("sheet.update", {{"id", t.sheet}, {"units", "in"}});
  laid = t.ok("drawingSketch.list", {})["sketches"][0];
  CHECK(shownFor(laid, 6)["text"] == "1.181");
  CHECK(shownFor(laid, 9)["text"] == "R0.472");
  CHECK(shownFor(laid, 10)["text"] == "(4.331)");
  CHECK_THAT(shownFor(laid, 6)["value"].get<double>(), WithinAbs(30.0, 1e-6));
}
