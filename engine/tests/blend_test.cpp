// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "wireframe_support.hpp"

using namespace support;

namespace {

const std::string topRightEdge = "edge(extrude:2:end|extrude:2:side:12)";
const std::string blendFace = "fillet:3:" + topRightEdge;

double blendCut(double radius, double length) { return (1.0 - pi / 4.0) * radius * radius * length; }

// The radii a blend along the top right edge of the block has at its two ends, smaller first.
std::array<double, 2> endRadii(const Document& document) {
  std::vector<double> radii;
  const kernel::Solid& solid = bodyOf(document, "2");
  for (const char* side : {"extrude:2:side:11", "extrude:2:side:13"}) {
    // The one edge between the blend and that side.
    std::uint32_t edge = 0;
    const auto names = solid.edgeNames();
    for (std::uint32_t id = 1; id <= names.size(); ++id) {
      if (contains(names[id - 1], blendFace) && contains(names[id - 1], side)) {
        CHECK(edge == 0);
        edge = id;
      }
    }
    REQUIRE(edge != 0);
    // The section a blend ends on runs from one face to the other, a radius away from the corner on each.
    const auto section = solid.edgeGeometry(edge);
    radii.push_back(std::hypot(section.start[0] - section.end[0], section.start[1] - section.end[1], section.start[2] - section.end[2]) / std::numbers::sqrt2);
  }
  std::sort(radii.begin(), radii.end());
  return {radii[0], radii[1]};
}

}  // namespace

TEST_CASE("the radius of a blend varies along its edge through the radii given at points of it") {
  Document document = block();
  document.add("edgeBlend", {{"edges", {topRightEdge}}, {"radius", 2.0},
                             {"points", {{{"edge", topRightEdge}, {"percent", 0.0}, {"radius", 2.0}}, {{"edge", topRightEdge}, {"percent", 100.0}, {"radius", 4.0}}}}});
  CHECK(document.solid()->stats().valid);
  CHECK(document.solid()->stats().faces == 7);
  CHECK_THAT(endRadii(document)[0], WithinRel(2.0, 1e-6));
  CHECK_THAT(endRadii(document)[1], WithinRel(4.0, 1e-6));
  const double varied = volume(document);
  CHECK(varied < blockVolume - blendCut(2.0, depth));
  CHECK(varied > blockVolume - blendCut(4.0, depth));
  CHECK(hasFace(document, blendFace));
  // Undone and redone, reopened from its file: the same blend.
  const Json with = document.state()["features"];
  document.undo();
  CHECK(document.solid()->stats().faces == 6);
  document.redo();
  CHECK(document.state()["features"] == with);
  CHECK_THAT(volume(document), WithinRel(varied, 1e-12));
  checkSound(document);

  // Only one end is given: the other keeps the radius of the set.
  document.update(3, {{"edges", {topRightEdge}}, {"radius", 3.0}, {"points", {{{"edge", topRightEdge}, {"percent", 100.0}, {"radius", 1.0}}}}});
  CHECK_THAT(endRadii(document)[0], WithinRel(1.0, 1e-6));
  CHECK_THAT(endRadii(document)[1], WithinRel(3.0, 1e-6));
  // A point in the middle makes the blend swell there: more is removed than by the ends alone.
  document.update(3, {{"edges", {topRightEdge}}, {"radius", 2.0}});
  CHECK_THAT(volume(document), WithinRel(blockVolume - blendCut(2.0, depth), 1e-9));
  document.addExpression({"bulge", "5", "length"});
  document.update(3, {{"edges", {topRightEdge}}, {"radius", 2.0}, {"points", {{{"edge", topRightEdge}, {"percent", 50.0}, {"radius", "bulge"}}}}});
  CHECK(document.solid()->stats().valid);
  CHECK_THAT(endRadii(document)[0], WithinRel(2.0, 1e-6));
  CHECK_THAT(endRadii(document)[1], WithinRel(2.0, 1e-6));
  const double swollen = volume(document);
  CHECK(swollen < blockVolume - blendCut(2.0, depth) - 1.0);
  CHECK(swollen > blockVolume - blendCut(5.0, depth));
  document.updateExpression("bulge", "3", "");
  CHECK(volume(document) > swollen);
  // The block is lengthened: the blend follows its edge.
  document.update(2, {{"sketch", 1}, {"end", 30.0}});
  CHECK(errorOf(document, 3).empty());
  CHECK_THAT(endRadii(document)[0], WithinRel(2.0, 1e-6));
  checkSound(document);

  CHECK(contains(refusal([&] { document.update(3, {{"edges", {topRightEdge}}, {"radius", 2.0},
                                                   {"points", {{{"edge", "edge(extrude:2:end|extrude:2:side:14)"}, {"percent", 50.0}, {"radius", 3.0}}}}}); }),
                 "a radius point lies on an edge of its own set"));
  CHECK(contains(refusal([&] { document.update(3, {{"edges", {topRightEdge}}, {"radius", 2.0},
                                                   {"points", {{{"edge", topRightEdge}, {"percent", 150.0}, {"radius", 3.0}}}}}); }),
                 "between the ends of its edge"));
  CHECK(contains(refusal([&] { document.update(3, {{"edges", {topRightEdge}}, {"radius", 2.0},
                                                   {"points", {{{"edge", topRightEdge}, {"percent", 50.0}, {"radius", 0.0}}}}}); }),
                 "strictly positive radius"));
}

