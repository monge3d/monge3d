// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "wireframe_support.hpp"

using namespace support;

namespace {

// Two lines at a right angle on the XY plane, 10 long each: an open section.
Json corner() {
  Json sketch = emptySketch(datum("XY"));
  sketch["entities"] = {point(1, 0.0, 0.0), point(2, 10.0, 0.0), point(3, 10.0, 10.0), line(11, 1, 2), line(12, 2, 3)};
  return sketch;
}

std::string kindOf(const Document& document, const std::string& body) {
  const Json state = document.state();
  for (const auto& entry : state["bodies"]) {
    if (entry["name"] == body) {
      return entry["kind"].get<std::string>();
    }
  }
  return "no such body";
}

double area(const Document& document, const std::string& body) { return bodyOf(document, body).stats().area; }

void checkHistory(Document& document) {
  const Json with = document.state()["features"];
  const Json bodies = document.state()["bodies"];
  document.undo();
  CHECK(document.state()["features"].size() == with.size() - 1);
  document.redo();
  CHECK(document.state()["features"] == with);
  CHECK(document.state()["bodies"] == bodies);
  checkSound(document);
}

// A sheet bounded by a rectangle of curves in space, 30 by 20 on the XY plane: features 1 and 2.
Document plate() {
  Document document;
  document.add("rectangle", {{"point", at(0.0, 0.0, 0.0)}, {"point2", at(30.0, 20.0, 0.0)}});
  document.add("boundedPlane", {{"section", curveRef(1)}});
  return document;
}

}  // namespace

TEST_CASE("an open section is extruded and revolved as a sheet, and a closed one on request") {
  Document document;
  Json sketch = corner();
  document.add("sketch", sketch);
  document.add("extrude", {{"sketch", 1}, {"end", 5.0}});
  REQUIRE(document.bodies().size() == 1);
  CHECK(kindOf(document, "2") == "sheet");
  CHECK(infoOf(document, 2)["kind"] == "sheet");
  const auto stats = bodyOf(document, "2").stats();
  CHECK(stats.valid);
  CHECK_THAT(stats.volume, WithinAbs(0.0, 1e-12));
  CHECK_THAT(stats.area, WithinRel(100.0, 1e-9));
  CHECK(stats.faces == 2);
  CHECK(stats.edges == 7);
  CHECK(hasFace(document, "extrude:2:side:11"));
  checkPoint(faceCentre(document, "extrude:2:side:12"), {10.0, 5.0, 2.5});
  const Json measured = document.measure("body", Json::object());
  CHECK(measured["kind"] == "sheet");
  CHECK_THAT(measured["mass"].get<double>(), WithinAbs(0.0, 1e-12));
  CHECK_THAT(measured["area"].get<double>(), WithinRel(100.0, 1e-9));
  checkPoint(triple(measured["centroid"]), {7.5, 2.5, 2.5}, 1e-9);
  checkHistory(document);
  // Between two limits, along a direction that leans.
  document.update(2, {{"sketch", 1}, {"start", -1.0}, {"end", {{"type", "value"}, {"value", 4.0}}}, {"direction", at(1.0, 0.0, 1.0)}});
  CHECK_THAT(area(document, "2"), WithinRel(10.0 * 5.0 + 10.0 * 5.0 / std::sqrt(2.0), 1e-9));
  document.update(2, {{"sketch", 1}, {"end", 5.0}});

  // A sheet takes no boolean, no draft, and no limit that is not a value.
  CHECK(contains(refusal([&] { document.update(2, {{"sketch", 1}, {"end", 5.0}, {"boolean", "unite"}}); }), "the section is open"));
  CHECK(contains(refusal([&] { document.update(2, {{"sketch", 1}, {"end", {{"type", "throughAll"}}}}); }), "the limits of an extruded sheet are values"));
  CHECK(contains(refusal([&] { document.update(2, {{"sketch", 1}, {"end", 5.0}, {"draft", {{"type", "fromStartLimit"}, {"angle", 3.0}}}}); }),
                 "an extruded sheet has no draft"));
  CHECK(contains(refusal([&] { document.update(2, {{"sketch", 1}, {"end", 5.0}, {"bodyType", "foil"}}); }), "unknown body type"));

  // The section is closed: the same feature gives a solid, its sides under the same names.
  sketch["entities"].push_back(line(13, 3, 1));
  document.update(1, sketch);
  CHECK(kindOf(document, "2") == "solid");
  CHECK(!infoOf(document, 2).contains("kind"));
  CHECK_THAT(volume(document), WithinRel(250.0, 1e-9));
  CHECK(hasFace(document, "extrude:2:side:11"));
  // Closed, it still gives a sheet when one is asked for: the sides alone.
  document.update(2, {{"sketch", 1}, {"end", 5.0}, {"bodyType", "sheet"}});
  CHECK(kindOf(document, "2") == "sheet");
  CHECK(bodyOf(document, "2").stats().faces == 3);
  CHECK_THAT(area(document, "2"), WithinRel((20.0 + 10.0 * std::sqrt(2.0)) * 5.0, 1e-9));
  checkSound(document);
  // A loop and a stray line together are neither.
  sketch["entities"].push_back(point(4, 20.0, 0.0));
  sketch["entities"].push_back(point(5, 25.0, 0.0));
  sketch["entities"].push_back(line(14, 4, 5));
  CHECK(contains(refusal([&] { document.update(1, sketch); document.update(2, {{"sketch", 1}, {"end", 5.0}}); }), "mixes open chains and closed loops"));

  // A line turned about an axis: a cylinder without ends.
  Document turned;
  Json wall = emptySketch(datum("XY"));
  wall["entities"] = {point(1, 5.0, 0.0), point(2, 5.0, 10.0), line(11, 1, 2)};
  turned.add("sketch", wall);
  turned.add("revolve", {{"sketch", 1}, {"axis", axisDatum("Y")}});
  CHECK(kindOf(turned, "2") == "sheet");
  CHECK_THAT(area(turned, "2"), WithinRel(100.0 * pi, 1e-9));
  CHECK(bodyOf(turned, "2").stats().faces == 1);
  CHECK(hasFace(turned, "revolve:2:side:11"));
  checkHistory(turned);
  turned.update(2, {{"sketch", 1}, {"axis", axisDatum("Y")}, {"start", 30.0}, {"end", 120.0}});
  CHECK_THAT(area(turned, "2"), WithinRel(25.0 * pi, 1e-9));
  CHECK(contains(refusal([&] { turned.update(2, {{"sketch", 1}, {"axis", axisDatum("Y")}, {"boolean", "subtract"}}); }), "the section is open"));

  // Two separate chains: a sheet body for each.
  Document twice;
  Json lines = emptySketch(datum("XY"));
  lines["entities"] = {point(1, 0.0, 0.0), point(2, 10.0, 0.0), point(3, 0.0, 5.0), point(4, 10.0, 5.0), line(11, 1, 2), line(21, 3, 4)};
  twice.add("sketch", lines);
  twice.add("extrude", {{"sketch", 1}, {"end", 2.0}});
  REQUIRE(twice.bodies().size() == 2);
  CHECK(infoOf(twice, 2)["bodies"] == Json::array({"2", "2:loop:21"}));
  CHECK_THAT(area(twice, "2:loop:21"), WithinRel(20.0, 1e-9));
  checkSound(twice);
}

