// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "wireframe_support.hpp"

#include <filesystem>
#include <unistd.h>

// Face edits a user makes every day on simple parts, each with the volume
// worked out by hand. A case that cannot be built must be refused with a
// reason, never answered with a wrong solid.

using namespace support;

namespace {

const char* const top = "extrude:2:end";
const char* const bottom = "extrude:2:start";
const char* const front = "extrude:2:side:11";
const char* const right = "extrude:2:side:12";
const char* const back = "extrude:2:side:13";
const char* const left = "extrude:2:side:14";

Json delta(double x, double y, double z) { return {{"type", "deltaXyz"}, {"translation", {x, y, z}}}; }

std::vector<std::string> facesStarting(const Document& document, const std::string& prefix) {
  std::vector<std::string> found;
  for (const std::string& name : document.solid()->faceNames()) {
    if (name.starts_with(prefix)) {
      found.push_back(name);
    }
  }
  return found;
}

void move(Document& document, const std::vector<std::string>& faces, const Json& motion) {
  document.add("moveFace", {{"faces", faces}, {"motion", motion}});
}

template <typename Change>
void expectRefusal(Change&& change, const std::string& part) {
  const std::string text = refusal(change);
  INFO(text);
  CHECK(contains(text, part));
}

void expectVolume(const Document& document, double expected) {
  CHECK_THAT(volume(document), WithinRel(expected, 1e-7));
  CHECK(document.solid()->stats().valid);
}

// The cross section of what a blend of radius `r` takes off a right-angled edge.
double blendArea(double r) { return (1.0 - pi / 4.0) * r * r; }

Document edgesBlended(const std::vector<std::string>& edges, double radius) {
  Document document = block();
  document.add("edgeBlend", {{"edges", edges}, {"radius", radius}});
  return document;
}

Document edgesChamfered(const std::vector<std::string>& edges, double distance) {
  Document document = block();
  document.add("chamfer", {{"edges", edges}, {"distance", distance}});
  return document;
}

std::string edgeOf(const char* one, const char* other) { return std::string("edge(") + one + "|" + other + ")"; }

// A boss 10 by 10 and 4 high on the top, from (5, 5): feature 4.
Document stepped() {
  Document document = block();
  document.add("sketch", rectangle(faceRef(top), 5.0, 5.0, 15.0, 15.0));
  document.add("extrude", {{"sketch", 3}, {"end", 4.0}, {"boolean", "unite"}});
  return document;
}

// A hole 6 across at (8, 8) of the top, through or 10 deep with a tip of 118 degrees: feature 4.
Document drilled(bool through) {
  Document document = block();
  document.add("sketch", points(faceRef(top), {{8.0, 8.0}}));
  if (through) {
    document.add("hole", {{"sketch", 3}, {"diameter", 6.0}, {"depthLimit", "throughBody"}});
  } else {
    document.add("hole", {{"sketch", 3}, {"diameter", 6.0}, {"depthLimit", "value"}, {"depth", 10.0}});
  }
  return document;
}

const double tipHeight = 3.0 / std::tan(59.0 * pi / 180.0);
const double blindVolume = blockVolume - pi * 9.0 * 10.0 - pi * 9.0 * tipHeight / 3.0;

// The right part of the block cut down to 10 high from x = 20: feature 4, its floor `extrude:4:end`.
Document notched() {
  Document document = block();
  document.add("sketch", rectangle(faceRef(top), 20.0, -5.0, 45.0, 30.0));
  document.add("extrude", {{"sketch", 3}, {"end", -10.0}, {"boolean", "subtract"}});
  return document;
}

}  // namespace

TEST_CASE("a face of a block is moved either way", "[sync-cases]") {
  SECTION("top down") {
    Document document = block();
    move(document, {top}, delta(0.0, 0.0, -5.0));
    expectVolume(document, 40.0 * 25.0 * 15.0);
    CHECK(document.solid()->stats().faces == 6);
  }
  SECTION("top nearly to the bottom") {
    Document document = block();
    move(document, {top}, delta(0.0, 0.0, -19.5));
    expectVolume(document, 40.0 * 25.0 * 0.5);
  }
  SECTION("bottom down") {
    Document document = block();
    move(document, {bottom}, delta(0.0, 0.0, -5.0));
    expectVolume(document, 40.0 * 25.0 * 25.0);
  }
  SECTION("side out and in") {
    Document document = block();
    move(document, {right}, delta(10.0, 0.0, 0.0));
    expectVolume(document, 50.0 * 25.0 * 20.0);
    document.update(3, {{"faces", {right}}, {"motion", delta(-30.0, 0.0, 0.0)}});
    expectVolume(document, 10.0 * 25.0 * 20.0);
  }
  SECTION("two faces at once") {
    Document document = block();
    move(document, {top, right}, delta(5.0, 0.0, 5.0));
    expectVolume(document, 45.0 * 25.0 * 25.0);
  }
  SECTION("through the opposite face") {
    Document document = block();
    expectRefusal([&] { move(document, {right}, delta(-40.0, 0.0, 0.0)); }, "would pass through the body");
    expectRefusal([&] { move(document, {right}, delta(-55.0, 0.0, 0.0)); }, "would pass through the body");
  }
}

TEST_CASE("the faces of a boss are moved until a face disappears or meets another", "[sync-cases]") {
  const double base = blockVolume;
  SECTION("boss top up and down") {
    Document document = stepped();
    move(document, {"extrude:4:end"}, delta(0.0, 0.0, 3.0));
    expectVolume(document, base + 700.0);
    document.update(5, {{"faces", {"extrude:4:end"}}, {"motion", delta(0.0, 0.0, -2.0)}});
    expectVolume(document, base + 200.0);
  }
  SECTION("boss top down to the top of the block, then into it") {
    Document document = stepped();
    move(document, {"extrude:4:end"}, delta(0.0, 0.0, -4.0));
    expectVolume(document, base);
    CHECK(document.solid()->stats().faces == 6);
    document.update(5, {{"faces", {"extrude:4:end"}}, {"motion", delta(0.0, 0.0, -6.0)}});
    expectVolume(document, base - 200.0);
    CHECK(document.solid()->stats().faces == 11);
  }
  SECTION("boss side out") {
    Document document = stepped();
    move(document, {"extrude:4:side:12"}, delta(5.0, 0.0, 0.0));
    expectVolume(document, base + 15.0 * 10.0 * 4.0);
  }
  SECTION("boss side flush with the side of the block") {
    Document document = stepped();
    move(document, {"extrude:4:side:12"}, delta(25.0, 0.0, 0.0));
    expectVolume(document, base + 35.0 * 10.0 * 4.0);
    // Flush with the side of the block, the two faces become one, under the name of the face moved.
    CHECK(hasFace(document, "extrude:4:side:12"));
    CHECK(!hasFace(document, right));
    CHECK(document.solid()->stats().faces == 10);
    checkSound(document);
  }
  SECTION("boss side to the other side") {
    Document document = stepped();
    expectRefusal([&] { move(document, {"extrude:4:side:12"}, delta(-10.0, 0.0, 0.0)); }, "would pass through the body");
  }
  SECTION("side of the block up to the boss") {
    Document document = stepped();
    move(document, {right}, delta(-25.0, 0.0, 0.0));
    expectVolume(document, 15.0 * 25.0 * 20.0 + 400.0);
    CHECK(hasFace(document, right));
    // Brought flush with the side of the boss, the two become one face.
    checkPoint(faceCentre(document, right), {15.0, (500.0 * 12.5 + 40.0 * 10.0) / 540.0, (500.0 * 10.0 + 40.0 * 22.0) / 540.0}, 1e-6);
    CHECK(!hasFace(document, "extrude:4:side:12"));
    checkSound(document);
  }
  SECTION("whole boss along the top and up") {
    Document document = stepped();
    move(document, facesStarting(document, "extrude:4:"), delta(10.0, 0.0, 0.0));
    expectVolume(document, base + 400.0);
    checkPoint(faceCentre(document, "extrude:4:end"), {20.0, 10.0, 24.0}, 1e-6);
  }
}

