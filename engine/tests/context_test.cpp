// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <numbers>

#include "assembly_support.hpp"

// Working in the context of an assembly: reference sets, the work part, new
// components made in place, and patterns of components.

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

std::uint32_t featureCount(Session& session, std::uint32_t doc) {
  return static_cast<std::uint32_t>(call(session, "doc.state", {{"doc", doc}})["features"].size());
}

Json occurrenceOf(const Json& state, const Json& path) {
  for (const Json& occurrence : state["occurrences"]) {
    if (occurrence["path"] == path) {
      return occurrence;
    }
  }
  return {};
}

// The origin of the placement a matrix holds.
std::array<double, 3> originOf(const Json& matrix) { return {matrix[12].get<double>(), matrix[13].get<double>(), matrix[14].get<double>()}; }

double volumeOf(Session& session, std::uint32_t doc) { return call(session, "doc.state", {{"doc", doc}})["stats"]["volume"].get<double>(); }

}  // namespace

TEST_CASE("a component that shows its Empty reference set is neither drawn, picked, measured nor checked for clashes") {
  Session session{"test"};
  const auto brick = blockPart(session, "brick", 10.0, 20.0, 30.0);
  const auto wall = newPart(session, "wall");
  addComponent(session, wall, brick);
  addComponent(session, wall, brick, at(5.0, 0.0, 0.0));
  addComponent(session, wall, brick, at(100.0, 0.0, 0.0));
  // The first two overlap by half.
  CHECK(call(session, "assembly.clearance", {{"doc", wall}})["pairs"].size() == 1);
  REQUIRE(errorOf(call(session, "component.update", {{"doc", wall}, {"component", 2}, {"referenceSet", "empty"}})).empty());
  const Json state = stateOf(session, wall);
  CHECK(occurrenceOf(state, ids({2}))["faceCount"] == 0);
  CHECK(occurrenceOf(state, ids({2}))["referenceSet"] == "empty");
  // Ids skip it: the third brick follows the first directly.
  CHECK(occurrenceOf(state, ids({3}))["faceBase"] == 6);
  CHECK(call(session, "assembly.pick", {{"doc", wall}, {"type", "face"}, {"id", 7}})["occurrence"] == ids({3}));
  CHECK(call(session, "assembly.clearance", {{"doc", wall}})["pairs"].empty());
  CHECK(errorOf(call(session, "assembly.interference", {{"doc", wall}, {"a", ids({1})}, {"b", ids({2})}})).find("Empty reference set") != std::string::npos);
  CHECK(errorOf(call(session, "measure.distance", {{"doc", wall}, {"a", whole(1)}, {"b", whole(2)}})).find("Empty reference set") != std::string::npos);
  const Json mass = call(session, "measure.body", {{"doc", wall}, {"assembly", true}});
  CHECK(mass["bodies"] == 2);
  CHECK_THAT(mass["volume"].get<double>(), WithinAbs(12000.0, 1e-6));
  // Model again: everything comes back.
  call(session, "component.update", {{"doc", wall}, {"component", 2}, {"referenceSet", "model"}});
  CHECK(occurrenceOf(stateOf(session, wall), ids({3}))["faceBase"] == 12);
  CHECK(call(session, "measure.body", {{"doc", wall}, {"assembly", true}})["bodies"] == 3);
}

