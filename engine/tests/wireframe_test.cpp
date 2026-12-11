// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "wireframe_support.hpp"

using namespace support;

namespace {

const double root3 = std::numbers::sqrt3;

}  // namespace

TEST_CASE("a point is given by coordinates, absolute or in a coordinate system, and follows that system") {
  Document document;
  CHECK(document.add("point", {{"at", at(1.0, 2.0, 3.0)}}) == 1);
  checkPoint(pointOf(document, 1), {1.0, 2.0, 3.0});

  document.add("datumCsys", {{"translation", at(10.0, 0.0, 0.0)}, {"rotation", at(0.0, 0.0, 90.0)}});
  document.addExpression({"reach", "4", "length"});
  document.add("point", {{"at", Json::array({"reach", 1.0, 2.0})}, {"csys", featureRef(2)}});
  // The X axis of the system is the Y axis of the world.
  checkPoint(pointOf(document, 3), {9.0, 4.0, 2.0});
  CHECK(infoOf(document, 3)["values"]["at.0"] == 4.0);
  CHECK(dependsOn(document, 3) == std::vector<std::uint32_t>{2});

  document.update(2, {{"translation", at(10.0, 0.0, 5.0)}});
  checkPoint(pointOf(document, 3), {14.0, 1.0, 7.0});
  document.updateExpression("reach", "6", "");
  checkPoint(pointOf(document, 3), {16.0, 1.0, 7.0});

  document.setSuppressed(2, true);
  CHECK(contains(errorOf(document, 3), "coordinate system"));
  CHECK(document.reference().points.size() == 1);
  document.setSuppressed(2, false);
  checkSound(document);

  CHECK(contains(refusal([&] { document.add("point", {{"type", "nowhere"}}); }), "unknown type of point"));
  CHECK(contains(refusal([&] { document.add("point", {{"at", Json::array({1.0, 2.0})}}); }), "three numbers"));
}

TEST_CASE("a point is taken from a vertex with an offset, from the ends and the middle of an edge, and between two points") {
  Document document = block();
  document.add("point", {{"type", "existing"}, {"point", vertexRef(cornerName)}});
  checkPoint(pointOf(document, 3), {40.0, 0.0, 20.0});
  document.add("point", {{"type", "existing"}, {"point", vertexRef(cornerName)}, {"offset", at(1.0, 2.0, 3.0)}});
  checkPoint(pointOf(document, 4), {41.0, 2.0, 23.0});

  Json middle = edgeRef(frontTopEdge);
  middle["at"] = "middle";
  document.add("point", {{"type", "existing"}, {"point", middle}});
  checkPoint(pointOf(document, 5), {20.0, 0.0, 20.0});

  document.add("point", {{"type", "between"}, {"point", featureRef(3)}, {"point2", featureRef(5)}});
  checkPoint(pointOf(document, 6), {30.0, 0.0, 20.0});
  document.add("point", {{"type", "between"}, {"point", featureRef(3)}, {"point2", featureRef(5)}, {"percent", 25.0}});
  checkPoint(pointOf(document, 7), {35.0, 0.0, 20.0});
  CHECK(dependsOn(document, 7) == std::vector<std::uint32_t>{3, 5});
  CHECK(dependsOn(document, 3) == std::vector<std::uint32_t>{2});

  // The block grows: every point follows its vertex or its edge.
  Json sketch = rectangle(datum("XY"), 0.0, 0.0, 60.0, depth);
  document.update(1, sketch);
  checkPoint(pointOf(document, 3), {60.0, 0.0, 20.0});
  checkPoint(pointOf(document, 4), {61.0, 2.0, 23.0});
  checkPoint(pointOf(document, 5), {30.0, 0.0, 20.0});
  checkPoint(pointOf(document, 7), {52.5, 0.0, 20.0});
  checkSound(document);

  CHECK(contains(refusal([&] { document.add("point", {{"type", "between"}, {"point", featureRef(3)}, {"point2", featureRef(3)}}); }),
                 "the two points are the same"));
  document.setSuppressed(2, true);
  CHECK(contains(errorOf(document, 3), "no longer exists"));
  CHECK(contains(errorOf(document, 7), "missing or suppressed"));
}

TEST_CASE("a point is offset from a vertex cylindrically or spherically, in the axes given") {
  Document document = block();
  document.add("point", {{"type", "existing"}, {"point", vertexRef(cornerName)}, {"offset", at(10.0, 60.0, 3.0)}, {"offsetType", "cylindrical"}});
  checkPoint(pointOf(document, 3), {45.0, 5.0 * root3, 23.0});
  document.add("point", {{"type", "existing"}, {"point", vertexRef(cornerName)}, {"offset", at(10.0, 90.0, 30.0)}, {"offsetType", "spherical"}});
  checkPoint(pointOf(document, 4), {40.0, 5.0 * root3, 25.0});
  // Turned a quarter about Z, the X axis of the frame is the Y axis of the world.
  const Json frame = {{"origin", at(0.0, 0.0, 0.0)}, {"x", at(0.0, 1.0, 0.0)}, {"y", at(-1.0, 0.0, 0.0)}};
  document.add("point", {{"type", "existing"}, {"point", vertexRef(cornerName)}, {"offset", at(10.0, 0.0, -4.0)}, {"offsetType", "cylindrical"}, {"frame", frame}});
  checkPoint(pointOf(document, 5), {40.0, 10.0, 16.0});
  document.update(1, rectangle(datum("XY"), 0.0, 0.0, 60.0, depth));
  checkPoint(pointOf(document, 3), {65.0, 5.0 * root3, 23.0});
  checkSound(document);
  CHECK(contains(refusal([&] { document.add("point", {{"type", "existing"}, {"point", vertexRef(cornerName)}, {"offset", at(1.0, 0.0, 0.0)}, {"offsetType", "polar"}}); }),
                 "rectangular, cylindrical, spherical"));
}

