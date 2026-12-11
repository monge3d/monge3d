// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "wireframe_support.hpp"

using namespace support;

namespace {

const double root2 = std::numbers::sqrt2;
const double root3 = std::numbers::sqrt3;

Json frameOf(const Document& document, std::uint32_t id) { return infoOf(document, id)["frame"]; }
Json axisOf(const Document& document, std::uint32_t id) { return infoOf(document, id)["axis"]; }

void checkAxis(const Json& axis, const Triple& point, const Triple& direction) {
  INFO(axis.dump());
  checkPoint(triple(axis["point"]), point);
  checkPoint(triple(axis["direction"]), direction);
}

// A cylinder of radius 10 and height 30 about Z, feature 1.
Document cylinder() {
  Document document;
  document.add("cylinder", {{"diameter", 20.0}, {"height", 30.0}});
  return document;
}

}  // namespace

TEST_CASE("curves are projected onto a plane or a face, along its normal or along a vector") {
  Document document = block();
  document.add("line", {{"points", {at(0.0, 5.0, 25.0), at(10.0, 5.0, 35.0)}}});
  document.add("projectCurve", {{"curves", curveRef(3)}, {"onto", datum("XY")}});
  CHECK_THAT(lengthOf(document, 4), WithinRel(10.0, 1e-12));
  CHECK(curveOf(document, 4).edgeNames() == std::vector<std::string>{"curve:3:line"});
  checkPoint(triple(infoOf(document, 4)["start"]), {0.0, 5.0, 0.0});
  checkPoint(triple(infoOf(document, 4)["end"]), {10.0, 5.0, 0.0});
  CHECK(dependsOn(document, 4) == std::vector<std::uint32_t>{3});

  document.add("projectCurve", {{"curves", {curveRef(3)}}, {"onto", datum("XY")}, {"direction", at(1.0, 0.0, -1.0)}});
  checkPoint(triple(infoOf(document, 5)["start"]), {25.0, 5.0, 0.0});
  checkPoint(triple(infoOf(document, 5)["end"]), {45.0, 5.0, 0.0});

  // A circle seen at 45 degrees lands as an ellipse: its length lies between those of its two circles.
  document.add("circle", {{"center", at(0.0, 0.0, 40.0)}, {"radius", 4.0}});
  document.add("projectCurve", {{"curves", {curveRef(6)}}, {"onto", datum("XY")}, {"direction", at(1.0, 0.0, -1.0)}});
  CHECK(infoOf(document, 7)["closed"] == true);
  CHECK_THAT(lengthOf(document, 7), WithinRel(8.0 * pi, 1e-9));
  CHECK_THAT(curveOf(document, 7).nearestTo({44.0, 0.0, 0.0}).distance, WithinAbs(0.0, 1e-7));

  // Onto the top face of the block the line is cut to the face.
  document.add("line", {{"points", {at(-10.0, 10.0, 30.0), at(20.0, 10.0, 30.0)}}});
  document.add("projectCurve", {{"curves", {curveRef(8)}}, {"onto", faceRef("extrude:2:end")}});
  CHECK_THAT(lengthOf(document, 9), WithinRel(20.0, 1e-9));
  CHECK(curveOf(document, 9).edgeNames() == std::vector<std::string>{"curve:8:line"});
  CHECK_THAT(curveOf(document, 9).nearestTo({0.0, 10.0, 20.0}).distance, WithinAbs(0.0, 1e-7));
  CHECK_THAT(curveOf(document, 9).nearestTo({20.0, 10.0, 20.0}).distance, WithinAbs(0.0, 1e-7));
  document.add("projectCurve", {{"curves", {curveRef(8)}}, {"onto", faceRef("extrude:2:end")}, {"direction", at(0.0, 0.0, -1.0)}});
  CHECK_THAT(lengthOf(document, 10), WithinRel(20.0, 1e-9));

  // The block grows: the projection on its face is longer, and higher.
  document.update(1, rectangle(datum("XY"), -5.0, 0.0, width, depth));
  document.update(2, {{"sketch", 1}, {"end", 24.0}});
  CHECK_THAT(lengthOf(document, 9), WithinRel(25.0, 1e-9));
  CHECK_THAT(curveOf(document, 9).nearestTo({-5.0, 10.0, 24.0}).distance, WithinAbs(0.0, 1e-7));
  checkSound(document);

  CHECK(contains(refusal([&] { document.add("projectCurve", {{"curves", {curveRef(3)}}, {"onto", datum("XY")}, {"direction", at(1.0, 0.0, 0.0)}}); }),
                 "lies in the plane"));
  document.add("line", {{"points", {at(1.0, 1.0, 30.0), at(1.0, 1.0, 40.0)}}});
  CHECK(contains(refusal([&] { document.add("projectCurve", {{"curves", {curveRef(11)}}, {"onto", datum("XY")}}); }), "onto a single point"));
  document.add("line", {{"points", {at(100.0, 10.0, 30.0), at(120.0, 10.0, 30.0)}}});
  CHECK(contains(refusal([&] { document.add("projectCurve", {{"curves", {curveRef(12)}}, {"onto", faceRef("extrude:2:end")}}); }),
                 "does not land on the face"));
  document.setSuppressed(8, true);
  CHECK(contains(errorOf(document, 9), "missing or suppressed"));
  document.setSuppressed(8, false);
  document.setSuppressed(2, true);
  CHECK(contains(errorOf(document, 9), "no longer exists"));
  CHECK(errorOf(document, 4).empty());
}

