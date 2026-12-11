// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "dxf_import.hpp"

#include <algorithm>
#include <array>
#include <charconv>
#include <cmath>
#include <functional>
#include <iterator>
#include <map>
#include <numbers>
#include <optional>
#include <set>
#include <stdexcept>
#include <string>
#include <vector>

namespace model::dxf {

namespace {

using Point = std::array<double, 2>;

struct Pair {
  int code = 0;
  std::string value;
};

std::string_view trimmed(std::string_view text) {
  while (!text.empty() && (text.front() == ' ' || text.front() == '\t')) {
    text.remove_prefix(1);
  }
  while (!text.empty() && (text.back() == '\r' || text.back() == ' ' || text.back() == '\t')) {
    text.remove_suffix(1);
  }
  return text;
}

std::vector<Pair> pairsOf(std::string_view content) {
  if (content.starts_with("\xEF\xBB\xBF")) {
    content.remove_prefix(3);
  }
  if (content.starts_with("AutoCAD Binary DXF")) {
    throw std::runtime_error("a binary DXF file is not read: save it as ASCII DXF");
  }
  std::vector<std::string_view> lines;
  for (std::size_t at = 0; at <= content.size();) {
    const std::size_t end = std::min(content.find('\n', at), content.size());
    lines.push_back(content.substr(at, end - at));
    at = end + 1;
  }
  while (!lines.empty() && trimmed(lines.back()).empty()) {
    lines.pop_back();
  }
  std::vector<Pair> pairs;
  for (std::size_t k = 0; k + 1 < lines.size(); k += 2) {
    const std::string_view code = trimmed(lines[k]);
    Pair pair;
    const auto [end, error] = std::from_chars(code.data(), code.data() + code.size(), pair.code);
    if (error != std::errc() || code.empty() || end != code.data() + code.size()) {
      throw std::runtime_error("this is not a DXF file that can be read: line " + std::to_string(k + 1) + " is no group code");
    }
    pair.value = std::string(trimmed(lines[k + 1]));
    pairs.push_back(std::move(pair));
  }
  if (pairs.empty() || pairs.front().code != 0) {
    throw std::runtime_error("this is not a DXF file that can be read");
  }
  return pairs;
}

// Beyond this a value is no length of a drawing, and the grid of shared points could not hold it.
constexpr double largestValue = 1e12;

// Values the file gave that are no number: read as 0 and counted, the count reported with the skipped entities.
thread_local int badValues = 0;

double numberOf(const std::string& text) {
  double value = 0.0;
  const char* begin = text.data() + (text.starts_with('+') ? 1 : 0);
  const char* last = text.data() + text.size();
  const auto [end, error] = std::from_chars(begin, last, value);
  if (error == std::errc::result_out_of_range) {
    throw std::runtime_error("this is not a DXF file that can be read: a value is not a finite number below 1e12");
  }
  if (error != std::errc() || end != last || begin == last || (begin != text.data() && (*begin == '+' || *begin == '-'))) {
    ++badValues;
    return 0.0;
  }
  if (!std::isfinite(value) || std::abs(value) > largestValue) {
    throw std::runtime_error("this is not a DXF file that can be read: a value is not a finite number below 1e12");
  }
  return value;
}

// A flag or a count, which the file may give out of the range of an int.
int integerOf(double value) { return static_cast<int>(std::clamp(value, -2147483648.0, 2147483647.0)); }

struct Record {
  std::string type;
  std::vector<Pair> groups;

