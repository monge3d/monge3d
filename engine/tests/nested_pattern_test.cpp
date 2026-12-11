// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <algorithm>
#include <chrono>
#include <numbers>

#include "assembly_support.hpp"

using namespace assembled;

namespace {

using Point = std::array<double, 3>;

// An L: a block with a lump on one end, symmetric about no plane, mirrored into a new part by default.
std::uint32_t bracketPart(Session& session) {
  const auto bracket = blockPart(session, "bracket", 40.0, 10.0, 10.0);
  REQUIRE(call(session, "feature.add", {{"doc", bracket}, {"type", "block"},
                                        {"params", {{"origin", {0.0, 10.0, 0.0}}, {"dx", 10.0}, {"dy", 20.0}, {"dz", 10.0}, {"boolean", "unite"}}}})
              .contains("id"));
  REQUIRE(call(session, "feature.add", {{"doc", bracket}, {"type", "block"},
                                        {"params", {{"origin", {0.0, 0.0, 10.0}}, {"dx", 5.0}, {"dy", 5.0}, {"dz", 5.0}, {"boolean", "unite"}}}})
              .contains("id"));
  return bracket;
}

double determinant(const Json& transform) {
  const auto x = transform.at("x").get<std::array<double, 3>>();
  const auto y = transform.at("y").get<std::array<double, 3>>();
  const auto z = transform.at("z").get<std::array<double, 3>>();
  return x[0] * (y[1] * z[2] - y[2] * z[1]) - x[1] * (y[0] * z[2] - y[2] * z[0]) + x[2] * (y[0] * z[1] - y[1] * z[0]);
}

// Rounded to a thousandth so that places can be compared as sets.
Point rounded(const Point& p) {
  return {std::round(p[0] * 1000.0) / 1000.0 + 0.0, std::round(p[1] * 1000.0) / 1000.0 + 0.0, std::round(p[2] * 1000.0) / 1000.0 + 0.0};
}

std::vector<Point> originsOf(Session& session, std::uint32_t assembly) {
  std::vector<Point> found;
  const Json state = stateOf(session, assembly);
  for (const Json& component : state["components"]) {
    const Json& m = component["matrix"];
    found.push_back(rounded({m[12].get<double>(), m[13].get<double>(), m[14].get<double>()}));
  }
  std::sort(found.begin(), found.end());
  return found;
}

std::vector<Point> sorted(std::vector<Point> points) {
  for (Point& p : points) {
    p = rounded(p);
  }
  std::sort(points.begin(), points.end());
  return points;
}

// Bolts along X at 10 apart from x = 10, each turned a quarter, half and three quarters round Z.
std::vector<Point> ring(int row) {
  std::vector<Point> expected;
  for (int i = 1; i <= row; ++i) {
    const double x = 10.0 * i;
    for (const Point& p : std::vector<Point>{{x, 0.0, 0.0}, {0.0, x, 0.0}, {-x, 0.0, 0.0}, {0.0, -x, 0.0}}) {
      expected.push_back(p);
    }
  }
  return sorted(expected);
}

Json linearRow(std::uint32_t assembly, std::uint32_t seed, int count) {
  return {{"doc", assembly}, {"seed", seed}, {"layout", "linear"}, {"direction1", {{"direction", {1.0, 0.0, 0.0}}, {"count", count}, {"pitch", 10.0}}}};
}

Json quarterTurns(std::uint32_t assembly, std::uint32_t seed, std::uint32_t of) {
  return {{"doc", assembly},
          {"seed", seed},
          {"of", of},
          {"layout", "circular"},
          {"axis", {{"point", {0.0, 0.0, 0.0}}, {"direction", {0.0, 0.0, 1.0}}}},
          {"angular", {{"count", 4}, {"pitch", 90.0}}}};
}

const Json yz = {{"type", "frame"}, {"frame", {{"origin", {0.0, 0.0, 0.0}}, {"x", {0.0, 1.0, 0.0}}, {"y", {0.0, 0.0, 1.0}}, {"normal", {1.0, 0.0, 0.0}}}}};

std::vector<Point> centroidsOf(Session& session, std::uint32_t assembly) {
  std::vector<Point> found;
  const Json state = stateOf(session, assembly);
  for (const Json& component : state["components"]) {
    const Json c = call(session, "measure.body", {{"doc", assembly}, {"occurrence", Json::array({component["id"]})}})["centroid"];
    found.push_back(rounded({c[0].get<double>(), c[1].get<double>(), c[2].get<double>()}));
  }
  std::sort(found.begin(), found.end());
  return found;
}

}  // namespace

