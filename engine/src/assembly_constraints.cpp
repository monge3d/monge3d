// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "assembly_internal.hpp"
#include "stage_timing.hpp"

#include <algorithm>
#include <chrono>
#include <optional>
#include <numbers>

#include "assembly_solver.hpp"

// From the constraints an assembly stores to the equations the solver takes,
// and back to positions and a status for each constraint and component.

namespace model::assembly {

namespace {

constexpr double degree = std::numbers::pi / 180.0;

// A Fit whose two faces no longer have the same radius: the references are
// there, the constraint cannot hold.
struct Mismatch : std::runtime_error {
  using std::runtime_error::runtime_error;
};

bool hasDirection(const Geo& geo) {
  return geo.kind == Geo::Kind::Line || geo.kind == Geo::Kind::Plane || geo.kind == Geo::Kind::Circle || geo.kind == Geo::Kind::Cylinder;
}
bool hasAxis(const Geo& geo) { return geo.kind == Geo::Kind::Line || geo.kind == Geo::Kind::Circle || geo.kind == Geo::Kind::Cylinder; }
bool isPoint(const Geo& geo) { return geo.kind == Geo::Kind::Point || geo.kind == Geo::Kind::Sphere; }
bool isPlane(const Geo& geo) { return geo.kind == Geo::Kind::Plane; }
bool round(const Geo& geo) { return geo.kind == Geo::Kind::Cylinder || geo.kind == Geo::Kind::Circle || geo.kind == Geo::Kind::Sphere; }

// The orientation a Touch Align is made with: what Prefer Touch comes to for these two.
std::string effective(const std::string& orientation, const Geo& a, const Geo& b) {
  if (orientation != "preferTouch") {
    return orientation;
  }
  if (isPlane(a) && isPlane(b)) {
    return "touch";
  }
  return round(a) || round(b) ? "inferCenterAxis" : "align";
}

// The direction of a body that is furthest from an axis, made square to it:
// what tells how far the body is turned about that axis.
Vec3 acrossOf(const Placement& placement, const Vec3& axis) {
  const std::array<Vec3, 3> candidates{placement.x, placement.y, placement.z};
  const Vec3* best = &candidates[0];
  for (const Vec3& candidate : candidates) {
    if (std::abs(dot(candidate, axis)) < std::abs(dot(*best, axis)) - 1e-9) {
      best = &candidate;
    }
  }
  return unit(*best - axis * dot(*best, axis));
}

Vec3 turned(const Vec3& v, const Vec3& axis, double angle) {
  return v * std::cos(angle) + cross(axis, v) * std::sin(angle) + axis * (dot(axis, v) * (1.0 - std::cos(angle)));
}

struct End {
  Geo geo;
  int body = Equation::ground;
  Placement placement;
  // The component of the assembly it belongs to; 0 for the assembly itself.
  std::uint32_t component = 0;
};

class Builder {
 public:
  Builder(const End& a, const End& b, bool aligned, double scale) : a_(a), b_(b), sign_(aligned ? 1.0 : -1.0), scale_(scale) {}

  std::vector<Equation> take() { return std::move(equations_); }

  void parallel(double sign) { push(Equation::Kind::Parallel, a_, b_, 0.0, sign); }
  void parallel() { parallel(sign_); }
  void perpendicular() { push(Equation::Kind::Perpendicular, a_, b_); }
  void angle(double cosine) { push(Equation::Kind::Angle, a_, b_, cosine, sign_); }
  void coincident() { push(Equation::Kind::Coincident, a_, b_); }
  void pointDistance(double value) { push(Equation::Kind::PointDistance, a_, b_, value); }
  void skewDistance(double value) { push(Equation::Kind::SkewDistance, a_, b_, value); }
  // The plane or the line is the first end given, the point the second.
  void onPlane(const End& plane, const End& point, double value) { push(Equation::Kind::OnPlane, plane, point, value); }
  void onLine(const End& line, const End& point) { push(Equation::Kind::OnLine, line, point); }
  void lineDistance(const End& line, const End& point, double value) { push(Equation::Kind::LineDistance, line, point, value); }

  // Coaxial: the same line, in the sense given.
  void collinear() {
    parallel();
    onLine(a_, b_);
  }

  // The same place and the same orientation as when the two were bonded.
  void bonded(const Placement& relative) {
    const std::array<Vec3, 3> corners{Vec3{0.0, 0.0, 0.0}, Vec3{scale_, 0.0, 0.0}, Vec3{0.0, scale_, 0.0}};
    for (const Vec3& corner : corners) {
      Equation equation;
      equation.kind = Equation::Kind::Coincident;
      equation.a = a_.body;
      equation.b = b_.body;
      equation.pointA = placePoint(a_.placement, placePoint(relative, corner));
      equation.pointB = placePoint(b_.placement, corner);
      equations_.push_back(equation);
    }
  }

  // The middle of the first side in the plane through the middle of the second, across `normal`, a direction of `second`.
  void midPlane(const End& first, const End& firstOther, const End& second, const End& secondOther) {
    Equation equation;
    equation.kind = Equation::Kind::MidPlane;
    equation.a = first.body;
    equation.a2 = firstOther.body;
    equation.b = second.body;
    equation.b2 = secondOther.body;
    equation.pointA = first.geo.point;
    equation.pointA2 = firstOther.geo.point;
    equation.pointB = second.geo.point;
    equation.pointB2 = secondOther.geo.point;
    equation.directionB = second.geo.direction;
    equations_.push_back(equation);
  }

  void between(Equation::Kind kind, const End& first, const End& second, double sign = 1.0) { push(kind, first, second, 0.0, sign); }

  void turn(const End& axis, double angle) {
    Equation equation;
    equation.kind = Equation::Kind::Turn;
    equation.a = a_.body;
    equation.b = b_.body;
    equation.c = axis.body;
    equation.directionA = a_.geo.direction;
    equation.directionB = b_.geo.direction;
    equation.directionC = axis.geo.direction;
    equation.value = angle;
    equations_.push_back(equation);
  }

