// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "modeling_support.hpp"

#include <functional>

// Edges along faces cut in pieces, and the polygon and spiral layouts of a pattern.

using namespace support;

namespace {

std::string refusal(const std::function<void()>& action) {
  try {
    action();
  } catch (const std::exception& error) {
    return error.what();
  }
  return "";
}

int facesStartingWith(const Document& document, const std::string& prefix) {
  int count = 0;
  for (const std::string& name : document.solid()->faceNames()) {
    count += name.starts_with(prefix) ? 1 : 0;
  }
  return count;
}

// The point of the axis of a cylindrical face.
std::array<double, 3> axisPoint(const Document& document, const std::string& face) {
  return document.evaluate("axis", {{"axis", faceRef(face)}})["point"].get<std::array<double, 3>>();
}

}  // namespace

TEST_CASE("an edge along a face cut in pieces by an inserted feature designates every edge between what its faces became") {
  Document document;
  document.add("block", {{"dx", 100.0}, {"dy", 20.0}, {"dz", 10.0}});
  const std::string edge = "edge(box:1:ymin|box:1:zmax)";
  REQUIRE(document.solid() != nullptr);
  REQUIRE(document.solid()->edgeByName(edge).has_value());
  document.add("edgeBlend", {{"edges", {edge}}, {"radius", 2.0}});
  const double blend = 4.0 * (1.0 - pi / 4.0);
  CHECK_THAT(volume(document), WithinRel(20000.0 - 100.0 * blend, 1e-9));

  // A notch across the top, inserted before the blend, cuts the top face and the edge in two.
  document.makeCurrent(1);
  document.add("block", {{"origin", {40.0, -1.0, 5.0}}, {"dx", 20.0}, {"dy", 22.0}, {"dz", 6.0}, {"boolean", "subtract"}});
  document.makeCurrent(0);
  INFO(document.state()["features"].dump(1));
  CHECK(errorOf(document, 2).empty());
  CHECK(infoOf(document, 2)["edges"].size() == 2);
  CHECK(facesStartingWith(document, "fillet:2:") == 2);
  CHECK_THAT(volume(document), WithinRel(20000.0 - 2000.0 - 80.0 * blend, 1e-9));
  // Where one edge is needed, the pieces are named: on the part as the blend found it.
  CHECK(contains(refusal([&] { document.measure("length", {{"entity", {{"type", "edge"}, {"name", edge}}}, {"before", 2}}); }), "is now in 2 pieces, and one edge is needed"));
  checkSound(document);

  // The notch suppressed, the edge is whole again and so is the blend.
  document.setSuppressed(3, true);
  CHECK(facesStartingWith(document, "fillet:2:") == 1);
  CHECK_THAT(volume(document), WithinRel(20000.0 - 100.0 * blend, 1e-9));
  document.undo();
  CHECK(facesStartingWith(document, "fillet:2:") == 2);
}

TEST_CASE("a polygon pattern puts instances along the sides of a regular polygon round an axis") {
  Document document;
  document.add("block", {{"dx", 100.0}, {"dy", 100.0}, {"dz", 10.0}});
  document.add("cylinder", {{"point", {60.0, 50.0, 0.0}}, {"diameter", 2.0}, {"height", 10.0}, {"boolean", "subtract"}});
  const Json axis = {{"type", "vector"}, {"direction", {0.0, 0.0, 1.0}}, {"point", {50.0, 50.0, 0.0}}};
  document.add("pattern", {{"features", {2}}, {"layout", "polygon"}, {"axis", axis}, {"sides", 4}, {"perSide", 2}, {"from", {60.0, 50.0, 0.0}}});
  INFO(document.state()["features"].dump(1));
  CHECK(errorOf(document, 3).empty());
  CHECK(infoOf(document, 3)["instances"] == 7);
  CHECK_THAT(volume(document), WithinRel(100000.0 - 8.0 * pi * 10.0, 1e-9));
  // Corners on the circle of radius 10, the middles of the sides between them.
  checkPoint(axisPoint(document, "pattern:3:1,0:cylinder:2:wall"), {55.0, 55.0, 0.0}, 1e-7);
  checkPoint(axisPoint(document, "pattern:3:2,0:cylinder:2:wall"), {50.0, 60.0, 0.0}, 1e-7);
  checkPoint(axisPoint(document, "pattern:3:7,0:cylinder:2:wall"), {55.0, 45.0, 0.0}, 1e-7);
  // Half the polygon, a pitch along the sides of about 4.7: three on each side.
  document.update(3, {{"features", {2}}, {"layout", "polygon"}, {"axis", axis}, {"sides", 4}, {"pitch", 4.7}, {"span", 180.0}, {"from", {60.0, 50.0, 0.0}}});
  CHECK(infoOf(document, 3)["instances"] == 6);
  checkPoint(axisPoint(document, "pattern:3:6,0:cylinder:2:wall"), {40.0, 50.0, 0.0}, 1e-7);
  CHECK(contains(refusal([&] {
                   document.update(3, {{"features", {2}}, {"layout", "polygon"}, {"axis", axis}, {"sides", 2}, {"perSide", 1}, {"from", {60.0, 50.0, 0.0}}});
                 }),
                 "from 3 to 100"));
  checkSound(document);
}

