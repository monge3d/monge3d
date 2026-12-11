// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "wireframe_support.hpp"

using namespace support;

namespace {

std::string kindOf(const Document& document, const std::string& body) {
  const Json state = document.state();
  for (const auto& entry : state["bodies"]) {
    if (entry["name"] == body) {
      return entry["kind"].get<std::string>();
    }
  }
  return "no such body";
}

kernel::ShapeStats statsOf(const Document& document, const std::string& body) { return bodyOf(document, body).stats(); }

// `added`: the last step added a feature; otherwise it updated one, which undo gives back its former parameters.
void checkHistory(Document& document, bool added = true) {
  const Json with = document.state()["features"];
  const Json bodies = document.state()["bodies"];
  document.undo();
  CHECK(document.state()["features"].size() == with.size() - (added ? 1 : 0));
  if (!added) {
    CHECK(document.state()["features"] != with);
  }
  document.redo();
  CHECK(document.state()["features"] == with);
  CHECK(document.state()["bodies"] == bodies);
  checkSound(document);
}

// The area of the ruled surface between (10u, 0, 0) and (10u, 10, 10(1 - u)):
// 100 times the integral of sqrt(1 + v^2 + (1 - u)^2) over the unit square.
double twistedArea() {
  constexpr int steps = 400;
  double sum = 0.0;
  for (int i = 0; i < steps; ++i) {
    for (int j = 0; j < steps; ++j) {
      const double u = (i + 0.5) / steps;
      const double v = (j + 0.5) / steps;
      sum += std::sqrt(1.0 + v * v + (1.0 - u) * (1.0 - u));
    }
  }
  return 100.0 * sum / (steps * steps);
}

Json squareOnXZ(double x, double z, double half) {
  return {{"point", at(x - half, 0.0, z - half)}, {"point2", at(x + half, 0.0, z + half)}, {"plane", datum("XZ")}};
}

// The ruled solid between the square of corners (+-10, +-10, 0) and the circle
// of radius 5 about (0, 0, h), each corner matched to the point of the circle in
// its direction and the sides to the quarters between: horizontal slices are
// (1 - t) P + t Q, whose area is integrated over t with the mixed term sampled.
double squareToCircleVolume(double h) {
  constexpr int steps = 40000;
  const auto square = [](double s) {
    const double turn = 4.0 * s;
    const int side = std::min(static_cast<int>(turn), 3);
    const double u = turn - side;
    const std::array<std::array<double, 2>, 5> corners{{{-10.0, -10.0}, {10.0, -10.0}, {10.0, 10.0}, {-10.0, 10.0}, {-10.0, -10.0}}};
    return std::array<double, 2>{corners[side][0] + u * (corners[side + 1][0] - corners[side][0]),
                                 corners[side][1] + u * (corners[side + 1][1] - corners[side][1])};
  };
  const auto circle = [](double s) {
    const double angle = 1.25 * pi + 2.0 * pi * s;
    return std::array<double, 2>{5.0 * std::cos(angle), 5.0 * std::sin(angle)};
  };
  const auto cross = [](const std::array<double, 2>& a, const std::array<double, 2>& b) { return a[0] * b[1] - a[1] * b[0]; };
  double mixed = 0.0;
  for (int k = 0; k < steps; ++k) {
    const double s0 = static_cast<double>(k) / steps;
    const double s1 = static_cast<double>(k + 1) / steps;
    const auto p0 = square(s0);
    const auto p1 = square(s1);
    const auto q0 = circle(s0);
    const auto q1 = circle(s1);
    const std::array<double, 2> p{(p0[0] + p1[0]) / 2.0, (p0[1] + p1[1]) / 2.0};
    const std::array<double, 2> q{(q0[0] + q1[0]) / 2.0, (q0[1] + q1[1]) / 2.0};
    mixed += cross(p, {q1[0] - q0[0], q1[1] - q0[1]}) + cross(q, {p1[0] - p0[0], p1[1] - p0[1]});
  }
  mixed /= 2.0;
  return h * (400.0 / 3.0 + 25.0 * pi / 3.0 + mixed / 6.0);
}

// The ruled solid from the square (+-1, -10 +-1, 0) to the square (+-1, 0, 10 +-1),
// the near side of the first ruled to the bottom of the second. Both caps lie in
// planes through the origin, so the volume is a third of the flux of the
// position through the side alone; the integrand is quadratic in s and t on
// each side, which Simpson's rule takes exactly.
double elbowVolume() {
  using P = std::array<double, 3>;
  const std::array<P, 5> first{{{-1.0, -11.0, 0.0}, {1.0, -11.0, 0.0}, {1.0, -9.0, 0.0}, {-1.0, -9.0, 0.0}, {-1.0, -11.0, 0.0}}};
  const std::array<P, 5> second{{{-1.0, 0.0, 11.0}, {1.0, 0.0, 11.0}, {1.0, 0.0, 9.0}, {-1.0, 0.0, 9.0}, {-1.0, 0.0, 11.0}}};
  const auto lerp = [](const P& a, const P& b, double u) { return P{a[0] + u * (b[0] - a[0]), a[1] + u * (b[1] - a[1]), a[2] + u * (b[2] - a[2])}; };
  const auto det = [](const P& a, const P& b, const P& c) {
    return a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
  };
  const std::array<double, 3> nodes{0.0, 0.5, 1.0};
  const std::array<double, 3> weights{1.0 / 6.0, 4.0 / 6.0, 1.0 / 6.0};
  double flux = 0.0;
  for (std::size_t side = 0; side < 4; ++side) {
    for (std::size_t i = 0; i < 3; ++i) {
      for (std::size_t j = 0; j < 3; ++j) {
        const P p = lerp(first[side], first[side + 1], nodes[i]);
        const P q = lerp(second[side], second[side + 1], nodes[i]);
        const P x = lerp(p, q, nodes[j]);
        const P along = lerp(P{first[side + 1][0] - first[side][0], first[side + 1][1] - first[side][1], first[side + 1][2] - first[side][2]},
                             P{second[side + 1][0] - second[side][0], second[side + 1][1] - second[side][1], second[side + 1][2] - second[side][2]},
                             nodes[j]);
        flux += weights[i] * weights[j] * det(x, along, P{q[0] - p[0], q[1] - p[1], q[2] - p[2]});
      }
    }
  }
  return std::abs(flux) / 3.0;
}

std::array<double, 3> slabCentroid(const Document& document, const std::string& body, double z, double thickness) {
  const kernel::Solid slab = kernel::Solid::box({-50.0, -50.0, z}, 100.0, 100.0, thickness, "slab");
  return bodyOf(document, body).intersected(slab).massProperties().centroid;
}

}  // namespace

TEST_CASE("a ruled surface joins two sections with straight lines, whichever way they run") {
  Document document;
  document.add("line", {{"points", {at(0.0, 0.0, 0.0), at(10.0, 0.0, 0.0)}}});
  document.add("line", {{"points", {at(0.0, 10.0, 10.0), at(10.0, 10.0, 0.0)}}});
  document.add("ruled", {{"sections", {curveRef(1), curveRef(2)}}});
  CHECK(kindOf(document, "3") == "sheet");
  auto stats = statsOf(document, "3");
  CHECK(stats.valid);
  CHECK(stats.faces == 1);
  CHECK(stats.edges == 4);
  CHECK_THAT(stats.area, WithinRel(twistedArea(), 1e-5));
  CHECK(hasFace(document, "ruled:3:side:curve:1:line"));
  CHECK(dependsOn(document, 3) == std::vector<std::uint32_t>{1, 2});
  checkHistory(document);
  // The second line given the other way: the same surface, not a bow tie.
  document.update(2, {{"points", {at(10.0, 10.0, 0.0), at(0.0, 10.0, 10.0)}}});
  CHECK_THAT(statsOf(document, "3").area, WithinRel(twistedArea(), 1e-5));
  CHECK(statsOf(document, "3").valid);
  document.update(3, {{"sections", {curveRef(1), curveRef(2)}}, {"alignment", "byPoints"}});
  CHECK_THAT(statsOf(document, "3").area, WithinRel(twistedArea(), 1e-5));
  CHECK(hasFace(document, "ruled:3:side:curve:1:line"));
  CHECK(contains(refusal([&] { document.update(3, {{"sections", {curveRef(1), curveRef(2)}}, {"bodyType", "solid"}}); }), "needs closed sections"));
  CHECK(contains(refusal([&] { document.update(3, {{"sections", {curveRef(1)}}}); }), "exactly two sections"));
  CHECK(contains(refusal([&] { document.update(3, {{"sections", {curveRef(1), curveRef(2)}}, {"alignment", "twisted"}}); }), "or developable, not twisted"));

  // Two circles turning opposite ways: a frustum, solid by default.
  Document cone;
  cone.add("circle", {{"center", at(0.0, 0.0, 0.0)}, {"radius", 5.0}});
  cone.add("circle", {{"type", "threePoints"}, {"points", {at(3.0, 0.0, 10.0), at(0.0, -3.0, 10.0), at(-3.0, 0.0, 10.0)}}});
  cone.add("ruled", {{"sections", {curveRef(1), curveRef(2)}}});
  CHECK(kindOf(cone, "3") == "solid");
  stats = statsOf(cone, "3");
  CHECK(stats.valid);
  CHECK(stats.faces == 3);
  CHECK_THAT(stats.volume, WithinRel(pi * 10.0 / 3.0 * (25.0 + 15.0 + 9.0), 1e-6));
  CHECK(hasFace(cone, "ruled:3:start"));
  CHECK(hasFace(cone, "ruled:3:end"));
  checkHistory(cone);
  cone.update(3, {{"sections", {curveRef(1), curveRef(2)}}, {"bodyType", "sheet"}});
  CHECK(kindOf(cone, "3") == "sheet");
  CHECK(statsOf(cone, "3").faces == 1);
  CHECK_THAT(statsOf(cone, "3").area, WithinRel(pi * 8.0 * std::sqrt(104.0), 1e-6));
  checkSound(cone);
}

TEST_CASE("a ruled surface by points matches the corners of the sections") {
  Document document;
  document.add("rectangle", {{"point", at(-10.0, -10.0, 0.0)}, {"point2", at(10.0, 10.0, 0.0)}});
  // Drawn from the other corner: it starts elsewhere and may turn the other way.
  document.add("rectangle", {{"point", at(5.0, 5.0, 10.0)}, {"point2", at(-5.0, -5.0, 10.0)}});
  document.add("ruled", {{"sections", {curveRef(1), curveRef(2)}}, {"alignment", "byPoints"}});
  auto stats = statsOf(document, "3");
  CHECK(kindOf(document, "3") == "solid");
  CHECK(stats.valid);
  CHECK(stats.faces == 6);
  CHECK(stats.edges == 12);
  CHECK_THAT(stats.volume, WithinRel(10.0 / 3.0 * (400.0 + 100.0 + 200.0), 1e-9));
  checkHistory(document);
  // By parameter each section is one curve: one side, started at the corner
  // matching the start of the first, so the frustum is not twisted.
  document.update(3, {{"sections", {curveRef(1), curveRef(2)}}});
  stats = statsOf(document, "3");
  CHECK(stats.valid);
  CHECK(stats.faces == 3);
  CHECK_THAT(stats.volume, WithinRel(10.0 / 3.0 * (400.0 + 100.0 + 200.0), 1e-6));
  document.add("circle", {{"center", at(0.0, 0.0, 20.0)}, {"radius", 5.0}});
  CHECK(contains(refusal([&] { document.add("ruled", {{"sections", {curveRef(1), curveRef(4)}}, {"alignment", "byPoints"}}); }), "section 1 has 4, section 2 has 1"));
  // A square ruled to a circle by parameter: the circle starts in the direction
  // of the corner the square starts from, and each corner meets the circle there.
  document.add("ruled", {{"sections", {curveRef(1), curveRef(4)}}});
  CHECK(statsOf(document, "5").valid);
  CHECK(statsOf(document, "5").faces == 3);
  CHECK_THAT(statsOf(document, "5").volume, WithinRel(squareToCircleVolume(20.0), 1e-5));
  // The circle drawn the other way round and from elsewhere: the same body.
  document.update(4, {{"type", "threePoints"}, {"points", {at(0.0, 5.0, 20.0), at(5.0, 0.0, 20.0), at(0.0, -5.0, 20.0)}}});
  CHECK_THAT(statsOf(document, "5").volume, WithinRel(squareToCircleVolume(20.0), 1e-5));
  checkSound(document);
}

TEST_CASE("a ruled solid by points between two rectangles of origin and size is their frustum, not a pyramid to a corner") {
  Document document;
  document.add("rectangle", {{"type", "originAndSize"}, {"width", 40.0}, {"height", 30.0}});
  document.add("rectangle", {{"type", "originAndSize"}, {"origin", at(10.0, 7.5, 40.0)}, {"width", 20.0}, {"height", 15.0}});
  document.add("ruled", {{"sections", {curveRef(1), curveRef(2)}}, {"alignment", "byPoints"}, {"bodyType", "solid"}});
  auto stats = statsOf(document, "3");
  CHECK(kindOf(document, "3") == "solid");
  CHECK(stats.valid);
  CHECK(stats.faces == 6);
  CHECK(stats.edges == 12);
  CHECK_THAT(stats.volume, WithinRel(40.0 / 3.0 * (1200.0 + 300.0 + 600.0), 1e-9));
  checkHistory(document);
  // A corner of the second rectangle as the section instead of the rectangle: the pyramid of a third of 1200 by 40.
  document.update(3, {{"sections", {curveRef(1)}}, {"endPoint", at(10.0, 7.5, 40.0)}, {"alignment", "byPoints"}, {"bodyType", "solid"}});
  stats = statsOf(document, "3");
  CHECK(stats.valid);
  CHECK(stats.faces == 5);
  CHECK_THAT(stats.volume, WithinRel(40.0 / 3.0 * 1200.0, 1e-6));
  checkSound(document);
}

