// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <numbers>
#include <stdexcept>
#include <vector>

#include <catch2/catch_test_macros.hpp>
#include <catch2/matchers/catch_matchers_floating_point.hpp>

#include "sketch/sketch.hpp"

using Catch::Matchers::WithinAbs;
using sketch::Constraint;
using sketch::Entity;

namespace {

Entity point(std::uint32_t id, double x, double y) { return {.id = id, .type = "point", .x = x, .y = y}; }
Entity line(std::uint32_t id, std::uint32_t p1, std::uint32_t p2) { return {.id = id, .type = "line", .p1 = p1, .p2 = p2}; }

const Entity& entity(const sketch::Sketch& sketch, std::uint32_t id) {
  for (const Entity& candidate : sketch.entities) {
    if (candidate.id == id) {
      return candidate;
    }
  }
  throw std::out_of_range("no such entity");
}

// A roughly drawn quadrilateral: points 1 to 4, lines 11 (bottom), 12 (right),
// 13 (top), 14 (left).
sketch::Sketch roughRectangle() {
  sketch::Sketch sketch;
  sketch.entities = {point(1, 1.0, 0.5),   point(2, 38.0, -2.0), point(3, 41.0, 22.0), point(4, -1.0, 19.0),
                     line(11, 1, 2),       line(12, 2, 3),       line(13, 3, 4),       line(14, 4, 1)};
  sketch.constraints = {{1, "horizontal", {11}, 0.0}, {2, "horizontal", {13}, 0.0},
                        {3, "vertical", {12}, 0.0},   {4, "vertical", {14}, 0.0}};
  return sketch;
}

Entity circle(std::uint32_t id, std::uint32_t center, double radius) {
  return {.id = id, .type = "circle", .center = center, .radius = radius};
}
Entity arc(std::uint32_t id, std::uint32_t center, std::uint32_t p1, std::uint32_t p2) {
  return {.id = id, .type = "arc", .p1 = p1, .p2 = p2, .center = center};
}

double distance(const sketch::Sketch& sketch, std::uint32_t a, std::uint32_t b) {
  return std::hypot(entity(sketch, a).x - entity(sketch, b).x, entity(sketch, a).y - entity(sketch, b).y);
}

// Distance from a point to the infinite line through two others.
double offLine(const sketch::Sketch& sketch, std::uint32_t p, std::uint32_t a, std::uint32_t b) {
  const double dx = entity(sketch, b).x - entity(sketch, a).x;
  const double dy = entity(sketch, b).y - entity(sketch, a).y;
  return std::abs(dx * (entity(sketch, p).y - entity(sketch, a).y) - dy * (entity(sketch, p).x - entity(sketch, a).x)) /
         std::hypot(dx, dy);
}

bool contains(const std::vector<std::uint32_t>& ids, std::uint32_t id) {
  return std::find(ids.begin(), ids.end(), id) != ids.end();
}

}  // namespace

TEST_CASE("geometric constraints square up a rough rectangle and leave it free to move and resize") {
  auto sketch = roughRectangle();
  const auto outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 4);
  CHECK_THAT(entity(sketch, 1).y, WithinAbs(entity(sketch, 2).y, 1e-9));
  CHECK_THAT(entity(sketch, 2).x, WithinAbs(entity(sketch, 3).x, 1e-9));
}

TEST_CASE("dimensions and an anchor to the origin fully define the rectangle") {
  auto sketch = roughRectangle();
  sketch.constraints.push_back({5, "coincident", {1, sketch::originPoint}, 0.0});
  sketch.constraints.push_back({6, "length", {11}, 40.0});
  sketch.constraints.push_back({7, "length", {12}, 25.0});
  const auto outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 0);
  CHECK_THAT(entity(sketch, 3).x, WithinAbs(40.0, 1e-9));
  CHECK_THAT(entity(sketch, 3).y, WithinAbs(25.0, 1e-9));
  CHECK_THAT(entity(sketch, 4).x, WithinAbs(0.0, 1e-9));
}

TEST_CASE("contradictory dimensions are reported, blamed, and leave the sketch untouched") {
  auto sketch = roughRectangle();
  sketch.constraints.push_back({6, "length", {11}, 40.0});
  sketch.constraints.push_back({7, "length", {13}, 55.0});
  const auto outcome = sketch::solve(sketch);
  CHECK(!outcome.solved);
  CHECK(!outcome.failed.empty());
  CHECK(entity(sketch, 2).x == 38.0);
}

TEST_CASE("a dragged point goes to the cursor as far as the constraints allow") {
  auto sketch = roughRectangle();
  REQUIRE(sketch::solve(sketch).solved);
  const auto outcome = sketch::solve(sketch, sketch::Drag{3, 60.0, 30.0});
  REQUIRE(outcome.solved);
  CHECK_THAT(entity(sketch, 3).x, WithinAbs(60.0, 1e-6));
  CHECK_THAT(entity(sketch, 3).y, WithinAbs(30.0, 1e-6));
  CHECK_THAT(entity(sketch, 2).x, WithinAbs(60.0, 1e-6));
}

