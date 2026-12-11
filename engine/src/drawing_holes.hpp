// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

// Hole and Thread Callouts and Hole Tables, kept as annotations of the kinds
// `holeCallout` and `holeTable`: see "Hole callouts and hole tables" in
// protocol/README.md. Private to the engine.

#include <array>
#include <cstdint>
#include <functional>
#include <map>
#include <set>
#include <span>
#include <string>
#include <vector>

#include "drawing_export.hpp"
#include "drawing_model.hpp"

namespace model::drawing {

// What the session knows of the holes of a view; each hole is described as `holeAt` gives it.
struct HoleFinder {
  // The hole a curve of the view shows, its reference as a leader keeps it; throws when it shows none.
  std::function<Json(std::uint32_t view, const Json& reference)> at;
  // Every hole of what the view shows whose axis runs along the direction of sight.
  std::function<Json(std::uint32_t view)> along;
  // What each callout and table showed when last laid out, for when it is retained: neither saved nor undone.
  std::map<std::string, Json>* memory = nullptr;
  // False for a preview, which reads the memory without writing it.
  bool remember = true;
  // The axis of the cylindrical or conical face a curve of the view shows (a silhouette of it, or an edge it
  // bounds), over the length of the face: {start, end, radius, cone} in millimetres of the view. Throws for a curve of
  // no such face. A 3D centreline is laid out from it.
  std::function<Json(std::uint32_t view, const Json& source)> axis;
};

// Forgets what `memory` keeps for callouts and tables `drawing` no longer has.
void forgetHoleMemory(const Json& drawing, std::map<std::string, Json>& memory);

// The longest thread designation a hole keeps, `M36x3 LH` and its like with room to spare.
inline constexpr std::size_t longestDesignation = 32;

// Every hole of `bodies`, as placed in the drawing, recognised once: {holes, threads}, in millimetres of the
// model. A hole is {occurrence, body, faces (base names), member, group, opening (the point of its axis
// where it opens), direction (unit, into the part), diameter, through, depth?, cbore? {diameter, depth},
// csink? {diameter, angle}, thread? {designation, depth?, through}, outer (the radius it opens with),
// internal (closed at both ends), unsupported? ("combination" or "tapered")}. A thread is {start, direction,
// length, major, minor, internal, wall}: what ISO 6410 draws of each symbolic thread.
Json analyseHoles(std::span<const Body> bodies, std::span<const Json> occurrences);
// The hole of `analysis` the curve `source` of a view shows (an edge or a silhouette as `drawingView.curves`
// names it), the edge looked up in `seen` when given (the bodies a section leaves), else in `bodies`, those
// the analysis was made of. The hole as the analysis gives it, with `center` in millimetres of the view,
// `axis` ("along" or "across" the view) and `count`, the holes of its group with the same sizes. Throws for
// a curve of no hole, a hole seen aslant, and a hole a callout cannot describe.
Json holeAt(const Json& analysis, std::span<const Body> bodies, std::span<const Json> occurrences, std::span<const Body> seen,
            std::span<const Json> seenOccurrences, const Json& source, const kernel::ViewAxes& axes);
// The hole of `analysis` of a part (`analyseHoles` with no occurrence) whose faces hold `face`, of the body
// named `body`, with `count` as `holeAt` gives it; throws for a face of no hole a callout describes.
Json holeOfFace(const Json& analysis, const std::string& body, const std::string& face);
// The holes the curves of one view show, for marking them in `drawingView.curves`: `at` answers as `holeAt`
// does, null where `holeAt` would throw, and throws nothing. A curve of a body without holes costs a lookup;
// the edges of a body with holes are named once, at its first curve. The spans and `analysis` outlive it.
class HoleCurves {
 public:
  HoleCurves(const Json& analysis, std::span<const Body> bodies, std::span<const Json> occurrences, std::span<const Body> seen,
             std::span<const Json> seenOccurrences, const kernel::ViewAxes& axes);
  // No hole a callout describes in the bodies: no curve needs asking.
  [[nodiscard]] bool empty() const { return holed_.empty(); }
  Json at(const Json& source);
  // How many bodies had their edges named, for the tests.
  [[nodiscard]] std::size_t namedBodies() const { return edgeFaces_.size(); }

