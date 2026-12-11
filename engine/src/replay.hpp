// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

// The replay of a history of features, shared by the document and by the
// functions that build each kind of feature. Private to the engine.

#include <cstdint>
#include <functional>
#include <map>
#include <optional>
#include <set>
#include <string>
#include <vector>

#include "model/document.hpp"
#include "model/expressions.hpp"

namespace model::replay {

struct SolvedSketch {
  kernel::Frame frame;
  sketch::Sketch sketch;
  // The body whose face the sketch is drawn on, if it is drawn on one.
  std::string body;
};

// What a feature added to or removed from a body, kept apart from the result
// so that the feature can be repeated elsewhere.
struct ToolEntry {
  kernel::Solid tool;
  // "none", "unite", "subtract" or "intersect".
  std::string boolean;
  // The body it was applied to, or with "none" the body it made.
  std::string target;
  // A hole opened at a face, as it is when its start lies in the material: without what clears or
  // chamfers its mouth. `behind` is a probe on the other side of the start, to tell the two.
  std::optional<kernel::Solid> bare = std::nullopt;
  std::optional<kernel::Solid> behind = std::nullopt;
};

// The state of a replay in progress. A new field that holds shapes is detached by `detached` in features.cpp,
// or a resumed preview shares it with the state it resumes from.
struct State {
  std::vector<Body> bodies;
  std::map<std::uint32_t, SolvedSketch> sketches;
  std::map<std::uint32_t, kernel::Frame> planes;
  std::map<std::uint32_t, kernel::Axis> axes;
  std::map<std::uint32_t, kernel::Frame> systems;
  std::map<std::uint32_t, std::array<double, 3>> points;
  std::map<std::uint32_t, kernel::Curve> curves;
  std::map<std::uint32_t, std::vector<ToolEntry>> tools;
  // Bodies linked from components only to cut the assembly's own: never bodies of the part, so that a cut rolled
  // back, suppressed or failed leaves nothing beside the component they copy.
  std::vector<Body> cutTools;
  // Bodies of promotions and cut tools whose component is suppressed or not shown: an assembly cut passes over them.
  std::set<std::string> inactive;
  // The feature whose tool bodies are wanted for display, and those of them
  // that `tools` does not hold because the feature cannot be repeated: what
  // a trim removes.
  std::uint32_t toolsOf = 0;
  std::vector<kernel::Solid> shown;
  // The symbolic threads, each with the names of the faces that carry it: see "Threads" in the protocol.
  std::vector<Json> threads;
  // The axes the Hole features drilled along, carried by their walls as threads are.
  std::vector<Json> drills;
  // By the name of the sheet metal body: its thickness and the features that built it.
  std::map<std::string, Json> sheetMetal;
  // The history being replayed: what a feature that rebuilds another reads its parameters from.
  const std::vector<Feature>* features = nullptr;
  // How many embedded objects are being evaluated, one inside the other: see `defineEmbedded`.
  std::uint32_t nesting = 0;
};

// Replays the features in order: up to but excluding stopBefore, or up to and
// including stopAfter (0: no such limit). Each feature replayed gets its error
// and info; the others are cleared.
State run(std::vector<Feature>& features, const Expressions& expressions, std::uint32_t stopBefore = 0,
          std::uint32_t stopAfter = 0, std::uint32_t toolsOf = 0);

// The state a replay reached just before the feature at `index`, or after the last one when `index` is their number.
struct Resumption {
  std::size_t index = 0;
  State state;
};

// As `run`, starting from `resume` when given instead of from the first feature: the features
// before its index must be those it was taken from, under the same expressions and limits, and
// keep the error and info that replay gave them. `keep`, when given, receives the state reached
// just before the feature at its index.
State run(std::vector<Feature>& features, const Expressions& expressions, std::uint32_t stopBefore, std::uint32_t stopAfter,
          std::uint32_t toolsOf, const Resumption* resume, Resumption* keep);

// The ids of the edges of curves, and those of their vertices, start after
// this: far above any id of a body, so that one number says which is meant.
constexpr std::uint32_t wireBase = 1U << 30U;

// What a feature is entered against: the bodies and curves it will be applied
// to, and the work coordinate system of the document at that moment.
struct Entering {
  const std::vector<Body>& bodies;
  const std::map<std::uint32_t, kernel::Curve>& curves;
  kernel::Frame wcs;
};

// Replaces references made by id with persistent names, and coordinates given
// relative to the work coordinate system with the frame it has now.
void normalise(const std::string& type, Json& params, const Entering& where);

// The density of each body a centroid point weighs, as `bodies` have them: a body not there keeps the one held.
Json centroidDensities(const Json& params, const std::vector<Body>& bodies);

// Gives every point of a hole that has no name of its own a key that stays
// its own through later changes of the list, and notes which sketch has its
// points named plainly. `previous` is what the feature held before, if it existed.
void keyPoints(const std::string& type, Json& params, const Json* previous, const std::vector<Feature>& features);

// What a reference to a point ("point"), to an axis or a direction ("axis") or
// to a plane ("plane") comes to in the part as it is: for a dialog, without a feature.
Json evaluate(const std::string& what, const Json& reference, State& state, const Expressions& expressions);

// The outward normal of a face at the point of it nearest `at`, or at the middle of its parameters;
// with a null `face`, of the face of any body nearest `at`. `{point, normal}`.
Json normalAt(const Json& face, const std::optional<std::array<double, 3>>& at, State& state, const Expressions& expressions);

// The sheet metal preferences: those stored in the part over the engine's defaults.
Json sheetMetalPreferences(const Json& stored);

Json frameToJson(const kernel::Frame& frame);

// The persistent form of a plane reference and its frame.
Json resolvePlane(Json plane, State& state, const Expressions& expressions, const kernel::Frame& wcs);
// Sketch Project Curve: the lines, circles and arcs `params.objects` project to on the sketch plane
// `params.plane`, each with the reference of the one edge it comes from; what cannot be projected is
// listed in `refused` with the reason.
Json projectCurves(const Json& params, State& state, const Expressions& expressions, const kernel::Frame& wcs);

// The frame a request gives the work coordinate system, the current one being
// what an offset starts from.
kernel::Frame resolveWcs(const Json& params, State& state, const Expressions& expressions, const kernel::Frame& current);

// The points, curves and datums of a replay, taken out of its state.
Reference referenceOf(State& state, const std::vector<Feature>& features);

// The features that make the names a solid split out of an import of several keeps (`names` of
// `importedBody`): those names start with the id of the import, not of the feature making them now.
struct NameOwners {
  std::map<std::string, std::uint32_t> bodies;
  // By the id the faces are named after: the rank after which each piece's faces start, and its feature.
  std::map<std::uint32_t, std::vector<std::pair<std::size_t, std::uint32_t>>> faces;
  std::optional<std::uint32_t> ownerOfFace(std::uint32_t named, std::size_t rank) const;
};
NameOwners nameOwners(const std::vector<Feature>& features);

// The features a feature refers to, read from its parameters.
std::set<std::uint32_t> dependencies(const Feature& feature, const NameOwners& owners = {});

// Visits every formula of the parameters of a feature: the strings given where
// a number is expected.
void forEachFormula(Json& params, const std::function<void(std::string&)>& visit);

// Visits every numeric parameter of a feature, a number or a formula given
// where a number is expected, with its path in the parameters: keys and
// array indices joined by dots ("end.value", "sets.0.radius"). Points and
// directions are left out, and so are the dimensions of a sketch.
void forEachParameter(const Json& params, const std::function<void(const std::string&, const Json&)>& visit);

// "angle", "none" or "length": what the parameter of a feature of this type at
// a path measures. A parameter the tables do not know is a plain number.
std::string parameterUnit(const std::string& type, const Json& params, const std::string& path);

// The regions enclosed by the curves of a sketch, or by those listed.
Json regionsOf(const Json& params, State& state);

// What a measurement designates: an entity of a body or of a curve, by
// document-wide id or by name; a point, a curve or a datum feature; a fixed
// datum; or {type: "point", at}. The pick points into the state.
// With `anyPiece`, a face cut in pieces is designated by one of them.
kernel::Pick pickOf(const Json& entity, State& state, const Expressions& expressions, bool anyPiece = false);

struct Located {
  const Body* body = nullptr;
  std::uint32_t id = 0;
};

// The body an entity given by document-wide id belongs to and its id there.
Located locate(const std::vector<Body>& bodies, kernel::EntityKind kind, std::uint32_t documentId);

Body* findBody(std::vector<Body>& bodies, const std::string& name);

}  // namespace model::replay
