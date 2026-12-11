// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "drawing_crosshatch.hpp"

#include "drawing_holes.hpp"

#include <algorithm>
#include <array>
#include <cctype>
#include <cmath>
#include <cstdint>
#include <map>
#include <numbers>
#include <numeric>
#include <set>
#include <stdexcept>
#include <string>
#include <unordered_map>
#include <utility>
#include <vector>

namespace model::drawing {

namespace hatching {

namespace {

constexpr double radians = std::numbers::pi / 180.0;
// Ends of curves closer than this on the sheet are one point: the projection gives them to far better.
constexpr double joined = 1e-4;
constexpr double tinyArea = 1e-8;

double cross(const Flat& a, const Flat& b) { return a[0] * b[1] - a[1] * b[0]; }
Flat minus(const Flat& a, const Flat& b) { return {a[0] - b[0], a[1] - b[1]}; }
Flat lerp(const Flat& a, const Flat& b, double t) { return {a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t}; }

double signedArea(const Loop& loop) {
  double twice = 0.0;
  for (std::size_t i = 0; i < loop.size(); ++i) {
    twice += cross(loop[i], loop[(i + 1) % loop.size()]);
  }
  return twice / 2.0;
}

bool insideLoop(const Loop& loop, const Flat& p) {
  bool in = false;
  for (std::size_t i = 0, j = loop.size() - 1; i < loop.size(); j = i++) {
    const Flat& a = loop[i];
    const Flat& b = loop[j];
    if ((a[1] > p[1]) != (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) {
      in = !in;
    }
  }
  return in;
}

void crossings(const std::vector<std::array<Flat, 2>>& segments, std::size_t i, std::size_t j, std::vector<std::vector<double>>& cuts) {
  const auto& [a, b] = segments[i];
  const auto& [c, d] = segments[j];
  const Flat r = minus(b, a);
  const Flat s = minus(d, c);
  const double lr = std::hypot(r[0], r[1]);
  const double ls = std::hypot(s[0], s[1]);
  if (lr < joined || ls < joined) {
    return;
  }
  const double denom = cross(r, s);
  if (std::abs(denom) > 1e-9 * lr * ls) {
    const double t = cross(minus(c, a), s) / denom;
    const double u = cross(minus(c, a), r) / denom;
    const double et = joined / lr;
    const double eu = joined / ls;
    if (t >= -et && t <= 1.0 + et && u >= -eu && u <= 1.0 + eu) {
      cuts[i].push_back(std::clamp(t, 0.0, 1.0));
      cuts[j].push_back(std::clamp(u, 0.0, 1.0));
    }
    return;
  }
  // Parallel: when on one line, each is cut where the ends of the other fall on it.
  if (std::abs(cross(minus(c, a), r)) / lr > joined) {
    return;
  }
  for (const Flat& p : {c, d}) {
    const double t = ((p[0] - a[0]) * r[0] + (p[1] - a[1]) * r[1]) / (lr * lr);
    if (t > 0.0 && t < 1.0) {
      cuts[i].push_back(t);
    }
  }
  for (const Flat& p : {a, b}) {
    const double u = ((p[0] - c[0]) * s[0] + (p[1] - c[1]) * s[1]) / (ls * ls);
    if (u > 0.0 && u < 1.0) {
      cuts[j].push_back(u);
    }
  }
}

// The closed loops the segments make once cut where they cross, ends closer than `joined` merged and
// dangling runs dropped; bounded faces are traced counterclockwise, the outer boundary of each set of
// segments joined together clockwise.
struct Cycle {
  Loop loop;
  double area = 0.0;
  std::size_t component = 0;
};

std::vector<Cycle> cyclesOf(const std::vector<std::array<Flat, 2>>& segments) {
  const std::size_t n = segments.size();
  std::vector<std::vector<double>> cuts(n, std::vector<double>{0.0, 1.0});
  // Pairs are looked for on a uniform grid of about one segment a cell, each pair tested once, in the
  // first cell both boxes share: a view of tens of thousands of segments is cut in linear time.
  double x0 = 1e300;
  double y0 = 1e300;
  double x1 = -1e300;
  double y1 = -1e300;
  for (const auto& [a, b] : segments) {
    x0 = std::min({x0, a[0], b[0]});
    y0 = std::min({y0, a[1], b[1]});
    x1 = std::max({x1, a[0], b[0]});
    y1 = std::max({y1, a[1], b[1]});
  }
  if (n > 0) {
    const double cell = std::max(std::sqrt(std::max((x1 - x0) * (y1 - y0), 1e-6) / static_cast<double>(n)), 1e-3);
    const auto cols = static_cast<long long>(std::floor((x1 - x0) / cell)) + 1;
    const auto index = [&](double v, double low) { return static_cast<long long>(std::floor((v - low + joined) / cell)); };
    std::vector<std::array<long long, 4>> spans(n);
    std::unordered_map<long long, std::vector<std::size_t>> grid;
    for (std::size_t i = 0; i < n; ++i) {
      const auto& [a, b] = segments[i];
      spans[i] = {std::max(0LL, index(std::min(a[0], b[0]) - 2.0 * joined, x0)), std::max(0LL, index(std::min(a[1], b[1]) - 2.0 * joined, y0)),
                  index(std::max(a[0], b[0]), x0), index(std::max(a[1], b[1]), y0)};
      for (long long cx = spans[i][0]; cx <= spans[i][2]; ++cx) {
        for (long long cy = spans[i][1]; cy <= spans[i][3]; ++cy) {
          grid[cy * (cols + 1) + cx].push_back(i);
        }
      }
    }
    for (const auto& [key, members] : grid) {
      const long long cx = key % (cols + 1);
      const long long cy = key / (cols + 1);
      for (std::size_t p = 0; p < members.size(); ++p) {
        for (std::size_t q = p + 1; q < members.size(); ++q) {
          const auto& si = spans[members[p]];
          const auto& sj = spans[members[q]];
          if (std::max(si[0], sj[0]) != cx || std::max(si[1], sj[1]) != cy || std::min(si[2], sj[2]) < cx || std::min(si[3], sj[3]) < cy) {
            continue;
          }
          crossings(segments, std::min(members[p], members[q]), std::max(members[p], members[q]), cuts);
        }
      }
    }
  }
  // Points merged on a grid of cells `joined` wide, a point looked for in the cells round its own.
  std::vector<Flat> points;
  std::map<std::pair<long long, long long>, std::vector<std::size_t>> merged;
  const auto vertex = [&](const Flat& p) {
    const auto cx = static_cast<long long>(std::floor(p[0] / joined));
    const auto cy = static_cast<long long>(std::floor(p[1] / joined));
    for (long long dx = -1; dx <= 1; ++dx) {
      for (long long dy = -1; dy <= 1; ++dy) {
        const auto found = merged.find({cx + dx, cy + dy});
        if (found == merged.end()) {
          continue;
        }
        for (const std::size_t k : found->second) {
          if (std::hypot(points[k][0] - p[0], points[k][1] - p[1]) <= joined) {
            return k;
          }
        }
      }
    }
    points.push_back(p);
    merged[{cx, cy}].push_back(points.size() - 1);
    return points.size() - 1;
  };
  std::set<std::pair<std::size_t, std::size_t>> edges;
  for (std::size_t i = 0; i < n; ++i) {
    std::vector<double>& t = cuts[i];
    std::sort(t.begin(), t.end());
    for (std::size_t k = 0; k + 1 < t.size(); ++k) {
      const std::size_t u = vertex(lerp(segments[i][0], segments[i][1], t[k]));
      const std::size_t v = vertex(lerp(segments[i][0], segments[i][1], t[k + 1]));
      if (u != v) {
        edges.insert({std::min(u, v), std::max(u, v)});
      }
    }
  }
  std::vector<std::set<std::size_t>> around(points.size());
  for (const auto& [u, v] : edges) {
    around[u].insert(v);
    around[v].insert(u);
  }
  // Runs that end nowhere bound nothing.
  std::vector<std::size_t> loose;
  for (std::size_t v = 0; v < around.size(); ++v) {
    if (around[v].size() == 1) {
      loose.push_back(v);
    }
  }
  while (!loose.empty()) {
    const std::size_t v = loose.back();
    loose.pop_back();
    if (around[v].size() != 1) {
      continue;
    }
    const std::size_t w = *around[v].begin();
    around[v].clear();
    around[w].erase(v);
    if (around[w].size() == 1) {
      loose.push_back(w);
    }
  }
  std::vector<std::size_t> parent(points.size());
  std::iota(parent.begin(), parent.end(), 0);
  const auto root = [&](std::size_t v) {
    while (parent[v] != v) {
      parent[v] = parent[parent[v]];
      v = parent[v];
    }
    return v;
  };
  std::vector<std::vector<std::size_t>> sorted(points.size());
  for (std::size_t v = 0; v < points.size(); ++v) {
    sorted[v].assign(around[v].begin(), around[v].end());
    std::sort(sorted[v].begin(), sorted[v].end(), [&](std::size_t a, std::size_t b) {
      return std::atan2(points[a][1] - points[v][1], points[a][0] - points[v][0]) < std::atan2(points[b][1] - points[v][1], points[b][0] - points[v][0]);
    });
    for (const std::size_t w : sorted[v]) {
      parent[root(w)] = root(v);
    }
  }
  std::vector<std::vector<bool>> used(points.size());
  for (std::size_t v = 0; v < points.size(); ++v) {
    used[v].assign(sorted[v].size(), false);
  }
  std::vector<Cycle> cycles;
  for (std::size_t start = 0; start < points.size(); ++start) {
    for (std::size_t k = 0; k < sorted[start].size(); ++k) {
      if (used[start][k]) {
        continue;
      }
      Cycle cycle;
      std::size_t u = start;
      std::size_t slot = k;
      // A face on the left: at each vertex, the edge next clockwise from the one arrived by.
      while (!used[u][slot]) {
        used[u][slot] = true;
        cycle.loop.push_back(points[u]);
        const std::size_t v = sorted[u][slot];
        const auto& next = sorted[v];
        const auto back = static_cast<std::size_t>(std::find(next.begin(), next.end(), u) - next.begin());
        slot = (back + next.size() - 1) % next.size();
        u = v;
      }
      cycle.area = signedArea(cycle.loop);
      cycle.component = root(start);
      if (cycle.loop.size() >= 3 && std::abs(cycle.area) > tinyArea) {
        cycles.push_back(std::move(cycle));
      }
    }
  }
  return cycles;
}

std::vector<Loop> aroundIn(const std::vector<Cycle>& cycles, const Flat& seed) {
  const Cycle* outer = nullptr;
  for (const Cycle& c : cycles) {
    if (c.area > 0.0 && (outer == nullptr || c.area < outer->area) && insideLoop(c.loop, seed)) {
      outer = &c;
    }
  }
  if (outer == nullptr) {
    return {};
  }
  std::vector<Loop> out{outer->loop};
  // The loops of other sets inside the region, smaller than it and away from the seed: those a hole could lie in.
  std::vector<const Cycle*> within;
  for (const Cycle& m : cycles) {
    if (m.area > 0.0 && &m != outer && m.component != outer->component && m.area < outer->area && insideLoop(outer->loop, m.loop.front()) &&
        !insideLoop(m.loop, seed)) {
      within.push_back(&m);
    }
  }
  for (const Cycle& hole : cycles) {
    if (hole.area > 0.0 || hole.component == outer->component || !insideLoop(outer->loop, hole.loop.front()) || insideLoop(hole.loop, seed)) {
      continue;
    }
    // Within another loop inside the region, it is an island of that loop, not a hole of the region.
    const bool nested = std::any_of(within.begin(), within.end(), [&](const Cycle* m) { return m->component != hole.component && insideLoop(m->loop, hole.loop.front()); });
    if (!nested) {
      out.push_back(hole.loop);
    }
  }
  return out;
}

}  // namespace

std::vector<std::array<Flat, 2>> segmentsOf(const std::vector<Json>& curves, double tolerance) {
  std::vector<std::array<Flat, 2>> out;
  const auto conic = [&](const Flat& center, double major, double minor, double rotation, double from, double to) {
    const double step = major > tolerance ? 2.0 * std::acos(1.0 - tolerance / major) / radians : 90.0;
    const int count = std::clamp(static_cast<int>(std::ceil((to - from) / step)), 4, 1024);
    const double c = std::cos(rotation * radians);
    const double s = std::sin(rotation * radians);
    const auto at = [&](double degrees) {
      const double u = major * std::cos(degrees * radians);
      const double v = minor * std::sin(degrees * radians);
      return Flat{center[0] + u * c - v * s, center[1] + u * s + v * c};
    };
    Flat last = at(from);
    for (int i = 1; i <= count; ++i) {
      const Flat next = at(from + (to - from) * i / count);
      out.push_back({last, next});
      last = next;
    }
  };
  for (const Json& curve : curves) {
    const std::string type = curve.value("type", curve.value("kind", ""));
    if (type == "line" && curve.contains("start")) {
      out.push_back({curve.at("start").get<Flat>(), curve.at("end").get<Flat>()});
    } else if (type == "circle") {
      const double r = curve.at("radius").get<double>();
      conic(curve.at("center").get<Flat>(), r, r, 0.0, curve.value("startAngle", 0.0), curve.value("endAngle", 360.0));
    } else if (type == "ellipse") {
      conic(curve.at("center").get<Flat>(), curve.at("majorRadius").get<double>(), curve.at("minorRadius").get<double>(), curve.value("rotation", 0.0),
            curve.value("startAngle", 0.0), curve.value("endAngle", 360.0));
    } else if (type == "polyline" || type == "line") {
      const Json& points = curve.at("points");
      for (std::size_t i = 0; i + 1 < points.size(); ++i) {
        out.push_back({points[i].get<Flat>(), points[i + 1].get<Flat>()});
      }
    }
  }
  return out;
}

std::vector<Loop> regionAround(const std::vector<std::array<Flat, 2>>& segments, const Flat& seed) { return aroundIn(cyclesOf(segments), seed); }

std::vector<Loop> regionOf(const std::vector<std::array<Flat, 2>>& segments) {
  std::vector<Loop> out;
  for (const Cycle& c : cyclesOf(segments)) {
    if (c.area < 0.0) {
      out.push_back(c.loop);
    }
  }
  return out;
}

bool inside(const std::vector<Loop>& loops, const Flat& point) {
  bool in = false;
  for (const Loop& loop : loops) {
    in = in != insideLoop(loop, point);
  }
  return in;
}

double areaOf(const std::vector<Loop>& loops) {
  double area = 0.0;
  for (std::size_t i = 0; i < loops.size(); ++i) {
    std::size_t depth = 0;
    for (std::size_t j = 0; j < loops.size(); ++j) {
      depth += j != i && insideLoop(loops[j], loops[i].front()) ? 1 : 0;
    }
    area += (depth % 2 == 0 ? 1.0 : -1.0) * std::abs(signedArea(loops[i]));
  }
  return area;
}

std::optional<std::array<double, 4>> textBox(const Json& dimension) {
  if (!dimension.contains("text") || !dimension["text"].is_string() || !dimension.contains("textPosition")) {
    return std::nullopt;
  }
  const double height = dimension.value("textHeight", 3.5);
  const double width = display::advanceOf(dimension["text"].get<std::string>(), height);
  const double angle = dimension.value("textAngle", 0.0) * radians;
  const Flat up{-std::sin(angle), std::cos(angle)};
  const Flat along{std::cos(angle), std::sin(angle)};
  const Flat foot = dimension.at("textPosition").get<Flat>();
  const Flat middle = dimension.contains("textCentre") ? dimension["textCentre"].get<Flat>() : Flat{foot[0] + up[0] * height / 2.0, foot[1] + up[1] * height / 2.0};
  std::array<double, 4> box{1e300, 1e300, -1e300, -1e300};
  for (const double a : {-0.5, 0.5}) {
    for (const double b : {-0.5, 0.5}) {
      const Flat p{middle[0] + along[0] * width * a + up[0] * height * b, middle[1] + along[1] * width * a + up[1] * height * b};
      box = {std::min(box[0], p[0]), std::min(box[1], p[1]), std::max(box[2], p[0]), std::max(box[3], p[1])};
    }
  }
  return box;
}

std::vector<std::array<Flat, 2>> hatchLines(const std::vector<Loop>& loops, double spacing, double angle, double offset) {
  const double c = std::cos(angle * radians);
  const double s = std::sin(angle * radians);
  const auto back = [&](double u, double v) { return Flat{u * c - v * s, u * s + v * c}; };
  std::vector<Loop> turned;
  double low = 1e300;
  double high = -1e300;
  for (const Loop& loop : loops) {
    Loop& t = turned.emplace_back();
    for (const Flat& p : loop) {
      t.push_back({p[0] * c + p[1] * s, -p[0] * s + p[1] * c});
      low = std::min(low, t.back()[1]);
      high = std::max(high, t.back()[1]);
    }
  }
  std::vector<std::array<Flat, 2>> out;
  // Ten thousand lines are a hatch no sheet holds, as for the hatch of a section.
  if (turned.empty() || high < low || (high - low) / spacing > 1e4) {
    return out;
  }
  for (auto k = static_cast<long>(std::ceil((low - offset) / spacing)); static_cast<double>(k) * spacing + offset <= high; ++k) {
    const double v = static_cast<double>(k) * spacing + offset;
    std::vector<double> crossings;
    for (const Loop& loop : turned) {
      for (std::size_t i = 0; i < loop.size(); ++i) {
        const Flat& a = loop[i];
        const Flat& b = loop[(i + 1) % loop.size()];
        if ((a[1] <= v && v < b[1]) || (b[1] <= v && v < a[1])) {
          crossings.push_back(a[0] + (v - a[1]) * (b[0] - a[0]) / (b[1] - a[1]));
        }
      }
    }
    std::sort(crossings.begin(), crossings.end());
    for (std::size_t i = 0; i + 1 < crossings.size(); i += 2) {
      if (crossings[i + 1] - crossings[i] > 1e-6) {
        out.push_back({back(crossings[i], v), back(crossings[i + 1], v)});
      }
    }
  }
  return out;
}

std::vector<Loop> trapezoids(const std::vector<Loop>& loops) {
  std::vector<double> levels;
  for (const Loop& loop : loops) {
    for (const Flat& p : loop) {
      levels.push_back(p[1]);
    }
  }
  std::sort(levels.begin(), levels.end());
  levels.erase(std::unique(levels.begin(), levels.end()), levels.end());
  std::vector<Loop> out;
  for (std::size_t k = 0; k + 1 < levels.size(); ++k) {
    const double y0 = levels[k];
    const double y1 = levels[k + 1];
    const double mid = (y0 + y1) / 2.0;
    std::vector<std::array<double, 3>> crossings;
    for (const Loop& loop : loops) {
      for (std::size_t i = 0; i < loop.size(); ++i) {
        const Flat& a = loop[i];
        const Flat& b = loop[(i + 1) % loop.size()];
        if ((a[1] < mid) != (b[1] < mid)) {
          const auto xAt = [&](double y) { return a[0] + (y - a[1]) * (b[0] - a[0]) / (b[1] - a[1]); };
          crossings.push_back({xAt(mid), xAt(y0), xAt(y1)});
        }
      }
    }
    std::sort(crossings.begin(), crossings.end());
    for (std::size_t i = 0; i + 1 < crossings.size(); i += 2) {
      out.push_back({{crossings[i][1], y0}, {crossings[i + 1][1], y0}, {crossings[i + 1][2], y1}, {crossings[i][2], y1}});
    }
  }
  return out;
}

}  // namespace hatching

struct ViewCurves::Prepared {
  // The visible curves and the break lines of the view on its sheet, as segments, and the loops all of them close.
  std::vector<Json> curves;
  std::vector<std::array<hatching::Flat, 2>> breaks;
  std::vector<hatching::Cycle> cycles;
  bool cycled = false;
};

namespace {

using hatching::Flat;
using hatching::Loop;

constexpr std::array<const char*, 4> crosshatchPatterns{"general", "steel", "bronze", "lead"};
constexpr std::array<const char*, 2> fillPatterns{"solid", "dots"};
constexpr double defaultDistance = 3.0;
constexpr double defaultAngle = 45.0;
constexpr std::size_t mostBoundaryCurves = 256;
constexpr std::size_t mostKeptPoints = 50000;
constexpr double mostDots = 2e4;
// Conics are cut into chords within this of them on the sheet.
constexpr double chordTolerance = 0.01;
// Around what is left unhatched.
constexpr double islandMargin = 1.0;
// A region found again is the one last found when either covers this share of the other.
constexpr double sameRegion = 0.9;

std::string patternFrom(const std::string& kind, const Json& value) {
  const auto& names = kind == "crosshatch" ? std::vector<const char*>(crosshatchPatterns.begin(), crosshatchPatterns.end())
                                           : std::vector<const char*>(fillPatterns.begin(), fillPatterns.end());
  if (value.is_string() && std::any_of(names.begin(), names.end(), [&](const char* n) { return value == n; })) {
    return value.get<std::string>();
  }
  throw std::invalid_argument(kind == "crosshatch" ? "the pattern of a crosshatch is general, steel, bronze or lead" : "the pattern of an area fill is solid or dots");
}

double numberIn(const Json& value, double low, double high, bool highIncluded, const char* problem) {
  if (!value.is_number() || !std::isfinite(value.get<double>()) || value.get<double>() < low || value.get<double>() > high ||
      (!highIncluded && value.get<double>() >= high)) {
    throw std::invalid_argument(problem);
  }
  return value.get<double>();
}

std::string colourFrom(const Json& value) {
  const std::string text = value.is_string() ? value.get<std::string>() : "";
  if (text.size() != 7 || text[0] != '#' || !std::all_of(text.begin() + 1, text.end(), [](char c) { return std::isxdigit(static_cast<unsigned char>(c)) != 0; })) {
    throw std::invalid_argument("a colour is #rrggbb");
  }
  std::string lower = text;
  std::transform(lower.begin(), lower.end(), lower.begin(), [](char c) { return static_cast<char>(std::tolower(static_cast<unsigned char>(c))); });
  return lower;
}

// Writes into `into` the field `key` of a hatch from `value`, checked; null takes it away.
void fieldInto(Json& into, const std::string& kind, const std::string& key, const Json& value) {
  if (value.is_null()) {
    into.erase(key);
    if (key == "pattern") {
      into[key] = kind == "crosshatch" ? "general" : "solid";
    }
    return;
  }
  if (key == "pattern") {
    into[key] = patternFrom(kind, value);
  } else if (key == "distance") {
    into[key] = numberIn(value, 0.5, 50.0, true, "the distance of a crosshatch is 0.5 to 50 mm on the sheet");
  } else if (key == "angle") {
    into[key] = numberIn(value, 0.0, 180.0, false, "the angle of a crosshatch is from 0 to less than 180 degrees");
  } else if (key == "color") {
    into[key] = colourFrom(value);
  } else if (key == "lineWidth") {
    into[key] = numberIn(value, 0.13, 2.0, true, "the width of a crosshatch is 0.13 to 2 mm");
  } else if (key == "islands") {
    if (!value.is_boolean()) {
      throw std::invalid_argument("islands is true or false");
    }
    if (value.get<bool>()) {
      into.erase(key);
    } else {
      into[key] = false;
    }
  }
}

bool fieldKey(const std::string& key) {
  return key == "pattern" || key == "distance" || key == "angle" || key == "color" || key == "lineWidth" || key == "islands";
}

void checkCurves(const Json& curves) {
  if (!curves.is_array() || curves.empty() || curves.size() > mostBoundaryCurves ||
      !std::all_of(curves.begin(), curves.end(), [](const Json& c) { return c.is_object() && !c.empty(); })) {
    throw std::invalid_argument("the boundary curves of a crosshatch are 1 to 256 sources of curves of its view");
  }
}

ViewCurves::Prepared& preparedOf(const ViewCurves& curves, std::uint32_t view) {
  auto found = curves.cache.find(view);
  if (found == curves.cache.end()) {
    auto made = std::make_shared<ViewCurves::Prepared>();
    const Json laid = curves.of(view);
    const Json lists = laid.value("curves", Json::object());
    for (const char* key : {"visibleSharp", "visibleSmooth", "visibleSilhouette", "sketch"}) {
      for (const Json& curve : lists.value(key, Json::array())) {
        made->curves.push_back(curve);
      }
    }
    // The break lines of a broken view close the regions its curves, cut at them, leave open.
    std::vector<Json> lines;
    for (const Json& item : laid.value("items", Json::array())) {
      if (item.value("kind", "") == "polyline" && item.value("layer", "") == "VISIBLE" && !item.value("closed", false)) {
        lines.push_back(item);
      }
    }
    made->breaks = hatching::segmentsOf(lines, chordTolerance);
    found = curves.cache.emplace(view, std::move(made)).first;
  }
  return *found->second;
}

double distanceToLoops(const std::vector<Loop>& loops, const Flat& p) {
  double best = 1e300;
  for (const Loop& loop : loops) {
    for (std::size_t i = 0; i < loop.size(); ++i) {
      const Flat& a = loop[i];
      const Flat& b = loop[(i + 1) % loop.size()];
      const Flat d{b[0] - a[0], b[1] - a[1]};
      const double len = d[0] * d[0] + d[1] * d[1];
      const double t = len > 0.0 ? std::clamp(((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / len, 0.0, 1.0) : 0.0;
      best = std::min(best, std::hypot(a[0] + d[0] * t - p[0], a[1] + d[1] * t - p[1]));
    }
  }
  return best;
}

// The region of an annotation found now in the curves of its view, on the sheet: empty when it is not found.
std::vector<Loop> regionNow(const Json& drawing, const Json& annotation, const ViewCurves* curves) {
  if (curves == nullptr || !curves->of) {
    return {};
  }
  const std::uint32_t view = annotation.at("view").get<std::uint32_t>();
  const Json& boundary = annotation.at("boundary");
  try {
    ViewCurves::Prepared& prepared = preparedOf(*curves, view);
    if (boundary.contains("point")) {
      if (!prepared.cycled) {
        auto segments = hatching::segmentsOf(prepared.curves, chordTolerance);
        segments.insert(segments.end(), prepared.breaks.begin(), prepared.breaks.end());
        prepared.cycles = hatching::cyclesOf(segments);
        prepared.cycled = true;
      }
      return hatching::aroundIn(prepared.cycles, frameOf(drawing, view).toSheet(boundary["point"].get<Flat>()));
    }
    std::vector<Json> picked;
    for (const Json& curve : prepared.curves) {
      if (std::find(boundary["curves"].begin(), boundary["curves"].end(), curve.value("source", Json())) != boundary["curves"].end()) {
        picked.push_back(curve);
      }
    }
    auto segments = hatching::segmentsOf(picked, chordTolerance);
    const std::size_t own = segments.size();
    segments.insert(segments.end(), prepared.breaks.begin(), prepared.breaks.end());
    std::vector<Loop> loops = hatching::regionOf(segments);
    // Every curve named is found and runs on the boundary of the region, else the region is not that one.
    for (const Json& source : boundary["curves"]) {
      if (std::none_of(picked.begin(), picked.end(), [&](const Json& c) { return c.value("source", Json()) == source; })) {
        return {};
      }
    }
    for (std::size_t i = 0; i < own; ++i) {
      const Flat middle = hatching::lerp(segments[i][0], segments[i][1], 0.5);
      if (distanceToLoops(loops, middle) > 1e-3) {
        return {};
      }
    }
    return loops;
  } catch (const kernel::GeometryFault&) {
    throw;
  } catch (const std::exception&) {
    return {};
  }
}

// The share of what `a` encloses that `b` encloses too, from the middles of the pieces of `a`.
double shareIn(const std::vector<Loop>& a, const std::vector<Loop>& b) {
  std::vector<std::pair<double, Flat>> pieces;
  for (const Loop& t : hatching::trapezoids(a)) {
    const double area = std::abs(((t[1][0] - t[0][0]) + (t[2][0] - t[3][0])) / 2.0 * (t[2][1] - t[1][1]));
    pieces.emplace_back(area, Flat{(t[0][0] + t[1][0] + t[2][0] + t[3][0]) / 4.0, (t[0][1] + t[2][1]) / 2.0});
  }
  std::sort(pieces.begin(), pieces.end(), [](const auto& x, const auto& y) { return x.first > y.first; });
  pieces.resize(std::min<std::size_t>(pieces.size(), 400));
  double total = 0.0;
  double shared = 0.0;
  for (const auto& [area, middle] : pieces) {
    total += area;
    shared += hatching::inside(b, middle) ? area : 0.0;
  }
  return total > 0.0 ? shared / total : 0.0;
}

Json keptLoops(const std::vector<Loop>& loops, const Frame& frame) {
  Json out = Json::array();
  std::size_t count = 0;
  for (const Loop& loop : loops) {
    Json kept = Json::array();
    for (const Flat& p : loop) {
      const Flat q = frame.fromSheet(p);
      kept.push_back({std::round(q[0] * 1e6) / 1e6, std::round(q[1] * 1e6) / 1e6});
    }
    count += loop.size();
    out.push_back(std::move(kept));
  }
  if (count > mostKeptPoints) {
    throw std::invalid_argument("the region of a crosshatch is too detailed to keep");
  }
  return out;
}

std::vector<Loop> sheetLoops(const Json& kept, const Frame& frame) {
  std::vector<Loop> loops;
  for (const Json& one : kept) {
    Loop& loop = loops.emplace_back();
    for (const Json& p : one) {
      loop.push_back(frame.toSheet(p.get<Flat>()));
    }
  }
  return loops;
}

void checkLoops(const Json& loops) {
  std::size_t count = 0;
  if (!loops.is_array() || loops.empty()) {
    throw std::invalid_argument("a crosshatch keeps the loops of its region");
  }
  for (const Json& loop : loops) {
    if (!loop.is_array() || loop.size() < 3) {
      throw std::invalid_argument("a crosshatch keeps the loops of its region");
    }
    for (const Json& p : loop) {
      holes::pointOf(p, "a point of a region");
    }
    count += loop.size();
  }
  if (count > mostKeptPoints) {
    throw std::invalid_argument("the region of a crosshatch is too detailed to keep");
  }
}

// The box of the loops in axes turned by `angle`: how many dots of a grid `distance` apart it may hold.
double dotsIn(const std::vector<Loop>& loops, double distance, double angle) {
  const double c = std::cos(angle * std::numbers::pi / 180.0);
  const double s = std::sin(angle * std::numbers::pi / 180.0);
  std::array<double, 4> box{1e300, 1e300, -1e300, -1e300};
  for (const Loop& loop : loops) {
    for (const Flat& p : loop) {
      const double u = p[0] * c + p[1] * s;
      const double v = -p[0] * s + p[1] * c;
      box = {std::min(box[0], u), std::min(box[1], v), std::max(box[2], u), std::max(box[3], v)};
    }
  }
  return (box[2] - box[0] + distance) * (box[3] - box[1] + distance) / (distance * distance);
}

display::Item hatchLine(const Flat& from, const Flat& to, double width, const std::string& colour, display::Item::LineStyle style) {
  display::Item item = display::line(display::Layer::Hatch, width, from, to);
  item.color = colour;
  item.style = style;
  return item;
}

bool segmentsCross(const Flat& a, const Flat& b, const Flat& c, const Flat& d) {
  const double d1 = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const double d2 = (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]);
  const double d3 = (d[0] - c[0]) * (a[1] - c[1]) - (d[1] - c[1]) * (a[0] - c[0]);
  const double d4 = (d[0] - c[0]) * (b[1] - c[1]) - (d[1] - c[1]) * (b[0] - c[0]);
  return ((d1 > 0) != (d2 > 0)) && ((d3 > 0) != (d4 > 0));
}

// Whether a box lies inside the region, crossing none of its edges.
bool islandIn(const std::vector<Loop>& loops, const std::array<double, 4>& box) {
  const std::array<Flat, 4> corners{Flat{box[0], box[1]}, Flat{box[2], box[1]}, Flat{box[2], box[3]}, Flat{box[0], box[3]}};
  if (!std::all_of(corners.begin(), corners.end(), [&](const Flat& c) { return hatching::inside(loops, c); })) {
    return false;
  }
  for (const Loop& loop : loops) {
    for (std::size_t i = 0; i < loop.size(); ++i) {
      const Flat& a = loop[i];
      const Flat& b = loop[(i + 1) % loop.size()];
      if (a[0] > box[0] && a[0] < box[2] && a[1] > box[1] && a[1] < box[3]) {
        return false;
      }
      for (std::size_t k = 0; k < 4; ++k) {
        if (segmentsCross(a, b, corners.at(k), corners.at((k + 1) % 4))) {
          return false;
        }
      }
    }
  }
  return true;
}

// The boxes grown by the margin, those that overlap merged into the box round them until none do.
std::vector<std::array<double, 4>> mergedIslands(const std::vector<std::array<double, 4>>& islands) {
  std::vector<std::array<double, 4>> boxes;
  boxes.reserve(islands.size());
  for (const auto& b : islands) {
    boxes.push_back({b[0] - islandMargin, b[1] - islandMargin, b[2] + islandMargin, b[3] + islandMargin});
  }
  for (bool again = true; again;) {
    again = false;
    for (std::size_t i = 0; i < boxes.size() && !again; ++i) {
      for (std::size_t j = i + 1; j < boxes.size() && !again; ++j) {
        const auto& p = boxes[i];
        const auto& q = boxes[j];
        if (p[0] <= q[2] && q[0] <= p[2] && p[1] <= q[3] && q[1] <= p[3]) {
          boxes[i] = {std::min(p[0], q[0]), std::min(p[1], q[1]), std::max(p[2], q[2]), std::max(p[3], q[3])};
          boxes.erase(boxes.begin() + static_cast<std::ptrdiff_t>(j));
          again = true;
        }
      }
    }
  }
  return boxes;
}

std::string memoryKey(const Json& annotation) { return std::to_string(annotation.value("id", 0U)) + "|" + annotation.at("boundary").dump(); }

}  // namespace

bool hatchKind(const std::string& kind) { return kind == "crosshatch" || kind == "areaFill"; }

Json madeHatch(const Json& drawing, const Json& params, const ViewCurves* curves, const Json* before) {
  const std::string kind = before != nullptr ? before->at("kind").get<std::string>() : params.at("kind").get<std::string>();
  const std::string title = kind == "crosshatch" ? "a crosshatch" : "an area fill";
  for (const auto& [key, value] : params.items()) {
    const bool kept = key == "kind" || key == "view";
    if (key == "doc" || key == "boundary" || fieldKey(key) || (before == nullptr && kept) || (before != nullptr && key == "id")) {
      continue;
    }
    std::string problem = title;
    problem.append(before != nullptr && kept ? " keeps its " : " has no ").append(key);
    throw std::invalid_argument(problem);
  }
  Json a = before != nullptr ? *before : Json{{"kind", kind}};
  if (before == nullptr) {
    if (!params.contains("view")) {
      throw std::invalid_argument(title + " is in a view");
    }
    const std::uint32_t view = holes::idOf(params["view"], "a view");
    viewOf(drawing, view);
    a["view"] = view;
    a["pattern"] = kind == "crosshatch" ? "general" : "solid";
    a["distance"] = defaultDistance;
    a["angle"] = defaultAngle;
    if (!params.contains("boundary")) {
      throw std::invalid_argument(title + " has a boundary: a point inside a region, or the curves around it");
    }
  }
  for (const auto& [key, value] : params.items()) {
    if (fieldKey(key)) {
      fieldInto(a, kind, key, value);
    }
  }
  const Frame frame = frameOf(drawing, a.at("view").get<std::uint32_t>());
  if (params.contains("boundary")) {
    const Json& given = params["boundary"];
    if (given.is_object() && given.size() == 1 && given.contains("point")) {
      a["boundary"] = {{"point", frame.fromSheet(holes::pointOf(given["point"], "a point inside a region"))}};
    } else if (given.is_object() && given.size() == 1 && given.contains("curves")) {
      checkCurves(given["curves"]);
      a["boundary"] = given;
    } else {
      throw std::invalid_argument("the boundary of " + title + " is {point} or {curves}");
    }
    const std::vector<Loop> loops = regionNow(drawing, a, curves);
    if (loops.empty()) {
      throw std::invalid_argument(a["boundary"].contains("point") ? "no closed region of the view is around that point" : "the boundary curves do not close a region");
    }
    a["measured"] = keptLoops(loops, frame);
  }
  if (kind == "areaFill" && a.value("pattern", "") == "dots" &&
      dotsIn(sheetLoops(a.at("measured"), frame), a.value("distance", defaultDistance), a.value("angle", defaultAngle)) > mostDots) {
    throw std::invalid_argument("the dots of an area fill would be too many for its region: give a larger distance");
  }
  return a;
}

Json laidHatch(const Json& drawing, const Json& annotation, const ViewCurves* curves, const std::vector<std::array<double, 4>>& islands) {
  const std::string kind = annotation.at("kind").get<std::string>();
  const Frame frame = frameOf(drawing, annotation.at("view").get<std::uint32_t>());
  const bool seeded = annotation.at("boundary").contains("point");
  // The region last found: remembered from the last layout, else as it was made.
  const std::string key = memoryKey(annotation);
  const Json* remembered = nullptr;
  if (curves != nullptr && curves->memory != nullptr) {
    const auto found = curves->memory->find(key);
    remembered = found != curves->memory->end() ? &found->second : nullptr;
  }
  const std::vector<Loop> last = sheetLoops(remembered != nullptr ? *remembered : annotation.at("measured"), frame);
  std::vector<Loop> loops = regionNow(drawing, annotation, curves);
  // About a point, a region found that is neither within the last one nor round it is another region the
  // point fell into (a hole grown over it): the hatch is retained rather than moved there.
  if (seeded && !loops.empty() && shareIn(loops, last) < sameRegion && shareIn(last, loops) < sameRegion) {
    loops.clear();
  }
  const bool retained = loops.empty();
  if (retained) {
    loops = last;
  } else if (curves != nullptr && curves->memory != nullptr && curves->remember) {
    (*curves->memory)[key] = keptLoops(loops, frame);
  }
  const std::size_t found = loops.size();
  std::size_t left = 0;
  if (annotation.value("islands", true)) {
    const std::vector<Loop> region = loops;
    for (const auto& box : mergedIslands(islands)) {
      if (islandIn(region, box)) {
        loops.push_back({{box[0], box[1]}, {box[0], box[3]}, {box[2], box[3]}, {box[2], box[1]}});
        ++left;
      }
    }
  }
  const Json sheet = holes::sheetOf(drawing, frame.sheet);
  const double thin = display::weightsOf(sheet.at("width").get<double>(), sheet.at("height").get<double>())[1];
  const double width = annotation.value("lineWidth", thin);
  // A retained one is drawn in the colour of retained annotations, as the others.
  const std::string colour = retained ? "" : annotation.value("color", "");
  double distance = annotation.value("distance", defaultDistance);
  const double angle = annotation.value("angle", defaultAngle);
  const std::string pattern = annotation.value("pattern", kind == "crosshatch" ? "general" : "solid");
  std::vector<display::Item> items;
  if (kind == "crosshatch") {
    struct Family {
      double turn;
      double offset;
      display::Item::LineStyle style;
    };
    std::vector<Family> families{{0.0, 0.0, display::Item::LineStyle::Continuous}};
    if (pattern == "steel") {
      families.push_back({0.0, 0.25, display::Item::LineStyle::Continuous});
    } else if (pattern == "bronze") {
      families.push_back({0.0, 0.5, display::Item::LineStyle::Dashed});
    } else if (pattern == "lead") {
      families.push_back({90.0, 0.0, display::Item::LineStyle::Continuous});
    }
    for (const Family& f : families) {
      for (const auto& [from, to] : hatching::hatchLines(loops, distance, std::fmod(angle + f.turn, 180.0), f.offset * distance)) {
        items.push_back(hatchLine(from, to, width, colour, f.style));
      }
    }
  } else if (pattern == "solid") {
    // One fill of all the loops by the even-odd rule, which no seam crosses on screen or in a file.
    display::Item fill;
    fill.kind = display::Item::Kind::Fill;
    fill.layer = display::Layer::Hatch;
    fill.color = colour;
    for (const Loop& loop : loops) {
      if (!fill.points.empty()) {
        fill.rings.push_back(fill.points.size());
      }
      fill.points.insert(fill.points.end(), loop.begin(), loop.end());
    }
    items.push_back(std::move(fill));
  } else {
    // A region grown since it was made spreads its dots, so that a sheet still holds them.
    const double count = dotsIn(loops, distance, angle);
    if (count > mostDots) {
      distance *= std::sqrt(count / mostDots) * 1.01;
    }
    const double c = std::cos(angle * std::numbers::pi / 180.0);
    const double s = std::sin(angle * std::numbers::pi / 180.0);
    std::array<double, 4> box{1e300, 1e300, -1e300, -1e300};
    for (const Loop& loop : loops) {
      for (const Flat& p : loop) {
        const double u = p[0] * c + p[1] * s;
        const double v = -p[0] * s + p[1] * c;
        box = {std::min(box[0], u), std::min(box[1], v), std::max(box[2], u), std::max(box[3], v)};
      }
    }
    for (auto i = static_cast<long>(std::ceil(box[0] / distance)); static_cast<double>(i) * distance <= box[2]; ++i) {
      for (auto j = static_cast<long>(std::ceil(box[1] / distance)); static_cast<double>(j) * distance <= box[3]; ++j) {
        const double u = static_cast<double>(i) * distance;
        const double v = static_cast<double>(j) * distance;
        const Flat at{u * c - v * s, u * s + v * c};
        if (!hatching::inside(loops, at)) {
          continue;
        }
        display::Item dot;
        dot.kind = display::Item::Kind::Fill;
        dot.layer = display::Layer::Hatch;
        dot.color = colour;
        for (int k = 0; k < 8; ++k) {
          dot.points.push_back({at[0] + width * std::cos(k * std::numbers::pi / 4.0), at[1] + width * std::sin(k * std::numbers::pi / 4.0)});
        }
        items.push_back(std::move(dot));
      }
    }
  }
  Json laid = annotation;
  laid.erase("measured");
  laid["boundary"] = {{"type", seeded ? "point" : "curves"}};
  if (seeded) {
    laid["seed"] = frame.toSheet(annotation["boundary"]["point"].get<Flat>());
  }
  laid["sheet"] = frame.sheet;
  laid["state"] = retained ? "retained" : "upToDate";
  laid["loops"] = found;
  laid["textIslands"] = left;
  laid["filledArea"] = hatching::areaOf(loops);
  laid["leaders"] = Json::array();
  display::List list;
  list.items = items;
  laid["items"] = display::toJson(list)["items"];
  laid["box"] = holes::boxOf(items);
  return laid;
}

void checkHatch(const Json& drawing, const Json& annotation) {
  const std::string kind = annotation.at("kind").get<std::string>();
  for (const auto& [key, value] : annotation.items()) {
    if (key != "id" && key != "kind" && key != "view" && key != "boundary" && key != "measured" && !fieldKey(key)) {
      throw std::invalid_argument("an annotation has no " + key);
    }
  }
  viewOf(drawing, holes::idOf(annotation.at("view"), "a view"));
  Json copy = Json::object();
  for (const auto& [key, value] : annotation.items()) {
    if (fieldKey(key)) {
      fieldInto(copy, kind, key, value);
      if (copy[key] != value) {
        throw std::invalid_argument("a field of an annotation is not in its form");
      }
    }
  }
  patternFrom(kind, annotation.at("pattern"));
  const Json& boundary = annotation.at("boundary");
  if (boundary.is_object() && boundary.size() == 1 && boundary.contains("point")) {
    holes::pointOf(boundary["point"], "a point inside a region");
  } else if (boundary.is_object() && boundary.size() == 1 && boundary.contains("curves")) {
    checkCurves(boundary["curves"]);
  } else {
    throw std::invalid_argument("the boundary of a crosshatch is {point} or {curves}");
  }
  checkLoops(annotation.at("measured"));
}

}  // namespace model::drawing
