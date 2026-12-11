// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <numbers>
#include <set>
#include <stdexcept>
#include <string>
#include <vector>

#include <catch2/catch_test_macros.hpp>
#include <catch2/matchers/catch_matchers_floating_point.hpp>

#include "model/document.hpp"

using Catch::Matchers::WithinAbs;
using Catch::Matchers::WithinRel;
using model::Document;
using model::Json;

namespace {

constexpr double width = 40.0;
constexpr double depth = 25.0;
constexpr double height = 20.0;
constexpr double pi = std::numbers::pi;

// A fully constrained width x depth rectangle with a corner at the origin:
// points 1 to 4, lines 11 (bottom), 12 (right), 13 (top), 14 (left).
Json rectangle(Json plane, double w = width, double d = depth) {
  return {{"plane", std::move(plane)},
          {"entities",
           {{{"id", 1}, {"type", "point"}, {"x", 0.0}, {"y", 0.0}},
            {{"id", 2}, {"type", "point"}, {"x", w}, {"y", 0.0}},
            {{"id", 3}, {"type", "point"}, {"x", w}, {"y", d}},
            {{"id", 4}, {"type", "point"}, {"x", 0.0}, {"y", d}},
            {{"id", 11}, {"type", "line"}, {"p1", 1}, {"p2", 2}},
            {{"id", 12}, {"type", "line"}, {"p1", 2}, {"p2", 3}},
            {{"id", 13}, {"type", "line"}, {"p1", 3}, {"p2", 4}},
            {{"id", 14}, {"type", "line"}, {"p1", 4}, {"p2", 1}}}},
          {"constraints",
           {{{"id", 1}, {"type", "horizontal"}, {"refs", {11}}},
            {{"id", 2}, {"type", "horizontal"}, {"refs", {13}}},
            {{"id", 3}, {"type", "vertical"}, {"refs", {12}}},
            {{"id", 4}, {"type", "vertical"}, {"refs", {14}}},
            {{"id", 5}, {"type", "coincident"}, {"refs", {1, 0}}},
            {{"id", 6}, {"type", "length"}, {"refs", {11}}, {"value", w}},
            {{"id", 7}, {"type", "length"}, {"refs", {12}}, {"value", d}}}}};
}

const Json xy = {{"type", "datum"}, {"name", "XY"}};
const Json top = {{"type", "face"}, {"name", "extrude:2:end"}};
const std::string topRightEdge = "edge(extrude:2:end|extrude:2:side:12)";

Json circleAt(Json plane, double x, double y, double radius) {
  return {{"plane", std::move(plane)},
          {"entities",
           {{{"id", 1}, {"type", "point"}, {"x", x}, {"y", y}}, {{"id", 10}, {"type", "circle"}, {"center", 1}, {"radius", radius}}}},
          {"constraints", Json::array()}};
}

// An unconstrained rectangle from (x0, y0) to (x1, y1): points 1 to 4, lines
// 11 (bottom), 12 (right), 13 (top), 14 (left).
Json box(Json plane, double x0, double y0, double x1, double y1) {
  return {{"plane", std::move(plane)},
          {"entities",
           {{{"id", 1}, {"type", "point"}, {"x", x0}, {"y", y0}},
            {{"id", 2}, {"type", "point"}, {"x", x1}, {"y", y0}},
            {{"id", 3}, {"type", "point"}, {"x", x1}, {"y", y1}},
            {{"id", 4}, {"type", "point"}, {"x", x0}, {"y", y1}},
            {{"id", 11}, {"type", "line"}, {"p1", 1}, {"p2", 2}},
            {{"id", 12}, {"type", "line"}, {"p1", 2}, {"p2", 3}},
            {{"id", 13}, {"type", "line"}, {"p1", 3}, {"p2", 4}},
            {{"id", 14}, {"type", "line"}, {"p1", 4}, {"p2", 1}}}},
          {"constraints", Json::array()}};
}

Json pointsAt(Json plane, std::vector<std::array<double, 2>> places) {
  Json entities = Json::array();
  for (std::size_t k = 0; k < places.size(); ++k) {
    entities.push_back({{"id", k + 1}, {"type", "point"}, {"x", places[k][0]}, {"y", places[k][1]}});
  }
  return {{"plane", std::move(plane)}, {"entities", std::move(entities)}, {"constraints", Json::array()}};
}

// Sketch 1 on XY and extrusion 2: a width x depth x height block.
Document block() {
  Document document;
  document.add("sketch", rectangle(xy));
  document.add("extrude", {{"sketch", 1}, {"end", height}, {"boolean", "new"}});
  return document;
}

double volume(const Document& document) { return document.solid()->stats().volume; }

double removedByBlend(double radius, double length) { return radius * radius * (1.0 - pi / 4.0) * length; }

std::array<double, 3> faceCentre(const Document& document, const std::string& name) {
  const auto face = document.solid()->faceByName(name);
  REQUIRE(face.has_value());
  return document.solid()->faceCentroid(face.value_or(0));
}

std::string errorOf(const Document& document, std::size_t index) {
  return document.state()["features"][index]["error"].get<std::string>();
}

// What a refused change says, or nothing if it was accepted.
template <typename Change>
std::string refusal(Change&& change) {
  try {
    change();
  } catch (const std::exception& error) {
    return error.what();
  }
  return "";
}

bool hasFace(const Document& document, const std::string& name) {
  const auto names = document.solid()->faceNames();
  return std::find(names.begin(), names.end(), name) != names.end();
}

}  // namespace

