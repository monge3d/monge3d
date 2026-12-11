// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <chrono>

#include "assembly_support.hpp"

using namespace assembled;

namespace {

// A fixed 100 x 100 x 10 plate and a 10 x 20 x 30 brick above it, turned about an axis that is none of the world's.
struct Bench {
  Session session{"test"};
  std::uint32_t plate = blockPart(session, "plate", 100.0, 100.0, 10.0);
  std::uint32_t brickPart = blockPart(session, "brick", 10.0, 20.0, 30.0);
  std::uint32_t bench = newPart(session, "bench");
  std::uint32_t base = addComponent(session, bench, plate);
  std::uint32_t brick = addComponent(session, bench, brickPart, at(37.0, 41.0, 55.0));
  std::uint32_t fix = 0;

  Bench() {
    tilt(brick, 25.0);
    const Json fixed = call(session, "constraint.add", {{"doc", bench}, {"type", "fix"}, {"a", whole(base)}});
    REQUIRE(fixed["status"] == "solved");
    fix = fixed["id"].get<std::uint32_t>();
  }

  void tilt(std::uint32_t component, double angle) {
    const Json origin = componentOf(stateOf(session, bench), component)["transform"]["origin"];
    const Json turned = call(session, "component.move",
                             {{"doc", bench},
                              {"component", component},
                              {"motion", {{"type", "angle"}, {"axis", {{"point", origin}, {"direction", {1.0, 2.0, 3.0}}}}, {"angle", angle}}}});
    REQUIRE(turned.contains("components"));
  }

  Json add(Json constraint) {
    constraint["doc"] = bench;
    const Json added = call(session, "constraint.add", constraint);
    INFO(added.dump());
    REQUIRE(added.contains("id"));
    return added;
  }

  Json touchAlign(const char* orientation, Json a, Json b) {
    return add({{"type", "touchAlign"}, {"orientation", orientation}, {"a", std::move(a)}, {"b", std::move(b)}});
  }

  Json state() { return stateOf(session, bench); }
  Json placed(std::uint32_t component) { return componentOf(state(), component)["transform"]; }
  Json statusOf(std::uint32_t constraint) { return constraintOf(state(), constraint)["status"]; }
  double angleBetween(const Json& a, const Json& b) {
    return call(session, "measure.angle", {{"doc", bench}, {"a", a}, {"b", b}})["angle"].get<double>();
  }
};

void checkUpright(const Json& transform) {
  checkVector(transform["x"], {1.0, 0.0, 0.0});
  checkVector(transform["y"], {0.0, 1.0, 0.0});
  checkVector(transform["z"], {0.0, 0.0, 1.0});
}

}  // namespace

TEST_CASE("touch, align and distance bring a brick to a corner of a plate, one freedom after another") {
  Bench b;
  Json state = b.state();
  CHECK(componentOf(state, b.base)["position"] == "fixed");
  CHECK(componentOf(state, b.base)["dof"]["count"] == 0);
  CHECK(componentOf(state, b.brick)["position"] == "unconstrained");
  CHECK(state["dof"] == 6);

  // The bottom of the brick against the top of the plate: it stands on it, free to slide and to turn about the vertical.
  const Json touch = b.touchAlign("touch", on(b.brick, face("box:1:zmin")), on(b.base, face("box:1:zmax")));
  CHECK(touch["status"] == "solved");
  state = b.state();
  INFO(state.dump(1));
  Json brick = componentOf(state, b.brick);
  checkVector(brick["transform"]["z"], {0.0, 0.0, 1.0});
  CHECK_THAT(brick["transform"]["origin"][2].get<double>(), WithinAbs(10.0, 1e-7));
  CHECK(brick["position"] == "partiallyConstrained");
  CHECK(brick["dof"]["count"] == 3);
  REQUIRE(brick["dof"]["translations"].size() == 2);
  checkVector(brick["dof"]["translations"][0], {1.0, 0.0, 0.0});
  checkVector(brick["dof"]["translations"][1], {0.0, 1.0, 0.0});
  REQUIRE(brick["dof"]["rotations"].size() == 1);
  checkVector(brick["dof"]["rotations"][0]["axis"], {0.0, 0.0, 1.0});
  CHECK(state["dof"] == 3);
  CHECK(constraintOf(state, touch["id"].get<std::uint32_t>())["aligned"] == false);
  // The plate is fixed: only the brick moved.
  checkUpright(b.placed(b.base));
  checkVector(b.placed(b.base)["origin"], {0.0, 0.0, 0.0});

  // Its side flush with the side of the plate: it can only slide along that side.
  const Json align = b.touchAlign("align", on(b.brick, face("box:1:xmin")), on(b.base, face("box:1:xmin")));
  CHECK(align["status"] == "solved");
  brick = componentOf(b.state(), b.brick);
  checkUpright(brick["transform"]);
  CHECK_THAT(brick["transform"]["origin"][0].get<double>(), WithinAbs(0.0, 1e-7));
  CHECK(brick["dof"]["count"] == 1);
  REQUIRE(brick["dof"]["translations"].size() == 1);
  checkVector(brick["dof"]["translations"][0], {0.0, 1.0, 0.0});
  CHECK(brick["dof"]["rotations"].empty());

  // 15 outside the front of the plate: positive is on the side the first face looks at.
  const Json distance = b.add({{"type", "distance"}, {"a", on(b.base, face("box:1:ymin"))}, {"b", on(b.brick, face("box:1:ymin"))}, {"value", 15.0}});
  const auto distanceId = distance["id"].get<std::uint32_t>();
  CHECK(distance["status"] == "solved");
  state = b.state();
  brick = componentOf(state, b.brick);
  checkUpright(brick["transform"]);
  checkVector(brick["transform"]["origin"], {0.0, -15.0, 10.0});
  CHECK(brick["position"] == "fullyConstrained");
  CHECK(brick["dof"]["count"] == 0);
  CHECK(state["dof"] == 0);
  CHECK(state["solved"] == true);
  CHECK(constraintOf(state, distanceId)["aligned"] == true);

  // Cycle goes to the other side of the face; a new value moves the brick.
  Json cycled = call(b.session, "constraint.reverse", {{"doc", b.bench}, {"id", distanceId}, {"cycle", true}});
  CHECK(cycled["status"] == "solved");
  CHECK(cycled["constraint"]["flip"] == true);
  checkVector(b.placed(b.brick)["origin"], {0.0, 15.0, 10.0});
  CHECK(call(b.session, "constraint.update", {{"doc", b.bench}, {"id", distanceId}, {"value", 25.0}})["status"] == "solved");
  checkVector(b.placed(b.brick)["origin"], {0.0, 25.0, 10.0});

  // A constraint that repeats what the others give is accepted and said to be redundant.
  const Json parallel = b.add({{"type", "parallel"}, {"a", on(b.brick, face("box:1:xmax"))}, {"b", on(b.base, face("box:1:xmax"))}});
  CHECK(parallel["status"] == "redundant");
  CHECK(b.state()["solved"] == true);
  CHECK(b.statusOf(distanceId) == "solved");

  // One that contradicts them is kept and marked with what it contradicts; the brick stays where the others put it.
  const Json conflict = b.add({{"type", "distance"}, {"a", on(b.base, face("box:1:ymin"))}, {"b", on(b.brick, face("box:1:ymin"))}, {"value", 40.0}});
  CHECK(conflict["status"] == "conflicting");
  CHECK(conflict["message"].get<std::string>().find("cannot hold together") != std::string::npos);
  state = b.state();
  CHECK(state["solved"] == false);
  CHECK(constraintOf(state, distanceId)["status"] == "conflicting");
  CHECK(constraintOf(state, touch["id"].get<std::uint32_t>())["status"] == "solved");
  CHECK(componentOf(state, b.brick)["error"] == true);
  CHECK(componentOf(state, b.base)["error"] == true);
  checkVector(b.placed(b.brick)["origin"], {0.0, 25.0, 10.0});
  // Suppressed, it no longer counts.
  CHECK(call(b.session, "constraint.suppress", {{"doc", b.bench}, {"id", conflict["id"]}, {"suppressed", true}})["status"] == "suppressed");
  state = b.state();
  CHECK(state["solved"] == true);
  CHECK(constraintOf(state, distanceId)["status"] == "solved");
  CHECK(componentOf(state, b.brick)["error"] == false);

  // The plate made thicker: the brick stays on it. Thinner again by undoing the edit of the part.
  call(b.session, "feature.update", {{"doc", b.plate}, {"id", 1}, {"params", {{"dx", 100.0}, {"dy", 100.0}, {"dz", 25.0}}}});
  checkVector(b.placed(b.brick)["origin"], {0.0, 25.0, 25.0});
  call(b.session, "doc.undo", {{"doc", b.plate}});
  checkVector(b.placed(b.brick)["origin"], {0.0, 25.0, 10.0});

  // Constraints are undone and redone with the positions they gave.
  call(b.session, "constraint.remove", {{"doc", b.bench}, {"id", conflict["id"]}});
  call(b.session, "constraint.update", {{"doc", b.bench}, {"id", distanceId}, {"value", 5.0}});
  checkVector(b.placed(b.brick)["origin"], {0.0, 5.0, 10.0});
  call(b.session, "doc.undo", {{"doc", b.bench}});
  checkVector(b.placed(b.brick)["origin"], {0.0, 25.0, 10.0});
  CHECK(b.statusOf(distanceId) == "solved");
  call(b.session, "doc.redo", {{"doc", b.bench}});
  checkVector(b.placed(b.brick)["origin"], {0.0, 5.0, 10.0});

  // Saved and opened elsewhere, the assembly has the same constraints, statuses and positions.
  const Json before = b.state();
  Session other("test");
  const Json opened = call(other, "doc.load", {{"content", call(b.session, "doc.save", {{"doc", b.bench}})["content"]}});
  REQUIRE(opened.contains("doc"));
  const Json after = stateOf(other, opened["doc"].get<std::uint32_t>());
  CHECK(after["constraints"] == before["constraints"]);
  CHECK(after["solved"] == true);
  CHECK(after["dof"] == 0);
  checkVector(componentOf(after, b.brick)["transform"]["origin"], {0.0, 5.0, 10.0});
  CHECK(componentOf(after, b.brick)["position"] == "fullyConstrained");
  CHECK(componentOf(after, b.base)["position"] == "fixed");

  // Removing a component removes its constraints.
  const Json removed = call(b.session, "component.remove", {{"doc", b.bench}, {"component", b.brick}});
  CHECK(removed["constraints"].size() == 4);
  CHECK(b.state()["constraints"].size() == 1);
}

