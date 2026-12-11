// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <limits>
#include <map>
#include <optional>
#include <set>
#include <sstream>
#include <stdexcept>
#include <string_view>
#include <thread>

#include <nlohmann/json.hpp>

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
#include <fcntl.h>
#include <spawn.h>
#include <sys/wait.h>
#include <unistd.h>

#include <csignal>
#include <cerrno>
extern char** environ;  // NOLINT(readability-redundant-declaration)
#endif

namespace simulation {

namespace {

namespace fs = std::filesystem;

Vec3 sub(const Vec3& a, const Vec3& b) { return {a[0] - b[0], a[1] - b[1], a[2] - b[2]}; }
double dot(const Vec3& a, const Vec3& b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
Vec3 cross(const Vec3& a, const Vec3& b) { return {a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]}; }
double det3(const Vec3& a, const Vec3& b, const Vec3& c) { return dot(a, cross(b, c)); }
Vec3 middle(const Vec3& a, const Vec3& b) { return {(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2}; }

constexpr std::array<std::array<int, 2>, 6> tetEdges = {{{0, 1}, {0, 2}, {0, 3}, {1, 2}, {1, 3}, {2, 3}}};

int edgeIndex(int i, int j) {
  for (int e = 0; e < 6; ++e) {
    const auto& edge = tetEdges[static_cast<std::size_t>(e)];
    if ((edge[0] == i && edge[1] == j) || (edge[0] == j && edge[1] == i)) {
      return e;
    }
  }
  return -1;
}

// det of d x / d(l1, l2, l3) of the quadratic map at barycentric point `l`.
double quadraticDet(const std::array<Vec3, 4>& v, const std::array<Vec3, 6>& mid, const std::array<double, 4>& l) {
  std::array<Vec3, 4> grad{};
  for (std::size_t i = 0; i < 4; ++i) {
    for (std::size_t c = 0; c < 3; ++c) {
      grad[i][c] = (4 * l[i] - 1) * v[i][c];
    }
  }
  for (std::size_t e = 0; e < 6; ++e) {
    const auto i = static_cast<std::size_t>(tetEdges[e][0]);
    const auto j = static_cast<std::size_t>(tetEdges[e][1]);
    for (std::size_t c = 0; c < 3; ++c) {
      grad[i][c] += 4 * l[j] * mid[e][c];
      grad[j][c] += 4 * l[i] * mid[e][c];
    }
  }
  return det3(sub(grad[1], grad[0]), sub(grad[2], grad[0]), sub(grad[3], grad[0]));
}

struct QuadPoint {
  std::array<double, 4> l;
  double w;
};
// Degree 3, exact for the volume of a quadratic tetrahedron, whose Jacobian is cubic.
const std::array<QuadPoint, 5> volumeRule = {{{.l = {0.25, 0.25, 0.25, 0.25}, .w = -0.8},
                                              {.l = {0.5, 1.0 / 6, 1.0 / 6, 1.0 / 6}, .w = 0.45},
                                              {.l = {1.0 / 6, 0.5, 1.0 / 6, 1.0 / 6}, .w = 0.45},
                                              {.l = {1.0 / 6, 1.0 / 6, 0.5, 1.0 / 6}, .w = 0.45},
                                              {.l = {1.0 / 6, 1.0 / 6, 1.0 / 6, 0.5}, .w = 0.45}}};

std::array<Vec3, 4> cornersOf(const TetMesh& mesh, const Tet& tet) {
  return {mesh.nodes[tet[0]], mesh.nodes[tet[1]], mesh.nodes[tet[2]], mesh.nodes[tet[3]]};
}

std::array<Vec3, 6> midsOf(const TetMesh& mesh, const Tet& tet) {
  std::array<Vec3, 6> mid{};
  for (std::size_t e = 0; e < 6; ++e) {
    mid[e] = mesh.nodes[tet[4 + e]];
  }
  return mid;
}

double linearDet(const std::array<Vec3, 4>& v) { return det3(sub(v[1], v[0]), sub(v[2], v[0]), sub(v[3], v[0])); }

// The smallest ratio of the curved Jacobian to the straight one, at the corners and every point a solver integrates at.
double jacobianRatio(const TetMesh& mesh, const Tet& tet) {
  const auto v = cornersOf(mesh, tet);
  const auto mid = midsOf(mesh, tet);
  const double straight = linearDet(v);
  if (!(straight > 0)) {
    return straight < 0 ? -1.0 : 0.0;
  }
  double ratio = std::numeric_limits<double>::max();
  for (const auto& p : volumeRule) {
    ratio = std::min(ratio, quadraticDet(v, mid, p.l) / straight);
  }
  for (std::size_t i = 0; i < 4; ++i) {
    std::array<double, 4> corner{};
    corner[i] = 1;
    ratio = std::min(ratio, quadraticDet(v, mid, corner) / straight);
  }
  for (const auto& l : stiffnessRule) {
    ratio = std::min(ratio, quadraticDet(v, mid, l) / straight);
  }
  for (const TetPoint& p : massRule) {
    ratio = std::min(ratio, quadraticDet(v, mid, p.l) / straight);
  }
  return ratio;
}

double aspectOf(const std::array<Vec3, 4>& v) {
  const double volume = std::abs(linearDet(v)) / 6;
  double longest = 0;
  for (const auto& e : tetEdges) {
    const Vec3 d = sub(v[static_cast<std::size_t>(e[0])], v[static_cast<std::size_t>(e[1])]);
    longest = std::max(longest, std::sqrt(dot(d, d)));
  }
  double area = 0;
  for (std::size_t skip = 0; skip < 4; ++skip) {
    std::array<Vec3, 3> f{};
    std::size_t k = 0;
    for (std::size_t i = 0; i < 4; ++i) {
      if (i != skip) {
        f[k++] = v[i];
      }
    }
    const Vec3 n = cross(sub(f[1], f[0]), sub(f[2], f[0]));
    area += std::sqrt(dot(n, n)) / 2;
  }
  if (!(volume > 0) || !(area > 0)) {
    return std::numeric_limits<double>::infinity();
  }
  const double inradius = 3 * volume / area;
  return longest / (2 * std::sqrt(6.0) * inradius);
}

void findBoundary(TetMesh& mesh) {
  std::vector<std::pair<std::array<std::uint32_t, 3>, std::size_t>> faces;
  faces.reserve(mesh.tets.size() * 4);
  for (std::size_t t = 0; t < mesh.tets.size(); ++t) {
    for (std::size_t skip = 0; skip < 4; ++skip) {
      std::array<std::uint32_t, 3> key{};
      std::size_t k = 0;
      for (std::size_t i = 0; i < 4; ++i) {
        if (i != skip) {
          key[k++] = mesh.tets[t][i];
        }
      }
      std::ranges::sort(key);
      faces.emplace_back(key, t * 4 + skip);
    }
  }
  std::ranges::sort(faces);
  mesh.boundary.clear();
  for (std::size_t a = 0; a < faces.size();) {
    std::size_t b = a + 1;
    while (b < faces.size() && faces[b].first == faces[a].first) {
      ++b;
    }
    if (b - a == 1) {
      const std::size_t t = faces[a].second / 4;
      const std::size_t skip = faces[a].second % 4;
      const Tet& tet = mesh.tets[t];
      std::array<int, 3> local{};
      std::size_t k = 0;
      for (int i = 0; i < 4; ++i) {
        if (static_cast<std::size_t>(i) != skip) {
          local[k++] = i;
        }
      }
      const Vec3& p = mesh.nodes[tet[static_cast<std::size_t>(local[0])]];
      const Vec3& q = mesh.nodes[tet[static_cast<std::size_t>(local[1])]];
      const Vec3& r = mesh.nodes[tet[static_cast<std::size_t>(local[2])]];
      if (dot(cross(sub(q, p), sub(r, p)), sub(mesh.nodes[tet[skip]], p)) > 0) {
        std::swap(local[1], local[2]);
      }
      Tri tri{};
      for (std::size_t c = 0; c < 3; ++c) {
        tri[c] = tet[static_cast<std::size_t>(local[c])];
        tri[3 + c] = tet[4 + static_cast<std::size_t>(edgeIndex(local[c], local[(c + 1) % 3]))];
      }
      mesh.boundary.push_back(tri);
    }
    a = b;
  }
  mesh.boundaryFace.assign(mesh.boundary.size(), -1);
}

}  // namespace

Section section(const TetMesh& mesh, const Vec3& origin, const Vec3& normal) {
  Section out;
  std::map<std::uint64_t, std::uint32_t> onEdge;
  const auto side = [&](std::uint32_t n) {
    const Vec3& p = mesh.nodes[n];
    return (p[0] - origin[0]) * normal[0] + (p[1] - origin[1]) * normal[1] + (p[2] - origin[2]) * normal[2];
  };
  // `a` above the plane, `b` on it or below: one point per edge, shared by the tetrahedra around it.
  const auto cut = [&](std::uint32_t a, std::uint32_t b, double da, double db) {
    const std::uint64_t key = (std::uint64_t{std::min(a, b)} << 32) | std::max(a, b);
    if (const auto found = onEdge.find(key); found != onEdge.end()) {
      return found->second;
    }
    const double t = da / (da - db);
    const Vec3& p = mesh.nodes[a];
    const Vec3& q = mesh.nodes[b];
    out.points.push_back({a, b, t, {p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1]), p[2] + t * (q[2] - p[2])}});
    const auto index = static_cast<std::uint32_t>(out.points.size() - 1);
    onEdge.emplace(key, index);
    return index;
  };
  const auto add = [&](std::uint32_t i, std::uint32_t j, std::uint32_t k) {
    const Vec3& a = out.points[i].at;
    const Vec3& b = out.points[j].at;
    const Vec3& c = out.points[k].at;
    const Vec3 u{b[0] - a[0], b[1] - a[1], b[2] - a[2]};
    const Vec3 v{c[0] - a[0], c[1] - a[1], c[2] - a[2]};
    const double turn = (u[1] * v[2] - u[2] * v[1]) * normal[0] + (u[2] * v[0] - u[0] * v[2]) * normal[1] + (u[0] * v[1] - u[1] * v[0]) * normal[2];
    out.triangles.push_back(turn >= 0 ? std::array{i, j, k} : std::array{i, k, j});
  };
  for (const Tet& tet : mesh.tets) {
    std::array<std::uint32_t, 4> above{};
    std::array<std::uint32_t, 4> below{};
    std::size_t up = 0;
    std::size_t down = 0;
    std::array<double, 4> d{};
    for (std::size_t c = 0; c < 4; ++c) {
      d[c] = side(tet[c]);
      (d[c] > 0 ? above[up++] : below[down++]) = static_cast<std::uint32_t>(c);
    }
    if (up == 0 || down == 0) {
      continue;
    }
    const auto point = [&](std::uint32_t a, std::uint32_t b) { return cut(tet[a], tet[b], d[a], d[b]); };
    if (up == 1 || down == 1) {
      const bool lone = up == 1;
      const std::uint32_t apex = lone ? above[0] : below[0];
      const auto& others = lone ? below : above;
      const auto edge = [&](std::size_t k) { return lone ? point(apex, others[k]) : point(others[k], apex); };
      add(edge(0), edge(1), edge(2));
      continue;
    }
    // Two corners each side: the four points go round the faces a c d, a b d, b c d, a b c in turn.
    const std::uint32_t a = above[0];
    const std::uint32_t b = above[1];
    const std::uint32_t c = below[0];
    const std::uint32_t e = below[1];
    const std::uint32_t p0 = point(a, c);
    const std::uint32_t p1 = point(a, e);
    const std::uint32_t p2 = point(b, e);
    const std::uint32_t p3 = point(b, c);
    add(p0, p1, p2);
    add(p0, p2, p3);
  }
  return out;
}

