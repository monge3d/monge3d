// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "wireframe_support.hpp"

#include <numbers>

using namespace support;

namespace {


Json frame(const std::array<double, 3>& origin, const std::array<double, 3>& x, const std::array<double, 3>& y, const std::array<double, 3>& normal) {
  return {{"type", "frame"}, {"frame", {{"origin", origin}, {"x", x}, {"y", y}, {"normal", normal}}}};
}

// A sketch of one line, points 1 and 2, line 10.
Json segment(Json plane, double x0, double y0, double x1, double y1) {
  Json sketch = emptySketch(std::move(plane));
  sketch["entities"].push_back(point(1, x0, y0));
  sketch["entities"].push_back(point(2, x1, y1));
  sketch["entities"].push_back(line(10, 1, 2));
  return sketch;
}

Json sketchRef(std::uint32_t id) { return {{"type", "sketch"}, {"sketch", id}}; }

// Features 1 and 2: a floor 50 x 20 x 5 and a leg 5 x 20 x 50 standing at x = 0, body "1".
constexpr double bracketVolume = 50.0 * 20.0 * 5.0 + 5.0 * 20.0 * 45.0;
Document bracket() {
  Document document;
  document.add("block", {{"dx", 50.0}, {"dy", 20.0}, {"dz", 5.0}});
  document.add("block", {{"dx", 5.0}, {"dy", 20.0}, {"dz", 50.0}, {"boolean", "unite"}, {"target", "1"}});
  return document;
}

// Features 1 to 3: a floor 60 x 30 x 5 between two walls 5 thick and 40 high, body "1".
constexpr double channelVolume = 60.0 * 30.0 * 5.0 + 2.0 * 5.0 * 30.0 * 35.0;
Document channel() {
  Document document;
  document.add("block", {{"dx", 60.0}, {"dy", 30.0}, {"dz", 5.0}});
  document.add("block", {{"dx", 5.0}, {"dy", 30.0}, {"dz", 40.0}, {"boolean", "unite"}, {"target", "1"}});
  document.add("block", {{"origin", at(55.0, 0.0, 0.0)}, {"dx", 5.0}, {"dy", 30.0}, {"dz", 40.0}, {"boolean", "unite"}, {"target", "1"}});
  return document;
}

// Features 1 to 5: a floor 60 x 30 x 5 inside four walls 5 thick and 40 high, room x 5 to 55, y 5 to 25, body "1".
Document tray() {
  Document document;
  document.add("block", {{"dx", 60.0}, {"dy", 30.0}, {"dz", 5.0}});
  document.add("block", {{"dx", 5.0}, {"dy", 30.0}, {"dz", 40.0}, {"boolean", "unite"}, {"target", "1"}});
  document.add("block", {{"origin", at(55.0, 0.0, 0.0)}, {"dx", 5.0}, {"dy", 30.0}, {"dz", 40.0}, {"boolean", "unite"}, {"target", "1"}});
  document.add("block", {{"dx", 60.0}, {"dy", 5.0}, {"dz", 40.0}, {"boolean", "unite"}, {"target", "1"}});
  document.add("block", {{"origin", at(0.0, 25.0, 0.0)}, {"dx", 60.0}, {"dy", 5.0}, {"dz", 40.0}, {"boolean", "unite"}, {"target", "1"}});
  return document;
}

// Lines between given points of a sketch, points numbered from 1, lines from 10.
Json lines(Json plane, const std::vector<std::array<double, 2>>& places, const std::vector<std::array<std::uint32_t, 2>>& between) {
  Json sketch = points(std::move(plane), places);
  for (std::size_t k = 0; k < between.size(); ++k) {
    sketch["entities"].push_back(line(static_cast<std::uint32_t>(k + 10), between[k][0], between[k][1]));
  }
  return sketch;
}

// An arc from point 1 to point 2 counterclockwise about point 3, arc 10.
Json arc(Json plane, std::array<double, 2> from, std::array<double, 2> to, std::array<double, 2> centre) {
  Json sketch = points(std::move(plane), {from, to, centre});
  sketch["entities"].push_back({{"id", 10}, {"type", "arc"}, {"p1", 1}, {"p2", 2}, {"center", 3}});
  return sketch;
}

const Json channelTop = frame({0.0, 0.0, 40.0}, {1.0, 0.0, 0.0}, {0.0, 1.0, 0.0}, {0.0, 0.0, 1.0});
// The plane y = 10 across the bracket, its coordinates x and z.
const Json bracketMiddle = frame({0.0, 10.0, 0.0}, {1.0, 0.0, 0.0}, {0.0, 0.0, 1.0}, {0.0, -1.0, 0.0});

void checkHistory(Document& document) {
  const Json bodies = document.state()["bodies"];
  document.undo();
  CHECK(document.state()["bodies"] != bodies);
  document.redo();
  CHECK(document.state()["bodies"] == bodies);
  checkSound(document);
}

}  // namespace