  [[nodiscard]] std::optional<double> number(int code) const {
    for (const Pair& pair : groups) {
      if (pair.code == code) {
        return numberOf(pair.value);
      }
    }
    return std::nullopt;
  }
  [[nodiscard]] double number(int code, double fallback) const { return number(code).value_or(fallback); }
  [[nodiscard]] std::string text(int code) const {
    for (const Pair& pair : groups) {
      if (pair.code == code) {
        return pair.value;
      }
    }
    return {};
  }
  [[nodiscard]] std::vector<double> all(int code) const {
    std::vector<double> values;
    for (const Pair& pair : groups) {
      if (pair.code == code) {
        values.push_back(numberOf(pair.value));
      }
    }
    return values;
  }
};

struct Block {
  Point base{};
  std::vector<Record> records;
};

// x' = a x + b y + tx, y' = c x + d y + ty.
struct Affine {
  double a = 1.0, b = 0.0, c = 0.0, d = 1.0, tx = 0.0, ty = 0.0;
  [[nodiscard]] Point operator()(const Point& p) const { return {a * p[0] + b * p[1] + tx, c * p[0] + d * p[1] + ty}; }
  [[nodiscard]] Point linear(const Point& p) const { return {a * p[0] + b * p[1], c * p[0] + d * p[1]}; }
  [[nodiscard]] Affine then(const Affine& inner) const {
    return {a * inner.a + b * inner.c, a * inner.b + b * inner.d, c * inner.a + d * inner.c, c * inner.b + d * inner.d, a * inner.tx + b * inner.ty + tx, c * inner.tx + d * inner.ty + ty};
  }
  [[nodiscard]] double det() const { return a * d - b * c; }
  // A rotation, a uniform scale and perhaps a mirror: circles stay circles.
  [[nodiscard]] bool similar() const {
    const double size = std::max({std::abs(a), std::abs(b), std::abs(c), std::abs(d)});
    const double tolerance = 1e-9 * size;
    return (std::abs(a - d) <= tolerance && std::abs(b + c) <= tolerance) || (std::abs(a + d) <= tolerance && std::abs(b - c) <= tolerance);
  }
  [[nodiscard]] double scale() const { return std::sqrt(std::abs(det())); }
};

Affine translation(double x, double y) { return {1, 0, 0, 1, x, y}; }
Affine rotation(double degrees) {
  const double r = degrees * std::numbers::pi / 180.0;
  return {std::cos(r), -std::sin(r), std::sin(r), std::cos(r), 0, 0};
}
Affine scaling(double x, double y) { return {x, 0, 0, y, 0, 0}; }
// The object coordinate system of an entity whose extrusion is -Z, by the arbitrary axis algorithm: x reversed.
Affine planeOf(const Record& record) { return record.number(230, 1.0) < 0.0 ? scaling(-1.0, 1.0) : Affine{}; }
bool inPlane(const Record& record) {
  return std::abs(record.number(210, 0.0)) < 1e-9 && std::abs(record.number(220, 0.0)) < 1e-9 && std::abs(std::abs(record.number(230, 1.0)) - 1.0) < 1e-9;
}

Point polar(const Point& centre, double radius, double radians) { return {centre[0] + radius * std::cos(radians), centre[1] + radius * std::sin(radians)}; }
double distance(const Point& p, const Point& q) { return std::hypot(q[0] - p[0], q[1] - p[1]); }
constexpr double toRadians = std::numbers::pi / 180.0;

// The point of a B-spline at `u`, its knots `knots`, rational when `weights` is not empty.
Point nurbsAt(std::size_t degree, const std::vector<double>& knots, const std::vector<Point>& poles, const std::vector<double>& weights, double u) {
  const std::size_t n = poles.size() - 1;
  std::size_t span = degree;
  if (u >= knots[n + 1]) {
    span = n;
  } else {
    while (span < n && u >= knots[span + 1]) {
      ++span;
    }
  }
  std::vector<double> basis(degree + 1, 0.0);
  std::vector<double> left(degree + 1, 0.0);
  std::vector<double> right(degree + 1, 0.0);
  basis[0] = 1.0;
  for (std::size_t j = 1; j <= degree; ++j) {
    left[j] = u - knots[span + 1 - j];
    right[j] = knots[span + j] - u;
    double saved = 0.0;
    for (std::size_t r = 0; r < j; ++r) {
      const double denominator = right[r + 1] + left[j - r];
      const double temp = denominator != 0.0 ? basis[r] / denominator : 0.0;
      basis[r] = saved + right[r + 1] * temp;
      saved = left[j - r] * temp;
    }
    basis[j] = saved;
  }
  double x = 0.0;
  double y = 0.0;
  double w = 0.0;
  for (std::size_t k = 0; k <= degree; ++k) {
    const std::size_t at = span - degree + k;
    const double weight = weights.empty() ? 1.0 : weights[at];
    x += basis[k] * weight * poles[at][0];
    y += basis[k] * weight * poles[at][1];
    w += basis[k] * weight;
  }
  return w != 0.0 ? Point{x / w, y / w} : Point{x, y};
}

class Builder {
 public:
  Builder(const std::map<std::string, Block>& blocks, std::optional<std::set<std::string>> layers) : blocks_(blocks), layers_(std::move(layers)) {}

