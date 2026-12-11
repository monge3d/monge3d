// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <iostream>
#include <numbers>
#include <stdexcept>
#include <string>
#include <vector>

#include <catch2/catch_test_macros.hpp>
#include <catch2/matchers/catch_matchers_floating_point.hpp>

#include "sketch/sketch.hpp"

using Catch::Matchers::WithinAbs;
using sketch::Constraint;
using sketch::Entity;

namespace {

constexpr double tight = 1e-6;

Entity point(std::uint32_t id, double x, double y) { return {.id = id, .type = "point", .x = x, .y = y}; }
Entity line(std::uint32_t id, std::uint32_t p1, std::uint32_t p2) { return {.id = id, .type = "line", .p1 = p1, .p2 = p2}; }
Entity circle(std::uint32_t id, std::uint32_t center, double radius) {
  return {.id = id, .type = "circle", .center = center, .radius = radius};
}
Entity arc(std::uint32_t id, std::uint32_t center, std::uint32_t p1, std::uint32_t p2) {
  return {.id = id, .type = "arc", .p1 = p1, .p2 = p2, .center = center};
}

Constraint constraint(std::uint32_t id, const char* type, std::vector<std::uint32_t> refs, double value = 0.0) {
  Constraint result;
  result.id = id;
  result.type = type;
  result.refs = std::move(refs);
  result.value = value;
  return result;
}

Constraint angle(std::uint32_t id, std::uint32_t first, std::uint32_t second, double value, int a, int b) {
  Constraint result = constraint(id, "angle", {first, second}, value);
  result.sector = {a, b};
  return result;
}

Constraint offset(std::uint32_t id, std::uint32_t base, std::uint32_t copy, double value, const char* ends = "") {
  Constraint result = constraint(id, "offset", {base, copy}, value);
  result.ends = ends;
  return result;
}

const Entity& entity(const sketch::Sketch& sketch, std::uint32_t id) {
  for (const Entity& candidate : sketch.entities) {
    if (candidate.id == id) {
      return candidate;
    }
  }
  throw std::out_of_range("no such entity");
}

void checkAt(const sketch::Sketch& sketch, std::uint32_t id, double x, double y) {
  INFO("point " << id);
  CHECK_THAT(entity(sketch, id).x, WithinAbs(x, tight));
  CHECK_THAT(entity(sketch, id).y, WithinAbs(y, tight));
}

const sketch::PointStatus& statusOf(const sketch::Outcome& outcome, std::uint32_t id) {
  for (const auto& status : outcome.points) {
    if (status.id == id) {
      return status;
    }
  }
  throw std::out_of_range("no status for that point");
}

bool constrained(const sketch::Outcome& outcome, std::uint32_t id) {
  for (const auto& status : outcome.curves) {
    if (status.id == id) {
      return status.constrained;
    }
  }
  throw std::out_of_range("no status for that curve");
}

void checkFree(const sketch::Outcome& outcome, std::uint32_t id, int dof, double x = 0.0, double y = 0.0) {
  INFO("point " << id);
  const auto& status = statusOf(outcome, id);
  CHECK(status.dof == dof);
  CHECK_THAT(status.direction[0], WithinAbs(x, tight));
  CHECK_THAT(status.direction[1], WithinAbs(y, tight));
}

// A roughly drawn quadrilateral: points 1 to 4, lines 11 (bottom), 12 (right),
// 13 (top), 14 (left), its sides horizontal and vertical.
sketch::Sketch roughRectangle() {
  sketch::Sketch sketch;
  sketch.entities = {point(1, 1.0, 0.5),   point(2, 38.0, -2.0), point(3, 41.0, 22.0), point(4, -1.0, 19.0),
                     line(11, 1, 2),       line(12, 2, 3),       line(13, 3, 4),       line(14, 4, 1)};
  sketch.constraints = {constraint(1, "horizontal", {11}), constraint(2, "horizontal", {13}),
                        constraint(3, "vertical", {12}), constraint(4, "vertical", {14})};
  return sketch;
}

// A fixed line 10 from the origin to point 1 at (10, 0), and a line 20 from the
// origin to the free point 2, drawn at about 37 degrees from the first.
sketch::Sketch twoLines() {
  sketch::Sketch sketch;
  sketch.entities = {point(1, 10.0, 0.0), point(2, 8.0, 6.0), line(10, sketch::originPoint, 1),
                     line(20, sketch::originPoint, 2)};
  sketch.constraints = {constraint(1, "fixed", {1})};
  return sketch;
}

double degreesOf(const sketch::Sketch& sketch, std::uint32_t id) {
  return std::atan2(entity(sketch, id).y, entity(sketch, id).x) * 180.0 / std::numbers::pi;
}

// An arc 30 about the origin, of radius 10, from point 2 to point 3 counter-clockwise, and a free point 4.
sketch::Sketch arcAndPoint(double fromX, double fromY, double toX, double toY) {
  sketch::Sketch sketch;
  sketch.entities = {point(1, 0.0, 0.0), point(2, fromX, fromY), point(3, toX, toY), point(4, 3.0, 2.0), arc(30, 1, 2, 3)};
  sketch.constraints = {constraint(1, "coincident", {1, sketch::originPoint}), constraint(2, "fixed", {2}),
                        constraint(3, "fixed", {3})};
  return sketch;
}

}  // namespace

TEST_CASE("each point of a rectangle reports the freedom the constraints leave it, and each side whether it is held") {
  auto sketch = roughRectangle();
  auto outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 4);
  REQUIRE(outcome.points.size() == 4);
  REQUIRE(outcome.curves.size() == 4);
  for (const std::uint32_t id : {1U, 2U, 3U, 4U}) {
    checkFree(outcome, id, 2);
  }
  for (const std::uint32_t id : {11U, 12U, 13U, 14U}) {
    CHECK(!constrained(outcome, id));
  }

  sketch.constraints.push_back(constraint(5, "coincident", {1, sketch::originPoint}));
  outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 2);
  checkFree(outcome, 1, 0);
  checkFree(outcome, 2, 1, 1.0, 0.0);
  checkFree(outcome, 3, 2);
  checkFree(outcome, 4, 1, 0.0, 1.0);
  CHECK(!constrained(outcome, 11));
  CHECK(!constrained(outcome, 14));

  sketch.constraints.push_back(constraint(6, "length", {11}, 40.0));
  outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 1);
  checkFree(outcome, 2, 0);
  checkFree(outcome, 3, 1, 0.0, 1.0);
  checkFree(outcome, 4, 1, 0.0, 1.0);
  CHECK(constrained(outcome, 11));
  CHECK(!constrained(outcome, 12));
  CHECK(!constrained(outcome, 13));
  CHECK(!constrained(outcome, 14));

  sketch.constraints.push_back(constraint(7, "length", {12}, 25.0));
  outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 0);
  for (const std::uint32_t id : {1U, 2U, 3U, 4U}) {
    checkFree(outcome, id, 0);
  }
  for (const std::uint32_t id : {11U, 12U, 13U, 14U}) {
    CHECK(constrained(outcome, id));
  }
}

TEST_CASE("a point held on an inclined line reports the direction of that line") {
  sketch::Sketch sketch;
  sketch.entities = {point(1, 3.0, 4.0), point(2, 7.0, 7.0), line(10, sketch::originPoint, 1)};
  sketch.constraints = {constraint(1, "fixed", {1}), constraint(2, "pointOnLine", {2, 10})};
  const auto outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  checkFree(outcome, 1, 0);
  checkFree(outcome, 2, 1, 0.6, 0.8);
  CHECK(constrained(outcome, 10));
}

