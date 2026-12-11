// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

// Shared by the translation units that implement assembly.hpp.

#include <cmath>
#include <stdexcept>

#include "assembly.hpp"

namespace model::assembly {

// One end of a measurement or of a constraint: an occurrence and, unless the
// whole component is meant, a reference inside its part.
struct Side {
  const Occurrence* occurrence = nullptr;
  std::shared_ptr<const PartView> view;
  // Null for the whole component.
  Json ref;
};

// Reads any of the forms a reference to an occurrence takes. Throws `Inactive`
// or, in plain words, why the reference designates nothing.
Side sideOf(const Json& assembly, const std::vector<Occurrence>& occurrences, const Parts& parts, const Json& reference);

// What a constraint sees of a piece of geometry, in the coordinates of the assembly.
struct Geo {
  enum class Kind { Point, Line, Plane, Circle, Cylinder, Sphere, Component };
  Kind kind = Kind::Point;
  // Plane: a point of it. Line and cylinder: a point of the axis. Circle and sphere: the centre.
  Vec3 point{};
  // Plane: its normal, outward for a face. Line, cylinder, circle: the axis.
  Vec3 direction{0.0, 0.0, 1.0};
  double radius = 0.0;
  // A cylindrical or spherical face with the material outside: a hole.
  bool hole = false;
};

Geo geoOf(const Side& side);

inline Vec3 operator+(const Vec3& a, const Vec3& b) { return {a[0] + b[0], a[1] + b[1], a[2] + b[2]}; }
inline Vec3 operator-(const Vec3& a, const Vec3& b) { return {a[0] - b[0], a[1] - b[1], a[2] - b[2]}; }
inline Vec3 operator*(const Vec3& a, double k) { return {a[0] * k, a[1] * k, a[2] * k}; }
inline double dot(const Vec3& a, const Vec3& b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
inline Vec3 cross(const Vec3& a, const Vec3& b) {
  return {a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]};
}
inline double norm(const Vec3& a) { return std::sqrt(dot(a, a)); }
inline Vec3 unit(const Vec3& a) {
  const double length = norm(a);
  if (!(length > 0.0)) {
    throw std::invalid_argument("a direction cannot be null");
  }
  return a * (1.0 / length);
}

}  // namespace model::assembly
