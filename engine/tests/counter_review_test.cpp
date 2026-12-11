// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "wireframe_support.hpp"

#include <chrono>
#include <set>

// The cases of the counter-review of 2026-10-13, each as it was reported.

using namespace support;

namespace {

const char* const top = "extrude:2:end";
const std::string s11 = "extrude:2:side:11";
const std::string s12 = "extrude:2:side:12";
const std::string s13 = "extrude:2:side:13";
const std::string s14 = "extrude:2:side:14";

std::string topEdge(const std::string& side) { return "edge(extrude:2:end|" + side + ")"; }

Json delta(double x, double y, double z) { return {{"type", "deltaXyz"}, {"translation", {x, y, z}}}; }

double blendCut(double radius, double length) { return (1.0 - pi / 4.0) * radius * radius * length; }

kernel::FaceGeometry geometryOf(const Document& document, const std::string& name, const std::string& body = "") {
  REQUIRE(!document.bodies().empty());
  const kernel::Solid& solid = body.empty() ? document.bodies().front().solid : bodyOf(document, body);
  const auto face = solid.faceByName(name);
  REQUIRE(hasFace(solid, name));
  return solid.faceGeometry(face.value_or(0));
}

// The block with a hole 6 across through it at a point of its top: features 3 and 4.
Document pierced(double x, double y) {
  Document document = block();
  document.add("sketch", points(faceRef(top), {{x, y}}));
  document.add("hole", {{"sketch", 3}, {"diameter", 6.0}, {"depthLimit", "throughBody"}});
  return document;
}

// A shaft with a shoulder, turned about Z from a sketch on XZ: 10 in radius up to z = 20, 5 up to z = 40.
// Its faces are `revolve:2:side:11` (z = 0), 12, 13 (the shoulder), 14, 15 (z = 40).
Document steppedShaft() {
  Document document;
  Json outline = emptySketch(datum("XZ"));
  outline["entities"] = {point(1, 0.0, 0.0),  point(2, 10.0, 0.0), point(3, 10.0, 20.0), point(4, 5.0, 20.0), point(5, 5.0, 40.0),
                         point(6, 0.0, 40.0), line(11, 1, 2),      line(12, 2, 3),       line(13, 3, 4),      line(14, 4, 5),
                         line(15, 5, 6),      line(16, 6, 1)};
  document.add("sketch", outline);
  document.add("revolve", {{"sketch", 1}, {"axis", axisDatum("Z")}});
  return document;
}

const double shaftVolume = pi * (100.0 * 20.0 + 25.0 * 20.0);

// A sketch with one point on a face, and a flat-bottomed hole 5 deep drilled there, 2 across unless said.
void drillOn(Document& document, const Json& face, double x, double y, double diameter = 2.0) {
  const auto sketch = document.add("sketch", points(face, {{x, y}}));
  document.add("hole", {{"sketch", sketch}, {"diameter", diameter}, {"depthLimit", "value"}, {"depth", 5.0}, {"tipAngle", 0.0}});
}

Json threadsOf(const Document& document) { return document.state()["bodies"][0]["threads"]; }

}  // namespace

TEST_CASE("B1: the planar faces of turned and mirrored shapes look out of the material") {
  Document shaft = steppedShaft();
  CHECK_THAT(volume(shaft), WithinRel(shaftVolume, 1e-9));
  checkPoint(geometryOf(shaft, "revolve:2:side:11").direction, {0.0, 0.0, -1.0}, 1e-9);
  checkPoint(geometryOf(shaft, "revolve:2:side:13").direction, {0.0, 0.0, 1.0}, 1e-9);
  checkPoint(geometryOf(shaft, "revolve:2:side:15").direction, {0.0, 0.0, 1.0}, 1e-9);
  // A sketch under the shaft looks down: x is world X and y is world -Y, and a hole drilled from it goes up into the shaft.
  drillOn(shaft, faceRef("revolve:2:side:11"), 3.0, 2.0);
  checkFrame(infoOf(shaft, 3)["frame"], {0.0, 0.0, 0.0}, {1.0, 0.0, 0.0}, {0.0, -1.0, 0.0}, {0.0, 0.0, -1.0});
  CHECK_THAT(volume(shaft), WithinRel(shaftVolume - 5.0 * pi, 1e-9));
  checkPoint(faceCentre(shaft, "hole:4:1:end"), {3.0, -2.0, 5.0}, 1e-7);
  // On the shoulder, which looks up.
  drillOn(shaft, faceRef("revolve:2:side:13"), 7.5, 0.0);
  checkFrame(infoOf(shaft, 5)["frame"], {0.0, 0.0, 20.0}, {1.0, 0.0, 0.0}, {0.0, 1.0, 0.0}, {0.0, 0.0, 1.0});
  CHECK_THAT(volume(shaft), WithinRel(shaftVolume - 10.0 * pi, 1e-9));
  checkPoint(faceCentre(shaft, "hole:6:1:end"), {7.5, 0.0, 15.0}, 1e-7);
  checkSound(shaft);

  // The walls of a groove face each other, and the upper one moved up widens the groove.
  Document grooved;
  grooved.add("cylinder", {{"diameter", 20.0}, {"height", 40.0}});
  grooved.add("groove", {{"face", faceRef("cylinder:1:wall")}, {"diameter", 16.0}, {"width", 4.0}});
  const std::string upper = faceCentre(grooved, "groove:2:side:2")[2] > 20.0 ? "groove:2:side:2" : "groove:2:side:3";
  const std::string lower = upper == "groove:2:side:2" ? "groove:2:side:3" : "groove:2:side:2";
  checkPoint(geometryOf(grooved, upper).direction, {0.0, 0.0, -1.0}, 1e-9);
  checkPoint(geometryOf(grooved, lower).direction, {0.0, 0.0, 1.0}, 1e-9);
  const double before = volume(grooved);
  grooved.add("moveFace", {{"faces", {upper}}, {"motion", delta(0.0, 0.0, 1.0)}});
  CHECK_THAT(volume(grooved), WithinRel(before - 36.0 * pi, 1e-9));
  checkPoint(faceCentre(grooved, upper), {0.0, 0.0, 23.0}, 1e-7);
  // A sketch on the lower wall looks up; a pocket in the upper one is cut upwards.
  drillOn(grooved, faceRef(lower), 9.0, 0.0, 1.0);
  checkFrame(infoOf(grooved, 4)["frame"], {0.0, 0.0, 18.0}, {1.0, 0.0, 0.0}, {0.0, 1.0, 0.0}, {0.0, 0.0, 1.0});
  CHECK_THAT(volume(grooved), WithinRel(before - 36.0 * pi - 1.25 * pi, 1e-6));
  grooved.add("pocket", {{"face", faceRef(upper)}, {"point", at(-9.0, 0.0, 23.0)}, {"diameter", 1.0}, {"depth", 2.0}});
  CHECK_THAT(volume(grooved), WithinRel(before - 36.0 * pi - 1.25 * pi - 0.5 * pi, 1e-6));
  checkPoint(faceCentre(grooved, "pocket:6:end"), {-9.0, 0.0, 25.0}, 1e-7);
  checkSound(grooved);

  // The floor of a slot as long as it is wide, which is turned whole: it looks up.
  Document slotted = block();
  slotted.add("slot", {{"face", faceRef(top)}, {"width", 6.0}, {"depth", 3.0}, {"length", 6.0}});
  checkPoint(geometryOf(slotted, "slot:3:side:1").direction, {0.0, 0.0, 1.0}, 1e-9);
  drillOn(slotted, faceRef("slot:3:side:1"), 20.0, 12.5);
  checkFrame(infoOf(slotted, 4)["frame"], {0.0, 0.0, 17.0}, {1.0, 0.0, 0.0}, {0.0, 1.0, 0.0}, {0.0, 0.0, 1.0});
  CHECK_THAT(volume(slotted), WithinRel(blockVolume - 27.0 * pi - 5.0 * pi, 1e-9));
  checkPoint(faceCentre(slotted, "hole:5:1:end"), {20.0, 12.5, 12.0}, 1e-7);
  checkSound(slotted);

  // A block and a shaft reflected: every face of the image looks out of it.
  Document mirrored = block();
  mirrored.add("mirrorBody", {{"plane", datum("YZ")}});
  checkPoint(geometryOf(mirrored, "mirror:3:extrude:2:end", "3").direction, {0.0, 0.0, 1.0}, 1e-9);
  checkPoint(geometryOf(mirrored, "mirror:3:extrude:2:start", "3").direction, {0.0, 0.0, -1.0}, 1e-9);
  checkPoint(geometryOf(mirrored, "mirror:3:extrude:2:side:12", "3").direction, {-1.0, 0.0, 0.0}, 1e-9);
  checkPoint(geometryOf(mirrored, "mirror:3:extrude:2:side:14", "3").direction, {1.0, 0.0, 0.0}, 1e-9);
  checkPoint(geometryOf(mirrored, "mirror:3:extrude:2:side:11", "3").direction, {0.0, -1.0, 0.0}, 1e-9);
  drillOn(mirrored, {{"type", "face"}, {"name", "mirror:3:extrude:2:end"}, {"body", "3"}}, -10.0, 5.0);
  CHECK_THAT(volume(mirrored, "3"), WithinRel(blockVolume - 5.0 * pi, 1e-9));
  CHECK_THAT(volume(mirrored, "2"), WithinRel(blockVolume, 1e-9));
  checkPoint(faceCentre(bodyOf(mirrored, "3"), "hole:5:1:end"), {-10.0, 5.0, 15.0}, 1e-7);
  mirrored.add("moveFace", {{"faces", {"mirror:3:extrude:2:side:12"}}, {"body", "3"}, {"motion", delta(-5.0, 0.0, 0.0)}});
  CHECK_THAT(volume(mirrored, "3"), WithinRel(45.0 * depth * height - 5.0 * pi, 1e-9));
  checkSound(mirrored);

  Document turnedOver = steppedShaft();
  turnedOver.add("mirrorBody", {{"plane", datum("XY")}});
  checkPoint(geometryOf(turnedOver, "mirror:3:revolve:2:side:11", "3").direction, {0.0, 0.0, 1.0}, 1e-9);
  checkPoint(geometryOf(turnedOver, "mirror:3:revolve:2:side:13", "3").direction, {0.0, 0.0, -1.0}, 1e-9);
  checkPoint(geometryOf(turnedOver, "mirror:3:revolve:2:side:15", "3").direction, {0.0, 0.0, -1.0}, 1e-9);
  drillOn(turnedOver, {{"type", "face"}, {"name", "mirror:3:revolve:2:side:13"}, {"body", "3"}}, 7.5, 0.0);
  CHECK_THAT(volume(turnedOver, "3"), WithinRel(shaftVolume - 5.0 * pi, 1e-9));
  checkPoint(faceCentre(bodyOf(turnedOver, "3"), "hole:5:1:end"), {7.5, 0.0, -15.0}, 1e-7);
  checkSound(turnedOver);
}

