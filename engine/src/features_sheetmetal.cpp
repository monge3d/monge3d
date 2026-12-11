// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "features.hpp"

#include <algorithm>
#include <cmath>
#include <functional>
#include <initializer_list>
#include <limits>
#include <map>
#include <numbers>
#include <optional>
#include <ranges>
#include <sstream>
#include <utility>

// Sheet metal: a body of constant thickness made of webs and bends. The structure is kept as data
// in the info of each feature (`info.sheetMetal`), from which the formed solid is built here and the
// flat pattern will be unfolded, rather than read back from the shape.

namespace model::replay {

Json sheetMetalPreferences(const Json& stored) {
  Json preferences = {{"thickness", 1.0}, {"radius", 1.0}, {"reliefDepth", 3.0}, {"reliefWidth", 3.0}, {"neutralFactor", 0.33}};
  for (auto& [key, value] : preferences.items()) {
    if (stored.is_object() && stored.contains(key) && stored[key].is_number()) {
      value = stored[key];
    }
  }
  return preferences;
}

namespace {

constexpr double tiny = 1e-7;

double preference(const Context& ctx, const std::string& key) {
  return ctx.expressions.defaultOf("sheetMetal." + key).value_or(sheetMetalPreferences(Json::object())[key].get<double>());
}

struct SheetBody {
  Body* body = nullptr;
  Json* data = nullptr;
};

// One sheet metal body per part for now: the one its base tab made.
SheetBody sheetBody(Context& ctx) {
  if (ctx.state.sheetMetal.empty()) {
    throw std::runtime_error("the part has no sheet metal body: start it with a base tab");
  }
  auto& [name, data] = *ctx.state.sheetMetal.begin();
  Body* body = findBody(ctx.state.bodies, name);
  if (body == nullptr) {
    throw std::runtime_error("the sheet metal body no longer exists");
  }
  return {body, &data};
}

void noteFeature(Json& data, std::uint32_t id) { data["features"].push_back(id); }

kernel::Profile polygon(const kernel::Frame& frame, const std::vector<std::array<double, 2>>& corners) {
  kernel::Profile profile;
  profile.frame = frame;
  for (std::size_t k = 0; k < corners.size(); ++k) {
    kernel::ProfileCurve curve;
    curve.entity = static_cast<std::uint32_t>(k + 1);
    curve.a = corners[k];
    curve.b = corners[(k + 1) % corners.size()];
    profile.curves.push_back(curve);
  }
  return profile;
}

}  // namespace

void applySheetTab(Context& ctx) {
  const Json& params = ctx.feature.params;
  const std::string type = params.value("type", ctx.state.sheetMetal.empty() ? "base" : "secondary");
  if (type != "base" && type != "secondary") {
    throw std::invalid_argument("a tab is base or secondary");
  }
  const SweptSection section = sectionOf(ctx, params);
  const kernel::Profile& profile = section.profile;
  const kernel::Frame& frame = profile.frame;
  const std::string prefix = "tab:" + ctx.tag();

  if (type == "base") {
    if (!ctx.state.sheetMetal.empty()) {
      throw std::runtime_error("the part already has a sheet metal body: this tab can only be secondary");
    }
    const double thickness = ctx.numOr(params, "thickness", preference(ctx, "thickness"));
    if (thickness <= 0.0) {
      throw std::invalid_argument("the thickness of a tab must be positive");
    }
    const bool reverse = params.value("reverse", false);
    const Vec direction = scaled(frame.normal, reverse ? -1.0 : 1.0);
    kernel::Solid web = kernel::Solid::extrude(profile, 0.0, thickness, prefix, direction);
    if (web.sheet()) {
      throw std::invalid_argument("the section of a tab must be closed");
    }
    if (web.lumps().size() != 1) {
      throw std::invalid_argument("the section of a base tab must be one piece: its loops other than the outer one are cutouts inside it");
    }
    std::vector<kernel::Solid> tools;
    tools.push_back(std::move(web));
    combineTools(ctx, std::move(tools), Json{{"boolean", "none"}}, "none");
    const auto made = std::find_if(ctx.state.bodies.begin(), ctx.state.bodies.end(), [&](const Body& body) { return body.feature == ctx.feature.id; });
    if (made == ctx.state.bodies.end()) {
      throw std::logic_error("the base tab made no body");
    }
    Json& data = ctx.state.sheetMetal[made->name];
    data = {{"thickness", thickness}, {"features", Json::array()}};
    noteFeature(data, ctx.feature.id);
    ctx.feature.info["body"] = made->name;
    ctx.feature.info["sheetMetal"] = {{"type", "base"},
                                      {"thickness", thickness},
                                      {"webs", Json::array({{{"frame", frameToJson(frame)}, {"direction", direction}, {"thickness", thickness}}})},
                                      {"bends", Json::array()}};
    return;
  }

  const SheetBody sheet = sheetBody(ctx);
  const std::string name = sheet.body->name;
  const double thickness = sheet.data->at("thickness").get<double>();
  // The tab lies in the plane of a face of the body and grows into the thickness behind that face.
  const kernel::Solid& solid = sheet.body->solid;
  std::optional<double> sense;
  const auto faceCount = static_cast<std::uint32_t>(solid.faceNames().size());
  for (std::uint32_t id = 1; id <= faceCount && !sense.has_value(); ++id) {
    const kernel::FaceGeometry face = solid.faceGeometry(id, false);
    if (face.kind != kernel::FaceGeometry::Kind::Plane) {
      continue;
    }
    const double facing = dot(face.direction, frame.normal);
    if (std::abs(std::abs(facing) - 1.0) < 1e-9 && std::abs(dot(minus(frame.origin, face.point), frame.normal)) < 1e-6) {
      sense = facing > 0.0 ? -1.0 : 1.0;
    }
  }
  if (!sense.has_value()) {
    throw std::invalid_argument("a secondary tab is sketched in the plane of a flat face of the sheet metal body");
  }
  const Vec direction = scaled(frame.normal, sense.value());
  kernel::Solid web = kernel::Solid::extrude(profile, 0.0, thickness, prefix, direction);
  if (web.sheet()) {
    throw std::invalid_argument("the section of a tab must be closed");
  }
  std::vector<kernel::Solid> tools;
  tools.push_back(std::move(web));
  combineTools(ctx, std::move(tools), Json{{"boolean", "unite"}, {"target", name}}, "none");
  noteFeature(ctx.state.sheetMetal[name], ctx.feature.id);
  ctx.feature.info["sheetMetal"] = {{"type", "secondary"},
                                    {"thickness", thickness},
                                    {"webs", Json::array({{{"frame", frameToJson(frame)}, {"direction", direction}, {"thickness", thickness}}})},
                                    {"bends", Json::array()}};
}

namespace {

// A straight edge of the sheet between a flat face of a web and a face of its thickness, in the frame bends
// are made on it in: `u` leaves the body across the thickness face, `w` is the outward normal of the web's
// face, and `x = u cross w` runs along the edge from `origin`. The web occupies u <= 0, -T <= w <= 0.
struct SheetEdge {
  Vec origin{};
  Vec u{};
  Vec w{};
  Vec x{};
  double length = 0.0;
};

std::optional<SheetEdge> sheetEdgeOf(const kernel::Solid& solid, std::uint32_t id, double thickness) {
  const kernel::EdgeGeometry line = solid.edgeGeometry(id);
  if (line.kind != kernel::EdgeGeometry::Kind::Line) {
    return std::nullopt;
  }
  const std::vector<std::uint32_t> faces = solid.neighbours(kernel::EntityKind::Edge, id, kernel::EntityKind::Face);
  if (faces.size() != 2) {
    return std::nullopt;
  }
  const auto firstPlane = solid.planarFaceFrame(faces[0]);
  const auto secondPlane = solid.planarFaceFrame(faces[1]);
  if (!firstPlane.has_value() || !secondPlane.has_value()) {
    return std::nullopt;
  }
  // Which face is the web's and which the thickness face: the thickness face spans T behind the web face.
  for (const bool firstIsWeb : {true, false}) {
    const kernel::Frame& webFrame = firstIsWeb ? firstPlane.value() : secondPlane.value();
    const kernel::Frame& sideFrame = firstIsWeb ? secondPlane.value() : firstPlane.value();
    if (std::abs(dot(webFrame.normal, sideFrame.normal)) > 1e-6) {
      continue;
    }
    const auto span = solid.faceExtentAlong(firstIsWeb ? faces[1] : faces[0], line.start, webFrame.normal);
    // The thickness face may reach past the web face where the end of an adjacent flange lies flush with it.
    if (span[1] > -1e-6 && std::abs(span[0] + thickness) < 1e-6) {
      const Vec u = sideFrame.normal;
      const Vec w = webFrame.normal;
      const Vec x = cross(u, w);
      const bool forward = dot(minus(line.end, line.start), x) >= 0.0;
      return SheetEdge{forward ? Vec(line.start) : Vec(line.end), u, w, x, line.length};
    }
  }
  return std::nullopt;
}

// Cuts the web an edge bounds back to where a bend made on it starts, `bendStart` (negative) along `u`, from `from`
// to `to` along the edge, and a relief beside each end of the bend that lies inside the edge, where the web would tear.
Json cutForBend(Context& ctx, const Json& params, kernel::Solid& body, const SheetEdge& edge, double bendStart, double from, double to, double thickness,
                const std::string& prefix) {
  const kernel::Frame across{edge.origin, edge.u, edge.w, edge.x};
  const auto named = [&](const std::string& part) { return std::string(prefix).append(":").append(part); };
  const auto prism = [&](const std::vector<std::array<double, 2>>& corners, double a, double b, const std::string& part) {
    return kernel::Solid::extrude(polygon(across, corners), a, b, named(part), edge.x);
  };
  const auto at = [&](double along, double out, double up) { return plus(edge.origin, plus(scaled(edge.x, along), plus(scaled(edge.u, out), scaled(edge.w, up)))); };
  const double margin = thickness;
  const double edgeLength = edge.length;
  Json reliefs = Json::array();
  body = body.subtracted(prism({{bendStart, -thickness - margin}, {margin, -thickness - margin}, {margin, margin}, {bendStart, margin}}, from, to, "trim"));
  const std::string relief = params.value("relief", "square");
  if (relief != "square" && relief != "round" && relief != "none") {
    throw std::invalid_argument("the bend relief is square, round or none");
  }
  const double depth = ctx.numOr(params, "reliefDepth", preference(ctx, "reliefDepth"));
  const double width = ctx.numOr(params, "reliefWidth", preference(ctx, "reliefWidth"));
  if (relief != "none" && (depth < 0.0 || width <= 0.0)) {
    throw std::invalid_argument("the relief needs a depth that is not negative and a positive width");
  }
  const bool extend = params.value("extendRelief", false);
  const double bottom = bendStart - depth;
  for (const bool atStart : {true, false}) {
    if (relief == "none" || (atStart ? from <= tiny : to >= edgeLength - tiny)) {
      continue;
    }
    const double near = atStart ? from : to;
    const double far = extend ? (atStart ? 0.0 : edgeLength) : (atStart ? std::max(0.0, from - width) : std::min(edgeLength, to + width));
    const double a = std::min(near, far);
    const double b = std::max(near, far);
    const std::string part = atStart ? "relief1" : "relief2";
    const bool round = relief == "round" && !extend && b - a > tiny;
    const double floor = round ? bottom + (b - a) / 2.0 : bottom;
    kernel::Solid notch = prism({{floor, -thickness - margin}, {margin, -thickness - margin}, {margin, margin}, {floor, margin}}, a, b, part);
    if (round) {
      notch = notch.united(kernel::Solid::cylinder(at((a + b) / 2.0, floor, -thickness - margin), edge.w, (b - a) / 2.0, thickness + 2.0 * margin, named(std::string(part).append("end"))));
    }
    body = body.subtracted(notch);
    reliefs.push_back({{"from", a}, {"to", b}, {"depth", bendStart - bottom}, {"type", relief}});
  }
  return reliefs;
}

SheetEdge flangeEdge(Context& ctx, const Json& params, const SheetBody& sheet, double thickness, const std::string& what) {
  const EntityOn picked = ctx.entity(params.at("edge"), kernel::EntityKind::Edge, "the edge of the " + what);
  if (picked.body != sheet.body) {
    throw std::invalid_argument("the edge of a " + what + " is an edge of the sheet metal body");
  }
  if (sheet.body->solid.edgeGeometry(picked.id).kind != kernel::EdgeGeometry::Kind::Line) {
    throw std::invalid_argument("a " + what + " is made on a straight edge");
  }
  const std::optional<SheetEdge> found = sheetEdgeOf(sheet.body->solid, picked.id, thickness);
  if (!found.has_value()) {
    throw std::invalid_argument("the edge of a " + what + " is between a flat face of the sheet and a face of its thickness");
  }
  return found.value();
}

double bendRadiusOf(Context& ctx, const Json& params) {
  const double radius = ctx.numOr(params, "radius", preference(ctx, "radius"));
  if (radius <= 0.0) {
    throw std::invalid_argument("the bend radius must be positive");
  }
  return radius;
}

double neutralFactorOf(Context& ctx, const Json& params) {
  const double neutral = ctx.numOr(params, "neutralFactor", preference(ctx, "neutralFactor"));
  if (neutral < 0.0 || neutral > 1.0) {
    throw std::invalid_argument("the neutral factor lies from 0 to 1");
  }
  return neutral;
}

struct FlangeForm {
  std::string type;
  double from = 0.0;
  double to = 0.0;
  double angle = 0.0;
  double radius = 0.0;
  double neutral = 0.0;
  double bendStart = 0.0;
  double webLength = 0.0;
};

void formFlange(Context& ctx, const Json& params, const SheetBody& sheet, const SheetEdge& edge, const FlangeForm& form);

}  // namespace

// The flange is built in the frame of its edge (`SheetEdge`), toward `w`. The bend starts at u = u0 on the web:
// its axis is at (u0, R), parallel to x.
void applySheetFlange(Context& ctx) {
  const Json& params = ctx.feature.params;
  const SheetBody sheet = sheetBody(ctx);
  const double thickness = sheet.data->at("thickness").get<double>();
  const SheetEdge edge = flangeEdge(ctx, params, sheet, thickness, "flange");
  const double edgeLength = edge.length;

  const double angle = ctx.numOr(params, "angle", 90.0);
  if (angle <= 0.0 || angle >= 180.0) {
    throw std::invalid_argument("the angle of a flange lies between 0 and 180 degrees");
  }
  const double radius = bendRadiusOf(ctx, params);
  const double neutral = neutralFactorOf(ctx, params);
  const double length = ctx.num(params, "length");

  // Where the flange runs along the edge, from a to b.
  const std::string widthOption = params.value("widthOption", "full");
  const bool otherEnd = params.value("otherEnd", false);
  double from = 0.0;
  double to = edgeLength;
  const auto measured = [&](double start, double span) {
    from = otherEnd ? edgeLength - start - span : start;
    to = from + span;
  };
  if (widthOption == "atCenter") {
    const double span = ctx.numOr(params, "width", edgeLength / 3.0);
    measured((edgeLength - span) / 2.0, span);
  } else if (widthOption == "atEnd") {
    measured(0.0, ctx.num(params, "width"));
  } else if (widthOption == "fromEnd") {
    const double distance = ctx.num(params, "distance");
    measured(distance, ctx.num(params, "width"));
  } else if (widthOption == "fromBothEnds") {
    from = ctx.num(params, "distance");
    to = edgeLength - ctx.num(params, "distance2");
  } else if (widthOption != "full") {
    throw std::invalid_argument("the width option of a flange is full, atCenter, atEnd, fromEnd or fromBothEnds");
  }
  if (to - from <= tiny) {
    throw std::invalid_argument("the width of the flange must be positive");
  }
  if (from < -tiny || to > edgeLength + tiny) {
    throw std::invalid_argument("the flange runs past the ends of its edge");
  }
  from = std::max(from, 0.0);
  to = std::min(to, edgeLength);

  const double turn = angle * degree;
  const double tanHalf = std::tan(turn / 2.0);
  const std::string inset = params.value("inset", "materialInside");
  double bendStart = 0.0;
  if (inset == "materialInside") {
    bendStart = -(radius + thickness) * tanHalf;
  } else if (inset == "materialOutside") {
    bendStart = -radius * tanHalf;
  } else if (inset != "bendOutside") {
    throw std::invalid_argument("the inset of a flange is materialInside, materialOutside or bendOutside");
  }
  // The offset moves the flange along the normal of its web, away from the body when positive.
  const double offset = ctx.numOr(params, "flangeOffset", 0.0) * (params.value("reverseOffset", false) ? -1.0 : 1.0);
  bendStart += offset / std::sin(turn);

  const std::string reference = params.value("lengthReference", "inside");
  double webLength = length;
  if (reference == "inside") {
    webLength -= radius * tanHalf;
  } else if (reference == "outside") {
    webLength -= (radius + thickness) * tanHalf;
  } else if (reference != "web") {
    throw std::invalid_argument("the length reference of a flange is inside, outside or web");
  }
  if (webLength <= tiny) {
    throw std::invalid_argument("the flange is shorter than its bend: lengthen it, or measure its length from the web");
  }

  formFlange(ctx, params, sheet, edge, {"flange", from, to, angle, radius, neutral, bendStart, webLength});
}

namespace {

// A half turn folds the edge back over its web: the flange length is that of the straight web past the bend.
// The inset puts on the edge the farthest point of the outer face of the bend (Material Inside), of its inner
// face (Material Outside), or the start of the bend (Bend Outside), as the virtual sharps do at a quarter turn.
void applyOpenHem(Context& ctx, const Json& params, const SheetBody& sheet, double thickness) {
  const SheetEdge edge = flangeEdge(ctx, params, sheet, thickness, "hem flange");
  const double radius = bendRadiusOf(ctx, params);
  const double neutral = neutralFactorOf(ctx, params);
  const double length = ctx.num(params, "length");
  if (length <= tiny) {
    throw std::invalid_argument("the flange length of a hem must be positive");
  }
  const std::string inset = params.value("inset", "materialInside");
  double bendStart = 0.0;
  if (inset == "materialInside") {
    bendStart = -(radius + thickness);
  } else if (inset == "materialOutside") {
    bendStart = -radius;
  } else if (inset != "bendOutside") {
    throw std::invalid_argument("the inset of a hem flange is materialInside, materialOutside or bendOutside");
  }
  formFlange(ctx, params, sheet, edge, {"hem", 0.0, edge.length, 180.0, radius, neutral, bendStart, length});
}

}  // namespace

void applySheetHem(Context& ctx) {
  const Json& params = ctx.feature.params;
  const SheetBody sheet = sheetBody(ctx);
  const std::string type = params.value("type", "open");
  if (type != "open") {
    throw std::invalid_argument("the type of a hem flange is open");
  }
  applyOpenHem(ctx, params, sheet, sheet.data->at("thickness").get<double>());
}

// Break Corner: corners of the outline, edges across the thickness between two flat faces that meet at an angle.
void applySheetBreakCorner(Context& ctx) {
  const Json& params = ctx.feature.params;
  const SheetBody sheet = sheetBody(ctx);
  const double thickness = sheet.data->at("thickness").get<double>();
  const kernel::Solid& solid = sheet.body->solid;
  const std::string method = params.value("method", "blend");
  if (method != "blend" && method != "chamfer") {
    throw std::invalid_argument("a corner is broken by a blend or a chamfer");
  }
  if (!params.contains("edges") || !params["edges"].is_array() || params["edges"].empty()) {
    throw std::invalid_argument("select the corners to break");
  }
  std::vector<std::uint32_t> ids;
  for (const Json& ref : params["edges"]) {
    const EntityOn picked = ctx.entity(ref, kernel::EntityKind::Edge, "a corner to break");
    if (picked.body != sheet.body) {
      throw std::invalid_argument("a corner to break is an edge of the sheet metal body");
    }
    const kernel::EdgeGeometry line = solid.edgeGeometry(picked.id);
    const std::vector<std::uint32_t> faces = solid.neighbours(kernel::EntityKind::Edge, picked.id, kernel::EntityKind::Face);
    const auto first = faces.size() == 2 ? solid.planarFaceFrame(faces[0]) : std::nullopt;
    const auto second = faces.size() == 2 ? solid.planarFaceFrame(faces[1]) : std::nullopt;
    if (line.kind != kernel::EdgeGeometry::Kind::Line || std::abs(line.length - thickness) > 1e-6 || !first.has_value() || !second.has_value() ||
        std::abs(dot(first->normal, second->normal)) > 1.0 - 1e-9) {
      throw std::invalid_argument("a corner to break is a straight edge across the thickness, between two flat faces at an angle");
    }
    ids.push_back(picked.id);
  }
  const std::string prefix = "breakCorner:" + ctx.tag();
  if (method == "blend") {
    const double radius = ctx.num(params, "radius");
    if (radius <= 0.0) {
      throw std::invalid_argument("the radius of a broken corner must be positive");
    }
    const std::vector<kernel::BlendSet> sets{{ids, radius}};
    sheet.body->solid = solid.filletEdges(sets, prefix);
  } else {
    const double distance = ctx.num(params, "distance");
    if (distance <= 0.0) {
      throw std::invalid_argument("the distance of a broken corner must be positive");
    }
    kernel::ChamferSection section;
    section.distance = distance;
    sheet.body->solid = solid.chamferEdges(ids, section, prefix);
  }
  noteFeature(ctx.state.sheetMetal[sheet.body->name], ctx.feature.id);
  ctx.feature.info["target"] = sheet.body->name;
}

namespace {

// A bend and its web made on an edge from `from` to `to` along it, the web `webLength` long past the bend.
void formFlange(Context& ctx, const Json& params, const SheetBody& sheet, const SheetEdge& edge, const FlangeForm& form) {
  const std::string name = sheet.body->name;
  const double thickness = sheet.data->at("thickness").get<double>();
  const kernel::Solid& solid = sheet.body->solid;
  const Vec& u = edge.u;
  const Vec& w = edge.w;
  const Vec& x = edge.x;
  const Vec& origin = edge.origin;
  const double from = form.from;
  const double to = form.to;
  const double angle = form.angle;
  const double radius = form.radius;
  const double neutral = form.neutral;
  const double bendStart = form.bendStart;
  const double webLength = form.webLength;
  const double turn = angle * degree;
  const std::string prefix = form.type + ":" + ctx.tag();
  const kernel::Frame across{origin, u, w, x};
  const auto named = [&](const std::string& part) { return std::string(prefix).append(":").append(part); };
  const auto prism = [&](const std::vector<std::array<double, 2>>& corners, double a, double b, const std::string& part) {
    return kernel::Solid::extrude(polygon(across, corners), a, b, named(part), x);
  };
  const auto at = [&](double along, double out, double up) { return plus(origin, plus(scaled(x, along), plus(scaled(u, out), scaled(w, up)))); };

  kernel::Solid body = solid.copy();
  Json reliefs = Json::array();
  if (bendStart < -tiny) {
    reliefs = cutForBend(ctx, params, body, edge, bendStart, from, to, thickness, prefix);
  } else if (bendStart > tiny) {
    body = body.united(prism({{0.0, -thickness}, {bendStart, -thickness}, {bendStart, 0.0}, {0.0, 0.0}}, from, to, "strip"));
  }

  kernel::Profile section = polygon(kernel::Frame{at(0.0, bendStart, 0.0), x, w, scaled(u, -1.0)}, {{from, -thickness}, {to, -thickness}, {to, 0.0}, {from, 0.0}});
  const kernel::Axis axis{at(0.0, bendStart, radius), x};
  kernel::Solid bend = kernel::Solid::revolve(section, axis, 0.0, angle, named("bend"));

  const std::array<double, 2> normal = {-std::sin(turn), std::cos(turn)};
  const std::array<double, 2> tangent = {std::cos(turn), std::sin(turn)};
  const auto rim = [&](double r, double along) {
    return std::array<double, 2>{bendStart - r * normal[0] + along * tangent[0], radius - r * normal[1] + along * tangent[1]};
  };
  kernel::Solid web = prism({rim(radius + thickness, 0.0), rim(radius + thickness, webLength), rim(radius, webLength), rim(radius, 0.0)}, from, to, "web");
  sheet.body->solid = body.united(bend.united(web));

  const auto point3 = [&](const std::array<double, 2>& p, double along) { return at(along, p[0], p[1]); };
  noteFeature(ctx.state.sheetMetal[name], ctx.feature.id);
  ctx.feature.info["target"] = name;
  ctx.feature.info["sheetMetal"] = {
      {"type", form.type},
      {"thickness", thickness},
      {"bends",
       Json::array({{{"radius", radius},
                     {"angle", angle},
                     {"neutralFactor", neutral},
                     {"thickness", thickness},
                     {"axis", {{"point", axis.point}, {"direction", axis.direction}}},
                     {"width", to - from},
                     // Where the bend leaves the web it is made on, on the inner side, from one end to the other.
                     {"line", Json::array({at(from, bendStart, 0.0), at(to, bendStart, 0.0)})},
                     {"webNormal", w},
                     {"outward", u},
                     {"flatLength", (radius + neutral * thickness) * turn}}})},
      {"webs",
       Json::array({{{"length", webLength},
                     {"thickness", thickness},
                     {"corners", Json::array({point3(rim(radius, 0.0), from), point3(rim(radius, 0.0), to), point3(rim(radius, webLength), to),
                                              point3(rim(radius, webLength), from)})}}})},
      {"trimmed", std::max(0.0, -bendStart)},
      {"reliefs", std::move(reliefs)}};
}

using Point2 = std::array<double, 2>;

Point2 add2(const Point2& a, const Point2& b) { return {a[0] + b[0], a[1] + b[1]}; }
Point2 sub2(const Point2& a, const Point2& b) { return {a[0] - b[0], a[1] - b[1]}; }
Point2 scaled2(const Point2& a, double k) { return {a[0] * k, a[1] * k}; }
double dot2(const Point2& a, const Point2& b) { return a[0] * b[0] + a[1] * b[1]; }
double cross2(const Point2& a, const Point2& b) { return a[0] * b[1] - a[1] * b[0]; }
double length2(const Point2& a) { return std::hypot(a[0], a[1]); }
Point2 left2(const Point2& a) { return {-a[1], a[0]}; }
Point2 unit2(const Point2& a) { return scaled2(a, 1.0 / length2(a)); }
bool same2(const Point2& a, const Point2& b) { return length2(sub2(a, b)) < 1e-6; }

// One piece of an open profile, run from its start: a line from `a` to `b`, or an arc from `a` to `b` about
// `centre`, turning by `sweep` radians, counterclockwise when positive.
struct Piece {
  bool arc = false;
  Point2 a{};
  Point2 b{};
  Point2 centre{};
  double radius = 0.0;
  double sweep = 0.0;
  // A line's direction as drawn, which trimming it for its bends must not turn round.
  Point2 along{};
};

Point2 tangentAt(const Piece& piece, const Point2& p) {
  if (!piece.arc) {
    return piece.along;
  }
  return scaled2(left2(unit2(sub2(p, piece.centre))), piece.sweep > 0.0 ? 1.0 : -1.0);
}

void runBackwards(Piece& piece) {
  std::swap(piece.a, piece.b);
  piece.sweep = -piece.sweep;
  piece.along = scaled2(piece.along, -1.0);
}

const char* const openChain = "the profile of a contour flange is one open chain of lines and arcs";

// A flange is bent from lines and arcs only: a spline would be read as the line between its ends.
void refuseSplines(const std::vector<kernel::ProfileCurve>& curves) {
  for (const kernel::ProfileCurve& curve : curves) {
    if (curve.kind == kernel::ProfileCurve::Kind::Spline || curve.kind == kernel::ProfileCurve::Kind::Ellipse) {
      throw std::invalid_argument("the profile of a contour flange is made of lines and arcs: a spline cannot be bent, nor an ellipse");
    }
  }
}

// The curves of a sketch chained into one open profile, run from the free end `first` prefers to the other.
std::vector<Piece> chained(const std::vector<kernel::ProfileCurve>& curves, const std::function<bool(const Point2&, const Point2&)>& first) {
  refuseSplines(curves);
  std::vector<Piece> loose;
  loose.reserve(curves.size());
  for (const kernel::ProfileCurve& curve : curves) {
    if (curve.kind == kernel::ProfileCurve::Kind::Circle) {
      throw std::invalid_argument(openChain);
    }
    Piece piece;
    piece.a = curve.a;
    piece.b = curve.b;
    if (curve.kind == kernel::ProfileCurve::Kind::Arc) {
      const Point2 ra = sub2(curve.a, curve.centre);
      const Point2 rb = sub2(curve.b, curve.centre);
      piece.arc = true;
      piece.centre = curve.centre;
      piece.radius = length2(ra);
      piece.sweep = std::atan2(cross2(ra, rb), dot2(ra, rb));
      if (piece.sweep <= 1e-12) {
        piece.sweep += 2.0 * std::numbers::pi;
      }
    } else {
      if (length2(sub2(curve.b, curve.a)) < tiny) {
        throw std::invalid_argument(openChain);
      }
      piece.along = unit2(sub2(curve.b, curve.a));
    }
    loose.push_back(piece);
  }
  if (loose.empty()) {
    throw std::invalid_argument(openChain);
  }
  const auto meeting = [&](const Point2& p) {
    return std::count_if(loose.begin(), loose.end(), [&](const Piece& piece) { return same2(piece.a, p); }) +
           std::count_if(loose.begin(), loose.end(), [&](const Piece& piece) { return same2(piece.b, p); });
  };
  std::vector<Point2> ends;
  for (const Piece& piece : loose) {
    for (const Point2& p : {piece.a, piece.b}) {
      const auto count = meeting(p);
      if (count > 2) {
        throw std::invalid_argument(openChain);
      }
      if (count == 1) {
        ends.push_back(p);
      }
    }
  }
  if (ends.size() != 2) {
    throw std::invalid_argument(openChain);
  }
  Point2 at = first(ends[0], ends[1]) ? ends[0] : ends[1];
  std::vector<Piece> chain;
  chain.reserve(loose.size());
  std::vector<bool> used(loose.size(), false);
  for (std::size_t n = 0; n < loose.size(); ++n) {
    std::size_t k = 0;
    while (k < loose.size() && (used[k] || (!same2(loose[k].a, at) && !same2(loose[k].b, at)))) {
      ++k;
    }
    if (k == loose.size()) {
      throw std::invalid_argument(openChain);
    }
    used[k] = true;
    Piece piece = loose[k];
    if (!same2(piece.a, at)) {
      runBackwards(piece);
    }
    piece.a = at;
    if (piece.arc) {
      piece.radius = length2(sub2(piece.a, piece.centre));
      piece.b = add2(piece.centre, scaled2(unit2(sub2(piece.b, piece.centre)), piece.radius));
    }
    at = piece.b;
    chain.push_back(piece);
  }
  return chain;
}

// Whether the profile draws the inner face of a bend turning by `sweep`: the material lies on its `side` (+1 left
// of the run, -1 right), so it does when the bend turns away from the material.
bool drawnInside(double sweep, int side) { return (sweep > 0.0 ? 1 : -1) * side < 0; }

// The profile with a bend in each of its sharp corners, tangent to both lines, of inside radius `radius`: so
// `radius` + thickness where the profile draws the outer face. Arcs are bends of their own radius.
// Corners under `tangentTurn` radians are not corners: lines meeting so are one line, a line and an arc so are
// tangent. `keepFirst` leaves the first piece a piece of its own, for a profile whose first line is only the web
// the second starts from.
constexpr double tangentTurn = 1e-6;

std::vector<Piece> rounded(const std::vector<Piece>& chain, int side, double radius, double thickness, bool keepFirst = false) {
  std::vector<Piece> out;
  out.reserve(2 * chain.size());
  out.push_back(chain.front());
  for (std::size_t k = 1; k < chain.size(); ++k) {
    Piece next = chain[k];
    const Point2 t1 = tangentAt(out.back(), out.back().b);
    const Point2 t2 = tangentAt(next, next.a);
    const double turn = std::atan2(cross2(t1, t2), dot2(t1, t2));
    if (std::abs(turn) < tangentTurn) {
      if (!out.back().arc && !next.arc && !(keepFirst && out.size() == 1)) {
        out.back().b = next.b;
      } else {
        next.a = out.back().b;
        out.push_back(next);
      }
      continue;
    }
    if (out.back().arc || next.arc) {
      throw std::invalid_argument("an arc of the profile of a contour flange is tangent to the curves it meets");
    }
    if (std::numbers::pi - std::abs(turn) < tangentTurn) {
      throw std::invalid_argument("the profile of a contour flange folds back on itself");
    }
    const double r = drawnInside(turn, side) ? radius : radius + thickness;
    const double cut = r * std::tan(std::abs(turn) / 2.0);
    const Point2 corner = out.back().b;
    out.back().b = sub2(corner, scaled2(t1, cut));
    next.a = add2(corner, scaled2(t2, cut));
    Piece bend;
    bend.arc = true;
    bend.a = out.back().b;
    bend.b = next.a;
    bend.centre = add2(bend.a, scaled2(left2(t1), turn > 0.0 ? r : -r));
    bend.radius = r;
    bend.sweep = turn;
    out.push_back(bend);
    out.push_back(next);
  }
  for (const Piece& piece : out) {
    if (piece.arc) {
      if (!drawnInside(piece.sweep, side) && piece.radius - thickness <= tiny) {
        throw std::invalid_argument("an arc of the profile of a contour flange drawn on the outside of its bend has a radius no larger than the thickness");
      }
    } else if (dot2(sub2(piece.b, piece.a), piece.along) <= tiny) {
      throw std::invalid_argument("a line of the profile of a contour flange is too short for the bends at its ends");
    }
  }
  return out;
}

kernel::ProfileCurve curveOf(const Piece& piece, std::uint32_t entity) {
  kernel::ProfileCurve curve;
  curve.entity = entity;
  curve.a = piece.a;
  curve.b = piece.b;
  if (piece.arc) {
    curve.kind = kernel::ProfileCurve::Kind::Arc;
    curve.centre = piece.centre;
    if (piece.sweep < 0.0) {
      std::swap(curve.a, curve.b);
    }
  }
  return curve;
}

// The piece moved by the thickness to the side of the material.
Piece offsetOf(const Piece& piece, int side, double thickness) {
  Piece moved = piece;
  if (piece.arc) {
    moved.radius = piece.radius - (piece.sweep > 0.0 ? 1.0 : -1.0) * side * thickness;
    moved.a = add2(piece.centre, scaled2(unit2(sub2(piece.a, piece.centre)), moved.radius));
    moved.b = add2(piece.centre, scaled2(unit2(sub2(piece.b, piece.centre)), moved.radius));
  } else {
    const Point2 by = scaled2(left2(piece.along), side * thickness);
    moved.a = add2(piece.a, by);
    moved.b = add2(piece.b, by);
  }
  return moved;
}

// The cross-section of the sheet the profile draws one face of: the profile, its offset by the thickness on the
// side of the material, and the two ends.
kernel::Profile crossSection(const std::vector<Piece>& pieces, int side, double thickness, const kernel::Frame& frame) {
  kernel::Profile profile;
  profile.frame = frame;
  const auto count = static_cast<std::uint32_t>(pieces.size());
  for (std::uint32_t k = 0; k < count; ++k) {
    profile.curves.push_back(curveOf(pieces[k], k + 1));
    profile.curves.push_back(curveOf(offsetOf(pieces[k], side, thickness), count + k + 1));
  }
  for (const bool start : {true, false}) {
    kernel::ProfileCurve cap;
    cap.entity = start ? 2 * count + 1 : 2 * count + 2;
    const Piece& end = start ? pieces.front() : pieces.back();
    const Piece moved = offsetOf(end, side, thickness);
    cap.a = start ? end.a : end.b;
    cap.b = start ? moved.a : moved.b;
    profile.curves.push_back(cap);
  }
  return profile;
}

// The bends and webs of a contour flange for `info.sheetMetal`, swept from `z0` to `z1` along the normal of
// `frame`, in whose x and y the pieces are drawn.
std::pair<Json, Json> structureOf(const std::vector<Piece>& pieces, int side, double thickness, double neutral, const kernel::Frame& frame, double z0, double z1) {
  const auto point = [&](const Point2& p, double z) { return placed(frame, {p[0], p[1], z}); };
  const auto inPlane = [&](const Point2& v) { return plus(scaled(frame.x, v[0]), scaled(frame.y, v[1])); };
  Json bends = Json::array();
  Json webs = Json::array();
  for (const Piece& piece : pieces) {
    if (!piece.arc) {
      webs.push_back({{"length", length2(sub2(piece.b, piece.a))},
                      {"thickness", thickness},
                      {"corners", Json::array({point(piece.a, z0), point(piece.b, z0), point(piece.b, z1), point(piece.a, z1)})}});
      continue;
    }
    const double inner = drawnInside(piece.sweep, side) ? piece.radius : piece.radius - thickness;
    const Point2 radial = unit2(sub2(piece.a, piece.centre));
    const Point2 start = add2(piece.centre, scaled2(radial, inner));
    const Vec u = inPlane(tangentAt(piece, piece.a));
    const Vec w = inPlane(scaled2(radial, -1.0));
    const Vec axis = cross(u, w);
    Vec p0 = point(start, z0);
    Vec p1 = point(start, z1);
    if (dot(minus(p1, p0), axis) < 0.0) {
      std::swap(p0, p1);
    }
    const double turn = std::abs(piece.sweep);
    bends.push_back({{"radius", inner},
                     {"angle", turn / degree},
                     {"neutralFactor", neutral},
                     {"thickness", thickness},
                     {"axis", {{"point", point(piece.centre, z0)}, {"direction", axis}}},
                     {"width", std::abs(z1 - z0)},
                     {"line", Json::array({p0, p1})},
                     {"webNormal", w},
                     {"outward", u},
                     {"flatLength", (inner + neutral * thickness) * turn}});
  }
  return {std::move(bends), std::move(webs)};
}

}  // namespace

// A contour flange sweeps an open profile of lines and arcs that draws one face of the sheet, its material on one
// side, each sharp corner rounded into a bend. A base one starts the body, swept along the normal of its sketch; a
// secondary one starts on a straight edge of the body, its sketch square to it, and runs along it to its end, the
// corner the profile makes with the web of that edge being a bend too.
void applySheetContourFlange(Context& ctx) {
  const Json& params = ctx.feature.params;
  const std::string type = params.value("type", ctx.state.sheetMetal.empty() ? "base" : "secondary");
  if (type != "base" && type != "secondary") {
    throw std::invalid_argument("a contour flange is base or secondary");
  }
  if (!params.contains("sketch")) {
    throw std::invalid_argument("the profile of a contour flange is a sketch, or curves of one sketch");
  }
  Json given = {{"sketch", params["sketch"]}};
  if (params.contains("curves") && !params["curves"].empty()) {
    given["curves"] = params["curves"];
  }
  const kernel::Profile drawn = sectionOf(ctx, given).profile;
  const kernel::Frame& sketchFrame = drawn.frame;
  const double radius = ctx.numOr(params, "radius", preference(ctx, "radius"));
  if (radius <= 0.0) {
    throw std::invalid_argument("the bend radius must be positive");
  }
  const double neutral = ctx.numOr(params, "neutralFactor", preference(ctx, "neutralFactor"));
  if (neutral < 0.0 || neutral > 1.0) {
    throw std::invalid_argument("the neutral factor lies from 0 to 1");
  }
  const std::string prefix = "contourFlange:" + ctx.tag();

  if (type == "base") {
    if (!ctx.state.sheetMetal.empty()) {
      throw std::runtime_error("the part already has a sheet metal body: this contour flange can only be secondary");
    }
    const double thickness = ctx.numOr(params, "thickness", preference(ctx, "thickness"));
    if (thickness <= 0.0) {
      throw std::invalid_argument("the thickness of a contour flange must be positive");
    }
    // Run from the free end of lowest x, then lowest y, of the sketch, its material on the left unless reversed.
    const auto lower = [](const Point2& p, const Point2& q) { return p[0] < q[0] - 1e-9 || (std::abs(p[0] - q[0]) <= 1e-9 && p[1] < q[1]); };
    const int side = params.value("reverse", false) ? -1 : 1;
    const std::vector<Piece> pieces = rounded(chained(drawn.curves, lower), side, radius, thickness);
    if (pieces.front().arc || pieces.back().arc) {
      throw std::invalid_argument("the profile of a base contour flange starts and ends with a line");
    }
    const std::string option = params.value("widthOption", "finite");
    const double width = ctx.num(params, "width");
    if (width <= 0.0) {
      throw std::invalid_argument("the width of a contour flange must be positive");
    }
    double z0 = 0.0;
    double z1 = width;
    if (option == "symmetric") {
      z0 = -width / 2.0;
      z1 = width / 2.0;
    } else if (option != "finite") {
      throw std::invalid_argument("the width option of a base contour flange is finite or symmetric");
    } else if (params.value("reverseWidth", false)) {
      z0 = -width;
      z1 = 0.0;
    }
    std::vector<kernel::Solid> tools;
    tools.push_back(kernel::Solid::extrude(crossSection(pieces, side, thickness, sketchFrame), z0, z1, prefix, sketchFrame.normal));
    combineTools(ctx, std::move(tools), Json{{"boolean", "none"}}, "none");
    const auto made = std::find_if(ctx.state.bodies.begin(), ctx.state.bodies.end(), [&](const Body& body) { return body.feature == ctx.feature.id; });
    if (made == ctx.state.bodies.end()) {
      throw std::logic_error("the base contour flange made no body");
    }
    Json& data = ctx.state.sheetMetal[made->name];
    data = {{"thickness", thickness}, {"features", Json::array()}};
    noteFeature(data, ctx.feature.id);
    auto [bends, webs] = structureOf(pieces, side, thickness, neutral, sketchFrame, z0, z1);
    // The first web stands for the base tab: its face away from the profile is the one a flat pattern lays upward.
    const Piece& first = pieces.front();
    const Point2 into = scaled2(left2(first.along), side);
    const Vec direction = plus(scaled(sketchFrame.x, into[0]), scaled(sketchFrame.y, into[1]));
    const Vec corner = placed(sketchFrame, {first.a[0], first.a[1], z0});
    kernel::Frame base = kernel::planeFrame(corner, direction);
    base.origin = corner;
    webs[0]["frame"] = frameToJson(base);
    webs[0]["direction"] = direction;
    ctx.feature.info["body"] = made->name;
    ctx.feature.info["sheetMetal"] = {{"type", "base"}, {"thickness", thickness}, {"webs", std::move(webs)}, {"bends", std::move(bends)}};
    return;
  }

  const SheetBody sheet = sheetBody(ctx);
  const std::string name = sheet.body->name;
  const double thickness = sheet.data->at("thickness").get<double>();
  const kernel::Solid& solid = sheet.body->solid;
  const auto inSpace = [&](const Point2& p) { return placed(sketchFrame, {p[0], p[1], 0.0}); };
  // Whether a point lies on the edge, the plane of the sketch being square to it.
  const auto meets = [&](const SheetEdge& edge, const Vec& p) {
    if (std::abs(std::abs(dot(edge.x, sketchFrame.normal)) - 1.0) > 1e-9) {
      return false;
    }
    const double along = dot(minus(p, edge.origin), edge.x);
    const Vec off = minus(minus(p, edge.origin), scaled(edge.x, along));
    return length(off) <= 1e-6 && along >= -1e-6 && along <= edge.length + 1e-6;
  };
  refuseSplines(drawn.curves);
  std::optional<SheetEdge> edge;
  if (params.contains("edge") && !params["edge"].is_null()) {
    const EntityOn picked = ctx.entity(params.at("edge"), kernel::EntityKind::Edge, "the edge of the contour flange");
    if (picked.body != sheet.body) {
      throw std::invalid_argument("the edge of a contour flange is an edge of the sheet metal body");
    }
    edge = sheetEdgeOf(solid, picked.id, thickness);
    if (!edge.has_value()) {
      throw std::invalid_argument("the edge of a contour flange is a straight edge between a flat face of the sheet and a face of its thickness");
    }
  } else {
    // Only the two free ends of the chain can start on the edge, not a joint or a point inside the profile.
    std::vector<Vec> ends;
    for (const kernel::ProfileCurve& curve : drawn.curves) {
      for (const Point2& p : {curve.a, curve.b}) {
        const auto touching = std::count_if(drawn.curves.begin(), drawn.curves.end(), [&](const kernel::ProfileCurve& other) {
          return same2(other.a, p) + same2(other.b, p) > 0;
        });
        if (touching == 1 && curve.kind != kernel::ProfileCurve::Kind::Circle) {
          ends.push_back(inSpace(p));
        }
      }
    }
    const std::vector<std::string> names = solid.edgeNames();
    for (std::uint32_t id = 1; id <= names.size() && !edge.has_value(); ++id) {
      const std::optional<SheetEdge> candidate = sheetEdgeOf(solid, id, thickness);
      if (!candidate.has_value()) {
        continue;
      }
      const SheetEdge found = *candidate;
      if (std::any_of(ends.begin(), ends.end(), [&](const Vec& p) { return meets(found, p); })) {
        edge = found;
        ctx.feature.info["edge"] = names[id - 1];
      }
    }
    if (!edge.has_value()) {
      throw std::invalid_argument("the profile of a secondary contour flange starts on a straight edge of the sheet metal body, its sketch square to that edge");
    }
  }
  const SheetEdge& on = edge.value();
  if (std::abs(std::abs(dot(on.x, sketchFrame.normal)) - 1.0) > 1e-9) {
    throw std::invalid_argument("the sketch of a secondary contour flange is square to its edge");
  }
  const double at = dot(minus(sketchFrame.origin, on.origin), on.x);
  if (at < -1e-6 || at > on.length + 1e-6) {
    throw std::invalid_argument("the sketch of a secondary contour flange crosses its edge");
  }
  const auto toEdge = [&](const Point2& p) {
    const Vec d = minus(inSpace(p), on.origin);
    return Point2{dot(d, on.u), dot(d, on.w)};
  };
  // Seen in the frame of the edge, a sketch whose normal runs against the edge has its arcs turning the other way.
  const bool mirrored = dot(sketchFrame.normal, on.x) < 0.0;
  std::vector<kernel::ProfileCurve> curves = drawn.curves;
  for (kernel::ProfileCurve& curve : curves) {
    curve.a = toEdge(curve.a);
    curve.b = toEdge(curve.b);
    curve.centre = toEdge(curve.centre);
    if (mirrored && curve.kind == kernel::ProfileCurve::Kind::Arc) {
      std::swap(curve.a, curve.b);
    }
  }
  const auto nearer = [](const Point2& p, const Point2& q) { return length2(p) <= length2(q); };
  std::vector<Piece> chain = chained(curves, nearer);
  if (!same2(chain.front().a, {0.0, 0.0})) {
    throw std::invalid_argument("the profile of a secondary contour flange starts on its edge");
  }
  // The web of the edge comes into the profile along u: the corner it makes with the profile is the first bend.
  Piece web;
  web.a = {-1e6, 0.0};
  web.b = {0.0, 0.0};
  web.along = {1.0, 0.0};
  chain.insert(chain.begin(), web);
  constexpr int side = -1;
  std::vector<Piece> pieces = rounded(chain, side, radius, thickness, true);
  const double bendStart = pieces.front().b[0];
  pieces.erase(pieces.begin());
  if (pieces.empty() || pieces.back().arc) {
    throw std::invalid_argument("the profile of a secondary contour flange ends with a line");
  }
  const std::string option = params.value("widthOption", "toEnd");
  if (option != "toEnd") {
    throw std::invalid_argument("the width option of a secondary contour flange is toEnd");
  }
  // To End: from the plane of the sketch to the farther end of the edge.
  const double plane = std::clamp(at, 0.0, on.length);
  const bool forward = on.length - plane >= plane;
  const double from = forward ? plane : 0.0;
  const double to = forward ? on.length : plane;
  kernel::Solid body = solid.copy();
  Json reliefs = Json::array();
  if (bendStart < -tiny) {
    reliefs = cutForBend(ctx, params, body, on, bendStart, from, to, thickness, prefix);
  }
  const kernel::Frame across{on.origin, on.u, on.w, on.x};
  sheet.body->solid = body.united(kernel::Solid::extrude(crossSection(pieces, side, thickness, across), from, to, prefix, on.x));
  noteFeature(ctx.state.sheetMetal[name], ctx.feature.id);
  auto [bends, webs] = structureOf(pieces, side, thickness, neutral, across, from, to);
  ctx.feature.info["target"] = name;
  ctx.feature.info["sheetMetal"] = {{"type", "contourFlange"}, {"thickness", thickness}, {"webs", std::move(webs)}, {"bends", std::move(bends)},
                                    {"trimmed", std::max(0.0, -bendStart)}, {"reliefs", std::move(reliefs)}};
}

namespace {

// A prism of a frame whose x and y are `u` and `w`: from u0 to u1 and w0 to w1, and along `u cross w` from x0 to x1.
kernel::Solid block(const Vec& origin, const Vec& u, const Vec& w, std::array<double, 4> across, double x0, double x1, const std::string& name) {
  const Vec x = cross(u, w);
  const auto [u0, u1, w0, w1] = across;
  return kernel::Solid::extrude(polygon(kernel::Frame{origin, u, w, x}, {{u0, w0}, {u1, w0}, {u1, w1}, {u0, w1}}), x0, x1, name, x);
}

// What two solids have in common, or nothing when they have nothing in common. Any other failure of the kernel
// propagates: it is not an empty result.
std::optional<kernel::Solid> common(const kernel::Solid& body, const kernel::Solid& tool) {
  try {
    return body.intersected(tool);
  } catch (const std::runtime_error& failure) {
    const std::string what = failure.what();
    if (what.find("nothing in common") != std::string::npos) {
      return std::nullopt;
    }
    // `intersected` refuses a body wholly inside the tool, which is then all of what they have in common.
    if (what.find("entirely inside the tool") != std::string::npos) {
      return body.copy();
    }
    throw;
  }
}

// The lowest and highest positions a solid reaches along a direction, from the edges of its faces: unlike
// `extentAlong`, which projects a box, exact along a direction that is not one of the world's axes.
std::array<double, 2> reachAlong(const kernel::Solid& solid, const Vec& origin, const Vec& along) {
  std::array<double, 2> reach{std::numeric_limits<double>::max(), std::numeric_limits<double>::lowest()};
  const auto count = static_cast<std::uint32_t>(solid.faceNames().size());
  for (std::uint32_t id = 1; id <= count; ++id) {
    const auto face = solid.faceReachAlong(id, origin, along);
    reach = {std::min(reach[0], face[0]), std::max(reach[1], face[1])};
  }
  return reach;
}

// The lowest and highest positions along `along` reached by the lumps of `pieces` that overlap [a, b] there.
std::optional<std::array<double, 2>> reachOver(const kernel::Solid& pieces, const Vec& origin, const Vec& along, double a, double b, int* count = nullptr) {
  std::optional<std::array<double, 2>> reach;
  int overlapping = 0;
  for (const kernel::Solid& lump : pieces.lumps()) {
    const auto extent = reachAlong(lump, origin, along);
    if (extent[1] > a + 1e-6 && extent[0] < b - 1e-6) {
      ++overlapping;
      reach = reach.has_value() ? std::array<double, 2>{std::min((*reach)[0], extent[0]), std::max((*reach)[1], extent[1])} : extent;
    }
  }
  if (count != nullptr) {
    *count = overlapping;
  }
  return reach;
}

// How far every coordinate of the body reaches from `origin`, with room to spare.
double spanOf(const kernel::Solid& body, const Vec& origin, double thickness) {
  double span = thickness;
  for (const Vec& axis : {Vec{1.0, 0.0, 0.0}, Vec{0.0, 1.0, 0.0}, Vec{0.0, 0.0, 1.0}}) {
    const auto extent = body.extentAlong(origin, axis);
    span += std::abs(extent[0]) + std::abs(extent[1]);
  }
  return 2.0 * span;
}

// Where a bend or a jog is made along its sketch line, in a frame like `SheetEdge`'s: `u` across the line toward the
// side that moves, `w` toward the side it bends to, `x = u cross w` along the line. The origin is on the line, on the
// inner face of the bend; the sheet there occupies -T <= w <= 0, and the line crosses the face from `a` to `b`.
struct BendSite {
  Vec origin{};
  Vec u{};
  Vec w{};
  Vec x{};
  double a = 0.0;
  double b = 0.0;
  // Where the line lies across the thickness: 0 on the inner face, -T on the outer one.
  double lineAt = 0.0;
};

BendSite siteOf(Context& ctx, const Json& params, const SheetBody& sheet, double thickness, const std::string& what) {
  const std::string line = "the " + what + " line";
  if (!params.contains("sketch")) {
    throw std::invalid_argument(line + " is a line of a sketch");
  }
  Json given = {{"sketch", params["sketch"]}};
  if (params.contains("curves") && !params["curves"].empty()) {
    given["curves"] = params["curves"];
  }
  const kernel::Profile drawn = sectionOf(ctx, given).profile;
  if (drawn.curves.size() != 1 || drawn.curves.front().kind != kernel::ProfileCurve::Kind::Line) {
    throw std::invalid_argument(line + " is one straight line of a sketch");
  }
  const Vec start = placed(drawn.frame, {drawn.curves.front().a[0], drawn.curves.front().a[1], 0.0});
  const Vec end = placed(drawn.frame, {drawn.curves.front().b[0], drawn.curves.front().b[1], 0.0});
  const Vec along = unit(minus(end, start), line.c_str());
  const kernel::Solid& solid = sheet.body->solid;

  std::optional<kernel::Frame> plane;
  if (params.contains("face") && !params["face"].is_null()) {
    const EntityOn picked = ctx.entity(params.at("face"), kernel::EntityKind::Face, "the target face");
    if (picked.body != sheet.body) {
      throw std::invalid_argument("the target face of a " + what + " is a face of the sheet metal body");
    }
    plane = solid.planarFaceFrame(picked.id);
    if (!plane.has_value()) {
      throw std::invalid_argument("the target face of a " + what + " is a flat face of the sheet metal body");
    }
  } else {
    // Inferred: the flat face the line lies on.
    const Vec middle = scaled(plus(start, end), 0.5);
    const std::vector<std::string> names = solid.faceNames();
    for (std::uint32_t id = 1; id <= names.size() && !plane.has_value(); ++id) {
      const auto candidate = solid.planarFaceFrame(id);
      if (!candidate.has_value()) {
        continue;
      }
      const auto off = [&](const Vec& p) { return std::abs(dot(minus(p, candidate->origin), candidate->normal)); };
      if (off(start) < 1e-6 && off(end) < 1e-6 && length(minus(solid.nearestOnFace(id, middle).point, middle)) < 1e-6) {
        plane = candidate;
        ctx.feature.info["face"] = names[id - 1];
      }
    }
  }
  if (!plane.has_value()) {
    throw std::invalid_argument(line + " lies on no flat face of the sheet metal body: draw it on one, or select the target face");
  }
  const Vec n = plane->normal;
  if (std::abs(dot(along, n)) > 1e-9) {
    throw std::invalid_argument(line + " must be parallel to its target face");
  }
  // The bend turns toward the outside of the target face, or away from it with Reverse Direction.
  const bool away = params.value("reverse", false);
  const Vec w = scaled(n, away ? -1.0 : 1.0);
  const Vec onFace = minus(start, scaled(n, dot(minus(start, plane->origin), n)));
  BendSite site;
  site.origin = away ? minus(onFace, scaled(n, thickness)) : onFace;
  site.w = w;
  site.lineAt = away ? -thickness : 0.0;
  const Vec right = unit(cross(w, along), line.c_str());
  const auto sides = reachAlong(solid, site.origin, right);
  if (sides[0] > -tiny || sides[1] < tiny) {
    throw std::invalid_argument(line + " does not cross its target face");
  }
  const double span = spanOf(solid, site.origin, thickness);
  // The side of less material moves, the other with Reverse Side. The material is that of the two pieces the cut at
  // the line leaves on each side of the web: what the cut parts from the web does not count.
  const double margin = 0.01 * thickness;
  bool forward = true;
  {
    const auto pieceAt = [&](const std::vector<kernel::Solid>& lumps, const Vec& probe) {
      return static_cast<std::size_t>(std::find_if(lumps.begin(), lumps.end(), [&](const kernel::Solid& lump) { return lump.encloses(probe); }) - lumps.begin());
    };
    const std::vector<kernel::Solid> lumps = solid.subtracted(block(site.origin, right, w, {-margin, margin, -thickness - margin, margin}, -span, span, "cut")).lumps();
    bool decided = false;
    constexpr int samples = 9;
    for (int k = 0; k < samples && !decided; ++k) {
      const Vec p = plus(start, scaled(minus(end, start), (k + 0.5) / samples));
      const Vec onLine = minus(p, scaled(w, dot(minus(p, site.origin), w)));
      const Vec inWeb = plus(onLine, scaled(w, -thickness / 2.0));
      const std::size_t ahead = pieceAt(lumps, plus(inWeb, scaled(right, 2.0 * margin)));
      const std::size_t behind = pieceAt(lumps, plus(inWeb, scaled(right, -2.0 * margin)));
      if (ahead != lumps.size() && behind != lumps.size() && ahead != behind) {
        const double aheadVolume = lumps[ahead].volume();
        const double behindVolume = lumps[behind].volume();
        forward = aheadVolume <= behindVolume + 1e-9 * (aheadVolume + behindVolume);
        decided = true;
      }
    }
    if (!decided) {
      const std::optional<kernel::Solid> halfSpace = common(solid, block(site.origin, right, w, {0.0, span, -span, span}, -span, span, "side"));
      const double aheadVolume = halfSpace.has_value() ? halfSpace->volume() : 0.0;
      forward = aheadVolume <= solid.volume() - aheadVolume + 1e-9 * solid.volume();
    }
  }
  if (params.value("reverseSide", false)) {
    forward = !forward;
  }
  site.u = scaled(right, forward ? 1.0 : -1.0);
  site.x = cross(site.u, w);

  const std::optional<kernel::Solid> crossing = common(solid, block(site.origin, site.u, w, {-margin, margin, -thickness - margin, margin}, -span, span, "crossing"));
  const double la = std::min(dot(minus(start, site.origin), site.x), dot(minus(end, site.origin), site.x));
  const double lb = std::max(dot(minus(start, site.origin), site.x), dot(minus(end, site.origin), site.x));
  int pieces = 0;
  const std::optional<std::array<double, 2>> across = crossing.has_value() ? reachOver(*crossing, site.origin, site.x, la, lb, &pieces) : std::nullopt;
  if (!across.has_value()) {
    throw std::invalid_argument(line + " does not cross its target face");
  }
  if (pieces > 1) {
    throw std::invalid_argument(line + " crosses the sheet in more than one place: shorten it to one");
  }
  site.a = (*across)[0];
  site.b = (*across)[1];
  if (!params.value("extend", false) && (la > site.a + 1e-6 || lb < site.b - 1e-6)) {
    throw std::invalid_argument(line + " runs across its target face from one side to the other: lengthen it, or check Extend Section");
  }
  const Vec middle = plus(site.origin, scaled(site.x, (site.a + site.b) / 2.0));
  if (!solid.encloses(plus(middle, scaled(w, -thickness / 2.0))) || solid.encloses(plus(middle, scaled(w, thickness / 2.0))) ||
      solid.encloses(plus(middle, scaled(w, -1.5 * thickness)))) {
    throw std::invalid_argument("the target face of a " + what + " is a face of a web of the sheet, not of its thickness");
  }
  return site;
}

// Where a bend starts on its web, along `u` from the line, for an inset: the line is the outer or the inner mold line
// (the virtual sharp of the outer or inner faces, seen square to the web), the centre of the bend in the flat, or
// the web that moves has its outer face (Material Inside) or its inner face (Material Outside) through the line.
double insetStart(const std::string& inset, double radius, double thickness, double turn, double lineAt, double flat) {
  const double c = std::cos(turn);
  const double s = std::sin(turn);
  if (inset == "outerMoldLine") {
    return -(radius + thickness) * std::tan(turn / 2.0);
  }
  if (inset == "innerMoldLine") {
    return -radius * std::tan(turn / 2.0);
  }
  if (inset == "bendCenterLine") {
    return -flat / 2.0;
  }
  if (inset == "materialInside") {
    return (radius * c - radius - thickness - lineAt * c) / s;
  }
  if (inset == "materialOutside") {
    return -(radius * (1.0 - c) + lineAt * c) / s;
  }
  return 0.0;
}

struct Bending {
  double angle = 90.0;
  double radius = 1.0;
  double neutral = 0.33;
};

Bending bendingOf(Context& ctx, const Json& params, const std::string& what) {
  Bending bending;
  bending.angle = ctx.numOr(params, "angle", 90.0);
  if (bending.angle <= 0.0 || bending.angle >= 180.0) {
    throw std::invalid_argument("the angle of a " + what + " lies between 0 and 180 degrees");
  }
  bending.radius = ctx.numOr(params, "radius", preference(ctx, "radius"));
  if (bending.radius <= 0.0) {
    throw std::invalid_argument("the bend radius must be positive");
  }
  bending.neutral = ctx.numOr(params, "neutralFactor", preference(ctx, "neutralFactor"));
  if (bending.neutral < 0.0 || bending.neutral > 1.0) {
    throw std::invalid_argument("the neutral factor lies from 0 to 1");
  }
  return bending;
}

// A bend made across a web, as `bendAcross` leaves it: its record for `info.sheetMetal`, its reliefs, and how it
// moved the material beyond it.
struct BendMade {
  Json bend;
  Json reliefs;
  kernel::Axis axis;
  Vec u{};
  double flat = 0.0;
  double angle = 0.0;
  // The farthest the moving material reached along `u` before it moved.
  double reach = 0.0;

