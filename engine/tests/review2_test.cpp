// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "wireframe_support.hpp"

// The findings of the counter-review of 2026-10-14 that concern one part: the
// names of the holes of a hole feature, and what dialogs ask of the engine.

using namespace support;

namespace {

const char* const top = "extrude:2:end";

Json rule(const char* name, Json more = Json::object()) {
  more["type"] = "rule";
  more["rule"] = name;
  return more;
}

// Where the axis of a hole is: the middle of its wall, whose height a chamfer changes.
void checkAxis(const Document& document, const std::string& wall, double x, double y) {
  const auto centre = faceCentre(document, wall);
  CHECK_THAT(centre[0], WithinAbs(x, 1e-6));
  CHECK_THAT(centre[1], WithinAbs(y, 1e-6));
}

Json drilled(Json points) {
  return {{"points", std::move(points)}, {"diameter", 4.0}, {"depthLimit", "throughBody"}, {"direction", "normalToFace"}};
}

}  // namespace

TEST_CASE("B1: a point taken out of the middle of a hole never hands its name to another hole") {
  Document document = block();
  document.add("hole", drilled({at(8.0, 8.0, 20.0), at(20.0, 8.0, 20.0), at(32.0, 8.0, 20.0)}));
  checkAxis(document, "hole:3:p2:wall", 20.0, 8.0);
  document.add("chamfer", {{"edges", {"edge(extrude:2:end|hole:3:p2:wall)"}}, {"distance", 0.5}});
  REQUIRE(errorOf(document, 4).empty());
  const double whole = volume(document);

  // The middle point goes: its hole is gone, and the chamfer that was on it says so.
  document.update(3, drilled({at(8.0, 8.0, 20.0), at(32.0, 8.0, 20.0)}));
  CHECK(errorOf(document, 3).empty());
  CHECK(contains(errorOf(document, 4), "no longer exists"));
  CHECK(!hasFace(document, "hole:3:p2:wall"));
  checkAxis(document, "hole:3:p1:wall", 8.0, 8.0);
  checkAxis(document, "hole:3:p3:wall", 32.0, 8.0);

  // A point added afterwards gets a name no point ever had: the chamfer stays lost.
  document.update(3, drilled({at(8.0, 8.0, 20.0), at(32.0, 8.0, 20.0), at(20.0, 16.0, 20.0)}));
  CHECK(contains(errorOf(document, 4), "no longer exists"));
  checkAxis(document, "hole:3:p4:wall", 20.0, 16.0);

  // Undone twice, the three holes and the chamfer are back as they were.
  document.undo();
  document.undo();
  CHECK(errorOf(document, 4).empty());
  CHECK_THAT(volume(document), WithinRel(whole, 1e-12));

  // A point moved in place keeps its name, and what was built on its hole follows it.
  document.update(3, drilled({at(8.0, 8.0, 20.0), at(20.0, 14.0, 20.0), at(32.0, 8.0, 20.0)}));
  CHECK(errorOf(document, 4).empty());
  checkAxis(document, "hole:3:p2:wall", 20.0, 14.0);
  CHECK_THAT(volume(document), WithinRel(whole, 1e-9));

  // The order of the list does not name the holes either.
  document.update(3, drilled({at(32.0, 8.0, 20.0), at(20.0, 14.0, 20.0), at(8.0, 8.0, 20.0)}));
  CHECK(errorOf(document, 4).empty());
  checkAxis(document, "hole:3:p1:wall", 8.0, 8.0);
  checkAxis(document, "hole:3:p3:wall", 32.0, 8.0);

  // Saved and opened again, the names are the same.
  Document again = Document::load(document.save());
  CHECK(errorOf(again, 4).empty());
  checkAxis(again, "hole:3:p2:wall", 20.0, 14.0);
  again.update(3, drilled({at(32.0, 8.0, 20.0), at(8.0, 8.0, 20.0)}));
  CHECK(contains(errorOf(again, 4), "no longer exists"));
  checkSound(again);
}

