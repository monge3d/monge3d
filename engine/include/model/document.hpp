// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

#include <cstdint>
#include <map>
#include <memory>
#include <optional>
#include <set>
#include <span>
#include <string>
#include <vector>

#include <nlohmann/json.hpp>

#include "kernel/curve.hpp"
#include "kernel/solid.hpp"
#include "model/expressions.hpp"
#include "sketch/sketch.hpp"

namespace model {

using Json = nlohmann::json;

// One step of the construction history. Its parameters are kept as JSON, in the
// form they are saved and exchanged in; the kinds of feature and their
// parameters are described in protocol/README.md.
struct Feature {
  std::uint32_t id = 0;
  std::string type;
  Json params = Json::object();
  bool suppressed = false;
  // Why the last recomputation could not apply this feature; empty when it did.
  std::string error;
  // What the recomputation learned about the feature, for display.
  Json info = Json::object();
  // The name its user gave it; empty when it has none.
  std::string name;
  // 1 to 256: the layer the objects it makes are on.
  std::uint32_t layer = 1;
  // What the last recomputation read and keeps for the next one, as an imported file.
  std::shared_ptr<const void> source;
};

// The layers a new feature goes on by its kind, instead of the work layer, while `enabled`.
// The numbers follow the reference modeler's model template; see docs/DECISIONS.md.
struct LayerDefaults {
  bool enabled = true;
  std::uint32_t solid = 1;
  std::uint32_t sketch = 21;
  std::uint32_t curve = 41;
  std::uint32_t datum = 61;
  bool operator==(const LayerDefaults&) const = default;
};

constexpr std::uint32_t layerCount = 256;

// A named set of features and of other groups, shown as one node. A feature, or a
// group, is in one group at most, and no group holds itself however deep.
struct FeatureGroup {
  std::uint32_t id = 0;
  std::string name;
  std::vector<std::uint32_t> features;
  std::vector<std::uint32_t> groups;
};

// One of the solids of a part. Its name is persistent: the id of the feature
// that created it, followed by ":" and what tells it apart when that feature
// created several.
struct Body {
  std::string name;
  std::uint32_t feature = 0;
  kernel::Solid solid;
  // The symbolic threads its faces carry, filled once the history is replayed.
  Json threads = Json::array();
  // What the document holds about the body besides its shape: see "Part data" in the protocol.
  Json attributes = Json::object();
  // The axis each Hole feature drilled along, {faces (its wall), start, end}, filled with the threads:
  // which way a hole was made, which its shape does not tell.
  Json drills = Json::array();
  // The physical material the body takes: its own, else the part's default; empty for none.
  std::string material{};
  // "body" or "part": where `material` comes from.
  std::string materialSource{};
  // In kg/mm3: that of its material when the part knows it, else a density set on the body; 0 when neither gives one.
  double density = 0.0;
  // "material", "body" (a density set on the body) or empty: where `density` comes from.
  std::string densitySource{};  // A mesh of triangles read from a file: drawn, measured and exported, refused by every modeling operation.
  bool facet = false;
  // The fold, in radians, from which an edge of this facet body is drawn.
  double facetAngle = kernel::facetFeatureAngle;
};

// What a part holds besides its bodies: points, curves and datums, each under
// the id of the feature that made it. `notes` keeps, for each of these
// features, its type and what its datum is drawn around.
struct Reference {
  std::map<std::uint32_t, std::array<double, 3>> points;
  std::map<std::uint32_t, kernel::Curve> curves;
  std::map<std::uint32_t, kernel::Frame> planes;
  std::map<std::uint32_t, kernel::Axis> axes;
  std::map<std::uint32_t, kernel::Frame> systems;
  std::map<std::uint32_t, Json> notes;
};

struct PreviewCheckpoint;
namespace replay {
struct State;
}

// What a feature being defined would give: the bodies of the part with it, and
// the material it adds or removes, apart, before it is combined with anything.
// `tools` is empty for a feature that has no such material.
struct Preview {
  std::vector<Body> bodies;
  std::vector<Body> tools;
  Reference reference;
  kernel::Frame wcs;
  // The copies a pattern or a mirror leaves out (`info.failed` of the feature), empty when none.
  Json failed = Json::array();
};

// The points, curves and datums of a part described for display and picking,
// with the polylines of the curves when a deflection is given.
struct Wireframe {
  Json description;
  std::vector<float> positions;
};

// A part as it is now, for resolving many references without replaying it: what
// an assembly reads the geometry of its components through. It shares the
// geometry of the document it was taken from and does not follow its changes.
class PartView {
 public:
  PartView(PartView&&) noexcept;
  ~PartView();
  // What a reference designates, in the coordinates of the part, as a
  // measurement takes it. Throws, in plain words, when it designates nothing.
  // The pick points into this view.
  kernel::Pick pick(const Json& reference) const;
  // The same, where only the surface matters: of a face cut in pieces, one piece.
  kernel::Pick pickSurface(const Json& reference) const;
  // The same reference with ids replaced by persistent names.
  Json persistent(Json reference) const;
  const std::vector<Body>& bodies() const;
  // How many faces, edges and vertices the bodies have in all.
  std::array<std::uint32_t, 3> counts() const;
  // A curve reference, or a list of them, as one curve: a curve feature or
  // its edges, edges of bodies, and curves of sketches when the view was
  // replayed (`Document::replayedView`).
  kernel::Curve curve(const Json& reference) const;
  // What a plane, an axis or a point reference designates, as a feature reads it.
  kernel::Frame plane(const Json& reference) const;
  kernel::Axis axis(const Json& reference) const;
  std::array<double, 3> point(const Json& reference) const;
  // The frame of a coordinate system feature; empty when there is none of that id.
  std::optional<kernel::Frame> system(std::uint32_t feature) const;
  // Whether a feature of that id made a point, a curve or a datum, and which:
  // "point", "curve", "plane", "axis", "system"; empty otherwise.
  std::string madeBy(std::uint32_t feature) const;

