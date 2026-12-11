// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <array>
#include <cmath>
#include <cstdint>
#include <numbers>
#include <stdexcept>
#include <string>

#include <catch2/catch_test_macros.hpp>
#include <catch2/matchers/catch_matchers_floating_point.hpp>

#include "model/document.hpp"
#include "sketch/sketch.hpp"

using Catch::Matchers::WithinAbs;
using Catch::Matchers::WithinRel;
using model::Document;
using model::Json;
using sketch::Entity;

namespace {

constexpr double pi = std::numbers::pi;

Entity point(std::uint32_t id, double x, double y) { return {.id = id, .type = "point", .x = x, .y = y}; }

Entity ellipse(std::uint32_t id, std::uint32_t centre, double major, double minor, double rotation) {
  return {.id = id, .type = "ellipse", .center = centre, .radius = major, .minorRadius = minor, .rotation = rotation};
}

const Entity& entity(const sketch::Sketch& sketch, std::uint32_t id) {
  for (const Entity& candidate : sketch.entities) {
    if (candidate.id == id) {
      return candidate;
    }
  }
  throw std::out_of_range("no such entity");
}

const sketch::CurveStatus& curve(const sketch::Outcome& outcome, std::uint32_t id) {
  for (const auto& status : outcome.curves) {
    if (status.id == id) {
      return status;
    }
  }
  throw std::out_of_range("no such curve");
}

// Where a point is on the ellipse of `shape` about its centre point: 1 on it.
double onEllipse(const sketch::Sketch& sketch, const Entity& shape, std::uint32_t id) {
  const Entity& centre = entity(sketch, shape.center);
  const Entity& p = entity(sketch, id);
  const double turn = shape.rotation * pi / 180.0;
  const double dx = p.x - centre.x;
  const double dy = p.y - centre.y;
  const double x = std::cos(turn) * dx + std::sin(turn) * dy;
  const double y = -std::sin(turn) * dx + std::cos(turn) * dy;
  return std::hypot(x / shape.radius, y / shape.minorRadius);
}

// The ellipse of radii 20 and 10 about the origin, its major axis turned by `rotation`.
sketch::Sketch heldEllipse(double rotation) {
  sketch::Sketch sketch;
  sketch.entities = {point(1, 0.0, 0.0), ellipse(10, 1, 18.0, 11.0, rotation + 4.0)};
  sketch.constraints = {{1, "coincident", {1, 0}, 0.0},
                        {2, "majorRadius", {10}, 20.0},
                        {3, "minorRadius", {10}, 10.0},
                        {4, "ellipseAngle", {10}, rotation}};
  return sketch;
}

// Perimeter of an ellipse by a fine polygon.
double perimeter(double a, double b) {
  double length = 0.0;
  constexpr int steps = 200000;
  for (int k = 0; k < steps; ++k) {
    const double t0 = 2.0 * pi * k / steps;
    const double t1 = 2.0 * pi * (k + 1) / steps;
    length += std::hypot(a * (std::cos(t1) - std::cos(t0)), b * (std::sin(t1) - std::sin(t0)));
  }
  return length;
}

Json pointJson(std::uint32_t id, double x, double y) { return {{"id", id}, {"type", "point"}, {"x", x}, {"y", y}}; }

}  // namespace

TEST_CASE("an ellipse has five degrees of freedom, taken by its centre, its radii and its rotation") {
  sketch::Sketch free;
  free.entities = {point(1, 3.0, 4.0), ellipse(10, 1, 20.0, 10.0, 0.0)};
  auto outcome = sketch::solve(free);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 5);
  CHECK(curve(outcome, 10).dof == 5);
  CHECK(curve(outcome, 10).state == "unconstrained");

  sketch::Sketch held = heldEllipse(30.0);
  outcome = sketch::solve(held);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 0);
  CHECK(outcome.redundant.empty());
  CHECK(curve(outcome, 10).constrained);
  CHECK(curve(outcome, 10).state == "fully");
  const Entity& shape = entity(held, 10);
  CHECK_THAT(shape.radius, WithinAbs(20.0, 1e-9));
  CHECK_THAT(shape.minorRadius, WithinAbs(10.0, 1e-9));
  CHECK_THAT(shape.rotation, WithinAbs(30.0, 1e-7));

  // Without the angle, the ellipse can still turn about its centre: one freedom.
  held.constraints.pop_back();
  outcome = sketch::solve(held);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 1);
  CHECK(curve(outcome, 10).state == "partially");
}