TEST_CASE("B1: a hole written before its points had keys keeps its names, and loses none silently afterwards") {
  Document document = block();
  document.add("hole", drilled({at(8.0, 8.0, 20.0), at(20.0, 8.0, 20.0), at(32.0, 8.0, 20.0)}));
  document.add("chamfer", {{"edges", {"edge(extrude:2:end|hole:3:p3:wall)"}}, {"distance", 0.5}});
  // The file as an earlier version wrote it: no key stored.
  Json file = Json::parse(document.save());
  for (Json& feature : file["features"]) {
    feature["params"].erase("pointKeys");
    feature["params"].erase("keySketch");
  }
  Document old = Document::load(file.dump());
  CHECK(errorOf(old, 4).empty());
  checkAxis(old, "hole:3:p3:wall", 32.0, 8.0);
  old.update(3, drilled({at(8.0, 8.0, 20.0), at(32.0, 8.0, 20.0)}));
  CHECK(errorOf(old, 4).empty());
  checkAxis(old, "hole:3:p3:wall", 32.0, 8.0);
  CHECK(!hasFace(old, "hole:3:p2:wall"));
}

TEST_CASE("M8: a second sketch given to a hole renames none of the holes it had") {
  Document document = block();
  document.add("sketch", points(faceRef(top), {{10.0, 10.0}, {20.0, 10.0}}));
  document.add("sketch", points(faceRef(top), {{30.0, 15.0}}));
  document.add("hole", {{"points", {rule("sketchPoints", {{"sketch", 3}})}}, {"diameter", 4.0}, {"depthLimit", "throughBody"}});
  REQUIRE(hasFace(document, "hole:5:1:wall"));
  document.add("chamfer", {{"edges", {"edge(extrude:2:end|hole:5:1:wall)"}}, {"distance", 0.5}});
  REQUIRE(errorOf(document, 6).empty());

  document.update(5, {{"points", {rule("sketchPoints", {{"sketch", 3}}), rule("sketchPoints", {{"sketch", 4}})}},
                      {"diameter", 4.0},
                      {"depthLimit", "throughBody"},
                      {"direction", "normalToFace"}});
  CHECK(errorOf(document, 5).empty());
  CHECK(errorOf(document, 6).empty());
  checkAxis(document, "hole:5:1:wall", 10.0, 10.0);
  checkAxis(document, "hole:5:2:wall", 20.0, 10.0);
  checkAxis(document, "hole:5:s4.1:wall", 30.0, 15.0);

  // Given in the other order, or with the first sketch gone and back, the names hold.
  document.update(5, {{"points", {rule("sketchPoints", {{"sketch", 4}}), rule("sketchPoints", {{"sketch", 3}})}},
                      {"diameter", 4.0},
                      {"depthLimit", "throughBody"},
                      {"direction", "normalToFace"}});
  CHECK(errorOf(document, 6).empty());
  checkAxis(document, "hole:5:s4.1:wall", 30.0, 15.0);
  document.update(5, {{"points", {rule("sketchPoints", {{"sketch", 4}})}}, {"diameter", 4.0}, {"depthLimit", "throughBody"}});
  CHECK(contains(errorOf(document, 6), "no longer exists"));
  CHECK(hasFace(document, "hole:5:s4.1:wall"));
  document.update(5, {{"points", {rule("sketchPoints", {{"sketch", 4}}), rule("sketchPoints", {{"sketch", 3}})}},
                      {"diameter", 4.0},
                      {"depthLimit", "throughBody"},
                      {"direction", "normalToFace"}});
  CHECK(errorOf(document, 6).empty());
  checkAxis(document, "hole:5:1:wall", 10.0, 10.0);
  checkSound(document);

  // A hole made on its `sketch`, as the first documents did, then given points of two.
  Document early = block();
  early.add("sketch", points(faceRef(top), {{10.0, 10.0}}));
  early.add("sketch", points(faceRef(top), {{30.0, 15.0}}));
  early.add("hole", {{"sketch", 3}, {"diameter", 4.0}, {"depthLimit", "throughBody"}});
  REQUIRE(hasFace(early, "hole:5:1:wall"));
  early.update(5, {{"points", {rule("sketchPoints", {{"sketch", 4}}), rule("sketchPoints", {{"sketch", 3}})}},
                   {"diameter", 4.0},
                   {"depthLimit", "throughBody"},
                   {"direction", "normalToFace"}});
  checkAxis(early, "hole:5:1:wall", 10.0, 10.0);
  checkAxis(early, "hole:5:s4.1:wall", 30.0, 15.0);
}

