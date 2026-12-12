// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <catch2/catch_test_macros.hpp>
#include <catch2/matchers/catch_matchers_floating_point.hpp>

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <numbers>
#include <stdexcept>
#include <string>
#include <vector>

#include "kernel/solid.hpp"

// Edge Blend and Chamfer wider than a face beside the edge, or whose sections overlap: built by their
// sections when the library refuses them. Sections are read in the plane x = 0, (y, z).

using Catch::Matchers::WithinAbs;
using Catch::Matchers::WithinRel;
using std::numbers::pi;

namespace {

std::uint32_t edgeThrough(const kernel::Solid& solid, const std::array<double, 3>& middle) {
  for (std::uint32_t id = 1; id <= static_cast<std::uint32_t>(solid.stats().edges); ++id) {
    const auto at = solid.edgePointAt(id, solid.edgeLength(id) / 2.0).point;
    if (std::hypot(at[0] - middle[0], at[1] - middle[1], at[2] - middle[2]) < 1e-6) {
      return id;
    }
  }
  FAIL("no edge through the point");
  return 0;
}

std::vector<std::uint32_t> facesOfKind(const kernel::Solid& solid, kernel::FaceGeometry::Kind kind) {
  std::vector<std::uint32_t> found;
  for (std::uint32_t id = 1; id <= static_cast<std::uint32_t>(solid.stats().faces); ++id) {
    if (solid.faceGeometry(id).kind == kind) {
      found.push_back(id);
    }
  }
  return found;
}

// The blend face is a cylinder of the radius asked along x, its axis at (y, z), and its points lie at
// that radius from the axis: the ball of the radius rolls along it.
void checkBlend(const kernel::Solid& solid, std::uint32_t face, double radius, double y, double z) {
  const kernel::FaceGeometry geometry = solid.faceGeometry(face);
  REQUIRE(geometry.kind == kernel::FaceGeometry::Kind::Cylinder);
  CHECK_THAT(geometry.radius, WithinAbs(radius, 1e-7));
  CHECK_THAT(std::abs(geometry.direction[0]), WithinAbs(1.0, 1e-9));
  CHECK_THAT(std::hypot(geometry.point[1] - y, geometry.point[2] - z), WithinAbs(0.0, 1e-7));
  for (const double u : {0.1, 0.5, 0.9}) {
    for (const double v : {0.1, 0.5, 0.9}) {
      const auto at = solid.facePointAt(face, u, v).point;
      CHECK_THAT(std::hypot(at[1] - y, at[2] - z), WithinAbs(radius, 1e-7));
    }
  }
  CHECK(solid.faceNames()[face - 1].rfind("fillet:7:", 0) == 0);
}

void checkNamed(const kernel::Solid& solid) {
  for (const std::string& name : solid.faceNames()) {
    CHECK(name.find("untracked") == std::string::npos);
  }
}

// A step 40 long: the upper block 30 deep and 20 high, the lower one 20 deep and 18 high; the riser
// between them is 2 high.
kernel::Solid step() {
  return kernel::Solid::box({0.0, 0.0, 0.0}, 40.0, 30.0, 20.0, "a").united(kernel::Solid::box({0.0, 30.0, 0.0}, 40.0, 20.0, 18.0, "b"));
}

// The section between the face kept, the narrow face and the arc of radius 5 through its far edge:
// with the contact 4 from the edge and the far edge 2 away, the triangle of legs 4 and 2 less the
// segment of the arc, whose half angle has a cosine of 0.6.
const double riserAngle = std::acos(0.6);
const double riserSection = 4.0 - 12.5 * (riserAngle - 0.8);

}  // namespace

TEST_CASE("a blend wider than the riser of a step rolls on the far edge of the riser", "[blend-overflow]") {
  const kernel::Solid body = step();
  REQUIRE(body.stats().faces == 8);
  REQUIRE(body.stats().edges == 18);
  const std::array<std::uint32_t, 1> edge{edgeThrough(body, {20.0, 30.0, 20.0})};
  const kernel::Solid blended = body.filletEdges(edge, 5.0, 7);
  const kernel::ShapeStats after = blended.stats();
  CHECK(after.valid);
  CHECK(after.faces == 8);
  CHECK(after.edges == 18);
  CHECK_THAT(after.volume, WithinRel(40.0 * 30.0 * 20.0 + 40.0 * 20.0 * 18.0 - 40.0 * riserSection, 1e-9));
  CHECK_THAT(after.area, WithinRel(7520.0 - 40.0 * 4.0 - 40.0 * 2.0 + 40.0 * 5.0 * riserAngle - 2.0 * riserSection, 1e-9));
  const auto cylinders = facesOfKind(blended, kernel::FaceGeometry::Kind::Cylinder);
  REQUIRE(cylinders.size() == 1);
  // Tangent to the top, 5 below it, and through the bottom of the riser at (30, 18).
  checkBlend(blended, cylinders[0], 5.0, 26.0, 15.0);
  checkNamed(blended);
}

TEST_CASE("a concave blend wider than the riser of a step rolls on its top edge", "[blend-overflow]") {
  const kernel::Solid body = step();
  const std::array<std::uint32_t, 1> edge{edgeThrough(body, {20.0, 30.0, 18.0})};
  const kernel::Solid blended = body.filletEdges(edge, 5.0, 7);
  const kernel::ShapeStats after = blended.stats();
  CHECK(after.valid);
  CHECK(after.faces == 8);
  CHECK(after.edges == 18);
  CHECK_THAT(after.volume, WithinRel(40.0 * 30.0 * 20.0 + 40.0 * 20.0 * 18.0 + 40.0 * riserSection, 1e-9));
  CHECK_THAT(after.area, WithinRel(7520.0 - 40.0 * 4.0 - 40.0 * 2.0 + 40.0 * 5.0 * riserAngle + 2.0 * riserSection, 1e-9));
  const auto cylinders = facesOfKind(blended, kernel::FaceGeometry::Kind::Cylinder);
  REQUIRE(cylinders.size() == 1);
  // Tangent to the lower face, 5 above it, and through the top of the riser at (30, 20).
  checkBlend(blended, cylinders[0], 5.0, 34.0, 23.0);
  checkNamed(blended);
}