TEST_CASE("an intersection curve is where two faces meet, or where a plane cuts a face or a body") {
  Document document = block();
  document.add("datumPlane", {{"plane", datum("XY")}, {"distance", 10.0}});
  document.add("intersectionCurve", {{"object", "2"}, {"object2", featureRef(3)}});
  CHECK_THAT(lengthOf(document, 4), WithinRel(130.0, 1e-12));
  CHECK(infoOf(document, 4)["closed"] == true);
  const auto names = curveOf(document, 4).edgeNames();
  CHECK(names.size() == 4);
  CHECK(std::find(names.begin(), names.end(), "intersection(extrude:2:side:11|plane)") != names.end());
  CHECK(std::find(names.begin(), names.end(), "intersection(extrude:2:side:13|plane)") != names.end());
  const auto front = curveOf(document, 4).edgeByName("intersection(extrude:2:side:11|plane)");
  REQUIRE(front.has_value());
  CHECK_THAT(curveOf(document, 4).edgeGeometry(front.value_or(0)).length, WithinRel(width, 1e-12));
  checkPoint(triple(infoOf(document, 4)["frame"]["normal"]), {0.0, 0.0, 1.0});
  CHECK(dependsOn(document, 4) == std::vector<std::uint32_t>{2, 3});

  document.add("intersectionCurve", {{"object", faceRef("extrude:2:end")}, {"object2", {{"type", "datum"}, {"name", "XZ"}, {"reverse", true}}}});
  CHECK_THAT(lengthOf(document, 5), WithinRel(width, 1e-12));
  document.add("intersectionCurve", {{"object", faceRef("extrude:2:end")}, {"object2", faceRef("extrude:2:side:12")}});
  CHECK_THAT(lengthOf(document, 6), WithinRel(depth, 1e-12));
  CHECK(curveOf(document, 6).edgeNames() == std::vector<std::string>{"intersection(extrude:2:end|extrude:2:side:12)"});

  // A cylinder cut by a plane at 45 degrees: the cut is as long as the ellipse of half-axes 10 and 10 * sqrt(2).
  document.add("cylinder", {{"point", at(100.0, 0.0, 0.0)}, {"diameter", 20.0}, {"height", 60.0}});
  document.add("datumPlane", {{"type", "pointAndDirection"}, {"point", at(100.0, 0.0, 30.0)}, {"direction", at(1.0, 0.0, 1.0)}});
  document.add("intersectionCurve", {{"object", faceRef("cylinder:7:wall")}, {"object2", featureRef(8)}});
  CHECK_THAT(lengthOf(document, 9), WithinRel(76.40395578, 1e-8));
  CHECK_THAT(curveOf(document, 9).nearestTo({110.0, 0.0, 20.0}).distance, WithinAbs(0.0, 1e-6));

  // The plane rises with the block: the section follows, then finds nothing.
  document.update(3, {{"plane", datum("XY")}, {"distance", 19.0}});
  CHECK_THAT(curveOf(document, 4).nearestTo({0.0, 0.0, 19.0}).distance, WithinAbs(0.0, 1e-7));
  checkSound(document);
  document.update(3, {{"plane", datum("XY")}, {"distance", 50.0}});
  CHECK(contains(errorOf(document, 4), "do not meet"));
  CHECK(document.reference().curves.count(4) == 0);

  CHECK(contains(refusal([&] { document.add("intersectionCurve", {{"object", datum("XY")}, {"object2", datum("XZ")}}); }), "a datum axis"));
  CHECK(contains(refusal([&] { document.add("intersectionCurve", {{"object", "9"}, {"object2", datum("XZ")}}); }), "no longer exists"));
}

TEST_CASE("a planar curve is offset in its plane, outwards for a loop and to the right of an open curve") {
  Document document;
  document.add("rectangle", {{"point", at(0.0, 0.0, 0.0)}, {"point2", at(30.0, 20.0, 0.0)}});
  document.addExpression({"gap", "2", "length"});
  document.add("offsetCurve", {{"curve", curveRef(1)}, {"distance", "gap"}});
  CHECK_THAT(lengthOf(document, 2), WithinRel(116.0, 1e-12));
  CHECK(curveOf(document, 2).edgeNames() ==
        std::vector<std::string>{"curve:1:side:1", "curve:1:side:2", "curve:1:side:3", "curve:1:side:4"});
  checkPoint(curveOf(document, 2).edgeGeometry(1).start, {-2.0, -2.0, 0.0});
  checkPoint(curveOf(document, 2).edgeGeometry(1).end, {32.0, -2.0, 0.0});
  document.add("offsetCurve", {{"curve", curveRef(1)}, {"distance", -2.0}});
  CHECK_THAT(lengthOf(document, 3), WithinRel(84.0, 1e-12));
  document.add("offsetCurve", {{"curve", curveRef(1)}, {"distance", 2.0}, {"reverse", true}});
  CHECK_THAT(lengthOf(document, 4), WithinRel(84.0, 1e-12));

  // An open curve: a line then an arc that leaves it tangentially. To its right is below the line and outside the arc.
  document.add("line", {{"points", {at(0.0, 0.0, 50.0), at(10.0, 0.0, 50.0)}}});
  document.add("arc", {{"type", "centre"}, {"center", at(10.0, 5.0, 50.0)}, {"startPoint", at(10.0, 0.0, 50.0)}, {"endPoint", at(15.0, 5.0, 50.0)}});
  document.add("offsetCurve", {{"curve", {curveRef(5), curveRef(6)}}, {"distance", 1.0}, {"plane", {{"type", "datum"}, {"name", "XY"}}}});
  CHECK_THAT(lengthOf(document, 7), WithinRel(10.0 + 3.0 * pi, 1e-12));
  checkPoint(triple(infoOf(document, 7)["start"]), {0.0, -1.0, 50.0});
  checkPoint(triple(infoOf(document, 7)["end"]), {16.0, 5.0, 50.0});
  CHECK(curveOf(document, 7).edgeNames() == std::vector<std::string>{"curve:5:line", "curve:6:arc"});
  document.add("offsetCurve", {{"curve", {curveRef(5), curveRef(6)}}, {"distance", -1.0}, {"plane", datum("XY")}});
  CHECK_THAT(lengthOf(document, 8), WithinRel(10.0 + 2.0 * pi, 1e-12));
  checkPoint(triple(infoOf(document, 8)["end"]), {14.0, 5.0, 50.0});

  // A sharp corner of an open curve is extended on its outside and cut on its inside.
  document.add("compositeCurve", {{"curves", {curveEdge(1, "side:1"), curveEdge(1, "side:2")}}});
  document.add("offsetCurve", {{"curve", curveRef(9)}, {"distance", 3.0}});
  CHECK_THAT(lengthOf(document, 10), WithinRel(33.0 + 23.0, 1e-12));
  CHECK(curveOf(document, 10).edgeNames() == std::vector<std::string>{"curve:9:curve:1:side:1", "curve:9:curve:1:side:2"});

  document.add("circle", {{"radius", 5.0}, {"axis", at(0.0, 0.0, -1.0)}});
  document.add("offsetCurve", {{"curve", curveRef(11)}, {"distance", 1.0}});
  CHECK_THAT(lengthOf(document, 12), WithinRel(12.0 * pi, 1e-12));

  document.updateExpression("gap", "5", "");
  CHECK_THAT(lengthOf(document, 2), WithinRel(140.0, 1e-12));
  document.update(1, {{"point", at(0.0, 0.0, 0.0)}, {"point2", at(40.0, 20.0, 0.0)}});
  CHECK_THAT(lengthOf(document, 2), WithinRel(160.0, 1e-12));
  CHECK_THAT(lengthOf(document, 10), WithinRel(43.0 + 23.0, 1e-12));
  checkSound(document);

  CHECK(contains(refusal([&] { document.add("offsetCurve", {{"curve", curveRef(1)}, {"distance", 0.0}}); }), "distance is null"));
  CHECK(contains(refusal([&] { document.add("offsetCurve", {{"curve", curveRef(1)}, {"distance", -10.0}}); }), "vanishes"));
  CHECK(contains(refusal([&] { document.add("offsetCurve", {{"curve", curveRef(11)}, {"distance", -5.0}}); }), "the arc would vanish"));
  CHECK(contains(refusal([&] { document.add("offsetCurve", {{"curve", curveRef(5)}, {"distance", 1.0}}); }), "give the plane"));
  CHECK(contains(refusal([&] { document.add("offsetCurve", {{"curve", curveRef(1)}, {"distance", 1.0}, {"plane", datum("XZ")}}); }),
                 "does not lie in the plane"));
  CHECK(contains(refusal([&] { document.add("offsetCurve", {{"curve", {curveRef(1), curveRef(5)}}, {"distance", 1.0}, {"plane", datum("XY")}}); }),
                 "does not lie in the plane"));
  document.updateExpression("gap", "-12", "");
  CHECK(contains(errorOf(document, 2), "vanishes"));
}

