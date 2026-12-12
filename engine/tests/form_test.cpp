// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "wireframe_support.hpp"

using namespace support;

namespace {

const char* const top = "extrude:2:end";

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

// What rounding, by a radius c, the edge of radius r at the end of a cylinder takes from it.
double ringCut(double r, double c) {
  const double moment = c * c * (r - c / 2.0) - pi * c * c / 4.0 * (r - c + 4.0 * c / (3.0 * pi));
  return 2.0 * pi * moment;
}

// A shaft 20 across and 40 long along Z: body "1".
Document shaft() {
  Document document;
  document.add("cylinder", {{"diameter", 20.0}, {"height", 40.0}});
  return document;
}

Json threadsOf(const Document& document, std::size_t body = 0) {
  const Json state = document.state();
  return state["bodies"][body]["threads"];
}

}  // namespace

TEST_CASE("a boss, a pocket and a pad are placed on a face at a point, along a horizontal reference") {
  Document document = block();
  document.add("boss", {{"face", faceRef(top)}, {"point", at(10.0, 10.0, 50.0)}, {"diameter", 10.0}, {"height", 5.0}});
  CHECK_THAT(volume(document), WithinRel(blockVolume + 125.0 * pi, 1e-9));
  CHECK(document.solid()->stats().faces == 8);
  checkPoint(faceCentre(document, "boss:3:end"), {10.0, 10.0, 25.0}, 1e-7);
  CHECK(hasFace(document, "boss:3:wall"));
  CHECK(infoOf(document, 3)["target"] == "2");
  CHECK(infoOf(document, 3)["boolean"] == "unite");
  checkHistory(document);
  const double narrow = 5.0 - 5.0 * std::tan(10.0 * pi / 180.0);
  document.update(3, {{"face", faceRef(top)}, {"diameter", 10.0}, {"height", 5.0}, {"taperAngle", 10.0}});
  CHECK_THAT(volume(document), WithinRel(blockVolume + pi * 5.0 / 3.0 * (25.0 + 5.0 * narrow + narrow * narrow), 1e-9));
  // Without a point it stands at the middle of its face.
  checkPoint(faceCentre(document, "boss:3:end"), {20.0, 12.5, 25.0}, 1e-7);
  CHECK(contains(refusal([&] { document.update(3, {{"face", faceRef(top)}, {"diameter", 10.0}, {"height", 50.0}, {"taperAngle", 10.0}}); }),
                 "the taper closes the boss"));
  // The block grows: the boss stays on its face.
  document.update(2, {{"sketch", 1}, {"end", 30.0}});
  checkPoint(faceCentre(document, "boss:3:end"), {20.0, 12.5, 35.0}, 1e-7);
  document.remove(3);

  document.add("pocket", {{"face", faceRef(top)}, {"point", at(10.0, 10.0, 0.0)}, {"diameter", 10.0}, {"depth", 4.0}});
  const double whole = width * depth * 30.0;
  CHECK_THAT(volume(document), WithinRel(whole - 100.0 * pi, 1e-9));
  checkPoint(faceCentre(document, "pocket:4:end"), {10.0, 10.0, 26.0}, 1e-7);
  document.update(4, {{"face", faceRef(top)}, {"point", at(10.0, 10.0, 0.0)}, {"diameter", 10.0}, {"depth", 4.0}, {"floorRadius", 1.0}});
  CHECK_THAT(volume(document), WithinRel(whole - 100.0 * pi + ringCut(5.0, 1.0), 1e-9));
  CHECK(document.solid()->stats().faces == 9);
  checkSound(document);
  CHECK(contains(refusal([&] { document.update(4, {{"face", faceRef(top)}, {"diameter", 10.0}, {"depth", 4.0}, {"floorRadius", 9.0}}); }),
                 "the floor radius is too large"));

  // Rectangular, its length along Y, its corners and its floor rounded.
  const double corners = (4.0 - pi) * 4.0;
  document.update(4, {{"face", faceRef(top)}, {"shape", "rectangular"}, {"point", at(20.0, 12.5, 0.0)}, {"horizontal", axisDatum("Y")},
                      {"length", 20.0}, {"width", 10.0}, {"depth", 4.0}, {"cornerRadius", 2.0}});
  CHECK_THAT(volume(document), WithinRel(whole - (200.0 - corners) * 4.0, 1e-9));
  CHECK(document.solid()->stats().faces == 15);
  checkPoint(faceCentre(document, "pocket:4:side:2"), {20.0, 22.5, 28.0}, 1e-7);
  checkPoint(faceCentre(document, "pocket:4:end"), {20.0, 12.5, 26.0}, 1e-7);
  checkHistory(document);
  const double straight = volume(document);
  document.update(4, {{"face", faceRef(top)}, {"shape", "rectangular"}, {"length", 20.0}, {"width", 10.0}, {"depth", 4.0}, {"cornerRadius", 2.0},
                      {"taperAngle", 5.0}, {"floorRadius", 1.0}});
  CHECK(volume(document) > straight);
  CHECK(volume(document) < whole);
  CHECK(document.solid()->stats().valid);
  CHECK(contains(refusal([&] { document.update(4, {{"face", faceRef(top)}, {"shape", "rectangular"}, {"length", 20.0}, {"width", 10.0}, {"depth", 4.0}, {"cornerRadius", 6.0}}); }),
                 "at most half the smaller side"));
  CHECK(contains(refusal([&] { document.update(4, {{"face", faceRef(top)}, {"shape", "general"}, {"depth", 4.0}}); }), "cylindrical or rectangular"));
  CHECK(contains(refusal([&] { document.update(4, {{"face", faceRef("extrude:2:side:12")}, {"diameter", 10.0}, {"depth", 4.0}, {"point", at(0.0, 0.0, 500.0)}}); }),
                 "nothing would be removed"));

  document.add("pad", {{"face", faceRef("extrude:2:side:12")}, {"length", 20.0}, {"width", 10.0}, {"height", 3.0}});
  CHECK(errorOf(document, 5).empty());
  checkPoint(faceCentre(document, "pad:5:end"), {43.0, 12.5, 15.0}, 1e-7);
  CHECK(dependsOn(document, 5) == std::vector<std::uint32_t>{2});
  checkHistory(document);
  document.setSuppressed(2, true);
  CHECK(contains(errorOf(document, 5), "the placement face no longer exists"));
  document.setSuppressed(2, false);
  Document round = shaft();
  CHECK(contains(refusal([&] { round.add("pad", {{"face", faceRef("cylinder:1:wall")}, {"length", 2.0}, {"width", 1.0}, {"height", 1.0}}); }),
                 "the placement face must be planar"));

  // A form feature is repeated like any feature that adds or removes material.
  Document repeated = block();
  repeated.add("pocket", {{"face", faceRef(top)}, {"point", at(5.0, 5.0, 0.0)}, {"diameter", 4.0}, {"depth", 2.0}});
  repeated.add("pattern", {{"features", {3}}, {"layout", "linear"}, {"direction1", {{"direction", axisDatum("X")}, {"count", 4}, {"pitch", 10.0}}}});
  CHECK_THAT(volume(repeated), WithinRel(blockVolume - 4.0 * 8.0 * pi, 1e-9));
  checkSound(repeated);
}

