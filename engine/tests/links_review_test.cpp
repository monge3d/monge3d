// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <chrono>
#include <numbers>

#include "assembly_support.hpp"

// The work part, WAVE links, component patterns and mirrored components, as
// the review of their first version found them wanting.

using namespace assembled;

namespace {

Json featureOf(Session& session, std::uint32_t doc, std::uint32_t id) {
  const Json state = call(session, "doc.state", {{"doc", doc}});
  for (const Json& entry : state["features"]) {
    if (entry["id"] == id) {
      return entry;
    }
  }
  return {};
}

std::size_t countOf(Session& session, std::uint32_t doc) { return call(session, "doc.state", {{"doc", doc}})["features"].size(); }

double volumeOf(Session& session, std::uint32_t doc) {
  const Json state = call(session, "doc.state", {{"doc", doc}});
  return state.contains("stats") ? state["stats"]["volume"].get<double>() : 0.0;
}

std::array<double, 3> originOf(const Json& matrix) { return {matrix[12].get<double>(), matrix[13].get<double>(), matrix[14].get<double>()}; }

void points(Session& session, std::uint32_t doc, int n) {
  for (int i = 0; i < n; ++i) {
    REQUIRE(call(session, "feature.add", {{"doc", doc}, {"type", "point"}, {"params", {{"type", "coordinates"}, {"at", {double(i), 0.0, 0.0}}}}}).contains("id"));
  }
}

// A plate and an empty part `top` above it, top the work part.
struct InContext {
  Session session{"test"};
  std::uint32_t plate = blockPart(session, "plate", 100.0, 50.0, 10.0);
  std::uint32_t top = newPart(session, "top");
  std::uint32_t assembly = newPart(session, "assembly");
  std::uint32_t c1 = addComponent(session, assembly, plate);
  std::uint32_t c2 = addComponent(session, assembly, top, at(0.0, 0.0, 10.0));
  void work() { REQUIRE(call(session, "assembly.setWorkPart", {{"doc", assembly}, {"occurrence", ids({c2})}}).contains("workPart")); }
  Json sketchParams(const std::string& faceName) const {
    return {{"plane", on(c1, face(faceName))}, {"entities", Json::array()}, {"constraints", Json::array()}};
  }
};

}  // namespace

TEST_CASE("a link made for a feature and the feature are one undo step, however long the history") {
  for (const int prior : {0, 99, 100, 130}) {
    InContext w;
    points(w.session, w.top, prior);
    w.work();
    const std::size_t before = countOf(w.session, w.top);
    REQUIRE(call(w.session, "feature.add", {{"doc", w.assembly}, {"type", "sketch"}, {"params", w.sketchParams("box:1:zmax")}}).contains("id"));
    CHECK(countOf(w.session, w.top) == before + 2);
    REQUIRE(errorOf(call(w.session, "doc.undo", {{"doc", w.top}})).empty());
    INFO("steps before: " << prior);
    CHECK(countOf(w.session, w.top) == before);
    // The step before is still there, and only it.
    if (prior > 0) {
      REQUIRE(errorOf(call(w.session, "doc.undo", {{"doc", w.top}})).empty());
      CHECK(countOf(w.session, w.top) == before - 1);
    }
  }
}

TEST_CASE("a refused feature leaves no link behind, however long the history") {
  for (const int prior : {0, 100}) {
    InContext w;
    points(w.session, w.top, prior);
    w.work();
    const std::size_t before = countOf(w.session, w.top);
    const Json refused = call(w.session, "feature.add", {{"doc", w.assembly}, {"type", "block"},
                                                         {"params", {{"dx", 1.0}, {"dy", 1.0}, {"dz", 0.0}, {"boolean", "unite"}, {"target", on(w.c1, Json())}}}});
    INFO("steps before: " << prior);
    CHECK_FALSE(errorOf(refused).empty());
    CHECK(countOf(w.session, w.top) == before);
  }
}

TEST_CASE("New Component is one undo step of the assembly, however long its history") {
  Session session{"test"};
  const auto assembly = newPart(session, "assembly");
  REQUIRE(call(session, "feature.add", {{"doc", assembly}, {"type", "block"}, {"params", {{"dx", 10.0}, {"dy", 20.0}, {"dz", 30.0}}}}).contains("id"));
  points(session, assembly, 100);
  const std::size_t before = countOf(session, assembly);
  const Json made = call(session, "component.create", {{"doc", assembly}, {"name", "moved"}, {"bodies", {"1"}}, {"origin", "absolute"}});
  REQUIRE(made.contains("id"));
  CHECK(countOf(session, assembly) == before + 1);
  CHECK(stateOf(session, assembly)["components"].size() == 1);
  REQUIRE(errorOf(call(session, "doc.undo", {{"doc", assembly}})).empty());
  CHECK(countOf(session, assembly) == before);
  CHECK(stateOf(session, assembly)["components"].empty());
  CHECK_THAT(volumeOf(session, assembly), WithinAbs(6000.0, 1e-6));
}

