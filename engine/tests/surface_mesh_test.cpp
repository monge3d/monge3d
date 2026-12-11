// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "wireframe_support.hpp"

#include <numbers>

using namespace support;

namespace {

std::uint32_t addLine(Document& document, const Triple& from, const Triple& to) {
  return document.add("line", {{"points", {at(from[0], from[1], from[2]), at(to[0], to[1], to[2])}}});
}

std::uint32_t addArc(Document& document, const Triple& start, const Triple& middle, const Triple& end) {
  return document.add("arc", {{"type", "threePoints"}, {"points", {at(start[0], start[1], start[2]), at(middle[0], middle[1], middle[2]), at(end[0], end[1], end[2])}}});
}

Json refsOf(const std::vector<std::uint32_t>& ids) {
  Json refs = Json::array();
  for (const std::uint32_t id : ids) {
    refs.push_back(curveRef(id));
  }
  return refs;
}

// Three lines along X at Y 0, 10 and 20, crossed by three along Y at X 0, 15 and 30, all on XY.
struct Grid {
  Document document;
  std::vector<std::uint32_t> primaries;
  std::vector<std::uint32_t> crosses;
};

Grid flatGrid() {
  Grid grid;
  for (const double y : {0.0, 10.0, 20.0}) {
    grid.primaries.push_back(addLine(grid.document, {0.0, y, 0.0}, {30.0, y, 0.0}));
  }
  for (const double x : {0.0, 15.0, 30.0}) {
    grid.crosses.push_back(addLine(grid.document, {x, 0.0, 0.0}, {x, 20.0, 0.0}));
  }
  return grid;
}

double distance(const Triple& a, const std::array<double, 3>& b) { return std::hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); }

// The name of the edge of a body whose middle is at a point, or empty.
std::string edgeThrough(const Document& document, const std::string& body, const Triple& middle) {
  const kernel::Solid& solid = bodyOf(document, body);
  const auto names = solid.edgeNames();
  for (std::uint32_t id = 1; id <= names.size(); ++id) {
    if (distance(middle, solid.edgePointAt(id, solid.edgeGeometry(id).length / 2.0).point) < 1e-6) {
      return names[id - 1];
    }
  }
  return {};
}

// How far a body passes from a point.
double gap(const Document& document, const std::string& body, const Triple& point) { return distance(point, bodyOf(document, body).nearestFace(point).point); }

// How far from vertical, in degrees, the normal of a body is at the point of it nearest to a point.
double tilt(const Document& document, const std::string& body, const Triple& near) {
  const auto nearest = bodyOf(document, body).nearestFace(near);
  return std::acos(std::min(1.0, std::abs(nearest.normal[2]))) * 180.0 / pi;
}

}  // namespace

TEST_CASE("a mesh of three by three lines gives the flat rectangle they span") {
  Grid grid = flatGrid();
  const auto mesh = grid.document.add("throughCurveMesh", {{"primaries", refsOf(grid.primaries)}, {"crosses", refsOf(grid.crosses)}});
  const std::string body = std::to_string(mesh);
  const auto stats = bodyOf(grid.document, body).stats();
  CHECK(bodyOf(grid.document, body).sheet());
  CHECK(stats.valid);
  CHECK(stats.faces == 1);
  CHECK(stats.edges == 4);
  CHECK_THAT(stats.area, WithinRel(600.0, 1e-6));
  CHECK(hasFace(bodyOf(grid.document, body), "throughCurveMesh:" + body + ":face"));
  CHECK(dependsOn(grid.document, mesh) == std::vector<std::uint32_t>{1, 2, 3, 4, 5, 6});
  const auto inside = bodyOf(grid.document, body).nearestFace({7.0, 13.0, 5.0});
  CHECK(distance({7.0, 13.0, 0.0}, inside.point) < 1e-6);

  const Json with = grid.document.state()["features"];
  const Json bodies = grid.document.state()["bodies"];
  grid.document.undo();
  CHECK(grid.document.bodies().empty());
  grid.document.redo();
  CHECK(grid.document.state()["features"] == with);
  CHECK(grid.document.state()["bodies"] == bodies);

  // The last cross moved out to 40, with the ends of the primaries: the mesh follows.
  for (const std::uint32_t id : grid.primaries) {
    const double y = 10.0 * static_cast<double>(id - 1);
    grid.document.update(id, {{"points", {at(0.0, y, 0.0), at(40.0, y, 0.0)}}});
  }
  grid.document.update(grid.crosses.back(), {{"points", {at(40.0, 0.0, 0.0), at(40.0, 20.0, 0.0)}}});
  CHECK(errorOf(grid.document, mesh).empty());
  CHECK_THAT(bodyOf(grid.document, body).stats().area, WithinRel(800.0, 1e-6));

  // Primaries running past the first and the last cross: the mesh ends at the crosses.
  for (const std::uint32_t id : grid.primaries) {
    const double y = 10.0 * static_cast<double>(id - 1);
    grid.document.update(id, {{"points", {at(-5.0, y, 0.0), at(45.0, y, 0.0)}}});
  }
  CHECK(errorOf(grid.document, mesh).empty());
  CHECK_THAT(bodyOf(grid.document, body).stats().area, WithinRel(800.0, 1e-6));
  checkSound(grid.document);
}