Vec3 triangleCentre(const TetMesh& mesh, const Tri& tri) {
  Vec3 point{};
  for (std::size_t c = 0; c < 3; ++c) {
    for (std::size_t k = 0; k < 3; ++k) {
      point[k] += -mesh.nodes[tri[c]][k] / 9 + 4 * mesh.nodes[tri[3 + c]][k] / 9;
    }
  }
  return point;
}

MeshQuality finishMesh(TetMesh& mesh, const std::vector<std::array<std::uint32_t, 10>>& raw) {
  const auto count = static_cast<std::uint32_t>(mesh.nodes.size());
  mesh.tets.clear();
  mesh.tets.reserve(raw.size());
  bool straight = true;
  std::set<std::uint32_t> stray;
  for (const auto& element : raw) {
    for (const std::uint32_t n : element) {
      if (n == 0 || n > count) {
        throw std::runtime_error("the mesher gave elements that are not parabolic tetrahedra");
      }
    }
    Tet tet{};
    for (std::size_t i = 0; i < 4; ++i) {
      tet[i] = element[i] - 1;
    }
    for (std::size_t e = 0; e < 6; ++e) {
      tet[4 + e] = element[4 + e] - 1;
    }
    if (linearDet(cornersOf(mesh, tet)) < 0) {
      // Corners 1 and 2 trade places: so do the edges 01 and 02, 13 and 23.
      std::swap(tet[1], tet[2]);
      std::swap(tet[4], tet[5]);
      std::swap(tet[8], tet[9]);
    }
    // The order is the mesher's own; the geometry only checks that it was read right.
    for (std::size_t e = 0; e < 6; ++e) {
      const Vec3& a = mesh.nodes[tet[static_cast<std::size_t>(tetEdges[e][0])]];
      const Vec3& b = mesh.nodes[tet[static_cast<std::size_t>(tetEdges[e][1])]];
      const Vec3 off = sub(mesh.nodes[tet[4 + e]], middle(a, b));
      const Vec3 edge = sub(b, a);
      if (dot(off, off) > 0.25 * dot(edge, edge)) {
        stray.insert(tet[4 + e]);
        continue;
      }
      straight = straight && dot(off, off) <= 1e-18 * dot(edge, edge);
    }
    mesh.tets.push_back(tet);
  }
  // A boundary mid-node projected across a seam or a narrow face onto the wrong side is put back on
  // its chord. One inside the solid, or more than 1 % of the elements touched, means the elements were
  // read in another order than the mesher's.
  if (!stray.empty()) {
    const auto facesOf = [](const Tet& tet, std::size_t skip) {
      std::array<int, 3> local{};
      std::size_t k = 0;
      for (int i = 0; i < 4; ++i) {
        if (static_cast<std::size_t>(i) != skip) {
          local[k++] = i;
        }
      }
      std::array<std::uint32_t, 3> key = {tet[static_cast<std::size_t>(local[0])], tet[static_cast<std::size_t>(local[1])], tet[static_cast<std::size_t>(local[2])]};
      std::ranges::sort(key);
      return std::pair(local, key);
    };
    std::map<std::array<std::uint32_t, 3>, int> uses;
    for (const Tet& tet : mesh.tets) {
      for (std::size_t skip = 0; skip < 4; ++skip) {
        ++uses[facesOf(tet, skip).second];
      }
    }
    std::set<std::uint32_t> outer;
    std::size_t touched = 0;
    for (const Tet& tet : mesh.tets) {
      for (std::size_t skip = 0; skip < 4; ++skip) {
        const auto [local, key] = facesOf(tet, skip);
        if (uses[key] == 1) {
          for (std::size_t c = 0; c < 3; ++c) {
            outer.insert(tet[4 + static_cast<std::size_t>(edgeIndex(local[c], local[(c + 1) % 3]))]);
          }
        }
      }
      bool hit = false;
      for (std::size_t e = 0; e < 6; ++e) {
        hit = hit || stray.contains(tet[4 + e]);
      }
      touched += hit ? 1 : 0;
    }
    if (touched * 100 > mesh.tets.size() || std::ranges::any_of(stray, [&](std::uint32_t n) { return !outer.contains(n); })) {
      throw std::runtime_error("the mesher gave a parabolic tetrahedron whose mid-nodes are not on its edges");
    }
    for (const Tet& tet : mesh.tets) {
      for (std::size_t e = 0; e < 6; ++e) {
        if (stray.contains(tet[4 + e])) {
          mesh.nodes[tet[4 + e]] = middle(mesh.nodes[tet[static_cast<std::size_t>(tetEdges[e][0])]], mesh.nodes[tet[static_cast<std::size_t>(tetEdges[e][1])]]);
        }
      }
    }
  }

  MeshQuality quality;
  quality.strayMidNodes = stray.size();
  quality.straightMidNodes = straight && !mesh.tets.empty();
  // A mid-node moved back onto its chord is shared with the neighbours, which are checked again.
  std::set<std::size_t> straightened;
  for (int pass = 0; pass < 8; ++pass) {
    std::vector<std::size_t> folding;
    for (std::size_t t = 0; t < mesh.tets.size(); ++t) {
      if (jacobianRatio(mesh, mesh.tets[t]) < jacobianFloor && linearDet(cornersOf(mesh, mesh.tets[t])) > 0) {
        folding.push_back(t);
      }
    }
    if (folding.empty()) {
      break;
    }
    for (const std::size_t t : folding) {
      const Tet& tet = mesh.tets[t];
      for (std::size_t e = 0; e < 6; ++e) {
        mesh.nodes[tet[4 + e]] = middle(mesh.nodes[tet[static_cast<std::size_t>(tetEdges[e][0])]], mesh.nodes[tet[static_cast<std::size_t>(tetEdges[e][1])]]);
      }
      straightened.insert(t);
    }
  }
  quality.straightened = straightened.size();

  double aspectSum = 0;
  for (const Tet& tet : mesh.tets) {
    const auto v = cornersOf(mesh, tet);
    const auto mid = midsOf(mesh, tet);
    const double aspect = aspectOf(v);
    quality.aspectMax = std::max(quality.aspectMax, aspect);
    aspectSum += aspect;
    quality.poor += aspect > poorAspect ? 1 : 0;
    quality.jacobianMin = std::min(quality.jacobianMin, jacobianRatio(mesh, tet));
    for (const auto& p : volumeRule) {
      quality.volume += p.w * quadraticDet(v, mid, p.l) / 6;
    }
  }
  quality.aspectMean = mesh.tets.empty() ? 0.0 : aspectSum / static_cast<double>(mesh.tets.size());
  findBoundary(mesh);
  return quality;
}

