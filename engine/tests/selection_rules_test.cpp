// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "wireframe_support.hpp"

// Selection intent: a list of points, curves, edges or faces may hold rules,
// which are stored in the feature and resolved again at every replay.

using namespace support;

namespace {

const char* const top = "extrude:2:end";
const std::string s12 = "extrude:2:side:12";
const std::string s13 = "extrude:2:side:13";

std::string topEdge(const std::string& side) { return "edge(extrude:2:end|" + side + ")"; }

double blendCut(double radius, double length) { return (1.0 - pi / 4.0) * radius * radius * length; }

Json rule(const char* name, Json more = Json::object()) {
  more["type"] = "rule";
  more["rule"] = name;
  return more;
}

// What the rules of a feature resolved to at the last replay: how many, rule by rule.
std::vector<std::size_t> counts(const Document& document, std::uint32_t feature) {
  std::vector<std::size_t> found;
  for (const Json& one : infoOf(document, feature).value("rules", Json::array())) {
    CHECK(one["resolved"].size() == one["count"].get<std::size_t>());
    found.push_back(one["count"].get<std::size_t>());
  }
  return found;
}

bool dependsOnFeature(const Document& document, std::uint32_t feature, std::uint32_t on) {
  const auto all = dependsOn(document, feature);
  return std::find(all.begin(), all.end(), on) != all.end();
}

}  // namespace

TEST_CASE("a hole on all the points of a sketch gains a hole when a point is added to the sketch") {
  Document document = block();
  document.add("sketch", points(faceRef(top), {{10.0, 10.0}}));
  const Json all = {rule("sketchPoints", {{"sketch", 3}})};
  document.add("hole", {{"points", all}, {"diameter", 4.0}, {"depthLimit", "throughBody"}});
  const double one = 4.0 * pi * height;
  CHECK_THAT(volume(document), WithinRel(blockVolume - one, 1e-9));
  CHECK(counts(document, 4) == std::vector<std::size_t>{1});
  CHECK(infoOf(document, 4)["rules"][0]["param"] == "points");
  CHECK(infoOf(document, 4)["rules"][0]["rule"] == "sketchPoints");
  CHECK(dependsOnFeature(document, 4, 3));
  CHECK(hasFace(document, "hole:4:1:wall"));
  // A point is added to the sketch: the hole feature, untouched, drills there too.
  document.update(3, points(faceRef(top), {{10.0, 10.0}, {30.0, 15.0}}));
  CHECK(errorOf(document, 4).empty());
  CHECK_THAT(volume(document), WithinRel(blockVolume - 2.0 * one, 1e-9));
  CHECK(counts(document, 4) == std::vector<std::size_t>{2});
  CHECK(hasFace(document, "hole:4:2:wall"));
  checkPoint(triple(infoOf(document, 4)["rules"][0]["resolved"][1]), {30.0, 15.0, 20.0}, 1e-9);
  checkSound(document);
  // A picked subset is a list: it does not grow with the sketch.
  document.update(4, {{"points", {{{"type", "sketch"}, {"sketch", 3}, {"entity", 2}}}}, {"diameter", 4.0}, {"depthLimit", "throughBody"}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - one, 1e-9));
  CHECK(hasFace(document, "hole:4:2:wall"));
  document.update(3, points(faceRef(top), {{10.0, 10.0}, {30.0, 15.0}, {20.0, 5.0}}));
  CHECK_THAT(volume(document), WithinRel(blockVolume - one, 1e-9));
  CHECK(!infoOf(document, 4).contains("rules"));
  // A rule and a pick together; a point both give is drilled once.
  document.update(4, {{"points", {all[0], {{"type", "sketch"}, {"sketch", 3}, {"entity", 2}}}}, {"diameter", 4.0}, {"depthLimit", "throughBody"}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - 3.0 * one, 1e-9));
  // Without a free point the rule says so, and the hole is kept, in error.
  document.update(3, emptySketch(faceRef(top)));
  CHECK(contains(errorOf(document, 4), "the rule sketchPoints of points selects nothing"));
  CHECK_THAT(volume(document), WithinRel(blockVolume, 1e-9));

  // Points that are not of one sketch: a point feature and the vertices of a curve, drilled along the normals of the face.
  Document mixed = block();
  mixed.add("point", {{"at", at(8.0, 8.0, 20.0)}});
  mixed.add("line", {{"points", {at(20.0, 8.0, 20.0), at(32.0, 8.0, 20.0)}}});
  const Json both = {featureRef(3), rule("featurePoints", {{"feature", 4}})};
  CHECK(contains(refusal([&] { mixed.add("hole", {{"points", both}, {"diameter", 4.0}, {"depthLimit", "throughBody"}}); }),
                 "are not those of one sketch"));
  mixed.add("hole", {{"points", both}, {"diameter", 4.0}, {"depthLimit", "throughBody"}, {"direction", "normalToFace"}});
  CHECK_THAT(volume(mixed), WithinRel(blockVolume - 3.0 * one, 1e-9));
  CHECK(counts(mixed, 5) == std::vector<std::size_t>{2});
  CHECK(hasFace(mixed, "hole:5:f3:wall"));
  CHECK(dependsOnFeature(mixed, 5, 3));
  CHECK(dependsOnFeature(mixed, 5, 4));
  // The line is moved: its holes follow its ends.
  mixed.update(4, {{"points", {at(20.0, 18.0, 20.0), at(32.0, 18.0, 20.0)}}});
  CHECK(errorOf(mixed, 5).empty());
  checkPoint(faceCentre(mixed, "hole:5:f4.1:wall"), {20.0, 18.0, 10.0}, 1e-6);
  checkSound(mixed);

  // The places of a general pattern are points too.
  Document patterned = block();
  patterned.add("pocket", {{"face", faceRef(top)}, {"point", at(5.0, 5.0, 20.0)}, {"diameter", 4.0}, {"depth", 3.0}});
  patterned.add("sketch", points(faceRef(top), {{15.0, 5.0}}));
  patterned.add("pattern", {{"features", {3}}, {"layout", "general"}, {"from", at(5.0, 5.0, 20.0)}, {"to", {rule("sketchPoints", {{"sketch", 4}})}}});
  CHECK_THAT(volume(patterned), WithinRel(blockVolume - 2.0 * 12.0 * pi, 1e-9));
  patterned.update(4, points(faceRef(top), {{15.0, 5.0}, {25.0, 5.0}}));
  CHECK_THAT(volume(patterned), WithinRel(blockVolume - 3.0 * 12.0 * pi, 1e-9));
}

