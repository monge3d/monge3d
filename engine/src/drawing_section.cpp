// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

#include <algorithm>
#include <array>
#include <cmath>
#include <numbers>
#include <optional>
#include <span>
#include <set>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "drawing_export.hpp"
#include "drawing_model.hpp"
#include "kernel/drawing.hpp"

namespace model::drawing {

namespace {

using Flat = std::array<double, 2>;
using Vector = std::array<double, 3>;

constexpr double radians = std::numbers::pi / 180.0;
constexpr std::size_t mostCutPoints = 16;
// ISO 128-40: I, O and Q are not used, being taken for figures or for each other.
constexpr std::string_view letters = "ABCDEFGHJKLMNPRSTUVWXYZ";

// Sizes on the sheet, in millimetres. ISO 128-40 asks for the letters and the label to be larger
// than the dimension texts: one step of ISO 3098 above their 3.5.
constexpr double labelHeight = 5.0;
constexpr double referenceHeight = 3.5;
constexpr double arrowLength = 7.0;
constexpr double arrowHead = 3.5;
constexpr double thickEnd = 6.0;
constexpr double thickBend = 3.0;
constexpr double lineOverhang = 4.0;
constexpr double defaultSpacing = 3.0;
constexpr double defaultAngle = 45.0;

double dot(const Flat& a, const Flat& b) { return a[0] * b[0] + a[1] * b[1]; }
double dot3(const Vector& a, const Vector& b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
Vector cross(const Vector& a, const Vector& b) { return {a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]}; }
Flat plus(const Flat& a, const Flat& b, double k = 1.0) { return {a[0] + k * b[0], a[1] + k * b[1]}; }

Flat flatFrom(const Json& value, const char* what) {
  if (!value.is_array() || value.size() != 2 || !value[0].is_number() || !value[1].is_number() || !std::isfinite(value[0].get<double>()) ||
      !std::isfinite(value[1].get<double>()) || std::abs(value[0].get<double>()) > 1e6 || std::abs(value[1].get<double>()) > 1e6) {
    throw std::invalid_argument(std::string(what) + " is [x, y] in millimetres");
  }
  return {value[0].get<double>(), value[1].get<double>()};
}

// A, B... Z, then AA, AB...: bijective numbering in the letters.
std::string labelAt(std::size_t index) {
  constexpr std::size_t count = 23;
  static_assert(letters.size() == count);
  std::string label;
  for (std::size_t rest = index + 1; rest > 0; rest = (rest - 1) / count) {
    label.insert(label.begin(), letters[(rest - 1) % count]);
  }
  return label;
}

std::set<std::string> labelsOf(const Json& drawing, const Json& except) {
  std::set<std::string> used;
  for (const Json& view : drawing.at("views")) {
    if (view.contains("label") && view.at("id") != except) {
      used.insert(view["label"].get<std::string>());
    }
  }
  return used;
}

void applyLabel(Json& view, const Json& params, const Json& drawing, bool creating) {
  if (params.contains("label")) {
    const Json& label = params["label"];
    if (!label.is_string() || label.get<std::string>().empty() || label.get<std::string>().size() > 3 ||
        !std::all_of(label.get_ref<const std::string&>().begin(), label.get_ref<const std::string&>().end(),
                     [](char c) { return letters.find(c) != std::string_view::npos; })) {
      throw std::invalid_argument("the label of a section or detail view is 1 to 3 capitals, without I, O or Q");
    }
    if (labelsOf(drawing, view.at("id")).contains(label.get<std::string>())) {
      throw std::invalid_argument("the drawing already has a view labelled " + label.get<std::string>());
    }
    view["label"] = label;
  } else if (creating) {
    view["label"] = nextLabel(drawing);
  }
}

// The section line of a view in the coordinates of its parent at full scale.
struct Line {
  Flat along{};
  // The direction of sight, across `along`; the side it comes from is taken away.
  Flat look{};
  std::vector<Flat> points;
  // Empty for a simple or stepped section, else `half`, `revolved` or `pointToPoint`.
  std::string method;
  // Half: the side of the bend that is cut, -1 towards lower values along the line, +1 higher.
  double half = 1.0;
};

std::vector<Flat> stepped(const Line& line, double from, double to);
std::pair<double, double> spanOf(const Json& bounds, const Flat& direction);

Flat turned(const Flat& v, double degrees) {
  const double c = std::cos(degrees * radians);
  const double s = std::sin(degrees * radians);
  return {c * v[0] - s * v[1], s * v[0] + c * v[1]};
}

// A revolved section: the first leg runs along the line from the rotation point, on the side away
// from the second; the second leg is turned by `angle` degrees (counterclockwise in the parent) onto
// the continuation of the first, which puts both in one plane.
struct Legs {
  Flat pivot{};
  Flat first{};
  Flat second{};
  double angle = 0.0;
};

Legs legsOf(const Line& line) {
  Legs legs;
  legs.pivot = line.points.at(0);
  const Flat toward{line.points.at(1)[0] - legs.pivot[0], line.points.at(1)[1] - legs.pivot[1]};
  const double length = std::hypot(toward[0], toward[1]);
  legs.second = {toward[0] / length, toward[1] / length};
  legs.first = dot(legs.second, line.along) > 1e-12 ? Flat{-line.along[0], -line.along[1]} : line.along;
  const Flat onto{-legs.first[0], -legs.first[1]};
  legs.angle = std::atan2(legs.second[0] * onto[1] - legs.second[1] * onto[0], dot(legs.second, onto)) / radians;
  return legs;
}

// The hinge line of a projected or section view in its parent: across the axis it is placed along.
Flat alongOf(const Json& view) {
  if (view.contains("direction")) {
    const Flat d = view["direction"].get<Flat>();
    return {-d[1], d[0]};
  }
  const std::string side = view.at("side").get<std::string>();
  return side == "right" || side == "left" ? Flat{0.0, 1.0} : Flat{1.0, 0.0};
}

// An unfolded point to point section: each leg turned by `angles` (degrees, counterclockwise in the
// parent) about its first point onto `way`, the hinge line oriented from the first point to the last,
// then moved along it to start where the leg before ends, `starts` from the first point.
struct Unfolded {
  Flat way{};
  std::vector<double> starts;
  std::vector<double> angles;
};

Unfolded unfoldedOf(const std::vector<Flat>& points, const Flat& along) {
  Unfolded out;
  const Flat chord{points.back()[0] - points.front()[0], points.back()[1] - points.front()[1]};
  out.way = dot(chord, along) >= 0.0 ? along : Flat{-along[0], -along[1]};
  out.starts.push_back(0.0);
  for (std::size_t k = 0; k + 1 < points.size(); ++k) {
    const Flat d{points[k + 1][0] - points[k][0], points[k + 1][1] - points[k][1]};
    const double length = std::hypot(d[0], d[1]);
    const Flat u{d[0] / length, d[1] / length};
    out.angles.push_back(std::atan2(u[0] * out.way[1] - u[1] * out.way[0], dot(u, out.way)) / radians);
    out.starts.push_back(out.starts.back() + length);
  }
  return out;
}

Flat unit(const Flat& from, const Flat& to) {
  const double length = std::hypot(to[0] - from[0], to[1] - from[1]);
  return {(to[0] - from[0]) / length, (to[1] - from[1]) / length};
}

Line lineOf(const Json& drawing, const Json& view) {
  const Frame parent = frameOf(drawing, view.at("parent").get<std::uint32_t>());
  const Frame own = frameOf(drawing, view.at("id").get<std::uint32_t>());
  const Vector sight = cross(own.axes.up, own.axes.right);
  Line line;
  line.look = {dot3(sight, parent.axes.right), dot3(sight, parent.axes.up)};
  line.along = alongOf(view);
  for (const Json& point : view.at("line").at("points")) {
    line.points.push_back(point.get<Flat>());
  }
  line.method = view.at("line").value("method", "");
  line.half = view.at("line").value("half", "high") == "low" ? -1.0 : 1.0;
  return line;
}

// How far from `from` along the unit `direction` the ray leaves the box `low`-`high` (0 when outside).
double exitOf(const Flat& from, const Flat& direction, const Flat& low, const Flat& high) {
  double reach = 1e300;
  for (int axis = 0; axis < 2; ++axis) {
    if (std::abs(direction[axis]) > 1e-12) {
      reach = std::min(reach, ((direction[axis] > 0.0 ? high[axis] : low[axis]) - from[axis]) / direction[axis]);
    }
  }
  return std::max(0.0, reach);
}

struct Arrow {
  bool last = false;
  Flat look{};
};

// The section line drawn on the parent, in its coordinates at full scale, reaching `overhang` past the
// box `low`-`high` of the parent, and its arrows. Half: from outside along the cut to the bend, then
// out along the bend towards the arrow, round the quarter taken away; one arrow. Revolved: from the
// end of the first leg to the rotation point to the end of the second, each arrow across its leg.
std::vector<Flat> markedPath(const Line& line, const Flat& low, const Flat& high, double overhang, std::vector<Arrow>& arrows) {
  const auto at = [&](double t, double s) { return plus(Flat{line.along[0] * t, line.along[1] * t}, line.look, s); };
  auto [from, to] = spanOf(Json{{"min", low}, {"max", high}}, line.along);
  auto [near, far] = spanOf(Json{{"min", low}, {"max", high}}, line.look);
  for (const Flat& point : line.points) {
    from = std::min(from, dot(point, line.along));
    to = std::max(to, dot(point, line.along));
    near = std::min(near, dot(point, line.look));
  }
  if (line.method == "half") {
    const double s = dot(line.points.front(), line.look);
    const double bend = dot(line.points.back(), line.along);
    arrows = {{false, line.look}};
    return {at(line.half > 0.0 ? to + overhang : from - overhang, s), at(bend, s), at(bend, near - overhang)};
  }
  if (line.method == "pointToPoint") {
    Flat lowest = low;
    Flat highest = high;
    for (const Flat& point : line.points) {
      lowest = {std::min(lowest[0], point[0]), std::min(lowest[1], point[1])};
      highest = {std::max(highest[0], point[0]), std::max(highest[1], point[1])};
    }
    const Flat back = unit(line.points[1], line.points[0]);
    const Flat ahead = unit(line.points[line.points.size() - 2], line.points.back());
    std::vector<Flat> path{plus(line.points.front(), back, exitOf(line.points.front(), back, lowest, highest) + overhang)};
    path.insert(path.end(), line.points.begin(), line.points.end());
    path.push_back(plus(line.points.back(), ahead, exitOf(line.points.back(), ahead, lowest, highest) + overhang));
    arrows = {{false, line.look}, {true, line.look}};
    return path;
  }
  if (line.method == "revolved") {
    const Legs legs = legsOf(line);
    const Flat lowest{std::min(low[0], legs.pivot[0]), std::min(low[1], legs.pivot[1])};
    const Flat highest{std::max(high[0], legs.pivot[0]), std::max(high[1], legs.pivot[1])};
    arrows = {{false, line.look}, {true, turned(line.look, -legs.angle)}};
    return {plus(legs.pivot, legs.first, exitOf(legs.pivot, legs.first, lowest, highest) + overhang), legs.pivot,
            plus(legs.pivot, legs.second, exitOf(legs.pivot, legs.second, lowest, highest) + overhang)};
  }
  arrows = {{false, line.look}, {true, line.look}};
  return stepped(line, from - overhang, to + overhang);
}

// The stepped polyline of a section line from `from` to `to` along it: each cut segment at its
// point, the bends halfway between two points.
std::vector<Flat> stepped(const Line& line, double from, double to) {
  const auto at = [&](double t, double s) { return plus(Flat{line.along[0] * t, line.along[1] * t}, line.look, s); };
  std::vector<Flat> out{at(from, dot(line.points.front(), line.look))};
  for (std::size_t k = 0; k + 1 < line.points.size(); ++k) {
    const double s = dot(line.points[k], line.look);
    const double next = dot(line.points[k + 1], line.look);
    if (std::abs(next - s) < 1e-9) {
      continue;
    }
    const double bend = (dot(line.points[k], line.along) + dot(line.points[k + 1], line.along)) / 2.0;
    out.push_back(at(bend, s));
    out.push_back(at(bend, next));
  }
  out.push_back(at(to, dot(line.points.back(), line.look)));
  return out;
}

// The extent of a box along a direction.
std::pair<double, double> spanOf(const Json& bounds, const Flat& direction) {
  const Flat low = bounds.at("min").get<Flat>();
  const Flat high = bounds.at("max").get<Flat>();
  double a = 1e300;
  double b = -1e300;
  for (const double x : {low[0], high[0]}) {
    for (const double y : {low[1], high[1]}) {
      a = std::min(a, dot({x, y}, direction));
      b = std::max(b, dot({x, y}, direction));
    }
  }
  return {a, b};
}

// --- clipping at the boundary of a detail view ------------------------------------------------

// A circle, or a rectangle along the axes of the view by its centre and half sizes.
struct Circle {
  Flat center{};
  double radius = 0.0;
  std::optional<Flat> half;
  // Negative inside: the distance to the circle, or to the nearer side for a rectangle.
  double distance(const Flat& p) const {
    return half ? std::max(std::abs(p[0] - center[0]) - (*half)[0], std::abs(p[1] - center[1]) - (*half)[1])
                : std::hypot(p[0] - center[0], p[1] - center[1]) - radius;
  }
  Circle scaled(const Flat& at, double scale) const {
    return {at, scale * radius, half ? std::optional<Flat>(Flat{scale * (*half)[0], scale * (*half)[1]}) : std::nullopt};
  }
};

Circle boundaryFrom(const Json& value) {
  Circle boundary{value.at("center").get<Flat>(), 0.0, std::nullopt};
  if (value.contains("size")) {
    const Flat size = value["size"].get<Flat>();
    boundary.half = Flat{size[0] / 2.0, size[1] / 2.0};
  } else {
    boundary.radius = value.at("radius").get<double>();
  }
  return boundary;
}

// The part of the segment from `a` to `b` inside the boundary, as parameters from 0 to 1; empty when none.
std::optional<std::pair<double, double>> clipSegment(const Flat& a, const Flat& b, const Circle& circle) {
  const Flat d{b[0] - a[0], b[1] - a[1]};
  if (circle.half) {
    // Liang-Barsky.
    double t0 = 0.0;
    double t1 = 1.0;
    for (int axis = 0; axis < 2; ++axis) {
      const double lowSide = circle.center[axis] - (*circle.half)[axis];
      const double highSide = circle.center[axis] + (*circle.half)[axis];
      if (std::abs(d[axis]) < 1e-15) {
        if (a[axis] < lowSide || a[axis] > highSide) {
          return std::nullopt;
        }
        continue;
      }
      double enter = (lowSide - a[axis]) / d[axis];
      double leave = (highSide - a[axis]) / d[axis];
      if (enter > leave) {
        std::swap(enter, leave);
      }
      t0 = std::max(t0, enter);
      t1 = std::min(t1, leave);
    }
    if (t1 - t0 < 1e-12) {
      return std::nullopt;
    }
    return std::pair{t0, t1};
  }
  const Flat f{a[0] - circle.center[0], a[1] - circle.center[1]};
  const double qa = dot(d, d);
  if (qa < 1e-24) {
    return std::nullopt;
  }
  const double qb = 2.0 * dot(f, d);
  const double qc = dot(f, f) - circle.radius * circle.radius;
  const double disc = qb * qb - 4.0 * qa * qc;
  if (disc <= 0.0) {
    return std::nullopt;
  }
  const double root = std::sqrt(disc);
  const double t0 = std::max(0.0, (-qb - root) / (2.0 * qa));
  const double t1 = std::min(1.0, (-qb + root) / (2.0 * qa));
  if (t1 - t0 < 1e-12) {
    return std::nullopt;
  }
  return std::pair{t0, t1};
}

Flat lerp(const Flat& a, const Flat& b, double t) { return {a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])}; }

