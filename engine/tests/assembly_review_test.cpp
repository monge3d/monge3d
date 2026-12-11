// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <algorithm>
#include <chrono>

#include "assembly_support.hpp"

// The findings of the counter-review of 2026-10-14 on assemblies, each as the
// reviewer reproduced it, and what was added to constraints since.

using namespace assembled;

namespace {

Json edge(const std::string& name) { return {{"type", "edge"}, {"name", name}}; }

struct Table {
  Session session{"test"};
  std::uint32_t platePart = 0;
  std::uint32_t brickPart = 0;
  std::uint32_t doc = 0;
  std::uint32_t plate = 0;

  explicit Table(double dx = 100.0, double dy = 100.0, double dz = 10.0) {
    platePart = blockPart(session, "plate", dx, dy, dz);
    brickPart = blockPart(session, "brick", 10.0, 20.0, 30.0);
    doc = newPart(session, "table");
    plate = addComponent(session, doc, platePart);
    REQUIRE(call(session, "constraint.add", {{"doc", doc}, {"type", "fix"}, {"a", whole(plate)}})["status"] == "solved");
  }

  Json add(Json constraint) {
    constraint["doc"] = doc;
    const Json added = call(session, "constraint.add", constraint);
    INFO(added.dump());
    REQUIRE(added.contains("id"));
    return added;
  }
  Json touch(const char* orientation, Json a, Json b) {
    return add({{"type", "touchAlign"}, {"orientation", orientation}, {"a", std::move(a)}, {"b", std::move(b)}});
  }
  Json state() { return stateOf(session, doc); }
  Json placed(std::uint32_t component) { return componentOf(state(), component)["transform"]; }
  std::string statusOf(const Json& added) { return constraintOf(state(), added["id"].get<std::uint32_t>())["status"].get<std::string>(); }
  double distance(const Json& a, const Json& b) {
    const Json measured = call(session, "measure.distance", {{"doc", doc}, {"a", a}, {"b", b}});
    INFO(measured.dump());
    REQUIRE(measured.contains("distance"));
    return measured["distance"].get<double>();
  }
  double angle(const Json& a, const Json& b) {
    return call(session, "measure.angle", {{"doc", doc}, {"a", a}, {"b", b}})["angle"].get<double>();
  }
  std::string interference(std::uint32_t a, std::uint32_t b) {
    const Json found = call(session, "assembly.interference", {{"doc", doc}, {"a", ids({a})}, {"b", ids({b})}});
    INFO(found.dump());
    REQUIRE(found.contains("type"));
    return found["type"].get<std::string>();
  }
};

double secondsOf(const std::chrono::steady_clock::time_point& since) {
  return std::chrono::duration<double>(std::chrono::steady_clock::now() - since).count();
}

// A row of bricks standing on a long plate, each 5 from the one before.
struct Row {
  Table t{1000.0, 100.0, 10.0};
  std::vector<std::uint32_t> bricks;
  std::vector<Json> gaps;

  explicit Row(int count) {
    for (int k = 0; k < count; ++k) {
      const auto brick = addComponent(t.session, t.doc, t.brickPart, at(3.0 + 16.0 * k, 4.0, 59.0));
      t.touch("touch", on(brick, face("box:1:zmin")), on(t.plate, face("box:1:zmax")));
      t.touch("align", on(brick, face("box:1:ymin")), on(t.plate, face("box:1:ymin")));
      // What is picked first comes to what is picked second: the new brick is the first object.
      gaps.push_back(t.add({{"type", "distance"},
                            {"a", on(brick, face("box:1:xmin"))},
                            {"b", k == 0 ? on(t.plate, face("box:1:xmin")) : on(bricks.back(), face("box:1:xmax"))},
                            {"value", 5.0}}));
      bricks.push_back(brick);
    }
  }
  double xOf(std::size_t k) { return t.placed(bricks[k])["origin"][0].get<double>(); }
};

}  // namespace