TEST_CASE("a blend on a tangent chain follows the chain when an edge is added to it upstream") {
  Document document = block();
  const Json seed = {{"type", "edge"}, {"name", topEdge(s12)}};
  document.add("edgeBlend", {{"edges", {rule("tangentEdges", {{"seed", seed}})}}, {"radius", 1.0}});
  CHECK(counts(document, 3) == std::vector<std::size_t>{1});
  CHECK(document.solid()->stats().faces == 7);
  CHECK_THAT(volume(document), WithinRel(blockVolume - blendCut(1.0, depth), 1e-9));
  // A vertical edge is rounded before the blend: the top edge now runs round the corner into the next one.
  document.makeCurrent(2);
  document.add("edgeBlend", {{"edges", {"edge(extrude:2:side:12|extrude:2:side:13)"}}, {"radius", 5.0}});
  document.makeCurrent(0);
  CHECK(errorOf(document, 3).empty());
  CHECK(counts(document, 3) == std::vector<std::size_t>{3});
  CHECK(document.solid()->stats().faces == 10);
  CHECK(document.solid()->stats().valid);
  CHECK(dependsOnFeature(document, 3, 2));
  checkSound(document);

  // The other rules of edges, counted on a block with a pocket.
  Document pocketed = block();
  pocketed.add("pocket", {{"face", faceRef(top)}, {"point", at(10.0, 12.5, 20.0)}, {"diameter", 6.0}, {"depth", 4.0}});
  const auto chamfered = [&](const Json& edges) {
    const auto id = pocketed.add("chamfer", {{"edges", edges}, {"distance", 0.5}});
    const auto found = counts(pocketed, id);
    CHECK(pocketed.solid()->stats().valid);
    pocketed.remove(id);
    return found;
  };
  CHECK(chamfered({rule("featureEdges", {{"feature", 3}})}) == std::vector<std::size_t>{2});
  CHECK(chamfered({rule("faceEdges", {{"face", "extrude:2:start"}})}) == std::vector<std::size_t>{4});
  CHECK(chamfered({rule("vertexEdges", {{"vertex", cornerName}})}) == std::vector<std::size_t>{3});
  CHECK(chamfered({rule("bodyEdges"), topEdge(s12)}) == std::vector<std::size_t>{14});
  // The chamfer of the edges of the pocket follows the pocket when it becomes rectangular.
  const auto follows = pocketed.add("chamfer", {{"edges", {rule("featureEdges", {{"feature", 3}})}}, {"distance", 0.5}});
  CHECK(dependsOnFeature(pocketed, follows, 3));
  pocketed.update(3, {{"face", faceRef(top)}, {"point", at(10.0, 12.5, 20.0)}, {"shape", "rectangular"}, {"length", 8.0}, {"width", 6.0}, {"depth", 4.0}});
  CHECK(errorOf(pocketed, follows).empty());
  CHECK(counts(pocketed, follows) == std::vector<std::size_t>{12});
  CHECK(contains(refusal([&] { pocketed.add("chamfer", {{"edges", {rule("featureEdges", {{"feature", 99}})}}, {"distance", 0.5}}); }),
                 "the rule featureEdges of edges selects nothing"));
  CHECK(contains(refusal([&] { pocketed.add("chamfer", {{"edges", {rule("tangentEdges", {{"seed", "edge(no|where)"}})}}, {"distance", 0.5}}); }),
                 "what it starts from no longer exists"));
  CHECK(contains(refusal([&] { pocketed.add("chamfer", {{"edges", {rule("allOfThem")}}, {"distance", 0.5}}); }), "unknown rule of edges"));
}