  void locked(double angle) {
    Equation equation;
    equation.kind = Equation::Kind::Parallel;
    equation.a = a_.body;
    equation.b = b_.body;
    equation.directionA = turned(acrossOf(a_.placement, a_.geo.direction), a_.geo.direction, angle);
    equation.directionB = acrossOf(b_.placement, b_.geo.direction);
    equations_.push_back(equation);
  }

 private:
  void push(Equation::Kind kind, const End& first, const End& second, double value = 0.0, double sign = 1.0) {
    equations_.push_back({kind, first.body, second.body, first.geo.point, first.geo.direction, second.geo.point, second.geo.direction, value, sign});
  }

  const End& a_;
  const End& b_;
  double sign_;
  double scale_;
  std::vector<Equation> equations_;
};

// The angle a body is turned about the common axis relative to the other, as an Align/Lock keeps it.
double lockAngle(const End& a, const End& b) {
  const Vec3 from = acrossOf(a.placement, a.geo.direction);
  const Vec3 to = acrossOf(b.placement, b.geo.direction);
  const Vec3 flat = to - a.geo.direction * dot(to, a.geo.direction);
  return norm(flat) < 1e-9 ? 0.0 : std::atan2(dot(a.geo.direction, cross(from, flat)), dot(from, flat));
}

const char* wordOf(const Geo& geo) {
  switch (geo.kind) {
    case Geo::Kind::Point: return "a point";
    case Geo::Kind::Line: return "a line";
    case Geo::Kind::Plane: return "a plane";
    case Geo::Kind::Circle: return "a circular edge";
    case Geo::Kind::Cylinder: return "a cylindrical face";
    case Geo::Kind::Sphere: return "a spherical face";
    case Geo::Kind::Component: return "a component";
  }
  return "geometry";
}

[[noreturn]] void cannot(const std::string& what, const Geo& a, const Geo& b, const std::string& takes) {
  throw std::runtime_error(what + " cannot be made between " + wordOf(a) + " and " + wordOf(b) + ": it takes " + takes);
}

// How far the surface of a round face lies from its axis or its centre.
double roundOf(const Geo& geo) { return geo.kind == Geo::Kind::Cylinder || geo.kind == Geo::Kind::Sphere ? geo.radius : 0.0; }

// How far apart the axes or the centres of two ends are, where the components are.
double separation(const Geo& a, const Geo& b) {
  const Vec3 w = b.point - a.point;
  if (hasAxis(a) && hasAxis(b)) {
    const Vec3 n = cross(a.direction, b.direction);
    return norm(n) < 1e-6 ? norm(w - a.direction * dot(w, a.direction)) : std::abs(dot(w, n)) / norm(n);
  }
  if (hasAxis(a)) {
    return norm(w - a.direction * dot(w, a.direction));
  }
  return hasAxis(b) ? norm(w - b.direction * dot(w, b.direction)) : norm(w);
}

// Whether a distance between two round faces, or from a point to one, is
// taken with one inside the other: a pin in its hole, a point within a bore.
bool insideNow(const Geo& a, const Geo& b) {
  const Geo& wide = roundOf(a) >= roundOf(b) ? a : b;
  const Geo& narrow = &wide == &a ? b : a;
  if (!(roundOf(wide) > 0.0) || isPlane(a) || isPlane(b)) {
    return false;
  }
  return (wide.hole || !(roundOf(narrow) > 0.0)) && separation(a, b) < roundOf(wide);
}

// What a plane, a line or a point of each end makes of a constraint that puts
// one on the other (`value` 0) or at a distance from it. A distance to a
// cylindrical or spherical face is taken to the face, not to its axis.
void positioned(Builder& builder, const End& a, const End& b, double value, bool distance, const std::string& what, bool inside = false,
                bool keptParallel = false) {
  const bool lineA = hasAxis(a.geo);
  const bool lineB = hasAxis(b.geo);
  const double ra = distance ? roundOf(a.geo) : 0.0;
  const double rb = distance ? roundOf(b.geo) : 0.0;
  const auto between = [&] {
    const double wanted = inside ? std::abs(ra - rb) - std::abs(value) : std::abs(value) + ra + rb;
    if (wanted < 0.0) {
      throw Mismatch("a distance of " + std::to_string(std::abs(value)) + " is more than the play between the two: " + std::to_string(std::abs(ra - rb)));
    }
    return wanted;
  };
  if (isPlane(a.geo) && isPlane(b.geo)) {
    builder.parallel();
    builder.onPlane(a, b, value);
  } else if (isPlane(a.geo) || isPlane(b.geo)) {
    const End& plane = isPlane(a.geo) ? a : b;
    const End& other = isPlane(a.geo) ? b : a;
    if (hasAxis(other.geo)) {
      builder.perpendicular();
    } else if (!isPoint(other.geo)) {
      cannot(what, a.geo, b.geo, "planes, lines, axes and points");
    }
    builder.onPlane(plane, other, std::signbit(value) ? value - ra - rb : value + ra + rb);
  } else if (lineA && lineB) {
    if (distance && keptParallel) {
      // The least distance between two lines jumps as they leave being parallel: two axes that were are kept so.
      builder.parallel();
      builder.lineDistance(a, b, between());
    } else if (distance) {
      builder.skewDistance(between());
    } else {
      builder.collinear();
    }
  } else if ((lineA && isPoint(b.geo)) || (lineB && isPoint(a.geo))) {
    const End& line = lineA ? a : b;
    const End& point = lineA ? b : a;
    if (distance) {
      builder.lineDistance(line, point, between());
    } else {
      builder.onLine(line, point);
    }
  } else if (isPoint(a.geo) && isPoint(b.geo)) {
    if (distance) {
      builder.pointDistance(between());
    } else {
      builder.coincident();
    }
  } else {
    cannot(what, a.geo, b.geo, "planes, lines, axes and points");
  }
}

bool sameRadius(const Geo& a, const Geo& b) { return std::abs(a.radius - b.radius) <= 1e-6 * std::max({a.radius, b.radius, 1.0}); }

// The objects of a constraint: `a` and `b`, the second object of each side of a
// Center (`a2`, `b2`), and the axis of an Orient Angle.
struct Ends {
  End a;
  End b;
  std::optional<End> a2;
  std::optional<End> b2;
  std::optional<End> axis;
  std::vector<std::uint32_t> pathA;
  std::vector<std::uint32_t> pathB;

