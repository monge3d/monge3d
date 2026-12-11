// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "modeling_support.hpp"

using namespace support;

namespace {

// A 20 x 20 square with a circle of the given radius centred on the middle of
// its right side: lines 11 to 14, circle 20.
Json squareAndCircle(double radius) {
  Json sketch = rectangle(datum("XY"), 0.0, 0.0, 20.0, 20.0);
  sketch["entities"].push_back(point(5, 20.0, 10.0));
  sketch["entities"].push_back({{"id", 20}, {"type", "circle"}, {"center", 5}, {"radius", radius}});
  return sketch;
}

Json limit(const char* type) { return {{"type", type}}; }
Json until(Json face) { return {{"type", "untilSelected"}, {"face", std::move(face)}}; }

// The block with a 20 wide step raised by 10 over its left half: features 3 and 4.
Document stepped() {
  Document document = block();
  document.add("sketch", rectangle(faceRef("extrude:2:end"), 0.0, 0.0, 20.0, depth));
  document.add("extrude", {{"sketch", 3}, {"end", 10.0}, {"boolean", "unite"}});
  return document;
}

double frustum(double side, double tall, double angle) {
  const double top = side - 2.0 * tall * std::tan(angle * pi / 180.0);
  return tall / 3.0 * (side * side + top * top + side * top);
}

}  // namespace

TEST_CASE("an extrusion takes the curves it is given, not the whole sketch") {
  Document document;
  Json sketch = rectangle(datum("XY"), 0.0, 0.0, 20.0, 10.0);
  addRectangle(sketch, 21, 30.0, 0.0, 35.0, 10.0);
  document.add("sketch", sketch);
  document.add("extrude", {{"sketch", 1}, {"curves", {11, 12, 13, 14}}, {"end", 5.0}});
  CHECK_THAT(volume(document), WithinRel(20.0 * 10.0 * 5.0, 1e-9));
  CHECK(document.solid()->stats().faces == 6);
  CHECK(hasFace(document, "extrude:2:side:12"));
  CHECK(!hasFace(document, "extrude:2:side:32"));

  // The other loop feeds another feature of the same sketch.
  document.add("extrude", {{"sketch", 1}, {"curves", {31, 32, 33, 34}}, {"end", 8.0}});
  REQUIRE(document.bodies().size() == 2);
  CHECK_THAT(volume(document, "3"), WithinRel(5.0 * 10.0 * 8.0, 1e-9));

  sketch["entities"][1]["x"] = 26.0;
  sketch["entities"][2]["x"] = 26.0;
  document.update(1, sketch);
  CHECK_THAT(volume(document, "2"), WithinRel(26.0 * 10.0 * 5.0, 1e-9));
  CHECK_THAT(volume(document, "3"), WithinRel(5.0 * 10.0 * 8.0, 1e-9));
  checkSound(document);

  CHECK(contains(refusal([&] { document.update(2, {{"sketch", 1}, {"curves", {11, 12, 13}}, {"end", 5.0}, {"boolean", "unite"}}); }), "the section is open"));
  CHECK(contains(refusal([&] { document.update(2, {{"sketch", 1}, {"curves", {11, 12, 13, 99}}, {"end", 5.0}}); }),
                 "curve 99 of the sketch no longer exists"));
  CHECK_THAT(volume(document, "2"), WithinRel(26.0 * 10.0 * 5.0, 1e-9));
}

TEST_CASE("a hexagon held by tangents to a construction circle is extruded at its drawn size") {
  // Width across flats 10 around a hole of radius 2, sides tangent to a circle of radius 5 and equal,
  // two of them horizontal: the drawing already satisfies every constraint.
  const double apothem = 5.0;
  const double hole = 2.0;
  const double tall = 4.0;
  const double corner = apothem / std::cos(pi / 6.0);
  Json sketch = emptySketch(datum("XY"));
  sketch["entities"].push_back(point(1, 0.0, 0.0));
  sketch["entities"].push_back({{"id", 20}, {"type", "circle"}, {"center", 1}, {"radius", apothem}, {"construction", true}});
  sketch["entities"].push_back({{"id", 21}, {"type", "circle"}, {"center", 1}, {"radius", hole}});
  for (std::uint32_t k = 0; k < 6; ++k) {
    sketch["entities"].push_back(point(2 + k, corner * std::cos(k * pi / 3.0), corner * std::sin(k * pi / 3.0)));
  }
  std::uint32_t id = 1;
  for (std::uint32_t k = 0; k < 6; ++k) {
    sketch["entities"].push_back(line(11 + k, 2 + k, 2 + (k + 1) % 6));
    sketch["constraints"].push_back({{"id", id++}, {"type", "tangent"}, {"refs", {11 + k, 20}}});
    if (k > 0) {
      sketch["constraints"].push_back({{"id", id++}, {"type", "equal"}, {"refs", {11, 11 + k}}});
    }
  }
  sketch["constraints"].push_back({{"id", id++}, {"type", "horizontal"}, {"refs", {12}}});
  sketch["constraints"].push_back({{"id", id++}, {"type", "horizontal"}, {"refs", {15}}});
  Document document;
  document.add("sketch", sketch);
  document.add("extrude", {{"sketch", 1}, {"end", tall}});
  const auto stats = document.solid()->stats();
  const double section = 2.0 * std::numbers::sqrt3 * apothem * apothem - pi * hole * hole;
  CHECK_THAT(stats.volume, WithinRel(section * tall, 1e-9));
  CHECK_THAT(stats.area, WithinRel(2.0 * section + (6.0 * corner + 2.0 * pi * hole) * tall, 1e-9));
  CHECK(stats.faces == 9);
  CHECK(stats.edges == 21);
  checkSound(document);
}

TEST_CASE("the regions of a sketch whose curves cross are found and extruded one by one or together") {
  Document document;
  document.add("sketch", squareAndCircle(5.0));
  const double half = pi * 25.0 / 2.0;

  const Json regions = document.regions(1, Json());
  REQUIRE(regions.size() == 3);
  CHECK(regions[0]["curves"] == Json::array({11, 12, 13, 14, 20}));
  CHECK_THAT(regions[0]["area"].get<double>(), WithinRel(400.0 - half, 1e-9));
  CHECK(regions[1]["curves"] == Json::array({12, 20}));
  CHECK(regions[2]["curves"] == Json::array({12, 20}));
  CHECK_THAT(regions[1]["area"].get<double>(), WithinRel(half, 1e-9));
  CHECK(regions[1]["point"][0].get<double>() < 20.0);
  CHECK(regions[2]["point"][0].get<double>() > 20.0);

  // The half disc outside the square: one flat side, one round side, two caps.
  const Json outside = {{"curves", {12, 20}}, {"point", {23.0, 10.0}}};
  document.add("extrude", {{"sketch", 1}, {"regions", {outside}}, {"end", 10.0}});
  CHECK_THAT(volume(document), WithinRel(half * 10.0, 1e-9));
  CHECK(document.solid()->stats().faces == 4);
  CHECK(hasFace(document, "extrude:2:side:12"));
  CHECK(hasFace(document, "extrude:2:side:20"));
  checkSound(document);

  // A region that its curves designate alone needs no point.
  document.update(2, {{"sketch", 1}, {"regions", {{{"curves", {11, 12, 13, 14, 20}}}}}, {"end", 10.0}});
  CHECK_THAT(volume(document), WithinRel((400.0 - half) * 10.0, 1e-9));
  CHECK(document.solid()->stats().faces == 8);

  // Regions that share a side are swept as one: the square and the whole disc.
  document.update(2, {{"sketch", 1},
                      {"regions", {outside, {{"curves", {12, 20}}, {"point", {18.0, 10.0}}}, {{"curves", {11, 12, 13, 14, 20}}}}},
                      {"end", 10.0}});
  CHECK_THAT(volume(document), WithinRel((400.0 + half) * 10.0, 1e-9));
  CHECK(document.solid()->stats().faces == 8);
  checkSound(document);

  document.update(2, {{"sketch", 1}, {"regions", {outside}}, {"end", 10.0}});
  document.update(1, squareAndCircle(6.0));
  CHECK(errorOf(document, 2).empty());
  CHECK_THAT(volume(document), WithinRel(pi * 18.0 * 10.0, 1e-9));

  CHECK(contains(refusal([&] { document.update(2, {{"sketch", 1}, {"regions", {{{"curves", {11, 12}}}}}, {"end", 10.0}}); }),
                 "the region bounded by curves 11, 12 no longer exists"));
  CHECK(contains(refusal([&] { document.update(2, {{"sketch", 1}, {"regions", {{{"curves", {12, 20}}}}}, {"end", 10.0}}); }),
                 "several regions of the sketch are bounded by curves 12, 20"));
  // Without regions the same sketch is refused, and says how to proceed.
  CHECK(contains(refusal([&] { document.update(2, {{"sketch", 1}, {"end", 10.0}}); }), "regions must be chosen"));
}

TEST_CASE("a region whose curves run past its corners or along one another is extruded") {
  const double tall = 5.0;
  Document document;

  // A 10 x 4 rectangle whose left side is drawn twice over its lowest quarter.
  Json doubled = points(datum("XY"), {{0.0, 1.0}, {0.0, 0.0}, {0.0, 4.0}, {10.0, 0.0}, {10.0, 4.0}});
  for (const Json& side : {line(11, 1, 2), line(12, 2, 3), line(13, 2, 4), line(14, 4, 5), line(15, 5, 3)}) {
    doubled["entities"].push_back(side);
  }
  document.add("sketch", doubled);
  Json regions = document.regions(1, Json());
  REQUIRE(regions.size() == 1);
  document.add("extrude", {{"sketch", 1}, {"regions", {{{"curves", regions[0]["curves"]}}}}, {"end", tall}});
  auto stats = document.solid()->stats();
  CHECK_THAT(stats.volume, WithinRel(40.0 * tall, 1e-9));
  CHECK_THAT(stats.area, WithinRel(2.0 * 40.0 + 28.0 * tall, 1e-9));
  CHECK(stats.faces == 6);
  CHECK(stats.edges == 12);
  checkSound(document);

  // The same rectangle with one corner rounded by an arc running on past its tangent point.
  const double past = 292.5 * pi / 180.0;
  Json rounded = points(datum("XY"), {{2.0, 2.0},
                                      {0.0, 2.0},
                                      {2.0 + 2.0 * std::cos(past), 2.0 + 2.0 * std::sin(past)},
                                      {2.0, 0.0},
                                      {10.0, 0.0},
                                      {10.0, 4.0},
                                      {0.0, 4.0}});
  rounded["entities"].push_back({{"id", 11}, {"type", "arc"}, {"center", 1}, {"p1", 2}, {"p2", 3}});
  for (const Json& side : {line(12, 4, 5), line(13, 5, 6), line(14, 6, 7), line(15, 7, 2)}) {
    rounded["entities"].push_back(side);
  }
  Document corner;
  corner.add("sketch", rounded);
  regions = corner.regions(1, Json());
  REQUIRE(regions.size() == 1);
  corner.add("extrude", {{"sketch", 1}, {"regions", {{{"curves", regions[0]["curves"]}}}}, {"end", tall}});
  stats = corner.solid()->stats();
  const double section = 36.0 + pi;
  CHECK_THAT(stats.volume, WithinRel(section * tall, 1e-9));
  CHECK_THAT(stats.area, WithinRel(2.0 * section + (24.0 + pi) * tall, 1e-9));
  CHECK(stats.faces == 7);
  CHECK(stats.edges == 15);
  checkSound(corner);
}