TEST_CASE("a draft of the faces of a feature drafts the face that feature gains") {
  Document document = block();
  document.add("sketch", rectangle(faceRef(top), 10.0, 8.0, 20.0, 16.0));
  document.add("extrude", {{"sketch", 3}, {"end", -25.0}, {"boolean", "subtract"}});
  const double windowed = volume(document);
  CHECK_THAT(windowed, WithinRel(blockVolume - 80.0 * height, 1e-9));
  document.add("draft", {{"faces", {rule("featureFaces", {{"feature", 4}})}}, {"angle", 3.0}, {"plane", faceRef(top)}});
  CHECK(counts(document, 5) == std::vector<std::size_t>{4});
  CHECK(document.solid()->stats().valid);
  CHECK(std::abs(volume(document) - windowed) > 1.0);
  CHECK(dependsOnFeature(document, 5, 4));
  // The window gets a fifth side: it is drafted like the others.
  Json pentagon = emptySketch(faceRef(top));
  pentagon["entities"] = {point(1, 10.0, 8.0), point(2, 20.0, 8.0), point(3, 23.0, 12.0), point(4, 20.0, 16.0), point(5, 10.0, 16.0),
                          line(11, 1, 2),      line(12, 2, 3),      line(13, 3, 4),       line(14, 4, 5),       line(15, 5, 1)};
  document.update(3, pentagon);
  CHECK(errorOf(document, 5).empty());
  CHECK(counts(document, 5) == std::vector<std::size_t>{5});
  CHECK(document.solid()->stats().valid);
  const auto fifth = document.solid()->faceByName("extrude:4:side:15");
  REQUIRE(fifth.has_value());
  // Drafted, the side leans: its normal is no longer horizontal.
  CHECK(std::abs(document.solid()->faceGeometry(fifth.value_or(0)).direction[2]) > 0.01);
  checkSound(document);

  // The other rules of faces.
  Document blended = block();
  blended.add("edgeBlend", {{"edges", {topEdge(s12)}}, {"radius", 3.0}});
  blended.add("offsetFace", {{"faces", {rule("tangentFaces", {{"seed", faceRef(s12)}})}}, {"distance", 1.0}});
  CHECK(counts(blended, 4) == std::vector<std::size_t>{3});
  CHECK_THAT(volume(blended), WithinRel(41.0 * depth * 21.0 - blendCut(4.0, depth), 1e-9));
  Document plain = block();
  plain.add("offsetFace", {{"faces", {rule("adjacentFaces", {{"seed", top}})}}, {"distance", 1.0}});
  CHECK(counts(plain, 3) == std::vector<std::size_t>{4});
  CHECK_THAT(volume(plain), WithinRel(42.0 * 27.0 * height, 1e-9));
  plain.update(3, {{"faces", {rule("regionFaces", {{"seed", top}, {"boundary", {"extrude:2:start"}}})}}, {"distance", 1.0}});
  CHECK(counts(plain, 3) == std::vector<std::size_t>{5});
  CHECK_THAT(volume(plain), WithinRel(42.0 * 27.0 * 21.0, 1e-9));
  plain.update(3, {{"faces", {rule("bodyFaces")}}, {"distance", 1.0}});
  CHECK(counts(plain, 3) == std::vector<std::size_t>{6});
  CHECK_THAT(volume(plain), WithinRel(42.0 * 27.0 * 22.0, 1e-9));
  // A pocket moved by the faces of its feature, whatever their number.
  Document pocketed = block();
  pocketed.add("pocket", {{"face", faceRef(top)}, {"point", at(10.0, 12.5, 20.0)}, {"diameter", 6.0}, {"depth", 4.0}});
  pocketed.add("moveFace", {{"faces", {rule("featureFaces", {{"feature", 3}})}}, {"motion", {{"type", "deltaXyz"}, {"translation", {10.0, 0.0, 0.0}}}}});
  CHECK(counts(pocketed, 4) == std::vector<std::size_t>{2});
  checkPoint(faceCentre(pocketed, "pocket:3:end"), {20.0, 12.5, 16.0}, 1e-6);
  CHECK(contains(refusal([&] { pocketed.add("deleteFace", {{"faces", {rule("featureFaces", {{"feature", 99}})}}}); }),
                 "the rule featureFaces of faces selects nothing"));
}

