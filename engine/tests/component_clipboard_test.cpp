// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <array>
#include <chrono>
#include <string>

#include "assembly_support.hpp"

using namespace assembled;

namespace {

// A plate fixed at the origin and a 10 x 20 x 30 brick standing on it, flush with its front, at x = 40.
struct Desk {
  Session session{"test"};
  std::uint32_t platePart = blockPart(session, "plate", 100.0, 100.0, 10.0);
  std::uint32_t brickPart = blockPart(session, "brick", 10.0, 20.0, 30.0);
  std::uint32_t desk = newPart(session, "desk");
  std::uint32_t plate = addComponent(session, desk, platePart);
  std::uint32_t brick = addComponent(session, desk, brickPart, at(40.0, 5.0, 25.0));

  Desk() {
    REQUIRE(call(session, "constraint.add", {{"doc", desk}, {"type", "fix"}, {"a", whole(plate)}})["status"] == "solved");
    for (const auto& [mine, theirs] : {std::pair{"box:1:zmin", "box:1:zmax"}, std::pair{"box:1:ymin", "box:1:ymin"}}) {
      const Json added = call(session, "constraint.add", {{"doc", desk}, {"type", "touchAlign"}, {"orientation", "preferTouch"},
                                                          {"a", on(brick, face(mine))}, {"b", on(plate, face(theirs))}});
      INFO(added.dump());
      REQUIRE(added["status"] == "solved");
    }
    checkVector(origin(brick), {40.0, 0.0, 10.0});
  }

  Json state() { return stateOf(session, desk); }
  Json origin(std::uint32_t component) { return componentOf(state(), component)["transform"]["origin"]; }
  double volume(std::uint32_t doc) { return call(session, "measure.body", {{"doc", doc}, {"assembly", true}})["volume"].get<double>(); }
  Json copy(std::initializer_list<std::uint32_t> components) {
    const Json copied = call(session, "component.copy", {{"doc", desk}, {"components", ids(components)}});
    INFO(copied.dump());
    REQUIRE(copied.contains("clipboard"));
    return copied["clipboard"];
  }
  Json paste(std::uint32_t doc, const Json& clipboard, Json extra = Json::object()) {
    extra["doc"] = doc;
    extra["clipboard"] = clipboard;
    const Json pasted = call(session, "component.paste", extra);
    INFO(pasted.dump());
    REQUIRE(pasted.contains("components"));
    return pasted;
  }
};

constexpr double kPlate = 100.0 * 100.0 * 10.0;
constexpr double kBrick = 10.0 * 20.0 * 30.0;

}  // namespace

TEST_CASE("a component copied and pasted in its assembly comes where it stands, with its constraints to the others, in one step of undo") {
  Desk d;
  REQUIRE(errorOf(call(d.session, "component.update", {{"doc", d.desk}, {"component", d.brick}, {"name", "red brick"}, {"color", {1.0, 0.0, 0.0}}, {"translucency", 40}})).empty());
  const Json before = d.state();
  const Json clipboard = d.copy({d.brick});
  // Copying changes nothing.
  CHECK(d.state() == before);
  CHECK(clipboard["components"].size() == 1);
  CHECK(clipboard["constraints"].size() == 2);

  const Json pasted = d.paste(d.desk, clipboard);
  REQUIRE(pasted["components"].size() == 1);
  const auto copy = pasted["components"][0]["id"].get<std::uint32_t>();
  CHECK(pasted["components"][0]["source"] == d.brick);
  CHECK(pasted["constraints"].size() == 2);
  CHECK(pasted["dropped"].empty());
  const Json after = d.state();
  CHECK(after["components"].size() == 3);
  CHECK(after["constraints"].size() == 5);
  CHECK(after["solved"] == true);
  const Json made = componentOf(after, copy);
  CHECK(made["name"] == "red brick");
  CHECK(made["color"] == Json({1.0, 0.0, 0.0}));
  CHECK(made["translucency"] == 40);
  checkVector(made["transform"]["origin"], {40.0, 0.0, 10.0});
  CHECK_THAT(d.volume(d.desk), WithinAbs(kPlate + 2 * kBrick, 1e-6));
  // The copied constraints hold the copy to the plate: moved along X, it stays on the plate and flush with its front.
  REQUIRE(call(d.session, "component.setTransform", {{"doc", d.desk}, {"component", copy}, {"transform", at(70.0, 30.0, 50.0)}}).contains("components"));
  checkVector(d.origin(copy), {70.0, 0.0, 10.0});
  checkVector(d.origin(d.brick), {40.0, 0.0, 10.0});

  // One step of undo for the paste: undone after the move, the copy and its constraints go.
  call(d.session, "doc.undo", {{"doc", d.desk}});
  call(d.session, "doc.undo", {{"doc", d.desk}});
  CHECK(d.state()["components"] == before["components"]);
  CHECK(d.state()["constraints"].size() == 3);
  call(d.session, "doc.redo", {{"doc", d.desk}});
  CHECK(d.state()["components"].size() == 3);
  CHECK(d.state()["constraints"].size() == 5);
}