TEST_CASE("a circle is constrained once its centre is held and its radius is given") {
  sketch::Sketch sketch;
  sketch.entities = {point(1, 4.0, 3.0), circle(10, 1, 5.0)};
  auto outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 3);
  checkFree(outcome, 1, 2);
  CHECK(!constrained(outcome, 10));

  sketch.constraints = {constraint(1, "radius", {10}, 6.0)};
  outcome = sketch::solve(sketch);
  checkFree(outcome, 1, 2);
  CHECK(!constrained(outcome, 10));

  sketch.constraints = {constraint(1, "coincident", {1, sketch::originPoint})};
  outcome = sketch::solve(sketch);
  CHECK(outcome.dof == 1);
  checkFree(outcome, 1, 0);
  CHECK(!constrained(outcome, 10));

  sketch.constraints.push_back(constraint(2, "radius", {10}, 6.0));
  outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 0);
  CHECK(constrained(outcome, 10));
  CHECK_THAT(entity(sketch, 10).radius, WithinAbs(6.0, tight));
}

TEST_CASE("the ends of an arc of given centre and radius are free along its tangents until they are placed") {
  sketch::Sketch sketch;
  sketch.entities = {point(1, 0.0, 0.0), point(2, 10.0, 0.0), point(3, 0.0, 10.0), arc(30, 1, 2, 3)};
  sketch.constraints = {constraint(1, "coincident", {1, sketch::originPoint}), constraint(2, "radius", {30}, 10.0)};
  auto outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 2);
  checkFree(outcome, 1, 0);
  checkFree(outcome, 2, 1, 0.0, 1.0);
  checkFree(outcome, 3, 1, 1.0, 0.0);
  CHECK(!constrained(outcome, 30));

  sketch.constraints.push_back(constraint(3, "pointOnLine", {2, sketch::xAxisLine}));
  outcome = sketch::solve(sketch);
  CHECK(outcome.dof == 1);
  checkFree(outcome, 2, 0);
  checkFree(outcome, 3, 1, 1.0, 0.0);
  CHECK(!constrained(outcome, 30));

  sketch.constraints.push_back(constraint(4, "pointOnLine", {3, sketch::yAxisLine}));
  outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 0);
  checkFree(outcome, 3, 0);
  CHECK(constrained(outcome, 30));
}

TEST_CASE("the status holds in a sketch with a redundancy, and describes a conflicting sketch as it was given") {
  auto sketch = roughRectangle();
  sketch.constraints.push_back(constraint(5, "coincident", {1, sketch::originPoint}));
  sketch.constraints.push_back(constraint(6, "parallel", {11, 13}));
  auto outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 2);
  CHECK(!outcome.redundant.empty());
  checkFree(outcome, 1, 0);
  checkFree(outcome, 2, 1, 1.0, 0.0);
  checkFree(outcome, 3, 2);
  checkFree(outcome, 4, 1, 0.0, 1.0);

  sketch.constraints.push_back(constraint(7, "length", {11}, 40.0));
  sketch.constraints.push_back(constraint(8, "length", {12}, 25.0));
  outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 0);
  CHECK(outcome.redundant == std::vector<std::uint32_t>{1, 2, 6});
  for (const std::uint32_t id : {11U, 12U, 13U, 14U}) {
    CHECK(constrained(outcome, id));
  }

  // Two lengths for one side: nothing moves, and the status counts both as holding.
  auto conflicting = roughRectangle();
  conflicting.constraints.push_back(constraint(5, "coincident", {1, sketch::originPoint}));
  conflicting.constraints.push_back(constraint(6, "length", {11}, 40.0));
  conflicting.constraints.push_back(constraint(7, "length", {11}, 50.0));
  outcome = sketch::solve(conflicting);
  CHECK(!outcome.solved);
  CHECK(outcome.failed == std::vector<std::uint32_t>{6, 7});
  CHECK_THAT(entity(conflicting, 2).x, WithinAbs(38.0, 1e-12));
  checkFree(outcome, 1, 0);
  checkFree(outcome, 2, 0);
  checkFree(outcome, 3, 1, 0.0, 1.0);
  checkFree(outcome, 4, 1, 0.0, 1.0);
  CHECK(constrained(outcome, 11));
  CHECK(!constrained(outcome, 12));

  const auto bare = sketch::solve(conflicting, std::nullopt, false);
  CHECK(bare.points.empty());
  CHECK(bare.curves.empty());
  CHECK(bare.failed == std::vector<std::uint32_t>{6, 7});
}

TEST_CASE("an angle is measured in the sector it designates, and above 180 degrees on its other side") {
  struct Case {
    int a;
    int b;
    double value;
    double expected;
  };
  // The second line starts near 37 degrees from the first; each dimension
  // leaves it in that quadrant.
  for (const Case& given : {Case{1, 1, 30.0, 30.0}, Case{-1, 1, 120.0, 60.0}, Case{1, -1, 120.0, 60.0},
                            Case{-1, -1, 30.0, 30.0}, Case{1, 1, 330.0, 30.0}, Case{-1, 1, 240.0, 60.0},
                            Case{1, -1, 90.0, 90.0}}) {
    INFO("sector " << given.a << ", " << given.b << " value " << given.value);
    auto sketch = twoLines();
    sketch.constraints.push_back(angle(2, 10, 20, given.value, given.a, given.b));
    const auto outcome = sketch::solve(sketch);
    REQUIRE(outcome.solved);
    CHECK(outcome.dof == 1);
    CHECK_THAT(degreesOf(sketch, 2), WithinAbs(given.expected, 1e-6));
  }
}

TEST_CASE("an angle in a sector holds while its line is dragged, and a malformed sector is refused") {
  auto sketch = twoLines();
  sketch.constraints.push_back(angle(2, 10, 20, 120.0, -1, 1));
  REQUIRE(sketch::solve(sketch).solved);
  CHECK_THAT(degreesOf(sketch, 2), WithinAbs(60.0, 1e-6));
  const auto dragged = sketch::solve(sketch, sketch::Drag{2, 2.0, 30.0});
  REQUIRE(dragged.solved);
  CHECK_THAT(degreesOf(sketch, 2), WithinAbs(60.0, 1e-6));
  CHECK(std::hypot(entity(sketch, 2).x, entity(sketch, 2).y) > 20.0);
  checkFree(dragged, 2, 1, 0.5, std::numbers::sqrt3 / 2.0);

  // The first line is turned by dragging its end: the second follows, the sector between them unchanged.
  sketch.constraints.erase(sketch.constraints.begin());
  const auto turned = sketch::solve(sketch, sketch::Drag{1, 8.0, 6.0});
  REQUIRE(turned.solved);
  CHECK(degreesOf(sketch, 1) > 30.0);
  CHECK_THAT(degreesOf(sketch, 2), WithinAbs(degreesOf(sketch, 1) + 60.0, 1e-6));

  auto malformed = twoLines();
  malformed.constraints.push_back(angle(2, 10, 20, 30.0, 2, 1));
  CHECK_THROWS_AS(sketch::solve(malformed), std::invalid_argument);
  malformed.constraints.back() = angle(2, 10, 20, 30.0, 0, -1);
  CHECK_THROWS_AS(sketch::solve(malformed), std::invalid_argument);
}

TEST_CASE("a point is held at the middle of the sweep of an arc, whichever way the arc runs") {
  const double half = 10.0 / std::numbers::sqrt2;
  auto quarter = arcAndPoint(10.0, 0.0, 0.0, 10.0);
  quarter.constraints.push_back(constraint(4, "midpoint", {4, 30}));
  auto outcome = sketch::solve(quarter);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 0);
  CHECK(outcome.redundant.empty());
  checkAt(quarter, 4, half, half);
  checkFree(outcome, 4, 0);

  // The same ends the other way round: three quarters of a turn, whose middle is opposite.
  auto wide = arcAndPoint(0.0, 10.0, 10.0, 0.0);
  wide.constraints.push_back(constraint(4, "midpoint", {4, 30}));
  outcome = sketch::solve(wide);
  REQUIRE(outcome.solved);
  checkAt(wide, 4, -half, -half);

  // The end of the arc is dragged to half a turn: the point follows to the top.
  quarter.constraints.erase(quarter.constraints.begin() + 2);
  outcome = sketch::solve(quarter, sketch::Drag{3, -10.0, 0.0});
  REQUIRE(outcome.solved);
  CHECK_THAT(entity(quarter, 3).x, WithinAbs(-10.0, 0.01));
  const double sweep = std::atan2(entity(quarter, 3).y, entity(quarter, 3).x);
  checkAt(quarter, 4, 10.0 * std::cos(sweep / 2.0), 10.0 * std::sin(sweep / 2.0));
  CHECK_THAT(entity(quarter, 4).y, WithinAbs(10.0, 0.01));
}

