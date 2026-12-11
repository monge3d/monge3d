// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <numbers>

#include "assembly_support.hpp"

// Promoted bodies and assembly cuts: bodies of components copied into the assembly in their place, and cut there.

using namespace assembled;

namespace {

constexpr double plate = 40.0 * 20.0 * 10.0;
// A pin of diameter 6 through the 10 mm of a plate.
const double hole = std::numbers::pi * 9.0 * 10.0;

Json bodiesOf(Session& session, std::uint32_t doc) { return call(session, "doc.state", {{"doc", doc}})["bodies"]; }

Json bodyNamed(Session& session, std::uint32_t doc, const std::string& name) {
  for (const Json& body : bodiesOf(session, doc)) {
    if (body["name"] == name) {
      return body;
    }
  }
  return {};
}

double volumeOf(Session& session, std::uint32_t doc) {
  const Json state = call(session, "doc.state", {{"doc", doc}});
  return state.contains("stats") ? state["stats"]["volume"].get<double>() : 0.0;
}

Json featureOf(Session& session, std::uint32_t doc, std::uint32_t id) {
  const Json state = call(session, "doc.state", {{"doc", doc}});
  for (const Json& entry : state["features"]) {
    if (entry["id"] == id) {
      return entry;
    }
  }
  return {};
}

// The bodies of its part each occurrence shows, by path.
std::map<Json, Json> shown(Session& session, std::uint32_t assembly) {
  std::map<Json, Json> found;
  const Json state = stateOf(session, assembly);
  for (const Json& occurrence : state["occurrences"]) {
    found[occurrence["path"]] = occurrence["bodies"];
  }
  return found;
}

// Two plates stacked, crossed by a pin standing in their middle.
struct Stack {
  Session session{"test"};
  std::uint32_t plates = blockPart(session, "plate", 40.0, 20.0, 10.0);
  std::uint32_t pin = cylinderPart(session, "pin", 6.0, 40.0);
  std::uint32_t assembly = newPart(session, "assembly");
  std::uint32_t lower = addComponent(session, assembly, plates);
  std::uint32_t upper = addComponent(session, assembly, plates, at(0.0, 0.0, 10.0));
  std::uint32_t through = addComponent(session, assembly, pin, at(20.0, 10.0, -10.0));

  Json cut(Json params) { return call(session, "feature.add", {{"doc", assembly}, {"type", "assemblyCut"}, {"params", std::move(params)}}); }
};

}  // namespace

TEST_CASE("an assembly cut promotes its targets, cuts them where they are and leaves the parts as they are") {
  Stack s;
  const std::size_t steps = call(s.session, "doc.steps", {{"doc", s.assembly}})["steps"];
  const Json made = s.cut({{"targets", {whole(s.lower), whole(s.upper)}}, {"tools", {whole(s.through)}}});
  INFO(made.dump());
  REQUIRE(made.contains("id"));
  // Two promotions and a link of the pin, then the cut: one step.
  REQUIRE(call(s.session, "doc.steps", {{"doc", s.assembly}})["steps"] == steps + 1);
  const Json bodies = bodiesOf(s.session, s.assembly);
  INFO(bodies.dump());
  // The pin linked to cut is consumed: the assembly holds the two promoted plates.
  REQUIRE(bodies.size() == 2);
  for (const Json& body : bodies) {
    CHECK_THAT(body["stats"]["volume"].get<double>(), WithinAbs(plate - hole, 1e-6));
    CHECK(body["stats"]["faces"] == 7);
    CHECK(body["stats"]["valid"] == true);
  }
  const auto promoted = featureOf(s.session, s.assembly, 1);
  CHECK(promoted["params"]["promote"] == true);
  CHECK(promoted["info"]["link"]["state"] == "upToDate");
  // Each plate is shown by its promoted body, the pin by its component.
  auto seen = shown(s.session, s.assembly);
  CHECK(seen[ids({s.lower})].empty());
  CHECK(seen[ids({s.upper})].empty());
  CHECK(seen[ids({s.through})].size() == 1);
  // The parts are not changed.
  CHECK_THAT(volumeOf(s.session, s.plates), WithinAbs(plate, 1e-6));
  CHECK(bodyNamed(s.session, s.plates, "1")["stats"]["faces"] == 6);
  CHECK_THAT(volumeOf(s.session, s.pin), WithinAbs(std::numbers::pi * 9.0 * 40.0, 1e-6));

  // Undo takes it all away, Redo brings it back.
  call(s.session, "doc.undo", {{"doc", s.assembly}});
  CHECK(bodiesOf(s.session, s.assembly).empty());
  CHECK(shown(s.session, s.assembly)[ids({s.lower})].size() == 1);
  call(s.session, "doc.redo", {{"doc", s.assembly}});
  CHECK_THAT(volumeOf(s.session, s.assembly), WithinAbs(2.0 * (plate - hole), 1e-6));
  CHECK(shown(s.session, s.assembly)[ids({s.lower})].empty());
}

