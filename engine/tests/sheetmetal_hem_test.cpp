// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <functional>

#include "modeling_support.hpp"

using namespace support;

namespace {

constexpr double plateArea = 100.0 * 50.0;

// A half turn of inside radius r in a sheet t thick, along a width.
double halfBend(double r, double t, double along) { return pi / 2.0 * ((r + t) * (r + t) - r * r) * along; }

// The bend allowance of the reference modeler's help, Sheet Metal Part Properties, default Bend Allowance formula
// `(Radius+(Thickness*0.44))*rad(Angle)`: the flat length of a bend is (R + K T) times its angle in radians.
double allowance(double radius, double thickness, double k, double degrees) { return (radius + thickness * k) * degrees * pi / 180.0; }

// Sketch 1 on XY, a rectangle 100 x 50 from the origin, and base tab 2: the plate "2", 1 thick, z from 0 to 1.
Document plate() {
  Document document;
  document.add("sketch", rectangle(datum("XY"), 0.0, 0.0, 100.0, 50.0));
  document.add("sheetTab", {{"sketch", 1}, {"thickness", 1.0}});
  return document;
}

Json farTopEdge(const Document& document) { return {{"type", "edge"}, {"name", edgeBetween(document, "tab:2:side:13", "tab:2:end")}}; }

// The straight edge of body "2" whose ends both satisfy `at`.
Json edgeWhere(const Document& document, const std::function<bool(const std::array<double, 3>&)>& at) {
  const kernel::Solid& solid = bodyOf(document, "2");
  const auto names = solid.edgeNames();
  for (std::uint32_t id = 1; id <= names.size(); ++id) {
    const kernel::EdgeGeometry edge = solid.edgeGeometry(id);
    if (edge.kind == kernel::EdgeGeometry::Kind::Line && at(edge.start) && at(edge.end)) {
      return {{"type", "edge"}, {"name", names[id - 1]}};
    }
  }
  FAIL("no such edge");
  return {};
}

bool near(double a, double b) { return std::abs(a - b) < 1e-6; }

Json plateCorner(const Document& document, double x, double y) {
  return edgeWhere(document, [&](const std::array<double, 3>& p) { return near(p[0], x) && near(p[1], y); });
}

}  // namespace

TEST_CASE("an open hem folds the edge back over its web by a half turn, the flange length straight past the bend") {
  Document document = plate();
  const Json edge = farTopEdge(document);
  const auto hem = document.add("sheetHem", {{"edge", edge}, {"length", 10.0}, {"inset", "bendOutside"}});
  REQUIRE(errorOf(document, hem).empty());
  const auto stats = bodyOf(document, "2").stats();
  CHECK_THAT(stats.volume, WithinRel(plateArea + halfBend(1.0, 1.0, 100.0) + 10.0 * 100.0, 1e-6));
  CHECK(stats.faces == 10);
  CHECK(stats.edges == 24);
  CHECK(stats.valid);
  // The hem lies 2 R above the top of the plate, back from the bend toward the plate.
  auto box = bodyOf(document, "2").box();
  CHECK_THAT(box[1][1], WithinAbs(52.0, 1e-6));
  CHECK_THAT(box[1][2], WithinAbs(4.0, 1e-6));
  const Json bend = infoOf(document, hem)["sheetMetal"]["bends"][0];
  CHECK_THAT(bend["angle"].get<double>(), WithinAbs(180.0, 1e-12));
  CHECK_THAT(bend["flatLength"].get<double>(), WithinRel(allowance(1.0, 1.0, 0.33, 180.0), 1e-12));
  CHECK(infoOf(document, hem)["sheetMetal"]["type"] == "hem");

  // Material Inside: the outer face of the bend reaches no farther than the edge, the plate trimmed by R + T.
  document.update(hem, {{"edge", edge}, {"length", 10.0}, {"radius", 2.0}});
  REQUIRE(errorOf(document, hem).empty());
  CHECK_THAT(volume(document, "2"), WithinRel(100.0 * (50.0 - 3.0) + halfBend(2.0, 1.0, 100.0) + 10.0 * 100.0, 1e-6));
  box = bodyOf(document, "2").box();
  CHECK_THAT(box[1][1], WithinAbs(50.0, 1e-6));
  CHECK_THAT(box[1][2], WithinAbs(6.0, 1e-6));
  CHECK(bodyOf(document, "2").stats().valid);

  // Material Outside: the inner face of the bend on the edge.
  document.update(hem, {{"edge", edge}, {"length", 10.0}, {"inset", "materialOutside"}});
  CHECK_THAT(bodyOf(document, "2").box()[1][1], WithinAbs(51.0, 1e-6));
  checkSound(document);
}

