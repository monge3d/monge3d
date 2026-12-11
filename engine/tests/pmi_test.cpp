// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <algorithm>
#include <array>
#include <cmath>
#include <functional>
#include <string>
#include <vector>

#include "drawing_model.hpp"
#include "modeling_support.hpp"
#include "pmi.hpp"

using namespace support;

namespace {

Json lay(const Document& document, const Json& pmi, const model::pmi::Looking& looking = {}) { return model::pmi::lay(pmi, *document.view(), document.wcs(), looking, document.pmi()); }

// The block of `support::block`, 40 x 25 x 20, and a cylinder of diameter 8 and height 5 standing on (0, 0, 30).
Document blockAndCylinder() {
  Document document = block();
  document.add("cylinder", {{"diameter", 8.0}, {"height", 5.0}, {"point", {0.0, 0.0, 30.0}}});
  return document;
}

Json cylinderFace(const Document& document) {
  const auto& body = document.bodies().back();
  for (std::uint32_t id = 1; id <= body.solid.faceNames().size(); ++id) {
    if (body.solid.faceGeometry(id, false).kind == kernel::FaceGeometry::Kind::Cylinder) {
      return {{"type", "face"}, {"name", body.solid.faceNames()[id - 1]}, {"body", body.name}};
    }
  }
  FAIL("no cylindrical face");
  return {};
}

// A linear PMI between the bottom and the top of the block, as `pmi.lay` infers it, ready to keep.
Json heightPmi(const Document& document) {
  Json laid = lay(document, {{"type", "rapid"}, {"refs", Json::array({faceRef("extrude:2:start"), faceRef("extrude:2:end")})}});
  Json kept = {{"name", "Linear 1"}, {"type", laid["type"]}, {"method", laid["method"]}, {"refs", laid["refs"]}, {"plane", laid["plane"]}, {"origin", laid["origin"]}, {"views", Json::array({"Trimetric"})}};
  kept["plane"].erase("yAxis");
  return kept;
}

// The texts a symbol or a frame is drawn with, in order.
std::vector<std::string> textsOf(const Json& laid) {
  std::vector<std::string> texts;
  for (const Json& item : laid["laid"]["items"]) {
    if (item["kind"] == "text") {
      texts.push_back(item["text"].get<std::string>());
    }
  }
  return texts;
}

// A point of the plane of a laid PMI, in the model.
std::array<double, 3> inModel(const Json& laid, const Json& point) {
  const Json& plane = laid["plane"];
  std::array<double, 3> p{};
  for (std::size_t k = 0; k < 3; ++k) {
    p[k] = plane["origin"][k].get<double>() + point[0].get<double>() * plane["xAxis"][k].get<double>() + point[1].get<double>() * plane["yAxis"][k].get<double>();
  }
  return p;
}

// What the part keeps of a laid symbol or frame.
Json keptOf(const Json& laid, const std::string& name) {
  Json kept = laid;
  for (const char* key : {"laid", "planes", "alternate"}) {
    kept.erase(key);
  }
  kept["name"] = name;
  kept["plane"].erase("yAxis");
  kept["views"] = Json::array({"Trimetric"});
  return kept;
}

}  // namespace

TEST_CASE("a datum feature symbol is laid on a leader to its face, its triangle where the leader ends") {
  Document document = block();
  const Json laid = lay(document, {{"type", "datumFeature"}, {"letter", "A"}, {"refs", Json::array({faceRef("extrude:2:end")})}});
  CHECK(laid["letter"] == "A");
  CHECK(textsOf(laid) == std::vector<std::string>{"A"});
  // On a plane that sees the top face edge on, the leader ending on it.
  CHECK_THAT(laid["plane"]["normal"][2].get<double>(), WithinAbs(0.0, 1e-12));
  REQUIRE(laid["laid"]["leaders"].size() == 1);
  const auto tip = inModel(laid, laid["laid"]["leaders"][0]["end"]);
  CHECK_THAT(tip[2], WithinAbs(height, 1e-7));
  // The box 12 mm above the face, the filled triangle between them.
  CHECK_THAT(inModel(laid, laid["laid"]["origin"])[2], WithinAbs(height + 12.0, 1e-7));
  const auto fills = std::count_if(laid["laid"]["items"].begin(), laid["laid"]["items"].end(), [](const Json& item) { return item["kind"] == "fill"; });
  CHECK(fills == 1);
  REQUIRE(laid["planes"].size() >= 2);

  document.savePmi(keptOf(laid, "Datum Feature Symbol (1)"));
  CHECK(document.pmi()[0]["letter"] == "A");
  CHECK_FALSE(document.pmi()[0].contains("laid"));
  const auto reopened = Document::load(document.save());
  CHECK(reopened.pmi()[0] == document.pmi()[0]);
  CHECK(textsOf(lay(reopened, reopened.pmi()[0])) == std::vector<std::string>{"A"});
  // A letter names one datum feature only; the symbol itself may be laid again.
  CHECK_THROWS_AS(lay(document, {{"type", "datumFeature"}, {"letter", "A"}, {"refs", Json::array({faceRef("extrude:2:start")})}}), std::invalid_argument);
  CHECK_NOTHROW(lay(document, document.pmi()[0]));
  CHECK_THROWS_AS(lay(document, {{"type", "datumFeature"}, {"letter", "B"}, {"refs", Json::array()}}), std::invalid_argument);
}

TEST_CASE("a datum feature symbol attached to a PMI dimension marks a feature of size") {
  Document document = block();
  document.savePmi(heightPmi(document));
  const Json laid = lay(document, {{"type", "datumFeature"}, {"letter", "B"}, {"refs", Json::array()}, {"dimension", "linear 1"}});
  const Json dimension = lay(document, document.pmi()[0]);
  CHECK(laid["dimension"] == "Linear 1");
  CHECK(laid["plane"] == dimension["plane"]);
  CHECK(laid["laid"]["leaders"][0]["end"] == dimension["laid"]["dimensionLine"]["start"]);
  CHECK_THROWS_AS(lay(document, {{"type", "datumFeature"}, {"letter", "B"}, {"refs", Json::array()}, {"dimension", "Linear 9"}}), std::invalid_argument);
}

TEST_CASE("a feature control frame is laid on a leader to its face or stacked under a PMI dimension") {
  Document document = block();
  const Json frame = {{"type", "featureControlFrame"}, {"characteristic", "position"}, {"zone", "diameter"}, {"tolerance", "0.05"},
                      {"material", "M"}, {"datums", Json::array({{{"letter", "A"}}, {{"letter", "B"}, {"modifier", "M"}}})},
                      {"refs", Json::array({faceRef("extrude:2:end"), faceRef("extrude:2:start")})}};
  const Json laid = lay(document, frame);
  CHECK(textsOf(laid) == std::vector<std::string>{"Ø0.05", "M", "A", "B", "M"});
  CHECK(laid["refs"].size() == 2);
  const auto tip = inModel(laid, laid["laid"]["leaders"][0]["end"]);
  CHECK_THAT(tip[2], WithinAbs(height, 1e-7));
  CHECK_THAT(inModel(laid, laid["laid"]["origin"])[2], WithinAbs(height + 12.0, 1e-7));

  Json flatness = frame;
  flatness["characteristic"] = "flatness";
  CHECK_THROWS_AS(lay(document, flatness), std::invalid_argument);
  flatness.erase("datums");
  CHECK_THROWS_AS(lay(document, flatness), std::invalid_argument);
  flatness.erase("zone");
  CHECK(textsOf(lay(document, flatness)) == std::vector<std::string>{"0.05", "M"});

  document.savePmi(heightPmi(document));
  Json stacked = frame;
  stacked["refs"] = Json::array();
  stacked["dimension"] = "Linear 1";
  const Json under = lay(document, stacked);
  CHECK_FALSE(under["laid"].contains("leaders"));
  CHECK(under["laid"]["topCentre"] == under["origin"]);
  CHECK(under["plane"] == lay(document, document.pmi()[0])["plane"]);
  document.savePmi(keptOf(under, "Feature Control Frame (1)"));
  REQUIRE(document.pmi().size() == 2);
  CHECK(document.pmi()[1]["tolerance"] == "0.05");
  CHECK(document.pmi()[1]["dimension"] == "Linear 1");
  // The dimension gone, the frame stacked under it is no longer laid out.
  document.deletePmi("Linear 1");
  CHECK_THROWS_AS(lay(document, document.pmi()[0]), std::invalid_argument);
}