TEST_CASE("B2: a planar face moved next to a blend leaves the blend its radius and the other faces where they are") {
  const double expected = 45.0 * depth * height - blendCut(3.0, depth);
  const std::string blend = "fillet:3:" + topEdge(s12);
  const auto blended = [&] {
    Document document = block();
    document.add("edgeBlend", {{"edges", {topEdge(s12)}}, {"radius", 3.0}});
    return document;
  };
  const auto check = [&](const Document& document, double volumeExpected, double xMax, double zMax) {
    CHECK_THAT(volume(document), WithinRel(volumeExpected, 1e-9));
    CHECK_THAT(geometryOf(document, blend).radius, WithinRel(3.0, 1e-9));
    CHECK_THAT(document.solid()->extentAlong({0.0, 0.0, 0.0}, {1.0, 0.0, 0.0})[1], WithinAbs(xMax, 1e-6));
    CHECK_THAT(document.solid()->extentAlong({0.0, 0.0, 0.0}, {0.0, 0.0, 1.0})[1], WithinAbs(zMax, 1e-6));
    CHECK(document.solid()->stats().faces == 7);
    checkSound(document);
  };
  Document moved = blended();
  moved.add("moveFace", {{"faces", {s12}}, {"motion", delta(5.0, 0.0, 0.0)}});
  check(moved, expected, 45.0, 20.0);
  Document raised = blended();
  raised.add("moveFace", {{"faces", {top}}, {"motion", delta(0.0, 0.0, 5.0)}});
  check(raised, width * depth * 25.0 - blendCut(3.0, depth), 40.0, 25.0);
  Document replaced = blended();
  replaced.add("datumPlane", {{"type", "yczc"}, {"distance", 45.0}});
  replaced.add("replaceFace", {{"faces", {s12}}, {"replacement", featureRef(4)}});
  check(replaced, expected, 45.0, 20.0);
  Document region = blended();
  region.add("offsetRegion", {{"faces", {s12}}, {"distance", 5.0}});
  check(region, expected, 45.0, 20.0);
  // Offset Face rebuilds nothing: it says what the face runs into.
  Document offset = blended();
  const std::string refused = refusal([&] { offset.add("offsetFace", {{"faces", {s12}}, {"distance", 5.0}}); });
  CHECK(contains(refused, "runs smoothly into " + blend));
  CHECK_THAT(volume(offset), WithinRel(blockVolume - blendCut(3.0, depth), 1e-12));
  // The face and its blend together are one skin that moves as one.
  offset.add("offsetFace", {{"faces", {s12, blend, top}}, {"distance", 1.0}});
  CHECK_THAT(geometryOf(offset, blend).radius, WithinRel(4.0, 1e-9));
  CHECK_THAT(volume(offset), WithinRel(41.0 * depth * 21.0 - blendCut(4.0, depth), 1e-9));
  // A chamfer is two sharp edges: the face moves and the chamfer stays in its plane.
  Document chamfered = block();
  chamfered.add("chamfer", {{"edges", {topEdge(s12)}}, {"distance", 3.0}});
  chamfered.add("moveFace", {{"faces", {s12}}, {"motion", delta(5.0, 0.0, 0.0)}});
  CHECK_THAT(volume(chamfered), WithinRel(21700.0, 1e-9));
  // The top tilted next to its blend: the blend is rebuilt on the tilted edge.
  Document tilted = blended();
  const Json hinge = {{"type", "vector"}, {"point", {0.0, 12.5, 20.0}}, {"direction", {1.0, 0.0, 0.0}}};
  tilted.add("moveFace", {{"faces", {top}}, {"motion", {{"type", "angle"}, {"axis", hinge}, {"angle", 10.0}}}});
  CHECK(tilted.solid()->stats().valid);
  CHECK(tilted.solid()->stats().faces == 7);
  CHECK_THAT(tilted.solid()->extentAlong({0.0, 0.0, 0.0}, {1.0, 0.0, 0.0})[1], WithinAbs(40.0, 1e-6));
  checkPoint(geometryOf(tilted, top).direction, {0.0, -std::sin(10.0 * pi / 180.0), std::cos(10.0 * pi / 180.0)}, 1e-9);
}