 private:
  friend class Document;
  struct Impl;
  explicit PartView(std::unique_ptr<Impl> impl);
  std::unique_ptr<Impl> impl_;
};

// Attributes of the user, of a part or of a component: an object whose titles are trimmed, from 1 to 128
// characters, and whose values are text, numbers or true and false. Throws when it is not one.
Json checkedUserAttributes(const Json& attributes);

// An ordered history of features and the bodies obtained by replaying it. Every
// change replays the whole history. A feature that cannot be applied is marked
// and skipped, and the features after it are still attempted. A change whose
// own feature cannot be applied is refused and leaves the document as it was.
//
// Faces, edges and vertices have ids that run over the bodies in order: the
// first face of the second body follows the last face of the first.
class Document {
 public:
  // References made by id in the parameters (a face to sketch on, edges to
  // blend) are converted to persistent names before the feature is stored.
  // While the history is rolled back, the feature is inserted after the
  // current one and becomes current.
  std::uint32_t add(const std::string& type, Json params);
  // Features of one type added in that order, each named as `names` gives (none when empty): one step of
  // undo and one rebuild, all refused when one fails. `suppressed`: added so, and not built by that rebuild.
  std::vector<std::uint32_t> add(const std::string& type, std::vector<Json> params, const std::vector<std::string>& names,
                                 bool suppressed = false);
  void update(std::uint32_t featureId, Json params);
  void remove(std::uint32_t featureId);
  void setSuppressed(std::uint32_t featureId, bool suppressed);
  // Moves a feature just before or just after another. Refused when it would
  // come before a feature it refers to or after one that refers to it.
  void reorder(std::uint32_t featureId, std::uint32_t otherId, bool after);
  // The name a user gives a feature; empty takes it away.
  void rename(std::uint32_t featureId, const std::string& name);
  // A `parent` other than 0 makes the group inside it, the members listed that it held moving into the new group.
  std::uint32_t addGroup(const std::string& name, const std::vector<std::uint32_t>& features, const std::vector<std::uint32_t>& groups = {},
                         std::uint32_t parent = 0);
  void updateGroup(std::uint32_t groupId, const std::optional<std::string>& name, const std::optional<std::vector<std::uint32_t>>& features,
                   const std::optional<std::vector<std::uint32_t>>& groups = std::nullopt);
  // The features and groups it holds stay, moved up into the group that held it.
  void removeGroup(std::uint32_t groupId);
  // Merges display and material attributes into those of a body; a null value takes one away.
  void setBodyAttributes(const std::string& body, const Json& attributes);
  // Physical materials: Assign Materials and Manage Materials. A body names
  // a material of the library or a local one, kept in the part; the part's default
  // material stands for it in bodies that name none. A library material the part uses
  // is loaded into it: a local record marked `"library": true`, read-only,
  // whose values the part keeps whatever later versions of the library say.
  const Json& localMaterials() const { return localMaterials_; }
  const std::string& partMaterial() const { return partMaterial_; }
  // A local material of that name, else a library one, else null.
  const Json* findMaterial(const std::string& name) const;
  // `material` empty takes the material away. One step of undo for all.
  void assignMaterial(const std::vector<std::string>& bodies, bool part, const std::string& material);
  // Creates a local material, or replaces the one named `previous`, renaming its uses.
  void saveLocalMaterial(const Json& given, const std::string& previous);
  // Refused while a body or the part uses it.
  void removeLocalMaterial(const std::string& name);
  // Visual materials, apart from the physical ones: a body or a face names one the part keeps,
  // a library aspect being copied in when given. A body naming none looks like its physical
  // material's default aspect (`defaultVisualMaterial`); a face's own wins over its body's.
  const Json& visualMaterials() const { return visualMaterials_; }
  // The part's record of that name, else the library's, else null.
  const Json* findVisualMaterial(const std::string& name) const;
  // `record`, when an object, is saved in the part first, replacing one of its name. `material`
  // empty takes the assignment away. Bodies and faces may both be empty with a record. One step of undo.
  void assignVisualMaterial(const std::vector<std::string>& bodies, const std::vector<std::string>& faces, const std::string& material, const Json& record);
  // Taken out of the part and off every body and face naming it.
  void removeVisualMaterial(const std::string& name);
  // What could not be read as it was in the file last restored: local materials, names of
  // dimensions, and imported STEP files that now give a body for each of their solids.
  const Json& loadProblems() const { return loadProblems_; }
  // Layers. The work layer receives new features (unless the defaults by kind
  // apply) and is always selectable; every other layer is "selectable",
  // "visibleOnly" or "invisible". The engine stores them; the interface draws
  // and picks by them. None of these changes replays the history.
  std::uint32_t workLayer() const { return workLayer_; }
  void setWorkLayer(std::uint32_t layer);
  // "work" for the work layer.
  std::string layerStatus(std::uint32_t layer) const;
  void setLayerStatus(const std::vector<std::uint32_t>& layers, const std::string& status);
  // Features and bodies to a layer, in one step. A body's layer is its `layer` attribute.
  void moveToLayer(std::uint32_t layer, const std::vector<std::uint32_t>& features, const std::vector<std::string>& bodies);
  const LayerDefaults& layerDefaults() const { return layerDefaults_; }
  void setLayerDefaults(const LayerDefaults& defaults);
  // The layer a new feature of that type goes on; a link goes by the kind of what it copies.
  std::uint32_t layerFor(const std::string& type, const Json& params = Json::object()) const;
  // Its `layer` attribute, else that of the body a `splitBody` cut it from, else the layer of the feature that made it.
  std::uint32_t layerOfBody(const Body& body) const;
  // How a datum CSYS feature, or the absolute CSYS of the part (0), is drawn:
  // "size" and "width" in pixels, "color" [r, g, b] from 0 to 255 or null for
  // the datum colour. Merged like body attributes, a null value taking one away;
  // one step to undo, no replay. Only what was set is kept.
  void setCsysDisplay(std::uint32_t feature, const Json& display);
  const std::map<std::uint32_t, Json>& csysDisplays() const { return csysDisplays_; }
  // Edit Object Display on bodies, faces, edges and features (sketches, datums, curves, points):
  // `objects` a list of {"body": name}, {"face": name}, {"edge": name} or {"feature": id}, `display`
  // any of "color" [r, g, b] from 0 to 1, "translucency" 0 to 100, "font" (a line font name), "width"
  // (millimetres, one of the line widths), a null taking a setting away. A setting an object cannot
  // carry is left out for it: a face has no font, an edge no translucency. Bodies keep theirs in their
  // attributes, faces and edges in the attributes of their body (`faceDisplay`, `edgeDisplay`, by
  // name), features by id (`objectDisplay` of the state). One step to undo, none when nothing changes; no replay.
  void setObjectDisplay(const Json& objects, const Json& display);
  const std::map<std::uint32_t, Json>& objectDisplays() const { return objectDisplays_; }
  // Hide and Show of the object a feature draws by itself (a sketch, a datum, a curve, an image):
  // `visibility` maps feature ids written as text to true or false, kept with the part, or to null,
  // taking the setting away. A feature with no setting is drawn as the interface decides (a sketch a
  // feature was built from is hidden). Bodies keep theirs in their attributes. One step to undo for
  // the whole map, none when nothing changes; no replay.
  void setFeatureVisibility(const Json& visibility);
  const std::map<std::uint32_t, bool>& featureVisibility() const { return featureVisibility_; }
  // Views saved under a name with the part: {name, orientation [x, y, z, w],
  // centre [x, y, z], half}. A view whose name matches one kept, whatever its
  // case, replaces it in its place. One step to undo, no replay. With `showing`
  // the name of a model view, each PMI shown in it but not in all views is
  // shown in the view saved too, in the same step: a new user model view.
  void saveView(const Json& view, const std::string& showing = "");
  void deleteView(const std::string& name);
  const Json& namedViews() const { return namedViews_; }
  // The sheet metal preferences of the part, every key present: see "Sheet metal" in the protocol.
  Json sheetMetal() const;
  // Sets some of the preferences; the features that do not give their own value follow. One step of undo.
  void setSheetMetal(const Json& preferences);
  // View layouts saved under a name with the part: {name,
  // layout {name "L1".."L9", views (standard views), work, columns, rows},
  // cameras [{orientation, centre, half}] one per view}. Kept by name as views
  // are; the standard names L1 to L9 are refused. One step to undo, no replay.
  void saveLayout(const Json& layout);
  void deleteLayout(const std::string& name);
  const Json& layouts() const { return layouts_; }
  // Selections saved under a name with the part: {name, members}, each member
  // {kind "face" | "edge" | "body", name}, {kind "feature", id} or
  // {kind "component", path}. Kept by name as views are; what a member names
  // need not exist any more. One step to undo each, no replay.
  void saveSelectionSet(const Json& set);
  void renameSelectionSet(const std::string& name, const std::string& to);
  void deleteSelectionSet(const std::string& name);
  const Json& selectionSets() const { return selectionSets_; }
  // The attributes of the user, by title, replaced whole as one step of undo; `checkedUserAttributes` says what they may be.
  void setUserAttributes(const Json& attributes);
  const Json& userAttributes() const { return userAttributes_; }
  // View sections saved under a name with the part in its
  // Sections node: {name, type "one" | "two" | "box", origin, normal, xAxis,
  // offset, thickness, size [x, y], cap {show, colour}, curves {show, colour,
  // width}, manipulator}, a colour being "body" or [r, g, b] in 0..1. Kept by
  // name as views are. One step to undo each, no replay.
  void saveSection(const Json& section);
  void deleteSection(const std::string& name);
  void renameSection(const std::string& name, const std::string& to);
  const Json& sections() const { return sections_; }
  // Animation studies kept by name as views are: {name, fps, duration, tracks [{expression and doc, or
  // constraint, from, to, start, duration, backAndForth}], camera, effects}. One step to undo each, no replay.
  void saveAnimation(const Json& study);
  void deleteAnimation(const std::string& name);
  void renameAnimation(const std::string& name, const std::string& to);
  const Json& animations() const { return animations_; }
  // The user lights of Studio, replaced as a whole: [{name, kind distant|point|spot|area, on, color [r, g, b]
  // 0 to 255, intensity 0 to 1, fixed observer|part, position, target, cone (spot, degrees), width and height
  // (area)}]. Names differ whatever their case. One step to undo, no replay.
  void setLights(const Json& lights);
  const Json& lights() const { return lights_; }
  // The floor of Studio, null for the default one: {on, plane xy|xz|yz|face|vector, normal [x, y, z] (face and
  // vector), offset (millimetres along the normal, or null under the lowest point), material
  // shadowCatcher|matte|glossy|mirror, roughness 0 to 1, color [r, g, b] 0 to 255}. One step to undo, no replay.
  void setFloor(const Json& floor);
  const Json& floor() const { return floor_; }
  void setScene(const Json& scene);
  const Json& scene() const { return scene_; }
  // Simulation studies kept by name as animation studies are: see "Simulation" in the protocol.
  void saveStudy(const Json& study);
  void deleteStudy(const std::string& name);
  const Json& studies() const { return studies_; }
  // Analysis objects kept by name as views are: {name, kind "comb" | "shade" | "reflection", refs (edges,
  // curves or faces as `measure` takes them), settings, visible}. The settings are the page's; the
  // curvature is worked out again by `measure`. One step to undo each, no replay.
  void saveAnalysis(const Json& object);
  void deleteAnalysis(const std::string& name);
  const Json& analyses() const { return analyses_; }
  // Measurements kept by Display Annotation, by name: {name, rows [{label, text, terms?}], leader?
  // {what, params, a, b}, lines, at, associative, visible}. `terms` are those of `addMeasuredExpression`
  // and `leader` a measure whose `a` and `b` pointers give the ends of its line. Associative, they are
  // kept under persistent names and measured again by `listMeasurements`, else `text`, `lines` and
  // `at` stay as taken. One step to undo each, no replay.
  void saveMeasurement(const Json& measurement);
  void deleteMeasurement(const std::string& name);
  const Json& measurements() const { return measurements_; }
  // Each kept measurement as it reads now: its rows with `value` measured again, or `error` and the
  // text taken, its `lines` and `at` moved with its leader.
  Json listMeasurements() const;
  // PMI dimensions kept by name as analysis objects are, each in the form `pmi::checked` gives:
  // measured anew whenever laid out, never stored with a value. One step of undo each.
  void savePmi(const Json& pmi);
  void deletePmi(const std::string& name);
  const Json& pmi() const { return pmi_; }
  // The `last` layout of each PMI of `laidOut` (`pmi::listed`) kept by the PMI of that name: what a retained PMI is
  // drawn with, which changes nothing of the part, so no step of undo. The other fields are not taken.
  void rememberPmiLayouts(const Json& laidOut);