TEST_CASE("a point is offset along a vector by a distance, or along a curve by a length or a percentage") {
  Document document;
  document.add("line", {{"points", {at(0.0, 0.0, 0.0), at(30.0, 0.0, 40.0)}}});
  document.add("point", {{"at", at(3.0, 0.0, 4.0)}});
  document.addExpression({"run", "7", "length"});
  document.add("point", {{"type", "existing"}, {"point", featureRef(2)}, {"offsetType", "alongVector"}, {"offsetVector", axisDatum("Z")}, {"distance", "run"}});
  checkPoint(pointOf(document, 3), {3.0, 0.0, 11.0});
  Json down = axisDatum("Z");
  down["reverse"] = true;
  document.add("point", {{"type", "existing"}, {"point", featureRef(2)}, {"offsetType", "alongVector"}, {"offsetVector", down}, {"distance", 7.0}});
  checkPoint(pointOf(document, 4), {3.0, 0.0, -3.0});

  // The line is 50 long; the base point lies 5 along it.
  document.add("point", {{"type", "existing"}, {"point", featureRef(2)}, {"offsetType", "alongCurve"}, {"offsetCurve", curveRef(1)}, {"distance", 10.0}});
  checkPoint(pointOf(document, 5), {9.0, 0.0, 12.0});
  document.add("point", {{"type", "existing"}, {"point", featureRef(2)}, {"offsetType", "alongCurve"}, {"offsetCurve", curveRef(1)}, {"percent", 50.0}});
  checkPoint(pointOf(document, 6), {18.0, 0.0, 24.0});
  document.add("point", {{"type", "existing"}, {"point", featureRef(2)}, {"offsetType", "alongCurve"}, {"offsetCurve", curveRef(1)}, {"distance", -5.0}});
  checkPoint(pointOf(document, 7), {0.0, 0.0, 0.0});
  CHECK(dependsOn(document, 5) == std::vector<std::uint32_t>{1, 2});

  document.updateExpression("run", "2", "");
  checkPoint(pointOf(document, 3), {3.0, 0.0, 6.0});
  document.update(2, {{"at", at(6.0, 0.0, 8.0)}});
  checkPoint(pointOf(document, 5), {12.0, 0.0, 16.0});
  checkPoint(pointOf(document, 6), {21.0, 0.0, 28.0});
  checkSound(document);

  CHECK(contains(refusal([&] {
                   document.add("point", {{"type", "existing"}, {"point", featureRef(2)}, {"offsetType", "alongCurve"}, {"offsetCurve", curveRef(1)}, {"distance", 45.0}});
                 }),
                 "runs off the curve"));
}

TEST_CASE("a curve neither straight nor circular gives as a vector its tangent at its start") {
  Document document;
  document.add("spline", {{"points", {at(0.0, 0.0, 0.0), at(10.0, 10.0, 0.0), at(20.0, 0.0, 0.0)}}, {"startTangent", at(1.0, 0.0, 0.0)}});
  document.add("spline", {{"points", {at(0.0, 0.0, 0.0), at(30.0, 40.0, 0.0)}}});
  document.add("point", {{"at", at(0.0, 0.0, 0.0)}});
  document.add("point", {{"type", "existing"}, {"point", featureRef(3)}, {"offsetType", "alongVector"}, {"offsetVector", curveRef(1)}, {"distance", 5.0}});
  checkPoint(pointOf(document, 4), {5.0, 0.0, 0.0});
  document.add("point", {{"type", "existing"}, {"point", featureRef(3)}, {"offsetType", "alongVector"}, {"offsetVector", curveRef(2)}, {"distance", 5.0}});
  checkPoint(pointOf(document, 5), {3.0, 4.0, 0.0});
  checkSound(document);
}

TEST_CASE("a point is the pole or the defining point of a spline nearest to where it was picked") {
  Document document;
  document.add("spline", {{"points", {at(0.0, 0.0, 0.0), at(10.0, 5.0, 0.0), at(20.0, 0.0, 5.0), at(30.0, 5.0, 5.0)}}});
  document.add("point", {{"type", "splineDefiningPoint"}, {"curve", curveRef(1)}, {"near", at(19.0, 1.0, 5.0)}});
  checkPoint(pointOf(document, 2), {20.0, 0.0, 5.0}, 1e-9);
  document.add("point", {{"type", "splineDefiningPoint"}, {"curve", curveRef(1)}, {"near", at(9.0, 6.0, 1.0)}});
  checkPoint(pointOf(document, 3), {10.0, 5.0, 0.0}, 1e-9);
  // An interpolated spline is clamped: its end poles are its ends.
  document.add("point", {{"type", "splinePole"}, {"curve", curveRef(1)}, {"near", at(31.0, 5.0, 5.0)}});
  checkPoint(pointOf(document, 4), {30.0, 5.0, 5.0}, 1e-9);
  document.add("point", {{"type", "splinePole"}, {"curve", curveRef(1)}});
  checkPoint(pointOf(document, 5), {0.0, 0.0, 0.0}, 1e-9);

  Json sketch = emptySketch(datum("XY"));
  const std::array<std::array<double, 2>, 4> poles = {{{0.0, 0.0}, {10.0, 20.0}, {30.0, 20.0}, {40.0, 0.0}}};
  for (std::uint32_t k = 0; k < poles.size(); ++k) {
    sketch["entities"].push_back(point(k + 1, poles[k][0], poles[k][1]));
  }
  sketch["entities"].push_back({{"id", 10}, {"type", "spline"}, {"points", {1, 2, 3, 4}}, {"poles", true}, {"degree", 3}});
  document.add("sketch", sketch);
  const Json bezier = {{"type", "sketch"}, {"sketch", 6}, {"entity", 10}};
  document.add("point", {{"type", "splinePole"}, {"curve", bezier}, {"near", at(12.0, 18.0, 0.0)}});
  checkPoint(pointOf(document, 7), {10.0, 20.0, 0.0}, 1e-9);
  document.add("point", {{"type", "splinePole"}, {"curve", bezier}, {"near", at(28.0, 25.0, 0.0)}});
  checkPoint(pointOf(document, 8), {30.0, 20.0, 0.0}, 1e-9);
  // One Bezier piece has no knot inside: its defining points are its ends.
  document.add("point", {{"type", "splineDefiningPoint"}, {"curve", bezier}, {"near", at(20.0, 15.0, 0.0)}});
  const Triple end = pointOf(document, 9);
  CHECK((std::abs(end[0]) < 1e-9 || std::abs(end[0] - 40.0) < 1e-9));
  CHECK_THAT(end[1], WithinAbs(0.0, 1e-9));

  document.add("circle", {{"center", at(0.0, 0.0, 0.0)}, {"radius", 5.0}});
  CHECK(contains(refusal([&] { document.add("point", {{"type", "splinePole"}, {"curve", curveRef(10)}}); }), "only a spline has poles"));
  CHECK(contains(refusal([&] { document.add("point", {{"type", "splineDefiningPoint"}, {"curve", curveRef(10)}}); }), "only a spline has defining points"));
  checkSound(document);
}

