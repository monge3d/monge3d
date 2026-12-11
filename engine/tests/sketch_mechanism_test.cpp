// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <cmath>
#include <cstdint>
#include <numbers>
#include <stdexcept>
#include <vector>

#include <catch2/catch_test_macros.hpp>
#include <catch2/matchers/catch_matchers_floating_point.hpp>

#include "sketch/sketch.hpp"

using Catch::Matchers::WithinAbs;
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

double distance(const sketch::Sketch& sketch, std::uint32_t a, std::uint32_t b) {
  return std::hypot(entity(sketch, a).x - entity(sketch, b).x, entity(sketch, a).y - entity(sketch, b).y);
}

double radians(double degrees) { return degrees * std::numbers::pi / 180.0; }

// Ground 1 (0, 0) to 4 (40, 0), crank 1-2 of 10, coupler 2-3 of 35, rocker 3-4 of 25: the crank is the
// shortest link and 10 + 40 <= 35 + 25, so it turns all the way round.
sketch::Sketch fourBar() {
  sketch::Sketch sketch;
  sketch.entities = {point(1, 0.0, 0.0), point(2, 0.0, 10.0), point(3, 32.0, 24.0), point(4, 40.0, 0.0),
                     line(11, 1, 2),     line(12, 2, 3),      line(13, 3, 4)};
  sketch.constraints = {{1, "fixed", {1}, 0.0},         {2, "fixed", {4}, 0.0},          {3, "distance", {1, 2}, 10.0},
                        {4, "distance", {2, 3}, 35.0}, {5, "distance", {3, 4}, 25.0}};
  return sketch;
}

}  // namespace

TEST_CASE("a four-bar linkage dragged round by its crank keeps its link lengths") {
  auto linkage = fourBar();
  const auto start = sketch::solve(linkage);
  REQUIRE(start.solved);
  CHECK(start.dof == 1);
  for (int step = 1; step <= 36; ++step) {
    const double angle = radians(90.0 + 10.0 * step);
    const Entity before = entity(linkage, 3);
    REQUIRE(sketch::solve(linkage, sketch::Drag{2, 10.0 * std::cos(angle), 10.0 * std::sin(angle)}).solved);
    // The solver keeps the dragged point near the cursor, not on it, so that the others move least.
    CHECK_THAT(entity(linkage, 2).x, WithinAbs(10.0 * std::cos(angle), 0.01));
    CHECK_THAT(entity(linkage, 2).y, WithinAbs(10.0 * std::sin(angle), 0.01));
    CHECK_THAT(distance(linkage, 1, 2), WithinAbs(10.0, 1e-6));
    CHECK_THAT(distance(linkage, 2, 3), WithinAbs(35.0, 1e-6));
    CHECK_THAT(distance(linkage, 3, 4), WithinAbs(25.0, 1e-6));
    CHECK_THAT(entity(linkage, 1).x, WithinAbs(0.0, 1e-9));
    CHECK_THAT(entity(linkage, 4).x, WithinAbs(40.0, 1e-9));
    // The rocker stays on its branch: a step of the crank moves it a little, never across.
    CHECK(std::hypot(entity(linkage, 3).x - before.x, entity(linkage, 3).y - before.y) < 6.0);
    CHECK(entity(linkage, 3).y > 0.0);
  }
}

TEST_CASE("a four-bar crank dragged beyond its reach follows the cursor round its pivot") {
  auto linkage = fourBar();
  REQUIRE(sketch::solve(linkage).solved);
  const double angle = radians(120.0);
  REQUIRE(sketch::solve(linkage, sketch::Drag{2, 16.0 * std::cos(angle), 16.0 * std::sin(angle)}).solved);
  CHECK_THAT(distance(linkage, 1, 2), WithinAbs(10.0, 1e-6));
  CHECK_THAT(distance(linkage, 2, 3), WithinAbs(35.0, 1e-6));
  CHECK_THAT(distance(linkage, 3, 4), WithinAbs(25.0, 1e-6));
  CHECK_THAT(std::atan2(entity(linkage, 2).y, entity(linkage, 2).x), WithinAbs(angle, radians(1.0)));
}

