// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "pmi.hpp"

#include <algorithm>
#include <array>
#include <cctype>
#include <cmath>
#include <cstdint>
#include <functional>
#include <initializer_list>
#include <numbers>
#include <optional>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

#include "drawing_annotations.hpp"
#include "drawing_export.hpp"
#include "drawing_holes.hpp"
#include "drawing_model.hpp"
#include "kernel/curve.hpp"
#include "kernel/interruption.hpp"
#include "model/document.hpp"

namespace model::pmi {

namespace {

using Vec = std::array<double, 3>;
using Point = std::array<double, 2>;

constexpr double tiny = 1e-9;
// The sine under which a direction is taken to lie in a plane, or two normals to be the same plane.
constexpr double angularTolerance = 1e-6;
// How far from what it measures a dimension is put when its origin is inferred, in millimetres.
constexpr double inferredOffset = 10.0;

Vec operator+(const Vec& a, const Vec& b) { return {a[0] + b[0], a[1] + b[1], a[2] + b[2]}; }
Vec operator-(const Vec& a, const Vec& b) { return {a[0] - b[0], a[1] - b[1], a[2] - b[2]}; }
Vec operator*(const Vec& a, double s) { return {a[0] * s, a[1] * s, a[2] * s}; }
double dot(const Vec& a, const Vec& b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
Vec cross(const Vec& a, const Vec& b) { return {a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]}; }
double norm(const Vec& a) { return std::sqrt(dot(a, a)); }
Vec unit(const Vec& a) {
  const double l = norm(a);
  return l < tiny ? Vec{0.0, 0.0, 0.0} : a * (1.0 / l);
}

bool finite(const Json& value) { return value.is_number() && std::isfinite(value.get<double>()); }

Vec vectorFrom(const Json& value, const std::string& what) {
  if (!value.is_array() || value.size() != 3 || !std::all_of(value.begin(), value.end(), finite)) {
    throw std::invalid_argument(what + " is 3 finite numbers");
  }
  return {value[0].get<double>(), value[1].get<double>(), value[2].get<double>()};
}

Point pointFrom(const Json& value, const std::string& what) {
  if (!value.is_array() || value.size() != 2 || !std::all_of(value.begin(), value.end(), finite)) {
    throw std::invalid_argument(what + " is 2 finite numbers");
  }
  return {value[0].get<double>(), value[1].get<double>()};
}

void onlyKeys(const Json& object, std::initializer_list<const char*> keys, const std::string& what) {
  for (const auto& [key, value] : object.items()) {
    if (std::none_of(keys.begin(), keys.end(), [&](const char* allowed) { return key == allowed; })) {
      std::string problem = what;
      problem.append(" has no ").append(key);
      throw std::invalid_argument(problem);
    }
  }
}

std::string trimmed(const std::string& text) {
  const auto first = text.find_first_not_of(" \t");
  if (first == std::string::npos) {
    return {};
  }
  return text.substr(first, text.find_last_not_of(" \t") - first + 1);
}

bool isLinearMethod(const std::string& method) { return method == "inferred" || method == "horizontal" || method == "vertical" || method == "pointToPoint"; }
bool isRadialMethod(const std::string& method) { return method == "radius" || method == "diameter"; }
bool isAnnotation(const std::string& type) {
  return type == "datumFeature" || type == "datumTarget" || type == "featureControlFrame" || type == "note" || type == "surfaceFinish" || type == "holeCallout";
}
// Only a datum feature symbol and a feature control frame are attached to a PMI dimension.
bool attachable(const std::string& type) { return type == "datumFeature" || type == "featureControlFrame"; }
// A datum target is put on its face, the target lying in the plane touching it there.
bool onFace(const std::string& type) { return type == "datumTarget"; }

// The faces a datum feature symbol or a feature control frame may be associated with.
constexpr std::size_t mostFaces = 32;
// How far from the face its leader ends on a symbol or a frame is put when its origin is inferred, in millimetres.
constexpr double leaderReach = 12.0;

std::string lowered(std::string text) {
  std::transform(text.begin(), text.end(), text.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
  return text;
}

// The fields an annotation keeps of those a drawing annotation of its kind has: a note its text alone, in the
// lettering height of a drawing.
std::vector<const char*> fieldKeysOf(const std::string& type) {
  if (type == "datumFeature") {
    return {"letter", "filled"};
  }
  if (type == "datumTarget") {
    return {"letter", "number", "target", "area", "width", "height", "hatched"};
  }
  if (type == "note") {
    return {"text"};
  }
  if (type == "surfaceFinish") {
    return {"symbol", "ra", "allAround", "lay", "process"};
  }
  return {"characteristic", "zone", "tolerance", "unequal", "cz", "material", "freeState", "projected", "datums", "composite", "segments", "between", "around"};
}

constexpr std::array<const char*, 27> allFieldKeys{"letter",    "characteristic", "zone",   "tolerance", "material", "datums", "text",     "symbol",    "ra",
                                                   "allAround", "lay",            "process", "filled",   "number",   "target", "area",     "width",     "height",
                                                   "hatched",   "unequal",        "cz",      "freeState", "projected", "composite", "segments", "between", "around"};

Json annotationFieldsOf(const Json& pmi, const std::string& type) {
  // A hole callout reads what the hole is, and keeps no field of its own.
  if (type == "holeCallout") {
    return Json::object();
  }
  const std::vector<const char*> keys = fieldKeysOf(type);
  Json given = Json::object();
  for (const char* key : keys) {
    if (pmi.contains(key)) {
      given[key] = pmi[key];
    }
  }
  return drawing::annotationFields(type, given);
}

// An annotation plane: its origin, unit normal towards whoever reads it, and unit X axis in it.
struct Plane {
  Vec origin{};
  Vec normal{0.0, 0.0, 1.0};
  Vec x{1.0, 0.0, 0.0};
  Vec y() const { return cross(normal, x); }
  Point onIt(const Vec& p) const { return {dot(p - origin, x), dot(p - origin, y())}; }
};

Json planeToJson(const Plane& plane) { return {{"origin", plane.origin}, {"normal", plane.normal}, {"xAxis", plane.x}, {"yAxis", plane.y()}}; }

Plane planeFrom(const Json& value) {
  if (!value.is_object()) {
    throw std::invalid_argument("the plane of a PMI is {origin, normal, xAxis}");
  }
  onlyKeys(value, {"origin", "normal", "xAxis", "yAxis"}, "the plane of a PMI");
  Plane plane;
  plane.origin = vectorFrom(value.value("origin", Json()), "the origin of the plane of a PMI");
  const Vec normal = vectorFrom(value.value("normal", Json()), "the normal of the plane of a PMI");
  const Vec x = vectorFrom(value.value("xAxis", Json()), "the X axis of the plane of a PMI");
  if (norm(normal) < tiny || norm(x) < tiny || std::abs(dot(unit(normal), unit(x))) > angularTolerance) {
    throw std::invalid_argument("the normal and the X axis of the plane of a PMI are perpendicular and not zero");
  }
  plane.normal = unit(normal);
  plane.x = unit(x);
  return plane;
}

// What a reference stands for, as far as a dimension needs it.
struct Shape {
  std::optional<std::pair<Vec, Vec>> line;
  // A circle: centre, unit axis, radius, and whether it is whole (an arc is dimensioned by its radius).
  struct Circle {
    Vec centre{};
    Vec axis{0.0, 0.0, 1.0};
    double radius = 0.0;
    bool whole = true;
  };
  std::optional<Circle> circle;
  std::optional<Vec> planeNormal;
};

Shape shapeOf(const kernel::Pick& pick) {
  Shape shape;
  if (pick.kind == kernel::EntityKind::Edge && (pick.solid != nullptr || pick.curve != nullptr)) {
    const kernel::EdgeGeometry edge = pick.solid != nullptr ? pick.solid->edgeGeometry(pick.id) : pick.curve->edgeGeometry(pick.id != 0 ? pick.id : 1);
    if (edge.kind == kernel::EdgeGeometry::Kind::Line) {
      shape.line = std::pair{edge.start, edge.end};
    } else if (edge.kind == kernel::EdgeGeometry::Kind::Circle) {
      shape.circle = Shape::Circle{edge.point, unit(edge.direction), edge.radius, norm(edge.end - edge.start) < 1e-7};
    }
  } else if (pick.kind == kernel::EntityKind::Face && pick.solid != nullptr) {
    const kernel::FaceGeometry face = pick.solid->faceGeometry(pick.id, false);
    if (face.kind == kernel::FaceGeometry::Kind::Plane) {
      shape.planeNormal = unit(face.direction);
    } else if (face.kind == kernel::FaceGeometry::Kind::Cylinder) {
      // The circle at the end of the cylinder the axis points to.
      const Vec axis = unit(face.direction);
      const auto reach = pick.solid->faceReachAlong(pick.id, face.point, axis);
      shape.circle = Shape::Circle{face.point + axis * reach[1], axis, face.radius, true};
    } else if (face.kind == kernel::FaceGeometry::Kind::Sphere) {
      shape.circle = Shape::Circle{face.point, unit(face.direction), face.radius, true};
    }
  }
  return shape;
}

// What a dimension measures between, in the model.
struct Measured {
  bool radial = false;
  Vec a{};
  Vec b{};
  Shape::Circle circle;
  std::optional<Vec> preferredNormal;
};

Measured measuredOf(std::string& type, std::string& method, const std::vector<kernel::Pick>& picks) {
  std::vector<Shape> shapes;
  shapes.reserve(picks.size());
  for (const kernel::Pick& pick : picks) {
    shapes.push_back(shapeOf(pick));
  }
  if (type == "rapid") {
    // One circle is a radial dimension, an arc its radius; anything else a linear one.
    type = "linear";
    method = "inferred";
    if (const std::optional<Shape::Circle>& circle = shapes[0].circle; picks.size() == 1 && circle) {
      type = "radial";
      method = circle->whole ? "diameter" : "radius";
    }
  }
  Measured measured;
  if (type == "radial") {
    const std::optional<Shape::Circle>& circle = shapes[0].circle;
    if (picks.size() != 1 || !circle) {
      throw std::invalid_argument("a radial dimension is on one circular edge, cylindrical face or spherical face");
    }
    measured.radial = true;
    measured.circle = *circle;
    return measured;
  }
  if (picks.size() == 1) {
    const auto& line = shapes[0].line;
    if (!line) {
      throw std::invalid_argument("a linear dimension is on a straight edge, or between two objects: select a second object");
    }
    measured.a = line->first;
    measured.b = line->second;
  } else {
    const kernel::Distance distance = kernel::measureDistance(picks[0], picks[1]);
    measured.a = distance.a;
    measured.b = distance.b;
  }
  if (norm(measured.b - measured.a) < tiny) {
    throw std::invalid_argument("the two ends of a linear dimension coincide: there is no distance to dimension");
  }
  const Vec d = unit(measured.b - measured.a);
  for (const Shape& shape : shapes) {
    if (shape.planeNormal && std::abs(dot(*shape.planeNormal, d)) < angularTolerance) {
      measured.preferredNormal = shape.planeNormal;
      break;
    }
  }
  return measured;
}

// The plane through `origin` with normal `n` turned towards the viewer, its X axis the viewer's right as near as the plane allows.
Plane facing(const Vec& origin, Vec n, const Looking& looking) {
  if (dot(n, looking.direction) > 0.0) {
    n = n * -1.0;
  }
  const Vec right = cross(looking.direction, looking.up);
  Vec x = right - n * dot(right, n);
  if (norm(x) < 1e-6) {
    x = looking.up - n * dot(looking.up, n);
  }
  if (norm(x) < 1e-6) {
    x = std::abs(n[0]) < 0.9 ? cross(Vec{1.0, 0.0, 0.0}, n) : cross(Vec{0.0, 1.0, 0.0}, n);
  }
  return {origin, n, unit(x)};
}

// The candidate annotation planes, the one the geometry fixes first, then those parallel to the WCS
// planes and the one square to the view, the most facing the viewer first.
std::vector<Plane> candidates(const Measured& measured, const kernel::Frame& wcs, const Looking& looking) {
  const Vec origin = measured.radial ? measured.circle.centre : measured.a;
  // The planes hold the measured direction; a radial dimension may also lie in the plane of its circle.
  const Vec held = measured.radial ? measured.circle.axis : unit(measured.b - measured.a);
  std::vector<Vec> others;
  for (const Vec& axis : {wcs.x, wcs.y, wcs.normal}) {
    others.push_back(unit(axis));
  }
  if (const Vec square = looking.direction - held * dot(looking.direction, held); norm(square) > 1e-6) {
    others.push_back(unit(square));
  }
  std::stable_sort(others.begin(), others.end(), [&](const Vec& p, const Vec& q) { return std::abs(dot(p, looking.direction)) > std::abs(dot(q, looking.direction)); });
  std::vector<Vec> normals;
  const auto add = [&](const Vec& n) {
    if (norm(n) < 0.5 || std::abs(dot(n, held)) > angularTolerance) {
      return;
    }
    if (std::none_of(normals.begin(), normals.end(), [&](const Vec& known) { return std::abs(dot(known, n)) > 1.0 - angularTolerance; })) {
      normals.push_back(n);
    }
  };
  if (measured.radial) {
    normals.push_back(held);
  } else if (measured.preferredNormal) {
    add(*measured.preferredNormal);
  }
  for (const Vec& n : others) {
    add(n);
  }
  std::vector<Plane> planes;
  planes.reserve(normals.size());
  for (const Vec& n : normals) {
    planes.push_back(facing(origin, n, looking));
  }
  return planes;
}

// The candidate planes of a note through `origin`: the one square to the view, then, unless it is
// Parallel to Screen, those parallel to the WCS planes, the most facing the viewer first.
std::vector<Plane> noteCandidates(const Vec& origin, const kernel::Frame& wcs, const Looking& looking, bool screen) {
  std::vector<Vec> normals{looking.direction};
  if (!screen) {
    std::vector<Vec> others{unit(wcs.x), unit(wcs.y), unit(wcs.normal)};
    std::stable_sort(others.begin(), others.end(), [&](const Vec& p, const Vec& q) { return std::abs(dot(p, looking.direction)) > std::abs(dot(q, looking.direction)); });
    for (const Vec& n : others) {
      if (std::none_of(normals.begin(), normals.end(), [&](const Vec& known) { return std::abs(dot(known, n)) > 1.0 - angularTolerance; })) {
        normals.push_back(n);
      }
    }
  }
  std::vector<Plane> planes;
  planes.reserve(normals.size());
  for (const Vec& n : normals) {
    planes.push_back(facing(origin, n, looking));
  }
  return planes;
}

// The `alternate`-th of `planes`, which are written into `out`.
Plane alternateOf(const Json& given, Json& out, const std::vector<Plane>& planes) {
  if (planes.empty()) {
    throw std::invalid_argument("no annotation plane holds what the PMI is on");
  }
  const std::int64_t alternate = given.value("alternate", 0);
  const auto count = static_cast<std::int64_t>(planes.size());
  const auto index = static_cast<std::size_t>(((alternate % count) + count) % count);
  out["alternate"] = index;
  out["planes"] = Json::array();
  for (const Plane& each : planes) {
    out["planes"].push_back(planeToJson(each));
  }
  return planes[index];
}

// The plane a request gives, the candidates still written into `out` without an `alternate`, so
// that the interface draws them and a click on one replaces the given plane; else `alternateOf`.
Plane givenOrAlternate(const Json& given, Json& out, const std::vector<Plane>& planes) {
  if (!given.contains("plane")) {
    return alternateOf(given, out, planes);
  }
  out.erase("alternate");
  out["planes"] = Json::array();
  for (const Plane& each : planes) {
    out["planes"].push_back(planeToJson(each));
  }
  return planeFrom(given["plane"]);
}

// The plane a request gives, or the `alternate`-th candidate, the candidates written into `out`.
Plane chosenPlane(const Json& given, Json& out, const Measured& measured, const kernel::Frame& wcs, const Looking& looking) {
  return givenOrAlternate(given, out, candidates(measured, wcs, looking));
}

drawing::Primitive pointPrimitive(const Point& at) {
  drawing::Primitive p;
  p.kind = drawing::Primitive::Kind::Point;
  p.start = at;
  return p;
}

// The dimension on its plane: the primitives laid out, and where its text goes when it has no origin yet.
Json laidOnPlane(const Json& pmi, const std::string& method, const Measured& measured, const Plane& plane, const std::optional<Point>& origin) {
  std::string laidType = "aligned";
  std::string symbol;
  std::vector<drawing::Primitive> refs;
  Point a{};
  Point b{};
  if (measured.radial) {
    const Shape::Circle& circle = measured.circle;
    symbol = method == "diameter" ? "Ø" : "R";
    if (std::abs(dot(plane.normal, circle.axis)) > 1.0 - angularTolerance) {
      drawing::Primitive p;
      p.kind = drawing::Primitive::Kind::Circle;
      p.center = plane.onIt(circle.centre);
      p.radius = circle.radius;
      p.full = true;
      refs.push_back(p);
      laidType = method;
      const double reach = circle.radius + inferredOffset;
      const Point cursor = origin.value_or(Point{p.center[0] + reach * std::numbers::sqrt2 / 2.0, p.center[1] + reach * std::numbers::sqrt2 / 2.0});
      return drawing::layOnPlane(laidType, refs, cursor, pmi, symbol);
    }
    // In a plane along the axis the circle is seen edge on: across it for a diameter, from its centre for a radius.
    const Vec across = unit(cross(plane.normal, circle.axis));
    a = plane.onIt(method == "diameter" ? circle.centre - across * circle.radius : circle.centre);
    b = plane.onIt(circle.centre + across * circle.radius);
  } else {
    a = plane.onIt(measured.a);
    b = plane.onIt(measured.b);
    if (method == "horizontal" || method == "vertical") {
      laidType = method;
    }
  }
  const Point along{b[0] - a[0], b[1] - a[1]};
  const double span = std::hypot(along[0], along[1]);
  if (laidType == "aligned" && span < 1e-6) {
    throw std::invalid_argument("what the dimension measures is square to its annotation plane: take another plane");
  }
  refs.push_back(pointPrimitive(a));
  refs.push_back(pointPrimitive(b));
  Point side{-along[1] / span, along[0] / span};
  if (side[1] < 0.0 || (std::abs(side[1]) < tiny && side[0] < 0.0)) {
    side = {-side[0], -side[1]};
  }
  const Point cursor = origin.value_or(Point{(a[0] + b[0]) / 2.0 + side[0] * inferredOffset, (a[1] + b[1]) / 2.0 + side[1] * inferredOffset});
  return drawing::layOnPlane(laidType, refs, cursor, pmi, symbol);
}

// --- angular, chamfer, thickness, arc length and ordinate dimensions -------------------------------

bool isOtherDimension(const std::string& type) { return type == "angular" || type == "chamfer" || type == "thickness" || type == "arcLength" || type == "ordinate"; }

// Each has one method, its type, but an ordinate dimension, which runs along an axis of its plane.
bool fitsMethod(const std::string& type, const std::string& method) { return type == "ordinate" ? method == "horizontal" || method == "vertical" : method == type; }

// The fewest and most objects each takes: a chamfer its face then an optional reference face, an ordinate dimension its origin then what it locates.
std::pair<std::size_t, std::size_t> refCountOf(const std::string& type) {
  if (type == "arcLength") {
    return {1, 1};
  }
  if (type == "chamfer") {
    return {1, 2};
  }
  return {2, 2};
}

constexpr double cos45 = std::numbers::sqrt2 / 2.0;
// How near to 45 degrees a chamfer face is to its reference, as a cosine.
constexpr double chamferTolerance = 1e-4;

Vec middleOfFace(const kernel::Pick& pick) { return pick.solid->nearestOnFace(pick.id, pick.solid->faceCentroid(pick.id)).point; }

// One side of an angle: a straight edge, the axis of a cylindrical or conical face, or a planar face, whose line in
// the annotation plane is where the plane cuts it.
struct Arm {
  Vec point{};
  Vec direction{};
  bool planar = false;
  kernel::Pick pick;
};

Arm armOf(const kernel::Pick& pick) {
  if (pick.solid != nullptr && pick.kind == kernel::EntityKind::Edge) {
    const kernel::EdgeGeometry edge = pick.solid->edgeGeometry(pick.id);
    if (edge.kind == kernel::EdgeGeometry::Kind::Line && norm(edge.end - edge.start) > tiny) {
      return {edge.start, unit(edge.end - edge.start), false, pick};
    }
  } else if (pick.solid != nullptr && pick.kind == kernel::EntityKind::Face) {
    const kernel::FaceGeometry face = pick.solid->faceGeometry(pick.id, false);
    if (face.kind == kernel::FaceGeometry::Kind::Plane) {
      return {middleOfFace(pick), unit(face.direction), true, pick};
    }
    if (face.kind == kernel::FaceGeometry::Kind::Cylinder || face.kind == kernel::FaceGeometry::Kind::Cone) {
      return {face.point, unit(face.direction), false, pick};
    }
  }
  throw std::invalid_argument("an angular dimension is between straight edges, planar faces and axes of cylindrical faces");
}

// The line an arm stands for on `plane`, over the length of its edge or face.
drawing::Primitive armLine(const Arm& arm, const Plane& plane) {
  Vec along = arm.direction;
  if (arm.planar) {
    along = cross(plane.normal, arm.direction);
    if (norm(along) < angularTolerance) {
      throw std::invalid_argument("a face of the angle lies in its annotation plane: take another plane");
    }
    along = unit(along);
  }
  Vec start = arm.point;
  Vec end = arm.point + arm.direction;
  if (arm.pick.kind == kernel::EntityKind::Face) {
    const auto reach = arm.pick.solid->faceReachAlong(arm.pick.id, arm.point, along);
    start = arm.point + along * reach[0];
    end = arm.point + along * reach[1];
  } else {
    const kernel::EdgeGeometry edge = arm.pick.solid->edgeGeometry(arm.pick.id);
    start = edge.start;
    end = edge.end;
  }
  drawing::Primitive line;
  line.kind = drawing::Primitive::Kind::Line;
  line.start = plane.onIt(start);
  line.end = plane.onIt(end);
  if (std::hypot(line.end[0] - line.start[0], line.end[1] - line.start[1]) < 1e-6) {
    throw std::invalid_argument("a side of the angle is seen end on in its annotation plane: take another plane");
  }
  return line;
}

Point midOf(const drawing::Primitive& line) { return {(line.start[0] + line.end[0]) / 2.0, (line.start[1] + line.end[1]) / 2.0}; }

std::optional<Point> originOf(const Json& given) {
  if (given.contains("origin")) {
    return pointFrom(given["origin"], "the origin of a PMI");
  }
  return std::nullopt;
}

// The plane a request gives, else the one the geometry fixes, turned towards the viewer.
Plane onePlane(const Json& given, Json& out, const Vec& origin, const Vec& normal, const Looking& looking) {
  return givenOrAlternate(given, out, {facing(origin, normal, looking)});
}

Json layAngular(const Json& given, Json& out, const std::vector<kernel::Pick>& picks, const Looking& looking, const Json& dimension) {
  const Arm a = armOf(picks[0]);
  const Arm b = armOf(picks[1]);
  const Vec n = cross(a.direction, b.direction);
  if (norm(n) < angularTolerance) {
    throw std::invalid_argument("an angular dimension is between two objects that are not parallel");
  }
  const Plane plane = onePlane(given, out, a.point, unit(n), looking);
  const drawing::Primitive la = armLine(a, plane);
  const drawing::Primitive lb = armLine(b, plane);
  const Point ua{la.end[0] - la.start[0], la.end[1] - la.start[1]};
  const Point ub{lb.end[0] - lb.start[0], lb.end[1] - lb.start[1]};
  const double det = ua[0] * ub[1] - ua[1] * ub[0];
  if (std::abs(det) < tiny * std::hypot(ua[0], ua[1]) * std::hypot(ub[0], ub[1])) {
    throw std::invalid_argument("the two sides of the angle are parallel in its annotation plane: take another plane");
  }
  Point cursor{};
  if (const auto origin = originOf(given)) {
    cursor = *origin;
  } else {
    // Off the middles of the two sides, in the sector between them.
    const Point da = midOf(la);
    const Point db = midOf(lb);
    const Point m{(da[0] + db[0]) / 2.0, (da[1] + db[1]) / 2.0};
    const double t = ((lb.start[0] - la.start[0]) * ub[1] - (lb.start[1] - la.start[1]) * ub[0]) / det;
    const Point o{la.start[0] + ua[0] * t, la.start[1] + ua[1] * t};
    const double away = std::hypot(m[0] - o[0], m[1] - o[1]);
    cursor = away < tiny ? Point{o[0] + inferredOffset, o[1] + inferredOffset}
                         : Point{o[0] + (m[0] - o[0]) * (1.0 + inferredOffset / away), o[1] + (m[1] - o[1]) * (1.0 + inferredOffset / away)};
  }
  out["plane"] = planeToJson(plane);
  return drawing::layOnPlane("angular", {la, lb}, cursor, dimension, "");
}

std::optional<Vec> planarNormalOf(const kernel::Pick& pick) {
  if (pick.solid == nullptr || pick.kind != kernel::EntityKind::Face) {
    return std::nullopt;
  }
  const kernel::FaceGeometry g = pick.solid->faceGeometry(pick.id, false);
  return g.kind == kernel::FaceGeometry::Kind::Plane ? std::optional<Vec>(unit(g.direction)) : std::nullopt;
}

Json layChamfer(const Json& given, Json& out, const std::vector<kernel::Pick>& picks, const Looking& looking, const Json& dimension) {
  const kernel::Pick& face = picks[0];
  const std::optional<Vec> nc = planarNormalOf(face);
  if (!nc) {
    throw std::invalid_argument("a chamfer dimension is on the planar face of a chamfer");
  }
  const auto at45 = [&](const Vec& n) { return std::abs(std::abs(dot(*nc, n)) - cos45) < chamferTolerance; };
  std::optional<Vec> reference;
  if (picks.size() == 2) {
    reference = planarNormalOf(picks[1]);
    if (!reference || !at45(*reference)) {
      throw std::invalid_argument("a chamfer dimension is on a chamfer at 45 degrees to its planar reference face");
    }
  } else {
    // The reference is a planar face next to the chamfer at 45 degrees to it.
    for (const std::uint32_t next : face.solid->neighbours(kernel::EntityKind::Face, face.id, kernel::EntityKind::Face)) {
      const kernel::FaceGeometry g = face.solid->faceGeometry(next, false);
      if (g.kind == kernel::FaceGeometry::Kind::Plane && at45(unit(g.direction))) {
        reference = unit(g.direction);
        break;
      }
    }
    if (!reference) {
      throw std::invalid_argument("a chamfer dimension is on a chamfer at 45 degrees to a planar face next to it");
    }
  }
  const Vec along = unit(cross(*nc, *reference));
  const Vec middle = middleOfFace(face);
  const Vec across = unit(cross(along, *nc));
  const auto reach = face.solid->faceReachAlong(face.id, middle, across);
  const Plane plane = onePlane(given, out, middle, along, looking);
  drawing::Primitive line;
  line.kind = drawing::Primitive::Kind::Line;
  line.start = plane.onIt(middle + across * reach[0]);
  line.end = plane.onIt(middle + across * reach[1]);
  if (std::hypot(line.end[0] - line.start[0], line.end[1] - line.start[1]) < 1e-6) {
    throw std::invalid_argument("the chamfer is seen edge on in its annotation plane: take another plane");
  }
  const Vec outward = unit(face.solid->nearestOnFace(face.id, middle).normal);
  const Point cursor = originOf(given).value_or(plane.onIt(middle + outward * (inferredOffset * std::numbers::sqrt2)));
  out["plane"] = planeToJson(plane);
  Json laid = drawing::layChamferOnPlane(line, cursor, dimension);
  // The leg as the model has it, whatever plane it is seen in.
  laid["value"] = (reach[1] - reach[0]) / std::numbers::sqrt2;
  return laid;
}

// What stands for an object of an ordinate dimension: the centre of a circle, else the object itself.
kernel::Pick locatorOf(const kernel::Pick& pick) {
  if (const std::optional<Shape::Circle> circle = shapeOf(pick).circle) {
    kernel::Pick centre;
    centre.point = circle->centre;
    return centre;
  }
  return pick;
}

Json layThicknessOrOrdinate(const std::string& type, const std::string& method, const Json& given, Json& out, const std::vector<kernel::Pick>& picks,
                            const kernel::Frame& wcs, const Looking& looking, const Json& dimension) {
  const bool ordinate = type == "ordinate";
  const kernel::Distance distance = ordinate ? kernel::measureDistance(locatorOf(picks[0]), locatorOf(picks[1])) : kernel::measureDistance(picks[0], picks[1]);
  if (!ordinate && distance.value < tiny) {
    throw std::invalid_argument("the two objects of a thickness dimension touch: there is no thickness to dimension");
  }
  Measured measured;
  measured.a = distance.a;
  measured.b = distance.b;
  const Plane plane = norm(measured.b - measured.a) < tiny ? onePlane(given, out, measured.a, looking.direction, looking) : chosenPlane(given, out, measured, wcs, looking);
  const Point a = plane.onIt(measured.a);
  const Point b = plane.onIt(measured.b);
  out["plane"] = planeToJson(plane);
  if (ordinate) {
    const bool vertical = method == "vertical";
    const Point cursor = originOf(given).value_or(vertical ? Point{std::min(a[0], b[0]) - inferredOffset, b[1]} : Point{b[0], std::max(a[1], b[1]) + inferredOffset});
    return drawing::layOrdinateOnPlane(a, b, vertical, cursor, dimension);
  }
  if (std::hypot(b[0] - a[0], b[1] - a[1]) < 1e-6) {
    throw std::invalid_argument("what the dimension measures is square to its annotation plane: take another plane");
  }
  const Point cursor = originOf(given).value_or(Point{(a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0});
  Json laid = drawing::layOnPlane("thickness", {pointPrimitive(a), pointPrimitive(b)}, cursor, dimension, "");
  laid["value"] = distance.value;
  return laid;
}

Json layArcLength(const Json& given, Json& out, const kernel::Pick& pick, const Looking& looking, const Json& dimension) {
  const std::optional<Shape::Circle> circle = shapeOf(pick).circle;
  if (pick.solid == nullptr || pick.kind != kernel::EntityKind::Edge || !circle || circle->whole) {
    throw std::invalid_argument("an arc length dimension is on one circular edge of a body that is not a whole circle");
  }
  const kernel::EdgeGeometry edge = pick.solid->edgeGeometry(pick.id);
  const Vec middle = pick.solid->edgePointAt(pick.id, edge.length / 2.0).point;
  const Plane plane = onePlane(given, out, circle->centre, circle->axis, looking);
  if (std::abs(dot(plane.normal, circle->axis)) < 1.0 - angularTolerance) {
    throw std::invalid_argument("an arc length dimension lies in the plane of its arc");
  }
  drawing::Primitive arc;
  arc.kind = drawing::Primitive::Kind::Circle;
  arc.center = plane.onIt(circle->centre);
  arc.radius = circle->radius;
  arc.start = plane.onIt(edge.start);
  arc.end = plane.onIt(edge.end);
  const Point m = plane.onIt(middle);
  const auto angleOf = [&](const Point& p) { return std::atan2(p[1] - arc.center[1], p[0] - arc.center[0]); };
  const auto ccw = [](double from, double to) { return std::fmod(to - from + 4.0 * std::numbers::pi, 2.0 * std::numbers::pi); };
  // The layout runs anticlockwise from start to end: through the middle of the edge.
  if (ccw(angleOf(arc.start), angleOf(m)) > ccw(angleOf(arc.start), angleOf(arc.end))) {
    std::swap(arc.start, arc.end);
  }
  const double r = std::max(std::hypot(m[0] - arc.center[0], m[1] - arc.center[1]), tiny);
  const Point cursor = originOf(given).value_or(
      Point{arc.center[0] + (m[0] - arc.center[0]) * (1.0 + inferredOffset / r), arc.center[1] + (m[1] - arc.center[1]) * (1.0 + inferredOffset / r)});
  out["plane"] = planeToJson(plane);
  Json laid = drawing::layOnPlane("arcLength", {arc}, cursor, dimension, "");
  laid["value"] = edge.length;
  return laid;
}

// --- hole and thread callouts --------------------------------------------------------------------

Json layHoleCallout(const Json& given, const PartView& view, const Looking& looking) {
  const Json refs = given.value("refs", Json());
  if (!refs.is_array() || refs.size() != 1) {
    throw std::invalid_argument("select a face of the hole");
  }
  const kernel::Pick pick = view.pick(refs[0]);
  const auto& bodies = view.bodies();
  const auto body = std::find_if(bodies.begin(), bodies.end(), [&](const Body& each) { return &each.solid == pick.solid; });
  if (pick.kind != kernel::EntityKind::Face || body == bodies.end()) {
    throw std::invalid_argument("a hole callout is on a face of a hole of a body");
  }
  const std::vector<Json> occurrences(bodies.size(), Json::array());
  const Json hole = drawing::holeOfFace(drawing::analyseHoles(bodies, occurrences), body->name, pick.solid->faceNames().at(pick.id - 1));
  const Vec opening = hole.at("opening").get<Vec>();
  const Vec into = hole.at("direction").get<Vec>();
  const double radius = hole.contains("outer") ? hole["outer"].get<double>() : hole.at("diameter").get<double>() / 2.0;
  Json out = given;
  // Seen along its axis from where it opens, as the feature lays it.
  const Plane plane = onePlane(given, out, opening, into * -1.0, looking);
  const Point centre = plane.onIt(opening);
  const Point origin = originOf(given).value_or(Point{centre[0] + radius + inferredOffset, centre[1] + radius + inferredOffset});
  Json laid = drawing::layHoleCalloutOnPlane(hole, centre, radius, origin, drawing::display::List{}.thin);
  laid["kind"] = "holeCallout";
  laid["origin"] = origin;
  out["plane"] = planeToJson(plane);
  out["origin"] = origin;
  out["laid"] = std::move(laid);
  return out;
}

}  // namespace

Json checked(const Json& pmi) {
  if (!pmi.is_object()) {
    throw std::invalid_argument("a PMI is an object");
  }
  const std::string type = pmi.value("type", Json()).is_string() ? pmi["type"].get<std::string>() : std::string();
  const bool annotation = isAnnotation(type);
  if (annotation) {
    onlyKeys(pmi, {"name",    "type",    "refs",   "dimension", "plane",   "origin",    "letter",    "characteristic", "zone",      "tolerance", "material",
                   "datums",  "text",    "screen", "symbol",    "ra",      "allAround", "lay",       "process",        "standing",  "filled",    "number",
                   "target",  "area",    "width",  "height",    "hatched", "unequal",   "cz",        "freeState",      "projected", "composite", "segments",
                   "between", "around",  "at",     "views",     "allViews", "last"},
             "a PMI symbol or frame");
  } else {
    onlyKeys(pmi, {"name", "type", "method", "refs", "plane", "origin", "tolerance", "precision", "before", "after", "views", "allViews", "last"}, "a PMI");
  }
  const std::string name = pmi.value("name", Json()).is_string() ? trimmed(pmi["name"].get<std::string>()) : std::string();
  if (name.empty()) {
    throw std::invalid_argument("a PMI has a name");
  }
  Json kept = pmi;
  kept["name"] = name;
  const Json refs = pmi.value("refs", Json());
  if (annotation) {
    const bool attached = pmi.contains("dimension");
    if (attached && !attachable(type)) {
      throw std::invalid_argument("a note or a surface finish symbol is not attached to a PMI dimension");
    }
    if (attached && (!pmi["dimension"].is_string() || trimmed(pmi["dimension"].get<std::string>()).empty())) {
      throw std::invalid_argument("a symbol or a frame is attached to a PMI dimension by its name");
    }
    const bool note = type == "note";
    if (note) {
      if (!refs.is_array() || refs.size() > mostFaces ||
          !std::all_of(refs.begin(), refs.end(), [](const Json& ref) { return ref.is_object() && (ref.value("type", Json()) == "face" || ref.value("type", Json()) == "edge"); })) {
        throw std::invalid_argument("a note is associated with up to 32 faces and edges, its leader ending on the first");
      }
    } else if (!refs.is_array() || refs.size() > mostFaces || (refs.empty() && !attached) ||
               !std::all_of(refs.begin(), refs.end(), [](const Json& ref) { return ref.is_object() && ref.value("type", Json()) == "face"; })) {
      throw std::invalid_argument("a symbol or a frame is associated with 1 to 32 faces, or attached to a PMI dimension");
    }
    if (type == "datumTarget" && refs.size() != 1) {
      throw std::invalid_argument("a datum target is on one face");
    }
    if (type == "holeCallout" && (refs.size() != 1 || attached)) {
      throw std::invalid_argument("a hole callout is on one face of a hole");
    }
    if (attached && pmi.contains("around")) {
      throw std::invalid_argument("all around and all over are marked on a leader: a frame stacked under a dimension has none");
    }
    if (pmi.contains("at")) {
      if (type != "datumTarget") {
        throw std::invalid_argument("only a datum target is put at a point of its face");
      }
      vectorFrom(pmi["at"], "the point of a datum target");
    }
    for (const auto& [key, only] : {std::pair{"screen", "note"}, std::pair{"standing", "surfaceFinish"}}) {
      if (pmi.contains(key) && (type != only || !pmi[key].is_boolean())) {
        std::string problem = key;
        problem.append(" is true or false, and only for a ").append(only);
        throw std::invalid_argument(problem);
      }
    }
    for (const char* key : allFieldKeys) {
      kept.erase(key);
    }
    kept.update(annotationFieldsOf(pmi, type));
  } else {
    const std::string method = pmi.value("method", Json()).is_string() ? pmi["method"].get<std::string>() : std::string();
    const bool other = isOtherDimension(type);
    if (!(type == "linear" && isLinearMethod(method)) && !(type == "radial" && isRadialMethod(method)) && !(other && fitsMethod(type, method))) {
      throw std::invalid_argument(
          "a PMI dimension is linear (inferred, horizontal, vertical, pointToPoint), radial (radius, diameter), angular, chamfer, thickness, arcLength or ordinate "
          "(horizontal, vertical)");
    }
    const auto [fewest, most] = other ? refCountOf(type) : std::pair<std::size_t, std::size_t>{1, type == "radial" ? 1 : 2};
    if (!refs.is_array() || refs.size() < fewest || refs.size() > most ||
        !std::all_of(refs.begin(), refs.end(), [](const Json& ref) { return ref.is_object() && ref.value("type", Json()).is_string(); })) {
      throw std::invalid_argument(type == "radial" ? "a radial dimension is on one object" : other ? "a " + type + " dimension is not on that many objects" : "a linear dimension is on one or two objects");
    }
    if (type == "chamfer" && (pmi.contains("tolerance") || pmi.contains("before") || pmi.contains("after"))) {
      throw std::invalid_argument("a chamfer dimension has no tolerance or appended text");
    }
    if (pmi.contains("tolerance")) {
      Json tolerance = drawing::toleranceFrom(pmi["tolerance"], 0.0, method == "radius" ? "radius" : "aligned", false);
      const std::string kind = tolerance["type"].get<std::string>();
      if (kind == "fit" || kind == "reference") {
        throw std::invalid_argument("the tolerance of a PMI dimension is equalBilateral, bilateral, unilateralPlus, unilateralMinus, limitsTwoLines or basic");
      }
      kept["tolerance"] = std::move(tolerance);
    }
    if (pmi.contains("precision")) {
      const Json& p = pmi["precision"];
      if (!p.is_number_integer() || p.get<std::int64_t>() < 0 || p.get<std::int64_t>() > 6) {
        throw std::invalid_argument("the precision of a PMI dimension is a whole number of decimals from 0 to 6");
      }
    }
    for (const char* key : {"before", "after"}) {
      if (pmi.contains(key)) {
        kept[key] = drawing::appendedFrom(pmi[key]);
      }
    }
  }
  // Kept as given, not made unit again: a file read back must compare equal to what was saved.
  planeFrom(pmi.value("plane", Json()));
  kept["plane"] = {{"origin", pmi["plane"]["origin"]}, {"normal", pmi["plane"]["normal"]}, {"xAxis", pmi["plane"]["xAxis"]}};
  pointFrom(pmi.value("origin", Json()), "the origin of a PMI");
  const Json views = pmi.value("views", Json::array());
  if (!views.is_array() || !std::all_of(views.begin(), views.end(), [](const Json& view) { return view.is_string() && !trimmed(view.get<std::string>()).empty(); })) {
    throw std::invalid_argument("the views of a PMI are the names of model views");
  }
  kept["views"] = views;
  if (!pmi.value("allViews", Json(false)).is_boolean()) {
    throw std::invalid_argument("a PMI is shown in all views or not");
  }
  kept["allViews"] = pmi.value("allViews", false);
  if (views.empty() && !kept["allViews"].get<bool>()) {
    throw std::invalid_argument("a PMI is shown in one model view at least, or in all");
  }
  // The last layout is what a retained PMI is drawn with: one not well formed is forgotten rather than the PMI refused.
  if (pmi.contains("last")) {
    const Json& last = pmi["last"];
    try {
      if (!last.is_object() || !last.value("laid", Json()).is_object() || (last.contains("value") && !finite(last["value"]))) {
        throw std::invalid_argument("not a layout");
      }
      planeFrom(last.value("plane", Json()));
      pointFrom(last.value("origin", Json()), "the origin of a PMI");
      // Only these keys: a retained PMI is listed with them laid over its own, its name and references among them.
      Json only = {{"plane", last["plane"]}, {"origin", last["origin"]}, {"laid", last["laid"]}};
      if (last.contains("value")) {
        only["value"] = last["value"];
      }
      kept["last"] = std::move(only);
    } catch (const std::invalid_argument&) {
      kept.erase("last");
    }
  }
  return kept;
}

Looking lookingFrom(const Json& value) {
  Looking looking;
  if (value.is_object()) {
    if (value.contains("direction")) {
      looking.direction = unit(vectorFrom(value["direction"], "the direction of a view"));
    }
    if (value.contains("up")) {
      looking.up = unit(vectorFrom(value["up"], "the up direction of a view"));
    }
  }
  if (norm(looking.direction) < 0.5 || norm(cross(looking.direction, looking.up)) < 1e-6) {
    throw std::invalid_argument("a view looks along a direction, with an up direction across it");
  }
  return looking;
}

namespace {

Json itemsOf(const Json& laid) {
  drawing::display::List list;
  list.items = drawing::display::annotationItems(laid, list.thin);
  return drawing::display::toJson(list)["items"];
}

// The rightmost point a frame laid out without leaders reaches, in millimetres of its plane.
double rightOf(const Json& laid) {
  double right = laid.at("origin")[0].get<double>();
  for (const Json& item : itemsOf(laid)) {
    for (const Json& point : item.value("points", Json::array())) {
      right = std::max(right, point[0].get<double>());
    }
  }
  return right;
}

const Json* keptNamed(const Json& kept, const std::string& name) {
  const std::string wanted = lowered(trimmed(name));
  for (const Json& each : kept) {
    if (each.is_object() && each.value("name", Json()).is_string() && lowered(each["name"].get<std::string>()) == wanted) {
      return &each;
    }
  }
  return nullptr;
}

// A datum feature symbol or a feature control frame: on a leader to its first face, on a plane that sees
// the face edge on as candidates; or attached to a PMI dimension, on its plane.
Json layAnnotation(const Json& given, const PartView& view, const kernel::Frame& wcs, const Looking& looking, const Json& kept) {
  const std::string type = given.at("type").get<std::string>();
  const Json fields = annotationFieldsOf(given, type);
  const std::string name = given.value("name", Json()).is_string() ? given["name"].get<std::string>() : std::string();
  if (type == "datumFeature") {
    const std::string letter = fields.at("letter").get<std::string>();
    for (const Json& other : kept) {
      if (other.value("type", "") == "datumFeature" && other.value("letter", "") == letter && lowered(other.value("name", "")) != lowered(name)) {
        throw std::invalid_argument("datum " + letter + " is already a datum feature: " + other.value("name", ""));
      }
    }
  }
  if (type == "datumTarget") {
    const std::string label = fields.at("letter").get<std::string>() + std::to_string(fields.at("number").get<int>());
    for (const Json& other : kept) {
      if (other.value("type", "") == "datumTarget" && other.value("letter", "") + std::to_string(other.value("number", 0)) == label &&
          lowered(other.value("name", "")) != lowered(name)) {
        throw std::invalid_argument("datum target " + label + " is already " + other.value("name", ""));
      }
    }
    if (!given.value("refs", Json()).is_array() || given["refs"].size() != 1) {
      throw std::invalid_argument("select the face the datum target is on");
    }
  }
  if (given.contains("around") && given.contains("dimension")) {
    throw std::invalid_argument("all around and all over are marked on a leader: a frame stacked under a dimension has none");
  }
  const Json refs = given.value("refs", Json::array());
  if (!refs.is_array() || refs.size() > mostFaces) {
    throw std::invalid_argument("a symbol or a frame is associated with up to 32 faces");
  }
  const bool note = type == "note";
  const auto flag = [&](const char* key, const char* only) {
    if (!given.contains(key)) {
      return false;
    }
    if (type != only || !given[key].is_boolean()) {
      std::string problem = key;
      problem.append(" is true or false, and only for a ").append(only);
      throw std::invalid_argument(problem);
    }
    return given[key].get<bool>();
  };
  // Parallel to Screen: laid on the plane square to the view, which the graphics window keeps facing the viewer.
  const bool screen = flag("screen", "note");
  // A surface finish symbol standing on its face rather than on a leader to it.
  const bool standing = flag("standing", "surfaceFinish");
  std::optional<Point> pivot;
  if (given.contains("dimension") && !attachable(type)) {
    throw std::invalid_argument("a note or a surface finish symbol is not attached to a PMI dimension");
  }
  for (const Json& ref : refs) {
    const kernel::Pick pick = view.pick(ref);
    const bool edge = note && pick.kind == kernel::EntityKind::Edge;
    if ((pick.kind != kernel::EntityKind::Face && !edge) || pick.solid == nullptr) {
      throw std::invalid_argument(note ? "a note is associated with faces and edges of a body" : "a symbol or a frame is associated with faces of a body");
    }
  }
  Json out = given;
  out.update(fields);
  Json laid = fields;
  laid["kind"] = type;
  Point origin{};
  if (given.contains("dimension")) {
    const std::string dimensionName = given["dimension"].is_string() ? given["dimension"].get<std::string>() : std::string();
    const Json* stored = keptNamed(kept, dimensionName);
    if (stored == nullptr || isAnnotation(stored->value("type", ""))) {
      throw std::invalid_argument("the PMI dimension " + dimensionName + " it is attached to is not there");
    }
    const Json dimension = lay(*stored, view, wcs, looking, kept);
    // As the dimension has it, so that both compare equal.
    out["plane"] = dimension.at("plane");
    const Json& on = dimension.at("laid");
    out["dimension"] = stored->at("name");
    if (type == "featureControlFrame") {
      // Stacked under the text of the dimension, turned as it is, as on a drawing.
      const double angle = on.value("textAngle", 0.0) * std::numbers::pi / 180.0;
      const Point foot = on.contains("textCentre") ? on["textCentre"].get<Point>() : on.at("textPosition").get<Point>();
      origin = {foot[0] + std::sin(angle) * 2.5, foot[1] - std::cos(angle) * 2.5};
      laid["topCentre"] = origin;
      laid["frameAngle"] = on.value("textAngle", 0.0);
    } else {
      // A feature of size: the triangle on the extension line at the start of the dimension line, outside it.
      if (!on.contains("dimensionLine")) {
        throw std::invalid_argument("a datum feature symbol is attached to a dimension that has a dimension line");
      }
      const Point start = on["dimensionLine"].at("start").get<Point>();
      const Point end = on["dimensionLine"].at("end").get<Point>();
      const double span = std::hypot(end[0] - start[0], end[1] - start[1]);
      if (span < tiny) {
        throw std::invalid_argument("the dimension line of the dimension has no length");
      }
      const Point d{(end[0] - start[0]) / span, (end[1] - start[1]) / span};
      origin = {start[0] - d[0] * leaderReach, start[1] - d[1] * leaderReach};
      laid["leaders"] = Json::array({{{"end", start}, {"tangent", Point{-d[1], d[0]}}}});
    }
  } else if (refs.empty()) {
    if (!note) {
      throw std::invalid_argument("select the face the symbol or the frame is on");
    }
    // A note without a leader: on a plane through the WCS origin, its box from there unless placed.
    const Plane plane = givenOrAlternate(given, out, noteCandidates(wcs.origin, wcs, looking, screen));
    out["plane"] = planeToJson(plane);
    origin = given.contains("origin") ? pointFrom(given["origin"], "the origin of a PMI") : Point{0.0, 0.0};
    pivot = origin;
  } else {
    const kernel::Pick pick = view.pick(refs[0]);
    Vec end{};
    Vec normal{};
    bool hasNormal = false;
    if (pick.kind == kernel::EntityKind::Edge) {
      // The middle of the edge.
      end = pick.solid->edgePointAt(pick.id, pick.solid->edgeGeometry(pick.id).length / 2.0).point;
    } else {
      const Vec near = onFace(type) && given.contains("at") ? vectorFrom(given["at"], "the point of a datum target") : pick.solid->faceCentroid(pick.id);
      const kernel::Solid::NearestFace on = pick.solid->nearestOnFace(pick.id, near);
      end = on.point;
      if (const Vec n = unit(on.normal); norm(n) > 0.5) {
        normal = n;
        hasNormal = true;
      } else if (!note) {
        throw std::invalid_argument("the face has no normal at its middle to put a leader on");
      }
    }
    Plane plane;
    if (onFace(type) && hasNormal) {
      // Always laid anew on the face, so that the target follows it when the model changes.
      // The plane touching the face at the target, its X axis the WCS X laid on it (else the WCS Y).
      Plane touching{end, normal, unit(wcs.x - normal * dot(wcs.x, normal))};
      if (norm(touching.x) < 0.5) {
        touching.x = unit(wcs.y - normal * dot(wcs.y, normal));
      }
      plane = touching;
    } else if (note || !hasNormal) {
      plane = givenOrAlternate(given, out, noteCandidates(end, wcs, looking, screen));
    } else {
      Measured measured;
      measured.a = end;
      measured.b = end + normal;
      plane = givenOrAlternate(given, out, candidates(measured, wcs, looking));
      if (standing && !given.contains("plane")) {
        // The symbol stands on the face seen edge on, upright along its normal.
        plane.x = unit(cross(normal, plane.normal));
      }
    }
    out["plane"] = planeToJson(plane);
    const Point tip = plane.onIt(end);
    pivot = tip;
    Point away{std::numbers::sqrt2 / 2.0, std::numbers::sqrt2 / 2.0};
    if (hasNormal) {
      const Point ahead = plane.onIt(end + normal);
      const Point along{ahead[0] - tip[0], ahead[1] - tip[1]};
      // A face seen nearly flat on: the annotation goes up and to the right of it.
      if (const double length = std::hypot(along[0], along[1]); length >= 0.2) {
        away = {along[0] / length, along[1] / length};
      }
    }
    if (standing) {
      // Slid along the trace of the face, its foot staying on it.
      origin = given.contains("origin") ? Point{pointFrom(given["origin"], "the origin of a PMI")[0], tip[1]} : tip;
    } else if (given.contains("origin")) {
      origin = pointFrom(given["origin"], "the origin of a PMI");
    } else {
      origin = {tip[0] + away[0] * leaderReach, tip[1] + away[1] * leaderReach};
      if ((type == "featureControlFrame" || note) && away[0] < 0.0) {
        // A frame or a note grows to the right of its origin: the leader leaves it from its right side.
        Json bare = laid;
        bare["origin"] = origin;
        origin[0] -= rightOf(bare) - origin[0];
      }
    }
    if (!standing) {
      Json leader = {{"end", tip}};
      if (type == "datumFeature") {
        leader["tangent"] = Point{-away[1], away[0]};
      } else if (onFace(type)) {
        // A line or a rectangle of the target lies along the X axis of the plane.
        leader["tangent"] = Point{1.0, 0.0};
      }
      laid["leaders"] = Json::array({std::move(leader)});
    }
  }
  if (screen) {
    // What the note turns about to face the viewer: where its leader ends, or its origin.
    laid["pivot"] = pivot.value_or(origin);
  }
  laid["origin"] = origin;
  laid["items"] = itemsOf(laid);
  out["origin"] = origin;
  out["laid"] = std::move(laid);
  return out;
}

}  // namespace

Json lay(const Json& given, const PartView& view, const kernel::Frame& wcs, const Looking& looking, const Json& kept) {
  if (given.is_object() && given.contains("last")) {
    Json bare = given;
    bare.erase("last");
    return lay(bare, view, wcs, looking, kept);
  }
  if (given.is_object() && given.contains("planeOn")) {
    // Specify Plane: the plane of a planar face, through the point of the face nearest its centroid,
    // turned towards the viewer; kept as a plane, not as the face, as Lock Plane keeps one.
    const kernel::Pick pick = view.pick(given["planeOn"]);
    const std::optional<Vec> normal = planarNormalOf(pick);
    if (!normal) {
      throw std::invalid_argument("the annotation plane is specified by a planar face");
    }
    Json placed = given;
    placed.erase("planeOn");
    placed.erase("alternate");
    placed["plane"] = planeToJson(facing(middleOfFace(pick), *normal, looking));
    placed["plane"].erase("yAxis");
    return lay(placed, view, wcs, looking, kept);
  }
  if (given.is_object() && given.value("type", "") == "holeCallout") {
    return layHoleCallout(given, view, looking);
  }
  if (given.is_object() && isAnnotation(given.value("type", ""))) {
    return layAnnotation(given, view, wcs, looking, kept);
  }
  if (!given.is_object() || !given.value("refs", Json()).is_array() || given["refs"].empty() || given["refs"].size() > 2) {
    throw std::invalid_argument("a PMI dimension is on one or two objects");
  }
  std::string type = given.value("type", "rapid");
  const bool other = isOtherDimension(type);
  std::string method = given.value("method", type == "radial" ? "diameter" : type == "ordinate" ? "horizontal" : other ? type : "inferred");
  if (type != "rapid" && type != "linear" && type != "radial" && !other) {
    throw std::invalid_argument("a PMI is rapid, linear, radial, angular, chamfer, thickness, arcLength, ordinate, holeCallout, datumFeature, datumTarget, featureControlFrame, note or surfaceFinish");
  }
  if ((type == "linear" && !isLinearMethod(method)) || (type == "radial" && !isRadialMethod(method)) || (other && !fitsMethod(type, method))) {
    std::string problem = "the method of a ";
    problem.append(type).append(" dimension is not ").append(method);
    throw std::invalid_argument(problem);
  }
  if (other && (given["refs"].size() < refCountOf(type).first || given["refs"].size() > refCountOf(type).second)) {
    throw std::invalid_argument(type == "arcLength" ? "an arc length dimension is on one arc" : type == "chamfer" ? "a chamfer dimension is on a chamfer face, with an optional reference face" : "select a second object");
  }
  std::vector<kernel::Pick> picks;
  for (const Json& ref : given["refs"]) {
    picks.push_back(view.pick(ref));
  }
  if (type == "rapid" && picks.size() == 2) {
    // Two straight edges, or two planar faces, that are not parallel: the angle between them.
    const Shape first = shapeOf(picks[0]);
    const Shape second = shapeOf(picks[1]);
    const auto directionOf = [](const Shape& shape) { return shape.line ? std::optional<Vec>(unit(shape.line->second - shape.line->first)) : shape.planeNormal; };
    const std::optional<Vec> da = directionOf(first);
    const std::optional<Vec> db = directionOf(second);
    if (da && db && first.line.has_value() == second.line.has_value() && norm(cross(*da, *db)) > angularTolerance) {
      type = "angular";
      method = "angular";
    }
  }
  Json out = given;
  out["type"] = type;
  out["method"] = method;
  Json dimension = Json::object();
  if (type == "angular" || type == "chamfer" || type == "thickness" || type == "arcLength" || type == "ordinate") {
    if (type == "chamfer" && (given.contains("tolerance") || given.contains("before") || given.contains("after"))) {
      throw std::invalid_argument("a chamfer dimension has no tolerance or appended text");
    }
    if (given.contains("tolerance")) {
      dimension["tolerance"] = drawing::toleranceFrom(given["tolerance"], 0.0, "aligned", false);
    }
    for (const char* key : {"before", "after"}) {
      if (given.contains(key)) {
        dimension[key] = drawing::appendedFrom(given[key]);
      }
    }
    if (given.contains("precision")) {
      dimension["precision"] = given["precision"];
    }
    Json laid = type == "angular"     ? layAngular(given, out, picks, looking, dimension)
                : type == "chamfer"   ? layChamfer(given, out, picks, looking, dimension)
                : type == "arcLength" ? layArcLength(given, out, picks[0], looking, dimension)
                                      : layThicknessOrOrdinate(type, method, given, out, picks, wcs, looking, dimension);
    out["origin"] = laid.at("position");
    out["value"] = laid.at("value");
    out["laid"] = std::move(laid);
    return out;
  }
  const Measured measured = measuredOf(type, method, picks);
  out["type"] = type;
  out["method"] = method;
  const Plane plane = chosenPlane(given, out, measured, wcs, looking);
  std::optional<Point> origin;
  if (given.contains("origin")) {
    origin = pointFrom(given["origin"], "the origin of a PMI");
  }
  if (given.contains("tolerance")) {
    dimension["tolerance"] = drawing::toleranceFrom(given["tolerance"], 0.0, method == "radius" ? "radius" : "aligned", false);
  }
  for (const char* key : {"before", "after"}) {
    if (given.contains(key)) {
      dimension[key] = drawing::appendedFrom(given[key]);
    }
  }
  if (given.contains("precision")) {
    dimension["precision"] = given["precision"];
  }
  Json laid = laidOnPlane(dimension, method, measured, plane, origin);
  out["plane"] = planeToJson(plane);
  out["origin"] = laid.at("position");
  out["value"] = laid.at("value");
  out["laid"] = std::move(laid);
  return out;
}

Json lastOf(const Json& laid) {
  Json last = {{"plane", laid.at("plane")}, {"origin", laid.at("origin")}, {"laid", laid.at("laid")}};
  if (laid.contains("value")) {
    last["value"] = laid["value"];
  }
  return last;
}

Listing listed(const Json& kept, const PartView& view, const kernel::Frame& wcs) {
  Listing out{Json::array(), kept, false};
  for (std::size_t k = 0; k < kept.size(); ++k) {
    const Json& pmi = kept[k];
    try {
      Json laid = lay(pmi, view, wcs, {}, kept);
      // The candidates are for the dialog placing a PMI; a listing of the kept ones goes without them.
      laid.erase("planes");
      Json last = lastOf(laid);
      if (pmi.value("last", Json()) != last) {
        out.kept[k]["last"] = std::move(last);
        out.changed = true;
      }
      out.pmi.push_back(std::move(laid));
    } catch (const kernel::interruption::Interrupted&) {
      throw;
    } catch (const std::exception& error) {
      Json lost = pmi;
      lost.erase("last");
      if (const Json last = pmi.value("last", Json()); last.is_object()) {
        // Retained: drawn where it was last laid out, a dimension with the value it last measured.
        lost.update(last);
        lost["retained"] = error.what();
      } else {
        lost["error"] = error.what();
      }
      out.pmi.push_back(std::move(lost));
    }
  }
  return out;
}

namespace {

using drawing::display::Item;

constexpr std::array<std::pair<const char*, const char*>, 8> standardViews{
    {{"trimetric", "Trimetric"}, {"isometric", "Isometric"}, {"top", "Top"}, {"front", "Front"}, {"right", "Right"}, {"back", "Back"}, {"bottom", "Bottom"}, {"left", "Left"}}};

// The vector `v` turned by the quaternion `q` (x, y, z, w), as the interface turns a camera.
Vec turned(const Json& q, const Vec& v) {
  const Vec axis{q[0].get<double>(), q[1].get<double>(), q[2].get<double>()};
  const double w = q[3].get<double>();
  const Vec t = cross(axis, v) * 2.0;
  return v + t * w + cross(axis, t);
}

// The model views seen from `toward`, the direction from the part to whoever looks at it.
std::vector<std::string> modelViewsFrom(const Vec& toward, const Json& named) {
  const auto along = [&](const Vec& other) { return dot(other, toward) > 0.0 && drawing::alongSight(dot(other, toward)); };
  std::vector<std::string> found;
  for (const auto& [name, label] : standardViews) {
    const kernel::ViewAxes axes = drawing::viewAxes(Json(name));
    if (along(cross(axes.right, axes.up))) {
      found.emplace_back(label);
    }
  }
  for (const Json& view : named) {
    if (view.contains("orientation") && view.contains("name") && along(unit(turned(view["orientation"], {0.0, 0.0, 1.0})))) {
      found.push_back(view["name"].get<std::string>());
    }
  }
  return found;
}

Item::Anchor swapped(Item::Anchor anchor) {
  if (anchor == Item::Anchor::Left) {
    return Item::Anchor::Right;
  }
  if (anchor == Item::Anchor::Right) {
    return Item::Anchor::Left;
  }
  return anchor;
}

// A plane seen square: its points taken to the sheet by a turn, a mirror when it is seen from behind, and the scale.
struct OnSheet {
  Point at;
  Point anchor;
  Point ex;
  Point ey;
  double scale = 1.0;
  bool mirrored = false;
  double turn = 0.0;

  Point direction(const Point& d) const { return {d[0] * ex[0] + d[1] * ey[0], d[0] * ex[1] + d[1] * ey[1]}; }
  Point point(const Point& p) const {
    const Point d = direction({p[0] - anchor[0], p[1] - anchor[1]});
    return {at[0] + scale * d[0], at[1] + scale * d[1]};
  }

  void map(Item& item, double widthRatio) const {
    for (Point& p : item.points) {
      p = point(p);
    }
    item.width *= widthRatio;
    if (item.kind == Item::Kind::Arc || item.kind == Item::Kind::Ellipse) {
      item.center = point(item.center);
      item.radius *= scale;
      item.minor *= scale;
      // The angles of an ellipse are parametric, from its major axis: only that axis turns.
      const double from = item.kind == Item::Kind::Ellipse ? 0.0 : turn;
      if (mirrored) {
        const double start = item.startAngle;
        item.startAngle = from - item.endAngle;
        item.endAngle = from - start;
        item.rotation = turn - item.rotation;
      } else {
        item.startAngle += from;
        item.endAngle += from;
        item.rotation += turn;
      }
    }
    if (item.kind == Item::Kind::Text) {
      // A text keeps the box it covers on the sheet but reads from the sheet: a mirrored one runs the other way
      // from the other end of its foot, and one upside down is turned half a turn, its foot moved to the top of its box.
      const double angle = item.angle * std::numbers::pi / 180.0;
      Point dx = direction({std::cos(angle), std::sin(angle)});
      Point dy = direction({-std::sin(angle), std::cos(angle)});
      Point foot = point(item.center);
      item.height *= scale;
      if (dx[0] * dy[1] - dx[1] * dy[0] < 0.0) {
        dx = {-dx[0], -dx[1]};
        item.anchor = swapped(item.anchor);
      }
      if (dx[0] < -0.2 || (std::abs(dx[0]) <= 0.2 && dx[1] < 0.0)) {
        foot = {foot[0] + item.height * dy[0], foot[1] + item.height * dy[1]};
        dx = {-dx[0], -dx[1]};
        item.anchor = swapped(item.anchor);
      }
      item.center = foot;
      item.angle = std::atan2(dx[1], dx[0]) * 180.0 / std::numbers::pi;
    }
  }
};

}  // namespace

Json inherited(const Json& listing, const Json& named, const std::string& filter, const drawing::Frame& frame, const Place& place, double thin) {
  if (filter != "modelView" && filter != "parallel") {
    throw std::invalid_argument("a view inherits the PMI of its model view (modelView) or those parallel to it (parallel)");
  }
  const Vec right = frame.axes.right;
  const Vec up = frame.axes.up;
  const Vec toward = cross(right, up);
  const auto placedDirection = [&](const Vec& origin, const Vec& d) { return place(origin + d) - place(origin); };
  std::vector<std::string> views;
  if (filter == "modelView") {
    // The model views are kept in the part: they turn with the part where it is placed.
    const Vec seenFrom{dot(placedDirection({}, {1.0, 0.0, 0.0}), toward), dot(placedDirection({}, {0.0, 1.0, 0.0}), toward), dot(placedDirection({}, {0.0, 0.0, 1.0}), toward)};
    views = modelViewsFrom(seenFrom, named);
  }
  Json out = Json::array();
  for (const Json& pmi : listing) {
    // A PMI retained in the model is removed from the views, as one deleted.
    if (!pmi.contains("plane") || !pmi.contains("laid") || pmi.contains("error") || pmi.contains("retained")) {
      continue;
    }
    const Json shownIn = pmi.value("views", Json::array());
    if (filter == "modelView" && !pmi.value("allViews", false) &&
        std::none_of(views.begin(), views.end(), [&](const std::string& view) { return std::find(shownIn.begin(), shownIn.end(), Json(view)) != shownIn.end(); })) {
      continue;
    }
    const Json& plane = pmi["plane"];
    const Vec origin = vectorFrom(plane.at("origin"), "the origin of a plane");
    const Vec x = unit(placedDirection(origin, vectorFrom(plane.at("xAxis"), "the X axis of a plane")));
    const Vec normal = unit(placedDirection(origin, vectorFrom(plane.at("normal"), "the normal of a plane")));
    const Vec y = cross(normal, x);
    if (!drawing::alongSight(dot(normal, toward))) {
      continue;
    }
    OnSheet onSheet;
    onSheet.anchor = pointFrom(pmi.at("origin"), "the origin of a PMI");
    const Vec at = place(origin) + x * onSheet.anchor[0] + y * onSheet.anchor[1];
    onSheet.at = frame.toSheet({dot(at, right), dot(at, up)});
    onSheet.ex = {dot(x, right), dot(x, up)};
    onSheet.ey = {dot(y, right), dot(y, up)};
    onSheet.scale = frame.scale;
    onSheet.mirrored = dot(normal, toward) < 0.0;
    onSheet.turn = std::atan2(onSheet.ex[1], onSheet.ex[0]) * 180.0 / std::numbers::pi;
    const Json& laid = pmi["laid"];
    std::vector<Item> items;
    double ratio = 1.0;
    if (laid.contains("items")) {
      for (const Json& item : laid["items"]) {
        items.push_back(drawing::display::fromJson(item));
      }
      ratio = thin / drawing::display::List{}.thin;
    } else {
      items = drawing::display::dimensionItems(laid, thin);
    }
    drawing::display::List drawn;
    for (Item& item : items) {
      onSheet.map(item, ratio);
      drawn.items.push_back(std::move(item));
    }
    Json entry = {{"name", pmi.at("name")}, {"type", pmi.at("type")}, {"items", drawing::display::toJson(drawn)["items"]}};
    out.push_back(std::move(entry));
  }
  return out;
}

namespace {

// The targets of the references of a PMI on the bodies of `view`; throws when one is not a face or an edge of a body.
std::vector<kernel::StepPmiTarget> targetsOf(const Json& refs, const PartView& view) {
  std::vector<kernel::StepPmiTarget> targets;
  const std::vector<Body>& bodies = view.bodies();
  for (const Json& ref : refs) {
    const kernel::Pick pick = view.pick(ref);
    const auto body = std::find_if(bodies.begin(), bodies.end(), [&](const Body& each) { return &each.solid == pick.solid; });
    if (body == bodies.end() || (pick.kind != kernel::EntityKind::Face && pick.kind != kernel::EntityKind::Edge)) {
      throw std::invalid_argument("a PMI is written to STEP on faces and edges of bodies");
    }
    targets.push_back({static_cast<std::size_t>(body - bodies.begin()), pick.kind == kernel::EntityKind::Edge, pick.id});
  }
  return targets;
}

// The plane of a laid PMI, where its text is, and what it is drawn with but its texts, in the model.
void presentationOf(const Json& pmi, kernel::StepPmi& out) {
  const Json& plane = pmi.at("plane");
  const Vec origin = vectorFrom(plane.at("origin"), "the origin of a plane");
  const Vec x = unit(vectorFrom(plane.at("xAxis"), "the X axis of a plane"));
  const Vec normal = unit(vectorFrom(plane.at("normal"), "the normal of a plane"));
  const Vec y = cross(normal, x);
  const auto at = [&](const Point& p) { return origin + x * p[0] + y * p[1]; };
  out.plane = kernel::Frame{origin, x, y, normal};
  out.text = at(pointFrom(pmi.at("origin"), "the origin of a PMI"));
  const Json& laid = pmi.at("laid");
  std::vector<Item> items;
  if (laid.contains("items")) {
    for (const Json& item : laid["items"]) {
      items.push_back(drawing::display::fromJson(item));
    }
  } else {
    items = drawing::display::dimensionItems(laid, drawing::display::List{}.thin);
  }
  for (const Item& item : items) {
    std::vector<Vec> line;
    if (item.kind == Item::Kind::Arc || item.kind == Item::Kind::Ellipse) {
      const double span = std::min(item.endAngle - item.startAngle, 360.0);
      const int pieces = std::max(8, static_cast<int>(std::ceil(std::abs(span) / 10.0)));
      for (int k = 0; k <= pieces; ++k) {
        line.push_back(at(drawing::display::pointAt(item, item.startAngle + span * k / pieces)));
      }
    } else if (item.kind != Item::Kind::Text) {
      for (const Point& p : item.points) {
        line.push_back(at(p));
      }
      if (!item.points.empty() && (item.closed || item.kind == Item::Kind::Arrow || item.kind == Item::Kind::Fill)) {
        line.push_back(at(item.points.front()));
      }
    }
    if (line.size() >= 2) {
      out.lines.push_back(std::move(line));
    }
  }
}

// Lower then upper deviation of the tolerance of a PMI dimension; nothing for a basic dimension.
std::optional<std::array<double, 2>> deviationsOf(const Json& tolerance) {
  const std::string type = tolerance.at("type").get<std::string>();
  const double upper = tolerance.value("upper", 0.0);
  const double lower = tolerance.value("lower", 0.0);
  if (type == "equalBilateral") {
    return std::array<double, 2>{-upper, upper};
  }
  if (type == "bilateral" || type == "limitsTwoLines") {
    return std::array<double, 2>{lower, upper};
  }
  if (type == "unilateralPlus") {
    return std::array<double, 2>{0.0, upper};
  }
  if (type == "unilateralMinus") {
    return std::array<double, 2>{lower, 0.0};
  }
  return std::nullopt;
}

// The modifiers of a row of a frame that STEP carries as such. A specified offset or a projected zone, which Open
// CASCADE does not write, and all around or all over, which its reader does not read back, have no faithful meaning there.
std::vector<std::string> stepModifiersOf(const Json& row, const Json& frame) {
  if (row.contains("unequal") || row.contains("projected") || frame.contains("around")) {
    throw std::invalid_argument("a specified offset or a projected zone is not written to STEP");
  }
  std::vector<std::string> modifiers;
  if (row.value("cz", false)) {
    modifiers.emplace_back("commonZone");
  }
  if (row.value("freeState", false)) {
    modifiers.emplace_back("freeState");
  }
  return modifiers;
}

kernel::StepPmi toleranceRowOf(const Json& row, const Json& frame, const std::vector<kernel::StepPmiTarget>& first) {
  kernel::StepPmi out;
  out.kind = kernel::StepPmi::Kind::Tolerance;
  out.characteristic = row.value("characteristic", frame.at("characteristic").get<std::string>());
  out.zone = row.value("zone", "");
  out.tolerance = std::stod(row.at("tolerance").get<std::string>());
  out.material = row.value("material", "");
  for (const Json& datum : row.value("datums", Json::array())) {
    out.datums.emplace_back(datum.at("letter").get<std::string>(), datum.value("modifier", ""));
  }
  out.modifiers = stepModifiersOf(row, frame);
  out.first = first;
  return out;
}

std::vector<kernel::StepPmi> stepPmiOf(const Json& pmi, const Json& listing, const PartView& view) {
  kernel::StepPmi out;
  const std::string type = pmi.at("type").get<std::string>();
  Json refs = pmi.value("refs", Json::array());
  if (const std::string dimension = pmi.value("dimension", ""); !dimension.empty() && attachable(type)) {
    // A symbol or a frame on a dimension is on what the dimension is on: a feature of size.
    const auto found = std::find_if(listing.begin(), listing.end(), [&](const Json& each) { return each.value("name", "") == dimension; });
    if (found == listing.end() || found->contains("error") || found->contains("retained")) {
      throw std::invalid_argument("the dimension of a symbol or a frame is gone");
    }
    refs = found->at("refs");
  }
  if (type == "linear" || type == "radial" || type == "angular" || type == "thickness" || type == "ordinate" || type == "arcLength") {
    const std::string method = pmi.at("method").get<std::string>();
    const std::vector<kernel::StepPmiTarget> targets = targetsOf(refs, view);
    if (type == "angular" || type == "thickness" || type == "ordinate") {
      out.dimension = type == "angular" ? "angle" : "distance";
      out.first = {targets.at(0)};
      out.second = {targets.at(1)};
    } else if (type == "radial") {
      out.dimension = method;
      out.first = targets;
    } else if (targets.size() == 2) {
      out.dimension = "distance";
      out.first = {targets[0]};
      out.second = {targets[1]};
    } else if (type == "arcLength" || (targets.size() == 1 && targets[0].edge && (method == "inferred" || method == "pointToPoint"))) {
      out.dimension = "length";
      out.first = targets;
    } else {
      throw std::invalid_argument("a dimension along an axis of its plane on one edge has no meaning in STEP");
    }
    // An ordinate dimension is signed along its axis; STEP carries the distance.
    out.value = std::abs(pmi.at("value").get<double>());
    if (pmi.contains("tolerance")) {
      out.deviations = deviationsOf(pmi["tolerance"]);
      out.limits = pmi["tolerance"].at("type") == "limitsTwoLines";
    }
    if (pmi.contains("precision")) {
      out.decimals = pmi["precision"].get<int>();
    }
  } else if (type == "datumFeature") {
    out.kind = kernel::StepPmi::Kind::Datum;
    out.letter = pmi.at("letter").get<std::string>();
    out.first = targetsOf(refs, view);
  } else if (type == "featureControlFrame") {
    // A composite frame's lower rows refine its first; Open CASCADE has no composite tolerance, and the rows
    // written apart would read as separate requirements.
    if (pmi.value("composite", false) || pmi.contains("between")) {
      throw std::invalid_argument("a composite frame or a between indicator is not written to STEP");
    }
    const std::vector<kernel::StepPmiTarget> first = targetsOf(refs, view);
    std::vector<kernel::StepPmi> rows{toleranceRowOf(pmi, pmi, first)};
    // Stacked rows are each a tolerance of their own on the same faces.
    for (const Json& row : pmi.value("segments", Json::array())) {
      rows.push_back(toleranceRowOf(row, pmi, first));
    }
    presentationOf(pmi, rows.front());
    return rows;
  } else {
    throw std::invalid_argument("a note, a datum target, a surface finish symbol, a chamfer dimension or a hole callout has no meaning that STEP carries here");
  }
  presentationOf(pmi, out);
  return {out};
}

}  // namespace

std::vector<kernel::StepPmi> forStep(const Json& listing, const PartView& view, std::size_t& left) {
  std::vector<kernel::StepPmi> out;
  for (const Json& pmi : listing) {
    if (pmi.contains("error") || pmi.contains("retained") || !pmi.contains("laid")) {
      ++left;
      continue;
    }
    try {
      std::vector<kernel::StepPmi> made = stepPmiOf(pmi, listing, view);
      out.insert(out.end(), std::make_move_iterator(made.begin()), std::make_move_iterator(made.end()));
    } catch (const kernel::interruption::Interrupted&) {
      throw;
    } catch (const std::exception&) {
      ++left;
    }
  }
  return out;
}

std::optional<Json> fromStep(const kernel::StepPmi& read, const std::function<Json(const kernel::StepPmiTarget&)>& reference) {
  Json refs = Json::array();
  for (const auto* targets : {&read.first, &read.second}) {
    for (const kernel::StepPmiTarget& target : *targets) {
      refs.push_back(reference(target));
    }
  }
  Json pmi = {{"refs", std::move(refs)}};
  if (read.kind == kernel::StepPmi::Kind::Dimension) {
    const bool radial = read.dimension == "diameter" || read.dimension == "radius";
    const bool angle = read.dimension == "angle";
    if (!radial && !angle && read.dimension != "length" && read.dimension != "distance") {
      return std::nullopt;
    }
    pmi["type"] = radial ? "radial" : angle ? "angular" : "linear";
    pmi["method"] = radial ? read.dimension : angle ? "angular" : "inferred";
    if (read.deviations) {
      const auto [lower, upper] = *read.deviations;
      const auto near = [](double a, double b) { return std::abs(a - b) <= tiny; };
      if (read.limits) {
        pmi["tolerance"] = {{"type", "limitsTwoLines"}, {"upper", upper}, {"lower", lower}};
      } else if (near(upper, -lower) && upper > 0.0) {
        pmi["tolerance"] = {{"type", "equalBilateral"}, {"upper", upper}};
      } else if (near(lower, 0.0) && upper > 0.0) {
        pmi["tolerance"] = {{"type", "unilateralPlus"}, {"upper", upper}};
      } else if (near(upper, 0.0) && lower < 0.0) {
        pmi["tolerance"] = {{"type", "unilateralMinus"}, {"lower", lower}};
      } else {
        pmi["tolerance"] = {{"type", "bilateral"}, {"upper", upper}, {"lower", lower}};
      }
    }
    if (read.decimals && *read.decimals >= 0 && *read.decimals <= 6) {
      pmi["precision"] = *read.decimals;
    }
  } else if (read.kind == kernel::StepPmi::Kind::Datum) {
    pmi["type"] = "datumFeature";
    pmi["letter"] = read.letter;
  } else {
    if (!(read.tolerance > 0.0)) {
      return std::nullopt;
    }
    pmi["type"] = "featureControlFrame";
    pmi["characteristic"] = read.characteristic;
    pmi["tolerance"] = drawing::display::number(read.tolerance);
    if (!read.zone.empty()) {
      pmi["zone"] = read.zone;
    }
    if (!read.material.empty()) {
      pmi["material"] = read.material;
    }
    for (const std::string& modifier : read.modifiers) {
      if (modifier == "commonZone") {
        pmi["cz"] = true;
      } else if (modifier == "freeState") {
        pmi["freeState"] = true;
      } else if (modifier == "allAround" || modifier == "allOver") {
        pmi["around"] = modifier;
      } else {
        return std::nullopt;
      }
    }
    Json datums = Json::array();
    for (const auto& [letter, material] : read.datums) {
      Json datum = {{"letter", letter}};
      if (!material.empty()) {
        datum["modifier"] = material;
      }
      datums.push_back(std::move(datum));
    }
    if (!datums.empty()) {
      pmi["datums"] = std::move(datums);
    }
  }
  if (read.plane) {
    const kernel::Frame& plane = *read.plane;
    pmi["plane"] = {{"origin", plane.origin}, {"normal", plane.normal}, {"xAxis", plane.x}};
    const Vec text = read.text ? *read.text : plane.origin;
    const Vec d = text - plane.origin;
    pmi["origin"] = Point{dot(d, plane.x), dot(d, plane.y)};
  }
  return pmi;
}

}  // namespace model::pmi
