// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "drawing_table.hpp"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <functional>
#include <set>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

#include "drawing_annotations.hpp"
#include "drawing_holes.hpp"

namespace model::drawing::table {

namespace {

constexpr std::size_t mostCells = 200;
constexpr std::size_t longestText = 256;
constexpr std::size_t mostLines = 8;
constexpr double lineSpacing = 1.6;

std::vector<std::string> linesOf(const std::string& text) {
  std::vector<std::string> lines;
  std::size_t from = 0;
  for (;;) {
    const std::size_t at = text.find('\n', from);
    lines.push_back(text.substr(from, at == std::string::npos ? std::string::npos : at - from));
    if (at == std::string::npos) {
      return lines;
    }
    from = at + 1;
  }
}

// The upper left cell of the block each cell lies in.
std::vector<std::vector<std::pair<std::size_t, std::size_t>>> ownersOf(const Table& table) {
  std::vector<std::vector<std::pair<std::size_t, std::size_t>>> owner(table.heights.size());
  for (std::size_t r = 0; r < table.heights.size(); ++r) {
    for (std::size_t c = 0; c < table.widths.size(); ++c) {
      owner[r].emplace_back(r, c);
    }
  }
  for (std::size_t r = 0; r < table.heights.size(); ++r) {
    for (std::size_t c = 0; c < table.widths.size(); ++c) {
      const Cell& cell = table.cells[r][c];
      for (std::size_t i = 0; i < cell.rows; ++i) {
        for (std::size_t j = 0; j < cell.columns; ++j) {
          owner[r + i][c + j] = {r, c};
        }
      }
    }
  }
  return owner;
}

std::vector<double> offsets(const std::vector<double>& sizes) {
  std::vector<double> at{0.0};
  for (const double size : sizes) {
    at.push_back(at.back() + size);
  }
  return at;
}

double sizeFrom(const Json& value, const char* what, double least, double most) {
  if (!value.is_number() || !std::isfinite(value.get<double>()) || value.get<double>() < least || value.get<double>() > most) {
    throw std::invalid_argument(std::string(what) + " is a number from " + decimal(least, 1) + " to " + decimal(most, 0) + " mm");
  }
  return value.get<double>();
}

}  // namespace

std::string textOf(const Json& value, const char* what, std::size_t longest, std::size_t lines) {
  if (!value.is_string() || value.get<std::string>().empty()) {
    throw std::invalid_argument(std::string(what) + " is a text of 1 to " + std::to_string(longest) + " characters");
  }
  const std::string text = value.get<std::string>();
  std::size_t points = 0;
  std::size_t breaks = 0;
  for (const char ch : text) {
    const auto byte = static_cast<unsigned char>(ch);
    if ((byte & 0xC0U) != 0x80U) {
      ++points;
    }
    if (ch == '\n') {
      ++breaks;
    } else if (byte < 0x20U || byte == 0x7FU) {
      throw std::invalid_argument(std::string(what) + " has no control character");
    }
  }
  if (points > longest || breaks >= lines) {
    throw std::invalid_argument(std::string(what) + " is a text of 1 to " + std::to_string(longest) + " characters on at most " + std::to_string(lines) + " lines");
  }
  return text;
}

namespace {

std::size_t indexFrom(const Json& value, std::size_t below, const char* what) {
  if (!value.is_number_integer() || value.get<std::int64_t>() < 0 || value.get<std::uint64_t>() >= below) {
    throw std::invalid_argument(std::string(what) + " is a whole number from 0 to " + std::to_string(below - 1));
  }
  return value.get<std::size_t>();
}

}  // namespace

Table sized(const std::vector<double>& widths, const std::vector<double>& heights) {
  Table table;
  table.widths = widths;
  table.heights = heights;
  table.cells.assign(heights.size(), std::vector<Cell>(widths.size()));
  return table;
}

void merge(Table& table, std::size_t row, std::size_t column, std::size_t rows, std::size_t columns) {
  if (rows == 0 || columns == 0 || row + rows > table.heights.size() || column + columns > table.widths.size()) {
    throw std::invalid_argument("a merge of cells stays within its table");
  }
  for (std::size_t r = row; r < row + rows; ++r) {
    for (std::size_t c = column; c < column + columns; ++c) {
      const Cell& cell = table.cells[r][c];
      if (cell.rows != 1 || cell.columns != 1) {
        throw std::invalid_argument("two merges of cells overlap");
      }
    }
  }
  for (std::size_t r = row; r < row + rows; ++r) {
    for (std::size_t c = column; c < column + columns; ++c) {
      table.cells[r][c].rows = 0;
      table.cells[r][c].columns = 0;
    }
  }
  table.cells[row][column].rows = rows;
  table.cells[row][column].columns = columns;
}

void fit(Table& table, double pad) {
  for (std::size_t r = 0; r < table.heights.size(); ++r) {
    for (std::size_t c = 0; c < table.widths.size(); ++c) {
      const Cell& cell = table.cells[r][c];
      if (cell.columns != 1) {
        continue;
      }
      for (const std::string& line : linesOf(cell.text)) {
        table.widths[c] = std::max(table.widths[c], display::advanceOf(line, cell.height) + 2.0 * pad);
      }
    }
  }
}

double widthOf(const Table& table) { return offsets(table.widths).back(); }
double heightOf(const Table& table) { return offsets(table.heights).back(); }

void items(std::vector<display::Item>& out, const Table& table, const Point& topLeft, const std::array<double, 2>& weights, double pad) {
  using display::Layer;
  const auto owner = ownersOf(table);
  const std::vector<double> xs = offsets(table.widths);
  const std::vector<double> ys = offsets(table.heights);
  const std::size_t rows = table.heights.size();
  const std::size_t columns = table.widths.size();
  const auto x = [&](std::size_t c) { return topLeft[0] + xs[c]; };
  const auto y = [&](std::size_t r) { return topLeft[1] - ys[r]; };
  // Runs of one line between cells of different blocks, joined into one item each.
  for (std::size_t r = 1; r < rows; ++r) {
    const double weight = table.thickBelow.contains(r - 1) ? weights[0] : weights[1];
    std::size_t c = 0;
    while (c < columns) {
      if (owner[r - 1][c] == owner[r][c]) {
        ++c;
        continue;
      }
      const std::size_t from = c;
      while (c < columns && owner[r - 1][c] != owner[r][c]) {
        ++c;
      }
      out.push_back(display::line(Layer::Dimensions, weight, {x(from), y(r)}, {x(c), y(r)}));
    }
  }
  for (std::size_t c = 1; c < columns; ++c) {
    std::size_t r = 0;
    while (r < rows) {
      if (owner[r][c - 1] == owner[r][c]) {
        ++r;
        continue;
      }
      const std::size_t from = r;
      while (r < rows && owner[r][c - 1] != owner[r][c]) {
        ++r;
      }
      out.push_back(display::line(Layer::Dimensions, weights[1], {x(c), y(from)}, {x(c), y(r)}));
    }
  }
  out.push_back(display::rectangle(Layer::Dimensions, weights[0], topLeft[0], topLeft[1] - ys.back(), xs.back(), ys.back()));
  for (std::size_t r = 0; r < rows; ++r) {
    for (std::size_t c = 0; c < columns; ++c) {
      const Cell& cell = table.cells[r][c];
      if (cell.rows == 0 || cell.text.empty()) {
        continue;
      }
      const double left = x(c);
      const double right = x(c + cell.columns);
      const double middle = (y(r) + y(r + cell.rows)) / 2.0;
      const std::vector<std::string> lines = linesOf(cell.text);
      const double step = lineSpacing * cell.height;
      // The block of lines centred in the cell, each line standing on its foot.
      double foot = middle + step * static_cast<double>(lines.size() - 1) / 2.0 - cell.height / 2.0;
      for (const std::string& line : lines) {
        if (!line.empty()) {
          const double at = cell.align == Align::Left ? left + pad : cell.align == Align::Right ? right - pad : (left + right) / 2.0;
          const auto anchor = cell.align == Align::Left    ? display::Item::Anchor::Left
                              : cell.align == Align::Right ? display::Item::Anchor::Right
                                                           : display::Item::Anchor::Centre;
          out.push_back(display::text(Layer::Dimensions, line, {at, foot}, cell.height, 0.0, anchor));
        }
        foot -= step;
      }
    }
  }
}

Json cellBoxes(const Table& table, const Point& topLeft) {
  const std::vector<double> xs = offsets(table.widths);
  const std::vector<double> ys = offsets(table.heights);
  Json out = Json::array();
  for (std::size_t r = 0; r < table.heights.size(); ++r) {
    for (std::size_t c = 0; c < table.widths.size(); ++c) {
      const Cell& cell = table.cells[r][c];
      if (cell.rows == 0) {
        continue;
      }
      out.push_back({{"row", r},
                     {"column", c},
                     {"rows", cell.rows},
                     {"columns", cell.columns},
                     {"box", {topLeft[0] + xs[c], topLeft[1] - ys[r + cell.rows], topLeft[0] + xs[c + cell.columns], topLeft[1] - ys[r]}}});
    }
  }
  return out;
}

Json storedFrom(const Json& value) {
  if (!value.is_object()) {
    throw std::invalid_argument("a table is {columns: [width], rows: [height], cells: [{row, column, ...}]}");
  }
  for (const auto& [key, unused] : value.items()) {
    if (key != "columns" && key != "rows" && key != "cells") {
      throw std::invalid_argument("a table has no " + key);
    }
  }
  const Json& columns = value.contains("columns") ? value["columns"] : Json();
  const Json& rows = value.contains("rows") ? value["rows"] : Json();
  if (!columns.is_array() || !rows.is_array() || columns.empty() || rows.empty() || columns.size() * rows.size() > mostCells) {
    throw std::invalid_argument("a table has at least one column and one row, and at most 200 cells");
  }
  std::vector<double> widths;
  std::vector<double> heights;
  for (const Json& w : columns) {
    widths.push_back(sizeFrom(w, "the width of a column", 2.0, 500.0));
  }
  for (const Json& h : rows) {
    heights.push_back(sizeFrom(h, "the height of a row", 2.0, 200.0));
  }
  Table table = sized(widths, heights);
  Json given = value.value("cells", Json::array());
  if (!given.is_array()) {
    throw std::invalid_argument("the cells of a table are a list");
  }
  std::vector<std::vector<bool>> seen(heights.size(), std::vector<bool>(widths.size(), false));
  for (const Json& one : given) {
    if (!one.is_object()) {
      throw std::invalid_argument("a cell is {row, column, text?, align?, height?, rows?, columns?}");
    }
    for (const auto& [key, unused] : one.items()) {
      if (key != "row" && key != "column" && key != "text" && key != "align" && key != "height" && key != "rows" && key != "columns") {
        throw std::invalid_argument("a cell has no " + key);
      }
    }
    const std::size_t r = indexFrom(one.value("row", Json()), heights.size(), "the row of a cell");
    const std::size_t c = indexFrom(one.value("column", Json()), widths.size(), "the column of a cell");
    if (seen[r][c]) {
      throw std::invalid_argument("a cell is given once");
    }
    seen[r][c] = true;
    Cell& cell = table.cells[r][c];
    if (one.contains("text")) {
      cell.text = textOf(one["text"], "the text of a cell", longestText, mostLines);
    }
    if (one.contains("align")) {
      if (one["align"] != "left" && one["align"] != "centre" && one["align"] != "right") {
        throw std::invalid_argument("the alignment of a cell is left, centre or right");
      }
      const std::string align = one["align"].get<std::string>();
      cell.align = align == "left" ? Align::Left : align == "right" ? Align::Right : Align::Centre;
    }
    if (one.contains("height")) {
      cell.height = sizeFrom(one["height"], "the text height of a cell", 1.0, 20.0);
    }
  }
  // Merges after the texts, so that a text given in a cell a merge covers is refused rather than lost.
  for (const Json& one : given) {
    const std::size_t spanRows = one.contains("rows") ? indexFrom(one["rows"], 1000, "the rows a cell spans") : 1;
    const std::size_t spanColumns = one.contains("columns") ? indexFrom(one["columns"], 1000, "the columns a cell spans") : 1;
    if (spanRows != 1 || spanColumns != 1) {
      merge(table, one["row"].get<std::size_t>(), one["column"].get<std::size_t>(), spanRows, spanColumns);
    }
  }
  Json cells = Json::array();
  for (std::size_t r = 0; r < heights.size(); ++r) {
    for (std::size_t c = 0; c < widths.size(); ++c) {
      const Cell& cell = table.cells[r][c];
      if (cell.rows == 0) {
        if (seen[r][c] && (!cell.text.empty() || cell.align != Align::Centre || cell.height != 3.5)) {
          throw std::invalid_argument("a cell inside a merge has nothing of its own");
        }
        continue;
      }
      Json out = {{"row", r}, {"column", c}};
      if (!cell.text.empty()) {
        out["text"] = cell.text;
      }
      if (cell.align != Align::Centre) {
        out["align"] = cell.align == Align::Left ? "left" : "right";
      }
      if (cell.height != 3.5) {
        out["height"] = cell.height;
      }
      if (cell.rows != 1) {
        out["rows"] = cell.rows;
      }
      if (cell.columns != 1) {
        out["columns"] = cell.columns;
      }
      if (out.size() > 2) {
        cells.push_back(std::move(out));
      }
    }
  }
  return {{"columns", widths}, {"rows", heights}, {"cells", cells}};
}

Table fromStored(const Json& stored, const std::function<std::string(const std::string&)>& text) {
  Table table = sized(stored.at("columns").get<std::vector<double>>(), stored.at("rows").get<std::vector<double>>());
  for (const Json& one : stored.at("cells")) {
    Cell& cell = table.cells[one.at("row").get<std::size_t>()][one.at("column").get<std::size_t>()];
    cell.text = text(one.value("text", ""));
    const std::string align = one.value("align", "centre");
    cell.align = align == "left" ? Align::Left : align == "right" ? Align::Right : Align::Centre;
    cell.height = one.value("height", 3.5);
  }
  for (const Json& one : stored.at("cells")) {
    if (one.value("rows", 1U) != 1U || one.value("columns", 1U) != 1U) {
      merge(table, one["row"].get<std::size_t>(), one["column"].get<std::size_t>(), one.value("rows", 1U), one.value("columns", 1U));
    }
  }
  return table;
}

}  // namespace model::drawing::table

