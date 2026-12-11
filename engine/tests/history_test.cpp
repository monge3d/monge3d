// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "modeling_support.hpp"

using namespace support;

namespace {

const std::string topRight = "edge(extrude:2:end|extrude:2:side:12)";

// A rectangle with a corner on the origin whose sides are driven by the two values given, numbers or formulas.
Json driven(const Json& w, const Json& d) {
  Json sketch = rectangle(datum("XY"), 0.0, 0.0, 40.0, 25.0);
  sketch["constraints"] = {{{"id", 1}, {"type", "horizontal"}, {"refs", {11}}},
                           {{"id", 2}, {"type", "horizontal"}, {"refs", {13}}},
                           {{"id", 3}, {"type", "vertical"}, {"refs", {12}}},
                           {{"id", 4}, {"type", "vertical"}, {"refs", {14}}},
                           {{"id", 5}, {"type", "coincident"}, {"refs", {1, 0}}},
                           {{"id", 6}, {"type", "length"}, {"refs", {11}}, {"value", w}},
                           {{"id", 7}, {"type", "length"}, {"refs", {12}}, {"value", d}}};
  return sketch;
}

// The block, a pocket (sketch 3, extrusion 4) and a blend on an edge of the block (5).
Document pocketed() {
  Document document = block();
  document.add("sketch", circle(faceRef("extrude:2:end"), 20.0, 12.0, 5.0));
  document.add("extrude", {{"sketch", 3}, {"end", -8.0}, {"boolean", "subtract"}});
  document.add("edgeBlend", {{"edges", {topRight}}, {"radius", 2.0}});
  return document;
}

std::vector<std::uint32_t> order(const Document& document) {
  std::vector<std::uint32_t> ids;
  const Json state = document.state();
  for (const auto& feature : state["features"]) {
    ids.push_back(feature["id"].get<std::uint32_t>());
  }
  return ids;
}

Json expression(const Document& document, const std::string& name) {
  const Json state = document.state();
  for (const auto& entry : state["expressions"]) {
    if (entry["name"] == name) {
      return entry;
    }
  }
  return {};
}

}  // namespace

TEST_CASE("formulas are evaluated with operators and functions, angles in degrees") {
  Document document;
  document.addExpression({"a", "3", "none"});
  CHECK_THAT(document.evaluate("1 + 2 * 3"), WithinAbs(7.0, 1e-12));
  CHECK_THAT(document.evaluate("(1 + 2) * a"), WithinAbs(9.0, 1e-12));
  CHECK_THAT(document.evaluate("2 ^ 3 ^ 2"), WithinAbs(512.0, 1e-9));
  CHECK_THAT(document.evaluate("-2 ^ 2"), WithinAbs(-4.0, 1e-12));
  CHECK_THAT(document.evaluate("2 ^ -1"), WithinAbs(0.5, 1e-12));
  CHECK_THAT(document.evaluate("10 / 4 - 1.5e1"), WithinAbs(-12.5, 1e-12));
  CHECK_THAT(document.evaluate("sin(30) + cos(60)"), WithinAbs(1.0, 1e-12));
  CHECK_THAT(document.evaluate("tan(45)"), WithinAbs(1.0, 1e-12));
  CHECK_THAT(document.evaluate("asin(0.5) + acos(0.5) + atan(1)"), WithinAbs(135.0, 1e-9));
  CHECK_THAT(document.evaluate("sqrt(16) + abs(-2)"), WithinAbs(6.0, 1e-12));
  CHECK_THAT(document.evaluate("min(3, a, 2) + max(1, 2)"), WithinAbs(4.0, 1e-12));
  CHECK_THAT(document.evaluate("pi()"), WithinAbs(pi, 1e-12));

  CHECK(contains(refusal([&] { document.evaluate("1 / (a - 3)"); }), "divides by zero"));
  CHECK(contains(refusal([&] { document.evaluate("sqrt(-1)"); }), "sqrt has no value"));
  CHECK(contains(refusal([&] { document.evaluate("2 +"); }), "it ends too soon"));
  CHECK(contains(refusal([&] { document.evaluate("(2 + 3"); }), "a parenthesis is not closed"));
  CHECK(contains(refusal([&] { document.evaluate("3 $ 4"); }), "unexpected character"));
  CHECK(contains(refusal([&] { document.evaluate("b + 1"); }), "there is no expression named b"));
  CHECK(contains(refusal([&] { document.evaluate("cube(2)"); }), "no function named cube"));
  CHECK(contains(refusal([&] { document.evaluate("sin(1, 2)"); }), "sin does not take 2"));
  CHECK(contains(refusal([&] { document.evaluate(""); }), "empty"));
}

