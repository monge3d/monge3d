// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <limits>
#include <numbers>
#include <optional>
#include <set>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

#include "drawing_annotations.hpp"
#include "drawing_sketch.hpp"
#include "drawing_model.hpp"

namespace model::drawing {

namespace {

using Point = std::array<double, 2>;

// ISO 129-1 and ISO 3098 as the study reads them, in millimetres of the sheet.
// Provisional: the inventory does not give the values of ISO standard.
constexpr double arrowLength = 3.0;
constexpr double arrowAngle = 30.0;
constexpr double extensionGap = 1.0;
constexpr double extensionOverhang = 2.0;
constexpr double textHeight = 3.5;
constexpr double textGap = 1.0;
constexpr int defaultPrecision = 2;
constexpr int defaultInchPrecision = 3;

int defaultPrecisionOf(const Frame& frame) { return frame.lengthUnit == 1.0 ? defaultPrecision : defaultInchPrecision; }
constexpr int largestPrecision = 6;
constexpr std::size_t longestText = 256;
constexpr double tiny = 1e-9;
// The sine of the angle under which two directions are taken to be parallel.
constexpr double angularTolerance = 1e-6;

constexpr std::array<const char*, 11> types{"horizontal", "vertical", "aligned", "perpendicular", "cylindrical", "diameter", "radius", "angular", "chamfer", "thickness", "arcLength"};
// Linear dimension Chain and Baseline methods, and its Ordinate dimension.
constexpr std::array<const char*, 3> setKinds{"chain", "baseline", "ordinate"};
constexpr std::size_t mostInSet = 64;
// Between the dimension lines of a baseline set (Dimension Set > Offset). ISO 129-1 asks for an
// even spacing without a value; provisional, as the other sizes.
constexpr double defaultSpacing = 7.0;
constexpr double smallestSpacing = 2.0;
constexpr double largestSpacing = 50.0;
// How far |cos| and |sin| of a chamfer line against its reference may differ: about 0.0006 degrees.
constexpr double chamferTolerance = 1e-5;
// Below this distance the normal of a thickness dimension is taken to meet the second curve where it starts.
constexpr double meeting = 1e-7;
// The arc symbol Monge3D draws above the value of an Arc Length dimension: its rise, and its gap above the text.
constexpr double arcSymbolRise = 0.3 * textHeight;
constexpr double arcSymbolGap = 0.6;

Point operator+(const Point& a, const Point& b) { return {a[0] + b[0], a[1] + b[1]}; }
Point operator-(const Point& a, const Point& b) { return {a[0] - b[0], a[1] - b[1]}; }
Point operator*(const Point& a, double s) { return {a[0] * s, a[1] * s}; }
double dot(const Point& a, const Point& b) { return a[0] * b[0] + a[1] * b[1]; }
double cross(const Point& a, const Point& b) { return a[0] * b[1] - a[1] * b[0]; }
double length(const Point& a) { return std::hypot(a[0], a[1]); }
Point unit(const Point& a) {
  const double l = length(a);
  return l < tiny ? Point{1.0, 0.0} : a * (1.0 / l);
}
double degrees(const Point& direction) { return std::atan2(direction[1], direction[0]) * 180.0 / std::numbers::pi; }

std::uint32_t idOf(const Json& value, const char* what) {
  if (!value.is_number_unsigned() || value.get<std::uint64_t>() == 0 || value.get<std::uint64_t>() > 0xffffffffULL) {
    throw std::invalid_argument(std::string(what) + " is a whole number above 0");
  }
  return value.get<std::uint32_t>();
}

Point pointFrom(const Json& value, const char* what) {
  if (!value.is_array() || value.size() != 2 || !value[0].is_number() || !value[1].is_number()) {
    throw std::invalid_argument(std::string(what) + " is [x, y]");
  }
  return {value[0].get<double>(), value[1].get<double>()};
}

void refuseOthers(const Json& params, std::initializer_list<const char*> allowed) {
  for (const auto& [key, value] : params.items()) {
    if (key != "doc" && std::none_of(allowed.begin(), allowed.end(), [&](const char* one) { return key == one; })) {
      throw std::invalid_argument("a dimension has no " + key);
    }
  }
}

// An edge or a face as `drawingView.curves` names them, seen through an occurrence or not.
bool namesEntity(const Json& source, const char* type) {
  if (!source.is_object()) {
    return false;
  }
  if (source.contains("occurrence")) {
    const Json& path = source["occurrence"];
    return path.is_array() && std::all_of(path.begin(), path.end(), [](const Json& id) { return id.is_number_unsigned(); }) &&
           source.size() == 2 && source.contains("ref") && namesEntity(source["ref"], type);
  }
  return source.value("type", "") == type && source.contains("name") && source["name"].is_string() && source.contains("body") &&
         source["body"].is_string();
}

}  // namespace

Json referencesFrom(const Json& value, bool kept, std::size_t most) {
  if (!value.is_array() || value.empty() || value.size() > most) {
    throw std::invalid_argument(most == 2 ? "the references of a dimension are one or two objects of the view"
                                          : "the references of a dimension set are 2 to " + std::to_string(most) + " objects of the view");
  }
  const char* side = kept ? "outward" : "near";
  for (const Json& reference : value) {
    if (!reference.is_object() || !reference.contains("source")) {
      throw std::invalid_argument("a reference of a dimension is {source, point, near}, source as drawingView.curves gives it");
    }
    const Json& source = reference["source"];
    const bool silhouette = source.is_object() && source.size() == 1 && source.contains("silhouette") && source["silhouette"].is_object() &&
                            source["silhouette"].size() == 1 && source["silhouette"].contains("face") && namesEntity(source["silhouette"]["face"], "face");
    if (!silhouette && !namesEntity(source, "edge")) {
      throw std::invalid_argument("a dimension references an edge or a silhouette as drawingView.curves names it");
    }
    for (const auto& [key, field] : reference.items()) {
      if (key != "source" && key != "point" && key != side) {
        throw std::invalid_argument("a reference of a dimension has no " + key);
      }
    }
    if (reference.contains(side)) {
      if (!silhouette) {
        throw std::invalid_argument("only a silhouette says which of its curves is meant");
      }
      const Json& at = reference[side];
      if (!at.is_array() || at.size() != (kept ? 3U : 2U) || !std::all_of(at.begin(), at.end(), [](const Json& c) { return c.is_number(); })) {
        throw std::invalid_argument(kept ? "the outward direction of a silhouette is [x, y, z]" : "the point a reference is near is [x, y] on the sheet");
      }
    }
    if (reference.contains("point") && reference["point"] != "start" && reference["point"] != "end" && reference["point"] != "center") {
      throw std::invalid_argument("the point of a reference is start, end or center");
    }
  }
  return value;
}

namespace {

int precisionFrom(const Json& value) {
  if (!value.is_number_integer() || value.get<std::int64_t>() < 0 || value.get<std::int64_t>() > largestPrecision) {
    throw std::invalid_argument("the precision of a dimension is a whole number of decimals from 0 to 6");
  }
  return value.get<int>();
}

std::string textFrom(const Json& value) {
  if (!value.is_string() || value.get<std::string>().empty() || value.get<std::string>().size() > longestText) {
    throw std::invalid_argument("the text of a dimension has 1 to 256 characters");
  }
  const auto& text = value.get_ref<const std::string&>();
  if (std::any_of(text.begin(), text.end(), [](char c) { return static_cast<unsigned char>(c) < 0x20 || c == 0x7f; })) {
    throw std::invalid_argument("the text of a dimension is one line without control characters");
  }
  return text;
}

Json toJson(const Primitive& primitive) {
  switch (primitive.kind) {
    case Primitive::Kind::Point:
      return {{"kind", "point"}, {"at", primitive.start}};
    case Primitive::Kind::Line:
      return {{"kind", "line"}, {"start", primitive.start}, {"end", primitive.end}};
    case Primitive::Kind::Circle:
      break;
  }
  return {{"kind", "circle"}, {"center", primitive.center}, {"radius", primitive.radius}, {"start", primitive.start},
          {"end", primitive.end}, {"full", primitive.full}};
}

Primitive fromJson(const Json& value) {
  Primitive primitive;
  const Json& kind = value.at("kind");
  if (kind == "point") {
    primitive.start = pointFrom(value.at("at"), "a point");
  } else if (kind == "line") {
    primitive.kind = Primitive::Kind::Line;
    primitive.start = pointFrom(value.at("start"), "a point");
    primitive.end = pointFrom(value.at("end"), "a point");
  } else if (kind == "circle") {
    primitive.kind = Primitive::Kind::Circle;
    primitive.center = pointFrom(value.at("center"), "a point");
    primitive.start = pointFrom(value.at("start"), "a point");
    primitive.end = pointFrom(value.at("end"), "a point");
    primitive.radius = value.at("radius").get<double>();
    primitive.full = value.at("full").get<bool>();
    if (!(primitive.radius > 0.0)) {
      throw std::invalid_argument("a circle has a radius above 0");
    }
  } else {
    throw std::invalid_argument("a primitive is a point, a line or a circle");
  }
  return primitive;
}

bool isLine(const Primitive& p) { return p.kind == Primitive::Kind::Line; }
Point direction(const Primitive& line) { return unit(line.end - line.start); }
bool parallel(const Primitive& a, const Primitive& b) { return std::abs(cross(direction(a), direction(b))) < angularTolerance; }

// What a reference stands for in a dimension between two points.
Point pointOf(const Primitive& p, const Point& cursor) {
  switch (p.kind) {
    case Primitive::Kind::Point:
      return p.start;
    case Primitive::Kind::Circle:
      return p.center;
    case Primitive::Kind::Line:
      break;
  }
  return length(p.start - cursor) <= length(p.end - cursor) ? p.start : p.end;
}

// A cursor above or below the two points makes a horizontal dimension,
// one to their left or right a vertical one, anywhere else one along them.
std::string byCursor(const Point& a, const Point& b, const Point& cursor) {
  const bool withinX = cursor[0] >= std::min(a[0], b[0]) && cursor[0] <= std::max(a[0], b[0]);
  const bool withinY = cursor[1] >= std::min(a[1], b[1]) && cursor[1] <= std::max(a[1], b[1]);
  if (withinX && !withinY) {
    return "horizontal";
  }
  if (withinY && !withinX) {
    return "vertical";
  }
  return "aligned";
}

// Rapid Dimension, measurement method Inferred.
std::string inferred(const std::vector<Primitive>& refs, const Point& cursor) {
  if (refs.size() == 1) {
    const Primitive& p = refs[0];
    if (p.kind == Primitive::Kind::Circle) {
      return p.full ? "diameter" : "radius";
    }
    if (p.kind == Primitive::Kind::Point) {
      throw std::invalid_argument("a dimension of a point needs a second object");
    }
    const Point d = direction(p);
    if (std::abs(d[1]) < angularTolerance) {
      return "horizontal";
    }
    if (std::abs(d[0]) < angularTolerance) {
      return "vertical";
    }
    return byCursor(p.start, p.end, cursor);
  }
  const Primitive& a = refs[0];
  const Primitive& b = refs[1];
  if (isLine(a) && isLine(b)) {
    if (!parallel(a, b)) {
      return "angular";
    }
    const Point d = direction(a);
    return std::abs(d[0]) < angularTolerance ? "horizontal" : std::abs(d[1]) < angularTolerance ? "vertical" : "perpendicular";
  }
  if (isLine(a) || isLine(b)) {
    return "perpendicular";
  }
  return byCursor(pointOf(a, cursor), pointOf(b, cursor), cursor);
}

double toSegment(const Point& p, const Primitive& line) {
  const Point d = line.end - line.start;
  const double l2 = dot(d, d);
  const double t = l2 < tiny ? 0.0 : std::clamp(dot(p - line.start, d) / l2, 0.0, 1.0);
  return length(p - (line.start + d * t));
}

// The angle from `from` to `to`, counterclockwise, in [0, 2 pi).
double ccw(double from, double to) { return std::fmod(to - from + 4.0 * std::numbers::pi, 2.0 * std::numbers::pi); }
double angleAbout(const Point& center, const Point& p) { return std::atan2(p[1] - center[1], p[0] - center[0]); }
Point onUnit(double angle) { return {std::cos(angle), std::sin(angle)}; }

// Thickness dimension: from the point of the first curve nearest `at`, along the normal of that curve there, to where
// the normal meets the second curve, extended, nearest. Between concentric arcs it is the difference of their radii.
// Throws when the normal misses the second curve, which leaves a dimension already made retained.
std::pair<Point, Point> thicknessPoints(const std::vector<Primitive>& refs, const Point& at) {
  const Primitive& first = refs.at(0);
  const Primitive& second = refs.at(1);
  Point p;
  Point n;
  if (isLine(first)) {
    const Point d = first.end - first.start;
    const double l2 = dot(d, d);
    p = first.start + d * (l2 < tiny ? 0.0 : std::clamp(dot(at - first.start, d) / l2, 0.0, 1.0));
    n = Point{-direction(first)[1], direction(first)[0]};
  } else {
    double angle = length(at - first.center) < tiny ? angleAbout(first.center, first.start) : angleAbout(first.center, at);
    if (!first.full) {
      // Picked off an arc, the point measured from is the nearer end of the arc.
      const double a0 = angleAbout(first.center, first.start);
      const double sweep = ccw(a0, angleAbout(first.center, first.end));
      const double from = ccw(a0, angle);
      if (from > sweep) {
        angle = from - sweep < 2.0 * std::numbers::pi - from ? a0 + sweep : a0;
      }
    }
    n = onUnit(angle);
    p = first.center + n * first.radius;
  }
  // The normal of a circle, run inward past its centre, crosses the circle again at -2r: no point beyond that is
  // on the other side of the wall measured.
  const double farthest = isLine(first) ? -std::numeric_limits<double>::infinity() : -2.0 * first.radius + meeting;
  std::vector<double> roots;
  if (isLine(second)) {
    const Point d = direction(second);
    const double across = cross(n, d);
    if (std::abs(across) < angularTolerance) {
      throw std::invalid_argument("the normal of the first curve of a thickness dimension runs along the second");
    }
    roots.push_back(cross(second.start - p, d) / across);
  } else {
    const Point q = p - second.center;
    const double b = dot(q, n);
    const double disc = b * b - (dot(q, q) - second.radius * second.radius);
    // A normal tangent to the circle meets it once, which rounding may put a hair outside.
    if (disc < -meeting * std::max(1.0, second.radius)) {
      throw std::invalid_argument("the normal of the first curve of a thickness dimension misses the second");
    }
    const double root = std::sqrt(std::max(0.0, disc));
    roots = {-b - root, -b + root};
  }
  std::optional<double> t;
  for (const double one : roots) {
    if (std::abs(one) >= meeting && one > farthest && (!t || std::abs(one) < std::abs(*t))) {
      t = one;
    }
  }
  if (!t) {
    throw std::invalid_argument("the normal of the first curve of a thickness dimension meets the second only where the curves meet or across the first");
  }
  return {p, p + n * *t};
}

// Of the two lines of a chamfer dimension, picked in either order, the chamfer: the one with an end
// on the other line (the faces it joins), else the shorter.
std::size_t chamferIndex(const std::vector<Primitive>& refs) {
  if (refs.size() < 2 || !isLine(refs[0]) || !isLine(refs[1])) {
    return 0;
  }
  constexpr double touching = 1e-6;
  const auto endOn = [&](const Primitive& a, const Primitive& b) { return toSegment(a.start, b) < touching || toSegment(a.end, b) < touching; };
  const bool first = endOn(refs[0], refs[1]);
  if (first != endOn(refs[1], refs[0])) {
    return first ? 0 : 1;
  }
  return length(refs[1].end - refs[1].start) < length(refs[0].end - refs[0].start) ? 1 : 0;
}

void requireFits(const std::string& type, const std::vector<Primitive>& refs) {
  if (std::find(types.begin(), types.end(), type) == types.end()) {
    throw std::invalid_argument(
        "the type of a dimension is inferred, horizontal, vertical, aligned, perpendicular, cylindrical, diameter, radius, angular, chamfer, thickness or arcLength");
  }
  if (type == "arcLength") {
    if (refs.size() != 1 || refs[0].kind != Primitive::Kind::Circle || refs[0].full) {
      throw std::invalid_argument("an arc length dimension is on one arc seen along its axis");
    }
  } else if (type == "thickness") {
    if (refs.size() != 2 || refs[0].kind == Primitive::Kind::Point || refs[1].kind == Primitive::Kind::Point) {
      throw std::invalid_argument("a thickness dimension is between two curves: lines, circles or arcs");
    }
  } else if (type == "diameter" || type == "radius") {
    if (refs.size() != 1 || refs[0].kind != Primitive::Kind::Circle) {
      throw std::invalid_argument("a " + type + " dimension is on one circle or arc seen along its axis");
    }
  } else if (type == "angular") {
    if (refs.size() != 2 || !isLine(refs[0]) || !isLine(refs[1]) || parallel(refs[0], refs[1])) {
      throw std::invalid_argument("an angular dimension is between two lines that are not parallel");
    }
  } else if (type == "chamfer") {
    if (!isLine(refs[0]) || (refs.size() == 2 && !isLine(refs[1]))) {
      throw std::invalid_argument("a chamfer dimension is on the line of a chamfer, with an optional reference line");
    }
    // Chamfer dimension is for 45 degree chamfers only.
    const Point d = direction(refs[chamferIndex(refs)]);
    const Point r = refs.size() == 2 ? direction(refs[1 - chamferIndex(refs)]) : Point{1.0, 0.0};
    if (std::abs(std::abs(dot(d, r)) - std::abs(cross(d, r))) > chamferTolerance) {
      throw std::invalid_argument(refs.size() == 2 ? "a chamfer dimension is on a chamfer at 45 degrees to its reference line"
                                                   : "a chamfer dimension is on a chamfer at 45 degrees to the axes of the view");
    }
  } else if (type == "perpendicular") {
    if (refs.size() != 2 || (!isLine(refs[0]) && !isLine(refs[1]))) {
      throw std::invalid_argument("a perpendicular dimension is between a line and another object");
    }
  } else if (refs.size() == 1 && !isLine(refs[0])) {
    throw std::invalid_argument("a " + type + " dimension is on a line or between two objects");
  }
}

bool isSet(const Json& dimension) { return dimension.contains("set"); }
// The types made by a command of their own, each measuring what no other type does.
bool ownCommand(const Json& type) { return type == "chamfer" || type == "thickness" || type == "arcLength"; }

std::string setFrom(const Json& value) {
  if (!value.is_string() || std::none_of(setKinds.begin(), setKinds.end(), [&](const char* one) { return value == one; })) {
    throw std::invalid_argument("a dimension set is chain, baseline or ordinate");
  }
  return value.get<std::string>();
}

double spacingFrom(const Json& value) {
  if (!value.is_number() || !(value.get<double>() >= smallestSpacing && value.get<double>() <= largestSpacing)) {
    throw std::invalid_argument("the spacing of a baseline set is from 2 to 50 mm");
  }
  return value.get<double>();
}

// A point named twice would make a member of zero, or two members measuring the same thing.
void requireDistinct(const Json& references) {
  for (std::size_t a = 0; a < references.size(); ++a) {
    for (std::size_t b = a + 1; b < references.size(); ++b) {
      if (references[a] == references[b]) {
        throw std::invalid_argument("a set takes each point once");
      }
    }
  }
}

// From each object to the next, from the first to each other, or each object of an ordinate set, its origin first.
std::size_t membersOf(const std::string& set, std::size_t references) { return set == "ordinate" ? references : references - 1; }

void requireFits(const Json& dimension, const std::vector<Primitive>& refs) {
  const std::string type = dimension.at("type").get<std::string>();
  if (!isSet(dimension)) {
    requireFits(type, refs);
    return;
  }
  const std::string set = dimension["set"].get<std::string>();
  if (type != "horizontal" && type != "vertical") {
    throw std::invalid_argument("a " + set + " set is horizontal or vertical");
  }
  if (refs.size() < 2) {
    throw std::invalid_argument("a " + set + " set has two objects or more");
  }
  if (std::any_of(refs.begin(), refs.end(), isLine)) {
    throw std::invalid_argument("each object of a " + set + " set is a point: an end or a centre");
  }
}

std::string formatted(double value, int precision) {
  std::array<char, 64> buffer{};
  std::snprintf(buffer.data(), buffer.size(), "%.*f", precision, value);
  std::string text = buffer.data();
  if (text.find('.') != std::string::npos) {
    text.erase(text.find_last_not_of('0') + 1);
    if (text.back() == '.') {
      text.pop_back();
    }
  }
  return text == "-0" ? "0" : text;
}

Primitive onSheet(Primitive p, const Frame& frame) {
  const auto place = [&](const Point& at) { return Point{frame.origin[0] + frame.scale * at[0], frame.origin[1] + frame.scale * at[1]}; };
  p.start = place(p.start);
  p.end = place(p.end);
  p.center = place(p.center);
  p.radius *= frame.scale;
  return p;
}

// Where a view's breaks draw a primitive: each of its points moved as the breaks move it.
Primitive brokenOnSheet(Primitive p, const Frame& frame) {
  p.start = frame.toSheet(p.start);
  p.end = frame.toSheet(p.end);
  p.center = frame.toSheet(p.center);
  p.radius *= frame.scale;
  return p;
}

Json segment(const Point& a, const Point& b) { return {{"start", a}, {"end", b}}; }
Json arrow(const Point& tip, const Point& towards) { return {{"tip", tip}, {"direction", towards}}; }

// The direction of text along `along`, readable from below or from the right (ISO 129-1, method 1).
Point readable(Point along) {
  if (along[0] < -tiny || (std::abs(along[0]) <= tiny && along[1] < 0.0)) {
    along = along * -1.0;
  }
  return along;
}

void placeText(Json& laid, const Point& anchor, const Point& along) {
  const Point d = readable(unit(along));
  const Point up{-d[1], d[0]};
  laid["textPosition"] = anchor + up * textGap;
  laid["textAngle"] = degrees(d);
}

// An extension line from a point of the part to the dimension line, which it passes.
void extension(Json& lines, const Point& from, const Point& to) {
  const Point v = to - from;
  const double l = length(v);
  if (l > extensionGap) {
    const Point d = v * (1.0 / l);
    lines.push_back(segment(from + d * extensionGap, to + d * extensionOverhang));
  }
}

// Arrows at `d1` and `d2` on a dimension line along `u`, inside when they fit, the line run to the text at the cursor.
void alongDimensionLine(Json& laid, const Point& d1, const Point& d2, const Point& u, const Point& cursor, double scale) {
  const double a1 = dot(d1, u);
  const double a2 = dot(d2, u);
  const Point low = a1 <= a2 ? d1 : d2;
  const Point high = a1 <= a2 ? d2 : d1;
  const double span = std::abs(a2 - a1);
  const bool inside = span >= 2.0 * arrowLength;
  laid["arrows"].push_back(arrow(low, inside ? u * -1.0 : u));
  laid["arrows"].push_back(arrow(high, inside ? u : u * -1.0));
  const double margin = inside ? 0.0 : 2.0 * arrowLength;
  const double along = dot(cursor, u);
  const double from = std::min(dot(low, u) - margin, along);
  const double to = std::max(dot(high, u) + margin, along);
  laid["dimensionLine"] = segment(low + u * (from - dot(low, u)), low + u * (to - dot(low, u)));
  laid["value"] = span / scale;
  placeText(laid, low + u * (along - dot(low, u)), u);
}

// Arc Length dimension: a dimension arc concentric with the arc, at the cursor's distance from its centre, and
// extension lines from the ends of the arc perpendicular to its chord. Past a half turn lines square to the chord
// would run across the part, so they are radial there.
void laidArcLength(Json& laid, const Primitive& arc, const Point& cursor, double scale) {
  const Point c = arc.center;
  const double r = arc.radius;
  const double a0 = angleAbout(c, arc.start);
  const double sweep = ccw(a0, angleAbout(c, arc.end));
  const Point w = onUnit(a0 + sweep / 2.0);
  const double reach = std::max(length(cursor - c), r + 2.0 * extensionGap);
  const bool radial = sweep > std::numbers::pi;
  std::array<Point, 2> feet{};
  for (std::size_t k = 0; k < 2; ++k) {
    const Point q = (k == 0 ? arc.start : arc.end) - c;
    if (radial) {
      feet.at(k) = c + unit(q) * reach;
    } else {
      const double b = dot(q, w);
      const double t = -b + std::sqrt(std::max(0.0, b * b - dot(q, q) + reach * reach));
      feet.at(k) = c + q + w * t;
    }
    extension(laid["extensionLines"], c + q, feet.at(k));
  }
  double b0 = radial ? a0 : angleAbout(c, feet[0]);
  double span = radial ? sweep : ccw(b0, angleAbout(c, feet[1]));
  const bool inside = reach * span >= 2.0 * arrowLength;
  const Point s0 = onUnit(b0);
  const Point s1 = onUnit(b0 + span);
  const double k = inside ? 1.0 : -1.0;
  laid["arrows"].push_back(arrow(feet[0], Point{s0[1], -s0[0]} * k));
  laid["arrows"].push_back(arrow(feet[1], Point{-s1[1], s1[0]} * k));
  if (!inside) {
    const double margin = 2.0 * arrowLength / reach;
    b0 -= margin;
    span += 2.0 * margin;
  }
  laid["dimensionArc"] = {{"center", c}, {"radius", reach}, {"startAngle", b0 * 180.0 / std::numbers::pi}, {"endAngle", (b0 + span) * 180.0 / std::numbers::pi}};
  laid["value"] = r * sweep / scale;
  // The text and the arc symbol over it stand outside the dimension arc, whichever way the text reads.
  const Point d = readable(Point{-w[1], w[0]});
  const Point up{-d[1], d[0]};
  const double out = dot(up, w) >= 0.0 ? textGap : textGap + textHeight + arcSymbolGap + arcSymbolRise;
  laid["textPosition"] = c + w * (reach + out);
  laid["textAngle"] = degrees(d);
}

// The arc symbol of an arc length dimension, above its text and as wide as it.
void addArcSymbol(Json& laid, const std::string& text) {
  const double chord = std::max(display::advanceOf(laid.value("text", text), textHeight), textHeight);
  const double angle = laid.at("textAngle").get<double>() * std::numbers::pi / 180.0;
  const Point up{-std::sin(angle), std::cos(angle)};
  const Point peak = pointFrom(laid.at("textPosition"), "a point") + up * (textHeight + arcSymbolGap + arcSymbolRise);
  const double radius = (chord * chord / 4.0 + arcSymbolRise * arcSymbolRise) / (2.0 * arcSymbolRise);
  const double half = std::asin(std::min(1.0, chord / 2.0 / radius)) * 180.0 / std::numbers::pi;
  const double middle = degrees(up);
  laid["symbolArc"] = {{"center", peak - up * radius}, {"radius", radius}, {"startAngle", middle - half}, {"endAngle", middle + half}};
}

// The geometry of a dimension on the sheet, and its value in model units. A thickness dimension is given the two points it
// measures between.
Json laidOut(const std::string& type, const std::vector<Primitive>& refs, const Point& cursor, double scale) {
  Json laid = {{"extensionLines", Json::array()}, {"arrows", Json::array()}};
  if (type == "arcLength") {
    laidArcLength(laid, refs[0], cursor, scale);
    return laid;
  }
  if (type == "thickness") {
    alongDimensionLine(laid, refs[0].start, refs[1].start, unit(refs[1].start - refs[0].start), cursor, scale);
    return laid;
  }
  if (type == "diameter" || type == "radius") {
    const Primitive& circle = refs[0];
    const Point c = circle.center;
    const double r = circle.radius;
    const Point w = unit(cursor - c);
    const double reach = std::max(r, length(cursor - c));
    const Point tip = c + w * r;
    laid["arrows"].push_back(arrow(tip, w));
    if (type == "diameter") {
      laid["arrows"].push_back(arrow(c - w * r, w * -1.0));
      laid["dimensionLine"] = segment(c - w * r, c + w * reach);
    } else {
      laid["dimensionLine"] = segment(c, c + w * reach);
    }
    laid["value"] = (type == "diameter" ? 2.0 * r : r) / scale;
    placeText(laid, c + w * reach, w);
    return laid;
  }
  if (type == "angular") {
    const Primitive& a = refs[0];
    const Primitive& b = refs[1];
    const Point da = direction(a);
    const Point db = direction(b);
    const Point o = a.start + da * (cross(b.start - a.start, db) / cross(da, db));
    const Point t = cursor - o;
    // The sector between the lines that holds the cursor.
    Point sa = da;
    Point sb = db;
    for (const double ka : {1.0, -1.0}) {
      for (const double kb : {1.0, -1.0}) {
        const Point ua = da * ka;
        const Point ub = db * kb;
        const double side = cross(ua, ub);
        if (cross(ua, t) * side >= 0.0 && cross(t, ub) * side >= 0.0 && dot(ua + ub, t) >= 0.0) {
          sa = ua;
          sb = ub;
        }
      }
    }
    const double radius = std::max(length(t), arrowLength);
    const double angle = std::acos(std::clamp(dot(sa, sb), -1.0, 1.0)) * 180.0 / std::numbers::pi;
    const Point first = cross(sa, sb) > 0.0 ? sa : sb;
    const Point second = cross(sa, sb) > 0.0 ? sb : sa;
    const double start = degrees(first);
    laid["dimensionArc"] = {{"center", o}, {"radius", radius}, {"startAngle", start}, {"endAngle", start + angle}};
    laid["arrows"].push_back(arrow(o + first * radius, Point{first[1], -first[0]}));
    laid["arrows"].push_back(arrow(o + second * radius, Point{-second[1], second[0]}));
    for (const auto& [line, side] : {std::pair{&a, sa}, std::pair{&b, sb}}) {
      const double p = dot(line->start - o, side);
      const double q = dot(line->end - o, side);
      const double far = std::max(p, q);
      const double near = std::min(p, q);
      if (radius > far + extensionGap) {
        extension(laid["extensionLines"], o + side * far, o + side * radius);
      } else if (radius < near - extensionGap) {
        extension(laid["extensionLines"], o + side * near, o + side * radius);
      }
    }
    laid["value"] = angle;
    const Point w = unit(t);
    placeText(laid, o + w * radius, Point{-w[1], w[0]});
    return laid;
  }
  // Cylindrical: the diameter of a cylinder seen side on, square to a silhouette picked, else from point to point.
  const std::string linear =
      type != "cylindrical" ? type : refs.size() == 2 && (isLine(refs[0]) || isLine(refs[1])) ? "perpendicular" : "aligned";
  Point p1;
  Point p2;
  Point u{1.0, 0.0};
  if (refs.size() == 1) {
    p1 = refs[0].start;
    p2 = refs[0].end;
  } else if (linear == "perpendicular") {
    const std::size_t base = isLine(refs[0]) ? 0 : 1;
    p1 = pointOf(refs[base], cursor);
    p2 = pointOf(refs[1 - base], cursor);
    const Point d = direction(refs[base]);
    u = {-d[1], d[0]};
  } else {
    p1 = pointOf(refs[0], cursor);
    p2 = pointOf(refs[1], cursor);
  }
  if (linear == "horizontal") {
    u = {1.0, 0.0};
  } else if (linear == "vertical") {
    u = {0.0, 1.0};
  } else if (linear == "aligned") {
    if (length(p2 - p1) < tiny) {
      throw std::invalid_argument("the two points of an aligned dimension coincide");
    }
    u = unit(p2 - p1);
  } else if (refs.size() == 1) {
    throw std::invalid_argument("a perpendicular dimension is between a line and another object");
  }
  const Point n{-u[1], u[0]};
  const Point d1 = p1 + n * dot(cursor - p1, n);
  const Point d2 = p2 + n * dot(cursor - p2, n);
  extension(laid["extensionLines"], p1, d1);
  extension(laid["extensionLines"], p2, d2);
  alongDimensionLine(laid, d1, d2, u, cursor, scale);
  return laid;
}

std::vector<Primitive> resolved(Json& references, std::uint32_t view, const Resolver& resolve) {
  std::vector<Primitive> refs;
  for (Json& reference : references) {
    refs.push_back(resolve(view, reference));
  }
  return refs;
}

std::vector<Primitive> kept(const Json& dimension) {
  std::vector<Primitive> refs;
  for (const Json& primitive : dimension.at("measured")) {
    refs.push_back(fromJson(primitive));
  }
  return refs;
}

Json measuredOf(const std::vector<Primitive>& refs) {
  Json measured = Json::array();
  for (const Primitive& primitive : refs) {
    measured.push_back(toJson(primitive));
  }
  return measured;
}

// The dimension laid on its sheet from primitives of its view.
Json present(const Json& drawing, const Json& dimension, const std::vector<Primitive>& refs, bool upToDate) {
  const Frame frame = frameOf(drawing, dimension.at("view").get<std::uint32_t>());
  std::vector<Primitive> placed;
  placed.reserve(refs.size());
  for (const Primitive& primitive : refs) {
    placed.push_back(brokenOnSheet(primitive, frame));
  }
  const Point position = pointFrom(dimension.at("position"), "the position of a dimension");
  const Point cursor = frame.toSheet(position);
  const std::string type = dimension.at("type").get<std::string>();
  Json laid;
  if (type == "thickness") {
    // Measured in the view, unbroken, and drawn between where the breaks put its two points.
    const auto [from, to] = thicknessPoints(refs, pointFrom(dimension.at("at"), "the point of a thickness dimension"));
    Primitive a;
    a.start = frame.toSheet(from);
    Primitive b;
    b.start = frame.toSheet(to);
    laid = laidOut(type, {a, b}, cursor, frame.scale);
    laid["value"] = length(to - from);
  } else if (type == "arcLength") {
    // An arc a break runs across is drawn whole, moved as the break moves its centre.
    Primitive arc = onSheet(refs[0], frame);
    const Point shift = frame.toSheet(refs[0].center) - arc.center;
    arc.center = arc.center + shift;
    arc.start = arc.start + shift;
    arc.end = arc.end + shift;
    laid = laidOut(type, {arc}, cursor, frame.scale);
  } else {
    laid = laidOut(type, placed, cursor, frame.scale);
  }
  if (!frame.breaks.empty() && type != "thickness" && type != "arcLength") {
    // Across a break the dimension is drawn where the break puts its ends, and reads what the model measures.
    std::vector<Primitive> whole;
    whole.reserve(refs.size());
    for (const Primitive& primitive : refs) {
      whole.push_back(onSheet(primitive, frame));
    }
    laid["value"] = laidOut(type, whole, {frame.origin[0] + frame.scale * position[0], frame.origin[1] + frame.scale * position[1]}, frame.scale)["value"];
  }
  const int precision = dimension.contains("precision") ? dimension["precision"].get<int>() : type == "angular" ? defaultPrecision : defaultPrecisionOf(frame);
  const double shownValue = type == "angular" ? laid["value"].get<double>() : laid["value"].get<double>() / frame.lengthUnit;
  const std::string number = formatted(shownValue, precision);
  // ISO 129-1: the symbol before the value.
  const std::string text = type == "diameter" || type == "cylindrical" ? "Ø" + number : type == "radius" ? "R" + number : type == "angular" ? number + "°" : number;
  layDimensionText(laid, dimension, dimension.contains("text") ? dimension["text"].get<std::string>() : text, type == "angular" ? 1.0 : frame.lengthUnit,
                   type == "angular" ? "none" : frame.dual);
  if (type == "arcLength") {
    addArcSymbol(laid, text);
  }
  laid["measuredText"] = text;
  laid["state"] = upToDate ? "upToDate" : "retained";
  laid["type"] = type;
  laid["view"] = dimension["view"];
  laid["sheet"] = frame.sheet;
  laid["position"] = cursor;
  laid["references"] = dimension["references"];
  laid["textHeight"] = textHeight;
  if (dimension.contains("id")) {
    laid["id"] = dimension["id"];
  }
  return laid;
}

// The text, state and identity of one laid out member of a set, or of a chamfer dimension.
Json finished(Json laid, const Json& dimension, const Frame& frame, Json references, const std::string& measured, const std::string& shown, bool upToDate,
              const Point& position) {
  layDimensionText(laid, dimension, shown, frame.lengthUnit, frame.dual);
  laid["measuredText"] = measured;
  laid["state"] = upToDate ? "upToDate" : "retained";
  laid["type"] = dimension["type"];
  laid["view"] = dimension["view"];
  laid["sheet"] = frame.sheet;
  laid["position"] = position;
  laid["references"] = std::move(references);
  laid["textHeight"] = textHeight;
  if (dimension.contains("id")) {
    laid["id"] = dimension["id"];
  }
  return laid;
}

int precisionOf(const Json& dimension, const Frame& frame) { return dimension.contains("precision") ? dimension["precision"].get<int>() : defaultPrecisionOf(frame); }

// A leader from the middle of the chamfer line to the text, which sits on a shoulder as long as it (ISO 129-1, 45 degree chamfers).
Json presentChamfer(const Json& drawing, const Json& dimension, const std::vector<Primitive>& refs, bool upToDate) {
  const Frame frame = frameOf(drawing, dimension.at("view").get<std::uint32_t>());
  const Primitive drawn = brokenOnSheet(refs[chamferIndex(refs)], frame);
  const Primitive whole = onSheet(refs[chamferIndex(refs)], frame);
  const double value = length(whole.end - whole.start) / std::numbers::sqrt2 / frame.scale;
  const std::string measured = formatted(value / frame.lengthUnit, precisionOf(dimension, frame)) + " × 45°";
  const std::string shown = dimension.contains("text") ? dimension["text"].get<std::string>() : measured;
  const double width = display::advanceOf(shown, textHeight);
  const Point cursor = frame.toSheet(pointFrom(dimension.at("position"), "a position"));
  const Point tip = (drawn.start + drawn.end) * 0.5;
  const double side = cursor[0] >= tip[0] ? 1.0 : -1.0;
  Json laid = {{"extensionLines", Json::array({segment(cursor, cursor + Point{side * (width + 2.0 * textGap), 0.0})})},
               {"arrows", Json::array({arrow(tip, unit(tip - cursor))})},
               {"dimensionLine", segment(cursor, tip)},
               {"textPosition", cursor + Point{side * (textGap + width / 2.0), textGap}},
               {"textAngle", 0.0},
               {"value", value}};
  return finished(std::move(laid), dimension, frame, dimension["references"], measured, shown, upToDate, cursor);
}

// The members of a chain, baseline or ordinate set, each drawn as a dimension of its own. A member is
// retained when one of the objects it measures is no longer found (`found`).
std::vector<Json> presentSet(const Json& drawing, const Json& dimension, const std::vector<Primitive>& refs, const std::vector<bool>& found) {
  const Frame frame = frameOf(drawing, dimension.at("view").get<std::uint32_t>());
  const std::string type = dimension.at("type").get<std::string>();
  const std::string set = dimension.at("set").get<std::string>();
  const int precision = precisionOf(dimension, frame);
  const Point u = type == "horizontal" ? Point{1.0, 0.0} : Point{0.0, 1.0};
  const Point n{-u[1], u[0]};
  const Point cursor = frame.toSheet(pointFrom(dimension.at("position"), "a position"));
  // Each object where the breaks draw it, and where it is on the unbroken view, which the values are read from.
  std::vector<Point> at;
  std::vector<Point> whole;
  for (const Primitive& primitive : refs) {
    at.push_back(pointOf(brokenOnSheet(primitive, frame), cursor));
    whole.push_back(pointOf(onSheet(primitive, frame), cursor));
  }
  const auto valueOf = [&](std::size_t from, std::size_t to) { return dot(whole[to] - whole[from], u) / frame.scale; };
  const Json texts = dimension.value("texts", Json::object());
  const std::size_t count = membersOf(set, refs.size());
  std::vector<Json> members;
  const auto add = [&](Json laid, std::size_t member, const std::vector<std::size_t>& uses, const std::string& measured, const Point& position) {
    Json references = Json::array();
    bool upToDate = true;
    for (const std::size_t use : uses) {
      references.push_back(dimension["references"][use]);
      upToDate = upToDate && found[use];
    }
    const std::string key = std::to_string(member);
    const std::string shown = texts.contains(key) ? texts[key].get<std::string>() : measured;
    laid["set"] = set;
    laid["member"] = member;
    members.push_back(finished(std::move(laid), dimension, frame, std::move(references), measured, shown, upToDate, position));
  };
  if (set == "ordinate") {
    const double margin = dot(cursor, n);
    for (std::size_t k = 0; k < count; ++k) {
      const Point p = at[k];
      const Point foot = p + n * (margin - dot(p, n));
      const double value = k == 0 ? 0.0 : valueOf(0, k);
      const std::string measured = formatted(value / frame.lengthUnit, precision);
      const std::string key = std::to_string(k);
      const double width = display::advanceOf(texts.contains(key) ? texts[key].get<std::string>() : measured, textHeight);
      const Point d = length(foot - p) > tiny ? unit(foot - p) : n;
      // ISO 129-1: the value along the extension line, past the margin, the origin marked 0.
      Json laid = {{"extensionLines", Json::array()}, {"arrows", Json::array()}, {"value", value}};
      const Point end = foot + d * (width + 2.0 * textGap);
      if (length(end - p) > extensionGap) {
        laid["extensionLines"].push_back(segment(p + d * extensionGap, end));
      }
      placeText(laid, foot + d * (textGap + width / 2.0), d);
      add(std::move(laid), k, k == 0 ? std::vector<std::size_t>{0} : std::vector<std::size_t>{0, k}, measured, foot);
    }
    return members;
  }
  const double offset = dot(cursor, n);
  // A baseline set stacks its members away from the base object, the shortest nearest, an even spacing apart.
  const double away = dot(cursor - at[0], n) >= 0.0 ? 1.0 : -1.0;
  const double spacing = dimension.value("spacing", defaultSpacing);
  std::vector<std::size_t> order(count);
  std::iota(order.begin(), order.end(), std::size_t{0});
  std::stable_sort(order.begin(), order.end(), [&](std::size_t a, std::size_t b) { return std::abs(valueOf(0, a + 1)) < std::abs(valueOf(0, b + 1)); });
  std::vector<std::size_t> level(count, 0);
  for (std::size_t rank = 0; rank < count; ++rank) {
    level[order[rank]] = rank;
  }
  for (std::size_t k = 0; k < count; ++k) {
    const std::size_t from = set == "chain" ? k : 0;
    const std::size_t to = k + 1;
    const double line = set == "chain" ? offset : offset + away * spacing * static_cast<double>(level[k]);
    const Point position = u * ((dot(at[from], u) + dot(at[to], u)) / 2.0) + n * line;
    Primitive a;
    a.start = at[from];
    Primitive b;
    b.start = at[to];
    Json laid = laidOut(type, {a, b}, position, frame.scale);
    const double value = std::abs(valueOf(from, to));
    laid["value"] = value;
    add(std::move(laid), k, {from, to}, formatted(value / frame.lengthUnit, precision), position);
  }
  return members;
}

std::vector<Json> presentMembers(const Json& drawing, const Json& dimension, const std::vector<Primitive>& refs, const std::vector<bool>& found) {
  if (isSet(dimension)) {
    return presentSet(drawing, dimension, refs, found);
  }
  const bool upToDate = std::all_of(found.begin(), found.end(), [](bool one) { return one; });
  if (dimension.at("type") == "chamfer") {
    return {presentChamfer(drawing, dimension, refs, upToDate)};
  }
  return {present(drawing, dimension, refs, upToDate)};
}

Json style() {
  return {{"arrowLength", arrowLength}, {"arrowAngle", arrowAngle}, {"extensionGap", extensionGap},
          {"extensionOverhang", extensionOverhang}, {"textHeight", textHeight}, {"textGap", textGap}};
}

// A dimension made from `params` and the primitives its references stand for now.
Json made(const Json& drawing, const Json& params, const Resolver& resolve, std::vector<Primitive>& refs) {
  refuseOthers(params, {"view", "references", "position", "type", "text", "precision", "tolerance", "before", "after", "dual", "set", "spacing", "at"});
  const std::uint32_t view = idOf(params.contains("view") ? params["view"] : Json(), "the view of a dimension");
  const Frame frame = frameOf(drawing, view);
  const std::string set = params.contains("set") ? setFrom(params["set"]) : "";
  if (!set.empty()) {
    for (const char* key : {"text", "tolerance", "before", "after"}) {
      if (params.contains(key)) {
        throw std::invalid_argument("a dimension set has no " + std::string(key) + " of its own: the text of a member is changed with its member");
      }
    }
    if (params.value("type", Json("inferred")) == "inferred") {
      throw std::invalid_argument("a " + set + " set is horizontal or vertical");
    }
  }
  if (params.contains("spacing") && set != "baseline") {
    throw std::invalid_argument("only a baseline set has a spacing");
  }
  if (params.value("type", Json()) == "chamfer" && (params.contains("tolerance") || params.contains("before") || params.contains("after"))) {
    throw std::invalid_argument("a chamfer dimension has no tolerance or appended text");
  }
  Json dimension = {{"view", view},
                    {"references", referencesFrom(params.contains("references") ? params["references"] : Json(), false, set.empty() ? 2 : mostInSet)}};
  if (!set.empty()) {
    dimension["set"] = set;
    requireDistinct(dimension["references"]);
  }
  if (params.contains("spacing")) {
    dimension["spacing"] = spacingFrom(params["spacing"]);
  }
  if (!params.contains("position")) {
    throw std::invalid_argument("a dimension needs the position of its text on the sheet");
  }
  const Point at = pointFrom(params["position"], "the position of a dimension, in millimetres of the sheet,");
  const Point position = frame.fromSheet(at);
  dimension["position"] = position;
  for (Json& reference : dimension["references"]) {
    if (reference.contains("near")) {
      const Point near = pointFrom(reference["near"], "a point");
      reference["near"] = frame.fromSheet(near);
    }
  }
  // The resolver keeps, in place of `near`, which side of its face a silhouette is on.
  refs = resolved(dimension["references"], view, resolve);
  const Json type = params.value("type", Json("inferred"));
  if (!type.is_string()) {
    throw std::invalid_argument("the type of a dimension is a string");
  }
  dimension["type"] = type == "inferred" ? inferred(refs, position) : type.get<std::string>();
  requireFits(dimension, refs);
  if (dimension["type"] == "thickness") {
    // Where the first curve was picked: the point it is measured from.
    dimension["at"] = params.contains("at") ? frame.fromSheet(pointFrom(params["at"], "the point of a thickness dimension, in millimetres of the sheet,")) : position;
  } else if (params.contains("at")) {
    throw std::invalid_argument("only a thickness dimension has a point to measure from");
  }
  if (params.contains("text")) {
    dimension["text"] = textFrom(params["text"]);
  }
  if (params.contains("precision")) {
    dimension["precision"] = precisionFrom(params["precision"]);
  }
  for (const char* key : {"before", "after"}) {
    if (params.contains(key)) {
      dimension[key] = appendedFrom(params[key]);
    }
  }
  if (params.contains("dual")) {
    dimension["dual"] = dualFrom(params["dual"]);
  }
  dimension["measured"] = measuredOf(refs);
  const Json laid = presentMembers(drawing, dimension, refs, std::vector<bool>(refs.size(), true)).front();
  if (params.contains("tolerance")) {
    dimension["tolerance"] = toleranceFrom(params["tolerance"], laid.at("value").get<double>(), dimension["type"].get<std::string>(), true);
  }
  return dimension;
}

std::string memoryKey(const Json& dimension) { return Json{dimension.at("view"), dimension.at("references")}.dump(); }

// What a retained dimension is drawn from: what it measured when last laid out in this session, else what the drawing keeps.
std::vector<Primitive> recalled(const Json& dimension, const Memory& memory) {
  const auto found = memory.find(memoryKey(dimension));
  if (found != memory.end()) {
    std::vector<Primitive> refs;
    bool fits = true;
    try {
      for (const Json& primitive : found->second) {
        refs.push_back(fromJson(primitive));
      }
      requireFits(dimension, refs);
    } catch (const kernel::GeometryFault&) {
      throw;
    } catch (const std::exception&) {
      fits = false;
    }
    if (fits) {
      return refs;
    }
  }
  return kept(dimension);
}

// What the references of a dimension stand for now. A plain dimension is found whole or retained
// whole; each object of a set is found or recalled on its own, so that only the members measuring
// a lost one are retained. `fit` checks a plain dimension against its type.
std::vector<Primitive> measuredNow(const Json& dimension, const Resolver& resolve, const Memory& memory, bool fit, std::vector<bool>& found) {
  const std::uint32_t view = dimension.at("view").get<std::uint32_t>();
  Json references = dimension.at("references");
  std::vector<Primitive> refs;
  if (!isSet(dimension)) {
    // Whatever stops a dimension from being measured, the model or the geometry library, leaves it retained.
    try {
      refs = resolved(references, view, resolve);
      if (fit) {
        requireFits(dimension, refs);
      }
      // A thickness dimension keeps its type through any update, so its normal is checked whatever is asked.
      if (dimension.at("type") == "thickness") {
        thicknessPoints(refs, pointFrom(dimension.at("at"), "a point"));
      }
      found.assign(refs.size(), true);
      return refs;
    } catch (const kernel::GeometryFault&) {
      throw;
    } catch (const std::exception&) {
      refs = recalled(dimension, memory);
      found.assign(refs.size(), false);
      return refs;
    }
  }
  const std::vector<Primitive> before = recalled(dimension, memory);
  found.clear();
  for (std::size_t index = 0; index < references.size(); ++index) {
    bool ok = true;
    try {
      const Primitive primitive = resolve(view, references[index]);
      ok = !isLine(primitive);
      if (ok) {
        refs.push_back(primitive);
      }
    } catch (const kernel::GeometryFault&) {
      throw;
    } catch (const std::exception&) {
      ok = false;
    }
    if (!ok) {
      refs.push_back(before.at(index));
    }
    found.push_back(ok);
  }
  return refs;
}

Json* findDimension(Json& drawing, std::uint32_t id) {
  if (drawing.contains("dimensions")) {
    for (Json& dimension : drawing["dimensions"]) {
      if (dimension.at("id") == id) {
        return &dimension;
      }
    }
  }
  throw std::invalid_argument("the drawing has no dimension " + std::to_string(id));
}

}  // namespace

Json addDimension(Json drawing, const Json& params, const Resolver& resolve, std::uint32_t& id) {
  if (params.contains("id")) {
    throw std::invalid_argument("a new dimension takes the next id");
  }
  std::vector<Primitive> refs;
  Json dimension = made(drawing, params, resolve, refs);
  id = drawing.value("nextDimension", 1U);
  dimension["id"] = id;
  if (!drawing.contains("dimensions")) {
    drawing["dimensions"] = Json::array();
  }
  drawing["dimensions"].push_back(std::move(dimension));
  drawing["nextDimension"] = id + 1;
  return drawing;
}

Json updateDimension(Json drawing, const Json& params, const Resolver& resolve, const Memory& memory) {
  refuseOthers(params, {"id", "position", "type", "text", "precision", "tolerance", "before", "after", "dual", "member", "set", "spacing"});
  const std::uint32_t id = idOf(params.at("id"), "a dimension");
  Json original = drawing;
  Json& dimension = *findDimension(drawing, id);
  const Json before = dimension;
  const std::uint32_t view = dimension.at("view").get<std::uint32_t>();
  const Frame frame = frameOf(drawing, view);
  std::vector<bool> found;
  const std::vector<Primitive> refs = measuredNow(dimension, resolve, memory, !params.contains("type"), found);
  const bool upToDate = std::all_of(found.begin(), found.end(), [](bool one) { return one; });
  const bool set = isSet(dimension);
  if (set) {
    for (const char* key : {"tolerance", "before", "after"}) {
      if (params.contains(key)) {
        throw std::invalid_argument("a dimension set has no " + std::string(key) + " of its own");
      }
    }
    if (params.contains("text") && !params.contains("member")) {
      throw std::invalid_argument("the text of a member of a set is changed with its member");
    }
  } else if (params.contains("member") || params.contains("set") || params.contains("spacing")) {
    throw std::invalid_argument("dimension " + std::to_string(id) + " is not a set");
  } else if (dimension["type"] == "chamfer" && (params.contains("tolerance") || params.contains("before") || params.contains("after"))) {
    throw std::invalid_argument("a chamfer dimension has no tolerance or appended text");
  }
  std::size_t member = 0;
  if (params.contains("member")) {
    const Json& asked = params["member"];
    if (!asked.is_number_unsigned() || asked.get<std::uint64_t>() >= membersOf(dimension["set"].get<std::string>(), refs.size())) {
      throw std::invalid_argument("dimension " + std::to_string(id) + " has no member " + asked.dump());
    }
    if (!params.contains("text") && !params.contains("position")) {
      throw std::invalid_argument("a member of a set changes its text or its position");
    }
    member = asked.get<std::size_t>();
  }
  if (params.contains("set")) {
    const std::string kind = setFrom(params["set"]);
    if (kind == "ordinate" || dimension["set"] == "ordinate") {
      throw std::invalid_argument("only a chain set and a baseline set turn into one another");
    }
    // Member 0 measures from the first object to the second in both; the others measure something else once converted.
    if (dimension["set"] != kind && dimension.contains("texts")) {
      Json texts = Json::object();
      if (dimension["texts"].contains("0")) {
        texts["0"] = dimension["texts"]["0"];
      }
      dimension["texts"] = texts;
      if (texts.empty()) {
        dimension.erase("texts");
      }
    }
    dimension["set"] = kind;
    if (kind != "baseline") {
      dimension.erase("spacing");
    }
  }
  if (params.contains("type") && params["type"] != dimension["type"] && (ownCommand(params["type"]) || ownCommand(dimension["type"]))) {
    throw std::invalid_argument("a chamfer, thickness or arc length dimension keeps its type, and no other dimension becomes one");
  }
  if (params.contains("spacing")) {
    if (dimension["set"] != "baseline") {
      throw std::invalid_argument("only a baseline set has a spacing");
    }
    if (params["spacing"].is_null()) {
      dimension.erase("spacing");
    } else {
      dimension["spacing"] = spacingFrom(params["spacing"]);
    }
  }
  if (params.contains("position")) {
    Point at = pointFrom(params["position"], "the position of a dimension, in millimetres of the sheet,");
    if (params.contains("member")) {
      // A member is dragged by its own text: the set moves across its dimension lines by as much, wherever that member
      // is stacked; along them nothing is stored, the texts being centred between their points.
      const Json laid = presentMembers(drawing, before, refs, found).at(member);
      const Point n = before.at("type") == "horizontal" ? Point{0.0, 1.0} : Point{-1.0, 0.0};
      const Point old = frame.toSheet(pointFrom(before.at("position"), "a position"));
      at = old + n * dot(at - pointFrom(laid.at("position"), "a position"), n);
      if (before.at("set") == "baseline") {
        // Stacked away from the base point: the first line stays on the side it was, else the stack would turn over.
        const Point base = pointOf(brokenOnSheet(refs[0], frame), old);
        const double side = dot(old - base, n) >= 0.0 ? 1.0 : -1.0;
        const double now = dot(at - base, n);
        if (now * side < extensionGap) {
          at = at + n * (side * extensionGap - now);
        }
      }
    }
    dimension["position"] = frame.fromSheet(at);
  }
  if (set && params.contains("text")) {
    Json texts = dimension.value("texts", Json::object());
    if (params["text"].is_null()) {
      texts.erase(std::to_string(member));
    } else {
      texts[std::to_string(member)] = textFrom(params["text"]);
    }
    if (texts.empty()) {
      dimension.erase("texts");
    } else {
      dimension["texts"] = texts;
    }
  }
  if (params.contains("type")) {
    if (!params["type"].is_string()) {
      throw std::invalid_argument("the type of a dimension is a string");
    }
    dimension["type"] = params["type"] == "inferred" ? inferred(refs, pointFrom(dimension["position"], "a position")) : params["type"].get<std::string>();
    requireFits(dimension, refs);
  }
  for (const auto& [key, parse] : {std::pair{"text", 0}, std::pair{"precision", 1}, std::pair{"before", 2}, std::pair{"after", 2}}) {
    if (!params.contains(key) || (set && parse == 0)) {
      continue;
    }
    if (params[key].is_null()) {
      dimension.erase(key);
    } else {
      dimension[key] = parse == 0 ? Json(textFrom(params[key])) : parse == 1 ? Json(precisionFrom(params[key])) : Json(appendedFrom(params[key]));
    }
  }
  if (params.contains("dual")) {
    if (params["dual"].is_null()) {
      dimension.erase("dual");
    } else {
      dimension["dual"] = dualFrom(params["dual"]);
    }
  }
  if (params.contains("tolerance")) {
    if (params["tolerance"].is_null()) {
      dimension.erase("tolerance");
    } else {
      dimension["tolerance"] = toleranceFrom(params["tolerance"], present(drawing, dimension, refs, upToDate).at("value").get<double>(),
                                             dimension["type"].get<std::string>(), true);
    }
  } else if (params.contains("type") && dimension.contains("tolerance")) {
    // A tolerance kept through a change of type must fit the new one: no fit on a radius.
    dimension["tolerance"] = toleranceFrom(dimension["tolerance"], present(drawing, dimension, refs, upToDate).at("value").get<double>(),
                                           dimension["type"].get<std::string>(), true);
  }
  Json was = before;
  Json is = dimension;
  was.erase("measured");
  is.erase("measured");
  // What it measures is not what the user changes: alone, it makes no step.
  if (was == is) {
    return original;
  }
  dimension["measured"] = measuredOf(refs);
  presentMembers(drawing, dimension, refs, found);
  return drawing;
}

Json reassociateDimension(Json drawing, const Json& params, const Resolver& resolve) {
  refuseOthers(params, {"id", "references"});
  const std::uint32_t id = idOf(params.contains("id") ? params["id"] : Json(), "a dimension");
  Json& dimension = *findDimension(drawing, id);
  const std::uint32_t view = dimension.at("view").get<std::uint32_t>();
  const Frame frame = frameOf(drawing, view);
  const Json& stored = dimension.at("references");
  const Json given = params.contains("references") ? params["references"] : Json();
  if (!given.is_array() || given.size() != stored.size()) {
    throw std::invalid_argument("the references of a reassociation are as many as the dimension has, null for each one kept");
  }
  if (std::all_of(given.begin(), given.end(), [](const Json& one) { return one.is_null(); })) {
    throw std::invalid_argument("a reassociation picks a new object for at least one reference");
  }
  const bool set = isSet(dimension);
  Json next = stored;
  std::vector<Primitive> refs;
  for (std::size_t index = 0; index < given.size(); ++index) {
    const std::string which = "reference " + std::to_string(index + 1);
    if (!given[index].is_null()) {
      next[index] = referencesFrom(Json::array({given[index]}), false, 2)[0];
      if (next[index].contains("near")) {
        next[index]["near"] = frame.fromSheet(pointFrom(next[index]["near"], "a point"));
      }
    }
    try {
      // The resolver keeps, in place of `near`, which side of its face a silhouette is on.
      refs.push_back(resolve(view, next[index]));
    } catch (const kernel::GeometryFault&) {
      throw;
    } catch (const std::exception& error) {
      throw std::invalid_argument(given[index].is_null() ? which + " is still lost: pick a new object for it" : which + ": " + error.what());
    }
    if (set && isLine(refs.back())) {
      throw std::invalid_argument(which + ": a dimension set measures points, an end or a centre, not a line");
    }
  }
  if (set) {
    requireDistinct(next);
  }
  Json changed = dimension;
  changed["references"] = next;
  // The type is kept: an object it cannot measure is refused, not the type changed.
  requireFits(changed, refs);
  if (changed.at("type") == "thickness") {
    thicknessPoints(refs, pointFrom(changed.at("at"), "a point"));
  }
  changed["measured"] = measuredOf(refs);
  presentMembers(drawing, changed, refs, std::vector<bool>(refs.size(), true));
  dimension = std::move(changed);
  return drawing;
}

Json removeDimension(Json drawing, std::uint32_t id) {
  findDimension(drawing, id);
  Json& dimensions = drawing["dimensions"];
  dimensions.erase(std::remove_if(dimensions.begin(), dimensions.end(), [&](const Json& one) { return one["id"] == id; }), dimensions.end());
  return dropOrphanAnnotations(std::move(drawing));
}

Json dropOrphanDimensions(Json drawing) {
  drawing = dropOrphanSketches(std::move(drawing));
  if (!drawing.contains("dimensions")) {
    return dropOrphanAnnotations(std::move(drawing));
  }
  std::set<std::uint32_t> views;
  for (const Json& view : drawing.at("views")) {
    views.insert(view.at("id").get<std::uint32_t>());
  }
  Json& dimensions = drawing["dimensions"];
  dimensions.erase(std::remove_if(dimensions.begin(), dimensions.end(), [&](const Json& one) { return !views.contains(one["view"].get<std::uint32_t>()); }),
                   dimensions.end());
  return dropOrphanAnnotations(std::move(drawing));
}

Json inferDimension(const Json& drawing, const Json& params, const Resolver& resolve) {
  std::vector<Primitive> refs;
  const Json dimension = made(drawing, params, resolve, refs);
  std::vector<Json> members = presentMembers(drawing, dimension, refs, std::vector<bool>(refs.size(), true));
  Json laid = members.front();
  if (isSet(dimension)) {
    laid["members"] = members;
  }
  laid["style"] = style();
  return laid;
}

Json layDimensions(const Json& drawing, const Json& params, const Resolver& resolve, Memory& memory) {
  for (const auto& [key, value] : params.items()) {
    if (key != "doc" && key != "sheet") {
      throw std::invalid_argument("drawingDimension.list has no " + key);
    }
  }
  // 0 for every sheet: ids start at 1.
  std::uint32_t sheet = 0;
  if (params.contains("sheet")) {
    sheet = idOf(params["sheet"], "a sheet");
    if (std::none_of(drawing.at("sheets").begin(), drawing["sheets"].end(), [&](const Json& one) { return one["id"] == sheet; })) {
      throw std::invalid_argument("the drawing has no sheet " + std::to_string(sheet));
    }
  }
  Json laid = Json::array();
  if (!drawing.contains("dimensions")) {
    return {{"dimensions", laid}, {"style", style()}};
  }
  for (const Json& dimension : drawing["dimensions"]) {
    const std::uint32_t view = dimension.at("view").get<std::uint32_t>();
    if (sheet != 0 && frameOf(drawing, view).sheet != sheet) {
      continue;
    }
    std::vector<bool> found;
    const std::vector<Primitive> refs = measuredNow(dimension, resolve, memory, true, found);
    for (Json& member : presentMembers(drawing, dimension, refs, found)) {
      laid.push_back(std::move(member));
    }
    // A set keeps what each lost object last stood for beside what the others stand for now.
    if (isSet(dimension) || std::all_of(found.begin(), found.end(), [](bool one) { return one; })) {
      memory[memoryKey(dimension)] = measuredOf(refs);
    }
  }
  return {{"dimensions", laid}, {"style", style()}};
}

void checkDimensions(const Json& drawing) {
  if (!drawing.contains("dimensions") && !drawing.contains("nextDimension")) {
    return;
  }
  const std::uint32_t next = idOf(drawing.at("nextDimension"), "a dimension");
  std::set<std::uint32_t> seen;
  for (const Json& dimension : drawing.at("dimensions")) {
    const std::uint32_t id = idOf(dimension.at("id"), "a dimension");
    if (!seen.insert(id).second || id >= next) {
      throw std::invalid_argument("the ids of the dimensions of the drawing are not unique");
    }
    for (const auto& [key, value] : dimension.items()) {
      if (key != "id" && key != "view" && key != "references" && key != "position" && key != "type" && key != "text" && key != "precision" &&
          key != "measured" && key != "tolerance" && key != "before" && key != "after" && key != "set" && key != "spacing" && key != "texts" &&
          key != "at") {
        throw std::invalid_argument("a dimension has no " + key);
      }
    }
    frameOf(drawing, idOf(dimension.at("view"), "a view"));
    const bool set = isSet(dimension);
    if (set) {
      setFrom(dimension["set"]);
      if (dimension.contains("text") || dimension.contains("tolerance") || dimension.contains("before") || dimension.contains("after")) {
        throw std::invalid_argument("a dimension set has no text, tolerance or appended text of its own");
      }
    }
    if (dimension.contains("spacing")) {
      spacingFrom(dimension["spacing"]);
      if (dimension.value("set", "") != "baseline") {
        throw std::invalid_argument("only a baseline set has a spacing");
      }
    }
    referencesFrom(dimension.at("references"), true, set ? mostInSet : 2);
    if (dimension.contains("texts")) {
      const Json& texts = dimension["texts"];
      if (!set || !texts.is_object() || texts.empty()) {
        throw std::invalid_argument("the texts of a dimension are those of the members of a set");
      }
      for (const auto& [key, text] : texts.items()) {
        textFrom(text);
        if (key != std::to_string(std::strtoul(key.c_str(), nullptr, 10)) ||
            std::strtoul(key.c_str(), nullptr, 10) >= membersOf(dimension["set"].get<std::string>(), dimension["references"].size())) {
          throw std::invalid_argument("a set has no member " + key);
        }
      }
    }
    pointFrom(dimension.at("position"), "a position");
    if ((dimension["type"] == "thickness") != dimension.contains("at")) {
      throw std::invalid_argument("a thickness dimension, and only it, keeps the point it is measured from");
    }
    if (dimension.contains("at")) {
      pointFrom(dimension["at"], "the point of a thickness dimension");
    }
    if (dimension.contains("text")) {
      textFrom(dimension["text"]);
    }
    if (dimension.contains("precision")) {
      precisionFrom(dimension["precision"]);
    }
    const std::vector<Primitive> refs = kept(dimension);
    if (refs.size() != dimension["references"].size()) {
      throw std::invalid_argument("a dimension keeps what each of its references measured");
    }
    requireFits(dimension, refs);
    if (set) {
      requireDistinct(dimension["references"]);
    }
    if (dimension["type"] == "chamfer" && (dimension.contains("tolerance") || dimension.contains("before") || dimension.contains("after"))) {
      throw std::invalid_argument("a chamfer dimension has no tolerance or appended text");
    }
    for (const char* key : {"before", "after"}) {
      if (dimension.contains(key)) {
        appendedFrom(dimension[key]);
      }
    }
    const Json laid = presentMembers(drawing, dimension, refs, std::vector<bool>(refs.size(), false)).front();
    if (dimension.contains("tolerance") &&
        toleranceFrom(dimension["tolerance"], laid.at("value").get<double>(), dimension["type"].get<std::string>(), false) != dimension["tolerance"]) {
      throw std::invalid_argument("a tolerance of a dimension is not in the form toleranceFrom gives");
    }
  }
}

Json layOnPlane(const std::string& type, const std::vector<Primitive>& refs, const std::array<double, 2>& cursor, const Json& dimension,
                const std::string& symbol) {
  Json laid = laidOut(type, refs, cursor, 1.0);
  const int precision = dimension.contains("precision") ? precisionFrom(dimension["precision"]) : defaultPrecision;
  const std::string text = symbol + formatted(laid.at("value").get<double>(), precision) + (type == "angular" ? "°" : "");
  layDimensionText(laid, dimension, text);
  if (type == "arcLength") {
    addArcSymbol(laid, text);
  }
  laid["measuredText"] = text;
  laid["type"] = type;
  laid["position"] = cursor;
  laid["textHeight"] = textHeight;
  laid["style"] = style();
  return laid;
}

Json layChamferOnPlane(const Primitive& chamfer, const std::array<double, 2>& cursor, const Json& dimension) {
  const int precision = dimension.contains("precision") ? precisionFrom(dimension["precision"]) : defaultPrecision;
  const double value = length(chamfer.end - chamfer.start) / std::numbers::sqrt2;
  const std::string text = formatted(value, precision) + " × 45°";
  const double width = display::advanceOf(text, textHeight);
  const Point tip = (chamfer.start + chamfer.end) * 0.5;
  const double side = cursor[0] >= tip[0] ? 1.0 : -1.0;
  Json laid = {{"extensionLines", Json::array({segment(cursor, cursor + Point{side * (width + 2.0 * textGap), 0.0})})},
               {"arrows", Json::array({arrow(tip, unit(tip - cursor))})},
               {"dimensionLine", segment(cursor, tip)},
               {"textPosition", cursor + Point{side * (textGap + width / 2.0), textGap}},
               {"textAngle", 0.0},
               {"value", value}};
  layDimensionText(laid, Json::object(), text);
  laid["measuredText"] = text;
  laid["type"] = "chamfer";
  laid["position"] = cursor;
  laid["textHeight"] = textHeight;
  laid["style"] = style();
  return laid;
}

Json layOrdinateOnPlane(const std::array<double, 2>& origin, const std::array<double, 2>& at, bool vertical, const std::array<double, 2>& cursor, const Json& dimension) {
  const Point u = vertical ? Point{0.0, 1.0} : Point{1.0, 0.0};
  const Point n{-u[1], u[0]};
  const int precision = dimension.contains("precision") ? precisionFrom(dimension["precision"]) : defaultPrecision;
  const double value = dot(at - origin, u);
  const std::string text = formatted(value, precision);
  const double margin = dot(cursor, n);
  const Point foot = at + n * (margin - dot(at, n));
  const Point d = length(foot - at) > tiny ? unit(foot - at) : n;
  const double width = display::advanceOf(text, textHeight);
  // ISO 129-1: the value along the extension line, past the margin.
  Json laid = {{"extensionLines", Json::array()}, {"arrows", Json::array()}, {"value", value}};
  const Point end = foot + d * (width + 2.0 * textGap);
  if (length(end - at) > extensionGap) {
    laid["extensionLines"].push_back(segment(at + d * extensionGap, end));
  }
  placeText(laid, foot + d * (textGap + width / 2.0), d);
  layDimensionText(laid, dimension, text);
  laid["measuredText"] = text;
  laid["type"] = "ordinate";
  laid["position"] = foot;
  laid["textHeight"] = textHeight;
  laid["style"] = style();
  return laid;
}

Json laySketchDimension(const std::string& type, const std::vector<Primitive>& refs, const std::array<double, 2>& cursor, const Frame& frame, bool reference) {
  Json laid = laidOut(type, refs, cursor, frame.scale);
  const bool angular = type == "angular";
  const int precision = angular ? defaultPrecision : defaultPrecisionOf(frame);
  const std::string number = formatted(angular ? laid["value"].get<double>() : laid["value"].get<double>() / frame.lengthUnit, precision);
  std::string text = type == "diameter" ? "Ø" + number : type == "radius" ? "R" + number : angular ? number + "°" : number;
  // ISO 129-1: an auxiliary dimension, which a reference dimension is, is written in parentheses.
  if (reference) {
    text = "(" + text + ")";
  }
  layDimensionText(laid, Json::object(), text, angular ? 1.0 : frame.lengthUnit, angular ? "none" : frame.dual);
  laid["measuredText"] = text;
  laid["type"] = type;
  laid["position"] = cursor;
  laid["textHeight"] = textHeight;
  return laid;
}

}  // namespace model::drawing
