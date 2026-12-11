// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "simulation/glue.hpp"

#ifdef MONGE3D_SOLVER

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdlib>
#include <cstdint>
#include <limits>
#include <map>
#include <numeric>
#include <optional>
#include <ranges>
#include <stdexcept>
#include <string_view>
#include <unordered_map>
#include <utility>
#include <vector>

#include <Eigen/Dense>

#include "simulation/elements.hpp"

namespace simulation::glue {

namespace {

using namespace elements;

// The point of the straight triangle a b c closest to p, as barycentric weights (Ericson, Real-Time
// Collision Detection, section 5.1.5).
std::array<double, 3> closest(const Vec3& p, const Vec3& a, const Vec3& b, const Vec3& c) {
  const Vec3 ab = sub(b, a);
  const Vec3 ac = sub(c, a);
  const Vec3 ap = sub(p, a);
  const double d1 = dot(ab, ap);
  const double d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) {
    return {1, 0, 0};
  }
  const Vec3 bp = sub(p, b);
  const double d3 = dot(ab, bp);
  const double d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) {
    return {0, 1, 0};
  }
  const double vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const double v = d1 / (d1 - d3);
    return {1 - v, v, 0};
  }
  const Vec3 cp = sub(p, c);
  const double d5 = dot(ab, cp);
  const double d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) {
    return {0, 0, 1};
  }
  const double vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const double w = d2 / (d2 - d6);
    return {1 - w, 0, w};
  }
  const double va = d3 * d6 - d5 * d4;
  if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) {
    const double w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
    return {0, 1 - w, w};
  }
  const double denom = 1 / (va + vb + vc);
  const double v = vb * denom;
  const double w = vc * denom;
  return {1 - v - w, v, w};
}

// The triangles of `to` by the cells of a uniform grid their corner boxes overlap. A triangle within `reach`
// of a point has its box within `reach` of it, so the cells round the point hold every triangle that can
// be glued to it, and only those within reach are ever kept.
class Grid {
 public:
  Grid(const std::vector<Body>& bodies, const Triangles& to, double reach) : reach_(reach) {
    boxes_.reserve(to.size());
    double extent = 0.0;
    for (const auto& [b, t] : to) {
      const TetMesh& mesh = *bodies[b].mesh;
      const Tri& tri = mesh.boundary[t];
      Box box{mesh.nodes[tri[0]], mesh.nodes[tri[0]]};
      for (std::size_t c = 1; c < 3; ++c) {
        for (std::size_t k = 0; k < 3; ++k) {
          box.low[k] = std::min(box.low[k], mesh.nodes[tri[c]][k]);
          box.high[k] = std::max(box.high[k], mesh.nodes[tri[c]][k]);
        }
      }
      for (std::size_t k = 0; k < 3; ++k) {
        origin_[k] = boxes_.empty() ? box.low[k] : std::min(origin_[k], box.low[k]);
        span_[k] = boxes_.empty() ? box.high[k] : std::max(span_[k], box.high[k]);
        extent += box.high[k] - box.low[k];
      }
      boxes_.push_back(box);
    }
    double widest = 0.0;
    for (std::size_t k = 0; k < 3; ++k) {
      widest = std::max(widest, span_[k] - origin_[k]);
    }
    // About one triangle a cell, and never more than a million cells along an axis.
    cell_ = std::max({reach, boxes_.empty() ? 1.0 : extent / (3.0 * static_cast<double>(boxes_.size())), widest * 1e-6, 1e-12});
    for (std::uint32_t i = 0; i < boxes_.size(); ++i) {
      const auto low = index(boxes_[i].low, 0.0);
      const auto high = index(boxes_[i].high, 0.0);
      for (std::int64_t x = low[0]; x <= high[0]; ++x) {
        for (std::int64_t y = low[1]; y <= high[1]; ++y) {
          for (std::int64_t z = low[2]; z <= high[2]; ++z) {
            cells_[key(x, y, z)].push_back(i);
          }
        }
      }
    }
  }

  // The ranks in `to`, ascending, of the triangles whose boxes lie within `reach` of `p`.
  void near(const Vec3& p, std::vector<std::uint32_t>& out) const {
    out.clear();
    const auto low = index(p, -reach_);
    const auto high = index(p, reach_);
    for (std::int64_t x = low[0]; x <= high[0]; ++x) {
      for (std::int64_t y = low[1]; y <= high[1]; ++y) {
        for (std::int64_t z = low[2]; z <= high[2]; ++z) {
          const auto found = cells_.find(key(x, y, z));
          if (found == cells_.end()) {
            continue;
          }
          for (const std::uint32_t i : found->second) {
            const Box& box = boxes_[i];
            if (p[0] >= box.low[0] - reach_ && p[0] <= box.high[0] + reach_ && p[1] >= box.low[1] - reach_ && p[1] <= box.high[1] + reach_ &&
                p[2] >= box.low[2] - reach_ && p[2] <= box.high[2] + reach_) {
              out.push_back(i);
            }
          }
        }
      }
    }
    std::ranges::sort(out);
    out.erase(std::unique(out.begin(), out.end()), out.end());
  }

