// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <limits>
#include <map>
#include <numbers>
#include <vector>

#include "drawing_model.hpp"
#include "kernel/mesh.hpp"

namespace model::drawing {

namespace {

using Flat = std::array<double, 2>;
using Vec3 = std::array<double, 3>;
using Ring = std::vector<Flat>;

double dot(const Vec3& a, const Vec3& b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
Vec3 cross(const Vec3& a, const Vec3& b) { return {a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]}; }
Vec3 unit(const Vec3& v) {
  const double length = std::sqrt(dot(v, v));
  return length > 0.0 ? Vec3{v[0] / length, v[1] / length, v[2] / length} : Vec3{0.0, 0.0, 0.0};
}

constexpr std::uint32_t split = std::numeric_limits<std::uint32_t>::max();

struct Triangle {
  std::array<Flat, 3> p;
  // Towards the eye.
  std::array<double, 3> z;
  std::array<Vec3, 3> n;
  // The vertices in the mesh of all the bodies, `split` for one made by splitting.
  std::array<std::uint32_t, 3> vertex{};
  std::size_t body = 0;
  std::size_t face = 0;
  int depth = 0;
};

std::array<Triangle, 4> quarters(const Triangle& t) {
  std::array<Flat, 3> mp;
  std::array<double, 3> mz{};
  std::array<Vec3, 3> mn;
  for (int k = 0; k < 3; ++k) {
    const int a = k;
    const int b = (k + 1) % 3;
    mp[k] = {(t.p[a][0] + t.p[b][0]) / 2.0, (t.p[a][1] + t.p[b][1]) / 2.0};
    mz[k] = (t.z[a] + t.z[b]) / 2.0;
    mn[k] = {(t.n[a][0] + t.n[b][0]) / 2.0, (t.n[a][1] + t.n[b][1]) / 2.0, (t.n[a][2] + t.n[b][2]) / 2.0};
  }
  // Corners as (from the triangle, index) or (from the midpoints, index).
  const auto made = [&](std::array<std::pair<bool, int>, 3> corners) {
    Triangle out;
    out.body = t.body;
    out.face = t.face;
    out.depth = t.depth + 1;
    out.vertex = {split, split, split};
    for (int k = 0; k < 3; ++k) {
      const auto [original, at] = corners[k];
      out.p[k] = original ? t.p[at] : mp[at];
      out.z[k] = original ? t.z[at] : mz[at];
      out.n[k] = original ? t.n[at] : mn[at];
    }
    return out;
  };
  return {made({{{true, 0}, {false, 0}, {false, 2}}}), made({{{false, 0}, {true, 1}, {false, 1}}}), made({{{false, 2}, {false, 1}, {true, 2}}}),
          made({{{false, 0}, {false, 1}, {false, 2}}})};
}

double area(const Triangle& t) {
  return ((t.p[1][0] - t.p[0][0]) * (t.p[2][1] - t.p[0][1]) - (t.p[2][0] - t.p[0][0]) * (t.p[1][1] - t.p[0][1])) / 2.0;
}

// The longest side, as the index of its first corner.
int longestSide(const Triangle& t) {
  int best = 0;
  double most = -1.0;
  for (int k = 0; k < 3; ++k) {
    const Flat& a = t.p[k];
    const Flat& b = t.p[(k + 1) % 3];
    const double length = std::hypot(b[0] - a[0], b[1] - a[1]);
    if (length > most) {
      most = length;
      best = k;
    }
  }
  return best;
}

double longest(const Triangle& t) {
  const int k = longestSide(t);
  return std::hypot(t.p[(k + 1) % 3][0] - t.p[k][0], t.p[(k + 1) % 3][1] - t.p[k][1]);
}

// A depth buffer over the view: the nearest depth at the centre of each pixel.
struct Buffer {
  Flat low{};
  double pixel = 1.0;
  int width = 1;
  int height = 1;
  std::vector<double> depth;