TEST_CASE("Rapid between two faces infers a linear PMI, on a plane holding the measured direction") {
  const Document document = block();
  const Json laid = lay(document, {{"type", "rapid"}, {"refs", Json::array({faceRef("extrude:2:start"), faceRef("extrude:2:end")})}});
  CHECK(laid["type"] == "linear");
  CHECK(laid["method"] == "inferred");
  CHECK_THAT(laid["value"].get<double>(), WithinAbs(height, 1e-9));
  CHECK(laid["laid"]["measuredText"] == "20");
  CHECK(laid["laid"]["arrows"].size() == 2);
  CHECK(laid["laid"]["extensionLines"].size() == 2);
  // Looking down Z, the planes holding Z are those of X and of Y; the view square to Z holds none.
  REQUIRE(laid["planes"].size() == 2);
  for (const Json& plane : laid["planes"]) CHECK_THAT(plane["normal"][2].get<double>(), WithinAbs(0.0, 1e-12));
  CHECK(laid["alternate"] == 0);
  const Json next = lay(document, {{"type", "rapid"}, {"alternate", 1}, {"refs", Json::array({faceRef("extrude:2:start"), faceRef("extrude:2:end")})}});
  CHECK(next["alternate"] == 1);
  CHECK(next["plane"]["normal"] != laid["plane"]["normal"]);
  CHECK_THAT(next["value"].get<double>(), WithinAbs(height, 1e-9));
}

TEST_CASE("Specify Plane lays a PMI on the plane of a planar face, the candidates still given, the plane kept and saved") {
  Document document = block();
  const Json refs = Json::array({faceRef("extrude:2:start"), faceRef("extrude:2:end")});
  const Json laid = lay(document, {{"type", "rapid"}, {"refs", refs}, {"planeOn", faceRef("extrude:2:side:11")}});
  INFO(laid.dump());
  CHECK_FALSE(laid.contains("planeOn"));
  CHECK_FALSE(laid.contains("alternate"));
  // The candidates are those Alternate Plane walks, for the dashed planes and a click on one.
  CHECK(laid["planes"].size() == 2);
  CHECK_THAT(laid["value"].get<double>(), WithinAbs(height, 1e-9));
  const Json& plane = laid["plane"];
  // A side face of the block: its normal across Z, its middle at half the height, on the outline of the block.
  CHECK_THAT(plane["normal"][2].get<double>(), WithinAbs(0.0, 1e-12));
  CHECK_THAT(std::hypot(plane["normal"][0].get<double>(), plane["normal"][1].get<double>()), WithinAbs(1.0, 1e-12));
  CHECK_THAT(plane["origin"][2].get<double>(), WithinAbs(height / 2.0, 1e-9));
  const double x = plane["origin"][0].get<double>();
  const double y = plane["origin"][1].get<double>();
  CHECK((std::abs(x) < 1e-9 || std::abs(x - width) < 1e-9 || std::abs(y) < 1e-9 || std::abs(y - depth) < 1e-9));
  CHECK(std::abs(plane["xAxis"][0].get<double>() * plane["normal"][0].get<double>() + plane["xAxis"][1].get<double>() * plane["normal"][1].get<double>() + plane["xAxis"][2].get<double>() * plane["normal"][2].get<double>()) < 1e-12);

  // Edit Annotation Plane: the kept PMI given another plane keeps its references and its value.
  Json kept = {{"name", "Linear 1"}, {"type", laid["type"]}, {"method", laid["method"]}, {"refs", laid["refs"]}, {"plane", laid["plane"]}, {"origin", laid["origin"]}, {"views", Json::array({"Trimetric"})}};
  kept["plane"].erase("yAxis");
  document.savePmi(kept);
  const auto reopened = Document::load(document.save());
  REQUIRE(reopened.pmi().size() == 1);
  CHECK(reopened.pmi()[0]["plane"] == kept["plane"]);
  const Json again = lay(reopened, reopened.pmi()[0]);
  CHECK(again["plane"]["normal"] == laid["plane"]["normal"]);
  CHECK(again["plane"]["origin"] == laid["plane"]["origin"]);
  CHECK(again["origin"] == laid["origin"]);
  CHECK(again["planes"].size() == 2);

  // A listing of the kept PMI goes without candidates.
  Json listing = model::pmi::listed(reopened.pmi(), *reopened.view(), reopened.wcs()).pmi;
  REQUIRE(listing.size() == 1);
  CHECK_FALSE(listing[0].contains("planes"));

  // A face gone is a reference lost, as a reference of the PMI would be.
  CHECK_THROWS(lay(document, {{"type", "rapid"}, {"refs", refs}, {"planeOn", {{"type", "face"}, {"name", "nothing"}}}}));
}

TEST_CASE("Specify Plane is refused on a face that is not planar") {
  const Document document = blockAndCylinder();
  CHECK_THROWS_AS(lay(document, {{"type", "rapid"}, {"refs", Json::array({faceRef("extrude:2:start"), faceRef("extrude:2:end")})}, {"planeOn", cylinderFace(document)}}), std::invalid_argument);
}

TEST_CASE("a note given a plane, Specified or kept, is laid on it with the candidates of its leader") {
  const Document document = block();
  const Json laid = lay(document, {{"type", "note"}, {"text", "DEBURR"}, {"refs", Json::array({faceRef("extrude:2:end")})}, {"planeOn", faceRef("extrude:2:side:11")}});
  CHECK_THAT(laid["plane"]["normal"][2].get<double>(), WithinAbs(0.0, 1e-12));
  CHECK_FALSE(laid.contains("alternate"));
  CHECK(laid["planes"].size() == 3);
}

TEST_CASE("a linear PMI on a straight edge measures its length, horizontally or vertically on its plane") {
  const Document document = block();
  std::string name;
  for (const auto& each : document.solid()->edgeNames()) {
    if (contains(each, "extrude:2:end") && contains(each, "extrude:2:side")) {
      name = each;
      break;
    }
  }
  REQUIRE_FALSE(name.empty());
  const Json edge = {{"type", "edge"}, {"name", name}};
  const double length = document.measure("length", {{"entity", edge}})["length"].get<double>();
  const Json laid = lay(document, {{"type", "rapid"}, {"refs", Json::array({edge})}});
  CHECK(laid["type"] == "linear");
  CHECK_THAT(laid["value"].get<double>(), WithinAbs(length, 1e-9));
  // The edge lies in XY; looking down Z its plane is XY with X to the right.
  CHECK_THAT(std::abs(laid["plane"]["normal"][2].get<double>()), WithinAbs(1.0, 1e-12));
  const bool alongX = std::abs(length - width) < 1e-9;
  const Json across = lay(document, {{"type", "linear"}, {"method", alongX ? "vertical" : "horizontal"}, {"refs", Json::array({edge})}, {"plane", laid["plane"]}});
  CHECK_THAT(across["value"].get<double>(), WithinAbs(0.0, 1e-9));
  const Json along = lay(document, {{"type", "linear"}, {"method", alongX ? "horizontal" : "vertical"}, {"refs", Json::array({edge})}, {"plane", laid["plane"]}});
  CHECK_THAT(along["value"].get<double>(), WithinAbs(length, 1e-9));
  CHECK_THROWS_AS(lay(document, {{"type", "linear"}, {"refs", Json::array({faceRef("extrude:2:end")})}}), std::invalid_argument);
}