TEST_CASE("features sent to an assembly whose work part is a component go to that part, read in the coordinates of the assembly") {
  Session session{"test"};
  const auto plate = blockPart(session, "plate", 100.0, 50.0, 10.0);
  const auto top = newPart(session, "top");
  const auto assembly = newPart(session, "assembly");
  addComponent(session, assembly, plate);
  addComponent(session, assembly, top, at(0.0, 0.0, 10.0));

  CHECK(stateOf(session, assembly)["workPart"]["occurrence"] == Json::array());
  const Json work = call(session, "assembly.setWorkPart", {{"doc", assembly}, {"occurrence", ids({2})}});
  INFO(work.dump());
  CHECK(work["workPart"]["doc"] == top);
  checkVector(Json(originOf(work["workPart"]["matrix"])), {0.0, 0.0, 10.0});
  CHECK(stateOf(session, assembly)["workPart"]["occurrence"] == ids({2}));

  // A block whose corner is given in the coordinates of the assembly lands in the part, 10 lower.
  const Json added = call(session, "feature.add",
                          {{"doc", assembly},
                           {"type", "block"},
                           {"params", {{"origin", {{"type", "point"}, {"at", {20.0, 20.0, 10.0}}, {"relativeTo", "displayed"}}}, {"dx", 10.0}, {"dy", 10.0}, {"dz", 5.0}}}});
  INFO(added.dump());
  REQUIRE(added.contains("id"));
  CHECK(added["doc"] == top);
  CHECK(call(session, "doc.state", {{"doc", assembly}})["features"].empty());
  const Json body = call(session, "measure.body", {{"doc", top}});
  checkVector(body["centroid"], {25.0, 25.0, 2.5});

  // A sketch on the top face of the plate, another component: the face is linked into the part first.
  const Json sketch = call(session, "feature.add",
                           {{"doc", assembly}, {"type", "sketch"}, {"params", {{"plane", on(1, face("box:1:zmax"))}, {"entities", Json::array()}, {"constraints", Json::array()}}}});
  INFO(sketch.dump());
  REQUIRE(sketch.contains("id"));
  CHECK(sketch["id"] == 3);
  const Json link = feature(session, top, 2);
  CHECK(link["type"] == "waveLink");
  CHECK(link["params"]["kind"] == "face");
  CHECK(link["info"]["link"]["state"] == "upToDate");
  CHECK(feature(session, top, 3)["params"]["plane"] == Json{{"type", "face"}, {"name", "link:2:box:1:zmax"}, {"body", "2"}});
  // The plate's top is the plane z = 0 of the part, which stands on it.
  checkVector(feature(session, top, 3)["info"]["frame"]["origin"], {0.0, 0.0, 0.0});
  CHECK(feature(session, top, 3)["dependsOn"] == ids({2}));

  // The plate grows: its top, and the sketch on it, rise in the part.
  REQUIRE(errorOf(call(session, "feature.update", {{"doc", plate}, {"id", 1}, {"params", {{"dx", 100.0}, {"dy", 50.0}, {"dz", 25.0}}}})).empty());
  checkVector(feature(session, top, 3)["info"]["frame"]["origin"], {0.0, 0.0, 15.0});
  CHECK_THAT(call(session, "measure.area", {{"doc", top}, {"entity", face("link:2:box:1:zmax")}})["area"].get<double>(), WithinAbs(5000.0, 1e-6));

  // The link and the sketch were one step: one undo takes both away.
  REQUIRE(errorOf(call(session, "doc.undo", {{"doc", top}})).empty());
  CHECK(featureCount(session, top) == 1);
  REQUIRE(errorOf(call(session, "doc.redo", {{"doc", top}})).empty());
  CHECK(featureCount(session, top) == 3);

  // A refused feature leaves no link behind.
  const Json refused = call(session, "feature.add",
                            {{"doc", assembly}, {"type", "extrude"}, {"params", {{"sketch", 3}, {"end", 0.0}, {"target", on(1, Json())}}}});
  CHECK(!errorOf(refused).empty());
  CHECK(featureCount(session, top) == 3);

  // Back to the assembly: features go to it again.
  call(session, "assembly.setWorkPart", {{"doc", assembly}, {"occurrence", Json::array()}});
  CHECK(call(session, "feature.add", {{"doc", assembly}, {"type", "block"}, {"params", {{"dx", 1.0}, {"dy", 1.0}, {"dz", 1.0}}}})["doc"].is_null());
  CHECK(featureCount(session, assembly) == 1);

  // A work part that leaves the assembly is the assembly again.
  call(session, "assembly.setWorkPart", {{"doc", assembly}, {"occurrence", ids({2})}});
  call(session, "component.update", {{"doc", assembly}, {"component", 2}, {"suppressed", true}});
  CHECK(errorOf(call(session, "feature.add", {{"doc", assembly}, {"type", "block"}, {"params", {{"dx", 1.0}, {"dy", 1.0}, {"dz", 1.0}}}}))
            .find("no longer shown") != std::string::npos);
  CHECK(stateOf(session, assembly)["workPart"]["occurrence"] == Json::array());
  CHECK(errorOf(call(session, "assembly.setWorkPart", {{"doc", assembly}, {"occurrence", ids({9})}})).find("no such component") != std::string::npos);
}