TEST_CASE("M1: a four-bar linkage whose bars were added in line closes, and is driven through its angles") {
  Session session{"test"};
  const auto platePart = blockPart(session, "plate", 100.0, 40.0, 10.0);
  const auto crankPart = blockPart(session, "crank", 30.0, 5.0, 5.0);
  const auto couplerPart = blockPart(session, "coupler", 90.0, 5.0, 5.0);
  const auto rockerPart = blockPart(session, "rocker", 60.0, 5.0, 5.0);
  const auto doc = newPart(session, "linkage");
  const auto plate = addComponent(session, doc, platePart);
  REQUIRE(call(session, "constraint.add", {{"doc", doc}, {"type", "fix"}, {"a", whole(plate)}})["status"] == "solved");
  const auto crank = addComponent(session, doc, crankPart, at(0.0, -20.0, 30.0));
  const auto coupler = addComponent(session, doc, couplerPart, at(10.0, 40.0, 30.0));
  const auto rocker = addComponent(session, doc, rockerPart, at(90.0, 30.0, 30.0));
  const auto add = [&](Json constraint) {
    constraint["doc"] = doc;
    const Json added = call(session, "constraint.add", constraint);
    INFO(added.dump());
    REQUIRE(added.contains("id"));
    return added;
  };
  for (const std::uint32_t bar : {crank, coupler, rocker}) {
    CHECK(add({{"type", "touchAlign"}, {"orientation", "touch"}, {"a", on(bar, face("box:1:zmin"))}, {"b", on(plate, face("box:1:zmax"))}})["status"] == "solved");
  }
  const auto first = [&](std::uint32_t part) { return edge(edgeBetween(session, part, "box:1:xmin", "box:1:ymin")); };
  const auto second = [&](std::uint32_t part) { return edge(edgeBetween(session, part, "box:1:xmax", "box:1:ymin")); };
  const auto hinge = [&](Json a, Json b) { return add({{"type", "touchAlign"}, {"orientation", "align"}, {"a", std::move(a)}, {"b", std::move(b)}}); };
  CHECK(hinge(on(crank, first(crankPart)), on(plate, first(platePart)))["status"] == "solved");
  CHECK(hinge(on(rocker, first(rockerPart)), on(plate, second(platePart)))["status"] == "solved");
  CHECK(hinge(on(coupler, first(couplerPart)), on(crank, second(crankPart)))["status"] == "solved");
  // The three bars now lie on one line, 40 short of closing: a dead centre.
  const Json closing = hinge(on(coupler, second(couplerPart)), on(rocker, second(rockerPart)));
  CHECK(closing["status"] == "solved");
  Json state = stateOf(session, doc);
  CHECK(state["solved"] == true);
  CHECK(state["outcome"] == "solved");
  CHECK(state["dof"] == 1);
  const auto gap = [&] {
    return call(session, "measure.distance", {{"doc", doc}, {"a", on(coupler, second(couplerPart))}, {"b", on(rocker, second(rockerPart))}})["distance"].get<double>();
  };
  CHECK_THAT(gap(), WithinAbs(0.0, 1e-7));
  for (const Json& constraint : state["constraints"]) {
    CHECK(constraint["status"] == "solved");
  }

  // Driven by the angle of the crank to the plate, through small and wide angles.
  const Json drive = add({{"type", "angle"}, {"a", on(crank, face("box:1:ymin"))}, {"b", on(plate, face("box:1:ymin"))}, {"value", 30.0}, {"aligned", true}});
  CHECK(drive["status"] == "solved");
  for (const double angle : {1.0, 60.0, 120.0, 179.0, 90.0}) {
    INFO("crank at " << angle);
    const Json driven = call(session, "constraint.update", {{"doc", doc}, {"id", drive["id"]}, {"value", angle}});
    CHECK(driven["status"] == "solved");
    CHECK_THAT(gap(), WithinAbs(0.0, 1e-7));
    CHECK_THAT(call(session, "measure.angle", {{"doc", doc}, {"a", on(crank, face("box:1:ymin"))}, {"b", on(plate, face("box:1:ymin"))}})["angle"].get<double>(),
               WithinAbs(angle, 1e-6));
    CHECK(stateOf(session, doc)["dof"] == 0);
  }
}

TEST_CASE("M1: an angle is reached from two faces that start parallel, however small or wide it is") {
  for (const double value : {2.0, 0.5, 178.0, 30.0, 90.0}) {
    INFO("angle " << value);
    Table t;
    const auto brick = addComponent(t.session, t.doc, t.brickPart, at(37.0, 41.0, 55.0));
    // The sense is given: read from faces that start parallel, 178 degrees would be taken for its supplement.
    const Json added = t.add({{"type", "angle"}, {"a", on(brick, face("box:1:xmin"))}, {"b", on(t.plate, face("box:1:xmin"))}, {"value", value}, {"aligned", true}});
    CHECK(added["status"] == "solved");
    CHECK_THAT(t.angle(on(brick, face("box:1:xmin")), on(t.plate, face("box:1:xmin"))), WithinAbs(value, 1e-6));
  }
  // A perpendicular from parallel faces, the brick standing on the plate: it turns in the plane of the plate.
  Table t;
  const auto brick = addComponent(t.session, t.doc, t.brickPart, at(37.0, 41.0, 55.0));
  t.touch("touch", on(brick, face("box:1:zmin")), on(t.plate, face("box:1:zmax")));
  CHECK(t.add({{"type", "perpendicular"}, {"a", on(brick, face("box:1:xmin"))}, {"b", on(t.plate, face("box:1:xmin"))}})["status"] == "solved");
  checkVector(t.placed(brick)["z"], {0.0, 0.0, 1.0}, 1e-9);
  CHECK_THAT(t.angle(on(brick, face("box:1:xmin")), on(t.plate, face("box:1:xmin"))), WithinAbs(90.0, 1e-6));
}

TEST_CASE("M1: a constraint that was only not reached is not called a conflict, and one that is shut out is") {
  // Bars too short to close: 30 + 20 against a gap of 100. Nothing says so but the search, which ends locked every time.
  Session session{"test"};
  const auto platePart = blockPart(session, "plate", 100.0, 40.0, 10.0);
  const auto shortPart = blockPart(session, "short", 30.0, 5.0, 5.0);
  const auto shorterPart = blockPart(session, "shorter", 20.0, 5.0, 5.0);
  const auto doc = newPart(session, "open");
  const auto plate = addComponent(session, doc, platePart);
  call(session, "constraint.add", {{"doc", doc}, {"type", "fix"}, {"a", whole(plate)}});
  const auto one = addComponent(session, doc, shortPart, at(0.0, -20.0, 30.0));
  const auto other = addComponent(session, doc, shorterPart, at(70.0, 30.0, 30.0));
  const auto add = [&](Json constraint) {
    constraint["doc"] = doc;
    return call(session, "constraint.add", constraint);
  };
  const auto first = [&](std::uint32_t part) { return edge(edgeBetween(session, part, "box:1:xmin", "box:1:ymin")); };
  const auto second = [&](std::uint32_t part) { return edge(edgeBetween(session, part, "box:1:xmax", "box:1:ymin")); };
  for (const std::uint32_t bar : {one, other}) {
    add({{"type", "touchAlign"}, {"orientation", "touch"}, {"a", on(bar, face("box:1:zmin"))}, {"b", on(plate, face("box:1:zmax"))}});
  }
  CHECK(add({{"type", "touchAlign"}, {"orientation", "align"}, {"a", on(one, first(shortPart))}, {"b", on(plate, first(platePart))}})["status"] == "solved");
  CHECK(add({{"type", "touchAlign"}, {"orientation", "align"}, {"a", on(other, second(shorterPart))}, {"b", on(plate, second(platePart))}})["status"] == "solved");
  const Json closing = add({{"type", "touchAlign"}, {"orientation", "align"}, {"a", on(one, second(shortPart))}, {"b", on(other, first(shorterPart))}});
  CHECK(closing["status"] == "conflicting");
  const Json state = stateOf(session, doc);
  CHECK(state["solved"] == false);
  CHECK(state["outcome"] == "conflicting");
  CHECK(state["timedOut"] == false);
  // The two hinges on the plate hold: the bars are where they were.
  checkVector(componentOf(state, one)["transform"]["origin"], {0.0, 0.0, 10.0}, 1e-6);
}

