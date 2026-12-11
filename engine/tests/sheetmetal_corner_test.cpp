// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <cmath>
#include <functional>

#include "modeling_support.hpp"

using namespace support;

namespace {

constexpr double ring = (2.0 * 2.0 - 1.0) / 2.0;  // ((R + T)^2 - R^2) / 2 at R = T = 1
constexpr double neutralRadius = 1.0 + 0.33;
// The flat length of a quarter bend at R = T = 1 and the default neutral factor 0.33.
const double strip = neutralRadius * pi / 2.0;

double quarterBend(double along) { return pi / 2.0 * ring * along; }

// The area of the disc of radius `r` about the corner with p >= 0 and 0 <= q <= b.
double sliver(double r, double b) { return (b * std::sqrt(r * r - b * b) + r * r * std::asin(b / r)) / 2.0; }

bool near(double a, double b) { return std::abs(a - b) < 1e-6; }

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

// The inner face of the bend whose axis runs along `along`.
Json bendFace(const Document& document, const std::array<double, 3>& along) {
  const kernel::Solid& solid = bodyOf(document, "2");
  const auto names = solid.faceNames();
  for (std::uint32_t id = 1; id <= names.size(); ++id) {
    const kernel::FaceGeometry face = solid.faceGeometry(id, false);
    if (face.kind == kernel::FaceGeometry::Kind::Cylinder && near(std::abs(face.direction[0] * along[0] + face.direction[1] * along[1] + face.direction[2] * along[2]), 1.0) && near(face.radius, 1.0)) {
      return {{"type", "face"}, {"name", names[id - 1]}};
    }
  }
  FAIL("no such bend");
  return {};
}

// A plate 100 x 50 x 1 from the origin with a flange 10 long past its bend, bent up outside each edge at the origin:
// A along X on y = 0, B along Y on x = 0, so that their bends end where the edges meet.
Document twoFlanges(double angle = 90.0, const std::string& inset = "bendOutside") {
  Document document;
  document.add("sketch", rectangle(datum("XY"), 0.0, 0.0, 100.0, 50.0));
  document.add("sheetTab", {{"sketch", 1}, {"thickness", 1.0}});
  const Json flange = {{"length", 10.0}, {"lengthReference", "web"}, {"inset", inset}, {"angle", angle}};
  Json a = flange;
  a["edge"] = edgeWhere(document, [](const auto& p) { return near(p[1], 0.0) && near(p[2], 1.0); });
  document.add("sheetFlange", a);
  Json b = flange;
  b["edge"] = edgeWhere(document, [](const auto& p) { return near(p[0], 0.0) && near(p[2], 1.0); });
  document.add("sheetFlange", b);
  return document;
}

Json bothBends(const Document& document) { return Json::array({bendFace(document, {1.0, 0.0, 0.0}), bendFace(document, {0.0, 1.0, 0.0})}); }

// What a disc of radius r about the corner takes: a quarter of the plate, and from each bend the quarter beyond the
// other's line plus the sliver its strip reaches past that line, each flat area wrapped at ring / neutral radius.
double discFormed(double r, double b) { return pi * r * r / 4.0 + 2.0 * (pi * r * r / 4.0 + sliver(r, b)) * ring / neutralRadius; }
double discFlat(double r, double b) { return 3.0 * pi * r * r / 4.0 + 2.0 * sliver(r, b); }

}  // namespace

