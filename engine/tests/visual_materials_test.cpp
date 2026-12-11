// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "model/materials.hpp"
#include "model/visual_materials.hpp"
#include "assembly_support.hpp"
#include <set>
#include "wireframe_support.hpp"

using namespace support;

namespace {

Document twoBlocks() {
  Document document = block();
  document.add("sketch", rectangle(datum("XY"), 100.0, 0.0, 110.0, 10.0));
  document.add("extrude", {{"sketch", 3}, {"end", 10.0}, {"boolean", "none"}});
  return document;
}

Json bodyState(const Document& document, const std::string& name) {
  const Json state = document.state();
  for (const Json& body : state["bodies"]) {
    if (body["name"] == name) {
      return body;
    }
  }
  return {};
}

std::string visualOf(const Document& document, const std::string& body) {
  const Json state = bodyState(document, body);
  return state.contains("visual") && state["visual"].contains("material") ? state["visual"]["material"]["name"].get<std::string>() : "";
}

}  // namespace

TEST_CASE("the visual material library is sound, and every library physical material has a default aspect") {
  const Json& library = model::visualMaterialLibrary();
  REQUIRE(library.size() == 34);
  std::set<std::string> names;
  for (const Json& record : library) {
    INFO(record.dump());
    CHECK(model::checkedVisualMaterial(record) == record);
    names.insert(record["name"].get<std::string>());
  }
  CHECK(names.size() == library.size());
  for (const Json& physical : model::materialLibrary()) {
    INFO(physical["name"]);
    CHECK(model::libraryVisualMaterial(model::defaultVisualMaterial(physical)) != nullptr);
  }
  CHECK(model::defaultVisualMaterial(*model::libraryMaterial("Brass CuZn39Pb3")) == "Brass");
  CHECK(model::defaultVisualMaterial(*model::libraryMaterial("Stainless 1.4301 (304)")) == "Polished Steel");
  CHECK(model::defaultVisualMaterial(*model::libraryMaterial("PA6 (dry)")) == "Matte Plastic White");
  CHECK(model::defaultVisualMaterial(Json{{"name", "Mystery"}, {"category", "Other"}}).empty());
  CHECK(contains(refusal([] { model::checkedVisualMaterial({{"name", "x"}, {"color", {1, 0, 0}}, {"roughness", 2.0}}); }), "roughness"));
  CHECK(contains(refusal([] { model::checkedVisualMaterial({{"name", "x"}, {"color", {1, 0}}}); }), "color"));
  CHECK(contains(refusal([] { model::checkedVisualMaterial({{"color", {1, 0, 0}}}); }), "name"));
  const Json filled = model::checkedVisualMaterial({{"name", "Plain"}, {"color", {0.2, 0.3, 0.4}}, {"extra", 1}});
  CHECK(filled["metalness"] == 0.0);
  CHECK(filled["ior"] == 1.5);
  CHECK(!filled.contains("extra"));
  CHECK(!filled.contains("texture"));
  CHECK((*model::libraryVisualMaterial("Turned Steel"))["texture"] == "turned");
  CHECK(!model::libraryVisualMaterial("Polished Steel")->contains("texture"));
  CHECK(model::checkedVisualMaterial({{"name", "x"}, {"color", {1, 0, 0}}, {"texture", "knurled"}})["texture"] == "knurled");
  CHECK(contains(refusal([] { model::checkedVisualMaterial({{"name", "x"}, {"color", {1, 0, 0}}, {"texture", "wavy"}}); }), "texture"));
}

