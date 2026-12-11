// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

#include <algorithm>
#include <array>
#include <cmath>
#include <functional>
#include <initializer_list>
#include <numbers>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

#include "drawing_export.hpp"
#include "drawing_model.hpp"

namespace model::drawing {

namespace {

using Flat = std::array<double, 2>;
using Vector = std::array<double, 3>;

constexpr double radians = std::numbers::pi / 180.0;
constexpr std::size_t mostBreaks = 16;
constexpr std::size_t mostBreakOuts = 8;
constexpr std::size_t mostBoundaryPoints = 64;
// A boundary sampled from the arcs of a sketch.
constexpr std::size_t mostSketchBoundaryPoints = 256;
constexpr double defaultGap = 10.0;
// Samples of each span of a spline boundary.
constexpr int splineSamples = 12;
// Sizes of the break lines on the sheet, provisional: past the view, the zigzag, the freehand wave.
constexpr double breakOverhang = 3.0;
constexpr double zigzagLength = 6.0;
constexpr double zigzagHeight = 2.5;
constexpr double waveLength = 12.0;
constexpr double waveHeight = 1.2;
constexpr double tiny = 1e-9;

double dot3(const Vector& a, const Vector& b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
Vector cross(const Vector& a, const Vector& b) { return {a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]}; }

double numberFrom(const Json& value, const char* what) {
  if (!value.is_number() || !std::isfinite(value.get<double>()) || std::abs(value.get<double>()) > 1e6) {
    throw std::invalid_argument(what);
  }
  return value.get<double>();
}

Flat flatFrom(const Json& value, const char* what) {
  if (!value.is_array() || value.size() != 2) {
    throw std::invalid_argument(what);
  }
  return {numberFrom(value[0], what), numberFrom(value[1], what)};
}

void refuseKeys(const Json& object, std::initializer_list<const char*> allowed, const char* what) {
  for (const auto& [key, value] : object.items()) {
    if (std::none_of(allowed.begin(), allowed.end(), [&](const char* one) { return key == one; })) {
      throw std::invalid_argument(std::string(what) + " has no " + key);
    }
  }
}

Json breakFrom(const Json& given) {
  if (!given.is_object()) {
    throw std::invalid_argument("a view break is {direction, from, to, style?, gap?}");
  }
  refuseKeys(given, {"direction", "from", "to", "style", "gap"}, "a view break");
  const Json direction = given.value("direction", Json());
  if (direction != "horizontal" && direction != "vertical") {
    throw std::invalid_argument("a view break is horizontal (it shortens the view across) or vertical");
  }
  const char* what = "the span of a view break is from and to, in millimetres of the view at full scale";
  if (!given.contains("from") || !given.contains("to")) {
    throw std::invalid_argument(what);
  }
  double from = numberFrom(given["from"], what);
  double to = numberFrom(given["to"], what);
  if (from > to) {
    std::swap(from, to);
  }
  if (to - from < 1e-6) {
    throw std::invalid_argument("a view break takes away a span: its from and to differ");
  }
  const Json style = given.value("style", Json("zigzag"));
  if (style != "zigzag" && style != "freehand") {
    throw std::invalid_argument("the style of a view break is zigzag or freehand");
  }
  const double gap = given.contains("gap") ? numberFrom(given["gap"], "the gap of a view break is a number") : defaultGap;
  if (gap < 1.0 || gap > 100.0) {
    throw std::invalid_argument("the gap of a view break is from 1 to 100 mm on the sheet");
  }
  return {{"direction", direction}, {"from", from}, {"to", to}, {"style", style}, {"gap", gap}};
}

// Whether two segments cross, touching at a shared end not counted.
bool crosses(const Flat& a, const Flat& b, const Flat& c, const Flat& d) {
  const auto side = [](const Flat& p, const Flat& q, const Flat& r) { return (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]); };
  const double d1 = side(c, d, a);
  const double d2 = side(c, d, b);
  const double d3 = side(a, b, c);
  const double d4 = side(a, b, d);
  return ((d1 > tiny && d2 < -tiny) || (d1 < -tiny && d2 > tiny)) && ((d3 > tiny && d4 < -tiny) || (d3 < -tiny && d4 > tiny));
}

Json breakOutFrom(const Json& given) {
  if (!given.is_object()) {
    throw std::invalid_argument("a break-out section is {boundary, spline?, depth, reversed?}");
  }
  refuseKeys(given, {"boundary", "spline", "depth", "reversed", "at", "sketch"}, "a break-out section");
  const bool ofSketch = given.contains("sketch");
  const Json& boundary = given.value("boundary", Json());
  if (!boundary.is_array() || boundary.size() < 3 || boundary.size() > (ofSketch ? mostSketchBoundaryPoints : mostBoundaryPoints)) {
    throw std::invalid_argument("the boundary of a break-out section is 3 to 64 points [x, y] in millimetres of its view at full scale");
  }
  Json out = {{"boundary", Json::array()}, {"spline", false}, {"reversed", false}};
  if (ofSketch) {
    const Json& ids = given["sketch"];
    if (!ids.is_array() || ids.empty() || ids.size() > mostBoundaryPoints ||
        !std::all_of(ids.begin(), ids.end(), [](const Json& id) { return id.is_number_unsigned(); }) || given.value("spline", false)) {
      throw std::invalid_argument("the sketch curves of a break-out section are 1 to 64 ids of curves of the sketch of its view, never a spline through points");
    }
    out["sketch"] = ids;
  }
  for (const Json& point : boundary) {
    out["boundary"].push_back(flatFrom(point, "a point of the boundary of a break-out section is [x, y] in millimetres"));
  }
  for (const char* key : {"spline", "reversed"}) {
    if (given.contains(key)) {
      if (!given[key].is_boolean()) {
        throw std::invalid_argument(std::string(key) + " is true or false");
      }
      out[key] = given[key];
    }
  }
  if (!given.contains("depth")) {
    throw std::invalid_argument("a break-out section needs its depth: a number, or a point of an edge {source, point}");
  }
  const Json& depth = given["depth"];
  if (depth.is_object()) {
    refuseKeys(depth, {"source", "point"}, "the depth of a break-out section");
    const std::string point = depth.value("point", "");
    if (!depth.contains("source") || (point != "center" && point != "start" && point != "end")) {
      throw std::invalid_argument("the depth of a break-out section is a number, or {source, point} with point center, start or end of an edge");
    }
    // An edge as drawingView.curves names it: {type, name, body}, or {occurrence, ref} around it.
    const Json& source = depth["source"];
    const bool through = source.is_object() && source.contains("occurrence");
    const Json& ref = through ? source.value("ref", Json()) : source;
    bool path = !through || source["occurrence"].is_array();
    if (through) {
      for (const Json& component : source["occurrence"]) {
        path = path && component.is_number_unsigned();
      }
    }
    if (!path || !ref.is_object() || ref.value("type", Json()) != "edge" || !ref.contains("name") || !ref["name"].is_string() || !ref.contains("body") ||
        !ref["body"].is_string()) {
      throw std::invalid_argument("the depth point of a break-out section is on an edge {type: edge, name, body}, seen through an occurrence or not");
    }
  } else {
    numberFrom(depth, "the depth of a break-out section is a number, or a point of an edge {source, point}");
  }
  out["depth"] = depth;
  if (given.contains("at")) {
    out["at"] = numberFrom(given["at"], "the depth a break-out section was last found at is a number");
  }
  const std::vector<Flat> polygon = boundaryOf(out);
  double area = 0.0;
  for (std::size_t k = 0; k < polygon.size(); ++k) {
    const Flat& a = polygon[k];
    const Flat& b = polygon[(k + 1) % polygon.size()];
    area += a[0] * b[1] - a[1] * b[0];
  }
  if (std::abs(area) / 2.0 < 1e-3) {
    throw std::invalid_argument("the boundary of a break-out section encloses no area");
  }
  for (std::size_t i = 0; i < polygon.size(); ++i) {
    for (std::size_t j = i + 1; j < polygon.size(); ++j) {
      if (crosses(polygon[i], polygon[(i + 1) % polygon.size()], polygon[j], polygon[(j + 1) % polygon.size()])) {
        throw std::invalid_argument("the boundary of a break-out section crosses itself");
      }
    }
  }
  return out;
}

// --- clipping at the break lines ----------------------------------------------------------------

bool insideBreak(const Flat& p, const std::vector<Break>& breaks) {
  return std::any_of(breaks.begin(), breaks.end(), [&](const Break& b) { return p[b.axis] > b.from + tiny && p[b.axis] < b.to - tiny; });
}

Flat conicAt(const Json& curve, double degrees) {
  const Flat c = curve.at("center").get<Flat>();
  const double t = degrees * radians;
  if (curve.at("type") == "circle") {
    const double r = curve.at("radius").get<double>();
    return {c[0] + r * std::cos(t), c[1] + r * std::sin(t)};
  }
  const double a = curve.at("majorRadius").get<double>();
  const double b = curve.at("minorRadius").get<double>();
  const double phi = curve.at("rotation").get<double>() * radians;
  return {c[0] + a * std::cos(t) * std::cos(phi) - b * std::sin(t) * std::sin(phi), c[1] + a * std::cos(t) * std::sin(phi) + b * std::sin(t) * std::cos(phi)};
}

// The parameters in (low, high) where a curve crosses a break line, sorted, with low and high.
std::vector<double> splitsOf(const std::vector<double>& crossings, double low, double high) {
  std::vector<double> at{low, high};
  for (const double t : crossings) {
    if (t > low + tiny && t < high - tiny) {
      at.push_back(t);
    }
  }
  std::sort(at.begin(), at.end());
  return at;
}

// The runs of [low, high] outside every break, from the splits and a point of the curve at a parameter.
std::vector<std::pair<double, double>> runsOutside(const std::vector<double>& splits, const std::function<Flat(double)>& at,
                                                    const std::vector<Break>& breaks) {
  std::vector<std::pair<double, double>> runs;
  for (std::size_t k = 1; k < splits.size(); ++k) {
    if (splits[k] - splits[k - 1] < tiny || insideBreak(at((splits[k - 1] + splits[k]) / 2.0), breaks)) {
      continue;
    }
    if (!runs.empty() && std::abs(runs.back().second - splits[k - 1]) < tiny) {
      runs.back().second = splits[k];
    } else {
      runs.emplace_back(splits[k - 1], splits[k]);
    }
  }
  return runs;
}

double polylineLength(const std::vector<Flat>& points) {
  double length = 0.0;
  for (std::size_t k = 1; k < points.size(); ++k) {
    length += std::hypot(points[k][0] - points[k - 1][0], points[k][1] - points[k - 1][1]);
  }
  return length;
}

// A piece of a curve moved by the breaks before it, as the point in its middle is.
void moveBy(Json& piece, const Flat& middle, const Frame& frame) {
  const Flat to = frame.shifted(middle);
  const Flat d{to[0] - middle[0], to[1] - middle[1]};
  const auto move = [&](Json& p) { p = Flat{p[0].get<double>() + d[0], p[1].get<double>() + d[1]}; };
  for (const char* key : {"start", "end", "center"}) {
    if (piece.contains(key)) {
      move(piece[key]);
    }
  }
  if (piece.contains("points")) {
    for (Json& p : piece["points"]) {
      move(p);
    }
  }
}

void breakCurve(const Json& curve, const Frame& frame, Json& into) {
  const std::vector<Break>& breaks = frame.breaks;
  const std::string type = curve.at("type").get<std::string>();
  if (type == "line") {
    const Flat a = curve.at("start").get<Flat>();
    const Flat b = curve.at("end").get<Flat>();
    const auto at = [&](double t) { return Flat{a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])}; };
    std::vector<double> crossings;
    for (const Break& one : breaks) {
      const double span = b[one.axis] - a[one.axis];
      if (std::abs(span) > tiny) {
        crossings.push_back((one.from - a[one.axis]) / span);
        crossings.push_back((one.to - a[one.axis]) / span);
      }
    }
    for (const auto& [t0, t1] : runsOutside(splitsOf(crossings, 0.0, 1.0), at, breaks)) {
      Json piece = curve;
      piece["start"] = at(t0);
      piece["end"] = at(t1);
      piece["length"] = std::hypot(b[0] - a[0], b[1] - a[1]) * (t1 - t0);
      moveBy(piece, at((t0 + t1) / 2.0), frame);
      into.push_back(std::move(piece));
    }
    return;
  }
  if (type == "circle" || type == "ellipse") {
    const double start = curve.at("startAngle").get<double>();
    const double end = curve.at("endAngle").get<double>();
    const Flat c = curve.at("center").get<Flat>();
    const bool circle = type == "circle";
    const double a = circle ? curve.at("radius").get<double>() : curve.at("majorRadius").get<double>();
    const double b = circle ? a : curve.at("minorRadius").get<double>();
    const double phi = circle ? 0.0 : curve.at("rotation").get<double>() * radians;
    const std::array<Flat, 2> u{Flat{std::cos(phi), std::sin(phi)}, Flat{-std::sin(phi), std::cos(phi)}};
    std::vector<double> crossings;
    for (const Break& one : breaks) {
      // The coordinate along the axis of the break is c + A cos t + B sin t = c + R cos(t - delta).
      const double ca = a * u[0][one.axis];
      const double cb = b * u[1][one.axis];
      const double r = std::hypot(ca, cb);
      if (r < tiny) {
        continue;
      }
      const double delta = std::atan2(cb, ca) / radians;
      for (const double level : {one.from, one.to}) {
        const double ratio = (level - c[one.axis]) / r;
        if (std::abs(ratio) > 1.0) {
          continue;
        }
        for (const double sign : {1.0, -1.0}) {
          double t = delta + sign * std::acos(ratio) / radians;
          t = start + std::fmod(std::fmod(t - start, 360.0) + 360.0, 360.0);
          crossings.push_back(t);
        }
      }
    }
    const auto at = [&](double t) { return conicAt(curve, t); };
    const auto runs = runsOutside(splitsOf(crossings, start, end), at, breaks);
    if (runs.size() == 1 && runs[0].first == start && runs[0].second == end) {
      Json piece = curve;
      moveBy(piece, at((start + end) / 2.0), frame);
      into.push_back(std::move(piece));
      return;
    }
    for (const auto& [t0, t1] : runs) {
      Json piece = curve;
      piece["startAngle"] = t0;
      piece["endAngle"] = t1;
      piece["start"] = at(t0);
      piece["end"] = at(t1);
      std::vector<Flat> samples;
      for (int k = 0; k <= 64; ++k) {
        samples.push_back(at(t0 + (t1 - t0) * k / 64.0));
      }
      piece["length"] = circle ? a * (t1 - t0) * radians : polylineLength(samples);
      moveBy(piece, at((t0 + t1) / 2.0), frame);
      into.push_back(std::move(piece));
    }
    return;
  }
  // A polyline: each of its segments cut, the runs outside the breaks kept.
  const std::vector<Flat> points = curve.at("points").get<std::vector<Flat>>();
  std::vector<Flat> run;
  const auto flush = [&] {
    if (run.size() >= 2) {
      Json piece = curve;
      piece["points"] = run;
      piece["start"] = run.front();
      piece["end"] = run.back();
      piece["length"] = polylineLength(run);
      // The middle of a segment: a point of the run may be a crossing on the line of a break.
      moveBy(piece, {(run[0][0] + run[1][0]) / 2.0, (run[0][1] + run[1][1]) / 2.0}, frame);
      into.push_back(std::move(piece));
    }
    run.clear();
  };
  for (std::size_t k = 1; k < points.size(); ++k) {
    const Flat a = points[k - 1];
    const Flat b = points[k];
    const auto at = [&](double t) { return Flat{a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])}; };
    std::vector<double> crossings;
    for (const Break& one : breaks) {
      const double span = b[one.axis] - a[one.axis];
      if (std::abs(span) > tiny) {
        crossings.push_back((one.from - a[one.axis]) / span);
        crossings.push_back((one.to - a[one.axis]) / span);
      }
    }
    const std::vector<double> splits = splitsOf(crossings, 0.0, 1.0);
    for (std::size_t s = 1; s < splits.size(); ++s) {
      if (insideBreak(at((splits[s - 1] + splits[s]) / 2.0), breaks)) {
        flush();
        continue;
      }
      if (run.empty()) {
        run.push_back(at(splits[s - 1]));
      }
      run.push_back(at(splits[s]));
    }
  }
  flush();
}

