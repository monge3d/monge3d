// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "assembly_support.hpp"

using namespace assembled;

namespace {

double volumeOf(Session& session, std::uint32_t assembly) {
  return call(session, "measure.body", {{"doc", assembly}, {"assembly", true}})["volume"].get<double>();
}

double partVolume(Session& session, std::uint32_t part) {
  return call(session, "doc.state", {{"doc", part}})["stats"]["volume"].get<double>();
}

// Two components of a 10 x 20 x 30 brick, 40 apart in x, and a 20 cube.
struct Row {
  Session session{"test"};
  std::uint32_t brick = blockPart(session, "brick", 10.0, 20.0, 30.0);
  std::uint32_t cube = blockPart(session, "cube", 20.0, 20.0, 20.0);
  std::uint32_t row = newPart(session, "row");
  std::uint32_t a = addComponent(session, row, brick);
  std::uint32_t b = addComponent(session, row, brick, at(40.0, 0.0, 0.0));
  std::uint32_t c = addComponent(session, row, cube, at(80.0, 0.0, 0.0));
  Json state() { return stateOf(session, row); }
};

}  // namespace

TEST_CASE("a component made unique shows a copy of its part that changes alone; Undo and Redo give it back exactly") {
  Row r;
  const Json before = r.state();
  CHECK_THAT(volumeOf(r.session, r.row), WithinAbs(6000.0 * 2 + 8000.0, 1e-6));

  const Json made = call(r.session, "component.makeUnique", {{"doc", r.row}, {"component", r.b}, {"name", "long brick"}});
  INFO(made.dump());
  REQUIRE(made["parts"].size() == 1);
  CHECK(made["parts"][0]["components"] == ids({r.b}));
  const auto copy = made["doc"].get<std::uint32_t>();
  Json state = r.state();
  CHECK(state["counts"]["components"] == 3);
  CHECK(componentOf(state, r.a)["doc"] == r.brick);
  CHECK(componentOf(state, r.b)["doc"] == copy);
  CHECK(componentOf(state, r.b)["name"] == "long brick");
  CHECK(componentOf(state, r.b)["transform"] == componentOf(before, r.b)["transform"]);
  CHECK_THAT(volumeOf(r.session, r.row), WithinAbs(6000.0 * 2 + 8000.0, 1e-6));

  call(r.session, "feature.update", {{"doc", copy}, {"id", 1}, {"params", {{"dx", 25.0}, {"dy", 20.0}, {"dz", 30.0}}}});
  CHECK_THAT(partVolume(r.session, r.brick), WithinAbs(6000.0, 1e-6));
  CHECK_THAT(partVolume(r.session, copy), WithinAbs(15000.0, 1e-6));
  CHECK_THAT(volumeOf(r.session, r.row), WithinAbs(6000.0 + 15000.0 + 8000.0, 1e-6));
  state = r.state();
  CHECK(componentOf(state, r.a)["transform"] == componentOf(before, r.a)["transform"]);
  CHECK(componentOf(state, r.c)["transform"] == componentOf(before, r.c)["transform"]);
  CHECK(componentOf(state, r.a)["doc"] == r.brick);
  call(r.session, "doc.undo", {{"doc", copy}});

  call(r.session, "doc.undo", {{"doc", r.row}});
  CHECK(r.state()["components"] == before["components"]);
  CHECK_THAT(volumeOf(r.session, r.row), WithinAbs(6000.0 * 2 + 8000.0, 1e-6));
  call(r.session, "doc.redo", {{"doc", r.row}});
  CHECK(componentOf(r.state(), r.b)["doc"] == copy);
  CHECK(componentOf(r.state(), r.b)["name"] == "long brick");
  CHECK_THAT(volumeOf(r.session, r.row), WithinAbs(6000.0 * 2 + 8000.0, 1e-6));
}

