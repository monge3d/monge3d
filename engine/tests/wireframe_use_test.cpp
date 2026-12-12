// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "wireframe_support.hpp"

using namespace support;

namespace {

// A rectangle 30 by 20 on the XY plane with a corner at the origin: curve 1.
Document plate() {
  Document document;
  document.add("rectangle", {{"point", at(0.0, 0.0, 0.0)}, {"point2", at(30.0, 20.0, 0.0)}});
  return document;
}

bool hasName(const std::vector<std::string>& names, const std::string& name) {
  return std::find(names.begin(), names.end(), name) != names.end();
}

}  // namespace

TEST_CASE("curves in space are extruded as a section, alone or with the curves of a sketch in their plane") {
  Document document = plate();
  document.add("extrude", {{"section", {curveRef(1)}}, {"end", 10.0}});
  CHECK_THAT(volume(document), WithinRel(6000.0, 1e-12));
  CHECK(document.solid()->stats().faces == 6);
  CHECK(hasFace(document, "extrude:2:side:curve:1:side:1"));
  CHECK(hasFace(document, "extrude:2:side:curve:1:side:4"));
  CHECK(hasFace(document, "extrude:2:start"));
  checkPoint(faceCentre(document, "extrude:2:end"), {15.0, 10.0, 10.0});
  checkPoint(faceCentre(document, "extrude:2:side:curve:1:side:1"), {15.0, 0.0, 5.0});
  CHECK(dependsOn(document, 2) == std::vector<std::uint32_t>{1});

  // A circle in space inside the rectangle is a hole of the same section.
  document.add("circle", {{"center", at(10.0, 10.0, 0.0)}, {"radius", 4.0}});
  // Not while the circle comes after the extrusion in the history.
  CHECK(contains(refusal([&] { document.update(2, {{"section", {curveRef(1), curveRef(3)}}, {"end", 10.0}}); }), "missing or suppressed"));
  document.reorder(3, 2, false);
  document.update(2, {{"section", {curveRef(1), curveRef(3)}}, {"end", 10.0}});
  CHECK_THAT(volume(document), WithinRel(6000.0 - 160.0 * pi, 1e-9));
  CHECK(hasFace(document, "extrude:2:side:curve:3:circle"));

  // The rectangle is redrawn: the solid follows, with the same names.
  document.update(1, {{"point", at(0.0, 0.0, 0.0)}, {"point2", at(40.0, 20.0, 0.0)}});
  CHECK_THAT(volume(document), WithinRel(8000.0 - 160.0 * pi, 1e-9));
  CHECK(hasFace(document, "extrude:2:side:curve:1:side:2"));
  checkSound(document);

  // Curves of a sketch and curves in space in the same plane close one loop together.
  Document mixed;
  Json sketch = emptySketch(datum("XY"));
  sketch["entities"] = {point(1, 0.0, 0.0), point(2, 30.0, 0.0), point(3, 30.0, 20.0), line(11, 1, 2), line(12, 2, 3)};
  mixed.add("sketch", sketch);
  mixed.add("line", {{"points", {at(30.0, 20.0, 0.0), at(0.0, 0.0, 0.0)}}});
  mixed.add("extrude", {{"sketch", 1}, {"section", {curveRef(2)}}, {"end", 5.0}});
  CHECK_THAT(volume(mixed), WithinRel(1500.0, 1e-12));
  CHECK(hasFace(mixed, "extrude:3:side:11"));
  CHECK(hasFace(mixed, "extrude:3:side:curve:2:line"));
  checkSound(mixed);
  // Lifted out of the plane of the sketch, the line can no longer be swept with it.
  mixed.update(2, {{"points", {at(30.0, 20.0, 0.0), at(0.0, 0.0, 3.0)}}});
  CHECK(contains(errorOf(mixed, 3), "only be swept together when they lie in one plane"));

  // A circle in a plane parallel to the sketch's, beside the rectangle of the sketch, is swept from its own plane.
  Document levels;
  const Json square = rectangle(datum("XY"), 0.0, 0.0, 30.0, 20.0);
  levels.add("sketch", square);
  levels.add("circle", {{"center", at(50.0, 10.0, 3.0)}, {"radius", 4.0}});
  levels.add("extrude", {{"sketch", 1}, {"section", {curveRef(2)}}, {"end", 5.0}});
  REQUIRE(levels.bodies().size() == 2);
  CHECK_THAT(volume(levels, "3:1"), WithinRel(3000.0, 1e-9));
  CHECK_THAT(volume(levels, "3:2"), WithinRel(80.0 * pi, 1e-9));
  CHECK_THAT(bodyOf(levels, "3:1").stats().area, WithinRel(1700.0, 1e-9));
  CHECK_THAT(bodyOf(levels, "3:2").stats().area, WithinRel(72.0 * pi, 1e-9));
  CHECK(bodyOf(levels, "3:2").stats().faces == 3);
  CHECK(bodyOf(levels, "3:2").stats().edges == 3);
  checkPoint(faceCentre(bodyOf(levels, "3:2"), "extrude:3:2:end"), {50.0, 10.0, 8.0});
  checkSound(levels);
  // Over the rectangle, its sweep runs into the other one: hole or boss is not guessed.
  levels.update(2, {{"center", at(10.0, 10.0, 3.0)}, {"radius", 4.0}});
  CHECK(contains(errorOf(levels, 3), "overlap once swept"));

  // Both through a plate, as holes.
  Document holed;
  holed.add("block", {{"origin", at(-10.0, -10.0, -1.0)}, {"dx", 100.0}, {"dy", 40.0}, {"dz", 2.0}});
  holed.add("sketch", square);
  holed.add("circle", {{"center", at(50.0, 10.0, 1.0)}, {"radius", 4.0}});
  holed.add("extrude", {{"sketch", 2}, {"section", {curveRef(3)}}, {"end", {{"type", "symmetricValue"}, {"value", 5.0}}}, {"boolean", "subtract"}});
  CHECK_THAT(volume(holed), WithinRel(8000.0 - 1200.0 - 32.0 * pi, 1e-9));
  CHECK_THAT(holed.solid()->stats().area, WithinRel(2.0 * (4000.0 - 600.0 - 16.0 * pi) + 560.0 + 200.0 + 16.0 * pi, 1e-9));
  CHECK(holed.solid()->stats().faces == 11);
  CHECK(holed.solid()->stats().edges == 27);
  checkSound(holed);

  CHECK(contains(refusal([&] { document.add("extrude", {{"end", 10.0}}); }), "no section of curves"));
  Document open;
  open.add("line", {{"points", {at(0.0, 0.0, 0.0), at(10.0, 0.0, 0.0)}}});
  open.add("line", {{"points", {at(10.0, 0.0, 0.0), at(10.0, 10.0, 0.0)}}});
  CHECK(contains(refusal([&] { open.add("extrude", {{"section", {curveRef(1), curveRef(2)}}, {"end", 10.0}, {"boolean", "unite"}}); }), "the section is open"));
  CHECK(contains(refusal([&] { open.add("extrude", {{"section", {curveRef(1)}}, {"end", 10.0}}); }), "all on one straight line, which spans no plane: specify the direction"));
  open.add("line", {{"points", {at(10.0, 10.0, 0.0), at(0.0, 0.0, 7.0)}}});
  open.add("line", {{"points", {at(0.0, 0.0, 7.0), at(0.0, 0.0, 0.0)}}});
  CHECK(contains(refusal([&] { open.add("extrude", {{"section", {curveRef(1), curveRef(2), curveRef(3), curveRef(4)}}, {"end", 10.0}}); }),
                 "do not lie in one plane"));
  CHECK(contains(refusal([&] {
                   document.add("extrude", {{"section", {curveRef(1)}}, {"end", 10.0}, {"offset", {{"type", "singleSided"}, {"end", 1.0}}}, {"boolean", "none"}});
                 }),
                 "only available to a section taken from a sketch alone"));
}