  void records(const std::vector<Record>& list, const Affine& place, const std::string& parentLayer, int depth) {
    for (std::size_t k = 0; k < list.size(); ++k) {
      const Record& record = list[k];
      if (record.type == "POLYLINE") {
        std::vector<const Record*> vertices;
        while (k + 1 < list.size() && list[k + 1].type == "VERTEX") {
          vertices.push_back(&list[++k]);
        }
        if (k + 1 < list.size() && list[k + 1].type == "SEQEND") {
          ++k;
        }
        polyline(record, vertices, place, layerOf(record, parentLayer));
        continue;
      }
      entity(record, place, layerOf(record, parentLayer), depth);
    }
  }

  Json result() {
    std::map<std::uint32_t, int> degree;
    std::map<std::uint32_t, std::uint32_t> parent;
    const std::function<std::uint32_t(std::uint32_t)> root = [&](std::uint32_t id) {
      while (parent[id] != id) {
        id = parent[id] = parent[parent[id]];
      }
      return id;
    };
    std::size_t closed = 0;
    for (const auto& [from, to] : links_) {
      for (const std::uint32_t id : {from, to}) {
        ++degree[id];
        parent.try_emplace(id, id);
      }
      parent[root(from)] = root(to);
    }
    std::map<std::uint32_t, bool> allTwo;
    for (const auto& [id, count] : degree) {
      const auto kept = allTwo.try_emplace(root(id), true).first;
      kept->second = kept->second && count == 2;
    }
    for (const auto& [component, two] : allTwo) {
      closed += two ? 1 : 0;
    }
    const auto openEnds = std::count_if(degree.begin(), degree.end(), [](const auto& each) { return each.second == 1; });
    Json layers = Json::array();
    for (const auto& [name, count] : counts_) {
      layers.push_back({{"name", name}, {"curves", count}});
    }
    return {{"entities", std::move(entities_)}, {"layers", std::move(layers)}, {"loops", closed + closedCurves_}, {"openEnds", openEnds},
            {"skipped", skipped_}, {"approximated", approximated_}};
  }

 private:
  static std::string layerOf(const Record& record, const std::string& parentLayer) {
    std::string layer = record.text(8);
    return layer.empty() || (layer == "0" && !parentLayer.empty()) ? (parentLayer.empty() ? std::string("0") : parentLayer) : layer;
  }

  bool taken(const std::string& layer) {
    ++counts_[layer];
    return !layers_ || layers_->contains(layer);
  }

  void skip(const std::string& why) { skipped_[why] = skipped_.value(why, 0) + 1; }

  std::uint32_t fresh(const Point& p) {
    const std::uint32_t id = next_++;
    entities_.push_back({{"id", id}, {"type", "point"}, {"x", p[0]}, {"y", p[1]}});
    return id;
  }