TEST_CASE("components of one part share the copy made for them, those of another part get a copy each") {
  Row r;
  const Json made = call(r.session, "component.makeUnique", {{"doc", r.row}, {"components", ids({r.a, r.b, r.c})}});
  INFO(made.dump());
  REQUIRE(made["parts"].size() == 2);
  CHECK(made["parts"][0]["components"] == ids({r.a, r.b}));
  CHECK(made["parts"][1]["components"] == ids({r.c}));
  CHECK(made["parts"][0]["name"] == "brick 2");
  CHECK(made["parts"][1]["name"] == "cube 2");
  const Json state = r.state();
  CHECK(componentOf(state, r.a)["doc"] == componentOf(state, r.b)["doc"]);
  CHECK(componentOf(state, r.a)["doc"] != r.brick);
  CHECK(componentOf(state, r.c)["doc"] != r.cube);
  CHECK(componentOf(state, r.a)["name"] == "brick 2");
  CHECK_THAT(volumeOf(r.session, r.row), WithinAbs(6000.0 * 2 + 8000.0, 1e-6));
  call(r.session, "doc.undo", {{"doc", r.row}});
  CHECK(componentOf(r.state(), r.a)["doc"] == r.brick);
  CHECK(componentOf(r.state(), r.c)["doc"] == r.cube);
}

TEST_CASE("Make Unique keeps the constraints and refuses a pattern instance, an empty list and a name in use") {
  Row r;
  call(r.session, "constraint.add", {{"doc", r.row}, {"type", "fix"}, {"a", whole(r.a)}});
  const Json touch = call(r.session, "constraint.add",
                          {{"doc", r.row}, {"type", "touchAlign"}, {"orientation", "touch"},
                           {"a", on(r.b, face("box:1:xmin"))}, {"b", on(r.a, face("box:1:xmax"))}});
  INFO(touch.dump());
  REQUIRE(touch["status"] == "solved");
  const Json before = r.state();
  call(r.session, "component.makeUnique", {{"doc", r.row}, {"component", r.b}});
  const Json after = r.state();
  CHECK(after["constraints"] == before["constraints"]);
  CHECK(componentOf(after, r.b)["transform"] == componentOf(before, r.b)["transform"]);

  CHECK(errorOf(call(r.session, "component.makeUnique", {{"doc", r.row}, {"components", Json::array()}})) ==
        "components must list at least one component to make unique");
  CHECK(errorOf(call(r.session, "component.makeUnique", {{"doc", r.row}, {"component", r.c}, {"name", "brick"}})).find("open already") != std::string::npos);
  CHECK(errorOf(call(r.session, "component.makeUnique", {{"doc", r.row}, {"component", r.c}, {"name", ""}})).find("needs a name") != std::string::npos);
  CHECK(r.state()["components"] == after["components"]);

  const Json pattern = call(r.session, "componentPattern.add",
                            {{"doc", r.row}, {"seed", r.c}, {"layout", "linear"}, {"direction1", {{"direction", {0.0, 1.0, 0.0}}, {"count", 3}, {"pitch", 40.0}}}});
  REQUIRE(pattern["components"].size() == 2);
  const auto instance = pattern["components"][0].get<std::uint32_t>();
  CHECK(errorOf(call(r.session, "component.makeUnique", {{"doc", r.row}, {"component", instance}})).find("make unique its seed") != std::string::npos);
  const Json seeded = call(r.session, "component.makeUnique", {{"doc", r.row}, {"component", r.c}});
  CHECK(seeded["parts"][0]["components"].size() == 3);
  CHECK(r.state()["counts"]["components"] == 5);
}