TEST_CASE("a blend wider than a small chamfer beside it rolls on the chamfer's far edge", "[blend-overflow]") {
  const kernel::Solid box = kernel::Solid::box({0.0, 0.0, 0.0}, 40.0, 30.0, 20.0, "a");
  const std::array<std::uint32_t, 1> top{edgeThrough(box, {20.0, 30.0, 20.0})};
  const kernel::Solid chamfered = box.chamferEdges(top, 1.0, 3);
  REQUIRE(chamfered.stats().faces == 7);
  const std::array<std::uint32_t, 1> edge{edgeThrough(chamfered, {20.0, 29.0, 20.0})};
  const kernel::Solid blended = chamfered.filletEdges(edge, 5.0, 7);
  const kernel::ShapeStats after = blended.stats();
  // The contact 2 from the edge, the far edge of the chamfer at (30, 19): a triangle of area 1 less
  // the segment of an arc whose half angle has a cosine of 0.8.
  const double angle = std::acos(0.8);
  const double section = 1.0 - 12.5 * (angle - 0.6);
  CHECK(after.valid);
  CHECK(after.faces == 7);
  CHECK(after.edges == 15);
  CHECK_THAT(after.volume, WithinRel(24000.0 - 40.0 * 0.5 - 40.0 * section, 1e-9));
  CHECK_THAT(after.area, WithinRel(5200.0 - 80.0 + 40.0 * std::sqrt(2.0) - 1.0 - 40.0 * 2.0 - 40.0 * std::sqrt(2.0) + 40.0 * 5.0 * angle - 2.0 * section, 1e-9));
  const auto cylinders = facesOfKind(blended, kernel::FaceGeometry::Kind::Cylinder);
  REQUIRE(cylinders.size() == 1);
  checkBlend(blended, cylinders[0], 5.0, 27.0, 15.0);
  checkNamed(blended);
}

TEST_CASE("the blends of the floor of a slot narrower than twice their radius trim each other", "[blend-overflow]") {
  const kernel::Solid body = kernel::Solid::box({0.0, 0.0, 0.0}, 40.0, 30.0, 20.0, "a").subtracted(kernel::Solid::box({0.0, 12.0, 10.0}, 40.0, 6.0, 10.0, "s"));
  REQUIRE(body.stats().faces == 10);
  const std::array<std::uint32_t, 2> edges{edgeThrough(body, {20.0, 12.0, 10.0}), edgeThrough(body, {20.0, 18.0, 10.0})};
  const kernel::Solid blended = body.filletEdges(edges, 4.0, 7);
  const kernel::ShapeStats after = blended.stats();
  // Each section is 16 (1 - pi / 4); they overlap in y from 14 to 16 under both arcs, which meet at y = 15.
  const double each = 16.0 * (1.0 - pi / 4.0);
  const double under = 0.5 * std::sqrt(15.0) + 8.0 * std::asin(0.25);
  const double overlap = 2.0 * (4.0 - under);
  const double sweep = std::acos(0.25);
  CHECK(after.valid);
  CHECK(after.faces == 11);
  CHECK(after.edges == 27);
  CHECK_THAT(after.volume, WithinRel(24000.0 - 40.0 * 6.0 * 10.0 + 40.0 * (2.0 * each - overlap), 1e-9));
  CHECK_THAT(after.area, WithinRel(5880.0 - 2.0 * 40.0 * 4.0 - 240.0 + 2.0 * 40.0 * 4.0 * sweep + 2.0 * (2.0 * each - overlap), 1e-9));
  const auto cylinders = facesOfKind(blended, kernel::FaceGeometry::Kind::Cylinder);
  REQUIRE(cylinders.size() == 2);
  // The blend of the wall at y = 12 has its axis at y = 16, past the middle of the slot.
  for (const std::uint32_t cylinder : cylinders) {
    checkBlend(blended, cylinder, 4.0, blended.faceGeometry(cylinder).point[1] > 15.0 ? 16.0 : 14.0, 14.0);
  }
  CHECK(blended.faceNames()[cylinders[0] - 1] != blended.faceNames()[cylinders[1] - 1]);
  checkNamed(blended);
}

TEST_CASE("the chamfers of the top of a rib narrower than twice their distance meet at a ridge", "[blend-overflow]") {
  const kernel::Solid body = kernel::Solid::box({0.0, 0.0, 0.0}, 40.0, 30.0, 10.0, "a").united(kernel::Solid::box({0.0, 12.0, 10.0}, 40.0, 6.0, 10.0, "r"));
  REQUIRE(body.stats().faces == 10);
  const std::array<std::uint32_t, 2> edges{edgeThrough(body, {20.0, 12.0, 20.0}), edgeThrough(body, {20.0, 18.0, 20.0})};
  const kernel::Solid chamfered = body.chamferEdges(edges, 4.0, 7);
  const kernel::ShapeStats after = chamfered.stats();
  // Two triangles of legs 4 overlapping in one of base 2 and height 1.
  CHECK(after.valid);
  CHECK(after.faces == 11);
  CHECK(after.edges == 27);
  CHECK_THAT(after.volume, WithinRel(14400.0 - 40.0 * 15.0, 1e-9));
  CHECK_THAT(after.area, WithinRel(4720.0 - 320.0 - 240.0 + 240.0 * std::sqrt(2.0) - 30.0, 1e-9));
  checkNamed(chamfered);
}