 private:
  struct Box {
    Vec3 low;
    Vec3 high;
  };
  std::array<std::int64_t, 3> index(const Vec3& p, double offset) const {
    std::array<std::int64_t, 3> out{};
    for (std::size_t k = 0; k < 3; ++k) {
      out[k] = static_cast<std::int64_t>(std::floor((std::clamp(p[k] + offset, origin_[k] - cell_, span_[k] + cell_) - origin_[k]) / cell_));
    }
    return out;
  }
  static std::uint64_t key(std::int64_t x, std::int64_t y, std::int64_t z) {
    const auto part = [](std::int64_t v) { return static_cast<std::uint64_t>(v + 2) & 0x1FFFFF; };
    return part(x) << 42 | part(y) << 21 | part(z);
  }

  double reach_;
  double cell_ = 1.0;
  Vec3 origin_{};
  Vec3 span_{};
  std::vector<Box> boxes_;
  std::unordered_map<std::uint64_t, std::vector<std::uint32_t>> cells_;
};

// Each face against the other at half weight: neither side is the master, and the meshes need not match.
void pass(const std::vector<Body>& bodies, const std::vector<std::size_t>& first, const Triangles& from, const Triangles& to, double reach, bool second, std::size_t threads,
          bool full, std::vector<Pairing>& out) {
  const Grid grid(bodies, full ? Triangles{} : to, reach);
  std::vector<std::vector<Pairing>> found(from.size());
  parallelFor(from.size(), threads, [&](std::size_t f) {
    const auto& [b, t] = from[f];
    const TetMesh& mesh = *bodies[b].mesh;
    const Tri& tri = mesh.boundary[t];
    const double h = std::max({norm(sub(mesh.nodes[tri[1]], mesh.nodes[tri[0]])), norm(sub(mesh.nodes[tri[2]], mesh.nodes[tri[1]])),
                               norm(sub(mesh.nodes[tri[0]], mesh.nodes[tri[2]]))});
    std::vector<std::uint32_t> candidates;
    for (const auto& q : surfaceRule) {
      const SurfacePoint p = surfacePoint(mesh, tri, q.l);
      double best = std::numeric_limits<double>::max();
      std::pair<std::uint32_t, std::uint32_t> at{};
      std::array<double, 3> where{};
      if (full) {
        candidates.resize(to.size());
        std::iota(candidates.begin(), candidates.end(), std::uint32_t{0});
      } else {
        grid.near(p.x, candidates);
      }
      for (const std::uint32_t i : candidates) {
        const auto& [ob, ot] = to[i];
        const TetMesh& other = *bodies[ob].mesh;
        const Tri& o = other.boundary[ot];
        const std::array<double, 3> l = closest(p.x, other.nodes[o[0]], other.nodes[o[1]], other.nodes[o[2]]);
        Vec3 x{};
        for (std::size_t k = 0; k < 3; ++k) {
          x[k] = l[0] * other.nodes[o[0]][k] + l[1] * other.nodes[o[1]][k] + l[2] * other.nodes[o[2]][k];
        }
        const double d = norm(sub(x, p.x));
        if (d < best) {
          best = d;
          at = {ob, ot};
          where = l;
        }
      }
      if (!(best <= reach)) {
        continue;
      }
      const TetMesh& other = *bodies[at.first].mesh;
      const Tri& o = other.boundary[at.second];
      const SurfacePoint facing = surfacePoint(other, o, where);
      Pairing pairing;
      Term& term = pairing.term;
      term.body = b;
      term.other = at.first;
      term.weight = 0.5 * q.w / 2 * norm(p.normal);
      for (std::size_t k = 0; k < 6; ++k) {
        term.node[k] = first[b] + tri[k];
        term.shape[k] = p.n[k];
        term.node[6 + k] = first[at.first] + o[k];
        term.shape[6 + k] = -facing.n[k];
      }
      pairing.normal = unit(p.normal);
      pairing.gap = dot(pairing.normal, sub(facing.x, p.x));
      pairing.length = h;
      pairing.second = second;
      found[f].push_back(pairing);
    }
  });
  for (std::vector<Pairing>& points : found) {
    out.insert(out.end(), points.begin(), points.end());
  }
}

std::vector<Pairing> both(const std::vector<Body>& bodies, const std::vector<std::size_t>& first, const Triangles& from, const Triangles& to, double reach,
                          std::size_t threads, bool full) {
  std::vector<Pairing> out;
  reach = reach * (1 + 1e-9) + 1e-9;
  pass(bodies, first, from, to, reach, false, threads, full, out);
  pass(bodies, first, to, from, reach, true, threads, full, out);
  return out;
}

}  // namespace

namespace {

using Flat = std::array<double, 2>;

double twiceArea(const Flat& a, const Flat& b, const Flat& c) { return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]); }

