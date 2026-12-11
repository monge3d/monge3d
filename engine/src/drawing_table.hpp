// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

// The table every table of a sheet is drawn from: columns and rows of given sizes, cells with a text, an
// alignment and a text height, merged over blocks of cells, the outline and chosen lines thick. The parts
// list and the revision table are laid on it, and the tabular note is one stored as such:
// see "Tabular notes" in protocol/README.md. Private to the engine.

#include <array>
#include <cstddef>
#include <cstdint>
#include <functional>
#include <set>
#include <string>
#include <vector>

#include "drawing_export.hpp"
#include "drawing_model.hpp"

namespace model::drawing::table {

using Point = std::array<double, 2>;

enum class Align { Left, Centre, Right };

struct Cell {
  // Lines are separated by `\n`.
  std::string text;
  Align align = Align::Centre;
  double height = 3.5;
  // The block a merge covers, kept by its upper left cell; a cell inside another's block has spans of 0.
  std::size_t rows = 1;
  std::size_t columns = 1;
};

struct Table {
  std::vector<double> widths;
  // From the top row down.
  std::vector<double> heights;
  std::vector<std::vector<Cell>> cells;
  // The horizontal lines drawn thick besides the outline: `r` is the line under row `r`.
  std::set<std::size_t> thickBelow;
};

Table sized(const std::vector<double>& widths, const std::vector<double>& heights);
// Merges the block of `rows` x `columns` cells from (row, column) into that cell; throws when the block
// leaves the table or crosses another merge.
void merge(Table& table, std::size_t row, std::size_t column, std::size_t rows, std::size_t columns);
// Widens the columns so that each cell of a single column holds its longest line with `pad` on each side.
void fit(Table& table, double pad);
double widthOf(const Table& table);
double heightOf(const Table& table);
// Draws `table` with its upper left corner at `topLeft`: the outline and `thickBelow` lines in `weights[0]`,
// the others in `weights[1]`, no line inside a merged block.
void items(std::vector<display::Item>& out, const Table& table, const Point& topLeft, const std::array<double, 2>& weights, double pad);
// The rectangle of each cell drawn, merged blocks once: [{row, column, rows, columns, box: [x0, y0, x1, y1]}].
Json cellBoxes(const Table& table, const Point& topLeft);

// A table as a tabular note stores it, checked and in its normal form: {columns: [width], rows: [height],
// cells: [{row, column, text?, align?, height?, rows?, columns?}]}, a cell kept only when it differs from
// an empty centred one 3.5 high, in the order of rows then columns.
Json storedFrom(const Json& value);
// The table of a stored one, each text given by `text` (a reference resolved, for instance).
Table fromStored(const Json& stored, const std::function<std::string(const std::string&)>& text = [](const std::string& kept) { return kept; });
// A text of 1 to `longest` code points, without control characters but at most `lines - 1` line breaks.
std::string textOf(const Json& value, const char* what, std::size_t longest, std::size_t lines);

}  // namespace model::drawing::table

namespace model::drawing {

struct TextReferences;

bool tabularKind(const std::string& kind);
// As the other annotations: a tabular note made from `params` ({sheet, origin, table}), or `before` changed.
Json madeTabularNote(const Json& drawing, const Json& params, const Json* before);
// Laid on its sheet: its items, `box`, `cells` (the boxes of `table::cellBoxes`) and `texts`, the
// text of each stored cell with its references read.
Json laidTabularNote(const Json& drawing, const Json& annotation, const TextReferences* references);
void checkTabularNote(const Json& drawing, const Json& annotation);

// The title block templates of a drawing: {name, table}, a table being a tabular note's stored form.
// Defining one from a tabular note keeps its table under `name`, replacing one of that name.
Json definedTemplate(Json drawing, const Json& note, const std::string& name);
// A tabular note of template `name` for `sheet`, against the lower right of its frame (10 mm in).
Json templateNote(const Json& drawing, const std::string& name, std::uint32_t sheet);
void checkTemplates(const Json& drawing);

}  // namespace model::drawing