// The point of a circle or ellipse curve at a (parametric) angle in degrees.
Flat conicAt(const Json& curve, double degrees) {
  const bool circle = curve.at("type") == "circle";
  const Flat c = curve.at("center").get<Flat>();
  const double major = curve.at(circle ? "radius" : "majorRadius").get<double>();
  const double minor = circle ? major : curve.at("minorRadius").get<double>();
  const double rotation = circle ? 0.0 : curve.value("rotation", 0.0) * radians;
  const double u = major * std::cos(degrees * radians);
  const double v = minor * std::sin(degrees * radians);
  return {c[0] + u * std::cos(rotation) - v * std::sin(rotation), c[1] + u * std::sin(rotation) + v * std::cos(rotation)};
}

double conicLength(const Json& curve, double from, double to) {
  if (curve.at("type") == "circle") {
    return curve["radius"].get<double>() * (to - from) * radians;
  }
  // Simpson's rule on the speed of the parametric ellipse.
  const double major = curve["majorRadius"].get<double>();
  const double minor = curve["minorRadius"].get<double>();
  const int steps = 512;
  const double h = (to - from) * radians / steps;
  double sum = 0.0;
  for (int k = 0; k <= steps; ++k) {
    const double t = from * radians + k * h;
    const double speed = std::hypot(major * std::sin(t), minor * std::cos(t));
    sum += speed * (k == 0 || k == steps ? 1.0 : k % 2 == 1 ? 4.0 : 2.0);
  }
  return sum * h / 3.0;
}

