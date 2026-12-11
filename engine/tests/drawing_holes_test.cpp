// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

#include <array>
#include <cmath>
#include <cstdint>
#include <functional>
#include <numbers>
#include <set>
#include <span>
#include <string>
#include <utility>
#include <vector>

#include "assembly_support.hpp"
#include "drawing_holes.hpp"

using namespace assembled;

namespace {

bool near(const Json& value, double expected) { return std::abs(value.get<double>() - expected) < 1e-6; }

Json pointAt(double x, double y, double z) { return {{"type", "point"}, {"at", {x, y, z}}}; }

Json hole(Json points, Json more) {
  Json params = {{"points", std::move(points)}, {"direction", "normalToFace"}};
  for (const auto& [key, value] : more.items()) {
    params[key] = value;
  }
  return params;
}

// A plate 160 x 100 x 25 with, along y = 80, a simple through hole, a blind one, a counterbore, a
// countersink and a threaded hole, and a pattern of four through holes; its drawing at 1:2, a top
// view whose origin is at (60, 180) and a section through the row of five below it.
struct Plate {
  Session session{"test"};
  std::uint32_t part = 0;
  std::uint32_t doc = 0;
  std::uint32_t sheet = 0;
  std::uint32_t top = 0;
  std::uint32_t section = 0;

  void feature(const std::string& type, const Json& params) {
    const Json added = call(session, "feature.add", {{"doc", part}, {"type", type}, {"params", params}});
    INFO(type << " " << added.dump());
    REQUIRE(errorOf(added).empty());
    REQUIRE(added.value("error", "").empty());
  }

  Plate() {
    part = blockPart(session, "plate", 160.0, 100.0, 25.0);
    const Json through = {{"depthLimit", "throughBody"}};
    feature("hole", hole({pointAt(20.0, 80.0, 25.0)}, {{"diameter", 8.5}, {"depthLimit", "throughBody"}}));
    feature("hole", hole({pointAt(50.0, 80.0, 25.0)}, {{"diameter", 10.0}, {"depthLimit", "value"}, {"depth", 12.0}}));
    feature("hole", hole({pointAt(80.0, 80.0, 25.0)},
                         {{"form", "counterbored"}, {"diameter", 9.0}, {"cboreDiameter", 15.0}, {"cboreDepth", 8.0}, {"depthLimit", "throughBody"}}));
    feature("hole", hole({pointAt(110.0, 80.0, 25.0)},
                         {{"form", "countersunk"}, {"diameter", 9.0}, {"csinkDiameter", 16.0}, {"csinkAngle", 90.0}, {"depthLimit", "throughBody"}}));
    feature("hole", hole({pointAt(140.0, 80.0, 25.0)},
                         {{"type", "threaded"}, {"size", "M10"}, {"threadDepthType", "custom"}, {"threadDepth", 15.0}, {"depthLimit", "value"}, {"depth", 18.0}}));
    feature("hole", hole({pointAt(30.0, 20.0, 25.0)}, {{"diameter", 6.6}, {"depthLimit", "throughBody"}}));
    feature("pattern", {{"features", {7}},
                        {"layout", "linear"},
                        {"direction1", {{"direction", {{"type", "datum"}, {"name", "X"}}}, {"count", 2}, {"pitch", 30.0}}},
                        {"direction2", {{"direction", {{"type", "datum"}, {"name", "Y"}}}, {"count", 2}, {"pitch", 25.0}}}});
    const Json created = call(session, "drawing.create", {{"part", part}, {"sheet", {{"scale", "1:2"}}}});
    REQUIRE(errorOf(created).empty());
    doc = created["doc"].get<std::uint32_t>();
    sheet = created["sheet"].get<std::uint32_t>();
    top = ok("drawingView.add", {{"sheet", sheet}, {"orientation", "top"}, {"origin", {60.0, 180.0}}})["id"].get<std::uint32_t>();
    section = ok("drawingView.add", {{"type", "section"}, {"parent", top}, {"side", "below"}, {"distance", 70.0}, {"line", {{"points", {{80.0, 80.0}}}}}})["id"]
                  .get<std::uint32_t>();
  }

  Json run(const std::string& method, Json params) {
    params["doc"] = doc;
    return call(session, method, params);
  }
  Json ok(const std::string& method, Json params) {
    Json result = run(method, std::move(params));
    INFO(method << " " << result.dump());
    REQUIRE(errorOf(result).empty());
    return result;
  }
  void refused(const std::string& method, Json params, const std::string& error) {
    const Json before = drawing();
    const Json result = run(method, std::move(params));
    INFO(method << " " << result.dump());
    REQUIRE(errorOf(result) == error);
    REQUIRE(drawing() == before);
  }
  Json drawing() { return call(session, "doc.state", {{"doc", doc}})["drawing"]; }
  Json annotations() { return ok("drawingAnnotation.list", Json::object())["annotations"]; }
  Json curves(std::uint32_t view) { return ok("drawingView.curves", {{"id", view}}); }

  // The circle of the top view `radius` across in the model about the model point (x, y).
  Json circle(double x, double y, double radius) {
    const Json laid = curves(top);
    for (const char* list : {"visibleSharp", "hiddenSharp"}) {
      for (const Json& curve : laid["curves"][list]) {
        if (curve["type"] == "circle" && near(curve["radius"], radius / 4.0) && near(curve["center"][0], 60.0 + x / 2.0) &&
            near(curve["center"][1], 180.0 + y / 2.0)) {
          return curve["source"];
        }
      }
    }
    FAIL("no circle of radius " << radius << " at " << x << ", " << y);
    return {};
  }
  // A callout on the circle, its text up and to the right of the hole.
  std::uint32_t callout(double x, double y, double radius) {
    const double cx = 60.0 + x / 2.0;
    const double cy = 180.0 + y / 2.0;
    return ok("drawingAnnotation.add",
              {{"kind", "holeCallout"},
               {"view", top},
               {"origin", {cx + 8.0, cy + 30.0}},
               {"leaders", {{{"reference", {{"source", circle(x, y, radius)}}}, {"at", {cx + radius / 4.0, cy}}}}}})["id"]
        .get<std::uint32_t>();
  }
};

Json laidOf(const Json& list, std::uint32_t id) {
  for (const Json& one : list) {
    if (one["id"] == id) {
      return one;
    }
  }
  FAIL("no annotation " << id);
  return {};
}

std::size_t countOf(const Json& items, const std::string& kind) {
  std::size_t count = 0;
  for (const Json& item : items) {
    count += item["kind"] == kind ? 1 : 0;
  }
  return count;
}

bool hasText(const Json& items, const std::string& text) {
  for (const Json& item : items) {
    if (item["kind"] == "text" && item["text"] == text) {
      return true;
    }
  }
  return false;
}

const std::string depth = "\xE2\x86\xA7";
const std::string cbore = "\xE2\x8C\xB4";
const std::string csink = "\xE2\x8C\xB5";
const std::string bore = "\xC3\x98";

// A block 60 x 40 x 25 changed by `build`, its drawing at 1:1 with a top view whose origin is at (100, 150).
struct Small {
  Session session{"test"};
  std::uint32_t part = 0;
  std::uint32_t doc = 0;
  std::uint32_t sheet = 0;
  std::uint32_t top = 0;

  explicit Small(const std::function<void(Small&)>& build) {
    part = blockPart(session, "small", 60.0, 40.0, 25.0);
    build(*this);
    const Json created = call(session, "drawing.create", {{"part", part}});
    REQUIRE(errorOf(created).empty());
    doc = created["doc"].get<std::uint32_t>();
    sheet = created["sheet"].get<std::uint32_t>();
    top = ok("drawingView.add", {{"sheet", sheet}, {"orientation", "top"}, {"origin", {100.0, 150.0}}})["id"].get<std::uint32_t>();
  }
  void feature(const std::string& type, const Json& params) {
    const Json added = call(session, "feature.add", {{"doc", part}, {"type", type}, {"params", params}});
    INFO(type << " " << added.dump());
    REQUIRE(errorOf(added).empty());
  }
  Json ok(const std::string& method, Json params) {
    params["doc"] = doc;
    Json result = call(session, method, params);
    INFO(method << " " << result.dump());
    REQUIRE(errorOf(result).empty());
    return result;
  }
  // The circle of a view `diameter` across about the point (x, y) of the sheet.
  Json circle(std::uint32_t view, double x, double y, double diameter) {
    const Json laid = ok("drawingView.curves", {{"id", view}});
    for (const char* list : {"visibleSharp", "hiddenSharp"}) {
      for (const Json& curve : laid["curves"][list]) {
        if (curve["type"] == "circle" && near(curve["radius"], diameter / 2.0) && near(curve["center"][0], x) && near(curve["center"][1], y)) {
          return curve["source"];
        }
      }
    }
    std::string seen;
    for (const auto& [list, curves] : laid["curves"].items()) {
      for (const Json& curve : curves) {
        seen += curve["type"] == "circle" ? list + " " + curve["center"].dump() + " r" + curve["radius"].dump() + "; " : "";
      }
    }
    FAIL("no circle " << diameter << " across at " << x << ", " << y << ": " << seen);
    return {};
  }
  // What a callout on the hole at (x, y) of the part, in the top view, would say, or the error refusing it.
  Json callout(double x, double y, double diameter) {
    Json params = {{"doc", doc},
                   {"kind", "holeCallout"},
                   {"view", top},
                   {"origin", {200.0, 250.0}},
                   {"leaders", {{{"reference", {{"source", circle(top, 100.0 + x, 150.0 + y, diameter)}}}, {"at", {100.0 + x + diameter / 2.0, 150.0 + y}}}}}};
    const Json result = call(session, "drawingAnnotation.preview", params);
    return result.contains("error") ? result["error"] : result["lines"];
  }
  // The descriptions of a hole table of the top view measured from the lower left corner of the block.
  Json descriptions() {
    const Json laid = ok("drawingView.curves", {{"id", top}});
    Json corner;
    for (const Json& curve : laid["curves"]["visibleSharp"]) {
      if (curve["type"] == "line" && near(curve["start"][1], 150.0) && near(curve["end"][1], 150.0)) {
        corner = {{"source", curve["source"]}, {"point", near(curve["start"][0], 100.0) ? "start" : "end"}};
      }
    }
    REQUIRE(corner.is_object());
    const std::uint32_t id = ok("drawingAnnotation.add", {{"kind", "holeTable"}, {"view", top}, {"references", {corner}}})["id"].get<std::uint32_t>();
    const Json listed = ok("drawingAnnotation.list", Json::object());
    Json out = Json::array();
    for (const Json& one : listed["annotations"]) {
      for (const Json& row : one["id"] == id ? one["rows"] : Json::array()) {
        out.push_back(row["description"]);
      }
    }
    return out;
  }
  Json table(std::uint32_t view, const Json& circleSource) {
    const std::uint32_t id = ok("drawingAnnotation.add", {{"kind", "holeTable"}, {"view", view}, {"references", {{{"source", circleSource}}}}})["id"].get<std::uint32_t>();
    const Json listed = ok("drawingAnnotation.list", Json::object());
    for (const Json& one : listed["annotations"]) {
      if (one["id"] == id) {
        return one;
      }
    }
    FAIL("no table");
    return {};
  }
};

const std::string times = "\xC3\x97";

std::string exported(Plate& p, std::uint32_t format) {
  protocol::Writer request;
  request.u32(p.doc);
  request.u32(p.sheet);
  request.u32(format);
  std::uint16_t status = 0;
  const auto response = exchange(p.session, std::move(request), protocol::Opcode::ExportDrawing, status);
  REQUIRE(status == 0);
  protocol::Reader reader{std::span<const std::byte>(response).subspan(8)};
  const auto bytes = reader.array<char>();
  return {bytes.begin(), bytes.end()};
}

}  // namespace