TEST_CASE("a circular pattern of a linear pattern repeats the whole row, follows its count, and goes with it") {
  Session session{"test"};
  const auto bolt = cylinderPart(session, "bolt", 5.0, 20.0);
  const auto bench = newPart(session, "bench");
  const auto seed = addComponent(session, bench, bolt, at(10.0, 0.0, 0.0));

  const Json row = call(session, "componentPattern.add", linearRow(bench, seed, 3));
  INFO(row.dump());
  REQUIRE(row["components"].size() == 2);
  const auto inner = row["id"].get<std::uint32_t>();

  // Picked by one of its instances, the row is carried whole: 3 bolts in 4 places.
  const auto picked = row["components"][0].get<std::uint32_t>();
  const Json turns = call(session, "componentPattern.add", quarterTurns(bench, picked, inner));
  INFO(turns.dump());
  REQUIRE(turns["components"].size() == 9);
  const auto outer = turns["id"].get<std::uint32_t>();
  CHECK(stateOf(session, bench)["counts"]["components"] == 12);
  CHECK(originsOf(session, bench) == ring(3));
  // A copy is turned with its place: its X axis points along Y a quarter turn on.
  const Json state = stateOf(session, bench);
  int turned = 0;
  for (const Json& component : state["components"]) {
    const Json& m = component["matrix"];
    if (std::abs(m[12].get<double>()) < 1e-9 && std::abs(m[13].get<double>() - 20.0) < 1e-9) {
      CHECK_THAT(m[1].get<double>(), WithinAbs(1.0, 1e-9));
      CHECK(component["pattern"] == outer);
      ++turned;
    }
  }
  CHECK(turned == 1);
  CHECK(state["patterns"][1]["of"] == inner);
  CHECK(state["patterns"][1]["error"] == "");

  // A longer row: every quarter turn takes the new bolt, and the ids already given stay.
  Json longer = linearRow(bench, seed, 4);
  longer["id"] = inner;
  call(session, "componentPattern.update", longer);
  CHECK(stateOf(session, bench)["counts"]["components"] == 16);
  CHECK(originsOf(session, bench) == ring(4));
  const Json grown = stateOf(session, bench)["patterns"][1]["components"];
  for (const Json& id : turns["components"]) {
    CHECK(std::find(grown.begin(), grown.end(), id) != grown.end());
  }

  // A shorter one takes them away again.
  Json shorter = linearRow(bench, seed, 2);
  shorter["id"] = inner;
  call(session, "componentPattern.update", shorter);
  CHECK(stateOf(session, bench)["counts"]["components"] == 8);
  CHECK(originsOf(session, bench) == ring(2));

  // Undo and Redo the edit.
  call(session, "doc.undo", {{"doc", bench}});
  CHECK(originsOf(session, bench) == ring(4));
  call(session, "doc.redo", {{"doc", bench}});
  CHECK(originsOf(session, bench) == ring(2));

  // Saved and opened in another session, the carried pattern still follows the row.
  const std::string file = call(session, "doc.save", {{"doc", bench}})["content"].get<std::string>();
  Session other{"test"};
  const Json loaded = call(other, "doc.load", {{"content", file}});
  INFO(loaded.dump());
  REQUIRE(loaded["problems"].empty());
  std::uint32_t reopened = 0;
  for (const Json& doc : loaded["documents"]) {
    reopened = call(other, "doc.state", {{"doc", doc}})["part"]["name"] == "bench" ? doc.get<std::uint32_t>() : reopened;
  }
  REQUIRE(reopened != 0);
  CHECK(originsOf(other, reopened) == ring(2));
  Json three = linearRow(reopened, seed, 3);
  three["id"] = inner;
  call(other, "componentPattern.update", three);
  CHECK(originsOf(other, reopened) == ring(3));

  // Deleting the row deletes what repeats it, instances and all.
  const Json removed = call(session, "componentPattern.remove", {{"doc", bench}, {"id", inner}});
  INFO(removed.dump());
  CHECK(removed["patterns"].size() == 2);
  CHECK(stateOf(session, bench)["patterns"].empty());
  CHECK(originsOf(session, bench) == sorted({{10.0, 0.0, 0.0}}));
  call(session, "doc.undo", {{"doc", bench}});
  CHECK(originsOf(session, bench) == ring(2));

  // Kept, every instance stays where it was as an ordinary component.
  call(session, "componentPattern.remove", {{"doc", bench}, {"id", inner}, {"keepInstances", true}});
  CHECK(stateOf(session, bench)["patterns"].empty());
  CHECK(originsOf(session, bench) == ring(2));
  const Json freed = stateOf(session, bench);
  for (const Json& component : freed["components"]) {
    CHECK(!component.contains("pattern"));
  }
  call(session, "doc.undo", {{"doc", bench}});

  // Removing the seed takes both patterns away.
  call(session, "component.remove", {{"doc", bench}, {"component", seed}});
  CHECK(stateOf(session, bench)["patterns"].empty());
  CHECK(stateOf(session, bench)["counts"]["components"] == 0);
}