TEST_CASE("a slider-crank dragged by its crank keeps the slider on its line") {
  sketch::Sketch slider;
  slider.entities = {point(1, 0.0, 0.0), point(2, 0.0, 10.0), point(3, 28.0, 0.0), line(11, 1, 2), line(12, 2, 3)};
  slider.constraints = {{1, "fixed", {1}, 0.0},
                        {2, "distance", {1, 2}, 10.0},
                        {3, "distance", {2, 3}, 30.0},
                        {4, "pointOnLine", {3, sketch::xAxisLine}, 0.0}};
  REQUIRE(sketch::solve(slider).solved);
  for (int step = 1; step <= 36; ++step) {
    const double angle = radians(90.0 - 10.0 * step);
    REQUIRE(sketch::solve(slider, sketch::Drag{2, 10.0 * std::cos(angle), 10.0 * std::sin(angle)}).solved);
    const Entity crank = entity(slider, 2);
    CHECK_THAT(std::atan2(crank.y, crank.x), WithinAbs(std::atan2(std::sin(angle), std::cos(angle)), 1e-3));
    CHECK_THAT(distance(slider, 1, 2), WithinAbs(10.0, 1e-6));
    CHECK_THAT(entity(slider, 3).y, WithinAbs(0.0, 1e-6));
    CHECK_THAT(distance(slider, 2, 3), WithinAbs(30.0, 1e-6));
    CHECK_THAT(entity(slider, 3).x, WithinAbs(crank.x + std::sqrt(900.0 - crank.y * crank.y), 1e-6));
  }
}

namespace {

// A triangle 1 (0, 0), 2 (20, 0), 3 (5, 12), a point 5 lying on its base and a circle of radius 4 about its
// apex, made one rigid set.
sketch::Sketch rigidTriangle() {
  sketch::Sketch sketch;
  sketch.entities = {point(1, 0.0, 0.0), point(2, 20.0, 0.0), point(3, 5.0, 12.0), point(5, 10.0, 0.0),
                     line(11, 1, 2),     line(12, 2, 3),      line(13, 3, 1),
                     {.id = 20, .type = "circle", .center = 3, .radius = 4.0}};
  sketch.constraints = {{1, "rigidSet", {11, 12, 13, 5, 20}, 0.0}};
  return sketch;
}

void checkShape(const sketch::Sketch& sketch) {
  CHECK_THAT(distance(sketch, 1, 2), WithinAbs(20.0, 1e-6));
  CHECK_THAT(distance(sketch, 1, 3), WithinAbs(13.0, 1e-6));
  CHECK_THAT(distance(sketch, 2, 3), WithinAbs(std::hypot(15.0, 12.0), 1e-6));
  CHECK_THAT(distance(sketch, 1, 5), WithinAbs(10.0, 1e-6));
  CHECK_THAT(distance(sketch, 2, 5), WithinAbs(10.0, 1e-6));
  CHECK_THAT(distance(sketch, 3, 5), WithinAbs(std::hypot(5.0, 12.0), 1e-6));
  CHECK_THAT(entity(sketch, 20).radius, WithinAbs(4.0, 1e-6));
}

}  // namespace

TEST_CASE("a rigid set moves and turns as one body") {
  auto set = rigidTriangle();
  const auto free = sketch::solve(set);
  REQUIRE(free.solved);
  CHECK(free.dof == 3);
  REQUIRE(sketch::solve(set, sketch::Drag{3, -10.0, 15.0}).solved);
  CHECK_THAT(entity(set, 3).x, WithinAbs(-10.0, 0.2));
  CHECK_THAT(entity(set, 3).y, WithinAbs(15.0, 0.2));
  checkShape(set);
}

TEST_CASE("a rigid set held at one point only turns about it") {
  auto set = rigidTriangle();
  set.constraints.push_back({2, "fixed", {1}, 0.0});
  const auto held = sketch::solve(set);
  REQUIRE(held.solved);
  CHECK(held.dof == 1);
  REQUIRE(sketch::solve(set, sketch::Drag{2, 0.0, 20.0}).solved);
  CHECK_THAT(entity(set, 1).x, WithinAbs(0.0, 1e-9));
  CHECK_THAT(entity(set, 1).y, WithinAbs(0.0, 1e-9));
  // Turned a quarter counter-clockwise in one step, not mirrored across the new base.
  CHECK_THAT(std::atan2(entity(set, 2).y, entity(set, 2).x), WithinAbs(radians(90.0), radians(1.0)));
  CHECK_THAT(entity(set, 3).x, WithinAbs(-12.0, 0.3));
  CHECK_THAT(entity(set, 3).y, WithinAbs(5.0, 0.3));
  checkShape(set);
}