TEST_CASE("expressions drive sketch dimensions and feature values, and the part follows them") {
  Document document;
  document.addExpression({"h", "20", "length"});
  document.addExpression({"w", "h * 2", "length"});
  document.add("sketch", driven("w", 25.0));
  document.add("extrude", {{"sketch", 1}, {"end", "h / 2"}});
  CHECK_THAT(volume(document), WithinRel(40.0 * 25.0 * 10.0, 1e-9));
  // Each feature says what its formulas came to.
  CHECK(infoOf(document, 2)["values"]["end"] == 10.0);
  CHECK(infoOf(document, 1)["values"]["constraint.6"] == 40.0);
  CHECK(document.state()["features"][1]["params"]["end"] == "h / 2");
  CHECK(expression(document, "w")["value"] == 40.0);
  CHECK(expression(document, "w")["unit"] == "length");
  CHECK(expression(document, "h")["usedBy"]["expressions"] == Json::array({"w"}));
  CHECK(expression(document, "h")["usedBy"]["features"] == Json::array({2}));
  CHECK(expression(document, "w")["usedBy"]["features"] == Json::array({1}));
  checkSound(document);

  document.updateExpression("h", "30", "");
  CHECK_THAT(volume(document), WithinRel(60.0 * 25.0 * 15.0, 1e-9));
  CHECK(expression(document, "h")["unit"] == "length");
  document.undo();
  CHECK_THAT(volume(document), WithinRel(40.0 * 25.0 * 10.0, 1e-9));
  document.redo();

  // A new name reaches every formula that used the old one.
  document.renameExpression("h", "height");
  CHECK(expression(document, "w")["formula"] == "height * 2");
  CHECK(document.state()["features"][1]["params"]["end"] == "height / 2");
  CHECK_THAT(volume(document), WithinRel(60.0 * 25.0 * 15.0, 1e-9));
  CHECK(contains(refusal([&] { document.renameExpression("height", "w"); }), "already exists"));
  CHECK(contains(refusal([&] { document.renameExpression("h", "x"); }), "there is no expression named h"));

  // An expression in use cannot be deleted, and the refusal lists what uses it.
  const std::string inUse = refusal([&] { document.removeExpression("height"); });
  CHECK(contains(inUse, "expression w"));
  CHECK(contains(inUse, "feature 2 (extrude)"));
  CHECK(contains(inUse, "cannot be deleted"));
  CHECK(contains(refusal([&] { document.removeExpression("w"); }), "feature 1 (sketch)"));

  // Formulas in the coordinates of a point, and a number where a formula was.
  document.add("block", {{"origin", {"w + 10", 0.0, "height"}}, {"dx", "height / 6"}, {"dy", 5.0}, {"dz", 5.0}});
  checkPoint(faceCentre(bodyOf(document, "3"), "box:3:xmin"), {70.0, 2.5, 32.5});
  CHECK(infoOf(document, 3)["values"]["origin.0"] == 70.0);
  // Once nothing uses it any more, it can go.
  document.update(1, driven(50.0, 25.0));
  document.update(3, {{"origin", {70.0, 0.0, "height"}}, {"dx", "height / 6"}, {"dy", 5.0}, {"dz", 5.0}});
  document.removeExpression("w");
  CHECK(expression(document, "w").is_null());
  CHECK_THAT(volume(document, "2"), WithinRel(50.0 * 25.0 * 15.0, 1e-9));
  checkSound(document);

  const Document reopened = Document::load(document.save());
  CHECK(reopened.state()["expressions"] == document.state()["expressions"]);
}

