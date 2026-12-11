// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <numbers>

#include "assembly_support.hpp"

using namespace assembled;

namespace {

// A fixed 100 x 100 x 10 plate; a 10 x 20 x 30 brick standing on it, flush with its left side and 15 in from
// its front; a 40 x 40 x 5 cap lying on the brick, flush with its left side.
struct Stack {
  Session session{"test"};
  std::uint32_t plate = blockPart(session, "plate", 100.0, 100.0, 10.0);
  std::uint32_t brickPart = blockPart(session, "brick", 10.0, 20.0, 30.0);
  std::uint32_t capPart = blockPart(session, "cap", 40.0, 40.0, 5.0);
  std::uint32_t bench = newPart(session, "bench");
  std::uint32_t base = addComponent(session, bench, plate);
  std::uint32_t brick = addComponent(session, bench, brickPart, at(30.0, 30.0, 40.0));
  std::uint32_t cap = addComponent(session, bench, capPart, at(20.0, 20.0, 90.0));
  std::vector<std::uint32_t> constraints;

  Stack() {
    add({{"type", "fix"}, {"a", whole(base)}});
    add({{"type", "touchAlign"}, {"orientation", "touch"}, {"a", on(brick, face("box:1:zmin"))}, {"b", on(base, face("box:1:zmax"))}});
    add({{"type", "touchAlign"}, {"orientation", "align"}, {"a", on(brick, face("box:1:xmin"))}, {"b", on(base, face("box:1:xmin"))}});
    add({{"type", "distance"}, {"a", on(brick, face("box:1:ymin"))}, {"b", on(base, face("box:1:ymin"))}, {"value", 15.0}});
    add({{"type", "touchAlign"}, {"orientation", "touch"}, {"a", on(cap, face("box:1:zmin"))}, {"b", on(brick, face("box:1:zmax"))}});
    add({{"type", "touchAlign"}, {"orientation", "align"}, {"a", on(cap, face("box:1:xmin"))}, {"b", on(brick, face("box:1:xmin"))}});
  }

  void add(Json constraint) {
    constraint["doc"] = bench;
    const Json added = call(session, "constraint.add", constraint);
    INFO(added.dump());
    REQUIRE(added["status"] == "solved");
    constraints.push_back(added["id"].get<std::uint32_t>());
  }

  Json state() { return stateOf(session, bench); }
  Json origin(std::uint32_t component) { return componentOf(state(), component)["transform"]["origin"]; }
  double volume() { return call(session, "measure.body", {{"doc", bench}, {"assembly", true}})["volume"].get<double>(); }
  double volumeOf(std::uint32_t component) {
    return call(session, "measure.body", {{"doc", bench}, {"occurrence", ids({component})}})["volume"].get<double>();
  }
};

}  // namespace