TEST_CASE("signed dimensions keep geometry on the side it was drawn") {
  sketch::Sketch sketch;
  sketch.entities = {point(1, -30.0, -8.0), point(2, 10.0, 0.0), point(3, 50.0, 0.0), line(11, 2, 3)};
  sketch.constraints = {{1, "hdistance", {sketch::originPoint, 1}, 20.0},
                        {2, "vdistance", {sketch::originPoint, 1}, 5.0},
                        {3, "fixed", {2}, 0.0},
                        {4, "fixed", {3}, 0.0}};
  REQUIRE(sketch::solve(sketch).solved);
  CHECK_THAT(entity(sketch, 1).x, WithinAbs(-20.0, 1e-9));
  CHECK_THAT(entity(sketch, 1).y, WithinAbs(-5.0, 1e-9));

  sketch.constraints = {{3, "fixed", {2}, 0.0}, {4, "fixed", {3}, 0.0}, {5, "pointLineDistance", {1, 11}, 12.0}};
  REQUIRE(sketch::solve(sketch).solved);
  CHECK_THAT(entity(sketch, 1).y, WithinAbs(-12.0, 1e-9));
}

TEST_CASE("a circle is sized by its diameter and located by its centre") {
  sketch::Sketch sketch;
  sketch.entities = {point(1, 3.0, 4.0), {.id = 10, .type = "circle", .center = 1, .radius = 7.0}};
  sketch.constraints = {{1, "diameter", {10}, 30.0}, {2, "coincident", {1, sketch::originPoint}, 0.0}};
  const auto outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 0);
  CHECK_THAT(entity(sketch, 10).radius, WithinAbs(15.0, 1e-9));
  CHECK_THAT(entity(sketch, 1).x, WithinAbs(0.0, 1e-9));
}

TEST_CASE("a line stays tangent to the arc it runs into") {
  sketch::Sketch sketch;
  // A line arriving at the start of a quarter arc, drawn slightly off tangent.
  sketch.entities = {point(1, -20.0, 1.0), point(2, 0.0, 0.0), point(3, 10.0, 10.0), point(4, 0.0, 10.0),
                     line(11, 1, 2),       {.id = 12, .type = "arc", .p1 = 2, .p2 = 3, .center = 4}};
  sketch.constraints = {{1, "tangent", {11, 12}, 0.0}, {2, "fixed", {2}, 0.0}, {3, "fixed", {4}, 0.0}};
  REQUIRE(sketch::solve(sketch).solved);
  CHECK_THAT(entity(sketch, 1).y, WithinAbs(0.0, 1e-6));
}

TEST_CASE("a constraint on something that does not exist is refused") {
  auto sketch = roughRectangle();
  sketch.constraints.push_back({9, "horizontal", {99}, 0.0});
  CHECK_THROWS_AS(sketch::solve(sketch), std::invalid_argument);
  sketch.constraints.back() = {9, "wobbly", {11}, 0.0};
  CHECK_THROWS_AS(sketch::solve(sketch), std::invalid_argument);
}

TEST_CASE("a line is made tangent to an arc it does not end on, to a circle, and through its centre") {
  // The arc is a quarter of the circle of radius 10 around (0, 10); the line
  // lies well to its left and ends nowhere near it.
  sketch::Sketch apart;
  apart.entities = {point(1, -40.0, -3.0), point(2, -15.0, 2.0), point(3, 0.0, 0.0), point(4, 10.0, 10.0),
                    point(5, 0.0, 10.0),   line(11, 1, 2),       arc(12, 5, 3, 4)};
  apart.constraints = {{1, "tangent", {11, 12}, 0.0}, {2, "fixed", {3}, 0.0}, {3, "fixed", {4}, 0.0}, {4, "fixed", {5}, 0.0}};
  const auto outcome = sketch::solve(apart);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 3);
  CHECK_THAT(offLine(apart, 5, 1, 2), WithinAbs(10.0, 1e-6));

  sketch::Sketch round;
  round.entities = {point(1, -20.0, 7.0), point(2, 20.0, 9.0), point(3, 1.0, 0.0), line(11, 1, 2), circle(12, 3, 5.0)};
  round.constraints = {{1, "tangent", {12, 11}, 0.0}, {2, "fixed", {1}, 0.0}, {3, "fixed", {2}, 0.0}, {4, "fixed", {3}, 0.0}};
  REQUIRE(sketch::solve(round).solved);
  CHECK_THAT(offLine(round, 3, 1, 2), WithinAbs(entity(round, 12).radius, 1e-6));
  CHECK(entity(round, 12).radius > 6.0);

  sketch::Sketch through;
  through.entities = {point(1, -20.0, 0.0), point(2, 20.0, 0.0), point(3, 0.0, 0.0), line(11, 1, 2), circle(12, 3, 5.0)};
  through.constraints = {{1, "tangent", {11, 12}, 0.0}, {2, "fixed", {1}, 0.0}, {3, "fixed", {2}, 0.0}, {4, "diameter", {12}, 10.0}};
  REQUIRE(sketch::solve(through).solved);
  CHECK_THAT(offLine(through, 3, 1, 2), WithinAbs(5.0, 1e-6));
}