TEST_CASE("a lone segment is extruded into a face along any direction that crosses it") {
  const auto checkFace = [](const Document& document, const std::string& body, double expectedArea, int faces, int edges) {
    CHECK(kindOf(document, body) == "sheet");
    const auto stats = bodyOf(document, body).stats();
    CHECK(stats.valid);
    CHECK_THAT(stats.volume, WithinAbs(0.0, 1e-12));
    CHECK_THAT(stats.area, WithinRel(expectedArea, 1e-9));
    CHECK(stats.faces == faces);
    CHECK(stats.edges == edges);
  };
  // A line of a sketch, alone: along the normal, then along its own plane.
  Document document;
  Json sketch = emptySketch(datum("XY"));
  sketch["entities"] = {point(1, 0.0, 0.0), point(2, 10.0, 0.0), line(11, 1, 2)};
  document.add("sketch", sketch);
  document.add("extrude", {{"sketch", 1}, {"end", 5.0}});
  REQUIRE(document.bodies().size() == 1);
  CHECK(infoOf(document, 2)["kind"] == "sheet");
  checkFace(document, "2", 50.0, 1, 4);
  checkPoint(faceCentre(document, "extrude:2:side:11"), {5.0, 0.0, 2.5});
  document.update(2, {{"sketch", 1}, {"end", 5.0}, {"direction", datum("Y")}});
  checkFace(document, "2", 50.0, 1, 4);
  checkPoint(faceCentre(document, "extrude:2:side:11"), {5.0, 2.5, 0.0});
  document.update(2, {{"sketch", 1}, {"start", 1.0}, {"end", 6.0}, {"direction", at(1.0, 1.0, 0.0)}});
  checkFace(document, "2", 50.0 / std::numbers::sqrt2, 1, 4);
  checkPoint(faceCentre(document, "extrude:2:side:11"), {5.0 + 3.5 / std::numbers::sqrt2, 3.5 / std::numbers::sqrt2, 0.0});
  checkSound(document);
  // Along the line itself there is no face to sweep.
  CHECK(contains(refusal([&] { document.update(2, {{"sketch", 1}, {"end", 5.0}, {"direction", datum("X")}}); }),
                 "parallel to a curve of its section"));
  // Two lines at a corner: in their plane, the direction must cross both the same way round.
  document.update(1, corner());
  document.update(2, {{"sketch", 1}, {"end", 5.0}, {"direction", at(1.0, -1.0, 0.0)}});
  checkFace(document, "2", 2.0 * 50.0 / std::numbers::sqrt2, 2, 7);
  CHECK(contains(refusal([&] { document.update(2, {{"sketch", 1}, {"end", 5.0}, {"direction", at(1.0, 1.0, 0.0)}}); }),
                 "the face would lie on itself"));
  CHECK(contains(refusal([&] { document.update(2, {{"sketch", 1}, {"end", 5.0}, {"direction", datum("Y")}}); }),
                 "parallel to a curve of its section"));
  // A closed loop is still not swept along its plane.
  Json closed = corner();
  closed["entities"].push_back(line(13, 3, 1));
  document.update(1, closed);
  CHECK(contains(refusal([&] { document.update(2, {{"sketch", 1}, {"end", 5.0}, {"direction", at(1.0, -1.0, 0.0)}}); }),
                 "lies in the plane of its sketch"));
  CHECK(contains(refusal([&] {
                   document.update(2, {{"sketch", 1}, {"end", 5.0}, {"bodyType", "sheet"}, {"direction", at(1.0, -1.0, 0.0)}});
                 }),
                 "the face would lie on itself"));

  // A line in space spans no plane alone: the direction gives it one.
  Document wire;
  wire.add("line", {{"points", {at(0.0, 0.0, 0.0), at(10.0, 0.0, 0.0)}}});
  CHECK(contains(refusal([&] { wire.add("extrude", {{"section", {curveRef(1)}}, {"end", 5.0}}); }), "all on one straight line"));
  CHECK(contains(refusal([&] { wire.add("extrude", {{"section", {curveRef(1)}}, {"end", 5.0}, {"direction", datum("X")}}); }),
                 "parallel to its section, a straight line"));
  wire.add("extrude", {{"section", {curveRef(1)}}, {"end", 5.0}, {"direction", datum("Z")}});
  REQUIRE(wire.bodies().size() == 1);
  checkFace(wire, "2", 50.0, 1, 4);
  checkPoint(faceCentre(wire, "extrude:2:side:curve:1:line"), {5.0, 0.0, 2.5});
  wire.update(2, {{"section", {curveRef(1)}}, {"start", -2.0}, {"end", 3.0}, {"direction", at(0.0, 3.0, 4.0)}});
  checkFace(wire, "2", 50.0, 1, 4);
  checkPoint(faceCentre(wire, "extrude:2:side:curve:1:line"), {5.0, 0.3, 0.4});
  checkSound(wire);
  // Two segments end to end on one line are one straight section too.
  wire.add("line", {{"points", {at(10.0, 0.0, 0.0), at(16.0, 0.0, 0.0)}}});
  wire.add("extrude", {{"section", {curveRef(1), curveRef(3)}}, {"end", 5.0}, {"direction", datum("Y")}});
  checkFace(wire, "4", 80.0, 2, 7);

  // A face encloses no volume: it is a body of its own, never united with or cut from a solid.
  wire.add("block", {{"origin", {0.0, -5.0, -5.0}}, {"dx", 4.0}, {"dy", 10.0}, {"dz", 10.0}});
  for (const char* boolean : {"unite", "subtract", "intersect"}) {
    CHECK(contains(refusal([&] {
                     wire.add("extrude", {{"section", {curveRef(1)}}, {"end", 5.0}, {"direction", datum("Z")}, {"boolean", boolean}});
                   }),
                   "the section is open"));
  }
  const auto before = wire.bodies().size();
  wire.add("extrude", {{"section", {curveRef(1)}}, {"end", 5.0}, {"direction", datum("Z")}, {"boolean", "none"}});
  CHECK(wire.bodies().size() == before + 1);
  CHECK_THAT(bodyOf(wire, "5").stats().volume, WithinRel(400.0, 1e-9));
  checkSound(wire);
}

