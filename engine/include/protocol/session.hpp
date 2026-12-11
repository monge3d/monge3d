// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

#include <array>
#include <cstddef>
#include <chrono>
#include <cstdint>
#include <functional>
#include <set>
#include <limits>
#include <map>
#include <memory>
#include <optional>
#include <span>
#include <string>
#include <tuple>
#include <utility>
#include <vector>

#include "model/document.hpp"

namespace protocol {

// The underlying types below are those of the wire format.
enum class Opcode : std::uint16_t {
  // A JSON request {"method", "params"} answered by a JSON result.
  Call = 1,
  // The mesh of a document's bodies, or of its pending preview, in binary.
  Tessellate = 3,
  ExportStep = 5,
  // The mesh of the bodies as they are just before a feature.
  TessellateBefore = 6,
  ExportStl = 7,
  ExportIges = 8,
  // The points, curves and datums of a document, described in JSON, with the
  // polylines of the curves in binary.
  TessellateWireframe = 9,
  // A sheet of a drawing as an SVG, PDF or DXF file.
  ExportDrawing = 10,
  // The meshes of the bodies of several documents, in one reply.
  TessellateParts = 11,
  // Asks the request it names to stop: read by the process as it comes, never answered, never given to `Session::handle`.
  Cancel = 12,
  // The bodies as a 3MF package for printing, asked as ExportStl asks, without its binary flag.
  Export3mf = 13,
  // The leading bytes of the arguments of a request too large for one frame: `u32` id of that request, then the
  // bytes. Read by the process, which prepends them to that request's arguments when it comes; answered empty.
  Piece = 14,
};

// A frame of status `Progress` is no response: it comes before the response to the request it names.
enum class Status : std::uint16_t { Ok = 0, Error = 1, Progress = 2 };

// The second u16 of a response header.
enum class ResponseFlag : std::uint16_t {
  // A fault of the geometry library was caught since the session was made:
  // the process may be unsound, and the client should restart it when idle.
  Tainted = 1,
  // On an error response: the user interrupted the request, and the session is as it was before it.
  Interrupted = 2,
};

// Which bodies of a document a mesh is asked for.
enum class Target : std::uint32_t {
  Solid = 0,
  Preview = 1,
  // The tool bodies of the pending preview, apart from the part.
  PreviewTool = 2,
  // The solids in common kept by the last interference or clearance analysis of the document.
  Interference = 4,
};

class SessionParts;
class Releaser;

// Owns the documents of one client and answers its requests. A request never
// throws: every failure becomes an error response, so that one bad operation
// cannot end the session.
class Session {
 public:
  explicit Session(std::string engineVersion);
  std::vector<std::byte> handle(std::span<const std::byte> request);
  // Takes the progress frames of an opening, an import or a meshing of parts, while `handle` answers it:
  // one at each change of stage, and within a stage at most one per `interval`.
  void onProgress(std::function<void(std::vector<std::byte>)> sink, std::chrono::milliseconds interval = std::chrono::milliseconds(250));
  // How many requests may have changed something: a request that only reads leaves it as it was.
  [[nodiscard]] std::uint64_t changeCount() const { return changes_; }
  // The time an automatic save (`session.save` with history, `doc.save` with `pooled`) spends making facets before it leaves the
  // rest to the next one; 0 makes them all.
  void setAutosaveFacetSeconds(double seconds) { autosaveFacetSeconds_ = seconds; }

 private:
  double autosaveFacetSeconds_ = 2.0;
  // Sends a progress frame of the request being answered, when it is one that reports and the throttle allows it.
  // `total` 0: the stage is not counted.
  // `extra` adds its fields to the report; `always` passes the throttle, for a frame that must not be lost.
  void progress(const char* stage, std::size_t done = 0, std::size_t total = 0, const model::Json& extra = model::Json(), bool always = false);
  std::function<void(std::vector<std::byte>)> progressSink_;
  std::chrono::milliseconds progressInterval_{250};
  std::uint32_t requestId_ = 0;
  bool reporting_ = false;
  // Set while a call reports on behalf of the calls it makes, so that each of those stays quiet.
  bool muted_ = false;
  std::string reportedStage_;
  std::chrono::steady_clock::time_point reportedAt_;