TEST_CASE("a mesh of arcs and straight lines gives a patch of the cylinder they lie on") {
  // Quarter arcs of radius 10 about Z at heights 0, 5 and 10, crossed at 0, 45 and 90 degrees.
  Document document;
  const double r = 10.0;
  const double s = r * std::sqrt(0.5);
  std::vector<std::uint32_t> primaries;
  for (const double z : {0.0, 5.0, 10.0}) {
    primaries.push_back(addArc(document, {r, 0.0, z}, {s, s, z}, {0.0, r, z}));
  }
  std::vector<std::uint32_t> crosses;
  for (const auto& [x, y] : {std::pair{r, 0.0}, std::pair{s, s}, std::pair{0.0, r}}) {
    crosses.push_back(addLine(document, {x, y, 0.0}, {x, y, 10.0}));
  }
  const auto mesh = document.add("throughCurveMesh", {{"primaries", refsOf(primaries)}, {"crosses", refsOf(crosses)}});
  const std::string body = std::to_string(mesh);
  const auto stats = bodyOf(document, body).stats();
  CHECK(stats.valid);
  CHECK(stats.faces == 1);
  CHECK(stats.edges == 4);
  // A quarter of the side of a cylinder of radius 10 and height 10.
  CHECK_THAT(stats.area, WithinRel(50.0 * pi, 1e-5));
  for (const double angle : {pi / 8.0, 3.0 * pi / 8.0}) {
    for (const double z : {2.5, 7.5}) {
      CAPTURE(angle, z);
      const Triple onCylinder{r * std::cos(angle), r * std::sin(angle), z};
      CHECK(distance(onCylinder, bodyOf(document, body).nearestFace(onCylinder).point) < 1e-4);
    }
  }
  checkSound(document);
}

TEST_CASE("a mesh drawn in any sense and order, its curves running past the others, spans the same rectangle") {
  Grid grid = flatGrid();
  Document& document = grid.document;
  // The middle primary drawn from X 30 back to 0, the crosses given from X 30 to 0 and running 5 past the first and last primaries.
  document.update(grid.primaries[1], {{"points", {at(30.0, 10.0, 0.0), at(0.0, 10.0, 0.0)}}});
  for (std::size_t k = 0; k < grid.crosses.size(); ++k) {
    const double x = 15.0 * static_cast<double>(k);
    document.update(grid.crosses[k], {{"points", {at(x, -5.0, 0.0), at(x, 25.0, 0.0)}}});
  }
  const Json crosses = {curveRef(grid.crosses[2]), curveRef(grid.crosses[1]), curveRef(grid.crosses[0])};
  const auto mesh = document.add("throughCurveMesh", {{"primaries", refsOf(grid.primaries)}, {"crosses", crosses}});
  const std::string body = std::to_string(mesh);
  const auto stats = bodyOf(document, body).stats();
  CHECK(stats.valid);
  CHECK(stats.faces == 1);
  CHECK(stats.edges == 4);
  CHECK_THAT(stats.area, WithinRel(600.0, 1e-6));
  for (const auto& [corner, beyond] : {std::pair{Triple{0.0, 0.0, 0.0}, Triple{-3.0, -3.0, 0.0}}, std::pair{Triple{30.0, 0.0, 0.0}, Triple{33.0, -3.0, 0.0}},
                                       std::pair{Triple{0.0, 20.0, 0.0}, Triple{-3.0, 23.0, 0.0}}, std::pair{Triple{30.0, 20.0, 0.0}, Triple{33.0, 23.0, 0.0}}}) {
    CAPTURE(corner);
    CHECK(distance(corner, bodyOf(document, body).nearestFace(beyond).point) < 1e-6);
  }
  for (const Triple& onCurve : {Triple{7.0, 10.0, 0.0}, Triple{15.0, 3.0, 0.0}, Triple{23.0, 20.0, 0.0}}) {
    CAPTURE(onCurve);
    CHECK(gap(document, body, onCurve) < 1e-6);
  }
  checkSound(document);
}

