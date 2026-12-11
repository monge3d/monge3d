// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "modeling_support.hpp"

using namespace support;

namespace {

// A bend of a quarter turn, inside radius r, thickness t, along a width.
double quarterBend(double r, double t, double along) { return pi / 4.0 * ((r + t) * (r + t) - r * r) * along; }

// The flat length of a quarter bend of inside radius r in a sheet 1 thick, at the default neutral factor.
double quarterFlat(double r) { return (r + 0.33) * pi / 2.0; }

// An open chain of lines on a plane through the points given, points 1 to n and lines 11 on.
Json polyline(Json plane, const std::vector<std::array<double, 2>>& places) {
  Json sketch = emptySketch(std::move(plane));
  for (std::size_t k = 0; k < places.size(); ++k) {
    sketch["entities"].push_back(point(static_cast<std::uint32_t>(k + 1), places[k][0], places[k][1]));
  }
  for (std::uint32_t k = 1; k < places.size(); ++k) {
    sketch["entities"].push_back(line(10 + k, k, k + 1));
  }
  return sketch;
}

// A channel 40 wide and 30 high drawn by its outer faces on XY, from (0, 30) down, across and up.
Document channel(const Json& params) {
  Document document;
  document.add("sketch", polyline(datum("XY"), {{0.0, 30.0}, {0.0, 0.0}, {40.0, 0.0}, {40.0, 30.0}}));
  Json given = params;
  given["sketch"] = 1;
  document.add("sheetContourFlange", given);
  return document;
}

std::size_t countOf(const Json& curves, const std::string& kind) {
  return static_cast<std::size_t>(std::count_if(curves.begin(), curves.end(), [&](const Json& curve) { return curve["kind"] == kind; }));
}

// Sketch 1 on XY, a rectangle 100 x 50 from the origin, and base tab 2: the plate "2", 1 thick, z from 0 to 1.
Document plate() {
  Document document;
  document.add("sketch", rectangle(datum("XY"), 0.0, 0.0, 100.0, 50.0));
  document.add("sheetTab", {{"sketch", 1}, {"thickness", 1.0}});
  return document;
}

// A sketch square to the edge of the plate along y = 50, z = 1, at x = `at`: its x runs along Y, its y along Z.
Json across(double at) {
  return {{"type", "frame"}, {"frame", {{"origin", {at, 0.0, 0.0}}, {"x", {0.0, 1.0, 0.0}}, {"y", {0.0, 0.0, 1.0}}, {"normal", {1.0, 0.0, 0.0}}}}};
}

}  // namespace