TEST_CASE("separate loops of curves in space give a body each, named by the curve of each loop") {
  Document document = plate();
  document.add("circle", {{"center", at(100.0, 0.0, 0.0)}, {"radius", 5.0}});
  document.add("extrude", {{"section", {curveRef(1), curveRef(2)}}, {"end", 10.0}});
  REQUIRE(document.bodies().size() == 2);
  CHECK_THAT(volume(document, "3"), WithinRel(6000.0, 1e-12));
  CHECK_THAT(volume(document, "3:loop:2"), WithinRel(250.0 * pi, 1e-9));
  CHECK(hasFace(bodyOf(document, "3:loop:2"), "extrude:3:end:loop:2"));
  checkSound(document);
}

TEST_CASE("a section of curves in space is revolved about a line in space, and a line gives a direction to an extrusion and a pattern") {
  Document document = plate();
  document.add("line", {{"points", {at(0.0, -10.0, 0.0), at(50.0, -10.0, 0.0)}}});
  document.add("revolve", {{"section", curveRef(1)}, {"axis", curveRef(2)}, {"end", 90.0}});
  // Pappus: the area times the path of its centroid, a quarter of a turn at 20 from the axis.
  CHECK_THAT(volume(document), WithinRel(600.0 * 20.0 * pi / 2.0, 1e-9));
  CHECK(hasFace(document, "revolve:3:side:curve:1:side:3"));
  CHECK(dependsOn(document, 3) == std::vector<std::uint32_t>{1, 2});

  document.add("line", {{"points", {at(0.0, 0.0, 0.0), at(0.0, 30.0, 40.0)}}});
  document.add("circle", {{"center", at(200.0, 0.0, 0.0)}, {"radius", 2.0}});
  document.add("extrude", {{"section", curveRef(5)}, {"end", 50.0}, {"direction", curveRef(4)}});
  // Along a slanted line the section is sheared: the height is what counts.
  CHECK_THAT(volume(document, "6"), WithinRel(4.0 * pi * 40.0, 1e-9));
  checkPoint(faceCentre(bodyOf(document, "6"), "extrude:6:end"), {200.0, 30.0, 40.0});

  document.add("line", {{"points", {at(0.0, 0.0, 0.0), at(10.0, 0.0, 0.0)}}});
  document.add("pattern", {{"features", {6}}, {"layout", "linear"},
                           {"direction1", {{"direction", curveEdge(7, "line")}, {"count", 3}, {"pitch", 12.0}}}});
  CHECK(document.bodies().size() == 4);
  CHECK_THAT(bodyOf(document, "8:2,0").massProperties().centroid[0], WithinAbs(224.0, 1e-7));
  CHECK(dependsOn(document, 8) == std::vector<std::uint32_t>{6, 7});

  // The axis line moves away: the revolved body grows with the radius of its path.
  document.update(2, {{"points", {at(0.0, -20.0, 0.0), at(50.0, -20.0, 0.0)}}});
  CHECK_THAT(volume(document, "3"), WithinRel(600.0 * 30.0 * pi / 2.0, 1e-9));
  // The direction line is turned: the pattern runs along it.
  document.update(7, {{"points", {at(0.0, 0.0, 0.0), at(0.0, 0.0, 10.0)}}});
  CHECK_THAT(bodyOf(document, "8:2,0").massProperties().centroid[0], WithinAbs(200.0, 1e-7));
  checkSound(document);

  document.update(2, {{"points", {at(0.0, 10.0, 0.0), at(50.0, 10.0, 0.0)}}});
  CHECK(contains(errorOf(document, 3), "crosses the axis"));
  document.setSuppressed(4, true);
  CHECK(contains(errorOf(document, 6), "missing or suppressed"));
}

TEST_CASE("a section is swept along a guide, mitred at its corners and smooth along tangent curves") {
  Document document;
  document.add("rectangle", {{"point", at(-1.0, -1.0, 0.0)}, {"point2", at(1.0, 1.0, 0.0)}});
  document.add("line", {{"points", {at(0.0, 0.0, 0.0), at(0.0, 0.0, 10.0)}}});
  document.add("line", {{"points", {at(0.0, 0.0, 10.0), at(10.0, 0.0, 10.0)}}});
  document.add("sweepAlongGuide", {{"section", curveRef(1)}, {"guide", {curveRef(2), curveRef(3)}}});
  // Two legs of 10 along the middle of a square of 2, mitred: 4 * 20.
  CHECK_THAT(volume(document), WithinRel(80.0, 1e-9));
  CHECK(document.solid()->stats().faces == 10);
  CHECK(hasFace(document, "sweep:4:side:curve:1:side:1:along:curve:2:line"));
  CHECK(hasFace(document, "sweep:4:side:curve:1:side:1:along:curve:3:line"));
  CHECK(hasFace(document, "sweep:4:start"));
  checkPoint(faceCentre(document, "sweep:4:start"), {0.0, 0.0, 0.0});
  checkPoint(faceCentre(document, "sweep:4:end"), {10.0, 0.0, 10.0});
  CHECK(dependsOn(document, 4) == std::vector<std::uint32_t>{1, 2, 3});

  // A longer second leg: the sweep follows its guide.
  document.update(3, {{"points", {at(0.0, 0.0, 10.0), at(30.0, 0.0, 10.0)}}});
  CHECK_THAT(volume(document), WithinRel(160.0, 1e-9));
  checkSound(document);

  // A line then an arc that leaves it tangentially, with a section that has a hole.
  Document smooth;
  smooth.add("sketch", circle(datum("XY"), 0.0, 0.0, 2.0));
  smooth.add("circle", {{"radius", 1.0}});
  smooth.add("line", {{"points", {at(0.0, 0.0, 0.0), at(0.0, 0.0, 10.0)}}});
  smooth.add("arc", {{"type", "centre"}, {"center", at(5.0, 0.0, 10.0)}, {"startPoint", at(0.0, 0.0, 10.0)}, {"endPoint", at(5.0, 0.0, 15.0)},
                     {"plane", {{"type", "datum"}, {"name", "XZ"}, {"reverse", true}}}});
  checkPoint(triple(infoOf(smooth, 4)["end"]), {5.0, 0.0, 15.0});
  smooth.add("sweepAlongGuide", {{"sketch", 1}, {"section", {curveRef(2)}}, {"guide", {curveRef(3), curveRef(4)}}});
  CHECK_THAT(volume(smooth), WithinRel(3.0 * pi * (10.0 + 2.5 * pi), 1e-6));
  CHECK(hasFace(smooth, "sweep:5:side:10:along:curve:3:line"));
  CHECK(hasFace(smooth, "sweep:5:side:curve:2:circle:along:curve:4:arc"));
  checkSound(smooth);
  // Subtracted from a block around it, the sweep leaves a bent channel.
  smooth.add("block", {{"origin", at(-5.0, -5.0, 0.0)}, {"dx", 20.0}, {"dy", 10.0}, {"dz", 20.0}});
  smooth.reorder(6, 5, false);
  smooth.update(5, {{"sketch", 1}, {"curves", {10}}, {"guide", {curveRef(3), curveRef(4)}}, {"boolean", "subtract"}});
  CHECK(smooth.bodies().size() == 1);
  CHECK(smooth.solid()->stats().valid);
  CHECK(volume(smooth) < 4000.0 - 4.0 * pi * 15.0);

  CHECK(contains(refusal([&] { document.add("sweepAlongGuide", {{"section", curveRef(1)}, {"guide", {curveRef(2), curveRef(3)}}, {"boolean", "none"}, {"sketch", 99}}); }),
                 "missing or suppressed"));
  document.add("line", {{"points", {at(0.0, 0.0, 0.0), at(10.0, 0.0, 0.0)}}});
  CHECK(contains(refusal([&] { document.add("sweepAlongGuide", {{"section", curveRef(1)}, {"guide", curveRef(5)}}); }), "in the plane of the section"));
  document.add("line", {{"points", {at(50.0, 0.0, 0.0), at(50.0, 0.0, 10.0)}}});
  CHECK(contains(refusal([&] { document.add("sweepAlongGuide", {{"section", curveRef(1)}, {"guide", {curveRef(2), curveRef(6)}}}); }),
                 "one chain of curves"));
  CHECK(contains(refusal([&] { smooth.add("sweepAlongGuide", {{"sketch", 1}, {"guide", Json::array()}}); }), "at least one curve"));
  document.setSuppressed(3, true);
  CHECK(contains(errorOf(document, 4), "missing or suppressed"));
}

