// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "wireframe_support.hpp"

#include <algorithm>
#include <format>
#include <functional>

using namespace support;

namespace {

std::string edgeBetween(const std::string& one, const std::string& other) { return std::format("edge({}|{})", one, other); }

// A plate 30 by 20 on XY at the origin: body "2", its face named "boundedPlane:2:face".
Document plate() {
  Document document;
  document.add("rectangle", {{"point", at(0.0, 0.0, 0.0)}, {"point2", at(30.0, 20.0, 0.0)}});
  document.add("boundedPlane", {{"section", curveRef(1)}});
  return document;
}

// A sheet standing on x = 30 from y = 0 to 20, from z0 to z1: the body named after the extrusion.
std::uint32_t wall(Document& document, double z0, double z1) {
  Json sketch = emptySketch(datum("XY"));
  sketch["entities"] = {point(1, 30.0, 0.0), point(2, 30.0, 20.0), line(11, 1, 2)};
  const auto id = document.add("sketch", sketch);
  return document.add("extrude", {{"sketch", id}, {"start", z0}, {"end", z1}, {"bodyType", "sheet"}});
}

std::string wallFace(std::uint32_t id) { return "extrude:" + std::to_string(id) + ":side:11"; }

Json side(const std::string& face, bool reverse) {
  Json made = {{"faces", {face}}};
  if (reverse) {
    made["reverse"] = true;
  }
  return made;
}

double faceArea(const kernel::Solid& solid, const std::string& prefix) {
  double total = 0.0;
  const auto names = solid.faceNames();
  for (std::uint32_t id = 1; id <= names.size(); ++id) {
    if (names[id - 1].starts_with(prefix)) {
      total += solid.faceGeometry(id).area;
    }
  }
  return total;
}

// An L 30 by 25, its arms 10 wide, extruded 20 high: body "2"; faces side:13 (y = 10) and side:14 (x = 10) meet in its inner corner.
Document ell() {
  Json sketch = emptySketch(datum("XY"));
  const std::vector<std::array<double, 2>> corners = {{0.0, 0.0}, {30.0, 0.0}, {30.0, 10.0}, {10.0, 10.0}, {10.0, 25.0}, {0.0, 25.0}};
  for (std::uint32_t k = 0; k < corners.size(); ++k) {
    sketch["entities"].push_back(point(k + 1, corners[k][0], corners[k][1]));
  }
  for (std::uint32_t k = 0; k < corners.size(); ++k) {
    sketch["entities"].push_back(line(11 + k, k + 1, (k + 1) % 6 + 1));
  }
  Document document;
  document.add("sketch", sketch);
  document.add("extrude", {{"sketch", 1}, {"end", 20.0}});
  return document;
}

}  // namespace

TEST_CASE("a face blend rolls a ball between two sheets that share no edge, trims them and sews them into one") {
  constexpr double r = 3.0;
  Document document = plate();
  const auto upright = wall(document, 0.0, 10.0);
  const auto blend = document.add("faceBlend", {{"face1", side("boundedPlane:2:face", false)}, {"face2", side(wallFace(upright), false)}, {"radius", r}});
  REQUIRE(document.bodies().size() == 1);
  const auto& solid = bodyOf(document, "2");
  const auto stats = solid.stats();
  CHECK(stats.valid);
  CHECK(stats.faces == 3);
  CHECK(stats.edges == 10);
  const double quarter = std::numbers::pi / 2.0 * r * 20.0;
  CHECK_THAT(faceArea(solid, "faceBlend:"), WithinRel(quarter, 1e-6));
  CHECK_THAT(stats.area, WithinRel((30.0 - r) * 20.0 + (10.0 - r) * 20.0 + quarter, 1e-6));
  CHECK(hasFace(solid, "boundedPlane:2:face"));
  CHECK(hasFace(solid, wallFace(upright)));
  CHECK(infoOf(document, blend)["tool"] == std::to_string(upright));
  CHECK(infoOf(document, blend)["kind"] == "sheet");
  checkSound(document);

  // Undone and redone: the same body.
  const Json with = document.state()["bodies"];
  document.undo();
  CHECK(document.bodies().size() == 2);
  document.redo();
  CHECK(document.state()["bodies"] == with);

  // A wall standing clear of the plate: the ball still reaches both.
  document.update(upright, {{"sketch", upright - 1}, {"start", 1.0}, {"end", 10.0}, {"bodyType", "sheet"}});
  CHECK_THAT(bodyOf(document, "2").stats().area, WithinRel((30.0 - r) * 20.0 + (10.0 - r) * 20.0 + quarter, 1e-6));

  // Untrimmed: the blend is a sheet of its own and the faces stay whole.
  Document apart = plate();
  const auto standing = wall(apart, 0.0, 10.0);
  const auto loose = apart.add("faceBlend", {{"face1", side("boundedPlane:2:face", false)}, {"face2", side(wallFace(standing), false)}, {"radius", r}, {"trim", false}});
  REQUIRE(apart.bodies().size() == 3);
  const auto sheet = bodyOf(apart, std::to_string(loose)).stats();
  CHECK(sheet.valid);
  CHECK(sheet.faces == 1);
  CHECK(sheet.edges == 4);
  CHECK_THAT(sheet.area, WithinRel(quarter, 1e-6));
  CHECK_THAT(bodyOf(apart, "2").stats().area, WithinRel(600.0, 1e-9));
  checkSound(apart);
}