TEST_CASE("a slot is milled along its horizontal reference with a flat, a ball or a rounded end mill") {
  Document document = block();
  document.add("slot", {{"face", faceRef(top)}, {"width", 6.0}, {"depth", 3.0}, {"length", 20.0}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - (84.0 + 9.0 * pi) * 3.0, 1e-9));
  CHECK(document.solid()->stats().valid);
  CHECK(infoOf(document, 3)["boolean"] == "subtract");
  checkHistory(document);
  // As long as it is wide: a round pocket.
  document.update(3, {{"face", faceRef(top)}, {"width", 6.0}, {"depth", 3.0}, {"length", 6.0}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - 27.0 * pi, 1e-9));
  CHECK(contains(refusal([&] { document.update(3, {{"face", faceRef(top)}, {"width", 6.0}, {"depth", 3.0}, {"length", 5.0}}); }),
                 "at least as long as it is wide"));

  document.update(3, {{"face", faceRef(top)}, {"shape", "ballEnd"}, {"width", 6.0}, {"depth", 5.0}, {"length", 20.0}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - 14.0 * (12.0 + 4.5 * pi) - 36.0 * pi, 1e-9));
  CHECK(document.solid()->stats().valid);
  checkSound(document);
  CHECK(contains(refusal([&] { document.update(3, {{"face", faceRef(top)}, {"shape", "ballEnd"}, {"width", 6.0}, {"depth", 3.0}, {"length", 20.0}}); }),
                 "a depth greater than half its width"));

  document.update(3, {{"face", faceRef(top)}, {"shape", "uSlot"}, {"width", 6.0}, {"depth", 4.0}, {"cornerRadius", 1.0}, {"length", 20.0},
                      {"horizontal", axisDatum("Y")}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - 14.0 * (22.0 + pi / 2.0) - (36.0 * pi - ringCut(3.0, 1.0)), 1e-9));
  // Along Y it spans 20 of the 25 the block has.
  const auto box = document.solid()->bounds(kernel::EntityKind::Face, document.solid()->faceByName(top).value_or(0));
  CHECK_THAT(box[0][1], WithinAbs(0.0, 1e-7));
  checkSound(document);
  CHECK(contains(refusal([&] { document.update(3, {{"face", faceRef(top)}, {"shape", "uSlot"}, {"width", 6.0}, {"depth", 4.0}, {"cornerRadius", 3.0}, {"length", 20.0}}); }),
                 "the corner radius of a U"));
  CHECK(contains(refusal([&] { document.update(3, {{"face", faceRef(top)}, {"shape", "dovetail"}, {"width", 6.0}, {"depth", 4.0}, {"length", 20.0}}); }),
                 "unknown shape"));
  document.update(2, {{"sketch", 1}, {"end", 12.0}});
  CHECK(errorOf(document, 3).empty());
  CHECK_THAT(volume(document), WithinRel(width * depth * 12.0 - 14.0 * (22.0 + pi / 2.0) - (36.0 * pi - ringCut(3.0, 1.0)), 1e-9));
}

TEST_CASE("a groove is turned in a cylindrical face, from outside a shaft or from inside a bore") {
  Document document = shaft();
  const double whole = 100.0 * pi * 40.0;
  document.add("groove", {{"face", faceRef("cylinder:1:wall")}, {"diameter", 16.0}, {"width", 4.0}});
  CHECK_THAT(volume(document), WithinRel(whole - 144.0 * pi, 1e-9));
  CHECK(document.solid()->stats().valid);
  CHECK(infoOf(document, 2)["internal"] == false);
  CHECK(hasFace(document, "groove:2:side:1"));
  CHECK_THAT(faceCentre(document, "groove:2:side:1")[2], WithinAbs(20.0, 1e-7));
  checkHistory(document);
  document.update(2, {{"face", faceRef("cylinder:1:wall")}, {"diameter", 16.0}, {"width", 4.0}, {"point", at(50.0, 0.0, 5.0)}});
  CHECK_THAT(faceCentre(document, "groove:2:side:1")[2], WithinAbs(5.0, 1e-7));
  CHECK_THAT(volume(document), WithinRel(whole - 144.0 * pi, 1e-9));

  document.update(2, {{"face", faceRef("cylinder:1:wall")}, {"shape", "ballEnd"}, {"diameter", 14.0}, {"width", 4.0}});
  CHECK_THAT(volume(document), WithinRel(whole - 2.0 * pi * (38.0 + 18.0 * pi - 16.0 / 3.0), 1e-9));
  CHECK(contains(refusal([&] { document.update(2, {{"face", faceRef("cylinder:1:wall")}, {"shape", "ballEnd"}, {"diameter", 18.0}, {"width", 4.0}}); }),
                 "a depth greater than half its width"));
  const double corner = 8.5 - 9.0 * pi / 4.0 + 1.0 / 3.0;
  document.update(2, {{"face", faceRef("cylinder:1:wall")}, {"shape", "uGroove"}, {"diameter", 16.0}, {"width", 4.0}, {"cornerRadius", 1.0}});
  CHECK_THAT(volume(document), WithinRel(whole - 2.0 * pi * (72.0 - 2.0 * corner), 1e-9));
  checkSound(document);
}

TEST_CASE("a groove follows the shaft it is turned in, and says when it no longer can") {
  Document document = shaft();
  document.add("groove", {{"face", faceRef("cylinder:1:wall")}, {"shape", "uGroove"}, {"diameter", 16.0}, {"width", 4.0}, {"cornerRadius", 1.0}});

  // The shaft is turned down: the groove is shallower, then too shallow for its corners, then gone.
  document.update(1, {{"diameter", 19.0}, {"height", 40.0}});
  CHECK(errorOf(document, 2).empty());
  CHECK(document.solid()->stats().valid);
  document.update(1, {{"diameter", 18.0}, {"height", 40.0}});
  CHECK(contains(errorOf(document, 2), "the corner radius of a U"));
  document.update(1, {{"diameter", 16.0}, {"height", 40.0}});
  CHECK(contains(errorOf(document, 2), "the groove diameter is that of the face"));
  CHECK(contains(refusal([&] { document.add("groove", {{"face", faceRef("cylinder:1:end")}, {"diameter", 10.0}, {"width", 2.0}}); }),
                 "turned in a cylindrical face"));
}

TEST_CASE("a groove is turned from inside a bore when it is wider than it") {

  Document bored = block();
  bored.add("sketch", points(faceRef(top), {{20.0, 12.5}}));
  bored.add("hole", {{"sketch", 3}, {"diameter", 10.0}, {"depthLimit", "throughBody"}});
  const double drilled = blockVolume - 25.0 * pi * height;
  bored.add("groove", {{"face", faceRef("hole:4:1:wall")}, {"diameter", 14.0}, {"width", 3.0}});
  CHECK_THAT(volume(bored), WithinRel(drilled - 72.0 * pi, 1e-9));
  CHECK(infoOf(bored, 5)["internal"] == true);
  CHECK_THAT(faceCentre(bored, "groove:5:side:1")[2], WithinAbs(10.0, 1e-7));
  bored.update(5, {{"face", faceRef("hole:4:1:wall")}, {"shape", "uGroove"}, {"diameter", 14.0}, {"width", 3.0}, {"cornerRadius", 0.5}});
  CHECK(volume(bored) > drilled - 72.0 * pi);
  CHECK(volume(bored) < drilled - 70.0 * pi);
  bored.update(5, {{"face", faceRef("hole:4:1:wall")}, {"shape", "ballEnd"}, {"diameter", 14.0}, {"width", 3.0}});
  // A bar 3 wide from radius 5 to 5.5, then half a disc of radius 1.5 centred at 5.5.
  CHECK_THAT(volume(bored), WithinRel(drilled - 2.0 * pi * (1.5 * 5.25 + pi * 1.125 * (5.5 + 2.0 / pi)), 1e-9));
  checkHistory(bored);
}

