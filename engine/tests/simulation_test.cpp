// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Linear statics on parts, through the protocol, against closed-form solutions. Meshes are coarse so
// that the sanitized build stays fast.
#include <BRepBndLib.hxx>
#include <BRepBuilderAPI_MakeFace.hxx>
#include <BRepBuilderAPI_NurbsConvert.hxx>
#include <BRepBuilderAPI_MakePolygon.hxx>
#include <BRepCheck_Analyzer.hxx>
#include <BRepGProp.hxx>
#include <BRepPrimAPI_MakeBox.hxx>
#include <BRepPrimAPI_MakeCone.hxx>
#include <BRepPrimAPI_MakeSphere.hxx>
#include <BRepPrimAPI_MakeRevol.hxx>
#include <BRepTools.hxx>
#include <BRep_Builder.hxx>
#include <BRep_Tool.hxx>
#include <Bnd_Box.hxx>
#include <Geom_BSplineSurface.hxx>
#include <GProp_GProps.hxx>
#include <TopExp.hxx>
#include <TopExp_Explorer.hxx>
#include <TopTools_IndexedMapOfShape.hxx>
#include <TopoDS.hxx>
#include <gp_Ax1.hxx>
#include <gp_Pnt.hxx>
#include <catch2/catch_test_macros.hpp>
#include <catch2/matchers/catch_matchers_floating_point.hpp>
#include <catch2/matchers/catch_matchers_string.hpp>

#include <sys/stat.h>
#include <unistd.h>

#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <cstdlib>
#include <filesystem>
#include <iterator>
#include <fstream>
#include <limits>
#include <map>
#include <numeric>
#include <numbers>
#include <optional>
#include <set>
#include <string>
#include <vector>

#include "assembly_support.hpp"
#include "heal.hpp"
#include "kernel/interruption.hpp"
#include "model/materials.hpp"
#include "protocol/wire.hpp"
#include "simulation/simulation.hpp"
#include "simulation_study.hpp"

using namespace assembled;
using Catch::Matchers::ContainsSubstring;
using Catch::Matchers::WithinRel;

namespace {

constexpr double modulus = 210.0e9;

std::string bodyName(Session& session, std::uint32_t doc) { return call(session, "doc.state", {{"doc", doc}})["bodies"][0]["name"].get<std::string>(); }

void giveSteel(Session& session, std::uint32_t doc) {
  const Json steel = {{"name", "Bench steel"}, {"category", "Steel"},       {"density", 7850.0},           {"youngsModulus", modulus},
                      {"poissonRatio", 0.3},   {"thermalExpansion", 12e-6}, {"color", {0.5, 0.5, 0.5}}};
  REQUIRE(errorOf(call(session, "material.save", {{"doc", doc}, {"material", steel}})).empty());
  REQUIRE(errorOf(call(session, "material.assign", {{"doc", doc}, {"bodies", Json::array({bodyName(session, doc)})}, {"material", "Bench steel"}})).empty());
}

Json held(const std::string& name, const std::string& face, Json dofs) {
  return {{"name", name}, {"type", "userDefined"}, {"faces", Json::array({face})}, {"dofs", std::move(dofs)}};
}

// A 100 x 10 x 10 bar along X pulled by 1000 N on its end, held on three planes of symmetry.
Json barStudy(const std::string& load = "Pull") {
  return {{"name", "Tension"},
          {"mesh", {{"size", 5.0}}},
          {"constraints",
           {held("Sym X", "box:1:xmin", {0.0, nullptr, nullptr}), held("Sym Y", "box:1:ymin", {nullptr, 0.0, nullptr}),
            held("Sym Z", "box:1:zmin", {nullptr, nullptr, 0.0})}},
          {"loads", Json::array({Json{{"name", load}, {"type", "force"}, {"faces", Json::array({"box:1:xmax"})}, {"mode", "components"}, {"components", {1000.0, 0.0, 0.0}}}})}};
}

std::uint32_t steelBlock(Session& session, double dx, double dy, double dz) {
  const auto doc = blockPart(session, "Bar", dx, dy, dz);
  giveSteel(session, doc);
  return doc;
}

Json solved(Session& session, std::uint32_t doc, const std::string& study, std::size_t threads = 2) {
  Json result = call(session, "solve.run", {{"doc", doc}, {"study", study}, {"threads", threads}});
  INFO(result.dump().substr(0, 2000));
  REQUIRE(errorOf(result).empty());
  return result;
}

Json field(Session& session, std::uint32_t doc, const std::string& study, const std::string& name) {
  Json result = call(session, "results.field", {{"doc", doc}, {"study", study}, {"field", name}});
  REQUIRE(errorOf(result).empty());
  return result["values"];
}

double norm(const Json& v) { return std::sqrt(std::pow(v[0].get<double>(), 2) + std::pow(v[1].get<double>(), 2) + std::pow(v[2].get<double>(), 2)); }

void checkBalanced(const Json& summary) {
  const double applied = norm(summary["applied"]);
  REQUIRE(applied > 0);
  for (std::size_t k = 0; k < 3; ++k) {
    CHECK(std::abs(summary["reactionTotal"][k].get<double>() + summary["applied"][k].get<double>()) <= 1e-6 * applied);
  }
}

Json enforced(const std::string& name, const std::string& face, const Json& extra) {
  Json item = {{"name", name}, {"type", "enforcedDisplacement"}, {"faces", Json::array({face})}};
  item.update(extra);
  return item;
}

// A script standing in for the mesher, to fail the way Netgen did on real parts.
std::string fakeMesher(const std::string& name, const std::string& body) {
  const auto path = std::filesystem::temp_directory_path() / ("monge3d-" + name + "-" + std::to_string(::getpid()));
  std::ofstream(path) << "#!/bin/sh\n" << body << "\n";
  ::chmod(path.c_str(), 0700);
  return path.string();
}

}  // namespace

TEST_CASE("a simulation study is kept with the part, checked, and read back from its file") {
  Session session("test");
  const auto doc = blockPart(session, "Bar", 100.0, 10.0, 10.0);
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", barStudy()}})).empty());
  const Json state = call(session, "doc.state", {{"doc", doc}});
  REQUIRE(state["studies"].size() == 1);
  CHECK(state["studies"][0]["type"] == "linearStatics");
  CHECK(state["studies"][0]["mesh"]["spanAngle"] == "coarse");
  CHECK(state["studies"][0]["mesh"]["growthRate"] == 1.85);
  CHECK(state["studies"][0]["mesh"]["size"] == 5.0);
  CHECK_FALSE(state["studies"][0]["mesh"].contains("curvature"));
  Json sized = barStudy();
  sized["mesh"]["spanAngle"] = "tight";
  CHECK_THAT(errorOf(call(session, "study.save", {{"doc", doc}, {"study", sized}})), ContainsSubstring("coarse, medium or fine"));
  sized["mesh"] = {{"growthRate", 1.0}};
  CHECK_THAT(errorOf(call(session, "study.save", {{"doc", doc}, {"study", sized}})), ContainsSubstring("growth rate"));
  sized["mesh"] = {{"growthRate", 2.5}};
  CHECK_THAT(errorOf(call(session, "study.save", {{"doc", doc}, {"study", sized}})), ContainsSubstring("at most 2"));

  CHECK_THAT(errorOf(call(session, "study.save", {{"doc", doc}, {"study", {{"name", "Buckling"}, {"type", "buckling"}}}})), ContainsSubstring("modal"));
  Json bad = barStudy();
  bad["constraints"][0]["dofs"] = {nullptr, nullptr, nullptr};
  CHECK_THAT(errorOf(call(session, "study.save", {{"doc", doc}, {"study", bad}})), ContainsSubstring("one component at least"));

  // A body without a material is solved as the library's structural steel, E 210 GPa (EN 1993-1-1 3.2.6).
  CHECK(std::string(model::simulationDefaultMaterial) == "Steel S235JR");
  CHECK(call(session, "study.check", {{"doc", doc}, {"study", "tension"}})["problems"].empty());
  const Json summary = solved(session, doc, "Tension");
  CHECK_THAT(summary["fields"]["displacementX"]["max"].get<double>(), WithinRel(1000.0 * 100.0 / (210000.0 * 100.0), 1e-6));

  const std::string content = call(session, "doc.save", {{"doc", doc}})["content"].get<std::string>();
  const auto copy = call(session, "doc.load", {{"content", content}})["doc"].get<std::uint32_t>();
  CHECK(call(session, "doc.state", {{"doc", copy}})["studies"] == state["studies"]);
  REQUIRE(errorOf(call(session, "study.delete", {{"doc", doc}, {"name", "TENSION"}})).empty());
  CHECK(call(session, "doc.state", {{"doc", doc}})["studies"].empty());
}

TEST_CASE("a bar in tension: exact stress and stretch, balanced reactions, the same on 1 and 4 threads") {
  Session session("test");
  const auto doc = steelBlock(session, 100.0, 10.0, 10.0);
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", barStudy()}})).empty());
  const Json mesh = call(session, "mesh.generate", {{"doc", doc}, {"study", "Tension"}});
  INFO(mesh.dump());
  REQUIRE(mesh["failed"].empty());
  const Json& report = mesh["bodies"][0];
  CHECK(report["nodes"].get<int>() > 100);
  CHECK_THAT(report["volume"].get<double>(), WithinRel(10000.0, 0.005));
  CHECK(report["quality"]["jacobianMin"].get<double>() > 0);

  const Json summary = solved(session, doc, "Tension", 1);
  checkBalanced(summary);
  CHECK(summary["method"] == "cholmod");
  // sigma = F / A, delta = F L / (E A), exact with any mesh of parabolic tetrahedra.
  CHECK_THAT(summary["fields"]["vonMises"]["max"].get<double>(), WithinRel(10.0e6, 1e-6));
  CHECK_THAT(summary["fields"]["vonMises"]["min"].get<double>(), WithinRel(10.0e6, 1e-6));
  CHECK_THAT(summary["fields"]["principal1"]["max"].get<double>(), WithinRel(10.0e6, 1e-6));
  CHECK_THAT(summary["fields"]["displacementX"]["max"].get<double>(), WithinRel(1000.0 * 100.0 / (210000.0 * 100.0), 1e-6));
  CHECK_THAT(summary["fields"]["displacementX"]["maxAt"]["point"][0].get<double>(), WithinRel(100.0, 1e-9));
  const Json one = field(session, doc, "Tension", "displacement");

  // Another load name solves again on the same mesh.
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", barStudy("Pull again")}})).empty());
  CHECK(call(session, "results.summary", {{"doc", doc}, {"study", "Tension"}})["current"] == false);
  const Json again = solved(session, doc, "Tension", 4);
  CHECK(again["threads"] == 4);
  const Json four = field(session, doc, "Tension", "displacement");
  REQUIRE(one.size() == four.size());
  for (std::size_t k = 0; k < one.size(); ++k) {
    CHECK(std::abs(one[k].get<double>() - four[k].get<double>()) <= 1e-8 * summary["fields"]["displacement"]["max"].get<double>());
  }
  const Json surface = call(session, "mesh.surface", {{"doc", doc}, {"study", "Tension"}});
  CHECK(surface["positions"].size() == 3 * one.size());
  CHECK(surface["faces"].size() == 6);
}

TEST_CASE("a plane cuts a tetrahedron with two corners each side in a quad turning about the normal") {
  simulation::TetMesh mesh;
  mesh.nodes = {{0, 0, 0}, {1, 0, 0}, {0, 1, 0}, {0, 0, 1}};
  mesh.tets = {{0, 1, 2, 3, 0, 0, 0, 0, 0, 0}};
  const double r = 1 / std::numbers::sqrt2;
  const simulation::Section cut = simulation::section(mesh, {0.25, 0.25, 0}, {r, r, 0});
  REQUIRE(cut.points.size() == 4);
  REQUIRE(cut.triangles.size() == 2);
  double area = 0;
  for (const auto& t : cut.triangles) {
    const auto& a = cut.points[t[0]].at;
    const auto& b = cut.points[t[1]].at;
    const auto& c = cut.points[t[2]].at;
    const std::array<double, 3> u{b[0] - a[0], b[1] - a[1], b[2] - a[2]};
    const std::array<double, 3> v{c[0] - a[0], c[1] - a[1], c[2] - a[2]};
    const std::array<double, 3> n{u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]};
    CHECK(n[0] * r + n[1] * r > 0);
    area += std::hypot(n[0], n[1], n[2]) / 2;
  }
  // A rectangle of sqrt(0.5) by 0.5.
  CHECK_THAT(area, WithinRel(0.5 / std::numbers::sqrt2, 1e-12));
  for (const auto& p : cut.points) {
    CHECK_THAT(p.at[0] + p.at[1], WithinRel(0.5, 1e-12));
  }
  CHECK(simulation::section(mesh, {2, 0, 0}, {1, 0, 0}).triangles.empty());
}

TEST_CASE("a section of the bar in tension: its area, the stress on it and its stretch") {
  Session session("test");
  const auto doc = steelBlock(session, 100.0, 10.0, 10.0);
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", barStudy()}})).empty());
  solved(session, doc, "Tension", 1);
  const Json cut = call(session, "results.section", {{"doc", doc}, {"study", "Tension"}, {"field", "vonMises"}, {"origin", {50, 5, 5}}, {"normal", {2, 0, 0}}});
  REQUIRE(errorOf(cut).empty());
  const auto& p = cut["positions"];
  const auto& t = cut["triangles"];
  REQUIRE(t.size() >= 6);
  REQUIRE(cut["values"].size() * 3 == p.size());
  REQUIRE(cut["deformation"].size() == p.size());
  double area = 0;
  for (std::size_t k = 0; k < t.size(); k += 3) {
    std::array<std::array<double, 3>, 3> c{};
    for (std::size_t j = 0; j < 3; ++j) {
      for (std::size_t i = 0; i < 3; ++i) {
        c[j][i] = p[3 * t[k + j].get<std::size_t>() + i].get<double>();
      }
    }
    // Turning about +X, the normal given.
    area += ((c[1][1] - c[0][1]) * (c[2][2] - c[0][2]) - (c[1][2] - c[0][2]) * (c[2][1] - c[0][1])) / 2;
  }
  CHECK_THAT(area, WithinRel(100.0, 1e-9));
  for (std::size_t k = 0; k < cut["values"].size(); ++k) {
    CHECK_THAT(p[3 * k].get<double>(), WithinRel(50.0, 1e-12));
    CHECK_THAT(cut["values"][k].get<double>(), WithinRel(10.0e6, 1e-6));
    // delta = F x / (E A) at x = 50.
    CHECK_THAT(cut["deformation"][3 * k].get<double>(), WithinRel(1000.0 * 50.0 / (210000.0 * 100.0), 1e-4));
  }
  CHECK_THAT(errorOf(call(session, "results.section", {{"doc", doc}, {"study", "Tension"}, {"field", "deformation"}, {"origin", {50, 5, 5}}, {"normal", {1, 0, 0}}})), ContainsSubstring("scalar field"));
}

TEST_CASE("a cantilever under a tip load bends as beam theory says") {
  Session session("test");
  const auto doc = steelBlock(session, 100.0, 10.0, 10.0);
  const Json study = {{"name", "Cantilever"},
                      {"mesh", {{"size", 2.5}}},
                      {"constraints", Json::array({Json{{"name", "Wall"}, {"type", "fixed"}, {"faces", Json::array({"box:1:xmin"})}}})},
                      {"loads", Json::array({Json{{"name", "Tip"}, {"type", "force"}, {"faces", Json::array({"box:1:xmax"})}, {"mode", "direction"}, {"direction", {0.0, 0.0, -2.0}}, {"magnitude", 100.0}}})}};
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
  const Json summary = solved(session, doc, "Cantilever");
  checkBalanced(summary);
  CHECK_THAT(summary["reactions"][0]["force"][2].get<double>(), WithinRel(100.0, 1e-6));
  // Timoshenko: P L^3 / (3 E I) + P L / (k G A), 0.1920 mm; the clamped end of a solid adds a little stiffness.
  CHECK_THAT(-summary["fields"]["displacementZ"]["min"].get<double>(), WithinRel(0.1920, 0.03));
  // Bending stress P (L - x) c / I on the top face, at mid-span.
  const Json surface = call(session, "mesh.surface", {{"doc", doc}, {"study", "Cantilever"}});
  const Json stress = field(session, doc, "Cantilever", "vonMises");
  std::size_t best = 0;
  double bestDistance = 1e9;
  for (std::size_t v = 0; v < stress.size(); ++v) {
    const double d = std::hypot(surface["positions"][3 * v].get<double>() - 50.0, surface["positions"][3 * v + 1].get<double>() - 5.0,
                                surface["positions"][3 * v + 2].get<double>() - 10.0);
    if (d < bestDistance) {
      bestDistance = d;
      best = v;
    }
  }
  const double x = surface["positions"][3 * best].get<double>();
  CHECK_THAT(stress[best].get<double>(), WithinRel(100.0 * (100.0 - x) * 5.0 / (10.0 * 1000.0 / 12.0) * 1e6, 0.05));
}

TEST_CASE("the default mesh bends the cantilever as beam theory says, and halving the size multiplies the elements") {
  Session session("test");
  const auto doc = steelBlock(session, 100.0, 10.0, 10.0);
  Json study = {{"name", "Cantilever"},
                {"constraints", Json::array({Json{{"name", "Wall"}, {"type", "fixed"}, {"faces", Json::array({"box:1:xmin"})}}})},
                {"loads", Json::array({Json{{"name", "Tip"}, {"type", "force"}, {"faces", Json::array({"box:1:xmax"})}, {"mode", "direction"}, {"direction", {0.0, 0.0, -2.0}}, {"magnitude", 100.0}}})}};
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
  CHECK_THAT(call(session, "mesh.state", {{"doc", doc}, {"study", "Cantilever"}})["defaultSize"].get<double>(), WithinRel(5.05, 1e-12));
  const Json summary = solved(session, doc, "Cantilever");
  // Timoshenko, as on the finer mesh above.
  CHECK_THAT(-summary["fields"]["displacementZ"]["min"].get<double>(), WithinRel(0.1920, 0.03));
  const Json report = call(session, "mesh.state", {{"doc", doc}, {"study", "Cantilever"}});
  // The bar's volume over its area, under the study's 0.05 x diagonal and above 0.02 x its own.
  CHECK_THAT(report["bodies"][0]["size"].get<double>(), WithinRel(10000.0 / 4200.0, 1e-6));
  CHECK(report["bodies"][0]["quality"]["jacobianMin"].get<double>() > 0);
  const std::size_t coarse = report["bodies"][0]["elements"].get<std::size_t>();
  study["mesh"] = {{"size", 0.5 * 10000.0 / 4200.0}};
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
  const std::size_t fine = call(session, "mesh.generate", {{"doc", doc}, {"study", "Cantilever"}})["bodies"][0]["elements"].get<std::size_t>();
  INFO(coarse << " then " << fine);
  CHECK(fine > 4 * coarse);
}

TEST_CASE("a body's automatic size is the study's, down to its volume over its area, never under a tenth of the study's nor 0.02 x its diagonal") {
  using model::simulation::bodySize;
  // A 100 mm cube: V / A = 16.7 mm, above the study's 0.05 x 173 mm.
  CHECK_THAT(bodySize(8.66, 1e6, 6e4, 173.2), WithinRel(8.66, 1e-12));
  // A 100 x 100 x 10 plate in a study of twice its box: about half its thickness.
  CHECK_THAT(bodySize(14.2, 1e5, 2.4e4, 142.1), WithinRel(1e5 / 2.4e4, 1e-12));
  // A 100 x 100 x 2 sheet alone: 0.02 x its diagonal, not its volume over its area.
  CHECK_THAT(bodySize(7.07, 2e4, 2.08e4, 141.4), WithinRel(0.02 * 141.4, 1e-12));
  // A 1 mm sheet, small in the study: held at a tenth of the study's size.
  CHECK_THAT(bodySize(7.1, 1e3, 2.04e3, 31.6), WithinRel(0.71, 1e-12));
  CHECK(bodySize(7.1, 0, 0, 10.0) == 7.1);
}

TEST_CASE("a slender 500 x 10 x 10 bar meshes at a typed size of half its width and finer") {
  Session session("test");
  const auto doc = steelBlock(session, 500.0, 10.0, 10.0);
  for (const double size : {5.0, 3.0, 4.0, 4.96, 5.05, 2.98}) {
    Json study = barStudy();
    study["mesh"] = {{"size", size}};
    REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
    const Json meshed = call(session, "mesh.generate", {{"doc", doc}, {"study", "Tension"}});
    INFO(size << ": " << meshed.dump().substr(0, 1500));
    REQUIRE(meshed["failed"].empty());
    CHECK_THAT(meshed["bodies"][0]["volume"].get<double>(), WithinRel(50000.0, 1e-6));
  }
}