TEST_CASE("two profiles that share a side are two regions") {
  Document document;
  Json sketch = rectangle(datum("XY"), 0.0, 0.0, width, depth);
  sketch["entities"].push_back(point(5, 15.0, 0.0));
  sketch["entities"].push_back(point(6, 15.0, depth));
  sketch["entities"].push_back(line(15, 5, 6));
  document.add("sketch", sketch);
  const Json regions = document.regions(1, Json());
  REQUIRE(regions.size() == 2);
  CHECK(regions[0]["curves"] == Json::array({11, 12, 13, 15}));
  CHECK(regions[1]["curves"] == Json::array({11, 13, 14, 15}));

  document.add("extrude", {{"sketch", 1}, {"regions", {{{"curves", {11, 13, 14, 15}}}}}, {"end", 10.0}});
  CHECK_THAT(volume(document), WithinRel(15.0 * depth * 10.0, 1e-9));
  CHECK(document.solid()->stats().faces == 6);
  CHECK(hasFace(document, "extrude:2:side:15"));
  document.add("extrude", {{"sketch", 1}, {"regions", {{{"curves", {11, 12, 13, 15}}}}}, {"end", 4.0}, {"boolean", "unite"}});
  CHECK_THAT(volume(document), WithinRel(15.0 * depth * 10.0 + 25.0 * depth * 4.0, 1e-9));
  checkSound(document);

  // The dividing line moves: each region follows its curves.
  sketch["entities"][8]["x"] = 10.0;
  sketch["entities"][9]["x"] = 10.0;
  document.update(1, sketch);
  CHECK_THAT(volume(document), WithinRel(10.0 * depth * 10.0 + 30.0 * depth * 4.0, 1e-9));
}

TEST_CASE("a symmetric extrusion runs the same distance on both sides of its sketch") {
  Document document;
  document.add("sketch", rectangle(datum("XY"), 0.0, 0.0, width, depth));
  document.add("extrude", {{"sketch", 1}, {"end", {{"type", "symmetricValue"}, {"value", 6.0}}}});
  CHECK_THAT(volume(document), WithinRel(width * depth * 12.0, 1e-9));
  checkPoint(faceCentre(document, "extrude:2:start"), {20.0, 12.5, -6.0});
  checkPoint(faceCentre(document, "extrude:2:end"), {20.0, 12.5, 6.0});
  CHECK(infoOf(document, 2)["values"]["end.value"] == 6.0);
  checkSound(document);
  CHECK(contains(refusal([&] { document.update(2, {{"sketch", 1}, {"end", {{"type", "symmetricValue"}, {"value", 0.0}}}}); }),
                 "no height"));
}

TEST_CASE("an extrusion goes through all on both sides, each limit looking its own way") {
  Document document;
  document.add("sketch", rectangle(datum("XY"), 0.0, 0.0, width, depth));
  document.add("extrude", {{"sketch", 1}, {"start", -10.0}, {"end", 10.0}});
  document.add("sketch", circle(datum("XY"), 20.0, 12.0, 5.0));
  document.add("extrude", {{"sketch", 3}, {"start", limit("throughAll")}, {"end", limit("throughAll")}, {"boolean", "subtract"}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - pi * 25.0 * height, 1e-9));
  CHECK(document.solid()->stats().faces == 7);

  // Only upwards: half of the hole.
  document.update(4, {{"sketch", 3}, {"end", limit("throughAll")}, {"boolean", "subtract"}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - pi * 25.0 * 10.0, 1e-9));
  // The body grows: the cut stays through.
  document.update(2, {{"sketch", 1}, {"start", -10.0}, {"end", 35.0}});
  CHECK_THAT(volume(document), WithinRel(width * depth * 45.0 - pi * 25.0 * 35.0, 1e-9));
  checkSound(document);

  Document empty;
  empty.add("sketch", circle(datum("XY"), 0.0, 0.0, 5.0));
  CHECK(contains(refusal([&] { empty.add("extrude", {{"sketch", 1}, {"end", limit("throughAll")}}); }), "no body to go through"));
}

TEST_CASE("an extrusion stops at a selected face or plane") {
  Document document = block();
  document.add("datumPlane", {{"type", "xcyc"}, {"distance", 50.0}});
  document.add("sketch", rectangle(featureRef(3), 10.0, 5.0, 20.0, 15.0));
  const Json boss = {{"sketch", 4}, {"direction", "reversed"}, {"end", until(faceRef("extrude:2:end"))}, {"boolean", "unite"}};
  document.add("extrude", boss);
  CHECK_THAT(volume(document), WithinRel(blockVolume + 10.0 * 10.0 * 30.0, 1e-9));
  CHECK(document.solid()->stats().faces == 11);
  checkPoint(faceCentre(document, "extrude:5:start"), {15.0, 10.0, 50.0});
  checkSound(document);

  // The block gets taller: the boss still ends on its top face.
  document.update(2, {{"sketch", 1}, {"end", 32.0}});
  CHECK(errorOf(document, 5).empty());
  CHECK_THAT(volume(document), WithinRel(width * depth * 32.0 + 10.0 * 10.0 * 18.0, 1e-9));
  document.update(2, {{"sketch", 1}, {"end", height}});

  // A section that overhangs the face it must land on is refused.
  document.update(4, rectangle(featureRef(3), 30.0, 5.0, 50.0, 15.0));
  CHECK(contains(errorOf(document, 5), "must land entirely on it"));
  document.update(4, rectangle(featureRef(3), 10.0, 5.0, 20.0, 15.0));
  CHECK(errorOf(document, 5).empty());

  // Up to a datum plane, which has no edge to overhang.
  Document other;
  other.add("sketch", rectangle(datum("XY"), 0.0, 0.0, width, depth));
  other.add("datumPlane", {{"type", "xcyc"}, {"distance", 35.0}});
  other.add("extrude", {{"sketch", 1}, {"end", until(featureRef(2))}});
  CHECK_THAT(volume(other), WithinRel(width * depth * 35.0, 1e-9));
  checkPoint(faceCentre(other, "extrude:3:end"), {20.0, 12.5, 35.0});
  other.update(2, {{"type", "xcyc"}, {"distance", 12.0}});
  CHECK_THAT(volume(other), WithinRel(width * depth * 12.0, 1e-9));
  checkSound(other);
  CHECK(contains(refusal([&] { other.update(3, {{"sketch", 1}, {"end", until(datum("XZ"))}}); }), "parallel to the plane it stops at"));
  // Reversed, the plane lies behind the sketch: the extrusion goes back up to it.
  other.update(3, {{"sketch", 1}, {"direction", "reversed"}, {"end", until(featureRef(2))}});
  CHECK(errorOf(other, 3).empty());
  CHECK_THAT(volume(other), WithinRel(width * depth * 12.0, 1e-9));
  checkPoint(faceCentre(other, "extrude:3:end"), {20.0, 12.5, 12.0});
}

TEST_CASE("an extrusion stops at the next face of the body it is added to") {
  Document document = stepped();
  document.add("datumPlane", {{"type", "xcyc"}, {"distance", 50.0}});
  document.add("sketch", rectangle(featureRef(5), 15.0, 5.0, 25.0, 15.0));
  const double before = volume(document);
  document.add("extrude", {{"sketch", 6}, {"direction", "reversed"}, {"end", limit("untilNext")}, {"boolean", "unite"}});
  // The boss lands on both levels of the step.
  CHECK_THAT(volume(document), WithinRel(before + 5.0 * 10.0 * 20.0 + 5.0 * 10.0 * 30.0, 1e-9));
  checkSound(document);

  // Inferred, material that comes down onto a body is added to it.
  document.update(7, {{"sketch", 6}, {"direction", "reversed"}, {"end", limit("untilNext")}, {"boolean", "inferred"}});
  CHECK(infoOf(document, 7)["boolean"] == "unite");
  CHECK_THAT(volume(document), WithinRel(before + 2500.0, 1e-9));

  // The step is removed: the boss comes down to the top of the block.
  document.setSuppressed(4, true);
  CHECK(errorOf(document, 7).empty());
  CHECK_THAT(volume(document), WithinRel(blockVolume + 10.0 * 10.0 * 30.0, 1e-9));
  document.setSuppressed(4, false);

  // Part of the section passes beside the body and meets nothing.
  document.update(6, rectangle(featureRef(5), 35.0, 5.0, 45.0, 15.0));
  CHECK(contains(errorOf(document, 7), "does not land entirely on the body"));
}

TEST_CASE("a subtraction until next removes the first wall only") {
  Document document = block();
  document.add("sketch", rectangle(datum("XZ"), 15.0, 5.0, 25.0, 15.0));
  document.add("extrude", {{"sketch", 3}, {"start", limit("throughAll")}, {"end", limit("throughAll")}, {"boolean", "subtract"}});
  const double tube = blockVolume - 10.0 * 10.0 * depth;
  CHECK_THAT(volume(document), WithinRel(tube, 1e-9));
  document.add("sketch", circle(faceRef("extrude:2:end"), 20.0, 12.0, 3.0));
  document.add("extrude", {{"sketch", 5}, {"direction", "reversed"}, {"end", limit("untilNext")}, {"boolean", "subtract"}});
  CHECK_THAT(volume(document), WithinRel(tube - pi * 9.0 * 5.0, 1e-9));
  CHECK(hasFace(document, "extrude:6:side:10"));
  checkSound(document);

  document.update(6, {{"sketch", 5}, {"direction", "reversed"}, {"end", limit("untilNext")}, {"boolean", "inferred"}});
  CHECK(infoOf(document, 6)["boolean"] == "subtract");
  CHECK_THAT(volume(document), WithinRel(tube - pi * 9.0 * 5.0, 1e-9));

  // Through all in the same direction goes through both walls.
  document.update(6, {{"sketch", 5}, {"direction", "reversed"}, {"end", limit("throughAll")}, {"boolean", "subtract"}});
  CHECK_THAT(volume(document), WithinRel(tube - pi * 9.0 * 10.0, 1e-9));
  CHECK(contains(refusal([&] { document.update(6, {{"sketch", 5}, {"end", limit("untilNext")}, {"boolean", "subtract"}}); }),
                 "nothing to stop at"));
}

