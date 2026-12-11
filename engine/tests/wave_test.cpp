// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "assembly_support.hpp"

// WAVE links between parts, mirrored components and exploded views.

using namespace assembled;

namespace {

Json feature(Session& session, std::uint32_t doc, std::uint32_t id) {
  const Json state = call(session, "doc.state", {{"doc", doc}});
  for (const Json& entry : state["features"]) {
    if (entry["id"] == id) {
      return entry;
    }
  }
  return {};
}

double volumeOf(Session& session, std::uint32_t doc) {
  const Json state = call(session, "doc.state", {{"doc", doc}});
  return state.contains("stats") ? state["stats"]["volume"].get<double>() : 0.0;
}

std::array<double, 3> originOf(const Json& matrix) { return {matrix[12].get<double>(), matrix[13].get<double>(), matrix[14].get<double>()}; }

// A block part A at the origin and an empty part B at x = 50, in one assembly.
struct Pair {
  Session session{"test"};
  std::uint32_t a = blockPart(session, "a", 10.0, 20.0, 30.0);
  std::uint32_t b = newPart(session, "b");
  std::uint32_t assembly = newPart(session, "assembly");
  std::uint32_t first = addComponent(session, assembly, a);
  std::uint32_t second = addComponent(session, assembly, b, at(50.0, 0.0, 0.0));

  Json link(Json params) {
    params["assembly"] = assembly;
    params["from"] = ids({second});
    return call(session, "feature.add", {{"doc", b}, {"type", "waveLink"}, {"params", std::move(params)}});
  }
};

}  // namespace

TEST_CASE("a linked body follows its source: its edits, its place, and the place of the part that holds it") {
  Pair p;
  const Json made = p.link({{"kind", "body"}, {"source", whole(p.first)}});
  INFO(made.dump());
  REQUIRE(made["id"] == 1);
  CHECK_THAT(volumeOf(p.session, p.b), WithinAbs(6000.0, 1e-6));
  // Where A is seen from B: 50 to the left.
  checkVector(call(p.session, "measure.body", {{"doc", p.b}})["centroid"], {-45.0, 10.0, 15.0});
  const Json info = feature(p.session, p.b, 1)["info"]["link"];
  CHECK(info["state"] == "upToDate");
  CHECK(info["source"]["to"] == ids({p.first}));
  // The copy stays in the engine: the state does not carry it.
  CHECK(!feature(p.session, p.b, 1)["params"]["link"].contains("geometry"));

  // A grows: the link follows.
  call(p.session, "feature.update", {{"doc", p.a}, {"id", 1}, {"params", {{"dx", 10.0}, {"dy", 20.0}, {"dz", 60.0}}}});
  CHECK_THAT(volumeOf(p.session, p.b), WithinAbs(12000.0, 1e-6));
  // B moves away: the link is position dependent by default.
  call(p.session, "component.setTransform", {{"doc", p.assembly}, {"component", p.second}, {"transform", at(60.0, 0.0, 0.0)}});
  checkVector(call(p.session, "measure.body", {{"doc", p.b}})["centroid"], {-55.0, 10.0, 30.0});
  // A later feature of B builds on the linked body like on any other.
  REQUIRE(call(p.session, "feature.add", {{"doc", p.b}, {"type", "block"},
                                          {"params", {{"origin", {-60.0, 0.0, 0.0}}, {"dx", 5.0}, {"dy", 20.0}, {"dz", 60.0}, {"boolean", "subtract"}, {"target", "1"}}}})
              .contains("id"));
  CHECK_THAT(volumeOf(p.session, p.b), WithinAbs(6000.0, 1e-6));
  // Undo of A goes through as well.
  call(p.session, "doc.undo", {{"doc", p.a}});
  CHECK_THAT(volumeOf(p.session, p.b), WithinAbs(3000.0, 1e-6));

  // The body of A goes: the link is broken, in plain words, and later features lose it; it comes back with the body.
  call(p.session, "feature.suppress", {{"doc", p.a}, {"id", 1}, {"suppressed", true}});
  const Json broken = feature(p.session, p.b, 1);
  CHECK(broken["error"].get<std::string>().starts_with("the link is broken: "));
  CHECK(!feature(p.session, p.b, 2)["error"].get<std::string>().empty());
  call(p.session, "feature.suppress", {{"doc", p.a}, {"id", 1}, {"suppressed", false}});
  CHECK(feature(p.session, p.b, 1)["error"] == "");
  CHECK_THAT(volumeOf(p.session, p.b), WithinAbs(3000.0, 1e-6));

  // The assembly closed: the link cannot be worked out, and keeps what it copied last.
  call(p.session, "doc.close", {{"doc", p.assembly}});
  CHECK(feature(p.session, p.b, 1)["info"]["link"]["state"] == "notLoaded");
  CHECK_THAT(volumeOf(p.session, p.b), WithinAbs(3000.0, 1e-6));
}

