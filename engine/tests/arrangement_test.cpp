// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <functional>

#include "assembly_support.hpp"

using namespace assembled;

namespace {

// A 100 x 100 x 10 plate held by a Fix, and a 10 x 20 x 30 brick on it, the
// distance between the top of the plate and the bottom of the brick being
// arrangement specific: 0 in "Arrangement 1", 15 in "raised".
struct Lift {
  Session session{"test"};
  std::uint32_t plateDoc = blockPart(session, "plate", 100.0, 100.0, 10.0);
  std::uint32_t brickDoc = blockPart(session, "brick", 10.0, 20.0, 30.0);
  std::uint32_t lift = newPart(session, "lift");
  std::uint32_t plate = addComponent(session, lift, plateDoc);
  std::uint32_t brick = addComponent(session, lift, brickDoc, at(30.0, 30.0, 50.0));
  std::uint32_t gap = 0;
  std::uint32_t raised = 0;

  Lift() {
    REQUIRE(errorOf(call(session, "constraint.add", {{"doc", lift}, {"type", "fix"}, {"a", whole(plate)}})).empty());
    const Json added = call(session, "constraint.add", {{"doc", lift}, {"type", "distance"}, {"a", on(plate, face("box:1:zmax"))},
                                                        {"b", on(brick, face("box:1:zmin"))}, {"value", 0.0}, {"arrangementSpecific", true}});
    INFO(added.dump());
    REQUIRE(added["status"] == "solved");
    gap = added["id"].get<std::uint32_t>();
    REQUIRE(errorOf(call(session, "component.update", {{"doc", lift}, {"component", brick}, {"individuallyPositioned", true}})).empty());
    const Json made = call(session, "arrangement.create", {{"doc", lift}, {"name", "raised"}});
    INFO(made.dump());
    raised = made["id"].get<std::uint32_t>();
    REQUIRE(errorOf(call(session, "arrangement.use", {{"doc", lift}, {"id", raised}})).empty());
    REQUIRE(call(session, "constraint.update", {{"doc", lift}, {"id", gap}, {"value", 15.0}})["status"] == "solved");
    REQUIRE(errorOf(call(session, "arrangement.use", {{"doc", lift}, {"id", 1}})).empty());
  }

  Json originOf(std::uint32_t assembly, std::uint32_t component) { return componentOf(stateOf(session, assembly), component)["transform"]["origin"]; }
};

}  // namespace

TEST_CASE("an assembly has Arrangement 1, active and default, until others are made") {
  Session session{"test"};
  const auto wall = newPart(session, "wall");
  addComponent(session, wall, blockPart(session, "brick", 10.0, 20.0, 30.0));
  const Json state = stateOf(session, wall);
  CHECK(state["arrangements"] == Json::array({{{"id", 1}, {"name", "Arrangement 1"}, {"active", true}, {"default", true}}}));
  CHECK(state["activeArrangement"] == 1);
  CHECK(errorOf(call(session, "arrangement.remove", {{"doc", wall}, {"id", 1}})) == "an assembly keeps one arrangement at least");
  const auto open = call(session, "arrangement.create", {{"doc", wall}, {"name", "open"}})["id"];
  CHECK(open == 2);
  CHECK(errorOf(call(session, "arrangement.create", {{"doc", wall}, {"name", "OPEN"}})) == "there is already an arrangement named OPEN");
  CHECK(call(session, "arrangement.create", {{"doc", wall}, {"from", open}})["id"] == 3);
  CHECK(stateOf(session, wall)["arrangements"][2]["name"] == "open copy");
  CHECK(errorOf(call(session, "arrangement.rename", {{"doc", wall}, {"id", 3}, {"name", "closed"}})).empty());
  CHECK(errorOf(call(session, "arrangement.setDefault", {{"doc", wall}, {"id", 3}})).empty());
  CHECK(stateOf(session, wall)["defaultArrangement"] == 3);
  CHECK(errorOf(call(session, "arrangement.remove", {{"doc", wall}, {"id", 1}})).find("is the arrangement in use") != std::string::npos);
  CHECK(errorOf(call(session, "arrangement.remove", {{"doc", wall}, {"id", 3}})).empty());
  const Json after = stateOf(session, wall);
  CHECK(after["arrangements"].size() == 2);
  // The default deleted, the arrangement in use takes its place.
  CHECK(after["defaultArrangement"] == 1);
}