TEST_CASE("a face of a block with a blend is moved", "[sync-cases]") {
  const std::string edge = edgeOf(top, right);
  const double cut = blendArea(3.0);
  SECTION("top up and down, the blend kept") {
    Document document = edgesBlended({edge}, 3.0);
    move(document, {top}, delta(0.0, 0.0, 5.0));
    expectVolume(document, 40.0 * 25.0 * 25.0 - cut * 25.0);
    document.update(4, {{"faces", {top}}, {"motion", delta(0.0, 0.0, -5.0)}});
    expectVolume(document, 40.0 * 25.0 * 15.0 - cut * 25.0);
  }
  SECTION("the blended side in") {
    Document document = edgesBlended({edge}, 3.0);
    move(document, {right}, delta(-10.0, 0.0, 0.0));
    expectVolume(document, 30.0 * 25.0 * 20.0 - cut * 25.0);
  }
  SECTION("a face the blend ends on, out and in") {
    Document document = edgesBlended({edge}, 3.0);
    move(document, {front}, delta(0.0, -5.0, 0.0));
    expectVolume(document, 40.0 * 30.0 * 20.0 - cut * 30.0);
    document.update(4, {{"faces", {front}}, {"motion", delta(0.0, 5.0, 0.0)}});
    expectVolume(document, 40.0 * 20.0 * 20.0 - cut * 20.0);
  }
  SECTION("the face opposite the blend") {
    Document document = edgesBlended({edge}, 3.0);
    move(document, {left}, delta(-5.0, 0.0, 0.0));
    expectVolume(document, 45.0 * 25.0 * 20.0 - cut * 25.0);
  }
  SECTION("top of a block blended all round its top") {
    Document document = edgesBlended({edgeOf(top, front), edgeOf(top, right), edgeOf(top, back), edgeOf(top, left)}, 2.0);
    const double before = volume(document);
    move(document, {top}, delta(0.0, 0.0, 5.0));
    expectVolume(document, before + 5.0 * 40.0 * 25.0);
  }
  SECTION("a side of a block blended all round its top") {
    Document document = edgesBlended({edgeOf(top, front), edgeOf(top, right), edgeOf(top, back), edgeOf(top, left)}, 2.0);
    const double before = volume(document);
    move(document, {right}, delta(-10.0, 0.0, 0.0));
    expectVolume(document, before - 10.0 * (25.0 * 20.0 - 2.0 * blendArea(2.0)));
  }
  SECTION("top of a block with its upright edges blended") {
    Document document = edgesBlended({edgeOf(front, right), edgeOf(right, back), edgeOf(back, left), edgeOf(front, left)}, 3.0);
    const double before = volume(document);
    CHECK_THAT(before, WithinRel(blockVolume - 4.0 * cut * 20.0, 1e-9));
    move(document, {top}, delta(0.0, 0.0, 5.0));
    expectVolume(document, before + 5.0 * (40.0 * 25.0 - 4.0 * cut));
  }
  SECTION("a side of a block with its upright edges blended") {
    Document document = edgesBlended({edgeOf(front, right), edgeOf(right, back), edgeOf(back, left), edgeOf(front, left)}, 3.0);
    const double before = volume(document);
    move(document, {right}, delta(-10.0, 0.0, 0.0));
    expectVolume(document, before - 10.0 * 25.0 * 20.0);
  }
}

TEST_CASE("a face of a block with a chamfer is moved", "[sync-cases]") {
  const std::string edge = edgeOf(top, right);
  SECTION("top up: the chamfer plane stays and grows") {
    Document document = edgesChamfered({edge}, 2.0);
    CHECK_THAT(volume(document), WithinRel(blockVolume - 2.0 * 25.0, 1e-9));
    move(document, {top}, delta(0.0, 0.0, 5.0));
    expectVolume(document, 40.0 * 25.0 * 25.0 - 24.5 * 25.0);
  }
  SECTION("top down a little") {
    Document document = edgesChamfered({edge}, 2.0);
    move(document, {top}, delta(0.0, 0.0, -1.0));
    expectVolume(document, 40.0 * 25.0 * 19.0 - 0.5 * 25.0);
  }
  SECTION("top down past the chamfer, which is swallowed") {
    Document document = edgesChamfered({edge}, 2.0);
    const auto chamfer = facesStarting(document, "chamfer:3");
    REQUIRE(chamfer.size() == 1);
    move(document, {top}, delta(0.0, 0.0, -3.0));
    expectVolume(document, 40.0 * 25.0 * 17.0);
    CHECK(document.solid()->stats().faces == 6);
    CHECK(!hasFace(document, chamfer.front()));
    checkPoint(faceCentre(document, top), {20.0, 12.5, 17.0}, 1e-6);
    checkPoint(faceCentre(document, right), {40.0, 12.5, 8.5}, 1e-6);
    checkSound(document);
  }
  SECTION("the chamfered side out") {
    Document document = edgesChamfered({edge}, 2.0);
    move(document, {right}, delta(5.0, 0.0, 0.0));
    expectVolume(document, 45.0 * 25.0 * 20.0 - 24.5 * 25.0);
  }
  SECTION("top of a block with its upright edges chamfered") {
    Document document = edgesChamfered({edgeOf(front, right), edgeOf(right, back), edgeOf(back, left), edgeOf(front, left)}, 2.0);
    move(document, {top}, delta(0.0, 0.0, 5.0));
    expectVolume(document, 25.0 * (40.0 * 25.0 - 4.0 * 2.0));
  }
  SECTION("the chamfer face itself, along its normal") {
    Document document = edgesChamfered({edge}, 2.0);
    const auto chamfer = facesStarting(document, "chamfer:3");
    REQUIRE(chamfer.size() == 1);
    // One along its normal (1, 0, 1) / sqrt 2: the legs go from 2 to 2 - sqrt 2, the corner cut is smaller.
    document.add("offsetRegion", {{"faces", chamfer}, {"distance", 1.0}});
    const double leg = 2.0 - std::numbers::sqrt2;
    expectVolume(document, blockVolume - 0.5 * leg * leg * 25.0);
  }
}

TEST_CASE("a face of a block with a hole is moved, and the hole itself", "[sync-cases]") {
  const double through = blockVolume - pi * 9.0 * height;
  SECTION("top up and down over a through hole") {
    Document document = drilled(true);
    move(document, {top}, delta(0.0, 0.0, 5.0));
    expectVolume(document, 40.0 * 25.0 * 25.0 - pi * 9.0 * 25.0);
    document.update(5, {{"faces", {top}}, {"motion", delta(0.0, 0.0, -5.0)}});
    expectVolume(document, 40.0 * 25.0 * 15.0 - pi * 9.0 * 15.0);
  }
  SECTION("a side towards the hole") {
    Document document = drilled(true);
    move(document, {left}, delta(3.0, 0.0, 0.0));
    expectVolume(document, 37.0 * 25.0 * 20.0 - pi * 9.0 * 20.0);
    move(document, {front}, delta(0.0, 3.0, 0.0));
    expectVolume(document, 37.0 * 22.0 * 20.0 - pi * 9.0 * 20.0);
  }
  SECTION("top up and down over a blind hole") {
    Document document = drilled(false);
    CHECK_THAT(volume(document), WithinRel(blindVolume, 1e-9));
    move(document, {top}, delta(0.0, 0.0, 5.0));
    expectVolume(document, blindVolume + 5.0 * (1000.0 - pi * 9.0));
    document.update(5, {{"faces", {top}}, {"motion", delta(0.0, 0.0, -5.0)}});
    expectVolume(document, blindVolume - 5.0 * (1000.0 - pi * 9.0));
  }
  SECTION("top down past the bottom of a blind hole, which goes") {
    Document document = drilled(false);
    move(document, {top}, delta(0.0, 0.0, -12.0));
    expectVolume(document, 40.0 * 25.0 * 8.0);
    CHECK(document.solid()->stats().faces == 6);
  }
  SECTION("a blind hole widened") {
    Document document = drilled(false);
    document.add("offsetRegion", {{"faces", {"hole:4:1:wall"}}, {"distance", -1.0}});
    const double tan59 = std::tan(59.0 * pi / 180.0);
    const double meet = 10.0 - tipHeight + 4.0 / tan59;
    expectVolume(document, blockVolume - pi * 16.0 * (20.0 - meet) - pi * 16.0 * (4.0 / tan59) / 3.0);
  }
  SECTION("a blind hole moved as a whole") {
    Document document = drilled(false);
    move(document, facesStarting(document, "hole:4:"), delta(10.0, 5.0, 0.0));
    expectVolume(document, blindVolume);
  }
  SECTION("a through hole moved by its wall along a distance") {
    Document document = drilled(true);
    move(document, {"hole:4:1:wall"}, {{"type", "distance"}, {"direction", axisDatum("X")}, {"distance", 12.0}});
    expectVolume(document, through);
    checkPoint(faceCentre(document, "hole:4:1:wall"), {20.0, 8.0, 10.0}, 1e-6);
  }
  SECTION("a through hole widened then narrowed") {
    Document document = drilled(true);
    document.add("offsetRegion", {{"faces", {"hole:4:1:wall"}}, {"distance", 1.0}});
    expectVolume(document, blockVolume - pi * 4.0 * height);
  }
}