// The angle intervals of a circle or ellipse curve inside the circle, within its own span.
std::vector<std::pair<double, double>> conicInside(const Json& curve, const Circle& circle) {
  const double start = curve.at("startAngle").get<double>();
  const double end = curve.at("endAngle").get<double>();
  const auto distance = [&](double degrees) { return circle.distance(conicAt(curve, degrees)); };
  std::vector<double> cuts{start};
  const auto keep = [&](double a) {
    for (int turn = -2; turn <= 2; ++turn) {
      const double shifted = a + 360.0 * turn;
      if (shifted > start + 1e-12 && shifted < end - 1e-12) {
        cuts.push_back(shifted);
      }
    }
  };
  if (circle.half) {
    // Exact: each coordinate of the conic is `c + A cos t + B sin t`, which crosses a side where
    // `R cos(t - d)` reaches it.
    const bool round = curve.at("type") == "circle";
    const Flat c = curve.at("center").get<Flat>();
    const double major = curve.at(round ? "radius" : "majorRadius").get<double>();
    const double minor = round ? major : curve.at("minorRadius").get<double>();
    const double rotation = round ? 0.0 : curve.value("rotation", 0.0) * radians;
    const std::array<std::pair<double, double>, 2> terms{std::pair{major * std::cos(rotation), -minor * std::sin(rotation)},
                                                         std::pair{major * std::sin(rotation), minor * std::cos(rotation)}};
    for (int axis = 0; axis < 2; ++axis) {
      const auto [a, b] = terms.at(static_cast<std::size_t>(axis));
      const double reach = std::hypot(a, b);
      for (const double side : {-1.0, 1.0}) {
        const double level = (circle.center[axis] + side * (*circle.half)[axis] - c[axis]) / reach;
        if (reach > 1e-12 && std::abs(level) < 1.0) {
          const double phase = std::atan2(b, a) / radians;
          const double opening = std::acos(level) / radians;
          keep(phase - opening);
          keep(phase + opening);
        }
      }
    }
  } else if (curve.at("type") == "circle") {
    // Exact: where the two circles cross.
    const Flat c = curve["center"].get<Flat>();
    const double r = curve["radius"].get<double>();
    const double d = std::hypot(circle.center[0] - c[0], circle.center[1] - c[1]);
    if (d > 1e-12 && d < r + circle.radius && d > std::abs(r - circle.radius)) {
      const double toward = std::atan2(circle.center[1] - c[1], circle.center[0] - c[0]) / radians;
      const double half = std::acos(std::clamp((d * d + r * r - circle.radius * circle.radius) / (2.0 * d * r), -1.0, 1.0)) / radians;
      keep(toward - half);
      keep(toward + half);
    }
  } else {
    // Bisection between samples of the distance to the boundary that change sign.
    // Fine enough not to step over a boundary circle much smaller than the ellipse.
    const double reach = curve.at("majorRadius").get<double>() * (end - start) * radians;
    const int samples = static_cast<int>(std::clamp(std::ceil(4.0 * reach / circle.radius), 1440.0, 400000.0));
    double previous = distance(start);
    for (int k = 1; k <= samples; ++k) {
      double high = start + (end - start) * k / samples;
      const double value = distance(high);
      if ((previous < 0.0) != (value < 0.0)) {
        double low = start + (end - start) * (k - 1) / samples;
        const bool rising = previous < 0.0;
        for (int step = 0; step < 60; ++step) {
          const double middle = (low + high) / 2.0;
          ((distance(middle) < 0.0) == rising ? low : high) = middle;
        }
        cuts.push_back((low + high) / 2.0);
      }
      previous = value;
    }
  }
  cuts.push_back(end);
  std::sort(cuts.begin(), cuts.end());
  std::vector<std::pair<double, double>> inside;
  for (std::size_t k = 0; k + 1 < cuts.size(); ++k) {
    if (cuts[k + 1] - cuts[k] > 1e-9 && distance((cuts[k] + cuts[k + 1]) / 2.0) < 0.0) {
      if (!inside.empty() && std::abs(inside.back().second - cuts[k]) < 1e-9) {
        inside.back().second = cuts[k + 1];
      } else {
        inside.emplace_back(cuts[k], cuts[k + 1]);
      }
    }
  }
  return inside;
}

void clipCurve(const Json& curve, const Circle& circle, Json& into) {
  const std::string type = curve.at("type").get<std::string>();
  if (type == "line") {
    const Flat a = curve["start"].get<Flat>();
    const Flat b = curve["end"].get<Flat>();
    if (const auto part = clipSegment(a, b, circle)) {
      Json piece = curve;
      piece["start"] = lerp(a, b, part->first);
      piece["end"] = lerp(a, b, part->second);
      piece["length"] = std::hypot(b[0] - a[0], b[1] - a[1]) * (part->second - part->first);
      into.push_back(std::move(piece));
    }
    return;
  }
  if (type == "polyline") {
    const std::vector<Flat> points = curve.at("points").get<std::vector<Flat>>();
    std::vector<Flat> run;
    const auto flush = [&] {
      if (run.size() >= 2) {
        double length = 0.0;
        for (std::size_t k = 1; k < run.size(); ++k) {
          length += std::hypot(run[k][0] - run[k - 1][0], run[k][1] - run[k - 1][1]);
        }
        Json piece = curve;
        piece["points"] = run;
        piece["start"] = run.front();
        piece["end"] = run.back();
        piece["length"] = length;
        into.push_back(std::move(piece));
      }
      run.clear();
    };
    for (std::size_t k = 0; k + 1 < points.size(); ++k) {
      const auto part = clipSegment(points[k], points[k + 1], circle);
      if (!part) {
        flush();
        continue;
      }
      if (part->first > 1e-12) {
        flush();
      }
      if (run.empty()) {
        run.push_back(lerp(points[k], points[k + 1], part->first));
      }
      run.push_back(lerp(points[k], points[k + 1], part->second));
      if (part->second < 1.0 - 1e-12) {
        flush();
      }
    }
    flush();
    return;
  }
  for (const auto& [from, to] : conicInside(curve, circle)) {
    Json piece = curve;
    piece["startAngle"] = from;
    piece["endAngle"] = to;
    piece["start"] = conicAt(curve, from);
    piece["end"] = conicAt(curve, to);
    piece["length"] = conicLength(curve, from, to);
    into.push_back(std::move(piece));
  }
}

// --- hatching ----------------------------------------------------------------------------------

// Lines `angle` degrees from x, `spacing` apart on a grid through the origin of the sheet, inside the
// loops by the even-odd rule, then inside `clip` when given.
std::vector<std::array<Flat, 2>> hatch(const std::vector<std::vector<Flat>>& loops, double spacing, double angle, const std::optional<Circle>& clip) {
  const double c = std::cos(angle * radians);
  const double s = std::sin(angle * radians);
  // Turned so that the hatch runs along u, the lines at v = k spacing.
  const auto turn = [&](const Flat& p) { return Flat{p[0] * c + p[1] * s, -p[0] * s + p[1] * c}; };
  const auto back = [&](double u, double v) { return Flat{u * c - v * s, u * s + v * c}; };
  std::vector<std::vector<Flat>> turned;
  double low = 1e300;
  double high = -1e300;
  for (const auto& loop : loops) {
    auto& t = turned.emplace_back();
    for (const Flat& p : loop) {
      t.push_back(turn(p));
      low = std::min(low, t.back()[1]);
      high = std::max(high, t.back()[1]);
    }
  }
  std::vector<std::array<Flat, 2>> out;
  if (turned.empty() || high < low) {
    return out;
  }
  // Ten thousand lines are a hatch no sheet holds: a region that large is drawn without.
  if ((high - low) / spacing > 1e4) {
    return out;
  }
  for (auto k = static_cast<long>(std::ceil(low / spacing)); static_cast<double>(k) * spacing <= high; ++k) {
    const double v = static_cast<double>(k) * spacing;
    std::vector<double> crossings;
    for (const auto& loop : turned) {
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
      Flat from = back(crossings[i], v);
      Flat to = back(crossings[i + 1], v);
      if (clip) {
        const auto part = clipSegment(from, to, *clip);
        if (!part) {
          continue;
        }
        const Flat a = from;
        from = lerp(a, to, part->first);
        to = lerp(a, to, part->second);
      }
      if (std::hypot(to[0] - from[0], to[1] - from[1]) > 1e-6) {
        out.push_back({from, to});
      }
    }
  }
  return out;
}

double loopArea(const std::vector<Flat>& loop) {
  double twice = 0.0;
  for (std::size_t i = 0; i < loop.size(); ++i) {
    const Flat& a = loop[i];
    const Flat& b = loop[(i + 1) % loop.size()];
    twice += a[0] * b[1] - b[0] * a[1];
  }
  return std::abs(twice) / 2.0;
}

// The signed area the triangle (centre of the circle, a, b) shares with the circle.
double sharedWithCircle(Flat a, Flat b, const Circle& circle) {
  a = {a[0] - circle.center[0], a[1] - circle.center[1]};
  b = {b[0] - circle.center[0], b[1] - circle.center[1]};
  std::vector<double> cuts{0.0, 1.0};
  const Flat d{b[0] - a[0], b[1] - a[1]};
  const double qa = dot(d, d);
  if (qa > 1e-24) {
    const double qb = 2.0 * dot(a, d);
    const double disc = qb * qb - 4.0 * qa * (dot(a, a) - circle.radius * circle.radius);
    if (disc > 0.0) {
      for (const double t : {(-qb - std::sqrt(disc)) / (2.0 * qa), (-qb + std::sqrt(disc)) / (2.0 * qa)}) {
        if (t > 0.0 && t < 1.0) {
          cuts.push_back(t);
        }
      }
    }
  }
  std::sort(cuts.begin(), cuts.end());
  double area = 0.0;
  for (std::size_t k = 0; k + 1 < cuts.size(); ++k) {
    const Flat p = lerp(a, b, cuts[k]);
    const Flat q = lerp(a, b, cuts[k + 1]);
    const Flat middle = lerp(a, b, (cuts[k] + cuts[k + 1]) / 2.0);
    const double crossed = p[0] * q[1] - p[1] * q[0];
    area += std::hypot(middle[0], middle[1]) <= circle.radius ? crossed / 2.0 : circle.radius * circle.radius * std::atan2(crossed, dot(p, q)) / 2.0;
  }
  return area;
}

// The area a closed loop shares with a circle, or a rectangle.
double areaInCircle(const std::vector<Flat>& loop, const Circle& circle) {
  if (circle.half) {
    std::vector<Flat> clipped = loop;
    for (int axis = 0; axis < 2; ++axis) {
      for (const double side : {-1.0, 1.0}) {
        const double level = circle.center[axis] + side * (*circle.half)[axis];
        const auto in = [&](const Flat& p) { return side * (p[axis] - level) <= 0.0; };
        std::vector<Flat> next;
        for (std::size_t i = 0; i < clipped.size(); ++i) {
          const Flat& a = clipped[i];
          const Flat& b = clipped[(i + 1) % clipped.size()];
          if (in(a)) {
            next.push_back(a);
          }
          if (in(a) != in(b)) {
            next.push_back(lerp(a, b, (level - a[axis]) / (b[axis] - a[axis])));
          }
        }
        clipped = std::move(next);
      }
    }
    return clipped.size() < 3 ? 0.0 : loopArea(clipped);
  }
  double area = 0.0;
  for (std::size_t i = 0; i < loop.size(); ++i) {
    area += sharedWithCircle(loop[i], loop[(i + 1) % loop.size()], circle);
  }
  return std::abs(area);
}