TEST_CASE("lines drawn tangent to circles they do not end on stay where they are drawn") {
  // The point of contact lies inside the line, past its end, and on the line of the centres.
  sketch::Sketch drawn;
  drawn.entities = {point(1, 0.0, 0.0), circle(10, 1, 2.75), point(2, -1.5, -2.75), point(3, 1.5, -2.75), line(11, 2, 3),
                    point(4, 1.0, 2.75), point(5, 3.0, 2.75), line(12, 4, 5),         point(6, 9.0, 0.0),  circle(13, 6, 6.25)};
  drawn.constraints = {{1, "tangent", {11, 10}, 0.0}, {2, "tangent", {12, 10}, 0.0}, {3, "tangent", {10, 13}, 0.0}};
  const sketch::Sketch before = drawn;
  REQUIRE(sketch::solve(drawn).solved);
  for (std::uint32_t id = 1; id <= 6; ++id) {
    INFO(id);
    CHECK_THAT(entity(drawn, id).x, WithinAbs(entity(before, id).x, 1e-9));
    CHECK_THAT(entity(drawn, id).y, WithinAbs(entity(before, id).y, 1e-9));
  }
  CHECK_THAT(entity(drawn, 10).radius, WithinAbs(2.75, 1e-9));
  CHECK_THAT(entity(drawn, 13).radius, WithinAbs(6.25, 1e-9));
}

TEST_CASE("circles are made tangent outside or inside one another, as drawn") {
  sketch::Sketch outside;
  outside.entities = {point(1, 0.0, 0.0), point(2, 21.0, 3.0), circle(11, 1, 10.0), circle(12, 2, 8.0)};
  outside.constraints = {{1, "tangent", {11, 12}, 0.0}, {2, "fixed", {1}, 0.0}, {3, "diameter", {11}, 20.0},
                         {4, "diameter", {12}, 16.0}};
  const auto outcome = sketch::solve(outside);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 1);
  CHECK_THAT(distance(outside, 1, 2), WithinAbs(18.0, 1e-6));

  sketch::Sketch inside;
  inside.entities = {point(1, 0.0, 0.0), point(2, 5.0, 1.0), circle(11, 1, 10.0), circle(12, 2, 3.0)};
  inside.constraints = {{1, "tangent", {11, 12}, 0.0}, {2, "fixed", {1}, 0.0}, {3, "diameter", {11}, 20.0},
                        {4, "diameter", {12}, 6.0}};
  REQUIRE(sketch::solve(inside).solved);
  CHECK_THAT(distance(inside, 1, 2), WithinAbs(7.0, 1e-6));

  sketch::Sketch concentric;
  concentric.entities = {point(1, 0.0, 0.0), circle(11, 1, 10.0), circle(12, 1, 3.0)};
  concentric.constraints = {{1, "tangent", {11, 12}, 0.0}};
  CHECK_THROWS_AS(sketch::solve(concentric), std::invalid_argument);
}

TEST_CASE("two arcs that end on a common point are made tangent there") {
  // Two arcs meeting at point 2, the second drawn with a kink.
  sketch::Sketch sketch;
  sketch.entities = {point(1, -10.0, 10.0), point(2, 0.0, 0.0), point(3, 9.0, 11.0), point(4, 0.0, 10.0),
                     point(5, 2.0, -9.0),   arc(11, 4, 1, 2),   arc(12, 5, 3, 2)};
  sketch.constraints = {{1, "tangent", {11, 12}, 0.0}, {2, "fixed", {1}, 0.0}, {3, "fixed", {2}, 0.0}, {4, "fixed", {4}, 0.0}};
  REQUIRE(sketch::solve(sketch).solved);
  // Tangent at the shared point: the two centres and that point are in line.
  CHECK_THAT(offLine(sketch, 5, 4, 2), WithinAbs(0.0, 1e-6));
  CHECK_THAT(distance(sketch, 5, 2), WithinAbs(distance(sketch, 5, 3), 1e-6));

  sketch::Sketch lines;
  lines.entities = {point(1, 0.0, 0.0), point(2, 5.0, 0.0), point(3, 9.0, 1.0), line(11, 1, 2), line(12, 2, 3)};
  lines.constraints = {{1, "tangent", {11, 12}, 0.0}};
  CHECK_THROWS_AS(sketch::solve(lines), std::invalid_argument);
}

