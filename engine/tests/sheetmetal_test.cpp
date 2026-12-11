// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "drawing_export.hpp"
#include "modeling_support.hpp"

using namespace support;

namespace {

constexpr double plateArea = 100.0 * 50.0;

// A bend of a quarter turn, inside radius r, thickness t, along a width.
double quarterBend(double r, double t, double along) { return pi / 4.0 * ((r + t) * (r + t) - r * r) * along; }

// Sketch 1 on XY, a rectangle 100 x 50 from the origin, and base tab 2: the plate "2", 1 thick, z from 0 to 1.
Document plate() {
  Document document;
  document.add("sketch", rectangle(datum("XY"), 0.0, 0.0, 100.0, 50.0));
  document.add("sheetTab", {{"sketch", 1}, {"thickness", 1.0}});
  return document;
}

// The edge along y = 50 on the top of the plate.
Json farTopEdge(const Document& document) { return {{"type", "edge"}, {"name", edgeBetween(document, "tab:2:side:13", "tab:2:end")}}; }

}  // namespace

TEST_CASE("a base tab is its closed sketch made as thick as asked, inner loops cut out, and keeps its thickness for later features") {
  Document document = plate();
  REQUIRE(errorOf(document, 2).empty());
  const auto stats = bodyOf(document, "2").stats();
  CHECK_THAT(stats.volume, WithinRel(plateArea * 1.0, 1e-9));
  CHECK(stats.faces == 6);
  CHECK(stats.edges == 12);
  CHECK(stats.valid);
  const Json info = infoOf(document, 2)["sheetMetal"];
  CHECK(info["type"] == "base");
  CHECK_THAT(info["thickness"].get<double>(), WithinAbs(1.0, 1e-12));

  document.update(2, {{"sketch", 1}, {"thickness", 1.0}, {"reverse", true}});
  const auto box = bodyOf(document, "2").box();
  CHECK_THAT(box[0][2], WithinAbs(-1.0, 1e-7));
  CHECK_THAT(box[1][2], WithinAbs(0.0, 1e-7));

  Document holed;
  Json sketch = rectangle(datum("XY"), 0.0, 0.0, 100.0, 50.0);
  sketch["entities"].push_back(point(20, 50.0, 25.0));
  sketch["entities"].push_back({{"id", 30}, {"type", "circle"}, {"center", 20}, {"radius", 5.0}});
  holed.add("sketch", sketch);
  holed.add("sheetTab", {{"sketch", 1}, {"thickness", 2.0}});
  REQUIRE(errorOf(holed, 2).empty());
  const auto cut = bodyOf(holed, "2").stats();
  CHECK_THAT(cut.volume, WithinRel((plateArea - pi * 25.0) * 2.0, 1e-6));
  CHECK(cut.faces == 7);
  CHECK(cut.valid);
  checkSound(holed);
}

TEST_CASE("the thickness and the bend values of a part follow its sheet metal preferences until given a value of their own") {
  Document document;
  CHECK_THAT(document.sheetMetal()["thickness"].get<double>(), WithinAbs(1.0, 1e-12));
  CHECK_THAT(document.sheetMetal()["radius"].get<double>(), WithinAbs(1.0, 1e-12));
  CHECK_THAT(document.sheetMetal()["reliefDepth"].get<double>(), WithinAbs(3.0, 1e-12));
  CHECK_THAT(document.sheetMetal()["reliefWidth"].get<double>(), WithinAbs(3.0, 1e-12));
  CHECK_THAT(document.sheetMetal()["neutralFactor"].get<double>(), WithinAbs(0.33, 1e-12));
  document.add("sketch", rectangle(datum("XY"), 0.0, 0.0, 100.0, 50.0));
  document.add("sheetTab", {{"sketch", 1}});
  CHECK_THAT(volume(document, "2"), WithinRel(plateArea * 1.0, 1e-9));

  document.setSheetMetal({{"thickness", 2.0}});
  CHECK_THAT(volume(document, "2"), WithinRel(plateArea * 2.0, 1e-9));
  CHECK(contains(refusal([&] { document.setSheetMetal({{"neutralFactor", 1.5}}); }), "from 0 to 1"));
  CHECK(contains(refusal([&] { document.setSheetMetal({{"gauge", 1.0}}); }), "unknown"));

  const Document reopened = Document::load(document.save());
  CHECK_THAT(reopened.sheetMetal()["thickness"].get<double>(), WithinAbs(2.0, 1e-12));
  CHECK_THAT(volume(reopened, "2"), WithinRel(plateArea * 2.0, 1e-9));

  document.undo();
  CHECK_THAT(volume(document, "2"), WithinRel(plateArea * 1.0, 1e-9));

  document.update(2, {{"sketch", 1}, {"thickness", 3.0}});
  document.setSheetMetal({{"thickness", 2.0}});
  CHECK_THAT(volume(document, "2"), WithinRel(plateArea * 3.0, 1e-9));
}

