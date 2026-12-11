// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Studies of assemblies: components glued where they touch, against the closed forms of one body.
#include <catch2/catch_test_macros.hpp>
#include <catch2/matchers/catch_matchers_floating_point.hpp>
#include <catch2/matchers/catch_matchers_string.hpp>

#include <array>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <numbers>
#include <stdexcept>
#include <string>
#include <tuple>
#include <vector>

#include "assembly_support.hpp"
#include "simulation/glue.hpp"

using namespace assembled;
using Catch::Matchers::ContainsSubstring;
using Catch::Matchers::WithinRel;

namespace {

// Bench materials, not those of any real alloy: only their ratios matter to the checks. Their Poisson's
// ratios over their moduli are equal, so that glued in series they contract alike and the bar stays uniaxial.
struct Bench {
  const char* name;
  double modulus;  // Pa
  double poisson;
  double conductivity;  // W/(m K)
};
constexpr Bench stiff{"Bench stiff", 210e9, 0.3, 50.0};
constexpr Bench soft{"Bench soft", 70e9, 0.1, 200.0};

// Bench conductors for a contact across two orders of magnitude: only the conductivities differ.
constexpr Bench insulating{"Bench insulating", 210e9, 0.3, 1.0};
constexpr Bench conducting{"Bench conducting", 210e9, 0.3, 400.0};

std::uint32_t block(Session& session, const std::string& name, double dx, double dy, double dz, const Bench& bench, double expansion = 12e-6) {
  const auto doc = blockPart(session, name, dx, dy, dz);
  const Json material = {{"name", bench.name},     {"category", "Steel"},           {"density", 7850.0},           {"youngsModulus", bench.modulus},
                         {"poissonRatio", bench.poisson}, {"thermalExpansion", expansion},     {"thermalConductivity", bench.conductivity}, {"color", {0.5, 0.5, 0.5}}};
  REQUIRE(errorOf(call(session, "material.save", {{"doc", doc}, {"material", material}})).empty());
  const std::string body = call(session, "doc.state", {{"doc", doc}})["bodies"][0]["name"].get<std::string>();
  REQUIRE(errorOf(call(session, "material.assign", {{"doc", doc}, {"bodies", Json::array({body})}, {"material", bench.name}})).empty());
  return doc;
}

// Left and Right, each 50 x 10 x 10, end to end along X.
std::uint32_t barOfTwo(Session& session, const Bench& left, const Bench& right, double leftExpansion = 12e-6, double rightExpansion = 12e-6) {
  const auto assembly = newPart(session, "Bar of two");
  addComponent(session, assembly, block(session, "Left", 50.0, 10.0, 10.0, left, leftExpansion), at(0, 0, 0));
  addComponent(session, assembly, block(session, "Right", 50.0, 10.0, 10.0, right, rightExpansion), at(50, 0, 0));
  return assembly;
}

Json held(const std::string& name, Json faces, Json dofs) { return {{"name", name}, {"type", "userDefined"}, {"faces", std::move(faces)}, {"dofs", std::move(dofs)}}; }

Json tension() {
  return {{"name", "Tension"},
          {"mesh", {{"size", 5.0}}},
          {"constraints",
           {held("Sym X", Json::array({"Left/box:1:xmin"}), {0.0, nullptr, nullptr}), held("Sym Y", Json::array({"Left/box:1:ymin", "Right/box:1:ymin"}), {nullptr, 0.0, nullptr}),
            held("Sym Z", Json::array({"Left/box:1:zmin", "Right/box:1:zmin"}), {nullptr, nullptr, 0.0})}},
          {"loads", Json::array({Json{{"name", "Pull"}, {"type", "force"}, {"faces", Json::array({"Right/box:1:xmax"})}, {"mode", "components"}, {"components", {1000.0, 0.0, 0.0}}}})}};
}

Json solved(Session& session, std::uint32_t doc, const std::string& study) {
  Json result = call(session, "solve.run", {{"doc", doc}, {"study", study}, {"threads", 2}});
  INFO(result.dump().substr(0, 2000));
  REQUIRE(errorOf(result).empty());
  return result;
}

double stretch(const Json& summary) { return summary["fields"]["displacementX"]["max"].get<double>(); }

}  // namespace

