// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "modeling_support.hpp"

#include <catch2/matchers/catch_matchers_string.hpp>

#include <algorithm>
#include <cmath>
#include <functional>
#include <numbers>

using namespace support;

namespace {

const std::string topRight = "edge(extrude:2:end|extrude:2:side:12)";
const std::vector<std::string> sides = {"extrude:2:side:11", "extrude:2:side:12", "extrude:2:side:13", "extrude:2:side:14"};

// Two 10 mm cubes, the second shifted by 5 along X: bodies "1" and "2".
Document twoCubes() {
  Document document;
  document.add("block", {{"dx", 10.0}, {"dy", 10.0}, {"dz", 10.0}});
  document.add("block", {{"origin", {5.0, 0.0, 0.0}}, {"dx", 10.0}, {"dy", 10.0}, {"dz", 10.0}});
  return document;
}

// A slot 20 long between two half circles of radius 5: lines 11 and 13, arcs 12 and 14, all tangent.
Json stadium(double length) {
  Json sketch = emptySketch(datum("XY"));
  auto& entities = sketch["entities"];
  entities.push_back(point(1, 0.0, 0.0));
  entities.push_back(point(2, length, 0.0));
  entities.push_back(point(3, length, 10.0));
  entities.push_back(point(4, 0.0, 10.0));
  entities.push_back(point(5, length, 5.0));
  entities.push_back(point(6, 0.0, 5.0));
  entities.push_back(line(11, 1, 2));
  entities.push_back({{"id", 12}, {"type", "arc"}, {"center", 5}, {"p1", 2}, {"p2", 3}});
  entities.push_back(line(13, 3, 4));
  entities.push_back({{"id", 14}, {"type", "arc"}, {"center", 6}, {"p1", 4}, {"p2", 1}});
  return sketch;
}

// The block with one blind flat-bottomed hole, 6 across and 5 deep, at (8, 8) of its top: features 3 and 4.
Document drilled() {
  Document document = block();
  document.add("sketch", points(faceRef("extrude:2:end"), {{8.0, 8.0}}));
  document.add("hole", {{"sketch", 3}, {"diameter", 6.0}, {"depthLimit", "value"}, {"depth", 5.0}, {"tipAngle", 0.0}});
  return document;
}

constexpr double holeVolume = pi * 9.0 * 5.0;

Json linear(Json first, Json second = nullptr) {
  Json params = {{"features", {4}}, {"layout", "linear"}, {"direction1", std::move(first)}};
  if (!second.is_null()) {
    params["direction2"] = std::move(second);
  }
  return params;
}

double sectionOfBlend(double radius) { return radius * radius * (1.0 - pi / 4.0); }

}  // namespace

TEST_CASE("a part holds several bodies, each with its name, its measures and its share of the ids") {
  Document document = twoCubes();
  const Json state = document.state();
  REQUIRE(state["bodies"].size() == 2);
  CHECK(state["bodies"][0]["name"] == "1");
  CHECK(state["bodies"][1]["name"] == "2");
  CHECK(state["bodies"][1]["feature"] == 2);
  CHECK(state["bodies"][1]["firstFace"] == 7);
  CHECK(state["bodies"][1]["faceCount"] == 6);
  CHECK(state["bodies"][1]["firstEdge"] == 13);
  CHECK(state["bodies"][1]["firstVertex"] == 9);
  CHECK_THAT(state["bodies"][1]["stats"]["volume"].get<double>(), WithinRel(1000.0, 1e-9));
  // The measures of the part are the sums over its bodies.
  CHECK_THAT(state["stats"]["volume"].get<double>(), WithinRel(2000.0, 1e-9));
  CHECK(state["stats"]["faces"] == 12);

  const Json names = model::namesOf(document.bodies());
  REQUIRE(names["faces"].size() == 12);
  CHECK(names["faces"][0].get<std::string>().starts_with("box:1:"));
  CHECK(names["faces"][6].get<std::string>().starts_with("box:2:"));
  CHECK(names["edges"].size() == 24);
  CHECK(names["vertices"].size() == 16);

  const auto mesh = model::meshOf(document.bodies(), 0.1);
  CHECK(mesh.bodyRanges == std::vector<std::uint32_t>{1, 6, 1, 12, 7, 6, 13, 12});
  REQUIRE(mesh.faceRanges.size() == 36);
  CHECK(mesh.faceRanges[18] == 7);
  CHECK(mesh.faceRanges[19] == 36);
  CHECK(mesh.indices.size() == 72);
  CHECK(*std::max_element(mesh.indices.begin(), mesh.indices.end()) == 47);
  CHECK(mesh.edgeRanges[36] == 13);

  // An edge picked by id on the second body is stored by name, with its body.
  const auto local = bodyOf(document, "2").edgeByName("edge(box:2:xmax|box:2:zmax)");
  REQUIRE(local.has_value());
  document.add("edgeBlend", {{"edgeIds", {12 + local.value_or(0)}}, {"radius", 2.0}});
  const Json stored = document.state()["features"][2]["params"];
  CHECK(stored["edges"] == Json::array({"edge(box:2:xmax|box:2:zmax)"}));
  CHECK(stored["body"] == "2");
  CHECK_THAT(volume(document, "2"), WithinRel(1000.0 - sectionOfBlend(2.0) * 10.0, 1e-9));
  CHECK_THAT(volume(document, "1"), WithinRel(1000.0, 1e-9));
  CHECK(document.state()["features"][2]["dependsOn"] == Json::array({2}));
  checkSound(document);

  // Faces listed by id designate one body; the edges of a blend may be on several.
  CHECK(contains(refusal([&] { document.add("shell", {{"faceIds", {1, 7}}, {"thickness", 1.0}}); }), "not all on the same body"));
  CHECK(contains(refusal([&] { document.add("edgeBlend", {{"edgeIds", {99}}, {"radius", 1.0}}); }), "unknown edge 99"));
  // A feature that could apply to either body must say which.
  CHECK(contains(refusal([&] { document.add("scaleBody", {{"factor", 2.0}}); }), "say which one this applies to"));
  document.add("scaleBody", {{"body", 1}, {"factor", 2.0}});
  CHECK_THAT(volume(document, "1"), WithinRel(8000.0, 1e-9));
}

TEST_CASE("unite, subtract and intersect combine a target body with tool bodies") {
  Document document = twoCubes();
  document.add("unite", {{"target", "1"}, {"tools", {"2"}}});
  REQUIRE(document.bodies().size() == 1);
  CHECK(document.bodies().front().name == "1");
  CHECK_THAT(volume(document), WithinRel(1500.0, 1e-9));
  // Faces of the tool that continue faces of the target merge with them and take their names.
  CHECK(document.solid()->stats().faces == 6);
  CHECK(hasFace(document, "box:1:zmax"));
  CHECK(hasFace(document, "box:2:xmax"));
  CHECK(infoOf(document, 3)["target"] == "1");
  checkSound(document);

  document.remove(3);
  document.add("subtract", {{"target", 1}, {"tools", {2}}});
  CHECK_THAT(volume(document), WithinRel(500.0, 1e-9));
  CHECK(hasFace(document, "box:2:xmin"));
  CHECK(document.state()["features"][2]["params"]["tools"] == Json::array({"2"}));
  checkSound(document);

  document.update(4, {{"target", "1"}, {"tools", {"2"}}, {"keepTools", true}});
  CHECK(document.bodies().size() == 2);
  CHECK_THAT(volume(document, "1"), WithinRel(500.0, 1e-9));
  CHECK_THAT(volume(document, "2"), WithinRel(1000.0, 1e-9));

  document.remove(4);
  document.add("intersect", {{"target", "1"}, {"tools", {"2"}}, {"keepTarget", true}});
  REQUIRE(document.bodies().size() == 2);
  CHECK_THAT(volume(document, "1"), WithinRel(1000.0, 1e-9));
  CHECK_THAT(volume(document, "5"), WithinRel(500.0, 1e-9));
  checkSound(document);

  // The tool is moved away, then suppressed: the boolean fails cleanly each time and recovers.
  document.update(2, {{"origin", {30.0, 0.0, 0.0}}, {"dx", 10.0}, {"dy", 10.0}, {"dz", 10.0}});
  CHECK(contains(errorOf(document, 5), "nothing in common"));
  CHECK(document.bodies().size() == 2);
  document.setSuppressed(2, true);
  CHECK(contains(errorOf(document, 5), "a tool body no longer exists: 2"));
  document.setSuppressed(2, false);
  document.update(2, {{"origin", {5.0, 0.0, 0.0}}, {"dx", 10.0}, {"dy", 10.0}, {"dz", 10.0}});
  CHECK(errorOf(document, 5).empty());

  CHECK(contains(refusal([&] { document.add("unite", {{"target", "1"}, {"tools", {"1"}}}); }), "cannot be combined with itself"));
  CHECK(contains(refusal([&] { document.add("unite", {{"target", "9"}, {"tools", {"1"}}}); }), "the target body no longer exists"));
  CHECK(contains(refusal([&] { document.add("subtract", {{"target", "1"}, {"tools", Json::array()}}); }), "at least one tool body"));
}

TEST_CASE("an emboss body cuts the target around a tool grown by the clearance, with sharp corners") {
  Document document;
  document.add("block", {{"dx", 10.0}, {"dy", 10.0}, {"dz", 10.0}});
  document.add("block", {{"origin", {3.0, 4.0, 10.0}}, {"dx", 4.0}, {"dy", 2.0}, {"dz", 1.0}});
  document.add("embossBody", {{"target", "1"}, {"tools", {"2"}}, {"clearance", 0.5}});
  REQUIRE(document.bodies().size() == 1);
  const auto stats = bodyOf(document, "1").stats();
  // A pocket 5 by 3, 0.5 deep: four walls and a floor.
  CHECK_THAT(stats.volume, WithinRel(1000.0 - 5.0 * 3.0 * 0.5, 1e-9));
  CHECK_THAT(stats.area, WithinRel(600.0 + 2.0 * (5.0 + 3.0) * 0.5, 1e-9));
  CHECK(stats.faces == 11);
  CHECK(stats.edges == 24);
  CHECK(infoOf(document, 3)["target"] == "1");
  checkSound(document);

  document.update(3, {{"target", "1"}, {"tools", {"2"}}, {"clearance", 0.5}, {"keepTools", true}});
  REQUIRE(document.bodies().size() == 2);
  CHECK_THAT(volume(document, "2"), WithinRel(8.0, 1e-9));
  CHECK(contains(refusal([&] { document.update(3, {{"target", "1"}, {"tools", {"2"}}, {"clearance", -0.5}}); }), "cannot be negative"));
}