TEST_CASE("a hole made in a work part stands where its point is picked in the assembly, in the coordinates of the part") {
  Session session{"test"};
  const auto base = blockPart(session, "base", 200.0, 60.0, 5.0);
  const auto plate = blockPart(session, "plate", 40.0, 30.0, 10.0);
  const auto assembly = newPart(session, "assembly");
  addComponent(session, assembly, base);
  addComponent(session, assembly, plate, at(100.0, 0.0, 5.0));
  REQUIRE(call(session, "assembly.setWorkPart", {{"doc", assembly}, {"occurrence", ids({2})}}).contains("workPart"));
  const double solid = 40.0 * 30.0 * 10.0;
  const double bore = std::numbers::pi * 9.0 * 10.0;
  // The centroid of the plate along one axis, with bores of radius 3 through it at the places given.
  const auto centroid = [&](double middle, const std::vector<double>& places) {
    double moment = solid * middle;
    for (const double place : places) {
      moment -= bore * place;
    }
    return moment / (solid - bore * static_cast<double>(places.size()));
  };
  const auto centroidOf = [&](std::size_t axis) { return call(session, "measure.body", {{"doc", plate}})["centroid"][axis].get<double>(); };

  // A point on the top face, clicked in the assembly at x 110: x 10 in the plate.
  const Json clicked = {{"type", "point"}, {"at", {110.0, 10.0, 15.0}}, {"relativeTo", "displayed"}};
  const Json params = {{"points", Json::array({clicked})}, {"diameter", 6.0}, {"depthLimit", "throughBody"}, {"direction", "normalToFace"}};
  const Json previewed = call(session, "feature.preview", {{"doc", assembly}, {"id", 0}, {"type", "hole"}, {"params", params}});
  INFO(previewed.dump());
  CHECK(errorOf(previewed).empty());
  const Json added = call(session, "feature.add", {{"doc", assembly}, {"type", "hole"}, {"params", params}});
  INFO(added.dump());
  REQUIRE(added.contains("id"));
  CHECK(added["doc"] == plate);
  CHECK(call(session, "doc.state", {{"doc", assembly}})["features"].empty());
  CHECK_THAT(volumeOf(session, plate), WithinAbs(solid - bore, 1e-4));
  CHECK_THAT(centroidOf(0), WithinAbs(centroid(20.0, {10.0}), 1e-4));
  CHECK_THAT(centroidOf(1), WithinAbs(centroid(15.0, {10.0}), 1e-4));
  CHECK_THAT(volumeOf(session, base), WithinAbs(200.0 * 60.0 * 5.0, 1e-6));

  // A sketch of the work part with a point at 30, 20, and a hole on it: the sketch is the part's, whatever the placement.
  const Json sketch = {{"plane", {{"type", "datum"}, {"name", "XY"}}},
                       {"entities", Json::array({{{"id", 1}, {"type", "point"}, {"x", 30.0}, {"y", 20.0}}})},
                       {"constraints", Json::array()}};
  const Json sketched = call(session, "feature.add", {{"doc", assembly}, {"type", "sketch"}, {"params", sketch}});
  INFO(sketched.dump());
  REQUIRE(sketched.contains("id"));
  const Json holed = call(session, "feature.add",
                          {{"doc", assembly}, {"type", "hole"}, {"params", {{"sketch", sketched["id"]}, {"diameter", 6.0}, {"depthLimit", "throughBody"}}}});
  INFO(holed.dump());
  REQUIRE(holed.contains("id"));
  CHECK_THAT(volumeOf(session, plate), WithinAbs(solid - 2.0 * bore, 1e-4));
  CHECK_THAT(centroidOf(0), WithinAbs(centroid(20.0, {10.0, 30.0}), 1e-4));
  CHECK_THAT(centroidOf(1), WithinAbs(centroid(15.0, {10.0, 20.0}), 1e-4));
  CHECK(call(session, "doc.state", {{"doc", plate}})["stats"]["faces"] == 8);

  // One undo takes the second hole away, in the work part.
  REQUIRE(errorOf(call(session, "doc.undo", {{"doc", plate}})).empty());
  CHECK_THAT(volumeOf(session, plate), WithinAbs(solid - bore, 1e-4));
}