TEST_CASE("B3: a hole, a pocket or a boss moved as a whole still opens on the face it opened on") {
  Document pocketed = block();
  pocketed.add("pocket", {{"face", faceRef(top)}, {"point", at(10.0, 12.5, 0.0)}, {"diameter", 6.0}, {"depth", 8.0}});
  const Json pocket = {"pocket:3:wall", "pocket:3:end"};
  pocketed.add("moveFace", {{"faces", pocket}, {"motion", delta(0.0, 0.0, -5.0)}});
  CHECK_THAT(volume(pocketed), WithinRel(blockVolume - 9.0 * pi * 13.0, 1e-9));
  CHECK_THAT(geometryOf(pocketed, top).area, WithinRel(1000.0 - 9.0 * pi, 1e-9));
  checkPoint(faceCentre(pocketed, "pocket:3:end"), {10.0, 12.5, 7.0}, 1e-7);
  CHECK(pocketed.solid()->stats().faces == 8);
  checkSound(pocketed);
  // Moved up, its floor rises; moved down and aside, its wall is prolonged straight up.
  pocketed.update(4, {{"faces", pocket}, {"motion", delta(0.0, 0.0, 3.0)}});
  CHECK_THAT(volume(pocketed), WithinRel(blockVolume - 9.0 * pi * 5.0, 1e-9));
  pocketed.update(4, {{"faces", pocket}, {"motion", delta(12.0, 2.0, -5.0)}, {"behavior", "cutAndPaste"}});
  CHECK_THAT(volume(pocketed), WithinRel(blockVolume - 9.0 * pi * 13.0, 1e-9));
  checkPoint(faceCentre(pocketed, "pocket:3:end"), {22.0, 14.5, 7.0}, 1e-7);
  CHECK_THAT(geometryOf(pocketed, top).area, WithinRel(1000.0 - 9.0 * pi, 1e-9));
  // A copy below the original would be a closed void: it is refused.
  pocketed.remove(4);
  CHECK(contains(refusal([&] {
                   pocketed.add("patternFace", {{"faces", pocket}, {"layout", "linear"},
                                                {"direction1", {{"direction", axisDatum("Z")}, {"count", 2}, {"pitch", -9.0}}}});
                 }),
                 "does not fit the body"));

  const double drilled = blockVolume - 9.0 * pi * height;
  Document through = pierced(10.0, 12.5);
  through.add("moveFace", {{"faces", {"hole:4:1:wall"}}, {"motion", delta(0.0, 0.0, 5.0)}});
  CHECK_THAT(volume(through), WithinRel(drilled, 1e-9));
  CHECK(through.solid()->stats().faces == 7);
  CHECK_THAT(geometryOf(through, "extrude:2:start").area, WithinRel(1000.0 - 9.0 * pi, 1e-9));
  // Turned by 30 degrees about a line through its middle: a through hole at 30 degrees.
  const Json across = {{"type", "vector"}, {"point", {10.0, 12.5, 10.0}}, {"direction", {0.0, 1.0, 0.0}}};
  through.update(5, {{"faces", {"hole:4:1:wall"}}, {"motion", {{"type", "angle"}, {"axis", across}, {"angle", 30.0}}}});
  CHECK_THAT(volume(through), WithinRel(blockVolume - 9.0 * pi * height / std::cos(30.0 * pi / 180.0), 1e-7));
  CHECK(through.solid()->stats().faces == 7);
  CHECK_THAT(geometryOf(through, top).area, WithinRel(1000.0 - 9.0 * pi / std::cos(30.0 * pi / 180.0), 1e-7));
  checkSound(through);
  // Between two points at different heights.
  through.update(5, {{"faces", {"hole:4:1:wall"}}, {"motion", {{"type", "pointToPoint"}, {"point", at(0.0, 0.0, 0.0)}, {"point2", at(5.0, 0.0, -7.0)}}}});
  CHECK_THAT(volume(through), WithinRel(drilled, 1e-9));
  checkPoint(faceCentre(through, "hole:4:1:wall"), {15.0, 12.5, 10.0}, 1e-6);

  // A boss moved up: its wall comes down to the face it stood on.
  Document bossed = block();
  bossed.add("boss", {{"face", faceRef(top)}, {"point", at(10.0, 10.0, 20.0)}, {"diameter", 8.0}, {"height", 5.0}});
  bossed.add("moveFace", {{"faces", {"boss:3:wall", "boss:3:end"}}, {"motion", delta(0.0, 0.0, 5.0)}});
  CHECK_THAT(volume(bossed), WithinRel(blockVolume + 16.0 * pi * 10.0, 1e-9));
  checkPoint(faceCentre(bossed, "boss:3:end"), {10.0, 10.0, 30.0}, 1e-7);
  CHECK(bossed.solid()->stats().faces == 8);
  checkSound(bossed);
  // A tapered pocket cannot be prolonged straight: refused, not buried.
  Document tapered = block();
  tapered.add("pocket", {{"face", faceRef(top)}, {"point", at(10.0, 12.5, 0.0)}, {"diameter", 6.0}, {"depth", 4.0}, {"taperAngle", 10.0}});
  CHECK(contains(refusal([&] { tapered.add("moveFace", {{"faces", pocket}, {"motion", delta(0.0, 0.0, -5.0)}}); }),
                 "cannot be prolonged straight"));
}

TEST_CASE("B4: one of several blends that meet at corners is resized without rounding the edges next to it") {
  const Json all = {topEdge(s11), topEdge(s12), topEdge(s13), topEdge(s14)};
  Document direct = block();
  direct.add("edgeBlend", {{"sets", {{{"edges", {topEdge(s11)}}, {"radius", 3.0}},
                                     {{"edges", {topEdge(s12), topEdge(s13), topEdge(s14)}}, {"radius", 2.0}}}}});
  CHECK(direct.solid()->stats().faces == 10);
  CHECK_THAT(volume(direct), WithinAbs(19849.77, 0.01));

  Document document = block();
  document.add("edgeBlend", {{"edges", all}, {"radius", 2.0}});
  document.add("resizeBlend", {{"faces", {"fillet:3:" + topEdge(s11)}}, {"radius", 3.0}});
  CHECK(document.solid()->stats().faces == 10);
  CHECK_THAT(volume(document), WithinRel(volume(direct), 1e-9));
  CHECK_THAT(geometryOf(document, "fillet:3:" + topEdge(s11)).radius, WithinRel(3.0, 1e-9));
  for (const std::string& side : {s12, s13, s14}) {
    CHECK_THAT(geometryOf(document, "fillet:3:" + topEdge(side)).radius, WithinRel(2.0, 1e-9));
  }
  for (const auto& name : document.solid()->faceNames()) {
    INFO(name);
    CHECK(!contains(name, "reblend"));
  }
  checkSound(document);
  // A side moved next to the four blends: they are rebuilt together.
  document.add("moveFace", {{"faces", {s12}}, {"motion", delta(5.0, 0.0, 0.0)}});
  CHECK(document.solid()->stats().faces == 10);
  Document wider;
  wider.add("sketch", rectangle(datum("XY"), 0.0, 0.0, 45.0, depth));
  wider.add("extrude", {{"sketch", 1}, {"end", height}});
  wider.add("edgeBlend", {{"sets", {{{"edges", {topEdge(s11)}}, {"radius", 3.0}},
                                    {{"edges", {topEdge(s12), topEdge(s13), topEdge(s14)}}, {"radius", 2.0}}}}});
  CHECK_THAT(volume(document), WithinRel(volume(wider), 1e-9));
}

TEST_CASE("B5: a round face is not offset through its own axis") {
  Document drilled = pierced(8.0, 8.0);
  for (const double distance : {3.0, 4.0, 10.0}) {
    CHECK(contains(refusal([&] { drilled.add("offsetRegion", {{"faces", {"hole:4:1:wall"}}, {"distance", distance}}); }),
                   "would pass through its own axis"));
    CHECK(contains(refusal([&] { drilled.add("offsetFace", {{"faces", {"hole:4:1:wall"}}, {"distance", distance}}); }),
                   "would pass through its own axis"));
  }
  drilled.add("offsetRegion", {{"faces", {"hole:4:1:wall"}}, {"distance", 2.0}});
  CHECK_THAT(geometryOf(drilled, "hole:4:1:wall").radius, WithinRel(1.0, 1e-9));
  CHECK_THAT(volume(drilled), WithinRel(blockVolume - pi * height, 1e-9));

  Document bossed = block();
  bossed.add("boss", {{"face", faceRef(top)}, {"point", at(10.0, 10.0, 20.0)}, {"diameter", 6.0}, {"height", 5.0}});
  CHECK(contains(refusal([&] { bossed.add("offsetRegion", {{"faces", {"boss:3:wall"}}, {"distance", -4.0}}); }),
                 "would pass through its own axis"));
  CHECK(contains(refusal([&] { bossed.add("offsetFace", {{"faces", {"boss:3:wall"}}, {"distance", -3.0}}); }),
                 "would pass through its own axis"));
  bossed.add("offsetFace", {{"faces", {"boss:3:wall"}}, {"distance", -1.0}});
  CHECK_THAT(volume(bossed), WithinRel(blockVolume + 4.0 * pi * 5.0, 1e-9));
}

