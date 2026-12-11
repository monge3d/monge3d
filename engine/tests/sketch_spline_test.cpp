// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <array>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <map>
#include <numbers>
#include <stdexcept>
#include <string>
#include <vector>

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

const Entity& entity(const sketch::Sketch& sketch, std::uint32_t id) {
  for (const Entity& candidate : sketch.entities) {
    if (candidate.id == id) {
      return candidate;
    }
  }
  throw std::out_of_range("no such entity");
}

// Area and centroid of the region a closed chain of cubic Bezier segments bounds, by a fine polygon.
struct Moments {
  double area = 0.0;
  double cx = 0.0;
};
Moments momentsOf(const std::vector<std::array<double, 2>>& poles) {
  std::vector<std::array<double, 2>> outline;
  for (std::size_t s = 0; s + 3 < poles.size(); s += 3) {
    for (int k = 0; k < 2000; ++k) {
      const double t = k / 2000.0;
      const double u = 1.0 - t;
      const std::array<double, 4> b = {u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t};
      outline.push_back({b[0] * poles[s][0] + b[1] * poles[s + 1][0] + b[2] * poles[s + 2][0] + b[3] * poles[s + 3][0],
                         b[0] * poles[s][1] + b[1] * poles[s + 1][1] + b[2] * poles[s + 2][1] + b[3] * poles[s + 3][1]});
    }
  }
  Moments m;
  double sx = 0.0;
  for (std::size_t k = 0; k < outline.size(); ++k) {
    const auto& a = outline[k];
    const auto& b = outline[(k + 1) % outline.size()];
    const double cross = a[0] * b[1] - b[0] * a[1];
    m.area += cross / 2.0;
    sx += (a[0] + b[0]) * cross / 6.0;
  }
  m.cx = sx / m.area;
  m.area = std::abs(m.area);
  return m;
}

Json pointJson(std::uint32_t id, double x, double y) { return {{"id", id}, {"type", "point"}, {"x", x}, {"y", y}}; }

// A closed spline through four points around (cx, 0) on the plane given.
Json closedSpline(const Json& plane, double cx) {
  return {{"plane", plane},
          {"entities",
           {pointJson(1, cx + 6.0, 0.0), pointJson(2, cx, 4.0), pointJson(3, cx - 5.0, 0.0), pointJson(4, cx, -3.0),
            {{"id", 10}, {"type", "spline"}, {"points", {1, 2, 3, 4}}, {"closed", true}}}},
          {"constraints", Json::array()}};
}

}  // namespace

TEST_CASE("a spline through points passes through them, and its points take constraints and drags") {
  sketch::Sketch sketch;
  sketch.entities = {point(1, 0.0, 0.0), point(2, 10.0, 6.0), point(3, 20.0, 2.0), point(4, 30.0, 8.0),
                     {.id = 10, .type = "spline", .points = {1, 2, 3, 4}}};
  sketch.constraints = {{1, "coincident", {1, 0}, 0.0}, {2, "distance", {1, 4}, 35.0}};
  auto outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK_THAT(std::hypot(entity(sketch, 4).x, entity(sketch, 4).y), WithinAbs(35.0, 1e-9));
  // Eight coordinates, less two for the origin and one for the distance.
  CHECK(outcome.dof == 5);
  REQUIRE(outcome.curves.size() == 1);
  CHECK(outcome.curves[0].dof == 5);
  CHECK(outcome.curves[0].state == "partially");

  const auto shape = sketch::splineShape(sketch, entity(sketch, 10));
  REQUIRE(shape.poles.size() == 10);
  for (std::size_t k = 0; k < 4; ++k) {
    CHECK_THAT(shape.poles[3 * k][0], WithinAbs(entity(sketch, static_cast<std::uint32_t>(k + 1)).x, 1e-12));
    CHECK_THAT(shape.poles[3 * k][1], WithinAbs(entity(sketch, static_cast<std::uint32_t>(k + 1)).y, 1e-12));
  }
  CHECK(shape.multiplicities == std::vector<int>{4, 3, 3, 4});

  outcome = sketch::solve(sketch, sketch::Drag{2, 12.0, 9.0});
  REQUIRE(outcome.solved);
  CHECK_THAT(entity(sketch, 2).x, WithinAbs(12.0, 1e-6));
  CHECK_THAT(entity(sketch, 2).y, WithinAbs(9.0, 1e-6));
}

