// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <algorithm>
#include <cmath>
#include <vector>
#include "assembly_support.hpp"

using namespace assembled;

namespace {

constexpr double steel = 7.83064e-6;

// Turned a quarter about Z, then moved.
Json quarterTurnAt(double x, double y, double z) { return {{"origin", {x, y, z}}, {"x", {0.0, 1.0, 0.0}}, {"y", {-1.0, 0.0, 0.0}}}; }

struct Wall {
  Session session{"test"};
  std::uint32_t brick = blockPart(session, "brick", 10.0, 20.0, 30.0);
  std::uint32_t wall = newPart(session, "wall");
  std::uint32_t first = addComponent(session, wall, brick);
  std::uint32_t second = addComponent(session, wall, brick, at(50.0, 0.0, 0.0));
  std::uint32_t third = addComponent(session, wall, brick, quarterTurnAt(0.0, 100.0, 0.0));
};

}  // namespace

TEST_CASE("an assembly shows the same part as many times as it has components of it") {
  Wall w;
  CHECK(w.first == 1);
  CHECK(w.third == 3);
  const Json state = stateOf(w.session, w.wall);
  INFO(state.dump(1));
  CHECK(state["counts"] == Json{{"components", 3}, {"occurrences", 3}, {"parts", 2}, {"unloaded", 0}, {"suppressed", 0}});
  // The assembly itself comes first, then one occurrence for each component; ids run over them.
  REQUIRE(state["occurrences"].size() == 4);
  CHECK(state["occurrences"][0]["path"] == Json::array());
  CHECK(state["occurrences"][0]["faceCount"] == 0);
  CHECK(state["occurrences"][2]["path"] == ids({2}));
  CHECK(state["occurrences"][2]["doc"] == w.brick);
  CHECK(state["occurrences"][2]["matrix"] == Json{1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 50.0, 0.0, 0.0, 1.0});
  CHECK(state["occurrences"][3]["matrix"] == Json{0.0, 1.0, 0.0, 0.0, -1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 100.0, 0.0, 1.0});
  CHECK(state["occurrences"][1]["faceBase"] == 0);
  CHECK(state["occurrences"][2]["faceBase"] == 6);
  CHECK(state["occurrences"][3]["faceBase"] == 12);
  CHECK(state["occurrences"][3]["edgeBase"] == 24);
  CHECK(state["occurrences"][3]["vertexBase"] == 16);
  CHECK(state["occurrences"][3]["faceCount"] == 6);
  // One entry for each part to tessellate, whatever the number of its occurrences.
  Json bricks;
  for (const Json& part : state["parts"]) {
    if (part["doc"] == w.brick) {
      bricks = part;
    }
  }
  CHECK(bricks["occurrences"] == 3);
  CHECK(bricks["bodies"] == 1);
  CHECK(bricks["name"] == "brick");
  const Json component = componentOf(state, 2);
  CHECK(component["name"] == "brick");
  CHECK(component["loaded"] == true);
  CHECK(component["referenceSet"] == "model");
  CHECK(component["position"] == "unconstrained");
  CHECK(component["dof"]["count"] == 6);
  checkVector(component["transform"]["origin"], {50.0, 0.0, 0.0});

  // The state of the document carries the same tree; a part without components carries none.
  const Json document = call(w.session, "doc.state", {{"doc", w.wall}});
  CHECK(document["assembly"]["counts"]["components"] == 3);
  CHECK(document["part"]["name"] == "wall");
  const Json part = call(w.session, "doc.state", {{"doc", w.brick}});
  CHECK_FALSE(part.contains("assembly"));
  CHECK(part["part"]["id"] == component["part"]);
  CHECK(part["stats"]["faces"] == 6);
  // The part is meshed once; the assembly has no body of its own.
  CHECK(meshFaces(w.session, w.brick, protocol::Target::Solid) == 6);
  CHECK(meshFaces(w.session, w.wall, protocol::Target::Solid) == -1);
}

TEST_CASE("components are added, changed and removed, and each change is undone and redone") {
  Wall w;
  CHECK(call(w.session, "doc.undo", {{"doc", w.wall}}).empty());
  CHECK(stateOf(w.session, w.wall)["counts"]["components"] == 2);
  CHECK(call(w.session, "doc.redo", {{"doc", w.wall}}).empty());
  CHECK(stateOf(w.session, w.wall)["counts"]["components"] == 3);

  CHECK(errorOf(call(w.session, "component.rename", {{"doc", w.wall}, {"component", 2}, {"name", "corner brick"}})).empty());
  CHECK(errorOf(call(w.session, "component.update", {{"doc", w.wall}, {"component", 2}, {"visible", false}, {"referenceSet", "entire"}})).empty());
  Json state = stateOf(w.session, w.wall);
  CHECK(componentOf(state, 2)["name"] == "corner brick");
  CHECK(state["occurrences"][2]["visible"] == false);
  CHECK(state["occurrences"][2]["referenceSet"] == "entire");
  CHECK(errorOf(call(w.session, "component.update", {{"doc", w.wall}, {"component", 2}, {"referenceSet", "some"}})).find("model, entire or empty") !=
        std::string::npos);

  // A suppressed component stays in the tree and is no longer an occurrence; the ids of those after it move up.
  call(w.session, "component.update", {{"doc", w.wall}, {"component", 2}, {"suppressed", true}});
  state = stateOf(w.session, w.wall);
  CHECK(state["counts"]["suppressed"] == 1);
  REQUIRE(state["occurrences"].size() == 3);
  CHECK(state["occurrences"][2]["path"] == ids({3}));
  CHECK(state["occurrences"][2]["faceBase"] == 6);
  CHECK(componentOf(state, 2)["position"] == "suppressed");
  call(w.session, "doc.undo", {{"doc", w.wall}});
  CHECK(stateOf(w.session, w.wall)["occurrences"].size() == 4);

  CHECK(call(w.session, "component.remove", {{"doc", w.wall}, {"component", 1}})["constraints"] == Json::array());
  state = stateOf(w.session, w.wall);
  CHECK(state["counts"]["components"] == 2);
  CHECK(componentOf(state, 1).is_null());
  // An id is never used again.
  CHECK(addComponent(w.session, w.wall, w.brick) == 4);
  CHECK(errorOf(call(w.session, "component.remove", {{"doc", w.wall}, {"component", 1}})) == "unknown component 1");
  CHECK(errorOf(call(w.session, "component.add", {{"doc", w.wall}, {"part", w.brick}, {"transform", {{"x", {2.0, 0.0, 0.0}}}}})).find("rigid") !=
        std::string::npos);
}

TEST_CASE("a component is moved by a distance, an angle, from point to point, by a delta and from system to system") {
  Wall w;
  const auto move = [&](std::uint32_t component, Json motion) {
    const Json moved = call(w.session, "component.move", {{"doc", w.wall}, {"component", component}, {"motion", std::move(motion)}});
    INFO(moved.dump());
    REQUIRE(moved.contains("components"));
    return moved["components"][0]["transform"];
  };
  checkVector(move(1, {{"type", "distance"}, {"vector", {0.0, 0.0, 2.0}}, {"distance", 5.0}})["origin"], {0.0, 0.0, 5.0});
  // Along the normal of a face of another component, which is turned a quarter: its xmax looks along +Y.
  checkVector(move(1, {{"type", "distance"}, {"vector", on(3, face("box:1:xmax"))}, {"distance", 4.0}})["origin"], {0.0, 4.0, 5.0});
  checkVector(move(1, {{"type", "delta"}, {"delta", {1.0, -4.0, -5.0}}})["origin"], {1.0, 0.0, 0.0});

  Json turned = move(2, {{"type", "angle"}, {"axis", {{"point", {0.0, 0.0, 0.0}}, {"direction", {0.0, 0.0, 1.0}}}}, {"angle", 90.0}});
  checkVector(turned["origin"], {0.0, 50.0, 0.0});
  checkVector(turned["x"], {0.0, 1.0, 0.0});
  checkVector(turned["y"], {-1.0, 0.0, 0.0});
  // About a straight edge of the component itself: the edge stays where it is.
  const std::string edge = edgeBetween(w.session, w.brick, "box:1:xmin", "box:1:ymin");
  turned = move(2, {{"type", "angle"}, {"axis", on(2, {{"type", "edge"}, {"name", edge}})}, {"angle", -90.0}});
  checkVector(turned["origin"], {0.0, 50.0, 0.0});
  // Which way the edge runs decides which way the quarter turns.
  CHECK_THAT(std::abs(turned["x"][0].get<double>()), WithinAbs(1.0, 1e-9));

  // From a corner of the third brick to a point given by its coordinates.
  const Json vertices = call(w.session, "doc.vertices", {{"doc", w.brick}})["vertices"];
  Json corner;
  for (const Json& vertex : vertices) {
    if (vertex["position"] == Json{10.0, 20.0, 30.0}) {
      corner = {{"type", "vertex"}, {"name", vertex["name"]}};
    }
  }
  REQUIRE(!corner.is_null());
  // That corner is at (-20, 110, 30) in the assembly.
  checkVector(call(w.session, "measure.distance", {{"doc", w.wall}, {"a", on(3, corner)}, {"b", {{"type", "point"}, {"at", {0.0, 0.0, 0.0}}}}})["pointA"],
              {-20.0, 110.0, 30.0});
  checkVector(move(3, {{"type", "pointToPoint"}, {"from", on(3, corner)}, {"to", {0.0, 0.0, 0.0}}})["origin"], {20.0, -10.0, -30.0});

  const Json placed = move(3, {{"type", "csysToCsys"},
                               {"from", {{"origin", {20.0, -10.0, -30.0}}, {"x", {0.0, 1.0, 0.0}}, {"y", {-1.0, 0.0, 0.0}}}},
                               {"to", {{"origin", {7.0, 8.0, 9.0}}, {"x", {1.0, 0.0, 0.0}}, {"y", {0.0, 0.0, 1.0}}, {"z", {0.0, -1.0, 0.0}}}}});
  checkVector(placed["origin"], {7.0, 8.0, 9.0});
  checkVector(placed["y"], {0.0, 0.0, 1.0});

  const Json set = call(w.session, "component.setTransform", {{"doc", w.wall}, {"component", 3}, {"transform", at(1.0, 2.0, 3.0)}});
  checkVector(set["components"][0]["transform"]["origin"], {1.0, 2.0, 3.0});
  CHECK(set["components"][0]["matrix"][12] == 1.0);
  call(w.session, "doc.undo", {{"doc", w.wall}});
  checkVector(componentOf(stateOf(w.session, w.wall), 3)["transform"]["origin"], {7.0, 8.0, 9.0});
  call(w.session, "doc.redo", {{"doc", w.wall}});
  checkVector(componentOf(stateOf(w.session, w.wall), 3)["transform"]["origin"], {1.0, 2.0, 3.0});

  // Several at once, and what cannot be read is refused in plain words.
  const Json both = call(w.session, "component.move", {{"doc", w.wall}, {"components", {1, 2}}, {"motion", {{"type", "delta"}, {"delta", {0.0, 0.0, 1.0}}}}});
  CHECK(both["components"].size() == 2);
  checkVector(both["components"][1]["transform"]["origin"], {0.0, 50.0, 1.0});
  CHECK(errorOf(call(w.session, "component.move", {{"doc", w.wall}, {"component", 1}, {"motion", {{"type", "spiral"}}}})).find("unknown motion") !=
        std::string::npos);
  CHECK(errorOf(call(w.session, "component.move",
                     {{"doc", w.wall}, {"component", 1}, {"motion", {{"type", "distance"}, {"vector", on(3, corner)}, {"distance", 1.0}}}}))
            .find("must be a direction") != std::string::npos);
}

