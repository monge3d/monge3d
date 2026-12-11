// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

// The mass properties of a set of bodies, each with its density and placement. Private to the engine.

#include <array>
#include <vector>

#include "kernel/solid.hpp"
#include "model/document.hpp"

namespace model::mass {

using Vec3 = std::array<double, 3>;
using Matrix = std::array<Vec3, 3>;

// Factory density, a generic steel, in kilograms per cubic millimetre.
inline constexpr double defaultDensity = 7.83064e-6;

// One body: its mass, its centre and its inertia about that centre, along the axes of the set.
struct Piece {
  double mass = 0.0;
  double volume = 0.0;
  double area = 0.0;
  Vec3 centre{};
  Matrix inertia{};
};

inline constexpr Matrix identity{Vec3{1.0, 0.0, 0.0}, Vec3{0.0, 1.0, 0.0}, Vec3{0.0, 0.0, 1.0}};

// `rotation` has the axes of the body's frame as its columns; `origin` is where that frame lies.
Piece pieceOf(const kernel::MassProperties& properties, double density, const Matrix& rotation = identity, const Vec3& origin = {});

// The centre of mass; refused when the pieces weigh nothing.
Vec3 centreOf(const std::vector<Piece>& pieces);

// What `measure.body` gives, for the whole set: `centroid` is the centre of mass.
Json combined(const std::vector<Piece>& pieces);

}  // namespace model::mass