TEST_CASE("an extrusion stops on an inclined face, on a selected body, or at an offset from what is selected") {
  // A wedge whose top runs from z = 10 at x = 0 to z = 30 at x = 40: the face of line 13.
  Document document;
  Json wedge = rectangle(datum("XZ"), 0.0, 0.0, 40.0, 10.0);
  wedge["entities"][2]["y"] = 30.0;
  document.add("sketch", wedge);
  document.add("extrude", {{"sketch", 1}, {"end", {{"type", "symmetricValue"}, {"value", 12.5}}}});
  const double wedgeVolume = (10.0 + 30.0) / 2.0 * 40.0 * 25.0;
  CHECK_THAT(volume(document), WithinRel(wedgeVolume, 1e-9));
  document.add("datumPlane", {{"type", "xcyc"}, {"distance", 50.0}});
  document.add("sketch", rectangle(featureRef(3), 10.0, -5.0, 20.0, 5.0));
  document.add("extrude", {{"sketch", 4}, {"direction", "reversed"}, {"end", until(faceRef("extrude:2:side:13"))}, {"boolean", "unite"}});
  {
    // Under the boss the slope is at a height of 17.5 on average.
    const auto stats = document.solid()->stats();
    CHECK_THAT(stats.volume, WithinRel(wedgeVolume + 100.0 * (50.0 - 17.5), 1e-9));
    const double wedgeArea = 2.0 * 800.0 + 1000.0 + 250.0 + 750.0 + 25.0 * std::sqrt(2000.0);
    CHECK_THAT(stats.area, WithinRel(wedgeArea + 100.0 + 350.0 + 300.0 + 2.0 * 325.0 - 100.0 * std::sqrt(1.25), 1e-9));
    CHECK(stats.faces == 11);
    CHECK(stats.edges == 24);
    CHECK(stats.valid);
  }
  checkSound(document);

  // At an offset from a datum plane.
  Document other;
  other.add("sketch", rectangle(datum("XY"), 0.0, 0.0, width, depth));
  other.add("datumPlane", {{"type", "xcyc"}, {"distance", 35.0}});
  other.add("extrude", {{"sketch", 1}, {"end", {{"type", "untilSelected"}, {"face", featureRef(2)}, {"offset", 3.0}}}});
  CHECK_THAT(volume(other), WithinRel(width * depth * 38.0, 1e-9));
  CHECK(other.solid()->stats().faces == 6);
  checkPoint(faceCentre(other, "extrude:3:end"), {20.0, 12.5, 38.0});

  // A pocket that stops 5 short of the bottom face.
  Document pocket = block();
  pocket.add("sketch", rectangle(faceRef("extrude:2:end"), 10.0, 5.0, 20.0, 15.0));
  pocket.add("extrude", {{"sketch", 3},
                         {"direction", "reversed"},
                         {"end", {{"type", "untilSelected"}, {"face", faceRef("extrude:2:start")}, {"offset", -5.0}}},
                         {"boolean", "subtract"}});
  {
    const auto stats = pocket.solid()->stats();
    CHECK_THAT(stats.volume, WithinRel(blockVolume - 100.0 * 15.0, 1e-9));
    CHECK_THAT(stats.area, WithinRel(4600.0 + 4.0 * 10.0 * 15.0, 1e-9));
    CHECK(stats.faces == 11);
    CHECK(stats.edges == 24);
    CHECK(stats.valid);
  }
  CHECK(hasFace(pocket, "extrude:4:end"));
  checkSound(pocket);

  // A boss from the block up to a plate, a body of its own from z = 50 to 55.
  Document two = block();
  two.add("datumPlane", {{"type", "xcyc"}, {"distance", 50.0}});
  two.add("sketch", rectangle(featureRef(3), 0.0, 0.0, width, depth));
  two.add("extrude", {{"sketch", 4}, {"end", 5.0}, {"boolean", "none"}});
  two.add("sketch", rectangle(faceRef("extrude:2:end"), 10.0, 5.0, 20.0, 15.0));
  const Json toPlate = {{"sketch", 6}, {"end", {{"type", "untilSelected"}, {"body", "5"}}}, {"boolean", "unite"}, {"target", "2"}};
  two.add("extrude", toPlate);
  {
    const auto stats = bodyOf(two, "2").stats();
    CHECK_THAT(stats.volume, WithinRel(blockVolume + 100.0 * 30.0, 1e-9));
    CHECK_THAT(stats.area, WithinRel(4600.0 + 4.0 * 10.0 * 30.0, 1e-9));
    CHECK(stats.faces == 11);
    CHECK(stats.edges == 24);
    CHECK(stats.valid);
  }
  CHECK_THAT(volume(two, "5"), WithinRel(width * depth * 5.0, 1e-9));
  checkSound(two);

  // A section with a hole: the boss becomes a ring round a well whose floor is the top of the block.
  Json ring = rectangle(faceRef("extrude:2:end"), 10.0, 5.0, 20.0, 15.0);
  ring["entities"].push_back(point(5, 15.0, 10.0));
  ring["entities"].push_back({{"id", 20}, {"type", "circle"}, {"center", 5}, {"radius", 3.0}});
  two.update(6, ring);
  {
    const auto stats = bodyOf(two, "2").stats();
    CHECK_THAT(stats.volume, WithinRel(blockVolume + (100.0 - 9.0 * pi) * 30.0, 1e-9));
    CHECK_THAT(stats.area, WithinRel(4600.0 + 1200.0 + 2.0 * pi * 3.0 * 30.0, 1e-9));
    CHECK(stats.faces == 13);
    CHECK(stats.edges == 27);
    CHECK(stats.valid);
  }
  two.update(6, rectangle(faceRef("extrude:2:end"), 10.0, 5.0, 20.0, 15.0));

  // 10 short of the plate.
  Json shorter = toPlate;
  shorter["end"]["offset"] = -10.0;
  two.update(7, shorter);
  CHECK_THAT(volume(two, "2"), WithinRel(blockVolume + 100.0 * 20.0, 1e-9));

  // Part of the section passes beside the plate.
  two.update(7, toPlate);
  two.update(4, rectangle(featureRef(3), 0.0, 0.0, 15.0, depth));
  CHECK(contains(errorOf(two, 7), "does not land entirely on the selected body"));
}

TEST_CASE("through all cuts the body it is given whatever else is in the way, and until next follows a step") {
  // The block from z = 0 to 20 and a plate of its own from z = 50 to 55.
  Document document = block();
  document.add("datumPlane", {{"type", "xcyc"}, {"distance", 50.0}});
  document.add("sketch", rectangle(featureRef(3), 0.0, 0.0, width, depth));
  document.add("extrude", {{"sketch", 4}, {"end", 5.0}, {"boolean", "none"}});
  document.add("sketch", circle(datum("XY"), 20.0, 12.5, 5.0));
  document.add("extrude", {{"sketch", 6}, {"end", limit("throughAll")}, {"boolean", "subtract"}, {"target", "5"}});
  {
    const auto stats = bodyOf(document, "5").stats();
    CHECK_THAT(stats.volume, WithinRel(width * depth * 5.0 - pi * 25.0 * 5.0, 1e-9));
    CHECK_THAT(stats.area, WithinRel(2.0 * width * depth + 2.0 * (width + depth) * 5.0, 1e-9));
    CHECK(stats.faces == 7);
    CHECK(stats.edges == 15);
    CHECK(stats.valid);
  }
  CHECK_THAT(volume(document, "2"), WithinRel(blockVolume, 1e-9));
  document.add("sketch", circle(datum("XY"), 20.0, 12.5, 5.0));
  document.add("extrude", {{"sketch", 8}, {"end", limit("throughAll")}, {"boolean", "subtract"}, {"target", "2"}});
  {
    const auto stats = bodyOf(document, "2").stats();
    CHECK_THAT(stats.volume, WithinRel(blockVolume - pi * 25.0 * height, 1e-9));
    CHECK_THAT(stats.area, WithinRel(4600.0 - 50.0 * pi + 2.0 * pi * 5.0 * height, 1e-9));
    CHECK(stats.faces == 7);
    CHECK(stats.edges == 15);
    CHECK(stats.valid);
  }
  checkSound(document);

  // Across the step: 14 faces, and by Euler's formula 24 + 14 - 2 edges.
  Document step = stepped();
  step.add("datumPlane", {{"type", "xcyc"}, {"distance", 50.0}});
  step.add("sketch", rectangle(featureRef(5), 15.0, 5.0, 25.0, 15.0));
  const double before = volume(step);
  step.add("extrude", {{"sketch", 6}, {"direction", "reversed"}, {"end", limit("untilNext")}, {"boolean", "unite"}});
  const auto stats = step.solid()->stats();
  CHECK_THAT(stats.volume, WithinRel(before + 5.0 * 10.0 * 20.0 + 5.0 * 10.0 * 30.0, 1e-9));
  CHECK(stats.faces == 14);
  CHECK(stats.edges == 36);
  CHECK(stats.valid);
}

TEST_CASE("a revolution stops at a selected body") {
  // A ring sketched beside the block turns about Z from -X through -Y until it meets the face y = 0.
  Document document = block();
  document.add("sketch", rectangle(datum("XZ"), -10.0, 5.0, -5.0, 10.0));
  document.add("revolve", {{"sketch", 3}, {"axis", datum("Z")}, {"end", {{"type", "untilSelected"}, {"body", "2"}}}, {"boolean", "unite"}});
  const auto stats = document.solid()->stats();
  CHECK_THAT(stats.volume, WithinRel(blockVolume + 0.5 * pi * (100.0 - 25.0) * 5.0, 1e-9));
  CHECK_THAT(stats.area, WithinRel(4600.0 + 150.0 * pi, 1e-9));
  CHECK(stats.faces == 11);
  CHECK(stats.edges == 24);
  CHECK(stats.valid);
  checkSound(document);
  CHECK(contains(refusal([&] { document.update(4, {{"sketch", 3}, {"axis", datum("Z")}, {"end", {{"type", "untilSelected"}, {"body", "9"}}}}); }),
                 "no longer exists"));
}

TEST_CASE("a drafted extrusion is exact at its start limit and narrows towards its end") {
  Document document;
  document.add("sketch", rectangle(datum("XY"), 0.0, 0.0, 20.0, 20.0));
  const auto drafted = [](double angle) {
    return Json{{"sketch", 1}, {"end", 10.0}, {"draft", {{"type", "fromStartLimit"}, {"angle", angle}}}};
  };
  document.add("extrude", drafted(5.0));
  CHECK_THAT(volume(document), WithinRel(frustum(20.0, 10.0, 5.0), 1e-9));
  CHECK(document.solid()->stats().faces == 6);
  const double top = 20.0 - 2.0 * 10.0 * std::tan(5.0 * pi / 180.0);
  const auto end = document.solid()->faceByName("extrude:2:end");
  REQUIRE(end.has_value());
  CHECK_THAT(document.solid()->faceGeometry(end.value_or(0)).area, WithinRel(top * top, 1e-9));
  CHECK_THAT(document.solid()->faceGeometry(document.solid()->faceByName("extrude:2:start").value_or(0)).area, WithinRel(400.0, 1e-9));
  // The sides are still planes named after their curves: a sketch can be drawn on one.
  CHECK(document.solid()->planarFaceFrame(document.solid()->faceByName("extrude:2:side:12").value_or(0)).has_value());
  checkSound(document);

  // A negative angle widens it.
  document.update(2, drafted(-5.0));
  CHECK_THAT(volume(document), WithinRel(frustum(20.0, 10.0, -5.0), 1e-9));
  // Downwards, the start limit is still where the section is exact.
  document.update(2, {{"sketch", 1}, {"end", -10.0}, {"draft", {{"type", "fromStartLimit"}, {"angle", 5.0}}}});
  CHECK_THAT(volume(document), WithinRel(frustum(20.0, 10.0, 5.0), 1e-9));
  CHECK_THAT(document.solid()->faceGeometry(document.solid()->faceByName("extrude:2:start").value_or(0)).area, WithinRel(400.0, 1e-9));

  // A circle becomes a cone.
  document.update(1, circle(datum("XY"), 0.0, 0.0, 10.0));
  document.update(2, drafted(10.0));
  const double small = 10.0 - 10.0 * std::tan(10.0 * pi / 180.0);
  CHECK_THAT(volume(document), WithinRel(pi * 10.0 / 3.0 * (100.0 + small * small + 10.0 * small), 1e-9));
  CHECK(document.solid()->faceGeometry(document.solid()->faceByName("extrude:2:side:10").value_or(0)).kind == kernel::FaceGeometry::Kind::Cone);

  CHECK(contains(refusal([&] { document.update(2, drafted(89.5)); }), "between -89 and 89"));
  CHECK(contains(refusal([&] {
                   document.update(2, {{"sketch", 1}, {"start", limit("throughAll")}, {"end", 5.0},
                                       {"draft", {{"type", "fromStartLimit"}, {"angle", 5.0}}}});
                 }),
                 "start limit given as a value"));
}