TEST_CASE("a chamfer whose strip a hole cuts into is trimmed by the hole's wall", "[blend-overflow]") {
  // A plate 28 by 19 by 2 with a hole of radius 1.65 at y = 17: the chamfer of 1 on the top edge at
  // y = 19 reaches y = 18 on the top face, into the hole.
  const double r = 1.65;
  const kernel::Solid body = kernel::Solid::box({0.0, 0.0, 0.0}, 28.0, 19.0, 2.0, "a")
                                 .subtracted(kernel::Solid::cylinder({14.0, 17.0, -1.0}, {0.0, 0.0, 1.0}, r, 4.0, "h"));
  REQUIRE(body.stats().faces == 7);
  const std::array<std::uint32_t, 1> edge{edgeThrough(body, {14.0, 19.0, 2.0})};
  const kernel::Solid chamfered = body.chamferEdges(edge, 1.0, 7);
  const kernel::ShapeStats after = chamfered.stats();
  // In the section at x, the triangle y > 18, z > 20 - y; over the hole its height is y - 18.
  const double root = std::sqrt(r * r - 1.0);
  const double overHole = 2.0 / 3.0 * std::pow(r * r - 1.0, 1.5) - (r * r * (pi / 2.0 - std::asin(1.0 / r)) - root);
  const double segment = r * r * std::acos(1.0 / r) - root;
  const double wallCut = 2.0 * r * root - r * (pi - 2.0 * std::asin(1.0 / r));
  const double before = 2.0 * 28.0 * 19.0 + 2.0 * 19.0 * 2.0 + 2.0 * 28.0 * 2.0 - 2.0 * pi * r * r + 2.0 * pi * r * 2.0;
  CHECK(after.valid);
  CHECK(after.faces == 8);
  CHECK(after.edges == 21);
  CHECK_THAT(after.volume, WithinRel(28.0 * 19.0 * 2.0 - pi * r * r * 2.0 - (14.0 - overHole), 1e-9));
  CHECK_THAT(after.area, WithinRel(before - (28.0 - segment) - 28.0 - 1.0 - wallCut + std::sqrt(2.0) * (28.0 - segment), 1e-9));
  checkNamed(chamfered);
}

TEST_CASE("a chamfer as wide as the ring beside a bore swallows it", "[blend-overflow]") {
  const kernel::Solid body = kernel::Solid::cylinder({0.0, 0.0, 0.0}, {0.0, 0.0, 1.0}, 12.0, 10.0, "a")
                                 .subtracted(kernel::Solid::cylinder({0.0, 0.0, -1.0}, {0.0, 0.0, 1.0}, 8.0, 12.0, "b"));
  REQUIRE(body.stats().faces == 4);
  const std::array<std::uint32_t, 1> edge{edgeThrough(body, {-8.0, 0.0, 10.0})};
  const kernel::Solid chamfered = body.chamferEdges(edge, 4.0, 7);
  const kernel::ShapeStats after = chamfered.stats();
  CHECK(after.valid);
  CHECK(after.faces == 4);
  CHECK(after.edges == 7);
  CHECK_THAT(after.volume, WithinRel(800.0 * pi - 448.0 * pi / 3.0, 1e-9));
  // The outer wall, the bore 6 high, the bottom ring and the cone.
  CHECK_THAT(after.area, WithinRel((240.0 + 96.0 + 80.0 + 80.0 * std::sqrt(2.0)) * pi, 1e-9));
  CHECK(facesOfKind(chamfered, kernel::FaceGeometry::Kind::Cone).size() == 1);
  checkNamed(chamfered);
}

TEST_CASE("a chamfer on a circle is trimmed by the walls of the holes that open in its strip", "[blend-overflow]") {
  const auto drilled = [](const kernel::Solid& solid) {
    const auto hole = [](double x, double y, const char* name) {
      return kernel::Solid::cylinder({x, y, -1.0}, {0.0, 0.0, 1.0}, 1.25, 10.0, name);
    };
    return solid.subtracted(hole(8.0, 8.0, "h"))
        .subtracted(hole(-8.0, 8.0, "i"))
        .subtracted(hole(-8.0, -8.0, "j"))
        .subtracted(hole(8.0, -8.0, "k"));
  };
  const kernel::Solid disc = kernel::Solid::cylinder({0.0, 0.0, 0.0}, {0.0, 0.0, 1.0}, 13.75, 7.5, "a");
  const std::array<std::uint32_t, 1> plain{edgeThrough(disc, {-13.75, 0.0, 7.5})};
  // The same body made the other way round: the disc chamfered whole, then drilled.
  const kernel::ShapeStats expected = drilled(disc.chamferEdges(plain, 2.0, 7)).stats();
  const kernel::Solid body = drilled(disc);
  REQUIRE(body.stats().faces == 7);
  const std::array<std::uint32_t, 1> edge{edgeThrough(body, {-13.75, 0.0, 7.5})};
  const kernel::Solid chamfered = body.chamferEdges(edge, 2.0, 7);
  const kernel::ShapeStats after = chamfered.stats();
  const double triangle = 2.0 * pi * (13.75 - 2.0 / 3.0) * 2.0;
  CHECK(after.valid);
  CHECK(after.faces == 8);
  CHECK(after.edges == expected.edges);
  // Less than the whole ring comes off: the holes had already taken part of it.
  CHECK(body.stats().volume - after.volume < triangle - 0.1);
  CHECK_THAT(after.volume, WithinRel(expected.volume, 1e-7));
  CHECK_THAT(after.area, WithinRel(expected.area, 1e-7));
  checkNamed(chamfered);
}

