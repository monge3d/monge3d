// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "wireframe_support.hpp"

#include <tuple>

using namespace support;

namespace {

double area(const Document& document, const std::string& body) { return bodyOf(document, body).stats().area; }

std::string kindOf(const Document& document, const std::string& body) {
  const Json state = document.state();
  for (const auto& entry : state["bodies"]) {
    if (entry["name"] == body) {
      return entry["kind"].get<std::string>();
    }
  }
  return "no such body";
}

// The name of the edge of a body whose middle is at a point.
std::string edgeAt(const Document& document, const std::string& body, const Triple& middle) {
  const kernel::Solid& solid = bodyOf(document, body);
  const auto names = solid.edgeNames();
  std::string seen;
  for (std::uint32_t id = 1; id <= names.size(); ++id) {
    const auto geometry = solid.edgeGeometry(id);
    const auto at = solid.edgePointAt(id, geometry.length / 2.0).point;
    seen += std::to_string(at[0]) + " " + std::to_string(at[1]) + " " + std::to_string(at[2]) + "\n";
    if (std::hypot(at[0] - middle[0], at[1] - middle[1], at[2] - middle[2]) < 1e-6) {
      return names[id - 1];
    }
  }
  FAIL("no edge has its middle there; the middles are:\n" + seen);
  return "";
}

const model::Body& namedBody(const Document& document, const std::string& name) {
  const auto& bodies = document.bodies();
  const auto found = std::find_if(bodies.begin(), bodies.end(), [&](const model::Body& body) { return body.name == name; });
  REQUIRE(found != bodies.end());
  return *found;
}

void checkPlate(const Document& document, const std::string& body, double expectedArea, int faces, int edges) {
  CAPTURE(body, expectedArea);
  const auto stats = bodyOf(document, body).stats();
  CHECK(stats.valid);
  CHECK_THAT(stats.area, WithinRel(expectedArea, 1e-9));
  CHECK(stats.faces == faces);
  CHECK(stats.edges == edges);
}

void checkHistory(Document& document) {
  const Json with = document.state()["features"];
  const Json bodies = document.state()["bodies"];
  document.undo();
  CHECK(document.state()["features"].size() == with.size() - 1);
  document.redo();
  CHECK(document.state()["features"] == with);
  CHECK(document.state()["bodies"] == bodies);
  checkSound(document);
}

// A sheet bounded by a rectangle of curves, 30 by 20 on the XY plane: body "2".
Document plate() {
  Document document;
  document.add("rectangle", {{"point", at(0.0, 0.0, 0.0)}, {"point2", at(30.0, 20.0, 0.0)}});
  document.add("boundedPlane", {{"section", curveRef(1)}});
  return document;
}

// The side of a cylinder of radius 5 and height 10 about Z, without ends: body "2".
Document cylinder() {
  Document document;
  document.add("sketch", circle(datum("XY"), 0.0, 0.0, 5.0));
  document.add("extrude", {{"sketch", 1}, {"end", 10.0}, {"bodyType", "sheet"}});
  return document;
}

// Half of that side, from +X round to -X: body "2".
Document halfCylinder() {
  Document document;
  Json wall = emptySketch(datum("XZ"));
  wall["entities"] = {point(1, 5.0, 0.0), point(2, 5.0, 10.0), line(11, 1, 2)};
  document.add("sketch", wall);
  document.add("revolve", {{"sketch", 1}, {"axis", axisDatum("Z")}, {"end", 180.0}});
  return document;
}

// A freeform sheet through three straight sections along X, 10 long, that rise
// and fall across Y: the same section all along X. Body "4".
Document wave() {
  Document document;
  document.add("line", {{"points", {at(0.0, 0.0, 0.0), at(10.0, 0.0, 0.0)}}});
  document.add("line", {{"points", {at(0.0, 5.0, 3.0), at(10.0, 5.0, 3.0)}}});
  document.add("line", {{"points", {at(0.0, 10.0, 0.0), at(10.0, 10.0, 0.0)}}});
  document.add("throughCurves", {{"sections", {curveRef(1), curveRef(2), curveRef(3)}}, {"bodyType", "sheet"}});
  return document;
}

}  // namespace

TEST_CASE("a sheet is trimmed by curves, planes and faces, keeping or discarding the region a point designates") {
  Document document = plate();
  // A line across the sheet, in its plane: projected along the normals of the sheet.
  document.add("line", {{"points", {at(10.0, -5.0, 0.0), at(10.0, 25.0, 0.0)}}});
  const auto trim = document.add("trimSheet", {{"body", "2"}, {"boundary", {curveRef(3)}}, {"point", at(25.0, 10.0, 0.0)}});
  REQUIRE(document.bodies().size() == 1);
  CHECK(kindOf(document, "2") == "sheet");
  auto stats = bodyOf(document, "2").stats();
  CHECK(stats.valid);
  CHECK_THAT(stats.area, WithinRel(400.0, 1e-9));
  CHECK(stats.faces == 1);
  CHECK(stats.edges == 4);
  CHECK(hasFace(bodyOf(document, "2"), "boundedPlane:2:face"));
  CHECK(infoOf(document, trim)["body"] == "2");
  CHECK(dependsOn(document, trim) == std::vector<std::uint32_t>{2, 3});
  checkHistory(document);
  // The same region discarded, then the other side kept.
  document.update(trim, {{"body", "2"}, {"boundary", {curveRef(3)}}, {"point", at(25.0, 10.0, 0.0)}, {"region", "discard"}});
  checkPlate(document, "2", 200.0, 1, 4);
  document.update(trim, {{"body", "2"}, {"boundary", {curveRef(3)}}, {"point", at(5.0, 10.0, 0.0)}});
  checkPlate(document, "2", 200.0, 1, 4);
  // A line above the sheet, projected down along a vector, through both of its sides or ahead of it only.
  document.update(trim, {{"body", "2"}, {"boundary", {curveRef(3)}}, {"projection", "vector"}, {"direction", at(0.0, 0.0, 1.0)}, {"point", at(25.0, 10.0, 0.0)}});
  document.update(3, {{"points", {at(10.0, -5.0, 5.0), at(10.0, 25.0, 5.0)}}});
  CHECK_THAT(area(document, "2"), WithinRel(400.0, 1e-9));
  CHECK(contains(refusal([&] { document.update(trim, {{"body", "2"}, {"boundary", {curveRef(3)}}, {"projection", "vector"}, {"direction", at(0.0, 0.0, 1.0)}, {"bothSides", false}, {"point", at(25.0, 10.0, 0.0)}}); }),
                 "do not cross the sheet"));
  document.update(trim, {{"body", "2"}, {"boundary", {curveRef(3)}}, {"projection", "vector"}, {"direction", at(0.0, 0.0, -1.0)}, {"bothSides", false}, {"point", at(25.0, 10.0, 0.0)}});
  CHECK_THAT(area(document, "2"), WithinRel(400.0, 1e-9));
  checkSound(document);
  // A point on the boundary designates no region.
  CHECK(contains(refusal([&] { document.update(trim, {{"body", "2"}, {"boundary", {curveRef(3)}}, {"projection", "vector"}, {"direction", at(0.0, 0.0, 1.0)}, {"point", at(10.0, 0.0, 0.0)}}); }),
                 "at the same distance from two regions"));

  // Two lines that cross: one quarter discarded leaves one L-shaped face, not three.
  Document cross = plate();
  cross.add("line", {{"points", {at(10.0, -5.0, 0.0), at(10.0, 25.0, 0.0)}}});
  cross.add("line", {{"points", {at(-5.0, 10.0, 0.0), at(35.0, 10.0, 0.0)}}});
  const auto quarter = cross.add("trimSheet", {{"boundary", {curveRef(3), curveRef(4)}}, {"point", at(5.0, 5.0, 0.0)}, {"region", "discard"}});
  REQUIRE(cross.bodies().size() == 1);
  checkPlate(cross, "2", 500.0, 1, 6);
  CHECK(hasFace(bodyOf(cross, "2"), "boundedPlane:2:face"));
  // Kept, the quarter is a face of four edges; a line that ends inside the region kept leaves no edge in it.
  cross.update(quarter, {{"boundary", {curveRef(3), curveRef(4)}}, {"point", at(5.0, 5.0, 0.0)}});
  checkPlate(cross, "2", 100.0, 1, 4);
  cross.update(4, {{"points", {at(-5.0, 10.0, 0.0), at(20.0, 10.0, 0.0)}}});
  cross.update(quarter, {{"boundary", {curveRef(3), curveRef(4)}}, {"point", at(25.0, 5.0, 0.0)}});
  checkPlate(cross, "2", 400.0, 1, 4);
  checkSound(cross);

  // Two datum planes across the sheet: the middle strip discarded leaves two sheets.
  Document strips = plate();
  strips.add("datumPlane", {{"type", "atDistance"}, {"plane", datum("YZ")}, {"distance", 10.0}});
  strips.add("datumPlane", {{"type", "atDistance"}, {"plane", datum("YZ")}, {"distance", 20.0}});
  const auto cut = strips.add("trimSheet", {{"boundary", {featureRef(3), featureRef(4)}}, {"point", at(15.0, 10.0, 0.0)}, {"region", "discard"}});
  REQUIRE(strips.bodies().size() == 2);
  CHECK(infoOf(strips, cut)["bodies"] == Json::array({"5"}));
  checkPlate(strips, "2", 200.0, 1, 4);
  checkPlate(strips, "5", 200.0, 1, 4);
  // The point is as near to both: the strip with the lower centre in x keeps the body.
  CHECK_THAT(bodyOf(strips, "2").box()[1][0], WithinAbs(10.0, 1e-6));
  CHECK_THAT(bodyOf(strips, "5").box()[0][0], WithinAbs(20.0, 1e-6));
  checkHistory(strips);
  strips.update(cut, {{"boundary", {featureRef(3), featureRef(4)}}, {"point", at(15.0, 10.0, 0.0)}});
  REQUIRE(strips.bodies().size() == 1);
  CHECK_THAT(area(strips, "2"), WithinRel(200.0, 1e-9));

  // The side of a cylinder cut by a plane, and by the face of a block.
  Document round = cylinder();
  round.add("datumPlane", {{"plane", datum("XY")}, {"distance", 4.0}});
  const auto top = round.add("trimSheet", {{"body", "2"}, {"boundary", {featureRef(3)}}, {"point", at(5.0, 0.0, 8.0)}});
  stats = bodyOf(round, "2").stats();
  CHECK(stats.valid);
  CHECK_THAT(stats.area, WithinRel(2.0 * pi * 5.0 * 6.0, 1e-6));
  CHECK(stats.faces == 1);
  checkHistory(round);
  round.add("sketch", rectangle(datum("XY"), -10.0, -10.0, 10.0, 10.0));
  round.add("extrude", {{"sketch", top + 1}, {"start", 6.0}, {"end", 12.0}});
  round.add("trimSheet", {{"body", "2"}, {"boundary", {faceRef("extrude:" + std::to_string(top + 2) + ":start")}}, {"point", at(0.0, 5.0, 8.0)}, {"region", "discard"}});
  CHECK_THAT(area(round, "2"), WithinRel(2.0 * pi * 5.0 * 2.0, 1e-6));
  CHECK(bodyOf(round, "2").stats().valid);
  checkSound(round);

  // A freeform sheet cut in half across its sections.
  Document freeform = wave();
  const double whole = area(freeform, "4");
  freeform.add("datumPlane", {{"type", "atDistance"}, {"plane", datum("YZ")}, {"distance", 4.0}});
  freeform.add("trimSheet", {{"boundary", {featureRef(5)}}, {"point", at(8.0, 5.0, 3.0)}});
  CHECK_THAT(area(freeform, "4"), WithinRel(whole * 0.6, 1e-6));
  CHECK(bodyOf(freeform, "4").stats().valid);
  CHECK(bodyOf(freeform, "4").stats().faces == 1);
  checkSound(freeform);

  Document solid = block();
  solid.add("datumPlane", {{"plane", datum("XY")}, {"distance", 4.0}});
  CHECK(contains(refusal([&] { solid.add("trimSheet", {{"body", "2"}, {"boundary", {featureRef(3)}}, {"point", at(1.0, 1.0, 1.0)}}); }), "is a solid, not a sheet"));
  Document apart = plate();
  apart.add("datumPlane", {{"type", "atDistance"}, {"plane", datum("YZ")}, {"distance", 50.0}});
  CHECK(contains(refusal([&] { apart.add("trimSheet", {{"boundary", {featureRef(3)}}, {"point", at(1.0, 1.0, 0.0)}}); }), "do not cross the sheet"));
  CHECK(contains(refusal([&] { apart.add("trimSheet", {{"boundary", Json::array()}, {"point", at(1.0, 1.0, 0.0)}}); }), "select the boundary objects"));
}