TEST_CASE("a planar face is tilted by an angle", "[sync-cases]") {
  SECTION("a side about an upright line through its middle") {
    Document document = block();
    const Json axis = {{"type", "vector"}, {"point", {40.0, 12.5, 0.0}}, {"direction", {0.0, 0.0, 1.0}}};
    move(document, {right}, {{"type", "angle"}, {"axis", axis}, {"angle", 10.0}});
    expectVolume(document, blockVolume);
  }
  SECTION("the top over a through hole") {
    Document document = drilled(true);
    const Json hinge = {{"type", "vector"}, {"point", {0.0, 12.5, 20.0}}, {"direction", {1.0, 0.0, 0.0}}};
    move(document, {top}, {{"type", "angle"}, {"axis", hinge}, {"angle", 10.0}});
    expectVolume(document, blockVolume - pi * 9.0 * (20.0 - 4.5 * std::tan(10.0 * pi / 180.0)));
  }
  SECTION("the top beside a blend") {
    Document document = edgesBlended({edgeOf(top, right)}, 3.0);
    const Json hinge = {{"type", "vector"}, {"point", {0.0, 12.5, 20.0}}, {"direction", {1.0, 0.0, 0.0}}};
    move(document, {top}, {{"type", "angle"}, {"axis", hinge}, {"angle", 10.0}});
    CHECK(document.solid()->stats().valid);
    CHECK_THAT(volume(document), WithinRel(blockVolume - blendArea(3.0) * 25.0 / std::cos(10.0 * pi / 180.0), 1e-3));
  }
  SECTION("a side about a line along its top edge") {
    Document document = block();
    const Json hinge = {{"type", "vector"}, {"point", {40.0, 0.0, 20.0}}, {"direction", {0.0, 1.0, 0.0}}};
    // Turned so that its foot goes out: a wedge of base tan(15) * 20 added.
    move(document, {right}, {{"type", "angle"}, {"axis", hinge}, {"angle", -15.0}});
    const double spread = 20.0 * std::tan(15.0 * pi / 180.0);
    CHECK(document.solid()->stats().valid);
    const double grown = blockVolume + 0.5 * spread * 20.0 * 25.0;
    const double shrunk = blockVolume - 0.5 * spread * 20.0 * 25.0;
    CHECK((std::abs(volume(document) - grown) < 1e-6 || std::abs(volume(document) - shrunk) < 1e-6));
  }
}

TEST_CASE("faces made by booleans are moved", "[sync-cases]") {
  const double base = blockVolume - 20.0 * 25.0 * 10.0;
  SECTION("the floor of a notch up and down") {
    Document document = notched();
    CHECK_THAT(volume(document), WithinRel(base, 1e-9));
    move(document, {"extrude:4:end"}, delta(0.0, 0.0, 5.0));
    expectVolume(document, base + 20.0 * 25.0 * 5.0);
    document.update(5, {{"faces", {"extrude:4:end"}}, {"motion", delta(0.0, 0.0, -5.0)}});
    expectVolume(document, base - 20.0 * 25.0 * 5.0);
  }
  SECTION("the wall of a notch") {
    Document document = notched();
    move(document, {"extrude:4:side:14"}, delta(5.0, 0.0, 0.0));
    expectVolume(document, base + 5.0 * 25.0 * 10.0);
  }
  SECTION("the floor of a notch up to the top, which fills the notch") {
    Document document = notched();
    move(document, {"extrude:4:end"}, delta(0.0, 0.0, 10.0));
    expectVolume(document, blockVolume);
    CHECK(document.solid()->stats().faces == 6);
    CHECK(!hasFace(document, "extrude:4:side:14"));
    // Merged with the top it ends flush with, the face moved keeps its name.
    CHECK(!hasFace(document, top));
    checkPoint(faceCentre(document, "extrude:4:end"), {20.0, 12.5, 20.0}, 1e-6);
    checkPoint(faceCentre(document, right), {40.0, 12.5, 10.0}, 1e-6);
    checkSound(document);
  }
  SECTION("the top of a block with a pocket") {
    Document document = block();
    document.add("sketch", rectangle(faceRef(top), 5.0, 5.0, 15.0, 15.0));
    document.add("extrude", {{"sketch", 3}, {"end", -4.0}, {"boolean", "subtract"}});
    move(document, {top}, delta(0.0, 0.0, -2.0));
    expectVolume(document, 40.0 * 25.0 * 18.0 - 200.0);
    // Past the floor of the pocket, the pocket goes.
    document.update(5, {{"faces", {top}}, {"motion", delta(0.0, 0.0, -5.0)}});
    expectVolume(document, 40.0 * 25.0 * 15.0);
    CHECK(document.solid()->stats().faces == 6);
  }
  SECTION("a round boss widened and raised") {
    Document document = block();
    document.add("sketch", circle(faceRef(top), 10.0, 10.0, 4.0));
    document.add("extrude", {{"sketch", 3}, {"end", 5.0}, {"boolean", "unite"}});
    document.add("offsetRegion", {{"faces", {"extrude:4:side:10"}}, {"distance", 1.0}});
    expectVolume(document, blockVolume + pi * 25.0 * 5.0);
    move(document, {"extrude:4:end"}, delta(0.0, 0.0, 3.0));
    expectVolume(document, blockVolume + pi * 25.0 * 8.0);
  }
}

namespace {

// A block 40 by 30 by 20 with a corner at the origin, its faces named as those of `block()`.
Document wideBlock() {
  Document document;
  document.add("sketch", rectangle(datum("XY"), 0.0, 0.0, 40.0, 30.0));
  document.add("extrude", {{"sketch", 1}, {"end", 20.0}});
  return document;
}

std::vector<std::string> facesBut(const Document& document, const std::string& left) {
  std::vector<std::string> names = document.solid()->faceNames();
  std::erase(names, left);
  std::sort(names.begin(), names.end());
  return names;
}

}  // namespace

TEST_CASE("a face moved past the chamfer next to it swallows the chamfer", "[sync-cases]") {
  Document document = wideBlock();
  document.add("chamfer", {{"edges", {edgeOf(top, right)}}, {"distance", 5.0}});
  CHECK_THAT(volume(document), WithinRel(24000.0 - 12.5 * 30.0, 1e-9));
  REQUIRE(document.solid()->stats().faces == 7);
  const auto chamfer = facesStarting(document, "chamfer:3");
  REQUIRE(chamfer.size() == 1);
  SECTION("in by 3: the chamfer narrows") {
    move(document, {right}, delta(-3.0, 0.0, 0.0));
    expectVolume(document, 37.0 * 30.0 * 20.0 - 0.5 * 2.0 * 2.0 * 30.0);
    CHECK(document.solid()->stats().faces == 7);
    CHECK(hasFace(document, chamfer.front()));
  }
  SECTION("in by 10: the chamfer is swallowed") {
    const auto kept = facesBut(document, chamfer.front());
    move(document, {right}, delta(-10.0, 0.0, 0.0));
    expectVolume(document, 30.0 * 30.0 * 20.0);
    CHECK(document.solid()->stats().faces == 6);
    CHECK(!hasFace(document, chamfer.front()));
    CHECK(facesBut(document, "") == kept);
    checkPoint(faceCentre(document, top), {15.0, 15.0, 20.0}, 1e-6);
    checkPoint(faceCentre(document, right), {30.0, 15.0, 10.0}, 1e-6);
    checkSound(document);
  }
  SECTION("in by exactly the chamfer: it shrinks to an edge and goes") {
    const auto kept = facesBut(document, chamfer.front());
    move(document, {right}, delta(-5.0, 0.0, 0.0));
    expectVolume(document, 35.0 * 30.0 * 20.0);
    CHECK(document.solid()->stats().faces == 6);
    CHECK(facesBut(document, "") == kept);
    checkPoint(faceCentre(document, top), {17.5, 15.0, 20.0}, 1e-6);
    checkPoint(faceCentre(document, right), {35.0, 15.0, 10.0}, 1e-6);
    checkSound(document);
  }
  SECTION("out by 5: the chamfer grows") {
    move(document, {right}, delta(5.0, 0.0, 0.0));
    expectVolume(document, 45.0 * 30.0 * 20.0 - 0.5 * 10.0 * 10.0 * 30.0);
    CHECK(document.solid()->stats().faces == 7);
  }
  SECTION("the top down by 10, past the chamfer") {
    const auto kept = facesBut(document, chamfer.front());
    move(document, {top}, delta(0.0, 0.0, -10.0));
    expectVolume(document, 40.0 * 30.0 * 10.0);
    CHECK(document.solid()->stats().faces == 6);
    CHECK(facesBut(document, "") == kept);
    checkPoint(faceCentre(document, top), {20.0, 15.0, 10.0}, 1e-6);
    checkPoint(faceCentre(document, right), {40.0, 15.0, 5.0}, 1e-6);
    checkSound(document);
  }
  SECTION("the top and the side together, the chamfer between them moving with both") {
    move(document, {top, right}, delta(10.0, 0.0, -10.0));
    expectVolume(document, 50.0 * 30.0 * 10.0 - 0.5 * 5.0 * 5.0 * 30.0);
    CHECK(document.solid()->stats().faces == 7);
    CHECK(hasFace(document, chamfer.front()));
    checkPoint(faceCentre(document, top), {22.5, 15.0, 10.0}, 1e-6);
    checkPoint(faceCentre(document, right), {50.0, 15.0, 2.5}, 1e-6);
    checkSound(document);
  }
  SECTION("the same with the side in, which the chamfer cannot follow: refused") {
    expectRefusal([&] { move(document, {top, right}, delta(-10.0, 0.0, -10.0)); }, "cannot follow");
  }
  SECTION("Offset Face, the top down by 10, swallows it too") {
    document.add("offsetFace", {{"faces", {top}}, {"distance", -10.0}});
    expectVolume(document, 40.0 * 30.0 * 10.0);
    CHECK(!hasFace(document, chamfer.front()));
    checkPoint(faceCentre(document, top), {20.0, 15.0, 10.0}, 1e-6);
  }
  SECTION("each face its own offset, the top down by 10 and the front out by 2") {
    const auto names = document.solid()->faceNames();
    const auto idOf = [&](const std::string& name) {
      return static_cast<std::uint32_t>(std::find(names.begin(), names.end(), name) - names.begin() + 1);
    };
    const std::vector<std::pair<std::uint32_t, double>> offsets{{idOf(top), -10.0}, {idOf(front), 2.0}};
    const kernel::Solid offset = document.solid()->facesOffsetEach(offsets);
    CHECK_THAT(offset.volume(), WithinRel(40.0 * 32.0 * 10.0, 1e-7));
    CHECK(!hasFace(offset, chamfer.front()));
    checkPoint(faceCentre(offset, top), {20.0, 14.0, 10.0}, 1e-6);
  }
  SECTION("Replace Face lays the top on a plane at 10, past it") {
    document.add("datumPlane", {{"type", "xcyc"}, {"distance", 10.0}});
    document.add("replaceFace", {{"faces", {top}}, {"replacement", featureRef(4)}});
    expectVolume(document, 40.0 * 30.0 * 10.0);
    CHECK(!hasFace(document, chamfer.front()));
    checkPoint(faceCentre(document, top), {20.0, 15.0, 10.0}, 1e-6);
  }
  SECTION("through the opposite face, still refused") {
    expectRefusal([&] { move(document, {right}, delta(-40.0, 0.0, 0.0)); }, "would pass through the body");
  }
}