// The part of `subject` inside the triangle `clip`, counterclockwise (Sutherland and Hodgman).
std::vector<Flat> clipped(const std::array<Flat, 3>& subject, const std::array<Flat, 3>& clip) {
  std::vector<Flat> out(subject.begin(), subject.end());
  for (std::size_t e = 0; e < 3 && !out.empty(); ++e) {
    const Flat& a = clip[e];
    const Flat& b = clip[(e + 1) % 3];
    const auto side = [&](const Flat& p) { return twiceArea(a, b, p); };
    std::vector<Flat> in;
    for (std::size_t k = 0; k < out.size(); ++k) {
      const Flat& p = out[k];
      const Flat& q = out[(k + 1) % out.size()];
      const double sp = side(p);
      const double sq = side(q);
      if (sp >= 0) {
        in.push_back(p);
      }
      if ((sp >= 0) != (sq >= 0)) {
        const double t = sp / (sp - sq);
        in.push_back({p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])});
      }
    }
    out = std::move(in);
  }
  return out;
}

std::array<double, 3> weightsIn(const std::array<Flat, 3>& t, const Flat& y) {
  const double whole = twiceArea(t[0], t[1], t[2]);
  std::array<double, 3> l = {twiceArea(y, t[1], t[2]) / whole, twiceArea(t[0], y, t[2]) / whole, twiceArea(t[0], t[1], y) / whole};
  double sum = 0.0;
  for (double& v : l) {
    v = std::clamp(v, 0.0, 1.0);
    sum += v;
  }
  for (double& v : l) {
    v /= sum;
  }
  return l;
}

}  // namespace

std::vector<Pairing> mortar(const std::vector<Body>& bodies, const std::vector<std::size_t>& first, const Triangles& from, const Triangles& to, double reach,
                            std::size_t threads) {
  reach = reach * (1 + 1e-9) + 1e-9;
  std::vector<Vec3> centres(from.size());
  double widest = 0.0;
  for (std::size_t f = 0; f < from.size(); ++f) {
    const TetMesh& mesh = *bodies[from[f].first].mesh;
    const Tri& tri = mesh.boundary[from[f].second];
    for (std::size_t k = 0; k < 3; ++k) {
      centres[f][k] = (mesh.nodes[tri[0]][k] + mesh.nodes[tri[1]][k] + mesh.nodes[tri[2]][k]) / 3;
    }
    for (const std::uint32_t node : tri) {
      widest = std::max(widest, norm(sub(mesh.nodes[node], centres[f])));
    }
  }
  const Grid grid(bodies, to, reach + widest);
  std::vector<std::vector<Pairing>> found(from.size());
  parallelFor(from.size(), threads, [&](std::size_t f) {
    const auto& [b, t] = from[f];
    const TetMesh& mesh = *bodies[b].mesh;
    const Tri& tri = mesh.boundary[t];
    const Vec3& origin = mesh.nodes[tri[0]];
    const Vec3 n0 = unit(cross(sub(mesh.nodes[tri[1]], origin), sub(mesh.nodes[tri[2]], origin)));
    const Vec3 e1 = unit(sub(mesh.nodes[tri[1]], origin));
    const Vec3 e2 = cross(n0, e1);
    const auto flat = [&](const Vec3& x) {
      const Vec3 d = sub(x, origin);
      return Flat{dot(d, e1), dot(d, e2)};
    };
    const std::array<Flat, 3> own = {flat(origin), flat(mesh.nodes[tri[1]]), flat(mesh.nodes[tri[2]])};
    const double area = twiceArea(own[0], own[1], own[2]);
    const double h = std::max({norm(sub(mesh.nodes[tri[1]], mesh.nodes[tri[0]])), norm(sub(mesh.nodes[tri[2]], mesh.nodes[tri[1]])),
                               norm(sub(mesh.nodes[tri[0]], mesh.nodes[tri[2]]))});
    std::vector<std::uint32_t> candidates;
    grid.near(centres[f], candidates);
    for (const std::uint32_t i : candidates) {
      const auto& [ob, ot] = to[i];
      const TetMesh& other = *bodies[ob].mesh;
      const Tri& o = other.boundary[ot];
      if (!(dot(cross(sub(other.nodes[o[1]], other.nodes[o[0]]), sub(other.nodes[o[2]], other.nodes[o[0]])), n0) < 0)) {
        continue;
      }
      const std::array<Flat, 3> theirs = {flat(other.nodes[o[0]]), flat(other.nodes[o[1]]), flat(other.nodes[o[2]])};
      const std::vector<Flat> piece = clipped(theirs, own);
      for (std::size_t k = 1; k + 1 < piece.size(); ++k) {
        const std::array<Flat, 3> part = {piece[0], piece[k], piece[k + 1]};
        const double share = std::abs(twiceArea(part[0], part[1], part[2])) / area;
        if (!(share > 1e-12)) {
          continue;
        }
        for (const auto& q : surfaceRule) {
          const Flat y{q.l[0] * part[0][0] + q.l[1] * part[1][0] + q.l[2] * part[2][0], q.l[0] * part[0][1] + q.l[1] * part[1][1] + q.l[2] * part[2][1]};
          const std::array<double, 3> mine = weightsIn(own, y);
          const SurfacePoint p = surfacePoint(mesh, tri, mine);
          const SurfacePoint facing = surfacePoint(other, o, weightsIn(theirs, y));
          const Vec3 across = sub(facing.x, p.x);
          if (!(norm(across) <= reach)) {
            continue;
          }
          Pairing pairing;
          Term& term = pairing.term;
          term.body = b;
          term.other = ob;
          term.weight = q.w * share * norm(p.normal) / 2;
          for (std::size_t c = 0; c < 6; ++c) {
            term.node[c] = first[b] + tri[c];
            term.shape[c] = p.n[c];
            term.node[6 + c] = first[ob] + o[c];
            term.shape[6 + c] = -facing.n[c];
          }
          pairing.normal = unit(p.normal);
          pairing.gap = dot(pairing.normal, across);
          pairing.length = h;
          pairing.corner = mine;
          pairing.source = static_cast<std::uint32_t>(f);
          found[f].push_back(pairing);
        }
      }
    }
  });
  std::vector<Pairing> out;
  for (std::vector<Pairing>& points : found) {
    out.insert(out.end(), points.begin(), points.end());
  }
  return out;
}