TEST_CASE("a component cut goes with its constraints, and pasted back it finds them again where it was") {
  Desk d;
  const Json cut = call(d.session, "component.cut", {{"doc", d.desk}, {"components", ids({d.brick})}});
  INFO(cut.dump());
  REQUIRE(cut.contains("clipboard"));
  CHECK(cut["constraints"].size() == 2);
  CHECK(cut["components"] == Json({d.brick}));
  CHECK(d.state()["components"].size() == 1);
  CHECK(d.state()["constraints"].size() == 1);
  CHECK_THAT(d.volume(d.desk), WithinAbs(kPlate, 1e-6));

  const Json pasted = d.paste(d.desk, cut["clipboard"]);
  const auto back = pasted["components"][0]["id"].get<std::uint32_t>();
  CHECK(back != d.brick);
  CHECK(pasted["constraints"].size() == 2);
  checkVector(d.origin(back), {40.0, 0.0, 10.0});
  CHECK(d.state()["constraints"].size() == 3);
  CHECK(d.state()["solved"] == true);

  // Undo of the paste, then of the cut, gives the brick back with its own id.
  call(d.session, "doc.undo", {{"doc", d.desk}});
  CHECK(d.state()["components"].size() == 1);
  call(d.session, "doc.undo", {{"doc", d.desk}});
  CHECK(componentOf(d.state(), d.brick)["name"] == "brick");
  CHECK(d.state()["constraints"].size() == 3);

  // A pasted copy may be offset; the constraints to the plate then bring it back down on it.
  const Json offset = d.paste(d.desk, cut["clipboard"], {{"offset", {0.0, 0.0, 50.0}}});
  checkVector(d.origin(offset["components"][0]["id"].get<std::uint32_t>()), {40.0, 0.0, 10.0});
  // Without constraints the offset stands.
  Json loose = cut["clipboard"];
  loose["constraints"] = Json::array();
  const Json lifted = d.paste(d.desk, loose, {{"offset", {0.0, 0.0, 50.0}}});
  checkVector(d.origin(lifted["components"][0]["id"].get<std::uint32_t>()), {40.0, 0.0, 60.0});
}