TEST_CASE("an assembly study finds the touching faces of its components and keeps the pairs it is given") {
  Session session("test");
  const auto doc = barOfTwo(session, stiff, stiff);
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", tension()}})).empty());
  CHECK(call(session, "study.check", {{"doc", doc}, {"study", "Tension"}})["problems"].empty());
  const Json found = call(session, "study.gluing", {{"doc", doc}, {"study", "Tension"}});
  INFO(found.dump());
  CHECK(found["automatic"] == true);
  REQUIRE(found["pairs"].size() == 1);
  CHECK(found["pairs"][0]["source"] == "Left/box:1:xmax");
  CHECK(found["pairs"][0]["target"] == "Right/box:1:xmin");

  // Apart by more than the search distance, nothing touches.
  Json apart = tension();
  apart["gluing"] = {{"searchDistance", 0.01}, {"pairs", Json::array()}};
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", apart}})).empty());
  CHECK(call(session, "study.gluing", {{"doc", doc}, {"study", "Tension"}})["pairs"].empty());
  CHECK(call(session, "study.gluing", {{"doc", doc}, {"study", "Tension"}, {"searchDistance", 0.5}})["pairs"].size() == 1);
  // Without the pair, Right is free to slide away.
  CHECK_THAT(errorOf(call(session, "solve.run", {{"doc", doc}, {"study", "Tension"}})), ContainsSubstring("free to move"));

  apart["gluing"]["pairs"] = Json::array({Json{{"name", "Face Pair 1"}, {"source", "Left/box:1:xmax"}, {"target", "Right/box:1:gone"}}});
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", apart}})).empty());
  CHECK_THAT(call(session, "study.check", {{"doc", doc}, {"study", "Tension"}})["problems"][0].get<std::string>(), ContainsSubstring("Face Pair 1 names a face that is gone"));
  apart["gluing"]["searchDistance"] = -1.0;
  CHECK_THAT(errorOf(call(session, "study.save", {{"doc", doc}, {"study", apart}})), ContainsSubstring("above 0"));
}

TEST_CASE("two blocks glued end to end stretch as one bar, two materials as springs in series") {
  Session session("test");
  const double area = 100.0;
  const double force = 1000.0;
  {
    const auto doc = barOfTwo(session, stiff, stiff);
    REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", tension()}})).empty());
    const Json summary = solved(session, doc, "Tension");
    // delta = F L / (E A), E in MPa.
    CHECK_THAT(stretch(summary), WithinRel(force * 100.0 / (210000.0 * area), 1e-3));
    CHECK_THAT(summary["fields"]["vonMises"]["max"].get<double>(), WithinRel(10.0e6, 2e-3));
    CHECK_THAT(summary["fields"]["displacementX"]["maxAt"]["point"][0].get<double>(), WithinRel(100.0, 1e-9));
  }
  {
    const auto doc = barOfTwo(session, stiff, soft);
    REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", tension()}})).empty());
    const Json summary = solved(session, doc, "Tension");
    // The compliances add: F / A (L1 / E1 + L2 / E2).
    CHECK_THAT(stretch(summary), WithinRel(force / area * (50.0 / 210000.0 + 50.0 / 70000.0), 1e-3));
  }
}

TEST_CASE("a glued stack vibrates as the single block of its height") {
  Session session("test");
  const Json modes = {{"count", 2}};
  double single = 0.0;
  {
    const auto doc = block(session, "Column", 10.0, 10.0, 100.0, stiff);
    const Json foot = Json::array({Json{{"name", "Foot"}, {"type", "fixed"}, {"faces", Json::array({"box:1:zmin"})}}});
    REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", {{"name", "Modes"}, {"type", "modal"}, {"mesh", {{"size", 5.0}}}, {"constraints", foot}, {"modes", modes}}}})).empty());
    single = solved(session, doc, "Modes")["modes"][0]["frequency"].get<double>();
  }
  const auto assembly = newPart(session, "Stack");
  addComponent(session, assembly, block(session, "Lower", 10.0, 10.0, 50.0, stiff), at(0, 0, 0));
  addComponent(session, assembly, block(session, "Upper", 10.0, 10.0, 50.0, stiff), at(0, 0, 50));
  const Json foot = Json::array({Json{{"name", "Foot"}, {"type", "fixed"}, {"faces", Json::array({"Lower/box:1:zmin"})}}});
  REQUIRE(errorOf(call(session, "study.save", {{"doc", assembly}, {"study", {{"name", "Modes"}, {"type", "modal"}, {"mesh", {{"size", 5.0}}}, {"constraints", foot}, {"modes", modes}}}})).empty());
  const Json summary = solved(session, assembly, "Modes");
  CHECK(summary["rigidModes"] == 0);
  CHECK_THAT(summary["mass"].get<double>(), WithinRel(7850.0 * 10000.0e-9, 1e-6));
  CHECK_THAT(summary["modes"][0]["frequency"].get<double>(), WithinRel(single, 5e-3));
}