  // Rolls the part back to just after a feature; 0 replays everything.
  void makeCurrent(std::uint32_t featureId);
  // The features that refer to a feature, directly or through others.
  std::vector<std::uint32_t> dependents(std::uint32_t featureId) const;

  // `found` are the references to expressions of other parts the formula
  // makes, as the session read them; those the part holds already are kept.
  void addExpression(const Expression& expression, const std::vector<InterpartReference>& found = {});
  // Gives an expression a new formula and, if the unit is not empty, a new unit.
  // The formula of an expression of a sketch becomes the value of its dimension.
  void updateExpression(const std::string& name, const std::string& formula, const std::string& unit,
                        const std::vector<InterpartReference>& interpartFound = {});
  // Every formula that uses the name follows.
  void renameExpression(const std::string& from, const std::string& to);
  // The formulas that read expression `from` of the part `identity` read `to` instead, as one change: what
  // follows a rename there, a step of undo with `undoable`. Whether any did.
  bool followRenamedSource(const std::string& identity, const std::string& from, const std::string& to, bool undoable = true);
  // Refused while a formula uses the expression. A dimension loses its
  // expression and keeps the value it came to.
  void removeExpression(const std::string& name);

  // The value of a formula with the expressions of the part.
  double evaluate(const std::string& formula) const { return evaluated().evaluate(formula); }
  // The expressions of the part, then those of its sketches.
  std::vector<Expression> expressions() const;
  // What the formulas of the part read from expressions of other parts.
  const std::vector<InterpartReference>& interpartReferences() const { return interpart_; }
  // The references read again by the session: replayed when a value changed,
  // without a step of its own to undo. Whether it replayed.
  bool settleInterpart(std::vector<InterpartReference> references);
  // Every expression evaluated at once.
  Expressions expressionValues() const { return evaluated(); }
  // The same, with the named dimensions of a sketch being edited in place of
  // those its feature had: their names are those of the sketch.
  Expressions expressionValuesWith(std::uint32_t sketchId, const Json& sketch) const;

