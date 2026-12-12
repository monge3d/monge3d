// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

// What the translation units that build features share: vectors, the reading
// of parameters and the resolution of references. Private to the engine.

#include <array>
#include <cmath>
#include <list>
#include <map>
#include <numbers>
#include <optional>
#include <set>
#include <stdexcept>
#include <string>
#include <vector>

#include "replay.hpp"

namespace model::replay {

constexpr double degree = std::numbers::pi / 180.0;

using Vec = std::array<double, 3>;

inline Vec scaled(const Vec& v, double factor) { return {v[0] * factor, v[1] * factor, v[2] * factor}; }
inline Vec plus(const Vec& a, const Vec& b) { return {a[0] + b[0], a[1] + b[1], a[2] + b[2]}; }
inline Vec minus(const Vec& a, const Vec& b) { return {a[0] - b[0], a[1] - b[1], a[2] - b[2]}; }
inline double dot(const Vec& a, const Vec& b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
inline Vec cross(const Vec& a, const Vec& b) {
  return {a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]};
}
inline double length(const Vec& v) { return std::sqrt(dot(v, v)); }

inline Vec unit(const Vec& v, const char* what) {
  const double size = length(v);
  if (size < 1e-12) {
    throw std::invalid_argument(std::string(what) + " has no direction");
  }
  return scaled(v, 1.0 / size);
}

// A vector turned about a unit axis by an angle in degrees, counter-clockwise seen against the axis.
inline Vec turned(const Vec& v, const Vec& axis, double angle) {
  const double c = std::cos(angle * degree);
  const double s = std::sin(angle * degree);
  return plus(plus(scaled(v, c), scaled(cross(axis, v), s)), scaled(axis, dot(axis, v) * (1.0 - c)));
}

// The point of a frame at coordinates along its x axis, its y axis and its normal.
inline Vec placed(const kernel::Frame& frame, const Vec& at) {
  return plus(frame.origin, plus(scaled(frame.x, at[0]), plus(scaled(frame.y, at[1]), scaled(frame.normal, at[2]))));
}

// A vector made perpendicular to a unit direction, and of unit length.
inline Vec squared(const Vec& v, const Vec& against, const char* what) {
  const Vec across = minus(v, scaled(against, dot(v, against)));
  if (length(across) < 1e-9) {
    throw std::runtime_error(std::string(what) + " are parallel: they give one direction where two are needed");
  }
  return scaled(across, 1.0 / length(across));
}

const std::set<std::string>& scalarKeys();
const std::set<std::string>& vectorKeys();

kernel::Frame datumFrame(const std::string& name);
// One of the three planes of a coordinate system, with the axes the fixed
// datum planes have in the absolute one.
kernel::Frame systemPlane(const kernel::Frame& system, const std::string& name);
kernel::Frame frameFromJson(const Json& source);
Vec lifted(const kernel::Frame& frame, double x, double y);
// A point common to two planes that are not parallel.
Vec onBoth(const kernel::Frame& a, const kernel::Frame& b);
Json axisToJson(const kernel::Axis& axis);
std::string bodyNameOf(const Json& value);

struct EntityOn {
  Body* body = nullptr;
  std::uint32_t id = 0;
};

// The faces a reference designates on one body: the face of that name, or the pieces it is in.
struct FacesOn {
  Body* body = nullptr;
  std::vector<std::uint32_t> ids;
};

// A curve a feature refers to, with what the names of its edges are prefixed
// by in the names of what is derived from them, and the number that stands for
// it where a loop is identified by a number.
struct Wire {
  kernel::Curve curve;
  std::string prefix;
  std::uint32_t entity = 0;
};

// One of the points a feature is repeated at, with what tells it apart in
// the names of what is made there.
struct Spot {
  std::string key;
  Vec at{};
  // The sketch it is a point of, or 0.
  std::uint32_t sketch = 0;
  // The outward normal of the face the point was placed on, at its foot there.
  std::optional<Vec> outward;
};

// A place along a curve: {"type": "arcLength" | "percent" | "parameter", "value"}.
struct Along {
  std::uint32_t edge = 0;
  kernel::Curve::Place place;
};

// What reads the parameters of the feature being applied: it evaluates the
// formulas, records each value read in the info of the feature, and resolves
// references against the state of the replay.
struct Context {
  Feature& feature;
  State& state;
  const Expressions& expressions;
  // Points of everything the feature referred to: what a datum is drawn around.
  std::vector<Vec> touched = {};

  std::string tag() const { return std::to_string(feature.id); }

  double value(const Json& source, const std::string& label);
  double num(const Json& holder, const char* key, const std::string& prefix = "");
  double numOr(const Json& holder, const char* key, double fallback, const std::string& prefix = "");
  Vec vec(const Json& source, const std::string& label);