// The part of a closed loop on one side of a line across an axis (Sutherland-Hodgman). Where the
// loop leaves and comes back, the piece runs along the line, which the even-odd hatch and the area ignore.
std::vector<Flat> clipLoop(const std::vector<Flat>& loop, int axis, double level, bool below) {
  const auto in = [&](const Flat& p) { return below ? p[axis] <= level : p[axis] >= level; };
  std::vector<Flat> out;
  for (std::size_t k = 0; k < loop.size(); ++k) {
    const Flat& a = loop[k];
    const Flat& b = loop[(k + 1) % loop.size()];
    if (in(a)) {
      out.push_back(a);
    }
    if (in(a) != in(b)) {
      const double t = (level - a[axis]) / (b[axis] - a[axis]);
      Flat crossing{a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])};
      // Exactly on the line: a crossing a hair past it would be moved with the other side of the break.
      crossing[axis] = level;
      out.push_back(crossing);
    }
  }
  return out;
}

void sampleWave(std::vector<Flat>& points, const Flat& from, const Flat& to, const Flat& across, bool freehand) {
  const double length = std::hypot(to[0] - from[0], to[1] - from[1]);
  const Flat along{(to[0] - from[0]) / length, (to[1] - from[1]) / length};
  const auto at = [&](double s, double off) { return Flat{from[0] + s * along[0] + off * across[0], from[1] + s * along[1] + off * across[1]}; };
  if (freehand) {
    const int count = std::max(8, static_cast<int>(std::ceil(length)));
    for (int k = 0; k <= count; ++k) {
      const double s = length * k / count;
      points.push_back(at(s, waveHeight * std::sin(2.0 * std::numbers::pi * s / waveLength)));
    }
    return;
  }
  // ISO 128-2 type 01.1 with a zigzag, straight on each side of it.
  const double middle = length / 2.0;
  const double half = std::min(zigzagLength, length / 2.0) / 2.0;
  for (const auto& [s, off] : std::vector<std::pair<double, double>>{
           {0.0, 0.0}, {middle - half, 0.0}, {middle - half / 2.0, zigzagHeight}, {middle + half / 2.0, -zigzagHeight}, {middle + half, 0.0}, {length, 0.0}}) {
    points.push_back(at(s, off));
  }
}

}  // namespace