TEST_CASE("a symbolic thread records its data on a cylindrical face and leaves the body as it is") {
  Document document;
  document.add("cylinder", {{"diameter", 10.0}, {"height", 40.0}});
  const double before = volume(document);
  document.add("thread", {{"face", faceRef("cylinder:1:wall")}});
  CHECK_THAT(volume(document), WithinRel(before, 1e-12));
  Json thread = infoOf(document, 2)["thread"];
  CHECK(thread["callout"] == "M10");
  CHECK(thread["internal"] == false);
  CHECK_THAT(thread["pitch"].get<double>(), WithinRel(1.5, 1e-12));
  CHECK_THAT(thread["majorDiameter"].get<double>(), WithinRel(10.0, 1e-12));
  CHECK_THAT(thread["minorDiameter"].get<double>(), WithinRel(10.0 - 1.226869 * 1.5, 1e-12));
  CHECK(thread["full"] == true);
  CHECK_THAT(thread["length"].get<double>(), WithinRel(40.0, 1e-9));
  checkPoint(triple(thread["start"]), {0.0, 0.0, 0.0});
  checkPoint(triple(thread["end"]), {0.0, 0.0, 40.0});
  CHECK(thread["faces"] == Json::array({"cylinder:1:wall"}));
  REQUIRE(threadsOf(document).size() == 1);
  CHECK(threadsOf(document)[0]["feature"] == 2);
  CHECK(infoOf(document, 2)["body"] == "1");
  checkHistory(document);

  // A fine pitch, a length, from the other end, left-handed.
  document.update(2, {{"face", faceRef("cylinder:1:wall")}, {"size", "M10x1.25"}, {"length", 15.0}, {"startFace", faceRef("cylinder:1:end")},
                      {"handedness", "left"}});
  thread = infoOf(document, 2)["thread"];
  CHECK(thread["callout"] == "M10x1.25");
  CHECK(thread["handedness"] == "left");
  CHECK(thread["full"] == false);
  checkPoint(triple(thread["start"]), {0.0, 0.0, 40.0});
  checkPoint(triple(thread["end"]), {0.0, 0.0, 25.0});
  CHECK(contains(refusal([&] { document.update(2, {{"face", faceRef("cylinder:1:wall")}, {"size", "M12"}}); }), "M12 needs a shaft of 12"));
  CHECK(contains(refusal([&] { document.update(2, {{"face", faceRef("cylinder:1:wall")}, {"size", "M10x3"}}); }), "M10 has no pitch of 3"));
  CHECK(contains(refusal([&] { document.update(2, {{"face", faceRef("cylinder:1:wall")}, {"size", "M11"}}); }), "is not a metric size of the table"));
  CHECK(contains(refusal([&] { document.update(2, {{"face", faceRef("cylinder:1:wall")}, {"type", "detailed"}, {"length", 50.0}}); }),
                 "longer than the face"));
  CHECK(contains(refusal([&] { document.update(2, {{"face", faceRef("cylinder:1:end")}}); }), "carried by a cylindrical face"));
  CHECK(contains(refusal([&] { document.update(2, {{"face", faceRef("cylinder:1:wall")}, {"type", "cosmetic"}}); }), "unknown type of thread"));
  // The shaft is turned to a diameter no thread of the table has: the thread says so, and is entered by hand.
  document.update(1, {{"diameter", 11.0}, {"height", 40.0}});
  CHECK(contains(errorOf(document, 2), "M10x1.25 needs a shaft of 10"));
  CHECK(threadsOf(document).empty());
  document.update(2, {{"face", faceRef("cylinder:1:wall")}, {"majorDiameter", 11.0}, {"pitch", 2.0}, {"form", "trapezoidal"}, {"callout", "Tr11x2"},
                      {"minorDiameter", 8.5}, {"starts", 2}});
  thread = infoOf(document, 2)["thread"];
  CHECK(thread["callout"] == "Tr11x2");
  CHECK(thread["starts"] == 2);
  CHECK_THAT(thread["minorDiameter"].get<double>(), WithinRel(8.5, 1e-12));
  checkSound(document);

  // In a hole drilled at the tap drill of M8, the thread is internal; it lapses with its face.
  Document tapped = block();
  tapped.add("sketch", points(faceRef(top), {{20.0, 12.5}}));
  tapped.add("hole", {{"sketch", 3}, {"diameter", 6.8}, {"depthLimit", "throughBody"}});
  tapped.add("thread", {{"face", faceRef("hole:4:1:wall")}});
  thread = infoOf(tapped, 5)["thread"];
  CHECK(thread["callout"] == "M8");
  CHECK(thread["internal"] == true);
  CHECK_THAT(thread["tapDrill"].get<double>(), WithinRel(6.8, 1e-12));
  CHECK(threadsOf(tapped).size() == 1);
  tapped.add("deleteFace", {{"faces", {"hole:4:1:wall"}}});
  CHECK(threadsOf(tapped).empty());
  tapped.undo();
  CHECK(threadsOf(tapped).size() == 1);
  tapped.setSuppressed(4, true);
  CHECK(contains(errorOf(tapped, 5), "the face it threads no longer exists"));
}

TEST_CASE("a symbolic thread is measured from the plane past a chamfered tip and may run past its face") {
  // A head 16 across and 10 high, a shaft 10 across and 20 long, its tip chamfered 1 at 45 degrees.
  Document document;
  document.add("cylinder", {{"diameter", 16.0}, {"height", 10.0}});
  document.add("boss", {{"face", faceRef("cylinder:1:end")}, {"point", at(0.0, 0.0, 10.0)}, {"diameter", 10.0}, {"height", 20.0}});
  std::string tipEdge;
  for (const std::string& name : document.solid()->edgeNames()) {
    if (contains(name, "boss:2:end") && contains(name, "boss:2:wall")) {
      tipEdge = name;
    }
  }
  REQUIRE_FALSE(tipEdge.empty());
  document.add("chamfer", {{"edges", {tipEdge}}, {"distance", 1.0}});
  const double solid = 640.0 * pi + 500.0 * pi - 2.0 * pi * (5.0 - 1.0 / 3.0) * 0.5;
  const double area = (64.0 + 160.0 + 39.0 + 190.0 + 16.0) * pi + 9.0 * std::numbers::sqrt2 * pi;
  const auto measured = [&] {
    const auto stats = document.solid()->stats();
    CHECK_THAT(volume(document), WithinRel(solid, 1e-9));
    CHECK_THAT(stats.area, WithinRel(area, 1e-9));
    CHECK(stats.faces == 6);
    CHECK(stats.edges == 8);
    CHECK(stats.valid);
  };
  measured();

  document.add("thread", {{"face", faceRef("boss:2:wall")}, {"size", "M10"}, {"length", 25.0}, {"startFace", faceRef("boss:2:end")}});
  CHECK(errorOf(document, 4).empty());
  Json thread = infoOf(document, 4)["thread"];
  CHECK(thread["full"] == false);
  CHECK_THAT(thread["length"].get<double>(), WithinRel(25.0, 1e-12));
  checkPoint(triple(thread["start"]), {0.0, 0.0, 30.0});
  checkPoint(triple(thread["end"]), {0.0, 0.0, 5.0});
  REQUIRE(threadsOf(document).size() == 1);
  measured();

  // From the shoulder, with no chamfer there, it is measured from the end of its face.
  document.update(4, {{"face", faceRef("boss:2:wall")}, {"size", "M10"}, {"length", 25.0}});
  thread = infoOf(document, 4)["thread"];
  checkPoint(triple(thread["start"]), {0.0, 0.0, 10.0});
  checkPoint(triple(thread["end"]), {0.0, 0.0, 35.0});
  measured();

  // A thread that builds geometry stays on its face.
  CHECK(contains(refusal([&] { document.update(4, {{"face", faceRef("boss:2:wall")}, {"size", "M10"}, {"length", 25.0}, {"chamfer", true}}); }),
                 "longer than the face"));
  checkSound(document);
}