TEST_CASE("a face blend between two adjacent faces of a block takes off what an edge blend of the same radius does") {
  // The normals of the faces point out of the block: the side the ball fits on is found.
  const std::vector<std::pair<std::string, std::string>> pairs = {
      {"extrude:2:end", "extrude:2:side:12"}, {"extrude:2:side:11", "extrude:2:start"}, {"extrude:2:side:13", "extrude:2:start"}};
  for (const double r : {2.0, 5.0}) {
    for (const auto& [one, other] : pairs) {
      CAPTURE(r, one, other);
      Document faces = block();
      faces.add("faceBlend", {{"face1", side(one, false)}, {"face2", side(other, false)}, {"radius", r}});
      Document edge = block();
      edge.add("edgeBlend", {{"edges", {edgeBetween(one, other)}}, {"radius", r}});
      const auto stats = bodyOf(faces, "2").stats();
      const double length = other == "extrude:2:side:12" ? depth : width;
      CHECK(stats.valid);
      CHECK(stats.faces == 7);
      CHECK(stats.edges == bodyOf(edge, "2").stats().edges);
      CHECK_THAT(volume(faces), WithinRel(volume(edge), 1e-6));
      CHECK_THAT(volume(faces), WithinRel(blockVolume - (1.0 - pi / 4.0) * r * r * length, 1e-6));
      CHECK_THAT(faceArea(bodyOf(faces, "2"), "faceBlend:"), WithinRel(pi / 2.0 * r * length, 1e-6));
      CHECK(hasFace(faces, one));
      // Tangent to both faces along its edges.
      const auto& solid = bodyOf(faces, "2");
      const std::uint32_t blend = solid.faceByName("faceBlend:3:face").value_or(0);
      std::vector<std::uint32_t> expected = {blend, solid.faceByName(one).value_or(0), solid.faceByName(other).value_or(0)};
      std::ranges::sort(expected);
      CHECK(solid.tangentFaces(blend) == expected);
      checkSound(faces);
    }
  }
  // Reverse Direction turns a side away from where the ball fits.
  Document turned = block();
  CHECK(contains(refusal([&] { turned.add("faceBlend", {{"face1", side("extrude:2:end", true)}, {"face2", side("extrude:2:side:12", false)}, {"radius", 2.0}}); }), "Reverse Direction"));

  // In the inner corner of an L the ball lies outside the solid: the corner is filled.
  constexpr double r = 4.0;
  Document filled = ell();
  const double before = volume(filled);
  filled.add("faceBlend", {{"face1", side("extrude:2:side:13", false)}, {"face2", side("extrude:2:side:14", false)}, {"radius", r}});
  Document edge = ell();
  edge.add("edgeBlend", {{"edges", {"edge(extrude:2:side:13|extrude:2:side:14)"}}, {"radius", r}});
  const auto stats = bodyOf(filled, "2").stats();
  CHECK(stats.valid);
  CHECK(stats.faces == bodyOf(edge, "2").stats().faces);
  CHECK_THAT(volume(filled), WithinRel(before + (1.0 - std::numbers::pi / 4.0) * r * r * 20.0, 1e-6));
  CHECK_THAT(volume(filled), WithinRel(volume(edge), 1e-6));
  checkSound(filled);
}

TEST_CASE("a face blend is refused when no ball of its radius touches both sets of faces") {
  // The wall is 10 high: a ball of radius 15 touching the plate passes over it.
  Document tall = plate();
  const auto upright = wall(tall, 0.0, 10.0);
  CHECK(contains(refusal([&] { tall.add("faceBlend", {{"face1", side("boundedPlane:2:face", false)}, {"face2", side(wallFace(upright), false)}, {"radius", 15.0}}); }), "no ball of radius 15"));
  // Normals turned away from each other: the ball would lie behind a face.
  CHECK(contains(refusal([&] { tall.add("faceBlend", {{"face1", side("boundedPlane:2:face", true)}, {"face2", side(wallFace(upright), false)}, {"radius", 3.0}}); }), "no ball of radius 3"));

  Document parallel = plate();
  parallel.add("rectangle", {{"point", at(0.0, 0.0, 6.0)}, {"point2", at(30.0, 20.0, 6.0)}});
  parallel.add("boundedPlane", {{"section", curveRef(3)}});
  for (const double r : {2.0, 3.0}) {
    CHECK(contains(refusal([&] { parallel.add("faceBlend", {{"face1", side("boundedPlane:2:face", false)}, {"face2", side("boundedPlane:4:face", true)}, {"radius", r}}); }), "parallel"));
  }
  CHECK(contains(refusal([&] { parallel.add("faceBlend", {{"face1", side("boundedPlane:2:face", false)}, {"face2", side("boundedPlane:2:face", true)}, {"radius", 2.0}}); }), "both sides"));
  CHECK(contains(refusal([&] { parallel.add("faceBlend", {{"face1", {{"faces", Json::array()}}}, {"face2", side("boundedPlane:4:face", true)}, {"radius", 2.0}}); }), "first set"));
  CHECK(contains(refusal([&] { parallel.add("faceBlend", {{"face1", side("boundedPlane:2:face", false)}, {"face2", {{"faces", Json::array()}}}, {"radius", 2.0}}); }), "second set"));
  CHECK(parallel.bodies().size() == 2);
}

