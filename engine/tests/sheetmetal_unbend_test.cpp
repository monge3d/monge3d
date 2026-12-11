// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "modeling_support.hpp"

using namespace support;

namespace {

// The flat length of a quarter bend of inside radius 1 in a sheet 1 thick, at the default neutral factor.
const double strip = 1.33 * pi / 2.0;
// A quarter bend of inside radius 1, 1 thick, 100 wide.
const double quarterBend = pi / 4.0 * (4.0 - 1.0) * 100.0;
// The plate 100 x 50 with a flange of 20 bent outside its far top edge, formed and laid flat.
const double formed = 5000.0 + quarterBend + 2000.0;
const double laid = 100.0 * (70.0 + strip);
// A round cutout of radius 0.75 through the sheet.
const double disc = pi * 0.75 * 0.75;

Json level(double z) { return {{"type", "frame"}, {"frame", {{"origin", {0.0, 0.0, z}}, {"x", {1.0, 0.0, 0.0}}, {"y", {0.0, 1.0, 0.0}}, {"normal", {0.0, 0.0, 1.0}}}}}; }

// Sketch 1, the base tab 2 (the plate "2", 100 x 50, z from 0 to 1), and flange 3 on the edge along y = 50 on top: its
// bend from y = 50 about the axis at y = 50, z = 2, its web 20 long standing up to z = 22.
Document flanged() {
  Document document;
  document.add("sketch", rectangle(datum("XY"), 0.0, 0.0, 100.0, 50.0));
  document.add("sheetTab", {{"sketch", 1}, {"thickness", 1.0}});
  const Json edge = {{"type", "edge"}, {"name", edgeBetween(document, "tab:2:side:13", "tab:2:end")}};
  document.add("sheetFlange", {{"edge", edge}, {"length", 20.0}, {"lengthReference", "web"}, {"inset", "bendOutside"}});
  return document;
}

// A cylindrical face of the plate of the radius given.
Json cylinderOf(const Document& document, double radius) {
  const kernel::Solid& solid = bodyOf(document, "2");
  const auto names = solid.faceNames();
  for (std::uint32_t id = 1; id <= names.size(); ++id) {
    const kernel::FaceGeometry face = solid.faceGeometry(id, false);
    if (face.kind == kernel::FaceGeometry::Kind::Cylinder && std::abs(face.radius - radius) < 1e-6) {
      return faceRef(names[id - 1]);
    }
  }
  FAIL("no such cylinder");
  return {};
}

}  // namespace

TEST_CASE("an unbend lays a flange flat in the history, and a flat solid made then does not unfold it twice") {
  Document document = flanged();
  const auto unbend = document.add("sheetUnbend", {{"bends", Json::array({cylinderOf(document, 2.0)})}});
  REQUIRE(errorOf(document, unbend).empty());
  const auto stats = bodyOf(document, "2").stats();
  CHECK_THAT(stats.volume, WithinRel(laid, 1e-6));
  CHECK(stats.faces == 6);
  CHECK(stats.edges == 12);
  CHECK(stats.valid);
  const auto box = bodyOf(document, "2").box();
  CHECK_THAT(box[0][1], WithinAbs(0.0, 1e-6));
  CHECK_THAT(box[1][1], WithinAbs(70.0 + strip, 1e-6));
  CHECK_THAT(box[0][2], WithinAbs(0.0, 1e-6));
  CHECK_THAT(box[1][2], WithinAbs(1.0, 1e-6));
  const Json made = infoOf(document, unbend)["sheetMetal"];
  CHECK(made["type"] == "unbend");
  CHECK(made["unbent"] == Json::array({3}));
  CHECK(made["live"]["bends"][0]["unbent"] == unbend);

  const auto flat = document.add("sheetFlatSolid", Json::object());
  REQUIRE(errorOf(document, flat).empty());
  CHECK_THAT(volume(document, std::to_string(flat)), WithinRel(laid, 1e-6));
  CHECK_THAT(bodyOf(document, std::to_string(flat)).box()[1][1], WithinAbs(70.0 + strip, 1e-6));
  // The bend still has its lines in the flat pattern.
  const auto pattern = document.add("sheetFlatPattern", Json::object());
  REQUIRE(errorOf(document, pattern).empty());
  CHECK(infoOf(document, pattern)["flatPattern"]["interiorCutouts"] == 0);
  checkSound(document);
}