TEST_CASE("one blend or one chamfer takes edges of several bodies") {
  Document document = block();
  document.add("patternGeometry", {{"layout", "linear"}, {"direction1", {{"direction", axisDatum("X")}, {"count", 2}, {"pitch", 60.0}}}});
  const std::string copy = "edge(patternGeometry:3:1,0:extrude:2:end|patternGeometry:3:1,0:extrude:2:side:12)";
  document.add("edgeBlend", {{"edges", {topRightEdge, copy}}, {"radius", 3.0}});
  CHECK_THAT(volume(document, "2"), WithinRel(blockVolume - blendCut(3.0, depth), 1e-9));
  CHECK_THAT(volume(document, "3:1,0"), WithinRel(blockVolume - blendCut(3.0, depth), 1e-9));
  CHECK(infoOf(document, 4)["targets"] == Json::array({"2", "3:1,0"}));
  CHECK(infoOf(document, 4)["edges"].size() == 2);
  checkSound(document);
  // A radius one of them cannot take leaves both as they were; one wider than both faces of the edge
  // cannot roll onto either.
  document.update(2, {{"sketch", 1}, {"end", 20.0}});
  CHECK(!refusal([&] { document.update(4, {{"edges", {topRightEdge, copy}}, {"radius", 45.0}}); }).empty());
  CHECK_THAT(volume(document, "2"), WithinRel(blockVolume - blendCut(3.0, depth), 1e-9));

  const std::string left = "edge(extrude:2:end|extrude:2:side:14)";
  const std::string leftCopy = "edge(patternGeometry:3:1,0:extrude:2:end|patternGeometry:3:1,0:extrude:2:side:14)";
  document.add("chamfer", {{"edges", {left, leftCopy}}, {"distance", 2.0}});
  CHECK_THAT(volume(document, "2"), WithinRel(blockVolume - blendCut(3.0, depth) - 50.0, 1e-9));
  CHECK_THAT(volume(document, "3:1,0"), WithinRel(blockVolume - blendCut(3.0, depth) - 50.0, 1e-9));
  CHECK(infoOf(document, 5)["targets"] == Json::array({"2", "3:1,0"}));
  checkSound(document);
  CHECK(contains(refusal([&] { document.add("chamfer", {{"edges", {"edge(nothing|at all)"}}, {"distance", 1.0}}); }), "no longer exists"));

  // Split in two, both halves have an edge of the same name: the body must be said.
  Document halves = block();
  halves.add("datumPlane", {{"type", "yczc"}, {"distance", 20.0}});
  halves.add("splitBody", {{"plane", featureRef(3)}});
  REQUIRE(halves.bodies().size() == 2);
  const std::string shared = "edge(extrude:2:end|split:4:cut)";
  CHECK(contains(refusal([&] { halves.add("edgeBlend", {{"edges", {shared}}, {"radius", 2.0}}); }), "several bodies have an edge named"));
  halves.add("edgeBlend", {{"edges", {shared}}, {"radius", 2.0}, {"body", "4"}});
  CHECK_THAT(volume(halves, "4"), WithinRel(blockVolume / 2.0 - blendCut(2.0, depth), 1e-9));
  CHECK_THAT(volume(halves, "2"), WithinRel(blockVolume / 2.0, 1e-9));
  checkSound(halves);
}