// An extracted curve is rebuilt as a chain of its curves, one line, arc or spline feature each, which a sweep
// can still take as its guide: the sweep chains the segments as the source did, mitred at the joins.
TEST_CASE("a profile sweeps along a guide of reconstructed curves") {
  // Two lines make a straight guide of length 20: a cylinder of radius 1, one side face per line.
  Document straight;
  straight.add("circle", {{"center", at(0.0, 0.0, 0.0)}, {"radius", 1.0}});
  straight.add("line", {{"points", {at(0.0, 0.0, 0.0), at(0.0, 0.0, 10.0)}}});
  straight.add("line", {{"points", {at(0.0, 0.0, 10.0), at(0.0, 0.0, 20.0)}}});
  straight.add("sweepAlongGuide", {{"section", curveRef(1)}, {"guide", {curveRef(2), curveRef(3)}}});
  CHECK_THAT(volume(straight), WithinRel(20.0 * pi, 1e-9));
  CHECK_THAT(straight.solid()->stats().area, WithinRel(42.0 * pi, 1e-9));
  CHECK(straight.solid()->stats().faces == 4);
  CHECK(straight.solid()->stats().edges == 5);
  checkSound(straight);

  // The chain starts from the free end of its first curve, which leaves along the plane of the section: the
  // guide is read from its other end, each curve keeping the way it is travelled there.
  Document otherEnd;
  otherEnd.add("circle", {{"center", at(0.0, 0.0, 0.0)}, {"radius", 1.0}});
  otherEnd.add("arc", {{"type", "centre"}, {"center", at(5.0, 0.0, 10.0)}, {"startPoint", at(0.0, 0.0, 10.0)}, {"endPoint", at(5.0, 0.0, 15.0)},
                       {"plane", {{"type", "datum"}, {"name", "XZ"}, {"reverse", true}}}});
  otherEnd.add("line", {{"points", {at(0.0, 0.0, 10.0), at(0.0, 0.0, 0.0)}}});
  otherEnd.add("sweepAlongGuide", {{"section", curveRef(1)}, {"guide", {curveRef(2), curveRef(3)}}});
  CHECK_THAT(volume(otherEnd), WithinRel(pi * (10.0 + 2.5 * pi), 1e-6));
  CHECK_THAT(otherEnd.solid()->stats().area, WithinRel(2.0 * pi * (10.0 + 2.5 * pi) + 2.0 * pi, 1e-6));
  CHECK(otherEnd.solid()->stats().faces == 4);
  CHECK(otherEnd.solid()->stats().edges == 5);
  checkPoint(faceCentre(otherEnd, "sweep:4:start"), {0.0, 0.0, 0.0});
  checkSound(otherEnd);

  // The same circle along a bent chain of three legs: the guide chains the segments as the source did.
  Document bent;
  bent.add("circle", {{"center", at(0.0, 0.0, 0.0)}, {"radius", 1.0}});
  bent.add("line", {{"points", {at(0.0, 0.0, 0.0), at(0.0, 0.0, 10.0)}}});
  bent.add("line", {{"points", {at(0.0, 0.0, 10.0), at(10.0, 0.0, 10.0)}}});
  bent.add("line", {{"points", {at(10.0, 0.0, 10.0), at(10.0, 0.0, 20.0)}}});
  bent.add("sweepAlongGuide", {{"section", curveRef(1)}, {"guide", {curveRef(2), curveRef(3), curveRef(4)}}});
  CHECK_THAT(volume(bent), WithinRel(30.0 * pi, 1e-6));
  CHECK(bent.solid()->stats().valid);
  checkSound(bent);
}

// A spline given by its poles is the one Bezier span they define, so a guide of lines and such a span joins
// without a corner where the poles leave along the lines.
TEST_CASE("a ring sweeps along a line, a cubic given by its poles and a line, tangent at the joins") {
  const std::array<std::array<double, 3>, 4> poles = {{{0.0, 0.0, 10.0}, {0.0, 0.0, 16.0}, {0.0, 4.0, 20.0}, {0.0, 10.0, 22.0}}};
  double span = 0.0;
  const int steps = 2000;
  for (int k = 0; k < steps; ++k) {
    const double t = (k + 0.5) / steps;
    double speed = 0.0;
    for (std::size_t c = 0; c < 3; ++c) {
      const double d = 3.0 * ((1 - t) * (1 - t) * (poles[1][c] - poles[0][c]) + 2.0 * t * (1 - t) * (poles[2][c] - poles[1][c]) + t * t * (poles[3][c] - poles[2][c]));
      speed += d * d;
    }
    span += std::sqrt(speed) / steps;
  }
  const double length = 10.0 + span + std::sqrt(40.0);
  Document ring;
  ring.add("circle", {{"center", at(0.0, 0.0, 0.0)}, {"radius", 2.0}});
  ring.add("circle", {{"center", at(0.0, 0.0, 0.0)}, {"radius", 1.0}});
  ring.add("line", {{"points", {at(0.0, 0.0, 0.0), at(0.0, 0.0, 10.0)}}});
  Json given = Json::array();
  for (const auto& pole : poles) {
    given.push_back(at(pole[0], pole[1], pole[2]));
  }
  ring.add("spline", {{"points", given}, {"poles", true}, {"degree", 3}});
  ring.add("line", {{"points", {at(0.0, 10.0, 22.0), at(0.0, 16.0, 24.0)}}});
  ring.add("sweepAlongGuide", {{"section", {curveRef(1), curveRef(2)}}, {"guide", {curveRef(3), curveRef(4), curveRef(5)}}});
  CHECK_THAT(volume(ring), WithinRel(3.0 * pi * length, 1e-4));
  CHECK_THAT(ring.solid()->stats().area, WithinRel(6.0 * pi * length + 6.0 * pi, 1e-4));
  CHECK(ring.solid()->stats().faces == 8);
  CHECK(ring.solid()->stats().edges == 14);
  checkPoint(faceCentre(ring, "sweep:6:end"), {0.0, 16.0, 24.0});
  checkSound(ring);

  CHECK(contains(refusal([&] { ring.add("spline", {{"points", {at(0.0, 0.0, 0.0), at(1.0, 0.0, 0.0), at(2.0, 1.0, 0.0)}}, {"poles", true}, {"degree", 3}}); }),
                 "one pole more than its degree"));
}