TEST_CASE("an expression that cannot have a value is refused, and one that breaks a feature marks it") {
  Document document = block();
  document.addExpression({"r", "3", "length"});
  document.addExpression({"s", "r + 1", "length"});
  document.add("edgeBlend", {{"edges", {topRight}}, {"radius", "r"}});
  const double blended = volume(document);

  CHECK(contains(refusal([&] { document.updateExpression("r", "s * 2", ""); }), "refer to one another in a circle: r -> s -> r"));
  CHECK(contains(refusal([&] { document.updateExpression("r", "r", ""); }), "circle"));
  CHECK(contains(refusal([&] { document.updateExpression("r", "t + 1", ""); }), "there is no expression named t"));
  CHECK(contains(refusal([&] { document.updateExpression("r", "3 +", ""); }), "is not a formula"));
  CHECK(contains(refusal([&] { document.updateExpression("r", "4in", ""); }), "a unit is written in brackets after the number, 4[in]"));
  CHECK(contains(refusal([&] { document.updateExpression("q", "3", ""); }), "there is no expression named q"));
  CHECK(contains(refusal([&] { document.addExpression({"r", "4", "length"}); }), "already exists"));
  CHECK(contains(refusal([&] { document.addExpression({"2x", "4", "length"}); }), "cannot name an expression"));
  CHECK(contains(refusal([&] { document.addExpression({"sin", "4", "none"}); }), "cannot name an expression"));
  CHECK(contains(refusal([&] { document.addExpression({"v", "4", "volume"}); }), "length, angle or none"));
  CHECK(expression(document, "r")["formula"] == "3");
  CHECK_THAT(volume(document), WithinRel(blended, 1e-12));

  // A value the blend cannot be built with: the expression is kept, the feature says why it failed.
  document.updateExpression("r", "500", "");
  CHECK(contains(errorOf(document, 3), "could not be built"));
  CHECK_THAT(volume(document), WithinRel(blockVolume, 1e-9));
  document.updateExpression("r", "2", "");
  CHECK(errorOf(document, 3).empty());

  // A new feature whose formula has no value is refused.
  CHECK(contains(refusal([&] { document.add("chamfer", {{"edges", {"edge(extrude:2:side:11|extrude:2:side:12)"}}, {"distance", "nope"}}); }),
                 "there is no expression named nope"));
  CHECK(document.state()["features"].size() == 3);
}

TEST_CASE("a feature is reordered unless it would come before what it uses") {
  Document document = pocketed();
  const double finished = volume(document);
  const Json state = document.state();
  CHECK(state["features"][2]["dependsOn"] == Json::array({2}));
  CHECK(state["features"][3]["dependsOn"] == Json::array({2, 3}));
  CHECK(state["features"][4]["dependsOn"] == Json::array({2}));

  document.reorder(5, 3, false);
  CHECK(order(document) == std::vector<std::uint32_t>{1, 2, 5, 3, 4});
  CHECK_THAT(volume(document), WithinRel(finished, 1e-9));
  document.reorder(5, 4, true);
  CHECK(order(document) == std::vector<std::uint32_t>{1, 2, 3, 4, 5});
  checkSound(document);

  CHECK(refusal([&] { document.reorder(3, 2, false); }) == "feature 3 (sketch) uses feature 2 (extrude) and cannot be placed before it");
  CHECK(refusal([&] { document.reorder(2, 4, true); }) == "feature 3 (sketch) uses feature 2 (extrude), which cannot be placed after it");
  CHECK(refusal([&] { document.reorder(4, 3, false); }) == "feature 4 (extrude) uses feature 3 (sketch) and cannot be placed before it");
  CHECK(contains(refusal([&] { document.reorder(4, 4, false); }), "relative to itself"));
  CHECK(contains(refusal([&] { document.reorder(4, 5, false); }), "already there"));
  CHECK(contains(refusal([&] { document.reorder(4, 9, false); }), "unknown feature 9"));
  CHECK(order(document) == std::vector<std::uint32_t>{1, 2, 3, 4, 5});
  CHECK_THAT(volume(document), WithinRel(finished, 1e-9));
  document.undo();
  CHECK(order(document) == std::vector<std::uint32_t>{1, 2, 5, 3, 4});
}