TEST_CASE("solids are not combined with sheets, and the features of solids say so on a sheet") {
  Document document = block();
  document.add("sketch", corner());
  document.add("extrude", {{"sketch", 3}, {"end", 50.0}});
  REQUIRE(document.bodies().size() == 2);
  for (const char* type : {"unite", "subtract", "intersect"}) {
    INFO(type);
    CHECK(contains(refusal([&] { document.add(type, {{"target", "2"}, {"tools", {"4"}}}); }), "a sheet body cannot be united, subtracted or intersected"));
  }
  CHECK(contains(refusal([&] { document.add("shell", {{"body", "4"}, {"type", "shellAllFaces"}, {"thickness", 1.0}}); }), "a sheet body cannot be shelled"));
  CHECK(contains(refusal([&] { document.add("offsetFace", {{"body", "4"}, {"faces", {"extrude:4:side:11"}}, {"distance", 1.0}}); }), "a sheet body cannot be offset"));
  CHECK(contains(refusal([&] { document.add("deleteFace", {{"body", "4"}, {"faces", {"extrude:4:side:11"}}}); }), "a sheet body cannot be edited face by face"));
  CHECK(contains(refusal([&] { document.add("trimBody", {{"body", "4"}, {"plane", datum("XZ")}}); }), "a sheet body cannot be trimmed"));
  // A solid swept into the block still finds its target among the bodies, sheets left aside.
  document.add("sketch", circle(faceRef("extrude:2:end"), 30.0, 12.0, 3.0));
  document.add("extrude", {{"sketch", 5}, {"end", -4.0}, {"boolean", "subtract"}, {"target", "2"}});
  CHECK_THAT(volume(document, "2"), WithinRel(blockVolume - 9.0 * pi * 4.0, 1e-9));
  // A sheet is mirrored and scaled like any body.
  document.add("mirrorBody", {{"body", "4"}, {"plane", datum("YZ")}});
  CHECK(kindOf(document, "7") == "sheet");
  CHECK_THAT(area(document, "7"), WithinRel(1000.0, 1e-9));
  checkPoint(faceCentre(bodyOf(document, "7"), "mirror:7:extrude:4:side:12"), {-10.0, 5.0, 25.0});
  checkSound(document);
}

TEST_CASE("a bounded plane fills the loops of a section, holes included") {
  Document document = plate();
  CHECK(kindOf(document, "2") == "sheet");
  CHECK_THAT(area(document, "2"), WithinRel(600.0, 1e-12));
  CHECK(bodyOf(document, "2").stats().faces == 1);
  CHECK(bodyOf(document, "2").stats().edges == 4);
  CHECK(hasFace(document, "boundedPlane:2:face"));
  CHECK(dependsOn(document, 2) == std::vector<std::uint32_t>{1});
  checkHistory(document);
  document.add("circle", {{"center", at(10.0, 10.0, 0.0)}, {"radius", 4.0}});
  document.reorder(3, 2, false);
  document.update(2, {{"section", {curveRef(1), curveRef(3)}}});
  CHECK_THAT(area(document, "2"), WithinRel(600.0 - 16.0 * pi, 1e-9));
  CHECK(bodyOf(document, "2").stats().faces == 1);
  // The rectangle is redrawn: the plane follows. Without it, the plane says what it lost.
  document.update(1, {{"point", at(0.0, 0.0, 0.0)}, {"point2", at(40.0, 20.0, 0.0)}});
  CHECK_THAT(area(document, "2"), WithinRel(800.0 - 16.0 * pi, 1e-9));
  checkSound(document);
  document.setSuppressed(1, true);
  CHECK(contains(errorOf(document, 2), "missing or suppressed"));
  document.setSuppressed(1, false);

  // From a sketch, two separate loops: a sheet each.
  Document sketched;
  Json sketch = rectangle(datum("XY"), 0.0, 0.0, 10.0, 10.0);
  addRectangle(sketch, 21, 20.0, 0.0, 25.0, 10.0);
  sketched.add("sketch", sketch);
  sketched.add("boundedPlane", {{"sketch", 1}});
  CHECK(infoOf(sketched, 2)["bodies"] == Json::array({"2", "2:loop:31"}));
  CHECK_THAT(area(sketched, "2:loop:31"), WithinRel(50.0, 1e-12));
  CHECK(hasFace(bodyOf(sketched, "2:loop:31"), "boundedPlane:2:face:loop:31"));
  checkSound(sketched);
  Document open;
  open.add("sketch", corner());
  CHECK(contains(refusal([&] { open.add("boundedPlane", {{"sketch", 1}}); }), "the profile is open"));
}

