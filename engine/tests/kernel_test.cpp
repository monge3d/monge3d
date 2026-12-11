// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <filesystem>
#include <numbers>
#include <set>
#include <stdexcept>
#include <string>
#include <vector>

#include <catch2/catch_test_macros.hpp>
#include <catch2/matchers/catch_matchers_floating_point.hpp>

#include "kernel/solid.hpp"

using Catch::Matchers::WithinAbs;
using Catch::Matchers::WithinRel;

namespace {

using Vec3 = std::array<double, 3>;

std::uint32_t face(const kernel::Solid& solid, const std::string& name) {
  const auto id = solid.faceByName(name);
  REQUIRE(id.has_value());
  return id.value_or(0);
}

std::uint32_t edge(const kernel::Solid& solid, const std::string& name) {
  const auto id = solid.edgeByName(name);
  REQUIRE(id.has_value());
  return id.value_or(0);
}

kernel::Frame frameOf(const kernel::Solid& solid, const std::string& name) {
  const auto frame = solid.planarFaceFrame(face(solid, name));
  REQUIRE(frame.has_value());
  return frame.value_or(kernel::Frame{});
}

void checkVec(const Vec3& actual, const Vec3& expected) {
  for (std::size_t k = 0; k < 3; ++k) {
    CHECK_THAT(actual[k], WithinAbs(expected[k], 1e-9));
  }
}

kernel::ProfileCurve segment(std::uint32_t entity, std::array<double, 2> a, std::array<double, 2> b) {
  kernel::ProfileCurve curve;
  curve.entity = entity;
  curve.a = a;
  curve.b = b;
  return curve;
}

kernel::ProfileCurve circle(std::uint32_t entity, std::array<double, 2> centre, double radius) {
  kernel::ProfileCurve curve;
  curve.entity = entity;
  curve.kind = kernel::ProfileCurve::Kind::Circle;
  curve.centre = centre;
  curve.radius = radius;
  return curve;
}

// A rectangle from (x0, y0) to (x1, y1): entities first (bottom), first + 1
// (right), first + 2 (top), first + 3 (left).
std::vector<kernel::ProfileCurve> rectangle(std::uint32_t first, double x0, double y0, double x1, double y1) {
  return {segment(first, {x0, y0}, {x1, y0}), segment(first + 1, {x1, y0}, {x1, y1}),
          segment(first + 2, {x1, y1}, {x0, y1}), segment(first + 3, {x0, y1}, {x0, y0})};
}

kernel::Profile profile(std::vector<kernel::ProfileCurve> curves) { return {kernel::Frame{}, std::move(curves)}; }

bool positional(const std::vector<std::string>& names) {
  return std::any_of(names.begin(), names.end(), [](const std::string& name) { return name.find('#') != std::string::npos; });
}

}  // namespace

TEST_CASE("a box has the expected measures and topology") {
  const auto stats = kernel::Solid::box(10.0, 20.0, 30.0).stats();
  CHECK_THAT(stats.volume, WithinRel(6000.0, 1e-9));
  CHECK_THAT(stats.area, WithinRel(2200.0, 1e-9));
  CHECK(stats.faces == 6);
  CHECK(stats.edges == 12);
  CHECK(stats.vertices == 8);
  CHECK(stats.valid);
}

TEST_CASE("a box with a non-positive dimension is rejected") {
  CHECK_THROWS_AS(kernel::Solid::box(10.0, 0.0, 30.0), std::invalid_argument);
  CHECK_THROWS_AS(kernel::Solid::box(-1.0, 20.0, 30.0), std::invalid_argument);
}

TEST_CASE("a box tessellates into two triangles per face, with unit normals") {
  const auto mesh = kernel::Solid::box(10.0, 20.0, 30.0).tessellate(0.1);
  CHECK(mesh.indices.size() == 36);
  CHECK(mesh.positions.size() == 72);
  REQUIRE(mesh.normals.size() == mesh.positions.size());
  for (std::size_t i = 0; i < mesh.normals.size(); i += 3) {
    const double length = std::hypot(mesh.normals[i], mesh.normals[i + 1], mesh.normals[i + 2]);
    CHECK_THAT(length, WithinRel(1.0, 1e-6));
  }
}