TEST_CASE("a closed corner butts both webs a gap apart, extends both bends to meet, and cuts a circular relief that the flat solid keeps") {
  Document document = twoFlanges();
  const auto corner = document.add("sheetClosedCorner", {{"bends", bothBends(document)}, {"treatment", "circular"}, {"diameter", 4.0}, {"gap", 0.1}});
  REQUIRE(errorOf(document, corner).empty());
  const double b = 0.9;
  const auto stats = bodyOf(document, "2").stats();
  CHECK_THAT(stats.volume, WithinRel(5000.0 + quarterBend(150.0 + 2.0 * b) + 10.0 * (150.0 + 2.0 * b) - discFormed(2.0, b), 1e-6));
  CHECK(stats.faces == 20);
  CHECK(stats.edges == 50);
  CHECK(stats.valid);
  // Each web stops the gap short of the inner face of the other: the outer corner, T x T, stays open.
  const kernel::Solid& formed = bodyOf(document, "2");
  CHECK(formed.encloses({-0.85, -1.5, 6.0}));
  CHECK(formed.encloses({-1.5, -0.85, 6.0}));
  CHECK(!formed.encloses({-0.95, -1.5, 6.0}));
  CHECK(!formed.encloses({-1.5, -1.5, 6.0}));

  const auto flat = document.add("sheetFlatSolid", Json::object());
  REQUIRE(errorOf(document, flat).empty());
  const kernel::Solid& laid = bodyOf(document, std::to_string(flat));
  const auto flatStats = laid.stats();
  CHECK_THAT(flatStats.volume, WithinRel(5000.0 + (strip + 10.0) * (150.0 + 2.0 * b) - discFlat(2.0, b), 1e-6));
  CHECK(flatStats.faces == 10);
  CHECK(flatStats.edges == 24);
  CHECK(flatStats.valid);
  const auto box = laid.box();
  CHECK_THAT(box[0][0], WithinAbs(-(strip + 10.0), 1e-6));
  CHECK_THAT(box[0][1], WithinAbs(-(strip + 10.0), 1e-6));
  CHECK_THAT(box[1][0], WithinAbs(100.0, 1e-6));
  CHECK_THAT(box[1][2], WithinAbs(1.0, 1e-6));
  // The relief is a hole of the flat body at the corner, its strips stopping b past the other's line.
  CHECK(!laid.encloses({-0.5, -0.5, 0.5}));
  CHECK(laid.encloses({-0.5, -(strip + 5.0), 0.5}));
  CHECK(!laid.encloses({-1.0, -(strip + 5.0), 0.5}));
  checkSound(document);
}

TEST_CASE("a closed corner trims back the bend and web that ran past the corner, with the material inside the edges") {
  // Material Inside trims the plate by R + T under each flange: the first runs 2 past the corner, the second stops there.
  Document document = twoFlanges(90.0, "materialInside");
  const auto corner = document.add("sheetClosedCorner", {{"bends", bothBends(document)}, {"diameter", 4.0}, {"gap", 0.1}});
  REQUIRE(errorOf(document, corner).empty());
  const double along = 98.9 + 48.9;
  const auto stats = bodyOf(document, "2").stats();
  CHECK_THAT(stats.volume, WithinRel(5000.0 - 200.0 - 96.0 + quarterBend(along) + 10.0 * along - discFormed(2.0, 0.9), 1e-6));
  CHECK(stats.valid);
  const auto flat = document.add("sheetFlatSolid", Json::object());
  REQUIRE(errorOf(document, flat).empty());
  CHECK_THAT(volume(document, std::to_string(flat)), WithinRel(5000.0 - 200.0 - 96.0 + (strip + 10.0) * along - discFlat(2.0, 0.9), 1e-6));
  CHECK(bodyOf(document, std::to_string(flat)).stats().valid);
}

TEST_CASE("a closed corner with Side 1 overlapping runs the first web over the end of the second") {
  Document document = twoFlanges();
  const auto corner = document.add("sheetClosedCorner", {{"bends", bothBends(document)}, {"overlap", "side1"}, {"overlapRatio", 1.0}, {"diameter", 4.0}, {"gap", 0.1}});
  REQUIRE(errorOf(document, corner).empty());
  const double b = 0.9;
  const auto stats = bodyOf(document, "2").stats();
  CHECK_THAT(stats.volume, WithinRel(5000.0 + quarterBend(150.0 + 2.0 * b) + 10.0 * (150.0 + 2.0 + b) - discFormed(2.0, b), 1e-6));
  CHECK(stats.valid);
  const kernel::Solid& formed = bodyOf(document, "2");
  CHECK(formed.encloses({-1.5, -1.5, 6.0}));
  CHECK(formed.box()[0][0] < -1.999);
  const auto flat = document.add("sheetFlatSolid", Json::object());
  REQUIRE(errorOf(document, flat).empty());
  CHECK_THAT(volume(document, std::to_string(flat)), WithinRel(5000.0 + (strip + 10.0) * (150.0 + 2.0 * b) + 10.0 * (2.0 - b) - discFlat(2.0, b), 1e-6));
  CHECK(bodyOf(document, std::to_string(flat)).stats().valid);
}