TEST_CASE("Rapid on a cylindrical face infers a diameter, on the plane of its circle or along its axis") {
  const Document document = blockAndCylinder();
  const Json face = cylinderFace(document);
  const Json laid = lay(document, {{"type", "rapid"}, {"refs", Json::array({face})}});
  CHECK(laid["type"] == "radial");
  CHECK(laid["method"] == "diameter");
  CHECK_THAT(laid["value"].get<double>(), WithinAbs(8.0, 1e-9));
  CHECK(laid["laid"]["measuredText"] == "Ø8");
  CHECK(laid["laid"]["type"] == "diameter");
  // The circle at an end of the cylinder, its plane facing the viewer above it.
  const double end = laid["plane"]["origin"][2].get<double>();
  CHECK((std::abs(end - 35.0) < 1e-7 || std::abs(end - 30.0) < 1e-7));
  CHECK_THAT(laid["plane"]["normal"][2].get<double>(), WithinAbs(1.0, 1e-12));
  REQUIRE(laid["planes"].size() >= 3);

  const Json radius = lay(document, {{"type", "radial"}, {"method", "radius"}, {"refs", Json::array({face})}});
  CHECK_THAT(radius["value"].get<double>(), WithinAbs(4.0, 1e-9));
  CHECK(radius["laid"]["measuredText"] == "R4");

  const Json edgeOn = lay(document, {{"type", "rapid"}, {"alternate", 1}, {"refs", Json::array({face})}});
  CHECK_THAT(edgeOn["plane"]["normal"][2].get<double>(), WithinAbs(0.0, 1e-12));
  CHECK(edgeOn["laid"]["type"] == "aligned");
  CHECK_THAT(edgeOn["value"].get<double>(), WithinAbs(8.0, 1e-9));
  CHECK_THROWS_AS(lay(document, {{"type", "radial"}, {"refs", Json::array({faceRef("extrude:2:end")})}}), std::invalid_argument);
}

TEST_CASE("the tolerance of a PMI dimension is written as a drawing dimension writes it") {
  const Document document = block();
  Json pmi = heightPmi(document);
  pmi["tolerance"] = {{"type", "equalBilateral"}, {"upper", 0.1}};
  CHECK(lay(document, pmi)["laid"]["text"] == "20 ±0.1");
  pmi["tolerance"] = {{"type", "bilateral"}, {"upper", 0.2}, {"lower", -0.1}};
  CHECK(lay(document, pmi)["laid"]["textParts"].size() == 2);
  pmi["tolerance"] = {{"type", "basic"}};
  CHECK(lay(document, pmi)["laid"]["textFrame"].size() == 4);
  pmi["tolerance"] = {{"type", "limitsTwoLines"}, {"upper", 0.1}, {"lower", -0.1}};
  const Json limits = lay(document, pmi)["laid"]["textParts"];
  REQUIRE(limits.size() == 2);
  CHECK(limits[0]["text"] == "20.1");
  CHECK(limits[1]["text"] == "19.9");
  pmi["tolerance"] = {{"type", "fit"}, {"fit", "H7"}};
  CHECK_THROWS_AS(model::pmi::checked(pmi), std::invalid_argument);
}

TEST_CASE("PMI is kept with the part, undone, saved, and measured again after the model changes") {
  Document document = block();
  const Json pmi = heightPmi(document);
  document.savePmi(pmi);
  REQUIRE(document.pmi().size() == 1);
  CHECK(document.state()["pmi"][0]["name"] == "Linear 1");
  CHECK_FALSE(document.pmi()[0].contains("value"));

  const auto reopened = Document::load(document.save());
  REQUIRE(reopened.pmi().size() == 1);
  CHECK(reopened.pmi()[0] == document.pmi()[0]);
  CHECK_THAT(lay(reopened, reopened.pmi()[0])["value"].get<double>(), WithinAbs(height, 1e-9));

  Json extrude = document.features()[1].params;
  extrude["end"] = 30.0;
  document.update(2, extrude);
  CHECK_THAT(lay(document, document.pmi()[0])["value"].get<double>(), WithinAbs(30.0, 1e-9));
  CHECK(document.pmi().size() == 1);

  document.undo();
  CHECK_THAT(lay(document, document.pmi()[0])["value"].get<double>(), WithinAbs(height, 1e-9));
  document.undo();
  CHECK(document.pmi().empty());
  document.redo();
  REQUIRE(document.pmi().size() == 1);

  Json shown = pmi;
  shown["allViews"] = true;
  document.savePmi(shown);
  CHECK(document.pmi()[0]["allViews"] == true);
  document.deletePmi("linear 1");
  CHECK(document.pmi().empty());
  CHECK_THROWS_AS(document.deletePmi("Linear 1"), std::invalid_argument);
}

TEST_CASE("a PMI is refused when it is not well formed") {
  const Document document = block();
  const Json pmi = heightPmi(document);
  CHECK_NOTHROW(model::pmi::checked(pmi));
  Json valued = pmi;
  valued["value"] = 21.0;
  CHECK_THROWS_AS(model::pmi::checked(valued), std::invalid_argument);
  Json planeless = pmi;
  planeless.erase("plane");
  CHECK_THROWS_AS(model::pmi::checked(planeless), std::invalid_argument);
  Json askew = pmi;
  askew["plane"]["xAxis"] = askew["plane"]["normal"];
  CHECK_THROWS_AS(model::pmi::checked(askew), std::invalid_argument);
  Json nowhere = pmi;
  nowhere["views"] = Json::array();
  CHECK_THROWS_AS(model::pmi::checked(nowhere), std::invalid_argument);
  Json radialOnTwo = pmi;
  radialOnTwo["type"] = "radial";
  radialOnTwo["method"] = "diameter";
  CHECK_THROWS_AS(model::pmi::checked(radialOnTwo), std::invalid_argument);
  Json symbol = pmi;
  symbol.erase("method");
  symbol["type"] = "datumFeature";
  symbol["letter"] = "C";
  CHECK(model::pmi::checked(symbol)["letter"] == "C");
  symbol["refs"] = Json::array({{{"type", "edge"}, {"name", "x"}}});
  CHECK_THROWS_AS(model::pmi::checked(symbol), std::invalid_argument);
  symbol["refs"] = Json::array();
  CHECK_THROWS_AS(model::pmi::checked(symbol), std::invalid_argument);
  symbol["dimension"] = "Linear 1";
  CHECK_NOTHROW(model::pmi::checked(symbol));
  symbol["method"] = "inferred";
  CHECK_THROWS_AS(model::pmi::checked(symbol), std::invalid_argument);
}

namespace {

// A straight edge of the top of the block running along X, its middle at (20, y, 20).
Json topEdgeAlongX(const Document& document) {
  const auto& body = document.bodies().back();
  for (std::uint32_t id = 1; id <= body.solid.edgeNames().size(); ++id) {
    const kernel::EdgeGeometry edge = body.solid.edgeGeometry(id);
    if (edge.kind == kernel::EdgeGeometry::Kind::Line && std::abs(edge.start[2] - height) < 1e-9 && std::abs(edge.end[2] - height) < 1e-9 && std::abs(edge.length - width) < 1e-9) {
      return {{"type", "edge"}, {"name", body.solid.edgeNames()[id - 1]}, {"body", body.name}};
    }
  }
  FAIL("no top edge along X");
  return {};
}

}  // namespace