TEST_CASE("a promoted body follows the edits of its part and the moves of its component and of the tool") {
  Stack s;
  REQUIRE(s.cut({{"targets", {whole(s.lower)}}, {"tools", {whole(s.through)}}}).contains("id"));
  CHECK_THAT(volumeOf(s.session, s.assembly), WithinAbs(plate - hole, 1e-6));
  // The plate gets thicker: the promoted body follows, the pin still goes through.
  call(s.session, "feature.update", {{"doc", s.plates}, {"id", 1}, {"params", {{"dx", 40.0}, {"dy", 20.0}, {"dz", 20.0}}}});
  CHECK_THAT(volumeOf(s.session, s.assembly), WithinAbs(2.0 * (plate - hole), 1e-6));
  // The plate moves along X: its hole stays where the pin is, 5 mm from the middle.
  call(s.session, "component.setTransform", {{"doc", s.assembly}, {"component", s.lower}, {"transform", at(5.0, 0.0, 0.0)}});
  const Json body = bodiesOf(s.session, s.assembly)[0];
  CHECK_THAT(body["stats"]["volume"].get<double>(), WithinAbs(2.0 * (plate - hole), 1e-6));
  const double solid = 2.0 * plate * 25.0 - 2.0 * hole * 20.0;
  checkVector(call(s.session, "measure.body", {{"doc", s.assembly}, {"body", body["name"]}})["centroid"], {solid / (2.0 * (plate - hole)), 10.0, 10.0}, 1e-6);
  // The pin moves out of the plate: the cut is refused at replay, in plain words, and the plate shows whole again.
  call(s.session, "component.setTransform", {{"doc", s.assembly}, {"component", s.through}, {"transform", at(100.0, 10.0, -10.0)}});
  const Json cut = featureOf(s.session, s.assembly, 3);
  INFO(cut.dump());
  CHECK(cut["error"].get<std::string>().starts_with("the tools do not cut target body"));
  // Back in it, the cut holds again.
  call(s.session, "component.setTransform", {{"doc", s.assembly}, {"component", s.through}, {"transform", at(20.0, 10.0, -10.0)}});
  CHECK(featureOf(s.session, s.assembly, 3)["error"] == "");
  CHECK_THAT(volumeOf(s.session, s.assembly), WithinAbs(2.0 * (plate - hole), 1e-6));
}