TEST_CASE("an edit of a part reaches every assembly that shows it") {
  Wall w;
  const Json gap = {{"doc", w.wall}, {"a", on(1, face("box:1:xmax"))}, {"b", on(2, face("box:1:xmin"))}};
  CHECK_THAT(call(w.session, "measure.distance", gap)["distance"].get<double>(), WithinAbs(40.0, 1e-9));
  const auto revision = [&] {
    const Json state = stateOf(w.session, w.wall);
    for (const Json& part : state["parts"]) {
      if (part["doc"] == w.brick) {
        return part["revision"].get<std::uint64_t>();
      }
    }
    return std::uint64_t{0};
  };
  const auto before = revision();
  CHECK(errorOf(call(w.session, "feature.update", {{"doc", w.brick}, {"id", 1}, {"params", {{"dx", 16.0}, {"dy", 20.0}, {"dz", 30.0}}}})).empty());
  // The reference is by name: it designates the same face of the part as it is now, in every occurrence.
  CHECK_THAT(call(w.session, "measure.distance", gap)["distance"].get<double>(), WithinAbs(34.0, 1e-9));
  CHECK(revision() > before);
  call(w.session, "doc.undo", {{"doc", w.brick}});
  CHECK_THAT(call(w.session, "measure.distance", gap)["distance"].get<double>(), WithinAbs(40.0, 1e-9));
}

TEST_CASE("an assembly cannot hold itself, directly or through its components") {
  Wall w;
  CHECK(errorOf(call(w.session, "component.add", {{"doc", w.wall}, {"part", w.wall}})) == "a part cannot be a component of itself");
  CHECK(errorOf(call(w.session, "component.add", {{"doc", w.brick}, {"part", w.wall}})) ==
        "wall cannot be a component of brick: it holds brick itself, directly or through its own components");
  const auto house = newPart(w.session, "house");
  addComponent(w.session, house, w.wall);
  CHECK(errorOf(call(w.session, "component.add", {{"doc", w.brick}, {"part", house}})).find("house cannot be a component of brick") !=
        std::string::npos);
  CHECK(errorOf(call(w.session, "component.replace", {{"doc", w.wall}, {"component", 1}, {"part", house}})).find("cannot be a component of wall") !=
        std::string::npos);
  // Nothing was added by the calls refused.
  CHECK(call(w.session, "doc.state", {{"doc", w.brick}}).contains("assembly") == false);
  CHECK(stateOf(w.session, w.wall)["counts"]["components"] == 3);
}

TEST_CASE("an assembly of assemblies shows every part where the chain of components puts it") {
  Wall w;
  const auto house = newPart(w.session, "house");
  const auto low = addComponent(w.session, house, w.wall, at(0.0, 0.0, 1000.0));
  const auto turned = addComponent(w.session, house, w.wall, quarterTurnAt(0.0, 0.0, 0.0));
  const Json state = stateOf(w.session, house);
  INFO(state.dump(1));
  CHECK(state["counts"]["components"] == 2);
  CHECK(state["counts"]["occurrences"] == 8);
  // The house, then each wall followed by its three bricks.
  REQUIRE(state["occurrences"].size() == 9);
  CHECK(state["occurrences"][3]["path"] == ids({low, 2}));
  CHECK(state["occurrences"][3]["matrix"][12] == 50.0);
  CHECK(state["occurrences"][3]["matrix"][14] == 1000.0);
  CHECK(state["occurrences"][7]["path"] == ids({turned, 2}));
  // The second brick of the wall is at x = 50 in the wall, which is turned a quarter: y = 50 in the house.
  checkVector({state["occurrences"][7]["matrix"][12], state["occurrences"][7]["matrix"][13], state["occurrences"][7]["matrix"][14]}, {0.0, 50.0, 0.0});
  CHECK(componentOf(state, low)["children"].size() == 3);
  CHECK(componentOf(state, low)["children"][1]["path"] == ids({low, 2}));
  // 3 bricks of 6 faces in each wall.
  CHECK(state["occurrences"][7]["faceBase"] == 24);

  const Json across = call(w.session, "measure.distance",
                           {{"doc", house}, {"a", {{"occurrence", ids({low, 1})}, {"ref", face("box:1:zmin")}}}, {"b", {{"occurrence", ids({turned, 1})}, {"ref", face("box:1:zmax")}}}});
  CHECK_THAT(across["distance"].get<double>(), WithinAbs(970.0, 1e-9));
  // Moving a brick in the wall moves it in both walls of the house.
  call(w.session, "component.move", {{"doc", w.wall}, {"component", 2}, {"motion", {{"type", "delta"}, {"delta", {5.0, 0.0, 0.0}}}}});
  CHECK(stateOf(w.session, house)["occurrences"][3]["matrix"][12] == 55.0);
  CHECK_THAT(stateOf(w.session, house)["occurrences"][7]["matrix"][13].get<double>(), WithinAbs(55.0, 1e-12));
}

TEST_CASE("a component is made from the content of a file or as a new part, replaced, and made unique") {
  Wall w;
  const std::string file = call(w.session, "doc.save", {{"doc", w.brick}})["content"].get<std::string>();
  const Json fromFile = call(w.session, "component.add", {{"doc", w.wall}, {"part", {{"content", file}, {"name", "brick from a file"}}}});
  INFO(fromFile.dump());
  REQUIRE(fromFile.contains("doc"));
  // The file is a copy of a part the session already has: it is another part.
  CHECK(fromFile["doc"] != w.brick);
  CHECK(fromFile["part"] != componentOf(stateOf(w.session, w.wall), 1)["part"]);
  CHECK(componentOf(stateOf(w.session, w.wall), 4)["name"] == "brick from a file");
  CHECK(errorOf(call(w.session, "component.add", {{"doc", w.wall}, {"part", {{"content", "{\"format\": \"other\"}"}}}})).find("not a part file") !=
        std::string::npos);

  const Json made = call(w.session, "component.add", {{"doc", w.wall}, {"part", {{"new", true}, {"name", "lintel"}}}, {"transform", at(0.0, 0.0, 30.0)}});
  REQUIRE(made.contains("doc"));
  const auto lintel = made["doc"].get<std::uint32_t>();
  CHECK(componentOf(stateOf(w.session, w.wall), 5)["bodies"] == 0);
  CHECK(call(w.session, "doc.state", {{"doc", lintel}})["canUndo"] == false);
  call(w.session, "feature.add", {{"doc", lintel}, {"type", "block"}, {"params", {{"dx", 60.0}, {"dy", 20.0}, {"dz", 5.0}}}});
  Json state = stateOf(w.session, w.wall);
  CHECK(componentOf(state, 5)["bodies"] == 1);
  CHECK(state["occurrences"][5]["faceCount"] == 6);

  // Made unique, the second brick has a part of its own that can change alone.
  const Json unique = call(w.session, "component.makeUnique", {{"doc", w.wall}, {"component", 2}, {"name", "long brick"}});
  REQUIRE(unique.contains("doc"));
  const auto longBrick = unique["doc"].get<std::uint32_t>();
  call(w.session, "feature.update", {{"doc", longBrick}, {"id", 1}, {"params", {{"dx", 25.0}, {"dy", 20.0}, {"dz", 30.0}}}});
  CHECK_THAT(call(w.session, "doc.state", {{"doc", w.brick}})["stats"]["volume"].get<double>(), WithinAbs(6000.0, 1e-6));
  CHECK_THAT(call(w.session, "doc.state", {{"doc", longBrick}})["stats"]["volume"].get<double>(), WithinAbs(15000.0, 1e-6));
  state = stateOf(w.session, w.wall);
  CHECK(componentOf(state, 2)["doc"] == longBrick);
  CHECK(componentOf(state, 2)["name"] == "long brick");
  CHECK(componentOf(state, 1)["doc"] == w.brick);

  // Replaced, a component keeps its id and its place.
  const auto post = cylinderPart(w.session, "post", 10.0, 30.0);
  const Json replaced = call(w.session, "component.replace", {{"doc", w.wall}, {"component", 3}, {"part", post}});
  INFO(replaced.dump());
  CHECK(replaced["replaced"] == ids({3}));
  CHECK(replaced["lost"] == Json::array());
  state = stateOf(w.session, w.wall);
  CHECK(componentOf(state, 3)["doc"] == post);
  CHECK(componentOf(state, 3)["name"] == "post");
  checkVector(componentOf(state, 3)["transform"]["origin"], {0.0, 100.0, 0.0});
  CHECK(state["occurrences"][3]["faceCount"] == 3);
  call(w.session, "doc.undo", {{"doc", w.wall}});
  CHECK(componentOf(stateOf(w.session, w.wall), 3)["doc"] == w.brick);
}