TEST_CASE("a constraint on geometry a position dependent link copies is refused, and the holder never drifts") {
  InContext w;
  REQUIRE(errorOf(call(w.session, "constraint.add", {{"doc", w.assembly}, {"type", "fix"}, {"a", whole(w.c1)}})).empty());
  REQUIRE(call(w.session, "feature.add", {{"doc", w.top}, {"type", "waveLink"},
                                          {"params", {{"kind", "face"}, {"assembly", w.assembly}, {"from", ids({w.c2})}, {"source", on(w.c1, face("box:1:zmax"))}}}})
              .contains("id"));
  const Json linked = {{"type", "face"}, {"name", "link:1:box:1:zmax"}, {"body", "1"}};
  const Json refused = call(w.session, "constraint.add",
                            {{"doc", w.assembly}, {"type", "distance"}, {"a", on(w.c1, face("box:1:zmax"))}, {"b", on(w.c2, linked)}, {"value", 20.0}});
  CHECK(errorOf(refused).find("position dependent link") != std::string::npos);
  // A status line, not an explanation.
  CHECK(errorOf(refused).size() < 80);
  CHECK(errorOf(refused).find(';') == std::string::npos);
  const auto z = [&] { return originOf(componentOf(stateOf(w.session, w.assembly), w.c2)["matrix"])[2]; };
  CHECK_THAT(z(), WithinAbs(10.0, 1e-9));

  // Position independent, the copy moves with the part: the constraint holds, the face 20 above the plate.
  REQUIRE(errorOf(call(w.session, "feature.update", {{"doc", w.top}, {"id", 1}, {"params", {{"positionIndependent", true}}}})).empty());
  const Json held = call(w.session, "constraint.add",
                         {{"doc", w.assembly}, {"type", "distance"}, {"a", on(w.c1, face("box:1:zmax"))}, {"b", on(w.c2, linked)}, {"value", 20.0}});
  REQUIRE(held.value("status", "") == "solved");
  CHECK_THAT(z(), WithinAbs(20.0, 1e-6));

  // Position dependent again: the stored constraint cannot hold, and nothing moves on later changes.
  REQUIRE(errorOf(call(w.session, "feature.update", {{"doc", w.top}, {"id", 1}, {"params", {{"positionIndependent", false}}}})).empty());
  const double settled = z();
  for (const char* name : {"plate2", "plate3"}) {
    call(w.session, "doc.rename", {{"doc", w.plate}, {"name", name}});
    CHECK_THAT(z(), WithinAbs(settled, 1e-9));
  }
  const Json status = constraintOf(stateOf(w.session, w.assembly), held["id"].get<std::uint32_t>());
  CHECK(status["status"] == "conflicting");
  CHECK(status["message"].get<std::string>().find("position dependent link") != std::string::npos);
}

TEST_CASE("geometry placed on a linked face cannot be constrained either, the part's own geometry can") {
  InContext w;
  w.work();
  // A point on the linked face of the plate, made in context, and a block of top's own.
  const Json point = call(w.session, "feature.add", {{"doc", w.assembly}, {"type", "point"},
                                                    {"params", {{"type", "onFace"}, {"face", on(w.c1, face("box:1:zmax"))}, {"u", 50.0}, {"v", 50.0}}}});
  REQUIRE(point.contains("id"));
  REQUIRE(errorOf(call(w.session, "component.update", {{"doc", w.assembly}, {"component", w.c2}, {"referenceSet", "entire"}})).empty());
  const Json own = call(w.session, "feature.add", {{"doc", w.assembly}, {"type", "block"},
                                                  {"params", {{"origin", {0.0, 0.0, 20.0}}, {"dx", 5.0}, {"dy", 5.0}, {"dz", 5.0}, {"boolean", "none"}}}});
  REQUIRE(own.contains("id"));
  const std::string box = "box:" + std::to_string(own["id"].get<std::uint32_t>()) + ":zmax";
  const Json allowed = call(w.session, "constraint.add",
                            {{"doc", w.assembly}, {"type", "distance"}, {"a", on(w.c1, face("box:1:zmax"))}, {"b", on(w.c2, face(box))}, {"value", 30.0}});
  CHECK(errorOf(allowed).empty());
  const Json refused = call(w.session, "constraint.add",
                            {{"doc", w.assembly}, {"type", "distance"}, {"a", on(w.c1, face("box:1:zmax"))},
                             {"b", on(w.c2, {{"type", "feature"}, {"id", point["id"]}})}, {"value", 5.0}});
  CHECK(errorOf(refused).find("position dependent link") != std::string::npos);
}