TEST_CASE("Hertz's patch: a sphere on a half-space, parallel cylinders, and none for conforming faces") {
  using namespace model::simulation;
  // Two steels of 210 GPa and 0.3: E* = E / (2 (1 - nu^2)).
  const double e = reducedModulus(210000.0, 0.3, 210000.0, 0.3);
  CHECK_THAT(e, WithinRel(210000.0 / (2 * 0.91), 1e-12));
  // Wikipedia, Contact mechanics, sphere on a half-space: R 10 mm, 10 kN, a = (3 F R / (4 E*))^(1/3), the campaign's reference.
  const std::optional<double> sphere = hertzHalfWidth(10000.0, e, 0.1, 0.1, 0.0);
  REQUIRE(sphere.has_value());
  CHECK_THAT(sphere.value_or(0), WithinRel(0.8662391053409028, 1e-12));
  // Parallel cylinders, p0 = (E* F / (pi L R))^(1/2), and the half-width of the half-ellipse carrying F: a = 2 F / (pi L p0).
  const double p0 = std::sqrt(e * 1000.0 / (std::numbers::pi * 20.0 * 5.0));
  const std::optional<double> cylinders = hertzHalfWidth(1000.0, e, 0.2, 0.0, 20.0);
  REQUIRE(cylinders.has_value());
  CHECK_THAT(cylinders.value_or(0), WithinRel(2 * 1000.0 / (std::numbers::pi * 20.0 * p0), 1e-12));
  CHECK_FALSE(hertzHalfWidth(1000.0, e, 0.0, 0.0, 20.0).has_value());
  CHECK_FALSE(hertzHalfWidth(0.0, e, 0.1, 0.1, 0.0).has_value());
  CHECK_FALSE(hertzHalfWidth(1000.0, e, 0.2, 0.0, 0.0).has_value());
  const std::optional<ContactZone> ball = contactZone({0, 0, 0}, {0, 0, 0}, 0.9);
  REQUIRE(ball.has_value());
  const ContactZone zone = ball.value_or(ContactZone{});
  CHECK_THAT(zone.size, WithinRel(0.3, 1e-12));
  CHECK_THAT(zone.radius, WithinRel(2.7, 1e-12));
  const std::vector<std::array<double, 4>> points = zonePoints(zone, 100000);
  // The ball of 2.7 filled at a spacing of 0.3: about its volume over 0.3^3.
  CHECK(points.size() > 2000);
  CHECK(points.size() < 4000);
  CHECK(std::ranges::all_of(points, [](const auto& p) { return std::hypot(p[0], p[1], p[2]) <= 2.7 + 1e-9 && p[3] == 0.3; }));
  CHECK(zonePoints(zone, 500).size() <= 500);
  // A long line is coarsened to hold the element cap.
  const std::optional<ContactZone> along = contactZone({0, 0, 0}, {1000, 0, 0}, 0.9);
  REQUIRE(along.has_value());
  const ContactZone line = along.value_or(ContactZone{});
  CHECK(line.size > 0.3);
  CHECK_THAT(std::numbers::pi * 2.7 * 2.7 * (1000 + 4 * 2.7 / 3) * 6 * std::numbers::sqrt2 / std::pow(line.size, 3), WithinRel(zoneElements, 1e-9));
}

TEST_CASE("a frictionless sphere on a block is meshed finer round the touch, at a third of Hertz's radius") {
  Session session("test");
  const auto doc = newPart(session, "Ball");
  REQUIRE(call(session, "feature.add", {{"doc", doc}, {"type", "sphere"}, {"params", {{"center", {10.0, 10.0, 15.0}}, {"diameter", 10.0}}}}).contains("id"));
  REQUIRE(call(session, "feature.add", {{"doc", doc}, {"type", "block"}, {"params", {{"dx", 20.0}, {"dy", 20.0}, {"dz", 10.0}}}}).contains("id"));
  Json names = Json::array();
  const Json state = call(session, "doc.state", {{"doc", doc}});
  for (const Json& body : state["bodies"]) {
    names.push_back(body["name"]);
  }
  REQUIRE(names.size() == 2);
  const Json steel = {{"name", "Bench steel"}, {"category", "Steel"}, {"density", 7850.0}, {"youngsModulus", modulus}, {"poissonRatio", 0.3}, {"thermalExpansion", 12e-6}, {"color", {0.5, 0.5, 0.5}}};
  REQUIRE(errorOf(call(session, "material.save", {{"doc", doc}, {"material", steel}})).empty());
  REQUIRE(errorOf(call(session, "material.assign", {{"doc", doc}, {"bodies", names}, {"material", "Bench steel"}})).empty());
  const Json faceNames = call(session, "doc.names", {{"doc", doc}})["faces"];
  Json ball = Json::array();
  const Json spheres = call(session, "select.query", {{"doc", doc}, {"kind", "face"}, {"surface", Json::array({"sphere"})}});
  for (const Json& id : spheres["ids"]) {
    ball.push_back(faceNames[id.get<std::size_t>() - 1]);
  }
  REQUIRE(!ball.empty());
  Json top = Json::array();
  for (const Json& name : faceNames) {
    if (name.get<std::string>().ends_with(":zmax")) {
      top.push_back(name);
    }
  }
  REQUIRE(top.size() == 1);
  const auto zonesOf = [&](const std::string& type) {
    const Json study = {{"name", "Press"},
                        {"loads", Json::array({Json{{"name", "Push"}, {"type", "force"}, {"faces", ball}, {"mode", "components"}, {"components", {0.0, 0.0, -1000.0}}}})},
                        {"connections", {{"regions", Json::array({Json{{"name", "Touch"}, {"type", type}, {"contact", ball}, {"target", top}, {"searchDistance", 0.5}}})}}}};
    REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
    return call(session, "mesh.state", {{"doc", doc}, {"study", "Press"}})["contactZones"];
  };
  CHECK(zonesOf("bonded").empty());
  const std::size_t plain = call(session, "mesh.generate", {{"doc", doc}, {"study", "Press"}})["bodies"][1]["elements"].get<std::size_t>();
  const Json zones = zonesOf("frictionless");
  INFO(zones.dump());
  REQUIRE(zones.size() == 1);
  // R 5 mm, 1000 N, E* = E / (2 (1 - nu^2)) in MPa.
  const double a = std::cbrt(3 * 1000.0 * 5.0 / (4 * 210000.0 / (2 * 0.91)));
  CHECK_THAT(zones[0]["size"].get<double>(), WithinRel(a / 3, 1e-4));
  CHECK_THAT(zones[0]["radius"].get<double>(), WithinRel(3 * a, 1e-4));
  for (std::size_t c = 0; c < 3; ++c) {
    CHECK_THAT(zones[0]["from"][c].get<double>(), WithinRel(std::array{10.0, 10.0, 10.0}[c], 1e-4));
  }
  CHECK(zones[0]["bodies"].size() == 2);
  const Json meshed = call(session, "mesh.generate", {{"doc", doc}, {"study", "Press"}});
  INFO(meshed.dump().substr(0, 1500));
  REQUIRE(meshed["failed"].empty());
  const std::size_t zoned = meshed["bodies"][1]["elements"].get<std::size_t>();
  INFO(plain << " then " << zoned);
  CHECK(zoned > plain + 1000);
  CHECK(zoned < 40 * plain);
}

TEST_CASE("a sheet alone is meshed at 0.02 x its diagonal, not refined down to its thickness") {
  Session session("test");
  const auto doc = steelBlock(session, 200.0, 100.0, 2.0);
  Json study = barStudy();
  study["mesh"] = Json::object();
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
  const double diagonal = std::sqrt(200.0 * 200.0 + 100.0 * 100.0 + 4.0);
  // Rounded to three digits.
  CHECK_THAT(call(session, "mesh.state", {{"doc", doc}, {"study", "Tension"}})["defaultSize"].get<double>(), WithinRel(0.05 * diagonal, 5e-3));
  const Json meshed = call(session, "mesh.generate", {{"doc", doc}, {"study", "Tension"}});
  REQUIRE(meshed["failed"].empty());
  const Json report = call(session, "mesh.state", {{"doc", doc}, {"study", "Tension"}});
  CHECK_THAT(report["bodies"][0]["size"].get<double>(), WithinRel(0.02 * diagonal, 1e-6));
  CHECK_THAT(meshed["bodies"][0]["volume"].get<double>(), WithinRel(200.0 * 100.0 * 2.0, 1e-3));
  CHECK(report["bodies"][0]["quality"]["jacobianMin"].get<double>() > 0);
  INFO(meshed["bodies"][0]["elements"].get<std::size_t>());
  CHECK(meshed["bodies"][0]["elements"].get<std::size_t>() < 40000);
}

TEST_CASE("the mesher is asked the span angle, the growth rate and a least size of one hundredth of the element size") {
  Session session("test");
  const auto doc = steelBlock(session, 100.0, 10.0, 10.0);
  const auto asked = std::filesystem::temp_directory_path() / ("monge3d-asked-" + std::to_string(::getpid()) + ".json");
  ::setenv("MONGE3D_MESHER", fakeMesher("asked", "cp \"$1\" '" + asked.string() + "'; exit 1").c_str(), 1);
  const auto ask = [&](const Json& mesh) {
    Json study = barStudy();
    study["mesh"] = mesh;
    REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
    call(session, "mesh.generate", {{"doc", doc}, {"study", "Tension"}});
    std::ifstream in(asked);
    return Json::parse(in);
  };
  // Coarse spans 91 to 60 degrees: the radius over the chord of its middle, 75.5.
  const Json coarse = ask(Json::object());
  CHECK_THAT(coarse["size"].get<double>(), WithinRel(10000.0 / 4200.0, 1e-6));
  CHECK_THAT(coarse["curvature"].get<double>(), WithinRel(1 / (2 * std::sin(75.5 / 2 * std::numbers::pi / 180)), 1e-9));
  CHECK_THAT(coarse["grading"].get<double>(), WithinRel(0.85, 1e-9));
  CHECK_THAT(coarse["minSize"].get<double>(), WithinRel(0.01 * coarse["size"].get<double>(), 1e-9));
  CHECK(coarse["elementsPerEdge"] == 1.0);
  const Json fine = ask({{"size", 4.0}, {"spanAngle", "fine"}, {"growthRate", 1.2}});
  CHECK(fine["size"] == 4.0);
  CHECK_THAT(fine["curvature"].get<double>(), WithinRel(1 / (2 * std::sin(24.0 / 2 * std::numbers::pi / 180)), 1e-9));
  CHECK_THAT(fine["grading"].get<double>(), WithinRel(0.2, 1e-9));
  CHECK_THAT(fine["minSize"].get<double>(), WithinRel(0.04, 1e-9));
  CHECK_THAT(ask({{"spanAngle", "medium"}})["curvature"].get<double>(), WithinRel(1 / (2 * std::sin(49.5 / 2 * std::numbers::pi / 180)), 1e-9));
  ::unsetenv("MONGE3D_MESHER");
  std::filesystem::remove(asked);
}

TEST_CASE("a thick cylinder under internal pressure follows Lame") {
  Session session("test");
  const auto doc = newPart(session, "Ring");
  REQUIRE(errorOf(call(session, "feature.add", {{"doc", doc}, {"type", "cylinder"}, {"params", {{"diameter", 200.0}, {"height", 20.0}}}})).empty());
  REQUIRE(errorOf(call(session, "feature.add", {{"doc", doc}, {"type", "cylinder"}, {"params", {{"point", {0.0, 0.0, -5.0}}, {"diameter", 100.0}, {"height", 30.0}, {"boolean", "subtract"}}}})).empty());
  REQUIRE(errorOf(call(session, "feature.add", {{"doc", doc}, {"type", "block"}, {"params", {{"origin", {0.0, 0.0, -10.0}}, {"dx", 120.0}, {"dy", 120.0}, {"dz", 40.0}, {"boolean", "intersect"}}}})).empty());
  giveSteel(session, doc);
  const Json study = {{"name", "Lame"},
                      {"mesh", {{"size", 6.0}}},
                      {"constraints",
                       {held("Sym X", "box:3:xmin", {0.0, nullptr, nullptr}), held("Sym Y", "box:3:ymin", {nullptr, 0.0, nullptr}),
                        held("Base", "cylinder:1:start", {nullptr, nullptr, 0.0})}},
                      {"loads", Json::array({Json{{"name", "Inside"}, {"type", "pressure"}, {"faces", Json::array({"cylinder:2:wall"})}, {"pressure", 10.0e6}}})}};
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
  const Json summary = solved(session, doc, "Lame");
  const double volume = std::numbers::pi / 4 * (100.0 * 100.0 - 50.0 * 50.0) * 20.0;
  CHECK_THAT(summary["mesh"]["bodies"][0]["volume"].get<double>(), WithinRel(volume, 0.005));
  checkBalanced(summary);

  // a = 50, b = 100, p = 10 MPa: hoop stress p (b2 + a2) / (b2 - a2) at the bore, radial displacement
  // [(1 - nu) A a + (1 + nu) B / a] / E with A = p a2 / (b2 - a2), B = A b2.
  const double a = 50.0;
  const double b = 100.0;
  const double coefficient = 10.0 * a * a / (b * b - a * a);
  const double hoop = 10.0 * (b * b + a * a) / (b * b - a * a) * 1e6;
  const double radial = (0.7 * coefficient * a + 1.3 * coefficient * b * b / a) / 210000.0;
  const Json surface = call(session, "mesh.surface", {{"doc", doc}, {"study", "Lame"}});
  const Json first = field(session, doc, "Lame", "principal1");
  const Json moved = field(session, doc, "Lame", "deformation");
  double stressSum = 0;
  double radialSum = 0;
  int count = 0;
  for (std::size_t v = 0; v < first.size(); ++v) {
    const double px = surface["positions"][3 * v].get<double>();
    const double py = surface["positions"][3 * v + 1].get<double>();
    const double angle = std::atan2(py, px) * 180 / std::numbers::pi;
    if (std::abs(std::hypot(px, py) - a) < 0.05 && angle > 15 && angle < 75) {
      stressSum += first[v].get<double>();
      radialSum += (moved[3 * v].get<double>() * px + moved[3 * v + 1].get<double>() * py) / a;
      ++count;
    }
  }
  REQUIRE(count > 3);
  CHECK_THAT(stressSum / count, WithinRel(hoop, 0.03));
  CHECK_THAT(radialSum / count, WithinRel(radial, 0.02));
}

TEST_CASE("a study that leaves the part free to move is refused, naming the motions") {
  Session session("test");
  const auto doc = steelBlock(session, 40.0, 10.0, 10.0);
  const Json study = {{"name", "Loose"},
                      {"mesh", {{"size", 5.0}}},
                      {"constraints", Json::array({held("Slide", "box:1:xmin", {0.0, nullptr, nullptr})})},
                      {"loads", Json::array({Json{{"name", "Push"}, {"type", "pressure"}, {"faces", Json::array({"box:1:xmax"})}, {"pressure", 1.0e6}}})}};
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
  const std::string refused = errorOf(call(session, "solve.run", {{"doc", doc}, {"study", "Loose"}}));
  CHECK_THAT(refused, ContainsSubstring("is free to move"));
  CHECK_THAT(refused, ContainsSubstring("translation along Y"));
  CHECK_THAT(refused, ContainsSubstring("translation along Z"));
  CHECK_THAT(refused, ContainsSubstring("rotation about X"));
  CHECK(call(session, "results.summary", {{"doc", doc}, {"study", "Loose"}}).contains("error"));

  const Json bare = {{"name", "Bare"}, {"loads", study["loads"]}};
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", bare}})).empty());
  CHECK_THAT(errorOf(call(session, "solve.run", {{"doc", doc}, {"study", "Bare"}})), ContainsSubstring("no constraint"));
}

TEST_CASE("bodies meshed a few at a time keep their meshes for the whole study, which meshes the others only") {
  Session session("test");
  const auto doc = blockPart(session, "Pair", 40.0, 20.0, 10.0);
  REQUIRE(call(session, "feature.add", {{"doc", doc}, {"type", "block"}, {"params", {{"origin", {60.0, 0.0, 0.0}}, {"dx", 20.0}, {"dy", 20.0}, {"dz", 30.0}}}})["id"] == 2);
  const Json study = {{"name", "Pair"}, {"mesh", {{"size", 5.0}, {"curvature", 50.0}, {"controls", Json::array()}}}};
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
  const Json state = call(session, "mesh.state", {{"doc", doc}, {"study", "Pair"}});
  REQUIRE(state["studyBodies"].size() == 2);
  CHECK(state["threads"].get<int>() >= 1);
  const std::string second = state["studyBodies"][1].get<std::string>();

  const Json batch = call(session, "mesh.generate", {{"doc", doc}, {"study", "Pair"}, {"bodies", {second}}});
  REQUIRE(batch["bodies"].size() == 1);
  CHECK(batch["failed"].empty());
  CHECK(batch["bodies"][0]["body"] == second);
  REQUIRE(batch["surface"]["bodies"].size() == 1);
  CHECK(batch["surface"]["bodies"][0]["body"] == second);
  CHECK(batch["surface"]["faces"].size() == 6);
  CHECK_THAT(batch["bodies"][0]["volume"].get<double>(), WithinRel(12000.0, 1e-9));
  CHECK(call(session, "mesh.state", {{"doc", doc}, {"study", "Pair"}})["current"] == false);

  const Json whole = call(session, "mesh.generate", {{"doc", doc}, {"study", "Pair"}});
  REQUIRE(whole["bodies"].size() == 2);
  CHECK(whole["failed"].empty());
  CHECK(whole["bodies"][1] == batch["bodies"][0]);
  CHECK_THAT(whole["bodies"][0]["volume"].get<double>(), WithinRel(8000.0, 1e-9));
  const Json surface = call(session, "mesh.surface", {{"doc", doc}, {"study", "Pair"}});
  CHECK(surface["bodies"].size() == 2);
  CHECK(surface["faces"].size() == 12);
  CHECK(surface["bodies"][1]["triangleCount"] == batch["surface"]["bodies"][0]["triangleCount"]);
  // Both meshed again side by side: each body gets its own mesh.
  Json finer = study;
  finer["mesh"]["size"] = 4.0;
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", finer}})).empty());
  const Json both = call(session, "mesh.generate", {{"doc", doc}, {"study", "Pair"}});
  REQUIRE(both["bodies"].size() == 2);
  CHECK(both["failed"].empty());
  CHECK_THAT(both["bodies"][0]["volume"].get<double>(), WithinRel(8000.0, 1e-9));
  CHECK_THAT(both["bodies"][1]["volume"].get<double>(), WithinRel(12000.0, 1e-9));
  CHECK(errorOf(call(session, "mesh.generate", {{"doc", doc}, {"study", "Pair"}, {"bodies", {"no such body"}}})) != "");
}

