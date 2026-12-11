// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "model/materials.hpp"
#include "assembly_support.hpp"
#include <set>
#include "wireframe_support.hpp"
#include "facets.hpp"

using namespace support;

namespace {

// The block, 40 x 25 x 20, and a second body apart, 10 x 10 x 10: bodies "2" and "4".
Document twoBlocks() {
  Document document = block();
  document.add("sketch", rectangle(datum("XY"), 100.0, 0.0, 110.0, 10.0));
  document.add("extrude", {{"sketch", 3}, {"end", 10.0}, {"boolean", "none"}});
  return document;
}

constexpr double smallVolume = 1000.0;

double massOf(const Document& document, const std::string& body) { return document.measure("body", {{"body", body}})["mass"].get<double>(); }

Json bodyState(const Document& document, const std::string& name) {
  const Json state = document.state();
  for (const Json& body : state["bodies"]) {
    if (body["name"] == name) {
      return body;
    }
  }
  return {};
}

const Json oakish = {{"name", "Beech"},         {"category", "Wood"},         {"density", 720.0},
                     {"youngsModulus", 14.0e9}, {"poissonRatio", 0.3},        {"thermalExpansion", 4.0e-6},
                     {"color", {0.7, 0.5, 0.3}}};

}  // namespace

TEST_CASE("the material library holds the usual engineering materials, in SI units, sound") {
  const Json& library = model::materialLibrary();
  REQUIRE(library.size() == 35);
  std::set<std::string> names;
  std::set<std::string> categories;
  for (const Json& record : library) {
    INFO(record.dump());
    CHECK(model::checkedMaterial(record) == record);
    names.insert(record["name"].get<std::string>());
    categories.insert(record["category"].get<std::string>());
  }
  CHECK(names.size() == library.size());
  CHECK(categories == std::set<std::string>{"Aluminium", "Cast Iron", "Copper Alloy", "Elastomer", "Glass", "Plastic", "Stainless Steel", "Steel", "Titanium", "Wood"});
  const Json* steel = model::libraryMaterial("Steel S235JR");
  REQUIRE(steel != nullptr);
  CHECK((*steel)["density"] == 7850.0);
  CHECK_THAT((*steel)["youngsModulus"].get<double>(), WithinRel(210.0e9, 1e-12));
  CHECK_THAT((*steel)["yieldStrength"].get<double>(), WithinRel(235.0e6, 1e-12));
  CHECK_THAT((*steel)["thermalExpansion"].get<double>(), WithinRel(12.0e-6, 1e-12));
  // Grey cast iron has no yield point: the field is absent rather than made up.
  CHECK(!model::libraryMaterial("Grey Cast Iron EN-GJL-250")->contains("yieldStrength"));
  CHECK(model::libraryMaterial("Unobtainium") == nullptr);
  CHECK(contains(refusal([] { model::checkedMaterial({{"name", "x"}, {"category", "y"}, {"density", 1.0}, {"youngsModulus", 1.0}, {"poissonRatio", 0.5}, {"thermalExpansion", 0.0}}); }), "Poisson"));
  CHECK(contains(refusal([] { model::checkedMaterial({{"name", ""}, {"category", "y"}}); }), "a name"));
}

TEST_CASE("Measure Body of a solid gives its box as two corners, as for a facet body") {
  const Document document = block();
  const Json measured = document.measure("body", {{"body", "2"}});
  REQUIRE(measured["box"].is_array());
  REQUIRE(measured["box"].size() == 2);
  for (int k = 0; k < 3; ++k) {
    CHECK_THAT(measured["box"][0][k].get<double>(), WithinAbs(0.0, 1e-6));
  }
  CHECK_THAT(measured["box"][1][0].get<double>(), WithinAbs(width, 1e-6));
  CHECK_THAT(measured["box"][1][1].get<double>(), WithinAbs(depth, 1e-6));
  CHECK_THAT(measured["box"][1][2].get<double>(), WithinAbs(height, 1e-6));
  CHECK_THAT(measured["volume"].get<double>(), WithinRel(width * depth * height, 1e-9));
  CHECK_THAT(measured["area"].get<double>(), WithinRel(2.0 * (width * depth + width * height + depth * height), 1e-9));
  CHECK(measured["kind"] == "solid");
  const kernel::ShapeStats stats = bodyOf(document, "2").stats();
  CHECK(stats.faces == 6);
  CHECK(stats.edges == 12);
  CHECK(stats.valid);
}