TEST_CASE("every face and edge of a box is addressable in its mesh") {
  const auto mesh = kernel::Solid::box(10.0, 20.0, 30.0).tessellate(0.1);
  REQUIRE(mesh.faceRanges.size() == 18);
  REQUIRE(mesh.edgeRanges.size() == 36);
  std::size_t indices = 0;
  for (std::size_t i = 0; i < mesh.faceRanges.size(); i += 3) {
    CHECK(mesh.faceRanges[i] == i / 3 + 1);
    CHECK(mesh.faceRanges[i + 1] == indices);
    CHECK(mesh.faceRanges[i + 2] == 6);
    indices += mesh.faceRanges[i + 2];
  }
  CHECK(indices == mesh.indices.size());
  for (std::size_t i = 0; i < mesh.edgeRanges.size(); i += 3) {
    CHECK(mesh.edgeRanges[i + 2] == 2);
  }
  CHECK(mesh.edgePositions.size() == 72);
}

TEST_CASE("a triangle of a box faces outwards") {
  using Vec = std::array<double, 3>;
  const auto minus = [](const Vec& a, const Vec& b) { return Vec{a[0] - b[0], a[1] - b[1], a[2] - b[2]}; };
  const auto dot = [](const Vec& a, const Vec& b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; };
  const auto cross = [](const Vec& a, const Vec& b) {
    return Vec{a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]};
  };

  const auto mesh = kernel::Solid::box(10.0, 20.0, 30.0).tessellate(0.1);
  const auto at = [&](const std::vector<float>& values, std::size_t node) {
    return Vec{values[node * 3], values[node * 3 + 1], values[node * 3 + 2]};
  };
  const Vec centre{5.0, 10.0, 15.0};
  for (std::size_t t = 0; t < mesh.indices.size(); t += 3) {
    const Vec a = at(mesh.positions, mesh.indices[t]);
    const Vec facet = cross(minus(at(mesh.positions, mesh.indices[t + 1]), a),
                            minus(at(mesh.positions, mesh.indices[t + 2]), a));
    CHECK(dot(facet, minus(a, centre)) > 0.0);
    CHECK(dot(facet, at(mesh.normals, mesh.indices[t])) > 0.0);
  }
}

TEST_CASE("filleting one edge of a box removes the expected volume") {
  const auto box = kernel::Solid::box(10.0, 20.0, 30.0);
  const double radius = 2.0;
  const std::array<std::uint32_t, 1> edge{1};
  const auto stats = box.filletEdges(edge, radius).stats();
  CHECK(stats.valid);
  CHECK(stats.faces == 7);
  // The removed volume is that of a square prism minus a quarter cylinder along
  // the edge, whose length is one of the three box dimensions.
  const double perUnitLength = radius * radius * (1.0 - std::numbers::pi / 4.0);
  const double removed = (6000.0 - stats.volume) / perUnitLength;
  const bool matches = std::abs(removed - 10.0) < 1e-6 || std::abs(removed - 20.0) < 1e-6 ||
                       std::abs(removed - 30.0) < 1e-6;
  CHECK(matches);
}

TEST_CASE("an impossible fillet is refused without damage") {
  const auto box = kernel::Solid::box(10.0, 20.0, 30.0);
  const std::array<std::uint32_t, 1> edge{1};
  const std::array<std::uint32_t, 1> unknown{99};
  CHECK_THROWS_AS(box.filletEdges(edge, 500.0), std::runtime_error);
  CHECK_THROWS_AS(box.filletEdges(unknown, 1.0), std::invalid_argument);
  CHECK_THROWS_AS(box.filletEdges(edge, 0.0), std::invalid_argument);
  CHECK(box.stats().faces == 6);
}

TEST_CASE("a box exports to STEP text") {
  const auto step = kernel::Solid::box(10.0, 20.0, 30.0).toStep();
  CHECK(step.starts_with("ISO-10303-21;"));
  CHECK(step.find("END-ISO-10303-21;") != std::string::npos);
}

TEST_CASE("a box survives a STEP round trip") {
  const auto file = std::filesystem::temp_directory_path() / "kernel_test_box.step";
  kernel::Solid::box(10.0, 20.0, 30.0).writeStep(file);
  const auto stats = kernel::Solid::readStep(file).stats();
  std::filesystem::remove(file);
  CHECK_THAT(stats.volume, WithinRel(6000.0, 1e-6));
  CHECK(stats.faces == 6);
  CHECK(stats.valid);
}