TEST_CASE("a point on an ellipse stays on it, a vertex included, and takes one freedom") {
  const std::array<std::array<double, 2>, 4> starts{{{3.0, 13.0}, {24.0, 0.5}, {0.2, -9.0}, {-15.0, 6.0}}};
  for (const auto& start : starts) {
    sketch::Sketch sketch = heldEllipse(0.0);
    sketch.entities.push_back(point(2, start[0], start[1]));
    sketch.constraints.push_back({5, "pointOnCircle", {2, 10}, 0.0});
    const auto outcome = sketch::solve(sketch);
    REQUIRE(outcome.solved);
    CHECK(outcome.dof == 1);
    CHECK(outcome.redundant.empty());
    CHECK_THAT(onEllipse(sketch, entity(sketch, 10), 2), WithinAbs(1.0, 1e-9));
  }

  // At a vertex exactly, held there by a second relation.
  sketch::Sketch vertex = heldEllipse(0.0);
  vertex.entities.push_back(point(2, 21.0, 0.3));
  vertex.constraints.push_back({5, "pointOnCircle", {2, 10}, 0.0});
  vertex.constraints.push_back({6, "pointOnLine", {2, sketch::xAxisLine}, 0.0});
  const auto outcome = sketch::solve(vertex);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 0);
  CHECK_THAT(entity(vertex, 2).x, WithinAbs(20.0, 1e-9));
  CHECK_THAT(entity(vertex, 2).y, WithinAbs(0.0, 1e-9));
}

TEST_CASE("a line tangent to an ellipse touches it, and sizes it") {
  // A horizontal line above an upright ellipse comes down to its top.
  sketch::Sketch sketch = heldEllipse(90.0);
  sketch.entities.insert(sketch.entities.end(), {point(2, -5.0, 26.0), point(3, 30.0, 27.0), {.id = 11, .type = "line", .p1 = 2, .p2 = 3}});
  sketch.constraints.push_back({5, "horizontal", {11}, 0.0});
  sketch.constraints.push_back({6, "tangent", {11, 10}, 0.0});
  auto outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.redundant.empty());
  CHECK_THAT(entity(sketch, 2).y, WithinAbs(20.0, 1e-9));
  CHECK_THAT(entity(sketch, 3).y, WithinAbs(20.0, 1e-9));
  // Two ends of a horizontal line, less the height the tangency sets.
  CHECK(outcome.dof == 2);

  // A fixed line x + y = 30 sets the major radius of an ellipse of minor radius 10:
  // the distance from the centre to the line is the root of (a² + b²) / 2.
  sketch::Sketch sized;
  sized.entities = {point(1, 0.0, 0.0), ellipse(10, 1, 25.0, 10.0, 0.0), point(2, 0.0, 30.0), point(3, 30.0, 0.0),
                    {.id = 11, .type = "line", .p1 = 2, .p2 = 3}};
  sized.constraints = {{1, "coincident", {1, 0}, 0.0}, {2, "minorRadius", {10}, 10.0},  {3, "ellipseAngle", {10}, 0.0},
                       {4, "fixed", {2}, 0.0},         {5, "fixed", {3}, 0.0},          {6, "tangent", {10, 11}, 0.0}};
  outcome = sketch::solve(sized);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 0);
  CHECK_THAT(entity(sized, 10).radius, WithinAbs(std::sqrt(800.0), 1e-7));

}

TEST_CASE("a part of an ellipse keeps its ends on it, with seven freedoms alone") {
  sketch::Sketch sketch;
  sketch.entities = {point(1, 0.0, 0.0), point(2, 20.0, 0.0), point(3, 0.0, 10.0),
                     {.id = 10, .type = "ellipse", .p1 = 2, .p2 = 3, .center = 1, .radius = 20.0, .minorRadius = 10.0}};
  auto outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 7);
  CHECK(curve(outcome, 10).state == "unconstrained");

  sketch.constraints = {{1, "coincident", {1, 0}, 0.0}, {2, "majorRadius", {10}, 30.0}, {3, "minorRadius", {10}, 12.0},
                        {4, "ellipseAngle", {10}, 0.0}};
  outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 2);
  CHECK_THAT(onEllipse(sketch, entity(sketch, 10), 2), WithinAbs(1.0, 1e-9));
  CHECK_THAT(onEllipse(sketch, entity(sketch, 10), 3), WithinAbs(1.0, 1e-9));

  sketch.entities.push_back({.id = 11, .type = "ellipse", .center = 1, .radius = 5.0, .minorRadius = 0.0});
  CHECK_THROWS_AS(sketch::solve(sketch), std::invalid_argument);
}