  friend class SessionParts;

  model::Document& document(std::uint32_t id);
  // After an interrupted call: every document whose undo steps grew since `stepsBefore` is taken back to them.
  // What the response says.
  std::string takeBack(const std::map<std::uint32_t, std::size_t>& stepsBefore);
  // Set by `doc.load` without `replace`: the parts `open` builds may be interrupted, nothing being taken until all are built.
  bool interruptibleOpen_ = false;
  model::Json call(const std::string& method, const model::Json& params);
  // The calls that deal with components, constraints and several documents at
  // once; empty when the method is not one of them.
  std::optional<model::Json> callAssembly(const std::string& method, const model::Json& params);
  // `study.*`, `mesh.*`, `solve.*` and `results.*`: see "Simulation" in the protocol. Empty when the
  // method is not one of them.
  std::optional<model::Json> callSimulation(const std::string& method, const model::Json& params);
  // The mesh and results of a study, by document and study name in lower case: never saved, made again
  // when the geometry or the study changes.
  struct StudyCache;
  std::map<std::pair<std::uint32_t, std::string>, std::shared_ptr<StudyCache>> studyCaches_;
  // `animation.frames`: frames of an animation study evaluated on the model, which is left as it was.
  std::optional<model::Json> callAnimation(const std::string& method, const model::Json& params);
  // The calls that make and change the sheets and views of a drawing; empty when the method is not one of them.
  std::optional<model::Json> callDrawing(const std::string& method, const model::Json& params);
  // A sheet of a drawing written in a format: 0 SVG, 1 PDF, 2 DXF.
  std::string exportDrawing(std::uint32_t doc, std::uint32_t sheet, std::uint32_t format);
  // A sheet of a drawing as `exportSheet` takes it, without its views and dimensions, and with
  // `titleBlockFields`, what `drawing.titleBlock` gives for it.
  model::Json sheetInput(std::uint32_t doc, std::uint32_t sheet);
  // What `model::drawing::exportSheet` takes for one sheet: its frame, views, dimensions and annotations.
  model::Json exportInput(std::uint32_t doc, std::uint32_t sheet);
  // Every reference a part open in the session holds to another part, with its state (`session.links`).
  model::Json links() const;
  // A document changed: its preview is stale, and every assembly that shows it is solved again.
  void touched(std::uint32_t id);
  void refresh(const std::string& identity);
  // Every assembly that shows one of these parts is solved again, once, the lowest in the tree first.
  void refresh(const std::set<std::string>& identities);
  // Checks the bodies of these documents on several threads, before their states ask them one by one. Their volumes
  // and areas are left to the first state that asks them: an exact measure of a spline solid can take minutes, and
  // opening a large assembly shows none.
  void measure(const std::vector<std::uint32_t>& ids);
  // When the solves of the call being answered must stop: they share one time limit, counted from the first of them.
  std::chrono::steady_clock::time_point solveDeadline(double seconds = 2.0);
  // Takes a document into the session, under a new identity when another document already has its own.
  std::uint32_t adopt(model::Document document);
  // Whether a file holds document `id` as it is: no change since it was read from one or written to one.
  bool isSaved(std::uint32_t id) const;
  // A part file, or the archive of an assembly with its parts: the id of the
  // document opened and those of every document loaded with it.
  // With `replace`, a part of the file whose identity an open document has takes the place of that document,
  // listed in `replaced`, and keeps its id; without it, it is loaded as a copy under a new identity.
  // What the file kept for delayed views and could not be read is added to `problems`.
  // A non-empty `only` takes from the file that one part, by its identity, and nothing else. `copies` lists
  // the documents loaded under a new identity, their part being open already: no file holds them.
  // `path`, the place of a part file in the work folder, is remembered with the places its `links` give.
  std::uint32_t open(const std::string& content, std::vector<std::uint32_t>& loaded, bool replace = false,
                     std::vector<std::uint32_t>* replaced = nullptr, model::Json* problems = nullptr, const std::string& only = "",
                     std::vector<std::uint32_t>* copies = nullptr, const std::map<std::string, std::string>& contents = {},
                     const std::string& path = "", std::size_t lightweightFrom = std::numeric_limits<std::size_t>::max(),
                     bool structureOnly = false);
  // `doc.load` and `session.restore` open the parts of a file lightweight from this many components in it.
  static constexpr std::size_t automaticLightweight = 50;
  // From the `load` option: the components from which parts open lightweight.
  static std::size_t lightweightFrom(const model::Json& params);
  // The components the assemblies of a part file or an assembly file hold together.
  static std::size_t componentsIn(const model::Json& file);
  // The documents of the session that are lightweight.
  model::Json lightweightDocuments() const;
  // The part of each work part is built: the work part is always exact.
  void exactWorkParts();
  // `doc.loadState`: Show Exact and Show Lightweight of parts.
  model::Json setLoadState(const model::Json& params);
  // `doc.saveFiles` and `doc.resolve`: one file per part, see "Files of a work folder" in the protocol.
  std::optional<model::Json> callFiles(const std::string& method, const model::Json& params);
  // `files` of `doc.load` and `doc.resolve`, `{identity: {content, path}}`, as {content, path} by identity;
  // refused before anything is opened.
  static std::map<std::string, std::pair<std::string, std::string>> parseFiles(const model::Json& files);
  // Loads those files whose parts components wait for, until none is left that one waits for. `loaded` gets
  // every document loaded; what was refused goes to `rejected`, nothing is thrown once the first is opened.
  model::Json resolveFiles(std::map<std::string, std::pair<std::string, std::string>> pending, std::vector<std::uint32_t>& loaded, model::Json& problems,
                           std::size_t lightweightFrom = std::numeric_limits<std::size_t>::max());
  // Where the part file `file` read from `path` is, and where the files of its components were, by its `links`.
  // A part open keeps the place of its own file; `renamed` gives the identities a copy took.
  void rememberPlaces(const std::string& identity, const model::Json& file, const std::string& path, const std::map<std::string, std::string>& renamed);
  // Every part a component of an open document shows and no open document is.
  model::Json unresolvedParts() const;
  // The part file of `content`, a part of an assembly file, with the texts it names taken from `held` or `given`.
  static model::Json carriedFile(const model::Json& content, const std::map<std::string, std::string>& held, const std::map<std::string, std::string>& given);
  // Refuses a save of the parts `under` when one of them was left unloaded by Structure Only and its content is not held.
  void refuseUncarried(const std::vector<std::string>& under) const;
  // The parts of `written` that `carried_` holds take the content just written to their file.
  void carryWritten(const std::vector<std::uint32_t>& written);
  // The name the components of the session give part `identity`, empty when none shows it.
  std::string componentPartName(const std::string& identity) const;
  // A document as its file holds it: `Document::save` with what its delayed views keep, those named by
  // its undo and redo steps too `withHistory`. See "Kept views" in the protocol.
  // `pooled` as `Document::save` takes it.
  std::string savedContent(const model::Document& document, bool withHistory, std::vector<std::string>* pooled = nullptr) const;
  // Makes the facets of the documents `ids` whose content changed since they were last made, in one batch
  // on the meshing threads, each part alone when the batch fails. A part whose facets cannot be made is
  // saved without them until its next change; nothing here fails the save. With a budget, the parts left once
  // it is spent wait for the next call. Gives the documents looked at, whether facets were made or not.
  std::vector<std::uint32_t> refreshFacets(const std::vector<std::uint32_t>& ids, double budgetSeconds = 0);
  void refreshFacetsOf(const std::vector<std::uint32_t>& ids);
  // What the file `content` holds of facets, without building anything: see `doc.facets` in the protocol.
  model::Json savedFacets(const std::string& content) const;
  // What `savedContent` adds under `keptViews`; null when the document keeps nothing. A view one of whose
  // bodies cannot be written is left out, and reopens out of date.
  model::Json keptViewsOf(const model::Document& document, bool withHistory) const;
  // Takes what the file of document `id` keeps for its delayed views, in place of what the session held
  // for its identity. A view whose geometry cannot be read keeps none, so shows the part out of date, and
  // is listed in the problems returned: a file is never refused for it.
  model::Json adoptKeptViews(std::uint32_t id, const model::Json& file);
  // The next stamp of an update of a view, above `above` and above any stamp handed out before.
  std::uint64_t raiseUpdateStamp(std::uint64_t above);
  // A STEP file imported into a part, or opened as an assembly of new part documents when it holds one.
  model::Json importStep(const model::Json& params);
  // The part a component is to show: an open document, a file, or a new part.
  std::uint32_t partFor(const model::Json& source, std::vector<std::uint32_t>& created);
  model::Json solveFavouring(model::Json& assembly, const model::Document& root, const model::Json& constraint);