  // Each pixel centre the triangle covers, with its depth there.
  template <typename Visit>
  void cover(const Triangle& t, Visit&& visit) const {
    const double twice = 2.0 * area(t);
    if (std::abs(twice) < 1e-18) {
      return;
    }
    double x0 = t.p[0][0];
    double x1 = x0;
    double y0 = t.p[0][1];
    double y1 = y0;
    for (const Flat& p : t.p) {
      x0 = std::min(x0, p[0]);
      x1 = std::max(x1, p[0]);
      y0 = std::min(y0, p[1]);
      y1 = std::max(y1, p[1]);
    }
    const int i0 = std::max(0, static_cast<int>(std::ceil((x0 - low[0]) / pixel - 0.5)));
    const int i1 = std::min(width - 1, static_cast<int>(std::floor((x1 - low[0]) / pixel - 0.5)));
    const int j0 = std::max(0, static_cast<int>(std::ceil((y0 - low[1]) / pixel - 0.5)));
    const int j1 = std::min(height - 1, static_cast<int>(std::floor((y1 - low[1]) / pixel - 0.5)));
    for (int j = j0; j <= j1; ++j) {
      const double y = low[1] + (j + 0.5) * pixel;
      for (int i = i0; i <= i1; ++i) {
        const double x = low[0] + (i + 0.5) * pixel;
        std::array<double, 3> w{};
        for (int k = 0; k < 3; ++k) {
          const Flat& a = t.p[(k + 1) % 3];
          const Flat& b = t.p[(k + 2) % 3];
          w[k] = ((b[0] - a[0]) * (y - a[1]) - (x - a[0]) * (b[1] - a[1])) / twice;
        }
        if (w[0] < 0.0 || w[1] < 0.0 || w[2] < 0.0) {
          continue;
        }
        visit(static_cast<std::size_t>(j) * static_cast<std::size_t>(width) + static_cast<std::size_t>(i), w[0] * t.z[0] + w[1] * t.z[1] + w[2] * t.z[2]);
      }
    }
  }

  std::optional<std::size_t> at(const Flat& p) const {
    const auto i = static_cast<int>(std::floor((p[0] - low[0]) / pixel));
    const auto j = static_cast<int>(std::floor((p[1] - low[1]) / pixel));
    if (i < 0 || j < 0 || i >= width || j >= height) {
      return std::nullopt;
    }
    return static_cast<std::size_t>(j) * static_cast<std::size_t>(width) + static_cast<std::size_t>(i);
  }
};

// In millimetres of the sheet, so that a view is shaded as finely whatever its scale.
struct Tolerance {
  // Chord error of the tessellation.
  double chord;
  // Side of a pixel of the depth buffer.
  double pixel;
};

Tolerance toleranceOf(const std::string& name) {
  if (name == "coarse") {
    return {0.1, 0.5};
  }
  if (name == "fine") {
    return {0.01, 0.12};
  }
  return {0.03, 0.25};
}

const char* coarserThan(const std::string& name) { return name == "fine" ? "standard" : "coarse"; }

// The depth buffer of a view stays below 2048 pixels along its longer side whatever the tolerance.
constexpr int mostPixels = 2048;
// Above this, a view is shaded again at the next coarser tolerance.
constexpr std::size_t mostPolygons = 12000;

std::string hex(const std::array<double, 3>& rgb) {
  std::array<char, 8> out{};
  const auto byte = [](double c) { return static_cast<unsigned>(std::lround(std::clamp(c, 0.0, 1.0) * 255.0)); };
  std::snprintf(out.data(), out.size(), "#%02x%02x%02x", byte(rgb[0]), byte(rgb[1]), byte(rgb[2]));
  return out.data();
}

double rounded(double value) { return std::round(value * 1e4) / 1e4; }

struct Polygon {
  std::string color;
  // Filled together by the even-odd rule.
  std::vector<Ring> rings;
  double key = 0.0;
};

Json toJson(const Polygon& polygon, bool round) {
  const auto ring = [&](const Ring& points) {
    Json out = Json::array();
    for (const Flat& p : points) {
      out.push_back(round ? Json::array({rounded(p[0]), rounded(p[1])}) : Json::array({p[0], p[1]}));
    }
    return out;
  };
  Json out = {{"color", polygon.color}, {"points", ring(polygon.rings.front())}};
  if (polygon.rings.size() > 1) {
    out["rings"] = Json::array();
    for (std::size_t k = 1; k < polygon.rings.size(); ++k) {
      out["rings"].push_back(ring(polygon.rings[k]));
    }
  }
  return out;
}

Polygon fromJson(const Json& polygon) {
  Polygon out;
  out.color = polygon.at("color").get<std::string>();
  out.rings.push_back(polygon.at("points").get<Ring>());
  for (const Json& ring : polygon.value("rings", Json::array())) {
    out.rings.push_back(ring.get<Ring>());
  }
  return out;
}

// What lies on the side `a x + b y <= c`.
Ring clipRing(const Ring& points, double a, double b, double c) {
  Ring out;
  for (std::size_t k = 0; k < points.size(); ++k) {
    const Flat& p = points[k];
    const Flat& q = points[(k + 1) % points.size()];
    const double dp = a * p[0] + b * p[1] - c;
    const double dq = a * q[0] + b * q[1] - c;
    if (dp <= 0.0) {
      out.push_back(p);
    }
    if ((dp <= 0.0) != (dq <= 0.0)) {
      const double t = dp / (dp - dq);
      out.push_back({p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])});
    }
  }
  return out;
}