TEST_CASE("Promote Body alone, a second cut on a promoted body, edit and removal of a cut") {
  Stack s;
  // Two components promoted in one step.
  const std::size_t steps = call(s.session, "doc.steps", {{"doc", s.assembly}})["steps"];
  const Json promoted = call(s.session, "feature.add", {{"doc", s.assembly}, {"type", "waveLink"},
                                                         {"params", {{"kind", "body"}, {"promote", true}, {"source", {whole(s.lower), on(s.upper, "1")}}}}});
  INFO(promoted.dump());
  REQUIRE(promoted["ids"].size() == 2);
  CHECK(call(s.session, "doc.steps", {{"doc", s.assembly}})["steps"] == steps + 1);
  CHECK_THAT(volumeOf(s.session, s.assembly), WithinAbs(2.0 * plate, 1e-6));
  CHECK(shown(s.session, s.assembly)[ids({s.upper})].empty());
  // A body promoted twice is refused, and nothing is left behind.
  const Json twice = call(s.session, "feature.add", {{"doc", s.assembly}, {"type", "waveLink"}, {"params", {{"kind", "body"}, {"promote", true}, {"source", whole(s.lower)}}}});
  CHECK(errorOf(twice).find("is promoted already") != std::string::npos);
  CHECK(bodiesOf(s.session, s.assembly).size() == 2);
  // A promotion made from a component as the work part is refused: it belongs to the assembly.
  const Json elsewhere = call(s.session, "feature.add", {{"doc", s.plates}, {"type", "waveLink"},
                                                          {"params", {{"kind", "body"}, {"promote", true}, {"source", whole(s.through)}, {"assembly", s.assembly}, {"from", ids({s.lower})}}}});
  INFO(elsewhere.dump());
  CHECK(errorOf(elsewhere).find("a promoted body is made in") != std::string::npos);

  // A cut given the component reuses its promotion; another given the promoted body cuts it further.
  REQUIRE(s.cut({{"targets", {whole(s.lower)}}, {"tools", {whole(s.through)}}}).contains("id"));
  const std::string lowerBody = std::to_string(promoted["ids"][0].get<std::uint32_t>());
  CHECK(bodiesOf(s.session, s.assembly).size() == 2);
  CHECK_THAT(bodyNamed(s.session, s.assembly, lowerBody)["stats"]["volume"].get<double>(), WithinAbs(plate - hole, 1e-6));
  const Json second = s.cut({{"targets", {lowerBody}}, {"tools", {on(s.upper, "1")}}});
  // The upper plate is promoted already and only touches the lower one: that cut is refused.
  INFO(second.dump());
  INFO(featureOf(s.session, s.assembly, second.value("id", 0U)).dump());
  CHECK(errorOf(second).find("do not cut") != std::string::npos);

  // The cut edited to take the upper plate as a target too: one step, its tool link kept.
  const std::uint32_t cut = 4;
  REQUIRE(featureOf(s.session, s.assembly, cut)["type"] == "assemblyCut");
  const std::size_t before = call(s.session, "doc.steps", {{"doc", s.assembly}})["steps"];
  const Json stored = featureOf(s.session, s.assembly, cut)["params"];
  const Json edited = call(s.session, "feature.update", {{"doc", s.assembly}, {"id", cut},
                                                          {"params", {{"targets", {lowerBody, whole(s.upper)}}, {"tools", stored["tools"]}}}});
  INFO(edited.dump());
  CHECK(call(s.session, "doc.steps", {{"doc", s.assembly}})["steps"] == before + 1);
  CHECK_THAT(volumeOf(s.session, s.assembly), WithinAbs(2.0 * (plate - hole), 1e-6));
  CHECK(bodiesOf(s.session, s.assembly).size() == 2);

  // Removed, the cut takes its tool link with it: the plates show whole, the pin by its component only.
  const std::size_t features = call(s.session, "doc.state", {{"doc", s.assembly}})["features"].size();
  call(s.session, "feature.remove", {{"doc", s.assembly}, {"id", cut}});
  CHECK(call(s.session, "doc.state", {{"doc", s.assembly}})["features"].size() == features - 2);
  CHECK(bodiesOf(s.session, s.assembly).size() == 2);
  CHECK_THAT(volumeOf(s.session, s.assembly), WithinAbs(2.0 * plate, 1e-6));
  call(s.session, "doc.undo", {{"doc", s.assembly}});
  CHECK_THAT(volumeOf(s.session, s.assembly), WithinAbs(2.0 * (plate - hole), 1e-6));
}

TEST_CASE("promoted bodies and cuts survive the save and the opening of an assembly file") {
  Stack s;
  REQUIRE(s.cut({{"targets", {whole(s.lower), whole(s.upper)}}, {"tools", {whole(s.through)}}}).contains("id"));
  const std::string file = call(s.session, "doc.save", {{"doc", s.assembly}})["content"].get<std::string>();
  Session other{"test"};
  const Json loaded = call(other, "doc.load", {{"content", file}});
  INFO(loaded.dump());
  REQUIRE(loaded["problems"].empty());
  const auto assembly = loaded["doc"].get<std::uint32_t>();
  std::uint32_t plates = 0;
  for (const Json& doc : loaded["documents"]) {
    plates = call(other, "doc.state", {{"doc", doc}})["part"]["name"] == "plate" ? doc.get<std::uint32_t>() : plates;
  }
  REQUIRE(plates != 0);
  CHECK_THAT(volumeOf(other, assembly), WithinAbs(2.0 * (plate - hole), 1e-6));
  CHECK_THAT(volumeOf(other, plates), WithinAbs(plate, 1e-6));
  const Json state = stateOf(other, assembly);
  for (const Json& occurrence : state["occurrences"]) {
    if (occurrence["doc"] == plates) {
      CHECK(occurrence["bodies"].empty());
    }
  }
  // The copy still follows its part.
  call(other, "feature.update", {{"doc", plates}, {"id", 1}, {"params", {{"dx", 40.0}, {"dy", 20.0}, {"dz", 20.0}}}});
  CHECK_THAT(volumeOf(other, assembly), WithinAbs(2.0 * 2.0 * (plate - hole), 1e-6));
}