TEST_CASE("pasted into another assembly, a component keeps the constraints among what was copied and drops those to the others") {
  Desk d;
  const auto shelf = newPart(d.session, "shelf");
  const Json alone = d.paste(shelf, d.copy({d.brick}));
  CHECK(alone["constraints"].empty());
  CHECK(alone["dropped"].size() == 2);
  Json state = stateOf(d.session, shelf);
  CHECK(state["components"].size() == 1);
  CHECK(state["constraints"].empty());
  checkVector(componentOf(state, alone["components"][0]["id"].get<std::uint32_t>())["transform"]["origin"], {40.0, 0.0, 10.0});

  // Both copied: the fix and the two constraints between them come along.
  const Json both = d.paste(shelf, d.copy({d.plate, d.brick}));
  CHECK(both["components"].size() == 2);
  CHECK(both["constraints"].size() == 3);
  CHECK(both["dropped"].empty());
  state = stateOf(d.session, shelf);
  CHECK(state["components"].size() == 3);
  CHECK(state["constraints"].size() == 3);
  CHECK(state["solved"] == true);
  CHECK_THAT(d.volume(shelf), WithinAbs(kPlate + 2 * kBrick, 1e-6));
  // The source assembly is untouched.
  CHECK(d.state()["components"].size() == 2);
  CHECK(d.state()["constraints"].size() == 3);

  // A part cannot hold itself, and a part not open cannot be placed.
  CHECK(errorOf(call(d.session, "component.paste", {{"doc", d.brickPart}, {"clipboard", d.copy({d.brick})}})).find("itself") != std::string::npos);
  Json missing = d.copy({d.brick});
  missing["components"][0]["part"] = "no such part";
  CHECK(errorOf(call(d.session, "component.paste", {{"doc", shelf}, {"clipboard", missing}})).find("is not open") != std::string::npos);
  CHECK(!errorOf(call(d.session, "component.paste", {{"doc", shelf}, {"clipboard", Json::object()}})).empty());
  CHECK(!errorOf(call(d.session, "component.copy", {{"doc", d.desk}, {"components", ids({99})}})).empty());
  CHECK(stateOf(d.session, shelf)["components"].size() == 3);
}

TEST_CASE("a copied instance of a pattern is pasted as a free component; a seed cut takes its pattern with it") {
  Desk d;
  const Json pattern = call(d.session, "componentPattern.add", {{"doc", d.desk}, {"seed", d.brick}, {"layout", "linear"},
                                                                {"direction1", {{"direction", on(d.plate, face("box:1:xmax"))}, {"count", 3}, {"pitch", 20.0}}}});
  INFO(pattern.dump());
  REQUIRE(pattern["components"].size() == 2);
  const auto instance = pattern["components"][1].get<std::uint32_t>();
  checkVector(d.origin(instance), {80.0, 0.0, 10.0});

  // An instance alone cannot be cut: it is the pattern's.
  CHECK(errorOf(call(d.session, "component.cut", {{"doc", d.desk}, {"components", ids({instance})}})).find("pattern") != std::string::npos);

  const Json pasted = d.paste(d.desk, d.copy({instance}));
  const auto copy = pasted["components"][0]["id"].get<std::uint32_t>();
  Json state = d.state();
  CHECK(!componentOf(state, copy).contains("pattern"));
  CHECK(componentOf(state, copy)["position"] != "fixed");
  checkVector(d.origin(copy), {80.0, 0.0, 10.0});
  REQUIRE(call(d.session, "component.setTransform", {{"doc", d.desk}, {"component", copy}, {"transform", at(10.0, 50.0, 10.0)}}).contains("components"));
  checkVector(d.origin(copy), {10.0, 50.0, 10.0});
  CHECK(state["components"].size() == 5);

  // Cutting the seed deletes the pattern and its instances, as Delete does; the clipboard holds the seed alone.
  const Json cut = call(d.session, "component.cut", {{"doc", d.desk}, {"components", ids({d.brick})}});
  INFO(cut.dump());
  CHECK(cut["clipboard"]["components"].size() == 1);
  CHECK(cut["components"].size() == 3);
  state = d.state();
  CHECK(state["components"].size() == 2);
  CHECK(state.value("patterns", Json::array()).empty());
  CHECK_THAT(d.volume(d.desk), WithinAbs(kPlate + kBrick, 1e-6));
  call(d.session, "doc.undo", {{"doc", d.desk}});
  CHECK(d.state()["components"].size() == 5);
  CHECK(d.state()["patterns"].size() == 1);
}