TEST_CASE("a note is laid on the plane square to the view, on a leader to a face or an edge, or Parallel to Screen") {
  Document document = block();
  const Json note = {{"type", "note"}, {"text", "BREAK SHARP EDGES\nDEBURR"}, {"refs", Json::array()}};
  const Json laid = lay(document, note);
  CHECK(textsOf(laid) == std::vector<std::string>{"BREAK SHARP EDGES", "DEBURR"});
  CHECK(laid["plane"]["normal"] == Json::array({0.0, 0.0, 1.0}));
  CHECK(laid["plane"]["xAxis"] == Json::array({1.0, 0.0, 0.0}));
  CHECK(laid["origin"] == Json::array({0.0, 0.0}));
  CHECK_FALSE(laid["laid"].contains("leaders"));
  CHECK_FALSE(laid["laid"].contains("pivot"));
  // The view's plane, then the WCS planes not parallel to it.
  REQUIRE(laid["planes"].size() == 3);
  Json other = note;
  other["alternate"] = 1;
  CHECK_THAT(lay(document, other)["plane"]["normal"][2].get<double>(), WithinAbs(0.0, 1e-12));

  Json screen = note;
  screen["screen"] = true;
  screen["origin"] = Json::array({5.0, 30.0});
  const Json facing = lay(document, screen);
  CHECK(facing["planes"].size() == 1);
  CHECK(facing["laid"]["pivot"] == Json::array({5.0, 30.0}));

  Json toFace = note;
  toFace["refs"] = Json::array({faceRef("extrude:2:end")});
  const Json label = lay(document, toFace);
  REQUIRE(label["laid"]["leaders"].size() == 1);
  const auto tip = inModel(label, label["laid"]["leaders"][0]["end"]);
  CHECK_THAT(tip[0], WithinAbs(width / 2.0, 1e-7));
  CHECK_THAT(tip[1], WithinAbs(depth / 2.0, 1e-7));
  CHECK_THAT(tip[2], WithinAbs(height, 1e-7));
  // The face seen flat on: the note goes up and to the right of where its leader ends.
  const auto box = inModel(label, label["laid"]["origin"]);
  CHECK_THAT(box[0] - tip[0], WithinAbs(12.0 / std::sqrt(2.0), 1e-7));
  CHECK_THAT(box[1] - tip[1], WithinAbs(12.0 / std::sqrt(2.0), 1e-7));

  // Seen from the front, the top face edge-on: the plane square to the view goes through the face's
  // middle, and the leader ends there, as it does once the note is laid again on the plane kept.
  const model::pmi::Looking front{{0.0, 1.0, 0.0}, {0.0, 0.0, 1.0}};
  const Json fromFront = lay(document, toFace, front);
  CHECK_THAT(fromFront["plane"]["normal"][1].get<double>(), WithinAbs(-1.0, 1e-12));
  for (const Json& laidAgain : {fromFront, lay(document, keptOf(fromFront, "Note (9)"), front)}) {
    REQUIRE(laidAgain["laid"]["leaders"].size() == 1);
    const auto onTop = inModel(laidAgain, laidAgain["laid"]["leaders"][0]["end"]);
    CHECK_THAT(onTop[0], WithinAbs(width / 2.0, 1e-7));
    CHECK_THAT(onTop[1], WithinAbs(depth / 2.0, 1e-7));
    CHECK_THAT(onTop[2], WithinAbs(height, 1e-7));
  }
  Json screenLabel = toFace;
  screenLabel["screen"] = true;
  const Json facingLabel = lay(document, screenLabel, front);
  CHECK(facingLabel["laid"]["pivot"] == facingLabel["laid"]["leaders"][0]["end"]);

  Json toEdge = note;
  toEdge["refs"] = Json::array({topEdgeAlongX(document)});
  const Json onEdge = lay(document, toEdge);
  const auto middle = inModel(onEdge, onEdge["laid"]["leaders"][0]["end"]);
  CHECK_THAT(middle[0], WithinAbs(width / 2.0, 1e-7));
  CHECK_THAT(middle[2], WithinAbs(height, 1e-7));

  document.savePmi(keptOf(onEdge, "Note (1)"));
  CHECK(document.pmi()[0]["text"] == "BREAK SHARP EDGES\nDEBURR");
  const auto reopened = Document::load(document.save());
  CHECK(reopened.pmi()[0] == document.pmi()[0]);
  CHECK(textsOf(lay(reopened, reopened.pmi()[0])) == std::vector<std::string>{"BREAK SHARP EDGES", "DEBURR"});

  Json empty = note;
  empty["text"] = "";
  CHECK_THROWS_AS(lay(document, empty), std::invalid_argument);
  Json attached = note;
  attached["dimension"] = "Linear 1";
  CHECK_THROWS_AS(lay(document, attached), std::invalid_argument);
  Json standing = note;
  standing["standing"] = true;
  CHECK_THROWS_AS(lay(document, standing), std::invalid_argument);
}

TEST_CASE("a surface finish symbol is laid on a leader to its face, or standing on it") {
  Document document = block();
  const Json finish = {{"type", "surfaceFinish"}, {"symbol", "removal"}, {"ra", "1.6"}, {"lay", "parallel"}, {"refs", Json::array({faceRef("extrude:2:end")})}};
  const Json laid = lay(document, finish);
  const std::vector<std::string> texts = textsOf(laid);
  CHECK(std::find(texts.begin(), texts.end(), "Ra 1.6") != texts.end());
  CHECK(std::find(texts.begin(), texts.end(), "=") != texts.end());
  // On a plane that sees the face edge on, the symbol 12 mm above it.
  CHECK_THAT(laid["plane"]["normal"][2].get<double>(), WithinAbs(0.0, 1e-12));
  REQUIRE(laid["laid"]["leaders"].size() == 1);
  CHECK_THAT(inModel(laid, laid["laid"]["leaders"][0]["end"])[2], WithinAbs(height, 1e-7));
  CHECK_THAT(inModel(laid, laid["laid"]["origin"])[2], WithinAbs(height + 12.0, 1e-7));

  Json standing = finish;
  standing["standing"] = true;
  const Json on = lay(document, standing);
  CHECK_FALSE(on["laid"].contains("leaders"));
  // Upright along the normal of the face, its foot on it wherever it is slid.
  CHECK_THAT(on["plane"]["yAxis"][2].get<double>(), WithinAbs(1.0, 1e-12));
  CHECK_THAT(inModel(on, on["laid"]["origin"])[2], WithinAbs(height, 1e-7));
  standing["origin"] = Json::array({7.0, 30.0});
  const Json slid = lay(document, standing);
  CHECK_THAT(slid["origin"][0].get<double>(), WithinAbs(7.0, 1e-12));
  CHECK_THAT(inModel(slid, slid["laid"]["origin"])[2], WithinAbs(height, 1e-7));

  document.savePmi(keptOf(slid, "Surface Finish (1)"));
  CHECK(document.pmi()[0]["ra"] == "1.6");
  CHECK(document.pmi()[0]["standing"] == true);
  CHECK(Document::load(document.save()).pmi()[0] == document.pmi()[0]);

  Json faceless = finish;
  faceless["refs"] = Json::array();
  CHECK_THROWS_AS(lay(document, faceless), std::invalid_argument);
  Json toEdge = finish;
  toEdge["refs"] = Json::array({topEdgeAlongX(document)});
  CHECK_THROWS_AS(lay(document, toEdge), std::invalid_argument);
  Json screen = finish;
  screen["screen"] = true;
  CHECK_THROWS_AS(lay(document, screen), std::invalid_argument);
  Json unknown = finish;
  unknown["symbol"] = "machined";
  CHECK_THROWS_AS(lay(document, unknown), std::invalid_argument);
  Json kept = keptOf(slid, "Surface Finish (2)");
  kept["standing"] = "yes";
  CHECK_THROWS_AS(model::pmi::checked(kept), std::invalid_argument);
}