TEST_CASE("Delete Face by hole size takes every round hole of the body no wider than the size") {
  Document document = pierced(8.0, 8.0);
  document.add("sketch", points(faceRef(top), {{30.0, 15.0}}));
  document.add("hole", {{"sketch", 5}, {"diameter", 10.0}, {"depthLimit", "throughBody"}});
  const double drilled = blockVolume - 9.0 * pi * height - 25.0 * pi * height;
  CHECK_THAT(volume(document), WithinRel(drilled, 1e-9));
  // The hole of 10 is wider than the size: it stays.
  document.add("deleteFace", {{"faces", {"hole:4:1:wall"}}, {"holeSize", 8.0}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - 25.0 * pi * height, 1e-9));
  // A face of the block only says the body.
  document.update(7, {{"faces", {"extrude:2:side:11"}}, {"holeSize", 8.0}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - 25.0 * pi * height, 1e-9));
  CHECK(contains(refusal([&] { document.update(7, {{"faces", {"extrude:2:side:11"}}, {"holeSize", 5.0}}); }), "no round hole of the body is as narrow"));
  document.update(7, {{"faces", {"hole:4:1:wall"}}, {"holeSize", 10.0}});
  const auto stats = document.solid()->stats();
  CHECK_THAT(stats.volume, WithinRel(blockVolume, 1e-9));
  CHECK_THAT(stats.area, WithinRel(2.0 * (width * depth + width * height + depth * height), 1e-9));
  CHECK(stats.faces == 6);
  CHECK(stats.edges == 12);
  CHECK(stats.valid);
  CHECK(contains(refusal([&] { document.update(7, {{"faces", {"hole:4:1:wall"}}, {"holeSize", 0.0}}); }), "must be strictly positive"));
}

TEST_CASE("Delete Face by hole size leaves concave blends and the round ends of a slot") {
  Document document = block();
  document.add("slot", {{"face", faceRef(top)}, {"shape", "uSlot"}, {"width", 6.0}, {"depth", 4.0}, {"cornerRadius", 1.0}, {"length", 20.0}});
  const auto slotted = document.solid()->stats();
  const kernel::Solid& slot = document.bodies().front().solid;
  std::set<long> concave;
  for (std::uint32_t id = 1; id <= slot.faceNames().size(); ++id) {
    const kernel::FaceGeometry face = slot.faceGeometry(id, false);
    if (face.kind == kernel::FaceGeometry::Kind::Cylinder && face.inward) {
      concave.insert(std::lround(face.radius * 10.0));
    }
  }
  REQUIRE(concave == std::set<long>{10, 30});
  CHECK(contains(refusal([&] { document.add("deleteFace", {{"faces", {top}}, {"holeSize", 7.0}}); }), "no round hole of the body is as narrow"));

  document.add("sketch", points(faceRef(top), {{4.0, 4.0}}));
  document.add("hole", {{"sketch", 4}, {"diameter", 4.0}, {"depthLimit", "value"}, {"depth", 8.0}, {"form", "counterbored"}, {"cboreDiameter", 7.0}, {"cboreDepth", 2.0}});
  REQUIRE(volume(document) < slotted.volume - 16.0 * pi);
  CHECK(contains(refusal([&] { document.add("deleteFace", {{"faces", {top}}, {"holeSize", 3.0}}); }), "no round hole of the body is as narrow"));
  document.add("deleteFace", {{"faces", {top}}, {"holeSize", 4.0}});
  const auto stats = document.solid()->stats();
  CHECK_THAT(stats.volume, WithinRel(slotted.volume, 1e-9));
  CHECK_THAT(stats.area, WithinRel(slotted.area, 1e-9));
  CHECK(stats.faces == slotted.faces);
  CHECK(stats.edges == slotted.edges);
  CHECK(stats.valid);
}

TEST_CASE("An edit of faces is given up when it takes more memory than it may, and says so") {
  // A limit below what the engine already holds: the first step polled gives up.
  Document document = pierced(8.0, 8.0);
  const long previous = kernel::setEditMemoryLimit(-1000000);
  const std::string refused = refusal([&] { document.add("deleteFace", {{"faces", {"hole:4:1:wall"}}}); });
  kernel::setEditMemoryLimit(previous);
  CHECK(contains(refused, "MB more memory"));
  CHECK_THAT(volume(document), WithinRel(blockVolume - 9.0 * pi * height, 1e-12));
  document.add("deleteFace", {{"faces", {"hole:4:1:wall"}}});
  CHECK_THAT(volume(document), WithinRel(blockVolume, 1e-9));
}

TEST_CASE("M1: the removal of faces is given up when it runs out of time, and says so") {
  // Out of time before it starts: the plainest body is refused, and left as it was.
  Document document = pierced(8.0, 8.0);
  const double previous = kernel::setEditTimeLimit(0.0);
  const std::string refused = refusal([&] { document.add("deleteFace", {{"faces", {"hole:4:1:wall"}}}); });
  const std::string moved = refusal([&] { document.add("moveFace", {{"faces", {top}}, {"motion", delta(0.0, 0.0, 1.0)}}); });
  kernel::setEditTimeLimit(previous);
  CHECK(contains(refused, "was given up after 0 seconds"));
  CHECK(contains(moved, "was given up after 0 seconds"));
  CHECK_THAT(volume(document), WithinRel(blockVolume - 9.0 * pi * height, 1e-12));
  document.add("deleteFace", {{"faces", {"hole:4:1:wall"}}});
  CHECK_THAT(volume(document), WithinRel(blockVolume, 1e-9));

  // The body the review froze the engine on: holes, four blends that meet at
  // corners, one of them rebuilt alone by hand so that it runs round the
  // corners down the sides.
  Document plate = block();
  plate.add("sketch", points(faceRef(top), {{4.0, 4.0}}));
  plate.add("hole", {{"sketch", 3}, {"diameter", 3.0}, {"depthLimit", "throughBody"}});
  plate.add("pattern", {{"features", {4}}, {"layout", "linear"},
                        {"direction1", {{"direction", axisDatum("X")}, {"count", 3}, {"pitch", 8.0}}},
                        {"direction2", {{"direction", axisDatum("Y")}, {"count", 2}, {"pitch", 5.5}}}});
  const Json all = {topEdge(s11), topEdge(s12), topEdge(s13), topEdge(s14)};
  plate.add("edgeBlend", {{"edges", all}, {"radius", 1.0}});
  const std::string setup = refusal([&] {
    plate.add("deleteFace", {{"faces", {"fillet:6:" + topEdge(s11)}}});
    plate.add("edgeBlend", {{"edges", {topEdge(s11)}}, {"radius", 1.5}});
  });
  INFO("setup: " << setup);
  Json blends = Json::array();
  for (const auto& name : plate.solid()->faceNames()) {
    if (name.starts_with("fillet:")) {
      blends.push_back(name);
    }
  }
  kernel::setEditTimeLimit(3.0);
  const auto started = std::chrono::steady_clock::now();
  const std::string answer = refusal([&] { plate.add("deleteFace", {{"faces", blends}}); });
  const double seconds = std::chrono::duration<double>(std::chrono::steady_clock::now() - started).count();
  kernel::setEditTimeLimit(previous);
  INFO("answer: " << answer << " after " << seconds << " s");
  CHECK(seconds < 30.0);
  CHECK(plate.solid()->stats().valid);
}