TEST_CASE("a sheet is extended past its open edges, on its surface or along its tangent") {
  Document document = plate();
  const auto grow = document.add("extendSheet", {{"edges", {edgeAt(document, "2", {15.0, 0.0, 0.0})}}, {"distance", 5.0}});
  auto stats = bodyOf(document, "2").stats();
  CHECK(stats.valid);
  CHECK_THAT(stats.area, WithinRel(750.0, 1e-9));
  CHECK(stats.faces == 1);
  CHECK(stats.edges == 4);
  CHECK(hasFace(bodyOf(document, "2"), "boundedPlane:2:face"));
  CHECK(infoOf(document, grow)["body"] == "2");
  checkHistory(document);
  // Two edges that meet: the corner between them is filled.
  const Document fresh = plate();
  document.update(grow, {{"edges", {edgeAt(fresh, "2", {15.0, 0.0, 0.0}), edgeAt(fresh, "2", {30.0, 10.0, 0.0})}}, {"distance", 5.0}});
  CHECK(errorOf(document, grow).empty());
  CHECK_THAT(area(document, "2"), WithinRel(875.0, 1e-9));
  CHECK(bodyOf(document, "2").stats().edges == 4);

  // A plate rounded at one end: its straight edges are extended, those next to the round end are not.
  Document rounded;
  rounded.add("line", {{"points", {at(0.0, 0.0, 0.0), at(30.0, 0.0, 0.0)}}});
  rounded.add("line", {{"points", {at(30.0, 0.0, 0.0), at(30.0, 20.0, 0.0)}}});
  rounded.add("line", {{"points", {at(30.0, 20.0, 0.0), at(0.0, 20.0, 0.0)}}});
  rounded.add("arc", {{"startPoint", at(0.0, 20.0, 0.0)}, {"midPoint", at(-10.0, 10.0, 0.0)}, {"endPoint", at(0.0, 0.0, 0.0)}});
  rounded.add("boundedPlane", {{"section", {curveRef(1), curveRef(2), curveRef(3), curveRef(4)}}});
  const double roundedArea = 600.0 + pi * 50.0;
  CHECK_THAT(area(rounded, "5"), WithinRel(roundedArea, 1e-9));
  const std::string bottom = edgeAt(rounded, "5", {15.0, 0.0, 0.0});
  const auto longer = rounded.add("extendSheet", {{"edges", {edgeAt(rounded, "5", {30.0, 10.0, 0.0})}}, {"distance", 5.0}});
  checkPlate(rounded, "5", roundedArea + 100.0, 1, 4);
  CHECK(contains(refusal([&] { rounded.update(longer, {{"edges", {bottom}}, {"distance", 5.0}}); }), "next to an extended edge of a planar face must be straight"));
  checkSound(rounded);

  // The offset of the bottom of a block faces down; extended, it still does: thickened, it grows downwards.
  Document under = block();
  under.add("offsetSurface", {{"faces", {"extrude:2:start"}}, {"distance", 2.0}});
  under.add("extendSheet", {{"edges", {edgeAt(under, "3", {width / 2.0, 0.0, -2.0})}}, {"distance", 5.0}});
  checkPlate(under, "3", width * (depth + 5.0), 1, 4);
  under.add("thicken", {{"body", "3"}, {"offset1", 1.0}});
  REQUIRE(under.bodies().size() == 3);
  const auto thick = bodyOf(under, under.bodies().back().name).box();
  CHECK_THAT(thick[0][2], WithinAbs(-3.0, 1e-6));
  CHECK_THAT(thick[1][2], WithinAbs(-2.0, 1e-6));

  // The side of a cylinder grows along its axis past its top circle, on the cylinder or along its tangent.
  Document round = cylinder();
  const std::string rim = edgeAt(round, "2", {-5.0, 0.0, 10.0});
  const auto up = round.add("extendSheet", {{"edges", {rim}}, {"distance", 5.0}});
  stats = bodyOf(round, "2").stats();
  CHECK(stats.valid);
  CHECK_THAT(stats.area, WithinRel(2.0 * pi * 5.0 * 15.0, 1e-6));
  CHECK(stats.faces == 1);
  checkHistory(round);
  round.update(up, {{"edges", {rim}}, {"distance", 5.0}, {"shape", "tangent"}});
  CHECK(errorOf(round, up).empty());
  CHECK_THAT(area(round, "2"), WithinRel(2.0 * pi * 5.0 * 15.0, 1e-4));
  CHECK(bodyOf(round, "2").stats().faces == 1);

  // Half a cylinder goes on round its axis past a straight edge: a quarter turn more.
  Document half = halfCylinder();
  const std::string end = edgeAt(half, "2", {-5.0, 0.0, 5.0});
  const auto around = half.add("extendSheet", {{"edges", {end}}, {"distance", pi * 5.0 / 2.0}});
  CHECK_THAT(area(half, "2"), WithinRel(2.0 * pi * 5.0 * 10.0 * 0.75, 1e-6));
  CHECK(bodyOf(half, "2").stats().valid);
  checkSound(half);
  // Along its tangent it goes on flat instead: the same area, outside the cylinder.
  half.update(around, {{"edges", {end}}, {"distance", 4.0}, {"shape", "tangent"}});
  CHECK(errorOf(half, around).empty());
  CHECK(bodyOf(half, "2").stats().faces == 1);
  // The continuation of a curved side along its tangent is a freeform approximation: within half a percent.
  CHECK_THAT(area(half, "2") - pi * 5.0 * 10.0, WithinRel(40.0, 5e-3));
  const auto box = bodyOf(half, "2").box();
  CHECK_THAT(box[1][1] - box[0][1], WithinAbs(9.0, 1e-3));
  // A whole turn and more would close it over itself.
  CHECK(contains(refusal([&] { half.update(around, {{"edges", {end}}, {"distance", 20.0}}); }), "wrap the face over itself"));

  // A freeform sheet continued past the end of its sections.
  Document freeform = wave();
  const double whole = area(freeform, "4");
  const std::string side = edgeAt(freeform, "4", {10.0, 5.0, 3.0});
  freeform.add("extendSheet", {{"edges", {side}}, {"distance", 3.0}, {"shape", "tangent"}});
  CHECK_THAT(area(freeform, "4"), WithinRel(whole * 1.3, 1e-4));
  CHECK(bodyOf(freeform, "4").stats().valid);
  CHECK(bodyOf(freeform, "4").stats().faces == 1);
  checkSound(freeform);

  // A sheet extruded from a spline, on its own surface past the end of the spline: continued as a freeform copy.
  Document swept;
  swept.add("spline", {{"points", {at(0.0, 0.0, 0.0), at(10.0, 5.0, 0.0), at(20.0, 0.0, 0.0)}}});
  swept.add("extrude", {{"section", curveRef(1)}, {"end", 10.0}, {"bodyType", "sheet"}});
  const double flat = area(swept, "2");
  swept.add("extendSheet", {{"edges", {edgeAt(swept, "2", {20.0, 0.0, 5.0})}}, {"distance", 3.0}});
  CHECK(bodyOf(swept, "2").stats().valid);
  CHECK(bodyOf(swept, "2").stats().faces == 1);
  CHECK_THAT(area(swept, "2"), WithinRel(flat + 30.0, 1e-2));
  checkSound(swept);

  // Two faces sewn at a right angle: one extended past an edge still meets the other along what they shared.
  Document corner2 = plate();
  corner2.add("rectangle", {{"point", at(0.0, 0.0, 0.0)}, {"point2", at(30.0, 0.0, 10.0)}, {"plane", datum("XZ")}});
  corner2.add("boundedPlane", {{"section", curveRef(3)}});
  corner2.add("sew", {{"target", "2"}, {"tools", {"4"}}});
  corner2.add("extendSheet", {{"edges", {edgeAt(corner2, "2", {30.0, 10.0, 0.0})}}, {"distance", 5.0}});
  stats = bodyOf(corner2, "2").stats();
  CHECK(stats.valid);
  CHECK(stats.faces == 2);
  CHECK_THAT(stats.area, WithinRel(900.0 + 100.0, 1e-9));
  CHECK(corner2.bodies().size() == 1);
  // An edge shared by the two faces is inside the sheet.
  CHECK(contains(refusal([&] { corner2.update(6, {{"edges", {edgeAt(corner2, "2", {15.0, 0.0, 0.0})}}, {"distance", 5.0}}); }), "inside the sheet"));

  CHECK(contains(refusal([&] { round.update(up, {{"edges", {rim}}, {"distance", 0.0}}); }), "strictly positive"));
  Document solid = block();
  CHECK(contains(refusal([&] { solid.add("extendSheet", {{"edges", {frontTopEdge}}, {"distance", 1.0}}); }), "the body is a solid"));
  Document bent;
  Json corner = emptySketch(datum("XY"));
  corner["entities"] = {point(1, 0.0, 0.0), point(2, 10.0, 0.0), point(3, 10.0, 10.0), line(11, 1, 2), line(12, 2, 3)};
  bent.add("sketch", corner);
  bent.add("extrude", {{"sketch", 1}, {"end", 5.0}});
  CHECK(contains(refusal([&] { bent.add("extendSheet", {{"edges", {edgeAt(bent, "2", {10.0, 0.0, 2.5})}}, {"distance", 1.0}}); }), "inside the sheet"));
}

