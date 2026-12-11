// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "wireframe_support.hpp"

#include <algorithm>
#include <numbers>
#include <string>
#include <vector>

// Faces moved far enough that a face next to them shrinks to nothing or is
// swallowed: each case has a solid the move can give, worked out by hand.

using namespace support;

namespace {

const char* const top = "extrude:2:end";
const char* const front = "extrude:2:side:11";
const char* const right = "extrude:2:side:12";
const char* const back = "extrude:2:side:13";
const char* const left = "extrude:2:side:14";


Json delta(double x, double y, double z) { return {{"type", "deltaXyz"}, {"translation", {x, y, z}}}; }

std::string edgeOf(const char* one, const char* other) { return std::string("edge(") + one + "|" + other + ")"; }

// The move added as a feature; a refusal is reported and fails the case.
bool moved(Document& document, const std::vector<std::string>& faces, const Json& motion) {
  const std::string text = refusal([&] { document.add("moveFace", {{"faces", faces}, {"motion", motion}}); });
  INFO("refused: " << text);
  CHECK(text.empty());
  return text.empty();
}

// The faces other than blends the last move said it swallowed.
std::vector<std::string> absorbedOf(const Document& document) {
  const Json& info = document.features().back().info;
  return info.contains("absorbedFaces") ? info["absorbedFaces"].get<std::vector<std::string>>() : std::vector<std::string>{};
}

bool among(const std::vector<std::string>& names, const std::string& name) { return std::find(names.begin(), names.end(), name) != names.end(); }

void expectSolid(const Document& document, double volume, double area, int faces, int edges) {
  const auto stats = document.solid()->stats();
  CHECK_THAT(support::volume(document), WithinRel(volume, 1e-7));
  CHECK_THAT(stats.area, WithinRel(area, 1e-7));
  CHECK(stats.faces == faces);
  CHECK(stats.edges == edges);
  CHECK(stats.valid);
}

// The right half of the block cut down to 10 high from x = 20: feature 4, its floor `extrude:4:end`.
Document notched() {
  Document document = block();
  document.add("sketch", rectangle(faceRef(top), 20.0, -5.0, 45.0, 30.0));
  document.add("extrude", {{"sketch", 3}, {"end", -10.0}, {"boolean", "subtract"}});
  return document;
}

// A boss 10 by 10 and 4 high on the top, from (5, 5): feature 4.
Document stepped() {
  Document document = block();
  document.add("sketch", rectangle(faceRef(top), 5.0, 5.0, 15.0, 15.0));
  document.add("extrude", {{"sketch", 3}, {"end", 4.0}, {"boolean", "unite"}});
  return document;
}

// A block 40 by 30 by 20 with a corner at the origin.
Document wideBlock() {
  Document document;
  document.add("sketch", rectangle(datum("XY"), 0.0, 0.0, 40.0, 30.0));
  document.add("extrude", {{"sketch", 1}, {"end", 20.0}});
  return document;
}

// A through hole 6 across at (8, 8) of the top: feature 4, its wall `hole:4:1:wall`.
Document drilled() {
  Document document = block();
  document.add("sketch", points(faceRef(top), {{8.0, 8.0}}));
  document.add("hole", {{"sketch", 3}, {"diameter", 6.0}, {"depthLimit", "throughBody"}});
  return document;
}

// The area of a disc of radius `r` on the far side of a chord at `d` from its centre.
double segment(double r, double d) { return r * r * std::acos(d / r) - d * std::sqrt(r * r - d * d); }

// What a hole 6 across, 20 long, whose centre is 2 inside a side, changes of the area of the block:
// the disc it keeps off the top and the bottom and the chord off the side, the arc of wall it adds.
const double opened = 2.0 * (pi * 9.0 - segment(3.0, 2.0)) + 20.0 * 2.0 * std::sqrt(5.0) - 20.0 * 3.0 * (2.0 * pi - 2.0 * std::acos(2.0 / 3.0));

const double tilt = std::tan(10.0 * pi / 180.0);

// The overlap of two discs of radii `r` and `q` whose centres are `d` apart, and the half angles,
// seen from each centre, of the arc of the one inside the other.
struct Lens {
  double area;
  double alongR;
  double alongQ;
};

Lens lens(double r, double q, double d) {
  const double a = std::acos((d * d + r * r - q * q) / (2.0 * d * r));
  const double b = std::acos((d * d + q * q - r * r) / (2.0 * d * q));
  return {r * r * a + q * q * b - 0.5 * std::sqrt((-d + r + q) * (d + r - q) * (d - r + q) * (d + r + q)), a, b};
}

// Simpson's rule over [a, b], `f` smooth there.
template <typename F>
double integral(F f, double a, double b, int steps = 2000) {
  const double h = (b - a) / steps;
  double sum = f(a) + f(b);
  for (int k = 1; k < steps; ++k) {
    sum += f(a + h * k) * (k % 2 == 1 ? 4.0 : 2.0);
  }
  return sum * h / 3.0;
}

// A block whose bottom carries a boss 10 by 10 and 4 down from (5, 5) (feature 4), a pocket 8 by 10
// and 4 up from (20, 5) (feature 6), and a through hole 6 across at (34, 12.5) (feature 8).
Document underneath() {
  Document document = block();
  document.add("sketch", rectangle(datum("XY"), 5.0, 5.0, 15.0, 15.0));
  document.add("extrude", {{"sketch", 3}, {"end", -4.0}, {"boolean", "unite"}});
  document.add("sketch", rectangle(datum("XY"), 20.0, 5.0, 28.0, 15.0));
  document.add("extrude", {{"sketch", 5}, {"end", 4.0}, {"boolean", "subtract"}});
  document.add("sketch", circle(datum("XY"), 34.0, 12.5, 3.0));
  document.add("extrude", {{"sketch", 7}, {"end", 20.0}, {"boolean", "subtract"}});
  return document;
}

// A saved part: a block with a chamfer round its top, a hole on a corner and one inside, each moved by its wall.
const char* const chamferedBlockPart = R"json({"features":[{"id":1,"layer":21,"params":{"constraints":[{"id":6,"refs":[1],"type":"fixed"},{"id":7,"refs":[2],"type":"fixed"},{"id":8,"refs":[3],"type":"fixed"},{"id":21,"refs":[10,12],"type":"coincident"},{"id":22,"refs":[9,1],"type":"coincident"},{"id":23,"refs":[13,15],"type":"coincident"},{"id":24,"refs":[16,18],"type":"coincident"},{"id":25,"refs":[19,9],"type":"coincident"},{"id":26,"refs":[11],"type":"horizontal"},{"id":27,"refs":[14],"type":"vertical"},{"id":28,"refs":[17],"type":"horizontal"},{"id":29,"refs":[20],"type":"vertical"}],"csys":{"origin":1,"x":4,"xEnd":2,"y":5,"yEnd":3},"entities":[{"id":1,"type":"point","x":0,"y":0},{"id":2,"type":"point","x":100,"y":0},{"id":3,"type":"point","x":0,"y":100},{"construction":true,"id":4,"p1":1,"p2":2,"type":"line"},{"construction":true,"id":5,"p1":1,"p2":3,"type":"line"},{"id":9,"type":"point","x":0,"y":0},{"id":10,"type":"point","x":59.29328732747805,"y":0},{"id":11,"p1":9,"p2":10,"type":"line"},{"id":12,"type":"point","x":59.29328732747805,"y":0},{"id":13,"type":"point","x":59.29328732747805,"y":48.464632998745294},{"id":14,"p1":12,"p2":13,"type":"line"},{"id":15,"type":"point","x":59.29328732747805,"y":48.464632998745294},{"id":16,"type":"point","x":0,"y":48.464632998745294},{"id":17,"p1":15,"p2":16,"type":"line"},{"id":18,"type":"point","x":0,"y":48.464632998745294},{"id":19,"type":"point","x":0,"y":0},{"id":20,"p1":18,"p2":19,"type":"line"}],"nextId":30,"plane":{"name":"XY","type":"datum"},"references":[]},"suppressed":false,"type":"sketch"},{"id":2,"layer":1,"params":{"boolean":"inferred","end":25,"sketch":1},"suppressed":false,"type":"extrude"},{"id":3,"layer":1,"params":{"distance":2,"edges":[{"rule":"tangentEdges","seed":{"name":"edge(extrude:2:end|extrude:2:side:20)","type":"edge"},"type":"rule"}]},"suppressed":false,"type":"chamfer"},{"id":4,"layer":1,"params":{"depthLimit":"throughBody","diameter":8,"direction":"normalToFace","form":"simple","pointKeys":{"keys":[1],"next":2},"points":[{"name":"vertex(extrude:2:end|extrude:2:side:11|extrude:2:side:14)","type":"vertex"}]},"suppressed":false,"type":"hole"},{"id":5,"layer":1,"params":{"faces":["hole:4:p1:wall"],"motion":{"direction":{"name":"edge(extrude:2:end|extrude:2:side:14)","reverse":true,"type":"edge"},"distance":2}},"suppressed":false,"type":"moveFace"},{"id":6,"layer":1,"params":{"depthLimit":"throughBody","diameter":8,"direction":"normalToFace","form":"simple","pointKeys":{"keys":[1],"next":2},"points":[[27.799854,23.648074,25]]},"suppressed":false,"type":"hole"},{"id":7,"layer":1,"params":{"faces":["hole:6:p1:wall"],"motion":{"direction":{"name":"extrude:2:side:14","type":"face"},"distance":-13}},"suppressed":false,"type":"moveFace"}],"format":"monge3d-part","id":"80c62f6101af962fe4e07ac42e86dc63","layers":{"defaults":{"curve":41,"datum":61,"enabled":true,"sketch":21,"solid":1},"statuses":{},"work":1},"name":"model1","nextFeature":8,"version":3})json";

}  // namespace