TEST_CASE("a suppressed or removed component takes away its promoted body and its tool, and no tool is left shown") {
  Stack s;
  REQUIRE(s.cut({{"targets", {whole(s.lower)}}, {"tools", {whole(s.through)}}}).contains("id"));
  // A promotion, the link of the pin, the cut.
  REQUIRE(featureOf(s.session, s.assembly, 3)["type"] == "assemblyCut");
  const auto suppress = [&](std::uint32_t component, bool suppressed) {
    REQUIRE(errorOf(call(s.session, "component.update", {{"doc", s.assembly}, {"component", component}, {"suppressed", suppressed}})).empty());
  };
  const double pinVolume = std::numbers::pi * 9.0 * 40.0;
  const auto total = [&] { return call(s.session, "measure.body", {{"doc", s.assembly}, {"assembly", true}})["volume"].get<double>(); };
  // The pin suppressed: the cut has no tool left and does nothing; the plate is whole, no pin is in the assembly.
  suppress(s.through, true);
  CHECK(featureOf(s.session, s.assembly, 3)["error"] == "");
  REQUIRE(bodiesOf(s.session, s.assembly).size() == 1);
  CHECK_THAT(volumeOf(s.session, s.assembly), WithinAbs(plate, 1e-6));
  CHECK_THAT(total(), WithinAbs(2.0 * plate, 1e-6));
  suppress(s.through, false);
  CHECK_THAT(volumeOf(s.session, s.assembly), WithinAbs(plate - hole, 1e-6));
  // The lower plate suppressed: its promoted body goes; the mass is the upper plate and the pin.
  suppress(s.lower, true);
  CHECK(bodiesOf(s.session, s.assembly).empty());
  CHECK_THAT(total(), WithinAbs(plate + pinVolume, 1e-6));
  suppress(s.lower, false);
  CHECK_THAT(volumeOf(s.session, s.assembly), WithinAbs(plate - hole, 1e-6));

  // The pin removed: the cut fails, and the copy of the pin it used is not left in the assembly.
  REQUIRE(errorOf(call(s.session, "component.remove", {{"doc", s.assembly}, {"component", s.through}})).empty());
  CHECK(featureOf(s.session, s.assembly, 3)["error"] != "");
  REQUIRE(bodiesOf(s.session, s.assembly).size() == 1);
  CHECK_THAT(volumeOf(s.session, s.assembly), WithinAbs(plate, 1e-6));
  CHECK_THAT(total(), WithinAbs(2.0 * plate, 1e-6));
  call(s.session, "doc.undo", {{"doc", s.assembly}});
  CHECK_THAT(volumeOf(s.session, s.assembly), WithinAbs(plate - hole, 1e-6));
  // The lower plate removed: its promotion and the cut fail, nothing stays in the assembly.
  REQUIRE(errorOf(call(s.session, "component.remove", {{"doc", s.assembly}, {"component", s.lower}})).empty());
  CHECK(featureOf(s.session, s.assembly, 1)["error"] != "");
  CHECK(bodiesOf(s.session, s.assembly).empty());
  CHECK_THAT(total(), WithinAbs(plate + pinVolume, 1e-6));
}