TEST_CASE("Assign Materials: per body, with the part's default for the bodies that name none; mass follows") {
  Document document = twoBlocks();
  REQUIRE(document.bodies().size() == 2);
  // No material: Default steel.
  CHECK_THAT(massOf(document, "2"), WithinRel(blockVolume * 7.83064e-6, 1e-12));
  CHECK(!bodyState(document, "2").contains("material"));

  document.assignMaterial({"2"}, false, "Aluminium 6061-T6");
  CHECK_THAT(massOf(document, "2"), WithinRel(blockVolume * 2700e-9, 1e-12));
  CHECK_THAT(massOf(document, "4"), WithinRel(smallVolume * 7.83064e-6, 1e-12));
  const Json measured = document.measure("body", {{"body", "2"}});
  CHECK(measured["material"] == "Aluminium 6061-T6");
  CHECK(measured["materialSource"] == "body");
  CHECK_THAT(measured["density"].get<double>(), WithinRel(2.7e-6, 1e-12));
  CHECK(bodyState(document, "2")["material"] == Json({{"name", "Aluminium 6061-T6"}, {"source", "body"}, {"density", 2700.0}, {"densitySource", "material"}}));

  // The part's default reaches the body without one, not the one with its own.
  document.assignMaterial({}, true, "Brass CuZn39Pb3");
  CHECK_THAT(massOf(document, "4"), WithinRel(smallVolume * 8470e-9, 1e-12));
  CHECK(document.measure("body", {{"body", "4"}})["materialSource"] == "part");
  CHECK_THAT(massOf(document, "2"), WithinRel(blockVolume * 2700e-9, 1e-12));
  CHECK(document.state()["materials"]["part"] == "Brass CuZn39Pb3");

  // Remove Material on the body: it takes the part's default.
  document.assignMaterial({"2"}, false, "");
  CHECK_THAT(massOf(document, "2"), WithinRel(blockVolume * 8470e-9, 1e-12));
  document.undo();
  CHECK_THAT(massOf(document, "2"), WithinRel(blockVolume * 2700e-9, 1e-12));
  document.undo();
  CHECK_THAT(massOf(document, "4"), WithinRel(smallVolume * 7.83064e-6, 1e-12));
  document.redo();

  // Kept in the part file.
  const Document reopened = Document::load(document.save());
  CHECK_THAT(massOf(reopened, "2"), WithinRel(blockVolume * 2700e-9, 1e-12));
  CHECK_THAT(massOf(reopened, "4"), WithinRel(smallVolume * 8470e-9, 1e-12));
  CHECK(reopened.partMaterial() == "Brass CuZn39Pb3");

  // A density typed on the body counts only for a material the part does not know; assigning a material takes it away.
  document.setBodyAttributes("4", {{"material", "Brass CuZn39Pb3"}, {"density", 1.0e-6}});
  CHECK_THAT(massOf(document, "4"), WithinRel(smallVolume * 8470e-9, 1e-12));
  CHECK(bodyState(document, "4")["material"]["densitySource"] == "material");
  document.setBodyAttributes("4", {{"material", "brass (old file)"}});
  CHECK_THAT(massOf(document, "4"), WithinRel(smallVolume * 1.0e-6, 1e-12));
  CHECK(document.measure("body", {{"body", "4"}})["densitySource"] == "body");
  document.assignMaterial({"4"}, false, "PEEK");
  CHECK_THAT(massOf(document, "4"), WithinRel(smallVolume * 1300e-9, 1e-12));
  CHECK(!bodyState(document, "4")["attributes"].contains("density"));

  const std::size_t steps = document.steps();
  CHECK(contains(refusal([&] { document.assignMaterial({"2"}, false, "Unobtainium"); }), "no material named Unobtainium"));
  CHECK(contains(refusal([&] { document.assignMaterial({"9"}, false, "PEEK"); }), "no body named 9"));
  CHECK(contains(refusal([&] { document.assignMaterial({}, false, "PEEK"); }), "select the bodies"));
  CHECK(document.steps() == steps);
}