TEST_CASE("a face moved past a blend swallows it, a blend it runs into is rebuilt", "[sync-cases]") {
  SECTION("the side a round runs into, in by 10: the round is rebuilt") {
    Document document = wideBlock();
    document.add("edgeBlend", {{"edges", {edgeOf(top, right)}}, {"radius", 5.0}});
    REQUIRE(document.solid()->stats().faces == 7);
    move(document, {right}, delta(-10.0, 0.0, 0.0));
    expectVolume(document, 30.0 * 30.0 * 20.0 - blendArea(5.0) * 30.0);
    CHECK(document.solid()->stats().faces == 7);
  }
  SECTION("a side moved past the top and the round on its far edge, flush with the step") {
    Document document = notched();
    const std::string wall = "extrude:4:side:14";
    REQUIRE(hasFace(document, wall));
    document.add("edgeBlend", {{"edges", {edgeOf(top, wall.c_str())}}, {"radius", 3.0}});
    CHECK_THAT(volume(document), WithinRel(15000.0 - blendArea(3.0) * 25.0, 1e-9));
    move(document, {left}, delta(10.0, 0.0, 0.0));
    expectVolume(document, 15000.0 - 10.0 * 25.0 * 20.0 - blendArea(3.0) * 25.0);
    document.update(6, {{"faces", {left}}, {"motion", delta(20.0, 0.0, 0.0)}});
    expectVolume(document, 20.0 * 25.0 * 10.0);
    CHECK(document.solid()->stats().faces == 6);
    CHECK(hasFace(document, left));
    CHECK(!hasFace(document, top));
    checkPoint(faceCentre(document, left), {20.0, 12.5, 5.0}, 1e-6);
    checkSound(document);
  }
}

TEST_CASE("a face swallowing a neighbour does not run into another part of the body", "[sync-cases]") {
  // A U in section: a base 10 high, a left arm 10 wide up to 30, a right arm 10 wide up to 20.
  Document document = wideBlock();
  document.update(2, {{"sketch", 1}, {"end", 10.0}});
  document.add("sketch", rectangle(datum("XY"), 0.0, 0.0, 10.0, 30.0));
  document.add("extrude", {{"sketch", 3}, {"end", 30.0}, {"boolean", "unite"}});
  document.add("sketch", rectangle(datum("XY"), 30.0, 0.0, 40.0, 30.0));
  document.add("extrude", {{"sketch", 5}, {"end", 20.0}, {"boolean", "unite"}});
  const double section = 40.0 * 10.0 + 10.0 * 20.0 + 10.0 * 10.0;
  REQUIRE_THAT(volume(document), WithinRel(section * 30.0, 1e-9));
  const auto faceAt = [&](double x, double z) {
    std::string found;
    for (const std::string& name : document.solid()->faceNames()) {
      const auto centre = faceCentre(document, name);
      if (std::abs(centre[0] - x) < 1e-6 && std::abs(centre[2] - z) < 1e-6) {
        found = name;
      }
    }
    return found;
  };
  const std::string wall = faceAt(10.0, 20.0);
  const std::string lowWall = faceAt(30.0, 15.0);
  REQUIRE(!wall.empty());
  REQUIRE(!lowWall.empty());
  SECTION("the inner wall of the right arm pushed into the left arm, where it would end inside material") {
    expectRefusal([&] { move(document, {lowWall}, delta(-25.0, 0.0, 0.0)); }, "runs into another part");
  }
  SECTION("the inner wall of the left arm pushed past the right arm, which it overhangs") {
    move(document, {wall}, delta(25.0, 0.0, 0.0));
    expectVolume(document, (section + 20.0 * 20.0 + 5.0 * 10.0) * 30.0);
    checkPoint(faceCentre(document, wall), {35.0, 15.0, 25.0}, 1e-6);
    checkSound(document);
  }
  SECTION("the same wall brought flush with the right arm fills the gap") {
    move(document, {wall}, delta(20.0, 0.0, 0.0));
    expectVolume(document, (section + 20.0 * 20.0) * 30.0);
    checkPoint(faceCentre(document, wall), {30.0, 15.0, 25.0}, 1e-6);
    CHECK(document.solid()->stats().faces == 8);
    checkSound(document);
  }
}

namespace {

double faceArea(const Document& document, const std::string& name) {
  const auto names = document.solid()->faceNames();
  const auto at = std::find(names.begin(), names.end(), name);
  REQUIRE(at != names.end());
  return document.solid()->faceGeometry(static_cast<std::uint32_t>(at - names.begin()) + 1).area;
}

}  // namespace

// A solid whose volume no move of the face can give is refused after the move is built; the body
// beyond the slab the face sweeps is measured when the change passes the face's area times the
// distance by a quarter: faces that widen between slanted neighbours, or carry their blends, pass.
TEST_CASE("a move that changes more than the face's area times the distance is kept when sound", "[sync-cases]") {
  SECTION("the top between four chamfers, in by 2: it widens on its way") {
    Document document = block();
    document.add("chamfer", {{"edges", {edgeOf(top, front), edgeOf(top, right), edgeOf(top, back), edgeOf(top, left)}}, {"distance", 10.0}});
    REQUIRE_THAT(faceArea(document, top), WithinRel(20.0 * 5.0, 1e-9));
    const double before = volume(document);
    move(document, {top}, delta(0.0, 0.0, -2.0));
    // The top is (20 + 2t) by (5 + 2t) at depth t.
    expectVolume(document, before - (200.0 + 100.0 + 32.0 / 3.0));
    CHECK_THAT(faceArea(document, top), WithinRel(24.0 * 9.0, 1e-9));
    CHECK(document.solid()->stats().faces == 10);
    checkSound(document);
  }
  SECTION("the top rounded on its four edges, out by 3: the rounds ride along") {
    Document document = edgesBlended({edgeOf(top, front), edgeOf(top, right), edgeOf(top, back), edgeOf(top, left)}, 5.0);
    const double before = volume(document);
    const auto faces = document.solid()->stats().faces;
    move(document, {top}, delta(0.0, 0.0, 3.0));
    expectVolume(document, before + 3.0 * width * depth);
    CHECK_THAT(faceArea(document, top), WithinRel(30.0 * 15.0, 1e-7));
    CHECK(document.solid()->stats().faces == faces);
    checkSound(document);
  }
}

namespace {

double radiusOf(const Document& document, const std::string& name) {
  const auto face = document.solid()->faceByName(name);
  REQUIRE(face.has_value());
  return document.solid()->faceGeometry(face.value_or(0)).radius;
}

const std::vector<std::string> uprightEdges = {edgeOf(front, right), edgeOf(right, back), edgeOf(back, left), edgeOf(front, left)};

Document thinShell() {
  Document document = edgesBlended(uprightEdges, 5.0);
  document.add("shell", {{"faces", {top}}, {"thickness", 1.0}});
  return document;
}

}  // namespace