TEST_CASE("the part is rolled back to a feature, and what is added then is inserted there") {
  Document document = pocketed();
  const double finished = volume(document);
  document.makeCurrent(2);
  Json state = document.state();
  CHECK(state["current"] == 2);
  CHECK(state["features"][1]["inactive"] == false);
  CHECK(state["features"][2]["inactive"] == true);
  CHECK(state["features"][4]["inactive"] == true);
  CHECK_THAT(volume(document), WithinRel(blockVolume, 1e-9));
  CHECK(document.solid()->stats().faces == 6);

  // Added while rolled back: just after the current feature, and current in its turn.
  const auto chamfer = document.add("chamfer", {{"edges", {"edge(extrude:2:side:13|extrude:2:side:14)"}}, {"distance", 2.0}});
  CHECK(chamfer == 6);
  CHECK(order(document) == std::vector<std::uint32_t>{1, 2, 6, 3, 4, 5});
  CHECK(document.state()["current"] == 6);
  CHECK_THAT(volume(document), WithinRel(blockVolume - 2.0 * height, 1e-9));
  // A feature that cannot be built there is refused and nothing moves.
  CHECK(!refusal([&] { document.add("edgeBlend", {{"edges", {topRight}}, {"radius", 500.0}}); }).empty());
  CHECK(order(document) == std::vector<std::uint32_t>{1, 2, 6, 3, 4, 5});
  CHECK(document.state()["current"] == 6);

  document.makeCurrent(0);
  CHECK(document.state()["current"] == 0);
  CHECK(document.state()["features"][5]["inactive"] == false);
  CHECK_THAT(volume(document), WithinRel(finished - 2.0 * height, 1e-9));
  checkSound(document);

  // The state of the rollback is saved with the part and undone like any change.
  document.makeCurrent(3);
  CHECK(Document::load(document.save()).state()["current"] == 3);
  CHECK_THAT(volume(Document::load(document.save())), WithinRel(blockVolume - 2.0 * height, 1e-9));
  document.undo();
  CHECK(document.state()["current"] == 0);
  // Making the last feature current is not rolling back.
  document.makeCurrent(5);
  CHECK(document.state()["current"] == 0);
  CHECK(contains(refusal([&] { document.makeCurrent(42); }), "unknown feature 42"));
}

TEST_CASE("a feature is edited against the part as it was before it, and a deletion knows what depends on it") {
  Document document = pocketed();
  // The edge the blend consumed is gone from the part, and still there just before the blend.
  CHECK(!document.solid()->edgeByName(topRight).has_value());
  const auto before = document.bodiesBefore(5);
  REQUIRE(before.size() == 1);
  CHECK(before.front().solid.edgeByName(topRight).has_value());
  CHECK_THAT(before.front().solid.volume(), WithinRel(blockVolume - pi * 25.0 * 8.0, 1e-9));
  const Json names = model::namesOf(before);
  CHECK(std::find(names["edges"].begin(), names["edges"].end(), topRight) != names["edges"].end());
  CHECK(model::meshOf(before, 0.1).faceRanges.size() == 24);
  // Before the pocket, the block alone; before the first feature, nothing.
  CHECK(document.bodiesBefore(4).front().solid.stats().faces == 6);
  CHECK(document.bodiesBefore(1).empty());

  // Another edge is picked by its id in that earlier state.
  const auto other = before.front().solid.edgeByName("edge(extrude:2:end|extrude:2:side:14)");
  REQUIRE(other.has_value());
  document.update(5, {{"edgeIds", {other.value_or(0)}}, {"radius", 2.0}});
  CHECK(document.state()["features"][4]["params"]["edges"] == Json::array({"edge(extrude:2:end|extrude:2:side:14)"}));

  CHECK(document.dependents(1) == std::vector<std::uint32_t>{2, 3, 4, 5});
  CHECK(document.dependents(2) == std::vector<std::uint32_t>{3, 4, 5});
  CHECK(document.dependents(3) == std::vector<std::uint32_t>{4});
  CHECK(document.dependents(5).empty());
  CHECK_THROWS_AS(document.dependents(9), std::invalid_argument);

  // Deleted all the same, the dependents stay and say what they lost.
  document.remove(3);
  CHECK(contains(errorOf(document, 4), "its sketch is missing or suppressed"));
  CHECK(errorOf(document, 5).empty());
}