TEST_CASE("a base contour flange sweeps its open profile by its width, a bend in each corner, its material inside") {
  Document document = channel({{"width", 50.0}});
  REQUIRE(errorOf(document, 2).empty());
  // The outer faces drawn: each corner rounded at R + T = 2 outside, the lines 28, 36 and 28 long between.
  const auto stats = bodyOf(document, "2").stats();
  CHECK_THAT(stats.volume, WithinRel((28.0 + 36.0 + 28.0) * 50.0 + 2.0 * quarterBend(1.0, 1.0, 50.0), 1e-6));
  CHECK(stats.faces == 14);
  CHECK(stats.edges == 36);
  CHECK(stats.valid);
  const auto box = bodyOf(document, "2").box();
  CHECK_THAT(box[0][0], WithinAbs(0.0, 1e-6));
  CHECK_THAT(box[1][0], WithinAbs(40.0, 1e-6));
  CHECK_THAT(box[0][1], WithinAbs(0.0, 1e-6));
  CHECK_THAT(box[1][1], WithinAbs(30.0, 1e-6));
  CHECK_THAT(box[1][2], WithinAbs(50.0, 1e-6));
  const Json info = infoOf(document, 2)["sheetMetal"];
  CHECK(info["type"] == "base");
  CHECK(info["webs"].size() == 3);
  REQUIRE(info["bends"].size() == 2);
  for (const Json& bend : info["bends"]) {
    CHECK_THAT(bend["radius"].get<double>(), WithinAbs(1.0, 1e-12));
    CHECK_THAT(bend["angle"].get<double>(), WithinAbs(90.0, 1e-9));
    CHECK_THAT(bend["width"].get<double>(), WithinAbs(50.0, 1e-9));
    CHECK_THAT(bend["flatLength"].get<double>(), WithinRel(quarterFlat(1.0), 1e-12));
  }

  // Reverse Direction puts the material outside: the inner faces drawn, rounded at R.
  document.update(2, {{"sketch", 1}, {"width", 50.0}, {"reverse", true}});
  CHECK_THAT(volume(document, "2"), WithinRel((29.0 + 38.0 + 29.0) * 50.0 + 2.0 * quarterBend(1.0, 1.0, 50.0), 1e-6));
  CHECK_THAT(bodyOf(document, "2").box()[0][0], WithinAbs(-1.0, 1e-6));
  CHECK_THAT(bodyOf(document, "2").box()[0][1], WithinAbs(-1.0, 1e-6));

  // Symmetric about the sketch, and the thickness and bend radius of the preferences until given.
  document.update(2, {{"sketch", 1}, {"width", 50.0}, {"widthOption", "symmetric"}});
  CHECK_THAT(bodyOf(document, "2").box()[0][2], WithinAbs(-25.0, 1e-6));
  CHECK_THAT(bodyOf(document, "2").box()[1][2], WithinAbs(25.0, 1e-6));
  document.setSheetMetal({{"radius", 2.0}});
  CHECK_THAT(volume(document, "2"), WithinRel((27.0 + 34.0 + 27.0) * 50.0 + 2.0 * quarterBend(2.0, 1.0, 50.0), 1e-6));
  document.update(2, {{"sketch", 1}, {"width", 50.0}, {"widthOption", "finite"}, {"reverseWidth", true}, {"thickness", 2.0}, {"radius", 1.0}});
  CHECK_THAT(volume(document, "2"), WithinRel((27.0 + 34.0 + 27.0) * 2.0 * 50.0 + 2.0 * quarterBend(1.0, 2.0, 50.0), 1e-6));
  CHECK_THAT(bodyOf(document, "2").box()[0][2], WithinAbs(-50.0, 1e-6));
  checkSound(document);
}

TEST_CASE("an arc of a contour flange profile is a bend of its own radius") {
  Document document;
  Json sketch = polyline(datum("XY"), {});
  for (const Json& p : {point(1, 0.0, 30.0), point(2, 0.0, 5.0), point(3, 5.0, 0.0), point(4, 40.0, 0.0), point(5, 5.0, 5.0)}) {
    sketch["entities"].push_back(p);
  }
  sketch["entities"].push_back(line(11, 1, 2));
  sketch["entities"].push_back({{"id", 12}, {"type", "arc"}, {"center", 5}, {"p1", 2}, {"p2", 3}});
  sketch["entities"].push_back(line(13, 3, 4));
  document.add("sketch", sketch);
  const auto flange = document.add("sheetContourFlange", {{"sketch", 1}, {"width", 20.0}});
  REQUIRE(errorOf(document, flange).empty());
  // The arc of radius 5 draws the outer face: the bend's inside radius is 4.
  const auto stats = bodyOf(document, "2").stats();
  CHECK_THAT(stats.volume, WithinRel((25.0 + 35.0) * 20.0 + quarterBend(4.0, 1.0, 20.0), 1e-6));
  CHECK(stats.faces == 10);
  CHECK(stats.edges == 24);
  CHECK(stats.valid);
  const Json bend = infoOf(document, flange)["sheetMetal"]["bends"][0];
  CHECK_THAT(bend["radius"].get<double>(), WithinAbs(4.0, 1e-9));
  CHECK_THAT(bend["flatLength"].get<double>(), WithinRel(quarterFlat(4.0), 1e-9));

  const auto flat = document.add("sheetFlatSolid", Json::object());
  REQUIRE(errorOf(document, flat).empty());
  const auto laid = bodyOf(document, std::to_string(flat)).stats();
  CHECK_THAT(laid.volume, WithinRel((25.0 + 35.0 + quarterFlat(4.0)) * 20.0, 1e-6));
  CHECK(laid.faces == 6);
  CHECK(laid.valid);

  // Material outside: the arc draws the inner face and keeps its radius 5.
  document.update(flange, {{"sketch", 1}, {"width", 20.0}, {"reverse", true}});
  CHECK_THAT(volume(document, "2"), WithinRel((25.0 + 35.0) * 20.0 + quarterBend(5.0, 1.0, 20.0), 1e-6));
  CHECK_THAT(infoOf(document, flange)["sheetMetal"]["bends"][0]["radius"].get<double>(), WithinAbs(5.0, 1e-9));
  checkSound(document);
}

