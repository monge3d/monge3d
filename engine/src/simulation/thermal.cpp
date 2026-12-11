// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Steady conduction on parabolic tetrahedra: one unknown, the temperature, per node. The conductance is
// assembled on the pattern of the elements, element matrices on several threads and scattered in element
// order on one, so the result does not depend on the number of threads. Fixed temperatures are removed
// from the system; the heat each one brings is read back from the full rows of its nodes.
#include <cmath>
#include <map>
#include <stdexcept>
#include <string>

#include "simulation/simulation.hpp"

#ifndef MONGE3D_SOLVER

namespace simulation {

ThermalResults thermal(const std::vector<Body>& /*bodies*/, const std::vector<ThermalCondition>& /*conditions*/, const SolveOptions& /*options*/,
                       const std::vector<Glue>& /*glues*/) {
  throw std::runtime_error("this build of the engine has no solver");
}

}  // namespace simulation

#else

#include <Eigen/CholmodSupport>
#include <Eigen/Sparse>

#include <amgcl/adapter/crs_tuple.hpp>
#include <amgcl/amg.hpp>
#include <amgcl/backend/builtin.hpp>
#include <amgcl/coarsening/smoothed_aggregation.hpp>
#include <amgcl/make_solver.hpp>
#include <amgcl/relaxation/spai0.hpp>
#include <amgcl/solver/cg.hpp>

#include "simulation/elements.hpp"
#include "simulation/glue.hpp"
#include "simulation/iterations.hpp"

namespace simulation {

namespace {

using namespace elements;

using Kind = ThermalCondition::Kind;

// The nodes of the bodies in one sequence, and the symmetric pattern of the elements on it, by rows.
struct Pattern {
  std::vector<std::size_t> first;
  std::vector<std::size_t> rowStart;
  std::vector<std::uint32_t> column;