TEST_CASE("sections are swept along one guide, parallel to themselves or turning with a vector") {
  Document document;
  // A quarter of a circle of radius 10 about Z, from (10, 0, 0) to (0, 10, 0).
  document.add("arc", {{"type", "centre"}, {"center", at(0.0, 0.0, 0.0)}, {"startPoint", at(10.0, 0.0, 0.0)}, {"endPoint", at(0.0, 10.0, 0.0)}});
  document.add("rectangle", squareOnXZ(10.0, 0.0, 1.0));
  document.add("swept", {{"sections", {curveRef(2)}}, {"guide", curveRef(1)}, {"orientation", "vector"}, {"vector", at(0.0, 0.0, 1.0)}});
  CHECK(kindOf(document, "3") == "solid");
  auto stats = statsOf(document, "3");
  CHECK(stats.valid);
  CHECK(stats.faces == 6);
  CHECK(stats.edges == 12);
  // Pappus: the square of area 4 about Z at radius 10, a quarter turn.
  CHECK_THAT(stats.volume, WithinRel(4.0 * pi / 2.0 * 10.0, 1e-6));
  CHECK(hasFace(document, "swept:3:start"));
  CHECK(hasFace(document, "swept:3:end"));
  CHECK(dependsOn(document, 3) == std::vector<std::uint32_t>{1, 2});
  checkHistory(document);
  // The vector given by a datum axis.
  document.update(3, {{"sections", {curveRef(2)}}, {"guide", curveRef(1)}, {"orientation", "vector"}, {"vector", axisDatum("Z")}});
  CHECK_THAT(statsOf(document, "3").volume, WithinRel(20.0 * pi, 1e-6));
  CHECK(contains(refusal([&] {
                   document.update(3, {{"sections", {curveRef(2)}}, {"guide", curveRef(1)}, {"orientation", "vector"}, {"vector", at(0.0, 1.0, 0.0)}});
                 }),
                 "runs along the guide at 0%"));
  // Across the guide at its start, along it at its end.
  CHECK(contains(refusal([&] {
                   document.update(3, {{"sections", {curveRef(2)}}, {"guide", curveRef(1)}, {"orientation", "vector"}, {"vector", at(1.0, 0.0, 0.0)}});
                 }),
                 "runs along the guide at 100%"));

  // Fixed, along 60 degrees of the arc: the square moves parallel to itself and
  // sweeps its area times how far the guide carries it across its plane.
  document.update(1, {{"type", "centre"}, {"center", at(0.0, 0.0, 0.0)}, {"startPoint", at(10.0, 0.0, 0.0)}, {"endPoint", at(5.0, 5.0 * std::numbers::sqrt3, 0.0)}});
  document.update(3, {{"sections", {curveRef(2)}}, {"guide", curveRef(1)}});
  stats = statsOf(document, "3");
  CHECK(stats.valid);
  CHECK(stats.faces == 6);
  CHECK_THAT(stats.volume, WithinRel(4.0 * 5.0 * std::numbers::sqrt3, 1e-6));
  checkSound(document);

  // An open section gives a sheet: a segment of length 2 along the quarter arc.
  Document sheet;
  sheet.add("arc", {{"type", "centre"}, {"center", at(0.0, 0.0, 0.0)}, {"startPoint", at(10.0, 0.0, 0.0)}, {"endPoint", at(0.0, 10.0, 0.0)}});
  sheet.add("line", {{"points", {at(10.0, 0.0, -1.0), at(10.0, 0.0, 1.0)}}});
  sheet.add("swept", {{"sections", {curveRef(2)}}, {"guide", curveRef(1)}, {"orientation", "vector"}, {"vector", at(0.0, 0.0, 1.0)}});
  CHECK(kindOf(sheet, "3") == "sheet");
  CHECK(statsOf(sheet, "3").faces == 1);
  CHECK(statsOf(sheet, "3").valid);
  CHECK_THAT(statsOf(sheet, "3").area, WithinRel(2.0 * pi / 2.0 * 10.0, 1e-6));
  CHECK(hasFace(sheet, "swept:3:side:curve:2:line"));
  CHECK(contains(refusal([&] { sheet.update(3, {{"sections", {curveRef(2)}}, {"guide", curveRef(1)}, {"bodyType", "solid"}}); }), "needs closed sections"));
  checkHistory(sheet);
}

TEST_CASE("a swept body blends its sections and scales them about the start of the guide") {
  Document document;
  document.add("line", {{"points", {at(0.0, 0.0, 0.0), at(0.0, 0.0, 10.0)}}});
  document.add("rectangle", {{"point", at(-1.0, -1.0, 0.0)}, {"point2", at(1.0, 1.0, 0.0)}});
  document.add("swept", {{"sections", {curveRef(2)}}, {"guide", curveRef(1)}, {"factor", 2.0}});
  CHECK_THAT(statsOf(document, "3").volume, WithinRel(16.0 * 10.0, 1e-9));
  CHECK(statsOf(document, "3").faces == 6);
  checkHistory(document);
  document.add("rectangle", {{"point", at(-2.0, -2.0, 10.0)}, {"point2", at(2.0, 2.0, 10.0)}});
  document.reorder(4, 3, false);
  document.update(3, {{"sections", {curveRef(2), curveRef(4)}}, {"guide", curveRef(1)}});
  const auto stats = statsOf(document, "3");
  CHECK(stats.valid);
  CHECK(stats.faces == 6);
  CHECK_THAT(stats.volume, WithinRel(10.0 / 3.0 * (4.0 + 16.0 + 8.0), 1e-3));
  // Given in the other order: sorted along the guide, the same body.
  document.update(3, {{"sections", {curveRef(4), curveRef(2)}}, {"guide", curveRef(1)}});
  CHECK(statsOf(document, "3").valid);
  CHECK_THAT(statsOf(document, "3").volume, WithinRel(10.0 / 3.0 * (4.0 + 16.0 + 8.0), 1e-3));
  CHECK(hasFace(document, "swept:3:start"));
  // Each section scaled about its own point of the guide: 4 by 4 at the start,
  // 8 by 8 at the end, both still on the guide.
  document.update(3, {{"sections", {curveRef(2), curveRef(4)}}, {"guide", curveRef(1)}, {"factor", 2.0}});
  CHECK(statsOf(document, "3").valid);
  CHECK_THAT(statsOf(document, "3").volume, WithinRel(10.0 / 3.0 * (16.0 + 64.0 + 32.0), 1e-3));
  CHECK(contains(refusal([&] { document.update(3, {{"sections", {curveRef(2)}}, {"guide", curveRef(1)}, {"factor", 0.0}}); }), "must be positive"));
  checkSound(document);

  // An open second section drawn the other way: a flat strip, not a bow tie.
  Document strip;
  strip.add("line", {{"points", {at(0.0, 0.0, 0.0), at(0.0, 0.0, 10.0)}}});
  strip.add("line", {{"points", {at(-1.0, 0.0, 0.0), at(1.0, 0.0, 0.0)}}});
  strip.add("line", {{"points", {at(1.0, 0.0, 10.0), at(-1.0, 0.0, 10.0)}}});
  strip.add("swept", {{"sections", {curveRef(2), curveRef(3)}}, {"guide", curveRef(1)}});
  CHECK(kindOf(strip, "4") == "sheet");
  CHECK(statsOf(strip, "4").valid);
  CHECK(statsOf(strip, "4").faces == 1);
  CHECK_THAT(statsOf(strip, "4").area, WithinRel(20.0, 1e-6));
  checkSound(strip);
}

namespace {

// A circle of radius r about Z at height z, through three of its points.
Json circleAt(double r, double z) { return {{"type", "threePoints"}, {"points", {at(r, 0.0, z), at(0.0, r, z), at(-r, 0.0, z)}}}; }

}  // namespace

TEST_CASE("a swept section is scaled along the guide by a blending function, a curve, a point or a law") {
  Document document;
  document.add("line", {{"points", {at(0.0, 0.0, 0.0), at(0.0, 0.0, 10.0)}}});
  document.add("circle", circleAt(1.0, 0.0));
  document.add("line", {{"points", {at(5.0, 0.0, 0.0), at(10.0, 0.0, 10.0)}}});
  const Json base = {{"sections", {curveRef(2)}}, {"guide", curveRef(1)}};
  const auto with = [&](const Json& extra) {
    Json params = base;
    params.update(extra);
    return params;
  };
  // Linear from 1 to 2: a frustum of radii 1 and 2, height 10.
  const double frustum = pi * 10.0 / 3.0 * (1.0 + 2.0 + 4.0);
  document.add("swept", with({{"scaling", "blend"}, {"scaleStart", 1.0}, {"scaleEnd", 2.0}}));
  auto stats = statsOf(document, "4");
  CHECK(stats.valid);
  CHECK(stats.faces == 3);
  CHECK_THAT(stats.volume, WithinRel(frustum, 1e-5));
  CHECK(hasFace(document, "swept:4:start"));
  CHECK(hasFace(document, "swept:4:end"));
  checkHistory(document);
  // Cubic with flat ends, 1 + 3s^2 - 2s^3: pi r^2 h times the integral of its square, 83/35.
  document.update(4, with({{"scaling", "blend"}, {"blend", "cubic"}, {"scaleStart", 1.0}, {"scaleEnd", 2.0}}));
  CHECK(statsOf(document, "4").valid);
  CHECK_THAT(statsOf(document, "4").volume, WithinRel(pi * 10.0 * 83.0 / 35.0, 1e-5));
  // A point 10 below the start: the distance runs from 10 to 20.
  document.update(4, with({{"scaling", "point"}, {"scalingPoint", at(0.0, 0.0, -10.0)}}));
  CHECK_THAT(statsOf(document, "4").volume, WithinRel(frustum, 1e-5));
  // A line running from 5 to 10 away from the guide.
  document.update(4, with({{"scaling", "curve"}, {"scalingCurve", curveRef(3)}}));
  CHECK_THAT(statsOf(document, "4").volume, WithinRel(frustum, 1e-5));
  CHECK(dependsOn(document, 4) == std::vector<std::uint32_t>{1, 2, 3});
  // The area from pi to 4 pi: the mean area times the height.
  document.update(4, with({{"scaling", "area"}, {"lawStart", pi}, {"lawEnd", 4.0 * pi}}));
  CHECK_THAT(statsOf(document, "4").volume, WithinRel(25.0 * pi, 1e-5));
  document.update(4, with({{"scaling", "area"}, {"law", "constant"}, {"lawStart", 4.0 * pi}}));
  CHECK_THAT(statsOf(document, "4").volume, WithinRel(40.0 * pi, 1e-5));
  // The perimeter from 2 pi to 4 pi: the radius from 1 to 2.
  document.update(4, with({{"scaling", "perimeter"}, {"lawStart", 2.0 * pi}, {"lawEnd", 4.0 * pi}}));
  CHECK_THAT(statsOf(document, "4").volume, WithinRel(frustum, 1e-5));
  CHECK(contains(refusal([&] { document.update(4, with({{"scaling", "blend"}, {"scaleStart", 0.0}, {"scaleEnd", 2.0}})); }), "must be positive"));
  CHECK(contains(refusal([&] { document.update(4, with({{"scaling", "lateral"}})); }), "take two guides"));
  CHECK(contains(refusal([&] { document.update(4, with({{"sections", {curveRef(2), curveRef(3)}}, {"scaling", "blend"}, {"scaleEnd", 2.0}})); }),
                 "take one section"));
  checkSound(document);
}

TEST_CASE("a swept section can run from where it lies to the end of the guide") {
  Document document;
  document.add("line", {{"points", {at(0.0, 0.0, 0.0), at(0.0, 0.0, 10.0)}}});
  document.add("circle", circleAt(1.0, 4.0));
  document.add("swept", {{"sections", {curveRef(2)}}, {"guide", curveRef(1)}});
  CHECK_THAT(statsOf(document, "3").volume, WithinRel(10.0 * pi, 1e-6));
  document.update(3, {{"sections", {curveRef(2)}}, {"guide", curveRef(1)}, {"location", "ends"}});
  CHECK(statsOf(document, "3").valid);
  CHECK(statsOf(document, "3").faces == 3);
  CHECK_THAT(statsOf(document, "3").volume, WithinRel(6.0 * pi, 1e-5));
  // At the end of the guide, it runs back to the start.
  document.update(2, circleAt(1.0, 10.0));
  CHECK_THAT(statsOf(document, "3").volume, WithinRel(10.0 * pi, 1e-5));
  CHECK(contains(refusal([&] { document.update(3, {{"sections", {curveRef(2)}}, {"guide", curveRef(1)}, {"location", "middle"}}); }),
                 "anywhere or ends"));
  checkSound(document);
}