TEST_CASE("distances, angles, radii, lengths, areas and mass properties are measured on the part") {
  Document document = block();
  document.add("sketch", points(faceRef("extrude:2:end"), {{10.0, 10.0}}));
  document.add("hole", {{"sketch", 3}, {"diameter", 6.0}, {"depthLimit", "value"}, {"depth", 5.0}, {"tipAngle", 0.0}});
  const auto named = [](const char* type, const std::string& name) { return Json{{"type", type}, {"name", name}}; };

  Json result = document.measure("distance", {{"a", named("face", "extrude:2:side:14")}, {"b", named("face", "extrude:2:side:12")}});
  CHECK_THAT(result["distance"].get<double>(), WithinAbs(40.0, 1e-9));
  CHECK_THAT(result["pointA"][0].get<double>(), WithinAbs(0.0, 1e-9));
  CHECK_THAT(result["pointB"][0].get<double>(), WithinAbs(40.0, 1e-9));
  result = document.measure("distance", {{"a", {{"type", "point"}, {"at", {20.0, 12.0, 32.0}}}}, {"b", named("face", "extrude:2:end")}});
  CHECK_THAT(result["distance"].get<double>(), WithinAbs(12.0, 1e-9));
  CHECK(result["pointB"] == Json::array({20.0, 12.0, 20.0}));
  result = document.measure("distance", {{"a", named("vertex", "vertex(extrude:2:side:11|extrude:2:side:14|extrude:2:start)")},
                                         {"b", named("vertex", "vertex(extrude:2:end|extrude:2:side:12|extrude:2:side:13)")}});
  CHECK_THAT(result["distance"].get<double>(), WithinRel(std::sqrt(1600.0 + 625.0 + 400.0), 1e-12));
  // The wall of the hole is 7 from the nearest side of the block.
  result = document.measure("distance", {{"a", named("face", "hole:4:1:wall")}, {"b", named("face", "extrude:2:side:14")}});
  CHECK_THAT(result["distance"].get<double>(), WithinAbs(7.0, 1e-7));
  // Entities are also given by the ids of the mesh.
  const auto top = document.solid()->faceByName("extrude:2:end").value_or(0);
  const auto bottom = document.solid()->faceByName("extrude:2:start").value_or(0);
  result = document.measure("distance", {{"a", {{"type", "face"}, {"id", top}}}, {"b", {{"type", "face"}, {"id", bottom}}}});
  CHECK_THAT(result["distance"].get<double>(), WithinAbs(20.0, 1e-9));

  CHECK_THAT(document.measure("angle", {{"a", named("face", "extrude:2:end")}, {"b", named("face", "extrude:2:side:12")}})["angle"].get<double>(),
             WithinAbs(90.0, 1e-9));
  CHECK_THAT(document.measure("angle", {{"a", named("face", "extrude:2:end")}, {"b", named("face", "extrude:2:start")}})["angle"].get<double>(),
             WithinAbs(180.0, 1e-9));
  CHECK_THAT(document.measure("angle", {{"a", named("edge", topRight)}, {"b", named("edge", "edge(extrude:2:end|extrude:2:side:13)")}})["angle"].get<double>(),
             WithinAbs(90.0, 1e-9));
  CHECK_THAT(document.measure("angle", {{"a", named("edge", topRight)}, {"b", named("face", "extrude:2:side:11")}})["angle"].get<double>(),
             WithinAbs(0.0, 1e-9));

  result = document.measure("radius", {{"entity", named("face", "hole:4:1:wall")}});
  CHECK_THAT(result["radius"].get<double>(), WithinAbs(3.0, 1e-9));
  CHECK_THAT(result["diameter"].get<double>(), WithinAbs(6.0, 1e-9));
  CHECK_THAT(document.measure("radius", {{"entity", named("edge", "edge(extrude:2:end|hole:4:1:wall)")}})["radius"].get<double>(), WithinAbs(3.0, 1e-9));
  CHECK_THAT(document.measure("length", {{"entity", named("edge", topRight)}})["length"].get<double>(), WithinAbs(25.0, 1e-9));
  CHECK_THAT(document.measure("length", {{"entity", named("edge", "edge(extrude:2:end|hole:4:1:wall)")}})["length"].get<double>(),
             WithinRel(6.0 * pi, 1e-9));
  CHECK_THAT(document.measure("area", {{"entity", named("face", "extrude:2:end")}})["area"].get<double>(), WithinRel(1000.0 - 9.0 * pi, 1e-9));
  CHECK_THAT(document.measure("area", {{"entity", named("face", "hole:4:1:wall")}})["area"].get<double>(), WithinRel(6.0 * pi * 5.0, 1e-9));
  // The same face as it was before the hole.
  CHECK_THAT(document.measure("area", {{"entity", named("face", "extrude:2:end")}, {"before", 4}})["area"].get<double>(), WithinRel(1000.0, 1e-9));

  result = document.measure("body", {{"before", 3}, {"density", 2.7e-6}});
  CHECK_THAT(result["volume"].get<double>(), WithinRel(blockVolume, 1e-9));
  CHECK_THAT(result["area"].get<double>(), WithinRel(2.0 * (1000.0 + 800.0 + 500.0), 1e-9));
  CHECK_THAT(result["mass"].get<double>(), WithinRel(blockVolume * 2.7e-6, 1e-9));
  for (std::size_t k = 0; k < 3; ++k) {
    CHECK_THAT(result["centroid"][k].get<double>(), WithinAbs(std::array{20.0, 12.5, 10.0}[k], 1e-9));
    // Of a block about its centre: m (b^2 + c^2) / 12 about each axis.
    CHECK_THAT(result["principalMoments"][k].get<double>(),
               WithinRel(blockVolume * 2.7e-6 / 12.0 * std::array{1025.0, 2000.0, 2225.0}[k], 1e-9));
  }
  result = document.measure("body", {{"body", "2"}});
  CHECK_THAT(result["volume"].get<double>(), WithinRel(blockVolume - pi * 9.0 * 5.0, 1e-9));
  CHECK_THAT(result["mass"].get<double>(), WithinRel(result["volume"].get<double>() * 7.83064e-6, 1e-9));

  CHECK(contains(refusal([&] { document.measure("radius", {{"entity", named("face", "extrude:2:end")}}); }), "cylindrical or spherical face"));
  CHECK(contains(refusal([&] { document.measure("angle", {{"a", named("face", "hole:4:1:wall")}, {"b", named("face", "extrude:2:end")}}); }),
                 "planar faces and straight edges"));
  CHECK(contains(refusal([&] { document.measure("length", {{"entity", named("face", "extrude:2:end")}}); }), "measured on an edge"));
  CHECK(contains(refusal([&] { document.measure("area", {{"entity", named("face", "extrude:9:end")}}); }), "no longer exists"));
  CHECK(contains(refusal([&] { document.measure("distance", {{"a", {{"type", "face"}, {"id", 99}}}, {"b", named("face", "extrude:2:end")}}); }),
                 "unknown face 99"));
  CHECK(contains(refusal([&] { document.measure("body", {{"body", "9"}}); }), "must be named"));
  CHECK(contains(refusal([&] { document.measure("weight", {{"entity", named("face", "extrude:2:end")}}); }), "unknown measurement"));
}