TEST_CASE("an ellipse is extruded to pi a b h, whole or as half closed by a line, and saved") {
  const Json xy = {{"type", "datum"}, {"name", "XY"}};
  const auto whole = [&](double cx, double cy, double rotation) {
    return Json{{"plane", xy},
                {"entities",
                 {pointJson(1, cx, cy), {{"id", 10}, {"type", "ellipse"}, {"center", 1}, {"radius", 20.0}, {"minorRadius", 10.0}, {"rotation", rotation}}}},
                {"constraints", Json::array()}};
  };
  const std::array<std::array<double, 3>, 3> placements{{{0.0, 0.0, 0.0}, {5.0, -3.0, 30.0}, {0.0, 0.0, 90.0}}};
  for (const auto& [cx, cy, rotation] : placements) {
    Document document;
    document.add("sketch", whole(cx, cy, rotation));
    document.add("extrude", {{"sketch", 1}, {"end", 5.0}, {"boolean", "new"}});
    REQUIRE(document.solid() != nullptr);
    const auto stats = document.solid()->stats();
    CHECK_THAT(stats.volume, WithinRel(pi * 20.0 * 10.0 * 5.0, 1e-7));
    // The side swept from the ellipse is integrated to a tolerance, the volume exactly.
    CHECK_THAT(stats.area, WithinRel(2.0 * pi * 20.0 * 10.0 + perimeter(20.0, 10.0) * 5.0, 2e-5));
    CHECK(stats.faces == 3);
    CHECK(stats.edges == 3);
    CHECK(stats.valid);
  }

  // Its minor radius the larger: the same ellipse turned a quarter.
  Document upright;
  Json taller = whole(0.0, 0.0, 0.0);
  taller["entities"][1]["minorRadius"] = 30.0;
  upright.add("sketch", taller);
  upright.add("extrude", {{"sketch", 1}, {"end", 2.0}, {"boolean", "new"}});
  REQUIRE(upright.solid() != nullptr);
  CHECK_THAT(upright.solid()->stats().volume, WithinRel(pi * 20.0 * 30.0 * 2.0, 1e-7));

  // The upper half, from (20, 0) counter-clockwise to (-20, 0), closed by a line.
  Document half;
  half.add("sketch", {{"plane", xy},
                      {"entities",
                       {pointJson(1, 0.0, 0.0), pointJson(2, 20.0, 0.0), pointJson(3, -20.0, 0.0), pointJson(4, -20.0, 0.0), pointJson(5, 20.0, 0.0),
                        {{"id", 10}, {"type", "ellipse"}, {"center", 1}, {"radius", 20.0}, {"minorRadius", 10.0}, {"p1", 2}, {"p2", 3}},
                        {{"id", 11}, {"type", "line"}, {"p1", 4}, {"p2", 5}}}},
                      {"constraints",
                       {{{"id", 20}, {"type", "coincident"}, {"refs", {3, 4}}}, {{"id", 21}, {"type", "coincident"}, {"refs", {5, 2}}},
                        {{"id", 22}, {"type", "coincident"}, {"refs", {1, 0}}}}}});
  half.add("extrude", {{"sketch", 1}, {"end", 4.0}, {"boolean", "new"}});
  REQUIRE(half.solid() != nullptr);
  auto stats = half.solid()->stats();
  CHECK_THAT(stats.volume, WithinRel(pi * 20.0 * 10.0 * 4.0 / 2.0, 1e-7));
  CHECK_THAT(stats.area, WithinRel(pi * 20.0 * 10.0 + (perimeter(20.0, 10.0) / 2.0 + 40.0) * 4.0, 2e-5));
  CHECK(stats.faces == 4);
  CHECK(stats.edges == 6);
  CHECK(stats.valid);

  const Document reopened = Document::load(half.save());
  REQUIRE(reopened.solid() != nullptr);
  stats = reopened.solid()->stats();
  CHECK_THAT(stats.volume, WithinRel(pi * 20.0 * 10.0 * 4.0 / 2.0, 1e-7));
  CHECK(stats.faces == 4);
}