TEST_CASE("a streamed meshing sends one frame per body as it is done, with that body's surface", "[simulation][progress]") {
  Session session("test");
  std::vector<Json> frames;
  // A throttle longer than the call: only the frames that must not be lost come through within the stage.
  session.onProgress(
      [&frames](const std::vector<std::byte>& frame) {
        protocol::Reader in(frame);
        in.u32();
        CHECK(in.u16() == static_cast<std::uint16_t>(protocol::Status::Progress));
        in.u16();
        frames.push_back(Json::parse(in.string()));
      },
      std::chrono::milliseconds(60000));
  const auto doc = blockPart(session, "Three", 40.0, 20.0, 10.0);
  REQUIRE(call(session, "feature.add", {{"doc", doc}, {"type", "block"}, {"params", {{"origin", {60.0, 0.0, 0.0}}, {"dx", 20.0}, {"dy", 20.0}, {"dz", 30.0}}}})["id"] == 2);
  REQUIRE(call(session, "feature.add", {{"doc", doc}, {"type", "block"}, {"params", {{"origin", {120.0, 0.0, 0.0}}, {"dx", 20.0}, {"dy", 20.0}, {"dz", 20.0}}}})["id"] == 3);
  Json study = {{"name", "Three"}, {"mesh", {{"size", 5.0}, {"curvature", 50.0}, {"controls", Json::array()}}}};
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
  const Json names = call(session, "mesh.state", {{"doc", doc}, {"study", "Three"}})["studyBodies"];
  REQUIRE(names.size() == 3);

  const auto bodyFrames = [&frames] {
    std::vector<Json> found;
    for (const Json& frame : frames) {
      if (frame.contains("body")) {
        found.push_back(frame);
      }
    }
    return found;
  };
  const Json whole = call(session, "mesh.generate", {{"doc", doc}, {"study", "Three"}, {"stream", true}});
  INFO(whole["failed"].dump());
  REQUIRE(whole["failed"].empty());
  const Json surface = call(session, "mesh.surface", {{"doc", doc}, {"study", "Three"}});
  const std::vector<Json> done = bodyFrames();
  REQUIRE(done.size() == 3);
  std::set<std::string> seen;
  for (std::size_t k = 0; k < done.size(); ++k) {
    const Json& frame = done[k];
    CHECK(frame["stage"] == "meshing");
    CHECK(frame["done"] == k + 1);
    CHECK(frame["total"] == 3);
    CHECK_FALSE(frame.contains("kept"));
    CHECK_FALSE(frame.contains("error"));
    const std::string name = frame["body"].get<std::string>();
    CHECK(seen.insert(name).second);
    CHECK(std::ranges::none_of(frame["meshing"], [&](const Json& other) { return other == name; }));
    REQUIRE(frame["surface"]["bodies"].size() == 1);
    CHECK(frame["surface"]["bodies"][0]["body"] == name);
    CHECK(frame["surface"]["faces"].size() == 6);
    const auto rank = static_cast<std::size_t>(std::ranges::find(names, Json(name)) - names.begin());
    REQUIRE(rank < 3);
    CHECK(frame["surface"]["bodies"][0]["triangleCount"] == surface["bodies"][rank]["triangleCount"]);
  }
  // A body is named under way before its own frame comes.
  for (const Json& frame : done) {
    const auto at = std::ranges::find(frames, frame);
    CHECK(std::any_of(frames.begin(), at, [&](const Json& earlier) {
      return earlier.contains("meshing") && std::ranges::any_of(earlier["meshing"], [&](const Json& n) { return n == frame["body"]; });
    }));
  }

  // The third block made taller: the two others come first, taken as they were, then the one meshed again.
  REQUIRE(errorOf(call(session, "feature.update", {{"doc", doc}, {"id", 3}, {"params", {{"origin", {120.0, 0.0, 0.0}}, {"dx", 20.0}, {"dy", 20.0}, {"dz", 30.0}}}})).empty());
  frames.clear();
  REQUIRE(call(session, "mesh.generate", {{"doc", doc}, {"study", "Three"}, {"stream", true}})["failed"].empty());
  const std::vector<Json> again = bodyFrames();
  REQUIRE(again.size() == 3);
  CHECK(again[0]["kept"] == true);
  CHECK(again[1]["kept"] == true);
  CHECK_FALSE(again[2].contains("kept"));
  CHECK(again[2]["body"] == names[2]);
  for (std::size_t k = 0; k < again.size(); ++k) {
    CHECK(again[k]["done"] == k + 1);
    CHECK(again[k]["surface"]["bodies"].size() == 1);
  }

  // Without `stream` the frames still name the bodies, without their surfaces.
  study["mesh"]["size"] = 4.0;
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
  frames.clear();
  REQUIRE(call(session, "mesh.generate", {{"doc", doc}, {"study", "Three"}})["failed"].empty());
  const std::vector<Json> plain = bodyFrames();
  REQUIRE(plain.size() == 3);
  CHECK(std::ranges::none_of(plain, [](const Json& frame) { return frame.contains("surface"); }));
}

TEST_CASE("a kept mesh serves only while its body's shape, the mesh settings and the size controls are those it was made with") {
  Session session("test");
  const auto doc = blockPart(session, "Pair", 40.0, 20.0, 10.0);
  REQUIRE(call(session, "feature.add", {{"doc", doc}, {"type", "block"}, {"params", {{"origin", {60.0, 0.0, 0.0}}, {"dx", 20.0}, {"dy", 20.0}, {"dz", 30.0}}}})["id"] == 2);
  Json study = {{"name", "Pair"}, {"mesh", {{"size", 5.0}, {"curvature", 50.0}, {"controls", Json::array()}}}};
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
  const Json first = call(session, "mesh.generate", {{"doc", doc}, {"study", "Pair"}});
  REQUIRE(first["bodies"].size() == 2);
  REQUIRE(first["failed"].empty());

  // The second block made taller: its mesh is made again, the first one's taken as it was.
  REQUIRE(errorOf(call(session, "feature.update", {{"doc", doc}, {"id", 2}, {"params", {{"origin", {60.0, 0.0, 0.0}}, {"dx", 20.0}, {"dy", 20.0}, {"dz", 40.0}}}})).empty());
  CHECK(call(session, "mesh.state", {{"doc", doc}, {"study", "Pair"}})["current"] == false);
  const std::string second = call(session, "mesh.state", {{"doc", doc}, {"study", "Pair"}})["studyBodies"][1].get<std::string>();
  const Json batch = call(session, "mesh.generate", {{"doc", doc}, {"study", "Pair"}, {"bodies", {second}}});
  REQUIRE(batch["bodies"].size() == 1);
  CHECK_THAT(batch["bodies"][0]["volume"].get<double>(), WithinRel(16000.0, 1e-9));
  const Json taller = call(session, "mesh.generate", {{"doc", doc}, {"study", "Pair"}});
  REQUIRE(taller["bodies"].size() == 2);
  CHECK(taller["bodies"][0] == first["bodies"][0]);
  CHECK(taller["bodies"][1] == batch["bodies"][0]);
  CHECK(taller["bodies"][1]["elements"].get<int>() > first["bodies"][1]["elements"].get<int>());

  // A finer size on a face of the first block: that block only is meshed again, with more elements.
  study["mesh"]["controls"] = Json::array({Json{{"type", "faceSize"}, {"size", 1.5}, {"refs", Json::array({"box:1:zmax"})}}});
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
  const Json controlled = call(session, "mesh.generate", {{"doc", doc}, {"study", "Pair"}});
  REQUIRE(controlled["bodies"].size() == 2);
  CHECK(controlled["failed"].empty());
  CHECK(controlled["bodies"][0]["elements"].get<int>() > 2 * first["bodies"][0]["elements"].get<int>());
  CHECK_THAT(controlled["bodies"][0]["volume"].get<double>(), WithinRel(8000.0, 1e-9));
  CHECK_THAT(controlled["bodies"][1]["volume"].get<double>(), WithinRel(16000.0, 1e-9));
  // The control is not on the second block: its mesh is kept as it was.
  CHECK(controlled["bodies"][1] == taller["bodies"][1]);
}

TEST_CASE("generated meshes are cleared for the whole study or some bodies, and a body is meshed again alone") {
  Session session("test");
  const auto doc = blockPart(session, "Pair", 40.0, 20.0, 10.0);
  REQUIRE(call(session, "feature.add", {{"doc", doc}, {"type", "block"}, {"params", {{"origin", {60.0, 0.0, 0.0}}, {"dx", 20.0}, {"dy", 20.0}, {"dz", 30.0}}}})["id"] == 2);
  Json study = {{"name", "Pair"}, {"mesh", {{"size", 5.0}, {"curvature", 50.0}, {"controls", Json::array()}}}};
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
  Json twin = study;
  twin["name"] = "Twin";
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", twin}})).empty());
  const auto state = [&](const std::string& name) { return call(session, "mesh.state", {{"doc", doc}, {"study", name}}); };
  const Json whole = call(session, "mesh.generate", {{"doc", doc}, {"study", "Pair"}});
  REQUIRE(whole["failed"].empty());
  const std::string first = whole["bodies"][0]["body"].get<std::string>();
  const std::string second = whole["bodies"][1]["body"].get<std::string>();
  const int firstElements = whole["bodies"][0]["elements"].get<int>();
  const int secondElements = whole["bodies"][1]["elements"].get<int>();
  CHECK(firstElements > 0);
  CHECK(secondElements > 0);
  CHECK(state("Twin")["current"] == true);

  const Json cleared = call(session, "mesh.clear", {{"doc", doc}, {"study", "Pair"}, {"bodies", {first}}});
  CHECK(cleared["bodies"] == Json::array({first}));
  Json after = state("Pair");
  CHECK(after["meshed"] == false);
  REQUIRE(after["bodies"].size() == 1);
  CHECK(after["bodies"][0]["body"] == second);
  CHECK(after["bodies"][0]["current"] == true);
  CHECK(after["bodies"][0]["elements"] == secondElements);
  const Json partial = call(session, "mesh.surface", {{"doc", doc}, {"study", "Pair"}});
  REQUIRE(partial["bodies"].size() == 1);
  CHECK(partial["faces"].size() == 6);
  // The other study keeps its own meshes.
  CHECK(state("Twin")["bodies"].size() == 2);

  const Json again = call(session, "mesh.generate", {{"doc", doc}, {"study", "Pair"}, {"bodies", {first}}});
  REQUIRE(again["bodies"].size() == 1);
  CHECK(again["bodies"][0]["elements"] == firstElements);
  CHECK_THAT(again["bodies"][0]["volume"].get<double>(), WithinRel(8000.0, 1e-9));
  after = state("Pair");
  CHECK(after["meshed"] == true);
  CHECK(after["current"] == true);
  CHECK(after["bodies"].size() == 2);

  // A finer size on a face of the second block: the first stays current, the second is out of date.
  study["mesh"]["controls"] = Json::array({Json{{"type", "faceSize"}, {"size", 1.5}, {"refs", Json::array({"box:2:zmax"})}}});
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
  after = state("Pair");
  CHECK(after["current"] == false);
  REQUIRE(after["bodies"].size() == 2);
  CHECK(after["bodies"][0]["current"] == true);
  CHECK(after["bodies"][1]["current"] == false);
  const Json remeshed = call(session, "mesh.generate", {{"doc", doc}, {"study", "Pair"}, {"bodies", {second}}});
  CHECK(remeshed["bodies"][0]["elements"].get<int>() > 2 * secondElements);
  CHECK_THAT(remeshed["bodies"][0]["volume"].get<double>(), WithinRel(12000.0, 1e-9));
  after = state("Pair");
  CHECK(after["current"] == true);
  CHECK(after["bodies"][0]["elements"] == firstElements);
  CHECK(after["bodies"][1]["elements"] == remeshed["bodies"][0]["elements"]);

  // Cleared whole: nothing is left, nor taken back from the other study, until meshed again.
  CHECK(call(session, "mesh.clear", {{"doc", doc}, {"study", "Pair"}})["bodies"].size() == 2);
  study["mesh"]["controls"] = Json::array();
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
  after = state("Pair");
  CHECK(after["meshed"] == false);
  CHECK(after["bodies"].empty());
  CHECK(errorOf(call(session, "mesh.surface", {{"doc", doc}, {"study", "Pair"}})) != "");
  CHECK(errorOf(call(session, "mesh.clear", {{"doc", doc}, {"study", "Pair"}, {"bodies", {"no such body"}}})) != "");
  const Json back = call(session, "mesh.generate", {{"doc", doc}, {"study", "Pair"}});
  REQUIRE(back["bodies"].size() == 2);
  CHECK(back["bodies"][0]["elements"] == firstElements);
  CHECK(back["bodies"][1]["elements"] == secondElements);
}

TEST_CASE("a body cleared stays unmeshed when another body of the study is generated, though another study holds its mesh") {
  Session session("test");
  const auto doc = blockPart(session, "Pair", 40.0, 20.0, 10.0);
  REQUIRE(call(session, "feature.add", {{"doc", doc}, {"type", "block"}, {"params", {{"origin", {60.0, 0.0, 0.0}}, {"dx", 20.0}, {"dy", 20.0}, {"dz", 30.0}}}})["id"] == 2);
  const Json study = {{"name", "Pair"}, {"mesh", {{"size", 5.0}, {"curvature", 50.0}, {"controls", Json::array()}}}};
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
  Json twin = study;
  twin["name"] = "Twin";
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", twin}})).empty());
  const Json whole = call(session, "mesh.generate", {{"doc", doc}, {"study", "Pair"}});
  REQUIRE(whole["failed"].empty());
  REQUIRE(call(session, "mesh.state", {{"doc", doc}, {"study", "Twin"}})["current"] == true);
  const std::string first = whole["bodies"][0]["body"].get<std::string>();
  const std::string second = whole["bodies"][1]["body"].get<std::string>();

  REQUIRE(errorOf(call(session, "mesh.clear", {{"doc", doc}, {"study", "Pair"}, {"bodies", {first}}})).empty());
  const Json reused = call(session, "mesh.generate", {{"doc", doc}, {"study", "Pair"}, {"bodies", {second}}});
  REQUIRE(reused["bodies"].size() == 1);
  CHECK(reused["bodies"][0]["elements"] == whole["bodies"][1]["elements"]);
  const Json after = call(session, "mesh.state", {{"doc", doc}, {"study", "Pair"}});
  CHECK(after["meshed"] == false);
  REQUIRE(after["bodies"].size() == 1);
  CHECK(after["bodies"][0]["body"] == second);
  CHECK(call(session, "mesh.surface", {{"doc", doc}, {"study", "Pair"}})["bodies"].size() == 1);

  // Meshed again, the cleared body takes the other study's mesh.
  const Json again = call(session, "mesh.generate", {{"doc", doc}, {"study", "Pair"}, {"bodies", {first}}});
  CHECK(again["bodies"][0]["elements"] == whole["bodies"][0]["elements"]);
  const Json back = call(session, "mesh.state", {{"doc", doc}, {"study", "Pair"}});
  CHECK(back["meshed"] == true);
  CHECK(back["current"] == true);
}

TEST_CASE("each boundary triangle is given the face it lies on: the area of each face's triangles is that face's") {
  Session session("test");
  const auto doc = blockPart(session, "Bored", 40.0, 30.0, 20.0);
  REQUIRE(errorOf(call(session, "feature.add",
                       {{"doc", doc}, {"type", "cylinder"}, {"params", {{"point", {20.0, 15.0, 0.0}}, {"diameter", 12.0}, {"height", 20.0}, {"boolean", "subtract"}}}}))
              .empty());
  const Json study = {{"name", "Bored"}, {"mesh", {{"size", 3.0}, {"curvature", 50.0}, {"controls", Json::array()}}}};
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
  const Json meshed = call(session, "mesh.generate", {{"doc", doc}, {"study", "Bored"}});
  REQUIRE(meshed["failed"].empty());
  const Json surface = call(session, "mesh.surface", {{"doc", doc}, {"study", "Bored"}});
  const Json& positions = surface["positions"];
  const Json& triangles = surface["triangles"];
  const auto corner = [&](std::size_t vertex) {
    return std::array<double, 3>{positions[3 * vertex].get<double>(), positions[3 * vertex + 1].get<double>(), positions[3 * vertex + 2].get<double>()};
  };
  // Six faces of the block, the bore's wall: seven, each with triangles.
  REQUIRE(surface["faces"].size() == 7);
  double sideAreas = 0.0;
  for (const Json& face : surface["faces"]) {
    REQUIRE(face["face"].is_string());
    REQUIRE(face["triangleCount"].get<std::size_t>() > 0);
    double area = 0.0;
    for (std::size_t t = face["firstTriangle"].get<std::size_t>(); t < face["firstTriangle"].get<std::size_t>() + face["triangleCount"].get<std::size_t>(); ++t) {
      const auto a = corner(triangles[3 * t].get<std::size_t>());
      const auto b = corner(triangles[3 * t + 1].get<std::size_t>());
      const auto c = corner(triangles[3 * t + 2].get<std::size_t>());
      const std::array<double, 3> u = {b[0] - a[0], b[1] - a[1], b[2] - a[2]};
      const std::array<double, 3> v = {c[0] - a[0], c[1] - a[1], c[2] - a[2]};
      area += 0.5 * std::sqrt(std::pow(u[1] * v[2] - u[2] * v[1], 2) + std::pow(u[2] * v[0] - u[0] * v[2], 2) + std::pow(u[0] * v[1] - u[1] * v[0], 2));
    }
    const std::string name = face["face"].get<std::string>();
    INFO(name);
    if (name.ends_with("zmin") || name.ends_with("zmax")) {
      CHECK_THAT(area, WithinRel(40.0 * 30.0 - std::numbers::pi * 36.0, 0.01));
    } else if (name.ends_with("xmin") || name.ends_with("xmax")) {
      CHECK_THAT(area, WithinRel(30.0 * 20.0, 1e-6));
    } else if (name.ends_with("ymin") || name.ends_with("ymax")) {
      CHECK_THAT(area, WithinRel(40.0 * 20.0, 1e-6));
    } else {
      sideAreas += area;
      CHECK_THAT(area, WithinRel(std::numbers::pi * 12.0 * 20.0, 0.01));
    }
  }
  CHECK(sideAreas > 0.0);
}

TEST_CASE("one more mesher starts only while the memory left holds it and those running; a cgroup limit counts, v1 or v2") {
  CHECK(simulation::roomForMesher(6e8, 0));
  CHECK(simulation::roomForMesher(6e8, 1));
  CHECK_FALSE(simulation::roomForMesher(6e8, 2));
  CHECK_FALSE(simulation::roomForMesher(4e8, 0));
  CHECK(simulation::roomForMesher(1.4e9, 8));

  const auto root = std::filesystem::temp_directory_path() / ("monge3d-cgroup-" + std::to_string(::getpid()));
  std::filesystem::remove_all(root);
  const auto put = [](const std::filesystem::path& file, const std::string& text) {
    std::filesystem::create_directories(file.parent_path());
    std::ofstream(file) << text;
  };
  CHECK(simulation::cgroupRoom("0::/\n", root) == std::numeric_limits<double>::max());
  // v2, inside its namespace: what is left of the limit, the page cache it may take back left out.
  put(root / "memory.max", "2000000000\n");
  put(root / "memory.current", "1900000000\n");
  put(root / "memory.stat", "anon 600000000\nfile 1300000000\ninactive_file 1000000000\n");
  CHECK(simulation::cgroupRoom("0::/\n", root) == 1.1e9);
  // A group below with no limit of its own is bound by its parent's; "max" is no limit.
  put(root / "user.slice/app/memory.max", "max\n");
  put(root / "user.slice/app/memory.current", "100\n");
  CHECK(simulation::cgroupRoom("0::/user.slice/app\n", root) == 1.1e9);
  put(root / "user.slice/memory.max", "500000000\n");
  put(root / "user.slice/memory.current", "400000000\n");
  CHECK(simulation::cgroupRoom("0::/user.slice/app\n", root) == 1e8);
  // v1: the memory controller's own hierarchy, other controllers ignored.
  std::filesystem::remove_all(root);
  put(root / "memory/docker/abc/memory.limit_in_bytes", "1000000000\n");
  put(root / "memory/docker/abc/memory.usage_in_bytes", "900000000\n");
  put(root / "memory/docker/abc/memory.stat", "cache 500000000\ntotal_inactive_file 300000000\n");
  put(root / "memory/memory.limit_in_bytes", "9223372036854771712\n");
  put(root / "memory/memory.usage_in_bytes", "5000000000\n");
  CHECK(simulation::cgroupRoom("12:cpu,cpuacct:/docker/abc\n4:memory:/docker/abc\n", root) == 4e8);
  CHECK(simulation::cgroupRoom("12:cpu,cpuacct:/docker/abc\n", root) == std::numeric_limits<double>::max());
  std::filesystem::remove_all(root);
}

TEST_CASE("a solid the mesher crashes on or hangs on is reported by name, and its study is not solved") {
  Session session("test");
  const auto doc = steelBlock(session, 100.0, 10.0, 10.0);
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", barStudy()}})).empty());
  const std::string name = bodyName(session, doc);

  ::setenv("MONGE3D_MESHER", fakeMesher("crash", "kill -SEGV $$").c_str(), 1);
  const Json crashed = call(session, "mesh.generate", {{"doc", doc}, {"study", "Tension"}});
  REQUIRE(crashed["failed"].size() == 1);
  CHECK(crashed["failed"][0]["body"] == name);
  CHECK_THAT(crashed["failed"][0]["message"].get<std::string>(), ContainsSubstring(name + " could not be meshed: the mesher crashed on this solid (signal 11)"));
  const std::string refused = errorOf(call(session, "solve.run", {{"doc", doc}, {"study", "Tension"}}));
  CHECK_THAT(refused, ContainsSubstring("could not be meshed"));
  CHECK_THAT(refused, ContainsSubstring("cannot be solved"));

  // A change of the mesh settings meshes again: this time the mesher hangs past the time limit.
  Json slower = barStudy();
  slower["mesh"]["size"] = 4.0;
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", slower}})).empty());
  ::setenv("MONGE3D_MESHER", fakeMesher("hang", "exec sleep 30").c_str(), 1);
  ::setenv("MONGE3D_MESH_TIMEOUT", "1", 1);
  const Json hung = call(session, "mesh.generate", {{"doc", doc}, {"study", "Tension"}});
  REQUIRE(hung["failed"].size() == 1);
  CHECK_THAT(hung["failed"][0]["message"].get<std::string>(), ContainsSubstring("took longer than 1 s"));
  ::unsetenv("MONGE3D_MESHER");
  ::unsetenv("MONGE3D_MESH_TIMEOUT");
}