// The blends that run into the face are translated with it when every face around them holds the
// direction of the move: no blend is removed, so a wall too thin for its sharp corner still moves.
TEST_CASE("a planar face carries its blends along when the faces around them hold its normal", "[sync-cases]") {
  SECTION("a side of a block with its upright edges blended, out by 4") {
    Document document = edgesBlended(uprightEdges, 3.0);
    const double before = volume(document);
    const auto stats = document.solid()->stats();
    move(document, {right}, delta(4.0, 0.0, 0.0));
    expectVolume(document, before + 4.0 * 25.0 * 20.0);
    CHECK(document.solid()->stats().faces == stats.faces);
    CHECK(document.solid()->stats().edges == stats.edges);
    CHECK_THAT(radiusOf(document, "fillet:3:" + edgeOf(front, right)), WithinRel(3.0, 1e-9));
    CHECK_THAT(radiusOf(document, "fillet:3:" + edgeOf(right, back)), WithinRel(3.0, 1e-9));
    checkPoint(faceCentre(document, right), {44.0, 12.5, 10.0}, 1e-6);
    checkSound(document);
  }
  // The inner side and the blends beside it cover 23 by 19 seen along the move.
  const double shadow = 23.0 * 19.0;
  const std::string inner = "shell:4:offset:" + std::string(right);
  SECTION("the inner side of a thin shell with blended corners, thickened and thinned") {
    Document document = thinShell();
    const std::vector<std::string> innerBlends = facesStarting(document, "shell:4:offset:fillet:3:");
    REQUIRE(innerBlends.size() == 4);
    const double before = volume(document);
    const auto stats = document.solid()->stats();
    move(document, {inner}, delta(-2.0, 0.0, 0.0));
    expectVolume(document, before + 2.0 * shadow);
    CHECK(document.solid()->stats().faces == stats.faces);
    CHECK(document.solid()->stats().edges == stats.edges);
    for (const std::string& blend : innerBlends) {
      CHECK_THAT(radiusOf(document, blend), WithinRel(4.0, 1e-9));
    }
    checkPoint(faceCentre(document, inner), {37.0, 12.5, 10.5}, 1e-6);
    document.update(5, {{"faces", {inner}}, {"motion", delta(0.5, 0.0, 0.0)}});
    expectVolume(document, before - 0.5 * shadow);
    for (const std::string& blend : innerBlends) {
      CHECK_THAT(radiusOf(document, blend), WithinRel(4.0, 1e-9));
    }
    checkSound(document);
  }
  SECTION("the inner side of a thin shell offset as a region") {
    Document document = thinShell();
    const double before = volume(document);
    document.add("offsetRegion", {{"faces", {inner}}, {"distance", 1.5}});
    expectVolume(document, before + 1.5 * shadow);
    checkSound(document);
  }
}

namespace {

// The cross section a blend of radius `r` takes off an edge whose faces' normals differ by `turn`.
double blendArea(double r, double turn) { return r * r * (std::tan(turn / 2.0) - turn / 2.0); }

std::string onlyFace(const Document& document, const std::string& prefix) {
  const std::vector<std::string> found = facesStarting(document, prefix);
  REQUIRE(found.size() == 1);
  return found.front();
}

Document slantBlended(const Json& chamfer, double radius) {
  Document document = block();
  document.add("chamfer", chamfer);
  const std::string slant = onlyFace(document, "chamfer:3:");
  document.add("edgeBlend", {{"edges", {edgeOf(slant.c_str(), top)}}, {"radius", radius}});
  return document;
}

}  // namespace

// A blend between the moved face and a neighbour that slants to the move rolls along that
// neighbour: it keeps its radius and stays tangent to both, the neighbour keeps its surface.
TEST_CASE("a planar face moves with a blend into a neighbour that slants to the move", "[sync-cases]") {
  const std::string topRight = edgeOf(top, right);
  SECTION("a chamfer at 45 degrees, the top up and down") {
    Document document = slantBlended({{"edges", {topRight}}, {"distance", 10.0}}, 3.0);
    const double before = volume(document);
    REQUIRE_THAT(before, WithinRel(blockVolume - 50.0 * depth - blendArea(3.0, pi / 4.0) * depth, 1e-7));
    const auto stats = document.solid()->stats();
    const std::string blend = onlyFace(document, "fillet:4:");
    // The top is 30 wide; along the chamfer the body widens by one per unit of height lost.
    move(document, {top}, delta(0.0, 0.0, 4.0));
    expectVolume(document, before + depth * (30.0 * 4.0 - 8.0));
    CHECK(document.solid()->stats().faces == stats.faces);
    CHECK(document.solid()->stats().edges == stats.edges);
    CHECK_THAT(radiusOf(document, blend), WithinRel(3.0, 1e-9));
    document.update(5, {{"faces", {top}}, {"motion", delta(0.0, 0.0, -5.0)}});
    expectVolume(document, before - depth * (30.0 * 5.0 + 12.5));
    CHECK(document.solid()->stats().faces == stats.faces);
    CHECK_THAT(radiusOf(document, blend), WithinRel(3.0, 1e-9));
    checkSound(document);
  }
  SECTION("a steep chamfer, 2 across the top and 6 down the side") {
    Document document = slantBlended({{"edges", {topRight}}, {"crossSection", "asymmetric"}, {"distance", 2.0}, {"distance2", 6.0}}, 1.5);
    const double before = volume(document);
    const std::string blend = onlyFace(document, "fillet:4:");
    // The top is 38 wide and narrows by a third per unit of height gained.
    move(document, {top}, delta(0.0, 0.0, 3.0));
    expectVolume(document, before + depth * (38.0 * 3.0 - 1.5));
    CHECK_THAT(radiusOf(document, blend), WithinRel(1.5, 1e-9));
    document.update(5, {{"faces", {top}}, {"motion", delta(0.0, 0.0, -3.0)}});
    expectVolume(document, before - depth * (38.0 * 3.0 + 1.5));
    CHECK_THAT(radiusOf(document, blend), WithinRel(1.5, 1e-9));
    checkSound(document);
  }
  SECTION("the rounded tip of a narrow fin, resized") {
    // The fin is the triangle (0, 0), (60, 0), (60, 10), 20 high: its tip is 9.5 degrees wide.
    Document document;
    Json sketch = emptySketch(datum("XY"));
    sketch["entities"] = {point(1, 0.0, 0.0), point(2, 60.0, 0.0), point(3, 60.0, 10.0), line(11, 1, 2), line(12, 2, 3), line(13, 3, 1)};
    document.add("sketch", sketch);
    document.add("extrude", {{"sketch", 1}, {"end", 20.0}});
    document.add("edgeBlend", {{"edges", {edgeOf("extrude:2:side:11", "extrude:2:side:13")}}, {"radius", 1.0}});
    const double turn = pi - std::atan(1.0 / 6.0);
    const double before = volume(document);
    REQUIRE_THAT(before, WithinRel((300.0 - blendArea(1.0, turn)) * 20.0, 1e-7));
    const auto stats = document.solid()->stats();
    const std::string blend = onlyFace(document, "fillet:3:");
    document.add("resizeBlend", {{"faces", {blend}}, {"radius", 1.5}});
    expectVolume(document, (300.0 - blendArea(1.5, turn)) * 20.0);
    CHECK(document.solid()->stats().faces == stats.faces);
    CHECK(document.solid()->stats().edges == stats.edges);
    CHECK_THAT(radiusOf(document, blend), WithinRel(1.5, 1e-9));
    checkSound(document);
  }
}

namespace {

Json arc(std::uint32_t id, std::uint32_t centre, std::uint32_t from, std::uint32_t to) {
  return {{"id", id}, {"type", "arc"}, {"center", centre}, {"p1", from}, {"p2", to}};
}

// The block with a slot through it, 10 wide between y = 7.5 and 17.5, its ends half circles about
// (10, 12.5) and (30, 12.5): walls `extrude:4:side:11` and `:13`, ends `:12` and `:14`.
Document slotted() {
  Document document = block();
  Json sketch = emptySketch(datum("XY"));
  sketch["entities"] = {point(1, 10.0, 7.5),  point(2, 30.0, 7.5), point(3, 30.0, 17.5), point(4, 10.0, 17.5), point(5, 30.0, 12.5),
                        point(6, 10.0, 12.5), line(11, 1, 2),      arc(12, 5, 2, 3),     line(13, 3, 4),       arc(14, 6, 4, 1)};
  document.add("sketch", sketch);
  document.add("extrude", {{"sketch", 3}, {"end", 25.0}, {"boolean", "subtract"}});
  return document;
}

// The cross section of the slot `slotted` cuts, `gap` wide.
double slotArea(double gap) { return 20.0 * gap + pi * gap * gap / 4.0; }

// A plate 10 thick between y = 0 and 10, 25 high, whose edge at x = 30 is a half cylinder about
// (30, 5): faces `extrude:2:side:11` and `:13`, the round `:12`.
Document roundedPlate() {
  Document document;
  Json sketch = emptySketch(datum("XY"));
  sketch["entities"] = {point(1, 0.0, 0.0), point(2, 30.0, 0.0), point(3, 30.0, 10.0), point(4, 0.0, 10.0), point(5, 30.0, 5.0),
                        line(11, 1, 2),     arc(12, 5, 2, 3),     line(13, 3, 4),       line(14, 4, 1)};
  document.add("sketch", sketch);
  document.add("extrude", {{"sketch", 1}, {"end", 25.0}});
  return document;
}

// The cross section of `roundedPlate` made `thickness` thick.
double plateArea(double thickness) { return 30.0 * thickness + pi * thickness * thickness / 8.0; }

void checkRound(const Document& document, const std::string& name, double radius, double x, double y, bool inward) {
  const auto face = document.solid()->faceByName(name);
  REQUIRE(face.has_value());
  const kernel::FaceGeometry geometry = document.solid()->faceGeometry(face.value_or(0));
  CHECK(geometry.kind == kernel::FaceGeometry::Kind::Cylinder);
  CHECK_THAT(geometry.radius, WithinRel(radius, 1e-9));
  CHECK_THAT(geometry.point[0], WithinAbs(x, 1e-7));
  CHECK_THAT(geometry.point[1], WithinAbs(y, 1e-7));
  CHECK(geometry.inward == inward);
}

// The faces met tangentially from a face, itself included.
std::size_t tangentChain(const Document& document, const std::string& name) {
  const auto face = document.solid()->faceByName(name);
  REQUIRE(face.has_value());
  return document.solid()->tangentFaces(face.value_or(0)).size();
}

}  // namespace