// The hatch of a section view: its own, or that of the section a detail view enlarges.
const Json* sectionBehind(const Json& drawing, const Json& view) {
  if (view.at("type") == "section") {
    return &view;
  }
  if (view.at("type") == "detail") {
    const Json& parent = viewOf(drawing, view.at("parent").get<std::uint32_t>());
    return parent.at("type") == "section" ? &parent : nullptr;
  }
  return nullptr;
}

// A polyline cut between two lengths along it.
std::vector<Flat> piece(const std::vector<Flat>& points, double from, double to) {
  std::vector<Flat> out;
  double walked = 0.0;
  for (std::size_t k = 0; k + 1 < points.size(); ++k) {
    const double length = std::hypot(points[k + 1][0] - points[k][0], points[k + 1][1] - points[k][1]);
    const double a = std::max(from, walked);
    const double b = std::min(to, walked + length);
    if (b > a + 1e-9 && length > 0.0) {
      const Flat start = lerp(points[k], points[k + 1], (a - walked) / length);
      if (out.empty() || std::hypot(out.back()[0] - start[0], out.back()[1] - start[1]) > 1e-9) {
        out.push_back(start);
      }
      out.push_back(lerp(points[k], points[k + 1], (b - walked) / length));
    }
    walked += length;
  }
  return out;
}

display::Item polyline(display::Layer layer, double width, std::vector<Flat> points, bool chain) {
  display::Item item;
  item.kind = points.size() == 2 ? display::Item::Kind::Line : display::Item::Kind::Polyline;
  item.layer = layer;
  item.width = width;
  item.points = std::move(points);
  item.style = chain ? display::Item::LineStyle::Chain : display::Item::LineStyle::Continuous;
  return item;
}

// A text whose capitals are centred on `centre`.
display::Item centredText(std::string value, const Flat& centre, display::Item::Anchor anchor = display::Item::Anchor::Centre) {
  return display::text(display::Layer::Section, std::move(value), {centre[0], centre[1] - labelHeight / 2.0}, labelHeight, 0.0, anchor);
}

// Reference to Show of a section or detail view on another sheet than its parent: the number of
// `sheet` in the order of the sheets and the zone `at` lies in, as `show` asks ("sheetAndZone",
// "sheet", "zone" or "none"). Empty for none, or for a zone alone on a sheet without zones.
std::string referenceText(const Json& drawing, std::uint32_t sheet, const Flat& at, const std::string& show, bool french) {
  if (show == "none") {
    return "";
  }
  const Json& sheets = drawing.at("sheets");
  const auto found = std::find_if(sheets.begin(), sheets.end(), [&](const Json& one) { return one.at("id") == sheet; });
  const auto [width, height] = sizeOf(*found);
  const std::string zone = show == "sheet" ? "" : zoneAt(*found, width, height, at);
  std::string text = show == "zone" ? "" : (french ? "FEUILLE " : "SHEET ") + std::to_string(found - sheets.begin() + 1);
  if (!zone.empty()) {
    text += (text.empty() ? "ZONE " : " ZONE ") + zone;
  }
  return text;
}

// The reference of a letter on a parent, at the height of the dimension texts, above or below the
// letter as `away` (a direction leaving the mark) points up or down, so that it stays clear of the
// line. `outward` set, it runs from the letter that way along x, off the parent rather than over its edges,
// unless it would then leave the frame of a sheet `sheetWidth` wide (ISO 5457: 20 on the left, 10 on
// the right), when it runs back over the parent.
void referenceBeside(std::vector<display::Item>& items, const std::string& reference, const Flat& letter, const Flat& away, double sheetWidth,
                     double outward = 0.0) {
  if (reference.empty()) {
    return;
  }
  const double width = display::advanceOf(reference, referenceHeight);
  if ((outward > 0.0 && letter[0] - labelHeight * 0.4 + width > sheetWidth - 10.0) || (outward < 0.0 && letter[0] + labelHeight * 0.4 - width < 10.0)) {
    outward = -outward;
  }
  const double centre = letter[1] + (away[1] >= 0.0 ? 1.0 : -1.0) * (labelHeight / 2.0 + 1.0 + referenceHeight / 2.0);
  const auto anchor = outward > 0.0 ? display::Item::Anchor::Left : outward < 0.0 ? display::Item::Anchor::Right : display::Item::Anchor::Centre;
  const double x = letter[0] + (outward > 0.0 ? -1.0 : outward < 0.0 ? 1.0 : 0.0) * labelHeight * 0.4;
  items.push_back(display::text(display::Layer::Section, reference, {x, centre - referenceHeight / 2.0}, referenceHeight, 0.0, anchor));
}

// ISO 128-40: long dashed dotted thin, thick at the ends and where it turns; arrows in the
// direction of sight, their tips on the thick ends, and the letter beside each.
void sectionLine(std::vector<display::Item>& items, const std::vector<Flat>& points, std::span<const Arrow> arrows, const std::string& label, double thick,
                 double thin, const std::string& reference, double sheetWidth) {
  std::vector<double> at{0.0};
  for (std::size_t k = 1; k < points.size(); ++k) {
    at.push_back(at.back() + std::hypot(points[k][0] - points[k - 1][0], points[k][1] - points[k - 1][1]));
  }
  const double total = at.back();
  std::vector<std::pair<double, double>> heavy{{0.0, std::min(thickEnd, total)}, {std::max(0.0, total - thickEnd), total}};
  for (std::size_t k = 1; k + 1 < points.size(); ++k) {
    heavy.emplace_back(std::max(0.0, at[k] - thickBend), std::min(total, at[k] + thickBend));
  }
  std::sort(heavy.begin(), heavy.end());
  std::vector<std::pair<double, double>> merged;
  for (const auto& span : heavy) {
    if (!merged.empty() && span.first <= merged.back().second + 1e-9) {
      merged.back().second = std::max(merged.back().second, span.second);
    } else {
      merged.push_back(span);
    }
  }
  double walked = 0.0;
  for (const auto& [from, to] : merged) {
    if (from > walked + 1e-9) {
      items.push_back(polyline(display::Layer::Section, thin, piece(points, walked, from), true));
    }
    items.push_back(polyline(display::Layer::Section, thick, piece(points, from, to), false));
    walked = to;
  }
  if (total > walked + 1e-9) {
    items.push_back(polyline(display::Layer::Section, thin, piece(points, walked, total), true));
  }
  const double head = arrowHead * std::tan(15.0 * radians);
  for (const auto& [last, look] : arrows) {
    const Flat end = last ? points.back() : points.front();
    const Flat inner = last ? points[points.size() - 2] : points[1];
    const double length = std::hypot(end[0] - inner[0], end[1] - inner[1]);
    const Flat out = length > 0.0 ? Flat{(end[0] - inner[0]) / length, (end[1] - inner[1]) / length} : Flat{1.0, 0.0};
    const Flat tail = plus(end, look, -arrowLength);
    const Flat base = plus(end, look, -arrowHead);
    items.push_back(display::line(display::Layer::Section, thin, tail, base));
    display::Item arrow;
    arrow.kind = display::Item::Kind::Arrow;
    arrow.layer = display::Layer::Section;
    arrow.points = {end, plus(base, {-look[1], look[0]}, head), plus(base, {look[1], -look[0]}, head)};
    items.push_back(std::move(arrow));
    const Flat letter = plus(plus(end, look, -arrowLength / 2.0), out, labelHeight * 0.7);
    items.push_back(centredText(label, letter));
    // Stacked along the line where it runs up or down, else on the side of the arrow's tail.
    const bool upright = std::abs(out[1]) > std::abs(out[0]);
    referenceBeside(items, reference, letter, upright ? out : Flat{-look[0], -look[1]}, sheetWidth, upright ? 0.0 : out[0]);
  }
}

// The boundary of a detail view, a thin circle or rectangle.
void boundaryItems(std::vector<display::Item>& items, const Circle& boundary, double thin) {
  if (!boundary.half) {
    items.push_back(display::circle(display::Layer::Section, thin, boundary.center, boundary.radius));
    return;
  }
  const Flat c = boundary.center;
  const Flat h = *boundary.half;
  display::Item frame = polyline(display::Layer::Section, thin, {{c[0] - h[0], c[1] - h[1]}, {c[0] + h[0], c[1] - h[1]}, {c[0] + h[0], c[1] + h[1]}, {c[0] - h[0], c[1] + h[1]}}, false);
  frame.closed = true;
  items.push_back(std::move(frame));
}

}  // namespace

kernel::Placement turnAbout(const std::array<double, 3>& pivot, const std::array<double, 3>& axis, double degrees) {
  const double length = std::sqrt(dot3(axis, axis));
  const Vector k{axis[0] / length, axis[1] / length, axis[2] / length};
  const double c = std::cos(degrees * radians);
  const double s = std::sin(degrees * radians);
  // Rodrigues: v c + (k x v) s + k (k . v)(1 - c).
  const auto turn = [&](const Vector& v) {
    const Vector kv = cross(k, v);
    const double along = dot3(k, v) * (1.0 - c);
    return Vector{v[0] * c + kv[0] * s + k[0] * along, v[1] * c + kv[1] * s + k[1] * along, v[2] * c + kv[2] * s + k[2] * along};
  };
  kernel::Placement placement;
  placement.x = turn({1.0, 0.0, 0.0});
  placement.y = turn({0.0, 1.0, 0.0});
  placement.z = turn({0.0, 0.0, 1.0});
  const Vector moved = turn(pivot);
  placement.origin = {pivot[0] - moved[0], pivot[1] - moved[1], pivot[2] - moved[2]};
  return placement;
}

