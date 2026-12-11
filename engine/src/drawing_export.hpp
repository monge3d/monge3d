// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

// A sheet of a drawing as a neutral 2D display list, and the writers that turn
// it into SVG, PDF and DXF. Everything is in millimetres of the sheet, y up
// from its lower left corner. Private to the engine.

#include <array>
#include <string>
#include <vector>

#include "model/document.hpp"

namespace model::drawing {

enum class ExportFormat { Svg = 0, Pdf = 1, Dxf = 2 };

// `sheet` is {width, height, size?, orientation?, scale, projection, index,
// count, borders?, titleBlock?, views, dimensions, style}: `views` the results
// of `drawingView.curves` for the views of the sheet, `dimensions` and `style`
// what `drawingDimension.list` gives for it, `titleBlock` {language, values}
// the values of the fields that do not follow from the sheet, by key, a
// `title` standing for them when it is absent.
std::string exportSheet(const Json& sheet, ExportFormat format);
// Every sheet given, as `exportSheet` takes each, as the pages of one PDF.
std::string exportPdf(const std::vector<Json>& sheets);
// A flat pattern (the `info.flatPattern` of a `sheetFlatPattern` feature) as a DXF in millimetres, the lower left
// corner of its exterior at the origin, each kind of curve on a layer of its own. The exterior is always written;
// of the other kinds, those of `kinds`.
std::string flatPatternDxf(const Json& pattern, const std::vector<std::string>& kinds);

namespace display {

using Point = std::array<double, 2>;

// In the order the writers emit them, which is also the order of the DXF layers. `Shading` holds the
// fills of shaded views, under everything else; the DXF leaves it empty.
enum class Layer { Shading, Border, Visible, Hidden, Dimensions, Text, Hatch, Section };
inline constexpr std::array<const char*, 8> layerNames{"SHADING", "BORDER", "VISIBLE", "HIDDEN", "DIMENSIONS", "TEXT", "HATCH", "SECTION"};
// The width a fill of a shaded view is also stroked with, in its own colour, so that the seams between
// its polygons leave no gap where a viewer smooths their edges. On screen that width is far below a
// pixel, so the sheet and the SVG also draw the shading with `crispEdges`: the polygons tile without
// anti-aliasing, their jagged outline lying under the visible edges.
inline constexpr double shadingSeam = 0.05;

struct Item {
  // An arc with a span of 360 degrees or more is a whole circle, an ellipse likewise.
  // An arrow and a fill are closed polygons filled with ink, an arrow having three corners.
  enum class Kind { Line, Arc, Ellipse, Polyline, Arrow, Fill, Text };
  enum class Anchor { Left, Centre, Right };
  // ISO 128-2: continuous (01.1), dashed (02.1) and long-dashed dotted (04.1), the chain of centre lines.
  enum class LineStyle { Continuous, Dashed, Chain };
  Kind kind = Kind::Line;
  Layer layer = Layer::Border;
  // Of the stroke, in millimetres; an arrow and a text are filled.
  double width = 0.0;
  LineStyle style = LineStyle::Continuous;
  // Line: two; Polyline: its points, `closed` joining the last to the first; Arrow: tip and the two corners of its base; Fill: its corners.
  std::vector<Point> points;
  bool closed = false;
  Point center{};
  // An arc has `radius`; an ellipse `radius` and `minor`, its major axis `rotation` degrees from x.
  double radius = 0.0;
  double minor = 0.0;
  double rotation = 0.0;
  // Degrees, counterclockwise; parametric angles from the major axis for an ellipse.
  double startAngle = 0.0;
  double endAngle = 360.0;
  // A text stands on `center`, the left end, middle or right end of its foot as `anchor` says.
  // `height` is that of its capitals (ISO 3098), not the em of the font.
  std::string text;
  double height = 0.0;
  double angle = 0.0;
  Anchor anchor = Anchor::Left;
  // `#rrggbb`, empty for black: what a crosshatch or an area fill is given.
  std::string color;
  // A fill of several loops, filled by the even-odd rule: where each loop after the first starts in `points`.
  std::vector<std::size_t> rings;
  // The DXF writes the item on a layer of this name rather than that of `layer`, adding it to its layers.
  std::string layerName;