TEST_CASE("a line below an ellipse is made tangent to its bottom, and a taller minor radius holds a point") {
  sketch::Sketch below = heldEllipse(90.0);
  below.entities.insert(below.entities.end(), {point(2, -5.0, -26.0), point(3, 30.0, -27.0), {.id = 11, .type = "line", .p1 = 2, .p2 = 3}});
  below.constraints.push_back({5, "horizontal", {11}, 0.0});
  below.constraints.push_back({6, "tangent", {10, 11}, 0.0});
  auto outcome = sketch::solve(below);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 2);
  CHECK_THAT(entity(below, 2).y, WithinAbs(-20.0, 1e-9));

  // Its minor radius three times its major one: the point near the end of the minor radius stays on it.
  sketch::Sketch tall;
  tall.entities = {point(1, 0.0, 0.0), ellipse(10, 1, 10.0, 30.0, 0.0), point(2, 0.5, 29.0)};
  tall.constraints = {{1, "coincident", {1, 0}, 0.0}, {2, "majorRadius", {10}, 10.0}, {3, "minorRadius", {10}, 30.0},
                      {4, "ellipseAngle", {10}, 0.0}, {5, "pointOnCircle", {2, 10}, 0.0}};
  outcome = sketch::solve(tall);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 1);
  CHECK(outcome.redundant.empty());
  CHECK_THAT(entity(tall, 10).radius, WithinAbs(10.0, 1e-9));
  CHECK_THAT(entity(tall, 10).minorRadius, WithinAbs(30.0, 1e-9));
  CHECK_THAT(onEllipse(tall, entity(tall, 10), 2), WithinAbs(1.0, 1e-9));
  CHECK(entity(tall, 2).y > 25.0);
}

TEST_CASE("a mirror or a pattern copy of an ellipse follows its radii and its rotation") {
  // `relation` places the copy's centre and, between the two ellipses, the end of its major radius.
  const auto copyOf = [](const std::string& relation, std::uint32_t about, double value) {
    sketch::Sketch sketch;
    sketch.entities = {point(1, -30.0, 0.0), ellipse(10, 1, 18.0, 9.0, 24.0), point(2, 28.0, 3.0), ellipse(11, 2, 15.0, 8.0, 100.0)};
    sketch.constraints = {{1, "fixed", {1}, 0.0},          {2, "majorRadius", {10}, 20.0}, {3, "minorRadius", {10}, 10.0},
                          {4, "ellipseAngle", {10}, 30.0}, {5, relation, {1, 2, about}, value}, {6, relation, {10, 11, about}, value}};
    const auto outcome = sketch::solve(sketch);
    REQUIRE(outcome.solved);
    CHECK(outcome.dof == 0);
    CHECK(outcome.redundant.empty());
    CHECK(curve(outcome, 11).state == "fully");
    CHECK_THAT(entity(sketch, 11).radius, WithinAbs(20.0, 1e-9));
    CHECK_THAT(entity(sketch, 11).minorRadius, WithinAbs(10.0, 1e-9));
    return sketch;
  };
  // The axis of the copy, the same for an ellipse turned half round: twice its angle, as a direction.
  const auto axisOf = [](double degrees) { return std::array<double, 2>{std::cos(degrees * pi / 90.0), std::sin(degrees * pi / 90.0)}; };
  const auto sameAxis = [&](const sketch::Sketch& sketch, double degrees) {
    const auto got = axisOf(entity(sketch, 11).rotation);
    const auto want = axisOf(degrees);
    CHECK_THAT(got[0], WithinAbs(want[0], 1e-9));
    CHECK_THAT(got[1], WithinAbs(want[1], 1e-9));
  };

  const sketch::Sketch mirrored = copyOf("symmetric", sketch::yAxisLine, 0.0);
  CHECK_THAT(entity(mirrored, 2).x, WithinAbs(30.0, 1e-9));
  sameAxis(mirrored, 150.0);
  const sketch::Sketch moved = copyOf("translated", sketch::xAxisLine, 50.0);
  CHECK_THAT(entity(moved, 2).x, WithinAbs(20.0, 1e-9));
  sameAxis(moved, 30.0);
  const sketch::Sketch turned = copyOf("rotated", sketch::originPoint, 90.0);
  CHECK_THAT(entity(turned, 2).y, WithinAbs(-30.0, 1e-9));
  sameAxis(turned, 120.0);
}

