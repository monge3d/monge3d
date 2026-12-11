// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <algorithm>
#include <array>
#include <chrono>
#include <cstdio>
#include <filesystem>
#include <cmath>
#include <numbers>
#include <optional>
#include <stdexcept>
#include <string_view>
#include <type_traits>
#include <vector>

#include <BRepAlgoAPI_Splitter.hxx>
#include <BRepBuilderAPI_MakeEdge.hxx>
#include <BRepBuilderAPI_MakeFace.hxx>
#include <BRepBuilderAPI_MakeVertex.hxx>
#include <BRepBuilderAPI_MakeWire.hxx>
#include <BRepBuilderAPI_NurbsConvert.hxx>
#include <BRepPrimAPI_MakePrism.hxx>
#include <BRepPrimAPI_MakeSphere.hxx>
#include <BRepPrimAPI_MakeTorus.hxx>
#include <Geom_BSplineCurve.hxx>
#include <TColStd_Array1OfInteger.hxx>
#include <TColStd_Array1OfReal.hxx>
#include <TColgp_Array1OfPnt.hxx>
#include <TopTools_ListOfShape.hxx>
#include <TopoDS.hxx>
#include <TopoDS_Edge.hxx>
#include <TopoDS_Face.hxx>

#include "kernel/solid.hpp"
#include "kernel_internal.hpp"
#include "modeling_support.hpp"
#include "stage_timing.hpp"

using namespace support;

namespace {

using Vec = std::array<double, 3>;

kernel::Pick faceWith(const kernel::Solid& solid, const Vec& normal, double offset) {
  for (std::uint32_t id = 1; id <= solid.faceNames().size(); ++id) {
    const auto face = solid.faceGeometry(id, false);
    const double along = face.point[0] * normal[0] + face.point[1] * normal[1] + face.point[2] * normal[2];
    if (face.kind == kernel::FaceGeometry::Kind::Plane && face.direction == normal && std::abs(along - offset) < 1e-9) {
      return kernel::Pick{&solid, kernel::EntityKind::Face, id};
    }
  }
  FAIL("no planar face with that normal and offset");
  return {};
}

kernel::Pick faceOfKind(const kernel::Solid& solid, kernel::FaceGeometry::Kind kind) {
  for (std::uint32_t id = 1; id <= solid.faceNames().size(); ++id) {
    if (solid.faceGeometry(id, false).kind == kind) return kernel::Pick{&solid, kernel::EntityKind::Face, id};
  }
  FAIL("no face of that kind");
  return {};
}

bool near(const Vec& a, const Vec& b) { return std::hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 1e-6; }

// The straight edge between two points, either way round.
kernel::Pick edgeFrom(const kernel::Solid& solid, const Vec& from, const Vec& to) {
  for (std::uint32_t id = 1; id <= solid.edgeNames().size(); ++id) {
    const auto edge = solid.edgeGeometry(id);
    if ((near(edge.start, from) && near(edge.end, to)) || (near(edge.start, to) && near(edge.end, from))) {
      return kernel::Pick{&solid, kernel::EntityKind::Edge, id};
    }
  }
  FAIL("no edge between those points");
  return {};
}

// The circular edge whose centre is at a point.
kernel::Pick circleAt(const kernel::Solid& solid, const Vec& centre) {
  for (std::uint32_t id = 1; id <= solid.edgeNames().size(); ++id) {
    const auto edge = solid.edgeGeometry(id);
    if (edge.kind == kernel::EdgeGeometry::Kind::Circle && near(edge.point, centre)) return kernel::Pick{&solid, kernel::EntityKind::Edge, id};
  }
  FAIL("no circular edge centred there");
  return {};
}

kernel::Pick pointAt(const Vec& at) {
  kernel::Pick pick;
  pick.point = at;
  return pick;
}

kernel::Between between(const std::vector<kernel::Pick>& a, const std::vector<kernel::Pick>& b, const kernel::BetweenOptions& options = {}) {
  return kernel::measureBetween(a, b, options);
}

// Catch's REQUIRE is opaque to the optional-access check, so a missing result throws here.
template <typename T>
const T& present(const std::optional<T>& found) {
  if (!found) throw std::logic_error("an optional result is missing");
  return *found;
}

void checkNear(const Vec& found, const Vec& expected) {
  CHECK_THAT(found[0], WithinAbs(expected[0], 1e-6));
  CHECK_THAT(found[1], WithinAbs(expected[1], 1e-6));
  CHECK_THAT(found[2], WithinAbs(expected[2], 1e-6));
}

}  // namespace

TEST_CASE("between faces of two boxes: the least, the greatest and the projected distances, and the angle") {
  const auto a = kernel::Solid::box({0.0, 0.0, 0.0}, 10.0, 10.0, 10.0, "a");
  const auto b = kernel::Solid::box({20.0, 15.0, 0.0}, 10.0, 10.0, 10.0, "b");
  const auto right = faceWith(a, {1.0, 0.0, 0.0}, 10.0);
  const auto left = faceWith(b, {-1.0, 0.0, 0.0}, -20.0);

  auto found = between({right}, {left});
  CHECK_THAT(found.minimum.value, WithinAbs(std::sqrt(125.0), 1e-9));
  CHECK_THAT(found.minimum.b[1] - found.minimum.a[1], WithinAbs(5.0, 1e-9));
  REQUIRE(found.maximum);
  CHECK_THAT(present(found.maximum).value, WithinAbs(std::sqrt(825.0), 1e-9));
  checkNear(present(found.maximum).a, {10.0, 0.0, present(found.maximum).a[2]});
  checkNear(present(found.maximum).b, {20.0, 25.0, present(found.maximum).b[2]});
  CHECK_THAT(std::abs(present(found.maximum).a[2] - present(found.maximum).b[2]), WithinAbs(10.0, 1e-9));
  CHECK_FALSE(found.projected);
  CHECK_FALSE(found.centre);
  REQUIRE(found.angle);
  CHECK_THAT(present(found.angle), WithinAbs(180.0, 1e-9));

  kernel::BetweenOptions alongX;
  alongX.along = Vec{2.0, 0.0, 0.0};
  found = between({right}, {left}, alongX);
  REQUIRE(found.projected);
  CHECK_THAT(present(found.projected).value, WithinAbs(10.0, 1e-9));
  checkNear(found.direction, {1.0, 0.0, 0.0});

  kernel::BetweenOptions alongY;
  alongY.along = Vec{0.0, 1.0, 0.0};
  found = between({right}, {left}, alongY);
  REQUIRE(found.projected);
  CHECK_THAT(present(found.projected).value, WithinAbs(5.0, 1e-9));
  CHECK_THAT(present(found.projected).a[1], WithinAbs(10.0, 1e-9));
  CHECK_THAT(present(found.projected).b[1], WithinAbs(15.0, 1e-9));

  kernel::BetweenOptions diagonal;
  diagonal.along = Vec{1.0, 1.0, 0.0};
  CHECK_THAT(present(between({right}, {left}, diagonal).projected).value, WithinAbs(15.0 / std::sqrt(2.0), 1e-9));
  diagonal.along = Vec{0.0, 0.0, 1.0};
  CHECK_THAT(present(between({right}, {left}, diagonal).projected).value, WithinAbs(0.0, 1e-12));

  // The direction of an edge, here the edge of the first box along Y.
  const auto edge = edgeFrom(a, {0.0, 0.0, 0.0}, {0.0, 10.0, 0.0});
  kernel::BetweenOptions alongEdge;
  alongEdge.alongPick = &edge;
  found = between({right}, {left}, alongEdge);
  REQUIRE(found.projected);
  CHECK_THAT(present(found.projected).value, WithinAbs(5.0, 1e-9));
  CHECK_THAT(std::abs(found.direction[1]), WithinAbs(1.0, 1e-12));
}

TEST_CASE("on the underlying geometry, a planar face is its plane: a point and a parallel face are measured square to it") {
  const auto a = kernel::Solid::box({0.0, 0.0, 0.0}, 10.0, 10.0, 10.0, "a");
  const auto b = kernel::Solid::box({40.0, 0.0, -5.0}, 10.0, 10.0, 3.0, "b");
  const auto top = faceWith(a, {0.0, 0.0, 1.0}, 10.0);
  const auto point = pointAt({30.0, 5.0, 25.0});

  auto found = between({top}, {point});
  CHECK_THAT(found.minimum.value, WithinAbs(25.0, 1e-9));
  checkNear(found.minimum.a, {10.0, 5.0, 10.0});

  kernel::BetweenOptions underlying;
  underlying.underlying = true;
  found = between({top}, {point}, underlying);
  CHECK_THAT(found.minimum.value, WithinAbs(15.0, 1e-9));
  checkNear(found.minimum.a, {30.0, 5.0, 10.0});
  checkNear(found.minimum.b, {30.0, 5.0, 25.0});
  CHECK_FALSE(found.maximum);

  // Two parallel planes, the faces far apart sideways.
  const auto under = faceWith(b, {0.0, 0.0, -1.0}, 5.0);
  CHECK_THAT(between({top}, {under}).minimum.value, WithinAbs(std::hypot(30.0, 15.0), 1e-9));
  found = between({top}, {under}, underlying);
  CHECK_THAT(found.minimum.value, WithinAbs(15.0, 1e-9));
  REQUIRE(found.angle);
  CHECK_THAT(present(found.angle), WithinAbs(180.0, 1e-9));
}

