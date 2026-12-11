// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "modeling_support.hpp"

using namespace support;

namespace {

// The corners of the block: x is 0 or 40 (sides 14 and 12), y 0 or 25 (sides 11 and 13), z 0 or 20 (start and end).
// A vertex is named by its faces, in the order of their names.
Json corner(const char* level, const char* alongX, const char* alongY) {
  std::vector<std::string> faces = {std::string("extrude:2:") + level, std::string("extrude:2:side:") + alongX,
                                    std::string("extrude:2:side:") + alongY};
  std::sort(faces.begin(), faces.end());
  return {{"type", "vertex"}, {"name", "vertex(" + faces[0] + "|" + faces[1] + "|" + faces[2] + ")"}};
}

Json embedded(const char* kind, Json params) { return {{"type", "embedded"}, {"kind", kind}, {"params", std::move(params)}}; }

// A vector from one point to another, built in place.
Json vectorThrough(Json from, Json to) {
  return embedded("datumAxis", {{"type", "twoPoints"}, {"points", Json::array({std::move(from), std::move(to)})}});
}

// A section on XZ at 50 to 54 along X and 0 to 10 along Z: about the edge of the block at x = 40, y = 0, a ring
// of radii 10 and 14 and of height 10.
void addRingSection(Document& document) { document.add("sketch", rectangle(datum("XZ"), 50.0, 0.0, 54.0, 10.0)); }

double ring(double inner, double outer, double tall) { return pi * (outer * outer - inner * inner) * tall; }

}  // namespace

TEST_CASE("a revolution turns about a vector built in place through two vertices, and follows them") {
  Document document = block();
  addRingSection(document);
  const Json axis = vectorThrough(corner("start", "12", "11"), corner("end", "12", "11"));
  document.add("revolve", {{"sketch", 3}, {"axis", axis}, {"boolean", "none"}});
  REQUIRE(errorOf(document, 4).empty());
  CHECK_THAT(volume(document, "4"), WithinRel(ring(10.0, 14.0, 10.0), 1e-6));

  // What the object came to is reported for display, and it is no feature of the history.
  const Json info = infoOf(document, 4);
  REQUIRE(info["embedded"].size() == 1);
  CHECK(info["embedded"][0]["kind"] == "datumAxis");
  CHECK(info["embedded"][0]["of"] == "the axis of the revolution");
  checkPoint(info["embedded"][0]["axis"]["point"].get<std::array<double, 3>>(), {40.0, 0.0, 0.0});
  checkPoint(info["embedded"][0]["axis"]["direction"].get<std::array<double, 3>>(), {0.0, 0.0, 1.0});
  CHECK(document.state()["features"].size() == 4);

  // A wider block carries the edge, and so the axis, 5 further along X.
  document.update(1, rectangle(datum("XY"), 0.0, 0.0, 45.0, depth));
  REQUIRE(errorOf(document, 4).empty());
  CHECK_THAT(volume(document, "4"), WithinRel(ring(5.0, 9.0, 10.0), 1e-6));
  checkSound(document);

  // The definition is saved inside the revolution and read back with it.
  const Document reread = Document::load(document.save());
  CHECK_THAT(volume(reread, "4"), WithinRel(ring(5.0, 9.0, 10.0), 1e-6));
  CHECK(errorOf(reread, 4).empty());
}

TEST_CASE("embedded objects nest: a vector through two points built in place from other points") {
  Document document = block();
  addRingSection(document);
  // Half-way up the edge at x = 40, y = 0, and 5 above its top end.
  const Json middle = embedded("point", {{"type", "between"}, {"point", corner("start", "12", "11")}, {"point2", corner("end", "12", "11")}});
  const Json above = embedded("point", {{"type", "existing"}, {"point", corner("end", "12", "11")}, {"offset", {0.0, 0.0, 5.0}}});
  // Three levels: the direction of a point-and-direction axis is itself a vector through two embedded points.
  const Json axis = embedded("datumAxis", {{"type", "pointAndDirection"}, {"point", middle}, {"direction", vectorThrough(middle, above)}});
  document.add("revolve", {{"sketch", 3}, {"axis", axis}, {"boolean", "none"}});
  REQUIRE(errorOf(document, 4).empty());
  CHECK_THAT(volume(document, "4"), WithinRel(ring(10.0, 14.0, 10.0), 1e-6));
  const Json info = infoOf(document, 4);
  REQUIRE(info["embedded"].size() == 1);
  checkPoint(info["embedded"][0]["axis"]["point"].get<std::array<double, 3>>(), {40.0, 0.0, 10.0});
  // The objects inside it are reported inside it, in the order they were resolved.
  CHECK(info["embedded"][0]["embedded"].size() == 2);

  // Lower and narrower: both inner points follow the block.
  document.update(1, rectangle(datum("XY"), 0.0, 0.0, 44.0, depth));
  document.update(2, {{"sketch", 1}, {"end", 8.0}});
  REQUIRE(errorOf(document, 4).empty());
  CHECK_THAT(volume(document, "4"), WithinRel(ring(6.0, 10.0, 10.0), 1e-6));
  checkSound(document);
}