TEST_CASE("a component deleted comes back by Undo with its place, its constraints, its name, visibility and reference set") {
  Bench b;
  b.touchAlign("touch", on(b.brick, face("box:1:zmin")), on(b.base, face("box:1:zmax")));
  b.touchAlign("align", on(b.brick, face("box:1:ymin")), on(b.base, face("box:1:ymin")));
  REQUIRE(errorOf(call(b.session, "component.update", {{"doc", b.bench}, {"component", b.brick}, {"name", "left brick"}, {"visible", false}, {"referenceSet", "entire"}})).empty());
  const Json before = b.state();
  REQUIRE(before["constraints"].size() == 3);
  const Json placed = b.placed(b.brick);
  // Standing on the plate, flush with its front.
  checkVector(placed["z"], {0.0, 0.0, 1.0});
  CHECK_THAT(placed["origin"][1].get<double>(), WithinAbs(0.0, 1e-7));
  CHECK_THAT(placed["origin"][2].get<double>(), WithinAbs(10.0, 1e-7));

  const Json removed = call(b.session, "component.remove", {{"doc", b.bench}, {"component", b.brick}});
  CHECK(removed["constraints"].size() == 2);
  CHECK(b.state()["constraints"].size() == 1);
  CHECK(componentOf(b.state(), b.brick).is_null());

  call(b.session, "doc.undo", {{"doc", b.bench}});
  const Json back = b.state();
  CHECK(back["components"] == before["components"]);
  CHECK(back["constraints"] == before["constraints"]);
  CHECK(back["occurrences"] == before["occurrences"]);
  const Json brick = componentOf(back, b.brick);
  CHECK(brick["name"] == "left brick");
  CHECK(brick["visible"] == false);
  CHECK(brick["referenceSet"] == "entire");
  CHECK(brick["transform"] == placed);
  CHECK(back["solved"] == true);

  call(b.session, "doc.redo", {{"doc", b.bench}});
  CHECK(componentOf(b.state(), b.brick).is_null());
  CHECK(b.state()["constraints"].size() == 1);

  // Session recovery keeps the history: the deletion is still undone after a restart.
  Session restarted("test");
  REQUIRE(errorOf(call(restarted, "session.restore", call(b.session, "session.save", {{"history", true}}))).empty());
  CHECK(componentOf(stateOf(restarted, b.bench), b.brick).is_null());
  call(restarted, "doc.undo", {{"doc", b.bench}});
  const Json recovered = stateOf(restarted, b.bench);
  CHECK(recovered["components"] == before["components"]);
  CHECK(recovered["constraints"] == before["constraints"]);
  CHECK(componentOf(recovered, b.brick)["transform"] == placed);
  call(restarted, "doc.redo", {{"doc", b.bench}});
  CHECK(componentOf(stateOf(restarted, b.bench), b.brick).is_null());
}