TEST_CASE("a section swept along two or three guides is stretched between them") {
  Document document;
  document.add("line", {{"points", {at(0.0, 0.0, 0.0), at(0.0, 0.0, 10.0)}}});
  document.add("line", {{"points", {at(2.0, 0.0, 0.0), at(4.0, 0.0, 10.0)}}});
  document.add("rectangle", {{"point", at(0.0, -1.0, 0.0)}, {"point2", at(2.0, 1.0, 0.0)}});
  const Json base = {{"sections", {curveRef(3)}}, {"guide", curveRef(1)}, {"guide2", curveRef(2)}};
  const auto with = [&](const Json& extra) {
    Json params = base;
    params.update(extra);
    return params;
  };
  // Uniform: the width 2 + 2t and the depth with it, 2 (1 + t): 40 times the integral of (1 + t)^2.
  document.add("swept", base);
  auto stats = statsOf(document, "4");
  CHECK(stats.valid);
  CHECK(stats.faces == 6);
  CHECK(stats.edges == 12);
  CHECK_THAT(stats.volume, WithinRel(280.0 / 3.0, 1e-5));
  CHECK(dependsOn(document, 4) == std::vector<std::uint32_t>{1, 2, 3});
  checkHistory(document);
  // Lateral: the width alone, the depth kept at 2.
  document.update(4, with({{"scaling", "lateral"}}));
  CHECK_THAT(statsOf(document, "4").volume, WithinRel(60.0, 1e-5));
  CHECK(contains(refusal([&] { document.update(4, with({{"scaling", "blend"}})); }), "uniform or lateral"));
  // A third guide from 1 to 1.5 off the first sets the depth: 2 (1 + t / 2).
  document.add("line", {{"points", {at(0.0, 1.0, 0.0), at(0.0, 1.5, 10.0)}}});
  document.reorder(5, 4, false);
  document.update(4, with({{"guide3", curveRef(5)}}));
  stats = statsOf(document, "4");
  CHECK(stats.valid);
  CHECK(stats.faces == 6);
  CHECK_THAT(stats.volume, WithinRel(230.0 / 3.0, 1e-5));
  CHECK(contains(refusal([&] { document.update(4, with({{"orientation", "vector"}, {"vector", at(1.0, 0.0, 0.0)}})); }), "the guides orient"));
  checkSound(document);

  // A second guide running past both ends of the first: matched by length, the
  // sections would lean; the planes square to a spine along Z keep them flat.
  Document spined;
  spined.add("line", {{"points", {at(0.0, 0.0, 0.0), at(0.0, 0.0, 10.0)}}});
  spined.add("line", {{"points", {at(2.0, 0.0, -5.0), at(2.0, 0.0, 15.0)}}});
  spined.add("rectangle", {{"point", at(0.0, -1.0, 0.0)}, {"point2", at(2.0, 1.0, 0.0)}});
  spined.add("line", {{"points", {at(-1.0, 0.0, 0.0), at(-1.0, 0.0, 10.0)}}});
  spined.add("swept", {{"sections", {curveRef(3)}}, {"guide", curveRef(1)}, {"guide2", curveRef(2)}, {"spine", curveRef(4)}, {"scaling", "lateral"}});
  CHECK(statsOf(spined, "5").valid);
  CHECK_THAT(statsOf(spined, "5").volume, WithinRel(40.0, 1e-5));
  CHECK(contains(refusal([&] { spined.update(5, {{"sections", {curveRef(3)}}, {"guide", curveRef(1)}, {"spine", curveRef(4)}}); }), "two or three guides"));
  checkSound(spined);
}

TEST_CASE("a swept section is oriented by faces, a curve, a point, an angular law or a forced direction") {
  // A square of side 2 square to a quarter of a circle of radius 10 at the
  // height of the middle of a cylinder of the same radius: turning with the
  // guide, it sweeps 4 times the length of the guide, 5 pi.
  Document document;
  document.add("cylinder", {{"diameter", 20.0}, {"height", 8.0}});
  document.add("arc", {{"type", "centre"}, {"center", at(0.0, 0.0, 4.0)}, {"startPoint", at(10.0, 0.0, 4.0)}, {"endPoint", at(0.0, 10.0, 4.0)}});
  document.add("rectangle", squareOnXZ(10.0, 4.0, 1.0));
  document.add("arc", {{"type", "centre"}, {"center", at(0.0, 0.0, 9.0)}, {"startPoint", at(10.0, 0.0, 9.0)}, {"endPoint", at(0.0, 10.0, 9.0)}});
  const Json base = {{"sections", {curveRef(3)}}, {"guide", curveRef(2)}};
  const auto with = [&](const Json& extra) {
    Json params = base;
    params.update(extra);
    return params;
  };
  document.add("swept", with({{"orientation", "faceNormals"}, {"orientationFaces", {"cylinder:1:wall"}}}));
  auto stats = statsOf(document, "5");
  CHECK(stats.valid);
  CHECK(stats.faces == 6);
  CHECK_THAT(stats.volume, WithinRel(20.0 * pi, 1e-5));
  CHECK(dependsOn(document, 5) == std::vector<std::uint32_t>{1, 2, 3});
  checkHistory(document);
  // Toward the arc 5 above the guide.
  document.update(5, with({{"orientation", "curve"}, {"orientationCurve", curveRef(4)}}));
  CHECK_THAT(statsOf(document, "5").volume, WithinRel(20.0 * pi, 1e-5));
  // Toward the centre of the arc.
  document.update(5, with({{"orientation", "point"}, {"orientationPoint", at(0.0, 0.0, 4.0)}}));
  CHECK_THAT(statsOf(document, "5").volume, WithinRel(20.0 * pi, 1e-5));
  // A vector leaning on the plane of the guide: still square to the guide, turning about it.
  document.update(5, with({{"orientation", "vector"}, {"vector", at(1.0, 0.0, 1.0)}}));
  CHECK(statsOf(document, "5").valid);
  CHECK_THAT(statsOf(document, "5").volume, WithinRel(20.0 * pi, 1e-5));
  CHECK(contains(refusal([&] { document.update(5, with({{"orientation", "point"}, {"orientationPoint", at(10.0, 0.0, 4.0)}})); }),
                 "runs along the guide at 0%"));
  CHECK(contains(refusal([&] { document.update(5, with({{"orientation", "twisted"}})); }), "not twisted"));
  checkSound(document);

  // Twisted a quarter turn along a straight guide: every slice is the 2 by 1
  // rectangle turned, the volume kept, the sides longer than flat ones.
  Document twisted;
  twisted.add("line", {{"points", {at(0.0, 0.0, 0.0), at(0.0, 0.0, 10.0)}}});
  twisted.add("rectangle", {{"point", at(-1.0, -0.5, 0.0)}, {"point2", at(1.0, 0.5, 0.0)}});
  twisted.add("swept", {{"sections", {curveRef(2)}}, {"guide", curveRef(1)}, {"orientation", "angularLaw"}, {"angleStart", 0.0}, {"angleEnd", 90.0}});
  stats = statsOf(twisted, "3");
  CHECK(stats.valid);
  CHECK(stats.faces == 6);
  CHECK_THAT(stats.volume, WithinRel(20.0, 1e-5));
  // Turning at k = pi / 20 per mm, a side at half width a is 10 times the integral of sqrt(1 + k^2 x^2) over [-a, a].
  const double k = pi / 20.0;
  const auto side = [&](double a) { return a * std::sqrt(1.0 + k * k * a * a) + std::asinh(k * a) / k; };
  CHECK_THAT(stats.area, WithinRel(20.0 * (side(1.0) + side(0.5)) + 4.0, 1e-6));
  // A constant angle turns the whole body: the same box.
  twisted.update(3, {{"sections", {curveRef(2)}}, {"guide", curveRef(1)}, {"orientation", "angularLaw"}, {"angleLaw", "constant"}, {"angleStart", 30.0}});
  CHECK_THAT(statsOf(twisted, "3").volume, WithinRel(20.0, 1e-5));
  CHECK_THAT(statsOf(twisted, "3").area, WithinRel(64.0, 1e-5));
  checkSound(twisted);

  // Forced along Z, a radial segment at the start of one turn of a helix of
  // radius 10 and pitch 5 stays radial: a helicoid band, the integral over r
  // from 10 to 12 of 2 pi sqrt(r^2 + c^2), c the pitch over 2 pi.
  Document helix;
  helix.add("helix", {{"diameter", 20.0}, {"pitch", 5.0}, {"turns", 1.0}});
  helix.add("line", {{"points", {at(10.0, 0.0, 0.0), at(12.0, 0.0, 0.0)}}});
  helix.add("swept", {{"sections", {curveRef(2)}}, {"guide", curveRef(1)}, {"orientation", "forced"}, {"vector", at(0.0, 0.0, 1.0)}});
  const double c = 5.0 / (2.0 * pi);
  const auto primitive = [&](double r) { return 0.5 * (r * std::sqrt(r * r + c * c) + c * c * std::asinh(r / c)); };
  CHECK(statsOf(helix, "3").valid);
  CHECK(statsOf(helix, "3").faces == 1);
  CHECK_THAT(statsOf(helix, "3").area, WithinRel(2.0 * pi * (primitive(12.0) - primitive(10.0)), 1e-5));
  checkSound(helix);
}

TEST_CASE("a sweep saved with the Vector Direction of earlier part files rebuilds as it was") {
  // Two circles of radius 1 swept up a line 10 long: a cylinder, 10 pi.
  Document original;
  original.add("line", {{"points", {at(0.0, 0.0, 0.0), at(0.0, 0.0, 10.0)}}});
  original.add("circle", circleAt(1.0, 0.0));
  original.add("circle", circleAt(1.0, 10.0));
  original.add("swept", {{"sections", {curveRef(2), curveRef(3)}}, {"guide", curveRef(1)}, {"orientation", "forced"}, {"vector", at(1.0, 0.0, 1.0)}});
  CHECK_THAT(statsOf(original, "4").volume, WithinRel(10.0 * pi, 1e-6));
  Json file = Json::parse(original.save());
  CHECK(file["version"] == 4);
  // As files below version 6 held the kernel's binormal mode, along a guide that is not square to the vector.
  file["features"][3]["params"]["orientation"] = "vector";
  const Document opened = Document::load(file.dump());
  CHECK(opened.state()["features"][3]["params"]["orientation"] == "forced");
  CHECK(opened.state()["features"][3]["error"] == "");
  CHECK(statsOf(opened, "4").valid);
  CHECK_THAT(statsOf(opened, "4").volume, WithinRel(10.0 * pi, 1e-6));
  CHECK(Json::parse(opened.save())["version"] == 4);
  // In a file of version 6 the same parameters are the Vector Direction of now, which takes one section.
  file["version"] = 6;
  const Document current = Document::load(file.dump());
  CHECK(current.state()["features"][3]["params"]["orientation"] == "vector");
  CHECK(contains(current.state()["features"][3]["error"].get<std::string>(), "take one section"));

  // A part holding the Vector Direction of now is written as version 6 and read back as it is.
  Document square;
  square.add("line", {{"points", {at(0.0, 0.0, 0.0), at(0.0, 0.0, 10.0)}}});
  square.add("circle", circleAt(1.0, 0.0));
  square.add("swept", {{"sections", {curveRef(2)}}, {"guide", curveRef(1)}, {"orientation", "vector"}, {"vector", at(1.0, 0.0, 1.0)}});
  const Json saved = Json::parse(square.save());
  CHECK(saved["version"] == 6);
  const Document reread = Document::load(saved.dump());
  CHECK(reread.state()["features"][2]["params"]["orientation"] == "vector");
  CHECK_THAT(statsOf(reread, "3").volume, WithinRel(10.0 * pi, 1e-5));
}

TEST_CASE("a second guide drawn the other way round is paired with the first from the same end") {
  Document document;
  document.add("line", {{"points", {at(0.0, 0.0, 0.0), at(0.0, 0.0, 10.0)}}});
  document.add("line", {{"points", {at(4.0, 0.0, 10.0), at(2.0, 0.0, 0.0)}}});
  document.add("rectangle", {{"point", at(0.0, -1.0, 0.0)}, {"point2", at(2.0, 1.0, 0.0)}});
  const Json base = {{"sections", {curveRef(3)}}, {"guide", curveRef(1)}, {"guide2", curveRef(2)}};
  // As drawn the same way: Uniform 40 times the integral of (1 + t)^2, 280 / 3; Lateral 2 (2 + 2t) 10 integrated, 60.
  document.add("swept", base);
  CHECK(statsOf(document, "4").valid);
  CHECK_THAT(statsOf(document, "4").volume, WithinRel(280.0 / 3.0, 1e-5));
  Json lateral = base;
  lateral["scaling"] = "lateral";
  document.update(4, lateral);
  CHECK_THAT(statsOf(document, "4").volume, WithinRel(60.0, 1e-5));
  checkSound(document);
}