TEST_CASE("on the underlying geometry, two skew edges are measured between their lines") {
  const auto a = kernel::Solid::box({0.0, 0.0, 0.0}, 10.0, 10.0, 10.0, "a");
  const auto c = kernel::Solid::box({20.0, 5.0, 5.0}, 10.0, 10.0, 10.0, "c");
  const auto alongX = edgeFrom(a, {0.0, 0.0, 0.0}, {10.0, 0.0, 0.0});
  const auto alongY = edgeFrom(c, {20.0, 5.0, 5.0}, {20.0, 15.0, 5.0});

  auto found = between({alongX}, {alongY});
  CHECK_THAT(found.minimum.value, WithinAbs(std::sqrt(150.0), 1e-9));
  checkNear(found.minimum.a, {10.0, 0.0, 0.0});
  checkNear(found.minimum.b, {20.0, 5.0, 5.0});
  REQUIRE(found.maximum);
  CHECK_THAT(present(found.maximum).value, WithinAbs(std::sqrt(20.0 * 20.0 + 15.0 * 15.0 + 25.0), 1e-9));
  REQUIRE(found.angle);
  CHECK_THAT(present(found.angle), WithinAbs(90.0, 1e-9));

  kernel::BetweenOptions underlying;
  underlying.underlying = true;
  found = between({alongX}, {alongY}, underlying);
  CHECK_THAT(found.minimum.value, WithinAbs(5.0, 1e-9));
  checkNear(found.minimum.a, {20.0, 0.0, 0.0});
  checkNear(found.minimum.b, {20.0, 0.0, 5.0});
}

TEST_CASE("on the underlying geometry, an arc is its whole circle and a planar face its whole plane") {
  kernel::ProfileCurve arc;
  arc.entity = 1;
  arc.kind = kernel::ProfileCurve::Kind::Arc;
  arc.a = {10.0, 0.0};
  arc.b = {0.0, 10.0};
  kernel::ProfileCurve up;
  up.entity = 2;
  up.a = {0.0, 10.0};
  up.b = {0.0, 0.0};
  kernel::ProfileCurve back;
  back.entity = 3;
  back.a = {0.0, 0.0};
  back.b = {10.0, 0.0};
  const auto quarter = kernel::Solid::extrude({kernel::Frame{}, {arc, up, back}}, 0.0, 5.0, "q", {0.0, 0.0, 1.0});
  CHECK_THAT(quarter.volume(), WithinRel(std::numbers::pi * 100.0 * 5.0 / 4.0, 1e-9));
  CHECK(quarter.stats().valid);
  CHECK_THAT(quarter.stats().area, WithinRel(std::numbers::pi * 100.0 / 2.0 + std::numbers::pi * 10.0 * 5.0 / 2.0 + 2.0 * 10.0 * 5.0, 1e-9));
  CHECK(quarter.stats().faces == 5);
  CHECK(quarter.stats().edges == 9);
  const auto rim = circleAt(quarter, {0.0, 0.0, 5.0});
  // Opposite the arc, on the side of the circle the quarter leaves out.
  const auto across = pointAt({-10.0, 0.0, 5.0});

  auto found = between({rim}, {across});
  CHECK_THAT(found.minimum.value, WithinAbs(std::hypot(10.0, 10.0), 1e-7));
  kernel::BetweenOptions underlying;
  underlying.underlying = true;
  found = between({rim}, {across}, underlying);
  CHECK_THAT(found.minimum.value, WithinAbs(0.0, 1e-7));

  const auto top = faceWith(quarter, {0.0, 0.0, 1.0}, 5.0);
  const auto beside = pointAt({-20.0, -20.0, 8.0});
  found = between({top}, {beside});
  CHECK_THAT(found.minimum.value, WithinAbs(std::sqrt(800.0 + 9.0), 1e-7));
  found = between({top}, {beside}, underlying);
  CHECK_THAT(found.minimum.value, WithinAbs(3.0, 1e-7));
}

TEST_CASE("the centres of circular edges and the axes of cylinders are measured apart") {
  const auto one = kernel::Solid::cylinder({0.0, 0.0, 0.0}, {0.0, 0.0, 1.0}, 5.0, 10.0, "one");
  const auto two = kernel::Solid::cylinder({30.0, 40.0, 0.0}, {0.0, 0.0, 1.0}, 5.0, 10.0, "two");
  const auto rim = circleAt(one, {0.0, 0.0, 10.0});
  const auto foot = circleAt(two, {30.0, 40.0, 0.0});

  auto found = between({rim}, {foot});
  CHECK_THAT(found.minimum.value, WithinAbs(std::hypot(40.0, 10.0), 1e-7));
  REQUIRE(found.centre);
  CHECK_THAT(present(found.centre).value, WithinAbs(std::sqrt(2600.0), 1e-9));
  checkNear(present(found.centre).a, {0.0, 0.0, 10.0});
  checkNear(present(found.centre).b, {30.0, 40.0, 0.0});
  REQUIRE(found.maximum);
  CHECK_THAT(present(found.maximum).value, WithinRel(std::hypot(60.0, 10.0), 1e-9));

  const auto wallOne = faceOfKind(one, kernel::FaceGeometry::Kind::Cylinder);
  const auto wallTwo = faceOfKind(two, kernel::FaceGeometry::Kind::Cylinder);
  found = between({wallOne}, {wallTwo});
  CHECK_THAT(found.minimum.value, WithinAbs(40.0, 1e-7));
  REQUIRE(found.centre);
  CHECK_THAT(present(found.centre).value, WithinAbs(50.0, 1e-9));
  kernel::BetweenOptions underlying;
  underlying.underlying = true;
  found = between({wallOne}, {wallTwo}, underlying);
  CHECK_THAT(found.minimum.value, WithinAbs(50.0, 1e-9));
  REQUIRE(found.angle);
  CHECK_THAT(present(found.angle), WithinAbs(0.0, 1e-9));
}

TEST_CASE("sets of objects are measured as one: the least distance is that of the nearest pair") {
  const auto a = kernel::Solid::box({0.0, 0.0, 0.0}, 10.0, 10.0, 10.0, "a");
  const auto b = kernel::Solid::box({20.0, 15.0, 0.0}, 10.0, 10.0, 10.0, "b");
  const auto right = faceWith(a, {1.0, 0.0, 0.0}, 10.0);
  const auto top = faceWith(a, {0.0, 0.0, 1.0}, 10.0);
  const auto left = faceWith(b, {-1.0, 0.0, 0.0}, -20.0);

  auto found = between({right, top}, {left, pointAt({5.0, 5.0, 15.0})});
  CHECK_THAT(found.minimum.value, WithinAbs(5.0, 1e-9));
  checkNear(found.minimum.a, {5.0, 5.0, 10.0});
  CHECK_FALSE(found.angle);
  CHECK_FALSE(found.centre);
  REQUIRE(found.maximum);
  CHECK_THAT(present(found.maximum).value, WithinAbs(std::sqrt(1125.0), 1e-9));

  kernel::BetweenOptions alongX;
  alongX.along = Vec{1.0, 0.0, 0.0};
  found = between({right, top}, {left}, alongX);
  CHECK_THAT(present(found.projected).value, WithinAbs(10.0, 1e-9));
}

TEST_CASE("measure.between reads one reference or a set on each side, and a direction as a vector or a reference") {
  Document document;
  document.add("cylinder", {{"diameter", 10.0}, {"height", 20.0}});
  document.add("cylinder", {{"point", {30.0, 0.0, 0.0}}, {"diameter", 10.0}, {"height", 20.0}, {"boolean", "none"}});
  const Json one = faceRef("cylinder:1:wall");
  const Json two = faceRef("cylinder:2:wall");

  Json found = document.measure("between", {{"a", one}, {"b", two}, {"along", {1.0, 0.0, 0.0}}});
  CHECK_THAT(found["minimum"]["distance"].get<double>(), WithinAbs(20.0, 1e-7));
  CHECK_THAT(found["centre"]["distance"].get<double>(), WithinAbs(30.0, 1e-9));
  CHECK_THAT(found["projected"]["distance"].get<double>(), WithinAbs(20.0, 1e-7));
  CHECK_THAT(found["maximum"]["distance"].get<double>(), WithinRel(std::hypot(40.0, 20.0), 1e-9));
  CHECK_THAT(found["angle"]["inner"].get<double>(), WithinAbs(0.0, 1e-9));
  CHECK(found["angle"].contains("outer") == false);
  const Json square = document.measure("between", {{"a", one}, {"b", faceRef("cylinder:1:end")}});
  CHECK_THAT(square["angle"]["inner"].get<double>(), WithinAbs(90.0, 1e-9));
  CHECK_THAT(square["angle"]["outer"].get<double>(), WithinAbs(270.0, 1e-9));
  CHECK(document.measure("between", {{"a", faceRef("cylinder:1:start")}, {"b", faceRef("cylinder:1:end")}})["angle"].contains("outer") == false);

  found = document.measure("between", {{"a", one}, {"b", two}, {"underlying", true}, {"along", datum("Z")}});
  CHECK_THAT(found["minimum"]["distance"].get<double>(), WithinAbs(30.0, 1e-9));
  CHECK(found.contains("projected") == false);
  CHECK(found.contains("maximum") == false);

  found = document.measure("between", {{"a", Json::array({one, faceRef("cylinder:1:end")})}, {"b", Json::array({faceRef("cylinder:2:start")})}});
  CHECK_THAT(found["minimum"]["distance"].get<double>(), WithinAbs(20.0, 1e-7));
  CHECK_FALSE(found.contains("angle"));
  CHECK_THROWS(document.measure("between", {{"a", Json::array()}, {"b", two}}));
}