std::array<double, 2> Frame::shifted(const std::array<double, 2>& point) const {
  Flat out = point;
  for (int axis = 0; axis < 2; ++axis) {
    double offset = 0.0;
    for (const Break& one : breaks) {
      if (one.axis != axis) {
        continue;
      }
      const double gap = one.gap / scale;
      // The tolerance of `insideBreak`: a point on a break line, give or take, is on its side.
      if (point[axis] >= one.to - tiny) {
        offset += one.to - one.from - gap;
      } else if (point[axis] > one.from + tiny) {
        // Inside the span taken away: on the nearer side of the gap.
        out[axis] = one.from - offset + (point[axis] - one.from < one.to - point[axis] ? 0.0 : gap);
        offset = std::nan("");
        break;
      } else {
        break;
      }
    }
    if (!std::isnan(offset)) {
      out[axis] = point[axis] - offset;
    }
  }
  return out;
}

std::array<double, 2> Frame::unshifted(const std::array<double, 2>& point) const {
  Flat out = point;
  for (int axis = 0; axis < 2; ++axis) {
    double offset = 0.0;
    bool placed = false;
    for (const Break& one : breaks) {
      if (one.axis != axis) {
        continue;
      }
      const double gap = one.gap / scale;
      const double start = one.from - offset;
      if (point[axis] <= start) {
        break;
      }
      if (point[axis] < start + gap) {
        out[axis] = point[axis] - start < start + gap - point[axis] ? one.from : one.to;
        placed = true;
        break;
      }
      offset += one.to - one.from - gap;
    }
    if (!placed) {
      out[axis] = point[axis] + offset;
    }
  }
  return out;
}