TEST_CASE("a closed guide is swept by the kernel's options only") {
  // A square of side 2 about a circle of radius 10, kept square to it: 2 pi 10 times 4, 80 pi.
  Document ring;
  ring.add("circle", {{"center", at(0.0, 0.0, 0.0)}, {"radius", 10.0}});
  ring.add("rectangle", squareOnXZ(10.0, 0.0, 1.0));
  const Json base = {{"sections", {curveRef(2)}}, {"guide", curveRef(1)}, {"orientation", "forced"}, {"vector", at(0.0, 0.0, 1.0)}};
  ring.add("swept", base);
  CHECK(statsOf(ring, "3").valid);
  CHECK_THAT(statsOf(ring, "3").volume, WithinRel(80.0 * pi, 1e-5));
  Json scaled = base;
  scaled["scaling"] = "blend";
  scaled["scaleStart"] = 1.0;
  scaled["scaleEnd"] = 2.0;
  CHECK(contains(refusal([&] { ring.update(3, scaled); }), "the guide is closed"));
  checkSound(ring);
}

TEST_CASE("the laws of a sweep from where the section lies run over the swept length") {
  // From 4 to 10 of the guide, the radius from 1 to 2: pi 6 / 3 (1 + 2 + 4), 14 pi.
  Document document;
  document.add("line", {{"points", {at(0.0, 0.0, 0.0), at(0.0, 0.0, 10.0)}}});
  document.add("circle", circleAt(1.0, 4.0));
  document.add("swept", {{"sections", {curveRef(2)}}, {"guide", curveRef(1)}, {"location", "ends"}, {"scaling", "blend"}, {"scaleStart", 1.0}, {"scaleEnd", 2.0}});
  CHECK(statsOf(document, "3").valid);
  CHECK(statsOf(document, "3").faces == 3);
  CHECK_THAT(statsOf(document, "3").volume, WithinRel(14.0 * pi, 1e-5));
  checkSound(document);
}

TEST_CASE("faces orienting a sweep must meet smoothly along the guide") {
  // A guide over the top of a 10 mm cube and down past its side: the nearest face turns by 90 degrees.
  Document document;
  document.add("block", {{"dx", 10.0}, {"dy", 10.0}, {"dz", 10.0}});
  document.add("line", {{"points", {at(2.0, 5.0, 13.0), at(13.0, 5.0, 2.0)}}});
  const double h = 0.5 / std::numbers::sqrt2;
  document.add("circle", {{"type", "threePoints"}, {"points", {at(2.0, 5.5, 13.0), at(2.0 + h, 5.0, 13.0 + h), at(2.0, 4.5, 13.0)}}});
  const std::string refused = refusal([&] {
    document.add("swept", {{"sections", {curveRef(3)}}, {"guide", curveRef(2)}, {"orientation", "faceNormals"}, {"orientationFaces", {"box:1:zmax", "box:1:xmax"}}});
  });
  CHECK(contains(refused, "zmax to box:1:xmax"));
  CHECK(contains(refused, "crease of 90 degrees"));
}

TEST_CASE("a surface through curves can leave its end sections square to their planes") {
  Document document;
  document.add("circle", {{"center", at(0.0, 0.0, 0.0)}, {"radius", 5.0}});
  document.add("circle", {{"center", at(10.0, 0.0, 10.0)}, {"radius", 5.0}});
  document.add("throughCurves", {{"sections", {curveRef(1), curveRef(2)}}, {"bodyType", "sheet"}});
  const double oblique = statsOf(document, "3").area;
  document.update(3, {{"sections", {curveRef(1), curveRef(2)}}, {"normalToEnds", true}});
  const auto stats = statsOf(document, "3");
  CHECK(kindOf(document, "3") == "solid");
  CHECK(stats.valid);
  CHECK(stats.faces == 3);
  // Every horizontal slice is still a circle of radius 5.
  CHECK_THAT(stats.volume, WithinRel(250.0 * pi, 1e-4));
  CHECK(stats.area - 50.0 * pi > oblique);
  checkSound(document);
  CHECK(contains(refusal([&] { document.update(3, {{"sections", {curveRef(1), curveRef(2)}}, {"normalToEnds", true}, {"ruled", true}}); }),
                 "does not apply to a ruled surface"));
  // Square to its end: a thin slice at either end is centred on the section,
  // where without the option it leans along the slant of the sides.
  CHECK(std::abs(slabCentroid(document, "3", 0.0, 0.02)[0]) < 1e-3);
  CHECK(std::abs(slabCentroid(document, "3", 9.98, 0.02)[0] - 10.0) < 1e-3);
  document.update(3, {{"sections", {curveRef(1), curveRef(2)}}});
  CHECK_THAT(slabCentroid(document, "3", 0.0, 0.02)[0], WithinAbs(0.01, 1e-4));

  // An end section in the plane of the next one, and an end that is not planar.
  document.add("circle", {{"center", at(20.0, 0.0, 0.0)}, {"radius", 5.0}});
  CHECK(contains(refusal([&] { document.add("throughCurves", {{"sections", {curveRef(1), curveRef(4)}}, {"normalToEnds", true}}); }), "lies in its plane"));
  document.add("line", {{"points", {at(0.0, 0.0, 20.0), at(10.0, 0.0, 20.0)}}});
  document.add("line", {{"points", {at(10.0, 0.0, 20.0), at(10.0, 10.0, 25.0)}}});
  document.add("line", {{"points", {at(10.0, 10.0, 25.0), at(0.0, 10.0, 20.0)}}});
  document.add("line", {{"points", {at(0.0, 10.0, 20.0), at(0.0, 0.0, 20.0)}}});
  const Json skew = {curveRef(5), curveRef(6), curveRef(7), curveRef(8)};
  CHECK(contains(refusal([&] { document.add("throughCurves", {{"sections", {curveRef(1), skew}}, {"normalToEnds", true}}); }), "the last one is not planar"));
  // A straight line has no plane.
  Document lines;
  lines.add("line", {{"points", {at(0.0, 0.0, 0.0), at(10.0, 0.0, 0.0)}}});
  lines.add("line", {{"points", {at(0.0, 5.0, 10.0), at(10.0, 5.0, 10.0)}}});
  CHECK(contains(refusal([&] { lines.add("throughCurves", {{"sections", {curveRef(1), curveRef(2)}}, {"normalToEnds", true}}); }),
                 "plane of the first end section is undefined"));
}

TEST_CASE("a ruled body round an elbow keeps the sense and the corners of its sections") {
  // A square in XY under a square in XZ beside it: square to one another, the
  // sense is read along the axis between their centres and the start carried
  // from one plane to the other.
  for (const bool otherWay : {false, true}) {
    Document document;
    document.add("rectangle", {{"point", at(-1.0, -11.0, 0.0)}, {"point2", at(1.0, -9.0, 0.0)}});
    document.add("rectangle", otherWay ? Json{{"point", at(1.0, 0.0, 11.0)}, {"point2", at(-1.0, 0.0, 9.0)}, {"plane", datum("XZ")}}
                                       : squareOnXZ(0.0, 10.0, 1.0));
    document.add("ruled", {{"sections", {curveRef(1), curveRef(2)}}});
    const auto stats = statsOf(document, "3");
    CHECK(kindOf(document, "3") == "solid");
    CHECK(stats.valid);
    CHECK(stats.faces == 3);
    CHECK_THAT(stats.volume, WithinRel(elbowVolume(), 1e-6));
    document.update(3, {{"sections", {curveRef(1), curveRef(2)}}, {"alignment", "byPoints"}});
    CHECK(statsOf(document, "3").valid);
    CHECK(statsOf(document, "3").faces == 6);
    CHECK_THAT(statsOf(document, "3").volume, WithinRel(elbowVolume(), 1e-6));
    checkSound(document);
  }
}

TEST_CASE("a body through curves round an elbow has the volume swept") {
  // Two squares square to one another: with two sections the loft is ruled.
  for (const bool otherWay : {false, true}) {
    Document document;
    document.add("rectangle", {{"point", at(-1.0, -11.0, 0.0)}, {"point2", at(1.0, -9.0, 0.0)}});
    document.add("rectangle", otherWay ? Json{{"point", at(1.0, 0.0, 11.0)}, {"point2", at(-1.0, 0.0, 9.0)}, {"plane", datum("XZ")}}
                                       : squareOnXZ(0.0, 10.0, 1.0));
    document.add("throughCurves", {{"sections", {curveRef(1), curveRef(2)}}});
    const auto stats = statsOf(document, "3");
    INFO("otherWay: " << otherWay << ", volume: " << stats.volume);
    CHECK(kindOf(document, "3") == "solid");
    CHECK(stats.valid);
    CHECK_THAT(stats.volume, WithinRel(elbowVolume(), 1e-6));
    checkSound(document);
  }

  {
    // Sections of different numbers of segments are matched by the kernel. The
    // circle is the one inscribed in the square of the elbow above: the body
    // lies between that elbow and the same scaled to the area of the circle.
    Document document;
    document.add("rectangle", {{"point", at(-1.0, -11.0, 0.0)}, {"point2", at(1.0, -9.0, 0.0)}});
    document.add("circle", {{"type", "threePoints"}, {"points", {at(1.0, 0.0, 10.0), at(0.0, 0.0, 9.0), at(-1.0, 0.0, 10.0)}}});
    document.add("throughCurves", {{"sections", {curveRef(1), curveRef(2)}}});
    const auto stats = statsOf(document, "3");
    INFO("square to circle volume: " << stats.volume);
    CHECK(stats.valid);
    CHECK(stats.volume > elbowVolume() * pi / 4.0);
    CHECK(stats.volume < elbowVolume());
  }

  // Circles of radius 2 on planes through the X axis, their centres 10 from it,
  // turning from the XY plane to the XZ plane: towards a quarter torus, whose
  // volume is pi r^2 times the quarter circle of the centres (Pappus).
  constexpr double bend = 10.0;
  constexpr double radius = 2.0;
  const double quarterTorus = pi * radius * radius * (pi / 2.0) * bend;
  for (const int count : {3, 7}) {
    Document document;
    Json sections = Json::array();
    for (int k = 0; k < count; ++k) {
      const double angle = (pi / 2.0) * k / (count - 1);
      const double y = -bend * std::cos(angle);
      const double z = bend * std::sin(angle);
      const double uy = -std::cos(angle);
      const double uz = std::sin(angle);
      document.add("circle", {{"type", "threePoints"},
                              {"points", {at(radius, y, z), at(0.0, y + radius * uy, z + radius * uz), at(-radius, y, z)}}});
      sections.push_back(curveRef(static_cast<std::uint32_t>(k + 1)));
    }
    document.add("throughCurves", {{"sections", sections}});
    const std::string body = std::to_string(count + 1);
    const auto stats = statsOf(document, body);
    INFO("sections: " << count << ", volume: " << stats.volume);
    CHECK(kindOf(document, body) == "solid");
    CHECK(stats.valid);
    CHECK(stats.faces == 3);
    CHECK(stats.edges == 3);
    CHECK_THAT(stats.volume, WithinRel(quarterTorus, count == 3 ? 0.05 : 0.005));
    checkSound(document);
  }
}

namespace {

// Four lines round the rectangle of corners (x0, y0) and (x1, y1) at height z.
Json loopAt(Document& document, double x0, double y0, double x1, double y1, double z) {
  const std::array<Json, 4> corners{at(x0, y0, z), at(x1, y0, z), at(x1, y1, z), at(x0, y1, z)};
  Json loop = Json::array();
  for (std::size_t k = 0; k < 4; ++k) {
    const std::uint32_t id = document.add("line", {{"points", {corners[k], corners[(k + 1) % 4]}}});
    loop.push_back(curveRef(id));
  }
  return loop;
}

const char* const rim = "edge(cylinder:1:end|cylinder:1:wall)";

// How far from horizontal the normal of a body is near the rim of the cylinder
// of radius 5 and height 10, the worst of six points round it.
double rimTilt(const Document& document, const std::string& body) {
  double worst = 0.0;
  for (int k = 0; k < 6; ++k) {
    const double angle = pi * k / 3.0;
    const auto nearest = bodyOf(document, body).nearestFace({5.001 * std::cos(angle), 5.001 * std::sin(angle), 10.0005});
    worst = std::max(worst, std::asin(std::min(1.0, std::abs(nearest.normal[2]))));
  }
  return worst;
}

// How far a body bulges out past the cylinder of radius 5 a height dz above its
// rim, over dz squared: the curvature of its profile there, about half of it.
double bulge(const Document& document, const std::string& body, double dz) {
  const auto nearest = bodyOf(document, body).nearestFace({4.5, 0.0, 10.0 + dz});
  const double rise = nearest.point[2] - 10.0;
  return (nearest.point[0] - 5.0) / (rise * rise);
}

}  // namespace