TEST_CASE("a secondary tab sketched in the plane of a face of the sheet grows into its thickness and joins it") {
  Document document = plate();
  document.add("sketch", rectangle(datum("XY"), 100.0, 10.0, 120.0, 40.0));
  const auto tab = document.add("sheetTab", {{"sketch", 3}});
  REQUIRE(errorOf(document, tab).empty());
  CHECK(infoOf(document, tab)["sheetMetal"]["type"] == "secondary");
  const auto stats = bodyOf(document, "2").stats();
  CHECK_THAT(stats.volume, WithinRel(plateArea + 20.0 * 30.0, 1e-9));
  CHECK(stats.faces == 10);
  CHECK(stats.edges == 24);
  CHECK(stats.valid);
  CHECK(document.bodies().size() == 1);

  document.add("sketch", rectangle(datum("XY"), 0.0, 0.0, 10.0, 10.0));
  CHECK(contains(refusal([&] { document.add("sheetTab", {{"sketch", 5}, {"type", "base"}}); }), "already has a sheet metal body"));
  checkSound(document);
}

TEST_CASE("a flange bent outside its edge adds the bend and its web, and stores the bend for the flat pattern") {
  Document document = plate();
  const Json edge = farTopEdge(document);
  const auto flange = document.add("sheetFlange", {{"edge", edge}, {"length", 20.0}, {"lengthReference", "web"}, {"inset", "bendOutside"}});
  REQUIRE(errorOf(document, flange).empty());
  const auto stats = bodyOf(document, "2").stats();
  CHECK_THAT(stats.volume, WithinRel(plateArea + quarterBend(1.0, 1.0, 100.0) + 20.0 * 1.0 * 100.0, 1e-6));
  CHECK(stats.faces == 10);
  CHECK(stats.edges == 24);
  CHECK(stats.valid);
  const auto box = bodyOf(document, "2").box();
  CHECK_THAT(box[1][1], WithinAbs(52.0, 1e-6));
  CHECK_THAT(box[1][2], WithinAbs(22.0, 1e-6));

  const Json bend = infoOf(document, flange)["sheetMetal"]["bends"][0];
  CHECK_THAT(bend["radius"].get<double>(), WithinAbs(1.0, 1e-12));
  CHECK_THAT(bend["angle"].get<double>(), WithinAbs(90.0, 1e-12));
  CHECK_THAT(bend["neutralFactor"].get<double>(), WithinAbs(0.33, 1e-12));
  CHECK_THAT(bend["thickness"].get<double>(), WithinAbs(1.0, 1e-12));
  CHECK_THAT(std::abs(bend["axis"]["direction"][0].get<double>()), WithinAbs(1.0, 1e-12));
  CHECK_THAT(bend["axis"]["point"][1].get<double>(), WithinAbs(50.0, 1e-9));
  CHECK_THAT(bend["axis"]["point"][2].get<double>(), WithinAbs(2.0, 1e-9));
  CHECK_THAT(bend["flatLength"].get<double>(), WithinRel((1.0 + 0.33 * 1.0) * pi / 2.0, 1e-12));
  CHECK_THAT(bend["width"].get<double>(), WithinAbs(100.0, 1e-9));
  checkSound(document);
}

