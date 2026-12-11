// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <numbers>

#include "modeling_support.hpp"

using namespace support;

namespace {

std::uint32_t faceOfKind(const kernel::Solid& solid, kernel::FaceGeometry::Kind kind) {
  for (std::uint32_t id = 1; id <= solid.faceNames().size(); ++id) {
    if (solid.faceGeometry(id, false).kind == kind) return id;
  }
  FAIL("no face of the kind asked for");
  return 0;
}

std::uint32_t edgeOfKind(const kernel::Solid& solid, kernel::EdgeGeometry::Kind kind) {
  for (std::uint32_t id = 1; id <= solid.edgeNames().size(); ++id) {
    if (solid.edgeGeometry(id).kind == kind) return id;
  }
  FAIL("no edge of the kind asked for");
  return 0;
}

void checkAll(const std::vector<double>& values, double expected) {
  REQUIRE_FALSE(values.empty());
  for (const double value : values) CHECK_THAT(value, WithinAbs(expected, 1e-7));
}

void checkMesh(const kernel::FaceCurvature& face) {
  const auto nodes = face.positions.size() / 3;
  CHECK(face.positions.size() == nodes * 3);
  CHECK(face.gaussian.size() == nodes);
  CHECK(face.mean.size() == nodes);
  REQUIRE(face.triangles.size() >= 3);
  CHECK(face.triangles.size() % 3 == 0);
  CHECK(*std::max_element(face.triangles.begin(), face.triangles.end()) < nodes);
}

}  // namespace

TEST_CASE("a cylinder has the curvature of its radius across and none along, its flat faces none") {
  const auto cylinder = kernel::Solid::cylinder({0.0, 0.0, 0.0}, {0.0, 0.0, 1.0}, 5.0, 10.0, "c");
  const auto side = cylinder.faceCurvature(faceOfKind(cylinder, kernel::FaceGeometry::Kind::Cylinder), 0.1);
  checkMesh(side);
  checkAll(side.maximum, 1.0 / 5.0);
  checkAll(side.minimum, 0.0);
  checkAll(side.gaussian, 0.0);
  checkAll(side.mean, 0.1);
  const auto end = cylinder.faceCurvature(faceOfKind(cylinder, kernel::FaceGeometry::Kind::Plane), 0.1);
  checkMesh(end);
  checkAll(end.gaussian, 0.0);
  checkAll(end.maximum, 0.0);
  checkAll(end.minimum, 0.0);
}

TEST_CASE("a sphere has a gaussian curvature of one over its radius squared, its poles included") {
  const auto sphere = kernel::Solid::sphere({1.0, 2.0, 3.0}, 4.0, "s");
  const auto face = sphere.faceCurvature(1, 0.05);
  checkMesh(face);
  CHECK(face.positions.size() / 3 > 50);
  checkAll(face.gaussian, 1.0 / 16.0);
  checkAll(face.mean, 0.25);
  checkAll(face.minimum, 0.25);
  checkAll(face.maximum, 0.25);
}

TEST_CASE("the wall of a hole bends towards its outward normal and is signed negative") {
  const auto block = kernel::Solid::box({-10.0, -10.0, 0.0}, 20.0, 20.0, 10.0, "b");
  const auto drilled = block.subtracted(kernel::Solid::cylinder({0.0, 0.0, -1.0}, {0.0, 0.0, 1.0}, 3.0, 12.0, "h"));
  const auto wall = drilled.faceCurvature(faceOfKind(drilled, kernel::FaceGeometry::Kind::Cylinder), 0.05);
  checkMesh(wall);
  checkAll(wall.minimum, -1.0 / 3.0);
  checkAll(wall.maximum, 0.0);
  checkAll(wall.gaussian, 0.0);
}