  // An end shared by every curve that ends within the tolerance of it.
  std::uint32_t shared(const Point& p) {
    if (!(std::abs(p[0]) <= 1e14 && std::abs(p[1]) <= 1e14)) {
      throw std::runtime_error("the DXF file holds a point beyond 1e14 mm from its origin");
    }
    const auto cell = [](double v) { return static_cast<long long>(std::floor(v / shareTolerance)); };
    const long long cx = cell(p[0]);
    const long long cy = cell(p[1]);
    for (long long i = cx - 1; i <= cx + 1; ++i) {
      for (long long j = cy - 1; j <= cy + 1; ++j) {
        if (const auto found = grid_.find({i, j}); found != grid_.end()) {
          for (const auto& [id, at] : found->second) {
            if (distance(at, p) <= shareTolerance) {
              return id;
            }
          }
        }
      }
    }
    const std::uint32_t id = fresh(p);
    grid_[{cx, cy}].emplace_back(id, p);
    return id;
  }

  std::uint32_t add(Json entity) {
    const std::uint32_t id = next_++;
    if (id > 2 * largestCount) {
      throw std::runtime_error("the DXF file makes more than " + std::to_string(2 * largestCount) + " sketch entities");
    }
    entity["id"] = id;
    entities_.push_back(std::move(entity));
    return id;
  }

  void line(const Point& from, const Point& to) {
    if (distance(from, to) <= shareTolerance) {
      skip("degenerate");
      return;
    }
    const std::uint32_t p1 = shared(from);
    const std::uint32_t p2 = shared(to);
    if (p1 == p2) {
      skip("degenerate");
      return;
    }
    add({{"type", "line"}, {"p1", p1}, {"p2", p2}});
    links_.emplace_back(p1, p2);
  }

  // Counter-clockwise from `from` to `to` about `centre` in the frame `place` maps from.
  void arc(const Affine& place, const Point& centre, double radius, const Point& from, const Point& to) {
    if (!place.similar()) {
      skip("non-uniform scale");
      return;
    }
    Point start = place(from);
    Point end = place(to);
    if (place.det() < 0.0) {
      std::swap(start, end);
    }
    if (radius * place.scale() <= shareTolerance || distance(start, end) <= shareTolerance) {
      skip("degenerate");
      return;
    }
    const std::uint32_t p1 = shared(start);
    const std::uint32_t p2 = shared(end);
    if (p1 == p2) {
      skip("degenerate");
      return;
    }
    add({{"type", "arc"}, {"center", fresh(place(centre))}, {"p1", p1}, {"p2", p2}});
    links_.emplace_back(p1, p2);
  }

  void circle(const Affine& place, const Point& centre, double radius) {
    if (!place.similar()) {
      skip("non-uniform scale");
      return;
    }
    if (radius * place.scale() <= shareTolerance) {
      skip("degenerate");
      return;
    }
    add({{"type", "circle"}, {"center", fresh(place(centre))}, {"radius", radius * place.scale()}});
    ++closedCurves_;
  }

  void ellipse(const Record& record, const Affine& place) {
    if (!place.similar()) {
      skip("non-uniform scale");
      return;
    }
    const Point centre{record.number(10, 0.0), record.number(20, 0.0)};
    const Point major{record.number(11, 0.0), record.number(21, 0.0)};
    const double ratio = record.number(40, 1.0);
    const double length = std::hypot(major[0], major[1]);
    if (length <= 0.0 || ratio <= 0.0) {
      skip("degenerate");
      return;
    }
    // The minor axis is the major turned a quarter about the extrusion: clockwise seen from +Z when it is -Z.
    const double sense = record.number(230, 1.0) < 0.0 ? -1.0 : 1.0;
    const Point minor{-major[1] * ratio * sense, major[0] * ratio * sense};
    const auto at = [&](double t) { return Point{centre[0] + major[0] * std::cos(t) + minor[0] * std::sin(t), centre[1] + major[1] * std::cos(t) + minor[1] * std::sin(t)}; };
    const Point turned = place.linear(major);
    Json made = {{"type", "ellipse"},
                 {"center", fresh(place(centre))},
                 {"radius", length * place.scale()},
                 {"minorRadius", length * ratio * place.scale()},
                 {"rotation", std::atan2(turned[1], turned[0]) / toRadians}};
    double t0 = record.number(41, 0.0);
    double t1 = record.number(42, 2.0 * std::numbers::pi);
    while (t1 <= t0) {
      t1 += 2.0 * std::numbers::pi;
    }
    if (t1 - t0 >= 2.0 * std::numbers::pi - 1e-9) {
      add(std::move(made));
      ++closedCurves_;
      return;
    }
    Point start = place(at(t0));
    Point end = place(at(t1));
    if (place.det() * sense < 0.0) {
      std::swap(start, end);
    }
    const std::uint32_t p1 = shared(start);
    const std::uint32_t p2 = shared(end);
    if (p1 == p2) {
      // Parameters written to six places leave a whole ellipse a hair short of a turn: its ends meet.
      if (t1 - t0 > 2.0 * std::numbers::pi - 1e-3) {
        add(std::move(made));
        ++closedCurves_;
      } else {
        skip("degenerate");
      }
      return;
    }
    made["p1"] = p1;
    made["p2"] = p2;
    add(std::move(made));
    links_.emplace_back(p1, p2);
  }