  // A component of a displayed assembly that receives its features: see "Work part" in the protocol.
  struct WorkContext {
    std::uint32_t assembly = 0;
    std::vector<std::uint32_t> path;
    std::uint32_t doc = 0;
    // The work part in the coordinates of the assembly.
    kernel::Placement placement;
  };
  // Empty when the work part of a document is the document itself. Throws,
  // and goes back to the document, when the component is gone.
  std::optional<WorkContext> workContext(std::uint32_t displayed);
  model::Json workPartJson(std::uint32_t displayed);
  // A subassembly work part's own components in `state` (of `assembly.state`) get their `position`, `dof` and `error`,
  // the freedoms in the displayed assembly's coordinates: they are the components moved and dragged.
  void workPartFreedoms(model::Json& state);
  // The parameters of a call that makes components, constraints or patterns, given in the displayed assembly,
  // made those of the work part's: paths under the work part made relative to it.
  model::Json inWorkAssembly(const std::string& method, const model::Json& params, const WorkContext& context);
  // A call made to the displayed part that goes to its work part.
  model::Json callInWorkPart(const std::string& method, const model::Json& params, const WorkContext& context);
  // The parameters of a feature given in the assembly, made into the work part's: references to its own
  // geometry stripped of their occurrence, geometry of other components linked first, coordinates of the
  // displayed part carried over. Links made for a feature being edited, `edited`, go before it.
  model::Json inContext(const WorkContext& context, model::Json params, bool link, std::uint32_t edited = 0);
  // Promoted bodies and assembly cuts made, edited or removed in a displayed assembly that is its own work part:
  // see "Promoted bodies and assembly cuts" in the protocol. Empty when the call is not one of them.
  std::optional<model::Json> callAssemblyFeature(const std::string& method, const model::Json& params);
  // The `targets` and `tools` of an assembly cut made body names of the assembly, promoting and linking bodies of
  // components first, those links put before `edited`.
  model::Json assemblyCutParams(std::uint32_t doc, model::Json params, std::uint32_t edited);
  // Removes the links made to cut that no cut uses any more.
  void dropUnusedCutTools(std::uint32_t doc);
  // What a `waveLink` feature stores, from what a request gives and what the feature held.
  model::Json prepareLink(std::uint32_t doc, const model::Json& given, const model::Json* stored);
  // Every link whose source changed is given its new geometry; the identities of the parts that changed.
  std::set<std::string> updateLinks();
  // The references to expressions of other parts a formula of part `doc` makes, read from the parts loaded;
  // throws, in plain words, on a part or an expression that cannot be found and on a cycle across parts.
  std::vector<model::InterpartReference> interpartFor(std::uint32_t doc, const std::string& formula) const;
  // Every reference to an expression of another part read again; the identities of the parts that changed.
  std::set<std::string> updateInterpart();
  // The measured expressions and centroid points on bodies of components, in the assemblies that reach one of
  // `identities`, measured again; the identities of the assemblies that changed.
  std::set<std::string> updateComponentMeasures(const std::set<std::string>& identities);
  // Renames an expression of part `doc`; the deform values of the loaded assemblies and the references of the loaded
  // parts that read it follow. `warning` counts the files not loaded, which cannot be followed.
  model::Json renameExpression(std::uint32_t doc, const std::string& from, const std::string& to);
  // What follows a rename of expression `from` of part `doc` to `to` in the other loaded files: the ids of the files
  // changed and the identities of the parts components show that are not loaded. Each file changed takes a step of
  // undo with `undoable`, none without.
  struct RenameFollowed {
    std::vector<std::uint32_t> followed;
    std::set<std::string> unseen;
  };
  RenameFollowed followRename(std::uint32_t doc, const std::string& from, const std::string& to, bool undoable);
  // After an undo (`undone`) or a redo of part `doc` that leaves it `steps` steps: when the step was a rename the
  // loaded files followed, they follow it back, or again, without a step of their own.
  void followUndoneRename(std::uint32_t doc, std::size_t steps, bool undone);
  void solveAssemblies(const std::set<std::string>& identities);
  // The calls that make a new component, mirror components, and pattern or explode them.
  model::Json createComponent(std::uint32_t id, const model::Json& params);
  model::Json mirrorAssembly(std::uint32_t id, const model::Json& params);
  model::Json mirrorSetup(std::uint32_t id, const model::Json& params);
  // A plane of symmetry of a part (a point, then its normal), searched once for each revision of the part.
  std::optional<std::pair<std::array<double, 3>, std::array<double, 3>>> symmetryOfPart(std::uint32_t doc);
  // After components show another part (`renamed`, old identity to new): each mirror that copies them keeps a hand
  // for the new part, the same hand for a copy of the same shape, a plane of symmetry found again for one reused.
  void followMirrorHands(model::Json& assembly, const std::map<std::string, std::string>& renamed, bool sameShape);