namespace {

fs::path pathOf(const std::string& utf8) { return {std::u8string(utf8.begin(), utf8.end())}; }

std::string textOf(const fs::path& path) {
  const std::u8string text = path.u8string();
  return {text.begin(), text.end()};
}

// The mesher's output once it has ended without a crash, `exitCode` only for the message.
void readMesherOutput(const fs::path& output, long long exitCode, MeshOutcome& outcome) {
  std::ifstream in(output, std::ios::binary);
  const auto u32 = [&] {
    std::uint32_t value = 0;
    in.read(reinterpret_cast<char*>(&value), sizeof value);
    return value;
  };
  constexpr std::uint32_t magic = 0x3148534d;
  if (!in || u32() != magic) {
    outcome.error = "the mesher failed on this solid (exit " + std::to_string(exitCode) + ")";
    return;
  }
  if (const std::uint32_t failed = u32(); failed != 0) {
    outcome.transient = failed == 2;
    outcome.unhealed = failed == 3;
    const std::uint32_t length = std::min<std::uint32_t>(u32(), 4096);
    std::string message(length, '\0');
    in.read(message.data(), length);
    outcome.error = "the mesher failed on this solid: " + message;
    return;
  }
  TetMesh mesh;
  const std::uint32_t points = u32();
  mesh.nodes.resize(points);
  in.read(reinterpret_cast<char*>(mesh.nodes.data()), static_cast<std::streamsize>(points * sizeof(Vec3)));
  const std::uint32_t elements = u32();
  std::vector<std::array<std::uint32_t, 10>> raw(elements);
  in.read(reinterpret_cast<char*>(raw.data()), static_cast<std::streamsize>(elements * sizeof(std::array<std::uint32_t, 10>)));
  if (!in) {
    outcome.error = "the mesh could not be read back from " + textOf(output);
    return;
  }
  outcome.transient = false;
  if (points == 0 || elements == 0) {
    outcome.error = "the mesher gave no volume mesh for this solid";
    return;
  }
  try {
    outcome.quality = finishMesh(mesh, raw);
  } catch (const std::runtime_error& error) {
    outcome.error = error.what();
    return;
  }
  outcome.mesh = std::move(mesh);
}

#ifdef _WIN32
std::string windowsError(const char* what) { return std::string(what) + " (Windows error " + std::to_string(GetLastError()) + ")"; }

class Handle {
 public:
  explicit Handle(HANDLE handle) : handle_(handle) {}
  Handle(const Handle&) = delete;
  Handle& operator=(const Handle&) = delete;
  Handle(Handle&&) = delete;
  Handle& operator=(Handle&&) = delete;
  ~Handle() {
    if (valid()) {
      CloseHandle(handle_);
    }
  }
  [[nodiscard]] bool valid() const { return handle_ != nullptr && handle_ != INVALID_HANDLE_VALUE; }
  [[nodiscard]] HANDLE get() const { return handle_; }