  // An entity of a body, by name. Without a body in the reference, the one
  // body that has an entity of that name.
  // A face that was cut in pieces is refused here, naming the pieces: use
  // `faces` where several will do and `surface` where only the surface matters.
  EntityOn entity(const Json& ref, kernel::EntityKind kind, const std::string& what);
  FacesOn faces(const Json& ref, const std::string& what);
  // One face standing for the surface the pieces of a face share: the piece
  // nearest to a point when one is given.
  EntityOn surface(const Json& ref, const std::string& what, const std::optional<Vec>& near = std::nullopt);
  const SolvedSketch& sketchOf(std::uint32_t id) const;
  const kernel::Curve& curveOf(std::uint32_t id, const std::string& what) const;

  kernel::Frame plane(const Json& ref, const std::string& what);
  kernel::Axis axis(const Json& ref, const std::string& what);
  Vec point(const Json& ref, const std::string& label);
  // A point given with the face it was placed on, {"type": "point", "at", "face"}: its foot on that face
  // as the face now is, so that it follows the face; refused once the face no longer reaches it.
  kernel::Solid::NearestFace placedOnFace(const Json& ref, const std::string& label);
  // A curve feature, one of its edges, an edge of a body, a curve of a sketch or a whole sketch.
  Wire wire(const Json& ref, const std::string& what);
  // A list of points: point references and rules of points, resolved now.
  std::vector<Spot> spots(const Json& refs, const std::string& param);
  // One reference or a list of them, as one curve.
  Wire wires(const Json& refs, const std::string& what);
  // Whether a reference designates a curve rather than a point, a plane or a datum.
  bool designatesCurve(const Json& ref) const;
  // The place a `location` designates on a curve that is one edge; half-way without one.
  Along along(const Wire& wire, const Json& params, const std::string& what);
};

// An embedded object, {"type": "embedded", "kind", "params"}: a point, a datum axis, plane or
// coordinate system built in place inside the reference of another feature, with the parameters a
// feature of that kind would have. `defineEmbedded` applies it into the state of the replay under an
// id of its own, which `withEmbedded` hands to `resolve` and then removes. The definition is applied
// again at each replay, so it follows what it refers to; its own references may be embedded objects.
// `role` is "point", "axis" or "plane": what the reference must give.
std::uint32_t defineEmbedded(Context& ctx, const Json& ref, const std::string& role, const std::string& what);
void dropEmbedded(State& state, std::uint32_t id);
bool isEmbedded(const Json& ref);

template <typename Resolve>
auto withEmbedded(Context& ctx, const Json& ref, const std::string& role, const std::string& what, Resolve resolve) {
  const std::uint32_t id = defineEmbedded(ctx, ref, role, what);
  Json standIn = {{"type", "feature"}, {"id", id}};
  for (const char* key : {"axis", "plane", "reverse"}) {
    if (ref.contains(key)) {
      standIn[key] = ref[key];
    }
  }
  try {
    auto resolved = resolve(standIn);
    dropEmbedded(ctx.state, id);
    return resolved;
  } catch (...) {
    dropEmbedded(ctx.state, id);
    throw;
  }
}

// Whether a reference designates a plane rather than a line: a planar face, a
// datum plane, or a plane of a coordinate system.
bool designatesPlane(Context& ctx, const Json& ref, const std::string& what);

// What a datum is drawn around, in its own coordinates: the box around the
// points the feature touched, or nothing when they do not spread out.
void recordPlaneExtent(Context& ctx, const kernel::Frame& frame);
void recordAxisExtent(Context& ctx, const kernel::Axis& axis);

// The body a feature works on: the one it names, the only body of the part, or
// the one body in which every entity it refers to exists.
Body& bodyFor(Context& ctx, const Json& params, kernel::EntityKind kind, const std::vector<std::string>& names);
// The names a list of faces or of edges holds, its rules resolved against the bodies as they are.
std::vector<std::string> namesIn(Context& ctx, const Json& list, kernel::EntityKind kind, const std::string& param);
// The faces a name designates in a solid: the face of that name; the pieces
// that face was cut into; or, for the name of a piece that no face has any
// more, the whole face when it is whole again, else the pieces that still
// have every neighbour the name lists and the body still has.
std::vector<std::uint32_t> facesDesignated(const kernel::Solid& solid, const std::string& name);
// The ids, in a solid, of entities given by name; `lost` says what one of them was if it is gone.
std::vector<std::uint32_t> entityIds(const kernel::Solid& solid, kernel::EntityKind kind, const std::vector<std::string>& names,
                                     const char* lost);
// Applies the tools of a feature with its `boolean` and `target`: see "Boolean
// and target" in the protocol. `fallback` is the boolean of a feature that names none.
void combineTools(Context& ctx, std::vector<kernel::Solid> tools, const Json& params, const std::string& fallback,
                  const std::string& hint = "");

// What a sweep is given to sweep: a profile, the body its sketch is drawn on,
// how far it reaches from the origin of its frame, and the curves in space it
// takes edges from, which the profile points into.
struct SweptSection {
  kernel::Profile profile;
  std::string body;
  double radius = 0.0;
  std::list<kernel::Curve> curves;
  // The curves in space of each other plane parallel to the profile's, when asked for.
  std::vector<kernel::Profile> levels;
};
// The section a feature names by `sketch`, `curves`, `regions`, `offset` and `section`.
// `across`, given by an extrusion, is its direction when given as a vector: a
// section of curves in space on one straight line spans its plane with it.
// `byPlane` takes curves lying in planes parallel to the sketch into `levels`.
SweptSection sectionOf(Context& ctx, const Json& params, const std::optional<Vec>* across = nullptr, bool byPlane = false);

void applyBoss(Context& ctx);
void applyPocket(Context& ctx);
void applyPad(Context& ctx);
void applySlot(Context& ctx);
void applyGroove(Context& ctx);
void applyThread(Context& ctx);
// The symbolic thread data `spec` gives for faces of one cylinder of `solid`, as a body's `threads` holds it;
// `spec` holds the parameters of a thread feature as numbers, its start face as `startPoint`. An `annotation`
// builds nothing: its length may run past the faces.
Json threadRecord(const kernel::Solid& solid, const std::vector<std::uint32_t>& faces, const Json& spec, bool annotation);
void applyBoundedPlane(Context& ctx);
void applyThicken(Context& ctx);
void applyRib(Context& ctx);
void applySheetTab(Context& ctx);
void applySheetFlange(Context& ctx);
void applySheetHem(Context& ctx);
void applySheetBreakCorner(Context& ctx);
void applySheetClosedCorner(Context& ctx);
void applySheetContourFlange(Context& ctx);
void applySheetBend(Context& ctx);
void applySheetJog(Context& ctx);
void applySheetUnbend(Context& ctx);
void applySheetRebend(Context& ctx);
void applySheetFlatSolid(Context& ctx);
void applySheetFlatPattern(Context& ctx);
void applySew(Context& ctx);
void applyTrimSheet(Context& ctx);
void applyExtendSheet(Context& ctx);
void applyOffsetSurface(Context& ctx);
void applyVariableOffset(Context& ctx);
void applyVariableOffsetFace(Context& ctx);
void applyNSidedSurface(Context& ctx);
void applyUnsew(Context& ctx);
void applyUntrim(Context& ctx);
void applyTrimAndExtend(Context& ctx);
void applyPatch(Context& ctx);
void applyThroughCurves(Context& ctx);
void applyRuled(Context& ctx);
void applySwept(Context& ctx);
void applyFillSurface(Context& ctx);
void applyBridgeSurface(Context& ctx);
void applyLawExtension(Context& ctx);
void applyGlobalShaping(Context& ctx);
void applyFaceBlend(Context& ctx);
void applyThroughCurveMesh(Context& ctx);
void applyPatchOpenings(Context& ctx);
void applyDeleteFace(Context& ctx);
void applyMoveFace(Context& ctx);
void applyMoveObject(Context& ctx);
void applyExtractBody(Context& ctx);
void applyOffsetRegion(Context& ctx);
void applyResizeBlend(Context& ctx);
void applyResizeHole(Context& ctx);
void applyLinearDimension(Context& ctx);
void applyReplaceFace(Context& ctx);
void applyDatumPlane(Context& ctx);
void applyRasterImage(Context& ctx);
void applyDatumAxis(Context& ctx);
void applyDatumCsys(Context& ctx);
void applyPoint(Context& ctx);
void applyLine(Context& ctx);
void applyArc(Context& ctx);
void applyRectangle(Context& ctx);
void applyPolygon(Context& ctx);
void applyHelix(Context& ctx);
void applyText(Context& ctx);
void applySpline(Context& ctx);
void applyProjectCurve(Context& ctx);
void applyIntersectionCurve(Context& ctx);
void applyOffsetCurve(Context& ctx);
void applyExtractCurve(Context& ctx);
void applyCompositeCurve(Context& ctx);
void applyBridgeCurve(Context& ctx);
void applyWaveLink(Context& ctx);
void applyDeleteBody(Context& ctx);
void applyAssemblyCut(Context& ctx);

}  // namespace model::replay