TEST_CASE("a replaced component keeps its id, its place and the constraints that find faces of the same name in the new part") {
  Stack s;
  checkVector(s.origin(s.brick), {0.0, 15.0, 10.0});
  checkVector(s.origin(s.cap), {0.0, s.origin(s.cap)[1].get<double>(), 40.0});
  CHECK_THAT(s.volume(), WithinAbs(100000.0 + 6000.0 + 8000.0, 1e-6));
  const Json before = s.state();

  // A taller brick made from the first, its faces named as the first's: everything holds and the cap rises with its top.
  const auto tall = blockPart(s.session, "tall brick", 10.0, 20.0, 50.0);
  const Json replaced = call(s.session, "component.replace", {{"doc", s.bench}, {"component", s.brick}, {"part", tall}});
  INFO(replaced.dump());
  CHECK(replaced["replaced"] == ids({s.brick}));
  CHECK(replaced["lost"] == Json::array());
  CHECK(replaced["removed"] == Json::array());
  CHECK(replaced["doc"] == tall);
  const Json after = s.state();
  CHECK(after["counts"]["components"] == 3);
  CHECK(after["constraints"].size() == 6);
  CHECK(after["solved"] == true);
  for (const std::uint32_t id : s.constraints) {
    CHECK(constraintOf(after, id)["status"] == "solved");
  }
  const Json brick = componentOf(after, s.brick);
  CHECK(brick["doc"] == tall);
  CHECK(brick["name"] == "tall brick");
  // Solved again where it stood: the same place to the precision of the solver.
  checkVector(brick["transform"]["origin"], {0.0, 15.0, 10.0}, 1e-6);
  checkVector(brick["transform"]["z"], {0.0, 0.0, 1.0}, 1e-9);
  checkVector(s.origin(s.cap), {0.0, componentOf(before, s.cap)["transform"]["origin"][1].get<double>(), 60.0});
  CHECK_THAT(s.volumeOf(s.brick), WithinAbs(10000.0, 1e-6));
  CHECK_THAT(s.volume(), WithinAbs(100000.0 + 10000.0 + 8000.0, 1e-6));
  CHECK(after["occurrences"][2]["faceCount"] == 6);

  // Undo and Redo give back each state exactly.
  call(s.session, "doc.undo", {{"doc", s.bench}});
  const Json undone = s.state();
  CHECK(undone["components"] == before["components"]);
  CHECK(undone["constraints"] == before["constraints"]);
  CHECK(undone["occurrences"] == before["occurrences"]);
  CHECK_THAT(s.volume(), WithinAbs(114000.0, 1e-6));
  call(s.session, "doc.redo", {{"doc", s.bench}});
  const Json redone = s.state();
  CHECK(redone["components"] == after["components"]);
  CHECK(redone["constraints"] == after["constraints"]);
  CHECK_THAT(s.volume(), WithinAbs(118000.0, 1e-6));
}

TEST_CASE("constraints that find nothing of the same name in the new part are reported lost, once, and the component stays where it was") {
  Stack s;
  const Json before = s.state();
  const auto post = cylinderPart(s.session, "post", 10.0, 30.0);
  const Json replaced = call(s.session, "component.replace", {{"doc", s.bench}, {"component", s.brick}, {"part", post}});
  INFO(replaced.dump());
  // Every constraint that held the brick by one of its faces; the fix of the plate is not one.
  CHECK(replaced["lost"] == ids({s.constraints[1], s.constraints[2], s.constraints[3], s.constraints[4], s.constraints[5]}));
  const Json after = s.state();
  CHECK(after["counts"]["components"] == 3);
  CHECK(constraintOf(after, s.constraints[0])["status"] == "solved");
  CHECK(constraintOf(after, s.constraints[1])["status"] == "lost");
  CHECK(componentOf(after, s.brick)["transform"] == componentOf(before, s.brick)["transform"]);
  CHECK(componentOf(after, s.cap)["transform"] == componentOf(before, s.cap)["transform"]);
  CHECK(after["occurrences"][2]["faceCount"] == 3);
  CHECK_THAT(s.volumeOf(s.brick), WithinAbs(std::numbers::pi * 25.0 * 30.0, 1e-6));

  // A second replacement does not report again what the first lost; going back to a brick finds the faces again.
  const auto other = cylinderPart(s.session, "short post", 10.0, 20.0);
  CHECK(call(s.session, "component.replace", {{"doc", s.bench}, {"component", s.brick}, {"part", other}})["lost"] == Json::array());
  REQUIRE(call(s.session, "component.replace", {{"doc", s.bench}, {"component", s.brick}, {"part", s.brickPart}})["lost"] == Json::array());
  for (const std::uint32_t id : s.constraints) {
    CHECK(constraintOf(s.state(), id)["status"] == "solved");
  }
  CHECK_THAT(s.volume(), WithinAbs(114000.0, 1e-6));
}

