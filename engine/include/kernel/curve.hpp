// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

#include <array>
#include <cstdint>
#include <memory>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <vector>

#include "kernel/solid.hpp"

namespace kernel {

// The polylines of a curve, for display: one run of vertices for each edge.
struct Polyline {
  std::vector<float> positions;
  // Triplets: edge id, first vertex, vertex count.
  std::vector<std::uint32_t> edgeRanges;
};

// One side of an intersection: a face of a solid, a whole solid (face 0), or a plane.
struct SectionOperand {
  const Solid* solid = nullptr;
  std::uint32_t face = 0;
  std::optional<Frame> plane;
};

// A curve in space: one edge or several, which may form a chain, a loop, or
// separate pieces.
//
// Ids are 1-based positions among the edges, or the vertices, of this curve
// only. Names are what survives a recomputation. An edge is named by what it
// was built from: the role it has in its construction ("line", "side:2"), or
// the name of the curve, edge or faces it derives from. A vertex is named by
// the edges that meet at it, "vertex(a|b)", and the free end of an edge by that
// edge, "start(a)" or "end(a)". The start of an edge is where its own
// parameter begins. A name containing '#' tells apart pieces that nothing but
// their order distinguishes.
class Curve {
 public:
  static Curve segment(const std::array<double, 3>& from, const std::array<double, 3>& to, const std::string& name);
  // An arc of the circle centred on the origin of a frame, in its plane, from
  // startAngle to endAngle in degrees, measured from its x axis counter-clockwise
  // seen against its normal. A sweep of 360 degrees is the whole circle.
  static Curve arc(const Frame& frame, double radius, double startAngle, double endAngle, const std::string& name);
  // An arc of the ellipse centred on the origin of a frame, its first radius
  // along the frame's x axis, from startAngle to endAngle in degrees of its
  // parameter (the point at t is centre + first cos t x + second sin t y).
  static Curve ellipse(const Frame& frame, double xRadius, double yRadius, double startAngle, double endAngle, const std::string& name);
  // Straight sides through the corners in order, named sidePrefix + rank from 1;
  // closed, the last side returns to the first corner.
  static Curve polygon(std::span<const std::array<double, 3>> corners, bool closed, const std::string& sidePrefix,
                       const std::optional<Frame>& support);
  // A helix about the normal of a frame, starting on its x axis at the radius
  // given and rising by pitch at each turn; it turns counter-clockwise seen
  // against the normal unless left-handed.
  static Curve helix(const Frame& frame, double radius, double pitch, double turns, bool leftHanded, const std::string& name);
  // A cubic spline through the points; closed, it returns smoothly to the first.
  static Curve spline(std::span<const std::array<double, 3>> points, const std::optional<std::array<double, 3>>& startTangent,
                      const std::optional<std::array<double, 3>>& endTangent, bool closed, const std::string& name);
  // The Bezier curve of the poles given, two at least, from the first to the last.
  static Curve bezier(std::span<const std::array<double, 3>> poles, const std::string& name);
  // A B-spline drawn in the plane of a frame, in its coordinates.
  static Curve planeSpline(const Frame& frame, const PlaneSpline& spline, const std::string& name);
  // Copies of edges of a solid, named as they are in it.
  static Curve ofEdges(const Solid& solid, std::span<const std::uint32_t> edgeIds);
  static Curve boundaryOf(const Solid& solid, std::uint32_t faceId);
  // The edges of several curves as one, each named prefix + its name.
  static Curve joined(std::span<const Curve> parts, std::span<const std::string> prefixes);
  // Where two operands meet. Each edge is named "intersection(a|b)" after the
  // faces it lies on, a plane being called "plane".
  static Curve intersection(const SectionOperand& a, const SectionOperand& b);

  Curve(const Curve&);
  Curve(Curve&&) noexcept;
  Curve& operator=(const Curve&);
  Curve& operator=(Curve&&) noexcept;
  ~Curve();