TEST_CASE("a tool kept by one subtraction cuts a second target, and survives the last") {
  Document document;
  document.add("block", {{"dx", 10.0}, {"dy", 10.0}, {"dz", 10.0}});
  document.add("block", {{"origin", {5.0, 0.0, 0.0}}, {"dx", 10.0}, {"dy", 10.0}, {"dz", 10.0}});
  document.add("block", {{"origin", {-5.0, 0.0, 0.0}}, {"dx", 10.0}, {"dy", 10.0}, {"dz", 10.0}});
  document.add("subtract", {{"target", "2"}, {"tools", {"1"}}, {"keepTools", true}});
  document.add("subtract", {{"target", "3"}, {"tools", {"1"}}, {"keepTools", true}});
  REQUIRE(document.bodies().size() == 3);
  CHECK_THAT(volume(document, "1"), WithinRel(1000.0, 1e-9));
  CHECK_THAT(volume(document, "2"), WithinRel(500.0, 1e-9));
  CHECK_THAT(volume(document, "3"), WithinRel(500.0, 1e-9));
  for (const std::string name : {"1", "2", "3"}) {
    const auto stats = bodyOf(document, name).stats();
    CHECK(stats.faces == 6);
    CHECK(stats.edges == 12);
  }
  checkSound(document);
}

TEST_CASE("a feature finds its target among several bodies, or asks which") {
  Document document = twoCubes();
  document.update(2, {{"origin", {30.0, 0.0, 0.0}}, {"dx", 10.0}, {"dy", 10.0}, {"dz", 10.0}});
  // A sketch on a face of the second cube: what is cut from it is cut from that body.
  document.add("sketch", circle({{"type", "face"}, {"name", "box:2:zmax"}}, 35.0, 5.0, 2.0));
  document.add("extrude", {{"sketch", 3}, {"end", -4.0}, {"boolean", "subtract"}});
  CHECK(infoOf(document, 4)["target"] == "2");
  CHECK_THAT(volume(document, "2"), WithinRel(1000.0 - pi * 4.0 * 4.0, 1e-9));
  CHECK_THAT(volume(document, "1"), WithinRel(1000.0, 1e-9));

  // A sketch on a datum plane: the only body the tool meets.
  document.add("sketch", circle(datum("XY"), 5.0, 5.0, 2.0));
  document.add("extrude", {{"sketch", 5}, {"end", 4.0}, {"boolean", "subtract"}});
  CHECK(infoOf(document, 6)["target"] == "1");
  // It meets both: the target must be named.
  document.update(5, rectangle(datum("XY"), 5.0, 2.0, 35.0, 8.0));
  CHECK(contains(errorOf(document, 6), "say which one is the target"));
  document.update(6, {{"sketch", 5}, {"end", 4.0}, {"boolean", "subtract"}, {"target", "2"}});
  CHECK_THAT(volume(document, "1"), WithinRel(1000.0, 1e-9));
  CHECK_THAT(volume(document, "2"), WithinRel(1000.0 - pi * 16.0 - 5.0 * 6.0 * 4.0, 1e-9));
  checkSound(document);
  CHECK(contains(refusal([&] { document.update(6, {{"sketch", 5}, {"end", 4.0}, {"boolean", "subtract"}, {"target", "7"}}); }),
                 "the body it was applied to no longer exists"));
  // The second cube goes: what was cut from it has lost its body and says so.
  document.setSuppressed(2, true);
  CHECK(contains(errorOf(document, 6), "the body it was applied to no longer exists"));
  CHECK(contains(errorOf(document, 3), "the face it was drawn on no longer exists: box:2:zmax"));
  CHECK_THAT(volume(document, "1"), WithinRel(1000.0, 1e-9));
}

TEST_CASE("an edge blend holds several sets of edges, each with its radius") {
  Document document = block();
  const std::string frontRight = "edge(extrude:2:side:11|extrude:2:side:12)";
  const std::string backLeft = "edge(extrude:2:side:13|extrude:2:side:14)";
  document.add("edgeBlend", {{"sets", {{{"edges", {frontRight}}, {"radius", 2.0}}, {{"edges", {backLeft}}, {"radius", 3.0}}}}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - (sectionOfBlend(2.0) + sectionOfBlend(3.0)) * height, 1e-9));
  CHECK(document.solid()->stats().faces == 8);
  CHECK(hasFace(document, "fillet:3:" + frontRight));
  CHECK(hasFace(document, "fillet:3:" + backLeft));
  CHECK(infoOf(document, 3)["values"]["sets.1.radius"] == 3.0);
  const auto wide = document.solid()->faceByName("fillet:3:" + backLeft);
  CHECK_THAT(document.solid()->faceGeometry(wide.value_or(0)).radius, WithinRel(3.0, 1e-9));
  checkSound(document);

  document.update(1, rectangle(datum("XY"), 0.0, 0.0, 60.0, 30.0));
  CHECK(errorOf(document, 3).empty());
  CHECK_THAT(volume(document), WithinRel(60.0 * 30.0 * height - (sectionOfBlend(2.0) + sectionOfBlend(3.0)) * height, 1e-9));

  CHECK(contains(refusal([&] {
                   document.update(3, {{"sets", {{{"edges", {frontRight}}, {"radius", 2.0}}, {{"edges", {backLeft}}, {"radius", 0.0}}}}});
                 }),
                 "strictly positive"));
  CHECK(contains(refusal([&] { document.update(3, {{"sets", {{{"edges", {"edge(nowhere)"}}, {"radius", 2.0}}}}}); }),
                 "an edge it was applied to no longer exists: edge(nowhere)"));
  CHECK(contains(refusal([&] { document.update(3, {{"sets", {{{"edges", {frontRight}}, {"radius", 200.0}}}}}); }), "could not be built"));
}

TEST_CASE("a blend runs along the whole chain of edges tangent to the one picked, found again at each replay") {
  Document document;
  document.add("sketch", stadium(20.0));
  document.add("extrude", {{"sketch", 1}, {"end", 8.0}});
  CHECK_THAT(volume(document), WithinRel((200.0 + pi * 25.0) * 8.0, 1e-9));
  const double r = 2.0;
  document.add("edgeBlend", {{"edges", {"edge(extrude:2:end|extrude:2:side:11)"}}, {"radius", r}});
  // Along the two lines the blend removes its section times their length; round the
  // two half circles, its section turned about their centres (Pappus).
  const double inward = r * (5.0 / 6.0 - pi / 4.0) / (1.0 - pi / 4.0);
  const auto removed = [&](double straight) { return sectionOfBlend(r) * (2.0 * straight + 2.0 * pi * (5.0 - inward)); };
  CHECK_THAT((200.0 + pi * 25.0) * 8.0 - volume(document), WithinRel(removed(20.0), 1e-6));
  CHECK(document.solid()->stats().faces == 10);
  CHECK(infoOf(document, 3)["edges"].size() == 4);
  for (const char* side : {"11", "12", "13", "14"}) {
    CHECK(hasFace(document, std::string("fillet:3:edge(extrude:2:end|extrude:2:side:") + side + ")"));
  }
  checkSound(document);

  // The slot gets longer: the chain is the same and the blend follows.
  document.update(1, stadium(35.0));
  CHECK(errorOf(document, 3).empty());
  CHECK_THAT((350.0 + pi * 25.0) * 8.0 - volume(document), WithinRel(removed(35.0), 1e-6));

  // A chamfer follows the same chain.
  document.update(3, {{"edges", {"edge(extrude:2:end|extrude:2:side:11)"}}, {"radius", 1.0}});
  document.add("chamfer", {{"edges", {"edge(extrude:2:side:11|extrude:2:start)"}}, {"distance", 1.0}});
  CHECK(infoOf(document, 4)["edges"].size() == 4);
  CHECK(document.solid()->stats().faces == 14);
  checkSound(document);
}

TEST_CASE("a chamfer is symmetric, asymmetric, or an offset and an angle") {
  Document document = block();
  document.add("chamfer", {{"edges", {topRight}}, {"crossSection", "asymmetric"}, {"distance", 2.0}, {"distance2", 4.0}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - 0.5 * 2.0 * 4.0 * depth, 1e-9));
  CHECK(document.solid()->stats().faces == 7);
  // The first distance is on the face whose name sorts first: the top.
  checkPoint(faceCentre(document, "chamfer:3:" + topRight), {39.0, 12.5, 18.0});
  checkSound(document);
  document.update(3, {{"edges", {topRight}}, {"crossSection", "asymmetric"}, {"distance", 2.0}, {"distance2", 4.0}, {"reverse", true}});
  checkPoint(faceCentre(document, "chamfer:3:" + topRight), {38.0, 12.5, 19.0});

  document.update(3, {{"edges", {topRight}}, {"crossSection", "offsetAndAngle"}, {"distance", 2.0}, {"angle", 60.0}});
  const double other = 2.0 * std::tan(60.0 * pi / 180.0);
  CHECK_THAT(volume(document), WithinRel(blockVolume - 0.5 * 2.0 * other * depth, 1e-9));
  checkPoint(faceCentre(document, "chamfer:3:" + topRight), {39.0, 12.5, 20.0 - other / 2.0});
  CHECK(infoOf(document, 3)["values"]["angle"] == 60.0);

  document.update(3, {{"edges", {topRight}}, {"crossSection", "symmetric"}, {"distance", 2.0}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - 2.0 * depth, 1e-9));
  document.update(1, rectangle(datum("XY"), 0.0, 0.0, 50.0, 30.0));
  CHECK_THAT(volume(document), WithinRel(50.0 * 30.0 * height - 2.0 * 30.0, 1e-9));
  checkSound(document);

  CHECK(contains(refusal([&] { document.update(3, {{"edges", {topRight}}, {"crossSection", "offsetAndAngle"}, {"distance", 2.0}, {"angle", 90.0}}); }),
                 "between 0 and 90"));
  CHECK(contains(refusal([&] { document.update(3, {{"edges", {topRight}}, {"crossSection", "asymmetric"}, {"distance", 2.0}}); }),
                 "distance2 is missing"));
  CHECK(contains(refusal([&] { document.update(3, {{"edges", {topRight}}, {"crossSection", "round"}, {"distance", 2.0}}); }),
                 "unknown cross section"));
}