TEST_CASE("collinear lines, concentric circles and symmetric points") {
  sketch::Sketch sketch;
  sketch.entities = {point(1, 0.0, 0.0),  point(2, 10.0, 0.0), point(3, 14.0, 2.0),  point(4, 25.0, -1.0),
                     point(5, 3.0, 8.0),  point(6, 5.0, 9.0),  line(11, 1, 2),       line(12, 3, 4),
                     circle(21, 5, 2.0),  circle(22, 6, 4.0)};
  sketch.constraints = {{1, "fixed", {1}, 0.0}, {2, "fixed", {2}, 0.0}, {3, "collinear", {11, 12}, 0.0},
                        {4, "fixed", {5}, 0.0}, {5, "concentric", {21, 22}, 0.0}};
  const auto outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  // Two points sliding along the line and two radii remain free.
  CHECK(outcome.dof == 4);
  CHECK_THAT(entity(sketch, 3).y, WithinAbs(0.0, 1e-9));
  CHECK_THAT(entity(sketch, 4).y, WithinAbs(0.0, 1e-9));
  CHECK_THAT(distance(sketch, 5, 6), WithinAbs(0.0, 1e-9));
  CHECK_THAT(entity(sketch, 6).x, WithinAbs(3.0, 1e-9));

  // Circles drawn on the same centre point are concentric already.
  sketch::Sketch already;
  already.entities = {point(1, 2.0, 3.0), circle(21, 1, 2.0), circle(22, 1, 4.0)};
  already.constraints = {{1, "concentric", {21, 22}, 0.0}};
  const auto same = sketch::solve(already);
  REQUIRE(same.solved);
  CHECK(same.dof == 4);

  // Mirror line through (0, 0) and (10, 10): the image of (8, 2) is (2, 8).
  sketch::Sketch mirrored;
  mirrored.entities = {point(1, 0.0, 0.0), point(2, 10.0, 10.0), point(3, 8.0, 2.0), point(4, 1.0, 6.0), line(11, 1, 2)};
  mirrored.constraints = {{1, "fixed", {1}, 0.0}, {2, "fixed", {2}, 0.0}, {3, "fixed", {3}, 0.0}, {4, "symmetric", {3, 4, 11}, 0.0}};
  const auto about = sketch::solve(mirrored);
  REQUIRE(about.solved);
  CHECK(about.dof == 0);
  CHECK_THAT(entity(mirrored, 4).x, WithinAbs(2.0, 1e-9));
  CHECK_THAT(entity(mirrored, 4).y, WithinAbs(8.0, 1e-9));

  sketch::Sketch axes;
  axes.entities = {point(1, 6.0, 3.0), point(2, 5.0, -2.0), point(3, -4.0, 2.0)};
  axes.constraints = {{1, "fixed", {1}, 0.0}, {2, "symmetricX", {1, 2}, 0.0}, {3, "symmetricY", {1, 3}, 0.0}};
  const auto mirrors = sketch::solve(axes);
  REQUIRE(mirrors.solved);
  CHECK(mirrors.dof == 0);
  CHECK_THAT(entity(axes, 2).x, WithinAbs(6.0, 1e-9));
  CHECK_THAT(entity(axes, 2).y, WithinAbs(-3.0, 1e-9));
  CHECK_THAT(entity(axes, 3).x, WithinAbs(-6.0, 1e-9));
  CHECK_THAT(entity(axes, 3).y, WithinAbs(3.0, 1e-9));
}

TEST_CASE("a redundant sketch given solved is solved fast, with the count of the solver") {
  // A hexagon whose six sides touch a construction circle, sides equal, two of them horizontal and
  // parallel: each constraint follows from the others, and the centre and the size stay free. The
  // solver took 0.7 s for each solve of it, already solved, in an optimised build.
  sketch::Sketch given;
  const double reach = 20.0 / std::numbers::sqrt3;
  for (std::uint32_t k = 0; k < 6; ++k) {
    const double angle = std::numbers::pi / 3.0 * k;
    given.entities.push_back(point(1 + k, reach * std::cos(angle), reach * std::sin(angle)));
  }
  for (std::uint32_t k = 0; k < 6; ++k) {
    given.entities.push_back(line(11 + k, 1 + k, 1 + (k + 1) % 6));
  }
  given.entities.push_back(point(20, 0.0, 0.0));
  given.entities.push_back(circle(21, 20, 10.0));
  std::uint32_t id = 0;
  for (std::uint32_t k = 0; k < 6; ++k) {
    given.constraints.push_back({++id, "tangent", {21, 11 + k}, 0.0});
  }
  for (std::uint32_t k = 1; k < 6; ++k) {
    given.constraints.push_back({++id, "equal", {11, 11 + k}, 0.0});
  }
  given.constraints.push_back({++id, "parallel", {12, 15}, 0.0});
  given.constraints.push_back({++id, "horizontal", {12}, 0.0});
  given.constraints.push_back({++id, "horizontal", {15}, 0.0});
  const auto start = std::chrono::steady_clock::now();
  sketch::Outcome outcome;
  sketch::Sketch copy;
  for (int k = 0; k < 20; ++k) {
    copy = given;
    outcome = sketch::solve(copy);
  }
  const double seconds = std::chrono::duration<double>(std::chrono::steady_clock::now() - start).count();
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 3);
  CHECK(outcome.redundant.size() == 14);
  CHECK(outcome.failed.empty());
  CHECK(entity(copy, 3).x == entity(given, 3).x);
  // Loose, for a sanitizer build on a busy machine.
  CHECK(seconds < 1.5);
}