TEST_CASE("a gusset in an L bracket fills the corner up to its sloped edge, its walls parallel to the section plane") {
  Document document = bracket();
  REQUIRE_THAT(volume(document), WithinRel(bracketVolume, 1e-12));
  REQUIRE(document.solid()->stats().faces == 8);
  document.add("sketch", segment(bracketMiddle, 5.0, 30.0, 30.0, 5.0));
  const auto rib = document.add("rib", {{"section", sketchRef(3)}, {"walls", "parallel"}, {"thickness", 4.0}});
  // A right triangle of legs 25, 4 thick, on y = 8 to 12.
  CHECK_THAT(volume(document), WithinRel(bracketVolume + 25.0 * 25.0 / 2.0 * 4.0, 1e-9));
  const auto stats = document.solid()->stats();
  CHECK(stats.valid);
  CHECK(stats.faces == 11);
  CHECK(stats.edges == 27);
  CHECK_THAT(stats.area, WithinRel(2.0 * (50.0 * 5.0 + 5.0 * 45.0) + 20.0 * (50.0 + 5.0 + 45.0 + 45.0 + 50.0 + 5.0)
                                       + 2.0 * 312.5 + 4.0 * std::sqrt(2.0) * 25.0 - 2.0 * 25.0 * 4.0,
                                   1e-9));
  CHECK(hasFace(document, "rib:4:side1"));
  CHECK(hasFace(document, "rib:4:cap:sketch:3:10"));
  CHECK(document.solid()->encloses({10.0, 10.0, 10.0}));
  CHECK(!document.solid()->encloses({10.0, 13.0, 10.0}));
  CHECK(infoOf(document, rib)["boolean"] == "unite");
  checkHistory(document);

  // Asymmetric: the 4 lie on the side of the plane its normal points to, y 6 to 10, or the other with the side flipped.
  const auto sameShape = [&] {
    const auto moved = document.solid()->stats();
    CHECK(moved.valid);
    CHECK(moved.faces == 11);
    CHECK(moved.edges == 27);
    CHECK_THAT(moved.area, WithinRel(stats.area, 1e-9));
  };
  document.update(rib, {{"section", sketchRef(3)}, {"walls", "parallel"}, {"thickness", 4.0}, {"dimension", "asymmetric"}});
  CHECK_THAT(volume(document), WithinRel(bracketVolume + 1250.0, 1e-9));
  CHECK(document.solid()->encloses({10.0, 7.0, 10.0}));
  CHECK(!document.solid()->encloses({10.0, 11.0, 10.0}));
  sameShape();
  document.update(rib, {{"section", sketchRef(3)}, {"walls", "parallel"}, {"thickness", 4.0}, {"dimension", "asymmetric"}, {"flipSide", true}});
  CHECK_THAT(volume(document), WithinRel(bracketVolume + 1250.0, 1e-9));
  CHECK(document.solid()->encloses({10.0, 11.0, 10.0}));
  CHECK(!document.solid()->encloses({10.0, 7.0, 10.0}));
  sameShape();

  // A thickness given by a formula, and the bracket growing under the rib.
  document.update(rib, {{"section", sketchRef(3)}, {"walls", "parallel"}, {"thickness", "2 * 3"}});
  CHECK_THAT(volume(document), WithinRel(bracketVolume + 312.5 * 6.0, 1e-9));
  document.update(2, {{"dx", 5.0}, {"dy", 20.0}, {"dz", 60.0}, {"boolean", "unite"}, {"target", "1"}});
  CHECK_THAT(volume(document), WithinRel(bracketVolume + 5.0 * 20.0 * 10.0 + 312.5 * 6.0, 1e-9));

  // Turned away from the corner, the wall would fill the open half of the plane.
  CHECK(contains(refusal([&] { document.update(rib, {{"section", sketchRef(3)}, {"walls", "parallel"}, {"thickness", 4.0}, {"reverse", true}}); }),
                 "the rib is not closed in by the body"));
  // Kept as a body of its own.
  document.update(rib, {{"section", sketchRef(3)}, {"walls", "parallel"}, {"thickness", 4.0}, {"combine", false}});
  REQUIRE(document.bodies().size() == 2);
  CHECK_THAT(document.bodies()[1].solid.volume(), WithinRel(1250.0, 1e-9));
  CHECK(document.bodies()[1].solid.stats().faces == 5);
  CHECK(document.bodies()[1].solid.stats().edges == 9);
  checkSound(document);
}