TEST_CASE("the top of a step moved down past the lower step", "[sync-consume]") {
  Document document = notched();
  SECTION("flush with the lower step: the riser goes, one top") {
    if (moved(document, {top}, delta(0.0, 0.0, -10.0))) {
      expectSolid(document, 40.0 * 25.0 * 10.0, 3300.0, 6, 12);
    }
  }
  SECTION("past it: the step turns the other way") {
    if (moved(document, {top}, delta(0.0, 0.0, -15.0))) {
      expectSolid(document, 20.0 * 25.0 * 5.0 + 20.0 * 25.0 * 10.0, 3100.0, 8, 18);
      checkPoint(faceCentre(document, top), {10.0, 12.5, 5.0}, 1e-6);
    }
  }
  SECTION("the floor of the lower step up past the top") {
    if (moved(document, {"extrude:4:end"}, delta(0.0, 0.0, 15.0))) {
      expectSolid(document, 20.0 * 25.0 * 20.0 + 20.0 * 25.0 * 25.0, 5050.0, 8, 18);
    }
  }
}

TEST_CASE("a boss and the face it stands on moved through each other", "[sync-consume]") {
  Document document = stepped();
  SECTION("the boss top down to the top of the block: the boss goes") {
    if (moved(document, {"extrude:4:end"}, delta(0.0, 0.0, -4.0))) {
      expectSolid(document, blockVolume, 4600.0, 6, 12);
      const auto absorbed = absorbedOf(document);
      for (const char* side : {"extrude:4:side:11", "extrude:4:side:12", "extrude:4:side:13", "extrude:4:side:14"}) {
        CHECK(among(absorbed, side));
      }
      CHECK(!among(absorbed, "extrude:4:end"));
    }
  }
  SECTION("the boss top down into the block: a pocket") {
    if (moved(document, {"extrude:4:end"}, delta(0.0, 0.0, -6.0))) {
      expectSolid(document, blockVolume - 200.0, 4680.0, 11, 24);
    }
  }
  SECTION("the top of the block up past the boss: the boss is swallowed") {
    if (moved(document, {top}, delta(0.0, 0.0, 5.0))) {
      expectSolid(document, 40.0 * 25.0 * 25.0, 5250.0, 6, 12);
    }
  }
}