TEST_CASE("a shaft in torsion: shear stress T r / J and twist T L / (G J), the sense on the right hand, reversed on demand") {
  Session session("test");
  const auto doc = newPart(session, "Shaft");
  REQUIRE(errorOf(call(session, "feature.add", {{"doc", doc}, {"type", "cylinder"}, {"params", {{"diameter", 20.0}, {"height", 60.0}}}})).empty());
  REQUIRE(errorOf(call(session, "feature.add", {{"doc", doc}, {"type", "cylinder"}, {"params", {{"point", {0.0, 0.0, 60.0}}, {"diameter", 30.0}, {"height", 6.0}, {"boolean", "unite"}}}})).empty());
  giveSteel(session, doc);
  Json study = {{"name", "Torsion"},
                {"mesh", {{"size", 3.0}, {"curvature", 100.0}}},
                {"constraints", Json::array({Json{{"name", "Root"}, {"type", "fixed"}, {"faces", Json::array({"cylinder:1:start"})}}})},
                {"loads", Json::array({Json{{"name", "Turn"}, {"type", "torque"}, {"faces", Json::array({"cylinder:2:wall"})}, {"torque", 100.0}}})}};
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
  // Turning per unit length, from the tangential displacement of the shaft's surface well away from its ends.
  const auto twist = [&](const std::string& name) {
    const Json surface = call(session, "mesh.surface", {{"doc", doc}, {"study", name}});
    const Json moved = field(session, doc, name, "deformation");
    const Json stress = field(session, doc, name, "vonMises");
    double rate = 0;
    double mises = 0;
    int count = 0;
    for (std::size_t v = 0; v < stress.size(); ++v) {
      const double px = surface["positions"][3 * v].get<double>();
      const double py = surface["positions"][3 * v + 1].get<double>();
      const double pz = surface["positions"][3 * v + 2].get<double>();
      const double r = std::hypot(px, py);
      if (std::abs(r - 10.0) < 0.05 && pz > 15 && pz < 45) {
        rate += (px * moved[3 * v + 1].get<double>() - py * moved[3 * v].get<double>()) / (r * r) / pz;
        mises += stress[v].get<double>();
        ++count;
      }
    }
    REQUIRE(count > 10);
    return std::pair(rate / count, mises / count);
  };
  // T = 1e5 N mm, J = pi d^4 / 32, G = E / (2 (1 + nu)); in pure shear Von Mises is sqrt(3) tau.
  const double polar = std::numbers::pi * std::pow(20.0, 4) / 32;
  const double expected = 1e5 / (210000.0 / 2.6 * polar);
  const Json summary = solved(session, doc, "Torsion");
  CHECK(norm(summary["reactionTotal"]) <= 1e-6 * 1e5 / 15.0);
  REQUIRE(summary["torqueAxes"].size() == 1);
  CHECK(summary["torqueAxes"][0]["load"] == "Turn");
  CHECK_THAT(summary["torqueAxes"][0]["direction"][2].get<double>(), WithinRel(1.0, 1e-9));
  const auto [rate, mises] = twist("Torsion");
  CHECK_THAT(rate, WithinRel(expected, 0.06));
  CHECK_THAT(mises, WithinRel(std::sqrt(3.0) * 1e5 * 10.0 / polar * 1e6, 0.06));

  study["name"] = "Backwards";
  study["loads"][0]["reverse"] = true;
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
  const Json backwards = solved(session, doc, "Backwards");
  CHECK_THAT(backwards["torqueAxes"][0]["direction"][2].get<double>(), WithinRel(-1.0, 1e-9));
  CHECK_THAT(-twist("Backwards").first, WithinRel(expected, 0.06));
}

TEST_CASE("a column under its own weight: rho g h at the base, its weight in the reaction") {
  Session session("test");
  const auto doc = steelBlock(session, 10.0, 10.0, 100.0);
  const Json study = {{"name", "Weight"},
                      {"mesh", {{"size", 5.0}}},
                      {"constraints",
                       {held("Ground", "box:1:zmin", {nullptr, nullptr, 0.0}), held("Sym X", "box:1:xmin", {0.0, nullptr, nullptr}),
                        held("Sym Y", "box:1:ymin", {nullptr, 0.0, nullptr})}},
                      {"loads", Json::array({Json{{"name", "Earth"}, {"type", "gravity"}, {"acceleration", {0.0, 0.0, -9.81}}}})}};
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
  const Json summary = solved(session, doc, "Weight");
  checkBalanced(summary);
  // The weight, rho g V, in N.
  const double weight = 7850.0 * 9.81 * 1e-5;
  CHECK_THAT(-summary["applied"][2].get<double>(), WithinRel(weight, 1e-9));
  CHECK_THAT(summary["reactions"][0]["force"][2].get<double>(), WithinRel(weight, 1e-6));
  // The top sinks by rho g h^2 / (2 E).
  CHECK_THAT(-summary["fields"]["displacementZ"]["min"].get<double>(), WithinRel(7850e-12 * 9810.0 * 1e4 / (2 * 210000.0), 0.02));
  const Json surface = call(session, "mesh.surface", {{"doc", doc}, {"study", "Weight"}});
  const Json third = field(session, doc, "Weight", "principal3");
  double base = 0;
  double middle = 0;
  int atBase = 0;
  int atMiddle = 0;
  for (std::size_t v = 0; v < third.size(); ++v) {
    const double z = surface["positions"][3 * v + 2].get<double>();
    if (std::abs(z) < 1e-9) {
      base += third[v].get<double>();
      ++atBase;
    } else if (std::abs(z - 50.0) < 2.0) {
      middle += third[v].get<double>() * 50.0 / (100.0 - z);
      ++atMiddle;
    }
  }
  REQUIRE(atBase > 3);
  REQUIRE(atMiddle > 3);
  const double baseStress = 7850.0 * 9.81 * 0.1;
  CHECK_THAT(-base / atBase, WithinRel(baseStress, 0.03));
  CHECK_THAT(-middle / atMiddle, WithinRel(baseStress / 2, 0.01));
}

TEST_CASE("the iterative solver, forced by a low direct limit, gives the exact bar") {
  Session session("test");
  const auto doc = steelBlock(session, 100.0, 10.0, 10.0);
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", barStudy()}})).empty());
  ::setenv("MONGE3D_DIRECT_LIMIT", "0", 1);
  const Json summary = call(session, "solve.run", {{"doc", doc}, {"study", "Tension"}, {"threads", 2}});
  ::unsetenv("MONGE3D_DIRECT_LIMIT");
  INFO(summary.dump().substr(0, 2000));
  REQUIRE(errorOf(summary).empty());
  CHECK(summary["method"] == "amg-cg");
  CHECK(summary["iterations"].get<int>() > 0);
  CHECK(summary["residual"].get<double>() <= 1e-6);
  checkBalanced(summary);
  CHECK_THAT(summary["fields"]["vonMises"]["max"].get<double>(), WithinRel(10.0e6, 1e-4));
  CHECK_THAT(summary["fields"]["displacementX"]["max"].get<double>(), WithinRel(1000.0 * 100.0 / (210000.0 * 100.0), 1e-4));
}

TEST_CASE("the iterative solver reports its iterations, a Stop ends them, and the mesh and earlier results stay") {
  Session session("test");
  std::vector<Json> frames;
  std::uint64_t token = 0;
  std::size_t stopAt = 0;
  session.onProgress(
      [&](const std::vector<std::byte>& frame) {
        protocol::Reader in(frame);
        in.u32();
        in.u16();
        in.u16();
        frames.push_back(Json::parse(in.string()));
        if (stopAt > 0 && frames.back()["stage"] == "solving" && frames.back()["done"].get<std::size_t>() >= stopAt) {
          kernel::interruption::request(token);
        }
      },
      std::chrono::milliseconds(0));
  const auto doc = steelBlock(session, 100.0, 10.0, 10.0);
  // Fine enough for the solver to take more than one level, and so more than one iteration.
  Json bar = barStudy();
  bar["mesh"]["size"] = 2.0;
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", bar}})).empty());
  ::setenv("MONGE3D_DIRECT_LIMIT", "0", 1);
  const Json first = call(session, "solve.run", {{"doc", doc}, {"study", "Tension"}, {"threads", 2}});
  REQUIRE(errorOf(first).empty());
  REQUIRE(first["method"] == "amg-cg");
  std::vector<Json> iterations;
  std::ranges::copy_if(frames, std::back_inserter(iterations), [](const Json& f) { return f["stage"] == "solving" && f["done"].get<std::size_t>() > 0; });
  REQUIRE(iterations.size() == first["iterations"].get<std::size_t>());
  REQUIRE(iterations.size() > 4);
  CHECK(iterations.front()["done"] == 1);
  CHECK(iterations.front()["total"] == 5000);
  CHECK(iterations.back()["residual"].get<double>() < iterations.front()["residual"].get<double>());

  // A heavier pull, stopped at its third iteration.
  Json heavier = bar;
  heavier["loads"][0]["components"] = {2000.0, 0.0, 0.0};
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", heavier}})).empty());
  frames.clear();
  stopAt = 3;
  token = 1U << 30U;
  protocol::Writer out;
  out.u32(7);
  out.u16(static_cast<std::uint16_t>(protocol::Opcode::Call));
  out.u16(0);
  out.string(Json{{"method", "solve.run"}, {"params", {{"doc", doc}, {"study", "Tension"}, {"threads", 2}}}}.dump());
  std::vector<std::byte> answer;
  {
    const kernel::interruption::Answering answering(token);
    answer = session.handle(out.take());
  }
  ::unsetenv("MONGE3D_DIRECT_LIMIT");
  protocol::Reader in(answer);
  in.u32();
  in.u16();
  CHECK((in.u16() & static_cast<std::uint16_t>(protocol::ResponseFlag::Interrupted)) != 0);
  CHECK(std::ranges::none_of(frames, [](const Json& f) { return f["stage"] == "solving" && f["done"].get<std::size_t>() > 3; }));
  CHECK(std::ranges::none_of(frames, [](const Json& f) { return f["stage"] == "factoring"; }));

  const Json mesh = call(session, "mesh.state", {{"doc", doc}, {"study", "Tension"}});
  CHECK(mesh["meshed"] == true);
  CHECK(mesh["current"] == true);
  const Json kept = call(session, "results.summary", {{"doc", doc}, {"study", "Tension"}});
  REQUIRE(errorOf(kept).empty());
  CHECK(kept["current"] == false);
  CHECK(kept["fields"]["vonMises"]["max"] == first["fields"]["vonMises"]["max"]);
}

TEST_CASE("a plate pinned at its hole and pushed along the normal of an end: balanced reactions") {
  Session session("test");
  const auto doc = steelBlock(session, 60.0, 40.0, 5.0);
  REQUIRE(errorOf(call(session, "feature.add",
                       {{"doc", doc}, {"type", "cylinder"}, {"params", {{"point", {20.0, 20.0, -1.0}}, {"diameter", 10.0}, {"height", 7.0}, {"boolean", "subtract"}}}}))
              .empty());
  const Json study = {{"name", "Pin"},
                      {"mesh", {{"size", 4.0}}},
                      {"constraints",
                       {Json{{"name", "Hole"}, {"type", "pinned"}, {"faces", Json::array({"cylinder:2:wall"})}},
                        enforced("End", "box:1:xmax", {{"mode", "normal"}, {"magnitude", 0.01}})}}};
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
  const Json summary = solved(session, doc, "Pin");
  CHECK(summary["reactions"][1]["constraint"] == "End");
  const double pull = summary["reactions"][1]["force"][0].get<double>();
  CHECK(pull > 0);
  for (std::size_t k = 0; k < 3; ++k) {
    CHECK(std::abs(summary["reactionTotal"][k].get<double>()) <= 1e-6 * pull);
    CHECK(std::abs(summary["reactions"][0]["force"][k].get<double>() + summary["reactions"][1]["force"][k].get<double>()) <= 1e-6 * pull);
  }
  CHECK_THAT(summary["fields"]["displacementX"]["max"].get<double>(), WithinRel(0.01, 1e-9));
}

Json symmetric(const std::string& name, Json faces) { return {{"name", name}, {"type", "symmetric"}, {"faces", std::move(faces)}}; }

Json pull(const std::string& face, const Json& extra) {
  Json item = {{"name", "Pull"}, {"type", "force"}, {"faces", Json::array({face})}, {"mode", "direction"}, {"magnitude", 1000.0}};
  item.update(extra);
  return item;
}

TEST_CASE("half a bar on a Symmetric constraint stretches and is stressed as the whole bar") {
  Session session("test");
  // The whole bar, 200 long, held along X at one end; the half, 100 long, on its plane of symmetry.
  const auto whole = steelBlock(session, 200.0, 10.0, 10.0);
  const auto half = steelBlock(session, 100.0, 10.0, 10.0);
  const Json sides = symmetric("Sides", Json::array({"box:1:ymin", "box:1:zmin"}));
  const Json load = pull("box:1:xmax", {{"direction", {1.0, 0.0, 0.0}}});
  REQUIRE(errorOf(call(session, "study.save", {{"doc", whole}, {"study", {{"name", "Whole"}, {"mesh", {{"size", 5.0}}}, {"constraints", {held("End", "box:1:xmin", {0.0, nullptr, nullptr}), sides}}, {"loads", {load}}}}})).empty());
  Json plane = symmetric("Plane", Json::array({"box:1:xmin"}));
  REQUIRE(errorOf(call(session, "study.save", {{"doc", half}, {"study", {{"name", "Half"}, {"mesh", {{"size", 5.0}}}, {"constraints", {plane, sides}}, {"loads", {load}}}}})).empty());
  CHECK(call(session, "doc.state", {{"doc", half}})["studies"][0]["constraints"][0] == plane);

  const Json a = solved(session, whole, "Whole");
  const Json b = solved(session, half, "Half");
  checkBalanced(a);
  checkBalanced(b);
  // sigma = F / A, delta = F L / (E A), and the section narrowed by nu sigma / E.
  const double stretch = 1000.0 * 100.0 / (210000.0 * 100.0);
  const double narrowing = -0.3 * 10.0 / 210000.0 * 10.0;
  for (const Json* summary : {&a, &b}) {
    CHECK_THAT((*summary)["fields"]["vonMises"]["max"].get<double>(), WithinRel(10.0e6, 1e-6));
    CHECK_THAT((*summary)["fields"]["vonMises"]["min"].get<double>(), WithinRel(10.0e6, 1e-6));
    CHECK_THAT((*summary)["fields"]["displacementY"]["min"].get<double>(), WithinRel(narrowing, 1e-6));
    CHECK_THAT((*summary)["fields"]["displacementZ"]["min"].get<double>(), WithinRel(narrowing, 1e-6));
  }
  CHECK_THAT(a["fields"]["displacementX"]["max"].get<double>(), WithinRel(2 * stretch, 1e-6));
  CHECK_THAT(b["fields"]["displacementX"]["max"].get<double>(), WithinRel(stretch, 1e-6));
  // The plane holds the half as the other half would: the whole pull, along its normal only.
  REQUIRE(b["reactions"][0]["constraint"] == "Plane");
  CHECK_THAT(b["reactions"][0]["force"][0].get<double>(), WithinRel(-1000.0, 1e-6));
  CHECK(std::abs(b["reactions"][0]["force"][1].get<double>()) <= 1e-6);
  CHECK(std::abs(b["reactions"][0]["force"][2].get<double>()) <= 1e-6);
  CHECK(std::abs(b["reactions"][1]["force"][0].get<double>()) <= 1e-6);
}

TEST_CASE("a Symmetric constraint takes planar faces only, and a free half is still refused") {
  Session session("test");
  const auto doc = cylinderPart(session, "Rod", 10.0, 50.0);
  giveSteel(session, doc);
  const Json load = pull("cylinder:1:end", {{"direction", {0.0, 0.0, 1.0}}});
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", {{"name", "Rod"}, {"mesh", {{"size", 4.0}}}, {"constraints", {symmetric("Wall", Json::array({"cylinder:1:wall"}))}}, {"loads", {load}}}}})).empty());
  CHECK_THAT(errorOf(call(session, "solve.run", {{"doc", doc}, {"study", "Rod"}})), ContainsSubstring("Wall lies on a plane of symmetry, and cylinder:1:wall is not planar"));
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", {{"name", "Rod"}, {"mesh", {{"size", 4.0}}}, {"constraints", {symmetric("Base", Json::array({"cylinder:1:start"}))}}, {"loads", {load}}}}})).empty());
  CHECK_THAT(errorOf(call(session, "solve.run", {{"doc", doc}, {"study", "Rod"}})), ContainsSubstring("is free to move"));
}

TEST_CASE("a force along a tilted edge, a face normal or two points takes their direction, and its reaction is the opposite") {
  Session session("test");
  const auto doc = steelBlock(session, 60.0, 20.0, 20.0);
  REQUIRE(errorOf(call(session, "feature.add", {{"doc", doc}, {"type", "chamfer"}, {"params", {{"edges", {edgeBetween(session, doc, "ymax", "zmax")}}, {"distance", 10.0}}}})).empty());
  // The chamfer meets the end at x = 60 along (0, 1, -1) / sqrt 2; its own normal is (0, 1, 1) / sqrt 2.
  const std::string edge = edgeBetween(session, doc, "chamfer", "xmax");
  std::string chamfer;
  const Json names = call(session, "doc.names", {{"doc", doc}});
  for (const Json& name : names["faces"]) {
    if (name.get<std::string>().find("chamfer") != std::string::npos) {
      chamfer = name.get<std::string>();
    }
  }
  REQUIRE_FALSE(chamfer.empty());
  const double c = std::sqrt(0.5);
  const auto solveAlong = [&](const Json& ref) {
    const Json study = {{"name", "Tilt"}, {"mesh", {{"size", 6.0}}}, {"constraints", {Json{{"name", "Root"}, {"type", "fixed"}, {"faces", Json::array({"box:1:xmin"})}}}}, {"loads", {pull("box:1:xmax", {{"directionRef", ref}})}}};
    REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
    const Json kept = call(session, "doc.state", {{"doc", doc}})["studies"][0]["loads"][0];
    CHECK(kept["directionRef"] == ref);
    const Json summary = solved(session, doc, "Tilt");
    checkBalanced(summary);
    for (std::size_t k = 0; k < 3; ++k) {
      CHECK_THAT(summary["applied"][k].get<double>(), Catch::Matchers::WithinAbs(1000.0 * kept["direction"][k].get<double>(), 1e-6));
      CHECK_THAT(summary["reactions"][0]["force"][k].get<double>(), Catch::Matchers::WithinAbs(-1000.0 * kept["direction"][k].get<double>(), 1e-6));
    }
    return std::array<double, 3>{kept["direction"][0].get<double>(), kept["direction"][1].get<double>(), kept["direction"][2].get<double>()};
  };
  const auto along = solveAlong({{"type", "edge"}, {"name", edge}});
  CHECK(std::abs(along[0]) <= 1e-9);
  CHECK_THAT(std::abs(along[1]), WithinRel(c, 1e-9));
  CHECK_THAT(along[2], WithinRel(-along[1], 1e-9));
  const auto back = solveAlong({{"type", "edge"}, {"name", edge}, {"reverse", true}});
  for (std::size_t k = 0; k < 3; ++k) {
    CHECK_THAT(back[k], Catch::Matchers::WithinAbs(-along[k], 1e-12));
  }
  const auto normal = solveAlong({{"type", "face"}, {"name", chamfer}});
  CHECK(std::abs(normal[0]) <= 1e-9);
  CHECK_THAT(normal[1], WithinRel(c, 1e-9));
  CHECK_THAT(normal[2], WithinRel(c, 1e-9));
  const auto points = solveAlong({{"type", "twoPoints"}, {"points", {{0.0, 0.0, 0.0}, {3.0, 0.0, 4.0}}}});
  CHECK_THAT(points[0], WithinRel(0.6, 1e-12));
  CHECK_THAT(points[2], WithinRel(0.8, 1e-12));
  const auto axis = solveAlong({{"type", "datum"}, {"name", "Y"}, {"reverse", true}});
  CHECK(axis == std::array<double, 3>{0.0, -1.0, 0.0});

  const Json lost = {{"name", "Tilt"}, {"constraints", Json::array()}, {"loads", {pull("box:1:xmax", {{"directionRef", {{"type", "edge"}, {"name", "edge(nothing|at all)"}}}})}}};
  CHECK_THAT(errorOf(call(session, "study.save", {{"doc", doc}, {"study", lost}})), ContainsSubstring("Pull: "));
}