TEST_CASE("without Maintain Relationships the constraints of the replaced component go with the replacement, and come back by Undo") {
  Stack s;
  const Json before = s.state();
  const auto tall = blockPart(s.session, "tall brick", 10.0, 20.0, 50.0);
  const Json replaced = call(s.session, "component.replace", {{"doc", s.bench}, {"component", s.brick}, {"part", tall}, {"maintainRelationships", false}});
  INFO(replaced.dump());
  CHECK(replaced["removed"] == ids({s.constraints[1], s.constraints[2], s.constraints[3], s.constraints[4], s.constraints[5]}));
  CHECK(replaced["lost"] == Json::array());
  const Json after = s.state();
  REQUIRE(after["constraints"].size() == 1);
  CHECK(after["constraints"][0]["id"] == s.constraints[0]);
  // Nothing holds the cap any longer: it stays where it was, and so does the brick.
  CHECK(componentOf(after, s.brick)["transform"] == componentOf(before, s.brick)["transform"]);
  CHECK(componentOf(after, s.cap)["transform"] == componentOf(before, s.cap)["transform"]);
  call(s.session, "doc.undo", {{"doc", s.bench}});
  CHECK(s.state()["constraints"] == before["constraints"]);
  CHECK(s.state()["components"] == before["components"]);
}

TEST_CASE("several components, or every occurrence of their part, are replaced as one step; a given name stays, a part's name follows") {
  Session session{"test"};
  const auto brick = blockPart(session, "brick", 10.0, 20.0, 30.0);
  const auto plate = blockPart(session, "plate", 100.0, 100.0, 10.0);
  const auto wall = newPart(session, "wall");
  const auto first = addComponent(session, wall, brick);
  const auto second = addComponent(session, wall, brick, at(50.0, 0.0, 0.0));
  const auto third = addComponent(session, wall, brick, at(0.0, 100.0, 0.0));
  const auto floor = addComponent(session, wall, plate, at(0.0, 0.0, -10.0));
  REQUIRE(errorOf(call(session, "component.rename", {{"doc", wall}, {"component", second}, {"name", "corner"}})).empty());
  const auto block = blockPart(session, "block", 20.0, 20.0, 20.0);
  CHECK_THAT(call(session, "measure.body", {{"doc", wall}, {"assembly", true}})["volume"].get<double>(), WithinAbs(100000.0 + 3 * 6000.0, 1e-6));

  // One of them, with Replace All Occurrences: the three bricks, never the plate.
  const Json all = call(session, "component.replace", {{"doc", wall}, {"component", third}, {"part", block}, {"all", true}, {"referenceSet", "entire"}});
  INFO(all.dump());
  CHECK(all["replaced"] == ids({first, second, third}));
  Json state = stateOf(session, wall);
  CHECK(state["counts"]["components"] == 4);
  CHECK(state["counts"]["parts"] == 3);
  CHECK(componentOf(state, first)["name"] == "block");
  CHECK(componentOf(state, second)["name"] == "corner");
  CHECK(componentOf(state, first)["referenceSet"] == "entire");
  CHECK(componentOf(state, floor)["doc"] == plate);
  checkVector(componentOf(state, second)["transform"]["origin"], {50.0, 0.0, 0.0});
  checkVector(componentOf(state, third)["transform"]["origin"], {0.0, 100.0, 0.0});
  CHECK_THAT(call(session, "measure.body", {{"doc", wall}, {"assembly", true}})["volume"].get<double>(), WithinAbs(100000.0 + 3 * 8000.0, 1e-6));
  call(session, "doc.undo", {{"doc", wall}});
  state = stateOf(session, wall);
  for (const std::uint32_t id : {first, second, third}) {
    CHECK(componentOf(state, id)["doc"] == brick);
    CHECK(componentOf(state, id)["referenceSet"] == "model");
  }
  CHECK(componentOf(state, first)["name"] == "brick");

  // Two of them listed, with the name given: the third keeps its part.
  const Json two = call(session, "component.replace", {{"doc", wall}, {"components", ids({first, second})}, {"part", block}, {"name", "spacer"}});
  INFO(two.dump());
  CHECK(two["replaced"] == ids({first, second}));
  state = stateOf(session, wall);
  CHECK(componentOf(state, first)["name"] == "spacer");
  CHECK(componentOf(state, second)["name"] == "spacer");
  CHECK(componentOf(state, third)["doc"] == brick);
  CHECK_THAT(call(session, "measure.body", {{"doc", wall}, {"assembly", true}})["volume"].get<double>(), WithinAbs(100000.0 + 6000.0 + 2 * 8000.0, 1e-6));
  CHECK(errorOf(call(session, "component.replace", {{"doc", wall}, {"components", Json::array()}, {"part", block}})).find("at least one") != std::string::npos);
  CHECK(errorOf(call(session, "component.replace", {{"doc", wall}, {"component", 99}, {"part", block}})) != "");
  // A refused call changes nothing.
  CHECK(stateOf(session, wall)["components"] == state["components"]);
}