TEST_CASE("a point lies at the centre of an arc or a sphere, at an angle or a quadrant of an arc, and along a curve") {
  Document document;
  document.add("circle", {{"center", at(5.0, 0.0, 0.0)}, {"radius", 10.0}});
  document.add("point", {{"type", "centre"}, {"object", curveRef(1)}});
  checkPoint(pointOf(document, 2), {5.0, 0.0, 0.0});
  document.add("point", {{"type", "angleOnArc"}, {"curve", curveRef(1)}, {"angle", 60.0}});
  checkPoint(pointOf(document, 3), {10.0, 5.0 * root3, 0.0});
  document.add("point", {{"type", "quadrant"}, {"curve", curveRef(1)}, {"quadrant", 2}});
  checkPoint(pointOf(document, 4), {-5.0, 0.0, 0.0});

  // A quarter of a circle in the XZ plane, from (10, 0, 0) to (0, 0, 10).
  document.add("arc", {{"type", "centreRadius"}, {"plane", datum("XZ")}, {"radius", 10.0}, {"startAngle", 0.0}, {"endAngle", 90.0}});
  CHECK_THAT(lengthOf(document, 5), WithinRel(5.0 * pi, 1e-12));
  document.add("point", {{"type", "onCurve"}, {"curve", curveRef(5)}});
  checkPoint(pointOf(document, 6), {10.0 * std::cos(pi / 4.0), 0.0, 10.0 * std::sin(pi / 4.0)});
  document.add("point", {{"type", "onCurve"}, {"curve", curveRef(5)}, {"location", {{"type", "arcLength"}, {"value", 10.0 * pi / 6.0}}}});
  checkPoint(pointOf(document, 7), {5.0 * root3, 0.0, 5.0});
  document.add("point", {{"type", "onCurve"}, {"curve", curveRef(5)}, {"location", {{"type", "percent"}, {"value", "100/3"}}}, {"fromEnd", true}});
  checkPoint(pointOf(document, 8), {5.0, 0.0, 5.0 * root3});
  document.add("point", {{"type", "onCurve"}, {"curve", curveEdge(5, "arc")}, {"location", {{"type", "parameter"}, {"value", 100.0}}}});
  checkPoint(pointOf(document, 9), {0.0, 0.0, 10.0});
  // The quarter does not reach its own third quadrant.
  CHECK(contains(refusal([&] { document.add("point", {{"type", "quadrant"}, {"curve", curveRef(5)}, {"quadrant", 2}}); }),
                 "does not reach that angle"));
  CHECK(contains(refusal([&] {
                   document.add("point", {{"type", "onCurve"}, {"curve", curveRef(5)}, {"location", {{"type", "arcLength"}, {"value", 20.0}}}});
                 }),
                 "off the curve"));

  document.add("sphere", {{"center", at(0.0, 0.0, 50.0)}, {"diameter", 8.0}});
  document.add("point", {{"type", "centre"}, {"object", faceRef("sphere:10:surface")}});
  checkPoint(pointOf(document, 11), {0.0, 0.0, 50.0});

  // The radius of the circle changes: the points on it follow, its centre stays.
  document.update(1, {{"center", at(5.0, 0.0, 0.0)}, {"radius", 20.0}});
  checkPoint(pointOf(document, 3), {15.0, 10.0 * root3, 0.0});
  checkPoint(pointOf(document, 2), {5.0, 0.0, 0.0});
  checkSound(document);
  CHECK(contains(refusal([&] { document.add("point", {{"type", "centre"}, {"object", curveRef(99)}}); }), "missing or suppressed"));
}

TEST_CASE("a point lies on a face at a share of its parameters, where curves and surfaces meet, and where a point projects") {
  Document document = block();
  document.add("point", {{"type", "onFace"}, {"face", faceRef("extrude:2:end")}, {"u", 25.0}, {"v", 50.0}});
  const Triple onTop = pointOf(document, 3);
  CHECK_THAT(onTop[2], WithinAbs(20.0, 1e-9));
  // A quarter of the way along one side of the face and half-way along the other.
  CHECK((std::abs(onTop[0] - 10.0) < 1e-9 || std::abs(onTop[0] - 30.0) < 1e-9 || std::abs(onTop[1] - 6.25) < 1e-9 ||
         std::abs(onTop[1] - 18.75) < 1e-9));

  document.add("line", {{"points", {at(10.0, 10.0, -5.0), at(10.0, 10.0, 50.0)}}});
  document.add("line", {{"points", {at(0.0, 10.0, 30.0), at(30.0, 10.0, 30.0)}}});
  document.add("point", {{"type", "intersection"}, {"object", curveRef(4)}, {"object2", curveRef(5)}});
  checkPoint(pointOf(document, 6), {10.0, 10.0, 30.0});
  document.add("point", {{"type", "intersection"}, {"object", curveRef(4)}, {"object2", faceRef("extrude:2:end")}});
  checkPoint(pointOf(document, 7), {10.0, 10.0, 20.0});
  document.add("datumPlane", {{"plane", datum("XY")}, {"distance", 7.0}});
  document.add("point", {{"type", "intersection"}, {"object", featureRef(8)}, {"object2", curveRef(4)}});
  checkPoint(pointOf(document, 9), {10.0, 10.0, 7.0});
  CHECK(dependsOn(document, 9) == std::vector<std::uint32_t>{4, 8});

  document.add("point", {{"type", "projection"}, {"point", at(3.0, 4.0, 90.0)}, {"onto", featureRef(8)}});
  checkPoint(pointOf(document, 10), {3.0, 4.0, 7.0});
  document.add("point", {{"type", "projection"}, {"point", at(3.0, 4.0, 90.0)}, {"onto", featureRef(8)}, {"direction", at(1.0, 0.0, -1.0)}});
  checkPoint(pointOf(document, 11), {86.0, 4.0, 7.0});
  document.add("point", {{"type", "projection"}, {"point", at(3.0, 4.0, 90.0)}, {"onto", faceRef("extrude:2:end")}});
  checkPoint(pointOf(document, 12), {3.0, 4.0, 20.0});
  document.add("point", {{"type", "projection"}, {"point", at(3.0, 4.0, 90.0)}, {"onto", curveRef(5)}});
  checkPoint(pointOf(document, 13), {3.0, 10.0, 30.0});

  // Moving the first line moves what it meets.
  document.update(4, {{"points", {at(20.0, 10.0, -5.0), at(20.0, 10.0, 50.0)}}});
  checkPoint(pointOf(document, 6), {20.0, 10.0, 30.0});
  checkPoint(pointOf(document, 7), {20.0, 10.0, 20.0});
  checkPoint(pointOf(document, 9), {20.0, 10.0, 7.0});
  checkSound(document);

  document.add("line", {{"points", {at(0.0, 0.0, 40.0), at(30.0, 0.0, 40.0)}}});
  CHECK(contains(refusal([&] { document.add("point", {{"type", "intersection"}, {"object", curveRef(5)}, {"object2", curveRef(14)}}); }),
                 "the two lines are parallel"));
  CHECK(contains(refusal([&] { document.add("point", {{"type", "intersection"}, {"object", curveRef(5)}, {"object2", faceRef("extrude:2:end")}}); }),
                 "does not meet"));
  CHECK(contains(refusal([&] { document.add("point", {{"type", "intersection"}, {"object", featureRef(8)}, {"object2", datum("XZ")}}); }),
                 "needs a curve"));
  CHECK(contains(refusal([&] {
                   document.add("point", {{"type", "projection"}, {"point", at(3.0, 4.0, 90.0)}, {"onto", featureRef(8)}, {"direction", at(1.0, 0.0, 0.0)}});
                 }),
                 "parallel to the plane"));
  // A line that no longer reaches the plane loses the point it made there.
  document.update(4, {{"points", {at(20.0, 10.0, 8.0), at(20.0, 10.0, 50.0)}}});
  CHECK(contains(errorOf(document, 9), "does not meet"));
}