TEST_CASE("a link fixed at its timestamp takes edits of what existed when it was made, not features added later") {
  Pair p;
  REQUIRE(p.link({{"kind", "body"}, {"source", whole(p.first)}, {"fixed", true}}).contains("id"));
  CHECK(feature(p.session, p.b, 1)["params"]["link"]["timestamp"] == 1);
  REQUIRE(call(p.session, "feature.add", {{"doc", p.a}, {"type", "block"},
                                          {"params", {{"origin", {0.0, 0.0, 30.0}}, {"dx", 10.0}, {"dy", 20.0}, {"dz", 10.0}, {"boolean", "unite"}}}})
              .contains("id"));
  CHECK_THAT(volumeOf(p.session, p.a), WithinAbs(8000.0, 1e-6));
  CHECK_THAT(volumeOf(p.session, p.b), WithinAbs(6000.0, 1e-6));
  call(p.session, "feature.update", {{"doc", p.a}, {"id", 1}, {"params", {{"dx", 20.0}, {"dy", 20.0}, {"dz", 30.0}}}});
  CHECK_THAT(volumeOf(p.session, p.b), WithinAbs(12000.0, 1e-6));
  // Not fixed any more: the link takes the whole history.
  REQUIRE(errorOf(call(p.session, "feature.update", {{"doc", p.b}, {"id", 1}, {"params", {{"fixed", false}}}})).empty());
  CHECK(!feature(p.session, p.b, 1)["params"]["link"].contains("timestamp"));
  CHECK_THAT(volumeOf(p.session, p.b), WithinAbs(12000.0 + 2000.0, 1e-6));
  // Not associative: a copy that nothing changes any more.
  REQUIRE(errorOf(call(p.session, "feature.update", {{"doc", p.b}, {"id", 1}, {"params", {{"associative", false}}}})).empty());
  call(p.session, "feature.update", {{"doc", p.a}, {"id", 1}, {"params", {{"dx", 10.0}, {"dy", 20.0}, {"dz", 30.0}}}});
  CHECK_THAT(volumeOf(p.session, p.b), WithinAbs(14000.0, 1e-6));
  CHECK(feature(p.session, p.b, 1)["info"]["link"]["state"] == "unlinked");
}

TEST_CASE("links copy faces, curves, sketches, datums and points, each where it is seen from the part") {
  Pair p;
  REQUIRE(call(p.session, "feature.add", {{"doc", p.a}, {"type", "datumPlane"},
                                          {"params", {{"type", "atDistance"}, {"plane", {{"type", "datum"}, {"name", "XY"}}}, {"distance", 40.0}}}})
              .contains("id"));
  REQUIRE(call(p.session, "feature.add", {{"doc", p.a}, {"type", "line"}, {"params", {{"points", {{0.0, 0.0, 0.0}, {0.0, 0.0, 30.0}}}}}}).contains("id"));
  REQUIRE(call(p.session, "feature.add", {{"doc", p.a}, {"type", "point"}, {"params", {{"type", "coordinates"}, {"at", {1.0, 2.0, 3.0}}}}}).contains("id"));
  call(p.session, "component.update", {{"doc", p.assembly}, {"component", p.first}, {"referenceSet", "entire"}});

  const Json faces = p.link({{"kind", "face"}, {"source", on(p.first, Json::array({face("box:1:zmax"), face("box:1:xmax")}))}});
  INFO(faces.dump());
  REQUIRE(faces.contains("id"));
  CHECK_THAT(call(p.session, "doc.state", {{"doc", p.b}})["bodies"][0]["stats"]["area"].get<double>(), WithinAbs(200.0 + 600.0, 1e-6));
  CHECK_THAT(call(p.session, "measure.area", {{"doc", p.b}, {"entity", face("link:1:box:1:xmax")}})["area"].get<double>(), WithinAbs(600.0, 1e-6));

  const Json plane = p.link({{"kind", "datum"}, {"source", on(p.first, {{"type", "feature"}, {"id", 2}})}});
  REQUIRE(plane.contains("id"));
  const Json frame = call(p.session, "evaluate.plane", {{"doc", p.b}, {"plane", {{"type", "feature"}, {"id", plane["id"]}}}});
  checkVector(frame["origin"], {-50.0, 0.0, 40.0});
  checkVector(frame["normal"], {0.0, 0.0, 1.0});

  const Json curve = p.link({{"kind", "curve"}, {"source", on(p.first, {{"type", "curve"}, {"id", 3}})}});
  REQUIRE(curve.contains("id"));
  CHECK_THAT(call(p.session, "measure.length", {{"doc", p.b}, {"entity", {{"type", "curve"}, {"id", curve["id"]}}}})["length"].get<double>(), WithinAbs(30.0, 1e-9));
  const Json edge = p.link({{"kind", "curve"}, {"source", on(p.first, {{"type", "edge"}, {"name", "edge(box:1:xmax|box:1:ymax)"}})}});
  INFO(edge.dump());
  REQUIRE(edge.contains("id"));
  CHECK_THAT(call(p.session, "measure.length", {{"doc", p.b}, {"entity", {{"type", "curve"}, {"id", edge["id"]}}}})["length"].get<double>(), WithinAbs(30.0, 1e-9));

  const Json point = p.link({{"kind", "point"}, {"source", on(p.first, {{"type", "feature"}, {"id", 4}})}});
  REQUIRE(point.contains("id"));
  checkVector(call(p.session, "evaluate.point", {{"doc", p.b}, {"point", {{"type", "feature"}, {"id", point["id"]}}}})["point"], {-49.0, 2.0, 3.0});

  // A sketch in A: its curves, in space.
  REQUIRE(call(p.session, "feature.add", {{"doc", p.a}, {"type", "sketch"},
                                          {"params", {{"plane", {{"type", "datum"}, {"name", "XY"}}},
                                                      {"entities", {{{"type", "point"}, {"id", 1}, {"x", 0.0}, {"y", 0.0}}, {{"type", "point"}, {"id", 2}, {"x", 8.0}, {"y", 0.0}},
                                                                    {{"type", "line"}, {"id", 3}, {"p1", 1}, {"p2", 2}}}},
                                                      {"constraints", Json::array()}}}})
              .contains("id"));
  const Json sketch = p.link({{"kind", "sketch"}, {"source", on(p.first, {{"type", "sketch"}, {"sketch", 5}})}});
  INFO(sketch.dump());
  REQUIRE(sketch.contains("id"));
  CHECK_THAT(call(p.session, "measure.length", {{"doc", p.b}, {"entity", {{"type", "curve"}, {"id", sketch["id"]}}}})["length"].get<double>(), WithinAbs(8.0, 1e-9));

  // Refused in plain words: nothing at the source, the part's own geometry, and a link both ways.
  CHECK(errorOf(p.link({{"kind", "face"}, {"source", on(p.first, face("box:1:nothing"))}})).find("the link cannot be made") != std::string::npos);
  CHECK(errorOf(p.link({{"kind", "body"}, {"source", whole(p.second)}})).find("needs no link") != std::string::npos);
  CHECK(errorOf(call(p.session, "feature.add", {{"doc", p.a}, {"type", "waveLink"},
                                                {"params", {{"kind", "body"}, {"assembly", p.assembly}, {"from", ids({p.first})}, {"source", whole(p.second)}}}}))
            .find("takes geometry from this part already") != std::string::npos);
  CHECK(errorOf(call(p.session, "feature.add", {{"doc", p.b}, {"type", "waveLink"},
                                                {"params", {{"kind", "body"}, {"assembly", p.assembly}, {"from", ids({p.first})}, {"source", whole(p.first)}}}}))
            .find("does not show") != std::string::npos);
}