TEST_CASE("a flange with its material inside the edge takes the bend out of the web and measures its length outside") {
  Document document = plate();
  const Json edge = farTopEdge(document);
  const auto flange = document.add("sheetFlange", {{"edge", edge}, {"length", 20.0}, {"lengthReference", "outside"}, {"inset", "materialInside"}});
  REQUIRE(errorOf(document, flange).empty());
  const auto stats = bodyOf(document, "2").stats();
  CHECK_THAT(stats.volume, WithinRel(plateArea - 2.0 * 1.0 * 100.0 + quarterBend(1.0, 1.0, 100.0) + 18.0 * 1.0 * 100.0, 1e-6));
  CHECK(stats.faces == 10);
  CHECK(stats.edges == 24);
  CHECK(stats.valid);
  const auto box = bodyOf(document, "2").box();
  CHECK_THAT(box[1][1], WithinAbs(50.0, 1e-6));
  CHECK_THAT(box[1][2], WithinAbs(20.0, 1e-6));
  CHECK_THAT(infoOf(document, flange)["sheetMetal"]["bends"][0]["axis"]["point"][1].get<double>(), WithinAbs(48.0, 1e-9));

  // A bend radius of the part's preferences, until the flange has its own.
  document.setSheetMetal({{"radius", 2.0}});
  CHECK_THAT(volume(document, "2"), WithinRel(plateArea - 3.0 * 100.0 + quarterBend(2.0, 1.0, 100.0) + 17.0 * 100.0, 1e-6));
  document.update(flange, {{"edge", edge}, {"length", 20.0}, {"lengthReference", "outside"}, {"radius", 1.0}, {"neutralFactor", 0.5}});
  CHECK_THAT(volume(document, "2"), WithinRel(plateArea - 2.0 * 100.0 + quarterBend(1.0, 1.0, 100.0) + 18.0 * 100.0, 1e-6));
  CHECK_THAT(infoOf(document, flange)["sheetMetal"]["bends"][0]["neutralFactor"].get<double>(), WithinAbs(0.5, 1e-12));
  checkSound(document);
}

TEST_CASE("a flange narrower than its edge cuts a relief beside each end of its bend") {
  Document document = plate();
  const Json edge = farTopEdge(document);
  const Json centred = {{"edge", edge}, {"length", 20.0}, {"lengthReference", "outside"}, {"widthOption", "atCenter"}, {"width", 40.0}};
  const auto flange = document.add("sheetFlange", centred);
  REQUIRE(errorOf(document, flange).empty());
  // Bend over 40 starting 2 inside the edge; each square relief 3 wide reaches 3 past the bend.
  const double kept = plateArea - 2.0 * 40.0 + quarterBend(1.0, 1.0, 40.0) + 18.0 * 40.0;
  auto stats = bodyOf(document, "2").stats();
  CHECK_THAT(stats.volume, WithinRel(kept - 2.0 * 3.0 * 5.0, 1e-6));
  CHECK(stats.valid);
  CHECK(infoOf(document, flange)["sheetMetal"]["reliefs"].size() == 2);

  Json round = centred;
  round["relief"] = "round";
  document.update(flange, round);
  stats = bodyOf(document, "2").stats();
  CHECK_THAT(stats.volume, WithinRel(kept - 2.0 * (3.0 * 3.5 + pi * 1.5 * 1.5 / 2.0), 1e-6));
  CHECK(stats.valid);

  Json bare = centred;
  bare["relief"] = "none";
  document.update(flange, bare);
  CHECK_THAT(volume(document, "2"), WithinRel(kept, 1e-6));

  Json extended = centred;
  extended["extendRelief"] = true;
  document.update(flange, extended);
  CHECK_THAT(volume(document, "2"), WithinRel(kept - 2.0 * 30.0 * 5.0, 1e-6));

  Json ends = {{"edge", edge}, {"length", 20.0}, {"lengthReference", "outside"}, {"widthOption", "fromBothEnds"}, {"distance", 10.0}, {"distance2", 30.0}};
  document.update(flange, ends);
  CHECK_THAT(volume(document, "2"), WithinRel(plateArea - 2.0 * 60.0 + quarterBend(1.0, 1.0, 60.0) + 18.0 * 60.0 - 2.0 * 3.0 * 5.0, 1e-6));
  CHECK_THAT(infoOf(document, flange)["sheetMetal"]["bends"][0]["width"].get<double>(), WithinAbs(60.0, 1e-9));
  checkSound(document);
}