TEST_CASE("reading a missing STEP file fails cleanly") {
  CHECK_THROWS_AS(kernel::Solid::readStep("/nonexistent/none.step"), std::runtime_error);
}

TEST_CASE("the frame of a planar face has y up, or matches the XY datum when the face is horizontal") {
  const auto box = kernel::Solid::box(10.0, 20.0, 30.0);
  struct Expected {
    const char* name;
    Vec3 origin;
    Vec3 x;
    Vec3 y;
    Vec3 normal;
  };
  const std::array<Expected, 6> expected{{
      {"box:0:zmax", {0, 0, 30}, {1, 0, 0}, {0, 1, 0}, {0, 0, 1}},    // top
      {"box:0:zmin", {0, 0, 0}, {1, 0, 0}, {0, -1, 0}, {0, 0, -1}},   // bottom
      {"box:0:ymin", {0, 0, 0}, {1, 0, 0}, {0, 0, 1}, {0, -1, 0}},    // front
      {"box:0:ymax", {0, 20, 0}, {-1, 0, 0}, {0, 0, 1}, {0, 1, 0}},   // back
      {"box:0:xmin", {0, 0, 0}, {0, -1, 0}, {0, 0, 1}, {-1, 0, 0}},   // left
      {"box:0:xmax", {10, 0, 0}, {0, 1, 0}, {0, 0, 1}, {1, 0, 0}},    // right
  }};
  for (const Expected& side : expected) {
    INFO(side.name);
    const auto frame = frameOf(box, side.name);
    checkVec(frame.origin, side.origin);
    checkVec(frame.x, side.x);
    checkVec(frame.y, side.y);
    checkVec(frame.normal, side.normal);
  }
}

TEST_CASE("the frame of an inclined face has y up the slope, whether the face looks up or down") {
  const auto box = kernel::Solid::box(10.0, 20.0, 30.0);
  const double h = std::numbers::sqrt2 / 2.0;
  const std::array<std::uint32_t, 2> edges{edge(box, "edge(box:0:xmax|box:0:zmax)"), edge(box, "edge(box:0:xmax|box:0:zmin)")};
  const auto chamfered = box.chamferEdges(edges, 2.0, 7);

  const auto up = frameOf(chamfered, "chamfer:7:edge(box:0:xmax|box:0:zmax)");
  checkVec(up.normal, {h, 0, h});
  checkVec(up.y, {-h, 0, h});
  checkVec(up.x, {0, 1, 0});

  const auto down = frameOf(chamfered, "chamfer:7:edge(box:0:xmax|box:0:zmin)");
  checkVec(down.normal, {h, 0, -h});
  checkVec(down.y, {h, 0, h});
  checkVec(down.x, {0, 1, 0});
}

TEST_CASE("the caps of an extrusion are named after their limits whatever the signs of the limits") {
  struct Limits {
    double start;
    double end;
  };
  for (const Limits limits : {Limits{0.0, 10.0}, Limits{0.0, -10.0}, Limits{5.0, -3.0}, Limits{-8.0, -2.0}, Limits{4.0, 1.0}}) {
    INFO(limits.start << " to " << limits.end);
    const auto solid = kernel::Solid::extrude(profile(rectangle(11, 0.0, 0.0, 4.0, 3.0)), limits.start, limits.end, 2);
    const auto stats = solid.stats();
    CHECK(stats.valid);
    CHECK(stats.faces == 6);
    CHECK_THAT(stats.volume, WithinRel(12.0 * std::abs(limits.end - limits.start), 1e-9));
    checkVec(solid.faceCentroid(face(solid, "extrude:2:start")), {2.0, 1.5, limits.start});
    checkVec(solid.faceCentroid(face(solid, "extrude:2:end")), {2.0, 1.5, limits.end});
    checkVec(frameOf(solid, "extrude:2:end").normal, {0, 0, limits.end > limits.start ? 1.0 : -1.0});
  }
  CHECK_THROWS_AS(kernel::Solid::extrude(profile(rectangle(11, 0.0, 0.0, 4.0, 3.0)), 2.0, 2.0, 2), std::invalid_argument);
}