TEST_CASE("a sheet is thickened into a solid between two offsets") {
  Document document = plate();
  document.add("thicken", {{"offset2", 3.0}});
  REQUIRE(document.bodies().size() == 2);
  CHECK(kindOf(document, "3") == "solid");
  CHECK(kindOf(document, "2") == "sheet");
  CHECK_THAT(volume(document, "3"), WithinRel(1800.0, 1e-9));
  CHECK(bodyOf(document, "3").stats().faces == 6);
  CHECK(hasFace(bodyOf(document, "3"), "thicken:3:first:boundedPlane:2:face"));
  checkPoint(faceCentre(bodyOf(document, "3"), "thicken:3:second:boundedPlane:2:face"), {15.0, 10.0, 3.0});
  CHECK(infoOf(document, 3)["body"] == "2");
  CHECK(dependsOn(document, 3) == std::vector<std::uint32_t>{2});
  checkHistory(document);
  // On both sides of the sheet, by formulas.
  document.addExpression({"skin", "1", "length"});
  document.update(3, {{"body", "2"}, {"offset1", "-skin"}, {"offset2", "2*skin"}});
  CHECK_THAT(volume(document, "3"), WithinRel(1800.0, 1e-9));
  CHECK_THAT(bodyOf(document, "3").massProperties().centroid[2], WithinAbs(0.5, 1e-9));
  checkPoint(faceCentre(bodyOf(document, "3"), "thicken:3:first:boundedPlane:2:face"), {15.0, 10.0, -1.0});
  document.updateExpression("skin", "2", "");
  CHECK_THAT(volume(document, "3"), WithinRel(3600.0, 1e-9));
  document.update(1, {{"point", at(0.0, 0.0, 0.0)}, {"point2", at(30.0, 10.0, 0.0)}});
  CHECK_THAT(volume(document, "3"), WithinRel(1800.0, 1e-9));
  checkSound(document);
  document.setSuppressed(2, true);
  CHECK(contains(errorOf(document, 3), "the sheet it thickens no longer exists"));
  document.setSuppressed(2, false);
  CHECK(contains(refusal([&] { document.update(3, {{"body", "2"}, {"offset1", 2.0}, {"offset2", 2.0}}); }), "no thickness"));
  CHECK(contains(refusal([&] { document.add("thicken", {{"body", "3"}, {"offset2", 1.0}}); }), "is a solid, not a sheet"));

  // Two faces at a right angle: thickened to one side the corner is filled, to the other it is cut.
  Document bent;
  bent.add("sketch", corner());
  bent.add("extrude", {{"sketch", 1}, {"end", 5.0}});
  bent.add("thicken", {{"offset2", 1.0}});
  bent.add("thicken", {{"body", "2"}, {"offset2", -1.0}});
  const double one = volume(bent, "3");
  const double other = volume(bent, "4");
  CHECK_THAT(std::min(one, other), WithinRel(95.0, 1e-9));
  CHECK_THAT(std::max(one, other), WithinRel(105.0, 1e-9));
  CHECK(bodyOf(bent, "3").stats().faces == 10);
  checkSound(bent);

  // A cylinder without ends: a tube, united with a block it stands on.
  Document tube = block();
  Json wall = emptySketch(datum("XZ"));
  wall["entities"] = {point(1, 5.0, 20.0), point(2, 5.0, 30.0), line(11, 1, 2)};
  tube.add("sketch", wall);
  tube.add("datumAxis", {{"type", "pointAndDirection"}, {"point", at(10.0, 0.0, 0.0)}, {"direction", at(0.0, 0.0, 1.0)}});
  CHECK(errorOf(tube, 3).empty());
  const auto frame = infoOf(tube, 3)["frame"];
  INFO(frame.dump());
  tube.add("revolve", {{"sketch", 3}, {"axis", featureRef(4)}});
  CHECK(kindOf(tube, "5") == "sheet");
  const double lateral = area(tube, "5");
  tube.add("thicken", {{"body", "5"}, {"offset1", -0.5}, {"offset2", 0.5}, {"boolean", "unite"}, {"target", "2"}});
  // A wall of 1 about the sheet: its lateral area times the thickness.
  CHECK_THAT(volume(tube, "2"), WithinRel(blockVolume + lateral * 1.0, 1e-9));
  CHECK(infoOf(tube, 6)["target"] == "2");
  checkSound(tube);
}

namespace {

// The material a ray from `from` along `along` crosses: the second hit less the first, nought for a miss.
double thicknessAlong(const Document& document, const std::string& body, const std::array<double, 3>& from, const std::array<double, 3>& along) {
  const auto hits = bodyOf(document, body).rayHits(from, along, 0.0);
  REQUIRE((hits.empty() || hits.size() == 2));
  return hits.empty() ? 0.0 : hits[1] - hits[0];
}

}  // namespace

