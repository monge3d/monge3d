// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Usage: solver-bench [--unknowns <n>] [--threads <t1,t2,...>] [--engine-aggregates] [--variants] [--no-direct] [--probe]
// Times each phase of a linear static solve on threads: a box 2 x 1 x 1 cut into cubes of six
// parabolic tetrahedra, held on x = 0, under a uniform body force; dimensionless stiffness
// (E = 1, nu = 0.3): synthetic, no material data. Phases: the sparsity pattern, the element
// matrices with a serial scatter as the engine does and with an atomic scatter, the product
// K u, AMGCL smoothed aggregation with CG (the engine's settings) under OpenMP, CHOLMOD supernodal
// with OpenBLAS threads, and the recovery of nodal von Mises stresses. A measuring tool, never
// shipped: `scripts/bench mesh-spike --solver` runs it in Release.
#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <map>
#include <sstream>
#include <string>
#include <thread>
#include <tuple>
#include <vector>

#include <dlfcn.h>
#include <sched.h>
#include <sys/stat.h>
#include <unistd.h>

#include <omp.h>

#include <amgcl/adapter/crs_tuple.hpp>
#include <amgcl/amg.hpp>
#include <amgcl/backend/builtin.hpp>
#include <amgcl/coarsening/smoothed_aggregation.hpp>
#include <amgcl/make_solver.hpp>
#include <amgcl/relaxation/chebyshev.hpp>
#include <amgcl/relaxation/damped_jacobi.hpp>
#include <amgcl/relaxation/ilu0.hpp>
#include <amgcl/relaxation/spai0.hpp>
#include <amgcl/solver/cg.hpp>
#include <cholmod.h>

#include "simulation/elements.hpp"

extern "C" char* openblas_get_config();
extern "C" int openblas_get_parallel();