TEST_CASE("a flange is refused off the sheet metal body, past its edge, or shorter than its bend") {
  Document document = plate();
  const Json edge = farTopEdge(document);
  CHECK(contains(refusal([&] { document.add("sheetFlange", {{"edge", edge}, {"length", 1.5}, {"lengthReference", "outside"}}); }), "shorter than its bend"));
  const auto flange = document.add("sheetFlange", {{"edge", edge}, {"length", 20.0}});
  REQUIRE(errorOf(document, flange).empty());
  CHECK(contains(refusal([&] { document.update(flange, {{"edge", edge}, {"length", 20.0}, {"widthOption", "fromEnd"}, {"distance", 90.0}, {"width", 20.0}}); }),
                 "past the ends"));
  CHECK(contains(refusal([&] { document.update(flange, {{"edge", edge}, {"length", 20.0}, {"angle", 180.0}}); }), "between 0 and 180"));

  Document solid = block();
  const Json blockEdge = {{"type", "edge"}, {"name", edgeBetween(solid, "extrude:2:side:13", "extrude:2:end")}};
  CHECK(contains(refusal([&] { solid.add("sheetFlange", {{"edge", blockEdge}, {"length", 10.0}}); }), "no sheet metal body"));
}

namespace {

// The flat length of a quarter bend of inside radius 1 in a sheet 1 thick, at the default neutral factor.
const double quarterFlat = (1.0 + 0.33 * 1.0) * pi / 2.0;

// The flat face of a body whose outward normal is `normal`, at `offset` from the origin along it.
Json planeFace(const Document& document, const std::string& body, const std::array<double, 3>& normal, double offset) {
  const kernel::Solid& solid = bodyOf(document, body);
  const auto names = solid.faceNames();
  for (std::uint32_t id = 1; id <= names.size(); ++id) {
    const kernel::FaceGeometry face = solid.faceGeometry(id, false);
    const double facing = face.direction[0] * normal[0] + face.direction[1] * normal[1] + face.direction[2] * normal[2];
    const double at = face.point[0] * normal[0] + face.point[1] * normal[1] + face.point[2] * normal[2];
    if (face.kind == kernel::FaceGeometry::Kind::Plane && facing > 1.0 - 1e-9 && std::abs(at - offset) < 1e-6) {
      return {{"type", "face"}, {"name", names[id - 1]}};
    }
  }
  FAIL("no flat face there");
  return {};
}

std::size_t countOf(const Json& curves, const std::string& kind) {
  return static_cast<std::size_t>(std::count_if(curves.begin(), curves.end(), [&](const Json& curve) { return curve["kind"] == kind; }));
}

}  // namespace

TEST_CASE("a flat solid lays a flange out flat, its bend a strip of (R + K T) times its angle, and keeps the formed body") {
  Document document = plate();
  const Json topEdge = farTopEdge(document);
  const auto flange = document.add("sheetFlange", {{"edge", topEdge}, {"length", 20.0}, {"lengthReference", "web"}, {"inset", "bendOutside"}});
  const auto flat = document.add("sheetFlatSolid", Json::object());
  REQUIRE(errorOf(document, flat).empty());
  const double formed = plateArea + quarterBend(1.0, 1.0, 100.0) + 20.0 * 100.0;
  CHECK_THAT(volume(document, "2"), WithinRel(formed, 1e-6));
  const kernel::Solid& body = bodyOf(document, std::to_string(flat));
  const auto stats = body.stats();
  CHECK_THAT(stats.volume, WithinRel(100.0 * (50.0 + quarterFlat + 20.0), 1e-6));
  // The flat body differs from the formed one by the neutral layer's distance from mid thickness, over the bend.
  CHECK_THAT(stats.volume - formed, WithinAbs(100.0 * pi / 2.0 * (0.33 - 0.5), 1e-4));
  CHECK(stats.faces == 6);
  CHECK(stats.edges == 12);
  CHECK(stats.valid);
  const auto box = body.box();
  CHECK_THAT(box[0][1], WithinAbs(0.0, 1e-6));
  CHECK_THAT(box[1][1], WithinAbs(50.0 + quarterFlat + 20.0, 1e-6));
  CHECK_THAT(box[0][2], WithinAbs(0.0, 1e-6));
  CHECK_THAT(box[1][2], WithinAbs(1.0, 1e-6));
  const Json bend = infoOf(document, flat)["flat"]["bends"][0];
  CHECK(bend["direction"] == "up");
  CHECK(bend["feature"] == flange);
  CHECK(document.bodies().size() == 2);

  // At a neutral factor of one half the bend keeps its volume flat.
  document.update(flange, {{"edge", topEdge}, {"length", 20.0}, {"lengthReference", "web"}, {"inset", "bendOutside"}, {"neutralFactor", 0.5}});
  CHECK_THAT(volume(document, std::to_string(flat)), WithinRel(volume(document, "2"), 1e-6));
  CHECK_THAT(bodyOf(document, std::to_string(flat)).box()[1][1], WithinAbs(50.0 + 1.5 * pi / 2.0 + 20.0, 1e-6));
  checkSound(document);
}

