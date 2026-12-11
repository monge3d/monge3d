// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "model/visual_materials.hpp"

#include <algorithm>
#include <array>
#include <stdexcept>
#include <string_view>
#include <utility>

namespace model {

namespace {

using Json = nlohmann::json;

struct Entry {
  const char* name;
  const char* category;
  std::array<double, 3> color;
  double metalness;
  double roughness;
  double transmission;
  double ior;
  double clearcoat;
  const char* texture = nullptr;
};

// Base colours of metals are their measured specular reflectance (sRGB), those of
// dielectrics a usual albedo; roughness and texture are a judgement of the finish.
constexpr std::array<Entry, 34> entries{{
    {"Brushed Steel", "Metals", {0.56, 0.57, 0.58}, 1.0, 0.42, 0.0, 1.5, 0.0, "brushed"},
    {"Polished Steel", "Metals", {0.62, 0.62, 0.63}, 1.0, 0.12, 0.0, 1.5, 0.0},
    {"Cast Iron", "Metals", {0.42, 0.42, 0.43}, 1.0, 0.65, 0.0, 1.5, 0.0, "cast"},
    {"Raw Aluminium", "Metals", {0.91, 0.92, 0.92}, 1.0, 0.35, 0.0, 1.5, 0.0},
    {"Anodized Aluminium Silver", "Metals", {0.80, 0.81, 0.82}, 1.0, 0.45, 0.0, 1.5, 0.0, "blasted"},
    {"Anodized Aluminium Black", "Metals", {0.08, 0.08, 0.09}, 1.0, 0.45, 0.0, 1.5, 0.0, "blasted"},
    {"Anodized Aluminium Blue", "Metals", {0.10, 0.25, 0.62}, 1.0, 0.45, 0.0, 1.5, 0.0, "blasted"},
    {"Anodized Aluminium Red", "Metals", {0.62, 0.08, 0.10}, 1.0, 0.45, 0.0, 1.5, 0.0, "blasted"},
    {"Brass", "Metals", {0.91, 0.78, 0.42}, 1.0, 0.25, 0.0, 1.5, 0.0},
    {"Copper", "Metals", {0.95, 0.64, 0.54}, 1.0, 0.25, 0.0, 1.5, 0.0},
    {"Titanium", "Metals", {0.54, 0.50, 0.46}, 1.0, 0.38, 0.0, 1.5, 0.0},
    {"Brushed Aluminium", "Machined", {0.91, 0.92, 0.92}, 1.0, 0.32, 0.0, 1.5, 0.0, "brushed"},
    {"Spun Aluminium", "Machined", {0.91, 0.92, 0.92}, 1.0, 0.28, 0.0, 1.5, 0.0, "spun"},
    {"Milled Aluminium", "Machined", {0.91, 0.92, 0.92}, 1.0, 0.3, 0.0, 1.5, 0.0, "milled"},
    {"Bead Blasted Aluminium", "Machined", {0.91, 0.92, 0.92}, 1.0, 0.62, 0.0, 1.5, 0.0, "blasted"},
    {"Sand Cast Aluminium", "Machined", {0.91, 0.92, 0.92}, 1.0, 0.75, 0.0, 1.5, 0.0, "cast"},
    {"Turned Steel", "Machined", {0.56, 0.57, 0.58}, 1.0, 0.3, 0.0, 1.5, 0.0, "turned"},
    {"Milled Steel", "Machined", {0.56, 0.57, 0.58}, 1.0, 0.34, 0.0, 1.5, 0.0, "milled"},
    {"Knurled Steel", "Machined", {0.56, 0.57, 0.58}, 1.0, 0.38, 0.0, 1.5, 0.0, "knurled"},
    {"Bead Blasted Stainless", "Machined", {0.62, 0.62, 0.63}, 1.0, 0.58, 0.0, 1.5, 0.0, "blasted"},
    {"Brushed Stainless", "Machined", {0.62, 0.62, 0.63}, 1.0, 0.3, 0.0, 1.5, 0.0, "brushed"},
    {"Matte Plastic White", "Plastics", {0.86, 0.86, 0.84}, 0.0, 0.75, 0.0, 1.5, 0.0},
    {"Matte Plastic Black", "Plastics", {0.05, 0.05, 0.05}, 0.0, 0.75, 0.0, 1.5, 0.0},
    {"Matte Plastic Grey", "Plastics", {0.40, 0.41, 0.42}, 0.0, 0.75, 0.0, 1.5, 0.0},
    {"Glossy Plastic White", "Plastics", {0.88, 0.88, 0.87}, 0.0, 0.15, 0.0, 1.5, 0.6},
    {"Glossy Plastic Black", "Plastics", {0.03, 0.03, 0.03}, 0.0, 0.15, 0.0, 1.5, 0.6},
    {"Glossy Plastic Red", "Plastics", {0.70, 0.05, 0.05}, 0.0, 0.15, 0.0, 1.5, 0.6},
    {"Glossy Plastic Blue", "Plastics", {0.05, 0.18, 0.62}, 0.0, 0.15, 0.0, 1.5, 0.6},
    {"Glossy Plastic Yellow", "Plastics", {0.90, 0.70, 0.05}, 0.0, 0.15, 0.0, 1.5, 0.6},
    {"Clear Plastic", "Plastics", {0.95, 0.97, 0.98}, 0.0, 0.05, 0.9, 1.49, 0.0},
    {"Black Rubber", "Rubber", {0.04, 0.04, 0.04}, 0.0, 0.9, 0.0, 1.5, 0.0},
    {"Clear Glass", "Glass", {0.97, 0.99, 0.99}, 0.0, 0.02, 1.0, 1.52, 0.0},
    {"Tinted Glass", "Glass", {0.55, 0.70, 0.68}, 0.0, 0.02, 0.85, 1.52, 0.0},
    {"Plain Wood", "Wood", {0.62, 0.45, 0.28}, 0.0, 0.6, 0.0, 1.5, 0.0},
}};

constexpr std::array<std::string_view, 7> textures{"brushed", "spun", "turned", "milled", "blasted", "cast", "knurled"};

Json recordOf(const Entry& entry) {
  Json record = {{"name", entry.name},           {"category", entry.category},   {"color", entry.color},
                 {"metalness", entry.metalness}, {"roughness", entry.roughness}, {"transmission", entry.transmission},
                 {"ior", entry.ior},             {"clearcoat", entry.clearcoat}, {"clearcoatRoughness", 0.1}};
  if (entry.texture != nullptr) {
    record["texture"] = entry.texture;
  }
  return record;
}

double bounded(const Json& record, const char* key, double fallback, double low, double high) {
  if (!record.contains(key) || record[key].is_null()) {
    return fallback;
  }
  if (!record[key].is_number() || record[key].get<double>() < low || record[key].get<double>() > high) {
    throw std::invalid_argument(std::string("the ") + key + " of a visual material is a number from " + (low == 1.0 ? "1 to 3" : "0 to 1"));
  }
  return record[key].get<double>();
}

}  // namespace

const Json& visualMaterialLibrary() {
  static const Json library = [] {
    Json list = Json::array();
    for (const Entry& entry : entries) {
      list.push_back(recordOf(entry));
    }
    return list;
  }();
  return library;
}

const Json* libraryVisualMaterial(const std::string& name) {
  for (const Json& record : visualMaterialLibrary()) {
    if (record["name"] == name) {
      return &record;
    }
  }
  return nullptr;
}

Json checkedVisualMaterial(const Json& record) {
  if (!record.is_object()) {
    throw std::invalid_argument("a visual material is an object");
  }
  if (!record.contains("name") || !record["name"].is_string() || record["name"].get<std::string>().empty()) {
    throw std::invalid_argument("a visual material has a name");
  }
  const Json color = record.value("color", Json());
  const bool triple = color.is_array() && color.size() == 3 && std::all_of(color.begin(), color.end(), [](const Json& part) {
    return part.is_number() && part.get<double>() >= 0.0 && part.get<double>() <= 1.0;
  });
  if (!triple) {
    throw std::invalid_argument("the color of a visual material is three numbers from 0 to 1: red, green, blue");
  }
  const Json category = record.value("category", Json("Other"));
  const Json texture = record.value("texture", Json());
  const bool known = texture.is_string() && std::find(textures.begin(), textures.end(), texture.get<std::string>()) != textures.end();
  if (!texture.is_null() && !known) {
    throw std::invalid_argument("the texture of a visual material is one of brushed, spun, turned, milled, blasted, cast, knurled");
  }
  Json checked = {{"name", record["name"]},
                  {"category", category.is_string() && !category.get<std::string>().empty() ? category : Json("Other")},
                  {"color", color},
                  {"metalness", bounded(record, "metalness", 0.0, 0.0, 1.0)},
                  {"roughness", bounded(record, "roughness", 0.5, 0.0, 1.0)},
                  {"transmission", bounded(record, "transmission", 0.0, 0.0, 1.0)},
                  {"ior", bounded(record, "ior", 1.5, 1.0, 3.0)},
                  {"clearcoat", bounded(record, "clearcoat", 0.0, 0.0, 1.0)},
                  {"clearcoatRoughness", bounded(record, "clearcoatRoughness", 0.1, 0.0, 1.0)}};
  if (known) {
    checked["texture"] = texture;
  }
  return checked;
}

std::string defaultVisualMaterial(const Json& physical) {
  if (!physical.is_object()) {
    return "";
  }
  const std::string name = physical.value("name", "");
  const std::string category = physical.value("category", "");
  const auto starts = [&](std::string_view prefix) { return name.starts_with(prefix); };
  if (starts("Copper")) {
    return "Copper";
  }
  if (starts("Brass") || starts("Bronze") || starts("Aluminium Bronze")) {
    return "Brass";
  }
  if (name == "PMMA" || name == "PC") {
    return "Clear Plastic";
  }
  static constexpr std::array<std::pair<std::string_view, const char*>, 11> byCategory{{
      {"Steel", "Brushed Steel"},
      {"Stainless Steel", "Polished Steel"},
      {"Cast Iron", "Cast Iron"},
      {"Aluminium", "Raw Aluminium"},
      {"Magnesium", "Raw Aluminium"},
      {"Copper Alloy", "Brass"},
      {"Titanium", "Titanium"},
      {"Plastic", "Matte Plastic White"},
      {"Elastomer", "Black Rubber"},
      {"Glass", "Clear Glass"},
      {"Wood", "Plain Wood"},
  }};
  for (const auto& [known, aspect] : byCategory) {
    if (category == known) {
      return aspect;
    }
  }
  return "";
}

}  // namespace model