TEST_CASE("the boundaries next to an extended edge go on along their lines, their tangent, or square to it") {
  // A trapezoid 30 long at the bottom, 20 at the top and 20 high: its slanted sides lean in.
  Document trapezoid;
  trapezoid.add("line", {{"points", {at(0.0, 0.0, 0.0), at(30.0, 0.0, 0.0)}}});
  trapezoid.add("line", {{"points", {at(30.0, 0.0, 0.0), at(25.0, 20.0, 0.0)}}});
  trapezoid.add("line", {{"points", {at(25.0, 20.0, 0.0), at(5.0, 20.0, 0.0)}}});
  trapezoid.add("line", {{"points", {at(5.0, 20.0, 0.0), at(0.0, 0.0, 0.0)}}});
  trapezoid.add("boundedPlane", {{"section", {curveRef(1), curveRef(2), curveRef(3), curveRef(4)}}});
  checkPlate(trapezoid, "5", 500.0, 1, 4);
  const Json bottom = {edgeAt(trapezoid, "5", {15.0, 0.0, 0.0})};
  const auto grow = trapezoid.add("extendSheet", {{"edges", bottom}, {"distance", 5.0}});
  // Along their lines, the sides reach 1.25 further out on each end: 5 x (30 + 32.5) / 2 more.
  checkPlate(trapezoid, "5", 656.25, 1, 4);
  auto box = bodyOf(trapezoid, "5").box();
  CHECK_THAT(box[0][1], WithinAbs(-5.0, 1e-9));
  CHECK_THAT(box[0][0], WithinAbs(-1.25, 1e-9));
  trapezoid.update(grow, {{"edges", bottom}, {"distance", 5.0}, {"edgeShape", "tangent"}});
  checkPlate(trapezoid, "5", 656.25, 1, 4);
  // Square to the edge: a strip 30 by 5, the slanted sides kept and two straight edges added.
  trapezoid.update(grow, {{"edges", bottom}, {"distance", 5.0}, {"edgeShape", "orthogonal"}});
  checkPlate(trapezoid, "5", 650.0, 1, 6);
  box = bodyOf(trapezoid, "5").box();
  CHECK_THAT(box[0][1], WithinAbs(-5.0, 1e-9));
  CHECK_THAT(box[0][0], WithinAbs(0.0, 1e-9));
  CHECK_THAT(box[1][0], WithinAbs(30.0, 1e-9));
  checkSound(trapezoid);
  CHECK(contains(refusal([&] { trapezoid.update(grow, {{"edges", bottom}, {"distance", 5.0}, {"edgeShape", "wavy"}}); }), "unknown edge extension shape"));

  // A plate closed on the left by an arc of radius 12.5 through (-5, 10), which leaves (0, 0) heading in
  // along (0.8, -0.6): its tangent reaches 5 below the edge at x = 20 / 3.
  Document arced;
  arced.add("line", {{"points", {at(0.0, 0.0, 0.0), at(30.0, 0.0, 0.0)}}});
  arced.add("line", {{"points", {at(30.0, 0.0, 0.0), at(30.0, 20.0, 0.0)}}});
  arced.add("line", {{"points", {at(30.0, 20.0, 0.0), at(0.0, 20.0, 0.0)}}});
  arced.add("arc", {{"startPoint", at(0.0, 20.0, 0.0)}, {"midPoint", at(-5.0, 10.0, 0.0)}, {"endPoint", at(0.0, 0.0, 0.0)}});
  arced.add("boundedPlane", {{"section", {curveRef(1), curveRef(2), curveRef(3), curveRef(4)}}});
  const double angle = 2.0 * std::asin(0.8);
  const double arcedArea = 600.0 + 12.5 * 12.5 * (angle - std::sin(angle)) / 2.0;
  checkPlate(arced, "5", arcedArea, 1, 4);
  const Json under = {edgeAt(arced, "5", {15.0, 0.0, 0.0})};
  CHECK(contains(refusal([&] { arced.add("extendSheet", {{"edges", under}, {"distance", 5.0}}); }), "must be straight"));
  const auto along = arced.add("extendSheet", {{"edges", under}, {"distance", 5.0}, {"edgeShape", "tangent"}});
  checkPlate(arced, "5", arcedArea + 5.0 * (30.0 + 30.0 - 20.0 / 3.0) / 2.0, 1, 5);
  CHECK_THAT(bodyOf(arced, "5").box()[0][0], WithinAbs(-5.0, 1e-6));
  arced.update(along, {{"edges", under}, {"distance", 5.0}, {"edgeShape", "orthogonal"}});
  checkPlate(arced, "5", arcedArea + 150.0, 1, 5);
  checkSound(arced);

  // A half disc on the left, tangent to the edge at its end: its tangent never reaches the extension.
  Document rounded;
  rounded.add("line", {{"points", {at(0.0, 0.0, 0.0), at(30.0, 0.0, 0.0)}}});
  rounded.add("line", {{"points", {at(30.0, 0.0, 0.0), at(30.0, 20.0, 0.0)}}});
  rounded.add("line", {{"points", {at(30.0, 20.0, 0.0), at(0.0, 20.0, 0.0)}}});
  rounded.add("arc", {{"startPoint", at(0.0, 20.0, 0.0)}, {"midPoint", at(-10.0, 10.0, 0.0)}, {"endPoint", at(0.0, 0.0, 0.0)}});
  rounded.add("boundedPlane", {{"section", {curveRef(1), curveRef(2), curveRef(3), curveRef(4)}}});
  const Json flat = {edgeAt(rounded, "5", {15.0, 0.0, 0.0})};
  CHECK(contains(refusal([&] { rounded.add("extendSheet", {{"edges", flat}, {"distance", 5.0}, {"edgeShape", "tangent"}}); }), "extend it orthogonally"));
  rounded.add("extendSheet", {{"edges", flat}, {"distance", 5.0}, {"edgeShape", "orthogonal"}});
  checkPlate(rounded, "5", 600.0 + pi * 50.0 + 150.0, 1, 5);

  // On a cylinder the lines of parameters are square to the rim: orthogonal is what the surface gives.
  Document round = cylinder();
  const std::string rim = edgeAt(round, "2", {-5.0, 0.0, 10.0});
  round.add("extendSheet", {{"edges", {rim}}, {"distance", 5.0}, {"edgeShape", "orthogonal"}});
  auto stats = bodyOf(round, "2").stats();
  CHECK(stats.valid);
  CHECK(stats.faces == 1);
  CHECK_THAT(stats.area, WithinRel(2.0 * pi * 5.0 * 15.0, 1e-6));

  // A twisted ruled sheet: the rulings leave the bottom edge at a slant, so it is not extended square to it.
  Document twisted;
  twisted.add("line", {{"points", {at(0.0, 0.0, 0.0), at(10.0, 0.0, 0.0)}}});
  twisted.add("line", {{"points", {at(5.0, 0.0, 10.0), at(15.0, 5.0, 10.0)}}});
  twisted.add("ruled", {{"sections", {curveRef(1), curveRef(2)}}, {"bodyType", "sheet"}});
  const std::string base = edgeAt(twisted, "3", {5.0, 0.0, 0.0});
  CHECK(contains(refusal([&] { twisted.add("extendSheet", {{"edges", {base}}, {"distance", 2.0}, {"edgeShape", "orthogonal"}}); }), "not square to it"));
}

TEST_CASE("the normal of a face is the side a positive offset goes to") {
  Document document = plate();
  const Json flat = document.evaluate("normal", {{"normal", {{"type", "face"}, {"name", "boundedPlane:2:face"}}}});
  checkPoint(flat["normal"].get<Triple>(), {0.0, 0.0, 1.0});
  checkPoint(flat["point"].get<Triple>(), {15.0, 10.0, 0.0});
  document.add("offsetSurface", {{"faces", {"boundedPlane:2:face"}}, {"distance", 3.0}});
  checkPoint(faceCentre(bodyOf(document, "3"), "offsetSurface:3:boundedPlane:2:face"), {15.0, 10.0, 3.0});

  Document round = cylinder();
  const std::string side = bodyOf(round, "2").faceNames().front();
  const Json radial = round.evaluate("normal", {{"normal", {{"type", "face"}, {"name", side}}}, {"at", {9.0, 0.0, 4.0}}});
  checkPoint(radial["point"].get<Triple>(), {5.0, 0.0, 4.0});
  const double sense = radial["normal"][0].get<double>();
  CHECK_THAT(std::abs(sense), WithinAbs(1.0, 1e-9));
  round.add("offsetSurface", {{"faces", {side}}, {"distance", 2.0}});
  CHECK_THAT(area(round, "3"), WithinRel(2.0 * pi * (5.0 + 2.0 * sense) * 10.0, 1e-6));

  // A point alone: the nearest face of any body.
  Document solid = block();
  const Json top = solid.evaluate("normal", {{"at", {width / 2.0, depth / 2.0, height + 4.0}}});
  checkPoint(top["normal"].get<Triple>(), {0.0, 0.0, 1.0});
  checkPoint(top["point"].get<Triple>(), {width / 2.0, depth / 2.0, height});
  CHECK(contains(refusal([&] { (void)solid.evaluate("normal", Json::object()); }), "a face or a point"));
}

TEST_CASE("faces are offset into new sheets along their normals") {
  Document document = plate();
  const auto offset = document.add("offsetSurface", {{"faces", {"boundedPlane:2:face"}}, {"distance", 3.0}});
  REQUIRE(document.bodies().size() == 2);
  CHECK(infoOf(document, offset)["bodies"] == Json::array({"3"}));
  CHECK(kindOf(document, "3") == "sheet");
  auto stats = bodyOf(document, "3").stats();
  CHECK(stats.valid);
  CHECK_THAT(stats.area, WithinRel(600.0, 1e-9));
  CHECK(stats.faces == 1);
  CHECK(stats.edges == 4);
  checkPoint(faceCentre(bodyOf(document, "3"), "offsetSurface:3:boundedPlane:2:face"), {15.0, 10.0, 3.0});
  CHECK(dependsOn(document, offset) == std::vector<std::uint32_t>{2});
  checkHistory(document);
  document.update(offset, {{"faces", {"boundedPlane:2:face"}}, {"distance", -2.0}});
  checkPoint(faceCentre(bodyOf(document, "3"), "offsetSurface:3:boundedPlane:2:face"), {15.0, 10.0, -2.0});
  CHECK(contains(refusal([&] { document.update(offset, {{"faces", {"boundedPlane:2:face"}}, {"distance", 0.0}}); }), "distance is null"));

  // The side of a cylinder: out to a larger radius; inwards up to its axis and no further.
  Document round = cylinder();
  const std::string side = bodyOf(round, "2").faceNames().front();
  const auto ring = round.add("offsetSurface", {{"faces", {side}}, {"distance", 2.0}});
  const double outward = area(round, "3");
  CHECK(bodyOf(round, "3").stats().valid);
  CHECK((std::abs(outward - 2.0 * pi * 7.0 * 10.0) < 1e-6 || std::abs(outward - 2.0 * pi * 3.0 * 10.0) < 1e-6));
  const double inward = outward > 2.0 * pi * 5.0 * 10.0 ? -1.0 : 1.0;
  CHECK(contains(refusal([&] { round.update(ring, {{"faces", {side}}, {"distance", inward * 6.0}}); }), "centre of curvature"));
  round.update(ring, {{"faces", {side}}, {"distance", inward * 4.0}});
  CHECK_THAT(area(round, "3"), WithinRel(2.0 * pi * 1.0 * 10.0, 1e-6));
  CHECK(bodyOf(round, "3").stats().faces == 1);
  CHECK(bodyOf(round, "3").stats().edges == bodyOf(round, "2").stats().edges);
  checkSound(round);

  // Faces of a solid: the top and a side of a block, which touch, give one sheet of two faces.
  Document solid = block();
  solid.add("offsetSurface", {{"faces", {"extrude:2:end", "extrude:2:side:11"}}, {"distance", 1.0}});
  REQUIRE(solid.bodies().size() == 2);
  CHECK(kindOf(solid, "3") == "sheet");
  CHECK(bodyOf(solid, "3").stats().faces == 2);
  CHECK(bodyOf(solid, "3").stats().valid);
  checkPoint(faceCentre(bodyOf(solid, "3"), "offsetSurface:3:extrude:2:end"), {width / 2.0, depth / 2.0 - 0.5, height + 1.0}, 1e-6);
  CHECK_THAT(volume(solid, "2"), WithinRel(blockVolume, 1e-12));
  checkSound(solid);
  // The top and the bottom do not touch: one sheet for each.
  solid.update(3, {{"faces", {"extrude:2:end", "extrude:2:start"}}, {"distance", 1.0}});
  REQUIRE(solid.bodies().size() == 3);
  CHECK(infoOf(solid, 3)["bodies"] == Json::array({"3:1", "3:2"}));
  CHECK_THAT(area(solid, "3:1") + area(solid, "3:2"), WithinRel(2.0 * width * depth, 1e-9));

  // The wave is the same section all along X: its offset is 10 long by the length of the offset
  // section, the section's length and the angle its tangent turns through times the distance.
  Document freeform = wave();
  const kernel::Solid& waveSheet = bodyOf(freeform, "4");
  const std::string section = edgeAt(freeform, "4", {0.0, 5.0, 3.0});
  const auto edgeNames = waveSheet.edgeNames();
  const auto sectionId = static_cast<std::uint32_t>(std::find(edgeNames.begin(), edgeNames.end(), section) - edgeNames.begin() + 1);
  const double length = waveSheet.edgeGeometry(sectionId).length;
  const auto t0 = waveSheet.edgePointAt(sectionId, 0.0).tangent;
  const auto t1 = waveSheet.edgePointAt(sectionId, length).tangent;
  const double turn = std::acos(std::clamp(t0[0] * t1[0] + t0[1] * t1[1] + t0[2] * t1[2], -1.0, 1.0));
  freeform.add("offsetSurface", {{"faces", {waveSheet.faceNames().front()}}, {"distance", 1.0}});
  CHECK(bodyOf(freeform, "5").stats().valid);
  CHECK(bodyOf(freeform, "5").stats().faces == 1);
  CHECK(bodyOf(freeform, "5").stats().edges == 4);
  const double offsetArea = area(freeform, "5");
  CHECK((std::abs(offsetArea - 10.0 * (length + turn)) < 1e-3 * offsetArea || std::abs(offsetArea - 10.0 * (length - turn)) < 1e-3 * offsetArea));
  checkSound(freeform);
}