TEST_CASE("m4: a point given twice to a hole, by a rule and by its place, is drilled once") {
  Document document = block();
  document.add("sketch", points(faceRef(top), {{10.0, 10.0}}));
  document.add("hole", drilled({rule("sketchPoints", {{"sketch", 3}}), at(10.0, 10.0, 20.0), at(30.0, 10.0, 20.0)}));
  CHECK(errorOf(document, 4).empty());
  CHECK_THAT(volume(document), WithinRel(blockVolume - 2.0 * 4.0 * pi * height, 1e-9));
  CHECK(hasFace(document, "hole:4:s3.1:wall"));
  CHECK(!hasFace(document, "hole:4:p2:wall"));
  CHECK(hasFace(document, "hole:4:p3:wall"));
}

TEST_CASE("the work coordinate system is turned about its axes as they were: X, then Y, then Z") {
  Document document = block();
  document.setWcs({{"rotation", {90.0, 90.0, 0.0}}});
  Json wcs = document.state()["wcs"];
  // About X: Y goes to Z. Then about the Y of before, not about the Y that has just moved: X goes to -Z.
  checkPoint(triple(wcs["x"]), {0.0, 0.0, -1.0}, 1e-12);
  checkPoint(triple(wcs["y"]), {1.0, 0.0, 0.0}, 1e-12);
  checkPoint(triple(wcs["normal"]), {0.0, -1.0, 0.0}, 1e-12);
  // The translation of the same call is along the axes as they were too.
  document.setWcs({{"absolute", true}});
  document.setWcs({{"rotation", {0.0, 0.0, 90.0}}});
  document.setWcs({{"translation", {10.0, 0.0, 0.0}}, {"rotation", {90.0, 0.0, 0.0}}});
  wcs = document.state()["wcs"];
  checkPoint(triple(wcs["origin"]), {0.0, 10.0, 0.0}, 1e-12);
  checkPoint(triple(wcs["x"]), {0.0, 1.0, 0.0}, 1e-12);
  checkPoint(triple(wcs["y"]), {0.0, 0.0, 1.0}, 1e-12);
  checkPoint(triple(wcs["normal"]), {1.0, 0.0, 0.0}, 1e-12);
}

TEST_CASE("a dialog asks where a point, an axis or a plane is without making a feature") {
  Document document = block();
  const std::size_t features = document.state()["features"].size();
  checkPoint(triple(document.evaluate("point", {{"point", at(1.0, 2.0, 3.0)}})["point"]), {1.0, 2.0, 3.0}, 1e-12);
  const std::string edge = "edge(extrude:2:end|extrude:2:side:11)";
  const Json middle = document.evaluate("point", {{"feature", {{"type", "onCurve"}, {"curve", {{"type", "edge"}, {"name", edge}}}}}});
  checkPoint(triple(middle["point"]), {width / 2.0, 0.0, height}, 1e-9);
  const Json between = document.evaluate("point", {{"feature", {{"type", "between"}, {"point", at(0.0, 0.0, 0.0)}, {"point2", at(10.0, 20.0, 30.0)}, {"percent", 25.0}}}});
  checkPoint(triple(between["point"]), {2.5, 5.0, 7.5}, 1e-12);

  const Json axis = document.evaluate("axis", {{"axis", {{"type", "edge"}, {"name", edge}}}});
  CHECK_THAT(std::abs(axis["direction"][0].get<double>()), WithinAbs(1.0, 1e-12));
  CHECK_THAT(axis["point"][2].get<double>(), WithinAbs(height, 1e-12));
  checkPoint(triple(document.evaluate("axis", {{"axis", datum("Z")}})["direction"]), {0.0, 0.0, 1.0}, 1e-12);

  const Json plane = document.evaluate("plane", {{"plane", faceRef(top)}});
  checkPoint(triple(plane["normal"]), {0.0, 0.0, 1.0}, 1e-12);
  CHECK_THAT(plane["origin"][2].get<double>(), WithinAbs(height, 1e-12));
  const Json offset = document.evaluate("plane", {{"feature", {{"type", "atDistance"}, {"plane", datum("XY")}, {"distance", 7.0}}}});
  CHECK_THAT(offset["origin"][2].get<double>(), WithinAbs(7.0, 1e-12));

  // Nothing was added, and what cannot be evaluated says why.
  CHECK(document.state()["features"].size() == features);
  CHECK(contains(refusal([&] { document.evaluate("point", {{"point", {{"type", "vertex"}, {"name", "nowhere"}}}}); }), "no longer exists"));
}