TEST_CASE("a feature edited in context to name geometry of another component again") {
  InContext w;
  w.work();
  const Json sketch = call(w.session, "feature.add", {{"doc", w.assembly}, {"type", "sketch"}, {"params", w.sketchParams("box:1:zmax")}});
  REQUIRE(sketch.contains("id"));
  for (int k = 0; k < 3; ++k) {
    CHECK(errorOf(call(w.session, "feature.update", {{"doc", w.assembly}, {"id", sketch["id"]}, {"params", w.sketchParams("box:1:zmax")}})).empty());
  }
  // The link made for it serves again.
  CHECK(countOf(w.session, w.top) == 2);
  // Another face: a new link, before the sketch, which then uses it.
  REQUIRE(errorOf(call(w.session, "feature.update", {{"doc", w.assembly}, {"id", sketch["id"]}, {"params", w.sketchParams("box:1:zmin")}})).empty());
  const Json features = call(w.session, "doc.state", {{"doc", w.top}})["features"];
  REQUIRE(features.size() == 3);
  CHECK(features[1]["type"] == "waveLink");
  CHECK(features[2]["id"] == sketch["id"]);
  CHECK(featureOf(w.session, w.top, sketch["id"].get<std::uint32_t>())["error"] == "");
  // One undo takes the edit and its link away together.
  REQUIRE(errorOf(call(w.session, "doc.undo", {{"doc", w.top}})).empty());
  CHECK(countOf(w.session, w.top) == 2);
}

TEST_CASE("Make Unique or removal of the component a link was made through leaves the original part whole") {
  for (const std::string how : {"makeUnique", "remove"}) {
    Session session{"test"};
    const auto a = blockPart(session, "a", 10.0, 10.0, 10.0);
    const auto b = newPart(session, "b");
    const auto assembly = newPart(session, "assembly");
    const auto c1 = addComponent(session, assembly, a);
    const auto c2 = addComponent(session, assembly, b, at(50.0, 0.0, 0.0));
    addComponent(session, assembly, b, at(100.0, 0.0, 0.0));
    REQUIRE(call(session, "feature.add", {{"doc", b}, {"type", "waveLink"}, {"params", {{"kind", "body"}, {"assembly", assembly}, {"from", ids({c2})}, {"source", whole(c1)}}}})
                .contains("id"));
    INFO(how);
    if (how == "makeUnique") {
      const Json unique = call(session, "component.makeUnique", {{"doc", assembly}, {"component", c2}, {"name", "b2"}});
      REQUIRE(unique.contains("doc"));
      const auto copy = unique["doc"].get<std::uint32_t>();
      CHECK(featureOf(session, copy, 1)["info"]["link"]["state"] == "upToDate");
      CHECK_THAT(volumeOf(session, copy), WithinAbs(1000.0, 1e-6));
    } else {
      REQUIRE(errorOf(call(session, "component.remove", {{"doc", assembly}, {"component", c2}})).empty());
    }
    const Json original = featureOf(session, b, 1);
    CHECK(original["error"] == "");
    CHECK(original["info"]["link"]["state"] == "notLoaded");
    CHECK(original["info"]["link"]["message"].get<std::string>().find("keeps what it copied last") != std::string::npos);
    CHECK_THAT(volumeOf(session, b), WithinAbs(1000.0, 1e-6));
  }
}

