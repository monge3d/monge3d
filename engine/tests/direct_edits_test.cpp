// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "wireframe_support.hpp"

#include <numbers>
#include <set>

// Direct edits where a face or an edge disappears on the way, a round hole
// recognised and drilled again, and a distance between two planes driven.
// Each result is measured: volume, faces, edges, validity.

using namespace support;

namespace {

const char* const top = "extrude:2:end";
const char* const bottom = "extrude:2:start";
const char* const right = "extrude:2:side:12";
const char* const floorOfNotch = "extrude:4:end";
const char* const wallOfNotch = "extrude:4:side:14";

Json delta(double x, double y, double z) { return {{"type", "deltaXyz"}, {"translation", {x, y, z}}}; }

std::string edgeOf(const char* one, const char* other) { return std::string("edge(") + one + "|" + other + ")"; }

void move(Document& document, const std::vector<std::string>& faces, const Json& motion) {
  const std::string text = refusal([&] { document.add("moveFace", {{"faces", faces}, {"motion", motion}}); });
  INFO("refused: " << text);
  REQUIRE(text.empty());
}

void expectSolid(const Document& document, double volumeWanted, int faces, int edges) {
  CHECK_THAT(volume(document), WithinRel(volumeWanted, 1e-7));
  const auto stats = document.solid()->stats();
  CHECK(stats.valid);
  CHECK(stats.faces == faces);
  if (edges > 0) {
    CHECK(stats.edges == edges);
  }
  checkSound(document);
}

bool anyFaceStarting(const Document& document, const std::string& prefix) {
  const auto names = document.solid()->faceNames();
  return std::any_of(names.begin(), names.end(), [&](const std::string& name) { return name.starts_with(prefix); });
}

// The right part of the block cut down to 10 high from x = 20: feature 4.
Document notched() {
  Document document = block();
  document.add("sketch", rectangle(faceRef(top), 20.0, -5.0, 45.0, 30.0));
  document.add("extrude", {{"sketch", 3}, {"end", -10.0}, {"boolean", "subtract"}});
  return document;
}

// A boss 10 by 10 and 4 high on the top, from (5, 5): feature 4.
Document bossed() {
  Document document = block();
  document.add("sketch", rectangle(faceRef(top), 5.0, 5.0, 15.0, 15.0));
  document.add("extrude", {{"sketch", 3}, {"end", 4.0}, {"boolean", "unite"}});
  return document;
}

double blendArea(double r) { return (1.0 - pi / 4.0) * r * r; }

const double tipHeight = 3.0 / std::tan(59.0 * pi / 180.0);

// A hole 6 across at (8, 8) of the top, 10 deep with a tip of 118 degrees, or through: feature 4.
Document drilled(const Json& more) {
  Document document = block();
  document.add("sketch", points(faceRef(top), {{8.0, 8.0}}));
  Json params{{"sketch", 3}, {"diameter", 6.0}, {"depthLimit", "value"}, {"depth", 10.0}};
  if (more.is_object()) {
    params.update(more);
  }
  document.add("hole", params);
  return document;
}

// The blends the last feature removed with the edge they rounded, each checked to be of feature `blend`.
std::size_t droppedOf(const Document& document, const std::string& blend) {
  const Json& info = document.features().back().info;
  if (!info.contains("droppedBlends")) {
    return 0;
  }
  for (const Json& name : info["droppedBlends"]) {
    CHECK(name.get<std::string>().starts_with(blend));
  }
  return info["droppedBlends"].size();
}

std::vector<std::string> facesStarting(const Document& document, const std::string& prefix) {
  std::vector<std::string> found;
  for (const std::string& name : document.solid()->faceNames()) {
    if (name.starts_with(prefix)) {
      found.push_back(name);
    }
  }
  return found;
}

// A slot 4 high across the block from front to back, from x = 0 to 20 and z = 8 to 12.
void slotted(Document& document, std::uint32_t sketch) {
  const Json front = {{"type", "frame"}, {"frame", {{"origin", {0.0, 0.0, 0.0}}, {"x", {1.0, 0.0, 0.0}}, {"y", {0.0, 0.0, 1.0}}, {"normal", {0.0, -1.0, 0.0}}}}};
  document.add("sketch", rectangle(front, 0.0, 8.0, 20.0, 12.0));
  document.add("extrude", {{"sketch", sketch}, {"start", -30.0}, {"end", 30.0}, {"boolean", "subtract"}});
}

// Throws rather than reads an empty optional: the analyser does not take a REQUIRE as a check.
std::uint32_t faceId(const Document& document, const std::string& face) {
  const auto id = document.solid()->faceByName(face);
  if (!id) {
    throw std::runtime_error("no face named " + face);
  }
  return *id;
}

kernel::HoleForm holeAt(const Document& document, const std::string& face) {
  const std::vector<std::uint32_t> ids{faceId(document, face)};
  return document.solid()->holeOf(ids);
}

}  // namespace