TEST_CASE("loops that cross or overlap are refused, wherever their first point lies") {
  // A cross: two rectangles overlapping in their middle.
  auto cross = rectangle(11, 0.0, 10.0, 30.0, 20.0);
  const auto upright = rectangle(21, 10.0, 0.0, 20.0, 30.0);
  cross.insert(cross.end(), upright.begin(), upright.end());
  CHECK_THROWS_AS(kernel::Solid::extrude(profile(cross), 0.0, 10.0, 2), std::invalid_argument);

  // A circle astride a side of a rectangle, with the point its edge starts at
  // (on its right) inside the rectangle, then outside.
  for (const double centre : {0.0, 10.0}) {
    auto curves = rectangle(11, 0.0, 0.0, 10.0, 10.0);
    curves.push_back(circle(20, {centre, 5.0}, 3.0));
    CHECK_THROWS_AS(kernel::Solid::extrude(profile(curves), 0.0, 10.0, 2), std::invalid_argument);
  }

  // A circle touching a side from inside.
  auto touching = rectangle(11, 0.0, 0.0, 10.0, 10.0);
  touching.push_back(circle(20, {3.0, 5.0}, 3.0));
  CHECK_THROWS_AS(kernel::Solid::extrude(profile(touching), 0.0, 10.0, 2), std::invalid_argument);

  // A single loop crossing itself.
  const std::vector<kernel::ProfileCurve> bowTie{segment(11, {0, 0}, {10, 10}), segment(12, {10, 10}, {10, 0}),
                                                 segment(13, {10, 0}, {0, 10}), segment(14, {0, 10}, {0, 0})};
  CHECK_THROWS_AS(kernel::Solid::extrude(profile(bowTie), 0.0, 10.0, 2), std::invalid_argument);
}

TEST_CASE("curves that meet tangentially at their ends are one loop, not a crossing") {
  const auto arc = [](std::uint32_t entity, std::array<double, 2> a, std::array<double, 2> b, std::array<double, 2> centre) {
    kernel::ProfileCurve curve;
    curve.entity = entity;
    curve.kind = kernel::ProfileCurve::Kind::Arc;
    curve.a = a;
    curve.b = b;
    curve.centre = centre;
    return curve;
  };
  // A slot: two lines closed by two half circles.
  const std::vector<kernel::ProfileCurve> slot{segment(11, {0, 0}, {30, 0}), arc(12, {30, 0}, {30, 10}, {30, 5}),
                                               segment(13, {30, 10}, {0, 10}), arc(14, {0, 10}, {0, 0}, {0, 5})};
  auto stats = kernel::Solid::extrude(profile(slot), 0.0, 4.0, 2).stats();
  CHECK(stats.valid);
  CHECK(stats.faces == 6);
  CHECK_THAT(stats.volume, WithinRel((300.0 + std::numbers::pi * 25.0) * 4.0, 1e-9));

  // A 4000 x 3000 plate with corners rounded at radius 500, far from the origin.
  const double x = 90000.0;
  const std::vector<kernel::ProfileCurve> plate{
      segment(1, {x + 500, 0}, {x + 3500, 0}),       arc(2, {x + 3500, 0}, {x + 4000, 500}, {x + 3500, 500}),
      segment(3, {x + 4000, 500}, {x + 4000, 2500}), arc(4, {x + 4000, 2500}, {x + 3500, 3000}, {x + 3500, 2500}),
      segment(5, {x + 3500, 3000}, {x + 500, 3000}), arc(6, {x + 500, 3000}, {x, 2500}, {x + 500, 2500}),
      segment(7, {x, 2500}, {x, 500}),               arc(8, {x, 500}, {x + 500, 0}, {x + 500, 500})};
  stats = kernel::Solid::extrude(profile(plate), 0.0, 10.0, 2).stats();
  CHECK(stats.valid);
  CHECK(stats.faces == 10);
  CHECK_THAT(stats.volume, WithinRel((12.0e6 - (4.0 - std::numbers::pi) * 250000.0) * 10.0, 1e-9));
}

TEST_CASE("nested loops alternate between material and hole") {
  auto curves = rectangle(11, 0.0, 0.0, 30.0, 30.0);
  curves.push_back(circle(20, {15.0, 15.0}, 10.0));
  curves.push_back(circle(21, {15.0, 15.0}, 4.0));
  const auto stats = kernel::Solid::extrude(profile(curves), 0.0, 2.0, 2).stats();
  CHECK(stats.valid);
  CHECK_THAT(stats.volume, WithinRel((900.0 - std::numbers::pi * (100.0 - 16.0)) * 2.0, 1e-9));
}