TEST_CASE("a rigid set as the coupler of a four-bar keeps its shape through the motion") {
  auto linkage = fourBar();
  REQUIRE(sketch::solve(linkage).solved);
  const Entity two = entity(linkage, 2);
  const Entity three = entity(linkage, 3);
  linkage.entities.push_back(point(6, (two.x + three.x) / 2.0, (two.y + three.y) / 2.0 + 10.0));
  linkage.entities.push_back(line(14, 2, 6));
  linkage.entities.push_back(line(15, 6, 3));
  linkage.constraints.push_back({6, "rigidSet", {12, 14, 15}, 0.0});
  REQUIRE(sketch::solve(linkage).solved);
  const double side = distance(linkage, 2, 6);
  const double other = distance(linkage, 3, 6);
  for (int step = 1; step <= 36; ++step) {
    const double angle = radians(90.0 + 10.0 * step);
    REQUIRE(sketch::solve(linkage, sketch::Drag{2, 10.0 * std::cos(angle), 10.0 * std::sin(angle)}).solved);
    CHECK_THAT(distance(linkage, 2, 3), WithinAbs(35.0, 1e-6));
    CHECK_THAT(distance(linkage, 3, 4), WithinAbs(25.0, 1e-6));
    CHECK_THAT(distance(linkage, 2, 6), WithinAbs(side, 1e-6));
    CHECK_THAT(distance(linkage, 3, 6), WithinAbs(other, 1e-6));
  }
}

TEST_CASE("a rigid set of points all at one place is refused") {
  sketch::Sketch together;
  together.entities = {point(1, 3.0, 3.0), point(2, 3.0, 3.0), line(11, 1, 2)};
  together.constraints = {{1, "rigidSet", {11}, 0.0}};
  CHECK_THROWS_AS(sketch::solve(together), std::invalid_argument);
}

TEST_CASE("a four-bar of lines joined by coincidences keeps one freedom with a rigid rocker") {
  // As the sketcher draws it: each line has its own ends, joined by coincidences, and the rocker's
  // second arm starts on the coupler's end.
  sketch::Sketch linkage;
  linkage.entities = {point(1, -160.0, -80.0), point(2, -120.0, 10.0), point(3, -120.0, 10.0),  point(4, 60.0, 50.0),
                      point(5, 60.0, 50.0),    point(6, 110.0, -70.0), point(7, 110.0, -70.0),  point(8, -160.0, -80.0),
                      point(9, 60.0, 50.0),    point(10, 140.0, 110.0), line(21, 1, 2),          line(22, 3, 4),
                      line(23, 5, 6),          line(24, 7, 8),          line(25, 9, 10)};
  linkage.constraints = {{1, "coincident", {2, 3}, 0.0},   {2, "coincident", {4, 5}, 0.0},
                         {3, "coincident", {6, 7}, 0.0},   {4, "coincident", {8, 1}, 0.0},
                         {5, "coincident", {9, 4}, 0.0},   {6, "fixed", {7}, 0.0},
                         {7, "fixed", {8}, 0.0},           {8, "constantLength", {21}, 0.0},
                         {9, "constantLength", {22}, 0.0}, {10, "rigidSet", {23, 25}, 0.0}};
  const auto start = sketch::solve(linkage);
  REQUIRE(start.solved);
  CHECK(start.dof == 1);
  CHECK(start.failed.empty());
  CHECK(start.redundant.empty());
  REQUIRE(sketch::solve(linkage, sketch::Drag{2, -190.0, -10.0}).solved);
  CHECK_THAT(distance(linkage, 1, 2), WithinAbs(std::hypot(40.0, 90.0), 1e-6));
  CHECK_THAT(distance(linkage, 3, 4), WithinAbs(std::hypot(180.0, 40.0), 1e-6));
  CHECK_THAT(distance(linkage, 9, 10), WithinAbs(std::hypot(80.0, 60.0), 1e-6));
  CHECK_THAT(distance(linkage, 6, 10), WithinAbs(std::hypot(30.0, 180.0), 1e-6));
}