// A full round spans the gap between two parallel faces: moving one of them rebuilds it as a half
// cylinder of half the new gap, its axis moved by half the distance, the other face staying put.
TEST_CASE("a face joined to a parallel face by a full round is moved", "[sync-cases]") {
  SECTION("a wall of a slot with both ends rounded, out and in") {
    Document document = slotted();
    const std::string wall = "extrude:4:side:11";
    REQUIRE_THAT(volume(document), WithinRel(blockVolume - 20.0 * slotArea(10.0), 1e-7));
    const auto stats = document.solid()->stats();
    REQUIRE(tangentChain(document, wall) == 4);
    // Out of the material by 2: the slot 12 wide, its ends of radius 6 about y = 11.5.
    move(document, {wall}, delta(0.0, -2.0, 0.0));
    expectVolume(document, blockVolume - 20.0 * slotArea(12.0));
    CHECK(document.solid()->stats().faces == stats.faces);
    CHECK(document.solid()->stats().edges == stats.edges);
    checkRound(document, "extrude:4:side:12", 6.0, 30.0, 11.5, true);
    checkRound(document, "extrude:4:side:14", 6.0, 10.0, 11.5, true);
    CHECK(tangentChain(document, wall) == 4);
    checkPoint(faceCentre(document, "extrude:4:side:13"), {20.0, 17.5, 10.0}, 1e-6);
    // Into the slot by 3: 7 wide, radius 3.5 about y = 14.
    document.update(5, {{"faces", {wall}}, {"motion", delta(0.0, 3.0, 0.0)}});
    expectVolume(document, blockVolume - 20.0 * slotArea(7.0));
    CHECK(document.solid()->stats().faces == stats.faces);
    CHECK(document.solid()->stats().edges == stats.edges);
    checkRound(document, "extrude:4:side:12", 3.5, 30.0, 14.0, true);
    checkRound(document, "extrude:4:side:14", 3.5, 10.0, 14.0, true);
    CHECK(tangentChain(document, wall) == 4);
    checkSound(document);
    expectRefusal([&] { document.update(5, {{"faces", {wall}}, {"motion", delta(0.0, 10.0, 0.0)}}); }, "would close");
    expectRefusal([&] { document.update(5, {{"faces", {wall}}, {"motion", delta(0.0, 12.0, 0.0)}}); }, "would close");
  }
  SECTION("a face of a plate with a fully rounded edge, out and in") {
    Document document = roundedPlate();
    const std::string side = "extrude:2:side:13";
    REQUIRE_THAT(volume(document), WithinRel(25.0 * plateArea(10.0), 1e-7));
    const auto stats = document.solid()->stats();
    REQUIRE(tangentChain(document, side) == 3);
    // Out by 4: 14 thick, the round of radius 7 about y = 7, still from x = 30.
    move(document, {side}, delta(0.0, 4.0, 0.0));
    expectVolume(document, 25.0 * plateArea(14.0));
    CHECK(document.solid()->stats().faces == stats.faces);
    CHECK(document.solid()->stats().edges == stats.edges);
    checkRound(document, "extrude:2:side:12", 7.0, 30.0, 7.0, false);
    CHECK(tangentChain(document, side) == 3);
    checkPoint(faceCentre(document, "extrude:2:side:11"), {15.0, 0.0, 12.5}, 1e-6);
    // In by 4: 6 thick, radius 3 about y = 3.
    document.update(3, {{"faces", {side}}, {"motion", delta(0.0, -4.0, 0.0)}});
    expectVolume(document, 25.0 * plateArea(6.0));
    CHECK(document.solid()->stats().faces == stats.faces);
    CHECK(document.solid()->stats().edges == stats.edges);
    checkRound(document, "extrude:2:side:12", 3.0, 30.0, 3.0, false);
    CHECK(tangentChain(document, side) == 3);
    checkSound(document);
    expectRefusal([&] { document.update(3, {{"faces", {side}}, {"motion", delta(0.0, -10.0, 0.0)}}); }, "would close");
  }
}


// The blend rolls along the slanted face without being removed: on a thin shell the sharp corner the
// removal leaves would pierce the wall behind, and blends down the slanted face's ends grow with it.
TEST_CASE("a planar face rolls its blend along a slanted neighbour where the blend cannot be removed", "[sync-cases]") {
  // The slanted face runs 1.5 across the top and 8 down the side: the top narrows by 1.5 / 8 per unit of height.
  const Json steep = {{"edges", {edgeOf(top, right)}}, {"crossSection", "asymmetric"}, {"distance", 1.5}, {"distance2", 8.0}};
  const double slope = 1.5 / 8.0;
  const double slantLength = std::hypot(8.0, 1.5);
  SECTION("the inside of a thin shell under a blend whose sharp corner would pierce the outside") {
    Document document = slantBlended(steep, 5.0);
    document.add("shell", {{"faces", {bottom}}, {"thickness", 1.0}});
    const std::string inner = "shell:5:offset:" + std::string(top);
    const std::string innerBlend = onlyFace(document, "shell:5:offset:fillet:4:");
    const std::string outerBlend = onlyFace(document, "fillet:4:");
    REQUIRE_THAT(radiusOf(document, innerBlend), WithinRel(4.0, 1e-9));
    const double before = volume(document);
    const auto stats = document.solid()->stats();
    // The inside's sharp top runs from the inner left wall to the slanted face offset by 1, 23 deep.
    const double innerTop = 38.5 - (slantLength - 1.5) / 8.0 - 1.0;
    const auto gained = [&](double down) { return 23.0 * (down * innerTop + slope / 2.0 * down * down); };
    move(document, {inner}, delta(0.0, 0.0, -1.0));
    expectVolume(document, before + gained(1.0));
    CHECK(document.solid()->stats().faces == stats.faces);
    CHECK(document.solid()->stats().edges == stats.edges);
    CHECK_THAT(radiusOf(document, innerBlend), WithinRel(4.0, 1e-9));
    CHECK_THAT(radiusOf(document, outerBlend), WithinRel(5.0, 1e-9));
    CHECK_THAT(faceCentre(document, inner)[2], WithinAbs(18.0, 1e-6));
    document.update(6, {{"faces", {inner}}, {"motion", delta(0.0, 0.0, 0.5)}});
    expectVolume(document, before + gained(-0.5));
    CHECK(document.solid()->stats().faces == stats.faces);
    CHECK_THAT(radiusOf(document, innerBlend), WithinRel(4.0, 1e-9));
    checkSound(document);
  }
  SECTION("the top of a block whose slanted face has its ends blended too") {
    Document document = block();
    document.add("chamfer", steep);
    const std::string slant = onlyFace(document, "chamfer:3:");
    document.add("edgeBlend", {{"edges", {edgeOf(slant.c_str(), top), edgeOf(slant.c_str(), front), edgeOf(slant.c_str(), back)}}, {"radius", 1.0}});
    const std::vector<std::string> blends = facesStarting(document, "fillet:4:");
    REQUIRE(blends.size() >= 3);
    const double before = volume(document);
    const auto stats = document.solid()->stats();
    // The sharp section changes as the top's; the blends down the ends grow with the slanted face.
    const auto change = [&](double up) { return depth * (38.5 * up - slope / 2.0 * up * up) - 2.0 * blendArea(1.0) * up * slantLength / 8.0; };
    move(document, {top}, delta(0.0, 0.0, 2.0));
    expectVolume(document, before + change(2.0));
    CHECK(document.solid()->stats().faces == stats.faces);
    CHECK(document.solid()->stats().edges == stats.edges);
    for (const std::string& blend : blends) {
      CHECK_THAT(radiusOf(document, blend), WithinRel(1.0, 1e-9));
    }
    document.update(5, {{"faces", {top}}, {"motion", delta(0.0, 0.0, -2.0)}});
    expectVolume(document, before + change(-2.0));
    CHECK(document.solid()->stats().faces == stats.faces);
    checkSound(document);
  }
}