TEST_CASE("the comb of a circular edge is constant and points to its centre, that of a straight edge is null") {
  const auto cylinder = kernel::Solid::cylinder({0.0, 0.0, 0.0}, {0.0, 0.0, 1.0}, 5.0, 10.0, "c");
  const auto comb = cylinder.edgeCurvature(edgeOfKind(cylinder, kernel::EdgeGeometry::Kind::Circle), 40);
  REQUIRE(comb.size() == 40);
  for (const auto& sample : comb) {
    CHECK_THAT(sample.curvature, WithinAbs(0.2, 1e-9));
    CHECK_THAT(sample.point[0] + 5.0 * sample.normal[0], WithinAbs(0.0, 1e-7));
    CHECK_THAT(sample.point[1] + 5.0 * sample.normal[1], WithinAbs(0.0, 1e-7));
    CHECK_THAT(sample.normal[2], WithinAbs(0.0, 1e-9));
  }
  const auto block = kernel::Solid::box({0.0, 0.0, 0.0}, 10.0, 10.0, 10.0, "b");
  const auto straight = block.edgeCurvature(1, 7);
  REQUIRE(straight.size() == 7);
  for (const auto& sample : straight) {
    CHECK(sample.curvature == 0.0);
    CHECK(sample.normal == std::array<double, 3>{0.0, 0.0, 0.0});
  }
}

TEST_CASE("a document analyses the curvature of a face and of an edge by name") {
  Document document = block();
  const auto flat = document.measure("curvature", {{"entity", faceRef("extrude:2:end")}});
  CHECK(flat.at("kind") == "face");
  CHECK(flat.at("triangles").size() % 3 == 0);
  CHECK(flat.at("gaussian").size() * 3 == flat.at("positions").size());
  for (const auto& value : flat.at("maximum")) CHECK(value.get<double>() == 0.0);

  document.add("cylinder", {{"diameter", 8.0}, {"height", 5.0}, {"point", {0.0, 0.0, 30.0}}});
  REQUIRE(document.bodies().size() == 2);
  const auto& body = document.bodies().back().solid;
  const auto edge = edgeOfKind(body, kernel::EdgeGeometry::Kind::Circle);
  const auto comb = document.measure("curvature", {{"entity", {{"type", "edge"}, {"name", body.edgeNames()[edge - 1]}, {"body", document.bodies().back().name}}}, {"samples", 12}});
  CHECK(comb.at("kind") == "edge");
  REQUIRE(comb.at("samples").size() == 12);
  for (const auto& sample : comb.at("samples")) CHECK_THAT(sample.at("curvature").get<double>(), WithinAbs(0.25, 1e-9));
  CHECK_THROWS(document.measure("curvature", {{"entity", {{"type", "point"}, {"at", {0.0, 0.0, 0.0}}}}}));
}

TEST_CASE("analysis objects are kept with the part by name, undone in one step, saved and checked") {
  Document document = block();
  const Json comb = {{"name", "Curve Curvature 1"},
                     {"kind", "comb"},
                     {"refs", Json::array({{{"type", "edge"}, {"name", "extrude:2:end:1"}}})},
                     {"settings", {{"scale", 100}, {"density", 40}}},
                     {"visible", true}};
  document.saveAnalysis(comb);
  REQUIRE(document.analyses().size() == 1);
  CHECK(document.state()["analyses"][0]["kind"] == "comb");

  Json hidden = comb;
  hidden["name"] = "curve curvature 1";
  hidden["visible"] = false;
  document.saveAnalysis(hidden);
  REQUIRE(document.analyses().size() == 1);
  CHECK(document.analyses()[0]["visible"] == false);

  const auto reopened = Document::load(document.save());
  REQUIRE(reopened.analyses().size() == 1);
  CHECK(reopened.analyses()[0] == document.analyses()[0]);

  document.undo();
  CHECK(document.analyses()[0]["visible"] == true);
  document.deleteAnalysis("CURVE CURVATURE 1");
  CHECK(document.analyses().empty());
  CHECK_THROWS_AS(document.deleteAnalysis("Curve Curvature 1"), std::invalid_argument);

  Json noRefs = comb;
  noRefs["refs"] = Json::array();
  CHECK_THROWS_AS(document.saveAnalysis(noRefs), std::invalid_argument);
  Json unknown = comb;
  unknown["kind"] = "isocline";
  CHECK_THROWS_AS(document.saveAnalysis(unknown), std::invalid_argument);
  Json extra = comb;
  extra["results"] = Json::array();
  CHECK_THROWS_AS(document.saveAnalysis(extra), std::invalid_argument);
  CHECK(document.analyses().empty());
}

