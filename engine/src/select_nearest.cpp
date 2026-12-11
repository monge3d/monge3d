// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "select_query.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <numbers>
#include <optional>
#include <set>
#include <sstream>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

namespace model {

namespace {

using Point = std::array<double, 3>;

Point pointOf(const Json& given, const std::string& what) {
  if (!given.is_array() || given.size() != 3 || !std::all_of(given.begin(), given.end(), [](const Json& c) { return c.is_number(); })) {
    throw std::invalid_argument(what + " is [x, y, z]");
  }
  Point point = given.get<Point>();
  if (!std::all_of(point.begin(), point.end(), [](double c) { return std::isfinite(c); })) {
    throw std::invalid_argument(what + " is [x, y, z]");
  }
  return point;
}

double gap(const Point& a, const Point& b) { return std::hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); }

double magnitude(const Point& v) { return std::hypot(v[0], v[1], v[2]); }

double positive(const Json& params, const char* key, double fallback, double most) {
  if (!params.contains(key)) {
    return fallback;
  }
  const Json& given = params[key];
  if (!given.is_number() || !(given.get<double>() > 0.0) || given.get<double>() > most) {
    throw std::invalid_argument(std::string(key) + " is a number above 0 and at most " + std::to_string(static_cast<int>(most)));
  }
  return given.get<double>();
}

struct Candidate {
  std::string name;
  std::string body;
  double distance = 0.0;
};

std::string mm(double value) {
  std::ostringstream text;
  text << value;
  return text.str();
}

double dot(const Point& a, const Point& b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }

// The pieces of one edge of another modeler, which ours parts where a seam ends: from an open edge, the
// edges that continue it at its vertices between the same faces without a corner, until the two ends given.
std::vector<std::uint32_t> piecesBetween(const kernel::Solid& solid, const kernel::Solid::EdgeNear& first,
                                         const std::array<Point, 2>& ends, double tolerance) {
  const double vertex = std::min(tolerance, 1e-4);
  const double leastCosine = std::cos(std::numbers::pi / 180.0);
  const auto facesOf = [&](std::uint32_t edge) { return solid.neighbours(kernel::EntityKind::Edge, edge, kernel::EntityKind::Face); };
  // The ends of an edge follow its orientation, its lengths its curve: the tangent is taken at the end at the vertex.
  const auto tangentAt = [&](std::uint32_t edge, const Point& vertexAt) {
    const auto first = solid.edgePointAt(edge, 0.0);
    const auto last = solid.edgePointAt(edge, solid.edgeLength(edge));
    return gap(first.point, vertexAt) <= gap(last.point, vertexAt) ? first.tangent : last.tangent;
  };
  const auto faces = facesOf(first.edge);
  std::vector<std::uint32_t> chain{first.edge};
  std::array<Point, 2> free{first.start, first.end};
  // Each side is walked on until it reaches an end given or no single piece continues it.
  for (int side = 0; side < 2; ++side) {
    std::uint32_t last = first.edge;
    for (int step = 0; step < 64; ++step) {
      const Point at = free[side];
      if (gap(at, ends[0]) <= tolerance || gap(at, ends[1]) <= tolerance) {
        break;
      }
      const Point out = tangentAt(last, at);
      std::vector<std::pair<std::uint32_t, Point>> next;
      for (const auto& near : solid.edgesNear(at, vertex)) {
        if (near.closed || std::find(chain.begin(), chain.end(), near.edge) != chain.end() || facesOf(near.edge) != faces) {
          continue;
        }
        const bool fromStart = gap(near.start, at) <= vertex;
        if (!fromStart && gap(near.end, at) > vertex) {
          continue;
        }
        const Point in = tangentAt(near.edge, at);
        const double norms = magnitude(out) * magnitude(in);
        if (norms < 1e-12 || std::abs(dot(out, in)) < leastCosine * norms) {
          continue;
        }
        next.emplace_back(near.edge, fromStart ? near.end : near.start);
      }
      if (next.size() != 1) {
        return {};
      }
      chain.push_back(next[0].first);
      last = next[0].first;
      free[side] = next[0].second;
    }
  }
  const bool fits = (gap(free[0], ends[0]) <= tolerance && gap(free[1], ends[1]) <= tolerance) ||
                    (gap(free[0], ends[1]) <= tolerance && gap(free[1], ends[0]) <= tolerance);
  return fits && chain.size() > 1 ? chain : std::vector<std::uint32_t>{};
}

}  // namespace