TEST_CASE("M2: one distance at odds in a row of bricks is found without solving the row again for each constraint") {
  Row row(12);
  REQUIRE(row.t.state()["solved"] == true);
  CHECK_THAT(row.xOf(11), WithinAbs(5.0 + 15.0 * 11, 1e-7));
  const auto since = std::chrono::steady_clock::now();
  const Json extra = row.t.add({{"type", "distance"}, {"a", on(row.bricks.back(), face("box:1:xmax"))}, {"b", on(row.t.plate, face("box:1:xmax"))}, {"value", 3.0}});
  const double taken = secondsOf(since);
  INFO("the conflicting distance took " << taken << " s");
  CHECK(extra["status"] == "conflicting");
  const Json state = row.t.state();
  CHECK(state["timedOut"] == false);
  CHECK(state["outcome"] == "conflicting");
  CHECK(taken < 2.5);
  // The distances of the chain share the disagreement; no touch and no align is blamed, and no brick moved.
  int conflicting = 0;
  for (const Json& constraint : state["constraints"]) {
    if (constraint["type"] == "distance") {
      conflicting += constraint["status"] == "conflicting" ? 1 : 0;
    } else {
      CHECK(constraint["status"] == "solved");
    }
  }
  CHECK(conflicting == 13);
  for (std::size_t k = 0; k < row.bricks.size(); ++k) {
    CHECK_THAT(row.xOf(k), WithinAbs(5.0 + 15.0 * static_cast<double>(k), 1e-7));
  }
  // Opened from its file, where nothing is solved yet, the same verdict comes back.
  const std::string content = call(row.t.session, "doc.save", {{"doc", row.t.doc}})["content"].get<std::string>();
  Session other{"test"};
  const Json loaded = call(other, "doc.load", {{"content", content}});
  REQUIRE(loaded.contains("doc"));
  const Json again = stateOf(other, loaded["doc"].get<std::uint32_t>());
  CHECK(again["timedOut"] == false);
  CHECK(constraintOf(again, extra["id"].get<std::uint32_t>())["status"] == "conflicting");
}

TEST_CASE("M3 and m5: the analysis of an assembly keeps to the time it is given and says when it was cut short") {
  Row row(14);
  const auto since = std::chrono::steady_clock::now();
  Json state = call(row.t.session, "assembly.solve", {{"doc", row.t.doc}});
  const double whole = secondsOf(since);
  INFO("14 bricks, 42 constraints: solved and analysed in " << whole << " s with sanitizers");
  CHECK(state["solved"] == true);
  CHECK(state["timedOut"] == false);
  CHECK(state["analysed"] == true);
  CHECK(state["dof"] == 0);
  CHECK(whole < 2.5);
  for (const std::uint32_t brick : row.bricks) {
    CHECK(componentOf(state, brick)["position"] == "fullyConstrained");
  }

  // With no time at all, nothing is claimed: no freedom count, no position said to be partly constrained.
  const auto short_ = std::chrono::steady_clock::now();
  state = call(row.t.session, "assembly.solve", {{"doc", row.t.doc}, {"timeLimit", 0.0}});
  CHECK(secondsOf(short_) < 0.5);
  CHECK(state["timedOut"] == true);
  CHECK(state["analysed"] == false);
  CHECK(state["notAnalysed"] == "time");
  CHECK(state["dof"].is_null());
  for (const std::uint32_t brick : row.bricks) {
    CHECK(componentOf(state, brick)["position"] == "notAnalysed");
    CHECK(!componentOf(state, brick).contains("dof"));
  }
  CHECK(componentOf(state, row.t.plate)["position"] == "fixed");
  // The bricks have not moved for it.
  CHECK_THAT(row.xOf(13), WithinAbs(5.0 + 15.0 * 13, 1e-7));
  state = call(row.t.session, "assembly.solve", {{"doc", row.t.doc}});
  CHECK(state["analysed"] == true);
  CHECK(state["dof"] == 0);
}

TEST_CASE("M4: opening an assembly file solves the assembly once") {
  Session session{"test"};
  const auto doc = newPart(session, "shelf");
  const auto platePart = blockPart(session, "plate", 200.0, 100.0, 10.0);
  const auto plate = addComponent(session, doc, platePart);
  call(session, "constraint.add", {{"doc", doc}, {"type", "fix"}, {"a", whole(plate)}});
  // Six distinct parts, so that the file holds eight documents.
  for (int k = 0; k < 6; ++k) {
    const auto part = blockPart(session, "brick " + std::to_string(k), 10.0 + k, 20.0, 30.0);
    const auto brick = addComponent(session, doc, part, at(20.0 * k, 5.0, 40.0));
    call(session, "constraint.add",
         {{"doc", doc}, {"type", "touchAlign"}, {"orientation", "touch"}, {"a", on(brick, face("box:1:zmin"))}, {"b", on(plate, face("box:1:zmax"))}});
  }
  const std::string content = call(session, "doc.save", {{"doc", doc}})["content"].get<std::string>();
  Session other{"test"};
  const Json loaded = call(other, "doc.load", {{"content", content}});
  REQUIRE(loaded["documents"].size() == 8);
  CHECK(loaded["problems"].empty());
  const Json state = stateOf(other, loaded["doc"].get<std::uint32_t>());
  CHECK(state["solves"] == 1);
  CHECK(state["solved"] == true);
  CHECK(state["dof"] == 18);
}

