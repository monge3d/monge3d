// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "face_finder.hpp"

#include <algorithm>
#include <cmath>
#include <numbers>
#include <optional>
#include <set>
#include <stdexcept>

namespace model {

namespace {

using V = std::array<double, 3>;
using Kind = kernel::FaceGeometry::Kind;

V sub(const V& a, const V& b) { return {a[0] - b[0], a[1] - b[1], a[2] - b[2]}; }
V add(const V& a, const V& b) { return {a[0] + b[0], a[1] + b[1], a[2] + b[2]}; }
V times(const V& a, double k) { return {a[0] * k, a[1] * k, a[2] * k}; }
double dot(const V& a, const V& b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
V cross(const V& a, const V& b) { return {a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]}; }
double norm(const V& a) { return std::sqrt(dot(a, a)); }
V unit(const V& a) {
  const double length = norm(a);
  if (length < 1e-12) {
    throw std::invalid_argument("the reference has an axis of no length");
  }
  return times(a, 1.0 / length);
}

struct Face {
  kernel::FaceGeometry geometry;
  V centroid{};
};

bool axial(const Face& face) {
  return face.geometry.kind == Kind::Cylinder || face.geometry.kind == Kind::Cone || face.geometry.kind == Kind::Torus || face.geometry.revolved;
}

bool rounded(const Face& face) { return face.geometry.kind == Kind::Cylinder || face.geometry.kind == Kind::Sphere || face.geometry.kind == Kind::Torus; }

class Finder {
 public:
  Finder(const kernel::Solid& solid, const FinderOptions& options) : options_(options) {
    const std::size_t count = solid.faceNames().size();
    faces_.resize(count);
    for (std::uint32_t id = 1; id <= count; ++id) {
      faces_[id - 1] = {solid.faceGeometry(id), solid.faceCentroid(id)};
    }
  }

  std::size_t count() const { return faces_.size(); }

  bool related(const std::string& relation, std::uint32_t seed, std::uint32_t other) const {
    const Face& a = faces_[seed - 1];
    const Face& b = faces_[other - 1];
    if (relation == "coplanar") {
      return planes(a, b) && same(a.geometry.direction, b.geometry.direction) && onPlane(a, b.geometry.point);
    }
    if (relation == "offset") {
      if (planes(a, b)) {
        return same(a.geometry.direction, b.geometry.direction) && !onPlane(a, b.geometry.point);
      }
      // A cylinder or a sphere about the same axis or centre, bulging the same way, of another radius.
      const bool sameKind = a.geometry.kind == b.geometry.kind && (a.geometry.kind == Kind::Cylinder || a.geometry.kind == Kind::Sphere);
      const bool centred = a.geometry.kind == Kind::Sphere ? norm(sub(a.geometry.point, b.geometry.point)) < options_.distance : sameKind && sameLine(a, b);
      return sameKind && centred && a.geometry.inward == b.geometry.inward && std::abs(a.geometry.radius - b.geometry.radius) > options_.distance;
    }
    if (relation == "coaxial") {
      return axial(a) && axial(b) && sameLine(a, b);
    }
    if (relation == "coplanarAxes") {
      return axial(a) && axial(b) && coplanarLines(a, b);
    }
    if (relation == "equalRadius") {
      return sameRound(a, b);
    }
    if (relation == "looseMatch") {
      return sameRound(a, b) && !identical(a, b);
    }
    if (relation == "exactMatch") {
      return identical(a, b);
    }
    if (relation == "symmetric") {
      return std::any_of(options_.axes.begin(), options_.axes.end(), [&](const V& normal) { return mirrors(a, b, normal); });
    }
    throw std::invalid_argument("unknown relation: " + relation);
  }