// Clipping each ring alone keeps an even-odd fill right: the region is convex.
bool clip(Polygon& polygon, double a, double b, double c) {
  std::vector<Ring> kept;
  for (const Ring& ring : polygon.rings) {
    Ring cut = clipRing(ring, a, b, c);
    if (cut.size() >= 3) {
      kept.push_back(std::move(cut));
    }
  }
  polygon.rings = std::move(kept);
  return !polygon.rings.empty();
}

std::array<Flat, 2> boxOf(const Polygon& polygon) {
  std::array<Flat, 2> box{Flat{std::numeric_limits<double>::max(), std::numeric_limits<double>::max()},
                          Flat{std::numeric_limits<double>::lowest(), std::numeric_limits<double>::lowest()}};
  for (const Ring& ring : polygon.rings) {
    for (const Flat& p : ring) {
      for (int k = 0; k < 2; ++k) {
        box[0][k] = std::min(box[0][k], p[k]);
        box[1][k] = std::max(box[1][k], p[k]);
      }
    }
  }
  return box;
}

// The pieces of `polygon` on one side of a line across `axis` given as knots (along the other axis,
// level along `axis`), increasing along the other axis and held level past both ends.
std::vector<Polygon> clipToLine(const Polygon& polygon, int axis, const std::vector<Flat>& knots, bool below) {
  const int other = 1 - axis;
  double lowest = std::numeric_limits<double>::max();
  double highest = std::numeric_limits<double>::lowest();
  for (const Flat& k : knots) {
    lowest = std::min(lowest, k[1]);
    highest = std::max(highest, k[1]);
  }
  const auto box = boxOf(polygon);
  if (below ? box[1][axis] <= lowest : box[0][axis] >= highest) {
    return {polygon};
  }
  if (below ? box[0][axis] >= highest : box[1][axis] <= lowest) {
    return {};
  }
  // `a` along x and `b` along y of a half-plane given along `axis` and `other`.
  const auto plane = [&](double alongAxis, double alongOther) {
    Flat ab{};
    ab[axis] = alongAxis;
    ab[other] = alongOther;
    return ab;
  };
  const double sign = below ? 1.0 : -1.0;
  std::vector<Polygon> out;
  const auto slab = [&](double from, double to, double level0, double slope) {
    if (to <= box[0][other] || from >= box[1][other] || to <= from) {
      return;
    }
    Polygon piece = polygon;
    // Within the slab along the other axis, then on the chosen side of the line through it.
    const Flat start = plane(0.0, -1.0);
    const Flat end = plane(0.0, 1.0);
    const Flat side = plane(sign, -sign * slope);
    if (std::isfinite(from) && !clip(piece, start[0], start[1], -from)) {
      return;
    }
    if (std::isfinite(to) && !clip(piece, end[0], end[1], to)) {
      return;
    }
    if (clip(piece, side[0], side[1], sign * level0)) {
      out.push_back(std::move(piece));
    }
  };
  const double infinity = std::numeric_limits<double>::infinity();
  // The line through (v0, l0) with that slope: axis - slope * other <= l0 - slope * v0.
  slab(-infinity, knots.front()[0], knots.front()[1], 0.0);
  for (std::size_t k = 0; k + 1 < knots.size(); ++k) {
    const Flat& p = knots[k];
    const Flat& q = knots[k + 1];
    if (q[0] - p[0] < 1e-12) {
      continue;
    }
    const double slope = (q[1] - p[1]) / (q[0] - p[0]);
    slab(p[0], q[0], p[1] - slope * p[0], slope);
  }
  slab(knots.back()[0], infinity, knots.back()[1], 0.0);
  return out;
}

