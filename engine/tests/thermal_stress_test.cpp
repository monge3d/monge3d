// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Thermal stress against closed forms. A temperature linear in space gives a quadratic displacement,
// which parabolic tetrahedra hold exactly: every case below is exact to the solver's rounding.
#include <catch2/catch_test_macros.hpp>
#include <catch2/matchers/catch_matchers_floating_point.hpp>
#include <catch2/matchers/catch_matchers_string.hpp>

#include <algorithm>
#include <cmath>
#include <functional>
#include <map>
#include <optional>
#include <string>
#include <utility>

#include "assembly_support.hpp"
#include "simulation/simulation.hpp"

using namespace assembled;
using Catch::Matchers::ContainsSubstring;
using Catch::Matchers::WithinAbs;
using Catch::Matchers::WithinRel;

namespace {

// A test material, not a library one: MPa and 1/K.
constexpr double youngs = 210000.0;
constexpr double poisson = 0.3;
constexpr double alpha = 12e-6;
constexpr double reference = 293.15;

// A box of nx by ny by nz cubes, each cut into six tetrahedra about its diagonal.
simulation::TetMesh boxMesh(double lx, double ly, double lz, std::uint32_t nx, std::uint32_t ny, std::uint32_t nz) {
  simulation::TetMesh mesh;
  const auto corner = [&](std::uint32_t i, std::uint32_t j, std::uint32_t k) { return (k * (ny + 1) + j) * (nx + 1) + i; };
  for (std::uint32_t k = 0; k <= nz; ++k) {
    for (std::uint32_t j = 0; j <= ny; ++j) {
      for (std::uint32_t i = 0; i <= nx; ++i) {
        mesh.nodes.push_back({lx * i / nx, ly * j / ny, lz * k / nz});
      }
    }
  }
  std::map<std::pair<std::uint32_t, std::uint32_t>, std::uint32_t> middles;
  const auto middle = [&](std::uint32_t a, std::uint32_t b) {
    const auto key = std::minmax(a, b);
    const auto [it, made] = middles.try_emplace(key, static_cast<std::uint32_t>(mesh.nodes.size()));
    if (made) {
      const auto& p = mesh.nodes[a];
      const auto& q = mesh.nodes[b];
      mesh.nodes.push_back({(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2});
    }
    return it->second;
  };
  constexpr std::array<std::array<int, 3>, 6> orders = {{{0, 1, 2}, {0, 2, 1}, {1, 0, 2}, {1, 2, 0}, {2, 0, 1}, {2, 1, 0}}};
  constexpr std::array<std::array<std::size_t, 2>, 6> edges = {{{0, 1}, {0, 2}, {0, 3}, {1, 2}, {1, 3}, {2, 3}}};
  std::vector<std::array<std::uint32_t, 10>> raw;
  for (std::uint32_t k = 0; k < nz; ++k) {
    for (std::uint32_t j = 0; j < ny; ++j) {
      for (std::uint32_t i = 0; i < nx; ++i) {
        for (const auto& order : orders) {
          std::array<std::uint32_t, 3> at = {i, j, k};
          std::array<std::uint32_t, 10> tet{};
          tet[0] = corner(at[0], at[1], at[2]);
          for (std::size_t s = 0; s < 3; ++s) {
            ++at[static_cast<std::size_t>(order[s])];
            tet[s + 1] = corner(at[0], at[1], at[2]);
          }
          for (std::size_t e = 0; e < 6; ++e) {
            tet[4 + e] = middle(tet[edges[e][0]], tet[edges[e][1]]);
          }
          for (auto& n : tet) {
            ++n;
          }
          raw.push_back(tet);
        }
      }
    }
  }
  simulation::finishMesh(mesh, raw);
  return mesh;
}

// The boundary triangles whose corners all have coordinate `axis` at `value`.
simulation::Triangles onPlane(const simulation::TetMesh& mesh, std::size_t axis, double value) {
  simulation::Triangles out;
  for (std::uint32_t t = 0; t < mesh.boundary.size(); ++t) {
    const auto& tri = mesh.boundary[t];
    if (std::all_of(tri.begin(), tri.begin() + 3, [&](std::uint32_t n) { return std::abs(mesh.nodes[n][axis] - value) < 1e-9; })) {
      out.emplace_back(0, t);
    }
  }
  return out;
}

simulation::Constraint along(std::size_t axis, simulation::Triangles triangles) {
  simulation::Constraint c;
  c.name = "Slide " + std::to_string(axis);
  c.triangles = std::move(triangles);
  c.components[axis] = 0.0;
  return c;
}

simulation::Results solved(const simulation::TetMesh& mesh, const std::vector<double>& temperature, const std::vector<simulation::Constraint>& constraints) {
  simulation::Material material;
  material.youngsModulus = youngs;
  material.poissonRatio = poisson;
  material.expansion = alpha;
  const std::vector<simulation::Body> bodies = {{"Bar", &mesh, material, &temperature, reference}};
  return simulation::solve(bodies, constraints, {}, {});
}

std::size_t nodeAt(const simulation::TetMesh& mesh, const simulation::Vec3& p) {
  for (std::size_t n = 0; n < mesh.nodes.size(); ++n) {
    if (std::abs(mesh.nodes[n][0] - p[0]) + std::abs(mesh.nodes[n][1] - p[1]) + std::abs(mesh.nodes[n][2] - p[2]) < 1e-9) {
      return n;
    }
  }
  FAIL("no node there");
  return 0;
}

double largestVonMises(const simulation::Results& results) {
  double worst = 0.0;
  for (const auto& s : results.stress[0]) {
    worst = std::max(worst, simulation::vonMises(s));
  }
  return worst;
}

}  // namespace

TEST_CASE("a bar free to expand under a uniform rise lengthens by alpha dT L and carries no stress") {
  const auto mesh = boxMesh(100.0, 10.0, 10.0, 10, 2, 2);
  const double rise = 100.0;
  const std::vector<double> temperature(mesh.nodes.size(), reference + rise);
  const auto results = solved(mesh, temperature, {along(0, onPlane(mesh, 0, 0.0)), along(1, onPlane(mesh, 1, 0.0)), along(2, onPlane(mesh, 2, 0.0))});
  const auto& tip = results.displacement[0][nodeAt(mesh, {100.0, 10.0, 10.0})];
  CHECK_THAT(tip[0], WithinRel(alpha * rise * 100.0, 1e-9));
  CHECK_THAT(tip[1], WithinRel(alpha * rise * 10.0, 1e-9));
  CHECK_THAT(tip[2], WithinRel(alpha * rise * 10.0, 1e-9));
  CHECK(largestVonMises(results) < 1e-6 * youngs * alpha * rise);
  for (const auto& reaction : results.reactions) {
    CHECK(std::abs(reaction[0]) + std::abs(reaction[1]) + std::abs(reaction[2]) < 1e-6);
  }
}

TEST_CASE("a bar held at both ends under a uniform rise carries sigma = -E alpha dT, and widens") {
  const auto mesh = boxMesh(100.0, 10.0, 10.0, 10, 2, 2);
  const double rise = 100.0;
  const std::vector<double> temperature(mesh.nodes.size(), reference + rise);
  const auto results =
      solved(mesh, temperature, {along(0, onPlane(mesh, 0, 0.0)), along(0, onPlane(mesh, 0, 100.0)), along(1, onPlane(mesh, 1, 0.0)), along(2, onPlane(mesh, 2, 0.0))});
  const double sigma = -youngs * alpha * rise;
  for (const auto& s : results.stress[0]) {
    CHECK_THAT(s[0], WithinRel(sigma, 1e-8));
    CHECK_THAT(s[1], WithinAbs(0.0, 1e-7 * youngs * alpha * rise));
    CHECK_THAT(s[3], WithinAbs(0.0, 1e-7 * youngs * alpha * rise));
  }
  // The section is free: it widens by alpha dT (1 + nu), the Poisson's share of the held length added.
  CHECK_THAT(results.displacement[0][nodeAt(mesh, {50.0, 10.0, 10.0})][1], WithinRel(alpha * rise * (1 + poisson) * 10.0, 1e-9));
  // Each end pushes with the force of the stress over the section.
  CHECK_THAT(std::abs(results.reactions[1][0]), WithinRel(-sigma * 100.0, 1e-9));
}

TEST_CASE("a free plate with a linear gradient through its thickness bends to a curvature alpha dT / t, unstressed") {
  const double t = 4.0;
  const auto mesh = boxMesh(60.0, 40.0, t, 6, 4, 2);
  const double difference = 50.0;
  std::vector<double> temperature;
  temperature.reserve(mesh.nodes.size());
  for (const auto& p : mesh.nodes) {
    temperature.push_back(reference + difference * p[2] / t);
  }
  // The exact field, u = b z x, v = b z y, w = b (z^2 - x^2 - y^2) / 2, slides on x = 0 and y = 0 and
  // has w = 0 at the origin only: held there by a triangle shrunk to its node.
  simulation::TetMesh held = mesh;
  const auto origin = static_cast<std::uint32_t>(nodeAt(mesh, {0, 0, 0}));
  held.boundary.push_back({origin, origin, origin, origin, origin, origin});
  simulation::Constraint point = along(2, {{0, static_cast<std::uint32_t>(held.boundary.size() - 1)}});
  const auto results = solved(held, temperature, {along(0, onPlane(held, 0, 0.0)), along(1, onPlane(held, 1, 0.0)), point});
  const double curvature = alpha * difference / t;
  const auto& corner = results.displacement[0][nodeAt(mesh, {60.0, 40.0, 0.0})];
  CHECK_THAT(corner[2], WithinRel(-curvature * (60.0 * 60.0 + 40.0 * 40.0) / 2, 1e-8));
  const auto& top = results.displacement[0][nodeAt(mesh, {60.0, 0.0, t})];
  CHECK_THAT(top[0], WithinRel(curvature * t * 60.0, 1e-8));
  CHECK(largestVonMises(results) < 1e-6 * youngs * alpha * difference);
}

TEST_CASE("a cantilever clamped at its root, hot on top, bends its free end by alpha dT L^2 / (2 t)") {
  const double length = 100.0;
  const double t = 4.0;
  const auto mesh = boxMesh(length, 4.0, t, 25, 2, 2);
  const double difference = 50.0;
  std::vector<double> temperature;
  temperature.reserve(mesh.nodes.size());
  for (const auto& p : mesh.nodes) {
    temperature.push_back(reference + difference * (p[2] / t - 0.5));
  }
  simulation::Constraint clamp;
  clamp.name = "Root";
  clamp.triangles = onPlane(mesh, 0, 0.0);
  clamp.components = {0.0, 0.0, 0.0};
  const auto results = solved(mesh, temperature, {clamp});
  // Beam theory away from the root, where the clamp holds the section from its own curvature across.
  const double curvature = alpha * difference / t;
  CHECK_THAT(results.displacement[0][nodeAt(mesh, {length, 2.0, t / 2})][2], WithinRel(-curvature * length * length / 2, 2e-2));
  CHECK(simulation::vonMises(results.stress[0][nodeAt(mesh, {length / 2, 2.0, t / 2})]) < 1e-2 * youngs * alpha * difference);
  // No load but the temperatures, which balance: the clamp pushes with no net force.
  for (std::size_t k = 0; k < 3; ++k) {
    CHECK_THAT(results.reactions[0][k], WithinAbs(0.0, 1e-6 * youngs * alpha * difference * 16.0));
  }
}

namespace {

void benchSteel(Session& session, std::uint32_t doc) {
  const Json material = {{"name", "Bench steel"}, {"category", "Steel"},           {"density", 7850.0},          {"youngsModulus", 210e9},
                         {"poissonRatio", 0.3},   {"thermalExpansion", alpha},     {"thermalConductivity", 50.0}, {"color", {0.5, 0.5, 0.5}}};
  REQUIRE(errorOf(call(session, "material.save", {{"doc", doc}, {"material", material}})).empty());
  const std::string body = call(session, "doc.state", {{"doc", doc}})["bodies"][0]["name"].get<std::string>();
  REQUIRE(errorOf(call(session, "material.assign", {{"doc", doc}, {"bodies", Json::array({body})}, {"material", "Bench steel"}})).empty());
}

Json slide(const std::string& name, const std::string& face, std::size_t axis) {
  Json dofs = Json::array({nullptr, nullptr, nullptr});
  dofs[axis] = 0.0;
  return {{"name", name}, {"type", "userDefined"}, {"faces", Json::array({face})}, {"dofs", dofs}};
}

}  // namespace

TEST_CASE("a thermal-structural study takes a body temperature or a steady conduction, and shows temperature and thermal strain") {
  Session session("test");
  const auto doc = blockPart(session, "Bar", 100.0, 10.0, 10.0);
  benchSteel(session, doc);
  const Json held = Json::array({slide("X", "box:1:xmin", 0), slide("Y", "box:1:ymin", 1), slide("Z", "box:1:zmin", 2)});
  Json study = {{"name", "Warm"},
                {"type", "thermalStructural"},
                {"mesh", {{"size", 5.0}}},
                {"constraints", held},
                {"loads", Json::array({Json{{"name", "Oven"}, {"type", "bodyTemperature"}, {"bodies", Json::array()}, {"temperature", reference + 100.0}}})}};
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
  CHECK(call(session, "doc.state", {{"doc", doc}})["studies"][0]["referenceTemperature"] == reference);
  Json summary = call(session, "solve.run", {{"doc", doc}, {"study", "Warm"}, {"threads", 2}});
  INFO(summary.dump().substr(0, 2000));
  REQUIRE(errorOf(summary).empty());
  CHECK(summary["type"] == "thermalStructural");
  CHECK_THAT(summary["fields"]["displacementX"]["max"].get<double>(), WithinRel(alpha * 100.0 * 100.0, 1e-7));
  CHECK(summary["fields"]["vonMises"]["max"].get<double>() < 1e-6 * 210e9 * alpha * 100.0);
  CHECK_THAT(summary["fields"]["thermalStrain"]["max"].get<double>(), WithinRel(alpha * 100.0, 1e-12));
  CHECK_THAT(summary["fields"]["temperature"]["min"].get<double>(), WithinRel(reference + 100.0, 1e-12));
  const Json strain = call(session, "results.field", {{"doc", doc}, {"study", "Warm"}, {"field", "thermalStrain"}});
  REQUIRE(errorOf(strain).empty());
  CHECK(strain["unit"] == "mm/mm");
  CHECK(strain["values"].size() == call(session, "results.field", {{"doc", doc}, {"study", "Warm"}, {"field", "vonMises"}})["values"].size());

  // The same rise from two faces held at it: the conduction gives the uniform temperature, the reference moved.
  study["loads"] = Json::array();
  study["referenceTemperature"] = reference - 20.0;
  study["constraints"].push_back({{"name", "Left"}, {"type", "temperature"}, {"faces", Json::array({"box:1:xmin"})}, {"temperature", reference + 80.0}});
  study["constraints"].push_back({{"name", "Right"}, {"type", "temperature"}, {"faces", Json::array({"box:1:xmax"})}, {"temperature", reference + 80.0}});
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
  summary = call(session, "solve.run", {{"doc", doc}, {"study", "Warm"}, {"threads", 2}});
  REQUIRE(errorOf(summary).empty());
  CHECK_THAT(summary["fields"]["displacementX"]["max"].get<double>(), WithinRel(alpha * 100.0 * 100.0, 1e-7));
  CHECK(summary["heatFlows"].size() == 2);
  CHECK(summary["reactions"].size() == 3);

  Json both = study;
  both["loads"].push_back({{"name", "Oven"}, {"type", "bodyTemperature"}, {"bodies", Json::array()}, {"temperature", 400.0}});
  CHECK_THAT(errorOf(call(session, "study.save", {{"doc", doc}, {"study", both}})), ContainsSubstring("not both"));
  Json other = study;
  other["type"] = "linearStatics";
  CHECK_THAT(errorOf(call(session, "study.save", {{"doc", doc}, {"study", other}})), ContainsSubstring("referenceTemperature"));
}