TEST_CASE("the maximum distance is exact on spheres and refined on a torus and a B-spline face") {
  const auto one = kernel::Solid::sphere({0.0, 0.0, 0.0}, 10.0, "one");
  const auto two = kernel::Solid::sphere({30.0, 40.0, 0.0}, 5.0, "two");
  const auto ballOne = faceOfKind(one, kernel::FaceGeometry::Kind::Sphere);
  const auto ballTwo = faceOfKind(two, kernel::FaceGeometry::Kind::Sphere);
  auto found = between({ballOne}, {ballTwo});
  CHECK_THAT(present(found.maximum).value, WithinRel(65.0, 1e-9));
  checkNear(present(found.maximum).a, {-6.0, -8.0, 0.0});
  checkNear(present(found.maximum).b, {33.0, 44.0, 0.0});
  REQUIRE(found.centre);
  CHECK_THAT(present(found.centre).value, WithinAbs(50.0, 1e-9));

  const Vec away{30.0, 7.0, 3.0};
  const double reach = std::hypot(30.0, 7.0, 3.0);
  found = between({ballOne}, {pointAt(away)});
  CHECK_THAT(present(found.maximum).value, WithinRel(reach + 10.0, 1e-9));

  // Major radius 20 about Y, minor 5: from (50, 10, 0) the farthest tube centre is (-20, 0, 0).
  const kernel::Axis yAxis{{0.0, 0.0, 0.0}, {0.0, 1.0, 0.0}};
  const auto torus = kernel::Solid::revolve(kernel::Profile{kernel::Frame{}, {{1, kernel::ProfileCurve::Kind::Circle, {}, {}, {20.0, 0.0}, 5.0}}}, yAxis, 0.0, 360.0, "torus");
  const auto ring = faceOfKind(torus, kernel::FaceGeometry::Kind::Torus);
  found = between({ring}, {pointAt({50.0, 10.0, 0.0})});
  CHECK_THAT(present(found.maximum).value, WithinRel(std::sqrt(5000.0) + 5.0, 1e-6));

  // The same sphere with its surface made a B-spline, read back from STEP.
  const TopoDS_Shape nurbs = BRepBuilderAPI_NurbsConvert(BRepPrimAPI_MakeSphere(gp_Pnt(0.0, 0.0, 0.0), 10.0).Shape()).Shape();
  const auto imported = kernel::importStep(kernel::detail::stepText(nurbs), "nurbs");
  REQUIRE(imported.solids.size() == 1);
  const auto& spline = imported.solids.front();
  std::vector<kernel::Pick> skin;
  for (std::uint32_t id = 1; id <= spline.faceNames().size(); ++id) {
    CHECK(spline.faceGeometry(id, false).kind == kernel::FaceGeometry::Kind::Other);
    skin.push_back(kernel::Pick{&spline, kernel::EntityKind::Face, id});
  }
  REQUIRE_FALSE(skin.empty());
  found = between(skin, {pointAt(away)});
  CHECK_THAT(present(found.maximum).value, WithinRel(reach + 10.0, 1e-6));
  found = between(skin, {ballTwo});
  CHECK_THAT(present(found.maximum).value, WithinRel(65.0, 1e-6));
}

TEST_CASE("between a line and a plane the angle is that to the plane, but Measure Angle keeps the one to the normal") {
  const auto block = kernel::Solid::box({0.0, 0.0, -20.0}, 40.0, 40.0, 20.0, "block");
  const auto pin = kernel::Solid::cylinder({20.0, 20.0, -20.0}, {0.0, 0.0, 1.0}, 5.0, 20.0, "pin");
  const auto top = faceWith(block, {0.0, 0.0, 1.0}, 0.0);
  const auto side = faceWith(block, {1.0, 0.0, 0.0}, 40.0);
  const auto wall = faceOfKind(pin, kernel::FaceGeometry::Kind::Cylinder);
  CHECK_THAT(present(between({wall}, {top}).angle), WithinAbs(90.0, 1e-9));
  CHECK_THAT(present(between({top}, {wall}).angle), WithinAbs(90.0, 1e-9));
  CHECK_THAT(present(between({wall}, {side}).angle), WithinAbs(0.0, 1e-9));

  kernel::Pick axis;
  axis.axis = kernel::Axis{{0.0, 0.0, 0.0}, {0.0, std::sin(0.5), std::cos(0.5)}};
  kernel::Pick plane;
  plane.plane = kernel::Frame{};
  const double tilt = 0.5 * 180.0 / std::numbers::pi;
  CHECK_THAT(present(between({axis}, {plane}).angle), WithinAbs(90.0 - tilt, 1e-9));
  CHECK_THAT(kernel::measureAngle(axis, plane), WithinAbs(tilt, 1e-9));
  const auto edge = edgeFrom(block, {40.0, 0.0, 0.0}, {40.0, 40.0, 0.0});
  CHECK_THAT(present(between({edge}, {top}).angle), WithinAbs(0.0, 1e-9));
  CHECK_THAT(kernel::measureAngle(edge, top), WithinAbs(90.0, 1e-9));
}

TEST_CASE("a torus gives its axis, and a circular edge its axis as the projection vector") {
  const kernel::Axis yAxis{{0.0, 0.0, 0.0}, {0.0, 1.0, 0.0}};
  const auto torus = kernel::Solid::revolve(kernel::Profile{kernel::Frame{}, {{1, kernel::ProfileCurve::Kind::Circle, {}, {}, {20.0, 0.0}, 5.0}}}, yAxis, 0.0, 360.0, "torus");
  const auto shaft = kernel::Solid::cylinder({50.0, -5.0, 0.0}, {0.0, 1.0, 0.0}, 2.0, 10.0, "shaft");
  const auto ring = faceOfKind(torus, kernel::FaceGeometry::Kind::Torus);
  const auto wall = faceOfKind(shaft, kernel::FaceGeometry::Kind::Cylinder);
  auto found = between({ring}, {wall});
  REQUIRE(found.centre);
  CHECK_THAT(present(found.centre).value, WithinAbs(50.0, 1e-9));
  CHECK_THAT(present(found.angle), WithinAbs(0.0, 1e-9));
  kernel::BetweenOptions underlying;
  underlying.underlying = true;
  CHECK_THAT(between({ring}, {wall}, underlying).minimum.value, WithinAbs(50.0, 1e-9));

  const auto low = kernel::Solid::box({0.0, 0.0, 0.0}, 10.0, 10.0, 10.0, "low");
  const auto high = kernel::Solid::box({25.0, 0.0, 30.0}, 10.0, 10.0, 10.0, "high");
  const auto pipe = kernel::Solid::cylinder({0.0, 0.0, 0.0}, {0.0, 0.0, 1.0}, 5.0, 10.0, "pipe");
  const auto rim = circleAt(pipe, {0.0, 0.0, 10.0});
  kernel::BetweenOptions alongRim;
  alongRim.alongPick = &rim;
  found = between({faceWith(low, {0.0, 0.0, 1.0}, 10.0)}, {faceWith(high, {0.0, 0.0, -1.0}, -30.0)}, alongRim);
  REQUIRE(found.projected);
  CHECK_THAT(present(found.projected).value, WithinAbs(20.0, 1e-9));
  CHECK_THAT(std::abs(found.direction[2]), WithinAbs(1.0, 1e-12));
}

namespace {

int measureGuards = 0;

// The outer guard of a measure passes; those of the maximum and projected distances fail.
void failAfterFirst(const char* what) {
  if (std::string_view(what) == "measure" && ++measureGuards > 1) {
    throw std::runtime_error("injected");
  }
}

struct Injected {
  explicit Injected(void (*hook)(const char*)) { kernel::detail::faultInjection = hook; }
  Injected(const Injected&) = delete;
  Injected& operator=(const Injected&) = delete;
  ~Injected() { kernel::detail::faultInjection = nullptr; }
};

}  // namespace

TEST_CASE("a maximum or projected distance that fails is left out with a note, the rest measured") {
  const auto a = kernel::Solid::box({0.0, 0.0, 0.0}, 10.0, 10.0, 10.0, "a");
  const auto b = kernel::Solid::box({20.0, 0.0, 0.0}, 10.0, 10.0, 10.0, "b");
  const auto right = faceWith(a, {1.0, 0.0, 0.0}, 10.0);
  const auto left = faceWith(b, {-1.0, 0.0, 0.0}, -20.0);
  kernel::BetweenOptions alongX;
  alongX.along = Vec{1.0, 0.0, 0.0};
  measureGuards = 0;
  kernel::Between found;
  {
    const Injected injected(failAfterFirst);
    found = between({right}, {left}, alongX);
  }
  CHECK_THAT(found.minimum.value, WithinAbs(10.0, 1e-9));
  CHECK_FALSE(found.maximum);
  CHECK_FALSE(found.projected);
  CHECK_THAT(present(found.angle), WithinAbs(180.0, 1e-9));
  REQUIRE(found.notes.size() == 2);
  CHECK(found.notes[0] == "The maximum distance could not be measured");
  CHECK(found.notes[1] == "The projected distance could not be measured");
}

TEST_CASE("a tube cut aslant measures its volume, area, centre and moments as the closed forms give them") {
  constexpr double outer = 25.0;
  constexpr double inner = 13.0;
  constexpr double height = 20.0;
  constexpr double slope = 0.5;
  Document document;
  document.add("cylinder", {{"diameter", 2.0 * outer}, {"height", 2.0 * height}});
  document.add("cylinder", {{"diameter", 2.0 * inner}, {"height", 2.0 * height}, {"boolean", "subtract"}});
  const Json points = Json::array({Json::array({0.0, 0.0, height}), Json::array({10.0, 0.0, height + 10.0 * slope}), Json::array({0.0, 10.0, height})});
  const auto plane = document.add("datumPlane", {{"type", "threePoints"}, {"points", points}});
  document.add("trimBody", {{"plane", featureRef(plane)}});
  CHECK(document.solid()->stats().faces == 4);
  CHECK(document.solid()->stats().edges == 6);

  // Under z = h + k x over the ring: its area, and the second moment of the ring about a diameter.
  const double ring = std::numbers::pi * (outer * outer - inner * inner);
  const double disc = std::numbers::pi * (std::pow(outer, 4) - std::pow(inner, 4)) / 4.0;
  const double volume = ring * height;
  const double area = 2.0 * std::numbers::pi * height * (outer + inner) + ring * (1.0 + std::sqrt(1.0 + slope * slope));
  const double x = slope * disc / volume;
  const double z = (height * height * ring + slope * slope * disc) / 2.0 / volume;
  const double xx = height * disc - volume * x * x;
  const double yy = height * disc;
  const double zz = (std::pow(height, 3) * ring + 3.0 * height * slope * slope * disc) / 3.0 - volume * z * z;
  const double xz = height * slope * disc - volume * x * z;
  const double mean = (yy + zz + xx + yy) / 2.0;
  const double spread = std::hypot((zz - xx) / 2.0, xz);
  std::array<double, 3> expected{xx + zz, mean - spread, mean + spread};
  std::sort(expected.begin(), expected.end());

  const Json measured = document.measure("body", {{"density", 1.0}});
  CHECK_THAT(measured["volume"].get<double>(), WithinRel(volume, 1e-7));
  CHECK_THAT(measured["area"].get<double>(), WithinRel(area, 1e-6));
  CHECK_THAT(measured["centroid"][0].get<double>(), WithinAbs(x, 1e-6));
  CHECK_THAT(measured["centroid"][2].get<double>(), WithinAbs(z, 1e-6));
  for (std::size_t k = 0; k < 3; ++k) CHECK_THAT(measured["principalMoments"][k].get<double>(), WithinRel(expected[k], 1e-7));
}