TEST_CASE("a line joins two points, or leaves a point along a direction to a length, a limit or a selected object") {
  Document document = block();
  document.add("line", {{"points", {at(1.0, 2.0, 3.0), at(4.0, 6.0, 3.0)}}});
  CHECK_THAT(lengthOf(document, 3), WithinRel(5.0, 1e-12));
  CHECK(curveOf(document, 3).edgeNames() == std::vector<std::string>{"line"});
  CHECK(curveOf(document, 3).vertexNames() == std::vector<std::string>{"start(line)", "end(line)"});
  checkPoint(triple(infoOf(document, 3)["start"]), {1.0, 2.0, 3.0});
  checkPoint(triple(infoOf(document, 3)["end"]), {4.0, 6.0, 3.0});
  CHECK(infoOf(document, 3)["closed"] == false);

  // Limits by value run past the two points, measured from the first.
  document.add("line", {{"points", {at(1.0, 2.0, 3.0), at(4.0, 6.0, 3.0)}}, {"start", -5.0}, {"end", 10.0}});
  checkPoint(triple(infoOf(document, 4)["start"]), {-2.0, -2.0, 3.0});
  checkPoint(triple(infoOf(document, 4)["end"]), {7.0, 10.0, 3.0});

  document.addExpression({"run", "12", "length"});
  document.add("line", {{"type", "pointAndDirection"}, {"point", vertexRef(cornerName)}, {"direction", axisDatum("Z")}, {"length", "run"}});
  checkPoint(triple(infoOf(document, 5)["start"]), {40.0, 0.0, 20.0});
  checkPoint(triple(infoOf(document, 5)["end"]), {40.0, 0.0, 32.0});

  document.add("datumPlane", {{"plane", datum("XY")}, {"distance", 50.0}});
  document.add("line", {{"type", "pointAndDirection"},
                        {"point", at(5.0, 5.0, 60.0)},
                        {"direction", at(0.0, 0.0, -1.0)},
                        {"start", {{"type", "untilSelected"}, {"object", featureRef(6)}}},
                        {"end", {{"type", "untilSelected"}, {"object", faceRef("extrude:2:end")}}}});
  checkPoint(triple(infoOf(document, 7)["start"]), {5.0, 5.0, 50.0});
  checkPoint(triple(infoOf(document, 7)["end"]), {5.0, 5.0, 20.0});
  CHECK_THAT(lengthOf(document, 7), WithinRel(30.0, 1e-12));
  // A point limits a line where it projects onto it.
  document.add("line", {{"type", "pointAndDirection"}, {"point", at(0.0, 0.0, 0.0)}, {"direction", axisDatum("X")},
                        {"end", {{"type", "untilSelected"}, {"object", at(8.0, 3.0, 1.0)}}}});
  checkPoint(triple(infoOf(document, 8)["end"]), {8.0, 0.0, 0.0});

  // The line follows the expression, the corner of the block and the plane.
  document.updateExpression("run", "2", "");
  checkPoint(triple(infoOf(document, 5)["end"]), {40.0, 0.0, 22.0});
  document.update(2, {{"sketch", 1}, {"end", 30.0}});
  checkPoint(triple(infoOf(document, 5)["start"]), {40.0, 0.0, 30.0});
  CHECK_THAT(lengthOf(document, 7), WithinRel(20.0, 1e-12));
  checkSound(document);

  CHECK(contains(refusal([&] { document.add("line", {{"points", {at(1.0, 2.0, 3.0), at(1.0, 2.0, 3.0)}}}); }), "the two points are the same"));
  CHECK(contains(refusal([&] { document.add("line", {{"type", "pointAndDirection"}, {"point", at(0.0, 0.0, 0.0)}, {"direction", axisDatum("X")}}); }),
                 "needs a limit or a length"));
  CHECK(contains(refusal([&] {
                   document.add("line", {{"type", "pointAndDirection"}, {"point", at(0.0, 0.0, 0.0)}, {"direction", axisDatum("X")}, {"length", 0.0}});
                 }),
                 "no length"));
  CHECK(contains(refusal([&] {
                   document.add("line", {{"type", "pointAndDirection"}, {"point", at(0.0, 0.0, 0.0)}, {"direction", axisDatum("X")},
                                         {"end", {{"type", "untilSelected"}, {"object", featureRef(6)}}}});
                 }),
                 "parallel"));
  CHECK(contains(refusal([&] { document.add("line", {{"type", "pointAndDirection"}, {"point", at(0.0, 0.0, 0.0)}, {"direction", at(0.0, 0.0, 0.0)}, {"length", 1.0}}); }),
                 "has no direction"));
}