TEST_CASE("local materials: created, copied from the library, edited, renamed with their uses, kept in the part") {
  Document document = twoBlocks();
  document.saveLocalMaterial(oakish, "");
  document.assignMaterial({"4"}, false, "Beech");
  CHECK_THAT(massOf(document, "4"), WithinRel(smallVolume * 720e-9, 1e-12));
  // Editing the local material moves the mass of its bodies.
  Json heavier = oakish;
  heavier["density"] = 800.0;
  heavier["name"] = "Beech, steamed";
  document.saveLocalMaterial(heavier, "Beech");
  CHECK_THAT(massOf(document, "4"), WithinRel(smallVolume * 800e-9, 1e-12));
  CHECK(document.measure("body", {{"body", "4"}})["material"] == "Beech, steamed");
  // A copy of a library material, renamed, is local and editable.
  Json copy = *model::libraryMaterial("Steel C45");
  copy["name"] = "Steel C45 (supplier X)";
  copy["density"] = 7870.0;
  document.saveLocalMaterial(copy, "");
  document.assignMaterial({"2"}, false, "Steel C45 (supplier X)");
  CHECK_THAT(massOf(document, "2"), WithinRel(blockVolume * 7870e-9, 1e-12));
  CHECK(document.state()["materials"]["local"].size() == 2);

  const Document reopened = Document::load(document.save());
  CHECK(reopened.localMaterials() == document.localMaterials());
  CHECK_THAT(massOf(reopened, "4"), WithinRel(smallVolume * 800e-9, 1e-12));

  const std::size_t steps = document.steps();
  CHECK(contains(refusal([&] { document.saveLocalMaterial(*model::libraryMaterial("PEEK"), ""); }), "the library has a material named PEEK"));
  CHECK(contains(refusal([&] { document.saveLocalMaterial(copy, ""); }), "already has a material named"));
  CHECK(contains(refusal([&] { document.saveLocalMaterial(oakish, "PEEK"); }), "library materials are copied, not edited"));
  CHECK(document.steps() == steps);
  // In use: deleted all the same, its body back to the default density, in one step of undo.
  document.removeLocalMaterial("Beech, steamed");
  CHECK(document.steps() == steps + 1);
  CHECK(document.localMaterials().size() == 1);
  CHECK(!bodyState(document, "4").contains("material"));
  CHECK_THAT(massOf(document, "4"), WithinRel(smallVolume * 7.83064e-6, 1e-12));
  CHECK(document.measure("body", {{"body", "2"}})["material"] == "Steel C45 (supplier X)");
  document.undo();
  CHECK(document.localMaterials().size() == 2);
  CHECK(document.measure("body", {{"body", "4"}})["material"] == "Beech, steamed");
  CHECK_THAT(massOf(document, "4"), WithinRel(smallVolume * 800e-9, 1e-12));
}

TEST_CASE("the material protocol: the library, assignment and local materials through the session") {
  protocol::Session session("test");
  CHECK(assembled::call(session, "material.library", Json::object())["materials"].size() == 35);
  const auto doc = assembled::call(session, "doc.create")["doc"].get<std::uint32_t>();
  assembled::call(session, "feature.add", {{"doc", doc}, {"type", "sketch"}, {"params", rectangle(datum("XY"), 0.0, 0.0, width, depth)}});
  assembled::call(session, "feature.add", {{"doc", doc}, {"type", "extrude"}, {"params", {{"sketch", 1}, {"end", height}}}});
  assembled::call(session, "material.save", {{"doc", doc}, {"material", oakish}});
  assembled::call(session, "material.assign", {{"doc", doc}, {"part", true}, {"material", "Beech"}});
  const Json state = assembled::call(session, "doc.state", {{"doc", doc}});
  CHECK(state["materials"]["part"] == "Beech");
  CHECK(state["bodies"][0]["material"]["source"] == "part");
  CHECK_THAT(assembled::call(session, "measure.body", {{"doc", doc}})["mass"].get<double>(), WithinRel(blockVolume * 720e-9, 1e-12));
  assembled::call(session, "material.assign", {{"doc", doc}, {"part", true}, {"material", nullptr}});
  CHECK(assembled::call(session, "doc.state", {{"doc", doc}})["materials"]["part"].is_null());
  assembled::call(session, "material.remove", {{"doc", doc}, {"name", "Beech"}});
  CHECK(assembled::call(session, "doc.state", {{"doc", doc}})["materials"]["local"].empty());
}