TEST_CASE("Measure Body on several bodies sums them and gives the inertia of the set about its centre of mass") {
  Document document;
  document.add("cylinder", {{"diameter", 10.0}, {"height", 20.0}});
  document.add("cylinder", {{"point", {30.0, 0.0, 0.0}}, {"diameter", 10.0}, {"height", 20.0}, {"boolean", "none"}});
  const Json bodies = document.state()["bodies"];
  REQUIRE(bodies.size() == 2);
  const Json names = {bodies[0]["name"], bodies[1]["name"]};
  const double density = document.measure("body", {{"body", names[0]}})["density"].get<double>();
  const Json both = document.measure("body", {{"bodies", names}});
  const double volume = std::numbers::pi * 25.0 * 20.0;
  const double mass = volume * density;
  CHECK_THAT(both["volume"].get<double>(), WithinRel(2.0 * volume, 1e-9));
  CHECK_THAT(both["area"].get<double>(), WithinRel(2.0 * (2.0 * std::numbers::pi * 25.0 + std::numbers::pi * 10.0 * 20.0), 1e-9));
  CHECK_THAT(both["mass"].get<double>(), WithinRel(2.0 * mass, 1e-9));
  CHECK(near(both["centerOfMass"].get<Vec>(), {15.0, 0.0, 10.0}));
  // Each cylinder about its own centre: m(3r^2 + h^2)/12 across, m r^2 / 2 along; then 15 mm off the centre of the set.
  std::vector<double> expected{2.0 * mass * 475.0 / 12.0, 2.0 * (mass * 475.0 / 12.0 + mass * 225.0), 2.0 * (mass * 12.5 + mass * 225.0)};
  std::vector<double> moments = both["principalMoments"].get<std::vector<double>>();
  std::sort(expected.begin(), expected.end());
  std::sort(moments.begin(), moments.end());
  for (std::size_t k = 0; k < 3; ++k) CHECK_THAT(moments[k], WithinRel(expected[k], 1e-6));
  CHECK_THROWS(document.measure("body", {{"bodies", Json::array()}}));
}

TEST_CASE("a measured expression takes the value measured; associative, it follows the part and drives what reads it") {
  Document document;
  document.add("cylinder", {{"diameter", 10.0}, {"height", 20.0}});
  const Json between = {{"a", faceRef("cylinder:1:start")}, {"b", faceRef("cylinder:1:end")}};
  const Json height = {{"terms", Json::array({{{"what", "between"}, {"params", between}, {"key", "/minimum/distance"}}})}};
  const Json area = {{"terms", Json::array({{{"what", "area"}, {"params", {{"entity", faceRef("cylinder:1:end")}}}, {"key", "/area"}}})}};
  CHECK(document.addMeasuredExpression("tall", "length", height, true) == "tall");
  const std::string fixed = document.addMeasuredExpression("", "none", area, false);
  const std::string followed = document.addMeasuredExpression("", "none", area, true);
  CHECK(fixed.starts_with("p"));
  CHECK(followed == "p" + std::to_string(std::stoi(fixed.substr(1)) + 1));
  document.add("cylinder", {{"point", {30.0, 0.0, 0.0}}, {"diameter", 10.0}, {"height", "tall"}, {"boolean", "none"}});
  const auto value = [&](const std::string& name) {
    const Json state = document.state();
    for (const Json& entry : state["expressions"]) {
      if (entry["name"] == name) return entry["value"].get<double>();
    }
    FAIL("no expression " + name);
    return 0.0;
  };
  CHECK_THAT(value("tall"), WithinAbs(20.0, 1e-9));
  CHECK_THAT(value(fixed), WithinRel(std::numbers::pi * 25.0, 1e-9));

  document.update(1, {{"diameter", 20.0}, {"height", 30.0}});
  CHECK_THAT(value("tall"), WithinAbs(30.0, 1e-9));
  CHECK_THAT(value(followed), WithinRel(std::numbers::pi * 100.0, 1e-9));
  CHECK_THAT(value(fixed), WithinRel(std::numbers::pi * 25.0, 1e-9));
  const Json second = document.state()["bodies"][1]["name"];
  CHECK_THAT(document.measure("body", {{"body", second}})["volume"].get<double>(), WithinRel(std::numbers::pi * 25.0 * 30.0, 1e-9));

  const Json state = document.state();
  for (const Json& entry : state["expressions"]) {
    if (entry["name"] == followed) CHECK(entry["measure"]["terms"][0]["what"] == "area");
    if (entry["name"] == fixed) CHECK_FALSE(entry.contains("measure"));
  }
  CHECK_THROWS(document.addMeasuredExpression("", "none", Json::object(), true));
}

namespace {

Json expressionNamed(const Document& document, const std::string& name) {
  const Json state = document.state();
  for (const Json& entry : state["expressions"]) {
    if (entry["name"] == name) return entry;
  }
  FAIL("no expression " + name);
  return {};
}

}  // namespace

TEST_CASE("Measure Body on offset bodies of different densities gives the inertia tensor of the set about its centre of mass") {
  Document document;
  document.add("block", {{"origin", {0.0, 0.0, 0.0}}, {"dx", 10.0}, {"dy", 20.0}, {"dz", 30.0}});
  document.add("block", {{"origin", {40.0, 30.0, -20.0}}, {"dx", 10.0}, {"dy", 10.0}, {"dz", 10.0}, {"boolean", "none"}});
  const Json bodies = document.state()["bodies"];
  REQUIRE(bodies.size() == 2);
  const std::array<double, 2> density{2e-6, 5e-6};
  const std::array<Vec, 2> size{Vec{10.0, 20.0, 30.0}, Vec{10.0, 10.0, 10.0}};
  const std::array<Vec, 2> centre{Vec{5.0, 10.0, 15.0}, Vec{45.0, 35.0, -15.0}};
  for (std::size_t k = 0; k < 2; ++k) document.setBodyAttributes(bodies[k]["name"].get<std::string>(), {{"density", density[k]}});
  // Twice the same body counts once.
  const Json set = document.measure("body", {{"bodies", {bodies[0]["name"], bodies[1]["name"], bodies[0]["name"]}}});
  CHECK(set["each"].size() == 2);
  CHECK(set["each"][1]["densitySource"] == "body");
  std::array<double, 2> mass{};
  double total = 0.0;
  Vec at{};
  for (std::size_t k = 0; k < 2; ++k) {
    mass[k] = density[k] * size[k][0] * size[k][1] * size[k][2];
    total += mass[k];
    for (std::size_t i = 0; i < 3; ++i) at[i] += mass[k] * centre[k][i];
  }
  for (double& coordinate : at) coordinate /= total;
  CHECK_THAT(set["mass"].get<double>(), WithinRel(total, 1e-9));
  CHECK(near(set["centerOfMass"].get<Vec>(), at));
  // A box about its centre: m (b^2 + c^2) / 12 and the like; then m (|d|^2 I - d d^T) for its offset d from the centre of the set.
  std::array<std::array<double, 3>, 3> expected{};
  for (std::size_t k = 0; k < 2; ++k) {
    const Vec& s = size[k];
    const Vec d{centre[k][0] - at[0], centre[k][1] - at[1], centre[k][2] - at[2]};
    const double square = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
    for (std::size_t i = 0; i < 3; ++i) {
      for (std::size_t j = 0; j < 3; ++j) {
        const double own = i == j ? mass[k] * (s[(i + 1) % 3] * s[(i + 1) % 3] + s[(i + 2) % 3] * s[(i + 2) % 3]) / 12.0 : 0.0;
        expected[i][j] += own + mass[k] * ((i == j ? square : 0.0) - d[i] * d[j]);
      }
    }
  }
  const double scale = expected[0][0] + expected[1][1] + expected[2][2];
  for (std::size_t i = 0; i < 3; ++i) {
    for (std::size_t j = 0; j < 3; ++j) CHECK_THAT(set["inertia"][i][j].get<double>(), WithinAbs(expected[i][j], 1e-9 * scale));
  }
  // Each principal axis is an eigenvector of that tensor for its moment.
  double moments = 0.0;
  for (std::size_t k = 0; k < 3; ++k) {
    const double moment = set["principalMoments"][k].get<double>();
    const Vec axis = set["principalAxes"][k].get<Vec>();
    moments += moment;
    for (std::size_t i = 0; i < 3; ++i) {
      const double image = expected[i][0] * axis[0] + expected[i][1] * axis[1] + expected[i][2] * axis[2];
      CHECK_THAT(image, WithinAbs(moment * axis[i], 1e-8 * scale));
    }
  }
  CHECK_THAT(moments, WithinRel(scale, 1e-9));
}

TEST_CASE("an associative measure that drives what it measures is replayed once, and says so") {
  Document document;
  document.add("cylinder", {{"diameter", 10.0}, {"height", 20.0}});
  const Json between = {{"a", faceRef("cylinder:1:start")}, {"b", faceRef("cylinder:1:end")}};
  document.addMeasuredExpression("tall", "length", {{"terms", Json::array({{{"what", "between"}, {"params", between}, {"key", "/minimum/distance"}}})}}, true);
  CHECK_FALSE(expressionNamed(document, "tall").contains("measureError"));
  // Built with 20 + 5, measured 25, built again with 25 + 5: the value no longer is what the part measures.
  document.update(1, {{"diameter", 10.0}, {"height", "tall + 5"}});
  CHECK_THAT(expressionNamed(document, "tall")["value"].get<double>(), WithinAbs(25.0, 1e-9));
  CHECK(expressionNamed(document, "tall")["measureError"] == "it changes what it measures");
  CHECK_THAT(document.measure("body", Json::object())["volume"].get<double>(), WithinRel(std::numbers::pi * 25.0 * 30.0, 1e-9));
  document.undo();
  CHECK_THAT(expressionNamed(document, "tall")["value"].get<double>(), WithinAbs(20.0, 1e-9));
  CHECK_FALSE(expressionNamed(document, "tall").contains("measureError"));
  document.redo();
  CHECK(expressionNamed(document, "tall")["measureError"] == "it changes what it measures");
}

