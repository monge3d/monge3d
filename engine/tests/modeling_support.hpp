// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

// What the tests of the modelling features share: sketches, lookups and the
// checks every feature must pass.

#include <algorithm>
#include <array>
#include <cmath>
#include <numbers>
#include <stdexcept>
#include <string>
#include <vector>

#include <catch2/catch_test_macros.hpp>
#include <catch2/matchers/catch_matchers_floating_point.hpp>

#include "model/document.hpp"

namespace support {

using Catch::Matchers::WithinAbs;
using Catch::Matchers::WithinRel;
using model::Document;
using model::Json;

constexpr double pi = std::numbers::pi;
constexpr double width = 40.0;
constexpr double depth = 25.0;
constexpr double height = 20.0;
constexpr double blockVolume = width * depth * height;

inline Json datum(const char* name) { return {{"type", "datum"}, {"name", name}}; }
inline Json faceRef(const std::string& name) { return {{"type", "face"}, {"name", name}}; }
inline Json featureRef(std::uint32_t id) { return {{"type", "feature"}, {"id", id}}; }
inline Json point(std::uint32_t id, double x, double y) { return {{"id", id}, {"type", "point"}, {"x", x}, {"y", y}}; }
inline Json line(std::uint32_t id, std::uint32_t p1, std::uint32_t p2) {
  return {{"id", id}, {"type", "line"}, {"p1", p1}, {"p2", p2}};
}

// An unconstrained rectangle from (x0, y0) to (x1, y1): points first to first
// + 3, lines first + 10 (bottom), + 11 (right), + 12 (top), + 13 (left).
inline void addRectangle(Json& sketch, std::uint32_t first, double x0, double y0, double x1, double y1) {
  auto& entities = sketch["entities"];
  entities.push_back(point(first, x0, y0));
  entities.push_back(point(first + 1, x1, y0));
  entities.push_back(point(first + 2, x1, y1));
  entities.push_back(point(first + 3, x0, y1));
  entities.push_back(line(first + 10, first, first + 1));
  entities.push_back(line(first + 11, first + 1, first + 2));
  entities.push_back(line(first + 12, first + 2, first + 3));
  entities.push_back(line(first + 13, first + 3, first));
}

inline Json emptySketch(Json plane) {
  return {{"plane", std::move(plane)}, {"entities", Json::array()}, {"constraints", Json::array()}};
}

// Points 1 to 4, lines 11 (bottom), 12 (right), 13 (top), 14 (left).
inline Json rectangle(Json plane, double x0, double y0, double x1, double y1) {
  Json sketch = emptySketch(std::move(plane));
  addRectangle(sketch, 1, x0, y0, x1, y1);
  return sketch;
}

inline Json circle(Json plane, double x, double y, double radius) {
  Json sketch = emptySketch(std::move(plane));
  sketch["entities"].push_back(point(1, x, y));
  sketch["entities"].push_back({{"id", 10}, {"type", "circle"}, {"center", 1}, {"radius", radius}});
  return sketch;
}

inline Json points(Json plane, const std::vector<std::array<double, 2>>& places) {
  Json sketch = emptySketch(std::move(plane));
  for (std::size_t k = 0; k < places.size(); ++k) {
    sketch["entities"].push_back(point(static_cast<std::uint32_t>(k + 1), places[k][0], places[k][1]));
  }
  return sketch;
}

// Sketch 1 on XY and extrusion 2: the body "2", width x depth x height, with a corner at the origin.
inline Document block() {
  Document document;
  document.add("sketch", rectangle(datum("XY"), 0.0, 0.0, width, depth));
  document.add("extrude", {{"sketch", 1}, {"end", height}});
  return document;
}

inline const kernel::Solid& bodyOf(const Document& document, const std::string& name) {
  const kernel::Solid* solid = document.body(name);
  REQUIRE(solid != nullptr);
  return *solid;
}

inline double volume(const Document& document, const std::string& body = "") {
  return body.empty() ? document.solid()->volume() : bodyOf(document, body).volume();
}

// On a miss, the names the solid does have are shown with the failed check.
inline bool hasFace(const kernel::Solid& solid, const std::string& name) {
  if (solid.faceByName(name).has_value()) {
    return true;
  }
  std::string all;
  for (const auto& known : solid.faceNames()) {
    all += known + "\n";
  }
  UNSCOPED_INFO("faces of the solid:\n" + all);
  return false;
}
inline bool hasFace(const Document& document, const std::string& name) { return hasFace(*document.solid(), name); }

inline std::array<double, 3> faceCentre(const kernel::Solid& solid, const std::string& name) {
  const auto face = solid.faceByName(name);
  REQUIRE(face.has_value());
  return solid.faceCentroid(face.value_or(0));
}
inline std::array<double, 3> faceCentre(const Document& document, const std::string& name) {
  return faceCentre(*document.solid(), name);
}

inline void checkPoint(const std::array<double, 3>& actual, const std::array<double, 3>& expected, double tolerance = 1e-7) {
  for (std::size_t k = 0; k < 3; ++k) {
    CHECK_THAT(actual[k], WithinAbs(expected[k], tolerance));
  }
}

inline std::string errorOf(const Document& document, std::uint32_t featureId) {
  const Json state = document.state();
  for (const auto& feature : state["features"]) {
    if (feature["id"] == featureId) {
      return feature["error"].get<std::string>();
    }
  }
  return "no such feature";
}

inline Json infoOf(const Document& document, std::uint32_t featureId) {
  const Json state = document.state();
  for (const auto& feature : state["features"]) {
    if (feature["id"] == featureId) {
      return feature["info"];
    }
  }
  return {};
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

inline bool contains(const std::string& text, const std::string& part) { return text.find(part) != std::string::npos; }

// The name of the one edge whose name has both parts.
inline std::string edgeBetween(const Document& document, const std::string& one, const std::string& other,
                               const std::string& body = "") {
  const kernel::Solid* chosen = body.empty() ? document.solid() : &bodyOf(document, body);
  REQUIRE(chosen != nullptr);
  const kernel::Solid& solid = *chosen;
  std::vector<std::string> found;
  for (const auto& name : solid.edgeNames()) {
    if (contains(name, one) && contains(name, other)) {
      found.push_back(name);
    }
  }
  std::string all;
  for (const auto& name : solid.edgeNames()) {
    all += name + "\n";
  }
  INFO("edges of the solid:\n" + all);
  REQUIRE(found.size() == 1);
  return found.front();
}

// Every body of the part is valid, no face is left without a name, and the
// part reopens from its file with the same bodies, measures and names, and
// the same points, curves and datums.
inline void checkSound(const Document& document) {
  for (const auto& body : document.bodies()) {
    CHECK(body.solid.stats().valid);
    for (const auto& name : body.solid.faceNames()) {
      INFO(name);
      CHECK(!contains(name, "untracked"));
    }
  }
  const Document reopened = Document::load(document.save());
  REQUIRE(reopened.bodies().size() == document.bodies().size());
  for (std::size_t k = 0; k < document.bodies().size(); ++k) {
    const auto& before = document.bodies()[k];
    const auto& after = reopened.bodies()[k];
    CHECK(after.name == before.name);
    CHECK_THAT(after.solid.volume(), WithinRel(before.solid.volume(), 1e-12));
    CHECK(after.solid.faceNames() == before.solid.faceNames());
    CHECK(after.solid.edgeNames() == before.solid.edgeNames());
  }
  CHECK(reopened.state()["features"] == document.state()["features"]);
  CHECK(reopened.wireframe().description == document.wireframe().description);
}

}  // namespace support