TEST_CASE("an enforced displacement holds the nodes it shares with a fixed face; two at odds are refused") {
  Session session("test");
  const auto doc = steelBlock(session, 100.0, 10.0, 10.0);
  const Json study = {{"name", "Shared"},
                      {"mesh", {{"size", 5.0}}},
                      {"constraints",
                       {Json{{"name", "Floor"}, {"type", "fixed"}, {"faces", Json::array({"box:1:zmin"})}},
                        enforced("Pull", "box:1:xmax", {{"mode", "normal"}, {"magnitude", 0.05}})}}};
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
  const Json summary = solved(session, doc, "Shared");
  const Json surface = call(session, "mesh.surface", {{"doc", doc}, {"study", "Shared"}});
  const Json moved = field(session, doc, "Shared", "deformation");
  int edge = 0;
  for (std::size_t v = 0; v < moved.size() / 3; ++v) {
    if (std::abs(surface["positions"][3 * v].get<double>() - 100.0) < 1e-9) {
      CHECK_THAT(moved[3 * v].get<double>(), WithinRel(0.05, 1e-9));
      if (std::abs(surface["positions"][3 * v + 2].get<double>()) < 1e-9) {
        // On the edge the Floor holds what the Pull leaves.
        CHECK(std::abs(moved[3 * v + 1].get<double>()) <= 1e-12);
        CHECK(std::abs(moved[3 * v + 2].get<double>()) <= 1e-12);
        ++edge;
      }
    }
  }
  CHECK(edge > 1);
  const double pull = summary["reactions"][1]["force"][0].get<double>();
  CHECK(pull > 0);
  for (std::size_t k = 0; k < 3; ++k) {
    CHECK(std::abs(summary["reactionTotal"][k].get<double>()) <= 1e-6 * pull);
  }

  const Json odds = {{"name", "Odds"},
                     {"mesh", {{"size", 5.0}}},
                     {"constraints",
                      {enforced("Pull", "box:1:xmax", {{"mode", "normal"}, {"magnitude", 0.05}}),
                       enforced("Push", "box:1:zmin", {{"mode", "components"}, {"components", {0.02, 0.0, 0.0}}})}}};
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", odds}})).empty());
  CHECK_THAT(errorOf(call(session, "solve.run", {{"doc", doc}, {"study", "Odds"}})), ContainsSubstring("Pull and Push hold the same nodes at different displacements"));
}

TEST_CASE("the mesher's elements are read in its edge order, and a folding curved element is straightened") {
  simulation::TetMesh mesh;
  // Corners turned the wrong way round, mid-nodes on the edges 01, 02, 03, 12, 13, 23 of that order.
  mesh.nodes = {{0, 0, 0}, {0, 1, 0}, {1, 0, 0}, {0, 0, 1}, {0, 0.5, 0}, {0.5, 0, 0}, {0, 0, 0.5}, {0.5, 0.5, 0}, {0, 0.5, 0.5}, {0.5, 0, 0.5}};
  const std::vector<std::array<std::uint32_t, 10>> raw = {{1, 2, 3, 4, 5, 6, 7, 8, 9, 10}};
  const auto onEdges = [](const simulation::TetMesh& m) {
    constexpr std::array<std::array<std::size_t, 2>, 6> edges = {{{0, 1}, {0, 2}, {0, 3}, {1, 2}, {1, 3}, {2, 3}}};
    for (std::size_t e = 0; e < 6; ++e) {
      for (std::size_t k = 0; k < 3; ++k) {
        CHECK(m.nodes[m.tets[0][4 + e]][k] == (m.nodes[m.tets[0][edges[e][0]]][k] + m.nodes[m.tets[0][edges[e][1]]][k]) / 2);
      }
    }
  };
  simulation::TetMesh straight = mesh;
  const simulation::MeshQuality plain = simulation::finishMesh(straight, raw);
  onEdges(straight);
  CHECK(straight.tets[0][1] == 2);
  CHECK_THAT(plain.volume, WithinRel(1.0 / 6, 1e-12));
  CHECK(plain.straightened == 0);
  CHECK(plain.straightMidNodes);
  CHECK(straight.boundary.size() == 4);

  // The node of the edge 01 pulled along it towards corner 0: the Jacobian turns negative there.
  simulation::TetMesh folded = mesh;
  folded.nodes[4] = {0, 0.2, 0};
  const simulation::MeshQuality mended = simulation::finishMesh(folded, raw);
  CHECK(mended.straightened == 1);
  CHECK_FALSE(mended.straightMidNodes);
  CHECK_THAT(mended.jacobianMin, WithinRel(1.0, 1e-12));
  onEdges(folded);

  // The nodes of the edges 03 and 13 moved: the Jacobian ratio stays at 0.078 or more at the corners and
  // the volume rule's points, and falls to -0.21 at a point the stiffness or the mass is integrated at.
  simulation::TetMesh inside = mesh;
  inside.nodes[6] = {0.25, -0.0625, 0.75};
  inside.nodes[8] = {0, 0.25, 0.3125};
  const simulation::MeshQuality caught = simulation::finishMesh(inside, raw);
  CHECK(caught.straightened == 1);
  CHECK_THAT(caught.jacobianMin, WithinRel(1.0, 1e-12));
  onEdges(inside);

  simulation::TetMesh astray = mesh;
  astray.nodes[7] = {5, 5, 5};
  CHECK_THROWS_WITH(simulation::finishMesh(astray, raw), ContainsSubstring("mid-nodes are not on its edges"));
}