TEST_CASE("paste goes to the work part when it is a subassembly") {
  Session session{"test"};
  const auto brickPart = blockPart(session, "brick", 10.0, 20.0, 30.0);
  const auto inner = newPart(session, "inner");
  const auto top = newPart(session, "top");
  const auto brick = addComponent(session, top, brickPart, at(1.0, 2.0, 3.0));
  const auto sub = addComponent(session, top, inner, at(100.0, 0.0, 0.0));
  const Json clipboard = call(session, "component.copy", {{"doc", top}, {"components", ids({brick})}})["clipboard"];
  REQUIRE(call(session, "assembly.setWorkPart", {{"doc", top}, {"occurrence", ids({sub})}}).contains("workPart"));
  const Json pasted = call(session, "component.paste", {{"doc", top}, {"clipboard", clipboard}});
  INFO(pasted.dump());
  CHECK(pasted["assembly"] == inner);
  CHECK(stateOf(session, inner)["components"].size() == 1);
  CHECK(stateOf(session, top)["components"].size() == 2);
  // It stands where it stood in the displayed assembly: in the subassembly, placed at x = 100, that is 99 back.
  checkVector(stateOf(session, inner)["components"][0]["transform"]["origin"], {-99.0, 2.0, 3.0});
  checkVector(componentOf(stateOf(session, top), sub)["children"][0]["transform"]["origin"], {-99.0, 2.0, 3.0});
  call(session, "doc.undo", {{"doc", inner}});
  CHECK(stateOf(session, inner).value("components", Json::array()).empty());
}

TEST_CASE("components cut together go in one step, redone as one; a refusal changes nothing; a seed cut with its instances takes them along") {
  Desk d;
  const Json pattern = call(d.session, "componentPattern.add", {{"doc", d.desk}, {"seed", d.brick}, {"layout", "linear"},
                                                                {"direction1", {{"direction", on(d.plate, face("box:1:xmax"))}, {"count", 3}, {"pitch", 20.0}}}});
  REQUIRE(pattern["components"].size() == 2);
  const auto first = pattern["components"][0].get<std::uint32_t>();
  const auto second = pattern["components"][1].get<std::uint32_t>();
  const Json before = d.state();

  // An instance without its seed is refused, and the plate cut with it stays.
  CHECK(errorOf(call(d.session, "component.cut", {{"doc", d.desk}, {"components", ids({d.plate, first})}})).find("pattern") != std::string::npos);
  CHECK(d.state() == before);

  const Json cut = call(d.session, "component.cut", {{"doc", d.desk}, {"components", ids({d.plate, d.brick, first, second})}});
  INFO(cut.dump());
  REQUIRE(cut.contains("clipboard"));
  CHECK(cut["clipboard"]["components"].size() == 4);
  CHECK(cut["clipboard"]["constraints"].size() == 3);
  CHECK(cut["components"].size() == 4);
  CHECK(cut["constraints"].size() == 3);
  Json state = d.state();
  CHECK(state.value("components", Json::array()).empty());
  CHECK(state.value("constraints", Json::array()).empty());
  CHECK(state.value("patterns", Json::array()).empty());

  call(d.session, "doc.undo", {{"doc", d.desk}});
  state = d.state();
  CHECK(state["components"].size() == 4);
  CHECK(state["constraints"].size() == 3);
  CHECK(state["patterns"].size() == 1);
  CHECK_THAT(d.volume(d.desk), WithinAbs(kPlate + 3 * kBrick, 1e-6));
  call(d.session, "doc.redo", {{"doc", d.desk}});
  CHECK(d.state().value("components", Json::array()).empty());

  // Pasted, the instances are free components where they stood, held by the constraints copied with them.
  const Json pasted = d.paste(d.desk, cut["clipboard"]);
  CHECK(pasted["components"].size() == 4);
  CHECK(pasted["constraints"].size() == 3);
  CHECK(pasted["dropped"].empty());
  state = d.state();
  CHECK(state["solved"] == true);
  CHECK(state.value("patterns", Json::array()).empty());
  for (const Json& component : state["components"]) {
    CHECK_FALSE(component.contains("pattern"));
  }
  CHECK_THAT(d.volume(d.desk), WithinAbs(kPlate + 3 * kBrick, 1e-6));
}