TEST_CASE("constraints that repeat one another are reported as redundant and the sketch is solved") {
  // A rectangle held by horizontals and verticals, with a
  // perpendicularity its sides already have.
  auto sketch = roughRectangle();
  sketch.constraints.push_back({5, "coincident", {1, sketch::originPoint}, 0.0});
  sketch.constraints.push_back({6, "length", {11}, 40.0});
  sketch.constraints.push_back({7, "length", {12}, 25.0});
  sketch.constraints.push_back({8, "perpendicular", {11, 12}, 0.0});
  auto outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 0);
  CHECK(outcome.failed.empty());
  // Any one of the bottom horizontal, the right vertical and the
  // perpendicularity between them follows from the other two.
  CHECK(outcome.redundant == std::vector<std::uint32_t>{1, 3, 8});
  CHECK_THAT(entity(sketch, 3).x, WithinAbs(40.0, 1e-9));
  CHECK_THAT(entity(sketch, 3).y, WithinAbs(25.0, 1e-9));

  // Two independent repetitions, in a sketch that keeps degrees of freedom.
  auto loose = roughRectangle();
  loose.constraints.push_back({8, "parallel", {11, 13}, 0.0});
  loose.constraints.push_back({9, "equal", {12, 14}, 0.0});
  outcome = sketch::solve(loose);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 4);
  CHECK(contains(outcome.redundant, 8));
  CHECK(contains(outcome.redundant, 9));
  CHECK(!contains(outcome.redundant, 3));
  CHECK_THAT(entity(loose, 1).y, WithinAbs(entity(loose, 2).y, 1e-9));

  // A redundant sketch still follows a drag.
  outcome = sketch::solve(loose, sketch::Drag{3, 60.0, 30.0});
  REQUIRE(outcome.solved);
  CHECK_THAT(entity(loose, 3).x, WithinAbs(60.0, 1e-6));
  CHECK_THAT(entity(loose, 2).x, WithinAbs(60.0, 1e-6));
}

TEST_CASE("a constraint that is only partly implied by the others is still enforced") {
  // Two horizontal lines drawn apart. Joining their near ends puts point 3 on
  // the first line, which the last constraint asks again: of the two equations
  // of the coincidence, one repeats it and the other does not.
  sketch::Sketch sketch;
  sketch.entities = {point(1, 0.0, 0.0), point(2, 10.0, 1.0), point(3, 13.0, 4.0), point(4, 25.0, 5.0), line(11, 1, 2), line(12, 3, 4)};
  sketch.constraints = {{1, "horizontal", {11}, 0.0}, {2, "horizontal", {12}, 0.0}, {3, "coincident", {2, 3}, 0.0},
                        {4, "pointOnLine", {3, 11}, 0.0}};
  const auto outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 4);
  CHECK(outcome.failed.empty());
  CHECK(contains(outcome.redundant, 4));
  CHECK_THAT(distance(sketch, 2, 3), WithinAbs(0.0, 1e-9));
  CHECK_THAT(entity(sketch, 1).y, WithinAbs(entity(sketch, 4).y, 1e-9));
}

TEST_CASE("only the constraints of a conflict are blamed") {
  auto sketch = roughRectangle();
  sketch.entities.push_back(point(5, 100.0, 100.0));
  sketch.entities.push_back(circle(20, 5, 7.0));
  sketch.constraints.push_back({5, "diameter", {20}, 30.0});
  sketch.constraints.push_back({6, "length", {11}, 40.0});
  sketch.constraints.push_back({7, "length", {13}, 55.0});
  sketch.constraints.push_back({8, "perpendicular", {11, 12}, 0.0});
  const auto outcome = sketch::solve(sketch);
  CHECK(!outcome.solved);
  CHECK(outcome.redundant.empty());
  CHECK(contains(outcome.failed, 6));
  CHECK(contains(outcome.failed, 7));
  // The circle has nothing to do with it, nor does the redundant constraint.
  CHECK(!contains(outcome.failed, 5));
  CHECK(!contains(outcome.failed, 8));
  CHECK(entity(sketch, 20).radius == 7.0);
  CHECK(entity(sketch, 2).x == 38.0);
}