TEST_CASE("a surface through curves can start or end at a point") {
  // A circle of radius 5 to a point 10 above its centre: a cone, pi r^2 h / 3,
  // its side pi r times the slant.
  Document document;
  document.add("circle", {{"center", at(0.0, 0.0, 0.0)}, {"radius", 5.0}});
  document.add("throughCurves", {{"sections", {curveRef(1)}}, {"endPoint", at(0.0, 0.0, 10.0)}});
  auto stats = statsOf(document, "2");
  CHECK(kindOf(document, "2") == "solid");
  CHECK(stats.valid);
  CHECK(stats.faces == 2);
  CHECK_THAT(stats.volume, WithinRel(250.0 * pi / 3.0, 1e-4));
  document.update(2, {{"sections", {curveRef(1)}}, {"startPoint", at(0.0, 0.0, -10.0)}});
  CHECK_THAT(statsOf(document, "2").volume, WithinRel(250.0 * pi / 3.0, 1e-4));
  document.update(2, {{"sections", {curveRef(1)}}, {"endPoint", at(0.0, 0.0, 10.0)}, {"bodyType", "sheet"}});
  stats = statsOf(document, "2");
  CHECK(stats.faces == 1);
  CHECK_THAT(stats.area, WithinRel(5.0 * pi * std::sqrt(125.0), 1e-4));
  checkSound(document);
  checkHistory(document, false);
  CHECK(contains(refusal([&] { document.update(2, {{"sections", {curveRef(1)}}}); }), "two sections at least"));
  CHECK(contains(refusal([&] { document.update(2, {{"sections", {curveRef(1)}}, {"endPoint", at(0.0, 0.0, 10.0)}, {"normalToEnds", true}}); }),
                 "a point has no plane"));
}

TEST_CASE("a surface through curves leaves the faces of its first section tangent or of the same curvature") {
  // The top rim of a cylinder of radius 5 to a circle of radius 8 ten higher.
  Document document;
  document.add("cylinder", {{"diameter", 10.0}, {"height", 10.0}});
  document.add("circle", {{"center", at(0.0, 0.0, 20.0)}, {"radius", 8.0}});
  const Json sections = {edgeRef(rim), curveRef(2)};
  document.add("throughCurves", {{"sections", sections}, {"bodyType", "sheet"}});
  // Straight on from the rim the side leans out at atan(3 / 10).
  CHECK(rimTilt(document, "3") > 0.2);
  for (const char* flow : {"notSpecified", "isoparametric", "perpendicular"}) {
    CAPTURE(flow);
    document.update(3, {{"sections", sections},
                        {"bodyType", "sheet"},
                        {"firstContinuity", "G1"},
                        {"firstFaces", {"cylinder:1:wall"}},
                        {"firstFlow", flow},
                        {"toleranceG0", 1e-4}});
    const auto stats = statsOf(document, "3");
    CHECK(stats.valid);
    CHECK(stats.faces == 1);
    CHECK(stats.edges == 3);
    CHECK(rimTilt(document, "3") < 1e-3);
  }
  const double tangent = bulge(document, "3", 0.05);
  CHECK(tangent > 1e-3);
  // G2: the wall is straight up, so the side starts without curvature.
  document.update(3, {{"sections", sections}, {"bodyType", "sheet"}, {"firstContinuity", "G2"}, {"firstFaces", {"cylinder:1:wall"}}, {"toleranceG0", 1e-4}});
  CHECK(statsOf(document, "3").valid);
  CHECK(rimTilt(document, "3") < 1e-3);
  CHECK(std::abs(bulge(document, "3", 0.05)) < 0.2 * tangent);
  checkSound(document);

  // Closed sections give a solid capped at both ends; a point closes it at one.
  document.update(3, {{"sections", sections}, {"firstContinuity", "G1"}, {"firstFaces", {"cylinder:1:wall"}}, {"toleranceG0", 1e-4}});
  CHECK(kindOf(document, "3") == "solid");
  CHECK(statsOf(document, "3").valid);
  CHECK(statsOf(document, "3").faces == 3);
  document.update(3, {{"sections", {edgeRef(rim)}}, {"endPoint", at(0.0, 0.0, 15.0)}, {"bodyType", "sheet"}, {"firstContinuity", "G1"},
                      {"firstFaces", {"cylinder:1:wall"}}, {"toleranceG0", 1e-4}});
  CHECK(statsOf(document, "3").valid);
  CHECK(rimTilt(document, "3") < 1e-3);
  checkSound(document);

  CHECK(contains(refusal([&] { document.update(3, {{"sections", sections}, {"firstContinuity", "G1"}}); }), "select the faces"));
  CHECK(contains(refusal([&] {
                   document.update(3, {{"sections", sections}, {"firstContinuity", "G1"}, {"firstFaces", {"cylinder:1:wall"}}, {"normalToEnds", true}});
                 }),
                 "must stay G0"));
}

TEST_CASE("the alignment of a surface through curves sets which points of the sections are joined") {
  // A rectangle 20 x 10 under a square of side 15 ten higher, both 60 round.
  // By their corners each slice is a rectangle, (20 - 5t) by (10 + 5t): the
  // volume is 10 (200 / 3 + 225 / 3 + 450 / 6). By arc length, fractions
  // 0, 1/3, 1/2, 5/6 of the rectangle meet 0, 1/4, 1/2, 3/4 of the square:
  // the slices are octagons of areas 200, 212.5 and 225 at the bottom, half
  // way and top, quadratic between, so 10 (200 + 4 * 212.5 + 225) / 6 = 2125.
  // Starting the rectangle on a short side gives the same by symmetry.
  Document document;
  document.add("rectangle", {{"point", at(-10.0, -5.0, 0.0)}, {"point2", at(10.0, 5.0, 0.0)}});
  const Json square = loopAt(document, -7.5, -7.5, 7.5, 7.5, 10.0);
  const std::uint32_t loft = document.add("throughCurves", {{"sections", {curveRef(1), square}}});
  const std::string body = std::to_string(loft);
  CHECK_THAT(statsOf(document, body).volume, WithinRel(6500.0 / 3.0, 1e-6));
  CHECK(statsOf(document, body).faces == 6);
  document.update(loft, {{"sections", {curveRef(1), square}}, {"alignment", "arcLength"}});
  auto stats = statsOf(document, body);
  CHECK(kindOf(document, body) == "solid");
  CHECK(stats.valid);
  CHECK(stats.faces == 8);
  CHECK_THAT(stats.volume, WithinRel(2125.0, 1e-6));
  checkSound(document);
  checkHistory(document, false);
  CHECK(contains(refusal([&] { document.update(loft, {{"sections", {curveRef(1), square}}, {"alignment", "distance"}, {"alignVector", at(1.0, 0.0, 0.0)}}); }),
                 "take open sections"));

  // Two circles of radius 5, ten apart, joined from points a quarter turn
  // apart: each slice is a circle of radius 5 sqrt((1 - t)^2 + t^2), the
  // volume 250 pi (2 / 3) instead of 250 pi.
  Document twisted;
  twisted.add("circle", {{"center", at(0.0, 0.0, 0.0)}, {"radius", 5.0}});
  twisted.add("circle", {{"center", at(0.0, 0.0, 10.0)}, {"radius", 5.0}});
  twisted.add("throughCurves", {{"sections", {curveRef(1), curveRef(2)}},
                                {"alignment", "byPoints"},
                                {"alignPoints", {{at(5.0, 0.0, 0.0)}, {at(0.0, 5.0, 10.0)}}},
                                {"toleranceG0", 1e-4}});
  CHECK(statsOf(twisted, "3").valid);
  CHECK(statsOf(twisted, "3").faces == 3);
  CHECK_THAT(statsOf(twisted, "3").volume, WithinRel(500.0 * pi / 3.0, 1e-4));
  CHECK(contains(refusal([&] {
                   twisted.update(3, {{"sections", {curveRef(1), curveRef(2)}}, {"alignment", "byPoints"}, {"alignPoints", {{at(5.0, 0.0, 0.0)}, {}}}});
                 }),
                 "matches the points in order"));
}

TEST_CASE("open sections are aligned along a vector, about an axis or by a spine") {
  // A line 10 long under one 20 long, in the plane y = 0: joined end to end the
  // sheet is a trapezoid of 150; at equal x it keeps to the x both span, a
  // square of 100; square to a spine from x = 2 to x = 8, a rectangle of 60.
  Document document;
  document.add("line", {{"points", {at(0.0, 0.0, 0.0), at(10.0, 0.0, 0.0)}}});
  document.add("line", {{"points", {at(-5.0, 0.0, 10.0), at(15.0, 0.0, 10.0)}}});
  document.add("line", {{"points", {at(2.0, -5.0, 5.0), at(8.0, -5.0, 5.0)}}});
  const Json sections = {curveRef(1), curveRef(2)};
  document.add("throughCurves", {{"sections", sections}});
  CHECK_THAT(statsOf(document, "4").area, WithinRel(150.0, 1e-6));
  document.update(4, {{"sections", sections}, {"alignment", "distance"}, {"alignVector", at(1.0, 0.0, 0.0)}});
  auto stats = statsOf(document, "4");
  CHECK(kindOf(document, "4") == "sheet");
  CHECK(stats.valid);
  CHECK(stats.faces == 1);
  CHECK(stats.edges == 4);
  CHECK_THAT(stats.area, WithinRel(100.0, 1e-6));
  document.update(4, {{"sections", sections}, {"alignment", "spine"}, {"spine", curveRef(3)}});
  CHECK(statsOf(document, "4").valid);
  CHECK_THAT(statsOf(document, "4").area, WithinRel(60.0, 1e-6));
  checkSound(document);
  CHECK(contains(refusal([&] { document.update(4, {{"sections", sections}, {"alignment", "distance"}, {"alignVector", at(0.0, 0.0, 1.0)}}); }),
                 "share no range"));

  // A quarter of a circle of radius 10 under an arc of radius 20, ten higher,
  // from -30 to 120 degrees: at equal angles about Z they span the quarter of
  // the cone frustum between them, pi (10 + 20) times the slant 10 sqrt 2, over 4.
  Document arcs;
  const double c = std::sqrt(0.5);
  const auto onArc = [](double radius, double degrees, double z) { return at(radius * std::cos(degrees * pi / 180.0), radius * std::sin(degrees * pi / 180.0), z); };
  arcs.add("arc", {{"type", "threePoints"}, {"points", {at(10.0, 0.0, 0.0), at(10.0 * c, 10.0 * c, 0.0), at(0.0, 10.0, 0.0)}}});
  arcs.add("arc", {{"type", "threePoints"}, {"points", {onArc(20.0, -30.0, 10.0), onArc(20.0, 45.0, 10.0), onArc(20.0, 120.0, 10.0)}}});
  arcs.add("throughCurves", {{"sections", {curveRef(1), curveRef(2)}}, {"alignment", "angle"}, {"alignVector", at(0.0, 0.0, 1.0)}, {"toleranceG0", 1e-4}});
  CHECK(statsOf(arcs, "3").valid);
  CHECK(statsOf(arcs, "3").faces == 1);
  CHECK_THAT(statsOf(arcs, "3").area, WithinRel(7.5 * pi * std::sqrt(200.0), 1e-4));
  checkSound(arcs);
}

TEST_CASE("a surface through curves is one patch or several along its sections, open or closed in V") {
  // Circles of radii 5, 10, 5, 10, 5 at heights 0, 5, 10, 15, 20, spaced
  // evenly: across them each column of poles is the radius times that of a
  // circle. One patch is the quartic through the radii, r = 5 + (320/3) w^2 -
  // (1280/3) w^4 about the middle, and the volume 20 pi times the mean of r^2,
  // 44575 / 567. Several patches are the cubic spline with a knot half way,
  // poles 5, 55/3, -25/3, 55/3, 5, whose mean of r^2 is 515 / 7.
  Document document;
  Json sections = Json::array();
  for (int k = 0; k < 5; ++k) {
    document.add("circle", {{"center", at(0.0, 0.0, 5.0 * k)}, {"radius", k % 2 == 0 ? 5.0 : 10.0}});
    sections.push_back(curveRef(static_cast<std::uint32_t>(k + 1)));
  }
  const Json options = {{"sections", sections}, {"alignment", "arcLength"}, {"toleranceG0", 1e-4}};
  document.add("throughCurves", options);
  auto stats = statsOf(document, "6");
  CHECK(stats.valid);
  CHECK(stats.faces == 3);
  CHECK_THAT(stats.volume, WithinRel(20.0 * pi * 515.0 / 7.0, 1e-4));
  Json single = options;
  single["patchType"] = "single";
  document.update(6, single);
  CHECK(statsOf(document, "6").valid);
  CHECK_THAT(statsOf(document, "6").volume, WithinRel(20.0 * pi * 44575.0 / 567.0, 1e-4));
  // Rebuilt at degree 5 within the tolerance: the same body to it.
  Json rebuilt = options;
  rebuilt["rebuildDegree"] = 5;
  rebuilt["toleranceG0"] = 1e-3;
  document.update(6, rebuilt);
  CHECK(statsOf(document, "6").valid);
  CHECK(statsOf(document, "6").faces == 3);
  CHECK_THAT(statsOf(document, "6").volume, WithinRel(20.0 * pi * 515.0 / 7.0, 1e-3));
  checkSound(document);

  // Twelve circles of radius 2 round the Z axis, their centres 10 from it,
  // closed in V: a torus, 2 pi^2 R r^2 (Pappus).
  Document ring;
  Json round = Json::array();
  constexpr int count = 12;
  for (int k = 0; k < count; ++k) {
    const double angle = 2.0 * pi * k / count;
    const double ux = std::cos(angle);
    const double uy = std::sin(angle);
    ring.add("circle", {{"type", "threePoints"}, {"points", {at(12.0 * ux, 12.0 * uy, 0.0), at(10.0 * ux, 10.0 * uy, 2.0), at(8.0 * ux, 8.0 * uy, 0.0)}}});
    round.push_back(curveRef(static_cast<std::uint32_t>(k + 1)));
  }
  ring.add("throughCurves", {{"sections", round}, {"closedV", true}, {"toleranceG0", 1e-4}});
  const std::string torus = std::to_string(count + 1);
  stats = statsOf(ring, torus);
  CHECK(kindOf(ring, torus) == "solid");
  CHECK(stats.valid);
  CHECK(stats.faces == 1);
  CHECK_THAT(stats.volume, WithinRel(2.0 * pi * pi * 10.0 * 4.0, 2e-3));
  checkSound(ring);
  CHECK(contains(refusal([&] { ring.update(static_cast<std::uint32_t>(count + 1), {{"sections", {curveRef(1), curveRef(2)}}, {"closedV", true}}); }), "three sections at least"));
}