Body turnedBody(const Body& body, const kernel::Placement& turn, std::string_view suffix) {
  const auto placed = [&](Json entries) {
    for (Json& entry : entries) {
      for (const char* end : {"start", "end"}) {
        if (entry.contains(end) && entry[end].is_array() && entry[end].size() == 3) {
          const Vector p = entry[end].get<Vector>();
          entry[end] = Vector{turn.origin[0] + turn.x[0] * p[0] + turn.y[0] * p[1] + turn.z[0] * p[2],
                              turn.origin[1] + turn.x[1] * p[0] + turn.y[1] * p[1] + turn.z[1] * p[2],
                              turn.origin[2] + turn.x[2] * p[0] + turn.y[2] * p[1] + turn.z[2] * p[2]};
        }
      }
    }
    return entries;
  };
  return {body.name + std::string(suffix), body.feature, body.solid.placed(turn), placed(body.threads), body.attributes, placed(body.drills)};
}

std::vector<Half> revolvedHalves(const Json& drawing, std::uint32_t section) {
  const Json& view = viewOf(drawing, section);
  const std::string method = view.at("type") == "section" ? view.at("line").value("method", "") : "";
  if (method != "revolved" && method != "pointToPoint") {
    return {};
  }
  const Frame parent = frameOf(drawing, view.at("parent").get<std::uint32_t>());
  const Line line = lineOf(drawing, view);
  const auto inWorld = [&](const Flat& d) {
    return Vector{d[0] * parent.axes.right[0] + d[1] * parent.axes.up[0], d[0] * parent.axes.right[1] + d[1] * parent.axes.up[1],
                  d[0] * parent.axes.right[2] + d[1] * parent.axes.up[2]};
  };
  if (method == "pointToPoint") {
    // As `cutOf` lays the legs: the first reaching back past the part, the last forward.
    const Unfolded unfolded = unfoldedOf(line.points, line.along);
    const Vector depth = cross(parent.axes.up, parent.axes.right);
    const Vector way = inWorld(unfolded.way);
    constexpr double past = 1e7;
    std::vector<Half> halves;
    for (std::size_t k = 0; k < unfolded.angles.size(); ++k) {
      const Flat onto = plus(line.points.front(), unfolded.way, unfolded.starts[k]);
      const Vector shift = inWorld({onto[0] - line.points[k][0], onto[1] - line.points[k][1]});
      kernel::Placement turn = turnAbout(inWorld(line.points[k]), depth, -unfolded.angles[k]);
      for (std::size_t axis = 0; axis < 3; ++axis) {
        turn.origin[axis] += shift[axis];
      }
      const bool still = k == 0 && std::abs(unfolded.angles[k]) <= 1e-12;
      const bool last = k + 1 == unfolded.angles.size();
      const double length = unfolded.starts[k + 1] - unfolded.starts[k];
      Half half{still ? std::nullopt : std::optional(turn), inWorld(onto), way, last ? 1e300 : length + (k == 0 ? past : 0.0),
                k == 0 ? std::string() : "@leg" + std::to_string(k + 1)};
      if (k == 0) {
        half.pivot = inWorld(plus(onto, unfolded.way, -past));
      }
      halves.push_back(std::move(half));
    }
    return halves;
  }
  const Legs legs = legsOf(line);
  const Vector pivot = inWorld(legs.pivot);
  const Vector first = inWorld(legs.first);
  // The cut turns about the depth by minus the angle in the parent: see `cutOf`.
  return {Half{std::nullopt, pivot, first}, Half{turnAbout(pivot, cross(parent.axes.up, parent.axes.right), -legs.angle), pivot, {-first[0], -first[1], -first[2]}}};
}

bool onCutSide(const Json& drawing, std::uint32_t section, const std::array<double, 3>& point) {
  const Json& view = viewOf(drawing, section);
  if (view.at("type") != "section" || view.at("line").value("method", "") != "half") {
    return true;
  }
  const Frame parent = frameOf(drawing, view.at("parent").get<std::uint32_t>());
  const Line line = lineOf(drawing, view);
  const double t = line.along[0] * dot3(point, parent.axes.right) + line.along[1] * dot3(point, parent.axes.up);
  return line.half * (t - dot(line.points.back(), line.along)) > 1e-9;
}

void applyProjected(Json& view, const Json& params, const Json& drawing) {
  if (!view.contains("direction")) {
    if (params.contains("label")) {
      throw std::invalid_argument("a projected view square to its parent has no label: only an auxiliary view, along an inclined hinge line, is lettered");
    }
    view.erase("label");
    return;
  }
  applyLabel(view, params, drawing, !view.contains("label"));
}

std::string nextLabel(const Json& drawing) {
  const std::set<std::string> used = labelsOf(drawing, Json());
  for (std::size_t index = 0;; ++index) {
    if (!used.contains(labelAt(index))) {
      return labelAt(index);
    }
  }
}

double enlargedScale(double scale) {
  for (int power = -4; power <= 4; ++power) {
    for (const double step : {1.0, 2.0, 5.0}) {
      const double candidate = step * std::pow(10.0, power);
      if (candidate > scale * (1.0 + 1e-9)) {
        return candidate;
      }
    }
  }
  return 1e4;
}

void applySection(Json& view, const Json& params, const Json& drawing, bool creating) {
  if (params.contains("line")) {
    const Json& given = params["line"];
    bool known = given.is_object();
    if (known) {
      for (const auto& [key, value] : given.items()) {
        known = known && (key == "points" || key == "method" || key == "half");
      }
    }
    if (!known || !given.contains("points") || !given["points"].is_array() || given["points"].empty() || given["points"].size() > mostCutPoints) {
      throw std::invalid_argument("the line of a section view is {points, method?, half?}: 1 point for a simple section, up to 16 for a stepped one");
    }
    const Json methodGiven = given.contains("method") ? given["method"] : Json("stepped");
    const std::string method = methodGiven.is_string() ? methodGiven.get<std::string>() : "";
    if (method != "simple" && method != "stepped" && method != "half" && method != "revolved" && method != "pointToPoint") {
      throw std::invalid_argument("the method of a section line is simple, stepped, half, revolved or pointToPoint");
    }
    if (view.contains("direction") && (method == "half" || method == "revolved")) {
      throw std::invalid_argument("a half or revolved section is placed square to its parent, not along an inclined hinge line");
    }
    if (given.contains("half") && (method != "half" || !given["half"].is_string() || (given["half"] != "low" && given["half"] != "high"))) {
      throw std::invalid_argument("half, low or high, is the side of the bend a half section cuts, given for a half section only");
    }
    const Flat along = alongOf(view);
    std::vector<Flat> points;
    for (const Json& point : given["points"]) {
      points.push_back(flatFrom(point, "a point of a section line"));
    }
    if (method == "half") {
      if (points.size() > 2 || !given.contains("half")) {
        throw std::invalid_argument("a half section line is {method: half, points: [cut] or [cut, bend], half: low or high}");
      }
      view["line"] = {{"method", "half"}, {"points", points}, {"half", given["half"]}};
    } else if (method == "revolved") {
      if (points.size() != 2 || std::hypot(points[1][0] - points[0][0], points[1][1] - points[0][1]) < 1e-6) {
        throw std::invalid_argument("a revolved section line is {method: revolved, points: [rotation point, a point of the second leg]}, two different points");
      }
      view["line"] = {{"method", "revolved"}, {"points", points}};
    } else if (method == "pointToPoint") {
      if (points.size() < 2) {
        throw std::invalid_argument("a point to point section line has at least two points, one leg between two of them");
      }
      for (std::size_t k = 1; k < points.size(); ++k) {
        if (std::hypot(points[k][0] - points[k - 1][0], points[k][1] - points[k - 1][1]) < 1e-6) {
          throw std::invalid_argument("two points in a row of a point to point section line are the same");
        }
      }
      // Laid end to end along the hinge line, a leg that turned back or ran along the direction of sight
      // would overlap another or show nothing.
      const Unfolded unfolded = unfoldedOf(points, along);
      for (const double angle : unfolded.angles) {
        if (std::abs(angle) > 89.0) {
          throw std::invalid_argument(
              "each leg of a point to point section line goes forward along the hinge line, from the first point towards the last: no leg turns back or runs along the direction of sight");
        }
      }
      view["line"] = {{"method", "pointToPoint"}, {"points", points}};
    } else {
      if (method == "simple" && points.size() != 1) {
        throw std::invalid_argument("a simple section line has one point; a stepped one has more");
      }
      std::sort(points.begin(), points.end(), [&](const Flat& a, const Flat& b) { return dot(a, along) < dot(b, along); });
      for (std::size_t k = 1; k < points.size(); ++k) {
        if (dot(points[k], along) - dot(points[k - 1], along) < 1e-6) {
          throw std::invalid_argument("the points of a stepped section line lie at different places along it");
        }
      }
      view["line"] = {{"points", points}};
    }
  } else if (creating) {
    throw std::invalid_argument("a section view needs its line: one point for a simple section, more for a stepped one");
  }
  if (params.contains("reversed")) {
    if (!params["reversed"].is_boolean()) {
      throw std::invalid_argument("reversed is true or false");
    }
    view["reversed"] = params["reversed"];
  } else if (creating) {
    view["reversed"] = false;
  }
  if (params.contains("hatch")) {
    const Json& given = params["hatch"];
    if (!given.is_object()) {
      throw std::invalid_argument("the hatch of a section view is {spacing, angle}");
    }
    Json hatch = view.value("hatch", Json{{"spacing", defaultSpacing}, {"angle", defaultAngle}});
    for (const auto& [key, value] : given.items()) {
      if (key == "spacing" && value.is_number() && value.get<double>() >= 0.5 && value.get<double>() <= 50.0) {
        hatch["spacing"] = value;
      } else if (key == "angle" && value.is_number() && value.get<double>() >= 0.0 && value.get<double>() < 180.0) {
        hatch["angle"] = value;
      } else {
        throw std::invalid_argument("the hatch of a section view has a spacing from 0.5 to 50 mm on the sheet and an angle from 0 to 180 degrees");
      }
    }
    view["hatch"] = std::move(hatch);
  } else if (creating) {
    view["hatch"] = {{"spacing", defaultSpacing}, {"angle", defaultAngle}};
  }
  applyLabel(view, params, drawing, creating);
}