TEST_CASE("a round face moved alone takes the rest of its feature with it", "[sync-cases]") {
  // A boss 8 across and 5 high at (10, 10) of the top: feature 3.
  const auto bossed = [] {
    Document document = block();
    document.add("boss", {{"face", faceRef(top)}, {"point", at(10.0, 10.0, 20.0)}, {"diameter", 8.0}, {"height", 5.0}});
    return document;
  };
  const double bossVolume = blockVolume + 16.0 * pi * 5.0;
  const auto added = [](const Document& document, std::uint32_t id) {
    const Json info = infoOf(document, id);
    return info.contains("addedFaces") ? info["addedFaces"].get<std::vector<std::string>>() : std::vector<std::string>{};
  };
  // A rigid move that keeps the feature on the same face keeps its edges and its area.
  const auto unchanged = [](const Document& document, const kernel::ShapeStats& before) {
    const auto after = document.solid()->stats();
    CHECK(after.faces == before.faces);
    CHECK(after.edges == before.edges);
    CHECK_THAT(after.area, WithinRel(before.area, 1e-9));
  };
  SECTION("a boss moved aside by its wall") {
    Document document = bossed();
    const auto before = document.solid()->stats();
    move(document, {"boss:3:wall"}, delta(5.0, 0.0, 0.0));
    expectVolume(document, bossVolume);
    checkPoint(faceCentre(document, "boss:3:end"), {15.0, 10.0, 25.0}, 1e-7);
    CHECK(document.solid()->stats().faces == 8);
    unchanged(document, before);
    CHECK(added(document, 4) == std::vector<std::string>{"boss:3:end"});
    checkSound(document);
  }
  SECTION("a boss moved along its axis by its wall: it stands taller") {
    Document document = bossed();
    const auto before = document.solid()->stats();
    move(document, {"boss:3:wall"}, delta(0.0, 0.0, 3.0));
    expectVolume(document, blockVolume + 16.0 * pi * 8.0);
    checkPoint(faceCentre(document, "boss:3:end"), {10.0, 10.0, 28.0}, 1e-7);
    CHECK(document.solid()->stats().faces == 8);
    CHECK(document.solid()->stats().edges == before.edges);
    CHECK_THAT(document.solid()->stats().area, WithinRel(before.area + 2.0 * pi * 4.0 * 3.0, 1e-9));
  }
  SECTION("a blind hole moved aside by its wall: its tip goes with it") {
    Document document = drilled(false);
    const auto before = document.solid()->stats();
    move(document, {"hole:4:1:wall"}, delta(10.0, 5.0, 0.0));
    expectVolume(document, blindVolume);
    unchanged(document, before);
    CHECK(added(document, 5).size() == 1);
    checkSound(document);
  }
  SECTION("a dome on a boss moved aside by its sphere") {
    Document document = bossed();
    document.add("sphere", {{"center", at(10.0, 10.0, 25.0)}, {"diameter", 8.0}, {"boolean", "unite"}});
    const double domed = bossVolume + 2.0 / 3.0 * pi * 64.0;
    REQUIRE_THAT(volume(document), WithinRel(domed, 1e-7));
    const auto ball = facesStarting(document, "sphere:4");
    REQUIRE(ball.size() == 1);
    const auto before = document.solid()->stats();
    move(document, ball, delta(5.0, 0.0, 0.0));
    expectVolume(document, domed);
    unchanged(document, before);
    checkPoint(faceCentre(document, "boss:3:wall"), {15.0, 10.0, 22.5}, 1e-6);
    CHECK(added(document, 5) == std::vector<std::string>{"boss:3:wall"});
    checkSound(document);
  }
  SECTION("a pocket down the axis of a boss moved by its wall: the boss stays") {
    Document document = bossed();
    document.add("pocket", {{"face", faceRef("boss:3:end")}, {"point", at(10.0, 10.0, 25.0)}, {"diameter", 4.0}, {"depth", 3.0}});
    const double pocketed = bossVolume - 4.0 * pi * 3.0;
    REQUIRE_THAT(volume(document), WithinRel(pocketed, 1e-9));
    const auto before = document.solid()->stats();
    move(document, {"pocket:4:wall"}, delta(1.0, 0.0, 0.0));
    expectVolume(document, pocketed);
    unchanged(document, before);
    checkPoint(faceCentre(document, "pocket:4:end"), {11.0, 10.0, 22.0}, 1e-7);
    checkPoint(faceCentre(document, "boss:3:wall"), {10.0, 10.0, 22.5}, 1e-6);
    CHECK(added(document, 5) == std::vector<std::string>{"pocket:4:end"});
  }
  SECTION("a boss stacked on a boss moved by its wall: the boss under it stays") {
    Document document = block();
    document.add("boss", {{"face", faceRef(top)}, {"point", at(10.0, 10.0, 20.0)}, {"diameter", 16.0}, {"height", 5.0}});
    document.add("boss", {{"face", faceRef("boss:3:end")}, {"point", at(10.0, 10.0, 25.0)}, {"diameter", 8.0}, {"height", 5.0}});
    const double stacked = blockVolume + 64.0 * pi * 5.0 + 16.0 * pi * 5.0;
    REQUIRE_THAT(volume(document), WithinRel(stacked, 1e-9));
    const auto before = document.solid()->stats();
    move(document, {"boss:4:wall"}, delta(2.0, 0.0, 0.0));
    expectVolume(document, stacked);
    unchanged(document, before);
    checkPoint(faceCentre(document, "boss:4:end"), {12.0, 10.0, 30.0}, 1e-7);
    checkPoint(faceCentre(document, "boss:3:wall"), {10.0, 10.0, 22.5}, 1e-6);
    CHECK(added(document, 5) == std::vector<std::string>{"boss:4:end"});
  }
  SECTION("the wall of a body that is all one cylinder is no feature of it") {
    Document document;
    document.add("cylinder", {{"diameter", 20.0}, {"height", 10.0}});
    expectRefusal([&] { move(document, {"cylinder:1:wall"}, delta(3.0, 0.0, 0.0)); }, "select every face");
    CHECK_THAT(volume(document), WithinRel(pi * 100.0 * 10.0, 1e-9));
  }
  SECTION("the top of a rounded boss moved on a slant goes along its normal only") {
    Document document = bossed();
    document.add("edgeBlend", {{"edges", {edgeOf("boss:3:end", "boss:3:wall")}}, {"radius", 1.5}});
    const double before = volume(document);
    move(document, {"boss:3:end"}, delta(3.0, 0.0, 2.0));
    expectVolume(document, before + 16.0 * pi * 2.0);
    checkPoint(faceCentre(document, "boss:3:end"), {10.0, 10.0, 27.0}, 1e-7);
  }
  SECTION("a boss read back from STEP moved aside by its wall") {
    Document document;
    document.add("importedBody", {{"content", bossed().solid()->toStep()}});
    REQUIRE_THAT(volume(document), WithinRel(bossVolume, 1e-9));
    const kernel::Solid& solid = *document.solid();
    std::string wall;
    for (const std::string& name : solid.faceNames()) {
      if (solid.faceGeometry(solid.faceByName(name).value_or(0)).kind == kernel::FaceGeometry::Kind::Cylinder) {
        wall = name;
      }
    }
    REQUIRE(!wall.empty());
    move(document, {wall}, delta(0.0, 5.0, 0.0));
    CHECK(errorOf(document, 2).empty());
    expectVolume(document, bossVolume);
    CHECK(document.solid()->stats().faces == 8);
    CHECK(added(document, 2).size() == 1);
  }
}