TEST_CASE("a line is drawn tangent to a circle, normal to a face, at an angle to another line, and along a datum axis") {
  Document document = block();
  document.add("circle", {{"radius", 10.0}});
  document.add("line", {{"type", "tangent"}, {"point", at(20.0, 0.0, 0.0)}, {"curve", curveRef(3)}});
  CHECK_THAT(lengthOf(document, 4), WithinRel(10.0 * root3, 1e-12));
  checkPoint(triple(infoOf(document, 4)["end"]), {5.0, 5.0 * root3, 0.0});
  document.add("line", {{"type", "tangent"}, {"point", at(20.0, 0.0, 0.0)}, {"curve", curveRef(3)}, {"alternate", true}});
  checkPoint(triple(infoOf(document, 5)["end"]), {5.0, -5.0 * root3, 0.0});

  document.add("line", {{"type", "normalToFace"}, {"point", at(10.0, 10.0, 90.0)}, {"face", faceRef("extrude:2:end")}, {"length", 5.0}});
  checkPoint(triple(infoOf(document, 6)["start"]), {10.0, 10.0, 20.0});
  checkPoint(triple(infoOf(document, 6)["end"]), {10.0, 10.0, 25.0});
  document.add("line", {{"type", "normalToFace"}, {"point", at(10.0, 10.0, 10.0)}, {"face", faceRef("extrude:2:side:12")}, {"end", 3.0}});
  checkPoint(triple(infoOf(document, 7)["start"]), {40.0, 10.0, 10.0});
  checkPoint(triple(infoOf(document, 7)["end"]), {43.0, 10.0, 10.0});

  // From a point of the X axis, 30 degrees from it about the normal of the XY plane.
  document.add("line", {{"type", "atAngle"}, {"point", at(0.0, 0.0, 0.0)}, {"reference", axisDatum("X")}, {"plane", datum("XY")},
                        {"angle", 30.0}, {"length", 10.0}});
  checkPoint(triple(infoOf(document, 8)["end"]), {5.0 * root3, 5.0, 0.0});

  document.add("datumAxis", {{"type", "twoPoints"}, {"points", {at(0.0, 0.0, 5.0), at(0.0, 10.0, 5.0)}}});
  document.add("line", {{"type", "pointAndDirection"}, {"direction", featureRef(9)}, {"start", 2.0}, {"end", 6.0}});
  checkPoint(triple(infoOf(document, 10)["start"]), {0.0, 2.0, 5.0});
  checkPoint(triple(infoOf(document, 10)["end"]), {0.0, 6.0, 5.0});

  // The circle grows: the tangent line touches it elsewhere.
  document.update(3, {{"radius", 10.0 * std::numbers::sqrt2}});
  checkPoint(triple(infoOf(document, 4)["end"]), {10.0, 10.0, 0.0});
  checkSound(document);

  CHECK(contains(refusal([&] { document.add("line", {{"type", "tangent"}, {"point", at(1.0, 0.0, 0.0)}, {"curve", curveRef(3)}}); }),
                 "inside the circle"));
  CHECK(contains(refusal([&] { document.add("line", {{"type", "tangent"}, {"point", at(40.0, 0.0, 3.0)}, {"curve", curveRef(3)}}); }),
                 "not in the plane of the circle"));
  CHECK(contains(refusal([&] { document.add("line", {{"type", "tangent"}, {"point", at(40.0, 0.0, 0.0)}, {"curve", curveRef(10)}}); }),
                 "to an arc or to a circle"));
  CHECK(contains(refusal([&] {
                   document.add("line", {{"type", "atAngle"}, {"point", at(3.0, 0.0, 0.0)}, {"reference", axisDatum("X")}, {"angle", 30.0}, {"length", 1.0}});
                 }),
                 "a support plane must say"));
}

TEST_CASE("an arc passes through three points, or turns about a centre from a point, or is a radius and two angles on a plane") {
  Document document;
  document.add("arc", {{"startPoint", at(10.0, 0.0, 0.0)}, {"midPoint", at(0.0, 10.0, 0.0)}, {"endPoint", at(-10.0, 0.0, 0.0)}});
  CHECK_THAT(lengthOf(document, 1), WithinRel(10.0 * pi, 1e-12));
  checkPoint(triple(infoOf(document, 1)["center"]), {0.0, 0.0, 0.0});
  CHECK_THAT(infoOf(document, 1)["radius"].get<double>(), WithinRel(10.0, 1e-12));
  checkPoint(triple(infoOf(document, 1)["start"]), {10.0, 0.0, 0.0});
  checkPoint(triple(infoOf(document, 1)["end"]), {-10.0, 0.0, 0.0});
  checkPoint(triple(infoOf(document, 1)["frame"]["normal"]), {0.0, 0.0, 1.0});
  CHECK(curveOf(document, 1).vertexNames() == std::vector<std::string>{"start(arc)", "end(arc)"});
  // Through the same points the other way round, the arc turns about the opposite normal.
  document.add("arc", {{"startPoint", at(-10.0, 0.0, 0.0)}, {"midPoint", at(0.0, 10.0, 0.0)}, {"endPoint", at(10.0, 0.0, 0.0)}});
  checkPoint(triple(infoOf(document, 2)["frame"]["normal"]), {0.0, 0.0, -1.0});
  CHECK_THAT(lengthOf(document, 2), WithinRel(10.0 * pi, 1e-12));

  document.add("arc", {{"startPoint", at(10.0, 0.0, 0.0)}, {"midPoint", at(0.0, 10.0, 0.0)}, {"endPoint", at(-10.0, 0.0, 0.0)}, {"full", true}});
  CHECK_THAT(lengthOf(document, 3), WithinRel(20.0 * pi, 1e-12));
  CHECK(infoOf(document, 3)["closed"] == true);
  CHECK(curveOf(document, 3).vertexNames() == std::vector<std::string>{"start(arc)"});
  document.add("arc", {{"startPoint", at(10.0, 0.0, 0.0)}, {"midPoint", at(0.0, 10.0, 0.0)}, {"endPoint", at(0.0, -10.0, 0.0)}, {"complement", true}});
  CHECK_THAT(lengthOf(document, 4), WithinRel(5.0 * pi, 1e-12));
  checkPoint(triple(infoOf(document, 4)["start"]), {0.0, -10.0, 0.0});
  checkPoint(triple(infoOf(document, 4)["end"]), {10.0, 0.0, 0.0});

  document.add("arc", {{"type", "centre"}, {"center", at(1.0, 1.0, 5.0)}, {"startPoint", at(4.0, 1.0, 5.0)}, {"endPoint", at(1.0, 9.0, 5.0)}});
  CHECK_THAT(lengthOf(document, 5), WithinRel(1.5 * pi, 1e-12));
  checkPoint(triple(infoOf(document, 5)["end"]), {1.0, 4.0, 5.0});
  document.add("arc", {{"type", "centre"}, {"center", at(1.0, 1.0, 5.0)}, {"startPoint", at(4.0, 1.0, 5.0)}, {"endPoint", at(1.0, 9.0, 5.0)},
                       {"complement", true}});
  CHECK_THAT(lengthOf(document, 6), WithinRel(4.5 * pi, 1e-12));
  // In line with its centre, the end point leaves the side of the turn to the support plane.
  document.add("arc", {{"type", "centre"}, {"center", at(0.0, 0.0, 0.0)}, {"startPoint", at(4.0, 0.0, 0.0)}, {"endPoint", at(-9.0, 0.0, 0.0)},
                       {"plane", datum("XZ")}});
  CHECK_THAT(lengthOf(document, 7), WithinRel(4.0 * pi, 1e-12));
  CHECK_THAT(curveOf(document, 7).edgePlaceAt(1, 2.0 * pi).point[2], WithinAbs(4.0, 1e-9));

  document.add("arc", {{"type", "centreRadius"}, {"center", at(0.0, 3.0, 0.0)}, {"plane", datum("YZ")}, {"radius", "2+3"}, {"startAngle", 90.0},
                       {"endAngle", 180.0}});
  checkPoint(triple(infoOf(document, 8)["start"]), {0.0, 3.0, 5.0});
  checkPoint(triple(infoOf(document, 8)["end"]), {0.0, -2.0, 0.0});

  // A point feature as mid point: moving it bends the arc.
  document.add("point", {{"at", at(0.0, 10.0, 0.0)}});
  document.add("arc", {{"startPoint", at(10.0, 0.0, 0.0)}, {"midPoint", featureRef(9)}, {"endPoint", at(-10.0, 0.0, 0.0)}});
  document.update(9, {{"at", at(0.0, 0.0, 10.0)}});
  checkPoint(triple(infoOf(document, 10)["frame"]["normal"]), {0.0, -1.0, 0.0});
  CHECK_THAT(curveOf(document, 10).edgePlaceAt(1, 5.0 * pi).point[2], WithinAbs(10.0, 1e-9));
  CHECK(dependsOn(document, 10) == std::vector<std::uint32_t>{9});
  checkSound(document);

  CHECK(contains(refusal([&] {
                   document.add("arc", {{"startPoint", at(0.0, 0.0, 0.0)}, {"midPoint", at(1.0, 1.0, 1.0)}, {"endPoint", at(2.0, 2.0, 2.0)}});
                 }),
                 "the three points are in line"));
  CHECK(contains(refusal([&] {
                   document.add("arc", {{"startPoint", at(0.0, 0.0, 0.0)}, {"midPoint", at(0.0, 0.0, 0.0)}, {"endPoint", at(2.0, 2.0, 2.0)}});
                 }),
                 "the same point"));
  CHECK(contains(refusal([&] {
                   document.add("arc", {{"type", "centre"}, {"center", at(0.0, 0.0, 0.0)}, {"startPoint", at(4.0, 0.0, 0.0)}, {"endPoint", at(-9.0, 0.0, 0.0)}});
                 }),
                 "a support plane must say"));
  CHECK(contains(refusal([&] { document.add("arc", {{"type", "centreRadius"}, {"radius", 0.0}}); }), "strictly positive"));
  CHECK(contains(refusal([&] { document.add("arc", {{"type", "centreRadius"}, {"radius", 1.0}, {"startAngle", 90.0}, {"endAngle", 10.0}}); }),
                 "greater than its start angle"));
  document.update(9, {{"at", at(0.0, 0.0, 0.0)}});
  CHECK(contains(errorOf(document, 10), "in line"));
}