namespace {

using simulation::Vec3;
using Clock = std::chrono::steady_clock;
using Tet = std::array<std::uint32_t, 10>;

double since(Clock::time_point start) { return std::chrono::duration<double>(Clock::now() - start).count(); }

std::string firstLine(const std::string& path) {
  std::ifstream in(path);
  std::string line;
  std::getline(in, line);
  return line;
}

double statusMegabytes(const char* key) {
  std::ifstream in("/proc/self/status");
  std::string line;
  const std::size_t length = std::strlen(key);
  while (std::getline(in, line)) {
    if (line.compare(0, length, key) == 0) {
      return std::atof(line.c_str() + length) / 1024.0;
    }
  }
  return 0.0;
}

// The CPUs a container's quota allows (cgroup v2 `cpu.max`), else those of the affinity mask.
std::size_t allowedCpus() {
  cpu_set_t set;
  CPU_ZERO(&set);
  std::size_t affinity = sched_getaffinity(0, sizeof set, &set) == 0 ? static_cast<std::size_t>(CPU_COUNT(&set)) : std::thread::hardware_concurrency();
  std::istringstream quota(firstLine("/sys/fs/cgroup/cpu.max"));
  std::string max;
  double period = 0;
  if (quota >> max >> period && max != "max" && period > 0) {
    affinity = std::min(affinity, static_cast<std::size_t>(std::ceil(std::atof(max.c_str()) / period)));
  }
  return std::max<std::size_t>(1, affinity);
}

double memoryLimitBytes() {
  const std::string max = firstLine("/sys/fs/cgroup/memory.max");
  if (!max.empty() && max != "max") {
    return std::atof(max.c_str());
  }
  return 0.5 * static_cast<double>(sysconf(_SC_PHYS_PAGES)) * static_cast<double>(sysconf(_SC_PAGE_SIZE));
}

void probe() {
  std::printf("cpus: hardware %u, allowed %zu, cpu.max \"%s\", memory.max \"%s\"\n", std::thread::hardware_concurrency(), allowedCpus(),
              firstLine("/sys/fs/cgroup/cpu.max").c_str(), firstLine("/sys/fs/cgroup/memory.max").c_str());
  std::printf("cpu: %s\n", [] {
    std::ifstream in("/proc/cpuinfo");
    std::string line;
    while (std::getline(in, line)) {
      if (line.starts_with("model name")) {
        return line.substr(line.find(':') + 2);
      }
    }
    return std::string("?");
  }().c_str());
  static constexpr std::array<const char*, 3> blasThreading = {"sequential", "pthreads", "OpenMP"};
  const int parallel = openblas_get_parallel();
  std::printf("openblas: %s, threading %s; OpenMP %d, max threads %d\n", openblas_get_config(), parallel >= 0 && parallel < 3 ? blasThreading.at(static_cast<std::size_t>(parallel)) : "?",
              _OPENMP, omp_get_max_threads());
  for (const char* device : {"/dev/dxg", "/dev/dri", "/dev/nvidia0", "/dev/nvidiactl", "/dev/kfd", "/usr/lib/wsl/lib"}) {
    struct stat info {};
    std::printf("gpu device %s: %s\n", device, ::stat(device, &info) == 0 ? "present" : "absent");
  }
  if (void* cl = dlopen("libOpenCL.so.1", RTLD_NOW)) {
    using PlatformIds = std::int32_t (*)(std::uint32_t, void**, std::uint32_t*);
    auto* platforms = reinterpret_cast<PlatformIds>(dlsym(cl, "clGetPlatformIDs"));
    std::uint32_t count = 0;
    const std::int32_t status = platforms != nullptr ? platforms(0, nullptr, &count) : -1;
    std::printf("opencl: loader found, clGetPlatformIDs %d, %u platforms\n", status, count);
  } else {
    std::printf("opencl: no libOpenCL.so.1 (%s)\n", dlerror());
  }
  if (void* cuda = dlopen("libcuda.so.1", RTLD_NOW)) {
    using Init = int (*)(unsigned);
    using Count = int (*)(int*);
    auto* init = reinterpret_cast<Init>(dlsym(cuda, "cuInit"));
    auto* devices = reinterpret_cast<Count>(dlsym(cuda, "cuDeviceGetCount"));
    int count = 0;
    const int status = init != nullptr ? init(0) : -1;
    if (status == 0 && devices != nullptr) {
      devices(&count);
    }
    std::printf("cuda driver: found, cuInit %d, %d devices\n", status, count);
  } else {
    std::printf("cuda driver: no libcuda.so.1\n");
  }
}

struct Problem {
  std::vector<Vec3> nodes;
  std::vector<Tet> tets;
  std::vector<char> held;
};

// `k` cubes across y and z, `2k` along x; the lattice of corners and mid-edge nodes has 2k + 1
// points across, each tetrahedron's mid-edge nodes falling on it.
Problem box(std::size_t k) {
  const std::size_t nx = 2 * k;
  const std::size_t lx = 2 * nx + 1;
  const std::size_t ly = 2 * k + 1;
  const double h = 0.5 / static_cast<double>(k);
  Problem p;
  p.nodes.resize(lx * ly * ly);
  p.held.resize(p.nodes.size(), 0);
  for (std::size_t l = 0; l < ly; ++l) {
    for (std::size_t j = 0; j < ly; ++j) {
      for (std::size_t i = 0; i < lx; ++i) {
        const std::size_t id = i + lx * (j + ly * l);
        p.nodes[id] = {h * static_cast<double>(i), h * static_cast<double>(j), h * static_cast<double>(l)};
        p.held[id] = static_cast<char>(i == 0);
      }
    }
  }
  using Point = std::array<std::size_t, 3>;
  const auto id = [&](const Point& q) { return static_cast<std::uint32_t>(q[0] + lx * (q[1] + ly * q[2])); };
  static constexpr std::array<std::array<std::size_t, 3>, 6> orders = {{{0, 1, 2}, {0, 2, 1}, {1, 0, 2}, {1, 2, 0}, {2, 0, 1}, {2, 1, 0}}};
  p.tets.reserve(6 * nx * k * k);
  for (std::size_t c = 0; c < k; ++c) {
    for (std::size_t b = 0; b < k; ++b) {
      for (std::size_t a = 0; a < nx; ++a) {
        for (const auto& order : orders) {
          std::array<Point, 4> corner{};
          corner[0] = {2 * a, 2 * b, 2 * c};
          for (std::size_t s = 0; s < 3; ++s) {
            corner[s + 1] = corner[s];
            corner[s + 1][order[s]] += 2;
          }
          // An odd order of axes walks the cube the other way round.
          if (order == orders[1] || order == orders[2] || order == orders[5]) {
            std::swap(corner[2], corner[3]);
          }
          Tet tet{};
          for (std::size_t v = 0; v < 4; ++v) {
            tet[v] = id(corner[v]);
          }
          for (std::size_t e = 0; e < 6; ++e) {
            const Point& u = corner[simulation::elements::tetEdges[e][0]];
            const Point& w = corner[simulation::elements::tetEdges[e][1]];
            tet[4 + e] = id({(u[0] + w[0]) / 2, (u[1] + w[1]) / 2, (u[2] + w[2]) / 2});
          }
          p.tets.push_back(tet);
        }
      }
    }
  }
  return p;
}

struct ElementMatrix {
  std::array<double, 900> k;
  std::array<double, 30> f;
};

bool element(const Problem& p, const Tet& tet, ElementMatrix& out) {
  constexpr double young = 1.0;
  constexpr double poisson = 0.3;
  constexpr double lambda = young * poisson / ((1 + poisson) * (1 - 2 * poisson));
  constexpr double mu = young / (2 * (1 + poisson));
  out.k.fill(0.0);
  out.f.fill(0.0);
  std::array<Vec3, 10> x{};
  for (std::size_t a = 0; a < 10; ++a) {
    x[a] = p.nodes[tet[a]];
  }
  for (const auto& l : simulation::stiffnessRule) {
    std::array<double, 10> n{};
    std::array<Vec3, 10> d{};
    std::array<Vec3, 10> g{};
    simulation::elements::shapes(l, n, d);
    const double det = simulation::elements::gradients(x, d, g);
    if (!(det > 0)) {
      return false;
    }
    const double w = det / 24;
    for (std::size_t a = 0; a < 10; ++a) {
      for (std::size_t c = 0; c < 10; ++c) {
        const double gg = simulation::elements::dot(g[a], g[c]);
        for (std::size_t i = 0; i < 3; ++i) {
          for (std::size_t j = 0; j < 3; ++j) {
            out.k[(3 * a + i) * 30 + 3 * c + j] += w * (lambda * g[a][i] * g[c][j] + mu * g[a][j] * g[c][i] + (i == j ? mu * gg : 0.0));
          }
        }
      }
      out.f[3 * a + 2] -= w * n[a];
    }
  }
  return true;
}

// The engine's layout: node rows of neighbours, row 3i + a holding 3 entries for each.
struct Assembled {
  std::vector<std::size_t> rowStart;
  std::vector<std::uint32_t> neighbours;
  std::vector<double> values;
  std::vector<double> force;
};

void pattern(const Problem& p, Assembled& s) {
  std::vector<std::uint64_t> pairs;
  pairs.reserve(p.tets.size() * 100);
  for (const Tet& tet : p.tets) {
    for (const std::uint32_t i : tet) {
      for (const std::uint32_t j : tet) {
        pairs.push_back((static_cast<std::uint64_t>(i) << 32U) | j);
      }
    }
  }
  std::ranges::sort(pairs);
  pairs.erase(std::unique(pairs.begin(), pairs.end()), pairs.end());
  s.rowStart.assign(p.nodes.size() + 1, 0);
  s.neighbours.reserve(pairs.size());
  for (const std::uint64_t pair : pairs) {
    ++s.rowStart[(pair >> 32U) + 1];
    s.neighbours.push_back(static_cast<std::uint32_t>(pair & 0xffffffffU));
  }
  for (std::size_t n = 0; n < p.nodes.size(); ++n) {
    s.rowStart[n + 1] += s.rowStart[n];
  }
}

template <typename Add>
void scatter(const Assembled& s, const Tet& tet, const ElementMatrix& m, std::vector<double>& values, std::vector<double>& force, const Add& add) {
  for (std::size_t a = 0; a < 10; ++a) {
    const std::size_t i = tet[a];
    const std::size_t degree = s.rowStart[i + 1] - s.rowStart[i];
    const auto begin = s.neighbours.begin() + static_cast<std::ptrdiff_t>(s.rowStart[i]);
    for (std::size_t c = 0; c < 10; ++c) {
      const auto slot = static_cast<std::size_t>(std::lower_bound(begin, begin + static_cast<std::ptrdiff_t>(degree), tet[c]) - begin);
      for (std::size_t r = 0; r < 3; ++r) {
        const std::size_t base = 9 * s.rowStart[i] + r * 3 * degree + 3 * slot;
        for (std::size_t q = 0; q < 3; ++q) {
          add(values[base + q], m.k[(3 * a + r) * 30 + 3 * c + q]);
        }
      }
    }
    for (std::size_t r = 0; r < 3; ++r) {
      add(force[3 * i + r], m.f[3 * a + r]);
    }
  }
}

void clear(const Problem& p, Assembled& s) {
  s.values.assign(9 * s.neighbours.size(), 0.0);
  s.force.assign(3 * p.nodes.size(), 0.0);
}

// Element matrices by chunks on threads, each chunk scattered on the calling thread, as `assemble`.
void assembleSerialScatter(const Problem& p, Assembled& s, std::size_t threads) {
  clear(p, s);
  std::vector<ElementMatrix> buffer(simulation::elements::chunk);
  const auto plain = [](double& to, double v) { to += v; };
  for (std::size_t from = 0; from < p.tets.size(); from += simulation::elements::chunk) {
    const std::size_t count = std::min(simulation::elements::chunk, p.tets.size() - from);
    simulation::elements::parallelFor(count, threads, [&](std::size_t k) { element(p, p.tets[from + k], buffer[k]); });
    for (std::size_t k = 0; k < count; ++k) {
      scatter(s, p.tets[from + k], buffer[k], s.values, s.force, plain);
    }
  }
}

void assembleAtomicScatter(const Problem& p, Assembled& s, std::size_t threads) {
  clear(p, s);
  const auto atomic = [](double& to, double v) { std::atomic_ref<double>(to).fetch_add(v, std::memory_order_relaxed); };
  simulation::elements::parallelFor(threads, threads, [&](std::size_t part) {
    ElementMatrix m{};
    for (std::size_t e = part * p.tets.size() / threads; e < (part + 1) * p.tets.size() / threads; ++e) {
      element(p, p.tets[e], m);
      scatter(s, p.tets[e], m, s.values, s.force, atomic);
    }
  });
}

struct Reduced {
  std::vector<int> ptr;
  std::vector<int> col;
  std::vector<double> val;
  std::vector<double> rhs;
  std::vector<std::ptrdiff_t> index;
  std::vector<double> nullspace;
};

Reduced reduce(const Problem& p, const Assembled& s) {
  Reduced r;
  const std::size_t dofs = 3 * p.nodes.size();
  r.index.assign(dofs, -1);
  std::ptrdiff_t next = 0;
  for (std::size_t d = 0; d < dofs; ++d) {
    if (p.held[d / 3] == 0) {
      r.index[d] = next++;
    }
  }
  const auto n = static_cast<std::size_t>(next);
  r.ptr.assign(n + 1, 0);
  r.rhs.assign(n, 0.0);
  r.col.reserve(s.values.size());
  r.val.reserve(s.values.size());
  for (std::size_t d = 0; d < dofs; ++d) {
    if (r.index[d] < 0) {
      continue;
    }
    const auto row = static_cast<std::size_t>(r.index[d]);
    r.rhs[row] = s.force[d];
    const std::size_t i = d / 3;
    const std::size_t degree = s.rowStart[i + 1] - s.rowStart[i];
    const std::size_t base = 9 * s.rowStart[i] + (d % 3) * 3 * degree;
    for (std::size_t e = 0; e < 3 * degree; ++e) {
      const std::size_t column = 3 * std::size_t{s.neighbours[s.rowStart[i] + e / 3]} + e % 3;
      if (r.index[column] >= 0) {
        r.col.push_back(static_cast<int>(r.index[column]));
        r.val.push_back(s.values[base + e]);
      }
    }
    r.ptr[row + 1] = static_cast<int>(r.col.size());
  }
  r.nullspace.assign(6 * n, 0.0);
  for (std::size_t i = 0; i < p.nodes.size(); ++i) {
    const Vec3 x = simulation::elements::sub(p.nodes[i], {1.0, 0.5, 0.5});
    const std::array<Vec3, 6> mode = {{{1, 0, 0}, {0, 1, 0}, {0, 0, 1}, {0, -x[2], x[1]}, {x[2], 0, -x[0]}, {-x[1], x[0], 0}}};
    for (std::size_t c = 0; c < 3; ++c) {
      if (r.index[3 * i + c] >= 0) {
        for (std::size_t j = 0; j < 6; ++j) {
          r.nullspace[static_cast<std::size_t>(r.index[3 * i + c]) * 6 + j] = mode[j][c];
        }
      }
    }
  }
  return r;
}

double residual(const Reduced& r, const std::vector<double>& x) {
  double top = 0;
  double bottom = 0;
  for (std::size_t row = 0; row + 1 < r.ptr.size(); ++row) {
    double y = 0;
    for (auto e = static_cast<std::size_t>(r.ptr[row]); e < static_cast<std::size_t>(r.ptr[row + 1]); ++e) {
      y += r.val[e] * x[static_cast<std::size_t>(r.col[e])];
    }
    top += (y - r.rhs[row]) * (y - r.rhs[row]);
    bottom += r.rhs[row] * r.rhs[row];
  }
  return std::sqrt(top / bottom);
}

// Gigabytes per second the product K x moves (values, columns, row pointers, x read once, y written).
double spmv(const Reduced& r, int threads) {
  const auto n = static_cast<std::ptrdiff_t>(r.rhs.size());
  std::vector<double> x(r.rhs.size(), 1.0);
  std::vector<double> y(r.rhs.size(), 0.0);
  omp_set_num_threads(threads);
  constexpr int repeats = 10;
  const auto start = Clock::now();
  for (int k = 0; k < repeats; ++k) {
#pragma omp parallel for schedule(static)
    for (std::ptrdiff_t row = 0; row < n; ++row) {
      double sum = 0;
      for (int e = r.ptr[static_cast<std::size_t>(row)]; e < r.ptr[static_cast<std::size_t>(row) + 1]; ++e) {
        sum += r.val[static_cast<std::size_t>(e)] * x[static_cast<std::size_t>(r.col[static_cast<std::size_t>(e)])];
      }
      y[static_cast<std::size_t>(row)] = sum;
    }
  }
  const double seconds = since(start) / repeats;
  const double bytes = static_cast<double>(r.val.size()) * 12.0 + static_cast<double>(r.rhs.size()) * 20.0;
  return bytes / seconds / 1e9;
}

void recover(const Problem& p, const std::vector<double>& u, std::vector<double>& stress, std::size_t threads) {
  constexpr double poisson = 0.3;
  constexpr double lambda = poisson / ((1 + poisson) * (1 - 2 * poisson));
  constexpr double mu = 1 / (2 * (1 + poisson));
  stress.assign(p.nodes.size(), 0.0);
  std::vector<double> count(p.nodes.size(), 0.0);
  static const std::array<std::array<double, 4>, 10> at = [] {
    std::array<std::array<double, 4>, 10> l{};
    for (std::size_t a = 0; a < 4; ++a) {
      l[a][a] = 1;
    }
    for (std::size_t e = 0; e < 6; ++e) {
      l[4 + e][simulation::elements::tetEdges[e][0]] = 0.5;
      l[4 + e][simulation::elements::tetEdges[e][1]] = 0.5;
    }
    return l;
  }();
  simulation::elements::parallelFor(threads, threads, [&](std::size_t part) {
    for (std::size_t e = part * p.tets.size() / threads; e < (part + 1) * p.tets.size() / threads; ++e) {
      const Tet& tet = p.tets[e];
      std::array<Vec3, 10> x{};
      for (std::size_t a = 0; a < 10; ++a) {
        x[a] = p.nodes[tet[a]];
      }
      for (std::size_t point = 0; point < 10; ++point) {
        std::array<double, 10> n{};
        std::array<Vec3, 10> d{};
        std::array<Vec3, 10> g{};
        simulation::elements::shapes(at[point], n, d);
        simulation::elements::gradients(x, d, g);
        std::array<std::array<double, 3>, 3> grad{};
        for (std::size_t a = 0; a < 10; ++a) {
          for (std::size_t i = 0; i < 3; ++i) {
            for (std::size_t j = 0; j < 3; ++j) {
              grad[i][j] += u[3 * std::size_t{tet[a]} + i] * g[a][j];
            }
          }
        }
        const double trace = grad[0][0] + grad[1][1] + grad[2][2];
        std::array<double, 6> s{};
        for (std::size_t i = 0; i < 3; ++i) {
          s[i] = lambda * trace + 2 * mu * grad[i][i];
        }
        s[3] = mu * (grad[0][1] + grad[1][0]);
        s[4] = mu * (grad[1][2] + grad[2][1]);
        s[5] = mu * (grad[0][2] + grad[2][0]);
        const double vm = std::sqrt(0.5 * ((s[0] - s[1]) * (s[0] - s[1]) + (s[1] - s[2]) * (s[1] - s[2]) + (s[2] - s[0]) * (s[2] - s[0])) + 3 * (s[3] * s[3] + s[4] * s[4] + s[5] * s[5]));
        std::atomic_ref<double>(stress[tet[point]]).fetch_add(vm, std::memory_order_relaxed);
        std::atomic_ref<double>(count[tet[point]]).fetch_add(1.0, std::memory_order_relaxed);
      }
    }
  });
  for (std::size_t i = 0; i < stress.size(); ++i) {
    stress[i] /= std::max(1.0, count[i]);
  }
}

std::vector<std::size_t> threadList(const std::string& given) {
  std::vector<std::size_t> list;
  if (!given.empty()) {
    std::istringstream in(given);
    std::string item;
    while (std::getline(in, item, ',')) {
      list.push_back(static_cast<std::size_t>(std::max(1, std::atoi(item.c_str()))));
    }
    return list;
  }
  const std::size_t allowed = allowedCpus();
  list = {1, 2, 4, allowed};
  std::ranges::sort(list);
  list.erase(std::unique(list.begin(), list.end()), list.end());
  return list;
}

struct Table {
  std::vector<std::size_t> threads;
  std::map<std::string, std::map<std::size_t, std::string>> rows;
  std::vector<std::string> order;
  void put(const std::string& row, std::size_t t, const std::string& cell) {
    if (!rows.contains(row)) {
      order.push_back(row);
    }
    rows[row][t] = cell;
    std::printf("  %s, %zu threads: %s (rss %.0f MB, peak %.0f MB)\n", row.c_str(), t, cell.c_str(), statusMegabytes("VmRSS:"), statusMegabytes("VmHWM:"));
    std::fflush(stdout);
  }
  void print() const {
    std::printf("| phase |");
    for (const std::size_t t : threads) {
      std::printf(" %zu |", t);
    }
    std::printf("\n|---|");
    for (std::size_t k = 0; k < threads.size(); ++k) {
      std::printf("---|");
    }
    std::printf("\n");
    for (const std::string& row : order) {
      std::printf("| %s |", row.c_str());
      for (const std::size_t t : threads) {
        const auto& cells = rows.at(row);
        const auto found = cells.find(t);
        std::printf(" %s |", found != cells.end() ? found->second.c_str() : "");
      }
      std::printf("\n");
    }
  }
};

std::string seconds(double s, double base) {
  std::array<char, 64> text{};
  if (base > 0) {
    std::snprintf(text.data(), text.size(), "%.2f s (x%.1f)", s, base / s);
  } else {
    std::snprintf(text.data(), text.size(), "%.2f s", s);
  }
  return text.data();
}

void runDirect(const Reduced& r, Table& table, const std::vector<double>& reference) {
  cholmod_common common;
  cholmod_start(&common);
  common.supernodal = CHOLMOD_SUPERNODAL;
  cholmod_sparse a{};
  const auto n = r.rhs.size();
  a.nrow = n;
  a.ncol = n;
  a.nzmax = r.val.size();
  a.p = const_cast<int*>(r.ptr.data());
  a.i = const_cast<int*>(r.col.data());
  a.x = const_cast<double*>(r.val.data());
  // The rows of a symmetric matrix are its columns: the row storage is read as columns, lower half.
  a.stype = -1;
  a.itype = CHOLMOD_INT;
  a.xtype = CHOLMOD_REAL;
  a.dtype = CHOLMOD_DOUBLE;
  a.sorted = 1;
  a.packed = 1;
  auto start = Clock::now();
  cholmod_factor* factor = cholmod_analyze(&a, &common);
  const double analyse = since(start);
  if (factor == nullptr) {
    std::printf("  cholmod: analysis failed (status %d)\n", common.status);
    cholmod_finish(&common);
    return;
  }
  const double needed = common.lnz * 8.0 * 1.3;
  const double free = memoryLimitBytes() - statusMegabytes("VmRSS:") * 1048576.0;
  std::printf("  cholmod: analysis %.2f s, ordering %d, nnz(L) %.3g, %.3g flops, factor needs about %.1f GB of %.1f GB left\n", analyse, common.selected, common.lnz, common.fl,
              needed / 1e9, free / 1e9);
  table.put("cholmod analysis (serial)", table.threads.front(), seconds(analyse, 0));
  if (needed > 0.8 * free) {
    std::printf("  cholmod: factorization skipped, it would not fit\n");
  } else {
    double base = 0;
    for (const std::size_t t : table.threads) {
      // Past about 10 GFlop/s a core: a factorization of more than ten minutes is left out.
      if (common.fl / (1e10 * static_cast<double>(t)) > 600) {
        table.put("cholmod factorization", t, "skipped");
        continue;
      }
      simulation::elements::solverThreads(t);
      omp_set_num_threads(static_cast<int>(t));
      start = Clock::now();
      const int ok = cholmod_factorize(&a, factor, &common);
      const double factorize = since(start);
      if (ok == 0 || common.status != CHOLMOD_OK) {
        table.put("cholmod factorization", t, "failed " + std::to_string(common.status));
        break;
      }
      base = t == 1 ? factorize : base;
      std::array<char, 32> rate{};
      std::snprintf(rate.data(), rate.size(), ", %.0f GF/s", common.fl / factorize / 1e9);
      table.put("cholmod factorization", t, seconds(factorize, base) + rate.data());
      cholmod_dense* b = cholmod_zeros(n, 1, CHOLMOD_REAL, &common);
      std::copy(r.rhs.begin(), r.rhs.end(), static_cast<double*>(b->x));
      start = Clock::now();
      cholmod_dense* x = cholmod_solve(CHOLMOD_A, factor, b, &common);
      const double solve = since(start);
      const std::vector<double> solution(static_cast<double*>(x->x), static_cast<double*>(x->x) + n);
      double difference = 0;
      double size = 0;
      for (std::size_t k = 0; k < n; ++k) {
        difference = std::max(difference, std::abs(solution[k] - reference[k]));
        size = std::max(size, std::abs(solution[k]));
      }
      std::array<char, 64> check{};
      std::snprintf(check.data(), check.size(), ", residual %.1e, off AMG by %.1e", residual(r, solution), difference / size);
      table.put("cholmod solve", t, seconds(solve, 0) + check.data());
      cholmod_free_dense(&x, &common);
      cholmod_free_dense(&b, &common);
    }
  }
  cholmod_free_factor(&factor, &common);
  cholmod_finish(&common);
}

// One preconditioner's setup and solve on `threads`, its smoother `Relaxation`.
template <template <class> class Relaxation>
void variant(const Reduced& r, const std::string& label, double strong, std::size_t block, std::size_t threads, Table& table) {
  using Backend = amgcl::backend::builtin<double>;
  using Solver = amgcl::make_solver<amgcl::amg<Backend, amgcl::coarsening::smoothed_aggregation, Relaxation>, amgcl::solver::cg<Backend>>;
  omp_set_num_threads(static_cast<int>(threads));
  typename Solver::params prm;
  prm.solver.tol = 1e-8;
  prm.solver.maxiter = 3000;
  prm.precond.coarsening.nullspace.cols = 6;
  prm.precond.coarsening.nullspace.B = r.nullspace;
  prm.precond.coarsening.aggr.block_size = block;
  prm.precond.coarsening.aggr.eps_strong = static_cast<float>(strong);
  const auto size = static_cast<std::ptrdiff_t>(r.rhs.size());
  auto start = Clock::now();
  const Solver solver(std::tie(size, r.ptr, r.col, r.val), prm);
  const double setup = since(start);
  std::vector<double> x(r.rhs.size(), 0.0);
  start = Clock::now();
  const auto [iterations, error] = solver(r.rhs, x);
  std::array<char, 96> cell{};
  std::snprintf(cell.data(), cell.size(), "setup %.2f s, solve %.2f s, %zu iterations, error %.0e", setup, since(start), iterations, error);
  table.put(label, threads, cell.data());
}

// The strong smoothers on every thread count, the weak ones on the allowed CPUs alone; aggregates of
// single unknowns are left out past half a million unknowns, where their hierarchy outgrew 9 GB.
void variants(const Reduced& r, Table& table) {
  const std::size_t all = table.threads.back();
  for (const std::size_t t : table.threads) {
    variant<amgcl::relaxation::chebyshev>(r, "Chebyshev, nodes, eps_strong 0", 0.0, 3, t, table);
  }
  for (const std::size_t t : table.threads) {
    variant<amgcl::relaxation::ilu0>(r, "ILU(0), nodes, eps_strong 0", 0.0, 3, t, table);
  }
  variant<amgcl::relaxation::chebyshev>(r, "Chebyshev, nodes, eps_strong 0.08", 0.08, 3, all, table);
  variant<amgcl::relaxation::ilu0>(r, "ILU(0), nodes, eps_strong 0.08", 0.08, 3, all, table);
  if (r.rhs.size() > 1000000) {
    return;
  }
  variant<amgcl::relaxation::damped_jacobi>(r, "damped Jacobi, nodes, eps_strong 0", 0.0, 3, all, table);
  variant<amgcl::relaxation::spai0>(r, "spai0, aggregates of nodes", 0.08, 3, all, table);
  if (r.rhs.size() < 500000) {
    variant<amgcl::relaxation::spai0>(r, "spai0, aggregates of unknowns (engine)", 0.08, 1, all, table);
  }
}

}  // namespace