std::array<double, 2> Frame::toSheet(const std::array<double, 2>& point) const {
  const Flat p = shifted(point);
  return {origin[0] + scale * p[0], origin[1] + scale * p[1]};
}

std::array<double, 2> Frame::fromSheet(const std::array<double, 2>& point) const {
  return unshifted({(point[0] - origin[0]) / scale, (point[1] - origin[1]) / scale});
}

void applyBreaks(Json& view, const Json& params) {
  if (params.contains("breaks")) {
    const Json& given = params["breaks"];
    if (!given.is_array() || given.size() > mostBreaks) {
      throw std::invalid_argument("the breaks of a view are a list of at most 16");
    }
    Json breaks = Json::array();
    for (const Json& one : given) {
      breaks.push_back(breakFrom(one));
    }
    std::sort(breaks.begin(), breaks.end(), [](const Json& a, const Json& b) {
      return a["direction"] != b["direction"] ? a["direction"] < b["direction"] : a["from"].get<double>() < b["from"].get<double>();
    });
    for (std::size_t k = 1; k < breaks.size(); ++k) {
      if (breaks[k]["direction"] == breaks[k - 1]["direction"] && breaks[k]["from"].get<double>() < breaks[k - 1]["to"].get<double>() + 1e-6) {
        throw std::invalid_argument("two view breaks of one direction do not overlap nor touch");
      }
    }
    if (breaks.empty()) {
      view.erase("breaks");
    } else {
      view["breaks"] = std::move(breaks);
    }
  }
  if (params.contains("propagateBreaks")) {
    if (!params["propagateBreaks"].is_boolean()) {
      throw std::invalid_argument("propagateBreaks is true or false");
    }
    if (params["propagateBreaks"].get<bool>()) {
      view.erase("propagateBreaks");
    } else {
      view["propagateBreaks"] = false;
    }
  }
  if (params.contains("breakOuts")) {
    const Json& given = params["breakOuts"];
    if (!given.is_array() || given.size() > mostBreakOuts) {
      throw std::invalid_argument("the break-out sections of a view are a list of at most 8");
    }
    Json breakOuts = Json::array();
    for (const Json& one : given) {
      breakOuts.push_back(breakOutFrom(one));
    }
    if (breakOuts.empty()) {
      view.erase("breakOuts");
    } else {
      view["breakOuts"] = std::move(breakOuts);
    }
  }
}