TEST_CASE("a local material held only by bodies no longer there can be deleted, and they come back without it") {
  Document document = twoBlocks();
  document.saveLocalMaterial(oakish, "");
  document.assignMaterial({"4"}, false, "Beech");
  document.setSuppressed(4, true);
  REQUIRE(document.bodies().size() == 1);
  document.removeLocalMaterial("Beech");
  CHECK(document.localMaterials().empty());
  document.setSuppressed(4, false);
  CHECK(!bodyState(document, "4").contains("material"));
  CHECK_THAT(massOf(document, "4"), WithinRel(smallVolume * 7.83064e-6, 1e-12));
}

TEST_CASE("the part default takes away the densities of bodies with no material of their own") {
  Document document = twoBlocks();
  document.setBodyAttributes("4", {{"density", 1.0e-6}, {"color", {0.1, 0.2, 0.3}}});
  CHECK_THAT(massOf(document, "4"), WithinRel(smallVolume * 1.0e-6, 1e-12));
  document.assignMaterial({}, true, "PEEK");
  const Json body = bodyState(document, "4");
  CHECK(!body["attributes"].contains("density"));
  CHECK(body["attributes"].contains("color"));
  CHECK(body["material"] == Json({{"name", "PEEK"}, {"source", "part"}, {"density", 1300.0}, {"densitySource", "material"}}));
  CHECK_THAT(massOf(document, "4"), WithinRel(smallVolume * 1300e-9, 1e-12));
  CHECK(document.measure("body", {{"body", "4"}})["densitySource"] == "material");
}

TEST_CASE("bodies made by a split, a mirror or a pattern copy the material of their source once") {
  Document document = block();
  document.assignMaterial({"2"}, false, "Aluminium 6061-T6");
  document.add("mirrorBody", {{"body", "2"}, {"plane", datum("YZ")}});
  document.add("patternGeometry", {{"body", "2"}, {"layout", "linear"}, {"direction1", {{"direction", axisDatum("Y")}, {"count", 2}, {"pitch", 60.0}}}});
  document.add("datumPlane", {{"type", "yczc"}, {"distance", 20.0}});
  document.add("splitBody", {{"body", "2"}, {"plane", featureRef(5)}});
  const Json state = document.state();
  REQUIRE(state["bodies"].size() == 4);
  for (const Json& body : state["bodies"]) {
    INFO(body["name"]);
    CHECK(body["material"]["name"] == "Aluminium 6061-T6");
    CHECK(body["material"]["source"] == "body");
  }
  // Each copy keeps its own afterwards.
  document.assignMaterial({"2"}, false, "PEEK");
  const Json after = document.state();
  for (const Json& body : after["bodies"]) {
    INFO(body["name"]);
    CHECK(body["material"]["name"] == (body["name"] == "2" ? "PEEK" : "Aluminium 6061-T6"));
  }
  CHECK_THAT(massOf(document, "3"), WithinRel(blockVolume * 2700e-9, 1e-12));
  const Document reopened = Document::load(document.save());
  CHECK(bodyState(reopened, "6")["material"]["name"] == "Aluminium 6061-T6");
  // A source without a material of its own gives none: the copy follows the part default, not a later choice for the source.
  Document plain = block();
  plain.add("mirrorBody", {{"body", "2"}, {"plane", datum("YZ")}});
  plain.assignMaterial({"2"}, false, "PEEK");
  CHECK(!bodyState(plain, "3").contains("material"));
}

TEST_CASE("a change to a part read lightweight replays it first: copies keep the materials they had and the measures follow", "[load]") {
  Document document = block();
  const std::uint32_t mirror = document.add("mirrorBody", {{"body", "2"}, {"plane", datum("YZ")}});
  document.assignMaterial({"2"}, false, "PEEK");
  const std::string model = document.modelKey();
  document.setFacets(model, model::facets::write(kernel::Mesh{}, Json::object(), model, model::facets::componentTolerance));
  Document light = Document::load(document.save(), {}, {}, true);
  REQUIRE(light.lightweight());
  light.update(mirror, {{"body", "2"}, {"plane", datum("XZ")}});
  CHECK_FALSE(light.lightweight());
  CHECK(bodyState(light, "2")["material"]["name"] == "PEEK");
  CHECK(!bodyState(light, "3").contains("material"));

  Document again = Document::load(document.save(), {}, {}, true);
  REQUIRE(again.lightweight());
  again.update(2, {{"sketch", 1}, {"end", 2.0 * height}});
  CHECK_THAT(again.state()["stats"]["volume"].get<double>(), WithinRel(4.0 * blockVolume, 1e-9));
  CHECK(!bodyState(again, "3").contains("material"));
  again.undo();
  CHECK_THAT(again.state()["stats"]["volume"].get<double>(), WithinRel(2.0 * blockVolume, 1e-9));
}