TEST_CASE("a cutout made across a flat bend comes back bent by its rebend, and its flat solid gives the cutout back") {
  Document document = flanged();
  const auto unbend = document.add("sheetUnbend", {{"bends", Json::array({cylinderOf(document, 1.0)})}});
  REQUIRE(errorOf(document, unbend).empty());
  // A disc of radius 0.75 in the middle of the strip, which runs from y = 50 to 50 + L.
  document.add("sketch", circle(level(1.0), 50.0, 50.0 + strip / 2.0, 0.75));
  const auto cut = document.add("extrude", {{"sketch", 5}, {"end", -3.0}, {"boolean", "subtract"}});
  REQUIRE(errorOf(document, cut).empty());
  const auto holed = bodyOf(document, "2").stats();
  CHECK_THAT(holed.volume, WithinRel(laid - disc, 1e-6));
  CHECK(holed.faces == 7);
  CHECK(holed.edges == 15);

  const auto rebend = document.add("sheetRebend", Json::object());
  REQUIRE(errorOf(document, rebend).empty());
  // The disc wrapped round the bend by arc length at the neutral radius 1.33: its angle is its width over 1.33, and
  // the cutout runs between the radii 1 and 2, so it takes disc / 1.33 x (2^2 - 1^2) / 2 out of the bend. Its side is
  // one spline face closed on itself, which the integration with fixed points measured 11 % light on the cut.
  const auto stats = bodyOf(document, "2").stats();
  CHECK_THAT(formed - stats.volume, WithinRel(disc / 1.33 * 1.5, 1e-6));
  CHECK(stats.faces == 11);
  CHECK(stats.edges == 27);
  CHECK_THAT(formed - bodyOf(document, "2").massProperties().volume, WithinRel(disc / 1.33 * 1.5, 1e-6));
  CHECK(stats.valid);
  const auto box = bodyOf(document, "2").box();
  CHECK_THAT(box[1][1], WithinAbs(52.0, 1e-6));
  CHECK_THAT(box[1][2], WithinAbs(22.0, 1e-6));
  const Json made = infoOf(document, rebend)["sheetMetal"];
  CHECK(made["unbend"] == unbend);
  CHECK(made["rebent"] == Json::array({3}));
  CHECK_FALSE(made["live"]["bends"][0].contains("unbent"));
  CHECK(made["live"]["bends"][0]["cuts"].is_string());

  const auto flat = document.add("sheetFlatSolid", Json::object());
  REQUIRE(errorOf(document, flat).empty());
  const auto laidOut = bodyOf(document, std::to_string(flat)).stats();
  CHECK_THAT(laidOut.volume, WithinRel(laid - disc, 1e-6));
  CHECK(laidOut.faces == 7);
  CHECK(laidOut.valid);
  const auto pattern = document.add("sheetFlatPattern", Json::object());
  REQUIRE(errorOf(document, pattern).empty());
  CHECK(infoOf(document, pattern)["flatPattern"]["interiorCutouts"] == 1);
  checkSound(document);
}

TEST_CASE("unbend and rebend refuse what is not a bend of the body, and a rebend with nothing unbent") {
  Document document = flanged();
  // A round hole in the plate, curved but no bend.
  document.add("sketch", circle(level(1.0), 20.0, 20.0, 3.0));
  document.add("extrude", {{"sketch", 4}, {"end", -3.0}, {"boolean", "subtract"}});
  CHECK(contains(refusal([&] { document.add("sheetRebend", Json::object()); }), "no bend is unbent"));
  CHECK(contains(refusal([&] { document.add("sheetUnbend", Json::object()); }), "select the bends to unbend"));
  CHECK(contains(refusal([&] { document.add("sheetUnbend", {{"bends", Json::array({faceRef("tab:2:end")})}}); }), "curved"));
  CHECK(contains(refusal([&] { document.add("sheetUnbend", {{"bends", Json::array({cylinderOf(document, 3.0)})}}); }), "not a face of a bend"));
  CHECK(contains(refusal([&] { document.add("sheetRebend", {{"unbend", 3}}); }), "is an Unbend"));
}