TEST_CASE("a quarter of an ellipse whose minor radius is the larger is extruded on its own side of the chord") {
  // From the end of its major radius counter-clockwise to the end of its minor one, closed by a chord:
  // a quarter less a triangle, where the other side would be three quarters and the triangle.
  const Json xy = {{"type", "datum"}, {"name", "XY"}};
  constexpr double a = 10.0;
  constexpr double b = 20.0;
  for (const double rotation : {0.0, 120.0}) {
    const double turn = rotation * pi / 180.0;
    const std::array<double, 2> u{std::cos(turn), std::sin(turn)};
    const std::array<double, 2> major{3.0 + a * u[0], -2.0 + a * u[1]};
    const std::array<double, 2> minor{3.0 - b * u[1], -2.0 + b * u[0]};
    Document document;
    document.add("sketch",
                 {{"plane", xy},
                  {"entities",
                   {pointJson(1, 3.0, -2.0), pointJson(2, major[0], major[1]), pointJson(3, minor[0], minor[1]), pointJson(4, minor[0], minor[1]),
                    pointJson(5, major[0], major[1]),
                    {{"id", 10}, {"type", "ellipse"}, {"center", 1}, {"radius", a}, {"minorRadius", b}, {"rotation", rotation}, {"p1", 2}, {"p2", 3}},
                    {{"id", 11}, {"type", "line"}, {"p1", 4}, {"p2", 5}}}},
                  {"constraints", {{{"id", 20}, {"type", "coincident"}, {"refs", {3, 4}}}, {{"id", 21}, {"type", "coincident"}, {"refs", {5, 2}}}}}});
    document.add("extrude", {{"sketch", 1}, {"end", 3.0}, {"boolean", "new"}});
    REQUIRE(document.solid() != nullptr);
    const auto stats = document.solid()->stats();
    CHECK_THAT(stats.volume, WithinRel((pi * a * b / 4.0 - a * b / 2.0) * 3.0, 1e-7));
    CHECK_THAT(stats.area, WithinRel(2.0 * (pi * a * b / 4.0 - a * b / 2.0) + (perimeter(a, b) / 4.0 + std::hypot(a, b)) * 3.0, 2e-5));
    CHECK(stats.faces == 4);
    CHECK(stats.edges == 6);
    CHECK(stats.valid);
  }
}

TEST_CASE("a circle tangent to an ellipse touches it outside or inside, as drawn, and takes one freedom") {
  // A circle of radius 3 with its centre on the x axis meets the vertex (20, 0) of the held ellipse.
  const auto touching = [](double startX) {
    sketch::Sketch sketch = heldEllipse(0.0);
    sketch.entities.insert(sketch.entities.end(), {point(2, startX, 0.4), {.id = 11, .type = "circle", .center = 2, .radius = 4.0}});
    sketch.constraints.push_back({5, "radius", {11}, 3.0});
    sketch.constraints.push_back({6, "pointOnLine", {2, sketch::xAxisLine}, 0.0});
    sketch.constraints.push_back({7, "tangent", {11, 10}, 0.0});
    const auto outcome = sketch::solve(sketch);
    REQUIRE(outcome.solved);
    CHECK(outcome.dof == 0);
    CHECK(outcome.redundant.empty());
    return entity(sketch, 2).x;
  };
  CHECK_THAT(touching(27.0), WithinAbs(23.0, 1e-7));
  CHECK_THAT(touching(14.0), WithinAbs(17.0, 1e-7));

  // Free curves: five freedoms of the ellipse and three of the circle, less the tangency.
  sketch::Sketch free;
  free.entities = {point(1, 0.0, 0.0), ellipse(10, 1, 20.0, 10.0, 30.0), point(2, 5.0, 30.0), {.id = 11, .type = "circle", .center = 2, .radius = 6.0}};
  free.constraints = {{1, "tangent", {10, 11}, 0.0}};
  const auto outcome = sketch::solve(free);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 7);
  CHECK(outcome.redundant.empty());
}