  // What tells the part from every other across sessions and files: what a
  // component refers to. Made when the document is, kept by save and load, and
  // never changed by undo.
  const std::string& identity() const { return identity_; }
  void setIdentity(std::string identity) { identity_ = std::move(identity); }
  static std::string freshIdentity();
  // The name its user gave the part; empty when it has none.
  const std::string& name() const { return name_; }
  // Not undoable for a part that is being made.
  void setName(const std::string& name, bool undoable = true);
  // "mm" or "in": how the part shows lengths and reads them typed. Everything
  // the document holds and computes stays in millimetres whatever it is.
  const std::string& units() const { return units_; }
  // Throws std::invalid_argument for anything but "mm" and "in". Not undoable:
  // a part takes its units when it is made.
  void setUnits(const std::string& units);

  // The components and constraints of an assembly, as "Assemblies" in the
  // protocol describes them; null for a part that holds none. The document
  // stores them and knows nothing of what they mean.
  const Json& assembly() const { return assembly_; }
  // One change, undone like any other. The history is not replayed.
  void setAssembly(Json assembly);
  // Positions that follow from the constraints after something else changed:
  // written without a change of their own to undo.
  void settleAssembly(Json assembly) { assembly_ = std::move(assembly); }

  // The sheets and views of a drawing, as "Drawings" in the protocol
  // describes them; null for a part that has none. A drawing is a part that
  // shows its master part through a component. The document stores them;
  // what a view shows is worked out by the session.
  const Json& drawing() const { return drawing_; }
  // One step to undo, none when nothing changes; no replay.
  void setDrawing(Json drawing, bool undoable = true);