TEST_CASE("a pattern carries only a pattern made before it, and only one the seed belongs to") {
  Session session{"test"};
  const auto bolt = cylinderPart(session, "bolt", 5.0, 20.0);
  const auto bench = newPart(session, "bench");
  const auto seed = addComponent(session, bench, bolt, at(10.0, 0.0, 0.0));
  const auto lone = addComponent(session, bench, bolt, at(0.0, 50.0, 0.0));
  const Json row = call(session, "componentPattern.add", linearRow(bench, seed, 3));
  const auto inner = row["id"].get<std::uint32_t>();
  CHECK(errorOf(call(session, "componentPattern.add", quarterTurns(bench, lone, inner))).find("not one of the components") != std::string::npos);
  // An instance alone is a seed like any other: the copies follow it.
  const Json single = call(session, "componentPattern.add", linearRow(bench, row["components"][1].get<std::uint32_t>(), 2));
  INFO(single.dump());
  REQUIRE(single["components"].size() == 1);
  CHECK(originsOf(session, bench) == sorted({{10.0, 0.0, 0.0}, {20.0, 0.0, 0.0}, {30.0, 0.0, 0.0}, {40.0, 0.0, 0.0}, {0.0, 50.0, 0.0}}));
  // The row edited so that its last instance goes: the pattern of it goes with it.
  Json shorter = linearRow(bench, seed, 2);
  shorter["id"] = inner;
  call(session, "componentPattern.update", shorter);
  // Its seed gone with the last instance, the pattern of it says so, and its copy stays where it was.
  const Json state = stateOf(session, bench);
  CHECK(!state["patterns"][1]["error"].get<std::string>().empty());
  CHECK(originsOf(session, bench) == sorted({{10.0, 0.0, 0.0}, {20.0, 0.0, 0.0}, {40.0, 0.0, 0.0}, {0.0, 50.0, 0.0}}));
  CHECK(errorOf(call(session, "componentPattern.update", {{"doc", bench}, {"id", inner}, {"of", single["id"]}})).find("made before") != std::string::npos);
}

TEST_CASE("a mirror carries a pattern whole and follows it, and a pattern repeats a mirrored component") {
  Session session{"test"};
  const auto bolt = cylinderPart(session, "bolt", 5.0, 20.0);
  const auto bench = newPart(session, "bench");
  const auto seed = addComponent(session, bench, bolt, at(10.0, 0.0, 0.0));
  const Json row = call(session, "componentPattern.add", linearRow(bench, seed, 3));
  const auto inner = row["id"].get<std::uint32_t>();
  const auto instance = row["components"][1].get<std::uint32_t>();

  // An instance picked with its pattern: the seed and both instances are mirrored, the seed once.
  const Json mirrored = call(session, "assembly.mirror", {{"doc", bench}, {"components", ids({instance, seed})}, {"plane", yz},
                                                         {"carry", {{std::to_string(instance), inner}}}});
  INFO(mirrored.dump());
  REQUIRE(mirrored["components"].size() == 3);
  CHECK(mirrored["components"][0]["source"] == seed);
  // The bolt stands on its base: its centroid is 10 above where it is placed.
  CHECK(centroidsOf(session, bench) == sorted({{-30.0, 0.0, 10.0}, {-20.0, 0.0, 10.0}, {-10.0, 0.0, 10.0}, {10.0, 0.0, 10.0}, {20.0, 0.0, 10.0}, {30.0, 0.0, 10.0}}));
  Json state = stateOf(session, bench);
  REQUIRE(state["patterns"].size() == 2);
  CHECK(state["patterns"][1]["layout"] == "mirror");
  const auto mirror = state["patterns"][1]["id"].get<std::uint32_t>();
  // A copy is placed by the mirror: it cannot be moved or removed alone.
  const auto image = mirrored["components"][0]["component"].get<std::uint32_t>();
  CHECK(componentOf(state, image)["pattern"] == mirror);
  CHECK(errorOf(call(session, "component.remove", {{"doc", bench}, {"component", image}})).find("is a copy of a mirror") != std::string::npos);
  CHECK(errorOf(call(session, "component.setTransform", {{"doc", bench}, {"component", image}, {"transform", at(0.0, 0.0, 0.0)}})).find("is a copy of a mirror") !=
        std::string::npos);
  // A mirror is not turned into a pattern by an edit.
  CHECK(errorOf(call(session, "componentPattern.update", {{"doc", bench}, {"id", mirror}, {"layout", "linear"}, {"seed", seed},
                                                          {"direction1", {{"direction", {1.0, 0.0, 0.0}}, {"count", 2}, {"pitch", 10.0}}}}))
            .find("not edited as a pattern") != std::string::npos);
  CHECK(stateOf(session, bench)["patterns"][1]["layout"] == "mirror");

  // A longer row: the mirror takes the new bolt.
  Json longer = linearRow(bench, seed, 4);
  longer["id"] = inner;
  call(session, "componentPattern.update", longer);
  CHECK(centroidsOf(session, bench) == sorted({{-40.0, 0.0, 10.0}, {-30.0, 0.0, 10.0}, {-20.0, 0.0, 10.0}, {-10.0, 0.0, 10.0},
                                              {10.0, 0.0, 10.0}, {20.0, 0.0, 10.0}, {30.0, 0.0, 10.0}, {40.0, 0.0, 10.0}}));

  // A pattern of a mirrored bolt alone, 2 along Y at 15: it follows the mirror, which follows the seed.
  const Json column = call(session, "componentPattern.add", {{"doc", bench}, {"seed", image}, {"layout", "linear"},
                                                             {"direction1", {{"direction", {0.0, 1.0, 0.0}}, {"count", 2}, {"pitch", 15.0}}}});
  INFO(column.dump());
  REQUIRE(column["components"].size() == 1);
  const Json shifted = {{"doc", bench}, {"component", seed}, {"transform", at(12.0, 0.0, 0.0)}};
  call(session, "component.setTransform", shifted);
  const Json columnCopy = call(session, "measure.body", {{"doc", bench}, {"occurrence", ids({column["components"][0].get<std::uint32_t>()})}})["centroid"];
  checkVector(columnCopy, {-12.0, 15.0, 10.0}, 1e-6);
  CHECK(centroidsOf(session, bench).front() == rounded({-42.0, 0.0, 10.0}));

  // Saved and opened in another session, the mirror and the pattern of its copy still follow the row.
  const std::string file = call(session, "doc.save", {{"doc", bench}})["content"].get<std::string>();
  Session other{"test"};
  const Json loaded = call(other, "doc.load", {{"content", file}});
  REQUIRE(loaded["problems"].empty());
  std::uint32_t reopened = 0;
  for (const Json& doc : loaded["documents"]) {
    reopened = call(other, "doc.state", {{"doc", doc}})["part"]["name"] == "bench" ? doc.get<std::uint32_t>() : reopened;
  }
  REQUIRE(reopened != 0);
  CHECK(centroidsOf(other, reopened) == centroidsOf(session, bench));
  Json two = linearRow(reopened, seed, 2);
  two["id"] = inner;
  call(other, "componentPattern.update", two);
  CHECK(stateOf(other, reopened)["counts"]["components"] == 2 + 2 + 1);

  // Deleting the row takes the copies the mirror made of it, and the mirror with its last source; the pattern of a
  // mirrored bolt goes with its seed.
  const Json removed = call(session, "componentPattern.remove", {{"doc", bench}, {"id", inner}});
  INFO(removed.dump());
  state = stateOf(session, bench);
  CHECK(state["patterns"].empty());
  CHECK(state["counts"]["components"] == 1);
  call(session, "doc.undo", {{"doc", bench}});
  CHECK(stateOf(session, bench)["patterns"].size() == 3);
  CHECK(stateOf(session, bench)["counts"]["components"] == 4 + 4 + 1);
  call(session, "doc.redo", {{"doc", bench}});
  CHECK(stateOf(session, bench)["counts"]["components"] == 1);
}