TEST_CASE("a circle is a centre and a radius on a plane or about an axis, or passes through three points") {
  Document document = block();
  document.add("circle", {{"center", at(1.0, 2.0, 3.0)}, {"diameter", 8.0}});
  CHECK_THAT(lengthOf(document, 3), WithinRel(8.0 * pi, 1e-12));
  checkFrame(infoOf(document, 3)["frame"], {1.0, 2.0, 3.0}, {1.0, 0.0, 0.0}, {0.0, 1.0, 0.0}, {0.0, 0.0, 1.0});
  CHECK(curveOf(document, 3).edgeNames() == std::vector<std::string>{"circle"});
  CHECK(infoOf(document, 3)["closed"] == true);

  document.add("circle", {{"axis", axisDatum("Y")}, {"center", at(0.0, 5.0, 0.0)}, {"radius", 4.0}});
  checkPoint(triple(infoOf(document, 4)["frame"]["normal"]), {0.0, 1.0, 0.0});
  checkPoint(triple(infoOf(document, 4)["center"]), {0.0, 5.0, 0.0});
  document.add("circle", {{"type", "threePoints"}, {"points", {at(2.0, 0.0, 7.0), at(0.0, 2.0, 7.0), at(-2.0, 0.0, 7.0)}}});
  checkPoint(triple(infoOf(document, 5)["center"]), {0.0, 0.0, 7.0});
  CHECK_THAT(lengthOf(document, 5), WithinRel(4.0 * pi, 1e-12));

  // On the top face of the block, about the middle of an edge: it follows the block.
  Json centre = edgeRef(frontTopEdge);
  centre["at"] = "middle";
  document.add("circle", {{"plane", faceRef("extrude:2:end")}, {"center", centre}, {"radius", 3.0}});
  checkPoint(triple(infoOf(document, 6)["center"]), {20.0, 0.0, 20.0});
  document.update(2, {{"sketch", 1}, {"end", 35.0}});
  checkPoint(triple(infoOf(document, 6)["center"]), {20.0, 0.0, 35.0});
  CHECK(dependsOn(document, 6) == std::vector<std::uint32_t>{2});
  checkSound(document);

  CHECK(contains(refusal([&] { document.add("circle", {{"radius", -1.0}}); }), "strictly positive"));
  CHECK(contains(refusal([&] { document.add("circle", {{"type", "threePoints"}, {"points", {at(2.0, 0.0, 7.0), at(4.0, 0.0, 7.0), at(6.0, 0.0, 7.0)}}}); }),
                 "in line"));
  CHECK(contains(refusal([&] { document.add("circle", {{"type", "square"}, {"radius", 1.0}}); }), "unknown type of circle"));
}