TEST_CASE("the callout of a hole is written from its feature: through, blind, counterbore, countersink, thread and a pattern", "[holes]") {
  Plate p;
  const std::uint32_t simple = p.callout(20.0, 80.0, 8.5);
  const std::uint32_t blind = p.callout(50.0, 80.0, 10.0);
  const std::uint32_t counterbored = p.callout(80.0, 80.0, 15.0);
  const std::uint32_t countersunk = p.callout(110.0, 80.0, 16.0);
  const std::uint32_t threaded = p.callout(140.0, 80.0, 8.5);
  const std::uint32_t patterned = p.callout(60.0, 45.0, 6.6);
  // Picked by the circle of the bore: the counterbore is found from it.
  const std::uint32_t byBore = p.callout(80.0, 80.0, 9.0);
  // What the command shows under the cursor before the click, stored nowhere.
  const Json preview = p.ok("drawingAnnotation.preview", {{"kind", "holeCallout"},
                                                         {"view", p.top},
                                                         {"origin", {150.0, 270.0}},
                                                         {"leaders", {{{"reference", {{"source", p.circle(110.0, 80.0, 16.0)}}}, {"at", {119.0, 220.0}}}}}});
  REQUIRE(preview["lines"].size() == 2);
  REQUIRE(countOf(preview["items"], "arrow") == 1);
  const Json laid = p.annotations();
  REQUIRE(laid.size() == 7);
  REQUIRE(laidOf(laid, simple)["lines"] == Json::array({bore + "8.5 THRU"}));
  REQUIRE(laidOf(laid, blind)["lines"] == Json::array({bore + "10 " + depth + "12"}));
  REQUIRE(laidOf(laid, counterbored)["lines"] == Json::array({bore + "9 THRU", cbore + " " + bore + "15 " + depth + "8"}));
  REQUIRE(laidOf(laid, byBore)["lines"] == laidOf(laid, counterbored)["lines"]);
  REQUIRE(laidOf(laid, countersunk)["lines"] == Json::array({bore + "9 THRU", csink + " " + bore + "16 \xC3\x97 90\xC2\xB0"}));
  REQUIRE(laidOf(laid, threaded)["lines"] == Json::array({"M10 " + depth + "15", bore + "8.5 " + depth + "18"}));
  REQUIRE(laidOf(laid, patterned)["lines"] == Json::array({"4 \xC3\x97 " + bore + "6.6 THRU"}));
  REQUIRE(laidOf(laid, patterned)["hole"]["count"] == 4);
  REQUIRE(laidOf(laid, blind)["text"] == bore + "10 " + depth + "12");
  for (const Json& one : laid) {
    REQUIRE(one["state"] == "upToDate");
    REQUIRE(one["kind"] == "holeCallout");
  }

  // The measures: the blind hole 10 across and 12 deep, the counterbore 15 by 8, the countersink 16 at 90 degrees.
  const Json b = laidOf(laid, blind)["hole"];
  REQUIRE(near(b["diameter"], 10.0));
  REQUIRE(near(b["depth"], 12.0));
  REQUIRE(b["through"] == false);
  REQUIRE(near(laidOf(laid, counterbored)["hole"]["cbore"]["depth"], 8.0));
  REQUIRE(near(laidOf(laid, countersunk)["hole"]["csink"]["angle"], 90.0));
  REQUIRE(laidOf(laid, threaded)["hole"]["thread"]["designation"] == "M10");

  // The symbols are strokes, not glyphs: the blind hole's callout writes two texts round its depth symbol,
  // and its leader ends on the circle, pointing at the centre, with one arrow.
  const Json items = laidOf(laid, blind)["items"];
  REQUIRE(hasText(items, bore + "10"));
  REQUIRE(hasText(items, "12"));
  REQUIRE(countOf(items, "polyline") == 3);
  REQUIRE(countOf(items, "arrow") == 1);
  const Json end = laidOf(laid, blind)["leaders"][0]["end"];
  REQUIRE(std::abs(std::hypot(end[0].get<double>() - 85.0, end[1].get<double>() - 220.0) - 2.5) < 1e-6);

  // In French, THRU is TRAVERSANT.
  p.ok("drawing.updateTitleBlock", {{"fields", {{"language", "fr"}}}});
  REQUIRE(laidOf(p.annotations(), simple)["lines"] == Json::array({bore + "8.5 TRAVERSANT"}));
}

TEST_CASE("a hole callout in a section view is read from the side, and follows the hole when it changes", "[holes]") {
  Plate p;
  // The wall of the blind hole cut through its axis: a vertical line 12 deep, 6 on the sheet.
  Json wall;
  const Json shown = p.curves(p.section);
  for (const char* list : {"visibleSharp", "visibleSilhouette"}) {
    for (const Json& curve : shown["curves"][list]) {
      if (curve["type"] == "line" && near(curve["start"][0], curve["end"][0].get<double>()) &&
          near(Json(std::abs(curve["end"][1].get<double>() - curve["start"][1].get<double>())), 6.0)) {
        wall = curve;
      }
    }
  }
  REQUIRE(wall.is_object());
  const double x = wall["start"][0].get<double>();
  const double y = (wall["start"][1].get<double>() + wall["end"][1].get<double>()) / 2.0;
  const std::uint32_t side = p.ok("drawingAnnotation.add", {{"kind", "holeCallout"},
                                                            {"view", p.section},
                                                            {"origin", {x + 10.0, y + 20.0}},
                                                            {"leaders", {{{"reference", {{"source", wall["source"]}, {"near", {x, y}}}}, {"at", {x, y}}}}}})["id"]
                                 .get<std::uint32_t>();
  // The edge where the bore meets its drill tip, seen edge on: an edge of what the cut leaves.
  Json rim;
  for (const Json& curve : shown["curves"]["visibleSharp"]) {
    if (curve["source"]["ref"]["name"] == "edge(hole:3:p1:tip|hole:3:p1:wall)") {
      rim = curve;
    }
  }
  REQUIRE(rim.is_object());
  const std::uint32_t byEdge = p.ok("drawingAnnotation.add", {{"kind", "holeCallout"},
                                                              {"view", p.section},
                                                              {"origin", {x - 30.0, y - 20.0}},
                                                              {"leaders", {{{"reference", {{"source", rim["source"]}}}, {"at", rim["start"]}}}}})["id"]
                                   .get<std::uint32_t>();
  const std::uint32_t top = p.callout(50.0, 80.0, 10.0);
  Json laid = p.annotations();
  REQUIRE(laidOf(laid, side)["lines"] == Json::array({bore + "10 " + depth + "12"}));
  REQUIRE(laidOf(laid, byEdge)["lines"] == Json::array({bore + "10 " + depth + "12"}));
  // The M10 thread cut through its axis, ISO 6410: thin lines at its root, 15 long (7.5 at 1:2) and 10
  // apart, and a thick line where it ends, from root to root.
  std::size_t roots = 0;
  std::size_t ends = 0;
  for (const Json& item : shown["items"]) {
    if (item["kind"] != "line") {
      continue;
    }
    const double length = std::hypot(item["points"][1][0].get<double>() - item["points"][0][0].get<double>(),
                                     item["points"][1][1].get<double>() - item["points"][0][1].get<double>());
    roots += near(Json(length), 7.5) && near(item["width"], 0.25) ? 1 : 0;
    ends += near(Json(length), 5.0) && near(item["width"], 0.5) ? 1 : 0;
  }
  REQUIRE(roots == 2);
  REQUIRE(ends == 1);
  REQUIRE(laidOf(laid, side)["hole"]["axis"] == "across");
  // The leader ends on the line where it was picked.
  REQUIRE(near(laidOf(laid, side)["leaders"][0]["end"][0], x));
  REQUIRE(near(laidOf(laid, side)["leaders"][0]["end"][1], y));

  // The hole made 11 across and 14 deep: both callouts say so.
  REQUIRE(errorOf(call(p.session, "feature.update", {{"doc", p.part}, {"id", 3}, {"params", hole({pointAt(50.0, 80.0, 25.0)}, {{"diameter", 11.0}, {"depthLimit", "value"}, {"depth", 14.0}})}})).empty());
  laid = p.annotations();
  REQUIRE(laidOf(laid, top)["lines"] == Json::array({bore + "11 " + depth + "14"}));
  REQUIRE(laidOf(laid, top)["state"] == "upToDate");

  // Suppressed, the hole is gone: the callout stays, retained, with what it showed when last listed, not
  // what it kept when it was made; moved, it keeps that.
  REQUIRE(errorOf(call(p.session, "feature.suppress", {{"doc", p.part}, {"id", 3}, {"suppressed", true}})).empty());
  laid = p.annotations();
  REQUIRE(laidOf(laid, top)["state"] == "retained");
  REQUIRE(laidOf(laid, top)["lines"] == Json::array({bore + "11 " + depth + "14"}));
  p.ok("drawingAnnotation.update", {{"id", top}, {"origin", {100.0, 260.0}}});
  REQUIRE(p.drawing()["annotations"][2]["hole"]["diameter"] == 11.0);
  REQUIRE(laidOf(p.annotations(), top)["lines"] == Json::array({bore + "11 " + depth + "14"}));
  REQUIRE(errorOf(call(p.session, "feature.suppress", {{"doc", p.part}, {"id", 3}, {"suppressed", false}})).empty());
  REQUIRE(laidOf(p.annotations(), top)["state"] == "upToDate");
}

