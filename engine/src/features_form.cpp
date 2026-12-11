// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "features.hpp"

#include <cmath>
#include <limits>
#include <numbers>
#include "standards.hpp"

// The form features placed on a face (boss, pocket, pad, slot), the groove
// turned in a cylindrical face, and the symbolic thread.
namespace model::replay {

namespace {

// How far a tool that must leave the body runs past its face.
constexpr double clearance = 1.0;

using Kind = kernel::ProfileCurve::Kind;
using Point2 = std::array<double, 2>;

kernel::ProfileCurve segment(std::uint32_t entity, Point2 a, Point2 b) { return {entity, Kind::Line, a, b, {}, 0.0, {}}; }
kernel::ProfileCurve arc(std::uint32_t entity, Point2 a, Point2 b, Point2 centre) { return {entity, Kind::Arc, a, b, centre, 0.0, {}}; }

struct Placed {
  std::string body;
  // Origin at the point of the feature on its face, x along its horizontal reference, normal out of the body.
  kernel::Frame frame;
};

// Where a form feature stands: on a planar `face`, at `point` projected onto
// it (the centroid of the face without one), turned so that its length runs
// along `horizontal`.
Placed placedOn(Context& ctx, const Json& params) {
  // A face cut in pieces is still one plane: the feature stands at its point
  // on it, or at the centroid of the pieces together.
  const auto pieces = ctx.faces(params.at("face"), "the placement face");
  const kernel::Solid& solid = pieces.body->solid;
  const auto planar = solid.planarFaceFrame(pieces.ids.front());
  if (!planar) {
    throw std::runtime_error("the placement face must be planar");
  }
  Placed placed{pieces.body->name, *planar};
  Vec at{};
  if (params.contains("point")) {
    at = ctx.point(params["point"], "point");
  } else {
    double total = 0.0;
    for (const std::uint32_t id : pieces.ids) {
      const double area = solid.faceGeometry(id).area;
      at = plus(at, scaled(solid.faceCentroid(id), area));
      total += area;
    }
    at = scaled(at, 1.0 / total);
  }
  placed.frame.origin = minus(at, scaled(planar->normal, dot(minus(at, planar->origin), planar->normal)));
  if (params.contains("horizontal")) {
    placed.frame.x = squared(ctx.axis(params["horizontal"], "the horizontal reference").direction, planar->normal,
                             "the horizontal reference and the normal of the placement face");
    placed.frame.y = cross(planar->normal, placed.frame.x);
  }
  return placed;
}

void applyTo(Context& ctx, kernel::Solid tool, const std::string& body, const char* boolean) {
  std::vector<kernel::Solid> tools;
  tools.push_back(std::move(tool));
  combineTools(ctx, std::move(tools), {{"target", body}}, boolean);
}

double positive(Context& ctx, const Json& params, const char* key) {
  const double value = ctx.num(params, key);
  if (!(value > 0.0)) {
    throw std::invalid_argument(std::string("the ") + key + " must be strictly positive");
  }
  return value;
}

// A rectangle centred on the origin, its corners rounded when a radius is
// given. Sides 1 (low y), 2 (high x), 3 (high y), 4 (low x); corners 5 to 8,
// counter-clockwise from the one between sides 1 and 2.
kernel::Profile roundedRectangle(const kernel::Frame& frame, double length, double width, double radius) {
  if (radius < 0.0 || 2.0 * radius > std::min(length, width) + 1e-9) {
    throw std::invalid_argument("the corner radius is at most half the smaller side");
  }
  const double x = length / 2.0;
  const double y = width / 2.0;
  const double r = radius;
  kernel::Profile profile;
  profile.frame = frame;
  auto& curves = profile.curves;
  const bool round = r > 1e-9;
  if (2.0 * r < length - 1e-9) {
    curves.push_back(segment(1, {-x + r, -y}, {x - r, -y}));
    curves.push_back(segment(3, {x - r, y}, {-x + r, y}));
  }
  if (2.0 * r < width - 1e-9) {
    curves.push_back(segment(2, {x, -y + r}, {x, y - r}));
    curves.push_back(segment(4, {-x, y - r}, {-x, -y + r}));
  }
  if (round) {
    curves.push_back(arc(5, {x - r, -y}, {x, -y + r}, {x - r, -y + r}));
    curves.push_back(arc(6, {x, y - r}, {x - r, y}, {x - r, y - r}));
    curves.push_back(arc(7, {-x + r, y}, {-x, y - r}, {-x + r, y - r}));
    curves.push_back(arc(8, {-x, -y + r}, {-x + r, -y}, {-x + r, -y + r}));
  }
  return profile;
}

// Rounds the edges around the face of a tool named `floor`.
kernel::Solid withFloorRadius(kernel::Solid tool, const std::string& floor, double radius, const std::string& prefix) {
  if (!(radius > 1e-9)) {
    return tool;
  }
  kernel::BlendSet set{{}, radius};
  const auto names = tool.edgeNames();
  for (std::uint32_t id = 1; id <= names.size(); ++id) {
    // An edge of the floor is named by it and by the side it meets: "edge(<floor>|<side>)".
    if (names[id - 1].starts_with("edge(" + floor + "|") || names[id - 1].find("|" + floor + ")") != std::string::npos) {
      set.edges.push_back(id);
    }
  }
  try {
    return tool.filletEdges(std::span(&set, 1), prefix + ":floorBlend");
  } catch (const kernel::GeometryFault&) {
    throw;
  } catch (const std::exception&) {
    throw std::runtime_error("the floor radius is too large: the floor of the pocket cannot be rounded by that much");
  }
}

// The cross-section of a slot or of a groove, open side up: `half` is its half width, `depth` how far
// its floor (1) lies below the opening (9), between two walls (2 on the high side, 3 on the low side).
// "ballEnd" has a floor that is half a circle; "u" has corners (4, 5) rounded by `corner`.
// An opening below the floor turns it over, for a groove cut from inside a bore. `rim` is where the
// surface it is cut in lies, at or short of the opening: a round floor that only just reached it
// would touch it along a line.
std::vector<kernel::ProfileCurve> crossSection(const std::string& shape, double half, double floor, double opening, double corner,
                                               double rim) {
  const double up = opening > floor ? 1.0 : -1.0;
  std::vector<kernel::ProfileCurve> curves;
  const auto ordered = [&](std::uint32_t entity, Point2 a, Point2 b, Point2 centre) {
    // Turned over, a counter-clockwise arc runs the other way: its ends are swapped.
    return up > 0.0 ? arc(entity, a, b, centre) : arc(entity, b, a, centre);
  };
  double wallFrom = floor;
  if (shape == "rectangular") {
    curves.push_back(segment(1, {-half, floor}, {half, floor}));
  } else if (shape == "ballEnd") {
    wallFrom = floor + up * half;
    if (!((rim - wallFrom) * up > 1e-9)) {
      throw std::invalid_argument("a ball end needs a depth greater than half its width");
    }
    curves.push_back(ordered(1, {-half, wallFrom}, {half, wallFrom}, {0.0, wallFrom}));
  } else if (shape == "u") {
    if (!(corner > 1e-9) || corner > half - 1e-9 || !((rim - floor) * up > corner + 1e-9)) {
      throw std::invalid_argument("the corner radius of a U is strictly positive, less than half the width and less than the depth");
    }
    wallFrom = floor + up * corner;
    curves.push_back(segment(1, {-half + corner, floor}, {half - corner, floor}));
    curves.push_back(ordered(4, {half - corner, floor}, {half, wallFrom}, {half - corner, wallFrom}));
    curves.push_back(ordered(5, {-half, wallFrom}, {-half + corner, floor}, {-half + corner, wallFrom}));
  } else {
    throw std::invalid_argument("unknown shape: " + shape);
  }
  curves.push_back(segment(2, {half, wallFrom}, {half, opening}));
  curves.push_back(segment(9, {half, opening}, {-half, opening}));
  curves.push_back(segment(3, {-half, opening}, {-half, wallFrom}));
  return curves;
}

// The half of a cross-section on the side of its wall 2, closed along its middle (8).
std::vector<kernel::ProfileCurve> halfSection(const std::string& shape, double half, double floor, double opening, double corner) {
  std::vector<kernel::ProfileCurve> curves;
  for (kernel::ProfileCurve curve : crossSection(shape, half, floor, opening, corner, opening)) {
    if (curve.entity == 3 || curve.entity == 5) {
      continue;
    }
    if (curve.entity == 1) {
      // Half the floor, flat or round: from its middle, its lowest point, to the wall.
      curve.a = {0.0, floor};
    } else if (curve.entity == 9) {
      curve.b = {0.0, opening};
    }
    curves.push_back(curve);
  }
  curves.push_back(segment(8, {0.0, opening}, {0.0, floor}));
  return curves;
}

std::string shapeOf(const Json& params, const char* u) {
  const auto shape = params.value("shape", "rectangular");
  return shape == u ? "u" : shape;
}

}  // namespace

void applyBoss(Context& ctx) {
  const Json& params = ctx.feature.params;
  const Placed placed = placedOn(ctx, params);
  const double radius = positive(ctx, params, "diameter") / 2.0;
  const double height = positive(ctx, params, "height");
  const double top = radius - height * std::tan(ctx.numOr(params, "taperAngle", 0.0) * degree);
  if (!(top > 1e-9)) {
    throw std::invalid_argument("the taper closes the boss before its height");
  }
  applyTo(ctx, kernel::Solid::cone(placed.frame.origin, placed.frame.normal, radius, top, height, "boss:" + ctx.tag()), placed.body, "unite");
}

void applyPocket(Context& ctx) {
  const Json& params = ctx.feature.params;
  const Placed placed = placedOn(ctx, params);
  const std::string prefix = "pocket:" + ctx.tag();
  const double depth = positive(ctx, params, "depth");
  const double taper = ctx.numOr(params, "taperAngle", 0.0);
  const double floorRadius = ctx.numOr(params, "floorRadius", 0.0);
  const auto shape = params.value("shape", "cylindrical");
  const Vec inward = scaled(placed.frame.normal, -1.0);
  if (shape == "cylindrical") {
    const double radius = positive(ctx, params, "diameter") / 2.0;
    const double floor = radius - depth * std::tan(taper * degree);
    if (!(floor > 1e-9)) {
      throw std::invalid_argument("the taper closes the pocket before its depth");
    }
    applyTo(ctx, withFloorRadius(kernel::Solid::cone(placed.frame.origin, inward, radius, floor, depth, prefix), prefix + ":end", floorRadius, prefix),
            placed.body, "subtract");
  } else if (shape == "rectangular") {
    const auto profile = roundedRectangle(placed.frame, positive(ctx, params, "length"), positive(ctx, params, "width"),
                                          ctx.numOr(params, "cornerRadius", 0.0));
    applyTo(ctx, withFloorRadius(kernel::Solid::extrude(profile, 0.0, -depth, prefix, placed.frame.normal, taper), prefix + ":end", floorRadius, prefix),
            placed.body, "subtract");
  } else {
    throw std::invalid_argument("a pocket is cylindrical or rectangular");
  }
}

void applyPad(Context& ctx) {
  const Json& params = ctx.feature.params;
  const Placed placed = placedOn(ctx, params);
  if (params.value("shape", "rectangular") != "rectangular") {
    throw std::invalid_argument("a pad is rectangular");
  }
  const auto profile = roundedRectangle(placed.frame, positive(ctx, params, "length"), positive(ctx, params, "width"),
                                        ctx.numOr(params, "cornerRadius", 0.0));
  applyTo(ctx, kernel::Solid::extrude(profile, 0.0, positive(ctx, params, "height"), "pad:" + ctx.tag(), placed.frame.normal,
                                      ctx.numOr(params, "taperAngle", 0.0)),
          placed.body, "unite");
}

void applySlot(Context& ctx) {
  const Json& params = ctx.feature.params;
  const Placed placed = placedOn(ctx, params);
  const std::string prefix = "slot:" + ctx.tag();
  const std::string shape = shapeOf(params, "uSlot");
  const double half = positive(ctx, params, "width") / 2.0;
  const double depth = positive(ctx, params, "depth");
  const double length = positive(ctx, params, "length");
  const double corner = shape == "u" ? ctx.num(params, "cornerRadius") : 0.0;
  if (length < 2.0 * half - 1e-9) {
    throw std::invalid_argument("a slot is at least as long as it is wide: its length is measured over its round ends");
  }
  const kernel::Frame& frame = placed.frame;
  const double run = length - 2.0 * half;
  // The round ends: half the cross-section turned half a turn about the axis of the cutter where it stops.
  const auto end = [&](double sign, const std::string& name) {
    kernel::Profile profile;
    profile.frame = {plus(frame.origin, scaled(frame.x, sign * run / 2.0)), frame.y, frame.normal, frame.x};
    profile.curves = halfSection(shape, half, -depth, 0.0, corner);
    const kernel::Axis axis{profile.frame.origin, scaled(frame.normal, -sign)};
    return kernel::Solid::revolve(profile, axis, 0.0, run > 1e-9 ? 180.0 : 360.0, name);
  };
  if (!(run > 1e-9)) {
    applyTo(ctx, end(1.0, prefix), placed.body, "subtract");
    return;
  }
  kernel::Profile across;
  across.frame = {plus(frame.origin, scaled(frame.x, -run / 2.0)), frame.y, frame.normal, frame.x};
  across.curves = crossSection(shape, half, -depth, 0.0, corner, 0.0);
  kernel::Solid tool = kernel::Solid::extrude(across, 0.0, run, prefix, frame.x);
  tool = tool.united(end(1.0, prefix + ":end1"));
  tool = tool.united(end(-1.0, prefix + ":end2"));
  applyTo(ctx, std::move(tool), placed.body, "subtract");
}

// How far faces that share an axis reach along it, together.
std::array<double, 2> extentOf(const kernel::Solid& solid, const std::vector<std::uint32_t>& faces, const Vec& origin, const Vec& along) {
  std::array<double, 2> extent{std::numeric_limits<double>::max(), std::numeric_limits<double>::lowest()};
  for (const std::uint32_t id : faces) {
    const auto one = solid.faceExtentAlong(id, origin, along);
    extent = {std::min(extent[0], one[0]), std::max(extent[1], one[1])};
  }
  return extent;
}

void applyGroove(Context& ctx) {
  const Json& params = ctx.feature.params;
  const auto pieces = ctx.faces(params.at("face"), "the face it is turned in");
  const EntityOn on{pieces.body, pieces.ids.front()};
  const auto face = on.body->solid.faceGeometry(on.id);
  if (face.kind != kernel::FaceGeometry::Kind::Cylinder) {
    throw std::runtime_error("a groove is turned in a cylindrical face");
  }
  const std::string shape = shapeOf(params, "uGroove");
  const Vec along = unit(face.direction, "the axis of the face");

  const auto extent = extentOf(on.body->solid, pieces.ids, face.point, along);
  const double at = params.contains("point") ? dot(minus(ctx.point(params["point"], "point"), face.point), along) : (extent[0] + extent[1]) / 2.0;
  const double half = positive(ctx, params, "width") / 2.0;
  const double floor = positive(ctx, params, "diameter") / 2.0;
  if (std::abs(floor - face.radius) < 1e-9) {
    throw std::invalid_argument("the groove diameter is that of the face: nothing would be turned");
  }
  // Smaller than the face, the groove is turned from outside; larger, from inside a bore.
  const double opening = floor < face.radius ? face.radius + clearance : std::max(face.radius - clearance, face.radius / 2.0);
  kernel::Profile profile;
  const Vec radial = squared(std::abs(along[2]) < 0.9 ? Vec{0.0, 0.0, 1.0} : Vec{1.0, 0.0, 0.0}, along, "the axis of the face and its radius");
  profile.frame = {plus(face.point, scaled(along, at)), along, radial, cross(along, radial)};
  profile.curves = crossSection(shape, half, floor, opening, shape == "u" ? ctx.num(params, "cornerRadius") : 0.0, face.radius);
  ctx.feature.info["internal"] = floor > face.radius;
  applyTo(ctx, kernel::Solid::revolve(profile, {face.point, along}, 0.0, 360.0, "groove:" + ctx.tag()), on.body->name, "subtract");
}

namespace {

constexpr double detailedThreadSeconds = 30.0;

// Whether nothing of the body stands just past an end of a thread, where its groove would run out.
bool clearPast(const kernel::Solid& solid, const Vec& end, const Vec& outward, double radius, double gap) {
  const Vec radial = squared(std::abs(outward[2]) < 0.9 ? Vec{0.0, 0.0, 1.0} : Vec{1.0, 0.0, 0.0}, outward, "the axis of the face and its radius");
  const Vec other = cross(outward, radial);
  for (int k = 0; k < 8; ++k) {
    const double angle = k * std::numbers::pi / 4.0;
    const Vec around = plus(scaled(radial, radius * std::cos(angle)), scaled(other, radius * std::sin(angle)));
    if (solid.encloses(plus(plus(end, scaled(outward, gap)), around))) {
      return false;
    }
  }
  return true;
}

double numberIn(const Json& spec, const char* key) {
  const Json& value = spec.at(key);
  if (!value.is_number() || !(value.get<double>() > 0.0)) {
    throw std::invalid_argument(std::string("the ") + key + " must be strictly positive");
  }
  return value.get<double>();
}

// Where, along the axis of a cylinder, the planar end face lies past a coaxial chamfer cone that meets it at
// `end`, `outward` (+1 or -1) away from the cylinder; `end` itself without one.
double pastChamfer(const kernel::Solid& solid, const kernel::FaceGeometry& cylinder, const Vec& along, double end, double outward) {
  constexpr double tol = 1e-6;
  const std::uint32_t count = static_cast<std::uint32_t>(solid.faceNames().size());
  const auto onAxis = [&](const Vec& point) {
    const Vec off = minus(point, cylinder.point);
    return length(minus(off, scaled(along, dot(off, along)))) < tol;
  };
  for (std::uint32_t cone = 1; cone <= count; ++cone) {
    const auto shape = solid.faceGeometry(cone);
    if (shape.kind != kernel::FaceGeometry::Kind::Cone || std::abs(std::abs(dot(shape.direction, along)) - 1.0) > 1e-9 || !onAxis(shape.point)) {
      continue;
    }
    const auto reach = solid.faceExtentAlong(cone, cylinder.point, along);
    const double near = outward > 0.0 ? reach[0] : reach[1];
    const double far = outward > 0.0 ? reach[1] : reach[0];
    if (std::abs(near - end) > tol || !((far - end) * outward > tol)) {
      continue;
    }
    // The circle where the cone meets the plane past it.
    const double sense = dot(shape.direction, along) > 0.0 ? 1.0 : -1.0;
    const double radius = shape.radius + std::tan(shape.angle) * sense * (far - dot(minus(shape.point, cylinder.point), along));
    const Vec radial = squared(std::abs(along[2]) < 0.9 ? Vec{0.0, 0.0, 1.0} : Vec{1.0, 0.0, 0.0}, along, "the axis of the face and its radius");
    const Vec rim = plus(plus(cylinder.point, scaled(along, far)), scaled(radial, radius));
    for (std::uint32_t plane = 1; plane <= count; ++plane) {
      const auto flat = solid.faceGeometry(plane);
      if (flat.kind == kernel::FaceGeometry::Kind::Plane && std::abs(std::abs(dot(flat.direction, along)) - 1.0) < 1e-9 &&
          std::abs(dot(minus(flat.point, cylinder.point), along) - far) < tol && length(minus(solid.nearestOnFace(plane, rim).point, rim)) < tol) {
        return far;
      }
    }
  }
  return end;
}

}  // namespace

Json threadRecord(const kernel::Solid& solid, const std::vector<std::uint32_t>& faces, const Json& spec, bool annotation) {
  const auto face = solid.faceGeometry(faces.front());
  if (face.kind != kernel::FaceGeometry::Kind::Cylinder) {
    throw std::runtime_error("a thread is carried by a cylindrical face");
  }
  const Vec along = unit(face.direction, "the axis of the face");
  // The face of a hole looks at its axis; that of a shaft looks away from it.
  const auto sample = solid.facePointAt(faces.front(), 0.5, 0.5);
  const Vec fromAxis = minus(sample.point, plus(face.point, scaled(along, dot(minus(sample.point, face.point), along))));
  const bool internal = dot(sample.normal, fromAxis) < 0.0;
  const double diameter = 2.0 * face.radius;

  Json thread = {{"internal", internal}, {"angle", spec.contains("angle") ? numberIn(spec, "angle") : 60.0}};
  if (spec.contains("majorDiameter") || spec.contains("pitch") || spec.contains("minorDiameter")) {
    // Entered by hand, as with Manual Input: nothing is read from the table.
    thread["majorDiameter"] = numberIn(spec, "majorDiameter");
    thread["pitch"] = numberIn(spec, "pitch");
    thread["minorDiameter"] = spec.contains("minorDiameter")
                                  ? numberIn(spec, "minorDiameter")
                                  : thread["majorDiameter"].get<double>() - standards::minorFactor(internal) * thread["pitch"].get<double>();
    thread["form"] = spec.value("form", "metric");
    thread["callout"] = spec.value("callout", "");
    if (!(thread["minorDiameter"].get<double>() > 0.0) || !(thread["minorDiameter"].get<double>() < thread["majorDiameter"].get<double>())) {
      throw std::invalid_argument("the minor diameter of a thread is less than its major diameter");
    }
  } else {
    std::optional<standards::Designation> found;
    if (spec.contains("size")) {
      found = standards::metricThread(spec["size"].get<std::string>());
      const double expected = internal ? standards::tapDrillOf(*found) : found->size->diameter;
      // A shaft may be turned a little under its nominal diameter, a hole drilled a little over its tap drill.
      if (std::abs(diameter - expected) > 0.05 * found->size->diameter) {
        throw std::runtime_error("the face is " + std::to_string(diameter) + " across: " + found->callout + " needs " +
                                 (internal ? "a hole of " : "a shaft of ") + std::to_string(expected));
      }
    } else {
      // The nearest size of the table, within the leeway a size given by name allows.
      double nearest = std::numeric_limits<double>::infinity();
      for (const standards::MetricSize& size : standards::metricSizes()) {
        const double off = std::abs((internal ? size.tapDrill : size.diameter) - diameter);
        if (off <= 0.05 * size.diameter && off < nearest - 1e-9) {
          nearest = off;
          found = standards::metricThread(size.name);
        }
      }
      if (!found) {
        throw std::runtime_error(std::string("no metric thread of the table has ") + (internal ? "a tap drill" : "a diameter") + " near " +
                                 std::to_string(diameter) + ": give its size, or its diameters and its pitch");
      }
    }
    thread["form"] = "metric";
    thread["callout"] = found->callout;
    thread["majorDiameter"] = found->size->diameter;
    thread["minorDiameter"] = standards::minorDiameterOf(*found, internal);
    thread["pitch"] = found->pitch;
    if (internal) {
      thread["tapDrill"] = standards::tapDrillOf(*found);
    }
  }
  const auto handedness = spec.value("handedness", "right");
  if (handedness != "right" && handedness != "left") {
    throw std::invalid_argument("a thread is right-handed or left-handed");
  }
  const int starts = spec.value("starts", 1);
  if (starts < 1) {
    throw std::invalid_argument("a thread has one start at least");
  }
  const auto method = spec.value("method", "cut");
  if (method != "cut" && method != "rolled" && method != "milled" && method != "ground") {
    throw std::invalid_argument("a thread is cut, rolled, milled or ground");
  }
  thread["handedness"] = handedness;
  thread["starts"] = starts;
  thread["method"] = method;

  // It runs from one end of the faces: the lower one along their axis, or the one nearer to the start point.
  const auto extent = extentOf(solid, faces, face.point, along);
  bool fromHigh = spec.value("reverse", false);
  if (spec.contains("startPoint")) {
    const double where = dot(minus(spec["startPoint"].get<Vec>(), face.point), along);
    fromHigh = std::abs(where - extent[1]) < std::abs(where - extent[0]);
  }
  const double whole = extent[1] - extent[0];
  const bool full = !spec.contains("length");
  const double length = full ? whole : numberIn(spec, "length");
  if (!annotation && length > whole + 1e-9) {
    throw std::invalid_argument("the thread is longer than the face that carries it");
  }
  thread["full"] = full;
  thread["length"] = length;
  // An annotation is measured from the plane past a chamfered tip, and may run past its face (decision 617).
  double from = fromHigh ? extent[1] : extent[0];
  if (annotation && !full) {
    from = pastChamfer(solid, face, along, from, fromHigh ? 1.0 : -1.0);
  }
  thread["start"] = plus(face.point, scaled(along, from));
  thread["end"] = plus(face.point, scaled(along, from + (fromHigh ? -length : length)));
  thread["faces"] = Json::array();
  const auto names = solid.faceNames();
  for (const std::uint32_t id : faces) {
    thread["faces"].push_back(names[id - 1]);
  }
  return thread;
}

void applyThread(Context& ctx) {
  const Json& params = ctx.feature.params;
  const auto type = params.value("type", "symbolic");
  if (type != "symbolic" && type != "detailed") {
    throw std::invalid_argument("unknown type of thread: " + type);
  }
  // A face cut in pieces since, by a relief groove for instance, carries the thread on all of them.
  const auto pieces = ctx.faces(params.at("face"), "the face it threads");
  const std::string bodyName = pieces.body->name;
  const double faceRadius = pieces.body->solid.faceGeometry(pieces.ids.front()).radius;
  Json spec = Json::object();
  for (const char* key : {"size", "form", "callout", "handedness", "starts", "method", "reverse"}) {
    if (params.contains(key)) {
      spec[key] = params[key];
    }
  }
  for (const char* key : {"majorDiameter", "pitch", "minorDiameter", "length", "angle"}) {
    if (params.contains(key)) {
      spec[key] = ctx.num(params, key);
    }
  }
  if (params.contains("startFace")) {
    spec["startPoint"] = ctx.plane(params["startFace"], "the start face").origin;
  }
  const bool chamfer = params.value("chamfer", false);
  Json own = threadRecord(pieces.body->solid, pieces.ids, spec, type == "symbolic" && !chamfer);
  own["type"] = type;
  own["feature"] = ctx.feature.id;
  own["chamfer"] = chamfer;

  if (chamfer || type == "detailed") {
    const kernel::Solid& solid = pieces.body->solid;
    const auto face = solid.faceGeometry(pieces.ids.front());
    const bool internal = own["internal"].get<bool>();
    const double pitch = own["pitch"].get<double>();
    const double major = own["majorDiameter"].get<double>() / 2.0;
    const double minor = own["minorDiameter"].get<double>() / 2.0;
    const Vec start = own["start"].get<Vec>();
    const Vec end = own["end"].get<Vec>();
    const double length = own["length"].get<double>();
    const Vec along = unit(minus(end, start), "the axis of the thread");
    // Probed between the root and the crest, where the groove runs.
    const double probe = internal ? (std::max(face.radius, minor) + major) / 2.0 : (minor + std::min(face.radius, major)) / 2.0;
    const bool clearStart = clearPast(solid, start, scaled(along, -1.0), probe, pitch / 2.0);
    const bool clearEnd = clearPast(solid, end, along, probe, pitch / 2.0);
    if (type == "detailed") {
      if (std::abs(own["angle"].get<double>() - 60.0) > 1e-9 || (own["form"] != "metric" && own["form"] != "unified")) {
        throw std::invalid_argument("a detailed thread has the 60 degree profile of metric and unified threads");
      }
      if (own["starts"] != 1) {
        throw std::invalid_argument("a detailed thread has one start");
      }
    }
    if (chamfer) {
      if (!clearStart) {
        throw std::invalid_argument("a chamfer starts at a free end");
      }
      // 45 degrees, from the face to the root round a shaft, to the major diameter round a hole, begun a
      // little before the end so as to leave no sliver of the end face.
      const double margin = 0.2 * pitch;
      const double rim = face.radius;
      std::vector<Point2> corners;
      if (internal) {
        corners = {{-margin, rim - margin}, {-margin, major + margin}, {major - rim + margin, rim - margin}};
      } else {
        const double depth = rim - minor;
        corners = {{-margin, rim - depth - margin}, {depth + margin, rim + margin}, {-margin, rim + margin}};
      }
      kernel::Profile profile;
      const Vec radial = squared(std::abs(along[2]) < 0.9 ? Vec{0.0, 0.0, 1.0} : Vec{1.0, 0.0, 0.0}, along, "the axis of the face and its radius");
      profile.frame = {start, along, radial, cross(along, radial)};
      for (std::uint32_t k = 0; k < 3; ++k) {
        profile.curves.push_back(segment(k + 1, corners[k], corners[(k + 1) % 3]));
      }
      applyTo(ctx, kernel::Solid::revolve(profile, {start, along}, 0.0, 360.0, "thread:" + ctx.tag() + ":chamfer"), bodyName, "subtract");
    }
    if (type == "detailed") {
      kernel::Solid::HelicalThread helical;
      helical.axis = {start, along};
      // Past a free end the groove runs out of the body; against a shoulder it stops half a pitch short of it.
      helical.from = clearStart ? -pitch : pitch / 2.0;
      helical.to = length + (clearEnd ? pitch : -pitch / 2.0);
      helical.pitch = pitch;
      helical.majorDiameter = 2.0 * major;
      helical.minorDiameter = 2.0 * minor;
      helical.faceRadius = face.radius;
      helical.internal = internal;
      helical.leftHand = own["handedness"] == "left";
      helical.seconds = detailedThreadSeconds;
      for (Body& body : ctx.state.bodies) {
        if (body.name == bodyName) {
          body.solid = body.solid.threadCut(helical, "thread:" + ctx.tag());
        }
      }
      // Its geometry is real: drawings draw its edges, not a symbolic thread.
      ctx.feature.info["thread"] = own;
      ctx.feature.info["body"] = bodyName;
      return;
    }
  }
  ctx.feature.info["thread"] = own;
  ctx.feature.info["body"] = bodyName;
  ctx.state.threads.push_back(own);
  if (!params.value("includeInstances", true)) {
    return;
  }
  // Include Instances: the copies a pattern or a mirror made of the face
  // before this thread are threaded like it.
  const Body* body = nullptr;
  for (const Body& each : ctx.state.bodies) {
    if (each.name == bodyName) {
      body = &each;
    }
  }
  const kernel::Solid& solid = body->solid;
  const double radius = faceRadius;
  const auto names = solid.faceNames();
  const std::string original = params.at("face").at("name").get<std::string>();
  std::map<std::string, std::vector<std::uint32_t>> instances;
  for (std::size_t k = 0; k < names.size(); ++k) {
    const auto found = names[k].find(":" + original);
    if (found == std::string::npos || !(names[k].starts_with("pattern:") || names[k].starts_with("mirror:"))) {
      continue;
    }
    const std::string tail = names[k].substr(found + 1 + original.size());
    const auto shape = solid.faceGeometry(static_cast<std::uint32_t>(k) + 1);
    if ((tail.empty() || tail.starts_with(";(") || tail.starts_with("#")) && shape.kind == kernel::FaceGeometry::Kind::Cylinder &&
        std::abs(shape.radius - radius) < 1e-7) {
      instances[names[k].substr(0, found + 1)].push_back(static_cast<std::uint32_t>(k) + 1);
    }
  }
  Json copies = Json::array();
  for (const auto& [prefix, faces] : instances) {
    Json entry = threadRecord(solid, faces, spec, type == "symbolic" && !chamfer);
    entry["type"] = type;
    entry["chamfer"] = false;
    entry["feature"] = ctx.feature.id;
    entry["instanceOf"] = ctx.feature.id;
    copies.push_back(entry["faces"]);
    ctx.state.threads.push_back(std::move(entry));
  }
  if (!copies.empty()) {
    ctx.feature.info["instances"] = std::move(copies);
  }
}

}  // namespace model::replay

namespace model {

Json symbolicThread(const kernel::Solid& solid, const std::string& face, const Json& spec) {
  const auto names = solid.faceNames();
  std::vector<std::uint32_t> faces;
  for (std::size_t k = 0; k < names.size(); ++k) {
    if (names[k] == face || names[k].starts_with(face + ";")) {
      faces.push_back(static_cast<std::uint32_t>(k) + 1);
    }
  }
  if (faces.empty()) {
    throw std::invalid_argument("the body has no face " + face);
  }
  Json thread = replay::threadRecord(solid, faces, spec, true);
  thread["type"] = "symbolic";
  return thread;
}

}  // namespace model