  // The edges given alone, with their names.
  Curve only(std::span<const std::uint32_t> edgeIds) const;
  // An edge with every edge reached from it through shared ends; with
  // `tangent`, only through ends that two edges cross without a corner.
  std::vector<std::uint32_t> chainThrough(std::uint32_t edgeId, bool tangent) const;
  // The same among several curves, whose edges also meet where an end of one
  // lies on an end of another: pairs of the rank of a curve and of an edge id
  // in it, ordered by curve then edge.
  static std::vector<std::array<std::uint32_t, 2>> chainAcross(std::span<const Curve> parts, std::size_t part, std::uint32_t edgeId,
                                                               bool tangent);
  // Projected onto a plane or onto a face, along a direction, or along the
  // normal of the plane or face when none is given. Each edge keeps its name;
  // an edge that lands in several pieces gives name#1, name#2 in the order of
  // the pieces along it.
  Curve projectedOnPlane(const Frame& plane, const std::optional<std::array<double, 3>>& direction) const;
  Curve projectedOnFace(const Solid& solid, std::uint32_t faceId, const std::optional<std::array<double, 3>>& direction) const;
  // Moved in its plane by a distance: outwards for a loop when positive, and
  // for an open curve to its right as it is travelled from its start, seen with
  // the normal of the plane pointing at the viewer. Corners stay sharp. Each
  // edge keeps the name of the one it is offset from.
  Curve offset(double distance, const Frame& plane) const;

  // The same curve sharing no edge or vertex with this one, so that nothing done to one changes the other.
  Curve detached() const;
  // The same curve seen where a placement puts it, ids and names unchanged.
  Curve placed(const Placement& placement) const;
  // Written as text with its names and its plane, and read back with the same ids and names.
  std::string toText() const;
  static Curve fromText(const std::string& text);

  std::vector<std::string> edgeNames() const;
  std::vector<std::string> vertexNames() const;
  std::optional<std::uint32_t> edgeByName(std::string_view name) const;
  std::optional<std::uint32_t> vertexByName(std::string_view name) const;
  EdgeGeometry edgeGeometry(std::uint32_t edgeId) const;
  std::vector<CurvatureSample> edgeCurvature(std::uint32_t edgeId, std::size_t samples) const;
  // The poles of an edge that is a B-spline or a Bezier curve, and its points at its knots inside
  // the edge, which for a spline through points are the points it was made through; both empty
  // for any other edge.
  struct SplinePoints {
    std::vector<std::array<double, 3>> poles;
    std::vector<std::array<double, 3>> knots;
  };
  SplinePoints edgeSplinePoints(std::uint32_t edgeId) const;
  std::array<double, 3> vertexPoint(std::uint32_t vertexId) const;
  // The sum of the lengths of the edges.
  double length() const;
  // One chain whose two ends meet.
  bool closed() const;
  // One chain, open or closed, without a branch: what can be swept along.
  bool chained() const;
  // The ends of an open chain, the start being that of its first edge when
  // that edge is at an end of the chain.
  std::optional<std::array<std::array<double, 3>, 2>> ends() const;
  // The plane the curve lies in: the one it was built on, or the one its
  // points define, whose normal is then taken with its first component that is
  // not null, among z, y and x, positive. Empty for a curve that is not planar
  // and for one that is a straight line.
  std::optional<Frame> plane() const;
  // Whether the curve lies in a plane given.
  bool liesIn(const Frame& plane) const;
  // The lowest and highest corners of the box around the curve.
  std::array<std::array<double, 3>, 2> bounds() const;

  struct Place {
    std::array<double, 3> point{};
    std::array<double, 3> tangent{};
    // The direction the curve bends towards; null where it is straight.
    std::array<double, 3> normal{};
    // The inverse of the radius of curvature; 0 where it is straight.
    double curvature = 0.0;
  };
  // At a length along an edge from its start.
  Place edgePlaceAt(std::uint32_t edgeId, double arcLength) const;
  // At a length along the whole curve, which must be one chain, from its
  // start; the tangent points the way the chain is travelled.
  Place placeAlong(double arcLength) const;
  // At a fraction, from 0 to 1, of the parameter range of an edge.
  Place edgePlaceAtParameter(std::uint32_t edgeId, double fraction) const;
  struct Nearest {
    std::uint32_t edge = 0;
    double arcLength = 0.0;
    std::array<double, 3> point{};
    double distance = 0.0;
  };
  Nearest nearestTo(const std::array<double, 3>& point) const;
  // The points where this curve meets another, a plane or a face of a solid,
  // in the order they are met along this curve.
  std::vector<std::array<double, 3>> meetingPoints(const Curve& other) const;
  std::vector<std::array<double, 3>> meetingPoints(const Frame& plane) const;
  std::vector<std::array<double, 3>> meetingPoints(const Solid& solid, std::uint32_t faceId) const;

  Polyline polyline(double linearDeflection) const;

  // For the kernel itself: callers cannot see into it.
  struct Impl;
  const Impl& impl() const { return *impl_; }

 private:
  explicit Curve(std::shared_ptr<const Impl> impl);
  std::shared_ptr<const Impl> impl_;

  friend class Solid;
  friend Distance measureDistance(const Pick& a, const Pick& b);
};

}  // namespace kernel