TEST_CASE("an assembly is saved with its parts in one file and opened again, alone or in the session") {
  Wall w;
  const auto house = newPart(w.session, "house");
  addComponent(w.session, house, w.wall, at(0.0, 0.0, 5.0));
  addComponent(w.session, house, w.brick, at(200.0, 0.0, 0.0));
  const Json saved = call(w.session, "doc.save", {{"doc", house}});
  CHECK(saved["parts"] == 3);
  CHECK(saved["missing"] == Json::array());
  const Json file = Json::parse(saved["content"].get<std::string>());
  CHECK(file["format"] == "monge3d-assembly");
  CHECK(file["parts"][0]["name"] == "house");
  // The part alone, on request: what a part without components always gives.
  CHECK(Json::parse(call(w.session, "doc.save", {{"doc", house}, {"alone", true}})["content"].get<std::string>())["format"] == "monge3d-part");
  CHECK(Json::parse(call(w.session, "doc.save", {{"doc", w.brick}})["content"].get<std::string>())["format"] == "monge3d-part");
  const Json original = stateOf(w.session, house);

  // In another session the parts keep their identities.
  Session other("test");
  const Json opened = call(other, "doc.load", {{"content", saved["content"]}});
  INFO(opened.dump());
  REQUIRE(opened.contains("doc"));
  CHECK(opened["documents"].size() == 3);
  const Json reopened = stateOf(other, opened["doc"].get<std::uint32_t>());
  CHECK(reopened["counts"] == original["counts"]);
  REQUIRE(reopened["occurrences"].size() == original["occurrences"].size());
  for (std::size_t k = 0; k < original["occurrences"].size(); ++k) {
    CHECK(reopened["occurrences"][k]["path"] == original["occurrences"][k]["path"]);
    CHECK(reopened["occurrences"][k]["matrix"] == original["occurrences"][k]["matrix"]);
    CHECK(reopened["occurrences"][k]["part"] == original["occurrences"][k]["part"]);
    CHECK(reopened["occurrences"][k]["faceBase"] == original["occurrences"][k]["faceBase"]);
  }
  CHECK(call(other, "doc.state", {{"doc", opened["doc"]}})["part"]["name"] == "house");

  // In the session it was saved from, the file is a second copy: its parts are other parts, tied together like the first.
  const Json again = call(w.session, "doc.load", {{"content", saved["content"]}});
  REQUIRE(again.contains("doc"));
  const Json copy = stateOf(w.session, again["doc"].get<std::uint32_t>());
  CHECK(copy["counts"] == original["counts"]);
  CHECK(copy["occurrences"][2]["part"] != original["occurrences"][2]["part"]);
  CHECK(copy["occurrences"][2]["doc"] != original["occurrences"][2]["doc"]);
  CHECK(copy["occurrences"][2]["doc"] == copy["occurrences"][5]["doc"]);
  CHECK(copy["occurrences"][2]["matrix"] == original["occurrences"][2]["matrix"]);

  // A part file written before parts had an identity still opens, and gets one.
  Json old = Json::parse(call(w.session, "doc.save", {{"doc", w.brick}})["content"].get<std::string>());
  old.erase("id");
  old.erase("name");
  const Json fromOld = call(other, "doc.load", {{"content", old.dump()}});
  REQUIRE(fromOld.contains("doc"));
  const Json oldState = call(other, "doc.state", {{"doc", fromOld["doc"]}});
  CHECK(oldState["stats"]["faces"] == 6);
  CHECK(oldState["part"]["id"].get<std::string>().size() == 32);

  CHECK(errorOf(call(other, "doc.load", {{"content", "{\"format\": \"monge3d-assembly\", \"version\": 1, \"parts\": []}"}})).find("not an assembly file") !=
        std::string::npos);
  Json twice = file;
  twice["parts"].push_back(twice["parts"][1]);
  CHECK(errorOf(call(other, "doc.load", {{"content", twice.dump()}})) == "the assembly file holds the same part twice");
}

TEST_CASE("a session is saved and restored with its assemblies, and a part that is closed leaves its components unloaded") {
  Wall w;
  const Json original = stateOf(w.session, w.wall);
  const Json saved = call(w.session, "session.save", {{"history", true}});
  Session other("test");
  CHECK(call(other, "session.restore", saved)["documents"].size() == 2);
  const Json restored = stateOf(other, w.wall);
  CHECK(restored["occurrences"] == original["occurrences"]);
  CHECK(restored["components"] == original["components"]);
  // The history of the assembly came with it.
  call(other, "doc.undo", {{"doc", w.wall}});
  CHECK(stateOf(other, w.wall)["counts"]["components"] == 2);
  Json twice = saved;
  twice["documents"].push_back(twice["documents"][0]);
  twice["documents"].back()["doc"] = 9;
  CHECK(errorOf(call(other, "session.restore", twice)) == "two documents of the session to restore are the same part");

  CHECK(call(w.session, "doc.close", {{"doc", w.brick}}) == Json{{"closed", true}});
  const Json state = stateOf(w.session, w.wall);
  CHECK(state["counts"]["unloaded"] == 3);
  CHECK(state["occurrences"].size() == 1);
  CHECK(componentOf(state, 2)["loaded"] == false);
  CHECK(componentOf(state, 2)["doc"] == 0);
  CHECK(componentOf(state, 2)["partName"] == "brick");
  CHECK(errorOf(call(w.session, "measure.distance", {{"doc", w.wall}, {"a", on(1, face("box:1:xmax"))}, {"b", on(2, face("box:1:xmin"))}})) ==
        "the part of component brick is not loaded");
  // Saved without it, the assembly says which part is missing and opens with the component unloaded.
  const Json partial = call(w.session, "doc.save", {{"doc", w.wall}});
  CHECK(partial["missing"].size() == 1);
  CHECK(errorOf(call(w.session, "doc.state", {{"doc", w.brick}})) == "unknown document " + std::to_string(w.brick));
}

TEST_CASE("geometry of an occurrence is designated by its component path and a reference inside its part") {
  Wall w;
  const Json names = call(w.session, "doc.names", {{"doc", w.brick}});
  // Face 3 of the second brick has the id 6 + 3 in the assembly.
  const Json picked = call(w.session, "assembly.pick", {{"doc", w.wall}, {"type", "face"}, {"id", 9}});
  INFO(picked.dump());
  CHECK(picked["occurrence"] == ids({2}));
  CHECK(picked["doc"] == w.brick);
  CHECK(picked["id"] == 3);
  CHECK(picked["ref"] == Json{{"type", "face"}, {"name", names["faces"][2]}});
  const Json edge = call(w.session, "assembly.pick", {{"doc", w.wall}, {"type", "edge"}, {"id", 24 + 12}});
  CHECK(edge["occurrence"] == ids({3}));
  CHECK(edge["ref"]["name"] == names["edges"][11]);
  CHECK(errorOf(call(w.session, "assembly.pick", {{"doc", w.wall}, {"type", "face"}, {"id", 19}})) == "unknown face 19 of the assembly");

  // A reference given by an id inside the part comes back by name.
  const Json persistent = call(w.session, "assembly.reference", {{"doc", w.wall}, {"reference", on(3, {{"type", "vertex"}, {"id", 1}})}})["reference"];
  CHECK(persistent == Json{{"occurrence", ids({3})}, {"ref", {{"type", "vertex"}, {"name", names["vertices"][0]}}}});
  CHECK(errorOf(call(w.session, "assembly.reference", {{"doc", w.wall}, {"reference", on(7, face("box:1:xmax"))}})) ==
        "component 7 no longer exists in the assembly");
  CHECK(errorOf(call(w.session, "assembly.reference", {{"doc", w.wall}, {"reference", on(3, face("box:1:top"))}})).find("box:1:top") !=
        std::string::npos);

  // Measures across occurrences are in the coordinates of the assembly.
  const Json distance = call(w.session, "measure.distance", {{"doc", w.wall}, {"a", on(1, face("box:1:xmax"))}, {"b", on(2, face("box:1:xmin"))}});
  CHECK_THAT(distance["distance"].get<double>(), WithinAbs(40.0, 1e-9));
  CHECK_THAT(distance["pointA"][0].get<double>(), WithinAbs(10.0, 1e-9));
  CHECK_THAT(distance["pointB"][0].get<double>(), WithinAbs(50.0, 1e-9));
  // The same face by its id in the assembly and by its name in its component.
  const Json byId = call(w.session, "measure.distance", {{"doc", w.wall}, {"a", {{"type", "face"}, {"assemblyId", 9}}}, {"b", on(2, picked["ref"])}});
  INFO(byId.dump());
  CHECK_THAT(byId["distance"].get<double>(), WithinAbs(0.0, 1e-9));
  // The third brick is turned a quarter: its xmax looks along +Y, at y = 110.
  CHECK_THAT(call(w.session, "measure.angle", {{"doc", w.wall}, {"a", on(1, face("box:1:xmax"))}, {"b", on(3, face("box:1:xmax"))}})["angle"].get<double>(),
             WithinAbs(90.0, 1e-9));
  CHECK_THAT(call(w.session, "measure.angle", {{"doc", w.wall}, {"a", on(1, face("box:1:ymax"))}, {"b", on(3, face("box:1:xmin"))}})["angle"].get<double>(),
             WithinAbs(180.0, 1e-9));
  CHECK_THAT(call(w.session, "measure.distance", {{"doc", w.wall}, {"a", on(1, face("box:1:ymax"))}, {"b", on(3, face("box:1:xmin"))}})["distance"].get<double>(),
             WithinAbs(80.0, 1e-9));
  // Between two components taken whole: the nearest points of their bodies.
  const Json apart = call(w.session, "measure.distance", {{"doc", w.wall}, {"a", whole(1)}, {"b", whole(3)}});
  CHECK_THAT(apart["distance"].get<double>(), WithinAbs(80.0, 1e-9));
  CHECK(errorOf(call(w.session, "measure.distance", {{"doc", w.wall}, {"a", whole(1)}, {"b", on(3, face("box:1:xmin"))}})).find("between two components") !=
        std::string::npos);
  // What does not depend on where the component is, is measured in its part.
  CHECK_THAT(call(w.session, "measure.area", {{"doc", w.wall}, {"entity", on(3, face("box:1:zmax"))}})["area"].get<double>(), WithinAbs(200.0, 1e-9));

  // Model shows the bodies only: a datum of the component needs Entire Part.
  const Json datum = {{"doc", w.wall}, {"a", on(2, {{"type", "datum"}, {"name", "YZ"}})}, {"b", on(1, face("box:1:xmax"))}};
  CHECK(errorOf(call(w.session, "measure.distance", datum)).find("Model reference set") != std::string::npos);
  call(w.session, "component.update", {{"doc", w.wall}, {"component", 2}, {"referenceSet", "entire"}});
  CHECK_THAT(call(w.session, "measure.distance", datum)["distance"].get<double>(), WithinAbs(40.0, 1e-9));
  call(w.session, "component.update", {{"doc", w.wall}, {"component", 2}, {"referenceSet", "empty"}});
  CHECK(errorOf(call(w.session, "measure.distance", datum)).find("Empty reference set") != std::string::npos);
  call(w.session, "component.update", {{"doc", w.wall}, {"component", 2}, {"suppressed", true}});
  CHECK(errorOf(call(w.session, "measure.distance", datum)) == "component brick is suppressed");
}