TEST_CASE("a constraint is reversed to its other solution") {
  Bench b;
  const Json touch = b.touchAlign("touch", on(b.brick, face("box:1:zmin")), on(b.base, face("box:1:zmax")));
  const auto id = touch["id"].get<std::uint32_t>();
  checkVector(b.placed(b.brick)["z"], {0.0, 0.0, 1.0});
  // A Touch reversed is an Align: the same plane, the brick now hanging under it.
  Json reversed = call(b.session, "constraint.reverse", {{"doc", b.bench}, {"id", id}});
  INFO(reversed.dump());
  CHECK(reversed["status"] == "solved");
  CHECK(reversed["constraint"]["orientation"] == "align");
  CHECK(reversed["constraint"]["aligned"] == true);
  checkVector(b.placed(b.brick)["z"], {0.0, 0.0, -1.0});
  CHECK_THAT(b.placed(b.brick)["origin"][2].get<double>(), WithinAbs(10.0, 1e-7));
  reversed = call(b.session, "constraint.reverse", {{"doc", b.bench}, {"id", id}});
  CHECK(reversed["constraint"]["orientation"] == "touch");
  checkVector(b.placed(b.brick)["z"], {0.0, 0.0, 1.0});

  // Parallel takes the sense nearest to where the brick is; reversed, the other.
  const Json parallel = b.add({{"type", "parallel"}, {"a", on(b.brick, face("box:1:xmax"))}, {"b", on(b.base, face("box:1:xmax"))}});
  const double sense = b.placed(b.brick)["x"][0].get<double>();
  CHECK_THAT(std::abs(sense), WithinAbs(1.0, 1e-7));
  CHECK(constraintOf(b.state(), parallel["id"].get<std::uint32_t>())["aligned"] == (sense > 0.0));
  CHECK(call(b.session, "constraint.reverse", {{"doc", b.bench}, {"id", parallel["id"]}})["status"] == "solved");
  CHECK_THAT(b.placed(b.brick)["x"][0].get<double>(), WithinAbs(-sense, 1e-7));
  checkVector(b.placed(b.brick)["z"], {0.0, 0.0, 1.0});

  const Json square = b.add({{"type", "perpendicular"}, {"a", on(b.brick, face("box:1:ymax"))}, {"b", on(b.base, face("box:1:xmax"))}});
  CHECK(square["status"] == "redundant");
  CHECK(errorOf(call(b.session, "constraint.reverse", {{"doc", b.bench}, {"id", square["id"]}})) ==
        "this constraint has one solution only: there is nothing to reverse");
  CHECK(errorOf(call(b.session, "constraint.reverse", {{"doc", b.bench}, {"id", 99}})) == "unknown constraint 99");
}

TEST_CASE("parallel, perpendicular and angle hold the directions of two faces") {
  Bench b;
  const Json top = on(b.brick, face("box:1:zmax"));
  const Json ground = on(b.base, face("box:1:zmax"));
  const Json parallel = b.add({{"type", "parallel"}, {"a", top}, {"b", ground}});
  CHECK_THAT(b.angleBetween(top, ground), WithinAbs(0.0, 1e-6));
  Json brick = componentOf(b.state(), b.brick);
  CHECK(brick["dof"]["count"] == 4);
  CHECK(brick["dof"]["translations"].size() == 3);
  REQUIRE(brick["dof"]["rotations"].size() == 1);
  checkVector(brick["dof"]["rotations"][0]["axis"], {0.0, 0.0, 1.0});
  call(b.session, "constraint.remove", {{"doc", b.bench}, {"id", parallel["id"]}});

  const Json square = b.add({{"type", "perpendicular"}, {"a", top}, {"b", ground}});
  CHECK(square["status"] == "solved");
  CHECK_THAT(b.angleBetween(top, ground), WithinAbs(90.0, 1e-6));
  CHECK(componentOf(b.state(), b.brick)["dof"]["count"] == 5);
  call(b.session, "constraint.remove", {{"doc", b.bench}, {"id", square["id"]}});

  // From a brick lying flat, where no way of tilting is better than another.
  call(b.session, "component.setTransform", {{"doc", b.bench}, {"component", b.brick}, {"transform", at(20.0, 20.0, 40.0)}});
  const Json flat = b.add({{"type", "perpendicular"}, {"a", top}, {"b", ground}});
  CHECK(flat["status"] == "solved");
  CHECK_THAT(b.angleBetween(top, ground), WithinAbs(90.0, 1e-6));
  call(b.session, "constraint.remove", {{"doc", b.bench}, {"id", flat["id"]}});

  call(b.session, "component.setTransform", {{"doc", b.bench}, {"component", b.brick}, {"transform", at(20.0, 20.0, 40.0)}});
  const Json angle = b.add({{"type", "angle"}, {"a", top}, {"b", ground}, {"value", 30.0}});
  CHECK(angle["status"] == "solved");
  CHECK_THAT(b.angleBetween(top, ground), WithinAbs(30.0, 1e-6));
  // The other solution of an angle in space.
  CHECK(call(b.session, "constraint.reverse", {{"doc", b.bench}, {"id", angle["id"]}})["status"] == "solved");
  CHECK_THAT(b.angleBetween(top, ground), WithinAbs(150.0, 1e-6));
  CHECK(call(b.session, "constraint.update", {{"doc", b.bench}, {"id", angle["id"]}, {"value", 180.0}, {"aligned", true}})["status"] == "solved");
  CHECK_THAT(b.angleBetween(top, ground), WithinAbs(180.0, 1e-6));
  CHECK(errorOf(call(b.session, "constraint.add", {{"doc", b.bench}, {"type", "angle"}, {"a", top}, {"b", ground}})) == "an Angle needs a value");
}

TEST_CASE("the value of a distance may be a formula of the assembly") {
  Bench b;
  b.touchAlign("touch", on(b.brick, face("box:1:zmin")), on(b.base, face("box:1:zmax")));
  CHECK(errorOf(call(b.session, "expression.add", {{"doc", b.bench}, {"name", "gap"}, {"formula", "4"}, {"unit", "length"}})).empty());
  const Json distance = b.add({{"type", "distance"}, {"a", on(b.base, face("box:1:xmin"))}, {"b", on(b.brick, face("box:1:xmin"))}, {"value", "-gap*2"}});
  CHECK(distance["status"] == "solved");
  CHECK_THAT(b.placed(b.brick)["origin"][0].get<double>(), WithinAbs(8.0, 1e-7));
  call(b.session, "expression.update", {{"doc", b.bench}, {"name", "gap"}, {"formula", "6"}});
  CHECK_THAT(b.placed(b.brick)["origin"][0].get<double>(), WithinAbs(12.0, 1e-7));
  CHECK(constraintOf(b.state(), distance["id"].get<std::uint32_t>())["value"] == "-gap*2");
}