TEST_CASE("two parts of one name get distinct default names, and one name cannot name several parts") {
  Session session{"test"};
  const auto first = blockPart(session, "brick", 10.0, 20.0, 30.0);
  const auto second = blockPart(session, "brick", 20.0, 20.0, 20.0);
  const auto row = newPart(session, "row");
  const auto a = addComponent(session, row, first);
  const auto b = addComponent(session, row, second, at(40.0, 0.0, 0.0));
  CHECK(errorOf(call(session, "component.makeUnique", {{"doc", row}, {"components", ids({a, b})}, {"name", "one"}})) ==
        "name names one part: give names, by part, when several parts are copied");
  const Json made = call(session, "component.makeUnique", {{"doc", row}, {"components", ids({a, b})}});
  INFO(made.dump());
  REQUIRE(made["parts"].size() == 2);
  CHECK(made["parts"][0]["name"] == "brick 2");
  CHECK(made["parts"][1]["name"] == "brick 3");
}

TEST_CASE("the copy stays open after Undo, and a second Make Unique proposes the next number") {
  Row r;
  const Json first = call(r.session, "component.makeUnique", {{"doc", r.row}, {"component", r.a}});
  CHECK(first["parts"][0]["name"] == "brick 2");
  const auto copy = first["doc"].get<std::uint32_t>();
  call(r.session, "doc.undo", {{"doc", r.row}});
  CHECK_THAT(partVolume(r.session, copy), WithinAbs(6000.0, 1e-6));
  const Json second = call(r.session, "component.makeUnique", {{"doc", r.row}, {"component", r.a}});
  CHECK(second["parts"][0]["name"] == "brick 3");
  CHECK(second["doc"] != first["doc"]);
}

TEST_CASE("a part holding an imported body keeps it, with its volume, in the copy") {
  Session session{"test"};
  const auto part = newPart(session, "imported");
  const Json imported = call(session, "doc.importStep", {{"doc", part}, {"content", kernel::Solid::box(10, 20, 30).toStep()}});
  REQUIRE(errorOf(imported).empty());
  const auto row = newPart(session, "row");
  const auto a = addComponent(session, row, part);
  addComponent(session, row, part, at(40.0, 0.0, 0.0));
  const Json made = call(session, "component.makeUnique", {{"doc", row}, {"component", a}});
  INFO(made.dump());
  const auto copy = made["doc"].get<std::uint32_t>();
  CHECK_THAT(partVolume(session, copy), WithinAbs(6000.0, 1e-6));
  CHECK(call(session, "doc.state", {{"doc", copy}})["features"].back()["type"] == "importedBody");
  CHECK_THAT(volumeOf(session, row), WithinAbs(12000.0, 1e-6));
}