TEST_CASE("an end of a spline tangent to a line leaves along it, and follows it when the line turns") {
  sketch::Sketch sketch;
  sketch.entities = {point(1, 0.0, 0.0),  point(2, 10.0, 0.0), point(3, 20.0, 8.0), point(4, 30.0, 0.0),
                     {.id = 11, .type = "line", .p1 = 1, .p2 = 2},
                     {.id = 10, .type = "spline", .points = {2, 3, 4}}};
  sketch.constraints = {{1, "fixed", {1}, 0.0}, {2, "fixed", {2}, 0.0}};
  sketch::Constraint tangent{3, "splineTangent", {10, 11}, 0.0};
  tangent.ends = "start";
  sketch.constraints.push_back(tangent);
  auto outcome = sketch::solve(sketch);
  REQUIRE(outcome.solved);
  CHECK(outcome.redundant.empty());
  auto shape = sketch::splineShape(sketch, entity(sketch, 10));
  CHECK_THAT(shape.poles[1][1], WithinAbs(0.0, 1e-12));
  CHECK(shape.poles[1][0] > 10.0);

  // The line turned: the spline leaves along it again.
  sketch.entities[0].y = -10.0;
  REQUIRE(sketch::solve(sketch).solved);
  shape = sketch::splineShape(sketch, entity(sketch, 10));
  const double dx = shape.poles[1][0] - 10.0;
  const double dy = shape.poles[1][1];
  CHECK_THAT(dy / dx, WithinAbs(1.0, 1e-9));

  // The sense is the one stored: the next point crossing the normal of the line does not flip it.
  sketch.entities[0].y = 0.0;
  sketch.entities[2].x = 4.0;
  shape = sketch::splineShape(sketch, entity(sketch, 10));
  CHECK_THAT(shape.poles[1][1], WithinAbs(0.0, 1e-12));
  CHECK(shape.poles[1][0] > 10.0);
  sketch.constraints.back().sector = {-1, 1};
  shape = sketch::splineShape(sketch, entity(sketch, 10));
  CHECK(shape.poles[1][0] < 10.0);

  // Only an open spline through points takes an end tangent.
  sketch.entities.back().byPoles = true;
  CHECK_THROWS_AS(sketch::solve(sketch), std::invalid_argument);
}

TEST_CASE("a spline by poles is clamped to its end poles, its degree lowered to fit them") {
  sketch::Sketch sketch;
  sketch.entities = {point(1, 0.0, 0.0), point(2, 10.0, 10.0), point(3, 20.0, 0.0),
                     {.id = 10, .type = "spline", .points = {1, 2, 3}, .byPoles = true, .degree = 3}};
  REQUIRE(sketch::solve(sketch).solved);
  auto shape = sketch::splineShape(sketch, entity(sketch, 10));
  CHECK(shape.degree == 2);
  CHECK(shape.multiplicities == std::vector<int>{3, 3});
  sketch.entities.back().closed = true;
  shape = sketch::splineShape(sketch, entity(sketch, 10));
  CHECK(shape.periodic);
  CHECK(shape.knots.size() == 4);
}