TEST_CASE("an asymmetric chamfer beside a hole is built on either side", "[blend-overflow]") {
  const double r = 2.25;
  const kernel::Solid body = kernel::Solid::box({0.0, 0.0, 0.0}, 20.0, 12.0, 10.0, "a")
                                 .subtracted(kernel::Solid::cylinder({10.0, 4.0, -1.0}, {0.0, 0.0, 1.0}, r, 12.0, "h"));
  REQUIRE(body.stats().faces == 7);
  const std::array<std::uint32_t, 1> edge{edgeThrough(body, {10.0, 0.0, 10.0})};
  const auto sided = [&](bool reverse) {
    kernel::ChamferSection section;
    section.kind = kernel::ChamferSection::Kind::Asymmetric;
    section.distance = 1.0;
    section.distance2 = 3.0;
    section.reverse = reverse;
    return body.chamferEdges(edge, section, "chamfer:7");
  };
  kernel::Solid onHole = sided(false);
  kernel::Solid intoHole = sided(true);
  // With 1 on the hole face the chamfer stops short of the hole and removes the whole prism.
  const double prism = 0.5 * 1.0 * 3.0 * 20.0;
  if (body.stats().volume - onHole.stats().volume < prism - 1e-3) {
    std::swap(onHole, intoHole);
  }
  const double before = 1120.0 - 2.0 * pi * r * r + 2.0 * pi * r * 10.0;
  const kernel::ShapeStats clear = onHole.stats();
  CHECK(clear.valid);
  CHECK(clear.faces == 8);
  CHECK(clear.edges == 18);
  CHECK_THAT(clear.volume, WithinRel(body.stats().volume - prism, 1e-9));
  CHECK_THAT(clear.area, WithinRel(before - 20.0 - 60.0 - 3.0 + 20.0 * std::sqrt(10.0), 1e-9));
  checkNamed(onHole);
  // With 3 on the hole face it reaches 3 - (4 - r) into the hole: at a distance d from the edge the
  // chamfer is (3 - d) / 3 deep.
  const double root = std::sqrt(r * r - 1.0);
  const double segment = r * r * std::acos(1.0 / r) - root;
  const double overHole = 2.0 / 3.0 * (std::pow(root, 3.0) / 3.0 - segment / 2.0);
  const double wallCut = r / 3.0 * (2.0 * root - 2.0 * std::acos(1.0 / r));
  const kernel::ShapeStats trimmed = intoHole.stats();
  CHECK(trimmed.valid);
  CHECK(trimmed.faces == 8);
  CHECK(trimmed.edges == 21);
  CHECK_THAT(trimmed.volume, WithinRel(body.stats().volume - (prism - overHole), 1e-9));
  CHECK_THAT(trimmed.area, WithinRel(before - (60.0 - segment) - 20.0 - 3.0 - wallCut + std::sqrt(10.0) / 3.0 * (60.0 - segment), 1e-9));
  checkNamed(intoHole);
}

TEST_CASE("blends the faces beside them hold are built as before, and one too large for both faces is refused", "[blend-overflow]") {
  const kernel::Solid box = kernel::Solid::box({0.0, 0.0, 0.0}, 40.0, 30.0, 20.0, "a");
  const std::array<std::uint32_t, 1> edge{edgeThrough(box, {20.0, 30.0, 20.0})};
  const kernel::ShapeStats after = box.filletEdges(edge, 2.0, 7).stats();
  CHECK(after.valid);
  CHECK(after.faces == 7);
  CHECK(after.edges == 15);
  CHECK_THAT(after.volume, WithinRel(24000.0 - 40.0 * 4.0 * (1.0 - pi / 4.0), 1e-9));
  // Wider than both faces of the edge.
  CHECK_THROWS_AS(box.filletEdges(edge, 50.0, 7), std::runtime_error);
}

namespace {

// A slab 14 wide, 100 long and 5 thick with a strip 6 wide and 1 thick under it, flush with one long
// side and both ends. In the section at y, x runs from -14 to 0 and z from -3.5 to 2.5. The strip is
// turned by what twelve written digits leave of a direction: the union still merges the flush faces
// and leaves the corner edges whole, which lets the library carry a chamfer wider than its edge is
// long through the body.
kernel::Solid slabOnStrip() {
  const kernel::Axis upright{{0.0, 0.0, 0.0}, {0.0, 0.0, 1.0}};
  const kernel::Solid strip = kernel::Solid::box({-6.0, 0.0, -3.5}, 6.0, 100.0, 1.0, "t").rotated(upright, 2e-11 * 180.0 / std::numbers::pi, "");
  return kernel::Solid::box({-14.0, 0.0, -2.5}, 14.0, 100.0, 5.0, "s").united(strip);
}

}  // namespace

TEST_CASE("a chamfer wider than the stepped face beside its edge is carried across the step", "[blend-overflow]") {
  const kernel::Solid body = slabOnStrip();
  const kernel::ShapeStats before = body.stats();
  REQUIRE(before.faces == 8);
  REQUIRE(before.edges == 18);
  // The corner edge is 6 high; 10 from it the end face is only 5 high, past the side of the strip.
  const std::array<std::uint32_t, 1> edge{edgeThrough(body, {0.0, 0.0, -0.5})};
  const kernel::Solid chamfered = body.chamferEdges(edge, 10.0, 7);
  const kernel::ShapeStats after = chamfered.stats();
  // The plane y = x + 10 takes, at x, the height of the body there over a depth of 10 + x.
  const double low = 8.0;    // the integral of 10 + x from -10 to -6
  const double high = 42.0;  // and from -6 to 0
  const double section = 5.0 * 4.0 + 6.0 * 6.0;
  CHECK(after.valid);
  CHECK(after.faces == 9);
  CHECK(after.edges == 21);
  CHECK_THAT(after.volume, WithinRel(before.volume - 5.0 * low - 6.0 * high, 1e-9));
  // Gone: the end face over 10, the side over 10, the top, both bottoms and the side of the strip under the plane.
  CHECK_THAT(after.area, WithinRel(before.area - section - 60.0 - (low + high) - high - low - 4.0 + std::sqrt(2.0) * section, 1e-9));
  int named = 0;
  for (const std::string& name : chamfered.faceNames()) {
    named += name.starts_with("chamfer:7:") ? 1 : 0;
  }
  CHECK(named == 1);
  checkNamed(chamfered);
}