  // Vertices in order, each with the bulge of the segment that leaves it.
  void vertices(const std::vector<std::pair<Point, double>>& points, bool closed, const Affine& place) {
    const std::size_t count = points.size();
    if (count < 2) {
      skip("degenerate");
      return;
    }
    for (std::size_t k = 0; k < (closed ? count : count - 1); ++k) {
      const auto& [from, bulge] = points[k];
      const Point& to = points[(k + 1) % count].first;
      if (std::abs(bulge) < 1e-12) {
        line(place(from), place(to));
        continue;
      }
      const double chord = distance(from, to);
      if (chord <= 0.0) {
        continue;
      }
      // The centre lies left of the chord at (1 - b^2) / 4b of its length; b > 0 turns counter-clockwise.
      const double offset = chord * (1.0 - bulge * bulge) / (4.0 * bulge);
      const Point middle{(from[0] + to[0]) / 2.0, (from[1] + to[1]) / 2.0};
      const Point left{-(to[1] - from[1]) / chord, (to[0] - from[0]) / chord};
      const Point centre{middle[0] + left[0] * offset, middle[1] + left[1] * offset};
      const double radius = chord * (1.0 + bulge * bulge) / (4.0 * std::abs(bulge));
      if (bulge > 0.0) {
        arc(place, centre, radius, from, to);
      } else {
        arc(place, centre, radius, to, from);
      }
    }
  }

  void polyline(const Record& record, const std::vector<const Record*>& list, const Affine& place, const std::string& layer) {
    const int flags = integerOf(record.number(70, 0.0));
    if ((flags & (16 | 64)) != 0) {
      skip("POLYLINE mesh");
      return;
    }
    if ((flags & 8) == 0 && !inPlane(record)) {
      skip("out of the plane");
      return;
    }
    if (!taken(layer)) {
      return;
    }
    std::vector<std::pair<Point, double>> points;
    for (const Record* vertex : list) {
      if ((integerOf(vertex->number(70, 0.0)) & 16) != 0) {
        continue;
      }
      points.emplace_back(Point{vertex->number(10, 0.0), vertex->number(20, 0.0)}, vertex->number(42, 0.0));
    }
    // A 3D polyline is in world coordinates; a 2D one in those of its extrusion.
    vertices(points, (flags & 1) != 0, (flags & 8) != 0 ? place : place.then(planeOf(record)));
  }