struct Shaded {
  std::vector<Polygon> polygons;
};

Shaded shadeOnce(std::span<const Body* const> bodies, const kernel::ViewAxes& axes, const Tolerance& chosen, double scale,
                 const std::optional<std::array<Flat, 2>>& region) {
  const Vec3 eye = cross(axes.right, axes.up);
  Vec3 low{std::numeric_limits<double>::max(), std::numeric_limits<double>::max(), std::numeric_limits<double>::max()};
  Vec3 high{-low[0], -low[1], -low[2]};
  for (const Body* body : bodies) {
    const auto box = body->solid.box();
    for (int k = 0; k < 3; ++k) {
      low[k] = std::min(low[k], box[0][k]);
      high[k] = std::max(high[k], box[1][k]);
    }
  }
  Shaded out;
  if (bodies.empty() || !(high[0] >= low[0])) {
    return out;
  }
  const Vec3 extent{high[0] - low[0], high[1] - low[1], high[2] - low[2]};
  const double diagonal = std::max(1e-3, std::sqrt(dot(extent, extent)));
  const double deflection = std::max(chosen.chord / scale, diagonal * 1e-5);

  std::vector<Triangle> triangles;
  std::vector<std::array<double, 3>> colours;
  std::vector<Flat> vertices;
  std::size_t faces = 0;
  for (std::size_t b = 0; b < bodies.size(); ++b) {
    const Json& colour = bodies[b]->attributes.value("color", Json());
    colours.push_back(colour.is_array() && colour.size() == 3 ? colour.get<std::array<double, 3>>() : defaultShadingColour);
    const kernel::Mesh mesh = bodies[b]->solid.tessellateCopy(deflection);
    const auto base = static_cast<std::uint32_t>(vertices.size());
    const auto vertex = [](std::uint32_t index, const std::vector<float>& from) {
      const std::size_t at = 3 * static_cast<std::size_t>(index);
      return Vec3{from[at], from[at + 1], from[at + 2]};
    };
    for (std::size_t k = 0; k + 2 < mesh.positions.size(); k += 3) {
      const Vec3 p{mesh.positions[k], mesh.positions[k + 1], mesh.positions[k + 2]};
      vertices.push_back({dot(p, axes.right), dot(p, axes.up)});
    }
    for (std::size_t r = 0; r + 2 < mesh.faceRanges.size(); r += 3) {
      const std::size_t first = mesh.faceRanges[r + 1];
      const std::size_t count = mesh.faceRanges[r + 2];
      for (std::size_t k = first; k + 3 <= first + count && k + 3 <= mesh.indices.size(); k += 3) {
        Triangle t;
        t.body = b;
        t.face = faces;
        for (int c = 0; c < 3; ++c) {
          const std::uint32_t index = mesh.indices[k + static_cast<std::size_t>(c)];
          const Vec3 p = vertex(index, mesh.positions);
          t.p[c] = {dot(p, axes.right), dot(p, axes.up)};
          t.z[c] = dot(p, eye);
          t.n[c] = vertex(index, mesh.normals);
          t.vertex[c] = base + index;
        }
        if (std::abs(area(t)) <= 1e-12 * diagonal * diagonal) {
          continue;
        }
        if (region) {
          const double x0 = std::min({t.p[0][0], t.p[1][0], t.p[2][0]});
          const double x1 = std::max({t.p[0][0], t.p[1][0], t.p[2][0]});
          const double y0 = std::min({t.p[0][1], t.p[1][1], t.p[2][1]});
          const double y1 = std::max({t.p[0][1], t.p[1][1], t.p[2][1]});
          if (x1 < (*region)[0][0] || x0 > (*region)[1][0] || y1 < (*region)[0][1] || y0 > (*region)[1][1]) {
            continue;
          }
        }
        triangles.push_back(t);
      }
      ++faces;
    }
  }
  if (triangles.empty()) {
    return out;
  }

  Flat flatLow{std::numeric_limits<double>::max(), std::numeric_limits<double>::max()};
  Flat flatHigh{-flatLow[0], -flatLow[1]};
  for (const Triangle& t : triangles) {
    for (const Flat& p : t.p) {
      flatLow = {std::min(flatLow[0], p[0]), std::min(flatLow[1], p[1])};
      flatHigh = {std::max(flatHigh[0], p[0]), std::max(flatHigh[1], p[1])};
    }
  }
  if (region) {
    flatLow = {std::max(flatLow[0], (*region)[0][0]), std::max(flatLow[1], (*region)[0][1])};
    flatHigh = {std::min(flatHigh[0], (*region)[1][0]), std::min(flatHigh[1], (*region)[1][1])};
  }
  Buffer buffer;
  const double span = std::max({flatHigh[0] - flatLow[0], flatHigh[1] - flatLow[1], 1e-3});
  buffer.pixel = std::max(chosen.pixel / scale, span / mostPixels);
  buffer.low = {flatLow[0] - buffer.pixel, flatLow[1] - buffer.pixel};
  buffer.width = static_cast<int>(std::ceil((flatHigh[0] - flatLow[0]) / buffer.pixel)) + 2;
  buffer.height = static_cast<int>(std::ceil((flatHigh[1] - flatLow[1]) / buffer.pixel)) + 2;
  buffer.depth.assign(static_cast<std::size_t>(buffer.width) * static_cast<std::size_t>(buffer.height), -std::numeric_limits<double>::infinity());
  for (const Triangle& t : triangles) {
    buffer.cover(t, [&](std::size_t pixel, double z) { buffer.depth[pixel] = std::max(buffer.depth[pixel], z); });
  }

  // The painter's order alone misorders triangles that overlap in the view. A triangle wholly seen is
  // kept whole, one wholly hidden dropped, and one partly hidden split until its pieces are about two
  // pixels, then kept when at least half of it is seen: what is left to the order is a seam along the
  // outlines, which the visible edges are drawn over.
  const double near = 1e-3 * diagonal;
  const double smallest = 2.0 * buffer.pixel;
  constexpr int deepest = 10;
  std::vector<Triangle> kept;
  std::vector<Triangle> pending = std::move(triangles);
  while (!pending.empty()) {
    const Triangle t = pending.back();
    pending.pop_back();
    std::size_t seen = 0;
    std::size_t hidden = 0;
    buffer.cover(t, [&](std::size_t pixel, double z) { ++(z >= buffer.depth[pixel] - near ? seen : hidden); });
    if (seen + hidden == 0) {
      // A sliver between pixel centres: judged at samples along its longest side.
      const int k = longestSide(t);
      const int samples = std::clamp(static_cast<int>(std::ceil(longest(t) / buffer.pixel)) + 1, 2, 64);
      for (int i = 0; i < samples; ++i) {
        const double s = (i + 0.5) / samples;
        const Flat& a = t.p[k];
        const Flat& b = t.p[(k + 1) % 3];
        const auto pixel = buffer.at({a[0] + s * (b[0] - a[0]), a[1] + s * (b[1] - a[1])});
        if (pixel) {
          ++(t.z[k] + s * (t.z[(k + 1) % 3] - t.z[k]) >= buffer.depth[*pixel] - near ? seen : hidden);
        }
      }
      if (seen > 0 && seen >= hidden) {
        kept.push_back(t);
      }
      continue;
    }
    if (seen == 0) {
      continue;
    }
    if (hidden == 0) {
      kept.push_back(t);
      continue;
    }
    if (longest(t) <= smallest || t.depth >= deepest) {
      if (seen >= hidden) {
        kept.push_back(t);
      }
      continue;
    }
    for (const Triangle& piece : quarters(t)) {
      pending.push_back(piece);
    }
  }

  // A light from above left of the eye; a face seen from its back is lit as its front.
  const Vec3 light = unit({-0.35 * axes.right[0] + 0.5 * axes.up[0] + 0.8 * eye[0], -0.35 * axes.right[1] + 0.5 * axes.up[1] + 0.8 * eye[1],
                           -0.35 * axes.right[2] + 0.5 * axes.up[2] + 0.8 * eye[2]});
  constexpr double ambient = 0.45;
  constexpr double levels = 48.0;
  const auto colourOf = [&](const Triangle& t) {
    Vec3 n = unit({t.n[0][0] + t.n[1][0] + t.n[2][0], t.n[0][1] + t.n[1][1] + t.n[2][1], t.n[0][2] + t.n[1][2] + t.n[2][2]});
    if (dot(n, eye) < 0.0) {
      n = {-n[0], -n[1], -n[2]};
    }
    const double lit = std::round((ambient + (1.0 - ambient) * std::max(0.0, dot(n, light))) * levels) / levels;
    const auto& base = colours[t.body];
    return hex({base[0] * lit, base[1] * lit, base[2] * lit});
  };

  // Whole triangles of one face and one tint are merged: the loops bounding them, from the sides that
  // only one of them has, make one polygon. A loop touching itself at a corner is left as triangles.
  std::map<std::pair<std::size_t, std::string>, std::vector<const Triangle*>> groups;
  for (const Triangle& t : kept) {
    if (t.depth == 0) {
      groups[{t.face, colourOf(t)}].push_back(&t);
    } else {
      Polygon one{colourOf(t), {Ring(t.p.begin(), t.p.end())}, t.z[0] + t.z[1] + t.z[2]};
      out.polygons.push_back(std::move(one));
    }
  }
  for (const auto& [group, members] : groups) {
    double key = 0.0;
    std::map<std::pair<std::uint32_t, std::uint32_t>, int> sides;
    for (const Triangle* t : members) {
      key += t->z[0] + t->z[1] + t->z[2];
      for (int k = 0; k < 3; ++k) {
        ++sides[{t->vertex[k], t->vertex[(k + 1) % 3]}];
      }
    }
    key /= static_cast<double>(members.size());
    std::map<std::uint32_t, std::uint32_t> next;
    bool pinched = false;
    for (const auto& [side, count] : sides) {
      if (sides.contains({side.second, side.first})) {
        continue;
      }
      pinched = pinched || count > 1 || next.contains(side.first);
      next[side.first] = side.second;
    }
    std::vector<Ring> rings;
    while (!pinched && !next.empty()) {
      const std::uint32_t start = next.begin()->first;
      Ring ring;
      std::uint32_t at = start;
      do {
        ring.push_back(vertices[at]);
        const auto found = next.find(at);
        if (found == next.end()) {
          pinched = true;
          break;
        }
        at = found->second;
        next.erase(found);
      } while (at != start);
      if (ring.size() >= 3) {
        rings.push_back(std::move(ring));
      }
    }
    if (pinched || rings.empty()) {
      for (const Triangle* t : members) {
        out.polygons.push_back({group.second, {Ring(t->p.begin(), t->p.end())}, t->z[0] + t->z[1] + t->z[2]});
      }
      continue;
    }
    out.polygons.push_back({group.second, std::move(rings), key});
  }
  std::stable_sort(out.polygons.begin(), out.polygons.end(), [](const Polygon& a, const Polygon& b) { return a.key < b.key; });
  return out;
}

}  // namespace