TEST_CASE("a few boundary mid-nodes projected off their edges are put back on the chords; inner ones or many refuse the mesh") {
  constexpr std::array<std::array<std::size_t, 2>, 6> edges = {{{0, 1}, {0, 2}, {0, 3}, {1, 2}, {1, 3}, {2, 3}}};
  // Tetrahedra on the given corners, mid-nodes on the edges 01, 02, 03, 12, 13, 23, an edge's mid-node shared.
  const auto build = [&](const std::vector<simulation::Vec3>& corners, const std::vector<std::array<std::uint32_t, 4>>& tets) {
    simulation::TetMesh mesh;
    mesh.nodes = corners;
    std::map<std::pair<std::uint32_t, std::uint32_t>, std::uint32_t> mids;
    std::vector<std::array<std::uint32_t, 10>> raw;
    for (const auto& tet : tets) {
      std::array<std::uint32_t, 10> element{};
      for (std::size_t i = 0; i < 4; ++i) {
        element[i] = tet[i] + 1;
      }
      for (std::size_t e = 0; e < 6; ++e) {
        const auto key = std::minmax(tet[edges[e][0]], tet[edges[e][1]]);
        if (!mids.contains(key)) {
          const auto& a = mesh.nodes[key.first];
          const auto& b = mesh.nodes[key.second];
          mids[key] = static_cast<std::uint32_t>(mesh.nodes.size());
          mesh.nodes.push_back({(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2});
        }
        element[4 + e] = mids[key] + 1;
      }
      raw.push_back(element);
    }
    return std::pair(mesh, raw);
  };
  // A hundred separate unit tetrahedra.
  std::vector<simulation::Vec3> corners;
  std::vector<std::array<std::uint32_t, 4>> tets;
  for (std::uint32_t t = 0; t < 100; ++t) {
    for (const simulation::Vec3& c : {simulation::Vec3{0, 0, 0}, simulation::Vec3{1, 0, 0}, simulation::Vec3{0, 1, 0}, simulation::Vec3{0, 0, 1}}) {
      corners.push_back({c[0] + 3.0 * t, c[1], c[2]});
    }
    tets.push_back({4 * t, 4 * t + 1, 4 * t + 2, 4 * t + 3});
  }
  auto [mesh, raw] = build(corners, tets);
  // The mid-node of the edge 12 of the first tetrahedron.
  const std::uint32_t mid = raw[0][7] - 1;
  simulation::TetMesh astray = mesh;
  astray.nodes[mid] = {5, 5, 5};
  const simulation::MeshQuality mended = simulation::finishMesh(astray, raw);
  CHECK(mended.strayMidNodes == 1);
  CHECK(astray.tets.size() == 100);
  CHECK(astray.nodes[mid] == simulation::Vec3{0.5, 0.5, 0});
  CHECK_THAT(mended.volume, WithinRel(100.0 / 6, 1e-12));

  simulation::TetMesh scattered = mesh;
  scattered.nodes[mid] = {5, 5, 5};
  scattered.nodes[raw[1][7] - 1] = {9, 9, 9};
  CHECK_THROWS_WITH(simulation::finishMesh(scattered, raw), ContainsSubstring("mid-nodes are not on its edges"));

  // Four tetrahedra round the axis from (0, 0, 0) to (0, 0, 1): the axis is inside the solid.
  auto [ring, ringRaw] = build({{0, 0, 0}, {0, 0, 1}, {1, 0, 0.5}, {0, 1, 0.5}, {-1, 0, 0.5}, {0, -1, 0.5}}, {{0, 1, 2, 3}, {0, 1, 3, 4}, {0, 1, 4, 5}, {0, 1, 5, 2}});
  ring.nodes[ringRaw[0][4] - 1] = {0, 3, 0.5};
  CHECK_THROWS_WITH(simulation::finishMesh(ring, ringRaw), ContainsSubstring("mid-nodes are not on its edges"));
}

TEST_CASE("healing drops a strip face of a turned part, keeps the faces asked for, leaves a plain block unchanged, and returns at its time limit") {
  // The generated part "turn-tiny-shoulders": (radius, height) about the z axis.
  const std::vector<std::array<double, 2>> profile = {{0.0, 0.0},   {14.95, 0.0},  {15.0, 0.05},  {15.0, 20.0},  {14.95, 20.0}, {14.95, 30.0}, {14.9, 30.0},
                                                      {14.9, 30.1},  {15.0, 30.1},  {15.0, 40.0},  {14.98, 40.0}, {14.98, 55.0}, {14.88, 55.0}, {14.88, 55.1},
                                                      {14.98, 55.1}, {14.98, 70.0}, {10.0, 70.0},  {10.0, 79.95}, {9.95, 80.0},  {0.0, 80.0}};
  BRepBuilderAPI_MakePolygon polygon;
  for (const auto& [r, z] : profile) {
    polygon.Add(gp_Pnt(r, 0, z));
  }
  polygon.Close();
  const TopoDS_Shape turned = BRepPrimAPI_MakeRevol(BRepBuilderAPI_MakeFace(polygon.Wire()).Face(), gp_Ax1(gp_Pnt(0, 0, 0), gp_Dir(0, 0, 1))).Shape();
  const auto count = [](const TopoDS_Shape& s, TopAbs_ShapeEnum type) {
    TopTools_IndexedMapOfShape map;
    TopExp::MapShapes(s, type, map);
    return map.Extent();
  };
  const auto volume = [](const TopoDS_Shape& s) {
    GProp_GProps props;
    BRepGProp::VolumeProperties(s, props);
    return props.Mass();
  };
  REQUIRE(count(turned, TopAbs_FACE) == 19);
  // The least size of the part's automatic mesh in the campaign: one hundredth of about 4.5 mm.
  const mesher::Healed healed = mesher::heal(turned, 0.045, {});
  INFO(healed.what);
  CHECK(healed.changed);
  CHECK(count(healed.shape, TopAbs_FACE) == 18);
  CHECK(count(healed.shape, TopAbs_EDGE) < count(turned, TopAbs_EDGE));
  CHECK(count(healed.shape, TopAbs_SOLID) == 1);
  CHECK(BRepCheck_Analyzer(healed.shape).IsValid());
  CHECK_THAT(volume(healed.shape), WithinRel(volume(turned), 1e-3));
  CHECK_THAT(healed.what, ContainsSubstring("19 faces to 18"));

  std::vector<int> all(19);
  std::iota(all.begin(), all.end(), 1);
  const mesher::Healed kept = mesher::heal(turned, 0.045, all);
  CHECK(count(kept.shape, TopAbs_FACE) == 19);

  const TopoDS_Shape block = BRepPrimAPI_MakeBox(100.0, 10.0, 10.0).Shape();
  const mesher::Healed plain = mesher::heal(block, 0.05, {});
  CHECK_FALSE(plain.changed);
  CHECK(plain.what == "unchanged");
  CHECK(plain.shape.IsSame(block));

  const auto start = std::chrono::steady_clock::now();
  const mesher::Healed bounded = mesher::heal(turned, 0.045, {}, 1e-6);
  INFO(bounded.what);
  CHECK(std::chrono::duration<double>(std::chrono::steady_clock::now() - start).count() < 0.5);
  CHECK_THAT(bounded.what, ContainsSubstring(" stopped after 0 s"));
  CHECK(count(bounded.shape, TopAbs_SOLID) == 1);
  CHECK_THAT(volume(bounded.shape), WithinRel(volume(turned), 1e-3));
}

TEST_CASE("a spline patch whose collapsed side spreads within its vertex's tolerance has that side made a point, and is meshed") {
  // A 0.2 rad sector of a cone, apex down, converted: a three-sided rational patch. Its apex poles are
  // spread by micrometres within a 0.1 mm vertex tolerance, as on a STEP part Netgen crashed on in edge
  // meshing: it takes a degenerated edge for a point only under 1e-10 x the diagonal.
  TopoDS_Shape sector = BRepBuilderAPI_NurbsConvert(BRepPrimAPI_MakeCone(0.0, 3.0, 3.0, 0.2).Shape(), true).Shape();
  int spread = 0;
  for (TopExp_Explorer faces(sector, TopAbs_FACE); faces.More(); faces.Next()) {
    const TopoDS_Face& face = TopoDS::Face(faces.Current());
    bool apex = false;
    for (TopExp_Explorer edges(face, TopAbs_EDGE); edges.More(); edges.Next()) {
      apex = apex || BRep_Tool::Degenerated(TopoDS::Edge(edges.Current()));
    }
    const Handle(Geom_BSplineSurface) surface = Handle(Geom_BSplineSurface)::DownCast(BRep_Tool::Surface(face));
    for (int i = 1; apex && !surface.IsNull() && i <= surface->NbUPoles(); ++i) {
      for (int j = 1; j <= surface->NbVPoles(); ++j) {
        if (surface->Pole(i, j).Distance(gp_Pnt(0, 0, 0)) < 1e-9) {
          surface->SetPole(i, j, gp_Pnt(0, 0, 1e-6 * (i + j)));
          ++spread;
        }
      }
    }
  }
  for (TopExp_Explorer edges(sector, TopAbs_EDGE); edges.More(); edges.Next()) {
    BRep_Builder().UpdateEdge(TopoDS::Edge(edges.Current()), 1e-5);
  }
  for (TopExp_Explorer vertices(sector, TopAbs_VERTEX); vertices.More(); vertices.Next()) {
    BRep_Builder().UpdateVertex(TopoDS::Vertex(vertices.Current()), 1e-4);
  }
  REQUIRE(spread == 3);
  const auto count = [](const TopoDS_Shape& s, TopAbs_ShapeEnum type) {
    TopTools_IndexedMapOfShape map;
    TopExp::MapShapes(s, type, map);
    return map.Extent();
  };
  const auto volume = [](const TopoDS_Shape& s) {
    GProp_GProps props;
    BRepGProp::VolumeProperties(s, props);
    return props.Mass();
  };
  Bnd_Box box;
  BRepBndLib::Add(sector, box);
  const double diagonal = std::sqrt(box.SquareExtent());
  const auto collapsedLength = [](const TopoDS_Shape& s) {
    double longest = 0;
    for (TopExp_Explorer edges(s, TopAbs_EDGE); edges.More(); edges.Next()) {
      if (BRep_Tool::Degenerated(TopoDS::Edge(edges.Current()))) {
        GProp_GProps props;
        BRepGProp::LinearProperties(edges.Current(), props);
        longest = std::max(longest, props.Mass());
      }
    }
    return longest;
  };
  REQUIRE(BRepCheck_Analyzer(sector).IsValid());
  REQUIRE(collapsedLength(sector) > 1e-10 * diagonal);
  // Sector of a cone: angle x R^2 x H / 6.
  const double exact = 0.2 * 9.0 * 3.0 / 6.0;

  const mesher::Healed pointed = mesher::collapseSides(sector);
  CHECK(pointed.changed);
  CHECK(pointed.what == "1 collapsed side made a point");
  CHECK(collapsedLength(pointed.shape) < 1e-12 * diagonal);
  CHECK(count(pointed.shape, TopAbs_FACE) == 4);
  CHECK(count(pointed.shape, TopAbs_EDGE) == 7);
  CHECK(count(pointed.shape, TopAbs_SOLID) == 1);
  CHECK(BRepCheck_Analyzer(pointed.shape).IsValid());
  CHECK_THAT(volume(pointed.shape), WithinRel(exact, 1e-6));
  CHECK(collapsedLength(sector) > 1e-10 * diagonal);

  const TopoDS_Shape block = BRepPrimAPI_MakeBox(100.0, 10.0, 10.0).Shape();
  CHECK(mesher::collapseSides(block).shape.IsSame(block));
  const TopoDS_Shape ball = BRepBuilderAPI_NurbsConvert(BRepPrimAPI_MakeSphere(5.0).Shape(), true).Shape();
  const mesher::Healed round = mesher::collapseSides(ball);
  CHECK_FALSE(round.changed);
  CHECK(round.shape.IsSame(ball));

  const std::filesystem::path real = std::filesystem::read_symlink("/proc/self/exe").parent_path() / "monge3d-mesher";
  if (!std::filesystem::exists(real)) {
    SKIP("no mesher in this build");
  }
  ::setenv("MONGE3D_MESHER", real.c_str(), 1);
  const std::filesystem::path dir = std::filesystem::temp_directory_path() / ("monge3d-sides-" + std::to_string(::getpid()));
  std::filesystem::create_directories(dir);
  const std::filesystem::path brep = dir / "sector.brep";
  REQUIRE(BRepTools::Write(sector, brep.c_str()));
  simulation::MeshRequest request;
  request.brepPath = brep.string();
  request.size = 0.5;
  request.minSize = 0.005;
  request.timeoutSeconds = 60;
  const simulation::MeshOutcome outcome = simulation::meshSolid(request, [] {});
  std::ifstream log(dir / "sector.log");
  const std::string said((std::istreambuf_iterator<char>(log)), std::istreambuf_iterator<char>());
  std::filesystem::remove_all(dir);
  INFO(outcome.error << "\n" << said);
  REQUIRE(outcome.mesh.has_value());
  if (!outcome.mesh.has_value()) {
    return;
  }
  const simulation::TetMesh& mesh = *outcome.mesh;
  CHECK(outcome.recovery.empty());
  CHECK_THAT(said, ContainsSubstring("monge3d-mesher collapsed: 1 collapsed side made a point"));
  double meshed = 0;
  for (const simulation::Tet& tet : mesh.tets) {
    const auto& [a, b, c, d] = std::array{mesh.nodes[tet[0]], mesh.nodes[tet[1]], mesh.nodes[tet[2]], mesh.nodes[tet[3]]};
    const std::array<double, 3> u{b[0] - a[0], b[1] - a[1], b[2] - a[2]};
    const std::array<double, 3> v{c[0] - a[0], c[1] - a[1], c[2] - a[2]};
    const std::array<double, 3> w{d[0] - a[0], d[1] - a[1], d[2] - a[2]};
    meshed += (u[0] * (v[1] * w[2] - v[2] * w[1]) - u[1] * (v[0] * w[2] - v[2] * w[0]) + u[2] * (v[0] * w[1] - v[1] * w[0])) / 6.0;
  }
  CHECK(mesh.tets.size() > 20);
  // Straight elements under the curved face.
  CHECK_THAT(std::abs(meshed), WithinRel(exact, 0.02));
}

TEST_CASE("a body the mesher fails on is tried again, each try said, within one time limit for all") {
  const std::filesystem::path real = std::filesystem::read_symlink("/proc/self/exe").parent_path() / "monge3d-mesher";
  if (!std::filesystem::exists(real)) {
    SKIP("no mesher in this build");
  }
  Session session("test");
  const auto doc = steelBlock(session, 100.0, 10.0, 10.0);
  const std::string name = bodyName(session, doc);
  const auto study = [&](double size) {
    Json tension = barStudy();
    tension["mesh"]["size"] = size;
    REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", tension}})).empty());
  };
  // Crashes in surface meshing unless it heals or leaves its mid-nodes straight. A block heals
  // unchanged, so that try is skipped and never said. The settings' keys are written sorted.
  study(5.0);
  ::setenv("MONGE3D_MESHER",
           fakeMesher("straight", "case $(cat \"$1\") in *'\"straightMidNodes\":true'*) ;; *'\"heal\":0.0,'*) echo 'monge3d-mesher stage: surface meshing' >&2; kill -SEGV $$;; esac\nexec '" +
                                      real.string() + "' \"$@\"")
               .c_str(),
           1);
  const Json mesh = call(session, "mesh.generate", {{"doc", doc}, {"study", "Tension"}});
  INFO(mesh.dump().substr(0, 3000));
  REQUIRE(mesh["failed"].empty());
  const Json& body = mesh["bodies"][0];
  CHECK(body["recovery"] == "meshed with straight mid-nodes, after the mesher crashed on this solid (signal 11) in surface meshing");
  CHECK_THAT(body["warning"].get<std::string>(), ContainsSubstring("meshed with straight mid-nodes"));
  CHECK_THAT(body["volume"].get<double>(), WithinRel(10000.0, 1e-6));
  // The faces the study holds and loads keep their area in the mesh.
  REQUIRE(body["faceAreas"].size() == 4);
  double held = 0;
  for (const Json& face : body["faceAreas"]) {
    CHECK_THAT(face["meshArea"].get<double>(), WithinRel(face["area"].get<double>(), 1e-9));
    held += face["area"].get<double>();
  }
  CHECK_THAT(held, WithinRel(2200.0, 1e-9));

  // Every try crashing: each is said, the first crash placed, and the finer one asks 0.6 x the size.
  study(4.0);
  const auto asked = std::filesystem::temp_directory_path() / ("monge3d-tries-" + std::to_string(::getpid()));
  std::filesystem::remove(asked);
  ::setenv("MONGE3D_MESHER", fakeMesher("crashes", "cat \"$1\" >> '" + asked.string() + "'; echo >> '" + asked.string() + "'\necho 'monge3d-mesher stage: volume meshing' >&2; kill -SEGV $$").c_str(), 1);
  const Json crashed = call(session, "mesh.generate", {{"doc", doc}, {"study", "Tension"}});
  REQUIRE(crashed["failed"].size() == 1);
  CHECK_THAT(crashed["failed"][0]["message"].get<std::string>(),
             ContainsSubstring(name + " could not be meshed: the mesher crashed on this solid (signal 11) in volume meshing; also failed on a healed copy of the solid, "
                                      "the healed copy at 0.6 x the size and the healed copy with straight mid-nodes"));
  std::vector<Json> tries;
  std::ifstream lines(asked);
  for (std::string line; std::getline(lines, line);) {
    if (!line.empty()) {
      tries.push_back(Json::parse(line));
    }
  }
  REQUIRE(tries.size() == 4);
  CHECK(tries[0]["heal"] == 0.0);
  CHECK_THAT(tries[1]["heal"].get<double>(), WithinRel(0.04, 1e-12));
  CHECK_THAT(tries[1]["size"].get<double>(), WithinRel(4.0, 1e-12));
  CHECK_THAT(tries[2]["size"].get<double>(), WithinRel(2.4, 1e-12));
  CHECK_THAT(tries[2]["minSize"].get<double>(), WithinRel(0.6 * tries[0]["minSize"].get<double>(), 1e-12));
  CHECK(tries[3]["straightMidNodes"] == true);
  CHECK(tries[1]["keepFaces"].size() == 4);
  std::filesystem::remove(asked);

  // At the automatic size, a plate held at 0.02 x its diagonal is tried at its volume over its area, healed, then 0.6 x that.
  const auto plate = steelBlock(session, 200.0, 100.0, 4.0);
  {
    Json tension = barStudy();
    tension["mesh"] = Json::object();
    REQUIRE(errorOf(call(session, "study.save", {{"doc", plate}, {"study", tension}})).empty());
  }
  const Json thin = call(session, "mesh.generate", {{"doc", plate}, {"study", "Tension"}});
  REQUIRE(thin["failed"].size() == 1);
  CHECK_THAT(thin["failed"][0]["message"].get<std::string>(),
             ContainsSubstring("also failed on its volume over its area, a healed copy at its volume over its area, the healed copy at 0.6 x its volume over its "
                               "area and the healed copy with straight mid-nodes"));
  tries.clear();
  std::ifstream thinLines(asked);
  for (std::string line; std::getline(thinLines, line);) {
    if (!line.empty()) {
      tries.push_back(Json::parse(line));
    }
  }
  REQUIRE(tries.size() == 5);
  CHECK_THAT(tries[0]["size"].get<double>(), WithinRel(0.02 * std::sqrt(200.0 * 200.0 + 100.0 * 100.0 + 16.0), 1e-6));
  CHECK_THAT(tries[1]["size"].get<double>(), WithinRel(80000.0 / 42400.0, 1e-9));
  CHECK(tries[1]["heal"] == 0.0);
  CHECK_THAT(tries[2]["size"].get<double>(), WithinRel(80000.0 / 42400.0, 1e-9));
  CHECK_THAT(tries[2]["heal"].get<double>(), WithinRel(0.01 * 80000.0 / 42400.0, 1e-9));
  CHECK_THAT(tries[3]["size"].get<double>(), WithinRel(0.6 * 80000.0 / 42400.0, 1e-9));
  CHECK_THAT(tries[2]["minSize"].get<double>(), WithinRel(tries[0]["minSize"].get<double>() * tries[2]["size"].get<double>() / tries[0]["size"].get<double>(), 1e-9));
  std::filesystem::remove(asked);

  // No element, which a Netgen whose volume mesher gave up also answers: tried again like a crash.
  study(4.5);
  ::setenv("MONGE3D_MESHER", fakeMesher("empty", R"(printf 'MSH1\000\000\000\000\000\000\000\000\000\000\000\000' > "$3")").c_str(), 1);
  const Json empty = call(session, "mesh.generate", {{"doc", doc}, {"study", "Tension"}});
  REQUIRE(empty["failed"].size() == 1);
  CHECK_THAT(empty["failed"][0]["message"].get<std::string>(), ContainsSubstring("the mesher gave no volume mesh for this solid; also failed on a healed copy of the solid"));

  // One limit for all tries: a try that takes most of it leaves none for the next.
  study(3.5);
  ::setenv("MONGE3D_MESH_TIMEOUT", "1", 1);
  ::setenv("MONGE3D_MESHER", fakeMesher("slow", "sleep 0.6; kill -SEGV $$").c_str(), 1);
  const Json slow = call(session, "mesh.generate", {{"doc", doc}, {"study", "Tension"}});
  ::unsetenv("MONGE3D_MESH_TIMEOUT");
  ::unsetenv("MONGE3D_MESHER");
  REQUIRE(slow["failed"].size() == 1);
  CHECK_THAT(slow["failed"][0]["message"].get<std::string>(),
             ContainsSubstring("the mesher crashed on this solid (signal 11); no time left for a healed copy of the solid within the 1 s for all tries"));
}

TEST_CASE("the Windows mesher is given a command line its runtime splits back, and its crashes are named") {
  using simulation::windowsCommandLine;
  CHECK(windowsCommandLine({L"C:\\Program Files\\Monge3D\\monge3d-mesher.exe", L"mesh-input.json", L"body-0.brep"}) ==
        L"\"C:\\Program Files\\Monge3D\\monge3d-mesher.exe\" mesh-input.json body-0.brep");
  CHECK(windowsCommandLine({L"plain", L""}) == L"plain \"\"");
  // Backslashes are doubled only before a quote, the closing one included.
  CHECK(windowsCommandLine({L"a \"b\"", L"C:\\dir with space\\"}) == L"\"a \\\"b\\\"\" \"C:\\dir with space\\\\\"");
  CHECK(windowsCommandLine({L"x\\\\\"y"}) == L"\"x\\\\\\\\\\\"y\"");

  CHECK_FALSE(simulation::windowsMesherCrash(0).has_value());
  CHECK_FALSE(simulation::windowsMesherCrash(4).has_value());
  const simulation::MesherCrash none{.error = "none", .transient = false};
  const simulation::MesherCrash violation = simulation::windowsMesherCrash(0xC0000005U).value_or(none);
  CHECK(violation.error == "the mesher crashed on this solid (exception 0xC0000005)");
  CHECK_FALSE(violation.transient);
  CHECK(simulation::windowsMesherCrash(0xC0000017U).value_or(none).transient);
}

namespace {

// Euler-Bernoulli: f = (beta L)^2 / (2 pi L^2) sqrt(E I / (rho A)), in Hz for mm, MPa and t/mm3.
double bendingHertz(double betaL, double length, double side) {
  const double stiffness = 210000.0 * std::pow(side, 4) / 12.0;
  const double massPerLength = 7850e-12 * side * side;
  return betaL * betaL / (2 * std::numbers::pi * length * length) * std::sqrt(stiffness / massPerLength);
}

Json modalStudy(const std::string& name, double size, Json constraints, Json modes) {
  return {{"name", name}, {"type", "modal"}, {"mesh", {{"size", size}}}, {"constraints", std::move(constraints)}, {"modes", std::move(modes)}};
}

double along(const Json& v, std::size_t axis) { return v[axis].get<double>(); }

}  // namespace

TEST_CASE("a modal study is kept with its modes, refuses loads, and needs no constraint") {
  Session session("test");
  const auto doc = blockPart(session, "Bar", 100.0, 10.0, 10.0);
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", {{"name", "Modes"}, {"type", "modal"}}}})).empty());
  const Json state = call(session, "doc.state", {{"doc", doc}});
  REQUIRE(state["studies"].size() == 1);
  CHECK(state["studies"][0]["modes"] == Json{{"count", 6}, {"low", nullptr}, {"high", nullptr}});
  CHECK_THAT(errorOf(call(session, "study.save", {{"doc", doc}, {"study", {{"name", "Modes"}, {"type", "modal"}, {"modes", {{"count", 0}}}}}})),
             ContainsSubstring("from 1 to 200"));
  CHECK_THAT(errorOf(call(session, "study.save", {{"doc", doc}, {"study", {{"name", "Modes"}, {"type", "modal"}, {"modes", {{"low", 50.0}, {"high", 10.0}}}}}})),
             ContainsSubstring("above the lowest"));
  Json loaded = barStudy();
  loaded["type"] = "modal";
  CHECK_THAT(errorOf(call(session, "study.save", {{"doc", doc}, {"study", loaded}})), ContainsSubstring("no loads"));
  Json statics = barStudy();
  statics["modes"] = {{"count", 4}};
  CHECK_THAT(errorOf(call(session, "study.save", {{"doc", doc}, {"study", statics}})), ContainsSubstring("only a modal study"));
  CHECK(call(session, "study.check", {{"doc", doc}, {"study", "Modes"}})["problems"].empty());
  const std::string content = call(session, "doc.save", {{"doc", doc}})["content"].get<std::string>();
  const auto copy = call(session, "doc.load", {{"content", content}})["doc"].get<std::uint32_t>();
  CHECK(call(session, "doc.state", {{"doc", copy}})["studies"] == state["studies"]);
}

TEST_CASE("a cantilever vibrates at the frequencies of beam theory, its bending modes carrying the masses they should") {
  Session session("test");
  const auto doc = steelBlock(session, 200.0, 10.0, 10.0);
  const Json wall = Json::array({Json{{"name", "Wall"}, {"type", "fixed"}, {"faces", Json::array({"box:1:xmin"})}}});
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", modalStudy("Cantilever", 3.3, wall, {{"count", 7}})}})).empty());
  const Json summary = solved(session, doc, "Cantilever");
  REQUIRE(summary["type"] == "modal");
  CHECK(summary["method"] == "lanczos");
  CHECK(summary["shift"] == 0.0);
  CHECK(summary["rigidModes"] == 0);
  CHECK(summary["freeBodies"].empty());
  CHECK(summary["residual"].get<double>() <= 1e-6);
  CHECK_THAT(summary["mass"].get<double>(), WithinRel(7850e-9 * 200.0 * 100.0, 1e-6));
  const Json& modes = summary["modes"];
  REQUIRE(modes.size() == 7);
  for (std::size_t k = 1; k < modes.size(); ++k) {
    CHECK(modes[k]["frequency"].get<double>() >= modes[k - 1]["frequency"].get<double>());
  }
  // The square section bends alike about both axes: the modes come in pairs.
  const double first = bendingHertz(1.8751, 200.0, 10.0);
  CHECK_THAT(modes[0]["frequency"].get<double>(), WithinRel(first, 0.025));
  CHECK_THAT(modes[1]["frequency"].get<double>(), WithinRel(modes[0]["frequency"].get<double>(), 0.01));
  CHECK_THAT(modes[2]["frequency"].get<double>() / modes[0]["frequency"].get<double>(), WithinRel(6.267, 0.03));
  CHECK_THAT(modes[3]["frequency"].get<double>(), WithinRel(modes[2]["frequency"].get<double>(), 0.01));
  // The third bending pair, beta L = 7.8548, and Saint-Venant torsion of a square, J = 0.1406 a^4 and
  // Ip = a^4 / 6, f = sqrt(G J / (rho Ip)) / (4 L), lie close: the torsion is the one that moves no mass.
  const double torsion = std::sqrt(210000.0 / 2.6 / 7850e-12 * 0.1406 * 6.0) / (4 * 200.0);
  std::size_t twisting = 0;
  std::vector<double> third;
  for (std::size_t k = 4; k < 7; ++k) {
    if (along(modes[k]["participation"], 1) + along(modes[k]["participation"], 2) < 1e-3) {
      ++twisting;
      CHECK_THAT(modes[k]["frequency"].get<double>(), WithinRel(torsion, 0.05));
    } else {
      third.push_back(modes[k]["frequency"].get<double>());
    }
  }
  CHECK(twisting == 1);
  REQUIRE(third.size() == 2);
  CHECK_THAT(third[0], WithinRel(third[1], 0.01));
  CHECK_THAT(third[0], WithinRel(bendingHertz(7.8548, 200.0, 10.0), 0.07));
  // The first bending pair carries 61.3 % of the mass along each bending axis and the second 18.8 %,
  // less what the wall holds; none moves the part along it.
  for (const std::size_t axis : {std::size_t{1}, std::size_t{2}}) {
    CHECK_THAT(along(modes[0]["participation"], axis) + along(modes[1]["participation"], axis), WithinRel(0.613, 0.03));
    CHECK_THAT(along(modes[2]["participation"], axis) + along(modes[3]["participation"], axis), WithinRel(0.188, 0.05));
  }
  CHECK(along(modes[0]["participation"], 0) < 1e-3);
  CHECK_THAT(along(modes[0]["effectiveMass"], 1) + along(modes[0]["effectiveMass"], 2),
             WithinRel((along(modes[0]["participation"], 1) + along(modes[0]["participation"], 2)) * summary["mass"].get<double>(), 1e-9));

  // A shape is drawn at 1 for its largest displacement, at the free end for the first.
  const Json shape = call(session, "results.field", {{"doc", doc}, {"study", "Cantilever"}, {"field", "displacement"}, {"mode", 1}});
  REQUIRE(errorOf(shape).empty());
  CHECK_THAT(shape["max"].get<double>(), WithinRel(1.0, 1e-12));
  CHECK_THAT(shape["maxAt"]["point"][0].get<double>(), WithinRel(200.0, 1e-9));
  CHECK(shape["min"].get<double>() == 0.0);
  CHECK(call(session, "results.field", {{"doc", doc}, {"study", "Cantilever"}, {"field", "deformation"}, {"mode", 3}})["values"].size() == 3 * shape["values"].size());
  CHECK_THAT(errorOf(call(session, "results.field", {{"doc", doc}, {"study", "Cantilever"}, {"field", "vonMises"}, {"mode", 1}})), ContainsSubstring("mode shapes only"));
  CHECK_THAT(errorOf(call(session, "results.field", {{"doc", doc}, {"study", "Cantilever"}, {"field", "displacement"}, {"mode", 8}})), ContainsSubstring("no mode 8"));
  const auto across = [&](std::size_t mode) {
    const Json values = call(session, "results.field", {{"doc", doc}, {"study", "Cantilever"}, {"field", "displacementY"}, {"mode", mode}});
    REQUIRE(errorOf(values).empty());
    return values["values"].get<std::vector<double>>();
  };
  const std::vector<double> firstShape = across(1);
  const std::vector<double> thirdShape = across(3);

  // Fewer modes, on one thread: the same frequencies.
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", modalStudy("Cantilever", 3.3, wall, {{"count", 4}})}})).empty());
  CHECK(call(session, "results.summary", {{"doc", doc}, {"study", "Cantilever"}})["current"] == false);
  const Json again = solved(session, doc, "Cantilever", 1);
  REQUIRE(again["modes"].size() == 4);
  CHECK_THAT(again["modes"][0]["frequency"].get<double>(), WithinRel(modes[0]["frequency"].get<double>(), 1e-7));
  CHECK_THAT(again["modes"][2]["frequency"].get<double>(), WithinRel(modes[2]["frequency"].get<double>(), 1e-7));
  // A shape has no sign of its own, yet another solve, with another basis, draws it with the same one.
  for (const auto& [mode, before] : {std::pair{std::size_t{1}, firstShape}, std::pair{std::size_t{3}, thirdShape}}) {
    const std::vector<double> after = across(mode);
    REQUIRE(after.size() == before.size());
    double drift = 0.0;
    for (std::size_t i = 0; i < after.size(); ++i) {
      drift = std::max(drift, std::abs(after[i] - before[i]));
    }
    CHECK(drift <= 1e-5);
  }
}

TEST_CASE("a free bar has six rigid modes at zero carrying all its mass, then its bending and axial modes") {
  Session session("test");
  const auto doc = steelBlock(session, 100.0, 10.0, 10.0);
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", modalStudy("Free", 5.0, Json::array(), {{"count", 8}})}})).empty());
  REQUIRE(call(session, "study.check", {{"doc", doc}, {"study", "Free"}})["problems"].empty());
  const Json summary = solved(session, doc, "Free");
  CHECK(summary["shift"].get<double>() < 0);
  CHECK(summary["residual"].get<double>() <= 1e-6);
  CHECK(summary["rigidModes"] == 6);
  REQUIRE(summary["freeBodies"].size() == 1);
  CHECK(summary["freeBodies"][0]["motions"].size() == 6);
  const Json& modes = summary["modes"];
  REQUIRE(modes.size() == 8);
  const double elastic = modes[6]["frequency"].get<double>();
  std::array<double, 3> rigidMass{};
  for (std::size_t k = 0; k < 6; ++k) {
    CHECK(modes[k]["rigid"] == true);
    CHECK(modes[k]["frequency"].get<double>() < 1e-3 * elastic);
    for (std::size_t axis = 0; axis < 3; ++axis) {
      rigidMass[axis] += along(modes[k]["participation"], axis);
    }
  }
  for (std::size_t axis = 0; axis < 3; ++axis) {
    CHECK_THAT(rigidMass[axis], WithinRel(1.0, 1e-6));
    CHECK_THAT(along(summary["participationTotal"], axis), WithinRel(1.0, 1e-6));
  }
  CHECK(modes[6]["rigid"] == false);
  // Free-free bending, beta L = 4.730, less a few percent of shear for a bar ten times as long as thick.
  CHECK_THAT(elastic, WithinRel(bendingHertz(4.7300, 100.0, 10.0), 0.06));
  CHECK_THAT(modes[7]["frequency"].get<double>(), WithinRel(elastic, 0.01));

  // The first axial mode, sqrt(E / rho) / (2 L), in a range of frequencies that leaves out the rigid ones.
  const double axial = std::sqrt(210000.0 / 7850e-12) / (2 * 100.0);
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", modalStudy("Free", 5.0, Json::array(), {{"count", 24}})}})).empty());
  const Json lowest = solved(session, doc, "Free");
  REQUIRE(lowest["modes"].size() == 24);
  REQUIRE(lowest["modes"][23]["frequency"].get<double>() > 1.2 * axial);
  std::vector<double> inRange;
  for (const Json& mode : lowest["modes"]) {
    const double f = mode["frequency"].get<double>();
    if (f >= 0.8 * axial && f <= 1.2 * axial) {
      inRange.push_back(f);
    }
  }
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", modalStudy("Free", 5.0, Json::array(), {{"count", 10}, {"low", 0.8 * axial}, {"high", 1.2 * axial}})}}))
              .empty());
  const Json ranged = solved(session, doc, "Free");
  // Every mode of the range once, none missed, none twice: those of the lowest 24.
  REQUIRE(!inRange.empty());
  REQUIRE(inRange.size() <= 10);
  REQUIRE(ranged["modes"].size() == inRange.size());
  for (std::size_t k = 0; k < inRange.size(); ++k) {
    CHECK_THAT(ranged["modes"][k]["frequency"].get<double>(), WithinRel(inRange[k], 1e-7));
  }
  CHECK(ranged["rigidModes"] == 0);
  std::size_t axialModes = 0;
  for (const Json& mode : ranged["modes"]) {
    const double f = mode["frequency"].get<double>();
    CHECK(f >= 0.8 * axial);
    CHECK(f <= 1.2 * axial);
    const Json x = call(session, "results.field", {{"doc", doc}, {"study", "Free"}, {"field", "displacementX"}, {"mode", mode["mode"]}});
    if (std::max(x["max"].get<double>(), -x["min"].get<double>()) > 0.95) {
      ++axialModes;
      CHECK_THAT(f, WithinRel(axial, 0.01));
      // The ends move apart: no net motion along the bar.
      CHECK(along(mode["participation"], 0) < 1e-6);
    }
  }
  CHECK(axialModes == 1);
}

