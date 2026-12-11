// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

// Reference data pinned to the public sources named in decision 265: a value changed here
// must be changed against its source, not to make the test pass.

#include <array>
#include <initializer_list>
#include <string>
#include <utility>

#include <catch2/catch_test_macros.hpp>
#include <catch2/matchers/catch_matchers_floating_point.hpp>

#include "model/materials.hpp"
#include "standards.hpp"

using Catch::Matchers::WithinRel;
using Json = nlohmann::json;

namespace {

const Json& material(const std::string& name) {
  const Json* record = model::libraryMaterial(name);
  REQUIRE(record != nullptr);
  return *record;
}

// Minimum yield and tensile strengths in MPa; a yield of 0 means the grade has no minimum one.
void requireStrengths(const std::string& name, double yield, double tensile) {
  INFO(name);
  const Json& record = material(name);
  if (yield > 0.0) {
    REQUIRE(record.contains("yieldStrength"));
    CHECK_THAT(record["yieldStrength"].get<double>(), WithinRel(yield * 1e6, 1e-12));
  } else {
    CHECK(!record.contains("yieldStrength"));
  }
  CHECK_THAT(record["tensileStrength"].get<double>(), WithinRel(tensile * 1e6, 1e-12));
}

const model::standards::MetricSize& size(const std::string& name) {
  for (const auto& one : model::standards::metricSizes()) {
    if (one.name == name) {
      return one;
    }
  }
  FAIL("no size " << name);
  return model::standards::metricSizes().front();
}

}  // namespace

TEST_CASE("Library materials: minimum strengths of the standard grades") {
  requireStrengths("Steel S235JR", 235, 360);                  // EN 10025-2, t <= 16 mm
  requireStrengths("Steel S355J2", 355, 470);                  // EN 10025-2, t <= 16 mm
  requireStrengths("Steel C45", 340, 620);                     // EN 10083-2 +N, d <= 16 mm
  requireStrengths("Steel 42CrMo4", 750, 1000);                // EN 10083-3 +QT, 16 < d <= 40 mm
  requireStrengths("Stainless 1.4021 (420)", 500, 700);        // EN 10088-3 +QT700
  requireStrengths("Aluminium 6061-T6", 240, 260);             // EN 755-2 bars
  requireStrengths("Aluminium 6082-T6", 250, 295);             // EN 755-2 bars, d <= 20 mm
  requireStrengths("Aluminium 7075-T6", 480, 540);             // EN 755-2 bars, d <= 25 mm
  requireStrengths("Aluminium 2017A-T4", 260, 380);            // EN 755-2 bars, d <= 25 mm
  requireStrengths("Aluminium 5083-H111", 125, 275);           // EN 485-2 sheet and plate, t <= 50 mm
  requireStrengths("Aluminium Bronze CW307G (CuAl10Ni5Fe4)", 320, 680); // EN 12163 CW307G R680
  requireStrengths("Bronze CW453K (CuSn8)", 0, 390);                    // EN 12163 CW453K R390: proof strength only bounded above
  requireStrengths("Titanium Grade 2", 275, 345);              // ASTM B348
  requireStrengths("Titanium Ti-6Al-4V (Grade 5)", 828, 895);  // ASTM B348
}

TEST_CASE("Library materials: physical values of the datasheets cited") {
  CHECK(material("Stainless 1.4021 (420)")["density"] == 7700.0);
  CHECK_THAT(material("Stainless 1.4021 (420)")["thermalExpansion"].get<double>(), WithinRel(10.5e-6, 1e-12));
  CHECK(material("Aluminium 2017A-T4")["density"] == 2790.0);
  CHECK(material("Aluminium 5083-H111")["density"] == 2660.0);
  CHECK(material("Aluminium Bronze CW307G (CuAl10Ni5Fe4)")["density"] == 7600.0);
  CHECK_THAT(material("Aluminium Bronze CW307G (CuAl10Ni5Fe4)")["youngsModulus"].get<double>(), WithinRel(115e9, 1e-12));
  CHECK(material("Bronze CW453K (CuSn8)")["density"] == 8790.0);
  CHECK_THAT(material("Bronze CW453K (CuSn8)")["youngsModulus"].get<double>(), WithinRel(109e9, 1e-12));
}

namespace {

struct Physical {
  const char* name;
  double density;     // kg/m3
  double modulus;     // GPa
  double poisson;     // 0 when no source gives it
  double expansion;   // 1e-6/K
  double conductivity;  // W/(m K), 0 when no source gives it
};

void requirePhysical(const Physical& expected) {
  INFO(expected.name);
  const Json& record = material(expected.name);
  CHECK(record["density"].get<double>() == expected.density);
  CHECK_THAT(record["youngsModulus"].get<double>(), WithinRel(expected.modulus * 1e9, 1e-12));
  if (expected.poisson > 0.0) {
    CHECK_THAT(record["poissonRatio"].get<double>(), WithinRel(expected.poisson, 1e-12));
  }
  CHECK_THAT(record["thermalExpansion"].get<double>(), WithinRel(expected.expansion * 1e-6, 1e-12));
  if (expected.conductivity > 0.0) {
    CHECK_THAT(record["thermalConductivity"].get<double>(), WithinRel(expected.conductivity, 1e-12));
  }
}

}  // namespace