  Vec turn(const Vec& v) const { return turned(v, axis.direction, angle); }
  // A point of the flat sheet beyond the bend, where the bend took it.
  Vec move(const Vec& p) const { return plus(axis.point, turn(minus(minus(p, scaled(u, flat)), axis.point))); }
};

const Feature* featureOf(const Context& ctx, std::uint32_t id);

// The bends of the sheet metal body at this point of the history, in the order made, each record with the `feature`
// that made it, and the stationary face of the base tab (`origin`, `direction`). An Unbend or a Rebend keeps the
// whole of it in `info.sheetMetal.live`, since it moves bends other features recorded: a bend it left flat carries
// `unbent`, the Unbend's id, and a cutout a Rebend carried through a bend is kept in `cuts`, in the bend's own frame.
struct Live {
  Json bends = Json::array();
  Json base;
};

Live liveOf(const Context& ctx, const SheetBody& sheet) {
  Live live;
  for (const Json& id : sheet.data->at("features")) {
    const Feature* feature = featureOf(ctx, id.get<std::uint32_t>());
    if (feature == nullptr || !feature->info.contains("sheetMetal")) {
      continue;
    }
    const Json& made = feature->info["sheetMetal"];
    if (made.contains("live")) {
      live.bends = made["live"].at("bends");
      live.base = made["live"].at("base");
      continue;
    }
    if (made.value("type", "") == "base" && live.base.is_null()) {
      const Json& web = made.at("webs").at(0);
      const Vec direction = web.at("direction").get<Vec>();
      live.base = {{"origin", plus(frameFromJson(web.at("frame")).origin, scaled(direction, web.at("thickness").get<double>()))}, {"direction", direction}};
    }
    if (made.contains("bends")) {
      for (const Json& bend : made["bends"]) {
        Json entry = bend;
        entry["feature"] = feature->id;
        live.bends.push_back(std::move(entry));
      }
    }
  }
  return live;
}

// Whether `lump` has a flat face on the plane of the base tab's stationary face (its face away from its sketch).
bool holdsBaseFace(const Context& ctx, const SheetBody& sheet, const kernel::Solid& lump) {
  const Live live = liveOf(ctx, sheet);
  if (live.base.is_null()) {
    return false;
  }
  const Vec direction = live.base.at("direction").get<Vec>();
  const Vec origin = live.base.at("origin").get<Vec>();
  const std::size_t count = lump.faceNames().size();
  for (std::uint32_t face = 1; face <= count; ++face) {
    const auto plane = lump.planarFaceFrame(face);
    if (plane.has_value() && std::abs(dot(plane->normal, direction)) > 1.0 - 1e-9 && std::abs(dot(minus(plane->origin, origin), direction)) < 1e-6) {
      return true;
    }
  }
  return false;
}

// How far along `u` the flat faces of a web reach, from `origin`: the faces of `lump` on the inner or the outer plane
// of the web that touch it at `probe` (a point at mid-thickness), so that what is built on the web does not count.
std::optional<double> webReach(const kernel::Solid& lump, const Vec& origin, const Vec& u, const Vec& w, double thickness, const Vec& probe) {
  std::optional<double> reach;
  const std::size_t count = lump.faceNames().size();
  for (std::uint32_t face = 1; face <= count; ++face) {
    const auto plane = lump.planarFaceFrame(face);
    if (!plane.has_value() || std::abs(dot(plane->normal, w)) < 1.0 - 1e-9) {
      continue;
    }
    const double off = dot(minus(plane->origin, origin), w);
    if (std::abs(off) > 1e-6 && std::abs(off + thickness) > 1e-6) {
      continue;
    }
    const Vec touch = plus(probe, scaled(w, off + thickness / 2.0));
    if (length(minus(lump.nearestOnFace(face, touch).point, touch)) > 1e-6) {
      continue;
    }
    const double far = lump.faceReachAlong(face, origin, u)[1];
    reach = reach.has_value() ? std::max(*reach, far) : far;
  }
  return reach;
}

// Bends the flat web through `origin` (see `BendSite`) from u = `start` on, over a width from `a` to `b` along x: the
// strip of its flat length is cut out, what lies beyond it is pulled back by that length and turned about the axis
// at (start, R), and the bend is put in between. The inverse of the unfolding in `flattened`. A relief is cut beside
// an end of the bend where the sheet goes on past it, so that the side that moves comes free.
BendMade bendAcross(Context& ctx, const SheetBody& sheet, const Json& params, kernel::Solid& body, const Vec& origin, const Vec& u, const Vec& w, double a, double b, double start,
                    const Bending& bending, double thickness, const std::string& prefix) {
  const Vec x = cross(u, w);
  const double t = thickness;
  const double radius = bending.radius;
  const double turnRad = bending.angle * degree;
  const double flat = (radius + bending.neutral * t) * turnRad;
  const double end = start + flat;
  const double margin = 0.01 * t;
  const auto named = [&](const std::string& part) { return std::string(prefix).append(":").append(part); };
  const auto at = [&](double along, double out, double up) { return plus(origin, plus(scaled(x, along), plus(scaled(u, out), scaled(w, up)))); };
  const double span = spanOf(body, origin, t);

  const std::string relief = params.value("relief", "square");
  if (relief != "square" && relief != "round" && relief != "none") {
    throw std::invalid_argument("the bend relief is square, round or none");
  }
  const double depth = ctx.numOr(params, "reliefDepth", preference(ctx, "reliefDepth"));
  const double width = ctx.numOr(params, "reliefWidth", preference(ctx, "reliefWidth"));
  if (relief != "none" && (depth < 0.0 || width <= 0.0)) {
    throw std::invalid_argument("the relief needs a depth that is not negative and a positive width");
  }
  const bool extendRelief = params.value("extendRelief", false);
  const std::optional<kernel::Solid> zone = common(body, block(origin, u, w, {start, end, -t - margin, margin}, -span, span, named("zone")));
  const std::optional<std::array<double, 2>> wide = zone.has_value() ? reachOver(*zone, origin, x, a, b) : std::nullopt;
  if (!wide.has_value()) {
    throw std::invalid_argument("the sheet does not reach across where the bend is made: move the line");
  }
  // Where the sheet goes on beside an end of the bend, the strip stops at that end: without a relief it is torn there.
  const std::array<bool, 2> beside = {(*wide)[0] < a - 1e-6, (*wide)[1] > b + 1e-6};
  Json reliefs = Json::array();
  for (const bool atStart : {true, false}) {
    if (relief == "none" || !beside[atStart ? 0 : 1]) {
      continue;
    }
    const double near = atStart ? a : b;
    const double far = extendRelief ? (atStart ? (*wide)[0] - margin : (*wide)[1] + margin) : (atStart ? a - width : b + width);
    const double p = std::min(near, far);
    const double q = std::max(near, far);
    const bool round = relief == "round" && !extendRelief;
    const double floor = start - depth + (round ? (q - p) / 2.0 : 0.0);
    const std::string part = atStart ? "relief1" : "relief2";
    kernel::Solid notch = block(origin, u, w, {floor, std::max(0.0, end) + margin, -t - margin, margin}, p, q, named(part));
    if (round) {
      notch = notch.united(kernel::Solid::cylinder(at((p + q) / 2.0, floor, -t - margin), w, (q - p) / 2.0, t + 2.0 * margin, named(std::string(part).append("end"))));
    }
    body = body.subtracted(notch);
    reliefs.push_back({{"from", p}, {"to", q}, {"depth", depth}, {"type", relief}});
  }

  const double before = body.volume();
  const kernel::Solid cut = body.subtracted(block(origin, u, w, {start, end, -t - margin, margin}, beside[0] ? a : a - margin, beside[1] ? b : b + margin, named("strip")));
  std::vector<kernel::Solid> lumps = cut.lumps();
  const Vec stayProbe = at((a + b) / 2.0, start - margin, -t / 2.0);
  const Vec goProbe = at((a + b) / 2.0, end + margin, -t / 2.0);
  const auto holding = [&](const Vec& probe) {
    return static_cast<std::size_t>(std::find_if(lumps.begin(), lumps.end(), [&](const kernel::Solid& lump) { return lump.encloses(probe); }) - lumps.begin());
  };
  const std::size_t stays = holding(stayProbe);
  const std::size_t goes = holding(goProbe);
  if (stays < lumps.size() && goes < lumps.size() && stays != goes && holdsBaseFace(ctx, sheet, lumps[goes]) && !holdsBaseFace(ctx, sheet, lumps[stays])) {
    throw std::invalid_argument("the side that moves holds the base tab's stationary face, which no bend may move: check Reverse Side to move the other side");
  }
  if (goes == lumps.size()) {
    throw std::invalid_argument("nothing lies beyond the bend on the side that moves: move the line, or check Reverse Side");
  }
  if (stays == lumps.size()) {
    throw std::invalid_argument("nothing stays before the bend on the side that does not move: move the line, or check Reverse Side");
  }
  if (lumps.size() != 2 || stays == goes) {
    throw std::invalid_argument("the bend does not part the sheet in two: the line crosses the face from side to side, with a relief where the sheet goes on beside the bend");
  }
  const double expected = (b - a) * flat * t;
  if (std::abs(before - cut.volume() - expected) > 1e-5 * expected) {
    throw std::invalid_argument("the sheet is not whole where it bends: its sides run square to the line there, and no cutout crosses the bend");
  }

  BendMade made;
  made.axis = kernel::Axis{at(0.0, start, radius), x};
  made.u = u;
  made.flat = flat;
  made.angle = bending.angle;
  made.reach = webReach(lumps[goes], origin, u, w, t, goProbe).value_or(reachAlong(lumps[goes], origin, u)[1]);
  made.reliefs = std::move(reliefs);
  const kernel::Solid moved = lumps[goes].translated(scaled(u, -flat), "").rotated(made.axis, bending.angle, "");
  const kernel::Profile section = polygon(kernel::Frame{at(0.0, start, 0.0), x, w, scaled(u, -1.0)}, {{a, -t}, {b, -t}, {b, 0.0}, {a, 0.0}});
  const kernel::Solid sector = kernel::Solid::revolve(section, made.axis, 0.0, bending.angle, named("bend"));
  body = lumps[stays].united(sector).united(moved);
  made.bend = {{"radius", radius},
               {"angle", bending.angle},
               {"neutralFactor", bending.neutral},
               {"thickness", t},
               {"axis", {{"point", made.axis.point}, {"direction", x}}},
               {"width", b - a},
               {"line", Json::array({at(a, start, 0.0), at(b, start, 0.0)})},
               {"webNormal", w},
               {"outward", u},
               {"flatLength", flat}};
  return made;
}

// The inner face of a web of the flat sheet from `from` to `to` along `u`, as its bends placed it.
Json webOf(const BendSite& site, double from, double to, double thickness, const std::function<Vec(const Vec&)>& placedBy) {
  const auto corner = [&](double along, double out) { return placedBy(plus(site.origin, plus(scaled(site.x, along), scaled(site.u, out)))); };
  return {{"length", to - from},
          {"thickness", thickness},
          {"corners", Json::array({corner(site.a, from), corner(site.b, from), corner(site.b, to), corner(site.a, to)})}};
}

void insetOf(const std::string& inset, std::initializer_list<const char*> allowed, const std::string& what) {
  if (std::none_of(allowed.begin(), allowed.end(), [&](const char* name) { return inset == name; })) {
    std::string list;
    for (const char* name : allowed) {
      list.append(list.empty() ? "" : ", ").append(name);
    }
    throw std::invalid_argument("the inset of a " + what + " is one of " + list);
  }
}

}  // namespace

// A bend turns the side of a flat face beyond a sketch line, the side of less material unless Reverse Side, about
// the line by its angle; the inset says where the line lies in the bend.
void applySheetBend(Context& ctx) {
  const Json& params = ctx.feature.params;
  const SheetBody sheet = sheetBody(ctx);
  const std::string name = sheet.body->name;
  const double thickness = sheet.data->at("thickness").get<double>();
  const Bending bending = bendingOf(ctx, params, "bend");
  const BendSite site = siteOf(ctx, params, sheet, thickness, "bend");
  const std::string inset = params.value("inset", "outerMoldLine");
  insetOf(inset, {"outerMoldLine", "bendCenterLine", "innerMoldLine", "materialInside", "materialOutside"}, "bend");
  const double turnRad = bending.angle * degree;
  const double flat = (bending.radius + bending.neutral * thickness) * turnRad;
  const double start = insetStart(inset, bending.radius, thickness, turnRad, site.lineAt, flat);
  kernel::Solid body = sheet.body->solid.copy();
  const BendMade made = bendAcross(ctx, sheet, params, body, site.origin, site.u, site.w, site.a, site.b, start, bending, thickness, "bend:" + ctx.tag());
  sheet.body->solid = std::move(body);
  noteFeature(ctx.state.sheetMetal[name], ctx.feature.id);
  ctx.feature.info["target"] = name;
  ctx.feature.info["sheetMetal"] = {{"type", "bend"},
                                    {"thickness", thickness},
                                    {"bends", Json::array({made.bend})},
                                    {"webs", Json::array({webOf(site, start + flat, made.reach, thickness, [&](const Vec& p) { return made.move(p); })})},
                                    {"reliefs", made.reliefs}};
}

// A jog is two bends of the same angle turning opposite ways, with a web between them, so that the side beyond is
// lifted by its height and stays parallel to the face. The height is measured between the outer faces of the two
// bends (Outside) or between their inner faces (Inside).
void applySheetJog(Context& ctx) {
  const Json& params = ctx.feature.params;
  const SheetBody sheet = sheetBody(ctx);
  const std::string name = sheet.body->name;
  const double thickness = sheet.data->at("thickness").get<double>();
  const Bending bending = bendingOf(ctx, params, "jog");
  const BendSite site = siteOf(ctx, params, sheet, thickness, "jog");
  const std::string inset = params.value("inset", "materialInside");
  insetOf(inset, {"materialInside", "materialOutside", "bendOutside"}, "jog");
  const double height = ctx.num(params, "height");
  if (height <= 0.0) {
    throw std::invalid_argument("the height of a jog must be positive");
  }
  const std::string reference = params.value("heightReference", "outside");
  if (reference != "outside" && reference != "inside") {
    throw std::invalid_argument("the height reference of a jog is inside or outside");
  }
  const double turnRad = bending.angle * degree;
  const double flat = (bending.radius + bending.neutral * thickness) * turnRad;
  // How far the side beyond is lifted, and the web between the bends that lifts it so much.
  const double rise = reference == "outside" ? height - thickness : height + thickness;
  const double between = (rise - (2.0 * bending.radius + thickness) * (1.0 - std::cos(turnRad))) / std::sin(turnRad);
  if (between < -1e-9) {
    throw std::invalid_argument("the jog is not high enough for its two bends at this angle: raise it, or lower the bend radius");
  }
  const double first = insetStart(inset, bending.radius, thickness, turnRad, site.lineAt, flat);
  const double second = first + flat + std::max(0.0, between);
  kernel::Solid body = sheet.body->solid.copy();
  const std::string prefix = "jog:" + ctx.tag();
  // The second bend, turning back, is made first on the flat sheet, its inner face the outer face of the first;
  // the first bend then carries it.
  const BendMade back = bendAcross(ctx, sheet, params, body, minus(site.origin, scaled(site.w, thickness)), site.u, scaled(site.w, -1.0), -site.b, -site.a, second, bending,
                                   thickness, prefix + ":2");
  const BendMade up = bendAcross(ctx, sheet, params, body, site.origin, site.u, site.w, site.a, site.b, first, bending, thickness, prefix + ":1");
  sheet.body->solid = std::move(body);
  // The record of the second bend where the first took it, as the unfolding finds it once the first is unbent.
  Json carried = back.bend;
  carried["axis"]["point"] = up.move(back.axis.point);
  carried["axis"]["direction"] = up.turn(back.axis.direction);
  carried["line"] = Json::array({up.move(back.bend["line"][0].get<Vec>()), up.move(back.bend["line"][1].get<Vec>())});
  carried["webNormal"] = up.turn(back.bend["webNormal"].get<Vec>());
  carried["outward"] = up.turn(back.bend["outward"].get<Vec>());
  Json reliefs = up.reliefs;
  for (const Json& relief : back.reliefs) {
    reliefs.push_back(relief);
  }
  noteFeature(ctx.state.sheetMetal[name], ctx.feature.id);
  ctx.feature.info["target"] = name;
  ctx.feature.info["sheetMetal"] = {
      {"type", "jog"},
      {"thickness", thickness},
      {"bends", Json::array({up.bend, std::move(carried)})},
      {"webs", Json::array({webOf(site, first + flat, second, thickness, [&](const Vec& p) { return up.move(p); }),
                            webOf(site, second + flat, back.reach, thickness, [&](const Vec& p) { return up.move(back.move(p)); })})},
      {"height", height},
      {"reliefs", std::move(reliefs)}};
}

namespace {

// A plane carried through the unfolding: what a stationary face or a bend lies on. `probe` is a point inside the
// material next to it, which says on which side of each bend it is.
struct Mark {
  Vec origin{};
  Vec x{};
  Vec y{};
  Vec normal{};
  Vec probe{};
};

void turn(Mark& mark, const kernel::Axis& axis, double angle) {
  const auto about = [&](const Vec& p) { return plus(axis.point, turned(minus(p, axis.point), axis.direction, angle)); };
  mark.origin = about(mark.origin);
  mark.probe = about(mark.probe);
  mark.x = turned(mark.x, axis.direction, angle);
  mark.y = turned(mark.y, axis.direction, angle);
  mark.normal = turned(mark.normal, axis.direction, angle);
}

void shift(Mark& mark, const Vec& by) {
  mark.origin = plus(mark.origin, by);
  mark.probe = plus(mark.probe, by);
}

Vec local(const Mark& frame, const Vec& p) {
  const Vec d = minus(p, frame.origin);
  return {dot(d, frame.x), dot(d, frame.y), dot(d, frame.normal)};
}

Vec global(const Mark& frame, const Vec& at) {
  return plus(frame.origin, plus(scaled(frame.x, at[0]), plus(scaled(frame.y, at[1]), scaled(frame.normal, at[2]))));
}

kernel::Placement placementOf(const Mark& frame) { return {frame.origin, frame.x, frame.y, frame.normal}; }

// The placement that takes a frame back onto the world's axes.
kernel::Placement inverseOf(const Mark& frame) {
  const Vec& x = frame.x;
  const Vec& y = frame.y;
  const Vec& z = frame.normal;
  return {{-dot(x, frame.origin), -dot(y, frame.origin), -dot(z, frame.origin)}, {x[0], y[0], z[0]}, {x[1], y[1], z[1]}, {x[2], y[2], z[2]}};
}

Mark markOn(const Vec& origin, const Vec& normal, const Vec& probe) {
  const kernel::Frame plane = kernel::planeFrame(origin, normal);
  return {origin, plane.x, plane.y, plane.normal, probe};
}

// A bend of the flat body: its frame has x along the bend line, y across it from where it leaves the web it is
// made on, and its normal toward the side it bends to; the strip it became runs from y = 0 to y = flatLength.
struct FlatBend {
  std::uint32_t feature = 0;
  double angle = 0.0;
  double radius = 0.0;
  double neutralFactor = 0.0;
  double width = 0.0;
  double flatLength = 0.0;
  Mark frame;
};

struct Flat {
  kernel::Solid solid;
  // On the stationary face, its normal out of the material.
  Mark upward;
  std::vector<FlatBend> bends;
};

const Feature* featureOf(const Context& ctx, std::uint32_t id) {
  if (ctx.state.features == nullptr) {
    return nullptr;
  }
  const auto found = std::find_if(ctx.state.features->begin(), ctx.state.features->end(), [&](const Feature& feature) { return feature.id == id; });
  return found == ctx.state.features->end() ? nullptr : &*found;
}

// The sheet metal body unfolded from the structure its features kept: each bend, from the last made to the first,
// is cut out of the body, what lies beyond it turned back into the plane of the web it was made on and pushed out
// by the bend's flat length, and a flat strip of that length put in its place. A bend made later on the web of an
// earlier one is so unfolded first, and then travels with that web. The body is then placed back so that its
// stationary face is where it is on the formed body.
// The face a flat body keeps in place, when one is chosen: a flat face of the sheet metal body.
std::optional<Mark> stationaryOf(Context& ctx, const Json& params, const SheetBody& sheet, double thickness) {
  if (!params.contains("face") || params["face"].is_null()) {
    return std::nullopt;
  }
  const kernel::Solid& formed = sheet.body->solid;
  const EntityOn face = ctx.entity(params.at("face"), kernel::EntityKind::Face, "the stationary face");
  if (face.body != sheet.body) {
    throw std::invalid_argument("the stationary face is a face of the sheet metal body");
  }
  const kernel::FaceGeometry plane = formed.faceGeometry(face.id, false);
  if (plane.kind != kernel::FaceGeometry::Kind::Plane) {
    throw std::invalid_argument("the stationary face is a flat face of the sheet metal body");
  }
  const auto box = formed.bounds(kernel::EntityKind::Face, face.id);
  const kernel::Solid::NearestFace on = formed.nearestOnFace(face.id, scaled(plus(box[0], box[1]), 0.5));
  return markOn(on.point, plane.direction, minus(on.point, scaled(plane.direction, thickness / 2.0)));
}

// A bend record read in the frame its strip is laid in when flat: `origin` the end of its line from which `x`, the
// direction of `u` cross `w`, runs along it; `u` out of the web it is made on, `w` toward the side it bends to.
struct BendFrame {
  Vec origin{};
  Vec x{};
  Vec u{};
  Vec w{};
  double width = 0.0;
  double t = 0.0;
  double radius = 0.0;
  double angle = 0.0;
  double flatLength = 0.0;
  double neutral = 0.0;
  kernel::Axis axis;