TEST_CASE("a rib across a channel runs down from its sketch to the floor and out to both walls, its walls perpendicular to the section plane") {
  Document document = channel();
  REQUIRE_THAT(volume(document), WithinRel(channelVolume, 1e-12));
  REQUIRE(document.solid()->stats().faces == 10);
  // The line stops short of both walls: its ends run on to them.
  document.add("sketch", segment(channelTop, 10.0, 15.0, 50.0, 15.0));
  const auto rib = document.add("rib", {{"section", sketchRef(4)}, {"thickness", 4.0}});
  CHECK_THAT(volume(document), WithinRel(channelVolume + 50.0 * 4.0 * 35.0, 1e-9));
  auto stats = document.solid()->stats();
  CHECK(stats.valid);
  // The top of the rib joins the tops of both walls; the floor and the inner faces of the walls are cut in two.
  CHECK(stats.faces == 14);
  CHECK(stats.edges == 36);
  const double channelArea = 2.0 * (60.0 * 5.0 + 2.0 * 5.0 * 35.0) + 30.0 * (60.0 + 2.0 * 40.0 + 2.0 * 5.0 + 2.0 * 35.0 + 50.0);
  CHECK_THAT(stats.area, WithinRel(channelArea + 2.0 * 50.0 * 35.0 + 50.0 * 4.0 - 50.0 * 4.0 - 2.0 * 35.0 * 4.0, 1e-9));
  CHECK(document.solid()->encloses({30.0, 14.0, 20.0}));
  CHECK(document.solid()->encloses({30.0, 16.0, 20.0}));
  CHECK(hasFace(document, "rib:5:side1:sketch:4:10"));
  checkHistory(document);

  // Asymmetric: on the right of the line as it runs along x, seen from above, y 11 to 15.
  const auto sameShape = [&] {
    const auto moved = document.solid()->stats();
    CHECK(moved.valid);
    CHECK(moved.faces == 14);
    CHECK(moved.edges == 36);
    CHECK_THAT(moved.area, WithinRel(stats.area, 1e-9));
  };
  document.update(rib, {{"section", sketchRef(4)}, {"thickness", 4.0}, {"dimension", "asymmetric"}});
  CHECK_THAT(volume(document), WithinRel(channelVolume + 7000.0, 1e-9));
  CHECK(document.solid()->encloses({30.0, 12.0, 20.0}));
  CHECK(!document.solid()->encloses({30.0, 16.0, 20.0}));
  sameShape();
  document.update(rib, {{"section", sketchRef(4)}, {"thickness", 4.0}, {"dimension", "asymmetric"}, {"flipSide", true}});
  CHECK_THAT(volume(document), WithinRel(channelVolume + 7000.0, 1e-9));
  CHECK(document.solid()->encloses({30.0, 16.0, 20.0}));
  CHECK(!document.solid()->encloses({30.0, 12.0, 20.0}));
  sameShape();

  // A diagonal line meets the walls slantwise.
  document.update(4, segment(channelTop, 20.0, 10.0, 40.0, 20.0));
  document.update(rib, {{"section", sketchRef(4)}, {"thickness", 2.0}});
  const double run = 50.0 * std::sqrt(1.0 + 0.25);
  CHECK_THAT(volume(document), WithinRel(channelVolume + run * 2.0 * 35.0, 1e-9));
  stats = document.solid()->stats();
  CHECK(stats.valid);
  CHECK(stats.faces == 14);
  CHECK(stats.edges == 36);
  // Its top and the floor under it are the same parallelogram; each wall loses a slanted width of 2 / cos.
  CHECK_THAT(stats.area, WithinRel(channelArea + 2.0 * run * 35.0 - 2.0 * 35.0 * 2.0 * std::sqrt(1.25), 1e-9));

  // Grown upward, nothing closes the wall in.
  CHECK(contains(refusal([&] { document.update(rib, {{"section", sketchRef(4)}, {"thickness", 2.0}, {"reverse", true}}); }),
                 "the rib is not closed in by the body"));
  checkSound(document);
}