TEST_CASE("a PMI whose reference is gone is retained as it was last laid out, and live again when it comes back") {
  Document document = blockAndCylinder();
  const std::uint32_t cylinder = document.features().back().id;
  const Json laid = lay(document, {{"type", "radial"}, {"refs", Json::array({cylinderFace(document)})}});
  Json diameter = {{"name", "Diameter 1"}, {"type", "radial"}, {"method", "diameter"}, {"refs", laid["refs"]}, {"plane", laid["plane"]}, {"origin", laid["origin"]}, {"views", Json::array({"Trimetric"})}};
  diameter["plane"].erase("yAxis");
  diameter["last"] = model::pmi::lastOf(laid);
  document.savePmi(diameter);
  const Json frame = {{"type", "featureControlFrame"}, {"characteristic", "cylindricity"}, {"tolerance", "0.02"}, {"refs", Json::array()}, {"dimension", "Diameter 1"}};
  Json stacked = keptOf(lay(document, frame), "Feature Control Frame (1)");
  document.savePmi(stacked);
  REQUIRE(document.pmi().size() == 2);
  CHECK(document.pmi()[0]["last"]["value"] == laid["value"]);
  CHECK_FALSE(document.state()["pmi"][0].contains("last"));
  CHECK(Document::load(document.save()).pmi()[0]["last"] == document.pmi()[0]["last"]);

  // Listed live, the frame gets the layout it is drawn with, which is no step of undo.
  const std::size_t steps = document.steps();
  const model::pmi::Listing live = model::pmi::listed(document.pmi(), *document.view(), document.wcs());
  CHECK(live.changed);
  document.rememberPmiLayouts(live.kept);
  CHECK(document.steps() == steps);
  CHECK(document.pmi()[1]["last"]["laid"] == live.pmi[1]["laid"]);
  CHECK_FALSE(live.pmi[0].contains("retained"));
  CHECK_FALSE(live.pmi[0].contains("last"));
  CHECK_FALSE(model::pmi::listed(document.pmi(), *document.view(), document.wcs()).changed);

  // The cylinder suppressed: both retained, drawn where they were, the diameter with the value it measured.
  document.setSuppressed(cylinder, true);
  const model::pmi::Listing gone = model::pmi::listed(document.pmi(), *document.view(), document.wcs());
  CHECK_FALSE(gone.changed);
  REQUIRE(gone.pmi.size() == 2);
  for (const Json& each : gone.pmi) {
    CHECK(each["retained"].is_string());
    CHECK_FALSE(each.contains("error"));
    CHECK_FALSE(each.contains("last"));
  }
  CHECK_THAT(gone.pmi[0]["value"].get<double>(), WithinAbs(8.0, 1e-9));
  CHECK(gone.pmi[0]["laid"] == live.pmi[0]["laid"]);
  CHECK(gone.pmi[0]["plane"] == live.pmi[0]["plane"]);
  CHECK(textsOf(gone.pmi[1]) == textsOf(live.pmi[1]));

  // Undone, they are live again by themselves.
  document.undo();
  const model::pmi::Listing back = model::pmi::listed(document.pmi(), *document.view(), document.wcs());
  CHECK_FALSE(back.pmi[0].contains("retained"));
  CHECK_FALSE(back.pmi[1].contains("retained"));
  CHECK_THAT(back.pmi[0]["value"].get<double>(), WithinAbs(8.0, 1e-9));

  // Reassociated with the bottom and the top of the block, on a plane inferred anew, it measures them.
  document.redo();
  Json reassociated = diameter;
  reassociated["type"] = "rapid";
  reassociated["refs"] = Json::array({faceRef("extrude:2:start"), faceRef("extrude:2:end")});
  for (const char* key : {"method", "plane", "origin", "last"}) {
    reassociated.erase(key);
  }
  const Json measured = lay(document, reassociated);
  CHECK_THAT(measured["value"].get<double>(), WithinAbs(height, 1e-9));
  Json kept = {{"name", "Diameter 1"}, {"type", measured["type"]}, {"method", measured["method"]}, {"refs", measured["refs"]}, {"plane", measured["plane"]}, {"origin", measured["origin"]}, {"views", Json::array({"Trimetric"})}};
  kept["plane"].erase("yAxis");
  kept["last"] = model::pmi::lastOf(measured);
  document.savePmi(kept);
  const model::pmi::Listing again = model::pmi::listed(document.pmi(), *document.view(), document.wcs());
  CHECK_FALSE(again.pmi[0].contains("retained"));
  CHECK_THAT(again.pmi[0]["value"].get<double>(), WithinAbs(height, 1e-9));
  CHECK_FALSE(again.pmi[1].contains("retained"));
  document.undo();
  CHECK(model::pmi::listed(document.pmi(), *document.view(), document.wcs()).pmi[0]["retained"].is_string());

  // A frame whose dimension is deleted is retained too; one never laid out is listed with `error`, not drawn.
  document.deletePmi("Diameter 1");
  const model::pmi::Listing orphan = model::pmi::listed(document.pmi(), *document.view(), document.wcs());
  REQUIRE(orphan.pmi.size() == 1);
  CHECK(orphan.pmi[0]["retained"].is_string());
  CHECK(textsOf(orphan.pmi[0]) == textsOf(live.pmi[1]));
  stacked.erase("last");
  stacked["name"] = "Feature Control Frame (2)";
  document.savePmi(stacked);
  const model::pmi::Listing unlaid = model::pmi::listed(document.pmi(), *document.view(), document.wcs());
  REQUIRE(unlaid.pmi.size() == 2);
  CHECK(unlaid.pmi[1]["error"].is_string());
  CHECK_FALSE(unlaid.pmi[1].contains("laid"));

  // A last layout not well formed is forgotten, the PMI kept.
  Json broken = diameter;
  broken["last"] = {{"plane", 3}};
  CHECK_FALSE(model::pmi::checked(broken).contains("last"));
  CHECK(model::pmi::checked(diameter).contains("last"));
  Json foreign = diameter;
  foreign["last"]["name"] = "Other";
  foreign["last"]["refs"] = Json::array();
  CHECK(model::pmi::checked(foreign)["last"] == diameter["last"]);

  // Saved again as it is, but for its last layout, it is no step of undo; the layout is kept.
  const std::size_t before = document.steps();
  Json relaid = document.pmi()[0];
  relaid["last"]["value"] = 1.0;
  document.savePmi(relaid);
  CHECK(document.steps() == before);
  CHECK(document.pmi()[0]["last"]["value"] == 1.0);
}

