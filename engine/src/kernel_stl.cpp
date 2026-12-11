// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "kernel_internal.hpp"
#include <BRepBuilderAPI_MakeEdge.hxx>
#include <BRepCheck_Analyzer.hxx>
#include <BRepLib.hxx>
#include <BRepTools.hxx>
#include <BRepTools_WireExplorer.hxx>
#include <BRep_Builder.hxx>
#include <BRep_Tool.hxx>
#include <Geom_Plane.hxx>
#include <Precision.hxx>
#include <ShapeUpgrade_UnifySameDomain.hxx>
#include <TopExp.hxx>
#include <TopTools_IndexedDataMapOfShapeListOfShape.hxx>
#include <TopTools_IndexedMapOfShape.hxx>
#include <TopTools_ListOfShape.hxx>
#include <TopoDS.hxx>
#include <TopoDS_Shell.hxx>
#include <TopoDS_Solid.hxx>
#include <TopoDS_Wire.hxx>
#include <math_Jacobi.hxx>
#include <math_Matrix.hxx>
#include <math_Vector.hxx>
#include <algorithm>
#include <charconv>
#include <cctype>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <stdexcept>
#include <string>
#include <string_view>
#include <functional>
#include <limits>
#include <numbers>
#include <optional>
#include <span>
#include <utility>
#include <unordered_map>
#include <unordered_set>

