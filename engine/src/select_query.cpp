// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "select_query.hpp"

#include <algorithm>
#include <array>
#include <cctype>
#include <cmath>
#include <deque>
#include <iterator>
#include <limits>
#include <map>
#include <numbers>
#include <optional>
#include <set>
#include <stdexcept>
#include <utility>
#include <vector>

namespace model {

namespace {

const char* surfaceName(kernel::FaceGeometry::Kind kind) {
  switch (kind) {
    case kernel::FaceGeometry::Kind::Plane: return "plane";
    case kernel::FaceGeometry::Kind::Cylinder: return "cylinder";
    case kernel::FaceGeometry::Kind::Cone: return "cone";
    case kernel::FaceGeometry::Kind::Sphere: return "sphere";
    case kernel::FaceGeometry::Kind::Torus: return "torus";
    default: return "other";
  }
}

const char* curveName(kernel::EdgeGeometry::Kind kind) {
  switch (kind) {
    case kernel::EdgeGeometry::Kind::Line: return "line";
    case kernel::EdgeGeometry::Kind::Circle: return "circle";
    default: return "other";
  }
}

std::string lower(std::string text) {
  std::transform(text.begin(), text.end(), text.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
  return text;
}

std::optional<std::set<std::string>> namesOf(const Json& params, const char* key, std::initializer_list<const char*> allowed) {
  if (!params.contains(key)) {
    return std::nullopt;
  }
  if (!params[key].is_array()) {
    throw std::invalid_argument(std::string(key) + " is a list of names");
  }
  std::set<std::string> names;
  for (const Json& entry : params[key]) {
    const std::string name = entry.is_string() ? entry.get<std::string>() : "";
    if (std::none_of(allowed.begin(), allowed.end(), [&](const char* known) { return name == known; })) {
      throw std::invalid_argument("unknown " + std::string(key) + " type: " + entry.dump());
    }
    names.insert(name);
  }
  return names;
}

struct BodyTest {
  std::optional<std::array<double, 3>> color;
  double tolerance = 0.0;
  std::optional<std::set<std::uint32_t>> layers;
  std::optional<std::string> material;

  // A body without a colour of its own matches no colour: the engine does not know the colour the page draws it in.
  bool passes(const Document& document, const Body& body) const {
    if (color) {
      const Json own = body.attributes.value("color", Json());
      if (!own.is_array() || own.size() != 3) {
        return false;
      }
      for (std::size_t k = 0; k < 3; ++k) {
        if (std::abs(own[k].get<double>() - (*color)[k]) > tolerance + 1e-9) {
          return false;
        }
      }
    }
    if (layers && !layers->contains(document.layerOfBody(body))) {
      return false;
    }
    return !material || lower(body.material) == *material;
  }
};

using Vec3 = std::array<double, 3>;
constexpr double kInfinity = std::numeric_limits<double>::infinity();
using Box = std::array<Vec3, 2>;

double dot(const Vec3& a, const Vec3& b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }

Vec3 unitVector(const Json& value, const std::string& what) {
  if (!value.is_array() || value.size() != 3 || !std::all_of(value.begin(), value.end(), [](const Json& c) { return c.is_number(); })) {
    throw std::invalid_argument(what + " is [x, y, z]");
  }
  Vec3 v = {value[0].get<double>(), value[1].get<double>(), value[2].get<double>()};
  const double length = std::sqrt(dot(v, v));
  if (!(length > 1e-12)) {
    throw std::invalid_argument(what + " is not [0, 0, 0]");
  }
  for (double& c : v) c /= length;
  return v;
}

Vec3 pointOf(const Json& value, const std::string& what) {
  if (!value.is_array() || value.size() != 3 || !std::all_of(value.begin(), value.end(), [](const Json& c) { return c.is_number(); })) {
    throw std::invalid_argument(what + " is [x, y, z]");
  }
  return {value[0].get<double>(), value[1].get<double>(), value[2].get<double>()};
}

// Sixteen numbers column by column: where the part lies in the frame the directions and boxes of the query are given in.
struct Frame {
  std::array<double, 16> m{1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
  Vec3 point(const Vec3& p) const {
    return {m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]};
  }
  Vec3 direction(const Vec3& d) const {
    return {m[0] * d[0] + m[4] * d[1] + m[8] * d[2], m[1] * d[0] + m[5] * d[1] + m[9] * d[2], m[2] * d[0] + m[6] * d[1] + m[10] * d[2]};
  }
  // The box of the eight corners moved: the box itself under a turn by quarters, larger under any other turn.
  Box box(const Box& local) const {
    Box out = {Vec3{kInfinity, kInfinity, kInfinity}, Vec3{-kInfinity, -kInfinity, -kInfinity}};
    for (std::size_t corner = 0; corner < 8; ++corner) {
      const Vec3 p = point({local[corner & 1U][0], local[(corner >> 1U) & 1U][1], local[(corner >> 2U) & 1U][2]});
      for (std::size_t k = 0; k < 3; ++k) {
        out[0][k] = std::min(out[0][k], p[k]);
        out[1][k] = std::max(out[1][k], p[k]);
      }
    }
    return out;
  }
};

struct PlaceTest {
  std::optional<Vec3> normal;
  double normalTolerance = 1.0;
  std::optional<Box> inside;
  std::optional<Vec3> extreme;
  double extremeTolerance = 1e-4;
  std::optional<Vec3> along;
  // `direction: "thickness"`: along the shortest side of each body's box, read per body.
  bool alongThickness = false;
  double alongTolerance = 1.0;
  Frame frame;
  bool needsBox() const { return inside.has_value() || extreme.has_value(); }
};

PlaceTest placeTestOf(const Json& params, const std::string& kind) {
  PlaceTest test;
  if (params.contains("placement")) {
    const Json& matrix = params["placement"];
    if (!matrix.is_array() || matrix.size() != 16 || !std::all_of(matrix.begin(), matrix.end(), [](const Json& c) { return c.is_number(); })) {
      throw std::invalid_argument("placement is 16 numbers, column by column");
    }
    for (std::size_t k = 0; k < 16; ++k) test.frame.m[k] = matrix[k].get<double>();
  }
  if (params.contains("normal")) {
    if (kind != "face") {
      throw std::invalid_argument("normal goes with faces");
    }
    const Json& normal = params["normal"];
    test.normal = unitVector(normal.is_object() ? normal.value("direction", Json()) : normal, "normal");
    if (normal.is_object() && normal.contains("tolerance")) {
      const Json& tolerance = normal["tolerance"];
      if (!tolerance.is_number() || tolerance.get<double>() < 0.0 || tolerance.get<double>() >= 90.0) {
        throw std::invalid_argument("the tolerance of normal is in degrees, from 0 to less than 90");
      }
      test.normalTolerance = tolerance.get<double>();
    }
  }
  if (params.contains("direction")) {
    if (kind != "edge") {
      throw std::invalid_argument("direction goes with edges");
    }
    const Json& direction = params["direction"];
    const Json given = direction.is_object() ? direction.value("direction", Json()) : direction;
    if (given == "thickness") {
      test.alongThickness = true;
    } else if (given.is_string()) {
      throw std::invalid_argument("direction is [x, y, z] or thickness");
    } else {
      test.along = unitVector(given, "direction");
    }
    if (direction.is_object() && direction.contains("tolerance")) {
      const Json& tolerance = direction["tolerance"];
      if (!tolerance.is_number() || tolerance.get<double>() < 0.0 || tolerance.get<double>() >= 90.0) {
        throw std::invalid_argument("the tolerance of direction is in degrees, from 0 to less than 90");
      }
      test.alongTolerance = tolerance.get<double>();
    }
  }
  if (params.contains("inside")) {
    const Json& inside = params["inside"];
    if (!inside.is_object() || !inside.contains("min") || !inside.contains("max")) {
      throw std::invalid_argument("inside is {min: [x, y, z], max: [x, y, z]}");
    }
    test.inside = Box{pointOf(inside["min"], "the min of inside"), pointOf(inside["max"], "the max of inside")};
  }
  if (params.contains("extreme")) {
    const Json& extreme = params["extreme"];
    test.extreme = unitVector(extreme.is_object() ? extreme.value("direction", Json()) : extreme, "extreme");
    if (extreme.is_object() && extreme.contains("tolerance")) {
      if (!extreme["tolerance"].is_number() || extreme["tolerance"].get<double>() < 0.0) {
        throw std::invalid_argument("the tolerance of extreme is a length, not negative");
      }
      test.extremeTolerance = extreme["tolerance"].get<double>();
    }
  }
  return test;
}

double angleBetween(const std::array<double, 3>& a, const std::array<double, 3>& b) {
  const double norms = std::sqrt(dot(a, a) * dot(b, b));
  return norms <= 0.0 ? 180.0 : std::acos(std::clamp(dot(a, b) / norms, -1.0, 1.0)) * 180.0 / std::numbers::pi;
}

std::optional<std::set<std::string>> bodyNamesOf(const Json& params, const std::vector<Body>& bodies) {
  if (!params.contains("body")) {
    return std::nullopt;
  }
  const Json& given = params["body"];
  const Json list = given.is_string() ? Json::array({given}) : given;
  if (!list.is_array() || list.empty() || !std::all_of(list.begin(), list.end(), [](const Json& name) { return name.is_string(); })) {
    throw std::invalid_argument("body is the name of a body, or a list of them");
  }
  std::set<std::string> names;
  for (const Json& entry : list) {
    const std::string name = entry.get<std::string>();
    if (std::none_of(bodies.begin(), bodies.end(), [&](const Body& body) { return body.name == name; })) {
      std::string known;
      for (const Body& body : bodies) {
        known.append(known.empty() ? "" : ", ").append(body.name);
      }
      throw std::invalid_argument("no body " + name + "; bodies: " + (known.empty() ? "none" : known));
    }
    names.insert(name);
  }
  return names;
}

// A seam bounds one face on both of its sides: a line of a hole's wall, not an edge anyone means by a direction.
bool isSeam(const kernel::Solid& solid, std::uint32_t edge) {
  const std::vector<std::uint32_t> faces = solid.neighbours(kernel::EntityKind::Edge, edge, kernel::EntityKind::Face);
  if (faces.size() != 1) {
    return false;
  }
  const std::vector<std::uint32_t> seams = solid.seamsOf(faces[0]);
  return std::find(seams.begin(), seams.end(), edge) != seams.end();
}

// The axis of the shortest side of the body's box where the frame puts it; refused when two sides tie, as on a cube.
Vec3 thicknessOf(const Body& body, const Frame& frame) {
  const Box box = frame.box(body.solid.box());
  std::array<double, 3> sides{};
  for (std::size_t k = 0; k < 3; ++k) sides[k] = box[1][k] - box[0][k];
  const auto shortest = static_cast<std::size_t>(std::min_element(sides.begin(), sides.end()) - sides.begin());
  for (std::size_t k = 0; k < 3; ++k) {
    if (k != shortest && sides[k] - sides[shortest] < 1e-6) {
      throw std::invalid_argument("the body " + body.name + " has no thickness: two sides of its box are as short as each other; give direction as [x, y, z]");
    }
  }
  Vec3 axis{};
  axis[shortest] = 1.0;
  return axis;
}

std::optional<std::set<std::uint32_t>> faceIdsOf(const Json& params, const std::string& kind) {
  if (!params.contains("faces")) {
    return std::nullopt;
  }
  if (kind != "edge") {
    throw std::invalid_argument("faces goes with edges");
  }
  const Json& given = params["faces"];
  if (!given.is_array() || given.empty() || !std::all_of(given.begin(), given.end(), [](const Json& id) { return id.is_number_unsigned(); })) {
    throw std::invalid_argument("faces is a list of face ids");
  }
  std::set<std::uint32_t> ids;
  for (const Json& id : given) ids.insert(id.get<std::uint32_t>());
  return ids;
}

}  // namespace

Json selectQuery(const Document& document, const std::vector<Body>& bodies, const Json& params) {
  static const std::set<std::string> known = {"doc", "kind", "surface", "curve", "radius", "color", "layers", "material", "normal", "inside", "extreme", "body", "placement", "direction", "faces"};
  for (const auto& [key, value] : params.items()) {
    if (!known.contains(key)) {
      throw std::invalid_argument("select.query does not take " + key);
    }
  }
  const std::string kind = params.value("kind", "");
  if (kind != "face" && kind != "edge" && kind != "body") {
    throw std::invalid_argument("kind is face, edge or body");
  }
  BodyTest test;
  if (params.contains("color")) {
    const Json& color = params["color"];
    const Json rgb = color.is_object() ? color.value("rgb", Json()) : color;
    if (!rgb.is_array() || rgb.size() != 3 || !std::all_of(rgb.begin(), rgb.end(), [](const Json& c) { return c.is_number(); })) {
      throw std::invalid_argument("color is [r, g, b] from 0 to 1, or {rgb, tolerance}");
    }
    test.color = std::array<double, 3>{rgb[0].get<double>(), rgb[1].get<double>(), rgb[2].get<double>()};
    test.tolerance = color.is_object() ? color.value("tolerance", 0.0) : 0.0;
  }
  if (params.contains("layers")) {
    if (!params["layers"].is_array()) {
      throw std::invalid_argument("layers is a list of numbers");
    }
    test.layers.emplace();
    for (const Json& layer : params["layers"]) {
      if (!layer.is_number_unsigned() || layer.get<std::uint32_t>() < 1 || layer.get<std::uint32_t>() > 256) {
        throw std::invalid_argument("a layer is a number from 1 to 256");
      }
      test.layers->insert(layer.get<std::uint32_t>());
    }
  }
  if (params.contains("material")) {
    if (!params["material"].is_string()) {
      throw std::invalid_argument("material is a name");
    }
    test.material = lower(params["material"].get<std::string>());
  }
  const auto surfaces = namesOf(params, "surface", {"plane", "cylinder", "cone", "sphere", "torus", "other"});
  const auto curves = namesOf(params, "curve", {"line", "circle", "other"});
  if ((surfaces && kind != "face") || (curves && kind != "edge")) {
    throw std::invalid_argument("surface goes with faces, curve with edges");
  }
  const bool byRadius = params.contains("radius");
  std::optional<double> low;
  std::optional<double> high;
  if (byRadius) {
    const Json& radius = params["radius"];
    if (kind == "body" || !radius.is_object()) {
      throw std::invalid_argument("radius is {min, max}, for faces and edges");
    }
    if (radius.contains("min")) low = radius["min"].get<double>();
    if (radius.contains("max")) high = radius["max"].get<double>();
  }
  const auto inRange = [&](double radius) { return (!low || radius >= *low - 1e-9) && (!high || radius <= *high + 1e-9); };

  const PlaceTest place = placeTestOf(params, kind);
  const auto bodyNames = bodyNamesOf(params, bodies);
  const auto faceIds = faceIdsOf(params, kind);
  if (faceIds) {
    std::size_t faceTotal = 0;
    for (const Body& body : bodies) faceTotal += body.solid.faceNames().size();
    for (const std::uint32_t id : *faceIds) {
      if (id == 0 || id > faceTotal) {
        throw std::invalid_argument("no face " + std::to_string(id) + "; the part has " + std::to_string(faceTotal) + " faces");
      }
    }
  }
  const auto within = [&](const Box& box) {
    constexpr double slack = 1e-6;
    for (std::size_t k = 0; k < 3; ++k) {
      if (box[0][k] < (*place.inside)[0][k] - slack || box[1][k] > (*place.inside)[1][k] + slack) {
        return false;
      }
    }
    return true;
  };

  // The ids kept, each with how far the middle of its box lies along `extreme`, which picks among them last.
  std::vector<std::pair<std::uint32_t, double>> kept;
  const auto placed = [&](std::uint32_t id, const Box& local) {
    const Box box = place.frame.box(local);
    if (place.inside && !within(box)) {
      return;
    }
    const Vec3 middle = {(box[0][0] + box[1][0]) / 2.0, (box[0][1] + box[1][1]) / 2.0, (box[0][2] + box[1][2]) / 2.0};
    kept.emplace_back(id, place.extreme ? dot(middle, *place.extreme) : 0.0);
  };
  std::uint32_t base = 0;
  std::uint32_t faceBase = 0;
  for (std::size_t index = 0; index < bodies.size(); ++index) {
    const Body& body = bodies[index];
    const bool bodyPasses = test.passes(document, body) && (!bodyNames || bodyNames->contains(body.name));
    const std::uint32_t faceCount = faceIds ? static_cast<std::uint32_t>(body.solid.faceNames().size()) : 0;
    std::optional<std::set<std::uint32_t>> bounding;
    if (faceIds && bodyPasses) {
      bounding.emplace();
      for (const std::uint32_t id : *faceIds) {
        if (id <= faceBase || id > faceBase + faceCount) continue;
        for (const std::uint32_t edge : body.solid.neighbours(kernel::EntityKind::Face, id - faceBase, kernel::EntityKind::Edge)) bounding->insert(edge);
      }
    }
    faceBase += faceCount;
    std::optional<Vec3> along = place.along;
    if (place.alongThickness && bodyPasses) {
      along = thicknessOf(body, place.frame);
    }
    if (kind == "body") {
      if (!bodyPasses) continue;
      if (place.needsBox()) {
        placed(static_cast<std::uint32_t>(index + 1), body.solid.box());
      } else {
        kept.emplace_back(static_cast<std::uint32_t>(index + 1), 0.0);
      }
      continue;
    }
    const auto count = static_cast<std::uint32_t>(kind == "edge" ? body.solid.edgeNames().size() : body.solid.faceNames().size());
    for (std::uint32_t local = 1; bodyPasses && local <= count; ++local) {
      bool keep = true;
      if (kind == "face" && (surfaces || byRadius || place.normal)) {
        const kernel::FaceGeometry face = body.solid.faceGeometry(local, false);
        const bool round = face.kind == kernel::FaceGeometry::Kind::Cylinder || face.kind == kernel::FaceGeometry::Kind::Sphere ||
                           face.kind == kernel::FaceGeometry::Kind::Cone;
        keep = (!surfaces || surfaces->contains(surfaceName(face.kind))) && (!byRadius || (round && inRange(face.radius))) &&
               (!place.normal || (face.kind == kernel::FaceGeometry::Kind::Plane &&
                                  angleBetween(place.frame.direction(face.direction), *place.normal) <= place.normalTolerance + 1e-9));
      } else if (kind == "edge" && (curves || byRadius || along || bounding)) {
        keep = !bounding || bounding->contains(local);
        if (keep && (curves || byRadius || along)) {
          const kernel::EdgeGeometry edge = body.solid.edgeGeometry(local);
          keep = (!curves || curves->contains(curveName(edge.kind))) &&
                 (!byRadius || (edge.kind == kernel::EdgeGeometry::Kind::Circle && inRange(edge.radius)));
          if (keep && along) {
            const double angle = angleBetween(place.frame.direction(edge.direction), *along);
            keep = edge.kind == kernel::EdgeGeometry::Kind::Line && std::min(angle, 180.0 - angle) <= place.alongTolerance + 1e-9 && !isSeam(body.solid, local);
          }
        }
      }
      if (!keep) continue;
      if (place.needsBox()) {
        placed(base + local, body.solid.bounds(kind == "edge" ? kernel::EntityKind::Edge : kernel::EntityKind::Face, local));
      } else {
        kept.emplace_back(base + local, 0.0);
      }
    }
    base += count;
  }
  double furthest = -kInfinity;
  for (const auto& entry : kept) furthest = std::max(furthest, entry.second);
  Json ids = Json::array();
  for (const auto& [id, along] : kept) {
    if (!place.extreme || along >= furthest - place.extremeTolerance) ids.push_back(id);
  }
  return {{"kind", kind}, {"ids", ids}, {"count", ids.size()}};
}

namespace {

struct EdgeEnd {
  std::uint32_t edge = 0;
  // The unit direction in which the edge leaves the vertex.
  std::array<double, 3> leaving{};
};

using VertexKey = std::array<long long, 3>;

VertexKey keyOf(const std::array<double, 3>& point) {
  // Ends of edges that share a vertex of the solid give the same point; the grid only absorbs rounding.
  constexpr double grid = 1e-5;
  return {std::llround(point[0] / grid), std::llround(point[1] / grid), std::llround(point[2] / grid)};
}

struct ChainGraph {
  std::map<VertexKey, std::vector<EdgeEnd>> at;
  std::map<std::uint32_t, std::array<VertexKey, 2>> ends;
  std::map<std::uint32_t, std::array<std::array<double, 3>, 2>> leaving;
};

ChainGraph graphOf(const kernel::Solid& solid, std::uint32_t base) {
  ChainGraph graph;
  const auto count = static_cast<std::uint32_t>(solid.edgeCount());
  for (std::uint32_t local = 1; local <= count; ++local) {
    const kernel::EdgeGeometry geometry = solid.edgeGeometry(local);
    const std::array<double, 3> forward = solid.edgePointAt(local, 0.0).tangent;
    const std::array<double, 3> backward = solid.edgePointAt(local, geometry.length).tangent;
    const std::array<double, 3> back = {-backward[0], -backward[1], -backward[2]};
    const std::uint32_t id = base + local;
    graph.ends[id] = {keyOf(geometry.start), keyOf(geometry.end)};
    graph.leaving[id] = {forward, back};
    graph.at[keyOf(geometry.start)].push_back({id, forward});
    graph.at[keyOf(geometry.end)].push_back({id, back});
  }
  return graph;
}


// Every edge reached from the seeds through vertices where an edge goes on without a corner.
std::set<std::uint32_t> tangentChain(const ChainGraph& graph, const std::vector<std::uint32_t>& seeds, double angle) {
  std::set<std::uint32_t> kept(seeds.begin(), seeds.end());
  std::deque<std::uint32_t> open(seeds.begin(), seeds.end());
  while (!open.empty()) {
    const std::uint32_t edge = open.front();
    open.pop_front();
    for (int side = 0; side < 2; ++side) {
      const VertexKey& vertex = graph.ends.at(edge)[side];
      const std::array<double, 3>& out = graph.leaving.at(edge)[side];
      const std::array<double, 3> arriving = {-out[0], -out[1], -out[2]};
      for (const EdgeEnd& other : graph.at.at(vertex)) {
        if (other.edge != edge && !kept.contains(other.edge) && angleBetween(arriving, other.leaving) <= angle) {
          kept.insert(other.edge);
          open.push_back(other.edge);
        }
      }
    }
  }
  return kept;
}

// The fewest edges that join the first seed to the second through shared vertices, both included; empty when none does.
std::set<std::uint32_t> pathBetween(const ChainGraph& graph, std::uint32_t from, std::uint32_t to) {
  std::map<std::uint32_t, std::uint32_t> previous{{from, 0}};
  std::deque<std::uint32_t> open{from};
  while (!open.empty() && !previous.contains(to)) {
    const std::uint32_t edge = open.front();
    open.pop_front();
    for (const VertexKey& vertex : graph.ends.at(edge)) {
      for (const EdgeEnd& other : graph.at.at(vertex)) {
        if (!previous.contains(other.edge)) {
          previous[other.edge] = edge;
          open.push_back(other.edge);
        }
      }
    }
  }
  std::set<std::uint32_t> path;
  if (!previous.contains(to)) {
    return path;
  }
  for (std::uint32_t edge = to; edge != 0; edge = previous.at(edge)) {
    path.insert(edge);
  }
  return path;
}

// The edges met end to end from the seeds through vertices that only two edge ends share.
std::set<std::uint32_t> endToEnd(const ChainGraph& graph, const std::vector<std::uint32_t>& seeds) {
  std::set<std::uint32_t> kept(seeds.begin(), seeds.end());
  std::deque<std::uint32_t> open(seeds.begin(), seeds.end());
  while (!open.empty()) {
    const std::uint32_t edge = open.front();
    open.pop_front();
    for (const VertexKey& vertex : graph.ends.at(edge)) {
      const std::vector<EdgeEnd>& meeting = graph.at.at(vertex);
      if (meeting.size() != 2) {
        continue;
      }
      for (const EdgeEnd& other : meeting) {
        if (!kept.contains(other.edge)) {
          kept.insert(other.edge);
          open.push_back(other.edge);
        }
      }
    }
  }
  return kept;
}

}  // namespace

Json selectChain(const std::vector<Body>& bodies, const Json& params) {
  for (const auto& [key, value] : params.items()) {
    if (key != "doc" && key != "edges" && key != "rule" && key != "angle") {
      throw std::invalid_argument("select.chain does not take " + key);
    }
  }
  const std::string rule = params.value("rule", "tangent");
  if (rule != "tangent" && rule != "connected") {
    throw std::invalid_argument("rule is tangent or connected");
  }
  const double angle = params.value("angle", 0.5);
  if (!(angle > 0.0 && angle < 90.0)) {
    throw std::invalid_argument("angle is more than 0 and less than 90 degrees");
  }
  if (!params.contains("edges") || !params["edges"].is_array() || params["edges"].empty()) {
    throw std::invalid_argument("edges is a list of edge ids");
  }
  std::vector<std::uint32_t> seeds;
  for (const Json& id : params["edges"]) {
    if (!id.is_number_unsigned()) {
      throw std::invalid_argument("edges is a list of edge ids");
    }
    if (std::find(seeds.begin(), seeds.end(), id.get<std::uint32_t>()) == seeds.end()) {
      seeds.push_back(id.get<std::uint32_t>());
    }
  }
  std::set<std::uint32_t> chained;
  std::uint32_t base = 0;
  for (const Body& body : bodies) {
    const auto count = static_cast<std::uint32_t>(body.solid.edgeCount());
    std::vector<std::uint32_t> own;
    std::copy_if(seeds.begin(), seeds.end(), std::back_inserter(own), [&](std::uint32_t id) { return id > base && id <= base + count; });
    if (!own.empty()) {
      const ChainGraph graph = graphOf(body.solid, base);
      std::set<std::uint32_t> found;
      if (rule == "tangent") {
        found = tangentChain(graph, own, angle);
      } else if (own.size() == 2) {
        found = pathBetween(graph, own[0], own[1]);
        if (found.empty()) {
          found.insert(own.begin(), own.end());
        }
      } else {
        found = endToEnd(graph, own);
      }
      chained.insert(found.begin(), found.end());
    }
    base += count;
  }
  for (const std::uint32_t seed : seeds) {
    if (seed == 0 || seed > base) {
      throw std::invalid_argument("no edge " + std::to_string(seed));
    }
  }
  Json ids = Json::array();
  for (const std::uint32_t id : chained) {
    ids.push_back(id);
  }
  return {{"kind", "edge"}, {"ids", ids}, {"count", ids.size()}};
}

}  // namespace model
