// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "wireframe_support.hpp"

using namespace support;

namespace {

const char* const top = "extrude:2:end";
const char* const right = "extrude:2:side:12";
const std::string topRightEdge = "edge(extrude:2:end|extrude:2:side:12)";
const std::string blendName = "fillet:3:" + topRightEdge;

// The block with a hole 6 across through it at (8, 8) of its top: features 3 and 4.
Document pierced() {
  Document document = block();
  document.add("sketch", points(faceRef(top), {{8.0, 8.0}}));
  document.add("hole", {{"sketch", 3}, {"diameter", 6.0}, {"depthLimit", "throughBody"}});
  return document;
}

// The block with its top right edge blended with a radius of 3: feature 3.
Document blended() {
  Document document = block();
  document.add("edgeBlend", {{"edges", {topRightEdge}}, {"radius", 3.0}});
  return document;
}

double blendCut(double radius, double length) { return (1.0 - pi / 4.0) * radius * radius * length; }

kernel::FaceGeometry geometryOf(const Document& document, const std::string& name) {
  const auto face = document.solid()->faceByName(name);
  REQUIRE(face.has_value());
  return document.solid()->faceGeometry(face.value_or(0));
}

// A feature just added is undone and redone, and the part reopens from its file as it is.
void checkHistory(Document& document) {
  const Json with = document.state()["features"];
  const double before = volume(document);
  document.undo();
  CHECK(document.state()["features"].size() == with.size() - 1);
  document.redo();
  CHECK(document.state()["features"] == with);
  CHECK_THAT(volume(document), WithinRel(before, 1e-12));
  checkSound(document);
}

Json delta(double x, double y, double z) { return {{"type", "deltaXyz"}, {"translation", {x, y, z}}}; }

}  // namespace

TEST_CASE("faces are deleted and the wound is healed by the faces around it") {
  Document document = pierced();
  const double holeVolume = pi * 9.0 * height;
  CHECK_THAT(volume(document), WithinRel(blockVolume - holeVolume, 1e-9));
  document.add("deleteFace", {{"faces", {"hole:4:1:wall"}}});
  CHECK_THAT(volume(document), WithinRel(blockVolume, 1e-9));
  CHECK(document.solid()->stats().faces == 6);
  CHECK(document.solid()->stats().edges == 12);
  CHECK(hasFace(document, top));
  CHECK(infoOf(document, 5)["body"] == "2");
  CHECK(dependsOn(document, 5) == std::vector<std::uint32_t>{2, 4});
  checkHistory(document);
  // The block grows: the hole is drilled deeper, and still deleted.
  document.update(2, {{"sketch", 1}, {"end", 30.0}});
  CHECK(errorOf(document, 5).empty());
  CHECK_THAT(volume(document), WithinRel(width * depth * 30.0, 1e-9));
  // Without its hole, the feature says what it lost and the rest stands.
  document.setSuppressed(4, true);
  CHECK(contains(errorOf(document, 5), "a face it deletes no longer exists"));
  CHECK_THAT(volume(document), WithinRel(width * depth * 30.0, 1e-9));
  document.setSuppressed(4, false);
  CHECK(errorOf(document, 5).empty());

  // A blend is deleted: the edge it rounded is sharp again.
  Document rounded = blended();
  CHECK_THAT(volume(rounded), WithinRel(blockVolume - blendCut(3.0, depth), 1e-9));
  rounded.add("deleteFace", {{"faces", {blendName}}});
  CHECK_THAT(volume(rounded), WithinRel(blockVolume, 1e-9));
  CHECK(rounded.solid()->stats().faces == 6);
  CHECK(rounded.solid()->edgeByName(topRightEdge).has_value());
  checkHistory(rounded);

  // A boss is deleted with all its faces; one of its sides alone cannot be.
  Document bossed = block();
  bossed.add("sketch", rectangle(faceRef(top), 5.0, 5.0, 15.0, 15.0));
  bossed.add("extrude", {{"sketch", 3}, {"end", 4.0}, {"boolean", "unite"}});
  CHECK(contains(refusal([&] { bossed.add("deleteFace", {{"faces", {"extrude:4:side:11"}}}); }), "never meet to close the part"));
  bossed.add("deleteFace", {{"faces", {"extrude:4:side:11", "extrude:4:side:12", "extrude:4:side:13", "extrude:4:side:14", "extrude:4:end"}}});
  CHECK_THAT(volume(bossed), WithinRel(blockVolume, 1e-9));
  CHECK(bossed.solid()->stats().faces == 6);
  checkHistory(bossed);

  CHECK(contains(refusal([&] { bossed.add("deleteFace", {{"faces", {right}}}); }), "never meet to close the part"));
  CHECK(contains(refusal([&] { bossed.add("deleteFace", {{"faces", Json::array()}}); }), "at least one face"));
  CHECK(contains(refusal([&] { bossed.add("deleteFace", {{"faces", {"nothing"}}}); }), "no longer exists"));
}