TEST_CASE("an instance of a component pattern is replaced through its seed, which brings every instance along") {
  Session session{"test"};
  const auto brick = blockPart(session, "brick", 10.0, 20.0, 30.0);
  const auto assembly = newPart(session, "row");
  const auto seed = addComponent(session, assembly, brick);
  const Json row = call(session, "componentPattern.add",
                        {{"doc", assembly}, {"seed", seed}, {"layout", "linear"}, {"direction1", {{"direction", {1.0, 0.0, 0.0}}, {"count", 3}, {"pitch", 40.0}}}});
  INFO(row.dump());
  REQUIRE(row["components"].size() == 2);
  const auto instance = row["components"][0].get<std::uint32_t>();
  const auto block = blockPart(session, "block", 20.0, 20.0, 20.0);
  CHECK(errorOf(call(session, "component.replace", {{"doc", assembly}, {"component", instance}, {"part", block}})).find("replace its seed") != std::string::npos);

  const Json replaced = call(session, "component.replace", {{"doc", assembly}, {"component", seed}, {"part", block}});
  INFO(replaced.dump());
  CHECK(replaced["replaced"].size() == 3);
  const Json state = stateOf(session, assembly);
  CHECK(state["counts"]["components"] == 3);
  for (const Json& component : state["components"]) {
    CHECK(component["doc"] == block);
  }
  checkVector(componentOf(state, row["components"][1].get<std::uint32_t>())["transform"]["origin"], {80.0, 0.0, 0.0});
  CHECK_THAT(call(session, "measure.body", {{"doc", assembly}, {"assembly", true}})["volume"].get<double>(), WithinAbs(3 * 8000.0, 1e-6));

  // Undo gives the seed and its instances their part back, where they were; Redo replaces them all again.
  call(session, "doc.undo", {{"doc", assembly}});
  Json undone = stateOf(session, assembly);
  CHECK(undone["counts"]["components"] == 3);
  for (const Json& component : undone["components"]) {
    CHECK(component["doc"] == brick);
  }
  checkVector(componentOf(undone, row["components"][1].get<std::uint32_t>())["transform"]["origin"], {80.0, 0.0, 0.0});
  CHECK_THAT(call(session, "measure.body", {{"doc", assembly}, {"assembly", true}})["volume"].get<double>(), WithinAbs(3 * 6000.0, 1e-6));
  call(session, "doc.redo", {{"doc", assembly}});
  const Json redone = stateOf(session, assembly);
  CHECK(redone["components"] == state["components"]);
  CHECK_THAT(call(session, "measure.body", {{"doc", assembly}, {"assembly", true}})["volume"].get<double>(), WithinAbs(3 * 8000.0, 1e-6));
}