TEST_CASE("mass, centre and inertia are those of the bodies where their components put them") {
  Wall w;
  const double mass = 6000.0 * steel;
  // One brick, turned a quarter about Z and moved to y = 100: its 10 runs along Y, its 20 along -X.
  const Json one = call(w.session, "measure.body", {{"doc", w.wall}, {"occurrence", ids({3})}});
  INFO(one.dump());
  CHECK(one["bodies"] == 1);
  CHECK_THAT(one["mass"].get<double>(), WithinAbs(mass, 1e-12));
  checkVector(one["centroid"], {-10.0, 105.0, 15.0});
  CHECK_THAT(one["inertia"][0][0].get<double>(), WithinAbs(mass * (10.0 * 10.0 + 30.0 * 30.0) / 12.0, 1e-9));
  CHECK_THAT(one["inertia"][1][1].get<double>(), WithinAbs(mass * (20.0 * 20.0 + 30.0 * 30.0) / 12.0, 1e-9));
  CHECK_THAT(one["inertia"][2][2].get<double>(), WithinAbs(mass * (10.0 * 10.0 + 20.0 * 20.0) / 12.0, 1e-9));

  // The first two bricks, 50 apart along X: the whole assembly once the third is suppressed.
  call(w.session, "component.update", {{"doc", w.wall}, {"component", 3}, {"suppressed", true}});
  const Json all = call(w.session, "measure.body", {{"doc", w.wall}, {"assembly", true}});
  INFO(all.dump());
  CHECK(all["kind"] == "assembly");
  CHECK(all["bodies"] == 2);
  CHECK_THAT(all["volume"].get<double>(), WithinAbs(12000.0, 1e-6));
  CHECK_THAT(all["area"].get<double>(), WithinAbs(4400.0, 1e-6));
  CHECK_THAT(all["mass"].get<double>(), WithinAbs(2.0 * mass, 1e-12));
  checkVector(all["centroid"], {30.0, 10.0, 15.0});
  const double ixx = 2.0 * mass * (20.0 * 20.0 + 30.0 * 30.0) / 12.0;
  const double iyy = 2.0 * mass * ((10.0 * 10.0 + 30.0 * 30.0) / 12.0 + 25.0 * 25.0);
  const double izz = 2.0 * mass * ((10.0 * 10.0 + 20.0 * 20.0) / 12.0 + 25.0 * 25.0);
  CHECK_THAT(all["inertia"][0][0].get<double>(), WithinAbs(ixx, 1e-9));
  CHECK_THAT(all["inertia"][1][1].get<double>(), WithinAbs(iyy, 1e-9));
  CHECK_THAT(all["inertia"][2][2].get<double>(), WithinAbs(izz, 1e-9));
  CHECK_THAT(all["inertia"][0][1].get<double>(), WithinAbs(0.0, 1e-9));
  CHECK_THAT(all["principalMoments"][0].get<double>(), WithinAbs(ixx, 1e-9));
  CHECK_THAT(all["principalMoments"][1].get<double>(), WithinAbs(izz, 1e-9));
  CHECK_THAT(all["principalMoments"][2].get<double>(), WithinAbs(iyy, 1e-9));
  CHECK_THAT(std::abs(all["principalAxes"][0][0].get<double>()), WithinAbs(1.0, 1e-9));
  CHECK_THAT(all["radiiOfGyration"][0].get<double>(), WithinAbs(std::sqrt(ixx / (2.0 * mass)), 1e-9));
  CHECK_THAT(all["inertiaAtOrigin"][0][0].get<double>(), WithinAbs(ixx + 2.0 * mass * (10.0 * 10.0 + 15.0 * 15.0), 1e-9));
  CHECK_THAT(all["inertiaAtOrigin"][0][1].get<double>(), WithinAbs(-2.0 * mass * 30.0 * 10.0, 1e-9));

  // Each body with its own density, unless one is given for all.
  call(w.session, "body.setAttributes", {{"doc", w.brick}, {"body", "1"}, {"attributes", {{"density", 2.7e-6}}}});
  CHECK_THAT(call(w.session, "measure.body", {{"doc", w.wall}, {"assembly", true}})["mass"].get<double>(), WithinAbs(12000.0 * 2.7e-6, 1e-12));
  CHECK_THAT(call(w.session, "measure.body", {{"doc", w.wall}, {"occurrence", ids({2})}, {"density", 1e-6}})["mass"].get<double>(), WithinAbs(0.006, 1e-12));
  // The measure of a body of a plain part is what it was.
  CHECK_THAT(call(w.session, "measure.body", {{"doc", w.brick}})["mass"].get<double>(), WithinAbs(6000.0 * 2.7e-6, 1e-12));
  const auto empty = newPart(w.session, "empty");
  addComponent(w.session, empty, newPart(w.session, "nothing"));
  CHECK(errorOf(call(w.session, "measure.body", {{"doc", empty}, {"assembly", true}})) == "there is no body to measure");
}

TEST_CASE("interference between two components is a volume in common, a contact or a clearance") {
  Wall w;
  const auto place = [&](double x, double y) {
    call(w.session, "component.setTransform", {{"doc", w.wall}, {"component", 2}, {"transform", at(x, y, 0.0)}});
  };
  const Json pair = {{"doc", w.wall}, {"a", whole(1)}, {"b", whole(2)}};
  Json found = call(w.session, "assembly.interference", pair);
  INFO(found.dump());
  CHECK(found["type"] == "clear");
  CHECK_THAT(found["distance"].get<double>(), WithinAbs(40.0, 1e-9));
  CHECK(found["volume"] == 0.0);

  // Overlapping by 2 along X: a slab 2 x 20 x 30 in common.
  place(8.0, 0.0);
  Json keeping = pair;
  keeping["keepBody"] = true;
  found = call(w.session, "assembly.interference", keeping);
  INFO(found.dump());
  CHECK(found["type"] == "hard");
  CHECK_THAT(found["volume"].get<double>(), WithinAbs(1200.0, 1e-6));
  CHECK(found["keptBodies"] == 1);
  CHECK(found["bodies"] == ids({0}));
  CHECK(meshFaces(w.session, w.wall, protocol::Target::Interference) == 6);
  // The body is kept until the assembly changes.
  place(10.0, 0.0);
  CHECK(meshFaces(w.session, w.wall, protocol::Target::Interference) == -1);
  found = call(w.session, "assembly.interference", pair);
  CHECK(found["type"] == "touching");
  CHECK_THAT(found["distance"].get<double>(), WithinAbs(0.0, 1e-9));

  place(10.5, 0.0);
  Json zoned = pair;
  zoned["clearance"] = 1.0;
  found = call(w.session, "assembly.interference", zoned);
  CHECK(found["type"] == "soft");
  CHECK_THAT(found["distance"].get<double>(), WithinAbs(0.5, 1e-9));
  CHECK(call(w.session, "assembly.interference", pair)["type"] == "clear");

  // A small block wholly inside the brick.
  const auto pip = blockPart(w.session, "pip", 2.0, 2.0, 2.0);
  const auto inside = addComponent(w.session, w.wall, pip, at(4.0, 4.0, 4.0));
  found = call(w.session, "assembly.interference", {{"doc", w.wall}, {"a", whole(1)}, {"b", whole(inside)}});
  CHECK(found["type"] == "contained");
  CHECK_THAT(found["volume"].get<double>(), WithinAbs(8.0, 1e-6));
  CHECK(errorOf(call(w.session, "assembly.interference", {{"doc", w.wall}, {"a", whole(1)}, {"b", {{"occurrence", ids({})}}}})) ==
        "an interference is looked for between two components");
}