TEST_CASE("a new component is an empty part placed in the assembly, or one the bodies chosen are moved into") {
  Session session{"test"};
  const auto assembly = newPart(session, "assembly");
  REQUIRE(call(session, "feature.add", {{"doc", assembly}, {"type", "block"}, {"params", {{"origin", {10.0, 0.0, 0.0}}, {"dx", 10.0}, {"dy", 20.0}, {"dz", 30.0}}}})["id"] == 1);
  call(session, "body.setAttributes", {{"doc", assembly}, {"body", "1"}, {"attributes", {{"color", {1.0, 0.0, 0.0}}}}});

  const Json empty = call(session, "component.create", {{"doc", assembly}, {"name", "cover"}});
  INFO(empty.dump());
  REQUIRE(empty.contains("id"));
  CHECK(call(session, "doc.state", {{"doc", empty["doc"]}})["features"].empty());
  CHECK(componentOf(stateOf(session, assembly), empty["id"])["name"] == "cover");

  const std::size_t before = featureCount(session, assembly);
  const Json moved = call(session, "component.create", {{"doc", assembly}, {"name", "block"}, {"bodies", {"1"}}, {"transform", at(5.0, 0.0, 0.0)}});
  INFO(moved.dump());
  REQUIRE(moved.contains("doc"));
  const auto part = moved["doc"].get<std::uint32_t>();
  // The body is in the new part, where it was in the assembly once the component is placed; it has left the assembly.
  CHECK_THAT(volumeOf(session, part), WithinAbs(6000.0, 1e-6));
  checkVector(call(session, "measure.body", {{"doc", part}})["centroid"], {10.0, 10.0, 15.0});
  checkVector(call(session, "measure.body", {{"doc", assembly}, {"occurrence", ids({moved["id"].get<std::uint32_t>()})}})["centroid"], {15.0, 10.0, 15.0});
  CHECK(call(session, "doc.state", {{"doc", assembly}})["bodies"].empty());
  CHECK(featureCount(session, assembly) == before + 1);
  CHECK(feature(session, assembly, moved["deleted"].get<std::uint32_t>())["type"] == "deleteBody");
  // Without its history, and with its colour.
  const Json copy = feature(session, part, moved["features"][0].get<std::uint32_t>());
  CHECK(copy["info"]["link"]["state"] == "unlinked");
  CHECK(call(session, "doc.state", {{"doc", part}})["bodies"].size() == 1);
  const Json names = call(session, "doc.names", {{"doc", part}});
  CHECK(names["faces"][0].get<std::string>().starts_with("link:1:box:1:"));

  // One undo puts the body back and takes the component away; the part stays open.
  REQUIRE(errorOf(call(session, "doc.undo", {{"doc", assembly}})).empty());
  CHECK(call(session, "doc.state", {{"doc", assembly}})["bodies"].size() == 1);
  CHECK(stateOf(session, assembly)["counts"]["components"] == 1);
  CHECK(errorOf(call(session, "component.create", {{"doc", assembly}, {"bodies", {"7"}}})).find("no body 7") != std::string::npos);
}