  void spline(const Record& record, const Affine& place) {
    const int flags = integerOf(record.number(70, 0.0));
    const int degree = std::clamp(integerOf(record.number(71, 3.0)), 0, 32);
    std::vector<Point> poles;
    const auto xs = record.all(10);
    const auto ys = record.all(20);
    for (std::size_t k = 0; k < std::min(xs.size(), ys.size()); ++k) {
      poles.push_back(place({xs[k], ys[k]}));
    }
    std::vector<Point> fit;
    const auto fx = record.all(11);
    const auto fy = record.all(21);
    for (std::size_t k = 0; k < std::min(fx.size(), fy.size()); ++k) {
      fit.push_back(place({fx[k], fy[k]}));
    }
    const std::vector<double> knots = record.all(40);
    std::vector<double> weights = record.all(41);
    const bool rational = std::any_of(weights.begin(), weights.end(), [](double w) { return std::abs(w - 1.0) > 1e-12; });
    if (!rational) {
      weights.clear();
    }
    const bool closed = (flags & 1) != 0 || (flags & 2) != 0;
    const auto through = [&](std::vector<Point> points, bool loop) {
      if (loop && points.size() > 2 && distance(points.front(), points.back()) <= shareTolerance) {
        points.pop_back();
      }
      if (points.size() < (loop ? 3U : 2U)) {
        skip("degenerate");
        return;
      }
      Json ids = Json::array();
      for (std::size_t k = 0; k < points.size(); ++k) {
        ids.push_back(!loop && (k == 0 || k + 1 == points.size()) ? shared(points[k]) : fresh(points[k]));
      }
      Json made = {{"type", "spline"}, {"points", ids}};
      if (loop) {
        made["closed"] = true;
        ++closedCurves_;
      } else {
        links_.emplace_back(ids.front().get<std::uint32_t>(), ids.back().get<std::uint32_t>());
      }
      add(std::move(made));
    };
    // Weights that do not run along the poles cannot be the curve's.
    if (rational && weights.size() != poles.size()) {
      if (fit.size() >= 2) {
        ++approximated_;
        through(fit, closed);
      } else {
        skip("degenerate");
      }
      return;
    }
    const bool valid = degree >= 1 && poles.size() > static_cast<std::size_t>(degree) && knots.size() == poles.size() + static_cast<std::size_t>(degree) + 1;
    if (!valid) {
      if (fit.size() >= 2) {
        through(fit, closed);
      } else {
        skip("degenerate");
      }
      return;
    }
    // Clamped and uniform, as the sketch takes poles: the poles are the curve.
    const auto p = static_cast<std::size_t>(degree);
    bool uniform = !closed && !rational && degree >= 2 && degree <= 5;
    for (std::size_t k = 1; uniform && k <= p; ++k) {
      uniform = knots[k] == knots[0] && knots[knots.size() - 1 - k] == knots.back();
    }
    const double step = poles.size() > p + 1 ? (knots[p + 1] - knots[p]) : 0.0;
    for (std::size_t k = p + 1; uniform && k + p + 1 < knots.size(); ++k) {
      uniform = std::abs((knots[k + 1] - knots[k]) - step) <= 1e-9 * std::max(1.0, std::abs(knots.back() - knots.front()));
    }
    if (uniform) {
      Json ids = Json::array();
      for (std::size_t k = 0; k < poles.size(); ++k) {
        ids.push_back(k == 0 || k + 1 == poles.size() ? shared(poles[k]) : fresh(poles[k]));
      }
      links_.emplace_back(ids.front().get<std::uint32_t>(), ids.back().get<std::uint32_t>());
      add({{"type", "spline"}, {"points", std::move(ids)}, {"poles", true}, {"degree", degree}});
      return;
    }
    const double first = knots[p];
    const double last = knots[knots.size() - 1 - p];
    const std::size_t samples = std::clamp<std::size_t>(4 * poles.size(), 8, 100);
    std::vector<Point> points;
    for (std::size_t k = 0; k <= samples; ++k) {
      points.push_back(nurbsAt(p, knots, poles, weights, first + (last - first) * static_cast<double>(k) / static_cast<double>(samples)));
    }
    ++approximated_;
    through(std::move(points), closed);
  }