namespace {

// A line of length 16 standing on the x axis at distance 16 from a fixed point
// of the axis: upright, the distance is at its greatest, yet the line can still
// tilt while its foot slides along the axis.
sketch::Sketch uprightAtGreatestDistance() {
  sketch::Sketch sketch;
  sketch.entities = {point(1, 2.0, 0.0),    point(2, 102.0, 0.0),  point(3, 2.0, 100.0),  line(4, 1, 2),
                     line(5, 1, 3),         point(9, 18.0, 0.0),   point(10, 18.0, 16.0), line(11, 9, 10),
                     point(13, 18.0, 16.0), point(14, 37.0, 16.0), line(15, 13, 14),      point(17, 37.0, 16.0),
                     point(18, 37.0, 4.0),  line(19, 17, 18),      point(21, 37.0, 4.0),  point(22, 18.0, 0.0),
                     line(23, 21, 22)};
  sketch.entities[3].construction = true;
  sketch.entities[4].construction = true;
  sketch.constraints = {{6, "fixed", {1}, 0.0},           {7, "fixed", {2}, 0.0},
                        {8, "fixed", {3}, 0.0},           {12, "pointOnLine", {9, 4}, 0.0},
                        {16, "coincident", {13, 10}, 0.0}, {20, "coincident", {17, 14}, 0.0},
                        {24, "coincident", {21, 18}, 0.0}, {25, "coincident", {22, 9}, 0.0},
                        {27, "length", {11}, 16.0},       {28, "length", {15}, 19.0},
                        {29, "length", {19}, 12.0},       {34, "pointLineDistance", {1, 11}, 16.0}};
  return sketch;
}

}  // namespace

TEST_CASE("a drag tilts a line that stands where a distance to it is greatest") {
  auto sketch = uprightAtGreatestDistance();
  const auto outcome = sketch::solve(sketch, sketch::Drag{10, 21.0, 16.0});
  REQUIRE(outcome.solved);
  CAPTURE(entity(sketch, 9).x, entity(sketch, 9).y, entity(sketch, 10).x, entity(sketch, 10).y);
  CHECK(entity(sketch, 10).x > 20.0);
  CHECK(entity(sketch, 9).x > 18.0 + 1e-3);
  CHECK_THAT(entity(sketch, 9).y, WithinAbs(0.0, 1e-6));
  CHECK_THAT(distance(sketch, 9, 10), WithinAbs(16.0, 1e-6));
  CHECK_THAT(offLine(sketch, 1, 9, 10), WithinAbs(16.0, 1e-6));
}

TEST_CASE("dragged along the axis, the foot of that line tilts it") {
  auto sketch = uprightAtGreatestDistance();
  REQUIRE(sketch::solve(sketch, sketch::Drag{9, 21.0, 0.0}).solved);
  CHECK(entity(sketch, 9).x > 20.0);
  CHECK_THAT(entity(sketch, 9).y, WithinAbs(0.0, 1e-6));
  CHECK_THAT(distance(sketch, 9, 10), WithinAbs(16.0, 1e-6));
  CHECK_THAT(offLine(sketch, 1, 9, 10), WithinAbs(16.0, 1e-6));
}

TEST_CASE("held upright or by its foot, the same line does not move under the drag") {
  for (const Constraint& holding : {Constraint{40, "vertical", {11}, 0.0}, Constraint{40, "fixed", {9}, 0.0}}) {
    CAPTURE(holding.type);
    auto sketch = uprightAtGreatestDistance();
    sketch.constraints.push_back(holding);
    REQUIRE(sketch::solve(sketch, sketch::Drag{10, 21.0, 16.0}).solved);
    // With the foot fixed the distance holds to the solver's tolerance a hair
    // off upright, the greatest distance being flat to first order.
    CHECK_THAT(entity(sketch, 9).x, WithinAbs(18.0, 1e-6));
    CHECK_THAT(entity(sketch, 10).x, WithinAbs(18.0, 1e-3));
    CHECK_THAT(entity(sketch, 10).y, WithinAbs(16.0, 1e-6));
  }
}

TEST_CASE("curves of fixed points only are left out of the solve and reported held, the rest solved around them") {
  sketch::Sketch sketch;
  // A held line, an arc about the origin, and a free line from one of the held corners.
  sketch.entities = {point(1, 10.0, 0.0), point(2, 0.0, 10.0), point(3, 20.0, 0.0), point(4, 30.0, 5.0),
                     line(11, 1, 3), {.id = 12, .type = "arc", .p1 = 1, .p2 = 2, .center = sketch::originPoint}, line(13, 3, 4)};
  sketch.constraints = {{1, "fixed", {1}, 0.0}, {2, "fixed", {2}, 0.0}, {3, "fixed", {3}, 0.0}, {4, "length", {13}, 10.0},
                        {5, "horizontal", {13}, 0.0}};
  const auto outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 0);
  CHECK_THAT(entity(sketch, 4).x, WithinAbs(30.0, 1e-9));
  CHECK_THAT(entity(sketch, 4).y, WithinAbs(0.0, 1e-9));
  REQUIRE(outcome.points.size() == 4);
  REQUIRE(outcome.curves.size() == 3);
  REQUIRE(outcome.constraints.size() == 5);
  for (const auto& status : outcome.points) {
    CHECK(status.state == "fully");
  }
  for (const auto& status : outcome.curves) {
    CHECK(status.state == "fully");
    CHECK(status.constrained);
  }
  for (const auto& status : outcome.constraints) {
    CHECK(status.state == "ok");
  }

  // Held twice, a point is still redundant.
  sketch.constraints.push_back({6, "fixed", {2}, 0.0});
  const auto twice = sketch::solve(sketch).redundant;
  CHECK(std::find(twice.begin(), twice.end(), 6U) != twice.end());
}