Shading shadeView(std::span<const Body* const> bodies, const kernel::ViewAxes& axes, const std::string& tolerance, double scale,
                  const std::optional<std::array<std::array<double, 2>, 2>>& region) {
  std::string used = tolerance;
  Shaded shaded = shadeOnce(bodies, axes, toleranceOf(used), scale, region);
  while (shaded.polygons.size() > mostPolygons && used != "coarse") {
    used = coarserThan(used);
    shaded = shadeOnce(bodies, axes, toleranceOf(used), scale, region);
  }
  Shading out{Json::array(), used};
  for (const Polygon& polygon : shaded.polygons) {
    out.polygons.push_back(toJson(polygon, false));
  }
  return out;
}

Json clipShadingTo(const Json& polygons, const Json& boundary) {
  const Flat centre = boundary.at("center").get<Flat>();
  std::vector<std::array<double, 3>> planes;
  if (boundary.contains("size")) {
    const Flat size = boundary["size"].get<Flat>();
    planes = {{1.0, 0.0, centre[0] + size[0] / 2.0}, {-1.0, 0.0, -(centre[0] - size[0] / 2.0)}, {0.0, 1.0, centre[1] + size[1] / 2.0},
              {0.0, -1.0, -(centre[1] - size[1] / 2.0)}};
  } else {
    // The circle by the polygon of 96 sides round it, its corners 0.06 percent of the radius outside it: the boundary is drawn over them.
    constexpr int sides = 96;
    const double radius = boundary.at("radius").get<double>();
    for (int k = 0; k < sides; ++k) {
      const double angle = 2.0 * std::numbers::pi * k / sides;
      const double a = std::cos(angle);
      const double b = std::sin(angle);
      planes.push_back({a, b, a * centre[0] + b * centre[1] + radius});
    }
  }
  Json out = Json::array();
  for (const Json& each : polygons) {
    Polygon polygon = fromJson(each);
    const bool left = std::all_of(planes.begin(), planes.end(), [&](const std::array<double, 3>& plane) { return clip(polygon, plane[0], plane[1], plane[2]); });
    if (left) {
      out.push_back(toJson(polygon, false));
    }
  }
  return out;
}