TEST_CASE("a sheet is thickened with regions of their own thickness and regions pierced") {
  // Three faces of 10 by 10 in a row on the plane y = 0: x from 0 to 30, z from 0 to 10.
  Document document;
  Json strip = emptySketch(datum("XY"));
  strip["entities"] = {point(1, 0.0, 0.0), point(2, 10.0, 0.0), point(3, 20.0, 0.0), point(4, 30.0, 0.0), line(11, 1, 2), line(12, 2, 3), line(13, 3, 4)};
  document.add("sketch", strip);
  document.add("extrude", {{"sketch", 1}, {"end", 10.0}});
  REQUIRE(bodyOf(document, "2").stats().faces == 3);
  const Json region = {{"faces", {"extrude:2:side:12"}}, {"offset1", 0.0}, {"offset2", 3.0}};
  document.add("thicken", {{"body", "2"}, {"offset2", 2.0}, {"regions", {region}}, {"pierce", {"extrude:2:side:13"}}});
  REQUIRE(document.bodies().size() == 2);
  CHECK(kindOf(document, "3") == "solid");
  // 100 x 2 + 100 x 3; the faces they share in the plane of the sheet and the ends merge, a step of 1 between them.
  CHECK_THAT(volume(document, "3"), WithinRel(500.0, 1e-9));
  CHECK(bodyOf(document, "3").stats().valid);
  CHECK(bodyOf(document, "3").stats().faces == 8);
  CHECK(bodyOf(document, "3").stats().edges == 18);
  const std::array<double, 3> across{0.0, 1.0, 0.0};
  CHECK_THAT(thicknessAlong(document, "3", {5.0, -50.0, 5.0}, across), WithinAbs(2.0, 1e-7));
  CHECK_THAT(thicknessAlong(document, "3", {15.0, -50.0, 5.0}, across), WithinAbs(3.0, 1e-7));
  CHECK(thicknessAlong(document, "3", {25.0, -50.0, 5.0}, across) == 0.0);
  CHECK(hasFace(bodyOf(document, "3"), "thicken:3:second:extrude:2:side:12"));
  checkHistory(document);

  // The middle face pierced leaves two pieces, two bodies; the last face its own offsets on both sides.
  const Json last = {{"faces", {"extrude:2:side:13"}}, {"offset1", -1.0}, {"offset2", 0.5}};
  document.update(3, {{"body", "2"}, {"offset2", 2.0}, {"regions", {last}}, {"pierce", {"extrude:2:side:12"}}});
  REQUIRE(document.bodies().size() == 3);
  CHECK_THAT(volume(document, "3:1") + volume(document, "3:2"), WithinRel(200.0 + 150.0, 1e-9));
  CHECK_THAT(std::min(volume(document, "3:1"), volume(document, "3:2")), WithinRel(150.0, 1e-9));
  CHECK(bodyOf(document, "3:1").stats().faces == 6);
  CHECK(bodyOf(document, "3:2").stats().faces == 6);
  CHECK_THAT(thicknessAlong(document, "3:1", {5.0, -50.0, 5.0}, across) + thicknessAlong(document, "3:2", {5.0, -50.0, 5.0}, across), WithinAbs(2.0, 1e-7));
  CHECK_THAT(thicknessAlong(document, "3:1", {25.0, -50.0, 5.0}, across) + thicknessAlong(document, "3:2", {25.0, -50.0, 5.0}, across), WithinAbs(1.5, 1e-7));
  checkSound(document);

  CHECK(contains(refusal([&] { document.update(3, {{"body", "2"}, {"offset2", 2.0}, {"regions", {last}}, {"pierce", {"extrude:2:side:13"}}}); }), "a face is in region 1 and in the region to pierce"));
  CHECK(contains(refusal([&] { document.update(3, {{"body", "2"}, {"offset2", 2.0}, {"pierce", {"extrude:2:side:11", "extrude:2:side:12", "extrude:2:side:13"}}}); }), "every face of the sheet is pierced"));
  const Json flat = {{"faces", {"extrude:2:side:12"}}, {"offset1", 1.0}, {"offset2", 1.0}};
  CHECK(contains(refusal([&] { document.update(3, {{"body", "2"}, {"offset2", 2.0}, {"regions", {flat}}}); }), "the two offsets of region 1 are the same"));

  // Two faces at a right angle, the second twice as thick: the walls meet at the corner, cut on one side
  // and filled on the other. Inside, 10 x 1 + 10 x 2 less the square of 1 x 2 they share; outside, plus it.
  // Each end stays a face for each face of the sheet, as for a thickening of one offset.
  Document bent;
  bent.add("sketch", corner());
  bent.add("extrude", {{"sketch", 1}, {"end", 5.0}});
  const Json twice = {{"faces", {"extrude:2:side:12"}}, {"offset1", 0.0}, {"offset2", 2.0}};
  bent.add("thicken", {{"body", "2"}, {"offset2", 1.0}, {"regions", {twice}}});
  const Json twiceBack = {{"faces", {"extrude:2:side:12"}}, {"offset1", 0.0}, {"offset2", -2.0}};
  bent.add("thicken", {{"body", "2"}, {"offset2", -1.0}, {"regions", {twiceBack}}});
  const double one = volume(bent, "3");
  const double other = volume(bent, "4");
  CHECK_THAT(std::min(one, other), WithinRel(5.0 * (10.0 + 20.0 - 2.0), 1e-9));
  CHECK_THAT(std::max(one, other), WithinRel(5.0 * (10.0 + 20.0 + 2.0), 1e-9));
  for (const std::string body : {"3", "4"}) {
    INFO(body);
    CHECK(bodyOf(bent, body).stats().valid);
    CHECK(bodyOf(bent, body).stats().faces == 10);
    CHECK(bodyOf(bent, body).stats().edges == 20);
    CHECK_THAT(thicknessAlong(bent, body, {5.0, -50.0, 2.5}, across), WithinAbs(1.0, 1e-7));
    CHECK_THAT(thicknessAlong(bent, body, {-50.0, 5.0, 2.5}, {1.0, 0.0, 0.0}), WithinAbs(2.0, 1e-7));
  }
  checkSound(bent);
}