namespace {

template <typename Status>
const Status& statusOf(const std::vector<Status>& all, std::uint32_t id) {
  const auto found = std::find_if(all.begin(), all.end(), [&](const Status& status) { return status.id == id; });
  if (found == all.end()) {
    throw std::out_of_range("no status");
  }
  return *found;
}

// Line 11 held by its two fixed ends 1 and 2; line 12 from the shared end 2 to the free point 3.
sketch::Sketch heldCorner() {
  sketch::Sketch sketch;
  sketch.entities = {point(1, 0.0, 0.0), point(2, 10.0, 0.0), point(3, 14.0, 6.0), line(11, 1, 2), line(12, 2, 3)};
  sketch.constraints = {{1, "fixed", {1}, 0.0}, {2, "fixed", {2}, 0.0}};
  return sketch;
}

}  // namespace

TEST_CASE("a held corner shared with a dimensioned line keeps the line's freedom and its dimension") {
  auto sketch = heldCorner();
  sketch.constraints.push_back({3, "length", {12}, 5.0});
  sketch.constraints.push_back({4, "vertical", {12}, 0.0});
  auto outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 0);
  CHECK_THAT(entity(sketch, 3).x, WithinAbs(10.0, 1e-9));
  CHECK_THAT(entity(sketch, 3).y, WithinAbs(5.0, 1e-9));
  CHECK(outcome.redundant.empty());
  CHECK(statusOf(outcome.points, 2).state == "fully");
  CHECK(statusOf(outcome.curves, 11).state == "fully");
  CHECK(statusOf(outcome.curves, 12).state == "fully");

  sketch = heldCorner();
  sketch.constraints.push_back({3, "length", {12}, 5.0});
  outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 1);
  CHECK(statusOf(outcome.points, 3).state == "partially");
  CHECK(statusOf(outcome.curves, 12).state == "partially");
  CHECK(statusOf(outcome.curves, 11).state == "fully");
}

TEST_CASE("a free point made coincident with a held one joins it, and a loose point stays free beside held ones") {
  auto sketch = heldCorner();
  sketch.entities.push_back(point(4, -3.0, 2.0));
  sketch.entities.push_back(point(5, 7.0, 7.0));
  sketch.constraints.push_back({3, "coincident", {4, 1}, 0.0});
  const auto outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 2 + 2);
  CHECK_THAT(entity(sketch, 4).x, WithinAbs(0.0, 1e-9));
  CHECK_THAT(entity(sketch, 4).y, WithinAbs(0.0, 1e-9));
  CHECK(statusOf(outcome.points, 4).state == "fully");
  CHECK(statusOf(outcome.points, 5).state == "unconstrained");
  CHECK(statusOf(outcome.curves, 12).state == "partially");
}

TEST_CASE("a held point dragged follows the drag, the other held end of its line stays") {
  auto sketch = heldCorner();
  const auto outcome = sketch::solve(sketch, sketch::Drag{1, -5.0, 3.0});
  REQUIRE(outcome.solved);
  CHECK_THAT(entity(sketch, 1).x, WithinAbs(-5.0, 1e-9));
  CHECK_THAT(entity(sketch, 1).y, WithinAbs(3.0, 1e-9));
  CHECK_THAT(entity(sketch, 2).x, WithinAbs(10.0, 1e-9));
  CHECK_THAT(entity(sketch, 2).y, WithinAbs(0.0, 1e-9));
}

TEST_CASE("a held line given a relation is solved again: redundant when it holds, in conflict when it cannot") {
  auto sketch = heldCorner();
  sketch.constraints.push_back({3, "horizontal", {11}, 0.0});
  auto outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(contains(outcome.redundant, 3));
  CHECK(statusOf(outcome.curves, 11).state == "overconstrained");

  sketch.entities[1].y = 3.0;
  outcome = sketch::solve(sketch);
  CHECK_FALSE(outcome.solved);
  CHECK(contains(outcome.failed, 3));
  CHECK(statusOf(outcome.curves, 11).state == "conflicting");
}

