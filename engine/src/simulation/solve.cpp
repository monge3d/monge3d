// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Linear elasticity and natural modes on parabolic tetrahedra. Element matrices are worked out on several threads and
// scattered in element order on one, so that the system, and the result, do not depend on the number of
// threads. A node held along directions other than the axes gets its own frame, its unknowns turned into
// it, so that every held component is one unknown removed from the system.
#include <algorithm>
#include <array>
#include <cmath>
#include <map>
#include <cstdio>
#include <cstdlib>
#include <exception>
#include <functional>
#include <limits>
#include <numbers>
#include <numeric>
#include <optional>
#include <sstream>
#include <span>
#include <stdexcept>
#include <string>
#include <string_view>
#include <thread>

#include "simulation/simulation.hpp"

#ifndef MONGE3D_SOLVER

// Built so when the linear algebra libraries are not found.
namespace simulation {

bool solverAvailable() { return false; }

Results solve(const std::vector<Body>& /*bodies*/, const std::vector<Constraint>& /*constraints*/, const std::vector<Load>& /*loads*/,
              const SolveOptions& /*options*/, const std::vector<Glue>& /*glues*/, const std::vector<Contact>& /*contacts*/) {
  throw std::runtime_error("this build of the engine has no solver");
}

ModalResults modes(const std::vector<Body>& /*bodies*/, const std::vector<Constraint>& /*constraints*/, const ModalRequest& /*request*/, const SolveOptions& /*options*/,
                   const std::vector<Glue>& /*glues*/) {
  throw std::runtime_error("this build of the engine has no solver");
}

std::vector<FreePiece> freePieces(const std::vector<Body>& /*bodies*/, const std::vector<Constraint>& /*constraints*/, const std::vector<Glue>& /*glues*/,
                                  const std::vector<Contact>& /*contacts*/) {
  return {};
}

}  // namespace simulation

#else

#include <Eigen/CholmodSupport>
#include <Eigen/Dense>
#include <Eigen/Sparse>

#include <amgcl/adapter/zero_copy.hpp>
#include <amgcl/amg.hpp>
#include <amgcl/backend/builtin.hpp>
#include <amgcl/coarsening/smoothed_aggregation.hpp>
#include <amgcl/make_solver.hpp>
#include <amgcl/relaxation/damped_jacobi.hpp>
#include <amgcl/relaxation/gauss_seidel.hpp>
#include <amgcl/relaxation/ilu0.hpp>
#include <amgcl/relaxation/spai0.hpp>
#include <amgcl/solver/bicgstab.hpp>
#include <amgcl/solver/cg.hpp>

#include "simulation/elements.hpp"
#include "simulation/glue.hpp"
#include "simulation/iterations.hpp"

namespace simulation {

bool solverAvailable() { return true; }

namespace {

using namespace elements;

// How a node is held: `frame` turns global components into its own (identity when not turned), `held`
// says which of its own are held, at `value`, and `share` how the reaction of each held one is split
// between the constraints holding it.
struct Hold {
  Mat3 frame{{{1, 0, 0}, {0, 1, 0}, {0, 0, 1}}};
  bool turned = false;
  std::array<bool, 3> held{};
  std::array<double, 3> value{};
  std::array<std::vector<std::pair<std::size_t, double>>, 3> share;
};

struct Entry {
  Vec3 direction;
  double value;
  std::size_t constraint;
  bool enforced;
};

std::string namesOf(const std::vector<const Entry*>& group, const std::vector<Constraint>& constraints) {
  std::vector<std::string> names;
  for (const Entry* entry : group) {
    const std::string& name = constraints[entry->constraint].name;
    if (std::ranges::find(names, name) == names.end()) {
      names.push_back(name);
    }
  }
  std::string text;
  for (std::size_t k = 0; k < names.size(); ++k) {
    text += (k == 0 ? "" : k + 1 == names.size() ? " and " : ", ") + names[k];
  }
  return text;
}

[[noreturn]] void conflict(const std::vector<const Entry*>& group, const std::vector<Constraint>& constraints) {
  throw std::runtime_error(namesOf(group, constraints) + " hold the same nodes at different displacements: change one so that they agree");
}

void normalise(std::vector<std::pair<std::size_t, double>>& share) {
  double total = 0;
  for (const auto& [c, w] : share) {
    total += w;
  }
  for (auto& [c, w] : share) {
    w /= total;
  }
}

// Enforced displacements first, then the other constraints on what they leave: no constraint is
// averaged with another, and two of one rank that disagree are refused.
Hold holdOf(const std::vector<Entry>& entries, const std::vector<Constraint>& constraints) {
  Hold hold;
  const auto onAxis = [](const Vec3& d) {
    return (std::abs(d[0]) == 1 && d[1] == 0 && d[2] == 0) || (d[0] == 0 && std::abs(d[1]) == 1 && d[2] == 0) || (d[0] == 0 && d[1] == 0 && std::abs(d[2]) == 1);
  };
  std::array<std::vector<const Entry*>, 2> ranks;
  for (const Entry& entry : entries) {
    ranks[entry.enforced ? 0 : 1].push_back(&entry);
  }
  const auto tolerance = [](const std::vector<const Entry*>& group) {
    double largest = 0;
    for (const Entry* entry : group) {
      largest = std::max(largest, std::abs(entry->value));
    }
    return 1e-12 + 1e-9 * largest;
  };
  if (std::ranges::all_of(entries, [&](const Entry& e) { return onAxis(e.direction); })) {
    for (const auto& group : ranks) {
      std::array<bool, 3> mine{};
      for (const Entry* entry : group) {
        const std::size_t axis = entry->direction[0] != 0 ? 0 : entry->direction[1] != 0 ? 1 : 2;
        const double value = entry->value * entry->direction[axis];
        if (hold.held[axis] && !mine[axis]) {
          continue;
        }
        if (mine[axis] && std::abs(hold.value[axis] - value) > tolerance(group)) {
          conflict(group, constraints);
        }
        mine[axis] = true;
        hold.held[axis] = true;
        hold.value[axis] = value;
        hold.share[axis].emplace_back(entry->constraint, 1.0);
      }
    }
    for (auto& share : hold.share) {
      normalise(share);
    }
    return hold;
  }
  std::vector<Vec3> basis;
  std::vector<double> values;
  for (const auto& group : ranks) {
    if (group.empty() || basis.size() == 3) {
      continue;
    }
    // Each row on what the ranks above leave free, its value less what they set.
    std::vector<Vec3> rows;
    Eigen::MatrixXd a(static_cast<Eigen::Index>(group.size()), 3);
    Eigen::VectorXd b(static_cast<Eigen::Index>(group.size()));
    for (std::size_t k = 0; k < group.size(); ++k) {
      Vec3 d = group[k]->direction;
      double v = group[k]->value;
      for (std::size_t f = 0; f < basis.size(); ++f) {
        const double along = dot(d, basis[f]);
        v -= along * values[f];
        d = sub(d, scaled(basis[f], along));
      }
      rows.push_back(d);
      const auto row = static_cast<Eigen::Index>(k);
      for (std::size_t c = 0; c < 3; ++c) {
        a(row, static_cast<Eigen::Index>(c)) = d[c];
      }
      b(row) = v;
    }
    const Eigen::JacobiSVD<Eigen::MatrixXd> svd(a, Eigen::ComputeFullU | Eigen::ComputeFullV);
    const auto& sigma = svd.singularValues();
    std::vector<Vec3> found;
    for (Eigen::Index column = 0; column < sigma.size(); ++column) {
      if (sigma(column) > 1e-8) {
        found.push_back({svd.matrixV()(0, column), svd.matrixV()(1, column), svd.matrixV()(2, column)});
      }
    }
    Eigen::VectorXd u = Eigen::VectorXd::Zero(3);
    if (!found.empty()) {
      u = svd.solve(b);
    }
    for (std::size_t k = 0; k < group.size(); ++k) {
      if (std::abs(rows[k][0] * u(0) + rows[k][1] * u(1) + rows[k][2] * u(2) - b(static_cast<Eigen::Index>(k))) > tolerance(group)) {
        conflict(group, constraints);
      }
    }
    for (const Vec3& f : found) {
      const std::size_t slot = basis.size();
      basis.push_back(f);
      values.push_back(f[0] * u(0) + f[1] * u(1) + f[2] * u(2));
      for (std::size_t k = 0; k < group.size(); ++k) {
        const double w = dot(rows[k], f) * dot(rows[k], f);
        if (w > 1e-12) {
          auto& share = hold.share[slot];
          const auto known = std::ranges::find_if(share, [&](const auto& p) { return p.first == group[k]->constraint; });
          if (known == share.end()) {
            share.emplace_back(group[k]->constraint, w);
          } else {
            known->second += w;
          }
        }
      }
    }
  }
  const std::size_t held = basis.size();
  while (basis.size() < 3) {
    Vec3 best{};
    for (const Vec3& axis : std::array<Vec3, 3>{{{1, 0, 0}, {0, 1, 0}, {0, 0, 1}}}) {
      Vec3 d = axis;
      for (const Vec3& f : basis) {
        d = sub(d, scaled(f, dot(d, f)));
      }
      if (norm(d) > norm(best)) {
        best = d;
      }
    }
    basis.push_back(unit(best));
  }
  hold.turned = true;
  for (std::size_t r = 0; r < 3; ++r) {
    hold.frame[r] = basis[r];
    hold.held[r] = r < held;
    hold.value[r] = r < held ? values[r] : 0.0;
    if (r < held) {
      normalise(hold.share[r]);
    }
  }
  return hold;
}

Vec3 turned(const Mat3& frame, const Vec3& v) { return {dot(frame[0], v), dot(frame[1], v), dot(frame[2], v)}; }
Vec3 back(const Mat3& frame, const Vec3& v) {
  return {frame[0][0] * v[0] + frame[1][0] * v[1] + frame[2][0] * v[2], frame[0][1] * v[0] + frame[1][1] * v[1] + frame[2][1] * v[2],
          frame[0][2] * v[0] + frame[1][2] * v[1] + frame[2][2] * v[2]};
}


// A corner of the source of a contact, holding one pressure and one tangential traction (mortar): its gap
// and slip are those of the faces weighted by its linear shape over the source.
struct ContactNode {
  std::size_t contact = 0;
  std::uint32_t body = 0;
  // The motions its weighted gap and slip are made of: by node, the integral of the corner's weight times
  // the node's shape, the target's negated, mm2.
  std::vector<std::size_t> nodes;
  std::vector<double> coefficient;
  // The integral of the corner's weight, mm2, its mean outward normal and its mean gap, mm.
  double area = 0.0;
  Vec3 normal{};
  double gap = 0.0;
  // N/mm3
  double stiffness = 0.0;
  double length = 0.0;
};

inline constexpr std::size_t none = std::numeric_limits<std::size_t>::max();

// The bodies' nodes numbered in one sequence, how each held node is held, and the matrices assembled
// on the pattern of the elements, by rows of unknowns (3i + a for component a of node i) in the frames
// of the nodes; `column` gives the unknown of entry `e` of row `d`.
struct System {
  const std::vector<Body>* bodies = nullptr;
  std::vector<std::size_t> first;
  std::size_t nodeCount = 0;
  std::map<std::size_t, Hold> holds;
  // The glues' ties, eliminated in assembly, and the penalty terms of what could not be tied.
  glue::Bond bond;
  std::vector<glue::Term> glued;
  // The integration points of the contacts, each with the ranks in `contactNodes` of its triangle's
  // corners (`none` where its weight is 0).
  std::vector<glue::Pairing> touching;
  std::vector<std::array<std::size_t, 3>> touchCorner;
  std::vector<std::size_t> touchContact;
  std::vector<ContactNode> contactNodes;
  // By contact.
  std::vector<double> friction;
  // The pieces its holds leave free to move.
  std::vector<FreePiece> free;
  std::vector<std::size_t> rowStart;
  std::vector<std::uint32_t> neighbours;
  std::vector<std::ptrdiff_t> ptr;
  std::vector<double> stiffness;
  // Left empty unless asked for.
  std::vector<double> mass;
  // The weight of the bodies under gravity, N.
  std::vector<double> force;
  // t
  double totalMass = 0.0;