TEST_CASE("a spline closing a loop with lines is extruded, and a closed spline revolved, to the area it bounds") {
  const Json xy = {{"type", "datum"}, {"name", "XY"}};
  // A straight spline as the top side of a 40 x 10 rectangle: its area is exact.
  Document straight;
  straight.add("sketch", {{"plane", xy},
                          {"entities",
                           {pointJson(1, 0.0, 0.0), pointJson(2, 40.0, 0.0), pointJson(3, 40.0, 10.0), pointJson(4, 20.0, 10.0),
                            pointJson(5, 0.0, 10.0),
                            {{"id", 11}, {"type", "line"}, {"p1", 1}, {"p2", 2}},
                            {{"id", 12}, {"type", "line"}, {"p1", 2}, {"p2", 3}},
                            {{"id", 13}, {"type", "spline"}, {"points", {3, 4, 5}}},
                            {{"id", 14}, {"type", "line"}, {"p1", 5}, {"p2", 1}}}},
                          {"constraints", Json::array()}});
  straight.add("extrude", {{"sketch", 1}, {"end", 5.0}, {"boolean", "new"}});
  REQUIRE(straight.solid() != nullptr);
  auto stats = straight.solid()->stats();
  CHECK_THAT(stats.volume, WithinRel(2000.0, 1e-9));
  CHECK_THAT(stats.area, WithinRel(2.0 * 400.0 + 2.0 * (40.0 + 10.0) * 5.0, 1e-9));
  CHECK(stats.faces == 6);
  CHECK(stats.edges == 12);
  CHECK(stats.valid);

  // A closed spline extruded: the area is that of its Bezier pieces.
  sketch::Sketch alone = model::sketchFromJson(closedSpline(xy, 0.0));
  const Moments moments = momentsOf(sketch::splineShape(alone, entity(alone, 10)).poles);
  CHECK(moments.area > 0.5 * 11.0 * 7.0);
  CHECK(moments.area < 11.0 * 7.0);
  Document closed;
  closed.add("sketch", closedSpline(xy, 0.0));
  closed.add("extrude", {{"sketch", 1}, {"end", 2.0}, {"boolean", "new"}});
  REQUIRE(closed.solid() != nullptr);
  stats = closed.solid()->stats();
  CHECK_THAT(stats.volume, WithinRel(2.0 * moments.area, 1e-5));
  CHECK(stats.faces == 3);
  CHECK(stats.edges == 3);
  CHECK(stats.valid);

  // Revolved about the Z axis from 20 off it, by the theorem of Pappus.
  Document turned;
  turned.add("sketch", closedSpline({{"type", "datum"}, {"name", "XZ"}}, 20.0));
  turned.add("revolve", {{"sketch", 1}, {"axis", {{"type", "datum"}, {"name", "Z"}}}});
  REQUIRE(turned.solid() != nullptr);
  sketch::Sketch far = model::sketchFromJson(closedSpline(xy, 20.0));
  const Moments around = momentsOf(sketch::splineShape(far, entity(far, 10)).poles);
  CHECK_THAT(around.area, WithinRel(moments.area, 1e-9));
  stats = turned.solid()->stats();
  // The volume of a surface of revolution on a B-spline is integrated less finely than a prism's.
  CHECK_THAT(stats.volume, WithinRel(2.0 * pi * std::abs(around.cx) * around.area, 1e-3));
  CHECK(stats.valid);

  // Saved and reopened, the spline makes the same solid.
  const Document reopened = Document::load(closed.save());
  REQUIRE(reopened.solid() != nullptr);
  CHECK_THAT(reopened.solid()->stats().volume, WithinRel(2.0 * moments.area, 1e-5));
  const Json saved = Json::parse(closed.save());
  CHECK(saved.dump().find("\"closed\":true") != std::string::npos);
}