TEST_CASE("constraints that cannot be made are refused in plain words, and a reference that is lost marks its constraint") {
  Bench b;
  const auto refused = [&](Json constraint) {
    constraint["doc"] = b.bench;
    return errorOf(call(b.session, "constraint.add", constraint));
  };
  const std::string edge = edgeBetween(b.session, b.brickPart, "box:1:xmin", "box:1:ymin");
  CHECK(refused({{"type", "concentric"}, {"a", on(b.brick, face("box:1:zmin"))}, {"b", on(b.base, face("box:1:zmax"))}}) ==
        "a Concentric cannot be made between a plane and a plane: it takes two circular edges");
  CHECK(refused({{"type", "touchAlign"}, {"orientation", "touch"}, {"a", on(b.brick, {{"type", "edge"}, {"name", edge}})}, {"b", on(b.base, face("box:1:zmax"))}})
            .find("a Touch cannot be made between a line and a plane") != std::string::npos);
  CHECK(refused({{"type", "touchAlign"}, {"a", on(b.brick, face("box:1:zmin"))}, {"b", on(b.brick, face("box:1:zmax"))}}) ==
        "the two objects of a constraint belong to the same component: nothing could move");
  CHECK(refused({{"type", "parallel"}, {"a", {{"type", "datum"}, {"name", "XZ"}}}, {"b", {{"type", "datum"}, {"name", "XY"}}}}) ==
        "a constraint positions components: one of its two objects at least must belong to a component");
  CHECK(refused({{"type", "fix"}, {"a", on(b.brick, face("box:1:zmin"))}}) == "a Fix is put on a component of this assembly");
  CHECK(refused({{"type", "weld"}, {"a", whole(b.brick)}, {"b", whole(b.base)}}) == "unknown type of constraint: weld");
  CHECK(refused({{"type", "distance"}, {"a", on(b.brick, face("box:1:zmin"))}, {"b", on(b.base, face("box:1:zmax"))}}) == "a Distance needs a value");
  CHECK(b.state()["constraints"].size() == 1);

  // A stepped part whose upper block carries the face constrained: without that block the face is gone.
  const auto stepped = blockPart(b.session, "stepped", 20.0, 20.0, 10.0);
  REQUIRE(call(b.session, "feature.add",
               {{"doc", stepped}, {"type", "block"}, {"params", {{"origin", {5.0, 5.0, 10.0}}, {"dx", 10.0}, {"dy", 10.0}, {"dz", 5.0}, {"boolean", "unite"}}}})["id"] == 2);
  const auto step = addComponent(b.session, b.bench, stepped, at(40.0, 40.0, 60.0));
  const Json touch = b.touchAlign("touch", on(step, face("box:2:zmax")), on(b.base, face("box:1:zmax")));
  CHECK(touch["status"] == "solved");
  // Its top against the plate: upside down, 15 high.
  checkVector(b.placed(step)["z"], {0.0, 0.0, -1.0});
  CHECK_THAT(b.placed(step)["origin"][2].get<double>(), WithinAbs(25.0, 1e-7));
  call(b.session, "feature.suppress", {{"doc", stepped}, {"id", 2}, {"suppressed", true}});
  Json state = b.state();
  const Json lost = constraintOf(state, touch["id"].get<std::uint32_t>());
  INFO(lost.dump());
  CHECK(lost["status"] == "lost");
  CHECK(lost["message"].get<std::string>().find("box:2:zmax") != std::string::npos);
  CHECK(state["solved"] == false);
  CHECK(componentOf(state, step)["error"] == true);
  CHECK(componentOf(state, step)["position"] == "unconstrained");
  // The component stays where it was, and the constraint holds again when the face comes back.
  CHECK_THAT(b.placed(step)["origin"][2].get<double>(), WithinAbs(25.0, 1e-7));
  call(b.session, "feature.suppress", {{"doc", stepped}, {"id", 2}, {"suppressed", false}});
  CHECK(b.statusOf(touch["id"].get<std::uint32_t>()) == "solved");
  CHECK(b.state()["solved"] == true);

  // A constraint on a suppressed component waits for it.
  call(b.session, "component.update", {{"doc", b.bench}, {"component", step}, {"suppressed", true}});
  state = b.state();
  CHECK(constraintOf(state, touch["id"].get<std::uint32_t>())["status"] == "inactive");
  CHECK(state["solved"] == true);
}

