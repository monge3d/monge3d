// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "features.hpp"
#include "mass.hpp"

#include <algorithm>
#include <cmath>
#include <limits>
#include <numbers>

namespace model::replay {

namespace {

void store(Context& ctx, kernel::Curve curve) {
  Json& info = ctx.feature.info;
  info["length"] = curve.length();
  info["closed"] = curve.closed();
  info["edges"] = curve.edgeNames();
  info["vertices"] = curve.vertexNames();
  if (const auto ends = curve.ends()) {
    info["start"] = (*ends)[0];
    info["end"] = (*ends)[1];
  }
  if (const auto plane = curve.plane()) {
    info["frame"] = frameToJson(*plane);
  }
  ctx.state.curves.insert_or_assign(ctx.feature.id, std::move(curve));
}

Vec projected(const Vec& point, const kernel::Frame& plane) {
  return minus(point, scaled(plane.normal, dot(minus(point, plane.origin), plane.normal)));
}

// The plane a curve is drawn parallel to: the one given, or the XY plane.
kernel::Frame supportOf(Context& ctx, const Json& params) {
  return params.contains("plane") ? ctx.plane(params["plane"], "its support plane") : kernel::Frame{};
}

// The axis of a circle taken with its first component that is not null, among
// z, y and x, positive, and the direction angles on it are measured from: the
// X axis of the world projected onto its plane, or the Y axis when X is its axis.
kernel::Frame angularFrame(const kernel::EdgeGeometry& circle) {
  Vec axis = circle.direction;
  for (const std::size_t k : {2U, 1U, 0U}) {
    if (std::abs(axis[k]) > 1e-9) {
      axis = scaled(axis, axis[k] < 0.0 ? -1.0 : 1.0);
      break;
    }
  }
  Vec zero = minus(Vec{1.0, 0.0, 0.0}, scaled(axis, axis[0]));
  if (length(zero) < 1e-9) {
    zero = minus(Vec{0.0, 1.0, 0.0}, scaled(axis, axis[1]));
  }
  zero = unit(zero, "the circle");
  return {circle.point, zero, cross(axis, zero), axis};
}

Vec onCircle(const Wire& wire, double angle) {
  if (wire.curve.edgeNames().size() != 1 || wire.curve.edgeGeometry(1).kind != kernel::EdgeGeometry::Kind::Circle) {
    throw std::runtime_error("an angle is taken on an arc or on a circle");
  }
  const auto circle = wire.curve.edgeGeometry(1);
  const kernel::Frame frame = angularFrame(circle);
  const Vec at = plus(circle.point, scaled(turned(frame.x, frame.normal, angle), circle.radius));
  if (wire.curve.nearestTo(at).distance > 1e-6) {
    throw std::runtime_error("the arc does not reach that angle");
  }
  return at;
}

// A segment long enough to cross everything a box holds, through a point along a direction.
kernel::Curve probe(const Vec& through, const Vec& direction, const std::array<Vec, 2>& box) {
  const double reach = length(minus(box[1], box[0])) + length(minus(scaled(plus(box[0], box[1]), 0.5), through)) + 1.0;
  return kernel::Curve::segment(minus(through, scaled(direction, reach)), plus(through, scaled(direction, reach)), "probe");
}

Vec nearestOf(const std::vector<Vec>& points, const Vec& to) {
  return *std::min_element(points.begin(), points.end(),
                           [&](const Vec& a, const Vec& b) { return length(minus(a, to)) < length(minus(b, to)); });
}

bool straight(const kernel::Curve& curve) {
  return curve.edgeNames().size() == 1 && curve.edgeGeometry(1).kind == kernel::EdgeGeometry::Kind::Line;
}

// Where a curve meets a plane, a face or another curve.
std::vector<Vec> meeting(Context& ctx, const Wire& curve, const Json& other, const std::string& what) {
  if (ctx.designatesCurve(other)) {
    const Wire second = ctx.wire(other, what);
    auto points = curve.curve.meetingPoints(second.curve);
    if (points.empty() && straight(curve.curve) && straight(second.curve) &&
        length(cross(curve.curve.edgeGeometry(1).direction, second.curve.edgeGeometry(1).direction)) < 1e-9) {
      throw std::runtime_error("the two lines are parallel: they do not meet");
    }
    if (points.empty()) {
      throw std::runtime_error("the two curves do not meet");
    }
    return points;
  }
  std::vector<Vec> points;
  if (other.value("type", "") == "face") {
    const auto on = ctx.entity(other, kernel::EntityKind::Face, what);
    points = curve.curve.meetingPoints(on.body->solid, on.id);
  } else {
    points = curve.curve.meetingPoints(ctx.plane(other, what));
  }
  if (points.empty()) {
    throw std::runtime_error("the curve does not meet " + what);
  }
  return points;
}

void applyPointOfType(Context& ctx, const std::string& type, Vec& at) {
  const Json& params = ctx.feature.params;
  if (type == "coordinates") {
    Json ref = {{"type", "point"}, {"at", params.at("at")}};
    for (const char* key : {"csys", "frame"}) {
      if (params.contains(key)) {
        ref[key] = params[key];
      }
    }
    at = ctx.point(ref, "at");
  } else if (type == "expression") {
    at = ctx.expressions.tripleOf(params.at("expression").get<std::string>(), "point");
  } else if (type == "centroid" && params.contains("occurrences")) {
    // Bodies of components are out of this part's reach: the session measures them and settles `at`.
    at = ctx.vec(params.at("at"), "at");
  } else if (type == "centroid") {
    const Json densities = params.value("densities", Json::object());
    std::vector<mass::Piece> pieces;
    for (const Json& target : params.at("targets")) {
      const std::string name = target.get<std::string>();
      const auto& bodies = ctx.state.bodies;
      const auto found = std::find_if(bodies.begin(), bodies.end(), [&](const Body& body) { return body.name == name; });
      if (found == bodies.end()) {
        throw std::runtime_error("the body " + name + " is missing or suppressed");
      }
      pieces.push_back(mass::pieceOf(found->solid.massProperties(), densities.value(name, mass::defaultDensity)));
    }
    at = mass::centreOf(pieces);
  } else if (type == "existing") {
    at = ctx.point(params.at("point"), "point");
    const auto shape = params.value("offsetType", "rectangular");
    if (shape == "alongVector") {
      const Vec along = unit(ctx.axis(params.at("offsetVector"), "the vector of the offset").direction, "the vector of the offset");
      const double distance = ctx.num(params, "distance");
      at = {at[0] + along[0] * distance, at[1] + along[1] * distance, at[2] + along[2] * distance};
    } else if (shape == "alongCurve") {
      // The point is first brought onto the curve, then moved along it, towards its end for a positive distance.
      const Wire wire = ctx.wire(params.at("offsetCurve"), "the curve of the offset");
      if (wire.curve.edgeNames().size() != 1) {
        throw std::invalid_argument("the curve of the offset is made of several edges: the offset runs along one of them");
      }
      const double whole = wire.curve.edgeGeometry(1).length;
      const double run = params.contains("percent") ? whole * ctx.num(params, "percent") / 100.0 : ctx.num(params, "distance");
      const double reached = wire.curve.nearestTo(at).arcLength + run;
      if (reached < -1e-9 || reached > whole + 1e-9) {
        throw std::runtime_error("the offset runs off the curve, which is " + std::to_string(whole) + " long");
      }
      at = wire.curve.edgePlaceAt(1, std::clamp(reached, 0.0, whole)).point;
    } else if (params.contains("offset")) {
      Vec shift = ctx.vec(params["offset"], "offset");
      // Cylindrical: radius, angle from X towards Y, height along Z; spherical: radius, angle about Z, angle up from XY.
      if (shape == "cylindrical" || shape == "spherical") {
        const double turn = shift[1] * std::numbers::pi / 180.0;
        const double rise = shape == "spherical" ? shift[2] * std::numbers::pi / 180.0 : 0.0;
        const double flat = shift[0] * std::cos(rise);
        shift = {flat * std::cos(turn), flat * std::sin(turn), shape == "spherical" ? shift[0] * std::sin(rise) : shift[2]};
      } else if (shape != "rectangular") {
        throw std::invalid_argument("an offset is rectangular, cylindrical, spherical, along a vector or along a curve");
      }
      kernel::Frame axes;
      if (params.contains("csys")) {
        const auto system = ctx.state.systems.find(params["csys"].at("id").get<std::uint32_t>());
        if (system == ctx.state.systems.end()) {
          throw std::runtime_error("the coordinate system the offset is given in is missing or suppressed");
        }
        axes = system->second;
      } else if (params.contains("frame")) {
        axes = frameFromJson(params["frame"]);
      }
      axes.origin = at;
      at = placed(axes, shift);
    }
  } else if (type == "centre") {
    const Json& object = params.at("object");
    if (object.value("type", "") == "face") {
      const auto on = ctx.entity(object, kernel::EntityKind::Face, "the face it is the centre of");
      const auto face = on.body->solid.faceGeometry(on.id);
      if (face.kind != kernel::FaceGeometry::Kind::Sphere) {
        throw std::runtime_error("only a spherical face has a centre");
      }
      at = face.point;
    } else {
      const Wire wire = ctx.wire(object, "the curve it is the centre of");
      if (wire.curve.edgeNames().size() != 1 || wire.curve.edgeGeometry(1).kind != kernel::EdgeGeometry::Kind::Circle) {
        throw std::runtime_error("only an arc or a circle has a centre");
      }
      at = wire.curve.edgeGeometry(1).point;
    }
  } else if (type == "angleOnArc") {
    at = onCircle(ctx.wire(params.at("curve"), "the arc it is on"), ctx.num(params, "angle"));
  } else if (type == "quadrant") {
    const auto quadrant = params.value("quadrant", 0);
    if (quadrant < 0 || quadrant > 3) {
      throw std::invalid_argument("a quadrant is 0, 1, 2 or 3, counted from the zero of the angles of the circle");
    }
    at = onCircle(ctx.wire(params.at("curve"), "the arc it is on"), 90.0 * quadrant);
  } else if (type == "onCurve") {
    const Wire wire = ctx.wire(params.at("curve"), "the curve it is on");
    at = ctx.along(wire, params, "the curve it is on").place.point;
  } else if (type == "onFace") {
    const auto on = ctx.entity(params.at("face"), kernel::EntityKind::Face, "the face it is on");
    at = on.body->solid.facePointAt(on.id, ctx.numOr(params, "u", 50.0) / 100.0, ctx.numOr(params, "v", 50.0) / 100.0).point;
  } else if (type == "splinePole" || type == "splineDefiningPoint") {
    const Wire wire = ctx.wire(params.at("curve"), "the spline it is on");
    std::vector<Vec> candidates;
    for (std::uint32_t edge = 1; edge <= wire.curve.edgeNames().size(); ++edge) {
      auto found = wire.curve.edgeSplinePoints(edge);
      auto& points = type == "splinePole" ? found.poles : found.knots;
      candidates.insert(candidates.end(), points.begin(), points.end());
    }
    if (candidates.empty()) {
      throw std::runtime_error(type == "splinePole" ? "only a spline has poles" : "only a spline has defining points");
    }
    at = params.contains("near") ? nearestOf(candidates, ctx.point(params["near"], "near")) : candidates.front();
  } else if (type == "between") {
    const Vec first = ctx.point(params.at("point"), "point");
    const Vec second = ctx.point(params.at("point2"), "point2");
    if (length(minus(second, first)) < 1e-9) {
      throw std::runtime_error("the two points are the same: there is nothing between them");
    }
    at = plus(first, scaled(minus(second, first), ctx.numOr(params, "percent", 50.0) / 100.0));
  } else if (type == "intersection") {
    const Json& first = params.at("object");
    const Json& second = params.at("object2");
    const bool swapped = !ctx.designatesCurve(first);
    if (swapped && !ctx.designatesCurve(second)) {
      throw std::invalid_argument("an intersection point needs a curve at least: two surfaces meet along a curve");
    }
    const Wire curve = ctx.wire(swapped ? second : first, "its first object");
    const auto points = meeting(ctx, curve, swapped ? first : second, "its second object");
    at = params.contains("near") ? nearestOf(points, ctx.point(params["near"], "near")) : points.front();
    ctx.feature.info["solutions"] = points.size();
  } else if (type == "projection") {
    const Vec from = ctx.point(params.at("point"), "point");
    const Json& onto = params.at("onto");
    const std::optional<Vec> direction =
        params.contains("direction") ? std::optional(unit(ctx.axis(params["direction"], "the direction of projection").direction, "the direction"))
                                     : std::nullopt;
    if (ctx.designatesCurve(onto)) {
      const Wire wire = ctx.wire(onto, "the curve it is projected onto");
      at = wire.curve.nearestTo(from).point;
    } else if (onto.value("type", "") == "face") {
      const auto on = ctx.entity(onto, kernel::EntityKind::Face, "the face it is projected onto");
      if (direction) {
        const auto hits = probe(from, *direction, on.body->solid.bounds(kernel::EntityKind::Face, on.id)).meetingPoints(on.body->solid, on.id);
        if (hits.empty()) {
          throw std::runtime_error("the point does not land on the face in that direction");
        }
        at = nearestOf(hits, from);
      } else {
        at = on.body->solid.nearestOnFace(on.id, from).point;
      }
    } else {
      const kernel::Frame plane = ctx.plane(onto, "the plane it is projected onto");
      const Vec along = direction.value_or(plane.normal);
      if (std::abs(dot(along, plane.normal)) < 1e-9) {
        throw std::runtime_error("the direction of projection is parallel to the plane: the point never reaches it");
      }
      at = minus(from, scaled(along, dot(minus(from, plane.origin), plane.normal) / dot(along, plane.normal)));
    }
  } else {
    throw std::invalid_argument("unknown type of point: " + type);
  }
}

// Where a limit of a line lies along it, measured from its point.
double lineLimit(Context& ctx, const Json& params, const char* key, const Vec& from, const Vec& along, double fallback) {
  if (!params.contains(key)) {
    return fallback;
  }
  const Json& source = params[key];
  if (!source.is_object()) {
    return ctx.num(params, key);
  }
  const auto type = source.value("type", "value");
  if (type == "value") {
    return ctx.num(source, "value", std::string(key) + ".");
  }
  if (type == "atPoint") {
    return fallback;
  }
  if (type != "untilSelected") {
    throw std::invalid_argument("the limit of a line is a value, atPoint or untilSelected");
  }
  const Json& object = source.at("object");
  const std::string what = std::string("the object the line runs ") + (std::string(key) == "start" ? "from" : "to");
  const auto alongOf = [&](const Vec& point) { return dot(minus(point, from), along); };
  if (ctx.designatesCurve(object)) {
    const Wire wire = ctx.wire(object, what);
    const auto hits = probe(from, along, wire.curve.bounds()).meetingPoints(wire.curve);
    if (hits.empty()) {
      throw std::runtime_error("the line does not meet " + what);
    }
    return alongOf(nearestOf(hits, plus(from, scaled(along, fallback))));
  }
  const auto type2 = object.is_object() ? object.value("type", "") : "";
  if (type2 == "face") {
    const auto on = ctx.entity(object, kernel::EntityKind::Face, what);
    const auto hits = probe(from, along, on.body->solid.bounds(kernel::EntityKind::Face, on.id)).meetingPoints(on.body->solid, on.id);
    if (hits.empty()) {
      throw std::runtime_error("the line does not meet " + what);
    }
    return alongOf(nearestOf(hits, plus(from, scaled(along, fallback))));
  }
  if (designatesPlane(ctx, object, what) || type2 == "frame") {
    const kernel::Frame plane = ctx.plane(object, what);
    if (std::abs(dot(along, plane.normal)) < 1e-9) {
      throw std::runtime_error("the line is parallel to " + what + ": it never reaches it");
    }
    return dot(minus(plane.origin, from), plane.normal) / dot(along, plane.normal);
  }
  // A point limits the line where it projects onto it.
  return alongOf(ctx.point(object, std::string(key) + ".object"));
}

// The circle through three points, its x axis towards the first and its normal such that it runs from the first through the second to the third.
struct Circumcircle {
  kernel::Frame frame;
  double radius = 0.0;
  // Where the third point lies on it, in degrees from the first.
  double end = 0.0;
};

Circumcircle through(const Vec& a, const Vec& b, const Vec& c) {
  const Vec ab = minus(b, a);
  const Vec ac = minus(c, a);
  const Vec normal = cross(ab, ac);
  if (length(ab) < 1e-9 || length(ac) < 1e-9 || length(minus(c, b)) < 1e-9) {
    throw std::runtime_error("two of the three points are the same point");
  }
  if (length(normal) < 1e-9 * length(ab) * length(ac)) {
    throw std::runtime_error("the three points are in line: no arc passes through them");
  }
  const double n2 = dot(normal, normal);
  const Vec centre = plus(a, scaled(plus(scaled(cross(normal, ab), dot(ac, ac)), scaled(cross(ac, normal), dot(ab, ab))), 1.0 / (2.0 * n2)));
  Circumcircle circle;
  circle.radius = length(minus(a, centre));
  circle.frame.origin = centre;
  circle.frame.normal = unit(normal, "the arc");
  circle.frame.x = unit(minus(a, centre), "the arc");
  circle.frame.y = cross(circle.frame.normal, circle.frame.x);
  circle.end = std::atan2(dot(minus(c, centre), circle.frame.y), dot(minus(c, centre), circle.frame.x)) / degree;
  if (circle.end <= 0.0) {
    circle.end += 360.0;
  }
  return circle;
}

std::vector<Json> listOf(const Json& refs) {
  if (refs.is_array()) {
    return {refs.begin(), refs.end()};
  }
  return {refs};
}

}  // namespace

void applyPoint(Context& ctx) {
  Vec at{};
  applyPointOfType(ctx, ctx.feature.params.value("type", "coordinates"), at);
  ctx.state.points.insert_or_assign(ctx.feature.id, at);
  ctx.feature.info["point"] = at;
}

void applyLine(Context& ctx) {
  const Json& params = ctx.feature.params;
  const auto type = params.value("type", "twoPoints");
  Vec from{};
  Vec along{};
  // Where the line ends when its end limit is left at its point.
  std::optional<double> reach;
  if (type == "twoPoints") {
    const Json& points = params.at("points");
    if (!points.is_array() || points.size() != 2) {
      throw std::invalid_argument("two points are needed");
    }
    from = ctx.point(points[0], "points.0");
    const Vec to = ctx.point(points[1], "points.1");
    if (length(minus(to, from)) < 1e-9) {
      throw std::runtime_error("the two points are the same: the line would have no length");
    }
    along = unit(minus(to, from), "the line");
    reach = length(minus(to, from));
  } else if (type == "pointAndDirection") {
    const kernel::Axis direction = ctx.axis(params.at("direction"), "its direction");
    from = params.contains("point") ? ctx.point(params["point"], "point") : direction.point;
    along = unit(direction.direction, "its direction");
  } else if (type == "tangent") {
    // From a point to where a line through it touches a circle, in the plane of the circle.
    from = ctx.point(params.at("point"), "point");
    const Wire wire = ctx.wire(params.at("curve"), "the curve it is tangent to");
    if (wire.curve.edgeNames().size() != 1 || wire.curve.edgeGeometry(1).kind != kernel::EdgeGeometry::Kind::Circle) {
      throw std::runtime_error("a tangent line is drawn to an arc or to a circle");
    }
    const auto circle = wire.curve.edgeGeometry(1);
    const Vec out = minus(from, circle.point);
    if (std::abs(dot(out, circle.direction)) > 1e-6) {
      throw std::runtime_error("the point is not in the plane of the circle: no line through it is tangent to the circle");
    }
    const double away = length(out);
    if (away < circle.radius + 1e-9) {
      throw std::runtime_error("the point is inside the circle, or on it: no line from it is tangent to the circle");
    }
    const double opening = std::acos(circle.radius / away) / degree;
    const Vec touch = plus(circle.point, scaled(turned(scaled(out, 1.0 / away), circle.direction,
                                                       params.value("alternate", false) ? -opening : opening),
                                                circle.radius));
    if (wire.curve.nearestTo(touch).distance > 1e-6) {
      throw std::runtime_error("the arc does not reach the point where the line would touch it");
    }
    along = unit(minus(touch, from), "the line");
    reach = length(minus(touch, from));
  } else if (type == "normalToFace") {
    const Vec given = ctx.point(params.at("point"), "point");
    const Json& face = params.at("face");
    if (face.value("type", "") == "face") {
      const auto on = ctx.entity(face, kernel::EntityKind::Face, "the face it is normal to");
      const auto nearest = on.body->solid.nearestOnFace(on.id, given);
      from = nearest.point;
      along = nearest.normal;
    } else {
      const kernel::Frame plane = ctx.plane(face, "the plane it is normal to");
      from = projected(given, plane);
      along = plane.normal;
    }
  } else if (type == "atAngle") {
    from = ctx.point(params.at("point"), "point");
    const kernel::Axis reference = ctx.axis(params.at("reference"), "the line the angle is measured from");
    Vec normal{};
    if (params.contains("plane")) {
      normal = ctx.plane(params["plane"], "its support plane").normal;
    } else {
      normal = cross(reference.direction, minus(from, reference.point));
      if (length(normal) < 1e-9) {
        throw std::runtime_error("the point is on the line the angle is measured from: a support plane must say which way the line turns");
      }
      normal = unit(normal, "the plane");
    }
    const Vec flat = minus(reference.direction, scaled(normal, dot(reference.direction, normal)));
    if (length(flat) < 1e-9) {
      throw std::runtime_error("the line the angle is measured from is normal to the support plane");
    }
    along = turned(unit(flat, "the line"), normal, ctx.num(params, "angle"));
  } else {
    throw std::invalid_argument("unknown type of line: " + type);
  }
  if (!reach && !params.contains("end") && !params.contains("length")) {
    throw std::invalid_argument("the parameter end is missing: a line from a point along a direction needs a limit or a length");
  }
  const double start = lineLimit(ctx, params, "start", from, along, 0.0);
  const double end = params.contains("length") ? start + ctx.num(params, "length") : lineLimit(ctx, params, "end", from, along, reach.value_or(0.0));
  if (!(std::abs(end - start) > 1e-9)) {
    throw std::runtime_error("the line would have no length: its two limits are at the same place");
  }
  ctx.feature.info["direction"] = along;
  store(ctx, kernel::Curve::segment(plus(from, scaled(along, start)), plus(from, scaled(along, end)), "line"));
}

void applyArc(Context& ctx) {
  const Json& params = ctx.feature.params;
  const bool circle = ctx.feature.type == "circle";
  const auto type = params.value("type", circle ? "centreRadius" : "threePoints");
  kernel::Frame frame;
  double radius = 0.0;
  double start = 0.0;
  double end = 360.0;
  if (type == "threePoints") {
    Vec first{};
    Vec second{};
    Vec third{};
    if (params.contains("points")) {
      const Json& points = params["points"];
      if (!points.is_array() || points.size() != 3) {
        throw std::invalid_argument("three points are needed");
      }
      first = ctx.point(points[0], "points.0");
      second = ctx.point(points[1], "points.1");
      third = ctx.point(points[2], "points.2");
    } else {
      first = ctx.point(params.at("startPoint"), "startPoint");
      second = ctx.point(params.at("midPoint"), "midPoint");
      third = ctx.point(params.at("endPoint"), "endPoint");
    }
    const Circumcircle found = through(first, second, third);
    frame = found.frame;
    radius = found.radius;
    end = found.end;
  } else if (type == "centre") {
    // A centre, a point the arc starts at and a point that says where it ends, counter-clockwise seen against the normal.
    const Vec centre = ctx.point(params.at("center"), "center");
    const Vec from = ctx.point(params.at("startPoint"), "startPoint");
    const Vec to = ctx.point(params.at("endPoint"), "endPoint");
    radius = length(minus(from, centre));
    if (radius < 1e-9) {
      throw std::runtime_error("the start point is the centre: the arc would have no radius");
    }
    Vec normal{};
    if (params.contains("plane")) {
      normal = ctx.plane(params["plane"], "its support plane").normal;
      if (std::abs(dot(minus(from, centre), normal)) > 1e-6) {
        throw std::runtime_error("the start point is not in the support plane through the centre");
      }
    } else {
      normal = cross(minus(from, centre), minus(to, centre));
      if (length(normal) < 1e-9 * radius) {
        throw std::runtime_error("the centre and the two points are in line: a support plane must say which way the arc turns");
      }
      normal = unit(normal, "the arc");
    }
    frame = {centre, scaled(minus(from, centre), 1.0 / radius), cross(normal, scaled(minus(from, centre), 1.0 / radius)), normal};
    const Vec flat = minus(minus(to, centre), scaled(normal, dot(minus(to, centre), normal)));
    if (length(flat) < 1e-9) {
      throw std::runtime_error("the end point is on the axis of the arc: it does not say where the arc ends");
    }
    end = std::atan2(dot(flat, frame.y), dot(flat, frame.x)) / degree;
    if (end <= 1e-9) {
      end += 360.0;
    }
  } else if (type == "centreRadius") {
    if (params.contains("axis")) {
      const kernel::Axis axis = ctx.axis(params["axis"], "its axis");
      frame = kernel::planeFrame(axis.point, axis.direction);
      frame.origin = params.contains("center") ? ctx.point(params["center"], "center") : axis.point;
    } else {
      frame = supportOf(ctx, params);
      frame.origin = params.contains("center") ? ctx.point(params["center"], "center") : frame.origin;
    }
    radius = params.contains("diameter") ? ctx.num(params, "diameter") / 2.0 : ctx.num(params, "radius");
    if (!circle) {
      start = ctx.numOr(params, "startAngle", 0.0);
      end = ctx.numOr(params, "endAngle", 360.0);
    }
  } else {
    throw std::invalid_argument("unknown type of " + ctx.feature.type + ": " + type);
  }
  if (circle || params.value("full", false)) {
    start = 0.0;
    end = 360.0;
  } else if (params.value("complement", false)) {
    if (end - start > 360.0 - 1e-9) {
      throw std::runtime_error("a whole circle has no complement");
    }
    const double drawn = end - start;
    start = end;
    end = start + 360.0 - drawn;
  }
  if (!(radius > 1e-9)) {
    throw std::invalid_argument("the radius must be strictly positive");
  }
  ctx.feature.info["center"] = frame.origin;
  ctx.feature.info["radius"] = radius;
  store(ctx, kernel::Curve::arc(frame, radius, start, end, ctx.feature.type));
}

void applyRectangle(Context& ctx) {
  const Json& params = ctx.feature.params;
  const auto type = params.value("type", "twoPoints");
  kernel::Frame frame = supportOf(ctx, params);
  std::array<double, 2> low{};
  std::array<double, 2> high{};
  if (type == "twoPoints") {
    // The plane through the first corner; the second is projected onto it.
    frame.origin = ctx.point(params.at("point"), "point");
    const Vec across = minus(ctx.point(params.at("point2"), "point2"), frame.origin);
    const std::array<double, 2> to{dot(across, frame.x), dot(across, frame.y)};
    low = {std::min(0.0, to[0]), std::min(0.0, to[1])};
    high = {std::max(0.0, to[0]), std::max(0.0, to[1])};
  } else if (type == "originAndSize") {
    frame.origin = params.contains("origin") ? ctx.point(params["origin"], "origin") : frame.origin;
    const double angle = ctx.numOr(params, "angle", 0.0);
    frame.x = turned(frame.x, frame.normal, angle);
    frame.y = turned(frame.y, frame.normal, angle);
    high = {ctx.num(params, "width"), ctx.num(params, "height")};
  } else {
    throw std::invalid_argument("unknown type of rectangle: " + type);
  }
  if (!(high[0] - low[0] > 1e-9 && high[1] - low[1] > 1e-9)) {
    throw std::runtime_error("the rectangle would have no width or no height: its two corners are in line with an axis of its plane");
  }
  const std::array<Vec, 4> corners{lifted(frame, low[0], low[1]), lifted(frame, high[0], low[1]), lifted(frame, high[0], high[1]),
                                   lifted(frame, low[0], high[1])};
  store(ctx, kernel::Curve::polygon(corners, true, "side:", frame));
}

void applyPolygon(Context& ctx) {
  const Json& params = ctx.feature.params;
  kernel::Frame frame = supportOf(ctx, params);
  frame.origin = params.contains("center") ? ctx.point(params["center"], "center") : frame.origin;
  const double counted = ctx.num(params, "sides");
  if (counted < 3.0 || counted > 1000.0 || std::abs(counted - std::round(counted)) > 1e-9) {
    throw std::invalid_argument("the number of sides of a polygon is a whole number, from 3 to 1000");
  }
  const auto sides = static_cast<int>(std::lround(counted));
  const double half = std::numbers::pi / sides;
  const auto size = params.value("sizeType", "inscribedRadius");
  double radius = 0.0;
  if (size == "inscribedRadius") {
    radius = ctx.num(params, "radius") / std::cos(half);
  } else if (size == "circumscribedRadius") {
    radius = ctx.num(params, "radius");
  } else if (size == "sideLength") {
    radius = ctx.num(params, "sideLength") / (2.0 * std::sin(half));
  } else {
    throw std::invalid_argument("the size of a polygon is its inscribedRadius, its circumscribedRadius or its sideLength");
  }
  if (!(radius > 1e-9)) {
    throw std::invalid_argument("the size of a polygon must be strictly positive");
  }
  const double angle = ctx.numOr(params, "angle", 0.0);
  std::vector<Vec> corners;
  corners.reserve(static_cast<std::size_t>(sides));
  for (int k = 0; k < sides; ++k) {
    corners.push_back(plus(frame.origin, scaled(turned(frame.x, frame.normal, angle + 360.0 * k / sides), radius)));
  }
  ctx.feature.info["circumscribedRadius"] = radius;
  store(ctx, kernel::Curve::polygon(corners, true, "side:", frame));
}

void applyHelix(Context& ctx) {
  const Json& params = ctx.feature.params;
  kernel::Axis axis = params.contains("axis") ? ctx.axis(params["axis"], "its axis") : kernel::Axis{};
  if (params.contains("point")) {
    axis.point = ctx.point(params["point"], "point");
  }
  kernel::Frame frame = kernel::planeFrame(axis.point, axis.direction);
  frame.origin = axis.point;
  const double startAngle = ctx.numOr(params, "startAngle", 0.0);
  frame.x = turned(frame.x, frame.normal, startAngle);
  frame.y = turned(frame.y, frame.normal, startAngle);
  const double radius = params.contains("radius") ? ctx.num(params, "radius") : ctx.num(params, "diameter") / 2.0;
  const double pitch = ctx.num(params, "pitch");
  if (!(pitch > 1e-9)) {
    throw std::invalid_argument("the pitch of a helix must be strictly positive");
  }
  const double turns = params.contains("turns") ? ctx.num(params, "turns") : ctx.num(params, "height") / pitch;
  const auto hand = params.value("handedness", "right");
  if (hand != "right" && hand != "left") {
    throw std::invalid_argument("a helix is right-handed or left-handed");
  }
  ctx.feature.info["turns"] = turns;
  ctx.feature.info["height"] = turns * pitch;
  store(ctx, kernel::Curve::helix(frame, radius, pitch, turns, hand == "left", "helix"));
}

void applySpline(Context& ctx) {
  const Json& params = ctx.feature.params;
  const bool byPoles = params.value("poles", false);
  const int degree = params.value("degree", 3);
  if (!byPoles && degree != 3) {
    throw std::invalid_argument("a spline through points is of degree 3");
  }
  const Json& given = params.at("points");
  if (!given.is_array()) {
    throw std::invalid_argument("the points of a spline are a list");
  }
  std::vector<Vec> points;
  points.reserve(given.size());
  for (std::size_t k = 0; k < given.size(); ++k) {
    points.push_back(ctx.point(given[k], "points." + std::to_string(k)));
  }
  if (byPoles) {
    if (params.contains("startTangent") || params.contains("endTangent") || params.value("closed", false)) {
      throw std::invalid_argument("a spline by its poles is open and takes no end tangent");
    }
    if (degree < 1 || points.size() != static_cast<std::size_t>(degree) + 1) {
      throw std::invalid_argument("a spline by its poles has one pole more than its degree");
    }
    store(ctx, kernel::Curve::bezier(points, "spline"));
    return;
  }
  const auto tangent = [&](const char* key) -> std::optional<Vec> {
    if (!params.contains(key)) {
      return std::nullopt;
    }
    return ctx.axis(params[key], std::string("its ") + (std::string(key) == "startTangent" ? "start" : "end") + " tangent").direction;
  };
  store(ctx, kernel::Curve::spline(points, tangent("startTangent"), tangent("endTangent"), params.value("closed", false), "spline"));
}

void applyProjectCurve(Context& ctx) {
  const Json& params = ctx.feature.params;
  const Wire source = ctx.wires(params.at("curves"), "a curve it projects");
  const Json& onto = params.at("onto");
  std::optional<Vec> direction;
  if (params.contains("direction") && !(params["direction"].is_string() && params["direction"] == "normal")) {
    direction = unit(ctx.axis(params["direction"], "the direction of projection").direction, "the direction of projection");
  }
  if (onto.value("type", "") == "face") {
    const auto on = ctx.entity(onto, kernel::EntityKind::Face, "the face it projects onto");
    store(ctx, source.curve.projectedOnFace(on.body->solid, on.id, direction));
  } else {
    store(ctx, source.curve.projectedOnPlane(ctx.plane(onto, "the plane it projects onto"), direction));
  }
}

void applyIntersectionCurve(Context& ctx) {
  const Json& params = ctx.feature.params;
  const auto operand = [&](const char* key, const std::string& what) {
    const Json& ref = params.at(key);
    kernel::SectionOperand side;
    const auto type = ref.is_object() ? ref.value("type", "") : "";
    if (type == "face") {
      const auto on = ctx.entity(ref, kernel::EntityKind::Face, what);
      side.solid = &on.body->solid;
      side.face = on.id;
    } else if (type == "body" || !ref.is_object()) {
      const Body* body = findBody(ctx.state.bodies, bodyNameOf(ref.is_object() ? ref.at("name") : ref));
      if (body == nullptr) {
        throw std::runtime_error(what + " no longer exists: it was a body");
      }
      side.solid = &body->solid;
    } else {
      side.plane = ctx.plane(ref, what);
    }
    return side;
  };
  store(ctx, kernel::Curve::intersection(operand("object", "its first object"), operand("object2", "its second object")));
}

void applyOffsetCurve(Context& ctx) {
  const Json& params = ctx.feature.params;
  const Wire source = ctx.wires(params.at("curve"), "the curve it offsets");
  std::optional<kernel::Frame> plane = params.contains("plane") ? std::optional(ctx.plane(params["plane"], "its plane")) : source.curve.plane();
  if (!plane) {
    throw std::runtime_error("the curve does not say in which plane it is offset: it is a straight line, or does not lie in one plane; give the plane");
  }
  if (params.contains("plane")) {
    // The plane given says which way the plane of the curve faces, not where it is.
    plane->origin = projected(plane->origin, {source.curve.edgeGeometry(1).start, plane->x, plane->y, plane->normal});
  }
  const double distance = ctx.num(params, "distance") * (params.value("reverse", false) ? -1.0 : 1.0);
  store(ctx, source.curve.offset(distance, *plane));
}

void applyExtractCurve(Context& ctx) {
  const Json& params = ctx.feature.params;
  if (params.contains("face")) {
    const auto on = ctx.entity(params["face"], kernel::EntityKind::Face, "the face whose boundary it takes");
    ctx.feature.info["body"] = on.body->name;
    store(ctx, kernel::Curve::boundaryOf(on.body->solid, on.id));
    return;
  }
  // Edges of one body, by name; the body is named when several bodies have such edges.
  std::vector<kernel::Curve> parts;
  for (const Json& edge : listOf(params.at("edges"))) {
    Json ref = edge.is_string() ? Json{{"type", "edge"}, {"name", edge}} : edge;
    if (edge.is_string() && params.contains("body")) {
      ref["body"] = params["body"];
    }
    parts.push_back(ctx.wire(ref, "an edge it takes").curve);
  }
  if (parts.empty()) {
    throw std::invalid_argument("at least one edge is needed, or a face for its boundary");
  }
  store(ctx, kernel::Curve::joined(parts, {}));
}

void applyCompositeCurve(Context& ctx) {
  const Json& params = ctx.feature.params;
  kernel::Curve joined = ctx.wires(params.at("curves"), "a curve it joins").curve;
  ctx.feature.info["chained"] = joined.chained();
  store(ctx, std::move(joined));
}

namespace {

// Where a bridge meets one of its objects, the direction it runs there, and the
// curvature it takes on: up to `order` derivatives, 0 for G0, 1 for G1, 2 for G2.
struct BridgeEnd {
  Vec point{};
  Vec tangent{};
  Vec normal{};
  double curvature = 0.0;
  int order = 0;
  double magnitude = 1.0;
};

BridgeEnd bridgeEnd(Context& ctx, int rank) {
  const Json& params = ctx.feature.params;
  const std::string n = std::to_string(rank);
  const auto key = [&](const char* name) { return std::string(name) + n; };
  const std::string what = rank == 1 ? "the start object" : "the end object";
  BridgeEnd end;
  const std::string continuity = params.value(key("continuity"), params.contains(key("point")) && !params.contains(key("direction")) ? "G0" : "G1");
  if (continuity == "G0" || continuity == "G1" || continuity == "G2") {
    end.order = continuity[1] - '0';
  } else {
    throw std::invalid_argument("the continuity of a bridge curve is G0, G1 or G2");
  }
  end.magnitude = ctx.numOr(params, key("magnitude").c_str(), 1.0);
  if (!(end.magnitude > 0.0)) {
    throw std::invalid_argument("the tangent magnitude of a bridge curve is strictly positive");
  }
  const bool reverse = params.value(key("reverse"), false);
  if (params.contains(key("point"))) {
    end.point = ctx.point(params[key("point")], key("point"));
    if (end.order == 2) {
      throw std::invalid_argument(what + " is a point: it has no curvature to follow");
    }
    if (end.order == 1) {
      if (!params.contains(key("direction"))) {
        throw std::invalid_argument(what + " is a point: G1 needs its direction");
      }
      const std::string direction = "the direction at " + what;
      end.tangent = unit(ctx.axis(params[key("direction")], direction).direction, direction.c_str());
      if (reverse) end.tangent = scaled(end.tangent, -1.0);
    }
    return end;
  }
  const Wire wire = ctx.wires(params.at(key("curve")), what);
  const kernel::Curve& curve = wire.curve;
  const double whole = curve.length();
  kernel::Curve::Place place;
  double along = rank == 1 ? whole : 0.0;
  if (params.contains(key("parameter"))) {
    if (curve.edgeNames().size() != 1) {
      throw std::invalid_argument(what + " is made of several edges: a place by parameter is taken on one");
    }
    const double fraction = ctx.num(params, key("parameter").c_str()) / 100.0;
    place = curve.edgePlaceAtParameter(1, fraction);
    along = curve.nearestTo(place.point).arcLength;
  } else {
    if (params.contains(key("percent"))) {
      along = whole * ctx.num(params, key("percent").c_str()) / 100.0;
    } else if (params.contains(key("arcLength"))) {
      along = ctx.num(params, key("arcLength").c_str());
    } else if (params.contains(key("near")) && !curve.closed()) {
      const Vec near = ctx.vec(params[key("near")], key("near"));
      const auto ends = curve.ends();
      if (!ends) {
        throw std::invalid_argument(what + " must be one chain of curves");
      }
      along = length(minus((*ends)[0], near)) <= length(minus((*ends)[1], near)) ? 0.0 : whole;
    }
    if (along < -1e-9 || along > whole + 1e-9) {
      throw std::runtime_error("the place on " + what + " runs off it, which is " + std::to_string(whole) + " long");
    }
    place = curve.placeAlong(std::clamp(along, 0.0, whole));
  }
  end.point = place.point;
  // The bridge leaves the start object away from it, and enters the end object along it.
  const double atEnd = rank == 1 ? 0.0 : whole;
  const bool flipped = !curve.closed() && std::abs(along - atEnd) < 1e-7 * std::max(1.0, whole);
  end.tangent = scaled(place.tangent, (flipped != reverse) ? -1.0 : 1.0);
  end.normal = place.normal;
  end.curvature = place.curvature;
  return end;
}

}  // namespace

// The Bezier curve of lowest degree that meets the continuity asked at each end, its
// derivative there being the tangent times the magnitude times the distance between the ends.
void applyBridgeCurve(Context& ctx) {
  const BridgeEnd from = bridgeEnd(ctx, 1);
  const BridgeEnd to = bridgeEnd(ctx, 2);
  const double gap = length(minus(to.point, from.point));
  if (gap < 1e-7) {
    throw std::runtime_error("the two ends of the bridge are the same point");
  }
  const int degree = from.order + to.order + 1;
  std::vector<Vec> poles(static_cast<std::size_t>(degree) + 1);
  // A cubic with a tangent at each end can take each magnitude as the source does: scaled by the angle the
  // other end's tangent makes with the chord, 2 / (1 + cos), which a circular arc makes exact.
  double reachFrom = 1.0;
  double reachTo = 1.0;
  if (ctx.feature.params.value("angleScaled", false) && from.order == 1 && to.order == 1) {
    const Vec chord = scaled(minus(to.point, from.point), 1.0 / gap);
    const double atFrom = dot(from.tangent, chord);
    const double atTo = dot(to.tangent, chord);
    if (1.0 + atFrom > 1e-6 && 1.0 + atTo > 1e-6) {
      reachFrom = 2.0 / (1.0 + atTo);
      reachTo = 2.0 / (1.0 + atFrom);
    }
  }
  const auto fill = [&](const BridgeEnd& end, std::size_t first, std::size_t second, std::size_t third, double sense) {
    poles[first] = end.point;
    const double speed = end.magnitude * gap * (sense > 0.0 ? reachFrom : reachTo);
    if (end.order >= 1) {
      poles[second] = plus(end.point, scaled(end.tangent, sense * speed / degree));
    }
    if (end.order >= 2) {
      const Vec bend = scaled(end.normal, end.curvature * speed * speed / (degree * (degree - 1)));
      poles[third] = plus(minus(scaled(poles[second], 2.0), end.point), bend);
    }
  };
  const auto last = static_cast<std::size_t>(degree);
  fill(from, 0, 1, 2, 1.0);
  fill(to, last, last - 1, last >= 2 ? last - 2 : 0, -1.0);
  ctx.feature.info["degree"] = degree;
  store(ctx, kernel::Curve::bezier(poles, "bridge"));
}

}  // namespace model::replay