TEST_CASE("a flat solid follows the part, stays last in the history, and unfolds every bend from its own web") {
  Document document = plate();
  const Json farEdge = farTopEdge(document);
  const auto far = document.add("sheetFlange", {{"edge", farEdge}, {"length", 20.0}, {"lengthReference", "outside"}, {"inset", "materialInside"}});
  const auto flat = document.add("sheetFlatSolid", Json::object());
  REQUIRE(errorOf(document, flat).empty());
  // The web cut back by 2 for the bend, the flange 18 long past it.
  CHECK_THAT(bodyOf(document, std::to_string(flat)).box()[1][1], WithinAbs(48.0 + quarterFlat + 18.0, 1e-6));

  const Json nearEdge = {{"type", "edge"}, {"name", edgeBetween(document, "tab:2:side:11", "tab:2:end")}};
  const auto near = document.add("sheetFlange", {{"edge", nearEdge}, {"length", 20.0}, {"lengthReference", "web"}, {"inset", "bendOutside"}});
  REQUIRE(errorOf(document, near).empty());
  CHECK(document.features().back().id == flat);
  REQUIRE(errorOf(document, flat).empty());
  const kernel::Solid& body = bodyOf(document, std::to_string(flat));
  const auto stats = body.stats();
  CHECK_THAT(stats.volume, WithinRel(100.0 * (20.0 + quarterFlat + 48.0 + quarterFlat + 18.0), 1e-6));
  CHECK(stats.faces == 6);
  CHECK(stats.valid);
  const auto box = body.box();
  CHECK_THAT(box[0][1], WithinAbs(-quarterFlat - 20.0, 1e-6));
  CHECK_THAT(box[1][1], WithinAbs(48.0 + quarterFlat + 18.0, 1e-6));
  CHECK(infoOf(document, flat)["flat"]["bends"].size() == 2);

  const auto fixed = document.add("sheetFlatSolid", {{"fixed", true}});
  CHECK(document.features().back().id == fixed);
  document.update(far, {{"edge", farEdge}, {"length", 30.0}, {"lengthReference", "outside"}, {"inset", "materialInside"}});
  CHECK_THAT(bodyOf(document, std::to_string(flat)).box()[1][1], WithinAbs(48.0 + quarterFlat + 28.0, 1e-6));
  checkSound(document);
}

TEST_CASE("a flat solid keeps its stationary face in place and can turn an edge of it onto X") {
  Document document = plate();
  document.add("sheetFlange", {{"edge", farTopEdge(document)}, {"length", 20.0}, {"lengthReference", "web"}, {"inset", "bendOutside"}});
  // The outer face of the flange's web, which carries on the bottom of the plate.
  const auto flat = document.add("sheetFlatSolid", {{"face", planeFace(document, "2", {0.0, 1.0, 0.0}, 52.0)}});
  REQUIRE(errorOf(document, flat).empty());
  const kernel::Solid& body = bodyOf(document, std::to_string(flat));
  CHECK_THAT(body.stats().volume, WithinRel(100.0 * (50.0 + quarterFlat + 20.0), 1e-6));
  CHECK(body.stats().valid);
  const auto box = body.box();
  CHECK_THAT(box[0][1], WithinAbs(51.0, 1e-6));
  CHECK_THAT(box[1][1], WithinAbs(52.0, 1e-6));
  CHECK_THAT(box[0][2], WithinAbs(2.0 - quarterFlat - 50.0, 1e-6));
  CHECK_THAT(box[1][2], WithinAbs(22.0, 1e-6));
  CHECK(infoOf(document, flat)["flat"]["bends"][0]["direction"] == "down");

  Document bare = plate();
  const Json side = {{"type", "edge"}, {"name", edgeBetween(bare, "tab:2:side:12", "tab:2:end")}, {"body", "2"}};
  const auto turned = bare.add("sheetFlatSolid", {{"orientation", "edge"}, {"edge", side}});
  REQUIRE(errorOf(bare, turned).empty());
  const auto along = bodyOf(bare, std::to_string(turned)).box();
  CHECK_THAT(along[1][0] - along[0][0], WithinAbs(50.0, 1e-6));
  CHECK_THAT(along[1][1] - along[0][1], WithinAbs(100.0, 1e-6));
  const Json upright = {{"type", "edge"}, {"name", edgeBetween(bare, "tab:2:side:12", "tab:2:side:11")}, {"body", "2"}};
  CHECK(contains(refusal([&] { bare.add("sheetFlatSolid", {{"orientation", "edge"}, {"edge", upright}}); }), "straight edge of the stationary face"));
}