TEST_CASE("an inherited PMI is taken onto the sheet by the turn, the mirror and the scale of the view") {
  const Json items = Json::array({{{"kind", "text"}, {"layer", "TEXT"}, {"text", "A"}, {"at", {10.0, 0.0}}, {"height", 3.5}, {"angle", 0.0}, {"anchor", "start"}},
                                  {{"kind", "arc"}, {"layer", "TEXT"}, {"width", 0.25}, {"center", {10.0, 5.0}}, {"radius", 2.0}, {"startAngle", 0.0}, {"endAngle", 90.0}},
                                  {{"kind", "ellipse"}, {"layer", "TEXT"}, {"width", 0.25}, {"center", {0.0, 0.0}}, {"radius", 4.0}, {"minor", 2.0}, {"rotation", 0.0}, {"startAngle", 0.0}, {"endAngle", 90.0}}});
  // On the front plane, its Y axis the Z of the part.
  const Json pmi = {{"name", "Note 1"}, {"type", "note"}, {"plane", {{"origin", {0.0, 0.0, 0.0}}, {"normal", {0.0, -1.0, 0.0}}, {"xAxis", {1.0, 0.0, 0.0}}}},
                    {"origin", {0.0, 0.0}}, {"laid", {{"items", items}}}, {"views", Json::array({"Mine"})}};
  const Json named = Json::array({{{"name", "Mine"}, {"orientation", {std::sqrt(0.5), 0.0, 0.0, std::sqrt(0.5)}}}});
  const model::pmi::Place place = [](const std::array<double, 3>& point) { return point; };
  const auto itemsOf = [](const Json& inherited) {
    REQUIRE(inherited.size() == 1);
    return inherited[0]["items"];
  };

  // A front view turned a quarter turn: the X of the part runs down the sheet, a text along it is turned to read upwards.
  model::drawing::Frame turned;
  turned.axes = {{0.0, 0.0, 1.0}, {-1.0, 0.0, 0.0}};
  turned.scale = 2.0;
  turned.origin = {100.0, 50.0};
  const Json drawn = itemsOf(model::pmi::inherited(Json::array({pmi}), named, "modelView", turned, place, 0.25));
  CHECK_THAT(drawn[0]["at"][0].get<double>(), WithinAbs(107.0, 1e-9));
  CHECK_THAT(drawn[0]["at"][1].get<double>(), WithinAbs(30.0, 1e-9));
  CHECK_THAT(drawn[0]["angle"].get<double>(), WithinAbs(90.0, 1e-9));
  CHECK_THAT(drawn[0]["height"].get<double>(), WithinAbs(7.0, 1e-9));
  CHECK(drawn[0]["anchor"] == "end");
  CHECK_THAT(drawn[1]["center"][0].get<double>(), WithinAbs(110.0, 1e-9));
  CHECK_THAT(drawn[1]["center"][1].get<double>(), WithinAbs(30.0, 1e-9));
  CHECK_THAT(drawn[1]["radius"].get<double>(), WithinAbs(4.0, 1e-9));
  CHECK_THAT(drawn[1]["startAngle"].get<double>(), WithinAbs(-90.0, 1e-9));
  CHECK_THAT(drawn[1]["endAngle"].get<double>(), WithinAbs(0.0, 1e-9));
  CHECK_THAT(drawn[2]["rotation"].get<double>(), WithinAbs(-90.0, 1e-9));
  CHECK_THAT(drawn[2]["startAngle"].get<double>(), WithinAbs(0.0, 1e-9));
  CHECK_THAT(drawn[2]["endAngle"].get<double>(), WithinAbs(90.0, 1e-9));
  CHECK_THAT(drawn[2]["minor"].get<double>(), WithinAbs(4.0, 1e-9));
  Json elsewhere = pmi;
  elsewhere["views"] = Json::array({"Top"});
  CHECK(model::pmi::inherited(Json::array({elsewhere}), named, "modelView", turned, place, 0.25).empty());

  // Seen from behind: mirrored, the text reading from the sheet from the other end of its foot.
  model::drawing::Frame back;
  back.axes = {{-1.0, 0.0, 0.0}, {0.0, 0.0, 1.0}};
  const Json mirrored = itemsOf(model::pmi::inherited(Json::array({pmi}), named, "parallel", back, place, 0.25));
  CHECK_THAT(mirrored[0]["at"][0].get<double>(), WithinAbs(-10.0, 1e-9));
  CHECK_THAT(mirrored[0]["angle"].get<double>(), WithinAbs(0.0, 1e-9));
  CHECK(mirrored[0]["anchor"] == "end");
  CHECK_THAT(mirrored[1]["center"][0].get<double>(), WithinAbs(-10.0, 1e-9));
  CHECK_THAT(mirrored[1]["startAngle"].get<double>(), WithinAbs(90.0, 1e-9));
  CHECK_THAT(mirrored[1]["endAngle"].get<double>(), WithinAbs(180.0, 1e-9));
  CHECK_THAT(mirrored[2]["rotation"].get<double>(), WithinAbs(180.0, 1e-9));
  CHECK_THAT(mirrored[2]["startAngle"].get<double>(), WithinAbs(-90.0, 1e-9));
  CHECK_THAT(mirrored[2]["endAngle"].get<double>(), WithinAbs(0.0, 1e-9));
  CHECK(model::pmi::inherited(Json::array({pmi}), named, "modelView", back, place, 0.25).empty());
}

TEST_CASE("a feature control frame keeps every modifier and its rows, stacked or composite, as a drawing lays them") {
  Document document = block();
  const Json frame = {{"type", "featureControlFrame"}, {"characteristic", "position"}, {"zone", "diameter"}, {"tolerance", "0.2"},
                      {"cz", true}, {"freeState", true}, {"projected", "12"}, {"datums", Json::array({{{"letter", "A"}}, {{"letter", "B"}}})},
                      {"composite", true}, {"segments", Json::array({{{"tolerance", "0.05"}, {"datums", Json::array({{{"letter", "A"}}})}}})},
                      {"around", "allAround"}, {"refs", Json::array({faceRef("extrude:2:end")})}};
  const Json laid = lay(document, frame);
  const std::vector<std::string> texts = textsOf(laid);
  CHECK(std::count(texts.begin(), texts.end(), "CZ") == 1);
  CHECK(std::count(texts.begin(), texts.end(), "0.05") == 1);
  CHECK(laid["composite"] == true);
  CHECK(laid["around"] == "allAround");
  document.savePmi(keptOf(laid, "Feature Control Frame (1)"));
  const Json kept = document.pmi()[0];
  CHECK(kept["segments"].size() == 1);
  CHECK(kept["freeState"] == true);
  CHECK(kept["projected"] == "12");
  CHECK(Document::load(document.save()).pmi()[0] == kept);

  // A composite frame's lower row repeats the first datums of the row above, and is tighter.
  Json loose = frame;
  loose["segments"][0]["tolerance"] = "0.3";
  CHECK_THROWS_AS(lay(document, loose), std::invalid_argument);
  Json stray = frame;
  stray["segments"][0]["datums"] = Json::array({{{"letter", "B"}}});
  CHECK_THROWS_AS(lay(document, stray), std::invalid_argument);
  // Stacked rows each have their own characteristic.
  Json stacked = frame;
  stacked.erase("composite");
  stacked["segments"] = Json::array({{{"characteristic", "flatness"}, {"tolerance", "0.02"}}});
  const std::vector<std::string> rows = textsOf(lay(document, stacked));
  CHECK(std::count(rows.begin(), rows.end(), "0.02") == 1);
  // All around is marked where a leader bends: a frame stacked under a dimension has none.
  document.savePmi(heightPmi(document));
  Json under = stacked;
  under["refs"] = Json::array();
  under["dimension"] = "Linear 1";
  CHECK_THROWS_AS(lay(document, under), std::invalid_argument);
  under.erase("around");
  CHECK_NOTHROW(lay(document, under));
}

TEST_CASE("a datum target lies on its face, at the point given, and follows the face when the model changes") {
  Document document = block();
  const Json target = {{"type", "datumTarget"}, {"letter", "A"}, {"number", 1}, {"target", "area"}, {"area", "circle"}, {"width", "10"},
                       {"at", {5.0, 5.0, height + 3.0}}, {"refs", Json::array({faceRef("extrude:2:end")})}};
  const Json laid = lay(document, target);
  CHECK(textsOf(laid) == std::vector<std::string>{"Ø10", "A1"});
  // On the plane touching the top face, its normal the face's, so the area is drawn at its size on the face.
  CHECK_THAT(laid["plane"]["normal"][2].get<double>(), WithinAbs(1.0, 1e-12));
  const auto end = inModel(laid, laid["laid"]["leaders"][0]["end"]);
  CHECK_THAT(end[0], WithinAbs(5.0, 1e-7));
  CHECK_THAT(end[1], WithinAbs(5.0, 1e-7));
  CHECK_THAT(end[2], WithinAbs(height, 1e-7));
  document.savePmi(keptOf(laid, "Datum Target (1)"));
  CHECK(document.pmi()[0]["number"] == 1);
  CHECK(Document::load(document.save()).pmi()[0] == document.pmi()[0]);

  // A1 names one target; A2 is another of datum A.
  Json again = target;
  again["refs"] = Json::array({faceRef("extrude:2:start")});
  again.erase("at");
  CHECK_THROWS_AS(lay(document, again), std::invalid_argument);
  again["number"] = 2;
  CHECK_NOTHROW(lay(document, again));
  Json twoFaces = target;
  twoFaces["refs"].push_back(faceRef("extrude:2:start"));
  CHECK_THROWS_AS(lay(document, twoFaces), std::invalid_argument);
  Json attached = target;
  attached["dimension"] = "Linear 1";
  CHECK_THROWS_AS(lay(document, attached), std::invalid_argument);

  // The block made taller, the target is laid again on the top face where it now is.
  Json extrude = document.features()[1].params;
  extrude["end"] = 30.0;
  document.update(2, extrude);
  const Json moved = lay(document, document.pmi()[0]);
  CHECK_THAT(inModel(moved, moved["laid"]["leaders"][0]["end"])[2], WithinAbs(30.0, 1e-7));
}