TEST_CASE("a hem unfolds to a strip of its bend allowance over a half turn") {
  Document document = plate();
  const Json edge = farTopEdge(document);
  const auto hem = document.add("sheetHem", {{"edge", edge}, {"length", 10.0}, {"inset", "bendOutside"}});
  const auto flat = document.add("sheetFlatSolid", Json::object());
  REQUIRE(errorOf(document, flat).empty());
  const kernel::Solid& body = bodyOf(document, std::to_string(flat));
  const auto stats = body.stats();
  const double developed = 50.0 + allowance(1.0, 1.0, 0.33, 180.0) + 10.0;
  CHECK_THAT(stats.volume, WithinRel(100.0 * developed, 1e-6));
  CHECK(stats.faces == 6);
  CHECK(stats.edges == 12);
  CHECK(stats.valid);
  const auto box = body.box();
  CHECK_THAT(box[1][1] - box[0][1], WithinAbs(developed, 1e-6));
  CHECK_THAT(box[1][2] - box[0][2], WithinAbs(1.0, 1e-6));
  CHECK(infoOf(document, flat)["flat"]["bends"][0]["feature"] == hem);

  // At the help's neutral factor of its default formula, 0.44, the strip is that formula's bend allowance.
  document.update(hem, {{"edge", edge}, {"length", 10.0}, {"inset", "bendOutside"}, {"neutralFactor", 0.44}});
  REQUIRE(errorOf(document, flat).empty());
  const auto again = bodyOf(document, std::to_string(flat)).box();
  CHECK_THAT(again[1][1] - again[0][1], WithinAbs(50.0 + (1.0 + 1.0 * 0.44) * pi + 10.0, 1e-6));
  checkSound(document);
}

TEST_CASE("a hem is refused with another type, without a flange length, or off a straight edge of the sheet") {
  Document document = plate();
  const Json edge = farTopEdge(document);
  CHECK(contains(refusal([&] { document.add("sheetHem", {{"edge", edge}, {"length", 10.0}, {"type", "closed"}}); }), "open"));
  CHECK(contains(refusal([&] { document.add("sheetHem", {{"edge", edge}, {"length", 0.0}}); }), "flange length"));
  CHECK(contains(refusal([&] { document.add("sheetHem", {{"edge", plateCorner(document, 0.0, 0.0)}, {"length", 10.0}}); }), "flat face of the sheet"));
}

TEST_CASE("break corner rounds or chamfers corners of the outline across the thickness") {
  Document document = plate();
  const auto blend = document.add("sheetBreakCorner", {{"edges", Json::array({plateCorner(document, 0.0, 0.0)})}, {"radius", 5.0}});
  REQUIRE(errorOf(document, blend).empty());
  auto stats = bodyOf(document, "2").stats();
  CHECK_THAT(stats.volume, WithinRel(plateArea - (25.0 - pi * 25.0 / 4.0), 1e-6));
  CHECK(stats.faces == 7);
  CHECK(stats.edges == 15);
  CHECK(stats.valid);

  Document chamfered = plate();
  const auto chamfer = chamfered.add("sheetBreakCorner", {{"edges", Json::array({plateCorner(chamfered, 0.0, 0.0), plateCorner(chamfered, 100.0, 0.0)})},
                                                          {"method", "chamfer"},
                                                          {"distance", 5.0}});
  REQUIRE(errorOf(chamfered, chamfer).empty());
  stats = bodyOf(chamfered, "2").stats();
  CHECK_THAT(stats.volume, WithinRel(plateArea - 2.0 * 12.5, 1e-6));
  CHECK(stats.faces == 8);
  CHECK(stats.edges == 18);
  CHECK(stats.valid);
  checkSound(chamfered);

  const Json along = edgeWhere(document, [](const std::array<double, 3>& p) { return near(p[1], 50.0) && near(p[2], 1.0); });
  CHECK(contains(refusal([&] { document.add("sheetBreakCorner", {{"edges", Json::array({along})}, {"radius", 2.0}}); }), "across the thickness"));
  CHECK(contains(refusal([&] { document.add("sheetBreakCorner", {{"edges", Json::array()}, {"radius", 2.0}}); }), "select the corners"));
}

TEST_CASE("a corner broken on a flange stays in the flat solid, and the bend unfolds as before") {
  Document document = plate();
  document.add("sheetFlange", {{"edge", farTopEdge(document)}, {"length", 20.0}, {"lengthReference", "web"}, {"inset", "bendOutside"}});
  const Json corner = edgeWhere(document, [](const std::array<double, 3>& p) { return near(p[0], 0.0) && near(p[2], 22.0); });
  const auto broken = document.add("sheetBreakCorner", {{"edges", Json::array({corner})}, {"radius", 3.0}});
  REQUIRE(errorOf(document, broken).empty());
  CHECK(bodyOf(document, "2").stats().valid);
  const auto flat = document.add("sheetFlatSolid", Json::object());
  REQUIRE(errorOf(document, flat).empty());
  const auto stats = bodyOf(document, std::to_string(flat)).stats();
  CHECK_THAT(stats.volume, WithinRel(100.0 * (50.0 + allowance(1.0, 1.0, 0.33, 90.0) + 20.0) - (9.0 - pi * 9.0 / 4.0), 1e-6));
  CHECK(stats.faces == 7);
  CHECK(stats.edges == 15);
  CHECK(stats.valid);
  checkSound(document);
}