void breaksInto(Frame& frame, const Frame* parent, const Json* parentView, const Json& view) {
  std::vector<Break> breaks;
  const std::string type = view.at("type").get<std::string>();
  if (parent != nullptr && parentView != nullptr && parentView->value("propagateBreaks", true) && (type == "projected" || type == "section")) {
    for (const Break& one : parent->breaks) {
      const Vector& along = one.axis == 0 ? parent->axes.right : parent->axes.up;
      for (int axis = 0; axis < 2; ++axis) {
        const double d = dot3(along, axis == 0 ? frame.axes.right : frame.axes.up);
        if (alongSight(d)) {
          Break inherited = one;
          inherited.axis = axis;
          inherited.from = d > 0.0 ? one.from : -one.to;
          inherited.to = d > 0.0 ? one.to : -one.from;
          breaks.push_back(inherited);
        }
      }
    }
  }
  for (const Json& one : view.value("breaks", Json::array())) {
    breaks.push_back({one.at("direction") == "horizontal" ? 0 : 1, one.at("from").get<double>(), one.at("to").get<double>(), one.at("gap").get<double>(),
                      one.at("style") == "freehand"});
  }
  std::stable_sort(breaks.begin(), breaks.end(), [](const Break& a, const Break& b) { return a.axis != b.axis ? a.axis < b.axis : a.from < b.from; });
  frame.breaks.clear();
  for (const Break& one : breaks) {
    if (!frame.breaks.empty() && frame.breaks.back().axis == one.axis && one.from <= frame.breaks.back().to) {
      frame.breaks.back().to = std::max(frame.breaks.back().to, one.to);
      continue;
    }
    frame.breaks.push_back(one);
  }
}