TEST_CASE("a closed section gives a ring of wall standing on the floor of a channel") {
  Document document = channel();
  const double channelArea = document.solid()->stats().area;
  document.add("sketch", circle(channelTop, 30.0, 15.0, 10.0));
  const auto rib = document.add("rib", {{"section", sketchRef(4)}, {"thickness", 4.0}});
  CHECK_THAT(volume(document), WithinRel(channelVolume + pi * (144.0 - 64.0) * 35.0, 1e-9));
  auto stats = document.solid()->stats();
  CHECK(stats.valid);
  // The two cylinders of the ring and its top, which stays apart from the tops of the walls; the floor inside the ring is a face of its own.
  CHECK(stats.faces == 14);
  CHECK(stats.edges == 30);
  // The top of the ring covers as much as it takes off the floor.
  CHECK_THAT(stats.area, WithinRel(channelArea + 2.0 * pi * (12.0 + 8.0) * 35.0, 1e-9));
  checkSound(document);

  // Asymmetric, outside the circle, whichever way it runs; inside with the side flipped.
  document.update(rib, {{"section", sketchRef(4)}, {"thickness", 4.0}, {"dimension", "asymmetric"}});
  CHECK_THAT(volume(document), WithinRel(channelVolume + pi * (196.0 - 100.0) * 35.0, 1e-9));
  stats = document.solid()->stats();
  CHECK(stats.valid);
  CHECK(stats.faces == 14);
  CHECK(stats.edges == 30);
  CHECK_THAT(stats.area, WithinRel(channelArea + 2.0 * pi * (14.0 + 10.0) * 35.0, 1e-9));
  document.update(rib, {{"section", sketchRef(4)}, {"thickness", 4.0}, {"dimension", "asymmetric"}, {"flipSide", true}});
  CHECK_THAT(volume(document), WithinRel(channelVolume + pi * (100.0 - 36.0) * 35.0, 1e-9));
  stats = document.solid()->stats();
  CHECK(stats.valid);
  CHECK(stats.faces == 14);
  CHECK(stats.edges == 30);
  CHECK_THAT(stats.area, WithinRel(channelArea + 2.0 * pi * (10.0 + 6.0) * 35.0, 1e-9));
}