TEST_CASE("concentric, centre and axis, fit, align and lock, and bond position round parts") {
  Session session("test");
  const auto postPart = cylinderPart(session, "post", 10.0, 40.0);
  const auto capPart = cylinderPart(session, "cap", 16.0, 4.0);
  const auto sleevePart = cylinderPart(session, "sleeve", 10.0, 12.0);
  const auto stand = newPart(session, "stand");
  const auto post = addComponent(session, stand, postPart);
  const auto cap = addComponent(session, stand, capPart, at(30.0, 20.0, 7.0));
  const auto sleeve = addComponent(session, stand, sleevePart, at(-25.0, 15.0, 3.0));
  const auto tilt = [&](std::uint32_t component, const Json& origin) {
    REQUIRE(call(session, "component.move",
                 {{"doc", stand}, {"component", component}, {"motion", {{"type", "angle"}, {"axis", {{"point", origin}, {"direction", {1.0, 2.0, 3.0}}}}, {"angle", 20.0}}}})
                .contains("components"));
  };
  tilt(cap, {30.0, 20.0, 7.0});
  tilt(sleeve, {-25.0, 15.0, 3.0});
  const auto add = [&](Json constraint) {
    constraint["doc"] = stand;
    const Json added = call(session, "constraint.add", constraint);
    INFO(added.dump());
    REQUIRE(added.contains("id"));
    return added;
  };
  const auto component = [&](std::uint32_t id) { return componentOf(stateOf(session, stand), id); };
  const auto remove = [&](const Json& constraint) { call(session, "constraint.remove", {{"doc", stand}, {"id", constraint["id"]}}); };
  const Json fixed = add({{"type", "fix"}, {"a", whole(post)}});
  const Json postTop = on(post, {{"type", "edge"}, {"name", edgeBetween(session, postPart, "cylinder:1:end", "cylinder:1:wall")}});
  const Json capBottom = on(cap, {{"type", "edge"}, {"name", edgeBetween(session, capPart, "cylinder:1:start", "cylinder:1:wall")}});
  const Json wall = face("cylinder:1:wall");

  // The bottom circle of the cap on the top circle of the post: only a turn about the axis is left.
  const Json concentric = add({{"type", "concentric"}, {"a", capBottom}, {"b", postTop}});
  CHECK(concentric["status"] == "solved");
  Json placed = component(cap);
  checkVector(placed["transform"]["origin"], {0.0, 0.0, 40.0});
  checkVector(placed["transform"]["z"], {0.0, 0.0, 1.0});
  CHECK(placed["dof"]["count"] == 1);
  REQUIRE(placed["dof"]["rotations"].size() == 1);
  checkVector(placed["dof"]["rotations"][0]["axis"], {0.0, 0.0, 1.0});
  CHECK_THAT(placed["dof"]["rotations"][0]["point"][0].get<double>(), WithinAbs(0.0, 1e-6));
  CHECK_THAT(placed["dof"]["rotations"][0]["point"][1].get<double>(), WithinAbs(0.0, 1e-6));
  CHECK(placed["dof"]["translations"].empty());
  remove(concentric);

  // The axes of two cylindrical faces on one line: free along it and about it. Prefer Touch comes to the same for round faces.
  call(session, "component.setTransform", {{"doc", stand}, {"component", cap}, {"transform", at(30.0, 20.0, 7.0)}});
  tilt(cap, {30.0, 20.0, 7.0});
  const Json coaxial = add({{"type", "touchAlign"}, {"orientation", "inferCenterAxis"}, {"a", on(cap, wall)}, {"b", on(post, wall)}});
  CHECK(coaxial["status"] == "solved");
  placed = component(cap);
  checkVector(placed["transform"]["z"], {0.0, 0.0, 1.0});
  CHECK_THAT(placed["transform"]["origin"][0].get<double>(), WithinAbs(0.0, 1e-7));
  CHECK_THAT(placed["transform"]["origin"][1].get<double>(), WithinAbs(0.0, 1e-7));
  CHECK(placed["dof"]["count"] == 2);
  REQUIRE(placed["dof"]["translations"].size() == 1);
  checkVector(placed["dof"]["translations"][0], {0.0, 0.0, 1.0});
  CHECK(placed["dof"]["rotations"].size() == 1);
  const Json preferred = add({{"type", "touchAlign"}, {"a", on(cap, wall)}, {"b", on(post, wall)}});
  CHECK(preferred["status"] == "redundant");
  remove(preferred);
  // A plane is not something to infer an axis from.
  CHECK(errorOf(call(session, "constraint.add",
                     {{"doc", stand}, {"type", "touchAlign"}, {"orientation", "inferCenterAxis"}, {"a", on(cap, face("cylinder:1:end"))}, {"b", on(post, wall)}}))
            .find("Infer Center/Axis cannot be made between a plane and a cylindrical face") != std::string::npos);

  // Fit wants the same radius, when it is made and afterwards.
  CHECK(errorOf(call(session, "constraint.add", {{"doc", stand}, {"type", "fit"}, {"a", on(cap, wall)}, {"b", on(post, wall)}}))
            .find("do not have the same radius") != std::string::npos);
  const Json fit = add({{"type", "fit"}, {"a", on(sleeve, wall)}, {"b", on(post, wall)}});
  CHECK(fit["status"] == "solved");
  placed = component(sleeve);
  CHECK_THAT(placed["transform"]["origin"][0].get<double>(), WithinAbs(0.0, 1e-7));
  CHECK_THAT(placed["transform"]["origin"][1].get<double>(), WithinAbs(0.0, 1e-7));
  CHECK_THAT(std::abs(placed["transform"]["z"][2].get<double>()), WithinAbs(1.0, 1e-7));
  CHECK(placed["dof"]["count"] == 2);
  call(session, "feature.update", {{"doc", sleevePart}, {"id", 1}, {"params", {{"diameter", 12.0}, {"height", 12.0}}}});
  Json state = stateOf(session, stand);
  CHECK(constraintOf(state, fit["id"].get<std::uint32_t>())["status"] == "conflicting");
  CHECK(constraintOf(state, fit["id"].get<std::uint32_t>())["message"].get<std::string>().find("same radius") != std::string::npos);
  call(session, "doc.undo", {{"doc", sleevePart}});
  CHECK(constraintOf(stateOf(session, stand), fit["id"].get<std::uint32_t>())["status"] == "solved");
  remove(fit);
  remove(coaxial);

  // Align and lock: on one axis and no longer turning about it. A turn asked for is taken back.
  const Json locked = add({{"type", "alignLock"}, {"a", on(cap, wall)}, {"b", on(post, wall)}});
  CHECK(locked["status"] == "solved");
  placed = component(cap);
  CHECK(placed["dof"]["count"] == 1);
  REQUIRE(placed["dof"]["translations"].size() == 1);
  checkVector(placed["dof"]["translations"][0], {0.0, 0.0, 1.0});
  CHECK(placed["dof"]["rotations"].empty());
  const Json before = placed["transform"];
  const Json turned = call(session, "component.move",
                           {{"doc", stand}, {"component", cap}, {"motion", {{"type", "angle"}, {"axis", on(post, wall)}, {"angle", 30.0}}}});
  checkVector(turned["components"][0]["transform"]["x"], {before["x"][0].get<double>(), before["x"][1].get<double>(), before["x"][2].get<double>()}, 1e-6);
  // Along the axis it is free: the move is kept.
  const Json slid = call(session, "component.move", {{"doc", stand}, {"component", cap}, {"motion", {{"type", "delta"}, {"delta", {3.0, 0.0, 9.0}}}}});
  checkVector(slid["components"][0]["transform"]["origin"], {0.0, 0.0, before["origin"][2].get<double>() + 9.0}, 1e-6);
  remove(locked);

  // Bonded, two components move as one.
  call(session, "constraint.remove", {{"doc", stand}, {"id", fixed["id"]}});
  call(session, "component.setTransform", {{"doc", stand}, {"component", cap}, {"transform", at(0.0, 0.0, 40.0)}});
  const Json bond = add({{"type", "bond"}, {"a", whole(post)}, {"b", whole(cap)}});
  CHECK(bond["status"] == "solved");
  state = stateOf(session, stand);
  CHECK(componentOf(state, cap)["dof"]["count"] == 6);
  CHECK(componentOf(state, cap)["position"] == "partiallyConstrained");
  const Json carried = call(session, "component.move", {{"doc", stand}, {"component", post}, {"motion", {{"type", "delta"}, {"delta", {10.0, 0.0, 0.0}}}}});
  checkVector(carried["components"][0]["transform"]["origin"], {10.0, 0.0, 0.0}, 1e-6);
  checkVector(component(cap)["transform"]["origin"], {10.0, 0.0, 40.0}, 1e-6);
  call(session, "component.move",
       {{"doc", stand}, {"component", post}, {"motion", {{"type", "angle"}, {"axis", {{"point", {10.0, 0.0, 0.0}}, {"direction", {1.0, 0.0, 0.0}}}}, {"angle", 90.0}}}});
  // The post lies along -Y; the cap is still at its end.
  checkVector(component(cap)["transform"]["origin"], {10.0, -40.0, 0.0}, 1e-6);
  checkVector(component(cap)["transform"]["z"], {0.0, -1.0, 0.0}, 1e-6);
  // With one of the two fixed the other cannot move at all.
  add({{"type", "fix"}, {"a", whole(post)}});
  CHECK(component(cap)["position"] == "fullyConstrained");
  CHECK(errorOf(call(session, "component.move", {{"doc", stand}, {"component", post}, {"motion", {{"type", "delta"}, {"delta", {1.0, 0.0, 0.0}}}}})) ==
        "component post is fixed: remove or suppress its Fix constraint to move it");
  const Json held = call(session, "component.move", {{"doc", stand}, {"component", cap}, {"motion", {{"type", "delta"}, {"delta", {1.0, 2.0, 3.0}}}}});
  checkVector(held["components"][0]["transform"]["origin"], {10.0, -40.0, 0.0}, 1e-6);
}