TEST_CASE("the caps of the first region keep the plain name and those of the others are named after their loop") {
  auto curves = rectangle(11, 0.0, 0.0, 10.0, 10.0);
  const auto second = rectangle(21, 20.0, 0.0, 26.0, 10.0);
  curves.insert(curves.end(), second.begin(), second.end());
  const auto solid = kernel::Solid::extrude(profile(curves), 0.0, 5.0, 2);
  CHECK_THAT(solid.stats().volume, WithinRel(800.0, 1e-9));
  checkVec(solid.faceCentroid(face(solid, "extrude:2:end")), {5.0, 5.0, 5.0});
  checkVec(solid.faceCentroid(face(solid, "extrude:2:start")), {5.0, 5.0, 0.0});
  checkVec(solid.faceCentroid(face(solid, "extrude:2:end:loop:21")), {23.0, 5.0, 5.0});
  checkVec(solid.faceCentroid(face(solid, "extrude:2:start:loop:21")), {23.0, 5.0, 0.0});
  CHECK(!positional(solid.faceNames()));
}

TEST_CASE("an edge alone between two faces is named by them, and its ends may be spelt out") {
  const auto box = kernel::Solid::box(10.0, 20.0, 30.0);
  const auto names = box.edgeNames();
  CHECK(names.size() == 12);
  CHECK(!positional(names));
  CHECK(std::set<std::string>(names.begin(), names.end()).size() == 12);
  const auto plain = box.edgeByName("edge(box:0:xmax|box:0:zmax)");
  REQUIRE(plain.has_value());
  CHECK_THAT(box.edgeLength(plain.value_or(0)), WithinRel(20.0, 1e-9));
  CHECK(box.edgeByName("edge(box:0:xmax|box:0:zmax)[box:0:ymax][box:0:ymin]") == plain);
  CHECK(!box.edgeByName("edge(box:0:xmax|box:0:zmax)[box:0:ymax][box:0:xmin]").has_value());
}

TEST_CASE("the corner face of a chamfer on three edges is named after its vertex") {
  const auto box = kernel::Solid::box(10.0, 20.0, 30.0);
  const std::array<std::uint32_t, 3> edges{edge(box, "edge(box:0:xmax|box:0:ymax)"), edge(box, "edge(box:0:xmax|box:0:zmax)"),
                                           edge(box, "edge(box:0:ymax|box:0:zmax)")};
  const auto chamfered = box.chamferEdges(edges, 2.0, 9);
  const auto stats = chamfered.stats();
  CHECK(stats.valid);
  CHECK(stats.faces == 10);
  for (const auto& name : chamfered.faceNames()) {
    INFO(name);
    CHECK(name.find("untracked") == std::string::npos);
  }
  const auto corner = chamfered.faceCentroid(face(chamfered, "chamfer:9:vertex(box:0:xmax|box:0:ymax|box:0:zmax)"));
  CHECK(std::hypot(corner[0] - 10.0, corner[1] - 20.0, corner[2] - 30.0) < 4.0);
  // Each chamfer removes a triangular prism along its edge; the corner is
  // counted once whatever the shape of its patch, within the cube of side 2.
  const double prisms = 2.0 * (10.0 + 20.0 + 30.0);
  CHECK(stats.volume < 6000.0 - prisms + 3.0 * 4.0);
  CHECK(stats.volume > 6000.0 - prisms);
}