TEST_CASE("the clearance of an assembly lists the pairs that interfere, touch or come too close") {
  Wall w;
  // Five bricks: 1 and 2 overlap, 2 and 4 touch, 5 is 3 from 4, 1 is 8 from 4, 3 is far from all.
  call(w.session, "component.setTransform", {{"doc", w.wall}, {"component", 2}, {"transform", at(8.0, 0.0, 0.0)}});
  const auto fourth = addComponent(w.session, w.wall, w.brick, at(18.0, 0.0, 0.0));
  const auto fifth = addComponent(w.session, w.wall, w.brick, at(31.0, 0.0, 0.0));
  const Json result = call(w.session, "assembly.clearance", {{"doc", w.wall}, {"clearance", 5.0}, {"keepBodies", true}});
  INFO(result.dump(1));
  CHECK(result["complete"] == true);
  CHECK(result["candidates"] == 5);
  // Ten pairs. The boxes settle seven: the third brick against the four others, and 1 with 4, 1 with 5 and 2 with 5, further apart than the zone.
  CHECK(result["apart"] == 7);
  CHECK(result["checked"] == 3);
  CHECK(result["unchecked"] == Json::array());
  REQUIRE(result["pairs"].size() == 3);
  const auto pairOf = [&](std::uint32_t a, std::uint32_t b) {
    for (const Json& pair : result["pairs"]) {
      if (pair["a"] == ids({a}) && pair["b"] == ids({b})) {
        return pair;
      }
    }
    return Json();
  };
  CHECK(pairOf(1, 2)["type"] == "hard");
  CHECK_THAT(pairOf(1, 2)["volume"].get<double>(), WithinAbs(1200.0, 1e-6));
  CHECK(pairOf(2, fourth)["type"] == "touching");
  CHECK(pairOf(1, fourth).is_null());
  CHECK(pairOf(fourth, fifth)["type"] == "soft");
  CHECK_THAT(pairOf(fourth, fifth)["distance"].get<double>(), WithinAbs(3.0, 1e-9));
  CHECK(result["keptBodies"] == 1);
  CHECK(meshFaces(w.session, w.wall, protocol::Target::Interference) == 6);

  // Out of time before the first pair: nothing is claimed, and the pairs the boxes did not settle are listed as not checked.
  const Json late = call(w.session, "assembly.clearance", {{"doc", w.wall}, {"clearance", 5.0}, {"timeLimit", 0.0}});
  CHECK(late["complete"] == false);
  CHECK(late["pairs"] == Json::array());
  CHECK(late["checked"] == 0);
  CHECK(late["apart"] == 7);
  REQUIRE(late["unchecked"].size() == 3);
  CHECK(late["unchecked"][0] == Json::array({ids({1}), ids({2})}));
  CHECK(errorOf(call(w.session, "assembly.interference", {{"doc", w.wall}, {"a", whole(1)}, {"b", whole(2)}, {"timeLimit", 0.0}})).find("given up after 0 seconds") !=
        std::string::npos);

  // Without a zone only what meets is listed; among chosen components, only their pairs.
  const Json meeting = call(w.session, "assembly.clearance", {{"doc", w.wall}});
  CHECK(meeting["pairs"].size() == 2);
  const Json chosen = call(w.session, "assembly.clearance", {{"doc", w.wall}, {"components", {ids({2}), ids({fourth}), ids({3})}}});
  CHECK(chosen["candidates"] == 3);
  REQUIRE(chosen["pairs"].size() == 1);
  CHECK(chosen["pairs"][0]["type"] == "touching");
}

TEST_CASE("clearance exceptions leave a pair out or let it touch, and the solid in common becomes a body of the assembly") {
  Wall w;
  // 1 and 2 overlap by 2 along X, 2 and 4 touch.
  call(w.session, "component.setTransform", {{"doc", w.wall}, {"component", 2}, {"transform", at(8.0, 0.0, 0.0)}});
  const auto fourth = addComponent(w.session, w.wall, w.brick, at(18.0, 0.0, 0.0));
  const Json all = call(w.session, "assembly.clearance", {{"doc", w.wall}});
  REQUIRE(all["pairs"].size() == 2);
  CHECK(all["excepted"] == 0);

  const Json rule = Json::array({{{"a", whole(2)}, {"b", whole(1)}, {"allow", "ignore"}}, {{"a", whole(2)}, {"b", whole(fourth)}, {"allow", "touching"}}});
  const Json excepted = call(w.session, "assembly.clearance", {{"doc", w.wall}, {"exceptions", rule}});
  INFO(excepted.dump(1));
  CHECK(excepted["pairs"] == Json::array());
  CHECK(excepted["excepted"] == 2);
  // Allowed to touch, a pair that interferes is listed all the same.
  const Json touching = call(w.session, "assembly.clearance", {{"doc", w.wall}, {"exceptions", Json::array({{{"a", whole(1)}, {"b", whole(2)}, {"allow", "touching"}}})}});
  REQUIRE(touching["pairs"].size() == 2);
  CHECK(touching["excepted"] == 0);
  CHECK(errorOf(call(w.session, "assembly.clearance", {{"doc", w.wall}, {"exceptions", Json::array({{{"a", whole(1)}, {"b", whole(2)}, {"allow", "often"}}})}})) ==
        "an exception ignores a pair or allows it to touch: allow is ignore or touching");

  CHECK(errorOf(call(w.session, "assembly.interferenceBody", {{"doc", w.wall}})) == "no solid in common is kept: perform the analysis again");
  const Json kept = call(w.session, "assembly.clearance", {{"doc", w.wall}, {"keepBodies", true}});
  REQUIRE(kept["keptBodies"] == 1);
  CHECK(errorOf(call(w.session, "assembly.interferenceBody", {{"doc", w.wall}, {"bodies", ids({1})}})) == "no solid in common 1: the analysis kept 1");
  CHECK(errorOf(call(w.session, "assembly.interferenceBody", {{"doc", w.wall}, {"bodies", Json::array()}})) ==
        "the solids in common to make bodies of are a list of their numbers, not empty");
  const Json made = call(w.session, "assembly.interferenceBody", {{"doc", w.wall}});
  INFO(made.dump());
  REQUIRE(made["features"].size() == 1);
  // The slab 2 x 20 x 30 in common, at x 8 to 10, a body of the assembly that no longer follows the components.
  const Json state = call(w.session, "doc.state", {{"doc", w.wall}});
  CHECK_THAT(state["stats"]["volume"].get<double>(), WithinAbs(1200.0, 1e-6));
  CHECK_THAT(state["stats"]["area"].get<double>(), WithinAbs(2.0 * (2.0 * 20.0 + 2.0 * 30.0 + 20.0 * 30.0), 1e-6));
  CHECK(state["stats"]["faces"] == 6);
  CHECK(state["stats"]["edges"] == 12);
  CHECK(state["stats"]["valid"] == true);
  checkVector(call(w.session, "measure.body", {{"doc", w.wall}})["centroid"], {9.0, 10.0, 15.0});
  call(w.session, "component.setTransform", {{"doc", w.wall}, {"component", 2}, {"transform", at(50.0, 0.0, 0.0)}});
  CHECK_THAT(call(w.session, "doc.state", {{"doc", w.wall}})["stats"]["volume"].get<double>(), WithinAbs(1200.0, 1e-6));
  // One step of undo takes it away.
  call(w.session, "doc.undo", {{"doc", w.wall}});
  call(w.session, "doc.undo", {{"doc", w.wall}});
  CHECK_FALSE(call(w.session, "doc.state", {{"doc", w.wall}}).contains("stats"));
}

TEST_CASE("interference bodies of a subassembly shown turned and moved stand where its components meet, in an assembly in inches") {
  Wall w;
  call(w.session, "component.setTransform", {{"doc", w.wall}, {"component", 2}, {"transform", at(8.0, 0.0, 0.0)}});
  const Json made = call(w.session, "doc.create", {{"name", "house"}, {"units", "in"}});
  REQUIRE(errorOf(made).empty());
  const auto house = made["doc"].get<std::uint32_t>();
  const auto low = addComponent(w.session, house, w.wall, at(0.0, 0.0, 1000.0));
  const auto turned = addComponent(w.session, house, w.wall, quarterTurnAt(100.0, 0.0, 0.0));
  // An exception on a component gone matches nothing; one on the subassembly covers what is under it.
  const Json gone = Json::array({{{"a", whole(99)}, {"b", whole(low)}, {"allow", "ignore"}}});
  CHECK(call(w.session, "assembly.clearance", {{"doc", house}, {"exceptions", gone}})["excepted"] == 0);
  const Json inside = Json::array({{{"a", ids({turned, 1})}, {"b", ids({turned, 2})}, {"allow", "ignore"}}});
  const Json left = call(w.session, "assembly.clearance", {{"doc", house}, {"exceptions", inside}});
  INFO(left.dump(1));
  CHECK(left["excepted"] == 1);
  REQUIRE(left["pairs"].size() == 1);
  CHECK(left["pairs"][0]["a"] == ids({low, 1}));

  const Json kept = call(w.session, "assembly.clearance", {{"doc", house}, {"keepBodies", true}});
  REQUIRE(kept["keptBodies"] == 2);
  REQUIRE(errorOf(call(w.session, "assembly.interferenceBody", {{"doc", house}})).empty());
  // Slab x 8 to 10 of the wall: raised by 1000 in one, turned a quarter about Z then moved by 100 along X in the other.
  const Json state = call(w.session, "doc.state", {{"doc", house}});
  CHECK_THAT(state["stats"]["volume"].get<double>(), WithinAbs(2400.0, 1e-6));
  CHECK_THAT(state["stats"]["area"].get<double>(), WithinAbs(4.0 * (2.0 * 20.0 + 2.0 * 30.0 + 20.0 * 30.0), 1e-6));
  CHECK(state["stats"]["faces"] == 12);
  CHECK(state["stats"]["edges"] == 24);
  CHECK(state["stats"]["valid"] == true);
  const Json bodies = call(w.session, "doc.bodies", {{"doc", house}})["bodies"];
  REQUIRE(bodies.size() == 2);
  std::vector<Json> centroids;
  for (const Json& body : bodies) {
    centroids.push_back(call(w.session, "measure.body", {{"doc", house}, {"body", body["name"]}})["centroid"]);
  }
  std::ranges::sort(centroids, [](const Json& a, const Json& b) { return a[2].get<double>() < b[2].get<double>(); });
  checkVector(centroids[0], {90.0, 9.0, 15.0}, 1e-6);
  checkVector(centroids[1], {9.0, 10.0, 1015.0}, 1e-6);
}