TEST_CASE("Replace All Occurrences from an instance replaces the seed, its instances and the other components of the part") {
  Session session{"test"};
  const auto brick = blockPart(session, "brick", 10.0, 20.0, 30.0);
  const auto assembly = newPart(session, "row");
  const auto seed = addComponent(session, assembly, brick);
  const auto loose = addComponent(session, assembly, brick, at(0.0, 100.0, 0.0));
  const Json row = call(session, "componentPattern.add",
                        {{"doc", assembly}, {"seed", seed}, {"layout", "linear"}, {"direction1", {{"direction", {1.0, 0.0, 0.0}}, {"count", 3}, {"pitch", 40.0}}}});
  REQUIRE(row["components"].size() == 2);
  const auto block = blockPart(session, "block", 20.0, 20.0, 20.0);
  const Json replaced = call(session, "component.replace", {{"doc", assembly}, {"component", row["components"][1]}, {"part", block}, {"all", true}});
  INFO(replaced.dump());
  CHECK(replaced["replaced"].size() == 4);
  const Json state = stateOf(session, assembly);
  CHECK(state["counts"]["components"] == 4);
  for (const Json& component : state["components"]) {
    CHECK(component["doc"] == block);
  }
  checkVector(componentOf(state, loose)["transform"]["origin"], {0.0, 100.0, 0.0});
  CHECK_THAT(call(session, "measure.body", {{"doc", assembly}, {"assembly", true}})["volume"].get<double>(), WithinAbs(4 * 8000.0, 1e-6));
}

TEST_CASE("a replacement by the assembly itself, by a part that holds it, or by the part the components show already is refused and changes nothing") {
  Session session{"test"};
  const auto brick = blockPart(session, "brick", 10.0, 20.0, 30.0);
  const auto wall = newPart(session, "wall");
  const auto first = addComponent(session, wall, brick);
  const auto house = newPart(session, "house");
  addComponent(session, house, wall);
  const Json before = stateOf(session, wall);
  const auto steps = call(session, "doc.steps", {{"doc", wall}})["steps"];
  CHECK(errorOf(call(session, "component.replace", {{"doc", wall}, {"component", first}, {"part", wall}})).find("cannot be a component of itself") != std::string::npos);
  CHECK(errorOf(call(session, "component.replace", {{"doc", wall}, {"component", first}, {"part", house}})).find("cannot be a component of wall") != std::string::npos);
  CHECK(errorOf(call(session, "component.replace", {{"doc", wall}, {"component", first}, {"part", brick}, {"maintainRelationships", false}})) ==
        "brick is the part the components show already: choose another part");
  CHECK(stateOf(session, wall)["components"] == before["components"]);
  CHECK(call(session, "doc.steps", {{"doc", wall}})["steps"] == steps);
}

TEST_CASE("a work part inside a replaced component that the new part does not hold goes back to the assembly, and Undo brings it back") {
  Session session{"test"};
  const auto brick = blockPart(session, "brick", 10.0, 20.0, 30.0);
  const auto sub = newPart(session, "sub");
  const auto inner = addComponent(session, sub, brick);
  const auto top = newPart(session, "top");
  const auto held = addComponent(session, top, sub);
  REQUIRE(errorOf(call(session, "assembly.setWorkPart", {{"doc", top}, {"occurrence", ids({held, inner})}})).empty());
  CHECK(stateOf(session, top)["workPart"]["occurrence"] == ids({held, inner}));

  const auto plain = blockPart(session, "plain", 20.0, 20.0, 20.0);
  REQUIRE(errorOf(call(session, "component.replace", {{"doc", top}, {"component", held}, {"part", plain}})).empty());
  Json work = stateOf(session, top)["workPart"];
  CHECK(work["occurrence"] == Json::array());
  CHECK_FALSE(work.contains("lost"));
  CHECK(work["doc"] == top);

  call(session, "doc.undo", {{"doc", top}});
  work = stateOf(session, top)["workPart"];
  CHECK(work["occurrence"] == ids({held, inner}));
  CHECK(work["doc"] == brick);
  call(session, "doc.redo", {{"doc", top}});
  CHECK(stateOf(session, top)["workPart"]["occurrence"] == Json::array());

  // A work part the new part still holds stays where it is.
  call(session, "doc.undo", {{"doc", top}});
  const auto sub2 = newPart(session, "sub2");
  REQUIRE(addComponent(session, sub2, brick) == inner);
  REQUIRE(errorOf(call(session, "component.replace", {{"doc", top}, {"component", held}, {"part", sub2}})).empty());
  work = stateOf(session, top)["workPart"];
  CHECK(work["occurrence"] == ids({held, inner}));
  CHECK(work["doc"] == brick);
}