TEST_CASE("the section of an extrusion can be offset on one side, on two, or symmetrically") {
  Document document;
  document.add("sketch", rectangle(datum("XY"), 0.0, 0.0, 20.0, 20.0));
  const auto offset = [](Json how) { return Json{{"sketch", 1}, {"end", 10.0}, {"offset", std::move(how)}}; };
  document.add("extrude", offset({{"type", "singleSided"}, {"end", 2.0}}));
  CHECK_THAT(volume(document), WithinRel(24.0 * 24.0 * 10.0, 1e-9));
  CHECK(document.solid()->stats().faces == 6);
  checkPoint(faceCentre(document, "extrude:2:side:12"), {22.0, 10.0, 5.0});
  checkSound(document);

  document.update(2, offset({{"type", "singleSided"}, {"end", -3.0}}));
  CHECK_THAT(volume(document), WithinRel(14.0 * 14.0 * 10.0, 1e-9));

  // Two offsets leave the wall between them: a tube.
  document.update(2, offset({{"type", "twoSided"}, {"start", 0.0}, {"end", 2.0}}));
  CHECK_THAT(volume(document), WithinRel((24.0 * 24.0 - 400.0) * 10.0, 1e-9));
  CHECK(document.solid()->stats().faces == 10);
  checkPoint(faceCentre(document, "extrude:2:side:12:offsetStart"), {20.0, 10.0, 5.0});
  checkPoint(faceCentre(document, "extrude:2:side:12:offsetEnd"), {22.0, 10.0, 5.0});
  checkSound(document);

  document.update(2, offset({{"type", "symmetric"}, {"end", 1.0}}));
  CHECK_THAT(volume(document), WithinRel((22.0 * 22.0 - 18.0 * 18.0) * 10.0, 1e-9));

  // A circle keeps one face on each side of the wall.
  document.update(1, circle(datum("XY"), 0.0, 0.0, 10.0));
  document.update(2, offset({{"type", "twoSided"}, {"start", -1.0}, {"end", 2.0}}));
  CHECK_THAT(volume(document), WithinRel(pi * (144.0 - 81.0) * 10.0, 1e-9));
  CHECK(document.solid()->stats().faces == 4);

  CHECK(!refusal([&] { document.update(2, offset({{"type", "singleSided"}, {"end", -15.0}})); }).empty());
  CHECK(contains(refusal([&] { document.update(2, offset({{"type", "twoSided"}, {"start", 2.0}, {"end", 2.0}})); }), "no thickness"));
  CHECK_THAT(volume(document), WithinRel(pi * (144.0 - 81.0) * 10.0, 1e-9));
}

TEST_CASE("an extrusion runs along its sketch normal, against it, or along any direction that leaves the sketch") {
  Document document;
  document.add("sketch", rectangle(datum("XY"), 0.0, 0.0, 20.0, 20.0));
  document.add("extrude", {{"sketch", 1}, {"end", 10.0}, {"direction", "reversed"}});
  CHECK_THAT(volume(document), WithinRel(4000.0, 1e-9));
  checkPoint(faceCentre(document, "extrude:2:start"), {10.0, 10.0, 0.0});
  checkPoint(faceCentre(document, "extrude:2:end"), {10.0, 10.0, -10.0});

  // Along a slanted vector: the distance is measured along it.
  const double slanted = 10.0 * std::numbers::sqrt2;
  document.update(2, {{"sketch", 1}, {"end", slanted}, {"direction", {{"type", "vector"}, {"direction", {1.0, 0.0, 1.0}}}}});
  CHECK_THAT(volume(document), WithinRel(4000.0, 1e-9));
  checkPoint(faceCentre(document, "extrude:2:end"), {20.0, 10.0, 10.0});
  checkSound(document);

  // Along a datum axis, which the extrusion then follows.
  document.makeCurrent(1);
  document.add("datumAxis", {{"type", "twoPoints"}, {"points", {{0.0, 0.0, 0.0}, {0.0, 1.0, 1.0}}}});
  document.makeCurrent(0);
  document.update(2, {{"sketch", 1}, {"end", slanted}, {"direction", featureRef(3)}});
  checkPoint(faceCentre(document, "extrude:2:end"), {10.0, 20.0, 10.0});
  document.update(3, {{"type", "twoPoints"}, {"points", {{0.0, 0.0, 0.0}, {0.0, -1.0, 1.0}}}});
  CHECK(errorOf(document, 2).empty());
  checkPoint(faceCentre(document, "extrude:2:end"), {10.0, 0.0, 10.0});

  // Along a straight edge of another body.
  document.add("block", {{"origin", {50.0, 0.0, 0.0}}, {"dx", 5.0}, {"dy", 5.0}, {"dz", 5.0}});
  document.makeCurrent(1);
  CHECK(contains(refusal([&] {
                   document.add("extrude", {{"sketch", 1}, {"end", 3.0}, {"direction", datum("X")}});
                 }),
                 "lies in the plane of its sketch"));
}

TEST_CASE("the boolean of an extrusion is none, unite, subtract, intersect, or inferred from where it goes") {
  Document document = block();
  document.add("sketch", circle(faceRef("extrude:2:end"), 20.0, 12.0, 5.0));
  document.add("extrude", {{"sketch", 3}, {"end", 8.0}, {"direction", "reversed"}, {"boolean", "inferred"}});
  CHECK(infoOf(document, 4)["boolean"] == "subtract");
  CHECK(infoOf(document, 4)["target"] == "2");
  CHECK_THAT(volume(document), WithinRel(blockVolume - pi * 25.0 * 8.0, 1e-9));

  document.update(4, {{"sketch", 3}, {"end", 8.0}, {"boolean", "inferred"}});
  CHECK(infoOf(document, 4)["boolean"] == "unite");
  CHECK_THAT(volume(document), WithinRel(blockVolume + pi * 25.0 * 8.0, 1e-9));

  // Away from the body, the same material is a body of its own.
  document.update(4, {{"sketch", 3}, {"start", 5.0}, {"end", 8.0}, {"boolean", "inferred"}});
  CHECK(infoOf(document, 4)["boolean"] == "none");
  REQUIRE(document.bodies().size() == 2);
  CHECK_THAT(volume(document, "4"), WithinRel(pi * 25.0 * 3.0, 1e-9));
  CHECK_THAT(volume(document, "2"), WithinRel(blockVolume, 1e-9));
  checkSound(document);

  document.update(4, {{"sketch", 3}, {"start", -30.0}, {"end", 8.0}, {"boolean", "intersect"}});
  REQUIRE(document.bodies().size() == 1);
  CHECK_THAT(volume(document), WithinRel(pi * 25.0 * height, 1e-9));
  CHECK(document.solid()->stats().faces == 3);
  CHECK(hasFace(document, "extrude:2:end"));
  CHECK(hasFace(document, "extrude:4:side:10"));
  checkSound(document);

  CHECK(contains(refusal([&] { document.update(4, {{"sketch", 3}, {"start", 5.0}, {"end", 8.0}, {"boolean", "intersect"}}); }),
                 "nothing in common"));
  CHECK(contains(refusal([&] { document.update(4, {{"sketch", 3}, {"end", 8.0}, {"boolean", "sideways"}}); }), "unknown boolean"));
}

TEST_CASE("a revolution turns a section about a line of its sketch, a datum axis or an edge") {
  Document document;
  document.add("sketch", rectangle(datum("XY"), 0.0, 0.0, 10.0, 30.0));
  document.add("revolve", {{"sketch", 1}, {"axis", {{"type", "sketch"}, {"sketch", 1}, {"entity", 14}}}});
  // A full turn of a rectangle that lies against the axis: a cylinder without caps.
  CHECK_THAT(volume(document), WithinRel(pi * 100.0 * 30.0, 1e-9));
  CHECK(document.solid()->stats().faces == 3);
  for (const char* name : {"revolve:2:side:11", "revolve:2:side:12", "revolve:2:side:13"}) {
    CHECK(hasFace(document, name));
  }
  CHECK(infoOf(document, 2)["boolean"] == "none");
  checkSound(document);

  // A quarter turn about the Y axis, counter-clockwise seen against it: towards -Z.
  document.update(1, rectangle(datum("XY"), 5.0, 0.0, 10.0, 30.0));
  document.update(2, {{"sketch", 1}, {"axis", datum("Y")}, {"start", 0.0}, {"end", 90.0}});
  const double ring = pi * (100.0 - 25.0) * 30.0;
  CHECK_THAT(volume(document), WithinRel(ring / 4.0, 1e-9));
  CHECK(document.solid()->stats().faces == 6);
  checkPoint(faceCentre(document, "revolve:2:start"), {7.5, 15.0, 0.0});
  checkPoint(faceCentre(document, "revolve:2:end"), {0.0, 15.0, -7.5});
  checkSound(document);

  // Start and end are angles from the sketch; the reversed axis turns the other way.
  Json reversedY = datum("Y");
  reversedY["reverse"] = true;
  document.update(2, {{"sketch", 1}, {"axis", reversedY}, {"start", 90.0}, {"end", 180.0}});
  CHECK_THAT(volume(document), WithinRel(ring / 4.0, 1e-9));
  checkPoint(faceCentre(document, "revolve:2:start"), {0.0, 15.0, 7.5});
  checkPoint(faceCentre(document, "revolve:2:end"), {-7.5, 15.0, 0.0});

  // By a point and a vector.
  document.update(2, {{"sketch", 1}, {"axis", {{"type", "vector"}, {"point", {20.0, 0.0, 0.0}}, {"direction", {0.0, 1.0, 0.0}}}}});
  CHECK_THAT(volume(document), WithinRel(pi * (225.0 - 100.0) * 30.0, 1e-9));

  CHECK(contains(refusal([&] { document.update(2, {{"sketch", 1}, {"axis", datum("Y")}, {"start", 90.0}, {"end", 45.0}}); }),
                 "greater than its start angle"));
  CHECK(contains(refusal([&] { document.update(2, {{"sketch", 1}, {"axis", datum("Y")}, {"end", 400.0}}); }), "360 degrees at most"));
  CHECK(contains(refusal([&] {
                   document.update(2, {{"sketch", 1}, {"axis", {{"type", "vector"}, {"point", {7.0, 0.0, 0.0}}, {"direction", {0.0, 1.0, 0.0}}}}});
                 }),
                 "crosses the axis"));
  CHECK(contains(refusal([&] { document.update(2, {{"sketch", 1}, {"axis", datum("Z")}}); }), "perpendicular to the plane of the section"));
}

TEST_CASE("a revolution cuts a groove, follows its sketch and stops at a selected plane") {
  Document document;
  document.add("sketch", rectangle(datum("XY"), 0.0, 0.0, 10.0, 30.0));
  document.add("revolve", {{"sketch", 1}, {"axis", datum("Y")}});
  document.add("sketch", rectangle(datum("XY"), 8.0, 10.0, 12.0, 20.0));
  document.add("revolve", {{"sketch", 3}, {"axis", datum("Y")}, {"boolean", "subtract"}});
  const double shaft = pi * 100.0 * 30.0;
  CHECK_THAT(volume(document), WithinRel(shaft - pi * (100.0 - 64.0) * 10.0, 1e-9));
  CHECK(hasFace(document, "revolve:4:side:14"));
  CHECK(infoOf(document, 4)["target"] == "2");
  checkSound(document);

  // A blend on the edge of the groove stays attached when the groove is moved.
  // The groove cuts the wall of the shaft in two: the rim is the edge between a wall of the groove and one piece.
  const std::string rim = "edge(revolve:2:side:12;(revolve:2:side:11|revolve:4:side:11)|revolve:4:side:11)";
  document.add("edgeBlend", {{"edges", {rim}}, {"radius", 0.5}});
  const double blended = volume(document);
  CHECK(blended < shaft - pi * 36.0 * 10.0);
  document.update(3, rectangle(datum("XY"), 8.0, 12.0, 12.0, 22.0));
  CHECK(errorOf(document, 5).empty());
  CHECK_THAT(volume(document), WithinRel(blended, 1e-9));

  // The shaft loses its groove: the blend fails cleanly, naming the edge.
  document.setSuppressed(4, true);
  CHECK(contains(errorOf(document, 5), "an edge it was applied to no longer exists: " + rim));
  document.setSuppressed(4, false);
  CHECK(errorOf(document, 5).empty());

  Document other;
  other.add("sketch", rectangle(datum("XY"), 5.0, 0.0, 10.0, 30.0));
  other.add("revolve", {{"sketch", 1}, {"axis", datum("Y")}, {"end", until(datum("YZ"))}});
  CHECK_THAT(volume(other), WithinRel(pi * 75.0 * 30.0 / 4.0, 1e-7));
  checkPoint(faceCentre(other, "revolve:2:end"), {0.0, 15.0, -7.5});
  checkSound(other);
}

