// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <numbers>

#include "assembly_support.hpp"

using namespace assembled;

namespace {

std::array<double, 3> originOf(const Json& matrix) { return {matrix[12].get<double>(), matrix[13].get<double>(), matrix[14].get<double>()}; }

const double kBolt = std::numbers::pi * 2.5 * 2.5 * 20.0;

}  // namespace

TEST_CASE("a component pattern is edited as its dialog sends it back: stored references kept, a second direction taken away, another layout") {
  Session session{"test"};
  const auto platePart = blockPart(session, "plate", 100.0, 100.0, 10.0);
  const auto boltPart = cylinderPart(session, "bolt", 5.0, 20.0);
  const auto bench = newPart(session, "bench");
  const auto plate = addComponent(session, bench, platePart);
  const auto seed = addComponent(session, bench, boltPart, at(10.0, 10.0, 10.0));
  const auto volume = [&] { return call(session, "measure.body", {{"doc", bench}, {"assembly", true}})["volume"].get<double>(); };
  const auto origins = [&](const Json& components) {
    std::vector<std::array<double, 3>> found;
    const Json state = stateOf(session, bench);
    for (const Json& id : components) {
      found.push_back(originOf(componentOf(state, id.get<std::uint32_t>())["matrix"]));
    }
    return found;
  };

  // Along the normal of the right face of the plate, 3 bolts 30 apart.
  const Json added = call(session, "componentPattern.add", {{"doc", bench}, {"seed", seed}, {"layout", "linear"},
                                                            {"direction1", {{"direction", on(plate, face("box:1:xmax"))}, {"count", 3}, {"pitch", 30.0}}}});
  INFO(added.dump());
  REQUIRE(added["components"].size() == 2);
  const Json& id = added["id"];
  CHECK(origins(added["components"]) == std::vector<std::array<double, 3>>{{40.0, 10.0, 10.0}, {70.0, 10.0, 10.0}});
  CHECK_THAT(volume(), WithinAbs(100000.0 + 3 * kBolt, 1e-6));

  // The direction as stored, sent back with another count, still designates the face.
  Json direction1 = stateOf(session, bench)["patterns"][0]["direction1"];
  REQUIRE(direction1["direction"].contains("occurrence"));
  direction1["count"] = 4;
  Json edited = call(session, "componentPattern.update", {{"doc", bench}, {"id", id}, {"direction1", direction1}});
  INFO(edited.dump());
  REQUIRE(edited["components"].size() == 3);
  CHECK(edited["components"][0] == added["components"][0]);
  CHECK(origins(edited["components"]).back() == std::array<double, 3>{100.0, 10.0, 10.0});
  CHECK(stateOf(session, bench)["counts"]["components"] == 5);

  // A second direction makes a grid of 4 x 2; null takes it away again.
  edited = call(session, "componentPattern.update", {{"doc", bench}, {"id", id}, {"direction2", {{"direction", {0.0, 1.0, 0.0}}, {"count", 2}, {"pitch", 40.0}}}});
  REQUIRE(edited["components"].size() == 7);
  CHECK_THAT(volume(), WithinAbs(100000.0 + 8 * kBolt, 1e-6));
  edited = call(session, "componentPattern.update", {{"doc", bench}, {"id", id}, {"direction2", nullptr}});
  INFO(edited.dump());
  REQUIRE(edited["components"].size() == 3);
  CHECK(!stateOf(session, bench)["patterns"][0].contains("direction2"));
  CHECK_THAT(volume(), WithinAbs(100000.0 + 4 * kBolt, 1e-6));

  // The same pattern made circular: 6 round the vertical axis through the middle of the plate, a full turn.
  edited = call(session, "componentPattern.update", {{"doc", bench}, {"id", id}, {"layout", "circular"}, {"direction1", nullptr},
                                                     {"axis", {{"point", {50.0, 50.0, 0.0}}, {"direction", {0.0, 0.0, 1.0}}}},
                                                     {"angular", {{"count", 6}, {"spacing", "countAndSpan"}, {"span", 360.0}}}});
  INFO(edited.dump());
  REQUIRE(edited["components"].size() == 5);
  const auto ring = origins(edited["components"]);
  // The third instance is half a turn from the seed, opposite it across the axis.
  checkVector(Json(ring[2]), {90.0, 90.0, 10.0});
  for (const auto& origin : ring) {
    CHECK_THAT(std::hypot(origin[0] - 50.0, origin[1] - 50.0), WithinAbs(std::hypot(40.0, 40.0), 1e-7));
  }
  CHECK(!stateOf(session, bench)["patterns"][0].contains("direction1"));
  CHECK_THAT(volume(), WithinAbs(100000.0 + 6 * kBolt, 1e-6));

  // Undo gives back the linear pattern of 4, Redo the ring.
  call(session, "doc.undo", {{"doc", bench}});
  Json state = stateOf(session, bench);
  CHECK(state["patterns"][0]["layout"] == "linear");
  CHECK(state["counts"]["components"] == 5);
  call(session, "doc.redo", {{"doc", bench}});
  CHECK(stateOf(session, bench)["counts"]["components"] == 7);

  // Deleted with its instances kept: they stay where they are as ordinary components; undo makes them instances again.
  const Json removed = call(session, "componentPattern.remove", {{"doc", bench}, {"id", id}, {"keepInstances", true}});
  INFO(removed.dump());
  state = stateOf(session, bench);
  CHECK(state["patterns"].empty());
  CHECK(state["counts"]["components"] == 7);
  CHECK(!componentOf(state, edited["components"][2].get<std::uint32_t>()).contains("pattern"));
  checkVector(Json(originOf(componentOf(state, edited["components"][2].get<std::uint32_t>())["matrix"])), {90.0, 90.0, 10.0});
  call(session, "doc.undo", {{"doc", bench}});
  CHECK(componentOf(stateOf(session, bench), edited["components"][2].get<std::uint32_t>())["pattern"] == id);

  // A face reversed keeps `reverse` when it is stored: the instance goes against its normal.
  Json reversed = on(plate, face("box:1:xmax"));
  reversed["reverse"] = true;
  const Json back = call(session, "componentPattern.add", {{"doc", bench}, {"seed", seed}, {"layout", "linear"}, {"direction1", {{"direction", reversed}, {"count", 2}, {"pitch", 5.0}}}});
  INFO(back.dump());
  REQUIRE(back["components"].size() == 1);
  CHECK(origins(back["components"])[0] == std::array<double, 3>{5.0, 10.0, 10.0});
  CHECK(stateOf(session, bench)["patterns"][1]["direction1"]["direction"]["reverse"] == true);
}