TEST_CASE("a mirror of a component follows it, and a pattern can carry a mirror whole") {
  Session session{"test"};
  const auto bolt = cylinderPart(session, "bolt", 5.0, 20.0);
  const auto bench = newPart(session, "bench");
  const auto first = addComponent(session, bench, bolt, at(10.0, 0.0, 0.0));
  const auto second = addComponent(session, bench, bolt, at(20.0, 5.0, 0.0));
  const Json mirrored = call(session, "assembly.mirror", {{"doc", bench}, {"components", ids({first, second})}, {"plane", yz}});
  REQUIRE(mirrored["components"].size() == 2);
  const auto mirror = stateOf(session, bench)["patterns"][0]["id"].get<std::uint32_t>();
  const auto image = mirrored["components"][1]["component"].get<std::uint32_t>();
  // Both copies carried 30 along Z.
  const Json up = call(session, "componentPattern.add", {{"doc", bench}, {"seed", image}, {"of", mirror}, {"layout", "linear"},
                                                         {"direction1", {{"direction", {0.0, 0.0, 1.0}}, {"count", 2}, {"pitch", 30.0}}}});
  INFO(up.dump());
  REQUIRE(up["components"].size() == 2);
  CHECK(centroidsOf(session, bench) == sorted({{-20.0, 5.0, 10.0}, {-20.0, 5.0, 40.0}, {-10.0, 0.0, 10.0}, {-10.0, 0.0, 40.0}, {10.0, 0.0, 10.0}, {20.0, 5.0, 10.0}}));
  // An original removed: its copy goes, and the copy of that copy.
  call(session, "component.remove", {{"doc", bench}, {"component", first}});
  CHECK(centroidsOf(session, bench) == sorted({{-20.0, 5.0, 10.0}, {-20.0, 5.0, 40.0}, {20.0, 5.0, 10.0}}));
  CHECK(stateOf(session, bench)["patterns"].size() == 2);
  // The other: the mirror goes with its last source, and the pattern carrying it.
  call(session, "component.remove", {{"doc", bench}, {"component", second}});
  CHECK(stateOf(session, bench)["patterns"].empty());
  CHECK(stateOf(session, bench)["counts"]["components"] == 0);
}