TEST_CASE("a mesh leaves the edge of a sheet tangent to it at G1") {
  // A plate 30 by 10 below Y 0, and lines rising from its edge at Y 0 at 30 degrees to it, to a line 20 away.
  Document document;
  document.add("rectangle", {{"point", at(0.0, -10.0, 0.0)}, {"point2", at(30.0, 0.0, 0.0)}});
  document.add("boundedPlane", {{"section", curveRef(1)}});
  const double c = 10.0 * std::numbers::sqrt3;
  const auto left = addLine(document, {0.0, 0.0, 0.0}, {0.0, c, 10.0});
  const auto right = addLine(document, {30.0, 0.0, 0.0}, {30.0, c, 10.0});
  // Half-way up, running 5 past both crosses.
  const auto middle = addLine(document, {-5.0, c / 2.0, 5.0}, {35.0, c / 2.0, 5.0});
  const auto top = addLine(document, {0.0, c, 10.0}, {30.0, c, 10.0});
  const std::string rim = edgeThrough(document, "2", {15.0, 0.0, 0.0});
  REQUIRE(!rim.empty());
  const Json primaries = {{{"type", "edge"}, {"name", rim}, {"body", "2"}}, curveRef(middle), curveRef(top)};
  const Json crosses = {curveRef(left), curveRef(right)};

  // A second plate beside the first, along X 30 to 40.
  const auto square = document.add("rectangle", {{"point", at(30.0, -10.0, 0.0)}, {"point2", at(40.0, 0.0, 0.0)}});
  const auto other = document.add("boundedPlane", {{"section", curveRef(square)}});
  const std::string otherEdge = edgeThrough(document, std::to_string(other), {35.0, 0.0, 0.0});
  REQUIRE(!otherEdge.empty());

  // At G0 the mesh is the plane of the lines, 30 degrees off the plate.
  const auto flat = document.add("throughCurveMesh", {{"primaries", primaries}, {"crosses", crosses}});
  CHECK_THAT(bodyOf(document, std::to_string(flat)).stats().area, WithinRel(30.0 * 20.0, 1e-6));
  CHECK_THAT(tilt(document, std::to_string(flat), {15.0, 0.05, 0.0}), WithinAbs(30.0, 0.1));

  const auto mesh = document.add("throughCurveMesh", {{"primaries", primaries}, {"crosses", crosses}, {"continuity", {{"firstPrimary", "G1"}}}});
  const std::string body = std::to_string(mesh);
  CHECK(bodyOf(document, body).stats().valid);
  CHECK(bodyOf(document, body).stats().faces == 1);
  for (const double x : {10.0, 15.0, 20.0}) {
    CAPTURE(x);
    CHECK(tilt(document, body, {x, 0.05, 0.0}) < 2.0);
    CHECK(gap(document, body, {x, c / 2.0, 5.0}) < 0.01);
    CHECK(gap(document, body, {x, c, 10.0}) < 0.01);
  }
  // The middle primary is trimmed to the crosses: nothing of the sheet reaches past them.
  CHECK(distance({0.0, c / 2.0, 5.0}, bodyOf(document, body).nearestFace({-5.0, c / 2.0, 5.0}).point) < 0.01);
  CHECK(dependsOn(document, mesh) == std::vector<std::uint32_t>{2, 3, 4, 5, 6});
  checkSound(document);

  CHECK(contains(refusal([&] { document.update(mesh, {{"primaries", primaries}, {"crosses", crosses}, {"continuity", {{"firstPrimary", "G3"}}}}); }), "G0, G1 or G2"));
  CHECK(contains(refusal([&] { document.update(mesh, {{"primaries", primaries}, {"crosses", crosses}, {"continuity", {{"firstRail", "G1"}}}}); }),
                 "not firstRail"));
  // The top is a line of a sketch: no face to leave tangent to.
  CHECK(contains(refusal([&] { document.update(mesh, {{"primaries", primaries}, {"crosses", crosses}, {"continuity", {{"lastPrimary", "G1"}}}}); }),
                 "primary 3 takes lastPrimary continuity from the face of an edge of a sheet"));
  // The rim and an edge of the sheet beside the plate as one bounding curve.
  const Json mixed = {{{"type", "edge"}, {"name", rim}, {"body", "2"}}, {{"type", "edge"}, {"name", otherEdge}, {"body", std::to_string(other)}}};
  CHECK(contains(refusal([&] { document.update(mesh, {{"primaries", {mixed, curveRef(middle), curveRef(top)}}, {"crosses", crosses}, {"continuity", {{"firstPrimary", "G1"}}}}); }),
                 "takes its edges from several bodies"));
}