  std::vector<End*> all() {
    std::vector<End*> list{&a, &b};
    for (std::optional<End>* extra : {&a2, &b2, &axis}) {
      if (*extra) {
        list.push_back(&**extra);
      }
    }
    return list;
  }
};

bool isOrient(const Json& constraint) { return constraint.value("type", "") == "angle" && constraint.value("subtype", "3d") == "orient"; }

// What a Center is made of: one object or two on each side.
void centred(Builder& builder, const Json& constraint, const Ends& ends) {
  const std::string subtype = constraint.value("subtype", "");
  const bool twoA = subtype == "2to1" || subtype == "2to2";
  const bool twoB = subtype == "1to2" || subtype == "2to2";
  if (!twoA && !twoB) {
    throw std::invalid_argument("a Center is 1to2, 2to1 or 2to2: one object or two on each side");
  }
  if (twoA != ends.a2.has_value() || twoB != ends.b2.has_value()) {
    throw std::invalid_argument("a Center " + subtype + " takes " + (twoA ? "a and a2" : "a") + ", then " + (twoB ? "b and b2" : "b"));
  }
  const End& a2 = ends.a2 ? *ends.a2 : ends.a;
  const End& b2 = ends.b2 ? *ends.b2 : ends.b;
  const auto usable = [](const Geo& geo) { return isPlane(geo) || hasAxis(geo) || isPoint(geo); };
  const auto alike = [](const Geo& one, const Geo& other) { return isPlane(one) == isPlane(other) && hasAxis(one) == hasAxis(other); };
  if (!usable(ends.a.geo) || !usable(a2.geo) || !usable(ends.b.geo) || !usable(b2.geo) || !alike(ends.a.geo, a2.geo) || !alike(ends.b.geo, b2.geo)) {
    throw std::runtime_error("a Center takes planar faces, datum planes, axes, cylindrical faces and points, the two objects of a side being of one kind");
  }
  // The middle plane is that of the side made of planes, across their normal.
  const bool planesB = isPlane(ends.b.geo);
  const bool planesA = isPlane(ends.a.geo);
  if (!planesA && !planesB) {
    throw std::runtime_error("a Center needs planar faces or datum planes on one side at least: the middle is taken across them");
  }
  if (planesB) {
    builder.midPlane(ends.a, a2, ends.b, b2);
  } else {
    builder.midPlane(ends.b, b2, ends.a, a2);
  }
  if (planesA && planesB) {
    builder.parallel();
  } else if (hasAxis(planesB ? ends.a.geo : ends.b.geo)) {
    builder.perpendicular();
  }
}

std::vector<Equation> equationsOf(const Json& constraint, const Ends& ends, double value, double scale) {
  const End& a = ends.a;
  const End& b = ends.b;
  const std::string type = constraint.at("type").get<std::string>();
  Builder builder(a, b, constraint.value("aligned", true), scale);
  const Geo& ga = a.geo;
  const Geo& gb = b.geo;
  if (type == "center") {
    centred(builder, constraint, ends);
  } else if (isOrient(constraint)) {
    if (!ends.axis || !hasAxis(ends.axis->geo)) {
      throw std::invalid_argument("an Orient Angle is measured about an axis: a straight edge, a datum axis, a circular edge or a cylindrical face");
    }
    if (!hasDirection(ga) || !hasDirection(gb)) {
      cannot("an Angle", ga, gb, "planar faces, datum planes, straight edges and axes");
    }
    const Vec3& about = ends.axis->geo.direction;
    if (norm(cross(ga.direction, about)) < 1e-6 || norm(cross(gb.direction, about)) < 1e-6) {
      throw std::runtime_error("the two objects of an Orient Angle must not lie along its axis: there is no angle to measure about it");
    }
    builder.turn(*ends.axis, value * degree);
  } else if (type == "touchAlign") {
    const std::string orientation = effective(constraint.value("orientation", "preferTouch"), ga, gb);
    // A point has no side to face: on it, a Touch puts one object on the other as an Align does.
    if (orientation == "touch" && (ga.kind == Geo::Kind::Point || gb.kind == Geo::Kind::Point)) {
      positioned(builder, a, b, 0.0, false, "a Touch");
    } else if (orientation == "touch") {
      const bool planeAndRound = (isPlane(ga) && (gb.kind == Geo::Kind::Cylinder || gb.kind == Geo::Kind::Sphere)) ||
                                 (isPlane(gb) && (ga.kind == Geo::Kind::Cylinder || ga.kind == Geo::Kind::Sphere));
      if (isPlane(ga) && isPlane(gb)) {
        builder.parallel();
        builder.onPlane(a, b, 0.0);
      } else if (planeAndRound) {
        // Tangent: the axis, or the centre, one radius outside the plane.
        const End& plane = isPlane(ga) ? a : b;
        const End& other = isPlane(ga) ? b : a;
        if (other.geo.kind == Geo::Kind::Cylinder) {
          builder.perpendicular();
        }
        builder.onPlane(plane, other, other.geo.radius);
      } else if ((ga.kind == Geo::Kind::Cylinder && gb.kind == Geo::Kind::Cylinder) || (ga.kind == Geo::Kind::Sphere && gb.kind == Geo::Kind::Sphere)) {
        const bool cylinders = ga.kind == Geo::Kind::Cylinder;
        const Geo& wide = ga.radius >= gb.radius ? ga : gb;
        const Geo& narrow = &wide == &ga ? gb : ga;
        const bool same = sameRadius(ga, gb);
        double apart = ga.radius + gb.radius;
        if (same && (wide.hole || narrow.hole || cylinders)) {
          // A pin that fills its hole, or two shafts of one radius, of which Monge3D makes what a Fit is.
          apart = 0.0;
        } else if (wide.hole && narrow.hole) {
          throw Mismatch("two holes of different radii cannot touch: use Align or Infer Center/Axis to put them on one axis");
        } else if (wide.hole) {
          // The pin in a larger hole lies against its wall: tangent from inside.
          apart = wide.radius - narrow.radius;
        } else if (narrow.hole) {
          throw Mismatch("a face of radius " + std::to_string(wide.radius) + " cannot touch the inside of a hole of radius " +
                         std::to_string(narrow.radius));
        }
        if (cylinders && apart == 0.0) {
          builder.collinear();
        } else if (cylinders) {
          builder.parallel();
          builder.lineDistance(a, b, apart);
        } else if (apart == 0.0) {
          builder.coincident();
        } else {
          builder.pointDistance(apart);
        }
      } else {
        cannot("a Touch", ga, gb, "two faces: planar, cylindrical or spherical");
      }
    } else if (orientation == "align" || orientation == "inferCenterAxis") {
      if (orientation == "inferCenterAxis" && (isPlane(ga) || isPlane(gb))) {
        cannot("Infer Center/Axis", ga, gb, "cylindrical, conical or spherical faces, circular edges and axes");
      }
      positioned(builder, a, b, 0.0, false, orientation == "align" ? "an Align" : "Infer Center/Axis");
    } else {
      throw std::invalid_argument("unknown orientation of a Touch Align: " + orientation);
    }
  } else if (type == "distance") {
    positioned(builder, a, b, value * (constraint.value("flip", false) ? -1.0 : 1.0), true, "a Distance", constraint.value("inside", false),
               constraint.value("parallel", false));
  } else if (type == "concentric") {
    if (ga.kind != Geo::Kind::Circle || gb.kind != Geo::Kind::Circle) {
      cannot("a Concentric", ga, gb, "two circular edges");
    }
    builder.coincident();
    builder.parallel();
  } else if (type == "parallel" || type == "perpendicular" || type == "angle") {
    if (!hasDirection(ga) || !hasDirection(gb)) {
      cannot(type == "parallel" ? "a Parallel" : type == "angle" ? "an Angle" : "a Perpendicular", ga, gb,
             "planar faces, datum planes, straight edges and axes");
    }
    if (type == "parallel") {
      builder.parallel();
    } else if (type == "perpendicular") {
      builder.perpendicular();
    } else if (std::abs(std::cos(value * degree)) > 1.0 - 1e-12) {
      // 0 or 180 degrees is a Parallel: as an angle its equation is flat where it holds.
      builder.parallel(constraint.value("aligned", true) == (std::cos(value * degree) > 0.0) ? 1.0 : -1.0);
    } else {
      builder.angle(std::cos(value * degree));
    }
  } else if (type == "fit") {
    const bool spheres = ga.kind == Geo::Kind::Sphere && gb.kind == Geo::Kind::Sphere;
    if (!spheres && (ga.kind != Geo::Kind::Cylinder || gb.kind != Geo::Kind::Cylinder)) {
      cannot("a Fit", ga, gb, "two cylindrical faces, or two spherical faces, of the same radius");
    }
    if (!sameRadius(ga, gb)) {
      throw Mismatch("the two faces of the Fit do not have the same radius: " + std::to_string(ga.radius) + " and " + std::to_string(gb.radius));
    }
    if (spheres) {
      builder.coincident();
    } else {
      builder.collinear();
    }
  } else if (type == "alignLock") {
    if (!hasAxis(ga) || !hasAxis(gb)) {
      cannot("an Align/Lock", ga, gb, "two axes: cylindrical faces, circular edges, straight edges or datum axes");
    }
    builder.collinear();
    builder.locked(constraint.contains("lock") ? constraint["lock"].get<double>() * degree : lockAngle(a, b));
  } else if (type == "bond") {
    if (ga.kind != Geo::Kind::Component || gb.kind != Geo::Kind::Component) {
      throw std::runtime_error("a Bond is made between two components");
    }
    builder.bonded(constraint.contains("relative") ? placementFrom(constraint["relative"]) : compose(inverse(a.placement), b.placement));
  } else {
    throw std::invalid_argument("unknown type of constraint: " + type);
  }
  return builder.take();
}

double valueOf(const Json& constraint, const Document& root) {
  const std::string type = constraint.value("type", "");
  if (type != "distance" && type != "angle") {
    return 0.0;
  }
  if (!constraint.contains("value")) {
    throw std::invalid_argument(type == "distance" ? "a Distance needs a value" : "an Angle needs a value");
  }
  const Json& value = constraint["value"];
  return value.is_string() ? root.evaluate(value.get<std::string>()) : value.get<double>();
}

bool needsTwo(const std::string& type) { return type != "fix"; }

// The keys under which a constraint refers to geometry.
constexpr std::array<const char*, 5> objectKeys{"a", "b", "a2", "b2", "axis"};

// Whether the two directions of a constraint are to point the same way,
// read from where the components are: the solution nearest to what is seen.
std::optional<bool> senseOf(const Json& constraint, const Geo& a, const Geo& b, double value) {
  const std::string type = constraint.at("type").get<std::string>();
  if (type == "touchAlign" && isPlane(a) && isPlane(b)) {
    return effective(constraint.value("orientation", "preferTouch"), a, b) != "touch";
  }
  if (type == "center") {
    return isPlane(a) && isPlane(b) ? std::optional<bool>(dot(a.direction, b.direction) >= 0.0) : std::nullopt;
  }
  if (type == "perpendicular" || type == "bond" || type == "fix" || isOrient(constraint) || !hasDirection(a) || !hasDirection(b)) {
    return std::nullopt;
  }
  // A line laid in a plane, or a cylinder against one, has no sense to choose.
  if (type == "touchAlign" && (isPlane(a) || isPlane(b))) {
    return std::nullopt;
  }
  const bool axes = type == "distance" && hasAxis(a) && hasAxis(b) && constraint.value("parallel", false);
  if (type == "distance" && !(isPlane(a) && isPlane(b)) && !axes) {
    return std::nullopt;
  }
  const double cosine = dot(a.direction, b.direction);
  if (type == "angle") {
    return cosine * std::cos(value * degree) >= 0.0;
  }
  return cosine >= 0.0;
}

Ends endsOf(const Json& assembly, const Document& root, const std::vector<Occurrence>& occurrences, const Parts& parts, const Json& constraint) {
  Ends ends;
  const auto endAt = [&](const char* key, std::vector<std::uint32_t>* path) {
    const Side side = sideOf(assembly, occurrences, parts, constraint.at(key));
    if (const std::string chase = followsItsSource(*side.occurrence, side.ref, root, parts); !chase.empty()) {
      throw Mismatch(chase);
    }
    if (path != nullptr) {
      *path = side.occurrence->path;
    }
    return End{geoOf(side), Equation::ground, side.occurrence->placement, side.occurrence->path.empty() ? 0 : side.occurrence->path.front()};
  };
  ends.a = endAt("a", &ends.pathA);
  if (needsTwo(constraint.at("type").get<std::string>())) {
    if (!constraint.contains("b")) {
      throw std::invalid_argument("this constraint is made between two objects");
    }
    ends.b = endAt("b", &ends.pathB);
  }
  if (constraint.at("type") == "center") {
    if (constraint.contains("a2")) {
      ends.a2 = endAt("a2", nullptr);
    }
    if (constraint.contains("b2")) {
      ends.b2 = endAt("b2", nullptr);
    }
  }
  if (isOrient(constraint)) {
    if (!constraint.contains("axis")) {
      throw std::invalid_argument("an Orient Angle is measured about an axis: give it as axis");
    }
    ends.axis = endAt("axis", nullptr);
  }
  return ends;
}

double scaleOf(const std::vector<Vec3>& points) {
  if (points.empty()) {
    return 100.0;
  }
  Vec3 low = points.front();
  Vec3 high = points.front();
  for (const Vec3& point : points) {
    for (std::size_t k = 0; k < 3; ++k) {
      low[k] = std::min(low[k], point[k]);
      high[k] = std::max(high[k], point[k]);
    }
  }
  return std::clamp(norm(high - low), 1.0, 1e6);
}

Json freedomToJson(const Freedom& freedom) {
  Json rotations = Json::array();
  for (const Rotation& rotation : freedom.rotations) {
    rotations.push_back({{"axis", rotation.axis}, {"point", rotation.point}});
  }
  return {{"count", freedom.count}, {"translations", freedom.translations}, {"rotations", std::move(rotations)}};
}

// A point given by three numbers or by a reference to geometry that has one.
Vec3 pointOf(const Json& assembly, const std::vector<Occurrence>& occurrences, const Parts& parts, const Json& source, const char* what) {
  if (source.is_array()) {
    if (source.size() != 3) {
      throw std::invalid_argument(std::string(what) + " is given by three numbers or by a reference");
    }
    return {source[0].get<double>(), source[1].get<double>(), source[2].get<double>()};
  }
  const Geo geo = geoOf(sideOf(assembly, occurrences, parts, source));
  if (geo.kind == Geo::Kind::Plane || geo.kind == Geo::Kind::Component) {
    throw std::invalid_argument(std::string(what) + " must be a point, a vertex, the centre of a circular edge or of a sphere, or a point of an axis");
  }
  return geo.point;
}

Vec3 directionOf(const Json& assembly, const std::vector<Occurrence>& occurrences, const Parts& parts, const Json& source, const char* what) {
  if (source.is_array()) {
    return unit(pointOf(assembly, occurrences, parts, source, what));
  }
  const Geo geo = geoOf(sideOf(assembly, occurrences, parts, source));
  if (!hasDirection(geo)) {
    throw std::invalid_argument(std::string(what) + " must be a direction: three numbers, a straight edge, an axis or a planar face");
  }
  return geo.direction;
}

}  // namespace

Json solve(Json& assembly, const Document& root, const Parts& parts, const SolveRequest& request) {
  std::optional<timing::Stage> stage(std::in_place, "solve.prepare");
  Json constraintStatus = Json::object();
  Json componentStatus = Json::object();
  Json status = {{"solved", true}, {"outcome", "solved"}, {"dof", 0}, {"analysed", true}, {"timedOut", false}, {"grounded", true}, {"notices", Json::array()}};
  if (!assembly.is_object()) {
    status["constraints"] = constraintStatus;
    status["components"] = componentStatus;
    return status;
  }
  for (const char* list : {"components", "constraints"}) {
    if (!assembly.contains(list) || !assembly[list].is_array()) {
      assembly[list] = Json::array();
    }
  }
  stage.emplace("solve.walk");
  const auto occurrences = walk(assembly, root, parts);
  stage.emplace("solve.ends");
  const auto mark = [&](std::uint32_t id, const char* state, const std::string& message) {
    constraintStatus[std::to_string(id)] = {{"status", state}, {"message", message}};
  };

  // Fixed components first: they are ground to every other constraint.
  std::set<std::uint32_t> fixed;
  bool grounded = false;
  for (const Json& constraint : assembly["constraints"]) {
    if (constraint.at("type") != "fix" || constraint.value("suppressed", false)) {
      continue;
    }
    const auto id = constraint.at("id").get<std::uint32_t>();
    try {
      const Side side = sideOf(assembly, occurrences, parts, constraint.at("a"));
      if (side.occurrence->path.size() != 1) {
        throw std::runtime_error("only a component of this assembly can be fixed");
      }
      fixed.insert(side.occurrence->path.front());
      grounded = true;
      mark(id, "solved", "");
    } catch (const Inactive& reason) {
      mark(id, "inactive", reason.what());
    } catch (const kernel::GeometryFault&) {
      throw;
    } catch (const std::exception& reason) {
      mark(id, "lost", reason.what());
    }
  }

  Problem problem;
  std::map<std::uint32_t, int> bodyOf;
  for (const Json& component : assembly["components"]) {
    const auto id = component.at("id").get<std::uint32_t>();
    // An instance of a pattern is where its pattern puts it: ground, like a fixed component.
    if (component.value("suppressed", false) || fixed.contains(id) || patterned(component) || (request.only && !request.only->contains(id))) {
      continue;
    }
    bodyOf[id] = static_cast<int>(problem.poses.size());
    problem.poses.push_back(placementFrom(component.at("transform")));
    const auto weight = request.weights.find(id);
    problem.weights.push_back(weight != request.weights.end() ? weight->second : 1.0);
  }

  // What each constraint is made of, before the scale that turns it into equations is known.
  struct Pending {
    std::uint32_t id = 0;
    const Json* constraint = nullptr;
    Ends ends;
    double value = 0.0;
  };
  std::vector<Pending> pending;
  std::map<std::uint32_t, std::vector<std::uint32_t>> touching;
  std::set<std::uint32_t> inError;
  bool conflict = false;
  std::vector<Vec3> points;
  for (const Json& constraint : assembly["constraints"]) {
    const auto id = constraint.at("id").get<std::uint32_t>();
    if (constraint.value("suppressed", false)) {
      mark(id, "suppressed", "");
      continue;
    }
    if (constraint.at("type") == "fix") {
      continue;
    }
    try {
      Pending entry{id, &constraint, endsOf(assembly, root, occurrences, parts, constraint), valueOf(constraint, root)};
      for (End* end : entry.ends.all()) {
        const auto found = bodyOf.find(end->component);
        end->body = found != bodyOf.end() ? found->second : Equation::ground;
        points.push_back(end->geo.point);
        if (end->component != 0) {
          touching[end->component].push_back(id);
        } else {
          grounded = true;
        }
      }
      // Built once with any scale: a constraint that cannot be made says so now.
      equationsOf(constraint, entry.ends, entry.value, 1.0);
      pending.push_back(std::move(entry));
    } catch (const Inactive& reason) {
      mark(id, "inactive", reason.what());
    } catch (const Mismatch& reason) {
      mark(id, "conflicting", reason.what());
      inError.insert(id);
      conflict = true;
    } catch (const kernel::GeometryFault&) {
      throw;
    } catch (const std::exception& reason) {
      mark(id, "lost", reason.what());
      inError.insert(id);
    }
  }
  problem.scale = scaleOf(points);
  for (const Pending& entry : pending) {
    problem.constraints.push_back({entry.id, equationsOf(*entry.constraint, entry.ends, entry.value, problem.scale)});
  }

  double seconds = request.seconds;
  if (request.deadline) {
    seconds = std::chrono::duration<double>(*request.deadline - std::chrono::steady_clock::now()).count();
  }
  stage.emplace("solve.solver");
  const Solution solution = assembly::solve(problem, {request.analyse, std::max(seconds, 0.0), request.classify});
  stage.emplace("solve.status");
  for (const auto& [id, body] : bodyOf) {
    const Placement& before = problem.poses[static_cast<std::size_t>(body)];
    const Placement& after = solution.poses[static_cast<std::size_t>(body)];
    double change = norm(after.origin - before.origin);
    change = std::max({change, norm(after.x - before.x), norm(after.y - before.y)});
    // A component the solve left where it was keeps its numbers to the last digit.
    if (change > 1e-12) {
      componentIn(assembly, id)["transform"] = placementToJson(after);
    }
  }
  bool unsolved = false;
  for (const Pending& entry : pending) {
    const bool conflicting = std::binary_search(solution.conflicting.begin(), solution.conflicting.end(), entry.id);
    const bool stopped = std::binary_search(solution.unsolved.begin(), solution.unsolved.end(), entry.id);
    const bool redundant = std::binary_search(solution.redundant.begin(), solution.redundant.end(), entry.id);
    if (stopped) {
      inError.insert(entry.id);
      unsolved = true;
      mark(entry.id, "notConverged",
           solution.timedOut ? "the time given to the solve ran out before a position was found where this constraint holds: nothing says it cannot hold"
                             : "no position was found where this constraint holds with the others, starting from where the components are; "
                               "that does not show there is none: move a component nearer to where it should be and solve again");
    } else if (conflicting) {
      inError.insert(entry.id);
      conflict = true;
      mark(entry.id, "conflicting", "this constraint cannot hold together with the others: the components keep the position the others give them");
    } else {
      mark(entry.id, redundant ? "redundant" : "solved", redundant ? "this constraint removes no freedom that the others leave" : "");
    }
  }

  const bool analysed = !request.analyse || solution.analysed;
  int moving = 0;
  for (const Json& component : assembly["components"]) {
    const auto id = component.at("id").get<std::uint32_t>();
    Json entry = Json::object();
    const auto body = bodyOf.find(id);
    const auto constraints = touching.find(id);
    bool error = false;
    for (const Json& constraint : assembly["constraints"]) {
      const auto constraintId = constraint.at("id").get<std::uint32_t>();
      if (!inError.contains(constraintId)) {
        continue;
      }
      for (const char* key : objectKeys) {
        if (constraint.contains(key) && constraint[key].is_object() && constraint[key].contains("occurrence") &&
            constraint[key]["occurrence"].is_array() && !constraint[key]["occurrence"].empty() && constraint[key]["occurrence"][0] == id) {
          error = true;
        }
      }
    }
    entry["error"] = error;
    if (component.value("suppressed", false)) {
      entry["position"] = "suppressed";
    } else if (fixed.contains(id) || patterned(component)) {
      entry["position"] = "fixed";
      entry["dof"] = freedomToJson({});
    } else if (constraints == touching.end()) {
      ++moving;
      entry["position"] = "unconstrained";
      if (body != bodyOf.end() && solution.analysed && static_cast<std::size_t>(body->second) < solution.freedoms.size()) {
        entry["dof"] = freedomToJson(solution.freedoms[static_cast<std::size_t>(body->second)]);
      }
    } else if (body != bodyOf.end() && solution.analysed && static_cast<std::size_t>(body->second) < solution.freedoms.size()) {
      ++moving;
      const Freedom& freedom = solution.freedoms[static_cast<std::size_t>(body->second)];
      entry["dof"] = freedomToJson(freedom);
      entry["position"] = freedom.count == 0 ? "fullyConstrained" : "partiallyConstrained";
    } else {
      // Not worked out: saying partly constrained, or no freedom, would be a guess.
      ++moving;
      entry["position"] = "notAnalysed";
    }
    componentStatus[std::to_string(id)] = std::move(entry);
  }
  status["solved"] = inError.empty();
  status["outcome"] = unsolved ? "notConverged" : conflict ? "conflicting" : !inError.empty() ? "lost" : "solved";
  // Of the assembly as a whole: components that can only move together count once.
  status["dof"] = solution.analysed ? Json(solution.dof) : Json();
  status["analysed"] = analysed && solution.analysed;
  if (request.analyse && !solution.analysed) {
    status["notAnalysed"] = solution.tooLarge ? "size" : "time";
    status["notices"].push_back(solution.tooLarge
                                    ? "The freedoms and the redundant constraints were not worked out: too many components are tied together for the analysis."
                                    : "The freedoms and the redundant constraints were not worked out: the time given to the solve ran out.");
  }
  status["timedOut"] = solution.timedOut;
  // With nothing held, the whole assembly floats.
  status["grounded"] = grounded || moving == 0;
  if (!grounded && moving > 0) {
    status["notices"].push_back("No component is fixed: the assembly as a whole can still move. Fix one component, usually the first.");
  }
  status["constraints"] = std::move(constraintStatus);
  status["components"] = std::move(componentStatus);
  return status;
}

Json prepareConstraint(const Json& assembly, const Document& root, const Parts& parts, Json constraint) {
  const std::string type = constraint.at("type").get<std::string>();
  for (const char* key : objectKeys) {
    if (constraint.contains(key)) {
      constraint[key] = persistentReference(assembly, root, parts, constraint[key]);
    }
  }
  const auto occurrences = walk(assembly, root, parts);
  if (type == "fix") {
    const Side side = sideOf(assembly, occurrences, parts, constraint.at("a"));
    if (!side.ref.is_null() || side.occurrence->path.size() != 1) {
      throw std::invalid_argument("a Fix is put on a component of this assembly");
    }
    constraint.erase("b");
    return constraint;
  }
  if (type == "touchAlign" && !constraint.contains("orientation")) {
    constraint["orientation"] = "preferTouch";
  }
  Ends ends = endsOf(assembly, root, occurrences, parts, constraint);
  std::set<std::uint32_t> components;
  for (const End* end : ends.all()) {
    components.insert(end->component);
  }
  if (components.size() == 1 && *components.begin() == 0) {
    throw std::invalid_argument("a constraint positions components: one of its two objects at least must belong to a component");
  }
  if (components.size() == 1) {
    throw std::invalid_argument("the two objects of a constraint belong to the same component: nothing could move");
  }
  const double value = valueOf(constraint, root);
  if (type == "bond") {
    if (ends.pathA.size() != 1 || ends.pathB.size() != 1) {
      throw std::invalid_argument("a Bond is made between two components of this assembly");
    }
    constraint["relative"] = placementToJson(compose(inverse(ends.a.placement), ends.b.placement));
  }
  if (type == "distance" && hasAxis(ends.a.geo) && hasAxis(ends.b.geo) && !constraint.contains("parallel")) {
    constraint["parallel"] = norm(cross(ends.a.geo.direction, ends.b.geo.direction)) < 1e-6;
  }
  const auto sense = senseOf(constraint, ends.a.geo, ends.b.geo, value);
  const bool forced = type == "touchAlign" && isPlane(ends.a.geo) && isPlane(ends.b.geo);
  if (!sense) {
    constraint.erase("aligned");
  } else if (forced || !constraint.contains("aligned")) {
    constraint["aligned"] = *sense;
  }
  if (type == "distance" && !constraint.contains("inside") && insideNow(ends.a.geo, ends.b.geo)) {
    constraint["inside"] = true;
  }
  if (type == "alignLock" && !constraint.contains("lock")) {
    // The sense is settled first: the angle is read between the axes as they will be.
    End b = ends.b;
    if (!constraint.value("aligned", true)) {
      b.geo.direction = b.geo.direction * -1.0;
    }
    constraint["lock"] = lockAngle(ends.a, b) / degree;
  }
  equationsOf(constraint, ends, value, 1.0);
  return constraint;
}

namespace {

// A turn by `angle` radians about the line through `through` along the unit `along`.
Placement turnAbout(const Vec3& through, const Vec3& along, double angle) {
  Placement step;
  step.x = turned({1.0, 0.0, 0.0}, along, angle);
  step.y = turned({0.0, 1.0, 0.0}, along, angle);
  step.z = turned({0.0, 0.0, 1.0}, along, angle);
  step.origin = through - placeDirection(step, through);
  return step;
}

// A coordinate system of a motion: numbers, a whole component (its absolute system), or a
// datum coordinate system, of a component or of the assembly, read by its X and Y axes.
Placement csysOf(const Json& assembly, const std::vector<Occurrence>& occurrences, const Parts& parts, const Json& source, const char* what) {
  if (source.contains("origin") || source.contains("x") || source.contains("matrix")) {
    return placementFrom(source);
  }
  if (source.contains("occurrence") && !source.contains("ref")) {
    return sideOf(assembly, occurrences, parts, source).occurrence->placement;
  }
  const auto axisOf = [&](const char* name) {
    Json reference = source;
    Json& inner = reference.contains("ref") ? reference["ref"] : reference;
    if (inner.value("type", "") == "datum") {
      inner["name"] = name;
    } else {
      inner["axis"] = name;
    }
    const Geo geo = geoOf(sideOf(assembly, occurrences, parts, reference));
    if (geo.kind != Geo::Kind::Line) {
      throw std::invalid_argument(std::string(what) + " must be a coordinate system: a component, a datum coordinate system or numbers");
    }
    return geo;
  };
  const Geo x = axisOf("X");
  const Geo y = axisOf("Y");
  Placement placed;
  placed.origin = x.point;
  placed.x = unit(x.direction);
  placed.y = unit(y.direction - placed.x * dot(y.direction, placed.x));
  placed.z = cross(placed.x, placed.y);
  return placed;
}

// Any unit direction square to `v`.
Vec3 squareTo(const Vec3& v) {
  const Vec3 other = std::abs(v[0]) < 0.9 ? Vec3{1.0, 0.0, 0.0} : Vec3{0.0, 1.0, 0.0};
  return unit(cross(v, other));
}

}  // namespace

Placement motionStep(const Json& assembly, const Document& root, const Parts& parts, const Json& motion, double share) {
  const auto occurrences = walk(assembly, root, parts);
  const std::string type = motion.at("type").get<std::string>();
  const auto point = [&](const char* key) { return pointOf(assembly, occurrences, parts, motion.at(key), key); };
  const auto direction = [&](const char* key, const char* what) { return directionOf(assembly, occurrences, parts, motion.at(key), what); };
  Placement step;
  if (type == "distance") {
    step.origin = direction("vector", "the vector") * (motion.at("distance").get<double>() * share);
  } else if (type == "delta") {
    Vec3 delta = point("delta");
    if (motion.value("relativeTo", "absolute") == "wcs") {
      const kernel::Frame& wcs = root.wcs();
      delta = Vec3(wcs.x) * delta[0] + Vec3(wcs.y) * delta[1] + Vec3(wcs.normal) * delta[2];
    }
    step.origin = delta * share;
  } else if (type == "pointToPoint") {
    step.origin = (point("to") - point("from")) * share;
  } else if (type == "angle") {
    const Json& axis = motion.at("axis");
    Vec3 through;
    Vec3 along;
    if (axis.is_object() && axis.contains("direction")) {
      along = directionOf(assembly, occurrences, parts, axis["direction"], "the direction of the axis");
      through = axis.contains("point") ? pointOf(assembly, occurrences, parts, axis["point"], "the point of the axis") : Vec3{};
    } else {
      const Geo geo = geoOf(sideOf(assembly, occurrences, parts, axis));
      if (!hasAxis(geo)) {
        throw std::invalid_argument("the axis of the turn must be a straight edge, an axis, a circular edge or a cylindrical face");
      }
      along = geo.direction;
      through = geo.point;
    }
    step = turnAbout(through, along, motion.at("angle").get<double>() * degree * share);
  } else if (type == "threePoints") {
    // The turn about the vector through the pivot that brings the start point round to the end point, both seen square to the vector.
    const Vec3 along = direction("vector", "the vector");
    const Vec3 pivot = point("pivot");
    const Vec3 start = point("start") - pivot;
    const Vec3 end = point("end") - pivot;
    const Vec3 from = start - along * dot(start, along);
    const Vec3 to = end - along * dot(end, along);
    if (norm(from) < 1e-9 || norm(to) < 1e-9) {
      throw std::invalid_argument("the start and end points must lie off the axis through the pivot point");
    }
    step = turnAbout(pivot, along, std::atan2(dot(cross(from, to), along), dot(from, to)) * share);
  } else if (type == "alignAxis") {
    const Vec3 from = direction("from", "the From Vector");
    const Vec3 to = direction("to", "the To Vector");
    const Vec3 pivot = motion.contains("pivot") ? point("pivot") : Vec3{};
    const Vec3 across = cross(from, to);
    const double angle = std::atan2(norm(across), dot(from, to)) * share;
    if (angle > 1e-12) {
      step = turnAbout(pivot, norm(across) > 1e-12 ? unit(across) : squareTo(from), angle);
    }
  } else if (type == "csysToCsys") {
    step = compose(csysOf(assembly, occurrences, parts, motion.at("to"), "the To CSYS"), inverse(csysOf(assembly, occurrences, parts, motion.at("from"), "the From CSYS")));
    if (share < 1.0) {
      step = partOfStep(step, share);
    }
  } else {
    throw std::invalid_argument("unknown motion: " + type + " (distance, angle, pointToPoint, delta, threePoints, alignAxis or csysToCsys)");
  }
  return step;
}

Placement moved(const Json& assembly, const Document& root, const Parts& parts, const Json& motion, const Placement& from) {
  return compose(motionStep(assembly, root, parts, motion), from);
}

Placement partOfStep(const Placement& step, double share) {
  // A rigid step is a screw: a turn about one axis and a slide along it. A share of it takes the
  // same share of each, so that a turn about a pivot passes through the positions in between.
  const double trace = step.x[0] + step.y[1] + step.z[2];
  const double angle = std::acos(std::clamp((trace - 1.0) / 2.0, -1.0, 1.0));
  Placement part;
  if (angle < 1e-9) {
    part.origin = step.origin * share;
    return part;
  }
  Vec3 axis{step.y[2] - step.z[1], step.z[0] - step.x[2], step.x[1] - step.y[0]};
  if (norm(axis) < 1e-9) {
    // A half turn: the axis is the column of R + I of largest length.
    const std::array<Vec3, 3> columns{Vec3{step.x[0] + 1.0, step.x[1], step.x[2]}, Vec3{step.y[0], step.y[1] + 1.0, step.y[2]},
                                      Vec3{step.z[0], step.z[1], step.z[2] + 1.0}};
    axis = *std::max_element(columns.begin(), columns.end(), [](const Vec3& a, const Vec3& b) { return norm(a) < norm(b); });
  }
  axis = unit(axis);
  const Vec3 origin = step.origin;
  const double slide = dot(origin, axis);
  const Vec3 square = origin - axis * slide;
  const Vec3 centre = (square + cross(axis, square) * (1.0 / std::tan(angle / 2.0))) * 0.5;
  part = turnAbout(centre, axis, angle * share);
  part.origin = part.origin + axis * (slide * share);
  return part;
}

}  // namespace model::assembly