TEST_CASE("a closed section of a surface through curves starts at its origin curve") {
  // Two squares of side 10, ten apart. Matched corner to corner the body is a
  // box of 1000; the top started one side further round, each slice is the
  // polygon through (1 - t) P_i + t P_(i+1), of area 100 (1 - 2t + 2t^2), and
  // the volume 2000 / 3.
  Document document;
  const Json bottom = loopAt(document, -5.0, -5.0, 5.0, 5.0, 0.0);
  const Json top = loopAt(document, -5.0, -5.0, 5.0, 5.0, 10.0);
  Json options = {{"sections", {bottom, top}}, {"originCurves", {curveRef(1), nullptr}}};
  const std::uint32_t loft = document.add("throughCurves", options);
  const std::string body = std::to_string(loft);
  auto stats = statsOf(document, body);
  CHECK(stats.valid);
  CHECK(stats.faces == 6);
  CHECK_THAT(stats.volume, WithinRel(1000.0, 1e-6));
  options["originCurves"] = {curveRef(1), curveRef(6)};
  document.update(loft, options);
  stats = statsOf(document, body);
  CHECK(kindOf(document, body) == "solid");
  CHECK(stats.valid);
  CHECK(stats.faces == 6);
  CHECK(stats.edges == 12);
  CHECK_THAT(stats.volume, WithinRel(2000.0 / 3.0, 1e-6));
  checkSound(document);
  checkHistory(document, false);
  CHECK(contains(refusal([&] { document.update(loft, {{"sections", {bottom, top}}, {"originCurves", Json::array({curveRef(1)})}}); }), "one per section"));

  Document open;
  open.add("line", {{"points", {at(0.0, 0.0, 0.0), at(10.0, 0.0, 0.0)}}});
  open.add("line", {{"points", {at(0.0, 0.0, 10.0), at(10.0, 0.0, 10.0)}}});
  open.add("throughCurves", {{"sections", {curveRef(1), curveRef(2)}}});
  CHECK(contains(refusal([&] { open.update(3, {{"sections", {curveRef(1), curveRef(2)}}, {"originCurves", {curveRef(1), nullptr}}}); }),
                 "these sections are open"));
}

TEST_CASE("a surface through curves can be split along its sections and rebuilt by Auto Fit") {
  // The five circles of the patch test, the cubic spline through their radii:
  // split along the three inner circles the side is four faces of the same volume.
  Document document;
  Json sections = Json::array();
  for (int k = 0; k < 5; ++k) {
    document.add("circle", {{"center", at(0.0, 0.0, 5.0 * k)}, {"radius", k % 2 == 0 ? 5.0 : 10.0}});
    sections.push_back(curveRef(static_cast<std::uint32_t>(k + 1)));
  }
  document.add("throughCurves", {{"sections", sections}, {"alignment", "arcLength"}, {"toleranceG0", 1e-4}, {"splitOutput", true}});
  auto stats = statsOf(document, "6");
  CHECK(kindOf(document, "6") == "solid");
  CHECK(stats.valid);
  CHECK(stats.faces == 6);
  CHECK(stats.edges == 9);
  CHECK_THAT(stats.volume, WithinRel(20.0 * pi * 515.0 / 7.0, 1e-4));
  checkSound(document);

  // Circles of radii 5 and 10 ten apart: the frustum, pi h (R^2 + R r + r^2) / 3,
  // fitted at the lowest degree up to 9 that keeps within the tolerance; one
  // segment of degree 1 cannot follow a circle.
  Document frustum;
  frustum.add("circle", {{"center", at(0.0, 0.0, 0.0)}, {"radius", 5.0}});
  frustum.add("circle", {{"center", at(0.0, 0.0, 10.0)}, {"radius", 10.0}});
  const Json fit = {{"sections", {curveRef(1), curveRef(2)}}, {"alignment", "arcLength"}, {"toleranceG0", 1e-3},
                    {"rebuildDegree", 9}, {"rebuildAutoFit", true}, {"rebuildSegments", 10}};
  frustum.add("throughCurves", fit);
  stats = statsOf(frustum, "3");
  CHECK(stats.valid);
  CHECK(stats.faces == 3);
  CHECK_THAT(stats.volume, WithinRel(pi * 10.0 * 175.0 / 3.0, 1e-3));
  checkSound(frustum);
  Json coarse = fit;
  coarse["rebuildDegree"] = 1;
  coarse["rebuildSegments"] = 1;
  CHECK(contains(refusal([&] { frustum.update(3, coarse); }), "could not be fitted"));
}

TEST_CASE("a sampled surface through curves leaves its end sections square to their planes") {
  Document document;
  document.add("circle", {{"center", at(0.0, 0.0, 0.0)}, {"radius", 5.0}});
  document.add("circle", {{"center", at(10.0, 0.0, 10.0)}, {"radius", 5.0}});
  document.add("throughCurves", {{"sections", {curveRef(1), curveRef(2)}}, {"normalToEnds", true}, {"alignment", "arcLength"}, {"toleranceG0", 1e-4}});
  CHECK(statsOf(document, "3").valid);
  CHECK(statsOf(document, "3").faces == 3);
  CHECK_THAT(statsOf(document, "3").volume, WithinRel(250.0 * pi, 1e-4));
  CHECK(std::abs(slabCentroid(document, "3", 0.0, 0.02)[0]) < 1e-3);
  CHECK(std::abs(slabCentroid(document, "3", 9.98, 0.02)[0] - 10.0) < 1e-3);
}

namespace {

double gapAt(const Document& document, const std::string& body, const std::array<double, 3>& p) {
  const auto nearest = bodyOf(document, body).nearestFace(p);
  return std::hypot(nearest.point[0] - p[0], nearest.point[1] - p[1], nearest.point[2] - p[2]);
}

}  // namespace

namespace {

// A side of the body between two squares of side 10, ten apart, whose corners are joined a side on: the ruled surface
// between a side and the next one, or the same side run the other way, 100 times the integral over the unit square
// of sqrt(v^2 + (1 - v)^2 + w^2), w = u - v or u.
double turnedSide(bool against) {
  constexpr int steps = 400;
  double sum = 0.0;
  for (int i = 0; i < steps; ++i) {
    for (int j = 0; j < steps; ++j) {
      const double u = (i + 0.5) / steps;
      const double v = (j + 0.5) / steps;
      const double w = against ? u : u - v;
      sum += std::sqrt(v * v + (1.0 - v) * (1.0 - v) + w * w);
    }
  }
  return 100.0 * sum / (steps * steps);
}

Json startAt(double x, double y, double z, double dx, double dy) { return {{"point", at(x, y, z)}, {"direction", at(dx, dy, 0.0)}}; }

}  // namespace

TEST_CASE("the sections of a surface through curves start and run as they are told") {
  // Two squares of side 10, ten apart. Started at the same corner they give the box; the top started a side on,
  // each slice is the polygon through (1 - t) P_i + t P_(i+1), of area 100 (1 - 2t + 2t^2): 2000 / 3, where the
  // start worked out from the bottom would give the box again.
  Document document;
  const Json bottom = loopAt(document, -5.0, -5.0, 5.0, 5.0, 0.0);
  const Json top = loopAt(document, -5.0, -5.0, 5.0, 5.0, 10.0);
  Json options = {{"sections", {bottom, top}}, {"sectionStarts", {startAt(-5.0, -5.0, 0.0, 1.0, 0.0), startAt(-5.0, -5.0, 10.0, 1.0, 0.0)}}};
  const std::uint32_t loft = document.add("throughCurves", options);
  const std::string body = std::to_string(loft);
  auto stats = statsOf(document, body);
  CHECK(stats.valid);
  CHECK(stats.faces == 6);
  CHECK(stats.edges == 12);
  CHECK_THAT(stats.volume, WithinRel(1000.0, 1e-6));
  CHECK_THAT(stats.area, WithinRel(600.0, 1e-6));
  options["sectionStarts"] = {startAt(-5.0, -5.0, 0.0, 1.0, 0.0), startAt(5.0, -5.0, 10.0, 0.0, 1.0)};
  document.update(loft, options);
  stats = statsOf(document, body);
  CHECK(kindOf(document, body) == "solid");
  CHECK(stats.valid);
  CHECK(stats.faces == 6);
  CHECK(stats.edges == 12);
  CHECK_THAT(stats.volume, WithinRel(2000.0 / 3.0, 1e-6));
  CHECK_THAT(stats.area, WithinRel(200.0 + 4.0 * turnedSide(false), 1e-5));
  checkSound(document);
  checkHistory(document, false);
  // The direction is taken as told too: the top run the other way round from the same corner crosses the sides,
  // which a sheet shows.
  options["bodyType"] = "sheet";
  options["sectionStarts"] = {startAt(-5.0, -5.0, 0.0, 1.0, 0.0), startAt(-5.0, -5.0, 10.0, 0.0, 1.0)};
  document.update(loft, options);
  stats = statsOf(document, body);
  CHECK(kindOf(document, body) == "sheet");
  CHECK(stats.valid);
  CHECK(stats.faces == 4);
  CHECK(stats.edges == 12);
  CHECK_THAT(stats.area, WithinRel(4.0 * turnedSide(true), 1e-5));
  CHECK(contains(refusal([&] { document.update(loft, {{"sections", {bottom, top}}, {"sectionStarts", Json::array({nullptr})}}); }), "one per section"));
  CHECK(contains(refusal([&] { document.update(loft, {{"sections", {bottom, top}}, {"sectionStarts", {at(0.0, 0.0, 0.0), nullptr}}}); }),
                 "a point and a direction"));
}

TEST_CASE("alignment points round closed sections join the corners they name") {
  // The squares of side 10, ten apart, their corners named in order from one corner below and from the next above:
  // the body turned a side on, 2000 / 3.
  Document document;
  const Json bottom = loopAt(document, -5.0, -5.0, 5.0, 5.0, 0.0);
  const Json top = loopAt(document, -5.0, -5.0, 5.0, 5.0, 10.0);
  const auto corners = [](double z, std::size_t from) {
    const std::array<Json, 4> all{at(-5.0, -5.0, z), at(5.0, -5.0, z), at(5.0, 5.0, z), at(-5.0, 5.0, z)};
    Json list = Json::array();
    for (std::size_t k = 0; k < 4; ++k) {
      list.push_back(all[(from + k) % 4]);
    }
    return list;
  };
  Json options = {{"sections", {bottom, top}}, {"alignment", "byPoints"}, {"alignPoints", {corners(0.0, 0), corners(10.0, 0)}}};
  const std::uint32_t loft = document.add("throughCurves", options);
  const std::string body = std::to_string(loft);
  auto stats = statsOf(document, body);
  CHECK(stats.valid);
  CHECK(stats.faces == 6);
  CHECK(stats.edges == 12);
  CHECK_THAT(stats.volume, WithinRel(1000.0, 1e-6));
  CHECK_THAT(stats.area, WithinRel(600.0, 1e-6));
  options["alignPoints"] = {corners(0.0, 0), corners(10.0, 1)};
  document.update(loft, options);
  stats = statsOf(document, body);
  CHECK(kindOf(document, body) == "solid");
  CHECK(stats.valid);
  CHECK(stats.faces == 6);
  CHECK(stats.edges == 12);
  CHECK_THAT(stats.volume, WithinRel(2000.0 / 3.0, 1e-6));
  CHECK_THAT(stats.area, WithinRel(200.0 + 4.0 * turnedSide(false), 1e-5));
  checkSound(document);
  checkHistory(document, false);
  // The same points as their lengths along each section from its start, the top counted from a side on.
  options.erase("alignPoints");
  options["sectionStarts"] = {startAt(-5.0, -5.0, 0.0, 1.0, 0.0), startAt(-5.0, -5.0, 10.0, 1.0, 0.0)};
  options["alignLengths"] = {{0.0, 10.0, 20.0, 30.0}, {10.0, 20.0, 30.0, 40.0}};
  document.update(loft, options);
  stats = statsOf(document, body);
  CHECK(stats.valid);
  CHECK(stats.faces == 6);
  CHECK(stats.edges == 12);
  CHECK_THAT(stats.volume, WithinRel(2000.0 / 3.0, 1e-6));
  CHECK_THAT(stats.area, WithinRel(200.0 + 4.0 * turnedSide(false), 1e-5));
  options["alignLengths"] = {{0.0, 10.0, 20.0, 30.0}, {10.0, 20.0, 30.0, 50.0}};
  CHECK(contains(refusal([&] { document.update(loft, options); }), "past its end"));
  options["alignPoints"] = {corners(0.0, 0), corners(10.0, 0)};
  CHECK(contains(refusal([&] { document.update(loft, options); }), "not both"));
}