TEST_CASE("Replace All reaches the copies a mirror reuses the part of, and the mirror finds the new plane of symmetry") {
  Session session{"test"};
  const auto bolt = cylinderPart(session, "bolt", 5.0, 20.0);
  const auto pin = cylinderPart(session, "pin", 4.0, 30.0);
  const auto bench = newPart(session, "bench");
  const auto first = addComponent(session, bench, bolt, at(10.0, 0.0, 0.0));
  const auto second = addComponent(session, bench, bolt, at(20.0, 5.0, 0.0));
  const Json mirrored = call(session, "assembly.mirror", {{"doc", bench}, {"components", ids({first})}, {"plane", yz}});
  REQUIRE(mirrored["components"].size() == 1);
  CHECK(mirrored["components"][0]["type"] == "reuse");
  const auto image = mirrored["components"][0]["component"].get<std::uint32_t>();
  // The copy alone is refused, worded for a mirror.
  CHECK(errorOf(call(session, "component.replace", {{"doc", bench}, {"component", image}, {"part", pin}})).find("copy of a mirror: replace its original") !=
        std::string::npos);

  const Json replaced = call(session, "component.replace", {{"doc", bench}, {"component", first}, {"part", pin}, {"all", true}});
  INFO(replaced.dump());
  REQUIRE(replaced.contains("replaced"));
  CHECK(replaced["replaced"].size() == 3);
  const Json state = stateOf(session, bench);
  CHECK(state["patterns"][0]["error"] == "");
  CHECK(componentOf(state, image)["partName"] == "pin");
  // The pin stands 30 high: its centroid is 15 above where it is placed, on either side of the plane.
  CHECK(centroidsOf(session, bench) == sorted({{-10.0, 0.0, 15.0}, {10.0, 0.0, 15.0}, {20.0, 5.0, 15.0}}));
  (void)second;
}

TEST_CASE("a mirror copies once a component two of its patterns bring, and drops a pattern another holds whole") {
  Session session{"test"};
  const auto bolt = cylinderPart(session, "bolt", 5.0, 20.0);
  const auto bench = newPart(session, "bench");
  const auto seed = addComponent(session, bench, bolt, at(10.0, 0.0, 0.0));
  const Json row = call(session, "componentPattern.add", linearRow(bench, seed, 3));
  const auto inner = row["id"].get<std::uint32_t>();
  const auto x = row["components"][0].get<std::uint32_t>();
  const auto y = row["components"][1].get<std::uint32_t>();
  // A pattern of X alone, one more along Y at 50: it shares X with the row.
  const Json column = call(session, "componentPattern.add", {{"doc", bench}, {"seed", x}, {"layout", "linear"},
                                                             {"direction1", {{"direction", {0.0, 1.0, 0.0}}, {"count", 2}, {"pitch", 50.0}}}});
  const auto alone = column["id"].get<std::uint32_t>();
  const Json both = call(session, "assembly.mirror", {{"doc", bench}, {"components", ids({x, y})}, {"plane", yz},
                                                     {"carry", {{std::to_string(x), alone}, {std::to_string(y), inner}}}});
  INFO(both.dump());
  // The row of 3 and the one bolt the column adds, X once.
  CHECK(both["components"].size() == 4);
  const std::vector<Point> placed = centroidsOf(session, bench);
  CHECK(placed == sorted({{-30.0, 0.0, 10.0}, {-20.0, 0.0, 10.0}, {-20.0, 50.0, 10.0}, {-10.0, 0.0, 10.0},
                          {10.0, 0.0, 10.0}, {20.0, 0.0, 10.0}, {20.0, 50.0, 10.0}, {30.0, 0.0, 10.0}}));
  call(session, "doc.undo", {{"doc", bench}});

  // The row picked for X and a pattern carrying the row for Y: the row is in it already, and is dropped.
  const Json twice = call(session, "componentPattern.add", {{"doc", bench}, {"seed", y}, {"of", inner}, {"layout", "linear"},
                                                            {"direction1", {{"direction", {0.0, 0.0, 1.0}}, {"count", 2}, {"pitch", 40.0}}}});
  const auto outer = twice["id"].get<std::uint32_t>();
  const Json once = call(session, "assembly.mirror", {{"doc", bench}, {"components", ids({x, y})}, {"plane", yz},
                                                     {"carry", {{std::to_string(x), inner}, {std::to_string(y), outer}}}});
  INFO(once.dump());
  CHECK(once["components"].size() == 6);
  const Json state = stateOf(session, bench);
  REQUIRE(state["patterns"].back()["layout"] == "mirror");
  REQUIRE(state["patterns"].back()["sources"].size() == 1);
  CHECK(state["patterns"].back()["sources"][0]["pattern"] == outer);
  // 3 + 1 + 3 + 6 components, none two in one place.
  const std::vector<Point> all = centroidsOf(session, bench);
  CHECK(all.size() == 13);
  CHECK(std::adjacent_find(all.begin(), all.end()) == all.end());
}

