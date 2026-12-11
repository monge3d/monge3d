// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "wireframe_support.hpp"

using namespace support;

namespace {

const char* const top = "extrude:2:end";
constexpr double holeVolume = pi * 5.0;

// The block with a flat-bottomed hole 2 across and 5 deep at (5, 5) of its top: features 3 and 4.
Document drilled() {
  Document document = block();
  document.add("sketch", points(faceRef(top), {{5.0, 5.0}}));
  document.add("hole", {{"sketch", 3}, {"diameter", 2.0}, {"depthLimit", "value"}, {"depth", 5.0}, {"tipAngle", 0.0}});
  return document;
}

void checkHistory(Document& document) {
  const Json with = document.state()["features"];
  const Json bodies = document.state()["bodies"];
  document.undo();
  CHECK(document.state()["features"] != with);
  document.redo();
  CHECK(document.state()["features"] == with);
  CHECK(document.state()["bodies"] == bodies);
  checkSound(document);
}

}  // namespace

TEST_CASE("a general pattern puts an instance at each point of a list or of a sketch") {
  Document document = drilled();
  document.add("sketch", points(faceRef(top), {{15.0, 5.0}, {25.0, 20.0}, {35.0, 10.0}}));
  document.add("pattern", {{"features", {4}}, {"layout", "general"}, {"from", at(5.0, 5.0, 20.0)}, {"to", {{"type", "sketch"}, {"sketch", 5}}}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - 4.0 * holeVolume, 1e-9));
  CHECK(infoOf(document, 6)["instances"] == 3);
  checkPoint(faceCentre(document, "pattern:6:2,0:hole:4:1:end"), {25.0, 20.0, 15.0}, 1e-7);
  CHECK(dependsOn(document, 6) == std::vector<std::uint32_t>{4, 5});
  checkHistory(document);
  // A point of the sketch moves: its instance follows. One is suppressed: the others stay.
  document.update(5, points(faceRef(top), {{15.0, 5.0}, {25.0, 15.0}, {35.0, 10.0}}));
  checkPoint(faceCentre(document, "pattern:6:2,0:hole:4:1:end"), {25.0, 15.0, 15.0}, 1e-7);
  document.update(6, {{"features", {4}}, {"layout", "general"}, {"from", at(5.0, 5.0, 20.0)}, {"to", {{"type", "sketch"}, {"sketch", 5}}},
                      {"suppressed", {{2, 0}}}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - 3.0 * holeVolume, 1e-9));
  CHECK(!document.solid()->faceByName("pattern:6:2,0:hole:4:1:end").has_value());
  // From a vertex of the body to points given one by one.
  document.update(6, {{"features", {4}}, {"layout", "general"}, {"from", vertexRef("vertex(extrude:2:end|extrude:2:side:11|extrude:2:side:14)")},
                      {"to", {at(10.0, 0.0, 20.0), at(0.0, 10.0, 20.0)}}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - 3.0 * holeVolume, 1e-9));
  checkPoint(faceCentre(document, "pattern:6:1,0:hole:4:1:end"), {15.0, 5.0, 15.0}, 1e-7);
  checkPoint(faceCentre(document, "pattern:6:2,0:hole:4:1:end"), {5.0, 15.0, 15.0}, 1e-7);
  checkSound(document);
  CHECK(contains(refusal([&] { document.update(6, {{"features", {4}}, {"layout", "general"}, {"from", at(0.0, 0.0, 0.0)}, {"to", {at(0.0, 0.0, 0.0)}}}); }),
                 "is where the original is"));
  CHECK(contains(refusal([&] { document.update(6, {{"features", {4}}, {"layout", "general"}, {"from", at(0.0, 0.0, 0.0)}, {"to", {at(100.0, 0.0, 0.0)}}}); }),
                 "instance (1,0) cannot be built"));
  CHECK(contains(refusal([&] { document.update(6, {{"features", {4}}, {"layout", "general"}, {"from", at(0.0, 0.0, 0.0)}, {"to", Json::array()}}); }),
                 "no instance besides the original"));
  CHECK(contains(refusal([&] { document.update(6, {{"features", {4}}, {"layout", "honeycomb"}}); }), "unknown layout"));
  document.setSuppressed(5, true);
  document.update(6, {{"features", {4}}, {"layout", "general"}, {"from", at(5.0, 5.0, 20.0)}, {"to", {at(15.0, 5.0, 20.0)}}});
  document.setSuppressed(5, false);
}