 private:
  bool planes(const Face& a, const Face& b) const { return a.geometry.kind == Kind::Plane && b.geometry.kind == Kind::Plane; }
  bool parallel(const V& a, const V& b) const { return norm(cross(a, b)) < options_.angle; }
  bool same(const V& a, const V& b) const { return parallel(a, b) && dot(a, b) > 0.0; }
  bool onPlane(const Face& plane, const V& point) const { return std::abs(dot(sub(point, plane.geometry.point), plane.geometry.direction)) < options_.distance; }
  double offLine(const Face& line, const V& point) const { return norm(cross(sub(point, line.geometry.point), line.geometry.direction)); }
  bool sameLine(const Face& a, const Face& b) const { return parallel(a.geometry.direction, b.geometry.direction) && offLine(a, b.geometry.point) < options_.distance; }
  bool coplanarLines(const Face& a, const Face& b) const {
    const V across = cross(a.geometry.direction, b.geometry.direction);
    if (norm(across) < options_.angle) {
      return true;
    }
    return std::abs(dot(sub(b.geometry.point, a.geometry.point), unit(across))) < options_.distance;
  }
  bool sameRound(const Face& a, const Face& b) const {
    return rounded(a) && a.geometry.kind == b.geometry.kind && std::abs(a.geometry.radius - b.geometry.radius) < options_.distance;
  }
  bool sameArea(const Face& a, const Face& b) const {
    return std::abs(a.geometry.area - b.geometry.area) <= options_.distance * std::max(1.0, std::sqrt(std::max(a.geometry.area, b.geometry.area)));
  }
  // Of the same kind of surface, the same size and the same area wherever it lies: a face cannot be
  // told from a copy of it by its measures alone, and these are what a clone shares.
  bool identical(const Face& a, const Face& b) const {
    if (a.geometry.kind != b.geometry.kind || a.geometry.kind == Kind::Other || !sameArea(a, b)) {
      return false;
    }
    return a.geometry.kind == Kind::Plane || (std::abs(a.geometry.radius - b.geometry.radius) < options_.distance &&
                                              std::abs(a.geometry.angle - b.geometry.angle) < options_.angle);
  }
  V reflected(const V& point, const V& normal) const { return sub(point, times(normal, 2.0 * dot(sub(point, options_.origin), normal))); }
  V reflectedDirection(const V& direction, const V& normal) const { return sub(direction, times(normal, 2.0 * dot(direction, normal))); }
  // `b` is the image of `a` in the plane through the origin of the reference with this normal.
  bool mirrors(const Face& a, const Face& b, const V& normal) const {
    if (a.geometry.kind != b.geometry.kind || a.geometry.revolved != b.geometry.revolved || !sameArea(a, b) ||
        norm(sub(reflected(a.centroid, normal), b.centroid)) >= options_.distance) {
      return false;
    }
    Face image = a;
    image.geometry.point = reflected(a.geometry.point, normal);
    image.geometry.direction = reflectedDirection(a.geometry.direction, normal);
    switch (a.geometry.kind) {
      case Kind::Plane:
        return same(image.geometry.direction, b.geometry.direction) && onPlane(image, b.geometry.point);
      case Kind::Sphere:
        return std::abs(a.geometry.radius - b.geometry.radius) < options_.distance && norm(sub(image.geometry.point, b.geometry.point)) < options_.distance;
      case Kind::Other:
        return !a.geometry.revolved || sameLine(image, b);
      default:
        return std::abs(a.geometry.radius - b.geometry.radius) < options_.distance && sameLine(image, b);
    }
  }