TEST_CASE("an extrusion goes along a vector built in place") {
  Document document = block();
  // A square far from the block, extruded 10 along the diagonal of its side 11: from (0, 0, 0) to (40, 0, 20).
  document.add("sketch", rectangle(datum("XY"), 100.0, 100.0, 110.0, 110.0));
  const Json slant = vectorThrough(corner("start", "14", "11"), corner("end", "12", "11"));
  document.add("extrude", {{"sketch", 3}, {"end", 10.0}, {"direction", slant}, {"boolean", "none"}});
  REQUIRE(errorOf(document, 4).empty());
  // A prism leaning along (2, 0, 1) / sqrt(5), 10 long: its height is 10 / sqrt(5).
  checkPoint(faceCentre(bodyOf(document, "4"), "extrude:4:end"), {105.0 + 20.0 / std::sqrt(5.0), 105.0, 10.0 / std::sqrt(5.0)});
  CHECK_THAT(volume(document, "4"), WithinRel(100.0 * 10.0 / std::sqrt(5.0), 1e-6));
  checkSound(document);
}

TEST_CASE("a hole stands at a point built in place, and follows it") {
  Document document = block();
  // Half-way across the top face, on its diagonal.
  const Json centre = embedded("point", {{"type", "between"}, {"point", corner("end", "14", "11")}, {"point2", corner("end", "12", "13")}});
  document.add("hole", {{"points", Json::array({centre})}, {"diameter", 4.0}, {"depthLimit", "throughBody"}, {"direction", "normalToFace"}});
  REQUIRE(errorOf(document, 3).empty());
  CHECK_THAT(volume(document, "2"), WithinRel(blockVolume - pi * 4.0 * height, 1e-6));
  CHECK_THAT(faceCentre(document, "hole:3:p1:wall")[0], WithinAbs(20.0, 1e-6));
  CHECK_THAT(faceCentre(document, "hole:3:p1:wall")[1], WithinAbs(12.5, 1e-6));

  // A narrower block moves the hole with the middle of its top face.
  document.update(1, rectangle(datum("XY"), 0.0, 0.0, 30.0, depth));
  REQUIRE(errorOf(document, 3).empty());
  CHECK_THAT(faceCentre(document, "hole:3:p1:wall")[0], WithinAbs(15.0, 1e-6));
  CHECK_THAT(volume(document, "2"), WithinRel(30.0 * depth * height - pi * 4.0 * height, 1e-6));
  checkSound(document);
}

TEST_CASE("a sketch is drawn on a plane built in place, offset from a face, and follows it") {
  Document document = block();
  const Json plane = embedded("datumPlane", {{"type", "atDistance"}, {"plane", faceRef("extrude:2:end")}, {"distance", 5.0}});
  document.add("sketch", circle(plane, 10.0, 10.0, 3.0));
  document.add("extrude", {{"sketch", 3}, {"end", 10.0}, {"boolean", "none"}});
  REQUIRE(errorOf(document, 4).empty());
  CHECK_THAT(volume(document, "4"), WithinRel(pi * 9.0 * 10.0, 1e-6));
  CHECK_THAT(faceCentre(bodyOf(document, "4"), "extrude:4:start")[2], WithinAbs(25.0, 1e-6));
  document.update(2, {{"sketch", 1}, {"end", 30.0}});
  REQUIRE(errorOf(document, 4).empty());
  CHECK_THAT(faceCentre(bodyOf(document, "4"), "extrude:4:start")[2], WithinAbs(35.0, 1e-6));
  checkSound(document);
}