Json selectNearest(const std::vector<Body>& bodies, const Json& params) {
  static const std::set<std::string> known = {"doc", "type", "at", "normal", "ends", "tolerance", "angleTolerance", "body", "pieces"};
  for (const auto& [key, value] : params.items()) {
    if (!known.contains(key)) {
      throw std::invalid_argument("select.nearest does not take " + key);
    }
  }
  const std::string type = params.value("type", "");
  if (type != "face" && type != "edge") {
    throw std::invalid_argument("type is face or edge");
  }
  const bool face = type == "face";
  const Point at = pointOf(params.value("at", Json()), "at");
  if (params.contains("normal") && !face) {
    throw std::invalid_argument("normal goes with a face");
  }
  if (params.contains("ends") && face) {
    throw std::invalid_argument("ends go with an edge");
  }
  std::optional<Point> normal;
  if (params.contains("normal")) {
    const Point given = pointOf(params["normal"], "normal");
    const double length = magnitude(given);
    if (length < 1e-12) {
      throw std::invalid_argument("normal is not zero");
    }
    normal = Point{given[0] / length, given[1] / length, given[2] / length};
  }
  std::optional<std::array<Point, 2>> ends;
  if (params.contains("ends")) {
    const Json& given = params["ends"];
    if (!given.is_array() || given.size() != 2) {
      throw std::invalid_argument("ends is [[x, y, z], [x, y, z]]");
    }
    ends = std::array<Point, 2>{pointOf(given[0], "an end"), pointOf(given[1], "an end")};
  }
  if (params.contains("pieces") && (!params["pieces"].is_boolean() || !ends)) {
    throw std::invalid_argument("pieces is true or false, with ends");
  }
  const bool pieces = params.value("pieces", false);
  // Within the lengths a recorded point is rounded to, and far below the size of a face or an edge of a part.
  const double tolerance = positive(params, "tolerance", 0.01, 1000.0);
  // The normals compared are of the same surface: a degree still parts faces that meet at an edge.
  const double angle = positive(params, "angleTolerance", 1.0, 90.0);
  const double leastCosine = std::cos(angle * std::numbers::pi / 180.0);
  std::optional<std::string> only;
  if (params.contains("body")) {
    if (!params["body"].is_string()) {
      throw std::invalid_argument("body is the name of a body");
    }
    only = params["body"].get<std::string>();
    if (std::none_of(bodies.begin(), bodies.end(), [&](const Body& body) { return body.name == *only; })) {
      throw std::invalid_argument("no body " + *only);
    }
  }

  std::vector<Candidate> found;
  std::vector<std::string> rejected;
  std::vector<std::pair<const Body*, kernel::Solid::EdgeNear>> unfit;
  for (const Body& body : bodies) {
    if ((only && body.name != *only) || body.solid.faceNames().empty()) {
      continue;
    }
    if (face) {
      const auto names = body.solid.faceNames();
      for (const auto& near : body.solid.facesNear(at, tolerance)) {
        const std::string& name = names.at(near.face - 1);
        const bool turned = normal && magnitude(near.normal) > 0.5 &&
                            near.normal[0] * (*normal)[0] + near.normal[1] * (*normal)[1] + near.normal[2] * (*normal)[2] < leastCosine;
        if (turned) {
          rejected.push_back(name);
        } else {
          found.push_back({name, body.name, near.distance});
        }
      }
      continue;
    }
    const auto names = body.solid.edgeNames();
    for (const auto& near : body.solid.edgesNear(at, tolerance)) {
      const std::string& name = names.at(near.edge - 1);
      bool fits = true;
      if (ends) {
        const auto& [a, b] = *ends;
        fits = near.closed ? gap(a, b) <= tolerance
                           : (gap(a, near.start) <= tolerance && gap(b, near.end) <= tolerance) || (gap(a, near.end) <= tolerance && gap(b, near.start) <= tolerance);
      }
      if (fits) {
        found.push_back({name, body.name, near.distance});
      } else {
        rejected.push_back(name);
        if (!near.closed) {
          unfit.emplace_back(&body, near);
        }
      }
    }
  }

  if (found.empty() && pieces) {
    std::set<std::vector<std::uint32_t>> chains;
    const Body* owner = nullptr;
    for (const auto& [body, near] : unfit) {
      auto chain = piecesBetween(body->solid, near, *ends, tolerance);
      if (!chain.empty() && (!owner || owner == body)) {
        std::sort(chain.begin(), chain.end());
        chains.insert(chain);
        owner = body;
      }
    }
    if (chains.size() == 1) {
      const auto names = owner->solid.edgeNames();
      Json all = Json::array();
      for (const std::uint32_t edge : *chains.begin()) {
        all.push_back(names.at(edge - 1));
      }
      const double distance = std::min_element(unfit.begin(), unfit.end(), [](const auto& a, const auto& b) { return a.second.distance < b.second.distance; })->second.distance;
      return {{"type", type}, {"name", all[0]}, {"names", all}, {"body", owner->name}, {"distance", distance}};
    }
  }

  const std::string what = face ? "face" : "edge";
  if (found.empty()) {
    std::string message = "no " + what + " within " + mm(tolerance) + " mm of the point";
    if (!rejected.empty()) {
      std::sort(rejected.begin(), rejected.end());
      message += face ? " has that normal; near it: " : " has those ends; near it: ";
      for (std::size_t k = 0; k < rejected.size(); ++k) {
        message += (k == 0 ? "" : ", ") + rejected[k];
      }
    }
    throw std::runtime_error(message);
  }
  if (found.size() > 1) {
    std::sort(found.begin(), found.end(), [](const Candidate& a, const Candidate& b) { return a.distance != b.distance ? a.distance < b.distance : a.name < b.name; });
    std::string message = std::to_string(found.size()) + " " + what + "s lie within " + mm(tolerance) + " mm of the point: ";
    for (std::size_t k = 0; k < found.size(); ++k) {
      message += (k == 0 ? "" : k + 1 == found.size() ? " and " : ", ") + found[k].name;
    }
    throw std::runtime_error(message);
  }
  return {{"type", type}, {"name", found[0].name}, {"body", found[0].body}, {"distance", found[0].distance}};
}

}  // namespace model