  Vec at(double along, double out, double up) const { return plus(origin, plus(scaled(x, along), plus(scaled(u, out), scaled(w, up)))); }
  // The section the bend turns, and its strip is swept from, in the plane square to `u` at the line.
  kernel::Frame section() const { return {origin, x, w, scaled(u, -1.0)}; }
  // The frame a cutout carried through the bend is kept in.
  Mark own() const { return Mark{origin, x, u, cross(x, u), origin}; }
  kernel::Solid strip(double margin, const std::string& name) const {
    return kernel::Solid::extrude(polygon(section(), {{0.0, -t - margin}, {width, -t - margin}, {width, margin}, {0.0, margin}}), 0.0, flatLength, name, u);
  }
};

BendFrame frameOf(const Json& bend) {
  BendFrame f;
  const Vec p0 = bend.at("line").at(0).get<Vec>();
  const Vec p1 = bend.at("line").at(1).get<Vec>();
  f.u = bend.at("outward").get<Vec>();
  f.w = bend.at("webNormal").get<Vec>();
  f.x = cross(f.u, f.w);
  f.origin = dot(minus(p1, p0), f.x) >= 0.0 ? p0 : p1;
  f.width = length(minus(p1, p0));
  f.t = bend.at("thickness").get<double>();
  f.radius = bend.at("radius").get<double>();
  f.angle = bend.at("angle").get<double>();
  f.flatLength = bend.at("flatLength").get<double>();
  f.neutral = bend.at("neutralFactor").get<double>();
  f.axis = {bend.at("axis").at("point").get<Vec>(), bend.at("axis").at("direction").get<Vec>()};
  return f;
}

// A point inside the material of a bend: half way round it when formed, in the middle of its strip when flat.
Vec probeOf(const Json& bend) {
  const BendFrame f = frameOf(bend);
  const Vec middle = f.at(f.width / 2.0, 0.0, -f.t / 2.0);
  if (bend.contains("unbent")) {
    return plus(middle, scaled(f.u, f.flatLength / 2.0));
  }
  return plus(f.axis.point, turned(minus(middle, f.axis.point), f.axis.direction, f.angle / 2.0));
}

// A bend record moved with the material it lies on.
void moveRecord(Json& bend, const std::function<Vec(const Vec&)>& point, const std::function<Vec(const Vec&)>& vector) {
  bend["axis"]["point"] = point(bend["axis"]["point"].get<Vec>());
  bend["axis"]["direction"] = vector(bend["axis"]["direction"].get<Vec>());
  bend["line"] = Json::array({point(bend["line"][0].get<Vec>()), point(bend["line"][1].get<Vec>())});
  bend["webNormal"] = vector(bend["webNormal"].get<Vec>());
  bend["outward"] = vector(bend["outward"].get<Vec>());
}

// One formed bend of `body` unfolded: its material cut out, what lies beyond it turned back into the plane of the web
// it was made on and pushed out by its flat length, and a flat strip of that length put in its place, less the
// cutouts a Rebend carried through it. `inBeyond` then says what moved, from where it was before.
struct Unfolding {
  kernel::Axis axis;
  double angle = 0.0;
  Vec push{};
  std::vector<kernel::Solid> beyond;