namespace {

std::vector<Term> glueTerms(const std::vector<Body>& bodies, const std::vector<std::size_t>& first, const Glue& glue, std::size_t threads, bool full) {
  std::vector<Term> out;
  for (const Pairing& pairing : both(bodies, first, glue.source, glue.target, glue.searchDistance, threads, full)) {
    out.push_back(pairing.term);
    out.back().weight *= penalty / pairing.length;
  }
  return out;
}

double meanLength(const std::vector<Body>& bodies, const Triangles& faces);

// The largest distance between a quadratic triangle of `faces` and the plane of its corners, by the
// offset of each midside node from the middle of its edge.
double facetSag(const std::vector<Body>& bodies, const Triangles& faces) {
  double sag = 0.0;
  for (const auto& [b, t] : faces) {
    const TetMesh& mesh = *bodies[b].mesh;
    const Tri& tri = mesh.boundary[t];
    for (std::size_t e = 0; e < 3; ++e) {
      const Vec3& a = mesh.nodes[tri[e]];
      const Vec3& c = mesh.nodes[tri[(e + 1) % 3]];
      const Vec3 middle{(a[0] + c[0]) / 2, (a[1] + c[1]) / 2, (a[2] + c[2]) / 2};
      sag = std::max(sag, norm(sub(mesh.nodes[tri[3 + e]], middle)));
    }
  }
  return sag;
}

[[noreturn]] void nowhere(const Glue& glue) {
  throw std::runtime_error(glue.name + " glues faces that are nowhere within its search distance of each other");
}

// A detected glue, whose faces were found touching on the geometry, with its search distance widened by
// the faceting of its two faces: the corner nodes of one lie on the surface, the flat triangles the other
// is searched on lie up to their sag inside it. At most a quarter of the finer element, so that a gap of
// the geometry is never closed; nothing for a glue the user gave, or one without sag.
std::optional<Glue> widened(const std::vector<Body>& bodies, const Glue& glue) {
  if (!glue.detected) {
    return std::nullopt;
  }
  const double sag = facetSag(bodies, glue.source) + facetSag(bodies, glue.target);
  const double cap = 0.25 * std::min(meanLength(bodies, glue.source), meanLength(bodies, glue.target));
  const double by = std::min(2 * sag, cap);
  if (!(by > 0.0)) {
    return std::nullopt;
  }
  Glue out = glue;
  out.searchDistance += by;
  return out;
}

std::vector<Term> search(const std::vector<Body>& bodies, const std::vector<std::size_t>& first, const std::vector<Glue>& glues, std::size_t threads, bool full) {
  std::vector<Term> out;
  for (const Glue& glue : glues) {
    std::vector<Term> found = glueTerms(bodies, first, glue, threads, full);
    if (found.empty()) {
      const auto wider = widened(bodies, glue);
      if (wider) {
        found = glueTerms(bodies, first, *wider, threads, full);
      }
      if (found.empty()) {
        nowhere(glue);
      }
    }
    out.insert(out.end(), found.begin(), found.end());
  }
  return out;
}

double meanLength(const std::vector<Body>& bodies, const Triangles& faces) {
  double sum = 0.0;
  for (const auto& [b, t] : faces) {
    const TetMesh& mesh = *bodies[b].mesh;
    const Tri& tri = mesh.boundary[t];
    sum += std::max({norm(sub(mesh.nodes[tri[1]], mesh.nodes[tri[0]])), norm(sub(mesh.nodes[tri[2]], mesh.nodes[tri[1]])), norm(sub(mesh.nodes[tri[0]], mesh.nodes[tri[2]]))});
  }
  return faces.empty() ? 0.0 : sum / static_cast<double>(faces.size());
}

// The modified quadratic basis of a tied triangle, a fifth of each edge function moved to each of its
// corners, so that every function has a positive integral and the dual basis exists (Popp, Wohlmuth, Gee
// and Wall, "Dual quadratic mortar finite element methods for 3D finite deformation contact", SIAM J. Sci.
// Comput. 34(4), 2012). Corners then edges ab, bc, ca, as `surfacePoint`.
constexpr double alpha = 0.2;
constexpr std::array<std::array<std::size_t, 2>, 3> edgeEnds = {{{0, 1}, {1, 2}, {2, 0}}};

std::array<double, 6> modified(const std::array<double, 6>& n) {
  std::array<double, 6> m{n[0], n[1], n[2], 0, 0, 0};
  for (std::size_t e = 0; e < 3; ++e) {
    m[3 + e] = (1 - 2 * alpha) * n[3 + e];
    m[edgeEnds[e][0]] += alpha * n[3 + e];
    m[edgeEnds[e][1]] += alpha * n[3 + e];
  }
  return m;
}

// The dual basis of one triangle, psi = D M^-1 N~ (`a` holds D M^-1), M the mass matrix of the modified
// basis and D its row sums, the integrals of N~ (`whole`): the integral of psi_i N~_j is D_ii if i == j,
// else 0. `surfaceRule` integrates M exactly on a straight triangle.
struct Dual {
  std::array<std::array<double, 6>, 6> a{};
  std::array<double, 6> whole{};
};

Dual dualOf(const TetMesh& mesh, const Tri& tri) {
  Eigen::Matrix<double, 6, 6> m = Eigen::Matrix<double, 6, 6>::Zero();
  for (const auto& q : surfaceRule) {
    const SurfacePoint p = surfacePoint(mesh, tri, q.l);
    const std::array<double, 6> n = modified(p.n);
    const double w = q.w * norm(p.normal) / 2;
    for (std::size_t i = 0; i < 6; ++i) {
      for (std::size_t j = 0; j < 6; ++j) {
        m(static_cast<Eigen::Index>(i), static_cast<Eigen::Index>(j)) += w * n[i] * n[j];
      }
    }
  }
  const Eigen::Matrix<double, 6, 6> inverse = m.ldlt().solve(Eigen::Matrix<double, 6, 6>::Identity());
  Dual out;
  for (std::size_t i = 0; i < 6; ++i) {
    const auto r = static_cast<Eigen::Index>(i);
    out.whole[i] = m.row(r).sum();
    for (std::size_t k = 0; k < 6; ++k) {
      out.a[i][k] = out.whole[i] * inverse(r, static_cast<Eigen::Index>(k));
    }
  }
  return out;
}

using Row = std::vector<std::pair<std::size_t, double>>;

void merge(Row& row) {
  std::ranges::sort(row, {}, &std::pair<std::size_t, double>::first);
  std::size_t kept = 0;
  for (std::size_t k = 0; k < row.size(); ++k) {
    if (kept > 0 && row[kept - 1].first == row[k].first) {
      row[kept - 1].second += row[k].second;
    } else {
      row[kept++] = row[k];
    }
  }
  row.resize(kept);
}

// The ties of the nodes of `from` to `to` by dual mortar: integral of psi_i (u_from - u_to) = 0 for each
// node i, psi_i its dual function, integrated on the pieces `mortar` cuts. The integrals of psi_i N~_j
// are lumped on the diagonal, exact where the pieces cover the triangle, so that the weights of a node sum
// to 1 whatever the cover. That gives the coefficients u~ of the modified basis; a corner moves as its
// own, an edge node as (1 - 2 alpha) its own plus alpha those of its two corners.
constexpr double weightBound = 3.0;
// The dual tie is unusable below `coverFloor`, past `weightBound` (a dual function covered only where it is
// small or negative), or for an edge node with a corner below `coverFloor`. A node not covered at all is left free.
constexpr double coverDefault = 0.5;

double coverFloor() {
  const char* given = std::getenv("MONGE3D_GLUE_COVER");
  return given != nullptr && *given != '\0' ? std::strtod(given, nullptr) : coverDefault;
}

void dualTies(const std::vector<Body>& bodies, const std::vector<std::size_t>& first, const Triangles& from, const Triangles& to, double reach,
              std::size_t threads, std::vector<Tie>& ties, std::vector<std::size_t>& missed) {
  const double floor = coverFloor();
  const std::vector<Pairing> points = mortar(bodies, first, from, to, reach, threads);
  std::vector<Dual> duals(from.size());
  parallelFor(from.size(), threads, [&](std::size_t f) { duals[f] = dualOf(*bodies[from[f].first].mesh, bodies[from[f].first].mesh->boundary[from[f].second]); });
  std::vector<std::size_t> nodes;
  for (const auto& [b, t] : from) {
    for (const std::uint32_t n : bodies[b].mesh->boundary[t]) {
      nodes.push_back(first[b] + n);
    }
  }
  std::ranges::sort(nodes);
  nodes.erase(std::unique(nodes.begin(), nodes.end()), nodes.end());
  const auto rank = [&](std::size_t node) { return static_cast<std::size_t>(std::ranges::lower_bound(nodes, node) - nodes.begin()); };
  const auto bodyOf = [&](std::size_t node) { return static_cast<std::uint32_t>(std::ranges::upper_bound(first, node) - first.begin() - 1); };
  constexpr std::size_t corner = std::numeric_limits<std::size_t>::max();
  std::vector<double> whole(nodes.size(), 0.0);
  std::vector<std::array<std::size_t, 2>> ends(nodes.size(), {corner, corner});
  for (std::size_t f = 0; f < from.size(); ++f) {
    const auto& [b, t] = from[f];
    const Tri& tri = bodies[b].mesh->boundary[t];
    for (std::size_t k = 0; k < 6; ++k) {
      whole[rank(first[b] + tri[k])] += duals[f].whole[k];
    }
    for (std::size_t e = 0; e < 3; ++e) {
      ends[rank(first[b] + tri[3 + e])] = {rank(first[b] + tri[edgeEnds[e][0]]), rank(first[b] + tri[edgeEnds[e][1]])};
    }
  }
  // The points come grouped by triangle of `from`, in its order.
  std::vector<std::size_t> start;
  for (std::size_t i = 0; i < points.size(); ++i) {
    if (i == 0 || points[i].source != points[i - 1].source) {
      start.push_back(i);
    }
  }
  start.push_back(points.size());
  std::vector<std::array<Row, 6>> local(start.size() - 1);
  std::vector<std::array<double, 6>> covered(start.size() - 1);
  parallelFor(start.size() - 1, threads, [&](std::size_t g) {
    const Dual& dual = duals[points[start[g]].source];
    covered[g] = {};
    for (std::size_t i = start[g]; i < start[g + 1]; ++i) {
      const Term& term = points[i].term;
      std::array<double, 6> own{};
      std::copy_n(term.shape.begin(), 6, own.begin());
      const std::array<double, 6> n = modified(own);
      for (std::size_t r = 0; r < 6; ++r) {
        double psi = 0.0;
        for (std::size_t k = 0; k < 6; ++k) {
          psi += dual.a[r][k] * n[k];
        }
        covered[g][r] += term.weight * psi;
        for (std::size_t c = 6; c < 12; ++c) {
          local[g][r].emplace_back(term.node[c], -term.weight * psi * term.shape[c]);
        }
      }
    }
    for (Row& row : local[g]) {
      merge(row);
    }
  });
  std::vector<Row> rows(nodes.size());
  std::vector<double> lumped(nodes.size(), 0.0);
  for (std::size_t g = 0; g + 1 < start.size(); ++g) {
    const Term& term = points[start[g]].term;
    for (std::size_t r = 0; r < 6; ++r) {
      const std::size_t i = rank(term.node[r]);
      lumped[i] += covered[g][r];
      rows[i].insert(rows[i].end(), local[g][r].begin(), local[g][r].end());
    }
  }
  std::vector<char> usable(nodes.size(), 0);
  parallelFor(nodes.size(), threads, [&](std::size_t i) {
    merge(rows[i]);
    if (whole[i] > 0 && lumped[i] > floor * whole[i]) {
      usable[i] = 1;
      for (auto& entry : rows[i]) {
        entry.second /= lumped[i];
      }
    }
  });
  ties.assign(nodes.size(), Tie{});
  std::vector<char> made(nodes.size(), 0);
  parallelFor(nodes.size(), threads, [&](std::size_t i) {
    Row row;
    if (ends[i][0] == corner) {
      if (usable[i] == 0) {
        return;
      }
      row = rows[i];
    } else {
      const auto [a, b] = ends[i];
      if (usable[i] == 0 || usable[a] == 0 || usable[b] == 0) {
        return;
      }
      for (const auto& [q, w] : rows[i]) {
        row.emplace_back(q, (1 - 2 * alpha) * w);
      }
      for (const std::size_t e : {a, b}) {
        for (const auto& [q, w] : rows[e]) {
          row.emplace_back(q, alpha * w);
        }
      }
      merge(row);
    }
    Tie& tie = ties[i];
    tie.node = nodes[i];
    tie.body = bodyOf(nodes[i]);
    std::map<std::uint32_t, double> share;
    double magnitude = 0.0;
    for (const auto& [q, w] : row) {
      if (std::abs(w) > 1e-12) {
        tie.master.push_back(q);
        tie.weight.push_back(w);
        share[bodyOf(q)] += std::abs(w);
        magnitude += std::abs(w);
      }
    }
    if (share.empty() || magnitude > weightBound) {
      tie = Tie{};
      return;
    }
    tie.other = std::ranges::max_element(share, {}, &std::pair<const std::uint32_t, double>::second)->first;
    made[i] = 1;
  });
  // A node covered in part whose dual tie is unusable moves as the closest point of the other face when
  // that lies within reach, and is otherwise missed, held by the penalty over its real overlap: left free,
  // a strip narrower than an element would be held by no tie, or by one row acting as a hinge.
  const Grid grid(bodies, to, reach);
  std::vector<char> beyond(nodes.size(), 0);
  parallelFor(nodes.size(), threads, [&](std::size_t i) {
    if (made[i] != 0 || rows[i].empty()) {
      return;
    }
    const std::uint32_t b = bodyOf(nodes[i]);
    const Vec3& x = bodies[b].mesh->nodes[nodes[i] - first[b]];
    std::vector<std::uint32_t> candidates;
    grid.near(x, candidates);
    double best = std::numeric_limits<double>::max();
    std::uint32_t at = 0;
    std::array<double, 3> where{};
    for (const std::uint32_t c : candidates) {
      const TetMesh& other = *bodies[to[c].first].mesh;
      const Tri& o = other.boundary[to[c].second];
      const std::array<double, 3> l = closest(x, other.nodes[o[0]], other.nodes[o[1]], other.nodes[o[2]]);
      Vec3 y{};
      for (std::size_t k = 0; k < 3; ++k) {
        y[k] = l[0] * other.nodes[o[0]][k] + l[1] * other.nodes[o[1]][k] + l[2] * other.nodes[o[2]][k];
      }
      if (const double d = norm(sub(y, x)); d < best) {
        best = d;
        at = c;
        where = l;
      }
    }
    if (!(best <= reach)) {
      beyond[i] = 1;
      return;
    }
    const auto& [ob, ot] = to[at];
    const TetMesh& other = *bodies[ob].mesh;
    const SurfacePoint facing = surfacePoint(other, other.boundary[ot], where);
    Tie& tie = ties[i];
    tie = Tie{};
    tie.node = nodes[i];
    tie.body = b;
    tie.other = ob;
    for (std::size_t k = 0; k < 6; ++k) {
      if (std::abs(facing.n[k]) > 1e-12) {
        tie.master.push_back(first[ob] + other.boundary[ot][k]);
        tie.weight.push_back(facing.n[k]);
      }
    }
    made[i] = 1;
  });
  for (std::size_t i = 0; i < nodes.size(); ++i) {
    if (beyond[i] != 0) {
      missed.push_back(nodes[i]);
    }
  }
  std::size_t kept = 0;
  for (std::size_t i = 0; i < nodes.size(); ++i) {
    if (made[i] != 0) {
      // A vector moved onto itself is left empty.
      if (kept != i) {
        ties[kept] = std::move(ties[i]);
      }
      ++kept;
    }
  }
  ties.resize(kept);
}

}  // namespace