  // The family table of a template part, as "Part families" in the protocol describes it; null for a part
  // that is no template. Columns name constant expressions of the part; one step of undo, no replay.
  const Json& family() const { return family_; }
  // False when the table given is the one kept.
  bool setFamily(Json family);
  // What makes this part a member of a family: {template, templateName, templateFile, row, values, stamp};
  // null for any other part. Not undoable: a member is made so, never edited.
  const Json& member() const { return member_; }
  void setMember(Json member) { member_ = std::move(member); }
  std::shared_ptr<const PartView> view() const;
  // The part replayed up to just before a feature (0: as it is now), its
  // sketches with it: slower than `view`.
  std::shared_ptr<const PartView> replayedView(std::uint32_t beforeFeature) const;

  // The features of the history, as they were last replayed.
  const std::vector<Feature>& features() const { return features_; }
  // The id of the latest feature added; 0 when none was.
  std::uint32_t lastFeatureId() const { return nextFeature_ - 1; }
  // New parameters for features that follow a change made elsewhere, the
  // source of a link: replayed, without a step of their own to undo.
  void settle(const std::map<std::uint32_t, Json>& params);
  // How many steps undo can go back, and the steps recorded since such a
  // count made into one: what a call that changes the document several times
  // needs to be undone at once.
  // Counted from the document's first step, so that the cap of undo dropping
  // the oldest snapshot does not shift a count taken earlier.
  std::size_t steps() const { return trimmed_ + undo_.size(); }
  void joinSteps(std::size_t since);
  // Back to what the document was when undo had that many steps, those after it forgotten.
  void revertTo(std::size_t steps);
  // A request begins: the redo steps its first recorded change drops are kept until the next request begins, for
  // `giveBackRedo` when the request is interrupted.
  void beginRequest();
  // After `revertTo` the steps before the request: the redo steps it dropped come back.
  void giveBackRedo();

  // The feature the part is rolled back to, 0 when it is not.
  std::uint32_t current() const { return current_; }
  bool canUndo() const { return !undo_.empty(); }
  bool canRedo() const { return !redo_.empty(); }
  // Each undo and redo step as it is kept, for what a session holds on their behalf.
  template <typename Visit>
  void visitHistory(Visit&& visit) const {
    for (const Json& step : undo_) {
      visit(step);
    }
    for (const Json& step : redo_) {
      visit(step);
    }
    for (const Json& step : droppedRedo_) {
      visit(step);
    }
  }
  void undo();
  void redo();

  // `measured` false leaves out the measures of the bodies and of the part (`describe`).
  Json state(bool measured = true) const;
  // An imported body names its file by a key. Without `pooled` the file carries each file once in its
  // `contents`; with it the keys go to `pooled`, each file is `pooledFile(key)` until the document next changes.
  std::string save(std::vector<std::string>* pooled = nullptr) const;
  const std::string& pooledFile(const std::string& key) const { return contents_.at(key); }
  // The key of the geometry `save` describes (`facets::modelKey`): facets are saved with the part only
  // when made for this key.
  std::string modelKey() const;
  // Keeps the facets made for the content of key `model` (`facets::write`) for the next saves. The last
  // few are kept, so that an undo or a redo back to a content finds its facets again.
  void setFacets(const std::string& model, const std::string& text);
  // The pool key of the facets kept for `model`, empty when there are none.
  std::string facetsKey(const std::string& model) const;
  // `contents`, then `more`: the files a file written by `save` with `pooled` names, looked up after the
  // file's own `contents`. A key named and found in none refuses the file.
  // With `lightweight`, a part whose facets are those of its content and that holds no link, no reference to
  // another part, no assembly and no drawing is read without replaying its history (`lightweight()`).
  static Document load(const std::string& content, const std::map<std::string, std::string>& contents = {},
                       const std::map<std::string, std::string>& more = {}, bool lightweight = false);
  // `load` of a file already parsed.
  static Document loadParsed(Json file, const std::map<std::string, std::string>& contents = {},
                             const std::map<std::string, std::string>& more = {}, bool lightweight = false);
  // Moves out the `contents` section of a part or assembly file, `{key: text}`; refuses one that is not.
  static std::map<std::string, std::string> takeContents(Json& file);
  // The part as `save` writes it, with what undo and redo would restore when
  // the history is asked for, and the document rebuilt from that.
  Json archive(bool withHistory) const;
  static Document fromArchive(const Json& archive, bool lightweight = false);

  // The first body, or null when no feature has produced one.
  const kernel::Solid* solid() const {
    exact();
    return bodies_.empty() ? nullptr : &bodies_.front().solid;
  }
  const std::vector<Body>& bodies() const {
    exact();
    return bodies_;
  }