TEST_CASE("a countersunk clearance hole for an ISO 10642 screw is as wide as its theoretical head, M3 to M20") {
  // dk of ISO 10642 (fasten.it, Westfield Fasteners), 90 degrees.
  const std::vector<std::pair<std::string, double>> sinks{{"M3", 6.72}, {"M4", 8.96}, {"M5", 11.2}, {"M6", 13.44}, {"M8", 17.92},
                                                          {"M10", 22.4}, {"M12", 26.88}, {"M16", 33.6}, {"M20", 40.32}};
  Document document;
  document.add("sketch", rectangle(datum("XY"), 0.0, 0.0, 60.0, 60.0));
  document.add("extrude", {{"sketch", 1}, {"end", 30.0}});
  document.add("sketch", points(faceRef(top), {{30.0, 30.0}}));
  document.add("hole", {{"type", "screwClearance"}, {"sketch", 3}, {"size", "M3"}, {"form", "countersunk"}, {"screwType", "ISO 10642"}, {"depthLimit", "throughBody"}});
  for (const auto& [size, sink] : sinks) {
    INFO(size);
    document.update(4, {{"type", "screwClearance"}, {"sketch", 3}, {"size", size}, {"form", "countersunk"}, {"screwType", "ISO 10642"}, {"depthLimit", "throughBody"}});
    CHECK_THAT(infoOf(document, 4)["values"]["csinkDiameter"].get<double>(), WithinRel(sink, 1e-12));
    CHECK_THAT(infoOf(document, 4)["values"]["csinkAngle"].get<double>(), WithinRel(90.0, 1e-12));
    CHECK(hasFace(document, "hole:4:1:csink"));
  }
  checkSound(document);
}