TEST_CASE("a face of a part inside a sub-assembly holds a constraint that moves the sub-assembly as one") {
  Session session{"test"};
  const auto brick = blockPart(session, "brick", 10.0, 20.0, 30.0);
  const auto plate = blockPart(session, "plate", 100.0, 100.0, 10.0);
  const auto sub = newPart(session, "sub");
  const auto inner = addComponent(session, sub, brick, at(0.0, 0.0, 7.0));
  const auto top = newPart(session, "top");
  const auto held = addComponent(session, top, sub, at(5.0, 5.0, 20.0));
  const auto base = addComponent(session, top, plate, at(0.0, 0.0, -50.0));
  call(session, "constraint.add", {{"doc", top}, {"type", "fix"}, {"a", whole(base)}});
  const Json inside = {{"occurrence", ids({held, inner})}, {"ref", face("box:1:zmin")}};
  const Json touch = call(session, "constraint.add",
                          {{"doc", top}, {"type", "touchAlign"}, {"orientation", "touch"}, {"a", inside}, {"b", on(base, face("box:1:zmax"))}});
  INFO(touch.dump());
  REQUIRE(touch.contains("status"));
  CHECK(touch["status"] == "solved");
  const Json side = {{"occurrence", ids({held, inner})}, {"ref", face("box:1:xmin")}};
  const Json distance = call(session, "constraint.add",
                             {{"doc", top}, {"type", "distance"}, {"a", on(base, face("box:1:xmin"))}, {"b", side}, {"value", 12.0}});
  INFO(distance.dump());
  REQUIRE(distance.contains("status"));
  CHECK(distance["status"] == "solved");

  const Json state = stateOf(session, top);
  // The brick stands 7 above the origin of the sub-assembly: its bottom on the plate puts the origin at -47.
  // The Distance is measured along the outward normal of the plate's xmin face, towards -x.
  checkVector(componentOf(state, held)["transform"]["origin"], {-12.0, 5.0, -47.0});
  checkVector(componentOf(state, held)["transform"]["z"], {0.0, 0.0, 1.0});
  CHECK(componentOf(stateOf(session, sub), inner)["transform"]["origin"] == Json::array({0.0, 0.0, 7.0}));
  for (const Json& occurrence : state["occurrences"]) {
    if (occurrence["path"] == ids({held, inner})) {
      CHECK_THAT(occurrence["matrix"][14].get<double>(), WithinAbs(-40.0, 1e-7));
    }
  }
  CHECK(constraintOf(state, touch["id"].get<std::uint32_t>())["status"] == "solved");
  CHECK(constraintOf(state, distance["id"].get<std::uint32_t>())["status"] == "solved");
  CHECK(state["solved"] == true);
  CHECK(errorOf(call(session, "constraint.add", {{"doc", top}, {"type", "touchAlign"}, {"a", on(held, face("box:1:ymin"))}, {"b", on(base, face("box:1:ymin"))}})) ==
        "face \"box:1:ymin\" is not geometry of the part of component " + std::to_string(held) +
            " itself, which is a subassembly: refer to it through the path of the component that holds it (component " + std::to_string(held) + "/" +
            std::to_string(inner) + ")");
}

TEST_CASE("a component of a sub-assembly made unique keeps the work part inside it, and the constraint status after the copy") {
  Session session{"test"};
  const auto brick = blockPart(session, "brick", 10.0, 20.0, 30.0);
  const auto plate = blockPart(session, "plate", 100.0, 100.0, 10.0);
  const auto sub = newPart(session, "sub");
  const auto inner = addComponent(session, sub, brick);
  const auto top = newPart(session, "top");
  const auto held = addComponent(session, top, sub, at(0.0, 0.0, 20.0));
  const auto base = addComponent(session, top, plate, at(0.0, 0.0, -50.0));
  call(session, "constraint.add", {{"doc", top}, {"type", "fix"}, {"a", whole(base)}});
  const Json touched = call(session, "constraint.add",
                            {{"doc", top}, {"type", "touchAlign"}, {"orientation", "touch"},
                             {"a", {{"occurrence", ids({held, inner})}, {"ref", face("box:1:zmin")}}}, {"b", on(base, face("box:1:zmax"))}});
  INFO(touched.dump());
  REQUIRE(touched.contains("status"));
  REQUIRE(touched["status"] == "solved");
  const auto id = touched["id"].get<std::uint32_t>();
  REQUIRE(errorOf(call(session, "assembly.setWorkPart", {{"doc", top}, {"occurrence", ids({held, inner})}})).empty());

  const Json made = call(session, "component.makeUnique", {{"doc", top}, {"component", held}});
  INFO(made.dump());
  const Json state = stateOf(session, top);
  CHECK(constraintOf(state, id)["status"] == "solved");
  CHECK_THAT(componentOf(state, held)["transform"]["origin"][2].get<double>(), WithinAbs(-40.0, 1e-7));
  CHECK(componentOf(state, held)["doc"] == made["doc"]);
  CHECK(state["workPart"]["occurrence"] == ids({held, inner}));
  CHECK(componentOf(stateOf(session, made["doc"].get<std::uint32_t>()), inner)["doc"] == brick);
  call(session, "doc.undo", {{"doc", top}});
  CHECK(constraintOf(stateOf(session, top), id)["status"] == "solved");
  CHECK(stateOf(session, top)["workPart"]["occurrence"] == ids({held, inner}));
}