TEST_CASE("a whole component of several bodies used from the work part") {
  Session session{"test"};
  const auto a = blockPart(session, "a", 10.0, 10.0, 10.0);
  REQUIRE(call(session, "feature.add", {{"doc", a}, {"type", "block"}, {"params", {{"origin", {20.0, 0.0, 0.0}}, {"dx", 10.0}, {"dy", 10.0}, {"dz", 10.0}, {"boolean", "none"}}}})
              .contains("id"));
  const auto b = blockPart(session, "b", 40.0, 10.0, 20.0);
  const auto assembly = newPart(session, "assembly");
  const auto c1 = addComponent(session, assembly, a);
  const auto c2 = addComponent(session, assembly, b);
  call(session, "assembly.setWorkPart", {{"doc", assembly}, {"occurrence", ids({c2})}});
  // A target is one body: refused in plain words, before any link is made.
  const Json target = call(session, "feature.add", {{"doc", assembly}, {"type", "block"},
                                                   {"params", {{"origin", {0.0, 0.0, 9.0}}, {"dx", 30.0}, {"dy", 10.0}, {"dz", 2.0}, {"boolean", "subtract"}, {"target", whole(c1)}}}});
  CHECK(errorOf(target).find("has 2 bodies") != std::string::npos);
  CHECK(countOf(session, b) == 1);
  // A list of bodies takes them all.
  const Json cut = call(session, "feature.add", {{"doc", assembly}, {"type", "subtract"}, {"params", {{"target", "1"}, {"tools", Json::array({whole(c1)})}}}});
  INFO(cut.dump());
  REQUIRE(cut.contains("id"));
  CHECK(featureOf(session, b, cut["id"].get<std::uint32_t>())["error"] == "");
  CHECK_THAT(volumeOf(session, b), WithinAbs(8000.0 - 2000.0, 1e-6));
}

TEST_CASE("a chain of links longer than the rounds of a refresh settles at once, whatever order the parts were made in") {
  Session session{"test"};
  std::vector<std::uint32_t> parts(7);
  for (int k = 6; k >= 1; --k) {
    parts[k] = newPart(session, "p" + std::to_string(k));
  }
  REQUIRE(call(session, "feature.add", {{"doc", parts[1]}, {"type", "block"}, {"params", {{"dx", 10.0}, {"dy", 10.0}, {"dz", 10.0}}}}).contains("id"));
  const auto assembly = newPart(session, "assembly");
  std::vector<std::uint32_t> components(7);
  for (int k = 1; k <= 6; ++k) {
    components[k] = addComponent(session, assembly, parts[k]);
  }
  for (int k = 2; k <= 6; ++k) {
    REQUIRE(call(session, "feature.add", {{"doc", parts[k]}, {"type", "waveLink"},
                                          {"params", {{"kind", "body"}, {"assembly", assembly}, {"from", ids({components[k]})}, {"source", whole(components[k - 1])}}}})
                .contains("id"));
  }
  CHECK_THAT(volumeOf(session, parts[6]), WithinAbs(1000.0, 1e-6));
  REQUIRE(errorOf(call(session, "feature.update", {{"doc", parts[1]}, {"id", 1}, {"params", {{"dx", 10.0}, {"dy", 10.0}, {"dz", 20.0}}}})).empty());
  for (int k = 2; k <= 6; ++k) {
    INFO("p" << k);
    CHECK_THAT(volumeOf(session, parts[k]), WithinAbs(2000.0, 1e-6));
  }
}

TEST_CASE("New Component checks its reference set") {
  Session session{"test"};
  const auto assembly = newPart(session, "assembly");
  CHECK(errorOf(call(session, "component.create", {{"doc", assembly}, {"name", "x"}, {"referenceSet", "bogus"}})).find("reference set") != std::string::npos);
  CHECK(stateOf(session, assembly)["components"].empty());
  const Json made = call(session, "component.create", {{"doc", assembly}, {"name", "y"}, {"referenceSet", "entirePart"}});
  REQUIRE(made.contains("id"));
  CHECK(componentOf(stateOf(session, assembly), made["id"].get<std::uint32_t>())["referenceSet"] == "entire");
}