TEST_CASE("a section given by a rule of curves follows the curves the rule finds") {
  // Two separate loops in one sketch: the chain through one curve is one of them.
  Document document;
  Json loops = emptySketch(datum("XY"));
  addRectangle(loops, 1, 0.0, 0.0, 10.0, 10.0);
  addRectangle(loops, 21, 20.0, 0.0, 30.0, 5.0);
  document.add("sketch", loops);
  const Json seed = {{"type", "sketch"}, {"sketch", 1}, {"entity", 11}};
  document.add("extrude", {{"section", {rule("connectedCurves", {{"seed", seed}})}}, {"end", 5.0}});
  CHECK_THAT(volume(document), WithinRel(500.0, 1e-9));
  CHECK(counts(document, 2) == std::vector<std::size_t>{4});
  CHECK(dependsOnFeature(document, 2, 1));
  // The loop gets a fifth side: the section follows.
  Json wider = emptySketch(datum("XY"));
  wider["entities"] = {point(1, 0.0, 0.0), point(2, 10.0, 0.0), point(3, 14.0, 5.0), point(4, 10.0, 10.0), point(5, 0.0, 10.0),
                       line(11, 1, 2),     line(12, 2, 3),      line(13, 3, 4),      line(14, 4, 5),       line(15, 5, 1)};
  addRectangle(wider, 21, 20.0, 0.0, 30.0, 5.0);
  document.update(1, wider);
  CHECK(errorOf(document, 2).empty());
  CHECK(counts(document, 2) == std::vector<std::size_t>{5});
  CHECK_THAT(volume(document), WithinRel(600.0, 1e-9));
  // Every curve of the feature: both loops, a body each.
  document.update(2, {{"section", {rule("featureCurves", {{"feature", 1}})}}, {"end", 5.0}});
  CHECK(counts(document, 2) == std::vector<std::size_t>{9});
  CHECK(document.bodies().size() == 2);
  // The tangent chain stops at the corners: one side alone is an open section, swept as a sheet.
  document.update(2, {{"sketch", 1}, {"curves", Json::array()}, {"section", {rule("tangentCurves", {{"seed", seed}})}}, {"end", 5.0}});
  CHECK(counts(document, 2) == std::vector<std::size_t>{1});
  CHECK(infoOf(document, 2)["kind"] == "sheet");

  // The edges of a face as a section: the boss follows the face when the block changes.
  Document raised = block();
  raised.add("extrude", {{"section", {rule("faceEdges", {{"face", faceRef(top)}})}}, {"end", 5.0}, {"boolean", "unite"}});
  CHECK(counts(raised, 3) == std::vector<std::size_t>{4});
  const double first = volume(raised);
  CHECK_THAT(first, WithinRel(width * depth * 25.0, 1e-9));
  raised.update(1, rectangle(datum("XY"), 0.0, 0.0, 50.0, depth));
  CHECK(errorOf(raised, 3).empty());
  CHECK_THAT(volume(raised), WithinRel(50.0 * depth * 25.0, 1e-9));
  CHECK(contains(refusal([&] { raised.add("extrude", {{"section", {rule("bodyEdges", {{"body", "77"}})}}, {"end", 5.0}}); }),
                 "selects nothing"));
}