 private:
  HANDLE handle_;
};
#endif

}  // namespace

std::wstring windowsCommandLine(const std::vector<std::wstring>& args) {
  std::wstring line;
  for (const std::wstring& arg : args) {
    if (!line.empty()) {
      line += L' ';
    }
    if (!arg.empty() && arg.find_first_of(L" \t\n\v\"") == std::wstring::npos) {
      line += arg;
      continue;
    }
    line += L'"';
    std::size_t backslashes = 0;
    for (const wchar_t c : arg) {
      if (c == L'\\') {
        ++backslashes;
        continue;
      }
      line.append(c == L'"' ? 2 * backslashes + 1 : backslashes, L'\\');
      backslashes = 0;
      line += c;
    }
    line.append(2 * backslashes, L'\\');
    line += L'"';
  }
  return line;
}

std::optional<MesherCrash> windowsMesherCrash(std::uint32_t exitCode) {
  if (exitCode < 0xC0000000U) {
    return std::nullopt;
  }
  constexpr std::uint32_t noMemory = 0xC0000017U;
  constexpr std::uint32_t commitmentLimit = 0xC000012DU;
  std::array<char, 16> code{};
  std::snprintf(code.data(), code.size(), "0x%08X", static_cast<unsigned>(exitCode));
  return MesherCrash{.error = std::string("the mesher crashed on this solid (exception ") + code.data() + ")",
                     .transient = exitCode == noMemory || exitCode == commitmentLimit};
}

std::string mesherProgram() {
#ifdef _WIN32
  std::wstring given(32768, L'\0');
  const DWORD length = GetEnvironmentVariableW(L"MONGE3D_MESHER", given.data(), static_cast<DWORD>(given.size()));
  if (length > 0 && length < given.size()) {
    given.resize(length);
    return textOf(fs::path(given));
  }
  std::wstring self(MAX_PATH, L'\0');
  for (;;) {
    const DWORD written = GetModuleFileNameW(nullptr, self.data(), static_cast<DWORD>(self.size()));
    if (written == 0) {
      return "monge3d-mesher.exe";
    }
    if (written < self.size()) {
      self.resize(written);
      break;
    }
    self.resize(self.size() * 2);
  }
  return textOf(fs::path(self).parent_path() / L"monge3d-mesher.exe");
#else
  if (const char* given = std::getenv("MONGE3D_MESHER"); given != nullptr && *given != '\0') {
    return given;
  }
  std::error_code error;
  const fs::path self = fs::read_symlink("/proc/self/exe", error);
  return error ? std::string("monge3d-mesher") : (self.parent_path() / "monge3d-mesher").string();
#endif
}