TEST_CASE("the nodes of a face analysis carry the outward normal, and a face cut by parallel planes gives the comb of each section") {
  const auto cylinder = kernel::Solid::cylinder({0.0, 0.0, 0.0}, {0.0, 0.0, 1.0}, 5.0, 10.0, "c");
  const auto end = cylinder.faceCurvature(faceOfKind(cylinder, kernel::FaceGeometry::Kind::Plane), 0.1);
  REQUIRE(end.normals.size() == end.positions.size());
  // The first plane found is either end: its normal points away from the middle of the cylinder.
  const double outward = end.positions[2] > 5.0 ? 1.0 : -1.0;
  for (std::size_t node = 0; node < end.normals.size() / 3; ++node) {
    CHECK_THAT(end.normals[3 * node + 2], WithinAbs(outward, 1e-12));
  }
  const auto side = cylinder.faceCurvature(faceOfKind(cylinder, kernel::FaceGeometry::Kind::Cylinder), 0.1);
  for (std::size_t node = 0; node < side.normals.size() / 3; ++node) {
    const double x = side.positions[3 * node];
    const double y = side.positions[3 * node + 1];
    CHECK_THAT(side.normals[3 * node] * x + side.normals[3 * node + 1] * y, WithinAbs(5.0, 1e-9));
  }

  // Planes square to the axis every 3 mm from z = 1: four circles, of curvature 1/5 toward the axis.
  const std::uint32_t wall = faceOfKind(cylinder, kernel::FaceGeometry::Kind::Cylinder);
  const auto sections = cylinder.sectionCurvature(wall, {0.0, 0.0, 1.0}, 1.0, 3.0, 24);
  std::vector<double> heights;
  for (const auto& section : sections) {
    REQUIRE(section.size() >= 2);
    for (const auto& sample : section) {
      CHECK_THAT(sample.curvature, WithinAbs(0.2, 1e-6));
      CHECK_THAT(sample.normal[0] * sample.point[0] + sample.normal[1] * sample.point[1], WithinAbs(-5.0, 1e-6));
    }
    heights.push_back(section.front().point[2]);
  }
  std::ranges::sort(heights);
  heights.erase(std::unique(heights.begin(), heights.end(), [](double a, double b) { return std::abs(a - b) < 1e-9; }), heights.end());
  REQUIRE(heights.size() == 4);
  for (std::size_t k = 0; k < 4; ++k) CHECK_THAT(heights[k], WithinAbs(1.0 + 3.0 * static_cast<double>(k), 1e-9));
  // Along the axis, the sections are straight.
  for (const auto& section : cylinder.sectionCurvature(wall, {1.0, 0.0, 0.0}, 0.0, 2.0, 10)) {
    for (const auto& sample : section) CHECK_THAT(sample.curvature, WithinAbs(0.0, 1e-9));
  }
  CHECK_THROWS(cylinder.sectionCurvature(wall, {0.0, 0.0, 1.0}, 0.0, 0.001, 10));
}

namespace {

std::uint32_t planeFacing(const kernel::Solid& solid, const std::array<double, 3>& normal, double offset) {
  for (std::uint32_t id = 1; id <= solid.faceNames().size(); ++id) {
    const auto face = solid.faceGeometry(id, false);
    if (face.kind != kernel::FaceGeometry::Kind::Plane) continue;
    const auto& n = face.direction;
    const double along = n[0] * normal[0] + n[1] * normal[1] + n[2] * normal[2];
    const double at = face.point[0] * normal[0] + face.point[1] * normal[1] + face.point[2] * normal[2];
    if (std::abs(std::abs(along) - 1.0) < 1e-9 && std::abs(at - offset) < 1e-9) return id;
  }
  FAIL("no plane facing that way at that offset");
  return 0;
}

kernel::Pick faceOf(const kernel::Solid& solid, std::uint32_t id) { return {&solid, kernel::EntityKind::Face, id}; }

}  // namespace