TEST_CASE("a linear pattern repeats a hole along one or two directions, by count, pitch and span") {
  Document document = drilled();
  const Json alongX = {{"direction", datum("X")}, {"count", 3}, {"pitch", 12.0}};
  const Json alongY = {{"direction", datum("Y")}, {"count", 2}, {"pitch", 8.0}};
  document.add("pattern", linear(alongX, alongY));
  CHECK_THAT(volume(document), WithinRel(blockVolume - 6.0 * holeVolume, 1e-9));
  CHECK(document.solid()->stats().faces == 6 + 12);
  CHECK(infoOf(document, 5)["instances"] == 5);
  // Each instance has its own names, which say where it is in the pattern.
  checkPoint(faceCentre(document, "pattern:5:2,1:hole:4:1:end"), {32.0, 16.0, 15.0});
  checkPoint(faceCentre(document, "pattern:5:0,1:hole:4:1:end"), {8.0, 16.0, 15.0});
  CHECK(hasFace(document, "hole:4:1:wall"));
  CHECK(document.state()["features"][4]["dependsOn"] == Json::array({4}));
  checkSound(document);

  // A blend on the rim of one instance holds when the pitch changes.
  const std::string rim = "edge(extrude:2:end|pattern:5:1,0:hole:4:1:wall)";
  document.add("chamfer", {{"edges", {rim}}, {"distance", 0.5}});
  const double chamfered = volume(document);
  document.update(5, linear({{"direction", datum("X")}, {"count", 3}, {"pitch", 10.0}}, alongY));
  CHECK(errorOf(document, 6).empty());
  CHECK_THAT(volume(document), WithinRel(chamfered, 1e-9));
  document.remove(6);

  document.update(5, linear({{"direction", datum("X")}, {"spacing", "countAndSpan"}, {"count", 3}, {"span", 24.0}}));
  CHECK_THAT(volume(document), WithinRel(blockVolume - 3.0 * holeVolume, 1e-9));
  checkPoint(faceCentre(document, "pattern:5:2,0:hole:4:1:end"), {32.0, 8.0, 15.0});
  document.update(5, linear({{"direction", datum("X")}, {"spacing", "pitchAndSpan"}, {"pitch", 12.0}, {"span", 30.0}}));
  CHECK_THAT(volume(document), WithinRel(blockVolume - 3.0 * holeVolume, 1e-9));

  // An instance is left out; the others keep their names.
  Json sparse = linear(alongX, alongY);
  sparse["suppressed"] = {{1, 1}};
  document.update(5, sparse);
  CHECK_THAT(volume(document), WithinRel(blockVolume - 5.0 * holeVolume, 1e-9));
  CHECK(!hasFace(*document.solid(), "pattern:5:1,1:hole:4:1:end"));
  checkPoint(faceCentre(document, "pattern:5:2,1:hole:4:1:end"), {32.0, 16.0, 15.0});

  // On both sides of the original.
  document.update(3, points(faceRef("extrude:2:end"), {{20.0, 8.0}}));
  document.update(5, linear({{"direction", datum("X")}, {"count", 2}, {"pitch", 12.0}, {"symmetric", true}}));
  CHECK_THAT(volume(document), WithinRel(blockVolume - 3.0 * holeVolume, 1e-9));
  checkPoint(faceCentre(document, "pattern:5:-1,0:hole:4:1:end"), {8.0, 8.0, 15.0});
  checkSound(document);

  // A list of pitches: each separates two neighbours in turn, the list repeated up to the count.
  document.update(5, linear({{"direction", datum("X")}, {"spacing", "list"}, {"count", 3}, {"pitches", {7.0, 9.0}}}));
  CHECK_THAT(volume(document), WithinRel(blockVolume - 3.0 * holeVolume, 1e-9));
  CHECK(document.solid()->stats().faces == 6 + 6);
  checkPoint(faceCentre(document, "pattern:5:1,0:hole:4:1:end"), {27.0, 8.0, 15.0});
  checkPoint(faceCentre(document, "pattern:5:2,0:hole:4:1:end"), {36.0, 8.0, 15.0});
  CHECK(contains(refusal([&] { document.update(5, linear({{"direction", datum("X")}, {"spacing", "list"}, {"count", 3}})); }), "pitches"));
  CHECK(contains(refusal([&] { document.update(5, linear({{"direction", datum("X")}, {"spacing", "list"}, {"count", 3}, {"pitches", {0.0}}})); }), "same place"));

  // The hole changes: every instance changes.
  document.update(4, {{"sketch", 3}, {"diameter", 4.0}, {"depthLimit", "value"}, {"depth", 5.0}, {"tipAngle", 0.0}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - 3.0 * pi * 4.0 * 5.0, 1e-9));

  // An instance that falls off the body is left out and reported; the others are made.
  document.update(5, linear({{"direction", datum("X")}, {"count", 3}, {"pitch", 12.0}}));
  CHECK(infoOf(document, 5)["failed"][0]["instance"] == "2,0");
  CHECK_THAT(volume(document), WithinRel(blockVolume - 2.0 * pi * 4.0 * 5.0, 1e-9));
  checkSound(document);
  document.undo();
  CHECK(contains(refusal([&] { document.update(5, linear({{"direction", datum("X")}, {"count", 1}, {"pitch", 12.0}})); }),
                 "no instance besides the original"));
  CHECK(contains(refusal([&] { document.update(5, linear({{"direction", datum("X")}, {"count", 2.5}, {"pitch", 12.0}})); }), "whole number"));
  CHECK(contains(refusal([&] { document.update(5, linear({{"direction", datum("X")}, {"count", 3}, {"pitch", 0.0}})); }), "same place"));
  CHECK_THAT(volume(document), WithinRel(blockVolume - 3.0 * pi * 4.0 * 5.0, 1e-9));

  // Without its hole the pattern has nothing to repeat.
  document.setSuppressed(4, true);
  CHECK(contains(errorOf(document, 5), "feature 4 cannot be repeated"));
  CHECK_THAT(volume(document), WithinRel(blockVolume, 1e-9));
  document.setSuppressed(4, false);
  CHECK(errorOf(document, 5).empty());
  document.add("edgeBlend", {{"edges", {topRight}}, {"radius", 1.0}});
  CHECK(contains(refusal([&] { document.add("pattern", {{"features", {7}}, {"layout", "linear"}, {"direction1", alongX}}); }),
                 "does not add or remove material"));
}

TEST_CASE("a circular pattern repeats features about an axis, and a pattern of a body makes bodies") {
  Document document;
  document.add("cylinder", {{"diameter", 60.0}, {"height", 10.0}});
  document.add("sketch", points(faceRef("cylinder:1:end"), {{20.0, 0.0}}));
  document.add("hole", {{"sketch", 2}, {"diameter", 6.0}, {"depthLimit", "throughBody"}});
  const double disc = pi * 900.0 * 10.0;
  const double through = pi * 9.0 * 10.0;
  const auto circular = [](Json angular) { return Json{{"features", {3}}, {"layout", "circular"}, {"axis", datum("Z")}, {"angular", std::move(angular)}}; };
  // Round a full circle the span is divided by the count: the last does not land on the first.
  document.add("pattern", circular({{"spacing", "countAndSpan"}, {"count", 6}, {"span", 360.0}}));
  CHECK_THAT(volume(document), WithinRel(disc - 6.0 * through, 1e-9));
  CHECK(document.solid()->stats().faces == 3 + 6);
  const auto third = faceCentre(document, "pattern:4:2,0:hole:3:1:wall");
  CHECK_THAT(third[0], WithinAbs(20.0 * std::cos(120.0 * pi / 180.0), 1e-6));
  CHECK_THAT(third[1], WithinAbs(20.0 * std::sin(120.0 * pi / 180.0), 1e-6));
  checkSound(document);

  document.update(4, circular({{"count", 3}, {"pitch", 90.0}}));
  CHECK_THAT(volume(document), WithinRel(disc - 3.0 * through, 1e-9));
  checkPoint(faceCentre(document, "pattern:4:2,0:hole:3:1:wall"), {-20.0, 0.0, 5.0}, 1e-6);
  document.update(4, circular({{"spacing", "pitchAndSpan"}, {"pitch", 120.0}, {"span", 360.0}}));
  CHECK_THAT(volume(document), WithinRel(disc - 3.0 * through, 1e-9));
  // The disc is turned into a bigger one: the holes are still through.
  document.update(1, {{"diameter", 80.0}, {"height", 14.0}});
  CHECK_THAT(volume(document), WithinRel(pi * 1600.0 * 14.0 - 3.0 * pi * 9.0 * 14.0, 1e-9));
  CHECK(contains(refusal([&] { document.update(4, circular({{"count", 3}, {"pitch", 0.0}})); }), "same place"));
  CHECK(contains(refusal([&] { document.update(4, {{"features", {3}}, {"layout", "helix"}}); }), "unknown layout"));

  Document bodies;
  bodies.add("block", {{"dx", 5.0}, {"dy", 5.0}, {"dz", 5.0}});
  bodies.add("pattern", {{"features", {1}}, {"layout", "linear"}, {"direction1", {{"direction", datum("X")}, {"count", 3}, {"pitch", 10.0}}}});
  REQUIRE(bodies.bodies().size() == 3);
  CHECK(bodies.bodies()[2].name == "2:2,0");
  checkPoint(faceCentre(bodyOf(bodies, "2:2,0"), "pattern:2:2,0:box:1:xmin"), {20.0, 2.5, 2.5});
  // A boss united with one of the copies, by the name of that body.
  bodies.add("block", {{"origin", {10.0, 0.0, 5.0}}, {"dx", 5.0}, {"dy", 5.0}, {"dz", 3.0}, {"boolean", "unite"}, {"target", "2:1,0"}});
  CHECK_THAT(volume(bodies, "2:1,0"), WithinRel(200.0, 1e-9));
  checkSound(bodies);
  // That copy is left out of the pattern: the boss has lost its body.
  bodies.update(2, {{"features", {1}}, {"layout", "linear"}, {"direction1", {{"direction", datum("X")}, {"count", 3}, {"pitch", 10.0}}},
                    {"suppressed", {{1, 0}}}});
  CHECK(contains(errorOf(bodies, 3), "the body it was applied to no longer exists"));
  CHECK(bodies.bodies().size() == 2);
}

