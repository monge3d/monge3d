// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "modeling_support.hpp"

using namespace support;

namespace {

constexpr double degrees = pi / 180.0;

// A bend of `angle` degrees, inside radius r, thickness t, along a width.
double bendVolume(double angle, double r, double t, double along) { return angle * degrees / 2.0 * ((r + t) * (r + t) - r * r) * along; }

// The flat length of a bend of inside radius 1 in a sheet 1 thick, at the default neutral factor.
double flatOf(double angle) { return 1.33 * angle * degrees; }

const double quarter = flatOf(90.0);

// A plane parallel to XY at height z, its axes those of XY.
Json level(double z) { return {{"type", "frame"}, {"frame", {{"origin", {0.0, 0.0, z}}, {"x", {1.0, 0.0, 0.0}}, {"y", {0.0, 1.0, 0.0}}, {"normal", {0.0, 0.0, 1.0}}}}}; }

// A sketch of one line, points 1 and 2, line 11.
Json lineSketch(Json plane, double x0, double y0, double x1, double y1) {
  Json sketch = emptySketch(std::move(plane));
  sketch["entities"].push_back(point(1, x0, y0));
  sketch["entities"].push_back(point(2, x1, y1));
  sketch["entities"].push_back(line(11, 1, 2));
  return sketch;
}

// Sketch 1 on XY, a rectangle 100 x 50, base tab 2 (the plate "2", z from 0 to 1), and sketch 3: a line across its
// top face at x = 70, from y = 0 to y = 50.
Document plate() {
  Document document;
  document.add("sketch", rectangle(datum("XY"), 0.0, 0.0, 100.0, 50.0));
  document.add("sheetTab", {{"sketch", 1}, {"thickness", 1.0}});
  document.add("sketch", lineSketch(level(1.0), 70.0, 0.0, 70.0, 50.0));
  return document;
}

std::size_t countOf(const Json& curves, const std::string& kind) {
  return static_cast<std::size_t>(std::count_if(curves.begin(), curves.end(), [&](const Json& curve) { return curve["kind"] == kind; }));
}

// The one face of the body that is not flat.
Json curvedFace(const Document& document, const std::string& body) {
  const kernel::Solid& solid = bodyOf(document, body);
  const auto names = solid.faceNames();
  for (std::uint32_t id = 1; id <= names.size(); ++id) {
    if (solid.faceGeometry(id, false).kind != kernel::FaceGeometry::Kind::Plane) {
      return faceRef(names[id - 1]);
    }
  }
  FAIL("no curved face");
  return {};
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

// The straight edge of the body from (x, 0, z) to (x, 50, z).
Json edgeAcross(const Document& document, double x, double z) {
  const kernel::Solid& solid = bodyOf(document, "2");
  const auto names = solid.edgeNames();
  for (std::uint32_t id = 1; id <= names.size(); ++id) {
    const kernel::EdgeGeometry edge = solid.edgeGeometry(id);
    const auto at = [&](const std::array<double, 3>& p) { return std::abs(p[0] - x) < 1e-6 && std::abs(p[2] - z) < 1e-6; };
    if (edge.kind == kernel::EdgeGeometry::Kind::Line && at(edge.start) && at(edge.end) && std::abs(edge.length - 50.0) < 1e-6) {
      return {{"type", "edge"}, {"name", names[id - 1]}};
    }
  }
  FAIL("no such edge");
  return {};
}

}  // namespace

TEST_CASE("a bend turns the smaller side of a face up about its line, and its flat solid is the face as it was") {
  Document document = plate();
  const auto bend = document.add("sheetBend", {{"sketch", 3}, {"inset", "bendCenterLine"}});
  REQUIRE(errorOf(document, bend).empty());
  CHECK(infoOf(document, bend)["face"].is_string());
  // The strip of the flat length taken out, the quarter bend put in.
  const auto stats = bodyOf(document, "2").stats();
  CHECK_THAT(stats.volume, WithinRel((100.0 - quarter) * 50.0 + bendVolume(90.0, 1.0, 1.0, 50.0), 1e-6));
  CHECK(stats.faces == 10);
  CHECK(stats.edges == 24);
  CHECK(stats.valid);
  // The middle of the bend in the flat on the line: it starts at 70 - L/2, its axis 1 above the top face; the web
  // beyond, 30 - L/2 long, stands up from z = 2, its outer face at x = 72 - L/2.
  const auto box = bodyOf(document, "2").box();
  CHECK_THAT(box[0][0], WithinAbs(0.0, 1e-6));
  CHECK_THAT(box[1][0], WithinAbs(72.0 - quarter / 2.0, 1e-6));
  CHECK_THAT(box[0][2], WithinAbs(0.0, 1e-6));
  CHECK_THAT(box[1][2], WithinAbs(32.0 - quarter / 2.0, 1e-6));
  const Json made = infoOf(document, bend)["sheetMetal"];
  CHECK(made["type"] == "bend");
  REQUIRE(made["bends"].size() == 1);
  const Json& record = made["bends"][0];
  CHECK_THAT(record["angle"].get<double>(), WithinAbs(90.0, 1e-12));
  CHECK_THAT(record["width"].get<double>(), WithinAbs(50.0, 1e-6));
  CHECK_THAT(record["flatLength"].get<double>(), WithinRel(quarter, 1e-12));
  CHECK_THAT(record["line"][0][0].get<double>(), WithinAbs(70.0 - quarter / 2.0, 1e-6));
  CHECK_THAT(record["axis"]["point"][2].get<double>(), WithinAbs(2.0, 1e-9));
  CHECK_THAT(made["webs"][0]["length"].get<double>(), WithinAbs(30.0 - quarter / 2.0, 1e-6));

  const auto flat = document.add("sheetFlatSolid", Json::object());
  REQUIRE(errorOf(document, flat).empty());
  const kernel::Solid& laid = bodyOf(document, std::to_string(flat));
  const auto flatStats = laid.stats();
  CHECK_THAT(flatStats.volume, WithinRel(5000.0, 1e-6));
  // The formed body differs from the flat one by the neutral layer's distance from mid thickness, over the bend.
  CHECK_THAT(flatStats.volume - stats.volume, WithinAbs(50.0 * pi / 2.0 * (0.33 - 0.5), 1e-4));
  CHECK(flatStats.faces == 6);
  CHECK(flatStats.edges == 12);
  CHECK(flatStats.valid);
  const auto flatBox = laid.box();
  CHECK_THAT(flatBox[1][0] - flatBox[0][0], WithinAbs(100.0, 1e-6));
  CHECK_THAT(flatBox[1][1] - flatBox[0][1], WithinAbs(50.0, 1e-6));

  const auto pattern = document.add("sheetFlatPattern", Json::object());
  REQUIRE(errorOf(document, pattern).empty());
  const Json info = infoOf(document, pattern)["flatPattern"];
  CHECK(countOf(info["curves"], "exterior") == 4);
  CHECK(countOf(info["curves"], "bendUpCentre") == 1);
  CHECK(countOf(info["curves"], "bendTangent") == 2);
  CHECK_THAT(info["exteriorCutLength"].get<double>(), WithinRel(300.0, 1e-9));
  CHECK(info["bends"][0]["label"] == "1 UP 90° R1");
  checkSound(document);
}

TEST_CASE("a bend of 45 degrees keeps its inner mold line on the line, and lies flat at its length again") {
  Document document = plate();
  const auto bend = document.add("sheetBend", {{"sketch", 3}, {"angle", 45.0}, {"inset", "innerMoldLine"}});
  REQUIRE(errorOf(document, bend).empty());
  const double flat = flatOf(45.0);
  const double c = std::cos(pi / 4.0);
  const double start = -std::tan(pi / 8.0);
  const auto stats = bodyOf(document, "2").stats();
  CHECK_THAT(stats.volume, WithinRel((100.0 - flat) * 50.0 + bendVolume(45.0, 1.0, 1.0, 50.0), 1e-6));
  CHECK(stats.faces == 10);
  CHECK(stats.edges == 24);
  CHECK(stats.valid);
  // The inner face of the web beyond starts where the bend ends, (start + sin, 1 - cos) from the line on the top
  // face, and runs at 45 degrees through the line itself: its far end is the highest point, its outer corner the
  // farthest along x.
  const double run = 30.0 - start - flat;
  const auto box = bodyOf(document, "2").box();
  CHECK_THAT(box[1][2], WithinAbs(1.0 + (1.0 - c) + run * c, 1e-6));
  CHECK_THAT(box[1][0], WithinAbs(70.0 + start + c + run * c + c, 1e-6));
  CHECK_THAT((1.0 - c) - (start + c), WithinAbs(0.0, 1e-12));

  const auto laid = document.add("sheetFlatSolid", Json::object());
  REQUIRE(errorOf(document, laid).empty());
  CHECK_THAT(volume(document, std::to_string(laid)), WithinRel(5000.0, 1e-6));
  CHECK_THAT(bodyOf(document, std::to_string(laid)).box()[1][0], WithinAbs(100.0, 1e-6));
  checkSound(document);
}

TEST_CASE("each inset of a bend puts its start where the line says") {
  const double c = std::cos(pi / 4.0);
  const double s = std::sin(pi / 4.0);
  const double half = std::tan(pi / 8.0);
  struct Case {
    const char* inset;
    double angle;
    bool reverse;
    double start;
  };
  // Seen from the line, on the top face, along x toward the side that moves: R = T = 1. Reversed, the bend turns
  // down and the line lies on its outer face.
  const std::vector<Case> cases = {
      {"outerMoldLine", 90.0, false, -2.0},
      {"innerMoldLine", 90.0, false, -1.0},
      {"bendCenterLine", 90.0, false, -quarter / 2.0},
      {"materialInside", 90.0, false, -2.0},
      {"materialOutside", 90.0, false, -1.0},
      {"outerMoldLine", 45.0, false, -2.0 * half},
      {"innerMoldLine", 45.0, false, -half},
      {"bendCenterLine", 45.0, false, -flatOf(45.0) / 2.0},
      {"materialInside", 45.0, false, (c - 2.0) / s},
      {"materialOutside", 45.0, false, -(1.0 - c) / s},
      {"materialInside", 45.0, true, (2.0 * c - 2.0) / s},
      {"materialOutside", 45.0, true, -(1.0 - 2.0 * c) / s},
  };
  for (const Case& each : cases) {
    INFO(each.inset << " at " << each.angle << (each.reverse ? " reversed" : ""));
    Document document = plate();
    const auto bend = document.add("sheetBend", {{"sketch", 3}, {"inset", each.inset}, {"angle", each.angle}, {"reverse", each.reverse}});
    REQUIRE(errorOf(document, bend).empty());
    const Json record = infoOf(document, bend)["sheetMetal"]["bends"][0];
    CHECK_THAT(record["line"][0][0].get<double>(), WithinAbs(70.0 + each.start, 1e-6));
    CHECK_THAT(record["line"][0][2].get<double>(), WithinAbs(each.reverse ? 0.0 : 1.0, 1e-9));
    CHECK(bodyOf(document, "2").stats().valid);
  }
  // At 90 degrees the outer mold line puts the outer face of the web beyond on the line, the inner one its inner face.
  Document outer = plate();
  outer.add("sheetBend", {{"sketch", 3}, {"inset", "outerMoldLine"}});
  CHECK_THAT(bodyOf(outer, "2").box()[1][0], WithinAbs(70.0, 1e-6));
  Document inner = plate();
  inner.add("sheetBend", {{"sketch", 3}, {"inset", "innerMoldLine"}});
  CHECK_THAT(bodyOf(inner, "2").box()[1][0], WithinAbs(71.0, 1e-6));
}

TEST_CASE("Reverse Direction bends down, Reverse Side moves the larger side") {
  Document down = plate();
  const auto bend = down.add("sheetBend", {{"sketch", 3}, {"inset", "bendCenterLine"}, {"reverse", true}});
  REQUIRE(errorOf(down, bend).empty());
  auto box = bodyOf(down, "2").box();
  CHECK_THAT(box[0][2], WithinAbs(-31.0 + quarter / 2.0, 1e-6));
  CHECK_THAT(box[1][2], WithinAbs(1.0, 1e-6));
  CHECK_THAT(box[1][0], WithinAbs(72.0 - quarter / 2.0, 1e-6));
  const auto pattern = down.add("sheetFlatPattern", Json::object());
  REQUIRE(errorOf(down, pattern).empty());
  CHECK(countOf(infoOf(down, pattern)["flatPattern"]["curves"], "bendDownCentre") == 1);

  Document other = plate();
  const auto moved = other.add("sheetBend", {{"sketch", 3}, {"inset", "bendCenterLine"}, {"reverseSide", true}});
  REQUIRE(errorOf(other, moved).empty());
  box = bodyOf(other, "2").box();
  CHECK_THAT(box[0][0], WithinAbs(68.0 + quarter / 2.0, 1e-6));
  CHECK_THAT(box[1][0], WithinAbs(100.0, 1e-6));
  CHECK_THAT(box[1][2], WithinAbs(72.0 - quarter / 2.0, 1e-6));
  CHECK_THAT(volume(other, "2"), WithinRel((100.0 - quarter) * 50.0 + bendVolume(90.0, 1.0, 1.0, 50.0), 1e-6));
  const auto laid = other.add("sheetFlatSolid", Json::object());
  REQUIRE(errorOf(other, laid).empty());
  CHECK_THAT(volume(other, std::to_string(laid)), WithinRel(5000.0, 1e-6));
  checkSound(other);
}

TEST_CASE("a bend carries what an earlier flange built on the side that moves, and both unfold") {
  Document document = plate();
  const auto flange = document.add("sheetFlange", {{"edge", edgeAcross(document, 100.0, 1.0)}, {"length", 20.0}, {"lengthReference", "web"}, {"inset", "bendOutside"}});
  REQUIRE(errorOf(document, flange).empty());
  const auto bend = document.add("sheetBend", {{"sketch", 3}, {"inset", "bendCenterLine"}});
  REQUIRE(errorOf(document, bend).empty());
  CHECK_THAT(volume(document, "2"), WithinRel((100.0 - quarter) * 50.0 + 2.0 * bendVolume(90.0, 1.0, 1.0, 50.0) + 20.0 * 50.0, 1e-6));
  CHECK(bodyOf(document, "2").stats().valid);
  // The web beyond the line is 30 from it to where the flange begins, not 32 to the flange's outer face.
  CHECK_THAT(infoOf(document, bend)["sheetMetal"]["webs"][0]["length"].get<double>(), WithinAbs(30.0 - quarter / 2.0, 1e-6));
  const auto laid = document.add("sheetFlatSolid", Json::object());
  REQUIRE(errorOf(document, laid).empty());
  const kernel::Solid& flat = bodyOf(document, std::to_string(laid));
  CHECK_THAT(flat.volume(), WithinRel((100.0 + quarter + 20.0) * 50.0, 1e-6));
  CHECK(flat.stats().faces == 6);
  const auto box = flat.box();
  CHECK_THAT(box[1][0] - box[0][0], WithinAbs(120.0 + quarter, 1e-6));
  CHECK_THAT(box[1][2] - box[0][2], WithinAbs(1.0, 1e-6));
  checkSound(document);
}

TEST_CASE("a bend at the root of a tab cuts a relief beside each end, where the sheet goes on past it") {
  Document document;
  Json outline = emptySketch(datum("XY"));
  const std::vector<std::array<double, 2>> corners = {{0.0, 0.0}, {100.0, 0.0}, {100.0, 50.0}, {60.0, 50.0}, {60.0, 80.0}, {40.0, 80.0}, {40.0, 50.0}, {0.0, 50.0}};
  const auto count = static_cast<std::uint32_t>(corners.size());
  for (std::uint32_t k = 0; k < count; ++k) {
    outline["entities"].push_back(point(k + 1, corners[k][0], corners[k][1]));
  }
  for (std::uint32_t k = 0; k < count; ++k) {
    outline["entities"].push_back(line(11 + k, k + 1, (k + 1) % count + 1));
  }
  document.add("sketch", outline);
  document.add("sheetTab", {{"sketch", 1}, {"thickness", 1.0}});
  document.add("sketch", lineSketch(level(1.0), 40.0, 50.5, 60.0, 50.5));
  const auto bend = document.add("sheetBend", {{"sketch", 3}, {"inset", "bendCenterLine"}});
  REQUIRE(errorOf(document, bend).empty());
  // The bend reaches 50.5 - L/2 into the plate: a square relief 3 wide beside each end, 3 deeper than the bend.
  const double relief = 3.0 * (50.0 - (50.5 - quarter / 2.0 - 3.0));
  CHECK_THAT(volume(document, "2"), WithinRel(5600.0 - 2.0 * relief - 20.0 * quarter + bendVolume(90.0, 1.0, 1.0, 20.0), 1e-6));
  CHECK(bodyOf(document, "2").stats().valid);
  CHECK_THAT(bodyOf(document, "2").box()[1][2], WithinAbs(2.0 + 29.5 - quarter / 2.0, 1e-6));
  CHECK(infoOf(document, bend)["sheetMetal"]["reliefs"].size() == 2);
  const auto laid = document.add("sheetFlatSolid", Json::object());
  REQUIRE(errorOf(document, laid).empty());
  CHECK_THAT(volume(document, std::to_string(laid)), WithinRel(5600.0 - 2.0 * relief, 1e-6));
  checkSound(document);

  // Without a relief the plate is torn at the ends of the bend.
  document.update(bend, {{"sketch", 3}, {"inset", "bendCenterLine"}, {"relief", "none"}});
  REQUIRE(errorOf(document, bend).empty());
  CHECK_THAT(volume(document, "2"), WithinRel(5600.0 - 20.0 * quarter + bendVolume(90.0, 1.0, 1.0, 20.0), 1e-6));
  CHECK(bodyOf(document, "2").stats().valid);
  CHECK(infoOf(document, bend)["sheetMetal"]["reliefs"].empty());
}

TEST_CASE("a jog lifts the side beyond its line by its height, outside or inside, and lies flat again") {
  for (const bool outside : {true, false}) {
    INFO((outside ? "outside" : "inside"));
    Document document = plate();
    const auto jog = document.add("sheetJog", {{"sketch", 3}, {"height", 10.0}, {"heightReference", outside ? "outside" : "inside"}, {"inset", "bendOutside"}});
    REQUIRE(errorOf(document, jog).empty());
    const auto stats = bodyOf(document, "2").stats();
    CHECK_THAT(stats.volume, WithinRel((100.0 - 2.0 * quarter) * 50.0 + 2.0 * bendVolume(90.0, 1.0, 1.0, 50.0), 1e-6));
    CHECK(stats.faces == 14);
    CHECK(stats.edges == 36);
    CHECK(stats.valid);
    // Outside, 10 from the bottom of the plate to the top of the lifted web: lifted by 9, a web of 9 - 3 = 6 between
    // the bends. Inside, 10 from the top of the plate to the bottom of the lifted web: lifted by 11, a web of 8.
    const double between = outside ? 6.0 : 8.0;
    const auto box = bodyOf(document, "2").box();
    CHECK_THAT(box[0][2], WithinAbs(0.0, 1e-6));
    CHECK_THAT(box[1][2], WithinAbs(outside ? 10.0 : 12.0, 1e-6));
    // The bends start at the line (Bend Outside) and take 1 + 2 along x; the lifted web runs on to its end.
    CHECK_THAT(box[1][0], WithinAbs(70.0 + 3.0 + 30.0 - 2.0 * quarter - between, 1e-6));
    const Json made = infoOf(document, jog)["sheetMetal"];
    CHECK(made["type"] == "jog");
    CHECK(made["bends"].size() == 2);
    CHECK(made["webs"].size() == 2);
    CHECK_THAT(made["webs"][0]["length"].get<double>(), WithinAbs(between, 1e-6));
    CHECK_THAT(made["bends"][0]["line"][0][0].get<double>(), WithinAbs(70.0, 1e-6));

    const auto laid = document.add("sheetFlatSolid", Json::object());
    REQUIRE(errorOf(document, laid).empty());
    const auto flat = bodyOf(document, std::to_string(laid)).stats();
    CHECK_THAT(flat.volume, WithinRel(5000.0, 1e-6));
    CHECK(flat.faces == 6);
    CHECK(flat.edges == 12);
    const auto pattern = document.add("sheetFlatPattern", Json::object());
    REQUIRE(errorOf(document, pattern).empty());
    const Json curves = infoOf(document, pattern)["flatPattern"]["curves"];
    CHECK(countOf(curves, "bendUpCentre") == 1);
    CHECK(countOf(curves, "bendDownCentre") == 1);
    CHECK_THAT(infoOf(document, pattern)["flatPattern"]["exteriorCutLength"].get<double>(), WithinRel(300.0, 1e-9));
    checkSound(document);
  }
  Document low = plate();
  CHECK(contains(refusal([&] { low.add("sheetJog", {{"sketch", 3}, {"height", 2.0}}); }), "not high enough"));
}

TEST_CASE("a bend is refused for a line that does not cross its face, lies on no flat face, or bends a face of the thickness") {
  Document document = plate();
  document.add("sketch", lineSketch(level(1.0), 70.0, 10.0, 70.0, 40.0));
  CHECK(contains(refusal([&] { document.add("sheetBend", {{"sketch", 4}}); }), "from one side to the other"));
  // Extend Section runs it across.
  const auto extended = document.add("sheetBend", {{"sketch", 4}, {"extend", true}, {"inset", "bendCenterLine"}});
  REQUIRE(errorOf(document, extended).empty());
  CHECK_THAT(volume(document, "2"), WithinRel((100.0 - quarter) * 50.0 + bendVolume(90.0, 1.0, 1.0, 50.0), 1e-6));
  // A face of the bend is not flat.
  CHECK(contains(refusal([&] { document.add("sheetBend", {{"sketch", 3}, {"face", curvedFace(document, "2")}}); }), "is a flat face"));

  Document above = plate();
  above.add("sketch", lineSketch(level(5.0), 70.0, 0.0, 70.0, 50.0));
  CHECK(contains(refusal([&] { above.add("sheetBend", {{"sketch", 4}}); }), "lies on no flat face"));
  // On a parallel plane with the top face given, but past the end of the plate.
  const auto past = above.add("sketch", lineSketch(level(5.0), 120.0, 0.0, 120.0, 50.0));
  CHECK(contains(refusal([&] { above.add("sheetJog", {{"sketch", past}, {"face", topFace(above)}, {"height", 10.0}}); }), "does not cross its target face"));
  // The face given, the line on a parallel plane bends it as if drawn on it.
  const auto lifted = above.add("sheetBend", {{"sketch", 4}, {"face", topFace(above)}, {"inset", "bendCenterLine"}});
  REQUIRE(errorOf(above, lifted).empty());
  CHECK_THAT(bodyOf(above, "2").box()[1][2], WithinAbs(32.0 - quarter / 2.0, 1e-6));

  // On the side face y = 0, a face of the thickness.
  Document side = plate();
  const Json front = {{"type", "frame"}, {"frame", {{"origin", {0.0, 0.0, 0.0}}, {"x", {1.0, 0.0, 0.0}}, {"y", {0.0, 0.0, 1.0}}, {"normal", {0.0, -1.0, 0.0}}}}};
  side.add("sketch", lineSketch(front, 70.0, 0.0, 70.0, 1.0));
  CHECK(contains(refusal([&] { side.add("sheetBend", {{"sketch", 4}}); }), "not of its thickness"));
  CHECK(contains(refusal([&] { side.add("sheetBend", {{"sketch", 3}, {"angle", 180.0}}); }), "between 0 and 180"));

  Document lone;
  lone.add("sketch", lineSketch(level(0.0), 0.0, 0.0, 10.0, 0.0));
  CHECK(contains(refusal([&] { lone.add("sheetBend", {{"sketch", 1}}); }), "no sheet metal body"));
}

namespace {

// The face of the plate body that faces +x and lies farthest out: the outer face of the flange at x = 100.
Json outerFlangeFace(const Document& document, double* at) {
  const kernel::Solid& solid = bodyOf(document, "2");
  const auto names = solid.faceNames();
  Json found;
  *at = -1.0e9;
  for (std::uint32_t id = 1; id <= names.size(); ++id) {
    const kernel::FaceGeometry face = solid.faceGeometry(id, false);
    if (face.kind == kernel::FaceGeometry::Kind::Plane && face.direction[0] > 1.0 - 1e-9 && face.point[0] > *at) {
      *at = face.point[0];
      found = faceRef(names[id - 1]);
    }
  }
  return found;
}

// A plane at x, its axes Y and Z.
Json beside(double x) {
  return {{"type", "frame"}, {"frame", {{"origin", {x, 0.0, 0.0}}, {"x", {0.0, 1.0, 0.0}}, {"y", {0.0, 0.0, 1.0}}, {"normal", {1.0, 0.0, 0.0}}}}};
}

}  // namespace

TEST_CASE("the side that moves is the lighter piece the line parts, not the lighter half-space") {
  // A plate 100 x 50 with a flange 200 high at x = 0 and one 30 high at x = 100. A bend across the short flange at
  // z = 20 turns its tip, some 10 mm of sheet, though the half-space on its side of the line holds more than the other.
  Document document = plate();
  const auto tall = document.add("sheetFlange", {{"edge", edgeAcross(document, 0.0, 1.0)}, {"length", 200.0}, {"lengthReference", "web"}, {"inset", "bendOutside"}});
  REQUIRE(errorOf(document, tall).empty());
  const auto shortFlange = document.add("sheetFlange", {{"edge", edgeAcross(document, 100.0, 1.0)}, {"length", 30.0}, {"lengthReference", "web"}, {"inset", "bendOutside"}});
  REQUIRE(errorOf(document, shortFlange).empty());
  const auto before = bodyOf(document, "2").box();
  const double volumeBefore = volume(document, "2");
  double x = 0.0;
  const Json face = outerFlangeFace(document, &x);
  REQUIRE(x > 100.0);
  const auto sketch = document.add("sketch", lineSketch(beside(x), 0.0, 20.0, 50.0, 20.0));

  // With Reverse Side the plate would turn, with the base tab's face that stays still: refused.
  const std::string refused = refusal([&] { document.add("sheetBend", {{"sketch", sketch}, {"face", face}, {"reverseSide", true}}); });
  CHECK(contains(refused, "Reverse Side"));
  CHECK(contains(refused, "base tab"));

  const auto bend = document.add("sheetBend", {{"sketch", sketch}, {"face", face}, {"inset", "bendCenterLine"}});
  REQUIRE(errorOf(document, bend).empty());
  const auto after = bodyOf(document, "2").box();
  // The plate and the tall flange stay where they were; the tip leans out past the flange.
  CHECK_THAT(after[0][0], WithinAbs(before[0][0], 1e-6));
  CHECK_THAT(after[0][2], WithinAbs(before[0][2], 1e-6));
  CHECK_THAT(after[1][2], WithinAbs(before[1][2], 1e-6));
  CHECK(after[1][0] > before[1][0] + 5.0);
  // The strip of the bend's flat length comes out of the web, 50 wide and 1 thick, and the bend puts its sector in.
  CHECK_THAT(volume(document, "2"), WithinRel(volumeBefore - quarter * 50.0 + bendVolume(90.0, 1.0, 1.0, 50.0), 1e-6));
  checkSound(document);
}