TEST_CASE("a body is unsewn along edges or around faces into separate sheets") {
  // Two planes sewn at a right angle, taken apart again along the edge they share.
  Document document = plate();
  document.add("rectangle", {{"point", at(0.0, 0.0, 0.0)}, {"point2", at(30.0, 0.0, 10.0)}, {"plane", datum("XZ")}});
  document.add("boundedPlane", {{"section", curveRef(3)}});
  document.add("sew", {{"target", "2"}, {"tools", {"4"}}});
  REQUIRE(document.bodies().size() == 1);
  const std::string shared = edgeAt(document, "2", {15.0, 0.0, 0.0});
  const std::string free = edgeAt(document, "2", {30.0, 10.0, 0.0});
  const auto unsew = document.add("unsew", {{"edges", {shared}}});
  REQUIRE(document.bodies().size() == 2);
  CHECK(infoOf(document, unsew)["bodies"] == Json::array({"6"}));
  CHECK(kindOf(document, "6") == "sheet");
  CHECK_THAT(area(document, "2") + area(document, "6"), WithinRel(900.0, 1e-9));
  CHECK(bodyOf(document, "2").stats().faces == 1);
  CHECK(bodyOf(document, "2").stats().edges == 4);
  CHECK(bodyOf(document, "6").stats().edges == 4);
  CHECK(bodyOf(document, "6").stats().valid);
  CHECK(bodyOf(document, "2").stats().valid);
  CHECK(hasFace(bodyOf(document, "2"), "boundedPlane:2:face"));
  CHECK(hasFace(bodyOf(document, "6"), "boundedPlane:4:face"));
  checkHistory(document);
  // The edge of the boundary joins nothing.
  CHECK(contains(refusal([&] { document.update(unsew, {{"edges", {free}}}); }), "joins no two faces"));

  // The top of a block unsewn from it: the rest is an open box, the top a sheet of its own.
  Document box = block();
  const auto lid = box.add("unsew", {{"type", "face"}, {"faces", {"extrude:2:end"}}});
  REQUIRE(box.bodies().size() == 2);
  CHECK(kindOf(box, "2") == "sheet");
  CHECK(bodyOf(box, "2").stats().faces == 5);
  CHECK(bodyOf(box, "2").stats().valid);
  CHECK_THAT(area(box, "3"), WithinRel(width * depth, 1e-9));
  CHECK(bodyOf(box, "3").stats().edges == 4);
  CHECK(hasFace(bodyOf(box, "3"), "extrude:2:end"));
  checkHistory(box);
  // Sewn back, it is the block again.
  box.add("sew", {{"target", "2"}, {"tools", {"3"}}});
  CHECK(kindOf(box, "2") == "solid");
  CHECK_THAT(volume(box, "2"), WithinRel(blockVolume, 1e-9));
  checkSound(box);
  // One edge alone opens a slit, which holds the faces together: refused.
  CHECK(contains(refusal([&] { box.update(lid, {{"edges", {frontTopEdge}}}); }), "do not close a cut"));
  CHECK(contains(refusal([&] {
                   box.update(lid, {{"type", "face"}, {"faces", {"extrude:2:end", "extrude:2:start", "extrude:2:side:11", "extrude:2:side:12", "extrude:2:side:13", "extrude:2:side:14"}}});
                 }),
                 "every face of the body"));
}

TEST_CASE("a face is untrimmed onto the whole of its surface, or the box of its parameters") {
  // A plate with a round hole: the plane gives back the rectangle around the face, without the hole.
  Document document;
  document.add("rectangle", {{"point", at(0.0, 0.0, 0.0)}, {"point2", at(30.0, 20.0, 0.0)}});
  document.add("circle", {{"center", at(15.0, 10.0, 0.0)}, {"radius", 4.0}});
  document.add("boundedPlane", {{"section", {curveRef(1), curveRef(2)}}});
  CHECK_THAT(area(document, "3"), WithinRel(600.0 - 16.0 * pi, 1e-9));
  const auto untrim = document.add("untrim", {{"faces", {bodyOf(document, "3").faceNames().front()}}});
  REQUIRE(document.bodies().size() == 2);
  CHECK(infoOf(document, untrim)["bodies"] == Json::array({"4"}));
  auto stats = bodyOf(document, "4").stats();
  CHECK(stats.valid);
  CHECK_THAT(stats.area, WithinRel(600.0, 1e-9));
  CHECK(stats.faces == 1);
  CHECK(stats.edges == 4);
  CHECK(hasFace(bodyOf(document, "4"), "untrim:4:boundedPlane:3:face"));
  CHECK_THAT(area(document, "3"), WithinRel(600.0 - 16.0 * pi, 1e-9));
  checkHistory(document);

  // Half a cylinder: the whole turn between its ends.
  Document half = halfCylinder();
  half.add("untrim", {{"faces", {bodyOf(half, "2").faceNames().front()}}});
  stats = bodyOf(half, "3").stats();
  CHECK(stats.valid);
  CHECK_THAT(stats.area, WithinRel(2.0 * pi * 5.0 * 10.0, 1e-6));
  CHECK(stats.faces == 1);
  checkSound(half);

  // A freeform sheet trimmed, then given back the whole of its surface.
  Document freeform = wave();
  const double whole = area(freeform, "4");
  freeform.add("datumPlane", {{"type", "atDistance"}, {"plane", datum("YZ")}, {"distance", 4.0}});
  freeform.add("trimSheet", {{"boundary", {featureRef(5)}}, {"point", at(8.0, 5.0, 3.0)}});
  freeform.add("untrim", {{"body", "4"}, {"faces", {bodyOf(freeform, "4").faceNames().front()}}});
  CHECK_THAT(area(freeform, "7"), WithinRel(whole, 1e-6));
  CHECK(bodyOf(freeform, "7").stats().valid);
  CHECK(bodyOf(freeform, "7").stats().faces == 1);
  CHECK(bodyOf(freeform, "7").stats().edges == 4);
  checkSound(freeform);

  // A face that already covers its surface.
  Document plain = wave();
  CHECK(contains(refusal([&] { plain.add("untrim", {{"faces", {bodyOf(plain, "4").faceNames().front()}}}); }), "nothing to untrim"));
}

TEST_CASE("the pieces a sheet is trimmed or unsewn into keep the colour and the layer of the body") {
  Document strips = plate();
  strips.setBodyAttributes("2", {{"color", {1.0, 0.0, 0.0}}});
  strips.moveToLayer(10, {2}, {});
  strips.add("datumPlane", {{"type", "atDistance"}, {"plane", datum("YZ")}, {"distance", 10.0}});
  strips.add("datumPlane", {{"type", "atDistance"}, {"plane", datum("YZ")}, {"distance", 20.0}});
  strips.add("trimSheet", {{"boundary", {featureRef(3), featureRef(4)}}, {"point", at(15.0, 10.0, 0.0)}, {"region", "discard"}});
  REQUIRE(strips.bodies().size() == 2);
  CHECK(namedBody(strips, "5").attributes["color"] == Json::array({1.0, 0.0, 0.0}));
  const auto layerOfBody = [](const Document& document, const std::string& name) {
    const Json state = document.state();
    for (const auto& entry : state["bodies"]) {
      if (entry["name"] == name) {
        return entry["layer"].get<int>();
      }
    }
    return 0;
  };
  CHECK(layerOfBody(strips, "5") == 10);

  Document box = block();
  box.setBodyAttributes("2", {{"color", {0.0, 1.0, 0.0}}});
  box.add("unsew", {{"type", "face"}, {"faces", {"extrude:2:end"}}});
  REQUIRE(box.bodies().size() == 2);
  CHECK(namedBody(box, "3").attributes["color"] == Json::array({0.0, 1.0, 0.0}));
  box.setBodyAttributes("2", {{"color", {0.0, 1.0, 0.0}}, {"visible", false}});
  CHECK(namedBody(box, "2").attributes["visible"] == false);
  CHECK_FALSE(namedBody(box, "3").attributes.contains("visible"));
  CHECK(namedBody(box, "3").attributes["color"] == Json::array({0.0, 1.0, 0.0}));
}

namespace {

Json wallSketch(double x, double y0, double y1) {
  Json sketch = emptySketch(datum("XY"));
  sketch["entities"] = {point(1, x, y0), point(2, x, y1), line(11, 1, 2)};
  return sketch;
}

// A sheet standing on the line from (x, y0) to (x, y1) of the XY plane, from z0 to z1: the extrusion, after its sketch.
std::uint32_t wall(Document& document, double x, double y0, double y1, double z0, double z1) {
  const auto id = document.add("sketch", wallSketch(x, y0, y1));
  return document.add("extrude", {{"sketch", id}, {"start", z0}, {"end", z1}, {"bodyType", "sheet"}});
}

std::string wallFace(std::uint32_t id) { return "extrude:" + std::to_string(id) + ":side:11"; }

// A closed polygon of sketch points 1.. and lines 11.. on XY.
Json polygon(const std::vector<std::array<double, 2>>& corners) {
  Json sketch = emptySketch(datum("XY"));
  const auto count = static_cast<std::uint32_t>(corners.size());
  for (std::uint32_t k = 0; k < count; ++k) {
    sketch["entities"].push_back(point(k + 1, corners[k][0], corners[k][1]));
  }
  for (std::uint32_t k = 0; k < count; ++k) {
    sketch["entities"].push_back(line(11 + k, k + 1, (k + 1) % count + 1));
  }
  return sketch;
}

double centroidX(const Document& document, const std::string& body) { return bodyOf(document, body).massProperties().centroid[0]; }

}  // namespace