TEST_CASE("a part without components made the work part takes new components, and bodies of the displayed assembly stay out of it") {
  Session session{"test"};
  const auto plate = blockPart(session, "plate", 40.0, 30.0, 10.0);
  const auto assembly = newPart(session, "assembly");
  REQUIRE(call(session, "feature.add", {{"doc", assembly}, {"type", "block"}, {"params", {{"dx", 5.0}, {"dy", 5.0}, {"dz", 5.0}}}})["id"] == 1);
  addComponent(session, assembly, plate, at(100.0, 0.0, 0.0));
  REQUIRE(call(session, "assembly.setWorkPart", {{"doc", assembly}, {"occurrence", ids({1})}}).contains("workPart"));

  // Constraints still belong to the displayed assembly while the work part holds no components.
  const Json fixed = call(session, "constraint.add", {{"doc", assembly}, {"type", "fix"}, {"a", whole(1)}});
  INFO(fixed.dump());
  CHECK(fixed["status"] == "solved");
  CHECK_FALSE(fixed.contains("assembly"));
  CHECK(stateOf(session, assembly)["constraints"].size() == 1);

  // Its own body is named "1" too: a name given in the displayed assembly is never looked up in it.
  const Json refused = call(session, "component.create", {{"doc", assembly}, {"name", "lid"}, {"bodies", {"1"}}});
  CHECK(errorOf(refused).find("bodies cannot be moved into a new component") != std::string::npos);
  CHECK(call(session, "doc.state", {{"doc", plate}})["bodies"].size() == 1);
  CHECK(call(session, "doc.state", {{"doc", assembly}})["bodies"].size() == 1);

  const Json made = call(session, "component.create", {{"doc", assembly}, {"name", "lid"}, {"origin", "absolute"}});
  INFO(made.dump());
  REQUIRE(made.contains("id"));
  CHECK(made["assembly"] == plate);
  CHECK(stateOf(session, plate)["counts"]["components"] == 1);
  const Json shown = stateOf(session, assembly);
  CHECK(shown["counts"]["components"] == 1);
  // At the origin of the work part, which stands at x 100 in the assembly.
  const auto origin = originOf(occurrenceOf(shown, ids({1, made["id"].get<std::uint32_t>()}))["matrix"]);
  CHECK_THAT(origin[0], WithinAbs(100.0, 1e-9));

  const Json added = call(session, "component.add", {{"doc", assembly}, {"part", {{"new", true}, {"name", "pin"}}}, {"transform", at(5.0, 0.0, 0.0)}});
  CHECK(added["assembly"] == plate);
  CHECK(stateOf(session, plate)["counts"]["components"] == 2);
}

TEST_CASE("component.update of several components suppresses them all as one step of undo") {
  Session session{"test"};
  const auto plate = blockPart(session, "plate", 40.0, 30.0, 10.0);
  const auto assembly = newPart(session, "assembly");
  addComponent(session, assembly, plate);
  addComponent(session, assembly, plate, at(50.0, 0.0, 0.0));
  addComponent(session, assembly, plate, at(100.0, 0.0, 0.0));
  REQUIRE(errorOf(call(session, "component.update", {{"doc", assembly}, {"components", {1, 3}}, {"suppressed", true}})).empty());
  CHECK(stateOf(session, assembly)["counts"]["suppressed"] == 2);
  REQUIRE(errorOf(call(session, "doc.undo", {{"doc", assembly}})).empty());
  CHECK(stateOf(session, assembly)["counts"]["suppressed"] == 0);
  CHECK(errorOf(call(session, "component.update", {{"doc", assembly}, {"components", {1}}, {"name", "x"}})).find("only suppressed, visible and the display override") != std::string::npos);
  CHECK(errorOf(call(session, "component.update", {{"doc", assembly}, {"components", {9}}, {"suppressed", true}})).empty() == false);
}