TEST_CASE("a rectangle sketched on a datum plane and extruded is a block whose faces are named after the sketch") {
  const auto document = block();
  const auto stats = document.solid()->stats();
  CHECK(stats.valid);
  CHECK(stats.faces == 6);
  CHECK_THAT(stats.volume, WithinRel(width * depth * height, 1e-9));
  for (const char* name : {"extrude:2:side:11", "extrude:2:side:12", "extrude:2:side:13", "extrude:2:side:14",
                           "extrude:2:start", "extrude:2:end"}) {
    CHECK(hasFace(document, name));
  }
  const auto state = document.state();
  CHECK(state["features"][0]["info"]["dof"] == 0);
  CHECK(state["features"][0]["info"]["solved"] == true);
}

TEST_CASE("a circle sketched on a face of the part and subtracted makes a pocket") {
  auto document = block();
  document.add("sketch", circleAt(top, 20.0, 12.0, 5.0));
  document.add("extrude", {{"sketch", 3}, {"start", 0.0}, {"end", -8.0}, {"boolean", "subtract"}});
  const auto stats = document.solid()->stats();
  CHECK(stats.valid);
  CHECK(stats.faces == 8);
  CHECK_THAT(stats.volume, WithinRel(width * depth * height - pi * 25.0 * 8.0, 1e-9));
  CHECK(hasFace(document, "extrude:4:side:10"));
  CHECK(hasFace(document, "extrude:2:end"));
}

TEST_CASE("a subtraction through all leaves the body on the side it points to") {
  auto document = block();
  document.add("sketch", circleAt(top, 20.0, 12.0, 5.0));
  document.add("extrude", {{"sketch", 3}, {"end", -1.0}, {"throughAll", true}, {"boolean", "subtract"}});
  CHECK(document.solid()->stats().valid);
  CHECK_THAT(volume(document), WithinRel(width * depth * height - pi * 25.0 * height, 1e-9));
  // Pointing away from the body, there is nothing to go through.
  const auto refused =
      refusal([&] { document.update(4, {{"sketch", 3}, {"end", 1.0}, {"throughAll", true}, {"boolean", "subtract"}}); });
  CHECK(refused.find("other side of the sketch plane") != std::string::npos);
  CHECK_THAT(volume(document), WithinRel(width * depth * height - pi * 25.0 * height, 1e-9));
}

TEST_CASE("a loop drawn inside another is a hole of the same extrusion") {
  Document document;
  auto sketch = rectangle(xy);
  sketch["entities"].push_back({{"id", 5}, {"type", "point"}, {"x", 20.0}, {"y", 12.0}});
  sketch["entities"].push_back({{"id", 20}, {"type", "circle"}, {"center", 5}, {"radius", 4.0}});
  document.add("sketch", sketch);
  document.add("extrude", {{"sketch", 1}, {"end", height}});
  CHECK(document.solid()->stats().faces == 7);
  CHECK_THAT(volume(document), WithinRel((width * depth - pi * 16.0) * height, 1e-9));
}

TEST_CASE("an edge blend follows its edge when a dimension of the sketch changes") {
  auto document = block();
  document.add("edgeBlend", {{"edges", {topRightEdge}}, {"radius", 3.0}});
  CHECK_THAT(volume(document), WithinRel(width * depth * height - removedByBlend(3.0, depth), 1e-9));

  document.update(1, rectangle(xy, 55.0, 35.0));
  CHECK(document.solid()->stats().valid);
  CHECK_THAT(volume(document), WithinRel(55.0 * 35.0 * height - removedByBlend(3.0, 35.0), 1e-9));
  CHECK(document.state()["features"][2]["error"] == "");
}

TEST_CASE("edges selected by id are stored by name") {
  auto document = block();
  const auto edge = document.solid()->edgeByName(topRightEdge);
  REQUIRE(edge.has_value());
  document.add("chamfer", {{"edgeIds", {edge.value_or(0)}}, {"distance", 2.0}});
  const auto params = document.state()["features"][2]["params"];
  CHECK(!params.contains("edgeIds"));
  CHECK(params["edges"] == Json::array({topRightEdge}));
  CHECK_THAT(volume(document), WithinRel(width * depth * height - 2.0 * depth, 1e-9));
}