TEST_CASE("the solids in common kept are dropped once a component's part changes") {
  Wall w;
  call(w.session, "component.setTransform", {{"doc", w.wall}, {"component", 2}, {"transform", at(8.0, 0.0, 0.0)}});
  REQUIRE(call(w.session, "assembly.clearance", {{"doc", w.wall}, {"keepBodies", true}})["keptBodies"] == 1);
  REQUIRE(errorOf(call(w.session, "feature.update", {{"doc", w.brick}, {"id", 1}, {"params", {{"dx", 12.0}, {"dy", 20.0}, {"dz", 30.0}}}})).empty());
  CHECK(errorOf(call(w.session, "assembly.interferenceBody", {{"doc", w.wall}})) == "no solid in common is kept: perform the analysis again");
  REQUIRE(call(w.session, "assembly.clearance", {{"doc", w.wall}, {"keepBodies", true}})["keptBodies"] == 1);
  REQUIRE(errorOf(call(w.session, "assembly.interferenceBody", {{"doc", w.wall}})).empty());
  CHECK_THAT(call(w.session, "doc.state", {{"doc", w.wall}})["stats"]["volume"].get<double>(), WithinAbs(4.0 * 20.0 * 30.0, 1e-6));
}

TEST_CASE("two cylinders side by side: the gap between them, and the lens they share when they overlap") {
  Session session("test");
  const auto rod = cylinderPart(session, "rod", 10.0, 20.0);
  const auto frame = newPart(session, "frame");
  addComponent(session, frame, rod);
  const auto other = addComponent(session, frame, rod, at(13.0, 0.0, 0.0));
  const Json apart = call(session, "assembly.clearance", {{"doc", frame}, {"clearance", 5.0}});
  INFO(apart.dump(1));
  REQUIRE(apart["pairs"].size() == 1);
  CHECK(apart["pairs"][0]["type"] == "soft");
  CHECK_THAT(apart["pairs"][0]["distance"].get<double>(), WithinAbs(3.0, 1e-7));
  CHECK(call(session, "assembly.clearance", {{"doc", frame}, {"clearance", 2.0}})["pairs"] == Json::array());

  // Axes 5 apart, radius 5: a lens of area 2 r^2 acos(1/2) - (5/2) sqrt(75), 20 high.
  call(session, "component.setTransform", {{"doc", frame}, {"component", other}, {"transform", at(5.0, 0.0, 0.0)}});
  const double lens = 50.0 * std::acos(0.5) - 2.5 * std::sqrt(75.0);
  const Json found = call(session, "assembly.interference", {{"doc", frame}, {"a", whole(1)}, {"b", whole(other)}, {"keepBody", true}});
  INFO(found.dump());
  CHECK(found["type"] == "hard");
  CHECK_THAT(found["volume"].get<double>(), WithinAbs(20.0 * lens, 1e-4));
  REQUIRE(errorOf(call(session, "assembly.interferenceBody", {{"doc", frame}})).empty());
  const Json state = call(session, "doc.state", {{"doc", frame}});
  CHECK_THAT(state["stats"]["volume"].get<double>(), WithinAbs(20.0 * lens, 1e-4));
  // The two ends and two arcs of wall, the arc of the first rod cut in two by its seam, which faces +X.
  CHECK(state["stats"]["faces"] == 5);
  CHECK(state["stats"]["valid"] == true);
}

TEST_CASE("a component below the first level is hidden and shown in the assembly that shows it, its subassembly unchanged") {
  Wall w;
  const auto house = newPart(w.session, "house");
  const auto low = addComponent(w.session, house, w.wall, at(0.0, 0.0, 1000.0));
  const auto turned = addComponent(w.session, house, w.wall, quarterTurnAt(0.0, 0.0, 0.0));
  const auto shown = [&](const Json& state) {
    std::vector<std::string> list;
    for (const Json& occurrence : state["occurrences"]) {
      if (occurrence["visible"] == true) {
        std::string text;
        for (const Json& id : occurrence["path"]) {
          text += (text.empty() ? "" : "/") + std::to_string(id.get<std::uint32_t>());
        }
        list.push_back(text);
      }
    }
    return list;
  };
  const auto change = [&](std::initializer_list<Json> paths, bool visible) {
    Json list = Json::array();
    for (const Json& path : paths) {
      list.push_back({{"path", path}, {"visible", visible}});
    }
    return call(w.session, "component.update", {{"doc", house}, {"occurrences", list}});
  };
  const auto lowId = std::to_string(low);
  const auto turnedId = std::to_string(turned);

  // Show Only of the second brick of the low wall, as one step: the other wall, the other bricks of this one hidden.
  REQUIRE(change({ids({turned}), ids({low, 1}), ids({low, 3})}, false) == Json::object());
  Json state = stateOf(w.session, house);
  INFO(state.dump(1));
  CHECK(shown(state) == std::vector<std::string>{"", lowId, lowId + "/2"});
  CHECK(componentOf(state, low)["children"][0]["visible"] == false);
  CHECK(componentOf(state, low)["children"][1]["visible"] == true);
  CHECK(componentOf(state, turned)["visible"] == false);
  // Under the hidden wall its bricks keep their own state, drawn or not with it.
  CHECK(componentOf(state, turned)["children"][0]["visible"] == true);
  CHECK(state["occurrences"].size() == 9);
  CHECK(state["occurrences"][3]["matrix"][12] == 50.0);
  // The wall itself is unchanged: its three bricks show, in it and wherever else it is used.
  const Json wall = stateOf(w.session, w.wall);
  CHECK(wall["components"][0]["visible"] == true);
  CHECK(shown(wall).size() == 4);
  const Json file = Json::parse(call(w.session, "doc.save", {{"doc", house}, {"alone", true}})["content"].get<std::string>());
  CHECK(file["assembly"]["occurrenceVisibility"].size() == 2);

  // Showing again what its parent shows anyway leaves no entry.
  change({ids({low, 1})}, true);
  CHECK(shown(stateOf(w.session, house)) == std::vector<std::string>{"", lowId, lowId + "/1", lowId + "/2"});
  CHECK(Json::parse(call(w.session, "doc.save", {{"doc", house}, {"alone", true}})["content"].get<std::string>())["assembly"]["occurrenceVisibility"].size() == 1);
  // A brick the wall hides is shown here without being shown in the wall.
  call(w.session, "component.update", {{"doc", w.wall}, {"component", 3}, {"visible", false}});
  change({ids({turned}), ids({turned, 3})}, true);
  CHECK(shown(stateOf(w.session, house)) == std::vector<std::string>{"", lowId, lowId + "/1", lowId + "/2", turnedId, turnedId + "/1", turnedId + "/2", turnedId + "/3"});
  CHECK(shown(stateOf(w.session, w.wall)).size() == 3);

  // Each change is one step of undo.
  call(w.session, "doc.undo", {{"doc", house}});
  CHECK(shown(stateOf(w.session, house)) == std::vector<std::string>{"", lowId, lowId + "/1", lowId + "/2"});
  call(w.session, "doc.undo", {{"doc", house}});
  call(w.session, "doc.undo", {{"doc", house}});
  CHECK(shown(stateOf(w.session, house)).size() == 7);
  call(w.session, "doc.redo", {{"doc", house}});
  CHECK(shown(stateOf(w.session, house)) == std::vector<std::string>{"", lowId, lowId + "/2"});

  // Refused, nothing changed: a path that leads nowhere, another field, an entry without visible.
  CHECK(errorOf(change({ids({low, 9})}, false)).find("unknown component") != std::string::npos);
  CHECK(errorOf(call(w.session, "component.update", {{"doc", house}, {"occurrences", Json::array({{{"path", ids({low, 1})}, {"visible", true}}})}, {"suppressed", true}})).find("not suppressed") != std::string::npos);
  CHECK(errorOf(call(w.session, "component.update", {{"doc", house}, {"occurrences", Json::array({{{"path", ids({low, 1})}}})}})).find("visible") != std::string::npos);
  CHECK(shown(stateOf(w.session, house)) == std::vector<std::string>{"", lowId, lowId + "/2"});

  // Saved and opened again, the entries hold; a file where they have another form is refused.
  Json saved = Json::parse(call(w.session, "doc.save", {{"doc", house}, {"alone", true}})["content"].get<std::string>());
  saved["assembly"]["occurrenceVisibility"] = Json::array({{{"path", ids({low})}, {"visible", false}}});
  saved.erase("id");
  CHECK(errorOf(call(w.session, "doc.load", {{"content", saved.dump()}})) == "the components and constraints of this file cannot be read");
}

TEST_CASE("hidden and shown occurrences go with the component they start at, and come back with undo") {
  Wall w;
  const auto longWall = newPart(w.session, "long wall");
  addComponent(w.session, longWall, w.brick);
  addComponent(w.session, longWall, w.brick, at(50.0, 0.0, 0.0));
  const auto house = newPart(w.session, "house");
  const auto low = addComponent(w.session, house, w.wall, at(0.0, 0.0, 1000.0));
  const auto turned = addComponent(w.session, house, w.wall, quarterTurnAt(0.0, 0.0, 0.0));
  const auto hide = [&](std::initializer_list<std::uint32_t> path) {
    call(w.session, "component.update", {{"doc", house}, {"occurrences", Json::array({{{"path", ids(path)}, {"visible", false}}})}});
  };
  const auto hidden = [&] {
    std::size_t count = 0;
    const Json state = stateOf(w.session, house);
    for (const Json& occurrence : state["occurrences"]) {
      count += occurrence["visible"] == false ? 1 : 0;
    }
    return count;
  };
  const auto entries = [&] {
    const Json file = Json::parse(call(w.session, "doc.save", {{"doc", house}, {"alone", true}})["content"].get<std::string>());
    return file["assembly"].contains("occurrenceVisibility") ? file["assembly"]["occurrenceVisibility"].size() : std::size_t{0};
  };

  hide({low, 1});
  hide({turned, 2});
  CHECK(hidden() == 2);
  CHECK(entries() == 2);

  // A request that changes nothing is not a step of undo.
  hide({low, 1});
  call(w.session, "doc.undo", {{"doc", house}});
  CHECK(hidden() == 1);
  call(w.session, "doc.redo", {{"doc", house}});

  // The part of the component changes, its id stays: the new part's components start shown.
  CHECK(call(w.session, "component.replace", {{"doc", house}, {"component", low}, {"part", longWall}})["replaced"] == ids({low}));
  CHECK(hidden() == 1);
  CHECK(entries() == 1);
  call(w.session, "doc.undo", {{"doc", house}});
  CHECK(hidden() == 2);
  CHECK(entries() == 2);

  call(w.session, "component.remove", {{"doc", house}, {"component", turned}});
  CHECK(hidden() == 1);
  CHECK(entries() == 1);
  call(w.session, "doc.undo", {{"doc", house}});
  CHECK(hidden() == 2);
  CHECK(entries() == 2);
}