 private:
  const Json& analysis_;
  std::span<const Body> bodies_;
  std::span<const Json> occurrences_;
  std::span<const Body> seen_;
  std::span<const Json> seenOccurrences_;
  kernel::ViewAxes axes_;
  // (occurrence, body) dumped, of the bodies with a hole a callout describes.
  std::set<std::pair<std::string, std::string>> holed_;
  struct EdgeFaces {
    const kernel::Solid* solid = nullptr;
    // Each canonical edge name to the base names of the faces it bounds.
    std::map<std::string, std::vector<std::string>> edges;
  };
  std::map<std::pair<std::string, std::string>, EdgeFaces> edgeFaces_;
};
// The holes of `analysis` a view lists in a hole table: their axis along the direction of sight, opening
// towards the eye or going through (the holes seen), within `circle` {center, radius} in
// millimetres of the view, or {center, size} for a rectangle, when given (a detail view). Each with `center` as `holeAt` gives it.
Json holesAlong(const Json& analysis, const kernel::ViewAxes& axes, const Json& circle);
// The ISO 6410 lines of the threads of `analysis` in a view, as display items on the sheet: seen along
// its axis, the root is a thin three-quarter circle open in its upper right quadrant (the crest is the
// edge the view draws already); seen across, thin lines at the root and a thick line where the thread
// ends. An internal thread is drawn so only where `cut(wall, point)` says a section cuts its wall (asked
// per root line, so a half section shows the half left whole as hidden), dashed on the hidden layer when
// `hidden` asks. Clipped at the circle of `detail` when given, and cut and moved by the breaks of `frame`.
Json threadItems(const Json& analysis, const kernel::ViewAxes& axes, const Frame& frame, const Json* detail,
                 const std::function<bool(const std::string&, const std::array<double, 3>&)>& cut, bool hidden, double thick, double thin);

// A piece of a line of a callout: a text, or one of the ISO 129-1 symbols `depth`, `counterbore`, `countersink`.
struct Token {
  bool symbol = false;
  std::string text;
};
using CalloutLine = std::vector<Token>;
// The lines of the ISO callout of a hole described as by `holeAt`, `count` before the first when above 1;
// `language` "en" or "fr" for the words.
std::vector<CalloutLine> calloutOf(const Json& hole, const std::string& language, bool withCount, double lengthUnit = 1.0);
// A line written plainly, the symbols as their Unicode characters (U+21A7, U+2334, U+2335).
std::string plainOf(const CalloutLine& line);
// The width of a line in osifont with capitals `height` high, its symbols included.
double widthOf(const CalloutLine& line, double height);
// Draws a line with the foot of its left end at `foot`, its symbols as strokes.
void drawLine(std::vector<display::Item>& items, const CalloutLine& line, display::Point foot, double height, double width);
// A number with `precision` decimals at most, trailing zeros left out.
std::string decimal(double value, int precision);
// The structured description of a hole as a drawing keeps it; throws when it has not that form.
Json holeFrom(const Json& value);
std::string languageOf(const Json& drawing);

bool holeKind(const std::string& kind);
// As the annotations do with theirs: an annotation of a hole kind made from `params`, or `before` changed by them.
Json madeHoleCallout(const Json& drawing, const Json& params, const Resolver& resolve, const HoleFinder* finder, const Json* before);
Json madeHoleTable(const Json& drawing, const Json& params, const Resolver& resolve, const HoleFinder* finder, const Json* before);
// Laid on its sheet, with the items that draw it and its `box`.
Json laidHoleCallout(const Json& drawing, const Json& annotation, const Resolver& resolve, const HoleFinder* finder);
Json laidHoleTable(const Json& drawing, const Json& annotation, const Resolver& resolve, const HoleFinder* finder);
void checkHoleCallout(const Json& drawing, const Json& annotation);
void checkHoleTable(const Json& drawing, const Json& annotation);
// The rows of a hole table: the holes grouped by description, a letter per group (skipping I, O, Q, S, X
// and Z), numbered within it in reading order; X and Y from `origin` in millimetres of the view.
Json holeRows(const Json& holes, const std::array<double, 2>& origin, const std::string& language, double lengthUnit = 1.0);

// The callout of `hole` (as `holeOfFace` gives it) in millimetres of a plane: its lines from the top left
// `origin`, its leader to the circle of `radius` round `centre`, an arrow where it ends. {items, lines, text}.
Json layHoleCalloutOnPlane(const Json& hole, const std::array<double, 2>& centre, double radius, const std::array<double, 2>& origin, double thin);
// What the two files of hole annotations share.
namespace holes {
std::array<double, 2> pointOf(const Json& value, const char* what);
std::uint32_t idOf(const Json& value, const char* what);
Json primitiveJson(const Primitive& p);
Primitive primitiveOf(const Json& value);
// The sheet as `describe` gives it: {id, width, height, borders?, ...}.
Json sheetOf(const Json& drawing, std::uint32_t sheet);
// [x0, y0, x1, y1] round the items.
Json boxOf(const std::vector<display::Item>& items);
// A filled arrow of the dimensions (3 mm, 30 degrees) with its tip at `tip`, pointing along `towards`.
display::Item arrowItem(display::Point tip, display::Point towards);
}  // namespace holes

}  // namespace model::drawing
