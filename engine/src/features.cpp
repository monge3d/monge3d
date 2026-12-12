// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "features.hpp"
#include "face_finder.hpp"
#include "fastener_tables.hpp"
#include "mass.hpp"
#include "kernel/interruption.hpp"
#include "stage_timing.hpp"
#include "standards.hpp"

#include <list>

#include <algorithm>
#include <ranges>
#include <cctype>
#include <cmath>
#include <exception>
#include <iterator>
#include <limits>
#include <numbers>
#include <numeric>
#include <optional>
#include <span>
#include <stdexcept>
#include <string_view>
#include <utility>

namespace model::replay {

namespace {

// How far a tool that goes through everything runs past the body.
constexpr double clearance = 1.0;
// The body is on a side of a plane only if it reaches further than this from it.
constexpr double bodyReach = 1e-6;
// A volume a tool must exceed to count as removing or sharing something.
constexpr double nothingRemoved = 1e-9;
// Two bodies closer than this touch.
constexpr double touching = 1e-7;
}  // namespace

// The names under which a parameter holds one number, and three. A string
// found there is a formula; nowhere else is one.
const std::set<std::string>& scalarKeys() {
  static const std::set<std::string> keys = {
      "start",         "holeSize",   "end",        "value",         "distance",      "distance2",     "angle",        "radius",
      "diameter",      "depth",      "thickness",     "count",         "pitch",         "span",         "dx",
      "dy",            "dz",         "height",        "factor",        "tipAngle",      "cboreDiameter", "cboreDepth",
      "csinkDiameter", "csinkAngle", "taperAngle",    "baseDiameter",  "topDiameter",   "halfAngle",    "percent",
      "turns",         "startAngle", "endAngle",      "length",        "sides",         "sideLength",   "u",
      "v",             "width",      "outerDiameter", "innerDiameter", "offset1",     "offset2",      "tolerance",
      "floorRadius",   "cornerRadius", "majorDiameter", "minorDiameter", "threadDepth", "tapDrill",
      "perSide",       "totalAngle",   "radialPitch",   "magnitude1",    "magnitude2",    "capOffset",    "draftAngle",
      "neutralFactor", "reliefDepth", "reliefWidth", "flangeOffset", "copies",       "scaleStart",   "scaleEnd",
      "lawStart",      "lawEnd",       "angleStart",    "angleEnd",      "toleranceG0",   "toleranceG1",  "rebuildDegree", "rebuildSegments", "rho", "endRho", "twist", "endTwist", "startPercent",
      "centerRadius",  "offset",       "endLength",     "gap",           "overlapRatio",  "angle1",       "angle2",
      "magnitude1End", "magnitude2End", "limit1Start", "limit1End", "limit2Start", "limit2End", "limit1Offset", "limit2Offset", "otherLength", "otherEndLength", "offsetA", "offsetB", "offsetC", "offsetD", "percent1", "percent2", "arcLength1", "arcLength2", "parameter1", "parameter2", "clearance"};
  return keys;
}

const std::set<std::string>& vectorKeys() {
  static const std::set<std::string> keys = {"origin",   "point",    "point2",   "direction",    "at",         "translation", "rotation",
                                             "center",   "points",   "offset",   "startPoint",   "endPoint",   "midPoint",    "xPoint",
                                             "yPoint",   "near",     "xAxis",    "yAxis",        "zAxis",      "startTangent", "endTangent",
                                             "normal",   "axis"};
  return keys;
}

kernel::Frame datumFrame(const std::string& name) {
  if (name == "XY") {
    return {};
  }
  if (name == "XZ") {
    return {{0, 0, 0}, {1, 0, 0}, {0, 0, 1}, {0, -1, 0}};
  }
  if (name == "YZ") {
    return {{0, 0, 0}, {0, 1, 0}, {0, 0, 1}, {1, 0, 0}};
  }
  throw std::invalid_argument("unknown datum plane: " + name);
}

kernel::Frame systemPlane(const kernel::Frame& system, const std::string& name) {
  if (name == "XY") {
    return system;
  }
  if (name == "XZ") {
    return {system.origin, system.x, system.normal, scaled(system.y, -1.0)};
  }
  if (name == "YZ") {
    return {system.origin, system.y, system.normal, system.x};
  }
  throw std::invalid_argument("unknown plane of a coordinate system: " + name);
}

kernel::Frame frameFromJson(const Json& source) {
  kernel::Frame frame;
  frame.origin = source.at("origin").get<Vec>();
  frame.x = source.at("x").get<Vec>();
  frame.y = source.at("y").get<Vec>();
  frame.normal = source.contains("normal") ? source["normal"].get<Vec>() : cross(frame.x, frame.y);
  return frame;
}

std::string bodyNameOf(const Json& value) {
  if (value.is_string()) {
    return value.get<std::string>();
  }
  if (value.is_number_integer()) {
    return std::to_string(value.get<std::uint32_t>());
  }
  throw std::invalid_argument("a body is designated by its name");
}

namespace {

std::size_t countOf(const kernel::Solid& solid, kernel::EntityKind kind) {
  switch (kind) {
    case kernel::EntityKind::Face:
      return solid.faceNames().size();
    case kernel::EntityKind::Edge:
      return solid.edgeNames().size();
    case kernel::EntityKind::Vertex:
      return solid.vertexNames().size();
  }
  return 0;
}

std::vector<std::string> namesOf(const kernel::Solid& solid, kernel::EntityKind kind) {
  switch (kind) {
    case kernel::EntityKind::Face:
      return solid.faceNames();
    case kernel::EntityKind::Edge:
      return solid.edgeNames();
    case kernel::EntityKind::Vertex:
      return solid.vertexNames();
  }
  return {};
}

std::optional<std::uint32_t> byName(const kernel::Solid& solid, kernel::EntityKind kind, const std::string& name) {
  switch (kind) {
    case kernel::EntityKind::Face:
      return solid.faceByName(name);
    case kernel::EntityKind::Edge:
      return solid.edgeByName(name);
    case kernel::EntityKind::Vertex:
      return solid.vertexByName(name);
  }
  return std::nullopt;
}

bool faceOrPiece(const std::string& known, const std::string& name) {
  return known == name || known.starts_with(name + ";(") || known.starts_with(name + "#");
}

// Where the last "(neighbours)" of the name of a piece starts, when the name ends with one.
std::optional<std::size_t> lastGroup(const std::string& name) {
  if (name.empty() || name.back() != ')') {
    return std::nullopt;
  }
  int depth = 0;
  std::optional<std::size_t> found;
  for (std::size_t k = 0; k < name.size(); ++k) {
    if (name[k] == '(') {
      if (depth == 0) {
        found = k > 0 && name[k - 1] == ';' ? std::optional(k) : std::nullopt;
      }
      ++depth;
    } else if (name[k] == ')') {
      --depth;
    }
  }
  return found;
}

// The names listed by the group that opens at a position of a name.
std::set<std::string> groupAt(const std::string& name, std::size_t open) {
  std::set<std::string> listed;
  std::string current;
  int depth = 0;
  for (std::size_t k = open; k < name.size(); ++k) {
    const char c = name[k];
    depth += c == '(' ? 1 : 0;
    if ((c == '|' && depth == 1) || (c == ')' && depth == 1)) {
      listed.insert(current);
      current.clear();
    } else if (!(c == '(' && depth == 1)) {
      current += c;
    }
    depth -= c == ')' ? 1 : 0;
    if (depth == 0) {
      break;
    }
  }
  return listed;
}

// Every neighbour the name of a piece lists, in all its groups.
std::set<std::string> neighboursIn(const std::string& name) {
  std::set<std::string> listed;
  int depth = 0;
  for (std::size_t k = 0; k < name.size(); ++k) {
    if (name[k] == '(') {
      if (depth == 0 && k > 0 && name[k - 1] == ';') {
        listed.merge(groupAt(name, k));
      }
      ++depth;
    } else if (name[k] == ')') {
      --depth;
    }
  }
  return listed;
}

// The name of the face a piece, or a piece of a piece, is of.
std::string wholeOf(const std::string& name) {
  int depth = 0;
  for (std::size_t k = 0; k < name.size(); ++k) {
    if (name[k] == '(') {
      if (depth == 0 && k > 0 && name[k - 1] == ';') {
        return name.substr(0, k - 1);
      }
      ++depth;
    } else if (name[k] == ')') {
      --depth;
    }
  }
  return name;
}

// The face of a name, or what has become of the piece it named.
std::vector<std::uint32_t> faceOrLostPiece(const std::vector<std::string>& names, const std::string& name) {
  if (const auto exact = std::find(names.begin(), names.end(), name); exact != names.end()) {
    return {static_cast<std::uint32_t>(exact - names.begin()) + 1};
  }
  const auto group = lastGroup(name);
  if (!group) {
    return {};
  }
  const std::string parent = name.substr(0, *group - 1);
  std::set<std::string> wanted;
  for (const std::string& neighbour : groupAt(name, *group)) {
    if (std::any_of(names.begin(), names.end(), [&](const std::string& known) { return faceOrPiece(known, neighbour); })) {
      wanted.insert(neighbour);
    }
  }
  // With none of its own neighbours left, or when what it was cut from is
  // whole again, the piece has merged back into that. Otherwise it is looked for among all the pieces of
  // the face, whatever cuts made them: the cut it was named after need not be
  // the one that bounds it now.
  if (wanted.empty() || std::find(names.begin(), names.end(), parent) != names.end()) {
    return faceOrLostPiece(names, parent);
  }
  const std::string face = wholeOf(name);
  std::vector<std::uint32_t> found;
  for (std::size_t k = 0; k < names.size(); ++k) {
    if (!names[k].starts_with(face + ";(")) {
      continue;
    }
    const auto around = neighboursIn(names[k]);
    if (std::includes(around.begin(), around.end(), wanted.begin(), wanted.end())) {
      found.push_back(static_cast<std::uint32_t>(k) + 1);
    }
  }
  return found;
}

const char* kindWord(kernel::EntityKind kind) {
  switch (kind) {
    case kernel::EntityKind::Face:
      return "face";
    case kernel::EntityKind::Edge:
      return "edge";
    case kernel::EntityKind::Vertex:
      return "vertex";
  }
  return "entity";
}

std::optional<kernel::EntityKind> kindNamed(const std::string& word) {
  if (word == "face") {
    return kernel::EntityKind::Face;
  }
  if (word == "edge") {
    return kernel::EntityKind::Edge;
  }
  if (word == "vertex") {
    return kernel::EntityKind::Vertex;
  }
  return std::nullopt;
}

std::map<std::uint32_t, std::array<double, 2>> pointsOf(const sketch::Sketch& sketch) {
  std::map<std::uint32_t, std::array<double, 2>> points{{sketch::originPoint, {0.0, 0.0}}};
  for (const auto& entity : sketch.entities) {
    if (entity.type == "point") {
      points[entity.id] = {entity.x, entity.y};
    }
  }
  return points;
}

const sketch::Entity& entityOf(const SolvedSketch& solved, std::uint32_t id) {
  for (const auto& entity : solved.sketch.entities) {
    if (entity.id == id) {
      return entity;
    }
  }
  throw std::runtime_error("entity " + std::to_string(id) + " of the sketch no longer exists");
}

kernel::PlaneSpline planeSplineOf(const sketch::Sketch& sketch, const sketch::Entity& spline) {
  sketch::SplineShape shape = sketch::splineShape(sketch, spline);
  return {shape.degree, shape.periodic, std::move(shape.poles), std::move(shape.knots), std::move(shape.multiplicities)};
}

// A curve of a sketch in space, named after its id.
kernel::Curve sketchCurve(const SolvedSketch& solved, const sketch::Entity& entity) {
  const auto points = pointsOf(solved.sketch);
  const std::string name = std::to_string(entity.id);
  const auto at = [&](std::uint32_t id) {
    const auto found = points.find(id);
    if (found == points.end()) {
      throw std::runtime_error("point " + std::to_string(id) + " of the sketch no longer exists");
    }
    return found->second;
  };
  if (entity.type == "spline") {
    return kernel::Curve::planeSpline(solved.frame, planeSplineOf(solved.sketch, entity), name);
  }
  if (entity.type == "line") {
    return kernel::Curve::segment(lifted(solved.frame, at(entity.p1)[0], at(entity.p1)[1]),
                                  lifted(solved.frame, at(entity.p2)[0], at(entity.p2)[1]), name);
  }
  kernel::Frame frame = solved.frame;
  const auto centre = at(entity.center);
  frame.origin = lifted(solved.frame, centre[0], centre[1]);
  if (entity.type == "circle") {
    return kernel::Curve::arc(frame, entity.radius, 0.0, 360.0, name);
  }
  if (entity.type == "ellipse") {
    const double turn = entity.rotation * degree;
    const std::array<double, 2> u{std::cos(turn), std::sin(turn)};
    const Vec ahead = lifted(solved.frame, centre[0] + u[0], centre[1] + u[1]);
    frame.x = {ahead[0] - frame.origin[0], ahead[1] - frame.origin[1], ahead[2] - frame.origin[2]};
    if (entity.p1 == 0) {
      return kernel::Curve::ellipse(frame, entity.radius, entity.minorRadius, 0.0, 360.0, name);
    }
    const auto parameter = [&](const std::array<double, 2>& p) {
      const double dx = p[0] - centre[0];
      const double dy = p[1] - centre[1];
      return std::atan2((-u[1] * dx + u[0] * dy) / entity.minorRadius, (u[0] * dx + u[1] * dy) / entity.radius) / degree;
    };
    const double start = parameter(at(entity.p1));
    double end = parameter(at(entity.p2));
    if (end <= start + 1e-9) {
      end += 360.0;
    }
    return kernel::Curve::ellipse(frame, entity.radius, entity.minorRadius, start, end, name);
  }
  if (entity.type != "arc") {
    throw std::runtime_error("entity " + name + " of the sketch is not a curve");
  }
  const auto from = at(entity.p1);
  const auto to = at(entity.p2);
  const double start = std::atan2(from[1] - centre[1], from[0] - centre[0]) / degree;
  double end = std::atan2(to[1] - centre[1], to[0] - centre[0]) / degree;
  if (end <= start + 1e-9) {
    end += 360.0;
  }
  return kernel::Curve::arc(frame, std::hypot(from[0] - centre[0], from[1] - centre[1]), start, end, name);
}

// The point of a curve an `at` designates: of one edge its start, its end,
// its middle or its centre; of a chain its start or its end.
Vec pointOn(const kernel::Curve& curve, const Json& ref, const std::string& label) {
  const std::string at = ref.is_object() ? ref.value("at", "") : "";
  if (curve.edgeNames().size() == 1) {
    const auto edge = curve.edgeGeometry(1);
    const std::string which = at.empty() ? (edge.kind == kernel::EdgeGeometry::Kind::Circle ? "centre" : "middle") : at;
    if (which == "start") {
      return edge.start;
    }
    if (which == "end") {
      return edge.end;
    }
    if (which == "centre" && edge.kind == kernel::EdgeGeometry::Kind::Circle) {
      return edge.point;
    }
    if (which == "middle") {
      return curve.edgePlaceAt(1, edge.length / 2.0).point;
    }
    throw std::invalid_argument("a point of an edge is its start, its end, its middle, or the centre of a circular one");
  }
  const auto ends = curve.ends();
  if (ends && (at == "start" || at == "end")) {
    return (*ends)[at == "start" ? 0 : 1];
  }
  throw std::invalid_argument(label + ": of a curve made of several edges only the start and the end of an open chain are points; name one of its edges otherwise");
}

// The eight corners of a box: a datum that is not square to the axes is drawn around all of them.
void touch(Context& ctx, const std::array<Vec, 2>& box) {
  for (int corner = 0; corner < 8; ++corner) {
    ctx.touched.push_back({box[(corner & 1) != 0 ? 1 : 0][0], box[(corner & 2) != 0 ? 1 : 0][1], box[(corner & 4) != 0 ? 1 : 0][2]});
  }
}

std::vector<std::uint32_t> facesDesignatedHere(const kernel::Solid& solid, const std::string& name);

// The edge of that name or, when a face it runs along was cut in pieces since,
// every edge between what its faces designate now: the rule of faces cut in
// pieces carried to the edges between them. The ends of the name are not read then.
std::vector<std::uint32_t> edgesDesignated(const kernel::Solid& solid, const std::string& name) {
  if (const auto id = solid.edgeByName(name)) {
    return {*id};
  }
  constexpr std::size_t open = 4;
  if (!name.starts_with("edge(")) {
    return {};
  }
  std::vector<std::string> faces;
  for (const std::string& face : groupAt(name, open)) {
    faces.push_back(face);
  }
  if (faces.empty() || faces.size() > 2) {
    return {};
  }
  const auto known = solid.faceNames();
  std::vector<std::vector<std::uint32_t>> wanted;
  bool cut = false;
  for (const std::string& face : faces) {
    wanted.push_back(facesDesignatedHere(solid, face));
    if (wanted.back().empty()) {
      return {};
    }
    cut = cut || wanted.back().size() > 1 || known[wanted.back().front() - 1] != face;
  }
  if (!cut) {
    return {};
  }
  const auto in = [](std::uint32_t face, const std::vector<std::uint32_t>& among) { return std::find(among.begin(), among.end(), face) != among.end(); };
  std::vector<std::uint32_t> found;
  const auto count = static_cast<std::uint32_t>(solid.edgeNames().size());
  for (std::uint32_t edge = 1; edge <= count; ++edge) {
    const auto around = solid.neighbours(kernel::EntityKind::Edge, edge, kernel::EntityKind::Face);
    const bool between = wanted.size() == 2 ? around.size() == 2 && ((in(around[0], wanted[0]) && in(around[1], wanted[1])) ||
                                                                      (in(around[0], wanted[1]) && in(around[1], wanted[0])))
                                            : around.size() == 1 && in(around[0], wanted[0]);
    if (between) {
      found.push_back(edge);
    }
  }
  return found;
}

std::vector<std::uint32_t> designated(const kernel::Solid& solid, kernel::EntityKind kind, const std::string& name) {
  if (kind == kernel::EntityKind::Face) {
    return facesDesignatedHere(solid, name);
  }
  if (kind == kernel::EntityKind::Edge) {
    return edgesDesignated(solid, name);
  }
  const auto id = byName(solid, kind, name);
  return id ? std::vector<std::uint32_t>{*id} : std::vector<std::uint32_t>{};
}

std::string piecesListed(const kernel::Solid& solid, const std::vector<std::uint32_t>& ids, kernel::EntityKind kind = kernel::EntityKind::Face) {
  const auto names = kind == kernel::EntityKind::Face ? solid.faceNames() : solid.edgeNames();
  std::string listed;
  for (const std::uint32_t id : ids) {
    listed += (listed.empty() ? "" : ", ") + names[id - 1];
  }
  return listed;
}

std::vector<std::uint32_t> facesDesignatedHere(const kernel::Solid& solid, const std::string& name) { return facesDesignated(solid, name); }

}  // namespace

std::vector<std::uint32_t> facesDesignated(const kernel::Solid& solid, const std::string& name) {
  const auto names = solid.faceNames();
  if (const auto exact = std::find(names.begin(), names.end(), name); exact != names.end()) {
    return {static_cast<std::uint32_t>(exact - names.begin()) + 1};
  }
  std::vector<std::uint32_t> pieces;
  for (std::size_t k = 0; k < names.size(); ++k) {
    if (faceOrPiece(names[k], name)) {
      pieces.push_back(static_cast<std::uint32_t>(k) + 1);
    }
  }
  return pieces.empty() ? faceOrLostPiece(names, name) : pieces;
}

namespace {

// Every modeling operation reaches a body through `findBody`, `entities`, `earlyTarget`, `targetFor` or
// `workBody`: each of them refuses a facet body, so that no operation has to know of them.
void refuseFacet(const Body& body) {
  if (body.facet) {
    throw std::runtime_error("body " + body.name +
                             " is a facet body, a mesh of triangles: modeling operations do not apply to it (import it again with Convert to solid when closed)");
  }
}

// What a reference by name designates in the bodies: one edge or vertex, or
// the faces described under "Faces cut in pieces" in the protocol.
FacesOn entities(Context& ctx, const Json& ref, kernel::EntityKind kind, const std::string& what) {
  const auto name = ref.at("name").get<std::string>();
  std::vector<FacesOn> found;
  if (ref.contains("body")) {
    Body* body = findBody(ctx.state.bodies, bodyNameOf(ref["body"]));
    if (body == nullptr) {
      throw std::runtime_error("the body of " + what + " no longer exists");
    }
    if (auto ids = designated(body->solid, kind, name); !ids.empty()) {
      found.push_back({body, std::move(ids)});
    }
  } else {
    for (Body& body : ctx.state.bodies) {
      if (auto ids = designated(body.solid, kind, name); !ids.empty()) {
        found.push_back({&body, std::move(ids)});
      }
    }
  }
  if (found.empty()) {
    throw std::runtime_error(what + " no longer exists: " + name);
  }
  if (found.size() > 1) {
    throw std::runtime_error("more than one body has a " + std::string(kindWord(kind)) + " named " + name +
                             ": the reference must say which body");
  }
  refuseFacet(*found.front().body);
  for (const std::uint32_t id : found.front().ids) {
    touch(ctx, found.front().body->solid.bounds(kind, id));
  }
  return found.front();
}

}  // namespace

double Context::value(const Json& source, const std::string& label) {
  double result = 0.0;
  if (source.is_number()) {
    result = source.get<double>();
  } else if (source.is_string()) {
    result = expressions.evaluate(source.get<std::string>());
  } else {
    throw std::invalid_argument(label + " must be a number or a formula");
  }
  feature.info["values"][label] = result;
  return result;
}

double Context::num(const Json& holder, const char* key, const std::string& prefix) {
  if (!scalarKeys().contains(key)) {
    throw std::logic_error(std::string(key) + " is not declared as a numeric parameter");
  }
  if (!holder.is_object() || !holder.contains(key)) {
    throw std::invalid_argument("the parameter " + prefix + key + " is missing");
  }
  return value(holder[key], prefix + key);
}

double Context::numOr(const Json& holder, const char* key, double fallback, const std::string& prefix) {
  if (holder.is_object() && holder.contains(key)) {
    return num(holder, key, prefix);
  }
  feature.info["values"][prefix + key] = fallback;
  return fallback;
}

Vec Context::vec(const Json& source, const std::string& label) {
  if (!source.is_array() || source.size() != 3) {
    throw std::invalid_argument(label + " must be three numbers");
  }
  Vec result{};
  for (std::size_t k = 0; k < 3; ++k) {
    result[k] = value(source[k], label + "." + std::to_string(k));
  }
  return result;
}

FacesOn Context::faces(const Json& ref, const std::string& what) { return entities(*this, ref, kernel::EntityKind::Face, what); }

EntityOn Context::entity(const Json& ref, kernel::EntityKind kind, const std::string& what) {
  const FacesOn found = entities(*this, ref, kind, what);
  if (found.ids.size() > 1) {
    throw std::runtime_error(what + " is now in " + std::to_string(found.ids.size()) + " pieces, and one " + kindWord(kind) +
                             " is needed here: choose among " + piecesListed(found.body->solid, found.ids, kind));
  }
  return {found.body, found.ids.front()};
}

EntityOn Context::surface(const Json& ref, const std::string& what, const std::optional<Vec>& near) {
  const FacesOn found = faces(ref, what);
  std::uint32_t chosen = found.ids.front();
  if (near && found.ids.size() > 1) {
    double least = std::numeric_limits<double>::max();
    for (const std::uint32_t id : found.ids) {
      const double away = length(minus(found.body->solid.nearestOnFace(id, *near).point, *near));
      if (away < least - 1e-9) {
        least = away;
        chosen = id;
      }
    }
  }
  return {found.body, chosen};
}

const SolvedSketch& Context::sketchOf(std::uint32_t id) const {
  const auto found = state.sketches.find(id);
  if (found == state.sketches.end()) {
    throw std::runtime_error("its sketch is missing or suppressed");
  }
  return found->second;
}

const kernel::Curve& Context::curveOf(std::uint32_t id, const std::string& what) const {
  const auto found = state.curves.find(id);
  if (found == state.curves.end()) {
    throw std::runtime_error(what + " is missing or suppressed: it was the curve of feature " + std::to_string(id));
  }
  return found->second;
}

Vec lifted(const kernel::Frame& frame, double x, double y) {
  return plus(frame.origin, plus(scaled(frame.x, x), scaled(frame.y, y)));
}

bool Context::designatesCurve(const Json& ref) const {
  if (!ref.is_object()) {
    return false;
  }
  const auto type = ref.value("type", "");
  if (type == "curve" || type == "edge") {
    return true;
  }
  if (type == "feature" && ref.contains("id") && ref["id"].is_number_integer()) {
    return state.curves.contains(ref["id"].get<std::uint32_t>());
  }
  if (type == "sketch") {
    if (!ref.contains("entity")) {
      return true;
    }
    const auto found = state.sketches.find(ref.at("sketch").get<std::uint32_t>());
    if (found == state.sketches.end()) {
      return false;
    }
    const auto id = ref["entity"].get<std::uint32_t>();
    return std::any_of(found->second.sketch.entities.begin(), found->second.sketch.entities.end(),
                       [&](const sketch::Entity& entity) { return entity.id == id && entity.type != "point"; });
  }
  return false;
}

namespace {

std::vector<sketch::Entity> freePoints(const sketch::Sketch& sketch);

bool isRule(const Json& item) { return item.is_object() && item.value("type", "") == "rule"; }

// What a rule resolved to at this replay, for the interface to count and highlight.
void noteRule(Context& ctx, const std::string& param, const Json& rule, Json resolved) {
  const std::size_t count = resolved.size();
  ctx.feature.info["rules"].push_back({{"param", param}, {"rule", rule.at("rule")}, {"count", count}, {"resolved", std::move(resolved)}});
}

[[noreturn]] void selectsNothing(const Json& rule, const std::string& param, const std::string& why) {
  throw std::runtime_error("the rule " + rule.at("rule").get<std::string>() + " of " + param + " selects nothing: " + why);
}

// Whether a face is named after a feature: made by it, or a piece of a face it made.
bool madeBy(const std::string& name, std::uint32_t feature) {
  std::size_t word = 0;
  while (word < name.size() && std::isalpha(static_cast<unsigned char>(name[word])) != 0) {
    ++word;
  }
  const std::string tag = ":" + std::to_string(feature);
  if (word == 0 || name.compare(word, tag.size(), tag) != 0) {
    return false;
  }
  const std::size_t after = word + tag.size();
  return after == name.size() || name[after] == ':' || name[after] == ';' || name[after] == '#';
}

// The name a rule gives under a key, as a name or as a reference by name, and the body that reference says.
std::string seedOf(const Json& rule, const char* key, std::optional<std::string>& body) {
  if (!rule.contains(key)) {
    throw std::invalid_argument("the rule " + rule.at("rule").get<std::string>() + " needs \"" + key + "\"");
  }
  const Json& seed = rule[key];
  if (seed.is_string()) {
    return seed.get<std::string>();
  }
  if (seed.contains("body")) {
    body = bodyNameOf(seed["body"]);
  }
  return seed.at("name").get<std::string>();
}

// Face Finder: the faces related to the seeds on the body that has them. Finding none is no
// refusal: the seeds are in the list beside the rule, and a relation lost by an edit upstream
// leaves them alone.
std::vector<std::string> relatedRuled(Context& ctx, const Json& rule, const std::string& param, const std::optional<std::string>& only) {
  std::vector<std::string> seeds;
  for (const Json& seed : rule.at("seeds")) {
    seeds.push_back(seed.is_string() ? seed.get<std::string>() : seed.at("name").get<std::string>());
  }
  const auto relations = rule.at("relations").get<std::vector<std::string>>();
  const FinderOptions options = finderOptionsOf(rule);
  for (const Body& body : ctx.state.bodies) {
    if (only && body.name != *only) {
      continue;
    }
    std::vector<std::uint32_t> ids;
    for (const std::string& seed : seeds) {
      const auto found = facesDesignated(body.solid, seed);
      ids.insert(ids.end(), found.begin(), found.end());
    }
    if (ids.empty()) {
      continue;
    }
    std::set<std::uint32_t> related;
    for (const auto& found : relatedFaces(body.solid, ids, relations, options)) {
      related.insert(found.begin(), found.end());
    }
    const auto faceNames = body.solid.faceNames();
    std::vector<std::string> names;
    names.reserve(related.size());
    for (const std::uint32_t id : related) {
      names.push_back(faceNames[id - 1]);
    }
    noteRule(ctx, param, rule, names);
    return names;
  }
  selectsNothing(rule, param, "the faces it starts from no longer exist");
}

// The names of the faces or of the edges a rule selects in the bodies as they are now.
std::vector<std::string> ruled(Context& ctx, const Json& rule, kernel::EntityKind kind, const std::string& param, const Json& params) {
  using kernel::EntityKind;
  const auto which = rule.at("rule").get<std::string>();
  std::optional<std::string> only;
  if (params.is_object() && params.contains("body")) {
    only = bodyNameOf(params["body"]);
  }
  if (rule.contains("body")) {
    only = bodyNameOf(rule["body"]);
  }
  const bool faces = kind == EntityKind::Face;
  if (which == "relatedFaces") {
    if (!faces) {
      throw std::invalid_argument("relatedFaces is a rule of faces");
    }
    return relatedRuled(ctx, rule, param, only);
  }
  const char* seedKey = which == "faceEdges" ? "face" : which == "vertexEdges" ? "vertex" : "seed";
  const bool seeded = which == "tangentFaces" || which == "adjacentFaces" || which == "regionFaces" || which == "tangentEdges" ||
                      which == "faceEdges" || which == "vertexEdges";
  const std::string seed = seeded ? seedOf(rule, seedKey, only) : "";
  const std::uint32_t feature = which == "featureFaces" || which == "featureEdges" ? rule.at("feature").get<std::uint32_t>() : 0;
  std::vector<std::string> boundary;
  if (which == "regionFaces") {
    for (const Json& face : rule.value("boundary", Json::array())) {
      boundary.push_back(face.is_string() ? face.get<std::string>() : face.at("name").get<std::string>());
    }
  }
  std::vector<std::string> names;
  bool seedSeen = !seeded;
  for (const Body& body : ctx.state.bodies) {
    if (only && body.name != *only) {
      continue;
    }
    const kernel::Solid& solid = body.solid;
    const auto faceNames = solid.faceNames();
    std::set<std::uint32_t> ids;
    // An edge with one face on both its sides is the seam of that face, or a pole: nothing to blend or to sweep.
    const auto realEdge = [&](std::uint32_t edge) { return solid.neighbours(EntityKind::Edge, edge, EntityKind::Face).size() >= 2; };
    if (faces) {
      const auto seeds = seeded ? facesDesignated(solid, seed) : std::vector<std::uint32_t>{};
      seedSeen = seedSeen || !seeds.empty();
      if (which == "tangentFaces") {
        for (const std::uint32_t id : seeds) {
          const auto reached = solid.tangentFaces(id);
          ids.insert(reached.begin(), reached.end());
        }
      } else if (which == "adjacentFaces") {
        for (const std::uint32_t id : seeds) {
          const auto around = solid.neighbours(EntityKind::Face, id, EntityKind::Face);
          ids.insert(around.begin(), around.end());
        }
        for (const std::uint32_t id : seeds) {
          ids.erase(id);
        }
      } else if (which == "regionFaces") {
        std::set<std::uint32_t> walls;
        for (const std::string& name : boundary) {
          const auto found = facesDesignated(solid, name);
          walls.insert(found.begin(), found.end());
        }
        std::vector<std::uint32_t> pending(seeds.begin(), seeds.end());
        while (!pending.empty()) {
          const std::uint32_t id = pending.back();
          pending.pop_back();
          if (walls.contains(id) || !ids.insert(id).second) {
            continue;
          }
          const auto around = solid.neighbours(EntityKind::Face, id, EntityKind::Face);
          pending.insert(pending.end(), around.begin(), around.end());
        }
      } else if (which == "featureFaces" || which == "bodyFaces") {
        for (std::uint32_t id = 1; id <= faceNames.size(); ++id) {
          if (which == "bodyFaces" || madeBy(faceNames[id - 1], feature)) {
            ids.insert(id);
          }
        }
      } else {
        throw std::invalid_argument("unknown rule of faces: " + which + " (tangentFaces, adjacentFaces, regionFaces, featureFaces, bodyFaces, relatedFaces)");
      }
      for (const std::uint32_t id : ids) {
        names.push_back(faceNames[id - 1]);
      }
      continue;
    }
    const auto edgeNames = solid.edgeNames();
    if (which == "tangentEdges") {
      if (const auto id = solid.edgeByName(seed)) {
        seedSeen = true;
        const auto chain = solid.tangentChain(std::array{*id});
        ids.insert(chain.begin(), chain.end());
      }
    } else if (which == "faceEdges") {
      for (const std::uint32_t face : facesDesignated(solid, seed)) {
        seedSeen = true;
        for (const std::uint32_t edge : solid.neighbours(EntityKind::Face, face, EntityKind::Edge)) {
          if (realEdge(edge)) {
            ids.insert(edge);
          }
        }
      }
    } else if (which == "vertexEdges") {
      if (const auto id = solid.vertexByName(seed)) {
        seedSeen = true;
        for (const std::uint32_t edge : solid.neighbours(EntityKind::Vertex, *id, EntityKind::Edge)) {
          if (realEdge(edge)) {
            ids.insert(edge);
          }
        }
      }
    } else if (which == "featureEdges" || which == "bodyEdges") {
      for (std::uint32_t edge = 1; edge <= edgeNames.size(); ++edge) {
        const auto sides = solid.neighbours(EntityKind::Edge, edge, EntityKind::Face);
        const bool owned = which == "bodyEdges" || std::any_of(sides.begin(), sides.end(), [&](std::uint32_t face) {
                             return madeBy(faceNames[face - 1], feature);
                           });
        if (owned && sides.size() >= 2) {
          ids.insert(edge);
        }
      }
    } else {
      throw std::invalid_argument("unknown rule of edges: " + which + " (tangentEdges, faceEdges, vertexEdges, featureEdges, bodyEdges)");
    }
    for (const std::uint32_t id : ids) {
      names.push_back(edgeNames[id - 1]);
    }
  }
  if (!seedSeen) {
    selectsNothing(rule, param, "what it starts from no longer exists: " + seed);
  }
  if (names.empty()) {
    selectsNothing(rule, param, feature != 0 ? "feature " + std::to_string(feature) + " has left nothing of that kind on the bodies"
                                             : "there is nothing of that kind there");
  }
  noteRule(ctx, param, rule, names);
  return names;
}

// A list of faces or of edges: names, references by name, and rules, which
// are resolved now. See "Selection rules" in the protocol.
std::vector<std::string> selected(Context& ctx, const Json& list, kernel::EntityKind kind, const std::string& param, const Json& params) {
  std::vector<std::string> names;
  const auto add = [&](const std::string& name) {
    if (std::find(names.begin(), names.end(), name) == names.end()) {
      names.push_back(name);
    }
  };
  const Json items = list.is_array() ? list : Json::array({list});
  for (const Json& item : items) {
    if (item.is_string()) {
      add(item.get<std::string>());
    } else if (isRule(item)) {
      for (const std::string& name : ruled(ctx, item, kind, param, params)) {
        add(name);
      }
    } else if (item.is_object() && item.contains("name")) {
      add(item["name"].get<std::string>());
    } else {
      throw std::invalid_argument(param + " holds names, references by name and rules");
    }
  }
  return names;
}

// The curves a rule selects, as one curve.
Wire ruledWire(Context& ctx, const Json& rule, const std::string& what) {
  const auto which = rule.at("rule").get<std::string>();
  const auto noted = [&](Wire wire) {
    noteRule(ctx, what, rule, wire.curve.edgeNames());
    return wire;
  };
  if (which == "featureCurves") {
    const auto id = rule.at("feature").get<std::uint32_t>();
    return noted(ctx.wire(ctx.state.sketches.contains(id) ? Json{{"type", "sketch"}, {"sketch", id}} : Json{{"type", "curve"}, {"id", id}}, what));
  }
  if (which == "faceEdges") {
    const Json& face = rule.at("face");
    const auto on = ctx.entity(face.is_string() ? Json{{"type", "face"}, {"name", face}} : face, kernel::EntityKind::Face, what);
    return noted({kernel::Curve::boundaryOf(on.body->solid, on.id), "", 0});
  }
  if (which == "bodyEdges") {
    Body* body = findBody(ctx.state.bodies, bodyNameOf(rule.at("body")));
    if (body == nullptr) {
      selectsNothing(rule, what, "its body no longer exists");
    }
    std::vector<std::uint32_t> edges;
    for (std::uint32_t edge = 1; edge <= body->solid.edgeNames().size(); ++edge) {
      // A sheet has edges with one face: its border. Seams and poles have one face twice, or no length.
      if (body->solid.edgeLength(edge) > 1e-9 &&
          (body->solid.sheet() || body->solid.neighbours(kernel::EntityKind::Edge, edge, kernel::EntityKind::Face).size() >= 2)) {
        edges.push_back(edge);
      }
    }
    if (edges.empty()) {
      selectsNothing(rule, what, "the body has no edge");
    }
    return noted({kernel::Curve::ofEdges(body->solid, edges), "", 0});
  }
  if (which != "connectedCurves" && which != "tangentCurves") {
    throw std::invalid_argument("unknown rule of curves: " + which + " (featureCurves, connectedCurves, tangentCurves, faceEdges, bodyEdges)");
  }
  const bool tangent = which == "tangentCurves";
  const Json& seed = rule.at("seed");
  const auto type = seed.at("type").get<std::string>();
  if (type == "edge" && !seed.contains("curve")) {
    if (!tangent) {
      throw std::invalid_argument("connected curves start from a curve of a sketch or of a curve feature: from an edge of a body, use tangentCurves, faceEdges or bodyEdges");
    }
    const auto on = ctx.entity(seed, kernel::EntityKind::Edge, what);
    const auto chain = on.body->solid.tangentChain(std::array{on.id});
    return noted({kernel::Curve::ofEdges(on.body->solid, chain), "", 0});
  }
  if (type == "sketch") {
    // The chain is taken in the whole of the sketch.
    const Wire whole = ctx.wire({{"type", "sketch"}, {"sketch", seed.at("sketch")}}, what);
    const std::string name = std::to_string(seed.at("entity").get<std::uint32_t>());
    const auto edge = whole.curve.edgeByName(name);
    if (!edge) {
      selectsNothing(rule, what, "the curve it starts from no longer exists: " + name);
    }
    return noted({whole.curve.only(whole.curve.chainThrough(*edge, tangent)), whole.prefix, whole.entity});
  }
  // From a curve in space, the chain runs through every curve in space built
  // before, as Tangent Curves and Connected Curves: a curve added
  // upstream that meets the chain joins it at the next replay.
  const auto seedId = (seed.contains("curve") ? seed["curve"] : seed.at("id")).get<std::uint32_t>();
  const std::string name = seed.contains("edge") ? seed["edge"].get<std::string>() : seed.at("name").get<std::string>();
  const Wire start = ctx.wire({{"type", "curve"}, {"id", seedId}}, what);
  const auto edge = start.curve.edgeByName(name);
  if (!edge) {
    selectsNothing(rule, what, "the curve it starts from no longer exists: " + name);
  }
  std::vector<kernel::Curve> parts;
  std::vector<std::uint32_t> ids;
  std::size_t seedRank = 0;
  for (const auto& [id, curve] : ctx.state.curves) {
    seedRank = id == seedId ? parts.size() : seedRank;
    parts.push_back(curve);
    ids.push_back(id);
  }
  std::vector<std::vector<std::uint32_t>> edgesOf(parts.size());
  for (const auto& [rank, id] : kernel::Curve::chainAcross(parts, seedRank, *edge, tangent)) {
    edgesOf[rank].push_back(id);
  }
  std::vector<kernel::Curve> pieces;
  std::vector<std::string> prefixes;
  Json features = Json::array();
  for (std::size_t rank = 0; rank < parts.size(); ++rank) {
    if (!edgesOf[rank].empty()) {
      pieces.push_back(parts[rank].only(edgesOf[rank]));
      prefixes.push_back("curve:" + std::to_string(ids[rank]) + ":");
      features.push_back(ids[rank]);
    }
  }
  Wire chain = pieces.size() == 1 ? Wire{pieces.front(), prefixes.front(), seedId}
                                  : Wire{kernel::Curve::joined(pieces, prefixes), "", features.front().get<std::uint32_t>()};
  noteRule(ctx, what, rule, chain.curve.edgeNames());
  // The curves the chain went through are parents of the feature.
  ctx.feature.info["rules"].back()["features"] = std::move(features);
  return chain;
}

}  // namespace

std::vector<Spot> Context::spots(const Json& refs, const std::string& param) {
  std::vector<Spot> found;
  const auto ofSketch = [&](std::uint32_t id) {
    const SolvedSketch& solved = sketchOf(id);
    for (const sketch::Entity& free : freePoints(solved.sketch)) {
      found.push_back({std::to_string(free.id), lifted(solved.frame, free.x, free.y), id});
    }
  };
  // Three numbers or formulas are one point, not three references.
  const Json items = refs.is_array() && !(refs.size() == 3 && (refs[0].is_number() || refs[0].is_string())) ? refs : Json::array({refs});
  std::size_t rank = 0;
  for (const Json& item : items) {
    const std::string label = param + "." + std::to_string(rank++);
    if (!isRule(item)) {
      if (item.is_object() && item.value("type", "") == "sketch" && item.contains("entity") && !item.contains("at")) {
        found.push_back({std::to_string(item["entity"].get<std::uint32_t>()), point(item, label), item.at("sketch").get<std::uint32_t>()});
      } else if (item.is_object() && item.value("type", "") == "feature" && state.points.contains(item.at("id").get<std::uint32_t>())) {
        found.push_back({"f" + std::to_string(item["id"].get<std::uint32_t>()), point(item, label), 0});
      } else {
        // The key stored for the point when the feature was entered; its rank in documents written before keys were stored.
        const Json* keys = param == "points" && feature.params.contains("pointKeys") ? &feature.params["pointKeys"] : nullptr;
        const bool stored = keys != nullptr && keys->is_object() && keys->contains("keys") && (*keys)["keys"].is_array() &&
                            (*keys)["keys"].size() == items.size() && (*keys)["keys"][rank - 1].is_number_integer();
        const std::string key = "p" + std::to_string(stored ? (*keys)["keys"][rank - 1].get<std::size_t>() : rank);
        if (item.is_object() && item.value("type", "") == "point" && item.contains("face")) {
          const auto foot = placedOnFace(item, "point " + std::to_string(rank));
          found.push_back({key, foot.point, 0, foot.normal});
        } else {
          found.push_back({key, point(item, label), 0});
        }
      }
      continue;
    }
    const std::size_t before = found.size();
    const auto which = item.at("rule").get<std::string>();
    if (which == "sketchPoints") {
      ofSketch(item.at("sketch").get<std::uint32_t>());
    } else if (which == "featurePoints") {
      const auto id = item.at("feature").get<std::uint32_t>();
      if (state.sketches.contains(id)) {
        ofSketch(id);
      } else if (const auto one = state.points.find(id); one != state.points.end()) {
        found.push_back({"f" + std::to_string(id), one->second, 0});
      } else if (const auto curve = state.curves.find(id); curve != state.curves.end()) {
        for (std::uint32_t vertex = 1; vertex <= curve->second.vertexNames().size(); ++vertex) {
          found.push_back({"f" + std::to_string(id) + "." + std::to_string(vertex), curve->second.vertexPoint(vertex), 0});
        }
      } else {
        selectsNothing(item, param, "feature " + std::to_string(id) + " is missing or suppressed, or has no point");
      }
    } else {
      throw std::invalid_argument("unknown rule of points: " + which + " (sketchPoints, featurePoints)");
    }
    if (found.size() == before) {
      selectsNothing(item, param, "there is no free point there");
    }
    Json places = Json::array();
    for (std::size_t k = before; k < found.size(); ++k) {
      places.push_back(found[k].at);
      touched.push_back(found[k].at);
    }
    noteRule(*this, param, item, std::move(places));
  }
  // The points of one sketch have plain keys, those of any other say their
  // sketch. Which sketch is the plain one is stored when the feature is
  // entered, so that adding a second sketch renames nothing; documents written
  // before that have plain keys for one sketch and none for several.
  std::set<std::uint32_t> sketches;
  for (const Spot& spot : found) {
    sketches.insert(spot.sketch);
  }
  const bool stored = param == "points" && feature.params.contains("keySketch") && feature.params["keySketch"].is_number_integer();
  const std::uint32_t plain = stored ? feature.params["keySketch"].get<std::uint32_t>() : sketches.size() != 1 ? 0 : *sketches.begin();
  for (Spot& spot : found) {
    if (spot.sketch != 0 && spot.sketch != plain) {
      spot.key.insert(0, "s" + std::to_string(spot.sketch) + ".");
    }
  }
  std::vector<Spot> unique;
  for (Spot& spot : found) {
    // A point given twice, by a rule and by itself or by its place, is one point: the first way of giving it names it.
    const bool known = std::any_of(unique.begin(), unique.end(), [&](const Spot& other) {
      return other.key == spot.key || (param == "points" && length(minus(other.at, spot.at)) < 1e-7);
    });
    if (!known) {
      unique.push_back(std::move(spot));
    }
  }
  return unique;
}

Wire Context::wire(const Json& ref, const std::string& what) {
  const auto type = ref.at("type").get<std::string>();
  if (type == "rule") {
    return ruledWire(*this, ref, what);
  }
  const auto edgeOf = [&](std::uint32_t id, const std::string& name) {
    const kernel::Curve& whole = curveOf(id, what);
    const auto edge = whole.edgeByName(name);
    if (!edge) {
      throw std::runtime_error(what + " no longer exists: the edge " + name + " of curve " + std::to_string(id));
    }
    return Wire{whole.only(std::array{*edge}), "curve:" + std::to_string(id) + ":", id};
  };
  const auto resolved = [&]() -> Wire {
    if (type == "curve" || type == "feature") {
      const auto id = ref.at("id").get<std::uint32_t>();
      if (ref.contains("edge")) {
        return edgeOf(id, ref["edge"].get<std::string>());
      }
      return {curveOf(id, what), "curve:" + std::to_string(id) + ":", id};
    }
    if (type == "edge" && ref.contains("curve")) {
      return edgeOf(ref["curve"].get<std::uint32_t>(), ref.at("name").get<std::string>());
    }
    if (type == "edge") {
      const auto on = entity(ref, kernel::EntityKind::Edge, what);
      return {kernel::Curve::ofEdges(on.body->solid, std::array{on.id}), "", 0};
    }
    if (type != "sketch") {
      throw std::invalid_argument(what + " must be a curve, an edge or a curve of a sketch, not a " + type);
    }
    const auto id = ref.at("sketch").get<std::uint32_t>();
    const SolvedSketch& solved = sketchOf(id);
    const std::string prefix = "sketch:" + std::to_string(id) + ":";
    if (ref.contains("entity")) {
      const auto entityId = ref["entity"].get<std::uint32_t>();
      return {sketchCurve(solved, entityOf(solved, entityId)), prefix, entityId};
    }
    std::vector<kernel::Curve> parts;
    for (const auto& one : solved.sketch.entities) {
      if (!one.construction && one.type != "point") {
        parts.push_back(sketchCurve(solved, one));
      }
    }
    if (parts.empty()) {
      throw std::runtime_error(what + ": the sketch has no curve");
    }
    return {kernel::Curve::joined(parts, {}), prefix, id};
  }();
  touch(*this, resolved.curve.bounds());
  return resolved;
}

Wire Context::wires(const Json& refs, const std::string& what) {
  if (refs.is_object()) {
    Wire one = wire(refs, what);
    return {kernel::Curve::joined(std::array{one.curve}, std::array{one.prefix}), "", one.entity};
  }
  if (!refs.is_array() || refs.empty()) {
    throw std::invalid_argument(what + ": at least one curve is needed");
  }
  std::vector<kernel::Curve> parts;
  std::vector<std::string> prefixes;
  std::uint32_t entity = 0;
  for (const Json& ref : refs) {
    Wire one = wire(ref, what);
    entity = parts.empty() ? one.entity : std::min(entity, one.entity);
    parts.push_back(std::move(one.curve));
    prefixes.push_back(std::move(one.prefix));
  }
  return {kernel::Curve::joined(parts, prefixes), "", entity};
}

Along Context::along(const Wire& wire, const Json& params, const std::string& what) {
  if (wire.curve.edgeNames().size() != 1) {
    throw std::invalid_argument(what + " is made of several edges: a place along it is given on one of them");
  }
  const double whole = wire.curve.edgeGeometry(1).length;
  const Json location = params.value("location", Json{{"type", "percent"}, {"value", 50.0}});
  const auto measure = location.value("type", "arcLength");
  const double given = num(location, "value", "location.");
  const bool fromEnd = params.value("fromEnd", false);
  if (measure == "parameter") {
    return {1, wire.curve.edgePlaceAtParameter(1, (fromEnd ? 100.0 - given : given) / 100.0)};
  }
  if (measure != "arcLength" && measure != "percent") {
    throw std::invalid_argument("a place along a curve is an arcLength or a percent of its length, or a parameter in percent of its range");
  }
  const double length = measure == "percent" ? whole * given / 100.0 : given;
  if (length < -1e-9 || length > whole + 1e-9) {
    throw std::runtime_error("the place asked for is off the curve, which is " + std::to_string(whole) + " long");
  }
  return {1, wire.curve.edgePlaceAt(1, fromEnd ? whole - length : length)};
}

kernel::Frame Context::plane(const Json& ref, const std::string& what) {
  if (isEmbedded(ref)) {
    return withEmbedded(*this, ref, "plane", what, [&](const Json& standIn) { return plane(standIn, what); });
  }
  const auto type = ref.at("type").get<std::string>();
  kernel::Frame frame;
  if (type == "datum") {
    frame = datumFrame(ref.at("name").get<std::string>());
  } else if (type == "frame") {
    frame = frameFromJson(ref.at("frame"));
  } else if (type == "face") {
    // The pieces of a face lie in one plane: any of them gives it.
    const auto on = surface(ref, what);
    const auto planar = on.body->solid.planarFaceFrame(on.id);
    if (!planar) {
      throw std::runtime_error(what + " is no longer planar: " + ref.at("name").get<std::string>());
    }
    frame = *planar;
  } else if (type == "feature" || type == "curve") {
    const auto id = ref.at("id").get<std::uint32_t>();
    if (const auto found = state.planes.find(id); found != state.planes.end() && type == "feature") {
      frame = found->second;
    } else if (const auto system = state.systems.find(id); system != state.systems.end() && type == "feature") {
      frame = systemPlane(system->second, ref.value("plane", "XY"));
    } else if (const auto curve = state.curves.find(id); curve != state.curves.end()) {
      const auto planar = curve->second.plane();
      if (!planar) {
        throw std::runtime_error(what + " is a curve that does not lie in one plane, or a straight line, which lies in many");
      }
      touch(*this, curve->second.bounds());
      frame = *planar;
    } else {
      throw std::runtime_error("the datum plane it refers to is missing or suppressed");
    }
  } else {
    throw std::invalid_argument("unknown kind of plane: " + type);
  }
  if (ref.value("reverse", false)) {
    frame = kernel::planeFrame(frame.origin, scaled(frame.normal, -1.0));
  }
  return frame;
}

kernel::Axis Context::axis(const Json& ref, const std::string& what) {
  if (ref.is_array()) {
    return {{0.0, 0.0, 0.0}, unit(vec(ref, what), what.c_str())};
  }
  if (isEmbedded(ref)) {
    return withEmbedded(*this, ref, "axis", what, [&](const Json& standIn) { return axis(standIn, what); });
  }
  const auto type = ref.at("type").get<std::string>();
  kernel::Axis result;
  const auto ofCurve = [&](const kernel::Curve& curve) {
    if (curve.edgeNames().size() != 1) {
      throw std::runtime_error(what + " is a curve made of several edges: name the one that gives the direction");
    }
    const auto edge = curve.edgeGeometry(1);
    if (edge.kind == kernel::EdgeGeometry::Kind::Other) {
      const auto start = curve.edgePlaceAt(1, 0.0);
      return kernel::Axis{start.point, unit(start.tangent, what.c_str())};
    }
    return kernel::Axis{edge.point, edge.direction};
  };
  if (type == "datum") {
    const auto name = ref.at("name").get<std::string>();
    if (name != "X" && name != "Y" && name != "Z") {
      throw std::invalid_argument("unknown datum axis: " + name);
    }
    result.direction = {name == "X" ? 1.0 : 0.0, name == "Y" ? 1.0 : 0.0, name == "Z" ? 1.0 : 0.0};
  } else if (type == "curve" || (type == "edge" && ref.contains("curve"))) {
    result = ofCurve(wire(ref, what).curve);
  } else if (type == "edge") {
    const auto on = entity(ref, kernel::EntityKind::Edge, what);
    const auto edge = on.body->solid.edgeGeometry(on.id);
    if (edge.kind == kernel::EdgeGeometry::Kind::Other) {
      throw std::runtime_error(what + " is neither straight nor circular");
    }
    result = {edge.point, edge.direction};
  } else if (type == "face") {
    const auto on = surface(ref, what);
    const auto face = on.body->solid.faceGeometry(on.id);
    if (face.kind != kernel::FaceGeometry::Kind::Plane && face.kind != kernel::FaceGeometry::Kind::Cylinder &&
        face.kind != kernel::FaceGeometry::Kind::Cone) {
      throw std::runtime_error(what + " has neither a normal nor an axis");
    }
    result = {face.point, face.direction};
  } else if (type == "feature") {
    const auto id = ref.at("id").get<std::uint32_t>();
    if (const auto found = state.axes.find(id); found != state.axes.end()) {
      result = found->second;
    } else if (const auto system = state.systems.find(id); system != state.systems.end()) {
      const auto name = ref.value("axis", "Z");
      result = {system->second.origin,
                name == "X" ? system->second.x : name == "Y" ? system->second.y : system->second.normal};
    } else if (const auto plane = state.planes.find(id); plane != state.planes.end()) {
      result = {plane->second.origin, plane->second.normal};
    } else if (state.curves.contains(id)) {
      result = ofCurve(wire(ref, what).curve);
    } else {
      throw std::runtime_error("the datum axis it refers to is missing or suppressed");
    }
  } else if (type == "sketch") {
    const SolvedSketch& solved = sketchOf(ref.at("sketch").get<std::uint32_t>());
    const auto entity = ref.at("entity").get<std::uint32_t>();
    if (entity == sketch::xAxisLine || entity == sketch::yAxisLine) {
      result = {solved.frame.origin, entity == sketch::xAxisLine ? solved.frame.x : solved.frame.y};
    } else {
      const auto& line = entityOf(solved, entity);
      if (line.type != "line") {
        throw std::runtime_error(what + " is not a line of the sketch");
      }
      const auto points = pointsOf(solved.sketch);
      const Vec from = lifted(solved.frame, points.at(line.p1)[0], points.at(line.p1)[1]);
      const Vec to = lifted(solved.frame, points.at(line.p2)[0], points.at(line.p2)[1]);
      result = {from, unit(minus(to, from), what.c_str())};
    }
  } else if (type == "vector") {
    result.point = ref.contains("point") ? point(ref["point"], what + ".point") : Vec{0.0, 0.0, 0.0};
    result.direction = unit(vec(ref.at("direction"), what + ".direction"), what.c_str());
  } else if (type == "expression") {
    result.point = ref.contains("point") ? point(ref["point"], what + ".point") : Vec{0.0, 0.0, 0.0};
    result.direction = unit(expressions.tripleOf(ref.at("expression").get<std::string>(), "vector"), what.c_str());
  } else if (type == "twoPoints") {
    const Json& ends = ref.at("points");
    if (!ends.is_array() || ends.size() != 2) {
      throw std::invalid_argument(what + ": two points are needed");
    }
    result.point = point(ends[0], what + ".points.0");
    const Vec to = point(ends[1], what + ".points.1");
    if (length(minus(to, result.point)) < 1e-9) {
      throw std::runtime_error(what + ": the two points are the same, they give no direction");
    }
    result.direction = unit(minus(to, result.point), what.c_str());
  } else {
    throw std::invalid_argument("unknown kind of axis: " + type);
  }
  if (ref.value("reverse", false)) {
    result.direction = scaled(result.direction, -1.0);
  }
  touched.push_back(result.point);
  return result;
}

kernel::Solid::NearestFace Context::placedOnFace(const Json& ref, const std::string& label) {
  const Vec at = vec(ref.at("at"), label);
  const EntityOn on = surface(ref.at("face"), "the face " + label + " was placed on", at);
  const auto foot = on.body->solid.nearestOnFace(on.id, at);
  // Moved along its normal, the face carries the point with it; a foot beside the point means the
  // face no longer spans it, and drilling the nearest face instead would make another shape.
  const Vec off = minus(at, foot.point);
  const Vec across = minus(off, scaled(foot.normal, dot(off, foot.normal)));
  if (length(across) > 1e-4) {
    throw std::runtime_error(label + " is off the face it was placed on: the face no longer reaches it");
  }
  return foot;
}

Vec Context::point(const Json& ref, const std::string& label) {
  if (isEmbedded(ref)) {
    return withEmbedded(*this, ref, "point", label, [&](const Json& standIn) { return point(standIn, label); });
  }
  const auto resolved = [&]() -> Vec {
    if (ref.is_array()) {
      return vec(ref, label);
    }
    const auto type = ref.at("type").get<std::string>();
    if (type == "point") {
      if (ref.contains("face")) {
        return placedOnFace(ref, label).point;
      }
      const Vec at = vec(ref.at("at"), label);
      if (ref.contains("csys")) {
        const auto system = state.systems.find(ref["csys"].at("id").get<std::uint32_t>());
        if (system == state.systems.end()) {
          throw std::runtime_error("the coordinate system the coordinates of " + label + " are given in is missing or suppressed");
        }
        return placed(system->second, at);
      }
      if (ref.contains("frame")) {
        return placed(frameFromJson(ref["frame"]), at);
      }
      return at;
    }
    if (type == "vertex" && ref.contains("curve")) {
      const kernel::Curve& curve = curveOf(ref["curve"].get<std::uint32_t>(), "the curve of " + label);
      const auto name = ref.at("name").get<std::string>();
      const auto id = curve.vertexByName(name);
      if (!id) {
        throw std::runtime_error("the vertex of " + label + " no longer exists: " + name);
      }
      return curve.vertexPoint(*id);
    }
    if (type == "vertex") {
      const auto on = entity(ref, kernel::EntityKind::Vertex, "the vertex of " + label);
      return on.body->solid.vertexPoint(on.id);
    }
    if (type == "edge" || type == "curve") {
      return pointOn(wire(ref, "the edge of " + label).curve, ref, label);
    }
    if (type == "sketch") {
      const SolvedSketch& solved = sketchOf(ref.at("sketch").get<std::uint32_t>());
      const auto id = ref.at("entity").get<std::uint32_t>();
      const auto points = pointsOf(solved.sketch);
      const auto found = points.find(id);
      if (found == points.end()) {
        if (designatesCurve(ref)) {
          return pointOn(wire(ref, "the curve of " + label).curve, ref, label);
        }
        throw std::runtime_error("point " + std::to_string(id) + " of the sketch no longer exists");
      }
      return lifted(solved.frame, found->second[0], found->second[1]);
    }
    if (type == "feature") {
      const auto id = ref.at("id").get<std::uint32_t>();
      if (const auto found = state.points.find(id); found != state.points.end()) {
        return found->second;
      }
      if (const auto system = state.systems.find(id); system != state.systems.end()) {
        return system->second.origin;
      }
      if (const auto found = state.axes.find(id); found != state.axes.end()) {
        return found->second.point;
      }
      if (const auto curve = state.curves.find(id); curve != state.curves.end()) {
        if (ref.contains("vertex")) {
          const auto vertex = curve->second.vertexByName(ref["vertex"].get<std::string>());
          if (!vertex) {
            throw std::runtime_error("the vertex of " + label + " no longer exists: " + ref["vertex"].get<std::string>());
          }
          return curve->second.vertexPoint(*vertex);
        }
        return pointOn(wire(ref, "the curve of " + label).curve, ref, label);
      }
      throw std::runtime_error("the point, the curve or the datum " + label + " refers to is missing or suppressed");
    }
    throw std::invalid_argument("unknown kind of point: " + type);
  }();
  touched.push_back(resolved);
  return resolved;
}

bool designatesPlane(Context& ctx, const Json& ref, const std::string& what) {
  if (!ref.is_object()) {
    return false;
  }
  const auto type = ref.value("type", "");
  if (type == "datum") {
    return ref.value("name", "").size() == 2;
  }
  if (type == "frame") {
    return true;
  }
  if (type == "embedded") {
    const auto kind = ref.value("kind", "");
    return kind == "datumPlane" || (kind == "datumCsys" && ref.contains("plane"));
  }
  if (type == "face") {
    const auto on = ctx.surface(ref, what);
    return on.body->solid.faceGeometry(on.id).kind == kernel::FaceGeometry::Kind::Plane;
  }
  if (type == "feature") {
    const auto id = ref.at("id").get<std::uint32_t>();
    return ctx.state.planes.contains(id) || (ctx.state.systems.contains(id) && ref.contains("plane"));
  }
  return false;
}

namespace {

// The frame of a sketch: that of its plane, then turned in the plane so that a
// reference gives its horizontal or its vertical axis, then moved to an origin.
// A line gives its direction projected onto the plane; a plane gives the line
// along which it meets the plane of the sketch.
kernel::Frame sketchFrame(Context& ctx, const Json& ref) {
  kernel::Frame frame = ctx.plane(ref, "the face it was drawn on");
  if (ref.contains("orientation")) {
    const Json& orientation = ref["orientation"];
    const auto which = orientation.value("axis", "horizontal");
    if (which != "horizontal" && which != "vertical") {
      throw std::invalid_argument("the reference of a sketch gives its horizontal or its vertical axis");
    }
    const std::string what = "the " + which + " reference of the sketch";
    const Json& reference = orientation.at("reference");
    Vec along{};
    if (designatesPlane(ctx, reference, what)) {
      along = cross(frame.normal, ctx.plane(reference, what).normal);
      if (length(along) < 1e-9) {
        throw std::runtime_error(what + " is parallel to the plane of the sketch: the two do not meet in a line");
      }
    } else {
      const Vec direction = ctx.axis(reference, what).direction;
      along = minus(direction, scaled(frame.normal, dot(direction, frame.normal)));
      if (length(along) < 1e-9) {
        throw std::runtime_error(what + " is perpendicular to the plane of the sketch: it gives no direction in it");
      }
    }
    along = unit(along, what.c_str());
    if (orientation.value("reverse", false)) {
      along = scaled(along, -1.0);
    }
    if (which == "horizontal") {
      frame.x = along;
      frame.y = cross(frame.normal, along);
    } else {
      frame.y = along;
      frame.x = cross(along, frame.normal);
    }
  }
  if (ref.contains("origin")) {
    Vec at{};
    try {
      at = ctx.point(ref["origin"], "origin");
    } catch (const std::runtime_error& error) {
      throw std::runtime_error(std::string("the origin of the sketch is lost: ") + error.what());
    }
    frame.origin = minus(at, scaled(frame.normal, dot(minus(at, frame.origin), frame.normal)));
  }
  return frame;
}

kernel::Profile profileOf(const SolvedSketch& solved) {
  const auto points = pointsOf(solved.sketch);
  kernel::Profile profile;
  profile.frame = solved.frame;
  for (const auto& entity : solved.sketch.entities) {
    if (entity.construction || entity.type == "point") {
      continue;
    }
    kernel::ProfileCurve curve;
    curve.entity = entity.id;
    if (entity.type == "line") {
      curve.kind = kernel::ProfileCurve::Kind::Line;
      curve.a = points.at(entity.p1);
      curve.b = points.at(entity.p2);
    } else if (entity.type == "circle") {
      curve.kind = kernel::ProfileCurve::Kind::Circle;
      curve.centre = points.at(entity.center);
      curve.radius = entity.radius;
    } else if (entity.type == "ellipse") {
      curve.kind = kernel::ProfileCurve::Kind::Ellipse;
      curve.centre = points.at(entity.center);
      curve.radius = entity.radius;
      curve.minorRadius = entity.minorRadius;
      curve.rotation = entity.rotation;
      curve.partial = entity.p1 != 0;
      if (curve.partial) {
        curve.a = points.at(entity.p1);
        curve.b = points.at(entity.p2);
      }
    } else if (entity.type == "spline") {
      curve.kind = kernel::ProfileCurve::Kind::Spline;
      curve.spline = planeSplineOf(solved.sketch, entity);
      curve.a = points.at(entity.points.front());
      curve.b = entity.closed ? curve.a : points.at(entity.points.back());
    } else {
      curve.kind = kernel::ProfileCurve::Kind::Arc;
      curve.a = points.at(entity.p1);
      curve.b = points.at(entity.p2);
      curve.centre = points.at(entity.center);
    }
    profile.curves.push_back(curve);
  }
  return profile;
}

void keepCurves(kernel::Profile& profile, const Json& ids) {
  std::vector<kernel::ProfileCurve> chosen;
  for (const auto& id : ids) {
    const auto entity = id.get<std::uint32_t>();
    const auto found = std::find_if(profile.curves.begin(), profile.curves.end(),
                                    [&](const kernel::ProfileCurve& curve) { return curve.entity == entity; });
    if (found == profile.curves.end()) {
      throw std::runtime_error("curve " + std::to_string(entity) + " of the sketch no longer exists, or is a construction curve");
    }
    chosen.push_back(*found);
  }
  profile.curves = std::move(chosen);
}

double sketchRadius(const sketch::Sketch& sketch) {
  double radius = 0.0;
  for (const auto& entity : sketch.entities) {
    radius = std::max(radius, entity.type == "point" ? std::hypot(entity.x, entity.y) : 0.0);
  }
  double largest = 0.0;
  for (const auto& entity : sketch.entities) {
    largest = std::max({largest, entity.type == "circle" || entity.type == "ellipse" ? entity.radius : 0.0,
                        entity.type == "ellipse" ? entity.minorRadius : 0.0});
  }
  // An arc bulges past its end points by its radius at most, which the
  // distance between points of the sketch bounds.
  return 2.0 * radius + largest;
}

// The section a sweep is given: a whole sketch, some of its curves, or some of
// the regions its curves enclose, moved by an offset if one is asked for; and
// curves in space, with the sketch or in its place. Without a sketch the
// section lies in the plane of its curves.
}  // namespace

namespace {

// The plane a straight section spans with the direction it is swept along, when
// the section is one straight line; Monge3D sweeps a lone segment into a planar face.
std::optional<kernel::Frame> straightFrame(const std::vector<kernel::Curve>& curves, const std::optional<Vec>* across) {
  if (across == nullptr) {
    return std::nullopt;
  }
  constexpr int samples = 8;
  std::vector<Vec> points;
  for (const kernel::Curve& curve : curves) {
    for (std::uint32_t id = 1; id <= curve.edgeNames().size(); ++id) {
      for (int i = 0; i <= samples; ++i) {
        points.push_back(curve.edgePlaceAtParameter(id, static_cast<double>(i) / samples).point);
      }
    }
  }
  if (points.size() < 2) {
    return std::nullopt;
  }
  const Vec from = points.front();
  const Vec far = *std::max_element(points.begin(), points.end(), [&](const Vec& a, const Vec& b) {
    return length(minus(a, from)) < length(minus(b, from));
  });
  const Vec along = minus(far, from);
  if (length(along) < 1e-9) {
    return std::nullopt;
  }
  const Vec x = scaled(along, 1.0 / length(along));
  for (const Vec& point : points) {
    const Vec off = minus(point, from);
    if (length(minus(off, scaled(x, dot(off, x)))) > 1e-6) {
      return std::nullopt;
    }
  }
  if (!*across) {
    throw std::invalid_argument("the curves of the section are all on one straight line, which spans no plane: specify the direction to extrude them along, or take the loop of a face with the Face Edges rule");
  }
  const Vec normal = cross(x, **across);
  if (length(normal) < 1e-6 * length(**across)) {
    throw std::invalid_argument("the direction of the extrusion is parallel to its section, a straight line: it would sweep no face");
  }
  kernel::Frame frame;
  frame.origin = from;
  frame.x = x;
  frame.normal = scaled(normal, 1.0 / length(normal));
  frame.y = cross(frame.normal, x);
  return frame;
}

}  // namespace

SweptSection sectionOf(Context& ctx, const Json& params, const std::optional<Vec>* across, bool byPlane) {
  SweptSection section;
  kernel::Profile& profile = section.profile;
  const bool sketched = params.contains("sketch");
  Json refs = params.value("section", Json::array());
  if (refs.is_object()) {
    refs = Json::array({refs});
  }
  if (!sketched && refs.empty()) {
    throw std::invalid_argument("the parameter sketch is missing, and no section of curves is given in its place");
  }
  if (sketched) {
    const SolvedSketch& solved = ctx.sketchOf(params["sketch"].get<std::uint32_t>());
    profile = profileOf(solved);
    section.body = solved.body;
    section.radius = sketchRadius(solved.sketch);
    if (params.contains("curves")) {
      keepCurves(profile, params["curves"]);
    }
  }
  for (const char* key : {"regions", "fallbackRegions"}) {
    for (const auto& source : params.value(key, Json::array())) {
      kernel::Region region;
      region.curves = source.value("curves", std::vector<std::uint32_t>{});
      if (source.contains("point")) {
        region.point = source["point"].get<std::array<double, 2>>();
      }
      region.outer = source.value("outer", std::vector<std::uint32_t>{});
      (std::string(key) == "regions" ? profile.regions : profile.fallbackRegions).push_back(std::move(region));
    }
  }
  if (params.contains("offset")) {
    const Json& offset = params["offset"];
    const auto type = offset.value("type", "none");
    if (type == "singleSided") {
      profile.offset = {kernel::ProfileOffset::Kind::SingleSided, 0.0, ctx.num(offset, "end", "offset.")};
    } else if (type == "twoSided") {
      profile.offset = {kernel::ProfileOffset::Kind::TwoSided, ctx.numOr(offset, "start", 0.0, "offset."),
                        ctx.num(offset, "end", "offset.")};
    } else if (type == "symmetric") {
      const double half = ctx.num(offset, "end", "offset.");
      profile.offset = {kernel::ProfileOffset::Kind::TwoSided, -half, half};
    } else if (type != "none") {
      throw std::invalid_argument("unknown offset: " + type);
    }
  }
  for (const Json& ref : refs) {
    Wire wire = ctx.wire(ref, "a curve of the section");
    section.curves.push_back(std::move(wire.curve));
    profile.wires.push_back({&section.curves.back(), {}, wire.entity, wire.prefix});
  }
  if (!sketched) {
    const std::vector<kernel::Curve> all(section.curves.begin(), section.curves.end());
    const auto plane = all.size() == 1 ? all.front().plane() : kernel::Curve::joined(all, {}).plane();
    if (plane) {
      profile.frame = *plane;
    } else if (const auto straight = straightFrame(all, across)) {
      profile.frame = *straight;
    } else {
      throw std::runtime_error(across != nullptr ? "the curves of the section do not lie in one plane"
                                                 : "the curves of the section do not lie in one plane, or are all on one straight line");
    }
  }
  std::vector<kernel::ProfileWire> wires = std::exchange(profile.wires, {});
  auto wire = wires.begin();
  for (const kernel::Curve& curve : section.curves) {
    kernel::Profile* into = &profile;
    if (!curve.liesIn(profile.frame)) {
      into = nullptr;
      if (byPlane && sketched) {
        const Vec normal = profile.frame.normal;
        const double level = dot(minus(curve.edgePlaceAtParameter(1, 0.0).point, profile.frame.origin), normal);
        kernel::Frame shifted = profile.frame;
        shifted.origin = plus(shifted.origin, scaled(normal, level));
        if (curve.liesIn(shifted)) {
          const auto known = std::find_if(section.levels.begin(), section.levels.end(), [&](const kernel::Profile& other) {
            return std::abs(dot(minus(other.frame.origin, shifted.origin), normal)) < 1e-6;
          });
          if (known != section.levels.end()) {
            into = &*known;
          } else {
            into = &section.levels.emplace_back();
            into->frame = shifted;
          }
        }
      }
    }
    if (into == nullptr) {
      throw std::runtime_error(sketched ? "the curves of the section are not in the plane of the sketch: curves of a sketch and curves "
                                          "in space can only be swept together when they lie in one plane"
                                        : "the curves of the section do not lie in one plane");
    }
    into->wires.push_back(*wire++);
    for (const Vec& corner : curve.bounds()) {
      section.radius = std::max(section.radius, 2.0 * length(minus(corner, profile.frame.origin)));
    }
  }
  return section;
}

namespace {

// The points of a sketch that no curve uses: where holes are drilled.
std::vector<sketch::Entity> freePoints(const sketch::Sketch& sketch) {
  std::set<std::uint32_t> used;
  for (const auto& entity : sketch.entities) {
    if (entity.type != "point") {
      used.insert({entity.p1, entity.p2, entity.center});
      used.insert(entity.points.begin(), entity.points.end());
    }
  }
  std::vector<sketch::Entity> points;
  for (const auto& entity : sketch.entities) {
    if (entity.type == "point" && !entity.construction && !used.contains(entity.id)) {
      points.push_back(entity);
    }
  }
  return points;
}

enum class Boolean { None, Unite, Subtract, Intersect, Inferred };

Boolean booleanOf(const Json& params, Boolean fallback) {
  if (!params.contains("boolean")) {
    return fallback;
  }
  const auto name = params["boolean"].get<std::string>();
  if (name == "new" || name == "none") {
    return Boolean::None;
  }
  if (name == "unite") {
    return Boolean::Unite;
  }
  if (name == "subtract") {
    return Boolean::Subtract;
  }
  if (name == "intersect") {
    return Boolean::Intersect;
  }
  if (name == "inferred") {
    return Boolean::Inferred;
  }
  throw std::invalid_argument("unknown boolean: " + name);
}

const char* wordOf(Boolean boolean) {
  switch (boolean) {
    case Boolean::None:
      return "none";
    case Boolean::Unite:
      return "unite";
    case Boolean::Subtract:
      return "subtract";
    case Boolean::Intersect:
      return "intersect";
    case Boolean::Inferred:
      return "inferred";
  }
  return "none";
}

kernel::Solid combined(const kernel::Solid& body, const kernel::Solid& tool, const std::string& boolean) {
  if (boolean == "unite") {
    return body.united(tool);
  }
  if (boolean == "subtract") {
    return body.subtracted(tool, true);
  }
  if (boolean == "intersect") {
    return body.intersected(tool, true);
  }
  throw std::logic_error("no boolean to apply: " + boolean);
}

// The target a feature can be given before its tool exists: the one it names,
// the only body of the part, or the body its sketch is drawn on.
Body* earlyTarget(Context& ctx, const Json& params, const std::string& hint) {
  if (params.contains("target")) {
    Body* body = findBody(ctx.state.bodies, bodyNameOf(params["target"]));
    if (body == nullptr) {
      throw std::runtime_error("the body it was applied to no longer exists");
    }
    return body;
  }
  if (ctx.state.bodies.size() == 1) {
    // A facet body is never a target found by default: what is made beside it is a body of its own.
    return ctx.state.bodies.front().facet ? nullptr : &ctx.state.bodies.front();
  }
  return hint.empty() ? nullptr : findBody(ctx.state.bodies, hint);
}

bool meets(const kernel::Solid& body, const kernel::Solid& tool) {
  return body.commonVolume(tool) > nothingRemoved || body.distanceTo(tool) < touching;
}

// Failing that, the only body the tools meet.
Body* targetFor(Context& ctx, const Json& params, const std::string& hint, std::span<const kernel::Solid> tools,
                bool required) {
  if (Body* early = earlyTarget(ctx, params, hint)) {
    return early;
  }
  if (ctx.state.bodies.empty()) {
    if (required) {
      throw std::runtime_error("there is no body to combine with");
    }
    return nullptr;
  }
  std::vector<Body*> met;
  for (Body& body : ctx.state.bodies) {
    if (!body.facet && std::any_of(tools.begin(), tools.end(), [&](const kernel::Solid& tool) { return meets(body.solid, tool); })) {
      met.push_back(&body);
    }
  }
  if (met.size() == 1) {
    return met.front();
  }
  if (!required) {
    return nullptr;
  }
  if (std::all_of(ctx.state.bodies.begin(), ctx.state.bodies.end(), [](const Body& body) { return body.facet; })) {
    refuseFacet(ctx.state.bodies.front());
  }
  throw std::runtime_error(met.empty() ? "the part has several bodies and this one meets none of them: say which body is the target"
                                       : "this meets several bodies: say which one is the target");
}

// The lumps of a tool that becomes bodies, each with what its name adds to that
// of the tool. A lump is told from the others by the lowest sketch curve among
// those its faces were swept from, which does not depend on how many lumps
// there are. The lump of the lowest curve of all adds nothing: it has the name
// the whole tool had when a body could be in several pieces.
std::vector<std::pair<std::string, kernel::Solid>> separated(const kernel::Solid& tool) {
  std::vector<std::pair<std::string, kernel::Solid>> result;
  auto lumps = tool.lumps();
  if (lumps.size() == 1) {
    result.emplace_back("", std::move(lumps.front()));
    return result;
  }
  struct Keyed {
    // A lump none of whose faces names a curve is the first: only the caps of the first loop are named plainly.
    std::optional<std::uint32_t> named;
    std::uint32_t curve = 0;
    Vec centroid{};
    std::size_t lump = 0;
  };
  std::vector<Keyed> keyed;
  for (std::size_t k = 0; k < lumps.size(); ++k) {
    Keyed entry;
    entry.lump = k;
    entry.centroid = lumps[k].centreOfMass();
    for (const std::string& name : lumps[k].faceNames()) {
      // A side swept from a curve in space is counted under the feature of that curve.
      std::string marker = ":side:";
      if (name.find(marker + "curve:") != std::string::npos) {
        marker += "curve:";
      }
      auto found = name.find(marker);
      if (found == std::string::npos) {
        // A face that is not a side says which loop it is of, unless it is of the first.
        marker = ":loop:";
        found = name.find(marker);
      }
      if (found == std::string::npos) {
        continue;
      }
      std::size_t end = found + marker.size();
      while (end < name.size() && std::isdigit(static_cast<unsigned char>(name[end])) != 0) {
        ++end;
      }
      if (end > found + marker.size() && end - found - marker.size() < 10) {
        const auto curve = static_cast<std::uint32_t>(std::stoul(name.substr(found + marker.size(), end - found - marker.size())));
        entry.named = std::min(entry.named.value_or(curve), curve);
      }
    }
    entry.curve = entry.named.value_or(0);
    keyed.push_back(entry);
  }
  std::sort(keyed.begin(), keyed.end(), [](const Keyed& a, const Keyed& b) {
    return a.curve != b.curve ? a.curve < b.curve : a.centroid < b.centroid;
  });
  for (std::size_t k = 0; k < keyed.size(); ++k) {
    std::string suffix = k == 0 ? "" : ":loop:" + std::to_string(keyed[k].curve);
    // Lumps swept from the same lowest curve are told apart by position only.
    std::size_t rank = 1;
    for (std::size_t before = k; before > 0 && keyed[before - 1].curve == keyed[k].curve; --before) {
      ++rank;
    }
    if (rank > 1) {
      suffix = ":loop:" + std::to_string(keyed[k].curve) + "#" + std::to_string(rank);
    }
    result.emplace_back(std::move(suffix), std::move(lumps[keyed[k].lump]));
  }
  return result;
}

// Applies the tools of a feature: each becomes a body, or is united with,
// subtracted from or intersected with the target. The body is replaced only
// once every tool has been applied, so that a refusal leaves it whole.
// With `atOnce`, tools subtracted from or united with one body go in one Boolean, as the copies of a
// pattern do (decision 329): one by one, each Boolean works on a body grown by the tools before.
void combine(Context& ctx, std::vector<kernel::Solid> tools, Boolean boolean, const Json& params, const std::string& hint,
             bool atOnce = false) {
  State& state = ctx.state;
  if (boolean == Boolean::Inferred) {
    // As Monge3D infers it: material swept into the body is removed, material that
    // leaves it is added, and what does not meet it is a body of its own.
    boolean = Boolean::None;
    if (const Body* target = targetFor(ctx, params, hint, tools, false)) {
      double common = 0.0;
      double whole = 0.0;
      bool touches = false;
      for (const kernel::Solid& tool : tools) {
        common += target->solid.commonVolume(tool);
        whole += tool.volume();
        touches = touches || target->solid.distanceTo(tool) < touching;
      }
      if (common > nothingRemoved) {
        boolean = common >= 0.5 * whole ? Boolean::Subtract : Boolean::Unite;
      } else if (touches) {
        boolean = Boolean::Unite;
      }
    }
  }
  std::string targetName;
  // With no boolean, the body each tool made.
  std::vector<std::string> own;
  if (boolean == Boolean::None) {
    // A body is in one piece: a tool in several lumps gives a body for each.
    Json created = Json::array();
    std::vector<kernel::Solid> pieces;
    for (std::size_t k = 0; k < tools.size(); ++k) {
      const std::string name = tools.size() == 1 ? ctx.tag() : ctx.tag() + ":" + std::to_string(k + 1);
      for (auto& [suffix, lump] : separated(tools[k])) {
        state.bodies.push_back({name + suffix, ctx.feature.id, lump.copy()});
        created.push_back(name + suffix);
        own.push_back(name + suffix);
        pieces.push_back(std::move(lump));
      }
    }
    tools = std::move(pieces);
    ctx.feature.info["bodies"] = std::move(created);
  } else {
    Body* target = targetFor(ctx, params, hint, tools, true);
    targetName = target->name;
    std::optional<kernel::Solid> together;
    if (atOnce && tools.size() > 1 && (boolean == Boolean::Subtract || boolean == Boolean::Unite)) {
      std::vector<const kernel::Solid*> all;
      all.reserve(tools.size());
      for (const kernel::Solid& tool : tools) {
        all.push_back(&tool);
      }
      const timing::Stage stage("feature.booleanAtOnce");
      together = target->solid.combinedAtOnce(all, boolean == Boolean::Unite, true);
    }
    if (!together) {
      const std::optional<timing::Stage> fallback = atOnce ? std::optional<timing::Stage>(std::in_place, "feature.booleanOneByOne") : std::nullopt;
      together = target->solid.copy();
      for (const kernel::Solid& tool : tools) {
        together = combined(*together, tool, wordOf(boolean));
      }
    }
    target->solid = std::move(*together);
    ctx.feature.info["target"] = targetName;
  }
  ctx.feature.info["boolean"] = wordOf(boolean);
  auto& entries = state.tools[ctx.feature.id];
  for (std::size_t k = 0; k < tools.size(); ++k) {
    entries.push_back({std::move(tools[k]), wordOf(boolean), own.empty() ? targetName : own[k]});
  }
}

// The body a feature works on: the one it names, the only body of the part, or
// the one body in which every entity it refers to exists.
Body& workBody(Context& ctx, const Json& params, kernel::EntityKind kind, const std::vector<std::string>& names) {
  State& state = ctx.state;
  if (params.contains("body")) {
    Body* body = findBody(state.bodies, bodyNameOf(params["body"]));
    if (body == nullptr) {
      throw std::runtime_error("the body it was applied to no longer exists");
    }
    return *body;
  }
  if (state.bodies.empty()) {
    throw std::runtime_error("there is no body to work on");
  }
  if (state.bodies.size() == 1) {
    refuseFacet(state.bodies.front());
    return state.bodies.front();
  }
  std::vector<Body*> holding;
  for (Body& body : state.bodies) {
    if (!body.facet && !names.empty() && std::all_of(names.begin(), names.end(), [&](const std::string& name) {
          return !designated(body.solid, kind, name).empty();
        })) {
      holding.push_back(&body);
    }
  }
  if (holding.size() == 1) {
    return *holding.front();
  }
  throw std::runtime_error(holding.empty() ? "the part has several bodies: say which one this applies to"
                                           : "several bodies have what this refers to: say which one it applies to");
}

std::vector<std::uint32_t> idsOf(const kernel::Solid& solid, kernel::EntityKind kind, const std::vector<std::string>& names,
                                 const char* lost) {
  std::vector<std::uint32_t> ids;
  for (const std::string& name : names) {
    const auto found = designated(solid, kind, name);
    if (found.empty()) {
      throw std::runtime_error(std::string(lost) + " no longer exists: " + name);
    }
    for (const std::uint32_t id : found) {
      if (std::find(ids.begin(), ids.end(), id) == ids.end()) {
        ids.push_back(id);
      }
    }
  }
  return ids;
}

// How far the bodies extend from a plane, travelling along a direction that
// leaves it (sign 1) or against it (-1), measured along that direction.
double reach(const std::vector<Body>& bodies, const kernel::Frame& frame, const Vec& direction, double sign) {
  const double leaving = dot(direction, frame.normal);
  const Vec normal = scaled(frame.normal, sign * (leaving > 0.0 ? 1.0 : -1.0));
  double far = std::numeric_limits<double>::lowest();
  for (const Body& body : bodies) {
    far = std::max(far, body.solid.extentAlong(frame.origin, normal)[1]);
  }
  return far / std::abs(leaving);
}

struct Limit {
  enum class Kind { Value, ThroughAll, UntilNext, UntilSelected };
  Kind kind = Kind::Value;
  double value = 0.0;
  Json object;
  // Until Extended: the sweep stops on the whole plane of the face selected,
  // beyond its edges.
  bool extended = false;
  // Until Selected a body: the sweep stops where it first meets it.
  std::string body;
  // Until Selected several faces of one body, which together cross the sweep.
  Json faces = Json::array();
  // Moves a selected limit further along the way its limit looks.
  double offset = 0.0;
};

// A limit is a number, a formula, or {"type": "value" | "symmetricValue" |
// "throughAll" | "untilNext" | "untilSelected" | "untilExtended", ...}.
Limit limitOf(Context& ctx, const Json& params, const char* key, std::optional<double>& symmetric) {
  Limit limit;
  if (!params.contains(key)) {
    if (std::string(key) == "end") {
      throw std::invalid_argument("the parameter end is missing");
    }
    return limit;
  }
  const Json& source = params[key];
  if (!source.is_object()) {
    limit.value = ctx.num(params, key);
    return limit;
  }
  const auto type = source.value("type", "value");
  if (type == "value") {
    limit.value = ctx.num(source, "value", std::string(key) + ".");
  } else if (type == "symmetricValue") {
    symmetric = ctx.num(source, "value", std::string(key) + ".");
  } else if (type == "throughAll") {
    limit.kind = Limit::Kind::ThroughAll;
  } else if (type == "untilNext") {
    limit.kind = Limit::Kind::UntilNext;
  } else if (type == "untilSelected" || type == "untilExtended") {
    limit.kind = Limit::Kind::UntilSelected;
    limit.extended = type == "untilExtended";
    if (!limit.extended && source.contains("body")) {
      limit.body = bodyNameOf(source["body"]);
    } else if (!limit.extended && source.contains("faces")) {
      limit.faces = source["faces"];
      if (!limit.faces.is_array() || limit.faces.empty()) {
        throw std::invalid_argument("the faces a limit stops at are a list of faces");
      }
    } else {
      limit.object = source.at("face");
    }
    if (source.contains("offset")) {
      limit.offset = ctx.num(source, "offset", std::string(key) + ".");
    }
  } else {
    throw std::invalid_argument("unknown limit: " + type);
  }
  return limit;
}

// A curve of the model laid on a sketch plane along its normal, in the coordinates of the sketch.
struct Projection {
  std::string type;  // line, circle or arc
  std::array<double, 2> start{};
  std::array<double, 2> end{};
  std::array<double, 2> center{};
  double radius = 0.0;
};

std::array<double, 2> onSketchPlane(const kernel::Frame& frame, const Vec& point) {
  const Vec away = minus(point, frame.origin);
  return {dot(away, frame.x), dot(away, frame.y)};
}

// How far a datum axis, which has no ends, is drawn once projected, each way from its point.
constexpr double projectedAxisReach = 50.0;

Projection projectAxis(const kernel::Axis& axis, const kernel::Frame& frame) {
  const Vec direction = unit(axis.direction, "the axis");
  Projection result;
  result.type = "line";
  result.start = onSketchPlane(frame, plus(axis.point, scaled(direction, -projectedAxisReach)));
  result.end = onSketchPlane(frame, plus(axis.point, scaled(direction, projectedAxisReach)));
  if (std::hypot(result.end[0] - result.start[0], result.end[1] - result.start[1]) < 1e-9) {
    throw std::invalid_argument("the axis is along the normal of the sketch: it projects to a point");
  }
  return result;
}

// Lines, circles parallel to the sketch and whole circles seen edge-on only: a sketch holds no ellipse and no spline.
Projection projectEdge(const kernel::Curve& curve, std::uint32_t edge, const kernel::Frame& frame) {
  const kernel::EdgeGeometry geometry = curve.edgeGeometry(edge);
  using Kind = kernel::EdgeGeometry::Kind;
  Projection result;
  result.start = onSketchPlane(frame, geometry.start);
  result.end = onSketchPlane(frame, geometry.end);
  if (geometry.kind == Kind::Line) {
    if (std::hypot(result.end[0] - result.start[0], result.end[1] - result.start[1]) < 1e-9) {
      throw std::invalid_argument("the edge is along the normal of the sketch: it projects to a point");
    }
    result.type = "line";
    return result;
  }
  if (geometry.kind != Kind::Circle) {
    throw std::invalid_argument("only lines, circles and arcs are projected: a sketch cannot hold this curve");
  }
  const Vec axis = unit(geometry.direction, "the axis of the circle");
  const double facing = std::abs(dot(axis, frame.normal));
  const bool whole = length(minus(geometry.end, geometry.start)) < 1e-7 * std::max(1.0, geometry.radius);
  if (facing < 1e-9 && whole) {
    const Vec across = unit(cross(frame.normal, axis), "the diameter seen edge-on");
    result.start = onSketchPlane(frame, plus(geometry.point, scaled(across, -geometry.radius)));
    result.end = onSketchPlane(frame, plus(geometry.point, scaled(across, geometry.radius)));
    result.type = "line";
    return result;
  }
  if (facing < 1.0 - 1e-9) {
    throw std::invalid_argument("the circle is not parallel to the sketch: it projects to an ellipse, which a sketch cannot hold");
  }
  result.center = onSketchPlane(frame, geometry.point);
  result.radius = geometry.radius;
  // The ends are held fixed with the centre: off the circle by the tolerance of the model, the
  // arc's own equal distances would make the held system inconsistent.
  for (auto* end : {&result.start, &result.end}) {
    const double dx = (*end)[0] - result.center[0];
    const double dy = (*end)[1] - result.center[1];
    const double away = std::hypot(dx, dy);
    if (away > 0.0) {
      *end = {result.center[0] + dx * result.radius / away, result.center[1] + dy * result.radius / away};
    }
  }
  if (whole) {
    result.type = "circle";
    return result;
  }
  // A sketch arc runs counter-clockwise from its start: the middle of the edge says which way it went.
  const auto angle = [&](const std::array<double, 2>& at) { return std::atan2(at[1] - result.center[1], at[0] - result.center[0]); };
  const double start = angle(result.start);
  const auto sweep = [&](const std::array<double, 2>& at) { return std::fmod(angle(at) - start + 4.0 * std::numbers::pi, 2.0 * std::numbers::pi); };
  const auto middle = onSketchPlane(frame, curve.edgePlaceAt(edge, geometry.length / 2.0).point);
  if (sweep(middle) > sweep(result.end)) {
    std::swap(result.start, result.end);
  }
  result.type = "arc";
  return result;
}

// Where a curve crosses the sketch plane, in the order met along it.
std::vector<std::array<double, 2>> crossings(const kernel::Curve& curve, const kernel::Frame& frame) {
  if (curve.liesIn(frame)) {
    throw std::invalid_argument("the curve lies in the sketch plane: it does not cross it");
  }
  std::vector<std::array<double, 2>> found;
  for (const auto& at : curve.meetingPoints(frame)) {
    found.push_back(onSketchPlane(frame, at));
  }
  if (found.empty()) {
    throw std::invalid_argument("the curve does not cross the sketch plane");
  }
  return found;
}

kernel::Curve sectionOf(const kernel::Solid& solid, std::uint32_t face, const kernel::Frame& frame) {
  kernel::SectionOperand cut;
  cut.plane = frame;
  kernel::Curve section = kernel::Curve::intersection({&solid, face, std::nullopt}, cut);
  if (section.edgeNames().empty()) {
    throw std::invalid_argument("the sketch plane does not cut the face");
  }
  return section;
}

// Intersection Point and Intersection Curve: the `k`-th point where the curve `object` names
// crosses the plane, or the `k`-th edge of the cut of the face it names. Counting by rank keeps
// the choice while the model changes without changing the number of them.
Projection intersectObject(Context& ctx, const Json& object, const kernel::Frame& frame, std::size_t k) {
  if (object.value("type", "") == "face") {
    const auto on = ctx.entity(object, kernel::EntityKind::Face, "the face cut");
    const kernel::Curve cut = sectionOf(on.body->solid, on.id, frame);
    if (k >= cut.edgeNames().size()) {
      throw std::runtime_error("the sketch plane cuts the face in fewer curves now");
    }
    return projectEdge(cut, static_cast<std::uint32_t>(k + 1), frame);
  }
  const Wire wire = ctx.wire(object, "the curve intersected");
  const auto points = crossings(wire.curve, frame);
  if (k >= points.size()) {
    throw std::runtime_error("the curve crosses the sketch plane fewer times now");
  }
  Projection result;
  result.type = "point";
  result.start = points[k];
  return result;
}

bool projectsAxis(const Context& ctx, const Json& object) {
  const std::string type = object.value("type", "");
  return type == "datum" || (type == "feature" && !ctx.designatesCurve(object));
}

// Where the curve a projected entity keeps the reference of projects now. `object` names one edge.
Projection projectObject(Context& ctx, const Json& object, const kernel::Frame& frame) {
  const std::string what = "the curve projected";
  if (projectsAxis(ctx, object)) {
    return projectAxis(ctx.axis(object, what), frame);
  }
  const Wire wire = ctx.wire(object, what);
  if (wire.curve.edgeNames().size() != 1) {
    throw std::runtime_error("the curve projected is now made of several edges");
  }
  return projectEdge(wire.curve, 1, frame);
}

std::optional<std::array<double, 2>> storedPoint(const Json& entities, const Json& id) {
  for (const Json& entity : entities) {
    if (entity.value("id", Json()) == id && entity.contains("x") && entity.contains("y")) {
      return std::array{entity["x"].get<double>(), entity["y"].get<double>()};
    }
  }
  return std::nullopt;
}

void placePoint(Json& entities, const Json& id, const std::array<double, 2>& at) {
  for (Json& entity : entities) {
    if (entity.value("id", Json()) == id) {
      entity["x"] = at[0];
      entity["y"] = at[1];
      return;
    }
  }
  throw std::invalid_argument("a projected curve of a sketch names a point the sketch does not hold");
}

// Moves each associative projected entity to where its curve projects now. One whose curve is gone,
// or projects to a curve of another kind, stays where it was; their ids are returned.
Json followProjections(Context& ctx, Json& entities, const kernel::Frame& frame) {
  Json lost = Json::array();
  for (Json& entity : entities) {
    if (!entity.is_object() || !entity.contains("projected")) {
      continue;
    }
    const Json projected = entity["projected"];
    if (!projected.is_object() || !projected.contains("object")) {
      throw std::invalid_argument("a projected curve of a sketch keeps the object it was projected from");
    }
    if (!projected.value("associative", true)) {
      continue;
    }
    const std::string type = entity.value("type", "");
    std::optional<Projection> found;
    try {
      found = projected.contains("intersect") ? intersectObject(ctx, projected["object"], frame, projected["intersect"].get<std::size_t>())
                                              : projectObject(ctx, projected["object"], frame);
    } catch (const kernel::GeometryFault&) {
      throw;
    } catch (const std::exception&) {
      found.reset();
    }
    if (!found || found->type != type) {
      lost.push_back(entity.at("id"));
      continue;
    }
    if (type == "point") {
      entity["x"] = found->start[0];
      entity["y"] = found->start[1];
      continue;
    }
    if (type == "circle") {
      placePoint(entities, entity.at("center"), found->center);
      entity["radius"] = found->radius;
      continue;
    }
    if (type == "arc") {
      placePoint(entities, entity.at("center"), found->center);
    } else if (const auto before = storedPoint(entities, entity.at("p1"))) {
      // An edge rebuilt the other way round keeps the line's ends where they were, and what is
      // constrained to each with them.
      const auto from = [&](const std::array<double, 2>& at) { return std::hypot(at[0] - (*before)[0], at[1] - (*before)[1]); };
      if (from(found->end) < from(found->start)) {
        std::swap(found->start, found->end);
      }
    }
    placePoint(entities, entity.at("p1"), found->start);
    placePoint(entities, entity.at("p2"), found->end);
  }
  return lost;
}

// A change carries two points held at a distance along without turning them, where the sketch leaves
// the turn free (decision 670): the solver alone would spread it over both and turn the pair.
sketch::Outcome solveCarrying(sketch::Sketch& sk) {
  std::map<std::uint32_t, const sketch::Entity*> points;
  std::uint32_t next = 1;
  for (const auto& e : sk.entities) {
    next = std::max(next, e.id + 1);
    if (e.type == "point") {
      points[e.id] = &e;
    }
  }
  std::uint32_t nextConstraint = 1;
  for (const auto& c : sk.constraints) {
    nextConstraint = std::max(nextConstraint, c.id + 1);
  }
  sketch::Sketch trial = sk;
  for (const auto& c : sk.constraints) {
    if (c.type != "distance" || c.refs.size() != 2 || !points.contains(c.refs[0]) || !points.contains(c.refs[1])) {
      continue;
    }
    const auto* a = points.at(c.refs[0]);
    const auto* b = points.at(c.refs[1]);
    if (std::hypot(a->x - b->x, a->y - b->y) <= 1e-9 || next + 1 >= sketch::firstReservedId) {
      continue;
    }
    sketch::Entity held;
    held.id = next++;
    held.type = "line";
    held.p1 = a->id;
    held.p2 = b->id;
    held.construction = true;
    trial.entities.push_back(held);
    trial.constraints.push_back({nextConstraint++, "constantAngle", {held.id}});
  }
  if (trial.entities.size() > sk.entities.size()) {
    bool carried = false;
    try {
      carried = sketch::solve(trial, std::nullopt, false).solved;
    } catch (const std::invalid_argument&) {
      carried = false;
    }
    if (carried) {
      std::copy_n(trial.entities.begin(), sk.entities.size(), sk.entities.begin());
    }
  }
  return sketch::solve(sk);
}

void applySketch(Context& ctx) {
  const Json& params = ctx.feature.params;
  const Json& plane = params.at("plane");
  SolvedSketch solved;
  solved.frame = sketchFrame(ctx, plane);
  if (plane.value("type", "") == "face") {
    solved.body = ctx.surface(plane, "the face it was drawn on").body->name;
  }
  Json evaluated = params;
  if (evaluated.contains("constraints")) {
    for (auto& constraint : evaluated["constraints"]) {
      if (constraint.contains("value") && constraint["value"].is_string()) {
        constraint["value"] = ctx.value(constraint["value"], "constraint." + std::to_string(constraint.at("id").get<std::uint32_t>()));
      }
    }
  }
  const Json values = ctx.feature.info.value("values", Json::object());
  const Json embedded = ctx.feature.info.value("embedded", Json::array());
  Json lost = Json::array();
  if (evaluated.contains("entities")) {
    lost = followProjections(ctx, evaluated["entities"], solved.frame);
  }
  solved.sketch = sketchFromJson(evaluated);
  const auto held = holdProjected(evaluated.value("entities", Json::array()), solved.sketch);
  auto outcome = solveCarrying(solved.sketch);
  releaseProjected(held, solved.sketch, outcome);
  ctx.feature.info = {{"frame", frameToJson(solved.frame)}, {"solved", outcome.solved}, {"dof", outcome.dof},
                      {"failed", outcome.failed}, {"redundant", outcome.redundant}, {"status", statusToJson(outcome)}};
  if (!held.empty()) {
    // The stored entities are where the sketcher last left them; projected ones follow the model.
    Json now = Json::object();
    sketchToJson(solved.sketch, now);
    ctx.feature.info["solvedEntities"] = std::move(now["entities"]);
  }
  if (!lost.empty()) {
    ctx.feature.info["lostProjections"] = std::move(lost);
  }
  if (!values.empty()) {
    ctx.feature.info["values"] = values;
  }
  if (!embedded.empty()) {
    ctx.feature.info["embedded"] = embedded;
  }
  // An over-constrained sketch is still usable as drawn; it is marked so
  // that it gets fixed.
  ctx.state.sketches.insert_or_assign(ctx.feature.id, std::move(solved));
  if (!outcome.solved) {
    throw std::runtime_error("its constraints cannot all be satisfied");
  }
}

// Whether a sweep gives a sheet: asked for by `bodyType`, or because the
// section is open. A sheet is a body of its own.
bool sweepsSheet(Context& ctx, const Json& params, const kernel::Profile& profile) {
  const auto bodyType = params.value("bodyType", "solid");
  if (bodyType != "solid" && bodyType != "sheet") {
    throw std::invalid_argument("unknown body type: " + bodyType);
  }
  const bool plain = profile.regions.empty() && profile.offset.kind == kernel::ProfileOffset::Kind::None;
  const kernel::ProfileChains chains = plain && bodyType == "solid" ? kernel::profileChains(profile) : kernel::ProfileChains{};
  if (chains.open > 0 && chains.closed > 0) {
    throw std::invalid_argument("the section mixes open chains and closed loops: close it for a solid, or ask for a sheet of all its curves");
  }
  const bool sheet = bodyType == "sheet" || chains.open > 0;
  if (sheet) {
    const Boolean boolean = booleanOf(params, Boolean::None);
    if (boolean != Boolean::None && boolean != Boolean::Inferred) {
      throw std::invalid_argument(bodyType == "sheet" ? "a sheet is a body of its own: it takes no boolean"
                                                      : "the section is open: it sweeps a sheet, which takes no boolean; close the section for a solid");
    }
    ctx.feature.info["kind"] = "sheet";
  }
  return sheet;
}

void applyExtrude(Context& ctx) {
  const Json& params = ctx.feature.params;
  State& state = ctx.state;
  std::optional<Vec> vector;
  bool reversed = false;
  if (params.contains("direction")) {
    const Json& given = params["direction"];
    if (given.is_string()) {
      const auto word = given.get<std::string>();
      if (word != "reversed" && word != "normal") {
        throw std::invalid_argument("unknown direction: " + word);
      }
      reversed = word == "reversed";
    } else {
      vector = unit(ctx.axis(given, "the direction of the extrusion").direction, "the direction of the extrusion");
    }
  }
  const SweptSection section = sectionOf(ctx, params, &vector, true);
  const kernel::Profile& profile = section.profile;
  const kernel::Frame& frame = profile.frame;
  const std::string prefix = "extrude:" + ctx.tag();
  const Vec direction = vector ? *vector : scaled(frame.normal, reversed ? -1.0 : 1.0);

  Boolean boolean = booleanOf(params, Boolean::None);
  const bool sheet = sweepsSheet(ctx, params, profile);
  // A sheet may be swept along its own plane, as Monge3D sweeps a lone segment
  // into a face; the kernel refuses a direction its section is tangent to.
  if (!sheet && std::abs(dot(direction, frame.normal)) < 1e-6) {
    throw std::invalid_argument("the direction of the extrusion lies in the plane of its sketch");
  }
  const double leaving = dot(direction, frame.normal);
  const bool levelled = !section.levels.empty();
  if (levelled && (sheet || !profile.regions.empty() || profile.offset.kind != kernel::ProfileOffset::Kind::None)) {
    throw std::invalid_argument("curves of the section in parallel planes take no region, no offset and no sheet");
  }
  const char* const valuesOnly = "curves of the section in parallel planes are extruded between limits given as values";
  if (sheet) {
    const auto valueOf = [&](const char* key, double fallback) {
      if (!params.contains(key)) {
        return fallback;
      }
      if (params[key].is_object() && params[key].value("type", "value") != "value") {
        throw std::invalid_argument("the limits of an extruded sheet are values");
      }
      return params[key].is_object() ? ctx.num(params[key], "value", std::string(key) + ".") : ctx.num(params, key);
    };
    if (!params.contains("end")) {
      throw std::invalid_argument("the parameter end is missing");
    }
    if (params.contains("draft") && params["draft"].value("type", "none") != "none") {
      throw std::invalid_argument("an extruded sheet has no draft");
    }
    std::vector<kernel::Solid> tools;
    tools.push_back(kernel::Solid::extrudeSheet(profile, valueOf("start", 0.0), valueOf("end", 0.0), prefix, direction));
    combine(ctx, std::move(tools), Boolean::None, params, section.body);
    return;
  }

  double draft = 0.0;
  if (params.contains("draft") && params["draft"].value("type", "none") != "none") {
    if (params["draft"].value("type", "") != "fromStartLimit") {
      throw std::invalid_argument("the only draft of an extrusion is fromStartLimit");
    }
    draft = ctx.num(params["draft"], "angle", "draft.");
  }

  // The form kept from the first documents: a flag, the sign of `end` saying
  // on which side of the sketch plane the body is gone through.
  if (params.value("throughAll", false)) {
    if (levelled) {
      throw std::invalid_argument(valuesOnly);
    }
    if (state.bodies.empty()) {
      throw std::runtime_error("there is no body to go through");
    }
    const double sign = ctx.num(params, "end") < 0.0 ? -1.0 : 1.0;
    const double far = reach(state.bodies, frame, frame.normal, sign);
    if (far <= bodyReach) {
      throw std::runtime_error("the body is entirely on the other side of the sketch plane: reverse the direction");
    }
    std::vector<kernel::Solid> tools;
    tools.push_back(kernel::Solid::extrude(profile, 0.0, sign * (far + clearance), prefix, direction, draft));
    combine(ctx, std::move(tools), boolean, params, section.body);
    return;
  }

  std::optional<double> symmetric;
  Limit start = limitOf(ctx, params, "start", symmetric);
  Limit end = limitOf(ctx, params, "end", symmetric);
  if (symmetric) {
    start = {Limit::Kind::Value, -*symmetric, {}, false};
    end = {Limit::Kind::Value, *symmetric, {}, false};
  }
  if (draft != 0.0 && start.kind != Limit::Kind::Value) {
    throw std::invalid_argument("a draft from the start limit needs a start limit given as a value");
  }
  if (levelled) {
    if (start.kind != Limit::Kind::Value || end.kind != Limit::Kind::Value) {
      throw std::invalid_argument(valuesOnly);
    }
    // Each plane's curves are swept from where they lie.
    std::vector<kernel::Solid> tools;
    tools.push_back(kernel::Solid::extrude(profile, start.value, end.value, prefix, direction, draft));
    for (std::size_t k = 0; k < section.levels.size(); ++k) {
      kernel::Solid tool = kernel::Solid::extrude(section.levels[k], start.value, end.value, prefix + ":" + std::to_string(k + 2), direction, draft);
      // A loop inside another of a different plane would be a hole or a boss: neither is guessed.
      for (const kernel::Solid& other : tools) {
        if (other.commonVolume(tool) > nothingRemoved) {
          throw std::runtime_error("the loops of curves in different planes overlap once swept: draw them in one plane");
        }
      }
      tools.push_back(std::move(tool));
    }
    combine(ctx, std::move(tools), boolean, params, section.body);
    return;
  }

  // The plane a limit stops at, when it is a plane: a datum, or the plane of a face taken beyond its edges.
  const auto shift = [&](const Limit& limit, double sign) { return scaled(direction, sign * limit.offset); };
  const auto planeOf = [&](const Limit& limit, double sign) -> std::optional<kernel::Frame> {
    if (limit.kind != Limit::Kind::UntilSelected || !limit.body.empty() || !limit.faces.empty()) {
      return std::nullopt;
    }
    std::optional<kernel::Frame> found;
    if (limit.object.value("type", "") != "face") {
      found = ctx.plane(limit.object, "the plane it stops at");
    } else if (limit.extended) {
      const auto on = ctx.entity(limit.object, kernel::EntityKind::Face, "the face it stops at");
      found = on.body->solid.planarFaceFrame(on.id);
      if (!found) {
        throw std::runtime_error("only a planar face can be extended: this one is curved");
      }
    }
    if (found) {
      found->origin = plus(found->origin, shift(limit, sign));
    }
    return found;
  };
  // The body a limit stops at, moved by its offset into `held` when it has one.
  const auto obstacleOf = [&](const Limit& limit, const kernel::Solid& solid, double sign,
                              std::optional<kernel::Solid>& held) -> const kernel::Solid& {
    if (limit.offset == 0.0) {
      return solid;
    }
    held = solid.translated(shift(limit, sign), "");
    return *held;
  };
  // Where the sweep must run to, along the direction, to be sure to pass a limit that is not a value.
  const auto bound = [&](const Limit& limit, double sign) {
    if (limit.kind == Limit::Kind::Value) {
      return limit.value;
    }
    // Through all on both sides of a sketch that has the body on one side
    // only: the side with nothing to go through ends on the sketch plane.
    if (limit.kind == Limit::Kind::ThroughAll && start.kind == end.kind && !state.bodies.empty() &&
        reach(state.bodies, frame, direction, sign) <= bodyReach && reach(state.bodies, frame, direction, -sign) > bodyReach) {
      return 0.0;
    }
    double far = 0.0;
    if (const auto stopping = planeOf(limit, sign)) {
      const kernel::Frame& plane = *stopping;
      const double crossing = dot(direction, plane.normal);
      if (std::abs(crossing) < 1e-9) {
        throw std::runtime_error("the direction of the extrusion is parallel to the plane it stops at");
      }
      // A plane behind the other limit bounds the sweep from that side: the body lies between the two.
      const double at = dot(minus(plane.origin, frame.origin), plane.normal) / crossing;
      const Limit& other = sign > 0.0 ? start : end;
      const double margin = section.radius / std::abs(crossing) + clearance;
      return sign * (at - (other.kind == Limit::Kind::Value ? other.value : 0.0)) >= 0.0 ? at + sign * margin
                                                                                          : at - sign * margin;
    } else {
      if (state.bodies.empty()) {
        throw std::runtime_error(limit.kind == Limit::Kind::ThroughAll ? "there is no body to go through"
                                                                       : "there is no body to stop at");
      }
      far = reach(state.bodies, frame, direction, sign) + std::abs(limit.offset);
      if (far <= bodyReach) {
        throw std::runtime_error(limit.kind == Limit::Kind::ThroughAll
                                     ? "the body is entirely on the other side of the sketch plane: reverse the direction"
                                     : "there is nothing to stop at on that side of the sketch plane");
      }
    }
    return sign * (far + clearance);
  };
  const double low = bound(start, -1.0);
  const double high = bound(end, 1.0);
  kernel::Solid tool = kernel::Solid::extrude(profile, low, high, prefix, direction, draft);

  const bool untilNext = start.kind == Limit::Kind::UntilNext || end.kind == Limit::Kind::UntilNext;
  Body* early = untilNext ? earlyTarget(ctx, params, section.body) : nullptr;
  if (untilNext && boolean == Boolean::Inferred) {
    // The tool is not known before its limit is, and its limit depends on the
    // boolean: the first stretch of the sweep says whether it enters the body.
    boolean = Boolean::Unite;
    if (early != nullptr) {
      const double from = end.kind == Limit::Kind::UntilNext ? (start.kind == Limit::Kind::Value ? start.value : 0.0)
                                                             : (end.kind == Limit::Kind::Value ? end.value : 0.0);
      const double step = (end.kind == Limit::Kind::UntilNext ? 1.0 : -1.0) * std::min(1.0, std::abs(high - low) / 100.0);
      kernel::Profile plain = profile;
      plain.offset = {};
      const auto probe = kernel::Solid::extrude(plain, from, from + step, prefix, direction);
      if (early->solid.commonVolume(probe) >= 0.5 * probe.volume()) {
        boolean = Boolean::Subtract;
      }
    }
  }

  const std::string startCap = prefix + ":start";
  const std::string endCap = prefix + ":end";
  const auto stop = [&](const Limit& limit, const std::string& anchor, const std::string& cap, double sign, double bounded) {
    const Vec normal = scaled(frame.normal, sign * (leaving > 0.0 ? 1.0 : -1.0));
    const auto landed = [&](const char* refusal) {
      if (tool.extentAlong(frame.origin, normal)[1] >= std::abs(bounded) * std::abs(leaving) - 1e-6) {
        throw std::runtime_error(refusal);
      }
    };
    if (const auto stopping = planeOf(limit, sign)) {
      tool = tool.trimmedAtPlane(*stopping, anchor, cap);
    } else if (limit.kind == Limit::Kind::UntilSelected && !limit.body.empty()) {
      const Body* body = findBody(state.bodies, limit.body);
      if (body == nullptr) {
        throw std::runtime_error("the body it stops at no longer exists");
      }
      std::optional<kernel::Solid> held;
      tool = tool.stoppedAt(obstacleOf(limit, body->solid, sign, held), anchor, cap);
      landed("the section does not land entirely on the selected body");
    } else if (limit.kind == Limit::Kind::UntilSelected && !limit.faces.empty()) {
      Body* owner = nullptr;
      std::vector<std::uint32_t> ids;
      for (const Json& ref : limit.faces) {
        const FacesOn on = ctx.faces(ref, "a face it stops at");
        if (owner != nullptr && on.body != owner) {
          throw std::runtime_error("the faces it stops at are on several bodies: they must be faces of one body");
        }
        owner = on.body;
        ids.insert(ids.end(), on.ids.begin(), on.ids.end());
      }
      std::optional<kernel::Solid> held;
      tool = tool.trimmedAtFaces(obstacleOf(limit, owner->solid, sign, held), ids, anchor, cap);
    } else if (limit.kind == Limit::Kind::UntilSelected) {
      const auto on = ctx.entity(limit.object, kernel::EntityKind::Face, "the face it stops at");
      std::optional<kernel::Solid> held;
      tool = tool.trimmedAtFace(obstacleOf(limit, on.body->solid, sign, held), on.id, anchor, cap);
    } else if (limit.kind == Limit::Kind::UntilNext) {
      if (boolean == Boolean::Subtract || boolean == Boolean::Intersect) {
        if (early == nullptr) {
          throw std::runtime_error("the part has several bodies: say which body is the target");
        }
        tool = tool.firstLumpInside(early->solid, anchor, cap);
        return;
      }
      for (const Body& body : state.bodies) {
        if (early == nullptr || &body == early) {
          tool = tool.stoppedAt(body.solid, anchor, cap);
        }
      }
      landed("the section does not land entirely on the body: part of it meets nothing in that direction");
    }
  };
  stop(end, startCap, endCap, 1.0, high);
  stop(start, endCap, startCap, -1.0, low);

  std::vector<kernel::Solid> tools;
  tools.push_back(std::move(tool));
  combine(ctx, std::move(tools), boolean, params, section.body);
}

// A solid turned from open chains whose two ends each lie on the axis: the axis closes each chain, with a
// segment that sweeps no face. Closed loops beside them are kept as they are.
kernel::Profile closedByAxis(const Json& params, const kernel::Profile& profile, const kernel::Axis& axis) {
  if (params.value("bodyType", "solid") != "solid" || !profile.regions.empty() || !profile.wires.empty() ||
      profile.offset.kind != kernel::ProfileOffset::Kind::None) {
    return profile;
  }
  const kernel::ProfileChains chains = kernel::profileChains(profile);
  if (chains.open == 0) {
    return profile;
  }
  const Vec along = unit(axis.direction, "the axis of the revolution");
  const auto offAxis = [&](const std::array<double, 2>& p) {
    const Vec at = minus(plus(profile.frame.origin, plus(scaled(profile.frame.x, p[0]), scaled(profile.frame.y, p[1]))), axis.point);
    return length(minus(at, scaled(along, dot(at, along))));
  };
  for (const auto& [a, b] : chains.openEnds) {
    if (offAxis(a) > 1e-7 || offAxis(b) > 1e-7 || std::hypot(a[0] - b[0], a[1] - b[1]) < 1e-7) {
      return profile;
    }
  }
  kernel::Profile closed = profile;
  std::uint32_t entity = 0;
  for (const kernel::ProfileCurve& curve : profile.curves) {
    entity = std::max(entity, curve.entity + 1);
  }
  for (const auto& [a, b] : chains.openEnds) {
    kernel::ProfileCurve segment;
    segment.kind = kernel::ProfileCurve::Kind::Line;
    segment.entity = entity++;
    segment.a = b;
    segment.b = a;
    closed.curves.push_back(segment);
  }
  return closed;
}

void applyRevolve(Context& ctx) {
  const Json& params = ctx.feature.params;
  const SweptSection section = sectionOf(ctx, params);
  const kernel::Axis axis = ctx.axis(params.at("axis"), "the axis of the revolution");
  const kernel::Profile profile = closedByAxis(params, section.profile, axis);
  const std::string prefix = "revolve:" + ctx.tag();

  const auto selected = [&](const char* key) {
    return params.contains(key) && params[key].is_object() && params[key].value("type", "value") == "untilSelected";
  };
  const auto angle = [&](const char* key, double fallback) {
    if (!params.contains(key)) {
      return fallback;
    }
    if (!params[key].is_object()) {
      return ctx.num(params, key);
    }
    if (params[key].value("type", "value") != "value") {
      throw std::invalid_argument("the limit of a revolution is a value or untilSelected");
    }
    return ctx.num(params[key], "value", std::string(key) + ".");
  };
  // A turn stopped at a face is swept almost all the way round and cut there:
  // a full turn would have no cap to tell its two ends apart.
  constexpr double almostRound = 359.5;
  const auto stopAt = [&](kernel::Solid& tool, const Json& limit, const std::string& anchor, const std::string& cap) {
    if (limit.contains("body")) {
      const Body* body = findBody(ctx.state.bodies, bodyNameOf(limit["body"]));
      if (body == nullptr) {
        throw std::runtime_error("the body it stops at no longer exists");
      }
      const double whole = tool.volume();
      tool = tool.stoppedAt(body->solid, anchor, cap);
      if (tool.volume() >= whole - 1e-9 * whole) {
        throw std::runtime_error("the section does not meet the selected body");
      }
      return;
    }
    const Json& face = limit.at("face");
    if (face.value("type", "") == "face") {
      const auto on = ctx.entity(face, kernel::EntityKind::Face, "the face it stops at");
      tool = tool.trimmedAtFace(on.body->solid, on.id, anchor, cap);
    } else {
      tool = tool.trimmedAtPlane(ctx.plane(face, "the plane it stops at"), anchor, cap);
    }
  };
  std::vector<kernel::Solid> tools;
  if (sweepsSheet(ctx, params, profile)) {
    if (selected("start") || selected("end")) {
      throw std::invalid_argument("the limits of a revolved sheet are values");
    }
    tools.push_back(kernel::Solid::revolveSheet(profile, axis, angle("start", 0.0), angle("end", 360.0), prefix));
    combine(ctx, std::move(tools), Boolean::None, params, section.body);
    return;
  }
  if (selected("start") && selected("end")) {
    throw std::invalid_argument("only one limit of a revolution can stop at a face");
  }
  if (selected("end")) {
    const double start = angle("start", 0.0);
    auto tool = kernel::Solid::revolve(profile, axis, start, start + almostRound, prefix);
    stopAt(tool, params["end"], prefix + ":start", prefix + ":end");
    tools.push_back(std::move(tool));
  } else if (selected("start")) {
    const double end = angle("end", 0.0);
    auto tool = kernel::Solid::revolve(profile, axis, end - almostRound, end, prefix);
    stopAt(tool, params["start"], prefix + ":end", prefix + ":start");
    tools.push_back(std::move(tool));
  } else {
    tools.push_back(kernel::Solid::revolve(profile, axis, angle("start", 0.0), angle("end", 360.0), prefix));
  }
  combine(ctx, std::move(tools), booleanOf(params, Boolean::None), params, section.body);
}

void applySweep(Context& ctx) {
  const Json& params = ctx.feature.params;
  const SweptSection section = sectionOf(ctx, params);
  const Wire guide = ctx.wires(params.at("guide"), "the guide");
  std::vector<kernel::Solid> tools;
  tools.push_back(kernel::Solid::sweep(section.profile, guide.curve, "sweep:" + ctx.tag()));
  combine(ctx, std::move(tools), booleanOf(params, Boolean::None), params, section.body);
}

void applyTube(Context& ctx) {
  const Json& params = ctx.feature.params;
  const Wire path = ctx.wires(params.at("path"), "the path");
  std::vector<kernel::Solid> tools;
  tools.push_back(kernel::Solid::tube(path.curve, ctx.num(params, "outerDiameter"), ctx.numOr(params, "innerDiameter", 0.0),
                                      "tube:" + ctx.tag()));
  combine(ctx, std::move(tools), booleanOf(params, Boolean::None), params, "");
}

// ISO 7721 heads take the countersink of ISO 15065; an ISO 10642 head one as wide as its theoretical
// head, so that it sits flush.
double countersinkOf(const standards::MetricSize& size, const std::string& screwType) {
  if (screwType == "ISO 7721") {
    if (!(size.countersink > 0.0)) {
      throw std::invalid_argument("the countersinks of ISO 15065 stop at M10: " + size.name + " has none; give its diameter with the fit custom");
    }
    return size.countersink;
  }
  if (screwType != "ISO 10642") {
    throw std::invalid_argument("the screw type of a countersunk clearance hole is ISO 7721 or ISO 10642");
  }
  for (const auto& table : protocol::library::fastenerTables()) {
    if (table.standard != screwType) continue;
    for (const auto& entry : table.sizes) {
      if (entry.size == size.name) return entry.values.at("dk");
    }
  }
  throw std::invalid_argument("ISO 10642 has no " + size.name + " screw");
}

// The parameters of a hole with the sizes its type reads from the standards
// written in: what is left is a general hole. `thread` receives what a threaded
// hole records on its wall.
Json standardHole(Context& ctx, Json& thread) {
  Json params = ctx.feature.params;
  const std::string type = params.value("type", "general");
  if (type == "general") {
    return params;
  }
  if (params.value("standard", "ISO") != "ISO") {
    throw std::invalid_argument("the only standard of holes is ISO");
  }
  Json& read = ctx.feature.info["standard"];
  if (type == "screwClearance") {
    const auto designation = standards::metricThread(params.at("size").get<std::string>());
    const standards::MetricSize& size = *designation.size;
    if (size.clearance[0] <= 0.0) {
      throw std::invalid_argument("\"" + params.at("size").get<std::string>() + "\" is not a metric size of the table");
    }
    const std::string fit = params.value("fit", "normal");
    const std::string form = params.value("form", "simple");
    if (fit != "custom") {
      const int series = fit == "close" ? 0 : fit == "normal" ? 1 : fit == "loose" ? 2 : -1;
      if (series < 0) {
        throw std::invalid_argument("the fit of a clearance hole is close, normal, loose or custom");
      }
      params["diameter"] = size.clearance[static_cast<std::size_t>(series)];
      if (form == "counterbored") {
        params["cboreDiameter"] = size.counterbore;
        params["cboreDepth"] = standards::counterboreDepthOf(size);
      } else if (form == "countersunk") {
        params["csinkDiameter"] = countersinkOf(size, params.value("screwType", "ISO 7721"));
        params["csinkAngle"] = 90.0;
      } else if (form != "simple") {
        throw std::invalid_argument("a screw clearance hole is simple, counterbored or countersunk");
      }
    }
    read = {{"size", size.name}, {"fit", fit}, {"screwDiameter", size.diameter}};
    if (form == "countersunk") read["screwType"] = params.value("screwType", "ISO 7721");
    return params;
  }
  if (type == "threaded") {
    // Without a size, a thread the table does not hold, entered by hand with its tap drill.
    const bool entered = !params.contains("size");
    std::string callout;
    double major = 0.0;
    double pitch = 0.0;
    double minor = 0.0;
    double tableDrill = 0.0;
    if (entered) {
      callout = params.value("callout", "");
      major = ctx.num(params, "majorDiameter");
      pitch = ctx.num(params, "pitch");
      minor = params.contains("minorDiameter") ? ctx.num(params, "minorDiameter") : major - standards::minorFactor(true) * pitch;
      if (!(pitch > 0.0 && minor > 0.0 && minor < major)) {
        throw std::invalid_argument("a thread has a pitch, and a minor diameter less than its major diameter");
      }
    } else {
      const auto designation = standards::metricThread(params.at("size").get<std::string>());
      callout = designation.callout;
      major = designation.size->diameter;
      pitch = designation.pitch;
      minor = standards::minorDiameterOf(designation, true);
      tableDrill = standards::tapDrillOf(designation);
    }
    if (params.value("form", "simple") != "simple") {
      throw std::invalid_argument("a threaded hole is simple");
    }
    params["form"] = "simple";
    const double tapDrill = entered || params.contains("tapDrill") ? ctx.num(params, "tapDrill") : tableDrill;
    // Below the minor diameter of the nut (ISO 68-1) the source refuses the hole, and past the major diameter
    // nothing would be left to tap.
    if (!(tapDrill >= minor - 1e-9 && tapDrill <= major + 1e-9)) {
      throw std::invalid_argument("the tap drill of " + (callout.empty() ? std::string("the thread") : callout) + " lies from its minor to its major diameter");
    }
    params["diameter"] = tapDrill;
    const std::string handedness = params.value("handedness", "right");
    if (handedness != "right" && handedness != "left") {
      throw std::invalid_argument("a thread is right-handed or left-handed");
    }
    const std::string depthType = params.value("threadDepthType", "full");
    static const std::map<std::string, double> multiples = {{"1.0x", 1.0}, {"1.5x", 1.5}, {"2.0x", 2.0}, {"2.5x", 2.5}, {"3.0x", 3.0}};
    thread = {{"callout", callout},
              {"form", "metric"},
              {"internal", true},
              {"majorDiameter", major},
              {"minorDiameter", minor},
              {"tapDrill", tapDrill},
              {"pitch", pitch},
              {"angle", 60.0},
              {"starts", 1},
              {"handedness", handedness},
              {"full", depthType == "full"}};
    if (depthType == "custom") {
      thread["length"] = ctx.num(params, "threadDepth");
    } else if (const auto found = multiples.find(depthType); found != multiples.end()) {
      thread["length"] = found->second * major;
    } else if (depthType != "full") {
      throw std::invalid_argument("the depth of a thread is full, custom, or 1.0x, 1.5x, 2.0x, 2.5x or 3.0x its diameter");
    }
    if (thread.contains("length") && !(thread["length"].get<double>() > 0.0)) {
      throw std::invalid_argument("the depth of a thread must be strictly positive");
    }
    read = {{"size", callout}, {"tapDrill", tapDrill}};
    return params;
  }
  throw std::invalid_argument("unknown type of hole: " + type);
}

void applyHole(Context& ctx) {
  Json thread;
  const Json standardised = standardHole(ctx, thread);
  const Json& params = standardised;
  State& state = ctx.state;
  if (state.bodies.empty()) {
    throw std::runtime_error("there is no body to drill");
  }
  // The holes are at `points`, a list of points and of rules of points; or at
  // every free point of `sketch`. The sketch, given or the one all the points
  // are of, says which way they go when nothing else does.
  std::vector<Spot> centres;
  const SolvedSketch* sketched = nullptr;
  if (params.contains("points")) {
    centres = ctx.spots(params["points"], "points");
    const bool one = !centres.empty() && centres.front().sketch != 0 &&
                     std::all_of(centres.begin(), centres.end(), [&](const Spot& spot) { return spot.sketch == centres.front().sketch; });
    sketched = params.contains("sketch") ? &ctx.sketchOf(params["sketch"].get<std::uint32_t>()) : one ? &ctx.sketchOf(centres.front().sketch) : nullptr;
  } else {
    const auto id = params.at("sketch").get<std::uint32_t>();
    sketched = &ctx.sketchOf(id);
    for (const sketch::Entity& free : freePoints(sketched->sketch)) {
      centres.push_back({std::to_string(free.id), lifted(sketched->frame, free.x, free.y), id});
    }
  }
  if (centres.empty()) {
    throw std::runtime_error("its sketch has no free point to drill at");
  }
  const std::string onBody = sketched != nullptr ? sketched->body : "";
  const Boolean boolean = booleanOf(params, Boolean::Subtract);
  if (boolean != Boolean::Subtract && boolean != Boolean::None) {
    throw std::invalid_argument("a hole is subtracted, or kept as a body with the boolean none");
  }
  Body* target = earlyTarget(ctx, params, onBody);
  // What a hole is measured against when the part has several bodies and none is named.
  const auto reachFrom = [&](const Vec& base, const Vec& axis) {
    double far = std::numeric_limits<double>::lowest();
    for (const Body& body : state.bodies) {
      if (target == nullptr || &body == target) {
        far = std::max(far, body.solid.extentAlong(base, axis)[1]);
      }
    }
    return far;
  };

  // The first documents had `depthType` and flat-bottomed holes; `depthLimit` is list.
  const bool legacy = !params.contains("depthLimit");
  const std::string limit = legacy ? (params.value("depthType", "through") == "through" ? "throughBody" : "value")
                                   : params["depthLimit"].get<std::string>();
  if (limit != "throughBody" && limit != "value" && limit != "untilNext" && limit != "untilSelected") {
    throw std::invalid_argument("unknown depth limit: " + limit);
  }
  const std::string form = params.value("form", "simple");
  const double radius = ctx.num(params, "diameter") / 2.0;
  if (!(radius > 0.0)) {
    throw std::invalid_argument("the diameter of a hole must be strictly positive");
  }
  const bool measured = limit == "value";
  const double depth = measured ? ctx.num(params, "depth") : 0.0;
  const double tipAngle = measured && form != "tapered" ? ctx.numOr(params, "tipAngle", legacy ? 0.0 : 118.0) : 0.0;
  if (tipAngle < 0.0 || tipAngle >= 180.0) {
    throw std::invalid_argument("the tip angle of a hole lies between 0 and 180 degrees");
  }
  const double tip = tipAngle > 0.0 ? radius / std::tan(tipAngle / 2.0 * degree) : 0.0;
  const bool toTip = params.value("depthTo", "cylinderBottom") == "coneTip";

  const bool extendStart = params.value("extendStart", false);
  struct Chamfer {
    double radius = 0.0;
    double length = 0.0;
  };
  // A cone opening `opened` at a mouth of the hole, `angle` from the face, out to `diameter` or to
  // the bore widened by `offset` on each side.
  const auto chamferOf = [&](const char* key, double opened) -> std::optional<Chamfer> {
    if (!params.contains(key)) {
      return std::nullopt;
    }
    const Json& given = params[key];
    const std::string prefix = std::string(key) + ".";
    if (!given.is_object() || given.contains("offset") == given.contains("diameter")) {
      throw std::invalid_argument(std::string("the ") + key + " of a hole is given by its offset or its diameter");
    }
    const double wide = given.contains("offset") ? opened + ctx.num(given, "offset", prefix) : ctx.num(given, "diameter", prefix) / 2.0;
    const double angle = ctx.numOr(given, "angle", 45.0, prefix);
    if (!(angle > 0.0 && angle < 90.0)) {
      throw std::invalid_argument("the angle of a hole chamfer lies between 0 and 90 degrees");
    }
    if (!(wide > opened + 1e-9)) {
      throw std::invalid_argument("a hole chamfer is wider than the bore it opens");
    }
    return Chamfer{wide, (wide - opened) * std::tan(angle * degree)};
  };
  if ((form == "countersunk" || form == "tapered") && params.contains("startChamfer")) {
    throw std::invalid_argument("a countersunk or tapered hole has no start chamfer");
  }
  if (params.contains("endChamfer") && (limit == "untilSelected" || form == "tapered")) {
    throw std::invalid_argument("a hole up to a selected object, or tapered, has no end chamfer");
  }
  const auto endChamfer = chamferOf("endChamfer", radius);
  // A relief widens the mouth of the hole to its depth: a simple hole to `diameter`, closing to the bore
  // at `angle` included; a countersunk one at the diameter of the countersink, which it moves down.
  struct Relief {
    double radius = 0.0;
    double depth = 0.0;
    double floor = 0.0;
  };
  const std::optional<Relief> relief = [&]() -> std::optional<Relief> {
    if (!params.contains("relief")) {
      return std::nullopt;
    }
    const Json& given = params["relief"];
    if (form != "simple" && form != "countersunk") {
      throw std::invalid_argument("only a simple or countersunk hole has a relief");
    }
    if (params.contains("startChamfer")) {
      throw std::invalid_argument("a hole with a relief has no start chamfer");
    }
    if (!given.is_object()) {
      throw std::invalid_argument("the relief of a hole is given by its depth");
    }
    Relief out;
    out.depth = ctx.num(given, "depth", "relief.");
    if (!(out.depth > 0.0)) {
      throw std::invalid_argument("the depth of a relief must be strictly positive");
    }
    if (form == "countersunk") {
      if (given.contains("diameter") || given.contains("angle")) {
        throw std::invalid_argument("the relief of a countersunk hole has the diameter of its countersink and no angle");
      }
      out.radius = ctx.num(params, "csinkDiameter") / 2.0;
      return out;
    }
    out.radius = ctx.num(given, "diameter", "relief.") / 2.0;
    const double angle = ctx.numOr(given, "angle", 118.0, "relief.");
    if (!(out.radius > radius + 1e-9)) {
      throw std::invalid_argument("a relief is wider than its hole");
    }
    if (!(angle > 0.0 && angle <= 180.0)) {
      throw std::invalid_argument("the angle of a relief lies between 0 and 180 degrees");
    }
    out.floor = angle < 180.0 ? (out.radius - radius) / std::tan(angle / 2.0 * degree) : 0.0;
    return out;
  }();
  // The half-outline of the tool from its start, where the opening is, to the
  // given length of its main bore. `back` is how far the opening is carried
  // backwards from the point, at its full width, to clear what lies behind.
  // `exit`, with an end chamfer, is where the bore leaves the body; `flare`, on a face tilted to the
  // axis, is how far the cone then runs to clear it.
  const auto outline = [&](double bore, double back, std::optional<double> exit, bool bare = false, std::optional<double> flare = std::nullopt) {
    std::vector<kernel::OutlinePoint> points{{0.0, -back, "start"}};
    double shoulder = 0.0;
    // The start chamfer opens the counterbore when there is one, else the bore.
    const auto startChamfer = [&](double opened, double within) {
      const auto chamfer = bare ? std::nullopt : chamferOf("startChamfer", opened);
      if (!chamfer) {
        return 0.0;
      }
      if (!(within > chamfer->length + 1e-9)) {
        throw std::invalid_argument("the start chamfer is deeper than what it opens");
      }
      if (back > 0.0) {
        points.push_back({chamfer->radius, -back, "extension"});
      }
      points.push_back({chamfer->radius, 0.0, "startChamfer"});
      return chamfer->length;
    };
    if (form == "counterbored") {
      const double wide = ctx.num(params, "cboreDiameter") / 2.0;
      shoulder = ctx.num(params, "cboreDepth");
      if (!(wide > radius) || !(shoulder > 0.0)) {
        throw std::invalid_argument("a counterbore is wider than its hole and has a depth");
      }
      const double chamfered = startChamfer(wide, shoulder);
      points.push_back({wide, chamfered > 0.0 ? chamfered : -back, "cbore"});
      points.push_back({wide, shoulder, "cboreFloor"});
    } else if (form == "simple" && relief) {
      points.push_back({relief->radius, -back, "relief"});
      points.push_back({relief->radius, relief->depth, "reliefFloor"});
      shoulder = relief->depth + relief->floor;
    } else if (form == "simple") {
      shoulder = startChamfer(radius, bore);
    } else if (form == "countersunk") {
      const double wide = ctx.num(params, "csinkDiameter") / 2.0;
      const double angle = ctx.numOr(params, "csinkAngle", 90.0);
      if (!(wide > radius) || !(angle > 0.0 && angle < 180.0)) {
        throw std::invalid_argument("a countersink is wider than its hole, with an angle between 0 and 180 degrees");
      }
      const double sunk = relief ? relief->depth : 0.0;
      shoulder = sunk + (wide - radius) / std::tan(angle / 2.0 * degree);
      if (relief) {
        points.push_back({wide, -back, "relief"});
      } else if (back > 0.0) {
        points.push_back({wide, -back, "extension"});
      }
      points.push_back({wide, sunk, "csink"});
    } else if (form != "simple" && form != "tapered") {
      throw std::invalid_argument("unknown form of hole: " + form);
    }
    if (!(bore > shoulder + 1e-9)) {
      throw std::invalid_argument("the hole is not deep enough for its " +
                                  std::string(form == "counterbored" ? "counterbore" : relief ? "relief" : "countersink"));
    }
    if (form == "tapered" && back > 0.0) {
      points.push_back({radius, -back, "extension"});
    }
    points.push_back({radius, form == "simple" && shoulder == 0.0 ? -back : shoulder, "wall"});
    if (exit && endChamfer) {
      if (!(*exit - endChamfer->length > shoulder + 1e-9)) {
        throw std::invalid_argument("the end chamfer reaches what opens the hole");
      }
      const double narrow = *exit - endChamfer->length;
      points.push_back({radius, narrow, "endChamfer"});
      if (flare) {
        points.push_back({radius + (*flare - narrow) * (endChamfer->radius - radius) / endChamfer->length, *flare, "end"});
        points.push_back({0.0, *flare, ""});
      } else {
        points.push_back({endChamfer->radius, *exit, "endExtension"});
        points.push_back({endChamfer->radius, bore, "end"});
        points.push_back({0.0, bore, ""});
      }
    } else if (form == "tapered") {
      const double narrow = radius - bore * std::tan(ctx.num(params, "taperAngle") / 2.0 * degree);
      if (!(narrow > 1e-9)) {
        throw std::invalid_argument("the taper closes the hole before its depth");
      }
      points.push_back({narrow, bore, "end"});
      points.push_back({0.0, bore, ""});
    } else if (tip > 0.0) {
      points.push_back({radius, bore, "tip"});
      points.push_back({0.0, bore + tip, ""});
    } else {
      points.push_back({radius, bore, "end"});
      points.push_back({0.0, bore, ""});
    }
    return points;
  };

  struct Drilling {
    std::vector<kernel::Solid> tools;
    std::vector<double> removed;
    std::vector<kernel::Axis> axes;
    std::vector<std::optional<kernel::Solid>> bare;
    std::vector<std::optional<kernel::Solid>> behind;
    double total = 0.0;
  };
  const auto pointAt = [&](const Spot& centre) { return centre.at; };
  const auto prefixOf = [&](const Spot& centre) { return "hole:" + ctx.tag() + ":" + centre.key; };
  struct Tilted {
    double first = 0.0;
    double flare = 0.0;
  };
  // The bore leaving by a flat face tilted to its axis, its rim reaching `last` at the farthest: the end
  // chamfer is measured from the nearest point of the rim, and its cone runs on until it has left the face.
  // None on a square face, or on one steeper than the cone, which would never leave it.
  const auto tiltedExit = [&](const Vec& base, const Vec& axis, double last) -> std::optional<Tilted> {
    if (!endChamfer) {
      return std::nullopt;
    }
    const double slope = endChamfer->length / (endChamfer->radius - radius);
    for (const Body& body : state.bodies) {
      if (target != nullptr && &body != target) {
        continue;
      }
      const auto count = static_cast<std::uint32_t>(body.solid.faceNames().size());
      for (std::uint32_t face = 1; face <= count; ++face) {
        const auto plane = body.solid.planarFaceFrame(face);
        if (!plane) {
          continue;
        }
        const double along = dot(plane->normal, axis);
        if (!(along > 1e-9)) {
          continue;
        }
        const double centre = dot(minus(plane->origin, base), plane->normal) / along;
        const double tilt = std::sqrt(std::max(0.0, 1.0 - along * along)) / along;
        if (!(tilt * radius > 1e-6) || !(tilt < slope) || std::abs(centre + tilt * radius - last) > 1e-5) {
          continue;
        }
        const Vec crossing{base[0] + centre * axis[0], base[1] + centre * axis[1], base[2] + centre * axis[2]};
        const auto nearest = body.solid.nearestFace(crossing);
        if (nearest.face != face || length(minus(nearest.point, crossing)) > 1e-6) {
          continue;
        }
        const double first = centre - tilt * radius;
        const double narrow = first - endChamfer->length;
        // The radius at which the cone leaves the face, and a hundredth of the chamfer beyond it.
        const double out = (centre - narrow + slope * radius) / (slope - tilt) + 0.01 * (endChamfer->radius - radius);
        return Tilted{first, narrow + slope * (out - radius)};
      }
    }
    return std::nullopt;
  };
  // The tool at one point, drilling along an axis; empty when a hole that must
  // go through or up to something finds nothing on that side.
  const auto toolAt = [&](const Spot& centre, const Vec& base, const Vec& axis) -> std::optional<kernel::Solid> {
    const std::string prefix = prefixOf(centre);
    double back = 0.0;
    if (extendStart) {
      const double behind = reachFrom(base, scaled(axis, -1.0));
      back = behind > bodyReach ? behind + clearance : 0.0;
    }
    // The end chamfer opens where the bore last leaves the material it drills.
    const auto exitOf = [&](double bore) -> std::optional<double> {
      std::optional<double> exit;
      const auto plain = kernel::Solid::revolvedOutline({base, axis}, outline(bore, back, std::nullopt), prefix);
      for (const Body& body : state.bodies) {
        if ((target == nullptr || &body == target) && body.solid.commonVolume(plain) > nothingRemoved) {
          const double last = body.solid.intersected(plain).extentAlong(base, axis)[1];
          exit = std::max(exit.value_or(last), last);
        }
      }
      return exit;
    };
    if (measured) {
      const double bore = toTip ? depth - tip : depth;
      if (!(bore > 0.0)) {
        throw std::invalid_argument("the depth of a hole must be strictly positive, and greater than its tip when measured to it");
      }
      std::optional<double> exit;
      // A hole of a given depth has its end chamfer only where its bore comes out of the body before its
      // bottom; a blind one keeps none, as the source does.
      if (endChamfer) {
        exit = exitOf(bore);
        if (exit && !(*exit < bore - 1e-6)) {
          // A bore whose bottom lies on the face it comes out of opens there too.
          const auto past = exitOf(bore + clearance);
          exit = past && *past < bore + 1e-6 ? std::optional<double>(bore) : std::nullopt;
        }
      }
      if (const auto tilted = exit ? tiltedExit(base, axis, *exit) : std::nullopt) {
        return kernel::Solid::revolvedOutline({base, axis}, outline(bore, back, tilted->first, false, tilted->flare), prefix);
      }
      return kernel::Solid::revolvedOutline({base, axis}, outline(exit && !(*exit < bore) ? bore + clearance : bore, back, exit), prefix);
    }
    double far = reachFrom(base, axis);
    if (limit == "untilSelected" && params.at("until").value("type", "") != "face") {
      const kernel::Frame plane = ctx.plane(params["until"], "the plane it stops at");
      const double crossing = dot(axis, plane.normal);
      far = std::abs(crossing) < 1e-9 ? -1.0
                                      : dot(minus(plane.origin, base), plane.normal) / crossing +
                                            2.0 * std::max(radius, ctx.numOr(params, "cboreDiameter", 0.0)) / std::abs(crossing);
    }
    if (far <= bodyReach) {
      return std::nullopt;
    }
    if (limit == "untilNext" && target == nullptr) {
      throw std::runtime_error("the part has several bodies: say which body is the target");
    }
    std::optional<double> exit;
    if (endChamfer && limit == "untilNext") {
      // The first stretch of material only: what the plain bore leaves last may lie beyond a gap.
      const auto plain = kernel::Solid::revolvedOutline({base, axis}, outline(far + clearance, back, std::nullopt), prefix);
      exit = plain.firstLumpInside(target->solid, prefix + ":start", prefix + ":end").extentAlong(base, axis)[1];
    } else if (endChamfer) {
      exit = exitOf(far + clearance);
    }
    std::optional<double> flare;
    if (const auto tilted = exit && limit == "throughBody" ? tiltedExit(base, axis, *exit) : std::nullopt) {
      exit = tilted->first;
      flare = tilted->flare;
    }
    auto tool = kernel::Solid::revolvedOutline({base, axis}, outline(far + clearance, back, exit, false, flare), prefix);
    if (limit == "untilSelected") {
      if (params["until"].value("type", "") == "face") {
        const auto on = ctx.entity(params["until"], kernel::EntityKind::Face, "the face it stops at");
        tool = tool.trimmedAtFace(on.body->solid, on.id, prefix + ":start", prefix + ":end");
      } else {
        tool = tool.trimmedAtPlane(ctx.plane(params["until"], "the plane it stops at"), prefix + ":start", prefix + ":end");
      }
    } else if (limit == "untilNext") {
      tool = tool.firstLumpInside(target->solid, prefix + ":start", prefix + ":end");
    }
    return tool;
  };
  const auto removedBy = [&](const kernel::Solid& tool) {
    double removed = 0.0;
    for (const Body& body : state.bodies) {
      if (target == nullptr || &body == target) {
        removed = std::max(removed, body.solid.commonVolume(tool));
      }
    }
    return removed;
  };
  const auto drilling = [&](const std::function<std::optional<kernel::Axis>(const Spot&)>& axisAt) {
    Drilling result;
    for (const auto& centre : centres) {
      const auto axis = axisAt(centre);
      auto tool = axis ? toolAt(centre, axis->point, axis->direction) : std::nullopt;
      if (!tool) {
        return Drilling{};
      }
      result.removed.push_back(removedBy(*tool));
      // What a copy of the hole starting inside the material cuts: no extension behind the start, no start
      // chamfer. Only for a hole that itself opens on a face: one started inside is carried back to its surface.
      kernel::Solid probe = kernel::Solid::cylinder(axis->point, scaled(axis->direction, -1.0), radius, clearance, prefixOf(centre));
      if (measured && (extendStart || params.contains("startChamfer")) &&
          !(removedBy(probe) > 0.5 * probe.volume())) {
        const double bore = toTip ? depth - tip : depth;
        result.bare.emplace_back(kernel::Solid::revolvedOutline(*axis, outline(bore, 0.0, std::nullopt, true), prefixOf(centre)));
        result.behind.emplace_back(std::move(probe));
      } else {
        result.bare.emplace_back();
        result.behind.emplace_back();
      }
      result.axes.push_back(*axis);
      result.total += result.removed.back();
      result.tools.push_back(std::move(*tool));
    }
    return result;
  };
  const auto alongNormal = [&](double sign) {
    if (sketched == nullptr) {
      throw std::invalid_argument("the points of the holes are not those of one sketch: say which way they go, along an axis or normalToFace");
    }
    return drilling([&, sign](const Spot& centre) {
      return std::optional(kernel::Axis{pointAt(centre), scaled(sketched->frame.normal, sign)});
    });
  };

  Drilling chosen;
  std::string nothing = "nothing would be drilled: the body is not on that side of the sketch";
  const Json given = params.value("direction", Json(0));
  if (given.is_number_integer()) {
    const int asked = given.get<int>();
    if (asked < -1 || asked > 1) {
      throw std::invalid_argument("the direction of a hole is 1, -1 or 0");
    }
    // Left to the engine, a hole goes where the body is; against the normal of
    // its sketch if the body is on both sides, as from a face of the body.
    chosen = alongNormal(asked != 0 ? asked : -1.0);
    if (asked == 0 && !(chosen.total > nothingRemoved)) {
      chosen = alongNormal(1.0);
    }
    if (asked == 0) {
      nothing = "the body is not under the points of the sketch, on either side of its plane";
    }
  } else if (given.is_string()) {
    if (given.get<std::string>() != "normalToFace") {
      throw std::invalid_argument("unknown direction of hole: " + given.get<std::string>());
    }
    // Each hole enters the face its point was placed on, else the face nearest to its point, along the normal there.
    chosen = drilling([&](const Spot& centre) -> std::optional<kernel::Axis> {
      const Vec at = pointAt(centre);
      if (centre.outward) {
        return kernel::Axis{at, scaled(*centre.outward, -1.0)};
      }
      std::optional<kernel::Solid::NearestFace> nearest;
      double least = std::numeric_limits<double>::max();
      for (const Body& body : state.bodies) {
        if (target != nullptr && &body != target) {
          continue;
        }
        const auto candidate = body.solid.nearestFace(at);
        const double away = length(minus(candidate.point, at));
        if (away < least) {
          least = away;
          nearest = candidate;
        }
      }
      return kernel::Axis{at, scaled(nearest.value().normal, -1.0)};
    });
    nothing = "nothing would be drilled along the normals of the faces under the points";
  } else {
    const Vec along = unit(ctx.axis(given, "the direction of the hole").direction, "the direction of the hole");
    chosen = drilling([&](const Spot& centre) { return std::optional(kernel::Axis{pointAt(centre), along}); });
    nothing = "nothing would be drilled: the body is not in that direction from the points";
  }
  if (!(chosen.total > nothingRemoved)) {
    throw std::runtime_error(nothing);
  }
  const bool skipMisses = params.value("skipMisses", false);
  for (std::size_t k = 0; k < chosen.tools.size() && !skipMisses; ++k) {
    if (!(chosen.removed[k] > nothingRemoved)) {
      throw std::runtime_error("the hole at point " + centres[k].key + " does not meet the body");
    }
  }
  Json skipped = Json::array();
  for (std::size_t k = chosen.tools.size(); k-- > 0;) {
    if (chosen.removed[k] > nothingRemoved) {
      continue;
    }
    skipped.insert(skipped.begin(), centres[k].key);
    const auto at = static_cast<std::ptrdiff_t>(k);
    centres.erase(centres.begin() + at);
    chosen.tools.erase(chosen.tools.begin() + at);
    chosen.removed.erase(chosen.removed.begin() + at);
    chosen.bare.erase(chosen.bare.begin() + at);
    chosen.behind.erase(chosen.behind.begin() + at);
    chosen.axes.erase(chosen.axes.begin() + at);
  }
  if (!skipped.empty()) {
    ctx.feature.info["skipped"] = skipped;
  }
  if (!thread.is_null() && thread.contains("length") && measured && thread["length"].get<double>() > (toTip ? depth - tip : depth) + 1e-9) {
    throw std::invalid_argument("the thread is deeper than the hole it is cut in");
  }
  const std::size_t drilledTools = chosen.tools.size();
  combine(ctx, std::move(chosen.tools), boolean, params, onBody, true);
  if (auto& entries = state.tools[ctx.feature.id]; boolean == Boolean::Subtract && entries.size() == drilledTools) {
    for (std::size_t k = 0; k < drilledTools; ++k) {
      entries[k].bare = std::move(chosen.bare[k]);
      entries[k].behind = std::move(chosen.behind[k]);
    }
  }
  for (std::size_t k = 0; k < centres.size(); ++k) {
    const kernel::Axis& axis = chosen.axes[k];
    state.drills.push_back({{"faces", Json::array({prefixOf(centres[k]) + ":wall"})}, {"start", axis.point}, {"end", plus(axis.point, axis.direction)}});
  }
  if (!thread.is_null()) {
    // The thread is symbolic: the wall stays at the tap drill and carries what the thread is.
    Json walls = Json::array();
    for (const Spot& centre : centres) {
      walls.push_back(prefixOf(centre) + ":wall");
    }
    thread["faces"] = walls;
    thread["feature"] = ctx.feature.id;
    if (!thread.contains("length")) {
      // Full: as long as the wall the first hole left in its body.
      for (const Body& body : state.bodies) {
        const auto drilled = facesDesignated(body.solid, walls.front().get<std::string>());
        if (drilled.empty()) {
          continue;
        }
        const auto wall = body.solid.faceGeometry(drilled.front());
        double low = std::numeric_limits<double>::max();
        double high = std::numeric_limits<double>::lowest();
        for (const std::uint32_t id : drilled) {
          const auto extent = body.solid.faceExtentAlong(id, wall.point, wall.direction);
          low = std::min(low, extent[0]);
          high = std::max(high, extent[1]);
        }
        thread["length"] = high - low;
        break;
      }
    }
    ctx.feature.info["thread"] = thread;
    state.threads.push_back(thread);
  }
}

// The corner of lowest coordinates and the lengths of a block given by two corners.
void applyBlock(Context& ctx) {
  const Json& params = ctx.feature.params;
  const auto type = params.value("type", "originAndEdgeLengths");
  Vec origin = params.contains("origin") ? ctx.point(params["origin"], "origin") : Vec{0.0, 0.0, 0.0};
  Vec size{};
  if (type == "originAndEdgeLengths") {
    size = {ctx.num(params, "dx"), ctx.num(params, "dy"), ctx.num(params, "dz")};
  } else if (type == "twoPointsAndHeight" || type == "twoDiagonalPoints") {
    const Vec other = ctx.point(params.at("point2"), "point2");
    Vec low = origin;
    for (std::size_t k = 0; k < 3; ++k) {
      low[k] = std::min(origin[k], other[k]);
      size[k] = std::abs(other[k] - origin[k]);
    }
    if (type == "twoPointsAndHeight") {
      low[2] = origin[2];
      size[2] = ctx.num(params, "height");
    }
    origin = low;
  } else {
    throw std::invalid_argument("unknown type of block: " + type);
  }
  if (!(size[0] > 0.0 && size[1] > 0.0 && size[2] > 0.0)) {
    throw std::invalid_argument("the three lengths of a block must be strictly positive");
  }
  std::vector<kernel::Solid> tools;
  tools.push_back(kernel::Solid::box(origin, size[0], size[1], size[2], "box:" + ctx.tag()));
  combine(ctx, std::move(tools), booleanOf(params, Boolean::None), params, "");
}

kernel::Axis placementOf(Context& ctx, const Json& params) {
  kernel::Axis axis = params.contains("axis") ? ctx.axis(params["axis"], "the axis") : kernel::Axis{};
  if (params.contains("point")) {
    axis.point = ctx.point(params["point"], "point");
  }
  return axis;
}

void applyCylinder(Context& ctx) {
  const Json& params = ctx.feature.params;
  const kernel::Axis axis = placementOf(ctx, params);
  const double diameter = ctx.num(params, "diameter");
  const double height = ctx.num(params, "height");
  if (!(diameter > 0.0 && height > 0.0)) {
    throw std::invalid_argument("a cylinder needs a positive diameter and height");
  }
  std::vector<kernel::Solid> tools;
  tools.push_back(kernel::Solid::cylinder(axis.point, axis.direction, diameter / 2.0, height, "cylinder:" + ctx.tag()));
  combine(ctx, std::move(tools), booleanOf(params, Boolean::None), params, "");
}

void applyCone(Context& ctx) {
  const Json& params = ctx.feature.params;
  const kernel::Axis axis = placementOf(ctx, params);
  const auto type = params.value("type", "diametersAndHeight");
  const auto slope = [&] {
    const double half = ctx.num(params, "halfAngle");
    if (!(half > 0.0 && half < 90.0)) {
      throw std::invalid_argument("the half angle of a cone lies strictly between 0 and 90 degrees");
    }
    return std::tan(half * degree);
  };
  double base = 0.0;
  double top = 0.0;
  double height = 0.0;
  if (type == "diametersAndHeight") {
    base = ctx.num(params, "baseDiameter") / 2.0;
    top = ctx.num(params, "topDiameter") / 2.0;
    height = ctx.num(params, "height");
  } else if (type == "diametersAndHalfAngle") {
    base = ctx.num(params, "baseDiameter") / 2.0;
    top = ctx.num(params, "topDiameter") / 2.0;
    height = std::abs(base - top) / slope();
  } else if (type == "baseDiameterHeightAndHalfAngle") {
    base = ctx.num(params, "baseDiameter") / 2.0;
    height = ctx.num(params, "height");
    top = base - height * slope();
  } else if (type == "topDiameterHeightAndHalfAngle") {
    top = ctx.num(params, "topDiameter") / 2.0;
    height = ctx.num(params, "height");
    base = top + height * slope();
  } else {
    throw std::invalid_argument("unknown type of cone: " + type);
  }
  if (std::abs(top) < 1e-9) {
    top = 0.0;
  }
  if (top < 0.0 || base < 0.0) {
    throw std::invalid_argument("the cone closes before its height: reduce the height or the half angle");
  }
  if (std::abs(base - top) < 1e-9) {
    throw std::invalid_argument("the two diameters of a cone must differ: equal, it is a cylinder");
  }
  std::vector<kernel::Solid> tools;
  tools.push_back(kernel::Solid::cone(axis.point, axis.direction, base, top, height, "cone:" + ctx.tag()));
  combine(ctx, std::move(tools), booleanOf(params, Boolean::None), params, "");
}

void applySphere(Context& ctx) {
  const Json& params = ctx.feature.params;
  const Vec centre = params.contains("center") ? ctx.point(params["center"], "center") : Vec{0.0, 0.0, 0.0};
  std::vector<kernel::Solid> tools;
  tools.push_back(kernel::Solid::sphere(centre, ctx.num(params, "diameter") / 2.0, "sphere:" + ctx.tag()));
  combine(ctx, std::move(tools), booleanOf(params, Boolean::None), params, "");
}

bool mirroredLater(const Context& ctx);

void applyBoolean(Context& ctx) {
  const Json& params = ctx.feature.params;
  State& state = ctx.state;
  const std::string targetName = bodyNameOf(params.at("target"));
  if (findBody(state.bodies, targetName) == nullptr) {
    throw std::runtime_error("the target body no longer exists");
  }
  std::vector<std::string> toolNames;
  for (const auto& tool : params.at("tools")) {
    toolNames.push_back(bodyNameOf(tool));
    if (toolNames.back() == targetName) {
      throw std::invalid_argument("a body cannot be combined with itself");
    }
    if (findBody(state.bodies, toolNames.back()) == nullptr) {
      throw std::runtime_error("a tool body no longer exists: " + toolNames.back());
    }
  }
  if (toolNames.empty()) {
    throw std::invalid_argument("at least one tool body is needed");
  }
  kernel::Solid result = findBody(state.bodies, targetName)->solid.copy();
  // Kept as tools so that a mirror can repeat the combination on the target.
  std::vector<ToolEntry> entries;
  const bool repeatable = !params.value("keepTarget", false) && (ctx.feature.type == "unite" || ctx.feature.type == "subtract") &&
                          mirroredLater(ctx);
  for (const std::string& name : toolNames) {
    if (repeatable) {
      entries.push_back({findBody(state.bodies, name)->solid.copy(), ctx.feature.type, targetName});
    }
    result = combined(result, findBody(state.bodies, name)->solid, ctx.feature.type);
  }
  if (repeatable) {
    state.tools[ctx.feature.id] = std::move(entries);
  }
  if (!params.value("keepTools", false)) {
    std::erase_if(state.bodies, [&](const Body& body) {
      return std::find(toolNames.begin(), toolNames.end(), body.name) != toolNames.end();
    });
  }
  if (params.value("keepTarget", false)) {
    state.bodies.push_back({ctx.tag(), ctx.feature.id, std::move(result)});
    ctx.feature.info["bodies"] = Json::array({ctx.tag()});
  } else {
    findBody(state.bodies, targetName)->solid = std::move(result);
  }
  ctx.feature.info["target"] = targetName;
}

// Emboss Body of a solid target by solid tools: the target gives way to each tool grown by the clearance,
// its sides meeting at sharp corners.
void applyEmbossBody(Context& ctx) {
  const Json& params = ctx.feature.params;
  State& state = ctx.state;
  const std::string targetName = bodyNameOf(params.at("target"));
  if (findBody(state.bodies, targetName) == nullptr) {
    throw std::runtime_error("the target body no longer exists");
  }
  const double clearance = params.contains("clearance") ? ctx.num(params, "clearance") : 0.0;
  if (clearance < 0.0) {
    throw std::invalid_argument("the clearance cannot be negative");
  }
  std::vector<std::string> toolNames;
  for (const auto& tool : params.at("tools")) {
    toolNames.push_back(bodyNameOf(tool));
    if (toolNames.back() == targetName) {
      throw std::invalid_argument("a body cannot emboss itself");
    }
    if (findBody(state.bodies, toolNames.back()) == nullptr) {
      throw std::runtime_error("a tool body no longer exists: " + toolNames.back());
    }
  }
  if (toolNames.empty()) {
    throw std::invalid_argument("at least one tool body is needed");
  }
  kernel::Solid result = findBody(state.bodies, targetName)->solid.copy();
  for (const std::string& name : toolNames) {
    const kernel::Solid& tool = findBody(state.bodies, name)->solid;
    if (clearance > 0.0) {
      std::vector<std::uint32_t> ids(tool.faceNames().size());
      std::iota(ids.begin(), ids.end(), 1U);
      result = result.subtracted(tool.facesOffset(ids, clearance), true);
    } else {
      result = result.subtracted(tool, true);
    }
  }
  if (!params.value("keepTools", false)) {
    std::erase_if(state.bodies, [&](const Body& body) {
      return std::find(toolNames.begin(), toolNames.end(), body.name) != toolNames.end();
    });
  }
  findBody(state.bodies, targetName)->solid = std::move(result);
  ctx.feature.info["target"] = targetName;
}

// The bodies a blend or a chamfer works on, each with the edges of it among
// those given: the body named, or every body that has one of the edges. An
// edge that several bodies have is refused unless the body is named.
std::map<std::string, std::vector<std::string>> edgesByBody(Context& ctx, const Json& params, const std::vector<std::string>& edges) {
  std::map<std::string, std::vector<std::string>> split;
  if (params.contains("body") || ctx.state.bodies.size() <= 1) {
    split[workBody(ctx, params, kernel::EntityKind::Edge, edges).name] = edges;
    return split;
  }
  for (const std::string& edge : edges) {
    std::vector<std::string> owners;
    for (const Body& body : ctx.state.bodies) {
      if (!designated(body.solid, kernel::EntityKind::Edge, edge).empty()) {
        owners.push_back(body.name);
      }
    }
    if (owners.empty()) {
      throw std::runtime_error("an edge it was applied to no longer exists: " + edge);
    }
    if (owners.size() > 1) {
      throw std::runtime_error("several bodies have an edge named " + edge + ": say which body this applies to");
    }
    split[owners.front()].push_back(edge);
  }
  return split;
}

// Whether a later mirror repeats this feature.
bool mirroredLater(const Context& ctx) {
  if (ctx.state.features == nullptr) {
    return false;
  }
  for (const Feature& feature : *ctx.state.features) {
    if (feature.type != "mirrorFeature" || !feature.params.contains("features")) {
      continue;
    }
    for (const auto& id : feature.params.at("features")) {
      if (id.get<std::uint32_t>() == ctx.feature.id) {
        return true;
      }
    }
  }
  return false;
}

// What a blend or a chamfer took from a body and what it added to it, kept as tools so that a mirror can
// repeat it. Only done when a mirror asks for it: it costs two booleans.
void keepEdgeTools(Context& ctx, const std::vector<std::pair<Body*, kernel::Solid>>& results) {
  if (!mirroredLater(ctx)) {
    return;
  }
  std::vector<ToolEntry> entries;
  try {
    for (const auto& [body, after] : results) {
      // The booleans refuse to remove nothing: only the sides that hold material are made.
      const double common = body->solid.commonVolume(after);
      if (body->solid.volume() - common > nothingRemoved) {
        entries.push_back({body->solid.subtracted(after, true), "subtract", body->name});
      }
      if (after.volume() - common > nothingRemoved) {
        entries.push_back({after.subtracted(body->solid, true), "unite", body->name});
      }
    }
  } catch (const std::runtime_error&) {
    // Left without tools, the mirror refuses this feature rather than repeat it wrongly.
    return;
  }
  ctx.state.tools[ctx.feature.id] = std::move(entries);
}

// A kernel refusal of "set N" counts the sets one body was given; the feature
// counts all its sets (`total`). `given[k]` is the rank in the feature of the
// body's set k. A body given one set of several is refused without a rank.
template <typename F>
kernel::Solid bySetsOfFeature(const std::vector<std::size_t>& given, std::size_t total, F&& build) {
  try {
    return build();
  } catch (const std::exception& error) {
    const std::string message = error.what();
    if (message.starts_with("set ") && message.size() > 4 && std::isdigit(static_cast<unsigned char>(message[4])) != 0) {
      std::size_t end = 0;
      const auto rank = std::stoul(message.substr(4), &end);
      if (rank >= 1 && rank <= given.size()) {
        throw std::runtime_error("set " + std::to_string(given[rank - 1] + 1) + message.substr(4 + end));
      }
    } else if (given.size() == 1 && total > 1) {
      throw std::runtime_error("set " + std::to_string(given.front() + 1) + ": " + message);
    }
    throw;
  }
}

// An edge in two sets, or in the tangent chain another set blends or chamfers,
// would keep the values of one set only, silently; `chains[k]` is the chain of
// the body's set k, `given[k]` its rank in the feature.
void refuseSharedEdges(const kernel::Solid& solid, const std::vector<std::vector<std::uint32_t>>& chains, const std::vector<std::size_t>& given) {
  for (std::size_t k = 1; k < chains.size(); ++k) {
    for (std::size_t before = 0; before < k; ++before) {
      for (const std::uint32_t id : chains[k]) {
        if (std::find(chains[before].begin(), chains[before].end(), id) != chains[before].end()) {
          throw std::invalid_argument("an edge is in two sets: " + solid.edgeNames()[id - 1] + " (sets " + std::to_string(given[before] + 1) + " and " +
                                      std::to_string(given[k] + 1) + ")");
        }
      }
    }
  }
}

void applyEdgeBlend(Context& ctx) {
  const Json& params = ctx.feature.params;
  const std::string continuity = params.value("continuity", "g1");
  if (continuity == "g2") {
    throw std::invalid_argument("a curvature continuous (G2) blend is not built: the geometry kernel rolls only blends tangent to their faces (G1)");
  }
  if (continuity != "g1") {
    throw std::invalid_argument("unknown continuity of edge blend: " + continuity);
  }
  const std::string shape = params.value("shape", "circular");
  if (shape != "circular" && shape != "conic") {
    throw std::invalid_argument("unknown shape of edge blend: " + shape);
  }
  std::optional<kernel::ConicSection> conic;
  if (shape == "conic") {
    const std::string method = params.value("conicMethod", "boundaryAndRho");
    conic.emplace();
    if (method == "boundaryAndCenter") {
      conic->method = kernel::ConicSection::Method::BoundaryAndCenter;
    } else if (method == "centerAndRho") {
      conic->method = kernel::ConicSection::Method::CenterAndRho;
    } else if (method != "boundaryAndRho") {
      throw std::invalid_argument("unknown conic method of edge blend: " + method);
    }
  }
  struct Given {
    std::vector<std::string> edges;
    double radius = 0.0;
    // Edge, percent along it, radius.
    std::vector<std::tuple<std::string, double, double>> points;
    std::optional<kernel::ConicSection> conic;
  };
  std::vector<Given> given;
  const auto read = [&](const Json& set, const std::string& prefix) {
    const bool byCenter = conic && conic->method == kernel::ConicSection::Method::CenterAndRho;
    Given entry{selected(ctx, set.at("edges"), kernel::EntityKind::Edge, prefix + "edges", params), byCenter ? 0.0 : ctx.num(set, "radius", prefix), {}, conic};
    if (entry.conic) {
      if (conic->method != kernel::ConicSection::Method::BoundaryAndCenter) {
        entry.conic->rho = ctx.num(set, "rho", prefix);
      }
      if (conic->method != kernel::ConicSection::Method::BoundaryAndRho) {
        entry.conic->centerRadius = ctx.num(set, "centerRadius", prefix);
      }
    }
    std::size_t rank = 0;
    for (const Json& point : set.value("points", Json::array())) {
      const std::string at = prefix + "points." + std::to_string(rank++) + ".";
      entry.points.emplace_back(point.at("edge").get<std::string>(), ctx.num(point, "percent", at), ctx.num(point, "radius", at));
      if (std::find(entry.edges.begin(), entry.edges.end(), std::get<0>(entry.points.back())) == entry.edges.end()) {
        throw std::invalid_argument("a radius point lies on an edge of its own set: " + std::get<0>(entry.points.back()) + " is not one");
      }
    }
    given.push_back(std::move(entry));
  };
  if (params.contains("sets")) {
    std::size_t index = 0;
    for (const auto& set : params["sets"]) {
      read(set, "sets." + std::to_string(index++) + ".");
    }
  } else {
    read(params, "");
  }
  std::vector<std::string> all;
  for (const Given& entry : given) {
    all.insert(all.end(), entry.edges.begin(), entry.edges.end());
  }
  // Every body is blended before any is replaced: a refusal leaves them all whole.
  std::vector<std::pair<Body*, kernel::Solid>> results;
  Json chain = Json::array();
  Json targets = Json::array();
  for (const auto& [name, own] : edgesByBody(ctx, params, all)) {
    Body& body = *findBody(ctx.state.bodies, name);
    const auto has = [&](const std::string& edge) { return std::find(own.begin(), own.end(), edge) != own.end(); };
    std::vector<kernel::BlendSet> sets;
    std::vector<std::size_t> ranks;
    for (std::size_t rank = 0; rank < given.size(); ++rank) {
      const Given& entry = given[rank];
      std::vector<std::string> mine;
      std::copy_if(entry.edges.begin(), entry.edges.end(), std::back_inserter(mine), has);
      if (mine.empty()) {
        continue;
      }
      ranks.push_back(rank);
      kernel::BlendSet set{idsOf(body.solid, kernel::EntityKind::Edge, mine, "an edge it was applied to"), entry.radius, {}, entry.conic};
      for (const auto& [edge, percent, radius] : entry.points) {
        if (has(edge)) {
          set.points.push_back({idsOf(body.solid, kernel::EntityKind::Edge, {edge}, "an edge it was applied to").front(), percent / 100.0, radius});
        }
      }
      sets.push_back(std::move(set));
    }
    const auto ids = idsOf(body.solid, kernel::EntityKind::Edge, own, "an edge it was applied to");
    const auto names = body.solid.edgeNames();
    for (const std::uint32_t id : body.solid.tangentChain(ids)) {
      chain.push_back(names[id - 1]);
    }
    std::vector<std::vector<std::uint32_t>> chains;
    chains.reserve(sets.size());
    for (const kernel::BlendSet& set : sets) {
      chains.push_back(body.solid.tangentChain(set.edges));
    }
    refuseSharedEdges(body.solid, chains, ranks);
    results.emplace_back(&body, bySetsOfFeature(ranks, given.size(), [&] { return body.solid.filletEdges(sets, "fillet:" + ctx.tag()); }));
    targets.push_back(name);
  }
  keepEdgeTools(ctx, results);
  for (auto& [body, solid] : results) {
    body->solid = std::move(solid);
  }
  ctx.feature.info["edges"] = std::move(chain);
  ctx.feature.info["body"] = targets.front();
  ctx.feature.info["targets"] = std::move(targets);
}

void applyChamfer(Context& ctx) {
  const Json& params = ctx.feature.params;
  kernel::ChamferSection common;
  const auto kind = params.value("crossSection", "symmetric");
  common.reverse = params.value("reverse", false);
  if (kind == "asymmetric") {
    common.kind = kernel::ChamferSection::Kind::Asymmetric;
  } else if (kind == "offsetAndAngle") {
    common.kind = kernel::ChamferSection::Kind::OffsetAndAngle;
  } else if (kind != "symmetric") {
    throw std::invalid_argument("unknown cross section of chamfer: " + kind);
  }
  struct Given {
    std::vector<std::string> edges;
    kernel::ChamferSection section;
  };
  std::vector<Given> given;
  const auto read = [&](const Json& set, const std::string& prefix) {
    Given entry{selected(ctx, set.at("edges"), kernel::EntityKind::Edge, prefix + "edges", params), common};
    entry.section.distance = ctx.num(set, "distance", prefix);
    if (common.kind == kernel::ChamferSection::Kind::Asymmetric) {
      entry.section.distance2 = ctx.num(set, "distance2", prefix);
    } else if (common.kind == kernel::ChamferSection::Kind::OffsetAndAngle) {
      entry.section.angle = ctx.numOr(set, "angle", 45.0, prefix);
    }
    given.push_back(std::move(entry));
  };
  if (params.contains("sets")) {
    std::size_t index = 0;
    for (const auto& set : params["sets"]) {
      read(set, "sets." + std::to_string(index++) + ".");
    }
  } else {
    read(params, "");
  }
  std::vector<std::string> edges;
  for (const Given& entry : given) {
    edges.insert(edges.end(), entry.edges.begin(), entry.edges.end());
  }
  std::vector<std::pair<Body*, kernel::Solid>> results;
  Json chain = Json::array();
  Json targets = Json::array();
  for (const auto& [name, own] : edgesByBody(ctx, params, edges)) {
    Body& body = *findBody(ctx.state.bodies, name);
    const auto ids = idsOf(body.solid, kernel::EntityKind::Edge, own, "an edge it was applied to");
    const auto names = body.solid.edgeNames();
    for (const std::uint32_t id : body.solid.tangentChain(ids)) {
      chain.push_back(names[id - 1]);
    }
    std::vector<kernel::ChamferSet> sets;
    std::vector<std::size_t> ranks;
    for (std::size_t rank = 0; rank < given.size(); ++rank) {
      std::vector<std::string> mine;
      for (const std::string& edge : given[rank].edges) {
        if (std::find(own.begin(), own.end(), edge) != own.end()) {
          mine.push_back(edge);
        }
      }
      if (!mine.empty()) {
        sets.push_back({idsOf(body.solid, kernel::EntityKind::Edge, mine, "an edge it was applied to"), given[rank].section});
        ranks.push_back(rank);
      }
    }
    std::vector<std::vector<std::uint32_t>> chains;
    chains.reserve(sets.size());
    for (const kernel::ChamferSet& set : sets) {
      chains.push_back(body.solid.tangentChain(set.edges));
    }
    refuseSharedEdges(body.solid, chains, ranks);
    results.emplace_back(&body, bySetsOfFeature(ranks, given.size(), [&] { return body.solid.chamferEdges(sets, "chamfer:" + ctx.tag()); }));
    targets.push_back(name);
  }
  keepEdgeTools(ctx, results);
  for (auto& [body, solid] : results) {
    body->solid = std::move(solid);
  }
  ctx.feature.info["edges"] = std::move(chain);
  ctx.feature.info["body"] = targets.front();
  ctx.feature.info["targets"] = std::move(targets);
}

struct Spacing {
  int count = 1;
  double pitch = 0.0;
  // For a list of pitches, the distance of each place from the original; empty when the pitch is even.
  std::vector<double> places;