  [[nodiscard]] std::size_t nodeAt(std::uint32_t body, std::uint32_t node) const { return first[body] + node; }
  [[nodiscard]] const Vec3& position(std::size_t global) const {
    const auto body = static_cast<std::size_t>(std::upper_bound(first.begin(), first.end(), global) - first.begin() - 1);
    return (*bodies)[body].mesh->nodes[global - first[body]];
  }
  [[nodiscard]] std::size_t column(std::size_t d, std::size_t e) const {
    const std::size_t offset = e - static_cast<std::size_t>(ptr[d]);
    return std::size_t{3} * neighbours[offset / 3 + rowStart[d / 3]] + offset % 3;
  }
};

// The pieces of mesh joined by elements, glue and contact: each one's held components against its six
// rigid motions. A body meshed in several pieces that do not touch (solids of one compound) counts each apart.
std::vector<FreePiece> freeOfPieces(const System& system) {
  const std::vector<Body>& bodies = *system.bodies;
  std::vector<std::size_t> root(system.nodeCount);
  std::iota(root.begin(), root.end(), std::size_t{0});
  const auto find = [&](std::size_t n) {
    while (root[n] != n) {
      n = root[n] = root[root[n]];
    }
    return n;
  };
  const auto join = [&](std::size_t a, std::size_t b) {
    const std::size_t x = find(a);
    const std::size_t y = find(b);
    root[std::max(x, y)] = std::min(x, y);
  };
  std::vector<char> used(system.nodeCount, 0);
  for (std::size_t b = 0; b < bodies.size(); ++b) {
    for (const Tet& tet : bodies[b].mesh->tets) {
      const std::size_t head = system.nodeAt(static_cast<std::uint32_t>(b), tet[0]);
      for (const std::uint32_t n : tet) {
        used[system.nodeAt(static_cast<std::uint32_t>(b), n)] = 1;
        join(head, system.nodeAt(static_cast<std::uint32_t>(b), n));
      }
    }
  }
  const auto joinTerm = [&](const glue::Term& term) {
    const auto lead = std::ranges::find_if(term.shape, [](double v) { return v != 0; }) - term.shape.begin();
    for (auto k = lead + 1; k < static_cast<std::ptrdiff_t>(term.node.size()); ++k) {
      if (term.shape[static_cast<std::size_t>(k)] != 0) {
        join(term.node[static_cast<std::size_t>(lead)], term.node[static_cast<std::size_t>(k)]);
      }
    }
  };
  std::ranges::for_each(system.glued, joinTerm);
  for (const glue::Tie& tie : system.bond.ties) {
    for (const std::size_t m : tie.master) {
      join(tie.node, m);
    }
  }
  for (const glue::Pairing& point : system.touching) {
    joinTerm(point.term);
  }
  struct Piece {
    std::vector<std::uint32_t> bodies;
    std::vector<std::pair<Vec3, Vec3>> held;
    Vec3 low{};
    Vec3 high{};
    bool started = false;
  };
  // Pieces in the order of their first node, so that the result does not depend on the meshes' order inside.
  std::map<std::size_t, Piece> pieces;
  for (std::size_t b = 0; b < bodies.size(); ++b) {
    for (std::size_t g = system.first[b]; g < system.first[b + 1]; ++g) {
      if (used[g] == 0) {
        continue;
      }
      Piece& piece = pieces[find(g)];
      if (std::ranges::find(piece.bodies, static_cast<std::uint32_t>(b)) == piece.bodies.end()) {
        piece.bodies.push_back(static_cast<std::uint32_t>(b));
      }
      const Vec3& p = system.position(g);
      for (std::size_t k = 0; k < 3; ++k) {
        piece.low[k] = piece.started ? std::min(piece.low[k], p[k]) : p[k];
        piece.high[k] = piece.started ? std::max(piece.high[k], p[k]) : p[k];
      }
      piece.started = true;
      if (const auto it = system.holds.find(g); it != system.holds.end()) {
        for (std::size_t k = 0; k < 3; ++k) {
          if (it->second.held[k]) {
            piece.held.emplace_back(p, it->second.frame[k]);
          }
        }
      }
    }
  }
  std::vector<std::size_t> count(bodies.size(), 0);
  for (const auto& [head, piece] : pieces) {
    ++count[piece.bodies.front()];
  }
  std::vector<std::size_t> rank(bodies.size(), 0);
  std::vector<FreePiece> free;
  for (const auto& [head, piece] : pieces) {
    const std::uint32_t b = piece.bodies.front();
    ++rank[b];
    const Vec3 centre = scaled(Vec3{piece.low[0] + piece.high[0], piece.low[1] + piece.high[1], piece.low[2] + piece.high[2]}, 0.5);
    std::vector<std::string> motions = freeMotions(piece.held, centre, norm(sub(piece.high, piece.low)));
    if (!motions.empty()) {
      free.push_back({.bodies = piece.bodies, .piece = count[b] > 1 ? rank[b] : 0, .pieces = count[b], .motions = std::move(motions), .low = piece.low, .high = piece.high});
    }
  }
  return free;
}

Vec3 pointOf(const System& system, const glue::Term& term) {
  Vec3 x{};
  for (std::size_t k = 0; k < 6; ++k) {
    const Vec3& p = system.position(term.node[k]);
    for (std::size_t c = 0; c < 3; ++c) {
      x[c] += term.shape[k] * p[c];
    }
  }
  return x;
}

// The bodies touching a contact left free by their holds, their glues and the points of their contacts
// closed in `states`: along its normal alone, or every way where it sticks.
std::vector<FreePiece> freeOfBodies(const System& system, const std::vector<ContactState>& states) {
  const std::vector<Body>& bodies = *system.bodies;
  std::vector<std::vector<std::pair<Vec3, Vec3>>> held(bodies.size());
  std::vector<bool> touches(bodies.size(), false);
  for (const auto& [node, hold] : system.holds) {
    const auto body = static_cast<std::size_t>(std::upper_bound(system.first.begin(), system.first.end(), node) - system.first.begin() - 1);
    for (std::size_t k = 0; k < 3; ++k) {
      if (hold.held[k]) {
        held[body].emplace_back(system.position(node), hold.frame[k]);
      }
    }
  }
  static constexpr std::array<Vec3, 3> axes = {{{1, 0, 0}, {0, 1, 0}, {0, 0, 1}}};
  for (const glue::Term& term : system.glued) {
    const Vec3 x = pointOf(system, term);
    for (const Vec3& axis : axes) {
      held[term.body].emplace_back(x, axis);
      held[term.other].emplace_back(x, axis);
    }
  }
  for (const glue::Tie& tie : system.bond.ties) {
    for (const Vec3& axis : axes) {
      held[tie.body].emplace_back(system.position(tie.node), axis);
      held[tie.other].emplace_back(system.position(tie.node), axis);
    }
  }
  for (std::size_t i = 0; i < system.touching.size(); ++i) {
    const glue::Pairing& point = system.touching[i];
    touches[point.term.body] = touches[point.term.other] = true;
    if (states[i] == ContactState::Open) {
      continue;
    }
    const Vec3 x = pointOf(system, point.term);
    for (const std::uint32_t body : {point.term.body, point.term.other}) {
      if (states[i] == ContactState::Sticking) {
        for (const Vec3& axis : axes) {
          held[body].emplace_back(x, axis);
        }
      } else {
        held[body].emplace_back(x, point.normal);
      }
    }
  }
  std::vector<FreePiece> free;
  for (std::uint32_t b = 0; b < bodies.size(); ++b) {
    if (!touches[b]) {
      continue;
    }
    Vec3 low = bodies[b].mesh->nodes.front();
    Vec3 high = low;
    for (const Vec3& p : bodies[b].mesh->nodes) {
      for (std::size_t k = 0; k < 3; ++k) {
        low[k] = std::min(low[k], p[k]);
        high[k] = std::max(high[k], p[k]);
      }
    }
    std::vector<std::string> motions = freeMotions(held[b], scaled(Vec3{low[0] + high[0], low[1] + high[1], low[2] + high[2]}, 0.5), norm(sub(high, low)));
    if (!motions.empty()) {
      free.push_back({.bodies = {b}, .motions = std::move(motions), .low = low, .high = high});
    }
  }
  return free;
}

// Numbers the nodes, works out how each is held and which rigid motions each body is left free in.
System heldSystem(const std::vector<Body>& bodies, const std::vector<Constraint>& constraints, const std::vector<Glue>& glues, std::size_t threads,
                  const std::vector<Contact>& contacts = {}) {
  System system;
  system.bodies = &bodies;
  system.first.assign(bodies.size() + 1, 0);
  for (std::size_t b = 0; b < bodies.size(); ++b) {
    const Material& m = bodies[b].material;
    if (!(m.youngsModulus > 0) || !(m.poissonRatio >= 0 && m.poissonRatio < 0.5)) {
      throw std::runtime_error("the material of " + bodies[b].name + " has no stiffness: give it a Young's modulus and a Poisson's ratio below 0.5");
    }
    system.first[b + 1] = system.first[b] + bodies[b].mesh->nodes.size();
  }
  system.nodeCount = system.first.back();
  for (std::size_t c = 0; c < contacts.size(); ++c) {
    const Contact& contact = contacts[c];
    system.friction.push_back(contact.friction);
    const std::vector<glue::Pairing> found = glue::mortar(bodies, system.first, contact.source, contact.target, contact.searchDistance, threads);
    if (found.empty()) {
      throw std::runtime_error(contact.name + " sets faces in contact that are nowhere within its search distance of each other");
    }
    std::map<std::size_t, std::size_t> rank;
    std::vector<std::map<std::size_t, double>> coefficients;
    std::vector<Vec3> normals;
    const std::size_t start = system.contactNodes.size();
    for (const glue::Pairing& point : found) {
      std::array<std::size_t, 3> corners{none, none, none};
      const double k = glue::penalty * glue::modulusOf(bodies[point.term.body].material.youngsModulus, bodies[point.term.other].material.youngsModulus) / point.length;
      for (std::size_t v = 0; v < 3; ++v) {
        const double l = point.corner[v] * point.term.weight;
        if (!(l > 0)) {
          continue;
        }
        const auto [at, added] = rank.try_emplace(point.term.node[v], system.contactNodes.size());
        if (added) {
          system.contactNodes.push_back({.contact = c, .body = point.term.body});
          coefficients.emplace_back();
          normals.emplace_back();
        }
        corners[v] = at->second;
        ContactNode& node = system.contactNodes[at->second];
        node.area += l;
        node.gap += l * point.gap;
        node.stiffness = std::max(node.stiffness, k);
        node.length = std::max(node.length, point.length);
        auto& row = coefficients[at->second - start];
        for (std::size_t m = 0; m < point.term.node.size(); ++m) {
          row[point.term.node[m]] += l * point.term.shape[m];
        }
        for (std::size_t r = 0; r < 3; ++r) {
          normals[at->second - start][r] += l * point.normal[r];
        }
      }
      system.touching.push_back(point);
      system.touchCorner.push_back(corners);
      system.touchContact.push_back(c);
    }
    for (std::size_t i = start; i < system.contactNodes.size(); ++i) {
      ContactNode& node = system.contactNodes[i];
      node.gap /= node.area;
      node.normal = unit(normals[i - start]);
      for (const auto& [n, value] : coefficients[i - start]) {
        node.nodes.push_back(n);
        node.coefficient.push_back(value);
      }
    }
  }

  std::map<std::size_t, std::vector<Entry>> entries;
  for (std::size_t c = 0; c < constraints.size(); ++c) {
    const Constraint& constraint = constraints[c];
    std::map<std::size_t, Vec3> normals;
    for (const auto& [body, t] : constraint.triangles) {
      const TetMesh& mesh = *bodies[body].mesh;
      const Tri& tri = mesh.boundary[t];
      const Vec3 n = cross(sub(mesh.nodes[tri[1]], mesh.nodes[tri[0]]), sub(mesh.nodes[tri[2]], mesh.nodes[tri[0]]));
      for (const std::uint32_t node : tri) {
        Vec3& sum = normals[system.nodeAt(body, node)];
        for (std::size_t k = 0; k < 3; ++k) {
          sum[k] += n[k];
        }
      }
    }
    for (const auto& [node, normal] : normals) {
      auto& list = entries[node];
      switch (constraint.kind) {
        case Constraint::Kind::Components:
          for (std::size_t k = 0; k < 3; ++k) {
            if (constraint.components[k]) {
              Vec3 axis{};
              axis[k] = 1;
              list.push_back({axis, *constraint.components[k], c, constraint.enforced});
            }
          }
          break;
        case Constraint::Kind::Direction:
          list.push_back({unit(constraint.direction), constraint.value, c, constraint.enforced});
          break;
        case Constraint::Kind::Normal:
          list.push_back({unit(normal), constraint.value, c, constraint.enforced});
          break;
        case Constraint::Kind::Cylindrical: {
          const Vec3 axis = unit(constraint.axisDirection);
          const Vec3 r = sub(system.position(node), constraint.axisPoint);
          const Vec3 radial = sub(r, scaled(axis, dot(r, axis)));
          if (norm(radial) > 1e-9 * (norm(r) + 1)) {
            list.push_back({unit(radial), 0.0, c, constraint.enforced});
          }
          list.push_back({axis, 0.0, c, constraint.enforced});
          break;
        }
      }
      if (list.empty()) {
        entries.erase(node);
      }
    }
  }
  for (const auto& [node, list] : entries) {
    system.holds.emplace(node, holdOf(list, constraints));
  }
  std::vector<char> held(system.nodeCount, 0);
  for (const auto& [node, hold] : system.holds) {
    held[node] = static_cast<char>(hold.turned ? 7 : (hold.held[0] ? 1 : 0) | (hold.held[1] ? 2 : 0) | (hold.held[2] ? 4 : 0));
  }
  system.bond = glue::bond(bodies, system.first, glues, threads, held);
  system.glued = std::move(system.bond.terms);

  system.free = freeOfPieces(system);
  // A piece held through a contact is held only along the contact's normals.
  if (!system.touching.empty()) {
    std::vector<ContactState> states;
    states.reserve(system.touchContact.size());
    for (const std::size_t c : system.touchContact) {
      states.push_back(system.friction[c] > 0 ? ContactState::Sticking : ContactState::Sliding);
    }
    for (FreePiece& piece : freeOfBodies(system, states)) {
      const std::uint32_t b = piece.bodies.front();
      if (std::ranges::none_of(system.free, [&](const FreePiece& known) { return std::ranges::find(known.bodies, b) != known.bodies.end(); })) {
        system.free.push_back(std::move(piece));
      }
    }
  }
  return system;
}

const Mat3* turnedFrame(const System& system, std::size_t node) {
  const auto found = system.holds.find(node);
  return found != system.holds.end() && found->second.turned ? &found->second.frame : nullptr;
}

std::size_t slotOf(const System& system, std::size_t i, std::size_t j) {
  const auto begin = system.neighbours.begin() + static_cast<std::ptrdiff_t>(system.rowStart[i]);
  const auto end = system.neighbours.begin() + static_cast<std::ptrdiff_t>(system.rowStart[i + 1]);
  return static_cast<std::size_t>(std::lower_bound(begin, end, static_cast<std::uint32_t>(j)) - begin);
}

bool tiedComponent(const System& system, std::size_t i, std::size_t r) {
  return system.bond.tied(i) && ((system.bond.ties[system.bond.tieOf[i]].components >> r) & 1U) != 0;
}

// Calls `f(p, a)` for the unknowns global component r of node i is made of: a[s] times component s of
// node p, in the frame of p. A tied component is its masters' at their weights.
template <class F>
void componentsOf(const System& system, std::size_t i, std::size_t r, F&& f) {
  const auto unit = [&](std::size_t p, double w) {
    Vec3 a{};
    if (const Mat3* frame = turnedFrame(system, p); frame != nullptr) {
      a = {w * (*frame)[0][r], w * (*frame)[1][r], w * (*frame)[2][r]};
    } else {
      a[r] = w;
    }
    f(p, a);
  };
  if (!tiedComponent(system, i, r)) {
    unit(i, 1.0);
    return;
  }
  const glue::Tie& tie = system.bond.ties[system.bond.tieOf[i]];
  for (std::size_t k = 0; k < tie.master.size(); ++k) {
    unit(tie.master[k], tie.weight[k]);
  }
}

// Adds G, a 3 x 3 between nodes i and j in the global frame, to `values`: substituted where a component is
// tied (T^T K T, T the ties' weights) and turned into the frames of the nodes it lands on. A tied component
// keeps its own diagonal, uncoupled, so that its row solves to zero. Only the rows n with n % parts == part.
void addBlock(const System& system, std::size_t i, std::size_t j, const Mat3& g, std::vector<double>& values, std::size_t part = 0, std::size_t parts = 1) {
  const auto at = [&](std::size_t p, std::size_t q, std::size_t r, std::size_t c) -> double& {
    const std::size_t degree = system.rowStart[p + 1] - system.rowStart[p];
    return values[9 * system.rowStart[p] + r * 3 * degree + 3 * slotOf(system, p, q) + c];
  };
  for (std::size_t r = 0; r < 3; ++r) {
    componentsOf(system, i, r, [&](std::size_t p, const Vec3& a) {
      if (p % parts != part) {
        return;
      }
      for (std::size_t c = 0; c < 3; ++c) {
        if (g[r][c] == 0) {
          continue;
        }
        componentsOf(system, j, c, [&](std::size_t q, const Vec3& b) {
          const std::size_t degree = system.rowStart[p + 1] - system.rowStart[p];
          const std::size_t base = 9 * system.rowStart[p] + 3 * slotOf(system, p, q);
          for (std::size_t x = 0; x < 3; ++x) {
            for (std::size_t y = 0; y < 3; ++y) {
              values[base + x * 3 * degree + y] += a[x] * g[r][c] * b[y];
            }
          }
        });
      }
    });
  }
  if (i == j && system.bond.tied(i) && i % parts == part) {
    for (std::size_t r = 0; r < 3; ++r) {
      for (std::size_t c = 0; c < 3; ++c) {
        if (tiedComponent(system, i, r) && tiedComponent(system, i, c)) {
          at(i, i, r, c) += g[r][c];
        }
      }
    }
  }
}

// Adds c_a c_b M between the nodes a and b of `term`, M a symmetric 3 x 3 in the global frame.
// Only the rows of nodes n with n % parts == part, as `byOwner` hands them.
void addCoupling(const System& system, std::span<const std::size_t> node, std::span<const double> shape, const Mat3& m, std::vector<double>& stiffness,
                 std::size_t part = 0, std::size_t parts = 1) {
  for (std::size_t a = 0; a < node.size(); ++a) {
    for (std::size_t c = 0; c < node.size(); ++c) {
      const double kac = shape[a] * shape[c];
      if (kac == 0) {
        continue;
      }
      Mat3 g{};
      for (std::size_t r = 0; r < 3; ++r) {
        for (std::size_t q = 0; q < 3; ++q) {
          g[r][q] = kac * m[r][q];
        }
      }
      addBlock(system, node[a], node[c], g, stiffness, part, parts);
    }
  }
}

// f' = T^T f on the global loads: what acts on a tied component goes to its masters.
void foldTies(const System& system, std::vector<double>& force) {
  for (const glue::Tie& tie : system.bond.ties) {
    for (std::size_t r = 0; r < 3; ++r) {
      if (((tie.components >> r) & 1U) == 0) {
        continue;
      }
      for (std::size_t k = 0; k < tie.master.size(); ++k) {
        force[3 * tie.master[k] + r] += tie.weight[k] * force[3 * tie.node + r];
      }
      force[3 * tie.node + r] = 0.0;
    }
  }
}

// u = T u': the tied components, global, from their masters, in the frames of the masters.
void expandTies(const System& system, std::vector<double>& u) {
  for (const glue::Tie& tie : system.bond.ties) {
    for (std::size_t r = 0; r < 3; ++r) {
      if (((tie.components >> r) & 1U) == 0) {
        continue;
      }
      double sum = 0.0;
      componentsOf(system, tie.node, r, [&](std::size_t p, const Vec3& a) { sum += a[0] * u[3 * p] + a[1] * u[3 * p + 1] + a[2] * u[3 * p + 2]; });
      u[3 * tie.node + r] = sum;
    }
  }
}

// The supernodal factor, its size read from the symbolic analysis before any of it is computed: the
// fill of a part's mesh depends on its shape, which no formula in the unknowns alone follows (decision 401).
class Factor : public Eigen::CholmodSupernodalLLT<Eigen::SparseMatrix<double>, Eigen::Lower> {
 public:
  // `MONGE3D_CHOLMOD_ORDER=amd` keeps CHOLMOD to AMD, without its METIS trial, for measurements.
  Factor() {
    if (const char* order = std::getenv("MONGE3D_CHOLMOD_ORDER"); order != nullptr && std::string_view(order) == "amd") {
      cholmod().nmethods = 1;
      cholmod().method[0].ordering = CHOLMOD_AMD;
    }
  }
  // What factoring takes beyond the matrix already copied for it: the factor's values and indices,
  // CHOLMOD's update workspace, its permuted copy of the matrix of `entries`, and a margin.
  [[nodiscard]] double bytes(double entries) const {
    const cholmod_factor* l = m_cholmodFactor;
    if (l == nullptr || l->is_super == 0) {
      return std::numeric_limits<double>::infinity();
    }
    const double made = 8.0 * static_cast<double>(l->xsize) + 4.0 * static_cast<double>(l->ssize) + 8.0 * static_cast<double>(l->maxcsize) + 16.0 * entries;
    const double total = margin * made + 64e6;
    if (std::getenv("MONGE3D_SOLVER_REPORT") != nullptr) {
      std::fprintf(stderr, "factor: %zu unknowns, %.0f entries, L %.3f GB, estimate %.3f GB, free %.3f GB\n", static_cast<std::size_t>(l->n), entries,
                   8e-9 * static_cast<double>(l->xsize), 1e-9 * total, 1e-9 * freeMemory());
    }
    return total;
  }
  [[nodiscard]] bool outOfMemory() { return cholmod().status == CHOLMOD_OUT_OF_MEMORY; }
  // Eigen reports success even where `cholmod_analyze` gave no factor (out of memory, or a factor past
  // the 32-bit indices): factorising then reads a null factor.
  [[nodiscard]] bool analyzed() { return m_cholmodFactor != nullptr && cholmod().status >= CHOLMOD_OK; }
  // The unknown of the input matrix where the factor stopped as not positive definite, if it did.
  [[nodiscard]] std::optional<std::size_t> failedUnknown() const {
    const cholmod_factor* l = m_cholmodFactor;
    if (l == nullptr || l->minor >= l->n || l->Perm == nullptr) {
      return std::nullopt;
    }
    return static_cast<std::size_t>(static_cast<const int*>(l->Perm)[l->minor]);
  }