TEST_CASE("a copy of a mirror is pasted free; the copy goes with its original when both are cut") {
  Session session{"test"};
  const auto bolt = cylinderPart(session, "bolt", 5.0, 20.0);
  const auto bench = newPart(session, "bench");
  const auto seed = addComponent(session, bench, bolt, at(10.0, 0.0, 0.0));
  const Json yz = {{"type", "frame"}, {"frame", {{"origin", {0.0, 0.0, 0.0}}, {"x", {0.0, 1.0, 0.0}}, {"y", {0.0, 0.0, 1.0}}, {"normal", {1.0, 0.0, 0.0}}}}};
  const Json mirrored = call(session, "assembly.mirror", {{"doc", bench}, {"components", ids({seed})}, {"plane", yz}});
  INFO(mirrored.dump());
  REQUIRE(mirrored["components"].size() == 1);
  const auto image = mirrored["components"][0]["component"].get<std::uint32_t>();
  const Json imageAt = componentOf(stateOf(session, bench), image)["transform"]["origin"];

  const Json clipboard = call(session, "component.copy", {{"doc", bench}, {"components", ids({image})}})["clipboard"];
  const Json pasted = call(session, "component.paste", {{"doc", bench}, {"clipboard", clipboard}});
  INFO(pasted.dump());
  const auto copy = pasted["components"][0]["id"].get<std::uint32_t>();
  Json state = stateOf(session, bench);
  CHECK_FALSE(componentOf(state, copy).contains("pattern"));
  checkVector(componentOf(state, copy)["transform"]["origin"], imageAt.get<std::array<double, 3>>());
  CHECK(errorOf(call(session, "component.setTransform", {{"doc", bench}, {"component", copy}, {"transform", at(0.0, 40.0, 0.0)}})).empty());

  CHECK(errorOf(call(session, "component.cut", {{"doc", bench}, {"components", ids({image})}})).find("is a copy of a mirror") != std::string::npos);
  const Json cut = call(session, "component.cut", {{"doc", bench}, {"components", ids({seed, image})}});
  INFO(cut.dump());
  CHECK(cut["components"].size() == 2);
  state = stateOf(session, bench);
  CHECK(state["components"].size() == 1);
  CHECK(state.value("patterns", Json::array()).empty());
}