TEST_CASE("a top with a chamfer all round moved down past it", "[sync-consume]") {
  Document document = block();
  document.add("chamfer", {{"edges", {edgeOf(top, front), edgeOf(top, right), edgeOf(top, back), edgeOf(top, left)}}, {"distance", 2.0}});
  REQUIRE(document.solid()->stats().faces == 10);
  if (moved(document, {top}, delta(0.0, 0.0, -3.0))) {
    expectSolid(document, 40.0 * 25.0 * 17.0, 4210.0, 6, 12);
    CHECK(absorbedOf(document).size() == 4);
  }
}

TEST_CASE("a side moved past the top and into the round on its far edge", "[sync-consume]") {
  Document document = wideBlock();
  document.add("edgeBlend", {{"edges", {edgeOf(top, right)}}, {"radius", 5.0}});
  if (moved(document, {left}, delta(37.0, 0.0, 0.0))) {
    // Under the round, from x = 37 to 40: the corner square less the quarter disc, from 2 to 5 off its centre.
    const double disc = 0.5 * (5.0 * 0.0 - 2.0 * std::sqrt(21.0)) + 12.5 * (pi / 2.0 - std::asin(0.4));
    expectSolid(document, 3.0 * 30.0 * 20.0 - (15.0 - disc) * 30.0,
                90.0 + 450.0 + 30.0 * (15.0 + std::sqrt(21.0)) + 2.0 * (60.0 - 15.0 + disc) + 30.0 * 5.0 * std::acos(0.4), 6, 12);
  }
}