TEST_CASE("a face blend runs round a corner of another angle as an edge blend of the same radius does") {
  // A quadrilateral with a corner of 60 degrees at the origin and one of 120 degrees above it.
  constexpr double r = 3.0;
  constexpr double top = 30.0;
  const double slant = top / std::tan(pi / 3.0);
  const auto shape = [&] {
    Json sketch = emptySketch(datum("XY"));
    sketch["entities"] = {point(1, 0.0, 0.0), point(2, 40.0, 0.0), point(3, 40.0, top), point(4, slant, top), line(11, 1, 2), line(12, 2, 3), line(13, 3, 4), line(14, 4, 1)};
    Document document;
    document.add("sketch", sketch);
    document.add("extrude", {{"sketch", 1}, {"end", 20.0}});
    return document;
  };
  const std::vector<std::tuple<std::string, std::string, double>> corners = {{"extrude:2:side:11", "extrude:2:side:14", pi / 3.0}, {"extrude:2:side:13", "extrude:2:side:14", 2.0 * pi / 3.0}};
  for (const auto& [one, other, angle] : corners) {
    CAPTURE(one, angle);
    Document faces = shape();
    const double before = volume(faces);
    faces.add("faceBlend", {{"face1", side(one, false)}, {"face2", side(other, false)}, {"radius", r}});
    Document edge = shape();
    edge.add("edgeBlend", {{"edges", {edgeBetween(one, other)}}, {"radius", r}});
    CHECK(bodyOf(faces, "2").stats().valid);
    CHECK_THAT(volume(faces), WithinRel(before - r * r * (1.0 / std::tan(angle / 2.0) - (pi - angle) / 2.0) * 20.0, 1e-6));
    CHECK_THAT(volume(faces), WithinRel(volume(edge), 1e-6));
    CHECK_THAT(faceArea(bodyOf(faces, "2"), "faceBlend:"), WithinRel((pi - angle) * r * 20.0, 1e-6));
    checkSound(faces);
  }
}

namespace {

// The block with a boss of radius 5 on its top, 10 high, centred at (20, 12.5): its side "extrude:4:side:10", its top "extrude:4:end".
Document bossed() {
  Document document = block();
  document.add("sketch", circle(datum("XY"), 20.0, 12.5, 5.0));
  document.add("extrude", {{"sketch", 3}, {"start", height}, {"end", height + 10.0}, {"boolean", "unite"}});
  return document;
}

// A plate 30 by 20 on XY and an upright sheet cylinder of radius 4 centred at (x, 10), 10 high: bodies "2" and "4".
Document plateAndTube(double x) {
  Document document = plate();
  document.add("sketch", circle(datum("XY"), x, 10.0, 4.0));
  document.add("extrude", {{"sketch", 3}, {"end", 10.0}, {"bodyType", "sheet"}});
  return document;
}

// The area of a torus of radii `major` and `minor` between the angles `from` and `to` round its tube, the whole way round its axis.
double torusArea(double major, double minor, double from, double to) {
  return 2.0 * pi * minor * (major * (to - from) + minor * (std::sin(to) - std::sin(from)));
}

}  // namespace