TEST_CASE("a sheet is extended until a tool and trimmed there, or two sheets make a corner") {
  Document document = plate();
  const auto tool = wall(document, 40.0, -10.0, 30.0, -10.0, 10.0);
  const Json target = {{"edges", {edgeAt(document, "2", {30.0, 10.0, 0.0})}}};
  const auto trim = document.add("trimAndExtend", {{"target", target}, {"tool", {{"faces", {wallFace(tool)}}}}});
  checkPlate(document, "2", 800.0, 1, 4);
  CHECK_THAT(centroidX(document, "2"), WithinAbs(20.0, 1e-6));
  CHECK(document.bodies().size() == 2);
  CHECK(infoOf(document, trim)["body"] == "2");
  checkHistory(document);
  // The tool moved: the extension follows it, the side kept stays the one away from the edge.
  document.update(tool - 1, wallSketch(45.0, -10.0, 30.0));
  checkPlate(document, "2", 900.0, 1, 4);
  CHECK_THAT(centroidX(document, "2"), WithinAbs(22.5, 1e-6));
  // Along its tangent, a plane extends the same.
  document.update(trim, {{"target", target}, {"tool", {{"faces", {wallFace(tool)}}}}, {"shape", "tangent"}});
  checkPlate(document, "2", 900.0, 1, 4);
  checkSound(document);

  // A plane across the sheet trims a face target as it is: the side its normal looks away from is kept, the other reversed.
  Document across = plate();
  across.add("datumPlane", {{"type", "atDistance"}, {"plane", datum("YZ")}, {"distance", 20.0}});
  const auto cut = across.add("trimAndExtend", {{"target", {{"faces", {"boundedPlane:2:face"}}}}, {"tool", {{"plane", featureRef(3)}}}});
  checkPlate(across, "2", 400.0, 1, 4);
  CHECK_THAT(centroidX(across, "2"), WithinAbs(10.0, 1e-6));
  const Json reversed = {{"target", {{"faces", {"boundedPlane:2:face"}}}}, {"tool", {{"plane", featureRef(3)}, {"reverse", true}}}};
  across.update(cut, reversed);
  checkPlate(across, "2", 200.0, 1, 4);
  CHECK_THAT(centroidX(across, "2"), WithinAbs(25.0, 1e-6));
  // The plane moved toward the other end: the same side of it is kept.
  across.update(3, {{"type", "atDistance"}, {"plane", datum("YZ")}, {"distance", 10.0}});
  checkPlate(across, "2", 400.0, 1, 4);
  CHECK_THAT(centroidX(across, "2"), WithinAbs(20.0, 1e-6));
  // The plane past the edge: the edge is extended to it.
  across.update(3, {{"type", "atDistance"}, {"plane", datum("YZ")}, {"distance", 45.0}});
  CHECK(contains(refusal([&] { across.update(cut, {{"target", {{"faces", {"boundedPlane:2:face"}}}}, {"tool", {{"plane", featureRef(3)}}}}); }), "select edges to extend"));
  across.update(cut, {{"target", {{"edges", {edgeAt(across, "2", {30.0, 10.0, 0.0})}}}}, {"tool", {{"plane", featureRef(3)}}}});
  checkPlate(across, "2", 900.0, 1, 4);
  checkSound(across);

  // A quarter of a cylinder carried round its axis to a plane 3 past the axis: the extension starts short so as not to wrap.
  Document round;
  Json side = emptySketch(datum("XZ"));
  side["entities"] = {point(1, 5.0, 0.0), point(2, 5.0, 10.0), line(11, 1, 2)};
  round.add("sketch", side);
  round.add("revolve", {{"sketch", 1}, {"axis", axisDatum("Z")}, {"end", 90.0}});
  round.add("datumPlane", {{"type", "atDistance"}, {"plane", datum("YZ")}, {"distance", -3.0}});
  round.add("trimAndExtend", {{"target", {{"edges", {edgeAt(round, "2", {0.0, 5.0, 5.0})}}}}, {"tool", {{"plane", featureRef(3)}}}});
  const auto stats = bodyOf(round, "2").stats();
  CHECK(stats.valid);
  CHECK_THAT(stats.area, WithinRel(50.0 * std::acos(-0.6), 1e-6));
  CHECK(stats.faces == 1);
  checkSound(round);

  // A wall above the sheet and the sheet extended toward each other: one sheet bent along their crossing.
  Document corner = plate();
  const auto upright = wall(corner, 40.0, 0.0, 20.0, 5.0, 25.0);
  const auto made = corner.add("trimAndExtend", {{"type", "makeCorner"},
                                                 {"target", {{"edges", {edgeAt(corner, "2", {30.0, 10.0, 0.0})}}}},
                                                 {"tool", {{"edges", {edgeAt(corner, std::to_string(upright), {40.0, 10.0, 5.0})}}}}});
  REQUIRE(corner.bodies().size() == 1);
  CHECK(kindOf(corner, "2") == "sheet");
  checkPlate(corner, "2", 800.0 + 500.0, 2, 7);
  CHECK(hasFace(bodyOf(corner, "2"), wallFace(upright)));
  CHECK(infoOf(corner, made)["tool"] == std::to_string(upright));
  checkHistory(corner);
  // The wall raised: the corner follows.
  corner.update(upright, {{"sketch", upright - 1}, {"start", 10.0}, {"end", 30.0}, {"bodyType", "sheet"}});
  checkPlate(corner, "2", 800.0 + 600.0, 2, 7);
  checkSound(corner);

  // A wall already standing on the edge of the sheet: neither is trimmed, they are sewn.
  Document touching = plate();
  const auto standing = wall(touching, 30.0, 0.0, 20.0, 0.0, 10.0);
  touching.add("trimAndExtend", {{"type", "makeCorner"}, {"target", {{"faces", {"boundedPlane:2:face"}}}}, {"tool", {{"faces", {wallFace(standing)}}}}});
  REQUIRE(touching.bodies().size() == 1);
  checkPlate(touching, "2", 800.0, 2, 7);

  // Two parallel sheets never meet, however far they are extended.
  Document parallel = plate();
  parallel.add("rectangle", {{"point", at(0.0, 0.0, 10.0)}, {"point2", at(30.0, 20.0, 10.0)}});
  parallel.add("boundedPlane", {{"section", curveRef(3)}});
  CHECK(contains(refusal([&] {
                   parallel.add("trimAndExtend", {{"type", "makeCorner"},
                                                  {"target", {{"edges", {edgeAt(parallel, "2", {30.0, 10.0, 0.0})}}}},
                                                  {"tool", {{"edges", {edgeAt(parallel, "4", {30.0, 10.0, 10.0})}}}}});
                 }),
                 "do not reach each other, even extended"));

  Document refused = plate();
  const auto far = wall(refused, 40.0, -10.0, 30.0, -10.0, 10.0);
  CHECK(contains(refusal([&] { refused.add("trimAndExtend", {{"target", {{"edges", Json::array()}}}, {"tool", {{"faces", {wallFace(far)}}}}}); }), "select the target"));
  CHECK(contains(refusal([&] { refused.add("trimAndExtend", {{"type", "makeCorner"}, {"target", {{"faces", {"boundedPlane:2:face"}}}}, {"tool", {{"plane", datum("YZ")}}}}); }), "not a plane"));
  CHECK(contains(refusal([&] { refused.add("trimAndExtend", {{"type", "sideways"}, {"target", {{"faces", {"boundedPlane:2:face"}}}}, {"tool", {{"faces", {wallFace(far)}}}}}); }), "not sideways"));
  Document solid = block();
  solid.add("datumPlane", {{"plane", datum("XY")}, {"distance", 4.0}});
  CHECK(contains(refusal([&] { solid.add("trimAndExtend", {{"target", {{"faces", {"extrude:2:end"}}}}, {"tool", {{"plane", featureRef(3)}}}}); }), "is a solid"));
}

TEST_CASE("a patch replaces the region of a body inside the open edges of a sheet") {
  // A cup: a cylinder of diameter 10 and height 5 on the sheet, its base unsewn and left aside.
  Document document = plate();
  const auto cylinder = document.add("cylinder", {{"axis", axisDatum("Z")}, {"point", at(15.0, 10.0, 0.0)}, {"diameter", 10.0}, {"height", 5.0}});
  const std::string cup = std::to_string(cylinder);
  document.add("unsew", {{"type", "face"}, {"faces", {"cylinder:" + cup + ":start"}}});
  REQUIRE(document.bodies().size() == 3);
  const auto patch = document.add("patch", {{"target", "2"}, {"tool", cup}});
  REQUIRE(document.bodies().size() == 2);
  CHECK(kindOf(document, "2") == "sheet");
  CHECK(infoOf(document, patch)["kind"] == "sheet");
  auto stats = bodyOf(document, "2").stats();
  CHECK(stats.valid);
  CHECK_THAT(stats.area, WithinRel(600.0 + 50.0 * pi, 1e-6));
  CHECK(stats.faces == 3);
  CHECK(stats.edges == 7);
  CHECK(hasFace(bodyOf(document, "2"), "boundedPlane:2:face"));
  CHECK(hasFace(bodyOf(document, "2"), "cylinder:" + cup + ":wall"));
  checkHistory(document);
  document.update(cylinder, {{"axis", axisDatum("Z")}, {"point", at(15.0, 10.0, 0.0)}, {"diameter", 8.0}, {"height", 5.0}});
  CHECK_THAT(area(document, "2"), WithinRel(600.0 + 40.0 * pi, 1e-6));
  // Reversed, the rest of the sheet is replaced: the base of the cup closes it into a solid.
  document.update(patch, {{"target", "2"}, {"tool", cup}, {"reverse", true}});
  CHECK(kindOf(document, "2") == "solid");
  CHECK_THAT(bodyOf(document, "2").stats().volume, WithinRel(16.0 * pi * 5.0, 1e-6));
  checkSound(document);

  // A rim that turns back on itself: the region inside the C is replaced, not the rest.
  Document bent = plate();
  bent.add("sketch", polygon({{5.0, 4.0}, {25.0, 4.0}, {25.0, 8.0}, {10.0, 8.0}, {10.0, 12.0}, {25.0, 12.0}, {25.0, 16.0}, {5.0, 16.0}}));
  bent.add("extrude", {{"sketch", 3}, {"end", 3.0}});
  bent.add("unsew", {{"type", "face"}, {"faces", {"extrude:4:start"}}});
  bent.add("patch", {{"target", "2"}, {"tool", "4"}});
  stats = bodyOf(bent, "2").stats();
  CHECK(stats.valid);
  CHECK_THAT(stats.area, WithinRel(600.0 + 94.0 * 3.0, 1e-6));
  CHECK(stats.faces == 10);
  checkSound(bent);

  // On a solid, the cup closes the hole it makes: a solid with a boss.
  Document solid;
  solid.add("sketch", rectangle(datum("XY"), 0.0, 0.0, 30.0, 20.0));
  solid.add("extrude", {{"sketch", 1}, {"end", 10.0}});
  solid.add("cylinder", {{"axis", axisDatum("Z")}, {"point", at(15.0, 10.0, 10.0)}, {"diameter", 10.0}, {"height", 5.0}});
  solid.add("unsew", {{"type", "face"}, {"faces", {"cylinder:3:start"}}});
  const auto boss = solid.add("patch", {{"target", "2"}, {"tool", "3"}});
  CHECK(kindOf(solid, "2") == "solid");
  CHECK(infoOf(solid, boss)["kind"] == "solid");
  stats = bodyOf(solid, "2").stats();
  CHECK(stats.valid);
  CHECK_THAT(stats.volume, WithinRel(6000.0 + 125.0 * pi, 1e-6));
  CHECK(stats.faces == 8);
  CHECK(stats.edges == 15);
  checkHistory(solid);
  // A cup sunk deeper than the block runs out through its floor.
  solid.update(3, {{"axis", axisDatum("Z")}, {"point", at(15.0, 10.0, -5.0)}, {"diameter", 10.0}, {"height", 15.0}});
  solid.update(4, {{"type", "face"}, {"faces", {"cylinder:3:end"}}});
  CHECK(contains(solid.state()["features"][4]["error"].get<std::string>(), "runs through the faces"));
  // Sunk 5 deep, it is a pocket.
  solid.update(3, {{"axis", axisDatum("Z")}, {"point", at(15.0, 10.0, 5.0)}, {"diameter", 10.0}, {"height", 5.0}});
  CHECK(solid.state()["features"][4]["error"] == "");
  CHECK_THAT(bodyOf(solid, "2").stats().volume, WithinRel(6000.0 - 125.0 * pi, 1e-6));

  // A rim across two faces: three quarters of a ball over an edge of the block.
  Document corner;
  corner.add("sketch", rectangle(datum("XY"), 0.0, 0.0, 30.0, 20.0));
  corner.add("extrude", {{"sketch", 1}, {"end", 10.0}});
  corner.add("sphere", {{"center", at(15.0, 0.0, 10.0)}, {"diameter", 6.0}, {"boolean", "none"}});
  corner.add("block", {{"origin", at(0.0, 0.0, 0.0)}, {"dx", 30.0}, {"dy", 20.0}, {"dz", 10.0}, {"boolean", "subtract"}, {"target", "3"}});
  corner.add("unsew", {{"type", "face"}, {"faces", {"box:4:ymin", "box:4:zmax"}}, {"body", "3"}});
  corner.add("patch", {{"target", "2"}, {"tool", "3"}});
  stats = bodyOf(corner, "2").stats();
  CHECK(kindOf(corner, "2") == "solid");
  CHECK(stats.valid);
  CHECK_THAT(stats.volume, WithinRel(6000.0 + 27.0 * pi, 1e-6));
  CHECK(stats.faces == 7);
  checkSound(corner);

  Document apart = plate();
  apart.add("cylinder", {{"axis", axisDatum("Z")}, {"point", at(15.0, 10.0, 3.0)}, {"diameter", 10.0}, {"height", 5.0}});
  CHECK(contains(refusal([&] { apart.add("patch", {{"target", "2"}, {"tool", "3"}}); }), "is a solid, not a sheet"));
  apart.add("unsew", {{"type", "face"}, {"faces", {"cylinder:3:start"}}});
  CHECK(contains(refusal([&] { apart.add("patch", {{"target", "2"}, {"tool", "3"}}); }), "does not lie on the body"));
  CHECK(contains(refusal([&] { apart.add("patch", {{"target", "2"}, {"tool", "2"}}); }), "cannot patch itself"));
  // A tube has two rims.
  Document tube = plate();
  tube.add("cylinder", {{"axis", axisDatum("Z")}, {"point", at(15.0, 10.0, 0.0)}, {"diameter", 10.0}, {"height", 5.0}});
  tube.add("unsew", {{"type", "face"}, {"faces", {"cylinder:3:start", "cylinder:3:end"}}});
  CHECK(contains(refusal([&] { tube.add("patch", {{"target", "2"}, {"tool", "3"}}); }), "more than one closed loop"));
}