TEST_CASE("material names: case does not tell two apart, a file's clashing names are renamed and reported, an unchanged save is no step") {
  Document document = twoBlocks();
  CHECK(contains(refusal([&] { Json clash = oakish; clash["name"] = "peek"; document.saveLocalMaterial(clash, ""); }), "the library has a material named peek"));
  document.saveLocalMaterial(oakish, "");
  CHECK(contains(refusal([&] { Json clash = oakish; clash["name"] = "BEECH"; document.saveLocalMaterial(clash, ""); }), "already has a material named Beech"));
  const std::size_t steps = document.steps();
  document.saveLocalMaterial(oakish, "Beech");
  CHECK(document.steps() == steps);
  Json renamed = oakish;
  renamed["name"] = "BEECH";
  document.saveLocalMaterial(renamed, "Beech");
  CHECK(document.localMaterials()[0]["name"] == "BEECH");

  Json bad = oakish;
  bad["yieldStrength"] = 90e6;
  bad["tensileStrength"] = 80e6;
  CHECK(contains(refusal([&] { model::checkedMaterial(bad); }), "not above its tensile strength"));
  bad = oakish;
  bad["thermalExpansion"] = 12.0;
  CHECK(contains(refusal([&] { model::checkedMaterial(bad); }), "thermal expansion"));

  // A file whose local materials clash with the library, with each other, or cannot be read.
  Json file = Json::parse(twoBlocks().save());
  Json peek = *model::libraryMaterial("PEEK");
  peek["density"] = 1320.0;
  Json other = oakish;
  other["name"] = "beech";
  Json broken = oakish;
  broken["poissonRatio"] = 0.7;
  broken["name"] = "Broken";
  file["materials"] = {{"local", {peek, oakish, other, broken}}, {"part", "PEEK"}};
  file["bodyAttributes"] = {{"4", {{"material", "PEEK"}}}};
  const Document opened = Document::load(file.dump());
  const Json& local = opened.localMaterials();
  REQUIRE(local.size() == 3);
  CHECK(local[0]["name"] == "PEEK (local)");
  CHECK(local[2]["name"] == "beech (local)");
  CHECK(opened.partMaterial() == "PEEK (local)");
  CHECK_THAT(massOf(opened, "4"), WithinRel(smallVolume * 1320e-9, 1e-12));
  const Json& problems = opened.loadProblems();
  REQUIRE(problems.size() == 3);
  CHECK(problems[0]["renamed"] == "PEEK (local)");
  CHECK(problems[2]["material"] == "Broken");
  CHECK(contains(problems[2]["message"].get<std::string>(), "Poisson"));

  protocol::Session session("test");
  const Json loaded = assembled::call(session, "doc.load", {{"content", file.dump()}});
  CHECK(loaded["problems"].size() == 3);
  CHECK(loaded["problems"][0]["type"] == "material");
}