TEST_CASE("a pattern of components places copies along a line, round an axis, or where a pattern feature puts its instances") {
  Session session{"test"};
  // A bar with a hole at x = 10, repeated 3 times 30 apart: holes at 10, 40, 70.
  const auto casing = blockPart(session, "casing", 100.0, 20.0, 10.0);
  REQUIRE(call(session, "feature.add", {{"doc", casing}, {"type", "cylinder"},
                                        {"params", {{"point", {10.0, 10.0, 0.0}}, {"diameter", 5.0}, {"height", 10.0}, {"boolean", "subtract"}}}})["id"] == 2);
  REQUIRE(call(session, "feature.add", {{"doc", casing}, {"type", "pattern"},
                                        {"params", {{"features", {2}}, {"layout", "linear"},
                                                    {"direction1", {{"direction", {{"type", "datum"}, {"name", "X"}}}, {"count", 3}, {"pitch", 30.0}}}}}})["id"] == 3);
  const auto bolt = cylinderPart(session, "bolt", 5.0, 20.0);
  const auto assembly = newPart(session, "assembly");
  addComponent(session, assembly, casing);
  const auto seed = addComponent(session, assembly, bolt, at(10.0, 10.0, 0.0));

  const Json followed = call(session, "componentPattern.add",
                             {{"doc", assembly}, {"seed", seed}, {"layout", "reference"}, {"reference", {{"occurrence", ids({1})}, {"feature", 3}}}});
  INFO(followed.dump());
  REQUIRE(followed.contains("components"));
  REQUIRE(followed["components"].size() == 2);
  const auto origins = [&](const Json& components) {
    std::vector<double> xs;
    const Json state = stateOf(session, assembly);
    for (const Json& id : components) {
      xs.push_back(originOf(componentOf(state, id.get<std::uint32_t>())["matrix"])[0]);
    }
    return xs;
  };
  CHECK(origins(followed["components"]) == std::vector<double>{40.0, 70.0});
  CHECK(componentOf(stateOf(session, assembly), followed["components"][0].get<std::uint32_t>())["pattern"] == followed["id"]);
  CHECK(componentOf(stateOf(session, assembly), followed["components"][0].get<std::uint32_t>())["position"] == "fixed");

  // The hole pattern changes: four holes 25 apart; the bolts follow.
  REQUIRE(errorOf(call(session, "feature.update", {{"doc", casing}, {"id", 3},
                                                   {"params", {{"features", {2}}, {"layout", "linear"},
                                                               {"direction1", {{"direction", {{"type", "datum"}, {"name", "X"}}}, {"count", 4}, {"pitch", 25.0}}}}}}))
              .empty());
  Json state = stateOf(session, assembly);
  REQUIRE(state["patterns"].size() == 1);
  CHECK(state["patterns"][0]["error"] == "");
  CHECK(origins(state["patterns"][0]["components"]) == std::vector<double>{35.0, 60.0, 85.0});
  CHECK(state["counts"]["components"] == 5);
  // The casing turned a quarter: the holes now run along Y, and so do the bolts from the seed.
  call(session, "component.setTransform", {{"doc", assembly}, {"component", 1}, {"transform", {{"x", {0.0, 1.0, 0.0}}, {"y", {-1.0, 0.0, 0.0}}}}});
  state = stateOf(session, assembly);
  checkVector(Json(originOf(componentOf(state, state["patterns"][0]["components"][0].get<std::uint32_t>())["matrix"])), {10.0, 35.0, 0.0});
  call(session, "component.setTransform", {{"doc", assembly}, {"component", 1}, {"transform", at(0.0, 0.0, 0.0)}});

  // An instance goes where the pattern puts it.
  const auto instance = followed["components"][0].get<std::uint32_t>();
  CHECK(errorOf(call(session, "component.setTransform", {{"doc", assembly}, {"component", instance}, {"transform", at(0.0, 0.0, 0.0)}}))
            .find("instance of a component pattern") != std::string::npos);
  CHECK(errorOf(call(session, "component.remove", {{"doc", assembly}, {"component", instance}})).find("instance of a component pattern") != std::string::npos);
  // The pattern feature suppressed: the instances stay, and the pattern says why it cannot follow.
  call(session, "feature.suppress", {{"doc", casing}, {"id", 3}, {"suppressed", true}});
  state = stateOf(session, assembly);
  CHECK(state["patterns"][0]["error"].get<std::string>().find("is not built") != std::string::npos);
  CHECK(state["counts"]["components"] == 5);
  call(session, "feature.suppress", {{"doc", casing}, {"id", 3}, {"suppressed", false}});

  // Linear and circular patterns, in the assembly's own terms.
  const Json row = call(session, "componentPattern.add",
                        {{"doc", assembly}, {"seed", seed}, {"layout", "linear"},
                         {"direction1", {{"direction", {0.0, 1.0, 0.0}}, {"count", 3}, {"pitch", "2*15"}}}});
  INFO(row.dump());
  REQUIRE(row["components"].size() == 2);
  state = stateOf(session, assembly);
  checkVector(Json(originOf(componentOf(state, row["components"][1].get<std::uint32_t>())["matrix"])), {10.0, 70.0, 0.0});
  const Json ring = call(session, "componentPattern.add",
                         {{"doc", assembly}, {"seed", seed}, {"layout", "circular"},
                          {"axis", {{"point", {0.0, 0.0, 0.0}}, {"direction", {0.0, 0.0, 1.0}}}}, {"angular", {{"count", 4}, {"spacing", "countAndSpan"}, {"span", 360.0}}}});
  INFO(ring.dump());
  REQUIRE(ring["components"].size() == 3);
  state = stateOf(session, assembly);
  const Json quarter = componentOf(state, ring["components"][0].get<std::uint32_t>())["matrix"];
  checkVector(Json(originOf(quarter)), {-10.0, 10.0, 0.0});
  CHECK_THAT(quarter[1].get<double>(), WithinAbs(1.0, 1e-12));
  // The seed moves: every instance of its patterns moves with it.
  call(session, "component.setTransform", {{"doc", assembly}, {"component", seed}, {"transform", at(20.0, 10.0, 0.0)}});
  state = stateOf(session, assembly);
  checkVector(Json(originOf(componentOf(state, row["components"][1].get<std::uint32_t>())["matrix"])), {20.0, 70.0, 0.0});
  checkVector(Json(originOf(componentOf(state, ring["components"][1].get<std::uint32_t>())["matrix"])), {-20.0, -10.0, 0.0});
  // A refused pattern changes nothing.
  CHECK(!errorOf(call(session, "componentPattern.add", {{"doc", assembly}, {"seed", seed}, {"layout", "linear"},
                                                        {"direction1", {{"direction", {0.0, 1.0, 0.0}}, {"count", 3}, {"pitch", 0.0}}}}))
             .empty());
  CHECK(stateOf(session, assembly)["patterns"].size() == 3);

  // Saved and opened again in another session, the patterns are still followed.
  const std::string file = call(session, "doc.save", {{"doc", assembly}})["content"].get<std::string>();
  Session other{"test"};
  const auto reopened = call(other, "doc.load", {{"content", file}})["doc"].get<std::uint32_t>();
  CHECK(stateOf(other, reopened)["counts"]["components"] == 10);
  CHECK(stateOf(other, reopened)["patterns"][0]["error"] == "");

  // Removing a pattern removes its instances; undo brings them back.
  REQUIRE(errorOf(call(session, "componentPattern.remove", {{"doc", assembly}, {"id", ring["id"]}})).empty());
  CHECK(stateOf(session, assembly)["counts"]["components"] == 7);
  call(session, "doc.undo", {{"doc", assembly}});
  CHECK(stateOf(session, assembly)["counts"]["components"] == 10);
  // The seed removed takes its patterns and their instances with it.
  REQUIRE(errorOf(call(session, "component.remove", {{"doc", assembly}, {"component", seed}})).empty());
  state = stateOf(session, assembly);
  CHECK(state["counts"]["components"] == 1);
  CHECK(state["patterns"].empty());
}