TEST_CASE("a copy keeps the hidden components under it and its constraints to them, in its own assembly and in a work part") {
  Session session{"test"};
  const auto platePart = blockPart(session, "plate", 100.0, 100.0, 10.0);
  const auto brickPart = blockPart(session, "brick", 10.0, 20.0, 30.0);
  const auto pinPart = blockPart(session, "pin", 4.0, 4.0, 40.0);
  const auto inner = newPart(session, "inner");
  const auto brick = addComponent(session, inner, brickPart);
  const auto pin = addComponent(session, inner, pinPart, at(20.0, 0.0, 0.0));
  const auto holder = newPart(session, "holder");
  const auto top = newPart(session, "top");
  const auto plate = addComponent(session, top, platePart);
  const auto sub = addComponent(session, top, inner, at(0.0, 0.0, 40.0));
  const auto shelf = addComponent(session, top, holder, at(0.0, 200.0, 0.0));
  REQUIRE(call(session, "constraint.add", {{"doc", top}, {"type", "fix"}, {"a", whole(plate)}})["status"] == "solved");
  // The brick of the subassembly, a level down, stands on the plate.
  const Json nested = {{"occurrence", ids({sub, brick})}, {"ref", face("box:1:zmin")}};
  const Json touch = call(session, "constraint.add", {{"doc", top}, {"type", "touchAlign"}, {"orientation", "preferTouch"}, {"a", nested}, {"b", on(plate, face("box:1:zmax"))}});
  INFO(touch.dump());
  REQUIRE(touch["status"] == "solved");
  checkVector(componentOf(stateOf(session, top), sub)["transform"]["origin"], {0.0, 0.0, 10.0});
  REQUIRE(errorOf(call(session, "component.update", {{"doc", top}, {"occurrences", {{{"path", ids({sub, pin})}, {"visible", false}}}}})).empty());
  const auto pinOf = [&](std::uint32_t component) {
    const Json children = componentOf(stateOf(session, top), component)["children"];
    for (const Json& child : children) {
      if (child["id"] == pin) {
        return child;
      }
    }
    FAIL("no pin under component " << component);
    return Json();
  };
  CHECK(pinOf(sub)["visible"] == false);

  const Json clipboard = call(session, "component.copy", {{"doc", top}, {"components", ids({sub})}})["clipboard"];
  CHECK(clipboard["occurrenceVisibility"].size() == 1);
  const Json pasted = call(session, "component.paste", {{"doc", top}, {"clipboard", clipboard}, {"offset", {0.0, 0.0, 50.0}}});
  INFO(pasted.dump());
  const auto copy = pasted["components"][0]["id"].get<std::uint32_t>();
  REQUIRE(pasted["constraints"].size() == 1);
  // The constraint on the brick inside the copy is remapped to it, and brings the copy down on the plate.
  const Json made = constraintOf(stateOf(session, top), pasted["constraints"][0]["id"].get<std::uint32_t>());
  CHECK(made["a"]["occurrence"] == ids({copy, brick}));
  checkVector(componentOf(stateOf(session, top), copy)["transform"]["origin"], {0.0, 0.0, 10.0});
  CHECK(pinOf(copy)["visible"] == false);

  // Cut and undone, the copy comes back with its pin hidden; redone, it goes again.
  const Json cut = call(session, "component.cut", {{"doc", top}, {"components", ids({copy})}});
  REQUIRE(cut.contains("clipboard"));
  CHECK(cut["clipboard"]["occurrenceVisibility"].size() == 1);
  call(session, "doc.undo", {{"doc", top}});
  CHECK(pinOf(copy)["visible"] == false);
  call(session, "doc.redo", {{"doc", top}});
  CHECK(stateOf(session, top)["components"].size() == 3);

  // Into the holder made the work part: the copy stands where the subassembly stood in the displayed assembly, its pin
  // hidden as seen from there, and the constraint to the plate, outside the holder, is left out.
  REQUIRE(call(session, "assembly.setWorkPart", {{"doc", top}, {"occurrence", ids({shelf})}}).contains("workPart"));
  const Json into = call(session, "component.paste", {{"doc", top}, {"clipboard", clipboard}});
  INFO(into.dump());
  CHECK(into["assembly"] == holder);
  CHECK(into["dropped"].size() == 1);
  const auto held = into["components"][0]["id"].get<std::uint32_t>();
  const Json child = componentOf(stateOf(session, top), shelf)["children"][0];
  CHECK(child["id"] == held);
  checkVector(child["transform"]["origin"], {0.0, -200.0, 10.0});
  bool hidden = false;
  for (const Json& each : child["children"]) {
    hidden = hidden || (each["id"] == pin && each["visible"] == false);
  }
  CHECK(hidden);
  call(session, "doc.undo", {{"doc", holder}});
  CHECK(stateOf(session, holder).value("components", Json::array()).empty());
}

TEST_CASE("a pasted Bond keeps the copy where its original stands to the other component, even offset") {
  Session session{"test"};
  const auto platePart = blockPart(session, "plate", 100.0, 100.0, 10.0);
  const auto brickPart = blockPart(session, "brick", 10.0, 20.0, 30.0);
  const auto desk = newPart(session, "desk");
  const auto plate = addComponent(session, desk, platePart);
  const auto brick = addComponent(session, desk, brickPart, at(40.0, 5.0, 25.0));
  REQUIRE(call(session, "constraint.add", {{"doc", desk}, {"type", "fix"}, {"a", whole(plate)}})["status"] == "solved");
  REQUIRE(call(session, "constraint.add", {{"doc", desk}, {"type", "bond"}, {"a", whole(plate)}, {"b", whole(brick)}})["status"] == "solved");
  const Json clipboard = call(session, "component.copy", {{"doc", desk}, {"components", ids({brick})}})["clipboard"];
  const Json pasted = call(session, "component.paste", {{"doc", desk}, {"clipboard", clipboard}, {"offset", {0.0, 0.0, 50.0}}});
  INFO(pasted.dump());
  REQUIRE(pasted["constraints"].size() == 1);
  checkVector(componentOf(stateOf(session, desk), pasted["components"][0]["id"].get<std::uint32_t>())["transform"]["origin"], {40.0, 5.0, 25.0});
}