TEST_CASE("a pattern along a path carries its instances by lengths of the path, turned with it or not") {
  Document document = drilled();
  document.add("line", {{"points", {at(5.0, 5.0, 20.0), at(35.0, 5.0, 20.0)}}});
  document.add("pattern", {{"features", {4}}, {"layout", "along"}, {"path", curveRef(5)}, {"along", {{"count", 4}, {"pitch", 10.0}}}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - 4.0 * holeVolume, 1e-9));
  checkPoint(faceCentre(document, "pattern:6:3,0:hole:4:1:end"), {35.0, 5.0, 15.0}, 1e-7);
  checkHistory(document);
  // By percents of the length of the path.
  document.update(6, {{"features", {4}}, {"layout", "along"}, {"path", curveRef(5)}, {"along", {{"count", 3}, {"pitch", 50.0}, {"percent", true}}}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - 3.0 * holeVolume, 1e-9));
  checkPoint(faceCentre(document, "pattern:6:1,0:hole:4:1:end"), {20.0, 5.0, 15.0}, 1e-7);
  // The path is shortened: the last instance has nowhere to go.
  document.update(5, {{"points", {at(5.0, 5.0, 20.0), at(25.0, 5.0, 20.0)}}});
  checkPoint(faceCentre(document, "pattern:6:2,0:hole:4:1:end"), {25.0, 5.0, 15.0}, 1e-7);
  CHECK(contains(refusal([&] { document.update(6, {{"features", {4}}, {"layout", "along"}, {"path", curveRef(5)}, {"along", {{"count", 4}, {"pitch", 10.0}}}}); }),
                 "lies beyond the end of the path"));
  document.setSuppressed(5, true);
  CHECK(contains(errorOf(document, 6), "missing or suppressed"));

  // A pocket 6 long carried to the end of a quarter circle: translated it stays along X, rigid it turns to Y.
  Document turned = block();
  turned.add("pocket", {{"face", faceRef(top)}, {"shape", "rectangular"}, {"point", at(20.0, 5.0, 20.0)}, {"length", 6.0}, {"width", 2.0}, {"depth", 1.0}});
  turned.add("arc", {{"type", "centre"}, {"center", at(20.0, 10.0, 20.0)}, {"startPoint", at(20.0, 5.0, 20.0)}, {"endPoint", at(25.0, 10.0, 20.0)}});
  CHECK_THAT(lengthOf(turned, 4), WithinRel(2.5 * pi, 1e-9));
  turned.add("pattern", {{"features", {3}}, {"layout", "along"}, {"path", curveRef(4)}, {"along", {{"count", 2}, {"pitch", 100.0}, {"percent", true}}}});
  CHECK_THAT(volume(turned), WithinRel(blockVolume - 24.0, 1e-9));
  checkPoint(faceCentre(turned, "pattern:5:1,0:pocket:3:side:2"), {28.0, 10.0, 19.5}, 1e-7);
  turned.update(5, {{"features", {3}}, {"layout", "along"}, {"path", curveRef(4)}, {"pathMethod", "rigid"},
                    {"along", {{"count", 2}, {"pitch", 100.0}, {"percent", true}}}});
  CHECK_THAT(volume(turned), WithinRel(blockVolume - 24.0, 1e-9));
  checkPoint(faceCentre(turned, "pattern:5:1,0:pocket:3:side:2"), {25.0, 13.0, 19.5}, 1e-7);
  checkPoint(faceCentre(turned, "pattern:5:1,0:pocket:3:end"), {25.0, 10.0, 19.0}, 1e-7);
  checkHistory(turned);
  CHECK(contains(refusal([&] { turned.update(5, {{"features", {3}}, {"layout", "along"}, {"path", curveRef(4)}, {"pathMethod", "offset"},
                                                 {"along", {{"count", 2}, {"pitch", 1.0}}}}); }),
                 "translate or rigid"));
}