  // Load states. A lightweight part holds its history and its saved facets but no exact body: whatever reads
  // its geometry (`bodies`, `view`, `state`, a measure, a change) replays it first.
  bool lightweight() const { return lightweight_; }
  void exact() const {
    if (lightweight_) {
      replayDeferred();
    }
  }
  // Drops the exact bodies of a part whose facets are those of its content, and the imported files as read,
  // which the replay reads again from their stored forms. False, and nothing changes, when it has none,
  // holds links or references, or is an assembly or a drawing.
  bool makeLightweight();
  // The imported files as read that the part holds, by its features and for its undo.
  std::size_t heldSources() const;
  // The text of the facets of the content as it is now (`facets::read`); null when they are stale or missing.
  const std::string* currentFacets() const;
  // What an assembly reads of a part without its geometry: its bodies by name with no shape, and the
  // counts of faces, edges and vertices its facets name. The exact view when the part is not lightweight.
  std::shared_ptr<const PartView> outline() const;
  // How each body is drawn, without building a lightweight part: [{firstFace, faceCount, attributes, visual?}],
  // `attributes` holding the colour and translucency, `visual` as `state` gives it.
  Json looks() const;
  const kernel::Solid* body(const std::string& name) const;
  // The bodies as they are just before a feature: what that feature was built on.
  std::vector<Body> bodiesBefore(std::uint32_t featureId) const;

  // The bodies the document would have with one feature added (featureId 0) or
  // given new parameters. The document is not changed. Throws if that feature
  // cannot be applied.
  std::vector<Body> preview(std::uint32_t featureId, const std::string& type, Json params) const;
  // The same, with the tool bodies of that feature: the swept or revolved
  // material, the hole tools, the instances of a pattern or the copies of a
  // mirror, the primitive, or the side a trim removes.
  Preview previewWithTools(std::uint32_t featureId, const std::string& type, Json params) const;
  // Lets go of what the last preview kept to start the next one sooner: the dialog is closed.
  void forgetPreview() const;

  // The persistent form of a plane reference and the frame it designates, on
  // the part as it is just before a feature (the sketch being edited, whose
  // face a later feature may have cut or consumed), or as it is now (0).
  Json resolvePlane(Json plane, std::uint32_t beforeFeature = 0) const;
  // Sketch Project Curve on the part as `resolvePlane` takes it: {plane, objects, before}. See
  // "sketch.project" in the protocol.
  Json projectOnSketch(const Json& params) const;

  // The work coordinate system: a frame of the document, not a feature. It is
  // set from references that are resolved once, now, and kept as numbers.
  const kernel::Frame& wcs() const { return wcs_; }
  void setWcs(const Json& params);

  const Reference& reference() const {
    exact();
    return reference_;
  }
  // The points, curves and datums of the part as it is now, or just before a
  // feature; with polylines when the deflection is positive.
  Wireframe wireframe(std::uint32_t beforeFeature = 0, double linearDeflection = 0.0) const;

  // Which way an extrusion (new: featureId 0) can be built: with its limits as
  // given ("forward"), reversed ("backward"), and "direction": 1 or -1 when
  // only one of the two can, 0 when both or neither can.
  Json extrudeDirection(std::uint32_t featureId, const Json& params) const;

  // An expression whose formula is the value `measure` gives now: `{"terms": [{"what", "params",
  // "key"}]}` as `Expression::measure` reads it, with references by id. Named `name`, else the
  // next free `p<n>`; associative, it keeps the measure under persistent names, and `"fixed": true`
  // keeps it measured on the part as the last feature now leaves it (`timestamp`). Returns the name.
  // A measure of bodies of components (`measuresComponents`) is taken by the session, which gives
  // `elsewhere`, and is measured again by it (`settleMeasured`), never at a replay of this part.
  // A `type` "point" reads the three numbers of its one term's key, on bodies of this part.
  std::string addMeasuredExpression(const std::string& name, const std::string& unit, Json measure, bool associative,
                                    std::optional<double> elsewhere = std::nullopt, const std::string& type = "number");
  // Whether a term of `measure` reads bodies of components (`occurrences`).
  static bool measuresComponents(const Json& measure);
  // Measures of components taken by the session: values of expressions by name, those that failed
  // with why, and new parameters of centroid points on component bodies. Replayed without a step of
  // undo when a value or a point moved; returns whether one did.
  bool settleMeasured(const std::map<std::string, double>& values, const std::map<std::string, std::string>& errors,
                      const std::map<std::uint32_t, Json>& points);
  // The regions enclosed by the curves of a sketch, or by those listed.
  Json regions(std::uint32_t sketchId, const Json& curves) const;

  // "distance", "angle", "radius", "length", "area", "curvature" or "body", on the part as
  // it is now or just before a feature. "body" with `bodies`, a list of names, gives their sum.
  Json measure(const std::string& what, const Json& params) const;
  // As `measure`, on a state the part was replayed to.
  static Json measureIn(const std::string& what, const Json& params, replay::State& state, const Expressions& known);

  // Where a point ("point"), an axis or direction ("axis") or a plane
  // ("plane") is, without making a feature of it: `params` holds a reference
  // under that key, or under `feature` the parameters a point, a datum axis
  // or a datum plane feature would be made with.
  Json evaluate(const std::string& what, const Json& params) const;

  // The bodies of the part, or those listed under `bodies`, projected in a
  // view of a drawing: see `drawing.project` in the protocol.
  Json project(const Json& params) const;