TEST_CASE("a side moved into a through hole opens it", "[sync-consume]") {
  Document document = drilled();
  if (moved(document, {left}, delta(6.0, 0.0, 0.0))) {
    // The side parted in two by the opening, which cuts the edges of the top and the bottom in two.
    expectSolid(document, 34.0 * 25.0 * 20.0 - (pi * 9.0 - segment(3.0, 2.0)) * 20.0, 4060.0 - opened, 8, 18);
  }
}

TEST_CASE("a hole moved by its wall until it breaks out of a side", "[sync-consume]") {
  Document document = drilled();
  if (moved(document, {"hole:4:1:wall"}, {{"type", "distance"}, {"direction", axisDatum("X")}, {"distance", -6.0}})) {
    // As above, the wall of the hole also cut at its seam.
    expectSolid(document, blockVolume - (pi * 9.0 - segment(3.0, 2.0)) * 20.0, 4600.0 - opened, 9, 21);
  }
}

TEST_CASE("a top tilted until the chamfer beside it is swallowed", "[sync-consume]") {
  Document document = wideBlock();
  document.add("chamfer", {{"edges", {edgeOf(top, right)}}, {"distance", 5.0}});
  const Json hinge = {{"type", "vector"}, {"point", {0.0, 0.0, 20.0}}, {"direction", {0.0, 1.0, 0.0}}};
  if (moved(document, {top}, {{"type", "angle"}, {"axis", hinge}, {"angle", 10.0}})) {
    expectSolid(document, 30.0 * (20.0 * 40.0 - 0.5 * 40.0 * 40.0 * tilt),
                1200.0 + 600.0 + 30.0 * (20.0 - 40.0 * tilt) + 2.0 * (800.0 - 800.0 * tilt) + 1200.0 / std::cos(10.0 * pi / 180.0), 6, 12);
  }
}

// The chamfered block next to the same part whose holes are cut where they were moved to:
// the corner one `along` off the corner along the side it is moved along, the inner one 13
// towards the side it was moved from.
void expectChamferedBlock(Document& document, double along) {
  for (std::uint32_t id = 1; id <= 7; ++id) {
    INFO("feature " << id << ": " << errorOf(document, id));
    CHECK(errorOf(document, id).empty());
  }
  const double w = 59.29328732747805;
  Document reference = Document::load(chamferedBlockPart);
  for (std::uint32_t id = 7; id >= 4; --id) {
    reference.remove(id);
  }
  const std::uint32_t corner = reference.add("sketch", circle(datum("XY"), w, along, 4.0));
  reference.add("extrude", {{"sketch", corner}, {"end", 25.0}, {"boolean", "subtract"}});
  const std::uint32_t inner = reference.add("sketch", circle(datum("XY"), 27.799854 - 13.0, 23.648074, 4.0));
  reference.add("extrude", {{"sketch", inner}, {"end", 25.0}, {"boolean", "subtract"}});
  REQUIRE(reference.solid()->stats().valid);
  const auto stats = reference.solid()->stats();
  expectSolid(document, support::volume(reference), stats.area, stats.faces, stats.edges);
}