void applyDetail(Json& view, const Json& params, const Json& drawing, bool creating) {
  if (params.contains("center")) {
    view["center"] = flatFrom(params["center"], "the centre of a detail view");
  }
  if (params.contains("boundary")) {
    if (params["boundary"] != "circular" && params["boundary"] != "rectangular") {
      throw std::invalid_argument("the boundary of a detail view is circular or rectangular");
    }
    if (params["boundary"] == "circular") {
      view.erase("boundary");
      view.erase("size");
      if (!params.contains("radius") && !view.contains("radius")) {
        throw std::invalid_argument("a circular detail view needs its radius");
      }
    } else {
      view["boundary"] = "rectangular";
      view.erase("radius");
      if (!params.contains("size") && !view.contains("size")) {
        throw std::invalid_argument("a rectangular detail view needs its size, [width, height]");
      }
    }
  }
  const bool rectangular = view.value("boundary", "") == "rectangular";
  if (params.contains("radius")) {
    const Json& radius = params["radius"];
    if (rectangular) {
      throw std::invalid_argument("a rectangular detail view has a size, not a radius");
    }
    if (!radius.is_number() || !std::isfinite(radius.get<double>()) || radius.get<double>() <= 1e-3 || radius.get<double>() > 1e5) {
      throw std::invalid_argument("the radius of a detail view is a number of millimetres above 0.001");
    }
    view["radius"] = radius;
  }
  if (params.contains("size")) {
    if (!rectangular) {
      throw std::invalid_argument("the size is that of a rectangular detail view: give boundary rectangular");
    }
    const Flat size = flatFrom(params["size"], "the size of a detail view");
    if (size[0] <= 1e-3 || size[1] <= 1e-3 || size[0] > 2e5 || size[1] > 2e5) {
      throw std::invalid_argument("the width and height of a rectangular detail view are millimetres above 0.001");
    }
    view["size"] = size;
  }
  if (params.contains("scale")) {
    view["scale"] = scaleOf(params["scale"]);
  } else if (creating) {
    view["scale"] = enlargedScale(frameOf(drawing, view.at("parent").get<std::uint32_t>()).scale);
  }
  if (params.contains("origin")) {
    const Flat origin = flatFrom(params["origin"], "the origin of a detail view");
    view["origin"] = origin;
  }
  if (!view.contains("center") || !view.contains(rectangular ? "size" : "radius") || !view.contains("origin")) {
    throw std::invalid_argument(rectangular ? "a rectangular detail view needs its centre and size on its parent and its origin on the sheet"
                                            : "a detail view needs its centre and radius on its parent and its origin on the sheet");
  }
  applyLabel(view, params, drawing, creating);
}

Cut cutOf(const Json& drawing, std::uint32_t id, std::span<const Body* const> bodies) {
  const Json& view = viewOf(drawing, id);
  const Frame parent = frameOf(drawing, view.at("parent").get<std::uint32_t>());
  const Line line = lineOf(drawing, view);
  const auto inWorld = [&](const Flat& d) {
    return Vector{d[0] * parent.axes.right[0] + d[1] * parent.axes.up[0], d[0] * parent.axes.right[1] + d[1] * parent.axes.up[1],
                  d[0] * parent.axes.right[2] + d[1] * parent.axes.up[2]};
  };
  // From the bodies themselves, not the bounds of the parent, which are those of what a section leaves.
  const auto extent = [&](const Flat& direction) {
    std::pair<double, double> span{1e300, -1e300};
    for (const Body* body : bodies) {
      const auto [low, high] = body->solid.extentAlong({0.0, 0.0, 0.0}, inWorld(direction));
      span = {std::min(span.first, low), std::max(span.second, high)};
    }
    return span.first > span.second ? std::pair{0.0, 0.0} : span;
  };
  auto [from, to] = extent(line.along);
  auto [near, far] = extent(line.look);
  const double margin = 10.0 + std::max(to - from, far - near);
  for (const Flat& point : line.points) {
    from = std::min(from, dot(point, line.along));
    to = std::max(to, dot(point, line.along));
    near = std::min(near, dot(point, line.look));
  }
  const auto at = [&](double t, double w) { return plus(Flat{line.along[0] * t, line.along[1] * t}, line.look, w); };
  Cut cut;
  cut.depth = cross(parent.axes.up, parent.axes.right);
  const auto piece = [&](const std::vector<Flat>& outline, const Flat& pivot, double angle, const Flat& shift = {}) {
    kernel::SectionPiece one;
    for (const Flat& p : outline) {
      one.removed.push_back(inWorld(p));
    }
    one.pivot = inWorld(pivot);
    one.shift = inWorld(shift);
    // A turn counterclockwise in the parent is one about its eye, the opposite of the depth.
    one.angle = -angle;
    cut.pieces.push_back(std::move(one));
  };
  const double away = near - margin;
  if (line.method == "half") {
    const double s = dot(line.points.front(), line.look);
    const double bend = dot(line.points.back(), line.along);
    if (line.half > 0.0 ? bend <= from + 1e-9 : bend >= to - 1e-9) {
      throw std::invalid_argument("the bend of a half section lies past the part on the side left whole: put it on the part, or make a simple section");
    }
    const double end = line.half > 0.0 ? to + margin : from - margin;
    piece({at(bend, s), at(end, s), at(end, away), at(bend, away)}, {}, 0.0);
  } else if (line.method == "revolved") {
    // Each leg keeps the material behind it in its own half, the second turned into the plane of the
    // first: the prisms take away all but a quarter turned the way of each half.
    const Legs legs = legsOf(line);
    const double reach = 10.0 + 2.0 * (std::hypot(legs.pivot[0], legs.pivot[1]) + std::hypot(std::max(std::abs(from), std::abs(to)), std::max(std::abs(near), std::abs(far))) + margin);
    const auto local = [&](double u, double w) { return plus(plus(legs.pivot, legs.first, u), line.look, w); };
    piece({local(0, 0), local(0, reach), local(-reach, reach), local(-reach, -reach), local(reach, -reach), local(reach, 0)}, {}, 0.0);
    piece({local(0, 0), local(0, reach), local(reach, reach), local(reach, -reach), local(-reach, -reach), local(-reach, 0)}, legs.pivot, legs.angle);
  } else if (line.method == "pointToPoint") {
    // Each leg keeps what lies behind it between the planes square to it at its ends, the first and
    // the last reaching past the part, once turned and moved onto its place along the hinge line.
    const Unfolded unfolded = unfoldedOf(line.points, line.along);
    const Flat start = line.points.front();
    const double reach = 10.0 + 2.0 * (std::hypot(start[0], start[1]) + std::hypot(std::max(std::abs(from), std::abs(to)), std::max(std::abs(near), std::abs(far))) +
                                       margin + unfolded.starts.back());
    const auto local = [&](double t, double w) { return plus(plus(start, unfolded.way, t), line.look, w); };
    const std::size_t legs = unfolded.angles.size();
    for (std::size_t k = 0; k < legs; ++k) {
      const double a = k == 0 ? -reach / 2.0 : unfolded.starts[k];
      const double b = k + 1 == legs ? reach / 2.0 : unfolded.starts[k + 1];
      const Flat onto = local(unfolded.starts[k], 0.0);
      piece({local(a, 0), local(a, reach), local(-reach, reach), local(-reach, -reach), local(reach, -reach), local(reach, reach), local(b, reach), local(b, 0)},
            line.points[k], unfolded.angles[k], {onto[0] - line.points[k][0], onto[1] - line.points[k][1]});
      cut.suffixes.push_back(k == 0 ? std::string() : "@leg" + std::to_string(k + 1));
    }
  } else {
    std::vector<Flat> outline = stepped(line, from - margin, to + margin);
    outline.push_back(at(to + margin, away));
    outline.push_back(at(from - margin, away));
    piece(outline, {}, 0.0);
  }
  return cut;
}

Section projectSection(std::span<const Body* const> bodies, std::span<const Json> occurrences, const kernel::ViewAxes& axes,
                       const kernel::ProjectionOptions& options, const Cut& cut, std::span<const std::size_t> uncut) {
  std::vector<const kernel::Solid*> solids;
  solids.reserve(bodies.size());
  for (const Body* body : bodies) {
    solids.push_back(&body->solid);
  }
  std::vector<std::optional<kernel::Placement>> turns;
  turns.reserve(cut.pieces.size());
  for (std::size_t k = 0; k < cut.pieces.size(); ++k) {
    const kernel::SectionPiece& piece = cut.pieces[k];
    const bool shifted = std::abs(piece.shift[0]) + std::abs(piece.shift[1]) + std::abs(piece.shift[2]) > 1e-12;
    if (std::abs(piece.angle) > 1e-12 || shifted || (k < cut.suffixes.size() && !cut.suffixes[k].empty())) {
      kernel::Placement turn = turnAbout(piece.pivot, cut.depth, piece.angle);
      for (std::size_t axis = 0; axis < 3; ++axis) {
        turn.origin[axis] += piece.shift[axis];
      }
      turns.emplace_back(turn);
    } else {
      turns.emplace_back(std::nullopt);
    }
  }
  return sectionOf(kernel::projectSection(solids, cut.pieces, cut.depth, axes, options, uncut), bodies, occurrences, axes, turns, cut.suffixes);
}