TEST_CASE("edges of a body, or the boundary of a face, are taken as a curve that follows the body, and curves are joined into one") {
  Document document = block();
  document.add("extractCurve", {{"edges", {frontTopEdge}}});
  CHECK_THAT(lengthOf(document, 3), WithinRel(width, 1e-12));
  CHECK(curveOf(document, 3).edgeNames() == std::vector<std::string>{frontTopEdge});
  CHECK(dependsOn(document, 3) == std::vector<std::uint32_t>{2});

  document.add("extractCurve", {{"face", faceRef("extrude:2:end")}});
  CHECK_THAT(lengthOf(document, 4), WithinRel(2.0 * (width + depth), 1e-12));
  CHECK(infoOf(document, 4)["closed"] == true);
  CHECK(infoOf(document, 4)["body"] == "2");
  CHECK(curveOf(document, 4).edgeByName(frontTopEdge).has_value());
  checkPoint(triple(infoOf(document, 4)["frame"]["normal"]), {0.0, 0.0, 1.0});

  // By id, as the interface picks them: stored by name.
  const auto id = bodyOf(document, "2").edgeByName(frontTopEdge);
  REQUIRE(id.has_value());
  document.add("extractCurve", {{"edgeIds", {id.value_or(0)}}});
  CHECK(document.state()["features"][4]["params"]["edges"] == Json::array({frontTopEdge}));

  document.add("line", {{"points", {at(0.0, 0.0, 20.0), at(0.0, 0.0, 40.0)}}});
  document.add("compositeCurve", {{"curves", {curveRef(6), edgeRef(frontTopEdge)}}});
  CHECK_THAT(lengthOf(document, 7), WithinRel(20.0 + width, 1e-12));
  CHECK(infoOf(document, 7)["chained"] == true);
  CHECK(curveOf(document, 7).edgeNames() == std::vector<std::string>{"curve:6:line", frontTopEdge});
  CHECK(curveOf(document, 7).vertexNames() == std::vector<std::string>{std::string("vertex(curve:6:line|") + frontTopEdge + ")", "end(curve:6:line)",
                                                                        std::string(curveOf(document, 7).vertexNames()[2])});
  checkPoint(triple(infoOf(document, 7)["start"]), {0.0, 0.0, 40.0});
  checkPoint(triple(infoOf(document, 7)["end"]), {40.0, 0.0, 20.0});
  CHECK(dependsOn(document, 7) == std::vector<std::uint32_t>{2, 6});

  // The sketch widens and a hole opens the top face: the boundary gains its circle.
  document.update(1, rectangle(datum("XY"), 0.0, 0.0, 50.0, depth));
  CHECK_THAT(lengthOf(document, 3), WithinRel(50.0, 1e-12));
  CHECK_THAT(lengthOf(document, 4), WithinRel(150.0, 1e-12));
  checkPoint(triple(infoOf(document, 7)["end"]), {50.0, 0.0, 20.0});
  checkSound(document);

  document.add("line", {{"points", {at(0.0, 0.0, 80.0), at(0.0, 5.0, 80.0)}}});
  document.add("compositeCurve", {{"curves", {curveRef(6), curveRef(8)}}});
  CHECK(infoOf(document, 9)["chained"] == false);
  CHECK(!infoOf(document, 9).contains("start"));

  CHECK(contains(refusal([&] { document.add("extractCurve", {{"edges", {"edge(nothing)"}}}); }), "no longer exists"));
  CHECK(contains(refusal([&] { document.add("extractCurve", {{"edges", Json::array()}}); }), "at least one edge"));
  CHECK(contains(refusal([&] { document.add("compositeCurve", {{"curves", Json::array()}}); }), "at least one curve"));
  document.setSuppressed(2, true);
  CHECK(contains(errorOf(document, 3), "no longer exists"));
  CHECK(contains(errorOf(document, 7), "no longer exists"));
}