TEST_CASE("a face moved until a blend or a sloped neighbour loses its edge", "[direct-edits]") {
  SECTION("a notch with a round in its corner, its floor raised to the top: the round goes with the wall") {
    Document document = notched();
    document.add("edgeBlend", {{"edges", {edgeOf(floorOfNotch, wallOfNotch)}}, {"radius", 3.0}});
    REQUIRE_THAT(volume(document), WithinRel(15000.0 + blendArea(3.0) * 25.0, 1e-7));
    move(document, {floorOfNotch}, delta(0.0, 0.0, 10.0));
    expectSolid(document, blockVolume, 6, 12);
    CHECK(!hasFace(document, wallOfNotch));
    CHECK(!anyFaceStarting(document, "fillet:5"));
    // The user is told the round went with its edge.
    CHECK(droppedOf(document, "fillet:5") == 1);
  }
  SECTION("a boss with a round at its foot, its top lowered onto the block: the boss and its round go") {
    Document document = bossed();
    std::vector<std::string> foot;
    for (const char* side : {"extrude:4:side:11", "extrude:4:side:12", "extrude:4:side:13", "extrude:4:side:14"}) {
      foot.push_back(edgeOf(top, side));
    }
    document.add("edgeBlend", {{"edges", foot}, {"radius", 1.0}});
    REQUIRE(volume(document) > blockVolume + 400.0);
    move(document, {"extrude:4:end"}, delta(0.0, 0.0, -4.0));
    expectSolid(document, blockVolume, 6, 12);
    CHECK(droppedOf(document, "fillet:5") >= 4);
  }
  SECTION("a boss side with a round at its foot, brought flush with the side of the block: the round goes with its edge") {
    Document document = bossed();
    document.add("edgeBlend", {{"edges", {edgeOf(top, "extrude:4:side:12")}}, {"radius", 1.0}});
    move(document, {"extrude:4:side:12"}, delta(25.0, 0.0, 0.0));
    // The side of the block and the side of the boss are one face; no convex edge was rounded instead.
    expectSolid(document, blockVolume + 35.0 * 10.0 * 4.0, 10, 0);
    CHECK(!anyFaceStarting(document, "fillet:5"));
    CHECK(droppedOf(document, "fillet:5") == 1);
  }
  SECTION("a notch floor with a chamfer on its far edge, raised to the top: the wall goes, the chamfer grows") {
    Document document = notched();
    document.add("chamfer", {{"edges", {edgeOf(right, floorOfNotch)}}, {"distance", 3.0}});
    REQUIRE_THAT(volume(document), WithinRel(15000.0 - 4.5 * 25.0, 1e-7));
    move(document, {floorOfNotch}, delta(0.0, 0.0, 10.0));
    // In section: the block 40 by 20 less the corner the chamfer plane x + z = 47 cuts, 13 by 13.
    expectSolid(document, (800.0 - 13.0 * 13.0 / 2.0) * 25.0, 7, 15);
    CHECK(!hasFace(document, wallOfNotch));
    checkPoint(faceCentre(document, floorOfNotch), {13.5, 12.5, 20.0}, 1e-6);
  }
  SECTION("the same floor raised past the top: it stands above it, the chamfer carried up") {
    Document document = notched();
    document.add("chamfer", {{"edges", {edgeOf(right, floorOfNotch)}}, {"distance", 3.0}});
    move(document, {floorOfNotch}, delta(0.0, 0.0, 15.0));
    // In section: 595.5 before, and the trapezoid between z = 10 and 25, 17 wide at the foot and 2 at the head.
    expectSolid(document, (595.5 + (17.0 + 2.0) / 2.0 * 15.0) * 25.0, 9, 21);
    checkPoint(faceCentre(document, floorOfNotch), {21.0, 12.5, 25.0}, 1e-6);
    checkPoint(faceCentre(document, top), {10.0, 12.5, 20.0}, 1e-6);
  }
}

TEST_CASE("a blend that cannot be rebuilt is refused, never dropped", "[direct-edits]") {
  Document document = block();
  document.add("edgeBlend", {{"edges", {edgeOf(top, right)}}, {"radius", 2.0}});
  const double before = volume(document);
  REQUIRE_THAT(before, WithinRel(blockVolume - blendArea(2.0) * 25.0, 1e-7));
  // Wider than either face it joins: the rebuild fails, and the body does not come back sharp.
  const std::string text = refusal([&] { document.add("resizeBlend", {{"faces", {std::string("fillet:3:") + edgeOf(top, right)}}, {"radius", 50.0}}); });
  CHECK(contains(text, "blend"));
  expectSolid(document, before, 7, 15);
  CHECK(hasFace(document, std::string("fillet:3:") + edgeOf(top, right)));
  // A move with no vanishing edge reports no blend dropped.
  move(document, {bottom}, delta(0.0, 0.0, -5.0));
  expectSolid(document, before + 40.0 * 25.0 * 5.0, 7, 15);
  CHECK(droppedOf(document, "fillet:3") == 0);
}