std::array<std::array<double, 2>, 2> detailBox(const Json& boundary) {
  const Flat centre = boundary.at("center").get<Flat>();
  const Flat half = boundary.contains("size") ? Flat{boundary["size"][0].get<double>() / 2.0, boundary["size"][1].get<double>() / 2.0}
                                              : Flat{boundary.at("radius").get<double>(), boundary.at("radius").get<double>()};
  return {Flat{centre[0] - half[0], centre[1] - half[1]}, Flat{centre[0] + half[0], centre[1] + half[1]}};
}

Json layShading(const Json& polygons, const Frame& frame, const std::array<double, 2>& low, const std::array<double, 2>& high) {
  struct Piece {
    Polygon polygon;
    std::vector<bool> past;
  };
  std::vector<Piece> pieces;
  for (const Json& each : polygons) {
    pieces.push_back({fromJson(each), {}});
  }
  for (const Break& one : frame.breaks) {
    const int other = 1 - one.axis;
    // The knots of the nearer line in the view, along the other axis, and its offset across.
    std::vector<Flat> knots;
    Flat at{};
    at[one.axis] = one.from;
    const double first = frame.toSheet(at)[one.axis];
    for (const std::vector<Flat>& line : breakLinePieces(frame, one, low, high)) {
      for (const Flat& q : line) {
        knots.push_back({frame.fromSheet(q)[other], (q[one.axis] - first) / frame.scale});
      }
    }
    if (knots.empty()) {
      continue;
    }
    std::vector<Flat> nearer = knots;
    std::vector<Flat> farther = knots;
    for (std::size_t k = 0; k < knots.size(); ++k) {
      nearer[k][1] += one.from;
      farther[k][1] += one.to;
    }
    std::vector<Piece> next;
    for (const Piece& piece : pieces) {
      for (Polygon& below : clipToLine(piece.polygon, one.axis, nearer, true)) {
        next.push_back({std::move(below), piece.past});
        next.back().past.push_back(false);
      }
      for (Polygon& above : clipToLine(piece.polygon, one.axis, farther, false)) {
        next.push_back({std::move(above), piece.past});
        next.back().past.push_back(true);
      }
    }
    pieces = std::move(next);
  }
  Json out = Json::array();
  for (Piece& piece : pieces) {
    Flat offset{};
    for (std::size_t k = 0; k < frame.breaks.size(); ++k) {
      const Break& one = frame.breaks[k];
      if (piece.past[k]) {
        offset[one.axis] += one.to - one.from - one.gap / frame.scale;
      }
    }
    for (Ring& ring : piece.polygon.rings) {
      for (Flat& p : ring) {
        p = {frame.origin[0] + frame.scale * (p[0] - offset[0]), frame.origin[1] + frame.scale * (p[1] - offset[1])};
      }
    }
    out.push_back(toJson(piece.polygon, true));
  }
  return out;
}

}  // namespace model::drawing