TEST_CASE("a rectangle and a polygon are drawn on a support plane, with a side for each side") {
  Document document;
  document.add("rectangle", {{"point", at(0.0, 0.0, 5.0)}, {"point2", at(30.0, 20.0, 9.0)}});
  CHECK_THAT(lengthOf(document, 1), WithinRel(100.0, 1e-12));
  CHECK(infoOf(document, 1)["closed"] == true);
  CHECK(curveOf(document, 1).edgeNames() == std::vector<std::string>{"side:1", "side:2", "side:3", "side:4"});
  CHECK(curveOf(document, 1).vertexNames() ==
        std::vector<std::string>{"vertex(side:1|side:4)", "vertex(side:1|side:2)", "vertex(side:2|side:3)", "vertex(side:3|side:4)"});
  checkPoint(curveOf(document, 1).vertexPoint(2), {30.0, 0.0, 5.0});
  checkPoint(curveOf(document, 1).vertexPoint(3), {30.0, 20.0, 5.0});
  // Given by its other diagonal, it is the same rectangle with the same sides.
  document.add("rectangle", {{"point", at(30.0, 0.0, 5.0)}, {"point2", at(0.0, 20.0, 5.0)}});
  checkPoint(curveOf(document, 2).vertexPoint(2), {30.0, 0.0, 5.0});
  CHECK_THAT(curveOf(document, 2).edgeGeometry(1).start[0], WithinAbs(0.0, 1e-12));

  document.addExpression({"w", "12", "length"});
  document.add("rectangle", {{"type", "originAndSize"}, {"plane", datum("XZ")}, {"origin", at(1.0, 0.0, 1.0)}, {"width", "w"}, {"height", 5.0},
                             {"angle", 90.0}});
  // Turned a quarter of a turn about the normal of the XZ plane, which is -Y: its width runs up.
  checkPoint(curveOf(document, 3).vertexPoint(2), {1.0, 0.0, 13.0});
  checkPoint(curveOf(document, 3).vertexPoint(4), {-4.0, 0.0, 1.0});
  document.updateExpression("w", "20", "");
  checkPoint(curveOf(document, 3).vertexPoint(2), {1.0, 0.0, 21.0});

  document.add("polygon", {{"sides", 6}, {"radius", 10.0}});
  const double corner = 20.0 / root3;
  CHECK_THAT(lengthOf(document, 4), WithinRel(6.0 * corner, 1e-12));
  CHECK(curveOf(document, 4).edgeNames().size() == 6);
  checkPoint(curveOf(document, 4).edgeGeometry(1).start, {corner, 0.0, 0.0});
  document.add("polygon", {{"sides", 4}, {"sizeType", "circumscribedRadius"}, {"radius", 10.0}, {"angle", 45.0}, {"center", at(0.0, 0.0, 3.0)}});
  checkPoint(curveOf(document, 5).edgeGeometry(1).start, {10.0 / std::numbers::sqrt2, 10.0 / std::numbers::sqrt2, 3.0});
  CHECK_THAT(lengthOf(document, 5), WithinRel(40.0 * std::numbers::sqrt2, 1e-12));
  document.add("polygon", {{"sides", 3}, {"sizeType", "sideLength"}, {"sideLength", 9.0}, {"plane", datum("YZ")}});
  CHECK_THAT(lengthOf(document, 6), WithinRel(27.0, 1e-12));
  checkPoint(curveOf(document, 6).edgeGeometry(1).start, {0.0, 9.0 / root3, 0.0});
  checkSound(document);

  CHECK(contains(refusal([&] { document.add("rectangle", {{"point", at(0.0, 0.0, 5.0)}, {"point2", at(0.0, 20.0, 9.0)}}); }), "no width or no height"));
  CHECK(contains(refusal([&] { document.add("polygon", {{"sides", 2}, {"radius", 10.0}}); }), "from 3 to 1000"));
  CHECK(contains(refusal([&] { document.add("polygon", {{"sides", 2.5}, {"radius", 10.0}}); }), "whole number"));
  CHECK(contains(refusal([&] { document.add("polygon", {{"sides", 5}, {"radius", 0.0}}); }), "strictly positive"));
}

TEST_CASE("a helix winds about an axis by a pitch for a number of turns or a height, either way round") {
  Document document;
  document.add("helix", {{"diameter", 20.0}, {"pitch", 5.0}, {"turns", 3.0}});
  CHECK_THAT(lengthOf(document, 1), WithinRel(3.0 * std::hypot(20.0 * pi, 5.0), 1e-6));
  checkPoint(triple(infoOf(document, 1)["start"]), {10.0, 0.0, 0.0}, 1e-6);
  checkPoint(triple(infoOf(document, 1)["end"]), {10.0, 0.0, 15.0}, 1e-6);
  const kernel::Curve& right = curveOf(document, 1);
  // A quarter of a turn up: counter-clockwise seen from above.
  checkPoint(right.edgePlaceAt(1, std::hypot(20.0 * pi, 5.0) / 4.0).point, {0.0, 10.0, 1.25}, 1e-5);
  CHECK(right.edgeNames() == std::vector<std::string>{"helix"});

  document.add("helix", {{"radius", 10.0}, {"pitch", 5.0}, {"height", 15.0}, {"handedness", "left"}, {"startAngle", 90.0}});
  CHECK_THAT(infoOf(document, 2)["turns"].get<double>(), WithinRel(3.0, 1e-12));
  checkPoint(triple(infoOf(document, 2)["start"]), {0.0, 10.0, 0.0}, 1e-6);
  checkPoint(curveOf(document, 2).edgePlaceAt(1, std::hypot(20.0 * pi, 5.0) / 4.0).point, {10.0, 0.0, 1.25}, 1e-5);

  document.add("datumAxis", {{"type", "pointAndDirection"}, {"point", at(0.0, 0.0, 0.0)}, {"direction", at(1.0, 0.0, 0.0)}});
  document.addExpression({"turns", "2", "none"});
  document.add("helix", {{"axis", featureRef(3)}, {"point", at(5.0, 0.0, 0.0)}, {"diameter", 8.0}, {"pitch", 3.0}, {"turns", "turns"}});
  // About the X axis the helix starts on the Y axis, as a sketch on the YZ plane has its x axis.
  checkPoint(triple(infoOf(document, 4)["end"]), {11.0, 4.0, 0.0}, 1e-6);
  document.updateExpression("turns", "2.5", "");
  checkPoint(triple(infoOf(document, 4)["end"]), {12.5, -4.0, 0.0}, 1e-6);
  document.update(3, {{"type", "pointAndDirection"}, {"point", at(0.0, 0.0, 0.0)}, {"direction", at(0.0, 0.0, 1.0)}});
  checkPoint(triple(infoOf(document, 4)["start"]), {9.0, 0.0, 0.0}, 1e-6);
  checkSound(document);

  CHECK(contains(refusal([&] { document.add("helix", {{"diameter", 20.0}, {"pitch", 0.0}, {"turns", 3.0}}); }), "pitch of a helix"));
  CHECK(contains(refusal([&] { document.add("helix", {{"diameter", 0.0}, {"pitch", 5.0}, {"turns", 3.0}}); }), "diameter of a helix"));
  CHECK(contains(refusal([&] { document.add("helix", {{"diameter", 20.0}, {"pitch", 5.0}, {"turns", 0.0}}); }), "number of turns"));
  CHECK(contains(refusal([&] { document.add("helix", {{"diameter", 20.0}, {"pitch", 5.0}, {"turns", 1.0}, {"handedness", "both"}}); }), "right-handed or left-handed"));
}

