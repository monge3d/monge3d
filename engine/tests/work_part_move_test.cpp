// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "assembly_support.hpp"

// Move Component, Set Transform and the drag of a constraint acting on the components of a
// subassembly that is the work part, given and answered in the displayed assembly.

using namespace assembled;

namespace {

std::array<double, 3> originOf(const Json& matrix) { return {matrix[12].get<double>(), matrix[13].get<double>(), matrix[14].get<double>()}; }
std::array<double, 3> xAxisOf(const Json& matrix) { return {matrix[0].get<double>(), matrix[1].get<double>(), matrix[2].get<double>()}; }

Json occurrenceAt(const Json& state, const Json& path) {
  for (const Json& occurrence : state["occurrences"]) {
    if (occurrence["path"] == path) {
      return occurrence;
    }
  }
  return {};
}

Json placedOf(const Json& answer, std::uint32_t id) {
  for (const Json& placed : answer["components"]) {
    if (placed["id"] == id) {
      return placed;
    }
  }
  return {};
}

// A subassembly of a fixed plate and a brick standing on it (free to slide on the plate and turn about its normal),
// shown twice in a top assembly: `held`, the work part, turned a quarter about Z and lifted to (200, 100, 50), and
// `twin`, placed plainly at (0, -300, 0). A point (x, y, z) of the subassembly is (200 - y, 100 + x, 50 + z) in the top.
struct Nested {
  Session session{"test"};
  std::uint32_t plate = blockPart(session, "plate", 100.0, 50.0, 10.0);
  std::uint32_t brickPart = blockPart(session, "brick", 10.0, 10.0, 10.0);
  std::uint32_t sub = newPart(session, "sub");
  std::uint32_t base = addComponent(session, sub, plate);
  std::uint32_t brick = addComponent(session, sub, brickPart, at(20.0, 5.0, 30.0));
  std::uint32_t top = newPart(session, "top");
  std::uint32_t held = addComponent(session, top, sub, {{"origin", {200.0, 100.0, 50.0}}, {"x", {0.0, 1.0, 0.0}}, {"y", {-1.0, 0.0, 0.0}}});
  std::uint32_t twin = addComponent(session, top, sub, at(0.0, -300.0, 0.0));

  Nested() {
    REQUIRE(call(session, "constraint.add", {{"doc", sub}, {"type", "fix"}, {"a", whole(base)}})["status"] == "solved");
    REQUIRE(call(session, "constraint.add", {{"doc", sub}, {"type", "touchAlign"}, {"a", on(brick, face("box:1:zmin"))}, {"b", on(base, face("box:1:zmax"))}})["status"] ==
            "solved");
    REQUIRE(call(session, "assembly.setWorkPart", {{"doc", top}, {"occurrence", ids({held})}}).contains("workPart"));
    checkVector(Json(inSub()), {20.0, 5.0, 10.0}, 1e-6);
  }

  std::array<double, 3> inSub() { return originOf(componentOf(stateOf(session, sub), brick)["matrix"]); }
};

}  // namespace

TEST_CASE("a component of a subassembly work part moves by a motion given in the displayed assembly") {
  Nested n;
  // Along +Y of the top is along +X of the subassembly.
  const Json moved = call(n.session, "component.move", {{"doc", n.top}, {"component", n.brick}, {"motion", {{"type", "delta"}, {"delta", {0.0, 15.0, 0.0}}}}});
  INFO(moved.dump());
  REQUIRE(moved.contains("components"));
  CHECK(moved["assembly"] == n.sub);
  checkVector(Json(originOf(placedOf(moved, n.brick)["matrix"])), {195.0, 135.0, 60.0}, 1e-6);
  checkVector(Json(n.inSub()), {35.0, 5.0, 10.0}, 1e-6);
  CHECK(componentOf(stateOf(n.session, n.top), n.held)["transform"]["origin"] == Json({200.0, 100.0, 50.0}));

  // Every occurrence of the subassembly shows its part as it now is.
  const Json state = stateOf(n.session, n.top);
  checkVector(Json(originOf(occurrenceAt(state, ids({n.held, n.brick}))["matrix"])), {195.0, 135.0, 60.0}, 1e-6);
  checkVector(Json(originOf(occurrenceAt(state, ids({n.twin, n.brick}))["matrix"])), {35.0, -295.0, 10.0}, 1e-6);

  // Lifted off the plate, the subassembly's own constraint brings it straight back down.
  const Json lifted = call(n.session, "component.move", {{"doc", n.top}, {"component", n.brick}, {"motion", {{"type", "distance"}, {"vector", {0.0, 0.0, 1.0}}, {"distance", 20.0}}}});
  INFO(lifted.dump());
  checkVector(Json(originOf(placedOf(lifted, n.brick)["matrix"])), {195.0, 135.0, 60.0}, 1e-6);

  // A turn about an axis of the top, through the brick's corner: about Z of the subassembly too.
  const Json turned = call(n.session, "component.move", {{"doc", n.top}, {"component", n.brick},
                                                         {"motion", {{"type", "angle"}, {"axis", {{"point", {195.0, 135.0, 0.0}}, {"direction", {0.0, 0.0, 1.0}}}}, {"angle", 90.0}}}});
  INFO(turned.dump());
  checkVector(Json(originOf(placedOf(turned, n.brick)["matrix"])), {195.0, 135.0, 60.0}, 1e-6);
  checkVector(Json(xAxisOf(placedOf(turned, n.brick)["matrix"])), {-1.0, 0.0, 0.0}, 1e-9);
  checkVector(Json(xAxisOf(componentOf(stateOf(n.session, n.sub), n.brick)["matrix"])), {0.0, 1.0, 0.0}, 1e-9);

  // Each move is one step of undo of the subassembly, its constraints untouched.
  REQUIRE(errorOf(call(n.session, "doc.undo", {{"doc", n.sub}})).empty());
  checkVector(Json(xAxisOf(componentOf(stateOf(n.session, n.sub), n.brick)["matrix"])), {1.0, 0.0, 0.0}, 1e-9);
  REQUIRE(errorOf(call(n.session, "doc.undo", {{"doc", n.sub}})).empty());
  checkVector(Json(n.inSub()), {35.0, 5.0, 10.0}, 1e-6);
  REQUIRE(errorOf(call(n.session, "doc.undo", {{"doc", n.sub}})).empty());
  checkVector(Json(n.inSub()), {20.0, 5.0, 10.0}, 1e-6);
  CHECK(stateOf(n.session, n.sub)["constraints"].size() == 2);

  // The fixed plate is refused, as in the displayed assembly.
  const Json fixed = call(n.session, "component.move", {{"doc", n.top}, {"component", n.base}, {"motion", {{"type", "delta"}, {"delta", {1.0, 0.0, 0.0}}}}});
  CHECK(errorOf(fixed).find("is fixed") != std::string::npos);
}