TEST_CASE("a mesh is refused when its curves do not meet or do not bound it") {
  Grid grid = flatGrid();
  Document& document = grid.document;
  const Json primaries = refsOf(grid.primaries);
  const Json crosses = refsOf(grid.crosses);
  CHECK(contains(refusal([&] { document.add("throughCurveMesh", {{"primaries", {primaries[0]}}, {"crosses", crosses}}); }), "two primary curves at least"));
  CHECK(contains(refusal([&] { document.add("throughCurveMesh", {{"primaries", primaries}, {"crosses", {crosses[0]}}}); }), "two cross curves at least"));
  CHECK(contains(refusal([&] { document.add("throughCurveMesh", {{"primaries", primaries}, {"crosses", crosses}, {"tolerance", 0.0}}); }), "greater than zero"));
  CHECK(contains(refusal([&] { document.add("throughCurveMesh", {{"crosses", crosses}}); }), "two primary curves at least"));
  CHECK(contains(refusal([&] { document.add("throughCurveMesh", {{"primaries", primaries}}); }), "two cross curves at least"));

  // The middle cross lifted 1 above the others misses all three primaries.
  const auto lifted = addLine(document, {15.0, 0.0, 1.0}, {15.0, 20.0, 1.0});
  const std::string apart = refusal([&] { document.add("throughCurveMesh", {{"primaries", primaries}, {"crosses", {crosses[0], curveRef(lifted), crosses[2]}}}); });
  CHECK(contains(apart, "do not all meet within the intersection tolerance of 0.01"));
  CHECK(contains(apart, "primary 1 and cross 2 are 1 apart, primary 2 and cross 2 are 1 apart, primary 3 and cross 2 are 1 apart"));
  // The middle primary given last: the crosses meet the primaries out of their order.
  CHECK(contains(refusal([&] { document.add("throughCurveMesh", {{"primaries", {primaries[0], primaries[2], primaries[1]}}, {"crosses", crosses}}); }),
                 "the primary curves are not met in their order along cross 1"));

  // Cross curves are open.
  const auto ring = document.add("circle", {{"center", at(0.0, 0.0, 50.0)}, {"radius", 5.0}});
  CHECK(contains(refusal([&] { document.add("throughCurveMesh", {{"primaries", primaries}, {"crosses", {crosses[0], curveRef(ring)}}}); }), "cross 2 is closed"));
  CHECK(document.bodies().empty());

  // Within a tolerance of 1.5 the lifted cross is taken to meet the primaries, and the surface passes between them.
  const auto between = document.add("throughCurveMesh", {{"primaries", primaries}, {"crosses", {crosses[0], curveRef(lifted), crosses[2]}}, {"tolerance", 1.5}});
  CHECK(bodyOf(document, std::to_string(between)).stats().valid);
  CHECK(bodyOf(document, std::to_string(between)).stats().faces == 1);

  // A primary bending sharply over the middle cross: a smooth surface cannot follow the crease within a tenth of the tolerance.
  const auto up = addLine(document, {0.0, 40.0, 0.0}, {15.0, 40.0, 10.0});
  const auto down = addLine(document, {15.0, 40.0, 10.0}, {30.0, 40.0, 0.0});
  const auto far = addLine(document, {0.0, 60.0, 0.0}, {30.0, 60.0, 0.0});
  const auto ridgeLeft = addLine(document, {0.0, 40.0, 0.0}, {0.0, 60.0, 0.0});
  const auto ridgeMiddle = addLine(document, {15.0, 40.0, 10.0}, {15.0, 60.0, 0.0});
  const auto ridgeRight = addLine(document, {30.0, 40.0, 0.0}, {30.0, 60.0, 0.0});
  const std::string strays = refusal([&] {
    document.add("throughCurveMesh", {{"primaries", {Json::array({curveRef(up), curveRef(down)}), curveRef(far)}},
                                      {"crosses", {curveRef(ridgeLeft), curveRef(ridgeMiddle), curveRef(ridgeRight)}}});
  });
  CHECK(contains(strays, "the surface through the mesh strays"));
  CHECK(contains(strays, "more than the gap at its meetings and a tenth of the intersection tolerance, 0.001"));
}