TEST_CASE("a datum coordinate system is built from points, axes and planes, and exposes its origin, axes and planes") {
  Document document = block();
  document.add("datumCsys", {{"type", "originXPointYPoint"}, {"origin", at(1.0, 2.0, 3.0)}, {"xPoint", at(1.0, 12.0, 3.0)}, {"yPoint", at(-4.0, 9.0, 3.0)}});
  checkFrame(frameOf(document, 3), {1.0, 2.0, 3.0}, {0.0, 1.0, 0.0}, {-1.0, 0.0, 0.0}, {0.0, 0.0, 1.0});

  document.add("datumCsys", {{"type", "xAxisYAxisOrigin"}, {"xAxis", at(1.0, 1.0, 0.0)}, {"yAxis", at(0.0, 1.0, 0.0)}, {"origin", vertexRef(cornerName)}});
  checkFrame(frameOf(document, 4), {40.0, 0.0, 20.0}, {1.0 / root2, 1.0 / root2, 0.0}, {-1.0 / root2, 1.0 / root2, 0.0}, {0.0, 0.0, 1.0});
  // Without an origin, the system stands on the point of its first axis.
  document.add("datumCsys", {{"type", "xAxisYAxisOrigin"}, {"xAxis", edgeRef(frontTopEdge)}, {"yAxis", at(0.0, 0.0, 1.0)}});
  CHECK(std::abs(std::abs(triple(frameOf(document, 5)["x"])[0]) - 1.0) < 1e-12);
  CHECK_THAT(triple(frameOf(document, 5)["origin"])[2], WithinAbs(20.0, 1e-12));

  document.add("datumCsys", {{"type", "zAxisXAxisOrigin"}, {"zAxis", at(0.0, 1.0, 0.0)}, {"xAxis", at(1.0, 1.0, 0.0)}, {"origin", at(0.0, 0.0, 5.0)}});
  checkFrame(frameOf(document, 6), {0.0, 0.0, 5.0}, {1.0, 0.0, 0.0}, {0.0, 0.0, -1.0}, {0.0, 1.0, 0.0});
  document.add("datumCsys", {{"type", "zAxisYAxisOrigin"}, {"zAxis", at(0.0, 1.0, 0.0)}, {"yAxis", at(1.0, 1.0, 0.0)}, {"origin", at(0.0, 0.0, 5.0)}});
  checkFrame(frameOf(document, 7), {0.0, 0.0, 5.0}, {0.0, 0.0, 1.0}, {1.0, 0.0, 0.0}, {0.0, 1.0, 0.0});

  document.add("datumCsys", {{"type", "planeXAxisPoint"}, {"plane", faceRef("extrude:2:side:12")}, {"xAxis", at(0.0, 1.0, 1.0)}, {"point", at(90.0, 5.0, 6.0)}});
  checkFrame(frameOf(document, 8), {40.0, 5.0, 6.0}, {0.0, 1.0 / root2, 1.0 / root2}, {0.0, -1.0 / root2, 1.0 / root2}, {1.0, 0.0, 0.0});
  document.add("datumCsys", {{"type", "planeYAxisPoint"}, {"plane", datum("XY")}, {"yAxis", at(0.0, 3.0, 9.0)}, {"point", at(1.0, 1.0, 1.0)}});
  checkFrame(frameOf(document, 9), {1.0, 1.0, 0.0}, {1.0, 0.0, 0.0}, {0.0, 1.0, 0.0}, {0.0, 0.0, 1.0});

  document.add("datumCsys", {{"type", "threePlanes"}, {"planes", {faceRef("extrude:2:side:12"), faceRef("extrude:2:side:13"), faceRef("extrude:2:end")}}});
  checkFrame(frameOf(document, 10), {40.0, 25.0, 20.0}, {1.0, 0.0, 0.0}, {0.0, 1.0, 0.0}, {0.0, 0.0, 1.0});
  CHECK(dependsOn(document, 10) == std::vector<std::uint32_t>{2});

  // Its origin is a point, its axes are axes and its planes are planes, for any feature.
  document.add("point", {{"type", "existing"}, {"point", featureRef(10)}});
  checkPoint(pointOf(document, 11), {40.0, 25.0, 20.0});
  Json plane = featureRef(8);
  plane["plane"] = "XZ";
  document.add("sketch", rectangle(plane, 0.0, 0.0, 2.0, 3.0));
  // The XZ plane of the system: x along its X axis, y along its Z axis, which is the normal of the face.
  checkFrame(frameOf(document, 12), {40.0, 5.0, 6.0}, {0.0, 1.0 / root2, 1.0 / root2}, {1.0, 0.0, 0.0}, {0.0, 1.0 / root2, -1.0 / root2});
  Json axis = featureRef(10);
  axis["axis"] = "Y";
  document.add("datumAxis", {{"type", "pointAndDirection"}, {"point", featureRef(3)}, {"direction", axis}});
  checkAxis(axisOf(document, 13), {1.0, 2.0, 3.0}, {0.0, 1.0, 0.0});

  // The block grows: the systems built on it move with it, and what stands on them follows.
  document.update(2, {{"sketch", 1}, {"end", 30.0}});
  checkPoint(triple(frameOf(document, 10)["origin"]), {40.0, 25.0, 30.0});
  checkPoint(pointOf(document, 11), {40.0, 25.0, 30.0});
  checkPoint(triple(frameOf(document, 4)["origin"]), {40.0, 0.0, 30.0});
  checkSound(document);

  CHECK(contains(refusal([&] {
                   document.add("datumCsys", {{"type", "originXPointYPoint"}, {"origin", at(0.0, 0.0, 0.0)}, {"xPoint", at(1.0, 0.0, 0.0)}, {"yPoint", at(2.0, 0.0, 0.0)}});
                 }),
                 "in line"));
  CHECK(contains(refusal([&] {
                   document.add("datumCsys", {{"type", "originXPointYPoint"}, {"origin", at(0.0, 0.0, 0.0)}, {"xPoint", at(0.0, 0.0, 0.0)}, {"yPoint", at(2.0, 0.0, 0.0)}});
                 }),
                 "the same point"));
  CHECK(contains(refusal([&] { document.add("datumCsys", {{"type", "xAxisYAxisOrigin"}, {"xAxis", at(1.0, 0.0, 0.0)}, {"yAxis", at(-2.0, 0.0, 0.0)}}); }),
                 "are parallel"));
  CHECK(contains(refusal([&] {
                   document.add("datumCsys", {{"type", "threePlanes"}, {"planes", {faceRef("extrude:2:side:12"), faceRef("extrude:2:side:14"), faceRef("extrude:2:end")}}});
                 }),
                 "do not meet in one point"));
  CHECK(contains(refusal([&] { document.add("datumCsys", {{"type", "sideways"}}); }), "unknown type of datum coordinate system"));
  document.setSuppressed(2, true);
  CHECK(contains(errorOf(document, 10), "no longer exists"));
  CHECK(contains(errorOf(document, 11), "missing or suppressed"));
}