TEST_CASE("a flat pattern gives the exterior, the cutouts, the bend lines and labels of the flat body, and exports them to DXF") {
  Document document;
  Json sketch = rectangle(datum("XY"), 0.0, 0.0, 100.0, 50.0);
  sketch["entities"].push_back(point(20, 50.0, 25.0));
  sketch["entities"].push_back({{"id", 30}, {"type", "circle"}, {"center", 20}, {"radius", 5.0}});
  document.add("sketch", sketch);
  document.add("sheetTab", {{"sketch", 1}, {"thickness", 1.0}});
  document.add("sheetFlange", {{"edge", farTopEdge(document)}, {"length", 20.0}, {"lengthReference", "web"}, {"inset", "bendOutside"}});
  const auto pattern = document.add("sheetFlatPattern", Json::object());
  REQUIRE(errorOf(document, pattern).empty());
  const Json info = infoOf(document, pattern)["flatPattern"];
  CHECK(info["view"] == "FLAT-PATTERN#1");
  CHECK(info["interiorCutouts"] == 1);
  const Json& curves = info["curves"];
  CHECK(countOf(curves, "exterior") == 4);
  CHECK(countOf(curves, "interiorCutout") == 1);
  CHECK(countOf(curves, "bendUpCentre") == 1);
  CHECK(countOf(curves, "bendDownCentre") == 0);
  CHECK(countOf(curves, "bendTangent") == 2);
  CHECK_THAT(info["exteriorCutLength"].get<double>(), WithinRel(2.0 * (100.0 + 50.0 + quarterFlat + 20.0), 1e-9));
  CHECK_THAT(info["interiorCutLength"].get<double>(), WithinRel(10.0 * pi, 1e-9));
  CHECK_THAT(info["minimum"][0].get<double>(), WithinAbs(0.0, 1e-6));
  CHECK_THAT(info["minimum"][1].get<double>(), WithinAbs(0.0, 1e-6));
  const Json bend = info["bends"][0];
  CHECK(bend["label"] == "1 UP 90° R1");
  CHECK_THAT(bend["at"][0].get<double>(), WithinAbs(50.0, 1e-6));
  CHECK_THAT(bend["at"][1].get<double>(), WithinAbs(50.0 + quarterFlat / 2.0, 1e-6));
  for (const Json& curve : curves) {
    if (curve["kind"] == "interiorCutout") {
      CHECK(curve["type"] == "arc");
      CHECK_THAT(curve["radius"].get<double>(), WithinAbs(5.0, 1e-9));
    }
  }
  // The pattern is curves only: it makes no body.
  CHECK(document.bodies().size() == 1);

  const std::string all = model::drawing::flatPatternDxf(info, {"bendUpCentre", "bendDownCentre", "bendTangent", "interiorCutout"});
  for (const char* layer : {"EXTERIOR", "INTERIOR_CUTOUTS", "BEND_UP_CENTERLINES", "BEND_TANGENT_LINES"}) {
    CHECK(contains(all, layer));
  }
  CHECK(contains(all, "CIRCLE"));
  const std::string outline = model::drawing::flatPatternDxf(info, {});
  CHECK(contains(outline, "EXTERIOR"));
  CHECK_FALSE(contains(outline, "BEND_UP_CENTERLINES"));
  CHECK_FALSE(contains(outline, "CIRCLE"));
  CHECK(contains(refusal([&] { model::drawing::flatPatternDxf(info, {"logo"}); }), "unknown kind"));
  checkSound(document);
}