TEST_CASE("a subtraction or a union that changes nothing is refused") {
  const auto box = kernel::Solid::box(10.0, 20.0, 30.0);
  const auto outside = kernel::Solid::cylinder({50.0, 50.0, 0.0}, {0.0, 0.0, 1.0}, 2.0, 10.0, "t");
  const auto inside = kernel::Solid::cylinder({5.0, 10.0, 5.0}, {0.0, 0.0, 1.0}, 2.0, 10.0, "t");
  const auto resting = kernel::Solid::cylinder({5.0, 10.0, 30.0}, {0.0, 0.0, 1.0}, 2.0, 10.0, "t");
  CHECK_THROWS_AS(box.subtracted(outside), std::runtime_error);
  CHECK_THROWS_AS(box.subtracted(resting), std::runtime_error);
  CHECK_THROWS_AS(box.united(outside), std::runtime_error);
  CHECK_THROWS_AS(box.united(inside), std::runtime_error);
  CHECK_THAT(box.commonVolume(inside), WithinRel(std::numbers::pi * 40.0, 1e-9));
  CHECK_THAT(box.commonVolume(outside), WithinAbs(0.0, 1e-9));

  const auto boss = box.united(resting).stats();
  CHECK(boss.valid);
  CHECK_THAT(boss.volume, WithinRel(6000.0 + std::numbers::pi * 40.0, 1e-9));
  CHECK_THAT(box.subtracted(inside).stats().volume, WithinRel(6000.0 - std::numbers::pi * 40.0, 1e-9));
}

TEST_CASE("a union merges faces whose planes part by less than two points are told apart, and no others") {
  const auto box = kernel::Solid::box({0.0, 0.0, 0.0}, 10.0, 10.0, 10.0, "a");
  const auto low = kernel::Solid::box({10.0, 0.0, 0.0}, 10.0, 10.0, 5.0, "b");
  const kernel::Axis upright{{10.0, 0.0, 0.0}, {0.0, 0.0, 1.0}};
  // Turned by what twelve written digits leave of a direction, then by a hundred times that: over
  // the 24.5 of the body the side faces part by 5e-10 and 5e-8, under the 1e-7 of a point.
  for (const double turn : {0.0, 2e-11, 2e-9}) {
    const auto joined = box.united(turn == 0.0 ? low.copy() : low.rotated(upright, turn * 180.0 / std::numbers::pi, "")).stats();
    CAPTURE(turn);
    CHECK(joined.valid);
    CHECK(joined.faces == 8);
    CHECK(joined.edges == 18);
    CHECK_THAT(joined.volume, WithinRel(1500.0, 1e-9));
    CHECK_THAT(joined.area, WithinRel(900.0, 1e-9));
  }
  // 2.5e-7 apart at the far end: two faces on each side, as they are.
  const auto apart = box.united(low.rotated(upright, 1e-8 * 180.0 / std::numbers::pi, "")).stats();
  CHECK(apart.valid);
  CHECK(apart.faces == 10);
  CHECK(apart.edges == 22);
}

namespace {

std::size_t seamCount(const kernel::Solid& solid) {
  std::set<std::uint32_t> seams;
  for (std::uint32_t id = 1; id <= solid.faceNames().size(); ++id) {
    for (const std::uint32_t seam : solid.seamsOf(id)) {
      seams.insert(seam);
    }
  }
  return seams.size();
}

// A hexagonal prism 10 across flats and 5 high, a corner at `turn` degrees from x, its top
// corners cut by a revolved 30 degree chamfer whose seam lies along x.
kernel::Solid chamferedNut(double turn) {
  const double corner = 5.0 / std::cos(std::numbers::pi / 6.0);
  std::vector<std::array<double, 2>> at;
  for (int k = 0; k < 6; ++k) {
    const double a = (turn + 60.0 * k) * std::numbers::pi / 180.0;
    at.push_back({corner * std::cos(a), corner * std::sin(a)});
  }
  std::vector<kernel::ProfileCurve> sides;
  for (std::uint32_t k = 0; k < 6; ++k) {
    sides.push_back(segment(k + 1, at[k], at[(k + 1) % 6]));
  }
  const auto prism = kernel::Solid::extrude(profile(sides), 0.0, 5.0, "nut", {0.0, 0.0, 1.0});
  const double top = 5.2;
  const double slope = std::numbers::sqrt3;
  const kernel::Frame xz{{0.0, 0.0, 0.0}, {1.0, 0.0, 0.0}, {0.0, 0.0, 1.0}, {0.0, -1.0, 0.0}};
  const kernel::Profile wedge{xz, {segment(1, {top - slope, 6.0}, {10.0, 6.0}), segment(2, {10.0, 6.0}, {10.0, 5.0 - (10.0 - top) / slope}),
                                   segment(3, {10.0, 5.0 - (10.0 - top) / slope}, {top - slope, 6.0})}};
  const auto chamfer = kernel::Solid::revolve(wedge, {{0.0, 0.0, 0.0}, {0.0, 0.0, 1.0}}, 0.0, 360.0, "chamfer");
  return prism.subtracted(chamfer, true);
}

}  // namespace