TEST_CASE("sewing merges faces on one surface, checks tangency, keeps the target or the tools") {
  Document document = plate();
  document.add("rectangle", {{"point", at(30.0, 0.0, 0.0)}, {"point2", at(60.0, 20.0, 0.0)}});
  document.add("boundedPlane", {{"section", curveRef(3)}});
  const auto sew = document.add("sew", {{"target", "2"}, {"tools", {"4"}}});
  checkPlate(document, "2", 1200.0, 2, 7);
  checkHistory(document);
  document.update(sew, {{"target", "2"}, {"tools", {"4"}}, {"optimizeFaces", true}});
  checkPlate(document, "2", 1200.0, 1, 4);
  CHECK(hasFace(bodyOf(document, "2"), "boundedPlane:2:face"));
  document.update(sew, {{"target", "2"}, {"tools", {"4"}}, {"checkTangency", true}});
  checkPlate(document, "2", 1200.0, 2, 7);
  CHECK(infoOf(document, sew)["notTangent"] == Json::array());
  // Kept, the target stays as it was and the sewn sheet is a new body whose faces have names of their own; kept, the tools stay.
  document.update(sew, {{"target", "2"}, {"tools", {"4"}}, {"keepTarget", true}});
  REQUIRE(document.bodies().size() == 2);
  const std::string copy = std::to_string(sew);
  CHECK(infoOf(document, sew)["bodies"] == Json::array({copy}));
  checkPlate(document, "2", 600.0, 1, 4);
  checkPlate(document, copy, 1200.0, 2, 7);
  CHECK(hasFace(bodyOf(document, copy), "sew:" + copy + ":boundedPlane:2:face"));
  CHECK(hasFace(bodyOf(document, copy), "boundedPlane:4:face"));
  document.update(sew, {{"target", "2"}, {"tools", {"4"}}, {"keepTool", true}});
  REQUIRE(document.bodies().size() == 2);
  checkPlate(document, "2", 1200.0, 2, 7);
  checkPlate(document, "4", 600.0, 1, 4);
  CHECK(hasFace(bodyOf(document, "2"), "sew:" + copy + ":boundedPlane:4:face"));
  document.update(sew, {{"target", "2"}, {"tools", {"4"}}, {"keepTarget", true}, {"keepTool", true}});
  CHECK(document.bodies().size() == 3);
  checkSound(document);

  // A wall standing on the edge of the sheet meets it at a right angle: sewn, its edge reported.
  Document bent = plate();
  const auto upright = wall(bent, 30.0, 0.0, 20.0, 0.0, 10.0);
  const auto joined = bent.add("sew", {{"target", "2"}, {"tools", {std::to_string(upright)}}, {"checkTangency", true}});
  checkPlate(bent, "2", 800.0, 2, 7);
  REQUIRE(infoOf(bent, joined)["notTangent"].size() == 1);
  CHECK(contains(infoOf(bent, joined)["notTangent"][0].get<std::string>(), wallFace(upright)));

  // An open box closed by a lid in two halves: a solid, the halves one face with Optimize Faces.
  Document box;
  box.add("sketch", rectangle(datum("XY"), 0.0, 0.0, 30.0, 20.0));
  box.add("extrude", {{"sketch", 1}, {"end", 10.0}});
  box.add("unsew", {{"type", "face"}, {"faces", {"extrude:2:end"}}});
  box.add("rectangle", {{"point", at(0.0, 0.0, 10.0)}, {"point2", at(15.0, 20.0, 10.0)}});
  box.add("boundedPlane", {{"section", curveRef(4)}});
  box.add("rectangle", {{"point", at(15.0, 0.0, 10.0)}, {"point2", at(30.0, 20.0, 10.0)}});
  box.add("boundedPlane", {{"section", curveRef(6)}});
  const auto lid = box.add("sew", {{"target", "2"}, {"tools", {"5", "7"}}, {"optimizeFaces", true}});
  CHECK(infoOf(box, lid)["kind"] == "solid");
  const auto closed = bodyOf(box, "2").stats();
  CHECK(closed.valid);
  CHECK_THAT(closed.volume, WithinRel(6000.0, 1e-9));
  CHECK(closed.faces == 6);
  CHECK(closed.edges == 12);
  box.update(lid, {{"target", "2"}, {"tools", {"5", "7"}}});
  CHECK(bodyOf(box, "2").stats().faces == 7);
  checkSound(box);
}

TEST_CASE("offset sets move their faces each by its own distance") {
  Document solid = block();
  const Json sets = {{{"faces", {"extrude:2:end"}}, {"distance", 1.0}}, {{"faces", {"extrude:2:start"}}, {"distance", 2.0}}};
  const auto offset = solid.add("offsetSurface", {{"sets", sets}});
  REQUIRE(solid.bodies().size() == 3);
  CHECK(infoOf(solid, offset)["bodies"] == Json::array({"3:1", "3:2"}));
  for (const char* body : {"3:1", "3:2"}) {
    CAPTURE(body);
    const auto stats = bodyOf(solid, body).stats();
    CHECK(stats.valid);
    CHECK(stats.faces == 1);
    CHECK(stats.edges == 4);
    CHECK_THAT(stats.area, WithinRel(width * depth, 1e-9));
  }
  checkPoint(faceCentre(bodyOf(solid, "3:1"), "offsetSurface:3:extrude:2:end"), {width / 2.0, depth / 2.0, height + 1.0}, 1e-6);
  checkPoint(faceCentre(bodyOf(solid, "3:2"), "offsetSurface:3:extrude:2:start"), {width / 2.0, depth / 2.0, -2.0}, 1e-6);
  CHECK(dependsOn(solid, offset) == std::vector<std::uint32_t>{2});
  checkHistory(solid);
  // Faces that touch, in two sets: one sheet for each set.
  solid.update(offset, {{"sets", {{{"faces", {"extrude:2:end"}}, {"distance", 1.0}}, {{"faces", {"extrude:2:side:11"}}, {"distance", 3.0}}}}});
  REQUIRE(solid.bodies().size() == 3);
  CHECK(bodyOf(solid, "3:1").stats().faces == 1);
  CHECK(bodyOf(solid, "3:2").stats().faces == 1);
  CHECK(bodyOf(solid, "3:2").stats().valid);
  CHECK_THAT(volume(solid, "2"), WithinRel(blockVolume, 1e-12));
  checkSound(solid);
  CHECK(contains(refusal([&] { solid.update(offset, {{"sets", {{{"faces", {"extrude:2:end"}}, {"distance", 1.0}}, {{"faces", {"extrude:2:end"}}, {"distance", 2.0}}}}}); }), "two offset sets"));
  CHECK(contains(refusal([&] { solid.update(offset, {{"sets", {{{"faces", {"extrude:2:end"}}, {"distance", 0.0}}}}}); }), "distance is null"));
}