TEST_CASE("a spline passes through its points, takes end tangents, and closes smoothly") {
  Document document;
  document.add("point", {{"at", at(10.0, 5.0, 0.0)}});
  const Json through = {at(0.0, 0.0, 0.0), featureRef(1), at(20.0, 0.0, 5.0), at(30.0, 5.0, 5.0)};
  document.add("spline", {{"points", through}});
  const kernel::Curve& free = curveOf(document, 2);
  CHECK(free.edgeNames() == std::vector<std::string>{"spline"});
  checkPoint(triple(infoOf(document, 2)["start"]), {0.0, 0.0, 0.0});
  checkPoint(triple(infoOf(document, 2)["end"]), {30.0, 5.0, 5.0});
  for (const Triple& point : {Triple{10.0, 5.0, 0.0}, Triple{20.0, 0.0, 5.0}}) {
    CHECK_THAT(free.nearestTo(point).distance, WithinAbs(0.0, 1e-7));
  }
  CHECK(lengthOf(document, 2) > std::sqrt(125.0) + std::sqrt(150.0) + std::sqrt(125.0));

  document.add("spline", {{"points", through}, {"startTangent", at(0.0, 0.0, 1.0)}, {"endTangent", axisDatum("X")}});
  const kernel::Curve& held = curveOf(document, 3);
  checkPoint(held.edgePlaceAt(1, 0.0).tangent, {0.0, 0.0, 1.0}, 1e-9);
  checkPoint(held.edgePlaceAt(1, lengthOf(document, 3)).tangent, {1.0, 0.0, 0.0}, 1e-9);

  document.add("spline", {{"points", {at(0.0, 0.0, 0.0), at(10.0, 0.0, 0.0), at(10.0, 10.0, 0.0), at(0.0, 10.0, 0.0)}}, {"closed", true}});
  CHECK(infoOf(document, 4)["closed"] == true);
  CHECK(lengthOf(document, 4) > 40.0);
  CHECK(lengthOf(document, 4) < 10.0 * pi * std::numbers::sqrt2 * 1.1);
  checkPoint(triple(infoOf(document, 4)["frame"]["normal"]), {0.0, 0.0, 1.0});

  // The point moves: the spline still passes through it.
  document.update(1, {{"at", at(10.0, 8.0, 2.0)}});
  CHECK_THAT(curveOf(document, 2).nearestTo({10.0, 8.0, 2.0}).distance, WithinAbs(0.0, 1e-7));
  CHECK(dependsOn(document, 2) == std::vector<std::uint32_t>{1});
  checkSound(document);

  CHECK(contains(refusal([&] { document.add("spline", {{"points", {at(0.0, 0.0, 0.0)}}}); }), "two points at least"));
  CHECK(contains(refusal([&] { document.add("spline", {{"points", {at(0.0, 0.0, 0.0), at(0.0, 0.0, 0.0), at(1.0, 0.0, 0.0)}}}); }),
                 "two points in a row"));
  CHECK(contains(refusal([&] { document.add("spline", {{"points", {at(0.0, 0.0, 0.0), at(5.0, 0.0, 0.0)}}, {"closed", true}}); }),
                 "three points at least"));
  CHECK(contains(refusal([&] { document.add("spline", {{"points", through}, {"degree", 5}}); }), "degree 3"));
  document.setSuppressed(1, true);
  CHECK(contains(errorOf(document, 2), "missing or suppressed"));
}

TEST_CASE("a point By Expression follows a point expression, and a vector expression gives a direction") {
  Document document;
  document.addExpression({"side", "10", "length"});
  model::Expression corner{"corner", "point(side, 2 * side, 3)", "none"};
  corner.type = "point";
  document.addExpression(corner);
  model::Expression upward{"upward", "vector(0, 0, side)", "none"};
  upward.type = "vector";
  document.addExpression(upward);
  CHECK(document.add("point", {{"type", "expression"}, {"expression", "corner"}}) == 1);
  checkPoint(pointOf(document, 1), {10.0, 20.0, 3.0});
  const Json along = {{"type", "expression"}, {"expression", "upward"}};
  document.add("point", {{"type", "existing"}, {"point", featureRef(1)}, {"offsetType", "alongVector"}, {"offsetVector", along}, {"distance", 5.0}});
  checkPoint(pointOf(document, 2), {10.0, 20.0, 8.0});

  document.updateExpression("side", "4", "");
  checkPoint(pointOf(document, 1), {4.0, 8.0, 3.0});
  checkPoint(pointOf(document, 2), {4.0, 8.0, 8.0});
  document.updateExpression("corner", "point(1, 2, side)[in]", "");
  checkPoint(pointOf(document, 1), {25.4, 50.8, 4.0});

  const Json listed = document.state();
  for (const Json& entry : listed["expressions"]) {
    if (entry["name"] == "corner") {
      CHECK(entry["type"] == "point");
      CHECK(entry["unit"] == "length");
      checkPoint(triple(entry["xyz"]), {25.4, 50.8, 4.0});
      CHECK(entry["usedBy"]["features"] == Json::array({1}));
    }
  }
  CHECK(contains(refusal([&] { document.removeExpression("corner"); }), "used by"));
  document.renameExpression("corner", "spot");
  checkPoint(pointOf(document, 1), {25.4, 50.8, 4.0});
  Document reopened = Document::load(document.save());
  checkPoint(pointOf(reopened, 1), {25.4, 50.8, 4.0});
  checkPoint(pointOf(reopened, 2), {25.4, 50.8, 9.0});

  CHECK(contains(refusal([&] { document.updateExpression("spot", "5", ""); }), "is a point: its formula is written point(x, y, z)"));
  CHECK(contains(refusal([&] { document.addExpression({"plain", "spot", "length"}); }), "is a number, and its formula gives a point"));
  CHECK(contains(refusal([&] { document.addExpression({"sum", "side + spot", "length"}); }), "a point is not a number"));
  CHECK(contains(refusal([&] { document.add("point", {{"type", "expression"}, {"expression", "upward"}}); }), "is not a point"));
  CHECK(contains(refusal([&] { document.add("point", {{"type", "expression"}, {"expression", "side"}}); }), "is not a point"));
  CHECK(contains(refusal([&] { document.add("cylinder", {{"diameter", "spot"}, {"height", 5.0}}); }), "gives a point"));
  model::Expression flat{"flat", "point(1, 2)", "none"};
  flat.type = "point";
  CHECK(contains(refusal([&] { document.addExpression(flat); }), "three components"));
  model::Expression square{"square", "point(side * side, 0, 0)", "none"};
  square.type = "point";
  CHECK(contains(refusal([&] { document.addExpression(square); }), "a coordinate of a point is a length"));
  model::Expression odd{"odd", "point(0, 0, 0)", "none"};
  odd.type = "plane";
  CHECK(contains(refusal([&] { document.addExpression(odd); }), "number, point or vector"));
  CHECK(contains(refusal([&] { document.addExpression({"point", "1", "none"}); }), "cannot name an expression"));
}