TEST_CASE("a chamfered block: holes moved after a chamfer", "[sync-consume]") {
  Document document = Document::load(chamferedBlockPart);
  SECTION("as saved, the corner hole off the corner") {
    expectChamferedBlock(document, -2.0);
  }
  SECTION("the corner hole into the corner, through the chamfer") {
    document.update(5, {{"faces", {"hole:4:p1:wall"}},
                        {"motion", {{"direction", {{"name", "edge(extrude:2:end|extrude:2:side:14)"}, {"type", "edge"}}}, {"distance", 2.0}}}});
    expectChamferedBlock(document, 2.0);
  }
}

TEST_CASE("moves that swallow nothing", "[sync-consume]") {
  SECTION("the top of a step down a little") {
    Document document = notched();
    if (moved(document, {top}, delta(0.0, 0.0, -4.0))) {
      expectSolid(document, 20.0 * 25.0 * 16.0 + 20.0 * 25.0 * 10.0, 3840.0, 8, 18);
      CHECK(absorbedOf(document).empty());
    }
  }
  SECTION("a boss side out") {
    Document document = stepped();
    if (moved(document, {"extrude:4:side:12"}, delta(3.0, 0.0, 0.0))) {
      expectSolid(document, blockVolume + 13.0 * 10.0 * 4.0, 4784.0, 11, 24);
      CHECK(absorbedOf(document).empty());
    }
  }
}

TEST_CASE("a move through the body is refused", "[sync-consume]") {
  Document document = block();
  const std::string text = refusal([&] { document.add("moveFace", {{"faces", {top}}, {"motion", delta(0.0, 0.0, -25.0)}}); });
  INFO(text);
  CHECK(contains(text, "it would pass through the body"));
  CHECK(!contains(text, "delete"));
}

TEST_CASE("the bottom of a block, facing down, moved past a boss and a pocket on it", "[sync-consume]") {
  Document document = underneath();
  SECTION("out past the boss: the boss is swallowed, the pocket and the hole carry on") {
    if (moved(document, {"extrude:2:start"}, delta(0.0, 0.0, -6.0))) {
      expectSolid(document, 40.0 * 25.0 * 26.0 - 80.0 * 10.0 - 9.0 * pi * 26.0, 5740.0 + 138.0 * pi, 12, 27);
      checkPoint(faceCentre(document, "extrude:6:end"), {24.0, 10.0, 4.0}, 1e-6);
    }
  }
  SECTION("in past the pocket: the pocket is swallowed, the boss and the hole carry on") {
    if (moved(document, {"extrude:2:start"}, delta(0.0, 0.0, 6.0))) {
      expectSolid(document, 40.0 * 25.0 * 14.0 + 100.0 * 10.0 - 9.0 * pi * 14.0, 4220.0 + 66.0 * pi, 12, 27);
      checkPoint(faceCentre(document, "extrude:4:end"), {10.0, 10.0, -4.0}, 1e-6);
    }
  }
}

TEST_CASE("a hole moved by its wall onto another hole", "[sync-consume]") {
  // A second through hole 2 across at (20, 8): feature 6, its wall `hole:6:1:wall`.
  Document document = drilled();
  document.add("sketch", points(faceRef(top), {{20.0, 8.0}}));
  document.add("hole", {{"sketch", 5}, {"diameter", 2.0}, {"depthLimit", "throughBody"}});
  REQUIRE_THAT(support::volume(document), WithinRel(blockVolume - 10.0 * pi * 20.0, 1e-9));
  SECTION("over it: the small hole is swallowed") {
    if (moved(document, {"hole:4:1:wall"}, delta(12.0, 0.0, 0.0))) {
      expectSolid(document, blockVolume - 9.0 * pi * 20.0, 4600.0 - 18.0 * pi + 120.0 * pi, 7, 15);
      CHECK(!hasFace(document, "hole:6:1:wall"));
    }
  }
  SECTION("into it: the two holes run into one") {
    if (moved(document, {"hole:4:1:wall"}, delta(9.0, 0.0, 0.0))) {
      const Lens both = lens(3.0, 1.0, 3.0);
      const double section = 9.0 * pi + pi - both.area;
      const double rim = 3.0 * (2.0 * pi - 2.0 * both.alongR) + 1.0 * (2.0 * pi - 2.0 * both.alongQ);
      // The wall moved is cut at its seam: three pieces of wall, three arcs round each end, three lines down.
      expectSolid(document, blockVolume - section * 20.0, 4600.0 - 2.0 * section + rim * 20.0, 9, 21);
    }
  }
}