namespace {

// The first face whose geometry passes `test`, as a reference with its body.
Json faceWhere(const Document& document, const std::function<bool(const kernel::Solid&, std::uint32_t, const kernel::FaceGeometry&)>& test) {
  for (const auto& body : document.bodies()) {
    for (std::uint32_t id = 1; id <= body.solid.faceNames().size(); ++id) {
      if (test(body.solid, id, body.solid.faceGeometry(id, false))) {
        return {{"type", "face"}, {"name", body.solid.faceNames()[id - 1]}, {"body", body.name}};
      }
    }
  }
  FAIL("no such face");
  return {};
}

Json edgeWhere(const Document& document, const std::function<bool(const kernel::EdgeGeometry&)>& test) {
  for (const auto& body : document.bodies()) {
    const std::vector<std::string> names = body.solid.edgeNames();
    for (std::uint32_t id = 1; id <= names.size(); ++id) {
      if (test(body.solid.edgeGeometry(id))) {
        return {{"type", "edge"}, {"name", names[id - 1]}, {"body", body.name}};
      }
    }
  }
  FAIL("no such edge");
  return {};
}

// The block with its top right edge chamfered by `distance`, feature 3.
Document chamfered(double distance) {
  Document document = block();
  document.add("chamfer", {{"edges", {"edge(extrude:2:end|extrude:2:side:12)"}}, {"distance", distance}});
  return document;
}

Json chamferFace(const Document& document) {
  return faceWhere(document, [](const kernel::Solid&, std::uint32_t, const kernel::FaceGeometry& g) {
    return g.kind == kernel::FaceGeometry::Kind::Plane && std::abs(std::abs(g.direction[2]) - std::sqrt(0.5)) < 1e-9;
  });
}

double valueOf(const Json& listed, const std::string& name) {
  for (const Json& pmi : listed) {
    if (pmi["name"] == name) {
      INFO(pmi.dump());
      REQUIRE_FALSE(pmi.contains("error"));
      REQUIRE_FALSE(pmi.contains("retained"));
      return pmi["value"].get<double>();
    }
  }
  FAIL("no PMI " + name);
  return 0.0;
}

Json listedOf(const Document& document) { return model::pmi::listed(document.pmi(), *document.view(), document.wcs()).pmi; }

}  // namespace

TEST_CASE("an angular PMI measures the angle between faces on the plane square to both; Rapid infers it") {
  const Document document = chamfered(2.0);
  const Json laid = lay(document, {{"type", "angular"}, {"method", "angular"}, {"refs", Json::array({faceRef("extrude:2:end"), chamferFace(document)})}});
  // From the top face round the chamfer: the angle inside the part.
  CHECK_THAT(laid["value"].get<double>(), WithinAbs(135.0, 1e-7));
  CHECK(laid["laid"]["measuredText"] == "135°");
  CHECK(laid["laid"].contains("dimensionArc"));
  CHECK(laid["laid"]["arrows"].size() == 2);
  CHECK_THAT(laid["plane"]["normal"][2].get<double>(), WithinAbs(0.0, 1e-12));
  REQUIRE(laid["planes"].size() == 1);

  const Json rapid = lay(document, {{"type", "rapid"}, {"refs", Json::array({faceRef("extrude:2:end"), faceRef("extrude:2:side:11")})}});
  CHECK(rapid["type"] == "angular");
  CHECK_THAT(rapid["value"].get<double>(), WithinAbs(90.0, 1e-7));
  // Parallel faces stay a linear dimension.
  CHECK(lay(document, {{"type", "rapid"}, {"refs", Json::array({faceRef("extrude:2:start"), faceRef("extrude:2:end")})}})["type"] == "linear");
  CHECK_THROWS_AS(lay(document, {{"type", "angular"}, {"method", "angular"}, {"refs", Json::array({faceRef("extrude:2:start"), faceRef("extrude:2:end")})}}), std::invalid_argument);
  CHECK_THROWS_AS(lay(document, {{"type", "angular"}, {"method", "angular"}, {"refs", Json::array({faceRef("extrude:2:start")})}}), std::invalid_argument);
}

TEST_CASE("a chamfer PMI reads the leg of a 45 degree chamfer, follows its edits and is saved with the part") {
  Document document = chamfered(2.0);
  const Json laid = lay(document, {{"type", "chamfer"}, {"method", "chamfer"}, {"refs", Json::array({chamferFace(document)})}});
  CHECK_THAT(laid["value"].get<double>(), WithinAbs(2.0, 1e-7));
  CHECK(laid["laid"]["measuredText"] == "2 × 45°");
  CHECK(laid["laid"]["arrows"].size() == 1);
  // Seen along the chamfer, which runs along the top right edge.
  CHECK_THAT(laid["plane"]["normal"][2].get<double>(), WithinAbs(0.0, 1e-12));
  Json kept = keptOf(laid, "Chamfer (1)");
  kept.erase("value");
  document.savePmi(kept);
  Json withTolerance = kept;
  withTolerance["tolerance"] = {{"type", "equalBilateral"}, {"upper", 0.1}};
  CHECK_THROWS_AS(document.savePmi(withTolerance), std::invalid_argument);
  // Against a face that is not at 45 degrees to it.
  const Json front = faceWhere(document, [](const kernel::Solid&, std::uint32_t, const kernel::FaceGeometry& g) {
    return g.kind == kernel::FaceGeometry::Kind::Plane && std::abs(std::abs(g.direction[1]) - 1.0) < 1e-12;
  });
  CHECK_THROWS_AS(lay(document, {{"type", "chamfer"}, {"method", "chamfer"}, {"refs", Json::array({chamferFace(document), front})}}), std::invalid_argument);
  CHECK_THROWS_AS(lay(document, {{"type", "chamfer"}, {"method", "chamfer"}, {"refs", Json::array({faceRef("extrude:2:start")})}}), std::invalid_argument);

  Json chamfer = document.features()[2].params;
  chamfer["distance"] = 3.0;
  document.update(3, chamfer);
  CHECK_THAT(valueOf(listedOf(document), "Chamfer (1)"), WithinAbs(3.0, 1e-7));
  const auto reopened = Document::load(document.save());
  CHECK(reopened.pmi()[0] == document.pmi()[0]);
  CHECK_THAT(valueOf(listedOf(reopened), "Chamfer (1)"), WithinAbs(3.0, 1e-7));
}