Section sectionOf(kernel::SectionProjection&& section, std::span<const Body* const> bodies, std::span<const Json> occurrences,
                  const kernel::ViewAxes& axes, std::span<const std::optional<kernel::Placement>> turns, std::span<const std::string> suffixes) {
  Section out;
  for (std::size_t k = 0; k < section.solids.size(); ++k) {
    const Body& original = *bodies[section.from[k]];
    const std::size_t piece = k < section.piece.size() ? section.piece[k] : 0;
    if (piece < turns.size() && turns[piece]) {
      Body turned = turnedBody(original, *turns[piece], piece < suffixes.size() ? std::string_view(suffixes[piece]) : turnedSuffix);
      turned.solid = std::move(section.solids[k]);
      out.bodies.push_back(std::move(turned));
    } else {
      out.bodies.emplace_back(original.name, original.feature, std::move(section.solids[k]), original.threads, original.attributes, original.drills);
    }
    out.occurrences.push_back(section.from[k] < occurrences.size() ? occurrences[section.from[k]] : Json::array());
  }
  std::vector<const Body*> left;
  left.reserve(out.bodies.size());
  for (const Body& body : out.bodies) {
    left.push_back(&body);
  }
  out.projection = describeProjection(section.projection, left, out.occurrences, axes);
  out.projection["regions"] = Json::array();
  for (const kernel::SectionRegion& region : section.regions) {
    out.projection["regions"].push_back({{"solid", region.solid}, {"loops", region.loops}});
  }
  if (out.bodies.empty()) {
    // Nothing left: the view keeps the place of what it would show, and draws nothing.
    out.projection["empty"] = true;
    std::array<std::pair<double, double>, 2> span{std::pair{1e300, -1e300}, std::pair{1e300, -1e300}};
    for (const Body* body : bodies) {
      for (int axis = 0; axis < 2; ++axis) {
        const auto [low, high] = body->solid.extentAlong({0.0, 0.0, 0.0}, axis == 0 ? axes.right : axes.up);
        span[axis] = {std::min(span[axis].first, low), std::max(span[axis].second, high)};
      }
    }
    if (span[0].first <= span[0].second) {
      out.projection["bounds"] = {{"min", {span[0].first, span[1].first}}, {"max", {span[0].second, span[1].second}}};
    }
  }
  return out;
}

Json detailBoundary(const Json& view) {
  return view.contains("size") ? Json{{"center", view.at("center")}, {"size", view["size"]}} : Json{{"center", view.at("center")}, {"radius", view.at("radius")}};
}

bool withinBoundary(const Json& boundary, const std::array<double, 2>& point) { return boundaryFrom(boundary).distance(point) <= 0.0; }

Json clipDetail(const Json& projection, const Json& view) {
  const Circle circle = boundaryFrom(view);
  const Flat half = circle.half.value_or(Flat{circle.radius, circle.radius});
  Json out = projection;
  for (auto& [category, curves] : out["curves"].items()) {
    Json clipped = Json::array();
    for (const Json& curve : curves) {
      clipCurve(curve, circle, clipped);
    }
    curves = std::move(clipped);
  }
  if (out.contains("boundaries")) {
    Json clipped = Json::array();
    for (const Json& boundary : out["boundaries"]) {
      clipCurve(boundary, circle, clipped);
    }
    out["boundaries"] = std::move(clipped);
  }
  out["bounds"] = {{"min", {circle.center[0] - half[0], circle.center[1] - half[1]}}, {"max", {circle.center[0] + half[0], circle.center[1] + half[1]}}};
  out["clip"] = detailBoundary(view);
  return out;
}