// Lines in three planes joined by an arc and by cubics given by their poles, one of them turning back
// between two opposite lines, all tangent: the corrected Frenet frame fails on such a guide.
TEST_CASE("a ring and a disc sweep along a guide that turns back through a cubic, tangent at the joins") {
  const auto guide = [](Document& document) {
    const double h = std::sqrt(0.5);
    document.add("line", {{"points", {at(0.0, 0.0, 0.0), at(0.0, 0.0, 100.0)}}});
    document.add("arc", {{"type", "threePoints"}, {"startPoint", at(0.0, 0.0, 100.0)}, {"midPoint", at(9.0 - 9.0 * h, 0.0, 100.0 + 9.0 * h)},
                         {"endPoint", at(9.0, 0.0, 109.0)}});
    document.add("line", {{"points", {at(9.0, 0.0, 109.0), at(40.0, 0.0, 109.0)}}});
    document.add("spline", {{"points", {at(40.0, 0.0, 109.0), at(50.0, 0.0, 109.0), at(60.0, 13.0, 100.0), at(60.0, 13.0, 90.0)}}, {"poles", true}, {"degree", 3}});
    document.add("line", {{"points", {at(60.0, 13.0, 90.0), at(60.0, 13.0, 30.0)}}});
    document.add("spline", {{"points", {at(60.0, 13.0, 30.0), at(60.0, 13.0, 20.0), at(60.0, -13.0, 20.0), at(60.0, -13.0, 30.0)}}, {"poles", true}, {"degree", 3}});
    document.add("line", {{"points", {at(60.0, -13.0, 30.0), at(60.0, -13.0, 90.0)}}});
    document.add("spline", {{"points", {at(60.0, -13.0, 90.0), at(60.0, -13.0, 100.0), at(50.0, 0.0, 120.0), at(40.0, 0.0, 120.0)}}, {"poles", true}, {"degree", 3}});
    document.add("line", {{"points", {at(40.0, 0.0, 120.0), at(10.0, 0.0, 120.0)}}});
  };
  const auto sweep = [&](bool ring) {
    Document document;
    document.add("circle", {{"center", at(0.0, 0.0, 0.0)}, {"radius", 2.5}});
    if (ring) {
      document.add("circle", {{"center", at(0.0, 0.0, 0.0)}, {"radius", 2.0}});
    }
    const std::uint32_t first = ring ? 3 : 2;
    guide(document);
    Json pieces = Json::array();
    double length = 0.0;
    for (std::uint32_t id = first; id < first + 9; ++id) {
      pieces.push_back(curveRef(id));
      length += lengthOf(document, id);
    }
    document.add("sweepAlongGuide", {{"section", ring ? Json{curveRef(1), curveRef(2)} : Json{curveRef(1)}}, {"guide", pieces}});
    return std::pair{std::move(document), length};
  };

  auto [ring, length] = sweep(true);
  // Each cubic is longer than its chord and shorter than its polygon of poles.
  CHECK(length > 281.0 + 4.5 * pi + 94.8);
  CHECK(length < 281.0 + 4.5 * pi + 130.6);
  const double annulus = pi * (2.5 * 2.5 - 2.0 * 2.0);
  CHECK_THAT(volume(ring), WithinRel(annulus * length, 1e-5));
  CHECK_THAT(ring.solid()->stats().area, WithinRel(9.0 * pi * length + 2.0 * annulus, 1e-5));
  CHECK(ring.solid()->stats().faces == 20);
  CHECK(ring.solid()->stats().edges == 38);
  CHECK(hasFace(ring, "sweep:12:side:curve:2:circle:along:curve:7:line"));
  CHECK(hasFace(ring, "sweep:12:side:curve:1:circle:along:curve:11:line"));
  checkPoint(faceCentre(ring, "sweep:12:end"), {10.0, 0.0, 120.0});
  checkSound(ring);

  auto [disc, discLength] = sweep(false);
  CHECK_THAT(volume(disc), WithinRel(6.25 * pi * discLength, 1e-5));
  CHECK_THAT(disc.solid()->stats().area, WithinRel(5.0 * pi * discLength + 12.5 * pi, 1e-5));
  CHECK(disc.solid()->stats().faces == 11);
  CHECK(disc.solid()->stats().edges == 19);
  checkSound(disc);
}

TEST_CASE("a tube runs along a smooth path with an outer and an inner diameter") {
  Document document;
  document.add("line", {{"points", {at(0.0, 0.0, 0.0), at(0.0, 0.0, 10.0)}}});
  document.addExpression({"bore", "2", "length"});
  document.add("tube", {{"path", curveRef(1)}, {"outerDiameter", 4.0}, {"innerDiameter", "bore"}});
  CHECK_THAT(volume(document), WithinRel(pi * (4.0 - 1.0) * 10.0, 1e-9));
  CHECK(hasFace(document, "tube:2:outer:curve:1:line"));
  CHECK(hasFace(document, "tube:2:inner:curve:1:line"));
  checkPoint(faceCentre(document, "tube:2:end"), {0.0, 0.0, 10.0});
  document.updateExpression("bore", "0", "");
  CHECK_THAT(volume(document), WithinRel(40.0 * pi, 1e-9));
  CHECK(!document.solid()->faceByName("tube:2:inner:curve:1:line").has_value());
  CHECK(dependsOn(document, 2) == std::vector<std::uint32_t>{1});

  // A spring: a tube along a helix, as long as the helix.
  document.add("helix", {{"point", at(100.0, 0.0, 0.0)}, {"diameter", 20.0}, {"pitch", 6.0}, {"turns", 2.0}});
  document.add("tube", {{"path", curveRef(3)}, {"outerDiameter", 2.0}});
  CHECK_THAT(volume(document, "4"), WithinRel(pi * lengthOf(document, 3), 1e-3));
  CHECK(bodyOf(document, "4").stats().valid);
  CHECK(hasFace(bodyOf(document, "4"), "tube:4:outer:curve:3:helix"));
  document.update(3, {{"point", at(100.0, 0.0, 0.0)}, {"diameter", 20.0}, {"pitch", 6.0}, {"turns", 3.0}});
  CHECK_THAT(volume(document, "4"), WithinRel(pi * 3.0 * std::hypot(20.0 * pi, 6.0), 1e-3));
  checkSound(document);

  document.add("line", {{"points", {at(0.0, 0.0, 10.0), at(10.0, 0.0, 10.0)}}});
  CHECK(contains(refusal([&] { document.add("tube", {{"path", {curveRef(1), curveRef(5)}}, {"outerDiameter", 4.0}}); }), "must be smooth"));
  CHECK(contains(refusal([&] { document.add("tube", {{"path", curveRef(1)}, {"outerDiameter", 0.0}}); }), "strictly positive"));
  CHECK(contains(refusal([&] { document.add("tube", {{"path", curveRef(1)}, {"outerDiameter", 4.0}, {"innerDiameter", 4.0}}); }),
                 "smaller than its outer diameter"));
  CHECK(contains(refusal([&] { document.add("tube", {{"path", curveRef(3)}, {"outerDiameter", 30.0}}); }), "folds over itself"));
  document.setSuppressed(1, true);
  CHECK(contains(errorOf(document, 2), "missing or suppressed"));
}