TEST_CASE("the memory a solve needs is bounded below by the cheaper of the factor and the iterative solver") {
  // A part of the STEP campaign: 42 045 444 entries over 574 926 unknowns, its static peak 2.49 GB by CHOLMOD;
  // the solve it took fits in 1.5 x that peak with room for the bound.
  const double entries = 42045444.0;
  const double dofs = 574926.0;
  CHECK_THAT(simulation::iterativeBytes(entries, dofs), WithinRel(4.0 * entries + 112.0 * dofs + 40.8 * entries + 64e6, 1e-12));
  const double statics = simulation::leastSolveBytes(entries, dofs, false, false);
  CHECK_THAT(statics, WithinRel(8.0 * entries + 18.0 * (entries + dofs), 1e-12));
  CHECK(statics < 2.49e9);
  // The plate measured at 5.62 GB of hierarchy beside 139.5 M entries and 1.96 M unknowns fits its estimate,
  // and the three models killed at 152 to 164 M entries on a 7.5 GB room do not.
  CHECK(simulation::iterativeBytes(139.5e6, 1.959e6) >= 5.62e9 + 0.5e9);
  CHECK(simulation::iterativeBytes(139.5e6, 1.959e6) < 7.0e9);
  CHECK(simulation::iterativeBytes(164.0e6, 2.343e6) > 7.51e9);
  CHECK(simulation::iterativeBytes(152.3e6, 1.659e6) > 6.9e9);
  CHECK(simulation::leastSolveBytes(entries, dofs, false, true) == statics + 8.0 * entries);
  // A small model: the iterative solver's fixed share makes the factor's bound the lower one there too.
  CHECK(simulation::leastSolveBytes(1e5, 1e4, false, false) == 8e5 + 18.0 * (1e5 + 1e4));
  CHECK(simulation::leastSolveBytes(entries, dofs, true, false) == 16.0 * entries + 28.0 * entries + 18.0 * (entries + dofs));
}

TEST_CASE("a model whose matrices and solver would not fit in memory is refused before they are made, static and modal") {
  Session session("test");
  const auto doc = steelBlock(session, 100.0, 10.0, 10.0);
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", barStudy()}})).empty());
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", modalStudy("Bar modes", 5.0, Json::array(), {{"count", 6}})}})).empty());
  ::setenv("MONGE3D_MEMORY_LIMIT", "1000000", 1);
  const std::string statics = errorOf(call(session, "solve.run", {{"doc", doc}, {"study", "Tension"}, {"threads", 2}}));
  const std::string modal = errorOf(call(session, "solve.run", {{"doc", doc}, {"study", "Bar modes"}, {"threads", 2}}));
  ::unsetenv("MONGE3D_MEMORY_LIMIT");
  CHECK_THAT(statics, ContainsSubstring("unknowns of this mesh would take about") && ContainsSubstring("mesh it coarser"));
  CHECK_THAT(modal, ContainsSubstring("unknowns of this mesh would take about") && ContainsSubstring("mesh it coarser"));
  const Json summary = call(session, "solve.run", {{"doc", doc}, {"study", "Tension"}, {"threads", 2}});
  CHECK(errorOf(summary).empty());
}

TEST_CASE("a block meshed coarse enough to be solved whole gives the same six rigid modes and its mass") {
  Session session("test");
  const auto doc = steelBlock(session, 15.0, 10.0, 10.0);
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", modalStudy("Cube", 5.0, Json::array(), {{"count", 7}})}})).empty());
  const Json summary = solved(session, doc, "Cube");
  REQUIRE(summary["unknowns"].get<int>() <= 600);
  CHECK(summary["method"] == "dense");
  CHECK(summary["iterations"] == 0);
  CHECK(summary["residual"].get<double>() <= 1e-8);
  CHECK(summary["rigidModes"] == 6);
  CHECK_THAT(summary["mass"].get<double>(), WithinRel(7850e-9 * 1500.0, 1e-6));
  const Json& modes = summary["modes"];
  REQUIRE(modes.size() == 7);
  for (std::size_t k = 0; k < 6; ++k) {
    CHECK(modes[k]["frequency"].get<double>() < 1e-3 * modes[6]["frequency"].get<double>());
  }
  for (std::size_t axis = 0; axis < 3; ++axis) {
    CHECK_THAT(along(summary["participationTotal"], axis), WithinRel(1.0, 1e-6));
  }

  // Lanczos on the same model, forced, against the whole spectrum: the six rigid modes, a sixfold
  // eigenvalue, and the repeated ones of the square section, each found once.
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", modalStudy("Cube", 5.0, Json::array(), {{"count", 16}})}})).empty());
  const Json whole = solved(session, doc, "Cube");
  REQUIRE(whole["method"] == "dense");
  // One mode fewer, or the results of the dense solve would be given again.
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", modalStudy("Cube", 5.0, Json::array(), {{"count", 15}})}})).empty());
  ::setenv("MONGE3D_DENSE_LIMIT", "0", 1);
  const Json iterated = call(session, "solve.run", {{"doc", doc}, {"study", "Cube"}, {"threads", 2}});
  ::unsetenv("MONGE3D_DENSE_LIMIT");
  INFO(iterated.dump().substr(0, 2000));
  REQUIRE(errorOf(iterated).empty());
  CHECK(iterated["method"] == "lanczos");
  CHECK(iterated["iterations"].get<int>() > 0);
  CHECK(iterated["rigidModes"] == 6);
  CHECK(iterated["residual"].get<double>() <= 1e-6);
  REQUIRE(iterated["modes"].size() == 15);
  const double elastic = whole["modes"][6]["frequency"].get<double>();
  for (std::size_t k = 0; k < 15; ++k) {
    const double expected = whole["modes"][k]["frequency"].get<double>();
    const double got = iterated["modes"][k]["frequency"].get<double>();
    if (k < 6) {
      CHECK(got < 1e-3 * elastic);
    } else {
      CHECK_THAT(got, WithinRel(expected, 1e-7));
    }
  }
  for (std::size_t axis = 0; axis < 3; ++axis) {
    CHECK_THAT(along(iterated["participationTotal"], axis), WithinRel(along(whole["participationTotal"], axis), 1e-6));
  }
}

namespace {

// A straight TET10 with corners at o, o + x, o + y and o + z, its four faces turned outwards.
void addTet(simulation::TetMesh& mesh, const simulation::Vec3& o) {
  const auto base = static_cast<std::uint32_t>(mesh.nodes.size());
  const std::array<simulation::Vec3, 4> c = {o, simulation::Vec3{o[0] + 1, o[1], o[2]}, simulation::Vec3{o[0], o[1] + 1, o[2]}, simulation::Vec3{o[0], o[1], o[2] + 1}};
  mesh.nodes.insert(mesh.nodes.end(), c.begin(), c.end());
  constexpr std::array<std::array<std::uint32_t, 2>, 6> edges = {{{0, 1}, {0, 2}, {0, 3}, {1, 2}, {1, 3}, {2, 3}}};
  for (const auto& [a, b] : edges) {
    mesh.nodes.push_back({(c[a][0] + c[b][0]) / 2, (c[a][1] + c[b][1]) / 2, (c[a][2] + c[b][2]) / 2});
  }
  simulation::Tet tet{};
  for (std::uint32_t k = 0; k < 10; ++k) {
    tet[k] = base + k;
  }
  mesh.tets.push_back(tet);
  const auto mid = [&](std::uint32_t a, std::uint32_t b) {
    const auto at = std::ranges::find_if(edges, [&](const auto& e) { return (e[0] == a && e[1] == b) || (e[0] == b && e[1] == a); });
    return base + 4 + static_cast<std::uint32_t>(at - edges.begin());
  };
  for (const auto& [a, b, d] : std::array<std::array<std::uint32_t, 3>, 4>{{{0, 2, 1}, {0, 1, 3}, {0, 3, 2}, {1, 2, 3}}}) {
    mesh.boundary.push_back({base + a, base + b, base + d, mid(a, b), mid(b, d), mid(d, a)});
    mesh.boundaryFace.push_back(0);
  }
}

Json multiHeld(const std::string& name, Json faces, Json dofs) { return {{"name", name}, {"type", "userDefined"}, {"faces", std::move(faces)}, {"dofs", std::move(dofs)}}; }

}  // namespace

TEST_CASE("a body meshed in two pieces that do not touch is checked piece by piece, the free one named by its rank") {
  if (!simulation::solverAvailable()) {
    SKIP("this build has no solver");
  }
  simulation::TetMesh mesh;
  addTet(mesh, {0, 0, 0});
  addTet(mesh, {5, 0, 0});
  const std::vector<simulation::Body> bodies = {{"Compound", &mesh, {.youngsModulus = 210000.0, .poissonRatio = 0.3}, nullptr, 0.0}};
  simulation::Constraint fixed;
  fixed.name = "Fixed";
  fixed.components = {0.0, 0.0, 0.0};
  fixed.triangles = {{0, 0}};
  const std::vector<simulation::FreePiece> free = simulation::freePieces(bodies, {fixed});
  REQUIRE(free.size() == 1);
  CHECK(free[0].bodies == std::vector<std::uint32_t>{0});
  CHECK(free[0].piece == 2);
  CHECK(free[0].pieces == 2);
  CHECK(free[0].motions.size() == 6);
  CHECK_THAT(free[0].low[0], WithinRel(5.0, 1e-12));
  CHECK_THAT(free[0].high[0], WithinRel(6.0, 1e-12));
  CHECK(simulation::freeText(bodies, free) ==
        "Compound, piece 2 of 2, is free to move (translation along X, translation along Y, translation along Z, rotation about X, rotation about Y, rotation about Z): add constraints that hold it");

  // Held on one face of each piece, nothing is free; the second piece held along Z only slides and turns about Z.
  fixed.triangles = {{0, 0}, {0, 4}};
  CHECK(simulation::freePieces(bodies, {fixed}).empty());
  simulation::Constraint slide;
  slide.name = "Slide";
  slide.components = {std::nullopt, std::nullopt, 0.0};
  slide.triangles = {{0, 4}};
  fixed.triangles = {{0, 0}};
  const auto sliding = simulation::freePieces(bodies, {fixed, slide});
  REQUIRE(sliding.size() == 1);
  CHECK(sliding[0].motions.size() == 3);
}

TEST_CASE("touching bodies of a part are glued; a body apart is named by the model check as the solve names it, and a constraint on whole bodies holds it") {
  Session session("test");
  const auto doc = newPart(session, "Three blocks");
  for (const Json& params : {Json{{"dx", 20.0}, {"dy", 10.0}, {"dz", 10.0}}, Json{{"origin", {20.0, 0.0, 0.0}}, {"dx", 20.0}, {"dy", 10.0}, {"dz", 10.0}},
                             Json{{"origin", {60.0, 0.0, 0.0}}, {"dx", 20.0}, {"dy", 10.0}, {"dz", 10.0}}}) {
    REQUIRE(call(session, "feature.add", {{"doc", doc}, {"type", "block"}, {"params", params}}).contains("id"));
  }
  const Json state = call(session, "doc.state", {{"doc", doc}});
  REQUIRE(state["bodies"].size() == 3);
  Json names = Json::array();
  for (const Json& body : state["bodies"]) {
    names.push_back(body["name"]);
  }
  const Json steel = {{"name", "Bench steel"}, {"category", "Steel"}, {"density", 7850.0}, {"youngsModulus", modulus}, {"poissonRatio", 0.3}, {"thermalExpansion", 12e-6}, {"color", {0.5, 0.5, 0.5}}};
  REQUIRE(errorOf(call(session, "material.save", {{"doc", doc}, {"material", steel}})).empty());
  REQUIRE(errorOf(call(session, "material.assign", {{"doc", doc}, {"bodies", names}, {"material", "Bench steel"}})).empty());
  Json study = {{"name", "Tension"},
                {"mesh", {{"size", 5.0}}},
                {"constraints",
                 {multiHeld("Sym X", {"box:1:xmin"}, {0.0, nullptr, nullptr}), multiHeld("Sym Y", {"box:1:ymin", "box:2:ymin"}, {nullptr, 0.0, nullptr}),
                  multiHeld("Sym Z", {"box:1:zmin", "box:2:zmin"}, {nullptr, nullptr, 0.0})}},
                {"loads", Json::array({Json{{"name", "Pull"}, {"type", "force"}, {"faces", Json::array({"box:2:xmax"})}, {"mode", "components"}, {"components", {1000.0, 0.0, 0.0}}}})}};
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());

  const Json gluing = call(session, "study.gluing", {{"doc", doc}, {"study", "Tension"}});
  INFO(gluing.dump());
  REQUIRE(gluing["pairs"].size() == 1);
  CHECK(gluing["pairs"][0]["source"] == "box:1:xmax");
  CHECK(gluing["pairs"][0]["target"] == "box:2:xmin");

  // Unmeshed, the check cannot see the free body; asked to mesh, it names it as the solve does.
  CHECK(call(session, "study.check", {{"doc", doc}, {"study", "Tension"}})["problems"].empty());
  const Json checked = call(session, "study.check", {{"doc", doc}, {"study", "Tension"}, {"mesh", true}});
  INFO(checked.dump());
  REQUIRE(checked["free"].size() == 1);
  CHECK(checked["free"][0]["bodies"] == Json::array({names[2]}));
  CHECK(checked["free"][0]["piece"] == 0);
  CHECK(checked["free"][0]["motions"].size() == 6);
  CHECK_THAT(checked["free"][0]["low"][0].get<double>(), WithinRel(60.0, 1e-9));
  REQUIRE(checked["problems"].size() == 1);
  const std::string text = checked["problems"][0].get<std::string>();
  CHECK_THAT(text, ContainsSubstring(names[2].get<std::string>() + " is free to move"));
  CHECK_THAT(errorOf(call(session, "solve.run", {{"doc", doc}, {"study", "Tension"}})), ContainsSubstring(text));
  // Read again without meshing, the check finds the same on the mesh it made.
  CHECK(call(session, "study.check", {{"doc", doc}, {"study", "Tension"}})["problems"] == checked["problems"]);

  study["constraints"].push_back({{"name", "Hold the block"}, {"type", "fixed"}, {"bodies", Json::array({names[2]})}});
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
  const Json held = call(session, "study.check", {{"doc", doc}, {"study", "Tension"}});
  INFO(held.dump());
  CHECK(held["problems"].empty());
  CHECK(held["free"].empty());
  const Json summary = solved(session, doc, "Tension");
  // The two glued blocks stretch as one bar 40 long: F L / (E A), E in MPa.
  CHECK_THAT(summary["fields"]["displacementX"]["max"].get<double>(), WithinRel(1000.0 * 40.0 / (210000.0 * 100.0), 2e-3));

  Json wrong = study;
  wrong["constraints"].back()["bodies"] = Json::array({"no such body"});
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", wrong}})).empty());
  CHECK_THAT(call(session, "study.check", {{"doc", doc}, {"study", "Tension"}})["problems"][0].get<std::string>(), ContainsSubstring("names a body the study does not mesh"));
  wrong["constraints"].back()["bodies"] = Json::array();
  CHECK_THAT(errorOf(call(session, "study.save", {{"doc", doc}, {"study", wrong}})), ContainsSubstring("list of one name or more"));
}

TEST_CASE("the glued pair of a part's two blocks becomes a contact that presses F / A, and once unglued leaves the upper block free") {
  Session session("test");
  const auto doc = newPart(session, "Stack");
  for (const Json& params : {Json{{"dx", 10.0}, {"dy", 10.0}, {"dz", 10.0}}, Json{{"origin", {0.0, 0.0, 10.0}}, {"dx", 10.0}, {"dy", 10.0}, {"dz", 10.0}}}) {
    REQUIRE(call(session, "feature.add", {{"doc", doc}, {"type", "block"}, {"params", params}}).contains("id"));
  }
  const Json bodies = call(session, "doc.state", {{"doc", doc}})["bodies"];
  Json names = Json::array();
  for (const Json& body : bodies) {
    names.push_back(body["name"]);
  }
  REQUIRE(names.size() == 2);
  const Json steel = {{"name", "Bench steel"}, {"category", "Steel"}, {"density", 7850.0}, {"youngsModulus", modulus}, {"poissonRatio", 0.3}, {"thermalExpansion", 12e-6}, {"color", {0.5, 0.5, 0.5}}};
  REQUIRE(errorOf(call(session, "material.save", {{"doc", doc}, {"material", steel}})).empty());
  REQUIRE(errorOf(call(session, "material.assign", {{"doc", doc}, {"bodies", names}, {"material", "Bench steel"}})).empty());
  Json study = {{"name", "Press"},
                {"mesh", {{"size", 4.0}}},
                {"constraints",
                 {multiHeld("Sym X", {"box:1:xmin", "box:2:xmin"}, {0.0, nullptr, nullptr}), multiHeld("Sym Y", {"box:1:ymin", "box:2:ymin"}, {nullptr, 0.0, nullptr}),
                  multiHeld("Base", {"box:1:zmin"}, {nullptr, nullptr, 0.0})}},
                {"loads", Json::array({Json{{"name", "Push"}, {"type", "pressure"}, {"faces", Json::array({"box:2:zmax"})}, {"pressure", 10e6}}})}};
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());

  const Json gluing = call(session, "study.gluing", {{"doc", doc}, {"study", "Press"}});
  INFO(gluing.dump());
  CHECK(gluing["automatic"] == true);
  CHECK(gluing["assembly"] == false);
  CHECK(gluing["solids"] == 2);
  REQUIRE(gluing["pairs"].size() == 1);
  const Json pair = gluing["pairs"][0];
  CHECK(pair["name"] == "Face Pair 1");
  CHECK(std::set<std::string>{pair["source"].get<std::string>(), pair["target"].get<std::string>()} == std::set<std::string>{"box:1:zmax", "box:2:zmin"});

  // Converted to a contact: the pair is no longer glued, and the faces press with F / A.
  study["contacts"] = Json::array({Json{{"name", "Contact 1"}, {"source", Json::array({pair["source"]})}, {"target", Json::array({pair["target"]})}, {"searchDistance", 0.01}}});
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
  {
    const Json summary = solved(session, doc, "Press");
    CHECK_THAT(summary["fields"]["contactPressure"]["max"].get<double>(), WithinRel(10e6, 0.02));
    CHECK_THAT(summary["fields"]["contactPressure"]["min"].get<double>(), WithinRel(10e6, 0.02));
    CHECK(summary["fields"]["contactStatus"]["max"] == 2.0);
    CHECK_THAT(std::abs(summary["contact"]["contacts"][0]["normalForce"][2].get<double>()), WithinRel(1000.0, 1e-6));
  }

  // Deleted: left out of the automatic gluing and kept with the study, the upper block rises free along Z.
  study.erase("contacts");
  study["unglued"] = Json::array({Json{{"source", pair["target"]}, {"target", pair["source"]}}});
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
  const Json saved = call(session, "doc.state", {{"doc", doc}})["studies"][0];
  CHECK(saved["unglued"].size() == 1);
  const Json unglued = call(session, "study.gluing", {{"doc", doc}, {"study", "Press"}});
  CHECK(unglued["automatic"] == true);
  CHECK(unglued["pairs"].empty());
  // Create Face Pairs searches again without the list.
  CHECK(call(session, "study.gluing", {{"doc", doc}, {"study", "Press"}, {"searchDistance", 0.01}})["pairs"].size() == 1);
  const Json checked = call(session, "study.check", {{"doc", doc}, {"study", "Press"}, {"mesh", true}});
  INFO(checked.dump());
  REQUIRE(checked["free"].size() == 1);
  CHECK(checked["free"][0]["bodies"] == Json::array({names[1]}));
  CHECK(checked["free"][0]["motions"].size() == 1);
  REQUIRE(checked["problems"].size() == 1);
  CHECK_THAT(checked["problems"][0].get<std::string>(), ContainsSubstring(names[1].get<std::string>() + " is free to move"));

  study["unglued"] = Json::array({Json{{"source", "box:1:zmax"}}});
  CHECK_THAT(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})), ContainsSubstring("an unglued face pair has a target face"));
}