namespace model::drawing {

namespace {

constexpr double tablePad = 1.5;
constexpr std::size_t mostTemplates = 32;

table::Point originOf(const Json& value) { return holes::pointOf(value, "the origin of a tabular note, its upper left corner on the sheet,"); }

}  // namespace

bool tabularKind(const std::string& kind) { return kind == "tabularNote"; }

Json madeTabularNote(const Json& drawing, const Json& params, const Json* before) {
  for (const auto& [key, value] : params.items()) {
    const bool known = key == "doc" || key == "origin" || key == "table" || (before == nullptr && (key == "kind" || key == "sheet")) || (before != nullptr && key == "id");
    if (!known) {
      throw std::invalid_argument(std::string("a tabularNote ").append(before != nullptr && (key == "sheet" || key == "kind") ? "keeps its " : "has no ").append(key));
    }
  }
  Json a = before != nullptr ? *before : Json{{"kind", "tabularNote"}};
  if (before == nullptr) {
    a["sheet"] = holes::idOf(params.contains("sheet") ? params["sheet"] : Json(), "the sheet of a tabular note");
    holes::sheetOf(drawing, a["sheet"].get<std::uint32_t>());
    if (!params.contains("origin") || !params.contains("table")) {
      throw std::invalid_argument("a tabular note is placed with its origin and its table");
    }
  }
  if (params.contains("origin")) {
    a["origin"] = originOf(params["origin"]);
  }
  if (params.contains("table")) {
    a["table"] = table::storedFrom(params["table"]);
  }
  return a;
}

Json laidTabularNote(const Json& drawing, const Json& annotation, const TextReferences* references) {
  const std::uint32_t sheetId = annotation.at("sheet").get<std::uint32_t>();
  const Json sheet = holes::sheetOf(drawing, sheetId);
  const auto weights = display::weightsOf(sheet.at("width").get<double>(), sheet.at("height").get<double>());
  Json resolved = Json::array();
  Json unresolved = Json::array();
  const table::Table grid = table::fromStored(annotation.at("table"), [&](const std::string& text) {
    std::vector<std::string> unknown;
    std::string out = resolvedText(text, sheetId, references, unknown);
    for (const std::string& one : unknown) {
      unresolved.push_back(one);
    }
    return out;
  });
  for (const Json& cell : annotation["table"]["cells"]) {
    if (cell.contains("text")) {
      resolved.push_back(grid.cells[cell["row"].get<std::size_t>()][cell["column"].get<std::size_t>()].text);
    } else {
      resolved.push_back("");
    }
  }
  const table::Point corner = originOf(annotation.at("origin"));
  std::vector<display::Item> items;
  table::items(items, grid, corner, weights, tablePad);
  Json laid = annotation;
  laid["state"] = "upToDate";
  laid["texts"] = resolved;
  laid["unresolved"] = unresolved;
  laid["cells"] = table::cellBoxes(grid, corner);
  display::List list;
  list.items = items;
  laid["items"] = display::toJson(list)["items"];
  laid["box"] = holes::boxOf(items);
  return laid;
}

void checkTabularNote(const Json& drawing, const Json& annotation) {
  for (const auto& [key, value] : annotation.items()) {
    if (key != "id" && key != "kind" && key != "sheet" && key != "origin" && key != "table") {
      throw std::invalid_argument("a tabular note has no " + key);
    }
  }
  holes::sheetOf(drawing, holes::idOf(annotation.at("sheet"), "the sheet of a tabular note"));
  originOf(annotation.at("origin"));
  if (table::storedFrom(annotation.at("table")) != annotation["table"]) {
    throw std::invalid_argument("the table of a tabular note is not in its form");
  }
}

Json definedTemplate(Json drawing, const Json& note, const std::string& name) {
  if (note.value("kind", "") != "tabularNote") {
    throw std::invalid_argument("a title block is defined from a tabular note");
  }
  const std::string cleanName = table::textOf(Json(name), "the name of a title block", 64, 1);
  if (cleanName.empty()) {
    throw std::invalid_argument("a title block has a name");
  }
  Json& templates = drawing["titleBlocks"];
  if (!templates.is_array()) {
    templates = Json::array();
  }
  const auto same = std::find_if(templates.begin(), templates.end(), [&](const Json& one) { return one.at("name") == cleanName; });
  const Json defined = {{"name", cleanName}, {"table", note.at("table")}};
  if (same != templates.end()) {
    *same = defined;
  } else {
    if (templates.size() >= mostTemplates) {
      throw std::invalid_argument("a drawing keeps at most 32 title blocks");
    }
    templates.push_back(defined);
  }
  return drawing;
}

Json templateNote(const Json& drawing, const std::string& name, std::uint32_t sheet) {
  for (const Json& one : drawing.value("titleBlocks", Json::array())) {
    if (one.at("name") != name) {
      continue;
    }
    const Json described = holes::sheetOf(drawing, sheet);
    const table::Table grid = table::fromStored(one.at("table"));
    // ISO 5457: the frame 10 mm in from the edge of the sheet, the title block in its lower right corner.
    const table::Point topLeft{described.at("width").get<double>() - 10.0 - table::widthOf(grid), 10.0 + table::heightOf(grid)};
    return {{"kind", "tabularNote"}, {"sheet", sheet}, {"origin", topLeft}, {"table", one.at("table")}};
  }
  throw std::invalid_argument("the drawing has no title block named \"" + name + "\"");
}

void checkTemplates(const Json& drawing) {
  if (!drawing.contains("titleBlocks")) {
    return;
  }
  const Json& templates = drawing["titleBlocks"];
  if (!templates.is_array() || templates.size() > mostTemplates) {
    throw std::invalid_argument("the title blocks of a drawing are a list of at most 32");
  }
  std::set<std::string> names;
  for (const Json& one : templates) {
    if (!one.is_object() || one.size() != 2 || !one.contains("name") || !one.contains("table") || !names.insert(one["name"].get<std::string>()).second) {
      throw std::invalid_argument("a title block is {name, table}, its name unique");
    }
    if (table::storedFrom(one["table"]) != one["table"]) {
      throw std::invalid_argument("the table of a title block is not in its form");
    }
  }
}

}  // namespace model::drawing