TEST_CASE("what lies under a component whose part is not loaded cannot be hidden") {
  Wall w;
  const auto house = newPart(w.session, "house");
  const auto low = addComponent(w.session, house, w.wall, at(0.0, 0.0, 1000.0));
  call(w.session, "doc.close", {{"doc", w.brick}});
  const std::string message = errorOf(call(w.session, "component.update", {{"doc", house}, {"occurrences", Json::array({{{"path", ids({low, 1, 1})}, {"visible", false}}})}}));
  CHECK(message.find("is not loaded") != std::string::npos);
  // A component of a loaded part is still reached, whatever its own part.
  call(w.session, "component.update", {{"doc", house}, {"occurrences", Json::array({{{"path", ids({low, 1})}, {"visible", false}}})}});
  CHECK(Json::parse(call(w.session, "doc.save", {{"doc", house}, {"alone", true}})["content"].get<std::string>())["assembly"]["occurrenceVisibility"].size() == 1);
}

TEST_CASE("a file whose components cannot be read is refused when it is opened") {
  Session session("test");
  const auto brick = blockPart(session, "brick", 10.0, 20.0, 30.0);
  Json file = Json::parse(call(session, "doc.save", {{"doc", brick}})["content"].get<std::string>());
  file.erase("id");
  const char* unreadable = "the components and constraints of this file cannot be read";
  const auto refused = [&](Json assembly) {
    file["assembly"] = std::move(assembly);
    return errorOf(call(session, "doc.load", {{"content", file.dump()}}));
  };
  const Json component = {{"id", 1}, {"part", "0123"}, {"transform", at(0.0, 0.0, 0.0)}};
  CHECK(refused("nonsense") == unreadable);
  // No counters; a component without a part or a place; an id the counter does not cover; a constraint without a type.
  CHECK(refused({{"components", Json::array({component})}, {"constraints", Json::array()}}) == unreadable);
  CHECK(refused({{"components", Json::array({{{"id", 1}}})}, {"constraints", Json::array()}, {"nextComponent", 2}, {"nextConstraint", 1}}) == unreadable);
  CHECK(refused({{"components", Json::array({component})}, {"constraints", Json::array()}, {"nextComponent", 1}, {"nextConstraint", 1}}) == unreadable);
  CHECK(refused({{"components", Json::array({component})}, {"constraints", Json::array({{{"id", 1}}})}, {"nextComponent", 2}, {"nextConstraint", 2}}) ==
        unreadable);
  Json skewed = component;
  skewed["transform"]["x"] = {1.0, 1.0, 0.0};
  CHECK(refused({{"components", Json::array({skewed})}, {"constraints", Json::array()}, {"nextComponent", 2}, {"nextConstraint", 1}}).find("rigid") !=
        std::string::npos);
  // Nothing was opened by the files refused. One that is sound opens, its component unloaded since no part has that identity.
  const Json sound = call(session, "doc.load", {{"content", [&] {
                                                   file["assembly"] = {{"components", Json::array({component})}, {"constraints", Json::array()},
                                                                       {"nextComponent", 2}, {"nextConstraint", 1}};
                                                   return file.dump();
                                                 }()}});
  REQUIRE(sound.contains("doc"));
  CHECK(sound["doc"] == brick + 1);
  const Json state = stateOf(session, sound["doc"].get<std::uint32_t>());
  CHECK(state["counts"]["unloaded"] == 1);
  CHECK(state["components"][0]["loaded"] == false);
}

TEST_CASE("several parts are added together as one step of undo, each where it is told") {
  Session session{"test"};
  const std::uint32_t brick = blockPart(session, "brick", 10.0, 20.0, 30.0);
  const std::uint32_t slab = blockPart(session, "slab", 40.0, 40.0, 5.0);
  const std::uint32_t wall = newPart(session, "wall");
  const std::uint32_t kept = addComponent(session, wall, brick);
  const Json added = call(session, "component.addMany",
                          {{"doc", wall},
                           {"components",
                            {{{"part", brick}, {"transform", at(0.0, 0.0, 0.0)}},
                             {{"part", slab}, {"name", "floor"}, {"transform", at(15.0, 0.0, 0.0)}},
                             {{"part", brick}, {"transform", at(60.0, 0.0, 0.0)}}}}});
  INFO(added.dump());
  REQUIRE(added["components"].size() == 3);
  CHECK(added["components"][0] == Json{{"id", 2}, {"doc", brick}, {"part", componentOf(stateOf(session, wall), kept)["part"]}});
  CHECK(added["components"][1]["doc"] == slab);
  CHECK(added["components"][2]["id"] == 4);
  Json state = stateOf(session, wall);
  CHECK(state["counts"]["components"] == 4);
  CHECK(componentOf(state, 3)["name"] == "floor");
  CHECK(state["occurrences"][3]["matrix"][12] == 15.0);
  CHECK(state["occurrences"][4]["matrix"][12] == 60.0);
  CHECK(state["occurrences"][4]["faceCount"] == 6);

  // One undo takes the three away and leaves the component added before; one redo brings them back.
  call(session, "doc.undo", {{"doc", wall}});
  CHECK(stateOf(session, wall)["counts"]["components"] == 1);
  call(session, "doc.redo", {{"doc", wall}});
  state = stateOf(session, wall);
  CHECK(state["counts"]["components"] == 4);
  CHECK(state["occurrences"][3]["matrix"][12] == 15.0);

  // A list with a part that cannot be placed adds none of them and keeps no file it loaded.
  const std::string file = call(session, "doc.save", {{"doc", slab}})["content"].get<std::string>();
  const std::size_t open = call(session, "session.save", Json::object())["documents"].size();
  CHECK(errorOf(call(session, "component.addMany", {{"doc", wall}, {"components", {{{"part", {{"content", file}}}}, {{"part", wall}}}}})) ==
        "a part cannot be a component of itself");
  CHECK(stateOf(session, wall)["counts"]["components"] == 4);
  CHECK(call(session, "session.save", Json::object())["documents"].size() == open);
  CHECK(errorOf(call(session, "component.addMany", {{"doc", wall}, {"components", Json::array()}})) ==
        "components must list at least one part to place");
}

TEST_CASE("Move Component turns by three points, aligns an axis to a vector, goes from system to system, and makes copies") {
  Wall w;
  const auto move = [&](Json params) {
    params["doc"] = w.wall;
    const Json moved = call(w.session, "component.move", params);
    INFO(moved.dump());
    REQUIRE(moved.contains("components"));
    return moved;
  };
  const auto centroid = [&](std::uint32_t component) { return call(w.session, "measure.body", {{"doc", w.wall}, {"occurrence", ids({component})}})["centroid"]; };

  // Delta XYZ: the brick and everything of it go by the vector.
  checkVector(centroid(2), {55.0, 10.0, 15.0});
  move({{"component", 2}, {"motion", {{"type", "delta"}, {"delta", {3.0, -4.0, 7.0}}, {"relativeTo", "wcs"}}}});
  checkVector(centroid(2), {58.0, 6.0, 22.0}, 1e-9);
  call(w.session, "doc.undo", {{"doc", w.wall}});

  // Rotate by Three Points: about Z through the origin, from +X round to +Y.
  Json turned = move({{"component", 2},
                      {"motion", {{"type", "threePoints"}, {"vector", {0.0, 0.0, 1.0}}, {"pivot", {0.0, 0.0, 0.0}}, {"start", {5.0, 0.0, 3.0}}, {"end", {0.0, 2.0, -1.0}}}}});
  checkVector(turned["components"][0]["transform"]["origin"], {0.0, 50.0, 0.0});
  checkVector(turned["components"][0]["transform"]["x"], {0.0, 1.0, 0.0});
  call(w.session, "doc.undo", {{"doc", w.wall}});
  // Align Axis to Vector: the same quarter turn, X brought onto Y.
  turned = move({{"component", 2}, {"motion", {{"type", "alignAxis"}, {"from", {1.0, 0.0, 0.0}}, {"to", {0.0, 1.0, 0.0}}, {"pivot", {0.0, 0.0, 0.0}}}}});
  checkVector(turned["components"][0]["transform"]["origin"], {0.0, 50.0, 0.0});
  checkVector(turned["components"][0]["transform"]["y"], {-1.0, 0.0, 0.0});
  call(w.session, "doc.undo", {{"doc", w.wall}});

  // CSYS to CSYS: the first brick, from its own absolute system to that of the third. Its corner
  // (10, 20, 30) then lies where the quarter turn at (0, 100, 0) takes it: (-20, 110, 30). The third shows its
  // Model reference set, which has no coordinate system to choose: it shows the Entire Part.
  call(w.session, "component.update", {{"doc", w.wall}, {"component", 3}, {"referenceSet", "entire"}});
  move({{"component", 1}, {"motion", {{"type", "csysToCsys"}, {"from", whole(1)}, {"to", on(3, {{"type", "datum"}})}}}});
  Json corner;
  const Json vertices = call(w.session, "doc.vertices", {{"doc", w.brick}});
  for (const Json& vertex : vertices["vertices"]) {
    if (vertex["position"] == Json{10.0, 20.0, 30.0}) {
      corner = {{"type", "vertex"}, {"name", vertex["name"]}};
    }
  }
  REQUIRE(!corner.is_null());
  checkVector(call(w.session, "measure.distance", {{"doc", w.wall}, {"a", on(1, corner)}, {"b", {{"type", "point"}, {"at", {0.0, 0.0, 0.0}}}}})["pointA"],
              {-20.0, 110.0, 30.0}, 1e-9);
  call(w.session, "doc.undo", {{"doc", w.wall}});

  // Copy, Number of Copies 3: three new components of the brick, 40 apart, the original left where it was.
  const Json copied = move({{"component", 2}, {"copies", 3}, {"motion", {{"type", "delta"}, {"delta", {0.0, 0.0, 40.0}}}}});
  REQUIRE(copied["copies"].size() == 3);
  const Json state = stateOf(w.session, w.wall);
  CHECK(state["components"].size() == 6);
  checkVector(componentOf(state, 2)["transform"]["origin"], {50.0, 0.0, 0.0});
  for (std::size_t k = 0; k < 3; ++k) {
    const Json copy = componentOf(state, copied["copies"][k].get<std::uint32_t>());
    CHECK(copy["doc"] == componentOf(state, 2)["doc"]);
    checkVector(copy["transform"]["origin"], {50.0, 0.0, 40.0 * static_cast<double>(k + 1)});
  }
  call(w.session, "doc.undo", {{"doc", w.wall}});
  CHECK(stateOf(w.session, w.wall)["components"].size() == 3);
}