namespace {

MeshOutcome meshOnce(const MeshRequest& request, const std::function<void()>& poll) {
  MeshOutcome outcome;
  const auto start = std::chrono::steady_clock::now();
  const auto finish = [&] {
    outcome.seconds = std::chrono::duration<double>(std::chrono::steady_clock::now() - start).count();
    return std::move(outcome);
  };
  const fs::path brep = pathOf(request.brepPath);
  const fs::path dir = brep.parent_path();
  // Named after the solid's file: meshers running side by side in one folder share no file.
  const fs::path stem = brep.stem();
  const fs::path input = dir / (stem.native() + fs::path(".input.json").native());
  const fs::path output = dir / (stem.native() + fs::path(".mesh.bin").native());
  const fs::path log = dir / (stem.native() + fs::path(".log").native());
  // Until the mesher has read the solid, every failure is the installation's or the computer's.
  outcome.transient = true;
  {
    nlohmann::json settings = {{"size", request.size}, {"curvature", request.curvature},
                                   {"elementsPerEdge", request.elementsPerEdge},
                                   {"grading", request.grading},
                                   {"minSize", request.minSize},
                                   {"restrictions", request.restrictions}, {"timeout", request.timeoutSeconds},
                                   {"heal", request.heal}, {"healed", request.healedPath}, {"keepFaces", request.keepFaces},
                                   {"straightMidNodes", request.straightMidNodes}};
    std::ofstream out(input);
    out << settings.dump();
    out.flush();
    if (!out) {
      outcome.error = "the settings of the mesher could not be written in " + textOf(dir);
      return finish();
    }
  }
  const std::string program = mesherProgram();
  std::error_code missing;
  if (!fs::exists(pathOf(program), missing)) {
    outcome.error = "the mesher program is missing from this installation (" + textOf(pathOf(program).filename()) + ")";
    return finish();
  }
  std::error_code stale;
  fs::remove(output, stale);
#ifdef _WIN32
  // The mesher runs in the study folder and is given its files by name: its arguments reach it in the
  // ANSI code page, which may not spell the folder.
  const std::wstring executable = pathOf(program).wstring();
  std::wstring command = windowsCommandLine({executable, input.filename().wstring(), brep.filename().wstring(), output.filename().wstring()});
  SECURITY_ATTRIBUTES inherited{};
  inherited.nLength = sizeof inherited;
  inherited.bInheritHandle = TRUE;
  const Handle nul(CreateFileW(L"NUL", GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE, &inherited, OPEN_EXISTING, 0, nullptr));
  const Handle logFile(CreateFileW(log.c_str(), GENERIC_WRITE, FILE_SHARE_READ, &inherited, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr));
  if (!nul.valid() || !logFile.valid()) {
    outcome.error = windowsError(("the log of the mesher could not be opened in " + textOf(dir)).c_str());
    return finish();
  }
  // The engine's standard output carries the protocol, and its other handles are not the mesher's to
  // keep open: the mesher inherits these two only.
  std::array<HANDLE, 2> handles = {nul.get(), logFile.get()};
  SIZE_T listSize = 0;
  InitializeProcThreadAttributeList(nullptr, 1, 0, &listSize);
  std::vector<unsigned char> listBuffer(listSize);
  auto* const attributes = reinterpret_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(listBuffer.data());
  if (InitializeProcThreadAttributeList(attributes, 1, 0, &listSize) == 0) {
    outcome.error = windowsError("the mesher could not be started");
    return finish();
  }
  struct AttributeList {
    LPPROC_THREAD_ATTRIBUTE_LIST list;
    AttributeList(const AttributeList&) = delete;
    AttributeList& operator=(const AttributeList&) = delete;
    AttributeList(AttributeList&&) = delete;
    AttributeList& operator=(AttributeList&&) = delete;
    explicit AttributeList(LPPROC_THREAD_ATTRIBUTE_LIST l) : list(l) {}
    ~AttributeList() { DeleteProcThreadAttributeList(list); }
  } const attributeList(attributes);
  if (UpdateProcThreadAttribute(attributes, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, handles.data(), sizeof handles, nullptr, nullptr) == 0) {
    outcome.error = windowsError("the mesher could not be started");
    return finish();
  }
  STARTUPINFOEXW startup{};
  startup.StartupInfo.cb = sizeof startup;
  startup.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
  startup.StartupInfo.hStdInput = nul.get();
  startup.StartupInfo.hStdOutput = logFile.get();
  startup.StartupInfo.hStdError = logFile.get();
  startup.lpAttributeList = attributes;
  // Closing the last handle of the job, which the engine's death does, kills the mesher.
  const Handle job(CreateJobObjectW(nullptr, nullptr));
  JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
  limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
  if (!job.valid() || SetInformationJobObject(job.get(), JobObjectExtendedLimitInformation, &limits, sizeof limits) == 0) {
    outcome.error = windowsError("the mesher could not be tied to the engine");
    return finish();
  }
  PROCESS_INFORMATION child{};
  if (CreateProcessW(executable.c_str(), command.data(), nullptr, nullptr, TRUE, CREATE_NO_WINDOW | CREATE_SUSPENDED | EXTENDED_STARTUPINFO_PRESENT, nullptr,
                     dir.c_str(), &startup.StartupInfo, &child) == 0) {
    outcome.error = windowsError("the mesher could not be started");
    return finish();
  }
  const Handle thread(child.hThread);
  struct Reaper {
    HANDLE process;
    bool reaped = false;
    Reaper(const Reaper&) = delete;
    Reaper& operator=(const Reaper&) = delete;
    Reaper(Reaper&&) = delete;
    Reaper& operator=(Reaper&&) = delete;
    explicit Reaper(HANDLE child) : process(child) {}
    void kill() {
      if (!reaped) {
        TerminateProcess(process, 1);
        WaitForSingleObject(process, INFINITE);
        reaped = true;
      }
    }
    ~Reaper() {
      kill();
      CloseHandle(process);
    }
  } reaper(child.hProcess);
  // Started suspended so that it runs only once in the job. An engine whose own job forbids it still
  // meshes: the mesher's own time limit then bounds an orphan.
  AssignProcessToJobObject(job.get(), child.hProcess);
  if (ResumeThread(thread.get()) == static_cast<DWORD>(-1)) {
    reaper.kill();
    outcome.error = windowsError("the mesher could not be started");
    return finish();
  }
  const auto deadline = start + std::chrono::seconds(request.timeoutSeconds);
  for (;;) {
    const DWORD waited = WaitForSingleObject(child.hProcess, 10);
    if (waited == WAIT_OBJECT_0) {
      reaper.reaped = true;
      break;
    }
    if (waited == WAIT_FAILED) {
      TerminateProcess(child.hProcess, 1);
      reaper.reaped = true;
      outcome.error = "the mesher was lost";
      return finish();
    }
    if (std::chrono::steady_clock::now() > deadline) {
      reaper.kill();
      outcome.timedOut = true;
      outcome.error = "meshing took longer than " + std::to_string(request.timeoutSeconds) + " s and was stopped";
      return finish();
    }
    if (poll) {
      poll();
    }
  }
  DWORD exitCode = 0;
  GetExitCodeProcess(child.hProcess, &exitCode);
  if (const auto crash = windowsMesherCrash(exitCode)) {
    outcome.transient = crash->transient;
    outcome.crashed = !crash->transient;
    outcome.error = crash->error;
    return finish();
  }
  readMesherOutput(output, exitCode, outcome);
  return finish();
#else
  posix_spawn_file_actions_t actions;
  posix_spawn_file_actions_init(&actions);
  // The engine's own standard output carries the protocol: the mesher never writes to it.
  posix_spawn_file_actions_addopen(&actions, 0, "/dev/null", O_RDONLY, 0);
  posix_spawn_file_actions_addopen(&actions, 1, log.c_str(), O_WRONLY | O_CREAT | O_TRUNC, 0600);
  posix_spawn_file_actions_adddup2(&actions, 1, 2);
#if defined(__GLIBC__) && (__GLIBC__ > 2 || (__GLIBC__ == 2 && __GLIBC_MINOR__ >= 34))
  // The engine's other descriptors (documents, pipes) are not the mesher's to keep open.
  posix_spawn_file_actions_addclosefrom_np(&actions, 3);
#endif
#if defined(__GLIBC__) && (__GLIBC__ > 2 || (__GLIBC__ == 2 && __GLIBC_MINOR__ >= 29))
  posix_spawn_file_actions_addchdir_np(&actions, dir.c_str());
#endif
  // The mesher asks to die with the thread that spawns it, which waits for it here.
  const std::string parent = "MONGE3D_MESHER_PARENT=" + std::to_string(::getpid());
  std::vector<char*> env;
  for (char** e = environ; *e != nullptr; ++e) {
    if (std::strncmp(*e, "MONGE3D_MESHER_PARENT=", 22) != 0) {
      env.push_back(*e);
    }
  }
  env.push_back(const_cast<char*>(parent.c_str()));  // NOLINT(cppcoreguidelines-pro-type-const-cast)
  env.push_back(nullptr);
  std::vector<std::string> args = {program, fs::absolute(input).string(), fs::absolute(request.brepPath).string(), fs::absolute(output).string()};
  std::vector<char*> argv;
  argv.reserve(args.size() + 1);
  for (std::string& arg : args) {
    argv.push_back(arg.data());
  }
  argv.push_back(nullptr);
  pid_t pid = 0;
  const int spawned = posix_spawn(&pid, program.c_str(), &actions, nullptr, argv.data(), env.data());
  posix_spawn_file_actions_destroy(&actions);
  if (spawned != 0) {
    outcome.error = std::string("the mesher could not be started: ") + std::strerror(spawned);
    return finish();
  }
  struct Reaper {
    pid_t pid;
    bool reaped = false;
    Reaper(const Reaper&) = delete;
    Reaper& operator=(const Reaper&) = delete;
    Reaper(Reaper&&) = delete;
    Reaper& operator=(Reaper&&) = delete;
    explicit Reaper(pid_t child) : pid(child) {}
    void kill() {
      if (!reaped) {
        ::kill(pid, SIGKILL);
        ::waitpid(pid, nullptr, 0);
        reaped = true;
      }
    }
    ~Reaper() { kill(); }
  } reaper(pid);
  int status = 0;
  const auto deadline = start + std::chrono::seconds(request.timeoutSeconds);
  for (;;) {
    const pid_t waited = ::waitpid(pid, &status, WNOHANG);
    if (waited == pid) {
      reaper.reaped = true;
      break;
    }
    if (waited < 0 && errno != EINTR) {
      reaper.reaped = true;
      outcome.error = "the mesher was lost";
      return finish();
    }
    if (std::chrono::steady_clock::now() > deadline) {
      reaper.kill();
      outcome.timedOut = true;
      outcome.error = "meshing took longer than " + std::to_string(request.timeoutSeconds) + " s and was stopped";
      return finish();
    }
    if (poll) {
      poll();
    }
    std::this_thread::sleep_for(std::chrono::milliseconds(10));
  }
  if (WIFSIGNALED(status)) {
    // Killed from outside (out of memory, its own time limit): not the solid's doing.
    outcome.transient = WTERMSIG(status) == SIGKILL || WTERMSIG(status) == SIGALRM;
    outcome.crashed = !outcome.transient;
    outcome.error = "the mesher crashed on this solid (signal " + std::to_string(WTERMSIG(status)) + ")";
    return finish();
  }
  readMesherOutput(output, WIFEXITED(status) ? WEXITSTATUS(status) : -1, outcome);
  return finish();
#endif
}


// Peak bytes of a static solve per quadratic element, from the convergence runs of decision 405
// (2.2 GB at 78 129 elements, 5.4 GB at 153 484, 6.1 GB at 191 351).
constexpr double bytesPerElement = 32e3;

// The mesher's lines `monge3d-mesher <key>: <text>` in its log, the last of each key.
std::map<std::string, std::string> mesherMarks(const fs::path& log) {
  std::map<std::string, std::string> marks;
  std::ifstream in(log);
  std::string line;
  while (std::getline(in, line)) {
    constexpr std::string_view prefix = "monge3d-mesher ";
    if (line.starts_with(prefix)) {
      if (const std::size_t colon = line.find(": ", prefix.size()); colon != std::string::npos) {
        marks[line.substr(prefix.size(), colon - prefix.size())] = line.substr(colon + 2);
      }
    }
  }
  return marks;
}

}  // namespace

