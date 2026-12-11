// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

#include <array>
#include <cmath>
#include <cstdint>
#include <functional>
#include <numbers>
#include <string>

#include "assembly_support.hpp"

using namespace assembled;

namespace {

Json holeParams(double diameter) {
  return {{"points", {{{"type", "point"}, {"at", {50.0, 30.0, 20.0}}}}}, {"diameter", diameter}, {"depthLimit", "throughBody"}, {"direction", "normalToFace"}};
}

// A block 100 x 60 x 20 on the origin with a hole of 20 through it at (50, 30),
// and its drawing at 1:2 with a top view whose origin is at (100, 150) on the sheet.
struct Holed {
  Session session{"test"};
  std::uint32_t part = 0;
  std::uint32_t doc = 0;
  std::uint32_t sheet = 0;
  std::uint32_t top = 0;

  Holed() {
    part = blockPart(session, "holed", 100.0, 60.0, 20.0);
    const Json hole = call(session, "feature.add", {{"doc", part}, {"type", "hole"}, {"params", holeParams(20.0)}});
    REQUIRE(hole["id"] == 2);
    const Json created = call(session, "drawing.create", {{"part", part}, {"sheet", {{"scale", "1:2"}}}});
    REQUIRE(errorOf(created).empty());
    doc = created["doc"].get<std::uint32_t>();
    sheet = created["sheet"].get<std::uint32_t>();
    const Json view = call(session, "drawingView.add", {{"doc", doc}, {"sheet", sheet}, {"orientation", "top"}, {"origin", {100.0, 150.0}}});
    REQUIRE(errorOf(view).empty());
    top = view["id"].get<std::uint32_t>();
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
  Json curves(std::uint32_t view) { return ok("drawingView.curves", {{"id", view}}); }
  Json drawing() { return call(session, "doc.state", {{"doc", doc}})["drawing"]; }
  Json listed() { return ok("drawingDimension.list", Json::object())["dimensions"]; }
};

bool near(const Json& value, double expected) { return std::abs(value.get<double>() - expected) < 1e-6; }

// The source of the first visible sharp curve of a view the predicate picks.
Json sourceWhere(const Json& laid, const std::function<bool(const Json&)>& picks) {
  for (const Json& curve : laid["curves"]["visibleSharp"]) {
    if (picks(curve)) {
      return curve["source"];
    }
  }
  FAIL("no curve of the view is the one looked for");
  return {};
}

std::function<bool(const Json&)> verticalAt(double x) {
  return [x](const Json& c) { return c["type"] == "line" && near(c["start"][0], x) && near(c["end"][0], x); };
}
std::function<bool(const Json&)> horizontalAt(double y) {
  return [y](const Json& c) { return c["type"] == "line" && near(c["start"][1], y) && near(c["end"][1], y); };
}
std::function<bool(const Json&)> circleOf(double radius) {
  return [radius](const Json& c) { return c["type"] == "circle" && near(c["radius"], radius); };
}

Json pick(const Json& source) { return {{"source", source}}; }
Json pick(const Json& source, const char* point) { return {{"source", source}, {"point", point}}; }

void requirePoint(const Json& at, double x, double y) {
  INFO(at.dump());
  REQUIRE(near(at[0], x));
  REQUIRE(near(at[1], y));
}

}  // namespace

TEST_CASE("Rapid infers the dimension Monge3D makes of what is picked, and measures it in model units") {
  Holed t;
  const Json top = t.curves(t.top);
  // At 1:2 the block spans x 100 to 150 and y 150 to 180 on the sheet; the hole is a circle of 5 at (125, 165).
  const Json left = sourceWhere(top, verticalAt(100.0));
  const Json right = sourceWhere(top, verticalAt(150.0));
  const Json bottom = sourceWhere(top, horizontalAt(150.0));
  const Json hole = sourceWhere(top, circleOf(5.0));

  // Two parallel vertical lines: a horizontal dimension, square to them.
  const Json width = t.ok("drawingDimension.infer", {{"view", t.top}, {"references", {pick(left), pick(right)}}, {"position", {125.0, 190.0}}});
  REQUIRE(width["type"] == "horizontal");
  REQUIRE(near(width["value"], 100.0));
  REQUIRE(width["text"] == "100");
  REQUIRE(width["state"] == "upToDate");
  requirePoint(width["arrows"][0]["tip"], 100.0, 190.0);
  requirePoint(width["arrows"][0]["direction"], -1.0, 0.0);
  requirePoint(width["arrows"][1]["tip"], 150.0, 190.0);
  REQUIRE(width["extensionLines"].size() == 2);
  // From the ends nearest the text, a gap of 1 away, to 2 past the dimension line.
  requirePoint(width["extensionLines"][0]["start"], 100.0, 181.0);
  requirePoint(width["extensionLines"][0]["end"], 100.0, 192.0);
  requirePoint(width["textPosition"], 125.0, 191.0);
  REQUIRE(near(width["textAngle"], 0.0));
  REQUIRE(width["style"]["arrowLength"] == 3.0);
  REQUIRE(t.drawing().value("dimensions", Json::array()).empty());

  // One line: along it, horizontal or vertical as it runs.
  const Json length = t.ok("drawingDimension.infer", {{"view", t.top}, {"references", {pick(bottom)}}, {"position", {125.0, 140.0}}});
  REQUIRE(length["type"] == "horizontal");
  REQUIRE(near(length["value"], 100.0));
  const Json depth = t.ok("drawingDimension.infer", {{"view", t.top}, {"references", {pick(left)}}, {"position", {90.0, 165.0}}});
  REQUIRE(depth["type"] == "vertical");
  REQUIRE(near(depth["value"], 60.0));
  // ISO 129-1, method 1: a vertical dimension reads from the right, its text left of the line.
  REQUIRE(near(depth["textAngle"], 90.0));
  requirePoint(depth["textPosition"], 89.0, 165.0);

  // A circle: its diameter; as a radius on request.
  const Json diameter = t.ok("drawingDimension.infer", {{"view", t.top}, {"references", {pick(hole)}}, {"position", {140.0, 175.0}}});
  REQUIRE(diameter["type"] == "diameter");
  REQUIRE(near(diameter["value"], 20.0));
  REQUIRE(diameter["text"] == "Ø20");
  REQUIRE(diameter["arrows"].size() == 2);
  const double reach = std::hypot(15.0, 10.0);
  requirePoint(diameter["arrows"][0]["tip"], 125.0 + 5.0 * 15.0 / reach, 165.0 + 5.0 * 10.0 / reach);
  requirePoint(diameter["arrows"][0]["direction"], 15.0 / reach, 10.0 / reach);
  requirePoint(diameter["arrows"][1]["tip"], 125.0 - 5.0 * 15.0 / reach, 165.0 - 5.0 * 10.0 / reach);
  requirePoint(diameter["arrows"][1]["direction"], -15.0 / reach, -10.0 / reach);
  requirePoint(diameter["dimensionLine"]["end"], 140.0, 175.0);
  const Json radius = t.ok("drawingDimension.infer", {{"view", t.top}, {"references", {pick(hole)}}, {"position", {140.0, 175.0}}, {"type", "radius"}});
  REQUIRE(radius["text"] == "R10");

  // A line and a centre: square to the line; two points by where the text goes.
  const Json fromEdge = t.ok("drawingDimension.infer", {{"view", t.top}, {"references", {pick(left), pick(hole, "center")}}, {"position", {112.0, 140.0}}});
  REQUIRE(fromEdge["type"] == "perpendicular");
  REQUIRE(near(fromEdge["value"], 50.0));
  const Json corner = pick(bottom, "start");
  const Json centre = pick(hole, "center");
  const auto typeAt = [&](double x, double y) {
    return t.ok("drawingDimension.infer", {{"view", t.top}, {"references", {corner, centre}}, {"position", {x, y}}});
  };
  // The bottom edge starts at one of its corners, (100, 150) or (150, 150): the cursor is placed for either.
  const Json below = typeAt(125.0, 140.0);
  const Json aside = typeAt(160.0, 160.0);
  const Json between = typeAt(90.0, 140.0);
  REQUIRE(below["type"] == "horizontal");
  REQUIRE(aside["type"] == "vertical");
  REQUIRE(between["type"] == "aligned");
  REQUIRE(near(below["value"], 50.0));
  REQUIRE(near(aside["value"], 30.0));
  REQUIRE(near(between["value"], std::hypot(50.0, 30.0)));
}

TEST_CASE("an angle between the line of a chamfer and an edge, by the sector the text is in") {
  Session session{"test"};
  const auto part = blockPart(session, "chamfered", 100.0, 60.0, 20.0);
  const Json created = call(session, "drawing.create", {{"part", part}});
  const auto doc = created["doc"].get<std::uint32_t>();
  const auto sheet = created["sheet"].get<std::uint32_t>();
  const auto topView = call(session, "drawingView.add", {{"doc", doc}, {"sheet", sheet}, {"orientation", "top"}, {"origin", {100.0, 100.0}}})["id"];
  // The edge along x at y = 0, seen end on in the right view.
  const Json edge = sourceWhere(call(session, "drawingView.curves", {{"doc", doc}, {"id", topView}}), horizontalAt(100.0));
  REQUIRE(errorOf(call(session, "feature.add", {{"doc", part}, {"type", "chamfer"}, {"params", {{"edges", {edge["ref"]["name"]}}, {"distance", 5.0}}}})).empty());
  const auto rightView = call(session, "drawingView.add", {{"doc", doc}, {"sheet", sheet}, {"orientation", "right"}, {"origin", {200.0, 100.0}}})["id"];
  const Json side = call(session, "drawingView.curves", {{"doc", doc}, {"id", rightView}});
  // The chamfer is a line at 45 degrees from (0, 15) to (5, 20), or from (0, 5) to (5, 0) if the edge was the lower one.
  const Json slant = sourceWhere(side, [](const Json& c) {
    return c["type"] == "line" && near(c["length"], 5.0 * std::numbers::sqrt2);
  });
  const Json line = sourceWhere(side, [](const Json& c) { return c["type"] == "line" && near(c["length"], 55.0); });
  Json lineCurve;
  for (const Json& c : side["curves"]["visibleSharp"]) {
    if (c["source"] == line) {
      lineCurve = c;
    }
  }
  const double y = lineCurve["start"][1].get<double>();
  const double up = y > 110.0 ? 1.0 : -1.0;
  const Json meet = {205.0, y};
  const auto angleAt = [&](double dx, double dy) {
    const Json result = call(session, "drawingDimension.infer",
                             {{"doc", doc}, {"view", rightView}, {"references", {pick(slant), pick(line)}}, {"position", {205.0 + dx, y + up * dy}}});
    INFO(result.dump());
    REQUIRE(errorOf(result).empty());
    return result;
  };
  const Json obtuse = angleAt(-10.0, 5.0);
  REQUIRE(obtuse["type"] == "angular");
  REQUIRE(near(obtuse["value"], 135.0));
  REQUIRE(obtuse["text"] == "135°");
  requirePoint(obtuse["dimensionArc"]["center"], meet[0].get<double>(), y);
  REQUIRE(near(obtuse["dimensionArc"]["radius"], std::hypot(10.0, 5.0)));
  REQUIRE(near(obtuse["dimensionArc"]["endAngle"].get<double>() - obtuse["dimensionArc"]["startAngle"].get<double>(), 135.0));
  const Json acute = angleAt(10.0, 3.0);
  REQUIRE(near(acute["value"], 45.0));
  REQUIRE(acute["text"] == "45°");
  // Counterclockwise from 45 to 180 degrees, or from 180 to 315 on the lower edge; each arrow points away along the arc.
  const double s = std::sqrt(0.5);
  REQUIRE(near(obtuse["dimensionArc"]["startAngle"], up > 0.0 ? 45.0 : 180.0));
  requirePoint(obtuse["arrows"][0]["direction"], up > 0.0 ? s : 0.0, up > 0.0 ? -s : 1.0);
  requirePoint(obtuse["arrows"][1]["direction"], up > 0.0 ? 0.0 : s, up > 0.0 ? -1.0 : s);
}

TEST_CASE("a dimension follows its master, and is retained with its last value when its edge goes") {
  Holed t;
  const Json top = t.curves(t.top);
  const Json left = sourceWhere(top, verticalAt(100.0));
  const Json right = sourceWhere(top, verticalAt(150.0));
  const Json hole = sourceWhere(top, circleOf(5.0));
  REQUIRE(t.ok("drawingDimension.add", {{"view", t.top}, {"references", {pick(left), pick(right)}}, {"position", {125.0, 190.0}}})["id"] == 1);
  REQUIRE(t.ok("drawingDimension.add", {{"view", t.top}, {"references", {pick(hole)}}, {"position", {140.0, 175.0}}})["id"] == 2);
  const Json stored = t.drawing()["dimensions"];
  REQUIRE(stored.size() == 2);
  REQUIRE(stored[0]["type"] == "horizontal");
  // The text is kept in millimetres of the view: (125, 190) on the sheet at 1:2 from (100, 150).
  REQUIRE(stored[0]["position"] == Json::array({50.0, 80.0}));

  // The block 50 longer along x, and the hole 24.
  REQUIRE(errorOf(call(t.session, "feature.update", {{"doc", t.part}, {"id", 1}, {"params", {{"dx", 150.0}, {"dy", 60.0}, {"dz", 20.0}}}})).empty());
  REQUIRE(errorOf(call(t.session, "feature.update", {{"doc", t.part}, {"id", 2}, {"params", holeParams(24.0)}})).empty());
  Json listed = t.listed();
  REQUIRE(listed.size() == 2);
  REQUIRE(listed[0]["state"] == "upToDate");
  REQUIRE(near(listed[0]["value"], 150.0));
  REQUIRE(listed[0]["text"] == "150");
  requirePoint(listed[0]["arrows"][1]["tip"], 175.0, 190.0);
  REQUIRE(near(listed[1]["value"], 24.0));
  REQUIRE(listed[1]["text"] == "Ø24");

  // The hole suppressed: its dimension stays, retained, with what it last measured.
  REQUIRE(errorOf(call(t.session, "feature.suppress", {{"doc", t.part}, {"id", 2}, {"suppressed", true}})).empty());
  listed = t.listed();
  REQUIRE(listed[0]["state"] == "upToDate");
  REQUIRE(listed[1]["state"] == "retained");
  REQUIRE(near(listed[1]["value"], 24.0));
  REQUIRE(listed[1]["text"] == "Ø24");
  // A retained dimension is still moved and its text overridden.
  t.ok("drawingDimension.update", {{"id", 2}, {"position", {150.0, 175.0}}, {"text", "2 x Ø24"}});
  listed = t.listed();
  REQUIRE(listed[1]["text"] == "2 x Ø24");
  REQUIRE(listed[1]["measuredText"] == "Ø24");
  requirePoint(listed[1]["position"], 150.0, 175.0);

  // Unsuppressed, it is associative again.
  REQUIRE(errorOf(call(t.session, "feature.suppress", {{"doc", t.part}, {"id", 2}, {"suppressed", false}})).empty());
  listed = t.listed();
  REQUIRE(listed[1]["state"] == "upToDate");
  REQUIRE(near(listed[1]["value"], 24.0));

  // A view that goes takes its dimensions with it.
  t.ok("drawingView.remove", {{"id", t.top}});
  REQUIRE(t.drawing()["dimensions"].empty());
}

TEST_CASE("each change of a dimension is one step of undo, and a drawing with dimensions is saved and opened again") {
  Holed t;
  const Json top = t.curves(t.top);
  const Json bottom = sourceWhere(top, horizontalAt(150.0));
  const Json empty = t.drawing();
  t.ok("drawingDimension.add", {{"view", t.top}, {"references", {pick(bottom)}}, {"position", {125.0, 140.0}}});
  const Json added = t.drawing();
  t.ok("drawingDimension.update", {{"id", 1}, {"position", {125.0, 130.0}}, {"precision", 3}});
  const Json moved = t.drawing();
  REQUIRE(moved["dimensions"][0]["precision"] == 3);
  t.ok("drawingDimension.update", {{"id", 1}, {"position", {125.0, 130.0}}});
  REQUIRE(errorOf(call(t.session, "doc.undo", {{"doc", t.doc}})).empty());
  REQUIRE(t.drawing() == added);
  REQUIRE(errorOf(call(t.session, "doc.undo", {{"doc", t.doc}})).empty());
  REQUIRE(t.drawing() == empty);
  REQUIRE(errorOf(call(t.session, "doc.redo", {{"doc", t.doc}})).empty());
  REQUIRE(errorOf(call(t.session, "doc.redo", {{"doc", t.doc}})).empty());
  REQUIRE(t.drawing() == moved);
  t.ok("drawingDimension.remove", {{"id", 1}});
  REQUIRE(t.drawing()["dimensions"].empty());
  REQUIRE(errorOf(call(t.session, "doc.undo", {{"doc", t.doc}})).empty());
  REQUIRE(t.drawing() == moved);

  const Json listed = t.listed();
  REQUIRE(listed[0]["text"] == "100");
  const Json saved = call(t.session, "doc.save", {{"doc", t.doc}});
  REQUIRE(errorOf(saved).empty());
  Session other{"test"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  REQUIRE(errorOf(opened).empty());
  const auto doc = opened["doc"].get<std::uint32_t>();
  REQUIRE(call(other, "doc.state", {{"doc", doc}})["drawing"] == t.drawing());
  REQUIRE(call(other, "drawingDimension.list", {{"doc", doc}})["dimensions"] == listed);

  Json broken = Json::parse(saved["content"].get<std::string>());
  for (Json& part : broken["parts"]) {
    if (part["content"].contains("drawing")) {
      part["content"]["drawing"]["dimensions"][0]["type"] = "diameter";
    }
  }
  REQUIRE(call(other, "doc.load", {{"content", broken.dump()}})["error"] == "the drawing of this file cannot be read");
}

TEST_CASE("a dimension that cannot be made whole changes nothing") {
  Holed t;
  const Json top = t.curves(t.top);
  const Json left = sourceWhere(top, verticalAt(100.0));
  const Json right = sourceWhere(top, verticalAt(150.0));
  const Json bottom = sourceWhere(top, horizontalAt(150.0));
  const Json hole = sourceWhere(top, circleOf(5.0));
  const Json at = {125.0, 190.0};
  const auto refused = [&](const std::string& method, Json params, const std::string& expected) {
    params["doc"] = t.doc;
    const Json result = call(t.session, method, params);
    INFO(method << " " << params.dump() << " -> " << result.dump());
    REQUIRE(errorOf(result).find(expected) != std::string::npos);
  };
  const Json before = t.drawing();
  refused("drawingDimension.add", {{"view", t.top}, {"references", {pick(left), pick(right)}}, {"position", at}, {"colour", 1}}, "has no colour");
  refused("drawingDimension.add", {{"view", t.top}, {"references", {pick(left), pick(right)}}}, "position");
  refused("drawingDimension.add", {{"view", 9}, {"references", {pick(left)}}, {"position", at}}, "no view 9");
  refused("drawingDimension.add", {{"view", t.top}, {"references", Json::array()}, {"position", at}}, "one or two");
  refused("drawingDimension.add", {{"view", t.top}, {"references", {pick(left), pick(right)}}, {"position", at}, {"type", "angular"}}, "not parallel");
  refused("drawingDimension.add", {{"view", t.top}, {"references", {pick(bottom)}}, {"position", at}, {"type", "diameter"}}, "circle");
  refused("drawingDimension.add", {{"view", t.top}, {"references", {pick(hole, "center")}}, {"position", at}}, "second object");
  refused("drawingDimension.add", {{"view", t.top}, {"references", {pick(left, "middle")}}, {"position", at}}, "start, end or center");
  refused("drawingDimension.add", {{"view", t.top}, {"references", {pick(left, "center")}}, {"position", at}}, "no centre");
  refused("drawingDimension.add", {{"view", t.top}, {"references", {pick(left)}}, {"position", at}, {"precision", 7}}, "0 to 6");
  refused("drawingDimension.add", {{"view", t.top}, {"references", {pick(left)}}, {"position", at}, {"text", ""}}, "1 to 256");
  Json gone = left;
  gone["ref"]["name"] = "edge(nothing)";
  refused("drawingDimension.add", {{"view", t.top}, {"references", {pick(gone)}}, {"position", at}}, "is not in the view");
  refused("drawingDimension.add", {{"view", t.top}, {"references", {pick(Json{{"type", "face"}, {"name", "x"}, {"body", "1"}})}}, {"position", at}}, "an edge or a silhouette");
  refused("drawingDimension.update", {{"id", 1}}, "no dimension 1");
  refused("drawingDimension.remove", {{"id", 1}}, "no dimension 1");
  refused("drawingDimension.list", {{"sheet", 5}}, "no sheet 5");
  REQUIRE(t.drawing() == before);
  // The only step is the view.
  REQUIRE(errorOf(call(t.session, "doc.undo", {{"doc", t.doc}})).empty());
  REQUIRE(t.drawing()["views"].empty());
  REQUIRE(errorOf(call(t.session, "doc.redo", {{"doc", t.doc}})).empty());

  t.ok("drawingDimension.add", {{"view", t.top}, {"references", {pick(left), pick(right)}}, {"position", at}});
  const Json one = t.drawing();
  refused("drawingDimension.update", {{"id", 1}, {"type", "radius"}}, "circle");
  refused("drawingDimension.update", {{"id", 1}, {"view", 2}}, "has no view");
  refused("drawingDimension.update", {{"id", 1}, {"position", {1.0}}}, "[x, y]");
  REQUIRE(t.drawing() == one);
}

TEST_CASE("a cylinder seen from the side is dimensioned between its silhouettes, or across its rim seen edge on") {
  Session session{"test"};
  const auto part = cylinderPart(session, "pin", 30.0, 40.0);
  const Json created = call(session, "drawing.create", {{"part", part}});
  const auto doc = created["doc"].get<std::uint32_t>();
  const auto view = call(session, "drawingView.add", {{"doc", doc}, {"sheet", created["sheet"]}, {"orientation", "front"}, {"origin", {200.0, 100.0}}})["id"];
  const Json side = call(session, "drawingView.curves", {{"doc", doc}, {"id", view}});
  // Both outlines name the wall: each reference says which by a point near it, on the sheet.
  Json outlines = Json::array();
  for (const Json& curve : side["curves"]["visibleSilhouette"]) {
    outlines.push_back({{"source", curve["source"]}, {"near", curve["start"]}});
  }
  REQUIRE(outlines.size() == 2);
  REQUIRE(outlines[0]["source"] == outlines[1]["source"]);
  const Json unsaid = call(session, "drawingDimension.infer", {{"doc", doc}, {"view", view}, {"references", {pick(outlines[0]["source"])}}, {"position", {200.0, 150.0}}});
  REQUIRE(errorOf(unsaid).find("say which by near") != std::string::npos);
  const Json between =
      call(session, "drawingDimension.infer", {{"doc", doc}, {"view", view}, {"references", outlines}, {"position", {200.0, 150.0}}});
  INFO(between.dump());
  REQUIRE(between["type"] == "horizontal");
  REQUIRE(near(between["value"], 30.0));
  const Json rim = sourceWhere(side, horizontalAt(140.0));
  const Json across = call(session, "drawingDimension.infer", {{"doc", doc}, {"view", view}, {"references", {pick(rim)}}, {"position", {200.0, 150.0}}});
  INFO(across.dump());
  REQUIRE(across["type"] == "horizontal");
  REQUIRE(near(across["value"], 30.0));
}

TEST_CASE("a dimension measures a component where it is placed, and an edge in an oblique projected view") {
  Session session{"test"};
  const auto block = blockPart(session, "block", 100.0, 60.0, 20.0);
  const auto assembly = newPart(session, "assembly");
  addComponent(session, assembly, block, at(10.0, 20.0, 0.0));
  const Json created = call(session, "drawing.create", {{"part", assembly}});
  REQUIRE(errorOf(created).empty());
  const auto doc = created["doc"].get<std::uint32_t>();
  const auto top = call(session, "drawingView.add", {{"doc", doc}, {"sheet", created["sheet"]}, {"orientation", "top"}, {"origin", {100.0, 100.0}}})["id"];
  const Json seen = call(session, "drawingView.curves", {{"doc", doc}, {"id", top}});
  const Json left = sourceWhere(seen, verticalAt(110.0));
  const Json right = sourceWhere(seen, verticalAt(210.0));
  const Json width = call(session, "drawingDimension.infer", {{"doc", doc}, {"view", top}, {"references", {pick(left), pick(right)}}, {"position", {150.0, 200.0}}});
  INFO(width.dump());
  REQUIRE(near(width["value"], 100.0));
  requirePoint(width["arrows"][0]["tip"], 110.0, 200.0);

  // An isometric base view and a view projected to its right: whatever the axes, the value is the edge projected on them.
  const auto iso = call(session, "drawingView.add", {{"doc", doc}, {"sheet", created["sheet"]}, {"orientation", "isometric"}, {"origin", {100.0, 250.0}}, {"options", {{"hidden", true}}}})["id"];
  const auto oblique = call(session, "drawingView.add", {{"doc", doc}, {"type", "projected"}, {"parent", iso}, {"side", "right"}, {"distance", 200.0}})["id"];
  const Json slanted = call(session, "drawingView.curves", {{"doc", doc}, {"id", oblique}});
  const Json edge = sourceWhere(slanted, [](const Json& c) { return c["type"] == "line" && std::abs(c["end"][0].get<double>() - c["start"][0].get<double>()) > 1.0 && std::abs(c["end"][1].get<double>() - c["start"][1].get<double>()) > 1.0; });
  double projected = 0.0;
  for (const char* category : {"visibleSharp", "hiddenSharp"}) {
    for (const Json& c : slanted["curves"][category]) {
      projected += c["source"] == edge ? c["length"].get<double>() : 0.0;
    }
  }
  const Json along = call(session, "drawingDimension.infer", {{"doc", doc}, {"view", oblique}, {"references", {pick(edge)}}, {"position", {300.0, 300.0}}, {"type", "aligned"}});
  INFO(along.dump());
  REQUIRE(errorOf(along).empty());
  REQUIRE(near(along["value"], projected));
}

TEST_CASE("a dimension that no longer fits what it references is retained on update, saved, and undone") {
  Holed t;
  const Json left = sourceWhere(t.curves(t.top), verticalAt(100.0));
  t.ok("drawingDimension.add", {{"view", t.top}, {"references", {pick(left)}}, {"position", {90.0, 165.0}}});
  // Seen from the front, the edge along y is a point: a vertical dimension of it no longer fits.
  t.ok("drawingView.update", {{"id", t.top}, {"orientation", "front"}});
  Json listed = t.listed();
  REQUIRE(listed[0]["state"] == "retained");
  REQUIRE(near(listed[0]["value"], 60.0));
  const Json before = t.drawing();
  t.ok("drawingDimension.update", {{"id", 1}, {"position", {80.0, 165.0}}});
  REQUIRE(t.drawing()["dimensions"][0]["measured"] == before["dimensions"][0]["measured"]);
  listed = t.listed();
  REQUIRE(listed[0]["state"] == "retained");
  REQUIRE(near(listed[0]["value"], 60.0));

  const Json saved = call(t.session, "doc.save", {{"doc", t.doc}});
  Session other{"test"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  REQUIRE(errorOf(opened).empty());
  REQUIRE(call(other, "drawingDimension.list", {{"doc", opened["doc"]}})["dimensions"][0]["state"] == "retained");
  REQUIRE(errorOf(call(t.session, "doc.undo", {{"doc", t.doc}})).empty());
  REQUIRE(t.drawing() == before);
  REQUIRE(errorOf(call(t.session, "doc.undo", {{"doc", t.doc}})).empty());
  REQUIRE(t.listed()[0]["state"] == "upToDate");

  // A change of the master alone changes nothing an update would write: no step.
  REQUIRE(errorOf(call(t.session, "feature.update", {{"doc", t.part}, {"id", 1}, {"params", {{"dx", 100.0}, {"dy", 70.0}, {"dz", 20.0}}}})).empty());
  const Json unchanged = t.drawing();
  t.ok("drawingDimension.update", {{"id", 1}, {"position", {90.0, 165.0}}});
  REQUIRE(errorOf(call(t.session, "doc.undo", {{"doc", t.doc}})).empty());
  REQUIRE(t.drawing()["dimensions"].empty());
  REQUIRE(errorOf(call(t.session, "doc.redo", {{"doc", t.doc}})).empty());
  REQUIRE(t.drawing() == unchanged);
}

TEST_CASE("the outline of a cylinder a dimension is on stays the same when the part moves and the view is seen from behind") {
  Session session{"test"};
  const auto pin = cylinderPart(session, "pin", 30.0, 40.0);
  const auto assembly = newPart(session, "assembly");
  addComponent(session, assembly, pin, at(0.0, 0.0, 0.0));
  const Json created = call(session, "drawing.create", {{"part", assembly}});
  const auto doc = created["doc"].get<std::uint32_t>();
  const auto view = call(session, "drawingView.add", {{"doc", doc}, {"sheet", created["sheet"]}, {"orientation", "front"}, {"origin", {200.0, 100.0}}})["id"];
  const Json side = call(session, "drawingView.curves", {{"doc", doc}, {"id", view}});
  const Json rim = sourceWhere(side, horizontalAt(140.0));
  Json outline;
  for (const Json& curve : side["curves"]["visibleSilhouette"]) {
    if (near(curve["start"][0], 185.0)) {
      outline = {{"source", curve["source"]}, {"near", curve["start"]}};
    }
  }
  REQUIRE(outline.is_object());
  const Json added = call(session, "drawingDimension.add", {{"doc", doc}, {"view", view}, {"references", {outline, pick(rim, "center")}}, {"position", {190.0, 160.0}}, {"type", "horizontal"}});
  INFO(added.dump());
  REQUIRE(errorOf(added).empty());
  const Json kept = call(session, "doc.state", {{"doc", doc}})["drawing"]["dimensions"][0]["references"][0];
  REQUIRE_FALSE(kept.contains("near"));
  requirePoint(Json::array({kept["outward"][0], kept["outward"][1]}), -1.0, 0.0);
  const auto tips = [&] {
    const Json laid = call(session, "drawingDimension.list", {{"doc", doc}})["dimensions"][0];
    INFO(laid.dump());
    REQUIRE(laid["state"] == "upToDate");
    REQUIRE(near(laid["value"], 15.0));
    return std::array<double, 2>{laid["arrows"][0]["tip"][0].get<double>(), laid["arrows"][1]["tip"][0].get<double>()};
  };
  REQUIRE(tips() == std::array<double, 2>{185.0, 200.0});
  REQUIRE(errorOf(call(session, "component.setTransform", {{"doc", assembly}, {"component", 1}, {"transform", at(50.0, 0.0, 0.0)}})).empty());
  const auto moved = tips();
  REQUIRE_THAT(moved[0], WithinAbs(235.0, 1e-6));
  REQUIRE_THAT(moved[1], WithinAbs(250.0, 1e-6));
  // From behind, x runs the other way: the outline at x = 35 of the model is 35 left of the origin.
  REQUIRE(errorOf(call(session, "drawingView.update", {{"doc", doc}, {"id", view}, {"orientation", "back"}})).empty());
  const auto behind = tips();
  REQUIRE_THAT(behind[0], WithinAbs(150.0, 1e-6));
  REQUIRE_THAT(behind[1], WithinAbs(165.0, 1e-6));
}

namespace {

Json curveWhere(const Json& laid, const std::function<bool(const Json&)>& picks) {
  for (const Json& curve : laid["curves"]["visibleSharp"]) {
    if (picks(curve)) {
      return curve;
    }
  }
  FAIL("no curve of the view is the one looked for");
  return {};
}

void requireRefused(Holed& t, const std::string& method, Json params, const std::string& expected) {
  const Json before = t.drawing();
  const Json result = t.run(method, std::move(params));
  INFO(method << " -> " << result.dump());
  REQUIRE(errorOf(result).find(expected) != std::string::npos);
  REQUIRE(t.drawing() == before);
}

}  // namespace

TEST_CASE("chain and baseline sets measure from point to point, stacked a constant spacing apart, and stay associative member by member") {
  Holed t;
  const Json top = t.curves(t.top);
  // The bottom edge runs from x 100 to 150 on the sheet at y 150; the hole is centred on x 125.
  const Json line = curveWhere(top, horizontalAt(150.0));
  const Json& bottom = line["source"];
  const double xs = line["start"][0].get<double>();
  const double xe = line["end"][0].get<double>();
  const Json hole = sourceWhere(top, circleOf(5.0));
  const Json three = {pick(bottom, "start"), pick(hole, "center"), pick(bottom, "end")};

  const Json chain = t.ok("drawingDimension.infer", {{"view", t.top}, {"references", three}, {"position", {125.0, 140.0}}, {"type", "horizontal"}, {"set", "chain"}});
  REQUIRE(chain["members"].size() == 2);
  for (const Json& member : chain["members"]) {
    REQUIRE(near(member["value"], 50.0));
    REQUIRE(member["text"] == "50");
    REQUIRE(member["set"] == "chain");
    // One dimension line for the whole chain, each member starting where the previous ended.
    REQUIRE(near(member["dimensionLine"]["start"][1], 140.0));
  }
  requirePoint(chain["members"][0]["arrows"][0]["tip"], std::min(xs, 125.0), 140.0);
  requirePoint(chain["members"][0]["arrows"][1]["tip"], std::max(xs, 125.0), 140.0);
  requirePoint(chain["members"][1]["arrows"][0]["tip"], std::min(xe, 125.0), 140.0);
  requirePoint(chain["members"][0]["textPosition"], (xs + 125.0) / 2.0, 141.0);
  REQUIRE(chain["members"][1]["references"] == Json::array({three[1], three[2]}));

  REQUIRE(t.ok("drawingDimension.add", {{"view", t.top}, {"references", three}, {"position", {125.0, 140.0}}, {"type", "horizontal"}, {"set", "baseline"}})["id"] == 1);
  Json listed = t.listed();
  REQUIRE(listed.size() == 2);
  // From the base object: 50 to the hole, 100 to the far end, the shorter nearer the part, 7 apart.
  REQUIRE(near(listed[0]["value"], 50.0));
  REQUIRE(near(listed[1]["value"], 100.0));
  REQUIRE(listed[0]["member"] == 0);
  REQUIRE(listed[1]["id"] == 1);
  REQUIRE(near(listed[0]["dimensionLine"]["start"][1], 140.0));
  REQUIRE(near(listed[1]["dimensionLine"]["start"][1], 133.0));
  requirePoint(listed[1]["arrows"][0]["tip"], 100.0, 133.0);
  requirePoint(listed[1]["arrows"][1]["tip"], 150.0, 133.0);
  requirePoint(listed[1]["textPosition"], 125.0, 134.0);
  // Extension lines from 1 off each point to 2 past each line.
  requirePoint(listed[1]["extensionLines"][1]["start"], xe, 149.0);
  requirePoint(listed[1]["extensionLines"][1]["end"], xe, 131.0);

  // A wider spacing, a member dragged by its own text, a member's text overridden: one step each.
  t.ok("drawingDimension.update", {{"id", 1}, {"spacing", 10.0}});
  REQUIRE(near(t.listed()[1]["dimensionLine"]["start"][1], 130.0));
  const Json spaced = t.drawing();
  // Dragged aslant: only the move across the dimension lines counts, the texts staying centred.
  t.ok("drawingDimension.update", {{"id", 1}, {"member", 1}, {"position", {145.0, 125.0}}});
  listed = t.listed();
  REQUIRE(near(listed[0]["dimensionLine"]["start"][1], 135.0));
  REQUIRE(near(listed[1]["dimensionLine"]["start"][1], 125.0));
  REQUIRE(t.drawing()["dimensions"][0]["position"][0] == spaced["dimensions"][0]["position"][0]);
  // Dragged over the base point onto the part, the stack does not turn over: its first line stops 1 short of the base point.
  t.ok("drawingDimension.update", {{"id", 1}, {"member", 0}, {"position", {125.0, 175.0}}});
  listed = t.listed();
  REQUIRE(near(listed[0]["dimensionLine"]["start"][1], 149.0));
  REQUIRE(near(listed[1]["dimensionLine"]["start"][1], 139.0));
  t.ok("drawingDimension.update", {{"id", 1}, {"member", 1}, {"text", "100 REF"}});
  t.ok("drawingDimension.update", {{"id", 1}, {"member", 0}, {"text", "50 TYP"}});
  listed = t.listed();
  REQUIRE(listed[0]["text"] == "50 TYP");
  REQUIRE(listed[0]["measuredText"] == "50");
  REQUIRE(listed[1]["text"] == "100 REF");

  // The block 50 longer: the far end follows; the hole suppressed: only the member measuring it is retained.
  REQUIRE(errorOf(call(t.session, "feature.update", {{"doc", t.part}, {"id", 1}, {"params", {{"dx", 150.0}, {"dy", 60.0}, {"dz", 20.0}}}})).empty());
  REQUIRE(near(t.listed()[1]["value"], 150.0));
  REQUIRE(errorOf(call(t.session, "feature.suppress", {{"doc", t.part}, {"id", 2}, {"suppressed", true}})).empty());
  listed = t.listed();
  REQUIRE(listed[0]["state"] == "retained");
  REQUIRE(near(listed[0]["value"], 50.0));
  REQUIRE(listed[1]["state"] == "upToDate");
  REQUIRE(near(listed[1]["value"], 150.0));
  // Turned into a chain: from each object to the next.
  t.ok("drawingDimension.update", {{"id", 1}, {"set", "chain"}});
  listed = t.listed();
  REQUIRE(t.drawing()["dimensions"][0]["set"] == "chain");
  REQUIRE_FALSE(t.drawing()["dimensions"][0].contains("spacing"));
  // Member 0 measures the same in both; member 1 now measures from the hole, so its override goes.
  REQUIRE(t.drawing()["dimensions"][0]["texts"] == Json{{"0", "50 TYP"}});
  REQUIRE(listed[0]["text"] == "50 TYP");
  REQUIRE(listed[1]["state"] == "retained");
  REQUIRE(near(listed[1]["value"], 100.0));
  REQUIRE(near(listed[0]["dimensionLine"]["start"][1], listed[1]["dimensionLine"]["start"][1].get<double>()));
  REQUIRE(errorOf(call(t.session, "feature.suppress", {{"doc", t.part}, {"id", 2}, {"suppressed", false}})).empty());
  REQUIRE(t.listed()[1]["state"] == "upToDate");

  // Saved and opened again; undone step by step.
  const Json saved = call(t.session, "doc.save", {{"doc", t.doc}});
  Session other{"test"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  REQUIRE(errorOf(opened).empty());
  REQUIRE(call(other, "drawingDimension.list", {{"doc", opened["doc"]}})["dimensions"] == t.listed());
  for (int step = 0; step < 5; ++step) {
    REQUIRE(errorOf(call(t.session, "doc.undo", {{"doc", t.doc}})).empty());
  }
  REQUIRE(t.drawing() == spaced);

  requireRefused(t, "drawingDimension.add", {{"view", t.top}, {"references", three}, {"position", {125.0, 140.0}}, {"set", "chain"}}, "horizontal or vertical");
  requireRefused(t, "drawingDimension.add", {{"view", t.top}, {"references", three}, {"position", {125.0, 140.0}}, {"type", "aligned"}, {"set", "chain"}}, "horizontal or vertical");
  requireRefused(t, "drawingDimension.add", {{"view", t.top}, {"references", {pick(bottom), pick(hole)}}, {"position", {125.0, 140.0}}, {"type", "horizontal"}, {"set", "baseline"}}, "is a point");
  requireRefused(t, "drawingDimension.add", {{"view", t.top}, {"references", {pick(hole)}}, {"position", {125.0, 140.0}}, {"type", "horizontal"}, {"set", "chain"}}, "two objects or more");
  requireRefused(t, "drawingDimension.add", {{"view", t.top}, {"references", three}, {"position", {125.0, 140.0}}, {"type", "horizontal"}, {"set", "chain"}, {"spacing", 9.0}}, "only a baseline");
  requireRefused(t, "drawingDimension.add", {{"view", t.top}, {"references", three}, {"position", {125.0, 140.0}}, {"type", "horizontal"}, {"set", "zigzag"}}, "chain, baseline or ordinate");
  requireRefused(t, "drawingDimension.add", {{"view", t.top}, {"references", {three[0], three[1], three[0]}}, {"position", {125.0, 140.0}}, {"type", "horizontal"}, {"set", "chain"}}, "each point once");
  requireRefused(t, "drawingDimension.update", {{"id", 1}, {"type", "chamfer"}}, "keeps its type");
  requireRefused(t, "drawingAnnotation.add", {{"kind", "featureControlFrame"}, {"attach", {{"dimension", 1}}}, {"characteristic", "perpendicularity"}, {"tolerance", "0.02"}}, "not to a chain");
  requireRefused(t, "drawingDimension.update", {{"id", 1}, {"member", 5}, {"text", "x"}}, "no member 5");
  requireRefused(t, "drawingDimension.update", {{"id", 1}, {"text", "x"}}, "with its member");
  requireRefused(t, "drawingDimension.update", {{"id", 1}, {"spacing", 1.0}}, "from 2 to 50 mm");
  requireRefused(t, "drawingDimension.update", {{"id", 1}, {"set", "ordinate"}}, "turn into one another");
}

TEST_CASE("an ordinate set reads each point from its origin along the extension lines, the origin marked 0") {
  Holed t;
  const Json top = t.curves(t.top);
  const Json line = curveWhere(top, horizontalAt(150.0));
  const Json& bottom = line["source"];
  const double xs = line["start"][0].get<double>();
  const double xe = line["end"][0].get<double>();
  const Json hole = sourceWhere(top, circleOf(5.0));
  REQUIRE(t.ok("drawingDimension.add", {{"view", t.top}, {"references", {pick(bottom, "start"), pick(hole, "center"), pick(bottom, "end")}}, {"position", {125.0, 140.0}},
                                         {"type", "horizontal"}, {"set", "ordinate"}})["id"] == 1);
  Json listed = t.listed();
  REQUIRE(listed.size() == 3);
  REQUIRE(listed[0]["text"] == "0");
  REQUIRE(near(listed[1]["value"], (125.0 - xs) * 2.0));
  REQUIRE(near(listed[2]["value"], (xe - xs) * 2.0));
  REQUIRE(listed[2]["text"] == (xe > xs ? "100" : "-100"));
  for (std::size_t k = 0; k < 3; ++k) {
    const Json& member = listed[k];
    INFO(member.dump());
    const double x = k == 0 ? xs : k == 1 ? 125.0 : xe;
    REQUIRE(member["arrows"].empty());
    REQUIRE_FALSE(member.contains("dimensionLine"));
    // From 1 below the point (the centre of the hole at y 165), down past the margin at y 140 by the length of the text and 2.
    REQUIRE(member["extensionLines"].size() == 1);
    requirePoint(member["extensionLines"][0]["start"], x, k == 1 ? 164.0 : 149.0);
    REQUIRE(member["extensionLines"][0]["end"][1].get<double>() < 140.0 - 2.0);
    // Read from the right, along the line and left of it.
    REQUIRE(near(member["textAngle"], 90.0));
    REQUIRE(near(member["textPosition"][0], x - 1.0));
    REQUIRE(member["textPosition"][1].get<double>() < 139.0);
    requirePoint(member["position"], x, 140.0);
  }
  // Moved by a member, the margin moves; the hole suppressed retains its member alone.
  t.ok("drawingDimension.update", {{"id", 1}, {"member", 2}, {"position", {xe, 120.0}}});
  REQUIRE(near(t.listed()[0]["position"][1], 120.0));
  REQUIRE(errorOf(call(t.session, "feature.suppress", {{"doc", t.part}, {"id", 2}, {"suppressed", true}})).empty());
  listed = t.listed();
  REQUIRE(listed[0]["state"] == "upToDate");
  REQUIRE(listed[1]["state"] == "retained");
  REQUIRE(near(listed[1]["value"], (125.0 - xs) * 2.0));
  REQUIRE(listed[2]["state"] == "upToDate");
}

TEST_CASE("a chamfer dimension reads the size of a 45 degree chamfer as ISO writes it, and refuses any other") {
  Holed t;
  const Json front = t.ok("drawingView.add", {{"sheet", t.sheet}, {"orientation", "front"}, {"origin", {100.0, 60.0}}});
  const Json corner = sourceWhere(t.curves(front["id"].get<std::uint32_t>()), verticalAt(100.0));
  // A drawing sees the part through its component.
  const Json edges = {corner.contains("ref") ? corner["ref"]["name"] : corner["name"]};
  const Json chamfer = call(t.session, "feature.add", {{"doc", t.part}, {"type", "chamfer"}, {"params", {{"edges", edges}, {"distance", 5.0}}}});
  INFO(chamfer.dump());
  REQUIRE(errorOf(chamfer).empty());
  const Json top = t.curves(t.top);
  // At 1:2 the chamfer of 5 is a line 2.5 by 2.5 across a corner of the top view.
  const auto across = [](const Json& c) {
    return c["type"] == "line" && std::abs(std::abs(c["end"][0].get<double>() - c["start"][0].get<double>()) - 2.5) < 1e-6 &&
           std::abs(std::abs(c["end"][1].get<double>() - c["start"][1].get<double>()) - 2.5) < 1e-6;
  };
  const Json line = curveWhere(top, across);
  const std::array<double, 2> middle{(line["start"][0].get<double>() + line["end"][0].get<double>()) / 2.0,
                                     (line["start"][1].get<double>() + line["end"][1].get<double>()) / 2.0};
  const std::array<double, 2> at{middle[0] - 15.0, middle[1] + 10.0};
  REQUIRE(t.ok("drawingDimension.add", {{"view", t.top}, {"references", {pick(line["source"])}}, {"position", at}, {"type", "chamfer"}})["id"] == 1);
  Json laid = t.listed()[0];
  INFO(laid.dump());
  REQUIRE(laid["type"] == "chamfer");
  REQUIRE(near(laid["value"], 5.0));
  REQUIRE(laid["text"] == "5 × 45°");
  // A leader from the middle of the chamfer to the text, which sits on a shoulder to its left.
  requirePoint(laid["arrows"][0]["tip"], middle[0], middle[1]);
  requirePoint(laid["arrows"][0]["direction"], 15.0 / std::hypot(15.0, 10.0), -10.0 / std::hypot(15.0, 10.0));
  requirePoint(laid["dimensionLine"]["start"], at[0], at[1]);
  requirePoint(laid["extensionLines"][0]["start"], at[0], at[1]);
  REQUIRE(near(laid["extensionLines"][0]["end"][1], at[1]));
  const double shoulder = at[0] - laid["extensionLines"][0]["end"][0].get<double>();
  REQUIRE(shoulder > 10.0);
  requirePoint(laid["textPosition"], at[0] - shoulder / 2.0, at[1] + 1.0);
  REQUIRE(near(laid["textAngle"], 0.0));

  // With a reference line, picked first or second, the chamfer is the shorter line, which is measured.
  const Json reference = sourceWhere(top, horizontalAt(150.0));
  for (const Json& references : {Json{pick(line["source"]), pick(reference)}, Json{pick(reference), pick(line["source"])}}) {
    const Json both = t.ok("drawingDimension.infer", {{"view", t.top}, {"references", references}, {"position", at}, {"type", "chamfer"}});
    REQUIRE(both["text"] == "5 × 45°");
    requirePoint(both["arrows"][0]["tip"], middle[0], middle[1]);
  }
  // A chamfer dimension keeps its type and takes no tolerance; a file saying otherwise is refused.
  requireRefused(t, "drawingDimension.update", {{"id", 1}, {"type", "horizontal"}}, "keeps its type");
  const Json saved = call(t.session, "doc.save", {{"doc", t.doc}});
  Json broken = Json::parse(saved["content"].get<std::string>());
  broken["parts"][0]["content"]["drawing"]["dimensions"][0]["before"] = "2x";
  Session other{"test"};
  REQUIRE(errorOf(call(other, "doc.load", {{"content", broken.dump()}})).find("cannot be read") != std::string::npos);

  // A larger chamfer is measured again; an asymmetric one no longer fits and is retained.
  REQUIRE(errorOf(call(t.session, "feature.update", {{"doc", t.part}, {"id", 3}, {"params", {{"edges", edges}, {"distance", 6.0}}}})).empty());
  laid = t.listed()[0];
  REQUIRE(laid["state"] == "upToDate");
  REQUIRE(laid["text"] == "6 × 45°");
  REQUIRE(errorOf(call(t.session, "feature.update", {{"doc", t.part}, {"id", 3}, {"params", {{"edges", edges}, {"crossSection", "asymmetric"}, {"distance", 2.0}, {"distance2", 4.0}}}})).empty());
  laid = t.listed()[0];
  REQUIRE(laid["state"] == "retained");
  REQUIRE(laid["text"] == "6 × 45°");

  const Json bottom = sourceWhere(top, horizontalAt(150.0));
  requireRefused(t, "drawingDimension.add", {{"view", t.top}, {"references", {pick(bottom)}}, {"position", at}, {"type", "chamfer"}}, "45 degrees to the axes");
  requireRefused(t, "drawingDimension.add", {{"view", t.top}, {"references", {pick(sourceWhere(top, circleOf(5.0)))}}, {"position", at}, {"type", "chamfer"}}, "line of a chamfer");
  requireRefused(t, "drawingDimension.update", {{"id", 1}, {"before", "2x"}}, "no tolerance");
}

namespace {

Json wallHole(double diameter) {
  return {{"points", {{{"type", "point"}, {"at", {80.0, 40.0, 20.0}}}}}, {"diameter", diameter}, {"depthLimit", "throughBody"}, {"direction", "normalToFace"}};
}

// A block 100 x 60 x 20 with its corner at (100, 60) blended R20 about (80, 40) and a hole of 20 through it there, so a wall
// of 10 between them; its top view at 1:2 shows the blend as an arc of 10 about (140, 170) and the hole as a circle of 5.
struct Walled : Holed {
  std::string corner;
  Walled() {
    corner = edgeBetween(session, part, "xmax", "ymax");
    REQUIRE(errorOf(call(session, "feature.update", {{"doc", part}, {"id", 2}, {"params", wallHole(20.0)}})).empty());
    REQUIRE(call(session, "feature.add", {{"doc", part}, {"type", "edgeBlend"}, {"params", {{"edges", {corner}}, {"radius", 20.0}}}})["id"] == 3);
  }
};

const auto quarterOf = [](double radius) {
  return [radius](const Json& c) { return c["type"] == "circle" && near(c["radius"], radius) && c.value("endAngle", 360.0) - c.value("startAngle", 0.0) < 359.0; };
};

}  // namespace

TEST_CASE("an arc length dimension reads the length along an arc, with a concentric dimension arc, extension lines square to the chord and the arc symbol above") {
  Walled t;
  const Json top = t.curves(t.top);
  const Json arc = sourceWhere(top, quarterOf(10.0));
  const double s = std::sqrt(0.5);
  const std::array<double, 2> at{140.0 + 15.0, 170.0 + 15.0};
  REQUIRE(t.ok("drawingDimension.add", {{"view", t.top}, {"references", {pick(arc)}}, {"position", at}, {"type", "arcLength"}})["id"] == 1);
  Json laid = t.listed()[0];
  INFO(laid.dump());
  REQUIRE(laid["type"] == "arcLength");
  // A quarter of R20: 10 pi.
  REQUIRE(near(laid["value"], 10.0 * std::numbers::pi));
  REQUIRE(laid["text"] == "31.42");
  REQUIRE(laid["measuredText"] == "31.42");
  const Json& dimensionArc = laid["dimensionArc"];
  requirePoint(dimensionArc["center"], 140.0, 170.0);
  REQUIRE(near(dimensionArc["radius"], 15.0 * std::numbers::sqrt2));
  REQUIRE(dimensionArc["startAngle"].get<double>() > 0.0);
  REQUIRE(dimensionArc["endAngle"].get<double>() < 90.0);
  // From the ends of the arc, (150, 170) and (140, 180), along the bisector, which is square to the chord.
  REQUIRE(laid["extensionLines"].size() == 2);
  for (const Json& line : laid["extensionLines"]) {
    const double dx = line["end"][0].get<double>() - line["start"][0].get<double>();
    const double dy = line["end"][1].get<double>() - line["start"][1].get<double>();
    REQUIRE(std::abs(dx - dy) < 1e-6);
    REQUIRE(dx > 0.0);
  }
  requirePoint(laid["extensionLines"][0]["start"], 150.0 + s, 170.0 + s);
  requirePoint(laid["extensionLines"][1]["start"], 140.0 + s, 180.0 + s);
  REQUIRE(laid["arrows"].size() == 2);
  // The text across the bisector, at the dimension arc, the symbol above it as wide as it.
  REQUIRE(near(laid["textAngle"], -45.0));
  const Json& symbol = laid["symbolArc"];
  const double above = (symbol["center"][0].get<double>() - laid["textPosition"][0].get<double>()) * s +
                       (symbol["center"][1].get<double>() - laid["textPosition"][1].get<double>()) * s;
  REQUIRE(above + symbol["radius"].get<double>() > 3.5);
  REQUIRE(symbol["endAngle"].get<double>() - symbol["startAngle"].get<double>() > 0.0);

  // A tolerance, but no fit; its type kept; a larger blend measured again, a suppressed one retained.
  t.ok("drawingDimension.update", {{"id", 1}, {"tolerance", {{"type", "bilateral"}, {"upper", 0.2}, {"lower", -0.1}}}});
  requireRefused(t, "drawingDimension.update", {{"id", 1}, {"tolerance", {{"type", "fit"}, {"fit", "H7"}}}}, "arc length");
  requireRefused(t, "drawingDimension.update", {{"id", 1}, {"type", "radius"}}, "keeps its type");
  requireRefused(t, "drawingDimension.add", {{"view", t.top}, {"references", {pick(sourceWhere(top, circleOf(5.0)))}}, {"position", at}, {"type", "arcLength"}}, "one arc");
  REQUIRE(errorOf(call(t.session, "feature.update", {{"doc", t.part}, {"id", 3}, {"params", {{"edges", {t.corner}}, {"radius", 30.0}}}})).empty());
  laid = t.listed()[0];
  REQUIRE(laid["state"] == "upToDate");
  REQUIRE(near(laid["value"], 15.0 * std::numbers::pi));
  REQUIRE(laid["text"] == "47.12");

  // Saved and opened again, measured alike with its tolerance; a file giving it a point to measure from is refused.
  const Json saved = call(t.session, "doc.save", {{"doc", t.doc}});
  Session other{"test"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  REQUIRE(errorOf(opened).empty());
  REQUIRE(call(other, "drawingDimension.list", {{"doc", opened["doc"]}})["dimensions"] == t.listed());
  Json broken = Json::parse(saved["content"].get<std::string>());
  broken["parts"][0]["content"]["drawing"]["dimensions"][0]["at"] = {1.0, 2.0};
  REQUIRE(errorOf(call(other, "doc.load", {{"content", broken.dump()}})).find("cannot be read") != std::string::npos);

  // The blend suppressed, retained with the value it last showed.
  REQUIRE(errorOf(call(t.session, "feature.suppress", {{"doc", t.part}, {"id", 3}, {"suppressed", true}})).empty());
  laid = t.listed()[0];
  REQUIRE(laid["state"] == "retained");
  REQUIRE(near(laid["value"], 15.0 * std::numbers::pi));
  REQUIRE(laid.contains("symbolArc"));
}

TEST_CASE("a thickness dimension measures along the normal of the first curve to the second: the difference of the radii of concentric arcs") {
  Walled t;
  const Json top = t.curves(t.top);
  const Json arc = sourceWhere(top, quarterOf(10.0));
  const Json hole = sourceWhere(top, circleOf(5.0));
  const double s = std::sqrt(0.5);
  // The arc picked at 45 degrees, the text placed out along the same radius.
  const std::array<double, 2> picked{140.0 + 10.0 * s, 170.0 + 10.0 * s};
  const std::array<double, 2> at{140.0 + 20.0 * s, 170.0 + 20.0 * s};
  const Json asked = {{"view", t.top}, {"references", {pick(arc), pick(hole)}}, {"position", at}, {"type", "thickness"}, {"at", picked}};
  REQUIRE(t.ok("drawingDimension.add", asked)["id"] == 1);
  Json laid = t.listed()[0];
  INFO(laid.dump());
  REQUIRE(laid["type"] == "thickness");
  REQUIRE(near(laid["value"], 10.0));
  REQUIRE(laid["text"] == "10");
  REQUIRE(laid["extensionLines"].empty());
  // Arrows on the arc picked first and on the hole, on the radius picked, outside since 5 mm between them cannot hold
  // them; the dimension line runs out to the text.
  requirePoint(laid["arrows"][0]["tip"], 140.0 + 10.0 * s, 170.0 + 10.0 * s);
  requirePoint(laid["arrows"][1]["tip"], 140.0 + 5.0 * s, 170.0 + 5.0 * s);
  requirePoint(laid["dimensionLine"]["start"], at[0], at[1]);
  // Kept in the view, in model units: where the arc was picked.
  requirePoint(t.drawing()["dimensions"][0]["at"], 80.0 + 20.0 * s, 40.0 + 20.0 * s);

  // Between two parallel lines; picked anywhere along the first.
  const Json left = sourceWhere(top, verticalAt(100.0));
  const Json bottom = sourceWhere(top, horizontalAt(150.0));
  const Json across = t.ok("drawingDimension.infer", {{"view", t.top}, {"references", {pick(left), pick(sourceWhere(top, verticalAt(150.0)))}}, {"position", {125.0, 160.0}},
                                                      {"type", "thickness"}, {"at", {100.0, 155.0}}});
  REQUIRE(near(across["value"], 100.0));
  requirePoint(across["arrows"][0]["tip"], 100.0, 155.0);
  requireRefused(t, "drawingDimension.add", {{"view", t.top}, {"references", {pick(left), pick(bottom)}}, {"position", at}, {"type", "thickness"}, {"at", {100.0, 155.0}}}, "runs along");
  requireRefused(t, "drawingDimension.add", {{"view", t.top}, {"references", {pick(left), pick(hole, "center")}}, {"position", at}, {"type", "thickness"}}, "two curves");
  requireRefused(t, "drawingDimension.add", {{"view", t.top}, {"references", {pick(left)}}, {"position", at}, {"type", "horizontal"}, {"at", {100.0, 155.0}}}, "only a thickness");

  // A smaller hole: a thicker wall; the hole suppressed, retained; a fit tolerance, as on any size.
  REQUIRE(errorOf(call(t.session, "feature.update", {{"doc", t.part}, {"id", 2}, {"params", wallHole(16.0)}})).empty());
  laid = t.listed()[0];
  REQUIRE(laid["state"] == "upToDate");
  REQUIRE(near(laid["value"], 12.0));
  t.ok("drawingDimension.update", {{"id", 1}, {"tolerance", {{"type", "fit"}, {"fit", "h9"}}}});
  REQUIRE(errorOf(call(t.session, "feature.suppress", {{"doc", t.part}, {"id", 2}, {"suppressed", true}})).empty());
  laid = t.listed()[0];
  REQUIRE(laid["state"] == "retained");
  REQUIRE(near(laid["value"], 12.0));
  REQUIRE(errorOf(call(t.session, "feature.suppress", {{"doc", t.part}, {"id", 2}, {"suppressed", false}})).empty());
  REQUIRE(t.listed()[0]["state"] == "upToDate");

  // Saved and opened again; undone to before it was made, redone.
  const Json saved = call(t.session, "doc.save", {{"doc", t.doc}});
  Session other{"test"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  REQUIRE(errorOf(opened).empty());
  REQUIRE(call(other, "drawingDimension.list", {{"doc", opened["doc"]}})["dimensions"] == t.listed());
  Json broken = Json::parse(saved["content"].get<std::string>());
  broken["parts"][0]["content"]["drawing"]["dimensions"][0].erase("at");
  REQUIRE(errorOf(call(other, "doc.load", {{"content", broken.dump()}})).find("cannot be read") != std::string::npos);
  const Json withTolerance = t.drawing();
  REQUIRE(errorOf(call(t.session, "doc.undo", {{"doc", t.doc}})).empty());
  REQUIRE_FALSE(t.drawing()["dimensions"][0].contains("tolerance"));
  REQUIRE(errorOf(call(t.session, "doc.undo", {{"doc", t.doc}})).empty());
  REQUIRE(t.drawing().value("dimensions", Json::array()).empty());
  REQUIRE(errorOf(call(t.session, "doc.redo", {{"doc", t.doc}})).empty());
  REQUIRE(errorOf(call(t.session, "doc.redo", {{"doc", t.doc}})).empty());
  REQUIRE(t.drawing() == withTolerance);

  // Picked off the arc, at 180 degrees where it spans 0 to 90: measured from its nearer end, at 90 degrees.
  const Json off = t.ok("drawingDimension.infer", {{"view", t.top}, {"references", {pick(arc), pick(hole)}}, {"position", {140.0, 190.0}}, {"type", "thickness"}, {"at", {130.0, 170.0}}});
  requirePoint(off["arrows"][0]["tip"], 140.0, 180.0);
  // The hole is 16 by now: 20 less 8.
  REQUIRE(near(off["value"], 12.0));
}

namespace {

// A boss of 40 standing on the origin, 20 high, with a hole through it from (x, y) on its top; its top view at 1:1 with
// its centre at (100, 150) on the sheet.
struct Bossed {
  Session session{"test"};
  std::uint32_t doc = 0;
  std::uint32_t top = 0;

  Bossed(double diameter, double x, double y) {
    const auto part = cylinderPart(session, "boss", 40.0, 20.0);
    const Json hole = call(session, "feature.add", {{"doc", part}, {"type", "hole"},
                                                    {"params", {{"points", {{{"type", "point"}, {"at", {x, y, 20.0}}}}}, {"diameter", diameter}, {"depthLimit", "throughBody"}, {"direction", "normalToFace"}}}});
    INFO(hole.dump());
    REQUIRE(errorOf(hole).empty());
    const Json created = call(session, "drawing.create", {{"part", part}, {"sheet", {{"scale", "1:1"}}}});
    REQUIRE(errorOf(created).empty());
    doc = created["doc"].get<std::uint32_t>();
    top = ok("drawingView.add", {{"sheet", created["sheet"]}, {"orientation", "top"}, {"origin", {100.0, 150.0}}})["id"].get<std::uint32_t>();
  }
  Json ok(const std::string& method, Json params) {
    params["doc"] = doc;
    Json result = call(session, method, params);
    INFO(method << " " << result.dump());
    REQUIRE(errorOf(result).empty());
    return result;
  }
};

}  // namespace

TEST_CASE("a thickness dimension from a hole does not run back across the hole to the nearer side of the boss") {
  // A hole of 4 at (12, 0) in a boss of R20, picked at (10, 0): the normal runs out of the hole to the left, 30 to the boss;
  // the 10 to its right side would cross the hole again.
  Bossed t(4.0, 12.0, 0.0);
  const Json top = t.ok("drawingView.curves", {{"id", t.top}});
  const Json hole = sourceWhere(top, circleOf(2.0));
  const Json boss = sourceWhere(top, circleOf(20.0));
  const Json laid = t.ok("drawingDimension.infer", {{"view", t.top}, {"references", {pick(hole), pick(boss)}}, {"position", {85.0, 160.0}}, {"type", "thickness"}, {"at", {110.0, 150.0}}});
  INFO(laid.dump());
  REQUIRE(near(laid["value"], 30.0));
  requirePoint(laid["arrows"][0]["tip"], 110.0, 150.0);
  requirePoint(laid["arrows"][1]["tip"], 80.0, 150.0);
}

TEST_CASE("an arc length dimension past a half turn has radial extension lines and its dimension arc spans the arc, the text outside it") {
  // A hole of 20 root 2 at (10, 10) cuts a quarter out of a boss of R20: the rest of its rim is an arc of 270 degrees, 30 pi long.
  Bossed t(20.0 * std::numbers::sqrt2, 10.0, 10.0);
  const Json top = t.ok("drawingView.curves", {{"id", t.top}});
  const Json rim = sourceWhere(top, [](const Json& c) { return c["type"] == "circle" && near(c["radius"], 20.0) && c.value("endAngle", 360.0) - c.value("startAngle", 0.0) < 359.0; });
  const double s = std::sqrt(0.5);
  const Json laid = t.ok("drawingDimension.infer", {{"view", t.top}, {"references", {pick(rim)}}, {"position", {100.0 - 30.0 * s, 150.0 - 30.0 * s}}, {"type", "arcLength"}});
  INFO(laid.dump());
  REQUIRE(near(laid["value"], 30.0 * std::numbers::pi));
  REQUIRE(laid["text"] == "94.25");
  REQUIRE(near(laid["dimensionArc"]["radius"], 30.0));
  REQUIRE(std::abs(laid["dimensionArc"]["endAngle"].get<double>() - laid["dimensionArc"]["startAngle"].get<double>() - 270.0) < 1e-6);
  REQUIRE(laid["extensionLines"].size() == 2);
  for (const Json& line : laid["extensionLines"]) {
    const double sx = line["start"][0].get<double>() - 100.0;
    const double sy = line["start"][1].get<double>() - 150.0;
    const double ex = line["end"][0].get<double>() - 100.0;
    const double ey = line["end"][1].get<double>() - 150.0;
    REQUIRE(std::abs(sx * ey - sy * ex) < 1e-6);
    REQUIRE(std::abs(std::hypot(sx, sy) - 21.0) < 1e-6);
    REQUIRE(std::abs(std::hypot(ex, ey) - 32.0) < 1e-6);
  }
  // Down and left of the centre the text reads from below: its foot is out past its height and the symbol, so neither
  // touches the dimension arc.
  const double out = -(laid["textPosition"][0].get<double>() - 100.0) * s - (laid["textPosition"][1].get<double>() - 150.0) * s;
  REQUIRE(out > 30.0 + 1.0 + 3.5);
  const double symbol = -(laid["symbolArc"]["center"][0].get<double>() - 100.0) * s - (laid["symbolArc"]["center"][1].get<double>() - 150.0) * s;
  // The top of the symbol, turned towards the centre, is a text gap off the dimension arc.
  const double peak = symbol - laid["symbolArc"]["radius"].get<double>();
  REQUIRE(peak < out);
  REQUIRE(std::abs(peak - 31.0) < 1e-6);
}

TEST_CASE("a set on a detail view measures in model units, is retained whole when all its objects go, and a malformed set in a file is refused") {
  Holed t;
  // The whole block inside the circle, at 1:1 where the top view is at 1:2.
  const auto detail = t.ok("drawingView.add", {{"type", "detail"}, {"parent", t.top}, {"center", {50.0, 30.0}}, {"radius", 60.0}, {"origin", {300.0, 150.0}}, {"scale", 1.0}})["id"].get<std::uint32_t>();
  const Json curves = t.curves(detail);
  Json bottom;
  for (const Json& curve : curves["curves"]["visibleSharp"]) {
    const bool level = curve["type"] == "line" && std::abs(curve["start"][1].get<double>() - curve["end"][1].get<double>()) < 1e-6 &&
                       std::abs(std::abs(curve["end"][0].get<double>() - curve["start"][0].get<double>()) - 100.0) < 1e-6;
    if (level && (bottom.is_null() || curve["start"][1].get<double>() < bottom["start"][1].get<double>())) {
      bottom = curve;
    }
  }
  REQUIRE(bottom.is_object());
  const Json hole = sourceWhere(curves, circleOf(10.0));
  const double y = bottom["start"][1].get<double>();
  REQUIRE(t.ok("drawingDimension.add", {{"view", detail}, {"references", {pick(bottom["source"], "start"), pick(hole, "center"), pick(bottom["source"], "end")}},
                                         {"position", {300.0, y - 15.0}}, {"type", "horizontal"}, {"set", "chain"}})["id"] == 1);
  Json listed = t.listed();
  REQUIRE(listed.size() == 2);
  for (const Json& member : listed) {
    REQUIRE(near(member["value"], 50.0));
    REQUIRE(near(member["dimensionLine"]["start"][1], y - 15.0));
    // At 1:1 a member is 50 long on the sheet too.
    REQUIRE(near(Json(std::abs(member["arrows"][1]["tip"][0].get<double>() - member["arrows"][0]["tip"][0].get<double>())), 50.0));
  }

  // The block suppressed takes every object: both members retained, with what they last measured.
  REQUIRE(errorOf(call(t.session, "feature.suppress", {{"doc", t.part}, {"id", 1}, {"suppressed", true}})).empty());
  listed = t.listed();
  REQUIRE(listed.size() == 2);
  for (const Json& member : listed) {
    REQUIRE(member["state"] == "retained");
    REQUIRE(member["text"] == "50");
  }
  REQUIRE(errorOf(call(t.session, "feature.suppress", {{"doc", t.part}, {"id", 1}, {"suppressed", false}})).empty());

  const Json saved = call(t.session, "doc.save", {{"doc", t.doc}});
  const auto refusedFile = [&](const std::function<void(Json&)>& breakIt, const std::string& expected) {
    Json broken = Json::parse(saved["content"].get<std::string>());
    breakIt(broken["parts"][0]["content"]["drawing"]["dimensions"][0]);
    Session other{"test"};
    const Json opened = call(other, "doc.load", {{"content", broken.dump()}});
    INFO(opened.dump());
    // The loader says only that the drawing cannot be read; each file below is broken one way.
    REQUIRE(errorOf(opened).find("cannot be read") != std::string::npos);
    INFO(expected);
  };
  refusedFile([](Json& d) { d["texts"] = {{"2", "x"}}; }, "no member 2");
  refusedFile([](Json& d) { d["texts"] = {{"01", "x"}}; }, "no member 01");
  refusedFile([](Json& d) {
    d["references"].erase(1);
    d["references"].erase(1);
    d["measured"].erase(1);
    d["measured"].erase(1);
  }, "two objects or more");
  refusedFile([](Json& d) {
    for (int k = 0; k < 63; ++k) {
      d["references"].push_back(d["references"][0]);
      d["measured"].push_back(d["measured"][0]);
    }
  }, "2 to 64");
  refusedFile([](Json& d) { d["references"][2] = d["references"][0]; }, "each point once");
  refusedFile([](Json& d) { d["spacing"] = 9.0; }, "only a baseline set");
  refusedFile([](Json& d) { d["tolerance"] = {{"type", "basic"}}; }, "no text, tolerance");
}

TEST_CASE("a sheet in inches writes the dimensions measured in millimetres in inches, tolerances as written") {
  Holed t;
  const Json top = t.curves(t.top);
  REQUIRE(t.ok("drawingDimension.add", {{"view", t.top}, {"references", {pick(sourceWhere(top, verticalAt(100.0))), pick(sourceWhere(top, verticalAt(150.0)))}},
                                        {"position", {125.0, 190.0}}})["id"] == 1);
  REQUIRE(t.ok("drawingDimension.add", {{"view", t.top}, {"references", {pick(sourceWhere(top, circleOf(5.0)))}}, {"position", {140.0, 175.0}}})["id"] == 2);
  REQUIRE(t.listed()[0]["text"] == "100");
  t.ok("sheet.update", {{"id", t.sheet}, {"units", "in"}});
  Json listed = t.listed();
  CHECK(near(listed[0]["value"], 100.0));
  CHECK(listed[0]["text"] == "3.937");
  CHECK(listed[1]["text"] == "Ø0.787");
  t.ok("drawingDimension.update", {{"id", 1}, {"precision", 2}});
  CHECK(t.listed()[0]["text"] == "3.94");
  t.ok("drawingDimension.update", {{"id", 1}, {"precision", 3}, {"tolerance", {{"type", "limitsTwoLines"}, {"upper", 0.01}, {"lower", -0.01}, {"precision", 3}}}});
  listed = t.listed();
  CHECK(listed[0]["textParts"][0]["text"] == "3.947");
  CHECK(listed[0]["textParts"][1]["text"] == "3.927");
  t.ok("sheet.update", {{"id", t.sheet}, {"units", "mm"}});
  CHECK(t.listed()[1]["text"] == "Ø20");
}

TEST_CASE("a tolerance keeps its size when its sheet changes units") {
  Holed t;
  const Json top = t.curves(t.top);
  REQUIRE(t.ok("drawingDimension.add", {{"view", t.top}, {"references", {pick(sourceWhere(top, verticalAt(100.0))), pick(sourceWhere(top, verticalAt(150.0)))}},
                                        {"position", {125.0, 190.0}}})["id"] == 1);
  t.ok("drawingDimension.update", {{"id", 1}, {"tolerance", {{"type", "equalBilateral"}, {"upper", 0.1}, {"precision", 4}}}});
  REQUIRE(t.listed()[0]["text"] == "100 ±0.1");
  t.ok("sheet.update", {{"id", t.sheet}, {"units", "in"}});
  CHECK(t.listed()[0]["text"] == "3.937 ±0.0039");
  t.ok("sheet.update", {{"id", t.sheet}, {"units", "in"}});
  CHECK(t.listed()[0]["text"] == "3.937 ±0.0039");
  t.ok("sheet.update", {{"id", t.sheet}, {"units", "mm"}});
  CHECK(t.listed()[0]["text"] == "100 ±0.1");
}

TEST_CASE("a cylindrical dimension reads the diameter of a cylinder seen side on between its silhouettes, Ø before it") {
  Session session{"test"};
  const auto part = cylinderPart(session, "pin", 30.0, 40.0);
  const Json created = call(session, "drawing.create", {{"part", part}});
  const auto doc = created["doc"].get<std::uint32_t>();
  const auto view = call(session, "drawingView.add", {{"doc", doc}, {"sheet", created["sheet"]}, {"orientation", "front"}, {"origin", {200.0, 100.0}}})["id"];
  const Json side = call(session, "drawingView.curves", {{"doc", doc}, {"id", view}});
  Json outlines = Json::array();
  for (const Json& curve : side["curves"]["visibleSilhouette"]) {
    outlines.push_back({{"source", curve["source"]}, {"near", curve["start"]}});
  }
  REQUIRE(outlines.size() == 2);
  const Json made = call(session, "drawingDimension.add", {{"doc", doc}, {"view", view}, {"references", outlines}, {"position", {200.0, 150.0}}, {"type", "cylindrical"}});
  REQUIRE(errorOf(made).empty());
  const Json laid = call(session, "drawingDimension.list", {{"doc", doc}})["dimensions"][0];
  INFO(laid.dump());
  REQUIRE(laid["type"] == "cylindrical");
  REQUIRE(near(laid["value"], 30.0));
  REQUIRE(laid["text"] == "Ø30");
  REQUIRE(laid["measuredText"] == "Ø30");
  // Square to the silhouettes: the dimension line is horizontal, as long as the diameter on the sheet.
  const Json& line = laid["dimensionLine"];
  REQUIRE(near(line["start"][1], line["end"][1].get<double>()));
  REQUIRE(laid["extensionLines"].size() == 2);
  // A diameter dimension turned into a horizontal one loses the symbol, and back.
  REQUIRE(errorOf(call(session, "drawingDimension.update", {{"doc", doc}, {"id", made["id"]}, {"type", "horizontal"}})).empty());
  REQUIRE(call(session, "drawingDimension.list", {{"doc", doc}})["dimensions"][0]["text"] == "30");
  REQUIRE(errorOf(call(session, "drawingDimension.update", {{"doc", doc}, {"id", made["id"]}, {"type", "cylindrical"}})).empty());
  REQUIRE(call(session, "drawingDimension.list", {{"doc", doc}})["dimensions"][0]["text"] == "Ø30");
}

TEST_CASE("a dual dimension writes the secondary unit in brackets after, below or above, by dimension or by default of its sheet") {
  Holed t;
  const Json top = t.curves(t.top);
  REQUIRE(t.ok("drawingDimension.add", {{"view", t.top}, {"references", {pick(sourceWhere(top, verticalAt(100.0))), pick(sourceWhere(top, verticalAt(150.0)))}},
                                        {"position", {125.0, 190.0}}, {"dual", "after"}})["id"] == 1);
  REQUIRE(t.ok("drawingDimension.add", {{"view", t.top}, {"references", {pick(sourceWhere(top, circleOf(5.0)))}}, {"position", {140.0, 175.0}}})["id"] == 2);
  const auto secondary = [](const Json& laid) -> Json {
    for (const Json& part : laid["textParts"]) {
      if (part["text"].get<std::string>().starts_with("[")) {
        return part;
      }
    }
    return {};
  };
  Json listed = t.listed();
  REQUIRE(listed[0]["text"] == "100");
  REQUIRE(secondary(listed[0])["text"] == "[3.937]");
  REQUIRE(listed[0]["dual"] == "after");
  // After: on the line of the primary, to its right, the whole centred where the text was.
  REQUIRE(near(secondary(listed[0])["position"][1], listed[0]["textPosition"][1].get<double>()));
  REQUIRE(secondary(listed[0])["position"][0].get<double>() > listed[0]["textPosition"][0].get<double>());
  REQUIRE(secondary(listed[1]).is_null());
  t.ok("sheet.update", {{"id", t.sheet}, {"dual", "below"}});
  REQUIRE(t.drawing()["sheets"][0]["dual"] == "below");
  listed = t.listed();
  REQUIRE(secondary(listed[0])["text"] == "[3.937]");
  REQUIRE(secondary(listed[1])["text"] == "[0.787]");
  REQUIRE(listed[1]["text"] == "Ø20");
  // Across the text, whichever way the text is turned.
  const auto rise = [&](const Json& laid) {
    const double angle = laid["textAngle"].get<double>() * std::numbers::pi / 180.0;
    const Json at = secondary(laid)["position"];
    return -std::sin(angle) * (at[0].get<double>() - laid["textPosition"][0].get<double>()) + std::cos(angle) * (at[1].get<double>() - laid["textPosition"][1].get<double>());
  };
  REQUIRE(rise(listed[1]) < -3.5);
  t.ok("drawingDimension.update", {{"id", 2}, {"dual", "above"}});
  REQUIRE(rise(t.listed()[1]) > 3.5);
  t.ok("drawingDimension.update", {{"id", 2}, {"dual", "none"}});
  REQUIRE(secondary(t.listed()[1]).is_null());
  t.ok("drawingDimension.update", {{"id", 2}, {"dual", nullptr}});
  REQUIRE(secondary(t.listed()[1])["text"] == "[0.787]");
  // A sheet in inches writes millimetres as secondary.
  t.ok("sheet.update", {{"id", t.sheet}, {"units", "in"}});
  listed = t.listed();
  REQUIRE(listed[0]["text"] == "3.937");
  REQUIRE(secondary(listed[0])["text"] == "[100]");
  REQUIRE(secondary(listed[1])["text"] == "[20]");
  t.ok("sheet.update", {{"id", t.sheet}, {"dual", "none"}});
  REQUIRE_FALSE(t.drawing()["sheets"][0].contains("dual"));
  REQUIRE(secondary(t.listed()[1]).is_null());
  REQUIRE(errorOf(t.run("drawingDimension.update", {{"id", 1}, {"dual", "left"}})) == "the dual dimension of a dimension is none, after, below or above");
}