TEST_CASE("a cylinder touches a plane along a line") {
  Bench b;
  const auto rodPart = cylinderPart(b.session, "rod", 10.0, 40.0);
  // Standing upright above the plate: its axis along the normal, where no way of laying it down is better than another.
  const auto rod = addComponent(b.session, b.bench, rodPart, at(20.0, 30.0, 50.0));
  const Json touch = b.touchAlign("touch", on(rod, face("cylinder:1:wall")), on(b.base, face("box:1:zmax")));
  CHECK(touch["status"] == "solved");
  const Json placed = componentOf(b.state(), rod);
  // Lying on the plate: its axis level, one radius above the top.
  CHECK_THAT(placed["transform"]["z"][2].get<double>(), WithinAbs(0.0, 1e-7));
  CHECK_THAT(placed["transform"]["origin"][2].get<double>(), WithinAbs(15.0, 1e-7));
  CHECK(placed["dof"]["count"] == 4);
  const Json gap = call(b.session, "measure.distance", {{"doc", b.bench}, {"a", whole(rod)}, {"b", whole(b.base)}});
  CHECK_THAT(gap["distance"].get<double>(), WithinAbs(0.0, 1e-6));
  CHECK(call(b.session, "assembly.interference", {{"doc", b.bench}, {"a", whole(rod)}, {"b", whole(b.base)}})["type"] == "touching");
}

TEST_CASE("constraints in a ring are solved together, and a ring that cannot close says which constraints are at odds") {
  Bench b;
  call(b.session, "component.remove", {{"doc", b.bench}, {"component", b.brick}});
  std::array<std::uint32_t, 3> bricks{};
  for (std::size_t k = 0; k < 3; ++k) {
    bricks[k] = addComponent(b.session, b.bench, b.brickPart, at(30.0 * static_cast<double>(k), 5.0, 50.0));
    // Standing on the plate, flush with its front: each brick can only slide along X.
    b.touchAlign("touch", on(bricks[k], face("box:1:zmin")), on(b.base, face("box:1:zmax")));
    b.touchAlign("align", on(bricks[k], face("box:1:ymin")), on(b.base, face("box:1:ymin")));
    CHECK(componentOf(b.state(), bricks[k])["dof"]["count"] == 1);
  }
  const auto gap = [&](std::uint32_t left, std::uint32_t right) {
    return b.add({{"type", "distance"}, {"a", on(left, face("box:1:xmax"))}, {"b", on(right, face("box:1:xmin"))}, {"value", 5.0}});
  };
  const Json first = gap(bricks[0], bricks[1]);
  const Json second = gap(bricks[1], bricks[2]);
  CHECK(b.state()["dof"] == 1);
  // The last brick 50 inside the far side of the plate: the two others must follow it, which moving it alone cannot do.
  const Json far = b.add({{"type", "distance"}, {"a", on(b.base, face("box:1:xmax"))}, {"b", on(bricks[2], face("box:1:xmax"))}, {"value", -50.0}});
  CHECK(far["status"] == "solved");
  const auto xOf = [&](std::size_t k) { return b.placed(bricks[k])["origin"][0].get<double>(); };
  CHECK_THAT(xOf(2), WithinAbs(40.0, 1e-7));
  CHECK_THAT(xOf(1), WithinAbs(25.0, 1e-7));
  CHECK_THAT(xOf(0), WithinAbs(10.0, 1e-7));
  CHECK(b.state()["dof"] == 0);
  // The ring closed by a fourth distance that agrees: every one of the four could now be removed without freeing anything.
  const Json near = b.add({{"type", "distance"}, {"a", on(b.base, face("box:1:xmin"))}, {"b", on(bricks[0], face("box:1:xmin"))}, {"value", -10.0}});
  CHECK(near["status"] == "redundant");
  Json state = b.state();
  CHECK(state["solved"] == true);
  for (const Json& constraint : {first, second, far}) {
    CHECK(constraintOf(state, constraint["id"].get<std::uint32_t>())["status"] == "redundant");
  }
  for (std::size_t k = 0; k < 3; ++k) {
    checkUpright(b.placed(bricks[k]));
    CHECK(componentOf(state, bricks[k])["position"] == "fullyConstrained");
  }
  CHECK_THAT(xOf(0), WithinAbs(10.0, 1e-7));

  // A ring that cannot close: the four distances are at odds, the touches and aligns are not, and nothing moved.
  CHECK(call(b.session, "constraint.update", {{"doc", b.bench}, {"id", near["id"]}, {"value", -12.0}})["status"] == "conflicting");
  state = b.state();
  CHECK(state["solved"] == false);
  int conflicting = 0;
  for (const Json& constraint : state["constraints"]) {
    conflicting += constraint["status"] == "conflicting" ? 1 : 0;
    if (constraint["type"] != "distance") {
      CHECK(constraint["status"] != "conflicting");
    }
  }
  CHECK(conflicting == 4);
  CHECK_THAT(xOf(0), WithinAbs(10.0, 1e-7));
  CHECK_THAT(xOf(2), WithinAbs(40.0, 1e-7));
}