TEST_CASE("a subtraction leaves no face in pieces where the seam of its tool ran") {
  const auto onCorner = chamferedNut(0.0);
  const auto offCorner = chamferedNut(30.0);
  for (const kernel::Solid* nut : {&onCorner, &offCorner}) {
    const auto stats = nut->stats();
    CHECK(stats.valid);
    // Top, bottom, six sides and a patch of cone at each corner; six bottom edges, six
    // corner edges, and on top six lines, six arcs and twelve curves down the sides.
    CHECK(stats.faces == 14);
    CHECK(stats.edges - seamCount(*nut) == 36);
    CHECK(!positional(nut->faceNames()));
  }
  CHECK_THAT(onCorner.stats().volume, WithinRel(offCorner.stats().volume, 1e-9));
  CHECK_THAT(onCorner.stats().area, WithinRel(offCorner.stats().area, 1e-9));
  CHECK(onCorner.stats().volume < 150.0 * std::numbers::sqrt3 * 5.0 / 3.0);
}

TEST_CASE("a pocket cut in line with an earlier one makes one pocket, named after the earlier") {
  const auto block = kernel::Solid::box({0.0, 0.0, 0.0}, 40.0, 25.0, 20.0, "b");
  const auto first = kernel::Solid::box({5.0, 5.0, 10.0}, 10.0, 15.0, 15.0, "p");
  const auto second = kernel::Solid::box({15.0, 5.0, 10.0}, 10.0, 15.0, 15.0, "q");
  const auto whole = block.subtracted(kernel::Solid::box({5.0, 5.0, 10.0}, 20.0, 15.0, 15.0, "r")).stats();
  const auto twice = block.subtracted(first, true).subtracted(second, true);
  const std::vector<const kernel::Solid*> both{&first, &second};
  const auto atOnce = block.combinedAtOnce(both, false, true);
  REQUIRE(atOnce.has_value());
  std::vector<const kernel::Solid*> pocketedBoth{&twice};
  if (atOnce) {
    pocketedBoth.push_back(&*atOnce);
  }
  for (const kernel::Solid* pocketed : pocketedBoth) {
    const auto stats = pocketed->stats();
    CHECK(stats.valid);
    CHECK(stats.faces == whole.faces);
    CHECK(stats.faces == 11);
    CHECK(stats.edges == 24);
    CHECK_THAT(stats.volume, WithinRel(40.0 * 25.0 * 20.0 - 20.0 * 15.0 * 10.0, 1e-9));
    CHECK_THAT(stats.area, WithinRel(whole.area, 1e-9));
    CHECK(pocketed->faceByName("p:zmin").has_value());
    CHECK(!pocketed->faceByName("q:zmin").has_value());
    CHECK(!positional(pocketed->faceNames()));
  }
}

TEST_CASE("an intersection leaves a wall crossing the seam of its tool in one face") {
  const auto block = kernel::Solid::box({0.0, 0.0, 0.0}, 40.0, 25.0, 20.0, "b");
  const double r = 15.0;
  const auto common = block.intersected(kernel::Solid::cylinder({20.0, 12.5, -1.0}, {0.0, 0.0, 1.0}, r, 22.0, "c"), true);
  const auto stats = common.stats();
  CHECK(stats.valid);
  CHECK(stats.faces == 6);
  CHECK(stats.edges - seamCount(common) == 12);
  const double h = 12.5;
  const double section = 2.0 * (h * std::sqrt(r * r - h * h) + r * r * std::asin(h / r));
  CHECK_THAT(stats.volume, WithinRel(section * 20.0, 1e-9));
  // The two walls are pieces of the one wall of the cylinder, told apart by place.
  for (const char* side : {"b:zmin", "b:zmax", "b:ymin", "b:ymax"}) {
    CHECK(common.faceByName(side).has_value());
  }
}

