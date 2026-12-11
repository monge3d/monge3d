// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

// What the solvers share: the parabolic tetrahedron and triangle, their integration rules, threads and memory.
// Only included where MONGE3D_SOLVER is defined.

#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <limits>
#include <functional>
#include <string>
#include <thread>
#include <vector>

#include "simulation/simulation.hpp"

#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#undef near
#undef far
#else
#include <unistd.h>
#endif
#ifdef _OPENMP
#include <omp.h>
#endif

namespace simulation::elements {

using Mat3 = std::array<Vec3, 3>;

inline Vec3 sub(const Vec3& a, const Vec3& b) { return {a[0] - b[0], a[1] - b[1], a[2] - b[2]}; }
inline double dot(const Vec3& a, const Vec3& b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
inline Vec3 cross(const Vec3& a, const Vec3& b) { return {a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]}; }
inline Vec3 scaled(const Vec3& a, double s) { return {a[0] * s, a[1] * s, a[2] * s}; }
inline double norm(const Vec3& a) { return std::sqrt(dot(a, a)); }
inline Vec3 unit(const Vec3& a) {
  const double n = norm(a);
  return n > 0 ? scaled(a, 1 / n) : Vec3{};
}

inline constexpr std::array<std::array<std::size_t, 2>, 6> tetEdges = {{{0, 1}, {0, 2}, {0, 3}, {1, 2}, {1, 3}, {2, 3}}};

// Values and derivatives along the three reference coordinates of the ten shape functions at barycentric `l`.
inline void shapes(const std::array<double, 4>& l, std::array<double, 10>& n, std::array<Vec3, 10>& d) {
  // d l_k / d xi_m: l0 = 1 - xi - eta - zeta, l1 = xi, l2 = eta, l3 = zeta.
  static constexpr std::array<Vec3, 4> dl = {{{-1, -1, -1}, {1, 0, 0}, {0, 1, 0}, {0, 0, 1}}};
  for (std::size_t i = 0; i < 4; ++i) {
    n[i] = l[i] * (2 * l[i] - 1);
    d[i] = scaled(dl[i], 4 * l[i] - 1);
  }
  for (std::size_t e = 0; e < 6; ++e) {
    const std::size_t i = tetEdges[e][0];
    const std::size_t j = tetEdges[e][1];
    n[4 + e] = 4 * l[i] * l[j];
    for (std::size_t m = 0; m < 3; ++m) {
      d[4 + e][m] = 4 * (l[j] * dl[i][m] + l[i] * dl[j][m]);
    }
  }
}

// The gradients of the shape functions in space, and det J; det J <= 0 leaves `g` unset.
inline double gradients(const std::array<Vec3, 10>& x, const std::array<Vec3, 10>& d, std::array<Vec3, 10>& g) {
  Mat3 j{};
  for (std::size_t a = 0; a < 10; ++a) {
    for (std::size_t r = 0; r < 3; ++r) {
      for (std::size_t m = 0; m < 3; ++m) {
        j[r][m] += x[a][r] * d[a][m];
      }
    }
  }
  const double det = j[0][0] * (j[1][1] * j[2][2] - j[1][2] * j[2][1]) - j[0][1] * (j[1][0] * j[2][2] - j[1][2] * j[2][0]) +
                     j[0][2] * (j[1][0] * j[2][1] - j[1][1] * j[2][0]);
  if (!(det > 0)) {
    return det;
  }
  Mat3 inv{};
  inv[0][0] = (j[1][1] * j[2][2] - j[1][2] * j[2][1]) / det;
  inv[0][1] = (j[0][2] * j[2][1] - j[0][1] * j[2][2]) / det;
  inv[0][2] = (j[0][1] * j[1][2] - j[0][2] * j[1][1]) / det;
  inv[1][0] = (j[1][2] * j[2][0] - j[1][0] * j[2][2]) / det;
  inv[1][1] = (j[0][0] * j[2][2] - j[0][2] * j[2][0]) / det;
  inv[1][2] = (j[0][2] * j[1][0] - j[0][0] * j[1][2]) / det;
  inv[2][0] = (j[1][0] * j[2][1] - j[1][1] * j[2][0]) / det;
  inv[2][1] = (j[0][1] * j[2][0] - j[0][0] * j[2][1]) / det;
  inv[2][2] = (j[0][0] * j[1][1] - j[0][1] * j[1][0]) / det;
  // d N / d x_i = sum_m d N / d xi_m (J^-1)_{m i}
  for (std::size_t a = 0; a < 10; ++a) {
    for (std::size_t i = 0; i < 3; ++i) {
      g[a][i] = d[a][0] * inv[0][i] + d[a][1] * inv[1][i] + d[a][2] * inv[2][i];
    }
  }
  return det;
}

// Six points of degree 4 on the triangle, weights summing to 1.
struct TriPoint {
  std::array<double, 3> l;
  double w;
};
inline const std::array<TriPoint, 6> surfaceRule = [] {
  constexpr double a1 = 0.445948490915965;
  constexpr double b1 = 0.108103018168070;
  constexpr double w1 = 0.223381589678011;
  constexpr double a2 = 0.091576213509771;
  constexpr double b2 = 0.816847572980459;
  constexpr double w2 = 0.109951743655322;
  return std::array<TriPoint, 6>{{{.l = {b1, a1, a1}, .w = w1},
                                  {.l = {a1, b1, a1}, .w = w1},
                                  {.l = {a1, a1, b1}, .w = w1},
                                  {.l = {b2, a2, a2}, .w = w2},
                                  {.l = {a2, b2, a2}, .w = w2},
                                  {.l = {a2, a2, b2}, .w = w2}}};
}();

struct SurfacePoint {
  std::array<double, 6> n;
  Vec3 x;
  // Outward, its length the area element of the reference triangle.
  Vec3 normal;
};

inline SurfacePoint surfacePoint(const TetMesh& mesh, const Tri& tri, const std::array<double, 3>& l) {
  SurfacePoint p{};
  // Corners a, b, c then ab, bc, ca; s = l1, t = l2, l0 = 1 - s - t.
  static constexpr std::array<std::array<std::size_t, 2>, 3> mids = {{{0, 1}, {1, 2}, {2, 0}}};
  static constexpr std::array<std::array<double, 2>, 3> dl = {{{-1, -1}, {1, 0}, {0, 1}}};
  std::array<std::array<double, 2>, 6> d{};
  for (std::size_t i = 0; i < 3; ++i) {
    p.n[i] = l[i] * (2 * l[i] - 1);
    d[i] = {dl[i][0] * (4 * l[i] - 1), dl[i][1] * (4 * l[i] - 1)};
  }
  for (std::size_t e = 0; e < 3; ++e) {
    const std::size_t i = mids[e][0];
    const std::size_t j = mids[e][1];
    p.n[3 + e] = 4 * l[i] * l[j];
    d[3 + e] = {4 * (l[j] * dl[i][0] + l[i] * dl[j][0]), 4 * (l[j] * dl[i][1] + l[i] * dl[j][1])};
  }
  Vec3 xs{};
  Vec3 xt{};
  for (std::size_t a = 0; a < 6; ++a) {
    const Vec3& node = mesh.nodes[tri[a]];
    for (std::size_t k = 0; k < 3; ++k) {
      p.x[k] += p.n[a] * node[k];
      xs[k] += d[a][0] * node[k];
      xt[k] += d[a][1] * node[k];
    }
  }
  p.normal = cross(xs, xt);
  return p;
}

#ifdef MONGE3D_OPENBLAS
extern "C" void openblas_set_num_threads(int threads);
#endif

// The BLAS threads under CHOLMOD and AMGCL's OpenMP threads bounded as the element loops are: both
// otherwise take every hardware thread, past a container's CPU quota.
inline void solverThreads([[maybe_unused]] std::size_t threads) {
#ifdef MONGE3D_OPENBLAS
  openblas_set_num_threads(static_cast<int>(std::clamp<std::size_t>(threads, 1, 256)));
#endif
#ifdef _OPENMP
  omp_set_num_threads(static_cast<int>(std::clamp<std::size_t>(threads, 1, 256)));
#endif
}

inline void parallelFor(std::size_t count, std::size_t threads, const std::function<void(std::size_t)>& work) {
  const std::size_t used = std::max<std::size_t>(1, std::min(threads, count));
  if (used == 1) {
    for (std::size_t k = 0; k < count; ++k) {
      work(k);
    }
    return;
  }
  std::vector<std::thread> pool;
  pool.reserve(used - 1);
  const auto run = [&](std::size_t part) {
    for (std::size_t k = part * count / used; k < (part + 1) * count / used; ++k) {
      work(k);
    }
  };
  for (std::size_t part = 1; part < used; ++part) {
    pool.emplace_back(run, part);
  }
  run(0);
  for (auto& thread : pool) {
    thread.join();
  }
}

// Ranges of `grain` items handed in turn to up to `threads` threads, so that uneven items do not leave
// threads idle at the end.
inline void parallelRanges(std::size_t count, std::size_t threads, std::size_t grain, const std::function<void(std::size_t, std::size_t)>& work) {
  grain = std::max<std::size_t>(grain, 1);
  const std::size_t used = std::max<std::size_t>(1, std::min(threads, (count + grain - 1) / grain));
  if (used == 1) {
    if (count > 0) {
      work(0, count);
    }
    return;
  }
  std::atomic<std::size_t> next{0};
  const auto run = [&] {
    for (std::size_t from = next.fetch_add(grain); from < count; from = next.fetch_add(grain)) {
      work(from, std::min(count, from + grain));
    }
  };
  std::vector<std::thread> pool;
  pool.reserve(used - 1);
  for (std::size_t part = 1; part < used; ++part) {
    pool.emplace_back(run);
  }
  run();
  for (auto& thread : pool) {
    thread.join();
  }
}

// Sums of element terms into shared rows without locks: part `p` of `parts` adds to the nodes `n` with
// n % parts == p, each in the order of the elements, so that the sums are those of one thread.
inline void byOwner(std::size_t threads, const std::function<void(std::size_t part, std::size_t parts)>& work) {
  const std::size_t parts = std::max<std::size_t>(threads, 1);
  parallelRanges(parts, parts, 1, [&](std::size_t from, std::size_t to) {
    for (std::size_t part = from; part < to; ++part) {
      work(part, parts);
    }
  });
}

inline constexpr std::size_t chunk = 4096;

// What a supernodal Cholesky factor of a 3D elasticity stiffness takes with the solver's copies of the
// matrix, from the fill that nested dissection leaves in such meshes (n^(4/3)): 4.1 GB beyond the
// assembled matrix measured for 803 000 unknowns of a 12-body part, 64 bytes a unit with a margin.
inline double factorBytes(std::size_t unknowns) { return 64.0 * std::pow(static_cast<double>(unknowns), 4.0 / 3.0); }

// Factor and iterative solver sized to within 1 % of the free memory were killed by the system while
// they were made: their set-up peaks above the estimates (decision 421).
inline constexpr double solveMargin = 1.15;

inline double roomLeft(const SolveOptions& options) {
  return options.memoryLimit > 0 ? std::max(0.0, static_cast<double>(options.memoryLimit) - residentBytes()) : freeMemory();
}

inline double memoryBudget(const SolveOptions& options) { return options.memoryBudget > 0 ? static_cast<double>(options.memoryBudget) : roomLeft(options); }

inline std::string gigabytes(double bytes) {
  std::array<char, 32> text{};
  std::snprintf(text.data(), text.size(), "%.1f GB", bytes / 1e9);
  return text.data();
}

}  // namespace simulation::elements