  bool inBeyond(const Vec& probe) const {
    return std::any_of(beyond.begin(), beyond.end(), [&](const kernel::Solid& lump) { return lump.encloses(probe); });
  }
  Vec point(const Vec& p) const { return plus(plus(axis.point, turned(minus(p, axis.point), axis.direction, -angle)), push); }
  Vec vector(const Vec& v) const { return turned(v, axis.direction, -angle); }
  void move(Mark& mark) const {
    turn(mark, axis, -angle);
    shift(mark, push);
  }
};

Unfolding unfoldBend(kernel::Solid& body, const Json& bend, const std::string& named, std::uint32_t owner, bool whole = false) {
  const BendFrame f = frameOf(bend);
  const double t = f.t;
  // The bend's own material, a little more across its thickness so that no sliver stays on its faces.
  const double margin = std::min(0.01 * t, 0.5 * f.radius);
  const kernel::Solid sector = kernel::Solid::revolve(polygon(f.section(), {{0.0, -t - margin}, {f.width, -t - margin}, {f.width, margin}, {0.0, margin}}), f.axis, 0.0,
                                                      f.angle, std::string(named).append(":sector"));
  // The strip put back is whole but for the cutouts a Rebend carried, so material missing from the bend otherwise
  // would be lost: each carried cutout takes its flat area over the neutral radius times the ring's half area.
  if (whole) {
    const double ring = ((f.radius + t) * (f.radius + t) - f.radius * f.radius) / 2.0;
    double expected = f.width * f.angle * degree * ring;
    if (bend.contains("cuts")) {
      expected -= kernel::Solid::fromText(bend["cuts"].get<std::string>(), std::string(named).append(":carried")).volume() / t / (f.radius + f.neutral * t) * ring;
    }
    const std::optional<kernel::Solid> have = common(body, sector);
    if (expected - (have.has_value() ? have->volume() : 0.0) > 1e-6 * expected) {
      throw std::invalid_argument("a cut crosses the bend of feature " + std::to_string(owner) + " while it is formed: make it after Unbend");
    }
  }
  const Vec middle = f.at(f.width / 2.0, 0.0, -t / 2.0);
  const Vec leaving = turned(f.u, f.axis.direction, f.angle);
  const Vec beyondProbe = plus(plus(f.axis.point, turned(minus(middle, f.axis.point), f.axis.direction, f.angle)), scaled(leaving, t / 4.0));
  Unfolding unfolding;
  unfolding.axis = f.axis;
  unfolding.angle = f.angle;
  unfolding.push = scaled(f.u, f.flatLength);
  std::vector<kernel::Solid> kept;
  for (kernel::Solid& lump : body.subtracted(sector).lumps()) {
    (lump.encloses(beyondProbe) ? unfolding.beyond : kept).push_back(std::move(lump));
  }
  if (unfolding.beyond.empty() || kept.empty()) {
    throw std::runtime_error("the bend of feature " + std::to_string(owner) + " cannot be unfolded: the body does not part there");
  }
  kernel::Solid result = f.strip(0.0, std::string(named).append(":strip"));
  if (bend.contains("cuts")) {
    result = result.subtracted(kernel::Solid::fromText(bend["cuts"].get<std::string>(), std::string(named).append(":cut")).placed(placementOf(f.own())));
  }
  for (const kernel::Solid& lump : kept) {
    result = result.united(lump);
  }
  for (const kernel::Solid& lump : unfolding.beyond) {
    result = result.united(lump.rotated(f.axis, -f.angle, "").translated(unfolding.push, ""));
  }
  body = std::move(result);
  return unfolding;
}

// The rigid motion that takes the frame `from` onto `to`, for points and for directions.
std::function<Vec(const Vec&)> pointsFrom(const Mark& from, const Mark& to) {
  return [=](const Vec& p) { return global(to, local(from, p)); };
}

std::function<Vec(const Vec&)> vectorsFrom(const Mark& from, const Mark& to) {
  return [=](const Vec& v) { return minus(global(to, local(from, plus(from.origin, v))), to.origin); };
}

Flat flattened(Context& ctx, const Json& params, const std::string& prefix) {
  const SheetBody sheet = sheetBody(ctx);
  const double thickness = sheet.data->at("thickness").get<double>();
  const kernel::Solid& formed = sheet.body->solid;
  const std::optional<Mark> chosen = stationaryOf(ctx, params, sheet, thickness);
  const Live live = liveOf(ctx, sheet);
  if (live.base.is_null()) {
    throw std::runtime_error("the sheet metal body has lost its base tab");
  }
  // Without a face chosen, the face of the base tab away from its sketch stays where it is: no bend moves it.
  const bool moves = chosen.has_value();
  const Vec baseOrigin = live.base.at("origin").get<Vec>();
  const Mark where = moves ? *chosen : markOn(baseOrigin, live.base.at("direction").get<Vec>(), baseOrigin);
  Mark stationary = where;

  kernel::Solid body = formed.detached();
  std::vector<FlatBend> flat;
  for (std::size_t k = live.bends.size(); k-- > 0;) {
    const Json& bend = live.bends[k];
    const std::uint32_t owner = bend.at("feature").get<std::uint32_t>();
    const BendFrame f = frameOf(bend);
    // A bend an Unbend left flat is a strip already: only its lines are wanted.
    if (!bend.contains("unbent")) {
      const Unfolding unfolding = unfoldBend(body, bend, std::string(prefix).append(":").append(std::to_string(owner)), owner);
      for (FlatBend& later : flat) {
        if (unfolding.inBeyond(later.frame.probe)) {
          unfolding.move(later.frame);
        }
      }
      if (moves && unfolding.inBeyond(stationary.probe)) {
        unfolding.move(stationary);
      }
    }
    const Vec p0 = bend.at("line").at(0).get<Vec>();
    const Vec x = unit(minus(bend.at("line").at(1).get<Vec>(), p0), "the bend line");
    const Vec across = f.at(f.width / 2.0, f.flatLength / 2.0, -f.t / 2.0);
    flat.push_back({owner, f.angle, f.radius, f.neutral, f.width, f.flatLength, Mark{p0, x, f.u, f.w, across}});
  }

  if (moves) {
    body = body.placed(inverseOf(stationary)).placed(placementOf(where));
    const auto point = pointsFrom(stationary, where);
    const auto vector = vectorsFrom(stationary, where);
    for (FlatBend& bend : flat) {
      Mark& m = bend.frame;
      m.x = vector(m.x);
      m.y = vector(m.y);
      m.normal = vector(m.normal);
      m.origin = point(m.origin);
      m.probe = point(m.probe);
    }
    stationary = where;
  }

  const std::string orientation = params.value("orientation", "default");
  if (orientation == "edge") {
    // The edge is turned, in the plane of the stationary face, onto the world's X axis as seen on that plane.
    const EntityOn edge = ctx.entity(params.at("edge"), kernel::EntityKind::Edge, "the edge the flat body is oriented by");
    const kernel::EdgeGeometry line = edge.body == sheet.body ? formed.edgeGeometry(edge.id) : kernel::EdgeGeometry{};
    const auto off = [&](const Vec& p) { return std::abs(dot(minus(p, stationary.origin), stationary.normal)); };
    if (line.kind != kernel::EdgeGeometry::Kind::Line || off(line.start) > 1e-6 || off(line.end) > 1e-6) {
      throw std::invalid_argument("the orientation edge is a straight edge of the stationary face");
    }
    const Vec n = stationary.normal;
    const Vec along = unit(minus(line.end, line.start), "the orientation edge");
    Vec target = minus(Vec{1.0, 0.0, 0.0}, scaled(n, n[0]));
    if (length(target) < 1e-9) {
      target = minus(Vec{0.0, 1.0, 0.0}, scaled(n, n[1]));
    }
    target = unit(target, "the X axis on the stationary face");
    const double angle = std::atan2(dot(cross(along, target), n), dot(along, target)) / degree;
    const kernel::Axis about{line.start, n};
    body = body.rotated(about, angle, "");
    for (FlatBend& bend : flat) {
      turn(bend.frame, about, angle);
    }
    turn(stationary, about, angle);
    stationary.x = target;
    stationary.y = cross(n, target);
  } else if (orientation != "default") {
    throw std::invalid_argument("the orientation of a flat body is default or edge");
  }
  std::reverse(flat.begin(), flat.end());
  return {std::move(body), stationary, std::move(flat)};
}

Json markToJson(const Mark& mark) { return {{"origin", mark.origin}, {"x", mark.x}, {"y", mark.y}, {"normal", mark.normal}}; }

std::string bendDirection(const FlatBend& bend, const Mark& upward) { return dot(bend.frame.normal, upward.normal) >= 0.0 ? "up" : "down"; }

Json bendsToJson(const Flat& flat) {
  Json out = Json::array();
  int sequence = 0;
  for (const FlatBend& bend : flat.bends) {
    out.push_back({{"sequence", ++sequence},
                   {"feature", bend.feature},
                   {"direction", bendDirection(bend, flat.upward)},
                   {"angle", bend.angle},
                   {"radius", bend.radius},
                   {"neutralFactor", bend.neutralFactor},
                   {"flatLength", bend.flatLength},
                   {"width", bend.width},
                   {"frame", markToJson(bend.frame)}});
  }
  return out;
}

std::string shortNumber(double value) {
  std::ostringstream out;
  out << std::round(value * 1000.0) / 1000.0;
  return out.str();
}

}  // namespace

void applySheetFlatSolid(Context& ctx) {
  Flat flat = flattened(ctx, ctx.feature.params, "flatSolid:" + ctx.tag());
  std::vector<kernel::Solid> tools;
  tools.push_back(std::move(flat.solid));
  combineTools(ctx, std::move(tools), Json{{"boolean", "none"}}, "none");
  ctx.feature.info["flat"] = {{"upward", markToJson(flat.upward)}, {"bends", bendsToJson(flat)}};
}

namespace {

// The edges of the faces given chained into loops, the loop of the widest extent first.
std::vector<std::vector<std::uint32_t>> loopsOf(const kernel::Solid& solid, const std::vector<std::uint32_t>& faces) {
  std::vector<std::uint32_t> edges;
  for (const std::uint32_t face : faces) {
    for (const std::uint32_t edge : solid.neighbours(kernel::EntityKind::Face, face, kernel::EntityKind::Edge)) {
      if (std::find(edges.begin(), edges.end(), edge) == edges.end()) {
        edges.push_back(edge);
      }
    }
  }
  std::vector<std::size_t> group(edges.size());
  for (std::size_t k = 0; k < edges.size(); ++k) {
    group[k] = k;
  }
  const auto root = [&](std::size_t k) {
    while (group[k] != k) {
      k = group[k];
    }
    return k;
  };
  std::vector<std::array<Vec, 2>> ends;
  for (const std::uint32_t edge : edges) {
    const kernel::EdgeGeometry geometry = solid.edgeGeometry(edge);
    ends.push_back({geometry.start, geometry.end});
  }
  const auto near = [](const Vec& a, const Vec& b) { return length(minus(a, b)) < 1e-6; };
  for (std::size_t a = 0; a < edges.size(); ++a) {
    for (std::size_t b = a + 1; b < edges.size(); ++b) {
      const bool touch = std::any_of(ends[a].begin(), ends[a].end(), [&](const Vec& p) { return near(p, ends[b][0]) || near(p, ends[b][1]); });
      if (touch) {
        group[root(a)] = root(b);
      }
    }
  }
  std::map<std::size_t, std::vector<std::uint32_t>> loops;
  for (std::size_t k = 0; k < edges.size(); ++k) {
    loops[root(k)].push_back(edges[k]);
  }
  std::vector<std::pair<double, std::vector<std::uint32_t>>> sized;
  for (auto& [key, loop] : loops) {
    Vec low{1e300, 1e300, 1e300};
    Vec high{-1e300, -1e300, -1e300};
    for (const std::uint32_t edge : loop) {
      const auto box = solid.bounds(kernel::EntityKind::Edge, edge);
      for (std::size_t i = 0; i < 3; ++i) {
        low[i] = std::min(low[i], box[0][i]);
        high[i] = std::max(high[i], box[1][i]);
      }
    }
    sized.emplace_back(length(minus(high, low)), std::move(loop));
  }
  std::sort(sized.begin(), sized.end(), [](const auto& a, const auto& b) { return a.first > b.first; });
  std::vector<std::vector<std::uint32_t>> out;
  out.reserve(sized.size());
  for (auto& entry : sized) {
    out.push_back(std::move(entry.second));
  }
  return out;
}

// An edge in the coordinates of the pattern: a line, an arc counterclockwise from `startAngle` to `endAngle` in
// degrees, or a polyline through points along it.
Json edgeIn(const kernel::Solid& solid, std::uint32_t edge, const Mark& frame, const std::string& kind) {
  const auto flat = [&](const Vec& p) {
    const Vec at = local(frame, p);
    return std::array<double, 2>{at[0], at[1]};
  };
  const kernel::EdgeGeometry geometry = solid.edgeGeometry(edge);
  if (geometry.kind == kernel::EdgeGeometry::Kind::Line) {
    return {{"kind", kind}, {"type", "line"}, {"points", {flat(geometry.start), flat(geometry.end)}}};
  }
  if (geometry.kind == kernel::EdgeGeometry::Kind::Circle) {
    const auto centre = flat(geometry.point);
    const auto angleOf = [&](const Vec& p) {
      const auto q = flat(p);
      return std::atan2(q[1] - centre[1], q[0] - centre[0]) / degree;
    };
    if (std::abs(geometry.length - 2.0 * std::numbers::pi * geometry.radius) < 1e-6) {
      return {{"kind", kind}, {"type", "arc"}, {"center", centre}, {"radius", geometry.radius}, {"startAngle", 0.0}, {"endAngle", 360.0}};
    }
    double a = angleOf(geometry.start);
    double b = angleOf(geometry.end);
    const double middle = angleOf(solid.edgePointAt(edge, geometry.length / 2.0).point);
    const auto ccw = [](double from, double to) { return std::fmod(std::fmod(to - from, 360.0) + 360.0, 360.0); };
    if (ccw(a, middle) > ccw(a, b)) {
      std::swap(a, b);
    }
    if (b < a) {
      b += 360.0;
    }
    return {{"kind", kind}, {"type", "arc"}, {"center", centre}, {"radius", geometry.radius}, {"startAngle", a}, {"endAngle", b}};
  }
  Json points = Json::array();
  constexpr int steps = 24;
  for (int k = 0; k <= steps; ++k) {
    points.push_back(flat(solid.edgePointAt(edge, geometry.length * k / steps).point));
  }
  return {{"kind", kind}, {"type", "polyline"}, {"points", std::move(points)}};
}

}  // namespace

// The flat pattern: the curves of the flat body's upward face, its exterior and its interior cutouts, the centre
// line of each bend, up or down as the bend turns toward that face or away from it, and its two tangent lines,
// with a label for each bend; all in the frame of the pattern, whose normal is that of the upward face.
void applySheetFlatPattern(Context& ctx) {
  const Flat flat = flattened(ctx, ctx.feature.params, "flatPattern:" + ctx.tag());
  const Mark& frame = flat.upward;
  std::vector<std::uint32_t> upward;
  const auto faceCount = static_cast<std::uint32_t>(flat.solid.faceNames().size());
  for (std::uint32_t id = 1; id <= faceCount; ++id) {
    const kernel::FaceGeometry face = flat.solid.faceGeometry(id, false);
    if (face.kind == kernel::FaceGeometry::Kind::Plane && dot(face.direction, frame.normal) > 1.0 - 1e-9 && std::abs(dot(minus(face.point, frame.origin), frame.normal)) < 1e-6) {
      upward.push_back(id);
    }
  }
  if (upward.empty()) {
    throw std::runtime_error("the flat body has no face where the upward face lies");
  }
  const std::vector<std::vector<std::uint32_t>> loops = loopsOf(flat.solid, upward);
  const auto flat2 = [&](const Vec& p) {
    const Vec at = local(frame, p);
    return std::array<double, 2>{at[0], at[1]};
  };
  Json curves = Json::array();
  std::vector<kernel::Curve> parts;
  std::vector<std::string> prefixes;
  double exterior = 0.0;
  double interior = 0.0;
  for (std::size_t k = 0; k < loops.size(); ++k) {
    const std::string kind = k == 0 ? "exterior" : "interiorCutout";
    for (const std::uint32_t edge : loops[k]) {
      curves.push_back(edgeIn(flat.solid, edge, frame, kind));
      (k == 0 ? exterior : interior) += flat.solid.edgeLength(edge);
    }
    parts.push_back(kernel::Curve::ofEdges(flat.solid, loops[k]));
    prefixes.push_back(k == 0 ? std::string("exterior:") : std::string("interior").append(std::to_string(k)).append(":"));
  }
  const auto onPlane = [&](const Vec& p) { return minus(p, scaled(frame.normal, dot(minus(p, frame.origin), frame.normal))); };
  Json bends = bendsToJson(flat);
  for (std::size_t k = 0; k < flat.bends.size(); ++k) {
    const FlatBend& bend = flat.bends[k];
    const std::string direction = bendDirection(bend, frame);
    const std::string sequence = std::to_string(k + 1);
    const auto line = [&](double across, const std::string& kind, const std::string& name) {
      const Vec a = onPlane(global(bend.frame, {0.0, across, 0.0}));
      const Vec b = onPlane(global(bend.frame, {bend.width, across, 0.0}));
      curves.push_back({{"kind", kind}, {"type", "line"}, {"points", {flat2(a), flat2(b)}}, {"bend", k + 1}});
      parts.push_back(kernel::Curve::segment(a, b, name));
      prefixes.push_back(std::string("bend").append(sequence).append(":"));
      return std::array<std::array<double, 2>, 2>{flat2(a), flat2(b)};
    };
    const auto centre = line(bend.flatLength / 2.0, direction == "up" ? "bendUpCentre" : "bendDownCentre", "centre");
    line(0.0, "bendTangent", "tangent1");
    line(bend.flatLength, "bendTangent", "tangent2");
    bends[k]["label"] = std::string(sequence).append(direction == "up" ? " UP " : " DOWN ").append(shortNumber(bend.angle)).append("° R").append(shortNumber(bend.radius));
    bends[k]["at"] = {(centre[0][0] + centre[1][0]) / 2.0, (centre[0][1] + centre[1][1]) / 2.0};
    bends[k]["along"] = std::atan2(centre[1][1] - centre[0][1], centre[1][0] - centre[0][0]) / degree;
  }
  int number = 0;
  if (ctx.state.features != nullptr) {
    for (const Feature& feature : *ctx.state.features) {
      number += feature.type == "sheetFlatPattern" && !feature.suppressed ? 1 : 0;
      if (feature.id == ctx.feature.id) {
        break;
      }
    }
  }
  std::array<double, 2> low{1e300, 1e300};
  for (const std::uint32_t edge : loops.front()) {
    const double reach = flat.solid.edgeLength(edge);
    constexpr int samples = 32;
    for (int k = 0; k <= samples; ++k) {
      const auto at = flat2(flat.solid.edgePointAt(edge, reach * k / samples).point);
      low = {std::min(low[0], at[0]), std::min(low[1], at[1])};
    }
  }
  ctx.state.curves.insert_or_assign(ctx.feature.id, kernel::Curve::joined(parts, prefixes));
  ctx.feature.info["flatPattern"] = {{"view", "FLAT-PATTERN#" + std::to_string(std::max(number, 1))},
                                     {"frame", markToJson(frame)},
                                     {"curves", std::move(curves)},
                                     {"bends", std::move(bends)},
                                     {"interiorCutouts", loops.size() - 1},
                                     {"minimum", low},
                                     {"exteriorCutLength", exterior},
                                     {"interiorCutLength", interior},
                                     {"totalCutLength", exterior + interior}};
}

namespace {

// A bend an Unbend left flat bent again in `body`, the inverse of `unfoldBend`: its strip is cut out, what lies beyond
// it pulled back by its flat length and turned about its axis, and the bend put in between. A cutout made across the
// strip while it was flat goes square through the sheet; it is carried into the bend by arc length at the neutral
// radius, and kept in the record in the bend's own frame so that a flat solid gives it back as it was made.
struct Rebending {
  BendFrame frame;
  std::vector<kernel::Solid> beyond;