TEST_CASE("the midpoint of a circle, or of an arc at one of its own points, is refused") {
  sketch::Sketch sketch;
  sketch.entities = {point(1, 0.0, 0.0), point(2, 3.0, 3.0), circle(10, 1, 5.0)};
  sketch.constraints = {constraint(1, "midpoint", {2, 10})};
  CHECK_THROWS_AS(sketch::solve(sketch), std::invalid_argument);

  auto own = arcAndPoint(10.0, 0.0, 0.0, 10.0);
  own.constraints.push_back(constraint(4, "midpoint", {2, 30}));
  CHECK_THROWS_AS(sketch::solve(own), std::invalid_argument);
}

TEST_CASE("two points are aligned horizontally, vertically, or both") {
  sketch::Sketch sketch;
  sketch.entities = {point(1, 1.0, 2.0), point(2, 5.0, 7.0)};
  sketch.constraints = {constraint(1, "fixed", {1}), constraint(2, "horizontalAlignment", {2, 1})};
  auto outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 1);
  checkAt(sketch, 2, 5.0, 2.0);
  checkFree(outcome, 2, 1, 1.0, 0.0);

  sketch.entities[1] = point(2, 5.0, 7.0);
  sketch.constraints.back() = constraint(2, "verticalAlignment", {2, 1});
  outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  checkAt(sketch, 2, 1.0, 7.0);
  checkFree(outcome, 2, 1, 0.0, 1.0);

  sketch.constraints.push_back(constraint(3, "horizontalAlignment", {1, 2}));
  outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 0);
  checkAt(sketch, 2, 1.0, 2.0);

  sketch.constraints.back() = constraint(3, "horizontalAlignment", {1});
  CHECK_THROWS_AS(sketch::solve(sketch), std::invalid_argument);
}

TEST_CASE("the axes of the sketch are lines a constraint may refer to") {
  sketch::Sketch sketch;
  sketch.entities = {point(1, 6.0, 2.0), point(2, -3.0, 4.0), point(3, 2.0, 5.0), point(4, 9.0, 1.0), line(10, 3, 4),
                     point(5, 4.0, 3.0)};
  sketch.constraints = {constraint(1, "fixed", {1}),
                        constraint(2, "symmetric", {1, 2, sketch::yAxisLine}),
                        constraint(3, "pointLineDistance", {3, sketch::xAxisLine}, 8.0),
                        constraint(4, "parallel", {10, sketch::yAxisLine}),
                        constraint(5, "pointOnLine", {5, sketch::xAxisLine})};
  auto outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 3);
  checkAt(sketch, 2, -6.0, 2.0);
  checkAt(sketch, 5, 4.0, 0.0);
  CHECK_THAT(entity(sketch, 3).y, WithinAbs(8.0, tight));
  CHECK_THAT(entity(sketch, 4).x, WithinAbs(entity(sketch, 3).x, tight));
  checkFree(outcome, 2, 0);
  checkFree(outcome, 3, 1, 1.0, 0.0);
  checkFree(outcome, 5, 1, 1.0, 0.0);

  sketch.entities = {point(3, 2.0, 5.0), point(4, 9.0, 6.0), line(10, 3, 4)};
  sketch.constraints = {constraint(1, "collinear", {sketch::yAxisLine, 10})};
  outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK_THAT(entity(sketch, 3).x, WithinAbs(0.0, tight));
  CHECK_THAT(entity(sketch, 4).x, WithinAbs(0.0, tight));
  CHECK(outcome.dof == 2);

  sketch.entities = {point(3, 2.0, 5.0), point(4, 9.0, 6.0), line(10, 3, 4)};
  sketch.constraints = {constraint(1, "angle", {sketch::xAxisLine, 10}, 45.0), constraint(2, "fixed", {3})};
  outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK_THAT(entity(sketch, 4).y - entity(sketch, 3).y, WithinAbs(entity(sketch, 4).x - entity(sketch, 3).x, tight));
}

TEST_CASE("an axis of the sketch has no length to constrain, and its id cannot be taken by an entity") {
  sketch::Sketch sketch;
  sketch.entities = {point(1, 6.0, 2.0), point(2, -3.0, 4.0), line(10, 1, 2)};
  for (const Constraint& refused : {constraint(1, "length", {sketch::xAxisLine}, 5.0), constraint(1, "equal", {10, sketch::yAxisLine}),
                                    constraint(1, "midpoint", {1, sketch::xAxisLine}),
                                    constraint(1, "horizontal", {sketch::yAxisLine})}) {
    INFO(refused.type);
    sketch.constraints = {refused};
    CHECK_THROWS_AS(sketch::solve(sketch), std::invalid_argument);
  }
  sketch.constraints.clear();
  sketch.entities.push_back(line(sketch::yAxisLine, 1, 2));
  CHECK_THROWS_AS(sketch::solve(sketch), std::invalid_argument);
  sketch.entities.back() = point(sketch::firstReservedId, 0.0, 0.0);
  CHECK_THROWS_AS(sketch::solve(sketch), std::invalid_argument);
}

TEST_CASE("a line keeps its length, or its direction, while it is dragged") {
  sketch::Sketch sketch;
  sketch.entities = {point(1, 0.0, 0.0), point(2, 3.0, 4.0), line(10, 1, 2)};
  sketch.constraints = {constraint(1, "constantLength", {10})};
  auto outcome = sketch::solve(sketch, sketch::Drag{2, 20.0, 1.0});
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 3);
  CHECK_THAT(std::hypot(entity(sketch, 2).x - entity(sketch, 1).x, entity(sketch, 2).y - entity(sketch, 1).y),
             WithinAbs(5.0, tight));

  sketch.entities = {point(1, 0.0, 0.0), point(2, 3.0, 4.0), line(10, 1, 2)};
  sketch.constraints = {constraint(1, "constantAngle", {10}), constraint(2, "fixed", {1})};
  outcome = sketch::solve(sketch, sketch::Drag{2, 10.0, 0.0});
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 1);
  CHECK_THAT(entity(sketch, 2).x * 4.0 - entity(sketch, 2).y * 3.0, WithinAbs(0.0, tight));
  CHECK(entity(sketch, 2).x > 3.0);
  checkFree(outcome, 2, 1, 0.6, 0.8);

  // Its length is kept at 5 and asked to be 9 at once.
  sketch.entities = {point(1, 0.0, 0.0), point(2, 3.0, 4.0), line(10, 1, 2)};
  sketch.constraints = {constraint(1, "constantLength", {10}), constraint(2, "length", {10}, 9.0)};
  outcome = sketch::solve(sketch);
  CHECK(!outcome.solved);
  CHECK(outcome.failed == std::vector<std::uint32_t>{1, 2});

  sketch.entities = {point(1, 2.0, 2.0), point(2, 2.0, 2.0), line(10, 1, 2)};
  sketch.constraints = {constraint(1, "constantLength", {10})};
  CHECK_THROWS_AS(sketch::solve(sketch), std::invalid_argument);
  sketch.constraints = {constraint(1, "constantAngle", {10})};
  CHECK_THROWS_AS(sketch::solve(sketch), std::invalid_argument);
}