TEST_CASE("two ellipses are made tangent, concentric and equal") {
  // An ellipse 8 by 4 with its centre on the y axis comes down onto the top of the held one.
  sketch::Sketch stacked = heldEllipse(0.0);
  stacked.entities.insert(stacked.entities.end(), {point(2, 0.5, 17.0), ellipse(11, 2, 8.0, 4.0, 0.0)});
  stacked.constraints.insert(stacked.constraints.end(), {{5, "majorRadius", {11}, 8.0},
                                                         {6, "minorRadius", {11}, 4.0},
                                                         {7, "ellipseAngle", {11}, 0.0},
                                                         {8, "pointOnLine", {2, sketch::yAxisLine}, 0.0},
                                                         {9, "tangent", {10, 11}, 0.0}});
  auto outcome = sketch::solve(stacked);
  REQUIRE(outcome.solved);
  CHECK(outcome.dof == 0);
  CHECK(outcome.redundant.empty());
  CHECK_THAT(entity(stacked, 2).y, WithinAbs(14.0, 1e-7));
  CHECK_THAT(entity(stacked, 2).x, WithinAbs(0.0, 1e-7));

  // Concentric with a circle and equal to a second ellipse, which keeps its centre and its rotation free.
  sketch::Sketch related = heldEllipse(0.0);
  related.entities.insert(related.entities.end(), {point(2, 3.0, 2.0), {.id = 11, .type = "circle", .center = 2, .radius = 4.0}, point(3, 40.0, 5.0),
                                                   ellipse(12, 3, 15.0, 6.0, 10.0)});
  related.constraints.insert(related.constraints.end(), {{5, "concentric", {11, 10}, 0.0}, {6, "equalRadius", {12, 10}, 0.0}});
  outcome = sketch::solve(related);
  REQUIRE(outcome.solved);
  CHECK(outcome.redundant.empty());
  CHECK_THAT(entity(related, 2).x, WithinAbs(0.0, 1e-9));
  CHECK_THAT(entity(related, 2).y, WithinAbs(0.0, 1e-9));
  CHECK_THAT(entity(related, 12).radius, WithinAbs(20.0, 1e-7));
  CHECK_THAT(entity(related, 12).minorRadius, WithinAbs(10.0, 1e-7));
  CHECK(curve(outcome, 12).dof == 3);
  CHECK(curve(outcome, 11).dof == 1);
  CHECK(outcome.dof == 4);

  sketch::Sketch mixed = heldEllipse(0.0);
  mixed.entities.insert(mixed.entities.end(), {point(2, 40.0, 0.0), {.id = 11, .type = "circle", .center = 2, .radius = 5.0}});
  mixed.constraints.push_back({5, "equalRadius", {10, 11}, 0.0});
  CHECK_THROWS_AS(sketch::solve(mixed), std::invalid_argument);
}

TEST_CASE("an arc tangent to a part of an ellipse at their common end has its centre on the normal there") {
  sketch::Sketch sketch;
  sketch.entities = {point(1, 0.0, 0.0),
                     point(2, 20.0, 0.0),
                     point(3, -20.0, 0.0),
                     {.id = 10, .type = "ellipse", .p1 = 2, .p2 = 3, .center = 1, .radius = 20.0, .minorRadius = 10.0},
                     point(4, 25.0, 0.8),
                     point(5, 20.0, 0.0),
                     point(6, 25.0, -4.2),
                     {.id = 11, .type = "arc", .p1 = 6, .p2 = 5, .center = 4}};
  sketch.constraints = {{1, "coincident", {1, 0}, 0.0},          {2, "majorRadius", {10}, 20.0}, {3, "minorRadius", {10}, 10.0},
                        {4, "ellipseAngle", {10}, 0.0},          {5, "coincident", {5, 2}, 0.0}, {6, "tangent", {10, 11}, 0.0}};
  const auto outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.redundant.empty());
  // The two ends of the part move on the ellipse; the arc keeps its centre and its other end, less the tangency.
  CHECK(outcome.dof == 4);
  const Entity& end = entity(sketch, 2);
  const Entity& centre = entity(sketch, 4);
  // The normal of the ellipse at (x, y) runs along (x / a², y / b²).
  const double nx = end.x / 400.0;
  const double ny = end.y / 100.0;
  CHECK_THAT(nx * (centre.y - end.y) - ny * (centre.x - end.x), WithinAbs(0.0, 1e-9));
  CHECK_THAT(onEllipse(sketch, entity(sketch, 10), 2), WithinAbs(1.0, 1e-9));
}