namespace {

// Simpson's rule over [a, b].
template <class F>
double integral(const F& f, double a, double b) {
  const int n = 2000;
  const double h = (b - a) / n;
  double sum = f(a) + f(b);
  for (int k = 1; k < n; ++k) {
    sum += f(a + k * h) * (k % 2 == 1 ? 4.0 : 2.0);
  }
  return sum * h / 3.0;
}

}  // namespace

TEST_CASE("the blends of the floor of a slot through a tube as wide as twice their radius make one half cylinder", "[blend-overflow]") {
  // A tube of radii 6 and 10 along z, slotted from z = 12 up through its wall on the side of +y, 2 wide.
  const double r = 1.0;
  const kernel::Solid body = kernel::Solid::cylinder({0.0, 0.0, 0.0}, {0.0, 0.0, 1.0}, 10.0, 20.0, "o")
                                 .subtracted(kernel::Solid::cylinder({0.0, 0.0, -1.0}, {0.0, 0.0, 1.0}, 6.0, 22.0, "i"))
                                 .subtracted(kernel::Solid::box({-r, 0.0, 12.0}, 2.0 * r, 12.0, 13.0, "s"));
  const kernel::ShapeStats before = body.stats();
  REQUIRE(before.valid);
  const double middle = (std::sqrt(35.0) + std::sqrt(99.0)) / 2.0;
  const std::array<std::uint32_t, 2> edges{edgeThrough(body, {-r, middle, 12.0}), edgeThrough(body, {r, middle, 12.0})};
  const kernel::Solid blended = body.filletEdges(edges, r, 7);
  const kernel::ShapeStats after = blended.stats();
  // Across the slot, x = r sin t: the floor runs in y over L, and the fill under the arc is r (1 - cos t) high.
  const auto length = [&](double t) {
    const double x = r * std::sin(t);
    return std::sqrt(100.0 - x * x) - std::sqrt(36.0 - x * x);
  };
  const auto onWall = [&](double radius) {
    return integral([&](double t) { return r * (1.0 - std::cos(t)) * radius / std::sqrt(radius * radius - std::pow(r * std::sin(t), 2.0)) * r * std::cos(t); },
                    -pi / 2.0, pi / 2.0);
  };
  const double fill = integral([&](double t) { return r * r * (1.0 - std::cos(t)) * std::cos(t) * length(t); }, -pi / 2.0, pi / 2.0);
  const double slotFloor = integral([&](double t) { return r * std::cos(t) * length(t); }, -pi / 2.0, pi / 2.0);
  const double halfCylinder = integral([&](double t) { return r * length(t); }, -pi / 2.0, pi / 2.0);
  CHECK(after.valid);
  CHECK(after.faces == before.faces);
  CHECK(after.edges == before.edges);
  CHECK_THAT(after.volume - before.volume, WithinAbs(fill, 1e-6));
  CHECK_THAT(after.area, WithinRel(before.area - slotFloor - 2.0 * r * length(pi / 2.0) + halfCylinder + onWall(6.0) + onWall(10.0), 1e-8));
  const auto cylinders = facesOfKind(blended, kernel::FaceGeometry::Kind::Cylinder);
  std::vector<std::uint32_t> rounds;
  for (const std::uint32_t face : cylinders) {
    if (std::abs(blended.faceGeometry(face).radius - r) < 1e-7) {
      rounds.push_back(face);
    }
  }
  REQUIRE(rounds.size() == 1);
  const kernel::FaceGeometry geometry = blended.faceGeometry(rounds[0]);
  CHECK_THAT(std::abs(geometry.direction[1]), WithinAbs(1.0, 1e-9));
  CHECK_THAT(std::hypot(geometry.point[0], geometry.point[2] - 12.0 - r), WithinAbs(0.0, 1e-7));
  CHECK(blended.faceNames()[rounds[0] - 1].rfind("fillet:7:", 0) == 0);
  checkNamed(blended);
}

TEST_CASE("the blends of the floor of a pocket with round ends as wide as twice their radius end in quarter balls", "[blend-overflow]") {
  // A pocket 5 deep, its floor at z = 15: 16 long along x between the centres of its ends of radius 2.
  const double r = 2.0;
  kernel::ProfileCurve bottom;
  bottom.entity = 1;
  bottom.a = {12.0, 13.0};
  bottom.b = {28.0, 13.0};
  kernel::ProfileCurve right;
  right.entity = 2;
  right.kind = kernel::ProfileCurve::Kind::Arc;
  right.a = {28.0, 13.0};
  right.b = {28.0, 17.0};
  right.centre = {28.0, 15.0};
  kernel::ProfileCurve top;
  top.entity = 3;
  top.a = {28.0, 17.0};
  top.b = {12.0, 17.0};
  kernel::ProfileCurve left;
  left.entity = 4;
  left.kind = kernel::ProfileCurve::Kind::Arc;
  left.a = {12.0, 17.0};
  left.b = {12.0, 13.0};
  left.centre = {12.0, 15.0};
  const kernel::Profile stadium{kernel::Frame{}, {bottom, right, top, left}};
  const kernel::Solid body = kernel::Solid::box({0.0, 0.0, 0.0}, 40.0, 30.0, 20.0, "a").subtracted(kernel::Solid::extrude(stadium, 15.0, 25.0, 3));
  const kernel::ShapeStats before = body.stats();
  REQUIRE(before.valid);
  const std::array<std::uint32_t, 4> edges{edgeThrough(body, {20.0, 13.0, 15.0}), edgeThrough(body, {30.0, 15.0, 15.0}),
                                           edgeThrough(body, {20.0, 17.0, 15.0}), edgeThrough(body, {10.0, 15.0, 15.0})};
  const kernel::Solid blended = body.filletEdges(edges, r, 7);
  const kernel::ShapeStats after = blended.stats();
  CHECK(after.valid);
  CHECK(after.faces == before.faces + 2);
  CHECK(after.edges == before.edges + 2);
  // Along the middle, the square of side 2 less the half disc; at each end, the half disc 2 high less the quarter ball.
  CHECK_THAT(after.volume, WithinRel(before.volume + 16.0 * (8.0 - 2.0 * pi) + 8.0 * pi / 3.0, 1e-9));
  CHECK_THAT(after.area, WithinRel(before.area - 128.0 + 28.0 * pi, 1e-9));
  const auto spheres = facesOfKind(blended, kernel::FaceGeometry::Kind::Sphere);
  REQUIRE(spheres.size() == 2);
  for (const std::uint32_t face : spheres) {
    const kernel::FaceGeometry geometry = blended.faceGeometry(face);
    CHECK_THAT(geometry.radius, WithinAbs(r, 1e-9));
    CHECK_THAT(std::abs(geometry.point[0] - 20.0), WithinAbs(8.0, 1e-9));
    CHECK_THAT(geometry.point[1], WithinAbs(15.0, 1e-9));
    CHECK_THAT(geometry.point[2], WithinAbs(17.0, 1e-9));
    CHECK(blended.faceNames()[face - 1].rfind("fillet:7:", 0) == 0);
  }
  CHECK(blended.faceNames()[spheres[0] - 1] != blended.faceNames()[spheres[1] - 1]);
  checkNamed(blended);
}