TEST_CASE("planar faces are moved and their neighbours follow") {
  Document document = block();
  document.add("moveFace", {{"faces", {top}}, {"motion", {{"type", "distance"}, {"direction", axisDatum("Z")}, {"distance", 5.0}}}});
  CHECK_THAT(volume(document), WithinRel(width * depth * 25.0, 1e-9));
  CHECK(hasFace(document, top));
  checkPoint(faceCentre(document, top), {20.0, 12.5, 25.0});
  CHECK(document.solid()->stats().faces == 6);
  checkHistory(document);
  // Only what the translation has along the normal of a face moves it.
  document.update(3, {{"faces", {top}}, {"motion", delta(3.0, 0.0, 4.0)}});
  CHECK_THAT(volume(document), WithinRel(width * depth * 24.0, 1e-9));
  document.add("moveFace", {{"faces", {right}}, {"motion", delta(-10.0, 0.0, 0.0)}});
  CHECK_THAT(volume(document), WithinRel(30.0 * depth * 24.0, 1e-9));
  // The distance is a formula like any other.
  document.addExpression({"lift", "6", "length"});
  document.update(3, {{"faces", {top}}, {"motion", {{"type", "distance"}, {"direction", axisDatum("Z")}, {"distance", "lift"}}}});
  CHECK_THAT(volume(document), WithinRel(30.0 * depth * 26.0, 1e-9));
  document.updateExpression("lift", "-5", "");
  CHECK_THAT(volume(document), WithinRel(30.0 * depth * 15.0, 1e-9));
  document.update(2, {{"sketch", 1}, {"end", 40.0}});
  CHECK_THAT(volume(document), WithinRel(30.0 * depth * 35.0, 1e-9));
  checkSound(document);

  CHECK(contains(refusal([&] { document.add("moveFace", {{"faces", {top}}, {"motion", delta(5.0, 0.0, 0.0)}}); }), "slides each face in its own plane"));
  CHECK(contains(refusal([&] { document.add("moveFace", {{"faces", {top}}, {"motion", delta(0.0, 0.0, 0.0)}}); }), "the motion is null"));
  CHECK(contains(refusal([&] { document.add("moveFace", {{"faces", {top}}, {"motion", {{"type", "spin"}}}}); }), "unknown motion"));
  CHECK(contains(refusal([&] { document.add("moveFace", {{"faces", {top}}, {"motion", delta(0.0, 0.0, 1.0)}, {"behavior", "cutAndPaste"}}); }),
                 "select every face of the pocket, hole or boss"));

  // A pocket moves with all its faces, by a point to another point.
  Document pocketed = block();
  pocketed.add("sketch", rectangle(faceRef(top), 5.0, 5.0, 15.0, 15.0));
  pocketed.add("extrude", {{"sketch", 3}, {"end", -4.0}, {"boolean", "subtract"}});
  const double hollowed = blockVolume - 400.0;
  CHECK_THAT(volume(pocketed), WithinRel(hollowed, 1e-9));
  CHECK(hasFace(pocketed, "extrude:4:end"));
  checkPoint(faceCentre(pocketed, "extrude:4:end"), {10.0, 10.0, 16.0});
  const Json pocket = {"extrude:4:side:11", "extrude:4:side:12", "extrude:4:side:13", "extrude:4:side:14", "extrude:4:end"};
  pocketed.add("moveFace", {{"faces", pocket}, {"motion", {{"type", "pointToPoint"}, {"point", at(0.0, 0.0, 0.0)}, {"point2", at(10.0, 5.0, 0.0)}}}});
  CHECK_THAT(volume(pocketed), WithinRel(hollowed, 1e-9));
  CHECK(hasFace(pocketed, "extrude:4:end"));
  checkPoint(faceCentre(pocketed, "extrude:4:end"), {20.0, 15.0, 16.0});
  CHECK(pocketed.solid()->stats().faces == 11);
  checkHistory(pocketed);
  // Cut and pasted, it gives the same.
  pocketed.update(5, {{"faces", pocket}, {"motion", delta(10.0, 5.0, 0.0)}, {"behavior", "cutAndPaste"}});
  CHECK_THAT(volume(pocketed), WithinRel(hollowed, 1e-9));
  CHECK(hasFace(pocketed, "extrude:4:end"));
  checkPoint(faceCentre(pocketed, "extrude:4:end"), {20.0, 15.0, 16.0});
  CHECK(pocketed.solid()->stats().faces == 11);
  checkSound(pocketed);
}