Json viewItems(const Json& drawing, std::uint32_t id, const Json& laid, double sheetWidth, double sheetHeight, const ViewBounds& boundsOf) {
  const auto [thick, thin] = display::weightsOf(sheetWidth, sheetHeight);
  const bool french = drawing.value("titleBlock", Json::object()).value("language", "en") == "fr";
  const Json& view = viewOf(drawing, id);
  const Frame frame = frameOf(drawing, id);
  // The laid projection is already broken; the marks of the views made from this one are not.
  const auto onSheet = [&](const Flat& p) { return Flat{frame.origin[0] + frame.scale * p[0], frame.origin[1] + frame.scale * p[1]}; };
  const auto marked = [&](const Flat& p) { return frame.toSheet(p); };
  const Flat low = laid.at("bounds").at("min").get<Flat>();
  const Flat high = laid.at("bounds").at("max").get<Flat>();
  std::vector<display::Item> items;

  std::optional<Circle> clip;
  if (laid.contains("clip")) {
    clip = boundaryFrom(laid["clip"]).scaled(onSheet(laid["clip"]["center"].get<Flat>()), frame.scale);
  }
  if (laid.contains("regions")) {
    const Json* section = sectionBehind(drawing, view);
    const Json hatchOf = section == nullptr ? Json{{"spacing", defaultSpacing}, {"angle", defaultAngle}}
                                            : section->value("hatch", Json{{"spacing", defaultSpacing}, {"angle", defaultAngle}});
    for (const Json& region : laid["regions"]) {
      std::vector<std::vector<Flat>> loops;
      for (const Json& loop : region.at("loops")) {
        auto& placed = loops.emplace_back();
        for (const Json& p : loop) {
          placed.push_back(onSheet(p.get<Flat>()));
        }
      }
      // Components told apart, as ISO 128-50 asks, by the direction of their hatch.
      const double angle = hatchOf.at("angle").get<double>() + (region.at("solid").get<std::size_t>() % 2 == 1 ? 90.0 : 0.0);
      for (const auto& [from, to] : hatch(loops, hatchOf.at("spacing").get<double>(), std::fmod(angle, 180.0), clip)) {
        items.push_back(display::line(display::Layer::Hatch, thin, from, to));
      }
    }
  }
  const Json* half = sectionBehind(drawing, view);
  if (half != nullptr && half->at("line").value("method", "") == "half" && !laid.value("empty", false)) {
    // ISO 128-40: the half in section and the half in view are parted by the centre line; a detail of
    // the section keeps it within its boundary.
    const Frame parent = frameOf(drawing, half->at("parent").get<std::uint32_t>());
    const Line line = lineOf(drawing, *half);
    const double bend = dot(line.points.back(), line.along);
    const Vector along{line.along[0] * parent.axes.right[0] + line.along[1] * parent.axes.up[0], line.along[0] * parent.axes.right[1] + line.along[1] * parent.axes.up[1],
                       line.along[0] * parent.axes.right[2] + line.along[1] * parent.axes.up[2]};
    const Flat centre{bend * dot3(along, frame.axes.right), bend * dot3(along, frame.axes.up)};
    const bool upright = std::abs(dot3(along, frame.axes.right)) > 0.5;
    if (view.at("type") == "section") {
      const Flat placed = marked(centre);
      const double overhang = 3.0;
      items.push_back(polyline(display::Layer::Section, thin,
                               upright ? std::vector<Flat>{{placed[0], low[1] - overhang}, {placed[0], high[1] + overhang}}
                                       : std::vector<Flat>{{low[0] - overhang, placed[1]}, {high[0] + overhang, placed[1]}},
                               true));
    } else {
      const Circle boundary = boundaryFrom(view);
      const double reach = 2.0 * (boundary.half ? std::hypot((*boundary.half)[0], (*boundary.half)[1]) : boundary.radius);
      const Flat a = upright ? Flat{centre[0], boundary.center[1] - reach} : Flat{boundary.center[0] - reach, centre[1]};
      const Flat b = upright ? Flat{centre[0], boundary.center[1] + reach} : Flat{boundary.center[0] + reach, centre[1]};
      if (const auto part = clipSegment(a, b, boundary)) {
        items.push_back(polyline(display::Layer::Section, thin, {onSheet(lerp(a, b, part->first)), onSheet(lerp(a, b, part->second))}, true));
      }
    }
  }
  breakItems(items, frame, laid, thin);
  const Flat below{(low[0] + high[0]) / 2.0, low[1] - 4.0 - labelHeight};
  const auto ratio = [](double value) { return display::number(std::round(value * 1e4) / 1e4); };
  const std::string written = frame.scale >= 1.0 ? ratio(frame.scale) + ":1" : "1:" + ratio(1.0 / frame.scale);
  const Json& options = view.at("options");
  // Where the cut or boundary of a section or detail view lies, when its parent is on another sheet.
  const auto parentReference = [&]() -> std::string {
    if ((view.at("type") != "section" && view.at("type") != "detail") || viewOf(drawing, view.at("parent").get<std::uint32_t>()).at("sheet") == frame.sheet) {
      return "";
    }
    const Frame parent = frameOf(drawing, view.at("parent").get<std::uint32_t>());
    Flat at{};
    if (view.at("type") == "detail") {
      at = parent.toSheet(view.at("center").get<Flat>());
    } else {
      // The middle of the section line as its parent draws it, past the parent's bounds when known.
      const Line line = lineOf(drawing, view);
      std::vector<Flat> path = line.points;
      if (const auto bounds = boundsOf ? boundsOf(view.at("parent").get<std::uint32_t>()) : std::nullopt) {
        const Flat a = parent.fromSheet((*bounds)[0]);
        const Flat b = parent.fromSheet((*bounds)[1]);
        std::vector<Arrow> arrows;
        path = markedPath(line, {std::min(a[0], b[0]), std::min(a[1], b[1])}, {std::max(a[0], b[0]), std::max(a[1], b[1])}, lineOverhang / parent.scale, arrows);
      }
      double total = 0.0;
      for (std::size_t k = 1; k < path.size(); ++k) {
        total += std::hypot(path[k][0] - path[k - 1][0], path[k][1] - path[k - 1][1]);
      }
      const std::vector<Flat> half = piece(path, 0.0, total / 2.0);
      at = parent.toSheet(half.empty() ? path.front() : half.back());
    }
    return referenceText(drawing, parent.sheet, at, view.value("reference", "sheetAndZone"), french);
  };
  // Where a view made from this one is, when it is on another sheet: the centre of its bounds, else
  // where the part's origin falls in a section view, the centre of a detail view.
  const auto childReference = [&](const Json& child) -> std::string {
    if (child.at("sheet") == frame.sheet) {
      return "";
    }
    const auto childId = child.at("id").get<std::uint32_t>();
    const Frame placed = frameOf(drawing, childId);
    Flat at = child.at("type") == "detail" ? child.at("origin").get<Flat>() : placed.origin;
    if (const auto bounds = boundsOf ? boundsOf(childId) : std::nullopt) {
      at = lerp((*bounds)[0], (*bounds)[1], 0.5);
    }
    return referenceText(drawing, placed.sheet, at, child.value("reference", "sheetAndZone"), french);
  };
  if (view.at("type") != "detail") {
    // View label and scale label, the second under the first.
    std::vector<std::string> lines;
    const bool lettered = view.at("type") == "section" || view.contains("label");
    if (options.value("label", lettered)) {
      const std::string label = view.value("label", "");
      lines.push_back(view.at("type") == "section" ? (french ? "COUPE " : "SECTION ") + label + "-" + label
                      : lettered                   ? (french ? "VUE " : "VIEW ") + label
                                                   : view.at("name").get<std::string>());
    }
    // Drawn with the label or without it: a reader still needs to find the cut.
    if (const std::string reference = parentReference(); !reference.empty()) {
      lines.push_back(reference);
    }
    if (options.value("scaleLabel", false)) {
      lines.push_back((french ? "\xc3\x89" "CHELLE " : "SCALE ") + written);
    }
    for (std::size_t k = 0; k < lines.size(); ++k) {
      items.push_back(centredText(lines[k], {below[0], below[1] - static_cast<double>(k) * labelHeight * 1.6}));
    }
  } else if (clip) {
    boundaryItems(items, *clip, thin);
    items.push_back(centredText((french ? "D\xc3\x89TAIL " : "DETAIL ") + view.at("label").get<std::string>() + " (" + written + ")", below));
    if (const std::string reference = parentReference(); !reference.empty()) {
      items.push_back(centredText(reference, {below[0], below[1] - labelHeight * 1.6}));
    }
  }

  // What the views made from this one mark on it.
  for (const Json& child : drawing.at("views")) {
    if (child.value("parent", Json()) != id) {
      continue;
    }
    if (child.at("type") == "section") {
      const Line line = lineOf(drawing, child);
      const Flat a = frame.fromSheet(low);
      const Flat b = frame.fromSheet(high);
      std::vector<Arrow> arrows;
      std::vector<Flat> points;
      for (const Flat& p : markedPath(line, {std::min(a[0], b[0]), std::min(a[1], b[1])}, {std::max(a[0], b[0]), std::max(a[1], b[1])},
                                      lineOverhang / frame.scale, arrows)) {
        points.push_back(marked(p));
      }
      sectionLine(items, points, arrows, child.at("label").get<std::string>(), thick, thin, childReference(child), sheetWidth);
    } else if (child.at("type") == "projected" && child.contains("direction")) {
      // ISO 128-30's reference arrow: on the side the auxiliary view is seen from, pointing the way it
      // is seen, its letter beyond its tail.
      const Flat d = child["direction"].get<Flat>();
      bool first = true;
      for (const Json& sheet : drawing.at("sheets")) {
        if (sheet.at("id") == frame.sheet) {
          first = sheet.value("projection", "first") == "first";
        }
      }
      const Flat from = first ? Flat{-d[0], -d[1]} : d;
      const Flat centre{(low[0] + high[0]) / 2.0, (low[1] + high[1]) / 2.0};
      const Flat tip = plus(centre, from, exitOf(centre, from, low, high) + lineOverhang);
      const Flat look{-from[0], -from[1]};
      const double head = arrowHead * std::tan(15.0 * radians);
      const Flat base = plus(tip, look, -arrowHead);
      items.push_back(display::line(display::Layer::Section, thin, plus(tip, look, -arrowLength), base));
      display::Item arrow;
      arrow.kind = display::Item::Kind::Arrow;
      arrow.layer = display::Layer::Section;
      arrow.points = {tip, plus(base, {-look[1], look[0]}, head), plus(base, {look[1], -look[0]}, head)};
      items.push_back(std::move(arrow));
      items.push_back(centredText(child.at("label").get<std::string>(), plus(tip, from, arrowLength + labelHeight * 0.8)));
    } else if (child.at("type") == "detail") {
      const Circle boundary = boundaryFrom(child).scaled(marked(child.at("center").get<Flat>()), frame.scale);
      boundaryItems(items, boundary, thin);
      Flat letter{};
      if (boundary.half) {
        letter = {boundary.center[0] + (*boundary.half)[0] + labelHeight * 0.6, boundary.center[1] + (*boundary.half)[1] + labelHeight * 0.6};
      } else {
        const double reach = boundary.radius + labelHeight * 0.8;
        letter = {boundary.center[0] + reach * std::sqrt(0.5), boundary.center[1] + reach * std::sqrt(0.5)};
      }
      items.push_back(centredText(child.at("label").get<std::string>(), letter));
      referenceBeside(items, childReference(child), letter, {0.0, 1.0}, sheetWidth, 1.0);
    }
  }
  display::List list;
  list.width = sheetWidth;
  list.height = sheetHeight;
  list.items = std::move(items);
  return display::toJson(list).at("items");
}

std::uint32_t cutBehind(const Json& drawing, std::uint32_t id) {
  const Json* section = sectionBehind(drawing, viewOf(drawing, id));
  return section == nullptr ? 0 : section->at("id").get<std::uint32_t>();
}

Json regionAreas(const Json& laid) {
  Json out = Json::array();
  std::optional<Circle> clip;
  if (laid.contains("clip")) {
    clip = boundaryFrom(laid["clip"]);
  }
  for (const Json& region : laid.value("regions", Json::array())) {
    double area = 0.0;
    bool outer = true;
    for (const Json& loop : region.at("loops")) {
      const double a = clip ? areaInCircle(loop.get<std::vector<Flat>>(), *clip) : loopArea(loop.get<std::vector<Flat>>());
      area += outer ? a : -a;
      outer = false;
    }
    out.push_back({{"solid", region["solid"]}, {"area", area}});
  }
  return out;
}

namespace display {

Item fromJson(const Json& one) {
  static constexpr std::array<const char*, 7> kinds{"line", "arc", "ellipse", "polyline", "arrow", "fill", "text"};
  static constexpr std::array<const char*, 3> anchors{"start", "middle", "end"};
  Item item;
  const std::string kind = one.at("kind").get<std::string>();
  const auto foundKind = std::find(kinds.begin(), kinds.end(), kind);
  const std::string layer = one.at("layer").get<std::string>();
  const auto foundLayer = std::find(layerNames.begin(), layerNames.end(), layer);
  if (foundKind == kinds.end() || foundLayer == layerNames.end()) {
    throw std::invalid_argument("an item of a drawing view is not one the exports write");
  }
  item.kind = static_cast<Item::Kind>(foundKind - kinds.begin());
  item.layer = static_cast<Layer>(foundLayer - layerNames.begin());
  const std::string dash = one.value("dash", "");
  item.style = dash == "dashed" ? Item::LineStyle::Dashed : dash == "chain" ? Item::LineStyle::Chain : Item::LineStyle::Continuous;
  item.color = one.value("color", "");
  item.layerName = one.value("layerName", "");
  item.rings = one.value("rings", std::vector<std::size_t>{});
  switch (item.kind) {
    case Item::Kind::Text: {
      item.text = one.at("text").get<std::string>();
      item.center = one.at("at").get<Point>();
      item.height = one.at("height").get<double>();
      item.angle = one.value("angle", 0.0);
      const auto anchor = std::find(anchors.begin(), anchors.end(), one.value("anchor", "start"));
      item.anchor = anchor == anchors.end() ? Item::Anchor::Left : static_cast<Item::Anchor>(anchor - anchors.begin());
      break;
    }
    case Item::Kind::Arc:
    case Item::Kind::Ellipse:
      item.width = one.at("width").get<double>();
      item.center = one.at("center").get<Point>();
      item.radius = one.at("radius").get<double>();
      item.minor = one.value("minor", item.radius);
      item.rotation = one.value("rotation", 0.0);
      item.startAngle = one.value("startAngle", 0.0);
      item.endAngle = one.value("endAngle", 360.0);
      break;
    default:
      item.width = one.value("width", 0.0);
      item.points = one.at("points").get<std::vector<Point>>();
      item.closed = item.kind == Item::Kind::Polyline && one.value("closed", false);
  }
  return item;
}

}  // namespace display

}  // namespace model::drawing