TEST_CASE("a face blend between a plane and a cylinder runs round it, closed or open") {
  constexpr double r = 2.0;
  constexpr double radius = 5.0;
  // Into the corner at the foot of a boss: a ring added, as an edge blend adds.
  Document foot = bossed();
  const double before = volume(foot);
  foot.add("faceBlend", {{"face1", side("extrude:2:end", false)}, {"face2", side("extrude:4:side:10", false)}, {"radius", r}});
  Document footEdge = bossed();
  footEdge.add("edgeBlend", {{"edges", {"edge(extrude:2:end|extrude:4:side:10)"}}, {"radius", r}});
  const double added = 2.0 * pi * (r * r * (radius + r / 2.0) - pi * r * r / 4.0 * (radius + r) + r * r * r / 3.0);
  CHECK(bodyOf(foot, "2").stats().valid);
  CHECK_THAT(volume(foot), WithinRel(before + added, 1e-5));
  CHECK_THAT(volume(foot), WithinRel(volume(footEdge), 1e-5));
  CHECK_THAT(faceArea(bodyOf(foot, "2"), "faceBlend:"), WithinRel(torusArea(radius + r, r, pi, 1.5 * pi), 1e-5));
  CHECK(bodyOf(foot, "2").stats().faces == bodyOf(footEdge, "2").stats().faces);
  checkSound(foot);

  // Round the rim of the boss: a ring taken off.
  Document rim = bossed();
  rim.add("faceBlend", {{"face1", side("extrude:4:end", false)}, {"face2", side("extrude:4:side:10", false)}, {"radius", r}});
  Document rimEdge = bossed();
  rimEdge.add("edgeBlend", {{"edges", {"edge(extrude:4:end|extrude:4:side:10)"}}, {"radius", r}});
  const double removed = 2.0 * pi * (r * r * (radius - r / 2.0) - pi * r * r / 4.0 * (radius - r) - r * r * r / 3.0);
  CHECK_THAT(volume(rim), WithinRel(before - removed, 1e-5));
  CHECK_THAT(volume(rim), WithinRel(volume(rimEdge), 1e-5));
  checkSound(rim);

  // Two sheets, the normals of the tube pointing into it: the ball fits inside and outside, so it goes where
  // the normals point unless reversed. Reversed: the plate is cut round the tube, the tube above the plate,
  // the three sewn into one tangent sheet.
  constexpr double tube = 4.0;
  Document sheets = plateAndTube(15.0);
  sheets.add("faceBlend", {{"face1", side("boundedPlane:2:face", false)}, {"face2", side("extrude:4:side:10", true)}, {"radius", r}});
  REQUIRE(sheets.bodies().size() == 1);
  const auto& sewn = bodyOf(sheets, "2");
  const double outer = torusArea(tube + r, r, pi, 1.5 * pi);
  CHECK(sewn.stats().valid);
  CHECK(sewn.stats().faces == 3);
  CHECK_THAT(faceArea(sewn, "faceBlend:"), WithinRel(outer, 1e-5));
  CHECK_THAT(sewn.stats().area, WithinRel(600.0 - pi * (tube + r) * (tube + r) + 2.0 * pi * tube * (10.0 - r) + outer, 1e-5));
  const std::uint32_t ring = sewn.faceByName("faceBlend:5:face").value_or(0);
  REQUIRE(ring != 0);
  CHECK(sewn.tangentFaces(ring).size() == 3);
  checkSound(sheets);
  // As the normals point, the tube is blended inside: the plate keeps the disc within it.
  Document inner = plateAndTube(15.0);
  inner.add("faceBlend", {{"face1", side("boundedPlane:2:face", false)}, {"face2", side("extrude:4:side:10", false)}, {"radius", r}});
  const double cup = torusArea(tube - r, r, -0.5 * pi, 0.0);
  CHECK_THAT(faceArea(bodyOf(inner, "2"), "faceBlend:"), WithinRel(cup, 1e-5));
  CHECK_THAT(bodyOf(inner, "2").stats().area, WithinRel(pi * (tube - r) * (tube - r) + 2.0 * pi * tube * (10.0 - r) + cup, 1e-5));

  // A tube standing over the edge of the plate: the ball runs along an arc, the blend left untrimmed.
  Document over = plateAndTube(28.0);
  const auto arc = over.add("faceBlend", {{"face1", side("boundedPlane:2:face", false)}, {"face2", side("extrude:4:side:10", true)}, {"radius", r}, {"trim", false}});
  const double swept = 2.0 * pi - 2.0 * std::acos(2.0 / (tube + r));
  CHECK_THAT(bodyOf(over, std::to_string(arc)).stats().area, WithinRel(outer * swept / (2.0 * pi), 1e-5));
  checkSound(over);
}

TEST_CASE("a face blend with several faces in a set makes a blend for each corner the ball finds") {
  constexpr double r = 3.0;
  const Json ends = {{"faces", {"extrude:2:side:12", "extrude:2:side:14"}}};
  // The top against both ends of the block: two convex corners rounded at once.
  Document both = block();
  both.add("faceBlend", {{"face1", side("extrude:2:end", false)}, {"face2", ends}, {"radius", r}});
  CHECK(bodyOf(both, "2").stats().valid);
  CHECK(bodyOf(both, "2").stats().faces == 8);
  CHECK_THAT(volume(both), WithinRel(blockVolume - 2.0 * (1.0 - pi / 4.0) * r * r * depth, 1e-6));
  checkSound(both);
  // Untrimmed, the two blends apart are two sheets.
  Document apart = block();
  apart.add("faceBlend", {{"face1", side("extrude:2:end", false)}, {"face2", ends}, {"radius", r}, {"trim", false}});
  REQUIRE(apart.bodies().size() == 3);
  double area = 0.0;
  for (const auto& body : apart.bodies()) {
    if (body.name != "2") {
      CHECK(body.solid.stats().valid);
      CHECK(body.solid.stats().faces == 1);
      area += body.solid.stats().area;
    }
  }
  CHECK_THAT(area, WithinRel(pi * r * depth, 1e-6));
}

TEST_CASE("a face blend keeps its name for what follows when the faces it runs between change") {
  Document document = block();
  document.add("faceBlend", {{"face1", side("extrude:2:end", false)}, {"face2", side("extrude:2:side:12", false)}, {"radius", 4.0}});
  document.add("deleteFace", {{"faces", {"faceBlend:3:face"}}});
  CHECK_THAT(volume(document), WithinRel(blockVolume, 1e-6));
  document.update(2, {{"sketch", 1}, {"end", 30.0}});
  CHECK_THAT(volume(document), WithinRel(blockVolume * 1.5, 1e-6));
  checkSound(document);
}