  static constexpr double margin = 1.25;
};

double solveLimit(const SolveOptions& options) { return roomLeft(options); }

std::string tooLarge(std::size_t unknowns, double bytes) {
  return "solving the " + std::to_string(unknowns) + " unknowns of this mesh would take about " + gigabytes(bytes) + ", more than this computer allows: mesh it coarser";
}

bool solverReport() { return std::getenv("MONGE3D_SOLVER_REPORT") != nullptr; }

// The body whose node carries unknown `dof` of the full numbering.
std::string bodyAt(const System& system, std::size_t dof) {
  const std::size_t node = dof / 3;
  const auto body = static_cast<std::size_t>(std::upper_bound(system.first.begin(), system.first.end(), node) - system.first.begin() - 1);
  return body < system.bodies->size() ? (*system.bodies)[body].name : std::string();
}

std::string notFactored(const System& system, std::optional<std::size_t> dof) {
  const std::string body = dof ? bodyAt(system, *dof) : std::string();
  return body.empty() ? "the stiffness of the model cannot be factored: a part of it is not held, or an element is degenerate"
                      : "the stiffness of the model cannot be factored near " + body + ": a part of it is not held enough, or an element is degenerate";
}

// How the stiffness is solved iteratively. `MONGE3D_ITERATIVE`, comma-separated (`gauss_seidel`,
// `spai0`, `jacobi`, `ilu0`; `cg`, `bicgstab`; `block=3`; `eps=0.08`; `max=5000`; `patience=50`), replaces
// it for measurements. Gauss-Seidel, whose forward and backward sweeps keep the preconditioner symmetric as
// CG needs; ILU(0) does not, and made CG diverge on a glued part (decision 401). Aggregates of whole nodes
// with every connection strong (decision 383).
struct IterativeSetup {
  std::string relaxation = "gauss_seidel";
  std::string krylov = "cg";
  unsigned blockSize = 3;
  double epsStrong = 0.0;
  std::size_t maxIterations = 5000;
  std::size_t patience = 50;
};

IterativeSetup iterativeSetup() {
  IterativeSetup setup;
  const char* given = std::getenv("MONGE3D_ITERATIVE");
  std::istringstream items(given != nullptr ? given : "");
  for (std::string item; std::getline(items, item, ',');) {
    if (item.starts_with("block=")) {
      setup.blockSize = static_cast<unsigned>(std::max(1L, std::strtol(item.c_str() + 6, nullptr, 10)));
    } else if (item.starts_with("max=")) {
      setup.maxIterations = static_cast<std::size_t>(std::max(1L, std::strtol(item.c_str() + 4, nullptr, 10)));
    } else if (item.starts_with("patience=")) {
      setup.patience = static_cast<std::size_t>(std::max(0L, std::strtol(item.c_str() + 9, nullptr, 10)));
    } else if (item.starts_with("eps=")) {
      setup.epsStrong = std::strtod(item.c_str() + 4, nullptr);
    } else if (item == "cg" || item == "bicgstab") {
      setup.krylov = item;
    } else if (!item.empty()) {
      setup.relaxation = item;
    }
  }
  return setup;
}

using IterativeBackend = amgcl::backend::builtin<double, int, std::ptrdiff_t>;

template <template <class> class Relaxation, class Krylov>
std::pair<std::size_t, double> iterateWith(const IterativeSetup& setup, std::size_t n, const std::ptrdiff_t* ptr, const int* col, const double* val,
                                           std::vector<double> modes, const std::vector<double>& rhs, std::vector<double>& x,
                                           const SolveOptions& options, std::exception_ptr& stop) {
  using Solver = amgcl::make_solver<amgcl::amg<IterativeBackend, amgcl::coarsening::smoothed_aggregation, Relaxation>, Krylov>;
  typename Solver::params prm;
  prm.solver.tol = 1e-8;
  prm.solver.maxiter = setup.maxIterations;
  // Aggregates of whole nodes, each given the six rigid motions, near the null space of elasticity.
  prm.precond.coarsening.aggr.block_size = setup.blockSize;
  prm.precond.coarsening.aggr.eps_strong = static_cast<float>(setup.epsStrong);
  prm.precond.coarsening.nullspace.cols = 6;
  prm.precond.coarsening.nullspace.B = std::move(modes);
  // Handed to the solver without a copy: 32-bit columns beside the assembled values. The rigid-body
  // coarsening works on scalar rows; a matrix of 3 x 3 blocks would be unblocked into a scalar copy.
  const Solver solver(amgcl::adapter::zero_copy_direct(n, ptr, col, val), prm);
  if (solverReport()) {
    std::fprintf(stderr, "iterative: %zu unknowns, %td entries, hierarchy %.3f GB, free %.3f GB\n", n, ptr[n], 1e-9 * static_cast<double>(solver.bytes()), 1e-9 * freeMemory());
  }
  const auto [iterations, error] = watchedSolve(solver, rhs, x, options, prm.solver.maxiter, stop, setup.patience);
  return {iterations, error};
}

template <template <class> class Relaxation>
std::pair<std::size_t, double> iterateBy(const IterativeSetup& setup, std::size_t n, const std::ptrdiff_t* ptr, const int* col, const double* val,
                                         std::vector<double> modes, const std::vector<double>& rhs, std::vector<double>& x,
                                           const SolveOptions& options, std::exception_ptr& stop) {
  if (setup.krylov == "bicgstab") {
    return iterateWith<Relaxation, amgcl::solver::bicgstab<IterativeBackend>>(setup, n, ptr, col, val, std::move(modes), rhs, x, options, stop);
  }
  return iterateWith<Relaxation, amgcl::solver::cg<IterativeBackend>>(setup, n, ptr, col, val, std::move(modes), rhs, x, options, stop);
}

std::pair<std::size_t, double> iterate(const IterativeSetup& setup, std::size_t n, const std::ptrdiff_t* ptr, const int* col, const double* val,
                                       std::vector<double> modes, const std::vector<double>& rhs, std::vector<double>& x,
                                           const SolveOptions& options, std::exception_ptr& stop) {
  if (setup.relaxation == "gauss_seidel") {
    return iterateBy<amgcl::relaxation::gauss_seidel>(setup, n, ptr, col, val, std::move(modes), rhs, x, options, stop);
  }
  if (setup.relaxation == "jacobi") {
    return iterateBy<amgcl::relaxation::damped_jacobi>(setup, n, ptr, col, val, std::move(modes), rhs, x, options, stop);
  }
  if (setup.relaxation == "ilu0") {
    return iterateBy<amgcl::relaxation::ilu0>(setup, n, ptr, col, val, std::move(modes), rhs, x, options, stop);
  }
  return iterateBy<amgcl::relaxation::spai0>(setup, n, ptr, col, val, std::move(modes), rhs, x, options, stop);
}

// The glue's stiffness, w E c_a c_b I between nodes a and b.
void addGlue(System& system, std::size_t threads) {
  const std::vector<Body>& bodies = *system.bodies;
  byOwner(threads, [&](std::size_t part, std::size_t parts) {
    for (const glue::Term& term : system.glued) {
      const double k = term.weight * glue::modulusOf(bodies[term.body].material.youngsModulus, bodies[term.other].material.youngsModulus);
      addCoupling(system, term.node, term.shape, Mat3{{{k, 0, 0}, {0, k, 0}, {0, 0, k}}}, system.stiffness, part, parts);
    }
  });
}

// Assembles the stiffness, the weight under `gravity` and, when `withMass`, the consistent mass.
void assemble(System& system, const Vec3& gravity, bool withMass, const SolveOptions& options) {
  const std::vector<Body>& bodies = *system.bodies;
  const std::size_t nodeCount = system.nodeCount;
  const std::size_t dofs = 3 * nodeCount;
  std::vector<std::size_t> tetFirst(bodies.size() + 1, 0);
  for (std::size_t b = 0; b < bodies.size(); ++b) {
    tetFirst[b + 1] = tetFirst[b] + bodies[b].mesh->tets.size();
  }
  const std::size_t elementTotal = tetFirst.back();
  {
    // The pattern row by row from the elements and glue terms at each node, on the solver threads.
    std::vector<std::size_t> elementStart(nodeCount + 1, 0);
    std::vector<std::size_t> termStart(nodeCount + 1, 0);
    for (std::size_t b = 0; b < bodies.size(); ++b) {
      for (const Tet& tet : bodies[b].mesh->tets) {
        for (const std::uint32_t i : tet) {
          ++elementStart[system.nodeAt(static_cast<std::uint32_t>(b), i) + 1];
        }
      }
    }
    // Glue terms first, then the points of contact, which couple the same nodes at each contact solve.
    const std::size_t termCount = system.glued.size() + system.touching.size();
    const auto termNodes = [&](std::size_t t) -> const std::array<std::size_t, 12>& {
      return t < system.glued.size() ? system.glued[t].node : system.touching[t - system.glued.size()].term.node;
    };
    for (std::size_t t = 0; t < termCount; ++t) {
      for (const std::size_t i : termNodes(t)) {
        ++termStart[i + 1];
      }
    }
    for (std::size_t n = 0; n < nodeCount; ++n) {
      elementStart[n + 1] += elementStart[n];
      termStart[n + 1] += termStart[n];
    }
    std::vector<std::uint32_t> elementsAt(elementStart.back());
    std::vector<std::uint32_t> termsAt(termStart.back());
    {
      std::vector<std::size_t> cursor(elementStart.begin(), elementStart.end() - 1);
      for (std::size_t b = 0; b < bodies.size(); ++b) {
        const auto& tets = bodies[b].mesh->tets;
        for (std::size_t t = 0; t < tets.size(); ++t) {
          for (const std::uint32_t i : tets[t]) {
            elementsAt[cursor[system.nodeAt(static_cast<std::uint32_t>(b), i)]++] = static_cast<std::uint32_t>(tetFirst[b] + t);
          }
        }
      }
      cursor.assign(termStart.begin(), termStart.end() - 1);
      for (std::size_t t = 0; t < termCount; ++t) {
        for (const std::size_t i : termNodes(t)) {
          termsAt[cursor[i]++] = static_cast<std::uint32_t>(t);
        }
      }
    }
    const glue::Bond& bond = system.bond;
    // The nodes of the elements and terms at node i, before substitution.
    // The contact nodes couple all the motions their gap is made of.
    std::vector<std::size_t> contactStart(nodeCount + 1, 0);
    for (const ContactNode& node : system.contactNodes) {
      for (const std::size_t i : node.nodes) {
        ++contactStart[i + 1];
      }
    }
    for (std::size_t n = 0; n < nodeCount; ++n) {
      contactStart[n + 1] += contactStart[n];
    }
    std::vector<std::uint32_t> contactAt(contactStart.back());
    {
      std::vector<std::size_t> cursor(contactStart.begin(), contactStart.end() - 1);
      for (std::size_t c = 0; c < system.contactNodes.size(); ++c) {
        for (const std::size_t i : system.contactNodes[c].nodes) {
          contactAt[cursor[i]++] = static_cast<std::uint32_t>(c);
        }
      }
    }
    const auto touched = [&](std::size_t i, std::vector<std::uint32_t>& out) {
      out.clear();
      for (std::size_t k = elementStart[i]; k < elementStart[i + 1]; ++k) {
        const std::size_t e = elementsAt[k];
        const auto b = static_cast<std::size_t>(std::upper_bound(tetFirst.begin(), tetFirst.end(), e) - tetFirst.begin() - 1);
        for (const std::uint32_t j : bodies[b].mesh->tets[e - tetFirst[b]]) {
          out.push_back(static_cast<std::uint32_t>(system.nodeAt(static_cast<std::uint32_t>(b), j)));
        }
      }
      for (std::size_t k = contactStart[i]; k < contactStart[i + 1]; ++k) {
        for (const std::size_t j : system.contactNodes[contactAt[k]].nodes) {
          out.push_back(static_cast<std::uint32_t>(j));
        }
      }
      for (std::size_t k = termStart[i]; k < termStart[i + 1]; ++k) {
        for (const std::size_t j : termNodes(termsAt[k])) {
          out.push_back(static_cast<std::uint32_t>(j));
        }
      }
    };
    // After substitution: a wholly tied row keeps its diagonal alone; a master's row takes the rows of the
    // nodes tied to it, and every tied column is replaced by its masters.
    const auto gather = [&](std::size_t i, std::vector<std::uint32_t>& out) {
      out.clear();
      if (bond.whole(i)) {
        out.push_back(static_cast<std::uint32_t>(i));
        return;
      }
      std::vector<std::uint32_t> near;
      const auto take = [&](std::size_t row) {
        touched(row, near);
        for (const std::uint32_t j : near) {
          bond.through(j, [&](std::size_t q, double /*w*/) { out.push_back(static_cast<std::uint32_t>(q)); });
        }
      };
      take(i);
      for (std::size_t k = bond.carriedStart[i]; k < bond.carriedStart[i + 1]; ++k) {
        take(bond.ties[bond.carried[k]].node);
      }
      std::ranges::sort(out);
      out.erase(std::unique(out.begin(), out.end()), out.end());
    };
    system.rowStart.assign(nodeCount + 1, 0);
    parallelRanges(nodeCount, options.threads, 1024, [&](std::size_t from, std::size_t to) {
      std::vector<std::uint32_t> row;
      for (std::size_t i = from; i < to; ++i) {
        gather(i, row);
        system.rowStart[i + 1] = row.size();
      }
    });
    for (std::size_t n = 0; n < nodeCount; ++n) {
      system.rowStart[n + 1] += system.rowStart[n];
    }
    system.neighbours.resize(system.rowStart.back());
    parallelRanges(nodeCount, options.threads, 1024, [&](std::size_t from, std::size_t to) {
      std::vector<std::uint32_t> row;
      for (std::size_t i = from; i < to; ++i) {
        gather(i, row);
        std::ranges::copy(row, system.neighbours.begin() + static_cast<std::ptrdiff_t>(system.rowStart[i]));
      }
    });
  }
  const auto& rowStart = system.rowStart;
  const auto& neighbours = system.neighbours;
  // Row 3i + a holds 3 entries for each neighbour of node i.
  system.ptr.assign(dofs + 1, 0);
  for (std::size_t i = 0; i < nodeCount; ++i) {
    const std::size_t degree = rowStart[i + 1] - rowStart[i];
    for (std::size_t a = 0; a < 3; ++a) {
      system.ptr[3 * i + a + 1] = static_cast<std::ptrdiff_t>(9 * rowStart[i] + (a + 1) * 3 * degree);
    }
  }
  {
    // Refused before the matrices are made, rather than killed for memory while they are filled.
    const double entries = 9.0 * static_cast<double>(neighbours.size());
    const double least = leastSolveBytes(entries, static_cast<double>(dofs), withMass, !system.touching.empty());
    const double room = solveLimit(options);
    if (solverReport()) {
      std::fprintf(stderr, "assembly: %zu unknowns, %.0f entries, at least %.3f GB, free %.3f GB\n", dofs, entries, 1e-9 * least, 1e-9 * room);
    }
    if (least > room) {
      throw std::runtime_error(tooLarge(dofs, least));
    }
  }
  system.stiffness.assign(9 * neighbours.size(), 0.0);
  if (withMass) {
    system.mass.assign(9 * neighbours.size(), 0.0);
  }
  system.force.assign(dofs, 0.0);
  const auto slot = [&](std::size_t i, std::size_t j) {
    const auto begin = neighbours.begin() + static_cast<std::ptrdiff_t>(rowStart[i]);
    const auto end = neighbours.begin() + static_cast<std::ptrdiff_t>(rowStart[i + 1]);
    return static_cast<std::size_t>(std::lower_bound(begin, end, static_cast<std::uint32_t>(j)) - begin);
  };

  std::size_t elementsDone = 0;
  struct ElementMatrix {
    std::array<double, 900> k;
    // The mass is one scalar on the three components alike: a 10 x 10 block.
    std::array<double, 100> m;
    std::array<double, 30> f;
    // Where node c of the element stands in the row of node a.
    std::array<std::uint32_t, 100> at;
    double mass;
    std::string failure;
    // A node is tied: the element is scattered through `addBlock`, unturned.
    bool tied;
  };
  std::vector<ElementMatrix> buffer(chunk);
  for (std::size_t b = 0; b < bodies.size(); ++b) {
    const TetMesh& mesh = *bodies[b].mesh;
    const Material& m = bodies[b].material;
    const double lambda = m.youngsModulus * m.poissonRatio / ((1 + m.poissonRatio) * (1 - 2 * m.poissonRatio));
    const double mu = m.youngsModulus / (2 * (1 + m.poissonRatio));
    const std::vector<double>* temperature = bodies[b].temperature;
    // The isotropic thermal stress per kelvin, (3 lambda + 2 mu) alpha.
    const double thermalModulus = (3 * lambda + 2 * mu) * m.expansion;
    const auto global = [&](std::uint32_t node) { return system.nodeAt(static_cast<std::uint32_t>(b), node); };
    for (std::size_t from = 0; from < mesh.tets.size(); from += chunk) {
      if (options.poll) {
        options.poll();
      }
      if (options.progress) {
        options.progress("assembling", elementsDone, elementTotal);
      }
      const std::size_t count = std::min(chunk, mesh.tets.size() - from);
      parallelFor(count, options.threads, [&](std::size_t k) {
        const Tet& tet = mesh.tets[from + k];
        ElementMatrix& out = buffer[k];
        out.k.fill(0.0);
        out.m.fill(0.0);
        out.f.fill(0.0);
        out.mass = 0.0;
        out.failure.clear();
        out.tied = std::ranges::any_of(tet, [&](std::uint32_t node) { return system.bond.tied(global(node)); });
        for (std::size_t a = 0; a < 10 && !out.tied; ++a) {
          for (std::size_t c = 0; c < 10; ++c) {
            out.at[10 * a + c] = static_cast<std::uint32_t>(slot(global(tet[a]), global(tet[c])));
          }
        }
        std::array<Vec3, 10> x{};
        for (std::size_t a = 0; a < 10; ++a) {
          x[a] = mesh.nodes[tet[a]];
        }
        for (const auto& l : stiffnessRule) {
          std::array<double, 10> n{};
          std::array<Vec3, 10> d{};
          std::array<Vec3, 10> g{};
          shapes(l, n, d);
          const double det = gradients(x, d, g);
          if (!(det > 0)) {
            out.failure = "an element of " + bodies[b].name + " is folded";
            return;
          }
          const double w = det / 24;
          double thermalStress = 0.0;
          if (temperature != nullptr) {
            for (std::size_t c = 0; c < 10; ++c) {
              thermalStress += n[c] * ((*temperature)[tet[c]] - bodies[b].referenceTemperature);
            }
            thermalStress *= thermalModulus;
          }
          for (std::size_t a = 0; a < 10; ++a) {
            for (std::size_t c = 0; c < 10; ++c) {
              const double gg = dot(g[a], g[c]);
              for (std::size_t i = 0; i < 3; ++i) {
                for (std::size_t j = 0; j < 3; ++j) {
                  out.k[(3 * a + i) * 30 + 3 * c + j] += w * (lambda * g[a][i] * g[c][j] + mu * g[a][j] * g[c][i] + (i == j ? mu * gg : 0.0));
                }
              }
            }
            for (std::size_t i = 0; i < 3; ++i) {
              out.f[3 * a + i] += w * (n[a] * m.density * gravity[i] + thermalStress * g[a][i]);
            }
          }
        }
        if (withMass) {
          for (const TetPoint& p : massRule) {
            std::array<double, 10> n{};
            std::array<Vec3, 10> d{};
            std::array<Vec3, 10> g{};
            shapes(p.l, n, d);
            const double det = gradients(x, d, g);
            if (!(det > 0)) {
              out.failure = "an element of " + bodies[b].name + " is folded";
              return;
            }
            // The reference tetrahedron has a volume of 1/6.
            const double w = p.w * det / 6 * m.density;
            out.mass += w;
            for (std::size_t a = 0; a < 10; ++a) {
              for (std::size_t c = 0; c < 10; ++c) {
                out.m[a * 10 + c] += w * n[a] * n[c];
              }
            }
          }
        }
        // Turned into the frames of the nodes held along other directions than the axes: K' = T^T K T.
        for (std::size_t a = 0; a < 10 && !out.tied; ++a) {
          const Mat3* r = turnedFrame(system, global(tet[a]));
          if (r == nullptr) {
            continue;
          }
          for (std::size_t col = 0; col < 30; ++col) {
            const Vec3 t = turned(*r, {out.k[(3 * a) * 30 + col], out.k[(3 * a + 1) * 30 + col], out.k[(3 * a + 2) * 30 + col]});
            for (std::size_t i = 0; i < 3; ++i) {
              out.k[(3 * a + i) * 30 + col] = t[i];
            }
          }
          for (std::size_t row = 0; row < 30; ++row) {
            const Vec3 t = turned(*r, {out.k[row * 30 + 3 * a], out.k[row * 30 + 3 * a + 1], out.k[row * 30 + 3 * a + 2]});
            for (std::size_t i = 0; i < 3; ++i) {
              out.k[row * 30 + 3 * a + i] = t[i];
            }
          }
        }
      });
      for (std::size_t k = 0; k < count; ++k) {
        if (!buffer[k].failure.empty()) {
          throw std::runtime_error(buffer[k].failure + ": mesh it again, finer");
        }
        system.totalMass += buffer[k].mass;
      }
      byOwner(options.threads, [&](std::size_t part, std::size_t parts) {
        static constexpr Mat3 identity{{{1, 0, 0}, {0, 1, 0}, {0, 0, 1}}};
        for (std::size_t k = 0; k < count; ++k) {
          const Tet& tet = mesh.tets[from + k];
          const ElementMatrix& element = buffer[k];
          if (element.tied) {
            for (std::size_t a = 0; a < 10; ++a) {
              const std::size_t i = global(tet[a]);
              for (std::size_t c = 0; c < 10; ++c) {
                Mat3 g{};
                for (std::size_t r = 0; r < 3; ++r) {
                  for (std::size_t q = 0; q < 3; ++q) {
                    g[r][q] = element.k[(3 * a + r) * 30 + 3 * c + q];
                  }
                }
                addBlock(system, i, global(tet[c]), g, system.stiffness, part, parts);
                if (withMass) {
                  const double mac = element.m[a * 10 + c];
                  addBlock(system, i, global(tet[c]), Mat3{{{mac, 0, 0}, {0, mac, 0}, {0, 0, mac}}}, system.mass, part, parts);
                }
              }
              if (i % parts == part) {
                for (std::size_t r = 0; r < 3; ++r) {
                  system.force[3 * i + r] += element.f[3 * a + r];
                }
              }
            }
            continue;
          }
          for (std::size_t a = 0; a < 10; ++a) {
            const std::size_t i = global(tet[a]);
            if (i % parts != part) {
              continue;
            }
            const Mat3* frameI = withMass ? turnedFrame(system, i) : nullptr;
            const std::size_t degree = rowStart[i + 1] - rowStart[i];
            for (std::size_t c = 0; c < 10; ++c) {
              const std::size_t s = element.at[10 * a + c];
              for (std::size_t r = 0; r < 3; ++r) {
                const std::size_t base = 9 * rowStart[i] + r * 3 * degree + 3 * s;
                for (std::size_t q = 0; q < 3; ++q) {
                  system.stiffness[base + q] += element.k[(3 * a + r) * 30 + 3 * c + q];
                }
              }
              if (!withMass) {
                continue;
              }
              // The identity block m_ac I turned into the frames of both nodes: m_ac R_a R_c^T.
              const Mat3* frameJ = turnedFrame(system, global(tet[c]));
              const Mat3& ra = frameI != nullptr ? *frameI : identity;
              const Mat3& rc = frameJ != nullptr ? *frameJ : identity;
              const double mac = element.m[a * 10 + c];
              for (std::size_t r = 0; r < 3; ++r) {
                const std::size_t base = 9 * rowStart[i] + r * 3 * degree + 3 * s;
                for (std::size_t q = 0; q < 3; ++q) {
                  system.mass[base + q] += mac * dot(ra[r], rc[q]);
                }
              }
            }
            for (std::size_t r = 0; r < 3; ++r) {
              system.force[3 * i + r] += element.f[3 * a + r];
            }
          }
        }
      });
      elementsDone += count;
    }
  }
  addGlue(system, options.threads);
}

// A reproducible start for the iteration, so that two solves of one model give the same modes.
Eigen::VectorXd startVector(Eigen::Index n, std::uint64_t& state) {
  Eigen::VectorXd v(n);
  for (Eigen::Index i = 0; i < n; ++i) {
    state = state * 6364136223846793005ULL + 1442695040888963407ULL;
    v[i] = static_cast<double>(state >> 11U) * 0x1.0p-53 - 0.5;
  }
  return v;
}

struct Ritz {
  // Largest first.
  Eigen::VectorXd values;
  Eigen::MatrixXd vectors;
  std::size_t applications = 0;
};

// The columns `from` to `to` (excluded) of `basis` made orthonormal in the inner product of `mass`,
// against the columns before `from` and each other, twice classical Gram-Schmidt. A column that
// vanishes, the Krylov space having closed, is replaced by a fresh direction. `massBasis` is M basis.
void orthonormalise(Eigen::MatrixXd& basis, Eigen::MatrixXd& massBasis, const Eigen::SparseMatrix<double>& mass, Eigen::Index from, Eigen::Index to, std::uint64_t& seed,
                    Eigen::MatrixXd* coefficients = nullptr, Eigen::Index source = 0) {
  for (Eigen::Index c = from; c < to; ++c) {
    Eigen::VectorXd w = basis.col(c);
    const double before = std::sqrt(std::max(w.dot(mass * w), 0.0));
    Eigen::VectorXd sum = Eigen::VectorXd::Zero(c);
    for (int pass = 0; pass < 2; ++pass) {
      const Eigen::VectorXd projection = massBasis.leftCols(c).transpose() * w;
      w.noalias() -= basis.leftCols(c) * projection;
      sum += projection;
    }
    Eigen::VectorXd z = mass * w;
    double size = std::sqrt(std::max(w.dot(z), 0.0));
    if (coefficients != nullptr) {
      coefficients->col(source + c - from).head(c) = sum;
    }
    if (!(size > 1e-10 * before)) {
      size = 0.0;
      for (int attempt = 0; attempt < 3 && !(size > 0.5); ++attempt) {
        w = startVector(basis.rows(), seed);
        w /= std::sqrt(w.dot(mass * w));
        for (int pass = 0; pass < 2; ++pass) {
          w.noalias() -= basis.leftCols(c) * (massBasis.leftCols(c).transpose() * w);
        }
        z = mass * w;
        size = std::sqrt(std::max(w.dot(z), 0.0));
      }
      if (coefficients != nullptr) {
        (*coefficients)(c, source + c - from) = 0.0;
      }
    } else if (coefficients != nullptr) {
      (*coefficients)(c, source + c - from) = size;
    }
    basis.col(c) = w / size;
    massBasis.col(c) = z / size;
  }
}

// The `wanted` largest eigenvalues of `apply`, an operator self-adjoint in the inner product of `mass`,
// and their vectors, normalised in it. Block Lanczos of `block` vectors, so that an eigenvalue repeated
// up to `block` times (the rigid modes of a free part, the bending pairs of a symmetric section) is
// found as many times, which a single Krylov sequence cannot do. Full reorthogonalisation, and thick
// restarts: the projection is kept whole, so a restart replaces the basis by the Ritz vectors kept and
// the last block. `apply` is handed M v and gives Op v. Needs `rows > m + block`.
Ritz largestEigenpairs(const std::function<void(const Eigen::Ref<const Eigen::VectorXd>&, Eigen::VectorXd&)>& apply, const Eigen::SparseMatrix<double>& mass,
                       Eigen::Index wanted, Eigen::Index block, Eigen::Index m, const std::function<void()>& poll) {
  const Eigen::Index n = mass.rows();
  const Eigen::Index p = block;
  constexpr double tolerance = 1e-8;
  constexpr int cycles = 300;
  Eigen::MatrixXd basis(n, m + p);
  Eigen::MatrixXd massBasis(n, m + p);
  // Column j: the coefficients of Op v_j on the basis, down to the new vector it gave, v_(j + p).
  Eigen::MatrixXd h = Eigen::MatrixXd::Zero(m + p, m);
  std::uint64_t seed = 0x9e3779b97f4a7c15ULL;
  for (Eigen::Index c = 0; c < p; ++c) {
    basis.col(c) = startVector(n, seed);
  }
  orthonormalise(basis, massBasis, mass, 0, p, seed);
  Ritz out;
  Eigen::Index kept = 0;
  Eigen::VectorXd w;
  for (int cycle = 0; cycle < cycles; ++cycle) {
    for (Eigen::Index j = kept; j < m; ++j) {
      poll();
      apply(massBasis.col(j), w);
      ++out.applications;
      basis.col(j + p) = w;
      orthonormalise(basis, massBasis, mass, j + p, j + p + 1, seed, &h, j);
    }
    const Eigen::MatrixXd t = 0.5 * (h.topRows(m) + h.topRows(m).transpose());
    const Eigen::SelfAdjointEigenSolver<Eigen::MatrixXd> eigen(t);
    if (eigen.info() != Eigen::Success) {
      throw std::runtime_error("the eigenvalues of the reduced problem could not be found");
    }
    const Eigen::VectorXd& theta = eigen.eigenvalues();
    const Eigen::MatrixXd& s = eigen.eigenvectors();
    // Op y - theta y = sum over the last block of (h s) v: its norm, the basis being orthonormal.
    const Eigen::MatrixXd residual = h.bottomRows(p) * s;
    bool converged = true;
    for (Eigen::Index i = 0; i < wanted; ++i) {
      const Eigen::Index k = m - 1 - i;
      converged = converged && residual.col(k).norm() <= tolerance * std::abs(theta[k]);
    }
    if (converged) {
      out.values.resize(wanted);
      Eigen::MatrixXd chosen(m, wanted);
      for (Eigen::Index i = 0; i < wanted; ++i) {
        out.values[i] = theta[m - 1 - i];
        chosen.col(i) = s.col(m - 1 - i);
      }
      out.vectors = basis.leftCols(m) * chosen;
      return out;
    }
    const Eigen::Index keep = std::min(m - p, wanted + (m - wanted) / 2);
    const Eigen::MatrixXd ritz = s.rightCols(keep);
    // In place by slices of rows, so that a restart takes no second basis: the Ritz vectors of a slice
    // are worked out before it is overwritten, and the last block (columns m on) lands in columns keep
    // on, which `keep + p <= m` keeps clear of it.
    constexpr Eigen::Index slice = 4096;
    for (Eigen::Index row = 0; row < n; row += slice) {
      const Eigen::Index rows = std::min(slice, n - row);
      for (Eigen::MatrixXd* matrix : {&basis, &massBasis}) {
        const Eigen::MatrixXd vectors = matrix->block(row, 0, rows, m) * ritz;
        matrix->block(row, keep, rows, p) = matrix->block(row, m, rows, p);
        matrix->block(row, 0, rows, keep) = vectors;
      }
    }
    h.setZero();
    for (Eigen::Index i = 0; i < keep; ++i) {
      h(i, i) = theta[m - keep + i];
      h.col(i).segment(keep, p) = residual.col(m - keep + i);
    }
    kept = keep;
  }
  throw std::runtime_error("the modes did not converge after " + std::to_string(out.applications) + " iterations");
}

}  // namespace

ModalResults modes(const std::vector<Body>& bodies, const std::vector<Constraint>& constraints, const ModalRequest& request, const SolveOptions& options,
                   const std::vector<Glue>& glues) {
  const auto report = [&](const char* stage, std::size_t done, std::size_t total) {
    if (options.progress) {
      options.progress(stage, done, total);
    }
  };
  const std::function<void()> poll = [&] {
    if (options.poll) {
      options.poll();
    }
  };
  if (request.count == 0) {
    throw std::runtime_error("a modal study asks for one mode at least");
  }
  for (const Body& body : bodies) {
    if (!(body.material.density > 0)) {
      throw std::runtime_error("the material of " + body.name + " has no density: give it one to find the modes");
    }
  }
  report("checking", 0, 0);
  System system = heldSystem(bodies, constraints, glues, options.threads);
  assemble(system, Vec3{}, true, options);
  ModalResults results;
  results.freeMotions.assign(bodies.size(), {});
  results.mass = system.totalMass;
  std::size_t rigid = 0;
  for (const FreePiece& piece : system.free) {
    auto& motions = results.freeMotions[piece.bodies.front()];
    motions.insert(motions.end(), piece.motions.begin(), piece.motions.end());
    rigid += piece.motions.size();
  }

  const std::size_t dofs = 3 * system.nodeCount;
  std::vector<std::ptrdiff_t> reduced(dofs, -1);
  std::size_t unknowns = 0;
  for (std::size_t i = 0; i < system.nodeCount; ++i) {
    const auto found = system.holds.find(i);
    for (std::size_t r = 0; r < 3; ++r) {
      if ((found == system.holds.end() || !found->second.held[r]) && !tiedComponent(system, i, r)) {
        reduced[3 * i + r] = static_cast<std::ptrdiff_t>(unknowns++);
      }
    }
  }
  if (unknowns == 0) {
    throw std::runtime_error("every node of the model is held: it has no mode");
  }
  results.unknowns = unknowns;
  std::vector<int> outer(unknowns + 1, 0);
  std::vector<int> inner;
  std::vector<double> kValues;
  std::vector<double> mValues;
  // Reserved: grown by doubling, the three would pass the 28 bytes an entry the assembly checked.
  const auto entries = static_cast<std::size_t>(system.ptr[dofs]);
  inner.reserve(entries);
  kValues.reserve(entries);
  mValues.reserve(entries);
  for (std::size_t d = 0; d < dofs; ++d) {
    if (reduced[d] < 0) {
      continue;
    }
    for (auto e = system.ptr[d]; e < system.ptr[d + 1]; ++e) {
      const auto e1 = static_cast<std::size_t>(e);
      const std::size_t col = system.column(d, e1);
      if (reduced[col] >= 0) {
        inner.push_back(static_cast<int>(reduced[col]));
        kValues.push_back(system.stiffness[e1]);
        mValues.push_back(system.mass[e1]);
      }
    }
    outer[static_cast<std::size_t>(reduced[d]) + 1] = static_cast<int>(inner.size());
  }
  std::vector<double>().swap(system.stiffness);
  std::vector<double>().swap(system.mass);
  const auto n = static_cast<Eigen::Index>(unknowns);
  const auto nonZeros = static_cast<Eigen::Index>(inner.size());
  // Symmetric: the rows read as columns give the same matrices.
  const Eigen::SparseMatrix<double> k = Eigen::Map<const Eigen::SparseMatrix<double, Eigen::RowMajor, int>>(n, n, nonZeros, outer.data(), inner.data(), kValues.data());
  std::vector<double>().swap(kValues);
  const Eigen::SparseMatrix<double> m = Eigen::Map<const Eigen::SparseMatrix<double, Eigen::RowMajor, int>>(n, n, nonZeros, outer.data(), inner.data(), mValues.data());
  std::vector<double>().swap(mValues);
  std::vector<int>().swap(inner);
  std::vector<int>().swap(outer);

  // Held, K is positive definite and factored as it is. Free, K - shift M is, for a shift below 0; it is
  // taken well under the lowest elastic eigenvalue a body of its size and material can have, which keeps
  // the rigid modes apart from the elastic ones without making the factor much worse conditioned.
  if (rigid > 0) {
    double lowest = std::numeric_limits<double>::max();
    for (const Body& body : bodies) {
      Vec3 low = body.mesh->nodes.front();
      Vec3 high = low;
      for (const Vec3& p : body.mesh->nodes) {
        for (std::size_t c = 0; c < 3; ++c) {
          low[c] = std::min(low[c], p[c]);
          high[c] = std::max(high[c], p[c]);
        }
      }
      const double size = norm(sub(high, low));
      lowest = std::min(lowest, body.material.youngsModulus / (body.material.density * size * size));
    }
    results.shift = -1e-4 * lowest;
  }

  const std::size_t limit = std::min(unknowns, std::max<std::size_t>(request.limit, 1));
  std::size_t asked = std::min(request.count, limit);
  // As many vectors a block as the rigid modes, which share one eigenvalue, and three at least for the
  // pairs and triples of symmetric parts.
  const Eigen::Index block = std::clamp<Eigen::Index>(static_cast<Eigen::Index>(rigid), 3, 64);
  const auto dense = [&](std::size_t wanted) {
    return n <= std::max(static_cast<Eigen::Index>(options.denseLimit), 3 * (static_cast<Eigen::Index>(wanted) + block));
  };
  const auto basisSize = [&](std::size_t wanted) {
    const auto w = static_cast<Eigen::Index>(wanted);
    return std::min(n - block - 1, std::max(2 * w + block, w + 20 + block));
  };
  const auto basisBytes = [&](std::size_t wanted) {
    if (dense(wanted)) {
      return 8.0 * 4.0 * static_cast<double>(n) * static_cast<double>(n);
    }
    // The basis and its product by M, then the vectors found, twice while they are sorted.
    return 8.0 * static_cast<double>(n) * static_cast<double>(2 * (basisSize(wanted) + block) + 2 * static_cast<Eigen::Index>(wanted));
  };
  // The factor's size from CHOLMOD's symbolic analysis, as for statics (decision 418): 64 n^(4/3) had
  // modal refused at 7 to 10 GB where the static factor of the same mesh took 4.4 to 5.6 GB in all.
  Factor factor;
  Eigen::SparseMatrix<double> shiftedLower;
  if (results.shift != 0.0) {
    shiftedLower = (k - results.shift * m).triangularView<Eigen::Lower>();
  }
  const Eigen::SparseMatrix<double>& operatorMatrix = results.shift == 0.0 ? k : shiftedLower;
  const auto failedAt = [&]() {
    std::optional<std::size_t> at;
    if (const auto r = factor.failedUnknown()) {
      const auto found = std::ranges::find(reduced, static_cast<std::ptrdiff_t>(*r));
      if (found != reduced.end()) {
        at = static_cast<std::size_t>(found - reduced.begin());
      }
    }
    return notFactored(system, at);
  };
  factor.analyzePattern(operatorMatrix);
  if (!factor.analyzed()) {
    throw std::runtime_error("finding " + std::to_string(asked) + " modes of " + std::to_string(unknowns) + " unknowns would take more than this computer allows: mesh it coarser");
  }
  const double factorNeeded = factor.bytes(0.5 * static_cast<double>(k.nonZeros() + n));
  const auto affordable = [&](std::size_t wanted) {
    const double needed = factorNeeded + basisBytes(wanted);
    if (needed > memoryBudget(options)) {
      throw std::runtime_error("finding " + std::to_string(wanted) + " modes of " + std::to_string(unknowns) + " unknowns would take about " + gigabytes(needed) +
                               ", more than this computer allows: mesh it coarser" + (wanted > request.count ? " or narrow the range" : ""));
    }
  };
  affordable(asked);
  solverThreads(options.threads);
  report("solving", 0, 0);
  const auto outOfMemory = [&]() {
    return std::runtime_error("finding " + std::to_string(asked) + " modes of " + std::to_string(unknowns) + " unknowns ran out of memory: mesh it coarser");
  };
  try {
    factor.factorize(operatorMatrix);
  } catch (const std::bad_alloc&) {
    throw outOfMemory();
  }
  if (factor.outOfMemory()) {
    throw outOfMemory();
  }
  if (factor.info() != Eigen::Success) {
    throw std::runtime_error(failedAt());
  }
  Eigen::SparseMatrix<double>().swap(shiftedLower);
  poll();
  const auto apply = [&](const Eigen::Ref<const Eigen::VectorXd>& massTimes, Eigen::VectorXd& out) { out = factor.solve(massTimes); };

  // The influence of a rigid translation along each axis, on the unknowns, in the frames of their nodes.
  Eigen::MatrixXd translation = Eigen::MatrixXd::Zero(n, 3);
  for (std::size_t i = 0; i < system.nodeCount; ++i) {
    const Mat3* frame = turnedFrame(system, i);
    for (std::size_t c = 0; c < 3; ++c) {
      if (reduced[3 * i + c] < 0) {
        continue;
      }
      for (std::size_t axis = 0; axis < 3; ++axis) {
        translation(reduced[3 * i + c], static_cast<Eigen::Index>(axis)) = frame != nullptr ? (*frame)[c][axis] : (c == axis ? 1.0 : 0.0);
      }
    }
  }
  const Eigen::MatrixXd massTranslation = m * translation;

  struct Pair {
    double eigenvalue;
    Eigen::VectorXd vector;
  };
  std::vector<Pair> found;
  for (;;) {
    Ritz ritz;
    if (dense(asked)) {
      // Too few unknowns for a Krylov basis apart from the whole space: every mode at once.
      const Eigen::MatrixXd denseK(k);
      const Eigen::MatrixXd denseM(m);
      const Eigen::GeneralizedSelfAdjointEigenSolver<Eigen::MatrixXd> all(denseK, denseM);
      if (all.info() != Eigen::Success) {
        throw std::runtime_error("the modes of the model could not be found");
      }
      ritz.vectors = all.eigenvectors();
      ritz.values = all.eigenvalues();
      asked = limit;
      results.method = "dense";
    } else {
      results.method = "lanczos";
      ritz = largestEigenpairs(apply, m, static_cast<Eigen::Index>(asked), block, basisSize(asked), poll);
      // A residual of 1e-8 on the shifted inverse still leaves, in a vector, a little of the highest
      // modes, which K magnifies: 5e-5 on K itself for the free bar. One step of subspace iteration
      // damps them by the ratio of the eigenvalues, and Rayleigh-Ritz on the vectors it gives keeps a
      // repeated eigenvalue's vectors apart.
      const Eigen::Index count = ritz.vectors.cols();
      Eigen::VectorXd y;
      for (Eigen::Index c = 0; c < count; ++c) {
        poll();
        apply(m * ritz.vectors.col(c), y);
        ritz.vectors.col(c) = y / std::sqrt(y.dot(m * y));
      }
      ritz.applications += static_cast<std::size_t>(count);
      Eigen::MatrixXd projectedK(count, count);
      Eigen::MatrixXd projectedM(count, count);
      for (Eigen::Index c = 0; c < count; ++c) {
        projectedK.col(c) = ritz.vectors.transpose() * (k * ritz.vectors.col(c));
        projectedM.col(c) = ritz.vectors.transpose() * (m * ritz.vectors.col(c));
      }
      const Eigen::GeneralizedSelfAdjointEigenSolver<Eigen::MatrixXd> projected(0.5 * (projectedK + projectedK.transpose()), 0.5 * (projectedM + projectedM.transpose()));
      if (projected.info() != Eigen::Success) {
        throw std::runtime_error("the modes of the model could not be found");
      }
      ritz.vectors = ritz.vectors * projected.eigenvectors();
    }
    results.iterations += ritz.applications;
    found.clear();
    for (Eigen::Index i = 0; i < std::min<Eigen::Index>(ritz.vectors.cols(), static_cast<Eigen::Index>(limit)); ++i) {
      Eigen::VectorXd x = ritz.vectors.col(i);
      const double kinetic = x.dot(m * x);
      x /= std::sqrt(kinetic);
      // The Rayleigh quotient on K itself: exact to rounding for a rigid motion, which the shifted
      // eigenvalue loses by cancellation.
      found.push_back({x.dot(k * x), std::move(x)});
    }
    std::ranges::stable_sort(found, {}, &Pair::eigenvalue);
    const auto hertz = [](double eigenvalue) { return std::sqrt(std::max(eigenvalue, 0.0)) / (2 * std::numbers::pi); };
    std::size_t below = 0;
    std::size_t within = 0;
    bool above = false;
    for (const Pair& pair : found) {
      const double f = hertz(pair.eigenvalue);
      if (request.low && f < *request.low) {
        ++below;
      } else if (request.high && f > *request.high) {
        above = true;
      } else {
        ++within;
      }
    }
    const std::size_t next = std::min(below + request.count, limit);
    if (within >= request.count || above || next <= asked) {
      break;
    }
    asked = next;
    affordable(asked);
  }

  report("recovering", 0, 0);
  // A rigid mode is measured against the first elastic eigenvalue: against its own, near 0, or the
  // shift, the 1e-8 of elastic motion it keeps from the iteration would read as a large residual.
  const double reference = found.size() > rigid ? found[rigid].eigenvalue : -results.shift;
  for (std::size_t rank = 0; rank < found.size(); ++rank) {
    const Pair& pair = found[rank];
    Mode mode;
    mode.frequency = std::sqrt(std::max(pair.eigenvalue, 0.0)) / (2 * std::numbers::pi);
    if ((request.low && mode.frequency < *request.low) || (request.high && mode.frequency > *request.high) || results.modes.size() == request.count) {
      continue;
    }
    mode.rigid = rank < rigid;
    for (std::size_t axis = 0; axis < 3; ++axis) {
      const double participation = pair.vector.dot(massTranslation.col(static_cast<Eigen::Index>(axis)));
      mode.effectiveMass[axis] = participation * participation;
    }
    {
      const Eigen::VectorXd kx = k * pair.vector;
      const Eigen::VectorXd mx = m * pair.vector;
      mode.residual = (kx - pair.eigenvalue * mx).norm() / (std::max(pair.eigenvalue, reference) * mx.norm());
      results.residual = std::max(results.residual, mode.residual);
    }
    // A shape has no sign: its largest component is made positive, so that two solves draw it alike.
    // The first of the components within a little of the largest, not the largest itself, which two
    // mirrored nodes of a symmetric part may swap between solves by rounding.
    const double largest = pair.vector.cwiseAbs().maxCoeff();
    Eigen::Index largestAt = 0;
    while (std::abs(pair.vector[largestAt]) < (1 - 1e-3) * largest) {
      ++largestAt;
    }
    const double sign = pair.vector[largestAt] < 0 ? -1.0 : 1.0;
    std::vector<double> full(dofs, 0.0);
    for (std::size_t d = 0; d < dofs; ++d) {
      if (reduced[d] >= 0) {
        full[d] = sign * pair.vector[reduced[d]];
      }
    }
    expandTies(system, full);
    mode.shape.resize(bodies.size());
    for (std::size_t b = 0; b < bodies.size(); ++b) {
      auto& shape = mode.shape[b];
      shape.resize(bodies[b].mesh->nodes.size());
      for (std::size_t node = 0; node < shape.size(); ++node) {
        const std::size_t global = system.first[b] + node;
        Vec3 u{full[3 * global], full[3 * global + 1], full[3 * global + 2]};
        if (const Mat3* frame = turnedFrame(system, global); frame != nullptr) {
          u = back(*frame, u);
        }
        shape[node] = u;
        mode.largest = std::max(mode.largest, norm(u));
      }
    }
    results.modes.push_back(std::move(mode));
  }
  // Each Ritz pair passed a residual of 1e-8 on the shifted inverse; one this far off on K itself means
  // the iteration was fooled, and its modes are not given.
  if (results.residual > 1e-4) {
    throw std::runtime_error("the modes did not converge: the worst is off by " + std::to_string(results.residual) + " of its stiffness");
  }
  return results;
}

namespace {

// The displacement of the point's own side less that of the other side, global.
Vec3 relative(const System& system, std::span<const std::size_t> node, std::span<const double> shape, const std::vector<double>& u) {
  Vec3 d{};
  for (std::size_t k = 0; k < node.size(); ++k) {
    const std::size_t i = node[k];
    Vec3 ui{u[3 * i], u[3 * i + 1], u[3 * i + 2]};
    if (const Mat3* frame = turnedFrame(system, i); frame != nullptr) {
      ui = back(*frame, ui);
    }
    for (std::size_t c = 0; c < 3; ++c) {
      d[c] += shape[k] * ui[c];
    }
  }
  return d;
}

// `f` acting on the point's own side, and its opposite on the other side.
void addForce(const System& system, std::span<const std::size_t> node, std::span<const double> shape, const Vec3& f, std::vector<double>& load) {
  for (std::size_t k = 0; k < node.size(); ++k) {
    for (std::size_t r = 0; r < 3; ++r) {
      componentsOf(system, node[k], r, [&](std::size_t p, const Vec3& a) {
        for (std::size_t c = 0; c < 3; ++c) {
          load[3 * p + c] += a[c] * shape[k] * f[r];
        }
      });
    }
  }
}

std::string motionsText(const std::vector<std::string>& motions) {
  std::string text;
  for (const auto& motion : motions) {
    text += (text.empty() ? "" : ", ") + motion;
  }
  return text;
}

// Each point's state: that of the corners weighing most in it.
std::vector<ContactState> pointStates(const System& system, const std::vector<ContactState>& state) {
  std::vector<ContactState> out;
  out.reserve(system.touching.size());
  for (std::size_t i = 0; i < system.touching.size(); ++i) {
    std::array<double, 4> weight{};
    for (std::size_t v = 0; v < 3; ++v) {
      if (system.touchCorner[i][v] != none) {
        weight[static_cast<std::size_t>(state[system.touchCorner[i][v]])] += system.touching[i].corner[v];
      }
    }
    out.push_back(static_cast<ContactState>(std::max_element(weight.begin() + 1, weight.end()) - weight.begin()));
  }
  return out;
}

// Augmented Lagrangian (Uzawa) on the gap and the slip of each corner of the sources, the trial traction
// returned on Coulomb's cone: a sticking corner tied across by the penalty, a sliding one loaded with
// `mu p` along its trial. Leaves the last system in `values` and `load`, for the reactions.
template <typename Linear>
void contactLoop(const System& system, const std::vector<Contact>& contacts, const SolveOptions& options, const Linear& linear, const std::vector<double>& u,
                 std::vector<double>& values, std::vector<double>& load, ContactResults& out) {
  constexpr double tolerance = 1e-4;
  const std::vector<ContactNode>& nodes = system.contactNodes;
  const std::size_t count = nodes.size();
  std::vector<double> pressure(count, 0.0);
  std::vector<Vec3> traction(count, Vec3{});
  // The slip a sticking corner is held at: where it last slid to.
  std::vector<Vec3> reference(count, Vec3{});
  std::vector<ContactState> state(count);
  for (std::size_t i = 0; i < count; ++i) {
    state[i] = system.friction[nodes[i].contact] > 0 ? ContactState::Sticking : ContactState::Sliding;
  }
  std::vector<double> nodal(3 * system.nodeCount, 0.0);
  std::vector<double> previous;
  bool converged = false;
  for (std::size_t step = 1; step <= options.contactIterations && !converged; ++step) {
    if (options.progress) {
      options.progress("contact", step, options.contactIterations);
    }
    values = system.stiffness;
    load = system.force;
    for (std::size_t i = 0; i < count; ++i) {
      if (state[i] == ContactState::Open) {
        continue;
      }
      const ContactNode& node = nodes[i];
      const double s = node.stiffness / node.area;
      const Vec3& n = node.normal;
      Mat3 m{};
      for (std::size_t r = 0; r < 3; ++r) {
        for (std::size_t q = 0; q < 3; ++q) {
          m[r][q] = state[i] == ContactState::Sticking ? (r == q ? s : 0.0) : s * n[r] * n[q];
        }
      }
      addCoupling(system, node.nodes, node.coefficient, m, values);
      const Vec3 held = state[i] == ContactState::Sticking ? sub(traction[i], scaled(reference[i], node.stiffness)) : traction[i];
      addForce(system, node.nodes, node.coefficient, sub(scaled(n, node.stiffness * node.gap - pressure[i]), held), load);
    }
    linear(values, load);

    ContactStep record;
    double change = 0.0;
    double largest = 0.0;
    double deepest = 0.0;
    for (std::size_t i = 0; i < count; ++i) {
      const ContactNode& node = nodes[i];
      const Vec3& n = node.normal;
      const Vec3 r = scaled(relative(system, node.nodes, node.coefficient, u), 1 / node.area);
      const double gap = node.gap - dot(n, r);
      const double p = std::max(0.0, pressure[i] - node.stiffness * gap);
      const double mu = system.friction[node.contact];
      Vec3 t{};
      ContactState next = ContactState::Open;
      if (p > 0) {
        next = ContactState::Sliding;
        record.penetration = std::max(record.penetration, -gap);
        deepest = std::max(deepest, -gap / node.length);
        ++record.closed;
      }
      const Vec3 slip = sub(r, scaled(n, dot(n, r)));
      if (p > 0 && mu > 0) {
        // The trial from the slip it last slid to, which a sliding corner resets: counted from the unloaded
        // state, a corner that once slid would keep a penalty force that no motion takes back, and slide on.
        const Vec3 moved = sub(slip, reference[i]);
        const Vec3 trial{traction[i][0] + node.stiffness * moved[0], traction[i][1] + node.stiffness * moved[1], traction[i][2] + node.stiffness * moved[2]};
        const double size = norm(trial);
        next = size <= mu * p ? ContactState::Sticking : ContactState::Sliding;
        t = next == ContactState::Sticking ? trial : scaled(trial, mu * p / size);
      }
      if (next != ContactState::Sticking) {
        reference[i] = slip;
      }
      change = std::max({change, std::abs(p - pressure[i]), norm(sub(t, traction[i]))});
      largest = std::max(largest, p);
      // A corner at the edge of the cone may stick and slide by turns without changing its traction.
      record.changed += (next == ContactState::Open) != (state[i] == ContactState::Open) ? 1 : 0;
      pressure[i] = p;
      traction[i] = t;
      state[i] = next;
    }
    previous.swap(nodal);
    nodal.assign(3 * system.nodeCount, 0.0);
    for (std::size_t i = 0; i < count; ++i) {
      const Vec3 f{pressure[i] * nodes[i].normal[0] + traction[i][0], pressure[i] * nodes[i].normal[1] + traction[i][1], pressure[i] * nodes[i].normal[2] + traction[i][2]};
      addForce(system, nodes[i].nodes, nodes[i].coefficient, scaled(f, -1), nodal);
    }
    double moved = 0.0;
    double biggest = 0.0;
    for (std::size_t d = 0; d < nodal.size(); ++d) {
      moved = std::max(moved, std::abs(nodal[d] - previous[d]));
      biggest = std::max(biggest, std::abs(nodal[d]));
    }
    record.forceChange = largest > 0 ? change / largest : 0.0;
    out.steps.push_back(record);
    const double nodalChange = biggest > 0 ? moved / biggest : 0.0;
    converged = record.changed == 0 && nodalChange <= tolerance && deepest <= tolerance;
    if (!converged) {
      const std::vector<ContactState> points = pointStates(system, state);
      const auto free = freeOfBodies(system, points);
      if (!free.empty()) {
        const std::uint32_t b = free.front().bodies.front();
        bool pressed = false;
        for (std::size_t i = 0; i < points.size(); ++i) {
          const glue::Term& term = system.touching[i].term;
          pressed = pressed || ((term.body == b || term.other == b) && points[i] != ContactState::Open);
        }
        throw std::runtime_error((*system.bodies)[b].name + (pressed ? " slides on" : " comes away from") + " the faces it is in contact with and is free to move (" +
                                 motionsText(free.front().motions) + "): add constraints that hold it");
      }
    }
  }
  if (!converged) {
    const ContactStep& last = out.steps.back();
    throw std::runtime_error("the contact did not converge in " + std::to_string(options.contactIterations) + " solves: " + std::to_string(last.changed) +
                             " points still opening or closing, tractions changing by " + std::to_string(100 * last.forceChange) + " %, " +
                             std::to_string(last.closed) + " closed, " + std::to_string(last.penetration) + " mm in");
  }

  const std::vector<Body>& bodies = *system.bodies;
  // By node: the area of the points around it, in all and by state, and their pressure times area.
  std::vector<std::vector<std::array<double, 4>>> area(bodies.size());
  std::vector<std::vector<double>> weighted(bodies.size());
  out.pressure.resize(bodies.size());
  out.state.resize(bodies.size());
  for (std::size_t b = 0; b < bodies.size(); ++b) {
    const std::size_t size = bodies[b].mesh->nodes.size();
    area[b].assign(size, {});
    weighted[b].assign(size, 0.0);
    out.pressure[b].assign(size, 0.0);
    out.state[b].assign(size, ContactState::None);
  }
  out.normalForce.assign(contacts.size(), Vec3{});
  out.tangentialForce.assign(contacts.size(), Vec3{});
  const std::vector<ContactState> points = pointStates(system, state);
  for (std::size_t i = 0; i < system.touching.size(); ++i) {
    const glue::Pairing& point = system.touching[i];
    const double w = point.term.weight;
    double p = 0.0;
    for (std::size_t v = 0; v < 3; ++v) {
      if (system.touchCorner[i][v] != none) {
        p += point.corner[v] * pressure[system.touchCorner[i][v]];
      }
    }
    for (std::size_t k = 0; k < point.term.node.size(); ++k) {
      const std::uint32_t b = k < 6 ? point.term.body : point.term.other;
      const std::size_t node = point.term.node[k] - system.first[b];
      area[b][node][0] += w;
      area[b][node][static_cast<std::size_t>(points[i])] += w;
      weighted[b][node] += w * p;
    }
  }
  for (std::size_t i = 0; i < count; ++i) {
    for (std::size_t r = 0; r < 3; ++r) {
      out.normalForce[nodes[i].contact][r] -= nodes[i].area * pressure[i] * nodes[i].normal[r];
      out.tangentialForce[nodes[i].contact][r] -= nodes[i].area * traction[i][r];
    }
  }
  for (std::size_t b = 0; b < bodies.size(); ++b) {
    for (std::size_t n = 0; n < area[b].size(); ++n) {
      const auto& a = area[b][n];
      if (!(a[0] > 0)) {
        continue;
      }
      out.pressure[b][n] = weighted[b][n] / a[0];
      out.state[b][n] = static_cast<ContactState>(std::max_element(a.begin() + 1, a.end()) - a.begin());
    }
  }
}


}  // namespace

Results solve(const std::vector<Body>& bodies, const std::vector<Constraint>& constraints, const std::vector<Load>& loads, const SolveOptions& options,
              const std::vector<Glue>& glues, const std::vector<Contact>& contacts) {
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
  System system = heldSystem(bodies, constraints, glues, options.threads, contacts);
  // A piece left free to move makes the system singular: refused before any work, naming the motions left.
  if (!system.free.empty()) {
    throw std::runtime_error(freeText(bodies, system.free));
  }
  Vec3 gravity{};
  for (const Load& load : loads) {
    if (load.kind == Load::Kind::Gravity) {
      for (std::size_t k = 0; k < 3; ++k) {
        gravity[k] += load.vector[k];
      }
    }
  }
  assemble(system, gravity, false, options);
  const auto& first = system.first;
  const std::size_t nodeCount = system.nodeCount;
  const std::size_t dofs = 3 * nodeCount;
  const auto& holds = system.holds;
  const auto& rowStart = system.rowStart;
  const auto& neighbours = system.neighbours;
  const auto& ptr = system.ptr;
  auto& values = system.stiffness;
  auto& force = system.force;
  const auto nodeAt = [&](std::uint32_t body, std::uint32_t node) { return system.nodeAt(body, node); };
  const auto position = [&](std::size_t global) -> const Vec3& { return system.position(global); };
  Results results;
  for (std::size_t i = 0; i < nodeCount; ++i) {
    for (std::size_t r = 0; r < 3; ++r) {
      results.applied[r] += force[3 * i + r];
    }
  }

  for (const Load& load : loads) {
    if (load.kind == Load::Kind::Gravity) {
      continue;
    }
    double area = 0;
    double polar = 0;
    double bearing = 0;
    const Vec3 axis = unit(load.axisDirection);
    const auto radial = [&](const Vec3& x) {
      const Vec3 r = sub(x, load.axisPoint);
      return sub(r, scaled(axis, dot(r, axis)));
    };
    const bool bearingLoad = load.kind == Load::Kind::Bearing;
    const Vec3 along = bearingLoad ? unit(load.vector) : Vec3{};
    // cos(theta) on the pressed half, 0 on the other: the inward normal across the axis against the direction.
    const auto pressed = [&](const Vec3& normal) {
      const Vec3 across = sub(normal, scaled(axis, dot(normal, axis)));
      const double length = norm(across);
      return length > 0 ? std::max(0.0, -dot(across, along) / length) : 0.0;
    };
    for (const auto& [body, t] : load.triangles) {
      const TetMesh& mesh = *bodies[body].mesh;
      for (const auto& q : surfaceRule) {
        const SurfacePoint p = surfacePoint(mesh, mesh.boundary[t], q.l);
        area += q.w / 2 * norm(p.normal);
        polar += q.w / 2 * norm(p.normal) * dot(radial(p.x), radial(p.x));
        if (bearingLoad) {
          const double c = pressed(p.normal);
          bearing += q.w / 2 * norm(p.normal) * c * c;
        }
      }
    }
    if (!(area > 0)) {
      throw std::runtime_error("a load acts on no area");
    }
    if (load.kind == Load::Kind::Torque && !(polar > 0)) {
      throw std::runtime_error("a torque acts on faces that lie on its axis");
    }
    if (bearingLoad && !(bearing > 0)) {
      throw std::runtime_error("a bearing load pushes on no face across its axis");
    }
    // The resultant along the direction is P times the integral of cos^2 over the pressed half.
    const double peak = bearingLoad ? norm(load.vector) / bearing : 0.0;
    for (const auto& [body, t] : load.triangles) {
      const TetMesh& mesh = *bodies[body].mesh;
      const Tri& tri = mesh.boundary[t];
      for (const auto& q : surfaceRule) {
        const SurfacePoint p = surfacePoint(mesh, tri, q.l);
        Vec3 traction{};
        switch (load.kind) {
          case Load::Kind::Force:
            traction = scaled(load.vector, norm(p.normal) / area);
            break;
          case Load::Kind::NormalForce:
            traction = scaled(p.normal, -load.value / area);
            break;
          case Load::Kind::Pressure:
            traction = scaled(p.normal, -load.value);
            break;
          case Load::Kind::Torque:
            traction = scaled(cross(axis, radial(p.x)), load.value / polar * norm(p.normal));
            break;
          case Load::Kind::Bearing: {
            const Vec3 across = sub(p.normal, scaled(axis, dot(p.normal, axis)));
            const double length = norm(across);
            if (length > 0) {
              traction = scaled(across, -peak * pressed(p.normal) * norm(p.normal) / length);
            }
            break;
          }
          case Load::Kind::Gravity:
            break;
        }
        for (std::size_t a = 0; a < 6; ++a) {
          const std::size_t i = nodeAt(body, tri[a]);
          for (std::size_t r = 0; r < 3; ++r) {
            const double f = q.w / 2 * p.n[a] * traction[r];
            force[3 * i + r] += f;
            results.applied[r] += f;
          }
        }
      }
    }
  }
  foldTies(system, force);
  // Loads are given in the global frame: those of turned nodes are turned now.
  for (const auto& [node, hold] : holds) {
    if (hold.turned) {
      const Vec3 t = turned(hold.frame, {force[3 * node], force[3 * node + 1], force[3 * node + 2]});
      for (std::size_t r = 0; r < 3; ++r) {
        force[3 * node + r] = t[r];
      }
    }
  }

  // Held components are eliminated in place: their rows and columns are emptied but for the diagonal,
  // what their columns carried moves to the right-hand side, and they solve to zero. The system keeps
  // three unknowns a node, and no reduced copy of the matrix is made.
  std::vector<char> heldDof(dofs, 0);
  std::vector<double> u(dofs, 0.0);
  std::size_t unknowns = dofs;
  for (const auto& [node, hold] : holds) {
    for (std::size_t r = 0; r < 3; ++r) {
      if (hold.held[r]) {
        heldDof[3 * node + r] = 1;
        u[3 * node + r] = hold.value[r];
        --unknowns;
      }
    }
  }
  // Tied components solve to zero beside their own diagonal, as held ones, and are expanded after.
  for (const glue::Tie& tie : system.bond.ties) {
    for (std::size_t r = 0; r < 3; ++r) {
      if (((tie.components >> r) & 1U) != 0) {
        heldDof[3 * tie.node + r] = 1;
        --unknowns;
      }
    }
  }
  results.unknowns = unknowns;
  results.tiedNodes = system.bond.ties.size();
  results.penaltyNodes = system.bond.fallback;
  results.widenedGlues = system.bond.widened;
  // The rows of the held nodes as assembled, for their reactions: those of the last system solved.
  std::vector<std::vector<double>> heldRows;
  // One linear solve of `values` u = `load`, u holding the held values already. `values` is eliminated in place.
  const auto linear = [&](std::vector<double>& values, const std::vector<double>& load) {
    heldRows.clear();
    heldRows.reserve(holds.size());
    for (const auto& [node, hold] : holds) {
      heldRows.emplace_back(values.begin() + static_cast<std::ptrdiff_t>(9 * rowStart[node]), values.begin() + static_cast<std::ptrdiff_t>(9 * rowStart[node + 1]));
    }
    std::vector<double> rhs(load);
    parallelRanges(nodeCount, options.threads, 1024, [&](std::size_t from, std::size_t to) {
      for (std::size_t d = 3 * from; d < 3 * to; ++d) {
        const bool rowHeld = heldDof[d] != 0;
        for (auto e = ptr[d]; e < ptr[d + 1]; ++e) {
          const auto e1 = static_cast<std::size_t>(e);
          const std::size_t col = system.column(d, e1);
          if (rowHeld) {
            if (col != d) {
              values[e1] = 0.0;
            }
          } else if (heldDof[col] != 0) {
            rhs[d] -= values[e1] * u[col];
            values[e1] = 0.0;
          }
        }
        if (rowHeld) {
          rhs[d] = 0.0;
        }
      }
    });
    poll();

    std::vector<double> x(dofs, 0.0);
    if (unknowns > 0) {
      solverThreads(options.threads);
      report("solving", 0, 0);
      bool solved = false;
      // Bytes the last factor given up took or would have taken.
      double needed = 0.0;
      std::string iterative = "the iterative solver was not tried";
      const auto factored = [&]() {
        // The free components alone, the lower triangle only: the factor reads no more.
        std::vector<int> reduced(dofs, -1);
        int free = 0;
        for (std::size_t d = 0; d < dofs; ++d) {
          if (heldDof[d] == 0) {
            reduced[d] = free++;
          }
        }
        const double lowerEntries = 0.5 * static_cast<double>(values.size()) + 0.5 * static_cast<double>(unknowns);
        // Before the copy: the copy, CHOLMOD's permuted one, and a factor at least as full as the matrix.
        needed = 36.0 * lowerEntries;
        if (needed > memoryBudget(options)) {
          return false;
        }
        Factor factor;
        Eigen::SparseMatrix<double> k;
        try {
          std::vector<int> outer(unknowns + 1, 0);
          std::vector<int> inner;
          std::vector<double> kept;
          inner.reserve(static_cast<std::size_t>(lowerEntries));
          kept.reserve(static_cast<std::size_t>(lowerEntries));
          for (std::size_t d = 0; d < dofs; ++d) {
            if (reduced[d] < 0) {
              continue;
            }
            const auto row = static_cast<std::size_t>(reduced[d]);
            for (auto e = ptr[d]; e < ptr[d + 1]; ++e) {
              const auto e1 = static_cast<std::size_t>(e);
              const int col = reduced[system.column(d, e1)];
              if (col >= 0 && col <= reduced[d]) {
                inner.push_back(col);
                kept.push_back(values[e1]);
              }
            }
            outer[row + 1] = static_cast<int>(inner.size());
          }
          const auto n = static_cast<Eigen::Index>(unknowns);
          const Eigen::Map<const Eigen::SparseMatrix<double, Eigen::RowMajor, int>> mapped(n, n, static_cast<Eigen::Index>(kept.size()), outer.data(), inner.data(), kept.data());
          k = mapped;
          std::vector<int>().swap(outer);
          std::vector<int>().swap(inner);
          std::vector<double>().swap(kept);
          report("factoring", 0, 0);
          factor.analyzePattern(k);
          if (!factor.analyzed()) {
            return false;
          }
          needed = factor.bytes(static_cast<double>(k.nonZeros()));
          if (needed * solveMargin > memoryBudget(options)) {
            return false;
          }
          factor.factorize(k);
        } catch (const std::bad_alloc&) {
          return false;
        }
        if (factor.outOfMemory()) {
          return false;
        }
        if (factor.info() != Eigen::Success) {
          std::optional<std::size_t> at;
          if (const auto r = factor.failedUnknown()) {
            const auto found = std::ranges::find(reduced, static_cast<int>(*r));
            if (found != reduced.end()) {
              at = static_cast<std::size_t>(found - reduced.begin());
            }
          }
          throw std::runtime_error(notFactored(system, at));
        }
        Eigen::VectorXd bv(static_cast<Eigen::Index>(unknowns));
        for (std::size_t d = 0; d < dofs; ++d) {
          if (reduced[d] >= 0) {
            bv[reduced[d]] = rhs[d];
          }
        }
        const Eigen::VectorXd solution = factor.solve(bv);
        const Eigen::VectorXd residual = k.selfadjointView<Eigen::Lower>() * solution - bv;
        results.residual = bv.norm() > 0 ? residual.norm() / bv.norm() : residual.norm();
        results.iterations = 0;
        results.method = "cholmod";
        for (std::size_t d = 0; d < dofs; ++d) {
          if (reduced[d] >= 0) {
            x[d] = solution[reduced[d]];
          }
        }
        return true;
      };
      const bool iterateFirst = unknowns > options.staticDirectLimit;
      if (!iterateFirst) {
        solved = factored();
      }
      if (!solved) {
        // Handed to the solver without a copy: 32-bit columns beside the assembled values. The rigid-body
        // coarsening works on scalar rows; a matrix of 3 x 3 blocks would be unblocked into a scalar copy.
        IterativeSetup setup = iterativeSetup();
        // Cut short only when the factor is still to be tried: refused already, iterating is the only way.
        if (!iterateFirst) {
          setup.patience = 0;
        }
        std::vector<double> modes(dofs * 6, 0.0);
        Vec3 centre{};
        for (std::size_t i = 0; i < nodeCount; ++i) {
          for (std::size_t k = 0; k < 3; ++k) {
            centre[k] += position(i)[k] / static_cast<double>(nodeCount);
          }
        }
        for (std::size_t i = 0; i < nodeCount; ++i) {
          const Vec3 r = sub(position(i), centre);
          std::array<Vec3, 6> mode = {{{1, 0, 0}, {0, 1, 0}, {0, 0, 1}, {0, -r[2], r[1]}, {r[2], 0, -r[0]}, {-r[1], r[0], 0}}};
          const auto found = holds.find(i);
          for (std::size_t j = 0; j < 6; ++j) {
            if (found != holds.end() && found->second.turned) {
              mode[j] = turned(found->second.frame, mode[j]);
            }
            for (std::size_t c = 0; c < 3; ++c) {
              if (heldDof[3 * i + c] == 0) {
                modes[(3 * i + c) * 6 + j] = mode[j][c];
              }
            }
          }
        }
        const double iterativeNeeded = iterativeBytes(static_cast<double>(values.size()), static_cast<double>(dofs));
        if (solverReport()) {
          std::fprintf(stderr, "iterative: check %zu entries, estimate %.3f GB, free %.3f GB\n", values.size(), 1e-9 * iterativeNeeded, 1e-9 * solveLimit(options));
        }
        if (iterativeNeeded * solveMargin > solveLimit(options)) {
          iterative = "the iterative solver would take about " + gigabytes(iterativeNeeded * solveMargin);
        } else {
          std::vector<int> columns(values.size());
          parallelRanges(dofs, options.threads, 4096, [&](std::size_t from, std::size_t to) {
            for (std::size_t d = from; d < to; ++d) {
              for (auto e = ptr[d]; e < ptr[d + 1]; ++e) {
                columns[static_cast<std::size_t>(e)] = static_cast<int>(system.column(d, static_cast<std::size_t>(e)));
              }
            }
          });
          std::exception_ptr stop;
          try {
            const auto [iterations, error] = iterate(setup, dofs, ptr.data(), columns.data(), values.data(), std::move(modes), rhs, x, options, stop);
            results.iterations = iterations;
            results.residual = error;
            results.method = setup.krylov == "cg" ? "amg-cg" : "amg-" + setup.krylov;
            solved = error <= 1e-6;
            if (!solved) {
              iterative = "the iterative solver did not converge (residual " + std::to_string(error) + " after " + std::to_string(iterations) + " iterations)";
            }
          } catch (const std::bad_alloc&) {
            iterative = "the iterative solver ran out of memory";
          } catch (const std::exception& error) {
            iterative = std::string("the iterative solver failed (") + error.what() + ")";
          } catch (...) {
            // AMGCL also throws types of its own, such as `amgcl::error::empty_level`.
            iterative = "the iterative solver failed on this model";
          }
          if (stop) {
            std::rethrow_exception(stop);
          }
        }
        poll();
        if (!solved) {
          std::ranges::fill(x, 0.0);
        }
      }
      if (!solved && iterateFirst) {
        solved = factored();
      }
      if (!solved) {
        throw std::runtime_error(iterative + ", and factoring its " + std::to_string(unknowns) + " unknowns would take about " + gigabytes(needed * solveMargin) +
                                 ", more than this computer allows: mesh it coarser");
      }
    }
    for (std::size_t d = 0; d < dofs; ++d) {
      if (heldDof[d] == 0) {
        u[d] = x[d];
      }
    }
    expandTies(system, u);
  };

  std::vector<double> contactValues;
  std::vector<double> contactForce;
  const std::vector<double>* finalForce = &force;
  if (system.touching.empty()) {
    linear(values, force);
  } else {
    contactLoop(system, contacts, options, linear, u, contactValues, contactForce, results.contact);
    std::vector<double>().swap(contactValues);
    finalForce = &contactForce;
  }
  std::vector<double>().swap(system.stiffness);

  report("recovering", 0, 0);
  // Reactions: K u - f at the held components, turned back to the global frame.
  results.reactions.assign(constraints.size(), Vec3{});
  std::size_t rank = 0;
  for (const auto& [node, hold] : holds) {
    const std::vector<double>& row = heldRows[rank++];
    const std::size_t degree = rowStart[node + 1] - rowStart[node];
    Vec3 r{};
    for (std::size_t a = 0; a < 3; ++a) {
      const std::size_t d = 3 * node + a;
      if (!hold.held[a]) {
        continue;
      }
      double sum = -(*finalForce)[d];
      for (std::size_t o = 0; o < 3 * degree; ++o) {
        sum += row[a * 3 * degree + o] * u[std::size_t{3} * neighbours[rowStart[node] + o / 3] + o % 3];
      }
      r[a] = sum;
    }
    for (std::size_t a = 0; a < 3; ++a) {
      for (const auto& [constraint, part] : hold.share[a]) {
        for (std::size_t k = 0; k < 3; ++k) {
          results.reactions[constraint][k] += r[a] * part * hold.frame[a][k];
        }
      }
    }
  }
  for (const auto& [node, hold] : holds) {
    if (hold.turned) {
      const Vec3 g = back(hold.frame, {u[3 * node], u[3 * node + 1], u[3 * node + 2]});
      for (std::size_t r = 0; r < 3; ++r) {
        u[3 * node + r] = g[r];
      }
    }
  }

  results.displacement.resize(bodies.size());
  results.stress.resize(bodies.size());
  for (std::size_t b = 0; b < bodies.size(); ++b) {
    const TetMesh& mesh = *bodies[b].mesh;
    const Material& m = bodies[b].material;
    const double lambda = m.youngsModulus * m.poissonRatio / ((1 + m.poissonRatio) * (1 - 2 * m.poissonRatio));
    const double mu = m.youngsModulus / (2 * (1 + m.poissonRatio));
    const double thermalModulus = (3 * lambda + 2 * mu) * m.expansion;
    auto& displacement = results.displacement[b];
    displacement.resize(mesh.nodes.size());
    for (std::size_t n = 0; n < mesh.nodes.size(); ++n) {
      const std::size_t g = first[b] + n;
      displacement[n] = {u[3 * g], u[3 * g + 1], u[3 * g + 2]};
    }
    auto& stress = results.stress[b];
    stress.assign(mesh.nodes.size(), {});
    std::vector<std::uint32_t> shares(mesh.nodes.size(), 0);
    std::vector<std::array<std::array<double, 6>, 10>> local(4 * chunk);
    for (std::size_t from = 0; from < mesh.tets.size(); from += local.size()) {
      poll();
      const std::size_t count = std::min(local.size(), mesh.tets.size() - from);
      parallelRanges(count, options.threads, 256, [&](std::size_t begin, std::size_t end) {
        for (std::size_t k = begin; k < end; ++k) {
          const Tet& tet = mesh.tets[from + k];
          std::array<Vec3, 10> x{};
          for (std::size_t a = 0; a < 10; ++a) {
            x[a] = mesh.nodes[tet[a]];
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
            if (!(gradients(x, d, g) > 0)) {
              // A corner where the curved element pinches: its centre stands for it.
              shapes({0.25, 0.25, 0.25, 0.25}, n, d);
              gradients(x, d, g);
            }
            Mat3 h{};
            for (std::size_t a = 0; a < 10; ++a) {
              const Vec3& ua = displacement[tet[a]];
              for (std::size_t i = 0; i < 3; ++i) {
                for (std::size_t j = 0; j < 3; ++j) {
                  h[i][j] += ua[i] * g[a][j];
                }
              }
            }
            double thermalStress = 0.0;
            if (bodies[b].temperature != nullptr) {
              thermalStress = thermalModulus * ((*bodies[b].temperature)[tet[node]] - bodies[b].referenceTemperature);
            }
            const double trace = h[0][0] + h[1][1] + h[2][2];
            const double volumetric = lambda * trace - thermalStress;
            local[k][node] = {volumetric + 2 * mu * h[0][0], volumetric + 2 * mu * h[1][1], volumetric + 2 * mu * h[2][2],
                              mu * (h[0][1] + h[1][0]),          mu * (h[1][2] + h[2][1]),          mu * (h[2][0] + h[0][2])};
          }
        }
      });
      byOwner(options.threads, [&](std::size_t part, std::size_t parts) {
        for (std::size_t k = 0; k < count; ++k) {
          const Tet& tet = mesh.tets[from + k];
          for (std::size_t node = 0; node < 10; ++node) {
            if (tet[node] % parts != part) {
              continue;
            }
            for (std::size_t c = 0; c < 6; ++c) {
              stress[tet[node]][c] += local[k][node][c];
            }
            ++shares[tet[node]];
          }
        }
      });
    }
    for (std::size_t n = 0; n < mesh.nodes.size(); ++n) {
      if (shares[n] > 0) {
        for (double& c : stress[n]) {
          c /= shares[n];
        }
      }
    }
  }
  return results;
}

std::vector<FreePiece> freePieces(const std::vector<Body>& bodies, const std::vector<Constraint>& constraints, const std::vector<Glue>& glues,
                                  const std::vector<Contact>& contacts) {
  return heldSystem(bodies, constraints, glues, 1, contacts).free;
}

}  // namespace simulation

#endif