TEST_CASE("a spiral pattern moves instances along an Archimedean spiral that starts at the original") {
  Document document;
  document.add("block", {{"dx", 200.0}, {"dy", 200.0}, {"dz", 10.0}});
  document.add("cylinder", {{"point", {100.0, 100.0, 0.0}}, {"diameter", 1.0}, {"height", 10.0}, {"boolean", "subtract"}});
  const Json z = {{"type", "datum"}, {"name", "Z"}};
  const Json x = {{"type", "datum"}, {"name", "X"}};
  document.add("pattern", {{"features", {2}}, {"layout", "spiral"}, {"axis", z}, {"reference", x}, {"turns", 2}, {"radialPitch", 10.0}, {"pitch", 5.0}});
  INFO(document.state()["features"].dump(1));
  CHECK(errorOf(document, 3).empty());
  // Two turns of a spiral growing 10 a turn are 128.6 long: 25 instances 5 apart.
  CHECK(infoOf(document, 3)["instances"] == 25);
  const double a = 10.0 / (2.0 * pi);
  const auto arc = [&](double t) { return a / 2.0 * (t * std::sqrt(1.0 + t * t) + std::asinh(t)); };
  double low = 0.0;
  double high = 4.0 * pi;
  for (int step = 0; step < 200; ++step) {
    (arc((low + high) / 2.0) < 5.0 ? low : high) = (low + high) / 2.0;
  }
  const double theta = (low + high) / 2.0;
  checkPoint(axisPoint(document, "pattern:3:1,0:cylinder:2:wall"), {100.0 + a * theta * std::cos(theta), 100.0 + a * theta * std::sin(theta), 0.0}, 1e-6);
  // Left-handed, the spiral turns the other way.
  document.update(3, {{"features", {2}}, {"layout", "spiral"}, {"axis", z}, {"reference", x}, {"turns", 2}, {"radialPitch", 10.0}, {"pitch", 5.0}, {"hand", "left"}});
  checkPoint(axisPoint(document, "pattern:3:1,0:cylinder:2:wall"), {100.0 + a * theta * std::cos(theta), 100.0 - a * theta * std::sin(theta), 0.0}, 1e-6);
  CHECK_THAT(volume(document), WithinRel(400000.0 - 26.0 * pi * 0.25 * 10.0, 1e-9));
  checkSound(document);
}

TEST_CASE("a linear pattern staggers every other row by half a pitch, or keeps only the frame of its grid") {
  Document document;
  document.add("block", {{"dx", 100.0}, {"dy", 100.0}, {"dz", 10.0}});
  document.add("cylinder", {{"point", {10.0, 10.0, 0.0}}, {"diameter", 2.0}, {"height", 10.0}, {"boolean", "subtract"}});
  const Json alongX = {{"direction", {{"type", "datum"}, {"name", "X"}}}, {"count", 4}, {"pitch", 20.0}};
  const Json alongY = {{"direction", {{"type", "datum"}, {"name", "Y"}}}, {"count", 3}, {"pitch", 20.0}};
  const auto grid = [&](const Json& extra) {
    Json params = {{"features", {2}}, {"layout", "linear"}, {"direction1", alongX}, {"direction2", alongY}};
    params.update(extra);
    return params;
  };
  const double hole = pi * 10.0;
  document.add("pattern", grid({{"stagger", "direction1"}}));
  INFO(document.state()["features"].dump(1));
  CHECK(errorOf(document, 3).empty());
  CHECK(infoOf(document, 3)["instances"] == 11);
  CHECK_THAT(volume(document), WithinRel(100000.0 - 12.0 * hole, 1e-9));
  CHECK(document.solid()->stats().faces == 6 + 12);
  checkPoint(axisPoint(document, "pattern:3:0,1:cylinder:2:wall"), {20.0, 30.0, 0.0}, 1e-7);
  checkPoint(axisPoint(document, "pattern:3:3,1:cylinder:2:wall"), {80.0, 30.0, 0.0}, 1e-7);
  checkPoint(axisPoint(document, "pattern:3:1,2:cylinder:2:wall"), {30.0, 50.0, 0.0}, 1e-7);

  document.update(3, grid({{"stagger", "direction2"}}));
  checkPoint(axisPoint(document, "pattern:3:1,0:cylinder:2:wall"), {30.0, 20.0, 0.0}, 1e-7);
  checkPoint(axisPoint(document, "pattern:3:2,1:cylinder:2:wall"), {50.0, 30.0, 0.0}, 1e-7);

  // Four by three: the frame leaves out the two in the middle row that are not on its ends.
  document.update(3, grid({{"frameOnly", true}}));
  CHECK(infoOf(document, 3)["instances"] == 9);
  CHECK_THAT(volume(document), WithinRel(100000.0 - 10.0 * hole, 1e-9));
  CHECK_FALSE(document.solid()->faceByName("pattern:3:1,1:cylinder:2:wall").has_value());
  checkPoint(axisPoint(document, "pattern:3:3,1:cylinder:2:wall"), {70.0, 30.0, 0.0}, 1e-7);
  checkSound(document);

  CHECK(contains(refusal([&] { document.update(3, {{"features", {2}}, {"layout", "linear"}, {"direction1", alongX}, {"stagger", "direction1"}}); }),
                 "needs the second direction"));
  CHECK(contains(refusal([&] { document.update(3, grid({{"stagger", "both"}})); }), "unknown stagger"));
}