TEST_CASE("sheets are sewn along the edges they share, into a solid when they enclose a volume") {
  // Two planes that share an edge.
  Document document = plate();
  document.add("rectangle", {{"point", at(0.0, 0.0, 0.0)}, {"point2", at(30.0, 0.0, 10.0)}, {"plane", datum("XZ")}});
  document.add("boundedPlane", {{"section", curveRef(3)}});
  CHECK_THAT(area(document, "4"), WithinRel(300.0, 1e-12));
  document.add("sew", {{"target", "2"}, {"tools", {"4"}}});
  REQUIRE(document.bodies().size() == 1);
  CHECK(kindOf(document, "2") == "sheet");
  CHECK(infoOf(document, 5)["kind"] == "sheet");
  CHECK_THAT(area(document, "2"), WithinRel(900.0, 1e-9));
  CHECK(document.solid()->stats().faces == 2);
  CHECK(document.solid()->stats().edges == 7);
  CHECK(hasFace(document, "boundedPlane:2:face"));
  CHECK(hasFace(document, "boundedPlane:4:face"));
  CHECK(dependsOn(document, 5) == std::vector<std::uint32_t>{2, 4});
  checkHistory(document);
  // Sewn, the two are thickened as one.
  document.add("thicken", {{"offset2", 1.0}});
  CHECK(bodyOf(document, "6").stats().valid);
  // The corner is cut on one side of the sheets and filled on the other.
  const double thick = volume(document, "6");
  CHECK((std::abs(thick - 870.0) < 1e-6 || std::abs(thick - 930.0) < 1e-6));
  checkSound(document);
  // Moved apart, the second no longer shares an edge with the first.
  document.update(3, {{"point", at(0.0, 0.0, 5.0)}, {"point2", at(30.0, 0.0, 15.0)}, {"plane", datum("XZ")}});
  CHECK(contains(errorOf(document, 5), "do not all share an edge within the tolerance"));

  // The six faces of a block, taken one by one as bounded planes and sewn: the block again.
  Document closed = block();
  Json tools = Json::array();
  std::string target;
  for (const std::string name : {"extrude:2:start", "extrude:2:end", "extrude:2:side:11", "extrude:2:side:12", "extrude:2:side:13", "extrude:2:side:14"}) {
    const auto boundary = closed.add("extractCurve", {{"face", faceRef(name)}});
    const auto face = closed.add("boundedPlane", {{"section", curveRef(boundary)}});
    if (target.empty()) {
      target = std::to_string(face);
    } else {
      tools.push_back(std::to_string(face));
    }
  }
  REQUIRE(closed.bodies().size() == 7);
  const auto sewn = closed.add("sew", {{"target", target}, {"tools", tools}, {"tolerance", 1e-4}});
  REQUIRE(closed.bodies().size() == 2);
  CHECK(kindOf(closed, target) == "solid");
  CHECK(infoOf(closed, sewn)["kind"] == "solid");
  CHECK_THAT(volume(closed, target), WithinRel(blockVolume, 1e-9));
  CHECK(bodyOf(closed, target).stats().faces == 6);
  CHECK(bodyOf(closed, target).stats().edges == 12);
  CHECK(bodyOf(closed, target).stats().valid);
  checkHistory(closed);
  // Being a solid, it is subtracted from like any other.
  closed.add("sketch", circle(datum("XY"), 10.0, 10.0, 3.0));
  closed.add("extrude", {{"sketch", sewn + 1}, {"end", {{"type", "throughAll"}}}, {"boolean", "subtract"}, {"target", target}});
  CHECK_THAT(volume(closed, target), WithinRel(blockVolume - 9.0 * pi * height, 1e-9));
  checkSound(closed);

  CHECK(contains(refusal([&] { closed.add("sew", {{"target", "2"}, {"tools", {target}}}); }), "is a solid, not a sheet"));
  Document alone = plate();
  CHECK(contains(refusal([&] { alone.add("sew", {{"target", "2"}, {"tools", Json::array()}}); }), "at least one sheet"));
  CHECK(contains(refusal([&] { alone.add("sew", {{"target", "2"}, {"tools", {"2"}}}); }), "cannot be sewn to itself"));
  CHECK(contains(refusal([&] { alone.add("sew", {{"target", "2"}, {"tools", {"9"}}}); }), "no longer exists"));
}