Json breakProjection(const Json& projection, const Frame& frame) {
  if (frame.breaks.empty()) {
    return projection;
  }
  Json out = projection;
  for (auto& [category, curves] : out["curves"].items()) {
    Json kept = Json::array();
    for (const Json& curve : curves) {
      breakCurve(curve, frame, kept);
    }
    curves = std::move(kept);
  }
  if (out.contains("boundaries")) {
    Json kept = Json::array();
    for (const Json& boundary : out["boundaries"]) {
      breakCurve(boundary, frame, kept);
    }
    out["boundaries"] = std::move(kept);
  }
  if (out.contains("regions")) {
    Json regions = out["regions"];
    for (const Break& one : frame.breaks) {
      Json split = Json::array();
      for (const Json& region : regions) {
        for (const bool below : {true, false}) {
          Json loops = Json::array();
          for (const Json& loop : region.at("loops")) {
            const std::vector<Flat> clipped = clipLoop(loop.get<std::vector<Flat>>(), one.axis, below ? one.from : one.to, below);
            if (clipped.size() >= 3) {
              loops.push_back(clipped);
            } else if (loops.empty()) {
              break;
            }
          }
          if (!loops.empty()) {
            split.push_back({{"solid", region.at("solid")}, {"loops", std::move(loops)}});
          }
        }
      }
      regions = std::move(split);
    }
    for (Json& region : regions) {
      for (Json& loop : region["loops"]) {
        for (Json& p : loop) {
          p = frame.shifted(p.get<Flat>());
        }
      }
    }
    out["regions"] = std::move(regions);
  }
  if (out.contains("bounds") && out["bounds"]["min"].is_array()) {
    out["bounds"] = {{"min", frame.shifted(out["bounds"]["min"].get<Flat>())}, {"max", frame.shifted(out["bounds"]["max"].get<Flat>())}};
  }
  return out;
}