TEST_CASE("a body is patterned into bodies, and a pocket, a hole or a boss into copies of its faces") {
  Document document = block();
  document.add("patternGeometry", {{"layout", "linear"}, {"direction1", {{"direction", axisDatum("X")}, {"count", 3}, {"pitch", 50.0}}}});
  REQUIRE(document.bodies().size() == 3);
  CHECK(infoOf(document, 3)["bodies"] == Json::array({"3:1,0", "3:2,0"}));
  CHECK(infoOf(document, 3)["body"] == "2");
  CHECK_THAT(volume(document, "3:2,0"), WithinRel(blockVolume, 1e-12));
  checkPoint(faceCentre(bodyOf(document, "3:2,0"), "patternGeometry:3:2,0:extrude:2:end"), {120.0, 12.5, 20.0});
  checkHistory(document);
  // Side by side, the copies are united with the original like any bodies.
  document.update(3, {{"body", "2"}, {"layout", "linear"}, {"direction1", {{"direction", axisDatum("X")}, {"count", 2}, {"pitch", 40.0}}}});
  document.add("unite", {{"target", "2"}, {"tools", {"3:1,0"}}});
  CHECK(document.bodies().size() == 1);
  CHECK_THAT(volume(document), WithinRel(2.0 * blockVolume, 1e-9));
  document.update(2, {{"sketch", 1}, {"end", 10.0}});
  CHECK_THAT(volume(document), WithinRel(blockVolume, 1e-9));
  checkSound(document);
  document.remove(4);
  document.update(3, {{"layout", "circular"}, {"axis", axisDatum("Z")}, {"angular", {{"count", 4}, {"span", 360.0}, {"spacing", "countAndSpan"}}}});
  CHECK(document.bodies().size() == 4);
  checkPoint(bodyOf(document, "3:2,0").massProperties().centroid, {-20.0, -12.5, 5.0}, 1e-7);

  // The wall of a hole copied along X: three holes, and no hole feature repeated.
  Document holed = drilled();
  holed.update(4, {{"sketch", 3}, {"diameter", 2.0}, {"depthLimit", "throughBody"}});
  const double through = pi * height;
  holed.add("patternFace", {{"faces", {"hole:4:1:wall"}}, {"layout", "linear"}, {"direction1", {{"direction", axisDatum("X")}, {"count", 3}, {"pitch", 10.0}}}});
  CHECK_THAT(volume(holed), WithinRel(blockVolume - 3.0 * through, 1e-9));
  CHECK(holed.solid()->stats().faces == 9);
  checkPoint(faceCentre(holed, "patternFace:5:2,0:hole:4:1:wall"), {25.0, 5.0, 10.0}, 1e-7);
  CHECK(infoOf(holed, 5)["instances"] == 2);
  CHECK(infoOf(holed, 5)["body"] == "2");
  checkHistory(holed);
  holed.update(3, points(faceRef(top), {{5.0, 15.0}}));
  checkPoint(faceCentre(holed, "patternFace:5:2,0:hole:4:1:wall"), {25.0, 15.0, 10.0}, 1e-7);
  CHECK(contains(refusal([&] { holed.update(5, {{"faces", {"hole:4:1:wall"}}, {"layout", "linear"},
                                                {"direction1", {{"direction", axisDatum("X")}, {"count", 2}, {"pitch", 100.0}}}}); }),
                 "copy 1 does not fit the body"));
  CHECK(contains(refusal([&] { holed.update(5, {{"faces", {top}}, {"layout", "linear"}, {"direction1", {{"direction", axisDatum("X")}, {"count", 2}, {"pitch", 5.0}}}}); }),
                 "select every face of the pocket, hole or boss"));
  holed.setSuppressed(4, true);
  CHECK(contains(errorOf(holed, 5), "a face it copies no longer exists"));

  // A boss turned about the middle of the block, and a pocket carried along a path.
  Document bossed = block();
  bossed.add("boss", {{"face", faceRef(top)}, {"point", at(8.0, 8.0, 20.0)}, {"diameter", 6.0}, {"height", 3.0}});
  const Json middle = {{"type", "vector"}, {"point", {20.0, 12.5, 0.0}}, {"direction", {0.0, 0.0, 1.0}}};
  bossed.add("patternFace", {{"faces", {"boss:3:wall", "boss:3:end"}}, {"layout", "circular"}, {"axis", middle},
                             {"angular", {{"count", 2}, {"pitch", 180.0}}}});
  CHECK_THAT(volume(bossed), WithinRel(blockVolume + 2.0 * 27.0 * pi, 1e-9));
  checkPoint(faceCentre(bossed, "patternFace:4:1,0:boss:3:end"), {32.0, 17.0, 23.0}, 1e-7);
  checkHistory(bossed);
}