TEST_CASE("a spline beside a closed spline is extruded, and a spline crossing itself is refused") {
  const Json xy = {{"type", "datum"}, {"name", "XY"}};
  // A spline arched over a line between its ends, and away from it a closed spline.
  Json both = closedSpline(xy, 60.0);
  for (const Json& added : {pointJson(21, 0.0, 0.0), pointJson(22, 12.0, 15.0), pointJson(23, 24.0, -2.0),
                            Json{{"id", 30}, {"type", "spline"}, {"points", {21, 22, 23}}},
                            Json{{"id", 31}, {"type", "line"}, {"p1", 23}, {"p2", 21}}}) {
    both["entities"].push_back(added);
  }
  Document document;
  document.add("sketch", both);
  // The moments of inertia of such a body, integrated to a tolerance, took minutes with sanitizers: the
  // extrusion and its measures work out only its volume and centre.
  const auto started = std::chrono::steady_clock::now();
  document.add("extrude", {{"sketch", 1}, {"end", 5.0}, {"boolean", "new"}});
  const sketch::Sketch drawn = model::sketchFromJson(both);
  const double arch = momentsOf(sketch::splineShape(drawn, entity(drawn, 30)).poles).area;
  const double round = momentsOf(sketch::splineShape(drawn, entity(drawn, 10)).poles).area;
  double volume = 0.0;
  int faces = 0;
  int edges = 0;
  for (const model::Body& body : document.bodies()) {
    const auto stats = body.solid.stats();
    volume += stats.volume;
    faces += stats.faces;
    edges += stats.edges;
    CHECK(stats.valid);
  }
  CHECK(std::chrono::steady_clock::now() - started < std::chrono::seconds(5));
  CHECK_THAT(volume, WithinRel(5.0 * (arch + round), 1e-3));
  CHECK(faces == 7);
  CHECK(edges == 9);

  // A closed spline through points taken across: a figure eight.
  Document eight;
  eight.add("sketch", {{"plane", xy},
                       {"entities",
                        {pointJson(1, -10.0, 5.0), pointJson(2, 10.0, -5.0), pointJson(3, 10.0, 5.0), pointJson(4, -10.0, -5.0),
                         {{"id", 10}, {"type", "spline"}, {"points", {1, 2, 3, 4}}, {"closed", true}}}},
                       {"constraints", Json::array()}});
  std::string refusal;
  try {
    eight.add("extrude", {{"sketch", 1}, {"end", 5.0}, {"boolean", "new"}});
  } catch (const std::exception& error) {
    refusal = error.what();
  }
  CHECK(refusal.find("cross or overlap") != std::string::npos);
}

TEST_CASE("a sketch whose references hold null is refused in words") {
  Json sketch = closedSpline({{"type", "datum"}, {"name", "XY"}}, 0.0);
  sketch["constraints"].push_back({{"id", 20}, {"type", "fixed"}, {"refs", Json::array({nullptr})}});
  CHECK_THROWS_AS(model::sketchFromJson(sketch), std::invalid_argument);
  sketch["constraints"] = Json::array();
  sketch["entities"][4]["points"] = Json::array({1, 2, nullptr, 4});
  CHECK_THROWS_AS(model::sketchFromJson(sketch), std::invalid_argument);
}