namespace {

Bond bondOnce(const std::vector<Body>& bodies, const std::vector<std::size_t>& first, const std::vector<Glue>& glues, std::size_t threads, const std::vector<char>& held,
              std::vector<std::size_t>& failed) {
  const std::size_t nodeCount = bodies.empty() ? 0 : first[bodies.size() - 1] + bodies.back().mesh->nodes.size();
  // Candidates of every glue first: a node is tied only if no candidate has it for a master.
  std::vector<Tie> candidates;
  std::vector<std::uint32_t> glueOf;
  std::vector<std::vector<std::size_t>> missed(glues.size());
  for (std::size_t g = 0; g < glues.size(); ++g) {
    const Glue& glue = glues[g];
    // The finer face is tied, so that no node of it is left free between the nodes of the coarser.
    const bool fromSource = meanLength(bodies, glue.source) <= meanLength(bodies, glue.target);
    const Triangles& from = fromSource ? glue.source : glue.target;
    const Triangles& to = fromSource ? glue.target : glue.source;
    std::vector<Tie> made;
    dualTies(bodies, first, from, to, glue.searchDistance, threads, made, missed[g]);
    for (Tie& tie : made) {
      candidates.push_back(std::move(tie));
      glueOf.push_back(static_cast<std::uint32_t>(g));
    }
  }
  std::vector<char> master(nodeCount, 0);
  for (const Tie& tie : candidates) {
    for (const std::size_t m : tie.master) {
      master[m] = 1;
    }
  }
  // `MONGE3D_GLUE=penalty` keeps every glue as a penalty, for measurements against the ties.
  const char* mode = std::getenv("MONGE3D_GLUE");
  const bool penaltyOnly = mode != nullptr && std::string_view(mode) == "penalty";
  Bond out;
  out.tieOf.assign(nodeCount, untied);
  for (std::size_t k = 0; k < candidates.size(); ++k) {
    const std::size_t n = candidates[k].node;
    const auto components = static_cast<std::uint8_t>(7U & ~static_cast<unsigned>(held[n]));
    if (penaltyOnly || components == 0 || master[n] != 0 || out.tieOf[n] != untied) {
      missed[glueOf[k]].push_back(n);
      continue;
    }
    out.tieOf[n] = static_cast<std::uint32_t>(out.ties.size());
    out.ties.push_back(candidates[k]);
    out.ties.back().components = components;
  }
  std::vector<char> tiedByGlue(glues.size(), 0);
  for (const std::uint32_t g : glueOf) {
    tiedByGlue[g] = 1;
  }
  for (std::size_t g = 0; g < glues.size(); ++g) {
    if (missed[g].empty() && tiedByGlue[g] == 0) {
      failed.push_back(g);
      continue;
    }
    if (missed[g].empty()) {
      continue;
    }
    std::ranges::sort(missed[g]);
    missed[g].erase(std::unique(missed[g].begin(), missed[g].end()), missed[g].end());
    out.fallback += missed[g].size();
    const std::vector<Term> found = glueTerms(bodies, first, glues[g], threads, false);
    if (found.empty() && tiedByGlue[g] == 0) {
      out.fallback -= missed[g].size();
      failed.push_back(g);
      continue;
    }
    for (const Term& term : found) {
      const bool kept = std::ranges::any_of(std::views::iota(std::size_t{0}, term.node.size()),
                                            [&](std::size_t k) { return term.shape[k] != 0 && std::ranges::binary_search(missed[g], term.node[k]); });
      if (kept) {
        out.terms.push_back(term);
      }
    }
  }
  out.carriedStart.assign(nodeCount + 1, 0);
  for (const Tie& tie : out.ties) {
    for (const std::size_t m : tie.master) {
      ++out.carriedStart[m + 1];
    }
  }
  for (std::size_t n = 0; n < nodeCount; ++n) {
    out.carriedStart[n + 1] += out.carriedStart[n];
  }
  out.carried.resize(out.carriedStart.back());
  std::vector<std::size_t> cursor(out.carriedStart.begin(), out.carriedStart.end() - 1);
  for (std::size_t t = 0; t < out.ties.size(); ++t) {
    for (const std::size_t m : out.ties[t].master) {
      out.carried[cursor[m]++] = static_cast<std::uint32_t>(t);
    }
  }
  return out;
}

}  // namespace