TEST_CASE("a cut failed, suppressed or rolled back leaves no copy of its tool in the assembly") {
  Stack s;
  REQUIRE(s.cut({{"targets", {whole(s.lower)}}, {"tools", {whole(s.through)}}}).contains("id"));
  const double pinVolume = std::numbers::pi * 9.0 * 40.0;
  const auto total = [&] { return call(s.session, "measure.body", {{"doc", s.assembly}, {"assembly", true}})["volume"].get<double>(); };
  CHECK_THAT(total(), WithinAbs(2.0 * plate - hole + pinVolume, 1e-6));
  call(s.session, "feature.suppress", {{"doc", s.assembly}, {"id", 3}, {"suppressed", true}});
  CHECK(bodiesOf(s.session, s.assembly).size() == 1);
  CHECK_THAT(total(), WithinAbs(2.0 * plate + pinVolume, 1e-6));
  call(s.session, "feature.suppress", {{"doc", s.assembly}, {"id", 3}, {"suppressed", false}});
  call(s.session, "feature.makeCurrent", {{"doc", s.assembly}, {"id", 2}});
  CHECK(bodiesOf(s.session, s.assembly).size() == 1);
  CHECK_THAT(total(), WithinAbs(2.0 * plate + pinVolume, 1e-6));
  call(s.session, "feature.makeCurrent", {{"doc", s.assembly}, {"id", 0}});
  CHECK_THAT(total(), WithinAbs(2.0 * plate - hole + pinVolume, 1e-6));
  // The pin moved out of the plate: the cut fails, and only the promoted plate is in the assembly.
  call(s.session, "component.setTransform", {{"doc", s.assembly}, {"component", s.through}, {"transform", at(100.0, 10.0, -10.0)}});
  CHECK(featureOf(s.session, s.assembly, 3)["error"] != "");
  CHECK(bodiesOf(s.session, s.assembly).size() == 1);
  CHECK_THAT(total(), WithinAbs(2.0 * plate + pinVolume, 1e-6));
}

TEST_CASE("a component of several bodies is promoted by the names it shows, and a body added later stays its own") {
  Session session{"test"};
  const auto twin = blockPart(session, "twin", 10.0, 10.0, 10.0);
  REQUIRE(call(session, "feature.add", {{"doc", twin}, {"type", "block"}, {"params", {{"origin", {20.0, 0.0, 0.0}}, {"dx", 10.0}, {"dy", 10.0}, {"dz", 5.0}}}})["id"] == 2);
  REQUIRE(bodiesOf(session, twin).size() == 2);
  const auto assembly = newPart(session, "assembly");
  const auto component = addComponent(session, assembly, twin);
  const Json made = call(session, "feature.add", {{"doc", assembly}, {"type", "waveLink"}, {"params", {{"kind", "body"}, {"promote", true}, {"source", whole(component)}}}});
  INFO(made.dump());
  REQUIRE(made.contains("id"));
  const auto id = made["id"].get<std::uint32_t>();
  CHECK(featureOf(session, assembly, id)["params"]["link"]["ref"] == Json({"1", "2"}));
  CHECK_THAT(volumeOf(session, assembly), WithinAbs(1500.0, 1e-6));
  CHECK(shown(session, assembly)[ids({component})].empty());
  // A third body in the part: it is shown by the component, the promoted bodies keep their names.
  REQUIRE(call(session, "feature.add", {{"doc", twin}, {"type", "block"}, {"params", {{"origin", {40.0, 0.0, 0.0}}, {"dx", 2.0}, {"dy", 2.0}, {"dz", 2.0}}}})["id"] == 3);
  REQUIRE(bodiesOf(session, assembly).size() == 2);
  CHECK_THAT(bodyNamed(session, assembly, std::to_string(id) + ":1")["stats"]["volume"].get<double>(), WithinAbs(1000.0, 1e-6));
  CHECK_THAT(bodyNamed(session, assembly, std::to_string(id) + ":2")["stats"]["volume"].get<double>(), WithinAbs(500.0, 1e-6));
  CHECK(shown(session, assembly)[ids({component})].size() == 1);
  CHECK_THAT(call(session, "measure.body", {{"doc", assembly}, {"occurrence", ids({component})}})["volume"].get<double>(), WithinAbs(1508.0, 1e-6));
}