TEST_CASE("a hole or a boss is moved and turned as a whole, and a planar face is tilted") {
  Document document = pierced();
  const double drilled = blockVolume - pi * 9.0 * height;
  document.add("moveFace", {{"faces", {"hole:4:1:wall"}}, {"motion", delta(10.0, 5.0, 0.0)}});
  CHECK_THAT(volume(document), WithinRel(drilled, 1e-9));
  CHECK(hasFace(document, "hole:4:1:wall"));
  checkPoint(faceCentre(document, "hole:4:1:wall"), {18.0, 13.0, 10.0}, 1e-6);
  CHECK(document.solid()->stats().faces == 7);
  checkHistory(document);
  // Turned half-way round the middle of the block.
  const Json middle = {{"type", "vector"}, {"point", {20.0, 12.5, 0.0}}, {"direction", {0.0, 0.0, 1.0}}};
  document.update(5, {{"faces", {"hole:4:1:wall"}}, {"motion", {{"type", "angle"}, {"axis", middle}, {"angle", 180.0}}}});
  CHECK_THAT(volume(document), WithinRel(drilled, 1e-9));
  CHECK(hasFace(document, "hole:4:1:wall"));
  checkPoint(faceCentre(document, "hole:4:1:wall"), {32.0, 17.0, 10.0}, 1e-6);
  // Along the axis then about it: the hole is through, so only the turn shows.
  const Json beside = {{"type", "vector"}, {"point", {8.0, 12.5, 0.0}}, {"direction", {0.0, 0.0, 1.0}}};
  document.update(5, {{"faces", {"hole:4:1:wall"}}, {"motion", {{"type", "distanceAngle"}, {"axis", beside}, {"distance", 0.0}, {"angle", 90.0}}}});
  CHECK(hasFace(document, "hole:4:1:wall"));
  checkPoint(faceCentre(document, "hole:4:1:wall"), {12.5, 12.5, 10.0}, 1e-6);
  CHECK_THAT(volume(document), WithinRel(drilled, 1e-9));
  // The hole is redrawn: it is moved from where it now is.
  document.update(3, points(faceRef(top), {{10.0, 8.0}}));
  CHECK(errorOf(document, 5).empty());
  CHECK(hasFace(document, "hole:4:1:wall"));
  checkPoint(faceCentre(document, "hole:4:1:wall"), {12.5, 14.5, 10.0}, 1e-6);
  checkSound(document);
  CHECK(contains(refusal([&] { document.add("moveFace", {{"faces", {"hole:4:1:wall"}}, {"motion", delta(100.0, 0.0, 0.0)}}); }),
                 "the faces no longer fit the body"));

  // A round boss: its side and its top together.
  Document bossed = block();
  bossed.add("sketch", circle(faceRef(top), 10.0, 10.0, 4.0));
  bossed.add("extrude", {{"sketch", 3}, {"end", 5.0}, {"boolean", "unite"}});
  const double raised = blockVolume + pi * 16.0 * 5.0;
  bossed.add("moveFace", {{"faces", {"extrude:4:side:10", "extrude:4:end"}}, {"motion", delta(15.0, 0.0, 0.0)}});
  CHECK_THAT(volume(bossed), WithinRel(raised, 1e-9));
  CHECK(hasFace(bossed, "extrude:4:end"));
  checkPoint(faceCentre(bossed, "extrude:4:end"), {25.0, 10.0, 25.0}, 1e-6);
  CHECK(bossed.solid()->stats().faces == 8);
  checkHistory(bossed);
  // Its wall alone takes its end with it.
  bossed.add("moveFace", {{"faces", {"extrude:4:side:10"}}, {"motion", delta(1.0, 0.0, 0.0)}});
  CHECK_THAT(volume(bossed), WithinRel(raised, 1e-9));
  checkPoint(faceCentre(bossed, "extrude:4:end"), {26.0, 10.0, 25.0}, 1e-6);
  CHECK(bossed.solid()->stats().faces == 8);

  // The top of a block turned about a line across its middle: what one side gains the other loses.
  Document tilted = block();
  const Json hinge = {{"type", "vector"}, {"point", {0.0, 12.5, 20.0}}, {"direction", {1.0, 0.0, 0.0}}};
  tilted.add("moveFace", {{"faces", {top}}, {"motion", {{"type", "angle"}, {"axis", hinge}, {"angle", 10.0}}}});
  CHECK_THAT(volume(tilted), WithinRel(blockVolume, 1e-9));
  CHECK(tilted.solid()->stats().faces == 6);
  const auto normal = geometryOf(tilted, top).direction;
  checkPoint(normal, {0.0, -std::sin(10.0 * pi / 180.0), std::cos(10.0 * pi / 180.0)}, 1e-9);
  checkHistory(tilted);
  tilted.update(3, {{"faces", {top}}, {"motion", {{"type", "angle"}, {"axis", hinge}, {"angle", -20.0}}}});
  checkPoint(geometryOf(tilted, top).direction, {0.0, std::sin(20.0 * pi / 180.0), std::cos(20.0 * pi / 180.0)}, 1e-9);
  CHECK(contains(refusal([&] { tilted.update(3, {{"faces", {top}}, {"motion", {{"type", "angle"}, {"axis", hinge}, {"angle", 95.0}}}}); }),
                 "a right angle or more"));

  // The top of a pierced block turned about its front edge rises over a wedge, the hole carrying on
  // up to it; turned about its back edge it sinks, the wedge taken away around the hole.
  const double turn = 2.0 * pi / 180.0;
  const double hole = pi * 9.0 * height;
  Document lifted = pierced();
  const Json front = {{"type", "vector"}, {"point", {0.0, 0.0, height}}, {"direction", {1.0, 0.0, 0.0}}};
  lifted.add("moveFace", {{"faces", {top}}, {"motion", {{"type", "angle"}, {"axis", front}, {"angle", 2.0}}}});
  CHECK_THAT(volume(lifted), WithinRel(blockVolume - hole + std::tan(turn) * (width * depth * depth / 2.0 - pi * 9.0 * 8.0), 1e-9));
  checkPoint(geometryOf(lifted, top).direction, {0.0, -std::sin(turn), std::cos(turn)}, 1e-9);
  CHECK(lifted.solid()->stats().faces == 7);
  CHECK(lifted.solid()->stats().edges == 15);
  checkHistory(lifted);
  Document sunk = pierced();
  const Json back = {{"type", "vector"}, {"point", {0.0, depth, height}}, {"direction", {1.0, 0.0, 0.0}}};
  sunk.add("moveFace", {{"faces", {top}}, {"motion", {{"type", "angle"}, {"axis", back}, {"angle", 2.0}}}});
  CHECK_THAT(volume(sunk), WithinRel(blockVolume - hole - std::tan(turn) * (width * depth * depth / 2.0 - pi * 9.0 * (depth - 8.0)), 1e-9));
  checkPoint(geometryOf(sunk, top).direction, {0.0, -std::sin(turn), std::cos(turn)}, 1e-9);
  CHECK(sunk.solid()->stats().faces == 7);
  CHECK(sunk.solid()->stats().edges == 15);
  checkSound(sunk);

  // Turned about its back edge, the top of a block chamfered by 2 along its front edge rises up the
  // chamfer: the wedge ends where the new plane meets the chamfer's, u* from the old edge.
  Document chamfered = block();
  REQUIRE(geometryOf(chamfered, "extrude:2:side:11").direction[1] < -0.999);
  chamfered.add("chamfer", {{"edges", {"edge(extrude:2:end|extrude:2:side:11)"}}, {"distance", 2.0}});
  const double chamferedVolume = blockVolume - 2.0 * width;
  REQUIRE_THAT(volume(chamfered), WithinRel(chamferedVolume, 1e-9));
  const Json rear = {{"type", "vector"}, {"point", {0.0, depth, height}}, {"direction", {-1.0, 0.0, 0.0}}};
  chamfered.add("moveFace", {{"faces", {top}}, {"motion", {{"type", "angle"}, {"axis", rear}, {"angle", 2.0}}}});
  CHECK(errorOf(chamfered, 4).empty());
  const double t = std::tan(turn);
  const double span = depth - 2.0;
  const double meet = span * t / (1.0 + t);
  CHECK_THAT(volume(chamfered), WithinRel(chamferedVolume + width * (meet * meet / 2.0 + t * (span - meet) * (span - meet) / 2.0), 1e-9));
  checkPoint(geometryOf(chamfered, top).direction, {0.0, std::sin(turn), std::cos(turn)}, 1e-9);
  CHECK(chamfered.solid()->stats().faces == 7);
  CHECK(chamfered.solid()->stats().edges == 15);
  checkHistory(chamfered);
}