TEST_CASE("an individually positioned component and an arrangement specific constraint differ by arrangement") {
  Lift l;
  checkVector(l.originOf(l.lift, l.brick), {30.0, 30.0, 10.0});
  CHECK(errorOf(call(l.session, "arrangement.use", {{"doc", l.lift}, {"id", l.raised}})).empty());
  Json state = stateOf(l.session, l.lift);
  checkVector(componentOf(state, l.brick)["transform"]["origin"], {30.0, 30.0, 25.0});
  checkVector(componentOf(state, l.plate)["transform"]["origin"], {0.0, 0.0, 0.0});
  CHECK(constraintOf(state, l.gap)["value"] == 15.0);
  CHECK(state["activeArrangement"] == l.raised);

  // Moved in one arrangement only: across the plate, the gap kept.
  CHECK(errorOf(call(l.session, "component.setTransform", {{"doc", l.lift}, {"component", l.brick}, {"transform", at(70.0, 10.0, 25.0)}})).empty());
  CHECK(errorOf(call(l.session, "arrangement.use", {{"doc", l.lift}, {"id", 1}})).empty());
  checkVector(l.originOf(l.lift, l.brick), {30.0, 30.0, 10.0});
  CHECK(errorOf(call(l.session, "arrangement.use", {{"doc", l.lift}, {"id", l.raised}})).empty());
  checkVector(l.originOf(l.lift, l.brick), {70.0, 10.0, 25.0});

  // Suppressed in "raised" only: the brick is free there, held in Arrangement 1.
  CHECK(call(l.session, "constraint.suppress", {{"doc", l.lift}, {"id", l.gap}, {"suppressed", true}})["status"] == "suppressed");
  CHECK(errorOf(call(l.session, "component.setTransform", {{"doc", l.lift}, {"component", l.brick}, {"transform", at(70.0, 10.0, 60.0)}})).empty());
  checkVector(l.originOf(l.lift, l.brick), {70.0, 10.0, 60.0});
  CHECK(errorOf(call(l.session, "arrangement.use", {{"doc", l.lift}, {"id", 1}})).empty());
  state = stateOf(l.session, l.lift);
  CHECK(constraintOf(state, l.gap)["status"] == "solved");
  CHECK(constraintOf(state, l.gap)["value"] == 0.0);
  checkVector(componentOf(state, l.brick)["transform"]["origin"], {30.0, 30.0, 10.0});

  // A step of its own: undone, the other arrangement comes back with its places.
  CHECK(call(l.session, "doc.undo", {{"doc", l.lift}}).empty());
  state = stateOf(l.session, l.lift);
  CHECK(state["activeArrangement"] == l.raised);
  CHECK(constraintOf(state, l.gap)["suppressed"] == true);
  checkVector(componentOf(state, l.brick)["transform"]["origin"], {70.0, 10.0, 60.0});

  // Shared again: the component keeps where it is now, and its places by arrangement are gone.
  CHECK(errorOf(call(l.session, "component.update", {{"doc", l.lift}, {"component", l.brick}, {"individuallyPositioned", false}})).empty());
  state = stateOf(l.session, l.lift);
  CHECK(componentOf(state, l.brick)["individuallyPositioned"] == false);
  CHECK_FALSE(componentOf(state, l.brick).contains("arrangements"));
  checkVector(componentOf(state, l.brick)["transform"]["origin"], {70.0, 10.0, 60.0});
}