TEST_CASE("a hole is drilled through the part at each free point of its sketch") {
  auto document = block();
  document.add("sketch", {{"plane", top},
                          {"entities",
                           {{{"id", 1}, {"type", "point"}, {"x", 10.0}, {"y", 10.0}},
                            {{"id", 2}, {"type", "point"}, {"x", 30.0}, {"y", 10.0}}}},
                          {"constraints", Json::array()}});
  document.add("hole", {{"sketch", 3}, {"diameter", 6.0}, {"depthType", "through"}});
  CHECK(document.solid()->stats().valid);
  CHECK_THAT(volume(document), WithinRel(width * depth * height - 2.0 * pi * 9.0 * height, 1e-9));
  CHECK(hasFace(document, "hole:4:1:wall"));

  document.update(4, {{"sketch", 3}, {"diameter", 6.0}, {"depthType", "value"}, {"depth", 5.0}});
  CHECK_THAT(volume(document), WithinRel(width * depth * height - 2.0 * pi * 9.0 * 5.0, 1e-9));
  CHECK(hasFace(document, "hole:4:2:end"));
}

TEST_CASE("a plane given as a face id resolves to its name and an outward frame") {
  const auto document = block();
  const auto face = document.solid()->faceByName("extrude:2:end");
  REQUIRE(face.has_value());
  const auto resolved = document.resolvePlane({{"type", "face"}, {"id", face.value_or(0)}});
  CHECK(resolved["plane"] == top);
  CHECK(resolved["frame"]["normal"] == Json::array({0.0, 0.0, 1.0}));
  CHECK(resolved["frame"]["origin"] == Json::array({0.0, 0.0, height}));
  CHECK(resolved["frame"]["x"] == Json::array({1.0, 0.0, 0.0}));
}

TEST_CASE("changes can be undone and redone, and a saved part reopens identical") {
  auto document = block();
  document.add("edgeBlend", {{"edges", {topRightEdge}}, {"radius", 3.0}});
  const double blended = volume(document);
  const auto saved = document.save();

  document.undo();
  CHECK_THAT(volume(document), WithinRel(width * depth * height, 1e-9));
  CHECK(document.canRedo());
  document.redo();
  CHECK_THAT(volume(document), WithinRel(blended, 1e-12));

  const auto reopened = Document::load(saved);
  CHECK_THAT(volume(reopened), WithinRel(blended, 1e-12));
  CHECK(reopened.state()["features"] == document.state()["features"]);
  CHECK_THROWS_AS(Document::load("{}"), std::invalid_argument);
}

TEST_CASE("a suppressed feature is skipped and comes back unchanged") {
  auto document = block();
  document.add("edgeBlend", {{"edges", {topRightEdge}}, {"radius", 3.0}});
  document.setSuppressed(3, true);
  CHECK(document.solid()->stats().faces == 6);
  document.setSuppressed(3, false);
  CHECK(document.solid()->stats().faces == 7);
}

TEST_CASE("a preview shows the result of a feature without adding it") {
  auto document = block();
  document.add("sketch", circleAt(top, 20.0, 12.0, 5.0));
  const auto preview = document.preview(0, "extrude", {{"sketch", 3}, {"end", -8.0}, {"boolean", "subtract"}});
  CHECK(preview.front().solid.stats().volume < width * depth * height);
  CHECK(document.state()["features"].size() == 3);
  CHECK_THAT(volume(document), WithinRel(width * depth * height, 1e-9));

  const auto taller = document.preview(2, "extrude", {{"sketch", 1}, {"end", 50.0}, {"boolean", "new"}});
  CHECK_THAT(taller.front().solid.stats().volume, WithinRel(width * depth * 50.0, 1e-9));
  CHECK_THROWS_AS(document.preview(0, "extrude", {{"sketch", 99}, {"end", 5.0}}), std::runtime_error);
}

TEST_CASE("a feature that cannot be built is refused and the document is left as it was") {
  Document document;
  auto open = rectangle(xy);
  open["entities"].erase(7);
  open["constraints"] = Json::array();
  document.add("sketch", open);
  CHECK_THROWS_AS(document.add("extrude", {{"sketch", 1}, {"end", 10.0}, {"boolean", "unite"}}), std::runtime_error);
  CHECK(document.state()["features"].size() == 1);
  CHECK(!document.canRedo());

  auto solid = block();
  CHECK_THROWS_AS(solid.add("edgeBlend", {{"edges", {topRightEdge}}, {"radius", 500.0}}), std::runtime_error);
  CHECK_THROWS_AS(solid.update(2, {{"sketch", 1}, {"end", 0.0}}), std::runtime_error);
  CHECK_THAT(volume(solid), WithinRel(width * depth * height, 1e-9));
}