TEST_CASE("the extent of a solid along a direction is measured from the given origin") {
  const auto box = kernel::Solid::box(10.0, 20.0, 30.0);
  const auto up = box.extentAlong({0.0, 0.0, 100.0}, {0.0, 0.0, 1.0});
  CHECK_THAT(up[0], WithinAbs(-100.0, 1e-6));
  CHECK_THAT(up[1], WithinAbs(-70.0, 1e-6));
  const auto back = box.extentAlong({0.0, 0.0, 0.0}, {0.0, -1.0, 0.0});
  CHECK_THAT(back[0], WithinAbs(-20.0, 1e-6));
  CHECK_THAT(back[1], WithinAbs(0.0, 1e-6));
}

TEST_CASE("the seam of a periodic face is not in the edge mesh, the other edges are") {
  const auto drawn = [](const kernel::Solid& solid) {
    const auto mesh = solid.tessellate(0.1);
    std::set<std::uint32_t> ids;
    for (std::size_t i = 0; i < mesh.edgeRanges.size(); i += 3) {
      CHECK(mesh.edgeRanges[i + 2] >= 2);
      CHECK(ids.insert(mesh.edgeRanges[i]).second);
    }
    return ids.size();
  };
  const kernel::Axis yAxis{{0.0, 0.0, 0.0}, {0.0, 1.0, 0.0}};

  const auto cylinder = kernel::Solid::cylinder({0.0, 0.0, 0.0}, {0.0, 0.0, 1.0}, 5.0, 10.0, "c");
  CHECK(cylinder.stats().edges == 3);
  CHECK(drawn(cylinder) == 2);

  const auto sphere = kernel::Solid::sphere({0.0, 0.0, 0.0}, 5.0, "s");
  CHECK(sphere.stats().edges == 3);
  CHECK(drawn(sphere) == 0);

  const auto torus = kernel::Solid::revolve(
      profile({{1, kernel::ProfileCurve::Kind::Circle, {}, {}, {10.0, 0.0}, 3.0}}), yAxis, 0.0, 360.0, "t");
  CHECK(torus.stats().edges == 2);
  CHECK(drawn(torus) == 0);

  // A square ring turned about an axis it does not touch: four circles, two seams (the flat faces have none).
  const auto ring = kernel::Solid::revolve(profile(rectangle(11, 5.0, 0.0, 4.0, 3.0)), yAxis, 0.0, 360.0, "r");
  CHECK(ring.stats().edges == 6);
  CHECK(drawn(ring) == 4);

  // A partial turn has no seam: every edge is drawn.
  const auto part = kernel::Solid::revolve(profile(rectangle(11, 5.0, 0.0, 4.0, 3.0)), yAxis, 0.0, 90.0, "p");
  CHECK(drawn(part) == part.stats().edges);
}

TEST_CASE("a full turn makes one face of two lines that carry on one another") {
  const kernel::Axis yAxis{{0.0, 0.0, 0.0}, {0.0, 1.0, 0.0}};
  // The square ring from radius 5 to 9, 3 high, its bottom and its outer side each drawn in two.
  const auto drawn = profile({segment(1, {5.0, 0.0}, {7.0, 0.0}), segment(2, {7.0, 0.0}, {9.0, 0.0}), segment(3, {9.0, 0.0}, {9.0, 1.0}),
                              segment(4, {9.0, 1.0}, {9.0, 3.0}), segment(5, {9.0, 3.0}, {5.0, 3.0}), segment(6, {5.0, 3.0}, {5.0, 0.0})});

  const auto ring = kernel::Solid::revolve(drawn, yAxis, 0.0, 360.0, "r");
  const auto stats = ring.stats();
  CHECK(stats.valid);
  CHECK_THAT(stats.volume, WithinRel(168.0 * std::numbers::pi, 1e-9));
  CHECK_THAT(stats.area, WithinRel(196.0 * std::numbers::pi, 1e-9));
  CHECK(stats.faces == 4);
  CHECK(stats.edges == 6);
  const auto names = ring.faceNames();
  for (const char* kept : {"r:side:1", "r:side:3", "r:side:5", "r:side:6"}) {
    CHECK(std::count(names.begin(), names.end(), kept) == 1);
  }

  // A partial turn keeps a face for each line, between its two caps.
  const auto part = kernel::Solid::revolve(drawn, yAxis, 0.0, 90.0, "p");
  CHECK(part.stats().valid);
  CHECK_THAT(part.stats().volume, WithinRel(42.0 * std::numbers::pi, 1e-9));
  CHECK(part.stats().faces == 8);
  CHECK(part.stats().edges == 18);
}