TEST_CASE("a component that is moved or dragged keeps to its constraints") {
  Bench b;
  b.touchAlign("touch", on(b.brick, face("box:1:zmin")), on(b.base, face("box:1:zmax")));
  call(b.session, "component.setTransform", {{"doc", b.bench}, {"component", b.brick}, {"transform", at(20.0, 20.0, 10.0)}});
  // Lifted and slid: the slide is kept, the lift is not.
  const Json moved = call(b.session, "component.move", {{"doc", b.bench}, {"component", b.brick}, {"motion", {{"type", "delta"}, {"delta", {5.0, -3.0, 7.0}}}}});
  checkVector(moved["components"][0]["transform"]["origin"], {25.0, 17.0, 10.0}, 1e-6);
  checkUpright(moved["components"][0]["transform"]);

  // A drag proposes a place and gets back where the constraints allow; the document is not changed.
  const Json dragged = call(b.session, "assembly.drag", {{"doc", b.bench}, {"component", b.brick}, {"transform", at(60.0, 70.0, 31.0)}});
  INFO(dragged.dump());
  CHECK(dragged["solved"] == true);
  REQUIRE(dragged["components"].size() == 2);
  CHECK(dragged["components"][1]["id"] == b.brick);
  checkVector(dragged["components"][1]["transform"]["origin"], {60.0, 70.0, 10.0}, 1e-6);
  CHECK_THAT(dragged["components"][1]["matrix"][14].get<double>(), WithinAbs(10.0, 1e-6));
  checkVector(dragged["components"][0]["transform"]["origin"], {0.0, 0.0, 0.0});
  checkVector(b.placed(b.brick)["origin"], {25.0, 17.0, 10.0}, 1e-6);
  CHECK(call(b.session, "doc.state", {{"doc", b.bench}})["canRedo"] == false);
  // From the places a previous drag gave, with the freedoms left when asked for.
  const Json again = call(b.session, "assembly.drag",
                          {{"doc", b.bench}, {"component", b.brick}, {"transform", at(61.0, 70.0, 12.0)}, {"from", dragged["components"]}, {"status", true}});
  checkVector(again["components"][1]["transform"]["origin"], {61.0, 70.0, 10.0}, 1e-6);
  CHECK(again["status"]["components"][std::to_string(b.brick)]["dof"]["count"] == 3);
  // A fixed component does not follow a drag.
  const Json fixedDrag = call(b.session, "assembly.drag", {{"doc", b.bench}, {"component", b.base}, {"transform", at(5.0, 5.0, 5.0)}});
  checkVector(fixedDrag["components"][0]["transform"]["origin"], {0.0, 0.0, 0.0});
  CHECK(errorOf(call(b.session, "component.setTransform", {{"doc", b.bench}, {"component", b.base}, {"transform", at(1.0, 0.0, 0.0)}})) ==
        "component plate is fixed: remove or suppress its Fix constraint to move it");

  // Without the Fix, the plate is moved and the brick, which touches it, follows.
  call(b.session, "constraint.remove", {{"doc", b.bench}, {"id", b.fix}});
  const Json lifted = call(b.session, "component.move", {{"doc", b.bench}, {"component", b.base}, {"motion", {{"type", "delta"}, {"delta", {0.0, 0.0, 8.0}}}}});
  CHECK_THAT(lifted["components"][0]["transform"]["origin"][2].get<double>(), WithinAbs(8.0, 0.5));
  const double plateZ = b.placed(b.base)["origin"][2].get<double>();
  CHECK_THAT(b.placed(b.brick)["origin"][2].get<double>(), WithinAbs(plateZ + 10.0, 1e-6));
}

TEST_CASE("a constraint reaches geometry inside a subassembly, which moves as one") {
  Bench b;
  const auto pair = newPart(b.session, "pair");
  addComponent(b.session, pair, b.brickPart);
  const auto second = addComponent(b.session, pair, b.brickPart, at(50.0, 0.0, 0.0));
  const auto placed = addComponent(b.session, b.bench, pair, at(10.0, 10.0, 80.0));
  b.tilt(placed, 15.0);
  const Json inner = {{"occurrence", ids({placed, second})}, {"ref", face("box:1:zmin")}};
  const Json touch = b.touchAlign("touch", inner, on(b.base, face("box:1:zmax")));
  CHECK(touch["status"] == "solved");
  const Json state = b.state();
  checkVector(componentOf(state, placed)["transform"]["z"], {0.0, 0.0, 1.0});
  CHECK_THAT(componentOf(state, placed)["transform"]["origin"][2].get<double>(), WithinAbs(10.0, 1e-7));
  CHECK(constraintOf(state, touch["id"].get<std::uint32_t>())["a"]["occurrence"] == ids({placed, second}));
  // Both bricks of the pair stand on the plate.
  for (const Json& occurrence : state["occurrences"]) {
    if (occurrence["path"].size() == 2) {
      CHECK_THAT(occurrence["matrix"][14].get<double>(), WithinAbs(10.0, 1e-7));
    }
  }
  CHECK(errorOf(call(b.session, "constraint.add", {{"doc", b.bench}, {"type", "fix"}, {"a", {{"occurrence", ids({placed, second})}}}})) ==
        "a Fix is put on a component of this assembly");
  // Moving the second brick inside the pair by 5 upwards lowers nothing: the pair is solved again from the assembly above.
  call(b.session, "component.move", {{"doc", pair}, {"component", second}, {"motion", {{"type", "delta"}, {"delta", {0.0, 0.0, 5.0}}}}});
  CHECK_THAT(b.placed(placed)["origin"][2].get<double>(), WithinAbs(5.0, 1e-7));
}

namespace {

struct Timing {
  double building = 0.0;
  double following = 0.0;
  double dragging = 0.0;
};

// A tower of bricks on the plate, each held on the one below by three constraints.
Timing tower(int links) {
  Bench b;
  b.touchAlign("touch", on(b.brick, face("box:1:zmin")), on(b.base, face("box:1:zmax")));
  b.touchAlign("align", on(b.brick, face("box:1:ymin")), on(b.base, face("box:1:ymin")));
  b.add({{"type", "distance"}, {"a", on(b.base, face("box:1:xmin"))}, {"b", on(b.brick, face("box:1:xmin"))}, {"value", 0.0}});
  std::uint32_t previous = b.brick;
  const auto seconds = [](std::chrono::steady_clock::time_point from) { return std::chrono::duration<double>(std::chrono::steady_clock::now() - from).count(); };
  auto started = std::chrono::steady_clock::now();
  for (int k = 0; k < links; ++k) {
    const auto next = addComponent(b.session, b.bench, b.brickPart, at(15.0 * (k + 1), 3.0, 40.0));
    b.touchAlign("touch", on(next, face("box:1:zmin")), on(previous, face("box:1:zmax")));
    b.touchAlign("align", on(next, face("box:1:ymin")), on(previous, face("box:1:ymin")));
    b.touchAlign("align", on(next, face("box:1:xmin")), on(previous, face("box:1:xmin")));
    previous = next;
  }
  Timing timing;
  timing.building = seconds(started);
  // The last brick stands 10 + 30 for each brick under it high.
  const Json state = b.state();
  CHECK(state["solved"] == true);
  CHECK(state["dof"] == 0);
  CHECK(state["timedOut"] == false);
  checkVector(componentOf(state, previous)["transform"]["origin"], {0.0, 0.0, 10.0 + 30.0 * links}, 1e-6);
  // The plate made thicker moves the whole tower at once.
  started = std::chrono::steady_clock::now();
  call(b.session, "feature.update", {{"doc", b.plate}, {"id", 1}, {"params", {{"dx", 100.0}, {"dy", 100.0}, {"dz", 14.0}}}});
  timing.following = seconds(started);
  checkVector(b.placed(previous)["origin"], {0.0, 0.0, 14.0 + 30.0 * links}, 1e-6);
  // Without the distance that held it, the tower slides along X as one when its top is dragged.
  call(b.session, "constraint.remove", {{"doc", b.bench}, {"id", 4}});
  started = std::chrono::steady_clock::now();
  const Json dragged = call(b.session, "assembly.drag", {{"doc", b.bench}, {"component", previous}, {"transform", at(20.0, 0.0, 14.0 + 30.0 * links)}});
  timing.dragging = seconds(started);
  CHECK(dragged["solved"] == true);
  checkVector(dragged["components"][1]["transform"]["origin"], {20.0, 0.0, 14.0}, 1e-6);
  return timing;
}

}  // namespace