  bool whole() const { return endAngle - startAngle >= 360.0 - 1e-9; }
};

// The colour of retained dimensions and annotations, the same as the sheet's `RETAINED` in the interface.
inline constexpr const char* retainedColour = "#9333ea";

struct List {
  double width = 0.0;
  double height = 0.0;
  double thick = 0.5;
  double thin = 0.25;
  std::vector<Item> items;
};

// ISO 128-2 type 02.1 for a thin line of width `thin`: dashes of 12 widths, gaps of 3.
inline std::array<double, 2> dashOf(double thin) { return {12.0 * thin, 3.0 * thin}; }
// ISO 128-2 type 04.1 for a thin line of width `thin`: long dashes of 24 widths, gaps of 3, dots of half a width.
inline std::array<double, 4> chainOf(double thin) { return {24.0 * thin, 3.0 * thin, 0.5 * thin, 3.0 * thin}; }
// ISO 128-2 pair, thick then thin: 0.5 / 0.25 up to A3, 0.7 / 0.35 from A2, as `lineWeights` in the interface.
inline std::array<double, 2> weightsOf(double width, double height) {
  const double thick = (width > height ? width : height) >= 594.0 - 0.5 ? 0.7 : 0.5;
  return {thick, thick / 2.0};
}
// A point of an arc or ellipse at `degrees`.
Point pointAt(const Item& curve, double degrees);
// A number with at most 6 decimals, trailing zeros left out.
std::string number(double value);

Item line(Layer layer, double width, Point from, Point to);
Item rectangle(Layer layer, double width, double x, double y, double w, double h);
Item circle(Layer layer, double width, Point center, double radius);
Item text(Layer layer, std::string value, Point at, double height, double angle, Item::Anchor anchor);
// The items that draw a dimension laid out as a drawing lays it, `style` taken from it, thin lines `thin` wide.
std::vector<Item> dimensionItems(const Json& laid, double thin);

// The em of osifont over the height of its capitals, read from the font compiled into the engine.
double emPerCap();
// How long `utf8` runs in osifont with capitals `height` high, as the PDF writes it.
double advanceOf(const std::string& utf8, double height);

// The ISO 5457 frame of a sheet (border, grid reference zones, centring marks, trimming
// marks) and its ISO 7200 title block: the only place they are made, the interface and
// every writer drawing them from the list. `sheet` is as for `exportSheet`, with `borders` and
// `titleBlock` as `frameInput` gives them.
void sheetFrame(List& list, const Json& sheet);
// The items of a list as the interface draws them, see "Sheet frame" in protocol/README.md.
Json toJson(const List& list);
// An item as `toJson` writes it, back.
Item fromJson(const Json& item);
List build(const Json& sheet);
std::string svg(const List& list);
std::string pdf(const List& list);
// One page per sheet, in the order given, sharing one embedded font.
std::string pdf(const std::vector<List>& lists);
std::string dxf(const List& list);

}  // namespace display

// The items that draw a flat pattern (as `flatPatternDxf` takes it), each point of its frame laid at `origin + scale *
// point`: the exterior always, of the other kinds those of `kinds`, each in the colour, line type and DXF layer of
// its kind, the exterior and the cutouts `thick` wide and the bend lines `thin`. With `labels`, each bend label stands
// aligned on its centre line, reading from below or from the right.
std::vector<display::Item> flatPatternItems(const Json& pattern, const std::vector<std::string>& kinds, display::Point origin, double scale, double thick, double thin,
                                            bool labels);
// The Bend Table of a flat pattern, its upper left corner at `corner`: a row per bend, Bend ID, Bend Radius, Bend Angle
// and Bend Direction.
std::vector<display::Item> bendTableItems(const Json& pattern, display::Point corner, double thick, double thin);
// The kinds of curve a flat pattern draws.
const std::vector<std::string>& flatPatternKinds();

}  // namespace model::drawing