TEST_CASE("the forms of a general hole have the volumes of their dimensions and a face for each part") {
  Document document = block();
  document.add("sketch", points(faceRef("extrude:2:end"), {{10.0, 10.0}}));
  const double r = 3.0;
  const double tip = r / std::tan(59.0 * pi / 180.0);
  const auto hole = [](const Json& more) {
    Json params = {{"sketch", 3}, {"diameter", 6.0}, {"depthLimit", "value"}, {"depth", 10.0}};
    params.update(more);
    return params;
  };
  document.add("hole", hole(Json::object()));
  // Default: a 118 degree tip beyond the depth, which is that of the full diameter.
  CHECK_THAT(volume(document), WithinRel(blockVolume - pi * r * r * (10.0 + tip / 3.0), 1e-9));
  CHECK(hasFace(document, "hole:4:1:wall"));
  CHECK(hasFace(document, "hole:4:1:tip"));
  CHECK(!hasFace(document, "hole:4:1:end"));
  CHECK(infoOf(document, 4)["values"]["tipAngle"] == 118.0);
  checkSound(document);

  document.update(4, hole({{"depthTo", "coneTip"}}));
  CHECK_THAT(volume(document), WithinRel(blockVolume - pi * r * r * (10.0 - tip + tip / 3.0), 1e-9));

  document.update(4, hole({{"form", "counterbored"}, {"cboreDiameter", 10.0}, {"cboreDepth", 3.0}, {"tipAngle", 0.0}}));
  CHECK_THAT(volume(document), WithinRel(blockVolume - pi * (25.0 * 3.0 + 9.0 * 7.0), 1e-9));
  for (const char* name : {"hole:4:1:cbore", "hole:4:1:cboreFloor", "hole:4:1:wall", "hole:4:1:end"}) {
    CHECK(hasFace(document, name));
  }
  checkPoint(faceCentre(document, "hole:4:1:cboreFloor"), {10.0, 10.0, 17.0});
  checkSound(document);

  document.update(4, hole({{"form", "countersunk"}, {"csinkDiameter", 10.0}, {"csinkAngle", 90.0}, {"tipAngle", 0.0}}));
  CHECK_THAT(volume(document), WithinRel(blockVolume - pi * (2.0 / 3.0 * (25.0 + 9.0 + 15.0) + 9.0 * 8.0), 1e-9));
  CHECK(hasFace(document, "hole:4:1:csink"));
  checkSound(document);

  // The taper angle is the full angle of the cone.
  document.update(4, hole({{"form", "tapered"}, {"taperAngle", 10.0}}));
  const double narrow = r - 10.0 * std::tan(5.0 * pi / 180.0);
  CHECK_THAT(volume(document), WithinRel(blockVolume - pi * 10.0 / 3.0 * (r * r + narrow * narrow + r * narrow), 1e-9));
  CHECK(document.solid()->faceGeometry(document.solid()->faceByName("hole:4:1:wall").value_or(0)).kind == kernel::FaceGeometry::Kind::Cone);
  checkSound(document);

  CHECK(contains(refusal([&] { document.update(4, hole({{"form", "counterbored"}, {"cboreDiameter", 5.0}, {"cboreDepth", 3.0}})); }),
                 "wider than its hole"));
  CHECK(contains(refusal([&] { document.update(4, hole({{"form", "counterbored"}, {"cboreDiameter", 10.0}, {"cboreDepth", 12.0}})); }),
                 "not deep enough for its counterbore"));
  CHECK(contains(refusal([&] { document.update(4, hole({{"form", "tapered"}, {"taperAngle", 60.0}})); }), "closes the hole"));
  CHECK(contains(refusal([&] { document.update(4, hole({{"form", "oval"}})); }), "unknown form of hole"));
}

TEST_CASE("the depth of a hole is a value, the whole body, the next face or a selected one") {
  Document document = block();
  document.add("sketch", rectangle(datum("XZ"), 15.0, 5.0, 25.0, 15.0));
  document.add("extrude", {{"sketch", 3}, {"start", limit("throughAll")}, {"end", limit("throughAll")}, {"boolean", "subtract"}});
  const double tube = blockVolume - 10.0 * 10.0 * depth;
  document.add("sketch", points(faceRef("extrude:2:end"), {{20.0, 8.0}, {20.0, 18.0}}));
  document.add("hole", {{"sketch", 5}, {"diameter", 6.0}, {"depthLimit", "throughBody"}});
  CHECK_THAT(volume(document), WithinRel(tube - 2.0 * pi * 9.0 * 10.0, 1e-9));
  CHECK(hasFace(document, "hole:6:1:wall;(extrude:2:end|extrude:4:side:13)"));
  checkSound(document);

  // Until next: the top wall only.
  document.update(6, {{"sketch", 5}, {"diameter", 6.0}, {"depthLimit", "untilNext"}});
  CHECK_THAT(volume(document), WithinRel(tube - 2.0 * pi * 9.0 * 5.0, 1e-9));
  CHECK(hasFace(document, "hole:6:2:wall"));
  checkSound(document);

  // Until a datum plane 8 below the top, which the depth then follows.
  document.makeCurrent(2);
  document.add("datumPlane", {{"type", "atDistance"}, {"plane", faceRef("extrude:2:end")}, {"distance", -8.0}});
  document.makeCurrent(0);
  document.update(5, points(faceRef("extrude:2:end"), {{8.0, 8.0}}));
  document.update(6, {{"sketch", 5}, {"diameter", 6.0}, {"depthLimit", "untilSelected"}, {"until", featureRef(7)}});
  CHECK_THAT(volume(document), WithinRel(tube - pi * 9.0 * 8.0, 1e-9));
  checkPoint(faceCentre(document, "hole:6:1:end"), {8.0, 8.0, 12.0});
  document.update(7, {{"type", "atDistance"}, {"plane", faceRef("extrude:2:end")}, {"distance", -11.0}});
  CHECK_THAT(volume(document), WithinRel(tube - pi * 9.0 * 11.0, 1e-9));
  checkSound(document);

  // Until a face of the body: the floor of the slot.
  document.update(5, points(faceRef("extrude:2:end"), {{20.0, 8.0}}));
  document.update(6, {{"sketch", 5}, {"diameter", 6.0}, {"depthLimit", "untilSelected"}, {"until", faceRef("extrude:4:side:11")}});
  CHECK_THAT(volume(document), WithinRel(tube - pi * 9.0 * 5.0, 1e-9));

  CHECK(contains(refusal([&] { document.update(6, {{"sketch", 5}, {"diameter", 6.0}, {"depthLimit", "halfway"}}); }), "unknown depth limit"));
  CHECK(contains(refusal([&] { document.update(6, {{"sketch", 5}, {"diameter", 6.0}, {"depthLimit", "value"}, {"depth", 0.0}}); }),
                 "strictly positive"));
}

TEST_CASE("a hole goes along the normal of the face under its point, or along a given direction") {
  Document document = block();
  // A plane 10 in front of the block, whose normal points away from it.
  document.add("datumPlane", {{"type", "xczc"}, {"distance", 10.0}});
  document.add("sketch", points(featureRef(3), {{20.0, 10.0}}));
  const Json blind = {{"sketch", 4}, {"diameter", 6.0}, {"depthLimit", "value"}, {"depth", 15.0}, {"tipAngle", 0.0}};
  Json normal = blind;
  normal["direction"] = "normalToFace";
  document.add("hole", normal);
  CHECK_THAT(volume(document), WithinRel(blockVolume - pi * 9.0 * 5.0, 1e-9));
  checkPoint(faceCentre(document, "hole:5:1:end"), {20.0, 5.0, 10.0});
  checkSound(document);

  // Along the normal of the sketch it would leave the body behind.
  Json along = blind;
  along["direction"] = 1;
  CHECK(contains(refusal([&] { document.update(5, along); }), "nothing would be drilled"));

  // Along a vector, slanted: longer in the body than straight in.
  Json slanted = blind;
  slanted["direction"] = {{"type", "vector"}, {"direction", {0.0, 1.0, 0.0}}};
  document.update(5, slanted);
  CHECK_THAT(volume(document), WithinRel(blockVolume - pi * 9.0 * 5.0, 1e-9));
  slanted["direction"] = datum("X");
  CHECK(contains(refusal([&] { document.update(5, slanted); }), "not in that direction"));

  // On a round body the holes are radial.
  Document shaft;
  shaft.add("cylinder", {{"diameter", 40.0}, {"height", 30.0}});
  shaft.add("datumPlane", {{"type", "xczc"}, {"distance", 30.0}});
  shaft.add("sketch", points(featureRef(2), {{0.0, 15.0}}));
  Json radial = {{"sketch", 3}, {"diameter", 6.0}, {"depthLimit", "value"}, {"depth", 15.0}, {"tipAngle", 0.0}, {"direction", "normalToFace"}};
  shaft.add("hole", radial);
  const double removed = pi * 400.0 * 30.0 - volume(shaft);
  CHECK(removed > pi * 9.0 * 4.5);
  CHECK(removed < pi * 9.0 * 5.0);
  checkPoint(faceCentre(shaft, "hole:4:1:end"), {0.0, -15.0, 15.0});
  checkSound(shaft);
}

TEST_CASE("a hole placed on a face keeps that face, or fails, when the part changes") {
  Document document;
  document.add("block", {{"dx", 100.0}, {"dy", 60.0}, {"dz", 20.0}});
  const Json onTop = {{"type", "point"}, {"at", {80.0, 15.0, 20.0}}, {"face", faceRef("box:1:zmax")}};
  document.add("hole", {{"points", {onTop}}, {"diameter", 6.6}, {"depthLimit", "throughBody"}, {"direction", "normalToFace"}});
  const double bore = pi * 3.3 * 3.3;
  CHECK(errorOf(document, 2).empty());
  CHECK_THAT(volume(document), WithinRel(120000.0 - bore * 20.0, 1e-9));
  CHECK(document.solid()->faceNames().size() == 7);
  CHECK(document.solid()->edgeCount() == 15);
  checkPoint(faceCentre(document, "hole:2:p1:wall"), {80.0, 15.0, 10.0});
  checkSound(document);

  // The plate made taller: the face rises and carries the hole with it.
  document.update(1, {{"dx", 100.0}, {"dy", 60.0}, {"dz", 30.0}});
  CHECK(errorOf(document, 2).empty());
  CHECK_THAT(volume(document), WithinRel(180000.0 - bore * 30.0, 1e-9));
  checkPoint(faceCentre(document, "hole:2:p1:wall"), {80.0, 15.0, 15.0});
  checkSound(document);

  // The plate made shorter than the point: the hole fails rather than groove the end face.
  document.update(1, {{"dx", 70.0}, {"dy", 60.0}, {"dz", 20.0}});
  CHECK(contains(errorOf(document, 2), "point 1 is off the face it was placed on"));
  CHECK_THAT(volume(document), WithinRel(84000.0, 1e-9));
  CHECK(document.solid()->faceNames().size() == 6);
  CHECK(document.solid()->edgeCount() == 12);
  checkSound(document);

  // The face is gone from the part: the hole fails too.
  document.update(1, {{"dx", 100.0}, {"dy", 60.0}, {"dz", 20.0}});
  Json elsewhere = onTop;
  elsewhere["face"] = faceRef("box:7:zmax");
  CHECK(!refusal([&] { document.update(2, {{"points", {elsewhere}}, {"diameter", 6.6}, {"depthLimit", "throughBody"}, {"direction", "normalToFace"}}); }).empty());
  CHECK_THAT(volume(document), WithinRel(120000.0 - bore * 20.0, 1e-9));
}

TEST_CASE("holes are named by their points and follow them") {
  Document document = block();
  document.add("sketch", points(faceRef("extrude:2:end"), {{10.0, 10.0}, {30.0, 10.0}}));
  document.add("hole", {{"sketch", 3}, {"diameter", 6.0}, {"depthLimit", "value"}, {"depth", 5.0}, {"tipAngle", 0.0}});
  const std::string rim = "edge(extrude:2:end|hole:4:2:wall)";
  document.add("chamfer", {{"edges", {rim}}, {"distance", 1.0}});
  const double chamfered = volume(document);
  CHECK(chamfered < blockVolume - 2.0 * pi * 9.0 * 5.0);

  // The second point moves: its hole and the chamfer on it go with it.
  document.update(3, points(faceRef("extrude:2:end"), {{10.0, 10.0}, {25.0, 15.0}}));
  CHECK(errorOf(document, 5).empty());
  CHECK_THAT(volume(document), WithinRel(chamfered, 1e-9));
  checkPoint(faceCentre(document, "hole:4:2:end"), {25.0, 15.0, 15.0});
  checkSound(document);

  // The second point is deleted: the chamfer says what it lost and the first hole stays.
  document.update(3, points(faceRef("extrude:2:end"), {{10.0, 10.0}}));
  CHECK(contains(errorOf(document, 5), "an edge it was applied to no longer exists: " + rim));
  CHECK_THAT(volume(document), WithinRel(blockVolume - pi * 9.0 * 5.0, 1e-9));
}