TEST_CASE("a promotion made in a subassembly stands for its component seen from the assembly above") {
  Session session{"test"};
  const auto plates = blockPart(session, "plate", 40.0, 20.0, 10.0);
  const auto sub = newPart(session, "sub");
  const auto inner = addComponent(session, sub, plates);
  REQUIRE(call(session, "feature.add", {{"doc", sub}, {"type", "waveLink"}, {"params", {{"kind", "body"}, {"promote", true}, {"source", whole(inner)}}}}).contains("id"));
  const auto top = newPart(session, "top");
  const auto held = addComponent(session, top, sub, at(100.0, 0.0, 0.0));
  auto seen = shown(session, top);
  CHECK(seen[ids({held})].size() == 1);
  CHECK(seen[ids({held, inner})].empty());
  const Json measured = call(session, "measure.body", {{"doc", top}, {"occurrence", ids({held, inner})}});
  INFO(measured.dump());
  CHECK_THAT(measured["volume"].get<double>(), WithinAbs(plate, 1e-6));
  checkVector(measured["centroid"], {120.0, 10.0, 5.0}, 1e-6);
}

TEST_CASE("a promoted body is measured, checked for interference and drawn with its component") {
  Stack s;
  REQUIRE(call(s.session, "feature.add", {{"doc", s.assembly}, {"type", "waveLink"}, {"params", {{"kind", "body"}, {"promote", true}, {"source", whole(s.lower)}}}}).contains("id"));
  CHECK_THAT(call(s.session, "measure.body", {{"doc", s.assembly}, {"occurrence", ids({s.lower})}})["volume"].get<double>(), WithinAbs(plate, 1e-6));
  const Json distance = call(s.session, "measure.distance", {{"doc", s.assembly}, {"a", whole(s.lower)}, {"b", whole(s.upper)}});
  INFO(distance.dump());
  CHECK_THAT(distance["distance"].get<double>(), WithinAbs(0.0, 1e-9));
  const Json found = call(s.session, "assembly.interference", {{"doc", s.assembly}, {"a", whole(s.lower)}, {"b", whole(s.through)}});
  INFO(found.dump());
  CHECK(found["type"] == "hard");
  CHECK_THAT(found["volume"].get<double>(), WithinAbs(hole, 1e-6));
  // Three candidates, the promoted plate counted with its component: the pin crosses both plates, which touch.
  const Json clearance = call(s.session, "assembly.clearance", {{"doc", s.assembly}});
  INFO(clearance.dump());
  CHECK(clearance["candidates"] == 3);
  CHECK(clearance["pairs"].size() == 3);
  for (const Json& pair : clearance["pairs"]) {
    CHECK(pair["a"] != Json::array());
  }
  // A drawing view of the lower plate draws its promoted body.
  const Json created = call(s.session, "drawing.create", {{"part", s.assembly}});
  REQUIRE(errorOf(created).empty());
  const auto drawing = created["doc"].get<std::uint32_t>();
  const Json view = call(s.session, "drawingView.add", {{"doc", drawing}, {"sheet", created["sheet"]}, {"orientation", "top"}, {"origin", {120.0, 180.0}}, {"source", ids({s.lower})}});
  INFO(view.dump());
  REQUIRE(view.contains("id"));
  const Json curves = call(s.session, "drawingView.curves", {{"doc", drawing}, {"id", view["id"]}});
  CHECK(curves["curves"]["visibleSharp"].size() >= 4);
}