TEST_CASE("features and bodies are mirrored about a plane") {
  Document document = drilled();
  document.add("datumPlane", {{"type", "yczc"}, {"distance", 20.0}});
  document.add("mirrorFeature", {{"features", {4}}, {"plane", featureRef(5)}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - 2.0 * holeVolume, 1e-9));
  checkPoint(faceCentre(document, "mirror:6:hole:4:1:end"), {32.0, 8.0, 15.0});
  CHECK(hasFace(document, "mirror:6:hole:4:1:wall"));
  checkSound(document);

  // The plane moves: the copy moves twice as far.
  document.update(5, {{"type", "yczc"}, {"distance", 18.0}});
  checkPoint(faceCentre(document, "mirror:6:hole:4:1:end"), {28.0, 8.0, 15.0});
  // About a face of the body the copy would fall outside it.
  CHECK(contains(refusal([&] { document.update(6, {{"features", {4}}, {"plane", faceRef("extrude:2:side:12")}}); }),
                 "the copy cannot be built"));
  CHECK_THAT(volume(document), WithinRel(blockVolume - 2.0 * holeVolume, 1e-9));
  document.remove(6);

  // Of two features mirrored, the one whose copy falls outside the body is left out and reported.
  {
    Document two = drilled();
    two.add("sketch", points(faceRef("extrude:2:end"), {{30.0, 8.0}}));
    two.add("hole", {{"sketch", 5}, {"diameter", 6.0}, {"depthLimit", "value"}, {"depth", 5.0}, {"tipAngle", 0.0}});
    two.add("datumPlane", {{"type", "yczc"}, {"distance", 27.0}});
    two.add("mirrorFeature", {{"features", {4, 6}}, {"plane", featureRef(7)}});
    const Json failed = infoOf(two, 8)["failed"];
    REQUIRE(failed.size() == 1);
    CHECK(failed[0]["feature"] == 4);
    CHECK_THAT(volume(two), WithinRel(blockVolume - 3.0 * holeVolume, 1e-9));
    checkPoint(faceCentre(two, "mirror:8:hole:6:1:end"), {24.0, 8.0, 15.0});
    checkSound(two);
  }

  // A mirrored body is a body of its own, to be united if wanted.
  document.add("mirrorBody", {{"plane", faceRef("extrude:2:side:14")}});
  REQUIRE(document.bodies().size() == 2);
  CHECK(document.bodies()[1].name == "7");
  CHECK_THAT(volume(document, "7"), WithinRel(blockVolume - holeVolume, 1e-9));
  checkPoint(faceCentre(bodyOf(document, "7"), "mirror:7:hole:4:1:end"), {-8.0, 8.0, 15.0});
  checkPoint(faceCentre(bodyOf(document, "7"), "mirror:7:extrude:2:side:12"), {-40.0, 12.5, 10.0});
  document.add("unite", {{"target", "2"}, {"tools", {"7"}}});
  CHECK_THAT(volume(document), WithinRel(2.0 * (blockVolume - holeVolume), 1e-9));
  CHECK(document.solid()->stats().faces == 6 + 2 + 2);
  checkSound(document);

  // The block changes: its mirror image and their union follow.
  document.update(2, {{"sketch", 1}, {"end", 30.0}});
  CHECK_THAT(volume(document), WithinRel(2.0 * (width * depth * 30.0 - holeVolume), 1e-9));
  document.setSuppressed(4, true);
  CHECK_THAT(volume(document), WithinRel(2.0 * width * depth * 30.0, 1e-9));
  CHECK(contains(refusal([&] { document.add("mirrorBody", {{"plane", faceRef("hole:4:1:wall")}}); }), "no longer"));
}

TEST_CASE("a mirror repeats a chamfer or a blend on the other side") {
  const double wedge = 0.5 * 2.0 * 2.0 * depth;
  const double chamferArea = depth * (2.0 * std::numbers::sqrt2 - 4.0) - 4.0;
  Document document = block();
  document.add("chamfer", {{"edges", {topRight}}, {"distance", 2.0}});
  document.add("datumPlane", {{"type", "yczc"}, {"distance", 20.0}});
  document.add("mirrorFeature", {{"features", {3}}, {"plane", featureRef(4)}});
  CHECK(errorOf(document, 5).empty());
  CHECK_THAT(volume(document), WithinRel(blockVolume - 2.0 * wedge, 1e-9));
  CHECK_THAT(document.solid()->stats().area, WithinRel(4600.0 + 2.0 * chamferArea, 1e-9));
  CHECK(document.solid()->stats().faces == 8);
  CHECK(document.solid()->stats().edges == 18);
  checkSound(document);

  // A blend takes the same road: the round of one edge is repeated at the mirror image of it.
  Document rounded = block();
  rounded.add("edgeBlend", {{"edges", {topRight}}, {"radius", 2.0}});
  rounded.add("datumPlane", {{"type", "yczc"}, {"distance", 20.0}});
  rounded.add("mirrorFeature", {{"features", {3}}, {"plane", featureRef(4)}});
  CHECK(errorOf(rounded, 5).empty());
  CHECK_THAT(volume(rounded), WithinRel(blockVolume - 2.0 * (4.0 - pi) * depth, 1e-9));
  CHECK(rounded.solid()->stats().faces == 8);
  CHECK(rounded.solid()->stats().edges == 18);
  checkSound(rounded);
}

TEST_CASE("a body repeated with what was cut and added in it: the copies work on the copy") {
  Document document = drilled();
  document.add("block", {{"origin", {20.0, 10.0, 20.0}}, {"dx", 5.0}, {"dy", 5.0}, {"dz", 3.0}, {"boolean", "unite"}, {"target", "2"}});
  document.add("datumPlane", {{"type", "yczc"}, {"distance", 50.0}});
  const double volumeEach = blockVolume - holeVolume + 75.0;
  const double areaEach = 4600.0 + 2.0 * pi * 3.0 * 5.0 + 60.0;
  const auto checkBoth = [&](const std::string& copy) {
    REQUIRE(document.bodies().size() == 2);
    for (const std::string& name : {std::string("2"), copy}) {
      CHECK_THAT(volume(document, name), WithinRel(volumeEach, 1e-9));
      CHECK_THAT(bodyOf(document, name).stats().area, WithinRel(areaEach, 1e-9));
      CHECK(bodyOf(document, name).stats().faces == 13);
      CHECK(bodyOf(document, name).stats().edges == 27);
    }
    checkSound(document);
  };
  document.add("mirrorFeature", {{"features", {2, 4, 5}}, {"plane", featureRef(6)}});
  checkBoth("7:1");
  checkPoint(faceCentre(bodyOf(document, "7:1"), "mirror:7:hole:4:1:end"), {92.0, 8.0, 15.0});

  document.remove(7);
  document.add("pattern", {{"features", {2, 4, 5}}, {"layout", "linear"}, {"direction1", {{"direction", datum("X")}, {"count", 2}, {"pitch", 60.0}}}});
  checkBoth("8:1,0:1");
}

TEST_CASE("a mirror repeats a subtraction of a whole body by the tool it took away") {
  Document document = block();
  document.add("block", {{"origin", {2.0, 5.0, 5.0}}, {"dx", 4.0}, {"dy", 6.0}, {"dz", 20.0}});
  document.add("subtract", {{"target", "2"}, {"tools", {"3"}}});
  document.add("datumPlane", {{"type", "yczc"}, {"distance", 20.0}});
  document.add("mirrorFeature", {{"features", {4}}, {"plane", featureRef(5)}});
  CHECK(errorOf(document, 6).empty());
  REQUIRE(document.bodies().size() == 1);
  CHECK_THAT(volume(document), WithinRel(blockVolume - 2.0 * 4.0 * 6.0 * 15.0, 1e-9));
  CHECK_THAT(document.solid()->stats().area, WithinRel(4600.0 + 2.0 * (2.0 * (4.0 + 6.0) * 15.0), 1e-9));
  CHECK(document.solid()->stats().faces == 16);
  CHECK(document.solid()->stats().edges == 36);
  checkSound(document);
}

// A mirror repeats a feature it carries a sketch behind.
TEST_CASE("a mirror repeats a feature it carries a sketch behind without refusing it") {
  Document document = drilled();
  document.add("datumPlane", {{"type", "yczc"}, {"distance", 20.0}});
  // The hole carries its sketch: the sketch adds no body, so the mirror repeats the hole and leaves the sketch.
  document.add("mirrorFeature", {{"features", {4, 3}}, {"plane", featureRef(5)}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - 2.0 * holeVolume, 1e-9));
  checkPoint(faceCentre(document, "mirror:6:hole:4:1:end"), {32.0, 8.0, 15.0});
  CHECK(hasFace(document, "mirror:6:hole:4:1:wall"));
  checkSound(document);
}

TEST_CASE("a shell hollows a body, open where faces are removed or closed all round") {
  Document document = block();
  document.add("shell", {{"faces", {"extrude:2:end"}}, {"thickness", 2.0}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - 36.0 * 21.0 * 18.0, 1e-9));
  CHECK(document.solid()->stats().faces == 11);
  CHECK(hasFace(document, "shell:3:rim:extrude:2:end"));
  checkPoint(faceCentre(document, "shell:3:offset:extrude:2:start"), {20.0, 12.5, 2.0});
  checkPoint(faceCentre(document, "shell:3:offset:extrude:2:side:12"), {38.0, 12.5, 11.0});
  checkPoint(faceCentre(document, "extrude:2:side:12"), {40.0, 12.5, 10.0});
  checkSound(document);

  // The body changes under the shell.
  document.update(1, rectangle(datum("XY"), 0.0, 0.0, 50.0, 30.0));
  CHECK(errorOf(document, 3).empty());
  CHECK_THAT(volume(document), WithinRel(50.0 * 30.0 * height - 46.0 * 26.0 * 18.0, 1e-9));
  document.update(1, rectangle(datum("XY"), 0.0, 0.0, width, depth));

  document.update(3, {{"faces", {"extrude:2:end", "extrude:2:side:12"}}, {"thickness", 2.0}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - 38.0 * 21.0 * 18.0, 1e-9));
  // Outwards, the faces of the body become the inside of the wall.
  document.update(3, {{"faces", {"extrude:2:end"}}, {"thickness", 2.0}, {"direction", "outward"}});
  CHECK_THAT(volume(document), WithinRel(44.0 * 29.0 * 22.0 - blockVolume, 1e-9));
  checkPoint(faceCentre(document, "shell:3:offset:extrude:2:start"), {20.0, 12.5, -2.0});

  document.update(3, {{"type", "shellAllFaces"}, {"thickness", 2.0}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - 36.0 * 21.0 * 16.0, 1e-9));
  CHECK(document.solid()->stats().faces == 12);
  checkPoint(faceCentre(document, "shell:3:offset:extrude:2:end"), {20.0, 12.5, 18.0});
  checkSound(document);

  CHECK(contains(refusal([&] { document.update(3, {{"faces", {"extrude:2:end"}}, {"thickness", 15.0}}); }), "could not be shelled"));
  CHECK(contains(refusal([&] { document.update(3, {{"faces", {"extrude:2:end"}}, {"thickness", 0.0}}); }), "strictly positive"));
  CHECK(contains(refusal([&] { document.update(3, {{"faces", Json::array()}, {"thickness", 2.0}}); }), "at least one face to remove"));
  CHECK(contains(refusal([&] { document.update(3, {{"faces", {"extrude:2:top"}}, {"thickness", 2.0}}); }),
                 "a face it removes no longer exists: extrude:2:top"));
}