TEST_CASE("a circular pattern keeps the orientation of the input when asked, and radiates rings outwards") {
  Document document;
  document.add("block", {{"dx", 100.0}, {"dy", 100.0}, {"dz", 10.0}});
  document.add("block", {{"origin", {68.0, 49.0, 0.0}}, {"dx", 4.0}, {"dy", 2.0}, {"dz", 10.0}, {"boolean", "subtract"}});
  const Json axis = {{"type", "vector"}, {"direction", {0.0, 0.0, 1.0}}, {"point", {50.0, 50.0, 0.0}}};
  const Json quarter = {{"count", 4}, {"pitch", 90.0}};
  const auto circular = [&](const Json& extra) {
    Json params = {{"features", {2}}, {"layout", "circular"}, {"axis", axis}, {"angular", quarter}};
    params.update(extra);
    return params;
  };
  const double slot = 4.0 * 2.0 * 10.0;
  // Turned with its place, the slot's far end faces away from the axis at every instance.
  document.add("pattern", circular(Json::object()));
  CHECK_THAT(volume(document), WithinRel(100000.0 - 4.0 * slot, 1e-9));
  checkPoint(faceCentre(document, "pattern:3:1,0:box:2:xmax"), {50.0, 72.0, 5.0}, 1e-7);
  // Same as input: only moved, the slot is still 4 long along x a quarter turn round.
  document.update(3, circular({{"orientation", "sameAsInput"}, {"from", {70.0, 50.0, 0.0}}}));
  INFO(document.state()["features"].dump(1));
  CHECK(errorOf(document, 3).empty());
  CHECK_THAT(volume(document), WithinRel(100000.0 - 4.0 * slot, 1e-9));
  checkPoint(faceCentre(document, "pattern:3:1,0:box:2:xmax"), {52.0, 70.0, 5.0}, 1e-7);
  checkPoint(faceCentre(document, "pattern:3:2,0:box:2:xmax"), {32.0, 50.0, 5.0}, 1e-7);
  checkSound(document);

  // A second ring 15 further out, the instances of each ring turned as those of the first.
  document.update(3, circular({{"from", {70.0, 50.0, 0.0}}, {"radiate", {{"count", 2}, {"pitch", 15.0}}}}));
  CHECK(infoOf(document, 3)["instances"] == 7);
  CHECK_THAT(volume(document), WithinRel(100000.0 - 8.0 * slot, 1e-9));
  checkPoint(faceCentre(document, "pattern:3:0,1:box:2:xmax"), {87.0, 50.0, 5.0}, 1e-7);
  checkPoint(faceCentre(document, "pattern:3:1,1:box:2:xmax"), {50.0, 87.0, 5.0}, 1e-7);
  document.update(3, circular({{"orientation", "sameAsInput"}, {"from", {70.0, 50.0, 0.0}}, {"radiate", {{"count", 2}, {"pitch", 15.0}}}}));
  checkPoint(faceCentre(document, "pattern:3:1,1:box:2:xmax"), {52.0, 85.0, 5.0}, 1e-7);
  checkSound(document);

  CHECK(contains(refusal([&] { document.update(3, circular({{"radiate", {{"count", 2}, {"pitch", 15.0}}}})); }), "reference point"));
  CHECK(contains(refusal([&] { document.update(3, circular({{"from", {50.0, 50.0, 0.0}}, {"radiate", {{"count", 2}, {"pitch", 15.0}}}})); }), "on its axis"));
}