TEST_CASE("a base contour flange lies flat, each web and bend unfolded, and its flat pattern has a centre line per bend") {
  Document document = channel({{"width", 50.0}});
  const auto flat = document.add("sheetFlatSolid", Json::object());
  REQUIRE(errorOf(document, flat).empty());
  const double formed = (28.0 + 36.0 + 28.0) * 50.0 + 2.0 * quarterBend(1.0, 1.0, 50.0);
  const kernel::Solid& body = bodyOf(document, std::to_string(flat));
  const auto stats = body.stats();
  const double laidLength = 28.0 + 36.0 + 28.0 + 2.0 * quarterFlat(1.0);
  CHECK_THAT(stats.volume, WithinRel(laidLength * 50.0, 1e-6));
  // The flat body differs from the formed one by the neutral layer's distance from mid thickness, over the bends.
  CHECK_THAT(stats.volume - formed, WithinAbs(50.0 * pi * (0.33 - 0.5), 1e-4));
  CHECK(stats.faces == 6);
  CHECK(stats.edges == 12);
  CHECK(stats.valid);
  // Laid in the plane of the first web, which keeps its place.
  const auto box = body.box();
  CHECK_THAT(box[0][0], WithinAbs(0.0, 1e-6));
  CHECK_THAT(box[1][0], WithinAbs(1.0, 1e-6));
  CHECK_THAT(box[1][1], WithinAbs(30.0, 1e-6));
  CHECK_THAT(box[1][1] - box[0][1], WithinAbs(laidLength, 1e-6));
  CHECK(infoOf(document, flat)["flat"]["bends"].size() == 2);

  // At a neutral factor of one half the bends keep their volume flat.
  document.update(2, {{"sketch", 1}, {"width", 50.0}, {"neutralFactor", 0.5}});
  CHECK_THAT(volume(document, std::to_string(flat)), WithinRel(volume(document, "2"), 1e-6));

  Document patterned = channel({{"width", 50.0}});
  const auto pattern = patterned.add("sheetFlatPattern", Json::object());
  REQUIRE(errorOf(patterned, pattern).empty());
  const Json info = infoOf(patterned, pattern)["flatPattern"];
  const Json& curves = info["curves"];
  CHECK(countOf(curves, "exterior") == 4);
  CHECK(countOf(curves, "bendUpCentre") == 2);
  CHECK(countOf(curves, "bendDownCentre") == 0);
  CHECK(countOf(curves, "bendTangent") == 4);
  CHECK_THAT(info["exteriorCutLength"].get<double>(), WithinRel(2.0 * (50.0 + laidLength), 1e-9));
  CHECK(info["bends"][1]["label"] == "2 UP 90° R1");
  checkSound(document);
}