namespace {

// A plate 3 thick along x, 30 long and 12 high. A notch takes y > 23, z > -2.5, its inner corner a
// quarter of radius 3 about (y, z) = (26, 0.5).
kernel::Solid notchedPlate() {
  return kernel::Solid::box({0.0, 0.0, -8.0}, 3.0, 30.0, 12.0, "p")
      .subtracted(kernel::Solid::box({-1.0, 26.0, -2.5}, 5.0, 5.0, 7.0, "n"))
      .subtracted(kernel::Solid::box({-1.0, 23.0, 0.5}, 5.0, 8.0, 4.0, "m"))
      .subtracted(kernel::Solid::cylinder({-1.0, 26.0, 0.5}, {1.0, 0.0, 0.0}, 3.0, 5.0, "q"));
}

// Under z = -2.5 the plate is cut away up to y = 24, and a hole of radius 1.6 about (27, -5) runs
// through it along x.
kernel::Solid underCut(const kernel::Solid& solid) {
  return solid.subtracted(kernel::Solid::box({-1.0, -1.0, -9.0}, 5.0, 25.0, 6.5, "u"))
      .subtracted(kernel::Solid::cylinder({-1.0, 27.0, -5.0}, {1.0, 0.0, 0.0}, 1.6, 5.0, "h"));
}

std::array<std::uint32_t, 3> notchChain(const kernel::Solid& solid) {
  const double inset = 3.0 / std::numbers::sqrt2;
  return {edgeThrough(solid, {0.0, 23.0, 2.25}), edgeThrough(solid, {0.0, 26.0 - inset, 0.5 - inset}), edgeThrough(solid, {0.0, 28.0, -2.5})};
}

}  // namespace

TEST_CASE("a chamfer round the corner of a notch runs past its face onto the void under it", "[blend-overflow]") {
  const double d = 1.5;
  // The same body made the other way round: the notch chamfered while the plate is whole, then cut under.
  const kernel::Solid whole = notchedPlate();
  const kernel::ShapeStats expected = underCut(whole.chamferEdges(notchChain(whole), d, 7)).stats();
  const kernel::Solid body = underCut(whole);
  const kernel::ShapeStats before = body.stats();
  REQUIRE(before.valid);
  // The plate, the notch's wall, quarter and floor, the cut's top and end, and the hole.
  CHECK(before.faces == 12);
  const kernel::Solid chamfered = body.chamferEdges(notchChain(body), d, 7);
  const kernel::ShapeStats after = chamfered.stats();
  // The triangle of legs 1.5 along the wall 3.5 high and the floor 4 long, and turned a quarter about
  // the axis at a mean radius of 3.5; the cut under the plate and the hole had taken part of it.
  const double triangle = d * d / 2.0;
  const double swept = triangle * (3.5 + 4.0) + triangle * 3.5 * pi / 2.0;
  CHECK(after.valid);
  // The two planes and the cone, and the side of the plate split where the cone crosses the cut.
  CHECK(after.faces == before.faces + 4);
  CHECK(after.faces == expected.faces);
  CHECK(after.edges == expected.edges);
  CHECK(before.volume - after.volume < swept - 0.2);
  CHECK(before.volume - after.volume > swept - 1.0);
  CHECK_THAT(after.volume, WithinRel(expected.volume, 1e-7));
  CHECK_THAT(after.area, WithinRel(expected.area, 1e-7));
  CHECK(facesOfKind(chamfered, kernel::FaceGeometry::Kind::Cone).size() == 1);
  int named = 0;
  for (const std::string& name : chamfered.faceNames()) {
    named += name.starts_with("chamfer:7:") ? 1 : 0;
  }
  CHECK(named == 3);
  checkNamed(chamfered);
}

