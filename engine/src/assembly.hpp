// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

// What an assembly means: the tree of occurrences its components make,
// references to their geometry, measurements across them, and its constraints.
// A document stores the components and constraints as JSON, in the form
// "Assemblies" of protocol/README.md gives; everything here reads that form.
// Private to the engine.

#include <chrono>
#include <cstdint>
#include <map>
#include <memory>
#include <optional>
#include <set>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

#include "model/document.hpp"

namespace model::assembly {

using kernel::Placement;
using Vec3 = std::array<double, 3>;

// Why a reference designates nothing for now, without being lost: its
// component is suppressed, or the part of its component is not loaded.
struct Inactive : std::runtime_error {
  using std::runtime_error::runtime_error;
};

// A part opened minimally loaded, whose exact geometry settling an assembly does not build.
struct MinimallyLoaded : Inactive {
  using Inactive::Inactive;
};

// The parts a session holds, by identity: what a component is resolved against.
class Parts {
 public:
  virtual ~Parts() = default;
  // Null when the part is not loaded.
  virtual const Document* find(const std::string& identity) const = 0;
  // The id the session gives its document, 0 when it is not loaded.
  virtual std::uint32_t idOf(const std::string& identity) const = 0;
  virtual std::shared_ptr<const PartView> view(const std::string& identity) const = 0;
  // What the structure, the counts and the reference sets of an assembly read: no geometry, so that a
  // lightweight part stays so (`Document::outline`).
  virtual std::shared_ptr<const PartView> outline(const std::string& identity) const { return view(identity); }
  // Changes with every change of the part.
  virtual std::uint64_t revision(const std::string& identity) const = 0;
  // Where the file of a part not loaded was last known to be, `{file, box}`, null when nothing is known.
  virtual Json placeholder(const std::string& /*identity*/) const { return {}; }
  // The part a deformed component shows: a copy of the part `identity` with these values for its expressions,
  // found by the identity returned. On failure the part itself, with why. Copies are shared by every component
  // that gives the same values, and made again when the part changes; the part itself never changes.
  virtual std::pair<std::string, std::string> deformed(const std::string& identity, const std::vector<std::pair<std::string, double>>& /*values*/) const {
    return {identity, ""};
  }
};

// Deformable components: see "Deformable components" in the protocol. A component stores `deform`,
// [{name, formula}], each formula worked out with the expressions of `holder`, the part that holds it.
std::pair<std::string, std::string> deformedPart(const Json& component, const Document& holder, const Parts& parts);
// What a `deform` request gives, as a component stores it, checked against the part and the holder: null clears.
Json deformationFor(const Json& requested, const Document* part, const Document& holder);

// {origin, x, y, z}, with `normal` accepted for z and z left out for x cross
// y; or {matrix: 16 numbers, column by column}. Refused unless it is rigid.
Placement placementFrom(const Json& source);
Json placementToJson(const Placement& placement);
// Sixteen numbers, column by column.
Json matrixOf(const Placement& placement);
// What is placed by `inner`, then by `outer`.
Placement compose(const Placement& outer, const Placement& inner);
Placement inverse(const Placement& placement);
Vec3 placePoint(const Placement& placement, const Vec3& point);
Vec3 placeDirection(const Placement& placement, const Vec3& direction);

// A part seen through a chain of components. Components that are suppressed or
// whose part is not loaded make no occurrence, nor does anything below them.
struct Occurrence {
  // Component ids from the assembly down; empty for the assembly itself.
  std::vector<std::uint32_t> path;
  std::string part;
  const Document* document = nullptr;
  // In the coordinates of the assembly.
  Placement placement;
  bool visible = true;
  // "entire", "model" or "empty": the narrowest along the path.
  std::string referenceSet = "entire";
  // The set the component of this occurrence shows when its part defines it: which of
  // its bodies, features and, for a subassembly, components are seen. Null otherwise.
  Json set;
  // Ids of the assembly for the faces, edges and vertices of this occurrence
  // run from base + 1 to base + count.
  std::array<std::uint32_t, 3> base{};
  std::array<std::uint32_t, 3> counts{};
  // Bodies of its part that a promoted body of an assembly above stands for: not shown here.
  std::set<std::string> promoted;
};

std::vector<Occurrence> walk(const Json& assembly, const Document& root, const Parts& parts);
// The occurrences drawn of `root`, each `{part, matrix, bodies}` as `describe` gives them.
Json drawnOccurrences(const Document& root, const Parts& parts);

Json emptyAssembly();
// Throws unless the components and constraints a file holds have the form the
// rest of this header reads: checked once, when a document is opened.
void check(const Json& assembly);
// What a component is called in a message.
std::string componentLabel(const Json& component);
// The display override of a component: `color` [r, g, b] from 0 to 1, `translucency` above 0 up to 100.
bool componentColorValid(const Json& color);
bool componentTranslucencyValid(const Json& translucency);
bool componentFontValid(const Json& font);
bool componentWidthValid(const Json& width);
bool componentVisualMaterialValid(const Json& record);
/** Whether `key` is one of the display override of a component: color, translucency, font, width, visualMaterial (a record). */
bool displayOverrideKey(const std::string& key);
bool changesDisplayOverride(const Json& params);
/** Sets or takes away (null, or the default) each display override `params` names; a refused value changes nothing. */
void applyDisplayOverride(Json& component, const Json& params);
// The colour and translucency of faces of one occurrence, by face name of its part: `faceDisplay`.
bool faceDisplayValid(const Json& faces);
/** Sets or takes away the colour and translucency `params` gives to each face it names in `faces`. */
void applyFaceDisplay(Json& holder, const Json& params);
// The component of that id among those the assembly holds directly. Throws when there is none.
Json& componentIn(Json& assembly, std::uint32_t id);

/// Forgets the visibility and display overrides of occurrences that start at a component the assembly no longer holds, or at one of `replaced`:
/// the component keeps its id when it shows another part, and its old paths would land on unrelated components.
void dropOverrides(Json& assembly, const std::set<std::uint32_t>& replaced);
Json& constraintIn(Json& assembly, std::uint32_t id);
// Whether a part holds another, directly or through its own components.
bool reaches(const Document& from, const std::string& identity, const Parts& parts);
// How deep the tree of components under a document goes; 0 for a part without components.
int height(const Document& document, const Parts& parts);
// Every part reachable from a document through components, itself included, loaded or not.
std::set<std::string> partsUnder(const Document& root, const Parts& parts);

// The tree of components with what a solve last said, for display.
Json describe(const Document& root, const Parts& parts, const Json& status);

// A reference to geometry of an occurrence in its persistent form:
// {"occurrence": path, "ref": reference by name}. Accepts the forms the
// protocol lists. Throws, in plain words, when it designates nothing.
Json persistentReference(const Json& assembly, const Document& root, const Parts& parts, const Json& reference);

// "distance", "angle" or "body" across occurrences, in the coordinates of the assembly.
Json measure(const std::string& what, const Document& root, const Parts& parts, const Json& params);

// The value of a measured expression whose terms read bodies of components
// (`Document::measuresComponents`): the sum of each term's `key`.
double measuredSum(const Document& root, const Parts& parts, const Json& measure);

// Simple Interference between two components ("pair") or Assembly Clearance
// over all of them. The solids in common, when asked for, are appended to `bodies`.
Json clearance(const Document& root, const Parts& parts, const Json& params, bool pair, std::vector<Body>& bodies);

struct SolveRequest {
  // Whether to work out freedoms and redundancy.
  bool analyse = true;
  double seconds = 2.0;
  // How readily a component moves, by id; 1 when not listed.
  std::map<std::uint32_t, double> weights;
  // When set, only these components may move.
  std::optional<std::set<std::uint32_t>> only;
  // When set, the solve stops then, whatever `seconds` says: several solves of one call share it.
  std::optional<std::chrono::steady_clock::time_point> deadline;
  // Whether to tell the constraints at odds from those only not reached when the solve fails.
  bool classify = true;
};

// Solves the constraints of an assembly from the positions its components
// have, writes the positions found into it, and returns the status of every
// constraint and component.
Json solve(Json& assembly, const Document& root, const Parts& parts, const SolveRequest& request);

// A constraint as it is stored: references made persistent, the sense of its
// directions read from where the components are when it is not given. Throws
// when the constraint cannot be made of what it refers to.
Json prepareConstraint(const Json& assembly, const Document& root, const Parts& parts, Json constraint);

// Where a motion takes something placed: see "component.move" in the protocol.
Placement moved(const Json& assembly, const Document& root, const Parts& parts, const Json& motion, const Placement& from);
// The rigid step a motion makes, which `moved` applies to where something is.
// `share` (0 to 1) scales the motion's own parameter: its angle or its distance.
Placement motionStep(const Json& assembly, const Document& root, const Parts& parts, const Json& motion, double share = 1.0);
// The part `share` (0 to 1) of a step, along the screw it describes.
Placement partOfStep(const Placement& step, double share);
// The components of the first level, not among `moving`, whose bodies share a volume with those of
// a component of `moving` where `assembly` puts them. Touching is no collision.
// Only pairs with one side in `moving` are looked at, all within `until`: a pair not settled by then is
// listed in `unchecked` (by the component that does not move) and counts as a collision for the caller.
struct Collisions {
  std::set<std::uint32_t> hit;
  std::set<std::uint32_t> unchecked;
};
Collisions collisions(const Json& assembly, const Document& root, const Parts& parts, const std::set<std::uint32_t>& moving,
                      std::chrono::steady_clock::time_point until);

// What a WAVE link copies, worked out from the assembly it was made in: see
// "WAVE links" in the protocol. `params` are those of the `waveLink` feature,
// `self` the identity of the part that holds it.
struct LinkOutcome {
  // "upToDate", "notLoaded" or "broken".
  std::string state = "upToDate";
  std::string message;
  Json geometry;
};
LinkOutcome linkGeometry(const Json& params, const std::string& self, const Parts& parts);
// What the geometry of a link follows: the same text, the same geometry.
std::string linkKey(const Json& params, const std::string& self, const Parts& parts);
// Why a constraint cannot hold on this geometry of an occurrence of `root`: a position dependent link of its
// part, made in `root` or in an assembly above it, copied it from outside the component, or it is placed on
// such a copy. It then stays with its source wherever the component goes, and a solve would chase it without
// end. Empty when the constraint can use it.
std::string followsItsSource(const Occurrence& occurrence, const Json& ref, const Document& root, const Parts& parts);
// The parts a part takes geometry from through its links.
std::set<std::string> linkSources(const Document& document);

// Places the instances of the component patterns of an assembly where their
// layout puts them, adding and removing instances as the count changes.
// Returns, by pattern id, why a pattern could not be followed.
Json applyPatterns(Json& assembly, const Document& root, const Parts& parts);
// Whether a component is placed by a pattern rather than by constraints.
bool patterned(const Json& component);
// Whether a component is a copy made by a mirror (`layout` mirror) rather than an instance of a pattern.
bool mirrorCopy(const Json& assembly, const Json& component);
// Why a copy is refused an action, worded for what made it: `mirror` or `pattern` says what to do instead.
std::string copyRefusal(const Json& assembly, const Json& component, const std::string& mirror, const std::string& pattern);
// What a pattern repeats when another pattern or a mirror carries it whole: its seed, or what it repeats
// itself, and every instance it makes. A mirror (`layout` mirror) counts its copies alone.
std::vector<std::uint32_t> patternMembers(const Json& assembly, std::uint32_t pattern);
// Where the image of a component placed at `placed` goes in the plane through `origin` square to `normal`,
// its part first reflected in the plane `local` ({point, normal}, in the coordinates of the part).
Placement mirroredPlacement(const Placement& placed, const Json& local, const Vec3& origin, const Vec3& normal);

struct Removed {
  std::set<std::uint32_t> components;
  // Instances kept as ordinary components, where they were.
  std::set<std::uint32_t> kept;
  std::set<std::uint32_t> patterns;
};
// Takes away components and patterns, and with them what repeats them: a pattern whose seed goes (one without
// `of`) or that carries a pattern that goes, the sources of a mirror that go (the mirror with its last one).
// The instances of each pattern that goes go too, unless `keepInstances`: kept, they are ordinary components,
// and what repeats one of them stays. Constraints are left to the caller.
Removed removePatterns(Json& assembly, std::set<std::uint32_t> components, std::set<std::uint32_t> patterns, bool keepInstances);

// Where an explosion draws each occurrence and its tracelines; the assembly is unchanged.
Json explosionState(const Json& assembly, const Document& root, const Parts& parts, std::uint32_t explosion);
// The offsets an explosion gives components when it spreads them by a distance.
Json autoExplode(const Json& assembly, const Document& root, const Parts& parts, const Json& params);

// Arrangements: see "Arrangements" in the protocol. An assembly without any has
// "Arrangement 1", active and default; `ensureArrangements` writes it in.
void ensureArrangements(Json& assembly);
std::uint32_t activeArrangement(const Json& assembly);
std::uint32_t defaultArrangement(const Json& assembly);
bool hasArrangement(const Json& assembly, std::uint32_t id);
// As `assembly.state` lists them.
Json arrangementsOf(const Json& assembly);
// The arrangement of its part a component shows: its Used Arrangement, or the default of the part.
std::uint32_t usedArrangement(const Json& component, const Document* part);
// The assembly as an arrangement places it: the same json for the active one,
// otherwise a copy made in `holder`.
const Json& arranged(const Json& assembly, std::uint32_t id, Json& holder);
// Makes another arrangement active; nothing is solved.
void useArrangement(Json& assembly, std::uint32_t id);
// Individually Positioned (a component) or Arrangement Specific (a constraint), or shared again.
void setPerArrangement(Json& entry, const Json& assembly, bool component, bool on);
std::vector<std::uint32_t> individuallyPositioned(const Json& assembly);
// arrangement.create, .rename, .setDefault, .remove on the json of an assembly.
Json changeArrangements(Json& assembly, const std::string& method, const Json& params);

// Reference sets: see "Reference sets" in the protocol. A component stores
// "model", "entire", "empty" or the id of a set of its part.
Json namedSet(const Document* part, const Json& stored);
// Model as its part has edited it, named Model, with `bodiesOut` and `componentsOut`; null while it holds everything.
Json modelSet(const Document* part);
// The set an occurrence filters by: Model as edited, or a set of the part; null for what holds everything or nothing.
Json shownSet(const Document* part, const Json& stored);
// Whether a set from `shownSet` holds a member of `kind` ("bodies" or "components"); null holds everything.
bool setHolds(const Json& set, const char* kind, const Json& member);
// "model", "entire" or "empty": what a stored set gives besides its members; a named set is "entire".
std::string referenceSetKind(const Document* part, const Json& stored);
// The name a stored set is shown by.
Json referenceSetLabel(const Document* part, const Json& stored);
// What a request names, as a component stores it; "maintain" keeps `current`.
Json referenceSetFor(const Json& requested, const Document* part, const Json& current);
// The set a component of `from` shows once its part is `to`: the set of the same name, or Model.
Json referenceSetAcross(const Document* from, const Document* to, const Json& stored);
// referenceSet.create, .update, .remove, .setCurrent on the json of the part that holds the sets.
Json changeReferenceSets(Json& assembly, const std::string& method, const Json& params, const Document& part);
// Puts the components `after` has and `before` had not into the sets that add components automatically.
void joinNewComponents(const Json& before, Json& after);
bool showsBody(const Occurrence& occurrence, const Body& body);
// Whether the reference set of an occurrence shows a body of its part, promoted or not.
bool setShowsBody(const Occurrence& occurrence, const std::string& body);
// The path of the occurrence a body shown by `occurrence` stands for: its own, or for a promoted body the
// component it copies.
std::vector<std::uint32_t> standsFor(const Occurrence& occurrence, const Body& body);
// Whether a feature is a promoted body: a body link of an assembly made from one of its components, shown in place of it.
bool promotion(const Feature& feature);
// The names of the bodies a promotion copies from the part `view` shows, in the order it copies them.
std::vector<std::string> promotedNames(const Json& link, const PartView& view);
bool showsFeature(const Occurrence& occurrence, std::uint32_t feature);
bool showsComponent(const Occurrence& occurrence, std::uint32_t component);
// The feature a reference to a datum, point or curve designates.
std::optional<std::uint32_t> featureOf(const Json& ref);

}  // namespace model::assembly