// The planar face of a solid facing a direction whose centre lies at a height.
std::string planarFacing(const kernel::Solid& solid, const std::array<double, 3>& normal, double z) {
  for (const auto& name : solid.faceNames()) {
    const auto id = solid.faceByName(name).value_or(0);
    const auto geometry = solid.faceGeometry(id);
    const auto& d = geometry.direction;
    if (geometry.kind == kernel::FaceGeometry::Kind::Plane && d[0] * normal[0] + d[1] * normal[1] + d[2] * normal[2] > 1.0 - 1e-9 &&
        std::abs(solid.faceCentroid(id)[2] - z) < 1e-6) {
      return name;
    }
  }
  FAIL("no planar face there");
  return {};
}

std::string edgeBetween(const kernel::Solid& solid, const std::string& a, const std::string& b) {
  const auto named = [](const std::string& one, const std::string& other) {
    std::string name = "edge(";
    name += one;
    name += "|";
    name += other;
    name += ")";
    return name;
  };
  for (const auto& name : solid.edgeNames()) {
    if (name == named(a, b) || name == named(b, a)) {
      return name;
    }
  }
  FAIL("no edge between " + a + " and " + b);
  return {};
}

TEST_CASE("a planar face is turned over concave edges, holes and sloping neighbours, and turned on its cone") {
  const double turn = 2.0 * pi / 180.0;
  const double t = std::tan(turn);
  // The wedge a face 2 behind a chamfer of 2 sweeps over a span, rising towards the chamfer: it ends
  // where the new plane meets the chamfer's, u* from the old edge.
  const auto upTheChamfer = [&](double span) {
    const double meet = span * t / (1.0 + t);
    return width * (meet * meet / 2.0 + t * (span - meet) * (span - meet) / 2.0);
  };
  const Json rear = {{"type", "vector"}, {"point", {0.0, depth, height}}, {"direction", {-1.0, 0.0, 0.0}}};

  SECTION("the floor of a step turns about the concave edge it shares with the riser") {
    Document stepped = block();
    stepped.add("sketch", rectangle(faceRef(top), -1.0, -1.0, width + 1.0, 10.0));
    stepped.add("extrude", {{"sketch", 3}, {"end", -8.0}, {"boolean", "subtract"}});
    const std::string floor = planarFacing(*stepped.solid(), {0.0, 0.0, 1.0}, 12.0);
    stepped.add("chamfer", {{"edges", {edgeBetween(*stepped.solid(), floor, "extrude:2:side:11")}}, {"distance", 2.0}});
    const double before = blockVolume - width * 10.0 * 8.0 - 2.0 * width;
    REQUIRE_THAT(volume(stepped), WithinRel(before, 1e-9));
    const auto stats = stepped.solid()->stats();
    REQUIRE(stats.faces == 9);
    const Json riser = {{"type", "vector"}, {"point", {0.0, 10.0, 12.0}}, {"direction", {-1.0, 0.0, 0.0}}};
    stepped.add("moveFace", {{"faces", {floor}}, {"motion", {{"type", "angle"}, {"axis", riser}, {"angle", 2.0}}}});
    CHECK(errorOf(stepped, 6).empty());
    CHECK_THAT(volume(stepped), WithinRel(before + upTheChamfer(10.0 - 2.0), 1e-9));
    checkPoint(geometryOf(stepped, floor).direction, {0.0, std::sin(turn), std::cos(turn)}, 1e-9);
    CHECK(stepped.solid()->stats().faces == stats.faces);
    CHECK(stepped.solid()->stats().edges == stats.edges);
    checkHistory(stepped);
  }

  // The top of the pierced block chamfered along its front edge, turned about its back edge: the
  // wedge up the chamfer, less the column of the hole, which carries on up to the new plane.
  const auto chamferedPierced = [&] {
    Document document = pierced();
    document.add("chamfer", {{"edges", {"edge(extrude:2:end|extrude:2:side:11)"}}, {"distance", 2.0}});
    return document;
  };
  const double piercedBefore = blockVolume - pi * 9.0 * height - 2.0 * width;
  const double piercedAfter = piercedBefore + upTheChamfer(depth - 2.0) - pi * 9.0 * t * (depth - 8.0);

  SECTION("a face with a hole and a sloping neighbour") {
    Document document = chamferedPierced();
    REQUIRE_THAT(volume(document), WithinRel(piercedBefore, 1e-9));
    const auto stats = document.solid()->stats();
    REQUIRE(stats.faces == 8);
    document.add("moveFace", {{"faces", {top}}, {"motion", {{"type", "angle"}, {"axis", rear}, {"angle", 2.0}}}});
    CHECK(errorOf(document, 6).empty());
    CHECK_THAT(volume(document), WithinRel(piercedAfter, 1e-9));
    checkPoint(geometryOf(document, top).direction, {0.0, std::sin(turn), std::cos(turn)}, 1e-9);
    CHECK(document.solid()->stats().faces == stats.faces);
    CHECK(document.solid()->stats().edges == stats.edges);
    checkHistory(document);
  }

  SECTION("the same face of the body read back from STEP") {
    Document document;
    document.add("importedBody", {{"content", chamferedPierced().solid()->toStep()}});
    REQUIRE_THAT(volume(document), WithinRel(piercedBefore, 1e-9));
    const kernel::Solid& solid = bodyOf(document, "1");
    const auto stats = solid.stats();
    const std::string face = planarFacing(solid, {0.0, 0.0, 1.0}, height);
    document.add("moveFace", {{"faces", {face}}, {"motion", {{"type", "angle"}, {"axis", rear}, {"angle", 2.0}}}});
    CHECK(errorOf(document, 2).empty());
    CHECK_THAT(volume(document), WithinRel(piercedAfter, 1e-9));
    const kernel::Solid& turned = bodyOf(document, "1");
    checkPoint(turned.faceGeometry(turned.faceByName(face).value_or(0)).direction, {0.0, std::sin(turn), std::cos(turn)}, 1e-9);
    CHECK(turned.stats().faces == stats.faces);
    CHECK(turned.stats().edges == stats.edges);
    checkSound(document);
  }

  SECTION("the top of a cone frustum turned about a line through its centre") {
    // A cone of half-angle tan k, cut by a plane at axial distance c from its apex and slope m from
    // square: the cap holds pi k^2 c^3 / (3 (1 - k^2 m^2)^1.5), a cone on the ellipse of the section.
    Document document;
    document.add("cone", {{"point", {0.0, 0.0, 0.0}}, {"baseDiameter", 30.0}, {"topDiameter", 20.0}, {"height", 10.0}});
    const double k = 0.5;
    const double c = 20.0;
    const double whole = pi * k * k * 30.0 * 30.0 * 30.0 / 3.0;
    const auto cap = [&](double m) { return pi * k * k * c * c * c / (3.0 * std::pow(1.0 - k * k * m * m, 1.5)); };
    REQUIRE_THAT(volume(document), WithinRel(whole - cap(0.0), 1e-9));
    const auto stats = document.solid()->stats();
    const std::string face = planarFacing(*document.solid(), {0.0, 0.0, 1.0}, 10.0);
    const Json across = {{"type", "vector"}, {"point", {0.0, 0.0, 10.0}}, {"direction", {1.0, 0.0, 0.0}}};
    document.add("moveFace", {{"faces", {face}}, {"motion", {{"type", "angle"}, {"axis", across}, {"angle", 2.0}}}});
    CHECK(errorOf(document, 2).empty());
    CHECK_THAT(volume(document), WithinRel(whole - cap(t), 1e-9));
    const auto normal = geometryOf(document, face).direction;
    CHECK_THAT(std::abs(normal[1]), WithinAbs(std::sin(turn), 1e-9));
    CHECK_THAT(normal[2], WithinAbs(std::cos(turn), 1e-9));
    CHECK(document.solid()->stats().faces == stats.faces);
    CHECK(document.solid()->stats().edges == stats.edges);
    checkSound(document);
  }
}