TEST_CASE("an associative measure survives undo, reopening and the loss of what it measures, and its formula is not typed") {
  Document document;
  document.add("cylinder", {{"diameter", 10.0}, {"height", 20.0}});
  document.add("cylinder", {{"point", {30.0, 0.0, 0.0}}, {"diameter", 20.0}, {"height", 20.0}, {"boolean", "none"}});
  const Json area = {{"terms", Json::array({{{"what", "area"}, {"params", {{"entity", faceRef("cylinder:2:end")}}}, {"key", "/area"}}})}};
  const std::string name = document.addMeasuredExpression("", "none", area, true);
  CHECK_THAT(expressionNamed(document, name)["value"].get<double>(), WithinRel(std::numbers::pi * 100.0, 1e-9));
  CHECK_THROWS_WITH(document.updateExpression(name, "3", "", {}), name + " is measured");

  Document reopened = Document::load(document.save());
  CHECK(expressionNamed(reopened, name)["measure"] == expressionNamed(document, name)["measure"]);
  CHECK_FALSE(expressionNamed(reopened, name).contains("measureError"));
  reopened.update(2, {{"point", {30.0, 0.0, 0.0}}, {"diameter", 30.0}, {"height", 20.0}, {"boolean", "none"}});
  CHECK_THAT(expressionNamed(reopened, name)["value"].get<double>(), WithinRel(std::numbers::pi * 225.0, 1e-9));

  document.remove(2);
  CHECK_THAT(expressionNamed(document, name)["value"].get<double>(), WithinRel(std::numbers::pi * 100.0, 1e-9));
  CHECK(expressionNamed(document, name).contains("measureError"));
  document.undo();
  CHECK_FALSE(expressionNamed(document, name).contains("measureError"));
  document.redo();
  const Document lost = Document::load(document.save());
  REQUIRE(lost.bodies().size() == 1);
  CHECK(expressionNamed(lost, name).contains("measureError"));
}

TEST_CASE("an associative mass follows a change of material alone; a measure fixed at its timestamp ignores the features after it") {
  Document document;
  document.add("cylinder", {{"diameter", 10.0}, {"height", 20.0}});
  const Json body = document.state()["bodies"][0]["name"];
  const Json mass = {{"terms", Json::array({{{"what", "body"}, {"params", {{"body", body}}}, {"key", "/mass"}}})}};
  const Json area = {{"terms", Json::array({{{"what", "area"}, {"params", {{"entity", faceRef("cylinder:1:end")}}}, {"key", "/area"}}})}};
  Json fixedArea = area;
  fixedArea["fixed"] = true;
  const std::string weight = document.addMeasuredExpression("", "none", mass, true);
  const std::string followed = document.addMeasuredExpression("", "none", area, true);
  const std::string fixed = document.addMeasuredExpression("", "none", fixedArea, true);
  const auto value = [&](const std::string& name) { return expressionNamed(document, name)["value"].get<double>(); };
  CHECK(expressionNamed(document, fixed)["measure"]["timestamp"] == 1);
  CHECK_FALSE(expressionNamed(document, followed)["measure"].contains("timestamp"));

  document.assignMaterial({body.get<std::string>()}, false, "Aluminium 6061-T6");
  const double aluminium = document.measure("body", {{"body", body}})["mass"].get<double>();
  CHECK_THAT(value(weight), WithinRel(aluminium, 1e-9));
  document.assignMaterial({body.get<std::string>()}, false, "Steel S235JR");
  const double steel = document.measure("body", {{"body", body}})["mass"].get<double>();
  CHECK(steel > aluminium);
  CHECK_THAT(value(weight), WithinRel(steel, 1e-9));

  // A bore after the timestamp takes a disc of radius 2 out of the end face for the measure that follows the part only.
  document.add("cylinder", {{"diameter", 4.0}, {"height", 20.0}, {"boolean", "subtract"}});
  CHECK_THAT(value(followed), WithinRel(std::numbers::pi * 21.0, 1e-6));
  CHECK_THAT(value(fixed), WithinRel(std::numbers::pi * 25.0, 1e-9));
  document.update(1, {{"diameter", 20.0}, {"height", 20.0}});
  CHECK_THAT(value(fixed), WithinRel(std::numbers::pi * 100.0, 1e-9));
  CHECK_THAT(value(followed), WithinRel(std::numbers::pi * 96.0, 1e-6));
}

TEST_CASE("a measured point expression takes the centroid of a body and follows it, and a point By Expression with it") {
  Document document;
  document.add("cylinder", {{"diameter", 10.0}, {"height", 20.0}});
  const Json body = document.state()["bodies"][0]["name"];
  const Json centroid = {{"terms", Json::array({{{"what", "body"}, {"params", {{"body", body}}}, {"key", "/centroid"}}})}};
  CHECK(document.addMeasuredExpression("middle", "none", centroid, true, std::nullopt, "point") == "middle");
  CHECK(expressionNamed(document, "middle")["type"] == "point");
  CHECK(expressionNamed(document, "middle")["unit"] == "length");
  const auto xyz = [&] { return expressionNamed(document, "middle")["xyz"].get<Vec>(); };
  CHECK_THAT(xyz()[2], WithinAbs(10.0, 1e-9));
  const std::uint32_t point = document.add("point", {{"type", "expression"}, {"expression", "middle"}});
  document.update(1, {{"diameter", 10.0}, {"height", 30.0}});
  CHECK_THAT(xyz()[0], WithinAbs(0.0, 1e-9));
  CHECK_THAT(xyz()[2], WithinAbs(15.0, 1e-9));
  CHECK_THAT(infoOf(document, point)["point"][2].get<double>(), WithinAbs(15.0, 1e-9));
  CHECK(contains(refusal([&] { document.updateExpression("middle", "point(0, 0, 0)", ""); }), "is measured"));

  const Json area = {{"terms", Json::array({{{"what", "area"}, {"params", {{"entity", faceRef("cylinder:1:end")}}}, {"key", "/area"}}})}};
  CHECK(contains(refusal([&] { document.addMeasuredExpression("", "none", area, true, std::nullopt, "point"); }), "no point at /area"));
  CHECK(contains(refusal([&] { document.addMeasuredExpression("", "none", area, true, std::nullopt, "vector"); }), "a number or a point"));
}

TEST_CASE("a unified copy merges faces on one surface and counts the seams apart") {
  const kernel::Solid pair = kernel::Solid::box({0.0, 0.0, 0.0}, 10.0, 10.0, 10.0, "a").united(kernel::Solid::box({10.0, 0.0, 0.0}, 10.0, 10.0, 10.0, "b"));
  const auto merged = pair.unified();
  CHECK(merged.faces == 6);
  CHECK(merged.edges == 12);
  CHECK(merged.seams == 0);
  CHECK_THAT(pair.stats().volume, WithinRel(2000.0, 1e-12));

  const auto cylinder = kernel::Solid::cylinder({0.0, 0.0, 0.0}, {0.0, 0.0, 1.0}, 5.0, 10.0, "c").unified();
  CHECK(cylinder.faces == 3);
  CHECK(cylinder.edges == 3);
  CHECK(cylinder.seams == 1);

  const auto sphere = kernel::Solid::sphere({0.0, 0.0, 0.0}, 5.0, "s").unified();
  CHECK(sphere.faces == 1);
  CHECK(sphere.edges == sphere.seams);
}

TEST_CASE("a unified copy counts as one face the pieces of a wall left on both sides of its seam") {
  // A window through the wall of a post across the line its seam lies on, and a notch from the top that opens
  // into the window on one side: the strip of wall over the window crosses the seam.
  const kernel::Solid post = kernel::Solid::cylinder({0.0, 0.0, 0.0}, {0.0, 0.0, 1.0}, 15.0, 8.9, "post");
  const kernel::Solid windowed = post.subtracted(kernel::Solid::box({10.0, -5.6, 1.5}, 10.0, 6.2, 4.4, "window"));
  const kernel::Solid notched = windowed.subtracted(kernel::Solid::box({5.0, -20.0, 1.3}, 15.0, 16.8, 10.0, "notch"));
  const kernel::ShapeStats stats = notched.stats();
  CHECK(stats.valid);
  CHECK_THAT(stats.volume, WithinRel(std::numbers::pi * 225.0 * 8.9 - 625.33233274233, 1e-9));
  const auto merged = notched.unified();
  // The strip over the window is a face of its own here; by hand, top, bottom, wall, four faces of the window
  // and three of the notch, met in twenty-two edges, the wall meeting the side of the notch twice.
  CHECK(stats.faces == 11);
  CHECK(merged.faces == 10);
  CHECK(merged.edges - merged.seams == 22);
}