TEST_CASE("a face blend says why it cannot be trimmed") {
  // A wall shorter than the plate is wide: the ball runs across the wall but not across the plate.
  Document narrow = plate();
  Json sketch = emptySketch(datum("XY"));
  sketch["entities"] = {point(1, 30.0, 5.0), point(2, 30.0, 15.0), line(11, 1, 2)};
  const auto drawn = narrow.add("sketch", sketch);
  const auto upright = narrow.add("extrude", {{"sketch", drawn}, {"end", 10.0}, {"bodyType", "sheet"}});
  CHECK(contains(refusal([&] { narrow.add("faceBlend", {{"face1", side("boundedPlane:2:face", false)}, {"face2", side(wallFace(upright), false)}, {"radius", 2.0}}); }), "does not run across"));
  CHECK(narrow.bodies().size() == 2);

  // A solid and a sheet: offered untrimmed only.
  Document mixed = block();
  mixed.add("rectangle", {{"point", at(40.0, 0.0, 5.0)}, {"point2", at(70.0, 25.0, 5.0)}});
  mixed.add("boundedPlane", {{"section", curveRef(3)}});
  CHECK(contains(refusal([&] { mixed.add("faceBlend", {{"face1", side("extrude:2:side:12", false)}, {"face2", side("boundedPlane:4:face", false)}, {"radius", 2.0}}); }), "not both sheets"));
  const auto loose = mixed.add("faceBlend", {{"face1", side("extrude:2:side:12", false)}, {"face2", side("boundedPlane:4:face", false)}, {"radius", 2.0}, {"trim", false}});
  CHECK_THAT(bodyOf(mixed, std::to_string(loose)).stats().area, WithinRel(pi / 2.0 * 2.0 * depth, 1e-6));
}


namespace {

// The section of a blend between two faces at a right angle, the corner at the origin and the contacts `boundary`
// along each face, from its inner poles and its weights: the area it cuts off the corner and the length of its curve.
std::pair<double, double> cornerSection(double boundary, const std::vector<std::array<double, 2>>& inner, const std::vector<double>& weights) {
  std::vector<std::array<double, 2>> poles = {{boundary, 0.0}};
  poles.insert(poles.end(), inner.begin(), inner.end());
  poles.push_back({0.0, boundary});
  const std::size_t degree = poles.size() - 1;
  std::vector<std::array<double, 2>> curve;
  const int steps = 40000;
  for (int k = 0; k <= steps; ++k) {
    const double u = static_cast<double>(k) / steps;
    double x = 0.0, y = 0.0, w = 0.0, binomial = 1.0;
    for (std::size_t j = 0; j <= degree; ++j) {
      const double basis = binomial * std::pow(u, static_cast<double>(j)) * std::pow(1.0 - u, static_cast<double>(degree - j)) * weights[j];
      x += basis * poles[j][0];
      y += basis * poles[j][1];
      w += basis;
      binomial = binomial * static_cast<double>(degree - j) / static_cast<double>(j + 1);
    }
    curve.push_back({x / w, y / w});
  }
  double area = 0.0;
  double length = 0.0;
  for (std::size_t k = 0; k + 1 < curve.size(); ++k) {
    area += (curve[k][0] * curve[k + 1][1] - curve[k + 1][0] * curve[k][1]) / 2.0;
    length += std::hypot(curve[k + 1][0] - curve[k][0], curve[k + 1][1] - curve[k][1]);
  }
  return {std::abs(area), length};
}

// The two principal curvatures and the gaussian at the nodes of a face analysis for which `on` holds.
std::vector<std::array<double, 3>> curvaturesWhere(const kernel::FaceCurvature& mesh, const std::function<bool(double, double, double)>& on) {
  std::vector<std::array<double, 3>> found;
  for (std::size_t node = 0; node < mesh.gaussian.size(); ++node) {
    if (on(mesh.positions[3 * node], mesh.positions[3 * node + 1], mesh.positions[3 * node + 2])) found.push_back({mesh.minimum[node], mesh.maximum[node], mesh.gaussian[node]});
  }
  return found;
}

}  // namespace