TEST_CASE("curves of a mesh that miss each other: the surface runs half-way, through the primaries or through the crosses") {
  Grid grid;
  for (const double y : {0.0, 10.0, 20.0}) {
    const double z = y == 10.0 ? 0.004 : 0.0;
    grid.primaries.push_back(addLine(grid.document, {0.0, y, z}, {30.0, y, z}));
  }
  for (const double x : {0.0, 15.0, 30.0}) {
    grid.crosses.push_back(addLine(grid.document, {x, 0.0, 0.0}, {x, 20.0, 0.0}));
  }
  const Json primaries = refsOf(grid.primaries);
  const Json crosses = refsOf(grid.crosses);
  const auto mesh = grid.document.add("throughCurveMesh", {{"primaries", primaries}, {"crosses", crosses}});
  const std::string body = std::to_string(mesh);
  const auto check = [&] {
    const auto stats = bodyOf(grid.document, body).stats();
    CHECK(stats.valid);
    CHECK(stats.faces == 1);
    CHECK(stats.edges == 4);
  };
  check();
  CHECK_THAT(gap(grid.document, body, {5.0, 10.0, 0.004}), WithinAbs(0.002, 2e-4));
  grid.document.update(mesh, {{"primaries", primaries}, {"crosses", crosses}, {"emphasis", "primary"}});
  check();
  CHECK(gap(grid.document, body, {5.0, 10.0, 0.004}) < 1e-4);
  CHECK(gap(grid.document, body, {25.0, 10.0, 0.004}) < 1e-4);
  grid.document.update(mesh, {{"primaries", primaries}, {"crosses", crosses}, {"emphasis", "cross"}});
  check();
  CHECK(gap(grid.document, body, {5.0, 10.0, 0.0}) < 1e-4);
  CHECK(gap(grid.document, body, {15.0, 5.0, 0.0}) < 1e-4);
  CHECK_THAT(bodyOf(grid.document, body).stats().area, WithinRel(600.0, 1e-6));
  checkSound(grid.document);
  CHECK(contains(refusal([&] { grid.document.update(mesh, {{"primaries", primaries}, {"crosses", crosses}, {"emphasis", "middle"}}); }), "not middle"));
}