namespace {

// A spur gear of module 2 and 20 degrees, each flank one cubic by poles, its root a radial line: the
// profile area by a fine polygon. With `held`, every point is fixed, the reference, base and tip circles
// are drawn for construction and held by a fixed point, and a bore of radius 5 is cut out of the area.
struct GearProfile {
  Json sketch;
  double area = 0.0;
  double rf = 0.0;
  double ra = 0.0;
};
GearProfile gearProfile(int teeth, bool held) {
  using P = std::array<double, 2>;
  const double m = 2.0;
  const double alpha = 20.0 * pi / 180.0;
  const double r = m * teeth / 2.0;
  const double rb = r * std::cos(alpha);
  const double ra = r + m;
  const double rf = r - 1.25 * m;
  // Half the tooth angle at the base circle for a tooth pi m / 2 thick at the reference circle.
  const double base = pi / (2.0 * teeth) + std::tan(alpha) - alpha;
  const auto flank = [&](double t) -> P {
    const double R = rb * std::sqrt(1.0 + t * t);
    const double psi = base - (t - std::atan(t));
    return {R * std::cos(psi), -R * std::sin(psi)};
  };
  const auto turned = [](P p, double a) -> P { return {p[0] * std::cos(a) - p[1] * std::sin(a), p[0] * std::sin(a) + p[1] * std::cos(a)}; };
  const auto mirrored = [](P p) -> P { return {p[0], -p[1]}; };
  const double t0 = 0.1;
  const double t1 = std::sqrt((ra / rb) * (ra / rb) - 1.0);
  const auto slope = [&](double t) -> P {
    const P a = flank(t - 1e-7);
    const P b = flank(t + 1e-7);
    return {(b[0] - a[0]) / 2e-7, (b[1] - a[1]) / 2e-7};
  };
  // One cubic of the flank's ends and end tangents.
  const double k = (t1 - t0) / 3.0;
  const P s0 = flank(t0);
  const P s3 = flank(t1);
  const std::array<P, 4> poles = {s0, P{s0[0] + slope(t0)[0] * k, s0[1] + slope(t0)[1] * k}, P{s3[0] - slope(t1)[0] * k, s3[1] - slope(t1)[1] * k}, s3};
  const double startAngle = std::atan2(s0[1], s0[0]);
  const P root = {rf * std::cos(startAngle), rf * std::sin(startAngle)};

  Json entities = Json::array();
  std::map<std::uint32_t, P> where;
  std::vector<P> outline;
  std::uint32_t next = 1;
  const auto add = [&](P p) {
    entities.push_back(pointJson(next, p[0], p[1]));
    where[next] = p;
    return next++;
  };
  const std::uint32_t centre = add({0.0, 0.0});
  // Per tooth: lower root, the four poles of the lower flank, then those of the upper flank, upper root.
  std::vector<std::array<std::uint32_t, 10>> ids;
  for (int tooth = 0; tooth < teeth; ++tooth) {
    const double a = 2.0 * pi * tooth / teeth;
    std::array<std::uint32_t, 10> one{};
    one[0] = add(turned(root, a));
    for (std::size_t j = 0; j < 4; ++j) {
      one[1 + j] = add(turned(poles[j], a));
      one[5 + j] = add(turned(mirrored(poles[3 - j]), a));
    }
    one[9] = add(turned(mirrored(root), a));
    ids.push_back(one);
  }
  const auto arc = [&](std::uint32_t from, std::uint32_t to, double radius) {
    entities.push_back({{"id", next++}, {"type", "arc"}, {"center", centre}, {"p1", from}, {"p2", to}});
    const double start = std::atan2(where[from][1], where[from][0]);
    double sweep = std::atan2(where[to][1], where[to][0]) - start;
    if (sweep < 0.0) {
      sweep += 2.0 * pi;
    }
    for (int s = 0; s < 400; ++s) {
      outline.push_back({radius * std::cos(start + sweep * s / 400.0), radius * std::sin(start + sweep * s / 400.0)});
    }
  };
  const auto line = [&](std::uint32_t from, std::uint32_t to) {
    entities.push_back({{"id", next++}, {"type", "line"}, {"p1", from}, {"p2", to}});
    outline.push_back(where[from]);
  };
  const auto spline = [&](std::uint32_t a, std::uint32_t b, std::uint32_t c, std::uint32_t d) {
    entities.push_back({{"id", next++}, {"type", "spline"}, {"points", {a, b, c, d}}, {"poles", true}, {"degree", 3}});
    const P p0 = where[a], p1 = where[b], p2 = where[c], p3 = where[d];
    for (int s = 0; s < 400; ++s) {
      const double u = s / 400.0;
      const std::array<double, 4> w = {(1 - u) * (1 - u) * (1 - u), 3 * u * (1 - u) * (1 - u), 3 * u * u * (1 - u), u * u * u};
      outline.push_back({w[0] * p0[0] + w[1] * p1[0] + w[2] * p2[0] + w[3] * p3[0], w[0] * p0[1] + w[1] * p1[1] + w[2] * p2[1] + w[3] * p3[1]});
    }
  };
  for (int tooth = 0; tooth < teeth; ++tooth) {
    const auto& one = ids[static_cast<std::size_t>(tooth)];
    const auto& before = ids[static_cast<std::size_t>((tooth + teeth - 1) % teeth)];
    arc(before[9], one[0], rf);
    line(one[0], one[1]);
    spline(one[1], one[2], one[3], one[4]);
    arc(one[4], one[5], ra);
    spline(one[5], one[6], one[7], one[8]);
    line(one[8], one[9]);
  }
  double area = 0.0;
  for (std::size_t s = 0; s < outline.size(); ++s) {
    const P& a = outline[s];
    const P& b = outline[(s + 1) % outline.size()];
    area += (a[0] * b[1] - b[0] * a[1]) / 2.0;
  }

  Json constraints = Json::array();
  if (held) {
    for (const double radius : {r, rb, ra}) {
      const std::uint32_t on = add({radius, 0.0});
      entities.push_back({{"id", next}, {"type", "circle"}, {"center", centre}, {"radius", radius}, {"construction", true}});
      constraints.push_back({{"id", 100000 + next}, {"type", "pointOnCircle"}, {"refs", {on, next}}});
      ++next;
    }
    entities.push_back({{"id", next++}, {"type", "circle"}, {"center", centre}, {"radius", 5.0}});
    area -= pi * 25.0;
    for (const auto& [id, at] : where) {
      constraints.push_back({{"id", 200000 + id}, {"type", "fixed"}, {"refs", {id}}});
    }
  }
  return {{{"plane", {{"type", "datum"}, {"name", "XY"}}}, {"entities", entities}, {"constraints", constraints}}, area, rf, ra};
}

}  // namespace