TEST_CASE("a conflict in a fully constrained polygon names the constraints it is made of, and those only") {
  // A regular hexagon of side 10 from the origin, its first side along x: 12 unknowns, 12 equations.
  sketch::Sketch sketch;
  double x = 0.0;
  double y = 0.0;
  for (std::uint32_t k = 0; k < 6; ++k) {
    sketch.entities.push_back(point(k + 1, x, y));
    x += 10.0 * std::cos(k * std::numbers::pi / 3.0);
    y += 10.0 * std::sin(k * std::numbers::pi / 3.0);
  }
  for (std::uint32_t k = 0; k < 6; ++k) {
    sketch.entities.push_back(line(11 + k, k + 1, (k + 1) % 6 + 1));
  }
  sketch.constraints = {{1, "coincident", {1, 0}, 0.0}, {2, "horizontal", {11}, 0.0}, {3, "length", {11}, 10.0},
                        {4, "angle", {11, 12}, 60.0},   {5, "angle", {12, 13}, 60.0}, {6, "angle", {13, 14}, 60.0}};
  for (std::uint32_t k = 1; k < 6; ++k) {
    sketch.constraints.push_back({6 + k, "equal", {11, 11 + k}, 0.0});
  }
  const auto whole = sketch::solve(sketch);
  REQUIRE(whole.solved);
  CHECK(whole.dof == 0);
  CHECK(whole.redundant.empty());

  sketch.constraints.push_back({20, "length", {14}, 15.0});
  auto failed = sketch::solve(sketch).failed;
  std::sort(failed.begin(), failed.end());
  CHECK(failed == std::vector<std::uint32_t>{3, 9, 20});
  CHECK_THAT(entity(sketch, 3).x, WithinAbs(15.0, 1e-9));
  CHECK_THAT(entity(sketch, 3).y, WithinAbs(5.0 * std::sqrt(3.0), 1e-9));
}

TEST_CASE("a conflict names a constraint of two equations that holds the others, a fixed point or a coincidence") {
  // Taking the point's hold away lets the line slide to x = 2: the three are in conflict.
  for (const sketch::Constraint& hold : {sketch::Constraint{1, "fixed", {1}, 0.0}, sketch::Constraint{1, "coincident", {1, 0}, 0.0}}) {
    sketch::Sketch sketch;
    sketch.entities = {point(1, 0.0, 0.0), point(2, 10.0, 0.0), line(11, 1, 2)};
    sketch.constraints = {hold, {2, "horizontal", {11}, 0.0}, {3, "length", {11}, 10.0}, {4, "hdistance", {2, 0}, 12.0}};
    auto outcome = sketch::solve(sketch);
    CHECK(!outcome.solved);
    std::sort(outcome.failed.begin(), outcome.failed.end());
    CHECK(outcome.failed == std::vector<std::uint32_t>{1, 3, 4});
    CHECK(entity(sketch, 2).x == 10.0);
  }
}

TEST_CASE("a conflict in a large sketch is named without trying each swap") {
  // Thirty rectangles each held by a fixed corner, past the size where swaps are tried; the last given a contradicting distance.
  sketch::Sketch sketch;
  std::uint32_t id = 1;
  for (std::uint32_t k = 0; k < 30; ++k) {
    const std::uint32_t p = 100 * k + 1;
    const double x = 30.0 * k;
    for (const Entity& e : {point(p, x, 0.0), point(p + 1, x + 20.0, 0.0), point(p + 2, x + 20.0, 10.0), point(p + 3, x, 10.0), line(p + 10, p, p + 1),
                            line(p + 11, p + 1, p + 2), line(p + 12, p + 2, p + 3), line(p + 13, p + 3, p)}) {
      sketch.entities.push_back(e);
    }
    for (const sketch::Constraint& c : {sketch::Constraint{id, "fixed", {p}, 0.0}, sketch::Constraint{id + 1, "horizontal", {p + 10}, 0.0},
                                        sketch::Constraint{id + 2, "horizontal", {p + 12}, 0.0}, sketch::Constraint{id + 3, "vertical", {p + 11}, 0.0},
                                        sketch::Constraint{id + 4, "vertical", {p + 13}, 0.0}, sketch::Constraint{id + 5, "length", {p + 10}, 20.0},
                                        sketch::Constraint{id + 6, "length", {p + 11}, 10.0}}) {
      sketch.constraints.push_back(c);
    }
    id += 7;
  }
  const auto whole = sketch::solve(sketch);
  REQUIRE(whole.solved);
  CHECK(whole.dof == 0);

  sketch.constraints.push_back({1000, "hdistance", {2902, 0}, 875.0});
  const auto start = std::chrono::steady_clock::now();
  const auto outcome = sketch::solve(sketch);
  const double seconds = std::chrono::duration<double>(std::chrono::steady_clock::now() - start).count();
  CHECK(!outcome.solved);
  CHECK(outcome.failed == std::vector<std::uint32_t>{1000});
  CHECK(entity(sketch, 2902).x == 890.0);
  CHECK(seconds < 3.0);
}

TEST_CASE("a conflict beyond the first order, three sides no triangle can have, names the three") {
  sketch::Sketch sketch;
  sketch.entities = {point(1, 0.0, 0.0), point(2, 3.0, 0.0), point(3, 0.0, 4.0), line(11, 1, 2), line(12, 2, 3), line(13, 3, 1)};
  sketch.constraints = {{1, "coincident", {1, 0}, 0.0}, {2, "horizontal", {11}, 0.0}, {3, "length", {11}, 3.0},
                        {4, "length", {13}, 4.0},       {5, "length", {12}, 10.0}};
  auto outcome = sketch::solve(sketch);
  CHECK(!outcome.solved);
  std::sort(outcome.failed.begin(), outcome.failed.end());
  CHECK(outcome.failed == std::vector<std::uint32_t>{3, 4, 5});
}