TEST_CASE("links survive the save and the opening of an assembly file, in this session and in another") {
  Pair p;
  REQUIRE(p.link({{"kind", "body"}, {"source", whole(p.first)}}).contains("id"));
  const std::string file = call(p.session, "doc.save", {{"doc", p.assembly}})["content"].get<std::string>();

  Session other{"test"};
  const Json loaded = call(other, "doc.load", {{"content", file}});
  INFO(loaded.dump());
  REQUIRE(loaded["problems"].empty());
  std::uint32_t a = 0;
  std::uint32_t b = 0;
  for (const Json& doc : loaded["documents"]) {
    const std::string name = call(other, "doc.state", {{"doc", doc}})["part"]["name"];
    a = name == "a" ? doc.get<std::uint32_t>() : a;
    b = name == "b" ? doc.get<std::uint32_t>() : b;
  }
  REQUIRE(a != 0);
  REQUIRE(b != 0);
  CHECK(feature(other, b, 1)["info"]["link"]["state"] == "upToDate");
  CHECK_THAT(volumeOf(other, b), WithinAbs(6000.0, 1e-6));
  call(other, "feature.update", {{"doc", a}, {"id", 1}, {"params", {{"dx", 10.0}, {"dy", 20.0}, {"dz", 15.0}}}});
  CHECK_THAT(volumeOf(other, b), WithinAbs(3000.0, 1e-6));

  // Opened beside the originals, the copies link to the copies.
  const Json copies = call(p.session, "doc.load", {{"content", file}});
  std::uint32_t copyOfA = 0;
  std::uint32_t copyOfB = 0;
  for (const Json& doc : copies["documents"]) {
    const std::string name = call(p.session, "doc.state", {{"doc", doc}})["part"]["name"];
    copyOfA = name == "a" ? doc.get<std::uint32_t>() : copyOfA;
    copyOfB = name == "b" ? doc.get<std::uint32_t>() : copyOfB;
  }
  call(p.session, "feature.update", {{"doc", copyOfA}, {"id", 1}, {"params", {{"dx", 10.0}, {"dy", 20.0}, {"dz", 60.0}}}});
  CHECK_THAT(volumeOf(p.session, copyOfB), WithinAbs(12000.0, 1e-6));
  CHECK_THAT(volumeOf(p.session, p.b), WithinAbs(6000.0, 1e-6));

  // A part file alone keeps its copy; it is not linked to anything loaded.
  Session alone{"test"};
  const auto lonely = call(alone, "doc.load", {{"content", call(p.session, "doc.save", {{"doc", p.b}})["content"]}})["doc"].get<std::uint32_t>();
  INFO(call(alone, "doc.state", {{"doc", lonely}})["features"].dump());
  CHECK_THAT(volumeOf(alone, lonely), WithinAbs(6000.0, 1e-6));
  CHECK(feature(alone, lonely, 1)["info"]["link"]["state"] == "notLoaded");
}