TEST_CASE("an asymmetric rib from a closed section lies outside it whether the loop runs counterclockwise or clockwise") {
  for (const bool clockwise : {false, true}) {
    CAPTURE(clockwise);
    Document document = channel();
    Json sketch = clockwise ? lines(channelTop, {{20.0, 10.0}, {20.0, 20.0}, {40.0, 20.0}, {40.0, 10.0}}, {{1, 2}, {2, 3}, {3, 4}, {4, 1}})
                            : rectangle(channelTop, 20.0, 10.0, 40.0, 20.0);
    document.add("sketch", sketch);
    document.add("rib", {{"section", sketchRef(4)}, {"thickness", 2.0}, {"dimension", "asymmetric"}});
    CHECK(document.solid()->encloses({19.0, 15.0, 20.0}));
    CHECK(!document.solid()->encloses({21.0, 15.0, 20.0}));
    const auto stats = document.solid()->stats();
    CHECK(stats.valid);
    CHECK(stats.faces == 20);
    CHECK(stats.edges == 48);
    // Offset with square corners: 24 x 14 less the 20 x 10 inside.
    CHECK_THAT(volume(document), WithinRel(channelVolume + (24.0 * 14.0 - 20.0 * 10.0) * 35.0, 1e-9));
  }
}

TEST_CASE("a network of ribs: a T and a cross with shared points, a T whose foot only lies on the bar, two parallel ribs, each branch a wall") {
  const Json trayTop = frame({0.0, 0.0, 40.0}, {1.0, 0.0, 0.0}, {0.0, 1.0, 0.0}, {0.0, 0.0, 1.0});
  Document document = tray();
  const double trayVolume = 60.0 * 30.0 * 5.0 + 2.0 * 5.0 * 30.0 * 35.0 + 2.0 * 50.0 * 5.0 * 35.0;
  REQUIRE_THAT(volume(document), WithinRel(trayVolume, 1e-12));
  const double trayArea = document.solid()->stats().area;
  // A bar along x at y = 15, 4 thick, runs out to both end walls: 50 x 4 x 35, adds its two sides less the walls it covers, its top
  // covering as much floor. A stem 4 wide along y from the bar to a side wall adds 8 x 4 x 35, its sides less the bar and the wall.
  const double bar = 50.0 * 4.0 * 35.0;
  const double barArea = 2.0 * 50.0 * 35.0 - 2.0 * 4.0 * 35.0;
  const double stem = 8.0 * 4.0 * 35.0;
  const double stemArea = 2.0 * 8.0 * 35.0 - 2.0 * 4.0 * 35.0;
  const auto measured = [&](double added, double addedArea, int faces, int edges) {
    CHECK_THAT(volume(document), WithinRel(trayVolume + added, 1e-9));
    const auto stats = document.solid()->stats();
    CHECK(stats.valid);
    CHECK(stats.faces == faces);
    CHECK(stats.edges == edges);
    CHECK_THAT(stats.area, WithinRel(trayArea + addedArea, 1e-9));
    checkSound(document);
  };

  // A T: the bar drawn in two halves meeting the stem at (30, 15).
  document.add("sketch", lines(trayTop, {{10.0, 15.0}, {30.0, 15.0}, {50.0, 15.0}, {30.0, 20.0}}, {{1, 2}, {2, 3}, {2, 4}}));
  const auto rib = document.add("rib", {{"section", sketchRef(6)}, {"thickness", 4.0}});
  // The tray has 11 faces; the bar side the stem meets is cut in two, the floor in three, three inner walls in two.
  measured(bar + stem, barArea + stemArea, 21, 48);
  CHECK(!document.solid()->encloses({30.0, 10.0, 20.0}));

  // A cross: a fourth branch down to the other side wall.
  document.update(6, lines(trayTop, {{10.0, 15.0}, {30.0, 15.0}, {50.0, 15.0}, {30.0, 20.0}, {30.0, 10.0}}, {{1, 2}, {2, 3}, {2, 4}, {2, 5}}));
  document.update(rib, {{"section", sketchRef(6)}, {"thickness", 4.0}});
  measured(bar + 2.0 * stem, barArea + 2.0 * stemArea, 26, 60);
  CHECK(document.solid()->encloses({30.0, 10.0, 20.0}));

  // A T whose stem starts on the bar without a shared point: the stem is not run on through the bar to the far wall.
  document.update(6, lines(trayTop, {{10.0, 15.0}, {50.0, 15.0}, {30.0, 15.0}, {30.0, 20.0}}, {{1, 2}, {3, 4}}));
  document.update(rib, {{"section", sketchRef(6)}, {"thickness", 4.0}});
  measured(bar + stem, barArea + stemArea, 21, 48);
  CHECK(!document.solid()->encloses({30.0, 10.0, 20.0}));

  // Two parallel ribs, apart.
  document.update(6, lines(trayTop, {{10.0, 10.0}, {50.0, 10.0}, {10.0, 20.0}, {50.0, 20.0}}, {{1, 2}, {3, 4}}));
  document.update(rib, {{"section", sketchRef(6)}, {"thickness", 4.0}});
  measured(2.0 * bar, 2.0 * barArea, 21, 48);
  CHECK(hasFace(document, "rib:7:1:side1:sketch:6:10"));
  CHECK(hasFace(document, "rib:7:2:side1:sketch:6:11"));

  // One of the two lines beside the tray: refused, naming it, rather than dropped.
  document.update(6, lines(trayTop, {{10.0, 15.0}, {50.0, 15.0}, {10.0, 100.0}, {50.0, 100.0}}, {{1, 2}, {3, 4}}));
  CHECK(contains(refusal([&] { document.update(rib, {{"section", sketchRef(6)}, {"thickness", 4.0}}); }), "piece 2 of the section does not meet the body"));
}