TEST_CASE("a gear profile of arcs, lines and cubic splines by poles sharing their ends extrudes to a valid solid") {
  constexpr int teeth = 8;
  const GearProfile profile = gearProfile(teeth, false);
  CHECK(profile.area > pi * profile.rf * profile.rf);
  CHECK(profile.area < pi * profile.ra * profile.ra);

  Document gear;
  gear.add("sketch", profile.sketch);
  gear.add("extrude", {{"sketch", 1}, {"end", 5.0}, {"boolean", "new"}});
  REQUIRE(gear.solid() != nullptr);
  const auto stats = gear.solid()->stats();
  CHECK(stats.valid);
  CHECK(stats.faces == 6 * teeth + 2);
  CHECK(stats.edges == 3 * 6 * teeth);
  CHECK_THAT(stats.volume, WithinRel(5.0 * profile.area, 1e-4));
}

TEST_CASE("a held gear of 27 teeth with its bore is solved and extruded in a bounded time") {
  constexpr int teeth = 27;
  const GearProfile profile = gearProfile(teeth, true);
  const auto began = std::chrono::steady_clock::now();
  Document gear;
  gear.add("sketch", profile.sketch);
  gear.add("extrude", {{"sketch", 1}, {"end", 10.0}, {"boolean", "new"}});
  REQUIRE(gear.solid() != nullptr);
  const auto stats = gear.solid()->stats();
  const double seconds = std::chrono::duration<double>(std::chrono::steady_clock::now() - began).count();
  CHECK(stats.valid);
  CHECK(stats.faces == 6 * teeth + 3);
  CHECK(stats.edges == 3 * 6 * teeth + 3);
  CHECK_THAT(stats.volume, WithinRel(10.0 * profile.area, 1e-4));
  // Generous for a sanitized debug build on a loaded bench; the release build takes well under a second.
  CHECK(seconds < 30.0);
}
