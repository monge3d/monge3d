// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "modeling_support.hpp"
#include "assembly_support.hpp"
#include "sketch/sketch.hpp"

#include <catch2/matchers/catch_matchers_string.hpp>

using namespace support;

namespace {

// A rectangle with a corner on the origin, its bottom side (dimension 6) w long and its right side (7) d.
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

Json namedWidth(const Json& w, const std::string& name) {
  Json sketch = driven(w, 25.0);
  sketch["constraints"][5]["name"] = name;
  return sketch;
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

const Json& widthOf(const Json& state) { return state["features"][0]["params"]["constraints"][5]; }

}  // namespace

TEST_CASE("a dimension is an expression of the part only once it has a name") {
  Document document;
  document.addExpression({"width", "60", "length"});
  document.add("sketch", driven(40.0, 25.0));
  document.add("extrude", {{"sketch", 1}, {"end", 10.0}});
  CHECK(document.state()["expressions"].size() == 1);
  CHECK(document.expressions().size() == 1);

  // Convert to Expression: the dimension takes a name and its value is the formula.
  document.update(1, namedWidth(40.0, "p0"));
  const Json p0 = expression(document, "p0");
  CHECK(p0["formula"] == "40");
  CHECK(p0["value"] == 40.0);
  CHECK(p0["unit"] == "length");
  CHECK(p0["owner"] == 1);
  CHECK(p0["dimension"] == 6);
  CHECK_FALSE(expression(document, "width").contains("owner"));
  CHECK(document.state()["expressions"].size() == 2);
  CHECK_THAT(volume(document), WithinRel(40.0 * 25.0 * 10.0, 1e-9));

  // Edited as any expression: the sketch, then the extrusion, follow, each change one step.
  document.updateExpression("p0", "width / 2 + 5", "");
  CHECK(widthOf(document.state())["value"] == "width / 2 + 5");
  CHECK(expression(document, "p0")["value"] == 35.0);
  CHECK_THAT(volume(document), WithinRel(35.0 * 25.0 * 10.0, 1e-9));
  CHECK(expression(document, "width")["usedBy"]["expressions"] == Json::array({"p0"}));
  document.updateExpression("width", "80", "");
  CHECK_THAT(volume(document), WithinRel(45.0 * 25.0 * 10.0, 1e-9));
  document.undo();
  CHECK_THAT(volume(document), WithinRel(35.0 * 25.0 * 10.0, 1e-9));
  document.undo();
  CHECK_THAT(volume(document), WithinRel(40.0 * 25.0 * 10.0, 1e-9));
  CHECK(expression(document, "p0")["formula"] == "40");
  document.redo();
  // A plain number is stored as a number.
  document.updateExpression("p0", "30", "");
  CHECK(widthOf(document.state())["value"] == 30.0);
  CHECK_THAT(volume(document), WithinRel(30.0 * 25.0 * 10.0, 1e-9));

  // Other formulas use it by name; it then cannot lose its expression.
  document.update(2, {{"sketch", 1}, {"end", "p0 / 3"}});
  CHECK_THAT(volume(document), WithinRel(30.0 * 25.0 * 10.0, 1e-9));
  CHECK(expression(document, "p0")["usedBy"]["features"] == Json::array({2}));
  CHECK(contains(refusal([&] { document.removeExpression("p0"); }), "feature 2 (extrude)"));
  CHECK(contains(refusal([&] { document.update(1, driven(30.0, 25.0)); }), "its dimension cannot lose it"));
  // Invalid formulas are refused and change nothing.
  CHECK(contains(refusal([&] { document.updateExpression("p0", "nothing * 2", ""); }), "there is no expression named nothing"));
  CHECK(contains(refusal([&] { document.updateExpression("p0", "p0 + 1", ""); }), "circle"));
  CHECK(contains(refusal([&] { document.updateExpression("p0", "2 +", ""); }), "it ends too soon"));
  CHECK(widthOf(document.state())["value"] == 30.0);
  CHECK_THAT(volume(document), WithinRel(30.0 * 25.0 * 10.0, 1e-9));
  // Names are unique across the part.
  CHECK(contains(refusal([&] { document.addExpression({"p0", "1", "none"}); }), "already exists"));
  CHECK(contains(refusal([&] { document.add("sketch", namedWidth(10.0, "width")); }), "already exists"));
  CHECK(contains(refusal([&] { document.add("sketch", namedWidth(10.0, "p0")); }), "already exists"));
  Json twice = namedWidth(10.0, "q");
  twice["constraints"][6]["name"] = "q";
  CHECK(contains(refusal([&] { document.add("sketch", twice); }), "two dimensions of the sketch are named q"));

  // Renamed, every formula follows.
  document.renameExpression("p0", "side");
  CHECK(widthOf(document.state())["name"] == "side");
  CHECK(document.state()["features"][1]["params"]["end"] == "side / 3");

  // Remove Expression: the dimension keeps the value it came to.
  document.updateExpression("side", "width / 4", "");
  document.update(2, {{"sketch", 1}, {"end", 10.0}});
  document.removeExpression("side");
  const Json kept = widthOf(document.state());
  CHECK_FALSE(kept.contains("name"));
  CHECK(kept["value"] == 15.0);
  CHECK(expression(document, "side").is_null());
  CHECK_THAT(volume(document), WithinRel(15.0 * 25.0 * 10.0, 1e-9));
  document.undo();
  CHECK(widthOf(document.state())["name"] == "side");
  checkSound(document);
}

TEST_CASE("an angle dimension gives an angle expression, and a sketch being solved sees its own names") {
  protocol::Session session{"test"};
  const auto doc = assembled::call(session, "doc.create", Json::object())["doc"].get<std::uint32_t>();
  assembled::call(session, "expression.add", {{"doc", doc}, {"name", "width"}, {"formula", "50"}, {"unit", "length"}});
  assembled::call(session, "feature.add", {{"doc", doc}, {"type", "sketch"}, {"params", namedWidth("width / 2", "p1")}});
  // During the edit a second dimension uses the first by its name, which the part does not have yet.
  Json sketch = namedWidth("width / 2", "p1");
  sketch["constraints"][6]["value"] = "p1 / 5";
  sketch["constraints"][6]["name"] = "p2";
  const Json solved = assembled::call(session, "sketch.solve", {{"doc", doc}, {"feature", 1}, {"sketch", sketch}});
  CHECK(solved["solved"] == true);
  assembled::call(session, "feature.update", {{"doc", doc}, {"id", 1}, {"params", sketch}});
  const Json list = assembled::call(session, "expression.list", {{"doc", doc}})["expressions"];
  REQUIRE(list.size() == 3);
  CHECK(list[1]["name"] == "p1");
  CHECK(list[1]["value"] == 25.0);
  CHECK(list[2]["name"] == "p2");
  CHECK(list[2]["value"] == 5.0);
  CHECK(list[2]["owner"] == 1);
  // An expression of the part uses one of the sketch, which uses one of the part.
  assembled::call(session, "expression.add", {{"doc", doc}, {"name", "depth"}, {"formula", "p2 - 1"}, {"unit", "length"}});
  assembled::call(session, "feature.add", {{"doc", doc}, {"type", "extrude"}, {"params", {{"sketch", 1}, {"end", "depth"}}}});
  assembled::call(session, "expression.update", {{"doc", doc}, {"name", "width"}, {"formula", "60"}});
  const Json state = assembled::call(session, "doc.state", {{"doc", doc}});
  // p1 = 30, p2 = 6, depth = 5.
  CHECK_THAT(state["stats"]["volume"].get<double>(), WithinRel(30.0 * 6.0 * 5.0, 1e-9));
  assembled::call(session, "expression.update", {{"doc", doc}, {"name", "depth"}, {"formula", "p2 - 2"}});
  const Json edited = assembled::call(session, "doc.state", {{"doc", doc}});
  CHECK_THAT(edited["stats"]["volume"].get<double>(), WithinRel(30.0 * 6.0 * 4.0, 1e-9));
  CHECK(edited["stats"]["faces"] == 6);
  CHECK(edited["stats"]["edges"] == 12);
  CHECK(edited["stats"]["valid"] == true);

  Document angled;
  Json lines = driven(40.0, 25.0);
  lines["constraints"][2] = {{"id", 3}, {"type", "angle"}, {"refs", {11, 12}}, {"value", 90.0}, {"name", "turn"}};
  angled.add("sketch", lines);
  CHECK(expression(angled, "turn")["unit"] == "angle");
  CHECK(expression(angled, "turn")["value"] == 90.0);
}

TEST_CASE("a named distance from a point to an axis of the sketch moves a hole and keeps the volume") {
  Json plate = rectangle(datum("XY"), -20.0, -12.5, 20.0, 12.5);
  plate["entities"].push_back(point(5, -0.5, 0.0));
  plate["entities"].push_back({{"id", 20}, {"type", "circle"}, {"center", 5}, {"radius", 5.0}});
  plate["constraints"] = {{{"id", 1}, {"type", "pointLineDistance"}, {"refs", {5, sketch::yAxisLine}}, {"value", 0.5}, {"name", "off"}},
                           {{"id", 2}, {"type", "vdistance"}, {"refs", {5, 0}}, {"value", 0.0}}};
  Document document;
  document.add("sketch", plate);
  document.add("extrude", {{"sketch", 1}, {"end", 10.0}});
  const double expected = (40.0 * 25.0 - std::numbers::pi * 25.0) * 10.0;
  const double area = 2.0 * (40.0 * 25.0 - std::numbers::pi * 25.0) + 2.0 * (40.0 + 25.0) * 10.0 + 2.0 * std::numbers::pi * 5.0 * 10.0;
  const Json before = document.state()["stats"];
  CHECK(before["faces"] == 7);
  CHECK_THAT(before["volume"].get<double>(), WithinRel(expected, 1e-9));
  CHECK_THAT(before["area"].get<double>(), WithinRel(area, 1e-9));

  document.updateExpression("off", "0.375", "");
  const Json after = document.state()["stats"];
  CHECK(expression(document, "off")["value"] == 0.375);
  CHECK(after["faces"] == before["faces"]);
  CHECK(after["edges"] == before["edges"]);
  CHECK_THAT(after["volume"].get<double>(), WithinRel(expected, 1e-9));
  CHECK_THAT(after["area"].get<double>(), WithinRel(area, 1e-9));
  checkSound(document);
}

TEST_CASE("two hole points held at a distance move together when one is moved from an axis") {
  Document document = block();
  Json pair = points(faceRef("extrude:2:end"), {{30.0, 8.0}, {30.0, 18.0}});
  pair["constraints"] = {{{"id", 1}, {"type", "pointLineDistance"}, {"refs", {1, sketch::yAxisLine}}, {"value", 30.0}, {"name", "off"}},
                         {{"id", 2}, {"type", "distance"}, {"refs", {1, 2}}, {"value", 10.0}}};
  document.add("sketch", pair);
  document.add("hole", {{"sketch", 3}, {"diameter", 8.0}, {"depthLimit", "throughBody"}});
  const double pi = std::numbers::pi;
  const Json before = document.state()["stats"];
  CHECK(before["faces"] == 8);
  CHECK(before["edges"] == 18);
  CHECK_THAT(before["volume"].get<double>(), WithinRel(blockVolume - 640.0 * pi, 1e-9));
  CHECK_THAT(before["area"].get<double>(), WithinRel(4600.0 + 256.0 * pi, 1e-9));

  // Both bores 2 from the side x = 40: each opens on it along a chord of 4 sqrt(3), cutting it in three.
  document.updateExpression("off", "38", "");
  const Json after = document.state()["stats"];
  const double root3 = std::numbers::sqrt3;
  CHECK(after["faces"] == 10);
  CHECK(after["edges"] == 24);
  CHECK_THAT(after["volume"].get<double>(), WithinRel(blockVolume - 1280.0 * pi / 3.0 - 160.0 * root3, 1e-9));
  CHECK_THAT(after["area"].get<double>(), WithinRel(4600.0 + 512.0 * pi / 3.0 - 176.0 * root3, 1e-9));
  checkSound(document);
}

TEST_CASE("a rectangle whose side middles are held on the axes stays centred when its named height changes") {
  Json plate = rectangle(datum("XY"), -20.0, -12.5, 20.0, 12.5);
  plate["entities"].push_back({{"id", 5}, {"type", "point"}, {"x", 0.0}, {"y", -12.5}, {"construction", true}});
  plate["entities"].push_back({{"id", 6}, {"type", "point"}, {"x", 20.0}, {"y", 0.0}, {"construction", true}});
  plate["constraints"] = {{{"id", 1}, {"type", "horizontal"}, {"refs", {11}}},
                          {{"id", 2}, {"type", "perpendicular"}, {"refs", {11, 12}}},
                          {{"id", 3}, {"type", "perpendicular"}, {"refs", {12, 13}}},
                          {{"id", 4}, {"type", "perpendicular"}, {"refs", {13, 14}}},
                          {{"id", 5}, {"type", "hdistance"}, {"refs", {1, 2}}, {"value", 40.0}},
                          {{"id", 6}, {"type", "vdistance"}, {"refs", {2, 3}}, {"value", 25.0}, {"name", "h"}},
                          {{"id", 7}, {"type", "midpoint"}, {"refs", {5, 11}}},
                          {{"id", 8}, {"type", "pointOnLine"}, {"refs", {5, sketch::yAxisLine}}},
                          {{"id", 9}, {"type", "midpoint"}, {"refs", {6, 12}}},
                          {{"id", 10}, {"type", "pointOnLine"}, {"refs", {6, sketch::xAxisLine}}}};
  Document document;
  document.add("sketch", plate);
  document.add("extrude", {{"sketch", 1}, {"end", 10.0}});
  const auto check = [&](double height) {
    const Json stats = document.state()["stats"];
    CHECK(stats["faces"] == 6);
    CHECK(stats["edges"] == 12);
    CHECK_THAT(stats["volume"].get<double>(), WithinRel(400.0 * height, 1e-9));
    CHECK_THAT(stats["area"].get<double>(), WithinRel(80.0 * height + 20.0 * (40.0 + height), 1e-9));
    const auto centroid = document.solid()->massProperties().centroid;
    CHECK_THAT(centroid[0], WithinAbs(0.0, 1e-9));
    CHECK_THAT(centroid[1], WithinAbs(0.0, 1e-9));
    CHECK_THAT(centroid[2], WithinRel(5.0, 1e-9));
  };
  check(25.0);
  document.updateExpression("h", "15", "");
  check(15.0);
  checkSound(document);
}

namespace {

// A plate 31 wide and h high, centred on the origin, less a disc of radius 5.75 centred off from
// the y axis, extruded 3 with the region kept by the point `seed` once its curves cross.
Document seededPlate(const std::array<double, 2>& seed) {
  Json plate = rectangle(datum("XY"), -15.5, -7.5, 15.5, 7.5);
  plate["entities"].push_back({{"id", 5}, {"type", "point"}, {"x", 0.0}, {"y", -7.5}, {"construction", true}});
  plate["entities"].push_back({{"id", 6}, {"type", "point"}, {"x", 15.5}, {"y", 0.0}, {"construction", true}});
  plate["entities"].push_back(point(7, -0.5, 0.0));
  plate["entities"].push_back({{"id", 20}, {"type", "circle"}, {"center", 7}, {"radius", 5.75}});
  plate["constraints"] = {{{"id", 1}, {"type", "horizontal"}, {"refs", {11}}},
                          {{"id", 2}, {"type", "perpendicular"}, {"refs", {11, 12}}},
                          {{"id", 3}, {"type", "perpendicular"}, {"refs", {12, 13}}},
                          {{"id", 4}, {"type", "perpendicular"}, {"refs", {13, 14}}},
                          {{"id", 5}, {"type", "hdistance"}, {"refs", {1, 2}}, {"value", 31.0}},
                          {{"id", 6}, {"type", "vdistance"}, {"refs", {2, 3}}, {"value", 15.0}, {"name", "h"}},
                          {{"id", 7}, {"type", "midpoint"}, {"refs", {5, 11}}},
                          {{"id", 8}, {"type", "pointOnLine"}, {"refs", {5, sketch::yAxisLine}}},
                          {{"id", 9}, {"type", "midpoint"}, {"refs", {6, 12}}},
                          {{"id", 10}, {"type", "pointOnLine"}, {"refs", {6, sketch::xAxisLine}}},
                          {{"id", 11}, {"type", "pointLineDistance"}, {"refs", {7, sketch::yAxisLine}}, {"value", 0.5}},
                          {{"id", 12}, {"type", "pointOnLine"}, {"refs", {7, sketch::xAxisLine}}}};
  Document document;
  document.add("sketch", plate);
  const Json curves = {11, 12, 13, 14, 20};
  document.add("extrude", {{"sketch", 1},
                           {"curves", curves},
                           {"fallbackRegions", {{{"curves", curves}, {"outer", {11, 12, 13, 14}}, {"point", seed}}}},
                           {"end", 3.0}});
  return document;
}

void checkStats(const Document& document, int faces, int edges, double volume, double area) {
  const Json stats = document.state()["stats"];
  CHECK(stats["valid"] == true);
  CHECK(stats["faces"] == faces);
  CHECK(stats["edges"] == edges);
  CHECK_THAT(stats["volume"].get<double>(), WithinRel(volume, 1e-9));
  CHECK_THAT(stats["area"].get<double>(), WithinRel(area, 1e-9));
}

}  // namespace

TEST_CASE("a region its curves cut in two once a dimension changes keeps the piece nearest to its seed") {
  constexpr double radius = 5.75;
  constexpr double centre = -0.5;
  constexpr double thick = 3.0;
  // The plate h high less the disc, cut by the disc into a piece on each side once h / 2 < radius.
  const auto piece = [&](double h, bool left) {
    const double half = h / 2.0;
    const double chord = std::sqrt(radius * radius - half * half);
    const double turn = std::asin(half / radius);
    const double wide = left ? centre + 15.5 : 15.5 - centre;
    const double face = wide * h - (half * chord + radius * radius * turn);
    const double around = h + 2.0 * (wide - chord) + 2.0 * radius * turn;
    return std::pair{face * thick, 2.0 * face + around * thick};
  };
  const double whole = 31.0 * 15.0 - pi * radius * radius;

  // The seed above the disc, nearer to the cap of the disc left over the plate than to either piece.
  Document document = seededPlate({-1.5, 6.9166666667});
  // The seam of the bore counts.
  checkStats(document, 7, 15, whole * thick, 2.0 * whole + thick * (2.0 * (31.0 + 15.0) + 2.0 * pi * radius));
  document.add("chamfer", {{"edges", {"edge(extrude:2:end|extrude:2:side:14)"}}, {"distance", 2.0}});
  document.updateExpression("h", "11.25", "");
  const auto [left, leftArea] = piece(11.25, true);
  checkStats(document, 7, 15, left - 2.0 * 11.25, leftArea + 11.25 * (2.0 * std::numbers::sqrt2 - 4.0) - 4.0);
  document.makeCurrent(2);
  checkStats(document, 6, 12, left, leftArea);
  document.makeCurrent(0);
  checkSound(document);

  Document mirrored = seededPlate({1.5, 6.9166666667});
  mirrored.updateExpression("h", "11.25", "");
  const auto [right, rightArea] = piece(11.25, false);
  checkStats(mirrored, 6, 12, right, rightArea);
  checkSound(mirrored);
}

TEST_CASE("a part file of version 1 opens with expressions only for dimensions given as formulas") {
  Document original;
  original.addExpression({"p6", "12", "length"});
  original.add("sketch", namedWidth("p6 * 2", "w"));
  original.add("extrude", {{"sketch", 1}, {"end", 10.0}});
  Json file = Json::parse(original.save());
  CHECK(file["version"] == 4);
  // As the interface wrote them before: every dimension named p<id>, here clashing with the part.
  file["version"] = 1;
  file["features"][0]["params"]["constraints"][5]["name"] = "p6";
  file["features"][0]["params"]["constraints"][6]["name"] = "p7";
  const Document opened = Document::load(file.dump());
  const Json constraints = opened.state()["features"][0]["params"]["constraints"];
  CHECK_FALSE(constraints[6].contains("name"));
  const std::string renamed = constraints[5]["name"].get<std::string>();
  CHECK(renamed != "p6");
  CHECK(expression(opened, renamed)["value"] == 24.0);
  CHECK(expression(opened, "p6")["value"] == 12.0);
  CHECK(opened.state()["expressions"].size() == 2);
  CHECK_THAT(volume(opened), WithinRel(24.0 * 25.0 * 10.0, 1e-9));
  CHECK(Json::parse(opened.save())["version"] == 4);
}

TEST_CASE("a sketch whose expressions are used elsewhere cannot be deleted alone, and its users are its dependents") {
  Document document;
  document.add("sketch", namedWidth(40.0, "p0"));
  document.add("extrude", {{"sketch", 1}, {"end", 10.0}});
  // A second sketch with nothing drawn on the first: only its formula uses p0.
  Json second = namedWidth("p0 / 2", "q");
  document.add("sketch", second);
  CHECK(document.dependents(1) == std::vector<std::uint32_t>{2, 3});
  CHECK(contains(refusal([&] { document.remove(1); }), "feature 1 (sketch) cannot be deleted: its expression p0 is used by feature 3 (sketch)"));
  document.remove(3);
  document.addExpression({"half", "p0 / 2", "length"});
  CHECK(contains(refusal([&] { document.remove(1); }), "its expression p0 is used by expression half"));
  CHECK(document.state()["features"].size() == 2);
  document.removeExpression("half");
  document.remove(2);
  document.remove(1);
  CHECK(document.expressions().empty());
}

TEST_CASE("an expression of a sketch is held to the ranges of its dimension, and keeps no value it does not have") {
  Document document;
  Json lines = namedWidth(40.0, "w");
  lines["constraints"][2] = {{"id", 3}, {"type", "angle"}, {"refs", {11, 12}}, {"value", 90.0}, {"name", "turn"}};
  document.add("sketch", lines);
  CHECK(contains(refusal([&] { document.updateExpression("w", "-5", ""); }), "a dimension must be greater than 0, and w would be -5"));
  CHECK(contains(refusal([&] { document.updateExpression("w", "0", ""); }), "greater than 0"));
  CHECK(contains(refusal([&] { document.updateExpression("turn", "200", ""); }), "between 0 and 180 degrees"));
  CHECK(widthOf(document.state())["value"] == 40.0);
  // A formula that names nothing, as a file may hold, has no value: the dimension cannot be left with one.
  Json file = Json::parse(document.save());
  file["features"][0]["params"]["constraints"][6]["value"] = "missing * 2";
  file["features"][0]["params"]["constraints"][6]["name"] = "d";
  Document broken = Document::load(file.dump());
  CHECK(contains(refusal([&] { broken.removeExpression("d"); }), "has no value"));
  CHECK(broken.state()["features"][0]["params"]["constraints"][6]["name"] == "d");
}

TEST_CASE("names of expressions differ by more than case") {
  Document document;
  document.addExpression({"width", "60", "length"});
  document.add("sketch", namedWidth(40.0, "p0"));
  CHECK(contains(refusal([&] { document.addExpression({"P0", "1", "none"}); }), "already exists"));
  CHECK(contains(refusal([&] { document.addExpression({"WIDTH", "1", "none"}); }), "already exists"));
  CHECK(contains(refusal([&] { document.renameExpression("p0", "Width"); }), "already exists"));
  CHECK(contains(refusal([&] { document.add("sketch", namedWidth(10.0, "Width")); }), "already exists"));
  document.renameExpression("width", "Width");
  CHECK(expression(document, "Width")["value"] == 60.0);

  // A file where they clash opens with the dimension renamed, and says so.
  Json file = Json::parse(document.save());
  file["features"][0]["params"]["constraints"][5]["name"] = "WIDTH";
  const Document opened = Document::load(file.dump());
  const std::string renamed = opened.state()["features"][0]["params"]["constraints"][5]["name"].get<std::string>();
  CHECK(renamed == "p0");
  REQUIRE(opened.loadProblems().size() == 1);
  CHECK(opened.loadProblems()[0]["type"] == "expression");
  CHECK(opened.loadProblems()[0]["name"] == "WIDTH");
  CHECK(opened.loadProblems()[0]["renamed"] == "p0");
  CHECK(expression(opened, "p0")["value"] == 40.0);
}

TEST_CASE("version 1 reference dimensions lose their names, and a saved session of version 1 migrates its history") {
  Document original;
  original.add("sketch", driven(40.0, 25.0));
  original.add("extrude", {{"sketch", 1}, {"end", 10.0}});
  original.update(1, driven("30", 25.0));
  Json archive = original.archive(true);
  Json content = Json::parse(archive["content"].get<std::string>());
  content["version"] = 1;
  auto v1 = [](Json& snapshot) {
    if (snapshot["features"].empty()) {
      return;
    }
    Json& constraints = snapshot["features"][0]["params"]["constraints"];
    constraints[5]["name"] = "p6";
    constraints[6]["name"] = "p7";
    snapshot["features"][0]["params"]["references"] = {{{"id", 8}, {"type", "length"}, {"refs", {13}}, {"value", 40.0}, {"name", "p8"}}};
  };
  v1(content);
  archive["content"] = content.dump();
  for (Json& snapshot : archive["undo"]) {
    v1(snapshot);
  }
  Document restored = Document::fromArchive(archive);
  auto check = [](const Json& state, const Json& width) {
    const Json& params = state["features"][0]["params"];
    CHECK(params["constraints"][5]["value"] == width);
    CHECK(params["constraints"][5].contains("name") == width.is_string());
    CHECK_FALSE(params["constraints"][6].contains("name"));
    CHECK_FALSE(params["references"][0].contains("name"));
  };
  check(restored.state(), Json("30"));
  CHECK(expression(restored, "p6")["value"] == 30.0);
  restored.undo();
  check(restored.state(), Json(40.0));
  CHECK(restored.state()["expressions"].empty());
  restored.redo();
  check(restored.state(), Json("30"));
  CHECK_THAT(volume(restored), WithinRel(30.0 * 25.0 * 10.0, 1e-9));
}

TEST_CASE("the relations of an associative pattern keep what ties them together through a save, and drive the profile") {
  // The right side of a rectangle is its left side carried along a construction line by the pitch.
  Json sketch = rectangle(datum("XY"), 0.0, 0.0, 40.0, 25.0);
  sketch["entities"].push_back(point(5, 0.0, -10.0));
  sketch["entities"].push_back(point(6, 10.0, -10.0));
  sketch["entities"].push_back({{"id", 15}, {"type", "line"}, {"p1", 5}, {"p2", 6}, {"construction", true}});
  sketch["constraints"] = {{{"id", 1}, {"type", "coincident"}, {"refs", {1, 0}}},
                           {{"id", 2}, {"type", "vertical"}, {"refs", {14}}},
                           {{"id", 3}, {"type", "length"}, {"refs", {14}}, {"value", 25.0}},
                           {{"id", 4}, {"type", "fixed"}, {"refs", {5}}},
                           {{"id", 5}, {"type", "fixed"}, {"refs", {6}}},
                           {{"id", 6}, {"type", "translated"}, {"refs", {1, 2, 15}}, {"value", 40.0}, {"copy", 9}, {"step", 1}},
                           {{"id", 7}, {"type", "translated"}, {"refs", {4, 3, 15}}, {"value", 40.0}, {"copy", 9}, {"step", 1}}};
  Document original;
  original.add("sketch", sketch);
  original.add("extrude", {{"sketch", 1}, {"end", 10.0}});
  CHECK(infoOf(original, 1)["dof"] == 0);
  CHECK_THAT(volume(original), WithinRel(40.0 * 25.0 * 10.0, 1e-9));

  Document opened = Document::load(original.save());
  const Json constraints = opened.state()["features"][0]["params"]["constraints"];
  CHECK(constraints[5]["copy"] == 9);
  CHECK(constraints[6]["step"] == 1);
  CHECK_THAT(volume(opened), WithinRel(40.0 * 25.0 * 10.0, 1e-9));

  sketch["constraints"][5]["value"] = 30.0;
  sketch["constraints"][6]["value"] = 30.0;
  opened.update(1, sketch);
  CHECK(infoOf(opened, 1)["solved"] == true);
  CHECK_THAT(volume(opened), WithinRel(30.0 * 25.0 * 10.0, 1e-9));
}

TEST_CASE("the numeric parameters of a feature asking for names are expressions of the part") {
  Document document;
  document.addExpression({"len", "30", "length"});
  document.add("block", {{"dx", 10.0}, {"dy", "len"}, {"dz", 5.0}, {"expressionNames", {{"dz", "height"}}}});
  CHECK(document.state()["features"][0]["params"]["expressionNames"] == Json{{"dx", "p0"}, {"dy", "p1"}, {"dz", "height"}});
  const Json p1 = expression(document, "p1");
  CHECK(p1["formula"] == "len");
  CHECK(p1["value"] == 30.0);
  CHECK(p1["unit"] == "length");
  CHECK(p1["owner"] == 1);
  CHECK(p1["parameter"] == "dy");
  CHECK_FALSE(p1.contains("dimension"));
  CHECK(expression(document, "len")["usedBy"]["expressions"] == Json::array({"p1"}));
  CHECK(expression(document, "len")["usedBy"]["features"] == Json::array({1}));
  CHECK(document.state()["expressions"].size() == 4);
  CHECK_THAT(volume(document), WithinRel(10.0 * 30.0 * 5.0, 1e-9));

  // Edited through its expression: the parameter takes the formula and the block follows, one step of undo.
  document.updateExpression("height", "len / 3", "");
  CHECK(document.state()["features"][0]["params"]["dz"] == "len / 3");
  const auto stats = document.solid()->stats();
  CHECK(stats.valid);
  CHECK(stats.faces == 6);
  CHECK(stats.edges == 12);
  CHECK_THAT(stats.volume, WithinRel(10.0 * 30.0 * 10.0, 1e-9));
  CHECK_THAT(stats.area, WithinRel(2.0 * (10.0 * 30.0 + 10.0 * 10.0 + 30.0 * 10.0), 1e-9));
  document.updateExpression("p0", "20", "");
  CHECK(document.state()["features"][0]["params"]["dx"] == 20.0);
  CHECK_THAT(volume(document), WithinRel(20.0 * 30.0 * 10.0, 1e-9));
  document.undo();
  CHECK_THAT(volume(document), WithinRel(10.0 * 30.0 * 10.0, 1e-9));
  CHECK_THROWS(document.updateExpression("height", "height + 1", ""));
  CHECK_THAT(volume(document), WithinRel(10.0 * 30.0 * 10.0, 1e-9));

  // A later feature takes the next number; a parameter given again keeps its name when the dialog sends none.
  document.add("block", {{"origin", {0.0, 0.0, 50.0}}, {"dx", "p0 * 2"}, {"dy", 1.0}, {"dz", 1.0}, {"expressionNames", Json::object()}});
  CHECK(document.state()["features"][1]["params"]["expressionNames"] == Json{{"dx", "p2"}, {"dy", "p3"}, {"dz", "p4"}});
  CHECK(expression(document, "p2")["value"] == 20.0);
  document.update(2, {{"origin", {0.0, 0.0, 50.0}}, {"dx", "p0 * 2"}, {"dy", 2.0}, {"dz", 1.0}});
  CHECK(expression(document, "p3")["value"] == 2.0);
  CHECK(expression(document, "p3")["owner"] == 2);

  // Renamed: the feature keeps the new name and every formula follows.
  document.renameExpression("p0", "width");
  CHECK(document.state()["features"][0]["params"]["expressionNames"]["dx"] == "width");
  CHECK(document.state()["features"][1]["params"]["dx"] == "width * 2");
  CHECK(expression(document, "p2")["formula"] == "width * 2");
  CHECK(expression(document, "p2")["value"] == 20.0);
  CHECK(expression(document, "p0").is_null());

  // It goes with its feature only: the feature reading it is a dependent, and deleting the owner alone is refused.
  CHECK_THROWS_WITH(document.removeExpression("p3"), Catch::Matchers::ContainsSubstring("goes with its feature"));
  CHECK(document.dependents(1) == std::vector<std::uint32_t>{2});
  CHECK_THROWS_WITH(document.remove(1), Catch::Matchers::ContainsSubstring("width"));
  document.remove(2);
  CHECK(expression(document, "p3").is_null());
  document.remove(1);
  CHECK(document.state()["expressions"].size() == 1);

  // A name taken, or one that cannot name, is refused; a number once given is never given again.
  const auto cube = [](Json names) { return Json{{"dx", 1.0}, {"dy", 1.0}, {"dz", 1.0}, {"expressionNames", std::move(names)}}; };
  CHECK_THROWS_WITH(document.add("block", cube({{"dx", "len"}})), Catch::Matchers::ContainsSubstring("already exists"));
  CHECK_THROWS_WITH(document.add("block", cube({{"dx", "2x"}})), Catch::Matchers::ContainsSubstring("cannot name"));
  CHECK_THROWS_WITH(document.add("block", cube({{"dx", "a"}, {"dy", "A"}})), Catch::Matchers::ContainsSubstring("two values"));
  CHECK(document.features().empty());
  document.add("block", cube(Json::object()));
  CHECK(document.state()["features"][0]["params"]["expressionNames"] == Json{{"dx", "p5"}, {"dy", "p6"}, {"dz", "p7"}});

  // The counter is kept in the file; a file written without it goes on after the highest number it uses.
  Document opened = Document::load(document.save());
  opened.add("block", cube(Json::object()));
  CHECK(opened.state()["features"][1]["params"]["expressionNames"]["dx"] == "p8");
  Json older = Json::parse(document.save());
  REQUIRE(older.contains("nextParameter"));
  older.erase("nextParameter");
  Document reopened = Document::load(older.dump());
  reopened.add("block", cube(Json::object()));
  CHECK(reopened.state()["features"][1]["params"]["expressionNames"]["dx"] == "p8");
}

TEST_CASE("an expression of a parameter measures what its feature reads there, in an inch part too") {
  Document document;
  document.setUnits("in");
  document.add("sketch", rectangle(datum("XY"), 0.0, 0.0, 10.0, 30.0));
  document.add("revolve", {{"sketch", 1}, {"axis", datum("Y")}, {"start", {{"value", 0.0}}}, {"end", {{"value", 90.0}}}, {"expressionNames", Json::object()}});
  const Json names = document.state()["features"][1]["params"]["expressionNames"];
  const std::string end = names["end.value"].get<std::string>();
  CHECK(expression(document, names["start.value"].get<std::string>())["unit"] == "angle");
  CHECK(expression(document, end)["unit"] == "angle");
  CHECK(expression(document, end)["value"] == 90.0);
  const auto quarter = document.solid()->stats();
  CHECK(quarter.valid);
  CHECK(quarter.faces == 5);
  CHECK(quarter.edges == 9);
  CHECK_THAT(quarter.volume, WithinRel(pi * 100.0 * 30.0 / 4.0, 1e-9));
  CHECK_THAT(quarter.area, WithinRel(200.0 * pi + 600.0, 1e-9));
  // Degrees stay degrees: no length conversion of the part's units touches them.
  document.updateExpression(end, "180", "");
  CHECK(document.state()["features"][1]["params"]["end"]["value"] == 180.0);
  CHECK(document.solid()->stats().valid);
  CHECK_THAT(volume(document), WithinRel(pi * 100.0 * 30.0 / 2.0, 1e-9));

  // A count is a plain number and a span an angle; the dialog's checks hold when the expression is typed.
  Document patterned;
  patterned.setUnits("in");
  patterned.add("cylinder", {{"diameter", 60.0}, {"height", 10.0}});
  patterned.add("sketch", points(faceRef("cylinder:1:end"), {{20.0, 0.0}}));
  patterned.add("hole", {{"sketch", 2}, {"diameter", 6.0}, {"depthLimit", "throughBody"}, {"expressionNames", Json::object()}});
  patterned.add("pattern", {{"features", {3}},
                            {"layout", "circular"},
                            {"axis", datum("Z")},
                            {"angular", {{"spacing", "countAndSpan"}, {"count", 6}, {"span", 360.0}}},
                            {"expressionNames", Json::object()}});
  const Json counted = patterned.state()["features"][3]["params"]["expressionNames"];
  const std::string count = counted["angular.count"].get<std::string>();
  CHECK(expression(patterned, count)["unit"] == "none");
  CHECK(expression(patterned, counted["angular.span"].get<std::string>())["unit"] == "angle");
  CHECK(expression(patterned, patterned.state()["features"][2]["params"]["expressionNames"]["diameter"].get<std::string>())["unit"] == "length");
  const double disc = pi * 900.0 * 10.0;
  const double through = pi * 9.0 * 10.0;
  CHECK_THAT(volume(patterned), WithinRel(disc - 6.0 * through, 1e-9));
  patterned.updateExpression(count, "3", "");
  const auto three = patterned.solid()->stats();
  CHECK(three.valid);
  CHECK(three.faces == 3 + 3);
  CHECK_THAT(three.volume, WithinRel(disc - 3.0 * through, 1e-9));
  CHECK_THROWS_WITH(patterned.updateExpression(count, "2.5", ""), Catch::Matchers::ContainsSubstring("whole number"));
  CHECK(expression(patterned, count)["value"] == 3.0);
}

TEST_CASE("a value of a feature that goes is refused while read, and names follow the items of a list") {
  Document document = block();
  const std::string frontRight = "edge(extrude:2:side:11|extrude:2:side:12)";
  const std::string backLeft = "edge(extrude:2:side:13|extrude:2:side:14)";
  const auto set = [](const std::string& edge, double radius) { return Json{{"edges", {edge}}, {"radius", radius}}; };
  document.add("edgeBlend", {{"sets", {set(frontRight, 2.0), set(backLeft, 3.0)}}, {"expressionNames", {{"sets.1.radius", "back"}}}});
  CHECK(document.state()["features"][2]["params"]["expressionNames"] == Json{{"sets.0.radius", "p0"}, {"sets.1.radius", "back"}});
  document.addExpression({"twice", "back * 2", "length"});

  CHECK_THROWS_WITH(document.update(3, {{"sets", {set(frontRight, 2.0)}}}), Catch::Matchers::ContainsSubstring("expression twice"));
  CHECK(expression(document, "back")["parameter"] == "sets.1.radius");

  // The first set removed: the second, now first, keeps its name.
  document.update(3, {{"sets", {set(backLeft, 3.0)}}});
  CHECK(document.state()["features"][2]["params"]["expressionNames"] == Json{{"sets.0.radius", "back"}});
  CHECK(expression(document, "twice")["value"] == 6.0);
  const auto blended = document.solid()->stats();
  CHECK(blended.valid);
  CHECK(blended.faces == 7);
  CHECK(blended.edges == 15);
  CHECK_THAT(blended.volume, WithinRel(blockVolume - 9.0 * (1.0 - pi / 4.0) * height, 1e-9));

  // A set put back in front: the name moves with its set, and the new one takes a number not given before.
  document.update(3, {{"sets", {set(frontRight, 2.0), set(backLeft, 3.0)}}});
  CHECK(document.state()["features"][2]["params"]["expressionNames"] == Json{{"sets.0.radius", "p1"}, {"sets.1.radius", "back"}});

  // A value of an extrusion that goes, its limit becoming Through All, is refused while read.
  Document extruded;
  extruded.add("sketch", rectangle(datum("XY"), 0.0, 0.0, 10.0, 10.0));
  extruded.add("extrude", {{"sketch", 1}, {"end", {{"type", "value"}, {"value", 5.0}}}, {"expressionNames", {{"end.value", "tall"}}}});
  extruded.addExpression({"half", "tall / 2", "length"});
  CHECK_THROWS_WITH(extruded.update(2, {{"sketch", 1}, {"end", {{"type", "throughAll"}}}}), Catch::Matchers::ContainsSubstring("expression half"));
  CHECK(expression(extruded, "tall")["value"] == 5.0);
}

TEST_CASE("a value changed through its expression is refused when a feature reading it would fail") {
  Document document;
  document.add("block", {{"dx", 10.0}, {"dy", 10.0}, {"dz", 10.0}, {"expressionNames", {{"dx", "side"}}}});
  document.add("block", {{"origin", {0.0, 0.0, 50.0}}, {"dx", "side - 5"}, {"dy", 1.0}, {"dz", 1.0}, {"expressionNames", Json::object()}});
  CHECK_THROWS_WITH(document.updateExpression("side", "4", ""), Catch::Matchers::ContainsSubstring("feature 2 (block) reads it"));
  CHECK(document.state()["features"][0]["params"]["dx"] == 10.0);
  CHECK_THROWS_WITH(document.updateExpression("side", "0", ""), Catch::Matchers::ContainsSubstring("strictly positive"));
  document.updateExpression("side", "20", "");
  const auto stats = document.solid()->stats();
  CHECK(stats.valid);
  CHECK(stats.faces == 6);
  CHECK(stats.edges == 12);
  CHECK_THAT(stats.volume, WithinRel(20.0 * 10.0 * 10.0, 1e-9));
  CHECK_THAT(stats.area, WithinRel(2.0 * (200.0 + 100.0 + 200.0), 1e-9));
  CHECK_THAT(volume(document, "2"), WithinRel(15.0, 1e-9));
}

TEST_CASE("a feature without names, as in an older file, has no expressions until it asks for them") {
  Document document;
  document.add("block", {{"dx", 10.0}, {"dy", 20.0}, {"dz", 5.0}});
  CHECK(document.expressions().empty());
  const Document opened = Document::load(document.save());
  CHECK(opened.expressions().empty());
  CHECK_THAT(volume(opened), WithinRel(10.0 * 20.0 * 5.0, 1e-9));
  document.update(1, {{"dx", 10.0}, {"dy", 20.0}, {"dz", 5.0}, {"expressionNames", Json::object()}});
  CHECK(document.expressions().size() == 3);
  const Document reopened = Document::load(document.save());
  REQUIRE(reopened.expressions().size() == 3);
  CHECK(reopened.expressions()[2].parameter == "dz");
}