TEST_CASE("Library materials: second sourcing pass") {
  requireStrengths("Steel 11SMnPb30", 0, 380);                 // EN 10087 untreated, 5 <= d <= 40 mm
  requireStrengths("Stainless 1.4301 (304)", 190, 500);        // EN 10088-3 bars +AT, d <= 160 mm
  requireStrengths("Stainless 1.4305 (303)", 190, 500);        // EN 10088-3 bars +AT, d <= 160 mm
  requireStrengths("Stainless 1.4404 (316L)", 200, 500);       // EN 10088-3 bars +AT, d <= 160 mm
  requireStrengths("Ductile Iron EN-GJS-400-15", 250, 400);    // EN 1563, cast samples, t <= 30 mm
  requireStrengths("Copper Cu-ETP", 0, 220);                   // R220: proof strength only bounded above
  requireStrengths("Brass CuZn39Pb3", 220, 430);               // EN 12164 R430, d 2 to 60 mm

  for (const Physical& one : std::initializer_list<Physical>{
           {"Stainless 1.4301 (304)", 7900, 200, 0, 16.0, 15},
           {"Stainless 1.4305 (303)", 7900, 200, 0, 16.0, 15},
           {"Stainless 1.4404 (316L)", 8000, 200, 0, 16.0, 0},
           {"Aluminium 6061-T6", 2700, 70, 0, 23.4, 0},
           {"Aluminium 6082-T6", 2700, 70, 0, 24.0, 0},
           {"Aluminium 5083-H111", 2660, 72, 0, 25.0, 0},
           {"Copper Cu-ETP", 8940, 115, 0.34, 17.7, 390},
           {"Brass CuZn39Pb3", 8470, 97, 0, 21.4, 0},
           {"Aluminium Bronze CW307G (CuAl10Ni5Fe4)", 7600, 115, 0, 17.0, 0},
           {"Titanium Grade 2", 4510, 105, 0.37, 8.6, 16.4},
           {"Titanium Ti-6Al-4V (Grade 5)", 4430, 114, 0.34, 8.6, 6.7},
           {"ABS", 1020, 2.76, 0, 101, 0},
           {"PA6 (dry)", 1140, 3.3, 0, 130, 0},
           {"POM-C", 1410, 2.8, 0, 140, 0},
           {"PC", 1190, 2.2, 0, 80, 0},
           {"PMMA", 1190, 3.3, 0.37, 70, 0},
           {"PEEK", 1300, 4.0, 0, 55, 0.29},
           {"PE-HD", 960, 1.1, 0, 180, 0},
           {"PP", 900, 1.4, 0, 160, 0},
           {"PVC-U", 1440, 3.0, 0, 80, 0},
           {"Oak (along the grain)", 700, 12.5, 0.35, 4.0, 0},
           {"Soda-Lime Glass", 2500, 70, 0.20, 9, 0},
       }) {
    requirePhysical(one);
  }
  for (const auto& [name, tensile] : std::initializer_list<std::pair<const char*, double>>{
           {"ABS", 40}, {"PA6 (dry)", 79}, {"POM-C", 67}, {"PC", 69}, {"PMMA", 80}, {"PEEK", 98}, {"PTFE", 22}, {"PE-HD", 23}, {"PP", 32}, {"PVC-U", 45}}) {
    requireStrengths(name, 0, tensile);
  }
  CHECK(material("PTFE")["density"] == 2150.0);
  CHECK_THAT(material("PTFE")["thermalExpansion"].get<double>(), WithinRel(130e-6, 1e-12));
}

TEST_CASE("Library materials: steels and cast irons") {
  requireStrengths("Grey Cast Iron EN-GJL-250", 0, 250);       // EN 1561, separately cast sample of 30 mm
  for (const Physical& one : std::initializer_list<Physical>{
           {"Steel S235JR", 7850, 210, 0.30, 12.0, 0},       // EN 1993-1-1, 3.2.6
           {"Steel S355J2", 7850, 210, 0.30, 12.0, 0},       // EN 1993-1-1, 3.2.6
           {"Steel C45", 7850, 210, 0, 12.5, 0},             // thyssenkrupp C40E to C60E, 20 to 100 C
           {"Steel 42CrMo4", 7850, 212, 0, 12.1, 0},         // thyssenkrupp 42CrMo4, 20 to 100 C
           {"Steel 11SMnPb30", 7850, 212, 0, 12.5, 0},       // thyssenkrupp 11SMn30, 11SMnPb30, 20 to 100 C
           {"Grey Cast Iron EN-GJL-250", 7200, 110, 0, 10.5, 0},
       }) {
    requirePhysical(one);
  }
  // EN 1561 gives a range: the modulus of grey iron falls with the stress and the grade.
  const Json& grey = material("Grey Cast Iron EN-GJL-250");
  CHECK(grey["youngsModulus"].get<double>() >= 103e9);
  CHECK(grey["youngsModulus"].get<double>() <= 118e9);
  CHECK(grey["poissonRatio"].get<double>() >= 0.24);
  CHECK(grey["poissonRatio"].get<double>() <= 0.26);
  CHECK(model::libraryMaterial("Magnesium AZ31B") == nullptr);
}

TEST_CASE("Clearance holes of ISO 273 and countersinks of ISO 15065") {
  CHECK(size("M1.6").clearance == std::array<double, 3>{1.7, 1.8, 2.0});
  CHECK(size("M3").clearance == std::array<double, 3>{3.2, 3.4, 3.6});
  // ISO 15065:2005 table 1, Dc min; M2 to M10 also engineersbible.com/countersunk-machine-ansi-metric. The table stops at M10.
  CHECK(size("M1.6").countersink == 3.6);
  CHECK(size("M2").countersink == 4.4);
  CHECK(size("M2.5").countersink == 5.5);
  CHECK(size("M3").countersink == 6.3);
  CHECK(size("M4").countersink == 9.4);
  CHECK(size("M5").countersink == 10.4);
  CHECK(size("M6").countersink == 12.6);
  CHECK(size("M8").countersink == 17.3);
  CHECK(size("M10").countersink == 20.0);
  CHECK(size("M12").countersink == 0.0);
  CHECK(size("M16").countersink == 0.0);
  CHECK(size("M20").countersink == 0.0);
}