TEST_CASE("M5: a mate on a planar face holds when the face is cut in two") {
  Table t;
  const auto brick = addComponent(t.session, t.doc, t.brickPart, at(10.0, 10.0, 50.0));
  const Json mate = t.touch("touch", on(brick, face("box:1:zmin")), on(t.plate, face("box:1:zmax")));
  REQUIRE(mate["status"] == "solved");
  // A slot across the top of the plate: its top face is now two faces in one plane.
  const Json slot = call(t.session, "feature.add",
                         {{"doc", t.platePart},
                          {"type", "block"},
                          {"params", {{"origin", {40.0, -1.0, 5.0}}, {"dx", 20.0}, {"dy", 102.0}, {"dz", 10.0}, {"boolean", "subtract"}}}});
  INFO(slot.dump());
  REQUIRE(slot.contains("id"));
  Json state = t.state();
  CHECK(constraintOf(state, mate["id"].get<std::uint32_t>())["status"] == "solved");
  CHECK(componentOf(state, brick)["position"] == "partiallyConstrained");
  CHECK(componentOf(state, brick)["dof"]["count"] == 3);
  // The plate is made thicker: the brick still rises with it.
  REQUIRE(!call(t.session, "feature.update", {{"doc", t.platePart}, {"id", 1}, {"params", {{"dx", 100.0}, {"dy", 100.0}, {"dz", 13.0}}}}).contains("error"));
  state = t.state();
  CHECK(constraintOf(state, mate["id"].get<std::uint32_t>())["status"] == "solved");
  checkVector(t.placed(brick)["origin"], {10.0, 10.0, 13.0}, 1e-7);
  // A constraint can be made on the face in pieces, too.
  const auto second = addComponent(t.session, t.doc, t.brickPart, at(70.0, 10.0, 50.0));
  CHECK(t.touch("touch", on(second, face("box:1:zmin")), on(t.plate, face("box:1:zmax")))["status"] == "solved");
  CHECK_THAT(t.placed(second)["origin"][2].get<double>(), WithinAbs(13.0, 1e-7));
}

TEST_CASE("M6: a pin touches the wall of a larger hole from inside, and never ends in the material") {
  Table t;
  const Json hole = call(t.session, "feature.add",
                         {{"doc", t.platePart},
                          {"type", "hole"},
                          {"params", {{"points", {{{"type", "point"}, {"at", {50.0, 50.0, 10.0}}}}}, {"diameter", 10.0}, {"depthLimit", "throughBody"}, {"direction", "normalToFace"}}}});
  INFO(hole.dump());
  REQUIRE(hole.contains("id"));
  const Json wall = face("hole:2:p1:wall");
  const auto pinPart = cylinderPart(t.session, "pin", 8.0, 30.0);
  // Whether the pin starts in the hole or far outside it, turned or not.
  for (const Json& from : {at(51.0, 50.0, -5.0), at(160.0, 20.0, -5.0)}) {
    const auto pin = addComponent(t.session, t.doc, pinPart, from);
    const Json touching = t.touch("touch", on(pin, face("cylinder:1:wall")), on(t.plate, wall));
    CHECK(touching["status"] == "solved");
    const Json placed = t.placed(pin);
    const double dx = placed["origin"][0].get<double>() - 50.0;
    const double dy = placed["origin"][1].get<double>() - 50.0;
    CHECK_THAT(std::hypot(dx, dy), WithinAbs(1.0, 1e-7));
    CHECK_THAT(std::abs(placed["z"][2].get<double>()), WithinAbs(1.0, 1e-9));
    CHECK(t.interference(pin, t.plate) == "touching");
    call(t.session, "component.remove", {{"doc", t.doc}, {"component", pin}});
  }
  // A pin of the radius of the hole fits it; a wider one is refused in plain words.
  const auto snugPart = cylinderPart(t.session, "snug", 10.0, 30.0);
  const auto snug = addComponent(t.session, t.doc, snugPart, at(80.0, 20.0, 40.0));
  CHECK(t.touch("touch", on(snug, face("cylinder:1:wall")), on(t.plate, wall))["status"] == "solved");
  checkVector(t.placed(snug)["origin"], {50.0, 50.0, 40.0}, 1e-7);
  const auto widePart = cylinderPart(t.session, "wide", 12.0, 30.0);
  const auto wide = addComponent(t.session, t.doc, widePart, at(80.0, 80.0, 40.0));
  const Json refused = call(t.session, "constraint.add",
                            {{"doc", t.doc}, {"type", "touchAlign"}, {"orientation", "touch"}, {"a", on(wide, face("cylinder:1:wall"))}, {"b", on(t.plate, wall)}});
  CHECK(errorOf(refused).find("cannot touch the inside of a hole of radius 5") != std::string::npos);
  // The hole made narrower than its pin afterwards: the constraint says so, and is not solved into the material.
  const Json narrow = call(t.session, "feature.update",
                           {{"doc", t.platePart},
                            {"id", 2},
                            {"params", {{"points", {{{"type", "point"}, {"at", {50.0, 50.0, 10.0}}}}}, {"diameter", 6.0}, {"depthLimit", "throughBody"}, {"direction", "normalToFace"}}}});
  REQUIRE(!narrow.contains("error"));
  const Json state = t.state();
  CHECK(state["solved"] == false);
  bool said = false;
  for (const Json& constraint : state["constraints"]) {
    said = said || (constraint["status"] == "conflicting" && constraint["message"].get<std::string>().find("cannot touch the inside of a hole") != std::string::npos);
  }
  CHECK(said);
}