TEST_CASE("an individually positioned component is pasted where the active arrangement has it, shared, with its constraints shared too") {
  Session session{"test"};
  const auto platePart = blockPart(session, "plate", 100.0, 100.0, 10.0);
  const auto brickPart = blockPart(session, "brick", 10.0, 20.0, 30.0);
  const auto lift = newPart(session, "lift");
  const auto plate = addComponent(session, lift, platePart);
  const auto brick = addComponent(session, lift, brickPart, at(30.0, 30.0, 50.0));
  REQUIRE(errorOf(call(session, "constraint.add", {{"doc", lift}, {"type", "fix"}, {"a", whole(plate)}})).empty());
  const Json gap = call(session, "constraint.add", {{"doc", lift}, {"type", "distance"}, {"a", on(plate, face("box:1:zmax"))}, {"b", on(brick, face("box:1:zmin"))},
                                                    {"value", 0.0}, {"arrangementSpecific", true}});
  REQUIRE(gap["status"] == "solved");
  REQUIRE(errorOf(call(session, "component.update", {{"doc", lift}, {"component", brick}, {"individuallyPositioned", true}})).empty());
  const auto raised = call(session, "arrangement.create", {{"doc", lift}, {"name", "raised"}})["id"].get<std::uint32_t>();
  REQUIRE(errorOf(call(session, "arrangement.use", {{"doc", lift}, {"id", raised}})).empty());
  REQUIRE(call(session, "constraint.update", {{"doc", lift}, {"id", gap["id"]}, {"value", 15.0}})["status"] == "solved");
  checkVector(componentOf(stateOf(session, lift), brick)["transform"]["origin"], {30.0, 30.0, 25.0});

  const Json clipboard = call(session, "component.copy", {{"doc", lift}, {"components", ids({brick})}})["clipboard"];
  const Json pasted = call(session, "component.paste", {{"doc", lift}, {"clipboard", clipboard}});
  INFO(pasted.dump());
  REQUIRE(pasted["constraints"].size() == 1);
  const auto copy = pasted["components"][0]["id"].get<std::uint32_t>();
  Json state = stateOf(session, lift);
  CHECK(componentOf(state, copy)["individuallyPositioned"] == false);
  CHECK(constraintOf(state, pasted["constraints"][0]["id"].get<std::uint32_t>()).value("arrangementSpecific", false) == false);
  checkVector(componentOf(state, copy)["transform"]["origin"], {30.0, 30.0, 25.0});
  // In the other arrangement the copy keeps the same place and gap; the original goes back down.
  REQUIRE(errorOf(call(session, "arrangement.use", {{"doc", lift}, {"id", 1}})).empty());
  state = stateOf(session, lift);
  checkVector(componentOf(state, copy)["transform"]["origin"], {30.0, 30.0, 25.0});
  checkVector(componentOf(state, brick)["transform"]["origin"], {30.0, 30.0, 10.0});
}

TEST_CASE("a constraint by an expression of its assembly is left out elsewhere") {
  Desk d;
  REQUIRE(errorOf(call(d.session, "expression.add", {{"doc", d.desk}, {"name", "gap"}, {"formula", "4"}, {"unit", "length"}})).empty());
  const auto block = addComponent(d.session, d.desk, d.brickPart, at(0.0, 60.0, 30.0));
  const Json spaced = call(d.session, "constraint.add", {{"doc", d.desk}, {"type", "distance"}, {"a", on(d.plate, face("box:1:zmax"))}, {"b", on(block, face("box:1:zmin"))}, {"value", "gap"}});
  INFO(spaced.dump());
  REQUIRE(spaced["status"] == "solved");
  checkVector(d.origin(block), {0.0, 60.0, 14.0});
  const Json clipboard = d.copy({d.plate, block});
  REQUIRE(clipboard["constraints"].size() == 4);

  const auto shelf = newPart(d.session, "shelf");
  const Json elsewhere = d.paste(shelf, clipboard);
  // The Fix of the plate comes; the distance by `gap`, unknown in the shelf, and the two Touch of the brick, not copied, do not.
  CHECK(elsewhere["constraints"].size() == 1);
  CHECK(elsewhere["dropped"].size() == 3);
  const Json here = d.paste(d.desk, clipboard);
  CHECK(here["constraints"].size() == 4);
  CHECK(here["dropped"].empty());
}