  std::string engineVersion_;
  // Faults the process had refused before this session was made: a test process makes many sessions.
  std::uint64_t faultsBefore_ = 0;
  // Takes what `doc.close` drops, to free it off the request thread.
  std::shared_ptr<Releaser> releaser_;
  std::map<std::uint32_t, model::Document> documents_;
  // The bodies last computed by "feature.preview" for each document.
  std::map<std::uint32_t, model::Preview> previews_;
  std::uint32_t nextDocument_ = 1;
  // Counts the changes of each document: what says a mesh or a view is stale.
  // `session.save` skips a document at a revision the caller holds: every change to what it archives goes through `touched`.
  std::map<std::uint32_t, std::uint64_t> revisions_;
  // The revision of each document whose facets `refreshFacets` made, found current, or failed to make.
  std::map<std::uint32_t, std::uint64_t> facetsAt_;
  std::map<std::uint32_t, std::pair<std::uint64_t, std::optional<std::pair<std::array<double, 3>, std::array<double, 3>>>>> symmetry_;
  // What revisions are drawn from, for every document: a document closed and opened again never gets a revision it had.
  std::uint64_t clock_ = 0;
  // The revision of each document that a file holds, read with `doc.load` or written with `doc.save`, `file` true.
  std::map<std::uint32_t, std::uint64_t> savedAt_;
  // Where each part's file is in the work folder, as a relative path, and the box of its bodies last saved:
  // what an unresolved component is searched by and drawn as.
  struct Location {
    std::string path;
    model::Json box;
    // For a member of a family, what regenerates it: {template, templateName, templateFile, row}; null otherwise.
    model::Json member;
  };
  std::map<std::string, Location> locations_;
  // Each part a Structure Only load left unloaded: `{name, file}`, its part file as the file read gave it or as a
  // save last wrote it, which `doc.save` and `doc.saveFiles` write through while no document holds the part, so
  // that a save never loses it. `file` is null when a restored session named the part without its content.
  std::map<std::string, model::Json> carried_;
  // The documents `updateInterpart` replayed with a new value since this was last cleared: their files hold the old one.
  std::set<std::uint32_t> interpartMoved_;
  // The mass a drawing's title block shows, with the revisions of the drawing and of the parts it shows it was measured at.
  std::map<std::uint32_t, std::pair<std::vector<std::uint64_t>, std::optional<double>>> masses_;
  mutable std::map<std::uint32_t, std::pair<std::uint64_t, std::shared_ptr<const model::PartView>>> views_;
  // What the last solve said of the constraints and components of each assembly.
  std::map<std::uint32_t, model::Json> status_;
  // Counts the requests that may have changed something; reading requests leave it.
  std::uint64_t changes_ = 0;
  // Drawn from the time the session was made, so that a revision an earlier engine gave is never given again.
  std::uint64_t instance_ = 0;
  std::uint64_t stateClock_ = 0;
  // The last `assembly.state` of each assembly, worked out again after a change and given a new revision only when it differs.
  struct AssemblyMemo {
    std::uint64_t changes = 0;
    std::uint64_t revision = 0;
    // A request that only reads may build a lightweight part, which changes its `loadState`.
    std::size_t lightweight = 0;
    model::Json state;
    // `state` written once per revision, compared instead of the tree and sent as it is; the revision goes in at
    // `revisionAt`, where the sorted keys of the answer place it.
    std::string text;
    std::size_t revisionAt = 0;
    // The state of the revision before, from which a page that holds it is sent only what changed.
    std::uint64_t previousRevision = 0;
    model::Json previous;
  };
  std::map<std::uint32_t, AssemblyMemo> assemblyMemo_;
  const AssemblyMemo& assemblyMemo(std::uint32_t id);
  // The memo's state for a caller holding revision `since`: whole, `unchanged`, or a `delta` on the revision before.
  // Whole and asked through the protocol (`writtenState_` set), it is a placeholder the protocol replaces by the memo's text.
  model::Json assemblyFor(const AssemblyMemo& memo, const model::Json& since);
  // Set by the protocol for the call it writes, to be given `writtenState_.memo` in place of the placeholder.
  struct WrittenState {
    bool allowed = false;
    const AssemblyMemo* memo = nullptr;
  } writtenState_;
  // `answer` as the protocol sends it, the placeholder of `assemblyFor` replaced.
  std::string writtenAnswer(const model::Json& answer);
  // Partially Load: the parts no shown occurrence of an assembly file displays stay unloaded, as Structure Only leaves them.
  bool displayedOnly_ = false;
  // The parts Minimally Load (`load: lightweight`) opened lightweight. Settling assemblies while they open, at Show
  // Exact or for `assembly.state` does not build them: their constraints wait as those of a part not loaded. A change
  // made afterwards builds what its solve needs.
  bool keepMinimal_ = false;
  std::set<std::uint32_t> minimal_;
  static std::set<std::string> displayedParts(const model::Json& file);
  std::map<std::uint32_t, std::vector<model::Body>> interference_;
  std::optional<std::chrono::steady_clock::time_point> deadline_;
  // How many times each assembly was solved again since it was opened.
  std::map<std::uint32_t, std::uint64_t> solves_;
  // The work part of each displayed assembly whose work part is one of its components: the occurrence path.
  std::map<std::uint32_t, std::vector<std::uint32_t>> workParts_;
  // A work part a replacement took away, by assembly and by the number of steps of undo the replacement left:
  // the undo of that step gives it back, its redo takes it away again.
  std::map<std::uint32_t, std::map<std::size_t, std::vector<std::uint32_t>>> replacedWork_;
  // Each rename of an expression of a part, old name then new, by part and by the number of steps of undo it left.
  std::map<std::uint32_t, std::map<std::size_t, std::pair<std::string, std::string>>> renames_;
  // The work part a call is being answered in.
  std::optional<WorkContext> context_;
  // What each link was last worked out from, by document and feature.
  std::map<std::pair<std::uint32_t, std::uint32_t>, std::string> linkSeen_;
  // The projection of each view of a drawing at full scale, by document and view, with what it was computed from.
  std::map<std::pair<std::uint32_t, std::uint32_t>, std::pair<std::string, model::Json>> drawingViews_;
  // The shading of each shaded view laid on its sheet, by document and view: `stamp` is new whenever it is computed again.
  struct ShadingCache {
    std::string key;
    model::Json laid;
    std::uint64_t stamp = 0;
  };
  std::map<std::pair<std::uint32_t, std::uint32_t>, ShadingCache> shadings_;
  std::uint64_t shadingStamps_ = 0;
  // What the cut of each section view leaves, with the occurrence each body is seen through, beside its projection.
  std::map<std::pair<std::uint32_t, std::uint32_t>, std::pair<std::vector<model::Body>, std::vector<model::Json>>> sectionBodies_;
  // What each dimension of a drawing last measured, by the identity of the drawing: neither saved nor undone.
  std::map<std::string, std::map<std::string, model::Json>> dimensionMemory_;
  // What each hole callout and hole table of a drawing last showed, by the identity of the drawing: neither saved nor undone.
  std::map<std::string, std::map<std::string, model::Json>> holeMemory_;
  // What each crosshatch and area fill was last found with, by document: neither saved nor undone.
  std::map<std::string, std::map<std::string, model::Json>> hatchMemory_;
  // The holes recognised in what a view shows, by what it shows (parts, revisions, placements, cut).
  std::map<std::string, model::Json> holeAnalyses_;
  // What each view whose Automatic Update is off shows, by the identity of its drawing, the view and the stamp
  // of its last update: bodies, the occurrence each is seen through, and what they follow from. Saved with
  // the drawing by `savedContent`, read back by `adoptKeptViews`.
  struct KeptView {
    std::vector<model::Body> bodies;
    std::vector<model::Json> occurrences;
    model::Json key;
    // The text of each body as a file holds it, made at the first save and reused: kept bodies never change.
    // Empty until then.
    mutable std::vector<std::string> texts;
  };
  std::map<std::tuple<std::string, std::uint32_t, std::uint64_t>, KeptView> frozenViews_;
  // The next stamp of an update of a view; 0 until the first.
  std::uint64_t nextUpdateStamp_ = 0;
  // The geometry of each body a view showed, by part, revision, placement and body, for telling a view out of date.
  std::map<std::string, model::Json> geometryKeys_;