TEST_CASE("a fixed ground that was also drawn horizontal reports the horizontal as redundant") {
  // Closing the profile on its first point keeps the horizontal its last line nearly has; fixing that
  // line repeats it, so the sketch is over constrained though it keeps its one freedom.
  sketch::Sketch linkage;
  linkage.entities = {point(1, -160.0, -80.0), point(2, -120.0, 10.0), point(3, -120.0, 10.0),  point(4, 60.0, 50.0),
                      point(5, 60.0, 50.0),    point(6, 110.0, -80.0), point(7, 110.0, -80.0),  point(8, -160.0, -80.0),
                      point(9, 60.0, 50.0),    point(10, 140.0, 110.0), line(21, 1, 2),          line(22, 3, 4),
                      line(23, 5, 6),          line(24, 7, 8),          line(25, 9, 10)};
  linkage.constraints = {{1, "coincident", {2, 3}, 0.0},   {2, "coincident", {4, 5}, 0.0},
                         {3, "coincident", {6, 7}, 0.0},   {4, "coincident", {8, 1}, 0.0},
                         {5, "coincident", {9, 4}, 0.0},   {6, "horizontal", {24}, 0.0},
                         {7, "fixed", {7}, 0.0},           {8, "fixed", {8}, 0.0},
                         {9, "constantLength", {21}, 0.0}, {10, "constantLength", {22}, 0.0},
                         {11, "rigidSet", {23, 25}, 0.0}};
  const auto start = sketch::solve(linkage);
  REQUIRE(start.solved);
  CHECK(start.dof == 1);
  CHECK(start.failed.empty());
  CHECK(start.redundant == std::vector<std::uint32_t>{6});
}

TEST_CASE("a crank-rocker drawn line by line is driven by its crank angle from 40 to 140 degrees") {
  // Crank 98.5, ground 221.4, coupler 232.6, rocker 167.7: the crank is the shortest link and
  // crank + ground <= coupler + rocker, so every crank angle is reachable.
  sketch::Sketch linkage;
  linkage.entities = {point(1, -450.0, -280.0), point(2, -410.0, -190.0), point(3, -410.0, -190.0), point(4, -200.0, -90.0),
                      point(5, -200.0, -90.0),   point(6, -230.0, -255.0), point(7, -230.0, -255.0), point(8, -450.0, -280.0),
                      point(9, -200.0, -90.0),   point(10, -115.0, -205.0), line(21, 1, 2),          line(22, 3, 4),
                      line(23, 5, 6),          line(24, 7, 8),          line(25, 9, 10)};
  linkage.constraints = {{1, "coincident", {2, 3}, 0.0},   {2, "coincident", {4, 5}, 0.0},
                         {3, "coincident", {6, 7}, 0.0},   {4, "coincident", {8, 1}, 0.0},
                         {5, "coincident", {9, 4}, 0.0},   {6, "fixed", {7}, 0.0},
                         {7, "fixed", {8}, 0.0},           {8, "constantLength", {21}, 0.0},
                         {9, "constantLength", {22}, 0.0}, {10, "rigidSet", {23, 25}, 0.0}};
  const auto start = sketch::solve(linkage);
  REQUIRE(start.solved);
  CHECK(start.dof == 1);
  CHECK(start.redundant.empty());
  // The crank runs from the ground pivot, the ground line from its other end: the interior angle
  // takes the ground's direction reversed.
  linkage.constraints.push_back({11, "angle", {21, 24}, 40.0});
  linkage.constraints.back().sector = {1, -1};
  for (const double degrees : {40.0, 65.0, 90.0, 115.0, 140.0}) {
    INFO("crank angle " << degrees);
    linkage.constraints.back().value = degrees;
    const auto driven = sketch::solve(linkage);
    REQUIRE(driven.solved);
    CHECK(driven.dof == 0);
    const double crank = std::atan2(entity(linkage, 2).y - entity(linkage, 1).y, entity(linkage, 2).x - entity(linkage, 1).x);
    const double ground = std::atan2(25.0, 220.0);
    CHECK_THAT(crank - ground, WithinAbs(radians(degrees), 1e-6));
    CHECK_THAT(distance(linkage, 1, 2), WithinAbs(std::hypot(40.0, 90.0), 1e-6));
    CHECK_THAT(distance(linkage, 3, 4), WithinAbs(std::hypot(210.0, 100.0), 1e-6));
    CHECK_THAT(distance(linkage, 5, 6), WithinAbs(std::hypot(30.0, 165.0), 1e-6));
    CHECK_THAT(distance(linkage, 6, 10), WithinAbs(std::hypot(115.0, 50.0), 1e-6));
  }
}