  bool inBeyond(const Vec& probe) const {
    return std::any_of(beyond.begin(), beyond.end(), [&](const kernel::Solid& lump) { return lump.encloses(probe); });
  }
  Vec point(const Vec& p) const {
    return plus(frame.axis.point, turned(minus(minus(p, scaled(frame.u, frame.flatLength)), frame.axis.point), frame.axis.direction, frame.angle));
  }
  Vec vector(const Vec& v) const { return turned(v, frame.axis.direction, frame.angle); }
};

// The flat face of `solid` on the plane through `origin` square to `normal`.
std::optional<std::uint32_t> faceOnPlane(const kernel::Solid& solid, const Vec& origin, const Vec& normal) {
  const std::size_t count = solid.faceNames().size();
  for (std::uint32_t id = 1; id <= count; ++id) {
    const auto plane = solid.planarFaceFrame(id);
    if (plane.has_value() && std::abs(dot(plane->normal, normal)) > 1.0 - 1e-9 && std::abs(dot(minus(plane->origin, origin), normal)) < 1e-6) {
      return id;
    }
  }
  return std::nullopt;
}

// `since` names the first Bend or Jog made after the Unbend, which may have carried the strip away from its record.
Rebending rebendBend(kernel::Solid& body, Json& bend, const std::string& named, std::uint32_t owner, std::uint32_t unbend, std::uint32_t since) {
  Rebending made;
  made.frame = frameOf(bend);
  const BendFrame& f = made.frame;
  const double t = f.t;
  const double margin = std::min(0.01 * t, 0.5 * f.radius);
  const std::string what = "the bend of feature " + std::to_string(owner);
  const kernel::Solid strip = f.strip(0.0, std::string(named).append(":strip"));
  const std::string moved = "the flat strip of " + what + " is not whole where Unbend " + std::to_string(unbend) + " left it: feature " +
                            std::to_string(since) + ", a Bend or Jog made since, has moved it; rebend before that feature";
  const std::optional<kernel::Solid> have = common(body, strip);
  if (!have.has_value()) {
    throw std::invalid_argument(since != 0 ? moved : what + " has no flat strip left to bend");
  }
  const double full = f.width * f.flatLength * t;
  std::optional<kernel::Solid> removed;
  if (full - have->volume() > 1e-7 * full) {
    removed = strip.subtracted(*have);
  }

  std::vector<kernel::Solid> kept;
  // What lies beyond is found just past the end of the strip, at several places across it, so that a cutout there
  // does not hide it.
  const double past = std::min(t / 2.0, f.flatLength / 4.0);
  for (kernel::Solid& lump : body.subtracted(f.strip(margin, std::string(named).append(":cutter"))).lumps()) {
    bool beyond = false;
    for (int k = 1; k < 10 && !beyond; ++k) {
      beyond = lump.encloses(f.at(f.width * k / 10.0, f.flatLength + past, -t / 2.0));
    }
    (beyond ? made.beyond : kept).push_back(std::move(lump));
  }
  if (made.beyond.empty() || kept.empty()) {
    throw std::invalid_argument(since != 0 ? moved : what + " cannot be bent again: the body does not part at its strip");
  }

  kernel::Solid sector = kernel::Solid::revolve(polygon(f.section(), {{0.0, -t}, {f.width, -t}, {f.width, 0.0}, {0.0, 0.0}}), f.axis, 0.0, f.angle,
                                                std::string(named).append(":bend"));
  if (removed.has_value()) {
    const double neutral = f.radius + f.neutral * t;
    int rank = 0;
    for (const kernel::Solid& cut : removed->lumps()) {
      const std::optional<std::uint32_t> top = faceOnPlane(cut, f.origin, f.w);
      if (!top.has_value() || std::abs(cut.volume() - cut.faceGeometry(*top).area * t) > 1e-6 * std::max(cut.volume(), 1e-3)) {
        if (since != 0) {
          throw std::invalid_argument(moved);
        }
        throw std::invalid_argument("a cutout across the flat strip of " + what + " does not go square through the sheet: it cannot be carried into the bend");
      }
      sector = sector.subtracted(cut.wrappedFace(*top, kernel::Frame{f.origin, f.x, f.u, f.w}, f.radius, neutral, f.radius - margin, f.radius + t + margin,
                                                 std::string(named).append(":cut:").append(std::to_string(++rank))));
    }
    bend["cuts"] = removed->placed(inverseOf(f.own())).toText();
  } else {
    bend.erase("cuts");
  }
  kernel::Solid result = std::move(sector);
  for (const kernel::Solid& lump : kept) {
    result = result.united(lump);
  }
  for (const kernel::Solid& lump : made.beyond) {
    result = result.united(lump.translated(scaled(f.u, -f.flatLength), "").rotated(f.axis, f.angle, ""));
  }
  body = std::move(result);
  bend.erase("unbent");
  return made;
}

Mark markFromJson(const Json& mark) {
  const Vec origin = mark.at("origin").get<Vec>();
  return {origin, mark.at("x").get<Vec>(), mark.at("y").get<Vec>(), mark.at("normal").get<Vec>(), origin};
}

// Every record of the structure, and the base tab's face, moved with the whole body.
void moveLive(Live& live, const std::function<Vec(const Vec&)>& point, const std::function<Vec(const Vec&)>& vector) {
  for (Json& bend : live.bends) {
    moveRecord(bend, point, vector);
  }
  live.base = {{"origin", point(live.base.at("origin").get<Vec>())}, {"direction", vector(live.base.at("direction").get<Vec>())}};
}

void noteLive(Context& ctx, const std::string& name, Json made, const Live& live) {
  made["live"] = {{"bends", live.bends}, {"base", live.base}};
  noteFeature(ctx.state.sheetMetal[name], ctx.feature.id);
  ctx.feature.info["target"] = name;
  ctx.feature.info["sheetMetal"] = std::move(made);
}

}  // namespace

// Unbend lays flat the bends whose faces are selected, a working state in the history rather than a flat pattern, so
// that a cutout can be made across them before a Rebend. Each is unfolded as a flat solid unfolds it, from the last made
// to the first; the bends made after it on what moved are carried, their records with them. The side each bend was made
// from stays, unless a stationary face is chosen, which then keeps its place.
void applySheetUnbend(Context& ctx) {
  const Json& params = ctx.feature.params;
  const SheetBody sheet = sheetBody(ctx);
  const std::string name = sheet.body->name;
  const double thickness = sheet.data->at("thickness").get<double>();
  const kernel::Solid& formed = sheet.body->solid;
  if (!params.contains("bends") || !params["bends"].is_array() || params["bends"].empty()) {
    throw std::invalid_argument("select the bends to unbend, by a curved face of each");
  }
  Live live = liveOf(ctx, sheet);
  std::vector<std::size_t> chosen;
  for (const Json& ref : params["bends"]) {
    const EntityOn picked = ctx.entity(ref, kernel::EntityKind::Face, "a bend to unbend");
    if (picked.body != sheet.body) {
      throw std::invalid_argument("a bend to unbend is a face of the sheet metal body");
    }
    const kernel::FaceGeometry face = formed.faceGeometry(picked.id, false);
    if (face.kind != kernel::FaceGeometry::Kind::Cylinder) {
      throw std::invalid_argument("a bend to unbend is selected by its inner or its outer face, which is curved");
    }
    const Vec centre = formed.faceCentroid(picked.id);
    std::optional<std::size_t> found;
    for (std::size_t k = 0; k < live.bends.size() && !found.has_value(); ++k) {
      if (live.bends[k].contains("unbent")) {
        continue;
      }
      const BendFrame f = frameOf(live.bends[k]);
      const Vec direction = unit(f.axis.direction, "the axis of a bend");
      const Vec off = minus(face.point, f.axis.point);
      const bool coaxial = std::abs(dot(face.direction, direction)) > 1.0 - 1e-9 && length(minus(off, scaled(direction, dot(off, direction)))) < 1e-6;
      const bool sized = std::abs(face.radius - f.radius) < 1e-6 || std::abs(face.radius - f.radius - f.t) < 1e-6;
      const double along = dot(minus(centre, f.origin), f.x);
      if (coaxial && sized && along > -1e-6 && along < f.width + 1e-6) {
        found = k;
      }
    }
    if (!found.has_value()) {
      throw std::invalid_argument("the face selected is not a face of a bend of the sheet metal body as it is formed now");
    }
    if (std::find(chosen.begin(), chosen.end(), *found) == chosen.end()) {
      chosen.push_back(*found);
    }
  }
  std::sort(chosen.begin(), chosen.end());
  const std::optional<Mark> stays = stationaryOf(ctx, params, sheet, thickness);
  Mark stationary = stays.value_or(Mark{});

  kernel::Solid body = formed.detached();
  const std::string prefix = "unbend:" + ctx.tag();
  Json unbent = Json::array();
  for (const std::size_t k : std::views::reverse(chosen)) {
    const std::uint32_t owner = live.bends[k].at("feature").get<std::uint32_t>();
    const Unfolding unfolding = unfoldBend(body, live.bends[k], prefix + ":" + std::to_string(owner), owner, true);
    // A bend made earlier that lies beyond goes back to where it was made, as its record has it; one made later moves.
    for (std::size_t j = k + 1; j < live.bends.size(); ++j) {
      if (unfolding.inBeyond(probeOf(live.bends[j]))) {
        moveRecord(live.bends[j], [&](const Vec& p) { return unfolding.point(p); }, [&](const Vec& v) { return unfolding.vector(v); });
      }
    }
    if (stays.has_value() && unfolding.inBeyond(stationary.probe)) {
      unfolding.move(stationary);
    }
    live.bends[k]["unbent"] = ctx.feature.id;
    unbent.push_back(owner);
  }
  Json made = {{"type", "unbend"}, {"thickness", thickness}, {"unbent", std::move(unbent)}};
  if (stays.has_value()) {
    const Mark to = stays.value_or(Mark{});
    body = body.placed(inverseOf(stationary)).placed(placementOf(to));
    moveLive(live, pointsFrom(stationary, to), vectorsFrom(stationary, to));
    made["placement"] = {{"from", markToJson(stationary)}, {"to", markToJson(to)}};
  }
  sheet.body->solid = std::move(body);
  noteLive(ctx, name, std::move(made), live);
}

// Rebend bends again the bends an Unbend laid flat (the last one with bends still flat unless `unbend` names it), from
// the first made to the last, carrying what was made on them meanwhile: a cutout across a flat bend comes back bent
// with it. The part returns to where it was before the Unbend.
void applySheetRebend(Context& ctx) {
  const Json& params = ctx.feature.params;
  const SheetBody sheet = sheetBody(ctx);
  const std::string name = sheet.body->name;
  const double thickness = sheet.data->at("thickness").get<double>();
  Live live = liveOf(ctx, sheet);
  const auto opens = [&](std::uint32_t id) {
    return std::any_of(live.bends.begin(), live.bends.end(), [&](const Json& bend) { return bend.value("unbent", 0U) == id; });
  };
  std::uint32_t unbend = 0;
  if (params.contains("unbend") && !params["unbend"].is_null()) {
    unbend = params["unbend"].get<std::uint32_t>();
    const Feature* named = featureOf(ctx, unbend);
    if (named == nullptr || named->type != "sheetUnbend") {
      throw std::invalid_argument("the feature to rebend is an Unbend made before it");
    }
    if (!opens(unbend)) {
      throw std::invalid_argument("the bends of that Unbend are already bent again");
    }
  } else {
    for (const Json& id : sheet.data->at("features")) {
      if (opens(id.get<std::uint32_t>())) {
        unbend = id.get<std::uint32_t>();
      }
    }
    if (unbend == 0) {
      throw std::invalid_argument("no bend is unbent: Rebend bends again the bends an Unbend laid flat");
    }
  }

  // Each Unbend placed with a stationary face moved the whole body after those before it, so only the last still
  // open can be undone.
  const Json& order = sheet.data->at("features");
  const auto placed = [&](std::uint32_t id) {
    const Feature* feature = featureOf(ctx, id);
    return feature != nullptr && feature->info.contains("sheetMetal") && feature->info.at("sheetMetal").contains("placement");
  };
  std::uint32_t since = 0;
  bool after = false;
  for (const Json& entry : order) {
    const auto id = entry.get<std::uint32_t>();
    if (id == unbend) {
      after = true;
      continue;
    }
    if (!after) {
      continue;
    }
    const Feature* feature = featureOf(ctx, id);
    if (feature == nullptr) {
      continue;
    }
    if (feature->type == "sheetUnbend" && opens(id) && (placed(unbend) || placed(id))) {
      throw std::invalid_argument("Unbend " + std::to_string(id) + ", made after it, is still open and a stationary face moved the body between them: rebend it first");
    }
    if (since == 0 && (feature->type == "sheetBend" || feature->type == "sheetJog")) {
      since = id;
    }
  }

  kernel::Solid body = sheet.body->solid.detached();
  const Feature* opened = featureOf(ctx, unbend);
  if (opened != nullptr && opened->info.contains("sheetMetal") && opened->info.at("sheetMetal").contains("placement")) {
    const Json& placement = opened->info.at("sheetMetal").at("placement");
    const Mark from = markFromJson(placement.at("from"));
    const Mark to = markFromJson(placement.at("to"));
    body = body.placed(inverseOf(to)).placed(placementOf(from));
    moveLive(live, pointsFrom(to, from), vectorsFrom(to, from));
  }
  const std::string prefix = "rebend:" + ctx.tag();
  Json rebent = Json::array();
  for (std::size_t k = 0; k < live.bends.size(); ++k) {
    if (live.bends[k].value("unbent", 0U) != unbend) {
      continue;
    }
    const std::uint32_t owner = live.bends[k].at("feature").get<std::uint32_t>();
    const Rebending made = rebendBend(body, live.bends[k], prefix + ":" + std::to_string(owner), owner, unbend, since);
    for (std::size_t j = k + 1; j < live.bends.size(); ++j) {
      if (made.inBeyond(probeOf(live.bends[j]))) {
        moveRecord(live.bends[j], [&](const Vec& p) { return made.point(p); }, [&](const Vec& v) { return made.vector(v); });
      }
    }
    rebent.push_back(owner);
  }
  sheet.body->solid = std::move(body);
  noteLive(ctx, name, {{"type", "rebend"}, {"thickness", thickness}, {"unbend", unbend}, {"rebent", std::move(rebent)}}, live);
}

namespace {

// Two bends of 90 degrees made on square edges of one web, seen in a frame of that web: `p` is the outward direction
// of bend A, along which bend B's line runs, `q = h cross p` that of bend B, and `h` the side both turn to. The lines
// meet at `origin`, on the face of the web toward `h`; the web lies at -T <= h <= 0.
struct CornerFrame {
  Vec origin{};
  Vec p{};
  Vec q{};
  Vec h{};