TEST_CASE("a partial offset leaves out the faces that cannot move and names them") {
  // A solid cylinder of radius 5 and height 10: moved 6 inwards, its side would pass its axis.
  Document can;
  can.add("sketch", circle(datum("XY"), 0.0, 0.0, 5.0));
  can.add("extrude", {{"sketch", 1}, {"end", 10.0}});
  const auto names = bodyOf(can, "2").faceNames();
  REQUIRE(names.size() == 3);
  const std::string side = *std::find_if(names.begin(), names.end(), [](const std::string& name) { return name != "extrude:2:start" && name != "extrude:2:end"; });
  const Json faces = {side, "extrude:2:end", "extrude:2:start"};
  CHECK(contains(refusal([&] { can.add("offsetSurface", {{"faces", faces}, {"distance", -6.0}}); }), "centre of curvature"));
  REQUIRE(can.bodies().size() == 1);

  const auto offset = can.add("offsetSurface", {{"faces", faces}, {"distance", -6.0}, {"partial", true}});
  const Json info = infoOf(can, offset);
  REQUIRE(info["skippedFaces"].size() == 1);
  CHECK(info["skippedFaces"][0]["face"] == side);
  CHECK(contains(info["skippedFaces"][0]["reason"].get<std::string>(), "centre of curvature"));
  // Without the side the two ends no longer touch: a disc for each, 6 inwards.
  CHECK(info["bodies"] == Json::array({"3:1", "3:2"}));
  for (const auto& [body, end, z] : {std::tuple{"3:1", "extrude:2:end", 4.0}, std::tuple{"3:2", "extrude:2:start", 6.0}}) {
    CAPTURE(body);
    const auto stats = bodyOf(can, body).stats();
    CHECK(stats.valid);
    CHECK(stats.faces == 1);
    CHECK_THAT(stats.area, WithinRel(pi * 25.0, 1e-6));
    checkPoint(faceCentre(bodyOf(can, body), std::string("offsetSurface:3:") + end), {0.0, 0.0, z}, 1e-6);
  }
  checkSound(can);

  // Every face fits: nothing is skipped and the three move as one sheet.
  can.update(offset, {{"faces", faces}, {"distance", -2.0}, {"partial", true}});
  CHECK(infoOf(can, offset)["skippedFaces"].empty());
  REQUIRE(can.bodies().size() == 2);
  CHECK(bodyOf(can, "3").stats().faces == 3);
  CHECK(bodyOf(can, "3").stats().valid);
  CHECK_THAT(area(can, "3"), WithinRel(2.0 * pi * 9.0 + 2.0 * pi * 3.0 * 6.0, 1e-6));
  // Nothing can move: refused, with the reason.
  CHECK(contains(refusal([&] { can.update(offset, {{"faces", {side}}, {"distance", -6.0}, {"partial", true}}); }), "none of the faces could be offset"));
}

TEST_CASE("one offset feature for each face keeps each face in its own feature") {
  // What the dialog makes with One Feature for Each Face: a feature per face, each its own distance.
  Document solid = block();
  const auto top = solid.add("offsetSurface", {{"faces", {"extrude:2:end"}}, {"distance", 1.0}});
  const auto side = solid.add("offsetSurface", {{"faces", {"extrude:2:side:11"}}, {"distance", 1.0}});
  REQUIRE(solid.state()["features"].size() == 4);
  CHECK(infoOf(solid, top)["bodies"] == Json::array({"3"}));
  CHECK(infoOf(solid, side)["bodies"] == Json::array({"4"}));
  CHECK_THAT(area(solid, "3"), WithinRel(width * depth, 1e-9));
  CHECK(bodyOf(solid, "3").stats().faces == 1);
  CHECK(bodyOf(solid, "4").stats().faces == 1);
  CHECK(bodyOf(solid, "4").stats().valid);
  solid.update(side, {{"faces", {"extrude:2:side:11"}}, {"distance", 3.0}});
  CHECK_THAT(area(solid, "3"), WithinRel(width * depth, 1e-9));
  checkSound(solid);
}

TEST_CASE("a sheet is extended until a selected face or plane") {
  Document document = plate();
  const auto tool = wall(document, 40.0, -10.0, 30.0, -10.0, 10.0);
  const Json edges = {edgeAt(document, "2", {30.0, 10.0, 0.0})};
  const auto extend = document.add("extendSheet", {{"edges", edges}, {"limit", "untilSelected"}, {"tool", {{"faces", {wallFace(tool)}}}}});
  checkPlate(document, "2", 800.0, 1, 4);
  CHECK_THAT(centroidX(document, "2"), WithinAbs(20.0, 1e-6));
  CHECK(infoOf(document, extend)["body"] == "2");
  checkHistory(document);
  // The face moved: the extension follows it.
  document.update(tool - 1, wallSketch(45.0, -10.0, 30.0));
  checkPlate(document, "2", 900.0, 1, 4);
  checkSound(document);
  CHECK(contains(refusal([&] { document.update(extend, {{"edges", edges}, {"limit", "far"}, {"distance", 5.0}}); }), "not far"));

  // A datum plane, square to the sheet 15 past its edge.
  Document planar = plate();
  planar.add("datumPlane", {{"type", "atDistance"}, {"plane", datum("YZ")}, {"distance", 45.0}});
  planar.add("extendSheet", {{"edges", {edgeAt(planar, "2", {30.0, 10.0, 0.0})}}, {"limit", "untilSelected"}, {"tool", {{"plane", featureRef(3)}}}});
  checkPlate(planar, "2", 900.0, 1, 4);
  CHECK_THAT(centroidX(planar, "2"), WithinAbs(22.5, 1e-6));
  checkSound(planar);
}

namespace {

// The bilinear law through distances a, b, c, d at the corners (0, 0), (1, 0), (1, 1), (0, 1).
double bilinear(const std::array<double, 4>& at, double s, double t) {
  return at[0] * (1.0 - s) * (1.0 - t) + at[1] * s * (1.0 - t) + at[2] * s * t + at[3] * (1.0 - s) * t;
}

Json variableOffset(const std::string& face, const std::array<double, 4>& at, const std::string& method) {
  return {{"faces", {face}}, {"offsetA", at[0]}, {"offsetB", at[1]}, {"offsetC", at[2]}, {"offsetD", at[3]}, {"method", method}};
}

// The point of the offset at fractions s and t lies `expected` from the point of the face there, along its normal.
void checkOffsetAt(const kernel::Solid& face, const kernel::Solid& offset, double s, double t, double expected, double tolerance = 1e-5) {
  const auto from = face.facePointAt(1, s, t);
  const auto to = offset.facePointAt(1, s, t);
  checkPoint(to.point, {from.point[0] + expected * from.normal[0], from.point[1] + expected * from.normal[1], from.point[2] + expected * from.normal[2]}, tolerance);
}

}  // namespace

TEST_CASE("a face is offset by distances that vary between four points") {
  Document document = plate();
  const std::array<double, 4> corners{1.0, 2.0, 4.0, 3.0};
  const auto offset = document.add("variableOffset", variableOffset("boundedPlane:2:face", corners, "linear"));
  REQUIRE(errorOf(document, offset).empty());
  CHECK(infoOf(document, offset)["bodies"] == Json::array({"3"}));
  CHECK(kindOf(document, "3") == "sheet");
  const kernel::Solid& plane = bodyOf(document, "2");
  const auto stats = bodyOf(document, "3").stats();
  CHECK(stats.valid);
  CHECK(stats.faces == 1);
  CHECK(stats.edges == 4);
  CHECK(bodyOf(document, "3").faceNames() == std::vector<std::string>{"variableOffset:3:boundedPlane:2:face"});
  for (const auto& [s, t] : {std::pair{0.0, 0.0}, std::pair{1.0, 0.0}, std::pair{1.0, 1.0}, std::pair{0.0, 1.0}, std::pair{0.25, 0.5}, std::pair{0.6, 0.3}, std::pair{0.5, 0.5}}) {
    checkOffsetAt(bodyOf(document, "2"), bodyOf(document, "3"), s, t, bilinear(corners, s, t));
  }
  // The area of X(s, t) = P(s, t) + d(s, t) n over the plate, by the midpoint rule.
  const auto p00 = plane.facePointAt(1, 0.0, 0.0).point;
  const auto p10 = plane.facePointAt(1, 1.0, 0.0).point;
  const auto p01 = plane.facePointAt(1, 0.0, 1.0).point;
  const double lu = std::hypot(p10[0] - p00[0], p10[1] - p00[1], p10[2] - p00[2]);
  const double lv = std::hypot(p01[0] - p00[0], p01[1] - p00[1], p01[2] - p00[2]);
  CHECK_THAT(lu * lv, WithinRel(600.0, 1e-9));
  constexpr int steps = 400;
  double integral = 0.0;
  for (int i = 0; i < steps; ++i) {
    for (int j = 0; j < steps; ++j) {
      const double s = (i + 0.5) / steps;
      const double t = (j + 0.5) / steps;
      const double ds = (corners[1] - corners[0]) * (1.0 - t) + (corners[2] - corners[3]) * t;
      const double dt = (corners[3] - corners[0]) * (1.0 - s) + (corners[2] - corners[1]) * s;
      integral += std::sqrt(lu * lu * lv * lv + lu * lu * dt * dt + lv * lv * ds * ds) / (steps * steps);
    }
  }
  CHECK_THAT(stats.area, WithinRel(integral, 1e-6));
  checkHistory(document);

  // Cubic: the same corners, flat across them, the law taken at 3x^2 - 2x^3.
  const auto eased = [](double x) { return x * x * (3.0 - 2.0 * x); };
  document.update(offset, variableOffset("boundedPlane:2:face", corners, "cubic"));
  REQUIRE(errorOf(document, offset).empty());
  for (const auto& [s, t] : {std::pair{0.0, 0.0}, std::pair{1.0, 1.0}, std::pair{0.25, 0.5}, std::pair{0.8, 0.1}}) {
    checkOffsetAt(bodyOf(document, "2"), bodyOf(document, "3"), s, t, bilinear(corners, eased(s), eased(t)), 1e-4);
  }

  // Points inside the face: the law goes through the distances there, and on beyond them.
  Json inside = variableOffset("boundedPlane:2:face", corners, "linear");
  inside["locations"] = {{0.2, 0.2}, {0.8, 0.2}, {0.8, 0.8}, {0.2, 0.8}};
  document.update(offset, inside);
  REQUIRE(errorOf(document, offset).empty());
  const std::array<std::array<double, 2>, 4> points{{{0.2, 0.2}, {0.8, 0.2}, {0.8, 0.8}, {0.2, 0.8}}};
  for (std::size_t k = 0; k < 4; ++k) {
    checkOffsetAt(bodyOf(document, "2"), bodyOf(document, "3"), points[k][0], points[k][1], corners[k]);
  }
  checkOffsetAt(bodyOf(document, "2"), bodyOf(document, "3"), 0.0, 0.0, bilinear(corners, -1.0 / 3.0, -1.0 / 3.0));

  CHECK(contains(refusal([&] { document.update(offset, variableOffset("boundedPlane:2:face", {0.0, 0.0, 0.0, 0.0}, "linear")); }), "all null"));
  Json inLine = variableOffset("boundedPlane:2:face", corners, "linear");
  inLine["locations"] = {{0.0, 0.0}, {0.5, 0.0}, {1.0, 0.0}, {0.0, 1.0}};
  CHECK(contains(refusal([&] { document.update(offset, inLine); }), "do not fix the offset"));
  checkSound(document);
}

TEST_CASE("the side of a cylinder is offset by four distances, its seam kept") {
  Document round = cylinder();
  const std::string side = bodyOf(round, "2").faceNames().front();
  const double sense = round.evaluate("normal", {{"normal", {{"type", "face"}, {"name", side}}}, {"at", {9.0, 0.0, 4.0}}})["normal"][0].get<double>();
  const auto offset = round.add("variableOffset", variableOffset(side, {2.0, 2.0, 2.0, 2.0}, "cubic"));
  REQUIRE(errorOf(round, offset).empty());
  const auto stats = bodyOf(round, "3").stats();
  CHECK(stats.valid);
  CHECK(stats.faces == 1);
  CHECK(stats.edges == 3);
  CHECK_THAT(stats.area, WithinRel(2.0 * pi * (5.0 + 2.0 * sense) * 10.0, 1e-5));
  for (const auto& [s, t] : {std::pair{0.0, 0.0}, std::pair{0.3, 0.7}, std::pair{1.0, 1.0}}) {
    checkOffsetAt(bodyOf(round, "2"), bodyOf(round, "3"), s, t, 2.0, 1e-4);
  }
  // A circle through 33 points is within about 1e-5 of the radius.
  // Varying along the axis only: the side of a frustum of radii 6 and 8.
  round.update(offset, variableOffset(side, {sense, sense, 3.0 * sense, 3.0 * sense}, "linear"));
  REQUIRE(errorOf(round, offset).empty());
  const kernel::Solid& cone = bodyOf(round, "3");
  CHECK(cone.stats().valid);
  const auto low = cone.facePointAt(1, 0.4, 0.0).point;
  const auto high = cone.facePointAt(1, 0.4, 1.0).point;
  const double lowRadius = std::hypot(low[0], low[1]);
  const double highRadius = std::hypot(high[0], high[1]);
  CHECK_THAT(std::min(lowRadius, highRadius), WithinAbs(6.0, 1e-4));
  CHECK_THAT(std::max(lowRadius, highRadius), WithinAbs(8.0, 1e-4));
  CHECK_THAT(cone.stats().area, WithinRel(pi * (6.0 + 8.0) * std::hypot(10.0, 2.0), 1e-5));
  CHECK(contains(refusal([&] { round.update(offset, variableOffset(side, {-6.0 * sense, -6.0 * sense, -sense, -sense}, "linear")); }), "centre of curvature"));
  checkSound(round);
}