  double offset(int i) const {
    if (places.empty()) {
      return i * pitch;
    }
    return i < 0 ? -places[static_cast<std::size_t>(-i)] : places[static_cast<std::size_t>(i)];
  }
};

// Three ways of spacing instances: `count` includes the original, `pitch`
// separates two neighbours and `span` the first from the last. `round` is the
// span that comes back to the original, a full turn or the length of a closed
// path: the last would land on the first, and the pitch is then that span
// divided by the count.
Spacing spacingOf(Context& ctx, const Json& block, const std::string& prefix, const std::optional<double>& round) {
  const auto closes = [&](double span) { return round && std::abs(std::abs(span) - *round) < 1e-9 * std::max(1.0, *round); };
  const auto method = block.value("spacing", "countAndPitch");
  Spacing spacing;
  const auto counted = [&] {
    const double count = ctx.num(block, "count", prefix);
    if (count < 1.0 || std::abs(count - std::round(count)) > 1e-9) {
      throw std::invalid_argument("the count of a pattern is a whole number, 1 at least");
    }
    return static_cast<int>(std::lround(count));
  };
  if (method == "countAndPitch") {
    spacing = {counted(), ctx.num(block, "pitch", prefix)};
  } else if (method == "countAndSpan") {
    spacing.count = counted();
    const double span = ctx.num(block, "span", prefix);
    spacing.pitch = closes(span) ? span / spacing.count : spacing.count > 1 ? span / (spacing.count - 1) : 0.0;
  } else if (method == "pitchAndSpan") {
    spacing.pitch = ctx.num(block, "pitch", prefix);
    const double span = ctx.num(block, "span", prefix);
    if (!(std::abs(spacing.pitch) > 1e-9) || span / spacing.pitch < 0.0) {
      throw std::invalid_argument("the pitch of a pattern is not zero and has the sign of its span");
    }
    spacing.count = static_cast<int>(std::floor(span / spacing.pitch + 1e-9)) + 1;
    if (closes((spacing.count - 1) * spacing.pitch)) {
      --spacing.count;
    }
  } else if (method == "list") {
    // Each pitch separates two neighbours in turn, the list repeated up to the count.
    spacing.count = counted();
    if (!block.contains("pitches") || !block["pitches"].is_array() || block["pitches"].empty()) {
      throw std::invalid_argument("the parameter " + prefix + "pitches is missing: a list of pitches is needed");
    }
    std::vector<double> pitches;
    for (std::size_t k = 0; k < block["pitches"].size(); ++k) {
      pitches.push_back(ctx.value(block["pitches"][k], prefix + "pitches." + std::to_string(k)));
      if (!(std::abs(pitches.back()) > 1e-9)) {
        throw std::invalid_argument("the instances of a pattern would all be in the same place");
      }
    }
    spacing.places = {0.0};
    for (int k = 1; k < spacing.count; ++k) {
      spacing.places.push_back(spacing.places.back() + pitches[(k - 1) % pitches.size()]);
    }
    spacing.pitch = pitches.front();
  } else {
    throw std::invalid_argument("unknown spacing: " + method);
  }
  if (spacing.count > 1 && !(std::abs(spacing.pitch) > 1e-9)) {
    throw std::invalid_argument("the instances of a pattern would all be in the same place");
  }
  if (spacing.count > 1000) {
    throw std::invalid_argument("a pattern is limited to 1000 instances in each direction");
  }
  return spacing;
}

// A copy whose boolean waits to be applied with the others: `made[index]` on its target.
struct Deferred {
  std::size_t index;
  std::string label;
  std::uint32_t source = 0;
  // The threads and drillings the copy added, `[from, to)`, taken away with it if it is left out.
  std::pair<std::size_t, std::size_t> threads{};
  std::pair<std::size_t, std::size_t> drills{};
};

// A copy left out of its pattern or mirror because it cannot be applied: the others are still made.
struct FailedCopy {
  std::string label;
  std::uint32_t source = 0;
  std::string reason;
};

std::runtime_error instanceRefusal(const std::string& label, const std::string& why) {
  return std::runtime_error((label.empty() ? std::string("the copy") : "instance (" + label + ")") + " cannot be built: " + why);
}

void applyCopy(State& state, const ToolEntry& copy, const std::string& label) {
  const timing::Stage stage("feature.patternBoolean");
  Body* target = findBody(state.bodies, copy.target);
  if (target == nullptr) {
    throw instanceRefusal(label, "the body the original was applied to no longer exists");
  }
  try {
    target->solid = combined(target->solid, copy.tool, copy.boolean);
  } catch (const std::runtime_error& error) {
    throw instanceRefusal(label, error.what());
  }
}

// The deferred copies, united with or subtracted from their one target in one boolean when
// they all share it and the kernel vouches for the result, else one by one in their order.
// With `failed`, a copy refused one by one is recorded there and its index returned, instead of refusing the whole.
std::set<std::size_t> applyDeferred(State& state, const std::vector<ToolEntry>& made, const std::vector<Deferred>& deferred,
                                    std::vector<FailedCopy>* failed = nullptr) {
  std::set<std::size_t> dropped;
  if (deferred.empty()) {
    return dropped;
  }
  const ToolEntry& first = made[deferred.front().index];
  const bool shared = std::all_of(deferred.begin(), deferred.end(), [&](const Deferred& d) {
    return made[d.index].target == first.target && made[d.index].boolean == first.boolean;
  });
  Body* target = findBody(state.bodies, first.target);
  if (shared && target != nullptr && (first.boolean == "unite" || first.boolean == "subtract")) {
    std::vector<const kernel::Solid*> tools;
    tools.reserve(deferred.size());
    for (const Deferred& d : deferred) {
      tools.push_back(&made[d.index].tool);
    }
    const timing::Stage stage("feature.patternBooleanAtOnce");
    if (auto result = target->solid.combinedAtOnce(tools, first.boolean == "unite", true)) {
      target->solid = std::move(*result);
      return dropped;
    }
  }
  std::vector<const Deferred*> left;
  for (const Deferred& d : deferred) {
    if (failed == nullptr) {
      applyCopy(state, made[d.index], d.label);
      continue;
    }
    try {
      applyCopy(state, made[d.index], d.label);
    } catch (const std::runtime_error& error) {
      failed->push_back({d.label, d.source, error.what()});
      dropped.insert(d.index);
      left.push_back(&d);
    }
  }
  for (const auto* d : std::views::reverse(left)) {
    state.threads.erase(state.threads.begin() + static_cast<std::ptrdiff_t>(d->threads.first), state.threads.begin() + static_cast<std::ptrdiff_t>(d->threads.second));
    state.drills.erase(state.drills.begin() + static_cast<std::ptrdiff_t>(d->drills.first), state.drills.begin() + static_cast<std::ptrdiff_t>(d->drills.second));
  }
  return dropped;
}

// Applies the tools of other features again, each moved by `place`, with the
// boolean and on the body they were applied with. `label` says where, both in
// the names of the faces made and in a refusal. With `deferred`, the booleans
// are left to `applyDeferred`.
void repeat(Context& ctx, const std::vector<std::uint32_t>& sources, const std::string& label,
            const std::function<kernel::Solid(const kernel::Solid&, const std::string&)>& place,
            const std::function<Vec(const Vec&)>& placePoint, std::vector<ToolEntry>& made,
            const std::map<std::uint32_t, std::vector<ToolEntry>>* replaced = nullptr,
            std::vector<Deferred>* deferred = nullptr, std::vector<FailedCopy>* failed = nullptr) {
  State& state = ctx.state;
  std::size_t rank = 0;
  // A copy of a face that carries a thread is threaded like it: an instance of
  // a threaded hole is a threaded hole. Threads put on later are not known here.
  const std::size_t known = state.threads.size();
  const std::size_t drilled = state.drills.size();
  // By the name of a body one of the sources made: the copy of it made here, which the later copies work on.
  std::map<std::string, std::string> copies;
  for (const std::uint32_t source : sources) {
    const bool rebuilt = replaced != nullptr && replaced->contains(source);
    for (const ToolEntry& entry : rebuilt ? replaced->at(source) : state.tools.at(source)) {
      ++rank;
      const std::size_t threadsAt = state.threads.size();
      const std::size_t drillsAt = state.drills.size();
      const std::string kind = ctx.feature.type == "pattern" ? "pattern:" : "mirror:";
      const std::string prefix = kind + ctx.tag() + ":" + (label.empty() ? "" : label + ":");
      // A copy of a hole whose start lies in the material is the bare drilling: it opens no mouth.
      bool inside = false;
      if (entry.bare && entry.behind) {
        const Body* body = findBody(state.bodies, entry.target);
        const kernel::Solid probe = place(*entry.behind, prefix);
        inside = body != nullptr && body->solid.commonVolume(probe) > 0.5 * probe.volume();
      }
      kernel::Solid copy = place(inside ? *entry.bare : entry.tool, prefix);
      const auto toolFaces = entry.tool.faceNames();
      for (std::size_t k = 0; k < known; ++k) {
        Json copied = Json::array();
        for (const Json& face : state.threads[k].at("faces")) {
          if (std::find(toolFaces.begin(), toolFaces.end(), face.get<std::string>()) != toolFaces.end()) {
            copied.push_back(prefix + face.get<std::string>());
          }
        }
        if (copied.empty()) {
          continue;
        }
        Json thread = state.threads[k];
        thread["faces"] = std::move(copied);
        thread["instanceOf"] = thread.value("instanceOf", thread.at("feature").get<std::uint32_t>());
        thread["feature"] = ctx.feature.id;
        for (const char* end : {"start", "end"}) {
          if (thread.contains(end)) {
            thread[end] = placePoint(thread[end].get<Vec>());
          }
        }
        state.threads.push_back(std::move(thread));
      }
      for (std::size_t k = 0; k < drilled; ++k) {
        const std::string wall = state.drills[k].at("faces").at(0).get<std::string>();
        if (std::find(toolFaces.begin(), toolFaces.end(), wall) == toolFaces.end()) {
          continue;
        }
        state.drills.push_back({{"faces", Json::array({prefix + wall})},
                                {"start", placePoint(state.drills[k].at("start").get<Vec>())},
                                {"end", placePoint(state.drills[k].at("end").get<Vec>())}});
      }
      const auto copied = copies.find(entry.target);
      made.push_back({std::move(copy), entry.boolean, copied == copies.end() ? entry.target : copied->second});
      if (entry.boolean == "none") {
        std::string name = ctx.tag() + (label.empty() ? "" : ":" + label);
        if (state.tools.at(source).size() > 1 || sources.size() > 1) {
          name += ":" + std::to_string(rank);
        }
        made.back().target = name;
        copies[entry.target] = name;
        state.bodies.push_back({name, ctx.feature.id, made.back().tool.copy()});
      } else if (deferred != nullptr) {
        deferred->push_back({made.size() - 1, label, source, {threadsAt, state.threads.size()}, {drillsAt, state.drills.size()}});
      } else if (failed != nullptr) {
        try {
          applyCopy(state, made.back(), label);
        } catch (const std::runtime_error& error) {
          failed->push_back({label, source, error.what()});
          made.pop_back();
          state.threads.resize(threadsAt);
          state.drills.resize(drillsAt);
        }
      } else {
        applyCopy(state, made.back(), label);
      }
    }
  }
}

// A reference feature adds no body of its own: a sketch or a datum. The mirror carries these behind the
// material it repeats, so it does not refuse a source that only holds them.
bool isReferenceFeature(Context& ctx, std::uint32_t source) {
  static const std::set<std::string> reference = {"sketch", "datumCsys", "datumAxis", "datumPlane"};
  if (ctx.state.features == nullptr) {
    return false;
  }
  const auto found = std::find_if(ctx.state.features->begin(), ctx.state.features->end(),
                                  [&](const Feature& feature) { return feature.id == source; });
  return found != ctx.state.features->end() && reference.contains(found->type);
}

std::vector<std::uint32_t> sourcesOf(Context& ctx, const Json& params, bool mirror) {
  std::vector<std::uint32_t> sources;
  for (const auto& id : params.at("features")) {
    const std::uint32_t source = id.get<std::uint32_t>();
    if (!ctx.state.tools.contains(source)) {
      if (mirror && isReferenceFeature(ctx, source)) {
        continue;
      }
      throw std::runtime_error("feature " + std::to_string(source) +
                               " cannot be repeated: it is missing, suppressed, or does not add or remove material");
    }
    sources.push_back(source);
  }
  if (sources.empty()) {
    throw std::invalid_argument("at least one feature is needed");
  }
  return sources;
}

// The state to put back if a feature that changes several bodies in turn is refused midway.
struct Checkpoint {
  State& state;
  std::vector<Body> bodies;
  std::size_t threads;
  std::size_t drills;
  bool kept = false;