TEST_CASE("M7: a distance to a cylindrical face is measured to the face") {
  Table t;
  const auto shaftPart = cylinderPart(t.session, "shaft", 20.0, 60.0);
  // Lying along X above the plate.
  const Json lying = {{"origin", {10.0, 50.0, 40.0}}, {"x", {0.0, 1.0, 0.0}}, {"y", {0.0, 0.0, 1.0}}, {"z", {1.0, 0.0, 0.0}}};
  const auto shaft = addComponent(t.session, t.doc, shaftPart, lying);
  const Json top = on(t.plate, face("box:1:zmax"));
  const Json wall = on(shaft, face("cylinder:1:wall"));
  // Plane and cylinder.
  const Json above = t.add({{"type", "distance"}, {"a", top}, {"b", wall}, {"value", 5.0}});
  CHECK(above["status"] == "solved");
  CHECK_THAT(t.placed(shaft)["origin"][2].get<double>(), WithinAbs(25.0, 1e-7));
  CHECK_THAT(t.distance(top, wall), WithinAbs(5.0, 1e-6));
  CHECK(t.interference(shaft, t.plate) == "clear");
  // At no distance the shaft lies on the plate; flipped, it hangs under the plane of its top.
  CHECK(call(t.session, "constraint.update", {{"doc", t.doc}, {"id", above["id"]}, {"value", 0.0}})["status"] == "solved");
  CHECK_THAT(t.placed(shaft)["origin"][2].get<double>(), WithinAbs(20.0, 1e-7));
  CHECK(call(t.session, "constraint.update", {{"doc", t.doc}, {"id", above["id"]}, {"value", 5.0}})["status"] == "solved");

  // Cylinder and cylinder: a second shaft beside the first, 3 between their faces.
  const auto second = addComponent(t.session, t.doc, shaftPart, {{"origin", {10.0, 90.0, 60.0}}, {"x", {0.0, 1.0, 0.0}}, {"y", {0.0, 0.0, 1.0}}, {"z", {1.0, 0.0, 0.0}}});
  const Json otherWall = on(second, face("cylinder:1:wall"));
  CHECK(t.add({{"type", "distance"}, {"a", otherWall}, {"b", wall}, {"value", 3.0}})["status"] == "solved");
  CHECK_THAT(t.distance(otherWall, wall), WithinAbs(3.0, 1e-6));
  CHECK(t.interference(shaft, second) == "clear");

  // Point and cylinder: a corner of a brick 4 from the face of the shaft.
  const auto brick = addComponent(t.session, t.doc, t.brickPart, at(30.0, 20.0, 70.0));
  const Json corner = call(t.session, "assembly.reference", {{"doc", t.doc}, {"reference", on(brick, {{"type", "vertex"}, {"id", 1}})}})["reference"];
  REQUIRE(corner.contains("ref"));
  CHECK(t.add({{"type", "distance"}, {"a", corner}, {"b", wall}, {"value", 4.0}})["status"] == "solved");
  CHECK_THAT(t.distance(corner, wall), WithinAbs(4.0, 1e-6));

  // A pin in a hole: the distance is the play left between them, and one too great for the hole is said.
  const Json hole = call(t.session, "feature.add",
                         {{"doc", t.platePart},
                          {"type", "hole"},
                          {"params", {{"points", {{{"type", "point"}, {"at", {80.0, 20.0, 10.0}}}}}, {"diameter", 10.0}, {"depthLimit", "throughBody"}, {"direction", "normalToFace"}}}});
  REQUIRE(hole.contains("id"));
  const auto pinPart = cylinderPart(t.session, "pin", 6.0, 30.0);
  const auto pin = addComponent(t.session, t.doc, pinPart, at(80.5, 20.0, -5.0));
  const Json bore = on(t.plate, face("hole:2:p1:wall"));
  const Json play = t.add({{"type", "distance"}, {"a", on(pin, face("cylinder:1:wall"))}, {"b", bore}, {"value", 0.5}});
  CHECK(play["status"] == "solved");
  CHECK(constraintOf(t.state(), play["id"].get<std::uint32_t>())["inside"] == true);
  const Json placed = t.placed(pin);
  CHECK_THAT(std::hypot(placed["origin"][0].get<double>() - 80.0, placed["origin"][1].get<double>() - 20.0), WithinAbs(1.5, 1e-7));
  CHECK(t.interference(pin, t.plate) == "clear");
  const Json tooFar = call(t.session, "constraint.update", {{"doc", t.doc}, {"id", play["id"]}, {"value", 9.0}});
  CHECK(errorOf(tooFar).find("more than the play") != std::string::npos);
}

TEST_CASE("m1 and m2: a solve moves a component along nothing its constraints leave free") {
  Table t;
  const auto brick = addComponent(t.session, t.doc, t.brickPart, at(10.0, 10.0, 50.0));
  t.touch("touch", on(brick, face("box:1:zmin")), on(t.plate, face("box:1:zmax")));
  checkVector(t.placed(brick)["origin"], {10.0, 10.0, 10.0}, 1e-10);
  checkVector(t.placed(brick)["x"], {1.0, 0.0, 0.0}, 1e-12);

  // Turned 0.7 rad about Z and lifted, it comes straight down and keeps its turn.
  const auto turned = addComponent(t.session, t.doc, t.brickPart,
                                   {{"origin", {60.0, 60.0, 47.0}}, {"x", {std::cos(0.7), std::sin(0.7), 0.0}}, {"y", {-std::sin(0.7), std::cos(0.7), 0.0}}});
  t.touch("touch", on(turned, face("box:1:zmin")), on(t.plate, face("box:1:zmax")));
  checkVector(t.placed(turned)["origin"], {60.0, 60.0, 10.0}, 1e-10);
  checkVector(t.placed(turned)["x"], {std::cos(0.7), std::sin(0.7), 0.0}, 1e-12);
  checkVector(t.placed(turned)["z"], {0.0, 0.0, 1.0}, 1e-12);

  // An angle changed from 1 to 5 degrees turns the brick in the plane of the plate and nowhere else.
  const Json angle = t.add({{"type", "angle"}, {"a", on(brick, face("box:1:xmin"))}, {"b", on(t.plate, face("box:1:xmin"))}, {"value", 1.0}});
  REQUIRE(angle["status"] == "solved");
  checkVector(t.placed(brick)["z"], {0.0, 0.0, 1.0}, 1e-12);
  CHECK(call(t.session, "constraint.update", {{"doc", t.doc}, {"id", angle["id"]}, {"value", 5.0}})["status"] == "solved");
  checkVector(t.placed(brick)["z"], {0.0, 0.0, 1.0}, 1e-12);
  CHECK_THAT(std::abs(t.placed(brick)["x"][0].get<double>()), WithinAbs(std::cos(5.0 * std::acos(-1.0) / 180.0), 1e-9));
}