TEST_CASE("points, curves and datums are described for display, with ids of their own and the polylines of the curves") {
  Document document = block();
  document.add("point", {{"at", at(1.0, 2.0, 3.0)}});
  document.add("rectangle", {{"point", at(0.0, 0.0, 30.0)}, {"point2", at(10.0, 5.0, 30.0)}});
  document.add("circle", {{"center", at(0.0, 0.0, 40.0)}, {"radius", 5.0}});
  document.add("datumPlane", {{"plane", faceRef("extrude:2:end")}, {"distance", 5.0}});
  document.add("datumPlane", {{"plane", datum("XZ")}, {"distance", 3.0}});
  document.add("datumAxis", {{"type", "curveFaceAxis"}, {"object", edgeRef(frontTopEdge)}});
  document.add("datumCsys", {{"translation", at(1.0, 1.0, 1.0)}});
  document.setWcs({{"origin", at(9.0, 9.0, 9.0)}});

  const model::Wireframe drawn = document.wireframe(0, 0.01);
  const Json& all = drawn.description;
  REQUIRE(all["points"].size() == 1);
  CHECK(all["points"][0]["feature"] == 3);
  checkPoint(triple(all["points"][0]["at"]), {1.0, 2.0, 3.0});
  CHECK(all["points"][0]["ref"] == featureRef(3));

  REQUIRE(all["curves"].size() == 2);
  const Json& rectangle = all["curves"][0];
  CHECK(rectangle["feature"] == 4);
  CHECK(rectangle["type"] == "rectangle");
  CHECK(rectangle["closed"] == true);
  CHECK_THAT(rectangle["length"].get<double>(), WithinRel(30.0, 1e-12));
  REQUIRE(rectangle["edges"].size() == 4);
  CHECK(all["firstEdge"] == 1073741825U);
  CHECK(rectangle["edges"][0]["id"] == 1073741825U);
  CHECK(rectangle["edges"][3]["id"] == 1073741828U);
  CHECK(rectangle["edges"][1]["name"] == "side:2");
  CHECK(rectangle["edges"][1]["kind"] == "line");
  CHECK(rectangle["edges"][1]["ref"] == curveEdge(4, "side:2"));
  CHECK(rectangle["vertices"][1]["id"] == 1073741826U);
  CHECK(rectangle["vertices"][1]["ref"] == curveVertex(4, "vertex(side:1|side:2)"));
  checkPoint(triple(rectangle["vertices"][1]["at"]), {10.0, 0.0, 30.0});
  const Json& circle = all["curves"][1];
  CHECK(circle["edges"][0]["id"] == 1073741829U);
  CHECK(circle["edges"][0]["kind"] == "circle");
  CHECK_THAT(circle["edges"][0]["radius"].get<double>(), WithinRel(5.0, 1e-12));
  checkPoint(triple(circle["edges"][0]["center"]), {0.0, 0.0, 40.0});
  CHECK(circle["vertices"][0]["id"] == 1073741829U);

  // Each edge has its run of the polylines: two points for a line, many on the circle, all on it.
  CHECK(rectangle["edges"][0]["first"] == 0);
  CHECK(rectangle["edges"][0]["count"] == 2);
  CHECK(rectangle["edges"][3]["first"] == 6);
  const auto first = circle["edges"][0]["first"].get<std::size_t>();
  const auto count = circle["edges"][0]["count"].get<std::size_t>();
  CHECK(first == 8);
  CHECK(count > 30);
  CHECK(drawn.positions.size() == (first + count) * 3);
  for (std::size_t k = first; k < first + count; ++k) {
    CHECK_THAT(std::hypot(drawn.positions[k * 3], drawn.positions[k * 3 + 1]), WithinAbs(5.0, 1e-4));
    CHECK_THAT(drawn.positions[k * 3 + 2], WithinAbs(40.0, 1e-5));
  }
  checkPoint({drawn.positions[3], drawn.positions[4], drawn.positions[5]}, {10.0, 0.0, 30.0}, 1e-5);

  // A plane built on a face is drawn around that face; one built on a fixed datum, around the part.
  REQUIRE(all["planes"].size() == 2);
  CHECK(all["planes"][0]["feature"] == 6);
  checkPoint(triple(all["planes"][0]["frame"]["origin"]), {0.0, 0.0, 25.0});
  CHECK(all["planes"][0]["extent"]["min"] == Json::array({-4.0, -2.5}));
  CHECK(all["planes"][0]["extent"]["max"] == Json::array({44.0, 27.5}));
  CHECK(infoOf(document, 6)["extent"]["max"] == Json::array({40.0, 25.0}));
  CHECK(!infoOf(document, 7).contains("extent"));
  CHECK_THAT(all["planes"][1]["extent"]["min"][0].get<double>(), WithinAbs(-9.5, 1e-9));
  CHECK_THAT(all["planes"][1]["extent"]["max"][0].get<double>(), WithinAbs(44.5, 1e-9));
  CHECK_THAT(all["planes"][1]["extent"]["max"][1].get<double>(), WithinAbs(44.0, 1e-9));
  REQUIRE(all["axes"].size() == 1);
  const auto along = all["axes"][0]["extent"].get<std::array<double, 2>>();
  CHECK_THAT(along[1] - along[0], WithinAbs(48.0, 1e-9));
  // DCS (0) first, at the absolute origin, then the datum CSYS of the part.
  REQUIRE(all["systems"].size() == 2);
  CHECK(all["systems"][0]["feature"] == 0);
  checkPoint(triple(all["systems"][0]["origin"]), {0.0, 0.0, 0.0});
  checkPoint(triple(all["systems"][1]["origin"]), {1.0, 1.0, 1.0});
  checkPoint(triple(all["systems"][1]["z"]), {0.0, 0.0, 1.0});
  checkPoint(triple(all["wcs"]["origin"]), {9.0, 9.0, 9.0});

  // Without a deflection, the same description without polylines; before a feature, the part as it was.
  const model::Wireframe plain = document.wireframe();
  CHECK(plain.positions.empty());
  CHECK(!plain.description["curves"][0]["edges"][0].contains("first"));
  const Json before = document.wireframe(5).description;
  CHECK(before["curves"].size() == 1);
  CHECK(before["planes"].empty());

  // An edge and a vertex of a curve picked by id are stored by name.
  document.add("datumAxis", {{"type", "curveFaceAxis"}, {"object", {{"type", "edge"}, {"id", 1073741826U}}}});
  CHECK(document.state()["features"][9]["params"]["object"] == curveEdge(4, "side:2"));
  checkPoint(triple(infoOf(document, 10)["axis"]["direction"]), {0.0, 1.0, 0.0});
  document.add("point", {{"type", "existing"}, {"point", {{"type", "vertex"}, {"id", 1073741827U}}}});
  CHECK(document.state()["features"][10]["params"]["point"] == curveVertex(4, "vertex(side:2|side:3)"));
  checkPoint(pointOf(document, 11), {10.0, 5.0, 30.0});
  CHECK(contains(refusal([&] { document.add("point", {{"type", "existing"}, {"point", {{"type", "vertex"}, {"id", 1073741900U}}}}); }),
                 "unknown vertex of a curve"));

  // A suppressed or failed feature draws nothing.
  document.setSuppressed(4, true);
  CHECK(document.wireframe().description["curves"].size() == 1);
  CHECK(contains(errorOf(document, 10), "missing or suppressed"));
  document.setSuppressed(4, false);
  checkSound(document);
}