TEST_CASE("a conic face blend takes off what a conic edge blend of the same section does, by each of its methods") {
  const double sine = std::numbers::sqrt2 / 2.0;
  struct Case {
    Json params;
    double boundary;
    double rho;
  };
  const std::vector<Case> cases = {
      {{{"conicMethod", "boundaryAndRho"}, {"radius", 5.0}, {"rho", 0.3}}, 5.0, 0.3},
      {{{"conicMethod", "boundaryAndRho"}, {"radius", 4.0}, {"rho", 0.75}}, 4.0, 0.75},
      {{{"conicMethod", "boundaryAndCenter"}, {"radius", 5.0}, {"centerRadius", 3.0}}, 5.0, 1.0 - 3.0 / 5.0 / (1.0 + sine)},
      {{{"conicMethod", "centerAndRho"}, {"centerRadius", 3.0}, {"rho", 0.6}}, 3.0 / (0.4 * (1.0 + sine)), 0.6},
  };
  for (const auto& [given, boundary, rho] : cases) {
    CAPTURE(given.dump());
    Json params = given;
    params["face1"] = side("extrude:2:end", false);
    params["face2"] = side("extrude:2:side:12", false);
    params["shape"] = "conic";
    Document faces = block();
    faces.add("faceBlend", params);
    Json edgeParams = given;
    edgeParams["edges"] = {edgeBetween("extrude:2:end", "extrude:2:side:12")};
    edgeParams["shape"] = "conic";
    Document edge = block();
    edge.add("edgeBlend", edgeParams);
    const auto [area, arc] = cornerSection(boundary, {{0.0, 0.0}}, {1.0, rho / (1.0 - rho), 1.0});
    const auto& solid = bodyOf(faces, "2");
    const auto stats = solid.stats();
    CHECK(stats.valid);
    CHECK(stats.faces == 7);
    CHECK(stats.edges == bodyOf(edge, "2").stats().edges);
    CHECK_THAT(volume(faces), WithinRel(blockVolume - area * depth, 1e-6));
    CHECK_THAT(volume(faces), WithinRel(volume(edge), 1e-6));
    CHECK_THAT(faceArea(solid, "faceBlend:"), WithinRel(arc * depth, 1e-6));
    const std::uint32_t blend = solid.faceByName("faceBlend:3:face").value_or(0);
    std::vector<std::uint32_t> expected = {blend, solid.faceByName("extrude:2:end").value_or(0), solid.faceByName("extrude:2:side:12").value_or(0)};
    std::ranges::sort(expected);
    CHECK(solid.tangentFaces(blend) == expected);
    checkSound(faces);
  }

  // Round the foot of a boss, where the blend runs about an axis.
  Document foot = bossed();
  const double before = volume(foot);
  foot.add("faceBlend", {{"face1", side("extrude:2:end", false)}, {"face2", side("extrude:4:side:10", false)}, {"radius", 2.0}, {"shape", "conic"}, {"rho", 0.4}});
  Document footEdge = bossed();
  footEdge.add("edgeBlend", {{"edges", {"edge(extrude:2:end|extrude:4:side:10)"}}, {"radius", 2.0}, {"shape", "conic"}, {"rho", 0.4}});
  CHECK(bodyOf(foot, "2").stats().valid);
  CHECK(bodyOf(foot, "2").stats().faces == bodyOf(footEdge, "2").stats().faces);
  CHECK(volume(foot) > before);
  CHECK_THAT(volume(foot), WithinRel(volume(footEdge), 1e-6));
  CHECK_THAT(faceArea(bodyOf(foot, "2"), "faceBlend:"), WithinRel(faceArea(bodyOf(footEdge, "2"), "fillet:"), 1e-6));
  checkSound(foot);

  Document wide = block();
  CHECK(contains(refusal([&] {
                   wide.add("faceBlend", {{"face1", side("extrude:2:end", false)},
                                          {"face2", side("extrude:2:side:12", false)},
                                          {"radius", 2.0},
                                          {"shape", "conic"},
                                          {"conicMethod", "boundaryAndCenter"},
                                          {"centerRadius", 4.0}});
                 }),
                 "must be smaller than"));
}

TEST_CASE("a curvature continuous face blend meets the faces with their curvature") {
  constexpr double r = 5.0;
  constexpr double d = 0.4;
  Document faces = block();
  faces.add("faceBlend", {{"face1", side("extrude:2:end", false)}, {"face2", side("extrude:2:side:12", false)}, {"radius", r}, {"shape", "curvature"}, {"depth", d}});
  // Between planes the third pole is the corner.
  const auto [area, arc] = cornerSection(r, {{r * (1.0 - d), 0.0}, {0.0, 0.0}, {0.0, r * (1.0 - d)}}, {1.0, 1.0, 1.0, 1.0, 1.0});
  const auto& solid = bodyOf(faces, "2");
  const auto stats = solid.stats();
  CHECK(stats.valid);
  CHECK(stats.faces == 7);
  CHECK_THAT(volume(faces), WithinRel(blockVolume - area * depth, 1e-6));
  CHECK_THAT(faceArea(solid, "faceBlend:"), WithinRel(arc * depth, 1e-6));
  const std::uint32_t blend = solid.faceByName("faceBlend:3:face").value_or(0);
  REQUIRE(blend != 0);
  CHECK(solid.tangentFaces(blend).size() == 3);
  // Flat where it meets the top, curved in the middle.
  const auto mesh = solid.faceCurvature(blend, 0.05);
  const auto top = curvaturesWhere(mesh, [](double, double, double z) { return z > height - 1e-7; });
  REQUIRE(top.size() >= 2);
  for (const auto& [low, high, gaussian] : top) {
    CHECK_THAT(low, WithinAbs(0.0, 1e-6));
    CHECK_THAT(high, WithinAbs(0.0, 1e-6));
  }
  CHECK(*std::ranges::max_element(mesh.maximum) > 0.2 / r);
  checkSound(faces);

  // Between a plate and a sphere of radius 5 through it, left untrimmed: on the sphere the blend has the
  // sphere's curvatures, on the plate none.
  Document ball = plate();
  ball.add("sphere", {{"center", at(15.0, 10.0, 2.0)}, {"diameter", 10.0}, {"boolean", "none"}});
  const auto made = ball.add("faceBlend", {{"face1", side("boundedPlane:2:face", false)},
                                           {"face2", side("sphere:3:surface", false)},
                                           {"radius", 2.0},
                                           {"shape", "curvature"},
                                           {"depth", 0.5},
                                           {"trim", false}});
  const auto& sheet = bodyOf(ball, std::to_string(made));
  CHECK(sheet.stats().valid);
  REQUIRE(sheet.stats().faces == 1);
  const auto ring = sheet.faceCurvature(1, 0.05);
  const auto onSphere = curvaturesWhere(ring, [](double x, double y, double z) { return std::abs(std::hypot(x - 15.0, y - 10.0, z - 2.0) - 5.0) < 1e-5; });
  const auto onPlate = curvaturesWhere(ring, [](double, double, double z) { return std::abs(z) < 1e-7; });
  REQUIRE(onSphere.size() >= 8);
  REQUIRE(onPlate.size() >= 8);
  for (const auto& [low, high, gaussian] : onSphere) {
    CHECK_THAT(gaussian, WithinAbs(1.0 / 25.0, 1e-3));
    CHECK_THAT(std::abs(low), WithinAbs(0.2, 2e-3));
    CHECK_THAT(std::abs(high), WithinAbs(0.2, 2e-3));
  }
  for (const auto& [low, high, gaussian] : onPlate) {
    CHECK_THAT(low, WithinAbs(0.0, 2e-3));
    CHECK_THAT(high, WithinAbs(0.0, 2e-3));
  }
  checkSound(ball);

  Document deep = block();
  CHECK(contains(refusal([&] {
                   deep.add("faceBlend", {{"face1", side("extrude:2:end", false)}, {"face2", side("extrude:2:side:12", false)}, {"radius", r}, {"shape", "curvature"}, {"depth", 1.0}});
                 }),
                 "depth"));
}