TEST_CASE("a transform set and a drag in a subassembly work part are placements of the displayed assembly") {
  Nested n;
  // At (190, 150, 77) with the axes of the top: (50, 10, 27) turned a quarter back in the subassembly, brought down onto the plate.
  const Json set = call(n.session, "component.setTransform", {{"doc", n.top}, {"component", n.brick}, {"transform", at(190.0, 150.0, 77.0)}});
  INFO(set.dump());
  REQUIRE(set.contains("components"));
  checkVector(Json(originOf(placedOf(set, n.brick)["matrix"])), {190.0, 150.0, 60.0}, 1e-6);
  checkVector(Json(xAxisOf(placedOf(set, n.brick)["matrix"])), {1.0, 0.0, 0.0}, 1e-9);
  const Json inSub = componentOf(stateOf(n.session, n.sub), n.brick)["matrix"];
  checkVector(Json(originOf(inSub)), {50.0, 10.0, 10.0}, 1e-6);
  checkVector(Json(xAxisOf(inSub)), {0.0, -1.0, 0.0}, 1e-9);

  // A drag answers where every component of the work part would be, changing nothing; the fixed plate stays.
  const Json dragged = call(n.session, "assembly.drag", {{"doc", n.top}, {"component", n.brick}, {"transform", at(210.0, 120.0, 90.0)}});
  INFO(dragged.dump());
  REQUIRE(dragged.contains("components"));
  CHECK(dragged["solved"] == true);
  checkVector(Json(originOf(placedOf(dragged, n.brick)["matrix"])), {210.0, 120.0, 60.0}, 1e-6);
  checkVector(Json(originOf(placedOf(dragged, n.base)["matrix"])), {200.0, 100.0, 50.0}, 1e-9);
  checkVector(Json(n.inSub()), {50.0, 10.0, 10.0}, 1e-6);
  // The next step of the drag starts from the last answer, given back as it came.
  const Json again = call(n.session, "assembly.drag", {{"doc", n.top}, {"component", n.brick}, {"transform", at(215.0, 120.0, 60.0)}, {"from", dragged["components"]}});
  INFO(again.dump());
  checkVector(Json(originOf(placedOf(again, n.brick)["matrix"])), {215.0, 120.0, 60.0}, 1e-6);
  // The drag ends with a transform set where it was left: in the subassembly, (20, -15, 10).
  REQUIRE(call(n.session, "component.setTransform", {{"doc", n.top}, {"component", n.brick}, {"transform", placedOf(again, n.brick)["transform"]}}).contains("components"));
  checkVector(Json(n.inSub()), {20.0, -15.0, 10.0}, 1e-6);
}

TEST_CASE("the components of a subassembly work part carry their freedoms in the displayed assembly") {
  Nested n;
  const Json state = stateOf(n.session, n.top);
  const Json work = componentOf(state, n.held);
  Json base;
  Json brick;
  for (const Json& child : work["children"]) {
    (child["id"] == n.base ? base : brick) = child;
  }
  CHECK(base["position"] == "fixed");
  REQUIRE(brick["position"] == "partiallyConstrained");
  // On the plate: two slides square to its normal and the turn about it, which is Z of the top too.
  const Json& dof = brick["dof"];
  CHECK(dof["translations"].size() == 2);
  for (const Json& along : dof["translations"]) {
    CHECK_THAT(along[2].get<double>(), WithinAbs(0.0, 1e-9));
  }
  REQUIRE(dof["rotations"].size() == 1);
  CHECK_THAT(std::abs(dof["rotations"][0]["axis"][2].get<double>()), WithinAbs(1.0, 1e-9));
  // The twin, not the work part, is left as it was: what lies under it is not moved from here.
  const Json twin = componentOf(state, n.twin);
  for (const Json& child : twin["children"]) {
    CHECK_FALSE(child.contains("position"));
  }
}