TEST_CASE("clearance and threaded holes take their sizes from the ISO tables") {
  Document document = block();
  document.add("sketch", points(faceRef(top), {{20.0, 12.5}}));
  document.add("hole", {{"type", "screwClearance"}, {"sketch", 3}, {"size", "M6"}, {"depthLimit", "throughBody"}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - pi * 3.3 * 3.3 * height, 1e-9));
  CHECK_THAT(infoOf(document, 4)["values"]["diameter"].get<double>(), WithinRel(6.6, 1e-12));
  CHECK(infoOf(document, 4)["standard"]["size"] == "M6");
  checkHistory(document);
  document.update(4, {{"type", "screwClearance"}, {"sketch", 3}, {"size", "M6"}, {"fit", "close"}, {"depthLimit", "throughBody"}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - pi * 3.2 * 3.2 * height, 1e-9));
  document.update(4, {{"type", "screwClearance"}, {"sketch", 3}, {"size", "M6"}, {"fit", "loose"}, {"depthLimit", "throughBody"}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - pi * 3.5 * 3.5 * height, 1e-9));
  // For a socket head cap screw: a counterbore 11 across, 6.4 deep.
  document.update(4, {{"type", "screwClearance"}, {"sketch", 3}, {"size", "M6"}, {"form", "counterbored"}, {"depthLimit", "throughBody"}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - pi * 3.3 * 3.3 * height - pi * (5.5 * 5.5 - 3.3 * 3.3) * 6.4, 1e-9));
  CHECK(hasFace(document, "hole:4:1:cboreFloor"));
  // For a countersunk head: 12.6 across at 90 degrees.
  document.update(4, {{"type", "screwClearance"}, {"sketch", 3}, {"size", "M6"}, {"form", "countersunk"}, {"depthLimit", "throughBody"}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - pi * 3.3 * 3.3 * (height - 3.0) - pi * (6.3 * 6.3 + 6.3 * 3.3 + 3.3 * 3.3), 1e-9));
  CHECK(hasFace(document, "hole:4:1:csink"));
  CHECK_THAT(infoOf(document, 4)["values"]["csinkDiameter"].get<double>(), WithinRel(12.6, 1e-12));
  CHECK_THAT(infoOf(document, 4)["values"]["csinkAngle"].get<double>(), WithinRel(90.0, 1e-12));
  checkSound(document);
  document.update(4, {{"type", "screwClearance"}, {"sketch", 3}, {"size", "M1.6"}, {"form", "countersunk"}, {"depthLimit", "throughBody"}});
  CHECK_THAT(infoOf(document, 4)["values"]["csinkDiameter"].get<double>(), WithinRel(3.6, 1e-12));
  CHECK_THAT(infoOf(document, 4)["values"]["diameter"].get<double>(), WithinRel(1.8, 1e-12));
  CHECK_THAT(volume(document), WithinRel(blockVolume - pi * 0.9 * 0.9 * (height - 0.9) - pi * 0.9 * (1.8 * 1.8 + 1.8 * 0.9 + 0.9 * 0.9) / 3.0, 1e-9));
  document.update(4, {{"type", "screwClearance"}, {"sketch", 3}, {"size", "M6"}, {"form", "countersunk"}, {"screwType", "ISO 7721"}, {"depthLimit", "throughBody"}});
  CHECK_THAT(infoOf(document, 4)["values"]["csinkDiameter"].get<double>(), WithinRel(12.6, 1e-12));
  CHECK(infoOf(document, 4)["standard"]["screwType"] == "ISO 7721");
  // For an ISO 10642 head: as wide as its theoretical head, 13.44 for M6 and 22.4 for M10.
  document.update(4, {{"type", "screwClearance"}, {"sketch", 3}, {"size", "M6"}, {"form", "countersunk"}, {"screwType", "ISO 10642"}, {"depthLimit", "throughBody"}});
  CHECK_THAT(infoOf(document, 4)["values"]["csinkDiameter"].get<double>(), WithinRel(13.44, 1e-12));
  CHECK_THAT(infoOf(document, 4)["values"]["csinkAngle"].get<double>(), WithinRel(90.0, 1e-12));
  CHECK(infoOf(document, 4)["standard"]["screwType"] == "ISO 10642");
  CHECK_THAT(volume(document), WithinRel(blockVolume - pi * 3.3 * 3.3 * (height - 3.42) - pi * 3.42 / 3.0 * (6.72 * 6.72 + 6.72 * 3.3 + 3.3 * 3.3), 1e-9));
  CHECK(hasFace(document, "hole:4:1:csink"));
  checkSound(document);
  document.update(4, {{"type", "screwClearance"}, {"sketch", 3}, {"size", "M10"}, {"form", "countersunk"}, {"screwType", "ISO 10642"}, {"depthLimit", "throughBody"}});
  CHECK_THAT(infoOf(document, 4)["values"]["csinkDiameter"].get<double>(), WithinRel(22.4, 1e-12));
  CHECK_THAT(infoOf(document, 4)["values"]["diameter"].get<double>(), WithinRel(11.0, 1e-12));
  CHECK(contains(refusal([&] { document.update(4, {{"type", "screwClearance"}, {"sketch", 3}, {"size", "M2.5"}, {"form", "countersunk"}, {"screwType", "ISO 10642"}, {"depthLimit", "throughBody"}}); }),
                 "ISO 10642 has no M2.5 screw"));
  CHECK(contains(refusal([&] { document.update(4, {{"type", "screwClearance"}, {"sketch", 3}, {"size", "M14"}, {"form", "countersunk"}, {"screwType", "ISO 10642"}, {"depthLimit", "throughBody"}}); }),
                 "ISO 10642 has no M14 screw"));
  CHECK(contains(refusal([&] { document.update(4, {{"type", "screwClearance"}, {"sketch", 3}, {"size", "M6"}, {"form", "countersunk"}, {"screwType", "ISO 2009"}, {"depthLimit", "throughBody"}}); }),
                 "ISO 7721 or ISO 10642"));
  CHECK(contains(refusal([&] { document.update(4, {{"type", "screwClearance"}, {"sketch", 3}, {"size", "M20"}, {"form", "countersunk"}, {"depthLimit", "throughBody"}}); }),
                 "stop at M10"));
  CHECK(contains(refusal([&] { document.update(4, {{"type", "screwClearance"}, {"sketch", 3}, {"size", "M12"}, {"form", "countersunk"}, {"depthLimit", "throughBody"}}); }),
                 "stop at M10"));
  document.update(4, {{"type", "screwClearance"}, {"sketch", 3}, {"size", "M12"}, {"form", "countersunk"}, {"fit", "custom"}, {"diameter", 13.5},
                      {"csinkDiameter", 24.0}, {"depthLimit", "throughBody"}});
  CHECK_THAT(infoOf(document, 4)["values"]["csinkDiameter"].get<double>(), WithinRel(24.0, 1e-12));
  CHECK(contains(refusal([&] { document.update(4, {{"type", "screwClearance"}, {"sketch", 3}, {"size", "M7"}, {"depthLimit", "throughBody"}}); }),
                 "is not a metric size of the table: M1.6, M2"));
  CHECK(contains(refusal([&] { document.update(4, {{"type", "screwClearance"}, {"sketch", 3}, {"size", "M6"}, {"fit", "tight"}, {"depthLimit", "throughBody"}}); }),
                 "close, normal, loose or custom"));
  CHECK(contains(refusal([&] { document.update(4, {{"type", "drillSize"}, {"sketch", 3}, {"diameter", 5.0}}); }), "unknown type of hole"));

  // Threaded: drilled at the tap drill, the wall carrying the thread.
  document.update(4, {{"type", "threaded"}, {"sketch", 3}, {"size", "M8"}, {"depthLimit", "value"}, {"depth", 15.0}, {"tipAngle", 0.0},
                      {"threadDepthType", "1.5x"}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - pi * 3.4 * 3.4 * 15.0, 1e-9));
  Json thread = infoOf(document, 4)["thread"];
  CHECK(thread["callout"] == "M8");
  CHECK(thread["internal"] == true);
  CHECK_THAT(thread["pitch"].get<double>(), WithinRel(1.25, 1e-12));
  CHECK_THAT(thread["length"].get<double>(), WithinRel(12.0, 1e-12));
  CHECK(thread["faces"] == Json::array({"hole:4:1:wall"}));
  const Json state = document.state();
  REQUIRE(state["bodies"][0]["threads"].size() == 1);
  CHECK(state["bodies"][0]["threads"][0]["callout"] == "M8");
  checkHistory(document);
  document.update(4, {{"type", "threaded"}, {"sketch", 3}, {"size", "M10 x 1.25"}, {"depthLimit", "throughBody"}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - pi * 4.375 * 4.375 * height, 1e-9));
  CHECK(infoOf(document, 4)["thread"]["full"] == true);
  CHECK(infoOf(document, 4)["thread"]["callout"] == "M10x1.25");
  // The fine pitches of ISO 262 selected sizes, drilled at the diameter less the pitch.
  for (const auto& [size, callout, drill] : std::vector<std::tuple<std::string, std::string, double>>{
           {"M3 x 0.35", "M3x0.35", 2.65}, {"M4x0.5", "M4x0.5", 3.5}, {"M5x0.5", "M5x0.5", 4.5}, {"M6x0.75", "M6x0.75", 5.25}, {"M8x0.75", "M8x0.75", 7.25}}) {
    INFO(size);
    document.update(4, {{"type", "threaded"}, {"sketch", 3}, {"size", size}, {"depthLimit", "throughBody"}});
    CHECK_THAT(volume(document), WithinRel(blockVolume - pi * drill * drill / 4.0 * height, 1e-9));
    CHECK(infoOf(document, 4)["thread"]["callout"] == callout);
    CHECK_THAT(infoOf(document, 4)["thread"]["tapDrill"].get<double>(), WithinRel(drill, 1e-12));
  }
  // A size off the table that gives its own pitch: drilled at the diameter less the pitch.
  for (const auto& [size, callout, drill] : std::vector<std::tuple<std::string, std::string, double>>{{"M9 x 0.75", "M9x0.75", 8.25}, {"M1.0 x 0.25", "M1x0.25", 0.75}}) {
    INFO(size);
    document.update(4, {{"type", "threaded"}, {"sketch", 3}, {"size", size}, {"depthLimit", "throughBody"}});
    CHECK_THAT(volume(document), WithinRel(blockVolume - pi * drill * drill / 4.0 * height, 1e-9));
    CHECK(infoOf(document, 4)["thread"]["callout"] == callout);
    CHECK_THAT(infoOf(document, 4)["thread"]["tapDrill"].get<double>(), WithinRel(drill, 1e-12));
    CHECK(hasFace(document, "hole:4:1:wall"));
  }
  CHECK(contains(refusal([&] { document.update(4, {{"type", "threaded"}, {"sketch", 3}, {"size", "M9"}, {"depthLimit", "throughBody"}}); }),
                 "is not a metric size of the table"));
  CHECK(contains(refusal([&] { document.update(4, {{"type", "screwClearance"}, {"sketch", 3}, {"size", "M9 x 0.75"}, {"depthLimit", "throughBody"}}); }),
                 "is not a metric size of the table"));
  CHECK(contains(refusal([&] { document.update(4, {{"type", "threaded"}, {"sketch", 3}, {"size", "M12x1"}, {"depthLimit", "throughBody"}}); }),
                 "M12 has no pitch of 1"));
  // A tap drill given in place of the table's: the hole, the thread and what was read all take it.
  document.update(4, {{"type", "threaded"}, {"sketch", 3}, {"size", "M12"}, {"tapDrill", 10.3}, {"depthLimit", "throughBody"}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - pi * 5.15 * 5.15 * height, 1e-9));
  CHECK_THAT(infoOf(document, 4)["values"]["diameter"].get<double>(), WithinRel(10.3, 1e-12));
  CHECK_THAT(infoOf(document, 4)["thread"]["tapDrill"].get<double>(), WithinRel(10.3, 1e-12));
  CHECK_THAT(infoOf(document, 4)["standard"]["tapDrill"].get<double>(), WithinRel(10.3, 1e-12));
  CHECK_THAT(infoOf(document, 4)["thread"]["majorDiameter"].get<double>(), WithinRel(12.0, 1e-12));
  CHECK(hasFace(document, "hole:4:1:wall"));
  checkSound(document);
  CHECK(contains(refusal([&] { document.update(4, {{"type", "threaded"}, {"sketch", 3}, {"size", "M12"}, {"tapDrill", 12.5}, {"depthLimit", "throughBody"}}); }),
                 "the tap drill of M12 lies from its minor to its major diameter"));
  CHECK(contains(refusal([&] { document.update(4, {{"type", "threaded"}, {"sketch", 3}, {"size", "M8"}, {"depthLimit", "value"}, {"depth", 10.0},
                                                   {"threadDepthType", "2.0x"}}); }),
                 "the thread is deeper than the hole"));
  CHECK(contains(refusal([&] { document.update(4, {{"type", "threaded"}, {"sketch", 3}, {"size", "M8"}, {"form", "counterbored"}, {"depthLimit", "throughBody"}}); }),
                 "a threaded hole is simple"));
  // A thread off the table, its sizes entered by hand: an inch pipe thread, drilled below no table minor.
  const Json inch = {{"type", "threaded"}, {"sketch", 3}, {"callout", "1/8-NPS"}, {"majorDiameter", 10.287}, {"minorDiameter", 8.48106},
                     {"pitch", 0.9398}, {"tapDrill", 8.8392}, {"depthLimit", "throughBody"}};
  document.update(4, inch);
  CHECK_THAT(volume(document), WithinRel(blockVolume - pi * 4.4196 * 4.4196 * height, 1e-9));
  CHECK(infoOf(document, 4)["thread"]["callout"] == "1/8-NPS");
  CHECK_THAT(infoOf(document, 4)["thread"]["majorDiameter"].get<double>(), WithinRel(10.287, 1e-12));
  CHECK_THAT(infoOf(document, 4)["thread"]["minorDiameter"].get<double>(), WithinRel(8.48106, 1e-12));
  CHECK_THAT(infoOf(document, 4)["thread"]["pitch"].get<double>(), WithinRel(0.9398, 1e-12));
  const kernel::ShapeStats piped = document.solid()->stats();
  CHECK_THAT(piped.area, WithinRel(4600.0 - 2.0 * pi * 4.4196 * 4.4196 + 2.0 * pi * 4.4196 * height, 1e-9));
  CHECK(piped.faces == 7);
  CHECK(piped.edges == 15);
  CHECK(piped.valid);
  Json wide = inch;
  wide["tapDrill"] = 10.5;
  CHECK(contains(refusal([&] { document.update(4, wide); }), "the tap drill of 1/8-NPS lies from its minor to its major diameter"));
  // Two points: one thread on two walls, repeated by a pattern like the hole.
  document.update(3, points(faceRef(top), {{10.0, 12.5}, {30.0, 12.5}}));
  CHECK(infoOf(document, 4)["thread"]["faces"].size() == 2);
  CHECK(document.state()["bodies"][0]["threads"][0]["faces"].size() == 2);
  checkSound(document);
}