TEST_CASE("a gusset from an arc fills the corner up to the arc; an arc of half a turn is refused in words") {
  Document document = bracket();
  const double bracketArea = document.solid()->stats().area;
  // The arc from (5, 30) to (30, 5) about (40, 40) bows toward the corner.
  document.add("sketch", arc(bracketMiddle, {5.0, 30.0}, {30.0, 5.0}, {40.0, 40.0}));
  const auto rib = document.add("rib", {{"section", sketchRef(3)}, {"walls", "parallel"}, {"thickness", 4.0}});
  const double radius = std::sqrt(1325.0);
  const double angle = 2.0 * std::asin(25.0 * std::numbers::sqrt2 / 2.0 / radius);
  const double fill = 312.5 - radius * radius / 2.0 * (angle - std::sin(angle));
  CHECK_THAT(volume(document), WithinRel(bracketVolume + fill * 4.0, 1e-9));
  const auto stats = document.solid()->stats();
  CHECK(stats.valid);
  CHECK(stats.faces == 11);
  CHECK(stats.edges == 27);
  CHECK_THAT(stats.area, WithinRel(bracketArea + 2.0 * fill + radius * angle * 4.0 - 2.0 * 25.0 * 4.0, 1e-9));

  // Half a circle bowing away from the corner: its ends turn toward the body.
  document.update(3, arc(bracketMiddle, {30.0, 5.0}, {5.0, 30.0}, {17.5, 17.5}));
  CHECK(contains(refusal([&] { document.update(rib, {{"section", sketchRef(3)}, {"walls", "parallel"}, {"thickness", 4.0}}); }),
                 "turns too far for walls parallel to its plane"));
}

