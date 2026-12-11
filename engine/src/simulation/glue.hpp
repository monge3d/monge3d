// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

#include <array>
#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>

#include "simulation/simulation.hpp"

// Glued faces as ties of one face's nodes to the other face, or as a penalty on the gap: see `Glue`.
namespace simulation::glue {

// The gap at one integration point is the sum of `shape[k]` times the field at `node[k]` (numbered over
// all the bodies): the face's own nodes with their shape values, those of the face it meets negated.
struct Term {
  std::array<std::size_t, 12> node{};
  std::array<double, 12> shape{};
  // Area over the length of the triangle, times `penalty`: times a modulus, a stiffness.
  double weight = 0.0;
  std::uint32_t body = 0;
  std::uint32_t other = 0;
};

// A tie as stiff as a layer of the stiffer material a thousandth of an element thick: the compliance it
// adds is that of such a layer, and it leaves the factorisation well conditioned.
inline constexpr double penalty = 1e3;

// A point of the integration rule of one face, against the point of the other face closest to it.
struct Pairing {
  // `weight` is the area the point stands for, halved: each face is integrated against the other.
  Term term;
  // Unit, outward of the face the point lies on.
  Vec3 normal{};
  // From the point to the other face along `normal`, mm: negative where the faces overlap.
  double gap = 0.0;
  // The longest edge of the point's triangle.
  double length = 0.0;
  // The point lies on the second of the two face sets.
  bool second = false;
  // The linear weights of the corners of the point's triangle, `term.node[0]` to `[2]`, at the point.
  std::array<double, 3> corner{};
  // The rank in `from` of the point's triangle, by `mortar`.
  std::uint32_t source = 0;
};

// The points of `from` within `reach` of `to`, then those of `to` within reach of `from`.
std::vector<Pairing> pairings(const std::vector<Body>& bodies, const std::vector<std::size_t>& first, const Triangles& from, const Triangles& to, double reach,
                              std::size_t threads);

// The source triangles cut along the target triangles they overlap, projected on the plane of each source
// triangle, each piece integrated by `surfaceRule` (segment to segment): `term.weight` is the area the
// point stands for, whole. Only the target triangles facing the source within `reach` count.
std::vector<Pairing> mortar(const std::vector<Body>& bodies, const std::vector<std::size_t>& first, const Triangles& from, const Triangles& to, double reach,
                            std::size_t threads);

// Throws std::runtime_error naming a glue whose faces are nowhere within its search distance.
// The same terms in the same order on any number of `threads`.
std::vector<Term> terms(const std::vector<Body>& bodies, const std::vector<std::size_t>& first, const std::vector<Glue>& glues, std::size_t threads);

// The same terms, every triangle of the other face tried: the reference the grid is tested against.
std::vector<Term> termsByFullSearch(const std::vector<Body>& bodies, const std::vector<std::size_t>& first, const std::vector<Glue>& glues);

// A node of the tied side of a glue that moves, and conducts heat, as the other side weighed by the dual
// mortar constraint: `weight[k]` is the share of `master[k]`, the masters distinct, the shares summing to 1.
// Bit r of `components` for each component tied; the others are left to the constraints holding them.
struct Tie {
  std::size_t node = 0;
  std::vector<std::size_t> master;
  std::vector<double> weight;
  std::uint8_t components = 7;
  std::uint32_t body = 0;
  std::uint32_t other = 0;
};

inline constexpr std::uint32_t untied = 0xFFFFFFFF;

// Glues as exact constraints, the finer face of each tied to the other (multi-point constraints, eliminated
// by substitution). A node held, a master of another tie or not within reach keeps the penalty terms
// of its points instead: `terms` holds only those. No node is both tied and a master.
struct Bond {
  std::vector<Tie> ties;
  std::vector<Term> terms;
  // By node, the rank of its tie or `untied`.
  std::vector<std::uint32_t> tieOf;
  // By node, the ranks of the ties it is a master of: `carried[carriedStart[n]]` to `[carriedStart[n + 1]]`.
  std::vector<std::size_t> carriedStart;
  std::vector<std::uint32_t> carried;
  // Nodes of the glues left on penalty terms.
  std::size_t fallback = 0;
  // Glues held only once their search distance was widened by the faceting, by name.
  std::vector<std::string> widened;

  [[nodiscard]] bool tied(std::size_t node) const { return tieOf[node] != untied; }
  // Every component of `node` is tied.
  [[nodiscard]] bool whole(std::size_t node) const { return tieOf[node] != untied && ties[tieOf[node]].components == 7; }
  // Calls `f(q, w)` for the nodes `node` moves with: its masters at their weights, and itself at 1 unless
  // wholly tied.
  template <class F>
  void through(std::size_t node, F&& f) const {
    if (tieOf[node] != untied) {
      const Tie& tie = ties[tieOf[node]];
      for (std::size_t k = 0; k < tie.master.size(); ++k) {
        f(tie.master[k], tie.weight[k]);
      }
      if (tie.components == 7) {
        return;
      }
    }
    f(node, 1.0);
  }
};

// Bit r of `held[n]` for the components of node n, numbered over all the bodies, that cannot be tied; a node
// with all three keeps penalty terms. Throws as `terms` does.
Bond bond(const std::vector<Body>& bodies, const std::vector<std::size_t>& first, const std::vector<Glue>& glues, std::size_t threads, const std::vector<char>& held);

// For each body, the smallest rank of the bodies the terms and ties join it to, itself included.
std::vector<std::size_t> groups(std::size_t bodies, const std::vector<Term>& terms, const std::vector<Tie>& ties = {});

// The modulus a term between bodies `a` and `b` is scaled by: the larger of theirs.
inline double modulusOf(double a, double b) { return a > b ? a : b; }

}  // namespace simulation::glue