TEST_CASE("a mirror that brings components of several parts mirrors each as its own part") {
  Session session{"test"};
  const auto bolt = cylinderPart(session, "bolt", 5.0, 20.0);
  const auto bracket = bracketPart(session);
  const auto bench = newPart(session, "bench");
  const auto pin = addComponent(session, bench, bolt, at(10.0, 0.0, 0.0));
  const auto holder = addComponent(session, bench, bracket, at(60.0, 40.0, 0.0));
  const Json first = call(session, "assembly.mirror", {{"doc", bench}, {"components", ids({pin, holder})}, {"plane", yz}});
  INFO(first.dump());
  REQUIRE(first["components"].size() == 2);
  CHECK(first["components"][1]["type"] == "associative");
  const auto mirror = stateOf(session, bench)["patterns"][0]["id"].get<std::uint32_t>();
  const auto pinCopy = first["components"][0]["component"].get<std::uint32_t>();
  const auto holderCopy = first["components"][1]["component"].get<std::uint32_t>();

  // The copy of the bolt picked, bringing the first mirror whole, in the plane XZ.
  const Json xz = {{"type", "frame"}, {"frame", {{"origin", {0.0, 0.0, 0.0}}, {"x", {1.0, 0.0, 0.0}}, {"y", {0.0, 0.0, 1.0}}, {"normal", {0.0, 1.0, 0.0}}}}};
  const Json second = call(session, "assembly.mirror", {{"doc", bench}, {"components", ids({pinCopy})}, {"plane", xz},
                                                       {"carry", {{std::to_string(pinCopy), mirror}}}});
  INFO(second.dump());
  REQUIRE(second["components"].size() == 2);
  Json fromHolder;
  for (const Json& made : second["components"]) {
    fromHolder = made["source"] == holderCopy ? made : fromHolder;
  }
  REQUIRE(fromHolder.is_object());
  // The opposite hand of the opposite hand: a new part of its own, not the bolt and not the first opposite hand.
  CHECK(fromHolder["type"] == "associative");
  CHECK(call(session, "doc.state", {{"doc", fromHolder["doc"]}})["part"]["name"] == "mirror_mirror_bracket");
  // Reflected twice, in YZ then XZ: it stands where the original is, turned half round Z.
  const auto centroid = [&](const Json& component) { return call(session, "measure.body", {{"doc", bench}, {"occurrence", Json::array({component})}})["centroid"]; };
  const Json original = centroid(holder);
  checkVector(centroid(fromHolder["component"]), {-original[0].get<double>(), -original[1].get<double>(), original[2].get<double>()}, 1e-6);
  CHECK_THAT(determinant(componentOf(stateOf(session, bench), fromHolder["component"].get<std::uint32_t>())["transform"]), WithinAbs(1.0, 1e-9));
  CHECK(stateOf(session, bench)["patterns"][1]["error"] == "");
}

TEST_CASE("a pattern of a pattern does not need the instance it was picked by") {
  Session session{"test"};
  const auto bolt = cylinderPart(session, "bolt", 5.0, 20.0);
  const auto bench = newPart(session, "bench");
  const auto seed = addComponent(session, bench, bolt, at(10.0, 0.0, 0.0));
  const Json row = call(session, "componentPattern.add", linearRow(bench, seed, 4));
  const auto inner = row["id"].get<std::uint32_t>();
  // Picked by the last instance of the row.
  const auto picked = row["components"][2].get<std::uint32_t>();
  const Json turns = call(session, "componentPattern.add", quarterTurns(bench, picked, inner));
  const auto outer = turns["id"].get<std::uint32_t>();
  CHECK(originsOf(session, bench) == ring(4));

  // The row cut to 2 takes the instance picked away: the circular pattern follows the 2 left.
  Json shorter = linearRow(bench, seed, 2);
  shorter["id"] = inner;
  call(session, "componentPattern.update", shorter);
  Json state = stateOf(session, bench);
  CHECK(state["patterns"][1]["error"] == "");
  CHECK(originsOf(session, bench) == ring(2));
  CHECK(state["patterns"][1]["seed"] == seed);
  // An edit sent with the instance picked first is taken.
  Json three = quarterTurns(bench, picked, inner);
  three["id"] = outer;
  three["angular"] = {{"count", 2}, {"pitch", 180.0}};
  const Json edited = call(session, "componentPattern.update", three);
  INFO(edited.dump());
  CHECK(edited["components"].size() == 2);
  CHECK(originsOf(session, bench) == sorted({{10.0, 0.0, 0.0}, {20.0, 0.0, 0.0}, {-10.0, 0.0, 0.0}, {-20.0, 0.0, 0.0}}));
  // The row long again: the circular pattern takes all 4.
  Json longer = linearRow(bench, seed, 4);
  longer["id"] = inner;
  call(session, "componentPattern.update", longer);
  CHECK(stateOf(session, bench)["counts"]["components"] == 8);
}