TEST_CASE("Preserve Shape cleared makes one smooth surface round the sections within the G0 tolerance") {
  // Two squares of 20 ten apart. The one surface follows each square within half the G0 tolerance, 0.05, and
  // smooths its corners but the one the sections start on, where it closes: two faces round, cut there and half
  // way round, four edges round the ends and two along. The volume and the area are those of the box within the
  // layer 0.05 thick over its sides, 80 by 10, and round its ends.
  Document document;
  const Json bottom = loopAt(document, 0.0, 0.0, 20.0, 20.0, 0.0);
  const Json top = loopAt(document, 0.0, 0.0, 20.0, 20.0, 10.0);
  document.add("throughCurves", {{"sections", {bottom, top}}});
  CHECK_THAT(statsOf(document, "9").volume, WithinRel(4000.0, 1e-9));
  CHECK(statsOf(document, "9").faces == 6);
  Json smooth = {{"sections", {bottom, top}},
                 {"sectionStarts", {startAt(0.0, 0.0, 0.0, 1.0, 0.0), startAt(0.0, 0.0, 10.0, 1.0, 0.0)}},
                 {"preserveShape", false},
                 {"toleranceG0", 0.1}};
  document.update(9, smooth);
  auto stats = statsOf(document, "9");
  CHECK(stats.valid);
  CHECK(kindOf(document, "9") == "solid");
  CHECK(stats.faces == 4);
  CHECK(stats.edges == 6);
  CHECK_THAT(stats.volume, WithinAbs(4000.0, 0.05 * 800.0));
  CHECK(std::abs(stats.volume - 4000.0) > 1e-6);
  CHECK_THAT(stats.area, WithinAbs(1600.0, 0.05 * 160.0 + 1.0));
  CHECK(gapAt(document, "9", {0.0, 0.0, 5.0}) < 1e-9);
  CHECK(gapAt(document, "9", {20.0, 20.0, 5.0}) < 0.05);
  CHECK(gapAt(document, "9", {10.0, 0.0, 5.0}) < 0.05);
  checkSound(document);
  checkHistory(document, false);
  // Started half way along a side by its alignment points, the surface runs smooth through its start: one face
  // round, closed on itself, an edge round each end and its seam.
  const auto middles = [](double z) { return Json::array({at(10.0, 0.0, z), at(20.0, 10.0, z), at(10.0, 20.0, z), at(0.0, 10.0, z)}); };
  smooth["alignment"] = "byPoints";
  smooth["alignPoints"] = {middles(0.0), middles(10.0)};
  document.update(9, smooth);
  stats = statsOf(document, "9");
  CHECK(stats.valid);
  CHECK(kindOf(document, "9") == "solid");
  CHECK(stats.faces == 3);
  CHECK(stats.edges == 3);
  CHECK_THAT(stats.volume, WithinAbs(4000.0, 0.05 * 800.0));
  CHECK_THAT(stats.area, WithinAbs(1600.0, 0.05 * 160.0 + 1.0));
  for (const double x : {0.0, 20.0}) {
    for (const double y : {0.0, 20.0}) {
      CHECK(gapAt(document, "9", {x, y, 5.0}) < 0.05);
    }
  }
  Json sheet = smooth;
  sheet["bodyType"] = "sheet";
  document.update(9, sheet);
  stats = statsOf(document, "9");
  CHECK(stats.valid);
  CHECK(kindOf(document, "9") == "sheet");
  CHECK(stats.faces == 1);
  CHECK(stats.edges == 3);
  CHECK_THAT(stats.area, WithinAbs(800.0, 1.0));
  checkSound(document);

  // Smooth sections keep their joints out of the faces: two rings of radius 5 and 3, ten apart, are the frustum.
  Document rings;
  rings.add("circle", {{"center", at(0.0, 0.0, 0.0)}, {"radius", 5.0}});
  rings.add("circle", {{"center", at(0.0, 0.0, 10.0)}, {"radius", 3.0}});
  rings.add("throughCurves", {{"sections", {curveRef(1), curveRef(2)}}, {"preserveShape", false}, {"toleranceG0", 0.001}});
  stats = statsOf(rings, "3");
  CHECK(stats.valid);
  CHECK(kindOf(rings, "3") == "solid");
  CHECK(stats.faces == 3);
  CHECK(stats.edges == 3);
  CHECK_THAT(stats.volume, WithinRel(pi * 10.0 * 49.0 / 3.0, 1e-3));
  CHECK_THAT(stats.area, WithinRel(pi * (25.0 + 9.0 + 8.0 * std::sqrt(104.0)), 1e-3));
  checkSound(rings);
}

TEST_CASE("Flow Direction Adjacent Edges leaves the faces along their side edges") {
  // A trapezoid in the plane y = 0, its top 14 wide and its sides leaning out
  // by 2 in 10; from its top edge to a line 10 higher and 5 off the plane.
  Document document;
  document.add("line", {{"points", {at(0.0, 0.0, 0.0), at(10.0, 0.0, 0.0)}}});
  document.add("line", {{"points", {at(-2.0, 0.0, 10.0), at(12.0, 0.0, 10.0)}}});
  document.add("throughCurves", {{"sections", {curveRef(1), curveRef(2)}}, {"ruled", true}, {"bodyType", "sheet"}});
  document.add("line", {{"points", {at(-4.0, 5.0, 20.0), at(14.0, 5.0, 20.0)}}});
  const auto lean = [&](const char* flow) {
    const std::uint32_t id = document.add("throughCurves", {{"sections", {curveRef(2), curveRef(4)}},
                                                             {"bodyType", "sheet"},
                                                             {"firstContinuity", "G1"},
                                                             {"firstFaces", {"throughCurves:3:side:curve:1:line"}},
                                                             {"firstFlow", flow},
                                                             {"toleranceG0", 1e-4}});
    const std::string body = std::to_string(id);
    const auto stats = statsOf(document, body);
    CHECK(stats.valid);
    CHECK(stats.faces == 1);
    CHECK(stats.edges == 4);
    // 0.2 along the left side of the trapezoid past its top corner.
    const double s = 0.2 / std::sqrt(104.0);
    const double gap = gapAt(document, body, {-2.0 - 2.0 * s, 0.0, 10.0 + 10.0 * s});
    document.remove(id);
    return gap;
  };
  CHECK(lean("adjacentEdges") < 0.01);
  CHECK(lean("perpendicular") > 0.025);
  checkSound(document);

  Document round;
  round.add("cylinder", {{"diameter", 10.0}, {"height", 10.0}});
  round.add("circle", {{"center", at(0.0, 0.0, 20.0)}, {"radius", 8.0}});
  CHECK(contains(refusal([&] {
                   round.add("throughCurves", {{"sections", {edgeRef(rim), curveRef(2)}},
                                               {"bodyType", "sheet"},
                                               {"firstContinuity", "G1"},
                                               {"firstFaces", {"cylinder:1:wall"}},
                                               {"firstFlow", "adjacentEdges"}});
                 }),
                 "must be open"));
}

TEST_CASE("Patch Type Match String puts a patch between each two sections") {
  // The circles of the patch test, radii 5, 10, 5, 10, 5 at heights 0 to 20:
  // with a knot at each section and no curvature at the ends, the radius is the
  // natural cubic spline through them, whose mean of r^2 is 22195 / 343.
  Document document;
  Json sections = Json::array();
  for (int k = 0; k < 5; ++k) {
    document.add("circle", {{"center", at(0.0, 0.0, 5.0 * k)}, {"radius", k % 2 == 0 ? 5.0 : 10.0}});
    sections.push_back(curveRef(static_cast<std::uint32_t>(k + 1)));
  }
  document.add("throughCurves", {{"sections", sections}, {"alignment", "arcLength"}, {"patchType", "matchString"}, {"toleranceG0", 1e-4}});
  auto stats = statsOf(document, "6");
  CHECK(stats.valid);
  CHECK(stats.faces == 3);
  CHECK(stats.edges == 3);
  CHECK_THAT(stats.volume, WithinRel(20.0 * pi * 22195.0 / 343.0, 1e-4));
  // Split along the sections: one face round for each patch.
  document.update(6, {{"sections", sections}, {"alignment", "arcLength"}, {"patchType", "matchString"}, {"splitOutput", true}, {"toleranceG0", 1e-4}});
  stats = statsOf(document, "6");
  CHECK(stats.valid);
  CHECK(stats.faces == 6);
  CHECK_THAT(stats.volume, WithinRel(20.0 * pi * 22195.0 / 343.0, 1e-4));
  checkSound(document);
  CHECK(contains(refusal([&] { document.update(6, {{"sections", sections}, {"patchType", "matched"}}); }), "matchString"));
}

TEST_CASE("Construction Spline Points and Simple build the surface from fewer points") {
  // Two splines through the same four points, ten apart: through their points
  // alone, the surface passes through all eight.
  Document document;
  const auto points = [](double z) { return std::vector<std::array<double, 3>>{{0.0, 0.0, z}, {10.0, 5.0, z}, {20.0, 0.0, z}, {30.0, 5.0, z}}; };
  for (const double z : {0.0, 10.0}) {
    Json list = Json::array();
    for (const auto& p : points(z)) {
      list.push_back(at(p[0], p[1], p[2]));
    }
    document.add("spline", {{"points", list}});
  }
  document.add("throughCurves", {{"sections", {curveRef(1), curveRef(2)}}, {"bodyType", "sheet"}});
  const double normal = statsOf(document, "3").area;
  document.update(3, {{"sections", {curveRef(1), curveRef(2)}}, {"bodyType", "sheet"}, {"construction", "splinePoints"}});
  auto stats = statsOf(document, "3");
  CHECK(stats.valid);
  CHECK(stats.faces == 1);
  CHECK(stats.edges == 4);
  CHECK_THAT(stats.area, WithinRel(normal, 1e-2));
  for (const double z : {0.0, 10.0}) {
    for (const auto& p : points(z)) {
      CHECK(gapAt(document, "3", p) < 1e-7);
    }
  }
  for (const std::string& name : bodyOf(document, "3").faceNames()) {
    CHECK(contains(name, ":spline"));
  }
  checkSound(document);
  document.add("line", {{"points", {at(0.0, 0.0, 20.0), at(30.0, 5.0, 20.0)}}});
  std::string message = refusal([&] { document.add("throughCurves", {{"sections", {curveRef(1), curveRef(4)}}, {"bodyType", "sheet"}, {"construction", "splinePoints"}}); });
  CAPTURE(message);
  CHECK(contains(message, "is not one"));
  document.add("spline", {{"points", {at(0.0, 0.0, 30.0), at(10.0, 5.0, 30.0), at(20.0, 0.0, 30.0), at(25.0, 3.0, 30.0), at(30.0, 5.0, 30.0)}}});
  message = refusal([&] { document.add("throughCurves", {{"sections", {curveRef(1), curveRef(5)}}, {"bodyType", "sheet"}, {"construction", "splinePoints"}}); });
  CAPTURE(message);
  CHECK(contains(message, "section 1 has 4, section 2 has 5"));
  CHECK(contains(refusal([&] {
                   document.update(3, {{"sections", {curveRef(1), curveRef(2)}}, {"construction", "simple"}, {"bodyType", "sheet"}, {"rebuildDegree", 3}});
                 }),
                 "Normal construction only"));

  // Simple: the frustum between squares of 20 and 10, 10 high, h (A1 + A2 + sqrt(A1 A2)) / 3, as the normal build.
  Document frustum;
  const Json big = loopAt(frustum, 0.0, 0.0, 20.0, 20.0, 0.0);
  const Json small = loopAt(frustum, 5.0, 5.0, 15.0, 15.0, 10.0);
  frustum.add("throughCurves", {{"sections", {big, small}}, {"construction", "simple"}});
  stats = statsOf(frustum, "9");
  CHECK(stats.valid);
  CHECK(stats.faces == 6);
  CHECK(stats.edges == 12);
  CHECK_THAT(stats.volume, WithinRel(7000.0 / 3.0, 1e-9));
  // Two circles of radius 5: a cylinder within the tolerance.
  Document tube;
  tube.add("circle", {{"center", at(0.0, 0.0, 0.0)}, {"radius", 5.0}});
  tube.add("circle", {{"center", at(0.0, 0.0, 10.0)}, {"radius", 5.0}});
  tube.add("throughCurves", {{"sections", {curveRef(1), curveRef(2)}}, {"construction", "simple"}, {"bodyType", "sheet"}});
  stats = statsOf(tube, "3");
  CHECK(stats.valid);
  CHECK(stats.faces == 1);
  CHECK_THAT(stats.area, WithinRel(100.0 * pi, 1e-3));
  checkSound(tube);
}