TEST_CASE("a hole is chamfered at its start and at its end") {
  Document document = block();
  document.add("sketch", points(faceRef(top), {{20.0, 12.5}}));
  // Tapped M6 through the block: a cone at 45 degrees from the tap drill out to the major diameter at each mouth.
  const Json chamfer = {{"diameter", 6.0}, {"angle", 45.0}};
  document.add("hole", {{"type", "threaded"}, {"sketch", 3}, {"size", "M6"}, {"tapDrill", 5.0}, {"depthLimit", "throughBody"},
                        {"startChamfer", chamfer}, {"endChamfer", chamfer}});
  const double cone = 2.0 / 3.0 * pi;
  CHECK_THAT(volume(document), WithinRel(blockVolume - pi * 6.25 * height - 2.0 * cone, 1e-9));
  const kernel::ShapeStats tapped = document.solid()->stats();
  CHECK_THAT(tapped.area, WithinRel(4600.0 - 18.0 * pi + 2.0 * pi * 2.5 * (height - 1.0) + 2.0 * pi * 5.5 * 0.5 * std::sqrt(2.0), 1e-9));
  CHECK(tapped.faces == 9);
  CHECK(tapped.edges == 19);
  CHECK(tapped.valid);
  // The centroid of a frustum's side lies h (R + 2r) / 3 (R + r) from its wide end.
  const double fromMouth = 0.5 * 8.0 / 16.5;
  checkPoint(faceCentre(document, "hole:4:1:startChamfer"), {20.0, 12.5, height - fromMouth}, 1e-6);
  checkPoint(faceCentre(document, "hole:4:1:endChamfer"), {20.0, 12.5, fromMouth}, 1e-6);
  CHECK(infoOf(document, 4)["thread"]["faces"] == Json::array({"hole:4:1:wall"}));
  CHECK_THAT(infoOf(document, 4)["thread"]["length"].get<double>(), WithinRel(height - 1.0, 1e-9));
  checkHistory(document);

  // By an offset of the bore, on a blind hole.
  document.update(4, {{"sketch", 3}, {"diameter", 8.0}, {"depthLimit", "value"}, {"depth", 10.0}, {"tipAngle", 0.0}, {"startChamfer", {{"offset", 1.0}}}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - pi * 16.0 * 10.0 - pi * 13.0 / 3.0, 1e-9));
  const kernel::ShapeStats blind = document.solid()->stats();
  CHECK(blind.faces == 9);
  CHECK(blind.edges == 17);
  CHECK(blind.valid);

  // A counterbore is chamfered at its own mouth.
  document.update(4, {{"sketch", 3}, {"form", "counterbored"}, {"diameter", 8.0}, {"cboreDiameter", 14.0}, {"cboreDepth", 5.0}, {"depthLimit", "throughBody"},
                      {"startChamfer", {{"offset", 0.5}}}, {"endChamfer", {{"offset", 0.5}, {"angle", 30.0}}}});
  const double far = 0.5 * std::tan(30.0 * pi / 180.0);
  const double endCone = pi * far / 3.0 * (4.5 * 4.5 + 4.5 * 4.0 + 16.0) - pi * 16.0 * far;
  CHECK_THAT(volume(document), WithinRel(blockVolume - pi * 16.0 * height - pi * 33.0 * 5.0 - pi * 43.0 / 24.0 - endCone, 1e-9));
  const kernel::ShapeStats bored = document.solid()->stats();
  CHECK(bored.faces == 11);
  CHECK(bored.edges == 22);
  CHECK(bored.valid);
  CHECK(hasFace(document, "hole:4:1:cbore"));
  CHECK(hasFace(document, "hole:4:1:startChamfer"));
  checkSound(document);

  const auto refused = [&](const Json& extra) {
    Json params = {{"sketch", 3}, {"diameter", 8.0}, {"depthLimit", "throughBody"}};
    params.update(extra);
    return refusal([&] { document.update(4, params); });
  };
  CHECK(contains(refused({{"startChamfer", {{"offset", 1.0}, {"diameter", 12.0}}}}), "offset or its diameter"));
  CHECK(contains(refused({{"startChamfer", {{"offset", 1.0}, {"angle", 90.0}}}}), "between 0 and 90"));
  CHECK(contains(refused({{"startChamfer", {{"diameter", 8.0}}}}), "wider than the bore"));
  CHECK(contains(refused({{"startChamfer", {{"offset", 30.0}}}}), "deeper than what it opens"));
  CHECK(contains(refused({{"form", "countersunk"}, {"csinkDiameter", 12.0}, {"startChamfer", {{"offset", 1.0}}}}), "no start chamfer"));
  CHECK(contains(refused({{"depthLimit", "untilSelected"}, {"endChamfer", {{"offset", 1.0}}}}), "no end chamfer"));
}