TEST_CASE("distances, angles, lengths and radii are measured between points, curves, edges, faces and datums") {
  Document document = block();
  document.add("point", {{"at", at(10.0, 10.0, 50.0)}});
  document.add("line", {{"points", {at(0.0, 0.0, 30.0), at(40.0, 0.0, 30.0)}}});
  document.add("circle", {{"center", at(0.0, 0.0, 60.0)}, {"radius", 5.0}});
  document.add("datumPlane", {{"plane", datum("XY")}, {"distance", 45.0}});
  document.add("datumAxis", {{"type", "pointAndDirection"}, {"point", at(0.0, 50.0, 0.0)}, {"direction", at(1.0, 0.0, 1.0)}});
  document.add("rectangle", {{"point", at(0.0, 0.0, 70.0)}, {"point2", at(3.0, 4.0, 70.0)}});
  const auto distance = [&](const Json& a, const Json& b) { return document.measure("distance", {{"a", a}, {"b", b}}); };
  const auto angle = [&](const Json& a, const Json& b) { return document.measure("angle", {{"a", a}, {"b", b}})["angle"].get<double>(); };
  const Json top = {{"type", "face"}, {"name", "extrude:2:end"}};

  Json result = distance(featureRef(3), curveRef(4));
  CHECK_THAT(result["distance"].get<double>(), WithinRel(std::hypot(10.0, 20.0), 1e-12));
  checkPoint(triple(result["pointA"]), {10.0, 10.0, 50.0});
  checkPoint(triple(result["pointB"]), {10.0, 0.0, 30.0});
  CHECK_THAT(distance(curveRef(4), top)["distance"].get<double>(), WithinRel(10.0, 1e-12));
  CHECK_THAT(distance(featureRef(3), top)["distance"].get<double>(), WithinRel(30.0, 1e-12));
  CHECK_THAT(distance(curveRef(5), featureRef(6))["distance"].get<double>(), WithinRel(15.0, 1e-12));
  CHECK_THAT(distance(featureRef(6), top)["distance"].get<double>(), WithinRel(25.0, 1e-12));
  CHECK_THAT(distance(featureRef(6), featureRef(3))["distance"].get<double>(), WithinRel(5.0, 1e-12));
  CHECK_THAT(distance(featureRef(6), datum("XY"))["distance"].get<double>(), WithinRel(45.0, 1e-12));
  CHECK_THAT(distance(featureRef(6), datum("XZ"))["distance"].get<double>(), WithinAbs(0.0, 1e-12));
  CHECK_THAT(distance(featureRef(7), axisDatum("Z"))["distance"].get<double>(), WithinRel(50.0, 1e-12));
  CHECK_THAT(distance(featureRef(7), curveRef(4))["distance"].get<double>(), WithinRel(50.0, 1e-9));
  result = distance(featureRef(7), featureRef(6));
  CHECK_THAT(result["distance"].get<double>(), WithinAbs(0.0, 1e-12));
  checkPoint(triple(result["pointA"]), {45.0, 50.0, 45.0});
  CHECK_THAT(distance(curveEdge(8, "side:3"), curveVertex(8, "vertex(side:1|side:4)"))["distance"].get<double>(), WithinRel(4.0, 1e-12));
  CHECK_THAT(distance({{"type", "edge"}, {"id", 1073741825U}}, {{"type", "point"}, {"at", at(20.0, 0.0, 33.0)}})["distance"].get<double>(),
             WithinRel(3.0, 1e-12));

  CHECK_THAT(angle(curveRef(4), featureRef(7)), WithinAbs(45.0, 1e-9));
  CHECK_THAT(angle(featureRef(6), top), WithinAbs(0.0, 1e-9));
  CHECK_THAT(angle(featureRef(6), datum("XZ")), WithinAbs(90.0, 1e-9));
  CHECK_THAT(angle(curveEdge(8, "side:2"), edgeRef(frontTopEdge)), WithinAbs(90.0, 1e-9));
  CHECK_THAT(angle(featureRef(7), top), WithinAbs(45.0, 1e-9));
  CHECK_THAT(angle(axisDatum("Y"), curveRef(4)), WithinAbs(90.0, 1e-9));

  CHECK_THAT(document.measure("length", {{"entity", curveRef(8)}})["length"].get<double>(), WithinRel(14.0, 1e-12));
  CHECK_THAT(document.measure("length", {{"entity", curveEdge(8, "side:2")}})["length"].get<double>(), WithinRel(4.0, 1e-12));
  CHECK_THAT(document.measure("length", {{"entity", curveRef(5)}})["length"].get<double>(), WithinRel(10.0 * pi, 1e-12));
  CHECK_THAT(document.measure("radius", {{"entity", curveRef(5)}})["radius"].get<double>(), WithinRel(5.0, 1e-12));
  CHECK_THAT(document.measure("radius", {{"entity", curveEdge(5, "circle")}})["diameter"].get<double>(), WithinRel(10.0, 1e-12));
  // As it was before the circle was made smaller.
  document.update(5, {{"center", at(0.0, 0.0, 60.0)}, {"radius", 2.0}});
  CHECK_THAT(document.measure("radius", {{"entity", curveRef(5)}})["radius"].get<double>(), WithinRel(2.0, 1e-12));
  CHECK_THAT(document.measure("distance", {{"a", featureRef(3)}, {"b", curveRef(4)}, {"before", 6}})["distance"].get<double>(),
             WithinRel(std::hypot(10.0, 20.0), 1e-12));

  CHECK(contains(refusal([&] { document.measure("radius", {{"entity", curveRef(4)}}); }), "circular edge"));
  CHECK(contains(refusal([&] { document.measure("angle", {{"a", curveRef(5)}, {"b", top}}); }), "an angle is measured between"));
  CHECK(contains(refusal([&] { document.measure("length", {{"entity", featureRef(6)}}); }), "has no length"));
  CHECK(contains(refusal([&] { document.measure("distance", {{"a", curveRef(99)}, {"b", top}}); }), "missing or suppressed"));
  CHECK(contains(refusal([&] { document.measure("area", {{"entity", curveRef(5)}}); }), "has no area"));
}

TEST_CASE("every kind of point, curve and datum survives saving, undoing, reordering and rolling back, and says what it depends on") {
  Document document = block();
  const std::vector<std::pair<std::string, Json>> made = {
      {"point", {{"type", "existing"}, {"point", vertexRef(cornerName)}}},
      {"line", {{"points", {featureRef(3), at(40.0, 0.0, 30.0)}}}},
      {"arc", {{"type", "centre"}, {"center", featureRef(3)}, {"startPoint", curveVertex(4, "end(line)")}, {"endPoint", at(50.0, 0.0, 20.0)}}},
      {"circle", {{"center", featureRef(3)}, {"radius", 3.0}}},
      {"rectangle", {{"plane", faceRef("extrude:2:end")}, {"point", featureRef(3)}, {"point2", at(50.0, 10.0, 0.0)}}},
      {"polygon", {{"plane", faceRef("extrude:2:end")}, {"center", featureRef(3)}, {"sides", 5}, {"radius", 4.0}}},
      {"helix", {{"axis", curveRef(4)}, {"diameter", 6.0}, {"pitch", 2.0}, {"turns", 2.0}}},
      {"spline", {{"points", {featureRef(3), at(45.0, 5.0, 25.0), at(50.0, 0.0, 30.0)}}}},
      {"projectCurve", {{"curves", {curveRef(4)}}, {"onto", datum("XZ")}, {"direction", at(1.0, 1.0, 0.0)}}},
      {"intersectionCurve", {{"object", faceRef("extrude:2:end")}, {"object2", faceRef("extrude:2:side:12")}}},
      {"offsetCurve", {{"curve", curveRef(7)}, {"distance", 1.0}}},
      {"extractCurve", {{"face", faceRef("extrude:2:end")}}},
      {"compositeCurve", {{"curves", {curveRef(4), curveRef(5)}}}},
      {"datumPlane", {{"type", "pointAndCurve"}, {"point", at(0.0, 0.0, 0.0)}, {"curve", curveRef(4)}}},
      {"datumAxis", {{"type", "onCurve"}, {"curve", curveRef(5)}}},
      {"datumCsys", {{"type", "planeXAxisPoint"}, {"plane", featureRef(16)}, {"xAxis", curveRef(4)}, {"point", featureRef(3)}}},
      {"sweepAlongGuide", {{"section", curveRef(6)}, {"guide", curveRef(4)}}},
      {"tube", {{"path", curveRef(5)}, {"outerDiameter", 1.0}, {"boolean", "none"}}},
  };
  std::uint32_t expected = 3;
  for (const auto& entry : made) {
    const std::string& type = entry.first;
    const Json& params = entry.second;
    INFO(type);
    std::uint32_t id = 0;
    CHECK(refusal([&] { id = document.add(type, params); }).empty());
    CHECK(id == expected++);
    CHECK(errorOf(document, id).empty());
    CHECK(!dependsOn(document, id).empty());
    // Undone, it is gone; redone, it is back as it was.
    const Json with = document.state()["features"];
    const Json drawn = document.wireframe().description;
    document.undo();
    CHECK(document.state()["features"].size() == with.size() - 1);
    document.redo();
    CHECK(document.state()["features"] == with);
    CHECK(document.wireframe().description == drawn);
  }
  checkSound(document);
  const Json whole = document.wireframe().description;
  CHECK(whole["points"].size() == 1);
  CHECK(whole["curves"].size() == 12);
  CHECK(document.bodies().size() == 3);
  // All but the two that hang from the faces of the block alone.
  CHECK(document.dependents(3).size() == 15);

  // Rolled back to the line, later features are neither built nor drawn; rolled forward, all is back.
  document.makeCurrent(4);
  CHECK(document.wireframe().description["curves"].size() == 1);
  CHECK(document.bodies().size() == 1);
  CHECK(Document::load(document.save()).wireframe().description == document.wireframe().description);
  document.makeCurrent(0);
  CHECK(document.wireframe().description == whole);

  // A feature cannot come before what it uses, whatever kind of reference it holds.
  for (const auto& pair : std::vector<std::pair<std::uint32_t, std::uint32_t>>{{5, 4}, {4, 3}, {11, 4}, {13, 7}, {15, 5}, {17, 5}, {18, 16}, {19, 6}, {20, 5}}) {
    const std::uint32_t moved = pair.first;
    const std::uint32_t used = pair.second;
    INFO(moved);
    CHECK(contains(refusal([&] { document.reorder(moved, used, false); }), "cannot be placed before it"));
  }
  // What uses nothing of the other moves freely, and the part is the same.
  CHECK(refusal([&] { document.reorder(10, 5, false); }).empty());
  CHECK(document.wireframe().description == whole);
  checkSound(document);

  // The corner all of it hangs from moves: everything follows. Suppressed, everything says what it lost.
  document.update(2, {{"sketch", 1}, {"end", 25.0}});
  checkPoint(pointOf(document, 3), {40.0, 0.0, 25.0});
  for (std::uint32_t id = 3; id <= 20; ++id) {
    INFO(id);
    CHECK(errorOf(document, id).empty());
  }
  document.setSuppressed(3, true);
  for (const std::uint32_t id : {4U, 5U, 6U, 7U, 8U, 10U, 16U, 18U, 19U}) {
    INFO(id);
    CHECK(!errorOf(document, id).empty());
  }
  CHECK(errorOf(document, 14).empty());
  document.setSuppressed(3, false);
  CHECK(document.wireframe().description["curves"].size() == 12);
}