TEST_CASE("the search for a symmetry is bounded, and mirrored parts fill the mirror image") {
  Session session{"test"};
  const auto holes = blockPart(session, "holes", 200.0, 200.0, 10.0);
  REQUIRE(call(session, "feature.add", {{"doc", holes}, {"type", "cylinder"}, {"params", {{"point", {10.0, 10.0, 0.0}}, {"diameter", 4.0}, {"height", 10.0}, {"boolean", "subtract"}}}})
              .contains("id"));
  REQUIRE(errorOf(call(session, "feature.add", {{"doc", holes}, {"type", "pattern"},
                                                {"params", {{"features", {2}}, {"layout", "linear"},
                                                            {"direction1", {{"direction", {{"type", "datum"}, {"name", "X"}}}, {"count", 10}, {"pitch", 20.0}}},
                                                            {"direction2", {{"direction", {{"type", "datum"}, {"name", "Y"}}}, {"count", 10}, {"pitch", 20.0}}}}}}))
              .empty());
  // An L, symmetric about its middle plane only.
  const auto bracket = blockPart(session, "bracket", 40.0, 10.0, 10.0);
  REQUIRE(call(session, "feature.add", {{"doc", bracket}, {"type", "block"}, {"params", {{"origin", {0.0, 10.0, 0.0}}, {"dx", 10.0}, {"dy", 20.0}, {"dz", 10.0}, {"boolean", "unite"}}}})
              .contains("id"));
  const auto assembly = newPart(session, "assembly");
  const auto plate = addComponent(session, assembly, holes);
  const auto ell = addComponent(session, assembly, bracket, at(0.0, 300.0, 0.0));
  const Json yz = {{"type", "frame"}, {"frame", {{"origin", {300.0, 0.0, 0.0}}, {"x", {0.0, 1.0, 0.0}}, {"y", {0.0, 0.0, 1.0}}, {"normal", {1.0, 0.0, 0.0}}}}};
  for (const auto component : {plate, ell}) {
    const auto start = std::chrono::steady_clock::now();
    const Json mirrored = call(session, "assembly.mirror", {{"doc", assembly}, {"components", ids({component})}, {"plane", yz}});
    const double seconds = std::chrono::duration<double>(std::chrono::steady_clock::now() - start).count();
    INFO(mirrored.dump().substr(0, 300) << " in " << seconds << " s");
    REQUIRE(mirrored.contains("components"));
    const std::string type = mirrored["components"][0]["type"];
    // Before the search was bounded the plate alone took 9.4 s in an optimised build.
    CHECK(seconds < 12.0);
    CHECK((type == "reuse" || type == "associative"));
    const Json a = call(session, "measure.body", {{"doc", assembly}, {"occurrence", ids({component})}});
    const Json b = call(session, "measure.body", {{"doc", assembly}, {"occurrence", ids({mirrored["components"][0]["component"].get<std::uint32_t>()})}});
    CHECK_THAT(b["volume"].get<double>(), WithinAbs(a["volume"].get<double>(), 1e-6 * a["volume"].get<double>()));
    checkVector(b["centroid"], {600.0 - a["centroid"][0].get<double>(), a["centroid"][1].get<double>(), a["centroid"][2].get<double>()}, 1e-6);
  }
}

TEST_CASE("a component shown Empty keeps its constraints, waiting, and stays where it is") {
  Session session{"test"};
  const auto plate = blockPart(session, "plate", 100.0, 50.0, 10.0);
  const auto brick = blockPart(session, "brick", 10.0, 10.0, 10.0);
  const auto assembly = newPart(session, "assembly");
  const auto c1 = addComponent(session, assembly, plate);
  const auto c2 = addComponent(session, assembly, brick, at(0.0, 0.0, 30.0));
  REQUIRE(errorOf(call(session, "constraint.add", {{"doc", assembly}, {"type", "fix"}, {"a", whole(c1)}})).empty());
  const Json touch = call(session, "constraint.add", {{"doc", assembly}, {"type", "touchAlign"}, {"a", on(c2, face("box:1:zmin"))}, {"b", on(c1, face("box:1:zmax"))}});
  REQUIRE(touch.value("status", "") == "solved");
  const auto id = touch["id"].get<std::uint32_t>();
  const Json before = componentOf(stateOf(session, assembly), c2)["transform"];
  REQUIRE(errorOf(call(session, "component.update", {{"doc", assembly}, {"component", c2}, {"referenceSet", "empty"}})).empty());
  Json state = stateOf(session, assembly);
  CHECK(constraintOf(state, id)["status"] == "inactive");
  CHECK(constraintOf(state, id)["message"].get<std::string>().find("Empty reference set") != std::string::npos);
  CHECK(componentOf(state, c2)["transform"] == before);
  CHECK(state["constraints"].size() == 2);
  // Shown again, the constraint holds again.
  REQUIRE(errorOf(call(session, "component.update", {{"doc", assembly}, {"component", c2}, {"referenceSet", "model"}})).empty());
  state = stateOf(session, assembly);
  CHECK(constraintOf(state, id)["status"] == "solved");
  CHECK_THAT(originOf(componentOf(state, c2)["matrix"])[2], WithinAbs(10.0, 1e-6));
}

TEST_CASE("instances of a component pattern keep their ids when the count goes down and up again") {
  Session session{"test"};
  const auto bolt = cylinderPart(session, "bolt", 5.0, 20.0);
  const auto assembly = newPart(session, "assembly");
  const auto seed = addComponent(session, assembly, bolt);
  const auto row = [&](int count) {
    return Json{{"direction", {1.0, 0.0, 0.0}}, {"count", count}, {"pitch", 10.0}};
  };
  const Json made = call(session, "componentPattern.add", {{"doc", assembly}, {"seed", seed}, {"layout", "linear"}, {"direction1", row(3)}});
  REQUIRE(made.contains("components"));
  const Json fewer = call(session, "componentPattern.update", {{"doc", assembly}, {"id", made["id"]}, {"direction1", row(2)}});
  CHECK(fewer["components"] == Json::array({made["components"][0]}));
  const Json again = call(session, "componentPattern.update", {{"doc", assembly}, {"id", made["id"]}, {"direction1", row(3)}});
  CHECK(again["components"] == made["components"]);
  const Json fourth = call(session, "componentPattern.update", {{"doc", assembly}, {"id", made["id"]}, {"direction1", row(4)}});
  REQUIRE(fourth["components"].size() == 3);
  CHECK(fourth["components"][2].get<std::uint32_t>() > made["components"][1].get<std::uint32_t>());
}

