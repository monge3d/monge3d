// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "wireframe_support.hpp"

#include <map>
#include <set>

using namespace support;

TEST_CASE("every form, sheet, face and pattern feature survives undoing, saving, a change upstream and a suppression") {
  Document document = block();
  const char* const top = "extrude:2:end";
  const std::string leftEdge = "edge(extrude:2:end|extrude:2:side:14)";
  Json open = emptySketch(datum("XY"));
  open["entities"] = {point(1, 100.0, 0.0), point(2, 110.0, 0.0), line(11, 1, 2)};
  const Json alongX = {{"direction", axisDatum("X")}, {"count", 2}, {"pitch", 6.0}};
  const std::vector<std::pair<std::string, Json>> made = {
      {"boss", {{"face", faceRef(top)}, {"point", at(10.0, 10.0, 0.0)}, {"diameter", 6.0}, {"height", 4.0}}},
      {"pocket", {{"face", faceRef(top)}, {"shape", "rectangular"}, {"point", at(30.0, 12.5, 0.0)}, {"length", 10.0}, {"width", 6.0}, {"depth", 3.0}}},
      {"pad", {{"face", faceRef("extrude:2:side:12")}, {"length", 10.0}, {"width", 6.0}, {"height", 2.0}}},
      {"slot", {{"face", faceRef("extrude:2:start")}, {"width", 4.0}, {"depth", 2.0}, {"length", 12.0}}},
      {"thread", {{"face", faceRef("boss:3:wall")}, {"majorDiameter", 6.0}, {"pitch", 1.0}}},
      {"groove", {{"face", faceRef("boss:3:wall")}, {"diameter", 5.0}, {"width", 1.0}}},
      {"sketch", points(faceRef(top), {{20.0, 4.0}})},
      {"hole", {{"type", "threaded"}, {"sketch", 9}, {"size", "M4"}, {"depthLimit", "value"}, {"depth", 8.0}}},
      {"edgeBlend", {{"edges", {leftEdge}}, {"radius", 1.0}}},
      {"resizeBlend", {{"faces", {"fillet:11:" + leftEdge}}, {"radius", 1.5}}},
      {"moveFace", {{"faces", {"pad:5:end"}}, {"motion", {{"type", "distance"}, {"direction", axisDatum("X")}, {"distance", 1.0}}}}},
      {"offsetRegion", {{"faces", {"extrude:2:side:13"}}, {"distance", 1.0}}},
      {"deleteFace", {{"faces", {"pocket:4:side:1", "pocket:4:side:2", "pocket:4:side:3", "pocket:4:side:4", "pocket:4:end"}}}},
      {"datumPlane", {{"type", "xczc"}, {"distance", -2.0}}},
      {"replaceFace", {{"faces", {"extrude:2:side:11"}}, {"replacement", featureRef(16)}}},
      {"patternFace", {{"faces", {"hole:10:1:wall", "hole:10:1:tip"}}, {"layout", "linear"}, {"direction1", alongX}}},
      {"patternGeometry", {{"body", "2"}, {"layout", "linear"}, {"direction1", {{"direction", axisDatum("Z")}, {"count", 2}, {"pitch", 100.0}}}}},
      {"rectangle", {{"point", at(0.0, 0.0, 200.0)}, {"point2", at(10.0, 10.0, 200.0)}}},
      {"boundedPlane", {{"section", curveRef(20)}}},
      {"thicken", {{"body", "21"}, {"offset2", 2.0}}},
      {"circle", {{"center", at(50.0, 50.0, 200.0)}, {"radius", 5.0}}},
      {"circle", {{"center", at(50.0, 50.0, 210.0)}, {"radius", 3.0}}},
      {"throughCurves", {{"sections", {curveRef(23), curveRef(24)}}, {"ruled", true}}},
      {"rectangle", {{"point", at(0.0, 0.0, 200.0)}, {"point2", at(10.0, 0.0, 205.0)}, {"plane", datum("XZ")}}},
      {"boundedPlane", {{"section", curveRef(26)}}},
      {"sew", {{"target", "21"}, {"tools", {"27"}}}},
      {"sketch", open},
      {"extrude", {{"sketch", 29}, {"end", 5.0}}},
      {"pattern", {{"features", {10}}, {"layout", "general"}, {"from", at(20.0, 4.0, 20.0)}, {"to", {at(20.0, 20.0, 20.0)}}}},
  };
  // Those that are built on nothing of the part.
  const std::set<std::uint32_t> rootless = {16, 20, 23, 24, 26, 29};
  std::uint32_t expected = 3;
  // The error of every feature from `first` on, read from one state.
  const auto errors = [&](std::uint32_t first) {
    std::map<std::uint32_t, std::string> all;
    const Json state = document.state();
    for (const Json& feature : state["features"]) {
      if (feature["id"].get<std::uint32_t>() >= first) {
        all[feature["id"].get<std::uint32_t>()] = feature["error"].get<std::string>();
      }
    }
    REQUIRE(all.size() == expected - first);
    return all;
  };
  for (const auto& entry : made) {
    const std::string& type = entry.first;
    INFO(type << " " << expected);
    std::uint32_t id = 0;
    const std::string refused = refusal([&] { id = document.add(type, entry.second); });
    CHECK(refused.empty());
    REQUIRE(id == expected++);
    const Json made = document.state();
    const Json& with = made["features"];
    CHECK(with.back()["id"] == id);
    CHECK(with.back()["error"].get<std::string>().empty());
    CHECK(with.back()["dependsOn"].empty() == rootless.contains(id));
    document.undo();
    CHECK(document.state()["features"].size() == with.size() - 1);
    document.redo();
    const Json again = document.state();
    CHECK(again["features"] == with);
    CHECK(again["bodies"] == made["bodies"]);
  }
  checkSound(document);
  CHECK(document.bodies().size() == 6);
  // The thread on the boss, that of the threaded hole, and that of the instance the pattern makes of that hole.
  CHECK(document.state()["bodies"][0]["threads"].size() == 3);
  const Json whole = document.state()["bodies"];

  // Rolled back to the boss and forward again: the part is the same.
  document.makeCurrent(3);
  CHECK(document.bodies().size() == 1);
  document.makeCurrent(0);
  CHECK(document.state()["bodies"] == whole);

  // The block they all stand on grows: every one of them follows.
  document.update(2, {{"sketch", 1}, {"end", 22.0}});
  for (const auto& [id, error] : errors(3)) {
    INFO(id);
    CHECK(error.empty());
  }
  checkSound(document);
  // Without the boss, what was built on it says so, and the rest stands.
  document.setSuppressed(3, true);
  for (const auto& [id, error] : errors(4)) {
    INFO(id);
    CHECK(error.empty() == !(id == 7 || id == 8));
  }
  document.setSuppressed(3, false);
  for (const auto& [id, error] : errors(3)) {
    INFO(id);
    CHECK(error.empty());
  }
  // A feature cannot come before the one that made what it edits.
  CHECK(contains(refusal([&] { document.reorder(12, 11, false); }), "cannot be placed before it"));
  CHECK(contains(refusal([&] { document.reorder(22, 21, false); }), "cannot be placed before it"));
  CHECK(contains(refusal([&] { document.reorder(28, 27, false); }), "cannot be placed before it"));
}