TEST_CASE("a round boss moved by its faces into the wall of a step", "[sync-consume]") {
  // A post 6 across at (30, 12.5) rising 4 above the lower step: feature 6.
  Document document = notched();
  document.add("sketch", circle(datum("XY"), 30.0, 12.5, 3.0));
  document.add("extrude", {{"sketch", 5}, {"end", 14.0}, {"boolean", "unite"}});
  const double stepVolume = 20.0 * 25.0 * 20.0 + 20.0 * 25.0 * 10.0;
  REQUIRE_THAT(support::volume(document), WithinRel(stepVolume + 36.0 * pi, 1e-9));
  if (moved(document, {"extrude:6:side:10", "extrude:6:end"}, delta(-8.0, 0.0, 0.0))) {
    // Centred 2 off the riser, the post goes into the higher part with the segment beyond it.
    const double kept = 9.0 * pi - segment(3.0, 2.0);
    const double arc = 3.0 * (2.0 * pi - 2.0 * std::acos(2.0 / 3.0));
    // The foot of the riser cut in two, an arc and a line round the post's top, an arc at its foot, two lines up the riser.
    expectSolid(document, stepVolume + 4.0 * kept, 4200.0 - 8.0 * std::sqrt(5.0) + 4.0 * arc, 10, 24);
    CHECK(hasFace(document, "extrude:6:end"));
  }
}

TEST_CASE("a hole moved by its wall under a round", "[sync-consume]") {
  // A through hole 6 across at (30, 15) of a block 40 by 30 whose top right edge has a round of 5.
  Document document = wideBlock();
  document.add("edgeBlend", {{"edges", {edgeOf(top, right)}}, {"radius", 5.0}});
  document.add("sketch", points(faceRef(top), {{30.0, 15.0}}));
  document.add("hole", {{"sketch", 4}, {"diameter", 6.0}, {"depthLimit", "throughBody"}});
  // The height of the block at x, under the round from x = 35.
  const auto height = [](double x) { return x <= 35.0 ? 20.0 : 15.0 + std::sqrt(25.0 - (x - 35.0) * (x - 35.0)); };
  const double rounded = 40.0 * 30.0 * 20.0 - (25.0 - 25.0 * pi / 4.0) * 30.0;
  REQUIRE_THAT(support::volume(document), WithinRel(rounded - 9.0 * pi * 20.0, 1e-9));
  if (moved(document, {"hole:5:1:wall"}, delta(6.0, 0.0, 0.0))) {
    // Centred at x = 36, from 33 to 39: what it takes is its chord times the height, and its wall
    // runs up to the top or the round. Integrated over the angle about the axis, x = 36 + 3 sin(t).
    const double split = std::asin(-1.0 / 3.0);
    const auto taken = [&](double t) { return 2.0 * 9.0 * std::cos(t) * std::cos(t) * height(36.0 + 3.0 * std::sin(t)); };
    const double volume = rounded - integral(taken, -pi / 2.0, split) - integral(taken, split, pi / 2.0);
    const auto wall = [&](double t) { return 3.0 * height(36.0 + 3.0 * std::sin(t)); };
    // The round over the disc, x from 35 to 39, is steeper than the disc by 5 / sqrt(25 - u^2).
    const auto onRound = [](double t) {
      const double u = 1.0 + 3.0 * std::sin(t);
      return 2.0 * 9.0 * std::cos(t) * std::cos(t) * 5.0 / std::sqrt(25.0 - u * u);
    };
    const double roundArea = 30.0 * 5.0 * pi / 2.0;
    // The two ends, the right side under the round, the left side, the top up to the round, the bottom.
    const double flats = 2.0 * (40.0 * 20.0 - (25.0 - 25.0 * pi / 4.0)) + 30.0 * 15.0 + 30.0 * 20.0 + 30.0 * 35.0 + 1200.0;
    const double topDisc = integral([](double t) { return 2.0 * 9.0 * std::cos(t) * std::cos(t); }, -pi / 2.0, split);
    const double area = flats - topDisc - 9.0 * pi + roundArea - integral(onRound, split, pi / 2.0) + 2.0 * integral(wall, -pi / 2.0, split) +
                        2.0 * integral(wall, split, pi / 2.0);
    // The edge of the top and the round cut in two, the rim an arc on each and the seam's vertex, a circle below, the seam.
    expectSolid(document, volume, area, 8, 21);
    SECTION("and back, from under the round onto the top") {
      if (moved(document, {"hole:5:1:wall"}, delta(-6.0, 0.0, 0.0))) {
        const double roundedArea = 2.0 * (40.0 * 20.0 - (25.0 - 25.0 * pi / 4.0)) + 450.0 + 600.0 + 1050.0 + 1200.0 + 75.0 * pi;
        expectSolid(document, rounded - 9.0 * pi * 20.0, roundedArea - 18.0 * pi + 120.0 * pi, 8, 18);
      }
    }
  }
}