MeshOutcome meshSolid(const MeshRequest& request, const std::function<void()>& poll) {
  // 0: the solid as given; 1: as given at the thin size; 2: a healed copy, made once, at the smaller
  // size; 3: 0.6 x the smaller size, for faces too narrow for the first; 4: mid-nodes on the chords,
  // where projecting them failed. Tries 3 and 4 take the healed copy unless healing changed nothing
  // or crashed.
  enum class Healing { Unknown, Changed, Unchanged, Broken };
  const auto start = std::chrono::steady_clock::now();
  const fs::path brep = pathOf(request.brepPath);
  const fs::path log = brep.parent_path() / (brep.stem().native() + fs::path(".log").native());
  const fs::path healedPath = brep.parent_path() / (brep.stem().native() + fs::path(".healed.brep").native());
  const bool thin = request.thinSize > 0 && request.thinSize < request.size;
  const double smaller = thin ? request.thinSize / request.size : 1.0;
  // The healed copy is made once, for the smaller size: healed at the larger one's tolerance, a thin
  // body that meshed as given at 0.6 x its thin size failed (ABC 00001518).
  const double tolerance = smaller * (request.healTolerance > 0 ? request.healTolerance : 0.01 * request.size);
  Healing healing = Healing::Unknown;
  const double budget = freeMemory() / bytesPerElement;
  MeshOutcome first;
  std::vector<std::string> failed;
  std::string stopped;
  // The largest finer size whose mesh had more elements than the memory solves: none finer is tried.
  double tooFine = 0.0;
  const auto healedNow = [&] { return healing != Healing::Unchanged && healing != Healing::Broken; };
  const auto nameOf = [&](std::size_t k) -> std::string {
    switch (k) {
      case 1:
        return "its volume over its area";
      case 2:
        return thin ? "a healed copy at its volume over its area" : "a healed copy of the solid";
      case 3: {
        const std::string at = thin ? "0.6 x its volume over its area" : "0.6 x the size";
        return healedNow() ? "the healed copy at " + at : at;
      }
      default:
        return healedNow() ? "the healed copy with straight mid-nodes" : "straight mid-nodes";
    }
  };
  for (std::size_t k = 0; k < 5; ++k) {
    const bool healed = k > 1 && healedNow();
    const double factor = k == 0 || k == 4 ? 1.0 : k == 3 ? 0.6 * smaller : smaller;
    if ((k == 1 && !thin) || (k == 2 && !healed) || (factor < 1.0 && factor * request.size <= tooFine)) {
      continue;
    }
    const double left = static_cast<double>(request.timeoutSeconds) - std::chrono::duration<double>(std::chrono::steady_clock::now() - start).count();
    if (k > 0 && left < 1.0) {
      stopped = "no time left for " + nameOf(k) + " within the " + std::to_string(request.timeoutSeconds) + " s for all tries";
      break;
    }
    if (k > 0 && !roomForMesher(0)) {
      stopped = "too little memory free to try " + nameOf(k);
      break;
    }
    MeshRequest attempt = request;
    attempt.timeoutSeconds = static_cast<unsigned>(std::max(1.0, std::ceil(left)));
    attempt.heal = healed ? tolerance : 0.0;
    attempt.healedPath = textOf(healedPath);
    attempt.straightMidNodes = k == 4;
    attempt.size = factor * request.size;
    attempt.minSize = factor * request.minSize;
    MeshOutcome outcome = meshOnce(attempt, poll);
    const auto marks = mesherMarks(log);
    // A finer try's count is checked once meshed: estimates from the volume or the failed surface were
    // 2.5 to 6 times off on graded meshes.
    if (factor < 1.0 && outcome.mesh && static_cast<double>(outcome.mesh->tets.size()) > budget) {
      failed.push_back(nameOf(k) + " (" + std::to_string(outcome.mesh->tets.size()) + " elements, more than the " + std::to_string(static_cast<long long>(budget)) +
                       " the free memory solves)");
      tooFine = std::max(tooFine, attempt.size);
      continue;
    }
    const auto stage = marks.find("stage");
    if (healed && healing == Healing::Unknown) {
      if (const auto it = marks.find("healed"); it != marks.end()) {
        healing = it->second.starts_with("unchanged") ? Healing::Unchanged : Healing::Changed;
      } else if (outcome.crashed && stage != marks.end() && stage->second == "healing") {
        healing = Healing::Broken;
      }
    }
    if (outcome.unhealed) {
      healing = Healing::Unchanged;
      continue;
    }
    if (outcome.mesh) {
      if (k > 0) {
        const auto note = marks.find("healed");
        outcome.recovery = "meshed with " + nameOf(k) + (healing == Healing::Changed && note != marks.end() ? ", healed " + note->second : "") + ", after " + first.error;
      }
      if (outcome.quality.strayMidNodes > 0) {
        outcome.recovery += (outcome.recovery.empty() ? "" : "; ") + std::to_string(outcome.quality.strayMidNodes) + " mid-nodes off their edges put back on the chords";
      }
      outcome.seconds = std::chrono::duration<double>(std::chrono::steady_clock::now() - start).count();
      return outcome;
    }
    // Meshing itself went through: only the mid-nodes need another way.
    const bool midNodes = (outcome.crashed && stage != marks.end() && stage->second == "second order") || outcome.error.find("mid-nodes") != std::string::npos;
    if (outcome.crashed && stage != marks.end()) {
      outcome.error += " in " + stage->second;
    }
    if (outcome.timedOut && k > 0) {
      outcome.error = "meshing took longer than " + std::to_string(request.timeoutSeconds) + " s for all tries together and was stopped";
    }
    if (k == 0) {
      first = outcome;
    } else {
      failed.push_back(nameOf(k));
    }
    // The computer's failures and the time limit are not the solid's: another try would fare no better.
    if (outcome.transient || outcome.timedOut) {
      if (k > 0) {
        stopped = outcome.error;
      }
      break;
    }
    if (midNodes && k < 3) {
      k = 3;
    }
  }
  if (!failed.empty()) {
    first.error += "; also failed on ";
    for (std::size_t k = 0; k < failed.size(); ++k) {
      first.error += (k == 0 ? "" : k + 1 == failed.size() ? " and " : ", ") + failed[k];
    }
  }
  if (!stopped.empty()) {
    first.error += "; " + stopped;
  }
  first.seconds = std::chrono::duration<double>(std::chrono::steady_clock::now() - start).count();
  return first;
}