TEST_CASE("a secondary contour flange starts on an edge of the sheet, runs along it to its end and bends off the web") {
  Document document = plate();
  // Up 20 from the top of the far edge, then out 20: the edge found from where the profile starts.
  document.add("sketch", polyline(datum("YZ"), {{50.0, 1.0}, {50.0, 21.0}, {70.0, 21.0}}));
  const auto flange = document.add("sheetContourFlange", {{"sketch", 3}});
  REQUIRE(errorOf(document, flange).empty());
  const Json info = infoOf(document, flange);
  CHECK(info["sheetMetal"]["type"] == "contourFlange");
  CHECK(contains(info["edge"].get<std::string>(), "tab:2:end"));
  // The web cut back by R for the first bend, the profile drawing the inner face of the first bend, the outer
  // face of the second: lines 17 and 18 long.
  const double formed = 50.0 * 100.0 - 1.0 * 100.0 + 2.0 * quarterBend(1.0, 1.0, 100.0) + (17.0 + 18.0) * 100.0;
  const auto stats = bodyOf(document, "2").stats();
  CHECK_THAT(stats.volume, WithinRel(formed, 1e-6));
  CHECK(stats.faces == 14);
  CHECK(stats.edges == 36);
  CHECK(stats.valid);
  CHECK(document.bodies().size() == 1);
  const auto box = bodyOf(document, "2").box();
  CHECK_THAT(box[1][1], WithinAbs(70.0, 1e-6));
  CHECK_THAT(box[1][2], WithinAbs(21.0, 1e-6));
  REQUIRE(info["sheetMetal"]["bends"].size() == 2);
  CHECK_THAT(info["sheetMetal"]["bends"][0]["axis"]["point"][1].get<double>(), WithinAbs(49.0, 1e-9));
  CHECK_THAT(info["sheetMetal"]["bends"][0]["axis"]["point"][2].get<double>(), WithinAbs(2.0, 1e-9));
  CHECK_THAT(info["sheetMetal"]["trimmed"].get<double>(), WithinAbs(1.0, 1e-9));
  CHECK(info["sheetMetal"]["reliefs"].empty());

  const auto pattern = document.add("sheetFlatPattern", Json::object());
  REQUIRE(errorOf(document, pattern).empty());
  const Json curves = infoOf(document, pattern)["flatPattern"]["curves"];
  CHECK(countOf(curves, "bendUpCentre") == 1);
  CHECK(countOf(curves, "bendDownCentre") == 1);
  const auto flat = document.add("sheetFlatSolid", Json::object());
  REQUIRE(errorOf(document, flat).empty());
  const kernel::Solid& laid = bodyOf(document, std::to_string(flat));
  CHECK_THAT(laid.stats().volume, WithinRel(100.0 * (49.0 + 17.0 + 18.0 + 2.0 * quarterFlat(1.0)), 1e-6));
  CHECK(laid.stats().faces == 6);
  CHECK(laid.stats().valid);
  CHECK_THAT(laid.box()[1][1], WithinAbs(49.0 + 17.0 + 18.0 + 2.0 * quarterFlat(1.0), 1e-6));
  CHECK_THAT(laid.box()[1][2], WithinAbs(1.0, 1e-6));
  checkSound(document);
}

TEST_CASE("a secondary contour flange sketched inside its edge runs to its farther end, with a relief where its bend stops") {
  Document document = plate();
  document.add("sketch", polyline(across(60.0), {{50.0, 1.0}, {50.0, 21.0}}));
  const Json edge = {{"type", "edge"}, {"name", edgeBetween(document, "tab:2:side:13", "tab:2:end")}};
  const auto flange = document.add("sheetContourFlange", {{"sketch", 3}, {"edge", edge}});
  REQUIRE(errorOf(document, flange).empty());
  // From x = 0 to 60, the bend leaving the web 1 inside the edge; a square relief 3 wide reaches 3 past the bend.
  const double formed = 5000.0 - 60.0 + quarterBend(1.0, 1.0, 60.0) + 19.0 * 60.0 - 4.0 * 3.0;
  CHECK_THAT(volume(document, "2"), WithinRel(formed, 1e-6));
  CHECK(bodyOf(document, "2").stats().valid);
  CHECK(infoOf(document, flange)["sheetMetal"]["reliefs"].size() == 1);
  CHECK_THAT(infoOf(document, flange)["sheetMetal"]["bends"][0]["width"].get<double>(), WithinAbs(60.0, 1e-9));
  document.update(flange, {{"sketch", 3}, {"edge", edge}, {"relief", "none"}});
  CHECK_THAT(volume(document, "2"), WithinRel(formed + 12.0, 1e-6));
  checkSound(document);
}