TEST_CASE("Keep Instances keeps a pattern seeded on an instance, and the dry run says what each choice takes") {
  Session session{"test"};
  const auto bolt = cylinderPart(session, "bolt", 5.0, 20.0);
  const auto bench = newPart(session, "bench");
  const auto seed = addComponent(session, bench, bolt, at(10.0, 0.0, 0.0));
  const Json row = call(session, "componentPattern.add", linearRow(bench, seed, 3));
  const auto inner = row["id"].get<std::uint32_t>();
  const auto x = row["components"][0].get<std::uint32_t>();
  const Json column = call(session, "componentPattern.add", {{"doc", bench}, {"seed", x}, {"layout", "linear"},
                                                             {"direction1", {{"direction", {0.0, 1.0, 0.0}}, {"count", 2}, {"pitch", 50.0}}}});
  const auto alone = column["id"].get<std::uint32_t>();
  const auto above = column["components"][0].get<std::uint32_t>();

  const Json dropped = call(session, "componentPattern.remove", {{"doc", bench}, {"id", inner}, {"dryRun", true}});
  INFO(dropped.dump());
  CHECK(dropped["patterns"] == ids({inner, alone}));
  CHECK(std::find(dropped["deleted"].begin(), dropped["deleted"].end(), above) != dropped["deleted"].end());
  const Json keeping = call(session, "componentPattern.remove", {{"doc", bench}, {"id", inner}, {"keepInstances", true}, {"dryRun", true}});
  INFO(keeping.dump());
  CHECK(keeping["patterns"] == ids({inner}));
  CHECK(keeping["deleted"].empty());
  CHECK(keeping["kept"].size() == 2);
  // Nothing changed.
  CHECK(stateOf(session, bench)["patterns"].size() == 2);

  call(session, "componentPattern.remove", {{"doc", bench}, {"id", inner}, {"keepInstances", true}});
  Json state = stateOf(session, bench);
  REQUIRE(state["patterns"].size() == 1);
  CHECK(state["patterns"][0]["id"] == alone);
  CHECK(state["patterns"][0]["error"] == "");
  CHECK(!componentOf(state, x).contains("pattern"));
  CHECK(componentOf(state, above)["pattern"] == alone);
  // The kept instance moved, the pattern of it follows.
  call(session, "component.setTransform", {{"doc", bench}, {"component", x}, {"transform", at(25.0, 0.0, 0.0)}});
  checkVector(componentOf(stateOf(session, bench), above)["transform"]["origin"], {25.0, 50.0, 0.0});
  call(session, "doc.undo", {{"doc", bench}});
  call(session, "doc.undo", {{"doc", bench}});

  call(session, "componentPattern.remove", {{"doc", bench}, {"id", inner}});
  state = stateOf(session, bench);
  CHECK(state["patterns"].empty());
  CHECK(state["counts"]["components"] == 1);
}

TEST_CASE("a mirror or a pattern whose reference is on a deleted component says so, its copies where they were") {
  Session session{"test"};
  const auto bolt = cylinderPart(session, "bolt", 5.0, 20.0);
  const auto plate = blockPart(session, "plate", 2.0, 40.0, 40.0);
  const auto bench = newPart(session, "bench");
  const auto wall = addComponent(session, bench, plate, at(-1.0, -20.0, 0.0));
  const auto seed = addComponent(session, bench, bolt, at(10.0, 0.0, 0.0));
  // Mirrored in the face of the wall at x = -1.
  const Json mirrored = call(session, "assembly.mirror", {{"doc", bench}, {"components", ids({seed})}, {"plane", on(wall, face("box:1:xmin"))}});
  INFO(mirrored.dump());
  REQUIRE(mirrored["components"].size() == 1);
  const auto image = mirrored["components"][0]["component"].get<std::uint32_t>();
  const auto centroid = [&](std::uint32_t component) { return call(session, "measure.body", {{"doc", bench}, {"occurrence", ids({component})}})["centroid"]; };
  checkVector(centroid(image), {-12.0, 0.0, 10.0}, 1e-6);
  const Json along = call(session, "componentPattern.add", {{"doc", bench}, {"seed", seed}, {"layout", "linear"},
                                                            {"direction1", {{"direction", on(wall, face("box:1:zmax"))}, {"count", 2}, {"pitch", 30.0}}}});
  INFO(along.dump());
  REQUIRE(along["components"].size() == 1);

  call(session, "component.remove", {{"doc", bench}, {"component", wall}});
  const Json state = stateOf(session, bench);
  REQUIRE(state["patterns"].size() == 2);
  CHECK(state["patterns"][0]["error"].get<std::string>().find("plane of the mirror was on a component that is deleted") != std::string::npos);
  CHECK(state["patterns"][1]["error"].get<std::string>().find("direction of the pattern was on a component that is deleted") != std::string::npos);
  checkVector(centroid(image), {-12.0, 0.0, 10.0}, 1e-6);
  CHECK(state["counts"]["components"] == 3);
}