TEST_CASE("a work part that is gone is told by the state and refuses the next call") {
  Session session{"test"};
  const auto bolt = cylinderPart(session, "bolt", 5.0, 20.0);
  const auto assembly = newPart(session, "assembly");
  const auto seed = addComponent(session, assembly, bolt);
  const Json row = call(session, "componentPattern.add", {{"doc", assembly}, {"seed", seed}, {"layout", "linear"},
                                                         {"direction1", {{"direction", {1.0, 0.0, 0.0}}, {"count", 3}, {"pitch", 10.0}}}});
  const auto last = row["components"][1].get<std::uint32_t>();
  REQUIRE(call(session, "assembly.setWorkPart", {{"doc", assembly}, {"occurrence", ids({last})}}).contains("workPart"));
  call(session, "componentPattern.update", {{"doc", assembly}, {"id", row["id"]}, {"direction1", {{"direction", {1.0, 0.0, 0.0}}, {"count", 2}, {"pitch", 10.0}}}});
  Json work = stateOf(session, assembly)["workPart"];
  CHECK(work["occurrence"].empty());
  CHECK(work["lost"] == ids({last}));
  // Read twice, still told.
  CHECK(stateOf(session, assembly)["workPart"]["lost"] == ids({last}));
  const Json refused = call(session, "feature.add", {{"doc", assembly}, {"type", "point"}, {"params", {{"type", "coordinates"}, {"at", {0.0, 0.0, 0.0}}}}});
  CHECK(errorOf(refused).find("no longer shown") != std::string::npos);
  CHECK(countOf(session, assembly) == 0);
  work = stateOf(session, assembly)["workPart"];
  CHECK_FALSE(work.contains("lost"));
  CHECK(call(session, "feature.add", {{"doc", assembly}, {"type", "point"}, {"params", {{"type", "coordinates"}, {"at", {0.0, 0.0, 0.0}}}}}).contains("id"));
}

TEST_CASE("components, constraints and patterns go to the work part when it is a subassembly") {
  Session session{"test"};
  const auto plate = blockPart(session, "plate", 100.0, 50.0, 10.0);
  const auto brick = blockPart(session, "brick", 10.0, 10.0, 10.0);
  const auto sub = newPart(session, "sub");
  const auto s1 = addComponent(session, sub, plate);
  const auto s2 = addComponent(session, sub, brick, at(0.0, 0.0, 30.0));
  const auto top = newPart(session, "top");
  const auto other = addComponent(session, top, brick, at(500.0, 0.0, 0.0));
  const auto held = addComponent(session, top, sub, at(0.0, 100.0, 0.0));
  REQUIRE(call(session, "assembly.setWorkPart", {{"doc", top}, {"occurrence", ids({held})}}).contains("workPart"));

  // Paths are those of the displayed assembly; the constraint is the subassembly's, between its own components.
  const Json fix = call(session, "constraint.add", {{"doc", top}, {"type", "fix"}, {"a", {{"occurrence", ids({held, s1})}}}});
  CHECK(fix["assembly"] == sub);
  const Json touch = call(session, "constraint.add", {{"doc", top}, {"type", "touchAlign"},
                                                     {"a", {{"occurrence", ids({held, s2})}, {"ref", face("box:1:zmin")}}},
                                                     {"b", {{"occurrence", ids({held, s1})}, {"ref", face("box:1:zmax")}}}});
  INFO(touch.dump());
  CHECK(touch.value("status", "") == "solved");
  CHECK(stateOf(session, sub)["constraints"].size() == 2);
  CHECK(stateOf(session, top)["constraints"].empty());
  CHECK_THAT(originOf(componentOf(stateOf(session, sub), s2)["matrix"])[2], WithinAbs(10.0, 1e-6));
  // What is outside the work part is refused, in plain words.
  const Json outside = call(session, "constraint.add", {{"doc", top}, {"type", "touchAlign"},
                                                       {"a", {{"occurrence", ids({other})}, {"ref", face("box:1:zmin")}}},
                                                       {"b", {{"occurrence", ids({held, s1})}, {"ref", face("box:1:zmax")}}}});
  CHECK(errorOf(outside).find("the work part is") != std::string::npos);

  // A component added, and a pattern of one of its components, are the subassembly's.
  const Json added = call(session, "component.add", {{"doc", top}, {"part", brick}, {"transform", at(50.0, 0.0, 10.0)}});
  REQUIRE(added.contains("id"));
  CHECK(added["assembly"] == sub);
  CHECK(stateOf(session, sub)["components"].size() == 3);
  CHECK(stateOf(session, top)["components"].size() == 2);
  const Json pattern = call(session, "componentPattern.add", {{"doc", top}, {"seed", ids({held, added["id"].get<std::uint32_t>()})}, {"layout", "linear"},
                                                             {"direction1", {{"direction", {1.0, 0.0, 0.0}}, {"count", 2}, {"pitch", 20.0}}}});
  INFO(pattern.dump());
  REQUIRE(pattern.contains("components"));
  CHECK(stateOf(session, sub)["patterns"].size() == 1);
  const Json state = stateOf(session, sub);
  CHECK_THAT(originOf(componentOf(state, pattern["components"][0].get<std::uint32_t>())["matrix"])[0], WithinAbs(70.0, 1e-9));
}