namespace {

// Sketch 1, the base tab 2, flange 3 on the edge along y = 50 and flange 4 on the edge along y = 0, both bent outside
// the edge.
Document twoFlanged() {
  Document document = flanged();
  const Json edge = {{"type", "edge"}, {"name", edgeBetween(document, "tab:2:side:11", "tab:2:end")}};
  document.add("sheetFlange", {{"edge", edge}, {"length", 20.0}, {"lengthReference", "web"}, {"inset", "bendOutside"}});
  return document;
}

// The top face of the plate, z = 1.
Json topFace(const Document& document) {
  const kernel::Solid& solid = bodyOf(document, "2");
  const auto names = solid.faceNames();
  for (std::uint32_t id = 1; id <= names.size(); ++id) {
    const kernel::FaceGeometry face = solid.faceGeometry(id, false);
    if (face.kind == kernel::FaceGeometry::Kind::Plane && face.direction[2] > 1.0 - 1e-9 && std::abs(face.point[2] - 1.0) < 1e-6) {
      return faceRef(names[id - 1]);
    }
  }
  FAIL("no top face");
  return {};
}

}  // namespace

TEST_CASE("an unbend refuses a bend that a cut crosses while it is formed, since the strip it puts back is whole") {
  Document document = flanged();
  // A round hole of radius 0.3 at y = 51.2 from z = 1.9 down: through the bend between its radii 1 and 2 about the
  // axis at y = 50, z = 2, clear of the plate (y up to 50) and of the web (from z = 2).
  document.add("sketch", circle(level(1.9), 50.0, 51.2, 0.3));
  const auto cut = document.add("extrude", {{"sketch", 4}, {"end", -4.0}, {"boolean", "subtract"}});
  REQUIRE(errorOf(document, cut).empty());
  REQUIRE(volume(document, "2") < formed - 0.1);
  CHECK(contains(refusal([&] { document.add("sheetUnbend", {{"bends", Json::array({cylinderOf(document, 2.0)})}}); }), "make it after Unbend"));
}

TEST_CASE("a slot from the web across a flat bend line comes back bent, its edge on the bend line clear of the seam") {
  Document document = flanged();
  document.add("sheetUnbend", {{"bends", Json::array({cylinderOf(document, 1.0)})}});
  // A slot 10 wide from y = 45 on the plate to the middle of the strip.
  document.add("sketch", rectangle(level(1.0), 45.0, 45.0, 55.0, 50.0 + strip / 2.0));
  const auto cut = document.add("extrude", {{"sketch", 5}, {"end", -3.0}, {"boolean", "subtract"}});
  REQUIRE(errorOf(document, cut).empty());
  const double slot = 10.0 * (5.0 + strip / 2.0);
  CHECK_THAT(volume(document, "2"), WithinRel(laid - slot, 1e-6));

  const auto rebend = document.add("sheetRebend", Json::object());
  REQUIRE(errorOf(document, rebend).empty());
  // The plate keeps its notch 10 x 5 x 1; the part over the strip, 10 x 1.33 pi / 4, spans 10 x pi / 4 over the
  // neutral radius 1.33 and takes that times (2^2 - 1^2) / 2 = 1.5 out of the bend, 15 pi / 4.
  const auto stats = bodyOf(document, "2").stats();
  CHECK_THAT(stats.volume, WithinRel(formed - 50.0 - 15.0 * pi / 4.0, 1e-6));
  CHECK(stats.valid);
  const auto flat = document.add("sheetFlatSolid", Json::object());
  REQUIRE(errorOf(document, flat).empty());
  CHECK_THAT(volume(document, std::to_string(flat)), WithinRel(laid - slot, 1e-6));
  checkSound(document);
}

