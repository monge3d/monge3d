// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "features.hpp"

#include <algorithm>
#include <cmath>
#include <limits>

namespace model::replay {

namespace {

// The place on a curve a datum stands at: where a `location` says, or the point of the curve nearest to a `point`.
kernel::Curve::Place placeOn(Context& ctx, const Json& params, const Wire& wire, const std::string& what) {
  if (!params.contains("point")) {
    return ctx.along(wire, params, what).place;
  }
  const auto nearest = wire.curve.nearestTo(ctx.point(params["point"], "point"));
  return wire.curve.edgePlaceAt(nearest.edge, nearest.arcLength);
}

// The direction a datum takes from a curve at a place: along it, towards the
// inside of its bend, or across both.
Vec orientationOn(const Json& params, const kernel::Curve::Place& place, const char* fallback) {
  const auto orientation = params.value("orientation", fallback);
  if (orientation == "tangent") {
    return place.tangent;
  }
  if (orientation != "normal" && orientation != "binormal") {
    throw std::invalid_argument("the orientation on a curve is tangent, normal or binormal");
  }
  if (length(place.normal) < 1e-9) {
    throw std::runtime_error("the curve is straight there: it has neither a normal nor a binormal");
  }
  return orientation == "normal" ? place.normal : cross(place.tangent, place.normal);
}

// Where a tangent plane touches a cylinder: the unit direction from its axis.
Vec touchingSide(Context& ctx, const Json& params, const kernel::FaceGeometry& face) {
  const auto radialOf = [&](const Vec& point, const char* what) {
    const Vec from = minus(point, face.point);
    const Vec radial = minus(from, scaled(face.direction, dot(from, face.direction)));
    if (length(radial) < 1e-9) {
      throw std::runtime_error(std::string(what) + " is on the axis of the cylinder: it does not say where the plane touches");
    }
    return radial;
  };
  // A plane through a point outside the cylinder touches it on one of two lines, either side of the point.
  const auto through = [&](const Vec& point) {
    const Vec radial = radialOf(point, "the point");
    const double away = length(radial);
    if (away < face.radius - 1e-9) {
      throw std::runtime_error("the point is inside the cylinder: no plane through it is tangent to the cylinder");
    }
    const double opening = std::acos(std::clamp(face.radius / away, -1.0, 1.0)) / degree;
    return turned(scaled(radial, 1.0 / away), face.direction, params.value("alternate", false) ? -opening : opening);
  };
  if (params.contains("throughPoint")) {
    return through(ctx.point(params["throughPoint"], "throughPoint"));
  }
  if (params.contains("throughLine")) {
    const kernel::Axis line = ctx.axis(params["throughLine"], "the line it goes through");
    if (length(cross(line.direction, face.direction)) > 1e-9) {
      throw std::runtime_error("the line is not parallel to the axis of the cylinder: no plane through it is tangent to the cylinder");
    }
    return through(line.point);
  }
  if (params.contains("point")) {
    return unit(radialOf(ctx.point(params["point"], "point"), "the point"), "the point");
  }
  return turned(kernel::planeFrame(face.point, face.direction).x, face.direction, ctx.numOr(params, "angle", 0.0));
}

}  // namespace

Vec onBoth(const kernel::Frame& a, const kernel::Frame& b) {
  const double k = dot(a.normal, b.normal);
  const double da = dot(a.normal, a.origin);
  const double db = dot(b.normal, b.origin);
  const double determinant = 1.0 - k * k;
  return plus(scaled(a.normal, (da - k * db) / determinant), scaled(b.normal, (db - k * da) / determinant));
}

Json axisToJson(const kernel::Axis& axis) { return {{"point", axis.point}, {"direction", axis.direction}}; }

void recordPlaneExtent(Context& ctx, const kernel::Frame& frame) {
  if (ctx.touched.empty()) {
    return;
  }
  std::array<double, 2> low{std::numeric_limits<double>::max(), std::numeric_limits<double>::max()};
  std::array<double, 2> high{std::numeric_limits<double>::lowest(), std::numeric_limits<double>::lowest()};
  for (const Vec& point : ctx.touched) {
    const Vec from = minus(point, frame.origin);
    const std::array<double, 2> at{dot(from, frame.x), dot(from, frame.y)};
    for (std::size_t k = 0; k < 2; ++k) {
      low[k] = std::min(low[k], at[k]);
      high[k] = std::max(high[k], at[k]);
    }
  }
  if (high[0] - low[0] < 1e-6 || high[1] - low[1] < 1e-6) {
    return;
  }
  ctx.feature.info["extent"] = {{"min", low}, {"max", high}};
}

void recordAxisExtent(Context& ctx, const kernel::Axis& axis) {
  if (ctx.touched.empty()) {
    return;
  }
  double low = std::numeric_limits<double>::max();
  double high = std::numeric_limits<double>::lowest();
  for (const Vec& point : ctx.touched) {
    const double along = dot(minus(point, axis.point), axis.direction);
    low = std::min(low, along);
    high = std::max(high, along);
  }
  if (high - low < 1e-6) {
    return;
  }
  ctx.feature.info["extent"] = {low, high};
}

void applyDatumPlane(Context& ctx) {
  const Json& params = ctx.feature.params;
  const auto type = params.value("type", "atDistance");
  kernel::Frame frame;
  // A plane that stands at a point keeps it as its origin.
  std::optional<Vec> standing;
  if (type == "atDistance" || type == "xcyc" || type == "xczc" || type == "yczc") {
    frame = type == "atDistance" ? ctx.plane(params.at("plane"), "the plane it is offset from")
                                 : datumFrame(type == "xcyc" ? "XY" : type == "xczc" ? "XZ" : "YZ");
    frame.origin = plus(frame.origin, scaled(frame.normal, ctx.numOr(params, "distance", 0.0)));
  } else if (type == "atAngle") {
    const kernel::Frame base = ctx.plane(params.at("plane"), "the plane it is angled from");
    const kernel::Axis axis = ctx.axis(params.at("axis"), "the axis it turns about");
    frame = kernel::planeFrame(axis.point, turned(base.normal, unit(axis.direction, "the axis"), ctx.num(params, "angle")));
  } else if (type == "bisector") {
    const kernel::Frame a = ctx.plane(params.at("plane"), "its first plane");
    const kernel::Frame b = ctx.plane(params.at("plane2"), "its second plane");
    const double share = ctx.numOr(params, "percent", 50.0) / 100.0;
    if (length(cross(a.normal, b.normal)) < 1e-9) {
      frame = kernel::planeFrame(plus(a.origin, scaled(a.normal, dot(minus(b.origin, a.origin), a.normal) * share)), a.normal);
    } else {
      if (std::abs(share - 0.5) > 1e-12) {
        throw std::invalid_argument("a percentage other than 50 is only available between two parallel planes");
      }
      // Of the two planes that bisect a pair, the one between the outward
      // sides of two faces of a wedge; `alternate` asks for the other.
      const Vec normal = params.value("alternate", false) ? plus(a.normal, b.normal) : minus(a.normal, b.normal);
      frame = kernel::planeFrame(onBoth(a, b), normal);
    }
  } else if (type == "threePoints") {
    const Json& points = params.at("points");
    if (!points.is_array() || points.size() != 3) {
      throw std::invalid_argument("three points are needed");
    }
    const Vec p1 = ctx.point(points[0], "points.0");
    const Vec normal = cross(minus(ctx.point(points[1], "points.1"), p1), minus(ctx.point(points[2], "points.2"), p1));
    if (length(normal) < 1e-9) {
      throw std::runtime_error("the three points are in line: they define no plane");
    }
    frame = kernel::planeFrame(p1, normal);
  } else if (type == "twoPoints") {
    const Json& points = params.at("points");
    if (!points.is_array() || points.size() != 2) {
      throw std::invalid_argument("two points are needed");
    }
    const Vec p1 = ctx.point(points[0], "points.0");
    const Vec normal = minus(ctx.point(points[1], "points.1"), p1);
    if (length(normal) < 1e-9) {
      throw std::runtime_error("the two points are the same: they give the plane no normal");
    }
    frame = kernel::planeFrame(p1, normal);
    standing = p1;
  } else if (type == "pointAndDirection") {
    frame = kernel::planeFrame(ctx.point(params.at("point"), "point"),
                               ctx.axis(params.at("direction"), "its normal").direction);
  } else if (type == "pointAndPlane") {
    frame = ctx.plane(params.at("plane"), "the plane it is parallel to");
    const Vec through = ctx.point(params.at("point"), "point");
    frame.origin = plus(frame.origin, scaled(frame.normal, dot(minus(through, frame.origin), frame.normal)));
  } else if (type == "pointAndCurve") {
    // Through a point and a straight line; or, of a curve that bends, normal to it where it is nearest to the point.
    const Vec through = ctx.point(params.at("point"), "point");
    const Json& curve = params.at("curve");
    const auto bent = [&]() -> std::optional<kernel::Curve> {
      if (!ctx.designatesCurve(curve)) {
        return std::nullopt;
      }
      kernel::Curve found = ctx.wire(curve, "the curve it stands on").curve;
      if (found.edgeNames().size() == 1 && found.edgeGeometry(1).kind == kernel::EdgeGeometry::Kind::Line) {
        return std::nullopt;
      }
      return found;
    }();
    if (bent) {
      const auto nearest = bent->nearestTo(through);
      const auto place = bent->edgePlaceAt(nearest.edge, nearest.arcLength);
      frame = kernel::planeFrame(place.point, place.tangent);
      standing = place.point;
    } else {
      const kernel::Axis line = ctx.axis(curve, "the line it goes through");
      const Vec normal = cross(line.direction, minus(through, line.point));
      if (length(normal) < 1e-9) {
        throw std::runtime_error("the point is on the line: the two define no plane");
      }
      frame = kernel::planeFrame(through, normal);
    }
  } else if (type == "byCoefficients") {
    const Vec normal = ctx.vec(params.at("direction"), "direction");
    if (length(normal) < 1e-12) {
      throw std::invalid_argument("the first three coefficients of a plane cannot all be null");
    }
    frame = kernel::planeFrame(scaled(normal, ctx.numOr(params, "distance", 0.0) / dot(normal, normal)), normal);
  } else if (type == "tangent") {
    const auto on = ctx.entity(params.at("face"), kernel::EntityKind::Face, "the face it is tangent to");
    const auto face = on.body->solid.faceGeometry(on.id);
    if (face.kind == kernel::FaceGeometry::Kind::Sphere) {
      const Vec radial = minus(ctx.point(params.at("point"), "point"), face.point);
      if (length(radial) < 1e-9) {
        throw std::runtime_error("the point is the centre of the sphere: it does not say where the plane touches");
      }
      const Vec side = unit(radial, "the point");
      frame = kernel::planeFrame(plus(face.point, scaled(side, face.radius)), side);
      standing = plus(face.point, scaled(side, face.radius));
    } else if (face.kind == kernel::FaceGeometry::Kind::Cylinder) {
      const Vec radial = touchingSide(ctx, params, face);
      frame = kernel::planeFrame(plus(face.point, scaled(radial, face.radius)), radial);
    } else {
      throw std::runtime_error("a tangent plane needs a cylindrical face or a spherical one");
    }
  } else if (type == "onCurve") {
    // At a place along a curve, measured from its start, or from its end with
    // `fromEnd`: normal to the curve there unless an orientation says otherwise.
    const Wire wire = ctx.wire(params.at("curve"), "the curve it stands on");
    const auto place = placeOn(ctx, params, wire, "the curve it stands on");
    frame = kernel::planeFrame(place.point, orientationOn(params, place, "tangent"));
    standing = place.point;
  } else if (type == "twoLines") {
    // The plane that holds both lines; of two lines that do not lie in one
    // plane, the plane through the first that is parallel to the second.
    const kernel::Axis first = ctx.axis(params.at("line"), "its first line");
    const kernel::Axis second = ctx.axis(params.at("line2"), "its second line");
    Vec normal = cross(first.direction, second.direction);
    if (length(normal) < 1e-9) {
      normal = cross(first.direction, minus(second.point, first.point));
      if (length(normal) < 1e-9) {
        throw std::runtime_error("the two lines are the same line: they define no plane");
      }
    }
    frame = kernel::planeFrame(first.point, normal);
  } else if (type == "throughObject") {
    const Json& object = params.at("object");
    const auto kind = object.value("type", "");
    const bool curve = ctx.designatesCurve(object) && kind != "edge" && !(kind == "sketch" && object.contains("entity"));
    const std::optional<kernel::Frame> flat = curve ? ctx.wire(object, "the object it goes through").curve.plane() : std::nullopt;
    if (flat) {
      frame = *flat;
    } else if (kind == "edge" || kind == "sketch" || curve ||
               (kind == "feature" && ctx.state.axes.contains(object.at("id").get<std::uint32_t>())) ||
               (kind == "embedded" && object.value("kind", "") == "datumAxis")) {
      const kernel::Axis axis = ctx.axis(object, "the object it goes through");
      frame = kernel::planeFrame(axis.point, axis.direction);
    } else {
      frame = ctx.plane(object, "the object it goes through");
    }
  } else {
    throw std::invalid_argument("unknown type of datum plane: " + type);
  }
  if (standing) {
    frame.origin = *standing;
  }
  if (params.value("reverse", false)) {
    const Vec kept = frame.origin;
    frame = kernel::planeFrame(frame.origin, scaled(frame.normal, -1.0));
    if (standing) {
      frame.origin = kept;
    }
  }
  // Any type may stand off the plane it defines, along its final normal.
  frame.origin = plus(frame.origin, scaled(frame.normal, ctx.numOr(params, "offset", 0.0)));
  ctx.state.planes.insert_or_assign(ctx.feature.id, frame);
  ctx.feature.info["frame"] = frameToJson(frame);
  recordPlaneExtent(ctx, frame);
}

namespace {

std::array<double, 2> pairOr(const Json& params, const char* key, std::array<double, 2> fallback, const char* what) {
  if (!params.contains(key)) {
    return fallback;
  }
  const Json& given = params[key];
  if (!given.is_array() || given.size() != 2 || !given[0].is_number() || !given[1].is_number()) {
    throw std::invalid_argument(std::string(what) + " is two numbers");
  }
  return {given[0].get<double>(), given[1].get<double>()};
}

struct Placement {
  double width;
  double height;
  std::array<double, 2> basepoint;
  std::array<double, 2> insertion;
};

// Reference Scaling, the aspect locked: the first image point becomes the basepoint and lies on the
// first model point, and the image is scaled so that its second point falls at the distance of the
// second model point. Image points are pixels from the top left corner; a model point is two
// millimetres of the plane, or a point of the part laid square onto the plane, so that the image
// follows it.
Placement referenceScaled(Context& ctx, const Json& reference, const kernel::Frame& frame) {
  const Json& params = ctx.feature.params;
  const auto pixels = pairOr(params, "pixels", {0.0, 0.0}, "the size of the picture in pixels");
  if (!(pixels[0] > 0.0) || !(pixels[1] > 0.0)) {
    throw std::invalid_argument("Reference Scaling needs the size of the picture in pixels");
  }
  const Json& image = reference.at("image");
  const Json& model = reference.at("model");
  if (!image.is_array() || image.size() != 2 || !model.is_array() || model.size() != 2) {
    throw std::invalid_argument("Reference Scaling takes two points on the image and two on the model");
  }
  const auto onImage = [&](std::size_t k) {
    const Json wrapped = {{"at", image[k]}};
    return pairOr(wrapped, "at", {0.0, 0.0}, "an image point");
  };
  const auto onModel = [&](std::size_t k) -> std::array<double, 2> {
    if (model[k].is_array() && model[k].size() == 2) {
      const Json wrapped = {{"at", model[k]}};
      return pairOr(wrapped, "at", {0.0, 0.0}, "a model point");
    }
    const Vec from = minus(ctx.point(model[k], "model point " + std::to_string(k + 1)), frame.origin);
    return {dot(from, frame.x), dot(from, frame.y)};
  };
  const auto i1 = onImage(0);
  const auto i2 = onImage(1);
  const auto m1 = onModel(0);
  const auto m2 = onModel(1);
  const double alongImage = std::hypot(i2[0] - i1[0], i2[1] - i1[1]);
  const double alongModel = std::hypot(m2[0] - m1[0], m2[1] - m1[1]);
  if (!(alongImage > 1e-9) || !(alongModel > 1e-9)) {
    throw std::invalid_argument("the two reference points must be apart, on the image and on the model");
  }
  const double scale = alongModel / alongImage;
  return {pixels[0] * scale, pixels[1] * scale, {i1[0] / pixels[0], 1.0 - i1[1] / pixels[1]}, m1};
}

}  // namespace

// An image laid on a plane to draw over. It makes no geometry: its info is the quad the page draws it
// on, so it is in no body, no export and no pick of the model.
void applyRasterImage(Context& ctx) {
  const Json& params = ctx.feature.params;
  const auto content = params.find("content");
  if (content == params.end() || !content->is_string() || !content->get_ref<const std::string&>().starts_with("data:image/")) {
    throw std::invalid_argument("a raster image needs its image, as a data URL");
  }
  const kernel::Frame frame = ctx.plane(params.at("plane"), "the plane the image is placed on");
  // The basepoint is a fraction of the width and of the height from the lower left corner of the image.
  const auto reference = params.find("reference");
  const Placement placement = params.value("scaling", "") == "reference" && reference != params.end()
                                  ? referenceScaled(ctx, *reference, frame)
                                  : Placement{ctx.num(params, "width"), ctx.num(params, "height"), pairOr(params, "basepoint", {0.5, 0.5}, "the basepoint"),
                                              pairOr(params, "insertion", {0.0, 0.0}, "the insertion point")};
  const auto [width, height, basepoint, insertion] = placement;
  if (!(width > 0.0) || !(height > 0.0)) {
    throw std::invalid_argument("the width and the height of a raster image must be positive");
  }
  const std::string direction = params.value("direction", "horizontal");
  if (direction != "horizontal" && direction != "vertical") {
    throw std::invalid_argument("the reference direction of a raster image is horizontal or vertical");
  }
  // Vertical lays the height of the image along the X axis of the plane.
  const double angle = ctx.numOr(params, "angle", 0.0) + (direction == "vertical" ? -90.0 : 0.0);
  const Vec across = turned(frame.x, frame.normal, angle);
  const Vec up = cross(frame.normal, across);
  const Vec at = plus(frame.origin, plus(scaled(frame.x, insertion[0]), scaled(frame.y, insertion[1])));
  const Vec lowerLeft = minus(at, plus(scaled(across, basepoint[0] * width), scaled(up, basepoint[1] * height)));
  const Vec right = scaled(across, width);
  const Vec top = scaled(up, height);
  ctx.feature.info["frame"] = frameToJson(frame);
  ctx.feature.info["corners"] = Json::array({lowerLeft, plus(lowerLeft, right), plus(plus(lowerLeft, right), top), plus(lowerLeft, top)});
  ctx.feature.info["size"] = {width, height};
  ctx.feature.info["imageKey"] = kernel::textKey(content->get_ref<const std::string&>());
}

void applyDatumAxis(Context& ctx) {
  const Json& params = ctx.feature.params;
  const auto type = params.value("type", "twoPoints");
  kernel::Axis axis;
  if (type == "twoPoints") {
    const Json& points = params.at("points");
    if (!points.is_array() || points.size() != 2) {
      throw std::invalid_argument("two points are needed");
    }
    axis.point = ctx.point(points[0], "points.0");
    const Vec along = minus(ctx.point(points[1], "points.1"), axis.point);
    if (length(along) < 1e-9) {
      throw std::runtime_error("the two points are the same: they define no axis");
    }
    axis.direction = unit(along, "the axis");
  } else if (type == "curveFaceAxis") {
    axis = ctx.axis(params.at("object"), "the object it follows");
    if (params.at("object").value("type", "") == "face") {
      const auto on = ctx.entity(params["object"], kernel::EntityKind::Face, "the object it follows");
      if (on.body->solid.faceGeometry(on.id).kind == kernel::FaceGeometry::Kind::Plane) {
        throw std::runtime_error("a planar face has no axis");
      }
    }
  } else if (type == "intersection") {
    const kernel::Frame a = ctx.plane(params.at("plane"), "its first plane");
    const kernel::Frame b = ctx.plane(params.at("plane2"), "its second plane");
    const Vec along = cross(a.normal, b.normal);
    if (length(along) < 1e-9) {
      throw std::runtime_error("the two planes are parallel: they do not intersect");
    }
    axis = {onBoth(a, b), unit(along, "the axis")};
  } else if (type == "pointAndDirection") {
    axis = {ctx.point(params.at("point"), "point"), ctx.axis(params.at("direction"), "its direction").direction};
  } else if (type == "pointPerpendicular") {
    const Vec from = ctx.point(params.at("point"), "point");
    const kernel::Axis line = ctx.axis(params.at("line"), "the line it is perpendicular to");
    const Vec foot = plus(line.point, scaled(line.direction, dot(minus(from, line.point), line.direction)));
    if (length(minus(foot, from)) < 1e-9) {
      throw std::runtime_error("the point is on the line: there is no perpendicular from it to the line");
    }
    axis = {from, unit(minus(foot, from), "the axis")};
  } else if (type == "normalToFace") {
    const Vec from = ctx.point(params.at("point"), "point");
    const Json& face = params.at("face");
    if (face.value("type", "") == "face") {
      const auto on = ctx.entity(face, kernel::EntityKind::Face, "the face it is normal to");
      const auto nearest = on.body->solid.nearestOnFace(on.id, from);
      axis = {nearest.point, nearest.normal};
    } else {
      const kernel::Frame plane = ctx.plane(face, "the plane it is normal to");
      axis = {minus(from, scaled(plane.normal, dot(minus(from, plane.origin), plane.normal))), plane.normal};
    }
  } else if (type == "onCurve") {
    const Wire wire = ctx.wire(params.at("curve"), "the curve it stands on");
    const auto place = placeOn(ctx, params, wire, "the curve it stands on");
    axis = {place.point, orientationOn(params, place, "tangent")};
  } else if (type == "xc" || type == "yc" || type == "zc") {
    axis.direction = {type == "xc" ? 1.0 : 0.0, type == "yc" ? 1.0 : 0.0, type == "zc" ? 1.0 : 0.0};
  } else {
    throw std::invalid_argument("unknown type of datum axis: " + type);
  }
  if (params.value("reverse", false)) {
    axis.direction = scaled(axis.direction, -1.0);
  }
  ctx.state.axes.insert_or_assign(ctx.feature.id, axis);
  ctx.feature.info["axis"] = axisToJson(axis);
  recordAxisExtent(ctx, axis);
}

void applyDatumCsys(Context& ctx) {
  const Json& params = ctx.feature.params;
  const auto type = params.value("type", "offset");
  kernel::Frame base;
  if (params.contains("reference") && isEmbedded(params["reference"])) {
    const char* what = "the coordinate system it is offset from";
    if (params["reference"].value("kind", "") != "datumCsys") {
      throw std::invalid_argument(std::string(what) + " is an embedded object of another kind than datumCsys");
    }
    base = withEmbedded(ctx, params["reference"], "plane", what,
                        [&](const Json& standIn) { return ctx.state.systems.at(standIn.at("id").get<std::uint32_t>()); });
  } else if (params.contains("reference")) {
    const auto found = ctx.state.systems.find(params["reference"].at("id").get<std::uint32_t>());
    if (found == ctx.state.systems.end()) {
      throw std::runtime_error("the coordinate system it is offset from is missing or suppressed");
    }
    base = found->second;
  }
  kernel::Frame frame = base;
  const auto directionOf = [&](const char* key, const char* what) { return unit(ctx.axis(params.at(key), what).direction, what); };
  if (type == "offset") {
    const Vec shift = params.contains("translation") ? ctx.vec(params["translation"], "translation") : Vec{};
    const Vec angles = params.contains("rotation") ? ctx.vec(params["rotation"], "rotation") : Vec{};
    const auto order = params.value("order", "translateRotate");
    if (order != "translateRotate" && order != "rotateTranslate") {
      throw std::invalid_argument("unknown order of an offset coordinate system: " + order + " (translateRotate or rotateTranslate)");
    }
    // About the X, then the Y, then the Z axis of the reference.
    const std::array<Vec, 3> about{base.x, base.y, base.normal};
    for (std::size_t k = 0; k < 3; ++k) {
      frame.x = turned(frame.x, about[k], angles[k]);
      frame.y = turned(frame.y, about[k], angles[k]);
      frame.normal = turned(frame.normal, about[k], angles[k]);
    }
    // Rotated first, the translation runs along the turned axes.
    frame.origin = placed(order == "translateRotate" ? base : frame, shift);
  } else if (type == "originXPointYPoint") {
    frame.origin = ctx.point(params.at("origin"), "origin");
    const Vec along = minus(ctx.point(params.at("xPoint"), "xPoint"), frame.origin);
    if (length(along) < 1e-9) {
      throw std::runtime_error("the origin and the point of the X axis are the same point");
    }
    frame.x = unit(along, "the X axis");
    frame.y = squared(minus(ctx.point(params.at("yPoint"), "yPoint"), frame.origin), frame.x, "the three points are in line: the X and Y axes");
    frame.normal = cross(frame.x, frame.y);
  } else if (type == "xAxisYAxisOrigin") {
    const kernel::Axis x = ctx.axis(params.at("xAxis"), "the X axis");
    frame.origin = params.contains("origin") ? ctx.point(params["origin"], "origin") : x.point;
    frame.x = unit(x.direction, "the X axis");
    frame.y = squared(directionOf("yAxis", "the Y axis"), frame.x, "the X axis and the Y axis");
    frame.normal = cross(frame.x, frame.y);
  } else if (type == "zAxisXAxisOrigin" || type == "zAxisYAxisOrigin") {
    const kernel::Axis z = ctx.axis(params.at("zAxis"), "the Z axis");
    frame.origin = params.contains("origin") ? ctx.point(params["origin"], "origin") : z.point;
    frame.normal = unit(z.direction, "the Z axis");
    if (type == "zAxisXAxisOrigin") {
      frame.x = squared(directionOf("xAxis", "the X axis"), frame.normal, "the Z axis and the X axis");
      frame.y = cross(frame.normal, frame.x);
    } else {
      frame.y = squared(directionOf("yAxis", "the Y axis"), frame.normal, "the Z axis and the Y axis");
      frame.x = cross(frame.y, frame.normal);
    }
  } else if (type == "planeXAxisPoint" || type == "planeYAxisPoint") {
    const kernel::Frame plane = ctx.plane(params.at("plane"), "its plane");
    const Vec at = ctx.point(params.at("point"), "point");
    frame.origin = minus(at, scaled(plane.normal, dot(minus(at, plane.origin), plane.normal)));
    frame.normal = plane.normal;
    if (type == "planeXAxisPoint") {
      frame.x = squared(directionOf("xAxis", "the X axis"), frame.normal, "the normal of the plane and the X axis");
      frame.y = cross(frame.normal, frame.x);
    } else {
      frame.y = squared(directionOf("yAxis", "the Y axis"), frame.normal, "the normal of the plane and the Y axis");
      frame.x = cross(frame.y, frame.normal);
    }
  } else if (type == "threePlanes") {
    const Json& planes = params.at("planes");
    if (!planes.is_array() || planes.size() != 3) {
      throw std::invalid_argument("three planes are needed");
    }
    const kernel::Frame a = ctx.plane(planes[0], "its first plane");
    const kernel::Frame b = ctx.plane(planes[1], "its second plane");
    const kernel::Frame c = ctx.plane(planes[2], "its third plane");
    const double determinant = dot(a.normal, cross(b.normal, c.normal));
    if (std::abs(determinant) < 1e-9) {
      throw std::runtime_error("the three planes do not meet in one point: two of them are parallel, or all three share a direction");
    }
    frame.origin = scaled(plus(plus(scaled(cross(b.normal, c.normal), dot(a.normal, a.origin)),
                                    scaled(cross(c.normal, a.normal), dot(b.normal, b.origin))),
                               scaled(cross(a.normal, b.normal), dot(c.normal, c.origin))),
                          1.0 / determinant);
    frame.x = a.normal;
    frame.y = squared(b.normal, frame.x, "the first two planes");
    frame.normal = cross(frame.x, frame.y);
  } else if (type != "absolute") {
    throw std::invalid_argument("unknown type of datum coordinate system: " + type);
  }
  ctx.state.systems.insert_or_assign(ctx.feature.id, frame);
  ctx.feature.info["frame"] = frameToJson(frame);
}

namespace {

// Far above the ids of features and of the edges of curves, counted up by
// nesting: an embedded object is removed before its sibling is defined, and
// one nested in another is applied, then removed, before the outer one is stored.
constexpr std::uint32_t embeddedBase = 0xFFFF0000U;
constexpr std::uint32_t deepestNesting = 16;

struct EmbeddedKind {
  void (*apply)(Context&);
  const char* noun;
  std::set<std::string> roles;
};

const std::map<std::string, EmbeddedKind>& embeddedKinds() {
  static const std::map<std::string, EmbeddedKind> kinds = {
      {"point", {applyPoint, "point", {"point"}}},
      {"datumAxis", {applyDatumAxis, "vector", {"point", "axis"}}},
      {"datumPlane", {applyDatumPlane, "plane", {"axis", "plane"}}},
      {"datumCsys", {applyDatumCsys, "coordinate system", {"point", "axis", "plane"}}},
  };
  return kinds;
}

}  // namespace

bool isEmbedded(const Json& ref) { return ref.is_object() && ref.value("type", "") == "embedded"; }

std::uint32_t defineEmbedded(Context& ctx, const Json& ref, const std::string& role, const std::string& what) {
  const auto kindName = ref.value("kind", "");
  const auto found = embeddedKinds().find(kindName);
  if (found == embeddedKinds().end()) {
    throw std::invalid_argument("unknown kind of embedded object in " + what + ": \"" + kindName +
                                "\" (point, datumAxis, datumPlane or datumCsys)");
  }
  const EmbeddedKind& kind = found->second;
  if (!kind.roles.contains(role)) {
    throw std::invalid_argument(what + " is an embedded " + kind.noun + ", which does not give a " + role);
  }
  if (!ref.contains("params") || !ref["params"].is_object()) {
    throw std::invalid_argument("the embedded " + std::string(kind.noun) + " of " + what + " has no params");
  }
  if (ctx.state.nesting >= deepestNesting) {
    throw std::invalid_argument("the embedded objects of " + what + " are nested too deep");
  }
  Feature scratch;
  scratch.id = embeddedBase + ctx.state.nesting;
  scratch.type = kindName;
  scratch.params = ref["params"];
  Context inner{scratch, ctx.state, ctx.expressions};
  const auto prefix = what + ", an embedded " + kind.noun + ": ";
  ++ctx.state.nesting;
  try {
    kind.apply(inner);
  } catch (const std::invalid_argument& error) {
    --ctx.state.nesting;
    dropEmbedded(ctx.state, scratch.id);
    throw std::invalid_argument(prefix + error.what());
  } catch (const kernel::GeometryFault&) {
    throw;
  } catch (const std::exception& error) {
    --ctx.state.nesting;
    dropEmbedded(ctx.state, scratch.id);
    throw std::runtime_error(prefix + error.what());
  }
  --ctx.state.nesting;
  ctx.touched.insert(ctx.touched.end(), inner.touched.begin(), inner.touched.end());
  // What the object came to, for a dialog to draw it: in the order the references were resolved.
  scratch.info.erase("extent");
  scratch.info["of"] = what;
  scratch.info["kind"] = kindName;
  ctx.feature.info["embedded"].push_back(std::move(scratch.info));
  return scratch.id;
}

void dropEmbedded(State& state, std::uint32_t id) {
  state.points.erase(id);
  state.axes.erase(id);
  state.planes.erase(id);
  state.systems.erase(id);
}

}  // namespace model::replay