TEST_CASE("an embedded object that cannot be resolved fails its feature with a clear error") {
  Document document = block();
  addRingSection(document);
  document.add("point", {{"at", {40.0, 0.0, 0.0}}});
  const Json axis = vectorThrough(featureRef(4), corner("end", "12", "11"));
  document.add("revolve", {{"sketch", 3}, {"axis", axis}, {"boolean", "none"}});
  REQUIRE(errorOf(document, 5).empty());
  CHECK_THAT(volume(document, "5"), WithinRel(ring(10.0, 14.0, 10.0), 1e-6));
  CHECK(document.state()["features"][4]["info"]["embedded"].size() == 1);

  // Without the point it was built from, the vector fails the revolution as a lost reference does.
  document.setSuppressed(4, true);
  const std::string error = errorOf(document, 5);
  CHECK(contains(error, "the axis of the revolution, an embedded vector: "));
  CHECK(contains(error, "missing or suppressed"));
  document.setSuppressed(4, false);
  CHECK(errorOf(document, 5).empty());

  // A vertex of a side the block does not have.
  const Json lost = vectorThrough(corner("start", "12", "11"), corner("end", "12", "99"));
  CHECK(contains(refusal([&] { document.add("revolve", {{"sketch", 3}, {"axis", lost}, {"boolean", "none"}}); }), "side:99"));
  // A plane gives an axis, its normal, but never a point; and the kinds are those of the datum features.
  const Json plane = embedded("datumPlane", {{"type", "xcyc"}});
  CHECK(contains(refusal([&] { document.add("hole", {{"points", Json::array({plane})}, {"diameter", 4.0}, {"depthLimit", "throughBody"}}); }),
                 "is an embedded plane, which does not give a point"));
  CHECK(contains(refusal([&] { document.add("revolve", {{"sketch", 3}, {"axis", embedded("sphere", Json::object())}}); }),
                 "unknown kind of embedded object"));
  CHECK(document.state()["features"].size() == 5);
}

TEST_CASE("counter-review: an embedded object is a dependency, reported once, and leaves no id behind") {
  Document document = block();
  addRingSection(document);
  const Json axis = vectorThrough(corner("start", "12", "11"), corner("end", "12", "11"));
  document.add("revolve", {{"sketch", 3}, {"axis", axis}, {"boolean", "none"}});
  REQUIRE(errorOf(document, 4).empty());
  const Json needs = document.state()["features"][3]["dependsOn"];
  CHECK(std::find(needs.begin(), needs.end(), Json(2)) != needs.end());
  // The revolution cannot be moved above the extrusion whose vertices its axis goes through.
  CHECK_FALSE(refusal([&] { document.reorder(4, 2, false); }).empty());
  CHECK(infoOf(document, 4)["embedded"].size() == 1);
  // The temporary id is gone once the reference is resolved.
  CHECK_FALSE(refusal([&] { (void)document.evaluate("point", {{"point", featureRef(0xFFFF0000U)}}); }).empty());
  // An embedded object is evaluated as any reference is.
  const Json evaluated = document.evaluate("axis", {{"axis", axis}});
  checkPoint(evaluated["point"].get<std::array<double, 3>>(), {40.0, 0.0, 0.0});

  // A hole, a sketch and an extrusion each report their one object once.
  const Json centre = embedded("point", {{"type", "between"}, {"point", corner("end", "14", "11")}, {"point2", corner("end", "12", "13")}});
  const auto hole = document.add("hole", {{"points", Json::array({centre})}, {"diameter", 4.0}, {"depthLimit", "throughBody"}, {"direction", "normalToFace"}});
  REQUIRE(errorOf(document, hole).empty());
  CHECK(infoOf(document, hole)["embedded"].size() == 1);
  const Json plane = embedded("datumPlane", {{"type", "atDistance"}, {"plane", faceRef("extrude:2:end")}, {"distance", 5.0}});
  const auto sketch = document.add("sketch", circle(plane, 10.0, 10.0, 3.0));
  REQUIRE(errorOf(document, sketch).empty());
  CHECK(infoOf(document, sketch)["embedded"].size() == 1);
}