Bond bond(const std::vector<Body>& bodies, const std::vector<std::size_t>& first, const std::vector<Glue>& glues, std::size_t threads, const std::vector<char>& held) {
  std::vector<std::size_t> failed;
  Bond out = bondOnce(bodies, first, glues, threads, held, failed);
  // A glue that found nothing is held by penalty terms at its widened distance, the ties of the others left
  // as they were made.
  for (const std::size_t g : failed) {
    const auto wider = widened(bodies, glues[g]);
    const std::vector<Term> found = wider ? glueTerms(bodies, first, *wider, threads, false) : std::vector<Term>{};
    if (found.empty()) {
      nowhere(glues[g]);
    }
    std::vector<std::size_t> nodes;
    for (const Term& term : found) {
      for (std::size_t k = 0; k < term.node.size(); ++k) {
        if (term.shape[k] != 0) {
          nodes.push_back(term.node[k]);
        }
      }
    }
    std::ranges::sort(nodes);
    out.fallback += static_cast<std::size_t>(std::ranges::distance(nodes.begin(), std::unique(nodes.begin(), nodes.end())));
    out.terms.insert(out.terms.end(), found.begin(), found.end());
    out.widened.push_back(glues[g].name);
  }
  return out;
}

std::vector<Pairing> pairings(const std::vector<Body>& bodies, const std::vector<std::size_t>& first, const Triangles& from, const Triangles& to, double reach,
                              std::size_t threads) {
  return both(bodies, first, from, to, reach, threads, false);
}

