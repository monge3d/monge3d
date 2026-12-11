// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

// The sheets and views of a drawing, as a document stores them under its
// `drawing` key: see "Drawings" in protocol/README.md for the form. The
// functions here read and change that JSON and know nothing of the parts a
// view shows; what a view projects is worked out by the session. Private to
// the engine.

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <functional>
#include <map>
#include <optional>
#include <span>
#include <string>
#include <vector>

#include "drawing_export.hpp"
#include "kernel/drawing.hpp"
#include "model/document.hpp"

namespace model::drawing {

using kernel::sightTolerance;
// Whether a direction whose dot product with the direction of sight is `cosine` runs along it, or across it.
inline bool alongSight(double cosine) { return std::sqrt(std::max(0.0, 1.0 - cosine * cosine)) < sightTolerance; }
inline bool acrossSight(double cosine) { return std::abs(cosine) < sightTolerance; }

// A view given by the name of a standard view or by {direction, up}.
kernel::ViewAxes viewAxes(const Json& view);

// The bodies projected in a view at full scale, as `drawing.project` gives
// them. `occurrences[i]`, when not empty, is the occurrence path that body i
// is seen through, written into the source of each curve.
Json project(std::span<const Body* const> bodies, std::span<const Json> occurrences, const kernel::ViewAxes& axes,
             const kernel::ProjectionOptions& options);

// A projection of the kernel as `project` describes it.
Json describeProjection(const kernel::Projection& projection, std::span<const Body* const> bodies, std::span<const Json> occurrences,
                        const kernel::ViewAxes& axes);

// Trimmed; refused unless it has 1 to 128 characters. `what` is "sheet", "view" or "drawing".
std::string nameFrom(const Json& value, const char* what);

Json empty();
// Throws unless a drawing read from a file has the form the rest of this header reads.
void check(const Json& drawing);

// Each returns the drawing changed, or throws, the drawing given untouched.
Json addSheet(Json drawing, const Json& params, std::uint32_t& id);
Json updateSheet(Json drawing, const Json& params);
// Its views go with it.
Json removeSheet(Json drawing, std::uint32_t id);
Json addView(Json drawing, const Json& params, std::uint32_t& id);
// The `assembly` settings of a view, those given merged into those stored, checked.
Json assemblyFrom(const Json& value, Json stored);
// `sheet` in the params moves the view, see `moveView`, before the other fields are applied.
Json updateView(Json drawing, const Json& params);
// To another sheet, where it stays at the place it had, with what is drawn in it. The projected and
// section views made from it stay where they are, placed by their own origin while apart from it.
Json moveView(Json drawing, std::uint32_t id, std::uint32_t sheet);
// To the place `to` (from 0) in the order of the sheets, that of their numbers and of the pages of a PDF.
Json moveSheet(Json drawing, std::uint32_t id, const Json& to);
// Its projected views stay where they are, as base views of the orientation and scale they had.
Json removeView(Json drawing, std::uint32_t id);
// Move/Copy View with Copy: `params` {sheet?, origin?, name?}; the copy is `id`. See
// "Copying views" in protocol/README.md.
Json copyView(Json drawing, std::uint32_t source, const Json& params, std::uint32_t& id);

const Json& viewOf(const Json& drawing, std::uint32_t id);
// A number from 0.0001 to 10000, or a ratio such as "1:2".
double scaleOf(const Json& value);

// A View Break: a span of a view taken away, see "View breaks" in protocol/README.md. `axis` 0 takes
// away a span of x (a horizontal break, its break lines upright), 1 of y; `from` and `to` are in
// millimetres of the view at full scale, `gap` on the sheet.
struct Break {
  int axis = 0;
  double from = 0.0;
  double to = 0.0;
  double gap = 10.0;
  bool freehand = false;
};

// Where a view is: its axes, its scale and where the origin of the part it
// shows falls on its sheet, in millimetres from the lower left corner.
struct Frame {
  kernel::ViewAxes axes;
  double scale = 1.0;
  std::array<double, 2> origin{};
  std::uint32_t sheet = 0;
  // Of the base view at the root of its chain of projected views.
  Json source = Json::array();
  kernel::ProjectionOptions options;
  // Its own and those it takes from its parent, sorted along each axis, none overlapping.
  std::vector<Break> breaks;
  // The view options `rendering`, `wireColor` and `shadingTolerance`: see "Shaded views" in protocol/README.md.
  bool shaded = false;
  std::string wireColor;
  std::string shadingTolerance = "standard";
  // Millimetres in the unit the sheet writes its dimensions in, and where the sheet puts the secondary unit
  // of its dimensions by default (empty: none). Last: frames are made by aggregate initialisation.
  double lengthUnit = 1.0;
  std::string dual;