std::vector<std::array<double, 2>> boundaryOf(const Json& breakOut) {
  std::vector<Flat> corners = breakOut.at("boundary").get<std::vector<Flat>>();
  if (!breakOut.value("spline", false)) {
    return corners;
  }
  std::vector<Flat> samples;
  const std::size_t n = corners.size();
  for (std::size_t k = 0; k < n; ++k) {
    const Flat& p0 = corners[(k + n - 1) % n];
    const Flat& p1 = corners[k];
    const Flat& p2 = corners[(k + 1) % n];
    const Flat& p3 = corners[(k + 2) % n];
    for (int s = 0; s < splineSamples; ++s) {
      const double t = static_cast<double>(s) / splineSamples;
      const double t2 = t * t;
      const double t3 = t2 * t;
      Flat p{};
      for (int i = 0; i < 2; ++i) {
        p[i] = 0.5 * (2.0 * p1[i] + (-p0[i] + p2[i]) * t + (2.0 * p0[i] - 5.0 * p1[i] + 4.0 * p2[i] - p3[i]) * t2 + (-p0[i] + 3.0 * p1[i] - 3.0 * p2[i] + p3[i]) * t3);
      }
      samples.push_back(p);
    }
  }
  return samples;
}

Json boundaryRuns(const Json& breakOut, const std::function<std::vector<bool>(const std::vector<std::array<double, 2>>&)>& over) {
  const std::vector<Flat> corners = boundaryOf(breakOut);
  double perimeter = 0.0;
  for (std::size_t k = 0; k < corners.size(); ++k) {
    const Flat& a = corners[k];
    const Flat& b = corners[(k + 1) % corners.size()];
    perimeter += std::hypot(b[0] - a[0], b[1] - a[1]);
  }
  // Points 0.25 apart at most, 4000 at most, each corner kept; the transitions are then found by bisection.
  const double step = std::max(0.25, perimeter / 4000.0);
  std::vector<Flat> points;
  for (std::size_t k = 0; k < corners.size(); ++k) {
    const Flat& a = corners[k];
    const Flat& b = corners[(k + 1) % corners.size()];
    const int count = std::max(1, static_cast<int>(std::ceil(std::hypot(b[0] - a[0], b[1] - a[1]) / step)));
    for (int s = 0; s < count; ++s) {
      const double t = static_cast<double>(s) / count;
      points.push_back({a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])});
    }
  }
  const std::size_t n = points.size();
  const std::vector<bool> inside = over(points);
  Json runs = Json::array();
  const auto polyline = [](std::vector<Flat> run) {
    return Json{{"type", "polyline"}, {"points", run}, {"start", run.front()}, {"end", run.back()}, {"length", polylineLength(run)}, {"source", nullptr}};
  };
  std::size_t start = n;
  for (std::size_t k = 0; k < n; ++k) {
    if (inside[k] && !inside[(k + n - 1) % n]) {
      start = k;
      break;
    }
  }
  if (start == n) {
    if (n > 0 && inside[0]) {
      std::vector<Flat> closed = points;
      closed.push_back(points.front());
      runs.push_back(polyline(std::move(closed)));
    }
    return runs;
  }
  // The point where material starts or ends between two samples, by bisection.
  const auto edgeBetween = [&](const Flat& in, const Flat& out) {
    Flat a = in;
    Flat b = out;
    for (int iteration = 0; iteration < 12; ++iteration) {
      const Flat middle{(a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0};
      (over({middle})[0] ? a : b) = middle;
    }
    return a;
  };
  std::vector<Flat> run;
  for (std::size_t m = 0; m <= n; ++m) {
    const std::size_t k = (start + m) % n;
    const std::size_t previous = (k + n - 1) % n;
    if (inside[k] && (run.empty() && m < n)) {
      run.push_back(edgeBetween(points[k], points[previous]));
    }
    if (inside[k] && m < n) {
      run.push_back(points[k]);
    } else if (!run.empty()) {
      run.push_back(edgeBetween(points[previous], points[k]));
      runs.push_back(polyline(std::move(run)));
      run.clear();
    }
  }
  return runs;
}