TEST_CASE("a round hole is recognised from one of its faces and drilled again", "[direct-edits]") {
  SECTION("a blind hole with a tip, wider and deeper") {
    Document document = drilled({});
    const auto form = holeAt(document, "hole:4:1:wall");
    CHECK(form.kind == kernel::HoleForm::Kind::Simple);
    CHECK_THAT(form.diameter, WithinAbs(6.0, 1e-9));
    CHECK_THAT(form.depth, WithinAbs(10.0, 1e-7));
    CHECK(!form.through);
    CHECK_THAT(form.tipAngle, WithinAbs(118.0, 1e-7));
    checkPoint(form.entry, {8.0, 8.0, 20.0}, 1e-7);
    checkPoint(form.direction, {0.0, 0.0, -1.0}, 1e-9);
    CHECK(form.faces.size() == 2);
    document.add("resizeHole", {{"faces", {"hole:4:1:wall"}}, {"diameter", 8.0}, {"depth", 12.0}});
    const double tip = 4.0 / std::tan(59.0 * pi / 180.0);
    expectSolid(document, blockVolume - pi * 16.0 * 12.0 - pi * 16.0 * tip / 3.0, 8, 0);
    CHECK(hasFace(document, "hole:4:1:wall"));
    CHECK(hasFace(document, "hole:4:1:tip"));
  }
  SECTION("a hole through, narrowed, then made blind with a flat bottom") {
    Document document = drilled({{"depthLimit", "throughBody"}});
    const auto form = holeAt(document, "hole:4:1:wall");
    CHECK(form.through);
    CHECK_THAT(form.depth, WithinAbs(20.0, 1e-7));
    document.add("resizeHole", {{"faces", {"hole:4:1:wall"}}, {"diameter", 4.0}});
    expectSolid(document, blockVolume - pi * 4.0 * 20.0, 7, 0);
    document.update(5, {{"faces", {"hole:4:1:wall"}}, {"depth", 5.0}});
    expectSolid(document, blockVolume - pi * 9.0 * 5.0, 8, 0);
  }
  SECTION("a counterbored hole: its counterbore made wider and deeper") {
    Document document = drilled({{"form", "counterbored"}, {"cboreDiameter", 10.0}, {"cboreDepth", 3.0}});
    const auto form = holeAt(document, "hole:4:1:wall");
    CHECK(form.kind == kernel::HoleForm::Kind::Counterbored);
    CHECK_THAT(form.counterboreDiameter, WithinAbs(10.0, 1e-9));
    CHECK_THAT(form.counterboreDepth, WithinAbs(3.0, 1e-7));
    CHECK_THAT(form.depth, WithinAbs(10.0, 1e-7));
    CHECK(form.faces.size() == 4);
    document.add("resizeHole", {{"faces", {"hole:4:1:cbore"}}, {"cboreDiameter", 12.0}, {"cboreDepth", 4.0}});
    expectSolid(document, blockVolume - pi * 36.0 * 4.0 - pi * 9.0 * 6.0 - pi * 9.0 * tipHeight / 3.0, 10, 0);
    CHECK(hasFace(document, "hole:4:1:cboreFloor"));
  }
  SECTION("a countersunk hole recognised, then made simple") {
    Document document = drilled({{"form", "countersunk"}, {"csinkDiameter", 10.0}, {"csinkAngle", 90.0}});
    const auto form = holeAt(document, "hole:4:1:wall");
    CHECK(form.kind == kernel::HoleForm::Kind::Countersunk);
    CHECK_THAT(form.countersinkDiameter, WithinAbs(10.0, 1e-7));
    CHECK_THAT(form.countersinkAngle, WithinAbs(90.0, 1e-7));
    document.add("resizeHole", {{"faces", {"hole:4:1:wall"}}, {"form", "simple"}});
    expectSolid(document, blockVolume - pi * 9.0 * 10.0 - pi * 9.0 * tipHeight / 3.0, 8, 0);
  }
  SECTION("a flat-bottomed pocket cut out of a circle, made wider and deeper") {
    Document document = block();
    document.add("sketch", circle(faceRef(top), 8.0, 8.0, 3.0));
    document.add("extrude", {{"sketch", 3}, {"end", -10.0}, {"boolean", "subtract"}});
    REQUIRE_THAT(volume(document), WithinRel(blockVolume - pi * 9.0 * 10.0, 1e-7));
    const auto walls = facesStarting(document, "extrude:4:side");
    REQUIRE(!walls.empty());
    const auto form = holeAt(document, walls.front());
    CHECK(form.kind == kernel::HoleForm::Kind::Simple);
    CHECK(!form.through);
    CHECK_THAT(form.diameter, WithinAbs(6.0, 1e-9));
    CHECK_THAT(form.depth, WithinAbs(10.0, 1e-7));
    CHECK_THAT(form.tipAngle, WithinAbs(0.0, 1e-9));
    checkPoint(form.entry, {8.0, 8.0, 20.0}, 1e-7);
    checkPoint(form.direction, {0.0, 0.0, -1.0}, 1e-9);
    document.add("resizeHole", {{"faces", {walls.front()}}, {"diameter", 8.0}, {"depth", 12.0}});
    expectSolid(document, blockVolume - pi * 16.0 * 12.0, 8, 0);
    CHECK(hasFace(document, "extrude:4:end"));
  }
  SECTION("a hole through a slot: both pieces of its wall resized, as if drilled so") {
    Document document = drilled({{"depthLimit", "throughBody"}});
    slotted(document, 5);
    const auto pieces = facesStarting(document, "hole:4:1:wall");
    REQUIRE(pieces.size() == 2);
    const auto form = holeAt(document, pieces.front());
    CHECK(form.through);
    CHECK(form.faces.size() == 2);
    CHECK_THAT(form.diameter, WithinAbs(6.0, 1e-9));
    document.add("resizeHole", {{"faces", {pieces.front()}}, {"diameter", 8.0}});

    Document direct = drilled({{"depthLimit", "throughBody"}, {"diameter", 8.0}});
    slotted(direct, 5);
    const auto wanted = direct.solid()->stats();
    REQUIRE(wanted.valid);
    expectSolid(document, volume(direct), wanted.faces, wanted.edges);
    // Each piece of the new wall has a name of its own.
    const auto resized = facesStarting(document, "hole:4:1:wall");
    CHECK(resized.size() == 2);
    CHECK(std::set<std::string>(resized.begin(), resized.end()).size() == resized.size());
  }
  SECTION("a face that is not of a round hole is refused") {
    Document document = drilled({});
    CHECK(contains(refusal([&] { document.add("resizeHole", {{"faces", {top}}, {"diameter", 8.0}}); }), "select a cylindrical or conical face"));
    CHECK(contains(refusal([&] { document.add("resizeHole", {{"faces", {"hole:4:1:wall"}}, {"depth", 0.0}}); }), "strictly positive"));
  }
}