TEST_CASE("a region is offset and the blends that run into it are rebuilt") {
  Document document = blended();
  document.add("offsetRegion", {{"faces", {top}}, {"distance", 5.0}});
  CHECK_THAT(volume(document), WithinRel(width * depth * 25.0 - blendCut(3.0, depth), 1e-9));
  CHECK(document.solid()->stats().faces == 7);
  CHECK(hasFace(document, blendName));
  CHECK_THAT(geometryOf(document, blendName).radius, WithinRel(3.0, 1e-9));
  CHECK(hasFace(document, top));
  checkPoint(faceCentre(document, top), {18.5, 12.5, 25.0}, 1e-6);
  checkHistory(document);
  document.update(4, {{"faces", {top, right}}, {"distance", -2.0}});
  CHECK_THAT(volume(document), WithinRel(38.0 * depth * 18.0 - blendCut(3.0, depth), 1e-9));
  CHECK_THAT(geometryOf(document, blendName).radius, WithinRel(3.0, 1e-9));
  // The blend upstream changes: the region is offset with the new one.
  document.update(3, {{"edges", {topRightEdge}}, {"radius", 4.0}});
  CHECK_THAT(volume(document), WithinRel(38.0 * depth * 18.0 - blendCut(4.0, depth), 1e-9));
  checkSound(document);
  document.setSuppressed(3, true);
  CHECK(errorOf(document, 4).empty());
  CHECK_THAT(volume(document), WithinRel(38.0 * depth * 18.0, 1e-9));

  // The wall of a hole offset into the material: the hole widens.
  Document drilled = pierced();
  drilled.add("offsetRegion", {{"faces", {"hole:4:1:wall"}}, {"distance", -1.0}});
  CHECK_THAT(volume(drilled), WithinRel(blockVolume - pi * 16.0 * height, 1e-9));
  CHECK_THAT(geometryOf(drilled, "hole:4:1:wall").radius, WithinRel(4.0, 1e-9));
  checkHistory(drilled);
  CHECK(contains(refusal([&] { drilled.add("offsetRegion", {{"faces", {top}}, {"distance", 0.0}}); }), "an offset of zero"));
  CHECK(contains(refusal([&] { drilled.add("offsetRegion", {{"faces", {top}}, {"distance", -50.0}}); }), "would pass through the body"));
}