TEST_CASE("later features find the faces of a move that swallowed a neighbour", "[sync-consume]") {
  SECTION("a round on the top that swallowed a boss") {
    Document document = stepped();
    REQUIRE(moved(document, {top}, delta(0.0, 0.0, 5.0)));
    document.add("edgeBlend", {{"edges", {edgeOf(top, front)}}, {"radius", 2.0}});
    CHECK(errorOf(document, 6).empty());
    expectSolid(document, 40.0 * 25.0 * 25.0 - (4.0 - pi) * 40.0, 5250.0 - 4.0 * 40.0 + pi * 40.0 - 2.0 * (4.0 - pi), 7, 15);
  }
  SECTION("a hole in the top turned below the lower step") {
    Document document = notched();
    REQUIRE(moved(document, {top}, delta(0.0, 0.0, -15.0)));
    document.add("sketch", points(faceRef(top), {{8.0, 8.0}}));
    document.add("hole", {{"sketch", 6}, {"diameter", 6.0}, {"depthLimit", "throughBody"}});
    CHECK(errorOf(document, 7).empty());
    expectSolid(document, 20.0 * 25.0 * 5.0 + 20.0 * 25.0 * 10.0 - 9.0 * pi * 5.0, 3100.0 - 18.0 * pi + 30.0 * pi, 9, 21);
  }
  SECTION("the riser, facing the other way, keeps its name and takes a chamfer") {
    Document document = notched();
    REQUIRE(moved(document, {top}, delta(0.0, 0.0, -15.0)));
    REQUIRE(hasFace(document, "extrude:4:side:14"));
    checkPoint(faceCentre(document, "extrude:4:side:14"), {20.0, 12.5, 7.5}, 1e-6);
    document.add("chamfer", {{"edges", {edgeOf("extrude:4:end", "extrude:4:side:14")}}, {"distance", 1.0}});
    CHECK(errorOf(document, 6).empty());
    expectSolid(document, 20.0 * 25.0 * 5.0 + 20.0 * 25.0 * 10.0 - 0.5 * 25.0, 3100.0 - 2.0 * 25.0 + std::numbers::sqrt2 * 25.0 - 1.0, 9, 21);
  }
  SECTION("flush with the lower step, the moved face keeps its name and the floor's is gone") {
    Document document = notched();
    REQUIRE(moved(document, {top}, delta(0.0, 0.0, -10.0)));
    CHECK(hasFace(document, top));
    CHECK(!hasFace(document, "extrude:4:end"));
    document.add("sketch", points(faceRef(top), {{30.0, 12.0}}));
    document.add("hole", {{"sketch", 6}, {"diameter", 6.0}, {"depthLimit", "throughBody"}});
    CHECK(errorOf(document, 7).empty());
    expectSolid(document, 40.0 * 25.0 * 10.0 - 9.0 * pi * 10.0, 3300.0 - 18.0 * pi + 60.0 * pi, 7, 15);
  }
}