TEST_CASE("a unified copy joins the pieces of an ellipse that the seam between two pieces of a wall ends on") {
  // The post above under a slanted top, z = 5 + 0.2 x: the seam over the window ends on an ellipse.
  const double r = 15.0;
  const double k = 0.2;
  const kernel::Solid post = kernel::Solid::cylinder({0.0, 0.0, 0.0}, {0.0, 0.0, 1.0}, r, 8.9, "post");
  const kernel::Solid windowed = post.subtracted(kernel::Solid::box({10.0, -5.6, 1.5}, 10.0, 6.2, 4.4, "window"));
  const kernel::Solid notched = windowed.subtracted(kernel::Solid::box({5.0, -20.0, 1.3}, 15.0, 16.8, 10.0, "notch"));
  const kernel::Solid above = kernel::Solid::box({-40.0, -40.0, 5.0}, 80.0, 80.0, 30.0, "above")
                                  .rotated({{0.0, 0.0, 5.0}, {0.0, -1.0, 0.0}}, std::atan(k) * 180.0 / std::numbers::pi, "above");
  const kernel::Solid slanted = notched.subtracted(above);

  const double pi = std::numbers::pi;
  const auto chord = [&](double y) { return std::sqrt(r * r - y * y); };
  const auto disc = [&](double x) { return (x * chord(x) + r * r * std::asin(x / r)) / 2.0; };
  const auto moment = [&](double x) { return -std::pow(r * r - x * x, 1.5) / 3.0; };
  const double x1 = chord(3.2);
  const double notchArea = disc(x1) - disc(5.0) - 3.2 * (x1 - 5.0);
  const double notchMoment = moment(x1) - moment(5.0) - 3.2 * (x1 * x1 - 25.0) / 2.0;
  const double windowArea = disc(0.6) - disc(-3.2) - 10.0 * 3.8;
  const double top = 5.0 - 1.3;
  const double ta = -std::acos(5.0 / r);
  const double tb = -std::asin(3.2 / r);
  const double tc = std::asin(0.6 / r);
  const double wall = r * (10.0 * pi - top * (tb - ta) - k * r * (std::sin(tb) - std::sin(ta)) - 4.4 * (tc - tb));
  const double notchSides = (chord(5.0) - 3.2) * (top + 5.0 * k) + top * (x1 - 5.0) + k * (x1 * x1 - 25.0) / 2.0 - 4.4 * (x1 - 10.0);
  const double windowSides = 3.8 * 4.4 + 2.0 * windowArea + 4.4 * (chord(0.6) - 10.0);

  const kernel::ShapeStats stats = slanted.stats();
  CHECK(stats.valid);
  CHECK_THAT(stats.volume, WithinRel(5.0 * pi * r * r - 4.4 * windowArea - top * notchArea - k * notchMoment, 1e-9));
  CHECK_THAT(stats.volume, WithinRel(3062.132750896417, 1e-9));
  CHECK_THAT(stats.area, WithinRel(pi * r * r + (pi * r * r - notchArea) * std::sqrt(1.0 + k * k) + wall + notchSides + windowSides + notchArea, 1e-9));
  const auto merged = slanted.unified();
  CHECK(stats.faces == 11);
  CHECK(merged.faces == 10);
  CHECK(merged.edges - merged.seams == 22);
}

TEST_CASE("a unified copy keeps apart two pieces of a curve that open faces meet in, read from a file") {
  // A prism 5 high on the parabola y = 8 (1 - x^2 / 100) over its chord, the arch parted at its top, top and bottom.
  // Two quadratic spans meeting at the top, measured exactly on the extrusion and on the planes it bounds.
  TColgp_Array1OfPnt poles(1, 4);
  poles(1) = gp_Pnt(10.0, 0.0, 0.0);
  poles(2) = gp_Pnt(5.0, 8.0, 0.0);
  poles(3) = gp_Pnt(-5.0, 8.0, 0.0);
  poles(4) = gp_Pnt(-10.0, 0.0, 0.0);
  TColStd_Array1OfReal knots(1, 3);
  knots(1) = 0.0;
  knots(2) = 0.5;
  knots(3) = 1.0;
  TColStd_Array1OfInteger multiplicities(1, 3);
  multiplicities(1) = 3;
  multiplicities(2) = 1;
  multiplicities(3) = 3;
  const TopoDS_Edge arch = BRepBuilderAPI_MakeEdge(Handle(Geom_BSplineCurve)(new Geom_BSplineCurve(poles, knots, multiplicities, 2))).Edge();
  const TopoDS_Edge chord = BRepBuilderAPI_MakeEdge(gp_Pnt(-10.0, 0.0, 0.0), gp_Pnt(10.0, 0.0, 0.0)).Edge();
  const TopoDS_Face base = BRepBuilderAPI_MakeFace(BRepBuilderAPI_MakeWire(chord, arch).Wire(), true).Face();
  const TopoDS_Shape prism = BRepPrimAPI_MakePrism(base, gp_Vec(0.0, 0.0, 5.0)).Shape();
  BRepAlgoAPI_Splitter splitter;
  TopTools_ListOfShape arguments;
  arguments.Append(prism);
  TopTools_ListOfShape tops;
  tops.Append(BRepBuilderAPI_MakeVertex(gp_Pnt(0.0, 8.0, 0.0)).Vertex());
  tops.Append(BRepBuilderAPI_MakeVertex(gp_Pnt(0.0, 8.0, 5.0)).Vertex());
  splitter.SetArguments(arguments);
  splitter.SetTools(tops);
  splitter.Build();
  REQUIRE(splitter.IsDone());
  const auto imported = kernel::importStep(kernel::detail::stepText(splitter.Shape()), "arch");
  REQUIRE(imported.solids.size() == 1);
  const kernel::Solid& body = imported.solids.front();

  const double a = 0.16;
  const double length = 2.0 * (5.0 * std::sqrt(1.0 + 100.0 * a * a) + std::asinh(10.0 * a) / (2.0 * a));
  const kernel::ShapeStats stats = body.stats();
  CHECK(stats.valid);
  CHECK_THAT(stats.volume, WithinRel(5.0 * 320.0 / 3.0, 1e-9));
  CHECK_THAT(stats.area, WithinRel(2.0 * 320.0 / 3.0 + 20.0 * 5.0 + 5.0 * length, 1e-9));
  CHECK(stats.faces == 4);
  CHECK(stats.edges == 8);
  const auto merged = body.unified();
  CHECK(merged.faces == 4);
  CHECK(merged.seams == 0);
  CHECK(merged.edges == 8);
}

TEST_CASE("slots whose inner corners lie on the bore of a ring remove exactly what lies in them") {
  // Two opposite slots from the top, their inner end a chord whose ends are on the bore, across both seams.
  const double ri = 20.0;
  const double ro = 30.0;
  const double h = 10.0;
  const double a = 0.5;
  const double d = 1.0;
  const double li = std::sqrt(ri * ri - a * a);
  const kernel::Solid ring = kernel::Solid::cylinder({0.0, 0.0, 0.0}, {0.0, 0.0, 1.0}, ro, h, "outer")
                                 .subtracted(kernel::Solid::cylinder({0.0, 0.0, 0.0}, {0.0, 0.0, 1.0}, ri, h, "bore"));
  const kernel::Solid slotted = ring.subtracted(kernel::Solid::box({li, -a, h - d}, ro + 1.0 - li, 2.0 * a, d + 1.0, "right"))
                                    .subtracted(kernel::Solid::box({-ro - 1.0, -a, h - d}, ro + 1.0 - li, 2.0 * a, d + 1.0, "left"));
  const auto chordal = [&](double r) { return a * std::sqrt(r * r - a * a) + r * r * std::asin(a / r); };
  const double removed = 2.0 * d * (chordal(ro) - chordal(ri));
  const double sides = 4.0 * d * (std::sqrt(ro * ro - a * a) - li);
  const double walls = 4.0 * d * (ro * std::asin(a / ro) + ri * std::asin(a / ri));
  const double pi = std::numbers::pi;
  const kernel::ShapeStats stats = slotted.stats();
  CHECK(stats.valid);
  CHECK_THAT(stats.volume, WithinRel(pi * (ro * ro - ri * ri) * h - removed, 1e-9));
  CHECK_THAT(stats.area, WithinRel(2.0 * pi * (ro * ro - ri * ri) + 2.0 * pi * (ro + ri) * h + sides - walls, 1e-9));
  // Top in two, bottom, bore, outer wall, and a floor and two sides to each slot; by hand they meet in 26 edges.
  const auto merged = slotted.unified();
  CHECK(merged.faces == 11);
  CHECK(merged.edges - merged.seams == 26);
}