TEST_CASE("a hole table lists the holes along the view, grouped and labelled, measured from its origin", "[holes]") {
  Plate p;
  // The lower left corner of the plate: an end of its lower edge in the top view.
  Json corner;
  const Json shown = p.curves(p.top);
  for (const Json& curve : shown["curves"]["visibleSharp"]) {
    if (curve["type"] == "line" && near(curve["start"][1], 180.0) && near(curve["end"][1], 180.0)) {
      corner = {{"source", curve["source"]}, {"point", near(curve["start"][0], 60.0) ? "start" : "end"}};
    }
  }
  REQUIRE(corner.is_object());
  // Every whole circle of the top view is the outline of a hole seen along its axis: each is marked `hole`; the
  // section, which sees them across, marks no circle `hole: true`, only numbers the lines of the holes.
  std::size_t marked = 0;
  for (const Json& curve : shown["curves"]["visibleSharp"]) {
    if (curve["type"] == "circle") {
      REQUIRE(curve.value("hole", false));
      ++marked;
    }
  }
  REQUIRE(marked >= 10);
  const Json across = p.curves(p.section);
  for (const auto& [category, list] : across["curves"].items()) {
    for (const Json& curve : list) {
      REQUIRE((!curve.contains("hole") || (curve["type"] == "line" && curve["hole"].is_number_integer())));
    }
  }
  const std::uint32_t table = p.ok("drawingAnnotation.add", {{"kind", "holeTable"}, {"view", p.top}, {"references", {corner}}})["id"].get<std::uint32_t>();
  // Placed above the title block against the right of the frame, by its lower right corner, stacked with the other tables.
  REQUIRE(!p.drawing()["annotations"][0].contains("origin"));
  const Json laid = laidOf(p.annotations(), table);
  REQUIRE(laid["origin"] == Json::array({410.0, 70.0}));
  REQUIRE(laid["state"] == "upToDate");
  REQUIRE(laid["columns"] == Json::array({"HOLE", "X", "Y", "DESCRIPTION"}));
  const Json& rows = laid["rows"];
  REQUIRE(rows.size() == 9);
  const auto row = [&](std::size_t i, const std::string& label, double x, double y, const std::string& description) {
    INFO(rows[i].dump());
    REQUIRE(rows[i]["label"] == label);
    REQUIRE(near(rows[i]["x"], x));
    REQUIRE(near(rows[i]["y"], y));
    REQUIRE(rows[i]["description"] == description);
  };
  row(0, "A1", 30.0, 45.0, bore + "6.6 THRU");
  row(1, "A2", 60.0, 45.0, bore + "6.6 THRU");
  row(2, "A3", 30.0, 20.0, bore + "6.6 THRU");
  row(3, "A4", 60.0, 20.0, bore + "6.6 THRU");
  row(4, "B1", 140.0, 80.0, "M10 " + depth + "15 / " + bore + "8.5 " + depth + "18");
  row(5, "C1", 20.0, 80.0, bore + "8.5 THRU");
  row(6, "D1", 80.0, 80.0, bore + "9 THRU / " + cbore + " " + bore + "15 " + depth + "8");
  row(7, "E1", 110.0, 80.0, bore + "9 THRU / " + csink + " " + bore + "16 \xC3\x97 90\xC2\xB0");
  row(8, "F1", 50.0, 80.0, bore + "10 " + depth + "12");
  // The grid: a bold outline, nine row lines and three column lines, thin; ten rows 7 high.
  const Json& items = laid["items"];
  REQUIRE(countOf(items, "polyline") >= 1);
  REQUIRE(near(laid["box"][1], 70.0));
  REQUIRE(near(laid["box"][3], 140.0));
  REQUIRE(near(laid["box"][2], 410.0));
  REQUIRE(hasText(items, "HOLE"));
  REQUIRE(hasText(items, "A4"));
  REQUIRE(hasText(items, "140"));
  // The labels beside the holes: A1 up and to the right of the hole at (30, 45), 3.3 in radius.
  REQUIRE(laid["labels"].size() == 9);
  REQUIRE(near(laid["labels"][0]["center"][0], 75.0));
  REQUIRE(near(laid["labels"][0]["center"][1], 202.5));
  // On a leader: the arrow on the circle at 45 degrees, 5 out to the elbow, a stub of 2.5, the label 1 beyond it.
  REQUIRE(near(laid["labels"][0]["tip"][0], 75.0 + 1.65 * std::sqrt(0.5)));
  REQUIRE(near(laid["labels"][0]["tip"][1], 202.5 + 1.65 * std::sqrt(0.5)));
  REQUIRE(near(laid["labels"][0]["at"][0], 75.0 + (1.65 + 5.0) * std::sqrt(0.5) + 2.5 + 1.0));
  // The origin shown on the view, the lower left corner of the plate, by a circle and two named axes; these and the
  // nine labels with their leaders are the items after the grid, which stay on the view when the table moves.
  REQUIRE(near(laid["holeOrigin"][0], 60.0));
  REQUIRE(near(laid["holeOrigin"][1], 180.0));
  REQUIRE(laid["viewItems"] == 7 + 9 * 4);
  // One box for the origin, one for each label with its leader, apart from the box of the table.
  REQUIRE(laid["viewBoxes"].size() == 1 + 9);
  REQUIRE(laid["viewBoxes"][0][0].get<double>() < 60.0);
  REQUIRE(laid["viewBoxes"][0][2].get<double>() > 70.0);
  REQUIRE(laid["viewBoxes"][1][0].get<double>() < laid["labels"][0]["tip"][0].get<double>() + 1e-9);
  REQUIRE(laid["viewBoxes"][1][2].get<double>() > laid["labels"][0]["at"][0].get<double>());
  const Json inView(items.end() - laid["viewItems"].get<std::ptrdiff_t>(), items.end());
  REQUIRE(countOf(inView, "arrow") == 2 + 9);
  REQUIRE(hasText(inView, "X"));
  REQUIRE(hasText(inView, "Y"));
  REQUIRE(hasText(inView, "A1"));
  REQUIRE(!hasText(inView, "HOLE"));
  REQUIRE(laid["box"][0].get<double>() > 200.0);

  // The origin changed through an edit: the centre of the simple hole at (20, 80); the rows measured from it.
  p.ok("drawingAnnotation.update", {{"id", table}, {"references", {{{"source", p.circle(20.0, 80.0, 8.5)}}}}});
  const Json moved = laidOf(p.annotations(), table);
  REQUIRE(near(moved["holeOrigin"][0], 70.0));
  REQUIRE(near(moved["holeOrigin"][1], 220.0));
  REQUIRE(near(moved["rows"][0]["x"], 10.0));
  REQUIRE(near(moved["rows"][0]["y"], -35.0));
  REQUIRE(moved["state"] == "upToDate");
  p.ok("drawingAnnotation.update", {{"id", table}, {"references", {corner}}});

  // A hole made bigger moves to its place in the table, and the table is moved by its corner.
  REQUIRE(errorOf(call(p.session, "feature.update", {{"doc", p.part}, {"id", 3}, {"params", hole({pointAt(50.0, 80.0, 25.0)}, {{"diameter", 11.0}, {"depthLimit", "value"}, {"depth", 12.0}})}})).empty());
  REQUIRE(laidOf(p.annotations(), table)["rows"][8]["description"] == bore + "11 " + depth + "12");
  p.ok("drawingAnnotation.update", {{"id", table}, {"origin", {300.0, 280.0}}});
  REQUIRE(near(laidOf(p.annotations(), table)["box"][2], 300.0));
  p.ok("drawing.updateTitleBlock", {{"fields", {{"language", "fr"}}}});
  REQUIRE(laidOf(p.annotations(), table)["columns"][0] == "TROU");
}