TEST_CASE("a ring cut across a flat bend comes back bent with its hole") {
  Document document = flanged();
  document.add("sheetUnbend", {{"bends", Json::array({cylinderOf(document, 1.0)})}});
  // Circles of radii 0.9 and 0.5 about the middle of the strip: the ring between them goes through, its island stays.
  Json ring = circle(level(1.0), 50.0, 50.0 + strip / 2.0, 0.9);
  ring["entities"].push_back({{"id", 11}, {"type", "circle"}, {"center", 1}, {"radius", 0.5}});
  document.add("sketch", ring);
  const auto cut = document.add("extrude", {{"sketch", 5}, {"end", -3.0}, {"boolean", "subtract"}});
  REQUIRE(errorOf(document, cut).empty());
  const double area = pi * (0.9 * 0.9 - 0.5 * 0.5);
  CHECK_THAT(volume(document, "2"), WithinRel(laid - area, 1e-6));

  const auto rebend = document.add("sheetRebend", Json::object());
  REQUIRE(errorOf(document, rebend).empty());
  const auto stats = bodyOf(document, "2").stats();
  CHECK_THAT(formed - stats.volume, WithinRel(area / 1.33 * 1.5, 1e-6));
  // The disc cut's faces, and the island's on the two radii with its side.
  CHECK(stats.faces == 14);
  CHECK(stats.edges == 30);
  CHECK(stats.valid);
}

TEST_CASE("a rectangular cutout inside a flat bend comes back bent, and its flat solid gives it back") {
  Document document = flanged();
  document.add("sheetUnbend", {{"bends", Json::array({cylinderOf(document, 1.0)})}});
  // 2 along the bend and 1.2 across it, from y = 50.4 to 51.6 inside the strip, which runs to 50 + 1.33 pi / 2.
  document.add("sketch", rectangle(level(1.0), 49.0, 50.4, 51.0, 51.6));
  const auto cut = document.add("extrude", {{"sketch", 5}, {"end", -3.0}, {"boolean", "subtract"}});
  REQUIRE(errorOf(document, cut).empty());
  const double area = 2.0 * 1.2;
  const auto holed = bodyOf(document, "2").stats();
  CHECK_THAT(holed.volume, WithinRel(laid - area, 1e-6));
  CHECK(holed.faces == 10);
  CHECK(holed.edges == 24);

  const auto rebend = document.add("sheetRebend", Json::object());
  REQUIRE(errorOf(document, rebend).empty());
  const auto stats = bodyOf(document, "2").stats();
  CHECK_THAT(formed - stats.volume, WithinRel(area / 1.33 * 1.5, 1e-6));
  CHECK(stats.faces == 14);
  CHECK(stats.edges == 36);
  CHECK(stats.valid);
  const auto box = bodyOf(document, "2").box();
  CHECK_THAT(box[1][1], WithinAbs(52.0, 1e-6));
  CHECK_THAT(box[1][2], WithinAbs(22.0, 1e-6));

  const auto flat = document.add("sheetFlatSolid", Json::object());
  REQUIRE(errorOf(document, flat).empty());
  const auto laidOut = bodyOf(document, std::to_string(flat)).stats();
  CHECK_THAT(laidOut.volume, WithinRel(laid - area, 1e-6));
  CHECK(laidOut.faces == 10);
  CHECK(laidOut.edges == 24);
  CHECK(laidOut.valid);
  const auto pattern = document.add("sheetFlatPattern", Json::object());
  REQUIRE(errorOf(document, pattern).empty());
  CHECK(infoOf(document, pattern)["flatPattern"]["interiorCutouts"] == 1);
  checkSound(document);
}