TEST_CASE("heat crosses two glued blocks through their conductances in series") {
  Session session("test");
  const auto doc = barOfTwo(session, stiff, soft);
  const double hot = 373.15;
  const double cold = 293.15;
  const Json constraints = {{{"name", "Hot"}, {"type", "temperature"}, {"faces", Json::array({"Left/box:1:xmin"})}, {"temperature", hot}},
                            {{"name", "Cold"}, {"type", "temperature"}, {"faces", Json::array({"Right/box:1:xmax"})}, {"temperature", cold}}};
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", {{"name", "Heat"}, {"type", "thermal"}, {"mesh", {{"size", 5.0}}}, {"constraints", constraints}}}})).empty());
  const Json summary = solved(session, doc, "Heat");
  // Q = dT / (L1 / (k1 A) + L2 / (k2 A)), k in W/(mm K), lengths in mm.
  const double resistance = 50.0 / (stiff.conductivity * 1e-3 * 100.0) + 50.0 / (soft.conductivity * 1e-3 * 100.0);
  REQUIRE(summary["heatFlows"].size() == 2);
  CHECK(summary["heatFlows"][0]["name"] == "Hot");
  CHECK_THAT(summary["heatFlows"][0]["heat"].get<double>(), WithinRel((hot - cold) / resistance, 1e-3));
  CHECK(summary["imbalance"].get<double>() <= 1e-6);
}

TEST_CASE("a thermal-structural study of glued blocks conducts and expands as one bar") {
  Session session("test");
  const auto doc = barOfTwo(session, stiff, stiff);
  const double hot = 373.15;
  const double reference = 293.15;
  Json study = tension();
  study["name"] = "Warm";
  study["type"] = "thermalStructural";
  study["referenceTemperature"] = reference;
  study["loads"] = Json::array();
  study["constraints"].push_back({{"name", "Hot"}, {"type", "temperature"}, {"faces", Json::array({"Left/box:1:xmin"})}, {"temperature", hot}});
  study["constraints"].push_back({{"name", "Hot end"}, {"type", "temperature"}, {"faces", Json::array({"Right/box:1:xmax"})}, {"temperature", hot}});
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
  const Json summary = solved(session, doc, "Warm");
  CHECK(summary["type"] == "thermalStructural");
  // Both ends at one temperature: it fills both blocks through the glue, and the bar grows by alpha L (T - reference).
  CHECK_THAT(summary["fields"]["temperature"]["min"].get<double>(), WithinRel(hot, 1e-6));
  CHECK_THAT(stretch(summary), WithinRel(12e-6 * 100.0 * (hot - reference), 1e-3));
}

namespace {

Json warm(Json study, double rise) {
  study["name"] = "Warm";
  study["type"] = "thermalStructural";
  study["referenceTemperature"] = 293.15;
  study["loads"] = Json::array({Json{{"name", "Oven"}, {"type", "bodyTemperature"}, {"bodies", Json::array()}, {"temperature", 293.15 + rise}}});
  return study;
}

double tipOf(Session& session, std::uint32_t doc, const Json& study) {
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
  return -solved(session, doc, study["name"].get<std::string>())["fields"]["displacementZ"]["min"].get<double>();
}

Json cantilever(double size, const Json& root, const Json& end) {
  return {{"name", "Cantilever"},
          {"mesh", {{"size", size}}},
          {"constraints", Json::array({Json{{"name", "Root"}, {"type", "fixed"}, {"faces", root}}})},
          {"loads", Json::array({Json{{"name", "Load"}, {"type", "force"}, {"faces", end}, {"mode", "components"}, {"components", {0.0, 0.0, -1000.0}}}})}};
}

// The tip of a cantilever cut on its neutral plane and glued against that of the whole beam; the interface
// carries the shear flow of the bending, so a slip there would show. upperSize refines one side of the joint.
void checkGluedHalves(double size, double tolerance, double upperSize = 0.0) {
  Session session("test");
  const auto whole = block(session, "Beam", 100.0, 10.0, 10.0, stiff);
  const auto stack = newPart(session, "Halves");
  addComponent(session, stack, block(session, "Lower", 100.0, 10.0, 5.0, stiff), at(0, 0, 0));
  addComponent(session, stack, block(session, "Upper", 100.0, 10.0, 5.0, stiff), at(0, 0, 5));
  Json study = cantilever(size, Json::array({"Lower/box:1:xmin", "Upper/box:1:xmin"}), Json::array({"Lower/box:1:xmax", "Upper/box:1:xmax"}));
  if (upperSize > 0) study["mesh"]["controls"] = Json::array({Json{{"type", "faceSize"}, {"refs", Json::array({"Upper/box:1:zmin"})}, {"size", upperSize}}});
  const double alone = tipOf(session, whole, cantilever(size, Json::array({"box:1:xmin"}), Json::array({"box:1:xmax"})));
  const double glued = tipOf(session, stack, study);
  INFO("size " << size << ": whole " << alone << ", glued " << glued);
  CHECK_THAT(glued, WithinRel(alone, tolerance));
}

}  // namespace