TEST_CASE("a thickness PMI measures between two objects without extension lines and follows the model") {
  Document document = block();
  const Json laid = lay(document, {{"type", "thickness"}, {"method", "thickness"}, {"refs", Json::array({faceRef("extrude:2:start"), faceRef("extrude:2:end")})}});
  CHECK_THAT(laid["value"].get<double>(), WithinAbs(height, 1e-9));
  CHECK(laid["laid"]["extensionLines"].empty());
  CHECK(laid["laid"]["arrows"].size() == 2);
  Json kept = keptOf(laid, "Thickness (1)");
  kept.erase("value");
  document.savePmi(kept);
  Json extrude = document.features()[1].params;
  extrude["end"] = 30.0;
  document.update(2, extrude);
  CHECK_THAT(valueOf(listedOf(document), "Thickness (1)"), WithinAbs(30.0, 1e-9));
  CHECK_THROWS_AS(lay(document, {{"type", "thickness"}, {"method", "thickness"}, {"refs", Json::array({faceRef("extrude:2:start"), faceRef("extrude:2:side:11")})}}), std::invalid_argument);
}

TEST_CASE("an arc length PMI is on an arc, the arc symbol over its value, and follows the arc") {
  Document document = block();
  const Json vertical = edgeWhere(document, [](const kernel::EdgeGeometry& g) {
    return g.kind == kernel::EdgeGeometry::Kind::Line && std::abs(g.start[0] - width) < 1e-9 && std::abs(g.start[1]) < 1e-9 && std::abs(g.end[0] - g.start[0]) < 1e-9 && std::abs(g.end[1] - g.start[1]) < 1e-9;
  });
  document.add("edgeBlend", {{"edges", {vertical["name"]}}, {"radius", 5.0}});
  const auto topArc = [&] {
    return edgeWhere(document, [](const kernel::EdgeGeometry& g) { return g.kind == kernel::EdgeGeometry::Kind::Circle && std::abs(g.point[2] - height) < 1e-9; });
  };
  const Json laid = lay(document, {{"type", "arcLength"}, {"method", "arcLength"}, {"refs", Json::array({topArc()})}});
  CHECK_THAT(laid["value"].get<double>(), WithinAbs(5.0 * pi / 2.0, 1e-7));
  CHECK(laid["laid"].contains("symbolArc"));
  CHECK_THAT(std::abs(laid["plane"]["normal"][2].get<double>()), WithinAbs(1.0, 1e-12));
  Json kept = keptOf(laid, "Arc Length (1)");
  kept.erase("value");
  document.savePmi(kept);
  Json blend = document.features()[2].params;
  blend["radius"] = 4.0;
  document.update(3, blend);
  CHECK_THAT(valueOf(listedOf(document), "Arc Length (1)"), WithinAbs(2.0 * pi, 1e-7));
  // A whole circle has no arc length.
  Document cylinder = blockAndCylinder();
  const Json circle = edgeWhere(cylinder, [](const kernel::EdgeGeometry& g) { return g.kind == kernel::EdgeGeometry::Kind::Circle; });
  CHECK_THROWS_AS(lay(cylinder, {{"type", "arcLength"}, {"method", "arcLength"}, {"refs", Json::array({circle})}}), std::invalid_argument);
}

TEST_CASE("an ordinate PMI locates an object from its origin along an axis of its plane, a hole by its centre") {
  Document document = block();
  document.add("cylinder", {{"diameter", 8.0}, {"height", 5.0}, {"point", {12.0, 5.0, 30.0}}});
  const Json side = faceWhere(document, [](const kernel::Solid& solid, std::uint32_t id, const kernel::FaceGeometry& g) {
    return g.kind == kernel::FaceGeometry::Kind::Plane && std::abs(std::abs(g.direction[0]) - 1.0) < 1e-12 && std::abs(solid.faceCentroid(id)[0]) < 1e-9;
  });
  const Json plane = {{"origin", {0.0, 0.0, 0.0}}, {"normal", {0.0, -1.0, 0.0}}, {"xAxis", {1.0, 0.0, 0.0}}};
  const Json request = {{"type", "ordinate"}, {"method", "horizontal"}, {"plane", plane}, {"refs", Json::array({side, cylinderFace(document)})}};
  const Json laid = lay(document, request);
  CHECK_THAT(laid["value"].get<double>(), WithinAbs(12.0, 1e-9));
  CHECK(laid["laid"]["measuredText"] == "12");
  CHECK(laid["laid"]["arrows"].empty());
  CHECK(laid["laid"]["extensionLines"].size() == 1);
  Json vertical = request;
  vertical["method"] = "vertical";
  CHECK_THAT(lay(document, vertical)["value"].get<double>(), WithinAbs(15.0, 1e-9));
  Json kept = keptOf(laid, "Ordinate (1)");
  kept.erase("value");
  document.savePmi(kept);
  document.update(3, {{"diameter", 8.0}, {"height", 5.0}, {"point", {20.0, 5.0, 30.0}}});
  CHECK_THAT(valueOf(listedOf(document), "Ordinate (1)"), WithinAbs(20.0, 1e-9));
  Json wrong = request;
  wrong["method"] = "inferred";
  CHECK_THROWS_AS(lay(document, wrong), std::invalid_argument);
}

TEST_CASE("a hole callout reads the hole and its thread, on the plane where it opens, and follows the hole") {
  Document document = block();
  document.add("sketch", points(faceRef("extrude:2:end"), {{20.0, 12.5}}));
  document.add("hole", {{"type", "threaded"}, {"sketch", 3}, {"size", "M8"}, {"depthLimit", "throughBody"}});
  const Json request = {{"type", "holeCallout"}, {"refs", Json::array({faceRef("hole:4:1:wall")})}};
  const Json laid = lay(document, request);
  INFO(laid.dump());
  REQUIRE(laid["laid"]["lines"].size() >= 1);
  CHECK(laid["laid"]["lines"][0] == "M8 THRU");
  CHECK_THAT(laid["plane"]["normal"][2].get<double>(), WithinAbs(1.0, 1e-12));
  CHECK_THAT(laid["plane"]["origin"][2].get<double>(), WithinAbs(height, 1e-9));
  CHECK_FALSE(laid["laid"]["items"].empty());
  // The leader ends on the circle the hole opens with.
  const auto end = inModel(laid, laid["laid"]["end"]);
  CHECK(std::hypot(end[0] - 20.0, end[1] - 12.5) > 3.0);
  CHECK(std::hypot(end[0] - 20.0, end[1] - 12.5) < 4.5);
  Json kept = keptOf(laid, "Hole Callout (1)");
  document.savePmi(kept);
  CHECK(Document::load(document.save()).pmi()[0] == document.pmi()[0]);
  Json hole = document.features()[3].params;
  hole["size"] = "M10";
  document.update(4, hole);
  const Json listed = listedOf(document);
  REQUIRE_FALSE(listed[0].contains("error"));
  CHECK(listed[0]["laid"]["lines"][0] == "M10 THRU");
  CHECK_THROWS_AS(lay(document, {{"type", "holeCallout"}, {"refs", Json::array({faceRef("extrude:2:start")})}}), std::invalid_argument);
}

TEST_CASE("a model view added from the work view shows the PMI the work view shows, in one step of undo") {
  Document document = block();
  document.savePmi(heightPmi(document));
  Json other = heightPmi(document);
  other["name"] = "Linear 2";
  other["views"] = Json::array({"Front"});
  document.savePmi(other);
  const Json view = {{"name", "View 1"}, {"orientation", {0.0, 0.0, 0.0, 1.0}}, {"centre", {0.0, 0.0, 0.0}}, {"half", 50.0}};
  document.saveView(view, "Trimetric");
  CHECK(document.namedViews().size() == 1);
  CHECK(document.pmi()[0]["views"] == Json::array({"Trimetric", "View 1"}));
  CHECK(document.pmi()[1]["views"] == Json::array({"Front"}));
  const auto reopened = Document::load(document.save());
  CHECK(reopened.pmi()[0]["views"] == Json::array({"Trimetric", "View 1"}));
  document.undo();
  CHECK(document.namedViews().empty());
  CHECK(document.pmi()[0]["views"] == Json::array({"Trimetric"}));
}