kernel::BreakOutPrism prismOf(const Json& breakOut, const kernel::ViewAxes& axes, double depth) {
  const Vector toEye = cross(axes.right, axes.up);
  const bool reversed = breakOut.value("reversed", false);
  kernel::BreakOutPrism prism;
  prism.along = reversed ? Vector{-toEye[0], -toEye[1], -toEye[2]} : toEye;
  prism.from = reversed ? -depth : depth;
  for (const Flat& p : boundaryOf(breakOut)) {
    prism.boundary.push_back({p[0] * axes.right[0] + p[1] * axes.up[0], p[0] * axes.right[1] + p[1] * axes.up[1], p[0] * axes.right[2] + p[1] * axes.up[2]});
  }
  return prism;
}

std::uint32_t breakOutBehind(const Json& drawing, std::uint32_t id) {
  const Json* view = &viewOf(drawing, id);
  if (view->at("type") == "detail") {
    view = &viewOf(drawing, view->at("parent").get<std::uint32_t>());
  }
  return view->value("breakOuts", Json::array()).empty() ? 0 : view->at("id").get<std::uint32_t>();
}

std::vector<std::vector<Flat>> breakLinePieces(const Frame& frame, const Break& one, const Flat& low, const Flat& high) {
  const int other = 1 - one.axis;
  Flat at{};
  at[one.axis] = one.from;
  const double first = frame.toSheet(at)[one.axis];
  // Along the line, the gaps of the breaks across it are left empty.
  std::vector<std::pair<double, double>> pieces{{low[other] - breakOverhang, high[other] + breakOverhang}};
  for (const Break& across : frame.breaks) {
    if (across.axis != other) {
      continue;
    }
    Flat start{};
    start[other] = across.from;
    const double gapStart = frame.toSheet(start)[other];
    std::vector<std::pair<double, double>> kept;
    for (const auto& [a, b] : pieces) {
      if (a < gapStart) {
        kept.emplace_back(a, std::min(b, gapStart));
      }
      if (b > gapStart + across.gap) {
        kept.emplace_back(std::max(a, gapStart + across.gap), b);
      }
    }
    pieces = std::move(kept);
  }
  std::vector<std::vector<Flat>> lines;
  for (const auto& [a, b] : pieces) {
    if (b - a < 1e-6) {
      continue;
    }
    Flat from{};
    Flat to{};
    from[one.axis] = first;
    to[one.axis] = first;
    from[other] = a;
    to[other] = b;
    Flat across{};
    across[one.axis] = 1.0;
    lines.emplace_back();
    sampleWave(lines.back(), from, to, across, one.freehand);
  }
  return lines;
}

void breakItems(std::vector<display::Item>& items, const Frame& frame, const Json& laid, double thin) {
  const Flat low = laid.at("bounds").at("min").get<Flat>();
  const Flat high = laid.at("bounds").at("max").get<Flat>();
  for (const Break& one : frame.breaks) {
    const std::vector<std::vector<Flat>> lines = breakLinePieces(frame, one, low, high);
    for (const double shift : {0.0, one.gap}) {
      for (const std::vector<Flat>& line : lines) {
        display::Item item;
        item.kind = display::Item::Kind::Polyline;
        item.layer = display::Layer::Visible;
        item.width = thin;
        for (Flat p : line) {
          p[one.axis] += shift;
          item.points.push_back(p);
        }
        items.push_back(std::move(item));
      }
    }
  }
  // ISO 128-2 type 01.1, the freehand line of a break-out: the boundary as the user drew it, thin,
  // where it lies over material; already broken and clipped like the curves, at full scale.
  for (const Json& boundary : laid.value("boundaries", Json::array())) {
    display::Item item;
    item.kind = display::Item::Kind::Polyline;
    item.layer = display::Layer::Visible;
    item.width = thin;
    for (const Json& p : boundary.at("points")) {
      item.points.push_back({frame.origin[0] + frame.scale * p[0].get<double>(), frame.origin[1] + frame.scale * p[1].get<double>()});
    }
    items.push_back(std::move(item));
  }
}

}  // namespace model::drawing