TEST_CASE("m3: what holds is said in millimetres, whatever the size of the assembly") {
  Table t;
  // A second plate 20 m away makes the assembly very large.
  const auto far = addComponent(t.session, t.doc, t.platePart, at(20000.0, 0.0, 0.0));
  call(t.session, "constraint.add", {{"doc", t.doc}, {"type", "fix"}, {"a", whole(far)}});
  const auto brick = addComponent(t.session, t.doc, t.brickPart, at(10.0, 10.0, 40.0));
  const Json top = on(t.plate, face("box:1:zmax"));
  const Json under = on(brick, face("box:1:zmin"));
  // Tied to the far plate too, so that the two ends of the assembly are in one solve.
  t.add({{"type", "distance"}, {"a", on(far, face("box:1:xmin"))}, {"b", on(brick, face("box:1:xmin"))}, {"value", 19990.0}});
  const Json first = t.add({{"type", "distance"}, {"a", top}, {"b", under}, {"value", 5.0}});
  CHECK(first["status"] == "solved");
  CHECK_THAT(t.placed(brick)["origin"][2].get<double>(), WithinAbs(15.0, 1e-9));
  CHECK_THAT(t.placed(brick)["origin"][0].get<double>(), WithinAbs(10.0, 1e-8));
  // The same distance again is redundant; a thousandth of a micrometre more is not the same distance.
  const Json same = t.add({{"type", "distance"}, {"a", top}, {"b", under}, {"value", 5.0}});
  CHECK(same["status"] == "redundant");
  const Json off = t.add({{"type", "distance"}, {"a", top}, {"b", under}, {"value", 5.000001}});
  CHECK(off["status"] == "conflicting");
  CHECK_THAT(t.placed(brick)["origin"][2].get<double>(), WithinAbs(15.0, 1e-9));
}

TEST_CASE("m6: a part of an assembly file that cannot be rebuilt is said when the file is opened") {
  Table t;
  const auto brick = addComponent(t.session, t.doc, t.brickPart, at(10.0, 10.0, 50.0));
  t.touch("touch", on(brick, face("box:1:zmin")), on(t.plate, face("box:1:zmax")));
  Json file = Json::parse(call(t.session, "doc.save", {{"doc", t.doc}})["content"].get<std::string>());
  for (Json& part : file["parts"]) {
    if (part["name"] == "brick") {
      part["content"]["features"][0]["type"] = "frobnicate";
    }
  }
  Session other{"test"};
  const Json loaded = call(other, "doc.load", {{"content", file.dump()}});
  INFO(loaded.dump());
  REQUIRE(loaded.contains("problems"));
  REQUIRE(loaded["problems"].size() == 1);
  CHECK(loaded["problems"][0]["part"] == "brick");
  CHECK(loaded["problems"][0]["type"] == "frobnicate");
  CHECK(!loaded["problems"][0]["message"].get<std::string>().empty());
}

TEST_CASE("m7: an assembly in which nothing is fixed says so") {
  Session session{"test"};
  const auto brickPart = blockPart(session, "brick", 10.0, 20.0, 30.0);
  const auto doc = newPart(session, "pair");
  const auto one = addComponent(session, doc, brickPart);
  const auto other = addComponent(session, doc, brickPart, at(40.0, 0.0, 0.0));
  REQUIRE(call(session, "constraint.add", {{"doc", doc}, {"type", "bond"}, {"a", whole(one)}, {"b", whole(other)}})["status"] == "solved");
  Json state = stateOf(session, doc);
  CHECK(state["grounded"] == false);
  REQUIRE(state["notices"].size() == 1);
  CHECK(state["notices"][0].get<std::string>().find("No component is fixed") != std::string::npos);
  CHECK(state["dof"] == 6);
  call(session, "constraint.add", {{"doc", doc}, {"type", "fix"}, {"a", whole(one)}});
  state = stateOf(session, doc);
  CHECK(state["grounded"] == true);
  CHECK(state["notices"].empty());
  CHECK(state["dof"] == 0);
}