namespace {

// The area a section cuts off a right angle corner, its contacts `along` and `down` from the corner on its two faces
// and its inner poles as `cornerSection` has them for contacts 1 away: an affine image, the area scales with each.
double skewedArea(double along, double down, const std::vector<std::array<double, 2>>& inner, const std::vector<double>& weights) {
  return cornerSection(1.0, inner, weights).first * along * down;
}

// A face blend of `block()` between its top and side:12 at a fraction `v` of its face: how far its contact on the
// top lies from the side, its contact on the side below the top, the rho of its section (where its middle stands
// from the middle of its chord to the corner), and the fraction along the edge from its end of least X, Y, Z.
struct Station {
  double onTop = 0.0;
  double onSide = 0.0;
  double rho = 0.0;
  double along = 0.0;
};

using Point = std::array<double, 3>;

Point minus(const Point& a, const Point& b) { return {a[0] - b[0], a[1] - b[1], a[2] - b[2]}; }
double dot(const Point& a, const Point& b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }

Station stationOf(const kernel::Solid& solid, double v) {
  const std::uint32_t blend = solid.faceByName("faceBlend:3:face").value_or(0);
  const auto plane = solid.faceGeometry(solid.faceByName("extrude:2:side:12").value_or(0), false);
  const Document original = block();
  const auto& before = bodyOf(original, "2");
  const auto edge = before.edgeGeometry(before.edgeByName(edgeBetween("extrude:2:end", "extrude:2:side:12")).value_or(0));
  const auto fromSide = [&](const Point& p) { return dot(minus(p, plane.point), plane.direction); };
  Point first = solid.facePointAt(blend, 0.0, v).point;
  Point second = solid.facePointAt(blend, 1.0, v).point;
  if (std::abs(first[2] - height) > std::abs(second[2] - height)) std::swap(first, second);
  const Point middle = solid.facePointAt(blend, 0.5, v).point;
  CHECK_THAT(first[2], WithinAbs(height, 1e-6));
  CHECK_THAT(fromSide(second), WithinAbs(0.0, 1e-6));
  Station station;
  station.onTop = std::abs(fromSide(first));
  station.onSide = height - second[2];
  // The corner: the contact on the top carried square onto the side.
  Point corner = first;
  Point chord{};
  const double off = fromSide(first);
  for (std::size_t k = 0; k < 3; ++k) {
    corner[k] -= off * plane.direction[k];
    chord[k] = (first[k] + second[k]) / 2.0;
  }
  const Point toCorner = minus(corner, chord);
  station.rho = dot(minus(middle, chord), toCorner) / dot(toCorner, toCorner);
  const Point low = std::ranges::lexicographical_compare(edge.start, edge.end) ? edge.start : edge.end;
  station.along = std::abs(dot(minus(middle, low), edge.direction)) / edge.length;
  return station;
}

double blendLength() {
  const Document original = block();
  const auto& solid = bodyOf(original, "2");
  return solid.edgeLength(solid.edgeByName(edgeBetween("extrude:2:end", "extrude:2:side:12")).value_or(0));
}

Json blockSides(Json params) {
  params["face1"] = side("extrude:2:end", false);
  params["face2"] = side("extrude:2:side:12", false);
  return params;
}

}  // namespace