TEST_CASE("Move Component highlights the components it runs into, or stops before them") {
  Wall w;
  // The first brick, x from 0 to 10, pushed 45 into the second, which starts at 50.
  const Json hit = call(w.session, "component.move", {{"doc", w.wall}, {"component", 1}, {"collision", "highlight"}, {"motion", {{"type", "delta"}, {"delta", {45.0, 0.0, 0.0}}}}});
  INFO(hit.dump());
  CHECK(hit["collisions"] == Json::array({2}));
  checkVector(hit["components"][0]["transform"]["origin"], {45.0, 0.0, 0.0});
  call(w.session, "doc.undo", {{"doc", w.wall}});

  // Stopped: it goes no further than touching, 40 along, found by halving from below.
  const Json stopped = call(w.session, "component.move", {{"doc", w.wall}, {"component", 1}, {"collision", "stop"}, {"motion", {{"type", "delta"}, {"delta", {50.0, 0.0, 0.0}}}}});
  INFO(stopped.dump());
  CHECK(stopped["collisions"] == Json::array({2}));
  const double x = stopped["components"][0]["transform"]["origin"][0].get<double>();
  CHECK(x <= 40.0 + 1e-9);
  CHECK(x > 40.0 - 50.0 / 4096.0 - 1e-9);
  CHECK_THAT(stopped["stopped"].get<double>(), WithinAbs(x / 50.0, 1e-12));
  // Moving off from a volume it shared already is no collision.
  call(w.session, "component.setTransform", {{"doc", w.wall}, {"component", 1}, {"transform", at(45.0, 0.0, 0.0)}});
  const Json away = call(w.session, "component.move", {{"doc", w.wall}, {"component", 1}, {"collision", "stop"}, {"motion", {{"type", "delta"}, {"delta", {0.0, 0.0, 5.0}}}}});
  CHECK(away["collisions"].empty());
  checkVector(away["components"][0]["transform"]["origin"], {45.0, 0.0, 5.0});
  CHECK(!away.contains("stopped"));
}

TEST_CASE("A check of Move Component stops a drag at contact and changes nothing") {
  Wall w;
  const Json placedBefore = stateOf(w.session, w.wall)["components"];
  const auto check = [&](const Json& to) {
    return call(w.session, "component.move", {{"doc", w.wall}, {"component", 1}, {"collision", "stop"}, {"check", true},
                                              {"motion", {{"type", "csysToCsys"}, {"from", at(0.0, 0.0, 0.0)}, {"to", to}}}});
  };
  // Dragged 50 along X into the second brick, which starts at 50: held where the faces touch, 40 along.
  const Json pushed = check(at(50.0, 0.0, 0.0));
  INFO(pushed.dump());
  CHECK(pushed["collisions"] == Json::array({2}));
  const double x = pushed["components"][0]["transform"]["origin"][0].get<double>();
  CHECK(x <= 40.0 + 1e-9);
  CHECK(40.0 - x < 0.05);
  // Turned about Z through (30, 0, 0), the brick sweeps into the second: held on its arc, and half a degree more collides.
  const auto turn = [&](double angle) {
    return call(w.session, "component.move",
                {{"doc", w.wall}, {"component", 1}, {"collision", "stop"}, {"check", true},
                 {"motion", {{"type", "angle"}, {"axis", {{"direction", {0.0, 0.0, 1.0}}, {"point", {30.0, 0.0, 0.0}}}}, {"angle", angle}}}});
  };
  const Json turned = turn(270.0);
  INFO(turned.dump());
  CHECK(turned["collisions"] == Json::array({2}));
  const double reached = 270.0 * turned["stopped"].get<double>();
  const Json origin = turned["components"][0]["transform"]["origin"];
  CHECK_THAT(std::hypot(origin[0].get<double>() - 30.0, origin[1].get<double>()), WithinAbs(30.0, 1e-9));
  CHECK(turn(reached)["collisions"].empty());
  CHECK(turn(reached + 0.5)["collisions"] == Json::array({2}));
  // Nothing moved and no step of undo was added: one undo still takes the third brick away.
  CHECK(stateOf(w.session, w.wall)["components"] == placedBefore);
  call(w.session, "doc.undo", {{"doc", w.wall}});
  CHECK(stateOf(w.session, w.wall)["components"].size() == 2);
  // A clear drag goes the whole way.
  const Json clear = check(at(0.0, 0.0, 20.0));
  CHECK(clear["collisions"].empty());
  CHECK(!clear.contains("stopped"));
  checkVector(clear["components"][0]["transform"]["origin"], {0.0, 0.0, 20.0});
}

TEST_CASE("Stop Before Collision follows a long turn and does not pass through a thin part") {
  Wall w;
  // A turn of 270 degrees about Z through (30, 0, 0): the first brick sweeps into the second on the way round,
  // between 180 and 225 degrees, though the end of the turn (30..50, 20..30) only touches it.
  const Json turn = call(w.session, "component.move",
                         {{"doc", w.wall}, {"component", 1}, {"collision", "stop"},
                          {"motion", {{"type", "angle"}, {"axis", {{"direction", {0.0, 0.0, 1.0}}, {"point", {30.0, 0.0, 0.0}}}}, {"angle", 270.0}}}});
  INFO(turn.dump());
  CHECK(turn["collisions"] == Json::array({2}));
  const double share = turn["stopped"].get<double>();
  // The last share found clear, below the first contact by at most the bracket of an eighth halved 12 times.
  CHECK(share >= 180.0 / 270.0 - 0.125 / 4096.0);
  CHECK(share <= 225.0 / 270.0);
  const Json origin = turn["components"][0]["transform"]["origin"];
  // Still on the arc of the turn: the origin was 30 from the pivot.
  CHECK_THAT(std::hypot(origin[0].get<double>() - 30.0, origin[1].get<double>()), WithinAbs(30.0, 1e-9));
  CHECK_THAT(origin[2].get<double>(), WithinAbs(0.0, 1e-9));
  call(w.session, "doc.undo", {{"doc", w.wall}});

  // A plate 2 thick at x 25 to 27, crossed by a move of 30 that ends beyond it: stopped where the brick reaches it.
  const std::uint32_t plate = blockPart(w.session, "plate", 2.0, 40.0, 40.0);
  const std::uint32_t slab = addComponent(w.session, w.wall, plate, at(25.0, -10.0, -5.0));
  const Json crossed = call(w.session, "component.move", {{"doc", w.wall}, {"component", 1}, {"collision", "stop"}, {"motion", {{"type", "delta"}, {"delta", {30.0, 0.0, 0.0}}}}});
  INFO(crossed.dump());
  CHECK(crossed["collisions"] == Json::array({slab}));
  const double x = crossed["components"][0]["transform"]["origin"][0].get<double>();
  CHECK(x <= 15.0 + 1e-9);
  CHECK(x > 15.0 - 30.0 / 8.0 / 4096.0 - 1e-9);
}

TEST_CASE("Move Component copies keep the arrangement and are bounded; a Bond of several is one undo step") {
  Wall w;
  CHECK(errorOf(call(w.session, "component.move", {{"doc", w.wall}, {"components", {1, 2, 3}}, {"copies", 400}, {"motion", {{"type", "delta"}, {"delta", {0.0, 0.0, 1.0}}}}})).find("at most 1000") !=
        std::string::npos);
  CHECK(stateOf(w.session, w.wall)["components"].size() == 3);

  const Json bond = [&](std::uint32_t b) {
    return Json{{"type", "bond"}, {"a", whole(1)}, {"b", whole(b)}};
  }(2);
  // One of the two is refused: none is made.
  Json refused = bond;
  refused["b"] = whole(99);
  CHECK(!errorOf(call(w.session, "constraint.addMany", {{"doc", w.wall}, {"constraints", {bond, refused}}})).empty());
  CHECK(stateOf(w.session, w.wall)["constraints"].empty());

  Json third = bond;
  third["b"] = whole(3);
  const Json made = call(w.session, "constraint.addMany", {{"doc", w.wall}, {"constraints", {bond, third}}});
  INFO(made.dump());
  REQUIRE(made["constraints"].size() == 2);
  CHECK(stateOf(w.session, w.wall)["constraints"].size() == 2);
  call(w.session, "doc.undo", {{"doc", w.wall}});
  CHECK(stateOf(w.session, w.wall)["constraints"].empty());
}
