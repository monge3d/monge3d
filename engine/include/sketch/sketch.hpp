// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

#include <array>
#include <cstdint>
#include <optional>
#include <string>
#include <vector>

// A 2D sketch in the coordinates of its plane, and its constraint solver. This
// module knows nothing of 3D geometry or of the document.
namespace sketch {

// Point id 0 is the origin of the sketch plane. It always exists, is never
// stored and cannot move; constraints may refer to it.
inline constexpr std::uint32_t originPoint = 0;
// The axes of the sketch plane, from the origin along x and along y: lines
// that always exist, are never stored and cannot move. A constraint may refer
// to them wherever it takes a line whose length does not matter.
inline constexpr std::uint32_t xAxisLine = 0xFFFFFFFE;
inline constexpr std::uint32_t yAxisLine = 0xFFFFFFFF;
// No entity of a sketch may have an id from this one up.
inline constexpr std::uint32_t firstReservedId = 0xFFFFFFFC;

struct Entity {
  std::uint32_t id = 0;
  // "point", "line", "circle", "arc", "ellipse" or "spline".
  std::string type;
  // point
  double x = 0.0;
  double y = 0.0;
  // line: its end points. arc: its start and end points, counter-clockwise.
  // ellipse: none for a whole one; for a part, its start and end points,
  // counter-clockwise.
  std::uint32_t p1 = 0;
  std::uint32_t p2 = 0;
  // circle, arc, ellipse
  std::uint32_t center = 0;
  // circle; ellipse: its major radius.
  double radius = 0.0;
  // ellipse: its minor radius, and the direction of its major radius in
  // degrees counter-clockwise from the x axis.
  double minorRadius = 0.0;
  double rotation = 0.0;
  // spline: its defining points in order, through which it passes or which are
  // its poles. Closed, it returns to the first without repeating it.
  std::vector<std::uint32_t> points;
  bool closed = false;
  bool byPoles = false;
  // By poles only: a spline through points is always cubic.
  int degree = 3;
  // Reference geometry: constrains the sketch but is not part of its profile.
  bool construction = false;
  // Open spline by poles only: its whole knot vector, clamped. Empty, the knots are uniform.
  std::vector<double> knots;
};

struct Constraint {
  std::uint32_t id = 0;
  // coincident [point, point]        horizontal [line]         vertical [line]
  // parallel [line, line]            perpendicular [line, line] equal [line, line]
  // collinear [line, line]           equalRadius [round, round] concentric [round, round]
  // tangent [line, round] or [round, line] or [round, round], a round being a circle or an arc
  // pointOnLine [point, line]        pointOnCircle [point, round]
  // midpoint [point, line]           fixed [point]
  // symmetric [point, point, line]: mirror images of each other in the line
  // symmetricX / symmetricY [point, point]: mirror images in the x or the y axis
  // distance [point, point] value    length [line] value
  // hdistance / vdistance [point, point] value, measured along the plane's axes
  // pointLineDistance [point, line] value
  // diameter / radius [round] value                             angle [line, line] value in degrees
  //
  // An ellipse stands for the round in pointOnCircle [point, ellipse] and in tangent [line, ellipse]
  //   or [ellipse, line].
  // majorRadius / minorRadius [ellipse] value
  // ellipseAngle [ellipse] value: the major axis turned that many degrees counter-clockwise from
  //   the x axis, or that plus 180, which is the same ellipse
  // midpoint [point, arc]: the point at the middle of the sweep of the arc
  // horizontalAlignment / verticalAlignment [point, point]: same y, or same x
  // constantLength / constantAngle [line]: the line keeps the length, or the direction, it has
  // offset [line, line] or [round, round] value: the second runs along the first at that distance,
  //   to its left when positive, or has the same centre and a radius greater by that much
  // translated [point, point, line] value: the second point is the first moved that far along the line
  //
  // splineTangent [spline, line or round] ends "start" or "end": that end of an open spline through
  //   points leaves along the line, or along the round at the end point, towards the inside of
  //   the spline with the sense sector[0] (1 along the line from its first point, or
  //   counter-clockwise around the round). It adds no equation: the spline is built with that
  //   end tangent at every solve.
  // rotated [point, point, centre point] value: the second point is the first turned that many
  //   degrees about the centre, counter-clockwise
  // rigidSet [point, line, arc, circle or spline...]: they keep the shape they have together, moving
  //   and turning as one body
  std::string type;
  std::vector<std::uint32_t> refs;
  double value = 0.0;
  // angle: the sector measured, between the ray along the first line (from its
  // first point to its second) taken with the first sign and the ray along the
  // second line taken with the second sign. A value above 180 degrees is the
  // reflex angle of that sector.
  std::array<int, 2> sector{1, 1};
  // offset: "first", "second" or "both" also holds those ends of the second
  // curve level with the ends of the first; empty, they slide along it.
  std::string ends;
};

struct Sketch {
  std::vector<Entity> entities;
  std::vector<Constraint> constraints;
};

// A spline of a sketch as a B-spline in the plane: clamped unless periodic.
struct SplineShape {
  int degree = 3;
  bool periodic = false;
  std::vector<std::array<double, 2>> poles;
  std::vector<double> knots;
  std::vector<int> multiplicities;
};

// The curve of a spline entity, its end tangents taken from the splineTangent
// constraints of the sketch. Through points, it is the C2 cubic through them
// parameterised by chord length, natural at a free end. By poles, it has the
// knots it carries, or else uniform ones and a degree lowered to fit the number
// of poles. Throws std::invalid_argument for too few points, two in a row at
// one place or knots that do not fit.
SplineShape splineShape(const Sketch& sketch, const Entity& spline);

struct Drag {
  std::uint32_t point = 0;
  double x = 0.0;
  double y = 0.0;
};

// The state of a point or a curve: "conflicting" when a
// constraint of the conflict refers to it, "overconstrained" when a redundant
// one does, otherwise by its remaining freedom: "fully" (none), "unconstrained"
// (all it has alone: 2 for a point, 4 for a line, 3 for a circle, 5 for an arc
// or a whole ellipse, 7 for a part of an ellipse)
// or "partially". A constraint on a point counts for the curves it ends or centres.
//
// What the constraints leave a point free to do. With one degree of freedom,
// `direction` is the unit vector along which it can still move.
struct PointStatus {
  std::uint32_t id = 0;
  int dof = 0;
  std::array<double, 2> direction{0.0, 0.0};
  std::string state;
};

// A curve is constrained when none of its points can move and, for a circle,
// its radius cannot change, for an ellipse its radii and its rotation. `dof` is the number of independent ways its points
// and radius can still move, those of its points taken together.
struct CurveStatus {
  std::uint32_t id = 0;
  bool constrained = false;
  int dof = 0;
  std::string state;
};

// "ok", "redundant" or "conflicting".
struct ConstraintStatus {
  std::uint32_t id = 0;
  std::string state;
};

struct Outcome {
  bool solved = false;
  // Remaining degrees of freedom; meaningful only when solved.
  int dof = 0;
  // When not solved: the constraints that cannot hold together, and those only.
  std::vector<std::uint32_t> failed;
  // When solved: constraints that add nothing, because the others already
  // imply them. The sketch is as valid without them.
  std::vector<std::uint32_t> redundant;
  // One entry for each point and for each curve of the sketch, in its order;
  // empty when the status was not asked for. When solved, they describe the
  // solution. When not, they describe the sketch as it was given, every
  // constraint counted as holding, those of the conflict included.
  std::vector<PointStatus> points;
  std::vector<CurveStatus> curves;
  // One for each constraint, in its order, with the point and curve status.
  std::vector<ConstraintStatus> constraints;
};

// Moves the points and radii of the sketch to satisfy its constraints, staying
// as close as possible to where they are. With a drag, the dragged point is
// taken to its target first and favoured over the others. A sketch that cannot
// be solved is left untouched. Constraints that repeat one another without
// contradiction do not prevent solving. Throws std::invalid_argument on a constraint or
// an entity that refers to something of the wrong kind or that does not exist.
//
// The status of the points and curves costs one more pass over the constraints
// and an elimination that grows as the cube of the size of the sketch: a caller
// that solves at every move of the cursor may leave it out.
Outcome solve(Sketch& sketch, const std::optional<Drag>& drag = std::nullopt, bool withStatus = true);

}  // namespace sketch