TEST_CASE("promoted bodies and cuts are refused with a component as the work part, twice, or on a body that cuts itself") {
  Stack s;
  REQUIRE(errorOf(call(s.session, "assembly.setWorkPart", {{"doc", s.assembly}, {"occurrence", ids({s.lower})}})).empty());
  const Json refused = s.cut({{"targets", {whole(s.upper)}}, {"tools", {whole(s.through)}}});
  CHECK(errorOf(refused).find("belong to the displayed assembly") != std::string::npos);
  const Json promoted = call(s.session, "feature.add", {{"doc", s.assembly}, {"type", "waveLink"}, {"params", {{"kind", "body"}, {"promote", true}, {"source", whole(s.upper)}}}});
  CHECK(errorOf(promoted).find("belong to the displayed assembly") != std::string::npos);
  CHECK(call(s.session, "doc.state", {{"doc", s.plates}})["features"].size() == 1);
  CHECK(call(s.session, "doc.state", {{"doc", s.assembly}})["features"].empty());
  REQUIRE(errorOf(call(s.session, "assembly.setWorkPart", {{"doc", s.assembly}, {"occurrence", Json::array()}})).empty());

  // A body promoted alone, then a cut of the whole component: the promotion serves, none is made twice.
  REQUIRE(call(s.session, "feature.add", {{"doc", s.assembly}, {"type", "waveLink"}, {"params", {{"kind", "body"}, {"promote", true}, {"source", on(s.lower, "1")}}}}).contains("id"));
  REQUIRE(s.cut({{"targets", {whole(s.lower)}}, {"tools", {whole(s.through)}}}).contains("id"));
  CHECK(call(s.session, "doc.state", {{"doc", s.assembly}})["features"].size() == 3);
  CHECK(featureOf(s.session, s.assembly, 3)["params"]["targets"] == Json({"1"}));
  CHECK_THAT(volumeOf(s.session, s.assembly), WithinAbs(plate - hole, 1e-6));
  // A body both a target and a tool, through its component: refused, nothing left behind.
  const Json itself = s.cut({{"targets", {whole(s.upper)}}, {"tools", {on(s.upper, "1")}}});
  CHECK(errorOf(itself).find("both a target and a tool") != std::string::npos);
  CHECK(call(s.session, "doc.state", {{"doc", s.assembly}})["features"].size() == 3);

  // The promotion deleted takes its cut and the link of the pin, in one step.
  const std::size_t steps = call(s.session, "doc.steps", {{"doc", s.assembly}})["steps"];
  const Json removed = call(s.session, "feature.remove", {{"doc", s.assembly}, {"id", 1}});
  INFO(removed.dump());
  CHECK(removed["removed"] == ids({3}));
  CHECK(call(s.session, "doc.state", {{"doc", s.assembly}})["features"].empty());
  CHECK(call(s.session, "doc.steps", {{"doc", s.assembly}})["steps"] == steps + 1);
  call(s.session, "doc.undo", {{"doc", s.assembly}});
  CHECK_THAT(volumeOf(s.session, s.assembly), WithinAbs(plate - hole, 1e-6));
}

TEST_CASE("Make Unique and Replace Component carry the promoted bodies and the tools of their components") {
  Stack s;
  REQUIRE(s.cut({{"targets", {whole(s.lower)}}, {"tools", {whole(s.through)}}}).contains("id"));
  const std::size_t steps = call(s.session, "doc.steps", {{"doc", s.assembly}})["steps"];
  const Json unique = call(s.session, "component.makeUnique", {{"doc", s.assembly}, {"components", ids({s.lower})}, {"name", "plate 2"}});
  INFO(unique.dump());
  REQUIRE(unique.contains("part"));
  CHECK(call(s.session, "doc.steps", {{"doc", s.assembly}})["steps"] == steps + 1);
  CHECK(featureOf(s.session, s.assembly, 1)["params"]["link"]["part"] == unique["part"]);
  CHECK(featureOf(s.session, s.assembly, 1)["info"]["link"]["state"] == "upToDate");
  CHECK_THAT(volumeOf(s.session, s.assembly), WithinAbs(plate - hole, 1e-6));
  // The copy made thicker: the promoted body follows it.
  call(s.session, "feature.update", {{"doc", unique["doc"]}, {"id", 1}, {"params", {{"dx", 40.0}, {"dy", 20.0}, {"dz", 20.0}}}});
  CHECK_THAT(volumeOf(s.session, s.assembly), WithinAbs(2.0 * (plate - hole), 1e-6));
  // The pin replaced by a thinner one: the cut follows the new part.
  const auto thin = cylinderPart(s.session, "thin pin", 4.0, 40.0);
  const Json replaced = call(s.session, "component.replace", {{"doc", s.assembly}, {"components", ids({s.through})}, {"part", thin}});
  INFO(replaced.dump());
  REQUIRE(errorOf(replaced).empty());
  CHECK(featureOf(s.session, s.assembly, 2)["params"]["link"]["part"] == call(s.session, "doc.state", {{"doc", thin}})["part"]["id"]);
  CHECK_THAT(volumeOf(s.session, s.assembly), WithinAbs(2.0 * (plate - std::numbers::pi * 4.0 * 10.0), 1e-6));
}