TEST_CASE("a draft tilts faces about their trace on a stationary plane") {
  Document document = block();
  const double k = std::tan(5.0 * pi / 180.0);
  document.add("draft", {{"faces", sides}, {"angle", 5.0}, {"plane", datum("XY")}});
  // The section at height z is (40 - 2kz) by (25 - 2kz).
  CHECK_THAT(volume(document), WithinRel(1000.0 * 20.0 - 65.0 * k * 400.0 + 4.0 / 3.0 * k * k * 8000.0, 1e-9));
  CHECK(document.solid()->stats().faces == 6);
  for (const auto& side : sides) {
    CHECK(hasFace(document, side));
  }
  const auto top = document.solid()->faceByName("extrude:2:end");
  CHECK_THAT(document.solid()->faceGeometry(top.value_or(0)).area, WithinRel((40.0 - 40.0 * k) * (25.0 - 40.0 * k), 1e-9));
  checkSound(document);

  // A negative angle widens the body along the draw direction.
  document.update(3, {{"faces", sides}, {"angle", -5.0}, {"plane", datum("XY")}});
  CHECK_THAT(volume(document), WithinRel(1000.0 * 20.0 + 65.0 * k * 400.0 + 4.0 / 3.0 * k * k * 8000.0, 1e-9));

  // From a plane at mid height the body narrows above it and widens below.
  document.makeCurrent(2);
  document.add("datumPlane", {{"type", "xcyc"}, {"distance", 10.0}});
  document.makeCurrent(0);
  document.update(3, {{"faces", sides}, {"angle", 5.0}, {"plane", featureRef(4)}});
  CHECK_THAT(volume(document), WithinRel(blockVolume + 8000.0 / 3.0 * k * k, 1e-9));
  document.update(4, {{"type", "xcyc"}, {"distance", 0.0}});
  CHECK_THAT(volume(document), WithinRel(1000.0 * 20.0 - 65.0 * k * 400.0 + 4.0 / 3.0 * k * k * 8000.0, 1e-9));

  // One face only, and with the draw direction reversed.
  document.update(3, {{"faces", {"extrude:2:side:12"}}, {"angle", 5.0}, {"plane", datum("XY")}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - depth * k * 200.0, 1e-9));
  Json down = datum("Z");
  down["reverse"] = true;
  document.update(3, {{"faces", {"extrude:2:side:12"}}, {"angle", 5.0}, {"plane", faceRef("extrude:2:end")}, {"direction", down}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - depth * k * 200.0, 1e-9));
  checkPoint(faceCentre(document, "extrude:2:end"), {20.0, 12.5, 20.0});
  checkSound(document);

  CHECK(contains(refusal([&] { document.update(3, {{"faces", sides}, {"angle", 0.0}, {"plane", datum("XY")}}); }), "not zero"));
  CHECK(!refusal([&] { document.update(3, {{"faces", {"extrude:2:end"}}, {"angle", 5.0}, {"plane", datum("XY")}}); }).empty());
  CHECK(contains(refusal([&] { document.update(3, {{"faces", {"extrude:2:side:99"}}, {"angle", 5.0}, {"plane", datum("XY")}}); }),
                 "a face it drafts no longer exists"));
}

TEST_CASE("faces are offset along their normals and a body is scaled about a point") {
  Document document = block();
  document.add("offsetFace", {{"faces", {"extrude:2:end"}}, {"distance", 3.0}});
  CHECK_THAT(volume(document), WithinRel(width * depth * 23.0, 1e-9));
  CHECK(document.solid()->stats().faces == 6);
  checkPoint(faceCentre(document, "extrude:2:end"), {20.0, 12.5, 23.0});
  checkSound(document);
  document.update(3, {{"faces", {"extrude:2:end", "extrude:2:side:12"}}, {"distance", -3.0}});
  CHECK_THAT(volume(document), WithinRel(37.0 * depth * 17.0, 1e-9));
  // The face is given by id, and the block changes under the feature.
  const auto id = document.bodiesBefore(3).front().solid.faceByName("extrude:2:side:14");
  document.update(3, {{"faceIds", {id.value_or(0)}}, {"distance", 5.0}});
  CHECK(document.state()["features"][2]["params"]["faces"] == Json::array({"extrude:2:side:14"}));
  CHECK_THAT(volume(document), WithinRel(45.0 * depth * height, 1e-9));
  document.update(2, {{"sketch", 1}, {"end", 10.0}});
  CHECK_THAT(volume(document), WithinRel(45.0 * depth * 10.0, 1e-9));

  CHECK(contains(refusal([&] { document.update(3, {{"faces", {"extrude:2:end"}}, {"distance", 0.0}}); }), "changes nothing"));
  CHECK(!refusal([&] { document.update(3, {{"faces", {"extrude:2:end"}}, {"distance", -25.0}}); }).empty());

  // A round face changes radius.
  Document round;
  round.add("cylinder", {{"diameter", 20.0}, {"height", 10.0}});
  round.add("offsetFace", {{"faces", {"cylinder:1:wall"}}, {"distance", 2.0}});
  CHECK_THAT(volume(round), WithinRel(pi * 144.0 * 10.0, 1e-9));
  CHECK(hasFace(round, "cylinder:1:wall"));
  checkSound(round);

  Document scaled = block();
  scaled.add("scaleBody", {{"factor", 2.0}});
  CHECK_THAT(volume(scaled), WithinRel(8.0 * blockVolume, 1e-9));
  checkPoint(faceCentre(scaled, "extrude:2:end"), {40.0, 25.0, 40.0});
  scaled.update(3, {{"factor", 0.5}, {"point", {40.0, 25.0, 20.0}}});
  CHECK_THAT(volume(scaled), WithinRel(blockVolume / 8.0, 1e-9));
  checkPoint(faceCentre(scaled, "extrude:2:start"), {30.0, 18.75, 10.0});
  // A feature after the scale works on the scaled body.
  scaled.add("edgeBlend", {{"edges", {topRight}}, {"radius", 1.0}});
  CHECK_THAT(volume(scaled), WithinRel(blockVolume / 8.0 - sectionOfBlend(1.0) * 12.5, 1e-9));
  checkSound(scaled);
  CHECK(contains(refusal([&] { scaled.update(3, {{"factor", 1.0}}); }), "changes nothing"));
  CHECK(contains(refusal([&] { scaled.update(3, {{"factor", -2.0}}); }), "strictly positive"));
}

TEST_CASE("a body is trimmed by a plane, or split by it into two bodies") {
  Document document = block();
  document.add("datumPlane", {{"type", "yczc"}, {"distance", 10.0}});
  document.add("trimBody", {{"plane", featureRef(3)}});
  // The side the normal of the plane points to is removed.
  CHECK_THAT(volume(document), WithinRel(10.0 * depth * height, 1e-9));
  CHECK(document.solid()->stats().faces == 6);
  checkPoint(faceCentre(document, "trim:4:cut"), {10.0, 12.5, 10.0});
  CHECK(!hasFace(*document.solid(), "extrude:2:side:12"));
  checkSound(document);

  Json flipped = featureRef(3);
  flipped["reverse"] = true;
  document.update(4, {{"plane", flipped}});
  CHECK_THAT(volume(document), WithinRel(30.0 * depth * height, 1e-9));
  CHECK(hasFace(document, "extrude:2:side:12"));
  // The plane moves: the cut and a blend on its edge follow.
  document.add("edgeBlend", {{"edges", {"edge(extrude:2:end|trim:4:cut)"}}, {"radius", 2.0}});
  document.update(3, {{"type", "yczc"}, {"distance", 25.0}});
  CHECK(errorOf(document, 5).empty());
  CHECK_THAT(volume(document), WithinRel(15.0 * depth * height - sectionOfBlend(2.0) * depth, 1e-9));
  document.remove(5);

  // A plane that misses the body removes nothing or everything: both are refused.
  document.update(3, {{"type", "yczc"}, {"distance", 60.0}});
  CHECK(contains(errorOf(document, 4), "nothing would remain"));
  CHECK(contains(refusal([&] { document.update(4, {{"plane", featureRef(3)}}); }), "the plane does not cut the body"));
  CHECK_THAT(volume(document), WithinRel(blockVolume, 1e-9));
  document.remove(4);

  document.update(3, {{"type", "yczc"}, {"distance", 10.0}});
  document.add("splitBody", {{"plane", featureRef(3)}});
  REQUIRE(document.bodies().size() == 2);
  // The body keeps its name behind the plane; the piece in front is named after the split.
  CHECK(document.bodies()[1].name == "6");
  CHECK_THAT(volume(document, "2"), WithinRel(10.0 * depth * height, 1e-9));
  CHECK_THAT(volume(document, "6"), WithinRel(30.0 * depth * height, 1e-9));
  CHECK(hasFace(bodyOf(document, "2"), "split:6:cut"));
  CHECK(hasFace(bodyOf(document, "6"), "split:6:cut"));
  // Both pieces have a face named after the top of the block: a reference to it says which body.
  CHECK(hasFace(bodyOf(document, "2"), "extrude:2:end"));
  CHECK(hasFace(bodyOf(document, "6"), "extrude:2:end"));
  CHECK(contains(refusal([&] { document.add("sketch", circle(faceRef("extrude:2:end"), 20.0, 12.0, 3.0)); }), "must say which body"));
  Json onPiece = faceRef("extrude:2:end");
  onPiece["body"] = "6";
  document.add("sketch", circle(onPiece, 20.0, 12.0, 3.0));
  document.add("extrude", {{"sketch", 7}, {"end", -5.0}, {"boolean", "subtract"}});
  CHECK(infoOf(document, 8)["target"] == "6");
  CHECK_THAT(volume(document, "6"), WithinRel(30.0 * depth * height - pi * 9.0 * 5.0, 1e-9));
  checkSound(document);

  document.update(3, {{"type", "yczc"}, {"distance", 16.0}});
  CHECK_THAT(volume(document, "2"), WithinRel(16.0 * depth * height, 1e-9));
  CHECK_THAT(volume(document, "6"), WithinRel(24.0 * depth * height - pi * 9.0 * 5.0, 1e-9));
  document.update(3, {{"type", "yczc"}, {"distance", 60.0}});
  CHECK_THAT(errorOf(document, 6), Catch::Matchers::ContainsSubstring("does not cut the body through"));
  CHECK(document.bodies().size() == 1);
  CHECK_THAT(volume(document, "2"), WithinRel(blockVolume, 1e-9));

  // A plane of the datum frame along a face of the block: the split says the plane misses, not that a side is removed.
  {
    Document plain = block();
    CHECK_THAT(refusal([&] { plain.add("splitBody", {{"plane", datum("YZ")}}); }), Catch::Matchers::ContainsSubstring("the plane does not cut the body through"));
    CHECK(plain.bodies().size() == 1);
    CHECK_THAT(volume(plain), WithinRel(blockVolume, 1e-9));
  }
  // The same plane through a block astride it: two pieces.
  {
    Document astride;
    astride.add("block", {{"origin", {-10.0, 0.0, 0.0}}, {"dx", width}, {"dy", depth}, {"dz", height}});
    astride.add("splitBody", {{"plane", datum("YZ")}});
    REQUIRE(astride.bodies().size() == 2);
    CHECK_THAT(volume(astride, "1"), WithinRel(10.0 * depth * height, 1e-9));
    CHECK_THAT(volume(astride, "2"), WithinRel(30.0 * depth * height, 1e-9));
    CHECK(bodyOf(astride, "1").stats().faces == 6);
    CHECK(bodyOf(astride, "2").stats().faces == 6);
    CHECK(hasFace(bodyOf(astride, "1"), "split:2:cut"));
    CHECK(hasFace(bodyOf(astride, "2"), "split:2:cut"));
    checkSound(astride);
  }
}