TEST_CASE("a copy made by New Component has no source to follow, said in plain words") {
  Session session{"test"};
  const auto assembly = newPart(session, "assembly");
  REQUIRE(call(session, "feature.add", {{"doc", assembly}, {"type", "block"}, {"params", {{"dx", 10.0}, {"dy", 10.0}, {"dz", 10.0}}}}).contains("id"));
  const Json made = call(session, "component.create", {{"doc", assembly}, {"name", "moved"}, {"bodies", {"1"}}});
  REQUIRE(made.contains("doc"));
  const auto part = made["doc"].get<std::uint32_t>();
  const Json refused = call(session, "feature.update", {{"doc", part}, {"id", made["features"][0]}, {"params", {{"associative", true}}}});
  CHECK(errorOf(refused).find("no source to follow") != std::string::npos);
  CHECK_THAT(volumeOf(session, part), WithinAbs(1000.0, 1e-6));
}

TEST_CASE("a reference pattern follows an instance of another pattern in the same solve") {
  Session session{"test"};
  const auto casing = blockPart(session, "casing", 100.0, 20.0, 10.0);
  REQUIRE(call(session, "feature.add", {{"doc", casing}, {"type", "cylinder"}, {"params", {{"point", {10.0, 10.0, 0.0}}, {"diameter", 5.0}, {"height", 10.0}, {"boolean", "subtract"}}}})
              .contains("id"));
  REQUIRE(call(session, "feature.add", {{"doc", casing}, {"type", "pattern"},
                                        {"params", {{"features", {2}}, {"layout", "linear"},
                                                    {"direction1", {{"direction", {{"type", "datum"}, {"name", "X"}}}, {"count", 3}, {"pitch", 30.0}}}}}})
              .contains("id"));
  const auto bolt = cylinderPart(session, "bolt", 5.0, 20.0);
  const auto assembly = newPart(session, "assembly");
  const auto casingSeed = addComponent(session, assembly, casing);
  const Json casings = call(session, "componentPattern.add", {{"doc", assembly}, {"seed", casingSeed}, {"layout", "linear"},
                                                              {"direction1", {{"direction", {0.0, 1.0, 0.0}}, {"count", 2}, {"pitch", 50.0}}}});
  REQUIRE(casings.contains("components"));
  const auto second = casings["components"][0].get<std::uint32_t>();
  const auto seed = addComponent(session, assembly, bolt, at(10.0, 60.0, 0.0));
  const Json bolts = call(session, "componentPattern.add", {{"doc", assembly}, {"seed", seed}, {"layout", "reference"}, {"reference", {{"occurrence", ids({second})}, {"feature", 3}}}});
  REQUIRE(bolts.contains("components"));
  // Only the casings move: the bolts follow the second casing in the same call, without an error on the way.
  REQUIRE(call(session, "componentPattern.update", {{"doc", assembly}, {"id", casings["id"]}, {"direction1", {{"direction", {0.0, 1.0, 0.0}}, {"count", 2}, {"pitch", 150.0}}}})
              .contains("components"));
  const Json state = stateOf(session, assembly);
  CHECK(state["patterns"][1]["error"] == "");
  // The seed bolt is where it was, 100 short of the moved holes: its instances keep that offset from them.
  checkVector(Json(originOf(componentOf(state, state["patterns"][1]["components"][0].get<std::uint32_t>())["matrix"])), {40.0, 60.0, 0.0});
}