namespace {

std::optional<double> numberIn(const fs::path& file) {
  std::ifstream in(file);
  double value = 0;
  // A limit of "max" reads as no number.
  if (in >> value) {
    return value;
  }
  return std::nullopt;
}

double statOf(const fs::path& file, const std::string& wanted) {
  std::ifstream in(file);
  std::string key;
  double value = 0;
  while (in >> key >> value) {
    if (key == wanted) {
      return value;
    }
  }
  return 0.0;
}

}  // namespace

double cgroupRoom(const std::string& membership, const std::filesystem::path& root) {
  double room = std::numeric_limits<double>::max();
  std::istringstream lines(membership);
  std::string line;
  while (std::getline(lines, line)) {
    const std::size_t first = line.find(':');
    const std::size_t second = first == std::string::npos ? first : line.find(':', first + 1);
    if (second == std::string::npos) {
      continue;
    }
    const std::string controllers = "," + line.substr(first + 1, second - first - 1) + ",";
    const bool unified = controllers == ",,";
    if (!unified && controllers.find(",memory,") == std::string::npos) {
      continue;
    }
    const fs::path base = unified ? root : root / "memory";
    // Page cache the kernel takes back under pressure counts as used: left in, a container that has
    // read many files would never have room for a second mesher.
    const char* const limitFile = unified ? "memory.max" : "memory.limit_in_bytes";
    const char* const usedFile = unified ? "memory.current" : "memory.usage_in_bytes";
    const char* const reclaimable = unified ? "inactive_file" : "total_inactive_file";
    // A limit binds every group below it: the walk goes up to the root of the hierarchy.
    for (fs::path dir = base / fs::path(line.substr(second + 1)).relative_path();; dir = dir.parent_path()) {
      const auto limit = numberIn(dir / limitFile);
      const auto used = numberIn(dir / usedFile);
      if (limit && used) {
        room = std::min(room, *limit - std::max(0.0, *used - statOf(dir / "memory.stat", reclaimable)));
      }
      if (dir == base || dir == dir.parent_path() || dir.native().size() <= base.native().size()) {
        break;
      }
    }
  }
  return room;
}