TEST_CASE("the measures of imported bodies are the same one by one, on threads, saved with the part and opened again") {
  Document source = drilled();
  source.add("block", {{"origin", {100.0, 0.0, 0.0}}, {"dx", 10.0}, {"dy", 10.0}, {"dz", 10.0}});
  std::vector<const kernel::Solid*> made;
  for (const auto& body : source.bodies()) {
    made.push_back(&body.solid);
  }
  const std::string step = kernel::exportStep(made);
  const auto measuresOf = [](const Document& document) {
    std::vector<kernel::ShapeStats> all;
    for (const auto& body : document.bodies()) {
      all.push_back(body.solid.stats());
    }
    return all;
  };
  const auto same = [](const std::vector<kernel::ShapeStats>& found, const std::vector<kernel::ShapeStats>& expected) {
    REQUIRE(found.size() == expected.size());
    for (std::size_t k = 0; k < found.size(); ++k) {
      CHECK(found[k].volume == expected[k].volume);
      CHECK(found[k].area == expected[k].area);
      CHECK(found[k].faces == expected[k].faces);
      CHECK(found[k].edges == expected[k].edges);
      CHECK(found[k].vertices == expected[k].vertices);
      CHECK(found[k].valid == expected[k].valid);
    }
  };
  // Each document below reads the file anew: the one before it, and so its measures, is gone.
  std::vector<kernel::ShapeStats> alone;
  {
    Document document;
    document.add("importedBody", {{"content", step}});
    alone = measuresOf(document);
  }
  REQUIRE(alone.size() == 2);
  CHECK_THAT(alone[0].volume, WithinRel(blockVolume - holeVolume, 1e-9));
  CHECK(alone[0].faces == 8);
  CHECK(alone[0].valid);
  CHECK_THAT(alone[1].volume, WithinRel(1000.0, 1e-9));
  CHECK_THAT(alone[1].area, WithinRel(600.0, 1e-9));
  CHECK(alone[1].faces == 6);
  CHECK(alone[1].edges == 12);
  CHECK(alone[1].vertices == 8);
  CHECK(alone[1].valid);

  std::string saved;
  {
    Document threaded;
    threaded.add("importedBody", {{"content", step}});
    std::vector<const kernel::Solid*> solids;
    for (const auto& body : threaded.bodies()) {
      solids.push_back(&body.solid);
    }
    kernel::measureAll(solids, 2);
    same(measuresOf(threaded), alone);
    saved = threaded.save();
  }
  {
    Document checked;
    checked.add("importedBody", {{"content", step}});
    std::vector<const kernel::Solid*> solids;
    for (const auto& body : checked.bodies()) {
      solids.push_back(&body.solid);
    }
    kernel::measureAll(solids, 2, false);
    same(measuresOf(checked), alone);
  }
  const Json file = Json::parse(saved);
  REQUIRE(file.contains("measures"));
  REQUIRE(file["measures"].size() == 1);
  const std::string key = file["measures"].begin().key();
  CHECK(file["measures"][key]["pieces"].size() == 2);
  {
    const Document reopened = Document::load(saved);
    same(measuresOf(reopened), alone);
  }
  {
    Json old = file;
    old.erase("measures");
    const Document reopened = Document::load(old.dump());
    same(measuresOf(reopened), alone);
  }

  // The saved volume and area are a cache keyed by the content of the text, checked only by the face
  // and edge counts of each piece: a hand-edited volume with the counts of the piece shows (decision 139).
  CHECK_FALSE(file["measures"][key]["pieces"][0].contains("valid"));
  Json tampered = file;
  tampered["measures"][key]["pieces"][1]["volume"] = 999.0;
  {
    Document reopened = Document::load(tampered.dump());
    const auto seeded = measuresOf(reopened);
    CHECK(seeded[1].volume == 999.0);
    CHECK(seeded[1].area == alone[1].area);
    CHECK(seeded[1].faces == 6);
    CHECK(seeded[1].valid);
    // An edit makes a new shape, measured anew.
    reopened.add("block", {{"origin", {100.0, 0.0, 10.0}}, {"dx", 10.0}, {"dy", 10.0}, {"dz", 10.0}, {"boolean", "unite"}, {"target", "1:2"}});
    const kernel::Solid* united = reopened.body("1:2");
    REQUIRE(united != nullptr);
    CHECK_THAT(united->stats().volume, WithinRel(2000.0, 1e-9));
    CHECK_THAT(united->stats().area, WithinRel(1000.0, 1e-9));
    CHECK(united->stats().valid);
  }
  // What can be told is not taken: another geometry library or version of the measures, another number
  // of pieces, counts that are not the piece's, a value that is negative or not a number, a missing field.
  const auto refused = [&](const std::function<void(Json&)>& change) {
    Json edited = tampered;
    change(edited["measures"][key]);
    same(measuresOf(Document::load(edited.dump())), alone);
  };
  refused([](Json& one) { one["engine"] = "another"; });
  refused([](Json& one) { one["engine"] = one["engine"].get<std::string>() + "0"; });
  refused([](Json& one) { one["pieces"].erase(0); });
  refused([](Json& one) { one["pieces"][1]["faces"] = 7; });
  refused([](Json& one) { one["pieces"][0]["edges"] = 1; });
  refused([](Json& one) { one["pieces"].push_back(one["pieces"][1]); });
  refused([](Json& one) { one["pieces"][1]["volume"] = -3.0; });
  refused([](Json& one) { one["pieces"][1]["area"] = nullptr; });
  refused([](Json& one) { one["pieces"][1].erase("faces"); });
  refused([](Json& one) { std::swap(one["pieces"][0], one["pieces"][1]); });
  // The validity is the one checked when the text was read, whatever the file says.
  Json invalid = file;
  invalid["measures"][key]["pieces"][0]["valid"] = false;
  same(measuresOf(Document::load(invalid.dump())), alone);
}

TEST_CASE("bodies that share faces or a measure memo are measured on threads as one by one") {
  const auto split = [] {
    Document document;
    document.add("block", {{"dx", 40.0}, {"dy", 20.0}, {"dz", 10.0}});
    document.add("block", {{"origin", {100.0, 0.0, 0.0}}, {"dx", 10.0}, {"dy", 10.0}, {"dz", 10.0}});
    document.add("datumPlane", {{"type", "yczc"}, {"distance", 10.0}});
    document.add("splitBody", {{"plane", featureRef(3)}, {"body", "1"}});
    return document;
  };
  const auto measured = [](const Document& document, bool threaded) {
    std::vector<const kernel::Solid*> solids;
    for (const auto& body : document.bodies()) {
      solids.push_back(&body.solid);
    }
    if (threaded) {
      kernel::measureAll(solids, 3);
    }
    std::vector<kernel::ShapeStats> all;
    all.reserve(solids.size());
    for (const kernel::Solid* solid : solids) {
      all.push_back(solid->stats());
    }
    return all;
  };
  const Document serialDocument = split();
  REQUIRE(serialDocument.bodies().size() == 3);
  const auto serial = measured(serialDocument, false);
  const Document threadedDocument = split();
  const auto threaded = measured(threadedDocument, true);
  REQUIRE(threaded.size() == serial.size());
  for (std::size_t k = 0; k < serial.size(); ++k) {
    CHECK(threaded[k].volume == serial[k].volume);
    CHECK(threaded[k].area == serial[k].area);
    CHECK(threaded[k].faces == serial[k].faces);
    CHECK(threaded[k].edges == serial[k].edges);
    CHECK(threaded[k].valid == serial[k].valid);
  }
  CHECK_THAT(serial[0].volume + serial[2].volume, WithinRel(40.0 * 20.0 * 10.0, 1e-9));
  // Measured twice, a solid is not measured again: the same numbers, not another pass.
  const auto again = measured(threadedDocument, true);
  CHECK(again[0].volume == threaded[0].volume);
}

TEST_CASE("a STEP file comes in as a body without history, and a part goes out as STEP, STL and IGES") {
  Document source = drilled();
  const std::string step = source.solid()->toStep();

  Document document;
  document.add("importedBody", {{"format", "step"}, {"content", step}});
  REQUIRE(document.bodies().size() == 1);
  CHECK_THAT(volume(document), WithinRel(blockVolume - holeVolume, 1e-9));
  CHECK(document.solid()->stats().faces == 8);
  // Nothing identifies the faces of an imported body but their rank, and their names say so.
  const auto names = document.solid()->faceNames();
  CHECK(names.front() == "imported:1#1");
  CHECK(names.back() == "imported:1#8");
  checkSound(document);

  // Features are added on top of it like on any body.
  std::string topName;
  for (const auto& name : names) {
    const auto frame = document.solid()->planarFaceFrame(document.solid()->faceByName(name).value_or(0));
    if (frame && frame->normal[2] > 0.5 && frame->origin[2] > 19.0) {
      topName = name;
    }
  }
  REQUIRE(!topName.empty());
  document.add("sketch", circle(faceRef(topName), 30.0, 15.0, 4.0));
  document.add("extrude", {{"sketch", 2}, {"end", -6.0}, {"boolean", "subtract"}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - holeVolume - pi * 16.0 * 6.0, 1e-9));
  checkSound(document);
  CHECK(contains(refusal([&] { document.add("importedBody", {{"content", "not a step file"}}); }), "STEP"));
  CHECK(contains(refusal([&] { document.add("importedBody", {{"format", "iges"}, {"content", step}}); }), "only STEP"));

  document.add("block", {{"origin", {100.0, 0.0, 0.0}}, {"dx", 10.0}, {"dy", 10.0}, {"dz", 10.0}});
  std::vector<const kernel::Solid*> solids;
  for (const auto& body : document.bodies()) {
    solids.push_back(&body.solid);
  }
  const std::string exported = kernel::exportStep(solids);
  CHECK(exported.starts_with("ISO-10303-21;"));
  Document again;
  again.add("importedBody", {{"content", exported}});
  REQUIRE(again.bodies().size() == 2);
  CHECK_THAT(volume(again, "1:1"), WithinRel(blockVolume - holeVolume - pi * 16.0 * 6.0, 1e-9));
  CHECK_THAT(volume(again, "1:2"), WithinRel(1000.0, 1e-9));

  // A binary STL is a header of 80 bytes, a count, and 50 bytes for each triangle.
  const auto coarse = kernel::exportStl(solids, 0.5, true);
  REQUIRE(coarse.size() > 84);
  std::uint32_t triangles = 0;
  std::memcpy(&triangles, coarse.data() + 80, 4);
  CHECK(coarse.size() == 84 + 50 * static_cast<std::size_t>(triangles));
  CHECK(triangles >= 12 + 12 + 2);
  // A finer tolerance gives more triangles on the round faces.
  CHECK(kernel::exportStl(solids, 0.01, true).size() > coarse.size());
  const auto text = kernel::exportStl(solids, 0.5, false);
  CHECK(std::string(reinterpret_cast<const char*>(text.data()), 5) == "solid");
  CHECK_THROWS_AS(kernel::exportStl(solids, 0.0, true), std::invalid_argument);

  const std::string iges = kernel::exportIges(solids);
  CHECK(iges.size() > 1000);
  CHECK(iges.find("S      1") != std::string::npos);
  CHECK_THROWS_AS(kernel::exportStep({}), std::runtime_error);
}