TEST_CASE("a chamfer on an edge that ends on a round wall is carried on past that end", "[blend-overflow]") {
  // Above z = 0 the body is cut away over 12 from the long side, and a channel of radius 3 about the
  // line x = -2.6, z = 0 is cut along it: the corner edge is left from z = -3.5 to where the channel
  // meets the side, and the end face rises from it behind the channel.
  const double r = 3.0;
  const double c = 2.6;
  const double top = -std::sqrt(r * r - c * c);
  const kernel::Solid body = slabOnStrip()
                                 .subtracted(kernel::Solid::box({-12.0, -1.0, 0.0}, 13.0, 102.0, 3.0, "c"))
                                 .subtracted(kernel::Solid::cylinder({-c, -1.0, 0.0}, {0.0, 1.0, 0.0}, r, 102.0, "h"));
  const kernel::ShapeStats before = body.stats();
  REQUIRE(before.valid);
  const std::array<std::uint32_t, 2> edges{edgeThrough(body, {0.0, 0.0, (top - 3.5) / 2.0}), edgeThrough(body, {0.0, 100.0, (top - 3.5) / 2.0})};
  CHECK_THAT(body.edgeLength(edges[0]), WithinAbs(3.5 + top, 1e-9));
  const kernel::Solid chamfered = body.chamferEdges(edges, 10.0, 7);
  const kernel::ShapeStats after = chamfered.stats();
  // In the section, with w = x + 2.6 running from -3 to 2.6 under the channel: the area under the arc,
  // its moment about w = 0, and the arc itself weighted by the depth 10 + x = 7.4 + w of the cut.
  const double arcArea = (c / 2.0) * -top + 4.5 * std::asin(c / r) + 4.5 * pi / 2.0;
  const double arcMoment = -std::pow(-top, 3.0) / 3.0;
  const double from = std::acos(c / r);
  const double wall = r * ((10.0 - c) * (pi - from) + top);
  // The height of the body at x: 2.5 from -10 to -6, 3.5 from -6 to -5.6, 3.5 less the channel beyond.
  const double section = 2.5 * 4.0 + 3.5 * 6.0 - arcArea;
  const double removed = 2.5 * 8.0 + 3.5 * 42.0 - ((10.0 - c) * arcArea + arcMoment);
  CHECK(after.valid);
  CHECK(after.faces == before.faces + 2);
  CHECK(after.edges == before.edges + 6);
  CHECK_THAT(before.volume - after.volume, WithinRel(2.0 * removed, 1e-7));
  // Gone at each end: the end face over 10, the side over 10, the floor at z = 0 as far as the channel,
  // the wall of the channel, both bottoms and the side of the strip under the plane.
  const double gone = section + 10.0 * (3.5 + top) + 4.4 * 4.4 / 2.0 + wall + 42.0 + 8.0 + 4.0;
  CHECK_THAT(before.area - after.area, WithinRel(2.0 * (gone - std::sqrt(2.0) * section), 1e-7));
  checkNamed(chamfered);
}

namespace {

// A block 40 x 30 x 10 with a slot 10 wide from the face y = 0 to y = 12, its floor at z = 4, the corners
// at its far end rounded to a radius of 2 about (17, 10) and (23, 10).
kernel::Solid roundedSlot() {
  const kernel::Solid cutter = kernel::Solid::box({15.0, -1.0, 4.0}, 10.0, 13.0, 7.0, "s");
  const std::array<std::uint32_t, 2> corners{edgeThrough(cutter, {15.0, 12.0, 7.5}), edgeThrough(cutter, {25.0, 12.0, 7.5})};
  return kernel::Solid::box({0.0, 0.0, 0.0}, 40.0, 30.0, 10.0, "a").subtracted(cutter.filletEdges(corners, 2.0, 1));
}

kernel::Solid slotFloorBlended(const kernel::Solid& body, double radius) {
  const double d = std::numbers::sqrt2;
  const std::array<std::uint32_t, 5> chain{edgeThrough(body, {15.0, 5.0, 4.0}), edgeThrough(body, {17.0 - d, 10.0 + d, 4.0}), edgeThrough(body, {20.0, 12.0, 4.0}),
                                           edgeThrough(body, {23.0 + d, 10.0 + d, 4.0}), edgeThrough(body, {25.0, 5.0, 4.0})};
  return body.filletEdges(chain, radius, 7);
}

std::vector<std::string> sorted(std::vector<std::string> names) {
  std::sort(names.begin(), names.end());
  return names;
}

}  // namespace

TEST_CASE("a floor blend wider than the rounded corners of a slot closes each corner on a point of the floor", "[blend-overflow]") {
  const kernel::Solid body = roundedSlot();
  const kernel::ShapeStats start = body.stats();
  const double slot = 120.0 - 2.0 * (4.0 - pi);
  REQUIRE(start.faces == 12);
  REQUIRE_THAT(start.volume, WithinRel(12000.0 - 6.0 * slot, 1e-9));
  REQUIRE_THAT(start.area, WithinRel(3896.0 + 12.0 * pi, 1e-9));

  // Of the corner's radius, the library's blend: the corner face is a ball's, its contact with the floor the axis.
  const kernel::Solid even = slotFloorBlended(body, 2.0);
  const kernel::ShapeStats before = even.stats();
  const double square = 4.0 * (1.0 - pi / 4.0);
  CHECK(before.valid);
  CHECK(before.faces == 17);
  CHECK_THAT(before.volume, WithinRel(start.volume + 26.0 * square + 2.0 * (2.0 * pi / 3.0), 1e-9));
  CHECK_THAT(before.area, WithinRel(start.area + 52.0 * (pi / 2.0 - 2.0) + 2.0 * square - 2.0 * pi, 1e-9));

  // Wider: the contacts of the lines with the floor cross 0.2 past the axis, the lines' blends end on
  // the planes through the ends of the arc and that point, and each corner's face spans between them.
  const kernel::Solid wide = slotFloorBlended(body, 2.2);
  const kernel::ShapeStats after = wide.stats();
  const double r = 2.2;
  const double t = 0.2;
  const double section = r * r * (1.0 - pi / 4.0);
  const double trimmed = r * r * (5.0 / 6.0 - pi / 4.0) * t;
  // Integrated apart, by Gauss-Legendre over the exact sections of a corner.
  const double cornerVolume = 2.5908766807;
  const double cornerFace = 6.9750222752;
  CHECK(after.valid);
  CHECK(after.faces == before.faces);
  CHECK(after.edges == before.edges);
  CHECK(after.vertices == before.vertices);
  CHECK_THAT(after.volume, WithinRel(start.volume + 26.0 * section - 4.0 * trimmed + 2.0 * cornerVolume, 1e-8));
  const double lines = -r * (26.0 - 4.0 * t / 2.0) - r * 26.0 + r * (26.0 * pi / 2.0 - 4.0 * t * (pi / 2.0 - 1.0));
  const double corners = 2.0 * (cornerFace - (2.0 + 2.0 * t + pi - 2.0) - 2.0 * (pi / 2.0) * r);
  CHECK_THAT(after.area, WithinRel(start.area + lines + 2.0 * section + corners, 1e-8));
  CHECK(facesOfKind(wide, kernel::FaceGeometry::Kind::Cylinder).size() == 5);
  CHECK(facesOfKind(wide, kernel::FaceGeometry::Kind::Other).size() == 2);
  CHECK(facesOfKind(wide, kernel::FaceGeometry::Kind::Torus).empty());
  // Named as the library names its blend: a chamfer on an edge of it finds that edge again.
  CHECK(sorted(wide.faceNames()) == sorted(even.faceNames()));
  CHECK(sorted(wide.edgeNames()) == sorted(even.edgeNames()));
  checkNamed(wide);

  // Narrower than the corners, the contact with the floor of each corner is an arc of its own, where a
  // corner closing on a point keeps a degenerate edge.
  const kernel::ShapeStats narrow = slotFloorBlended(body, 1.5).stats();
  CHECK(narrow.valid);
  CHECK(narrow.faces == before.faces);
  CHECK(narrow.edges == before.edges);
  CHECK(before.edges == 41);
}