TEST_CASE("features that lose what they were built on are marked, and recover when it returns") {
  auto document = block();
  document.add("sketch", circleAt(top, 20.0, 12.0, 5.0));
  document.add("extrude", {{"sketch", 3}, {"end", -8.0}, {"boolean", "subtract"}});

  document.setSuppressed(2, true);
  auto features = document.state()["features"];
  CHECK(document.solid() == nullptr);
  CHECK(features[2]["error"].get<std::string>().find("no longer exists") != std::string::npos);
  CHECK(features[3]["error"] != "");

  document.setSuppressed(2, false);
  features = document.state()["features"];
  CHECK(features[2]["error"] == "");
  CHECK(document.solid()->stats().faces == 8);
}

TEST_CASE("a sketch whose constraints conflict is kept, marked, and still usable as drawn") {
  Document document;
  auto sketch = rectangle(xy);
  sketch["constraints"].push_back({{"id", 8}, {"type", "length"}, {"refs", {13}}, {"value", 99.0}});
  document.add("sketch", sketch);
  const auto feature = document.state()["features"][0];
  CHECK(feature["error"] != "");
  CHECK(feature["info"]["solved"] == false);
  CHECK(!feature["info"]["failed"].empty());
  document.add("extrude", {{"sketch", 1}, {"end", height}});
  CHECK_THAT(volume(document), WithinRel(width * depth * height, 1e-9));
}

TEST_CASE("a blend on one of several edges between the same faces is lost, not moved, when their number changes") {
  // A 100 x 40 x 20 block, two notches (extrusions 4 and
  // 6) cutting the top front edge in three, a blend on the middle piece.
  Document document;
  document.add("sketch", rectangle(xy, 100.0, 40.0));
  document.add("extrude", {{"sketch", 1}, {"end", 20.0}, {"boolean", "new"}});
  document.add("sketch", box(top, 20.0, -5.0, 30.0, 10.0));
  document.add("extrude", {{"sketch", 3}, {"start", 0.0}, {"end", -5.0}, {"boolean", "subtract"}});
  document.add("sketch", box(top, 60.0, -5.0, 70.0, 10.0));
  document.add("extrude", {{"sketch", 5}, {"start", 0.0}, {"end", -5.0}, {"boolean", "subtract"}});
  const double notched = 100.0 * 40.0 * 20.0 - 2.0 * 10.0 * 10.0 * 5.0;
  REQUIRE_THAT(volume(document), WithinRel(notched, 1e-9));

  const std::string between = "edge(extrude:2:end|extrude:2:side:11)";
  const std::string middle = between + "[extrude:4:side:12][extrude:6:side:14]";
  const auto names = document.solid()->edgeNames();
  CHECK(std::set<std::string>(names.begin(), names.end()).size() == names.size());
  for (const auto& name : names) {
    INFO(name);
    CHECK(name.find('#') == std::string::npos);
  }
  CHECK(!document.solid()->edgeByName(between).has_value());
  const auto lengthOf = [&](const std::string& name) {
    const auto edge = document.solid()->edgeByName(name);
    REQUIRE(edge.has_value());
    return document.solid()->edgeLength(edge.value_or(0));
  };
  CHECK_THAT(lengthOf(middle), WithinRel(30.0, 1e-9));
  CHECK_THAT(lengthOf(between + "[extrude:2:side:14][extrude:4:side:14]"), WithinRel(20.0, 1e-9));
  CHECK_THAT(lengthOf(between + "[extrude:2:side:12][extrude:6:side:12]"), WithinRel(30.0, 1e-9));

  document.add("edgeBlend", {{"edges", {middle}}, {"radius", 3.0}});
  CHECK_THAT(volume(document), WithinRel(notched - removedByBlend(3.0, 30.0), 1e-9));

  // The blend follows its edge through a change of dimension.
  document.update(3, box(top, 22.0, -5.0, 34.0, 10.0));
  CHECK(errorOf(document, 6) == "");
  CHECK_THAT(volume(document), WithinRel(notched - 2.0 * 10.0 * 5.0 - removedByBlend(3.0, 26.0), 1e-9));
  document.undo();

  // Without the first notch the middle piece no longer exists: the blend
  // fails instead of moving to the piece on the right.
  document.setSuppressed(4, true);
  CHECK(errorOf(document, 6).find("no longer exists") != std::string::npos);
  CHECK_THAT(volume(document), WithinRel(100.0 * 40.0 * 20.0 - 10.0 * 10.0 * 5.0, 1e-9));

  document.setSuppressed(4, false);
  CHECK(errorOf(document, 6) == "");
  CHECK_THAT(volume(document), WithinRel(notched - removedByBlend(3.0, 30.0), 1e-9));
}