TEST_CASE("a Center puts one object, or the middle of two, in the middle of two others") {
  Table t;
  const Json zmax = on(t.plate, face("box:1:zmax"));
  // 1 to 2: the axis of a pin between the two long sides of the plate.
  const auto pinPart = cylinderPart(t.session, "pin", 8.0, 30.0);
  const auto pin = addComponent(t.session, t.doc, pinPart, at(20.0, 31.0, 12.0));
  const Json centred = t.add({{"type", "center"},
                              {"subtype", "1to2"},
                              {"a", on(pin, face("cylinder:1:wall"))},
                              {"b", on(t.plate, face("box:1:ymin"))},
                              {"b2", on(t.plate, face("box:1:ymax"))}});
  CHECK(centred["status"] == "solved");
  CHECK_THAT(t.placed(pin)["origin"][1].get<double>(), WithinAbs(50.0, 1e-7));
  CHECK_THAT(t.placed(pin)["origin"][0].get<double>(), WithinAbs(20.0, 1e-7));
  // The axis lies in the middle plane: it may slide in it, along two directions, and turn about two axes.
  CHECK(componentOf(t.state(), pin)["dof"]["count"] == 4);

  // 2 to 2: a brick astride the middle of the plate, its own sides either side of it.
  const auto brick = addComponent(t.session, t.doc, t.brickPart, at(12.0, 7.0, 40.0));
  t.touch("touch", on(brick, face("box:1:zmin")), zmax);
  const Json astride = t.add({{"type", "center"},
                              {"subtype", "2to2"},
                              {"a", on(brick, face("box:1:xmin"))},
                              {"a2", on(brick, face("box:1:xmax"))},
                              {"b", on(t.plate, face("box:1:xmin"))},
                              {"b2", on(t.plate, face("box:1:xmax"))}});
  CHECK(astride["status"] == "solved");
  CHECK_THAT(t.placed(brick)["origin"][0].get<double>(), WithinAbs(45.0, 1e-7));
  checkVector(t.placed(brick)["x"], {1.0, 0.0, 0.0}, 1e-9);
  CHECK(componentOf(t.state(), brick)["dof"]["count"] == 1);
  // The plate made wider: the brick stays in its middle.
  REQUIRE(!call(t.session, "feature.update", {{"doc", t.platePart}, {"id", 1}, {"params", {{"dx", 140.0}, {"dy", 100.0}, {"dz", 10.0}}}}).contains("error"));
  CHECK_THAT(t.placed(brick)["origin"][0].get<double>(), WithinAbs(65.0, 1e-7));

  // 2 to 1 over three components: two bricks kept either side of a third, which no pair of bodies could say.
  const auto left = addComponent(t.session, t.doc, t.brickPart, at(10.0, 60.0, 10.0));
  const auto right = addComponent(t.session, t.doc, t.brickPart, at(90.0, 60.0, 10.0));
  const auto middle = addComponent(t.session, t.doc, t.brickPart, at(20.0, 60.0, 10.0));
  for (const std::uint32_t one : {left, right, middle}) {
    t.touch("touch", on(one, face("box:1:zmin")), zmax);
    t.touch("align", on(one, face("box:1:ymin")), on(t.plate, face("box:1:ymin")));
  }
  t.add({{"type", "distance"}, {"a", on(t.plate, face("box:1:xmin"))}, {"b", on(left, face("box:1:xmin"))}, {"value", -10.0}});
  t.add({{"type", "distance"}, {"a", on(t.plate, face("box:1:xmin"))}, {"b", on(right, face("box:1:xmin"))}, {"value", -90.0}});
  const Json proper = t.add({{"type", "center"},
                             {"subtype", "1to2"},
                             {"a", on(middle, face("box:1:xmin"))},
                             {"b", on(left, face("box:1:xmax"))},
                             {"b2", on(right, face("box:1:xmin"))}});
  CHECK(proper["status"] == "solved");
  // Left ends at 20, right starts at 90: the near side of the middle brick is at 55.
  CHECK_THAT(t.placed(middle)["origin"][0].get<double>(), WithinAbs(55.0, 1e-7));
  CHECK_THAT(t.placed(left)["origin"][0].get<double>(), WithinAbs(10.0, 1e-7));
  // The right brick is moved: the middle one follows by half as much.
  const Json moved = call(t.session, "constraint.update", {{"doc", t.doc}, {"id", proper["id"].get<std::uint32_t>() - 1}, {"value", -70.0}});
  CHECK(moved["status"] == "solved");
  CHECK_THAT(t.placed(middle)["origin"][0].get<double>(), WithinAbs(45.0, 1e-7));

  CHECK(errorOf(call(t.session, "constraint.add", {{"doc", t.doc}, {"type", "center"}, {"subtype", "1to2"}, {"a", on(pin, face("cylinder:1:wall"))}, {"b", zmax}}))
            .find("takes a, then b and b2") != std::string::npos);
}

TEST_CASE("an Orient Angle is signed, about its axis") {
  for (const double value : {30.0, -30.0, 135.0}) {
    INFO("orient angle " << value);
    Table t;
    const auto brick = addComponent(t.session, t.doc, t.brickPart, at(10.0, 10.0, 50.0));
    t.touch("touch", on(brick, face("box:1:zmin")), on(t.plate, face("box:1:zmax")));
    const Json upright = edge(edgeBetween(t.session, t.platePart, "box:1:xmin", "box:1:ymin"));
    const Json added = t.add({{"type", "angle"},
                              {"subtype", "orient"},
                              {"axis", on(t.plate, upright)},
                              {"a", on(t.plate, face("box:1:xmax"))},
                              {"b", on(brick, face("box:1:xmax"))},
                              {"value", value}});
    CHECK(added["status"] == "solved");
    // Seen against the axis, the first object turns counter-clockwise to come onto the second; the edge runs along +Z or -Z.
    const Json along = call(t.session, "evaluate.axis", {{"doc", t.platePart}, {"axis", upright}});
    REQUIRE(along.contains("direction"));
    const double sense = along["direction"][2].get<double>() > 0.0 ? 1.0 : -1.0;
    const Json placed = t.placed(brick);
    const double turned = std::atan2(placed["x"][1].get<double>(), placed["x"][0].get<double>()) * 180.0 / std::acos(-1.0);
    CHECK_THAT(turned, WithinAbs(sense * value, 1e-6));
    checkVector(placed["z"], {0.0, 0.0, 1.0}, 1e-9);
    CHECK(componentOf(t.state(), brick)["dof"]["count"] == 2);
  }
  Table t;
  const auto brick = addComponent(t.session, t.doc, t.brickPart, at(10.0, 10.0, 50.0));
  const Json upright = edge(edgeBetween(t.session, t.platePart, "box:1:xmin", "box:1:ymin"));
  const Json along = call(t.session, "constraint.add",
                          {{"doc", t.doc}, {"type", "angle"}, {"subtype", "orient"}, {"axis", on(t.plate, upright)},
                           {"a", on(t.plate, face("box:1:zmax"))}, {"b", on(brick, face("box:1:xmax"))}, {"value", 10.0}});
  CHECK(errorOf(along).find("must not lie along its axis") != std::string::npos);
}