TEST_CASE("assembly mass and the drawing title block follow the materials of the parts") {
  protocol::Session session("test");
  using assembled::call;
  const auto big = assembled::blockPart(session, "big", 100.0, 100.0, 100.0);
  const auto small = assembled::blockPart(session, "small", 10.0, 10.0, 10.0);
  REQUIRE(call(session, "material.assign", {{"doc", big}, {"bodies", {"1"}}, {"material", "Aluminium 6061-T6"}}).value("error", "").empty());
  REQUIRE(call(session, "material.assign", {{"doc", small}, {"part", true}, {"material", "Steel S235JR"}}).value("error", "").empty());
  const auto sub = assembled::newPart(session, "sub");
  assembled::addComponent(session, sub, small);
  assembled::addComponent(session, sub, small, assembled::at(50.0, 0.0, 0.0));
  const auto top = assembled::newPart(session, "top");
  assembled::addComponent(session, top, big);
  assembled::addComponent(session, top, sub, assembled::at(0.0, 200.0, 0.0));
  const double expected = 1.0e6 * 2700e-9 + 2.0 * 1000.0 * 7850e-9;
  CHECK_THAT(call(session, "measure.body", {{"doc", top}, {"assembly", true}})["mass"].get<double>(), WithinRel(expected, 1e-12));

  const Json created = call(session, "drawing.create", {{"part", big}, {"name", "big_dwg1"}, {"partName", "big"}});
  REQUIRE(created.contains("doc"));
  const auto drawing = created["doc"].get<std::uint32_t>();
  const auto field = [&](const char* key) {
    const Json block = call(session, "drawing.titleBlock", {{"doc", drawing}});
    for (const Json& one : block["fields"]) {
      if (one["key"] == key) {
        return one["value"].get<std::string>();
      }
    }
    return std::string();
  };
  CHECK(field("material") == "Aluminium 6061-T6");
  CHECK(field("mass") == "2.70 kg");
  REQUIRE(call(session, "material.assign", {{"doc", big}, {"bodies", {"1"}}, {"material", "PEEK"}}).value("error", "").empty());
  CHECK(field("material") == "PEEK");
  CHECK(field("mass") == "1.30 kg");
}

TEST_CASE("a library material the part uses is loaded into it, read-only, and keeps its values in the file") {
  Document document = twoBlocks();
  document.assignMaterial({"4"}, false, "PEEK");
  REQUIRE(document.localMaterials().size() == 1);
  const Json loaded = document.localMaterials()[0];
  CHECK(loaded["name"] == "PEEK");
  CHECK(loaded["library"] == true);
  CHECK(loaded["density"] == 1300.0);
  // The part default loads its material too, once.
  document.assignMaterial({}, true, "PEEK");
  document.assignMaterial({"2"}, false, "Aluminium 6061-T6");
  CHECK(document.localMaterials().size() == 2);
  document.undo();
  CHECK(document.localMaterials().size() == 1);

  // Read-only: copied under another name, never edited; deleted only once nothing uses it.
  const std::size_t steps = document.steps();
  Json edited = loaded;
  edited["density"] = 1310.0;
  CHECK(contains(refusal([&] { document.saveLocalMaterial(edited, "PEEK"); }), "library materials are copied, not edited"));
  edited["name"] = "PEEK (supplier Y)";
  CHECK(contains(refusal([&] { document.saveLocalMaterial(edited, "PEEK"); }), "library materials are copied, not edited"));
  CHECK(document.steps() == steps);
  // In use as the part default: deleted, the part left without a default and the copy not loaded again.
  document.removeLocalMaterial("PEEK");
  CHECK(document.state()["materials"]["part"].is_null());
  CHECK(document.localMaterials().empty());
  CHECK(!bodyState(document, "4").contains("material"));
  document.undo();
  CHECK(document.state()["materials"]["part"] == "PEEK");
  REQUIRE(document.localMaterials().size() == 1);
  document.saveLocalMaterial(edited, "");
  REQUIRE(document.localMaterials().size() == 2);
  CHECK(!document.localMaterials()[1].contains("library"));

  // The file keeps the values the part was weighed with, even where the library now says otherwise.
  Json file = Json::parse(document.save());
  file["materials"]["local"][0]["density"] = 1320.0;
  const Document reopened = Document::load(file.dump());
  CHECK(reopened.loadProblems().empty());
  CHECK(reopened.localMaterials()[0]["name"] == "PEEK");
  CHECK(reopened.localMaterials()[0]["library"] == true);
  CHECK_THAT(massOf(reopened, "4"), WithinRel(smallVolume * 1320e-9, 1e-12));
  CHECK_THAT(reopened.measure("body", {{"body", "4"}})["mass"].get<double>(), WithinRel(smallVolume * 1320e-9, 1e-12));

  // A file written before library materials were loaded gets its copies on opening.
  Json older = Json::parse(twoBlocks().save());
  older["bodyAttributes"] = {{"4", {{"material", "PEEK"}}}};
  const Document opened = Document::load(older.dump());
  REQUIRE(opened.localMaterials().size() == 1);
  CHECK(opened.localMaterials()[0]["library"] == true);

  document.assignMaterial({}, true, "");
  document.assignMaterial({"4"}, false, "");
  document.removeLocalMaterial("PEEK");
  REQUIRE(document.localMaterials().size() == 1);
  CHECK(document.localMaterials()[0]["name"] == "PEEK (supplier Y)");
}