TEST_CASE("the pieces a face is cut into are named by what surrounds each") {
  auto document = block();
  // A slot across the whole depth of the top face.
  document.add("sketch", box(top, 10.0, -5.0, 20.0, 30.0));
  document.add("extrude", {{"sketch", 3}, {"start", 0.0}, {"end", -5.0}, {"boolean", "subtract"}});
  CHECK_THAT(volume(document), WithinRel(width * depth * height - 10.0 * depth * 5.0, 1e-9));
  CHECK(!hasFace(document, "extrude:2:end"));
  const auto left = faceCentre(document, "extrude:2:end;(extrude:2:side:14|extrude:4:side:14)");
  const auto right = faceCentre(document, "extrude:2:end;(extrude:2:side:12|extrude:4:side:12)");
  CHECK_THAT(left[0], WithinRel(5.0, 1e-9));
  CHECK_THAT(right[0], WithinRel(30.0, 1e-9));
  for (const auto& name : document.solid()->faceNames()) {
    INFO(name);
    CHECK(name.find('#') == std::string::npos);
  }

  // Each piece keeps its name when the slot moves.
  document.update(3, box(top, 24.0, -5.0, 30.0, 30.0));
  CHECK_THAT(faceCentre(document, "extrude:2:end;(extrude:2:side:14|extrude:4:side:14)")[0], WithinRel(12.0, 1e-9));
  CHECK_THAT(faceCentre(document, "extrude:2:end;(extrude:2:side:12|extrude:4:side:12)")[0], WithinRel(35.0, 1e-9));
}

TEST_CASE("a sketch stays editable after a later feature cut or consumed the face it was drawn on") {
  auto document = block();
  document.add("sketch", box(top, 10.0, -5.0, 20.0, 30.0));
  document.add("extrude", {{"sketch", 3}, {"start", 0.0}, {"end", -5.0}, {"boolean", "subtract"}});
  // Cut in two, the face is still one plane: its pieces give it.
  const auto before = document.resolvePlane(top, 3);
  CHECK(document.resolvePlane(top)["frame"] == before["frame"]);
  CHECK(before["plane"] == top);
  CHECK(before["frame"]["origin"] == Json::array({0.0, 0.0, height}));
  CHECK(before["frame"]["normal"] == Json::array({0.0, 0.0, 1.0}));
  CHECK_THROWS_AS(document.resolvePlane(top, 99), std::invalid_argument);

  // A sketch covering the whole face, united: the face is buried.
  auto raised = block();
  raised.add("sketch", box(top, 0.0, 0.0, width, depth));
  raised.add("extrude", {{"sketch", 3}, {"end", 5.0}, {"boolean", "unite"}});
  CHECK_THAT(volume(raised), WithinRel(width * depth * (height + 5.0), 1e-9));
  CHECK(!hasFace(raised, "extrude:2:end"));
  CHECK(raised.resolvePlane(top, 3)["frame"]["origin"] == Json::array({0.0, 0.0, height}));

  // Replaying either part marks no feature.
  for (const Document* part : {&document, &raised}) {
    const auto reopened = Document::load(part->save());
    const auto state = reopened.state();
    for (const auto& feature : state["features"]) {
      CHECK(feature["error"] == "");
    }
    CHECK_THAT(volume(reopened), WithinRel(volume(*part), 1e-12));
  }
}

TEST_CASE("a union merges the faces of the new material with the faces of the body they continue") {
  // A boss as wide and as high as the block, continuing it along x.
  auto flush = block();
  flush.add("sketch", box(xy, width, 0.0, width + 20.0, depth));
  flush.add("extrude", {{"sketch", 3}, {"end", height}, {"boolean", "unite"}});
  auto stats = flush.solid()->stats();
  CHECK(stats.valid);
  CHECK(stats.faces == 6);
  CHECK(stats.edges == 12);
  CHECK(stats.vertices == 8);
  CHECK_THAT(stats.volume, WithinRel((width + 20.0) * depth * height, 1e-9));
  // The merged faces keep the names they had in the body.
  CHECK_THAT(faceCentre(flush, "extrude:2:end")[0], WithinRel((width + 20.0) / 2.0, 1e-9));
  CHECK_THAT(faceCentre(flush, "extrude:2:side:11")[0], WithinRel((width + 20.0) / 2.0, 1e-9));
  CHECK_THAT(faceCentre(flush, "extrude:4:side:12")[0], WithinRel(width + 20.0, 1e-9));
  CHECK(!hasFace(flush, "extrude:4:end"));
  // A blend on the lengthened edge runs its whole length.
  flush.add("edgeBlend", {{"edges", {"edge(extrude:2:end|extrude:2:side:11)"}}, {"radius", 3.0}});
  CHECK_THAT(volume(flush), WithinRel((width + 20.0) * depth * height - removedByBlend(3.0, width + 20.0), 1e-9));

  // A narrower boss: top and bottom merge, the side it sits on is cut in two.
  auto narrow = block();
  narrow.add("sketch", box(xy, width, 5.0, width + 20.0, 15.0));
  narrow.add("extrude", {{"sketch", 3}, {"end", height}, {"boolean", "unite"}});
  stats = narrow.solid()->stats();
  CHECK(stats.valid);
  CHECK(stats.faces == 10);
  CHECK_THAT(stats.volume, WithinRel(width * depth * height + 20.0 * 10.0 * height, 1e-9));
  CHECK_THAT(narrow.solid()->stats().area, WithinRel(2.0 * (width * depth + 200.0) + 2.0 * (width + depth + 20.0) * height, 1e-9));
  CHECK(hasFace(narrow, "extrude:2:end"));
  CHECK(!hasFace(narrow, "extrude:4:end"));
  CHECK_THAT(faceCentre(narrow, "extrude:2:side:12;(extrude:2:side:11|extrude:4:side:11)")[1], WithinRel(2.5, 1e-9));
  CHECK_THAT(faceCentre(narrow, "extrude:2:side:12;(extrude:2:side:13|extrude:4:side:13)")[1], WithinRel(20.0, 1e-9));

  // A boss standing on the top face merges nothing.
  auto standing = block();
  standing.add("sketch", box(top, 10.0, 5.0, 20.0, 15.0));
  standing.add("extrude", {{"sketch", 3}, {"end", 4.0}, {"boolean", "unite"}});
  CHECK(standing.solid()->stats().faces == 11);
  CHECK_THAT(volume(standing), WithinRel(width * depth * height + 400.0, 1e-9));
}