TEST_CASE("a wall pushed through another arm and out of it", "[sync-consume]") {
  // A U in section: a base 10 high, a left arm 10 wide up to 30, a right arm 10 wide up to 20.
  Document document = wideBlock();
  document.update(2, {{"sketch", 1}, {"end", 10.0}});
  document.add("sketch", rectangle(datum("XY"), 0.0, 0.0, 10.0, 30.0));
  document.add("extrude", {{"sketch", 3}, {"end", 30.0}, {"boolean", "unite"}});
  document.add("sketch", rectangle(datum("XY"), 30.0, 0.0, 40.0, 30.0));
  document.add("extrude", {{"sketch", 5}, {"end", 20.0}, {"boolean", "unite"}});
  std::string wall;
  for (const std::string& name : document.solid()->faceNames()) {
    const auto centre = faceCentre(document, name);
    if (std::abs(centre[0] - 30.0) < 1e-6 && std::abs(centre[2] - 15.0) < 1e-6) {
      wall = name;
    }
  }
  REQUIRE(!wall.empty());
  // The column of the short arm's inner wall fills the gap, passes through the tall arm and stands 5 out of it.
  if (moved(document, {wall}, delta(-35.0, 0.0, 0.0))) {
    // The section runs (0, 0), (40, 0), (40, 20), (10, 20), (10, 30), (0, 30), (0, 20), (-5, 20), (-5, 10), (0, 10).
    const double section = 40.0 * 20.0 + 10.0 * 10.0 + 5.0 * 10.0;
    const double perimeter = 40.0 + 20.0 + 30.0 + 10.0 + 10.0 + 10.0 + 5.0 + 10.0 + 5.0 + 10.0;
    expectSolid(document, section * 30.0, 2.0 * section + perimeter * 30.0, 12, 30);
    checkPoint(faceCentre(document, wall), {-5.0, 15.0, 15.0}, 1e-6);
  }
}

TEST_CASE("two faces moved together do not delete a chamfer that one slab passes", "[sync-consume]") {
  Document document = wideBlock();
  document.add("chamfer", {{"edges", {edgeOf(top, right)}}, {"distance", 5.0}});
  const std::string text = refusal([&] { document.add("moveFace", {{"faces", {top, right}}, {"motion", delta(10.0, 0.0, -10.0)}}); });
  INFO("refused: " << text);
  if (text.empty()) {
    // The chamfer plane x + z = 55 cuts the corner of the 50 by 10 section 5 along each side.
    CHECK_THAT(support::volume(document), WithinRel((50.0 * 10.0 - 12.5) * 30.0, 1e-7));
    CHECK(document.solid()->stats().valid);
  }
}

TEST_CASE("a wall driven part way into another arm is trimmed by it", "[sync-consume]") {
  Document document = wideBlock();
  document.update(2, {{"sketch", 1}, {"end", 10.0}});
  document.add("sketch", rectangle(datum("XY"), 0.0, 0.0, 10.0, 30.0));
  document.add("extrude", {{"sketch", 3}, {"end", 30.0}, {"boolean", "unite"}});
  document.add("sketch", rectangle(datum("XY"), 30.0, 0.0, 40.0, 30.0));
  document.add("extrude", {{"sketch", 5}, {"end", 20.0}, {"boolean", "unite"}});
  std::string wall;
  for (const std::string& name : document.solid()->faceNames()) {
    const auto centre = faceCentre(document, name);
    if (std::abs(centre[0] - 10.0) < 1e-6 && std::abs(centre[2] - 20.0) < 1e-6) {
      wall = name;
    }
  }
  REQUIRE(!wall.empty());
  // The column ends 5 inside the short arm: what is left of the wall is the part above the arm, and the
  // inner wall of the arm, swallowed by the column, goes. The section runs (0, 0), (40, 0), (40, 20), (35, 20), (35, 30), (0, 30).
  if (moved(document, {wall}, delta(25.0, 0.0, 0.0))) {
    expectSolid(document, 1150.0 * 30.0, 2.0 * 1150.0 + 140.0 * 30.0, 8, 18);
    checkPoint(faceCentre(document, wall), {35.0, 15.0, 25.0}, 1e-6);
  }
}