  void entity(const Record& record, const Affine& place, const std::string& layer, int depth) {
    const std::string& type = record.type;
    if (type == "INSERT") {
      insert(record, place, layer, depth);
      return;
    }
    static const std::set<std::string> curves{"LINE", "ARC", "CIRCLE", "ELLIPSE", "LWPOLYLINE", "SPLINE", "POINT"};
    if (!curves.contains(type)) {
      if (type != "SEQEND" && type != "VERTEX" && type != "ATTRIB" && type != "ATTDEF") {
        skip(type);
      }
      return;
    }
    if (!inPlane(record)) {
      skip("out of the plane");
      return;
    }
    if (!taken(layer)) {
      return;
    }
    const Affine plane = place.then(planeOf(record));
    if (type == "LINE") {
      line(place({record.number(10, 0.0), record.number(20, 0.0)}), place({record.number(11, 0.0), record.number(21, 0.0)}));
    } else if (type == "POINT") {
      fresh(place({record.number(10, 0.0), record.number(20, 0.0)}));
    } else if (type == "CIRCLE") {
      circle(plane, {record.number(10, 0.0), record.number(20, 0.0)}, record.number(40, 0.0));
    } else if (type == "ARC") {
      const Point centre{record.number(10, 0.0), record.number(20, 0.0)};
      const double radius = record.number(40, 0.0);
      double start = record.number(50, 0.0);
      double end = record.number(51, 360.0);
      while (end <= start) {
        end += 360.0;
      }
      if (end - start >= 360.0 - 1e-9) {
        circle(plane, centre, radius);
      } else {
        arc(plane, centre, radius, polar(centre, radius, start * toRadians), polar(centre, radius, end * toRadians));
      }
    } else if (type == "ELLIPSE") {
      ellipse(record, place);
    } else if (type == "LWPOLYLINE") {
      std::vector<std::pair<Point, double>> points;
      // Each bulge follows the vertex whose segment it bends.
      for (const Pair& pair : record.groups) {
        if (pair.code == 10) {
          points.emplace_back(Point{numberOf(pair.value), 0.0}, 0.0);
        } else if (pair.code == 20 && !points.empty()) {
          points.back().first[1] = numberOf(pair.value);
        } else if (pair.code == 42 && !points.empty()) {
          points.back().second = numberOf(pair.value);
        }
      }
      vertices(points, (integerOf(record.number(70, 0.0)) & 1) != 0, plane);
    } else if (type == "SPLINE") {
      spline(record, place);
    }
  }

  void insert(const Record& record, const Affine& place, const std::string& layer, int depth) {
    const std::string name = record.text(2);
    const auto found = blocks_.find(name);
    if (found == blocks_.end() || depth > 16) {
      skip("INSERT");
      return;
    }
    if (inserting_.contains(name)) {
      skip("recursive INSERT");
      return;
    }
    if (!inPlane(record)) {
      skip("out of the plane");
      return;
    }
    const Block& block = found->second;
    const int columns = std::max(1, integerOf(record.number(70, 1.0)));
    const int rows = std::max(1, integerOf(record.number(71, 1.0)));
    // Arrays and nested blocks multiply: the whole is bounded so that a file cannot hold the engine.
    copies_ += static_cast<std::size_t>(columns) * static_cast<std::size_t>(rows);
    if (copies_ > largestCount) {
      throw std::runtime_error("the DXF file places its blocks more than " + std::to_string(largestCount) + " times");
    }
    inserting_.insert(name);
    const Affine base = place.then(planeOf(record))
                            .then(translation(record.number(10, 0.0), record.number(20, 0.0)))
                            .then(rotation(record.number(50, 0.0)));
    for (int row = 0; row < rows; ++row) {
      for (int column = 0; column < columns; ++column) {
        const Affine at = base.then(translation(column * record.number(44, 0.0), row * record.number(45, 0.0)))
                              .then(scaling(record.number(41, 1.0), record.number(42, 1.0)))
                              .then(translation(-block.base[0], -block.base[1]));
        records(block.records, at, layer, depth + 1);
      }
    }
    inserting_.erase(name);
  }