TEST_CASE("the work coordinate system is set from a system, a face, points or an offset, and what is entered in it stays where it was put") {
  Document document = block();
  checkFrame(document.state()["wcs"], {0.0, 0.0, 0.0}, {1.0, 0.0, 0.0}, {0.0, 1.0, 0.0}, {0.0, 0.0, 1.0});
  document.add("datumCsys", {{"translation", at(10.0, 0.0, 0.0)}, {"rotation", at(0.0, 0.0, 90.0)}});
  document.setWcs({{"csys", featureRef(3)}});
  checkFrame(document.state()["wcs"], {10.0, 0.0, 0.0}, {0.0, 1.0, 0.0}, {-1.0, 0.0, 0.0}, {0.0, 0.0, 1.0});

  // Coordinates given in the WCS are kept with the frame it had: the point stays when the WCS moves.
  document.add("point", {{"at", Json::array({5.0, "1+1", 3.0})}, {"relativeTo", "wcs"}});
  checkPoint(pointOf(document, 4), {8.0, 5.0, 3.0});
  const Json stored = document.state()["features"][3]["params"];
  CHECK(!stored.contains("relativeTo"));
  checkFrame(stored["frame"], {10.0, 0.0, 0.0}, {0.0, 1.0, 0.0}, {-1.0, 0.0, 0.0}, {0.0, 0.0, 1.0});
  CHECK(stored["at"][1] == "1+1");
  document.add("line", {{"points", {{{"type", "point"}, {"at", at(0.0, 0.0, 0.0)}, {"relativeTo", "wcs"}},
                                    {{"type", "point"}, {"at", at(0.0, -10.0, 0.0)}, {"relativeTo", "wcs"}}}}});
  checkPoint(triple(infoOf(document, 5)["end"]), {20.0, 0.0, 0.0});
  // A plane and an axis of the WCS are kept as what they are now.
  document.add("circle", {{"plane", {{"type", "wcs"}, {"plane", "XZ"}}}, {"center", at(0.0, 0.0, 0.0)}, {"radius", 2.0}});
  checkPoint(triple(infoOf(document, 6)["frame"]["normal"]), {1.0, 0.0, 0.0});
  document.add("datumAxis", {{"type", "curveFaceAxis"}, {"object", {{"type", "wcs"}, {"axis", "X"}}}});
  checkAxis(axisOf(document, 7), {10.0, 0.0, 0.0}, {0.0, 1.0, 0.0});
  // The system the WCS was copied from moves: the WCS and what was entered in it do not.
  document.update(3, {{"translation", at(0.0, 0.0, 77.0)}});
  checkFrame(document.state()["wcs"], {10.0, 0.0, 0.0}, {0.0, 1.0, 0.0}, {-1.0, 0.0, 0.0}, {0.0, 0.0, 1.0});
  checkPoint(pointOf(document, 4), {8.0, 5.0, 3.0});

  document.setWcs({{"plane", faceRef("extrude:2:side:12")}});
  checkFrame(document.state()["wcs"], {40.0, 0.0, 0.0}, {0.0, 1.0, 0.0}, {0.0, 0.0, 1.0}, {1.0, 0.0, 0.0});
  checkPoint(pointOf(document, 4), {8.0, 5.0, 3.0});
  Json onFace = faceRef("extrude:2:side:12");
  onFace["origin"] = vertexRef(cornerName);
  document.setWcs({{"plane", onFace}});
  checkPoint(triple(document.state()["wcs"]["origin"]), {40.0, 0.0, 20.0});

  document.setWcs({{"points", {at(1.0, 1.0, 1.0), at(1.0, 1.0, 9.0), at(1.0, 5.0, 5.0)}}});
  checkFrame(document.state()["wcs"], {1.0, 1.0, 1.0}, {0.0, 0.0, 1.0}, {0.0, 1.0, 0.0}, {-1.0, 0.0, 0.0});
  // An offset starts from the WCS as it is: along its own axes, then about them.
  document.setWcs({{"translation", at(2.0, 0.0, 0.0)}, {"rotation", at(90.0, 0.0, 0.0)}});
  checkFrame(document.state()["wcs"], {1.0, 1.0, 3.0}, {0.0, 0.0, 1.0}, {-1.0, 0.0, 0.0}, {0.0, -1.0, 0.0});
  document.setWcs({{"origin", at(7.0, 7.0, 7.0)}});
  checkFrame(document.state()["wcs"], {7.0, 7.0, 7.0}, {0.0, 0.0, 1.0}, {-1.0, 0.0, 0.0}, {0.0, -1.0, 0.0});
  document.setWcs({{"origin", at(0.0, 0.0, 1.0)}, {"xAxis", at(0.0, 2.0, 0.0)}, {"yAxis", at(0.0, 1.0, 1.0)}});
  checkFrame(document.state()["wcs"], {0.0, 0.0, 1.0}, {0.0, 1.0, 0.0}, {0.0, 0.0, 1.0}, {1.0, 0.0, 0.0});

  // It is saved with the part, undone and redone.
  const Document reopened = Document::load(document.save());
  CHECK(reopened.state()["wcs"] == document.state()["wcs"]);
  checkSound(document);
  document.undo();
  checkFrame(document.state()["wcs"], {7.0, 7.0, 7.0}, {0.0, 0.0, 1.0}, {-1.0, 0.0, 0.0}, {0.0, -1.0, 0.0});
  document.redo();
  checkPoint(triple(document.state()["wcs"]["origin"]), {0.0, 0.0, 1.0});
  document.setWcs({{"absolute", true}});
  CHECK(Document::load(document.save()).state()["wcs"] == Document().state()["wcs"]);
  checkPoint(pointOf(document, 4), {8.0, 5.0, 3.0});

  CHECK(contains(refusal([&] { document.setWcs({{"points", {at(0.0, 0.0, 0.0), at(1.0, 0.0, 0.0), at(2.0, 0.0, 0.0)}}}); }), "in line"));
  CHECK(contains(refusal([&] { document.setWcs({{"csys", featureRef(2)}}); }), "missing or suppressed"));
  CHECK(contains(refusal([&] { document.add("point", {{"at", at(0.0, 0.0, 0.0)}, {"relativeTo", "the moon"}}); }), "wcs or absolute"));
  checkFrame(document.state()["wcs"], {0.0, 0.0, 0.0}, {1.0, 0.0, 0.0}, {0.0, 1.0, 0.0}, {0.0, 0.0, 1.0});
}