TEST_CASE("a surface or a solid is built through sections in order") {
  Document document;
  document.add("circle", {{"center", at(0.0, 0.0, 0.0)}, {"radius", 5.0}});
  document.add("circle", {{"center", at(0.0, 0.0, 10.0)}, {"radius", 5.0}});
  document.add("throughCurves", {{"sections", {curveRef(1), curveRef(2)}}, {"ruled", true}});
  CHECK(kindOf(document, "3") == "solid");
  CHECK_THAT(volume(document, "3"), WithinRel(250.0 * pi, 1e-6));
  CHECK(bodyOf(document, "3").stats().faces == 3);
  CHECK(hasFace(document, "throughCurves:3:side:curve:1:circle"));
  checkPoint(faceCentre(document, "throughCurves:3:start"), {0.0, 0.0, 0.0}, 1e-6);
  checkPoint(faceCentre(document, "throughCurves:3:end"), {0.0, 0.0, 10.0}, 1e-6);
  CHECK(dependsOn(document, 3) == std::vector<std::uint32_t>{1, 2});
  checkHistory(document);
  // The second circle shrinks: a frustum.
  document.update(2, {{"center", at(0.0, 0.0, 10.0)}, {"radius", 3.0}});
  CHECK_THAT(volume(document, "3"), WithinRel(pi * 10.0 / 3.0 * (25.0 + 15.0 + 9.0), 1e-6));
  // As a sheet: the side alone.
  document.update(3, {{"sections", {curveRef(1), curveRef(2)}}, {"ruled", true}, {"bodyType", "sheet"}});
  CHECK(kindOf(document, "3") == "sheet");
  CHECK(bodyOf(document, "3").stats().faces == 1);
  CHECK_THAT(area(document, "3"), WithinRel(pi * 8.0 * std::sqrt(104.0), 1e-6));
  // Through a third section, smoothly: more than the two frustums the sections would rule.
  document.add("circle", {{"center", at(0.0, 0.0, 20.0)}, {"radius", 5.0}});
  document.reorder(4, 3, false);
  document.update(3, {{"sections", {curveRef(1), curveRef(2), curveRef(4)}}});
  CHECK(kindOf(document, "3") == "solid");
  CHECK(bodyOf(document, "3").stats().valid);
  const double ruled = 2.0 * pi * 10.0 / 3.0 * 49.0;
  CHECK(volume(document, "3") < ruled);
  CHECK(volume(document, "3") > pi * 9.0 * 20.0);
  document.update(3, {{"sections", {curveRef(1), curveRef(2), curveRef(4)}}, {"ruled", true}});
  CHECK_THAT(volume(document, "3"), WithinRel(ruled, 1e-6));
  checkSound(document);
  document.setSuppressed(2, true);
  CHECK(contains(errorOf(document, 3), "missing or suppressed"));
  document.setSuppressed(2, false);

  // Open sections give a sheet: between two parallel lines, a rectangle.
  Document flat;
  flat.add("line", {{"points", {at(0.0, 0.0, 0.0), at(10.0, 0.0, 0.0)}}});
  flat.add("line", {{"points", {at(0.0, 0.0, 10.0), at(10.0, 0.0, 10.0)}}});
  flat.add("throughCurves", {{"sections", {curveRef(1), curveRef(2)}}});
  CHECK(kindOf(flat, "3") == "sheet");
  CHECK_THAT(area(flat, "3"), WithinRel(100.0, 1e-6));
  CHECK(hasFace(flat, "throughCurves:3:side:curve:1:line"));
  checkHistory(flat);
  CHECK(contains(refusal([&] { flat.update(3, {{"sections", {curveRef(1), curveRef(2)}}, {"bodyType", "solid"}}); }), "needs closed sections"));
  CHECK(contains(refusal([&] { flat.update(3, {{"sections", {curveRef(1)}}}); }), "two sections at least"));
  flat.add("circle", {{"center", at(0.0, 0.0, 20.0)}, {"radius", 5.0}});
  CHECK(contains(refusal([&] { flat.add("throughCurves", {{"sections", {curveRef(1), curveRef(4)}}}); }), "not all open or all closed"));

  // A solid through sections is united with the body it stands on.
  Document based = block();
  based.add("extractCurve", {{"face", faceRef("extrude:2:end")}});
  based.add("rectangle", {{"point", at(10.0, 5.0, 30.0)}, {"point2", at(30.0, 20.0, 30.0)}});
  based.add("throughCurves", {{"sections", {curveRef(3), curveRef(4)}}, {"ruled", true}, {"boolean", "unite"}});
  // Ruled from 40 by 25 to 20 by 15 over a height of 10: the integral of (40 - 20 t)(25 - 10 t).
  CHECK_THAT(volume(based), WithinRel(blockVolume + 10.0 * (1000.0 - 450.0 + 200.0 / 3.0), 1e-9));
  checkSound(based);
}

// Counter-review probes of the in-plane sheet extrusion.
TEST_CASE("counter-review: a diagonal segment in space is one straight section") {
  Document wire;
  wire.add("line", {{"points", {at(0.0, 10.0, 0.0), at(10.0, 0.0, 0.0)}}});
  CHECK_NOTHROW(wire.add("extrude", {{"section", {curveRef(1)}}, {"end", 5.0}, {"direction", datum("Z")}}));
  if (wire.bodies().size() == 1) {
    const auto stats = bodyOf(wire, "2").stats();
    CHECK(stats.valid);
    CHECK_THAT(stats.area, WithinRel(50.0 * std::numbers::sqrt2, 1e-9));
  }
}

TEST_CASE("counter-review: an open arc of a sketch swept along its plane") {
  Document document;
  Json sketch = emptySketch(datum("XY"));
  const double r = 10.0;
  const double a = 10.0 * std::numbers::pi / 180.0;
  const double b = 80.0 * std::numbers::pi / 180.0;
  sketch["entities"] = {point(1, 0.0, 0.0), point(2, r * std::cos(a), r * std::sin(a)), point(3, r * std::cos(b), r * std::sin(b)),
                        {{"id", 11}, {"type", "arc"}, {"center", 1}, {"p1", 2}, {"p2", 3}}};
  document.add("sketch", sketch);
  CHECK_NOTHROW(document.add("extrude", {{"sketch", 1}, {"end", 5.0}, {"direction", datum("X")}}));
  if (document.bodies().size() == 1) {
    const auto stats = bodyOf(document, "2").stats();
    CHECK(stats.valid);
    CHECK(stats.faces == 1);
    CHECK(stats.edges == 4);
    CHECK_THAT(stats.area, WithinRel(r * (std::sin(b) - std::sin(a)) * 5.0, 1e-6));
  }
  // Symmetric about the section, in its plane, through a negative start.
  CHECK_NOTHROW(document.update(2, {{"sketch", 1}, {"start", -3.0}, {"end", 3.0}, {"direction", datum("X")}}));
  CHECK_THAT(bodyOf(document, "2").stats().area, WithinRel(r * (std::sin(b) - std::sin(a)) * 6.0, 1e-6));
}

TEST_CASE("counter-review: collinear segments in space that do not touch") {
  Document wire;
  wire.add("line", {{"points", {at(0.0, 0.0, 0.0), at(10.0, 0.0, 0.0)}}});
  wire.add("line", {{"points", {at(12.0, 0.0, 0.0), at(16.0, 0.0, 0.0)}}});
  CHECK_NOTHROW(wire.add("extrude", {{"section", {curveRef(1), curveRef(2)}}, {"end", 5.0}, {"direction", datum("Y")}}));
  CHECK(wire.bodies().size() == 2);
}

TEST_CASE("counter-review: a closed solid section is still swept obliquely and refused in its plane") {
  Document document = block();
  document.add("sketch", rectangle(datum("XY"), 0.0, 0.0, 10.0, 10.0));
  document.add("extrude", {{"sketch", 3}, {"end", 5.0}, {"direction", at(1.0, 0.0, 1.0)}});
  CHECK_THAT(bodyOf(document, "4").stats().volume, WithinRel(10.0 * 10.0 * 5.0 / std::numbers::sqrt2, 1e-9));
  CHECK(contains(refusal([&] { document.update(4, {{"sketch", 3}, {"end", 5.0}, {"direction", datum("X")}, {"boolean", "unite"}}); }),
                 "lies in the plane of its sketch"));
}