TEST_CASE("every face of a block is offset out and in, and faces are moved out and in at once, to the volume of the block so built") {
  constexpr double by = 2.0;
  for (const double distance : {by, -by}) {
    CAPTURE(distance);
    Document document = block();
    document.add("offsetFace", {{"faces", document.solid()->faceNames()}, {"distance", distance}});
    REQUIRE(errorOf(document, 3).empty());
    CHECK_THAT(volume(document), WithinRel((width + 2 * distance) * (depth + 2 * distance) * (height + 2 * distance), 1e-9));
    CHECK(document.solid()->stats().faces == 6);
    checkSound(document);
  }
  // The top goes out and the bottom in: the block is moved up, its volume unchanged.
  Document document = block();
  const std::string bottom = "extrude:2:start";
  REQUIRE(hasFace(document, bottom));
  document.add("moveFace", {{"faces", {top, bottom}}, {"motion", delta(0.0, 0.0, 5.0)}});
  REQUIRE(errorOf(document, 3).empty());
  CHECK_THAT(volume(document), WithinRel(blockVolume, 1e-9));
  checkPoint(faceCentre(document, top), {20.0, 12.5, 25.0}, 1e-6);
  checkPoint(faceCentre(document, bottom), {20.0, 12.5, 5.0}, 1e-6);
  checkSound(document);
  // Every face of a blended block offset out, the blend with them: its radius grows by the distance.
  Document rounded = blended();
  rounded.add("offsetRegion", {{"faces", rounded.solid()->faceNames()}, {"distance", by}});
  REQUIRE(errorOf(rounded, 4).empty());
  CHECK_THAT(volume(rounded), WithinRel((width + 2 * by) * (depth + 2 * by) * (height + 2 * by) - blendCut(3.0 + by, depth + 2 * by), 1e-9));
  CHECK_THAT(geometryOf(rounded, blendName).radius, WithinRel(3.0 + by, 1e-9));
  checkSound(rounded);
}