  FinderOptions options_;
  std::vector<Face> faces_;
};

V triple(const Json& value, const char* what) {
  if (!value.is_array() || value.size() != 3 || !value[0].is_number() || !value[1].is_number() || !value[2].is_number()) {
    throw std::invalid_argument(std::string("the reference ") + what + " is three numbers");
  }
  return value.get<V>();
}

}  // namespace

const std::vector<std::string>& finderRelations() {
  static const std::vector<std::string> names{"coplanar", "coaxial", "tangent", "coplanarAxes", "equalRadius", "symmetric", "offset", "exactMatch", "looseMatch"};
  return names;
}

FinderOptions finderOptionsOf(const Json& params) {
  FinderOptions options;
  if (params.contains("reference")) {
    const Json& frame = params["reference"];
    options.origin = triple(frame.at("origin"), "origin");
    const V x = unit(triple(frame.at("x"), "x"));
    const V normal = unit(triple(frame.at("normal"), "normal"));
    options.axes = {x, unit(cross(normal, x)), normal};
  }
  if (params.contains("tolerance")) {
    options.distance = params["tolerance"].get<double>();
  }
  if (params.contains("angleTolerance")) {
    options.angle = params["angleTolerance"].get<double>() * std::numbers::pi / 180.0;
  }
  if (!(options.distance > 0.0) || !(options.angle > 0.0)) {
    throw std::invalid_argument("the tolerances of Face Finder are more than 0");
  }
  return options;
}

std::vector<std::vector<std::uint32_t>> relatedFaces(const kernel::Solid& solid, std::span<const std::uint32_t> seeds,
                                                     std::span<const std::string> relations, const FinderOptions& options) {
  const auto& known = finderRelations();
  for (const std::string& relation : relations) {
    if (std::find(known.begin(), known.end(), relation) == known.end()) {
      throw std::invalid_argument("unknown relation: " + relation + " (coplanar, coaxial, tangent, coplanarAxes, equalRadius, symmetric, offset, exactMatch, looseMatch)");
    }
  }
  const std::set<std::uint32_t> given(seeds.begin(), seeds.end());
  std::optional<Finder> finder;
  std::vector<std::vector<std::uint32_t>> all;
  for (const std::string& relation : relations) {
    std::set<std::uint32_t> found;
    if (relation == "tangent") {
      for (const std::uint32_t seed : seeds) {
        const auto reached = solid.tangentFaces(seed);
        found.insert(reached.begin(), reached.end());
      }
    } else {
      if (!finder) {
        finder.emplace(solid, options);
      }
      for (const std::uint32_t seed : seeds) {
        for (std::uint32_t other = 1; other <= finder->count(); ++other) {
          if (!given.contains(other) && finder->related(relation, seed, other)) {
            found.insert(other);
          }
        }
      }
    }
    std::vector<std::uint32_t>& ids = all.emplace_back();
    std::copy_if(found.begin(), found.end(), std::back_inserter(ids), [&](std::uint32_t id) { return !given.contains(id); });
  }
  return all;
}

std::vector<std::uint32_t> relatedFaces(const kernel::Solid& solid, std::span<const std::uint32_t> seeds, const std::string& relation,
                                        const FinderOptions& options) {
  const std::array relations{relation};
  return relatedFaces(solid, seeds, relations, options).front();
}

Json selectRelated(const std::vector<Body>& bodies, const Json& params) {
  for (const auto& [key, value] : params.items()) {
    if (key != "doc" && key != "faces" && key != "before" && key != "relations" && key != "reference" && key != "tolerance" && key != "angleTolerance") {
      throw std::invalid_argument("select.related does not take " + key);
    }
  }
  if (!params.contains("faces") || !params["faces"].is_array() || params["faces"].empty()) {
    throw std::invalid_argument("faces is a list of face ids");
  }
  const FinderOptions options = finderOptionsOf(params);
  const std::vector<std::string> relations = params.contains("relations") ? params["relations"].get<std::vector<std::string>>() : finderRelations();
  std::vector<std::uint32_t> wanted;
  for (const Json& id : params["faces"]) {
    if (!id.is_number_unsigned() || id.get<std::uint32_t>() == 0) {
      throw std::invalid_argument("faces is a list of face ids");
    }
    wanted.push_back(id.get<std::uint32_t>());
  }
  std::uint32_t base = 0;
  const Body* on = nullptr;
  std::vector<std::uint32_t> seeds;
  for (const Body& body : bodies) {
    const auto count = static_cast<std::uint32_t>(body.solid.faceNames().size());
    for (const std::uint32_t id : wanted) {
      if (id > base && id <= base + count) {
        if (on != nullptr && on != &body) {
          throw std::invalid_argument("the faces are of one body");
        }
        on = &body;
        seeds.push_back(id - base);
      }
    }
    if (on == &body) {
      break;
    }
    base += count;
  }
  if (on == nullptr || seeds.size() != wanted.size()) {
    throw std::invalid_argument("the faces are not all faces of one body");
  }
  const auto found = relatedFaces(on->solid, seeds, relations, options);
  Json groups = Json::array();
  for (std::size_t k = 0; k < relations.size(); ++k) {
    Json ids = Json::array();
    for (const std::uint32_t id : found[k]) {
      ids.push_back(id + base);
    }
    groups.push_back({{"relation", relations[k]}, {"ids", std::move(ids)}});
  }
  return {{"body", on->name}, {"groups", std::move(groups)}};
}

}  // namespace model