TEST_CASE("mirroring components reuses a symmetric part and makes an associative opposite hand of any other") {
  Session session{"test"};
  const auto brick = blockPart(session, "brick", 10.0, 20.0, 30.0);
  // An L: a block with a lump on one end, symmetric about no plane but that of its height.
  const auto bracket = blockPart(session, "bracket", 40.0, 10.0, 10.0);
  REQUIRE(call(session, "feature.add", {{"doc", bracket}, {"type", "block"},
                                        {"params", {{"origin", {0.0, 10.0, 0.0}}, {"dx", 10.0}, {"dy", 20.0}, {"dz", 10.0}, {"boolean", "unite"}}}})
              .contains("id"));
  REQUIRE(call(session, "feature.add", {{"doc", bracket}, {"type", "block"},
                                        {"params", {{"origin", {0.0, 0.0, 10.0}}, {"dx", 5.0}, {"dy", 5.0}, {"dz", 5.0}, {"boolean", "unite"}}}})
              .contains("id"));
  const auto assembly = newPart(session, "assembly");
  const Json turned = {{"origin", {100.0, 0.0, 0.0}}, {"x", {0.0, 1.0, 0.0}}, {"y", {-1.0, 0.0, 0.0}}};
  const auto first = addComponent(session, assembly, brick, turned);
  const auto second = addComponent(session, assembly, bracket, at(60.0, 40.0, 0.0));
  const Json yz = {{"type", "frame"}, {"frame", {{"origin", {0.0, 0.0, 0.0}}, {"x", {0.0, 1.0, 0.0}}, {"y", {0.0, 0.0, 1.0}}, {"normal", {1.0, 0.0, 0.0}}}}};

  // The setup proposes the types the mirror takes by default, and changes nothing.
  const Json setup = call(session, "assembly.mirrorSetup", {{"doc", assembly}, {"components", ids({first, second})}});
  INFO(setup.dump());
  REQUIRE(setup["components"].size() == 2);
  CHECK(setup["components"][0]["symmetric"] == true);
  CHECK(setup["components"][0]["type"] == "reuse");
  CHECK(setup["components"][1]["symmetric"] == false);
  CHECK(setup["components"][1]["type"] == "associative");
  CHECK(setup["components"][1]["name"] == "mirror_bracket");
  CHECK(stateOf(session, assembly)["counts"]["components"] == 2);

  const Json mirrored = call(session, "assembly.mirror", {{"doc", assembly}, {"components", ids({first, second})}, {"plane", yz}});
  INFO(mirrored.dump());
  CHECK(stateOf(session, assembly)["counts"]["components"] == 4);
  REQUIRE(mirrored.contains("components"));
  REQUIRE(mirrored["components"].size() == 2);
  CHECK(mirrored["components"][0]["type"] == "reuse");
  CHECK(mirrored["components"][0]["doc"] == brick);
  CHECK(mirrored["components"][1]["type"] == "associative");
  const auto opposite = mirrored["components"][1]["doc"].get<std::uint32_t>();
  CHECK(call(session, "doc.state", {{"doc", opposite}})["part"]["name"] == "mirror_bracket");

  // Each copy is where the mirror of its original is.
  const auto centroid = [&](std::uint32_t component) {
    return call(session, "measure.body", {{"doc", assembly}, {"occurrence", ids({component})}})["centroid"];
  };
  const Json brickAt = centroid(first);
  const Json brickImage = centroid(mirrored["components"][0]["component"].get<std::uint32_t>());
  checkVector(brickImage, {-brickAt[0].get<double>(), brickAt[1].get<double>(), brickAt[2].get<double>()}, 1e-6);
  const Json bracketAt = centroid(second);
  const auto image = mirrored["components"][1]["component"].get<std::uint32_t>();
  checkVector(centroid(image), {-bracketAt[0].get<double>(), bracketAt[1].get<double>(), bracketAt[2].get<double>()}, 1e-6);
  // The opposite hand has the volume of the original.
  CHECK_THAT(volumeOf(session, opposite), WithinAbs(volumeOf(session, bracket), 1e-6));
  // Its handedness is in its geometry, reflected in its own XY plane, not in its placement, which stays a rotation.
  const Json own = call(session, "measure.body", {{"doc", bracket}})["centroid"];
  checkVector(call(session, "measure.body", {{"doc", opposite}})["centroid"], {own[0].get<double>(), own[1].get<double>(), -own[2].get<double>()}, 1e-6);
  const Json placed = componentOf(stateOf(session, assembly), image)["transform"];
  const auto axis = [&](const char* name) { return placed[name].get<std::array<double, 3>>(); };
  const auto x = axis("x");
  const auto y = axis("y");
  const auto n = axis("z");
  CHECK_THAT(x[0] * (y[1] * n[2] - y[2] * n[1]) - x[1] * (y[0] * n[2] - y[2] * n[0]) + x[2] * (y[0] * n[1] - y[1] * n[0]), WithinAbs(1.0, 1e-9));
  // The reused brick shows the same part: no new part for it.
  CHECK(componentOf(stateOf(session, assembly), mirrored["components"][0]["component"].get<std::uint32_t>())["part"] == componentOf(stateOf(session, assembly), first)["part"]);

  // The original changes: the opposite hand follows.
  call(session, "feature.update", {{"doc", bracket}, {"id", 3}, {"params", {{"origin", {0.0, 0.0, 10.0}}, {"dx", 5.0}, {"dy", 5.0}, {"dz", 15.0}, {"boolean", "unite"}}}});
  CHECK_THAT(volumeOf(session, opposite), WithinAbs(volumeOf(session, bracket), 1e-6));
  CHECK_THAT(volumeOf(session, opposite), WithinAbs(4000.0 + 2000.0 + 375.0, 1e-6));

  // One undo takes the mirrored components away.
  call(session, "doc.undo", {{"doc", assembly}});
  CHECK(stateOf(session, assembly)["counts"]["components"] == 2);
  // Redo brings them back where they were, the opposite hand still following its original.
  call(session, "doc.redo", {{"doc", assembly}});
  CHECK(stateOf(session, assembly)["counts"]["components"] == 4);
  checkVector(centroid(image), {-centroid(second)[0].get<double>(), centroid(second)[1].get<double>(), centroid(second)[2].get<double>()}, 1e-6);

  // Reuse asked for a part symmetric about no plane: the same part, turned as its own XY plane would mirror it.
  const Json reused = call(session, "assembly.mirror", {{"doc", assembly}, {"components", ids({second})}, {"plane", yz}, {"types", {{std::to_string(second), "reuse"}}}});
  INFO(reused.dump());
  REQUIRE(reused.contains("components"));
  CHECK(reused["components"][0]["type"] == "reuse");
  CHECK(reused["components"][0]["doc"] == bracket);
  CHECK(stateOf(session, assembly)["counts"]["components"] == 5);
  const auto turnedCopy = reused["components"][0]["component"].get<std::uint32_t>();
  const Json at2 = centroid(second);
  checkVector(centroid(turnedCopy), {-at2[0].get<double>(), at2[1].get<double>(), -at2[2].get<double>()}, 1e-6);
  const Json turnedPlaced = componentOf(stateOf(session, assembly), turnedCopy)["transform"];
  const auto tx = turnedPlaced["x"].get<std::array<double, 3>>();
  const auto ty = turnedPlaced["y"].get<std::array<double, 3>>();
  const auto tz = turnedPlaced["z"].get<std::array<double, 3>>();
  CHECK_THAT(tx[0] * (ty[1] * tz[2] - ty[2] * tz[1]) - tx[1] * (ty[0] * tz[2] - ty[2] * tz[0]) + tx[2] * (ty[0] * tz[1] - ty[1] * tz[0]), WithinAbs(1.0, 1e-9));
  call(session, "doc.undo", {{"doc", assembly}});
  CHECK(stateOf(session, assembly)["counts"]["components"] == 4);
  CHECK_THAT(volumeOf(session, opposite), WithinAbs(4000.0 + 2000.0 + 375.0, 1e-6));
}