  explicit Checkpoint(State& s) : state(s), threads(s.threads.size()), drills(s.drills.size()) {
    for (const Body& body : s.bodies) {
      bodies.push_back({body.name, body.feature, body.solid.copy()});
    }
  }
  Checkpoint(const Checkpoint&) = delete;
  Checkpoint& operator=(const Checkpoint&) = delete;
  ~Checkpoint() {
    if (!kept) {
      state.bodies = std::move(bodies);
      state.threads.resize(threads);
      state.drills.resize(drills);
    }
  }
};

// One instance of a pattern: where it is in the layout and how the original gets there.
struct Instance {
  int i = 0;
  int j = 0;
  kernel::Motion motion;
  std::string label() const { return std::to_string(i) + "," + std::to_string(j); }
};

// The turn that takes one unit vector to another by the shortest way. Two
// opposite vectors do not say about which axis: `between`, the directions the
// path takes on its way from the one to the other, do.
kernel::Motion turnBetween(const Vec& from, const Vec& to, const Vec& about, const std::vector<Vec>& between) {
  kernel::Motion motion;
  Vec normal = cross(from, to);
  double sine = length(normal);
  const double cosine = dot(from, to);
  if (sine > 1e-9) {
    motion.axis = kernel::Axis{about, scaled(normal, 1.0 / sine)};
    motion.angle = std::atan2(sine, cosine) / degree;
  } else if (cosine < 0.0) {
    for (const Vec& way : between) {
      normal = cross(from, way);
      sine = length(normal);
      if (sine > 1e-6) {
        motion.axis = kernel::Axis{about, scaled(normal, 1.0 / sine)};
        motion.angle = 180.0;
        return motion;
      }
    }
    throw std::runtime_error("the path turns back on itself between two instances without bending: which way round they turn is not defined");
  }
  return motion;
}

// The instances of a layout besides the original, those listed in `suppressed` left out.
std::vector<Instance> instancesOf(Context& ctx, const Json& params) {
  const auto layout = params.value("layout", "linear");
  std::set<std::pair<int, int>> skipped;
  for (const auto& instance : params.value("suppressed", Json::array())) {
    skipped.emplace(instance.at(0).get<int>(), instance.at(1).get<int>());
  }
  std::vector<Instance> instances;
  const auto add = [&](int i, int j, kernel::Motion motion) {
    if (!(i == 0 && j == 0) && !skipped.contains({i, j})) {
      instances.push_back({i, j, motion});
    }
  };
  if (layout == "linear") {
    const Json& first = params.at("direction1");
    const Vec along1 = unit(ctx.axis(first.at("direction"), "direction 1").direction, "direction 1");
    const Spacing spacing1 = spacingOf(ctx, first, "direction1.", std::nullopt);
    Vec along2{};
    Spacing spacing2;
    bool symmetric2 = false;
    if (params.contains("direction2")) {
      const Json& second = params["direction2"];
      along2 = unit(ctx.axis(second.at("direction"), "direction 2").direction, "direction 2");
      spacing2 = spacingOf(ctx, second, "direction2.", std::nullopt);
      symmetric2 = second.value("symmetric", false);
    }
    const int low1 = first.value("symmetric", false) ? 1 - spacing1.count : 0;
    const int low2 = symmetric2 ? 1 - spacing2.count : 0;
    // Stagger shifts every other row by half a pitch along the direction it names; frame only keeps
    // the outer ring of the grid. Both need the second direction to have rows.
    const auto stagger = params.value("stagger", "none");
    const bool frameOnly = params.value("frameOnly", false);
    if (stagger != "none" && stagger != "direction1" && stagger != "direction2") {
      throw std::invalid_argument("unknown stagger of a pattern: " + stagger);
    }
    if (stagger != "none" && (!spacing1.places.empty() || !spacing2.places.empty())) {
      throw std::invalid_argument("a stagger needs an even pitch, not a list of pitches");
    }
    if ((stagger != "none" || frameOnly) && !params.contains("direction2")) {
      throw std::invalid_argument(frameOnly ? "frame only needs the second direction of the pattern" : "a stagger needs the second direction of the pattern");
    }
    for (int i = low1; i < spacing1.count; ++i) {
      for (int j = low2; j < spacing2.count; ++j) {
        if (frameOnly && i != low1 && i != spacing1.count - 1 && j != low2 && j != spacing2.count - 1) {
          continue;
        }
        Vec shift = plus(scaled(along1, spacing1.offset(i)), scaled(along2, spacing2.offset(j)));
        if (stagger == "direction1" && std::abs(j) % 2 == 1) {
          shift = plus(shift, scaled(along1, spacing1.pitch / 2.0));
        } else if (stagger == "direction2" && std::abs(i) % 2 == 1) {
          shift = plus(shift, scaled(along2, spacing2.pitch / 2.0));
        }
        add(i, j, {shift, std::nullopt, 0.0});
      }
    }
  } else if (layout == "circular") {
    const kernel::Axis axis = ctx.axis(params.at("axis"), "the axis of the pattern");
    const Vec direction = unit(axis.direction, "the axis of the pattern");
    const Spacing spacing = spacingOf(ctx, params.at("angular"), "angular.", 360.0);
    // Same as input moves each instance without turning it: its reference point `from` goes where
    // the turn would take it. Radiate adds rings at `pitch` outwards from the axis through `from`.
    const auto orientation = params.value("orientation", "followPattern");
    if (orientation != "followPattern" && orientation != "sameAsInput") {
      throw std::invalid_argument("unknown orientation of a pattern: " + orientation);
    }
    const bool radiate = params.contains("radiate");
    if ((radiate || orientation == "sameAsInput") && !params.contains("from")) {
      throw std::invalid_argument("the reference point of the pattern is needed to radiate or keep the orientation of the input");
    }
    Vec from{};
    Vec outwards{};
    Spacing rings;
    if (params.contains("from")) {
      from = ctx.point(params.at("from"), "the reference point of the pattern");
      outwards = minus(from, plus(axis.point, scaled(direction, dot(minus(from, axis.point), direction))));
    }
    if (radiate) {
      rings = spacingOf(ctx, params["radiate"], "radiate.", std::nullopt);
      if (length(outwards) < 1e-9) {
        throw std::invalid_argument("the reference point of a radiating pattern is on its axis: the rings have no direction");
      }
      outwards = scaled(outwards, 1.0 / length(outwards));
    }
    for (int j = 0; j < rings.count; ++j) {
      const Vec ring = scaled(outwards, rings.offset(j));
      for (int i = 0; i < spacing.count; ++i) {
        const double angle = spacing.offset(i);
        if (orientation == "sameAsInput") {
          const Vec place = plus(axis.point, turned(minus(plus(from, ring), axis.point), direction, angle));
          add(i, j, {minus(place, from), std::nullopt, 0.0});
        } else {
          add(i, j, {turned(ring, direction, angle), kernel::Axis{axis.point, direction}, angle});
        }
      }
    }
  } else if (layout == "polygon") {
    // The original at a corner of a regular polygon round the axis, the instances along its sides,
    // turned with their place round the axis as those of a circular pattern are.
    const kernel::Axis axis = ctx.axis(params.at("axis"), "the axis of the pattern");
    const Vec direction = unit(axis.direction, "the axis of the pattern");
    const double sides = ctx.num(params, "sides");
    if (sides < 3.0 || sides > 100.0 || std::abs(sides - std::round(sides)) > 1e-9) {
      throw std::invalid_argument("a polygon has a whole number of sides, from 3 to 100");
    }
    const Vec original = ctx.point(params.at("from"), "the place of the original");
    const Vec across = minus(original, plus(axis.point, scaled(direction, dot(minus(original, axis.point), direction))));
    const double radius = length(across);
    if (radius < 1e-9) {
      throw std::invalid_argument("the original of a polygon pattern is on its axis: the polygon has no size");
    }
    const int n = static_cast<int>(std::lround(sides));
    const double corner = 360.0 / n;
    const double side = 2.0 * radius * std::sin(corner / 2.0 * degree);
    int perSide = 0;
    if (params.contains("pitch")) {
      const double pitch = ctx.num(params, "pitch");
      if (!(pitch > 1e-9)) {
        throw std::invalid_argument("the pitch along the sides of a polygon pattern is positive");
      }
      perSide = static_cast<int>(std::floor(side / pitch + 1e-9));
    } else {
      perSide = static_cast<int>(std::lround(ctx.num(params, "perSide")));
    }
    if (perSide < 1 || perSide > 1000) {
      throw std::invalid_argument("a polygon pattern has from 1 to 1000 instances on each side");
    }
    const double span = ctx.numOr(params, "span", 360.0);
    if (!(span > 0.0) || span > 360.0 + 1e-9) {
      throw std::invalid_argument("the span of a polygon pattern is an angle from 0 to 360");
    }
    // Round the whole polygon the last would land on the original.
    const int count = std::abs(span - 360.0) < 1e-9 ? n * perSide : static_cast<int>(std::floor(span / corner * perSide + 1e-9)) + 1;
    const Vec centre = minus(original, across);
    for (int k = 1; k < count; ++k) {
      const int sideIndex = k / perSide;
      const double t = static_cast<double>(k % perSide) / perSide;
      const Vec start = plus(centre, turned(across, direction, sideIndex * corner));
      const Vec end = plus(centre, turned(across, direction, (sideIndex + 1) * corner));
      const Vec target = plus(start, scaled(minus(end, start), t));
      const Vec radial = minus(target, centre);
      const double angle = std::atan2(dot(cross(across, radial), direction), dot(across, radial)) / degree;
      const Vec turnedRound = plus(centre, turned(across, direction, angle));
      add(k, 0, {minus(target, turnedRound), kernel::Axis{axis.point, direction}, angle});
    }
  } else if (layout == "spiral") {
    // An Archimedean spiral that starts at the original and grows by the radial pitch at each turn; the
    // instances are moved along it, a pitch apart measured along the spiral, without turning.
    const kernel::Axis normal = ctx.axis(params.at("axis"), "the normal of the spiral");
    const Vec z = unit(normal.direction, "the normal of the spiral");
    const Vec reference = ctx.axis(params.at("reference"), "the reference direction of the spiral").direction;
    const Vec x = squared(reference, z, "the reference direction and the normal of the spiral");
    const Vec y = scaled(cross(z, x), params.value("hand", "right") == "left" ? -1.0 : 1.0);
    const double total = params.contains("turns") ? 360.0 * ctx.num(params, "turns") : ctx.num(params, "totalAngle");
    const double radialPitch = ctx.num(params, "radialPitch");
    const double pitch = ctx.num(params, "pitch");
    if (!(total > 0.0) || !(radialPitch > 1e-9) || !(pitch > 1e-9)) {
      throw std::invalid_argument("a spiral pattern has a positive size, radial pitch and pitch along the spiral");
    }
    const double a = radialPitch / (2.0 * std::numbers::pi);
    const auto arc = [&](double theta) { return a / 2.0 * (theta * std::sqrt(1.0 + theta * theta) + std::asinh(theta)); };
    const double last = total * degree;
    const double whole = arc(last);
    for (int k = 1; pitch * k <= whole + 1e-9; ++k) {
      if (k > 1000) {
        throw std::invalid_argument("a spiral pattern is limited to 1000 instances");
      }
      const double wanted = pitch * k;
      double low = 0.0;
      double high = last;
      for (int step = 0; step < 100; ++step) {
        const double middle = (low + high) / 2.0;
        (arc(middle) < wanted ? low : high) = middle;
      }
      const double theta = (low + high) / 2.0;
      const double r = a * theta;
      add(k, 0, {plus(scaled(x, r * std::cos(theta)), scaled(y, r * std::sin(theta))), std::nullopt, 0.0});
    }
  } else if (layout == "general") {
    // From a point to each of the points given: a list of points, or the free points of a sketch.
    const Vec from = ctx.point(params.at("from"), "from");
    std::vector<Vec> targets;
    const Json& to = params.at("to");
    if (to.is_object() && to.value("type", "") == "sketch" && !to.contains("entity")) {
      const SolvedSketch& solved = ctx.sketchOf(to.at("sketch").get<std::uint32_t>());
      for (const sketch::Entity& point : freePoints(solved.sketch)) {
        targets.push_back(lifted(solved.frame, point.x, point.y));
      }
    } else if (to.is_array() || isRule(to)) {
      for (const Spot& spot : ctx.spots(to, "to")) {
        targets.push_back(spot.at);
      }
    } else {
      throw std::invalid_argument("the places of a general pattern are a list of points, or a sketch of points");
    }
    int rank = 0;
    for (const Vec& target : targets) {
      ++rank;
      if (length(minus(target, from)) < 1e-9) {
        throw std::invalid_argument("place " + std::to_string(rank) + " of the pattern is where the original is");
      }
      add(rank, 0, {minus(target, from), std::nullopt, 0.0});
    }
  } else if (layout == "along") {
    const Wire path = ctx.wires(params.at("path"), "the path of the pattern");
    const Json& along = params.at("along");
    const auto method = params.value("pathMethod", "translate");
    if (method != "translate" && method != "rigid") {
      throw std::invalid_argument("the path method of a pattern is translate or rigid");
    }
    // Distances are lengths along the path, or percents of its length.
    const double whole = path.curve.length();
    const double scale = along.value("percent", false) ? whole / 100.0 : 1.0;
    // Round a closed path the last instance would land on the first, as round a full circle.
    const Spacing spacing = spacingOf(ctx, along, "along.", path.curve.closed() ? std::optional(whole / scale) : std::nullopt);
    const auto start = path.curve.placeAlong(0.0);
    for (int i = 1; i < spacing.count; ++i) {
      const double at = spacing.offset(i) * scale;
      if (at < -1e-9 || at > whole + 1e-7) {
        throw std::runtime_error("instance (" + std::to_string(i) + ",0) lies beyond the end of the path, which is " + std::to_string(whole) + " long");
      }
      const auto place = path.curve.placeAlong(std::min(at, whole));
      kernel::Motion motion;
      if (method == "rigid") {
        std::vector<Vec> between;
        for (const double part : {0.5, 0.25, 0.75}) {
          between.push_back(path.curve.placeAlong(std::min(at, whole) * part).tangent);
        }
        motion = turnBetween(start.tangent, place.tangent, start.point, between);
      }
      motion.translation = minus(place.point, start.point);
      add(i, 0, motion);
    }
  } else {
    throw std::invalid_argument("unknown layout of pattern: " + layout);
  }
  if (instances.empty()) {
    throw std::runtime_error("the pattern has no instance besides the original: nothing would change");
  }
  return instances;
}

// Where each instance is: what a pattern of components follows.
Json layoutToJson(const std::vector<Instance>& instances) {
  Json list = Json::array();
  for (const Instance& instance : instances) {
    Json motion = {{"translation", instance.motion.translation}, {"angle", instance.motion.angle}};
    if (instance.motion.axis) {
      motion["axis"] = axisToJson(*instance.motion.axis);
    }
    list.push_back({{"index", {instance.i, instance.j}}, {"motion", std::move(motion)}});
  }
  return list;
}

// The copies left out, said in the feature's `info`; none made at all refuses the feature, which would add nothing.
void reportFailedCopies(Context& ctx, const std::vector<FailedCopy>& failed, bool anyMade) {
  if (failed.empty()) {
    return;
  }
  if (!anyMade) {
    throw std::runtime_error(failed.front().reason);
  }
  Json list = Json::array();
  for (const FailedCopy& copy : failed) {
    list.push_back({{"instance", copy.label}, {"feature", copy.source}, {"reason", copy.reason}});
  }
  ctx.feature.info["failed"] = std::move(list);
}

void applyPattern(Context& ctx) {
  const Json& params = ctx.feature.params;
  const auto sources = sourcesOf(ctx, params, false);
  const auto instances = instancesOf(ctx, params);
  std::vector<ToolEntry> made;
  std::vector<Deferred> deferred;
  Checkpoint checkpoint(ctx.state);
  for (const Instance& instance : instances) {
    repeat(ctx, sources, instance.label(),
           [&](const kernel::Solid& tool, const std::string& prefix) { return tool.transformed(instance.motion, prefix); },
           [&](const Vec& point) {
             const kernel::Motion& motion = instance.motion;
             const Vec turnedRound = motion.axis ? plus(motion.axis->point, turned(minus(point, motion.axis->point),
                                                                                   unit(motion.axis->direction, "the axis of the pattern"), motion.angle))
                                                 : point;
             return plus(turnedRound, motion.translation);
           },
           made, nullptr, &deferred);
  }
  std::vector<FailedCopy> failed;
  const std::set<std::size_t> dropped = applyDeferred(ctx.state, made, deferred, &failed);
  for (const std::size_t index : std::views::reverse(dropped)) {
    made.erase(made.begin() + static_cast<std::ptrdiff_t>(index));
  }
  reportFailedCopies(ctx, failed, !made.empty());
  checkpoint.kept = true;
  // An instance with a copy left out is not counted, nor followed by a pattern of components.
  std::vector<Instance> built;
  std::copy_if(instances.begin(), instances.end(), std::back_inserter(built), [&](const Instance& instance) {
    return std::none_of(failed.begin(), failed.end(), [&](const FailedCopy& copy) { return copy.label == instance.label(); });
  });
  ctx.feature.info["instances"] = built.size();
  ctx.feature.info["layout"] = layoutToJson(built);
  ctx.state.tools[ctx.feature.id] = std::move(made);
}

Body& namedOrOnly(Context& ctx, const Json& params);

// Pattern Geometry, for bodies: each instance is a body of its own, named
// after the feature and the place of the instance.
void applyPatternGeometry(Context& ctx) {
  const Json& params = ctx.feature.params;
  const Body& source = namedOrOnly(ctx, params);
  const std::string name = source.name;
  const kernel::Solid original = source.solid.copy();
  const auto instances = instancesOf(ctx, params);
  Json created = Json::array();
  for (const Instance& instance : instances) {
    const std::string body = ctx.tag() + ":" + instance.label();
    ctx.state.bodies.push_back({body, ctx.feature.id, original.transformed(instance.motion, "patternGeometry:" + ctx.tag() + ":" + instance.label() + ":")});
    created.push_back(body);
  }
  ctx.feature.info["body"] = name;
  ctx.feature.info["bodies"] = std::move(created);
  ctx.feature.info["instances"] = instances.size();
  ctx.feature.info["layout"] = layoutToJson(instances);
}

// Pattern Face: a pocket, a hole or a boss given by its faces, copied in the body it belongs to.
void applyPatternFace(Context& ctx) {
  const Json& params = ctx.feature.params;
  const auto names = selected(ctx, params.at("faces"), kernel::EntityKind::Face, "faces", params);
  Body& body = workBody(ctx, params, kernel::EntityKind::Face, names);
  const auto ids = idsOf(body.solid, kernel::EntityKind::Face, names, "a face it copies");
  const auto instances = instancesOf(ctx, params);
  std::vector<kernel::Motion> motions;
  std::vector<std::string> prefixes;
  for (const Instance& instance : instances) {
    motions.push_back(instance.motion);
    prefixes.push_back("patternFace:" + ctx.tag() + ":" + instance.label() + ":");
  }
  body.solid = body.solid.facesCopied(ids, motions, prefixes);
  ctx.feature.info["body"] = body.name;
  ctx.feature.info["instances"] = instances.size();
  ctx.feature.info["layout"] = layoutToJson(instances);
}

// Mirror Face: a pocket, a hole or a boss given by its faces, reflected in a plane into the body it belongs to.
void applyMirrorFace(Context& ctx) {
  const Json& params = ctx.feature.params;
  const auto names = selected(ctx, params.at("faces"), kernel::EntityKind::Face, "faces", params);
  Body& body = workBody(ctx, params, kernel::EntityKind::Face, names);
  const auto ids = idsOf(body.solid, kernel::EntityKind::Face, names, "a face it copies");
  kernel::Motion reflection;
  reflection.mirror = ctx.plane(params.at("plane"), "the mirror plane");
  const std::vector<kernel::Motion> motions{reflection};
  const std::vector<std::string> prefixes{"mirrorFace:" + ctx.tag() + ":"};
  body.solid = body.solid.facesCopied(ids, motions, prefixes);
  ctx.feature.info["body"] = body.name;
}

void apply(Context& ctx);

// The tools a feature has when it is built on the part reflected in a plane.
// Reflected back, they are what the feature gives with mirrored inputs on the
// part as it is: a limit such as through all or until next is then solved on
// the mirrored side. Empty for a feature
// whose tools are themselves copies, which are reflected as they are.
std::optional<std::vector<ToolEntry>> builtOnReflection(Context& ctx, std::uint32_t source, const kernel::Frame& plane) {
  static const std::set<std::string> rebuildable = {"extrude", "revolve", "hole",     "sweepAlongGuide", "tube",
                                                    "block",   "cylinder", "cone",    "sphere"};
  const State& state = ctx.state;
  if (state.features == nullptr) {
    return std::nullopt;
  }
  const auto found = std::find_if(state.features->begin(), state.features->end(),
                                  [&](const Feature& feature) { return feature.id == source; });
  if (found == state.features->end() || !rebuildable.contains(found->type)) {
    return std::nullopt;
  }
  State reflected;
  reflected.features = state.features;
  for (const Body& body : state.bodies) {
    reflected.bodies.push_back({body.name, body.feature, body.solid.mirrored(plane, "")});
  }
  reflected.sketches = state.sketches;
  reflected.planes = state.planes;
  reflected.axes = state.axes;
  reflected.systems = state.systems;
  reflected.points = state.points;
  reflected.curves = state.curves;
  Feature again = *found;
  again.info = Json::object();
  Context inner{again, reflected, ctx.expressions};
  try {
    apply(inner);
  } catch (const Json::exception& error) {
    throw std::runtime_error(std::string("the copy cannot be built: a parameter of the original is missing (") + error.what() + ")");
  } catch (const kernel::GeometryFault&) {
    throw;
  } catch (const std::exception& error) {
    throw std::runtime_error(std::string("the copy cannot be built: on the mirrored side, ") + error.what());
  }
  const auto made = reflected.tools.find(source);
  if (made == reflected.tools.end()) {
    return std::nullopt;
  }
  return std::move(made->second);
}

void applyMirrorFeature(Context& ctx) {
  const Json& params = ctx.feature.params;
  auto sources = sourcesOf(ctx, params, true);
  const kernel::Frame plane = ctx.plane(params.at("plane"), "the mirror plane");
  std::vector<FailedCopy> failed;
  std::map<std::uint32_t, std::vector<ToolEntry>> rebuilt;
  Json which = Json::array();
  std::set<std::string> born;
  for (const std::uint32_t source : sources) {
    // A tool applied to a body an earlier source made goes to the copy of that body, which is not on the
    // part yet: it is reflected as it is.
    bool follows = false;
    for (const ToolEntry& entry : ctx.state.tools.at(source)) {
      if (entry.boolean == "none") {
        born.insert(entry.target);
      } else {
        follows = follows || born.contains(entry.target);
      }
    }
    if (follows) {
      continue;
    }
    try {
      if (auto tools = builtOnReflection(ctx, source, plane)) {
        rebuilt.emplace(source, std::move(*tools));
        which.push_back(source);
      }
    } catch (const std::runtime_error& error) {
      failed.push_back({"", source, error.what()});
    }
  }
  std::erase_if(sources, [&](std::uint32_t source) {
    return std::any_of(failed.begin(), failed.end(), [&](const FailedCopy& copy) { return copy.source == source; });
  });
  std::vector<ToolEntry> made;
  Checkpoint checkpoint(ctx.state);
  repeat(ctx, sources, "", [&](const kernel::Solid& tool, const std::string& prefix) { return tool.mirrored(plane, prefix); },
         [&](const Vec& point) { return minus(point, scaled(plane.normal, 2.0 * dot(minus(point, plane.origin), plane.normal))); }, made,
         &rebuilt, nullptr, &failed);
  reportFailedCopies(ctx, failed, !made.empty());
  checkpoint.kept = true;
  ctx.feature.info["rebuilt"] = std::move(which);
  ctx.state.tools[ctx.feature.id] = std::move(made);
}

Body& namedOrOnly(Context& ctx, const Json& params) { return workBody(ctx, params, kernel::EntityKind::Face, {}); }

void applyMirrorBody(Context& ctx) {
  const Json& params = ctx.feature.params;
  const kernel::Frame plane = ctx.plane(params.at("plane"), "the mirror plane");
  const Body& source = namedOrOnly(ctx, params);
  kernel::Solid copy = source.solid.mirrored(plane, "mirror:" + ctx.tag() + ":");
  ctx.feature.info["body"] = source.name;
  ctx.state.bodies.push_back({ctx.tag(), ctx.feature.id, std::move(copy)});
  ctx.feature.info["bodies"] = Json::array({ctx.tag()});
}

// The faces of a feature that takes sets of faces, each with its value under
// `key`, or one set given flat in the parameters.
std::vector<std::pair<std::vector<std::string>, double>> faceSets(Context& ctx, const Json& params, const char* key) {
  std::vector<std::pair<std::vector<std::string>, double>> sets;
  const auto read = [&](const Json& set, const std::string& prefix) {
    sets.emplace_back(selected(ctx, set.at("faces"), kernel::EntityKind::Face, prefix + "faces", params), ctx.num(set, key, prefix));
  };
  if (params.contains("sets")) {
    std::size_t index = 0;
    for (const auto& set : params["sets"]) {
      read(set, "sets." + std::to_string(index++) + ".");
    }
  } else {
    read(params, "");
  }
  return sets;
}

// Each face with the value of its set; a face in two sets is refused.
std::vector<std::pair<std::uint32_t, double>> faceValues(const Body& body,
                                                         const std::vector<std::pair<std::vector<std::string>, double>>& sets,
                                                         const char* what) {
  std::vector<std::pair<std::uint32_t, double>> each;
  for (const auto& [names, value] : sets) {
    for (const std::uint32_t id : idsOf(body.solid, kernel::EntityKind::Face, names, what)) {
      if (std::any_of(each.begin(), each.end(), [&](const auto& entry) { return entry.first == id; })) {
        throw std::invalid_argument("a face is in two sets: " + body.solid.faceNames()[id - 1]);
      }
      each.emplace_back(id, value);
    }
  }
  return each;
}

std::vector<std::string> allFaces(const std::vector<std::pair<std::vector<std::string>, double>>& sets) {
  std::vector<std::string> all;
  for (const auto& set : sets) {
    all.insert(all.end(), set.first.begin(), set.first.end());
  }
  return all;
}

void applyShell(Context& ctx) {
  const Json& params = ctx.feature.params;
  const auto type = params.value("type", "removeFaces");
  if (type != "removeFaces" && type != "shellAllFaces") {
    throw std::invalid_argument("unknown type of shell: " + type);
  }
  const auto faces = type == "removeFaces" ? selected(ctx, params.at("faces"), kernel::EntityKind::Face, "faces", params) : std::vector<std::string>{};
  if (type == "removeFaces" && faces.empty()) {
    throw std::invalid_argument("at least one face to remove is needed, or the type shellAllFaces");
  }
  Body& body = workBody(ctx, params, kernel::EntityKind::Face, faces);
  const auto direction = params.value("direction", "inward");
  if (direction != "inward" && direction != "outward") {
    throw std::invalid_argument("the wall of a shell goes inward or outward");
  }
  const auto ids = idsOf(body.solid, kernel::EntityKind::Face, faces, "a face it removes");
  std::vector<std::pair<std::vector<std::string>, double>> sets;
  std::size_t index = 0;
  for (const Json& set : params.value("alternate", Json::array())) {
    const std::string prefix = "alternate." + std::to_string(index++) + ".";
    sets.emplace_back(selected(ctx, set.at("faces"), kernel::EntityKind::Face, prefix + "faces", params), ctx.num(set, "thickness", prefix));
  }
  body.solid = body.solid.shelled(ids, ctx.num(params, "thickness"), direction == "outward", "shell:" + ctx.tag(),
                                  faceValues(body, sets, "a face of an alternate thickness"));
  ctx.feature.info["body"] = body.name;
}

void applyDraft(Context& ctx) {
  const Json& params = ctx.feature.params;
  const std::string type = params.value("type", "face");
  if (type == "tangentToFaces") {
    throw std::invalid_argument("a draft tangent to faces is not built: the geometry kernel tilts faces about a hinge and cannot keep them tangent to rounded faces");
  }
  if (type == "partingEdges") {
    throw std::invalid_argument("a draft to parting edges is not built: the geometry kernel tilts faces without splitting them, so it cannot leave a ledge along the edges");
  }
  if (type == "edges") {
    std::vector<std::pair<std::vector<std::string>, double>> sets;
    const auto read = [&](const Json& set, const std::string& prefix) {
      sets.emplace_back(selected(ctx, set.at("edges"), kernel::EntityKind::Edge, prefix + "edges", params), ctx.num(set, "angle", prefix));
    };
    if (params.contains("sets")) {
      std::size_t index = 0;
      for (const auto& set : params["sets"]) {
        read(set, "sets." + std::to_string(index++) + ".");
      }
    } else {
      read(params, "");
    }
    std::vector<std::string> all;
    for (const auto& [names, angle] : sets) {
      all.insert(all.end(), names.begin(), names.end());
    }
    Body& body = workBody(ctx, params, kernel::EntityKind::Edge, all);
    std::vector<std::pair<std::uint32_t, double>> each;
    for (const auto& [names, angle] : sets) {
      for (const std::uint32_t id : idsOf(body.solid, kernel::EntityKind::Edge, names, "an edge it drafts from")) {
        if (std::any_of(each.begin(), each.end(), [&](const auto& entry) { return entry.first == id; })) {
          throw std::invalid_argument("an edge is in two sets: " + body.solid.edgeNames()[id - 1]);
        }
        each.emplace_back(id, angle);
      }
    }
    // As the reference modeler infers it, the draw direction is +Z when none is given.
    const Vec direction = params.contains("direction") ? unit(ctx.axis(params["direction"], "the draw direction").direction, "the draw direction")
                                                       : Vec{0.0, 0.0, 1.0};
    body.solid = body.solid.draftedFromEdges(each, direction);
    ctx.feature.info["body"] = body.name;
    return;
  }
  if (type != "face") {
    throw std::invalid_argument("unknown type of draft: " + type);
  }
  const auto sets = faceSets(ctx, params, "angle");
  Body& body = workBody(ctx, params, kernel::EntityKind::Face, allFaces(sets));
  const kernel::Frame plane = ctx.plane(params.at("plane"), "the stationary plane");
  const Vec direction = params.contains("direction")
                            ? unit(ctx.axis(params["direction"], "the draw direction").direction, "the draw direction")
                            : plane.normal;
  body.solid = body.solid.drafted(faceValues(body, sets, "a face it drafts"), plane, direction);
  ctx.feature.info["body"] = body.name;
}

void applyOffsetFace(Context& ctx) {
  const Json& params = ctx.feature.params;
  const auto sets = faceSets(ctx, params, "distance");
  Body& body = workBody(ctx, params, kernel::EntityKind::Face, allFaces(sets));
  if (sets.size() == 1) {
    const auto ids = idsOf(body.solid, kernel::EntityKind::Face, sets.front().first, "a face it offsets");
    body.solid = body.solid.facesOffset(ids, sets.front().second);
  } else {
    for (std::size_t k = 0; k < sets.size(); ++k) {
      if (!(std::abs(sets[k].second) > 1e-9)) {
        throw std::invalid_argument("set " + std::to_string(k + 1) + ": an offset of zero changes nothing");
      }
    }
    body.solid = body.solid.facesOffsetEach(faceValues(body, sets, "a face it offsets"));
  }
  ctx.feature.info["body"] = body.name;
}

void applyScaleBody(Context& ctx) {
  const Json& params = ctx.feature.params;
  Body& body = namedOrOnly(ctx, params);
  const Vec centre = params.contains("point") ? ctx.point(params["point"], "point") : Vec{0.0, 0.0, 0.0};
  body.solid = body.solid.scaled(centre, ctx.num(params, "factor"));
  ctx.feature.info["body"] = body.name;
}

namespace {

// The tool of a trim or a split given by a face that is no plane: that face
// of a solid, or the whole of the sheet it belongs to.
struct FaceTool {
  const kernel::Solid* solid = nullptr;
  std::vector<std::uint32_t> ids;
};

// Every reference but a face that is not planar cuts as a plane, by a half-space.
bool cutsAsPlane(Context& ctx, const Json& ref) { return ref.value("type", "") != "face" || designatesPlane(ctx, ref, "the tool"); }

FaceTool faceTool(Context& ctx, const Json& ref, const Body& target) {
  const EntityOn on = ctx.surface(ref, "the face it cuts with");
  if (on.body == &target) {
    throw std::invalid_argument("the tool is a face of the body it cuts: choose a face of another body, a sheet or a plane");
  }
  FaceTool tool{&on.body->solid, {}};
  if (!on.body->solid.sheet()) {
    tool.ids.push_back(on.id);
  }
  return tool;
}

}  // namespace

void applyTrimBody(Context& ctx) {
  const Json& params = ctx.feature.params;
  Body& body = namedOrOnly(ctx, params);
  const Json& ref = params.at("plane");
  const std::string cut = "trim:" + ctx.tag() + ":cut";
  if (cutsAsPlane(ctx, ref)) {
    const kernel::Frame plane = ctx.plane(ref, "the plane it cuts with");
    kernel::Solid kept = body.solid.trimmed(plane, cut);
    if (ctx.state.toolsOf == ctx.feature.id) {
      ctx.state.shown.push_back(body.solid.trimmed(kernel::planeFrame(plane.origin, scaled(plane.normal, -1.0)), cut));
    }
    body.solid = std::move(kept);
  } else {
    const FaceTool tool = faceTool(ctx, ref, body);
    // As with a plane, the side the normal of the tool points to is removed.
    const bool reverse = ref.value("reverse", false);
    kernel::Solid kept = body.solid.trimmedBy(*tool.solid, tool.ids, reverse, cut);
    if (ctx.state.toolsOf == ctx.feature.id) {
      ctx.state.shown.push_back(body.solid.trimmedBy(*tool.solid, tool.ids, !reverse, cut));
    }
    body.solid = std::move(kept);
  }
  ctx.feature.info["body"] = body.name;
}

namespace {

// The sheet an Extrude or a Revolve tool of a split sweeps, through the whole body.
kernel::Solid sweptTool(Context& ctx, const Json& tool, const kernel::Solid& target) {
  const auto type = tool.value("type", "");
  const std::string prefix = "split:" + ctx.tag() + ":tool";
  if (type == "extrude") {
    std::optional<Vec> vector;
    if (tool.contains("direction")) {
      vector = unit(ctx.axis(tool["direction"], "the direction of the tool").direction, "the direction of the tool");
    }
    const SweptSection section = sectionOf(ctx, tool, &vector);
    const Vec direction = vector ? *vector : section.profile.frame.normal;
    const auto reach = target.extentAlong(section.profile.frame.origin, direction);
    const double margin = section.radius + 1.0;
    return kernel::Solid::extrudeSheet(section.profile, reach[0] - margin, reach[1] + margin, prefix, direction);
  }
  if (type == "revolve") {
    const SweptSection section = sectionOf(ctx, tool);
    return kernel::Solid::revolveSheet(section.profile, ctx.axis(tool.at("axis"), "the axis of the tool"), 0.0, 360.0, prefix);
  }
  throw std::invalid_argument("unknown tool of a split: " + type + "; it is extrude or revolve");
}

}  // namespace

void applySplitBody(Context& ctx) {
  const Json& params = ctx.feature.params;
  Body& body = namedOrOnly(ctx, params);
  const std::string cut = "split:" + ctx.tag() + ":cut";
  std::vector<kernel::SolidPiece> pieces;
  if (params.contains("tool")) {
    pieces = body.solid.splitBy(sweptTool(ctx, params["tool"], body.solid), {}, cut);
  } else if (cutsAsPlane(ctx, params.at("plane")) && body.solid.sheet()) {
    pieces = body.solid.sheetSplitBy(ctx.plane(params.at("plane"), "the plane it cuts with"));
  } else if (cutsAsPlane(ctx, params.at("plane"))) {
    const kernel::Frame plane = ctx.plane(params.at("plane"), "the plane it cuts with");
    const kernel::Frame flipped = kernel::planeFrame(plane.origin, scaled(plane.normal, -1.0));
    // Both sides are worked out before the body is touched: a plane that misses it must leave it whole.
    // A split removes nothing: the trims' two refusals that speak of a side removed are said as a split's; a
    // failed or invalid cut keeps its own reason.
    const auto side = [&](const kernel::Frame& frame) {
      try {
        return body.solid.trimmed(frame, cut);
      } catch (const std::runtime_error& error) {
        const std::string_view why = error.what();
        if (why.starts_with("nothing would remain") || why.starts_with("the plane does not cut the body: nothing would be removed")) {
          throw std::runtime_error("the plane does not cut the body through: the body lies entirely on one side of it");
        }
        throw;
      }
    };
    kernel::Solid behind = side(plane);
    kernel::Solid ahead = side(flipped);
    pieces.push_back({std::move(behind), false});
    pieces.push_back({std::move(ahead), true});
  } else {
    const FaceTool tool = faceTool(ctx, params.at("plane"), body);
    pieces = body.solid.splitBy(*tool.solid, tool.ids, cut);
  }
  // The body keeps its name on a piece behind the tool; the others are bodies named after the split.
  const auto kept = std::find_if(pieces.begin(), pieces.end(), [](const kernel::SolidPiece& piece) { return !piece.ahead; });
  if (kept != pieces.end()) {
    std::rotate(pieces.begin(), kept, kept + 1);
  }
  body.solid = std::move(pieces.front().solid);
  ctx.feature.info["body"] = body.name;
  Json created = Json::array();
  for (std::size_t k = 1; k < pieces.size(); ++k) {
    const std::string name = k == 1 ? ctx.tag() : ctx.tag() + ":" + std::to_string(k);
    ctx.state.bodies.push_back({name, ctx.feature.id, std::move(pieces[k].solid)});
    created.push_back(name);
  }
  ctx.feature.info["bodies"] = std::move(created);
}

void applyImportedStl(Context& ctx) {
  const Json& params = ctx.feature.params;
  static const std::map<std::string, double> units = {{"mm", 1.0}, {"in", 25.4}, {"m", 1000.0}};
  const std::string unit = params.value("units", "mm");
  const auto scale = units.find(unit);
  if (scale == units.end()) {
    throw std::invalid_argument("the units of an STL file are mm, in or m");
  }
  const std::optional<std::string> bytes = kernel::bytesOfBase64(params.at("content").get<std::string>());
  if (!bytes) {
    throw std::invalid_argument("the content of an STL import must be base64");
  }
  kernel::FacetMesh mesh = kernel::readStl(*bytes, scale->second);
  const std::size_t read = mesh.triangles.size();
  const std::size_t degenerate = mesh.degenerate;
  const bool convert = params.value("convert", false);
  // Degrees; 30 as before when absent.
  const double featureDegrees = params.value("featureAngle", 30.0);
  if (!(featureDegrees > 0.0 && featureDegrees <= 90.0)) {
    throw std::invalid_argument("the feature angle of an STL import runs above 0 up to 90 degrees");
  }
  const double featureAngle = featureDegrees == 30.0 ? kernel::facetFeatureAngle : featureDegrees * std::numbers::pi / 180.0;
  if (convert && read > kernel::facetLimits().convertible) {
    throw std::invalid_argument("the mesh has " + std::to_string(read) + " triangles: at most " +
                                std::to_string(kernel::facetLimits().convertible) + " can be converted to a solid");
  }
  const kernel::FacetMeasures measures = kernel::facetMeasures(mesh);
  // `bodies` "each": a file of several bodies gives a body for each. Absent, as in documents saved before,
  // the file is one body, so that their references to its faces still hold.
  std::vector<kernel::FacetMesh> meshes;
  if (params.value("bodies", "one") == "each") {
    meshes = kernel::facetBodies(std::move(mesh), measures);
  } else {
    meshes.push_back(std::move(mesh));
  }
  std::size_t open = 0;
  if (meshes.size() == 1) {
    open = measures.closed ? 0 : 1;
  } else {
    open = static_cast<std::size_t>(std::count_if(meshes.begin(), meshes.end(), [](const kernel::FacetMesh& body) { return !kernel::facetMeasures(body).closed; }));
  }
  if (convert && open > 0) {
    throw std::invalid_argument("the mesh is not closed: only a closed mesh can be converted to a solid");
  }
  // Named as the solids of a STEP file of several; the display limit is shared by the bodies of the file.
  Json created = Json::array();
  const std::size_t display = kernel::facetLimits().display;
  for (std::size_t k = 0; k < meshes.size(); ++k) {
    const std::string name = meshes.size() == 1 ? ctx.tag() : ctx.tag() + ":" + std::to_string(k + 1);
    const std::string prefix = "facet:" + name;
    const std::size_t share = read > display ? std::max<std::size_t>(1, display * meshes[k].triangles.size() / read) : display;
    ctx.state.bodies.push_back({name, ctx.feature.id, convert ? kernel::Solid::solidOfFacets(meshes[k], prefix) : kernel::Solid::facets(meshes[k], prefix, share, featureAngle)});
    ctx.state.bodies.back().facet = !convert;
    ctx.state.bodies.back().facetAngle = featureAngle;
    if (ctx.state.bodies.back().solid.simplifiedDisplay()) {
      ctx.feature.info["displaySimplified"] = true;
    }
    created.push_back(name);
  }
  ctx.feature.info["bodies"] = std::move(created);
  ctx.feature.info["triangles"] = measures.triangles;
  ctx.feature.info["closed"] = open == 0;
  if (meshes.size() > 1) {
    ctx.feature.info["open"] = open;
  }
  ctx.feature.info["converted"] = convert;
  if (degenerate > 0) {
    ctx.feature.info["degenerate"] = degenerate;
  }
}

void applyImportedBody(Context& ctx) {
  const timing::Stage building("feature.importedBody");
  const Json& params = ctx.feature.params;
  if (params.value("format", "step") == "stl") {
    applyImportedStl(ctx);
    return;
  }
  // "shapes": a part of an imported assembly, whose content is the stored form of its pieces.
  if (const std::string format = params.value("format", "step"); format != "step" && format != "shapes") {
    throw std::invalid_argument("only STEP and STL files can be imported");
  }
  // `names`: a solid split out of an import of several, which keeps the names of its body and faces there.
  const Json names = params.value("names", Json::object());
  kernel::StepImport imported = kernel::importStep(params.at("content").get<std::string>(), names.value("faces", "imported:" + ctx.tag()), names.value("from", std::size_t{0}));
  if (names.contains("body") && imported.solids.size() != 1) {
    throw std::invalid_argument("the stored shapes of this body hold several solids");
  }
  // A body is in one piece: a file of several solids gives a body for each.
  Json created = Json::array();
  for (std::size_t k = 0; k < imported.solids.size(); ++k) {
    const std::string name = names.contains("body") ? names["body"].get<std::string>() : imported.solids.size() == 1 ? ctx.tag() : ctx.tag() + ":" + std::to_string(k + 1);
    ctx.state.bodies.push_back({name, ctx.feature.id, std::move(imported.solids[k])});
    created.push_back(name);
  }
  ctx.feature.info["bodies"] = std::move(created);
  ctx.feature.source = std::move(imported.source);
  if (imported.madeSolid > 0) {
    ctx.feature.info["madeSolid"] = imported.madeSolid;
  }
  if (imported.leftOpen > 0) {
    ctx.feature.info["leftOpen"] = imported.leftOpen;
  }
  if (imported.healed > 0) {
    ctx.feature.info["healed"] = imported.healed;
    Json repaired = Json::array();
    for (const kernel::StepRepair& repair : imported.repairs) {
      if (const Json& bodies = ctx.feature.info["bodies"]; repair.solid < bodies.size()) {
        repaired.push_back({{"body", bodies[repair.solid]}, {"volumeBefore", repair.volumeBefore}, {"volumeAfter", repair.volumeAfter}});
      }
    }
    ctx.feature.info["repaired"] = std::move(repaired);
  }
}

// The bodies a frozen body replaces, summed: what it was frozen over, to tell later whether that changed.
Json frozenBasis(const std::vector<Body>& bodies) {
  double volume = 0.0;
  double area = 0.0;
  int faces = 0;
  int edges = 0;
  for (const Body& body : bodies) {
    const kernel::ShapeStats stats = body.solid.stats();
    volume += stats.volume;
    area += stats.area;
    faces += stats.faces;
    edges += stats.edges;
  }
  return {{"bodies", bodies.size()}, {"volume", volume}, {"area", area}, {"faces", faces}, {"edges", edges}};
}

bool sameBasis(const Json& held, const Json& now) {
  const auto close = [&](const char* key) {
    const double a = held.value(key, 0.0);
    const double b = now.value(key, 0.0);
    return std::abs(a - b) <= 1e-9 * std::max({std::abs(a), std::abs(b), 1.0});
  };
  const auto equal = [&](const char* key) { return held.value(key, -1) == now.value(key, -1); };
  return equal("bodies") && equal("faces") && equal("edges") && close("volume") && close("area");
}

// A stored exact shape put in place of every body the part has there. It refers to nothing upstream: an upstream
// change leaves its shape as it is, and is reported (`upstreamChanged`) against the bodies it was frozen over.
void applyFrozenBody(Context& ctx) {
  const timing::Stage building("feature.frozenBody");
  const Json& params = ctx.feature.params;
  if (const std::string format = params.value("format", "step"); format != "step" && format != "shapes") {
    throw std::invalid_argument("a frozen body is stored as STEP");
  }
  // `sheets`: the file's sheets are bodies too, each as written, and none is sewn into a solid.
  const bool sheets = params.value("sheets", false);
  kernel::StepImport imported;
  if (sheets) {
    imported.solids = kernel::importStepBodies(params.at("content").get<std::string>(), "frozen:" + ctx.tag());
  } else {
    imported = kernel::importStep(params.at("content").get<std::string>(), "frozen:" + ctx.tag());
  }
  if (imported.solids.empty()) {
    throw std::invalid_argument("the stored shape of this frozen body holds no solid");
  }
  const Json now = frozenBasis(ctx.state.bodies);
  Json replaced = Json::array();
  for (const Body& body : ctx.state.bodies) {
    replaced.push_back(body.name);
  }
  ctx.state.bodies.clear();
  Json created = Json::array();
  for (std::size_t k = 0; k < imported.solids.size(); ++k) {
    const std::string name = imported.solids.size() == 1 ? ctx.tag() : ctx.tag() + ":" + std::to_string(k + 1);
    ctx.state.bodies.push_back({name, ctx.feature.id, std::move(imported.solids[k])});
    created.push_back(name);
  }
  ctx.feature.info["bodies"] = std::move(created);
  ctx.feature.info["replaced"] = std::move(replaced);
  if (params.contains("basis") && !sameBasis(params["basis"], now)) {
    ctx.feature.info["upstreamChanged"] = true;
  }
  ctx.feature.source = std::move(imported.source);
}

// A feature of the source a history was read from that was not rebuilt: it holds its place and builds nothing.
// Why not a failure when unsuppressed: a failing feature cannot be added, and it is added before it is suppressed.
void applyPlaceholder(Context& ctx) {
  if (!ctx.feature.params.contains("source") || !ctx.feature.params["source"].is_string()) {
    throw std::invalid_argument("a placeholder names the type of the feature it stands for");
  }
  ctx.feature.info["bodies"] = Json::array();
}

void apply(Context& ctx) {
  static const std::map<std::string, void (*)(Context&)> builders = {
      {"sketch", applySketch},
      {"extrude", applyExtrude},
      {"revolve", applyRevolve},
      {"hole", applyHole},
      {"block", applyBlock},
      {"cylinder", applyCylinder},
      {"cone", applyCone},
      {"sphere", applySphere},
      {"unite", applyBoolean},
      {"subtract", applyBoolean},
      {"intersect", applyBoolean},
      {"embossBody", applyEmbossBody},
      {"datumPlane", applyDatumPlane},
      {"rasterImage", applyRasterImage},
      {"datumAxis", applyDatumAxis},
      {"datumCsys", applyDatumCsys},
      {"edgeBlend", applyEdgeBlend},
      {"chamfer", applyChamfer},
      {"pattern", applyPattern},
      {"patternGeometry", applyPatternGeometry},
      {"patternFace", applyPatternFace},
      {"mirrorFace", applyMirrorFace},
      {"mirrorFeature", applyMirrorFeature},
      {"mirrorBody", applyMirrorBody},
      {"extractBody", applyExtractBody},
      {"shell", applyShell},
      {"draft", applyDraft},
      {"offsetFace", applyOffsetFace},
      {"boss", applyBoss},
      {"pocket", applyPocket},
      {"pad", applyPad},
      {"slot", applySlot},
      {"groove", applyGroove},
      {"thread", applyThread},
      {"rib", applyRib},
      {"sheetTab", applySheetTab},
      {"sheetFlange", applySheetFlange},
      {"sheetHem", applySheetHem},
      {"sheetBreakCorner", applySheetBreakCorner},
      {"sheetClosedCorner", applySheetClosedCorner},
      {"sheetContourFlange", applySheetContourFlange},
      {"sheetBend", applySheetBend},
      {"sheetJog", applySheetJog},
      {"sheetUnbend", applySheetUnbend},
      {"sheetRebend", applySheetRebend},
      {"sheetFlatSolid", applySheetFlatSolid},
      {"sheetFlatPattern", applySheetFlatPattern},
      {"boundedPlane", applyBoundedPlane},
      {"thicken", applyThicken},
      {"sew", applySew},
      {"trimSheet", applyTrimSheet},
      {"extendSheet", applyExtendSheet},
      {"offsetSurface", applyOffsetSurface},
      {"variableOffset", applyVariableOffset},
      {"variableOffsetFace", applyVariableOffsetFace},
      {"unsew", applyUnsew},
      {"untrim", applyUntrim},
      {"trimAndExtend", applyTrimAndExtend},
      {"patch", applyPatch},
      {"throughCurves", applyThroughCurves},
      {"ruled", applyRuled},
      {"swept", applySwept},
      {"fillSurface", applyFillSurface},
      {"nSidedSurface", applyNSidedSurface},
      {"bridgeSurface", applyBridgeSurface},
      {"lawExtension", applyLawExtension},
      {"globalShaping", applyGlobalShaping},
      {"faceBlend", applyFaceBlend},
      {"throughCurveMesh", applyThroughCurveMesh},
      {"patchOpenings", applyPatchOpenings},
      {"deleteFace", applyDeleteFace},
      {"moveFace", applyMoveFace},
      {"moveObject", applyMoveObject},
      {"offsetRegion", applyOffsetRegion},
      {"resizeBlend", applyResizeBlend},
      {"resizeHole", applyResizeHole},
      {"linearDimension", applyLinearDimension},
      {"replaceFace", applyReplaceFace},
      {"scaleBody", applyScaleBody},
      {"trimBody", applyTrimBody},
      {"splitBody", applySplitBody},
      {"importedBody", applyImportedBody},
      {"frozenBody", applyFrozenBody},
      {"placeholder", applyPlaceholder},
      {"waveLink", applyWaveLink},
      {"assemblyCut", applyAssemblyCut},
      {"deleteBody", applyDeleteBody},
      {"sweepAlongGuide", applySweep},
      {"tube", applyTube},
      {"point", applyPoint},
      {"line", applyLine},
      {"arc", applyArc},
      {"circle", applyArc},
      {"rectangle", applyRectangle},
      {"polygon", applyPolygon},
      {"helix", applyHelix},
      {"text", applyText},
      {"spline", applySpline},
      {"projectCurve", applyProjectCurve},
      {"intersectionCurve", applyIntersectionCurve},
      {"offsetCurve", applyOffsetCurve},
      {"extractCurve", applyExtractCurve},
      {"compositeCurve", applyCompositeCurve},
      {"bridgeCurve", applyBridgeCurve},
  };
  const auto found = builders.find(ctx.feature.type);
  if (found == builders.end()) {
    throw std::invalid_argument("unknown feature type: " + ctx.feature.type);
  }
  found->second(ctx);
}

// A token of a name that designates a feature: a word, a colon and a number,
// at the start of the name or after one of the signs that join names.
void featuresNamedIn(const std::string& text, std::set<std::uint32_t>& found, const NameOwners& owners) {
  std::size_t at = 0;
  while (at < text.size()) {
    const bool starts = at == 0 || std::string("(|[;,").find(text[at - 1]) != std::string::npos;
    std::size_t word = at;
    while (word < text.size() && std::isalpha(static_cast<unsigned char>(text[word])) != 0) {
      ++word;
    }
    if (starts && word > at && word < text.size() && text[word] == ':') {
      std::size_t digits = word + 1;
      while (digits < text.size() && std::isdigit(static_cast<unsigned char>(text[digits])) != 0) {
        ++digits;
      }
      if (digits > word + 1 && digits - word < 11) {
        const auto named = static_cast<std::uint32_t>(std::stoul(text.substr(word + 1, digits - word - 1)));
        std::size_t rank = 0;
        if (std::string_view(text).substr(at, word - at) == "imported" && digits + 1 < text.size() && text[digits] == '#') {
          for (std::size_t k = digits + 1; k < text.size() && k < digits + 11 && std::isdigit(static_cast<unsigned char>(text[k])) != 0; ++k) {
            rank = rank * 10 + static_cast<std::size_t>(text[k] - '0');
          }
        }
        found.insert(owners.ownerOfFace(named, rank).value_or(named));
      }
    }
    at = word > at ? word : at + 1;
  }
}

void bodyFeature(const Json& value, std::set<std::uint32_t>& found, const NameOwners& owners) {
  const std::string name = value.is_string() ? value.get<std::string>()
                                              : value.is_number_integer() ? std::to_string(value.get<std::uint32_t>()) : "";
  std::size_t digits = 0;
  while (digits < name.size() && std::isdigit(static_cast<unsigned char>(name[digits])) != 0) {
    ++digits;
  }
  if (const auto owner = owners.bodies.find(name); owner != owners.bodies.end()) {
    found.insert(owner->second);
  } else if (digits > 0 && digits < 10) {
    found.insert(static_cast<std::uint32_t>(std::stoul(name.substr(0, digits))));
  }
}

void collectDependencies(const Json& node, const std::string& key, std::set<std::uint32_t>& found, const NameOwners& owners) {
  if (node.is_object()) {
    const std::string type = node.contains("type") && node["type"].is_string() ? node["type"].get<std::string>() : "";
    if ((type == "feature" || type == "curve") && node.contains("id") && node["id"].is_number_integer()) {
      found.insert(node["id"].get<std::uint32_t>());
    }
    if (type == "datum" && node.contains("name")) {
      found.insert(0U);
    }
    if (type == "body" && node.contains("name")) {
      bodyFeature(node["name"], found, owners);
    }
    for (const auto& [name, child] : node.items()) {
      if (name == "entities" && child.is_array()) {
        // A sketch depends on what its projected curves were projected from.
        for (const auto& entity : child) {
          if (entity.is_object() && entity.contains("projected")) {
            collectDependencies(entity["projected"], "projected", found, owners);
          }
        }
        continue;
      }
      if (name == "entities" || name == "constraints" || name == "content" || name == "link" || name == "expressionNames" || (name == "names" && type.empty())) {
        continue;
      }
      if ((name == "sketch" || name == "curve" || (name == "feature" && type == "rule")) && child.is_number_integer()) {
        found.insert(child.get<std::uint32_t>());
      } else if (name == "body" || name == "target" || ((name == "object" || name == "object2") && !child.is_object())) {
        bodyFeature(child, found, owners);
      } else if (name == "tools" || name == "targets" || name == "features" || (name == "bodies" && type.empty())) {
        for (const auto& item : child) {
          if (name == "tools" || name == "targets" || name == "bodies") {
            bodyFeature(item, found, owners);
          } else if (item.is_number_integer()) {
            found.insert(item.get<std::uint32_t>());
          }
        }
      } else {
        collectDependencies(child, name, found, owners);
      }
    }
  } else if (node.is_array()) {
    for (const auto& child : node) {
      collectDependencies(child, key, found, owners);
    }
  } else if (node.is_string() && (key == "name" || key == "edges" || key == "faces" || key == "edge" || key == "vertex" || key == "seed" ||
                                  key == "face" || key == "boundary" || key.ends_with("Faces"))) {
    featuresNamedIn(node.get<std::string>(), found, owners);
  }
}

// Turns every {"type": "face" | "edge" | "vertex", "id"} into its form by
// name, and every list of ids into a list of names. Lists of ids belong to
// the body the feature works on, which they thereby designate.
// What stands for the body of lists of ids that are not all on one body.
const char* const onSeveralBodies = "\x01";

void namesForIds(Json& node, const Entering& where, std::string& ownBody, bool severalBodies) {
  const std::vector<Body>& bodies = where.bodies;
  if (node.is_array()) {
    for (auto& child : node) {
      namesForIds(child, where, ownBody, severalBodies);
    }
    return;
  }
  if (!node.is_object()) {
    return;
  }
  if (node.contains("relativeTo")) {
    const auto to = node["relativeTo"].is_string() ? node["relativeTo"].get<std::string>() : "";
    if (to != "wcs" && to != "absolute") {
      throw std::invalid_argument("coordinates are relative to wcs or absolute");
    }
    node.erase("relativeTo");
    if (to == "wcs") {
      node["frame"] = frameToJson(where.wcs);
    }
  }
  if (node.contains("type") && node["type"] == "wcs") {
    // A plane or an axis of the work coordinate system is kept as what it is now.
    const bool reverse = node.value("reverse", false);
    if (node.contains("axis")) {
      const auto name = node["axis"].get<std::string>();
      if (name != "X" && name != "Y" && name != "Z") {
        throw std::invalid_argument("unknown axis of the work coordinate system: " + name);
      }
      node = {{"type", "vector"}, {"direction", name == "X" ? where.wcs.x : name == "Y" ? where.wcs.y : where.wcs.normal},
              {"point", where.wcs.origin}};
    } else {
      node = {{"type", "frame"}, {"frame", frameToJson(systemPlane(where.wcs, node.value("plane", "XY")))}};
    }
    if (reverse) {
      node["reverse"] = true;
    }
    return;
  }
  const auto kind = node.contains("type") && node["type"].is_string() ? kindNamed(node["type"].get<std::string>()) : std::nullopt;
  if (kind && node.contains("id") && node["id"].get<std::uint32_t>() > wireBase && *kind != kernel::EntityKind::Face) {
    // An id above the base designates an edge or a vertex of a curve, counted over the curves in order.
    std::uint32_t rank = node["id"].get<std::uint32_t>() - wireBase;
    for (const auto& [feature, curve] : where.curves) {
      const auto names = *kind == kernel::EntityKind::Edge ? curve.edgeNames() : curve.vertexNames();
      if (rank <= names.size()) {
        node.erase("id");
        node["curve"] = feature;
        node["name"] = names[rank - 1];
        return;
      }
      rank -= static_cast<std::uint32_t>(names.size());
    }
    throw std::invalid_argument(std::string("unknown ") + kindWord(*kind) + " of a curve: " + std::to_string(node["id"].get<std::uint32_t>()));
  }
  if (kind && node.contains("id")) {
    const auto id = node["id"].get<std::uint32_t>();
    const Located where = locate(bodies, *kind, id);
    if (where.body == nullptr) {
      throw std::invalid_argument(bodies.empty() ? "there is no solid to select on" : std::string("unknown ") + kindWord(*kind) + " " + std::to_string(id));
    }
    node.erase("id");
    node["name"] = namesOf(where.body->solid, *kind)[where.id - 1];
    if (bodies.size() > 1) {
      node["body"] = where.body->name;
    }
    return;
  }
  for (const auto& [listed, named, entity] : {std::tuple("edgeIds", "edges", kernel::EntityKind::Edge),
                                              std::tuple("faceIds", "faces", kernel::EntityKind::Face)}) {
    if (!node.contains(listed)) {
      continue;
    }
    if (bodies.empty()) {
      throw std::invalid_argument(std::string("there is no solid to select ") + named + " on");
    }
    Json names = Json::array();
    for (const auto& item : node[listed]) {
      const auto id = item.get<std::uint32_t>();
      const Located where = locate(bodies, entity, id);
      if (where.body == nullptr) {
        throw std::invalid_argument(std::string("unknown ") + kindWord(entity) + " " + std::to_string(id));
      }
      if (!ownBody.empty() && ownBody != where.body->name) {
        if (!severalBodies || entity != kernel::EntityKind::Edge) {
          throw std::invalid_argument(std::string("the ") + named + " selected are not all on the same body");
        }
        ownBody = onSeveralBodies;
      } else {
        ownBody = where.body->name;
      }
      names.push_back(namesOf(where.body->solid, entity)[where.id - 1]);
    }
    node.erase(listed);
    node[named] = std::move(names);
  }
  for (auto& [name, child] : node.items()) {
    if (name != "entities" && name != "constraints" && name != "content" && name != "link") {
      namesForIds(child, where, ownBody, severalBodies);
    }
  }
}

void visitFormulas(Json& node, const std::string& key, const std::function<void(std::string&)>& visit) {
  if (node.is_object()) {
    for (auto& [name, child] : node.items()) {
      if (name == "entities" || name == "content" || name == "link" || name == "expressionNames") {
        continue;
      }
      if (child.is_string()) {
        // A point or a vector By Expression names its expression: read, renamed and kept as a formula is.
        if (scalarKeys().contains(name) || name == "expression") {
          visit(child.get_ref<std::string&>());
        }
      } else {
        visitFormulas(child, name, visit);
      }
    }
  } else if (node.is_array()) {
    for (auto& child : node) {
      if (child.is_string()) {
        if (vectorKeys().contains(key)) {
          visit(child.get_ref<std::string&>());
        }
      } else {
        visitFormulas(child, key, visit);
      }
    }
  }
}

void visitParameters(const Json& node, const std::string& path, const std::function<void(const std::string&, const Json&)>& visit) {
  const auto inside = [&](const std::string& key) { return path.empty() ? key : path + "." + key; };
  if (node.is_object()) {
    for (const auto& [name, child] : node.items()) {
      if (name == "entities" || name == "constraints" || name == "content" || name == "link" || name == "expressionNames") {
        continue;
      }
      if ((child.is_number() || child.is_string()) && scalarKeys().contains(name)) {
        visit(inside(name), child);
      } else if (child.is_object() || child.is_array()) {
        visitParameters(child, inside(name), visit);
      }
    }
  } else if (node.is_array()) {
    for (std::size_t k = 0; k < node.size(); ++k) {
      if (node[k].is_object() || node[k].is_array()) {
        visitParameters(node[k], inside(std::to_string(k)), visit);
      }
    }
  }
}

}  // namespace

Body& bodyFor(Context& ctx, const Json& params, kernel::EntityKind kind, const std::vector<std::string>& names) {
  return workBody(ctx, params, kind, names);
}

std::vector<std::string> namesIn(Context& ctx, const Json& list, kernel::EntityKind kind, const std::string& param) {
  return selected(ctx, list, kind, param, ctx.feature.params);
}

std::vector<std::uint32_t> entityIds(const kernel::Solid& solid, kernel::EntityKind kind, const std::vector<std::string>& names,
                                     const char* lost) {
  return idsOf(solid, kind, names, lost);
}

void combineTools(Context& ctx, std::vector<kernel::Solid> tools, const Json& params, const std::string& fallback,
                  const std::string& hint) {
  combine(ctx, std::move(tools), booleanOf(params, booleanOf({{"boolean", fallback}}, Boolean::None)), params, hint);
}

Body* findBody(std::vector<Body>& bodies, const std::string& name) {
  const auto found = std::find_if(bodies.begin(), bodies.end(), [&](const Body& body) { return body.name == name; });
  if (found != bodies.end()) {
    refuseFacet(*found);
  }
  return found == bodies.end() ? nullptr : &*found;
}

Located locate(const std::vector<Body>& bodies, kernel::EntityKind kind, std::uint32_t documentId) {
  std::uint32_t before = 0;
  for (const Body& body : bodies) {
    const auto count = static_cast<std::uint32_t>(countOf(body.solid, kind));
    if (documentId >= 1 && documentId - before <= count && documentId > before) {
      return {&body, documentId - before};
    }
    before += count;
  }
  return {};
}

Json frameToJson(const kernel::Frame& frame) {
  return {{"origin", frame.origin}, {"x", frame.x}, {"y", frame.y}, {"normal", frame.normal}};
}

namespace {

// A resumed replay changes the shapes it is handed, and OCCT algorithms change their inputs in place
// (tolerances raised by a boolean, triangulations): the state kept and the state resumed share no
// topology, so that each preview starts from what the full replay would have.
Body detached(const Body& body) {
  return {body.name,           body.feature, body.solid.detached(), body.threads,       body.attributes, body.drills, body.material,
          body.materialSource, body.density, body.densitySource,    body.facet,         body.facetAngle};
}

std::vector<Body> detached(const std::vector<Body>& bodies) {
  std::vector<Body> copies;
  copies.reserve(bodies.size());
  for (const Body& body : bodies) {
    copies.push_back(detached(body));
  }
  return copies;
}

State detached(const State& state) {
  State copy;
  copy.bodies = detached(state.bodies);
  copy.sketches = state.sketches;
  copy.planes = state.planes;
  copy.axes = state.axes;
  copy.systems = state.systems;
  copy.points = state.points;
  for (const auto& [id, curve] : state.curves) {
    copy.curves.emplace(id, curve.detached());
  }
  for (const auto& [id, entries] : state.tools) {
    auto& into = copy.tools[id];
    for (const ToolEntry& entry : entries) {
      into.push_back({entry.tool.detached(), entry.boolean, entry.target,
                      entry.bare ? std::optional(entry.bare->detached()) : std::nullopt,
                      entry.behind ? std::optional(entry.behind->detached()) : std::nullopt});
    }
  }
  copy.cutTools = detached(state.cutTools);
  copy.inactive = state.inactive;
  for (const kernel::Solid& solid : state.shown) {
    copy.shown.push_back(solid.detached());
  }
  copy.threads = state.threads;
  copy.drills = state.drills;
  copy.sheetMetal = state.sheetMetal;
  return copy;
}

}  // namespace

State run(std::vector<Feature>& features, const Expressions& expressions, std::uint32_t stopBefore, std::uint32_t stopAfter,
          std::uint32_t toolsOf) {
  return run(features, expressions, stopBefore, stopAfter, toolsOf, nullptr, nullptr);
}

State run(std::vector<Feature>& features, const Expressions& expressions, std::uint32_t stopBefore, std::uint32_t stopAfter,
          std::uint32_t toolsOf, const Resumption* resume, Resumption* keep) {
  State state = resume != nullptr ? detached(resume->state) : State{};
  // Datum Coordinate System (0) of every part: `{"type": "feature", "id": 0}` designates it as any other system.
  // Whether the part still shows it is the document's; a feature that used it is deleted with it.
  if (resume == nullptr) {
    state.systems.insert_or_assign(0U, kernel::Frame{});
  }
  state.toolsOf = toolsOf;
  state.features = &features;
  bool stopped = false;
  const std::size_t first = resume != nullptr ? resume->index : 0;
  for (std::size_t index = 0; index < features.size(); ++index) {
    Feature& feature = features[index];
    if (index < first) {
      stopped = stopped || feature.id == stopBefore || feature.id == stopAfter;
      continue;
    }
    if (keep != nullptr && index == keep->index) {
      keep->state = detached(state);
    }
    stopped = stopped || feature.id == stopBefore;
    feature.error.clear();
    feature.info = Json::object();
    if (!stopped && !feature.suppressed) {
      kernel::interruption::check();
      Context ctx{feature, state, expressions};
      try {
        apply(ctx);
      } catch (const kernel::interruption::Interrupted&) {
        throw;
      } catch (const Json::exception& error) {
        feature.error = std::string("a parameter is missing or of the wrong kind (") + error.what() + ")";
      } catch (const std::exception& error) {
        // A geometry algorithm stopped by an interruption fails like any other: the failure is not the feature's.
        kernel::interruption::check();
        feature.error = error.what();
      }
    }
    stopped = stopped || feature.id == stopAfter;
  }
  kernel::interruption::check();
  if (keep != nullptr && keep->index == features.size()) {
    keep->state = detached(state);
  }
  // A thread is carried by its faces: it goes with the body that has them, and lapses with them. So is a drilling.
  for (const auto& [entries, into] : {std::pair{&state.threads, &Body::threads}, std::pair{&state.drills, &Body::drills}}) {
    for (const Json& thread : *entries) {
      for (Body& body : state.bodies) {
        Json carried = Json::array();
        for (const Json& face : thread.at("faces")) {
          // A face cut in pieces since: each piece is named after it.
          const auto name = face.get<std::string>();
          for (const std::string& known : body.solid.faceNames()) {
            if (known == name || known.starts_with(name + ";(") || known.starts_with(name + "#")) {
              carried.push_back(known);
            }
          }
        }
        if (!carried.empty()) {
          Json entry = thread;
          entry["faces"] = std::move(carried);
          (body.*into).push_back(std::move(entry));
        }
      }
    }
  }
  return state;
}

Json centroidDensities(const Json& params, const std::vector<Body>& bodies) {
  const Json held = params.value("densities", Json::object());
  Json densities = Json::object();
  for (const Json& target : params.value("targets", Json::array())) {
    const std::string name = target.get<std::string>();
    const auto found = std::find_if(bodies.begin(), bodies.end(), [&](const Body& body) { return body.name == name; });
    densities[name] = found != bodies.end() && found->density > 0.0 ? found->density : held.value(name, mass::defaultDensity);
  }
  return densities;
}

void normalise(const std::string& type, Json& params, const Entering& where) {
  const std::vector<Body>& bodies = where.bodies;
  if (type == "frozenBody" && params.is_object() && !params.contains("basis")) {
    params["basis"] = frozenBasis(bodies);
  }
  if (type == "sketch" && params.contains("plane") && params["plane"].value("type", "") == "face" &&
      params["plane"].contains("id")) {
    if (bodies.empty()) {
      throw std::invalid_argument("there is no solid to sketch on");
    }
    const auto id = params["plane"]["id"].get<std::uint32_t>();
    const Located where = locate(bodies, kernel::EntityKind::Face, id);
    if (where.body == nullptr) {
      throw std::invalid_argument("unknown face " + std::to_string(id));
    }
    if (!where.body->solid.planarFaceFrame(where.id)) {
      throw std::invalid_argument("a sketch needs a planar face");
    }
  }
  for (const char* key : {"body", "target"}) {
    if (params.contains(key) && params[key].is_number_integer()) {
      params[key] = std::to_string(params[key].get<std::uint32_t>());
    }
  }
  for (const char* key : {"tools", "targets", "consume"}) {
    if (params.contains(key) && params[key].is_array()) {
      for (auto& tool : params[key]) {
        if (tool.is_number_integer()) {
          tool = std::to_string(tool.get<std::uint32_t>());
        }
      }
    }
  }
  if (type == "point" && params.value("type", "") == "centroid" && !params.contains("occurrences")) {
    params["densities"] = centroidDensities(params, bodies);
  }
  std::string ownBody = params.contains("body") && params["body"].is_string() ? params["body"].get<std::string>() : "";
  // A blend or a chamfer takes edges of several bodies; every other list of ids designates one body.
  namesForIds(params, where, ownBody, type == "edgeBlend" || type == "chamfer");
  if (!ownBody.empty() && ownBody != onSeveralBodies && bodies.size() > 1 && !params.contains("body")) {
    params["body"] = ownBody;
  }
}

void keyPoints(const std::string& type, Json& params, const Json* previous, const std::vector<Feature>& features) {
  if (type != "hole") {
    return;
  }
  params.erase("pointKeys");
  params.erase("keySketch");
  const auto typeOf = [&](const Json& id) -> std::string {
    if (id.is_number_integer()) {
      for (const Feature& feature : features) {
        if (feature.id == id.get<std::uint32_t>()) {
          return feature.type;
        }
      }
    }
    return "";
  };
  const auto listOf = [](const Json& points) {
    return points.is_array() && !(points.size() == 3 && (points[0].is_number() || points[0].is_string())) ? points : Json::array({points});
  };
  // The sketch an item takes points of, or 0.
  const auto sketchOf = [&](const Json& item) -> std::uint32_t {
    if (!item.is_object()) {
      return 0;
    }
    if (isRule(item)) {
      const std::string which = item.value("rule", "");
      const Json id = which == "sketchPoints" ? item.value("sketch", Json()) : which == "featurePoints" ? item.value("feature", Json()) : Json();
      return typeOf(id) == "sketch" ? id.get<std::uint32_t>() : 0;
    }
    return item.value("type", "") == "sketch" && item.contains("entity") && item.contains("sketch") && item["sketch"].is_number_integer()
               ? item["sketch"].get<std::uint32_t>()
               : 0;
  };
  // A point that is neither of a rule, nor of a sketch, nor a point feature: it has no name of its own to be told by.
  const auto plain = [&](const Json& item) {
    if (isRule(item) || sketchOf(item) != 0) {
      return false;
    }
    return !(item.is_object() && item.value("type", "") == "feature" && typeOf(item.value("id", Json())) == "point");
  };
  // The sketch whose points a list names plainly as documents always did:
  // the one sketch all its points are of, or none (0) when they are of
  // several sketches or mixed with other points. Empty for a list without a sketch.
  const auto plainSketch = [&](const Json& items) -> std::optional<std::uint32_t> {
    std::set<std::uint32_t> found;
    for (const Json& item : items) {
      found.insert(sketchOf(item));
    }
    if (found.empty() || (found.size() == 1 && *found.begin() == 0)) {
      return std::nullopt;
    }
    return found.size() == 1 ? *found.begin() : 0U;
  };
  const bool before = previous != nullptr && previous->is_object();
  if (!params.contains("points")) {
    return;
  }
  const Json items = listOf(params["points"]);
  const Json old = before && previous->contains("points") ? listOf((*previous)["points"]) : Json::array();

  if (before && previous->contains("keySketch") && (*previous)["keySketch"].is_number_integer()) {
    params["keySketch"] = (*previous)["keySketch"];
  } else if (before && !previous->contains("points") && previous->contains("sketch") && (*previous)["sketch"].is_number_integer()) {
    params["keySketch"] = (*previous)["sketch"];
  } else if (const auto had = plainSketch(old)) {
    params["keySketch"] = *had;
  } else if (const auto has = plainSketch(items)) {
    params["keySketch"] = *has;
  }

  // A point keeps its key when it is given again as it was, or changed in
  // place in a list of the same length; a key is never given to another point.
  const Json* known = before && previous->contains("pointKeys") ? &(*previous)["pointKeys"] : nullptr;
  const bool usable = known != nullptr && known->is_object() && known->contains("keys") && (*known)["keys"].is_array() &&
                      (*known)["keys"].size() == old.size() && known->contains("next") && (*known)["next"].is_number_integer();
  std::vector<std::size_t> oldKeys(old.size(), 0);
  std::size_t next = usable ? (*known)["next"].get<std::size_t>() : old.size() + 1;
  for (std::size_t k = 0; k < old.size(); ++k) {
    if (plain(old[k])) {
      oldKeys[k] = usable && (*known)["keys"][k].is_number_integer() ? (*known)["keys"][k].get<std::size_t>() : k + 1;
    }
  }
  std::vector<char> used(old.size(), 0);
  std::vector<std::size_t> keys(items.size(), 0);
  for (std::size_t k = 0; k < items.size(); ++k) {
    if (!plain(items[k])) {
      continue;
    }
    for (std::size_t other = 0; other < old.size() && keys[k] == 0; ++other) {
      if (used[other] == 0 && oldKeys[other] != 0 && old[other] == items[k]) {
        keys[k] = oldKeys[other];
        used[other] = 1;
      }
    }
  }
  Json stored = Json::array();
  for (std::size_t k = 0; k < items.size(); ++k) {
    if (plain(items[k]) && keys[k] == 0) {
      if (items.size() == old.size() && used[k] == 0 && oldKeys[k] != 0) {
        keys[k] = oldKeys[k];
        used[k] = 1;
      } else if (old.empty()) {
        // A new list: the rank, which is what named these points before keys were stored.
        keys[k] = k + 1;
      } else {
        keys[k] = next++;
      }
    }
    stored.push_back(keys[k] != 0 ? Json(keys[k]) : Json());
  }
  params["pointKeys"] = {{"keys", std::move(stored)}, {"next", old.empty() ? items.size() + 1 : next}};
}

Json evaluate(const std::string& what, const Json& reference, State& state, const Expressions& expressions) {
  Feature scratch;
  Context ctx{scratch, state, expressions};
  if (what == "point") {
    return {{"point", ctx.point(reference, "the point")}};
  }
  if (what == "axis") {
    const kernel::Axis axis = ctx.axis(reference, "the axis");
    return {{"point", axis.point}, {"direction", unit(axis.direction, "the axis")}};
  }
  if (what == "plane") {
    return frameToJson(ctx.plane(reference, "the plane"));
  }
  throw std::invalid_argument("a point, an axis or a plane can be evaluated");
}

Json normalAt(const Json& face, const std::optional<Vec>& at, State& state, const Expressions& expressions) {
  kernel::Solid::NearestFace found;
  if (!face.is_null()) {
    Feature scratch;
    Context ctx{scratch, state, expressions};
    const EntityOn on = ctx.surface(face, "the face", at);
    found = at ? on.body->solid.nearestOnFace(on.id, *at) : on.body->solid.facePointAt(on.id, 0.5, 0.5);
    return {{"point", found.point}, {"normal", found.normal}};
  }
  if (!at) {
    throw std::invalid_argument("a normal needs a face or a point");
  }
  double least = std::numeric_limits<double>::max();
  for (const Body& body : state.bodies) {
    if (body.solid.faceNames().empty()) {
      continue;
    }
    const auto near = body.solid.nearestFace(*at);
    if (const double away = length(minus(near.point, *at)); away < least) {
      least = away;
      found = near;
    }
  }
  if (least == std::numeric_limits<double>::max()) {
    throw std::runtime_error("the part has no face");
  }
  return {{"point", found.point}, {"normal", found.normal}};
}

Json resolvePlane(Json plane, State& state, const Expressions& expressions, const kernel::Frame& wcs) {
  Json params = {{"plane", std::move(plane)}};
  normalise("sketch", params, {state.bodies, state.curves, wcs});
  Feature scratch;
  Context ctx{scratch, state, expressions};
  return {{"plane", params["plane"]}, {"frame", frameToJson(sketchFrame(ctx, params["plane"]))}};
}

Json projectCurves(const Json& params, State& state, const Expressions& expressions, const kernel::Frame& wcs) {
  Json placed = {{"plane", params.at("plane")}};
  normalise("sketch", placed, {state.bodies, state.curves, wcs});
  Feature scratch;
  Context ctx{scratch, state, expressions};
  const kernel::Frame frame = sketchFrame(ctx, placed["plane"]);
  Json curves = Json::array();
  Json refused = Json::array();
  const bool intersect = params.value("intersect", false);
  const auto addAt = [&](const Json& object, std::optional<std::size_t> rank, const auto& project) {
    try {
      const Projection found = project();
      Json one = {{"object", object}, {"type", found.type}};
      if (rank) {
        one["intersect"] = *rank;
      }
      if (found.type == "point") {
        one["start"] = found.start;
      } else if (found.type != "circle") {
        one["start"] = found.start;
        one["end"] = found.end;
      }
      if (found.type != "line" && found.type != "point") {
        one["center"] = found.center;
        one["radius"] = found.radius;
      }
      curves.push_back(std::move(one));
    } catch (const kernel::GeometryFault&) {
      throw;
    } catch (const std::exception& error) {
      refused.push_back({{"object", object}, {"message", error.what()}});
    }
  };
  const auto add = [&](const Json& object, const auto& project) { addAt(object, std::nullopt, project); };
  const Json& objects = params.at("objects");
  if (!objects.is_array()) {
    throw std::invalid_argument("the objects to project are an array");
  }
  using kernel::EntityKind;
  for (const Json& object : objects) {
    const std::string type = object.value("type", "");
    if (intersect) {
      // Each point or curve is counted for itself, so that one failing leaves the others.
      try {
        if ((type == "edge" || type == "face") && object.contains("id")) {
          const Located at = locate(state.bodies, type == "edge" ? EntityKind::Edge : EntityKind::Face, object["id"].get<std::uint32_t>());
          if (at.body == nullptr) {
            throw std::invalid_argument("the " + type + " is not on the part");
          }
          const auto names = type == "edge" ? at.body->solid.edgeNames() : at.body->solid.faceNames();
          const Json ref = {{"type", type}, {"body", at.body->name}, {"name", names.at(at.id - 1)}};
          const std::size_t count = type == "edge" ? crossings(kernel::Curve::ofEdges(at.body->solid, std::array{at.id}), frame).size()
                                                   : sectionOf(at.body->solid, at.id, frame).edgeNames().size();
          for (std::size_t k = 0; k < count; ++k) {
            addAt(ref, k, [&] { return intersectObject(ctx, ref, frame, k); });
          }
        } else if (type == "face" || projectsAxis(ctx, object)) {
          throw std::invalid_argument("Intersection Point takes a curve or an edge, Intersection Curve a face of the part");
        } else {
          const std::size_t count = crossings(ctx.wire(object, "the curve intersected").curve, frame).size();
          for (std::size_t k = 0; k < count; ++k) {
            addAt(object, k, [&] { return intersectObject(ctx, object, frame, k); });
          }
        }
      } catch (const kernel::GeometryFault&) {
        throw;
      } catch (const std::exception& error) {
        refused.push_back({{"object", object}, {"message", error.what()}});
      }
      continue;
    }
    // An edge or a face picked in the graphics window, by its id there: each edge is kept by its name.
    if ((type == "edge" || type == "face") && object.contains("id")) {
      const Located at = locate(state.bodies, type == "edge" ? EntityKind::Edge : EntityKind::Face, object["id"].get<std::uint32_t>());
      if (at.body == nullptr) {
        refused.push_back({{"object", object}, {"message", "the " + type + " is not on the part"}});
        continue;
      }
      const kernel::Solid& solid = at.body->solid;
      std::vector<std::uint32_t> edges;
      if (type == "edge") {
        edges.push_back(at.id);
      } else {
        const auto seams = solid.seamsOf(at.id);
        for (const std::uint32_t edge : solid.neighbours(EntityKind::Face, at.id, EntityKind::Edge)) {
          if (std::find(seams.begin(), seams.end(), edge) == seams.end()) {
            edges.push_back(edge);
          }
        }
      }
      const auto names = solid.edgeNames();
      for (const std::uint32_t edge : edges) {
        const Json ref = {{"type", "edge"}, {"body", at.body->name}, {"name", names.at(edge - 1)}};
        add(ref, [&] { return projectEdge(kernel::Curve::ofEdges(solid, std::array{edge}), 1, frame); });
      }
      continue;
    }
    if ((type == "curve" || type == "feature") && !object.contains("edge") && ctx.designatesCurve(object)) {
      const Wire wire = ctx.wire(object, "the curve projected");
      for (const std::string& name : wire.curve.edgeNames()) {
        add(Json{{"type", "curve"}, {"id", object.at("id")}, {"edge", name}},
            [&] { return projectEdge(wire.curve, *wire.curve.edgeByName(name), frame); });
      }
      continue;
    }
    add(object, [&] { return projectObject(ctx, object, frame); });
  }
  return {{"frame", frameToJson(frame)}, {"curves", std::move(curves)}, {"refused", std::move(refused)}};
}

std::optional<std::uint32_t> NameOwners::ownerOfFace(std::uint32_t named, std::size_t rank) const {
  const auto pieces = faces.find(named);
  if (rank == 0 || pieces == faces.end()) {
    return std::nullopt;
  }
  std::optional<std::uint32_t> owner;
  for (const auto& [from, feature] : pieces->second) {
    if (from < rank) {
      owner = feature;
    }
  }
  return owner;
}

NameOwners nameOwners(const std::vector<Feature>& features) {
  NameOwners owners;
  for (const Feature& feature : features) {
    const auto names = feature.params.find("names");
    if (feature.type != "importedBody" || names == feature.params.end() || !names->is_object()) {
      continue;
    }
    if (const auto body = names->find("body"); body != names->end() && body->is_string()) {
      owners.bodies[body->get<std::string>()] = feature.id;
    }
    const std::string prefix = names->value("faces", "");
    const std::size_t digits = prefix.find_first_not_of("0123456789", 9);
    if (prefix.starts_with("imported:") && prefix.size() > 9 && prefix.size() <= 19 && digits == std::string::npos) {
      auto& pieces = owners.faces[static_cast<std::uint32_t>(std::stoul(prefix.substr(9)))];
      pieces.emplace_back(names->value("from", std::size_t{0}), feature.id);
      std::sort(pieces.begin(), pieces.end());
    }
  }
  return owners;
}

std::set<std::uint32_t> dependencies(const Feature& feature, const NameOwners& owners) {
  std::set<std::uint32_t> found;
  collectDependencies(feature.params, "", found, owners);
  if (feature.info.contains("target")) {
    bodyFeature(feature.info["target"], found, owners);
  }
  if (feature.info.contains("body")) {
    bodyFeature(feature.info["body"], found, owners);
  }
  for (const Json& rule : feature.info.value("rules", Json::array())) {
    for (const Json& id : rule.value("features", Json::array())) {
      found.insert(id.get<std::uint32_t>());
    }
  }
  found.erase(feature.id);
  return found;
}

void forEachFormula(Json& params, const std::function<void(std::string&)>& visit) { visitFormulas(params, "", visit); }

void forEachParameter(const Json& params, const std::function<void(const std::string&, const Json&)>& visit) {
  visitParameters(params, "", visit);
}

namespace {

// What each numeric parameter measures. A path is matched with its array positions left out ("sets.radius");
// a feature type lists only the parameters whose unit differs from the one `parameterUnits` gives their key.
const std::map<std::string, std::map<std::string, std::string>>& typeParameterUnits() {
  static const std::map<std::string, std::string> pattern = {
      {"angular.pitch", "angle"}, {"angular.span", "angle"}, {"span", "angle"}, {"totalAngle", "angle"}};
  static const std::map<std::string, std::map<std::string, std::string>> units = {
      {"revolve", {{"start", "angle"}, {"start.value", "angle"}, {"end", "angle"}, {"end.value", "angle"}}},
      {"pattern", pattern},
      {"patternGeometry", pattern},
      {"patternFace", pattern},
  };
  return units;
}

const std::map<std::string, std::string>& parameterUnits() {
  static const std::map<std::string, std::string> units = {
      {"angle", "angle"},       {"twist", "angle"},         {"endTwist", "angle"},      {"startPercent", "none"},
      {"tipAngle", "angle"},      {"csinkAngle", "angle"},    {"taperAngle", "angle"},
      {"halfAngle", "angle"},   {"startAngle", "angle"},    {"endAngle", "angle"},      {"totalAngle", "angle"},
      {"draftAngle", "angle"},  {"count", "none"},          {"copies", "none"},         {"sides", "none"},          {"turns", "none"},
      {"percent", "none"},      {"factor", "none"},         {"u", "none"},              {"v", "none"},
      {"perSide", "none"},      {"magnitude1", "none"},     {"magnitude2", "none"},     {"start", "length"},
      {"end", "length"},        {"value", "length"},        {"distance", "length"},     {"distance2", "length"},
      {"radius", "length"},     {"diameter", "length"},     {"depth", "length"},        {"thickness", "length"},
      {"pitch", "length"},      {"span", "length"},         {"dx", "length"},           {"dy", "length"},
      {"dz", "length"},         {"height", "length"},       {"cboreDiameter", "length"}, {"cboreDepth", "length"},
      {"csinkDiameter", "length"}, {"baseDiameter", "length"}, {"topDiameter", "length"}, {"length", "length"},
      {"sideLength", "length"}, {"width", "length"},        {"outerDiameter", "length"}, {"innerDiameter", "length"},
      {"offset1", "length"},    {"offset2", "length"},      {"offsetA", "length"},      {"offsetB", "length"},      {"offsetC", "length"},      {"offsetD", "length"},      {"tolerance", "length"},    {"floorRadius", "length"},
      {"cornerRadius", "length"}, {"majorDiameter", "length"}, {"minorDiameter", "length"}, {"threadDepth", "length"}, {"tapDrill", "length"},
      {"radialPitch", "length"}, {"capOffset", "length"},
      {"neutralFactor", "none"}, {"rho", "none"}, {"endRho", "none"}, {"otherLength", "length"}, {"otherEndLength", "length"}, {"centerRadius", "length"}, {"reliefDepth", "length"}, {"reliefWidth", "length"}, {"flangeOffset", "length"}, {"endLength", "length"},
      {"offset", "length"},     {"gap", "length"},          {"overlapRatio", "none"},   {"angle1", "angle"},       {"angle2", "angle"},
      {"magnitude1End", "none"}, {"magnitude2End", "none"}, {"limit1Start", "none"}, {"limit1End", "none"}, {"limit2Start", "none"}, {"limit2End", "none"}, {"limit1Offset", "none"}, {"limit2Offset", "none"},
      {"percent1", "none"}, {"percent2", "none"}, {"arcLength1", "length"}, {"arcLength2", "length"}, {"parameter1", "none"}, {"parameter2", "none"}};
  return units;
}

}  // namespace

std::string parameterUnit(const std::string& type, const Json& params, const std::string& path) {
  std::string shape;
  std::string key;
  for (std::size_t at = 0; at <= path.size();) {
    const std::size_t dot = std::min(path.find('.', at), path.size());
    const std::string part = path.substr(at, dot - at);
    if (!part.empty() && !std::all_of(part.begin(), part.end(), [](char c) { return c >= '0' && c <= '9'; })) {
      shape += (shape.empty() ? "" : ".") + part;
      key = part;
    }
    at = dot + 1;
  }
  // A pattern along a path given in percent of its length counts its pitch and span in percent.
  if ((shape == "along.pitch" || shape == "along.span") && params.is_object() && params.contains("along") && params["along"].is_object() &&
      params["along"].value("percent", false)) {
    return "none";
  }
  if (const auto own = typeParameterUnits().find(type); own != typeParameterUnits().end()) {
    if (const auto found = own->second.find(shape); found != own->second.end()) {
      return found->second;
    }
  }
  const auto found = parameterUnits().find(key);
  return found == parameterUnits().end() ? "none" : found->second;
}

Json regionsOf(const Json& params, State& state) {
  const auto found = state.sketches.find(params.at("sketch").get<std::uint32_t>());
  if (found == state.sketches.end()) {
    throw std::runtime_error("the sketch is missing or suppressed");
  }
  kernel::Profile profile = profileOf(found->second);
  if (params.contains("curves")) {
    keepCurves(profile, params["curves"]);
  }
  Json regions = Json::array();
  if (profile.curves.empty()) {
    return regions;
  }
  for (const auto& region : kernel::profileRegions(profile)) {
    regions.push_back({{"curves", region.curves}, {"point", region.point}, {"area", region.area}, {"outer", region.outer}});
  }
  return regions;
}

kernel::Frame resolveWcs(const Json& given, State& state, const Expressions& expressions, const kernel::Frame& current) {
  Json params = given;
  params.erase("doc");
  normalise("wcs", params, {state.bodies, state.curves, current});
  Feature scratch;
  Context ctx{scratch, state, expressions};
  kernel::Frame frame = current;
  if (params.value("absolute", false)) {
    frame = {};
  } else if (params.contains("csys")) {
    const auto found = state.systems.find(params["csys"].at("id").get<std::uint32_t>());
    if (found == state.systems.end()) {
      throw std::runtime_error("the coordinate system to orient the work coordinate system by is missing or suppressed");
    }
    frame = found->second;
  } else if (params.contains("plane")) {
    frame = sketchFrame(ctx, params["plane"]);
  } else if (params.contains("points")) {
    const Json& points = params["points"];
    if (!points.is_array() || points.size() != 3) {
      throw std::invalid_argument("three points are needed: the origin, a point of the X axis and a point on the side of the Y axis");
    }
    frame.origin = ctx.point(points[0], "points.0");
    const Vec along = minus(ctx.point(points[1], "points.1"), frame.origin);
    if (length(along) < 1e-9) {
      throw std::runtime_error("the origin and the point of the X axis are the same point");
    }
    frame.x = unit(along, "the X axis");
    frame.y = squared(minus(ctx.point(points[2], "points.2"), frame.origin), frame.x, "the three points are in line: the two axes");
    frame.normal = cross(frame.x, frame.y);
  } else if (params.contains("origin") && params.contains("xAxis") && params.contains("yAxis")) {
    frame.origin = ctx.point(params["origin"], "origin");
    frame.x = unit(ctx.axis(params["xAxis"], "the X axis").direction, "the X axis");
    frame.y = squared(ctx.axis(params["yAxis"], "the Y axis").direction, frame.x, "the X axis and the Y axis");
    frame.normal = cross(frame.x, frame.y);
  } else if (params.contains("origin")) {
    frame.origin = ctx.point(params["origin"], "origin");
  }
  if (params.contains("translation") || params.contains("rotation")) {
    const kernel::Frame base = frame;
    const Vec shift = params.contains("translation") ? ctx.vec(params["translation"], "translation") : Vec{};
    const Vec angles = params.contains("rotation") ? ctx.vec(params["rotation"], "rotation") : Vec{};
    frame.origin = placed(base, shift);
    const std::array<Vec, 3> about{base.x, base.y, base.normal};
    for (std::size_t k = 0; k < 3; ++k) {
      frame.x = turned(frame.x, about[k], angles[k]);
      frame.y = turned(frame.y, about[k], angles[k]);
      frame.normal = turned(frame.normal, about[k], angles[k]);
    }
  }
  return frame;
}

Reference referenceOf(State& state, const std::vector<Feature>& features) {
  Reference reference;
  reference.points = std::move(state.points);
  reference.curves = std::move(state.curves);
  reference.planes = std::move(state.planes);
  reference.axes = std::move(state.axes);
  reference.systems = std::move(state.systems);
  for (const Feature& feature : features) {
    const bool made = reference.points.contains(feature.id) || reference.curves.contains(feature.id) ||
                      reference.planes.contains(feature.id) || reference.axes.contains(feature.id) ||
                      reference.systems.contains(feature.id);
    if (made) {
      Json note = {{"type", feature.type}};
      if (feature.info.contains("extent")) {
        note["extent"] = feature.info["extent"];
      }
      reference.notes[feature.id] = std::move(note);
    }
  }
  return reference;
}

namespace {

// A sphere has no axis: its centre stands for it, as a point.
kernel::Pick axisPickOf(const kernel::Pick& on) {
  if (on.axis) {
    return on;
  }
  kernel::Pick pick;
  const auto line = [&](const kernel::EdgeGeometry& edge) {
    if (edge.kind == kernel::EdgeGeometry::Kind::Other) {
      throw std::invalid_argument("this edge has no axis");
    }
    pick.axis = kernel::Axis{edge.point, edge.direction};
    return pick;
  };
  if (on.curve != nullptr && on.kind == kernel::EntityKind::Edge && (on.id != 0 || on.curve->edgeNames().size() == 1)) {
    return line(on.curve->edgeGeometry(on.id != 0 ? on.id : 1));
  }
  if (on.solid != nullptr && on.kind == kernel::EntityKind::Edge) {
    return line(on.solid->edgeGeometry(on.id));
  }
  if (on.solid != nullptr && on.kind == kernel::EntityKind::Face) {
    using Kind = kernel::FaceGeometry::Kind;
    const auto face = on.solid->faceGeometry(on.id, false);
    if (face.kind == Kind::Sphere) {
      pick.point = face.point;
      return pick;
    }
    if (face.kind == Kind::Cylinder || face.kind == Kind::Cone || face.kind == Kind::Torus || face.revolved) {
      pick.axis = kernel::Axis{face.point, face.direction};
      return pick;
    }
  }
  throw std::invalid_argument("an axis is taken from a face of revolution, a circular or straight edge, or a datum axis");
}

}  // namespace

kernel::Pick pickOf(const Json& entity, State& state, const Expressions& expressions, bool anyPiece) {
  const auto type = entity.at("type").get<std::string>();
  Feature scratch;
  Context ctx{scratch, state, expressions};
  kernel::Pick pick;
  const auto curveAt = [&](std::uint32_t id) -> const kernel::Curve* {
    const auto found = state.curves.find(id);
    if (found == state.curves.end()) {
      throw std::runtime_error("the curve to measure is missing or suppressed");
    }
    return &found->second;
  };
  // A place on an edge (its ends, its middle, its centre) is a point, as wherever a point is expected.
  if (type == "point" || (type == "edge" && entity.contains("at"))) {
    pick.point = ctx.point(entity, "the point");
    return pick;
  }
  if (type == "axis") {
    return axisPickOf(pickOf(entity.at("of"), state, expressions, anyPiece));
  }
  if (type == "datum") {
    const auto name = entity.at("name").get<std::string>();
    if (name.size() == 2) {
      pick.plane = ctx.plane(entity, "the plane to measure");
    } else {
      pick.axis = ctx.axis(entity, "the axis to measure");
    }
    return pick;
  }
  if (type == "curve" || type == "feature") {
    const auto id = entity.at("id").get<std::uint32_t>();
    if (state.curves.contains(id)) {
      pick.curve = curveAt(id);
      pick.kind = kernel::EntityKind::Edge;
      if (entity.contains("edge") || entity.contains("vertex")) {
        const bool edge = entity.contains("edge");
        const auto name = entity[edge ? "edge" : "vertex"].get<std::string>();
        const auto found = edge ? pick.curve->edgeByName(name) : pick.curve->vertexByName(name);
        if (!found) {
          throw std::runtime_error("the curve has nothing named " + name + " to measure");
        }
        pick.kind = edge ? kernel::EntityKind::Edge : kernel::EntityKind::Vertex;
        pick.id = *found;
      }
      return pick;
    }
    const bool datum = type == "feature";
    const bool system = datum && state.systems.contains(id);
    if ((datum && state.planes.contains(id)) || (system && entity.contains("plane"))) {
      pick.plane = ctx.plane(entity, "the plane to measure");
    } else if ((datum && state.axes.contains(id)) || (system && entity.contains("axis"))) {
      pick.axis = ctx.axis(entity, "the axis to measure");
    } else {
      pick.point = ctx.point(entity, "the point");
    }
    return pick;
  }
  const auto kind = kindNamed(type);
  if (!kind) {
    throw std::invalid_argument("a measurement is taken on a face, an edge, a vertex, a point, a curve or a datum");
  }
  pick.kind = *kind;
  Json named = entity;
  if (named.contains("id") && named["id"].get<std::uint32_t>() > wireBase) {
    std::string none;
    namesForIds(named, {state.bodies, state.curves, {}}, none, false);
  }
  if (named.contains("curve") && *kind != kernel::EntityKind::Face) {
    pick.curve = curveAt(named["curve"].get<std::uint32_t>());
    const auto name = named.at("name").get<std::string>();
    const auto found = *kind == kernel::EntityKind::Edge ? pick.curve->edgeByName(name) : pick.curve->vertexByName(name);
    if (!found) {
      throw std::runtime_error(std::string("the ") + kindWord(*kind) + " to measure no longer exists: " + name);
    }
    pick.id = *found;
    return pick;
  }
  if (entity.contains("id")) {
    const Located where = locate(state.bodies, *kind, entity["id"].get<std::uint32_t>());
    if (where.body == nullptr) {
      throw std::invalid_argument(std::string("unknown ") + kindWord(*kind) + " " + std::to_string(entity["id"].get<std::uint32_t>()));
    }
    pick.solid = &where.body->solid;
    pick.id = where.id;
  } else {
    const std::string what = std::string("the ") + kindWord(*kind) + " to measure";
    const auto on = anyPiece && *kind == kernel::EntityKind::Face ? ctx.surface(entity, what) : ctx.entity(entity, *kind, what);
    pick.solid = &on.body->solid;
    pick.id = on.id;
  }
  return pick;
}

}  // namespace model::replay