static int run(int argc, char** argv) {
  std::size_t target = 200000;
  std::string threadsGiven;
  bool direct = true;
  bool engineAggregates = false;
  bool smoothers = false;
  for (int k = 1; k < argc; ++k) {
    const std::string arg = argv[k];
    if (arg == "--unknowns" && k + 1 < argc) {
      target = static_cast<std::size_t>(std::atof(argv[++k]));
    } else if (arg == "--threads" && k + 1 < argc) {
      threadsGiven = argv[++k];
    } else if (arg == "--variants") {
      smoothers = true;
    } else if (arg == "--engine-aggregates") {
      engineAggregates = true;
    } else if (arg == "--no-direct") {
      direct = false;
    } else if (arg == "--probe") {
      probe();
      return 0;
    } else {
      std::fprintf(stderr, "usage: solver-bench [--unknowns <n>] [--threads <t1,t2,...>] [--engine-aggregates] [--variants] [--no-direct] [--probe]\n");
      return 2;
    }
  }
  // About 48 k^3 unknowns for k cubes across.
  const auto k = static_cast<std::size_t>(std::max(2.0, std::round(std::cbrt(static_cast<double>(target) / 48.0))));
  auto start = Clock::now();
  const Problem p = box(k);
  const double meshing = since(start);
  Table table;
  table.threads = threadList(threadsGiven);

  Assembled s;
  start = Clock::now();
  pattern(p, s);
  table.put("sparsity pattern (serial)", 1, seconds(since(start), 0));
  std::printf("box of %zu cubes across: %zu nodes, %zu tetrahedra, %zu neighbour pairs, built in %.2f s\n", k, p.nodes.size(), p.tets.size(), s.neighbours.size(), meshing);

  std::vector<double> reference;
  double base = 0;
  for (const std::size_t t : table.threads) {
    start = Clock::now();
    assembleSerialScatter(p, s, t);
    const double serial = since(start);
    base = t == 1 ? serial : base;
    table.put("assembly, serial scatter (engine)", t, seconds(serial, base));
    if (reference.empty()) {
      reference = s.values;
    }
  }
  double atomicBase = 0;
  for (const std::size_t t : table.threads) {
    start = Clock::now();
    assembleAtomicScatter(p, s, t);
    const double atomic = since(start);
    atomicBase = t == 1 ? atomic : atomicBase;
    double difference = 0;
    double size = 0;
    for (std::size_t e = 0; e < reference.size(); ++e) {
      difference = std::max(difference, std::abs(s.values[e] - reference[e]));
      size = std::max(size, std::abs(reference[e]));
    }
    std::array<char, 32> check{};
    std::snprintf(check.data(), check.size(), ", off by %.0e", difference / size);
    table.put("assembly, atomic scatter", t, seconds(atomic, atomicBase) + check.data());
  }
  reference = {};

  start = Clock::now();
  Reduced r = reduce(p, s);
  table.put("held unknowns removed (serial)", 1, seconds(since(start), 0));
  s.values = {};
  s.values.shrink_to_fit();
  const std::size_t n = r.rhs.size();
  std::printf("aggregates of %s\n", engineAggregates ? "unknowns (engine)" : "nodes");
  std::printf("unknowns %zu, nonzeros %zu (%.1f per row), %.2f GB as rows\n", n, r.val.size(), static_cast<double>(r.val.size()) / static_cast<double>(n),
              static_cast<double>(r.val.size()) * 12e-9);
  std::fflush(stdout);

  for (const std::size_t t : table.threads) {
    std::array<char, 32> rate{};
    std::snprintf(rate.data(), rate.size(), "%.1f GB/s", spmv(r, static_cast<int>(t)));
    table.put("K x, bandwidth", t, rate.data());
  }

  if (smoothers) {
    variants(r, table);
    table.print();
    return 0;
  }
  using Backend = amgcl::backend::builtin<double>;
  using Solver = amgcl::make_solver<amgcl::amg<Backend, amgcl::coarsening::smoothed_aggregation, amgcl::relaxation::spai0>, amgcl::solver::cg<Backend>>;
  std::vector<double> x(n, 0.0);
  double setupBase = 0;
  double solveBase = 0;
  for (const std::size_t t : table.threads) {
    omp_set_num_threads(static_cast<int>(t));
    Solver::params prm;
    prm.solver.tol = 1e-8;
    prm.solver.maxiter = 5000;
    prm.precond.coarsening.nullspace.cols = 6;
    prm.precond.coarsening.nullspace.B = r.nullspace;
    // Aggregates of whole nodes; `--engine-aggregates` keeps the engine's aggregates of single unknowns.
    prm.precond.coarsening.aggr.block_size = engineAggregates ? 1 : 3;
    const auto size = static_cast<std::ptrdiff_t>(n);
    start = Clock::now();
    const Solver solver(std::tie(size, r.ptr, r.col, r.val), prm);
    const double setup = since(start);
    setupBase = t == 1 ? setup : setupBase;
    table.put("amg setup", t, seconds(setup, setupBase));
    std::ranges::fill(x, 0.0);
    start = Clock::now();
    const auto [iterations, error] = solver(r.rhs, x);
    const double solve = since(start);
    solveBase = t == 1 ? solve : solveBase;
    std::array<char, 64> detail{};
    std::snprintf(detail.data(), detail.size(), ", %zu iterations, %.0f ms each", iterations, 1e3 * solve / static_cast<double>(std::max<std::size_t>(1, iterations)));
    table.put("amg-cg solve", t, seconds(solve, solveBase) + detail.data());
  }
  std::printf("  amg residual %.1e\n", residual(r, x));

  if (direct) {
    runDirect(r, table, x);
  }

  std::vector<double> u(3 * p.nodes.size(), 0.0);
  for (std::size_t d = 0; d < u.size(); ++d) {
    if (r.index[d] >= 0) {
      u[d] = x[static_cast<std::size_t>(r.index[d])];
    }
  }
  r = {};
  std::vector<double> stress;
  double recoverBase = 0;
  for (const std::size_t t : table.threads) {
    start = Clock::now();
    recover(p, u, stress, t);
    const double recovery = since(start);
    recoverBase = t == 1 ? recovery : recoverBase;
    table.put("stress recovery", t, seconds(recovery, recoverBase));
  }
  std::printf("max von Mises %.4g\n\n## %zu unknowns, %zu nodes, %zu tetrahedra\n\n", *std::ranges::max_element(stress), n, p.nodes.size(), p.tets.size());
  table.print();
  return 0;
}

int main(int argc, char** argv) {
  try {
    return run(argc, argv);
  } catch (const std::exception& error) {
    std::fprintf(stderr, "solver-bench: %s\n", error.what());
  } catch (...) {
    std::fprintf(stderr, "solver-bench: failed\n");
  }
  return 1;
}