TEST_CASE("two components of one part mirrored into a new part share one opposite hand") {
  Session session{"test"};
  const auto bracket = blockPart(session, "bracket", 40.0, 10.0, 10.0);
  REQUIRE(call(session, "feature.add", {{"doc", bracket}, {"type", "block"},
                                        {"params", {{"origin", {0.0, 10.0, 0.0}}, {"dx", 10.0}, {"dy", 20.0}, {"dz", 10.0}, {"boolean", "unite"}}}})
              .contains("id"));
  REQUIRE(call(session, "feature.add", {{"doc", bracket}, {"type", "block"},
                                        {"params", {{"origin", {0.0, 0.0, 10.0}}, {"dx", 5.0}, {"dy", 5.0}, {"dz", 5.0}, {"boolean", "unite"}}}})
              .contains("id"));
  const auto assembly = newPart(session, "assembly");
  const auto first = addComponent(session, assembly, bracket, at(60.0, 0.0, 0.0));
  const auto second = addComponent(session, assembly, bracket, at(60.0, 50.0, 0.0));
  const auto third = addComponent(session, assembly, bracket, at(60.0, 100.0, 0.0));
  const Json yz = {{"type", "frame"}, {"frame", {{"origin", {0.0, 0.0, 0.0}}, {"x", {0.0, 1.0, 0.0}}, {"y", {0.0, 0.0, 1.0}}, {"normal", {1.0, 0.0, 0.0}}}}};
  const Json mirrored = call(session, "assembly.mirror", {{"doc", assembly}, {"components", ids({first, second, third})}, {"plane", yz},
                                                         {"types", {{std::to_string(third), "nonAssociative"}}}, {"prefix", "left_"}});
  INFO(mirrored.dump());
  REQUIRE(mirrored["components"].size() == 3);
  CHECK(mirrored["components"][0]["doc"] == mirrored["components"][1]["doc"]);
  CHECK(mirrored["components"][2]["doc"] != mirrored["components"][0]["doc"]);
  CHECK(call(session, "doc.state", {{"doc", mirrored["components"][0]["doc"]}})["part"]["name"] == "left_bracket");
  CHECK(stateOf(session, assembly)["counts"]["components"] == 6);
  // The second component sharing the opposite hand stands where the mirror of its original is, turned, not reflected.
  const auto shared = mirrored["components"][1]["component"].get<std::uint32_t>();
  const auto centroidOf = [&](std::uint32_t component) {
    return call(session, "measure.body", {{"doc", assembly}, {"occurrence", ids({component})}})["centroid"];
  };
  const Json from = centroidOf(second);
  checkVector(centroidOf(shared), {-from[0].get<double>(), from[1].get<double>(), from[2].get<double>()}, 1e-6);
  const Json sharedPlaced = componentOf(stateOf(session, assembly), shared)["transform"];
  const auto sx = sharedPlaced["x"].get<std::array<double, 3>>();
  const auto sy = sharedPlaced["y"].get<std::array<double, 3>>();
  const auto sz = sharedPlaced["z"].get<std::array<double, 3>>();
  CHECK_THAT(sx[0] * (sy[1] * sz[2] - sy[2] * sz[1]) - sx[1] * (sy[0] * sz[2] - sy[2] * sz[0]) + sx[2] * (sy[0] * sz[1] - sy[1] * sz[0]), WithinAbs(1.0, 1e-9));
  const auto copy = mirrored["components"][2]["doc"].get<std::uint32_t>();
  CHECK_THAT(volumeOf(session, copy), WithinAbs(4000.0 + 2000.0 + 125.0, 1e-6));
  // The unlinked copy keeps its shape when the original changes; the linked one follows.
  call(session, "feature.update", {{"doc", bracket}, {"id", 3}, {"params", {{"origin", {0.0, 0.0, 10.0}}, {"dx", 5.0}, {"dy", 5.0}, {"dz", 15.0}, {"boolean", "unite"}}}});
  CHECK_THAT(volumeOf(session, copy), WithinAbs(4000.0 + 2000.0 + 125.0, 1e-6));
  CHECK_THAT(volumeOf(session, mirrored["components"][0]["doc"].get<std::uint32_t>()), WithinAbs(4000.0 + 2000.0 + 375.0, 1e-6));
}