TEST_CASE("blocks of two moduli held at both ends under a rise carry one stress, that of springs in series") {
  Session session("test");
  const auto doc = barOfTwo(session, stiff, soft);
  Json study = warm(tension(), 100.0);
  study["constraints"].push_back(held("End X", Json::array({"Right/box:1:xmax"}), {0.0, nullptr, nullptr}));
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
  const Json summary = solved(session, doc, "Warm");
  // The free growth alpha dT L taken back by the compliances in series: sigma = alpha dT L / (L1 / E1 + L2 / E2), MPa.
  const double sigma = 12e-6 * 100.0 * 100.0 / (50.0 / 210000.0 + 50.0 / 70000.0);
  CHECK_THAT(summary["fields"]["vonMises"]["max"].get<double>(), WithinRel(sigma * 1e6, 2e-3));
  CHECK_THAT(summary["fields"]["vonMises"]["min"].get<double>(), WithinRel(sigma * 1e6, 2e-3));
  REQUIRE(summary["reactions"].size() == 4);
  CHECK_THAT(std::abs(summary["reactions"][3]["force"][0].get<double>()), WithinRel(sigma * 100.0, 2e-3));
}

TEST_CASE("blocks of two expansions free to grow lengthen by the sum of their growths") {
  Session session("test");
  const auto doc = barOfTwo(session, stiff, stiff, 12e-6, 24e-6);
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", warm(tension(), 100.0)}})).empty());
  // The sections differ in width at the joint only: away from it the bar is unstressed.
  CHECK_THAT(stretch(solved(session, doc, "Warm")), WithinRel(100.0 * (50.0 * 12e-6 + 50.0 * 24e-6), 1e-2));
}

TEST_CASE("a thermal-structural study of a component without expansion names it") {
  Session session("test");
  const auto doc = barOfTwo(session, stiff, soft, 12e-6, 0.0);
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", warm(tension(), 100.0)}})).empty());
  const Json problems = call(session, "study.check", {{"doc", doc}, {"study", "Warm"}})["problems"];
  INFO(problems.dump());
  REQUIRE(problems.size() == 1);
  CHECK_THAT(problems[0].get<std::string>(), ContainsSubstring("Right") && ContainsSubstring("no thermal expansion"));
}

// One case per mesh: together they outlast the time limit of a test under the sanitizers.
TEST_CASE("a cantilever of two halves glued along its neutral plane bends as the whole beam") { checkGluedHalves(5.0, 1e-2); }

TEST_CASE("a cantilever of two glued halves still bends as the whole beam on a finer mesh") { checkGluedHalves(2.5, 5e-3); }

TEST_CASE("a cantilever of two halves glued on meshes that do not match bends as the whole beam") { checkGluedHalves(5.0, 1e-2, 1.5); }

TEST_CASE("a finer size on a face of one component meshes that component only with more elements") {
  Session session("test");
  const auto doc = barOfTwo(session, stiff, stiff);
  Json study = {{"name", "Sizes"}, {"mesh", {{"size", 5.0}, {"growthRate", 1.3}, {"controls", Json::array()}}}};
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
  const Json coarse = call(session, "mesh.generate", {{"doc", doc}, {"study", "Sizes"}});
  INFO(coarse.dump().substr(0, 2000));
  REQUIRE(coarse["failed"].empty());
  REQUIRE(coarse["bodies"].size() == 2);
  study["mesh"]["controls"] = Json::array({Json{{"type", "faceSize"}, {"size", 1.5}, {"refs", Json::array({"Left/box:1:xmin"})}}});
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
  const Json fine = call(session, "mesh.generate", {{"doc", doc}, {"study", "Sizes"}});
  INFO(fine.dump().substr(0, 2000));
  REQUIRE(fine["failed"].empty());
  REQUIRE(fine["bodies"].size() == 2);
  CHECK(fine["bodies"][0]["elements"].get<int>() > 2 * coarse["bodies"][0]["elements"].get<int>());
  CHECK(fine["bodies"][1]["elements"] == coarse["bodies"][1]["elements"]);
  CHECK_THAT(fine["bodies"][0]["volume"].get<double>(), WithinRel(5000.0, 1e-9));
  CHECK_THAT(fine["bodies"][1]["volume"].get<double>(), WithinRel(5000.0, 1e-9));
}