TEST_CASE("hole callouts and tables are refused whole when they cannot be made, undone, saved and exported", "[holes]") {
  Plate p;
  Json outline;
  const Json shown = p.curves(p.top);
  for (const Json& curve : shown["curves"]["visibleSharp"]) {
    if (curve["type"] == "line") {
      outline = curve;
    }
  }
  const Json empty = p.drawing();
  p.refused("drawingAnnotation.add", {{"kind", "holeCallout"}, {"view", p.top}, {"origin", {200.0, 250.0}}, {"leaders", {{{"reference", {{"source", outline["source"]}}}, {"at", outline["start"]}}}}},
            "the curve picked is not the edge or outline of a cylindrical hole");
  p.refused("drawingAnnotation.add", {{"kind", "holeCallout"}, {"view", p.top}, {"origin", {200.0, 250.0}}}, "a hole callout has one leader, {reference, at}, to a curve of the hole");
  p.refused("drawingAnnotation.add", {{"kind", "holeCallout"}, {"view", p.top}, {"origin", {200.0, 250.0}}, {"text", "X"}, {"leaders", Json::array()}}, "a holeCallout has no text");
  p.refused("drawingAnnotation.add", {{"kind", "holeTable"}, {"view", p.top}, {"references", {{{"source", outline["source"]}}}}},
            "the origin of a hole table is a vertex, the end of an edge or the centre of an arc");
  p.refused("drawingAnnotation.add", {{"kind", "holeTable"}, {"view", p.top}}, "a hole table needs its origin: a vertex or the centre of an arc of its view");
  // The section sees the holes across: none runs along it.
  Json cut;
  const Json cutView = p.curves(p.section);
  for (const Json& curve : cutView["curves"]["visibleSharp"]) {
    if (curve["type"] == "line") {
      cut = curve;
    }
  }
  p.refused("drawingAnnotation.add", {{"kind", "holeTable"}, {"view", p.section}, {"references", {{{"source", cut["source"]}, {"point", "start"}}}}},
            "the view shows no hole along its direction of sight");
  REQUIRE(p.drawing() == empty);

  const std::uint32_t callout = p.callout(50.0, 80.0, 10.0);
  const std::uint32_t table = p.ok("drawingAnnotation.add", {{"kind", "holeTable"}, {"view", p.top}, {"references", {{{"source", p.circle(20.0, 80.0, 8.5)}}}}})["id"]
                                  .get<std::uint32_t>();
  // Measured from the centre of the simple hole.
  REQUIRE(near(laidOf(p.annotations(), table)["rows"][0]["x"], 10.0));
  REQUIRE(near(laidOf(p.annotations(), table)["rows"][0]["y"], -35.0));
  p.refused("drawingAnnotation.update", {{"id", callout}, {"view", p.section}}, "a holeCallout keeps its view");
  p.ok("drawingAnnotation.update", {{"id", callout}, {"origin", {150.0, 260.0}}});

  const std::string svg = exported(p, 0);
  const std::string pdf = exported(p, 1);
  const std::string dxf = exported(p, 2);
  REQUIRE(svg.find(">HOLE<") != std::string::npos);
  REQUIRE(svg.find(">A4<") != std::string::npos);
  REQUIRE(svg.find(">" + bore + "10<") != std::string::npos);
  REQUIRE(pdf.find("(DESCRIPTION) Tj") != std::string::npos);
  REQUIRE(dxf.find("\nDESCRIPTION\n") != std::string::npos);
  REQUIRE(dxf.find("\n\\U+00D86.6 THRU\n") != std::string::npos);
  REQUIRE(dxf.find("\n\\U+00D810\n") != std::string::npos);

  const Json saved = call(p.session, "doc.save", {{"doc", p.doc}});
  Session other{"test"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  REQUIRE(errorOf(opened).empty());
  REQUIRE(call(other, "doc.state", {{"doc", opened["doc"]}})["drawing"] == p.drawing());
  REQUIRE(call(other, "drawingAnnotation.list", {{"doc", opened["doc"]}})["annotations"] == p.annotations());
  Json broken = Json::parse(saved["content"].get<std::string>());
  for (Json& part : broken["parts"]) {
    if (part["content"].contains("drawing")) {
      part["content"]["drawing"]["annotations"][0]["hole"]["diameter"] = "ten";
    }
  }
  REQUIRE(call(other, "doc.load", {{"content", broken.dump()}})["error"] == "the drawing of this file cannot be read");
  // A thread that stops needs its depth, a leader ends within its line, a counterbore has its diameter.
  const std::vector<std::function<void(Json&)>> breaks = {
      [](Json& a) { a["hole"]["thread"] = {{"designation", "M10"}, {"through", false}}; },
      [](Json& a) { a["leaders"][0]["along"] = 2.0; },
      [](Json& a) { a["hole"]["cbore"] = {{"depth", 8.0}, {"angle", 1.0}}; },
  };
  for (const auto& breaking : breaks) {
    Json wrong = Json::parse(saved["content"].get<std::string>());
    for (Json& part : wrong["parts"]) {
      if (part["content"].contains("drawing")) {
        breaking(part["content"]["drawing"]["annotations"][0]);
      }
    }
    REQUIRE(call(other, "doc.load", {{"content", wrong.dump()}})["error"] == "the drawing of this file cannot be read");
  }

  // Three steps: the callout, the table, the move; undone, then done again.
  for (int step = 0; step < 3; ++step) {
    REQUIRE(errorOf(p.run("doc.undo", Json::object())).empty());
  }
  REQUIRE(p.drawing() == empty);
  for (int step = 0; step < 3; ++step) {
    REQUIRE(errorOf(p.run("doc.redo", Json::object())).empty());
  }
  REQUIRE(p.drawing()["annotations"].size() == 2);
  // The view that goes takes them with it.
  p.ok("drawingView.remove", {{"id", p.top}});
  REQUIRE((!p.drawing().contains("annotations") || p.drawing()["annotations"].empty()));
}

TEST_CASE("the pure helpers: numbers, group letters and callout lines", "[holes]") {
  REQUIRE(model::drawing::decimal(8.5, 2) == "8.5");
  REQUIRE(model::drawing::decimal(10.0000001, 2) == "10");
  REQUIRE(model::drawing::decimal(-0.001, 2) == "0");
  const Json h = {{"diameter", 6.6}, {"through", true}, {"count", 4}, {"center", {0.0, 0.0}}};
  REQUIRE(model::drawing::plainOf(model::drawing::calloutOf(h, "en", true)[0]) == "4 \xC3\x97 " + bore + "6.6 THRU");
  REQUIRE(model::drawing::plainOf(model::drawing::calloutOf(h, "en", false)[0]) == bore + "6.6 THRU");
  const Json inch = {{"diameter", 6.35}, {"through", true}, {"center", {0.0, 0.0}}};
  REQUIRE(model::drawing::plainOf(model::drawing::calloutOf(inch, "en", false, 25.4)[0]) == bore + "0.250 THRU");
  const Json blind = {{"diameter", 6.35}, {"through", false}, {"depth", 12.7}, {"center", {0.0, 0.0}},
                      {"thread", {{"designation", "M8"}, {"through", false}, {"depth", 25.4}}}};
  const auto lines = model::drawing::calloutOf(blind, "en", false, 25.4);
  REQUIRE(model::drawing::plainOf(lines[0]) == "M8 \xE2\x86\xA7" "1.000");
  REQUIRE(model::drawing::plainOf(lines[1]) == bore + "0.250 \xE2\x86\xA7" "0.500");
  Json holes = Json::array();
  for (int k = 0; k < 22; ++k) {
    holes.push_back({{"diameter", 1.0 + k}, {"through", true}, {"center", {static_cast<double>(k), 0.0}}});
  }
  const Json rows = model::drawing::holeRows(holes, {0.0, 0.0}, "en");
  // I, O, Q, S, X and Z are skipped: the 20th group is Y, the 21st AA.
  REQUIRE(rows[19]["label"] == "Y1");
  REQUIRE(rows[20]["label"] == "AA1");
  REQUIRE(rows[8]["label"] == "J1");
}

TEST_CASE("a hole goes through only when nothing closes its bore", "[holes]") {
  const Json blind = Json::array({bore + "10 " + depth + "12"});
  SECTION("a blind hole whose bottom a cross drilling opens") {
    Small s([](Small& b) {
      b.feature("hole", hole({pointAt(30.0, 20.0, 25.0)}, {{"diameter", 10.0}, {"depthLimit", "value"}, {"depth", 12.0}}));
      b.feature("hole", hole({pointAt(0.0, 20.0, 12.0)}, {{"diameter", 8.0}, {"depthLimit", "throughBody"}}));
    });
    REQUIRE(s.callout(30.0, 20.0, 10.0) == blind);
  }
  SECTION("a bore with a spherical bottom, told by its shape") {
    Small s([](Small& b) {
      b.feature("cylinder", {{"point", {30.0, 20.0, 13.0}}, {"diameter", 10.0}, {"height", 13.0}, {"boolean", "subtract"}});
      b.feature("sphere", {{"center", {30.0, 20.0, 13.0}}, {"diameter", 10.0}, {"boolean", "subtract"}});
    });
    REQUIRE(s.callout(30.0, 20.0, 10.0) == blind);
  }
  SECTION("a hole stopped on an inclined plane") {
    Small s([](Small& b) {
      b.feature("hole", hole({pointAt(30.0, 20.0, 25.0)}, {{"diameter", 10.0}, {"depthLimit", "untilSelected"},
                                                           {"until", {{"type", "frame"}, {"frame", {{"origin", {0.0, 20.0, 10.0}}, {"x", {1.0, 0.0, 0.0}}, {"y", {0.0, 0.866025403784, 0.5}}, {"normal", {0.0, -0.5, 0.866025403784}}}}}}}));
    });
    const Json lines = s.callout(30.0, 20.0, 10.0);
    INFO(lines.dump());
    REQUIRE(lines.is_array());
    REQUIRE(lines[0].get<std::string>().starts_with(bore + "10 " + depth));
  }
  SECTION("a through hole closed by material added under it") {
    Small s([](Small& b) {
      b.feature("hole", hole({pointAt(30.0, 20.0, 25.0)}, {{"diameter", 10.0}, {"depthLimit", "throughBody"}}));
      b.feature("block", {{"origin", {0.0, 0.0, -5.0}}, {"dx", 60.0}, {"dy", 40.0}, {"dz", 5.0}, {"boolean", "unite"}});
    });
    REQUIRE(s.callout(30.0, 20.0, 10.0) == Json::array({bore + "10 " + depth + "25"}));
  }
}

TEST_CASE("a sheet in inches writes callouts and hole tables in inches, three decimals", "[holes]") {
  Small p([&](Small& b) { b.feature("hole", hole({pointAt(30.0, 20.0, 25.0)}, {{"diameter", 6.35}, {"depthLimit", "value"}, {"depth", 12.7}})); });
  REQUIRE(p.descriptions() == Json::array({bore + "6.35 " + depth + "12.7"}));
  p.ok("sheet.update", {{"id", p.sheet}, {"units", "in"}});
  REQUIRE(p.descriptions() == Json::array({bore + "0.250 " + depth + "0.500"}));
  const Json table = p.table(p.top, p.circle(p.top, 130.0, 170.0, 6.35));
  REQUIRE(table["rows"][0]["description"] == bore + "0.250 " + depth + "0.500");
  REQUIRE(near(table["rows"][0]["x"], 0.0));
  p.ok("sheet.update", {{"id", p.sheet}, {"units", "mm"}});
  REQUIRE(p.descriptions() == Json::array({bore + "6.35 " + depth + "12.7"}));
}

TEST_CASE("a hole is measured from the surface it opens on, its entry chamfer a countersink", "[holes]") {
  const std::string rim = "edge(box:1:zmax|hole:2:p1:wall)";
  const Json blind = Json::array({bore + "10 " + depth + "12"});
  // A chamfer on the rim is a countersink and a blend no stage; the depth is from the top face, 12 and not 11.
  Small chamfered([&](Small& b) {
    b.feature("hole", hole({pointAt(30.0, 20.0, 25.0)}, {{"diameter", 10.0}, {"depthLimit", "value"}, {"depth", 12.0}}));
    b.feature("chamfer", {{"edges", {rim}}, {"distance", 1.0}});
  });
  REQUIRE(chamfered.descriptions() == Json::array({bore + "10 " + depth + "12 / " + csink + " " + bore + "12 " + times + " 90\xC2\xB0"}));
  // Its rim, 12 across, is a circle of the top view, picked as the bore is.
  REQUIRE(chamfered.callout(30.0, 20.0, 12.0) == chamfered.callout(30.0, 20.0, 10.0));
  Small blended([&](Small& b) {
    b.feature("hole", hole({pointAt(30.0, 20.0, 25.0)}, {{"diameter", 10.0}, {"depthLimit", "value"}, {"depth", 12.0}}));
    b.feature("edgeBlend", {{"edges", {rim}}, {"radius", 1.0}});
  });
  REQUIRE(blended.descriptions() == Json::array({blind[0]}));
  // A conical chamfer is a countersink, 12 across at the top.
  Small coned([&](Small& b) {
    b.feature("hole", hole({pointAt(30.0, 20.0, 25.0)}, {{"diameter", 10.0}, {"depthLimit", "value"}, {"depth", 12.0}}));
    b.feature("cone", {{"point", {30.0, 20.0, 24.0}}, {"baseDiameter", 10.0}, {"topDiameter", 13.0}, {"height", 1.5}, {"boolean", "subtract"}});
  });
  REQUIRE(coned.callout(30.0, 20.0, 12.0) == Json::array({blind[0], csink + " " + bore + "12 " + times + " 90\xC2\xB0"}));
}

TEST_CASE("one hole of several features is one hole; a combination a callout cannot say is refused and marked", "[holes]") {
  SECTION("a counterbore cut later round a hole, and a slot across another") {
    Small s([](Small& b) {
      b.feature("hole", hole({pointAt(15.0, 20.0, 25.0)}, {{"diameter", 8.0}, {"depthLimit", "throughBody"}}));
      b.feature("cylinder", {{"point", {15.0, 20.0, 20.0}}, {"diameter", 14.0}, {"height", 6.0}, {"boolean", "subtract"}});
      b.feature("hole", hole({pointAt(45.0, 20.0, 25.0)}, {{"diameter", 6.0}, {"depthLimit", "throughBody"}}));
      b.feature("block", {{"origin", {35.0, 0.0, 10.0}}, {"dx", 20.0}, {"dy", 40.0}, {"dz", 5.0}, {"boolean", "subtract"}});
    });
    REQUIRE(s.callout(15.0, 20.0, 8.0) == Json::array({bore + "8 THRU", cbore + " " + bore + "14 " + depth + "5"}));
    REQUIRE(s.callout(45.0, 20.0, 6.0) == Json::array({bore + "6 THRU"}));
    const Json rows = s.table(s.top, s.circle(s.top, 145.0, 170.0, 6.0))["rows"];
    INFO(rows.dump());
    REQUIRE(rows.size() == 2);
  }
  SECTION("a counterbore on each side, and a tapered hole") {
    Small s([](Small& b) {
      b.feature("hole", hole({pointAt(15.0, 20.0, 25.0)}, {{"form", "counterbored"}, {"diameter", 9.0}, {"cboreDiameter", 15.0}, {"cboreDepth", 5.0}, {"depthLimit", "throughBody"}}));
      b.feature("hole", hole({pointAt(15.0, 20.0, 0.0)}, {{"form", "counterbored"}, {"diameter", 9.0}, {"cboreDiameter", 14.0}, {"cboreDepth", 3.0}, {"depthLimit", "value"}, {"depth", 6.0}, {"tipAngle", 0.0}}));
      b.feature("hole", hole({pointAt(45.0, 20.0, 25.0)}, {{"form", "tapered"}, {"diameter", 10.0}, {"taperAngle", 10.0}, {"depthLimit", "value"}, {"depth", 12.0}}));
    });
    REQUIRE(s.callout(15.0, 20.0, 15.0) == "the hole combines counterbores, countersinks or steps that a hole callout does not support");
    REQUIRE(s.callout(45.0, 20.0, 10.0) == "a tapered hole is not supported by a hole callout");
    const Json rows = s.table(s.top, s.circle(s.top, 115.0, 170.0, 15.0))["rows"];
    INFO(rows.dump());
    REQUIRE(rows.size() == 2);
    std::set<std::string> descriptions;
    for (const Json& row : rows) {
      descriptions.insert(row["description"].get<std::string>());
    }
    REQUIRE(descriptions.contains(bore + "9 COMBINATION NOT SUPPORTED"));
    REQUIRE(descriptions.contains(bore + "10 TAPERED HOLE NOT SUPPORTED"));
  }
}

TEST_CASE("a thread is written with its fine pitch and LH, and drawn as ISO 6410 draws it", "[holes]") {
  Small s([](Small& b) {
    b.feature("hole", hole({pointAt(30.0, 20.0, 25.0)}, {{"type", "threaded"}, {"size", "M10x1.25"}, {"handedness", "left"}, {"threadDepthType", "custom"}, {"threadDepth", 12.0}, {"depthLimit", "value"}, {"depth", 18.0}}));
  });
  const Json lines = s.callout(30.0, 20.0, 8.75);
  REQUIRE(lines == Json::array({"M10" + times + "1.25 LH " + depth + "12", bore + "8.75 " + depth + "18"}));
  // Seen along its axis: the root, the major diameter, a thin three-quarter circle open in its upper right quadrant.
  const Json items = s.ok("drawingView.curves", {{"id", s.top}})["items"];
  bool arc = false;
  for (const Json& item : items) {
    arc = arc || (item["kind"] == "arc" && near(item["radius"], 5.0) && near(item["center"][0], 130.0) && near(item["center"][1], 170.0) &&
                  near(item["startAngle"], 90.0) && near(item["endAngle"], 360.0) && near(item["width"], 0.25));
  }
  REQUIRE(arc);
}

TEST_CASE("a hole table lists the holes the view sees, those of a detail within its circle, and is retained without its part", "[holes]") {
  Small s([](Small& b) {
    b.feature("hole", hole({pointAt(10.0, 10.0, 25.0)}, {{"diameter", 6.0}, {"depthLimit", "throughBody"}}));
    b.feature("hole", hole({pointAt(50.0, 10.0, 25.0)}, {{"diameter", 5.0}, {"depthLimit", "value"}, {"depth", 8.0}}));
    // Drilled from the back: hidden in the top view, not listed.
    b.feature("hole", hole({pointAt(50.0, 30.0, 0.0)}, {{"diameter", 8.0}, {"depthLimit", "value"}, {"depth", 10.0}}));
  });
  const Json all = s.table(s.top, s.circle(s.top, 110.0, 160.0, 6.0));
  REQUIRE(all["rows"].size() == 2);
  const std::uint32_t detail = s.ok("drawingView.add", {{"type", "detail"}, {"parent", s.top}, {"center", {50.0, 10.0}}, {"radius", 8.0}, {"origin", {300.0, 100.0}}, {"scale", 2.0}})["id"].get<std::uint32_t>();
  const Json local = s.table(detail, s.circle(detail, 300.0, 100.0, 10.0));
  REQUIRE(local["rows"].size() == 1);
  REQUIRE(local["rows"][0]["description"] == bore + "5 " + depth + "8");
  // A hole added to the part is listed; the component suppressed, the table stays, retained, its rows
  // those it showed when last listed.
  REQUIRE(errorOf(call(s.session, "feature.add", {{"doc", s.part}, {"type", "hole"}, {"params", hole({pointAt(10.0, 30.0, 25.0)}, {{"diameter", 6.0}, {"depthLimit", "throughBody"}})}})).empty());
  const Json grown = s.ok("drawingAnnotation.list", Json::object())["annotations"][0]["rows"];
  REQUIRE(grown.size() == 3);
  REQUIRE(errorOf(call(s.session, "component.update", {{"doc", s.doc}, {"component", 1}, {"suppressed", true}})).empty());
  const Json listed = s.ok("drawingAnnotation.list", Json::object())["annotations"];
  REQUIRE(listed[0]["state"] == "retained");
  REQUIRE(listed[0]["rows"] == grown);
}

namespace {

// The circles of a view about a point of the sheet, by radius, visible or hidden.
std::multiset<double> circlesAt(const Json& laid, double x, double y, bool visible) {
  std::multiset<double> out;
  for (const auto& [list, curves] : laid["curves"].items()) {
    if (list.starts_with("visible") != visible) {
      continue;
    }
    for (const Json& curve : curves) {
      if (curve["type"] == "circle" && near(curve["center"][0], x) && near(curve["center"][1], y)) {
        out.insert(std::round(curve["radius"].get<double>() * 1e6) / 1e6);
      }
    }
  }
  return out;
}

const std::string degree = "\xC2\xB0";

}  // namespace

TEST_CASE("a through hole chamfered at both ends, or counterbored and chamfered at its exit, is called out", "[holes]") {
  const std::string top = "edge(box:1:zmax|hole:2:p1:wall)";
  const std::string bottom = "edge(box:1:zmin|hole:2:p1:wall)";
  SECTION("chamfers of 1 and 0.5 at the two ends: the wider is the entry, the other the far side") {
    Small s([&](Small& b) {
      b.feature("hole", hole({pointAt(30.0, 20.0, 25.0)}, {{"diameter", 10.0}, {"depthLimit", "throughBody"}}));
      b.feature("chamfer", {{"edges", {top}}, {"distance", 1.0}});
      b.feature("chamfer", {{"edges", {bottom}}, {"distance", 0.5}});
    });
    REQUIRE(s.callout(30.0, 20.0, 10.0) == Json::array({bore + "10 THRU", csink + " " + bore + "12 " + times + " 90" + degree,
                                                        csink + " " + bore + "11 " + times + " 90" + degree + " FAR SIDE"}));
    REQUIRE(s.descriptions() == Json::array({bore + "10 THRU / " + csink + " " + bore + "12 " + times + " 90" + degree + " / " + csink + " " + bore + "11 " +
                                             times + " 90" + degree + " FAR SIDE"}));
  }
  SECTION("equal chamfers: the upper end is the entry") {
    Small s([&](Small& b) {
      b.feature("hole", hole({pointAt(30.0, 20.0, 25.0)}, {{"diameter", 10.0}, {"depthLimit", "throughBody"}}));
      b.feature("chamfer", {{"edges", {top, bottom}}, {"distance", 1.0}});
    });
    REQUIRE(s.callout(30.0, 20.0, 12.0) == Json::array({bore + "10 THRU", csink + " " + bore + "12 " + times + " 90" + degree,
                                                        csink + " " + bore + "12 " + times + " 90" + degree + " FAR SIDE"}));
  }
  SECTION("a counterbore at the entry, a chamfer at the exit; a countersink and a chamfer told by the feature") {
    Small s([&](Small& b) {
      b.feature("hole", hole({pointAt(15.0, 20.0, 25.0)}, {{"form", "counterbored"}, {"diameter", 9.0}, {"cboreDiameter", 15.0}, {"cboreDepth", 5.0}, {"depthLimit", "throughBody"}}));
      b.feature("chamfer", {{"edges", {"edge(box:1:zmin|hole:2:p1:wall)"}}, {"distance", 1.0}});
      b.feature("hole", hole({pointAt(45.0, 20.0, 25.0)}, {{"form", "countersunk"}, {"diameter", 9.0}, {"csinkDiameter", 10.0}, {"csinkAngle", 90.0}, {"depthLimit", "throughBody"}}));
      b.feature("chamfer", {{"edges", {"edge(box:1:zmin|hole:4:p1:wall)"}}, {"distance", 1.0}});
    });
    REQUIRE(s.callout(15.0, 20.0, 15.0) == Json::array({bore + "9 THRU", cbore + " " + bore + "15 " + depth + "5",
                                                        csink + " " + bore + "11 " + times + " 90" + degree + " FAR SIDE"}));
    // The countersink of the feature, 10 across, is the entry though the chamfer under it is wider.
    REQUIRE(s.callout(45.0, 20.0, 10.0) == Json::array({bore + "9 THRU", csink + " " + bore + "10 " + times + " 90" + degree,
                                                        csink + " " + bore + "11 " + times + " 90" + degree + " FAR SIDE"}));
  }
}

TEST_CASE("the rims of chamfered, countersunk and blended holes are circles in the view along their axis", "[holes]") {
  Small s([](Small& b) {
    b.feature("hole", hole({pointAt(12.0, 20.0, 25.0)}, {{"diameter", 10.0}, {"depthLimit", "throughBody"}}));
    b.feature("chamfer", {{"edges", {"edge(box:1:zmax|hole:2:p1:wall)", "edge(box:1:zmin|hole:2:p1:wall)"}}, {"distance", 1.0}});
    b.feature("hole", hole({pointAt(30.0, 20.0, 25.0)}, {{"form", "countersunk"}, {"diameter", 8.0}, {"csinkDiameter", 14.0}, {"csinkAngle", 90.0}, {"depthLimit", "throughBody"}}));
    b.feature("hole", hole({pointAt(48.0, 20.0, 25.0)}, {{"diameter", 8.0}, {"depthLimit", "throughBody"}}));
    b.feature("edgeBlend", {{"edges", {"edge(box:1:zmax|hole:5:p1:wall)"}}, {"radius", 1.0}});
  });
  const Json laid = s.ok("drawingView.curves", {{"id", s.top}});
  // Seen from above: the bore and the outer rim of each; the edges of a blend are smooth, not drawn by
  // default: the circle under the blended hole is its lower rim, seen through it.
  REQUIRE(circlesAt(laid, 112.0, 170.0, true) == std::multiset<double>{5.0, 6.0});
  REQUIRE(circlesAt(laid, 130.0, 170.0, true) == std::multiset<double>{4.0, 7.0});
  REQUIRE(circlesAt(laid, 148.0, 170.0, true) == std::multiset<double>{4.0});
  s.ok("drawingView.update", {{"id", s.top}, {"options", {{"smooth", true}}}});
  REQUIRE(circlesAt(s.ok("drawingView.curves", {{"id", s.top}}), 148.0, 170.0, true) == std::multiset<double>{4.0, 5.0});
  // From below, the chamfered hole shows its outer rim there too.
  const std::uint32_t bottom = s.ok("drawingView.add", {{"sheet", s.sheet}, {"orientation", "bottom"}, {"origin", {100.0, 50.0}}})["id"].get<std::uint32_t>();
  const Json under = s.ok("drawingView.curves", {{"id", bottom}});
  std::size_t six = 0;
  for (const Json& curve : under["curves"]["visibleSharp"]) {
    six += curve["type"] == "circle" && near(curve["radius"], 6.0) ? 1 : 0;
  }
  REQUIRE(six == 1);
}

TEST_CASE("threads are clipped by a detail circle, cut by breaks, and an external thread starts where its feature put it", "[holes]") {
  SECTION("detail and break") {
    Small s([](Small& b) {
      b.feature("hole", hole({pointAt(30.0, 20.0, 25.0)}, {{"type", "threaded"}, {"size", "M10"}, {"threadDepthType", "custom"}, {"threadDepth", 20.0}, {"depthLimit", "throughBody"}}));
    });
    // A detail 3 in radius about (35, 20) at 2:1 keeps the arc of the root, 5 in radius about (30, 20), within acos(0.82) of 0.
    const std::uint32_t detail = s.ok("drawingView.add", {{"type", "detail"}, {"parent", s.top}, {"center", {35.0, 20.0}}, {"radius", 3.0}, {"origin", {300.0, 100.0}}, {"scale", 2.0}})["id"].get<std::uint32_t>();
    std::size_t arcs = 0;
    const Json detailItems = s.ok("drawingView.curves", {{"id", detail}})["items"];
    for (const Json& item : detailItems) {
      if (item["kind"] == "arc" && near(item["radius"], 10.0) && near(item["center"][0], 290.0) && near(item["center"][1], 100.0)) {
        ++arcs;
        const double sweep = item["endAngle"].get<double>() - item["startAngle"].get<double>();
        REQUIRE(std::abs(sweep - std::acos(0.82) * 180.0 / std::numbers::pi) < 1e-6);
        REQUIRE(std::abs(std::remainder(item["endAngle"].get<double>(), 360.0)) < 1e-6);
      }
    }
    REQUIRE(arcs == 1);
    // A front view showing hidden lines, broken from 8 to 16 high with a gap of 2: the dashed roots of the
    // thread, from 5 to 25, are cut in two, 3 and 9 long, the upper piece moved down by 6.
    const std::uint32_t front = s.ok("drawingView.add", {{"sheet", s.sheet}, {"orientation", "front"}, {"origin", {100.0, 50.0}}, {"options", {{"hidden", true}}}})["id"].get<std::uint32_t>();
    s.ok("drawingView.update", {{"id", front}, {"breaks", Json::array({Json{{"direction", "vertical"}, {"from", 8.0}, {"to", 16.0}, {"gap", 2.0}}})}});
    std::multiset<double> ends;
    const Json frontItems = s.ok("drawingView.curves", {{"id", front}})["items"];
    for (const Json& item : frontItems) {
      if (item["kind"] == "line" && item.value("dash", "") == "dashed" && near(item["points"][0][0], item["points"][1][0].get<double>())) {
        ends.insert(std::round(std::min(item["points"][0][1].get<double>(), item["points"][1][1].get<double>()) * 1e6) / 1e6);
        ends.insert(std::round(std::max(item["points"][0][1].get<double>(), item["points"][1][1].get<double>()) * 1e6) / 1e6);
      }
    }
    INFO(Json(std::vector<double>(ends.begin(), ends.end())).dump());
    REQUIRE(ends == std::multiset<double>{55.0, 55.0, 58.0, 58.0, 60.0, 60.0, 69.0, 69.0});
  }
  SECTION("a thread from the top of a shaft") {
    Small s([](Small& b) {
      b.feature("cylinder", {{"point", {30.0, 20.0, 25.0}}, {"diameter", 10.0}, {"height", 20.0}, {"boolean", "unite"}});
      b.feature("thread", {{"face", {{"type", "face"}, {"name", "cylinder:2:wall"}}}, {"size", "M10"}, {"length", 8.0}, {"reverse", true}});
    });
    const std::uint32_t front = s.ok("drawingView.add", {{"sheet", s.sheet}, {"orientation", "front"}, {"origin", {100.0, 50.0}}})["id"].get<std::uint32_t>();
    std::vector<Json> roots;
    std::vector<Json> ends;
    const Json shaftItems = s.ok("drawingView.curves", {{"id", front}})["items"];
    for (const Json& item : shaftItems) {
      if (item["kind"] == "line" && item["layer"] == "VISIBLE") {
        (near(item["width"], 0.5) ? ends : roots).push_back(item["points"]);
      }
    }
    // The roots run from the top of the shaft, 45 high, down 8 to 37, where the thick line ends the thread.
    REQUIRE(roots.size() == 2);
    REQUIRE(ends.size() == 1);
    for (const Json& points : roots) {
      REQUIRE(near(Json(std::max(points[0][1].get<double>(), points[1][1].get<double>())), 95.0));
      REQUIRE(near(Json(std::min(points[0][1].get<double>(), points[1][1].get<double>())), 87.0));
    }
    REQUIRE(near(ends[0][0][1], 87.0));
  }
}

namespace {

// What a callout on the circle `diameter` across about the point (x, y) of the sheet in `view` would say.
Json calloutIn(Session& session, std::uint32_t doc, std::uint32_t view, double x, double y, double diameter) {
  const Json laid = call(session, "drawingView.curves", {{"doc", doc}, {"id", view}});
  Json source;
  for (const auto& [list, curves] : laid["curves"].items()) {
    for (const Json& curve : curves) {
      if (list.starts_with("visible") && curve["type"] == "circle" && near(curve["radius"], diameter / 2.0) && near(curve["center"][0], x) && near(curve["center"][1], y)) {
        source = curve["source"];
      }
    }
  }
  INFO("circle " << diameter << " at " << x << ", " << y);
  REQUIRE(source.is_object());
  const Json result = call(session, "drawingAnnotation.preview", {{"doc", doc}, {"kind", "holeCallout"}, {"view", view}, {"origin", {x + 20.0, y + 20.0}},
                                                                 {"leaders", {{{"reference", {{"source", source}}}, {"at", {x + diameter / 2.0, y}}}}}});
  return result.contains("error") ? result["error"] : result["lines"];
}

const std::string chamferLine(const std::string& diameter, const std::string& angle) { return csink + " " + bore + diameter + " " + times + " " + angle + degree; }

}  // namespace

TEST_CASE("the entry of a hole is where it was drilled from, and its far side is the side the view does not look at", "[holes]") {
  SECTION("a threaded hole drilled upwards from the bottom face, chamfered at both ends") {
    Small s([](Small& b) {
      b.feature("hole", hole({pointAt(30.0, 20.0, 0.0)}, {{"type", "threaded"}, {"size", "M10"}, {"threadDepthType", "full"}, {"depthLimit", "throughBody"}}));
      b.feature("chamfer", {{"edges", {"edge(box:1:zmax|hole:2:p1:wall)"}}, {"distance", 1.0}});
      b.feature("chamfer", {{"edges", {"edge(box:1:zmin|hole:2:p1:wall)"}}, {"distance", 0.5}});
    });
    // From above, the entry, though narrower, is the far side.
    REQUIRE(calloutIn(s.session, s.doc, s.top, 130.0, 170.0, 8.5) == Json::array({"M10 THRU", chamferLine("10.5", "90"), chamferLine("9.5", "90") + " FAR SIDE"}));
    const std::uint32_t under = s.ok("drawingView.add", {{"sheet", s.sheet}, {"orientation", "bottom"}, {"origin", {100.0, 50.0}}})["id"].get<std::uint32_t>();
    REQUIRE(calloutIn(s.session, s.doc, under, 130.0, 30.0, 8.5) == Json::array({"M10 THRU", chamferLine("9.5", "90"), chamferLine("10.5", "90") + " FAR SIDE"}));
  }
  SECTION("a threaded hole with an exit chamfer only, in English and in French") {
    Small s([](Small& b) {
      b.feature("hole", hole({pointAt(30.0, 20.0, 25.0)}, {{"type", "threaded"}, {"size", "M10"}, {"threadDepthType", "custom"}, {"threadDepth", 15.0}, {"depthLimit", "throughBody"}}));
      b.feature("chamfer", {{"edges", {"edge(box:1:zmin|hole:2:p1:wall)"}}, {"distance", 1.0}});
    });
    REQUIRE(calloutIn(s.session, s.doc, s.top, 130.0, 170.0, 8.5) == Json::array({"M10 " + depth + "15", bore + "8.5 THRU", chamferLine("10.5", "90") + " FAR SIDE"}));
    s.ok("drawing.updateTitleBlock", {{"fields", {{"language", "fr"}}}});
    REQUIRE(calloutIn(s.session, s.doc, s.top, 130.0, 170.0, 8.5) ==
            Json::array({"M10 " + depth + "15", bore + "8.5 TRAVERSANT", chamferLine("10.5", "90") + " C\xC3\x94T\xC3\x89 OPPOS\xC3\x89"}));
  }
  SECTION("a countersink of the Hole feature outranks a counterbore cut from the back: refused") {
    Small s([](Small& b) {
      b.feature("hole", hole({pointAt(30.0, 20.0, 25.0)}, {{"form", "countersunk"}, {"diameter", 9.0}, {"csinkDiameter", 14.0}, {"csinkAngle", 90.0}, {"depthLimit", "throughBody"}}));
      b.feature("cylinder", {{"point", {30.0, 20.0, 0.0}}, {"diameter", 14.0}, {"height", 5.0}, {"boolean", "subtract"}});
    });
    REQUIRE(calloutIn(s.session, s.doc, s.top, 130.0, 170.0, 14.0) == "the hole combines counterbores, countersinks or steps that a hole callout does not support");
  }
}

TEST_CASE("a hole told by its shape keeps its entry when its part is turned over in an assembly", "[holes]") {
  Session session{"test"};
  const auto plate = blockPart(session, "plate", 60.0, 40.0, 25.0);
  for (const Json& params : {Json{{"point", {30.0, 20.0, 0.0}}, {"diameter", 10.0}, {"height", 25.0}, {"boolean", "subtract"}}}) {
    REQUIRE(errorOf(call(session, "feature.add", {{"doc", plate}, {"type", "cylinder"}, {"params", params}})).empty());
  }
  // Two chamfers 12 across: 90 degrees above, 53.13 below; the wider angle is the entry.
  REQUIRE(errorOf(call(session, "feature.add", {{"doc", plate}, {"type", "cone"}, {"params", {{"point", {30.0, 20.0, 24.0}}, {"baseDiameter", 10.0}, {"topDiameter", 12.0}, {"height", 1.0}, {"boolean", "subtract"}}}})).empty());
  REQUIRE(errorOf(call(session, "feature.add", {{"doc", plate}, {"type", "cone"}, {"params", {{"point", {30.0, 20.0, 0.0}}, {"baseDiameter", 12.0}, {"topDiameter", 10.0}, {"height", 2.0}, {"boolean", "subtract"}}}})).empty());
  const auto assembly = newPart(session, "assembly");
  addComponent(session, assembly, plate, at(0.0, 0.0, 0.0));
  addComponent(session, assembly, plate, Json{{"origin", {100.0, 40.0, 25.0}}, {"x", {1.0, 0.0, 0.0}}, {"y", {0.0, -1.0, 0.0}}});
  const Json created = call(session, "drawing.create", {{"part", assembly}});
  const auto doc = created["doc"].get<std::uint32_t>();
  const auto top = call(session, "drawingView.add", {{"doc", doc}, {"sheet", created["sheet"]}, {"orientation", "top"}, {"origin", {100.0, 150.0}}})["id"].get<std::uint32_t>();
  const auto under = call(session, "drawingView.add", {{"doc", doc}, {"sheet", created["sheet"]}, {"orientation", "bottom"}, {"origin", {100.0, 50.0}}})["id"].get<std::uint32_t>();
  const Json upright = Json::array({bore + "10 THRU", chamferLine("12", "90"), chamferLine("12", "53.1") + " FAR SIDE"});
  const Json overturned = Json::array({bore + "10 THRU", chamferLine("12", "53.1"), chamferLine("12", "90") + " FAR SIDE"});
  REQUIRE(calloutIn(session, doc, top, 130.0, 170.0, 10.0) == upright);
  REQUIRE(calloutIn(session, doc, top, 230.0, 170.0, 10.0) == overturned);
  REQUIRE(calloutIn(session, doc, under, 230.0, 30.0, 10.0) == upright);
}

TEST_CASE("an exit chamfer is kept through saving and opening, and a broken one refused", "[holes]") {
  Small s([](Small& b) {
    b.feature("hole", hole({pointAt(30.0, 20.0, 25.0)}, {{"diameter", 10.0}, {"depthLimit", "throughBody"}}));
    b.feature("chamfer", {{"edges", {"edge(box:1:zmin|hole:2:p1:wall)"}}, {"distance", 1.0}});
  });
  s.ok("drawingAnnotation.add", {{"kind", "holeCallout"}, {"view", s.top}, {"origin", {200.0, 250.0}},
                                 {"leaders", {{{"reference", {{"source", s.circle(s.top, 130.0, 170.0, 10.0)}}}, {"at", {135.0, 170.0}}}}}});
  const Json saved = call(s.session, "doc.save", {{"doc", s.doc}});
  Session other{"test"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  REQUIRE(errorOf(opened).empty());
  const Json kept = call(other, "doc.state", {{"doc", opened["doc"]}})["drawing"]["annotations"][0]["hole"];
  REQUIRE(kept["exitChamfer"] == Json{{"diameter", 12.0}, {"angle", 90.0}});
  for (const auto& breaking : std::vector<std::function<void(Json&)>>{[](Json& h) { h["exitChamfer"]["angle"] = 180.0; },
                                                                      [](Json& h) { h["exitChamfer"]["diameter"] = 9.0; },
                                                                      [](Json& h) { h["through"] = false; h["depth"] = 10.0; }}) {
    Json wrong = Json::parse(saved["content"].get<std::string>());
    for (Json& part : wrong["parts"]) {
      if (part["content"].contains("drawing")) {
        breaking(part["content"]["drawing"]["annotations"][0]["hole"]);
      }
    }
    REQUIRE(call(other, "doc.load", {{"content", wrong.dump()}})["error"] == "the drawing of this file cannot be read");
  }
}

TEST_CASE("a shaft thread is clamped to its face when the face is trimmed, and runs along every piece of a grooved face", "[holes]") {
  const auto roots = [](Small& s) {
    const std::uint32_t front = s.ok("drawingView.add", {{"sheet", s.sheet}, {"orientation", "front"}, {"origin", {100.0, 50.0}}})["id"].get<std::uint32_t>();
    const Json items = s.ok("drawingView.curves", {{"id", front}})["items"];
    std::multiset<double> ends;
    for (const Json& item : items) {
      if (item["kind"] == "line" && item["layer"] == "VISIBLE" && near(item["width"], 0.25) && near(item["points"][0][0], item["points"][1][0].get<double>())) {
        ends.insert(std::round(item["points"][0][1].get<double>() * 1e6) / 1e6);
        ends.insert(std::round(item["points"][1][1].get<double>() * 1e6) / 1e6);
      }
    }
    return ends;
  };
  SECTION("trimmed: from 45 down 8, the shaft cut at 42, the thread runs from 42 to 37") {
    Small s([](Small& b) {
      b.feature("cylinder", {{"point", {30.0, 20.0, 25.0}}, {"diameter", 10.0}, {"height", 20.0}, {"boolean", "unite"}});
      b.feature("thread", {{"face", {{"type", "face"}, {"name", "cylinder:2:wall"}}}, {"size", "M10"}, {"length", 8.0}, {"reverse", true}});
      b.feature("block", {{"origin", {20.0, 10.0, 42.0}}, {"dx", 20.0}, {"dy", 20.0}, {"dz", 10.0}, {"boolean", "subtract"}});
    });
    REQUIRE(roots(s) == std::multiset<double>{87.0, 87.0, 92.0, 92.0});
  }
  SECTION("grooved: a full thread from 25 to 45 over both pieces") {
    Small s([](Small& b) {
      b.feature("cylinder", {{"point", {30.0, 20.0, 25.0}}, {"diameter", 10.0}, {"height", 20.0}, {"boolean", "unite"}});
      b.feature("groove", {{"face", {{"type", "face"}, {"name", "cylinder:2:wall"}}}, {"diameter", 8.0}, {"width", 3.0}});
      b.feature("thread", {{"face", {{"type", "face"}, {"name", "cylinder:2:wall"}}}, {"size", "M10"}});
    });
    REQUIRE(roots(s) == std::multiset<double>{75.0, 75.0, 95.0, 95.0});
  }
}

TEST_CASE("a preview does not change what a retained callout shows", "[holes]") {
  Small s([](Small& b) { b.feature("hole", hole({pointAt(30.0, 20.0, 25.0)}, {{"diameter", 10.0}, {"depthLimit", "throughBody"}})); });
  const Json source = s.circle(s.top, 130.0, 170.0, 10.0);
  s.ok("drawingAnnotation.add", {{"kind", "holeCallout"}, {"view", s.top}, {"origin", {200.0, 250.0}}, {"leaders", {{{"reference", {{"source", source}}}, {"at", {135.0, 170.0}}}}}});
  REQUIRE(s.ok("drawingAnnotation.list", Json::object())["annotations"][0]["lines"] == Json::array({bore + "10 THRU"}));
  REQUIRE(errorOf(call(s.session, "feature.update", {{"doc", s.part}, {"id", 2}, {"params", hole({pointAt(30.0, 20.0, 25.0)}, {{"diameter", 12.0}, {"depthLimit", "throughBody"}})}})).empty());
  REQUIRE(calloutIn(s.session, s.doc, s.top, 130.0, 170.0, 12.0) == Json::array({bore + "12 THRU"}));
  REQUIRE(errorOf(call(s.session, "feature.suppress", {{"doc", s.part}, {"id", 2}, {"suppressed", true}})).empty());
  const Json retained = s.ok("drawingAnnotation.list", Json::object())["annotations"][0];
  REQUIRE(retained["state"] == "retained");
  REQUIRE(retained["lines"] == Json::array({bore + "10 THRU"}));
}

TEST_CASE("a hole callout goes with its view to another sheet") {
  Plate p;
  const std::uint32_t id = p.callout(50.0, 80.0, 10.0);
  const auto callouts = [&](std::uint32_t sheet) {
    Json found = Json::array();
    const Json listed = p.ok("drawingAnnotation.list", {{"sheet", sheet}});
    for (const Json& one : listed["annotations"]) {
      if (one["kind"] == "holeCallout") {
        found.push_back(one);
      }
    }
    return found;
  };
  const Json before = callouts(p.sheet);
  REQUIRE(before.size() == 1);
  const auto second = p.ok("sheet.add", Json::object())["id"].get<std::uint32_t>();
  p.ok("drawingView.update", {{"id", p.top}, {"sheet", second}});
  CHECK(callouts(p.sheet).empty());
  const Json after = callouts(second);
  REQUIRE(after.size() == 1);
  CHECK(after[0]["id"] == id);
  CHECK(after[0]["sheet"] == second);
  CHECK(after[0]["state"] == "upToDate");
  CHECK(after[0]["lines"] == before[0]["lines"]);
  CHECK(after[0]["origin"] == before[0]["origin"]);
}

TEST_CASE("the lines of a hole seen across its axis carry the number of their hole, and a callout takes them", "[holes]") {
  Plate p;
  const Json shown = p.curves(p.section);
  // Vertical lines of the section by their sheet length: the walls of the blind hole, 12 deep (6 at 1:2), and of the
  // through hole, the whole 25 of the plate (12.5), cut through their axes.
  std::vector<Json> blind;
  std::vector<Json> through;
  int unmarked = 0;
  for (const auto& [category, list] : shown["curves"].items()) {
    for (const Json& curve : list) {
      if (curve["type"] != "line") {
        continue;
      }
      if (!curve.contains("hole")) {
        ++unmarked;
        continue;
      }
      REQUIRE(curve["hole"].is_number_integer());
      if (!near(curve["start"][0], curve["end"][0].get<double>())) {
        continue;
      }
      const double length = curve["length"].get<double>();
      if (std::abs(length - 6.0) < 1e-6) {
        blind.push_back(curve);
      } else if (std::abs(length - 12.5) < 1e-6 && curve["start"][0].get<double>() < 80.0) {
        through.push_back(curve);
      }
    }
  }
  INFO(shown["curves"].dump());
  // The outline of the plate and the faces of the cut are no hole.
  REQUIRE(unmarked >= 4);
  REQUIRE(blind.size() == 2);
  REQUIRE(through.size() == 2);
  REQUIRE(blind[0]["hole"] == blind[1]["hole"]);
  REQUIRE(through[0]["hole"] == through[1]["hole"]);
  REQUIRE(blind[0]["hole"] != through[0]["hole"]);
  REQUIRE(near(Json(std::abs(blind[0]["start"][0].get<double>() - blind[1]["start"][0].get<double>())), 5.0));
  REQUIRE(near(Json(std::abs(through[0]["start"][0].get<double>() - through[1]["start"][0].get<double>())), 4.25));
  // A whole circle seen along its axis keeps `hole: true`; no line of the top view is a hole seen across.
  const Json top = p.curves(p.top);
  int circles = 0;
  for (const auto& [category, list] : top["curves"].items()) {
    for (const Json& curve : list) {
      if (curve["type"] == "line") {
        REQUIRE_FALSE(curve.contains("hole"));
      }
      circles += curve.value("hole", Json(false)) == Json(true) ? 1 : 0;
    }
  }
  REQUIRE(circles >= 9);
  // A callout by a wall of the through hole, its leader ending where it was picked on that wall.
  const double x = through[0]["start"][0].get<double>();
  const double y = (through[0]["start"][1].get<double>() + through[0]["end"][1].get<double>()) / 2.0;
  const std::uint32_t id = p.ok("drawingAnnotation.add", {{"kind", "holeCallout"},
                                                          {"view", p.section},
                                                          {"origin", {x - 30.0, y + 20.0}},
                                                          {"leaders", {{{"reference", {{"source", through[0]["source"]}, {"near", {x, y}}}}, {"at", {x, y}}}}}})["id"]
                               .get<std::uint32_t>();
  const Json laid = laidOf(p.annotations(), id);
  REQUIRE(laid["lines"] == Json::array({bore + "8.5 THRU"}));
  REQUIRE(laid["hole"]["axis"] == "across");
  REQUIRE(near(laid["leaders"][0]["end"][0], x));
  REQUIRE(near(laid["leaders"][0]["end"][1], y));
}

TEST_CASE("the curves of a view find their holes with the edges of each body named once, and none for a body without holes", "[holes]") {
  const kernel::ViewAxes top{};
  const std::vector<Json> occurrences{Json::array()};
  const auto edgeSources = [](const model::Body& body) {
    std::vector<Json> out;
    for (const std::string& name : body.solid.edgeNames()) {
      out.push_back({{"type", "edge"}, {"name", name}, {"body", body.name}});
    }
    return out;
  };
  // A plate carrying twenty bosses: many edges, no hole.
  kernel::Solid bossed = kernel::Solid::box({0.0, 0.0, 0.0}, 200.0, 100.0, 10.0, "plate");
  for (int k = 0; k < 20; ++k) {
    bossed = bossed.united(kernel::Solid::box({5.0 + 9.5 * k, 40.0, 10.0}, 5.0, 5.0, 4.0, "boss" + std::to_string(k)));
  }
  std::vector<model::Body> plain;
  plain.push_back(model::Body{.name = "1", .feature = 1, .solid = std::move(bossed)});
  const Json none = model::drawing::analyseHoles(plain, occurrences);
  model::drawing::HoleCurves nothing(none, plain, occurrences, {}, {}, top);
  REQUIRE(nothing.empty());
  const std::vector<Json> plainEdges = edgeSources(plain[0]);
  REQUIRE(plainEdges.size() > 200);
  for (const Json& source : plainEdges) {
    REQUIRE(nothing.at(source).is_null());
  }
  CHECK(nothing.namedBodies() == 0);

  // Three holes drilled through a block: their rims are found, the edges of the block are not, and the block is
  // named once for all its curves.
  kernel::Solid block = kernel::Solid::box({0.0, 0.0, 0.0}, 100.0, 60.0, 20.0, "block");
  for (int k = 0; k < 3; ++k) {
    block = block.subtracted(kernel::Solid::cylinder({20.0 + 30.0 * k, 30.0, -1.0}, {0.0, 0.0, 1.0}, 4.0, 22.0, "drill" + std::to_string(k)));
  }
  std::vector<model::Body> drilled;
  drilled.push_back(model::Body{.name = "1", .feature = 1, .solid = std::move(block)});
  const Json holes = model::drawing::analyseHoles(drilled, occurrences);
  REQUIRE(holes["holes"].size() == 3);
  model::drawing::HoleCurves found(holes, drilled, occurrences, {}, {}, top);
  REQUIRE_FALSE(found.empty());
  int rims = 0;
  std::set<std::string> centres;
  for (const Json& source : edgeSources(drilled[0])) {
    const Json hole = found.at(source);
    if (hole.is_null()) {
      continue;
    }
    ++rims;
    REQUIRE(hole["axis"] == "along");
    REQUIRE(near(hole["diameter"], 8.0));
    // Matches what a callout picking that edge is given.
    REQUIRE(hole == model::drawing::holeAt(holes, drilled, occurrences, {}, {}, source, top));
    centres.insert(hole["center"].dump());
  }
  REQUIRE(rims >= 6);
  REQUIRE(centres.size() == 3);
  CHECK(found.namedBodies() == 1);
  // A source of another body, or of no shape, is no hole and no error.
  CHECK(found.at({{"type", "edge"}, {"name", "x"}, {"body", "2"}}).is_null());
  CHECK(found.at(Json("edge")).is_null());
  CHECK(found.at({{"silhouette", 3}}).is_null());
}

TEST_CASE("a counterbored hole cut through its axis: a click between the walls of the bore or of the counterbore calls it out", "[holes]") {
  Plate p;
  const Json shown = p.curves(p.section);
  // The counterbore at x 80 of the plate: in the section at 1:2, the bore walls 4.5 apart, 8.5 long (17 below the
  // counterbore), and the counterbore walls 7.5 apart, 4 long.
  std::vector<Json> bores;
  std::vector<Json> counterbores;
  for (const auto& [category, list] : shown["curves"].items()) {
    for (const Json& curve : list) {
      if (curve["type"] != "line" || !curve.contains("hole") || !near(curve["start"][0], curve["end"][0].get<double>())) {
        continue;
      }
      const double length = curve["length"].get<double>();
      if (std::abs(length - 8.5) < 1e-6) {
        bores.push_back(curve);
      } else if (std::abs(length - 4.0) < 1e-6) {
        counterbores.push_back(curve);
      }
    }
  }
  INFO(shown["curves"].dump());
  REQUIRE(bores.size() == 2);
  REQUIRE(counterbores.size() == 2);
  REQUIRE(bores[0]["hole"] == bores[1]["hole"]);
  REQUIRE(counterbores[0]["hole"] == bores[0]["hole"]);
  REQUIRE(near(Json(std::abs(bores[0]["start"][0].get<double>() - bores[1]["start"][0].get<double>())), 4.5));
  REQUIRE(near(Json(std::abs(counterbores[0]["start"][0].get<double>() - counterbores[1]["start"][0].get<double>())), 7.5));
  // Either pair of walls describes the whole hole.
  for (const Json* wall : {&bores[0], &counterbores[1]}) {
    const double x = (*wall)["start"][0].get<double>();
    const double y = ((*wall)["start"][1].get<double>() + (*wall)["end"][1].get<double>()) / 2.0;
    const std::uint32_t id = p.ok("drawingAnnotation.add", {{"kind", "holeCallout"},
                                                            {"view", p.section},
                                                            {"origin", {x + 30.0, y - 20.0}},
                                                            {"leaders", {{{"reference", {{"source", (*wall)["source"]}, {"near", {x, y}}}}, {"at", {x, y}}}}}})["id"]
                                 .get<std::uint32_t>();
    const Json laid = laidOf(p.annotations(), id);
    std::string second = cbore;
    second.append(" ").append(bore).append("15 ").append(depth).append("8");
    REQUIRE(laid["lines"] == Json::array({bore + "9 THRU", second}));
    REQUIRE(laid["hole"]["axis"] == "across");
    REQUIRE(near(laid["leaders"][0]["end"][0], x));
    REQUIRE(near(laid["leaders"][0]["end"][1], y));
  }
}

namespace {

// A plate with a threaded hole through its top, placed in an assembly turned by `tilt` radians about X, so that the
// axis of the hole is off the vertical by that angle as in a part imported from another system.
struct Tilted {
  using Flat2 = std::array<double, 2>;
  Session session{"test"};
  std::uint32_t doc = 0;
  std::uint32_t sheet = 0;

  explicit Tilted(double tilt) {
    const auto plate = blockPart(session, "plate", 60.0, 40.0, 25.0);
    const Json params = hole({pointAt(30.0, 20.0, 25.0)}, {{"type", "threaded"}, {"size", "M10"}, {"threadDepthType", "full"}, {"depthLimit", "throughBody"}});
    REQUIRE(errorOf(call(session, "feature.add", {{"doc", plate}, {"type", "hole"}, {"params", params}})).empty());
    const auto assembly = newPart(session, "assembly");
    addComponent(session, assembly, plate, Json{{"origin", {0.0, 0.0, 0.0}}, {"x", {1.0, 0.0, 0.0}}, {"y", {0.0, std::cos(tilt), std::sin(tilt)}}});
    const Json created = call(session, "drawing.create", {{"part", assembly}});
    REQUIRE(errorOf(created).empty());
    doc = created["doc"].get<std::uint32_t>();
    sheet = created["sheet"].get<std::uint32_t>();
  }
  std::uint32_t view(const std::string& orientation, bool hidden = false) {
    const Json added = call(session, "drawingView.add",
                            {{"doc", doc}, {"sheet", sheet}, {"orientation", orientation}, {"origin", {100.0, 150.0}}, {"options", {{"hidden", hidden}}}});
    REQUIRE(errorOf(added).empty());
    return added["id"].get<std::uint32_t>();
  }
  // The first curve of `type` (any type if empty) in the view that `wanted` accepts, visible ones before hidden ones.
  Json find(std::uint32_t id, const std::string& type, const std::function<bool(const Json&)>& wanted) {
    const Json all = call(session, "drawingView.curves", {{"doc", doc}, {"id", id}})["curves"];
    std::string seen;
    for (const bool visible : {true, false}) {
      for (const auto& [list, curves] : all.items()) {
        if (list.starts_with("visible") != visible) {
          continue;
        }
        for (const Json& curve : curves) {
          if ((type.empty() || curve["type"] == type) && wanted(curve)) {
            return curve;
          }
          seen += list + " " + curve["type"].get<std::string>() + "; ";
        }
      }
    }
    FAIL("no such curve in the view: " << seen);
    return {};
  }
  // A point on `curve`, on the sheet.
  static Flat2 pointOn(const Json& curve) {
    if (curve["type"] == "circle") {
      return {curve["center"][0].get<double>() + curve["radius"].get<double>(), curve["center"][1].get<double>()};
    }
    if (curve["type"] == "line") {
      return {(curve["start"][0].get<double>() + curve["end"][0].get<double>()) / 2.0, (curve["start"][1].get<double>() + curve["end"][1].get<double>()) / 2.0};
    }
    return {curve["start"][0].get<double>(), curve["start"][1].get<double>()};
  }
  // A silhouette is told by a point near it, an edge by its name alone.
  static Json reference(const Json& curve) {
    Json one = {{"source", curve["source"]}};
    if (curve["source"].contains("silhouette")) {
      const Flat2 at = pointOn(curve);
      one["near"] = {at[0], at[1]};
    }
    return one;
  }
  // What a callout on the hole that `curve` of `view` shows would say, or the error refusing it.
  Json callout(std::uint32_t view, const Json& curve) {
    const auto [x, y] = pointOn(curve);
    const Json result = call(session, "drawingAnnotation.preview", {{"doc", doc}, {"kind", "holeCallout"}, {"view", view}, {"origin", {x + 20.0, y + 20.0}},
                                                                   {"leaders", {{{"reference", reference(curve)}, {"at", {x, y}}}}}});
    return result.contains("error") ? result["error"] : result["lines"];
  }
  Json infer(std::uint32_t view, const Json& curve) {
    return call(session, "drawingDimension.infer", {{"doc", doc}, {"view", view}, {"references", Json::array({reference(curve)})}, {"position", {140.0, 175.0}}});
  }
};

}  // namespace

TEST_CASE("a hole off its true direction by the noise of an imported part is still along or across a view", "[holes]") {
  // The edge of the rim, named the same in every tilted part; tilted, the top view may show the outline of the bore over it.
  Json rimEdge;
  {
    Tilted upright(0.0);
    rimEdge = upright.find(upright.view("top"), "circle", [](const Json& c) { return near(c["radius"], 4.25) && !c["source"].contains("silhouette"); });
  }
  for (const double tilt : {0.0, 1e-7, 1e-5}) {
    INFO("tilt " << tilt);
    Tilted t(tilt);
    const std::uint32_t top = t.view("top");
    const std::uint32_t front = t.view("front", true);
    // Along its axis: a callout, a table and a diameter. Off by noise, the rim may be drawn as an ellipse.
    const Json rim = t.find(top, "", [](const Json& c) { return near(Json(c.value("radius", c.value("majorRadius", 0.0))), 4.25); });
    REQUIRE(t.callout(top, rim) == Json::array({"M10 THRU"}));
    const Json table = call(t.session, "drawingAnnotation.add", {{"doc", t.doc}, {"kind", "holeTable"}, {"view", top}, {"references", Json::array({Tilted::reference(rim)})}});
    INFO(table.dump());
    REQUIRE(errorOf(table).empty());
    bool described = false;
    const Json annotations = call(t.session, "drawingAnnotation.list", {{"doc", t.doc}})["annotations"];
    for (const Json& one : annotations) {
      for (const Json& row : one.value("rows", Json::array())) {
        described = described || row["description"].get<std::string>().find("M10 THRU") != std::string::npos;
      }
    }
    REQUIRE(described);
    const Json diameter = t.infer(top, rim);
    INFO(diameter.dump());
    REQUIRE(diameter["type"] == "diameter");
    REQUIRE(near(diameter["value"], 8.5));
    // Across it: a wall of the hole is called out, and the rim seen edge on is dimensioned by its width.
    const Json wall = t.find(front, "line", [](const Json& c) { return c.contains("hole") && std::abs(c["start"][0].get<double>() - c["end"][0].get<double>()) < 1e-3; });
    REQUIRE(t.callout(front, wall) == Json::array({"M10 THRU"}));
    const Json width = t.infer(front, rimEdge);
    INFO(width.dump());
    REQUIRE(errorOf(width).empty());
    REQUIRE(near(width["value"], 8.5));
  }
}

TEST_CASE("a hole a degree off its direction is seen aslant and refused", "[holes]") {
  Tilted t(std::numbers::pi / 180.0);
  const std::uint32_t top = t.view("top");
  const std::uint32_t iso = t.view("isometric");
  const Json rim = t.find(top, "ellipse", [](const Json& c) { return near(c["majorRadius"], 4.25); });
  REQUIRE(t.callout(top, rim) == "a circle seen aslant is dimensioned in a view along its axis, or by its centre");
  const Json slanted = t.find(iso, "ellipse", [](const Json&) { return true; });
  REQUIRE(errorOf(t.infer(iso, slanted)) == "a circle seen aslant is dimensioned in a view along its axis, or by its centre");
}