  Vec at(double a, double b, double c) const { return plus(origin, plus(scaled(p, a), plus(scaled(q, b), scaled(h, c)))); }
  kernel::Frame plane() const { return {origin, p, q, h}; }
  kernel::Solid box(std::array<double, 2> ps, std::array<double, 2> qs, std::array<double, 2> hs, const std::string& name) const {
    return kernel::Solid::extrude(polygon(plane(), {{ps[0], qs[0]}, {ps[1], qs[0]}, {ps[1], qs[1]}, {ps[0], qs[1]}}), hs[0], hs[1], name, h);
  }
};

// One bend of the corner. Its line runs from `start` to `end` along the other bend's outward direction, from the
// corner; `web` and `bend` are where the corner ends of its web and of its bend are taken, `top` how high the web goes.
struct CornerBend {
  std::size_t index = 0;
  BendFrame f;
  bool isA = false;
  double start = 0.0;
  double end = 0.0;
  double web = 0.0;
  double bend = 0.0;
  double top = 0.0;
  std::optional<kernel::Solid> carried;
  std::optional<kernel::Solid> sector;
};

std::size_t bendOfFace(Context& ctx, const SheetBody& sheet, const Live& live, const Json& ref) {
  const EntityOn picked = ctx.entity(ref, kernel::EntityKind::Face, "a bend of the corner");
  if (picked.body != sheet.body) {
    throw std::invalid_argument("a bend of the corner is a face of the sheet metal body");
  }
  const kernel::Solid& formed = sheet.body->solid;
  const kernel::FaceGeometry face = formed.faceGeometry(picked.id, false);
  if (face.kind != kernel::FaceGeometry::Kind::Cylinder) {
    throw std::invalid_argument("a bend of the corner is selected by its inner or its outer face, which is curved");
  }
  const Vec centre = formed.faceCentroid(picked.id);
  for (std::size_t k = 0; k < live.bends.size(); ++k) {
    if (live.bends[k].contains("unbent")) {
      continue;
    }
    const BendFrame f = frameOf(live.bends[k]);
    const Vec direction = unit(f.axis.direction, "the axis of a bend");
    const Vec off = minus(face.point, f.axis.point);
    const bool coaxial = std::abs(dot(face.direction, direction)) > 1.0 - 1e-9 && length(minus(off, scaled(direction, dot(off, direction)))) < 1e-6;
    const bool sized = std::abs(face.radius - f.radius) < 1e-6 || std::abs(face.radius - f.radius - f.t) < 1e-6;
    const double along = dot(minus(centre, f.origin), f.x);
    if (coaxial && sized && along > -1e-6 && along < f.width + 1e-6) {
      return k;
    }
  }
  throw std::invalid_argument("the face selected is not on a formed bend of the sheet metal body");
}

// The relief in the flat, about the corner in the frame's p and q: a disc, a slot along the bisector of the corner
// with round ends, or a V whose apex lies `offset` behind the corner on the bisector and whose sides open by
// `angle1` and `angle2` from it, closed square to it `length` past the corner.
kernel::Profile reliefProfile(Context& ctx, const Json& params, const std::string& treatment, const kernel::Frame& plane) {
  const Point2 d = {std::sqrt(0.5), std::sqrt(0.5)};
  const auto positive = [&](const char* key) {
    const double value = ctx.num(params, key);
    if (value <= 0.0) {
      throw std::invalid_argument(std::string("the ") + key + " of a corner relief must be positive");
    }
    return value;
  };
  kernel::Profile profile;
  profile.frame = plane;
  const auto add = [&](kernel::ProfileCurve::Kind kind, Point2 a, Point2 b, Point2 centre) {
    kernel::ProfileCurve curve;
    curve.entity = static_cast<std::uint32_t>(profile.curves.size() + 1);
    curve.kind = kind;
    curve.a = a;
    curve.b = b;
    curve.centre = centre;
    profile.curves.push_back(curve);
  };
  if (treatment == "circular") {
    add(kernel::ProfileCurve::Kind::Circle, {0.0, 0.0}, {0.0, 0.0}, {0.0, 0.0});
    profile.curves.back().radius = positive("diameter") / 2.0;
    return profile;
  }
  if (treatment == "u") {
    const double radius = positive("diameter") / 2.0;
    const Point2 end = scaled2(d, positive("length"));
    const Point2 side = scaled2(left2(d), radius);
    const Point2 a0 = scaled2(side, -1.0);
    const Point2 a1 = sub2(end, side);
    const Point2 b1 = add2(end, side);
    add(kernel::ProfileCurve::Kind::Line, a0, a1, {});
    add(kernel::ProfileCurve::Kind::Arc, a1, b1, end);
    add(kernel::ProfileCurve::Kind::Line, b1, side, {});
    add(kernel::ProfileCurve::Kind::Arc, side, a0, {0.0, 0.0});
    return profile;
  }
  if (treatment == "v") {
    const double reach = positive("length");
    const double offset = ctx.numOr(params, "offset", 0.0);
    const double first = ctx.numOr(params, "angle1", 45.0);
    const double second = ctx.numOr(params, "angle2", 45.0);
    if (offset < 0.0 || first <= 0.0 || first >= 90.0 || second <= 0.0 || second >= 90.0) {
      throw std::invalid_argument("a V relief opens by angles between 0 and 90 degrees from an apex at no negative offset");
    }
    const Point2 apex = scaled2(d, -offset);
    const auto side = [&](double angle) {
      const double c = std::cos(angle * degree);
      const double s = std::sin(angle * degree);
      const Point2 along = {d[0] * c - d[1] * s, d[0] * s + d[1] * c};
      return add2(apex, scaled2(along, (reach + offset) / dot2(along, d)));
    };
    return polygon(plane, {apex, side(-second), side(first)});
  }
  throw std::invalid_argument("the treatment of a closed corner is open, circular, u or v");
}

}  // namespace

// Closed Corner: two bends of 90 degrees on square edges of one web closed at their corner, their webs (and, with a
// relief, their bends) made to meet, and a relief cut where the bends would run into each other. The relief is drawn
// in the flat: on the web as it is, on each strip wrapped into its bend by arc length as a Rebend carries a cutout, and
// past a strip turned up with the web beyond it, so that Flat Solid gives it back as drawn. Type Relief cuts the relief
// alone, the bends left as they are.
void applySheetClosedCorner(Context& ctx) {
  const Json& params = ctx.feature.params;
  const SheetBody sheet = sheetBody(ctx);
  const std::string name = sheet.body->name;
  const double t = sheet.data->at("thickness").get<double>();
  const kernel::Solid& formed = sheet.body->solid;
  if (!params.contains("bends") || !params["bends"].is_array() || params["bends"].size() != 2) {
    throw std::invalid_argument("select the two bends of the corner, by a curved face of each");
  }
  Live live = liveOf(ctx, sheet);
  const std::size_t first = bendOfFace(ctx, sheet, live, params["bends"][0]);
  const std::size_t second = bendOfFace(ctx, sheet, live, params["bends"][1]);
  if (first == second) {
    throw std::invalid_argument("both faces are on one bend: select a face of each bend of the corner");
  }
  const BendFrame f1 = frameOf(live.bends[first]);
  const BendFrame f2 = frameOf(live.bends[second]);
  if (std::abs(f1.angle - 90.0) > 1e-9 || std::abs(f2.angle - 90.0) > 1e-9) {
    throw std::invalid_argument("a closed corner joins two bends of 90 degrees");
  }
  const double r = f1.radius;
  if (std::abs(f2.radius - r) > 1e-9) {
    throw std::invalid_argument("the two bends of a closed corner have the same radius");
  }
  if (dot(f1.w, f2.w) < 1.0 - 1e-9 || std::abs(dot(f1.u, f2.u)) > 1e-9 || std::abs(dot(minus(f2.origin, f1.origin), f1.w)) > 1e-6) {
    throw std::invalid_argument("the two bends of a closed corner are made on square edges of one web");
  }
  const bool firstIsA = dot(cross(f1.w, f1.u), f2.u) > 0.0;
  CornerBend a{firstIsA ? first : second, firstIsA ? f1 : f2};
  CornerBend b{firstIsA ? second : first, firstIsA ? f2 : f1};
  a.isA = true;
  CornerBend& side1 = firstIsA ? a : b;
  CornerBend& side2 = firstIsA ? b : a;
  CornerFrame c;
  c.h = a.f.w;
  c.p = a.f.u;
  c.q = cross(c.h, c.p);
  c.origin = plus(a.f.origin, scaled(a.f.x, dot(minus(b.f.origin, a.f.origin), a.f.x)));
  for (CornerBend* bend : {&a, &b}) {
    const Json& line = live.bends[bend->index].at("line");
    const Vec& along = bend->isA ? c.q : c.p;
    const double s0 = dot(minus(line.at(0).get<Vec>(), c.origin), along);
    const double s1 = dot(minus(line.at(1).get<Vec>(), c.origin), along);
    bend->start = std::min(s0, s1);
    bend->end = std::max(s0, s1);
    if (bend->end < -(r + t) - 1e-6 || bend->end > r + t + 1e-6 || bend->start > -1e-6) {
      throw std::invalid_argument("the two bends do not meet at a corner");
    }
  }
  if (a.end > 1e-6 && b.end > 1e-6) {
    throw std::invalid_argument("the two bends already cross at the corner");
  }

  const std::string type = params.value("type", "closeAndRelief");
  const std::string treatment = params.value("treatment", "circular");
  const std::string overlap = params.value("overlap", "none");
  if (type != "closeAndRelief" && type != "relief") {
    throw std::invalid_argument("the type of a closed corner is closeAndRelief or relief");
  }
  if (overlap != "none" && overlap != "side1" && overlap != "side2") {
    throw std::invalid_argument("the overlap of a closed corner is none, side1 or side2");
  }
  if (type == "relief" && treatment == "open") {
    throw std::invalid_argument("a corner relief is circular, u or v");
  }
  for (CornerBend* bend : {&a, &b}) {
    bend->web = bend->end;
    bend->bend = bend->end;
  }
  if (type == "closeAndRelief") {
    // Webs that touched would make one lump that no bend parts when unfolded: hence a gap.
    const double gap = ctx.numOr(params, "gap", 0.1);
    if (gap <= 0.0 || gap > t + 1e-9) {
      throw std::invalid_argument("the gap of a closed corner is more than 0 and at most the thickness");
    }
    const double ratio = ctx.numOr(params, "overlapRatio", 1.0);
    if (ratio < 0.0 || ratio > 1.0) {
      throw std::invalid_argument("the overlap ratio lies from 0 to 1");
    }
    const double butt = r - gap;
    a.web = butt;
    b.web = butt;
    if (overlap != "none") {
      (overlap == "side1" ? side1 : side2).web = r + ratio * t;
    }
    for (CornerBend* bend : {&a, &b}) {
      bend->bend = treatment == "open" ? std::min(bend->end, bend->web) : std::min(bend->web, butt);
    }
  }
  for (CornerBend* bend : {&a, &b}) {
    if (bend->bend < bend->start + tiny) {
      throw std::invalid_argument("the corner leaves nothing of a bend");
    }
  }

  const std::string prefix = "closedCorner:" + ctx.tag();
  const auto named = [&](const std::string& part) { return std::string(prefix).append(":").append(part); };
  const double span = spanOf(formed, c.origin, t);
  const double margin = std::min(0.01 * t, 0.5 * r);
  // A prism over a range along the bend's line and across it, in the frame of the corner.
  const auto own = [&](const CornerBend& bend, std::array<double, 2> along, std::array<double, 2> across, std::array<double, 2> hs, const std::string& part) {
    return bend.isA ? c.box(across, along, hs, named(part)) : c.box(along, across, hs, named(part));
  };
  for (CornerBend* bend : {&a, &b}) {
    const double depth = std::min(t, (bend->end - bend->start) / 2.0);
    const std::optional<kernel::Solid> web = common(formed, own(*bend, {bend->end - depth, bend->end}, {r, r + t}, {r, r + span}, "probe"));
    if (!web.has_value()) {
      throw std::invalid_argument("a bend of the corner has no web at the corner");
    }
    bend->top = reachAlong(*web, c.origin, c.h)[1];
  }

  kernel::Solid body = formed.copy();
  for (CornerBend* bend : {&a, &b}) {
    const BendFrame& f = bend->f;
    body = body.subtracted(kernel::Solid::revolve(polygon(f.section(), {{0.0, -t - margin}, {f.width, -t - margin}, {f.width, margin}, {0.0, margin}}), f.axis, 0.0, 90.0,
                                                  named("sector")));
  }
  for (CornerBend* bend : {&a, &b}) {
    if (bend->web < bend->end - 1e-9) {
      body = body.subtracted(own(*bend, {bend->web, bend->end + margin}, {r - margin, r + t + margin}, {r - margin, bend->top + margin}, "trim"));
    } else if (bend->web > bend->end + 1e-9) {
      body = body.united(own(*bend, {bend->end, bend->web}, {r, r + t}, {r, bend->top}, "web"));
    }
    Json& record = live.bends[bend->index];
    if (record.contains("cuts")) {
      bend->carried = kernel::Solid::fromText(record["cuts"].get<std::string>(), named("carried")).placed(placementOf(bend->f.own()));
    }
    const auto onLine = [&](double along) { return bend->isA ? c.at(0.0, along, 0.0) : c.at(along, 0.0, 0.0); };
    record["line"] = Json::array({onLine(bend->start), onLine(bend->bend)});
    record["width"] = bend->bend - bend->start;
    bend->f = frameOf(record);
  }

  std::optional<kernel::Solid> relief;
  if (treatment != "open") {
    relief = kernel::Solid::extrude(reliefProfile(ctx, params, treatment, c.plane()), -t - margin, margin, named("relief"), c.h);
  }
  const std::string tooSmall = "the relief does not clear the bends at the corner: make it larger";
  // Where both strips lie in the flat, the sheet would be in two places once bent.
  const std::array<double, 2> sharedP{std::max(0.0, b.start), std::min(a.f.flatLength, b.bend)};
  const std::array<double, 2> sharedQ{std::max(0.0, a.start), std::min(b.f.flatLength, a.bend)};
  if (sharedP[1] - sharedP[0] > 1e-9 && sharedQ[1] - sharedQ[0] > 1e-9) {
    const kernel::Solid shared = c.box(sharedP, sharedQ, {-t, 0.0}, named("shared"));
    const std::optional<kernel::Solid> cleared = relief.has_value() ? common(shared, *relief) : std::nullopt;
    if (!cleared.has_value() || cleared->volume() < shared.volume() * (1.0 - 1e-6)) {
      throw std::invalid_argument(tooSmall);
    }
  }

  for (CornerBend* bend : {&a, &b}) {
    const BendFrame& f = bend->f;
    bend->sector = kernel::Solid::revolve(polygon(f.section(), {{0.0, -t}, {f.width, -t}, {f.width, 0.0}, {0.0, 0.0}}), f.axis, 0.0, 90.0, named("bend"));
    std::optional<kernel::Solid> cuts = std::move(bend->carried);
    if (relief.has_value()) {
      if (std::optional<kernel::Solid> piece = common(*relief, own(*bend, {bend->start, bend->bend}, {0.0, f.flatLength}, {-t, 0.0}, "strip"))) {
        cuts = cuts.has_value() ? cuts->united(*piece) : std::move(*piece);
      }
    }
    Json& record = live.bends[bend->index];
    record.erase("cuts");
    if (!cuts.has_value()) {
      continue;
    }
    int rank = 0;
    for (const kernel::Solid& cut : cuts->lumps()) {
      const std::optional<std::uint32_t> top = faceOnPlane(cut, f.origin, f.w);
      if (!top.has_value()) {
        throw std::runtime_error("a cut across a bend of the corner does not go square through the sheet");
      }
      bend->sector = bend->sector->subtracted(cut.wrappedFace(*top, kernel::Frame{f.origin, f.x, f.u, f.w}, r, r + f.neutral * t, r - margin, r + t + margin,
                                                             named("cut:").append(std::to_string(++rank))));
    }
    record["cuts"] = cuts->placed(inverseOf(f.own())).toText();
  }
  if (const std::optional<kernel::Solid> both = common(*a.sector, *b.sector); both.has_value() && both->volume() > 1e-6 * std::min(a.sector->volume(), b.sector->volume())) {
    throw std::invalid_argument(tooSmall);
  }

  body = body.united(*a.sector).united(*b.sector);
  if (relief.has_value()) {
    if (const std::optional<kernel::Solid> piece = common(*relief, c.box({-span, 0.0}, {-span, 0.0}, {-t - margin, margin}, named("base")))) {
      body = body.subtracted(*piece);
    }
    for (CornerBend* bend : {&a, &b}) {
      const BendFrame& f = bend->f;
      if (const std::optional<kernel::Solid> piece = common(*relief, own(*bend, {bend->start, bend->web}, {f.flatLength, span}, {-t - margin, margin}, "past"))) {
        body = body.subtracted(piece->translated(scaled(f.u, -f.flatLength), "").rotated(f.axis, 90.0, ""));
      }
    }
  }
  if (body.lumps().size() != 1) {
    throw std::invalid_argument("the corner parts the sheet metal body");
  }
  sheet.body->solid = std::move(body);
  const Json owners = Json::array({live.bends[first].at("feature"), live.bends[second].at("feature")});
  noteLive(ctx, name, {{"type", "closedCorner"}, {"thickness", t}, {"corner", owners}}, live);
}

}  // namespace model::replay