TEST_CASE("a point as the last primary closes the mesh to it") {
  Document document;
  const std::vector<std::uint32_t> primaries = {addLine(document, {0.0, 0.0, 0.0}, {30.0, 0.0, 0.0}), addLine(document, {7.5, 10.0, 0.0}, {22.5, 10.0, 0.0})};
  const std::vector<std::uint32_t> crosses = {addLine(document, {0.0, 0.0, 0.0}, {15.0, 20.0, 0.0}), addLine(document, {15.0, 0.0, 0.0}, {15.0, 20.0, 0.0}),
                                              addLine(document, {30.0, 0.0, 0.0}, {15.0, 20.0, 0.0})};
  const auto mesh = document.add("throughCurveMesh", {{"primaries", refsOf(primaries)}, {"crosses", refsOf(crosses)}, {"endPoint", at(15.0, 20.0, 0.0)}});
  const std::string body = std::to_string(mesh);
  const auto stats = bodyOf(document, body).stats();
  CHECK(stats.valid);
  CHECK(stats.faces == 1);
  CHECK_THAT(stats.area, WithinRel(300.0, 1e-6));
  CHECK(gap(document, body, {15.0, 20.0, 0.0}) < 1e-6);
  CHECK(gap(document, body, {15.0, 15.0, 0.0}) < 1e-6);
  checkSound(document);
  // One primary curve and the point are enough; a point the crosses miss is refused.
  document.update(mesh, {{"primaries", refsOf({primaries[0]})}, {"crosses", refsOf(crosses)}, {"endPoint", at(15.0, 20.0, 0.0)}});
  CHECK_THAT(bodyOf(document, body).stats().area, WithinRel(300.0, 1e-6));
  CHECK(contains(refusal([&] { document.update(mesh, {{"primaries", refsOf(primaries)}, {"crosses", refsOf(crosses)}, {"endPoint", at(15.0, 21.0, 0.0)}}); }), "do not all meet"));
}

namespace {

// Three circles of radius 10 about Z at heights 0, 10 and 20, each starting
// away from the four lines up the cylinder that cross them; the first line
// is given again as the last cross.
struct Tube {
  Document document;
  std::vector<std::uint32_t> primaries;
  std::vector<std::uint32_t> crosses;
};

Tube tube() {
  Tube made;
  const double r = 10.0;
  for (const double z : {0.0, 10.0, 20.0}) {
    const double start = (z + 30.0) * pi / 180.0;
    made.primaries.push_back(made.document.add(
        "circle", {{"type", "threePoints"},
                   {"points", {at(r * std::cos(start), r * std::sin(start), z), at(r * std::cos(start + 2.0), r * std::sin(start + 2.0), z),
                               at(r * std::cos(start + 4.0), r * std::sin(start + 4.0), z)}}}));
  }
  for (const double angle : {0.0, 90.0, 180.0, 270.0}) {
    const double a = angle * pi / 180.0;
    made.crosses.push_back(addLine(made.document, {r * std::cos(a), r * std::sin(a), 0.0}, {r * std::cos(a), r * std::sin(a), 20.0}));
  }
  made.crosses.push_back(made.crosses.front());
  return made;
}

}  // namespace

TEST_CASE("closed primaries crossed round by the first cross again close into the cylinder they lie on") {
  Tube made = tube();
  const auto mesh = made.document.add("throughCurveMesh", {{"primaries", refsOf(made.primaries)}, {"crosses", refsOf(made.crosses)}});
  const std::string body = std::to_string(mesh);
  const kernel::Solid& solid = bodyOf(made.document, body);
  const auto stats = solid.stats();
  CHECK_FALSE(solid.sheet());
  CHECK(stats.valid);
  CHECK(stats.faces == 3);
  CHECK(stats.edges == 3);
  CHECK_THAT(stats.volume, WithinRel(pi * 100.0 * 20.0, 2e-5));
  CHECK_THAT(stats.area, WithinRel(2.0 * pi * 10.0 * 20.0 + 2.0 * pi * 100.0, 2e-5));
  for (const char* face : {":face", ":start", ":end"}) {
    CHECK(hasFace(solid, "throughCurveMesh:" + body + face));
  }
  // On every curve, between the meetings and across the seam of each circle.
  for (const double degrees : {15.0, 45.0, 135.0, 200.0, 300.0, 350.0}) {
    const double a = degrees * pi / 180.0;
    for (const double z : {0.0, 10.0, 20.0}) {
      CHECK(gap(made.document, body, {10.0 * std::cos(a), 10.0 * std::sin(a), z}) < 1e-4);
    }
  }
  for (const double z : {2.5, 7.5, 13.0, 19.0}) {
    CHECK(gap(made.document, body, {0.0, -10.0, z}) < 1e-4);
    CHECK(gap(made.document, body, {10.0, 0.0, z}) < 1e-4);
  }
  checkSound(made.document);
  // As a sheet: the open tube, closed on its seam.
  made.document.update(mesh, {{"primaries", refsOf(made.primaries)}, {"crosses", refsOf(made.crosses)}, {"bodyType", "sheet"}});
  const auto sheet = bodyOf(made.document, body).stats();
  CHECK(bodyOf(made.document, body).sheet());
  CHECK(sheet.valid);
  CHECK(sheet.faces == 1);
  CHECK(sheet.edges == 3);
  CHECK_THAT(sheet.area, WithinRel(2.0 * pi * 10.0 * 20.0, 2e-5));
  // Without the first cross again, the mesh spans three quarters of the round.
  const std::vector<std::uint32_t> open(made.crosses.begin(), made.crosses.end() - 1);
  made.document.update(mesh, {{"primaries", refsOf(made.primaries)}, {"crosses", refsOf(open)}});
  CHECK(bodyOf(made.document, body).sheet());
  CHECK(bodyOf(made.document, body).stats().edges == 4);
  CHECK_THAT(bodyOf(made.document, body).stats().area, WithinRel(0.75 * 2.0 * pi * 10.0 * 20.0, 1e-5));
}

