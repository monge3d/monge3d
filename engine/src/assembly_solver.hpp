// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

// The solver of assembly constraints: rigid bodies with six unknowns each, and
// constraints reduced to a few kinds of equation between a point and a
// direction of one body and a point and a direction of another. It knows
// nothing of parts, references or the geometry library. Private to the engine.

#include <array>
#include <cstdint>
#include <vector>

#include "kernel/solid.hpp"

namespace model::assembly {

using Vec3 = std::array<double, 3>;

// One equation, or three that hold together. `a` and `b` are indices of bodies,
// or `ground` for what does not move. Points and directions are given in the
// coordinates of the assembly, where they are when the solve starts.
struct Equation {
  enum class Kind {
    // directionA = sign * directionB.
    Parallel,
    // directionA . directionB = 0.
    Perpendicular,
    // directionA . (sign * directionB) = value, a cosine.
    Angle,
    // pointA = pointB.
    Coincident,
    // pointB lies `value` from the plane through pointA whose normal is directionA, on the side of that normal.
    OnPlane,
    // pointB lies on the line through pointA along directionA.
    OnLine,
    // |pointA - pointB| = value.
    PointDistance,
    // pointB lies `value` from the line through pointA along directionA.
    LineDistance,
    // The lines through pointA along directionA and through pointB along directionB pass `value` from each other.
    SkewDistance,
    // The middle of pointA and pointA2 lies in the plane through the middle of pointB and pointB2 whose normal is directionB.
    MidPlane,
    // Seen against directionC, directionA turns counter-clockwise by `value` radians to come onto directionB.
    Turn,
  };
  static constexpr int ground = -1;
  Kind kind = Kind::Coincident;
  int a = ground;
  int b = ground;
  Vec3 pointA{};
  Vec3 directionA{0.0, 0.0, 1.0};
  Vec3 pointB{};
  Vec3 directionB{0.0, 0.0, 1.0};
  double value = 0.0;
  double sign = 1.0;
  // MidPlane only: the second point of each side, and the body it belongs to.
  int a2 = ground;
  int b2 = ground;
  Vec3 pointA2{};
  Vec3 pointB2{};
  // Turn only: the axis, and the body it belongs to.
  int c = ground;
  Vec3 directionC{0.0, 0.0, 1.0};
};

struct Constraint {
  std::uint32_t id = 0;
  std::vector<Equation> equations;
};

struct Problem {
  // Where each body is when the solve starts.
  std::vector<kernel::Placement> poses;
  // How readily each body moves, 1 unless said otherwise: of two bodies that a
  // constraint could move, the one with the smaller weight moves less.
  std::vector<double> weights;
  std::vector<Constraint> constraints;
  // A length of the order of the assembly, which makes lengths and angles comparable.
  double scale = 100.0;
};

// A way a body can still move.
struct Rotation {
  Vec3 axis{};
  Vec3 point{};
};

struct Freedom {
  int count = 0;
  std::vector<Vec3> translations;
  std::vector<Rotation> rotations;
};

struct Options {
  // Whether to work out the freedoms left and the redundant constraints.
  bool analyse = true;
  double seconds = 2.0;
  // Whether, when the constraints do not all hold, to find which are at odds
  // and which were only not reached. Without it they are all left unsolved.
  bool classify = true;
  // Beyond this number of unknowns, six for each body of a group tied together, the freedoms and the redundancy are not worked out.
  int analysedUpTo = 1500;
};

struct Solution {
  std::vector<kernel::Placement> poses;
  // Every constraint holds.
  bool solved = false;
  // The constraints that the others, holding, leave no way to satisfy from
  // any of the positions tried, and those that share the disagreement with
  // them. The poses satisfy the others.
  std::vector<std::uint32_t> conflicting;
  // The constraints that do not hold without having been shown to be at odds
  // with the others: the search stopped short, or ran out of time.
  std::vector<std::uint32_t> unsolved;
  // The constraints any one of which could be removed without freeing anything.
  std::vector<std::uint32_t> redundant;
  // One for each body; empty when the analysis was not asked for or was given up.
  std::vector<Freedom> freedoms;
  int dof = 0;
  bool analysed = false;
  // The analysis was asked for and left out because a group of bodies is too large for it.
  bool tooLarge = false;
  bool timedOut = false;
};

Solution solve(const Problem& problem, const Options& options);

// The eigenvalues of a symmetric matrix of the order given, stored row by row
// and destroyed, and its eigenvectors as the columns of `vectors`.
void symmetricEigen(std::vector<double>& matrix, int order, std::vector<double>& values, std::vector<double>& vectors);

}  // namespace model::assembly