TEST_CASE("a contour flange is refused for a closed or branching profile, off an edge, or too short for its bends") {
  Document closed;
  closed.add("sketch", rectangle(datum("XY"), 0.0, 0.0, 40.0, 30.0));
  CHECK(contains(refusal([&] { closed.add("sheetContourFlange", {{"sketch", 1}, {"width", 10.0}}); }), "one open chain"));

  Document tight;
  tight.add("sketch", polyline(datum("XY"), {{0.0, 30.0}, {0.0, 0.0}, {3.0, 0.0}, {3.0, 30.0}}));
  CHECK(contains(refusal([&] { tight.add("sheetContourFlange", {{"sketch", 1}, {"width", 10.0}}); }), "too short"));

  Document document = plate();
  document.add("sketch", polyline(datum("YZ"), {{25.0, 1.0}, {25.0, 21.0}}));
  CHECK(contains(refusal([&] { document.add("sheetContourFlange", {{"sketch", 3}}); }), "starts on a straight edge"));
  const auto flat = document.add("sketch", polyline(datum("XY"), {{0.0, 0.0}, {10.0, 0.0}}));
  CHECK(contains(refusal([&] { document.add("sheetContourFlange", {{"sketch", flat}, {"type", "base"}, {"width", 10.0}}); }), "already has a sheet metal body"));
}

TEST_CASE("a hat profile bends up and down, four bends, and lies flat as one plate") {
  Document document;
  document.add("sketch", polyline(datum("XY"), {{0.0, 0.0}, {30.0, 0.0}, {30.0, 20.0}, {60.0, 20.0}, {60.0, 0.0}, {90.0, 0.0}}));
  const auto flange = document.add("sheetContourFlange", {{"sketch", 1}, {"width", 10.0}});
  REQUIRE(errorOf(document, flange).empty());
  // Left, right, right, left turns: the outer face is drawn at the left ones (cut 2), the inner at the right ones
  // (cut 1). Lines: 30-2, 20-2-1, 30-1-1, 20-1-2, 30-2.
  const double webs = 28.0 + 17.0 + 28.0 + 17.0 + 28.0;
  const auto stats = bodyOf(document, "2").stats();
  CHECK_THAT(stats.volume, WithinRel(webs * 10.0 + 4.0 * quarterBend(1.0, 1.0, 10.0), 1e-6));
  CHECK(stats.valid);
  CHECK(infoOf(document, flange)["sheetMetal"]["bends"].size() == 4);
  const auto flat = document.add("sheetFlatSolid", Json::object());
  REQUIRE(errorOf(document, flat).empty());
  const kernel::Solid& laid = bodyOf(document, std::to_string(flat));
  const double length = webs + 4.0 * quarterFlat(1.0);
  CHECK_THAT(laid.stats().volume, WithinRel(length * 10.0, 1e-6));
  CHECK(laid.stats().faces == 6);
  CHECK(laid.stats().valid);
  CHECK_THAT(laid.box()[1][0] - laid.box()[0][0], WithinAbs(length, 1e-6));
  checkSound(document);
}