namespace {

void checkBox(const kernel::Solid& solid, const std::array<double, 3>& low, const std::array<double, 3>& high) {
  const auto box = solid.box();
  checkPoint(box[0], low, 1e-6);
  checkPoint(box[1], high, 1e-6);
}

Json vectorAxis(std::array<double, 3> direction, std::array<double, 3> through = {0.0, 0.0, 0.0}) {
  return {{"type", "vector"}, {"direction", direction}, {"point", through}};
}

Json onBody(const std::string& face, const std::string& body) {
  Json ref = faceRef(face);
  ref["body"] = body;
  return ref;
}

Json alongX(double distance) { return {{"type", "distance"}, {"direction", {1.0, 0.0, 0.0}}, {"distance", distance}}; }

}  // namespace

TEST_CASE("Move Object copies a body by a distance, the copies following one another, or moves the body itself") {
  Document document = block();
  document.add("moveObject", {{"motion", alongX(50.0)}, {"copy", true}, {"copies", 3}});
  REQUIRE(document.bodies().size() == 4);
  CHECK(infoOf(document, 3)["bodies"] == Json::array({"3:1", "3:2", "3:3"}));
  for (const char* name : {"2", "3:1", "3:2", "3:3"}) {
    CHECK_THAT(volume(document, name), WithinRel(blockVolume, 1e-9));
    CHECK(bodyOf(document, name).stats().faces == 6);
    CHECK(bodyOf(document, name).stats().edges == 12);
  }
  checkBox(bodyOf(document, "2"), {0.0, 0.0, 0.0}, {40.0, 25.0, 20.0});
  checkBox(bodyOf(document, "3:1"), {50.0, 0.0, 0.0}, {90.0, 25.0, 20.0});
  checkBox(bodyOf(document, "3:3"), {150.0, 0.0, 0.0}, {190.0, 25.0, 20.0});
  CHECK(hasFace(bodyOf(document, "3:2"), "move:3:2:extrude:2:end"));
  checkSound(document);

  // Moved, the body keeps the names of its faces: a blend after the move still finds its edge.
  document.update(3, {{"motion", alongX(50.0)}});
  REQUIRE(document.bodies().size() == 1);
  checkBox(bodyOf(document, "2"), {50.0, 0.0, 0.0}, {90.0, 25.0, 20.0});
  document.add("edgeBlend", {{"edges", {topRight}}, {"radius", 1.0}});
  CHECK(errorOf(document, 4).empty());
  CHECK_THAT(volume(document), WithinRel(blockVolume - sectionOfBlend(1.0) * depth, 1e-9));
  document.remove(4);

  CHECK(contains(refusal([&] { document.update(3, {{"motion", alongX(5.0)}, {"copy", true}, {"copies", 0}}); }), "whole number"));
  CHECK(contains(refusal([&] { document.update(3, {{"motion", alongX(5.0)}, {"copies", 2}}); }), "only when the original is copied"));
}

TEST_CASE("Move Object turns a body about an axis, copies by an angle, and places it from one coordinate system to another") {
  Document document = block();
  document.add("moveObject", {{"motion", {{"type", "angle"}, {"axis", vectorAxis({0.0, 0.0, 1.0})}, {"angle", 90.0}}}});
  checkBox(bodyOf(document, "2"), {-25.0, 0.0, 0.0}, {0.0, 40.0, 20.0});
  checkPoint(faceCentre(document, "extrude:2:start"), {-12.5, 20.0, 0.0});
  CHECK_THAT(volume(document), WithinRel(blockVolume, 1e-9));

  // Copies by an angle: the second is half a turn round, the third three quarters.
  document.update(3, {{"motion", {{"type", "angle"}, {"axis", vectorAxis({0.0, 0.0, 1.0})}, {"angle", 90.0}}}, {"copy", true}, {"copies", 3}});
  REQUIRE(document.bodies().size() == 4);
  checkBox(bodyOf(document, "3:2"), {-40.0, -25.0, 0.0}, {0.0, 0.0, 20.0});
  checkBox(bodyOf(document, "3:3"), {0.0, -40.0, 0.0}, {25.0, 0.0, 20.0});

  // Rotate by Three Points: from a point on +X to one on +Y about Z is a quarter turn.
  document.update(3, {{"motion", {{"type", "rotateByThreePoints"}, {"axis", vectorAxis({0.0, 0.0, 1.0})}, {"point", {10.0, 0.0, 0.0}}, {"point2", {0.0, 3.0, 5.0}}}}});
  checkBox(bodyOf(document, "2"), {-25.0, 0.0, 0.0}, {0.0, 40.0, 20.0});
  // Align Axis to Vector: Z turned onto X about the origin lays the block down.
  document.update(3, {{"motion", {{"type", "alignAxisToVector"}, {"axis", vectorAxis({0.0, 0.0, 1.0})}, {"vector", {1.0, 0.0, 0.0}}}}});
  checkBox(bodyOf(document, "2"), {0.0, 0.0, -40.0}, {20.0, 25.0, 0.0});

  // CSYS to CSYS: from the absolute system to one at (5, 6, 7) turned a quarter about Z.
  // Ids are not given again: the datum is feature 4.
  document.remove(3);
  document.add("datumCsys", {{"translation", {5.0, 6.0, 7.0}}, {"rotation", {0.0, 0.0, 90.0}}});
  document.add("moveObject", {{"motion", {{"type", "csysToCsys"}, {"from", {{"type", "absolute"}}}, {"to", featureRef(4)}}}});
  CHECK(errorOf(document, 5).empty());
  const kernel::Solid& placed = bodyOf(document, "2");
  checkBox(placed, {-20.0, 6.0, 7.0}, {5.0, 46.0, 27.0});
  // The corner at (40, 25, 20) goes to 40 x' + 25 y' + 20 z' from the new origin.
  bool found = false;
  for (std::uint32_t id = 1; id <= static_cast<std::uint32_t>(placed.stats().vertices); ++id) {
    const auto at = placed.vertexPoint(id);
    found = found || (std::abs(at[0] + 20.0) < 1e-7 && std::abs(at[1] - 46.0) < 1e-7 && std::abs(at[2] - 27.0) < 1e-7);
  }
  CHECK(found);
  checkPoint(faceCentre(document, "extrude:2:end"), {-7.5, 26.0, 27.0});
  checkSound(document);
}

TEST_CASE("A motion by the distance between two points, or by a radial distance about an axis") {
  Document document = block();
  document.add("moveObject", {{"motion", {{"type", "distanceBetweenPoints"}, {"direction", vectorAxis({0.0, 1.0, 0.0})}, {"point", {0.0, 0.0, 0.0}}, {"point2", {3.0, 4.0, 0.0}}}}});
  checkBox(bodyOf(document, "2"), {0.0, 5.0, 0.0}, {40.0, 30.0, 20.0});
  // The origin point at radius 10 goes out to radius 13 along its own radius.
  document.update(3, {{"motion", {{"type", "radialDistance"}, {"axis", vectorAxis({0.0, 0.0, 1.0})}, {"point", {10.0, 0.0, 0.0}}, {"point2", {0.0, 13.0, 5.0}}}}});
  checkBox(bodyOf(document, "2"), {3.0, 0.0, 0.0}, {43.0, 25.0, 20.0});
  CHECK(contains(refusal([&] { document.update(3, {{"motion", {{"type", "radialDistance"}, {"axis", vectorAxis({0.0, 0.0, 1.0})}, {"point", {0.0, 0.0, 4.0}}, {"point2", {0.0, 13.0, 5.0}}}}}); }), "on the axis"));
}

TEST_CASE("Trim Body cuts by a curved face of another body, and refuses a face that ends inside the body") {
  Document document = block();
  // A cylinder of radius 10 standing through the block, inside its outline.
  document.add("cylinder", {{"diameter", 20.0}, {"height", 30.0}, {"point", {20.0, 12.5, -5.0}}});
  // The side the outward normal of the wall points to is removed: the part of the block inside the cylinder remains.
  document.add("trimBody", {{"body", "2"}, {"plane", onBody("cylinder:3:wall", "3")}});
  CHECK(errorOf(document, 4).empty());
  CHECK_THAT(volume(document, "2"), WithinRel(pi * 100.0 * height, 1e-6));
  CHECK(bodyOf(document, "2").stats().faces == 3);
  // Two discs and the wall between them, its seam an edge with the two circles.
  CHECK(bodyOf(document, "2").stats().edges == 3);
  CHECK_THAT(bodyOf(document, "2").stats().area, WithinRel(2.0 * pi * 100.0 + 2.0 * pi * 10.0 * height, 1e-6));
  CHECK(hasFace(bodyOf(document, "2"), "trim:4:cut"));
  CHECK(hasFace(bodyOf(document, "2"), "extrude:2:end"));
  checkSound(document);

  Json reversed = onBody("cylinder:3:wall", "3");
  reversed["reverse"] = true;
  document.update(4, {{"body", "2"}, {"plane", reversed}});
  CHECK_THAT(volume(document, "2"), WithinRel(blockVolume - pi * 100.0 * height, 1e-6));
  CHECK(bodyOf(document, "2").stats().faces == 7);

  // A cylinder standing inside the block ends in it: its wall cannot cut the block through.
  document.update(3, {{"diameter", 10.0}, {"height", 10.0}, {"point", {20.0, 12.0, 5.0}}});
  CHECK(contains(errorOf(document, 4), "does not cut through"));
  CHECK_THAT(volume(document, "2"), WithinRel(blockVolume, 1e-9));
}