  // A point of the view at full scale where its breaks put it, still at full scale: past a break it
  // moves back by the span taken away less the gap; inside one, it goes to the nearer side of the gap.
  std::array<double, 2> shifted(const std::array<double, 2>& point) const;
  // Back from where the breaks put a point; a point in a gap goes to the nearer end of its break.
  std::array<double, 2> unshifted(const std::array<double, 2>& point) const;
  std::array<double, 2> toSheet(const std::array<double, 2>& point) const;
  std::array<double, 2> fromSheet(const std::array<double, 2>& point) const;
};
Frame frameOf(const Json& drawing, std::uint32_t view);

// The width and height of a sheet in millimetres.
std::array<double, 2> sizeOf(const Json& sheet);
// The drawing with what follows from it: the size of each sheet in
// millimetres, and the frame of each view.
Json describe(const Json& drawing);

// A projection at full scale, as `project` returns it, laid on the sheet by a frame.
Json onSheet(const Json& projection, const Frame& frame);

// What a reference of a dimension stands for in its view, in millimetres of
// the view at full scale: a point, a line, or a circle or arc seen along its axis.
struct Primitive {
  enum class Kind { Point, Line, Circle };
  Kind kind = Kind::Point;
  // A point is at `start`; a line and an arc end at `start` and `end`.
  std::array<double, 2> start{};
  std::array<double, 2> end{};
  std::array<double, 2> center{};
  double radius = 0.0;
  bool full = false;
};
// What a reference `{source, point?, near?}` stands for in a view now; throws
// when it cannot be found or cannot be dimensioned. It may write into the
// reference what keeps it found later: a silhouette's `outward` for its `near`.
using Resolver = std::function<Primitive(std::uint32_t view, Json& reference)>;
// What each dimension measured when last laid out, by its view and references:
// kept by the session, neither saved nor undone.
using Memory = std::map<std::string, Json>;

// One to `most` references `{source, point?, near?}` checked: as a request gives them, `near` a point
// of the sheet; as a drawing keeps them (`kept`), `outward` a direction of the model. A dimension set
// (chain, baseline, ordinate) takes more than two.
Json referencesFrom(const Json& value, bool kept, std::size_t most = 2);

// Each returns the drawing changed, or throws, the drawing given untouched.
Json addDimension(Json drawing, const Json& params, const Resolver& resolve, std::uint32_t& id);
Json updateDimension(Json drawing, const Json& params, const Resolver& resolve, const Memory& memory);
// Reassociate of a dimension: `references` as many as it has, each null (kept) or a new object of its view.
// The type, texts, tolerance and position are kept; every reference must be found and fit the type.
Json reassociateDimension(Json drawing, const Json& params, const Resolver& resolve);
Json removeDimension(Json drawing, std::uint32_t id);
// Drops the dimensions of views that are gone.
Json dropOrphanDimensions(Json drawing);
// What Rapid Dimension would make of `params` (view, references, position,
// type), laid on the sheet, without storing it.
Json inferDimension(const Json& drawing, const Json& params, const Resolver& resolve);
// The dimensions of the drawing, or of one sheet, laid on their sheets. Those
// whose references are found are measured again, and what they measured is
// remembered; the others are retained, laid out from what was remembered, else
// from what the drawing keeps.
Json layDimensions(const Json& drawing, const Json& params, const Resolver& resolve, Memory& memory);
// Throws unless the dimensions of a drawing read from a file have the form `addDimension` gives.
void checkDimensions(const Json& drawing);
// A dimension laid out in millimetres of a plane, outside any drawing: `type` horizontal, vertical,
// aligned, diameter, radius, angular, thickness or arcLength between `refs`, its text at `cursor` with the tolerance, `before`,
// `after` and `precision` of `dimension`, `symbol` written before the value. Gives what
// `layDimensions` gives of each dimension, less its view and sheet, and with the `style` drawn by.
Json layOnPlane(const std::string& type, const std::vector<Primitive>& refs, const std::array<double, 2>& cursor, const Json& dimension,
                const std::string& symbol);
// A chamfer dimension in millimetres of a plane: a leader from the middle of the `chamfer` line to its
// text `C × 45°` at `cursor`, C the leg of the 45 degree chamfer, as `layOnPlane` gives a dimension.
Json layChamferOnPlane(const Primitive& chamfer, const std::array<double, 2>& cursor, const Json& dimension);
// One ordinate dimension in millimetres of a plane: the distance from `origin` to `at` along the plane's
// X axis, or its Y axis when `vertical`, written past the margin through `cursor`, as `layOnPlane` gives a dimension.
Json layOrdinateOnPlane(const std::array<double, 2>& origin, const std::array<double, 2>& at, bool vertical, const std::array<double, 2>& cursor, const Json& dimension);

// Section and detail views, see "Section and detail views" in protocol/README.md.

// The label the next section or detail view takes: A, B... skipping I, O and Q (ISO 128-40), then AA, AB...
std::string nextLabel(const Json& drawing);
// The ISO 5455 scale one step larger than `scale`: 1:2 -> 1:1 -> 2:1 -> 5:1.
double enlargedScale(double scale);
// Each writes into a view of its type what the parameters change, checked; a section view is placed
// as a projected view, which the caller has done.
void applySection(Json& view, const Json& params, const Json& drawing, bool creating);
// The label of a projected view: an auxiliary view (one with a `direction`) is lettered as section and
// detail views are, an orthographic one has none.
void applyProjected(Json& view, const Json& params, const Json& drawing);
void applyDetail(Json& view, const Json& params, const Json& drawing, bool creating);

// What a section view takes away, in the coordinates of the drawing.
struct Cut {
  std::vector<kernel::SectionPiece> pieces;
  std::array<double, 3> depth{};
  // By piece, the suffix of the names of the bodies it leaves, when given: the legs of a point to point
  // section. Otherwise a turned piece's are named with `turnedSuffix`.
  std::vector<std::string> suffixes;
};
// `bodies` are those the view shows, whose extent the cut must reach past.
Cut cutOf(const Json& drawing, std::uint32_t view, std::span<const Body* const> bodies);
// What a section view shows: the bodies the cut leaves, named as those they come from, with the
// occurrence each is seen through, and their projection as `project` gives it, with the `regions` it
// cut: {solid, loops} in millimetres of the view. When nothing is left, `empty` is true and `bounds`
// are those of the bodies before the cut. The bodies indexed by `uncut` are kept whole.
struct Section {
  std::vector<Body> bodies;
  std::vector<Json> occurrences;
  Json projection;
};
Section projectSection(std::span<const Body* const> bodies, std::span<const Json> occurrences, const kernel::ViewAxes& axes,
                       const kernel::ProjectionOptions& options, const Cut& cut, std::span<const std::size_t> uncut = {});
// The section view whose cut a view shows: itself, or the parent of a detail view; 0 for none.
std::uint32_t cutBehind(const Json& drawing, std::uint32_t view);
// The projection of the parent of a detail view at full scale, its curves cut exactly at the boundary of the view.
Json clipDetail(const Json& projection, const Json& view);
// A revolved section: the bodies of its second leg are copies turned into the plane of the first,
// named after the body with this suffix, so that a curve of either leg names the body it is drawn from.
inline constexpr std::string_view turnedSuffix = "@turned";
// The legs of a revolved or point to point section: for each, the motion of its bodies (none when
// they stay) and what it keeps after that motion, the points p with 0 <= dot(p - pivot, keep) <= length,
// `keep` a unit vector; `suffix` names the bodies it moves. Empty for other views.
struct Half {
  std::optional<kernel::Placement> turn;
  std::array<double, 3> pivot{};
  std::array<double, 3> keep{};
  double length = 1e300;
  std::string suffix{turnedSuffix};
};
std::vector<Half> revolvedHalves(const Json& drawing, std::uint32_t section);
Body turnedBody(const Body& body, const kernel::Placement& turn, std::string_view suffix = turnedSuffix);
// The motion turning by `degrees` about the axis through `pivot` along `axis`, right-handed.
kernel::Placement turnAbout(const std::array<double, 3>& pivot, const std::array<double, 3>& axis, double degrees);
// Whether a point of the model lies on the cut side of a half section's bend; true for other views.
bool onCutSide(const Json& drawing, std::uint32_t section, const std::array<double, 3>& point);
// The boundary of a detail view on its parent: {center, radius}, or {center, size} for a rectangle.
Json detailBoundary(const Json& view);
// Whether a point of the parent at full scale lies within such a boundary, its edge included.
bool withinBoundary(const Json& boundary, const std::array<double, 2>& point);
// What a view adds to the display list of its sheet, as `display::toJson` writes items: the hatch
// and label of a section view, the label of a detail view, and the section lines and detail
// boundaries of the views made from it. `laid` is the view on its sheet, its `regions` at full scale.
// `boundsOf` gives the bounds of another view on its sheet, {min, max}, when it can be laid out: where
// the sheet references of a view apart from its parent are taken from.
using ViewBounds = std::function<std::optional<std::array<std::array<double, 2>, 2>>(std::uint32_t)>;
Json viewItems(const Json& drawing, std::uint32_t view, const Json& laid, double sheetWidth, double sheetHeight, const ViewBounds& boundsOf = {});
// The hatched regions of a laid section view, {solid, area} at full scale, within the boundary of a detail view.
Json regionAreas(const Json& laid);

// View breaks and break-out sections, see "View breaks and break-out sections" in protocol/README.md.

// Writes into a base, projected or section view the `breaks`, `propagateBreaks` and `breakOuts` the
// parameters give, checked.
void applyBreaks(Json& view, const Json& params);
// The breaks of a view: those of its parent that run across it, when the parent propagates them,
// then its own, merged where they overlap.
void breaksInto(Frame& frame, const Frame* parent, const Json* parentView, const Json& view);
// The projection of a view at full scale with its breaks taken away: curves and hatched regions cut
// at the break lines, what lies past a break moved back, the bounds shortened.
Json breakProjection(const Json& projection, const Frame& frame);

// The colour of a body without one of its own: `body` of the light theme in ui/src/theme.ts, copied
// because the engine has no theme to follow.
inline constexpr std::array<double, 3> defaultShadingColour{179.0 / 255.0, 200.0 / 255.0, 206.0 / 255.0};
struct Shading {
  // `{color, points, rings?}` at full scale in millimetres of the view, from the farthest to the
  // nearest; `rings` are further loops of the polygon, all filled by the even-odd rule.
  Json polygons;
  // The tolerance used: coarser than the one asked when that one made too many polygons.
  std::string tolerance;
};
// The bodies shaded as seen along the axes, what is hidden left out. `tolerance` (coarse, standard or
// fine) sets the accuracy in millimetres of the sheet at `scale`; `region`, {min, max} in the view,
// limits the work to it.
Shading shadeView(std::span<const Body* const> bodies, const kernel::ViewAxes& axes, const std::string& tolerance, double scale,
                  const std::optional<std::array<std::array<double, 2>, 2>>& region = std::nullopt);
// Cut at the boundary of a detail view: `boundary` has `center` and `radius`, or `center` and `size`.
Json clipShadingTo(const Json& polygons, const Json& boundary);
// The box round that boundary.
std::array<std::array<double, 2>, 2> detailBox(const Json& boundary);
// Shading laid on the sheet of its frame: cut along the drawn lines of its breaks, moved past them,
// placed. `low` and `high` are the bounds of the view on its sheet, where the break lines run from.
Json layShading(const Json& polygons, const Frame& frame, const std::array<double, 2>& low, const std::array<double, 2>& high);
// The nearer line of a break on the sheet, in pieces between the gaps of the breaks across it, as drawn;
// the farther one is the same moved by the gap.
std::vector<std::vector<std::array<double, 2>>> breakLinePieces(const Frame& frame, const Break& one, const std::array<double, 2>& low,
                                                                const std::array<double, 2>& high);
// The points of the closed boundary of a break-out, in millimetres of its view at full scale: its
// own corners, or a closed Catmull-Rom spline through them sampled finely.
std::vector<std::array<double, 2>> boundaryOf(const Json& breakOut);
// What a break-out takes away in the coordinates of the drawing; `depth` is where its plane lies,
// measured towards the eye from the origin.
kernel::BreakOutPrism prismOf(const Json& breakOut, const kernel::ViewAxes& axes, double depth);
// The view whose break-outs a view shows: itself, or the parent of a detail view; 0 for none.
std::uint32_t breakOutBehind(const Json& drawing, std::uint32_t view);
// The break lines of a view, thin, on the sheet, and the `boundaries` of the break-outs `laid` shows.
void breakItems(std::vector<display::Item>& items, const Frame& frame, const Json& laid, double thin);
// The runs of the boundary of a break-out over material, as polylines `{type, points, start, end,
// length}` at full scale: `over` tells for points of the view whether material lies along the
// direction of sight through them.
Json boundaryRuns(const Json& breakOut, const std::function<std::vector<bool>(const std::vector<std::array<double, 2>>&)>& over);
// What a cut leaves, as `projectSection` describes it.
// `turns`, by piece of the cut, the motion of the bodies a piece turned (a revolved section), whose
// copies are named with `turnedSuffix` and carry their threads and drillings turned with them.
Section sectionOf(kernel::SectionProjection&& cut, std::span<const Body* const> bodies, std::span<const Json> occurrences,
                  const kernel::ViewAxes& axes, std::span<const std::optional<kernel::Placement>> turns = {},
                  std::span<const std::string> suffixes = {});

// The frame settings of a sheet, `stored` changed by `given`, checked: only those that differ
// from their default are kept, so that giving a default changes nothing.
Json bordersFrom(const Json& stored, const Json& given);
// Every frame setting of a sheet, the defaults filled in.
Json bordersOf(const Json& sheet);
// The ISO 5457 zone of a point of a sheet `width` x `height`, its row letter then its column number
// ("C3"), the nearest zone for a point outside the band; empty when the sheet shows no zones.
std::string zoneAt(const Json& sheet, double width, double height, const std::array<double, 2>& point);

// The title block values typed by the user, kept under `titleBlock`: `params` is
// {doc, fields}, a null or the default value of a field taking its typed value away.
Json updateTitleBlock(Json drawing, const Json& params);
void checkTitleBlock(const Json& drawing);
// The local date, YYYY-MM-DD.
std::string today();
// What the title block takes from the model.
struct TitleContext {
  std::string partName;
  std::string documentName;
  bool assembly = false;
  std::optional<double> mass;
  std::string material;
  // No body of the master has a material: its mass is that of the default steel, which the field says.
  bool defaultSteel = false;
};
// {language, fields}: every field of the title block with its label in the language of the
// drawing, its value, where the value comes from, and whether it can be typed. `sheet` is a
// sheet as `describe` gives it, with its `index` and the `count` of sheets.
Json titleBlockOf(const Json& drawing, const Json& sheet, const TitleContext& context);

}  // namespace model::drawing