TEST_CASE("a secondary contour flange on the near edge, or from a sketch whose normal runs the other way, mirrors the far one") {
  const double formed = 50.0 * 100.0 - 1.0 * 100.0 + 2.0 * quarterBend(1.0, 1.0, 100.0) + (17.0 + 18.0) * 100.0;
  SECTION("near edge") {
    Document document = plate();
    document.add("sketch", polyline(datum("YZ"), {{0.0, 1.0}, {0.0, 21.0}, {-20.0, 21.0}}));
    const auto flange = document.add("sheetContourFlange", {{"sketch", 3}});
    REQUIRE(errorOf(document, flange).empty());
    const auto stats = bodyOf(document, "2").stats();
    CHECK_THAT(stats.volume, WithinRel(formed, 1e-6));
    CHECK(stats.faces == 14);
    CHECK(stats.edges == 36);
    CHECK(stats.valid);
    CHECK_THAT(bodyOf(document, "2").box()[0][1], WithinAbs(-20.0, 1e-6));
    CHECK_THAT(bodyOf(document, "2").box()[1][2], WithinAbs(21.0, 1e-6));
    checkSound(document);
  }
  SECTION("sketch normal against the edge") {
    Document document = plate();
    const Json frame = {{"type", "frame"},
                        {"frame", {{"origin", {0.0, 0.0, 0.0}}, {"x", {0.0, -1.0, 0.0}}, {"y", {0.0, 0.0, 1.0}}, {"normal", {-1.0, 0.0, 0.0}}}}};
    document.add("sketch", polyline(frame, {{0.0, 1.0}, {0.0, 21.0}, {20.0, 21.0}}));
    const auto flange = document.add("sheetContourFlange", {{"sketch", 3}});
    REQUIRE(errorOf(document, flange).empty());
    CHECK_THAT(volume(document, "2"), WithinRel(formed, 1e-6));
    CHECK(bodyOf(document, "2").stats().valid);
    CHECK_THAT(bodyOf(document, "2").box()[0][1], WithinAbs(-20.0, 1e-6));
    checkSound(document);
  }
}

TEST_CASE("an arc in the profile of a secondary contour flange is a bend of its own radius") {
  Document document = plate();
  Json sketch = polyline(datum("YZ"), {});
  for (const Json& p : {point(1, 50.0, 1.0), point(2, 50.0, 16.0), point(3, 55.0, 21.0), point(4, 70.0, 21.0), point(5, 55.0, 16.0)}) {
    sketch["entities"].push_back(p);
  }
  sketch["entities"].push_back(line(11, 1, 2));
  sketch["entities"].push_back({{"id", 12}, {"type", "arc"}, {"center", 5}, {"p1", 3}, {"p2", 2}});
  sketch["entities"].push_back(line(13, 3, 4));
  document.add("sketch", sketch);
  const auto flange = document.add("sheetContourFlange", {{"sketch", 3}});
  REQUIRE(errorOf(document, flange).empty());
  // The first bend draws its inner face (cut 1); the arc of radius 5 draws the outer face, inside radius 4.
  const double formed = 5000.0 - 100.0 + (quarterBend(1.0, 1.0, 100.0) + quarterBend(4.0, 1.0, 100.0)) + (14.0 + 15.0) * 100.0;
  const auto stats = bodyOf(document, "2").stats();
  CHECK_THAT(stats.volume, WithinRel(formed, 1e-6));
  CHECK(stats.valid);
  const Json bends = infoOf(document, flange)["sheetMetal"]["bends"];
  REQUIRE(bends.size() == 2);
  CHECK_THAT(bends[1]["radius"].get<double>(), WithinAbs(4.0, 1e-9));
  const auto flat = document.add("sheetFlatSolid", Json::object());
  REQUIRE(errorOf(document, flat).empty());
  const auto laid = bodyOf(document, std::to_string(flat)).stats();
  CHECK_THAT(laid.volume, WithinRel(100.0 * (49.0 + 14.0 + 15.0 + quarterFlat(1.0) + quarterFlat(4.0)), 1e-6));
  CHECK(laid.faces == 6);
  checkSound(document);
}