TEST_CASE("a rib says when its section does not meet the body or its walls cannot be built") {
  Document document = channel();
  // Far beside the channel.
  document.add("sketch", segment(channelTop, 10.0, 100.0, 50.0, 100.0));
  CHECK(contains(refusal([&] { document.add("rib", {{"section", sketchRef(4)}, {"thickness", 4.0}}); }), "the section does not meet the body"));
  document.update(4, segment(channelTop, 10.0, 15.0, 50.0, 15.0));
  CHECK(contains(refusal([&] { document.add("rib", {{"section", sketchRef(4)}, {"thickness", 0.0}}); }), "the thickness of a rib must be positive"));
  CHECK(contains(refusal([&] { document.add("rib", {{"section", sketchRef(4)}, {"thickness", 4.0}, {"walls", "slanted"}}); }),
                 "perpendicular or parallel"));
  Document closed = channel();
  closed.add("sketch", circle(channelTop, 30.0, 15.0, 10.0));
  CHECK(contains(refusal([&] { closed.add("rib", {{"section", sketchRef(4)}, {"thickness", 4.0}, {"walls", "parallel"}}); }), "from an open section"));
  // Over the top of the bracket, nothing holds a perpendicular wall in.
  Document open = bracket();
  open.add("sketch", segment(frame({0.0, 0.0, 5.0}, {1.0, 0.0, 0.0}, {0.0, 1.0, 0.0}, {0.0, 0.0, 1.0}), 10.0, 10.0, 20.0, 10.0));
  CHECK(contains(refusal([&] { open.add("rib", {{"section", sketchRef(3)}, {"thickness", 4.0}}); }), "the rib is not closed in by the body"));
}

TEST_CASE("a rib starts at its cap: the section plane moved by an offset, or a plane selected parallel to it") {
  Document document = channel();
  const double channelArea = document.solid()->stats().area;
  document.add("sketch", segment(channelTop, 10.0, 15.0, 50.0, 15.0));
  const Json section = sketchRef(4);
  // Lowered 10 below the tops of the walls, the rib has a top of its own and leaves the inner faces of the walls whole.
  const auto rib = document.add("rib", {{"section", section}, {"thickness", 4.0}, {"capOffset", 10.0}});
  const auto lowered = [&](double height) {
    CHECK_THAT(volume(document), WithinRel(channelVolume + 50.0 * 4.0 * height, 1e-9));
    const auto stats = document.solid()->stats();
    CHECK(stats.valid);
    CHECK(stats.faces == 14);
    CHECK(stats.edges == 36);
    CHECK_THAT(stats.area, WithinRel(channelArea + 2.0 * 50.0 * height - 2.0 * height * 4.0, 1e-9));
    CHECK(document.solid()->encloses({30.0, 15.0, 4.0 + height}));
    CHECK(!document.solid()->encloses({30.0, 15.0, 6.0 + height}));
  };
  lowered(25.0);
  CHECK(hasFace(document, "rib:5:cap"));
  checkHistory(document);

  // A plane selected at z = 25, then moved 5 further down.
  const Json at25 = frame({0.0, 0.0, 25.0}, {1.0, 0.0, 0.0}, {0.0, 1.0, 0.0}, {0.0, 0.0, 1.0});
  document.update(rib, {{"section", section}, {"thickness", 4.0}, {"capPlane", at25}});
  lowered(20.0);
  document.update(rib, {{"section", section}, {"thickness", 4.0}, {"capPlane", at25}, {"capOffset", "2 + 3"}});
  lowered(15.0);
  checkSound(document);

  // Raised above the walls, nothing closes the rib in at the top.
  CHECK(contains(refusal([&] { document.update(rib, {{"section", section}, {"thickness", 4.0}, {"capOffset", -5.0}}); }),
                 "the rib is not closed in by the body"));
  const Json slanted = frame({0.0, 0.0, 25.0}, {1.0, 0.0, 0.0}, {0.0, 0.8, -0.6}, {0.0, 0.6, 0.8});
  CHECK(contains(refusal([&] { document.update(rib, {{"section", section}, {"thickness", 4.0}, {"capPlane", slanted}}); }),
                 "the cap of a rib must be parallel to the section plane"));
}