TEST_CASE("the angle of a hole chamfer is measured from the face it opens") {
  Document document = block();
  document.add("sketch", points(faceRef(top), {{20.0, 12.5}}));
  // Bore 8 through the block, widened by 1 at each mouth: the chamfer goes tan(angle) deep.
  const auto params = [](double angle) {
    const Json chamfer = {{"offset", 1.0}, {"angle", angle}};
    return Json{{"sketch", 3}, {"diameter", 8.0}, {"depthLimit", "throughBody"}, {"startChamfer", chamfer}, {"endChamfer", chamfer}};
  };
  document.add("hole", params(45.0));
  const auto chamfered = [&](double angle) {
    document.update(4, params(angle));
    const double deep = std::tan(angle * pi / 180.0);
    CHECK_THAT(volume(document), WithinRel(blockVolume - pi * 16.0 * height - 2.0 * pi * deep * 13.0 / 3.0, 1e-9));
    const kernel::ShapeStats stats = document.solid()->stats();
    CHECK_THAT(stats.area, WithinRel(4600.0 - 50.0 * pi + 8.0 * pi * (height - 2.0 * deep) + 18.0 * pi * std::sqrt(1.0 + deep * deep), 1e-9));
    CHECK(stats.faces == 9);
    CHECK(stats.edges == 19);
    CHECK(stats.valid);
  };
  chamfered(45.0);
  chamfered(33.75);
  chamfered(60.0);
  checkSound(document);
}

TEST_CASE("a hole up to the next face has its end chamfer where it leaves the first wall") {
  Document document = block();
  document.add("sketch", points(faceRef(top), {{20.0, 12.5}}));
  const Json chamfer = {{"offset", 1.0}};
  document.add("hole", {{"sketch", 3}, {"diameter", 8.0}, {"depthLimit", "throughBody"}, {"startChamfer", chamfer}, {"endChamfer", chamfer}});
  const kernel::ShapeStats through = document.solid()->stats();
  document.update(4, {{"sketch", 3}, {"diameter", 8.0}, {"depthLimit", "untilNext"}, {"startChamfer", chamfer}, {"endChamfer", chamfer}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - pi * 16.0 * height - 2.0 * pi * 13.0 / 3.0, 1e-9));
  const kernel::ShapeStats next = document.solid()->stats();
  CHECK_THAT(next.area, WithinRel(through.area, 1e-9));
  CHECK(next.faces == 9);
  CHECK(next.edges == through.edges);
  CHECK(next.valid);
  CHECK(hasFace(document, "hole:4:1:endChamfer"));
  checkPoint(faceCentre(document, "hole:4:1:endChamfer"), {20.0, 12.5, 13.0 / 27.0}, 1e-6);
  checkSound(document);
}

TEST_CASE("a hole crossing another counts each curve they meet in as one edge once merged, wherever the seams fall") {
  // A hole 8 across down through the block, and one 4 across from the front, 3 to one side of its axis or the other.
  const auto crossed = [](double x, double deep) {
    Document document = block();
    document.add("sketch", points(faceRef(top), {{20.0, 12.5}}));
    document.add("hole", {{"sketch", 3}, {"diameter", 8.0}, {"depthLimit", "throughBody"}});
    document.add("sketch", points(faceRef("extrude:2:side:11"), {{x, 10.0}}));
    document.add("hole", {{"sketch", 5}, {"diameter", 4.0}, {"depthLimit", "value"}, {"depth", deep}, {"tipAngle", 118.0}});
    CHECK(document.solid()->stats().valid);
    const kernel::Solid::Unified merged = document.solid()->unified();
    return std::array{merged.faces, merged.edges - merged.seams};
  };
  // Through: the twelve of the block, two circles of each hole, and the one curve where their walls meet.
  CHECK(crossed(17.0, 25.0) == std::array{8, 17});
  CHECK(crossed(23.0, 25.0) == std::array{8, 17});
  // Blind, its tip half in the first hole: the curves of its wall and of its tip with the first, and what is left of the circle between them.
  CHECK(crossed(17.0, 12.5) == std::array{9, 18});
  CHECK(crossed(23.0, 12.5) == std::array{9, 18});
}

TEST_CASE("a relief widens the mouth of a tapped hole, and moves a countersink down") {
  Document document = block();
  document.add("sketch", points(faceRef(top), {{20.0, 12.5}}));
  const Json tapped = {{"type", "threaded"}, {"sketch", 3}, {"size", "M6"}, {"tapDrill", 5.0}, {"threadDepthType", "custom"}, {"threadDepth", 10.0},
                       {"depthLimit", "value"}, {"depth", 12.0}, {"tipAngle", 118.0}};
  document.add("hole", tapped);
  const double plainVolume = volume(document);
  const kernel::ShapeStats plain = document.solid()->stats();
  const kernel::Solid::Unified plainMerged = document.solid()->unified();

  Json relieved = tapped;
  relieved["relief"] = {{"diameter", 6.4}, {"depth", 1.2}, {"angle", 118.0}};
  document.update(4, relieved);
  // A ring 3.2 out from the bore of 2.5 down 1.2, then a cone at 118 degrees closing to the bore.
  const double floor = 0.7 / std::tan(59.0 * pi / 180.0);
  const double ring = pi * (3.2 * 3.2 - 6.25) * 1.2;
  const double cone = pi * floor / 3.0 * (3.2 * 3.2 + 3.2 * 2.5 + 6.25) - pi * 6.25 * floor;
  CHECK_THAT(volume(document), WithinRel(plainVolume - ring - cone, 1e-9));
  CHECK_THAT(ring + cone, WithinRel(17.57, 1e-3));
  const kernel::ShapeStats with = document.solid()->stats();
  const double slant = std::hypot(floor, 0.7);
  CHECK_THAT(with.area, WithinRel(plain.area - pi * (3.2 * 3.2 - 6.25) - 2.0 * pi * 2.5 * (1.2 + floor) + 2.0 * pi * 3.2 * 1.2 + pi * 5.7 * slant, 1e-9));
  const kernel::Solid::Unified merged = document.solid()->unified();
  CHECK(merged.faces == plainMerged.faces + 2);
  CHECK(merged.edges - merged.seams == plainMerged.edges - plainMerged.seams + 2);
  CHECK(with.valid);
  checkPoint(faceCentre(document, "hole:4:1:relief"), {20.0, 12.5, height - 0.6}, 1e-6);
  CHECK(hasFace(document, "hole:4:1:reliefFloor"));
  CHECK(infoOf(document, 4)["thread"]["faces"] == Json::array({"hole:4:1:wall"}));
  checkHistory(document);

  // A flat floor at 180 degrees.
  relieved["relief"]["angle"] = 180.0;
  document.update(4, relieved);
  CHECK_THAT(volume(document), WithinRel(plainVolume - ring, 1e-9));
  CHECK(document.solid()->unified().faces == plainMerged.faces + 2);

  // Countersunk through the block: the countersink's diameter held 0.2 down, the cone below it.
  const Json sunk = {{"sketch", 3}, {"form", "countersunk"}, {"diameter", 4.5}, {"csinkDiameter", 8.4}, {"csinkAngle", 90.0}, {"depthLimit", "throughBody"}};
  document.update(4, sunk);
  const double sunkVolume = volume(document);
  const kernel::Solid::Unified sunkMerged = document.solid()->unified();
  Json moved = sunk;
  moved["relief"] = {{"depth", 0.2}};
  document.update(4, moved);
  CHECK_THAT(volume(document), WithinRel(sunkVolume - pi * (4.2 * 4.2 - 2.25 * 2.25) * 0.2, 1e-9));
  const kernel::Solid::Unified movedMerged = document.solid()->unified();
  CHECK(movedMerged.faces == sunkMerged.faces + 1);
  CHECK(movedMerged.edges - movedMerged.seams == sunkMerged.edges - sunkMerged.seams + 1);
  CHECK(document.solid()->stats().valid);
  checkPoint(faceCentre(document, "hole:4:1:relief"), {20.0, 12.5, height - 0.1}, 1e-6);
  checkSound(document);

  const auto refused = [&](const Json& extra) {
    Json params = {{"sketch", 3}, {"diameter", 8.0}, {"depthLimit", "value"}, {"depth", 10.0}};
    params.update(extra);
    return refusal([&] { document.update(4, params); });
  };
  CHECK(contains(refused({{"form", "counterbored"}, {"cboreDiameter", 12.0}, {"cboreDepth", 2.0}, {"relief", {{"depth", 1.0}}}}), "simple or countersunk"));
  CHECK(contains(refused({{"relief", {{"diameter", 10.0}, {"depth", 1.0}}}, {"startChamfer", {{"offset", 1.0}}}}), "no start chamfer"));
  CHECK(contains(refused({{"relief", {{"diameter", 8.0}, {"depth", 1.0}}}}), "wider than its hole"));
  CHECK(contains(refused({{"relief", {{"diameter", 10.0}, {"depth", 0.0}}}}), "strictly positive"));
  CHECK(contains(refused({{"relief", {{"diameter", 10.0}, {"depth", 12.0}}}}), "deep enough for its relief"));
  CHECK(contains(refused({{"form", "countersunk"}, {"csinkDiameter", 12.0}, {"relief", {{"depth", 1.0}, {"diameter", 14.0}}}}), "diameter of its countersink"));
}

