// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

#include <array>
#include <cstdint>
#include <span>
#include <string_view>
#include <vector>

#include "kernel/solid.hpp"

namespace kernel {

class Solid;

// The axes of a view: the unit directions of the world that run to the right
// and up on the sheet, at right angles. The eye looks along up x right.
struct ViewAxes {
  std::array<double, 3> right{1.0, 0.0, 0.0};
  std::array<double, 3> up{0.0, 1.0, 0.0};
};

struct ProjectionOptions {
  bool hidden = false;
  bool smooth = false;
};

enum class LineKind { Sharp, Smooth, Silhouette };

// A curve of a view, in millimetres of the view: x along `ViewAxes::right`, y
// along `ViewAxes::up`, the origin where the origin of the world projects.
struct ProjectedCurve {
  enum class Type { Line, Circle, Ellipse, Polyline };
  Type type = Type::Line;
  LineKind kind = LineKind::Sharp;
  bool visible = true;
  std::array<double, 2> start{};
  std::array<double, 2> end{};
  // Circle and ellipse. Angles are in degrees, counterclockwise from
  // `startAngle` to `endAngle`, which is greater and at most 360 further. On
  // an ellipse they are parametric angles, measured from its major axis, which
  // makes `rotation` degrees with x.
  std::array<double, 2> center{};
  double radius = 0.0;
  double minorRadius = 0.0;
  double rotation = 0.0;
  double startAngle = 0.0;
  double endAngle = 0.0;
  // Polyline: every point, the first at `start`, the last at `end`, within
  // `polylineTolerance` of the projected curve.
  std::vector<std::array<double, 2>> points;
  double length = 0.0;
  // The index of the solid among those projected, and the id of the edge in
  // it; a silhouette has no edge, but the id of the face it bounds.
  std::size_t solid = 0;
  std::uint32_t edge = 0;
  std::uint32_t face = 0;
};

struct Projection {
  std::vector<ProjectedCurve> curves;
  // Of the whole projection, whatever the options leave out; both null when nothing projects.
  std::array<double, 2> low{};
  std::array<double, 2> high{};
};

inline constexpr double polylineTolerance = 0.005;
// Below this, in millimetres of the view, two curves are taken to coincide.
inline constexpr double coincidenceTolerance = 1e-3;
// The sine of the angle under which an axis or a circle is taken to run along the direction of sight of a view, or
// across it. Parts imported from other systems carry axes off by 1e-5 or so, and a tilt of 1e-4 (0.006 degrees) is
// under what a drawing shows; one threshold for both keeps the cases from leaving a gap that only a real tilt fills.
// A circle tilted less than this from the view is projected as a circle, not as an ellipse.
inline constexpr double sightTolerance = 1e-4;

// The exact projection of solids seen together, the hidden parts of each edge
// told from the visible ones. Seams are never given. Where curves coincide
// only one is kept, the first of: visible before hidden, then sharp,
// silhouette, smooth, so that a line is drawn once and with its strongest kind.
Projection project(std::span<const Solid* const> solids, const ViewAxes& axes, const ProjectionOptions& options);

// A face the cut of a section view made, seen square in the view.
struct SectionRegion {
  // The index of the solid among those given.
  std::size_t solid = 0;
  // Closed loops in millimetres of the view, the outer one first; the last point is not the first again.
  std::vector<std::vector<std::array<double, 2>>> loops;
};

// The faces a section cut makes are named this prefix and the rank of the face of the prism.
inline constexpr std::string_view sectionFacePrefix = "section:cut:";

struct SectionProjection {
  // What the cut leaves of each solid it does not take away whole, its faces named as those of the
  // solid it comes from, so that its edges are named after the faces they bound.
  std::vector<Solid> solids;
  // The index among those given of the solid each comes from.
  std::vector<std::size_t> from;
  // The piece of the cut each was left by (0 for a single cut).
  std::vector<std::size_t> piece;
  // Of `solids`: the `solid` of a curve indexes them.
  Projection projection;
  std::vector<SectionRegion> regions;
};

// The solids with what lies inside a prism taken away, then projected as `project` does. The prism is
// the polygon `removed`, given by its corners in a plane across `depth`, swept along `depth` through
// all of them. The regions are the faces of the cut that face the view, a face of a solid lying on the
// prism not counted. The edges of the faces of the cut seen edge-on, the bends of a stepped section,
// and those where two faces of the cut meet are not drawn.
SectionProjection projectSection(std::span<const Solid* const> solids, std::span<const std::array<double, 3>> removed,
                                 const std::array<double, 3>& depth, const ViewAxes& axes, const ProjectionOptions& options);

// One piece of a section: the solids turned by `angle` degrees about the axis through `pivot` along
// the depth (right-handed about the depth), then cut by the prism `removed` as above. What every piece
// leaves is projected together, each solid once per piece that leaves some of it (`from` repeats it):
// a revolved section is two pieces, the second turned into the plane of the first. `shift`, across the
// depth, moves the solids after the turn: the legs of an unfolded point to point section are laid end
// to end. The solids indexed by `uncut` are not cut, kept whole once as the first piece moves them.
struct SectionPiece {
  std::vector<std::array<double, 3>> removed;
  std::array<double, 3> pivot{};
  double angle = 0.0;
  std::array<double, 3> shift{};
};
SectionProjection projectSection(std::span<const Solid* const> solids, std::span<const SectionPiece> pieces, const std::array<double, 3>& depth,
                                 const ViewAxes& axes, const ProjectionOptions& options, std::span<const std::size_t> uncut = {});

// What a break-out section takes away: the polygon `boundary`, laid in the plane across `along` at
// `from` (measured along `along` from the origin of the world), swept along `along` past the solids.
struct BreakOutPrism {
  std::vector<std::array<double, 3>> boundary;
  std::array<double, 3> along{};
  double from = 0.0;
};

// The solids with the prisms taken away, as `projectSection` gives them. A prism whose plane lies past
// the solids takes nothing away; when none takes anything, the solids are projected whole.
// For each point, whether the line through it along `direction` meets one of the solids.
std::vector<bool> overMaterial(std::span<const Solid* const> solids, std::span<const std::array<double, 3>> points, const std::array<double, 3>& direction);
// The stretches of the line `point + t direction` that lie inside the solid, as [t0, t1], in increasing t;
// `direction` is taken as given, so that t is a length only when it is a unit vector.
std::vector<std::array<double, 2>> stretchesInside(const Solid& solid, const std::array<double, 3>& point, const std::array<double, 3>& direction);

SectionProjection projectBreakOut(std::span<const Solid* const> solids, std::span<const BreakOutPrism> prisms, const ViewAxes& axes,
                                  const ProjectionOptions& options);

}  // namespace kernel