TEST_CASE("an asymmetric face blend meets each set of faces at its own offset") {
  const double length = blendLength();
  struct Case {
    Json params;
    std::vector<std::array<double, 2>> inner;
    std::vector<double> weights;
  };
  const double rho = 0.4;
  const std::vector<Case> cases = {
      {{{"shape", "tangentAsymmetric"}, {"rho", rho}}, {{0.0, 0.0}}, {1.0, rho / (1.0 - rho), 1.0}},
      {{{"shape", "curvatureAsymmetric"}, {"depth", 0.5}}, {{0.5, 0.0}, {0.0, 0.0}, {0.0, 0.5}}, {1.0, 1.0, 1.0, 1.0, 1.0}},
  };
  for (const auto& [given, inner, weights] : cases) {
    CAPTURE(given.dump());
    Json params = blockSides(given);
    params["offset1"] = 3.0;
    params["offset2"] = 6.0;
    Document document = block();
    document.add("faceBlend", params);
    const auto& solid = bodyOf(document, "2");
    const auto stats = solid.stats();
    CHECK(stats.valid);
    CHECK(stats.faces == 7);
    CHECK(stats.edges == 15);
    CHECK_THAT(volume(document), WithinRel(blockVolume - skewedArea(6.0, 3.0, inner, weights) * length, 1e-6));
    for (const double v : {0.2, 0.5, 0.8}) {
      CAPTURE(v);
      const Station station = stationOf(solid, v);
      // The centre is the first offset from the top: the contact on the side lies that far below it.
      CHECK_THAT(station.onSide, WithinAbs(3.0, 1e-6));
      CHECK_THAT(station.onTop, WithinAbs(6.0, 1e-6));
      if (given["shape"] == "tangentAsymmetric") CHECK_THAT(station.rho, WithinAbs(rho, 1e-5));
    }
    checkSound(document);
  }

  Document wrong = block();
  CHECK(contains(refusal([&] {
                   wrong.add("faceBlend", blockSides({{"shape", "tangentAsymmetric"}, {"conicMethod", "boundaryAndCenter"}, {"offset1", 3.0}, {"offset2", 6.0}, {"centerRadius", 2.0}}));
                 }),
                 "by its offsets and rho"));
}

TEST_CASE("a conic face blend takes a rho that varies along it") {
  const double length = blendLength();
  struct Case {
    Json params;
    std::function<double(double)> rho;
  };
  const std::vector<Case> cases = {
      {{{"shape", "conic"}, {"radius", 5.0}, {"rhoLaw", "linear"}, {"rho", 0.3}, {"endRho", 0.7}}, [](double s) { return 0.3 + 0.4 * s; }},
      {{{"shape", "conic"},
        {"radius", 5.0},
        {"rhoLaw", "cubic"},
        {"rho", 0.3},
        {"endRho", 0.6}},
       [](double s) { return 0.3 + 0.3 * s * s * (3.0 - 2.0 * s); }},
      {{{"shape", "tangentAsymmetric"}, {"offset1", 3.0}, {"offset2", 6.0}, {"rhoLaw", "linear"}, {"rho", 0.25}, {"endRho", 0.65}}, [](double s) { return 0.25 + 0.4 * s; }},
  };
  for (const auto& [given, rho] : cases) {
    CAPTURE(given.dump());
    Document document = block();
    document.add("faceBlend", blockSides(given));
    const auto& solid = bodyOf(document, "2");
    const auto stats = solid.stats();
    CHECK(stats.valid);
    CHECK(stats.faces == 7);
    CHECK(stats.edges == 15);
    const bool asymmetric = given["shape"] == "tangentAsymmetric";
    const double along = asymmetric ? 6.0 : 5.0;
    const double down = asymmetric ? 3.0 : 5.0;
    const auto areaAt = [&](double s) {
      const double r = rho(s);
      return skewedArea(along, down, {{0.0, 0.0}}, {1.0, r / (1.0 - r), 1.0});
    };
    // Simpson's rule on each half.
    double removed = 0.0;
    for (const double from : {0.0, 0.5}) {
      const int steps = 20;
      double sum = 0.0;
      for (int k = 0; k <= steps; ++k) {
        sum += areaAt(from + 0.5 * k / steps) * (k == 0 || k == steps ? 1.0 : k % 2 == 1 ? 4.0 : 2.0);
      }
      removed += sum * (0.5 / steps) / 3.0 * length;
    }
    CHECK_THAT(volume(document), WithinRel(blockVolume - removed, 1e-6));
    for (const double v : {0.15, 0.4, 0.5, 0.75, 0.9}) {
      CAPTURE(v);
      const Station station = stationOf(solid, v);
      CHECK_THAT(station.onSide, WithinAbs(down, 1e-6));
      CHECK_THAT(station.onTop, WithinAbs(along, 1e-6));
      CHECK_THAT(station.rho, WithinAbs(rho(station.along), 1e-5));
    }
    checkSound(document);
  }

  Document beyond = block();
  CHECK(contains(refusal([&] { beyond.add("faceBlend", blockSides({{"shape", "conic"}, {"radius", 5.0}, {"rhoLaw", "linear"}, {"rho", 0.3}, {"endRho", 1.2}})); }),
                 "strictly between 0 and 1 along the blend"));
  Document centred = block();
  CHECK(contains(refusal([&] {
                   centred.add("faceBlend", blockSides({{"shape", "conic"}, {"conicMethod", "centerAndRho"}, {"centerRadius", 3.0}, {"rhoLaw", "linear"}, {"rho", 0.3}, {"endRho", 0.6}}));
                 }),
                 "boundary radius or offsets and rho"));
}