TEST_CASE("a physical material gives a default aspect, which a visual material assigned replaces") {
  Document document = twoBlocks();
  CHECK(!bodyState(document, "2").contains("visual"));
  document.assignMaterial({"2"}, false, "Aluminium 6061-T6");
  CHECK(visualOf(document, "2") == "Raw Aluminium");
  CHECK(bodyState(document, "2")["visual"]["source"] == "material");
  // A default aspect is not copied into the part: it follows the physical material.
  CHECK(document.visualMaterials().empty());

  document.assignVisualMaterial({"2"}, {}, "Anodized Aluminium Blue", Json());
  CHECK(visualOf(document, "2") == "Anodized Aluminium Blue");
  CHECK(bodyState(document, "2")["visual"]["source"] == "body");
  REQUIRE(document.visualMaterials().size() == 1);
  CHECK(document.visualMaterials()[0] == *model::libraryVisualMaterial("Anodized Aluminium Blue"));
  // The mass is still the physical material's.
  CHECK_THAT(document.measure("body", {{"body", "2"}})["mass"].get<double>(), WithinRel(blockVolume * 2700e-9, 1e-12));
  CHECK(visualOf(document, "4").empty());

  document.assignVisualMaterial({"2"}, {}, "", Json());
  CHECK(visualOf(document, "2") == "Raw Aluminium");
  // The part keeps a material it was given, used or not.
  CHECK(document.visualMaterials().size() == 1);
}

TEST_CASE("a visual material on faces wins over the body's; saved, reopened, undone and redone") {
  Document document = twoBlocks();
  const std::vector<std::string> faces = document.bodies()[0].solid.faceNames();
  REQUIRE(faces.size() == 6);
  document.assignVisualMaterial({"2"}, {}, "Brushed Steel", Json());
  document.assignVisualMaterial({}, {faces[1], faces[4]}, "Glossy Plastic Red", Json());
  Json state = bodyState(document, "2");
  CHECK(state["visual"]["material"]["name"] == "Brushed Steel");
  REQUIRE(state["visual"]["faces"].size() == 2);
  const std::uint32_t first = state["firstFace"].get<std::uint32_t>();
  CHECK(state["visual"]["faces"][0] == Json({{"id", first + 1}, {"name", faces[1]}, {"material", *model::libraryVisualMaterial("Glossy Plastic Red")}}));
  CHECK(state["visual"]["faces"][1]["id"] == first + 4);
  CHECK(document.state()["visualMaterials"].size() == 2);

  const Json custom = {{"name", "Signal Orange"}, {"category", "Paints"}, {"color", {1.0, 0.4, 0.0}}, {"roughness", 0.3}, {"clearcoat", 0.5}};
  document.assignVisualMaterial({"4"}, {}, "Signal Orange", custom);
  CHECK(bodyState(document, "4")["visual"]["material"]["roughness"] == 0.3);

  const Document reopened = Document::load(document.save());
  CHECK(reopened.loadProblems().empty());
  CHECK(reopened.visualMaterials() == document.visualMaterials());
  CHECK(bodyState(reopened, "2")["visual"] == state["visual"]);
  CHECK(bodyState(reopened, "4")["visual"]["material"]["color"] == Json({1.0, 0.4, 0.0}));

  // Edited in place: the record is replaced and its uses follow.
  Json darker = custom;
  darker["color"] = {0.8, 0.3, 0.0};
  document.assignVisualMaterial({}, {}, "", darker);
  CHECK(bodyState(document, "4")["visual"]["material"]["color"] == Json({0.8, 0.3, 0.0}));
  CHECK(document.visualMaterials().size() == 3);
  document.undo();
  CHECK(bodyState(document, "4")["visual"]["material"]["color"] == Json({1.0, 0.4, 0.0}));
  document.undo();
  CHECK(!bodyState(document, "4").contains("visual"));
  document.undo();
  CHECK(!bodyState(document, "2")["visual"].contains("faces"));
  CHECK(document.visualMaterials().size() == 1);
  document.redo();
  CHECK(bodyState(document, "2")["visual"]["faces"].size() == 2);

  document.assignVisualMaterial({}, {faces[1]}, "", Json());
  CHECK(bodyState(document, "2")["visual"]["faces"].size() == 1);
  document.removeVisualMaterial("Glossy Plastic Red");
  CHECK(!bodyState(document, "2")["visual"].contains("faces"));
  CHECK(!bodyState(document, "2")["attributes"].contains("faceVisualMaterials"));
  CHECK(visualOf(document, "2") == "Brushed Steel");
}