TEST_CASE("a constraint to a component whose id Undo gave to another part is left out") {
  Desk d;
  const Json clipboard = d.copy({d.brick});
  for (int step = 0; step < 10 && !d.state().value("components", Json::array()).empty(); ++step) {
    call(d.session, "doc.undo", {{"doc", d.desk}});
  }
  REQUIRE(d.state().value("components", Json::array()).empty());
  // A brick takes the id the plate had: its top face has the same name as the plate's.
  REQUIRE(addComponent(d.session, d.desk, d.brickPart) == d.plate);
  const Json pasted = d.paste(d.desk, clipboard);
  CHECK(pasted["constraints"].empty());
  CHECK(pasted["dropped"].size() == 2);
}

TEST_CASE("components are not cut, copied or pasted in a drawing") {
  Desk d;
  const Json clipboard = d.copy({d.brick});
  const Json created = call(d.session, "drawing.create", {{"part", d.desk}});
  REQUIRE(errorOf(created).empty());
  const auto drawing = created["doc"].get<std::uint32_t>();
  const Json before = stateOf(d.session, drawing);
  CHECK(errorOf(call(d.session, "component.paste", {{"doc", drawing}, {"clipboard", clipboard}})).find("drawing") != std::string::npos);
  const auto master = before["components"][0]["id"].get<std::uint32_t>();
  CHECK(errorOf(call(d.session, "component.copy", {{"doc", drawing}, {"components", ids({master})}})).find("drawing") != std::string::npos);
  CHECK(errorOf(call(d.session, "component.cut", {{"doc", drawing}, {"components", ids({master})}})).find("drawing") != std::string::npos);
  CHECK(stateOf(d.session, drawing) == before);
}

TEST_CASE("1500 components are pasted in a time that grows with the count, and constrained copies cost what their solve costs") {
  Desk d;
  const Json one = d.copy({d.brick});
  // `count` copies of the brick, each with its two Touch to the plate.
  const auto clipboardOf = [&](std::uint32_t count, bool constrained) {
    Json clipboard = one;
    clipboard["components"] = Json::array();
    clipboard["constraints"] = Json::array();
    for (std::uint32_t k = 0; k < count; ++k) {
      const std::uint32_t source = 1000 + k;
      Json component = one["components"][0];
      component["source"] = source;
      component["transform"] = at(0.0, -60.0 + 0.05 * k, 10.0);
      clipboard["components"].push_back(std::move(component));
      for (Json constraint : constrained ? one["constraints"] : Json::array()) {
        for (const char* key : {"a", "b"}) {
          if (constraint[key]["occurrence"][0] == d.brick) {
            constraint[key]["occurrence"][0] = source;
          }
        }
        clipboard["constraints"].push_back(std::move(constraint));
      }
    }
    return clipboard;
  };
  const auto since = [](std::chrono::steady_clock::time_point start) { return std::chrono::duration<double>(std::chrono::steady_clock::now() - start).count(); };
  auto start = std::chrono::steady_clock::now();
  const Json loose = d.paste(d.desk, clipboardOf(1500, false));
  const double many = since(start);
  CHECK(loose["components"].size() == 1500);
  call(d.session, "doc.undo", {{"doc", d.desk}});
  start = std::chrono::steady_clock::now();
  const Json held = d.paste(d.desk, clipboardOf(150, true));
  const double constrained = since(start);
  CHECK(held["constraints"].size() == 300);
  CHECK(held["dropped"].empty());
  // A move of one copy afterwards: what any change of that assembly costs, its solve after the change.
  start = std::chrono::steady_clock::now();
  REQUIRE(errorOf(call(d.session, "component.setTransform", {{"doc", d.desk}, {"component", held["components"][0]["id"]}, {"transform", at(0.0, -60.0, 40.0)}})).empty());
  const double moved = since(start);
  INFO("1500 components pasted in " << many << " s; 150 with 300 constraints in " << constrained << " s, one of them moved in " << moved << " s");
  // 4.9 s, 2.8 s and 2.5 s under the sanitizers on the second machine (decision 148): a constrained paste costs about what the
  // solve after any change of that assembly costs.
  CHECK(many < 30.0);
  CHECK(constrained < 3.0 * moved + 10.0);
}