namespace {

// The plate cut by lines at x = 10 and x = 20: the middle strip bridges the
// left one, at the offset of the feature, and the right one, 3 above.
Json panel(const std::string& continuity, const std::string& output = "newBody") {
  return {{"faces", {"boundedPlane:2:face"}},
          {"boundary", {curveRef(3), curveRef(4)}},
          {"regions", {{{"point", at(15.0, 10.0, 0.0)}, {"bridge", true}}, {{"point", at(25.0, 10.0, 0.0)}, {"offset", 3.0}}}},
          {"continuity", continuity},
          {"output", output}};
}

Document stripPlate() {
  Document document = plate();
  document.add("line", {{"points", {at(10.0, -5.0, 0.0), at(10.0, 25.0, 0.0)}}});
  document.add("line", {{"points", {at(20.0, -5.0, 0.0), at(20.0, 25.0, 0.0)}}});
  return document;
}

// The tangent bridge across a strip from 0 to 1: t^2 / (t^2 + (1 - t)^2).
double tangentLaw(double t) { return t * t / (t * t + (1.0 - t) * (1.0 - t)); }

// The panel passes through the point at `height` above the plate at (x, y), and its normal there.
std::array<double, 3> panelNormalAt(const kernel::Solid& panel, double x, double y, double height, double tolerance) {
  CAPTURE(x, y, height);
  const auto near = panel.nearestFace({x, y, height});
  CHECK(std::hypot(near.point[0] - x, near.point[1] - y, near.point[2] - height) < tolerance);
  return near.normal;
}

double angleBetween(const std::array<double, 3>& a, const std::array<double, 3>& b) {
  const double dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  return std::acos(std::clamp(dot / std::hypot(a[0], a[1], a[2]) / std::hypot(b[0], b[1], b[2]), -1.0, 1.0));
}

}  // namespace

TEST_CASE("a face cut into regions is offset region by region, bridges joining them") {
  Document document = stripPlate();
  REQUIRE(bodyOf(document, "2").nearestFace({15.0, 10.0, 0.0}).normal[2] > 0.999999);
  const auto offset = document.add("variableOffsetFace", panel("g0"));
  REQUIRE(errorOf(document, offset).empty());
  CHECK(infoOf(document, offset)["bodies"] == Json::array({"5"}));
  CHECK(kindOf(document, "5") == "sheet");
  // Connected: a ramp from 0 to 3 across the middle.
  checkPlate(document, "5", 400.0 + 20.0 * std::sqrt(109.0), 3, 10);
  CHECK(bodyOf(document, "5").faceNames() == std::vector<std::string>(3, "variableOffsetFace:5:boundedPlane:2:face"));
  const kernel::Solid& ramp = bodyOf(document, "5");
  for (const double x : {2.0, 8.0, 11.0, 15.0, 19.0, 22.0, 28.0}) {
    panelNormalAt(ramp, x, 10.0, std::clamp(0.3 * (x - 10.0), 0.0, 3.0), 1e-6);
  }
  CHECK_THAT(angleBetween(panelNormalAt(ramp, 19.999, 10.0, 2.9997, 1e-6), panelNormalAt(ramp, 20.001, 10.0, 3.0, 1e-6)), WithinAbs(std::atan(0.3), 1e-4));
  checkHistory(document);

  // Tangent: level with both strips where it meets them.
  document.update(offset, panel("g1"));
  const kernel::Solid& tangent = bodyOf(document, "5");
  const auto stats = tangent.stats();
  CHECK(stats.valid);
  CHECK(stats.faces == 3);
  CHECK(stats.edges == 10);
  for (const double x : {11.0, 12.5, 15.0, 17.0, 19.0}) {
    panelNormalAt(tangent, x, 7.0, 3.0 * tangentLaw((x - 10.0) / 10.0), 1e-5);
  }
  for (const double x : {10.0, 20.0}) {
    CHECK(angleBetween(panelNormalAt(tangent, x - 1e-3, 10.0, x < 15.0 ? 0.0 : 3.0, 1e-5), panelNormalAt(tangent, x + 1e-3, 10.0, x < 15.0 ? 0.0 : 3.0, 1e-5)) < 1e-4);
  }
  // The area of the bridge, 20 wide, along the slope of the law, by Simpson's rule.
  constexpr int steps = 2000;
  double length = 0.0;
  for (int k = 0; k <= steps; ++k) {
    const double t = static_cast<double>(k) / steps;
    const double h = 1e-6;
    const double slope = 3.0 * (tangentLaw(std::min(1.0, t + h)) - tangentLaw(std::max(0.0, t - h))) / (std::min(1.0, t + h) - std::max(0.0, t - h)) / 10.0;
    length += (k == 0 || k == steps ? 1.0 : (k % 2 == 1 ? 4.0 : 2.0)) * std::sqrt(1.0 + slope * slope) * 10.0 / steps / 3.0;
  }
  CHECK_THAT(stats.area, WithinRel(400.0 + 20.0 * length, 1e-6));

  // Reversed, the right strip goes 3 below and the feature's offset moves the left one.
  Json reversed = panel("g0");
  reversed["reverse"] = true;
  reversed["offset"] = 1.0;
  document.update(offset, reversed);
  for (const double x : {5.0, 15.0, 25.0}) {
    panelNormalAt(bodyOf(document, "5"), x, 10.0, x < 10.0 ? -1.0 : (x > 20.0 ? -3.0 : -1.0 - 0.2 * (x - 10.0)), 1e-6);
  }

  // Offset Original Body: the plate itself becomes the panel.
  document.update(offset, panel("g0", "original"));
  REQUIRE(document.bodies().size() == 1);
  checkPlate(document, "2", 400.0 + 20.0 * std::sqrt(109.0), 3, 10);
  CHECK(bodyOf(document, "2").faceNames() == std::vector<std::string>(3, "boundedPlane:2:face"));
  CHECK(infoOf(document, offset)["body"] == "2");
  checkSound(document);

  Json alone = panel("g0");
  alone["regions"] = {{{"point", at(25.0, 10.0, 0.0)}, {"bridge", true}}};
  CHECK(contains(refusal([&] { document.update(offset, alone); }), "only one region"));
  Json twice = panel("g0");
  twice["regions"] = {{{"point", at(25.0, 10.0, 0.0)}, {"offset", 1.0}}, {{"point", at(26.0, 10.0, 0.0)}, {"offset", 2.0}}};
  CHECK(contains(refusal([&] { document.update(offset, twice); }), "designate the same region"));
  Json flat = panel("g0");
  flat["regions"] = {{{"point", at(15.0, 10.0, 0.0)}, {"bridge", true}}};
  CHECK(contains(refusal([&] { document.update(offset, flat); }), "every region stays on the face"));
}

TEST_CASE("a face of a solid is offset in place by regions inside its edges") {
  Document document;
  document.add("block", {{"origin", at(0.0, 0.0, 0.0)}, {"dx", 30.0}, {"dy", 20.0}, {"dz", 10.0}});
  document.add("circle", {{"radius", 5.0}, {"center", at(15.0, 10.0, 10.0)}});
  document.add("circle", {{"radius", 8.0}, {"center", at(15.0, 10.0, 10.0)}});
  const kernel::Solid& block = bodyOf(document, "1");
  const std::string top = block.faceNames()[block.nearestFace({15.0, 10.0, 11.0}).face - 1];
  Json params = {{"faces", {top}},
                 {"body", "1"},
                 {"boundary", {curveRef(2), curveRef(3)}},
                 {"regions", {{{"point", at(15.0, 10.0, 10.0)}, {"offset", 2.0}}, {{"point", at(15.0, 16.5, 10.0)}, {"bridge", true}}}},
                 {"continuity", "g1"},
                 {"output", "original"}};
  const auto offset = document.add("variableOffsetFace", params);
  REQUIRE(errorOf(document, offset).empty());
  REQUIRE(document.bodies().size() == 1);
  const kernel::Solid& bumped = bodyOf(document, "1");
  const auto stats = bumped.stats();
  CHECK(stats.valid);
  CHECK(stats.faces == 8);
  CHECK(stats.edges == 14);
  // The disc 2 above, and the ring rising to it tangent at both circles.
  constexpr int steps = 3000;
  double ring = 0.0;
  for (int k = 0; k <= steps; ++k) {
    const double rho = 5.0 + 3.0 * k / steps;
    ring += (k == 0 || k == steps ? 1.0 : (k % 2 == 1 ? 4.0 : 2.0)) * 2.0 * pi * rho * 2.0 * tangentLaw((8.0 - rho) / 3.0) * 3.0 / steps / 3.0;
  }
  CHECK_THAT(bumped.volume(), WithinRel(6000.0 + 50.0 * pi + ring, 1e-6));
  const auto lawHeight = [](double rho) { return rho <= 5.0 ? 2.0 : (rho >= 8.0 ? 0.0 : 2.0 * tangentLaw((8.0 - rho) / 3.0)); };
  for (const double rho : {0.0, 3.0, 5.5, 6.5, 7.5, 9.0}) {
    const double height = lawHeight(rho);
    panelNormalAt(bumped, 15.0 + rho * 0.6, 10.0 + rho * 0.8, 10.0 + height, 2e-6);
  }
  // Each face's normal 0.001 either side of each circle against the law's: the
  // law itself parts them by about 0.0004 rad there.
  const auto lawNormal = [&](double rho) {
    const double slope = (lawHeight(rho + 1e-7) - lawHeight(rho - 1e-7)) / 2e-7;
    return std::array<double, 3>{-slope, 0.0, 1.0};
  };
  for (const double rho : {5.0, 8.0}) {
    const auto inside = bumped.nearestFace({15.0 + rho - 1e-3, 10.0, 10.0 + lawHeight(rho - 1e-3)});
    const auto outside = bumped.nearestFace({15.0 + rho + 1e-3, 10.0, 10.0 + lawHeight(rho + 1e-3)});
    CAPTURE(rho, inside.face, inside.point, inside.normal, outside.face, outside.point, outside.normal);
    CHECK(inside.face != outside.face);
    CHECK(angleBetween(inside.normal, lawNormal(rho - 1e-3)) < 1e-4);
    CHECK(angleBetween(outside.normal, lawNormal(rho + 1e-3)) < 1e-4);
  }
  const auto names = bumped.faceNames();
  CHECK(std::count(names.begin(), names.end(), top) == 3);
  checkSound(document);

  params["offset"] = 1.0;
  CHECK(contains(refusal([&] { document.update(offset, params); }), "stay at 0"));
}