TEST_CASE("a hole located on a datum plane goes into the body, or where it is told to") {
  auto document = block();
  document.add("sketch", pointsAt(xy, {{10.0, 10.0}}));
  // The body is above the XY plane, on the side of its normal.
  document.add("hole", {{"sketch", 3}, {"diameter", 6.0}, {"depthType", "through"}});
  CHECK(document.solid()->stats().valid);
  CHECK(document.solid()->stats().faces == 7);
  CHECK_THAT(volume(document), WithinRel(width * depth * height - pi * 9.0 * height, 1e-9));

  document.update(4, {{"sketch", 3}, {"diameter", 6.0}, {"depthType", "value"}, {"depth", 5.0}});
  CHECK_THAT(volume(document), WithinRel(width * depth * height - pi * 9.0 * 5.0, 1e-9));
  CHECK_THAT(faceCentre(document, "hole:4:1:end")[2], WithinAbs(5.0, 1e-9));

  document.update(4, {{"sketch", 3}, {"diameter", 6.0}, {"depthType", "value"}, {"depth", 5.0}, {"direction", 1}});
  CHECK_THAT(volume(document), WithinRel(width * depth * height - pi * 9.0 * 5.0, 1e-9));

  for (const char* depthType : {"through", "value"}) {
    const auto away = refusal([&] {
      document.update(4, {{"sketch", 3}, {"diameter", 6.0}, {"depthType", depthType}, {"depth", 5.0}, {"direction", -1}});
    });
    CHECK(away.find("nothing would be drilled") != std::string::npos);
  }
  CHECK_THAT(volume(document), WithinRel(width * depth * height - pi * 9.0 * 5.0, 1e-9));

  // From a face, the same default goes against the normal, and can be reversed
  // only into a refusal.
  auto faced = block();
  faced.add("sketch", pointsAt(top, {{10.0, 10.0}}));
  faced.add("hole", {{"sketch", 3}, {"diameter", 6.0}, {"depthType", "value"}, {"depth", 5.0}});
  CHECK_THAT(faceCentre(faced, "hole:4:1:end")[2], WithinAbs(height - 5.0, 1e-9));
  CHECK_THROWS_AS(faced.update(4, {{"sketch", 3}, {"diameter", 6.0}, {"depthType", "through"}, {"direction", 1}}),
                  std::runtime_error);
}

TEST_CASE("a hole drilled from a side face goes into the body horizontally") {
  auto document = block();
  // The front face: x along world X, y up, seen from outside.
  const Json front = {{"type", "face"}, {"name", "extrude:2:side:11"}};
  const auto frame = document.resolvePlane(front)["frame"];
  CHECK(frame["x"] == Json::array({1.0, 0.0, 0.0}));
  CHECK(frame["y"] == Json::array({0.0, 0.0, 1.0}));
  CHECK(frame["normal"] == Json::array({0.0, -1.0, 0.0}));
  document.add("sketch", pointsAt(front, {{30.0, 15.0}}));
  document.add("hole", {{"sketch", 3}, {"diameter", 6.0}, {"depthType", "value"}, {"depth", 7.0}});
  CHECK_THAT(volume(document), WithinRel(width * depth * height - pi * 9.0 * 7.0, 1e-9));
  const auto floor = faceCentre(document, "hole:4:1:end");
  CHECK_THAT(floor[0], WithinAbs(30.0, 1e-9));
  CHECK_THAT(floor[1], WithinAbs(7.0, 1e-9));
  CHECK_THAT(floor[2], WithinAbs(15.0, 1e-9));
  document.update(4, {{"sketch", 3}, {"diameter", 6.0}, {"depthType", "through"}});
  CHECK_THAT(volume(document), WithinRel(width * depth * height - pi * 9.0 * depth, 1e-9));
}