  static constexpr double shareTolerance = 1e-4;
  static constexpr std::size_t largestCount = 1000000;
  std::size_t copies_ = 0;
  std::set<std::string> inserting_;
  const std::map<std::string, Block>& blocks_;
  std::optional<std::set<std::string>> layers_;
  Json entities_ = Json::array();
  std::uint32_t next_ = 1;
  std::map<std::pair<long long, long long>, std::vector<std::pair<std::uint32_t, Point>>> grid_;
  std::vector<std::pair<std::uint32_t, std::uint32_t>> links_;
  std::size_t closedCurves_ = 0;
  std::map<std::string, int> counts_;
  Json skipped_ = Json::object();
  int approximated_ = 0;
};

struct Unit {
  int code;
  const char* name;
  double millimetres;
};
constexpr std::array<Unit, 14> units{{{1, "in", 25.4}, {2, "ft", 304.8}, {3, "mi", 1609344.0}, {4, "mm", 1.0}, {5, "cm", 10.0}, {6, "m", 1000.0}, {7, "km", 1e6}, {8, "uin", 2.54e-5},
                                       {9, "mil", 0.0254}, {10, "yd", 914.4}, {11, "A", 1e-7}, {12, "nm", 1e-6}, {13, "um", 0.001}, {14, "dm", 100.0}}};

}  // namespace

Json readSketch(std::string_view content, const Json& options) {
  const std::vector<Pair> pairs = pairsOf(content);
  std::map<std::string, Block> blocks;
  std::vector<Record> entities;
  int insunits = 0;
  bool sectioned = false;
  for (std::size_t k = 0; k < pairs.size(); ++k) {
    if (pairs[k].code != 0 || pairs[k].value != "SECTION" || k + 1 >= pairs.size() || pairs[k + 1].code != 2) {
      continue;
    }
    sectioned = true;
    const std::string name = pairs[k + 1].value;
    std::size_t at = k + 2;
    std::vector<Record> list;
    for (; at < pairs.size() && !(pairs[at].code == 0 && pairs[at].value == "ENDSEC"); ++at) {
      if (name == "HEADER") {
        if (pairs[at].code == 9 && pairs[at].value == "$INSUNITS" && at + 1 < pairs.size()) {
          insunits = integerOf(numberOf(pairs[at + 1].value));
        }
        continue;
      }
      if (pairs[at].code == 0) {
        list.push_back({pairs[at].value, {}});
      } else if (!list.empty()) {
        list.back().groups.push_back(pairs[at]);
      }
    }
    k = at;
    if (name == "ENTITIES") {
      std::move(list.begin(), list.end(), std::back_inserter(entities));
    } else if (name == "BLOCKS") {
      Block* open = nullptr;
      for (Record& record : list) {
        if (record.type == "BLOCK") {
          Block& made = blocks[record.text(2)];
          made.base = {record.number(10, 0.0), record.number(20, 0.0)};
          open = &made;
        } else if (record.type == "ENDBLK") {
          open = nullptr;
        } else if (open != nullptr) {
          open->records.push_back(std::move(record));
        }
      }
    }
  }
  if (!sectioned) {
    throw std::runtime_error("this is not a DXF file that can be read: it has no section");
  }
  std::string unitName = "unitless";
  double unitLength = 1.0;
  for (const Unit& unit : units) {
    if (unit.code == insunits) {
      unitName = unit.name;
      unitLength = unit.millimetres;
    }
  }
  if (options.contains("unitLength")) {
    unitLength = options.at("unitLength").get<double>();
    if (!(unitLength > 0.0)) {
      throw std::invalid_argument("the unit of a DXF file must be a positive length");
    }
  }
  std::optional<std::set<std::string>> layers;
  if (options.contains("layers")) {
    layers = options.at("layers").get<std::set<std::string>>();
  }
  badValues = 0;
  Builder builder(blocks, std::move(layers));
  builder.records(entities, scaling(unitLength, unitLength), {}, 0);
  Json result = builder.result();
  if (badValues > 0) {
    result["skipped"]["a value that is no number"] = badValues;
  }
  result["units"] = unitName;
  result["unitLength"] = unitLength;
  return result;
}

}  // namespace model::dxf