TEST_CASE("a blend is rebuilt with another radius under the name it had") {
  Document document = blended();
  document.add("resizeBlend", {{"faces", {blendName}}, {"radius", 5.0}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - blendCut(5.0, depth), 1e-9));
  CHECK(document.solid()->stats().faces == 7);
  CHECK_THAT(geometryOf(document, blendName).radius, WithinRel(5.0, 1e-9));
  CHECK(infoOf(document, 4)["body"] == "2");
  checkHistory(document);
  document.update(4, {{"faces", {blendName}}, {"radius", 1.0}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - blendCut(1.0, depth), 1e-9));
  document.update(2, {{"sketch", 1}, {"end", 30.0}});
  CHECK_THAT(volume(document), WithinRel(width * depth * 30.0 - blendCut(1.0, depth), 1e-9));
  document.setSuppressed(3, true);
  CHECK(contains(errorOf(document, 4), "a blend it resizes no longer exists"));
  document.setSuppressed(3, false);
  CHECK(contains(refusal([&] { document.update(4, {{"faces", {blendName}}, {"radius", 3.0}}); }), "already has this radius"));
  CHECK(contains(refusal([&] { document.update(4, {{"faces", {blendName}}, {"radius", 60.0}}); }), "could not be rebuilt"));
  CHECK(contains(refusal([&] { document.update(4, {{"faces", {top}}, {"radius", 2.0}}); }), "is not a blend of constant radius"));
  CHECK(contains(refusal([&] { document.update(4, {{"faces", {blendName}}, {"radius", 0.0}}); }), "strictly positive"));

  // Two blends of one feature resized together; a hole is round but joins nothing tangentially.
  Document twice = block();
  const std::string other = "edge(extrude:2:end|extrude:2:side:14)";
  twice.add("edgeBlend", {{"edges", {topRightEdge, other}}, {"radius", 2.0}});
  twice.add("resizeBlend", {{"faces", {"fillet:3:" + topRightEdge, "fillet:3:" + other}}, {"radius", 4.0}});
  CHECK_THAT(volume(twice), WithinRel(blockVolume - 2.0 * blendCut(4.0, depth), 1e-9));
  CHECK(twice.solid()->stats().faces == 8);
  checkHistory(twice);
  Document drilled = pierced();
  CHECK(contains(refusal([&] { drilled.add("resizeBlend", {{"faces", {"hole:4:1:wall"}}, {"radius", 2.0}}); }),
                 "does not run tangentially into two faces"));
}