TEST_CASE("Measure Body reads the bodies kept built: the one named, else the only one, as a replay finds them") {
  Document document = twoBlocks();
  document.assignMaterial({"2"}, false, "PEEK");
  const Json now = document.measure("body", {{"body", "2"}});
  CHECK_THAT(now["mass"].get<double>(), WithinRel(blockVolume * 1300e-9, 1e-12));
  CHECK(now["material"] == "PEEK");
  CHECK(contains(refusal([&] { document.measure("body", {{"body", "9"}}); }), "must be named"));
  CHECK(contains(refusal([&] { document.measure("body", Json::object()); }), "must be named"));

  // A mirror of the block, feature 5: its body takes the block's material.
  document.add("mirrorBody", {{"body", "2"}, {"plane", datum("YZ")}});
  const Json mirrored = document.measure("body", {{"body", "5"}});
  CHECK_THAT(mirrored["mass"].get<double>(), WithinRel(blockVolume * 1300e-9, 1e-12));
  CHECK(mirrored["material"] == "PEEK");
  CHECK_THAT(mirrored["centroid"][0].get<double>(), WithinAbs(-now["centroid"][0].get<double>(), 1e-9));
  // The same as replaying the part just before the mirror, for a body both have.
  const Json replayed = document.measure("body", {{"body", "4"}, {"before", 5}});
  CHECK_THAT(document.measure("body", {{"body", "4"}})["mass"].get<double>(), WithinRel(replayed["mass"].get<double>(), 1e-12));

  // The block alone current: the only body, measured unnamed, the same as a replay up to it.
  document.makeCurrent(2);
  const Json alone = document.measure("body", Json::object());
  const Json upToBlock = document.measure("body", {{"before", 3}});
  CHECK_THAT(alone["mass"].get<double>(), WithinRel(upToBlock["mass"].get<double>(), 1e-12));
  CHECK_THAT(alone["mass"].get<double>(), WithinRel(blockVolume * 1300e-9, 1e-12));
  CHECK(contains(refusal([&] { document.measure("body", {{"body", "5"}}); }), "must be named"));
  document.makeCurrent(5);

  // Suppressed, the mirror is not measured; undone, it is again.
  document.setSuppressed(5, true);
  CHECK(contains(refusal([&] { document.measure("body", {{"body", "5"}}); }), "must be named"));
  document.undo();
  CHECK_THAT(document.measure("body", {{"body", "5"}})["mass"].get<double>(), WithinRel(blockVolume * 1300e-9, 1e-12));
}

TEST_CASE("a library material held only by a body no longer there can be deleted, and that body comes back with it") {
  Document document = twoBlocks();
  document.assignMaterial({"4"}, false, "PEEK");
  document.setSuppressed(4, true);
  REQUIRE(document.bodies().size() == 1);
  REQUIRE(document.localMaterials().size() == 1);
  document.removeLocalMaterial("PEEK");
  CHECK(document.localMaterials().empty());
  // Opening the part does not bring it back while the body is away.
  CHECK(Document::load(document.save()).localMaterials().empty());
  document.setSuppressed(4, false);
  CHECK(bodyState(document, "4")["material"]["name"] == "PEEK");
  CHECK_THAT(massOf(document, "4"), WithinRel(smallVolume * 1300e-9, 1e-12));
  REQUIRE(document.localMaterials().size() == 1);
  CHECK(document.localMaterials()[0]["library"] == true);
}

TEST_CASE("a second copy of a library material in a file is renamed and becomes an ordinary local material") {
  Document document = twoBlocks();
  document.assignMaterial({"4"}, false, "PEEK");
  Json file = Json::parse(document.save());
  file["materials"]["local"].push_back(file["materials"]["local"][0]);
  const Document opened = Document::load(file.dump());
  REQUIRE(opened.localMaterials().size() == 2);
  CHECK(opened.localMaterials()[0]["library"] == true);
  CHECK(opened.localMaterials()[1]["name"] == "PEEK (local)");
  CHECK(!opened.localMaterials()[1].contains("library"));
  CHECK(opened.loadProblems().size() == 1);
  CHECK(bodyState(opened, "4")["material"]["name"] == "PEEK");
}