TEST_CASE("M1: an edit of faces made of several steps answers within one limit") {
  // A side of a block blended all round its top: the blends are removed, the side moved, the blends
  // rebuilt, each step checked.
  const auto blended = [] {
    Document document = block();
    document.add("edgeBlend", {{"edges", {topEdge(s11), topEdge(s12), topEdge(s13), topEdge(s14)}}, {"radius", 2.0}});
    return document;
  };
  const Json side = {"extrude:2:side:12"};
  const double before = volume(blended());
  const double blendArea = (1.0 - pi / 4.0) * 4.0;
  // The quickest of two runs: the first pays for what the library sets up once.
  double whole = 1e9;
  for (int run = 0; run < 2; ++run) {
    Document timed = blended();
    const auto started = std::chrono::steady_clock::now();
    timed.add("moveFace", {{"faces", side}, {"motion", delta(-10.0, 0.0, 0.0)}});
    whole = std::min(whole, std::chrono::duration<double>(std::chrono::steady_clock::now() - started).count());
    CHECK_THAT(volume(timed), WithinRel(before - 10.0 * (25.0 * 20.0 - 2.0 * blendArea), 1e-7));
    CHECK(timed.solid()->stats().valid);
  }

  // A quarter of the time the whole edit takes.
  Document limited = blended();
  const double previous = kernel::setEditTimeLimit(whole / 4.0);
  const auto started = std::chrono::steady_clock::now();
  const std::string answer = refusal([&] { limited.add("moveFace", {{"faces", side}, {"motion", delta(-10.0, 0.0, 0.0)}}); });
  const double seconds = std::chrono::duration<double>(std::chrono::steady_clock::now() - started).count();
  kernel::setEditTimeLimit(previous);
  INFO("answer: " << answer << " after " << seconds << " s of " << whole << " s");
  CHECK(contains(answer, "was given up after"));
  CHECK_THAT(volume(limited), WithinRel(before, 1e-12));
  CHECK(seconds < whole * 1.2);

  // No time at all: refused before any step, the body as it was.
  Document none = blended();
  kernel::setEditTimeLimit(0.0);
  const std::string refused = refusal([&] { none.add("moveFace", {{"faces", side}, {"motion", delta(-10.0, 0.0, 0.0)}}); });
  kernel::setEditTimeLimit(previous);
  CHECK(contains(refused, "was given up after 0 seconds"));
  CHECK_THAT(volume(none), WithinRel(before, 1e-12));
  CHECK(none.solid()->stats().valid);
}

TEST_CASE("M2: a solid sewn from sheets, flat or curved, is blended and chamfered like any other") {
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
  closed.add("sew", {{"target", target}, {"tools", tools}, {"tolerance", 1e-4}});
  REQUIRE(bodyOf(closed, target).stats().edges == 12);
  CHECK_THAT(volume(closed, target), WithinRel(blockVolume, 1e-9));
  const auto edges = bodyOf(closed, target).edgeNames();
  for (std::uint32_t id = 1; id <= edges.size(); ++id) {
    INFO(edges[id - 1]);
    const double length = bodyOf(closed, target).edgeLength(id);
    const auto blend = closed.add("edgeBlend", {{"edges", {edges[id - 1]}}, {"radius", 1.0}, {"body", target}});
    CHECK_THAT(volume(closed, target), WithinRel(blockVolume - blendCut(1.0, length), 1e-9));
    CHECK(bodyOf(closed, target).stats().faces == 7);
    closed.remove(blend);
    const auto chamfer = closed.add("chamfer", {{"edges", {edges[id - 1]}}, {"distance", 1.0}, {"body", target}});
    CHECK_THAT(volume(closed, target), WithinRel(blockVolume - 0.5 * length, 1e-9));
    closed.remove(chamfer);
  }
  // A can: a circle extruded as a sheet, closed by two discs.
  Document can;
  can.add("circle", {{"radius", 10.0}});
  can.add("extrude", {{"section", curveRef(1)}, {"end", 20.0}, {"bodyType", "sheet"}});
  can.add("boundedPlane", {{"section", curveRef(1)}});
  can.add("circle", {{"radius", 10.0}, {"center", at(0.0, 0.0, 20.0)}});
  can.add("boundedPlane", {{"section", curveRef(4)}});
  can.add("sew", {{"target", "2"}, {"tools", {"3", "5"}}, {"tolerance", 1e-4}});
  REQUIRE(can.bodies().size() == 1);
  CHECK_THAT(volume(can), WithinRel(2000.0 * pi, 1e-9));
  CHECK(can.solid()->stats().faces == 3);
  CHECK(can.solid()->stats().edges == 3);
  // The same can extruded as a solid, for the counts a blend leaves.
  Document native;
  native.add("circle", {{"radius", 10.0}});
  native.add("extrude", {{"section", curveRef(1)}, {"end", 20.0}});
  REQUIRE(native.solid()->stats().edges == 3);
  const auto rimsOf = [](const Document& document) {
    std::vector<std::string> found;
    const auto names = document.solid()->edgeNames();
    for (std::uint32_t id = 1; id <= names.size(); ++id) {
      if (document.solid()->edgeGeometry(id).kind == kernel::EdgeGeometry::Kind::Circle) {
        found.push_back(names[id - 1]);
      }
    }
    return found;
  };
  const auto rims = rimsOf(can);
  const auto nativeRims = rimsOf(native);
  REQUIRE(rims.size() == 2);
  REQUIRE(nativeRims.size() == 2);
  // A rim of radius 10 rounded by 1: the corner turned about the axis, at the distance of its centroid.
  const double ring = 2.0 * pi * (10.0 * (1.0 - pi / 4.0) - (5.0 / 6.0 - pi / 4.0));
  for (const std::string& rim : rims) {
    INFO(rim);
    const std::string refused = refusal([&] {
      const auto blend = can.add("edgeBlend", {{"edges", {rim}}, {"radius", 1.0}});
      CHECK_THAT(volume(can), WithinRel(2000.0 * pi - ring, 1e-9));
      CHECK(can.solid()->stats().faces == 4);
      CHECK(can.solid()->stats().valid);
      checkSound(can);
      can.remove(blend);
    });
    CHECK(refused.empty());
  }
  const auto both = can.add("edgeBlend", {{"edges", rims}, {"radius", 1.0}});
  CHECK_THAT(volume(can), WithinRel(2000.0 * pi - 2.0 * ring, 1e-9));
  CHECK(can.solid()->stats().faces == 5);
  native.add("edgeBlend", {{"edges", nativeRims}, {"radius", 1.0}});
  CHECK_THAT(volume(native), WithinRel(2000.0 * pi - 2.0 * ring, 1e-9));
  CHECK(can.solid()->stats().edges == native.solid()->stats().edges);
  CHECK(can.solid()->stats().faces == native.solid()->stats().faces);
  CHECK_THAT(can.solid()->stats().area, WithinRel(native.solid()->stats().area, 1e-9));
  CHECK(can.solid()->stats().valid);
  checkSound(can);
  can.remove(both);
  // A chamfer of 1 takes off a triangle of area 1/2 whose centroid lies 1/3 in from the rim.
  can.add("chamfer", {{"edges", {rims.front()}}, {"distance", 1.0}});
  CHECK_THAT(volume(can), WithinRel(2000.0 * pi - pi * (10.0 - 1.0 / 3.0), 1e-9));
  CHECK(can.solid()->stats().faces == 4);
  CHECK(can.solid()->stats().valid);
  checkSound(can);
}