TEST_CASE("datum planes pass through points, lines and curves, parallel or tangent to what they are given") {
  Document document = block();
  document.add("datumPlane", {{"type", "pointAndPlane"}, {"point", vertexRef(cornerName)}, {"plane", datum("XZ")}});
  checkFrame(frameOf(document, 3), {0.0, 0.0, 0.0}, {1.0, 0.0, 0.0}, {0.0, 0.0, 1.0}, {0.0, -1.0, 0.0});
  document.add("datumPlane", {{"type", "pointAndPlane"}, {"point", at(3.0, 4.0, 5.0)}, {"plane", faceRef("extrude:2:end")}});
  checkPoint(triple(frameOf(document, 4)["origin"]), {0.0, 0.0, 5.0});
  checkPoint(triple(frameOf(document, 4)["normal"]), {0.0, 0.0, 1.0});

  document.add("datumPlane", {{"type", "twoPoints"}, {"points", {at(1.0, 2.0, 3.0), at(1.0, 2.0, 9.0)}}});
  checkPoint(triple(frameOf(document, 5)["origin"]), {1.0, 2.0, 3.0});
  checkPoint(triple(frameOf(document, 5)["normal"]), {0.0, 0.0, 1.0});

  // Through a line and a point: the normal is the line crossed with the way to the point.
  document.add("line", {{"points", {at(0.0, 0.0, 0.0), at(10.0, 0.0, 0.0)}}});
  document.add("datumPlane", {{"type", "pointAndCurve"}, {"point", at(0.0, 5.0, 5.0)}, {"curve", curveRef(6)}});
  checkPoint(triple(frameOf(document, 7)["normal"]), {0.0, -1.0 / root2, 1.0 / root2});
  document.add("datumPlane", {{"type", "pointAndCurve"}, {"point", at(0.0, 5.0, 5.0)}, {"curve", axisDatum("Z")}});
  checkPoint(triple(frameOf(document, 8)["normal"]), {-1.0, 0.0, 0.0});
  // Of a curve that bends, normal to it where it is nearest to the point.
  document.add("circle", {{"radius", 10.0}});
  document.add("datumPlane", {{"type", "pointAndCurve"}, {"point", at(0.0, 30.0, 4.0)}, {"curve", curveRef(9)}});
  checkPoint(triple(frameOf(document, 10)["origin"]), {0.0, 10.0, 0.0});
  checkPoint(triple(frameOf(document, 10)["normal"]), {-1.0, 0.0, 0.0});

  // On a curve in space, at a place along it, normal to it, or holding its tangent.
  document.add("datumPlane", {{"type", "onCurve"}, {"curve", curveRef(9)}, {"location", {{"type", "percent"}, {"value", 25.0}}}});
  checkPoint(triple(frameOf(document, 11)["origin"]), {0.0, 10.0, 0.0});
  checkPoint(triple(frameOf(document, 11)["normal"]), {-1.0, 0.0, 0.0});
  document.add("datumPlane", {{"type", "onCurve"}, {"curve", curveRef(9)}, {"location", {{"type", "percent"}, {"value", 25.0}}}, {"orientation", "normal"}});
  checkPoint(triple(frameOf(document, 12)["normal"]), {0.0, -1.0, 0.0});
  document.add("datumPlane", {{"type", "onCurve"}, {"curve", curveRef(9)}, {"point", at(-50.0, 0.0, 3.0)}, {"orientation", "binormal"}});
  checkPoint(triple(frameOf(document, 13)["origin"]), {-10.0, 0.0, 0.0});
  checkPoint(triple(frameOf(document, 13)["normal"]), {0.0, 0.0, 1.0});

  document.add("datumPlane", {{"type", "bisector"}, {"plane", datum("XY")}, {"plane2", faceRef("extrude:2:end")}, {"percent", 25.0}});
  checkPoint(triple(frameOf(document, 14)["origin"]), {0.0, 0.0, 5.0});
  document.add("datumPlane", {{"type", "byCoefficients"}, {"direction", at(0.0, 3.0, 4.0)}, {"distance", 10.0}});
  checkPoint(triple(frameOf(document, 15)["origin"]), {0.0, 1.2, 1.6});
  checkPoint(triple(frameOf(document, 15)["normal"]), {0.0, 0.6, 0.8});
  // Through a planar curve: its plane.
  document.add("datumPlane", {{"type", "throughObject"}, {"object", curveRef(9)}});
  checkPoint(triple(frameOf(document, 16)["normal"]), {0.0, 0.0, 1.0});
  // A plane at an angle through a line in space.
  document.add("datumPlane", {{"type", "atAngle"}, {"plane", datum("XY")}, {"axis", curveRef(6)}, {"angle", 90.0}});
  checkPoint(triple(frameOf(document, 17)["normal"]), {0.0, -1.0, 0.0});
  document.add("datumPlane", {{"type", "threePoints"}, {"points", {Json{{"type", "curve"}, {"id", 6}, {"at", "start"}}, curveVertex(6, "end(line)"), at(0.0, 0.0, 5.0)}}});
  checkPoint(triple(frameOf(document, 18)["normal"]), {0.0, -1.0, 0.0});

  // The block grows and the line moves: the planes built on them follow.
  document.update(2, {{"sketch", 1}, {"end", 40.0}});
  checkPoint(triple(frameOf(document, 14)["origin"]), {0.0, 0.0, 10.0});
  document.update(6, {{"points", {at(0.0, 0.0, 0.0), at(0.0, 10.0, 0.0)}}});
  checkPoint(triple(frameOf(document, 7)["normal"]), {1.0, 0.0, 0.0});
  checkSound(document);

  CHECK(contains(refusal([&] { document.add("datumPlane", {{"type", "twoPoints"}, {"points", {at(1.0, 2.0, 3.0), at(1.0, 2.0, 3.0)}}}); }),
                 "the two points are the same"));
  CHECK(contains(refusal([&] { document.add("datumPlane", {{"type", "pointAndCurve"}, {"point", at(0.0, 5.0, 0.0)}, {"curve", curveRef(6)}}); }),
                 "the point is on the line"));
  CHECK(contains(refusal([&] {
                   document.add("datumPlane", {{"type", "onCurve"}, {"curve", curveRef(6)}, {"orientation", "normal"}});
                 }),
                 "the curve is straight"));
  CHECK(contains(refusal([&] {
                   document.add("datumPlane", {{"type", "bisector"}, {"plane", datum("XY")}, {"plane2", datum("XZ")}, {"percent", 25.0}});
                 }),
                 "between two parallel planes"));
  CHECK(contains(refusal([&] { document.add("datumPlane", {{"type", "byCoefficients"}, {"direction", at(0.0, 0.0, 0.0)}}); }), "cannot all be null"));
  document.setSuppressed(6, true);
  CHECK(contains(errorOf(document, 7), "missing or suppressed"));
}