TEST_CASE("a block is given by a corner and lengths, by two points and a height, or by two opposite corners") {
  Document document;
  document.add("block", {{"origin", {5.0, 6.0, 7.0}}, {"dx", 10.0}, {"dy", 20.0}, {"dz", 30.0}});
  CHECK_THAT(volume(document), WithinRel(6000.0, 1e-9));
  checkPoint(faceCentre(document, "box:1:xmin"), {5.0, 16.0, 22.0});
  checkPoint(faceCentre(document, "box:1:zmax"), {10.0, 16.0, 37.0});
  CHECK(infoOf(document, 1)["bodies"] == Json::array({"1"}));
  checkSound(document);

  document.update(1, {{"type", "twoPointsAndHeight"}, {"origin", {0.0, 0.0, 2.0}}, {"point2", {10.0, -20.0, 99.0}}, {"height", 5.0}});
  CHECK_THAT(volume(document), WithinRel(1000.0, 1e-9));
  checkPoint(faceCentre(document, "box:1:ymin"), {5.0, -20.0, 4.5});

  document.update(1, {{"type", "twoDiagonalPoints"}, {"origin", {0.0, 0.0, 0.0}}, {"point2", {-10.0, 20.0, 30.0}}});
  CHECK_THAT(volume(document), WithinRel(6000.0, 1e-9));
  checkPoint(faceCentre(document, "box:1:xmin"), {-10.0, 10.0, 15.0});
  checkSound(document);

  // A second block is united with the first, subtracted from it, or kept apart.
  document.add("block", {{"origin", {-5.0, 5.0, 30.0}}, {"dx", 5.0}, {"dy", 5.0}, {"dz", 5.0}, {"boolean", "unite"}});
  CHECK_THAT(volume(document), WithinRel(6125.0, 1e-9));
  document.update(2, {{"origin", {-5.0, 5.0, 25.0}}, {"dx", 5.0}, {"dy", 5.0}, {"dz", 5.0}, {"boolean", "subtract"}});
  CHECK_THAT(volume(document), WithinRel(5875.0, 1e-9));
  CHECK(hasFace(document, "box:2:zmin"));
  document.update(2, {{"origin", {-5.0, 5.0, 25.0}}, {"dx", 5.0}, {"dy", 5.0}, {"dz", 5.0}});
  CHECK(document.bodies().size() == 2);
  checkSound(document);

  CHECK(contains(refusal([&] { document.update(1, {{"dx", 10.0}, {"dy", -1.0}, {"dz", 5.0}}); }), "strictly positive"));
  CHECK(contains(refusal([&] { document.update(1, {{"type", "twoDiagonalPoints"}, {"origin", {0, 0, 0}}, {"point2", {5.0, 5.0, 0.0}}}); }),
                 "strictly positive"));
  CHECK(contains(refusal([&] { document.update(1, {{"type", "round"}}); }), "unknown type of block"));
}

TEST_CASE("a cylinder, a cone and a sphere are placed on an axis or a point and combined like any tool") {
  Document document;
  document.add("cylinder", {{"axis", datum("X")}, {"point", {0.0, 5.0, 0.0}}, {"diameter", 10.0}, {"height", 20.0}});
  CHECK_THAT(volume(document), WithinRel(pi * 25.0 * 20.0, 1e-9));
  CHECK(document.solid()->stats().faces == 3);
  checkPoint(faceCentre(document, "cylinder:1:start"), {0.0, 5.0, 0.0});
  checkPoint(faceCentre(document, "cylinder:1:end"), {20.0, 5.0, 0.0});
  CHECK(hasFace(document, "cylinder:1:wall"));
  checkSound(document);
  CHECK(contains(refusal([&] { document.update(1, {{"diameter", 0.0}, {"height", 20.0}}); }), "positive diameter and height"));

  Document cones;
  cones.add("cone", {{"baseDiameter", 20.0}, {"topDiameter", 10.0}, {"height", 15.0}});
  CHECK_THAT(volume(cones), WithinRel(pi * 15.0 / 3.0 * (100.0 + 25.0 + 50.0), 1e-9));
  CHECK(cones.solid()->stats().faces == 3);
  checkPoint(faceCentre(cones, "cone:1:end"), {0.0, 0.0, 15.0});
  // A top diameter of zero is a point.
  cones.update(1, {{"baseDiameter", 20.0}, {"topDiameter", 0.0}, {"height", 15.0}});
  CHECK_THAT(volume(cones), WithinRel(pi * 100.0 * 15.0 / 3.0, 1e-9));
  CHECK(cones.solid()->stats().faces == 2);
  cones.update(1, {{"type", "baseDiameterHeightAndHalfAngle"}, {"baseDiameter", 20.0}, {"height", 5.0}, {"halfAngle", 45.0}});
  CHECK_THAT(volume(cones), WithinRel(pi * 5.0 / 3.0 * (100.0 + 25.0 + 50.0), 1e-9));
  cones.update(1, {{"type", "topDiameterHeightAndHalfAngle"}, {"topDiameter", 10.0}, {"height", 5.0}, {"halfAngle", 45.0}});
  CHECK_THAT(volume(cones), WithinRel(pi * 5.0 / 3.0 * (100.0 + 25.0 + 50.0), 1e-9));
  cones.update(1, {{"type", "diametersAndHalfAngle"}, {"baseDiameter", 20.0}, {"topDiameter", 10.0}, {"halfAngle", 45.0}});
  CHECK_THAT(volume(cones), WithinRel(pi * 5.0 / 3.0 * (100.0 + 25.0 + 50.0), 1e-9));
  checkSound(cones);
  CHECK(contains(refusal([&] { cones.update(1, {{"baseDiameter", 20.0}, {"topDiameter", 20.0}, {"height", 15.0}}); }), "it is a cylinder"));
  CHECK(contains(refusal([&] {
                   cones.update(1, {{"type", "baseDiameterHeightAndHalfAngle"}, {"baseDiameter", 20.0}, {"height", 50.0}, {"halfAngle", 45.0}});
                 }),
                 "closes before its height"));

  Document balls = block();
  balls.add("sphere", {{"center", {20.0, 12.5, 20.0}}, {"diameter", 10.0}, {"boolean", "subtract"}});
  CHECK_THAT(volume(balls), WithinRel(blockVolume - 2.0 / 3.0 * pi * 125.0, 1e-9));
  CHECK(hasFace(balls, "sphere:3:surface"));
  balls.update(3, {{"center", {20.0, 12.5, 20.0}}, {"diameter", 10.0}, {"boolean", "intersect"}});
  CHECK_THAT(volume(balls), WithinRel(2.0 / 3.0 * pi * 125.0, 1e-9));
  checkSound(balls);
  balls.update(3, {{"center", {20.0, 12.5, 60.0}}, {"diameter", 10.0}});
  REQUIRE(balls.bodies().size() == 2);
  CHECK_THAT(volume(balls, "3"), WithinRel(4.0 / 3.0 * pi * 125.0, 1e-9));
  CHECK(bodyOf(balls, "3").stats().faces == 1);
  CHECK(contains(refusal([&] { balls.update(3, {{"center", {20.0, 12.5, 60.0}}, {"diameter", 10.0}, {"boolean", "subtract"}}); }),
                 "nothing would be removed"));
  CHECK(contains(refusal([&] { balls.update(3, {{"center", {0, 0, 0}}, {"diameter", -1.0}}); }), "positive diameter"));

  // The block of the first documents, with no origin and no boolean, is still a body of its own.
  Document old;
  old.add("block", {{"dx", 10.0}, {"dy", 20.0}, {"dz", 30.0}});
  CHECK_THAT(volume(old), WithinRel(6000.0, 1e-9));
  checkPoint(faceCentre(old, "box:1:xmax"), {10.0, 10.0, 15.0});
}

TEST_CASE("datum frames and planes offset from one another follow their references and expressions") {
  Document document;
  document.addExpression({"base", "20", "length"});
  document.addExpression({"turn", "90", "angle"});
  document.addExpression({"tilt", "30", "angle"});
  document.addExpression({"gap", "7", "length"});
  const auto frame = [&](std::uint32_t id, const char* key) { return infoOf(document, id)["frame"][key].get<std::array<double, 3>>(); };
  const auto along = [&](std::uint32_t id) {
    const auto o = frame(id, "origin");
    const auto n = frame(id, "normal");
    return o[0] * n[0] + o[1] * n[1] + o[2] * n[2];
  };

  document.add("datumCsys", {{"type", "offset"}, {"translation", {"base", 0.0, 0.0}}, {"rotation", {0.0, 0.0, 90.0}}});
  // Turned a quarter about its reference's X, then moved along its own Y, which is the reference's Z.
  document.add("datumCsys", {{"type", "offset"}, {"reference", {{"type", "feature"}, {"id", 1}}}, {"translation", {0.0, 5.0, 0.0}}, {"rotation", {"turn", 0.0, 0.0}}, {"order", "rotateTranslate"}});
  document.add("datumPlane", {{"type", "atDistance"}, {"plane", {{"type", "feature"}, {"id", 2}, {"plane", "XY"}}}, {"distance", 2.0}});
  document.add("datumPlane", {{"type", "atAngle"}, {"plane", datum("XY")}, {"axis", datum("Y")}, {"angle", "tilt"}, {"offset", "gap"}});
  checkPoint(frame(2, "origin"), {20.0, 0.0, 5.0});
  checkPoint(frame(2, "x"), {0.0, 1.0, 0.0});
  checkPoint(frame(2, "normal"), {1.0, 0.0, 0.0});
  checkPoint(frame(3, "normal"), {1.0, 0.0, 0.0});
  CHECK_THAT(along(3), WithinAbs(22.0, 1e-9));
  checkPoint(frame(4, "normal"), {0.5, 0.0, std::numbers::sqrt3 / 2.0});
  CHECK_THAT(along(4), WithinAbs(7.0, 1e-9));

  document.updateExpression("base", "30", "");
  document.updateExpression("turn", "0", "");
  document.updateExpression("tilt", "-60", "");
  document.updateExpression("gap", "-3", "");
  checkPoint(frame(2, "origin"), {25.0, 0.0, 0.0});
  checkPoint(frame(2, "normal"), {0.0, 0.0, 1.0});
  checkPoint(frame(3, "origin"), {25.0, 0.0, 2.0});
  checkPoint(frame(4, "normal"), {-std::numbers::sqrt3 / 2.0, 0.0, 0.5});
  CHECK_THAT(along(4), WithinAbs(-3.0, 1e-9));

  // Translated first, the same offsets move along the reference's axes.
  document.update(2, {{"type", "offset"}, {"reference", {{"type", "feature"}, {"id", 1}}}, {"translation", {0.0, 5.0, 0.0}}, {"rotation", {90.0, 0.0, 0.0}}});
  checkPoint(frame(2, "origin"), {25.0, 0.0, 0.0});
  checkPoint(frame(2, "normal"), {1.0, 0.0, 0.0});
  CHECK_THAT(along(3), WithinAbs(27.0, 1e-9));
  CHECK(contains(refusal([&] { document.update(2, {{"type", "offset"}, {"order", "sideways"}}); }), "unknown order"));
}