TEST_CASE("an edge blend meets its faces in position and tangency, its curvature jumping by one over its radius") {
  Document document = block();
  document.add("edgeBlend", {{"edges", {"edge(extrude:2:end|extrude:2:side:12)"}}, {"radius", 3.0}});
  const auto& solid = *document.solid();
  const std::uint32_t blend = faceOfKind(solid, kernel::FaceGeometry::Kind::Cylinder);
  const std::uint32_t top = planeFacing(solid, {0.0, 0.0, 1.0}, height);
  const std::array<std::uint32_t, 2> pair{blend, top};
  const auto between = solid.edgesBetween(pair);
  REQUIRE(between.size() == 1);
  const auto samples = solid.edgeContinuity(between.front(), 25);
  REQUIRE(samples.size() == 25);
  for (const auto& sample : samples) {
    CHECK(sample.gap < 1e-7);
    CHECK(sample.angle < 1e-6);
    const double blendSide = std::max(sample.sectional[0], sample.sectional[1]);
    CHECK_THAT(std::abs(sample.sectional[0] - sample.sectional[1]), WithinAbs(1.0 / 3.0, 1e-7));
    CHECK_THAT(blendSide, WithinAbs(1.0 / 3.0, 1e-7));
    CHECK_THAT(sample.point[2], WithinAbs(height, 1e-7));
    CHECK_THAT(sample.normal[2], WithinAbs(1.0, 1e-9));
  }

  const auto measured =
      document.measure("continuity", {{"faces", {faceRef(solid.faceNames()[blend - 1]), faceRef("extrude:2:end"), faceRef("extrude:2:side:12")}}, {"samples", 10}});
  CHECK(measured.at("kind") == "continuity");
  REQUIRE(measured.at("edges").size() == 2);
  for (const auto& edge : measured.at("edges")) {
    REQUIRE(edge.at("samples").size() == 10);
    for (const auto& sample : edge.at("samples")) CHECK(sample.at("angle").get<double>() < 1e-6);
  }
  CHECK_THROWS(document.measure("continuity", {{"faces", {faceRef("extrude:2:end"), faceRef("extrude:2:start")}}}));
}

TEST_CASE("two planes folded by thirty degrees meet at an angle of thirty degrees, curvature equal") {
  Document document;
  const double rise = 10.0 * std::tan(std::numbers::pi / 6.0);
  Json sketch = emptySketch(datum("XY"));
  const std::vector<std::array<double, 2>> corners{{0.0, 0.0}, {20.0, 0.0}, {20.0, 5.0}, {10.0, 5.0}, {0.0, 5.0 + rise}};
  const auto count = static_cast<std::uint32_t>(corners.size());
  for (std::uint32_t k = 0; k < count; ++k) sketch["entities"].push_back(point(k + 1, corners[k][0], corners[k][1]));
  for (std::uint32_t k = 0; k < count; ++k) sketch["entities"].push_back(line(11 + k, k + 1, (k + 1) % count + 1));
  document.add("sketch", sketch);
  document.add("extrude", {{"sketch", 1}, {"end", 8.0}});
  const auto& solid = *document.solid();
  const std::uint32_t flat = planeFacing(solid, {0.0, 1.0, 0.0}, 5.0);
  std::uint32_t slope = 0;
  for (std::uint32_t id = 1; id <= solid.faceNames().size(); ++id) {
    const auto face = solid.faceGeometry(id, false);
    if (face.kind == kernel::FaceGeometry::Kind::Plane && std::abs(face.direction[0]) > 0.1 && std::abs(face.direction[1]) > 0.1) slope = id;
  }
  REQUIRE(slope != 0);
  const std::array<std::uint32_t, 2> pair{flat, slope};
  const auto between = solid.edgesBetween(pair);
  REQUIRE(between.size() == 1);
  for (const auto& sample : solid.edgeContinuity(between.front(), 12)) {
    CHECK(sample.gap < 1e-7);
    CHECK_THAT(sample.angle, WithinAbs(30.0, 1e-7));
    CHECK_THAT(sample.sectional[0], WithinAbs(0.0, 1e-12));
    CHECK_THAT(sample.sectional[1], WithinAbs(0.0, 1e-12));
    CHECK_THAT(sample.point[0], WithinAbs(10.0, 1e-7));
  }
}