TEST_CASE("a planar face is replaced by a plane, parallel or not") {
  Document document = block();
  document.add("datumPlane", {{"type", "xcyc"}, {"distance", 30.0}});
  document.add("replaceFace", {{"faces", {top}}, {"replacement", featureRef(3)}});
  CHECK_THAT(volume(document), WithinRel(width * depth * 30.0, 1e-9));
  CHECK(dependsOn(document, 4) == std::vector<std::uint32_t>{2, 3});
  checkHistory(document);
  document.update(4, {{"faces", {top}}, {"replacement", featureRef(3)}, {"distance", 5.0}});
  CHECK_THAT(volume(document), WithinRel(width * depth * 35.0, 1e-9));
  // The plane leans: the top follows it, rising from 20 to 30 across the width.
  document.update(3, {{"type", "threePoints"}, {"points", {at(0.0, 0.0, 20.0), at(40.0, 0.0, 30.0), at(0.0, 25.0, 20.0)}}});
  document.update(4, {{"faces", {top}}, {"replacement", featureRef(3)}});
  CHECK_THAT(volume(document), WithinRel(width * depth * 25.0, 1e-9));
  CHECK(document.solid()->stats().faces == 6);
  checkPoint(geometryOf(document, top).direction, {-1.0 / std::sqrt(17.0), 0.0, 4.0 / std::sqrt(17.0)}, 1e-9);
  checkSound(document);
  document.setSuppressed(3, true);
  CHECK(contains(errorOf(document, 4), "missing or suppressed"));
  CHECK_THAT(volume(document), WithinRel(blockVolume, 1e-9));
  document.setSuppressed(3, false);

  // By a face of the body: the top of a step is brought level with the top of the block.
  Document stepped = block();
  stepped.add("sketch", rectangle(faceRef(top), 5.0, 5.0, 15.0, 15.0));
  stepped.add("extrude", {{"sketch", 3}, {"end", 4.0}, {"boolean", "unite"}});
  CHECK(contains(refusal([&] { stepped.add("replaceFace", {{"faces", {top}}, {"replacement", faceRef(top)}}); }), "already lies in that plane"));
  stepped.add("replaceFace", {{"faces", {"extrude:4:end"}}, {"replacement", faceRef(top)}, {"distance", 1.0}});
  CHECK_THAT(volume(stepped), WithinRel(blockVolume + 100.0, 1e-9));
  checkHistory(stepped);
  Document drilled = pierced();
  CHECK(contains(refusal([&] { drilled.add("replaceFace", {{"faces", {"hole:4:1:wall"}}, {"replacement", faceRef(top)}}); }),
                 "only a planar face"));
  CHECK(contains(refusal([&] { drilled.add("replaceFace", {{"faces", {top}}, {"replacement", faceRef("hole:4:1:wall")}}); }), "planar"));
}