TEST_CASE("a kept measurement is measured again with the part when associative, saved with it, and undone in one step") {
  Document document;
  document.add("cylinder", {{"diameter", 10.0}, {"height", 20.0}});
  const Json between = {{"a", faceRef("cylinder:1:start")}, {"b", faceRef("cylinder:1:end")}};
  const Json height = Json::array({{{"what", "between"}, {"params", between}, {"key", "/minimum/distance"}}});
  const Json area = Json::array({{{"what", "area"}, {"params", {{"entity", faceRef("cylinder:1:end")}}}, {"key", "/area"}}});
  const Json rows = Json::array({{{"label", "Minimum Distance"}, {"text", "20 mm"}, {"terms", height}}, {{"label", "Area"}, {"text", "78.54 mm2"}, {"terms", area}},
                                 {{"label", "Delta X, Y, Z"}, {"text", "0, 0, 20 mm"}}});
  const Json leader = {{"what", "between"}, {"params", between}, {"a", "/minimum/pointA"}, {"b", "/minimum/pointB"}};
  const Json lines = Json::array({0.0, 0.0, 0.0, 0.0, 0.0, 20.0});
  const Json followed = {{"name", "Measure (1)"}, {"rows", rows}, {"leader", leader}, {"lines", lines}, {"at", {0.0, 0.0, 10.0}}, {"associative", true}, {"visible", true}};
  Json frozen = followed;
  frozen["name"] = "Measure (2)";
  frozen["associative"] = false;
  document.saveMeasurement(followed);
  document.saveMeasurement(frozen);
  REQUIRE(document.measurements().size() == 2);
  CHECK_FALSE(document.measurements()[0]["rows"][2].contains("terms"));
  document.undo();
  CHECK(document.measurements().size() == 1);
  document.redo();
  REQUIRE(document.measurements().size() == 2);

  const auto listed = [](const Document& part, std::size_t k) { return part.listMeasurements().at(k); };
  Json now = listed(document, 0);
  CHECK_THAT(now["rows"][0]["value"].get<double>(), WithinAbs(20.0, 1e-9));
  CHECK_THAT(now["rows"][1]["value"].get<double>(), WithinRel(std::numbers::pi * 25.0, 1e-9));
  CHECK_FALSE(now["rows"][0].contains("terms"));
  CHECK_FALSE(now.contains("leader"));
  REQUIRE(now["lines"].size() == 6);
  CHECK_THAT(std::abs(now["lines"][5].get<double>() - now["lines"][2].get<double>()), WithinAbs(20.0, 1e-9));

  document.update(1, {{"diameter", 20.0}, {"height", 30.0}});
  now = listed(document, 0);
  CHECK_THAT(now["rows"][0]["value"].get<double>(), WithinAbs(30.0, 1e-9));
  CHECK_THAT(now["rows"][1]["value"].get<double>(), WithinRel(std::numbers::pi * 100.0, 1e-9));
  CHECK_THAT(now["at"][2].get<double>(), WithinAbs(15.0, 1e-9));
  const Json still = listed(document, 1);
  CHECK_FALSE(still["rows"][0].contains("value"));
  CHECK(still["rows"][0]["text"] == "20 mm");
  CHECK(still["lines"] == lines);

  Document reopened = Document::load(document.save());
  REQUIRE(reopened.measurements().size() == 2);
  CHECK_THAT(listed(reopened, 0)["rows"][0]["value"].get<double>(), WithinAbs(30.0, 1e-9));

  Json hidden = document.measurements()[0];
  hidden["visible"] = false;
  document.saveMeasurement(hidden);
  CHECK(document.measurements()[0]["visible"] == false);
  document.undo();
  CHECK(document.measurements()[0]["visible"] == true);

  document.remove(1);
  now = listed(document, 0);
  CHECK(now["rows"][0].contains("error"));
  CHECK(now["rows"][0]["text"] == "20 mm");
  document.undo();
  CHECK_THAT(listed(document, 0)["rows"][0]["value"].get<double>(), WithinAbs(30.0, 1e-9));

  document.deleteMeasurement("measure (2)");
  CHECK(document.measurements().size() == 1);
  CHECK_THROWS(document.deleteMeasurement("Measure (2)"));
  document.undo();
  CHECK(document.measurements().size() == 2);
  Json wrong = followed;
  wrong["lines"] = Json::array({1.0, 2.0});
  CHECK_THROWS(document.saveMeasurement(wrong));
  wrong = followed;
  wrong["extra"] = 1;
  CHECK_THROWS(document.saveMeasurement(wrong));
}

TEST_CASE("slots through a chamfered ring, their end tangent to its outer wall, measure as their closed forms") {
  // The slots are as deep as the chamfer and their inner corners lie on the bore: their sides cut the cone.
  const double ri = 20.0;
  const double ro = 30.0;
  const double h = 10.0;
  const double a = 0.5;
  const double c = 1.0;
  const double li = std::sqrt(ri * ri - a * a);
  const kernel::Solid ring = kernel::Solid::cylinder({0.0, 0.0, 0.0}, {0.0, 0.0, 1.0}, ro, h - c, "outer")
                                 .united(kernel::Solid::cone({0.0, 0.0, h - c}, {0.0, 0.0, 1.0}, ro, ro - c, c, "chamfer"))
                                 .subtracted(kernel::Solid::cylinder({0.0, 0.0, 0.0}, {0.0, 0.0, 1.0}, ri, h, "bore"));
  const kernel::Solid slotted = ring.subtracted(kernel::Solid::box({li, -a, h - c}, ro - li, 2.0 * a, c, "right"))
                                    .subtracted(kernel::Solid::box({-ro, -a, h - c}, ro - li, 2.0 * a, c, "left"));

  const double pi = std::numbers::pi;
  const double top = ro - c;
  // Area of a disc of radius r within |y| < a, on one side, and its integrals over r.
  const auto strip = [&](double r) { return a * std::sqrt(r * r - a * a) + r * r * std::asin(a / r); };
  const auto stripIntegral = [&](double r) {
    const double s = std::sqrt(r * r - a * a);
    return r * r * r / 3.0 * std::asin(a / r) + 2.0 * a / 3.0 * r * s - a * a * a / 3.0 * std::log(r + s);
  };
  const auto sideIntegral = [&](double r) {
    const double s = std::sqrt(r * r - a * a);
    return r * s / 2.0 - a * a / 2.0 * std::log(r + s);
  };
  const double removed = stripIntegral(ro) - stripIntegral(top) - c * strip(ri);
  const double sides = 2.0 * (sideIntegral(ro) - sideIntegral(top) - c * li);
  const double bottoms = strip(ro) - strip(ri);
  const double lostTop = strip(top) - strip(ri);
  const double lostCone = std::numbers::sqrt2 * (strip(ro) - strip(top));
  const double lostBore = 2.0 * c * ri * std::asin(a / ri);
  const double ringVolume = pi * (ro * ro * (h - c) + c / 3.0 * (ro * ro + ro * top + top * top) - ri * ri * h);
  const double ringArea = pi * (ro * ro - ri * ri) + 2.0 * pi * ro * (h - c) + pi * (ro + top) * c * std::numbers::sqrt2 +
                          pi * (top * top - ri * ri) + 2.0 * pi * ri * h;

  const kernel::ShapeStats stats = slotted.stats();
  CHECK(stats.valid);
  CHECK_THAT(stats.volume, WithinRel(ringVolume - 2.0 * removed, 1e-9));
  CHECK_THAT(stats.area, WithinRel(ringArea + 2.0 * (sides + bottoms - lostTop - lostCone - lostBore), 1e-9));
  // Bottom, bore, outer wall, top and chamfer in two each, and a floor and two sides to each slot.
  const auto merged = slotted.unified();
  CHECK(merged.faces == 13);
  CHECK(merged.edges - merged.seams == 28);
}

TEST_CASE("the mass properties of a body are worked out once for its shape, and again where it is moved", "[measures]") {
  // Rational spline faces: integrated along their boundaries, the costly route of an imported vendor solid.
  const TopoDS_Shape nurbs = BRepBuilderAPI_NurbsConvert(BRepPrimAPI_MakeTorus(20.0, 5.0).Shape()).Shape();
  const std::string text = kernel::detail::stepText(nurbs);
  Document document;
  document.add("frozenBody", {{"format", "step"}, {"content", text}});
  timing::setTarget((std::filesystem::temp_directory_path() / "monge3d-mass-once.log").string());
  const auto worked = [] {
    const auto stages = timing::snapshot();
    return stages.contains("massProperties") ? stages.at("massProperties") : std::pair<double, int>{0.0, 0};
  };
  const auto before = worked();
  const auto timed = [&] {
    const auto start = std::chrono::steady_clock::now();
    Json measured = document.measure("body", {{"density", 1.0}});
    return std::pair{std::move(measured), std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - start).count()};
  };
  const auto [first, firstMs] = timed();
  const std::string name = document.state()["bodies"][0]["name"].get<std::string>();
  const auto [second, secondMs] = timed();
  CHECK(worked().second - before.second == 1);
  // A feature added resumes the replay on a copy of the kept state, a shape measured anew once.
  document.add("datumPlane", {{"type", "atDistance"}, {"plane", datum("XZ")}, {"distance", 5.0}});
  const auto [third, thirdMs] = timed();
  const auto [fourth, fourthMs] = timed();
  std::fprintf(stderr, "mass properties of a spline torus: %.1f ms, then %.1f ms; replayed %.1f ms, then %.1f ms\n", firstMs, secondMs, thirdMs,
               fourthMs);
  CHECK(worked().second - before.second == 2);
  CHECK(second == first);
  CHECK(third == first);
  CHECK(fourth == first);
  CHECK_THAT(first["volume"].get<double>(), WithinRel(2.0 * std::numbers::pi * std::numbers::pi * 20.0 * 25.0, 1e-6));
  CHECK_THAT(first["area"].get<double>(), WithinRel(4.0 * std::numbers::pi * std::numbers::pi * 20.0 * 5.0, 1e-6));
  CHECK_THAT(first["centroid"][2].get<double>(), WithinAbs(0.0, 1e-9));

  const kernel::Solid& body = bodyOf(document, name);
  const kernel::MassProperties here = body.massProperties();
  CHECK(worked().second - before.second == 2);
  const kernel::Solid moved = body.placed(kernel::Placement{.origin = {0.0, 0.0, 7.0}});
  const kernel::MassProperties there = moved.massProperties();
  timing::setTarget("");
  CHECK(worked().second - before.second == 3);
  CHECK_THAT(there.centroid[2], WithinAbs(here.centroid[2] + 7.0, 1e-9));
  CHECK_THAT(there.volume, WithinRel(here.volume, 1e-12));
}

namespace {

// Volume, first and second moments about the origin: 1, x, y, z, xx, yy, zz, xy, xz, yz.
using Ten = std::array<double, 10>;

Ten& operator+=(Ten& sum, const Ten& more) {
  for (std::size_t k = 0; k < sum.size(); ++k) sum[k] += more[k];
  return sum;
}

Ten scaled(Ten value, double factor) {
  for (double& v : value) v *= factor;
  return value;
}

template <typename F>
auto simpson(double a, double b, F f) {
  constexpr int n = 400;
  const double h = (b - a) / n;
  decltype(f(a)) sum{};
  for (int k = 0; k <= n; ++k) {
    const double w = (k == 0 || k == n) ? 1.0 : (k % 2 == 1 ? 4.0 : 2.0);
    if constexpr (std::is_same_v<decltype(sum), double>) {
      sum += w * h / 3.0 * f(a + k * h);
    } else {
      sum += scaled(f(a + k * h), w * h / 3.0);
    }
  }
  return sum;
}

// The moments of the segment x0 < x < x1 at (y, z).
Ten slab(double y, double z, double x0, double x1) {
  const double p0 = x1 - x0;
  const double p1 = (x1 * x1 - x0 * x0) / 2.0;
  const double p2 = (x1 * x1 * x1 - x0 * x0 * x0) / 3.0;
  return {p0, p1, y * p0, z * p0, p2, y * y * p0, z * z * p0, y * p1, z * p1, y * z * p0};
}

std::array<double, 3> principal(const Ten& m) {
  const double mass = m[0];
  const double cx = m[1] / mass;
  const double cz = m[3] / mass;
  const double xx = m[5] + m[6] - mass * cz * cz;
  const double yy = m[4] + m[6] - mass * (cx * cx + cz * cz);
  const double zz = m[4] + m[5] - mass * cx * cx;
  const double xz = -(m[8] - mass * cx * cz);
  const double mean = (xx + zz) / 2.0;
  const double spread = std::hypot((xx - zz) / 2.0, xz);
  std::array<double, 3> moments{yy, mean - spread, mean + spread};
  std::sort(moments.begin(), moments.end());
  return moments;
}

}  // namespace