TEST_CASE("Mirror Face reflects a boss or a hole in a plane into the same body, and follows the plane") {
  Document bossed = block();
  bossed.add("boss", {{"face", faceRef(top)}, {"point", at(8.0, 6.0, 20.0)}, {"diameter", 6.0}, {"height", 3.0}});
  bossed.add("datumPlane", {{"type", "yczc"}, {"distance", 20.0}});
  bossed.add("mirrorFace", {{"faces", {"boss:3:wall", "boss:3:end"}}, {"plane", featureRef(4)}});
  CHECK(errorOf(bossed, 5).empty());
  CHECK(bossed.bodies().size() == 1);
  CHECK_THAT(volume(bossed), WithinRel(blockVolume + 2.0 * 27.0 * pi, 1e-9));
  CHECK(bossed.solid()->stats().faces == 10);
  checkPoint(faceCentre(bossed, "mirrorFace:5:boss:3:end"), {32.0, 6.0, 23.0}, 1e-7);
  checkPoint(faceCentre(bossed, "boss:3:end"), {8.0, 6.0, 23.0}, 1e-7);
  CHECK(infoOf(bossed, 5)["body"] == "2");
  checkSound(bossed);
  checkHistory(bossed);
  bossed.update(4, {{"type", "yczc"}, {"distance", 15.0}});
  checkPoint(faceCentre(bossed, "mirrorFace:5:boss:3:end"), {22.0, 6.0, 23.0}, 1e-7);
  CHECK_THAT(volume(bossed), WithinRel(blockVolume + 2.0 * 27.0 * pi, 1e-9));
  bossed.update(4, {{"type", "yczc"}, {"distance", 40.0}});
  CHECK(contains(errorOf(bossed, 5), "does not fit the body"));
  CHECK(contains(refusal([&] { bossed.update(5, {{"faces", {top}}, {"plane", featureRef(4)}}); }), "select every face of the pocket, hole or boss"));

  // A hole reflected in a plane of the datum frame moved across the block.
  Document holed = drilled();
  // The normal of the XZ plane points to -Y: y = 12.5 is at distance -12.5.
  holed.add("datumPlane", {{"type", "xczc"}, {"distance", -12.5}});
  holed.add("mirrorFace", {{"faces", {"hole:4:1:wall", "hole:4:1:end"}}, {"plane", featureRef(5)}});
  CHECK(errorOf(holed, 6).empty());
  CHECK_THAT(volume(holed), WithinRel(blockVolume - 2.0 * holeVolume, 1e-9));
  CHECK(holed.solid()->stats().faces == 10);
  checkPoint(faceCentre(holed, "mirrorFace:6:hole:4:1:wall"), {5.0, 20.0, 17.5}, 1e-7);
  checkSound(holed);
}