TEST_CASE("touching bodies make one contact region per pair, bonded until made frictionless or suppressed") {
  Session session("test");
  const auto doc = newPart(session, "Stack");
  for (const Json& params : {Json{{"dx", 10.0}, {"dy", 10.0}, {"dz", 10.0}}, Json{{"origin", {0.0, 0.0, 10.0}}, {"dx", 10.0}, {"dy", 10.0}, {"dz", 10.0}}}) {
    REQUIRE(call(session, "feature.add", {{"doc", doc}, {"type", "block"}, {"params", params}}).contains("id"));
  }
  Json names = Json::array();
  const Json bodies = call(session, "doc.state", {{"doc", doc}})["bodies"];
  for (const Json& body : bodies) {
    names.push_back(body["name"]);
  }
  REQUIRE(names.size() == 2);
  const Json steel = {{"name", "Bench steel"}, {"category", "Steel"}, {"density", 7850.0}, {"youngsModulus", modulus}, {"poissonRatio", 0.3}, {"thermalExpansion", 12e-6}, {"color", {0.5, 0.5, 0.5}}};
  REQUIRE(errorOf(call(session, "material.save", {{"doc", doc}, {"material", steel}})).empty());
  REQUIRE(errorOf(call(session, "material.assign", {{"doc", doc}, {"bodies", names}, {"material", "Bench steel"}})).empty());
  Json study = {{"name", "Press"},
                {"mesh", {{"size", 4.0}}},
                {"constraints",
                 {multiHeld("Sym X", {"box:1:xmin", "box:2:xmin"}, {0.0, nullptr, nullptr}), multiHeld("Sym Y", {"box:1:ymin", "box:2:ymin"}, {nullptr, 0.0, nullptr}),
                  multiHeld("Base", {"box:1:zmin"}, {nullptr, nullptr, 0.0})}},
                {"loads", Json::array({Json{{"name", "Push"}, {"type", "pressure"}, {"faces", Json::array({"box:2:zmax"})}, {"pressure", 10e6}}})},
                {"connections", {{"searchDistance", 0.01}, {"regions", Json::array()}}}};
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());

  const Json found = call(session, "study.connections", {{"doc", doc}, {"study", "Press"}});
  INFO(found.dump());
  REQUIRE(found["regions"].size() == 1);
  const Json& region = found["regions"][0];
  CHECK(region["scope"] == "automatic");
  CHECK(region["type"] == "bonded");
  CHECK(region["suppressed"] == false);
  CHECK(region["key"] == Json::array({names[0], names[1]}));
  CHECK(region["contact"]["faces"] == Json::array({"box:1:zmax"}));
  CHECK(region["target"]["faces"] == Json::array({"box:2:zmin"}));
  CHECK(region["contact"]["bodies"] == Json::array({Json{{"body", names[0]}, {"piece", 0}}}));
  CHECK_THAT(region["contact"]["area"].get<double>(), WithinRel(100.0, 1e-9));
  CHECK_THAT(region["target"]["area"].get<double>(), WithinRel(100.0, 1e-9));

  // Frictionless: the faces press with F / A instead of being tied.
  study["connections"]["regions"] = Json::array({Json{{"bodies", region["key"]}, {"type", "frictionless"}}});
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
  {
    const Json summary = solved(session, doc, "Press");
    CHECK_THAT(summary["fields"]["contactPressure"]["max"].get<double>(), WithinRel(10e6, 0.02));
    CHECK_THAT(std::abs(summary["contact"]["contacts"][0]["normalForce"][2].get<double>()), WithinRel(1000.0, 1e-6));
    CHECK(summary["contact"]["contacts"][0]["name"].get<std::string>().starts_with("Frictionless - "));
    CHECK(call(session, "mesh.state", {{"doc", doc}, {"study", "Press"}})["contactZones"].empty());
  }

  // Flipped and renamed, the sides swap and the name holds.
  study["connections"]["regions"][0]["flipped"] = true;
  study["connections"]["regions"][0]["name"] = "Shim";
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
  const Json flipped = call(session, "study.connections", {{"doc", doc}, {"study", "Press"}})["regions"][0];
  CHECK(flipped["contact"]["faces"] == Json::array({"box:2:zmin"}));
  CHECK(flipped["name"] == "Shim");

  // Suppressed, kept in the list, the upper block is free.
  study["connections"]["regions"] = Json::array({Json{{"bodies", Json::array({names[1], names[0]})}, {"type", "bonded"}, {"suppressed", true}}});
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
  CHECK(call(session, "study.connections", {{"doc", doc}, {"study", "Press"}})["regions"][0]["suppressed"] == true);
  const Json checked = call(session, "study.check", {{"doc", doc}, {"study", "Press"}, {"mesh", true}});
  REQUIRE(checked["free"].size() == 1);
  CHECK(checked["free"][0]["bodies"] == Json::array({names[1]}));

  // A region given by its faces, beside the one found.
  study["connections"]["regions"].push_back(Json{{"type", "bonded"}, {"contact", {"box:1:zmax"}}, {"target", {"box:2:zmin"}}});
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
  const Json both = call(session, "study.connections", {{"doc", doc}, {"study", "Press"}})["regions"];
  REQUIRE(both.size() == 2);
  CHECK(both[1]["scope"] == "manual");
  CHECK(both[1]["id"] == "manual:1");
  CHECK(call(session, "study.check", {{"doc", doc}, {"study", "Press"}, {"mesh", true}})["free"].empty());

  study["connections"]["regions"] = Json::array({Json{{"bodies", Json::array({names[0]})}}});
  CHECK_THAT(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})), ContainsSubstring("between two bodies"));
  const Json modal = {{"name", "Modes"}, {"type", "modal"}, {"connections", {{"regions", Json::array({Json{{"bodies", Json::array({names[0], names[1]})}, {"type", "frictionless"}}})}}}};
  CHECK_THAT(errorOf(call(session, "study.save", {{"doc", doc}, {"study", modal}})), ContainsSubstring("only a linearStatics study has frictionless"));
}

TEST_CASE("a second study of the same bodies and mesh settings takes the first one's meshes; other settings mesh again") {
  Session session("test");
  const auto doc = steelBlock(session, 100.0, 10.0, 10.0);
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", barStudy()}})).empty());
  const Json first = call(session, "mesh.generate", {{"doc", doc}, {"study", "Tension"}});
  REQUIRE(first["failed"].empty());

  Json second = barStudy();
  second["name"] = "Second";
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", second}})).empty());
  // A mesher that crashes shows whether the second study meshed or took the mesh.
  ::setenv("MONGE3D_MESHER", fakeMesher("reuse", "kill -SEGV $$").c_str(), 1);
  const Json state = call(session, "mesh.state", {{"doc", doc}, {"study", "Second"}});
  CHECK(state["meshed"] == true);
  CHECK(state["current"] == true);
  const Json taken = call(session, "mesh.generate", {{"doc", doc}, {"study", "Second"}});
  INFO(taken.dump().substr(0, 2000));
  CHECK(taken["failed"].empty());
  CHECK(taken["bodies"][0]["nodes"] == first["bodies"][0]["nodes"]);
  CHECK(errorOf(call(session, "solve.run", {{"doc", doc}, {"study", "Second"}, {"threads", 2}})).empty());

  second["mesh"]["size"] = 4.0;
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", second}})).empty());
  CHECK(call(session, "mesh.generate", {{"doc", doc}, {"study", "Second"}})["failed"].size() == 1);
  ::unsetenv("MONGE3D_MESHER");
}

TEST_CASE("the iterative solver gives the direct solver's plate pinned at its hole and pulled by an enforced displacement") {
  Session session("test");
  const auto doc = steelBlock(session, 60.0, 40.0, 5.0);
  REQUIRE(errorOf(call(session, "feature.add",
                       {{"doc", doc}, {"type", "cylinder"}, {"params", {{"point", {20.0, 20.0, -1.0}}, {"diameter", 10.0}, {"height", 7.0}, {"boolean", "subtract"}}}}))
              .empty());
  const Json study = {{"name", "Pin"},
                      {"mesh", {{"size", 4.0}}},
                      {"constraints",
                       {Json{{"name", "Hole"}, {"type", "pinned"}, {"faces", Json::array({"cylinder:2:wall"})}},
                        enforced("End", "box:1:xmax", {{"mode", "normal"}, {"magnitude", 0.01}})}},
                      {"loads", Json::array({Json{{"name", "Side"}, {"type", "force"}, {"faces", Json::array({"box:1:ymax"})}, {"mode", "components"}, {"components", {0.0, 0.0, 500.0}}}})}};
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
  const Json direct = solved(session, doc, "Pin");
  REQUIRE(direct["method"] == "cholmod");
  Json again = study;
  again["constraints"][0]["name"] = "Hole again";
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", again}})).empty());
  ::setenv("MONGE3D_DIRECT_LIMIT", "0", 1);
  const Json iterative = call(session, "solve.run", {{"doc", doc}, {"study", "Pin"}, {"threads", 3}});
  ::unsetenv("MONGE3D_DIRECT_LIMIT");
  INFO(iterative.dump().substr(0, 2000));
  REQUIRE(errorOf(iterative).empty());
  CHECK(iterative["method"] == "amg-cg");
  CHECK(iterative["unknowns"] == direct["unknowns"]);
  for (const char* name : {"vonMises", "displacementX", "displacementZ"}) {
    INFO(name);
    CHECK_THAT(iterative["fields"][name]["max"].get<double>(), WithinRel(direct["fields"][name]["max"].get<double>(), 1e-5));
  }
  for (std::size_t c = 0; c < 2; ++c) {
    for (std::size_t k = 0; k < 3; ++k) {
      CHECK(std::abs(iterative["reactions"][c]["force"][k].get<double>() - direct["reactions"][c]["force"][k].get<double>()) <=
            1e-5 * norm(direct["reactions"][1]["force"]));
    }
  }
}

TEST_CASE("an undo of a load edit keeps the mesh, and gives back the results solved before it as current") {
  Session session("test");
  const auto doc = steelBlock(session, 100.0, 10.0, 10.0);
  // A hole cut: an undo rebuilds a solid whose text differs from the one meshed.
  REQUIRE(errorOf(call(session, "feature.add", {{"doc", doc}, {"type", "cylinder"}, {"params", {{"point", {50.0, 5.0, -1.0}}, {"diameter", 4.0}, {"height", 12.0}, {"boolean", "subtract"}}}})).empty());
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", barStudy()}})).empty());
  solved(session, doc, "Tension");
  Json doubled = barStudy();
  doubled["loads"][0]["components"] = {2000.0, 0.0, 0.0};
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", doubled}})).empty());
  CHECK(call(session, "mesh.state", {{"doc", doc}, {"study", "Tension"}})["current"] == true);
  CHECK(call(session, "results.summary", {{"doc", doc}, {"study", "Tension"}})["current"] == false);
  REQUIRE(errorOf(call(session, "doc.undo", {{"doc", doc}})).empty());
  CHECK(call(session, "mesh.state", {{"doc", doc}, {"study", "Tension"}})["current"] == true);
  const Json back = call(session, "results.summary", {{"doc", doc}, {"study", "Tension"}});
  CHECK(back["current"] == true);
  const double peak = back["fields"]["vonMises"]["max"].get<double>();
  REQUIRE(errorOf(call(session, "doc.redo", {{"doc", doc}})).empty());
  CHECK(call(session, "mesh.state", {{"doc", doc}, {"study", "Tension"}})["current"] == true);
  // The same mesh, twice the load: twice the stress, linear.
  CHECK_THAT(solved(session, doc, "Tension")["fields"]["vonMises"]["max"].get<double>(), WithinRel(2 * peak, 1e-6));
}

TEST_CASE("two holes moved apart symmetrically, the volume, area, centre and box kept, leave the mesh and results out of date") {
  Session session("test");
  const auto doc = steelBlock(session, 100.0, 10.0, 10.0);
  const auto hole = [](double x) { return Json{{"point", {x, 5.0, -1.0}}, {"diameter", 4.0}, {"height", 12.0}, {"boolean", "subtract"}}; };
  REQUIRE(call(session, "feature.add", {{"doc", doc}, {"type", "cylinder"}, {"params", hole(30.0)}})["id"] == 2);
  REQUIRE(call(session, "feature.add", {{"doc", doc}, {"type", "cylinder"}, {"params", hole(70.0)}})["id"] == 3);
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", barStudy()}})).empty());
  solved(session, doc, "Tension");
  REQUIRE(errorOf(call(session, "feature.update", {{"doc", doc}, {"id", 2}, {"params", hole(20.0)}})).empty());
  REQUIRE(errorOf(call(session, "feature.update", {{"doc", doc}, {"id", 3}, {"params", hole(80.0)}})).empty());
  CHECK(call(session, "mesh.state", {{"doc", doc}, {"study", "Tension"}})["current"] == false);
  CHECK(call(session, "results.summary", {{"doc", doc}, {"study", "Tension"}})["current"] == false);
  solved(session, doc, "Tension");
  CHECK(call(session, "mesh.state", {{"doc", doc}, {"study", "Tension"}})["current"] == true);
}

TEST_CASE("a suppressed constraint or load stays in the study and is left out of its check and its solve") {
  Session session("test");
  const auto doc = steelBlock(session, 100.0, 10.0, 10.0);
  Json study = barStudy();
  study["loads"].push_back({{"name", "Extra"}, {"type", "force"}, {"faces", Json::array({"box:1:xmax"})}, {"mode", "components"}, {"components", {5000.0, 0.0, 0.0}}, {"suppressed", true}});
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
  CHECK(call(session, "doc.state", {{"doc", doc}})["studies"][0]["loads"][1]["suppressed"] == true);
  CHECK_FALSE(call(session, "doc.state", {{"doc", doc}})["studies"][0]["loads"][0].contains("suppressed"));
  const Json summary = solved(session, doc, "Tension");
  CHECK_THAT(summary["fields"]["vonMises"]["max"].get<double>(), WithinRel(10.0e6, 1e-6));
  CHECK(summary["reactions"].size() == 3);

  study["loads"][1]["suppressed"] = false;
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
  CHECK_THAT(solved(session, doc, "Tension")["fields"]["vonMises"]["max"].get<double>(), WithinRel(60.0e6, 1e-6));

  study["loads"][0]["suppressed"] = true;
  study["loads"][1]["suppressed"] = true;
  study["constraints"][0]["suppressed"] = true;
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
  const Json problems = call(session, "study.check", {{"doc", doc}, {"study", "Tension"}})["problems"];
  CHECK(std::ranges::any_of(problems, [](const Json& p) { return p.get<std::string>() == "the study has no load"; }));
  study["loads"][0]["suppressed"] = "yes";
  CHECK_THAT(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})), ContainsSubstring("true or false"));
}

TEST_CASE("a Simply Supported end holds the bar along its normal only: the bar in tension, its reaction the pull") {
  Session session("test");
  // No material: the default S235JR, E 210 GPa and nu 0.3 as the bench steel.
  const auto doc = blockPart(session, "Bar", 100.0, 10.0, 10.0);
  Json study = barStudy();
  study["constraints"][0] = {{"name", "Support"}, {"type", "simplySupported"}, {"faces", Json::array({"box:1:xmin"})}};
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
  const Json summary = solved(session, doc, "Tension");
  checkBalanced(summary);
  CHECK_THAT(summary["fields"]["vonMises"]["max"].get<double>(), WithinRel(10.0e6, 1e-6));
  CHECK_THAT(summary["fields"]["displacementX"]["max"].get<double>(), WithinRel(1000.0 * 100.0 / (210000.0 * 100.0), 1e-6));
  // The end narrows freely: nu sigma / E across its width.
  CHECK_THAT(summary["fields"]["displacementY"]["min"].get<double>(), WithinRel(-0.3 * 10.0 / 210000.0 * 10.0, 1e-6));
  // The default material's yield, EN 10025-2, beside the results.
  REQUIRE(summary["materials"].size() == 1);
  CHECK(summary["materials"][0]["material"] == "Steel S235JR");
  CHECK_THAT(summary["materials"][0]["yieldStrength"].get<double>(), WithinRel(235.0e6, 1e-12));
  const Json mesh = call(session, "mesh.state", {{"doc", doc}, {"study", "Tension"}});
  REQUIRE(mesh["defaultSizes"].size() == 1);
  CHECK(mesh["defaultSizes"][0].get<double>() <= mesh["defaultSize"].get<double>());
  REQUIRE(summary["reactions"][0]["constraint"] == "Support");
  CHECK_THAT(summary["reactions"][0]["force"][0].get<double>(), WithinRel(-1000.0, 1e-6));
  CHECK(std::abs(summary["reactions"][0]["force"][1].get<double>()) <= 1e-6);
  CHECK(std::abs(summary["reactions"][0]["force"][2].get<double>()) <= 1e-6);
}

TEST_CASE("a bearing load on a rod clamped at its base: the whole force across the axis, bending as a uniform load") {
  Session session("test");
  const auto doc = cylinderPart(session, "Rod", 10.0, 100.0);
  giveSteel(session, doc);
  const Json clamp = {{"name", "Base"}, {"type", "fixed"}, {"faces", Json::array({"cylinder:1:start"})}};
  // The axial part of the direction does not bear.
  const Json bearing = {{"name", "Bearing"}, {"type", "bearing"}, {"faces", Json::array({"cylinder:1:wall"})}, {"direction", {1.0, 0.0, 1.0}}, {"force", 100.0}};
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", {{"name", "Rod"}, {"mesh", {{"size", 2.5}}}, {"constraints", {clamp}}, {"loads", {bearing}}}}})).empty());
  const Json summary = solved(session, doc, "Rod");
  checkBalanced(summary);
  CHECK_THAT(summary["applied"][0].get<double>(), WithinRel(100.0, 1e-9));
  CHECK(std::abs(summary["applied"][1].get<double>()) <= 0.5);
  CHECK(std::abs(summary["applied"][2].get<double>()) <= 1e-9);
  // Euler-Bernoulli under w = F / L: F L^3 / (8 E I), I = pi r^4 / 4; shear adds F L / (2 k G A), under 1 %.
  const double inertia = std::numbers::pi * std::pow(5.0, 4) / 4;
  const double tip = 100.0 * std::pow(100.0, 3) / (8 * 210000.0 * inertia) + 100.0 * 100.0 / (2 * 0.9 * 210000.0 / 2.6 * std::numbers::pi * 25.0);
  // A few elements across the section make it a little softer than the round one (+4 % at this size).
  const double bent = summary["fields"]["displacementX"]["max"].get<double>();
  CHECK_THAT(bent, WithinRel(tip, 0.08));
  CHECK(summary["fields"]["displacementY"]["max"].get<double>() <= 0.02 * tip);
  // On the same mesh the beam bends as under the same force spread evenly over the wall: both are uniform along the rod.
  const Json even = {{"name", "Even"}, {"type", "force"}, {"faces", Json::array({"cylinder:1:wall"})}, {"mode", "components"}, {"components", {100.0, 0.0, 0.0}}};
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", {{"name", "Rod"}, {"mesh", {{"size", 2.5}}}, {"constraints", {clamp}}, {"loads", {even}}}}})).empty());
  CHECK_THAT(solved(session, doc, "Rod")["fields"]["displacementX"]["max"].get<double>(), WithinRel(bent, 0.01));

  Json along = bearing;
  along["direction"] = {0.0, 0.0, 1.0};
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", {{"name", "Rod"}, {"mesh", {{"size", 2.5}}}, {"constraints", {clamp}}, {"loads", {along}}}}})).empty());
  CHECK_THAT(errorOf(call(session, "solve.run", {{"doc", doc}, {"study", "Rod"}})), ContainsSubstring("pushes along the axis"));
  Json flat = bearing;
  flat["faces"] = Json::array({"cylinder:1:end"});
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", {{"name", "Rod"}, {"mesh", {{"size", 2.5}}}, {"constraints", {clamp}}, {"loads", {flat}}}}})).empty());
  CHECK_THAT(errorOf(call(session, "solve.run", {{"doc", doc}, {"study", "Rod"}})), ContainsSubstring("acts on cylindrical faces"));
}

TEST_CASE("a bearing load in a bore pushes the half it faces: a plate held at one end, the reaction the force") {
  Session session("test");
  const auto doc = steelBlock(session, 60.0, 40.0, 5.0);
  REQUIRE(errorOf(call(session, "feature.add",
                       {{"doc", doc}, {"type", "cylinder"}, {"params", {{"point", {40.0, 20.0, -1.0}}, {"diameter", 10.0}, {"height", 7.0}, {"boolean", "subtract"}}}}))
              .empty());
  const Json study = {{"name", "Lug"},
                      {"mesh", {{"size", 3.0}}},
                      {"constraints", {Json{{"name", "End"}, {"type", "fixed"}, {"faces", Json::array({"box:1:xmin"})}}}},
                      {"loads", {Json{{"name", "Pin"}, {"type", "bearing"}, {"faces", Json::array({"cylinder:2:wall"})}, {"direction", {1.0, 0.0, 0.0}}, {"force", 1000.0}}}}};
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
  const Json summary = solved(session, doc, "Lug");
  checkBalanced(summary);
  CHECK_THAT(summary["reactions"][0]["force"][0].get<double>(), WithinRel(-1000.0, 1e-6));
  CHECK(std::abs(summary["reactions"][0]["force"][1].get<double>()) <= 1e-2 * 1000.0);
  // The pin pulls the lug towards +X: the ligament beyond the hole is pressed, the plate stretched.
  CHECK(summary["fields"]["displacementX"]["max"].get<double>() > 0);
  CHECK(summary["fields"]["displacementX"]["min"].get<double>() > -1e-6);
}