TEST_CASE("a corner relief alone cuts its disc at the corner of adjacent bends and leaves them as they are") {
  Document document = twoFlanges();
  const double before = volume(document, "2");
  const auto relief = document.add("sheetClosedCorner", {{"bends", bothBends(document)}, {"type", "relief"}, {"treatment", "circular"}, {"diameter", 3.0}});
  REQUIRE(errorOf(document, relief).empty());
  const auto stats = bodyOf(document, "2").stats();
  CHECK_THAT(stats.volume, WithinRel(before - discFormed(1.5, 0.0), 1e-6));
  CHECK(stats.faces == 19);
  CHECK(stats.edges == 47);
  CHECK(stats.valid);
  const auto flat = document.add("sheetFlatSolid", Json::object());
  REQUIRE(errorOf(document, flat).empty());
  CHECK_THAT(volume(document, std::to_string(flat)), WithinRel(5000.0 + (strip + 10.0) * 150.0 - discFlat(1.5, 0.0), 1e-6));
  checkSound(document);
}

TEST_CASE("a closed corner takes a U or a V relief, the part past the strips cut from the webs") {
  for (const Json& shape : {Json{{"treatment", "u"}, {"diameter", 2.0}, {"length", 2.0}}, Json{{"treatment", "v"}, {"length", 2.0}, {"angle1", 45.0}, {"angle2", 45.0}}}) {
    INFO(shape.dump());
    Document document = twoFlanges();
    Json params = shape;
    params["bends"] = bothBends(document);
    const auto corner = document.add("sheetClosedCorner", params);
    REQUIRE(errorOf(document, corner).empty());
    const auto stats = bodyOf(document, "2").stats();
    CHECK(stats.valid);
    CHECK(stats.volume < 5000.0 + quarterBend(151.8) + 10.0 * 151.8);
    const auto flat = document.add("sheetFlatSolid", Json::object());
    REQUIRE(errorOf(document, flat).empty());
    const kernel::Solid& laid = bodyOf(document, std::to_string(flat));
    CHECK(laid.stats().valid);
    CHECK(!laid.encloses({-0.5, -0.5, 0.5}));
    CHECK(laid.box()[0][0] < -(strip + 9.999));
  }
}

TEST_CASE("a closed corner is refused on bends that are not square, alone or too tight for their relief") {
  Document document = twoFlanges();
  const Json bends = bothBends(document);
  CHECK(contains(refusal([&] { document.add("sheetClosedCorner", {{"bends", bends}, {"diameter", 1.0}}); }), "does not clear the bends"));
  CHECK(contains(refusal([&] { document.add("sheetClosedCorner", {{"bends", bends}, {"diameter", 4.0}, {"gap", 0.0}}); }), "gap of a closed corner"));
  CHECK(contains(refusal([&] { document.add("sheetClosedCorner", {{"bends", Json::array({bends[0], bends[0]})}, {"diameter", 4.0}}); }), "one bend"));
  CHECK(contains(refusal([&] { document.add("sheetClosedCorner", {{"bends", bends}, {"type", "relief"}, {"treatment", "open"}}); }), "circular, u or v"));
  Document sloped = twoFlanges(60.0);
  CHECK(contains(refusal([&] { sloped.add("sheetClosedCorner", {{"bends", bothBends(sloped)}, {"diameter", 4.0}}); }), "90 degrees"));
}