TEST_CASE("an explosion draws components elsewhere and leaves the assembly where it is") {
  Session session{"test"};
  const auto brick = blockPart(session, "brick", 10.0, 10.0, 10.0);
  const auto stack = newPart(session, "stack");
  const auto bottom = addComponent(session, stack, brick);
  const auto middle = addComponent(session, stack, brick, at(0.0, 0.0, 10.0));
  const auto top = addComponent(session, stack, brick, at(0.0, 0.0, 20.0));
  call(session, "constraint.add", {{"doc", stack}, {"type", "fix"}, {"a", whole(bottom)}});
  const Json touch = call(session, "constraint.add", {{"doc", stack}, {"type", "touchAlign"}, {"a", on(middle, face("box:1:zmin"))}, {"b", on(bottom, face("box:1:zmax"))}});
  REQUIRE(touch["status"] == "solved");
  const Json assembled = stateOf(session, stack);

  const Json created = call(session, "explosion.create", {{"doc", stack}});
  REQUIRE(created["id"] == 1);
  CHECK(stateOf(session, stack)["explosions"][0]["name"] == "Explosion 1");
  const Json moved = call(session, "explosion.move", {{"doc", stack}, {"id", 1}, {"components", ids({top})},
                                                       {"motion", {{"type", "delta"}, {"delta", {0.0, 0.0, 25.0}}}}});
  INFO(moved.dump());
  REQUIRE(moved.contains("occurrences"));
  checkVector(Json(originOf(moved["occurrences"][3]["matrix"])), {0.0, 0.0, 45.0});
  checkVector(Json(originOf(moved["occurrences"][2]["matrix"])), {0.0, 0.0, 10.0});
  // Nothing has moved in the assembly: transforms, solve and clashes are those of the assembled state.
  const Json after = stateOf(session, stack);
  CHECK(after["components"] == assembled["components"]);
  CHECK(call(session, "assembly.clearance", {{"doc", stack}})["pairs"].size() == 2);

  // Auto-explode along Z: spread by 15, in the order they stack, the lowest staying.
  const Json spread = call(session, "explosion.auto", {{"doc", stack}, {"id", 1}, {"components", ids({bottom, middle})}, {"distance", 15.0}, {"direction", {0.0, 0.0, 1.0}}});
  checkVector(Json(originOf(spread["occurrences"][1]["matrix"])), {0.0, 0.0, 0.0});
  checkVector(Json(originOf(spread["occurrences"][2]["matrix"])), {0.0, 0.0, 25.0});
  // A traceline from where the top brick is to where it is drawn.
  const Json traced = call(session, "explosion.addTraceline", {{"doc", stack}, {"id", 1}, {"component", top}});
  REQUIRE(traced["tracelines"].size() == 1);
  checkVector(traced["tracelines"][0]["points"][0], {5.0, 5.0, 25.0});
  checkVector(traced["tracelines"][0]["points"][1], {5.0, 5.0, 50.0});
  // Unexploded, the top brick is drawn where it is.
  const Json back = call(session, "explosion.unexplode", {{"doc", stack}, {"id", 1}, {"components", ids({top})}});
  checkVector(Json(originOf(back["occurrences"][3]["matrix"])), {0.0, 0.0, 20.0});
  CHECK(errorOf(call(session, "explosion.move", {{"doc", stack}, {"id", 1}, {"components", ids({9})}, {"motion", {{"type", "delta"}, {"delta", {1.0, 0.0, 0.0}}}}}))
            .find("there is none") != std::string::npos);
  // Saved with the assembly, undone like its other changes.
  const std::string file = call(session, "doc.save", {{"doc", stack}})["content"].get<std::string>();
  Session other{"test"};
  const auto reopened = call(other, "doc.load", {{"content", file}})["doc"].get<std::uint32_t>();
  CHECK(call(other, "explosion.state", {{"doc", reopened}, {"id", 1}})["tracelines"].size() == 1);
  call(session, "doc.undo", {{"doc", stack}});
  CHECK(call(session, "explosion.state", {{"doc", stack}, {"id", 1}})["offsets"].size() == 3);
  REQUIRE(errorOf(call(session, "explosion.remove", {{"doc", stack}, {"id", 1}})).empty());
  CHECK(stateOf(session, stack)["explosions"].empty());
  CHECK(errorOf(call(session, "explosion.state", {{"doc", stack}, {"id", 1}})).find("unknown explosion") != std::string::npos);
}