TEST_CASE("only entities that nothing but position tells apart get a positional name") {
  // A round pocket wider than a 20 x 40 block: the left and right faces cut
  // its wall into a front and a back piece that have the same neighbours.
  Document document;
  document.add("sketch", rectangle(xy, 20.0, 40.0));
  document.add("extrude", {{"sketch", 1}, {"end", height}, {"boolean", "new"}});
  const double radius = 15.0;
  const double half = 10.0;
  document.add("sketch", circleAt(top, half, 20.0, radius));
  document.add("extrude", {{"sketch", 3}, {"start", 0.0}, {"end", -5.0}, {"boolean", "subtract"}});
  const double section = 2.0 * (radius * radius * std::asin(half / radius) + half * std::sqrt(radius * radius - half * half));
  CHECK(document.solid()->stats().valid);
  CHECK_THAT(volume(document), WithinRel(20.0 * 40.0 * height - section * 5.0, 1e-9));

  std::vector<std::string> positional;
  for (const auto& name : document.solid()->faceNames()) {
    if (name.find('#') != std::string::npos) {
      positional.push_back(name);
    }
  }
  std::sort(positional.begin(), positional.end());
  CHECK(positional == std::vector<std::string>{"extrude:4:side:10#1", "extrude:4:side:10#2"});
  CHECK(faceCentre(document, "extrude:4:side:10#1")[1] < 20.0);
  CHECK(faceCentre(document, "extrude:4:side:10#2")[1] > 20.0);
  // The two pieces of the top face differ by the side of the block each keeps.
  CHECK(faceCentre(document, "extrude:2:end;(extrude:2:side:11)")[1] < 5.0);
  CHECK(faceCentre(document, "extrude:2:end;(extrude:2:side:13)")[1] > 35.0);
  const auto edges = document.solid()->edgeNames();
  CHECK(std::set<std::string>(edges.begin(), edges.end()).size() == edges.size());
}

TEST_CASE("a hole, a subtraction or a union that would change nothing is refused in plain words") {
  auto document = block();
  document.add("sketch", pointsAt(top, {{10.0, 10.0}, {200.0, 10.0}}));
  CHECK(refusal([&] { document.add("hole", {{"sketch", 3}, {"diameter", 6.0}, {"depthType", "through"}}); }) ==
        "the hole at point 2 does not meet the body");
  document.update(3, pointsAt(top, {{200.0, 10.0}}));
  CHECK(refusal([&] { document.add("hole", {{"sketch", 3}, {"diameter", 6.0}, {"depthType", "through"}}); })
            .find("not under the points") != std::string::npos);

  document.add("sketch", circleAt(top, 20.0, 12.0, 5.0));
  // Away from the body.
  CHECK(refusal([&] { document.add("extrude", {{"sketch", 4}, {"end", 8.0}, {"boolean", "subtract"}}); })
            .find("nothing would be removed") != std::string::npos);
  // Into the body, where there is nothing to add.
  CHECK(refusal([&] { document.add("extrude", {{"sketch", 4}, {"end", -8.0}, {"boolean", "unite"}}); })
            .find("nothing would be added") != std::string::npos);
  document.add("sketch", circleAt(xy, 200.0, 200.0, 5.0));
  CHECK(refusal([&] { document.add("extrude", {{"sketch", 5}, {"end", 8.0}, {"boolean", "unite"}}); })
            .find("does not touch the body") != std::string::npos);
  CHECK(document.state()["features"].size() == 5);
  CHECK(document.solid()->stats().faces == 6);
  CHECK_THAT(volume(document), WithinRel(width * depth * height, 1e-9));
}

TEST_CASE("a hole told to skip misses drills the points that meet the body and names the others") {
  auto document = block();
  document.add("sketch", pointsAt(top, {{10.0, 10.0}, {200.0, 10.0}, {30.0, 15.0}}));
  document.add("hole", {{"sketch", 3}, {"diameter", 6.0}, {"depthLimit", "throughBody"}, {"skipMisses", true}});
  const auto stats = document.solid()->stats();
  CHECK(stats.valid);
  CHECK_THAT(stats.volume, WithinRel(width * depth * height - 2.0 * pi * 9.0 * height, 1e-9));
  CHECK_THAT(stats.area, WithinRel(2.0 * (width * depth + (width + depth) * height) + 2.0 * (2.0 * pi * 3.0 * height - 2.0 * pi * 9.0), 1e-9));
  CHECK(stats.faces == 8);
  CHECK(stats.edges == 18);
  CHECK(document.state()["features"][3]["info"]["skipped"] == Json::array({"2"}));
  CHECK(faceCentre(document, "hole:4:3:wall")[0] > 25.0);
}