TEST_CASE("counter-review: embedded objects follow expressions, are mirrored with their feature, and nest to a limit") {
  Document document = block();
  document.addExpression({"lift", "5", "length"});
  const Json plane = embedded("datumPlane", {{"type", "atDistance"}, {"plane", faceRef("extrude:2:end")}, {"distance", "lift"}});
  document.add("sketch", circle(plane, 10.0, 10.0, 3.0));
  document.add("extrude", {{"sketch", 3}, {"end", 10.0}, {"boolean", "none"}});
  CHECK_THAT(faceCentre(bodyOf(document, "4"), "extrude:4:start")[2], WithinAbs(25.0, 1e-6));
  document.updateExpression("lift", "8", "length");
  CHECK_THAT(faceCentre(bodyOf(document, "4"), "extrude:4:start")[2], WithinAbs(28.0, 1e-6));

  // A hole at a point built in place is mirrored as any hole.
  Document drilled = block();
  drilled.add("point", {{"at", {0.0, 0.0, 20.0}}});
  const Json centre = embedded("point", {{"type", "existing"}, {"point", featureRef(3)}, {"offset", {8.0, 8.0, 0.0}}});
  drilled.add("hole", {{"points", Json::array({centre})}, {"diameter", 4.0}, {"depthLimit", "throughBody"}, {"direction", "normalToFace"}});
  drilled.add("datumPlane", {{"type", "yczc"}, {"distance", 20.0}});
  drilled.add("mirrorFeature", {{"features", {4}}, {"plane", featureRef(5)}});
  REQUIRE(errorOf(drilled, 6).empty());
  CHECK_THAT(volume(drilled), WithinRel(blockVolume - 2.0 * pi * 4.0 * height, 1e-6));
  checkSound(drilled);

  // A plane through a vector built in place stands normal to it, as through a datum axis.
  const Json upright = vectorThrough(corner("start", "12", "11"), corner("end", "12", "11"));
  const auto across = drilled.add("datumPlane", {{"type", "throughObject"}, {"object", upright}});
  REQUIRE(errorOf(drilled, across).empty());
  checkPoint(infoOf(drilled, across)["frame"]["normal"].get<std::array<double, 3>>(), {0.0, 0.0, 1.0});

  // Sixteen points one inside the other are taken; a seventeenth is refused by name.
  const auto nested = [](int levels) {
    Json at = {{"type", "point"}, {"at", {0.0, 0.0, 0.0}}};
    for (int level = 0; level < levels; ++level) {
      at = embedded("point", {{"type", "existing"}, {"point", at}, {"offset", {0.0, 0.0, 1.0}}});
    }
    return at;
  };
  const auto deep = drilled.add("point", {{"type", "existing"}, {"point", nested(15)}, {"offset", {0.0, 0.0, 1.0}}});
  REQUIRE(errorOf(drilled, deep).empty());
  checkPoint(drilled.evaluate("point", {{"point", featureRef(deep)}})["point"].get<std::array<double, 3>>(), {0.0, 0.0, 16.0});
  CHECK(contains(refusal([&] { drilled.add("point", {{"type", "existing"}, {"point", nested(17)}}); }), "nested too deep"));
}

TEST_CASE("counter-review: a coordinate system is offset from one built in place") {
  Document document;
  const Json base = embedded("datumCsys", {{"translation", {5.0, 6.0, 7.0}}});
  const auto id = document.add("datumCsys", {{"reference", base}, {"translation", {1.0, 0.0, 0.0}}});
  REQUIRE(errorOf(document, id).empty());
  checkPoint(infoOf(document, id)["frame"]["origin"].get<std::array<double, 3>>(), {6.0, 6.0, 7.0});
  CHECK(contains(refusal([&] { document.add("datumCsys", {{"reference", embedded("datumPlane", {{"type", "xcyc"}})}}); }),
                 "another kind than datumCsys"));
}

TEST_CASE("the volume of a circle extruded along (2, 0, 1)") {
  Document document;
  document.add("sketch", circle(datum("XY"), 105.0, 105.0, 5.0));
  document.add("extrude", {{"sketch", 1}, {"end", 10.0}, {"direction", {2.0, 0.0, 1.0}}, {"boolean", "none"}});
  REQUIRE(errorOf(document, 2).empty());
  CHECK_THAT(volume(document, "2"), WithinRel(pi * 25.0 * 10.0 / std::sqrt(5.0), 1e-6));
  // The side is 10 long on the unit direction, around the section square to it: an ellipse of semi-axes 5 and 5 / sqrt(5).
  const double a = 5.0;
  const double b = 5.0 / std::sqrt(5.0);
  double perimeter = 0.0;
  constexpr int steps = 4000;
  for (int i = 0; i < steps; ++i) {
    const double t = 2.0 * pi * i / steps;
    perimeter += std::sqrt(a * a * std::sin(t) * std::sin(t) + b * b * std::cos(t) * std::cos(t)) * 2.0 * pi / steps;
  }
  const auto stats = bodyOf(document, "2").stats();
  // The integration with fixed points is some 3e-5 off there; the library's integration to a tolerance, 1 %.
  CHECK_THAT(stats.area, WithinRel(2.0 * pi * 25.0 + perimeter * 10.0, 1e-4));
  CHECK(stats.faces == 3);
  CHECK(stats.valid);
}