// At the default growth rate a face size holds for about one layer of elements: on the end of this bar,
// 1 mm against the automatic 2.27 adds under a tenth (the mesher's sizes step by halves, 1.2 and 1 mesh
// alike), 0.5 doubles the count.
TEST_CASE("a finer size on the end face of a component adds elements to it on the default mesh") {
  Session session("test");
  const auto doc = barOfTwo(session, stiff, stiff);
  Json study = {{"name", "Default"}, {"mesh", {{"controls", Json::array()}}}};
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
  const Json coarse = call(session, "mesh.generate", {{"doc", doc}, {"study", "Default"}});
  REQUIRE(coarse["failed"].empty());
  REQUIRE(coarse["bodies"].size() == 2);
  study["mesh"]["controls"] = Json::array({Json{{"type", "faceSize"}, {"size", 0.5}, {"refs", Json::array({"Left/box:1:xmin"})}}});
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
  const Json fine = call(session, "mesh.generate", {{"doc", doc}, {"study", "Default"}});
  REQUIRE(fine["failed"].empty());
  REQUIRE(fine["bodies"].size() == 2);
  INFO(coarse["bodies"][0]["elements"] << " before, " << fine["bodies"][0]["elements"] << " after");
  CHECK(fine["bodies"][0]["elements"].get<int>() > 1.5 * coarse["bodies"][0]["elements"].get<int>());
  CHECK(fine["bodies"][1]["elements"] == coarse["bodies"][1]["elements"]);
  CHECK_THAT(fine["bodies"][0]["volume"].get<double>(), WithinRel(5000.0, 1e-9));
}

TEST_CASE("a free glued stack has the six rigid modes of one body and its first elastic mode") {
  Session session("test");
  const Json modes = {{"count", 7}};
  const Json free = {{"name", "Free"}, {"type", "modal"}, {"mesh", {{"size", 5.0}}}, {"constraints", Json::array()}, {"modes", modes}};
  const auto single = block(session, "Column", 10.0, 10.0, 100.0, stiff);
  REQUIRE(errorOf(call(session, "study.save", {{"doc", single}, {"study", free}})).empty());
  const double alone = solved(session, single, "Free")["modes"][6]["frequency"].get<double>();
  const auto assembly = newPart(session, "Stack");
  addComponent(session, assembly, block(session, "Lower", 10.0, 10.0, 50.0, stiff), at(0, 0, 0));
  addComponent(session, assembly, block(session, "Upper", 10.0, 10.0, 50.0, stiff), at(0, 0, 50));
  REQUIRE(errorOf(call(session, "study.save", {{"doc", assembly}, {"study", free}})).empty());
  const Json summary = solved(session, assembly, "Free");
  CHECK(summary["rigidModes"] == 6);
  // A glue too soft would slide or open at a frequency well below the stack's first bending.
  CHECK_THAT(summary["modes"][6]["frequency"].get<double>(), WithinRel(alone, 5e-3));
}

TEST_CASE("heat crosses a glue between conductivities 400 times apart as through conductances in series") {
  Session session("test");
  const auto doc = barOfTwo(session, insulating, conducting);
  const Json constraints = {{{"name", "Hot"}, {"type", "temperature"}, {"faces", Json::array({"Left/box:1:xmin"})}, {"temperature", 373.15}},
                            {{"name", "Cold"}, {"type", "temperature"}, {"faces", Json::array({"Right/box:1:xmax"})}, {"temperature", 293.15}}};
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", {{"name", "Heat"}, {"type", "thermal"}, {"mesh", {{"size", 5.0}}}, {"constraints", constraints}}}})).empty());
  const Json summary = solved(session, doc, "Heat");
  const double resistance = 50.0 / (insulating.conductivity * 1e-3 * 100.0) + 50.0 / (conducting.conductivity * 1e-3 * 100.0);
  CHECK_THAT(summary["heatFlows"][0]["heat"].get<double>(), WithinRel(80.0 / resistance, 1e-3));
  CHECK(summary["imbalance"].get<double>() <= 1e-6);
}

TEST_CASE("only faces of different components that meet face to face are glued") {
  Session session("test");
  const auto left = block(session, "A", 50.0, 10.0, 10.0, stiff);
  const auto right = block(session, "B", 50.0, 10.0, 10.0, stiff);
  const auto found = [&](const Json& placeB, double distance) {
    const auto assembly = newPart(session, "Pair");
    addComponent(session, assembly, left, at(0, 0, 0));
    addComponent(session, assembly, right, placeB);
    REQUIRE(errorOf(call(session, "study.save", {{"doc", assembly}, {"study", tension()}})).empty());
    return call(session, "study.gluing", {{"doc", assembly}, {"study", "Tension"}, {"searchDistance", distance}})["pairs"];
  };
  // Side by side: their tops and bottoms are coplanar and face the same way, only the sides between them meet.
  const Json side = found(at(0, 10, 0), 0.01);
  REQUIRE(side.size() == 1);
  CHECK(side[0]["source"] == "A/box:1:ymax");
  CHECK(side[0]["target"] == "B/box:1:ymin");
  CHECK(found(at(50.05, 0, 0), 0.01).empty());
  CHECK(found(at(50.05, 0, 0), 0.1).size() == 1);
  // Overlapping by a millimetre: no face of one lies on a face of the other.
  CHECK(found(at(49, 0, 0), 0.01).empty());
  // The ends meet over half their area.
  CHECK(found(at(50, 5, 0), 0.01).size() == 1);
}