// Blends that run into the faces moved are set aside and rebuilt at their radius on the new edges,
// under their names; full rounds follow the new gap when both faces they join move.
TEST_CASE("blends next to the faces moved are rebuilt at their radius", "[sync-cases]") {
  SECTION("both faces of a plate with a fully rounded edge, thickened as a region") {
    Document document = roundedPlate();
    const auto stats = document.solid()->stats();
    document.add("offsetRegion", {{"faces", {"extrude:2:side:11", "extrude:2:side:13"}}, {"distance", 2.0}});
    // 14 thick between y = -2 and 12, the round of radius 7 about (30, 5).
    expectVolume(document, 25.0 * plateArea(14.0));
    CHECK(document.solid()->stats().faces == stats.faces);
    CHECK(document.solid()->stats().edges == stats.edges);
    checkRound(document, "extrude:2:side:12", 7.0, 30.0, 5.0, false);
    CHECK(tangentChain(document, "extrude:2:side:13") == 3);
    checkSound(document);
  }
  SECTION("both walls of a slot with rounded ends, widened as a region") {
    Document document = slotted();
    const auto stats = document.solid()->stats();
    document.add("offsetRegion", {{"faces", {"extrude:4:side:11", "extrude:4:side:13"}}, {"distance", -1.0}});
    expectVolume(document, blockVolume - 20.0 * slotArea(12.0));
    CHECK(document.solid()->stats().faces == stats.faces);
    CHECK(document.solid()->stats().edges == stats.edges);
    checkRound(document, "extrude:4:side:12", 6.0, 30.0, 12.5, true);
    checkRound(document, "extrude:4:side:14", 6.0, 10.0, 12.5, true);
    checkSound(document);
  }
  const std::vector<std::string> bossSides = {"extrude:4:side:11", "extrude:4:side:12", "extrude:4:side:13", "extrude:4:side:14"};
  const auto footBlended = [&] {
    Document document = stepped();
    std::vector<std::string> foot;
    foot.reserve(bossSides.size());
    for (const std::string& side : bossSides) {
      foot.push_back(edgeOf(top, side.c_str()));
    }
    document.add("edgeBlend", {{"edges", foot}, {"radius", 1.0}});
    return document;
  };
  SECTION("a boss with a blended foot, widened and raised as a region") {
    Document document = footBlended();
    const double before = volume(document);
    const auto stats = document.solid()->stats();
    std::vector<std::string> faces = bossSides;
    faces.emplace_back("extrude:4:end");
    document.add("offsetRegion", {{"faces", faces}, {"distance", 1.0}});
    // 12 by 12 and 5 high, the foot 8 longer all round.
    expectVolume(document, before + 12.0 * 12.0 * 5.0 - 400.0 + 8.0 * blendArea(1.0));
    CHECK(document.solid()->stats().faces == stats.faces);
    CHECK(document.solid()->stats().edges == stats.edges);
    for (const std::string& side : bossSides) {
      CHECK_THAT(radiusOf(document, "fillet:5:" + edgeOf(top, side.c_str())), WithinRel(1.0, 1e-9));
    }
    checkSound(document);
  }
  SECTION("a side of that boss moved out: the foot blend along it carried, those across it longer") {
    Document document = footBlended();
    const double before = volume(document);
    const auto stats = document.solid()->stats();
    move(document, {"extrude:4:side:12"}, delta(2.0, 0.0, 0.0));
    expectVolume(document, before + 2.0 * 10.0 * 4.0 + 2.0 * 2.0 * blendArea(1.0));
    CHECK(document.solid()->stats().faces == stats.faces);
    CHECK(document.solid()->stats().edges == stats.edges);
    for (const std::string& side : bossSides) {
      CHECK_THAT(radiusOf(document, "fillet:5:" + edgeOf(top, side.c_str())), WithinRel(1.0, 1e-9));
    }
    checkSound(document);
  }
  SECTION("a side of a block whose top edges are blended all round, moved out across the chain") {
    Document document = edgesBlended({edgeOf(top, front), edgeOf(top, right), edgeOf(top, back), edgeOf(top, left)}, 2.0);
    const double before = volume(document);
    const auto stats = document.solid()->stats();
    move(document, {right}, delta(2.0, 0.0, 0.0));
    expectVolume(document, before + 2.0 * (25.0 * 20.0 - 2.0 * blendArea(2.0)));
    CHECK(document.solid()->stats().faces == stats.faces);
    CHECK(document.solid()->stats().edges == stats.edges);
    for (const char* side : {front, right, back, left}) {
      CHECK_THAT(radiusOf(document, "fillet:3:" + edgeOf(top, side)), WithinRel(2.0, 1e-9));
    }
    checkSound(document);
  }
  // The top chain runs over the vertical blend as a torus laid on it: that blend is set aside too,
  // and the one laid on it is removed first.
  const auto cornerRounded = [&] {
    Document document = edgesBlended({edgeOf(front, right)}, 5.0);
    const std::string corner = "fillet:3:" + edgeOf(front, right);
    document.add("edgeBlend", {{"edges", {edgeOf(top, front), edgeOf(top, right), edgeOf(top, back), edgeOf(top, left), edgeOf(top, corner.c_str())}}, {"radius", 2.0}});
    return document;
  };
  const auto checkRadii = [&](const Document& document) {
    CHECK_THAT(radiusOf(document, "fillet:3:" + edgeOf(front, right)), WithinRel(5.0, 1e-9));
    for (const char* side : {front, right, back, left}) {
      CHECK_THAT(radiusOf(document, "fillet:4:" + edgeOf(top, side)), WithinRel(2.0, 1e-9));
    }
  };
  SECTION("the top of a block blended over a rounded corner, raised") {
    Document document = cornerRounded();
    const double before = volume(document);
    const auto stats = document.solid()->stats();
    move(document, {top}, delta(0.0, 0.0, 3.0));
    expectVolume(document, before + 3.0 * (width * depth - blendArea(5.0)));
    CHECK(document.solid()->stats().faces == stats.faces);
    CHECK(document.solid()->stats().edges == stats.edges);
    checkRadii(document);
    checkSound(document);
  }
  SECTION("a side of that block moved out across the rounded corner") {
    Document document = cornerRounded();
    const double before = volume(document);
    const auto stats = document.solid()->stats();
    move(document, {right}, delta(2.0, 0.0, 0.0));
    expectVolume(document, before + 2.0 * (depth * height - 2.0 * blendArea(2.0)));
    CHECK(document.solid()->stats().faces == stats.faces);
    CHECK(document.solid()->stats().edges == stats.edges);
    checkRadii(document);
    checkSound(document);
  }
  SECTION("the side across from the rounded corner moved out") {
    Document document = cornerRounded();
    const double before = volume(document);
    const auto stats = document.solid()->stats();
    move(document, {left}, delta(-2.0, 0.0, 0.0));
    expectVolume(document, before + 2.0 * (depth * height - 2.0 * blendArea(2.0)));
    CHECK(document.solid()->stats().faces == stats.faces);
    CHECK(document.solid()->stats().edges == stats.edges);
    checkRadii(document);
    checkSound(document);
  }
  SECTION("the side across from the rounded corner moved in") {
    Document document = cornerRounded();
    const double before = volume(document);
    const auto stats = document.solid()->stats();
    move(document, {left}, delta(1.0, 0.0, 0.0));
    expectVolume(document, before - 1.0 * (depth * height - 2.0 * blendArea(2.0)));
    CHECK(document.solid()->stats().faces == stats.faces);
    CHECK(document.solid()->stats().edges == stats.edges);
    checkRadii(document);
    checkSound(document);
  }
}

namespace {

// A beam 40 x 25: flanges 5 thick at z 0 to 5 and 25 to 30, a web 6 thick between, its four root
// edges blended by `root` when it is not zero.
Document beam(double root) {
  Document document;
  document.add("sketch", rectangle(datum("XY"), 0.0, 0.0, 40.0, 25.0));
  document.add("extrude", {{"sketch", 1}, {"end", 5.0}});
  document.add("sketch", rectangle(datum("XY"), 17.0, 0.0, 23.0, 25.0));
  document.add("extrude", {{"sketch", 3}, {"start", 5.0}, {"end", 25.0}, {"boolean", "unite"}});
  document.add("sketch", rectangle(datum("XY"), 0.0, 0.0, 40.0, 25.0));
  document.add("extrude", {{"sketch", 5}, {"start", 25.0}, {"end", 30.0}, {"boolean", "unite"}});
  if (root > 0.0) {
    std::vector<std::string> roots;
    const auto names = document.solid()->edgeNames();
    for (std::uint32_t id = 1; id <= names.size(); ++id) {
      const kernel::EdgeGeometry edge = document.solid()->edgeGeometry(id);
      const bool web = std::abs(edge.start[0] - 17.0) < 1e-6 || std::abs(edge.start[0] - 23.0) < 1e-6;
      const bool root = std::abs(edge.start[2] - 5.0) < 1e-6 || std::abs(edge.start[2] - 25.0) < 1e-6;
      if (edge.kind == kernel::EdgeGeometry::Kind::Line && std::abs(edge.length - 25.0) < 1e-6 && web && root) {
        roots.push_back(names[id - 1]);
      }
    }
    REQUIRE(roots.size() == 4);
    document.add("edgeBlend", {{"edges", roots}, {"radius", root}});
  }
  return document;
}

}  // namespace

TEST_CASE("a face replaced by a plane past whole features leaves what lies below the plane", "[sync-cases]") {
  const double flange = 40.0 * 25.0 * 5.0;
  for (const double root : {0.0, 2.0}) {
    DYNAMIC_SECTION("the top of a beam laid on the top of its lower flange, roots blended by " << root) {
      Document document = beam(root);
      CHECK_THAT(volume(document), WithinRel(2.0 * flange + 6.0 * 25.0 * 20.0 + 4.0 * blendArea(root) * 25.0, 1e-9));
      document.add("replaceFace", {{"faces", {"extrude:6:end"}}, {"replacement", faceRef("extrude:2:end")}});
      INFO(errorOf(document, root > 0.0 ? 8 : 7));
      expectVolume(document, flange);
      const kernel::ShapeStats stats = document.solid()->stats();
      CHECK(stats.faces == 6);
      CHECK(stats.edges == 12);
      // The top it lands on merges with it, named as a piece of the face replaced.
      const auto faces = document.solid()->faceNames();
      const auto laid = std::find_if(faces.begin(), faces.end(), [](const std::string& name) { return name.starts_with("extrude:6:end"); });
      REQUIRE(laid != faces.end());
      checkPoint(faceCentre(document, *laid), {20.0, 12.5, 5.0}, 1e-6);
      checkSound(document);
    }
  }
  SECTION("the same beam imported, its top replaced by the plane at 5") {
    const Document document = beam(2.0);
    const auto file = std::filesystem::temp_directory_path() / ("sync-beam-" + std::to_string(::getpid()) + ".step");
    document.solid()->writeStep(file);
    const kernel::Solid read = kernel::Solid::readStep(file);
    std::filesystem::remove(file);
    std::uint32_t top = 0;
    for (std::uint32_t id = 1; id <= read.faceNames().size(); ++id) {
      const kernel::FaceGeometry geometry = read.faceGeometry(id, false);
      if (geometry.kind == kernel::FaceGeometry::Kind::Plane && geometry.direction[2] > 1.0 - 1e-9 && std::abs(geometry.point[2] - 30.0) < 1e-6) {
        top = id;
      }
    }
    REQUIRE(top != 0);
    kernel::Frame plane;
    plane.origin = {0.0, 0.0, 5.0};
    const kernel::ShapeStats stats = read.faceReplaced(top, plane).stats();
    CHECK_THAT(stats.volume, WithinRel(flange, 1e-7));
    CHECK(stats.valid);
    CHECK(stats.faces == 6);
    CHECK(stats.edges == 12);
  }
  SECTION("the top offset by -25 past the web is held to the same column") {
    Document document = beam(0.0);
    document.add("offsetFace", {{"faces", {"extrude:6:end"}}, {"distance", -25.0}});
    expectVolume(document, flange);
    CHECK(document.solid()->stats().faces == 6);
  }
}