TEST_CASE("a tower of constrained bricks follows an edit and a drag in bounded time") {
  // Measured with sanitizers and without optimisation: 0.3 s for the edit and 0.2 s for the drag
  // with ten bricks, 1.6 s and 0.4 s with twenty. The bounds only catch a solve that no longer ends.
  const Timing ten = tower(9);
  CHECK(ten.following < 30.0);
  CHECK(ten.dragging < 30.0);
}

TEST_CASE("a constraint renamed keeps its parameters, its status and the positions, conflicting or lost, and the name is one undo step") {
  Bench b;
  b.touchAlign("touch", on(b.brick, face("box:1:zmin")), on(b.base, face("box:1:zmax")));
  b.touchAlign("align", on(b.brick, face("box:1:xmin")), on(b.base, face("box:1:xmin")));
  b.add({{"type", "distance"}, {"a", on(b.base, face("box:1:ymin"))}, {"b", on(b.brick, face("box:1:ymin"))}, {"value", 15.0}});
  const Json conflict = b.add({{"type", "distance"}, {"a", on(b.base, face("box:1:ymin"))}, {"b", on(b.brick, face("box:1:ymin"))}, {"value", 40.0}});
  REQUIRE(conflict["status"] == "conflicting");
  const auto conflictId = conflict["id"].get<std::uint32_t>();

  const auto renamed = [&](std::uint32_t id, const std::string& name, const char* status) {
    const Json before = b.state();
    const Json answer = call(b.session, "constraint.update", {{"doc", b.bench}, {"id", id}, {"name", name}});
    INFO(answer.dump());
    CHECK(errorOf(answer).empty());
    CHECK(answer["status"] == status);
    const Json after = b.state();
    Json expected = constraintOf(before, id);
    if (name.empty()) {
      expected.erase("name");
    } else {
      expected["name"] = name;
    }
    CHECK(constraintOf(after, id) == expected);
    for (const Json& constraint : before["constraints"]) {
      if (constraint["id"] != id) {
        CHECK(constraintOf(after, constraint["id"].get<std::uint32_t>()) == constraint);
      }
    }
    CHECK(after["components"] == before["components"]);
    return before;
  };

  const Json unnamed = renamed(conflictId, "gap", "conflicting");
  call(b.session, "doc.undo", {{"doc", b.bench}});
  CHECK(b.state()["constraints"] == unnamed["constraints"]);
  CHECK(b.state()["components"] == unnamed["components"]);
  call(b.session, "doc.redo", {{"doc", b.bench}});
  CHECK(constraintOf(b.state(), conflictId)["name"] == "gap");
  renamed(conflictId, "", "conflicting");

  // A constraint on a face that is gone is renamed all the same.
  const auto stepped = blockPart(b.session, "stepped", 20.0, 20.0, 10.0);
  REQUIRE(call(b.session, "feature.add",
               {{"doc", stepped}, {"type", "block"}, {"params", {{"origin", {5.0, 5.0, 10.0}}, {"dx", 10.0}, {"dy", 10.0}, {"dz", 5.0}, {"boolean", "unite"}}}})["id"] == 2);
  const auto step = addComponent(b.session, b.bench, stepped, at(40.0, 40.0, 60.0));
  const Json touch = b.touchAlign("touch", on(step, face("box:2:zmax")), on(b.base, face("box:1:zmax")));
  call(b.session, "feature.suppress", {{"doc", stepped}, {"id", 2}, {"suppressed", true}});
  const auto lostId = touch["id"].get<std::uint32_t>();
  REQUIRE(b.statusOf(lostId) == "lost");
  renamed(lostId, "seat", "lost");
  call(b.session, "doc.undo", {{"doc", b.bench}});
  CHECK_FALSE(constraintOf(b.state(), lostId).contains("name"));
}

TEST_CASE("a point of a component, by coordinates of its part or as a place on an edge, is constrained as a point") {
  Bench b;
  const auto pointAt = [](double x, double y, double z) { return Json{{"type", "point"}, {"at", {x, y, z}}}; };
  const Json corner = on(b.base, pointAt(100.0, 100.0, 10.0));

  // The Model reference set, which components show by default, does not hide a point given by coordinates.
  const Json touch = b.touchAlign("touch", on(b.brick, pointAt(0.0, 0.0, 0.0)), corner);
  CHECK(touch["status"] == "solved");
  Json brick = componentOf(b.state(), b.brick);
  checkVector(brick["transform"]["origin"], {100.0, 100.0, 10.0});
  CHECK(brick["dof"]["count"] == 3);
  CHECK(brick["dof"]["translations"].empty());
  call(b.session, "constraint.remove", {{"doc", b.bench}, {"id", touch["id"]}});

  const Json middle = b.touchAlign("touch", on(b.brick, {{"type", "edge"}, {"id", 1}, {"at", "middle"}}), corner);
  CHECK(middle["status"] == "solved");
  const Json place = constraintOf(b.state(), middle["id"].get<std::uint32_t>())["a"];
  INFO(place.dump());
  CHECK(place["ref"]["at"] == "middle");
  CHECK(place["ref"].contains("name"));
  const auto distance = [&](const Json& a) { return call(b.session, "measure.distance", {{"doc", b.bench}, {"a", a}, {"b", corner}})["distance"].get<double>(); };
  CHECK_THAT(distance(place), WithinAbs(0.0, 1e-6));
  Json edge = place;
  edge["ref"].erase("at");
  CHECK_THAT(distance(edge), WithinAbs(0.0, 1e-6));
  Json start = place;
  start["ref"]["at"] = "start";
  Json end = place;
  end["ref"]["at"] = "end";
  CHECK(distance(start) > 4.9);
  CHECK_THAT(distance(start), WithinAbs(distance(end), 1e-6));
  CHECK(componentOf(b.state(), b.brick)["dof"]["count"] == 3);
}