TEST_CASE("a hole of a given depth has its end chamfer where its bore comes out of the body, none when blind") {
  Document document = block();
  document.add("sketch", points(faceRef(top), {{20.0, 12.5}}));
  const Json chamfer = {{"offset", 1.0}};
  document.add("hole", {{"sketch", 3}, {"diameter", 8.0}, {"depthLimit", "throughBody"}, {"startChamfer", chamfer}, {"endChamfer", chamfer}});
  const kernel::ShapeStats through = document.solid()->stats();
  // Deeper than the block, its tip beyond it: the same hole as through the body.
  document.update(4, {{"sketch", 3}, {"diameter", 8.0}, {"depthLimit", "value"}, {"depth", height + 5.0}, {"tipAngle", 118.0},
                      {"startChamfer", chamfer}, {"endChamfer", chamfer}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - pi * 16.0 * height - 2.0 * pi * 13.0 / 3.0, 1e-9));
  const kernel::ShapeStats measured = document.solid()->stats();
  CHECK_THAT(measured.area, WithinRel(through.area, 1e-9));
  CHECK(measured.faces == 9);
  CHECK(measured.faces == through.faces);
  CHECK(measured.edges == through.edges);
  CHECK(measured.valid);
  CHECK(hasFace(document, "hole:4:1:endChamfer"));
  checkHistory(document);

  // As deep as the block, its bottom on the face it comes out of: chamfered there too.
  document.update(4, {{"sketch", 3}, {"diameter", 8.0}, {"depthLimit", "value"}, {"depth", height}, {"tipAngle", 118.0},
                      {"startChamfer", chamfer}, {"endChamfer", chamfer}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - pi * 16.0 * height - 2.0 * pi * 13.0 / 3.0, 1e-9));
  const kernel::ShapeStats flush = document.solid()->stats();
  CHECK_THAT(flush.area, WithinRel(through.area, 1e-9));
  CHECK(flush.faces == 9);
  CHECK(flush.edges == through.edges);
  CHECK(flush.valid);
  CHECK(hasFace(document, "hole:4:1:endChamfer"));

  // Blind, the end chamfer asked is left out.
  document.update(4, {{"sketch", 3}, {"diameter", 8.0}, {"depthLimit", "value"}, {"depth", 10.0}, {"tipAngle", 0.0}, {"startChamfer", chamfer}});
  const kernel::ShapeStats plain = document.solid()->stats();
  document.update(4, {{"sketch", 3}, {"diameter", 8.0}, {"depthLimit", "value"}, {"depth", 10.0}, {"tipAngle", 0.0}, {"startChamfer", chamfer},
                      {"endChamfer", chamfer}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - pi * 16.0 * 10.0 - pi * 13.0 / 3.0, 1e-9));
  const kernel::ShapeStats blind = document.solid()->stats();
  CHECK(blind.faces == plain.faces);
  CHECK(blind.edges == plain.edges);
  CHECK(blind.valid);
  CHECK_FALSE(hasFace(document, "hole:4:1:endChamfer"));
  checkSound(document);
}

TEST_CASE("an end chamfer on a tilted face is measured from the nearest point of the rim, its cone running out through the face") {
  // A wedge 20 thick whose far face is y = 20 + x / 4, drilled along Y at x = 20, where it is 25 deep.
  Json outline = points(datum("XY"), {{0.0, 0.0}, {40.0, 0.0}, {40.0, 30.0}, {0.0, 20.0}});
  for (std::uint32_t k = 0; k < 4; ++k) {
    outline["entities"].push_back(line(11 + k, 1 + k, 1 + (k + 1) % 4));
  }
  Document document;
  document.add("sketch", outline);
  document.add("extrude", {{"sketch", 1}, {"start", -10.0}, {"end", 10.0}});
  document.add("sketch", points(datum("XY"), {{20.0, 0.0}}));
  const Json through = {{"sketch", 3}, {"diameter", 8.0}, {"depthLimit", "throughBody"}, {"direction", axisDatum("Y")},
                        {"endChamfer", {{"offset", 1.0}}}};
  document.add("hole", through);
  // Bore of radius 4, chamfer 1 deep: the rim is nearest at y = 24, so the cone leaves the bore at y = 23 and its
  // radius is y - 19. At the angle t round the axis it meets the face at the radius 6 / (1 - cos t / 4).
  const double tilt = 0.25;
  const double reach = 6.0;
  const double opening = pi * reach * reach / std::pow(1.0 - tilt * tilt, 1.5);
  const double widened = 2.0 * pi * (reach * reach * reach / (6.0 * std::pow(1.0 - tilt * tilt, 1.5)) - reach * 16.0 / 2.0 + 64.0 / 3.0);
  const double wedge = 3800.0 + 20.0 * std::sqrt(1700.0);
  const double area = wedge - 16.0 * pi + 8.0 * pi * 23.0 + std::numbers::sqrt2 * (opening - 16.0 * pi) - opening * std::sqrt(1.0 + tilt * tilt);
  const auto measures = [&] {
    CHECK_THAT(volume(document), WithinRel(20000.0 - 16.0 * pi * 25.0 - widened, 1e-7));
    const kernel::ShapeStats stats = document.solid()->stats();
    CHECK_THAT(stats.area, WithinRel(area, 1e-7));
    CHECK(stats.faces == 8);
    CHECK(stats.edges == 17);
    CHECK(stats.valid);
    CHECK(hasFace(document, "hole:4:1:endChamfer"));
  };
  measures();
  // Of a given depth reaching past the face, the same hole.
  Json deep = through;
  deep["depthLimit"] = "value";
  deep["depth"] = 60.0;
  document.update(4, deep);
  measures();
  checkSound(document);
}

TEST_CASE("a countersink touching an edge of its face counts its rim as one edge once merged, as without seams") {
  Document document = block();
  // The rim, 10 across at 5 from the front, touches the front edge of the top face.
  document.add("sketch", points(faceRef(top), {{20.0, 5.0}}));
  document.add("hole", {{"sketch", 3}, {"form", "countersunk"}, {"diameter", 4.0}, {"csinkDiameter", 10.0}, {"csinkAngle", 90.0}, {"depthLimit", "throughBody"}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - pi * 4.0 * (height - 3.0) - pi * (25.0 + 10.0 + 4.0), 1e-9));
  const kernel::Solid::Unified merged = document.solid()->unified();
  CHECK(merged.faces == 8);
  // The twelve of the block, the front edge parted where the rim touches it, the rim and two circles.
  CHECK(merged.edges - merged.seams == 16);
  checkSound(document);
}