TEST_CASE("datum planes are built from planes, faces, axes and points, and say where they are") {
  Document document = block();
  const auto frameOf = [&](std::uint32_t id) { return infoOf(document, id)["frame"]; };
  const auto origin = [&](std::uint32_t id) { return frameOf(id)["origin"].get<std::array<double, 3>>(); };
  const auto normal = [&](std::uint32_t id) { return frameOf(id)["normal"].get<std::array<double, 3>>(); };

  // At a distance from a face: away from the solid when positive.
  document.add("datumPlane", {{"type", "atDistance"}, {"plane", faceRef("extrude:2:end")}, {"distance", 5.0}});
  checkPoint(origin(3), {0.0, 0.0, 25.0});
  checkPoint(normal(3), {0.0, 0.0, 1.0});
  document.update(3, {{"type", "atDistance"}, {"plane", datum("YZ")}, {"distance", -4.0}, {"reverse", true}});
  checkPoint(origin(3), {-4.0, 0.0, 0.0});
  checkPoint(normal(3), {-1.0, 0.0, 0.0});

  // At an angle about an axis: XY turned a quarter about X is the XZ plane.
  document.update(3, {{"type", "atAngle"}, {"plane", datum("XY")}, {"axis", datum("X")}, {"angle", 90.0}});
  checkPoint(normal(3), {0.0, -1.0, 0.0});
  CHECK(frameOf(3)["x"] == Json::array({1.0, 0.0, 0.0}));
  const std::string topRight = "edge(extrude:2:end|extrude:2:side:12)";
  document.update(3, {{"type", "atAngle"}, {"plane", faceRef("extrude:2:end")}, {"axis", {{"type", "edge"}, {"name", topRight}}}, {"angle", 45.0}});
  // It contains the edge it turns about.
  const auto n = normal(3);
  CHECK_THAT((origin(3)[0] - 40.0) * n[0] + (origin(3)[2] - 20.0) * n[2], WithinAbs(0.0, 1e-9));
  CHECK_THAT(std::abs(n[2]), WithinAbs(std::numbers::sqrt2 / 2.0, 1e-9));

  // Half-way between two opposite faces, or bisecting two that meet.
  document.update(3, {{"type", "bisector"}, {"plane", faceRef("extrude:2:side:14")}, {"plane2", faceRef("extrude:2:side:12")}});
  checkPoint(origin(3), {20.0, 0.0, 0.0});
  checkPoint(normal(3), {-1.0, 0.0, 0.0});
  document.update(3, {{"type", "bisector"}, {"plane", faceRef("extrude:2:end")}, {"plane2", faceRef("extrude:2:side:12")}});
  checkPoint(normal(3), {-std::numbers::sqrt2 / 2.0, 0.0, std::numbers::sqrt2 / 2.0});
  CHECK_THAT((origin(3)[0] - 40.0) * normal(3)[0] + (origin(3)[2] - 20.0) * normal(3)[2], WithinAbs(0.0, 1e-9));

  // Through three points, which may be vertices of the body.
  const std::string corner = "vertex(extrude:2:end|extrude:2:side:11|extrude:2:side:12)";
  document.update(3, {{"type", "threePoints"},
                      {"points", {{0.0, 0.0, 5.0}, {1.0, 0.0, 5.0}, {{"type", "vertex"}, {"name", corner}}}}});
  CHECK_THAT(std::abs(normal(3)[1]), WithinAbs(1.0, 1e-9));
  document.update(3, {{"type", "threePoints"}, {"points", {{0.0, 0.0, 5.0}, {1.0, 0.0, 5.0}, {0.0, 1.0, 5.0}}}});
  checkPoint(origin(3), {0.0, 0.0, 5.0});
  checkPoint(normal(3), {0.0, 0.0, 1.0});

  document.update(3, {{"type", "throughObject"}, {"object", faceRef("extrude:2:side:12")}});
  checkPoint(origin(3), {40.0, 0.0, 0.0});
  checkPoint(normal(3), {1.0, 0.0, 0.0});
  document.update(3, {{"type", "pointAndDirection"}, {"point", {1.0, 2.0, 3.0}}, {"direction", {0.0, 2.0, 0.0}}});
  checkPoint(origin(3), {0.0, 2.0, 0.0});
  document.update(3, {{"type", "xczc"}, {"distance", 7.0}});
  checkPoint(origin(3), {0.0, -7.0, 0.0});
  checkSound(document);

  CHECK(contains(refusal([&] { document.update(3, {{"type", "threePoints"}, {"points", {{0, 0, 0}, {1, 0, 0}, {2, 0, 0}}}}); }), "in line"));
  CHECK(contains(refusal([&] { document.update(3, {{"type", "atDistance"}, {"plane", faceRef("extrude:9:end")}}); }), "no longer exists"));
  CHECK(contains(refusal([&] { document.update(3, {{"type", "diagonal"}}); }), "unknown type of datum plane"));
}

TEST_CASE("a plane tangent to a cylinder touches it where an angle or a point says") {
  Document document;
  document.add("cylinder", {{"point", {5.0, 0.0, 0.0}}, {"diameter", 20.0}, {"height", 30.0}});
  document.add("datumPlane", {{"type", "tangent"}, {"face", faceRef("cylinder:1:wall")}});
  const auto frame = [&] { return infoOf(document, 2)["frame"]; };
  checkPoint(frame()["normal"].get<std::array<double, 3>>(), {1.0, 0.0, 0.0});
  checkPoint(frame()["origin"].get<std::array<double, 3>>(), {15.0, 0.0, 0.0});
  document.update(2, {{"type", "tangent"}, {"face", faceRef("cylinder:1:wall")}, {"angle", 90.0}});
  checkPoint(frame()["normal"].get<std::array<double, 3>>(), {0.0, 1.0, 0.0});
  checkPoint(frame()["origin"].get<std::array<double, 3>>(), {0.0, 10.0, 0.0});
  document.update(2, {{"type", "tangent"}, {"face", faceRef("cylinder:1:wall")}, {"point", {5.0, -50.0, 3.0}}});
  checkPoint(frame()["origin"].get<std::array<double, 3>>(), {0.0, -10.0, 0.0});

  // A flat on the cylinder, cut from a sketch on the tangent plane.
  document.add("sketch", rectangle(featureRef(2), -5.0, 10.0, 15.0, 20.0));
  document.add("extrude", {{"sketch", 3}, {"end", 2.0}, {"direction", "reversed"}, {"boolean", "subtract"}});
  const double flat = pi * 100.0 * 30.0 - volume(document);
  const double segment = 100.0 * std::acos(0.8) - 8.0 * 6.0;
  CHECK_THAT(flat, WithinRel(segment * 10.0, 1e-9));
  checkSound(document);
  CHECK(contains(refusal([&] { document.update(2, {{"type", "tangent"}, {"face", faceRef("cylinder:1:end")}}); }), "cylindrical face"));
  CHECK(contains(refusal([&] { document.update(2, {{"type", "tangent"}, {"face", faceRef("cylinder:1:wall")}, {"point", {5.0, 0.0, 9.0}}}); }),
                 "on the axis of the cylinder"));
}

TEST_CASE("a sketch on a datum plane feature works like one on a fixed datum and follows the plane") {
  Document document = block();
  document.add("datumPlane", {{"type", "atDistance"}, {"plane", faceRef("extrude:2:end")}, {"distance", 10.0}});
  document.add("sketch", rectangle(featureRef(3), 0.0, 0.0, 10.0, 10.0));
  CHECK(infoOf(document, 4)["frame"]["origin"] == Json::array({0.0, 0.0, 30.0}));
  CHECK(document.resolvePlane(featureRef(3))["frame"]["origin"] == Json::array({0.0, 0.0, 30.0}));
  document.add("extrude", {{"sketch", 4}, {"end", 5.0}});
  REQUIRE(document.bodies().size() == 2);
  checkPoint(faceCentre(bodyOf(document, "5"), "extrude:5:end"), {5.0, 5.0, 35.0});
  checkSound(document);

  // The block gets taller: the plane, the sketch and the extrusion go up with it.
  document.update(2, {{"sketch", 1}, {"end", 26.0}});
  checkPoint(faceCentre(bodyOf(document, "5"), "extrude:5:end"), {5.0, 5.0, 41.0});
  const auto needs = [&](std::size_t index) { return document.state()["features"][index]["dependsOn"]; };
  CHECK(needs(2) == Json::array({2}));
  CHECK(needs(3) == Json::array({3}));
  CHECK(needs(4) == Json::array({4}));

  // Without the plane, the sketch and what is built on it fail in plain words.
  document.setSuppressed(3, true);
  CHECK(contains(errorOf(document, 4), "the datum plane it refers to is missing or suppressed"));
  CHECK(contains(errorOf(document, 5), "its sketch is missing or suppressed"));
  CHECK(document.bodies().size() == 1);
  document.setSuppressed(3, false);
  CHECK(document.bodies().size() == 2);
}

TEST_CASE("datum axes and coordinate systems are references for revolutions, sketches and directions") {
  Document document = block();
  const auto axisOf = [&](std::uint32_t id) { return infoOf(document, id)["axis"]; };
  document.add("datumAxis", {{"type", "twoPoints"}, {"points", {{1.0, 2.0, 3.0}, {1.0, 2.0, 9.0}}}});
  checkPoint(axisOf(3)["point"].get<std::array<double, 3>>(), {1.0, 2.0, 3.0});
  checkPoint(axisOf(3)["direction"].get<std::array<double, 3>>(), {0.0, 0.0, 1.0});
  document.update(3, {{"type", "intersection"}, {"plane", faceRef("extrude:2:end")}, {"plane2", faceRef("extrude:2:side:12")}});
  checkPoint(axisOf(3)["direction"].get<std::array<double, 3>>(), {0.0, 1.0, 0.0});
  CHECK_THAT(axisOf(3)["point"][0].get<double>(), WithinAbs(40.0, 1e-9));
  CHECK_THAT(axisOf(3)["point"][2].get<double>(), WithinAbs(20.0, 1e-9));
  document.update(3, {{"type", "curveFaceAxis"}, {"object", {{"type", "edge"}, {"name", "edge(extrude:2:side:11|extrude:2:side:12)"}}}});
  CHECK_THAT(std::abs(axisOf(3)["direction"][2].get<double>()), WithinAbs(1.0, 1e-9));
  document.update(3, {{"type", "pointAndDirection"}, {"point", {50.0, 0.0, 0.0}}, {"direction", datum("Y")}, {"reverse", true}});
  checkPoint(axisOf(3)["direction"].get<std::array<double, 3>>(), {0.0, -1.0, 0.0});
  document.update(3, {{"type", "pointAndDirection"}, {"point", {50.0, 0.0, 0.0}}, {"direction", datum("Y")}});

  // The block turned half-way round the axis: a new body twice as far.
  document.add("revolve", {{"sketch", 1}, {"axis", featureRef(3)}, {"end", 180.0}});
  REQUIRE(document.bodies().size() == 2);
  CHECK_THAT(volume(document, "4"), WithinRel(pi * (2500.0 - 100.0) * depth / 2.0, 1e-9));
  document.update(3, {{"type", "pointAndDirection"}, {"point", {60.0, 0.0, 0.0}}, {"direction", datum("Y")}});
  CHECK_THAT(volume(document, "4"), WithinRel(pi * (3600.0 - 400.0) * depth / 2.0, 1e-9));
  checkSound(document);
  CHECK(contains(refusal([&] { document.update(3, {{"type", "twoPoints"}, {"points", {{1, 1, 1}, {1, 1, 1}}}}); }), "the same"));
  CHECK(contains(refusal([&] { document.update(3, {{"type", "intersection"}, {"plane", datum("XY")}, {"plane2", faceRef("extrude:2:end")}}); }),
                 "parallel"));
  CHECK(contains(refusal([&] { document.update(3, {{"type", "curveFaceAxis"}, {"object", faceRef("extrude:2:end")}}); }), "no axis"));

  // A coordinate system offset from the absolute one, and one offset from it.
  Document systems;
  systems.add("datumCsys", {{"type", "offset"}, {"translation", {10.0, 0.0, 5.0}}, {"rotation", {0.0, 0.0, 90.0}}});
  const auto first = infoOf(systems, 1)["frame"];
  checkPoint(first["origin"].get<std::array<double, 3>>(), {10.0, 0.0, 5.0});
  checkPoint(first["x"].get<std::array<double, 3>>(), {0.0, 1.0, 0.0});
  checkPoint(first["y"].get<std::array<double, 3>>(), {-1.0, 0.0, 0.0});
  systems.add("datumCsys", {{"reference", featureRef(1)}, {"translation", {3.0, 0.0, 0.0}}});
  checkPoint(infoOf(systems, 2)["frame"]["origin"].get<std::array<double, 3>>(), {10.0, 3.0, 5.0});
  // A sketch on its XY plane uses its axes; an extrusion follows its Z.
  Json onSystem = featureRef(2);
  onSystem["plane"] = "XY";
  systems.add("sketch", rectangle(onSystem, 0.0, 0.0, 4.0, 2.0));
  systems.add("extrude", {{"sketch", 3}, {"end", 6.0}});
  CHECK_THAT(volume(systems), WithinRel(48.0, 1e-9));
  checkPoint(faceCentre(systems, "extrude:4:end"), {9.0, 5.0, 11.0});
  systems.update(1, {{"type", "offset"}, {"translation", {0.0, 0.0, 0.0}}});
  checkPoint(faceCentre(systems, "extrude:4:end"), {5.0, 1.0, 6.0});
  checkSound(systems);
  systems.setSuppressed(1, true);
  CHECK(contains(errorOf(systems, 2), "the coordinate system it is offset from is missing or suppressed"));
}