 private:
  // Each imported file is written as a key of `contents_`, as undo and redo keep it.
  Json snapshot() const;
  void restore(const Json& snapshot, bool lightweight = false);
  // What `restore` reads from a snapshot, without the replay: the bodies are left as they are.
  void restoreDeclared(const Json& snapshot);
  // What a replay computed: the bodies, the reference geometry, and each feature's error and info by id.
  struct Built {
    std::vector<Body> bodies;
    Reference reference;
    std::map<std::uint32_t, std::pair<std::string, Json>> outcomes;
  };
  // `restore` with the result of a replay of that snapshot already in hand.
  void putBack(const Json& snapshot, Built built);
  // Undo or redo from `current` to `target`: a step that changed only the studies keeps the bodies built.
  void restoreStep(const Json& target, const Json& current);
  // The replay of `features` up to the current feature, going on from the end of the last change kept when the
  // history only gained features since. `reached`, when given, receives where this replay ends, for `built_`.
  replay::State replayToEnd(std::vector<Feature>& features, const Expressions& known,
                            std::shared_ptr<PreviewCheckpoint>* reached = nullptr) const;
  // The replay `restore` defers for a lightweight part, with the stored forms its features name.
  void replayDeferred() const;
  // Holds the stored forms a lightweight part deferred and leaves that state: for a change that replays.
  std::vector<std::shared_ptr<const void>> leaveLightweight();
  bool canBeLightweight() const;
  // Drops what no feature, undo or redo step names any more.
  void prunePool();
  // The key of `content` in `contents_`, with the file as `feature` read it kept under that key.
  std::string poolKeyHeld(const Feature& feature, const std::string& content) const;
  // Replaces `imageOf`, a raster image of the part, by the picture that one holds.
  void adoptImage(Json& params) const;
  // Gives the imported files the measures saved with the part, by their key in the file and here.
  void seedMeasures(const Json& measures, const std::map<std::string, std::string>& rekeyed);
  // Refused, the document as `before`, if the changed feature or any of `readers` cannot be built.
  void commit(Json before, std::uint32_t changedFeature, const std::set<std::uint32_t>& readers = {});
  // Measures every associative expression again on `state`: with `write`, a new value replaces its formula, and true
  // when a feature or an expression reads one; without, a value that differs is an error of the expression.
  bool remeasure(replay::State& state, bool write);
  void change(std::uint32_t featureId, Json params, const std::set<std::uint32_t>& readers);
  // Records a change that needs no replay.
  void record(Json before);
  void checkGroup(const std::vector<std::uint32_t>& features, const std::vector<std::uint32_t>& groups, std::uint32_t groupId, std::uint32_t parent = 0) const;
  // Takes away the groups left with no member, and each that held only them.
  void dropEmptyGroups();
  // Gives each body the attributes the document holds for it.
  void adorn(std::vector<Body>& bodies) const;
  Json attributesOf(const std::string& body) const;
  Json visualOf(const Body& body, std::uint32_t firstFace) const;
  Json visualFrom(const Json& attributes, const std::string& material, const std::vector<std::string>& faceNames, std::uint32_t firstFace) const;
  Json layersToJson() const;
  void layersFromJson(const Json& layers);
  std::size_t indexOf(std::uint32_t featureId) const;
  void normaliseBefore(std::uint32_t featureId, Json& params) const;
  // Parameters given `expressionNames`, or whose feature had them, name every numeric parameter.
  void nameParameters(std::uint32_t featureId, const std::string& type, Json& params, const Json& previous);
  // The expressions of the part and the features, but `exceptFeature`, whose formulas use the name; empty for none.
  std::string readersOf(const std::string& name, std::uint32_t exceptFeature) const;
  Expressions evaluated() const;
  Expressions valuesOf(std::vector<Expression> table, const std::vector<InterpartReference>& references) const;
  Expressions valuesOf(std::vector<Expression> table) const { return valuesOf(std::move(table), interpart_); }
  void changeExpressions(std::vector<Expression> table, const std::string& changed, const std::vector<InterpartReference>& found = {});
  // Refuses a sketch whose named dimensions would clash with other expressions,
  // or that drops a name some formula still uses.
  void checkSketchNames(std::uint32_t featureId, const Json& params) const;
  void renameClashingSketchNames();