TEST_CASE("a mirrored copy of a turned original is turned, not reflected, and follows the original turning") {
  Session session{"test"};
  const auto bracket = bracketPart(session);
  const auto bench = newPart(session, "bench");
  const auto holder = addComponent(session, bench, bracket, at(60.0, 0.0, 0.0));
  const Json mirrored = call(session, "assembly.mirror", {{"doc", bench}, {"components", ids({holder})}, {"plane", yz}});
  REQUIRE(mirrored["components"].size() == 1);
  const auto image = mirrored["components"][0]["component"].get<std::uint32_t>();
  // The original turned a quarter about Z: the copy, its part reflected in its own XY plane, turns the other way.
  call(session, "component.setTransform", {{"doc", bench}, {"component", holder}, {"transform", {{"origin", {100.0, 0.0, 0.0}}, {"x", {0.0, 1.0, 0.0}}, {"y", {-1.0, 0.0, 0.0}}}}});
  const Json placed = componentOf(stateOf(session, bench), image)["transform"];
  INFO(placed.dump());
  CHECK_THAT(determinant(placed), WithinAbs(1.0, 1e-9));
  checkVector(placed["origin"], {-100.0, 0.0, 0.0}, 1e-9);
  checkVector(placed["x"], {0.0, 1.0, 0.0}, 1e-9);
  checkVector(placed["y"], {1.0, 0.0, 0.0}, 1e-9);
  checkVector(placed["z"], {0.0, 0.0, -1.0}, 1e-9);
  const auto centroid = [&](std::uint32_t component) { return call(session, "measure.body", {{"doc", bench}, {"occurrence", ids({component})}})["centroid"]; };
  const Json at = centroid(holder);
  checkVector(centroid(image), {-at[0].get<double>(), at[1].get<double>(), at[2].get<double>()}, 1e-6);
}

TEST_CASE("mirrored components kept free, as files saved before mirrors were kept have them, stay free when reopened") {
  Session session{"test"};
  const auto bolt = cylinderPart(session, "bolt", 5.0, 20.0);
  const auto bench = newPart(session, "bench");
  const auto first = addComponent(session, bench, bolt, at(10.0, 0.0, 0.0));
  const Json mirrored = call(session, "assembly.mirror", {{"doc", bench}, {"components", ids({first})}, {"plane", yz}});
  const auto image = mirrored["components"][0]["component"].get<std::uint32_t>();
  const auto mirror = stateOf(session, bench)["patterns"][0]["id"].get<std::uint32_t>();
  call(session, "componentPattern.remove", {{"doc", bench}, {"id", mirror}, {"keepInstances", true}});
  const Json imageAt = componentOf(stateOf(session, bench), image)["transform"]["origin"];
  const std::string file = call(session, "doc.save", {{"doc", bench}})["content"].get<std::string>();
  Session other{"test"};
  const Json loaded = call(other, "doc.load", {{"content", file}});
  REQUIRE(loaded["problems"].empty());
  std::uint32_t reopened = 0;
  for (const Json& doc : loaded["documents"]) {
    reopened = call(other, "doc.state", {{"doc", doc}})["part"]["name"] == "bench" ? doc.get<std::uint32_t>() : reopened;
  }
  REQUIRE(reopened != 0);
  Json state = stateOf(other, reopened);
  CHECK(state["patterns"].empty());
  CHECK(!componentOf(state, image).contains("pattern"));
  // The original moved, the free copy stays; the copy moves on its own.
  call(other, "component.setTransform", {{"doc", reopened}, {"component", first}, {"transform", at(30.0, 0.0, 0.0)}});
  checkVector(componentOf(stateOf(other, reopened), image)["transform"]["origin"], imageAt.get<std::array<double, 3>>(), 1e-9);
  const Json moved = call(other, "component.setTransform", {{"doc", reopened}, {"component", image}, {"transform", at(-50.0, 0.0, 0.0)}});
  CHECK(errorOf(moved).empty());
  checkVector(componentOf(stateOf(other, reopened), image)["transform"]["origin"], {-50.0, 0.0, 0.0}, 1e-9);
}

TEST_CASE("a pattern of a pattern of 1500 components is placed again in a time that grows with the count") {
  Session session{"test"};
  const auto bolt = cylinderPart(session, "bolt", 5.0, 20.0);
  const auto bench = newPart(session, "bench");
  const auto seed = addComponent(session, bench, bolt, at(10.0, 0.0, 0.0));
  const Json row = call(session, "componentPattern.add", linearRow(bench, seed, 15));
  const auto inner = row["id"].get<std::uint32_t>();
  Json turns = quarterTurns(bench, seed, inner);
  turns["angular"] = {{"count", 100}, {"pitch", 3.6}};
  const Json outer = call(session, "componentPattern.add", turns);
  REQUIRE(outer["components"].size() == std::size_t{15} * 99);
  Json wider = linearRow(bench, seed, 15);
  wider["id"] = inner;
  wider["direction1"]["pitch"] = 11.0;
  const auto start = std::chrono::steady_clock::now();
  const Json edited = call(session, "componentPattern.update", wider);
  const double seconds = std::chrono::duration<double>(std::chrono::steady_clock::now() - start).count();
  INFO("pitch of the row of a pattern of 1500 components edited in " << seconds << " s");
  CHECK(edited["components"].size() == 14);
  // 3.3 s under the sanitizers on the second machine (decision 143); looking each copy up from the start took far longer.
  CHECK(seconds < 30.0);
}