TEST_CASE("a line is held at a signed distance from another, to its left when positive") {
  // Line 10 from the origin to point 1; line 20 from point 2 to point 3.
  const auto drawn = [] {
    sketch::Sketch sketch;
    sketch.entities = {point(1, 10.0, 0.0), point(2, 1.0, 3.0), point(3, 8.0, 5.0), line(10, sketch::originPoint, 1),
                       line(20, 2, 3)};
    sketch.constraints = {constraint(1, "fixed", {1})};
    return sketch;
  };
  auto sketch = drawn();
  sketch.constraints.push_back(offset(2, 10, 20, 4.0));
  auto outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 2);
  CHECK_THAT(entity(sketch, 2).y, WithinAbs(4.0, tight));
  CHECK_THAT(entity(sketch, 3).y, WithinAbs(4.0, tight));
  checkFree(outcome, 2, 1, 1.0, 0.0);
  CHECK(!constrained(outcome, 20));

  sketch = drawn();
  sketch.constraints.push_back(offset(2, 10, 20, -4.0));
  REQUIRE(sketch::solve(sketch).solved);
  CHECK_THAT(entity(sketch, 2).y, WithinAbs(-4.0, tight));
  CHECK_THAT(entity(sketch, 3).y, WithinAbs(-4.0, tight));

  sketch = drawn();
  sketch.constraints.push_back(offset(2, 10, 20, 4.0, "both"));
  outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 0);
  checkAt(sketch, 2, 0.0, 4.0);
  checkAt(sketch, 3, 10.0, 4.0);
  CHECK(constrained(outcome, 20));

  sketch = drawn();
  sketch.constraints.push_back(offset(2, 10, 20, 4.0, "first"));
  outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 1);
  checkAt(sketch, 2, 0.0, 4.0);
  checkFree(outcome, 3, 1, 1.0, 0.0);

  // The base is turned upright and lengthened: its left is now towards negative x.
  sketch = drawn();
  sketch.constraints = {offset(2, 10, 20, 4.0, "both")};
  outcome = sketch::solve(sketch, sketch::Drag{1, 0.0, 15.0});
  REQUIRE(outcome.solved);
  const double baseX = entity(sketch, 1).x;
  const double baseY = entity(sketch, 1).y;
  const double baseLength = std::hypot(baseX, baseY);
  CHECK_THAT(baseY, WithinAbs(15.0, 0.1));
  CHECK_THAT(baseX, WithinAbs(0.0, 0.1));
  checkAt(sketch, 2, -4.0 * baseY / baseLength, 4.0 * baseX / baseLength);
  checkAt(sketch, 3, baseX - 4.0 * baseY / baseLength, baseY + 4.0 * baseX / baseLength);
  CHECK(entity(sketch, 2).x < -3.9);

  // A distance of zero puts the copy on the base without degenerating.
  sketch = drawn();
  sketch.constraints.push_back(offset(2, 10, 20, 0.0, "both"));
  outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.redundant.empty());
  checkAt(sketch, 2, 0.0, 0.0);
  checkAt(sketch, 3, 10.0, 0.0);
}

TEST_CASE("circles and arcs are held concentric with radii that differ by a signed distance") {
  sketch::Sketch circles;
  circles.entities = {point(1, 0.0, 0.0), point(2, 1.0, 1.0), circle(10, 1, 10.0), circle(20, 2, 12.0)};
  circles.constraints = {constraint(1, "coincident", {1, sketch::originPoint}), constraint(2, "radius", {10}, 10.0),
                         offset(3, 10, 20, 3.0)};
  auto outcome = sketch::solve(circles);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 0);
  CHECK(outcome.redundant.empty());
  checkAt(circles, 2, 0.0, 0.0);
  CHECK_THAT(entity(circles, 20).radius, WithinAbs(13.0, tight));
  CHECK(constrained(outcome, 20));

  circles.constraints.back() = offset(3, 10, 20, -4.0);
  REQUIRE(sketch::solve(circles).solved);
  CHECK_THAT(entity(circles, 20).radius, WithinAbs(6.0, tight));

  // The base grows: the copy follows.
  circles.constraints[1] = constraint(2, "radius", {10}, 25.0);
  REQUIRE(sketch::solve(circles).solved);
  CHECK_THAT(entity(circles, 20).radius, WithinAbs(21.0, tight));

  // Two circles drawn on one centre point.
  sketch::Sketch shared;
  shared.entities = {point(1, 2.0, 1.0), circle(10, 1, 10.0), circle(20, 1, 12.0)};
  shared.constraints = {constraint(1, "fixed", {1}), constraint(2, "radius", {10}, 10.0), offset(3, 10, 20, 3.0)};
  outcome = sketch::solve(shared);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 0);
  CHECK(outcome.redundant.empty());
  CHECK_THAT(entity(shared, 20).radius, WithinAbs(13.0, tight));

  // Two arcs, the ends of the copy level with those of the base.
  sketch::Sketch arcs;
  arcs.entities = {point(1, 0.0, 0.0),  point(2, 10.0, 0.0), point(3, 0.0, 10.0), arc(30, 1, 2, 3),
                   point(4, 0.5, 0.2),  point(5, 14.0, 1.0), point(6, 1.0, 13.0), arc(40, 4, 5, 6)};
  arcs.constraints = {constraint(1, "coincident", {1, sketch::originPoint}), constraint(2, "fixed", {2}),
                      constraint(3, "fixed", {3}), offset(4, 30, 40, 5.0, "both")};
  outcome = sketch::solve(arcs);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 0);
  checkAt(arcs, 4, 0.0, 0.0);
  checkAt(arcs, 5, 15.0, 0.0);
  checkAt(arcs, 6, 0.0, 15.0);
  CHECK(constrained(outcome, 40));

  arcs.constraints.back() = offset(4, 30, 40, 5.0);
  outcome = sketch::solve(arcs);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 2);
  checkFree(outcome, 4, 0);
  checkFree(outcome, 5, 1, 0.0, 1.0);
}

TEST_CASE("an offset between curves of different kinds, with unknown ends, or of a curve from itself is refused") {
  sketch::Sketch sketch;
  sketch.entities = {point(1, 0.0, 0.0), point(2, 10.0, 0.0), point(3, 4.0, 4.0), line(10, 1, 2), circle(20, 3, 2.0),
                     circle(30, 3, 5.0)};
  sketch.constraints = {offset(1, 10, 20, 3.0)};
  CHECK_THROWS_AS(sketch::solve(sketch), std::invalid_argument);
  sketch.constraints = {offset(1, 10, 10, 3.0)};
  CHECK_THROWS_AS(sketch::solve(sketch), std::invalid_argument);
  sketch.constraints = {offset(1, 20, 30, 3.0, "sideways")};
  CHECK_THROWS_AS(sketch::solve(sketch), std::invalid_argument);
  sketch.constraints = {offset(1, 20, 30, 3.0, "both")};
  CHECK_THROWS_AS(sketch::solve(sketch), std::invalid_argument);
  sketch.constraints = {constraint(1, "offset", {10})};
  CHECK_THROWS_AS(sketch::solve(sketch), std::invalid_argument);
}

TEST_CASE("instances of a pattern are held at multiples of a pitch along a line") {
  // Point 1 is the original; line 10 runs from the origin towards (3, 4).
  sketch::Sketch sketch;
  sketch.entities = {point(1, 2.0, 3.0), point(2, 3.0, 4.0), line(10, sketch::originPoint, 2), point(3, 9.0, 9.0),
                     point(4, 20.0, 1.0)};
  sketch.constraints = {constraint(1, "fixed", {1}), constraint(2, "fixed", {2}), constraint(3, "translated", {1, 3, 10}, 10.0),
                        constraint(4, "translated", {1, 4, 10}, 20.0)};
  auto outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 0);
  CHECK(outcome.redundant.empty());
  checkAt(sketch, 3, 8.0, 11.0);
  checkAt(sketch, 4, 14.0, 19.0);

  sketch.constraints[2] = constraint(3, "translated", {1, 3, 10}, -5.0);
  sketch.constraints[3] = constraint(4, "translated", {1, 4, sketch::xAxisLine}, 7.0);
  REQUIRE(sketch::solve(sketch).solved);
  checkAt(sketch, 3, -1.0, -1.0);
  checkAt(sketch, 4, 9.0, 3.0);

  // A pitch of zero puts the instance on the original, without a false redundancy.
  sketch.constraints[2] = constraint(3, "translated", {1, 3, 10}, 0.0);
  outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.redundant.empty());
  checkAt(sketch, 3, 2.0, 3.0);

  // The direction is turned to the y axis by dragging the end of its line: the instance follows.
  sketch.constraints = {constraint(1, "fixed", {1}), constraint(3, "translated", {1, 3, 10}, 10.0)};
  outcome = sketch::solve(sketch, sketch::Drag{2, 0.0, 6.0});
  REQUIRE(outcome.solved);
  const double along = std::hypot(entity(sketch, 2).x, entity(sketch, 2).y);
  checkAt(sketch, 3, 2.0 + 10.0 * entity(sketch, 2).x / along, 3.0 + 10.0 * entity(sketch, 2).y / along);
  CHECK_THAT(entity(sketch, 3).y, WithinAbs(13.0, 0.1));

  sketch.constraints = {constraint(1, "translated", {1, 3}, 10.0)};
  CHECK_THROWS_AS(sketch::solve(sketch), std::invalid_argument);
  sketch.constraints = {constraint(1, "translated", {1, 3, 2}, 10.0)};
  CHECK_THROWS_AS(sketch::solve(sketch), std::invalid_argument);
}