TEST_CASE("fifty cubes in a row are paired end to end, each component's faces named after it") {
  Session session("test");
  const auto cube = block(session, "Cube", 10.0, 10.0, 10.0, stiff);
  const auto assembly = newPart(session, "Row");
  for (int k = 0; k < 50; ++k) {
    addComponent(session, assembly, cube, at(10.0 * k, 0, 0));
  }
  REQUIRE(errorOf(call(session, "study.save", {{"doc", assembly}, {"study", tension()}})).empty());
  const auto start = std::chrono::steady_clock::now();
  const Json gluing = call(session, "study.gluing", {{"doc", assembly}, {"study", "Tension"}});
  const double seconds = std::chrono::duration<double>(std::chrono::steady_clock::now() - start).count();
  INFO(seconds << " s");
  REQUIRE(errorOf(gluing).empty());
  CHECK(gluing["pairs"].size() == 49);
  CHECK(seconds < 30.0);
  REQUIRE(gluing["components"].size() == 50);
  const Json& first = gluing["components"][0];
  CHECK(first["occurrence"].size() == 1);
  CHECK(first["name"].get<std::string>().starts_with("Cube#"));
}

namespace {

// A sheet of n x n cells over [0, 1]^2, two triangles a cell, its corners shaken in the plane and off it,
// lifted by `lift` and turned by `turn` about Z.
simulation::TetMesh sheet(std::size_t n, double lift, double turn, std::uint64_t& seed) {
  const auto random = [&seed] {
    seed = seed * 6364136223846793005ULL + 1442695040888963407ULL;
    return static_cast<double>(seed >> 11U) / 9007199254740992.0 - 0.5;
  };
  simulation::TetMesh mesh;
  const auto corner = [&](std::size_t i, std::size_t j) { return static_cast<std::uint32_t>(i * (n + 1) + j); };
  for (std::size_t i = 0; i <= n; ++i) {
    for (std::size_t j = 0; j <= n; ++j) {
      const double u = (static_cast<double>(i) + 0.3 * random()) / static_cast<double>(n);
      const double v = (static_cast<double>(j) + 0.3 * random()) / static_cast<double>(n);
      mesh.nodes.push_back({u * std::cos(turn) - v * std::sin(turn), u * std::sin(turn) + v * std::cos(turn), lift + 0.02 * random()});
    }
  }
  const auto middle = [&](std::uint32_t a, std::uint32_t b) {
    const auto& p = mesh.nodes[a];
    const auto& q = mesh.nodes[b];
    mesh.nodes.push_back({(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2});
    return static_cast<std::uint32_t>(mesh.nodes.size() - 1);
  };
  for (std::size_t i = 0; i < n; ++i) {
    for (std::size_t j = 0; j < n; ++j) {
      for (const auto& [a, b, c] : {std::array{corner(i, j), corner(i + 1, j), corner(i + 1, j + 1)}, std::array{corner(i, j), corner(i + 1, j + 1), corner(i, j + 1)}}) {
        mesh.boundary.push_back({a, b, c, middle(a, b), middle(b, c), middle(c, a)});
      }
    }
  }
  return mesh;
}

}  // namespace

TEST_CASE("glued faces found through the grid give the terms of the full search, at any search distance") {
  std::uint64_t seed = 7;
  for (const auto& [lower, upper, lift, turn, reach] :
       {std::tuple{7, 11, 0.01, 0.3, 0.05}, std::tuple{13, 5, 0.03, 1.1, 0.02}, std::tuple{9, 9, 0.0, 0.0, 0.2}, std::tuple{4, 17, 0.05, 2.0, 0.051}, std::tuple{10, 10, 0.5, 0.7, 0.01}}) {
    const simulation::TetMesh below = sheet(static_cast<std::size_t>(lower), 0.0, 0.0, seed);
    const simulation::TetMesh above = sheet(static_cast<std::size_t>(upper), lift, turn, seed);
    std::vector<simulation::Body> bodies(2);
    bodies[0].name = "Below";
    bodies[0].mesh = &below;
    bodies[1].name = "Above";
    bodies[1].mesh = &above;
    simulation::Glue glue;
    glue.name = "Glue";
    glue.searchDistance = reach;
    for (std::uint32_t t = 0; t < below.boundary.size(); ++t) {
      glue.source.emplace_back(0, t);
    }
    for (std::uint32_t t = 0; t < above.boundary.size(); ++t) {
      glue.target.emplace_back(1, t);
    }
    const std::vector<std::size_t> first = {0, below.nodes.size(), below.nodes.size() + above.nodes.size()};
    INFO("sheets of " << lower << " and " << upper << " cells, " << lift << " apart, search distance " << reach);
    std::vector<simulation::glue::Term> full;
    std::string fullFailure;
    try {
      full = simulation::glue::termsByFullSearch(bodies, first, {glue});
    } catch (const std::runtime_error& error) {
      fullFailure = error.what();
    }
    std::vector<simulation::glue::Term> grid;
    std::string gridFailure;
    try {
      grid = simulation::glue::terms(bodies, first, {glue}, 3);
    } catch (const std::runtime_error& error) {
      gridFailure = error.what();
    }
    CHECK(gridFailure == fullFailure);
    REQUIRE(grid.size() == full.size());
    for (std::size_t k = 0; k < grid.size(); ++k) {
      CHECK(grid[k].node == full[k].node);
      CHECK(grid[k].shape == full[k].shape);
      CHECK(grid[k].weight == full[k].weight);
    }
  }
}

TEST_CASE("an assembly study with a contact presses one block on another, F / A over the faces, and lifts it off without tension") {
  Session session("test");
  const auto assembly = newPart(session, "Stack");
  addComponent(session, assembly, block(session, "Lower", 10.0, 10.0, 10.0, stiff), at(0, 0, 0));
  addComponent(session, assembly, block(session, "Upper", 10.0, 10.0, 10.0, stiff), at(0, 0, 10));
  const Json symmetry = {held("Sym X", Json::array({"Lower/box:1:xmin", "Upper/box:1:xmin"}), {0.0, nullptr, nullptr}),
                         held("Sym Y", Json::array({"Lower/box:1:ymin", "Upper/box:1:ymin"}), {nullptr, 0.0, nullptr}),
                         held("Base", Json::array({"Lower/box:1:zmin"}), {nullptr, nullptr, 0.0})};
  const Json contact = {{"name", "Contact 1"}, {"source", Json::array({"Upper/box:1:zmin"})}, {"target", Json::array({"Lower/box:1:zmax"})}, {"searchDistance", 0.01}};
  Json study = {{"name", "Press"},
                {"mesh", {{"size", 4.0}}},
                {"constraints", symmetry},
                {"loads", Json::array({Json{{"name", "Push"}, {"type", "pressure"}, {"faces", Json::array({"Upper/box:1:zmax"})}, {"pressure", 10e6}}})},
                {"contacts", Json::array({contact})}};
  REQUIRE(errorOf(call(session, "study.save", {{"doc", assembly}, {"study", study}})).empty());
  {
    const Json summary = solved(session, assembly, "Press");
    // Mortar on meshes that do not match: the pressure uniform, F / A.
    CHECK_THAT(summary["fields"]["contactPressure"]["max"].get<double>(), WithinRel(10e6, 0.02));
    CHECK_THAT(summary["fields"]["contactPressure"]["min"].get<double>(), WithinRel(10e6, 0.02));
    CHECK(summary["fields"]["contactStatus"]["max"] == 2.0);
    CHECK(summary["contact"]["iterations"].get<std::size_t>() >= 2);
    CHECK_THAT(summary["contact"]["contacts"][0]["normalForce"][2].get<double>(), WithinRel(1000.0, 1e-6));
    const Json pressure = call(session, "results.field", {{"doc", assembly}, {"study", "Press"}, {"field", "contactPressure"}});
    CHECK(pressure["unit"] == "Pa");
  }

  // Lifted by a tenth of a millimetre: glued, the faces would pull Lower up; in contact they open.
  study["loads"] = Json::array();
  study["constraints"].push_back(
      Json{{"name", "Lift"}, {"type", "enforcedDisplacement"}, {"faces", Json::array({"Upper/box:1:zmax"})}, {"mode", "components"}, {"components", {nullptr, nullptr, 0.1}}});
  REQUIRE(errorOf(call(session, "study.save", {{"doc", assembly}, {"study", study}})).empty());
  {
    const Json summary = solved(session, assembly, "Press");
    CHECK(summary["fields"]["contactPressure"]["max"].get<double>() == 0.0);
    CHECK(summary["fields"]["contactStatus"]["max"] == 1.0);
    CHECK(std::abs(summary["fields"]["displacementZ"]["min"].get<double>()) < 1e-9);
  }

  study["type"] = "modal";
  CHECK_THAT(errorOf(call(session, "study.save", {{"doc", assembly}, {"study", study}})), ContainsSubstring("only a linearStatics study has contacts"));
  study["type"] = "linearStatics";
  study["contacts"][0]["friction"] = 0.2;
  CHECK_THAT(errorOf(call(session, "study.save", {{"doc", assembly}, {"study", study}})), ContainsSubstring("friction"));
}

namespace {

// A quarter of a cylinder of `radius` about Z, 4 long, of `cells` quadratic triangles around from `start`
// radians: midside nodes on the cylinder, turned outwards, or inwards as the wall of a hole.
simulation::TetMesh cylinderStrip(std::size_t cells, double start, bool inwards, double radius = 2.0) {
  const double step = std::numbers::pi / 2 / static_cast<double>(cells);
  simulation::TetMesh mesh;
  const auto at = [&](double angle, double z) {
    mesh.nodes.push_back({radius * std::cos(angle), radius * std::sin(angle), z});
    return static_cast<std::uint32_t>(mesh.nodes.size() - 1);
  };
  for (std::size_t i = 0; i < cells; ++i) {
    const double t0 = start + step * static_cast<double>(i);
    const double t1 = t0 + step;
    const double tm = (t0 + t1) / 2;
    const std::uint32_t a = at(t0, 0.0);
    const std::uint32_t b = at(t1, 0.0);
    const std::uint32_t c = at(t1, 4.0);
    const std::uint32_t d = at(t0, 4.0);
    const std::uint32_t ab = at(tm, 0.0);
    const std::uint32_t bc = at(t1, 2.0);
    const std::uint32_t cd = at(tm, 4.0);
    const std::uint32_t da = at(t0, 2.0);
    const std::uint32_t ac = at(tm, 2.0);
    if (inwards) {
      mesh.boundary.push_back({a, c, b, ac, bc, ab});
      mesh.boundary.push_back({a, d, c, da, cd, ac});
    } else {
      mesh.boundary.push_back({a, b, c, ab, bc, ac});
      mesh.boundary.push_back({a, c, d, ac, cd, da});
    }
  }
  return mesh;
}

}  // namespace

TEST_CASE("a pin found glued in its hole is held where the faceting of its meshes exceeds the search distance, a glue given by the user never") {
  // Six cells of 15 degrees, the hole's turned a quarter of a cell: each node of one lies 3.75 degrees off
  // the middle of a chord of the other, 2 (1 - cos 7.5 deg / cos 3.75 deg) = 0.013 inside, farther than 0.01.
  const double half = std::numbers::pi / 48;
  const simulation::TetMesh pin = cylinderStrip(6, 0.0, false);
  const simulation::TetMesh hole = cylinderStrip(6, half, true);
  std::vector<simulation::Body> bodies(2);
  bodies[0].name = "Pin";
  bodies[0].mesh = &pin;
  bodies[1].name = "Hole";
  bodies[1].mesh = &hole;
  simulation::Glue glue;
  glue.name = "Glue";
  glue.searchDistance = 0.01;
  glue.detected = true;
  for (std::uint32_t t = 0; t < pin.boundary.size(); ++t) {
    glue.source.emplace_back(0, t);
  }
  for (std::uint32_t t = 0; t < hole.boundary.size(); ++t) {
    glue.target.emplace_back(1, t);
  }
  const std::vector<std::size_t> first = {0, pin.nodes.size(), pin.nodes.size() + hole.nodes.size()};
  const std::vector<simulation::glue::Term> found = simulation::glue::terms(bodies, first, {glue}, 2);
  CHECK_FALSE(found.empty());
  // Faces 0.02 apart are held only widened, and only when found touching: a glue the user gave keeps its distance.
  glue.detected = false;
  const simulation::TetMesh near = cylinderStrip(6, half, true, 2.02);
  bodies[1].mesh = &near;
  CHECK_THROWS_WITH(simulation::glue::bond(bodies, first, {glue}, 2, std::vector<char>(first.back(), 0)), ContainsSubstring("nowhere within its search distance"));
  glue.detected = true;
  const simulation::glue::Bond bond = simulation::glue::bond(bodies, first, {glue}, 2, std::vector<char>(first.back(), 0));
  CHECK_FALSE(bond.terms.empty());
  CHECK(bond.widened == std::vector<std::string>{"Glue"});
  // A pin with a clearance in a region the user gave is refused.
  glue.detected = false;
  const simulation::TetMesh loose = cylinderStrip(6, half, true, 2.05);
  bodies[1].mesh = &loose;
  CHECK_THROWS_WITH(simulation::glue::bond(bodies, first, {glue}, 2, std::vector<char>(first.back(), 0)), ContainsSubstring("nowhere within its search distance"));
  CHECK_THROWS_WITH(simulation::glue::terms(bodies, first, {glue}, 2), ContainsSubstring("nowhere within its search distance"));
  glue.detected = true;
  // Flat faces 0.5 apart are not brought within reach: they have no sag.
  std::uint64_t seed = 3;
  const simulation::TetMesh below = sheet(6, 0.0, 0.0, seed);
  const simulation::TetMesh above = sheet(6, 0.5, 0.0, seed);
  bodies[0].mesh = &below;
  bodies[1].mesh = &above;
  glue.source.clear();
  glue.target.clear();
  for (std::uint32_t t = 0; t < below.boundary.size(); ++t) {
    glue.source.emplace_back(0, t);
    glue.target.emplace_back(1, t);
  }
  const std::vector<std::size_t> flat = {0, below.nodes.size(), below.nodes.size() + above.nodes.size()};
  CHECK_THROWS_WITH(simulation::glue::terms(bodies, flat, {glue}, 2), ContainsSubstring("nowhere within its search distance"));
}