  // The copies of parts deformed components show, by the identity each is found by: never saved, never changed
  // by a request, made again when their part changes. Their ids are drawn with those of documents.
  struct Variant {
    std::uint32_t id = 0;
    std::string source;
    std::uint64_t sourceRevision = 0;
    std::unique_ptr<model::Document> document;
    std::string error;
    std::uint64_t used = 0;
  };
  std::map<std::string, Variant> variants_;
  std::uint64_t variantUses_ = 0;
  // See `model::assembly::Parts::deformed`.
  std::pair<std::string, std::string> deformedPart(const std::string& identity, const std::vector<std::pair<std::string, double>>& values);
  // The copy of that id; null for a document or an unknown id.
  const Variant* variantWithId(std::uint32_t id) const;
  // Called between requests, when no occurrence points into a copy.
  void dropOldVariants();

  // Part families: the table of a template, Verify, Create Parts and Update. See "Part families" in the protocol.
  std::optional<model::Json> callFamily(const std::string& method, const model::Json& params);
  // The fastener library: its catalogue, its members and Insert Fastener. See "Fastener library" in the protocol.
  std::optional<model::Json> callLibrary(const std::string& method, const model::Json& params);
  // The library template of that identity, built when it is not open; 0 when the identity is none of the library's.
  std::uint32_t libraryTemplate(const std::string& identity);
  // Family Report of the components of an assembly that show members; with `update`, Part Family Update.
  model::Json familyOfAssembly(std::uint32_t assembly, bool update);
  // The member of row `row` of the template `templateId` made again, under the identity its row gives it, in place of
  // the open document of that identity if any; null with `failure` set when the row cannot be built.
  std::optional<std::uint32_t> makeMember(std::uint32_t templateId, const model::Json& row, std::string& failure);
  // The templates the missing members of the open assemblies are made from, not open: `{part, name, file, members}`.
  model::Json awaitedTemplates() const;
  // Each member of `wanted` still missing whose template is open, made again and added to `loaded`; neither one
  // Structure Only left unloaded nor one closed on purpose. What `doc.resolve` gives as `regenerated`.
  model::Json regenerateMembers(const std::set<std::string>& wanted, std::vector<std::uint32_t>& loaded);
  // A member of a family takes edits in the session, but its file is only ever written as its row makes
  // it: `keepMember` keeps its content before the first change, which `family.discard` brings back.
  void keepMember(std::uint32_t id);
  bool editedMember(std::uint32_t id) const;
  // By document; empty for a member a recovered session gave back with changes, whose content is not known.
  struct KeptMember {
    std::string content;
    bool saved = false;
    std::uint64_t revision = 0;
  };
  std::map<std::uint32_t, KeptMember> memberKept_;
  // The members closed with `doc.close`: not made again until a file showing them is opened.
  std::set<std::string> closedMembers_;
};

}  // namespace protocol