TEST_CASE("the flat solid of a reversed base contour flange lays the inner faces drawn, bends at their inside radius") {
  Document document = channel({{"width", 50.0}, {"reverse", true}});
  const auto flat = document.add("sheetFlatSolid", Json::object());
  REQUIRE(errorOf(document, flat).empty());
  const kernel::Solid& laid = bodyOf(document, std::to_string(flat));
  const double length = 29.0 + 38.0 + 29.0 + 2.0 * quarterFlat(1.0);
  CHECK_THAT(laid.stats().volume, WithinRel(length * 50.0, 1e-6));
  CHECK(laid.stats().faces == 6);
  CHECK(laid.stats().valid);
  CHECK_THAT(laid.box()[1][1] - laid.box()[0][1], WithinAbs(length, 1e-6));
  checkSound(document);
}

TEST_CASE("a line and an arc off tangent by 1e-8 rad are tangent, and lines collinear within 1e-7 are one line") {
  SECTION("line and arc") {
    Document document;
    Json sketch = polyline(datum("XY"), {});
    for (const Json& p : {point(1, 2.5e-7, 30.0), point(2, 0.0, 5.0), point(3, 5.0, 0.0), point(4, 40.0, 0.0), point(5, 5.0, 5.0)}) {
      sketch["entities"].push_back(p);
    }
    sketch["entities"].push_back(line(11, 1, 2));
    sketch["entities"].push_back({{"id", 12}, {"type", "arc"}, {"center", 5}, {"p1", 2}, {"p2", 3}});
    sketch["entities"].push_back(line(13, 3, 4));
    document.add("sketch", sketch);
    const auto flange = document.add("sheetContourFlange", {{"sketch", 1}, {"width", 20.0}});
    REQUIRE(errorOf(document, flange).empty());
    CHECK_THAT(volume(document, "2"), WithinRel((25.0 + 35.0) * 20.0 + quarterBend(4.0, 1.0, 20.0), 1e-6));
    CHECK(bodyOf(document, "2").stats().valid);
  }
  SECTION("collinear lines") {
    Document whole = channel({{"width", 50.0}});
    Document split;
    split.add("sketch", polyline(datum("XY"), {{0.0, 30.0}, {1e-7, 15.0}, {0.0, 0.0}, {40.0, 0.0}, {40.0, 30.0}}));
    const auto flange = split.add("sheetContourFlange", {{"sketch", 1}, {"width", 50.0}});
    REQUIRE(errorOf(split, flange).empty());
    const auto expected = bodyOf(whole, "2").stats();
    const auto stats = bodyOf(split, "2").stats();
    CHECK_THAT(stats.volume, WithinRel(expected.volume, 1e-6));
    CHECK(stats.faces == expected.faces);
    CHECK(stats.edges == expected.edges);
    CHECK(stats.valid);
    CHECK(infoOf(split, flange)["sheetMetal"]["webs"].size() == 3);
  }
}

TEST_CASE("a contour flange refuses a spline in its profile instead of bending the line between its ends") {
  Json sketch = polyline(datum("XY"), {{0.0, 30.0}, {0.0, 0.0}, {40.0, 0.0}});
  sketch["entities"].push_back(point(4, 50.0, 20.0));
  sketch["entities"].push_back(point(5, 40.0, 30.0));
  sketch["entities"].push_back({{"id", 20}, {"type", "spline"}, {"points", {3, 4, 5}}});
  Document document;
  document.add("sketch", sketch);
  std::string refusal;
  try {
    document.add("sheetContourFlange", {{"sketch", 1}, {"width", 20.0}});
  } catch (const std::exception& error) {
    refusal = error.what();
  }
  CHECK(refusal.find("a spline cannot be bent") != std::string::npos);
}