TEST_CASE("a subassembly shows the arrangement its component uses, its default unless one is chosen") {
  Lift l;
  const auto top = newPart(l.session, "top");
  const auto sub = addComponent(l.session, top, l.lift, at(0.0, 0.0, 100.0));
  const auto brickOrigin = [&] {
    const Json state = stateOf(l.session, top);
    for (const Json& occurrence : state["occurrences"]) {
      if (occurrence["path"] == ids({sub, l.brick})) {
        return Json{occurrence["matrix"][12], occurrence["matrix"][13], occurrence["matrix"][14]};
      }
    }
    return Json();
  };
  checkVector(brickOrigin(), {30.0, 30.0, 110.0});
  CHECK(componentOf(stateOf(l.session, top), sub)["usedArrangement"] == 1);
  CHECK(errorOf(call(l.session, "component.update", {{"doc", top}, {"component", sub}, {"arrangement", l.raised}})).empty());
  checkVector(brickOrigin(), {30.0, 30.0, 125.0});
  const Json child = componentOf(stateOf(l.session, top), sub)["children"][1];
  checkVector(child["transform"]["origin"], {30.0, 30.0, 25.0});
  CHECK(errorOf(call(l.session, "component.update", {{"doc", top}, {"component", sub}, {"arrangement", 9}})).find("has no arrangement 9") != std::string::npos);

  // Back to the default, which is now "raised"; the arrangement the subassembly is open in does not count.
  CHECK(errorOf(call(l.session, "component.update", {{"doc", top}, {"component", sub}, {"arrangement", nullptr}})).empty());
  checkVector(brickOrigin(), {30.0, 30.0, 110.0});
  CHECK(errorOf(call(l.session, "arrangement.setDefault", {{"doc", l.lift}, {"id", l.raised}})).empty());
  checkVector(brickOrigin(), {30.0, 30.0, 125.0});
  CHECK(stateOf(l.session, l.lift)["activeArrangement"] == 1);

  // Saved and read again with everything it holds.
  const Json saved = call(l.session, "doc.save", {{"doc", top}});
  Session other{"other"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  INFO(opened.dump());
  const auto topAgain = opened["doc"].get<std::uint32_t>();
  const Json state = stateOf(other, topAgain);
  for (const Json& occurrence : state["occurrences"]) {
    if (occurrence["path"] == ids({sub, l.brick})) {
      CHECK_THAT(occurrence["matrix"][14].get<double>(), WithinAbs(125.0, 1e-7));
    }
  }
  const auto liftAgain = componentOf(state, sub)["doc"].get<std::uint32_t>();
  const Json inner = stateOf(other, liftAgain);
  CHECK(inner["arrangements"].size() == 2);
  CHECK(inner["defaultArrangement"] == l.raised);
  CHECK(errorOf(call(other, "arrangement.use", {{"doc", liftAgain}, {"id", l.raised}})).empty());
  checkVector(componentOf(stateOf(other, liftAgain), l.brick)["transform"]["origin"], {30.0, 30.0, 25.0});
}

TEST_CASE("a reference set of a part decides which of its bodies an assembly draws and can refer to") {
  Session session{"test"};
  const auto twin = blockPart(session, "twin", 10.0, 10.0, 10.0);
  REQUIRE(call(session, "feature.add", {{"doc", twin}, {"type", "block"},
                                         {"params", {{"origin", {20.0, 0.0, 0.0}}, {"dx", 10.0}, {"dy", 10.0}, {"dz", 10.0}, {"boolean", "none"}}}})
              .contains("id"));
  const Json bodies = call(session, "doc.state", {{"doc", twin}})["bodies"];
  REQUIRE(bodies.size() == 2);
  const std::string first = bodies[0]["name"].get<std::string>();
  const Json made = call(session, "referenceSet.create", {{"doc", twin}, {"name", "LEFT"}, {"bodies", Json::array({first})}});
  INFO(made.dump());
  REQUIRE(made["id"] == 1);
  CHECK(errorOf(call(session, "referenceSet.create", {{"doc", twin}, {"name", "Model"}})).find("other than Model") != std::string::npos);
  CHECK(errorOf(call(session, "referenceSet.create", {{"doc", twin}, {"bodies", Json::array({"nothing"})}})) == "the part has no body named nothing");

  const auto plateDoc = blockPart(session, "plate", 100.0, 100.0, 10.0);
  const auto bench = newPart(session, "bench");
  const auto plate = addComponent(session, bench, plateDoc);
  const auto part = addComponent(session, bench, twin, at(0.0, 0.0, 30.0));
  REQUIRE(errorOf(call(session, "constraint.add", {{"doc", bench}, {"type", "fix"}, {"a", whole(plate)}})).empty());
  // On the second body of the part: the face of the second block.
  const Json touch = call(session, "constraint.add", {{"doc", bench}, {"type", "touchAlign"}, {"orientation", "touch"},
                                                      {"a", on(plate, face("box:1:zmax"))}, {"b", on(part, face("box:2:zmin"))}});
  INFO(touch.dump());
  REQUIRE(touch["status"] == "solved");
  const auto touchId = touch["id"].get<std::uint32_t>();

  const auto occurrenceOf = [&](const Json& state) {
    for (const Json& occurrence : state["occurrences"]) {
      if (occurrence["path"] == ids({part})) {
        return occurrence;
      }
    }
    return Json();
  };
  Json state = stateOf(session, bench);
  CHECK(occurrenceOf(state)["bodies"] == Json::array({0, 1}));
  const double both = call(session, "measure.body", {{"doc", bench}, {"assembly", true}})["volume"].get<double>();
  CHECK_THAT(both, WithinAbs(100000.0 + 2000.0, 1e-3));

  CHECK(errorOf(call(session, "component.update", {{"doc", bench}, {"component", part}, {"referenceSet", "left"}})).empty());
  state = stateOf(session, bench);
  CHECK(componentOf(state, part)["referenceSet"] == "LEFT");
  CHECK(componentOf(state, part)["referenceSetId"] == 1);
  CHECK(occurrenceOf(state)["bodies"] == Json::array({0}));
  CHECK(occurrenceOf(state)["features"] == Json::array());
  CHECK(constraintOf(state, touchId)["status"] == "inactive");
  CHECK_THAT(call(session, "measure.body", {{"doc", bench}, {"assembly", true}})["volume"].get<double>(), WithinAbs(100000.0 + 1000.0, 1e-3));
  CHECK(errorOf(call(session, "component.update", {{"doc", bench}, {"component", part}, {"referenceSet", "other"}})).find("model, entire or empty") !=
        std::string::npos);

  // The body added to the set, the constraint holds again; renamed, the component follows.
  CHECK(errorOf(call(session, "referenceSet.update", {{"doc", twin}, {"id", 1}, {"name", "BOTH"}, {"add", {{"bodies", Json::array({bodies[1]["name"]})}}}})).empty());
  state = stateOf(session, bench);
  CHECK(componentOf(state, part)["referenceSet"] == "BOTH");
  CHECK(occurrenceOf(state)["bodies"] == Json::array({0, 1}));
  CHECK(constraintOf(state, touchId)["status"] == "solved");
  CHECK(errorOf(call(session, "component.update", {{"doc", bench}, {"component", part}, {"referenceSet", "empty"}})).empty());
  CHECK(constraintOf(stateOf(session, bench), touchId)["status"] == "inactive");
  CHECK(errorOf(call(session, "component.update", {{"doc", bench}, {"component", part}, {"referenceSet", 1}})).empty());
  CHECK(errorOf(call(session, "referenceSet.update", {{"doc", twin}, {"id", 1}, {"remove", {{"bodies", Json::array({bodies[1]["name"]})}}}})).empty());
  CHECK(constraintOf(stateOf(session, bench), touchId)["status"] == "inactive");
  CHECK(errorOf(call(session, "component.update", {{"doc", bench}, {"component", part}, {"referenceSet", "model"}})).empty());
  CHECK(constraintOf(stateOf(session, bench), touchId)["status"] == "solved");

  // Model takes the new bodies by itself; a set deleted leaves its components with Model.
  CHECK(errorOf(call(session, "component.update", {{"doc", bench}, {"component", part}, {"referenceSet", "BOTH"}})).empty());
  CHECK(errorOf(call(session, "referenceSet.setCurrent", {{"doc", twin}, {"id", 1}})).empty());
  CHECK(stateOf(session, twin)["currentReferenceSet"] == 1);
  CHECK(errorOf(call(session, "referenceSet.remove", {{"doc", twin}, {"id", 1}})).empty());
  state = stateOf(session, bench);
  CHECK(componentOf(state, part)["referenceSet"] == "model");
  CHECK(occurrenceOf(state)["bodies"] == Json::array({0, 1}));
  CHECK(stateOf(session, twin)["currentReferenceSet"].is_null());
  CHECK(call(session, "doc.undo", {{"doc", twin}}).empty());
  CHECK(componentOf(stateOf(session, bench), part)["referenceSet"] == "BOTH");
}

TEST_CASE("the reference set of a subassembly decides which of its components are seen from above") {
  Lift l;
  const Json made = call(l.session, "referenceSet.create", {{"doc", l.lift}, {"name", "BASE"}, {"components", ids({l.plate})}, {"autoComponents", true}});
  REQUIRE(made["id"] == 1);
  const auto top = newPart(l.session, "top");
  const auto sub = addComponent(l.session, top, l.lift);
  CHECK(stateOf(l.session, top)["occurrences"].size() == 4);
  CHECK(errorOf(call(l.session, "component.update", {{"doc", top}, {"component", sub}, {"referenceSet", "BASE"}})).empty());
  Json state = stateOf(l.session, top);
  REQUIRE(state["occurrences"].size() == 3);
  CHECK(state["occurrences"][2]["path"] == ids({sub, l.plate}));
  // A component added to the subassembly joins the set that takes them automatically.
  const auto extra = addComponent(l.session, l.lift, l.brickDoc, at(-50.0, 0.0, 0.0));
  CHECK(stateOf(l.session, l.lift)["referenceSets"][0]["components"] == ids({l.plate, extra}));
  state = stateOf(l.session, top);
  REQUIRE(state["occurrences"].size() == 4);
  CHECK(state["occurrences"][3]["path"] == ids({sub, extra}));
}

TEST_CASE("counter-review: sets and arrangements hold across replace, nesting, deletion, undo and files") {
  Lift l;
  const auto twoBlocks = [&](const std::string& name) {
    const auto doc = blockPart(l.session, name, 10.0, 10.0, 10.0);
    REQUIRE(call(l.session, "feature.add", {{"doc", doc}, {"type", "block"},
                                            {"params", {{"origin", {20.0, 0.0, 0.0}}, {"dx", 10.0}, {"dy", 10.0}, {"dz", 10.0}, {"boolean", "none"}}}})
                .contains("id"));
    return doc;
  };
  const auto twin = twoBlocks("twin");
  const auto other = twoBlocks("other");
  const Json bodies = call(l.session, "doc.state", {{"doc", twin}})["bodies"];
  REQUIRE(call(l.session, "referenceSet.create", {{"doc", twin}, {"name", "LEFT"}, {"bodies", Json::array({bodies[0]["name"]})}})["id"] == 1);
  REQUIRE(call(l.session, "referenceSet.create", {{"doc", other}, {"name", "SPARE"}, {"bodies", Json::array({bodies[1]["name"]})}})["id"] == 1);
  REQUIRE(call(l.session, "referenceSet.create", {{"doc", other}, {"name", "LEFT"}, {"bodies", Json::array({bodies[0]["name"]})}})["id"] == 2);
  CHECK(errorOf(call(l.session, "referenceSet.create", {{"doc", other}, {"name", "entirePart"}})).find("other than Model") != std::string::npos);

  // Replace keeps the set by its name: the id 1 of the old part is another set in the new one.
  const auto bench = newPart(l.session, "bench");
  const auto held = call(l.session, "component.add", {{"doc", bench}, {"part", twin}, {"referenceSet", "LEFT"}})["id"].get<std::uint32_t>();
  CHECK(errorOf(call(l.session, "component.replace", {{"doc", bench}, {"component", held}, {"part", other}})).empty());
  Json state = stateOf(l.session, bench);
  CHECK(componentOf(state, held)["referenceSet"] == "LEFT");
  CHECK(componentOf(state, held)["referenceSetId"] == 2);
  CHECK_THAT(call(l.session, "measure.body", {{"doc", bench}, {"assembly", true}})["volume"].get<double>(), WithinAbs(1000.0, 1e-6));
  // A part without a set of that name shows Model; the names of the default sets are read in any case.
  CHECK(errorOf(call(l.session, "component.replace", {{"doc", bench}, {"component", held}, {"part", l.brickDoc}})).empty());
  CHECK(componentOf(stateOf(l.session, bench), held)["referenceSet"] == "model");
  CHECK(errorOf(call(l.session, "component.replace", {{"doc", bench}, {"component", held}, {"part", other}, {"referenceSet", "spare"}})).empty());
  CHECK(componentOf(stateOf(l.session, bench), held)["referenceSet"] == "SPARE");
  CHECK(errorOf(call(l.session, "component.update", {{"doc", bench}, {"component", held}, {"referenceSet", "Entire Part"}})).empty());
  CHECK(componentOf(stateOf(l.session, bench), held)["referenceSet"] == "entire");
  CHECK(errorOf(call(l.session, "component.update", {{"doc", bench}, {"component", held}, {"referenceSet", "Model"}})).empty());
  CHECK(componentOf(stateOf(l.session, bench), held)["referenceSet"] == "model");

  // Values by arrangement given in a request are not taken: switching stays possible.
  CHECK(errorOf(call(l.session, "constraint.update", {{"doc", l.lift}, {"id", l.gap}, {"arrangements", "junk"}})).empty());
  CHECK(errorOf(call(l.session, "constraint.add", {{"doc", l.lift}, {"type", "fix"}, {"a", whole(l.plate)}, {"arrangementSpecific", true},
                                                   {"arrangements", {{"1", 3}}}})).empty());
  CHECK(errorOf(call(l.session, "arrangement.use", {{"doc", l.lift}, {"id", l.raised}})).empty());
  CHECK(constraintOf(stateOf(l.session, l.lift), l.gap)["value"] == 15.0);
  CHECK(errorOf(call(l.session, "arrangement.use", {{"doc", l.lift}, {"id", 1}})).empty());

  // Three levels: the arrangement chosen for the lift inside "mid" is what "top" shows.
  const auto mid = newPart(l.session, "mid");
  const auto inner = addComponent(l.session, mid, l.lift, at(0.0, 0.0, 100.0));
  const auto top = newPart(l.session, "top");
  const auto outer = addComponent(l.session, top, mid);
  CHECK(errorOf(call(l.session, "component.update", {{"doc", mid}, {"component", inner}, {"arrangement", l.raised}})).empty());
  const auto brickHeight = [&] {
    const Json shown = stateOf(l.session, top);
    for (const Json& occurrence : shown["occurrences"]) {
      if (occurrence["path"] == ids({outer, inner, l.brick})) {
        return occurrence["matrix"][14].get<double>();
      }
    }
    return -1.0;
  };
  CHECK_THAT(brickHeight(), WithinAbs(125.0, 1e-7));
  // The arrangement deleted, its users fall back to the default and no longer name it; undone, they show it again.
  CHECK(errorOf(call(l.session, "arrangement.remove", {{"doc", l.lift}, {"id", l.raised}})).empty());
  CHECK_THAT(brickHeight(), WithinAbs(110.0, 1e-7));
  const Json used = componentOf(stateOf(l.session, top), outer)["children"][0];
  CHECK(used["usedArrangement"] == 1);
  CHECK_FALSE(used.contains("arrangement"));
  CHECK(call(l.session, "doc.undo", {{"doc", l.lift}}).empty());
  CHECK_THAT(brickHeight(), WithinAbs(125.0, 1e-7));

  // A file whose arrangements or sets are not what the engine writes is refused when read, not when drawn.
  const Json file = Json::parse(call(l.session, "doc.save", {{"doc", l.lift}, {"alone", true}})["content"].get<std::string>());
  REQUIRE(file["assembly"].contains("arrangements"));
  Session reader{"reader"};
  CHECK(errorOf(call(reader, "doc.load", {{"content", file.dump()}})).empty());
  for (const auto& spoil : std::vector<std::function<void(Json&)>>{
           [](Json& a) { a["activeArrangement"] = 7; },
           [](Json& a) { a["arrangements"] = Json::array(); },
           [](Json& a) { a["components"][0]["referenceSet"] = Json::object(); },
           [](Json& a) { a["components"][0]["arrangements"] = "junk"; },
           [](Json& a) { a["referenceSets"] = Json::array({{{"name", "X"}}}); a["nextReferenceSet"] = 2; },
       }) {
    Json spoiled = file;
    spoil(spoiled["assembly"]);
    CHECK(errorOf(call(reader, "doc.load", {{"content", spoiled.dump()}})).find("cannot be read") != std::string::npos);
  }
}

TEST_CASE("Model is edited by the bodies it leaves out, Entire Part and Empty are not, and each component keeps the set it shows") {
  Session session{"test"};
  const auto twin = blockPart(session, "twin", 10.0, 10.0, 10.0);
  REQUIRE(call(session, "feature.add", {{"doc", twin}, {"type", "block"},
                                         {"params", {{"origin", {20.0, 0.0, 0.0}}, {"dx", 10.0}, {"dy", 20.0}, {"dz", 10.0}, {"boolean", "none"}}}})
              .contains("id"));
  const Json bodies = call(session, "doc.state", {{"doc", twin}})["bodies"];
  REQUIRE(bodies.size() == 2);
  const std::string first = bodies[0]["name"].get<std::string>();
  const std::string second = bodies[1]["name"].get<std::string>();
  REQUIRE(call(session, "referenceSet.create", {{"doc", twin}, {"name", "BIG"}, {"bodies", Json::array({second})}})["id"] == 1);

  const auto bench = newPart(session, "bench");
  const auto left = addComponent(session, bench, twin);
  const auto right = addComponent(session, bench, twin, at(0.0, 50.0, 0.0));
  const auto bodiesOf = [&](const Json& state, std::uint32_t component) {
    for (const Json& occurrence : state["occurrences"]) {
      if (occurrence["path"] == ids({component})) {
        return occurrence["bodies"];
      }
    }
    return Json();
  };
  const auto volume = [&](std::uint32_t doc) { return call(session, "measure.body", {{"doc", doc}, {"assembly", true}})["volume"].get<double>(); };
  CHECK_THAT(volume(bench), WithinAbs(2.0 * (1000.0 + 2000.0), 1e-3));

  // Each component its own set, from the assembly.
  CHECK(errorOf(call(session, "component.update", {{"doc", bench}, {"component", right}, {"referenceSet", 1}})).empty());
  Json state = stateOf(session, bench);
  CHECK(componentOf(state, right)["referenceSet"] == "BIG");
  CHECK(componentOf(state, left)["referenceSet"] == "model");
  CHECK(bodiesOf(state, right) == Json::array({1}));
  CHECK(bodiesOf(state, left) == Json::array({0, 1}));
  CHECK_THAT(volume(bench), WithinAbs(1000.0 + 2000.0 + 2000.0, 1e-3));

  // Model edited in the part: the components that show Model follow, the one on BIG does not.
  CHECK(errorOf(call(session, "referenceSet.update", {{"doc", twin}, {"id", "model"}, {"remove", {{"bodies", Json::array({second})}}}})).empty());
  CHECK(stateOf(session, twin)["modelSet"]["bodiesOut"] == Json::array({second}));
  state = stateOf(session, bench);
  CHECK(bodiesOf(state, left) == Json::array({0}));
  CHECK(bodiesOf(state, right) == Json::array({1}));
  CHECK_THAT(volume(bench), WithinAbs(1000.0 + 2000.0, 1e-3));

  // Entire Part and Empty are not edited, and Model only holds bodies and components.
  CHECK(errorOf(call(session, "referenceSet.update", {{"doc", twin}, {"id", "entire"}, {"remove", {{"bodies", Json::array({first})}}}})) ==
        "Entire Part always holds every object of the part: it cannot be edited");
  CHECK(errorOf(call(session, "referenceSet.update", {{"doc", twin}, {"id", "empty"}, {"add", {{"bodies", Json::array({first})}}}})) ==
        "Empty never holds anything: it cannot be edited");
  CHECK(errorOf(call(session, "referenceSet.update", {{"doc", twin}, {"id", "model"}, {"name", "MINE"}})).find("keeps its name") != std::string::npos);
  CHECK(errorOf(call(session, "referenceSet.remove", {{"doc", twin}, {"id", "model"}})).find("not removed") != std::string::npos);
  CHECK(errorOf(call(session, "referenceSet.update", {{"doc", twin}, {"id", "model"}, {"add", {{"features", Json::array({1})}}}})).find("bodies and components only") !=
        std::string::npos);
  CHECK(errorOf(call(session, "referenceSet.update", {{"doc", twin}, {"id", "model"}, {"remove", {{"bodies", Json::array({"nothing"})}}}})) ==
        "the part has no body named nothing");

  // Saved and read again: the edited Model and the set of each component hold.
  const Json saved = call(session, "doc.save", {{"doc", bench}});
  Session other{"other"};
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  INFO(opened.dump());
  const Json again = stateOf(other, opened["doc"].get<std::uint32_t>());
  CHECK(componentOf(again, right)["referenceSet"] == "BIG");
  CHECK(bodiesOf(again, left) == Json::array({0}));
  CHECK(bodiesOf(again, right) == Json::array({1}));

  // Undone, Model holds both bodies again; added back by name, the same.
  CHECK(call(session, "doc.undo", {{"doc", twin}}).empty());
  CHECK(stateOf(session, twin)["modelSet"]["bodiesOut"] == Json::array());
  CHECK(bodiesOf(stateOf(session, bench), left) == Json::array({0, 1}));
  CHECK(call(session, "doc.redo", {{"doc", twin}}).empty());
  CHECK(bodiesOf(stateOf(session, bench), left) == Json::array({0}));
  CHECK(errorOf(call(session, "referenceSet.update", {{"doc", twin}, {"id", "model"}, {"add", {{"bodies", Json::array({second})}}}})).empty());
  CHECK(bodiesOf(stateOf(session, bench), left) == Json::array({0, 1}));
  CHECK_THAT(volume(bench), WithinAbs(1000.0 + 2000.0 + 2000.0, 1e-3));

  // The set of a component is one step of undo of the assembly.
  CHECK(call(session, "doc.undo", {{"doc", bench}}).empty());
  CHECK(componentOf(stateOf(session, bench), right)["referenceSet"] == "model");
}