std::vector<Term> terms(const std::vector<Body>& bodies, const std::vector<std::size_t>& first, const std::vector<Glue>& glues, std::size_t threads) {
  return search(bodies, first, glues, threads, false);
}

std::vector<Term> termsByFullSearch(const std::vector<Body>& bodies, const std::vector<std::size_t>& first, const std::vector<Glue>& glues) {
  return search(bodies, first, glues, 1, true);
}

std::vector<std::size_t> groups(std::size_t bodies, const std::vector<Term>& terms, const std::vector<Tie>& ties) {
  std::vector<std::size_t> root(bodies);
  std::iota(root.begin(), root.end(), std::size_t{0});
  const auto find = [&](std::size_t b) {
    while (root[b] != b) {
      b = root[b] = root[root[b]];
    }
    return b;
  };
  const auto join = [&](std::size_t a, std::size_t b) {
    const std::size_t x = find(a);
    const std::size_t y = find(b);
    root[std::max(x, y)] = std::min(x, y);
  };
  for (const Term& term : terms) {
    join(term.body, term.other);
  }
  for (const Tie& tie : ties) {
    join(tie.body, tie.other);
  }
  for (std::size_t b = 0; b < bodies; ++b) {
    root[b] = find(b);
  }
  return root;
}

}  // namespace simulation::glue

#endif