namespace {

using Pole = std::array<double, 3>;

Pole bezierDerivative(const std::vector<Pole>& poles, double t) {
  const auto degree = static_cast<double>(poles.size() - 1);
  std::vector<Pole> differences;
  for (std::size_t k = 0; k + 1 < poles.size(); ++k) {
    differences.push_back({degree * (poles[k + 1][0] - poles[k][0]), degree * (poles[k + 1][1] - poles[k][1]), degree * (poles[k + 1][2] - poles[k][2])});
  }
  while (differences.size() > 1) {
    for (std::size_t k = 0; k + 1 < differences.size(); ++k) {
      for (std::size_t c = 0; c < 3; ++c) differences[k][c] = (1.0 - t) * differences[k][c] + t * differences[k + 1][c];
    }
    differences.pop_back();
  }
  return differences.front();
}

// The length of a Bezier curve by Simpson's rule on its speed, independent of the kernel.
double bezierLength(const std::vector<Pole>& poles) {
  const int steps = 2000;
  double sum = 0.0;
  for (int k = 0; k <= steps; ++k) {
    const Pole d = bezierDerivative(poles, static_cast<double>(k) / steps);
    const double speed = std::sqrt(d[0] * d[0] + d[1] * d[1] + d[2] * d[2]);
    sum += speed * (k == 0 || k == steps ? 1.0 : (k % 2 == 1 ? 4.0 : 2.0));
  }
  return sum / (3.0 * steps);
}

void checkDirection(const Pole& got, const Pole& expected) {
  for (std::size_t c = 0; c < 3; ++c) CHECK_THAT(got[c], WithinAbs(expected[c], 1e-9));
}

}  // namespace

TEST_CASE("a bridge curve joins two curves with the continuity asked at each end, and a sweep follows it") {
  Document document;
  document.add("line", {{"points", {at(0.0, 0.0, 0.0), at(10.0, 0.0, 0.0)}}});
  document.add("line", {{"points", {at(20.0, 10.0, 5.0), at(20.0, 20.0, 5.0)}}});
  document.add("bridgeCurve", {{"curve1", curveRef(1)}, {"curve2", curveRef(2)}});
  const double gap = std::sqrt(100.0 + 100.0 + 25.0);
  const std::vector<Pole> cubic = {{10.0, 0.0, 0.0}, {10.0 + gap / 3.0, 0.0, 0.0}, {20.0, 10.0 - gap / 3.0, 5.0}, {20.0, 10.0, 5.0}};
  CHECK(infoOf(document, 3)["degree"] == 3);
  checkPoint(triple(infoOf(document, 3)["start"]), {10.0, 0.0, 0.0});
  checkPoint(triple(infoOf(document, 3)["end"]), {20.0, 10.0, 5.0});
  CHECK_THAT(lengthOf(document, 3), WithinRel(bezierLength(cubic), 1e-7));
  const auto& bridge = curveOf(document, 3);
  checkDirection(bridge.edgePlaceAtParameter(1, 0.0).tangent, {1.0, 0.0, 0.0});
  checkDirection(bridge.edgePlaceAtParameter(1, 1.0).tangent, {0.0, 1.0, 0.0});
  CHECK(dependsOn(document, 3) == std::vector<std::uint32_t>{1, 2});

  // Twice the tangent magnitude at the start: its first pole goes twice as far.
  document.update(3, {{"curve1", curveRef(1)}, {"curve2", curveRef(2)}, {"magnitude1", 2.0}});
  const auto poles = curveOf(document, 3).edgeSplinePoints(1).poles;
  REQUIRE(poles.size() == 4);
  checkPoint(poles[1], {10.0 + 2.0 * gap / 3.0, 0.0, 0.0});

  // G0 at the end: a quadratic that only reaches the second line.
  document.update(3, {{"curve1", curveRef(1)}, {"curve2", curveRef(2)}, {"continuity2", "G0"}});
  CHECK(infoOf(document, 3)["degree"] == 2);
  CHECK_THAT(lengthOf(document, 3), WithinRel(bezierLength({{10.0, 0.0, 0.0}, {10.0 + gap / 2.0, 0.0, 0.0}, {20.0, 10.0, 5.0}}), 1e-7));

  // From the middle of the first line, from its end nearest a point, or the other way.
  document.update(3, {{"curve1", curveRef(1)}, {"curve2", curveRef(2)}, {"percent1", 50.0}});
  checkPoint(triple(infoOf(document, 3)["start"]), {5.0, 0.0, 0.0});
  checkDirection(curveOf(document, 3).edgePlaceAtParameter(1, 0.0).tangent, {1.0, 0.0, 0.0});
  document.update(3, {{"curve1", curveRef(1)}, {"curve2", curveRef(2)}, {"near1", at(1.0, 1.0, 0.0)}});
  checkPoint(triple(infoOf(document, 3)["start"]), {0.0, 0.0, 0.0});
  checkDirection(curveOf(document, 3).edgePlaceAtParameter(1, 0.0).tangent, {-1.0, 0.0, 0.0});
  document.update(3, {{"curve1", curveRef(1)}, {"curve2", curveRef(2)}, {"reverse2", true}, {"arcLength2", 4.0}});
  checkPoint(triple(infoOf(document, 3)["end"]), {20.0, 14.0, 5.0});
  checkDirection(curveOf(document, 3).edgePlaceAtParameter(1, 1.0).tangent, {0.0, -1.0, 0.0});

  // It follows the curves it joins.
  document.update(3, {{"curve1", curveRef(1)}, {"curve2", curveRef(2)}});
  document.update(2, {{"points", {at(20.0, 10.0, 8.0), at(20.0, 20.0, 8.0)}}});
  checkPoint(triple(infoOf(document, 3)["end"]), {20.0, 10.0, 8.0});

  CHECK(contains(refusal([&] { document.add("bridgeCurve", {{"curve1", curveRef(1)}, {"curve2", curveRef(2)}, {"continuity1", "G3"}}); }), "G0, G1 or G2"));
  CHECK(contains(refusal([&] { document.add("bridgeCurve", {{"point1", at(10.0, 0.0, 0.0)}, {"curve2", curveRef(1)}, {"continuity1", "G2"}}); }), "no curvature"));
  CHECK(contains(refusal([&] { document.add("bridgeCurve", {{"curve1", curveRef(1)}, {"point2", at(10.0, 0.0, 0.0)}}); }), "same point"));
  CHECK(contains(refusal([&] { document.add("bridgeCurve", {{"curve1", curveRef(1)}, {"curve2", curveRef(2)}, {"percent1", 120.0}}); }), "runs off"));

  // From a point along a direction to the first line.
  document.add("bridgeCurve", {{"point1", at(0.0, 10.0, 0.0)}, {"direction1", at(0.0, -1.0, 0.0)}, {"curve2", curveRef(1)}, {"percent2", 50.0}});
  checkPoint(triple(infoOf(document, 4)["start"]), {0.0, 10.0, 0.0});
  checkDirection(curveOf(document, 4).edgePlaceAtParameter(1, 0.0).tangent, {0.0, -1.0, 0.0});
  checkDirection(curveOf(document, 4).edgePlaceAtParameter(1, 1.0).tangent, {1.0, 0.0, 0.0});

  // A round bar swept along the bridge, from a circle normal to it at its start.
  document.add("circle", {{"center", at(10.0, 0.0, 0.0)}, {"radius", 0.5}, {"plane", {{"type", "datum"}, {"name", "YZ"}}}});
  document.add("sweepAlongGuide", {{"section", curveRef(5)}, {"guide", curveRef(3)}});
  CHECK_THAT(volume(document), WithinRel(0.25 * pi * lengthOf(document, 3), 1e-4));
  CHECK(document.solid()->stats().faces == 3);
  checkSound(document);
}