TEST_CASE("a position independent mirrored link reads its plane in the coordinates of its source") {
  Session session{"test"};
  const auto a = blockPart(session, "a", 10.0, 10.0, 10.0);
  const auto b = newPart(session, "b");
  const auto assembly = newPart(session, "assembly");
  const auto c1 = addComponent(session, assembly, a, at(50.0, 0.0, 0.0));
  const auto c2 = addComponent(session, assembly, b);
  const Json plane = {{"type", "frame"}, {"frame", {{"origin", {100.0, 0.0, 0.0}}, {"x", {0.0, 1.0, 0.0}}, {"y", {0.0, 0.0, 1.0}}, {"normal", {1.0, 0.0, 0.0}}}}};
  REQUIRE(call(session, "feature.add", {{"doc", b}, {"type", "waveLink"},
                                        {"params", {{"kind", "mirrorBody"}, {"positionIndependent", true}, {"assembly", assembly}, {"from", ids({c2})}, {"source", whole(c1)}, {"plane", plane}}}})
              .contains("id"));
  // The plane x = 100 of the assembly is x = 50 of the source: the image runs from 90 to 100 there.
  const Json body = call(session, "measure.body", {{"doc", b}});
  checkVector(body["centroid"], {95.0, 5.0, 5.0}, 1e-6);
}

TEST_CASE("a feature of the work part stopped on a face of another component follows that component when it moves") {
  Session session{"test"};
  const std::uint32_t plate = blockPart(session, "plate", 60.0, 40.0, 10.0);
  const std::uint32_t pin = blockPart(session, "pin", 10.0, 10.0, 30.0);
  const std::uint32_t assembly = newPart(session, "assembly");
  const std::uint32_t c1 = addComponent(session, assembly, plate);
  const std::uint32_t c2 = addComponent(session, assembly, pin, at(25.0, 15.0, 30.0));
  REQUIRE(call(session, "assembly.setWorkPart", {{"doc", assembly}, {"occurrence", ids({c2})}}).contains("workPart"));
  const Json sketch = {{"plane", {{"type", "datum"}, {"name", "XY"}}},
                       {"entities", {{{"id", 1}, {"type", "point"}, {"x", 5.0}, {"y", 5.0}}, {{"id", 10}, {"type", "circle"}, {"center", 1}, {"radius", 3.0}}}},
                       {"constraints", Json::array()}};
  const Json drawn = call(session, "feature.add", {{"doc", assembly}, {"type", "sketch"}, {"params", sketch}});
  REQUIRE(drawn.contains("id"));
  const Json extrude = call(session, "feature.add", {{"doc", assembly}, {"type", "extrude"},
                                                     {"params", {{"sketch", drawn["id"]}, {"direction", "reversed"}, {"boolean", "unite"}, {"target", "1"},
                                                                 {"end", {{"type", "untilSelected"}, {"face", on(c1, face("box:1:zmax"))}}}}}});
  INFO(extrude.dump());
  REQUIRE(extrude.contains("id"));
  // 10 x 10 x 30, and a cylinder 6 across from the pin down to the plate, 20 below it.
  CHECK_THAT(volumeOf(session, pin), WithinAbs(3000.0 + 9.0 * std::numbers::pi * 20.0, 1e-6));

  // The plate 5 lower: the cylinder 25 long, and the pin where it was.
  const auto start = std::chrono::steady_clock::now();
  const Json moved = call(session, "component.move", {{"doc", assembly}, {"components", ids({c1})},
                                                      {"motion", {{"type", "distance"}, {"vector", {0.0, 0.0, -1.0}}, {"distance", 5.0}}}});
  INFO(moved.dump());
  REQUIRE(moved.contains("components"));
  CHECK(std::chrono::steady_clock::now() - start < std::chrono::seconds(10));
  CHECK_THAT(volumeOf(session, pin), WithinAbs(3000.0 + 9.0 * std::numbers::pi * 25.0, 1e-6));
  CHECK(featureOf(session, pin, extrude["id"].get<std::uint32_t>())["error"] == "");
  CHECK(componentOf(stateOf(session, assembly), c2)["transform"]["origin"] == Json::array({25.0, 15.0, 30.0}));

  // And back by Undo of the assembly.
  REQUIRE(errorOf(call(session, "doc.undo", {{"doc", assembly}})).empty());
  CHECK_THAT(volumeOf(session, pin), WithinAbs(3000.0 + 9.0 * std::numbers::pi * 20.0, 1e-6));
}