TEST_CASE("DCS (0) is a coordinate system of the part, designated by id, and deleted with what uses it") {
  Json onZero = featureRef(0);
  onZero["plane"] = "XZ";
  Document document;
  document.add("sketch", rectangle(onZero, 0.0, 0.0, 4.0, 2.0));
  document.add("extrude", {{"sketch", 1}, {"end", 3.0}});
  CHECK(document.features()[1].error.empty());
  CHECK_THAT(volume(document), WithinRel(24.0, 1e-9));
  REQUIRE(document.bodies().size() == 1);
  CHECK(document.bodies()[0].solid.stats().valid);
  CHECK(document.bodies()[0].solid.faceNames().size() == 6);
  CHECK(document.bodies()[0].solid.edgeNames().size() == 12);
  const Json systems = document.wireframe().description["systems"];
  REQUIRE(systems.size() == 1);
  CHECK(systems[0]["feature"] == 0);
  CHECK(document.dependents(0) == std::vector<std::uint32_t>{1, 2});
  // A plane named the way earlier files do is a use of DCS (0) as well.
  CHECK(block().dependents(0) == std::vector<std::uint32_t>{1, 2});

  // A new part lists DCS (0) before anything has been replayed.
  const Json fresh = Document().wireframe().description["systems"];
  REQUIRE(fresh.size() == 1);
  CHECK(fresh[0]["feature"] == 0);

  Document lone;
  lone.add("datumCsys", {{"type", "offset"}, {"translation", {10.0, 0.0, 0.0}}, {"rotation", {0.0, 0.0, 0.0}}});
  CHECK(lone.dependents(0).empty());
  // Each axis and plane of a system takes a display of its own, DCS (0) included.
  lone.setObjectDisplay(Json::array({{{"feature", 1}, {"part", "XY"}}, {{"feature", 0}, {"part", "X"}}}), {{"color", {1.0, 0.0, 0.0}}, {"width", 0.5}});
  CHECK(lone.state()["objectDisplay"]["1"]["parts"]["XY"]["width"] == 0.5);
  CHECK(lone.state()["objectDisplay"]["0"]["parts"]["X"]["color"] == Json::array({1.0, 0.0, 0.0}));
  CHECK_THROWS_AS(lone.setObjectDisplay(Json::array({{{"feature", 1}, {"part", "XW"}}}), {{"width", 0.5}}), std::invalid_argument);
  const Document kept = Document::load(lone.save());
  CHECK(kept.state()["objectDisplay"] == lone.state()["objectDisplay"]);

  lone.remove(0);
  CHECK(lone.wireframe().description["systems"].size() == 1);
  CHECK(lone.state()["absoluteCsys"] == false);
  CHECK_FALSE(lone.state()["objectDisplay"].contains("0"));
  CHECK_THROWS_AS(lone.remove(0), std::invalid_argument);
  const Document reopened = Document::load(lone.save());
  CHECK(reopened.state()["absoluteCsys"] == false);
  CHECK(reopened.wireframe().description["systems"].size() == 1);
  lone.undo();
  CHECK(lone.state()["absoluteCsys"] == true);
  CHECK(lone.wireframe().description["systems"].size() == 2);
}

TEST_CASE("a blend wider than the face beside it rolls on that face's far edge") {
  Document document;
  document.add("block", {{"dx", 100.0}, {"dy", 10.0}, {"dz", 20.0}});
  document.add("edgeBlend", {{"edges", {edgeBetween(document, "box:1:xmax", "box:1:ymin")}}, {"radius", 15.0}});
  REQUIRE(errorOf(document, 2).empty());
  // The round is tangent to ymin and meets ymax on its edge with xmax: a circle of radius 15 centred 15
  // above ymin and through (100, 10). The section it takes off is the strip under the arc.
  const auto under = [](double u) { return u / 2.0 * std::sqrt(225.0 - u * u) + 112.5 * std::asin(u / 15.0); };
  const double taken = 10.0 * std::sqrt(200.0) - (under(15.0) - under(5.0));
  CHECK_THAT(volume(document), WithinRel(20000.0 - 20.0 * taken, 1e-6));
  const auto stats = document.solid()->stats();
  CHECK(stats.faces == 6);
  CHECK(stats.edges == 12);
  CHECK(stats.valid);
  CHECK(!hasFace(document, "box:1:xmax"));
}