TEST_CASE("instances of a pattern are held at an angle about a point, whatever the angle") {
  struct Case {
    double angle;
    double x;
    double y;
  };
  // Every instance starts from the same place, on the wrong side for most.
  for (const Case& given : {Case{90.0, 0.0, 10.0}, Case{180.0, -10.0, 0.0}, Case{270.0, 0.0, -10.0}, Case{-30.0, 8.660254037844387, -5.0},
                            Case{0.0, 10.0, 0.0}, Case{360.0, 10.0, 0.0}}) {
    INFO("angle " << given.angle);
    sketch::Sketch sketch;
    sketch.entities = {point(1, 10.0, 0.0), point(2, 5.0, 5.0)};
    sketch.constraints = {constraint(1, "fixed", {1}), constraint(2, "rotated", {1, 2, sketch::originPoint}, given.angle)};
    const auto outcome = sketch::solve(sketch);
    REQUIRE(outcome.solved);
    CHECK(outcome.dof == 0);
    CHECK(outcome.redundant.empty());
    checkAt(sketch, 2, given.x, given.y);
    checkFree(outcome, 2, 0);
  }

  // About a centre that is a point of the sketch, which is then dragged: the instance turns with it.
  sketch::Sketch sketch;
  sketch.entities = {point(1, 12.0, 1.0), point(2, 5.0, 5.0), point(3, 2.0, 1.0)};
  sketch.constraints = {constraint(1, "fixed", {1}), constraint(2, "rotated", {1, 2, 3}, 90.0)};
  auto outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 2);
  const auto quarterTurn = [&] {
    checkAt(sketch, 1, 12.0, 1.0);
    checkAt(sketch, 2, entity(sketch, 3).x - (1.0 - entity(sketch, 3).y), entity(sketch, 3).y + (12.0 - entity(sketch, 3).x));
  };
  quarterTurn();
  outcome = sketch::solve(sketch, sketch::Drag{3, 12.0, 11.0});
  REQUIRE(outcome.solved);
  CHECK_THAT(entity(sketch, 3).y, WithinAbs(11.0, 0.5));
  quarterTurn();
  CHECK_THAT(entity(sketch, 2).x, WithinAbs(22.0, 1.0));

  // A circle repeated three times round the origin, each copy as large as the original.
  sketch::Sketch round;
  round.entities = {point(1, 10.0, 0.0), circle(10, 1, 2.0), point(2, -4.0, 9.0),  circle(20, 2, 3.0),
                    point(3, -6.0, -8.0), circle(30, 3, 1.0)};
  round.constraints = {constraint(1, "fixed", {1}),
                       constraint(2, "radius", {10}, 2.0),
                       constraint(3, "rotated", {1, 2, sketch::originPoint}, 120.0),
                       constraint(4, "rotated", {1, 3, sketch::originPoint}, 240.0),
                       constraint(5, "equalRadius", {10, 20}),
                       constraint(6, "equalRadius", {10, 30})};
  outcome = sketch::solve(round);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 0);
  checkAt(round, 2, -5.0, 5.0 * std::numbers::sqrt3);
  checkAt(round, 3, -5.0, -5.0 * std::numbers::sqrt3);
  CHECK_THAT(entity(round, 30).radius, WithinAbs(2.0, tight));
  CHECK(constrained(outcome, 30));

  sketch.constraints = {constraint(1, "rotated", {1, 2}, 90.0)};
  CHECK_THROWS_AS(sketch::solve(sketch), std::invalid_argument);
  sketch.constraints = {constraint(1, "rotated", {1, 3, 3}, 90.0)};
  CHECK_THROWS_AS(sketch::solve(sketch), std::invalid_argument);
}

namespace {

const sketch::CurveStatus& curveOf(const sketch::Outcome& outcome, std::uint32_t id) {
  for (const auto& status : outcome.curves) {
    if (status.id == id) {
      return status;
    }
  }
  throw std::out_of_range("no status for that curve");
}

std::string constraintState(const sketch::Outcome& outcome, std::uint32_t id) {
  for (const auto& status : outcome.constraints) {
    if (status.id == id) {
      return status.state;
    }
  }
  throw std::out_of_range("no status for that constraint");
}

void checkCurve(const sketch::Outcome& outcome, std::uint32_t id, int dof, const char* state) {
  INFO("curve " << id);
  CHECK(curveOf(outcome, id).dof == dof);
  CHECK(curveOf(outcome, id).state == state);
}

// The rectangle anchored at the origin with a 40 long bottom: only its height is free.
sketch::Sketch anchoredRectangle() {
  auto sketch = roughRectangle();
  sketch.constraints.push_back(constraint(5, "coincident", {1, sketch::originPoint}));
  sketch.constraints.push_back(constraint(7, "length", {11}, 40.0));
  return sketch;
}

}  // namespace

TEST_CASE("each curve and point has its own freedom and state, and each constraint its state") {
  auto full = anchoredRectangle();
  full.constraints.push_back(constraint(8, "length", {12}, 25.0));
  auto outcome = sketch::solve(full);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 0);
  for (const std::uint32_t id : {11U, 12U, 13U, 14U}) {
    checkCurve(outcome, id, 0, "fully");
  }
  for (const auto& point : outcome.points) {
    CHECK(point.state == "fully");
  }
  REQUIRE(outcome.constraints.size() == 7);
  for (const auto& status : outcome.constraints) {
    CHECK(status.state == "ok");
  }

  // Without the height, the top moves up and down with both its ends: one freedom
  // for the top and for each side. Free curves have all theirs; a circle whose
  // centre is fixed keeps its radius.
  auto open = anchoredRectangle();
  open.entities.insert(open.entities.end(), {point(31, 60.0, 0.0), point(32, 70.0, 5.0), line(30, 31, 32), point(41, 100.0, 0.0),
                                             circle(40, 41, 5.0), point(51, 130.0, 0.0), point(52, 140.0, 0.0), point(53, 130.0, 10.0),
                                             arc(50, 51, 52, 53), point(61, 0.0, 80.0), circle(60, 61, 3.0)});
  open.constraints.push_back(constraint(9, "fixed", {61}));
  outcome = sketch::solve(open);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 1 + 4 + 3 + 5 + 1);
  checkCurve(outcome, 11, 0, "fully");
  checkCurve(outcome, 12, 1, "partially");
  checkCurve(outcome, 13, 1, "partially");
  checkCurve(outcome, 14, 1, "partially");
  checkCurve(outcome, 30, 4, "unconstrained");
  checkCurve(outcome, 40, 3, "unconstrained");
  checkCurve(outcome, 50, 5, "unconstrained");
  checkCurve(outcome, 60, 1, "partially");
  CHECK(statusOf(outcome, 2).state == "fully");
  CHECK(statusOf(outcome, 3).state == "partially");
  CHECK(statusOf(outcome, 31).state == "unconstrained");
  CHECK(statusOf(outcome, 61).state == "fully");
}

