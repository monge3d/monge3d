// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "model/materials.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <stdexcept>
#include <string_view>
#include <utility>

namespace model {

namespace {

using Json = nlohmann::json;

struct Entry {
  const char* name;
  const char* category;
  double density;          // kg/m3
  double youngsModulus;    // GPa
  double poissonRatio;
  double yieldStrength;    // MPa, 0 when there is no standard one
  double tensileStrength;  // MPa, 0 when there is no standard one
  double thermalExpansion; // 1e-6/K
  double thermalConductivity;  // W/(m K)
  std::array<double, 3> color;
};

// Room-temperature values: minimum strengths of the EN or ASTM designation for bars of small
// diameter where one exists, else of one named datasheet grade (plastics unfilled and dry). Each
// value and its public source: decisions 264 (conductivities) and 265.
constexpr std::array<Entry, 35> entries{{
    {"Steel S235JR", "Steel", 7850, 210, 0.30, 235, 360, 12.0, 53, {0.55, 0.58, 0.62}},
    {"Steel S355J2", "Steel", 7850, 210, 0.30, 355, 470, 12.0, 53, {0.55, 0.58, 0.62}},
    {"Steel C45", "Steel", 7850, 210, 0.29, 340, 620, 12.5, 48, {0.52, 0.55, 0.60}},
    {"Steel 42CrMo4", "Steel", 7850, 212, 0.29, 750, 1000, 12.1, 42, {0.50, 0.53, 0.58}},
    {"Steel 11SMnPb30", "Steel", 7850, 212, 0.29, 0, 380, 12.5, 57, {0.55, 0.58, 0.62}},
    {"Stainless 1.4301 (304)", "Stainless Steel", 7900, 200, 0.29, 190, 500, 16.0, 15, {0.72, 0.74, 0.76}},
    {"Stainless 1.4305 (303)", "Stainless Steel", 7900, 200, 0.29, 190, 500, 16.0, 15, {0.72, 0.74, 0.76}},
    {"Stainless 1.4404 (316L)", "Stainless Steel", 8000, 200, 0.29, 200, 500, 16.0, 15, {0.74, 0.76, 0.78}},
    {"Stainless 1.4021 (420)", "Stainless Steel", 7700, 215, 0.29, 500, 700, 10.5, 30, {0.70, 0.72, 0.74}},
    {"Grey Cast Iron EN-GJL-250", "Cast Iron", 7200, 110, 0.26, 0, 250, 10.5, 48, {0.38, 0.39, 0.41}},
    {"Ductile Iron EN-GJS-400-15", "Cast Iron", 7100, 169, 0.275, 250, 400, 12.5, 36, {0.40, 0.41, 0.43}},
    {"Aluminium 6061-T6", "Aluminium", 2700, 70, 0.33, 240, 260, 23.4, 167, {0.80, 0.82, 0.85}},
    {"Aluminium 6082-T6", "Aluminium", 2700, 70, 0.33, 250, 295, 24.0, 180, {0.80, 0.82, 0.85}},
    {"Aluminium 7075-T6", "Aluminium", 2810, 72, 0.33, 480, 540, 23.4, 130, {0.78, 0.80, 0.83}},
    {"Aluminium 5083-H111", "Aluminium", 2660, 72, 0.33, 125, 275, 25.0, 117, {0.82, 0.84, 0.86}},
    {"Aluminium 2017A-T4", "Aluminium", 2790, 72, 0.33, 260, 380, 23.0, 150, {0.79, 0.81, 0.84}},
    {"Copper Cu-ETP", "Copper Alloy", 8940, 115, 0.34, 0, 220, 17.7, 390, {0.85, 0.50, 0.33}},
    {"Brass CuZn39Pb3", "Copper Alloy", 8470, 97, 0.34, 220, 430, 21.4, 123, {0.88, 0.75, 0.38}},
    {"Bronze CW453K (CuSn8)", "Copper Alloy", 8790, 109, 0.34, 0, 390, 18.0, 67, {0.72, 0.52, 0.30}},
    {"Aluminium Bronze CW307G (CuAl10Ni5Fe4)", "Copper Alloy", 7600, 115, 0.32, 320, 680, 17.0, 50, {0.80, 0.62, 0.35}},
    {"Titanium Grade 2", "Titanium", 4510, 105, 0.37, 275, 345, 8.6, 16.4, {0.62, 0.62, 0.64}},
    {"Titanium Ti-6Al-4V (Grade 5)", "Titanium", 4430, 114, 0.34, 828, 895, 8.6, 6.7, {0.60, 0.60, 0.63}},
    {"ABS", "Plastic", 1020, 2.76, 0.35, 0, 40, 101, 0.17, {0.93, 0.90, 0.80}},
    {"PA6 (dry)", "Plastic", 1140, 3.3, 0.39, 0, 79, 130, 0.25, {0.94, 0.93, 0.88}},
    {"POM-C", "Plastic", 1410, 2.8, 0.35, 0, 67, 140, 0.31, {0.96, 0.96, 0.95}},
    {"PC", "Plastic", 1190, 2.2, 0.37, 0, 69, 80, 0.20, {0.80, 0.88, 0.92}},
    {"PMMA", "Plastic", 1190, 3.3, 0.37, 0, 80, 70, 0.19, {0.82, 0.92, 0.95}},
    {"PEEK", "Plastic", 1300, 4.0, 0.40, 0, 98, 55, 0.29, {0.82, 0.74, 0.60}},
    {"PTFE", "Plastic", 2150, 0.5, 0.46, 0, 22, 130, 0.25, {0.97, 0.97, 0.96}},
    {"PE-HD", "Plastic", 960, 1.1, 0.42, 0, 23, 180, 0.45, {0.95, 0.95, 0.93}},
    {"PP", "Plastic", 900, 1.4, 0.42, 0, 32, 160, 0.22, {0.92, 0.92, 0.88}},
    {"PVC-U", "Plastic", 1440, 3.0, 0.38, 0, 45, 80, 0.16, {0.70, 0.72, 0.74}},
    {"Natural Rubber", "Elastomer", 930, 0.002, 0.49, 0, 25, 200, 0.13, {0.12, 0.12, 0.12}},
    {"Oak (along the grain)", "Wood", 700, 12.5, 0.35, 0, 0, 4.0, 0.32, {0.65, 0.48, 0.30}},
    {"Soda-Lime Glass", "Glass", 2500, 70, 0.20, 0, 0, 9, 1.0, {0.78, 0.90, 0.90}},
}};

Json recordOf(const Entry& entry) {
  Json record = {{"name", entry.name},
                 {"category", entry.category},
                 {"density", entry.density},
                 {"youngsModulus", entry.youngsModulus * 1e9},
                 {"poissonRatio", entry.poissonRatio},
                 {"thermalExpansion", entry.thermalExpansion * 1e-6},
                 {"thermalConductivity", entry.thermalConductivity},
                 {"color", entry.color}};
  if (entry.yieldStrength > 0.0) {
    record["yieldStrength"] = entry.yieldStrength * 1e6;
  }
  if (entry.tensileStrength > 0.0) {
    record["tensileStrength"] = entry.tensileStrength * 1e6;
  }
  return record;
}

double number(const Json& record, const char* key, const char* what) {
  const auto found = record.find(key);
  if (found == record.end() || !found->is_number() || !std::isfinite(found->get<double>())) {
    throw std::invalid_argument(std::string("a material needs ") + what);
  }
  return found->get<double>();
}

std::string text(const Json& record, const char* key, const char* what) {
  const auto found = record.find(key);
  if (found == record.end() || !found->is_string()) {
    throw std::invalid_argument(std::string("a material needs ") + what);
  }
  std::string value = found->get<std::string>();
  const auto first = value.find_first_not_of(" \t");
  const auto last = value.find_last_not_of(" \t");
  value = first == std::string::npos ? "" : value.substr(first, last - first + 1);
  if (value.empty() || value.size() > 80 || value.find_first_of("\r\n") != std::string::npos) {
    throw std::invalid_argument(std::string("a material needs ") + what + " of 1 to 80 characters on one line");
  }
  return value;
}

}  // namespace

const Json& materialLibrary() {
  static const Json library = [] {
    Json list = Json::array();
    for (const Entry& entry : entries) {
      list.push_back(recordOf(entry));
    }
    return list;
  }();
  return library;
}

const Json* libraryMaterial(const std::string& name) {
  for (const Json& record : materialLibrary()) {
    if (record["name"] == name) {
      return &record;
    }
  }
  return nullptr;
}

std::string currentLibraryName(const std::string& name) {
  // The wrought copper alloys took their EN 12163 numbers, the plain composition naming the cast alloy too.
  constexpr std::array<std::pair<std::string_view, std::string_view>, 2> renamed{{
      {"Bronze CuSn8", "Bronze CW453K (CuSn8)"},
      {"Aluminium Bronze CuAl10Fe5Ni5", "Aluminium Bronze CW307G (CuAl10Ni5Fe4)"},
  }};
  for (const auto& [former, current] : renamed) {
    if (name == former) {
      return std::string(current);
    }
  }
  return name;
}

bool withdrawnLibraryMaterial(const std::string& name) { return name == "Magnesium AZ31B"; }

Json checkedMaterial(const Json& record) {
  if (!record.is_object()) {
    throw std::invalid_argument("a material is an object");
  }
  Json checked = {{"name", text(record, "name", "a name")}, {"category", text(record, "category", "a category")}};
  const double density = number(record, "density", "a density");
  const double modulus = number(record, "youngsModulus", "a Young's modulus");
  const double poisson = number(record, "poissonRatio", "a Poisson's ratio");
  const double expansion = number(record, "thermalExpansion", "a thermal expansion coefficient");
  if (!(density > 0.0)) {
    throw std::invalid_argument("the density of a material is strictly positive");
  }
  if (!(modulus > 0.0)) {
    throw std::invalid_argument("the Young's modulus of a material is strictly positive");
  }
  if (!(poisson >= 0.0 && poisson < 0.5)) {
    throw std::invalid_argument("the Poisson's ratio of a material is from 0 up to, not including, 0.5");
  }
  // Wider than any solid in engineering use (rubbers reach about 2.5e-4/K): a value outside is a slip of units.
  if (!(expansion >= -1.0e-4 && expansion <= 1.0e-3)) {
    throw std::invalid_argument("the thermal expansion of a material is from -1e-4 to 1e-3 per kelvin");
  }
  checked["density"] = density;
  checked["youngsModulus"] = modulus;
  checked["poissonRatio"] = poisson;
  checked["thermalExpansion"] = expansion;
  // Optional, as in materials saved before it was known; a thermal study refuses a body without one.
  if (record.contains("thermalConductivity") && !record["thermalConductivity"].is_null()) {
    const double conductivity = number(record, "thermalConductivity", "a thermal conductivity that is a number");
    // Diamond, the best conductor among solids, is about 2200 W/(m K).
    if (!(conductivity > 0.0 && conductivity <= 5000.0)) {
      throw std::invalid_argument("the thermal conductivity of a material is above 0 and at most 5000 W/(m K)");
    }
    checked["thermalConductivity"] = conductivity;
  }
  for (const char* key : {"yieldStrength", "tensileStrength"}) {
    if (record.contains(key) && !record[key].is_null()) {
      const double strength = number(record, key, "a strength that is a number");
      if (!(strength > 0.0)) {
        throw std::invalid_argument("the strengths of a material are strictly positive");
      }
      checked[key] = strength;
    }
  }
  if (checked.contains("yieldStrength") && checked.contains("tensileStrength") && checked["yieldStrength"].get<double>() > checked["tensileStrength"].get<double>()) {
    throw std::invalid_argument("the yield strength of a material is not above its tensile strength");
  }
  const Json color = record.value("color", Json::array({0.7, 0.7, 0.7}));
  const bool triple = color.is_array() && color.size() == 3 && std::all_of(color.begin(), color.end(), [](const Json& part) {
    return part.is_number() && part.get<double>() >= 0.0 && part.get<double>() <= 1.0;
  });
  if (!triple) {
    throw std::invalid_argument("the color of a material is three numbers from 0 to 1: red, green, blue");
  }
  checked["color"] = color;
  return checked;
}

}  // namespace model