TEST_CASE("through all reaches the far side of a body that lies away from the sketch plane") {
  Document document;
  document.add("sketch", rectangle(xy));
  document.add("extrude", {{"sketch", 1}, {"start", 100.0}, {"end", 120.0}, {"boolean", "new"}});
  document.add("sketch", circleAt(xy, 20.0, 12.0, 5.0));
  document.add("extrude", {{"sketch", 3}, {"end", 1.0}, {"throughAll", true}, {"boolean", "subtract"}});
  const auto stats = document.solid()->stats();
  CHECK(stats.valid);
  CHECK(stats.faces == 7);
  CHECK_THAT(stats.volume, WithinRel(width * depth * 20.0 - pi * 25.0 * 20.0, 1e-9));
  CHECK_THROWS_AS(document.update(4, {{"sketch", 3}, {"end", -1.0}, {"throughAll", true}, {"boolean", "subtract"}}),
                  std::runtime_error);

  document.add("sketch", pointsAt(xy, {{8.0, 8.0}}));
  document.add("hole", {{"sketch", 5}, {"diameter", 4.0}, {"depthType", "through"}});
  CHECK_THAT(volume(document), WithinRel(width * depth * 20.0 - pi * 25.0 * 20.0 - pi * 4.0 * 20.0, 1e-9));
}

TEST_CASE("the engine tells which way an extrusion can be built") {
  auto document = block();
  document.add("sketch", circleAt(top, 20.0, 12.0, 5.0));
  const auto direction = [&](std::uint32_t id, const Json& params) { return document.extrudeDirection(id, params); };

  auto answer = direction(0, {{"sketch", 3}, {"end", 8.0}, {"boolean", "subtract"}});
  CHECK(answer == Json{{"direction", -1}, {"forward", false}, {"backward", true}});
  answer = direction(0, {{"sketch", 3}, {"end", -8.0}, {"boolean", "subtract"}});
  CHECK(answer["direction"] == 1);
  answer = direction(0, {{"sketch", 3}, {"end", -1.0}, {"throughAll", true}, {"boolean", "subtract"}});
  CHECK(answer["direction"] == 1);
  answer = direction(0, {{"sketch", 3}, {"end", -8.0}, {"boolean", "unite"}});
  CHECK(answer == Json{{"direction", -1}, {"forward", false}, {"backward", true}});
  // Across the sketch plane both ways are the same.
  answer = direction(0, {{"sketch", 3}, {"start", -8.0}, {"end", 8.0}, {"boolean", "subtract"}});
  CHECK(answer == Json{{"direction", 0}, {"forward", true}, {"backward", true}});
  CHECK(document.state()["features"].size() == 3);

  document.add("extrude", {{"sketch", 3}, {"end", -8.0}, {"boolean", "subtract"}});
  answer = direction(4, {{"sketch", 3}, {"end", 6.0}, {"boolean", "subtract"}});
  CHECK(answer["direction"] == -1);
  CHECK_THROWS_AS(direction(3, {{"sketch", 3}, {"end", 6.0}}), std::invalid_argument);
  CHECK_THAT(volume(document), WithinRel(width * depth * height - pi * 25.0 * 8.0, 1e-9));
}

TEST_CASE("reversing an extrusion keeps the names of its caps") {
  auto document = block();
  CHECK_THAT(faceCentre(document, "extrude:2:end")[2], WithinAbs(height, 1e-9));
  CHECK_THAT(faceCentre(document, "extrude:2:start")[2], WithinAbs(0.0, 1e-9));
  document.update(2, {{"sketch", 1}, {"end", -height}, {"boolean", "new"}});
  CHECK_THAT(volume(document), WithinRel(width * depth * height, 1e-9));
  CHECK_THAT(faceCentre(document, "extrude:2:end")[2], WithinAbs(-height, 1e-9));
  CHECK_THAT(faceCentre(document, "extrude:2:start")[2], WithinAbs(0.0, 1e-9));

  // The floor of a pocket is the end of its extrusion.
  auto pocket = block();
  pocket.add("sketch", circleAt(top, 20.0, 12.0, 5.0));
  pocket.add("extrude", {{"sketch", 3}, {"start", 0.0}, {"end", -8.0}, {"boolean", "subtract"}});
  CHECK_THAT(faceCentre(pocket, "extrude:4:end")[2], WithinAbs(height - 8.0, 1e-9));
  CHECK(!hasFace(pocket, "extrude:4:start"));
}

TEST_CASE("a sketch with redundant constraints is solved, not in error") {
  Document document;
  auto sketch = rectangle(xy);
  sketch["constraints"].push_back({{"id", 8}, {"type", "perpendicular"}, {"refs", {11, 12}}});
  document.add("sketch", sketch);
  const auto feature = document.state()["features"][0];
  CHECK(feature["error"] == "");
  CHECK(feature["info"]["solved"] == true);
  CHECK(feature["info"]["dof"] == 0);
  CHECK(feature["info"]["failed"].empty());
  CHECK(feature["info"]["redundant"] == Json::array({1, 3, 8}));
  document.add("extrude", {{"sketch", 1}, {"end", height}});
  CHECK_THAT(volume(document), WithinRel(width * depth * height, 1e-9));
}