TEST_CASE("a mesh closes round through closed primaries only") {
  Grid grid = flatGrid();
  std::vector<std::uint32_t> crosses = grid.crosses;
  crosses.push_back(crosses.front());
  CHECK(contains(refusal([&] { grid.document.add("throughCurveMesh", {{"primaries", refsOf(grid.primaries)}, {"crosses", refsOf(crosses)}}); }),
                 "closes round through closed primaries only"));
}

TEST_CASE("a spine runs the cross curves through the planes square to it") {
  Document document;
  const std::vector<std::uint32_t> primaries = {addLine(document, {0.0, 0.0, 0.0}, {10.0, 0.0, 0.0}), addLine(document, {0.0, 0.0, 10.0}, {10.0, 0.0, 10.0})};
  // An arc of radius 5.125 about (10, -1.125, 5), its height not even in its angle.
  const std::vector<std::uint32_t> crosses = {addLine(document, {0.0, 0.0, 0.0}, {0.0, 0.0, 10.0}),
                                              addArc(document, {10.0, 0.0, 0.0}, {10.0, 4.0, 5.0}, {10.0, 0.0, 10.0})};
  const Json params = {{"primaries", refsOf(primaries)}, {"crosses", refsOf(crosses)}};
  Json along = params;
  along["spine"] = curveRef(addLine(document, {-5.0, 0.0, -1.0}, {-5.0, 0.0, 11.0}));
  const auto mesh = document.add("throughCurveMesh", along);
  const std::string body = std::to_string(mesh);
  const auto stats = bodyOf(document, body).stats();
  CHECK(bodyOf(document, body).sheet());
  CHECK(stats.valid);
  CHECK(stats.faces == 1);
  CHECK(stats.edges == 4);
  // Half-way across at the height 2.5, the surface is half-way out to the arc at that height.
  const Triple halfway{5.0, (std::sqrt(5.125 * 5.125 - 2.5 * 2.5) - 1.125) / 2.0, 2.5};
  CHECK(gap(document, body, halfway) < 1e-4);
  CHECK(gap(document, body, {10.0, 5.125 * std::cos(0.5) - 1.125, 5.0 + 5.125 * std::sin(0.5)}) < 1e-5);
  CHECK(gap(document, body, {0.0, 0.0, 3.7}) < 1e-5);
  CHECK(gap(document, body, {6.3, 0.0, 10.0}) < 1e-5);
  checkSound(document);
  // Without, the arc is run evenly in its angle and the surface passes elsewhere.
  document.update(mesh, params);
  CHECK(gap(document, body, halfway) > 0.02);
  Json across = params;
  across["spine"] = curveRef(addLine(document, {-1.0, -5.0, 0.0}, {11.0, -5.0, 0.0}));
  CHECK(contains(refusal([&] { document.update(mesh, across); }), "spine"));
}