TEST_CASE("a link broken, then undone and redone: it follows its source again, then keeps what it copied") {
  Pair p;
  REQUIRE(p.link({{"kind", "body"}, {"source", whole(p.first)}}).contains("id"));
  REQUIRE(errorOf(call(p.session, "feature.update", {{"doc", p.b}, {"id", 1}, {"params", {{"associative", false}}}})).empty());
  CHECK(feature(p.session, p.b, 1)["info"]["link"]["state"] == "unlinked");
  call(p.session, "feature.update", {{"doc", p.a}, {"id", 1}, {"params", {{"dx", 20.0}, {"dy", 20.0}, {"dz", 30.0}}}});
  CHECK_THAT(volumeOf(p.session, p.b), WithinAbs(6000.0, 1e-6));

  REQUIRE(errorOf(call(p.session, "doc.undo", {{"doc", p.b}})).empty());
  const Json linked = feature(p.session, p.b, 1);
  CHECK(linked["params"].value("associative", true));
  CHECK(linked["info"]["link"]["state"] == "upToDate");
  CHECK_THAT(volumeOf(p.session, p.b), WithinAbs(12000.0, 1e-6));
  CHECK(call(p.session, "doc.state", {{"doc", p.b}})["bodies"][0]["stats"]["faces"] == 6);

  REQUIRE(errorOf(call(p.session, "doc.redo", {{"doc", p.b}})).empty());
  CHECK(!feature(p.session, p.b, 1)["params"].value("associative", true));
  CHECK(feature(p.session, p.b, 1)["info"]["link"]["state"] == "unlinked");
  // Redo gives back the copy as it was broken, not the one Undo let it follow to.
  CHECK_THAT(volumeOf(p.session, p.b), WithinAbs(6000.0, 1e-6));
  call(p.session, "feature.update", {{"doc", p.a}, {"id", 1}, {"params", {{"dx", 30.0}, {"dy", 20.0}, {"dz", 30.0}}}});
  CHECK_THAT(volumeOf(p.session, p.b), WithinAbs(6000.0, 1e-6));
}

namespace {

Json partEntry(Session& session, std::uint32_t assembly, std::uint32_t doc) {
  const Json state = call(session, "assembly.state", {{"doc", assembly}});
  for (const Json& part : state["parts"]) {
    if (part["doc"] == doc) {
      return part;
    }
  }
  return {};
}

}  // namespace