TEST_CASE("a plane tangent to a cylinder passes through a point or a line, and one tangent to a sphere touches it towards a point") {
  Document document = cylinder();
  document.add("datumPlane", {{"type", "tangent"}, {"face", faceRef("cylinder:1:wall")}, {"throughPoint", at(20.0, 0.0, 7.0)}});
  // From a point at twice the radius, the plane touches 60 degrees round from it.
  checkPoint(triple(frameOf(document, 2)["normal"]), {0.5, root3 / 2.0, 0.0});
  CHECK_THAT(triple(frameOf(document, 2)["normal"])[0] * 20.0, WithinAbs(10.0, 1e-9));
  document.add("datumPlane", {{"type", "tangent"}, {"face", faceRef("cylinder:1:wall")}, {"throughPoint", at(20.0, 0.0, 7.0)}, {"alternate", true}});
  checkPoint(triple(frameOf(document, 3)["normal"]), {0.5, -root3 / 2.0, 0.0});
  document.add("line", {{"points", {at(0.0, 20.0, 0.0), at(0.0, 20.0, 5.0)}}});
  document.add("datumPlane", {{"type", "tangent"}, {"face", faceRef("cylinder:1:wall")}, {"throughLine", curveRef(4)}});
  checkPoint(triple(frameOf(document, 5)["normal"]), {-root3 / 2.0, 0.5, 0.0});

  document.add("sphere", {{"center", at(100.0, 0.0, 0.0)}, {"diameter", 10.0}});
  document.add("datumPlane", {{"type", "tangent"}, {"face", faceRef("sphere:6:surface")}, {"point", at(100.0, 0.0, 40.0)}});
  checkPoint(triple(frameOf(document, 7)["origin"]), {100.0, 0.0, 5.0});
  checkPoint(triple(frameOf(document, 7)["normal"]), {0.0, 0.0, 1.0});

  document.update(1, {{"diameter", 20.0 * root2}, {"height", 30.0}});
  checkPoint(triple(frameOf(document, 2)["normal"]), {1.0 / root2, 1.0 / root2, 0.0});
  checkSound(document);

  CHECK(contains(refusal([&] { document.add("datumPlane", {{"type", "tangent"}, {"face", faceRef("cylinder:1:wall")}, {"throughPoint", at(1.0, 0.0, 7.0)}}); }),
                 "inside the cylinder"));
  document.add("line", {{"points", {at(0.0, 20.0, 0.0), at(5.0, 20.0, 5.0)}}});
  CHECK(contains(refusal([&] { document.add("datumPlane", {{"type", "tangent"}, {"face", faceRef("cylinder:1:wall")}, {"throughLine", curveRef(8)}}); }),
                 "not parallel to the axis"));
  CHECK(contains(refusal([&] { document.add("datumPlane", {{"type", "tangent"}, {"face", faceRef("cylinder:1:end")}, {"point", at(0.0, 0.0, 99.0)}}); }),
                 "cylindrical face or a spherical one"));
}