TEST_CASE("Split Body into three pieces names them in a fixed order, kept after the body is edited") {
  Document document = block();
  // Two parallel sheets across the block, swept along Z: three slices along X.
  Json sketch = emptySketch(datum("XY"));
  sketch["entities"].push_back(point(1, 8.0, -5.0));
  sketch["entities"].push_back(point(2, 8.0, 30.0));
  sketch["entities"].push_back(point(3, 28.0, -5.0));
  sketch["entities"].push_back(point(4, 28.0, 30.0));
  sketch["entities"].push_back(line(11, 1, 2));
  sketch["entities"].push_back(line(12, 3, 4));
  document.add("sketch", sketch);
  document.add("splitBody", {{"body", "2"}, {"tool", {{"type", "extrude"}, {"sketch", 3}}}});
  CHECK(errorOf(document, 4).empty());
  REQUIRE(document.bodies().size() == 3);
  CHECK(infoOf(document, 4)["bodies"] == Json::array({"4", "4:2"}));
  // The middle slice is always the second in the order; the outer ones are the first and the third.
  CHECK_THAT(volume(document, "4"), WithinRel(20.0 * depth * height, 1e-6));
  const bool lowFirst = std::abs(volume(document, "2") - 8.0 * depth * height) < 1e-6;
  CHECK_THAT(volume(document, "2"), WithinRel((lowFirst ? 8.0 : 12.0) * depth * height, 1e-6));
  CHECK_THAT(volume(document, "4:2"), WithinRel((lowFirst ? 12.0 : 8.0) * depth * height, 1e-6));
  checkSound(document);

  // A longer block: the same names stay on the same slices.
  document.update(1, rectangle(datum("XY"), 0.0, 0.0, 60.0, depth));
  CHECK(errorOf(document, 4).empty());
  REQUIRE(document.bodies().size() == 3);
  CHECK_THAT(volume(document, "4"), WithinRel(20.0 * depth * height, 1e-6));
  CHECK_THAT(volume(document, "2"), WithinRel((lowFirst ? 8.0 : 32.0) * depth * height, 1e-6));
  CHECK_THAT(volume(document, "4:2"), WithinRel((lowFirst ? 32.0 : 8.0) * depth * height, 1e-6));
}

TEST_CASE("Split Body cuts by a curved sheet into two bodies, and by an Extrude or a Revolve tool") {
  Document document = block();
  // An arc of radius 20 about the origin, from -10 to 100 degrees, extruded into a sheet through the block.
  Json sketch = emptySketch(datum("XY"));
  const double r = 20.0;
  const double a = -10.0 * pi / 180.0;
  const double b = 100.0 * pi / 180.0;
  sketch["entities"].push_back(point(1, 0.0, 0.0));
  sketch["entities"].push_back(point(2, r * std::cos(a), r * std::sin(a)));
  sketch["entities"].push_back(point(3, r * std::cos(b), r * std::sin(b)));
  sketch["entities"].push_back({{"id", 11}, {"type", "arc"}, {"center", 1}, {"p1", 2}, {"p2", 3}});
  document.add("sketch", sketch);
  document.add("extrude", {{"sketch", 3}, {"start", -5.0}, {"end", 25.0}, {"bodyType", "sheet"}});
  const std::string wall = bodyOf(document, "4").faceNames().front();
  document.add("splitBody", {{"body", "2"}, {"plane", onBody(wall, "4")}});
  CHECK(errorOf(document, 5).empty());
  REQUIRE(document.bodies().size() == 3);
  CHECK(infoOf(document, 5)["bodies"] == Json::array({"5"}));
  const double inside = pi * r * r / 4.0 * height;
  std::array<double, 2> pieces{volume(document, "2"), volume(document, "5")};
  std::sort(pieces.begin(), pieces.end());
  CHECK_THAT(pieces[0], WithinRel(inside, 1e-6));
  CHECK_THAT(pieces[1], WithinRel(blockVolume - inside, 1e-6));
  CHECK_THAT(pieces[0] + pieces[1], WithinRel(blockVolume, 1e-9));
  CHECK(bodyOf(document, "2").stats().faces + bodyOf(document, "5").stats().faces == 5 + 7);
  CHECK(hasFace(bodyOf(document, "2"), "split:5:cut"));
  CHECK(hasFace(bodyOf(document, "5"), "split:5:cut"));
  checkSound(document);
  document.remove(5);

  // Extrude tool: the same arc swept along Z, through the whole body whatever its height. Ids are not given again.
  document.add("splitBody", {{"body", "2"}, {"tool", {{"type", "extrude"}, {"sketch", 3}}}});
  CHECK(errorOf(document, 6).empty());
  pieces = {volume(document, "2"), volume(document, "6")};
  std::sort(pieces.begin(), pieces.end());
  CHECK_THAT(pieces[0], WithinRel(inside, 1e-6));
  CHECK_THAT(pieces[1], WithinRel(blockVolume - inside, 1e-6));
  document.remove(6);

  // Revolve tool: a line along Y at x = 10, z = 10 turned about the Y axis is a cylinder of radius
  // sqrt(200) round it, a quarter of which runs through the block.
  document.add("datumPlane", {{"type", "xcyc"}, {"distance", 10.0}});
  Json across = emptySketch(featureRef(7));
  across["entities"].push_back(point(1, 10.0, -5.0));
  across["entities"].push_back(point(2, 10.0, 30.0));
  across["entities"].push_back(line(11, 1, 2));
  document.add("sketch", across);
  document.add("splitBody", {{"body", "2"}, {"tool", {{"type", "revolve"}, {"sketch", 8}, {"axis", vectorAxis({0.0, 1.0, 0.0})}}}});
  CHECK(errorOf(document, 9).empty());
  REQUIRE(document.body("9") != nullptr);
  const double core = pi * 200.0 / 4.0 * depth;
  pieces = {volume(document, "2"), volume(document, "9")};
  std::sort(pieces.begin(), pieces.end());
  CHECK_THAT(pieces[0], WithinRel(core, 1e-6));
  CHECK_THAT(pieces[1], WithinRel(blockVolume - core, 1e-6));
  checkSound(document);
}

TEST_CASE("Extract Geometry copies a body as it stands at its place in the history, or some of its faces as a sheet") {
  Document document = block();
  document.add("extractBody", {{"body", "2"}});
  REQUIRE(document.bodies().size() == 2);
  CHECK(infoOf(document, 3)["body"] == "2");
  CHECK(infoOf(document, 3)["bodies"] == Json::array({"3"}));
  const kernel::Solid& copy = bodyOf(document, "3");
  CHECK_FALSE(copy.sheet());
  CHECK_THAT(copy.volume(), WithinRel(blockVolume, 1e-9));
  CHECK_THAT(copy.stats().area, WithinRel(2.0 * (width * depth + width * height + depth * height), 1e-9));
  CHECK(copy.stats().faces == 6);
  CHECK(copy.stats().edges == 12);
  checkBox(copy, {0.0, 0.0, 0.0}, {width, depth, height});
  CHECK(hasFace(copy, "extract:3:extrude:2:end"));
  checkSound(document);

  // A blend added to the source afterwards leaves the copy as it was.
  document.add("edgeBlend", {{"edges", {topRight}}, {"body", "2"}, {"radius", 1.0}});
  CHECK(errorOf(document, 4).empty());
  CHECK_THAT(volume(document, "2"), WithinRel(blockVolume - sectionOfBlend(1.0) * depth, 1e-9));
  CHECK_THAT(volume(document, "3"), WithinRel(blockVolume, 1e-9));
  CHECK(bodyOf(document, "3").stats().faces == 6);
  document.remove(4);

  // Type Face: the faces picked, as a sheet of their own beside the source.
  document.update(3, {{"type", "face"}, {"faces", {"extrude:2:end", "extrude:2:start"}}});
  REQUIRE(document.bodies().size() == 2);
  const kernel::Solid& sheet = bodyOf(document, "3");
  CHECK(sheet.sheet());
  CHECK_THAT(sheet.stats().area, WithinRel(2.0 * width * depth, 1e-9));
  CHECK(sheet.stats().faces == 2);
  CHECK(sheet.stats().edges == 8);
  CHECK(hasFace(sheet, "extract:3:extrude:2:start"));
  CHECK_THAT(volume(document, "2"), WithinRel(blockVolume, 1e-9));

  CHECK(contains(refusal([&] { document.update(3, {{"type", "body"}, {"faces", {"extrude:2:end"}}}); }), "type face"));
}

TEST_CASE("Delete Body takes bodies out from its place in the history; suppressed or undone, they come back") {
  Document document;
  document.add("block", {{"dx", 10.0}, {"dy", 10.0}, {"dz", 10.0}});
  document.add("block", {{"origin", {20.0, 0.0, 0.0}}, {"dx", 10.0}, {"dy", 20.0}, {"dz", 10.0}});
  document.add("block", {{"origin", {40.0, 0.0, 0.0}}, {"dx", 5.0}, {"dy", 5.0}, {"dz", 5.0}});
  REQUIRE(document.bodies().size() == 3);

  const auto deleted = document.add("deleteBody", {{"bodies", {"2", "3", "2"}}});
  CHECK(errorOf(document, deleted).empty());
  REQUIRE(document.bodies().size() == 1);
  CHECK(document.bodies().front().name == "1");
  CHECK_THAT(volume(document, "1"), WithinRel(1000.0, 1e-9));
  CHECK(bodyOf(document, "1").stats().faces == 6);
  CHECK(bodyOf(document, "1").stats().edges == 12);
  CHECK(infoOf(document, deleted)["deleted"] == Json({"2", "3"}));
  checkSound(document);
  document.undo();
  CHECK(document.bodies().size() == 3);
  document.redo();
  REQUIRE(document.bodies().size() == 1);

  document.setSuppressed(deleted, true);
  REQUIRE(document.bodies().size() == 3);
  CHECK_THAT(volume(document, "2"), WithinRel(2000.0, 1e-9));
  CHECK_THAT(volume(document, "3"), WithinRel(125.0, 1e-9));

  // Made while the deletion is suppressed, then left without their body once it is not.
  const auto scaled = document.add("scaleBody", {{"body", "2"}, {"factor", 2.0}});
  const auto offset = document.add("offsetFace", {{"faces", {bodyOf(document, "3").faceNames().front()}}, {"distance", 1.0}});
  CHECK(errorOf(document, scaled).empty());
  CHECK(errorOf(document, offset).empty());
  document.setSuppressed(deleted, false);
  CHECK_FALSE(errorOf(document, scaled).empty());
  CHECK_FALSE(errorOf(document, offset).empty());
  REQUIRE(document.bodies().size() == 1);
  CHECK_THAT(volume(document, "1"), WithinRel(1000.0, 1e-9));
  CHECK(contains(refusal([&] { document.add("unite", {{"target", "1"}, {"tools", {"2"}}}); }), "a tool body no longer exists: 2"));
  document.remove(offset);
  document.remove(scaled);

  // Every body may go; a body already gone is named in the refusal.
  document.update(deleted, {{"bodies", {"1", "2", "3"}}});
  CHECK(errorOf(document, deleted).empty());
  CHECK(document.bodies().empty());
  document.update(deleted, {{"bodies", {"2"}}});
  CHECK(contains(refusal([&] { document.add("deleteBody", {{"bodies", {"2"}}}); }), "there is no body 2 to delete"));
  CHECK(contains(refusal([&] { document.add("deleteBody", {{"bodies", Json::array()}}); }), "a list of their names"));
}