TEST_CASE("a face two above another deviates from it by two everywhere, signed by the side its reference faces") {
  const auto base = kernel::Solid::box({0.0, 0.0, 0.0}, 10.0, 10.0, 10.0, "a");
  const auto above = kernel::Solid::box({2.0, 2.0, 12.0}, 6.0, 6.0, 1.0, "b");
  const std::array<kernel::Pick, 1> reference{faceOf(base, planeFacing(base, {0.0, 0.0, 1.0}, 10.0))};
  const auto gauge = kernel::measureDeviation(faceOf(above, planeFacing(above, {0.0, 0.0, 1.0}, 12.0)), reference, 0.1);
  CHECK(gauge.isSigned);
  REQUIRE(gauge.distances.size() == gauge.positions.size() / 3);
  REQUIRE(gauge.triangles.size() >= 3);
  checkAll(gauge.distances, 2.0);
  // The underside of the upper block faces down, towards the foot of the lower one: positive there,
  // negative from the top of the lower block, which lies under it, but on the side the face turns away from.
  const std::array<kernel::Pick, 1> underside{faceOf(above, planeFacing(above, {0.0, 0.0, 1.0}, 12.0))};
  const auto foot = kernel::measureDeviation(faceOf(base, planeFacing(base, {0.0, 0.0, 1.0}, 0.0)), underside, 0.1);
  REQUIRE(foot.distances.size() > 4);
  for (const double distance : foot.distances) CHECK(distance > 12.0 - 1e-7);
  const std::array<kernel::Pick, 1> lid{faceOf(above, planeFacing(above, {0.0, 0.0, 1.0}, 13.0))};
  const auto under = kernel::measureDeviation(reference[0], lid, 0.1);
  for (const double distance : under.distances) CHECK(distance < -3.0 + 1e-7);
  kernel::Pick corner;
  corner.point = {0.0, 0.0, 0.0};
  const std::array<kernel::Pick, 1> origin{corner};
  const auto toPoint = kernel::measureDeviation(reference[0], origin, 0.1);
  CHECK_FALSE(toPoint.isSigned);
  CHECK_THAT(*std::max_element(toPoint.distances.begin(), toPoint.distances.end()), WithinAbs(std::sqrt(300.0), 1e-7));
}

TEST_CASE("a cylinder touches its tangent plane along a line, where it deviates by nothing") {
  const auto cylinder = kernel::Solid::cylinder({0.0, 0.0, 0.0}, {0.0, 0.0, 1.0}, 5.0, 10.0, "c");
  const auto slab = kernel::Solid::box({5.0, -10.0, 0.0}, 10.0, 20.0, 10.0, "p");
  const std::array<kernel::Pick, 1> plane{faceOf(slab, planeFacing(slab, {1.0, 0.0, 0.0}, 5.0))};
  const auto gauge = kernel::measureDeviation(faceOf(cylinder, faceOfKind(cylinder, kernel::FaceGeometry::Kind::Cylinder)), plane, 0.05);
  std::size_t touching = 0;
  for (std::size_t node = 0; node < gauge.distances.size(); ++node) {
    const double x = gauge.positions[3 * node];
    const double y = gauge.positions[3 * node + 1];
    CHECK_THAT(gauge.distances[node], WithinAbs(5.0 - x, 1e-7));
    if (std::abs(y) < 1e-9 && std::abs(x - 5.0) < 1e-9) {
      ++touching;
      CHECK(std::abs(gauge.distances[node]) < 1e-9);
    }
  }
  CHECK(touching >= 2);
  CHECK(*std::min_element(gauge.distances.begin(), gauge.distances.end()) > -1e-9);
}

TEST_CASE("a document measures the deviation of a face from a datum plane by name") {
  Document document = block();
  const auto gauge = document.measure("deviation", {{"entity", faceRef("extrude:2:end")}, {"references", {datum("XY")}}});
  CHECK(gauge.at("kind") == "deviation");
  CHECK(gauge.at("signed") == true);
  REQUIRE_FALSE(gauge.at("distances").empty());
  for (const auto& distance : gauge.at("distances")) CHECK_THAT(distance.get<double>(), WithinAbs(height, 1e-9));
  CHECK_THROWS(document.measure("deviation", {{"entity", faceRef("extrude:2:end")}, {"references", Json::array()}}));
}