namespace kernel {

using namespace detail;

namespace {

using Point = std::array<double, 3>;

Point minus(const Point& a, const Point& b) { return {a[0] - b[0], a[1] - b[1], a[2] - b[2]}; }
Point cross(const Point& a, const Point& b) { return {a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]}; }
double dot(const Point& a, const Point& b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
double norm(const Point& a) { return std::sqrt(dot(a, a)); }

struct PointHash {
  std::size_t operator()(const Point& point) const {
    const std::hash<double> hash;
    return hash(point[0]) ^ (hash(point[1]) * 0x9E3779B97F4A7C15ULL) ^ (hash(point[2]) * 0xC2B2AE3D27D4EB4FULL);
  }
};

// Points are merged on their exact coordinates: an STL writer repeats the same numbers for a shared corner.
class Merger {
 public:
  explicit Merger(FacetMesh& mesh) : mesh_(mesh) {}

  void triangle(const std::array<Point, 3>& corners) {
    std::array<std::uint32_t, 3> indices{};
    for (std::size_t k = 0; k < 3; ++k) {
      const auto [found, added] = index_.try_emplace(corners[k], static_cast<std::uint32_t>(mesh_.points.size()));
      if (added) {
        mesh_.points.push_back(corners[k]);
      }
      indices[k] = found->second;
    }
    // A triangle of no area but three points is kept for `foldFlat`.
    if (indices[0] == indices[1] || indices[1] == indices[2] || indices[0] == indices[2]) {
      ++mesh_.degenerate;
      return;
    }
    mesh_.triangles.push_back(indices);
  }

 private:
  FacetMesh& mesh_;
  std::unordered_map<Point, std::uint32_t, PointHash> index_;
};

bool flat(const FacetMesh& mesh, const std::array<std::uint32_t, 3>& t) {
  const Point& a = mesh.points[t[0]];
  return !(norm(cross(minus(mesh.points[t[1]], a), minus(mesh.points[t[2]], a))) > 1e-12);
}

std::uint64_t runKey(std::uint32_t from, std::uint32_t to) { return (std::uint64_t{from} << 32U) | to; }

// Each corner sent where `to` says; triangles whose corners merged are dropped, points of none left out.
void compact(FacetMesh& mesh, const std::vector<std::uint32_t>& to) {
  std::vector<std::array<std::uint32_t, 3>> kept;
  kept.reserve(mesh.triangles.size());
  for (auto triangle : mesh.triangles) {
    for (std::uint32_t& corner : triangle) {
      corner = to[corner];
    }
    if (triangle[0] == triangle[1] || triangle[1] == triangle[2] || triangle[0] == triangle[2]) {
      ++mesh.degenerate;
    } else {
      kept.push_back(triangle);
    }
  }
  mesh.triangles = std::move(kept);
  std::vector<std::uint32_t> renumbered(mesh.points.size(), 0xFFFFFFFFU);
  std::vector<Point> points;
  for (auto& triangle : mesh.triangles) {
    for (std::uint32_t& corner : triangle) {
      if (renumbered[corner] == 0xFFFFFFFFU) {
        renumbered[corner] = static_cast<std::uint32_t>(points.size());
        points.push_back(mesh.points[corner]);
      }
      corner = renumbered[corner];
    }
  }
  mesh.points = std::move(points);
}

// A writer that works out the points of a shared edge once for each face leaves them a few float steps
// apart. Only points on unmatched edges are welded, within a millionth of the model's size: a closed
// mesh is never touched. An export may ask for more (`extra`, the adjacency tolerance of its dialog).
void weldOpenEdges(FacetMesh& mesh, double extra) {
  std::vector<std::uint64_t> runs;
  runs.reserve(mesh.triangles.size() * 3);
  for (const auto& t : mesh.triangles) {
    for (std::size_t k = 0; k < 3; ++k) {
      runs.push_back(runKey(t[k], t[(k + 1) % 3]));
    }
  }
  std::sort(runs.begin(), runs.end());
  std::vector<bool> open(mesh.points.size(), false);
  bool any = false;
  for (const std::uint64_t run : runs) {
    const auto from = static_cast<std::uint32_t>(run >> 32U);
    const auto to = static_cast<std::uint32_t>(run & 0xFFFFFFFFU);
    if (!std::binary_search(runs.begin(), runs.end(), runKey(to, from))) {
      open[from] = true;
      open[to] = true;
      any = true;
    }
  }
  if (!any) {
    return;
  }
  Point low{1e300, 1e300, 1e300};
  Point high{-1e300, -1e300, -1e300};
  double largest = 0.0;
  for (const Point& p : mesh.points) {
    for (std::size_t axis = 0; axis < 3; ++axis) {
      low[axis] = std::min(low[axis], p[axis]);
      high[axis] = std::max(high[axis], p[axis]);
      largest = std::max(largest, std::abs(p[axis]));
    }
  }
  const double tolerance = std::max(1e-6 * std::max(norm(minus(high, low)), largest), extra);
  if (!(tolerance > 0.0)) {
    return;
  }
  using Cell = std::array<std::int64_t, 3>;
  struct CellHash {
    std::size_t operator()(const Cell& c) const {
      return std::hash<std::int64_t>()(c[0]) ^ (std::hash<std::int64_t>()(c[1]) * 0x9E3779B97F4A7C15ULL) ^
             (std::hash<std::int64_t>()(c[2]) * 0xC2B2AE3D27D4EB4FULL);
    }
  };
  const auto cellOf = [&](const Point& p) {
    return Cell{static_cast<std::int64_t>(std::floor(p[0] / tolerance)), static_cast<std::int64_t>(std::floor(p[1] / tolerance)),
                static_cast<std::int64_t>(std::floor(p[2] / tolerance))};
  };
  std::unordered_map<Cell, std::vector<std::uint32_t>, CellHash> cells;
  std::vector<std::uint32_t> to(mesh.points.size());
  bool moved = false;
  for (std::uint32_t k = 0; k < to.size(); ++k) {
    to[k] = k;
    if (!open[k]) {
      continue;
    }
    const Cell cell = cellOf(mesh.points[k]);
    for (std::int64_t dx = -1; dx <= 1 && to[k] == k; ++dx) {
      for (std::int64_t dy = -1; dy <= 1 && to[k] == k; ++dy) {
        for (std::int64_t dz = -1; dz <= 1 && to[k] == k; ++dz) {
          const auto near = cells.find({cell[0] + dx, cell[1] + dy, cell[2] + dz});
          if (near == cells.end()) {
            continue;
          }
          for (const std::uint32_t kept : near->second) {
            if (norm(minus(mesh.points[kept], mesh.points[k])) <= tolerance) {
              to[k] = kept;
              moved = true;
              break;
            }
          }
        }
      }
    }
    if (to[k] == k) {
      cells[cell].push_back(k);
    }
  }
  if (moved) {
    compact(mesh, to);
  }
}

// A triangle of no area has a corner on its longest side. The triangle across that side is split at
// that corner and the flat one dropped: the count stays and a closed mesh stays closed, where dropping
// it alone leaves a crack. A flat triangle with nothing across its longest side is dropped.
void foldFlat(FacetMesh& mesh) {
  constexpr std::uint32_t none = 0xFFFFFFFFU;
  for (int round = 0; round < 8; ++round) {
    // The run of the neighbour across the longest side of each flat triangle, and its corner on that side.
    std::unordered_map<std::uint64_t, std::uint32_t> wanted;
    std::vector<std::uint32_t> middle(mesh.triangles.size(), none);
    for (std::size_t t = 0; t < mesh.triangles.size(); ++t) {
      const auto& triangle = mesh.triangles[t];
      if (!flat(mesh, triangle)) {
        continue;
      }
      std::size_t longest = 0;
      double length = -1.0;
      for (std::size_t k = 0; k < 3; ++k) {
        const double side = norm(minus(mesh.points[triangle[(k + 1) % 3]], mesh.points[triangle[k]]));
        if (side > length) {
          length = side;
          longest = k;
        }
      }
      middle[t] = triangle[(longest + 2) % 3];
      wanted.try_emplace(runKey(triangle[(longest + 1) % 3], triangle[longest]), static_cast<std::uint32_t>(t));
    }
    if (wanted.empty()) {
      return;
    }
    const std::size_t given = mesh.triangles.size();
    std::vector<bool> touched(given, false);
    std::vector<bool> paired(given, false);
    std::vector<bool> dropped(given, false);
    bool split = false;
    for (std::size_t t = 0; t < given; ++t) {
      for (std::size_t k = 0; k < 3; ++k) {
        const std::array<std::uint32_t, 3> run{mesh.triangles[t][k], mesh.triangles[t][(k + 1) % 3], mesh.triangles[t][(k + 2) % 3]};
        const auto found = wanted.find(runKey(run[0], run[1]));
        if (found == wanted.end() || found->second == t) {
          continue;
        }
        const std::uint32_t thin = found->second;
        paired[thin] = true;
        if (touched[thin] || touched[t]) {
          continue;
        }
        // Two flat triangles on the same three points, back to back, enclose nothing: both go.
        if (middle[thin] == run[2]) {
          dropped[t] = true;
        } else {
          mesh.triangles[t] = {run[0], middle[thin], run[2]};
          mesh.triangles.push_back({middle[thin], run[1], run[2]});
        }
        touched[t] = true;
        touched[thin] = true;
        dropped[thin] = true;
        split = true;
        break;
      }
    }
    std::vector<std::array<std::uint32_t, 3>> kept;
    kept.reserve(mesh.triangles.size());
    for (std::size_t t = 0; t < mesh.triangles.size(); ++t) {
      const bool drop = t < given && (dropped[t] || (middle[t] != none && !paired[t] && !touched[t]));
      if (drop) {
        ++mesh.degenerate;
      } else {
        kept.push_back(mesh.triangles[t]);
      }
    }
    mesh.triangles = std::move(kept);
    if (!split) {
      return;
    }
  }
  std::erase_if(mesh.triangles, [&](const auto& t) {
    const bool drop = flat(mesh, t);
    mesh.degenerate += drop ? 1 : 0;
    return drop;
  });
}

void repair(FacetMesh& mesh, double extra = 0.0) {
  weldOpenEdges(mesh, extra);
  foldFlat(mesh);
}

// The edge between two points, whichever way it is run.
std::uint64_t pairKey(std::uint32_t a, std::uint32_t b) { return (std::uint64_t{std::min(a, b)} << 32U) | std::max(a, b); }

std::uint32_t littleU32(const unsigned char* at) {
  return static_cast<std::uint32_t>(at[0]) | (static_cast<std::uint32_t>(at[1]) << 8U) | (static_cast<std::uint32_t>(at[2]) << 16U) |
         (static_cast<std::uint32_t>(at[3]) << 24U);
}

float littleFloat(const unsigned char* at) {
  const std::uint32_t bits = littleU32(at);
  float value = 0.0F;
  std::memcpy(&value, &bits, sizeof value);
  return value;
}

bool startsWithSolid(std::string_view bytes) {
  std::size_t at = 0;
  while (at < bytes.size() && std::isspace(static_cast<unsigned char>(bytes[at])) != 0) {
    ++at;
  }
  return bytes.substr(at, 5) == "solid";
}

void readBinary(std::string_view bytes, double scale, Merger& merger) {
  const auto* data = reinterpret_cast<const unsigned char*>(bytes.data());
  const std::uint32_t count = littleU32(data + 80);
  for (std::uint32_t t = 0; t < count; ++t) {
    // Each record: a normal, three corners, two bytes of attributes. The normal is not trusted: the order of the corners says it.
    const unsigned char* record = data + 84 + std::size_t{t} * 50 + 12;
    std::array<Point, 3> corners{};
    for (std::size_t k = 0; k < 3; ++k) {
      for (std::size_t axis = 0; axis < 3; ++axis) {
        corners[k][axis] = static_cast<double>(littleFloat(record + (k * 3 + axis) * 4)) * scale;
      }
    }
    merger.triangle(corners);
  }
}

void readText(std::string_view bytes, double scale, Merger& merger) {
  std::size_t at = 0;
  const auto word = [&]() -> std::string_view {
    while (at < bytes.size() && std::isspace(static_cast<unsigned char>(bytes[at])) != 0) {
      ++at;
    }
    const std::size_t start = at;
    while (at < bytes.size() && std::isspace(static_cast<unsigned char>(bytes[at])) == 0) {
      ++at;
    }
    return bytes.substr(start, at - start);
  };
  std::array<Point, 3> corners{};
  std::size_t corner = 0;
  for (std::string_view token = word(); !token.empty(); token = word()) {
    if (token == "facet") {
      corner = 0;
    } else if (token == "vertex") {
      if (corner >= 3) {
        throw std::invalid_argument("the ASCII STL file has a facet of more than three vertices");
      }
      for (std::size_t axis = 0; axis < 3; ++axis) {
        const std::string number(word());
        char* end = nullptr;
        const double value = std::strtod(number.c_str(), &end);
        if (number.empty() || end != number.c_str() + number.size() || !std::isfinite(value)) {
          throw std::invalid_argument("the ASCII STL file has a vertex that is not three numbers");
        }
        corners[corner][axis] = value * scale;
      }
      ++corner;
    } else if (token == "endfacet") {
      if (corner != 3) {
        throw std::invalid_argument("the ASCII STL file has a facet without three vertices");
      }
      merger.triangle(corners);
      corner = 0;
    }
  }
}

}  // namespace

FacetMesh readStl(std::string_view bytes, double scale) {
  if (!(scale > 0.0)) {
    throw std::invalid_argument("the unit of an STL file must be a positive length");
  }
  FacetMesh mesh;
  Merger merger(mesh);
  const bool binary = bytes.size() >= 84 && std::size_t{littleU32(reinterpret_cast<const unsigned char*>(bytes.data()) + 80)} * 50 + 84 == bytes.size();
  if (binary) {
    readBinary(bytes, scale, merger);
  } else if (startsWithSolid(bytes)) {
    readText(bytes, scale, merger);
  } else {
    throw std::invalid_argument("this is not an STL file: it is not ASCII STL, and its size is not that of a binary STL of its triangle count");
  }
  repair(mesh);
  if (mesh.triangles.empty()) {
    throw std::invalid_argument("the STL file holds no triangle with an area");
  }
  return mesh;
}

FacetMesh stlMeshOf(std::span<const std::array<std::array<float, 3>, 3>> triangles, double weld) {
  FacetMesh mesh;
  Merger merger(mesh);
  for (const auto& triangle : triangles) {
    std::array<Point, 3> corners{};
    for (std::size_t k = 0; k < 3; ++k) {
      for (std::size_t axis = 0; axis < 3; ++axis) {
        corners[k][axis] = static_cast<double>(triangle[k][axis]);
      }
    }
    merger.triangle(corners);
  }
  repair(mesh, weld);
  return mesh;
}

namespace {

struct EdgeUse {
  std::uint64_t edge;
  std::uint32_t triangle;
  // Run from the lower point to the higher.
  bool upward;
};

// The uses of one edge paired two by two, each the start of a body's wedge around the edge and its end;
// empty when their turns do not alternate in and out, and the edge is left to join all of them.
std::vector<std::pair<std::uint32_t, std::uint32_t>> radialPairs(const FacetMesh& mesh, std::span<const EdgeUse> uses) {
  const auto low = static_cast<std::uint32_t>(uses.front().edge >> 32U);
  const auto high = static_cast<std::uint32_t>(uses.front().edge & 0xFFFFFFFFU);
  const Point& from = mesh.points[low];
  Point axis = minus(mesh.points[high], from);
  const double length = norm(axis);
  if (uses.size() % 2 != 0 || !(length > 0.0)) {
    return {};
  }
  axis = {axis[0] / length, axis[1] / length, axis[2] / length};
  struct Turn {
    double angle;
    std::uint32_t triangle;
    bool upward;
  };
  std::vector<Turn> turns;
  turns.reserve(uses.size());
  double lowest = 1e300;
  Point reference{};
  Point side{};
  for (const EdgeUse& use : uses) {
    const auto& t = mesh.triangles[use.triangle];
    const std::uint32_t third = t[0] != low && t[0] != high ? t[0] : t[1] != low && t[1] != high ? t[1] : t[2];
    Point out = minus(mesh.points[third], from);
    const double along = dot(out, axis);
    out = {out[0] - along * axis[0], out[1] - along * axis[1], out[2] - along * axis[2]};
    lowest = std::min(lowest, norm(out));
    if (turns.empty()) {
      const double size = norm(out);
      if (!(size > 0.0)) {
        return {};
      }
      reference = {out[0] / size, out[1] / size, out[2] / size};
      side = cross(axis, reference);
    }
    double angle = std::atan2(dot(out, side), dot(out, reference));
    if (angle < 0.0) {
      angle += 2.0 * std::numbers::pi;
    }
    turns.push_back({angle, use.triangle, use.upward});
  }
  // Faces of two bodies that touch lie on one plane, their turns equal up to the rounding of the file's
  // floats: a few steps of a float at the edge's distance from the origin, over the lowest triangle.
  double reach = length;
  for (const Point* p : {&from, &mesh.points[high]}) {
    reach = std::max({reach, std::abs((*p)[0]), std::abs((*p)[1]), std::abs((*p)[2])});
  }
  const double same = std::clamp(8.0 * std::numeric_limits<float>::epsilon() * reach / lowest, 1e-12, 1e-3);
  for (Turn& turn : turns) {
    if (turn.angle > 2.0 * std::numbers::pi - same) {
      turn.angle = 0.0;
    }
  }
  std::sort(turns.begin(), turns.end(), [](const Turn& a, const Turn& b) { return a.angle < b.angle || (a.angle == b.angle && a.triangle < b.triangle); });
  // A triangle run upward faces the way the turn grows, its body behind it. Among equal turns the upward
  // come first, so that the wedge of no width between two touching faces is outside both bodies.
  for (std::size_t start = 0; start < turns.size();) {
    std::size_t end = start + 1;
    while (end < turns.size() && turns[end].angle - turns[end - 1].angle < same) {
      ++end;
    }
    std::stable_partition(turns.begin() + static_cast<std::ptrdiff_t>(start), turns.begin() + static_cast<std::ptrdiff_t>(end),
                          [](const Turn& turn) { return turn.upward; });
    start = end;
  }
  const std::size_t count = turns.size();
  std::size_t first = 0;
  while (first < count && turns[first].upward) {
    ++first;
  }
  std::vector<std::pair<std::uint32_t, std::uint32_t>> pairs;
  for (std::size_t k = 0; k < count; k += 2) {
    const Turn& in = turns[(first + k) % count];
    const Turn& out = turns[(first + k + 1) % count];
    if (in.upward || !out.upward) {
      return {};
    }
    pairs.emplace_back(in.triangle, out.triangle);
  }
  return pairs;
}

FacetMesh subMesh(const FacetMesh& mesh, const std::vector<std::uint32_t>& triangles) {
  FacetMesh part;
  std::unordered_map<std::uint32_t, std::uint32_t> renumbered;
  for (const std::uint32_t t : triangles) {
    auto triangle = mesh.triangles[t];
    for (std::uint32_t& corner : triangle) {
      const auto [found, added] = renumbered.try_emplace(corner, static_cast<std::uint32_t>(part.points.size()));
      if (added) {
        part.points.push_back(mesh.points[corner]);
      }
      corner = found->second;
    }
    part.triangles.push_back(triangle);
  }
  return part;
}

// Whether `point` is inside the closed `mesh`, by the parity of its crossings along one ray.
bool inside(const FacetMesh& mesh, const Point& point) {
  const Point ray{0.4807, 0.6011, 0.6385};
  std::size_t crossings = 0;
  for (const auto& t : mesh.triangles) {
    const Point& a = mesh.points[t[0]];
    const Point e1 = minus(mesh.points[t[1]], a);
    const Point e2 = minus(mesh.points[t[2]], a);
    const Point p = cross(ray, e2);
    const double det = dot(e1, p);
    if (std::abs(det) < 1e-300) {
      continue;
    }
    const Point s = minus(point, a);
    const double u = dot(s, p) / det;
    const Point q = cross(s, e1);
    const double v = dot(ray, q) / det;
    if (u >= 0.0 && v >= 0.0 && u + v <= 1.0 && dot(e2, q) / det > 0.0) {
      ++crossings;
    }
  }
  return crossings % 2 == 1;
}

}  // namespace

std::vector<FacetMesh> facetBodies(FacetMesh mesh, const FacetMeasures& whole) {
  std::vector<FacetMesh> bodies;
  if (whole.closed && whole.connected) {
    bodies.push_back(std::move(mesh));
    return bodies;
  }
  const std::size_t count = mesh.triangles.size();
  std::vector<EdgeUse> uses;
  uses.reserve(count * 3);
  for (std::size_t t = 0; t < count; ++t) {
    for (std::size_t k = 0; k < 3; ++k) {
      const std::uint32_t a = mesh.triangles[t][k];
      const std::uint32_t b = mesh.triangles[t][(k + 1) % 3];
      uses.push_back({pairKey(a, b), static_cast<std::uint32_t>(t), a < b});
    }
  }
  std::sort(uses.begin(), uses.end(), [](const EdgeUse& a, const EdgeUse& b) { return a.edge < b.edge || (a.edge == b.edge && a.triangle < b.triangle); });
  std::vector<std::uint32_t> root(count);
  for (std::size_t t = 0; t < count; ++t) {
    root[t] = static_cast<std::uint32_t>(t);
  }
  const auto find = [&](std::uint32_t t) {
    while (root[t] != t) {
      root[t] = root[root[t]];
      t = root[t];
    }
    return t;
  };
  const auto join = [&](std::uint32_t a, std::uint32_t b) { root[find(a)] = find(b); };
  for (std::size_t start = 0; start < uses.size();) {
    std::size_t end = start + 1;
    while (end < uses.size() && uses[end].edge == uses[start].edge) {
      ++end;
    }
    const std::span<const EdgeUse> around(uses.data() + start, end - start);
    const auto pairs = around.size() > 2 ? radialPairs(mesh, around) : std::vector<std::pair<std::uint32_t, std::uint32_t>>{};
    if (pairs.empty()) {
      for (const EdgeUse& use : around) {
        join(use.triangle, around.front().triangle);
      }
    }
    for (const auto& [a, b] : pairs) {
      join(a, b);
    }
    start = end;
  }
  // Each piece by its root, numbered in the order of its first triangle.
  std::vector<std::uint32_t> piece(count);
  std::vector<std::uint32_t> pieceOfRoot(count, 0xFFFFFFFFU);
  std::uint32_t pieces = 0;
  for (std::size_t t = 0; t < count; ++t) {
    const std::uint32_t r = find(static_cast<std::uint32_t>(t));
    if (pieceOfRoot[r] == 0xFFFFFFFFU) {
      pieceOfRoot[r] = pieces++;
    }
    piece[t] = pieceOfRoot[r];
  }
  if (pieces == 1) {
    bodies.push_back(std::move(mesh));
    return bodies;
  }
  std::vector<std::vector<std::uint32_t>> members(pieces);
  for (std::size_t t = 0; t < count; ++t) {
    members[piece[t]].push_back(static_cast<std::uint32_t>(t));
  }
  std::vector<FacetMesh> parts;
  parts.reserve(pieces);
  for (const auto& triangles : members) {
    parts.push_back(subMesh(mesh, triangles));
  }
  std::vector<FacetMeasures> measured;
  measured.reserve(pieces);
  for (const FacetMesh& part : parts) {
    measured.push_back(facetMeasures(part));
  }
  // A mesh of open pieces alone, a scan in fragments say, stays one body.
  if (std::none_of(measured.begin(), measured.end(), [](const FacetMeasures& one) { return one.closed; })) {
    bodies.push_back(std::move(mesh));
    return bodies;
  }
  // A closed piece inside an odd count of closed pieces, turned the other way from the smallest of them,
  // is a cavity of it, whichever way the file turns them all.
  std::vector<std::uint32_t> body(pieces);
  for (std::uint32_t p = 0; p < pieces; ++p) {
    body[p] = p;
    if (!measured[p].closed) {
      continue;
    }
    const auto& t = parts[p].triangles.front();
    const Point& a = parts[p].points[t[0]];
    const Point& b = parts[p].points[t[1]];
    const Point& c = parts[p].points[t[2]];
    const Point probe{(a[0] + b[0] + c[0]) / 3.0, (a[1] + b[1] + c[1]) / 3.0, (a[2] + b[2] + c[2]) / 3.0};
    std::size_t depth = 0;
    std::uint32_t around = p;
    for (std::uint32_t q = 0; q < pieces; ++q) {
      const auto& box = measured[q].box;
      const bool inBox = probe[0] >= box[0][0] && probe[0] <= box[1][0] && probe[1] >= box[0][1] && probe[1] <= box[1][1] &&
                         probe[2] >= box[0][2] && probe[2] <= box[1][2];
      if (q != p && measured[q].closed && inBox && inside(parts[q], probe)) {
        ++depth;
        around = around == p || measured[q].volume < measured[around].volume ? q : around;
      }
    }
    if (depth % 2 == 1 && measured[around].insideOut != measured[p].insideOut) {
      body[p] = around;
    }
  }
  // The open pieces are one body, unless gathered their triangles would be written in another order;
  // apart then, up to `fewOpen` of them: past that the mesh is in fragments rather than in sheets.
  constexpr std::size_t fewOpen = 64;
  std::uint32_t firstOpen = pieces;
  std::size_t opened = 0;
  for (std::uint32_t p = 0; p < pieces; ++p) {
    if (!measured[p].closed) {
      firstOpen = std::min(firstOpen, p);
      ++opened;
    }
  }
  // The triangles of each body, or nothing when bodies written one after the other would not give the
  // file back: a second export would then differ.
  const auto grouping = [&](bool gather) -> std::optional<std::vector<std::vector<std::uint32_t>>> {
    std::vector<std::vector<std::uint32_t>> grouped;
    std::vector<std::uint32_t> position(pieces, 0xFFFFFFFFU);
    std::uint32_t last = 0;
    for (std::size_t t = 0; t < count; ++t) {
      const std::uint32_t p = piece[t];
      const std::uint32_t b = measured[p].closed || !gather ? body[p] : firstOpen;
      if (position[b] == 0xFFFFFFFFU) {
        position[b] = static_cast<std::uint32_t>(grouped.size());
        grouped.emplace_back();
      }
      if (position[b] < last) {
        return std::nullopt;
      }
      last = position[b];
      grouped[position[b]].push_back(static_cast<std::uint32_t>(t));
    }
    return grouped;
  };
  std::optional<std::vector<std::vector<std::uint32_t>>> grouped = grouping(true);
  if (!grouped && opened > 1 && opened <= fewOpen) {
    grouped = grouping(false);
  }
  if (!grouped || grouped->size() == 1) {
    bodies.push_back(std::move(mesh));
    return bodies;
  }
  bodies.reserve(grouped->size());
  for (const auto& triangles : *grouped) {
    bodies.push_back(subMesh(mesh, triangles));
  }
  bodies.front().degenerate = mesh.degenerate;
  return bodies;
}

FacetMeasures facetMeasures(const FacetMesh& mesh) {
  FacetMeasures measures;
  measures.triangles = mesh.triangles.size();
  double signedVolume = 0.0;
  Point low{1e300, 1e300, 1e300};
  Point high{-1e300, -1e300, -1e300};
  // For each edge between two points, the lower first: how often it is run upwards and downwards.
  std::unordered_map<std::uint64_t, std::array<int, 2>> runs;
  runs.reserve(mesh.triangles.size() * 3 / 2);
  // Triangles joined through their edges: the root of each, the triangle of the first run of each edge.
  std::vector<std::uint32_t> root(mesh.triangles.size());
  for (std::size_t t = 0; t < root.size(); ++t) {
    root[t] = static_cast<std::uint32_t>(t);
  }
  const auto find = [&](std::uint32_t t) {
    while (root[t] != t) {
      root[t] = root[root[t]];
      t = root[t];
    }
    return t;
  };
  std::unordered_map<std::uint64_t, std::uint32_t> firstRun;
  firstRun.reserve(mesh.triangles.size() * 3 / 2);
  for (std::size_t t = 0; t < mesh.triangles.size(); ++t) {
    const auto& triangle = mesh.triangles[t];
    const Point& a = mesh.points[triangle[0]];
    const Point& b = mesh.points[triangle[1]];
    const Point& c = mesh.points[triangle[2]];
    measures.area += norm(cross(minus(b, a), minus(c, a))) / 2.0;
    signedVolume += dot(a, cross(b, c)) / 6.0;
    for (std::size_t k = 0; k < 3; ++k) {
      const Point& p = mesh.points[triangle[k]];
      for (std::size_t axis = 0; axis < 3; ++axis) {
        low[axis] = std::min(low[axis], p[axis]);
        high[axis] = std::max(high[axis], p[axis]);
      }
      const std::uint32_t from = triangle[k];
      const std::uint32_t to = triangle[(k + 1) % 3];
      ++runs[pairKey(from, to)][from < to ? 0 : 1];
      if (const auto [found, added] = firstRun.try_emplace(pairKey(from, to), static_cast<std::uint32_t>(t)); !added) {
        root[find(static_cast<std::uint32_t>(t))] = find(found->second);
      }
    }
  }
  measures.connected = true;
  for (std::size_t t = 0; t < root.size(); ++t) {
    measures.connected = measures.connected && find(static_cast<std::uint32_t>(t)) == find(0);
  }
  measures.box = {low, high};
  measures.closed = std::all_of(runs.begin(), runs.end(), [](const auto& run) { return run.second[0] == 1 && run.second[1] == 1; });
  if (measures.closed) {
    measures.insideOut = signedVolume < 0.0;
    measures.volume = std::abs(signedVolume);
  }
  return measures;
}

namespace {

// A decimated mesh, and for each of its triangles the triangle of the given mesh it was kept for.
struct Decimation {
  FacetMesh mesh;
  std::vector<std::uint32_t> source;
};

Decimation decimate(const FacetMesh& mesh, const FacetMeasures& measures, std::size_t limit) {
  const auto& [low, high] = measures.box;
  // A surface of area A cut by cells of side c keeps about 2 A / c^2 triangles.
  double cell = std::sqrt(2.0 * measures.area / static_cast<double>(limit));
  const double diagonal = norm(minus(high, low));
  if (!(cell > 0.0)) {
    cell = diagonal / std::sqrt(static_cast<double>(limit));
  }
  using Key = std::array<std::int64_t, 3>;
  struct KeyHash {
    std::size_t operator()(const Key& key) const {
      return std::hash<std::int64_t>()(key[0]) ^ (std::hash<std::int64_t>()(key[1]) * 0x9E3779B97F4A7C15ULL) ^
             (std::hash<std::int64_t>()(key[2]) * 0xC2B2AE3D27D4EB4FULL);
    }
  };
  struct TriangleHash {
    std::size_t operator()(const std::array<std::uint32_t, 3>& t) const {
      return (std::size_t{t[0]} * 0x9E3779B97F4A7C15ULL) ^ (std::size_t{t[1]} * 0xC2B2AE3D27D4EB4FULL) ^ t[2];
    }
  };
  for (;; cell *= 1.2) {
    Decimation result;
    std::vector<std::array<double, 3>>& points = result.mesh.points;
    std::unordered_map<Key, std::uint32_t, KeyHash> clusters;
    std::vector<std::uint32_t> clusterOf(mesh.points.size());
    std::vector<std::size_t> members;
    for (std::size_t k = 0; k < mesh.points.size(); ++k) {
      const Point& point = mesh.points[k];
      const Key key{static_cast<std::int64_t>(std::floor((point[0] - low[0]) / cell)), static_cast<std::int64_t>(std::floor((point[1] - low[1]) / cell)),
                    static_cast<std::int64_t>(std::floor((point[2] - low[2]) / cell))};
      const auto [found, added] = clusters.try_emplace(key, static_cast<std::uint32_t>(points.size()));
      if (added) {
        points.push_back({0.0, 0.0, 0.0});
        members.push_back(0);
      }
      for (std::size_t axis = 0; axis < 3; ++axis) {
        points[found->second][axis] += point[axis];
      }
      ++members[found->second];
      clusterOf[k] = found->second;
    }
    for (std::size_t k = 0; k < points.size(); ++k) {
      for (double& value : points[k]) {
        value /= static_cast<double>(members[k]);
      }
    }
    std::unordered_set<std::array<std::uint32_t, 3>, TriangleHash> seen;
    for (std::size_t t = 0; t < mesh.triangles.size(); ++t) {
      const auto& triangle = mesh.triangles[t];
      const std::array<std::uint32_t, 3> corners{clusterOf[triangle[0]], clusterOf[triangle[1]], clusterOf[triangle[2]]};
      std::array<std::uint32_t, 3> sorted = corners;
      std::sort(sorted.begin(), sorted.end());
      if (sorted[0] == sorted[1] || sorted[1] == sorted[2] || !seen.insert(sorted).second) {
        continue;
      }
      const Point& a = points[corners[0]];
      if (!(norm(cross(minus(points[corners[1]], a), minus(points[corners[2]], a))) > 1e-12)) {
        continue;
      }
      result.mesh.triangles.push_back(corners);
      result.source.push_back(static_cast<std::uint32_t>(t));
      if (result.mesh.triangles.size() > limit && cell <= diagonal) {
        break;
      }
    }
    if (result.mesh.triangles.size() <= limit || cell > diagonal) {
      // Points of no triangle left would be vertices of no face.
      std::vector<std::uint32_t> renumbered(points.size(), 0xFFFFFFFFU);
      std::vector<std::array<double, 3>> compact;
      for (auto& triangle : result.mesh.triangles) {
        for (std::uint32_t& corner : triangle) {
          if (renumbered[corner] == 0xFFFFFFFFU) {
            renumbered[corner] = static_cast<std::uint32_t>(compact.size());
            compact.push_back(points[corner]);
          }
          corner = renumbered[corner];
        }
      }
      points = std::move(compact);
      result.mesh.degenerate = mesh.degenerate;
      return result;
    }
  }
}

// The mesh as the viewport draws it, decimated above `limit` triangles: each triangle flat,
// under the face of the triangle it was kept for, and its edges where it folds by more than
// `featureAngle` or has not two triangles. Meshing the planar faces instead took 43 s for 150000.
Mesh displayOf(const FacetMesh& mesh, const FacetMeasures& measures, const std::vector<std::uint32_t>& faceIds,
               const std::function<std::uint32_t(std::uint32_t, std::uint32_t)>& edgeId, std::size_t limit, double featureAngle) {
  Decimation fewer;
  if (mesh.triangles.size() > limit) {
    fewer = decimate(mesh, measures, limit);
  } else {
    fewer.mesh = mesh;
    fewer.source.resize(mesh.triangles.size());
    for (std::size_t t = 0; t < fewer.source.size(); ++t) {
      fewer.source[t] = static_cast<std::uint32_t>(t);
    }
  }
  const auto& points = fewer.mesh.points;
  const auto& triangles = fewer.mesh.triangles;
  Mesh display;
  std::vector<Point> normals(triangles.size());
  const auto put = [](std::vector<float>& to, const Point& value) {
    to.insert(to.end(), {static_cast<float>(value[0]), static_cast<float>(value[1]), static_cast<float>(value[2])});
  };
  for (std::size_t t = 0; t < triangles.size(); ++t) {
    const auto& triangle = triangles[t];
    const Point normal = cross(minus(points[triangle[1]], points[triangle[0]]), minus(points[triangle[2]], points[triangle[0]]));
    const double length = norm(normal);
    normals[t] = {normal[0] / length, normal[1] / length, normal[2] / length};
    const auto first = static_cast<std::uint32_t>(display.indices.size());
    for (const std::uint32_t corner : triangle) {
      display.indices.push_back(static_cast<std::uint32_t>(display.positions.size() / 3));
      put(display.positions, points[corner]);
      put(display.normals, normals[t]);
    }
    display.faceRanges.insert(display.faceRanges.end(), {faceIds[fewer.source[t]], first, 3});
  }
  struct Side {
    std::size_t triangle = 0;
    std::size_t corner = 0;
    std::size_t count = 0;
    std::size_t other = 0;
  };
  std::unordered_map<std::uint64_t, Side> sides;
  sides.reserve(triangles.size() * 3 / 2);
  for (std::size_t t = 0; t < triangles.size(); ++t) {
    for (std::size_t k = 0; k < 3; ++k) {
      const auto [found, added] = sides.try_emplace(pairKey(triangles[t][k], triangles[t][(k + 1) % 3]), Side{t, k, 0, 0});
      if (!added) {
        found->second.other = t;
      }
      ++found->second.count;
    }
  }
  const double smooth = std::cos(featureAngle);
  std::vector<std::array<std::size_t, 2>> drawn;
  for (const auto& [key, side] : sides) {
    if (side.count != 2 || dot(normals[side.triangle], normals[side.other]) < smooth) {
      drawn.push_back({side.triangle, side.corner});
    }
  }
  std::sort(drawn.begin(), drawn.end());
  // Each edge is named after the edge of the body it was kept for, so that picking it picks that one.
  for (const auto& [t, k] : drawn) {
    const auto& triangle = triangles[t];
    const auto& given = mesh.triangles[fewer.source[t]];
    display.edgeRanges.insert(display.edgeRanges.end(),
                              {edgeId(given[k], given[(k + 1) % 3]), static_cast<std::uint32_t>(display.edgePositions.size() / 3), 2});
    put(display.edgePositions, points[triangle[k]]);
    put(display.edgePositions, points[triangle[(k + 1) % 3]]);
  }
  return display;
}

}  // namespace

FacetLimits& facetLimits() {
  static FacetLimits limits;
  return limits;
}

FacetMesh decimated(const FacetMesh& mesh, std::size_t limit) {
  if (mesh.triangles.size() <= limit || limit == 0) {
    return mesh;
  }
  return decimate(mesh, facetMeasures(mesh), limit).mesh;
}

std::vector<bool> Solid::foldEdges(double featureAngle) const {
  return guarded("foldEdges", [&] {
    TopTools_IndexedMapOfShape edges;
    TopExp::MapShapes(impl_->shape, TopAbs_EDGE, edges);
    TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
    TopExp::MapShapesAndAncestors(impl_->shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
    std::vector<bool> folds(static_cast<std::size_t>(edges.Extent()) + 1, true);
    const double smooth = std::cos(featureAngle);
    for (int id = 1; id <= edges.Extent(); ++id) {
      if (!edgeFaces.Contains(edges(id))) {
        continue;
      }
      const TopTools_ListOfShape& faces = edgeFaces.FindFromKey(edges(id));
      if (faces.Extent() != 2) {
        continue;
      }
      std::array<gp_Dir, 2> normals;
      bool planar = true;
      std::size_t k = 0;
      for (const TopoDS_Shape& shape : faces) {
        const TopoDS_Face& face = TopoDS::Face(shape);
        const Handle(Geom_Plane) plane = Handle(Geom_Plane)::DownCast(BRep_Tool::Surface(face));
        if (plane.IsNull()) {
          planar = false;
          break;
        }
        normals[k] = plane->Axis().Direction();
        if (face.Orientation() == TopAbs_REVERSED) {
          normals[k].Reverse();
        }
        ++k;
      }
      folds[static_cast<std::size_t>(id)] = !planar || normals[0].Dot(normals[1]) < smooth;
    }
    return folds;
  });
}

namespace {

// The order of `prefix#a` and `prefix#b` as strings, which is how a name lists its faces.
bool namedBefore(std::uint32_t a, std::uint32_t b) {
  std::array<char, 10> x{};
  std::array<char, 10> y{};
  const char* endX = std::to_chars(x.data(), x.data() + x.size(), a).ptr;
  const char* endY = std::to_chars(y.data(), y.data() + y.size(), b).ptr;
  return std::string_view(x.data(), static_cast<std::size_t>(endX - x.data())) < std::string_view(y.data(), static_cast<std::size_t>(endY - y.data()));
}

// For each id from 1 of `owners`, its faces sorted as named, from (owner, face) pairs; false when two
// owners have the same faces, whose names would then need their ends or a rank.
bool groupFaces(std::size_t owners, const std::vector<std::array<std::uint32_t, 2>>& pairs, std::vector<std::uint32_t>& start, std::vector<std::uint32_t>& faces) {
  std::vector<std::uint32_t> offset(owners + 1, 0);
  for (const auto& pair : pairs) {
    if (pair[0] == 0 || pair[0] > owners) {
      return false;
    }
    ++offset[pair[0]];
  }
  for (std::size_t owner = 1; owner <= owners; ++owner) {
    offset[owner] += offset[owner - 1];
  }
  std::vector<std::uint32_t> raw(pairs.size());
  std::vector<std::uint32_t> fill(offset.begin(), offset.end() - 1);
  for (const auto& pair : pairs) {
    raw[fill[pair[0] - 1]++] = pair[1];
  }
  start.assign(owners + 1, 0);
  faces.clear();
  faces.reserve(raw.size());
  for (std::size_t owner = 0; owner < owners; ++owner) {
    start[owner] = static_cast<std::uint32_t>(faces.size());
    const auto first = raw.begin() + offset[owner];
    const auto last = raw.begin() + offset[owner + 1];
    std::sort(first, last, namedBefore);
    faces.insert(faces.end(), first, std::unique(first, last));
  }
  start[owners] = static_cast<std::uint32_t>(faces.size());
  std::unordered_set<std::string_view> seen;
  seen.reserve(owners);
  const auto* bytes = reinterpret_cast<const char*>(faces.data());
  for (std::size_t owner = 0; owner < owners; ++owner) {
    if (start[owner] == start[owner + 1] ||
        !seen.emplace(bytes + std::size_t{start[owner]} * 4, std::size_t{start[owner + 1] - start[owner]} * 4).second) {
      return false;
    }
  }
  return true;
}

}  // namespace

MassProperties facetMassProperties(const FacetMesh& mesh, bool closed) {
  MassProperties result;
  // Integrated about a point of the mesh rather than the origin: a part far from it loses no digits.
  const Point origin = mesh.points.empty() ? Point{} : mesh.points.front();
  double measure = 0.0;
  Point first{};
  std::array<std::array<double, 3>, 3> second{};
  for (const auto& triangle : mesh.triangles) {
    const Point a = minus(mesh.points[triangle[0]], origin);
    const Point b = minus(mesh.points[triangle[1]], origin);
    const Point c = minus(mesh.points[triangle[2]], origin);
    const double area = norm(cross(minus(b, a), minus(c, a))) / 2.0;
    result.area += area;
    // Over the tetrahedron from the origin (six times its signed volume), or over the triangle: the
    // integral of x_i x_j is the measure / 20 or / 12 times (sum p_i p_j + sum p_i sum p_j) over its corners.
    const double weight = closed ? dot(a, cross(b, c)) : area;
    const double share = closed ? weight / 6.0 : weight;
    const double corners = closed ? 4.0 : 3.0;
    const double moments = closed ? weight / 120.0 : weight / 12.0;
    measure += share;
    const Point sum{a[0] + b[0] + c[0], a[1] + b[1] + c[1], a[2] + b[2] + c[2]};
    for (std::size_t i = 0; i < 3; ++i) {
      first[i] += share * sum[i] / corners;
      for (std::size_t j = 0; j < 3; ++j) {
        second[i][j] += moments * (a[i] * a[j] + b[i] * b[j] + c[i] * c[j] + sum[i] * sum[j]);
      }
    }
  }
  if (closed) {
    result.volume = measure;
  }
  if (!(std::abs(measure) > 0.0)) {
    return result;
  }
  const Point centre{first[0] / measure, first[1] / measure, first[2] / measure};
  result.centroid = {centre[0] + origin[0], centre[1] + origin[1], centre[2] + origin[2]};
  math_Matrix inertia(1, 3, 1, 3);
  for (std::size_t i = 0; i < 3; ++i) {
    for (std::size_t j = 0; j < 3; ++j) {
      // About the centre: the second moments less the measure times the product of its coordinates.
      const double central = second[i][j] - measure * centre[i] * centre[j];
      const double trace = second[0][0] + second[1][1] + second[2][2] - measure * dot(centre, centre);
      const double value = i == j ? trace - central : -central;
      result.inertia[i][j] = value;
      inertia(static_cast<int>(i) + 1, static_cast<int>(j) + 1) = value;
    }
  }
  const math_Jacobi jacobi(inertia);
  std::array<std::pair<double, Point>, 3> axes{};
  for (int k = 1; k <= 3; ++k) {
    math_Vector vector(1, 3);
    jacobi.Vector(k, vector);
    const double length = std::sqrt(vector(1) * vector(1) + vector(2) * vector(2) + vector(3) * vector(3));
    axes[static_cast<std::size_t>(k) - 1] = {jacobi.Value(k), {vector(1) / length, vector(2) / length, vector(3) / length}};
  }
  std::stable_sort(axes.begin(), axes.end(), [](const auto& a, const auto& b) { return a.first < b.first; });
  for (std::size_t k = 0; k < 3; ++k) {
    result.principalMoments[k] = axes[k].first;
    result.principalAxes[k] = axes[k].second;
  }
  return result;
}

Solid Solid::facets(const FacetMesh& mesh, const std::string& prefix, std::size_t displayLimit, double featureAngle) {
  const FacetMeasures measures = facetMeasures(mesh);
  return guarded("facets", [&] {
    BRep_Builder builder;
    std::vector<TopoDS_Vertex> vertices(mesh.points.size());
    for (std::size_t k = 0; k < mesh.points.size(); ++k) {
      builder.MakeVertex(vertices[k], toPnt(mesh.points[k]), Precision::Confusion());
    }
    std::unordered_map<std::uint64_t, TopoDS_Edge> edges;
    edges.reserve(mesh.triangles.size() * 3 / 2);
    const auto edgeOf = [&](std::uint32_t from, std::uint32_t to) {
      const std::uint64_t key = pairKey(from, to);
      auto found = edges.find(key);
      if (found == edges.end()) {
        found = edges.emplace(key, BRepBuilderAPI_MakeEdge(vertices[std::min(from, to)], vertices[std::max(from, to)]).Edge()).first;
      }
      return from < to ? found->second : TopoDS::Edge(found->second.Reversed());
    };
    TopoDS_Shell shell;
    builder.MakeShell(shell);
    auto impl = std::make_unique<Impl>();
    std::vector<TopoDS_Face> made;
    made.reserve(mesh.triangles.size());
    for (const auto& given : mesh.triangles) {
      const std::array<std::uint32_t, 3> triangle = measures.insideOut ? std::array{given[0], given[2], given[1]} : given;
      const Point& a = mesh.points[triangle[0]];
      const Point normal = cross(minus(mesh.points[triangle[1]], a), minus(mesh.points[triangle[2]], a));
      TopoDS_Wire wire;
      builder.MakeWire(wire);
      TopTools_ListOfShape sides;
      for (std::size_t k = 0; k < 3; ++k) {
        const TopoDS_Edge side = edgeOf(triangle[k], triangle[(k + 1) % 3]);
        builder.Add(wire, side);
        sides.Append(side);
      }
      wire.Closed(Standard_True);
      TopoDS_Face face;
      const Handle(Geom_Plane) plane = new Geom_Plane(toPnt(a), toDir(normal));
      builder.MakeFace(face, plane, Precision::Confusion());
      builder.Add(face, wire);
      BRepLib::BuildPCurveForEdgesOnPlane(sides, face);
      builder.Add(shell, face);
      impl->faceNames.push_back(prefix + "#" + std::to_string(impl->faceNames.size() + 1));
      made.push_back(face);
    }
    if (measures.closed) {
      shell.Closed(Standard_True);
      TopoDS_Solid solid;
      builder.MakeSolid(solid);
      builder.Add(solid, shell);
      impl->shape = solid;
    } else {
      impl->shape = shell;
    }
    // The ids are looked up rather than assumed to follow the order the faces and edges were made in.
    TopTools_IndexedMapOfShape faceMap;
    TopTools_IndexedMapOfShape edgeMap;
    TopExp::MapShapes(impl->shape, TopAbs_FACE, faceMap);
    TopExp::MapShapes(impl->shape, TopAbs_EDGE, edgeMap);
    std::vector<std::uint32_t> faceIds(made.size());
    for (std::size_t k = 0; k < made.size(); ++k) {
      faceIds[k] = static_cast<std::uint32_t>(faceMap.FindIndex(made[k]));
    }
    made.clear();
    TopTools_IndexedMapOfShape vertexMap;
    TopExp::MapShapes(impl->shape, TopAbs_VERTEX, vertexMap);
    {
      auto kept = std::make_shared<Impl::Facets>();
      kept->of = impl->shape;
      kept->measures = measures;
      kept->measures.insideOut = false;
      kept->mesh.points = mesh.points;
      kept->mesh.degenerate = mesh.degenerate;
      kept->mesh.triangles.reserve(mesh.triangles.size());
      std::unordered_map<std::uint64_t, std::uint32_t> edgeIds;
      edgeIds.reserve(edges.size());
      for (const auto& [key, edge] : edges) {
        edgeIds.emplace(key, static_cast<std::uint32_t>(edgeMap.FindIndex(edge)));
      }
      std::vector<std::array<std::uint32_t, 2>> edgePairs;
      std::vector<std::array<std::uint32_t, 2>> vertexPairs;
      edgePairs.reserve(mesh.triangles.size() * 3);
      vertexPairs.reserve(mesh.triangles.size() * 3);
      for (std::size_t t = 0; t < mesh.triangles.size(); ++t) {
        const auto& given = mesh.triangles[t];
        kept->mesh.triangles.push_back(measures.insideOut ? std::array{given[0], given[2], given[1]} : given);
        for (std::size_t k = 0; k < 3; ++k) {
          edgePairs.push_back({edgeIds.at(pairKey(given[k], given[(k + 1) % 3])), faceIds[t]});
          vertexPairs.push_back({static_cast<std::uint32_t>(vertexMap.FindIndex(vertices[given[k]])), faceIds[t]});
        }
      }
      auto naming = std::make_shared<FacetNaming>();
      naming->prefix = prefix;
      if (groupFaces(static_cast<std::size_t>(edgeMap.Extent()), edgePairs, naming->edgeStart, naming->edgeFaces) &&
          groupFaces(static_cast<std::size_t>(vertexMap.Extent()), vertexPairs, naming->vertexStart, naming->vertexFaces)) {
        kept->naming = std::move(naming);
      }
      impl->facets = std::move(kept);
    }
    impl->display = std::make_shared<const Mesh>(displayOf(mesh, measures, faceIds, [&](std::uint32_t from, std::uint32_t to) {
      return static_cast<std::uint32_t>(edgeMap.FindIndex(edges.at(pairKey(from, to))));
    }, displayLimit == 0 ? facetLimits().display : displayLimit, featureAngle));
    // The measures of the triangles, which the faces would give by integration and a check of the whole
    // shell: 15 s and 2 GB for 150000 triangles. A closed mesh is valid, as that check says, when it holds
    // together through its edges. Left to the check: an open mesh, and one with a triangle thinner than
    // twice the tolerance of its points, whose wire the check may find crossing itself.
    const bool thin = std::any_of(mesh.triangles.begin(), mesh.triangles.end(), [&](const auto& triangle) {
      double longest = 0.0;
      for (std::size_t k = 0; k < 3; ++k) {
        longest = std::max(longest, norm(minus(mesh.points[triangle[(k + 1) % 3]], mesh.points[triangle[k]])));
      }
      const Point& a = mesh.points[triangle[0]];
      return norm(cross(minus(mesh.points[triangle[1]], a), minus(mesh.points[triangle[2]], a))) <= 2.0 * Precision::Confusion() * longest;
    });
    const bool checked = measures.closed && !thin;
    ShapeStats stats;
    stats.volume = measures.closed ? measures.volume : 0.0;
    stats.area = measures.area;
    stats.faces = faceMap.Extent();
    stats.edges = edgeMap.Extent();
    stats.vertices = vertexMap.Extent();
    stats.valid = measures.connected;
    impl->stats->stats = StatsMemo{impl->shape, stats, checked, true, checked};
    return Solid(std::move(impl));
  });
}

Solid Solid::solidOfFacets(const FacetMesh& mesh, const std::string& prefix) {
  if (!facetMeasures(mesh).closed) {
    throw std::invalid_argument("the mesh is not closed: only a closed mesh can be converted to a solid");
  }
  const Solid faceted = facets(mesh, prefix);
  return guarded("solidOfFacets", [&] {
    ShapeUpgrade_UnifySameDomain unify(faceted.impl_->shape, Standard_True, Standard_True, Standard_False);
    unify.Build();
    auto impl = std::make_unique<Impl>();
    impl->shape = unify.Shape();
    if (solidsOf(impl->shape).size() != 1 || !BRepCheck_Analyzer(impl->shape).IsValid() || !(volumeOf(impl->shape) > 0.0)) {
      throw std::runtime_error("the closed mesh did not make a valid solid");
    }
    TopTools_IndexedMapOfShape faces;
    TopExp::MapShapes(impl->shape, TopAbs_FACE, faces);
    for (int id = 1; id <= faces.Extent(); ++id) {
      impl->faceNames.push_back(prefix + "#" + std::to_string(id));
    }
    return Solid(std::move(impl));
  });
}

std::shared_ptr<const FacetNaming> Solid::facetNaming() const {
  const auto& kept = impl_->facets;
  if (kept == nullptr || kept->naming == nullptr || !kept->of.IsSame(impl_->shape) || impl_->faceNames.size() != kept->mesh.triangles.size()) {
    return nullptr;
  }
  const std::string& prefix = kept->naming->prefix;
  for (std::size_t k = 0; k < impl_->faceNames.size(); ++k) {
    const std::string& name = impl_->faceNames[k];
    if (name.size() <= prefix.size() + 1 || name.compare(0, prefix.size(), prefix) != 0 || name[prefix.size()] != '#' ||
        name.compare(prefix.size() + 1, std::string::npos, std::to_string(k + 1)) != 0) {
      return nullptr;
    }
  }
  return kept->naming;
}

FacetMeasures Solid::triangleMeasures() const {
  if (impl_->facets != nullptr && impl_->facets->of.IsSame(impl_->shape)) {
    return impl_->facets->measures;
  }
  return facetMeasures(facetMesh());
}

FacetMesh Solid::facetMesh() const {
  if (impl_->facets != nullptr && impl_->facets->of.IsSame(impl_->shape)) {
    return impl_->facets->mesh;
  }
  return guarded("facetMesh", [&] {
    FacetMesh mesh;
    Merger merger(mesh);
    TopTools_IndexedMapOfShape faces;
    TopExp::MapShapes(impl_->shape, TopAbs_FACE, faces);
    for (int id = 1; id <= faces.Extent(); ++id) {
      const TopoDS_Face& face = TopoDS::Face(faces(id));
      std::vector<Point> corners;
      const TopoDS_Wire outer = BRepTools::OuterWire(face);
      for (BRepTools_WireExplorer side(outer, face); side.More(); side.Next()) {
        corners.push_back(toArray(BRep_Tool::Pnt(side.CurrentVertex()).XYZ()));
      }
      // The order the explorer gives is not trusted to follow the face's orientation: the outward normal says it.
      const Handle(Geom_Plane) plane = Handle(Geom_Plane)::DownCast(BRep_Tool::Surface(face));
      if (!plane.IsNull() && corners.size() >= 3) {
        gp_Dir outward = plane->Axis().Direction();
        if (face.Orientation() == TopAbs_REVERSED) {
          outward.Reverse();
        }
        Point turn{0.0, 0.0, 0.0};
        for (std::size_t k = 0; k < corners.size(); ++k) {
          const Point step = cross(corners[k], corners[(k + 1) % corners.size()]);
          turn = {turn[0] + step[0], turn[1] + step[1], turn[2] + step[2]};
        }
        if (dot(turn, {outward.X(), outward.Y(), outward.Z()}) < 0.0) {
          std::reverse(corners.begin(), corners.end());
        }
      }
      for (std::size_t k = 1; k + 1 < corners.size(); ++k) {
        merger.triangle({corners[0], corners[k], corners[k + 1]});
      }
    }
    return mesh;
  });
}

}  // namespace kernel