TEST_CASE("a chamfered ring with a bore turned from an arc, notched across its seam, measures its volume, area, centre and moments as integrated by hand") {
  // Turned about z from (10, 0), (11.7, 0), (12, 0.3), (12, 2), (10, 2), and back to (10, 0) on an arc about (5, 1)
  // that bulges 0.1 outwards: its centre nearer the axis than its radius, the bore is a surface of revolution, not a
  // torus. The seam lies on +x. One cut takes off x > 11.9, through the chamfer cone short of its foot; the other a
  // notch |y| < 1 up to z = 0.4. The library's integration to a tolerance was 6e-5 off on the volume, 15 % on the
  // moments.
  constexpr double flat = 11.9;
  constexpr double notchTop = 0.4;
  const double pi = std::numbers::pi;
  const double root2 = std::numbers::sqrt2;
  const double bulge = std::sqrt(26.0);
  const double half = std::atan2(1.0, 5.0);
  const auto outer = [](double z) { return z < 0.3 ? 11.7 + z : 12.0; };
  const auto inner = [&](double z) { return 5.0 + std::sqrt(26.0 - (z - 1.0) * (z - 1.0)); };
  // The chamfer turned with the rest, or cut by the chamfer of the edge.
  const auto build = [&](const std::vector<std::array<double, 2>>& outline) {
    kernel::Profile profile;
    profile.frame = kernel::Frame{{0.0, 0.0, 0.0}, {1.0, 0.0, 0.0}, {0.0, 0.0, 1.0}, {0.0, -1.0, 0.0}};
    for (std::size_t k = 0; k + 1 < outline.size(); ++k) {
      kernel::ProfileCurve line;
      line.entity = static_cast<std::uint32_t>(k + 1);
      line.a = outline[k];
      line.b = outline[k + 1];
      profile.curves.push_back(line);
    }
    kernel::ProfileCurve arc;
    arc.entity = static_cast<std::uint32_t>(outline.size());
    arc.kind = kernel::ProfileCurve::Kind::Arc;
    arc.a = {10.0, 0.0};
    arc.b = {10.0, 2.0};
    arc.centre = {5.0, 1.0};
    profile.curves.push_back(arc);
    return kernel::Solid::revolve(profile, kernel::Axis{}, 0.0, 360.0, "ring");
  };
  const kernel::Solid turnedRing = build({{10.0, 0.0}, {11.7, 0.0}, {12.0, 0.3}, {12.0, 2.0}, {10.0, 2.0}});
  const kernel::Solid plainRing = build({{10.0, 0.0}, {12.0, 0.0}, {12.0, 2.0}, {10.0, 2.0}});
  std::uint32_t foot = 0;
  for (std::uint32_t id = 1; id <= plainRing.edgeNames().size(); ++id) {
    const auto edge = plainRing.edgeGeometry(id);
    if (edge.kind == kernel::EdgeGeometry::Kind::Circle && std::abs(edge.radius - 12.0) < 1e-9 && std::abs(edge.point[2]) < 1e-9) foot = id;
  }
  REQUIRE(foot != 0);
  const std::array<std::uint32_t, 1> feet{foot};
  const kernel::Solid chamferedRing = plainRing.chamferEdges(feet, 0.3);

  const auto turned = [&](double z) {
    const double r = outer(z);
    const double b = inner(z);
    const double a = pi * (r * r - b * b);
    const double q = pi * (std::pow(r, 4) - std::pow(b, 4)) / 4.0;
    return Ten{a, 0.0, 0.0, z * a, q, q, z * z * a, 0.0, 0.0, 0.0};
  };
  Ten whole = simpson(0.0, 0.3, turned);
  whole += simpson(0.3, 2.0, turned);
  // The bore, 2 pi times the integral of r ds along the arc, r = 5 + R cos t.
  const double bore = 2.0 * pi * bulge * (2.0 * 5.0 * half + 2.0 * bulge * std::sin(half));
  const double wholeArea = bore + pi * (11.7 * 11.7 - 100.0) + pi * (11.7 + 12.0) * 0.3 * root2 + 2.0 * pi * 12.0 * 1.7 + pi * (144.0 - 100.0);

  struct Case {
    const char* name;
    std::array<double, 3> corner;
    std::array<double, 3> size;
    Ten removed;
    double area;
    int faces;
    int edges;
    int mergedEdges;
  };
  // Beyond x = 11.9 at height z: y = Y sin t, Y the half chord; the cone from z = 0.2 as z = 0.2 + 0.1 s^2.
  const auto beyond = [&](double z) {
    const double r = outer(z);
    const double chord = std::sqrt(std::max(r * r - flat * flat, 0.0));
    return simpson(-pi / 2.0, pi / 2.0, [&](double t) {
      const double y = chord * std::sin(t);
      return scaled(slab(y, z, flat, std::sqrt(r * r - y * y)), chord * std::cos(t));
    });
  };
  const auto onCone = [](auto f) { return [f](double s) { return scaled(f(0.2 + 0.1 * s * s), 0.2 * s); }; };
  Ten cutOff = simpson(0.0, 1.0, onCone(beyond));
  cutOff += simpson(0.3, 2.0, beyond);
  const auto halfChord = [&](double z) { return std::sqrt(std::max(outer(z) * outer(z) - flat * flat, 0.0)); };
  const double flatArea = 1.7 * 2.0 * halfChord(1.0) + simpson(0.0, 1.0, [&](double s) { return 2.0 * halfChord(0.2 + 0.1 * s * s) * 0.2 * s; });
  const auto segment = [&](double r) { return r * r * std::acos(flat / r) - flat * std::sqrt(r * r - flat * flat); };
  const double lostCone = simpson(0.0, 1.0, [&](double s) {
    const double r = outer(0.2 + 0.1 * s * s);
    return 2.0 * std::acos(std::min(flat / r, 1.0)) * r * root2 * 0.2 * s;
  });
  const double flatCutArea = wholeArea - 2.0 * std::acos(flat / 12.0) * 12.0 * 1.7 - segment(12.0) - lostCone + flatArea;

  const auto notchAt = [&](double z) {
    return simpson(-1.0, 1.0, [&](double y) { return slab(y, z, std::sqrt(inner(z) * inner(z) - y * y), std::sqrt(outer(z) * outer(z) - y * y)); });
  };
  Ten notch = simpson(0.0, 0.3, notchAt);
  notch += simpson(0.3, notchTop, notchAt);
  const auto band = [&](double r, double z) {
    return simpson(-1.0, 1.0, [&](double y) { return std::sqrt(r * r - y * y) - std::sqrt(inner(z) * inner(z) - y * y); });
  };
  const auto side = [&](double z) { return std::sqrt(outer(z) * outer(z) - 1.0) - std::sqrt(inner(z) * inner(z) - 1.0); };
  const double notchSides = 2.0 * (simpson(0.0, 0.3, side) + simpson(0.3, notchTop, side));
  // The bore below the notch, along the arc from z = 0 to z = 0.4.
  const double lostBore = simpson(-half, std::asin((notchTop - 1.0) / bulge), [&](double t) {
    const double r = 5.0 + bulge * std::cos(t);
    return 2.0 * std::asin(1.0 / r) * r * bulge;
  });
  const double notchLost = band(11.7, 0.0) + lostBore + simpson(0.0, 0.3, [&](double z) { return 2.0 * std::asin(1.0 / outer(z)) * outer(z) * root2; }) +
                           2.0 * std::asin(1.0 / 12.0) * 12.0 * (notchTop - 0.3);
  const double notchArea = wholeArea - notchLost + notchSides + band(12.0, notchTop);

  // The flat: the face cut, the line it meets the cone in parted at the seam, two lines on the wall and one on the
  // top. The notch: two sides and a floor; each arc of the floor parted at its seam.
  for (const kernel::Solid* ring : {&turnedRing, &chamferedRing}) {
    for (const Case& c : {Case{"flat", {flat, -10.0, -1.0}, {10.0, 20.0, 5.0}, cutOff, flatCutArea, 6, 12, 9},
                          Case{"notch", {5.0, -1.0, -1.0}, {15.0, 2.0, 1.0 + notchTop}, notch, notchArea, 8, 21, 17}}) {
      INFO(c.name);
      Ten left = whole;
      left += scaled(c.removed, -1.0);
      const kernel::Solid cut = ring->subtracted(kernel::Solid::box(c.corner, c.size[0], c.size[1], c.size[2], "cut"));
      const kernel::ShapeStats stats = cut.stats();
      const kernel::MassProperties mass = cut.massProperties();
      const auto merged = cut.unified();
      CHECK(stats.valid);
      CHECK(stats.faces == c.faces);
      CHECK(stats.edges == c.edges);
      CHECK(merged.faces == c.faces);
      CHECK(merged.edges - merged.seams == c.mergedEdges);
      CHECK_THAT(stats.volume, WithinRel(left[0], 1e-8));
      CHECK_THAT(mass.volume, WithinRel(left[0], 1e-8));
      CHECK_THAT(stats.area, WithinRel(c.area, 1e-8));
      CHECK_THAT(mass.centroid[0], WithinAbs(left[1] / left[0], 1e-7));
      CHECK_THAT(mass.centroid[1], WithinAbs(0.0, 1e-7));
      CHECK_THAT(mass.centroid[2], WithinAbs(left[3] / left[0], 1e-7));
      for (std::size_t k = 0; k < 3; ++k) CHECK_THAT(mass.principalMoments[k], WithinRel(principal(left)[k], 1e-8));
    }
  }
}