TEST_CASE("Fixed on an ellipse holds its whole shape, the ends of a part included") {
  sketch::Sketch whole;
  whole.entities = {point(1, 3.0, 4.0), ellipse(10, 1, 20.0, 10.0, 25.0), point(2, -10.0, 40.0), point(3, 30.0, 41.0), {.id = 11, .type = "line", .p1 = 2, .p2 = 3}};
  whole.constraints = {{1, "fixed", {10}, 0.0}};
  auto outcome = sketch::solve(whole);
  REQUIRE(outcome.solved);
  CHECK(curve(outcome, 10).dof == 0);
  CHECK(curve(outcome, 10).state == "fully");
  CHECK(outcome.dof == 4);

  // A line made tangent moves to the ellipse, which does not move.
  whole.constraints.push_back({2, "horizontal", {11}, 0.0});
  whole.constraints.push_back({3, "tangent", {11, 10}, 0.0});
  outcome = sketch::solve(whole);
  REQUIRE(outcome.solved);
  CHECK(outcome.redundant.empty());
  CHECK(outcome.dof == 2);
  const Entity& shape = entity(whole, 10);
  CHECK_THAT(shape.radius, WithinAbs(20.0, 1e-9));
  CHECK_THAT(shape.minorRadius, WithinAbs(10.0, 1e-9));
  CHECK_THAT(shape.rotation, WithinAbs(25.0, 1e-7));
  CHECK_THAT(entity(whole, 1).x, WithinAbs(3.0, 1e-9));
  const double turn = 25.0 * pi / 180.0;
  CHECK_THAT(entity(whole, 2).y, WithinAbs(4.0 + std::hypot(20.0 * std::sin(turn), 10.0 * std::cos(turn)), 1e-7));

  sketch::Sketch part;
  part.entities = {point(1, 0.0, 0.0), point(2, 20.0, 0.0), point(3, 0.0, 10.0), {.id = 10, .type = "ellipse", .p1 = 2, .p2 = 3, .center = 1, .radius = 20.0, .minorRadius = 10.0}};
  part.constraints = {{1, "fixed", {10}, 0.0}};
  outcome = sketch::solve(part);
  REQUIRE(outcome.solved);
  CHECK(outcome.redundant.empty());
  CHECK(outcome.dof == 0);
  CHECK(curve(outcome, 10).state == "fully");
}

TEST_CASE("an ellipse sized by its tangency to a fixed circle is extruded to pi a b h") {
  const Json xy = {{"type", "datum"}, {"name", "XY"}};
  Document document;
  document.add("sketch", {{"plane", xy},
                          {"entities",
                           {pointJson(1, 0.0, 0.0), {{"id", 10}, {"type", "ellipse"}, {"center", 1}, {"radius", 22.0}, {"minorRadius", 10.0}, {"rotation", 0.0}},
                            pointJson(2, 30.0, 0.0), {{"id", 11}, {"type", "circle"}, {"center", 2}, {"radius", 5.0}, {"construction", true}}}},
                          {"constraints",
                           {{{"id", 20}, {"type", "coincident"}, {"refs", {1, 0}}}, {{"id", 21}, {"type", "minorRadius"}, {"refs", {10}}, {"value", 10.0}},
                            {{"id", 22}, {"type", "ellipseAngle"}, {"refs", {10}}, {"value", 0.0}}, {{"id", 23}, {"type", "fixed"}, {"refs", {2}}},
                            {{"id", 24}, {"type", "radius"}, {"refs", {11}}, {"value", 5.0}}, {{"id", 25}, {"type", "tangent"}, {"refs", {10, 11}}}}}});
  document.add("extrude", {{"sketch", 1}, {"end", 2.0}, {"boolean", "new"}});
  REQUIRE(document.solid() != nullptr);
  const auto stats = document.solid()->stats();
  // The ellipse reaches 25 along x, outside the circle of construction.
  CHECK_THAT(stats.volume, WithinRel(pi * 25.0 * 10.0 * 2.0, 1e-7));
  CHECK(stats.faces == 3);
  CHECK(stats.edges == 3);
  CHECK(stats.valid);
}