TEST_CASE("a bridge curve scaled by the angle follows its ends, and the bar swept along it with it") {
  Document document;
  document.add("line", {{"points", {at(0.0, 0.0, 0.0), at(10.0, 0.0, 0.0)}}});
  document.add("line", {{"points", {at(20.0, 10.0, 0.0), at(20.0, 20.0, 0.0)}}});
  document.add("bridgeCurve", {{"curve1", curveRef(1)}, {"curve2", curveRef(2)}, {"angleScaled", true}});
  document.add("circle", {{"center", at(10.0, 0.0, 0.0)}, {"radius", 0.5}, {"plane", {{"type", "datum"}, {"name", "YZ"}}}});
  document.add("sweepAlongGuide", {{"section", curveRef(4)}, {"guide", curveRef(3)}});

  const auto check = [&](double rise) {
    const double gap = std::sqrt(200.0 + rise * rise);
    const double reach = 2.0 / (1.0 + 10.0 / gap);
    const auto poles = curveOf(document, 3).edgeSplinePoints(1).poles;
    REQUIRE(poles.size() == 4);
    checkPoint(poles[1], {10.0 + reach * gap / 3.0, 0.0, 0.0});
    checkPoint(poles[2], {20.0, 10.0 - reach * gap / 3.0, rise});
    const double length = lengthOf(document, 3);
    CHECK_THAT(volume(document), WithinRel(0.25 * pi * length, 1e-4));
    CHECK_THAT(document.solid()->stats().area, WithinRel(pi * length + 0.5 * pi, 1e-3));
    CHECK(document.solid()->stats().faces == 3);
    CHECK(document.solid()->stats().edges == 3);
    checkSound(document);
  };
  check(0.0);
  const double flat = lengthOf(document, 3);

  // The line moves out of the plane: the angles change, and so do the poles and the bar.
  document.update(2, {{"points", {at(20.0, 10.0, 8.0), at(20.0, 20.0, 8.0)}}});
  check(8.0);
  CHECK(lengthOf(document, 3) > flat);

  // Without the flag, the magnitude scales by the chord alone.
  document.update(3, {{"curve1", curveRef(1)}, {"curve2", curveRef(2)}});
  checkPoint(curveOf(document, 3).edgeSplinePoints(1).poles[1], {10.0 + std::sqrt(264.0) / 3.0, 0.0, 0.0});
}

TEST_CASE("a bridge curve carries the curvature of the curves it joins when G2 is asked") {
  Document document;
  // A quarter of a circle of radius 10 ending at (10, 10, 0) heading +y, and one of radius 5 starting at (25, 20, 0) heading +x.
  document.add("arc", {{"type", "centreRadius"}, {"center", at(0.0, 10.0, 0.0)}, {"radius", 10.0}, {"startAngle", -90.0}, {"endAngle", 0.0}});
  document.add("arc", {{"type", "centreRadius"}, {"center", at(25.0, 25.0, 0.0)}, {"radius", 5.0}, {"startAngle", 270.0}, {"endAngle", 360.0}});
  document.add("bridgeCurve", {{"curve1", curveRef(1)}, {"curve2", curveRef(2)}, {"continuity1", "G2"}, {"continuity2", "G2"}});
  CHECK(infoOf(document, 3)["degree"] == 5);
  const auto& bridge = curveOf(document, 3);
  const auto start = bridge.edgePlaceAtParameter(1, 0.0);
  const auto end = bridge.edgePlaceAtParameter(1, 1.0);
  const auto first = curveOf(document, 1).edgePlaceAtParameter(1, 1.0);
  const auto second = curveOf(document, 2).edgePlaceAtParameter(1, 0.0);
  checkPoint(start.point, first.point);
  checkPoint(end.point, second.point);
  checkDirection(start.tangent, first.tangent);
  checkDirection(end.tangent, second.tangent);
  CHECK_THAT(start.curvature, WithinRel(0.1, 1e-7));
  CHECK_THAT(end.curvature, WithinRel(0.2, 1e-7));
  checkDirection(start.normal, first.normal);
  checkDirection(end.normal, second.normal);
  const auto poles = bridge.edgeSplinePoints(1).poles;
  REQUIRE(poles.size() == 6);
  CHECK_THAT(lengthOf(document, 3), WithinRel(bezierLength(poles), 1e-7));

  // G1 only: the curvature at its ends is that of a cubic, not that of the arcs.
  document.update(3, {{"curve1", curveRef(1)}, {"curve2", curveRef(2)}});
  CHECK(std::abs(curveOf(document, 3).edgePlaceAtParameter(1, 0.0).curvature - 0.1) > 1e-3);
}

TEST_CASE("a sweep along a guide with two offsets gives a thin wall") {
  Document document;
  document.add("sketch", circle(datum("XY"), 0.0, 0.0, 2.0));
  document.add("line", {{"points", {at(0.0, 0.0, 0.0), at(0.0, 0.0, 10.0)}}});
  document.add("sweepAlongGuide", {{"sketch", 1}, {"guide", curveRef(2)}, {"offset", {{"type", "twoSided"}, {"start", 0.0}, {"end", 1.0}}}});
  CHECK_THAT(volume(document), WithinRel(pi * (9.0 - 4.0) * 10.0, 1e-9));
  CHECK(document.solid()->stats().faces == 4);
  checkSound(document);
}