  [[nodiscard]] std::size_t nodes() const { return rowStart.size() - 1; }
  [[nodiscard]] std::size_t at(std::size_t row, std::size_t col) const {
    const auto begin = column.begin() + static_cast<std::ptrdiff_t>(rowStart[row]);
    const auto end = column.begin() + static_cast<std::ptrdiff_t>(rowStart[row + 1]);
    return static_cast<std::size_t>(std::lower_bound(begin, end, static_cast<std::uint32_t>(col)) - column.begin());
  }
};

Pattern patternOf(const std::vector<Body>& bodies, const std::vector<glue::Term>& glued) {
  Pattern pattern;
  std::size_t total = 0;
  for (const Body& body : bodies) {
    pattern.first.push_back(total);
    total += body.mesh->nodes.size();
  }
  // A boundary triangle is the face of a tetrahedron: the elements' pattern holds the faces' terms.
  std::vector<std::vector<std::uint32_t>> rows(total);
  for (std::size_t b = 0; b < bodies.size(); ++b) {
    for (const Tet& tet : bodies[b].mesh->tets) {
      for (const std::uint32_t i : tet) {
        auto& row = rows[pattern.first[b] + i];
        for (const std::uint32_t j : tet) {
          row.push_back(static_cast<std::uint32_t>(pattern.first[b] + j));
        }
      }
    }
  }
  for (const glue::Term& term : glued) {
    for (const std::size_t i : term.node) {
      for (const std::size_t j : term.node) {
        rows[i].push_back(static_cast<std::uint32_t>(j));
      }
    }
  }
  pattern.rowStart.assign(total + 1, 0);
  for (std::size_t i = 0; i < total; ++i) {
    auto& row = rows[i];
    std::ranges::sort(row);
    row.erase(std::unique(row.begin(), row.end()), row.end());
    pattern.rowStart[i + 1] = pattern.rowStart[i] + row.size();
  }
  pattern.column.reserve(pattern.rowStart[total]);
  for (auto& row : rows) {
    pattern.column.insert(pattern.column.end(), row.begin(), row.end());
    std::vector<std::uint32_t>().swap(row);
  }
  return pattern;
}

// Perfect contact: the glue's conductance, w k c_a c_b between nodes a and b.
void addGlue(const std::vector<Body>& bodies, const std::vector<glue::Term>& glued, const Pattern& pattern, std::vector<double>& values) {
  for (const glue::Term& term : glued) {
    const double k = term.weight * glue::modulusOf(bodies[term.body].material.conductivity, bodies[term.other].material.conductivity);
    for (std::size_t a = 0; a < term.node.size(); ++a) {
      for (std::size_t c = 0; c < term.node.size(); ++c) {
        values[pattern.at(term.node[a], term.node[c])] += k * term.shape[a] * term.shape[c];
      }
    }
  }
}

struct ElementTerms {
  std::array<double, 100> conductance{};
  std::array<double, 10> source{};
  double volume = 0.0;
  bool degenerate = false;
};

ElementTerms elementTerms(const TetMesh& mesh, const Tet& tet, double conductivity, double generation) {
  ElementTerms out;
  std::array<Vec3, 10> x{};
  for (std::size_t a = 0; a < 10; ++a) {
    x[a] = mesh.nodes[tet[a]];
  }
  // The four-point rule integrates g_a . g_b and N_a, both of degree 2 on a straight element, exactly.
  for (const auto& l : stiffnessRule) {
    std::array<double, 10> n{};
    std::array<Vec3, 10> d{};
    std::array<Vec3, 10> g{};
    shapes(l, n, d);
    const double det = gradients(x, d, g);
    if (!(det > 0)) {
      out.degenerate = true;
      return out;
    }
    const double w = det / 24;
    out.volume += w;
    for (std::size_t a = 0; a < 10; ++a) {
      out.source[a] += w * generation * n[a];
      for (std::size_t c = 0; c < 10; ++c) {
        out.conductance[10 * a + c] += w * conductivity * dot(g[a], g[c]);
      }
    }
  }
  return out;
}

}  // namespace

ThermalResults thermal(const std::vector<Body>& bodies, const std::vector<ThermalCondition>& conditions, const SolveOptions& options,
                       const std::vector<Glue>& glues) {
  const auto report = [&](const char* stage, std::size_t done, std::size_t total) {
    if (options.progress) {
      options.progress(stage, done, total);
    }
  };
  const auto poll = [&] {
    if (options.poll) {
      options.poll();
    }
  };
  report("checking", 0, 0);
  for (const Body& body : bodies) {
    if (!(body.material.conductivity > 0)) {
      throw std::runtime_error("the material of " + body.name + " has no thermal conductivity: give it one");
    }
  }
  for (const ThermalCondition& condition : conditions) {
    if (condition.kind == Kind::Generation ? condition.bodies.empty() : condition.triangles.empty()) {
      throw std::runtime_error(condition.name + " acts on nothing of the mesh");
    }
    if (condition.kind == Kind::Convection && !(condition.value > 0)) {
      throw std::runtime_error(condition.name + " has no convection coefficient: give it one above 0");
    }
  }

  std::vector<std::size_t> first;
  for (std::size_t b = 0, total = 0; b < bodies.size(); total += bodies[b++].mesh->nodes.size()) {
    first.push_back(total);
  }
  const std::size_t nodeCount = bodies.empty() ? 0 : first.back() + bodies.back().mesh->nodes.size();
  const auto global = [&](std::uint32_t body, std::uint32_t node) { return first[body] + node; };

  // Held nodes: their temperature, and the temperature conditions holding them.
  std::vector<double> held(nodeCount, std::nan(""));
  std::map<std::size_t, std::vector<std::size_t>> holders;
  std::vector<bool> determined(bodies.size(), false);
  for (std::size_t c = 0; c < conditions.size(); ++c) {
    const ThermalCondition& condition = conditions[c];
    if (condition.kind == Kind::Convection) {
      for (const auto& [body, t] : condition.triangles) {
        determined[body] = true;
      }
    }
    if (condition.kind != Kind::Temperature) {
      continue;
    }
    for (const auto& [body, t] : condition.triangles) {
      determined[body] = true;
      for (const std::uint32_t node : bodies[body].mesh->boundary[t]) {
        const std::size_t i = global(body, node);
        auto& list = holders[i];
        if (std::ranges::find(list, c) != list.end()) {
          continue;
        }
        list.push_back(c);
      }
    }
  }
  // A node held by temperatures that disagree takes their average; its heat is shared evenly below.
  for (const auto& [i, list] : holders) {
    double sum = 0.0;
    for (const std::size_t c : list) {
      sum += conditions[c].value;
    }
    held[i] = sum / static_cast<double>(list.size());
  }
  std::vector<char> holding(nodeCount, 0);
  for (const auto& [i, list] : holders) {
    holding[i] = 7;
  }
  const glue::Bond bond = glue::bond(bodies, first, glues, options.threads, holding);
  const std::vector<glue::Term>& glued = bond.terms;
  const Pattern pattern = patternOf(bodies, glued);
  const std::vector<std::size_t> group = glue::groups(bodies.size(), glued, bond.ties);
  for (std::size_t b = 0; b < bodies.size(); ++b) {
    if (determined[b]) {
      determined[group[b]] = true;
    }
  }
  for (std::size_t b = 0; b < bodies.size(); ++b) {
    if (!determined[group[b]]) {
      throw std::runtime_error(bodies[b].name + " has neither a temperature nor a convection: its temperature is not determined");
    }
  }

  std::vector<double> generation(bodies.size(), 0.0);
  for (const ThermalCondition& condition : conditions) {
    if (condition.kind == Kind::Generation) {
      for (const std::uint32_t body : condition.bodies) {
        generation[body] += condition.value;
      }
    }
  }

  std::vector<double> values(pattern.column.size(), 0.0);
  std::vector<double> source(nodeCount, 0.0);
  std::vector<double> volume(bodies.size(), 0.0);
  std::size_t elementTotal = 0;
  for (const Body& body : bodies) {
    elementTotal += body.mesh->tets.size();
  }
  std::size_t elementsDone = 0;
  std::vector<ElementTerms> local(chunk);
  for (std::size_t b = 0; b < bodies.size(); ++b) {
    const TetMesh& mesh = *bodies[b].mesh;
    for (std::size_t from = 0; from < mesh.tets.size(); from += chunk) {
      poll();
      report("assembling", elementsDone, elementTotal);
      const std::size_t count = std::min(chunk, mesh.tets.size() - from);
      parallelFor(count, options.threads, [&](std::size_t k) { local[k] = elementTerms(mesh, mesh.tets[from + k], bodies[b].material.conductivity, generation[b]); });
      for (std::size_t k = 0; k < count; ++k) {
        if (local[k].degenerate) {
          throw std::runtime_error("an element of " + bodies[b].name + " is turned inside out: mesh it again, finer");
        }
        volume[b] += local[k].volume;
      }
      byOwner(options.threads, [&](std::size_t part, std::size_t parts) {
        for (std::size_t k = 0; k < count; ++k) {
          const Tet& tet = mesh.tets[from + k];
          for (std::size_t a = 0; a < 10; ++a) {
            const std::size_t row = global(static_cast<std::uint32_t>(b), tet[a]);
            if (row % parts != part) {
              continue;
            }
            source[row] += local[k].source[a];
            for (std::size_t c = 0; c < 10; ++c) {
              values[pattern.at(row, global(static_cast<std::uint32_t>(b), tet[c]))] += local[k].conductance[10 * a + c];
            }
          }
        }
      });
      elementsDone += count;
    }
  }

  addGlue(bodies, glued, pattern, values);

  // Faces: the convection's conductance and its ambient's heat, and the fluxes, by the six-point rule,
  // exact for N_a N_b on a straight triangle.
  std::vector<double> area(conditions.size(), 0.0);
  for (std::size_t c = 0; c < conditions.size(); ++c) {
    const ThermalCondition& condition = conditions[c];
    if (condition.kind != Kind::Convection && condition.kind != Kind::HeatFlux) {
      continue;
    }
    for (const auto& [body, t] : condition.triangles) {
      const TetMesh& mesh = *bodies[body].mesh;
      const Tri& tri = mesh.boundary[t];
      for (const auto& q : surfaceRule) {
        const SurfacePoint p = surfacePoint(mesh, tri, q.l);
        const double da = q.w / 2 * norm(p.normal);
        area[c] += da;
        for (std::size_t a = 0; a < 6; ++a) {
          const std::size_t row = global(body, tri[a]);
          if (condition.kind == Kind::HeatFlux) {
            source[row] += condition.value * da * p.n[a];
            continue;
          }
          source[row] += condition.value * condition.ambient * da * p.n[a];
          for (std::size_t e = 0; e < 6; ++e) {
            values[pattern.at(row, global(body, tri[e]))] += condition.value * da * p.n[a] * p.n[e];
          }
        }
      }
    }
  }
  poll();

  // The free nodes' system, full rows (the solver of Cholesky reads the lower half), the ties substituted:
  // T^T K T, T^T f. A master's row takes the rows of the nodes tied to it.
  std::vector<std::ptrdiff_t> reduced(nodeCount, -1);
  std::size_t unknowns = 0;
  for (std::size_t i = 0; i < nodeCount; ++i) {
    if (std::isnan(held[i]) && !bond.tied(i)) {
      reduced[i] = static_cast<std::ptrdiff_t>(unknowns++);
    }
  }
  std::vector<std::ptrdiff_t> rptr(unknowns + 1, 0);
  std::vector<std::ptrdiff_t> rcol;
  std::vector<double> rval;
  std::vector<double> rhs(unknowns, 0.0);
  std::vector<std::pair<std::ptrdiff_t, double>> entries;
  for (std::size_t i = 0; i < nodeCount; ++i) {
    if (reduced[i] < 0) {
      continue;
    }
    const auto row = static_cast<std::size_t>(reduced[i]);
    entries.clear();
    const auto take = [&](std::size_t from, double ws) {
      rhs[row] += ws * source[from];
      for (std::size_t e = pattern.rowStart[from]; e < pattern.rowStart[from + 1]; ++e) {
        bond.through(pattern.column[e], [&](std::size_t q, double wq) {
          if (reduced[q] >= 0) {
            entries.emplace_back(reduced[q], ws * wq * values[e]);
          } else {
            rhs[row] -= ws * wq * values[e] * held[q];
          }
        });
      }
    };
    take(i, 1.0);
    for (std::size_t k = bond.carriedStart[i]; k < bond.carriedStart[i + 1]; ++k) {
      const glue::Tie& tie = bond.ties[bond.carried[k]];
      take(tie.node, tie.weight[static_cast<std::size_t>(std::ranges::find(tie.master, i) - tie.master.begin())]);
    }
    std::ranges::sort(entries, {}, &std::pair<std::ptrdiff_t, double>::first);
    for (const auto& [col, v] : entries) {
      if (!rcol.empty() && static_cast<std::ptrdiff_t>(rcol.size()) > rptr[row] && rcol.back() == col) {
        rval.back() += v;
      } else {
        rcol.push_back(col);
        rval.push_back(v);
      }
    }
    rptr[row + 1] = static_cast<std::ptrdiff_t>(rcol.size());
  }

  ThermalResults results;
  results.unknowns = unknowns;
  std::vector<double> x(unknowns, 0.0);
  if (unknowns > 0) {
    solverThreads(options.threads);
    report("solving", 0, 0);
    // The pattern of a node's three components in elasticity, one entry in place of nine: the elasticity
    // estimate of as many unknowns is about twice what a scalar factor takes.
    const double needed = factorBytes(unknowns) / 2;
    const bool factorable = needed <= memoryBudget(options);
    bool solved = false;
    std::string iterative;
    if (unknowns > options.directLimit || !factorable) {
      using Backend = amgcl::backend::builtin<double>;
      using Solver = amgcl::make_solver<amgcl::amg<Backend, amgcl::coarsening::smoothed_aggregation, amgcl::relaxation::spai0>, amgcl::solver::cg<Backend>>;
      Solver::params prm;
      prm.solver.tol = 1e-8;
      prm.solver.maxiter = 5000;
      const auto n = static_cast<std::ptrdiff_t>(unknowns);
      std::exception_ptr stop;
      try {
        const Solver solver(std::tie(n, rptr, rcol, rval), prm);
        const auto [iterations, error] = watchedSolve(solver, rhs, x, options, prm.solver.maxiter, stop);
        results.iterations = iterations;
        results.residual = error;
        results.method = "amg-cg";
        solved = error <= 1e-6;
        if (!solved) {
          iterative = "the iterative solver did not converge (residual " + std::to_string(error) + " after " + std::to_string(iterations) + " iterations)";
        }
      } catch (const std::exception& error) {
        iterative = std::string("the iterative solver failed (") + error.what() + ")";
      } catch (...) {
        iterative = "the iterative solver failed on this model";
      }
      if (stop) {
        std::rethrow_exception(stop);
      }
      poll();
      if (!solved) {
        std::ranges::fill(x, 0.0);
      }
    }
    if (!solved && !factorable) {
      throw std::runtime_error((iterative.empty() ? std::string("the model is too large to factor") : iterative) + ", and factoring its " + std::to_string(unknowns) +
                               " unknowns would take about " + gigabytes(needed) + ", more than this computer allows: mesh it coarser");
    }
    if (!solved) {
      std::vector<int> outer(rptr.begin(), rptr.end());
      std::vector<int> inner(rcol.begin(), rcol.end());
      const auto n = static_cast<Eigen::Index>(unknowns);
      const Eigen::Map<const Eigen::SparseMatrix<double, Eigen::RowMajor, int>> mapped(n, n, static_cast<Eigen::Index>(rval.size()), outer.data(), inner.data(), rval.data());
      const Eigen::SparseMatrix<double> k = mapped;
      Eigen::CholmodSupernodalLLT<Eigen::SparseMatrix<double>, Eigen::Lower> factor;
      report("factoring", 0, 0);
      factor.compute(k);
      if (factor.info() != Eigen::Success) {
        throw std::runtime_error("the conductance of the model cannot be factored: an element is degenerate");
      }
      const Eigen::Map<const Eigen::VectorXd> b(rhs.data(), n);
      Eigen::Map<Eigen::VectorXd> solution(x.data(), n);
      solution = factor.solve(b);
      const Eigen::VectorXd residual = k * solution - b;
      results.residual = b.norm() > 0 ? residual.norm() / b.norm() : residual.norm();
      results.iterations = 0;
      results.method = "cholmod";
    }
  } else {
    results.method = "none";
  }
  poll();

  report("recovering", 0, 0);
  std::vector<double> temperature(held);
  for (std::size_t i = 0; i < nodeCount; ++i) {
    if (reduced[i] >= 0) {
      temperature[i] = x[static_cast<std::size_t>(reduced[i])];
    }
  }
  for (const glue::Tie& tie : bond.ties) {
    temperature[tie.node] = 0.0;
    for (std::size_t k = 0; k < tie.master.size(); ++k) {
      temperature[tie.node] += tie.weight[k] * temperature[tie.master[k]];
    }
  }

  // K T = f + r: r, on a held node, is the heat its temperature brings in, with its share of the nodes
  // tied to it.
  results.heat.assign(conditions.size(), 0.0);
  const auto unbalanced = [&](std::size_t i) {
    double r = -source[i];
    for (std::size_t e = pattern.rowStart[i]; e < pattern.rowStart[i + 1]; ++e) {
      r += values[e] * temperature[pattern.column[e]];
    }
    return r;
  };
  for (const auto& [i, list] : holders) {
    double r = unbalanced(i);
    for (std::size_t k = bond.carriedStart[i]; k < bond.carriedStart[i + 1]; ++k) {
      const glue::Tie& tie = bond.ties[bond.carried[k]];
      r += tie.weight[static_cast<std::size_t>(std::ranges::find(tie.master, i) - tie.master.begin())] * unbalanced(tie.node);
    }
    for (const std::size_t c : list) {
      results.heat[c] += r / static_cast<double>(list.size());
    }
  }
  for (std::size_t c = 0; c < conditions.size(); ++c) {
    const ThermalCondition& condition = conditions[c];
    if (condition.kind == Kind::HeatFlux) {
      results.heat[c] = condition.value * area[c];
    } else if (condition.kind == Kind::Generation) {
      for (const std::uint32_t body : condition.bodies) {
        results.heat[c] += condition.value * volume[body];
      }
    } else if (condition.kind == Kind::Convection) {
      // By the rule that made its matrix, so that the balance closes to the solver's error.
      for (const auto& [body, t] : condition.triangles) {
        const TetMesh& mesh = *bodies[body].mesh;
        const Tri& tri = mesh.boundary[t];
        for (const auto& q : surfaceRule) {
          const SurfacePoint p = surfacePoint(mesh, tri, q.l);
          double at = 0.0;
          for (std::size_t a = 0; a < 6; ++a) {
            at += p.n[a] * temperature[global(body, tri[a])];
          }
          results.heat[c] += condition.value * (condition.ambient - at) * q.w / 2 * norm(p.normal);
        }
      }
    }
  }
  double sum = 0.0;
  double magnitude = 0.0;
  for (const double h : results.heat) {
    sum += h;
    magnitude += std::abs(h);
  }
  results.imbalance = magnitude > 0 ? std::abs(sum) / magnitude : 0.0;

  results.temperature.resize(bodies.size());
  results.flux.resize(bodies.size());
  for (std::size_t b = 0; b < bodies.size(); ++b) {
    const TetMesh& mesh = *bodies[b].mesh;
    const double k = bodies[b].material.conductivity;
    auto& t = results.temperature[b];
    t.assign(temperature.begin() + static_cast<std::ptrdiff_t>(pattern.first[b]), temperature.begin() + static_cast<std::ptrdiff_t>(pattern.first[b] + mesh.nodes.size()));
    auto& flux = results.flux[b];
    flux.assign(mesh.nodes.size(), Vec3{});
    std::vector<std::uint32_t> shares(mesh.nodes.size(), 0);
    std::vector<std::array<Vec3, 10>> nodal(chunk);
    for (std::size_t from = 0; from < mesh.tets.size(); from += chunk) {
      poll();
      const std::size_t count = std::min(chunk, mesh.tets.size() - from);
      parallelFor(count, options.threads, [&](std::size_t e) {
        const Tet& tet = mesh.tets[from + e];
        std::array<Vec3, 10> x10{};
        for (std::size_t a = 0; a < 10; ++a) {
          x10[a] = mesh.nodes[tet[a]];
        }
        for (std::size_t node = 0; node < 10; ++node) {
          std::array<double, 4> l{};
          if (node < 4) {
            l[node] = 1;
          } else {
            l[tetEdges[node - 4][0]] = 0.5;
            l[tetEdges[node - 4][1]] = 0.5;
          }
          std::array<double, 10> n{};
          std::array<Vec3, 10> d{};
          std::array<Vec3, 10> g{};
          shapes(l, n, d);
          if (!(gradients(x10, d, g) > 0)) {
            // A corner where the curved element pinches: its centre stands for it.
            shapes({0.25, 0.25, 0.25, 0.25}, n, d);
            gradients(x10, d, g);
          }
          Vec3 q{};
          for (std::size_t a = 0; a < 10; ++a) {
            for (std::size_t c = 0; c < 3; ++c) {
              q[c] -= k * t[tet[a]] * g[a][c];
            }
          }
          nodal[e][node] = q;
        }
      });
      for (std::size_t e = 0; e < count; ++e) {
        const Tet& tet = mesh.tets[from + e];
        for (std::size_t node = 0; node < 10; ++node) {
          for (std::size_t c = 0; c < 3; ++c) {
            flux[tet[node]][c] += nodal[e][node][c];
          }
          ++shares[tet[node]];
        }
      }
    }
    for (std::size_t n = 0; n < mesh.nodes.size(); ++n) {
      if (shares[n] > 0) {
        flux[n] = scaled(flux[n], 1.0 / shares[n]);
      }
    }
  }
  return results;
}

}  // namespace simulation

#endif