TEST_CASE("a linear dimension between two planes drives the faces chosen", "[direct-edits]") {
  SECTION("the height of a block from its bottom to its top") {
    Document document = block();
    document.add("linearDimension", {{"origin", faceRef(bottom)}, {"measurement", faceRef(top)}, {"faces", {top}}, {"distance", 15.0}});
    expectSolid(document, 40.0 * 25.0 * 15.0, 6, 12);
    checkPoint(faceCentre(document, top), {20.0, 12.5, 15.0}, 1e-6);
  }
  SECTION("the floor of a notch driven up to the top, the wall going on the way") {
    Document document = notched();
    document.add("linearDimension", {{"origin", faceRef(bottom)}, {"measurement", faceRef(floorOfNotch)}, {"faces", {floorOfNotch}}, {"distance", 20.0}});
    expectSolid(document, blockVolume, 6, 12);
  }
  SECTION("measured from the top down, the dimension stays on its side") {
    Document document = block();
    document.add("linearDimension", {{"origin", faceRef(top)}, {"measurement", faceRef(bottom)}, {"faces", {bottom}}, {"distance", 25.0}});
    expectSolid(document, 40.0 * 25.0 * 25.0, 6, 12);
    checkPoint(faceCentre(document, bottom), {20.0, 12.5, -5.0}, 1e-6);
  }
  SECTION("a measurement that does not move, or an origin that moves, is refused") {
    Document document = block();
    CHECK(contains(refusal([&] { document.add("linearDimension", {{"origin", faceRef(bottom)}, {"measurement", faceRef(top)}, {"faces", {right}}, {"distance", 15.0}}); }),
                   "must be one of the faces"));
    CHECK(contains(refusal([&] { document.add("linearDimension", {{"origin", faceRef(bottom)}, {"measurement", faceRef(top)}, {"faces", {top, bottom}}, {"distance", 15.0}}); }),
                   "must not be one of the faces"));
    expectSolid(document, blockVolume, 6, 12);
  }
  SECTION("planes that are not parallel are refused") {
    Document document = block();
    CHECK(contains(refusal([&] { document.add("linearDimension", {{"origin", faceRef(bottom)}, {"measurement", faceRef(right)}, {"faces", {right}}, {"distance", 5.0}}); }),
                   "not parallel"));
  }
}