TEST_CASE("a chain of curves in space runs through the curves of other features") {
  // A line, a half circle tangent to it and a line back, each its own feature.
  const auto open = [] {
    Document document;
    document.add("line", {{"points", {at(0.0, 0.0, 0.0), at(10.0, 0.0, 0.0)}}});
    document.add("arc", {{"startPoint", at(10.0, 0.0, 0.0)}, {"midPoint", at(15.0, 5.0, 0.0)}, {"endPoint", at(10.0, 10.0, 0.0)}});
    document.add("line", {{"points", {at(10.0, 10.0, 0.0), at(0.0, 10.0, 0.0)}}});
    return document;
  };
  const auto seedOf = [](const Document& document) {
    return Json{{"type", "curve"}, {"id", 1}, {"edge", infoOf(document, 1)["edges"][0]}};
  };
  Document document = open();
  document.add("extrude", {{"section", {rule("tangentCurves", {{"seed", seedOf(document)}})}}, {"end", 5.0}});
  REQUIRE(errorOf(document, 4).empty());
  CHECK(counts(document, 4) == std::vector<std::size_t>{3});
  CHECK(infoOf(document, 4)["kind"] == "sheet");
  const kernel::ShapeStats sheet = document.solid()->stats();
  CHECK(sheet.valid);
  CHECK(sheet.faces == 3);
  CHECK_THAT(sheet.area, WithinRel(5.0 * (20.0 + 5.0 * pi), 1e-9));
  CHECK(dependsOnFeature(document, 4, 2));
  CHECK(dependsOnFeature(document, 4, 3));

  // A fourth tangent curve added upstream closes the chain: the sheet becomes a solid.
  document.add("arc", {{"startPoint", at(0.0, 10.0, 0.0)}, {"midPoint", at(-5.0, 5.0, 0.0)}, {"endPoint", at(0.0, 0.0, 0.0)}});
  document.reorder(5, 4, false);
  REQUIRE(errorOf(document, 4).empty());
  CHECK(counts(document, 4) == std::vector<std::size_t>{4});
  CHECK(infoOf(document, 4)["kind"] != "sheet");
  const kernel::ShapeStats solid = document.solid()->stats();
  CHECK(solid.valid);
  CHECK(solid.faces == 6);
  CHECK(solid.edges == 12);
  CHECK_THAT(solid.volume, WithinRel(5.0 * (100.0 + 25.0 * pi), 1e-9));
  CHECK(dependsOnFeature(document, 4, 5));

  // A straight side closes it with two corners: the tangent chain stops there, the connected one does not.
  Document cornered = open();
  cornered.add("line", {{"points", {at(0.0, 10.0, 0.0), at(0.0, 0.0, 0.0)}}});
  cornered.add("extrude", {{"section", {rule("tangentCurves", {{"seed", seedOf(cornered)}})}}, {"end", 5.0}});
  REQUIRE(errorOf(cornered, 5).empty());
  CHECK(counts(cornered, 5) == std::vector<std::size_t>{3});
  CHECK(!dependsOnFeature(cornered, 5, 4));
  cornered.update(5, {{"section", {rule("connectedCurves", {{"seed", seedOf(cornered)}})}}, {"end", 5.0}});
  REQUIRE(errorOf(cornered, 5).empty());
  CHECK(counts(cornered, 5) == std::vector<std::size_t>{4});
  const kernel::ShapeStats closed = cornered.solid()->stats();
  CHECK(closed.valid);
  CHECK(closed.faces == 6);
  CHECK_THAT(closed.volume, WithinRel(5.0 * (100.0 + 12.5 * pi), 1e-9));
  CHECK(dependsOnFeature(cornered, 5, 4));
}