TEST_CASE("a cutout bounded by one closed spline across a flat bend comes back bent, and its flat solid gives it back") {
  Document document = flanged();
  document.add("sheetUnbend", {{"bends", Json::array({cylinderOf(document, 1.0)})}});
  const double c = 50.0 + strip / 2.0;
  document.add("sketch", {{"plane", level(1.0)},
                          {"entities",
                           {point(1, 50.6, c), point(2, 50.0, c + 0.4), point(3, 49.5, c), point(4, 50.0, c - 0.3),
                            {{"id", 10}, {"type", "spline"}, {"points", {1, 2, 3, 4}}, {"closed", true}}}},
                          {"constraints", Json::array()}});
  const auto cut = document.add("extrude", {{"sketch", 5}, {"end", -3.0}, {"boolean", "subtract"}});
  REQUIRE(errorOf(document, cut).empty());
  const auto holed = bodyOf(document, "2").stats();
  const double area = laid - holed.volume;
  CHECK_THAT(area, WithinRel(0.589941, 1e-5));
  CHECK(holed.faces == 7);
  CHECK(holed.edges == 15);

  const auto rebend = document.add("sheetRebend", Json::object());
  REQUIRE(errorOf(document, rebend).empty());
  const auto stats = bodyOf(document, "2").stats();
  CHECK_THAT(formed - stats.volume, WithinRel(area / 1.33 * 1.5, 1e-5));
  CHECK(stats.faces == 11);
  CHECK(stats.edges == 27);
  CHECK(stats.valid);

  const auto flat = document.add("sheetFlatSolid", Json::object());
  REQUIRE(errorOf(document, flat).empty());
  const auto laidOut = bodyOf(document, std::to_string(flat)).stats();
  CHECK_THAT(laidOut.volume, WithinRel(laid - area, 1e-6));
  CHECK(laidOut.faces == 7);
  CHECK(laidOut.valid);
  checkSound(document);
}

TEST_CASE("a rebend refuses a strip that a bend made since the unbend has carried away") {
  Document document = flanged();
  const auto unbend = document.add("sheetUnbend", {{"bends", Json::array({cylinderOf(document, 1.0)})}});
  // A line across the plate at y = 45: the side beyond it, the strip with it, holds less material and moves.
  Json across = emptySketch(level(1.0));
  across["entities"].push_back(point(1, 0.0, 45.0));
  across["entities"].push_back(point(2, 100.0, 45.0));
  across["entities"].push_back(line(11, 1, 2));
  document.add("sketch", across);
  const auto bend = document.add("sheetBend", {{"sketch", 5}, {"inset", "bendCenterLine"}});
  REQUIRE(errorOf(document, bend).empty());
  const std::string refused = refusal([&] { document.add("sheetRebend", {{"unbend", unbend}}); });
  CHECK(contains(refused, "has moved it"));
  CHECK(contains(refused, "feature " + std::to_string(bend)));
}

TEST_CASE("nested unbends with a stationary face are bent again from the last one still open") {
  Document document = twoFlanged();
  const double both = 5000.0 + 2.0 * (quarterBend + 2000.0);
  REQUIRE_THAT(volume(document, "2"), WithinRel(both, 1e-6));
  const auto first = document.add("sheetUnbend", {{"bends", Json::array({cylinderOf(document, 2.0)})}, {"face", topFace(document)}});
  REQUIRE(errorOf(document, first).empty());
  const auto second = document.add("sheetUnbend", {{"bends", Json::array({cylinderOf(document, 2.0)})}});
  REQUIRE(errorOf(document, second).empty());
  // Both flanges flat: the plate 50 long, each flange its strip and its web 20 long.
  CHECK_THAT(volume(document, "2"), WithinRel(100.0 * (50.0 + 2.0 * (20.0 + strip)), 1e-6));
  const std::string refused = refusal([&] { document.add("sheetRebend", {{"unbend", first}}); });
  CHECK(contains(refused, "Unbend " + std::to_string(second)));
  CHECK(contains(refused, "rebend it first"));

  const auto last = document.add("sheetRebend", Json::object());
  REQUIRE(errorOf(document, last).empty());
  CHECK(infoOf(document, last)["sheetMetal"]["unbend"] == second);
  const auto then = document.add("sheetRebend", Json::object());
  REQUIRE(errorOf(document, then).empty());
  CHECK(infoOf(document, then)["sheetMetal"]["unbend"] == first);
  CHECK_THAT(volume(document, "2"), WithinRel(both, 1e-6));
  checkSound(document);
}