TEST_CASE("an assembly file opened again can take the place of the documents that are open") {
  Table t;
  const auto brick = addComponent(t.session, t.doc, t.brickPart, at(10.0, 10.0, 50.0));
  const Json mate = t.touch("touch", on(brick, face("box:1:zmin")), on(t.plate, face("box:1:zmax")));
  const std::string content = call(t.session, "doc.save", {{"doc", t.doc}})["content"].get<std::string>();
  const std::size_t open = call(t.session, "session.save")["documents"].size();
  // Changed since it was saved.
  REQUIRE(!call(t.session, "feature.update", {{"doc", t.brickPart}, {"id", 1}, {"params", {{"dx", 10.0}, {"dy", 20.0}, {"dz", 99.0}}}}).contains("error"));
  call(t.session, "component.setTransform", {{"doc", t.doc}, {"component", brick}, {"transform", at(70.0, 70.0, 10.0)}});

  // By default the file is a copy: three more documents, under new identities.
  const Json copy = call(t.session, "doc.load", {{"content", content}});
  REQUIRE(copy["documents"].size() == 3);
  CHECK(copy["replaced"].empty());
  CHECK(copy["doc"] != t.doc);
  CHECK(call(t.session, "session.save")["documents"].size() == open + 3);
  CHECK(call(t.session, "measure.body", {{"doc", t.brickPart}})["volume"].get<double>() > 19000.0);

  // Asked to replace, the open documents become what the file holds and keep their ids.
  const Json replaced = call(t.session, "doc.load", {{"content", content}, {"replace", true}});
  INFO(replaced.dump());
  REQUIRE(replaced["documents"].size() == 3);
  CHECK(replaced["replaced"].size() == 3);
  CHECK(replaced["doc"] == t.doc);
  CHECK(call(t.session, "session.save")["documents"].size() == open + 3);
  CHECK_THAT(call(t.session, "measure.body", {{"doc", t.brickPart}})["volume"].get<double>(), WithinAbs(6000.0, 1e-6));
  checkVector(t.placed(brick)["origin"], {10.0, 10.0, 10.0}, 1e-7);
  CHECK(t.statusOf(mate) == "solved");
  CHECK(t.state()["counts"]["unloaded"] == 0);
}

TEST_CASE("a Center 2 to 2 leaves equal gaps, an Orient Angle sets the angle of two edges, a Bond of three moves as one") {
  Table t;
  const auto brick = addComponent(t.session, t.doc, t.brickPart, at(12.0, 7.0, 40.0));
  t.touch("touch", on(brick, face("box:1:zmin")), on(t.plate, face("box:1:zmax")));
  CHECK(t.add({{"type", "center"},
               {"subtype", "2to2"},
               {"a", on(brick, face("box:1:xmin"))},
               {"a2", on(brick, face("box:1:xmax"))},
               {"b", on(t.plate, face("box:1:xmin"))},
               {"b2", on(t.plate, face("box:1:xmax"))}})["status"] == "solved");
  const double left = t.distance(on(t.plate, face("box:1:xmin")), on(brick, face("box:1:xmin")));
  const double right = t.distance(on(brick, face("box:1:xmax")), on(t.plate, face("box:1:xmax")));
  CHECK_THAT(left, WithinAbs(45.0, 1e-7));
  CHECK_THAT(left - right, WithinAbs(0.0, 1e-9));

  // Orient Angle of 30 degrees about an upright edge of the plate, between an edge of the plate along X and one of the brick.
  Table hinge;
  const auto leaf = addComponent(hinge.session, hinge.doc, hinge.brickPart, at(10.0, 10.0, 50.0));
  hinge.touch("touch", on(leaf, face("box:1:zmin")), on(hinge.plate, face("box:1:zmax")));
  const Json plateEdge = on(hinge.plate, edge(edgeBetween(hinge.session, hinge.platePart, "box:1:ymin", "box:1:zmax")));
  const Json leafEdge = on(leaf, edge(edgeBetween(hinge.session, hinge.brickPart, "box:1:ymin", "box:1:zmin")));
  CHECK(hinge.add({{"type", "angle"},
                   {"subtype", "orient"},
                   {"axis", on(hinge.plate, edge(edgeBetween(hinge.session, hinge.platePart, "box:1:xmin", "box:1:ymin")))},
                   {"a", plateEdge},
                   {"b", leafEdge},
                   {"value", 30.0}})["status"] == "solved");
  // Lines have no sense to measure by: the angle between them reads 30 or its supplement.
  const double measured = hinge.angle(plateEdge, leafEdge);
  CHECK(std::min(std::abs(measured - 30.0), std::abs(measured - 150.0)) < 1e-6);

  // Bond of three, made as the dialog makes it: the first bonded to each of the others.
  Session session{"test"};
  const auto brickPart = blockPart(session, "brick", 10.0, 20.0, 30.0);
  const auto doc = newPart(session, "three");
  const auto one = addComponent(session, doc, brickPart);
  const auto two = addComponent(session, doc, brickPart, at(40.0, 0.0, 0.0));
  const auto three = addComponent(session, doc, brickPart, at(0.0, 60.0, 5.0));
  for (const auto other : {two, three}) {
    REQUIRE(call(session, "constraint.add", {{"doc", doc}, {"type", "bond"}, {"a", whole(one)}, {"b", whole(other)}})["status"] == "solved");
  }
  REQUIRE(call(session, "component.move", {{"doc", doc}, {"component", two}, {"motion", {{"type", "delta"}, {"delta", {1.0, 2.0, 3.0}}}}}).contains("components"));
  const Json state = stateOf(session, doc);
  checkVector(componentOf(state, two)["transform"]["origin"], {41.0, 2.0, 3.0}, 1e-7);
  checkVector(componentOf(state, one)["transform"]["origin"], {1.0, 2.0, 3.0}, 1e-7);
  checkVector(componentOf(state, three)["transform"]["origin"], {1.0, 62.0, 8.0}, 1e-7);
}