// Nothing known gives the largest number.
double freeMemory() {
#ifdef _WIN32
  MEMORYSTATUSEX memory{};
  memory.dwLength = sizeof memory;
  return GlobalMemoryStatusEx(&memory) != 0 ? static_cast<double>(memory.ullAvailPhys) : std::numeric_limits<double>::max();
#else
  double free = std::numeric_limits<double>::max();
  std::ifstream info("/proc/meminfo");
  std::string key;
  double kilobytes = 0;
  while (info >> key >> kilobytes) {
    if (key == "MemAvailable:") {
      free = kilobytes * 1024;
      break;
    }
    info.ignore(std::numeric_limits<std::streamsize>::max(), '\n');
  }
  std::ifstream membership("/proc/self/cgroup");
  const std::string groups((std::istreambuf_iterator<char>(membership)), std::istreambuf_iterator<char>());
  return std::min(free, cgroupRoom(groups, "/sys/fs/cgroup"));
#endif
}

double residentBytes() {
#ifdef _WIN32
  return 0.0;
#else
  std::ifstream statm("/proc/self/statm");
  double pages = 0.0;
  double resident = 0.0;
  if (statm >> pages >> resident) {
    return resident * static_cast<double>(::sysconf(_SC_PAGE_SIZE));
  }
  return 0.0;
#endif
}

// The levels below the matrix at `hierarchy` times its 12 bytes an entry: 3.36 measured on a 1.96 M
// unknown plate (decision 421). Beside them, 32-bit columns, and by unknown the six rigid motions and
// the Krylov vectors.
double iterativeBytes(double entries, double dofs) {
  constexpr double hierarchy = 3.4;
  return 4.0 * entries + 8.0 * dofs * (6.0 + 8.0) + hierarchy * 12.0 * entries + 64e6;
}

// The factor is tried first and needs at least its copy, CHOLMOD's and a factor as full as the lower
// triangle (`directLower`); the real decision is the symbolic analysis's. A modal solve copies K and M
// before any factor.
double leastSolveBytes(double entries, double dofs, bool withMass, bool contact) {
  const double matrices = 8.0 * entries * (withMass ? 2.0 : 1.0) + (contact ? 8.0 * entries : 0.0);
  const double directLower = 36.0 * (0.5 * entries + 0.5 * dofs);
  return matrices + (withMass ? 28.0 * entries + directLower : std::min(directLower, iterativeBytes(entries, dofs)));
}

bool roomForMesher(double freeBytes, std::size_t running) {
  // Several times the 83 MB peak of the largest mesher measured, and that peak again for each mesher
  // running, which may not have reached it yet (decision 303).
  constexpr double reserve = 5e8;
  constexpr double perMesher = 1e8;
  return freeBytes >= reserve + perMesher * static_cast<double>(running);
}

bool roomForMesher(std::size_t running) { return roomForMesher(freeMemory(), running); }

}  // namespace simulation