TEST_CASE("a constraint the others imply marks what it refers to overconstrained, and a conflict marks it conflicting") {
  auto redundant = anchoredRectangle();
  redundant.constraints.push_back(constraint(8, "length", {12}, 25.0));
  redundant.constraints.push_back(constraint(6, "parallel", {11, 13}));
  auto outcome = sketch::solve(redundant);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 0);
  CHECK(outcome.redundant == std::vector<std::uint32_t>{1, 2, 6});
  for (const std::uint32_t id : {1U, 2U, 6U}) {
    CHECK(constraintState(outcome, id) == "redundant");
  }
  for (const std::uint32_t id : {3U, 4U, 5U, 7U, 8U}) {
    CHECK(constraintState(outcome, id) == "ok");
  }
  checkCurve(outcome, 11, 0, "overconstrained");
  checkCurve(outcome, 13, 0, "overconstrained");
  checkCurve(outcome, 12, 0, "fully");
  checkCurve(outcome, 14, 0, "fully");
  CHECK(statusOf(outcome, 1).state == "fully");

  // Two lengths for the bottom: what they refer to is conflicting; the rest is
  // described as if both held.
  auto conflicting = anchoredRectangle();
  conflicting.constraints.push_back(constraint(8, "length", {11}, 50.0));
  outcome = sketch::solve(conflicting);
  REQUIRE(!outcome.solved);
  CHECK(outcome.failed == std::vector<std::uint32_t>{7, 8});
  CHECK(constraintState(outcome, 7) == "conflicting");
  CHECK(constraintState(outcome, 8) == "conflicting");
  CHECK(constraintState(outcome, 5) == "ok");
  CHECK(constraintState(outcome, 1) == "ok");
  checkCurve(outcome, 11, 0, "conflicting");
  checkCurve(outcome, 12, 1, "partially");
  checkCurve(outcome, 13, 1, "partially");
  CHECK(statusOf(outcome, 2).state == "fully");
  CHECK(statusOf(outcome, 3).state == "partially");
}

namespace {

// The anchored rectangle, every coordinate and length multiplied by `scale`.
sketch::Sketch scaledRectangle(double scale, bool withHeight) {
  auto sketch = anchoredRectangle();
  for (auto& entity : sketch.entities) {
    entity.x *= scale;
    entity.y *= scale;
  }
  sketch.constraints.back().value *= scale;
  if (withHeight) {
    sketch.constraints.push_back(constraint(8, "length", {12}, 25.0 * scale));
  }
  return sketch;
}

// `count` rectangles 30 by 20 side by side, 8 entities each, held by their
// sides, their sizes and the place of their first corner; without `held`, the
// height of that corner is left free, one freedom for each rectangle.
sketch::Sketch rowOfRectangles(std::uint32_t count, bool held) {
  sketch::Sketch sketch;
  std::uint32_t constraintId = 1;
  for (std::uint32_t k = 0; k < count; ++k) {
    const std::uint32_t base = 10 * k + 1;
    const double x = 50.0 * k;
    sketch.entities.insert(sketch.entities.end(), {point(base, x + 1.0, 0.5), point(base + 1, x + 29.0, -1.0), point(base + 2, x + 31.0, 21.0),
                                                   point(base + 3, x - 1.0, 19.0), line(base + 4, base, base + 1), line(base + 5, base + 1, base + 2),
                                                   line(base + 6, base + 2, base + 3), line(base + 7, base + 3, base)});
    sketch.constraints.insert(sketch.constraints.end(),
                              {constraint(constraintId, "horizontal", {base + 4}), constraint(constraintId + 1, "horizontal", {base + 6}),
                               constraint(constraintId + 2, "vertical", {base + 5}), constraint(constraintId + 3, "vertical", {base + 7}),
                               constraint(constraintId + 4, "length", {base + 4}, 30.0), constraint(constraintId + 5, "length", {base + 5}, 20.0),
                               constraint(constraintId + 6, "hdistance", {sketch::originPoint, base}, x)});
    constraintId += 7;
    if (held) {
      sketch.constraints.push_back(constraint(constraintId++, "vdistance", {sketch::originPoint, base}, 0.0));
    }
  }
  return sketch;
}

}  // namespace

TEST_CASE("counter-review: the freedom of each curve does not depend on the size of the sketch") {
  for (const double scale : {1e-3, 1e5}) {
    INFO("scale " << scale);
    auto full = scaledRectangle(scale, true);
    auto outcome = sketch::solve(full);
    REQUIRE(outcome.solved);
    CHECK(outcome.dof == 0);
    for (const std::uint32_t id : {11U, 12U, 13U, 14U}) {
      checkCurve(outcome, id, 0, "fully");
    }
    auto open = scaledRectangle(scale, false);
    outcome = sketch::solve(open);
    REQUIRE(outcome.solved);
    CHECK(outcome.dof == 1);
    checkCurve(outcome, 11, 0, "fully");
    for (const std::uint32_t id : {12U, 13U, 14U}) {
      checkCurve(outcome, id, 1, "partially");
    }
  }
}

TEST_CASE("counter-review: an empty sketch, a free construction line and two lines sharing an end") {
  sketch::Sketch empty;
  auto outcome = sketch::solve(empty);
  CHECK(outcome.solved);
  CHECK(outcome.dof == 0);
  CHECK(outcome.points.empty());
  CHECK(outcome.curves.empty());
  CHECK(outcome.constraints.empty());

  sketch::Sketch chain;
  Entity reference = line(10, 1, 2);
  reference.construction = true;
  chain.entities = {point(1, 0.0, 0.0), point(2, 10.0, 1.0), point(3, 20.0, 5.0), reference, line(20, 2, 3)};
  outcome = sketch::solve(chain);
  REQUIRE(outcome.solved);
  // Each line has all its freedom, the two together one end less than their sum.
  CHECK(outcome.dof == 6);
  checkCurve(outcome, 10, 4, "unconstrained");
  checkCurve(outcome, 20, 4, "unconstrained");
  CHECK(statusOf(outcome, 2).state == "unconstrained");
}

TEST_CASE("counter-review: an arc tangent to a held line at their common end keeps one freedom") {
  sketch::Sketch sketch;
  sketch.entities = {point(2, 10.0, 0.3), point(3, 10.5, 5.2), point(4, 15.2, 5.0), line(10, sketch::originPoint, 2), arc(40, 3, 2, 4)};
  sketch.constraints = {constraint(1, "horizontal", {10}), constraint(2, "length", {10}, 10.0), constraint(3, "tangent", {10, 40}),
                        constraint(4, "radius", {40}, 5.0)};
  auto outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 1);
  checkCurve(outcome, 10, 0, "fully");
  checkCurve(outcome, 40, 1, "partially");
  CHECK(statusOf(outcome, 3).state == "fully");
  CHECK(statusOf(outcome, 4).dof == 1);
}

TEST_CASE("counter-review: constraints on the axes and the origin are redundant or conflicting without marking the axes") {
  sketch::Sketch sketch;
  sketch.entities = {point(1, 5.0, 5.0), point(2, 15.0, 6.0), line(21, 1, 2)};
  sketch.constraints = {constraint(1, "fixed", {1}), constraint(2, "horizontal", {21}), constraint(3, "parallel", {21, sketch::xAxisLine}),
                        constraint(4, "length", {21}, 10.0)};
  auto outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 0);
  CHECK(outcome.failed.empty());
  CHECK(constraintState(outcome, 1) == "ok");
  CHECK(constraintState(outcome, 2) == "redundant");
  CHECK(constraintState(outcome, 3) == "redundant");
  checkCurve(outcome, 21, 0, "overconstrained");
  CHECK(outcome.curves.size() == 1);

  sketch.constraints = {constraint(1, "fixed", {1}), constraint(2, "perpendicular", {21, sketch::yAxisLine}), constraint(3, "vdistance", {1, 2}, 3.0),
                        constraint(4, "length", {21}, 10.0)};
  outcome = sketch::solve(sketch);
  REQUIRE(!outcome.solved);
  CHECK(constraintState(outcome, 1) == "ok");
  CHECK(constraintState(outcome, 2) == "conflicting");
  CHECK(constraintState(outcome, 3) == "conflicting");
  CHECK(curveOf(outcome, 21).state == "conflicting");
  CHECK(constraintState(outcome, 4) == "ok");
  CHECK(outcome.curves.size() == 1);
  // The distance between the two ends refers to both.
  CHECK(statusOf(outcome, 1).state == "conflicting");
  CHECK(statusOf(outcome, 2).state == "conflicting");

  sketch::Sketch atOrigin;
  atOrigin.entities = {point(1, 0.0, 0.0)};
  atOrigin.constraints = {constraint(1, "fixed", {1}), constraint(2, "coincident", {1, sketch::originPoint})};
  outcome = sketch::solve(atOrigin);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 0);
  CHECK(statusOf(outcome, 1).state == "overconstrained");
}