TEST_CASE("the axis of a face of revolution or of a circular edge is measured to points, planes and other axes") {
  Document document;
  document.add("cylinder", {{"diameter", 10.0}, {"height", 20.0}});
  document.add("cylinder", {{"point", {30.0, 0.0, 0.0}}, {"diameter", 10.0}, {"height", 20.0}, {"boolean", "none"}});
  document.add("cylinder", {{"axis", datum("X")}, {"point", {0.0, 25.0, 40.0}}, {"diameter", 10.0}, {"height", 20.0}, {"boolean", "none"}});
  document.add("cylinder", {{"axis", {1.0, 0.0, 1.0}}, {"point", {60.0, 0.0, 0.0}}, {"diameter", 10.0}, {"height", 10.0}, {"boolean", "none"}});
  document.add("sphere", {{"center", {-30.0, 0.0, 50.0}}, {"diameter", 10.0}, {"boolean", "none"}});
  const auto axisOf = [](const std::string& face) { return Json{{"type", "axis"}, {"of", faceRef(face)}}; };
  const auto distance = [&](const Json& a, const Json& b) { return document.measure("distance", {{"a", a}, {"b", b}})["distance"].get<double>(); };
  const auto angle = [&](const Json& a, const Json& b) { return document.measure("angle", {{"a", a}, {"b", b}})["angle"].get<double>(); };

  const Json found = document.measure("axis", {{"entity", faceRef("cylinder:2:wall")}});
  CHECK_THAT(found["point"][0].get<double>(), WithinAbs(30.0, 1e-9));
  CHECK_THAT(found["point"][1].get<double>(), WithinAbs(0.0, 1e-9));
  CHECK_THAT(std::abs(found["direction"][2].get<double>()), WithinAbs(1.0, 1e-12));

  // Parallel axes: the distance between them; crossing ones: the shortest distance, and their angle.
  CHECK_THAT(distance(axisOf("cylinder:1:wall"), axisOf("cylinder:2:wall")), WithinAbs(30.0, 1e-9));
  CHECK_THAT(angle(axisOf("cylinder:1:wall"), axisOf("cylinder:2:wall")), WithinAbs(0.0, 1e-9));
  CHECK_THAT(distance(axisOf("cylinder:1:wall"), axisOf("cylinder:3:wall")), WithinAbs(25.0, 1e-9));
  CHECK_THAT(angle(axisOf("cylinder:1:wall"), axisOf("cylinder:3:wall")), WithinAbs(90.0, 1e-9));
  CHECK_THAT(angle(axisOf("cylinder:4:wall"), datum("XY")), WithinAbs(45.0, 1e-9));
  CHECK_THAT(angle(axisOf("cylinder:4:wall"), axisOf("cylinder:1:wall")), WithinAbs(45.0, 1e-9));

  // A point, a face and a planar face, each to an axis.
  CHECK_THAT(distance(Json{{"type", "point"}, {"at", {0.0, 12.0, 100.0}}}, axisOf("cylinder:2:wall")), WithinAbs(std::hypot(30.0, 12.0), 1e-9));
  CHECK_THAT(distance(faceRef("cylinder:2:wall"), axisOf("cylinder:1:wall")), WithinAbs(25.0, 1e-7));
  CHECK_THAT(distance(faceRef("cylinder:3:start"), axisOf("cylinder:1:wall")), WithinAbs(20.0, 1e-7));
  // A sphere gives its centre.
  CHECK_THAT(distance(axisOf("sphere:5:surface"), axisOf("cylinder:1:wall")), WithinAbs(30.0, 1e-9));

  Document single;
  single.add("cylinder", {{"point", {5.0, 0.0, 0.0}}, {"diameter", 10.0}, {"height", 20.0}});
  REQUIRE(single.solid() != nullptr);
  const Json rim = {{"type", "axis"}, {"of", {{"type", "edge"}, {"name", edgeBetween(single, "cylinder:1:end", "cylinder:1:wall")}}}};
  CHECK_THAT(single.measure("distance", {{"a", rim}, {"b", datum("Z")}})["distance"].get<double>(), WithinAbs(5.0, 1e-9));
  CHECK_THAT(single.measure("angle", {{"a", rim}, {"b", faceRef("cylinder:1:end")}})["angle"].get<double>(), WithinAbs(0.0, 1e-9));
  CHECK(contains(refusal([&] { single.measure("axis", {{"entity", faceRef("cylinder:1:end")}}); }), "face of revolution"));
}

TEST_CASE("an extrusion stops at several faces of a body that together cross it") {
  // A block with a step 10 high on its right half, and a boss down onto the left top, the step's wall and the right top.
  Document document = block();
  document.add("datumPlane", {{"type", "xcyc"}, {"distance", 20.0}});
  document.add("sketch", rectangle(featureRef(3), 20.0, 0.0, width, depth));
  document.add("extrude", {{"sketch", 4}, {"end", 10.0}, {"boolean", "unite"}});
  const double stepped = width * depth * height + 20.0 * depth * 10.0;
  CHECK_THAT(volume(document), WithinRel(stepped, 1e-9));
  document.add("datumPlane", {{"type", "xcyc"}, {"distance", 50.0}});
  document.add("sketch", rectangle(featureRef(6), 10.0, 5.0, 30.0, 20.0));
  const Json wall = faceRef("extrude:5:side:14");
  Json down = {{"sketch", 7},
               {"direction", "reversed"},
               {"end", {{"type", "untilSelected"}, {"faces", {faceRef("extrude:2:end"), wall, faceRef("extrude:5:end")}}}},
               {"boolean", "unite"}};
  document.add("extrude", down);
  {
    const auto stats = document.solid()->stats();
    CHECK_THAT(stats.volume, WithinRel(stepped + 10.0 * 15.0 * 30.0 + 10.0 * 15.0 * 20.0, 1e-9));
    CHECK_THAT(stats.area, WithinRel(7100.0, 1e-9));
    CHECK(stats.faces == 14);
    CHECK(stats.edges == 36);
    CHECK(stats.valid);
  }
  checkSound(document);

  // Without the wall the two tops leave the sweep whole beside the step.
  Json beside = down;
  beside["end"]["faces"] = {faceRef("extrude:2:end"), faceRef("extrude:5:end")};
  CHECK(contains(refusal([&] { document.update(8, beside); }), "together they must cross it"));
}

TEST_CASE("slots cut across the seams of a turned flange split no edge where a seam ends") {
  // A flange turned about Z: 30 in radius, chamfered 1 at the top, with a counterbore 20 across and 2 deep.
  // Two slots 1 wide and 1 deep from the top, their inner corners on the bore, their end tangent to the rim.
  const double ri = 20.0;
  const double ro = 30.0;
  const double c = 1.0;
  const double a = 0.5;
  const double li = std::sqrt(ri * ri - a * a);
  Document document;
  Json outline = emptySketch(datum("XZ"));
  outline["entities"] = {point(1, 0.0, -10.0), point(2, ro, -10.0), point(3, ro, -c), point(4, ro - c, 0.0), point(5, ri, 0.0),
                         point(6, ri, -2.0),   point(7, 0.0, -2.0), line(11, 1, 2),     line(12, 2, 3),         line(13, 3, 4),
                         line(14, 4, 5),        line(15, 5, 6),      line(16, 6, 7),      line(17, 7, 1)};
  document.add("sketch", outline);
  document.add("revolve", {{"sketch", 1}, {"axis", datum("Z")}});
  for (const double side : {1.0, -1.0}) {
    Json slots = emptySketch(datum("XY"));
    addRectangle(slots, 1, side * li, -a, side * ro, a);
    const auto sketch = document.add("sketch", slots);
    document.add("extrude", {{"sketch", sketch}, {"end", -c}, {"boolean", "subtract"}});
  }

  const double top = ro - c;
  const auto strip = [&](double r) { return a * std::sqrt(r * r - a * a) + r * r * std::asin(a / r); };
  const auto stripIntegral = [&](double r) {
    const double s = std::sqrt(r * r - a * a);
    return r * r * r / 3.0 * std::asin(a / r) + 2.0 * a / 3.0 * r * s - a * a * a / 3.0 * std::log(r + s);
  };
  const auto sideIntegral = [&](double r) {
    const double s = std::sqrt(r * r - a * a);
    return r * s / 2.0 - a * a / 2.0 * std::log(r + s);
  };
  const double removed = stripIntegral(ro) - stripIntegral(top) - c * strip(ri);
  const double sides = 2.0 * (sideIntegral(ro) - sideIntegral(top) - c * li);
  const double floors = strip(ro) - strip(ri);
  const double lostTop = strip(top) - strip(ri);
  const double lostCone = std::numbers::sqrt2 * (strip(ro) - strip(top));
  const double lostBore = 2.0 * c * ri * std::asin(a / ri);
  const double flange = pi * (ro * ro * (10.0 - c) + c / 3.0 * (ro * ro + ro * top + top * top) - ri * ri * 2.0);
  const double flangeArea = pi * ro * ro + 2.0 * pi * ro * (10.0 - c) + pi * (ro + top) * c * std::numbers::sqrt2 +
                            pi * (top * top - ri * ri) + 2.0 * pi * ri * 2.0 + pi * ri * ri;

  const kernel::Solid& solid = *document.solid();
  std::vector<std::uint32_t> seams;
  for (std::uint32_t id = 1; id <= solid.faceNames().size(); ++id) {
    for (const std::uint32_t seam : solid.seamsOf(id)) {
      seams.push_back(seam);
    }
  }
  std::sort(seams.begin(), seams.end());
  seams.erase(std::unique(seams.begin(), seams.end()), seams.end());
  std::string all;
  for (const auto& name : solid.edgeNames()) {
    all += name + "\n";
  }
  INFO("edges of the solid:\n" + all);
  const auto stats = solid.stats();
  CHECK(stats.valid);
  CHECK_THAT(stats.volume, WithinRel(flange - 2.0 * removed, 1e-9));
  CHECK_THAT(stats.area, WithinRel(flangeArea + 2.0 * (sides + floors - lostTop - lostCone - lostBore), 1e-9));
  // Bottom, rim, counterbore floor and bore; top and chamfer in two each; a floor and two sides to each slot.
  CHECK(stats.faces == 14);
  // Five circles, the two of the top cut in two and the one under the slots in four; nine edges to each slot.
  CHECK(stats.edges - static_cast<int>(seams.size()) == 28);
  checkSound(document);
}