  std::string identity_ = freshIdentity();
  std::string name_;
  std::string units_ = "mm";
  Json assembly_;
  Json drawing_;
  std::vector<Feature> features_;
  std::vector<Expression> expressions_;
  // Why an associative measurement could not be measured again, by expression; it keeps its last value.
  std::map<std::string, std::string> measureErrors_;
  std::vector<InterpartReference> interpart_;
  std::vector<Body> bodies_;
  Reference reference_;
  kernel::Frame wcs_;
  // The feature the part is rolled back to; 0 when it is not rolled back.
  std::uint32_t current_ = 0;
  std::uint32_t nextFeature_ = 1;
  // The number of the next automatic name p<n> of a parameter: it only grows, so a name once used is never given again.
  std::uint32_t nextParameter_ = 0;
  std::vector<FeatureGroup> groups_;
  std::uint32_t nextGroup_ = 1;
  // By body name. They outlive a body that is suppressed and comes back.
  std::map<std::string, Json> bodyAttributes_;
  Json localMaterials_ = Json::array();
  std::string partMaterial_;
  Json visualMaterials_ = Json::array();
  Json loadProblems_ = Json::array();
  // The material and density a body copied from its source when a split, a mirror or a pattern made it,
  // until something is set on the body itself.
  std::map<std::string, Json> copiedMaterials_;
  void readLocalMaterial(const Json& record);
  void loadLibraryCopies();
  // Centroid points weigh their bodies by the densities their materials have now: replays when one changed.
  void followMaterials();
  bool migrateSplitImports();
  std::vector<std::shared_ptr<const void>> splitImports();
  // Set by opening a file: its first build splits the imports it holds of several solids (`splitImports`).
  bool splitOnBuild_ = false;
  // An import that `splitImports` found but could not split, not being built.
  bool importsUnsplit_ = false;
  void seedCopiedMaterials(const Feature& feature, const Json& previous);
  std::uint32_t workLayer_ = 1;
  // Only the layers that are not selectable.
  std::map<std::uint32_t, std::string> layerStatuses_;
  LayerDefaults layerDefaults_;
  // By feature id, 0 for the absolute CSYS.
  std::map<std::uint32_t, Json> csysDisplays_;
  std::map<std::uint32_t, Json> objectDisplays_;
  std::map<std::uint32_t, bool> featureVisibility_;
  Json namedViews_ = Json::array();
  // Only the preferences set on the part; the others are the engine's defaults.
  Json sheetMetal_ = Json::object();
  Json layouts_ = Json::array();
  Json selectionSets_ = Json::array();
  Json userAttributes_ = Json::object();
  Json sections_ = Json::array();
  Json animations_ = Json::array();
  Json lights_ = Json::array();
  Json floor_;
  Json scene_;
  Json studies_ = Json::array();
  Json analyses_ = Json::array();
  Json measurements_ = Json::array();
  Json pmi_ = Json::array();
  Json family_;
  Json member_;
  std::vector<Json> undo_;
  std::vector<Json> droppedRedo_;
  bool redoDropped_ = false;
  // Whether Datum Coordinate System (0) is still in the part: deleting it is the only change it takes.
  bool absoluteCsys_ = true;
  std::vector<Json> redo_;
  // The content of imported files by key, held once for every undo and redo step that keeps it:
  // an import of tens of megabytes copied into each of up to 100 steps would hold gigabytes.
  mutable std::map<std::string, std::string> contents_;
  // {model key, pool key in `contents_`} of the facets kept, the latest last.
  std::vector<std::pair<std::string, std::string>> facets_;
  bool lightweight_ = false;
  // {text, stored form} pool keys of the imported features, held again at the replay.
  std::vector<std::pair<std::string, std::string>> storedForms_;
  std::shared_ptr<const PartView> outline_;
  // The measures of the imported texts, by pool key, read while the part is lightweight.
  Json deferredMeasures_ = Json::object();
  // The file as read for each key of `contents_` that a feature had when its step was taken: an undo
  // or a redo replays it without reading it again.
  mutable std::map<std::string, std::shared_ptr<const void>> sources_;
  // How many of the oldest snapshots the cap of undo has dropped.
  std::size_t trimmed_ = 0;
  // Where the last preview's replay reached just before the feature previewed: the next preview at the
  // same place in the history, a handle being dragged, starts from there while nothing before it has
  // changed. One slot: previews at two places in turn, a Hole edited and the points its dialog
  // resolves at the end of the history, replay in full each time. Dropped by any recorded change.
  mutable std::shared_ptr<PreviewCheckpoint> previewCheckpoint_;
  // Where the replay of the last change that went through `commit` ended. Dropped by whatever else rebuilds
  // the bodies.
  std::shared_ptr<PreviewCheckpoint> built_;
};

// The names of the faces, edges and vertices of bodies, in the order of their
// ids, and where each body starts in them. `compact`: a facet body's names are not listed but given in
// `facets`, as its face prefix and the face numbers of each edge and vertex name; `expandedNames` lists them.
Json namesOf(const std::vector<Body>& bodies, bool compact = false);
Json expandedNames(const Json& names, bool faceNamesOnly = false);
// The faces, edges and vertices `names` holds, compact or not.
std::array<std::uint32_t, 3> namedCounts(const Json& names);
// `measured` false leaves out the volume and area, which an imported body works out on first asking.
Json describe(const std::vector<Body>& bodies, bool measured = true);
// The same for points, curves and datums; the bodies say how far a datum
// built on nothing in particular is drawn.
Wireframe describe(const Reference& reference, const std::vector<Body>& bodies, const kernel::Frame& wcs, double linearDeflection);
// One mesh for several bodies, with ids that run over them in order.
kernel::Mesh meshOf(const std::vector<Body>& bodies, double linearDeflection);
// The same for each set of bodies, meshed together by `kernel::tessellateAll`.
std::vector<kernel::Mesh> meshesOf(std::span<const std::vector<Body>* const> sets, const kernel::MeshTolerance& tolerance);

sketch::Sketch sketchFromJson(const Json& params);
// Entities with `projected` stand for model geometry and are not the sketch's to move: a fixed
// constraint on each of their points and the radius of each such circle are added to `sketch`.
// Returns the ids of the constraints added, for `releaseProjected`.
std::vector<std::uint32_t> holdProjected(const Json& entities, sketch::Sketch& sketch);
// Takes back the constraints `holdProjected` added, from the sketch and from what its solve told.
void releaseProjected(const std::vector<std::uint32_t>& added, sketch::Sketch& sketch, sketch::Outcome& outcome);
// Writes the entities and constraints of a sketch into its parameters.
void sketchToJson(const sketch::Sketch& sketch, Json& params);
// The status of the points and curves of a solved sketch: {"points": [{id, dof,
// state, direction when dof is 1}], "curves": [{id, constrained, dof, state}],
// "constraints": [{id, state}]}.
Json statusToJson(const sketch::Outcome& outcome);

// A symbolic thread on the cylindrical face named `face` of `solid` (with the pieces it was cut into), as a
// body's `threads` holds it, for a body built without a history: append it to `Body::threads`. `spec` takes
// the parameters of the thread feature as numbers (protocol/README.md): `size` ("M8", "M8x1"), or
// `majorDiameter` and `pitch` with `minorDiameter`, `form` and `callout` if wanted; `length` (the whole face
// when absent), `handedness`, `starts`, `method`, `reverse`, and `startPoint` ([x, y, z], the end nearer to it).
Json symbolicThread(const kernel::Solid& solid, const std::string& face, const Json& spec);

}  // namespace model