TEST_CASE("A threaded hole drilled at a tap drill of its own follows the expression that sets it") {
  Document document = block();
  document.addExpression({"drill", "6.8", "length"});
  document.add("sketch", points(faceRef(top), {{6.0, 6.0}}));
  document.add("hole", {{"type", "threaded"}, {"sketch", 3}, {"size", "M8"}, {"tapDrill", "drill"}, {"depthLimit", "throughBody"}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - pi * 3.4 * 3.4 * height, 1e-9));
  const auto edges = document.solid()->stats().edges;
  document.updateExpression("drill", "7.48", "");
  CHECK_THAT(volume(document), WithinRel(blockVolume - pi * 3.74 * 3.74 * height, 1e-9));
  CHECK(document.solid()->stats().faces == 7);
  CHECK(document.solid()->stats().edges == edges);
  CHECK(document.solid()->stats().valid);
  const Json thread = infoOf(document, 4)["thread"];
  CHECK_THAT(thread["tapDrill"].get<double>(), WithinRel(7.48, 1e-12));
  CHECK_THAT(thread["minorDiameter"].get<double>(), WithinRel(8.0 - 1.082532 * 1.25, 1e-12));
  checkSound(document);
  // M8 has a minor diameter of 6.647 and a major one of 8.
  document.update(4, {{"type", "threaded"}, {"sketch", 3}, {"size", "M8"}, {"tapDrill", 8.0}, {"depthLimit", "throughBody"}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - pi * 16.0 * height, 1e-9));
  for (const double outside : {6.6, 8.1}) {
    CHECK_THROWS(document.update(4, {{"type", "threaded"}, {"sketch", 3}, {"size", "M8"}, {"tapDrill", outside}, {"depthLimit", "throughBody"}}));
  }
}

TEST_CASE("M3: the instances of a threaded hole and of a threaded boss carry its thread") {
  Document document = block();
  document.add("sketch", points(faceRef(top), {{6.0, 6.0}}));
  document.add("hole", {{"type", "threaded"}, {"sketch", 3}, {"size", "M8"}, {"depthLimit", "throughBody"}});
  CHECK_THAT(infoOf(document, 4)["thread"]["length"].get<double>(), WithinRel(height, 1e-9));
  document.add("pattern", {{"features", {4}}, {"layout", "linear"}, {"direction1", {{"direction", axisDatum("X")}, {"count", 3}, {"pitch", 12.0}}}});
  document.add("datumPlane", {{"type", "xczc"}, {"distance", -12.5}});
  document.add("mirrorFeature", {{"features", {4, 5}}, {"plane", featureRef(6)}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - 6.0 * pi * 3.4 * 3.4 * height, 1e-9));
  const Json threads = threadsOf(document);
  REQUIRE(threads.size() == 6);
  std::set<std::string> carrying;
  for (const Json& thread : threads) {
    CHECK(thread["callout"] == "M8");
    CHECK(thread["internal"] == true);
    REQUIRE(thread["faces"].size() == 1);
    const auto name = thread["faces"][0].get<std::string>();
    CHECK(hasFace(document, name));
    CHECK_THAT(geometryOf(document, name).radius, WithinRel(3.4, 1e-9));
    carrying.insert(name);
  }
  CHECK(carrying.size() == 6);
  CHECK(carrying.contains("pattern:5:2,0:hole:4:1:wall"));
  CHECK(carrying.contains("mirror:7:hole:4:1:wall"));
  CHECK(threads[1]["feature"] == 5);
  CHECK(threads[1]["instanceOf"] == 4);
  // An instance left out carries nothing; without the hole, nothing is left.
  document.update(5, {{"features", {4}}, {"layout", "linear"}, {"suppressed", {{1, 0}}},
                      {"direction1", {{"direction", axisDatum("X")}, {"count", 3}, {"pitch", 12.0}}}});
  CHECK(threadsOf(document).size() == 4);
  checkSound(document);
  document.setSuppressed(4, true);
  CHECK(threadsOf(document).empty());

  // A thread on a boss: on the instances made before it, and on those made after.
  Document bossed = block();
  bossed.add("boss", {{"face", faceRef(top)}, {"point", at(6.0, 12.5, 20.0)}, {"diameter", 6.0}, {"height", 10.0}});
  bossed.add("pattern", {{"features", {3}}, {"layout", "linear"}, {"direction1", {{"direction", axisDatum("X")}, {"count", 2}, {"pitch", 10.0}}}});
  bossed.add("thread", {{"face", faceRef("boss:3:wall")}});
  Json onBosses = threadsOf(bossed);
  REQUIRE(onBosses.size() == 2);
  CHECK(onBosses[0]["faces"] == Json::array({"boss:3:wall"}));
  CHECK(onBosses[1]["faces"] == Json::array({"pattern:4:1,0:boss:3:wall"}));
  CHECK(onBosses[1]["callout"] == "M6");
  CHECK(onBosses[1]["instanceOf"] == 5);
  const auto start = triple(onBosses[0]["start"]);
  const auto end = triple(onBosses[0]["end"]);
  CHECK_THAT(std::abs(end[2] - start[2]), WithinRel(10.0, 1e-9));
  checkPoint(triple(onBosses[1]["start"]), {start[0] + 10.0, start[1], start[2]}, 1e-7);
  checkPoint(triple(onBosses[1]["end"]), {end[0] + 10.0, end[1], end[2]}, 1e-7);
  CHECK(infoOf(bossed, 5)["instances"].size() == 1);
  bossed.update(5, {{"face", faceRef("boss:3:wall")}, {"includeInstances", false}});
  CHECK(threadsOf(bossed).size() == 1);
  bossed.add("pattern", {{"features", {3}}, {"layout", "linear"}, {"direction1", {{"direction", axisDatum("Y")}, {"count", 2}, {"pitch", 8.0}}}});
  onBosses = threadsOf(bossed);
  REQUIRE(onBosses.size() == 2);
  CHECK(onBosses[1]["faces"] == Json::array({"pattern:6:1,0:boss:3:wall"}));
  CHECK(onBosses[1]["instanceOf"] == 5);
  checkPoint(triple(onBosses[1]["start"]), {start[0], start[1] + 8.0, start[2]}, 1e-7);
  checkPoint(triple(onBosses[1]["end"]), {end[0], end[1] + 8.0, end[2]}, 1e-7);
  checkSound(bossed);
}