TEST_CASE("a Section Template of the Simple construction sets the spans the other sections follow") {
  // An uneven section at z 0 and a smooth one at z 10, matched by arc length.
  Document document;
  const std::vector<std::array<double, 3>> uneven{{0.0, 0.0, 0.0},   {5.0, 3.0, 0.0},  {10.0, -3.0, 0.0}, {15.0, 3.0, 0.0},
                                                  {20.0, -3.0, 0.0}, {25.0, 3.0, 0.0}, {30.0, 0.0, 0.0}};
  const std::vector<std::array<double, 3>> smooth{{0.0, 0.0, 10.0}, {15.0, 4.0, 10.0}, {30.0, 0.0, 10.0}};
  for (const auto& points : {uneven, smooth}) {
    Json list = Json::array();
    for (const auto& p : points) {
      list.push_back(at(p[0], p[1], p[2]));
    }
    document.add("spline", {{"points", list}});
  }
  const auto params = [](int chosen, const std::string& construction = "simple") {
    Json made{{"sections", {curveRef(1), curveRef(2)}}, {"bodyType", "sheet"}, {"alignment", "arcLength"}, {"construction", construction}};
    if (chosen >= 0) {
      made["sectionTemplate"] = chosen;
    }
    return made;
  };
  const auto spans = [&] {
    const kernel::Solid& body = bodyOf(document, "3");
    REQUIRE(body.faceNames().size() == 1);
    return body.faceSpans(*body.faceByName(body.faceNames().front()));
  };
  document.add("throughCurves", params(-1, "normal"));
  const double normal = statsOf(document, "3").area;
  document.update(3, params(-1));
  const auto untemplated = spans();

  // The uneven section as the template: both sections are followed within the G0 tolerance of 0.01.
  document.update(3, params(0));
  auto stats = statsOf(document, "3");
  CHECK(stats.valid);
  CHECK(stats.faces == 1);
  CHECK(stats.edges == 4);
  CHECK_THAT(stats.area, WithinRel(normal, 1e-3));
  const auto byUneven = spans();
  CHECK(byUneven.uDegree == 3);
  CHECK(byUneven.vDegree == 1);
  CHECK(byUneven.vKnots.size() == 2);
  for (const auto& points : {uneven, smooth}) {
    for (const auto& p : points) {
      CHECK(gapAt(document, "3", p) < 0.01);
    }
  }
  checkSound(document);

  // The smooth section as the template: fewer spans, the uneven section smoothed out of tolerance.
  document.update(3, params(1));
  stats = statsOf(document, "3");
  CHECK(stats.valid);
  CHECK(stats.faces == 1);
  const auto bySmooth = spans();
  CAPTURE(untemplated.uKnots.size(), byUneven.uKnots.size(), bySmooth.uKnots.size());
  CHECK(bySmooth.uKnots.size() < byUneven.uKnots.size());
  CHECK(bySmooth.uKnots.size() <= 5);
  CHECK(byUneven.uKnots.size() <= untemplated.uKnots.size());
  for (const auto& p : smooth) {
    CHECK(gapAt(document, "3", p) < 0.01);
  }
  CHECK(gapAt(document, "3", uneven[1]) > 0.1);
  checkSound(document);

  CHECK(contains(refusal([&] { document.update(3, params(0, "normal")); }), "Simple construction only"));
  CHECK(contains(refusal([&] { document.update(3, params(2)); }), "past the 2 curve sections"));

  // A solid between circles of radius 5 and 10, ten apart, the larger as the template: the caps still sew, and the
  // body is the frustum within the tolerance, pi h (r1^2 + r1 r2 + r2^2) / 3.
  Document cone;
  cone.add("circle", {{"center", at(0.0, 0.0, 0.0)}, {"radius", 5.0}});
  cone.add("circle", {{"center", at(0.0, 0.0, 10.0)}, {"radius", 10.0}});
  cone.add("throughCurves", {{"sections", {curveRef(1), curveRef(2)}}, {"construction", "simple"}, {"sectionTemplate", 1}});
  stats = statsOf(cone, "3");
  CHECK(stats.valid);
  CHECK(stats.faces == 3);
  CHECK_THAT(stats.volume, WithinRel(pi * 10.0 * 175.0 / 3.0, 1e-3));
  checkSound(cone);
}

TEST_CASE("a ruled surface can run from a curve to a point") {
  // A circle of radius 5 to a point 10 above its centre: a cone, pi r^2 h / 3,
  // its side pi r times the slant, met at half height at radius 2.5.
  Document document;
  document.add("circle", {{"center", at(0.0, 0.0, 0.0)}, {"radius", 5.0}});
  document.add("ruled", {{"sections", {curveRef(1)}}, {"endPoint", at(0.0, 0.0, 10.0)}});
  auto stats = statsOf(document, "2");
  CHECK(kindOf(document, "2") == "solid");
  CHECK(stats.valid);
  CHECK(stats.faces == 2);
  CHECK_THAT(stats.volume, WithinRel(250.0 * pi / 3.0, 1e-6));
  checkHistory(document);
  document.update(2, {{"sections", {curveRef(1)}}, {"startPoint", at(0.0, 0.0, -10.0)}});
  CHECK_THAT(statsOf(document, "2").volume, WithinRel(250.0 * pi / 3.0, 1e-6));
  document.update(2, {{"sections", {curveRef(1)}}, {"endPoint", at(0.0, 0.0, 10.0)}, {"bodyType", "sheet"}});
  stats = statsOf(document, "2");
  CHECK(stats.faces == 1);
  CHECK_THAT(stats.area, WithinRel(5.0 * pi * std::sqrt(125.0), 1e-6));
  const auto hits = bodyOf(document, "2").rayHits({0.0, 0.0, 5.0}, {1.0, 0.0, 0.0}, 0.0);
  REQUIRE(hits.size() == 1);
  CHECK_THAT(hits.front(), WithinAbs(2.5, 1e-6));
  // Every alignment gives the same cone to a point.
  document.update(2, {{"sections", {curveRef(1)}}, {"endPoint", at(0.0, 0.0, 10.0)}, {"bodyType", "sheet"}, {"alignment", "developable"}});
  CHECK(statsOf(document, "2").valid);
  CHECK_THAT(statsOf(document, "2").area, WithinRel(5.0 * pi * std::sqrt(125.0), 1e-4));
  checkSound(document);
  CHECK(contains(refusal([&] { document.update(2, {{"sections", {curveRef(1), curveRef(1)}}, {"endPoint", at(0.0, 0.0, 10.0)}}); }), "exactly two sections"));
  CHECK(contains(refusal([&] { document.update(2, {{"sections", {curveRef(1)}}}); }), "exactly two sections"));
}

TEST_CASE("a ruled surface matches its sections by arc length, along a vector or by a spine") {
  // As for a surface through two curves, which is ruled between them: see the alignment tests below.
  Document document;
  document.add("line", {{"points", {at(0.0, 0.0, 0.0), at(10.0, 0.0, 0.0)}}});
  document.add("line", {{"points", {at(-5.0, 0.0, 10.0), at(15.0, 0.0, 10.0)}}});
  document.add("line", {{"points", {at(2.0, -5.0, 5.0), at(8.0, -5.0, 5.0)}}});
  const Json sections = {curveRef(1), curveRef(2)};
  document.add("ruled", {{"sections", sections}});
  CHECK_THAT(statsOf(document, "4").area, WithinRel(150.0, 1e-6));
  document.update(4, {{"sections", sections}, {"alignment", "distance"}, {"alignVector", at(1.0, 0.0, 0.0)}});
  auto stats = statsOf(document, "4");
  CHECK(stats.valid);
  CHECK(stats.faces == 1);
  CHECK(stats.edges == 4);
  CHECK_THAT(stats.area, WithinRel(100.0, 1e-6));
  checkHistory(document, false);
  document.update(4, {{"sections", sections}, {"alignment", "spine"}, {"spine", curveRef(3)}});
  CHECK(statsOf(document, "4").valid);
  CHECK_THAT(statsOf(document, "4").area, WithinRel(60.0, 1e-6));
  CHECK(contains(refusal([&] { document.update(4, {{"sections", sections}, {"alignment", "distance"}}); }), "specify the vector"));

  Document closed;
  closed.add("rectangle", {{"point", at(-10.0, -5.0, 0.0)}, {"point2", at(10.0, 5.0, 0.0)}});
  const Json square = loopAt(closed, -7.5, -7.5, 7.5, 7.5, 10.0);
  const std::uint32_t ruled = closed.add("ruled", {{"sections", {curveRef(1), square}}, {"alignment", "arcLength"}});
  const std::string body = std::to_string(ruled);
  CHECK(kindOf(closed, body) == "solid");
  CHECK(statsOf(closed, body).valid);
  CHECK(statsOf(closed, body).faces == 8);
  CHECK_THAT(statsOf(closed, body).volume, WithinRel(2125.0, 1e-6));
  checkSound(closed);
}

namespace {

double largestGaussian(const kernel::Solid& sheet) {
  double largest = 0.0;
  for (const double k : sheet.faceCurvature(1, 0.05).gaussian) {
    largest = std::max(largest, std::abs(k));
  }
  return largest;
}

}  // namespace

TEST_CASE("a ruled surface by angle or developable joins points of the same tangent, and flattens") {
  // A quarter of a circle of radius 10 from 0 to 90 degrees under an arc of
  // radius 5, ten higher, from 30 to 120. Matched end to end each ruling turns
  // by 30 degrees; at equal angles, which is where their tangents are parallel,
  // they span from 30 to 90 degrees of the cone frustum between the circles:
  // pi (10 + 5) times the slant sqrt 125, over 6. Its ruling at 60 degrees lies
  // in that half-plane, at radius 7.5 half way up.
  Document arcs;
  const double c = std::sqrt(0.5);
  const auto onArc = [](double radius, double degrees, double z) { return at(radius * std::cos(degrees * pi / 180.0), radius * std::sin(degrees * pi / 180.0), z); };
  arcs.add("arc", {{"type", "threePoints"}, {"points", {at(10.0, 0.0, 0.0), at(10.0 * c, 10.0 * c, 0.0), at(0.0, 10.0, 0.0)}}});
  arcs.add("arc", {{"type", "threePoints"}, {"points", {onArc(5.0, 30.0, 10.0), onArc(5.0, 75.0, 10.0), onArc(5.0, 120.0, 10.0)}}});
  const Json sections = {curveRef(1), curveRef(2)};
  const std::array<double, 3> sixty{std::cos(pi / 3.0), std::sin(pi / 3.0), 0.0};
  const auto hitAt = [&](double z) {
    const auto hits = bodyOf(arcs, "3").rayHits({0.0, 0.0, z}, sixty, 0.0);
    REQUIRE(hits.size() == 1);
    return hits.front();
  };
  arcs.add("ruled", {{"sections", sections}});
  CHECK(std::abs(hitAt(5.0) - 7.5) > 0.1);
  CHECK(largestGaussian(bodyOf(arcs, "3")) > 1e-4);
  const double frustum = 15.0 * pi * std::sqrt(125.0) / 6.0;
  arcs.update(3, {{"sections", sections}, {"alignment", "developable"}, {"toleranceG0", 1e-4}});
  auto stats = statsOf(arcs, "3");
  CHECK(kindOf(arcs, "3") == "sheet");
  CHECK(stats.valid);
  CHECK(stats.faces == 1);
  CHECK(stats.edges == 4);
  CHECK_THAT(stats.area, WithinRel(frustum, 1e-4));
  CHECK_THAT(hitAt(5.0), WithinAbs(7.5, 1e-3));
  CHECK_THAT(hitAt(2.5), WithinAbs(8.75, 1e-3));
  CHECK(largestGaussian(bodyOf(arcs, "3")) < 1e-5);
  checkHistory(arcs, false);
  arcs.update(3, {{"sections", sections}, {"alignment", "angle"}, {"alignVector", at(0.0, 0.0, 1.0)}, {"toleranceG0", 1e-4}});
  CHECK(statsOf(arcs, "3").valid);
  CHECK_THAT(statsOf(arcs, "3").area, WithinRel(frustum, 1e-4));
  CHECK_THAT(hitAt(5.0), WithinAbs(7.5, 1e-3));
  checkSound(arcs);

  // A circle of radius 5 under one of radius 3 ten higher and 4 aside: the
  // tangents are parallel at equal angles, an oblique frustum of the volume of
  // the upright one, its slice half way a circle of radius 4 about (2, 0, 5).
  Document cone;
  cone.add("circle", {{"center", at(0.0, 0.0, 0.0)}, {"radius", 5.0}});
  cone.add("circle", {{"center", at(4.0, 0.0, 10.0)}, {"radius", 3.0}});
  cone.add("ruled", {{"sections", {curveRef(1), curveRef(2)}}, {"alignment", "developable"}, {"toleranceG0", 1e-4}});
  stats = statsOf(cone, "3");
  CHECK(kindOf(cone, "3") == "solid");
  CHECK(stats.valid);
  CHECK(stats.faces == 3);
  CHECK_THAT(stats.volume, WithinRel(490.0 * pi / 3.0, 1e-4));
  const auto across = bodyOf(cone, "3").rayHits({2.0, 0.0, 5.0}, {0.0, 1.0, 0.0}, 0.0);
  REQUIRE(across.size() == 1);
  CHECK_THAT(across.front(), WithinAbs(4.0, 1e-3));
  checkSound(cone);
  cone.add("rectangle", {{"point", at(-10.0, -10.0, 20.0)}, {"point2", at(10.0, 10.0, 20.0)}});
  CHECK(contains(refusal([&] { cone.add("ruled", {{"sections", {curveRef(2), curveRef(4)}}, {"alignment", "developable"}}); }), "without corners"));
  CHECK(contains(refusal([&] { cone.add("throughCurves", {{"sections", {curveRef(1), curveRef(2)}}, {"alignment", "developable"}}); }), "not developable"));
}