TEST_CASE("datum axes follow lines and curves in space, stand normal to a face, or drop from a point to a line") {
  Document document = cylinder();
  document.add("line", {{"points", {at(1.0, 2.0, 3.0), at(1.0, 2.0, 13.0)}}});
  document.add("datumAxis", {{"type", "curveFaceAxis"}, {"object", curveRef(2)}});
  checkAxis(axisOf(document, 3), {1.0, 2.0, 3.0}, {0.0, 0.0, 1.0});
  document.add("datumAxis", {{"type", "pointAndDirection"}, {"point", at(5.0, 5.0, 5.0)}, {"direction", curveEdge(2, "line")}});
  checkAxis(axisOf(document, 4), {5.0, 5.0, 5.0}, {0.0, 0.0, 1.0});
  document.add("datumAxis", {{"type", "twoPoints"}, {"points", {curveVertex(2, "end(line)"), curveVertex(2, "start(line)")}}});
  checkAxis(axisOf(document, 5), {1.0, 2.0, 13.0}, {0.0, 0.0, -1.0});

  document.add("datumAxis", {{"type", "normalToFace"}, {"face", faceRef("cylinder:1:wall")}, {"point", at(0.0, 50.0, 12.0)}});
  checkAxis(axisOf(document, 6), {0.0, 10.0, 12.0}, {0.0, 1.0, 0.0});
  document.add("datumAxis", {{"type", "normalToFace"}, {"face", datum("XZ")}, {"point", at(3.0, 50.0, 12.0)}});
  checkAxis(axisOf(document, 7), {3.0, 0.0, 12.0}, {0.0, -1.0, 0.0});

  document.add("circle", {{"radius", 10.0}, {"center", at(0.0, 0.0, 40.0)}});
  document.add("datumAxis", {{"type", "onCurve"}, {"curve", curveRef(8)}, {"location", {{"type", "percent"}, {"value", 25.0}}}});
  checkAxis(axisOf(document, 9), {0.0, 10.0, 40.0}, {-1.0, 0.0, 0.0});
  document.add("datumAxis", {{"type", "onCurve"}, {"curve", curveRef(8)}, {"point", at(90.0, 0.0, 40.0)}, {"orientation", "normal"}});
  checkAxis(axisOf(document, 10), {10.0, 0.0, 40.0}, {-1.0, 0.0, 0.0});
  document.add("datumAxis", {{"type", "onCurve"}, {"curve", curveRef(8)}, {"point", at(90.0, 0.0, 40.0)}, {"orientation", "binormal"}, {"reverse", true}});
  checkAxis(axisOf(document, 11), {10.0, 0.0, 40.0}, {0.0, 0.0, -1.0});
  document.add("datumAxis", {{"type", "curveFaceAxis"}, {"object", curveRef(8)}});
  checkAxis(axisOf(document, 12), {0.0, 0.0, 40.0}, {0.0, 0.0, 1.0});

  document.add("datumAxis", {{"type", "pointPerpendicular"}, {"point", at(7.0, 2.0, 5.0)}, {"line", curveRef(2)}});
  checkAxis(axisOf(document, 13), {7.0, 2.0, 5.0}, {-1.0, 0.0, 0.0});
  CHECK(dependsOn(document, 13) == std::vector<std::uint32_t>{2});

  // The line moves: the axes that follow it move.
  document.update(2, {{"points", {at(1.0, 2.0, 3.0), at(11.0, 2.0, 3.0)}}});
  checkAxis(axisOf(document, 3), {1.0, 2.0, 3.0}, {1.0, 0.0, 0.0});
  checkAxis(axisOf(document, 4), {5.0, 5.0, 5.0}, {1.0, 0.0, 0.0});
  checkAxis(axisOf(document, 13), {7.0, 2.0, 5.0}, {0.0, 0.0, -1.0});
  checkSound(document);

  CHECK(contains(refusal([&] { document.add("datumAxis", {{"type", "pointPerpendicular"}, {"point", at(7.0, 2.0, 3.0)}, {"line", curveRef(2)}}); }),
                 "the point is on the line"));
  CHECK(contains(refusal([&] { document.add("datumAxis", {{"type", "onCurve"}, {"curve", curveRef(2)}, {"orientation", "binormal"}}); }),
                 "the curve is straight"));
  CHECK(contains(refusal([&] { document.add("datumAxis", {{"type", "onCurve"}, {"curve", curveRef(8)}, {"orientation", "sideways"}}); }),
                 "tangent, normal or binormal"));
  document.setSuppressed(2, true);
  CHECK(contains(errorOf(document, 3), "missing or suppressed"));
  CHECK(errorOf(document, 9).empty());
}

TEST_CASE("a vector given by a face is the axis of a cylinder or a cone, and the outward normal of a plane") {
  Document document = cylinder();
  std::uint32_t last = 1;
  const auto face = [&](const char* name, bool reverse = false) {
    Json ref = faceRef(name);
    if (reverse) ref["reverse"] = true;
    document.add("datumAxis", {{"type", "pointAndDirection"}, {"point", at(0.0, 0.0, 0.0)}, {"direction", ref}});
    return triple(axisOf(document, ++last)["direction"]);
  };
  checkPoint(face("cylinder:1:wall"), {0.0, 0.0, 1.0});
  checkPoint(face("cylinder:1:wall", true), {0.0, 0.0, -1.0});
  checkPoint(face("cylinder:1:end"), {0.0, 0.0, 1.0});
  checkPoint(face("cylinder:1:start"), {0.0, 0.0, -1.0});

  Document cones;
  cones.add("cone", {{"baseDiameter", 20.0}, {"topDiameter", 10.0}, {"height", 15.0}});
  cones.add("datumAxis", {{"type", "pointAndDirection"}, {"point", at(0.0, 0.0, 0.0)}, {"direction", faceRef("cone:1:wall")}});
  checkPoint(triple(axisOf(cones, 2)["direction"]), {0.0, 0.0, 1.0});

  // The wall of a hole is a cylinder whose material is outside: its axis is the one of the surface (the way the
  // hole was drilled, here down), and Reverse Direction turns it.
  Document plate = block();
  plate.add("hole", {{"points", Json::array({at(20.0, 12.5, height)})}, {"diameter", 4.0}, {"depthLimit", "throughBody"}, {"direction", "normalToFace"}});
  plate.add("datumAxis", {{"type", "pointAndDirection"}, {"point", at(0.0, 0.0, 0.0)}, {"direction", faceRef("hole:3:p1:wall")}});
  const auto along = triple(axisOf(plate, 4)["direction"]);
  CHECK_THAT(std::abs(along[2]), WithinAbs(1.0, 1e-9));
  Json turned = faceRef("hole:3:p1:wall");
  turned["reverse"] = true;
  plate.add("datumAxis", {{"type", "pointAndDirection"}, {"point", at(0.0, 0.0, 0.0)}, {"direction", turned}});
  CHECK_THAT(triple(axisOf(plate, 5)["direction"])[2], WithinAbs(-along[2], 1e-9));
}