TEST_CASE("M4: a reference to a face holds when the face is cut in pieces, and when a piece is whole again") {
  // A thread on a shaft, and a relief groove inserted before it.
  Document shaft;
  shaft.add("cylinder", {{"diameter", 20.0}, {"height", 40.0}});
  shaft.add("thread", {{"face", faceRef("cylinder:1:wall")}, {"majorDiameter", 20.0}, {"pitch", 2.5}});
  shaft.makeCurrent(1);
  shaft.add("groove", {{"face", faceRef("cylinder:1:wall")}, {"point", at(0.0, 0.0, 10.0)}, {"diameter", 16.0}, {"width", 4.0}});
  shaft.makeCurrent(0);
  CHECK(errorOf(shaft, 2).empty());
  CHECK(infoOf(shaft, 2)["thread"]["faces"].size() == 2);
  CHECK_THAT(infoOf(shaft, 2)["thread"]["length"].get<double>(), WithinRel(40.0, 1e-9));
  REQUIRE(threadsOf(shaft).size() == 1);
  CHECK(threadsOf(shaft)[0]["faces"].size() == 2);
  checkSound(shaft);

  // Two grooves, the second on the upper piece the first left, and a thread between them.
  Document grooved;
  grooved.add("cylinder", {{"diameter", 20.0}, {"height", 40.0}});
  grooved.add("groove", {{"face", faceRef("cylinder:1:wall")}, {"point", at(0.0, 0.0, 10.0)}, {"diameter", 16.0}, {"width", 4.0}});
  const auto pieceAbove = [&](double z) {
    std::string found;
    const auto names = grooved.solid()->faceNames();
    for (std::uint32_t id = 1; id <= names.size(); ++id) {
      const double low = grooved.solid()->faceExtentAlong(id, {0.0, 0.0, 0.0}, {0.0, 0.0, 1.0})[0];
      if (names[id - 1].starts_with("cylinder:1:wall") && std::abs(low - z) < 1e-6) {
        found = names[id - 1];
      }
    }
    REQUIRE(!found.empty());
    return found;
  };
  const std::string upper = pieceAbove(12.0);
  CHECK(upper != "cylinder:1:wall");
  grooved.add("groove", {{"face", faceRef(upper)}, {"point", at(0.0, 0.0, 30.0)}, {"diameter", 16.0}, {"width", 4.0}});
  const std::string between = pieceAbove(12.0);
  grooved.add("thread", {{"face", faceRef(between)}, {"majorDiameter", 20.0}, {"pitch", 2.5}});
  CHECK_THAT(infoOf(grooved, 4)["thread"]["length"].get<double>(), WithinRel(16.0, 1e-9));
  const double twice = volume(grooved);
  grooved.setSuppressed(2, true);
  CHECK(errorOf(grooved, 3).empty());
  CHECK(errorOf(grooved, 4).empty());
  CHECK_THAT(volume(grooved), WithinRel(twice + 36.0 * pi * 4.0, 1e-9));
  // The thread is on the piece under the second groove, which now reaches the base.
  CHECK_THAT(infoOf(grooved, 4)["thread"]["length"].get<double>(), WithinRel(28.0, 1e-9));
  checkPoint(triple(infoOf(grooved, 4)["thread"]["start"]), {0.0, 0.0, 0.0}, 1e-7);
  grooved.setSuppressed(2, false);
  CHECK_THAT(infoOf(grooved, 4)["thread"]["length"].get<double>(), WithinRel(16.0, 1e-9));
  CHECK_THAT(volume(grooved), WithinRel(twice, 1e-9));
  checkSound(grooved);

  // A pocket, its pattern, a boss and a sketch with its hole on the top of a
  // block; then a channel cut upstream across the top, which splits it in two.
  Document document = block();
  document.add("pocket", {{"face", faceRef(top)}, {"point", at(6.0, 6.0, 20.0)}, {"diameter", 4.0}, {"depth", 3.0}});
  document.add("pattern", {{"features", {3}}, {"layout", "linear"}, {"direction1", {{"direction", axisDatum("X")}, {"count", 2}, {"pitch", 26.0}}}});
  document.add("boss", {{"face", faceRef(top)}, {"point", at(32.0, 18.0, 20.0)}, {"diameter", 6.0}, {"height", 4.0}});
  document.add("sketch", points(faceRef(top), {{8.0, 18.0}}));
  document.add("hole", {{"sketch", 6}, {"diameter", 2.0}, {"depthLimit", "value"}, {"depth", 5.0}, {"tipAngle", 0.0}});
  const double whole = volume(document);
  CHECK_THAT(whole, WithinRel(blockVolume - 2.0 * 12.0 * pi + 36.0 * pi - 5.0 * pi, 1e-9));
  document.makeCurrent(2);
  const auto channel = document.add("sketch", rectangle(datum("XY"), 18.0, -1.0, 22.0, 26.0));
  document.add("extrude", {{"sketch", channel}, {"start", 15.0}, {"end", 21.0}, {"boolean", "subtract"}});
  document.makeCurrent(0);
  for (const std::uint32_t id : {3U, 4U, 5U, 6U, 7U}) {
    INFO(id);
    CHECK(errorOf(document, id).empty());
  }
  CHECK_THAT(volume(document), WithinRel(whole - 4.0 * depth * 5.0, 1e-9));
  CHECK(!document.solid()->faceByName(top).has_value());
  checkPoint(faceCentre(document, "boss:5:end"), {32.0, 18.0, 24.0}, 1e-7);
  checkSound(document);
  // Faces given as a list take every piece: both halves of the top rise.
  const double cut = volume(document);
  document.add("offsetFace", {{"faces", {top}}, {"distance", 2.0}});
  CHECK(volume(document) > cut + 1000.0);
  document.undo();
  // Where one face is needed, the pieces are named and the choice is left.
  const std::string asked = refusal([&] { document.add("extractCurve", {{"face", faceRef(top)}}); });
  CHECK(contains(asked, "is now in 2 pieces"));
  CHECK(contains(asked, "extrude:2:end;("));
  // Without the channel, everything is as it was.
  document.setSuppressed(channel + 1, true);
  CHECK_THAT(volume(document), WithinRel(whole, 1e-9));
  CHECK(errorOf(document, 7).empty());
}

TEST_CASE("M5: a rigid pattern along a path builds the instance that looks backwards") {
  Document document;
  document.add("arc", {{"type", "centreRadius"}, {"radius", 20.0}, {"startAngle", 0.0}, {"endAngle", 180.0}});
  document.add("block", {{"origin", at(20.0, -1.0, 0.0)}, {"dx", 6.0}, {"dy", 2.0}, {"dz", 2.0}});
  document.add("pattern", {{"features", {2}}, {"layout", "along"}, {"path", curveRef(1)}, {"pathMethod", "rigid"},
                           {"along", {{"count", 3}, {"pitch", 50.0}, {"percent", true}}}});
  REQUIRE(document.bodies().size() == 3);
  checkPoint(bodyOf(document, "3:1,0").massProperties().centroid, {0.0, 23.0, 1.0}, 1e-7);
  checkPoint(bodyOf(document, "3:2,0").massProperties().centroid, {-23.0, 0.0, 1.0}, 1e-7);
  checkSound(document);

  // Round a whole circle, an even count puts an instance opposite the original;
  // a span of the whole circle shares it out, the last not landing on the first.
  Document round;
  round.add("circle", {{"radius", 20.0}});
  round.add("block", {{"origin", at(20.0, -1.0, 0.0)}, {"dx", 6.0}, {"dy", 2.0}, {"dz", 2.0}});
  round.add("pattern", {{"features", {2}}, {"layout", "along"}, {"path", curveRef(1)}, {"pathMethod", "rigid"},
                        {"along", {{"count", 4}, {"pitch", 25.0}, {"percent", true}}}});
  REQUIRE(round.bodies().size() == 4);
  checkPoint(bodyOf(round, "3:2,0").massProperties().centroid, {-23.0, 0.0, 1.0}, 1e-7);
  checkPoint(bodyOf(round, "3:3,0").massProperties().centroid, {0.0, -23.0, 1.0}, 1e-7);
  round.update(3, {{"features", {2}}, {"layout", "along"}, {"path", curveRef(1)}, {"pathMethod", "rigid"},
                   {"along", {{"spacing", "countAndSpan"}, {"count", 4}, {"span", 100.0}, {"percent", true}}}});
  REQUIRE(round.bodies().size() == 4);
  checkPoint(bodyOf(round, "3:1,0").massProperties().centroid, {0.0, 23.0, 1.0}, 1e-7);
  checkPoint(bodyOf(round, "3:3,0").massProperties().centroid, {0.0, -23.0, 1.0}, 1e-7);
}

TEST_CASE("M6: a hollow tube runs along a closed path") {
  Document document;
  document.add("circle", {{"radius", 20.0}});
  document.add("tube", {{"path", curveRef(1)}, {"outerDiameter", 6.0}, {"innerDiameter", 4.0}});
  CHECK_THAT(volume(document), WithinRel(2.0 * pi * 20.0 * pi * (9.0 - 4.0), 1e-6));
  CHECK(document.solid()->stats().faces == 2);
  CHECK(hasFace(document, "tube:2:outer:curve:1:circle"));
  CHECK(hasFace(document, "tube:2:inner:curve:1:circle"));
  checkSound(document);
  document.update(2, {{"path", curveRef(1)}, {"outerDiameter", 6.0}});
  CHECK_THAT(volume(document), WithinRel(2.0 * pi * 20.0 * pi * 9.0, 1e-6));
}