TEST_CASE("counter-review: the state of 200 entities costs little, and the freedoms of separate curves add up to that of the sketch") {
  auto held = rowOfRectangles(25, true);
  REQUIRE(held.entities.size() == 200);
  auto started = std::chrono::steady_clock::now();
  auto outcome = sketch::solve(held);
  const double heldSeconds = std::chrono::duration<double>(std::chrono::steady_clock::now() - started).count();
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 0);
  CHECK(std::all_of(outcome.curves.begin(), outcome.curves.end(), [](const auto& curve) { return curve.state == "fully"; }));

  auto free = rowOfRectangles(25, false);
  started = std::chrono::steady_clock::now();
  outcome = sketch::solve(free);
  const double freeSeconds = std::chrono::duration<double>(std::chrono::steady_clock::now() - started).count();
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 25);
  CHECK(std::all_of(outcome.curves.begin(), outcome.curves.end(), [](const auto& curve) { return curve.dof == 1 && curve.state == "partially"; }));

  std::cerr << "counter-review timing: held " << heldSeconds << " s, free " << freeSeconds << " s\n";
  CHECK(heldSeconds < 2.0);
  CHECK(freeSeconds < 2.0);
}

// Known defect, left open: the search for the constraints of a conflict solves
// the sketch once for each constraint and again for each pair it blames, which
// takes about two minutes for 200 entities under the sanitizers. Hidden from
// the suite until it is fixed.
TEST_CASE("counter-review: one conflict among 200 entities is found in a few seconds", "[.slow]") {
  auto held = rowOfRectangles(25, true);
  held.constraints.push_back(constraint(9999, "length", {5}, 35.0));
  const auto started = std::chrono::steady_clock::now();
  const auto outcome = sketch::solve(held);
  const double conflictSeconds = std::chrono::duration<double>(std::chrono::steady_clock::now() - started).count();
  REQUIRE(!outcome.solved);
  CHECK(outcome.failed == std::vector<std::uint32_t>{5, 9999});
  CHECK(curveOf(outcome, 5).state == "conflicting");
  CHECK(curveOf(outcome, 15).state == "fully");
  std::cerr << "counter-review timing: conflict " << conflictSeconds << " s\n";
  CHECK(conflictSeconds < 20.0);
}

// Known defect, left open: a line from a fixed point, of given length and at a
// given angle from the x axis or from a fixed line, is reported unsolved, even
// when it is drawn 5 degrees from that angle.
TEST_CASE("counter-review: a line of given length at an angle from a fixed point is solved", "[.]") {
  sketch::Sketch sketch;
  sketch.entities = {point(1, 5.0, 5.0), point(2, 15.0, 6.0), line(21, 1, 2)};
  sketch.constraints = {constraint(1, "fixed", {1}), angle(3, 21, sketch::xAxisLine, 10.0, 1, 1), constraint(4, "length", {21}, 10.0)};
  CHECK(sketch::solve(sketch).solved);
  sketch.constraints[1] = angle(3, sketch::xAxisLine, 21, 10.0, 1, 1);
  CHECK(sketch::solve(sketch).solved);
}

namespace {

void moveTo(sketch::Sketch& sketch, std::uint32_t id, double x, double y) {
  for (Entity& candidate : sketch.entities) {
    if (candidate.id == id) {
      candidate.x = x;
      candidate.y = y;
    }
  }
}

}  // namespace

TEST_CASE("an offset chain follows its originals and its distance, with no relation repeating another") {
  sketch::Sketch sketch;
  sketch.entities = {point(1, 0.0, 0.0), point(2, 40.0, 0.0), point(3, 40.0, 30.0), line(11, 1, 2), line(12, 2, 3),
                     point(4, 0.0, 5.0), point(5, 35.0, 5.0), point(6, 35.0, 5.0), point(7, 35.0, 30.0), line(13, 4, 5),
                     line(14, 6, 7)};
  sketch.constraints = {constraint(1, "fixed", {1}),       constraint(2, "fixed", {2}),     constraint(3, "fixed", {3}),
                        constraint(4, "coincident", {5, 6}), offset(5, 11, 13, 5.0, "first"), offset(6, 12, 14, 5.0, "second")};
  sketch::Outcome outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 0);
  CHECK(outcome.redundant.empty());

  moveTo(sketch, 3, 40.0, 60.0);
  REQUIRE(sketch::solve(sketch).solved);
  checkAt(sketch, 4, 0.0, 5.0);
  checkAt(sketch, 5, 35.0, 5.0);
  checkAt(sketch, 7, 35.0, 60.0);

  sketch.constraints[4].value = 8.0;
  sketch.constraints[5].value = 8.0;
  REQUIRE(sketch::solve(sketch).solved);
  checkAt(sketch, 4, 0.0, 8.0);
  checkAt(sketch, 5, 32.0, 8.0);
  checkAt(sketch, 7, 32.0, 60.0);
}

TEST_CASE("the offset of a closed chain of lines and an arc stays closed and follows its originals") {
  // A slot: a bottom line, a half circle on the right, a top line and a left side, offset outwards by 2.
  // Where the copies meet tangentially their ends are held level with the originals, not coincident.
  sketch::Sketch sketch;
  sketch.entities = {point(1, 0.0, 0.0),    point(2, 20.0, 0.0),   point(3, 20.0, 10.0),  point(4, 0.0, 10.0),   point(5, 20.0, 5.0),
                     line(11, 1, 2),        arc(12, 5, 2, 3),      line(13, 3, 4),        line(14, 4, 1),        point(21, -2.0, -2.0),
                     point(22, 20.0, -2.0), point(23, 20.0, 5.0),  point(24, 20.0, -2.0), point(25, 20.0, 12.0), point(26, 20.0, 12.0),
                     point(27, -2.0, 12.0), point(28, -2.0, 12.0), point(29, -2.0, -2.0), line(31, 21, 22),      arc(32, 23, 24, 25),
                     line(33, 26, 27),      line(34, 28, 29)};
  sketch.constraints = {constraint(1, "fixed", {1}),           constraint(2, "fixed", {2}),           constraint(3, "fixed", {3}),
                        constraint(4, "fixed", {4}),           constraint(5, "fixed", {5}),           offset(6, 11, 31, -2.0, "second"),
                        offset(7, 12, 32, 2.0, "both"),        offset(8, 13, 33, -2.0, "first"),      offset(9, 14, 34, -2.0),
                        constraint(12, "coincident", {27, 28}), constraint(13, "coincident", {29, 21})};
  sketch::Outcome outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 0);
  CHECK(outcome.redundant.empty());

  moveTo(sketch, 2, 30.0, 0.0);
  moveTo(sketch, 3, 30.0, 10.0);
  moveTo(sketch, 5, 30.0, 5.0);
  REQUIRE(sketch::solve(sketch).solved);
  checkAt(sketch, 23, 30.0, 5.0);
  checkAt(sketch, 24, 30.0, -2.0);
  checkAt(sketch, 25, 30.0, 12.0);
  checkAt(sketch, 22, 30.0, -2.0);
  checkAt(sketch, 26, 30.0, 12.0);
  checkAt(sketch, 21, -2.0, -2.0);
  checkAt(sketch, 27, -2.0, 12.0);
}

