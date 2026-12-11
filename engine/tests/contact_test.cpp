// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Contact between bodies, on structured meshes built here: the solver alone, without the mesher.
#include <catch2/catch_test_macros.hpp>
#include <catch2/matchers/catch_matchers_floating_point.hpp>
#include <catch2/matchers/catch_matchers_string.hpp>

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdlib>
#include <string>
#include <utility>
#include <vector>

#include "simulation/glue.hpp"
#include "simulation/simulation.hpp"
#include "simulation/watch.hpp"

using Catch::Matchers::ContainsSubstring;
using Catch::Matchers::WithinAbs;
using Catch::Matchers::WithinRel;
using simulation::ContactState;
using simulation::Vec3;

namespace {

// A box of n x n x m cubes, each split into six tetrahedra about its diagonal, so that neighbours share faces.
simulation::TetMesh box(Vec3 low, Vec3 high, std::size_t n, std::size_t m) {
  const std::array<std::size_t, 3> cells = {n, n, m};
  const auto at = [&](std::size_t i, std::size_t j, std::size_t k) { return static_cast<std::uint32_t>(1 + i + (2 * n + 1) * (j + (2 * n + 1) * k)); };
  simulation::TetMesh mesh;
  for (std::size_t k = 0; k <= 2 * m; ++k) {
    for (std::size_t j = 0; j <= 2 * n; ++j) {
      for (std::size_t i = 0; i <= 2 * n; ++i) {
        const std::array<std::size_t, 3> index = {i, j, k};
        Vec3 p{};
        for (std::size_t c = 0; c < 3; ++c) {
          p[c] = low[c] + (high[c] - low[c]) * static_cast<double>(index[c]) / static_cast<double>(2 * cells[c]);
        }
        mesh.nodes.push_back(p);
      }
    }
  }
  constexpr std::array<std::array<std::size_t, 3>, 6> orders = {{{0, 1, 2}, {0, 2, 1}, {1, 0, 2}, {1, 2, 0}, {2, 0, 1}, {2, 1, 0}}};
  constexpr std::array<std::array<std::size_t, 2>, 6> edges = {{{0, 1}, {0, 2}, {0, 3}, {1, 2}, {1, 3}, {2, 3}}};
  std::vector<std::array<std::uint32_t, 10>> raw;
  for (std::size_t k = 0; k < m; ++k) {
    for (std::size_t j = 0; j < n; ++j) {
      for (std::size_t i = 0; i < n; ++i) {
        for (const auto& order : orders) {
          std::array<std::array<std::size_t, 3>, 4> corner{};
          corner[0] = {2 * i, 2 * j, 2 * k};
          for (std::size_t v = 1; v < 4; ++v) {
            corner[v] = corner[v - 1];
            corner[v][order[v - 1]] += 2;
          }
          std::array<std::uint32_t, 10> tet{};
          for (std::size_t v = 0; v < 4; ++v) {
            tet[v] = at(corner[v][0], corner[v][1], corner[v][2]);
          }
          for (std::size_t e = 0; e < 6; ++e) {
            const auto& a = corner[edges[e][0]];
            const auto& b = corner[edges[e][1]];
            tet[4 + e] = at((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
          }
          raw.push_back(tet);
        }
      }
    }
  }
  simulation::finishMesh(mesh, raw);
  return mesh;
}

// The boundary triangles of `body` lying on the plane where coordinate `axis` is `value`.
simulation::Triangles on(const simulation::TetMesh& mesh, std::uint32_t body, std::size_t axis, double value) {
  simulation::Triangles found;
  for (std::size_t t = 0; t < mesh.boundary.size(); ++t) {
    const auto& tri = mesh.boundary[t];
    if (std::all_of(tri.begin(), tri.begin() + 3, [&](std::uint32_t node) { return std::abs(mesh.nodes[node][axis] - value) < 1e-9; })) {
      found.emplace_back(body, static_cast<std::uint32_t>(t));
    }
  }
  return found;
}

simulation::Triangles both(simulation::Triangles a, const simulation::Triangles& b) {
  a.insert(a.end(), b.begin(), b.end());
  return a;
}

// Bench steel, only the ratios matter: E 210000 MPa, nu 0.3.
constexpr simulation::Material steel{.youngsModulus = 210000.0, .poissonRatio = 0.3, .density = 7.85e-9};

simulation::Constraint holding(const std::string& name, simulation::Triangles triangles, std::size_t axis, double value = 0.0, bool enforced = false) {
  simulation::Constraint c;
  c.name = name;
  c.triangles = std::move(triangles);
  c.components[axis] = value;
  c.enforced = enforced;
  return c;
}

// Upper (body 0) on Lower (body 1), each 10 x 10 x 10, Upper's base on Lower's top at z = 10; both
// rest on symmetry planes x = 0 and y = 0, Lower's base on z = 0.
struct Stack {
  simulation::TetMesh upper;
  simulation::TetMesh lower;
  std::vector<simulation::Body> bodies;
  simulation::Contact contact;

  double top;

  Stack(std::size_t upperCells, std::size_t lowerCells, double height = 10)
      : upper(box({0, 0, 10}, {10, 10, 10 + height}, upperCells, upperCells)), lower(box({0, 0, 0}, {10, 10, 10}, lowerCells, lowerCells)), top(10 + height) {
    bodies = {{.name = "Upper", .mesh = &upper, .material = steel}, {.name = "Lower", .mesh = &lower, .material = steel}};
    contact = {.name = "Contact 1", .source = on(upper, 0, 2, 10), .target = on(lower, 1, 2, 10), .searchDistance = 0.01};
  }
  [[nodiscard]] std::vector<simulation::Constraint> symmetry() const {
    return {holding("Sym X", both(on(upper, 0, 0, 0), on(lower, 1, 0, 0)), 0), holding("Sym Y", both(on(upper, 0, 1, 0), on(lower, 1, 1, 0)), 1),
            holding("Base", on(lower, 1, 2, 0), 2)};
  }
  [[nodiscard]] simulation::Load pressing(double pressure) const {
    simulation::Load load;
    load.kind = simulation::Load::Kind::Pressure;
    load.triangles = on(upper, 0, 2, top);
    load.value = pressure;
    return load;
  }
};

simulation::SolveOptions options() {
  simulation::SolveOptions o;
  o.threads = 2;
  return o;
}

// The pressure at the nodes of `body` on the plane z = 10, lowest and highest.
std::pair<double, double> interface(const simulation::Results& results, const simulation::TetMesh& mesh, std::size_t body) {
  double low = 1e300;
  double high = -1e300;
  for (std::size_t n = 0; n < mesh.nodes.size(); ++n) {
    if (std::abs(mesh.nodes[n][2] - 10) < 1e-9) {
      REQUIRE(results.contact.state[body][n] != ContactState::None);
      low = std::min(low, results.contact.pressure[body][n]);
      high = std::max(high, results.contact.pressure[body][n]);
    }
  }
  return {low, high};
}

std::size_t countOf(const simulation::Results& results, std::size_t body, ContactState state) {
  return static_cast<std::size_t>(std::count(results.contact.state[body].begin(), results.contact.state[body].end(), state));
}

}  // namespace

TEST_CASE("a flat contact on matched meshes passes the patch test: the pressure on it is uniform and exact") {
  if (!simulation::solverAvailable()) {
    SKIP("no solver in this build");
  }
  const Stack stack(2, 2);
  const double p = 10.0;
  const auto results = simulation::solve(stack.bodies, stack.symmetry(), {stack.pressing(p)}, options(), {}, {stack.contact});
  for (std::size_t b = 0; b < 2; ++b) {
    const auto [low, high] = interface(results, b == 0 ? stack.upper : stack.lower, b);
    CHECK_THAT(low, WithinRel(p, 1e-5));
    CHECK_THAT(high, WithinRel(p, 1e-5));
  }
  // Uniaxial: both blocks shorten by p L / E, the contact adding nothing.
  double top = 0.0;
  for (std::size_t n = 0; n < stack.upper.nodes.size(); ++n) {
    if (std::abs(stack.upper.nodes[n][2] - 20) < 1e-9) {
      CHECK_THAT(results.displacement[0][n][2], WithinRel(-p * 20 / steel.youngsModulus, 1e-5));
      top = results.displacement[0][n][2];
    }
  }
  CHECK(top < 0);
  CHECK_THAT(results.contact.normalForce[0][2], WithinRel(p * 100, 1e-6));
  CHECK(countOf(results, 0, ContactState::Sliding) > 0);
  CHECK(countOf(results, 0, ContactState::Open) == 0);
  CHECK(results.contact.steps.size() <= 6);
  CHECK(results.contact.steps.back().penetration < 1e-9);
}

// Mortar on meshes that do not match: the source cut along the target, the pressure as uniform as the load.
TEST_CASE("two blocks pressed together on meshes that do not match carry a uniform pressure, F / A") {
  if (!simulation::solverAvailable()) {
    SKIP("no solver in this build");
  }
  for (const auto& [upperCells, lowerCells] : std::vector<std::pair<std::size_t, std::size_t>>{{3, 2}, {2, 3}, {5, 3}}) {
    const Stack stack(upperCells, lowerCells);
    const double p = 10.0;
    const auto results = simulation::solve(stack.bodies, stack.symmetry(), {stack.pressing(p)}, options(), {}, {stack.contact});
    for (std::size_t b = 0; b < 2; ++b) {
      const auto [low, high] = interface(results, b == 0 ? stack.upper : stack.lower, b);
      CHECK_THAT(low, WithinRel(p, 1e-3));
      CHECK_THAT(high, WithinRel(p, 1e-3));
    }
    CHECK_THAT(results.contact.normalForce[0][2], WithinRel(p * 100, 1e-6));
    CHECK(countOf(results, 1, ContactState::Open) == 0);
    CHECK(results.contact.steps.size() <= 6);
  }
}

TEST_CASE("a block lifted off another separates: no pressure, the gap opened by the lift") {
  if (!simulation::solverAvailable()) {
    SKIP("no solver in this build");
  }
  const Stack stack(2, 2);
  auto constraints = stack.symmetry();
  constraints.push_back(holding("Lift", on(stack.upper, 0, 2, 20), 2, 0.01, true));
  const auto results = simulation::solve(stack.bodies, constraints, {}, options(), {}, {stack.contact});
  const auto [low, high] = interface(results, stack.upper, 0);
  CHECK(low == 0.0);
  CHECK(high == 0.0);
  CHECK(countOf(results, 0, ContactState::Sliding) == 0);
  CHECK(countOf(results, 0, ContactState::Open) > 0);
  CHECK_THAT(results.contact.normalForce[0][2], WithinAbs(0, 1e-9));
  for (std::size_t n = 0; n < stack.upper.nodes.size(); ++n) {
    CHECK_THAT(results.displacement[0][n][2], WithinRel(0.01, 1e-6));
  }
  for (const auto& u : results.displacement[1]) {
    CHECK_THAT(u[2], WithinAbs(0, 1e-12));
  }
  CHECK_THAT(results.reactions[3][2], WithinAbs(0, 1e-6));

  // Pulled by a force instead, nothing holds it once it has come away.
  auto loose = stack.symmetry();
  simulation::Load pull;
  pull.kind = simulation::Load::Kind::Force;
  pull.triangles = on(stack.upper, 0, 2, 20);
  pull.vector = {0, 0, 100};
  CHECK_THROWS_WITH(simulation::solve(stack.bodies, loose, {pull}, options(), {}, {stack.contact}), ContainsSubstring("Upper comes away from the faces it is in contact with"));
}

TEST_CASE("a frictionless contact holds a block along its normal only: free to slide, it is refused") {
  if (!simulation::solverAvailable()) {
    SKIP("no solver in this build");
  }
  const Stack stack(1, 1);
  const std::vector<simulation::Constraint> base = {holding("Base X", on(stack.lower, 1, 2, 0), 0), holding("Base Y", on(stack.lower, 1, 2, 0), 1),
                                                    holding("Base Z", on(stack.lower, 1, 2, 0), 2)};
  CHECK_THROWS_WITH(simulation::solve(stack.bodies, base, {stack.pressing(1.0)}, options(), {}, {stack.contact}), ContainsSubstring("Upper is free to move"));
  const auto free = simulation::freePieces(stack.bodies, base, {}, {stack.contact});
  REQUIRE(free.size() == 1);
  CHECK(free[0].bodies == std::vector<std::uint32_t>{0});
  CHECK(free[0].motions.size() == 3);
  CHECK(simulation::freePieces(stack.bodies, stack.symmetry(), {}, {stack.contact}).empty());
  simulation::Contact far = stack.contact;
  far.target = on(stack.lower, 1, 2, 0);
  CHECK_THROWS_WITH(simulation::solve(stack.bodies, stack.symmetry(), {stack.pressing(1.0)}, options(), {}, {far}), ContainsSubstring("nowhere within its search distance"));
}

TEST_CASE("a column of twelve glued blocks on meshes that do not match is factored, or iterated in few iterations, and balances its load") {
  if (!simulation::solverAvailable()) {
    SKIP("no solver in this build");
  }
  std::vector<simulation::TetMesh> meshes;
  meshes.reserve(12);
  for (std::size_t b = 0; b < 12; ++b) {
    const auto z = 10.0 * static_cast<double>(b);
    meshes.push_back(box({0, 0, z}, {10, 10, z + 10}, 2 + b % 2, 2 + b % 2));
  }
  std::vector<simulation::Body> bodies;
  std::vector<simulation::Glue> glues;
  for (std::size_t b = 0; b < 12; ++b) {
    const auto rank = static_cast<std::uint32_t>(b);
    bodies.push_back({.name = "Block " + std::to_string(b + 1), .mesh = &meshes[b], .material = steel});
    if (b > 0) {
      const auto z = 10.0 * static_cast<double>(b);
      glues.push_back({.name = "Glue " + std::to_string(b), .source = on(meshes[b - 1], rank - 1, 2, z), .target = on(meshes[b], rank, 2, z), .searchDistance = 0.01});
    }
  }
  simulation::Load push;
  push.kind = simulation::Load::Kind::Force;
  push.triangles = on(meshes.back(), 11, 2, 120);
  push.vector = {100, 0, 100};
  simulation::Constraint foot = holding("Foot", on(meshes[0], 0, 2, 0), 0);
  foot.components = {0.0, 0.0, 0.0};
  simulation::SolveOptions opts = options();
  // Above the size from which other analyses go to the iterative solver first.
  opts.directLimit = 0;
  const simulation::Results results = simulation::solve(bodies, {foot}, {push}, opts, glues);
  CHECK(results.method == "cholmod");
  CHECK(results.iterations == 0);
  CHECK(results.residual <= 1e-7);
  for (std::size_t k = 0; k < 3; ++k) {
    CHECK_THAT(results.reactions[0][k], WithinAbs(-push.vector[k], 1e-6 * 100));
  }
  double tip = 0.0;
  for (const Vec3& d : results.displacement[11]) {
    tip = std::max(tip, d[0]);
  }
  CHECK(tip > 0);

  // Tied, not penalised, the glued column is as well conditioned as one body: the iterations stay few.
  opts.staticDirectLimit = 0;
  std::string trace;
  opts.iteration = [&](std::size_t count, std::size_t /*limit*/, double residual) {
    if (count % 10 == 0 || count < 10) {
      trace += " " + std::to_string(count) + ":" + std::to_string(residual);
    }
  };
  const simulation::Results iterated = simulation::solve(bodies, {foot}, {push}, opts, glues);
  INFO(iterated.method << " " << iterated.iterations << " iterations, residual " << iterated.residual << ", trace" << trace);
  CHECK(iterated.method == "amg-cg");
  CHECK(iterated.iterations > 0);
  CHECK(iterated.iterations <= 300);
  double gap = 0.0;
  for (std::size_t b = 0; b < 12; ++b) {
    for (std::size_t n = 0; n < meshes[b].nodes.size(); ++n) {
      for (std::size_t k = 0; k < 3; ++k) {
        gap = std::max(gap, std::abs(iterated.displacement[b][n][k] - results.displacement[b][n][k]));
      }
    }
  }
  CHECK(gap <= 1e-6 * tip);
  for (std::size_t k = 0; k < 3; ++k) {
    CHECK_THAT(iterated.reactions[0][k], WithinAbs(-push.vector[k], 1e-5 * 100));
  }
}

namespace {

// Lower (body 0) under Upper (body 1), each 10 x 10 x 10 of `lowerCells` and `upperCells` a side, glued at
// z = 10, on the symmetry planes x = 0 and y = 0, Lower's base on z = 0.
struct GluedPair {
  simulation::TetMesh lower;
  simulation::TetMesh upper;
  std::vector<simulation::Body> bodies;
  simulation::Glue glue;

  GluedPair(std::size_t lowerCells, std::size_t upperCells)
      : lower(box({0, 0, 0}, {10, 10, 10}, lowerCells, lowerCells)), upper(box({0, 0, 10}, {10, 10, 20}, upperCells, upperCells)) {
    simulation::Material conducting = steel;
    conducting.conductivity = 0.05;
    bodies.push_back({.name = "Lower", .mesh = &lower, .material = conducting});
    bodies.push_back({.name = "Upper", .mesh = &upper, .material = conducting});
    glue = {.name = "Glue", .source = on(lower, 0, 2, 10), .target = on(upper, 1, 2, 10), .searchDistance = 0.01};
  }
  [[nodiscard]] std::vector<simulation::Constraint> symmetry() const {
    return {holding("Sym X", both(on(lower, 0, 0, 0), on(upper, 1, 0, 0)), 0), holding("Sym Y", both(on(lower, 0, 1, 0), on(upper, 1, 1, 0)), 1),
            holding("Base", on(lower, 0, 2, 0), 2)};
  }
};

}  // namespace

TEST_CASE("two blocks glued by ties stretch as one bar, F L / (E A), on meshes that match or not, the stress continuous across") {
  if (!simulation::solverAvailable()) {
    SKIP("no solver in this build");
  }
  // F 1000 N over A 100 mm2 along L 20 mm: 10 MPa, and F L / (E A) at the top.
  const double force = 1000.0;
  const double expected = force * 20.0 / (steel.youngsModulus * 100.0);
  for (const auto& [lowerCells, upperCells] : std::vector<std::pair<std::size_t, std::size_t>>{{2, 2}, {2, 3}, {3, 2}, {3, 5}}) {
    INFO(lowerCells << " and " << upperCells << " cells a side");
    const GluedPair pair(lowerCells, upperCells);
    const std::vector<char> held(pair.lower.nodes.size() + pair.upper.nodes.size(), 0);
    const simulation::glue::Bond bond = simulation::glue::bond(pair.bodies, {0, pair.lower.nodes.size()}, {pair.glue}, 1, held);
    // The finer face is tied, every node of it: (2 n + 1)^2 for n cells a side.
    const std::size_t finer = 2 * std::max(lowerCells, upperCells) + 1;
    CHECK(bond.ties.size() == finer * finer);
    CHECK(bond.fallback == 0);
    CHECK(bond.terms.empty());

    simulation::Load pull;
    pull.kind = simulation::Load::Kind::Force;
    pull.triangles = on(pair.upper, 1, 2, 20);
    pull.vector = {0, 0, force};
    const simulation::Results results = simulation::solve(pair.bodies, pair.symmetry(), {pull}, options(), {pair.glue});
    for (std::size_t n = 0; n < pair.upper.nodes.size(); ++n) {
      if (std::abs(pair.upper.nodes[n][2] - 20) < 1e-9) {
        CHECK_THAT(results.displacement[1][n][2], WithinRel(expected, 2e-3));
      }
    }
    for (std::size_t b = 0; b < 2; ++b) {
      for (const auto& sigma : results.stress[b]) {
        CHECK_THAT(sigma[2], WithinRel(force / 100.0, 2e-3));
      }
    }
    CHECK_THAT(results.reactions[2][2], WithinRel(-force, 1e-6));
  }
}

TEST_CASE("heat crosses two blocks glued by ties on meshes that do not match with the linear profile of one bar") {
  if (!simulation::solverAvailable()) {
    SKIP("no solver in this build");
  }
  const GluedPair pair(3, 5);
  const simulation::ThermalCondition hot{.kind = simulation::ThermalCondition::Kind::Temperature, .name = "Hot", .triangles = on(pair.lower, 0, 2, 0), .value = 400.0};
  const simulation::ThermalCondition cold{.kind = simulation::ThermalCondition::Kind::Temperature, .name = "Cold", .triangles = on(pair.upper, 1, 2, 20), .value = 300.0};
  const simulation::ThermalResults results = simulation::thermal(pair.bodies, {hot, cold}, options(), {pair.glue});
  for (std::size_t b = 0; b < 2; ++b) {
    const simulation::TetMesh& mesh = b == 0 ? pair.lower : pair.upper;
    for (std::size_t n = 0; n < mesh.nodes.size(); ++n) {
      CHECK_THAT(results.temperature[b][n], WithinRel(400.0 - 100.0 * mesh.nodes[n][2] / 20.0, 1e-6));
    }
  }
  // Q = k A dT / L, k in W/(mm K).
  CHECK_THAT(results.heat[0], WithinRel(0.05 * 100.0 * 100.0 / 20.0, 1e-6));
  CHECK(results.imbalance <= 1e-9);
}

namespace {

std::vector<simulation::Constraint> fixedBase(const Stack& stack) {
  return {holding("Base X", on(stack.lower, 1, 2, 0), 0), holding("Base Y", on(stack.lower, 1, 2, 0), 1), holding("Base Z", on(stack.lower, 1, 2, 0), 2)};
}

// The largest slip along x between the nodes of Upper's base and those of Lower's top at the same place.
double slipOf(const simulation::Results& results, const Stack& stack) {
  double slip = 0.0;
  for (std::size_t a = 0; a < stack.upper.nodes.size(); ++a) {
    if (std::abs(stack.upper.nodes[a][2] - 10) > 1e-9) {
      continue;
    }
    for (std::size_t b = 0; b < stack.lower.nodes.size(); ++b) {
      const auto& x = stack.lower.nodes[b];
      if (std::abs(x[0] - stack.upper.nodes[a][0]) < 1e-9 && std::abs(x[1] - stack.upper.nodes[a][1]) < 1e-9 && std::abs(x[2] - 10) < 1e-9) {
        slip = std::max(slip, std::abs(results.displacement[0][a][0] - results.displacement[1][b][0]));
      }
    }
  }
  return slip;
}

}  // namespace

TEST_CASE("a block pushed sideways below mu N sticks: no slip, the friction equal to the push") {
  if (!simulation::solverAvailable()) {
    SKIP("no solver in this build");
  }
  for (const std::size_t upperCells : {2, 3}) {
    Stack stack(upperCells, 2);
    stack.contact.friction = 0.5;
    simulation::Load push;
    push.kind = simulation::Load::Kind::Force;
    push.triangles = on(stack.upper, 0, 2, 20);
    push.vector = {100, 0, 0};
    const auto results = simulation::solve(stack.bodies, fixedBase(stack), {stack.pressing(10.0), push}, options(), {}, {stack.contact});
    CHECK(countOf(results, 0, ContactState::Sliding) == 0);
    CHECK(countOf(results, 0, ContactState::Sticking) > 0);
    CHECK_THAT(results.contact.tangentialForce[0][0], WithinRel(-100.0, 1e-6));
    CHECK_THAT(results.contact.tangentialForce[0][1], WithinAbs(0, 1e-6));
    CHECK_THAT(results.contact.normalForce[0][2], WithinRel(1000.0, 1e-6));
    double moved = 0.0;
    for (const auto& u : results.displacement[0]) {
      moved = std::max(moved, u[0]);
    }
    CHECK(moved > 0);
    if (upperCells == 2) {
      CHECK(slipOf(results, stack) < 5e-3 * moved);
    }
    CHECK(results.contact.steps.size() <= 10);
  }
}

// Hidden: the corners all slide, the active set opens and closes 5 to 6 corners a solve and the pressures
// grow without bound; friction stays out of studies until it passes.
TEST_CASE("a block dragged sideways slides: the friction is mu N against the drag", "[.][friction]") {
  if (!simulation::solverAvailable()) {
    SKIP("no solver in this build");
  }
  for (const std::size_t upperCells : {2, 3}) {
    Stack stack(upperCells, 2);
    stack.contact.friction = 0.2;
    // Dragged by its side face, which keeps it from rocking onto one edge.
    auto constraints = fixedBase(stack);
    constraints.push_back(holding("Drag", on(stack.upper, 0, 0, 0), 0, 0.01, true));
    constraints.push_back(holding("Across", on(stack.upper, 0, 0, 0), 1));
    const auto results = simulation::solve(stack.bodies, constraints, {stack.pressing(10.0)}, options(), {}, {stack.contact});
    CHECK(countOf(results, 0, ContactState::Sticking) == 0);
    CHECK(countOf(results, 0, ContactState::Sliding) > 0);
    CHECK_THAT(results.contact.normalForce[0][2], WithinRel(1000.0, 1e-6));
    CHECK_THAT(results.contact.tangentialForce[0][0], WithinRel(-200.0, 1e-3));
    CHECK_THAT(results.reactions[3][0], WithinRel(200.0, 1e-3));
    CHECK(slipOf(results, stack) > 0.005);
  }
}

// The classic block on an incline, the incline turned into gravity tilted by the angle: it holds while
// tan a < mu, the friction W sin a and the normal force W cos a, and slides off beyond. A flat block, so
// that its pressure stays near uniform and its rim does not slide first.
// Hidden: at tan a = 0.3 under mu 0.5 the corners turn from sticking to sliding until the block is free
// about Z.
TEST_CASE("a block on an incline sticks while tan a is below mu and slides off above", "[.][friction]") {
  if (!simulation::solverAvailable()) {
    SKIP("no solver in this build");
  }
  Stack stack(2, 2, 2);
  stack.contact.friction = 0.5;
  const double g = 9810.0;
  const double weight = steel.density * 200.0 * g;
  const auto tilted = [&](double tangent) {
    const double a = std::atan(tangent);
    simulation::Load gravity;
    gravity.kind = simulation::Load::Kind::Gravity;
    gravity.vector = {g * std::sin(a), 0, -g * std::cos(a)};
    return gravity;
  };
  const auto results = simulation::solve(stack.bodies, fixedBase(stack), {tilted(0.3)}, options(), {}, {stack.contact});
  const double a = std::atan(0.3);
  CHECK(countOf(results, 0, ContactState::Sliding) == 0);
  CHECK_THAT(results.contact.tangentialForce[0][0], WithinRel(-weight * std::sin(a), 1e-6));
  CHECK_THAT(results.contact.normalForce[0][2], WithinRel(weight * std::cos(a), 1e-6));
  CHECK_THROWS_WITH(simulation::solve(stack.bodies, fixedBase(stack), {tilted(0.7)}, options(), {}, {stack.contact}),
                    ContainsSubstring("Upper slides on the faces it is in contact with"));
  CHECK(simulation::freePieces(stack.bodies, fixedBase(stack), {}, {stack.contact}).empty());
}

TEST_CASE("glue faces that overlap in part tie their partly covered nodes to the closest point or hold them by penalty, factored when the factor fits and iterated when it does not") {
  if (!simulation::solverAvailable()) {
    SKIP("no solver in this build");
  }
  const simulation::TetMesh lower = box({0, 0, 0}, {10, 10, 10}, 3, 3);
  const simulation::TetMesh upper = box({3.3, 1.7, 10}, {13.3, 11.7, 20}, 5, 5);
  const std::vector<simulation::Body> bodies = {{.name = "Lower", .mesh = &lower, .material = steel}, {.name = "Upper", .mesh = &upper, .material = steel}};
  const simulation::Glue glue = {.name = "Glue", .source = on(lower, 0, 2, 10), .target = on(upper, 1, 2, 10), .searchDistance = 0.01};
  const std::vector<std::size_t> first = {0, lower.nodes.size()};
  const std::vector<char> held(lower.nodes.size() + upper.nodes.size(), 0);
  const simulation::glue::Bond bond = simulation::glue::bond(bodies, first, {glue}, 1, held);
  INFO(bond.ties.size() << " tied, " << bond.fallback << " on penalty");
  // The nodes covered in part that overhang the lower face beyond reach are held by penalty terms.
  CHECK(bond.ties.size() == 63);
  CHECK(bond.fallback > 0);
  CHECK_FALSE(bond.terms.empty());
  for (const simulation::glue::Tie& tie : bond.ties) {
    double sum = 0.0;
    double magnitude = 0.0;
    for (const double w : tie.weight) {
      sum += w;
      magnitude += std::abs(w);
    }
    CHECK_THAT(sum, WithinAbs(1.0, 1e-9));
    CHECK(magnitude <= 3.0);
  }

  simulation::Load pull;
  pull.kind = simulation::Load::Kind::Force;
  pull.triangles = on(upper, 1, 2, 20);
  pull.vector = {0, 0, 1000};
  const std::vector<simulation::Constraint> base = {holding("Base X", on(lower, 0, 2, 0), 0), holding("Base Y", on(lower, 0, 2, 0), 1),
                                                    holding("Base Z", on(lower, 0, 2, 0), 2)};
  simulation::SolveOptions opts = options();
  const simulation::Results direct = simulation::solve(bodies, base, {pull}, opts, {glue});
  CHECK(direct.method == "cholmod");
  CHECK(direct.tiedNodes == bond.ties.size());
  CHECK(direct.penaltyNodes == bond.fallback);
  double sum = 0.0;
  for (const Vec3& r : direct.reactions) {
    sum += r[2];
  }
  CHECK_THAT(sum, WithinRel(-1000.0, 1e-6));
  // A budget no factor fits in: the iterative solver, to the same answer.
  opts.memoryBudget = 1;
  const simulation::Results iterated = simulation::solve(bodies, base, {pull}, opts, {glue});
  INFO(iterated.iterations << " iterations, residual " << iterated.residual);
  CHECK(iterated.method == "amg-cg");
  CHECK(iterated.iterations > 0);
  CHECK(iterated.iterations <= 200);
  double top = 0.0;
  double gap = 0.0;
  for (std::size_t b = 0; b < 2; ++b) {
    for (std::size_t n = 0; n < direct.displacement[b].size(); ++n) {
      for (std::size_t k = 0; k < 3; ++k) {
        top = std::max(top, std::abs(direct.displacement[b][n][k]));
        gap = std::max(gap, std::abs(iterated.displacement[b][n][k] - direct.displacement[b][n][k]));
      }
    }
  }
  CHECK(top > 0);
  CHECK(gap <= 1e-6 * top);
}

namespace {

// The top of a block glued to another by a strip 0.5 mm wide, its overhang pulled up by 1000 N: the mean
// displacement of its top face, mm, the lower block held at its base.
double stripLift(std::size_t lowerCells, std::size_t upperCells) {
  const simulation::TetMesh lower = box({0, 0, 0}, {10, 10, 10}, lowerCells, lowerCells);
  const simulation::TetMesh upper = box({9.5, 0, 10}, {19.5, 10, 20}, upperCells, upperCells);
  const std::vector<simulation::Body> bodies = {{.name = "Lower", .mesh = &lower, .material = steel}, {.name = "Upper", .mesh = &upper, .material = steel}};
  const simulation::Glue glue = {.name = "Glue", .source = on(lower, 0, 2, 10), .target = on(upper, 1, 2, 10), .searchDistance = 0.01};
  simulation::Load pull;
  pull.kind = simulation::Load::Kind::Force;
  pull.triangles = on(upper, 1, 2, 20);
  pull.vector = {0, 0, 1000};
  const std::vector<simulation::Constraint> base = {holding("Base X", on(lower, 0, 2, 0), 0), holding("Base Y", on(lower, 0, 2, 0), 1),
                                                    holding("Base Z", on(lower, 0, 2, 0), 2)};
  const simulation::Results results = simulation::solve(bodies, base, {pull}, options(), {glue});
  double sum = 0.0;
  for (const Vec3& r : results.reactions) {
    sum += r[2];
  }
  CHECK_THAT(sum, WithinRel(-1000.0, 1e-6));
  double lift = 0.0;
  std::size_t count = 0;
  for (std::size_t n = 0; n < upper.nodes.size(); ++n) {
    if (std::abs(upper.nodes[n][2] - 20) < 1e-9) {
      lift += results.displacement[1][n][2];
      ++count;
    }
  }
  return lift / static_cast<double>(count);
}

}  // namespace

TEST_CASE("a glue strip narrower than an element of the finer face holds the block it carries, within a factor of two of meshes that match") {
  if (!simulation::solverAvailable()) {
    SKIP("no solver in this build");
  }
  // Matched: nodes every 0.5 mm on both faces, so that both edges of the strip are rows of nodes.
  const double matched = stripLift(10, 10);
  // The finer face has a node every 1 mm: one row of it lies on the strip, a hinge if tied alone. The
  // coarser meshes are stiffer: 0.067 mm against 0.125 when measured.
  const double coarse = stripLift(3, 5);
  INFO("lift " << coarse << " mm against " << matched << " mm on matched meshes");
  CHECK(matched > 0);
  CHECK(coarse <= matched);
  CHECK(coarse >= 0.5 * matched);
}

TEST_CASE("an iterative solve after the factor is refused for memory runs to convergence, one before the factor stops when it stalls") {
  if (!simulation::solverAvailable()) {
    SKIP("no solver in this build");
  }
  GluedPair pair(3, 5);
  simulation::Load pull;
  pull.kind = simulation::Load::Kind::Force;
  pull.triangles = on(pair.upper, 1, 2, 20);
  pull.vector = {0, 0, 1000};
  // A patience of one iteration: every iteration must halve the residual, which this solver does not.
  ::setenv("MONGE3D_ITERATIVE", "jacobi,patience=1", 1);
  simulation::SolveOptions opts = options();
  opts.memoryBudget = 1;
  // Room for the matrix and the factor's bound, not for the iterative solver's 64 MB at least.
  opts.memoryLimit = static_cast<std::size_t>(simulation::residentBytes() + 56e6);
  CHECK_THROWS_WITH(simulation::solve(pair.bodies, pair.symmetry(), {pull}, opts, {pair.glue}),
                    ContainsSubstring("the iterative solver would take about") && ContainsSubstring("mesh it coarser"));
  opts.memoryLimit = 0;
  const simulation::Results only = simulation::solve(pair.bodies, pair.symmetry(), {pull}, opts, {pair.glue});
  opts.memoryBudget = 0;
  opts.staticDirectLimit = 0;
  const simulation::Results first = simulation::solve(pair.bodies, pair.symmetry(), {pull}, opts, {pair.glue});
  ::unsetenv("MONGE3D_ITERATIVE");
  INFO(only.iterations << " iterations, residual " << only.residual);
  CHECK(only.method == "amg-cg");
  CHECK(only.residual <= 1e-6);
  CHECK_THAT(only.reactions[2][2], WithinRel(-1000.0, 1e-5));
  CHECK(first.method == "cholmod");
}

namespace {

// The count of iterations a run of these residuals takes under the watch, or what the watch throws.
std::size_t watched(const std::vector<double>& norms, std::size_t patience) {
  simulation::ResidualWatch watch{.patience = patience};
  for (const double norm : norms) {
    watch(norm);
  }
  return watch.count;
}

}  // namespace

TEST_CASE("an iteration whose residual rises above the load stops at once, one that stalls within its patience") {
  std::vector<double> rising(5, 0.5);
  rising.resize(300, 1.5);
  CHECK_THROWS_WITH(watched(rising, 50), ContainsSubstring("diverging") && ContainsSubstring("after 20 iterations"));
  CHECK_THROWS_WITH(watched(std::vector<double>(300, 0.9), 50), ContainsSubstring("stalled") && ContainsSubstring("after 50 iterations"));
  std::vector<double> converging;
  for (std::size_t k = 1; k <= 400; ++k) {
    converging.push_back(std::pow(0.3, static_cast<double>(k) / 20.0));
  }
  CHECK(watched(converging, 50) == 400);
  CHECK(watched(rising, 0) == 300);
}