TEST_CASE("the radius of a blend varies along a chain of several edges") {
  // A block with one corner rounded: the top edges 12, 13 (the arc) and 14 run into one another.
  Document document;
  Json outline = emptySketch(datum("XY"));
  outline["entities"] = {point(1, 0.0, 0.0),   point(2, 40.0, 0.0), point(3, 40.0, 15.0), point(4, 30.0, 25.0), point(5, 0.0, 25.0),
                         point(6, 30.0, 15.0), line(11, 1, 2),      line(12, 2, 3),       {{"id", 13}, {"type", "arc"}, {"center", 6}, {"p1", 3}, {"p2", 4}},
                         line(14, 4, 5),       line(15, 5, 1)};
  document.add("sketch", outline);
  document.add("extrude", {{"sketch", 1}, {"end", 20.0}});
  const double whole = volume(document);
  const std::string e12 = topEdge(s12);
  const std::string e13 = topEdge(s13);
  const std::string e14 = topEdge(s14);
  const auto with = [&](double radius, const Json& points) {
    Json params = {{"edges", {e12, e13, e14}}, {"radius", radius}};
    if (!points.empty()) {
      params["points"] = points;
    }
    return params;
  };
  const auto radiusAt = [](const std::string& edge, double percent, double radius) {
    return Json{{"edge", edge}, {"percent", percent}, {"radius", radius}};
  };
  document.add("edgeBlend", with(1.0, Json::array()));
  CHECK(infoOf(document, 3)["edges"].size() == 3);
  const double thin = volume(document);
  document.update(3, with(3.0, Json::array()));
  const double thick = volume(document);
  CHECK(thick < thin);
  CHECK(thin < whole);
  // A point on each of two edges of the chain.
  document.update(3, with(2.0, {radiusAt(e12, 50.0, 3.0), radiusAt(e14, 50.0, 1.0)}));
  CHECK(document.solid()->stats().valid);
  CHECK(volume(document) < thin);
  CHECK(volume(document) > thick);
  CHECK(hasFace(document, "fillet:3:" + e12));
  CHECK(hasFace(document, "fillet:3:" + e13));
  CHECK(hasFace(document, "fillet:3:" + e14));
  checkSound(document);
  // The same radius given at every place of the chain is that radius everywhere,
  // the arc getting at its ends what its neighbours give there.
  document.update(3, with(1.0, {radiusAt(e12, 0.0, 3.0), radiusAt(e12, 100.0, 3.0), radiusAt(e13, 50.0, 3.0), radiusAt(e14, 0.0, 3.0), radiusAt(e14, 100.0, 3.0)}));
  CHECK_THAT(volume(document), WithinAbs(thick, 0.5));
  CHECK(contains(refusal([&] { document.update(3, with(1.0, {radiusAt(e12, 0.0, 3.0), radiusAt(e12, 100.0, 3.0), radiusAt(e13, 0.0, 2.0), radiusAt(e13, 100.0, 2.0)})); }),
                 "give different radii"));
}

TEST_CASE("the measures of a sheet about the origin, a split body and a thread on a shaft") {
  // A plate of 30 by 20 with a corner at the origin: its moments about the origin are those of its area.
  Document sheet;
  sheet.add("rectangle", {{"point", at(0.0, 0.0, 0.0)}, {"point2", at(30.0, 20.0, 0.0)}});
  sheet.add("boundedPlane", {{"section", curveRef(1)}});
  const Json measured = sheet.measure("body", {{"density", 1.0}});
  CHECK_THAT(measured["inertia"][0][0].get<double>(), WithinRel(20000.0, 1e-9));
  CHECK_THAT(measured["inertiaAtOrigin"][0][0].get<double>(), WithinRel(80000.0, 1e-9));
  CHECK_THAT(measured["inertiaAtOrigin"][1][1].get<double>(), WithinRel(180000.0, 1e-9));
  CHECK_THAT(measured["inertiaAtOrigin"][0][1].get<double>(), WithinRel(-90000.0, 1e-9));
  CHECK_THAT(measured["radiiOfGyration"][0].get<double>(), WithinRel(std::sqrt(20000.0 / 600.0), 1e-9));

  // The side a split cuts off keeps the colour and the material of the body, until it is given its own.
  Document halves = block();
  halves.setBodyAttributes("2", {{"color", {1.0, 0.0, 0.0}}, {"material", "brass"}, {"name", "plate"}});
  halves.add("datumPlane", {{"type", "yczc"}, {"distance", 20.0}});
  halves.add("splitBody", {{"plane", featureRef(3)}});
  Json bodies = halves.state()["bodies"];
  REQUIRE(bodies.size() == 2);
  CHECK(bodies[1]["attributes"] == Json{{"color", {1.0, 0.0, 0.0}}, {"material", "brass"}});
  halves.setBodyAttributes("4", {{"color", {0.0, 0.0, 1.0}}});
  bodies = halves.state()["bodies"];
  CHECK(bodies[1]["attributes"] == Json{{"color", {0.0, 0.0, 1.0}}, {"material", "brass"}});
  CHECK(bodies[0]["attributes"]["color"] == Json{1.0, 0.0, 0.0});
  checkSound(halves);

  // The root of an external thread is deeper than the minor diameter of the nut.
  Document shaft;
  shaft.add("cylinder", {{"diameter", 10.0}, {"height", 40.0}});
  shaft.add("thread", {{"face", faceRef("cylinder:1:wall")}});
  CHECK_THAT(infoOf(shaft, 2)["thread"]["minorDiameter"].get<double>(), WithinRel(10.0 - 1.226869 * 1.5, 1e-12));
  Document nut = pierced(20.0, 12.5);
  nut.update(4, {{"type", "threaded"}, {"sketch", 3}, {"size", "M24x1.5"}, {"depthLimit", "throughBody"}});
  CHECK_THAT(infoOf(nut, 4)["thread"]["minorDiameter"].get<double>(), WithinRel(24.0 - 1.082532 * 1.5, 1e-12));
  CHECK_THAT(infoOf(nut, 4)["thread"]["tapDrill"].get<double>(), WithinRel(22.5, 1e-12));
}

TEST_CASE("a move that changes the body by more than its faces sweep is measured outside their regions, round faces included") {
  // The shoulder grows with the round face: the change passes the area times the distance by more than a quarter.
  Document grown = steppedShaft();
  grown.add("offsetFace", {{"faces", {"revolve:2:side:12"}}, {"distance", 6.0}});
  CHECK_THAT(volume(grown), WithinRel(pi * (256.0 * 20.0 + 25.0 * 20.0), 1e-9));
  CHECK_THAT(geometryOf(grown, "revolve:2:side:12").radius, WithinRel(16.0, 1e-9));
  CHECK(grown.solid()->stats().faces == 5);
  checkSound(grown);
  // A round face and a plane moved together: the regions are an annulus and a slab.
  Document both = steppedShaft();
  both.add("offsetFace", {{"faces", {"revolve:2:side:12", "revolve:2:side:15"}}, {"distance", 6.0}});
  CHECK_THAT(volume(both), WithinRel(pi * (256.0 * 20.0 + 25.0 * 26.0), 1e-9));
  CHECK_THAT(both.solid()->extentAlong({0.0, 0.0, 0.0}, {0.0, 0.0, 1.0})[1], WithinAbs(46.0, 1e-6));
  CHECK(both.solid()->stats().faces == 5);
  checkSound(both);
}

TEST_CASE("a face replaced by a parallel plane is checked as a move") {
  Document raised = block();
  raised.add("datumPlane", {{"type", "xcyc"}, {"distance", 27.0}});
  raised.add("replaceFace", {{"faces", {top}}, {"replacement", featureRef(3)}});
  CHECK_THAT(volume(raised), WithinRel(width * depth * 27.0, 1e-9));
  CHECK(raised.solid()->stats().faces == 6);
  CHECK(raised.solid()->stats().edges == 12);
  checkSound(raised);
}