TEST_CASE("counter-review: an arc tangent to the direction only at an end point still sweeps a face") {
  Document document;
  Json sketch = emptySketch(datum("XY"));
  sketch["entities"] = {point(1, 0.0, 0.0), point(2, 10.0, 0.0), point(3, 0.0, 10.0),
                        {{"id", 11}, {"type", "arc"}, {"center", 1}, {"p1", 2}, {"p2", 3}}};
  document.add("sketch", sketch);
  CHECK_NOTHROW(document.add("extrude", {{"sketch", 1}, {"end", 5.0}, {"direction", datum("X")}}));
  if (document.bodies().size() == 1) {
    const auto stats = bodyOf(document, "2").stats();
    CHECK(stats.valid);
    CHECK_THAT(stats.area, WithinRel(50.0, 1e-6));
  }
}

TEST_CASE("counter-review: a zig-zag that is a graph over the direction sweeps two faces") {
  Document document;
  Json sketch = emptySketch(datum("XY"));
  sketch["entities"] = {point(1, 0.0, 0.0), point(2, 10.0, 5.0), point(3, 20.0, 0.0), line(11, 1, 2), line(12, 2, 3)};
  document.add("sketch", sketch);
  document.add("extrude", {{"sketch", 1}, {"end", 5.0}, {"direction", datum("Y")}});
  const auto stats = bodyOf(document, "2").stats();
  CHECK(stats.valid);
  CHECK(stats.faces == 2);
  CHECK(stats.edges == 7);
  CHECK_THAT(stats.area, WithinRel(100.0, 1e-9));
}

TEST_CASE("an open section whose two ends lie on the axis is closed by it and revolved as a solid") {
  // Three sides of a 3 by 10 rectangle, the fourth side on the Y axis.
  Document document;
  Json sketch = emptySketch(datum("XY"));
  sketch["entities"] = {point(1, 0.0, 5.0), point(2, 3.0, 5.0), point(3, 3.0, -5.0), point(4, 0.0, -5.0),
                        line(11, 1, 2), line(12, 2, 3), line(13, 3, 4)};
  document.add("sketch", sketch);
  document.add("revolve", {{"sketch", 1}, {"axis", axisDatum("Y")}});
  CHECK(kindOf(document, "2") == "solid");
  auto stats = bodyOf(document, "2").stats();
  CHECK(stats.valid);
  CHECK_THAT(stats.volume, WithinRel(90.0 * pi, 1e-9));
  CHECK_THAT(stats.area, WithinRel(78.0 * pi, 1e-9));
  CHECK(stats.faces == 3);
  CHECK(stats.edges == 3);
  checkHistory(document);

  // A quarter turn: two flat sides close the sector.
  document.update(2, {{"sketch", 1}, {"axis", axisDatum("Y")}, {"start", 0.0}, {"end", 90.0}});
  stats = bodyOf(document, "2").stats();
  CHECK(stats.valid);
  CHECK_THAT(stats.volume, WithinRel(22.5 * pi, 1e-9));
  CHECK_THAT(stats.area, WithinRel(19.5 * pi + 60.0, 1e-9));
  CHECK(stats.faces == 5);
  CHECK(stats.edges == 9);

  // Asked for, a sheet stays a sheet.
  document.update(2, {{"sketch", 1}, {"axis", axisDatum("Y")}, {"bodyType", "sheet"}});
  CHECK(kindOf(document, "2") == "sheet");
  CHECK_THAT(area(document, "2"), WithinRel(78.0 * pi, 1e-9));
}

TEST_CASE("several open sections with their ends on the axis are each closed by it, and cut a body") {
  // A cylinder of radius 5 from Y -5 to 5, then two counterbores at its ends: radius 3 and depth 2 at the
  // top, radius 2 and depth 2 at the bottom, each drawn as three sides of a rectangle open on the axis.
  const auto counterbores = [](Document& document, double off) {
    Json body = emptySketch(datum("XY"));
    body["entities"] = {point(1, 0.0, -5.0), point(2, 5.0, -5.0), point(3, 5.0, 5.0), point(4, 0.0, 5.0),
                        line(11, 1, 2), line(12, 2, 3), line(13, 3, 4), line(14, 4, 1)};
    document.add("sketch", body);
    document.add("revolve", {{"sketch", 1}, {"axis", axisDatum("Y")}});
    Json cuts = emptySketch(datum("XY"));
    cuts["entities"] = {point(1, 0.0, 5.0), point(2, 3.0, 5.0), point(3, 3.0, 3.0), point(4, off, 3.0),
                        point(5, 0.0, -5.0), point(6, 2.0, -5.0), point(7, 2.0, -3.0), point(8, 0.0, -3.0),
                        line(11, 1, 2), line(12, 2, 3), line(13, 3, 4), line(14, 5, 6), line(15, 6, 7), line(16, 7, 8)};
    document.add("sketch", cuts);
    document.add("revolve", {{"sketch", 3}, {"axis", axisDatum("Y")}, {"boolean", "subtract"}});
  };
  Document document;
  counterbores(document, 0.0);
  REQUIRE(document.bodies().size() == 1);
  const auto stats = bodyOf(document, "2").stats();
  CHECK(stats.valid);
  CHECK_THAT(stats.volume, WithinRel(224.0 * pi, 1e-9));
  CHECK_THAT(stats.area, WithinRel(170.0 * pi, 1e-9));
  CHECK(stats.faces == 7);
  CHECK(stats.edges == 9);
  checkHistory(document);

  // One chain with an end off the axis keeps the section open.
  Document open;
  CHECK(contains(refusal([&] { counterbores(open, 0.5); }), "the section is open"));
}