namespace {

kernel::Solid stadium(double halfWidth, double z0, double height, const std::string& prefix) {
  return kernel::Solid::box({-20.0, -halfWidth, z0}, 40.0, 2.0 * halfWidth, height, prefix)
      .united(kernel::Solid::cylinder({-20.0, 0.0, z0}, {0.0, 0.0, 1.0}, halfWidth, height, prefix + "l"))
      .united(kernel::Solid::cylinder({20.0, 0.0, z0}, {0.0, 0.0, 1.0}, halfWidth, height, prefix + "r"));
}

// A slot from y = 0 up, open at z = -9.2, its corners at z = -3.2 rounded to a radius of 2.
kernel::Solid slotCutter(double x0, double x1, const std::string& prefix) {
  const kernel::Solid box = kernel::Solid::box({x0, 0.0, -10.2}, x1 - x0, 10.0, 7.0, prefix);
  const std::array<std::uint32_t, 2> corners{edgeThrough(box, {x0, 5.0, -3.2}), edgeThrough(box, {x1, 5.0, -3.2})};
  return box.filletEdges(corners, 2.0, 1);
}

}  // namespace

TEST_CASE("the floor blends of three slots wider than their rounded corners close each corner on a point", "[blend-overflow]") {
  const kernel::Solid right = slotCutter(9.5, 20.0, "r");
  const kernel::Frame across{{0.0, 0.0, 0.0}, {0.0, 1.0, 0.0}, {0.0, 0.0, 1.0}, {1.0, 0.0, 0.0}};
  const kernel::Solid body = stadium(5.0, 0.0, 12.8, "a")
                                 .united(stadium(3.0, -9.2, 9.2, "b"))
                                 .subtracted(right)
                                 .subtracted(slotCutter(-5.5, 5.5, "m"))
                                 .subtracted(right.mirrored(across, "w"));
  const double d = std::numbers::sqrt2;
  std::vector<std::uint32_t> chain;
  for (const double side : {1.0, -1.0}) {
    for (const std::array<double, 3>& at : std::vector<std::array<double, 3>>{{9.5, 0.0, -7.2},
                                                                             {11.5 - d, 0.0, -5.2 + d},
                                                                             {14.75, 0.0, -3.2},
                                                                             {18.0 + d, 0.0, -5.2 + d},
                                                                             {20.0, 0.0, -7.2}}) {
      chain.push_back(edgeThrough(body, {side * at[0], at[1], at[2]}));
    }
  }
  for (const std::array<double, 3>& at : std::vector<std::array<double, 3>>{
           {-5.5, 0.0, -7.2}, {-3.5 - d, 0.0, -5.2 + d}, {0.0, 0.0, -3.2}, {3.5 + d, 0.0, -5.2 + d}, {5.5, 0.0, -7.2}}) {
    chain.push_back(edgeThrough(body, at));
  }
  const kernel::ShapeStats start = body.stats();
  const kernel::Solid evenBody = body.filletEdges(chain, 2.0, 7);
  const kernel::Solid wideBody = body.filletEdges(chain, 2.2, 7);
  const kernel::ShapeStats even = evenBody.stats();
  const kernel::ShapeStats wide = wideBody.stats();
  // The corners' faces span between the slanted ends of the lines' blends, 0.2 past the axes at 2.2.
  CHECK_THAT(even.volume, WithinRel(start.volume + 44.0 * 4.0 * (1.0 - pi / 4.0) + 6.0 * (2.0 * pi / 3.0), 1e-8));
  const double r = 2.2;
  CHECK_THAT(wide.volume, WithinRel(start.volume + 44.0 * r * r * (1.0 - pi / 4.0) - 12.0 * r * r * (5.0 / 6.0 - pi / 4.0) * 0.2 + 6.0 * 2.5908766807, 1e-8));
  CHECK(wide.valid);
  CHECK(wide.faces == even.faces);
  CHECK(wide.edges == even.edges);
  CHECK(facesOfKind(wideBody, kernel::FaceGeometry::Kind::Other).size() == 6);
  CHECK(sorted(wideBody.faceNames()) == sorted(evenBody.faceNames()));
  CHECK(sorted(wideBody.edgeNames()) == sorted(evenBody.edgeNames()));
}