TEST_CASE("the parts of the assembly state say whether they are saved, how many links they read and which are out of date") {
  Pair p;
  REQUIRE(p.link({{"kind", "body"}, {"source", whole(p.first)}})["id"] == 1);
  Json b = partEntry(p.session, p.assembly, p.b);
  INFO(b.dump());
  CHECK(b["saved"] == false);
  CHECK(b["links"] == 1);
  CHECK(b["outOfDate"] == Json::array());
  CHECK(partEntry(p.session, p.assembly, p.a)["links"] == 0);

  // Saving the assembly to a file saves its parts, none of them changed.
  const Json revision = b["revision"];
  call(p.session, "doc.save", {{"doc", p.assembly}, {"file", true}});
  for (const std::uint32_t doc : {p.a, p.b, p.assembly}) {
    CHECK(partEntry(p.session, p.assembly, doc)["saved"] == true);
  }
  CHECK(partEntry(p.session, p.assembly, p.b)["revision"] == revision);

  // The body linked goes: out of date, in the words of the link.
  call(p.session, "feature.suppress", {{"doc", p.a}, {"id", 1}, {"suppressed", true}});
  b = partEntry(p.session, p.assembly, p.b);
  REQUIRE(b["outOfDate"].size() == 1);
  CHECK(b["outOfDate"][0].get<std::string>().starts_with("the link is broken: "));
  call(p.session, "feature.suppress", {{"doc", p.a}, {"id", 1}, {"suppressed", false}});
  CHECK(partEntry(p.session, p.assembly, p.b)["outOfDate"] == Json::array());

  // An unlinked link still counts, and is never out of date.
  REQUIRE(errorOf(call(p.session, "feature.update", {{"doc", p.b}, {"id", 1}, {"params", {{"associative", false}}}})).empty());
  call(p.session, "feature.suppress", {{"doc", p.a}, {"id", 1}, {"suppressed", true}});
  b = partEntry(p.session, p.assembly, p.b);
  CHECK(b["links"] == 1);
  CHECK(b["outOfDate"] == Json::array());
}

TEST_CASE("the links of the session list every reference across parts with its state") {
  Pair p;
  REQUIRE(errorOf(p.link({{"kind", "body"}, {"source", whole(p.first)}})).empty());
  REQUIRE(errorOf(call(p.session, "expression.add", {{"doc", p.a}, {"name", "len"}, {"formula", "12"}, {"unit", "length"}})).empty());
  REQUIRE(errorOf(call(p.session, "expression.add", {{"doc", p.b}, {"name", "twice"}, {"formula", R"("a"::len * 2)"}, {"unit", "length"}})).empty());
  const auto entries = [&] { return call(p.session, "session.links", Json::object())["links"]; };
  const auto ofKind = [](const Json& links, const std::string& kind) {
    for (const Json& entry : links) {
      if (entry["kind"] == kind) {
        return entry;
      }
    }
    return Json();
  };
  Json links = entries();
  INFO(links.dump(1));
  REQUIRE(links.size() == 2);
  const Json geometry = ofKind(links, "geometry");
  CHECK(geometry["doc"] == p.b);
  CHECK(geometry["feature"] == 1);
  CHECK(geometry["source"] == "a");
  CHECK(geometry["state"] == "upToDate");
  const Json expression = ofKind(links, "expression");
  CHECK(expression["holders"] == Json::array({"twice"}));
  CHECK(expression["token"] == R"("a"::len)");
  CHECK_THAT(expression["value"].get<double>(), WithinAbs(12.0, 1e-12));
  CHECK(expression["state"] == "upToDate");

  REQUIRE(errorOf(call(p.session, "feature.update", {{"doc", p.b}, {"id", 1}, {"params", {{"associative", false}}}})).empty());
  links = call(p.session, "session.updateLinks", Json::object())["links"];
  CHECK(ofKind(links, "geometry")["state"] == "unlinked");
  CHECK(ofKind(links, "expression")["state"] == "upToDate");
  CHECK(ofKind(links, "expression")["length"] == 1);
  REQUIRE(errorOf(call(p.session, "expression.add", {{"doc", p.a}, {"name", "lenx"}, {"formula", "3"}, {"unit", "length"}})).empty());
  REQUIRE(errorOf(call(p.session, "expression.add", {{"doc", p.b}, {"name", "third"}, {"formula", R"("a"::lenx + 1)"}, {"unit", "length"}})).empty());
  links = entries();
  REQUIRE(links.size() == 3);
  for (const Json& entry : links) {
    if (entry["kind"] == "expression") {
      CHECK(entry["holders"] == Json::array({entry["expression"] == "len" ? "twice" : "third"}));
    }
  }

  // Closed, the source is not loaded at once, before anything reads the links again.
  REQUIRE(errorOf(call(p.session, "feature.update", {{"doc", p.b}, {"id", 1}, {"params", {{"associative", true}}}})).empty());
  REQUIRE(call(p.session, "doc.close", {{"doc", p.a}})["closed"] == true);
  links = entries();
  CHECK(ofKind(links, "geometry")["state"] == "notLoaded");
  CHECK(ofKind(links, "expression")["state"] == "notLoaded");
  CHECK(ofKind(links, "expression")["sourceLoaded"] == false);
}