TEST_CASE("a drafted rib keeps its thickness at the cap and widens toward the target") {
  const double angle = 2.0 * pi / 180.0;
  const double k = std::tan(angle);
  Document document = channel();
  const double channelArea = document.solid()->stats().area;
  document.add("sketch", segment(channelTop, 10.0, 15.0, 50.0, 15.0));
  const auto rib = document.add("rib", {{"section", sketchRef(4)}, {"thickness", 4.0}, {"draftAngle", 2.0}});
  // A trapezoid 4 wide at the tops of the walls and 4 + 70 tan 2 on the floor, 35 high.
  CHECK_THAT(volume(document), WithinRel(channelVolume + 50.0 * 35.0 * (4.0 + 35.0 * k), 1e-9));
  auto stats = document.solid()->stats();
  CHECK(stats.valid);
  CHECK(stats.faces == 14);
  CHECK(stats.edges == 36);
  CHECK_THAT(stats.area, WithinRel(channelArea + 2.0 * 50.0 * 35.0 / std::cos(angle) + 50.0 * 4.0 - 50.0 * (4.0 + 70.0 * k)
                                       - 2.0 * 35.0 * (4.0 + 35.0 * k),
                                   1e-9));
  CHECK(document.solid()->encloses({30.0, 17.5, 6.0}));
  CHECK(!document.solid()->encloses({30.0, 17.5, 39.0}));
  CHECK(hasFace(document, "rib:5:side1:sketch:4:10"));
  checkHistory(document);

  // With the cap lowered 10, the draft starts there.
  document.update(rib, {{"section", sketchRef(4)}, {"thickness", 4.0}, {"capOffset", 10.0}, {"draftAngle", 2.0}});
  CHECK_THAT(volume(document), WithinRel(channelVolume + 50.0 * 25.0 * (4.0 + 25.0 * k), 1e-9));
  stats = document.solid()->stats();
  CHECK(stats.valid);
  CHECK(stats.faces == 14);
  CHECK(stats.edges == 36);

  // A ring: its outer cone widens, its inner cone narrows; the top keeps radii 12 and 8.
  document.update(4, circle(channelTop, 30.0, 15.0, 10.0));
  document.update(rib, {{"section", sketchRef(4)}, {"thickness", 4.0}, {"draftAngle", 2.0}});
  CHECK_THAT(volume(document), WithinRel(channelVolume + pi * (2800.0 + 24500.0 * k), 1e-7));
  stats = document.solid()->stats();
  CHECK(stats.valid);
  CHECK(stats.faces == 14);
  CHECK(stats.edges == 30);
  CHECK_THAT(stats.area, WithinRel(channelArea + 1400.0 * pi * (1.0 / std::cos(angle) - k), 1e-7));
  checkSound(document);

  CHECK(contains(refusal([&] { document.update(rib, {{"section", sketchRef(4)}, {"thickness", 4.0}, {"draftAngle", 50.0}}); }),
                 "the draft angle of a rib lies from 0 up to 45 degrees"));
}

TEST_CASE("a cap and a draft are refused on walls parallel to the section plane") {
  Document document = bracket();
  document.add("sketch", segment(bracketMiddle, 5.0, 30.0, 30.0, 5.0));
  for (const Json& extra : {Json{{"capOffset", 1.0}}, Json{{"draftAngle", 2.0}}}) {
    Json params = {{"section", sketchRef(3)}, {"walls", "parallel"}, {"thickness", 4.0}};
    params.update(extra);
    CHECK(contains(refusal([&] { document.add("rib", params); }), "a cap and a draft are options of a rib with walls perpendicular to the section plane"));
  }
}