TEST_CASE("a visual material follows its body through later features and their undo") {
  Document document = twoBlocks();
  document.assignVisualMaterial({"4"}, {}, "Black Rubber", Json());
  document.add("sketch", rectangle(datum("XY"), 0.0, 0.0, 5.0, 5.0));
  document.add("extrude", {{"sketch", document.features().back().id}, {"end", 30.0}, {"boolean", "none"}});
  CHECK(visualOf(document, "4") == "Black Rubber");
  document.undo();
  document.undo();
  CHECK(visualOf(document, "4") == "Black Rubber");
  document.undo();
  CHECK(visualOf(document, "4").empty());
  CHECK(document.visualMaterials().empty());
}

TEST_CASE("Visual Material refuses what it cannot assign, changing nothing") {
  Document document = twoBlocks();
  const std::size_t steps = document.state()["features"].size();
  CHECK(contains(refusal([&] { document.assignVisualMaterial({"2"}, {}, "Unobtainium", Json()); }), "no visual material"));
  CHECK(contains(refusal([&] { document.assignVisualMaterial({"9"}, {}, "Brass", Json()); }), "no body"));
  CHECK(contains(refusal([&] { document.assignVisualMaterial({}, {"nowhere"}, "Brass", Json()); }), "no face"));
  CHECK(contains(refusal([&] { document.assignVisualMaterial({}, {}, "Brass", Json()); }), "select"));
  CHECK(contains(refusal([&] { document.assignVisualMaterial({"2"}, {}, "Brass", Json{{"name", "Other"}, {"color", {0, 0, 0}}}); }), "not the one"));
  CHECK(contains(refusal([&] { document.removeVisualMaterial("Brass"); }), "no visual material"));
  CHECK(document.visualMaterials().empty());
  CHECK(document.state()["features"].size() == steps);
}

TEST_CASE("an unreadable visual material in a file is reported, never refused") {
  Document document = twoBlocks();
  document.assignVisualMaterial({"2"}, {}, "Copper", Json());
  Json file = Json::parse(document.save());
  file["visualMaterials"].push_back({{"name", "Broken"}, {"color", "red"}});
  const Document reopened = Document::load(file.dump());
  REQUIRE(reopened.loadProblems().size() == 1);
  CHECK(reopened.loadProblems()[0]["type"] == "visualMaterial");
  CHECK(visualOf(reopened, "2") == "Copper");
}

TEST_CASE("visualMaterial.assign over the protocol, in one step of undo") {
  protocol::Session session("test");
  CHECK(assembled::call(session, "visualMaterial.library")["materials"].size() == 34);
  const auto doc = assembled::call(session, "doc.create")["doc"].get<std::uint32_t>();
  assembled::call(session, "feature.add", {{"doc", doc}, {"type", "sketch"}, {"params", rectangle(datum("XY"), 0.0, 0.0, width, depth)}});
  assembled::call(session, "feature.add", {{"doc", doc}, {"type", "extrude"}, {"params", {{"sketch", 1}, {"end", height}}}});
  assembled::call(session, "visualMaterial.assign", {{"doc", doc}, {"bodies", {"2"}}, {"material", "Clear Glass"}});
  Json state = assembled::call(session, "doc.state", {{"doc", doc}});
  CHECK(state["bodies"][0]["visual"]["material"]["transmission"] == 1.0);
  CHECK(state["visualMaterials"].size() == 1);
  assembled::call(session, "doc.undo", {{"doc", doc}});
  state = assembled::call(session, "doc.state", {{"doc", doc}});
  CHECK(!state["bodies"][0].contains("visual"));
  CHECK(state["visualMaterials"].empty());
  CHECK(contains(assembled::errorOf(assembled::call(session, "visualMaterial.assign", {{"doc", doc}, {"bodies", {"2"}}, {"material", 3}})), "material is the name"));
}