TEST_CASE("a file naming a library material by its former name opens with the current one") {
  Document document = twoBlocks();
  document.assignMaterial({"4"}, false, "Bronze CW453K (CuSn8)");
  document.assignMaterial({}, true, "Aluminium Bronze CW307G (CuAl10Ni5Fe4)");
  Json file = Json::parse(document.save());
  file["bodyAttributes"]["4"]["material"] = "Bronze CuSn8";
  file["materials"]["part"] = "Aluminium Bronze CuAl10Fe5Ni5";
  REQUIRE(file["materials"]["local"].size() == 2);
  for (Json& record : file["materials"]["local"]) {
    record["name"] = record["name"] == "Bronze CW453K (CuSn8)" ? "Bronze CuSn8" : "Aluminium Bronze CuAl10Fe5Ni5";
  }
  const Document reopened = Document::load(file.dump());
  CHECK(reopened.loadProblems().empty());
  CHECK(reopened.state()["materials"]["part"] == "Aluminium Bronze CW307G (CuAl10Ni5Fe4)");
  CHECK(bodyState(reopened, "4")["material"]["name"] == "Bronze CW453K (CuSn8)");
  REQUIRE(reopened.localMaterials().size() == 2);
  for (const Json& record : reopened.localMaterials()) {
    CHECK(record["library"] == true);
  }
  CHECK_THAT(massOf(reopened, "4"), WithinRel(smallVolume * 8790e-9, 1e-12));
  CHECK_THAT(massOf(reopened, "2"), WithinRel(blockVolume * 7600e-9, 1e-12));

  // A file older than library copies names the material only.
  Json older = Json::parse(twoBlocks().save());
  older["bodyAttributes"] = {{"4", {{"material", "Bronze CuSn8"}}}};
  const Document opened = Document::load(older.dump());
  REQUIRE(opened.localMaterials().size() == 1);
  CHECK(opened.localMaterials()[0]["name"] == "Bronze CW453K (CuSn8)");
  CHECK(bodyState(opened, "4")["material"]["name"] == "Bronze CW453K (CuSn8)");
  CHECK(model::currentLibraryName("PEEK") == "PEEK");
}

TEST_CASE("a file naming a material taken out of the library keeps its saved copy, or leaves the body unassigned") {
  Document document = twoBlocks();
  document.assignMaterial({"4"}, false, "PEEK");
  Json file = Json::parse(document.save());
  file["bodyAttributes"]["4"]["material"] = "Magnesium AZ31B";
  REQUIRE(file["materials"]["local"].size() == 1);
  Json& copy = file["materials"]["local"][0];
  copy["name"] = "Magnesium AZ31B";
  copy["category"] = "Magnesium";
  copy["density"] = 1770.0;
  const Document reopened = Document::load(file.dump());
  REQUIRE(reopened.localMaterials().size() == 1);
  CHECK(reopened.localMaterials()[0]["name"] == "Magnesium AZ31B");
  CHECK(!reopened.localMaterials()[0].contains("library"));
  REQUIRE(reopened.loadProblems().size() == 1);
  CHECK(reopened.loadProblems()[0]["material"] == "Magnesium AZ31B");
  CHECK(bodyState(reopened, "4")["material"]["name"] == "Magnesium AZ31B");
  CHECK_THAT(massOf(reopened, "4"), WithinRel(smallVolume * 1770e-9, 1e-12));
  CHECK(Json::parse(reopened.save())["materials"]["local"][0]["density"] == 1770.0);

  // A file older than library copies names the material only.
  Json older = Json::parse(twoBlocks().save());
  older["bodyAttributes"] = {{"4", {{"material", "Magnesium AZ31B"}}}};
  older["materials"] = {{"local", Json::array()}, {"part", "Magnesium AZ31B"}};
  const Document opened = Document::load(older.dump());
  CHECK(opened.localMaterials().empty());
  REQUIRE(opened.loadProblems().size() == 1);
  CHECK(opened.loadProblems()[0]["material"] == "Magnesium AZ31B");
  CHECK(!bodyState(opened, "4").value("material", Json::object()).contains("name"));
  CHECK(opened.state()["materials"]["part"].is_null());
}