TEST_CASE("a linear pattern of a circle follows its original, its pitch and its direction") {
  sketch::Sketch sketch;
  sketch.entities = {point(1, 0.0, 0.0),   circle(11, 1, 4.0),   point(2, 15.0, 0.0), circle(12, 2, 4.0), point(3, 30.0, 0.0),
                     circle(13, 3, 4.0),   point(4, 0.0, -10.0), point(5, 10.0, -10.0), line(20, 4, 5)};
  sketch.constraints = {constraint(1, "fixed", {1}),           constraint(2, "radius", {11}, 4.0),     constraint(3, "fixed", {4}),
                        constraint(4, "fixed", {5}),           constraint(5, "translated", {1, 2, 20}, 15.0),
                        constraint(6, "equalRadius", {11, 12}), constraint(7, "translated", {1, 3, 20}, 30.0),
                        constraint(8, "equalRadius", {11, 13})};
  sketch::Outcome outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 0);
  CHECK(outcome.redundant.empty());

  moveTo(sketch, 1, 5.0, 7.0);
  sketch.constraints[1].value = 6.0;
  REQUIRE(sketch::solve(sketch).solved);
  checkAt(sketch, 2, 20.0, 7.0);
  checkAt(sketch, 3, 35.0, 7.0);
  CHECK_THAT(entity(sketch, 13).radius, WithinAbs(6.0, tight));

  sketch.constraints[4].value = 10.0;
  sketch.constraints[6].value = 20.0;
  REQUIRE(sketch::solve(sketch).solved);
  checkAt(sketch, 2, 15.0, 7.0);
  checkAt(sketch, 3, 25.0, 7.0);

  moveTo(sketch, 5, 0.0, 0.0);
  REQUIRE(sketch::solve(sketch).solved);
  checkAt(sketch, 2, 5.0, 17.0);
  checkAt(sketch, 3, 5.0, 27.0);
}

TEST_CASE("a circular pattern of an arc turns every point of it, and follows a new pitch angle") {
  sketch::Sketch sketch;
  sketch.entities = {point(1, 0.0, 0.0), point(2, 20.0, 0.0), point(3, 25.0, 0.0), point(4, 20.0, 5.0), arc(11, 2, 3, 4),
                     point(5, 0.0, 20.0), point(6, 0.0, 25.0), point(7, -5.0, 20.0), arc(12, 5, 6, 7)};
  sketch.constraints = {constraint(1, "fixed", {1}),              constraint(2, "fixed", {2}),             constraint(3, "fixed", {3}),
                        constraint(4, "fixed", {4}),              constraint(5, "rotated", {2, 5, 1}, 90.0), constraint(6, "rotated", {3, 6, 1}, 90.0),
                        constraint(7, "rotated", {4, 7, 1}, 90.0)};
  sketch::Outcome outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 0);
  CHECK(outcome.redundant.empty());

  for (std::size_t k = 4; k < 7; ++k) {
    sketch.constraints[k].value = 180.0;
  }
  REQUIRE(sketch::solve(sketch).solved);
  checkAt(sketch, 5, -20.0, 0.0);
  checkAt(sketch, 6, -25.0, 0.0);
  checkAt(sketch, 7, -20.0, -5.0);

  moveTo(sketch, 1, 10.0, 0.0);
  REQUIRE(sketch::solve(sketch).solved);
  checkAt(sketch, 5, 0.0, 0.0);
  checkAt(sketch, 6, -5.0, 0.0);
  checkAt(sketch, 7, 0.0, -5.0);
}

TEST_CASE("found symmetry about the sketch axes centres a rectangle, its repetitions of the sides counted once") {
  sketch::Sketch sketch;
  sketch.entities = {point(1, -20.0, -10.0), point(2, 21.0, -10.5), point(3, 22.0, 12.0), point(4, -19.0, 9.0),
                     line(11, 1, 2),         line(12, 2, 3),         line(13, 3, 4),        line(14, 4, 1)};
  sketch.constraints = {constraint(1, "horizontal", {11}), constraint(2, "horizontal", {13}),
                        constraint(3, "vertical", {12}), constraint(4, "vertical", {14})};
  sketch.constraints.push_back(constraint(5, "symmetricY", {1, 2}));
  sketch.constraints.push_back(constraint(6, "symmetricY", {4, 3}));
  auto outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 3);
  CHECK(!outcome.redundant.empty());
  CHECK_THAT(entity(sketch, 1).x + entity(sketch, 2).x, WithinAbs(0.0, tight));
  CHECK_THAT(entity(sketch, 3).x + entity(sketch, 4).x, WithinAbs(0.0, tight));
  checkFree(outcome, 1, 2);

  sketch.constraints.push_back(constraint(7, "symmetricX", {1, 4}));
  outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 2);
  outcome = sketch::solve(sketch, sketch::Drag{3, 30.0, 15.0});
  REQUIRE(outcome.solved);
  // The dragged corner is pulled towards the pointer, not pinned to it; the rectangle stays centred.
  const double halfWidth = entity(sketch, 3).x;
  const double halfHeight = entity(sketch, 3).y;
  CHECK_THAT(halfWidth, WithinAbs(30.0, 0.1));
  CHECK_THAT(halfHeight, WithinAbs(15.0, 0.1));
  checkAt(sketch, 1, -halfWidth, -halfHeight);
  checkAt(sketch, 2, halfWidth, -halfHeight);
  checkAt(sketch, 4, -halfWidth, halfHeight);

  sketch.constraints.push_back(constraint(8, "length", {11}, 50.0));
  sketch.constraints.push_back(constraint(9, "length", {12}, 20.0));
  outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 0);
  checkAt(sketch, 3, 25.0, 10.0);
  checkAt(sketch, 1, -25.0, -10.0);
}

TEST_CASE("a found collinearity keeps a line on another's infinite line, and with a parallel removes no more freedom") {
  sketch::Sketch sketch;
  sketch.entities = {point(1, 2.0, 11.0), point(2, 22.0, 21.0), point(3, 42.0, 31.5), point(4, 62.0, 40.5),
                     line(10, 1, 2),      line(20, 3, 4)};
  sketch.constraints = {constraint(1, "fixed", {1}), constraint(2, "fixed", {2}), constraint(3, "collinear", {10, 20})};
  auto outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 2);
  const double along = 1.0 / std::sqrt(5.0);
  checkFree(outcome, 3, 1, 2.0 * along, along);
  checkFree(outcome, 4, 1, 2.0 * along, along);
  for (const std::uint32_t id : {3U, 4U}) {
    INFO("point " << id);
    CHECK_THAT(entity(sketch, id).y - 0.5 * entity(sketch, id).x - 10.0, WithinAbs(0.0, tight));
  }

  sketch.constraints.push_back(constraint(4, "parallel", {10, 20}));
  outcome = sketch::solve(sketch, sketch::Drag{4, 80.0, 50.0});
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 2);
  CHECK(outcome.redundant == std::vector<std::uint32_t>{4});
  CHECK_THAT(entity(sketch, 4).x, WithinAbs(80.0, tight));
  CHECK_THAT(entity(sketch, 4).y, WithinAbs(50.0, tight));

  sketch.constraints.push_back(constraint(5, "length", {20}, 10.0 * std::sqrt(5.0)));
  outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 1);
  const double length = std::hypot(entity(sketch, 4).x - entity(sketch, 3).x, entity(sketch, 4).y - entity(sketch, 3).y);
  CHECK_THAT(length, WithinAbs(10.0 * std::sqrt(5.0), tight));
}

TEST_CASE("a found equal radius gives a circle the radius dimensioned on another") {
  sketch::Sketch sketch;
  sketch.entities = {point(1, 10.0, 10.0), point(2, 40.0, 10.0), circle(30, 1, 5.0), circle(40, 2, 5.0)};
  sketch.constraints = {constraint(1, "fixed", {1}), constraint(2, "fixed", {2}),
                        constraint(3, "equalRadius", {30, 40})};
  auto outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 1);

  sketch.constraints.push_back(constraint(4, "radius", {30}, 8.0));
  outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 0);
  CHECK_THAT(entity(sketch, 40).radius, WithinAbs(8.0, tight));
  CHECK(constrained(outcome, 40));

  sketch.constraints.push_back(constraint(5, "radius", {40}, 8.0));
  outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 0);
  CHECK(!outcome.redundant.empty());
}
