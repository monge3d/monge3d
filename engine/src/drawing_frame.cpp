// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

// The frame of a sheet (ISO 5457) and its title block (ISO 7200), after the
// title-block layout of decision 61.

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdio>
#include <ctime>
#include <optional>
#include <stdexcept>
#include <string>
#include <vector>

#include "drawing_export.hpp"
#include "drawing_lists.hpp"
#include "drawing_model.hpp"

namespace model::drawing {

namespace {

// The same on all four sides, the frame centred on the sheet: the maintainer's choice over ISO 5457's
// 20 mm filing margin, which left the frame off centre.
constexpr double margin = 10.0;
// The grid reference border stands this far outside the frame.
constexpr double band = 5.0;
constexpr double frameWidth = 0.7;
constexpr double fineWidth = 0.35;
constexpr double blockWidth = 180.0;
constexpr double blockHeight = 60.0;
constexpr double labelHeight = 2.5;
constexpr double dataHeight = 3.5;
// The sheet size in the band below the frame stands this far from the outer border.
constexpr double sizeInset = 2.5;
constexpr std::size_t longestValue = 64;

enum class Origin { Model, Sheet, System, Preference, Typed };
constexpr std::array<const char*, 5> originNames{"model", "sheet", "system", "preference", "typed"};

struct Field {
  const char* key;
  const char* en;
  const char* fr;
  // From the lower right corner of the frame, x to the left negative.
  double x0;
  double x1;
  double y0;
  double y1;
  double height;
  Origin origin;
  bool typed;
};

// ISO 7200 fields in the lower four rows, as FreeCAD's ISO 7200 template lays them out; the band
// on top holds what ISO 7200 leaves to practice.
constexpr std::array<Field, 19> fields{{
    {"material", "Material", "Matière", -180, -120, 48, 60, dataHeight, Origin::Model, true},
    {"mass", "Mass", "Masse", -120, -100, 48, 60, dataHeight, Origin::Model, false},
    {"generalTolerances", "General tolerances", "Tolérances générales", -100, -60, 48, 60, dataHeight, Origin::Preference, true},
    {"scale", "Scale", "Échelle", -60, -40, 48, 60, dataHeight, Origin::Sheet, false},
    {"projection", "Projection", "Projection", -40, -20, 48, 60, dataHeight, Origin::Sheet, false},
    {"size", "Size", "Format", -20, 0, 48, 60, dataHeight, Origin::Sheet, false},
    {"title", "Title", "Titre", -180, -100, 24, 48, 5.0, Origin::Model, true},
    {"supplementaryTitle", "Supplementary title", "Titre complémentaire", -180, -100, 24, 48, dataHeight, Origin::Typed, true},
    {"creator", "Created by", "Établi par", -100, -40, 36, 48, dataHeight, Origin::Typed, true},
    {"approver", "Approved by", "Approuvé par", -100, -40, 24, 36, dataHeight, Origin::Typed, true},
    {"owner", "Legal owner", "Propriétaire légal", -40, 0, 24, 48, dataHeight, Origin::Typed, true},
    {"documentType", "Document type", "Type de document", -180, -100, 12, 24, dataHeight, Origin::Model, true},
    {"drawingNumber", "Identification number", "Numéro d'identification", -100, -40, 12, 24, 5.0, Origin::Model, true},
    {"department", "Responsible department", "Service responsable", -40, 0, 12, 24, dataHeight, Origin::Typed, true},
    {"status", "Document status", "État du document", -180, -100, 0, 12, dataHeight, Origin::Typed, true},
    {"language", "Language", "Langue", -100, -80, 0, 12, dataHeight, Origin::Preference, true},
    {"dateOfIssue", "Date of issue", "Date d'émission", -80, -40, 0, 12, dataHeight, Origin::System, true},
    {"revision", "Revision", "Indice", -40, -20, 0, 12, dataHeight, Origin::Typed, true},
    {"sheet", "Sheet", "Feuille", -20, 0, 0, 12, dataHeight, Origin::System, false},
}};

const Field* fieldOf(const std::string& key) {
  const auto* found = std::find_if(fields.begin(), fields.end(), [&](const Field& one) { return key == one.key; });
  return found == fields.end() ? nullptr : &*found;
}

// A typed value equal to these is no value: the field shows its default.
Json constantDefault(const std::string& key) {
  if (key == "language") {
    return "en";
  }
  if (key == "generalTolerances") {
    return "ISO 2768-mK";
  }
  return nullptr;
}

std::size_t codePoints(const std::string& utf8) {
  return static_cast<std::size_t>(std::count_if(utf8.begin(), utf8.end(), [](char c) { return (static_cast<unsigned char>(c) & 0xc0U) != 0x80U; }));
}

bool isDate(const std::string& value) {
  if (value.size() != 10 || value[4] != '-' || value[7] != '-') {
    return false;
  }
  for (const std::size_t i : {0, 1, 2, 3, 5, 6, 8, 9}) {
    if (value[i] < '0' || value[i] > '9') {
      return false;
    }
  }
  const int year = std::stoi(value.substr(0, 4));
  const int month = std::stoi(value.substr(5, 2));
  const int day = std::stoi(value.substr(8, 2));
  if (month < 1 || month > 12) {
    return false;
  }
  const bool leap = (year % 4 == 0 && year % 100 != 0) || year % 400 == 0;
  constexpr std::array<int, 12> days{31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
  return day >= 1 && day <= days.at(static_cast<std::size_t>(month - 1)) + (month == 2 && leap ? 1 : 0);
}

struct BorderSetting {
  const char* key;
  Json value;
};

const std::array<BorderSetting, 6>& borderDefaults() {
  static const std::array<BorderSetting, 6> defaults{{{"zones", true},
                                                      {"zoneSize", 50.0},
                                                      {"centringMarks", true},
                                                      {"trimmingMarks", false},
                                                      {"sizeInBorder", true},
                                                      {"titleBlock", true}}};
  return defaults;
}

std::string scaleText(double scale) {
  const auto round = [](double value) { return display::number(std::round(value * 1e4) / 1e4); };
  return scale >= 1.0 ? round(scale) + ":1" : "1:" + round(1.0 / scale);
}

std::string massText(double kilograms) {
  std::array<char, 32> buffer{};
  const char* format = kilograms >= 100.0 ? "%.0f kg" : kilograms >= 10.0 ? "%.1f kg" : kilograms >= 1.0 ? "%.2f kg" : "%.3f kg";
  std::snprintf(buffer.data(), buffer.size(), format, kilograms);
  return buffer.data();
}

}  // namespace

Json bordersFrom(const Json& stored, const Json& given) {
  if (!given.is_object()) {
    throw std::invalid_argument("the borders of a sheet are an object");
  }
  Json merged = stored.is_object() ? stored : Json::object();
  // Documents saved when the frame had a metric graduation still name it: it is dropped, stored or given.
  merged.erase("graduation");
  for (const auto& [key, value] : given.items()) {
    const auto& defaults = borderDefaults();
    if (key == "graduation") {
      continue;
    }
    const auto* found = std::find_if(defaults.begin(), defaults.end(), [&](const BorderSetting& one) { return key == one.key; });
    if (found == defaults.end()) {
      throw std::invalid_argument("the borders of a sheet have no " + key);
    }
    if (key == "zoneSize") {
      if (!value.is_number() || value.get<double>() < 10.0 || value.get<double>() > 500.0) {
        throw std::invalid_argument("the size of a zone is from 10 to 500 millimetres");
      }
    } else if (!value.is_boolean()) {
      throw std::invalid_argument("the " + key + " of the borders of a sheet is true or false");
    }
    if (value == found->value) {
      merged.erase(key);
    } else {
      merged[key] = value;
    }
  }
  return merged;
}

Json bordersOf(const Json& sheet) {
  Json out = Json::object();
  const Json stored = sheet.value("borders", Json::object());
  for (const BorderSetting& one : borderDefaults()) {
    out[one.key] = stored.value(one.key, one.value);
  }
  return out;
}

Json updateTitleBlock(Json drawing, const Json& params) {
  for (const auto& [key, value] : params.items()) {
    if (key != "doc" && key != "fields") {
      throw std::invalid_argument("drawing.updateTitleBlock has no " + key);
    }
  }
  if (!params.contains("fields") || !params["fields"].is_object()) {
    throw std::invalid_argument("drawing.updateTitleBlock takes the fields to change as an object");
  }
  Json block = drawing.value("titleBlock", Json::object());
  for (const auto& [key, value] : params["fields"].items()) {
    const Field* field = fieldOf(key);
    if (field == nullptr) {
      throw std::invalid_argument("the title block has no field " + key);
    }
    if (!field->typed) {
      throw std::invalid_argument(std::string("the ") + field->en + " of the title block is not typed: it comes from the " + originNames.at(static_cast<std::size_t>(field->origin)));
    }
    if (key == "revision" && latestRevision(drawing)) {
      throw std::invalid_argument("the Revision of the title block follows the revision table: add a revision there");
    }
    if (key == "dateOfIssue" && value.is_null()) {
      // Cleared, the date becomes that of the day it was cleared, kept from then on.
      block[key] = today();
      continue;
    }
    if (value.is_null() || value == constantDefault(key)) {
      block.erase(key);
      continue;
    }
    if (!value.is_string() || codePoints(value.get<std::string>()) > longestValue) {
      throw std::invalid_argument(std::string("the ") + field->en + " of the title block is a text of at most 64 characters");
    }
    const std::string text = value.get<std::string>();
    if (key == "language" && text != "en" && text != "fr") {
      throw std::invalid_argument("the language of a title block is en or fr");
    }
    if (key == "dateOfIssue" && !text.empty() && !isDate(text)) {
      throw std::invalid_argument("a date of issue is written YYYY-MM-DD");
    }
    if (key != "supplementaryTitle" && text.find('\n') != std::string::npos) {
      throw std::invalid_argument(std::string("the ") + field->en + " of the title block is one line");
    }
    if (std::any_of(text.begin(), text.end(), [](char c) { return static_cast<unsigned char>(c) < 0x20 && c != '\n'; })) {
      throw std::invalid_argument(std::string("the ") + field->en + " of the title block holds a control character");
    }
    if (std::count(text.begin(), text.end(), '\n') > 1) {
      throw std::invalid_argument("the supplementary title has at most two lines");
    }
    block[key] = value;
  }
  if (block.empty()) {
    drawing.erase("titleBlock");
  } else {
    drawing["titleBlock"] = std::move(block);
  }
  return drawing;
}

void checkTitleBlock(const Json& drawing) {
  if (!drawing.contains("titleBlock")) {
    return;
  }
  if (updateTitleBlock(Json::object(), {{"fields", drawing["titleBlock"]}}).value("titleBlock", Json()) != drawing["titleBlock"]) {
    throw std::invalid_argument("the title block of this file cannot be read");
  }
}

std::string today() {
  const std::time_t now = std::time(nullptr);
  std::tm local{};
#ifdef _WIN32
  localtime_s(&local, &now);
#else
  localtime_r(&now, &local);
#endif
  std::array<char, 16> buffer{};
  std::strftime(buffer.data(), buffer.size(), "%Y-%m-%d", &local);
  return buffer.data();
}

Json titleBlockOf(const Json& drawing, const Json& sheet, const TitleContext& context) {
  const Json typed = drawing.value("titleBlock", Json::object());
  const std::string language = typed.value("language", "en");
  const bool french = language == "fr";
  Json out = {{"language", language}, {"fields", Json::array()}};
  // With a revision table, the revision is its last row, typed nowhere else.
  const std::optional<std::string> revised = latestRevision(drawing);
  for (const Field& field : fields) {
    const std::string key = field.key;
    Json value = "";
    Origin origin = field.origin;
    const bool followsTable = key == "revision" && revised.has_value();
    if (followsTable) {
      value = *revised;
      origin = Origin::System;
    } else if (typed.contains(key)) {
      value = typed[key];
      // The date of issue the system set when the drawing was made is kept like a typed one.
      origin = key == "dateOfIssue" ? Origin::System : Origin::Typed;
    } else if (key == "material") {
      value = context.material.empty() && context.defaultSteel && context.mass ? (french ? "Acier (par défaut)" : "Steel (default)") : context.material;
    } else if (key == "mass") {
      value = context.mass ? massText(*context.mass) : "";
    } else if (key == "generalTolerances" || key == "language") {
      value = constantDefault(key);
    } else if (key == "scale") {
      value = scaleText(sheet.value("scale", 1.0));
    } else if (key == "projection") {
      value = sheet.value("projection", "first");
    } else if (key == "size") {
      value = sheet.value("size", Json()).is_string()
                  ? sheet["size"].get<std::string>()
                  : display::number(sheet.value("width", 0.0)) + " x " + display::number(sheet.value("height", 0.0));
    } else if (key == "title") {
      value = context.partName;
    } else if (key == "documentType") {
      value = context.assembly ? (french ? "Dessin d'ensemble" : "Assembly drawing") : (french ? "Dessin de définition" : "Detail drawing");
    } else if (key == "drawingNumber") {
      value = context.documentName;
    } else if (key == "dateOfIssue") {
      value = today();
    } else if (key == "sheet") {
      value = std::to_string(sheet.value("index", 1)) + "/" + std::to_string(sheet.value("count", 1));
    }
    out["fields"].push_back({{"key", key},
                             {"label", french ? field.fr : field.en},
                             {"value", value},
                             {"origin", originNames.at(static_cast<std::size_t>(origin))},
                             {"default", originNames.at(static_cast<std::size_t>(field.origin))},
                             {"editable", field.typed && !followsTable}});
  }
  return out;
}

namespace display {

namespace {

// Shrunk to `room` when it runs longer, as a cell cannot grow.
Item fitted(Item item, double room) {
  const double advance = advanceOf(item.text, item.height);
  if (advance > room && advance > 0.0) {
    item.height *= room / advance;
  }
  return item;
}

std::string letters(std::size_t index) {
  static const std::string alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const std::string letter(1, alphabet.at(index % alphabet.size()));
  return index < alphabet.size() ? letter : letter + letter;
}

// ISO 5456-2: a truncated cone and its end view, capitals `h` high: the cone 2h long and 2h at its
// large end, h at its small end, the end view 0.2 x 2h away, on the right in first angle and on
// the left in third, the small end always towards it.
void projectionSymbol(List& list, Point at, double h, bool first) {
  const double large = 2.0 * h;
  const double gap = 0.2 * large;
  const double coneX = first ? at[0] : at[0] + large + gap;
  const Point centre{first ? at[0] + large + gap + large / 2.0 : at[0] + large / 2.0, at[1]};
  Item cone;
  cone.kind = Item::Kind::Polyline;
  cone.layer = Layer::Border;
  cone.width = h / 10.0;
  cone.points = {{coneX, at[1] + h / 2.0}, {coneX + large, at[1] + large / 2.0}, {coneX + large, at[1] - large / 2.0}, {coneX, at[1] - h / 2.0}};
  cone.closed = true;
  list.items.push_back(cone);
  list.items.push_back(circle(Layer::Border, h / 10.0, centre, large / 2.0));
  list.items.push_back(circle(Layer::Border, h / 10.0, centre, h / 2.0));
  // Axes, thin and continuous where ISO draws them chain thin: the writers have no chain line yet.
  const double axis = 0.18;
  const double left = std::min(coneX, centre[0] - large / 2.0) - 1.0;
  const double right = std::max(coneX + large, centre[0] + large / 2.0) + 1.0;
  list.items.push_back(line(Layer::Border, axis, {left, at[1]}, {right, at[1]}));
  list.items.push_back(line(Layer::Border, axis, {centre[0], at[1] - large / 2.0 - 0.5}, {centre[0], at[1] + large / 2.0 + 0.5}));
}

// ISO 5457: the lines run from the axes of the sheet every `size`; the zones at the ends take the
// rest, one narrower than half a zone merged into its neighbour. This gives ISO's 24 x 16 to 6 x 4.
// `columns` from the left edge of the zone band to its right, `rows` from its top down.
struct ZoneGrid {
  std::vector<double> columns;
  std::vector<double> rows;
};

ZoneGrid zoneGrid(double w, double h, double size) {
  const double cx = w / 2.0;
  const double cy = h / 2.0;
  const double left = margin - band;
  const double right = w - margin + band;
  const double bottom = margin - band;
  const double top = h - margin + band;
  const auto reach = [&](double from, double edge) {
    int k = 0;
    while (std::abs(edge - from) - size * (k + 1) >= size / 2.0) {
      ++k;
    }
    return k;
  };
  ZoneGrid grid{{left}, {top}};
  for (int k = -reach(cx, left); k <= reach(cx, right); ++k) {
    grid.columns.push_back(cx + size * k);
  }
  for (int k = reach(cy, top); k >= -reach(cy, bottom); --k) {
    grid.rows.push_back(cy + size * k);
  }
  grid.columns.push_back(right);
  grid.rows.push_back(bottom);
  return grid;
}

// `size` the text written in the last zone of the band below, empty when none.
void zones(List& list, double size, bool skipAxes, const std::string& sheetSize) {
  const double w = list.width;
  const double h = list.height;
  const double cx = w / 2.0;
  const double cy = h / 2.0;
  const double left = margin - band;
  const double right = w - margin + band;
  const double bottom = margin - band;
  const double top = h - margin + band;
  list.items.push_back(rectangle(Layer::Border, fineWidth, left, bottom, right - left, top - bottom));
  const ZoneGrid grid = zoneGrid(w, h, size);
  const std::vector<double>& columns = grid.columns;
  const std::vector<double>& rows = grid.rows;
  for (std::size_t i = 1; i + 1 < columns.size(); ++i) {
    const double x = columns[i];
    if (std::abs(x - cx) > 1e-9 || !skipAxes) {
      list.items.push_back(line(Layer::Border, fineWidth, {x, bottom}, {x, margin}));
      list.items.push_back(line(Layer::Border, fineWidth, {x, h - margin}, {x, top}));
    }
  }
  for (std::size_t j = 1; j + 1 < rows.size(); ++j) {
    const double y = rows[j];
    if (std::abs(y - cy) > 1e-9 || !skipAxes) {
      list.items.push_back(line(Layer::Border, fineWidth, {left, y}, {margin, y}));
      list.items.push_back(line(Layer::Border, fineWidth, {w - margin, y}, {right, y}));
    }
  }
  const double foot = (band - dataHeight) / 2.0;
  for (std::size_t i = 0; i + 1 < columns.size(); ++i) {
    const std::string label = std::to_string(i + 1);
    const double x = (columns[i] + columns[i + 1]) / 2.0;
    double below = x;
    if (i + 2 == columns.size() && !sheetSize.empty()) {
      // The last number keeps clear of the size written at the right end of its zone.
      const double room = right - sizeInset - advanceOf(sheetSize, dataHeight) - 1.0;
      if (x + advanceOf(label, dataHeight) / 2.0 > room) {
        below = (columns[i] + room) / 2.0;
      }
    }
    list.items.push_back(text(Layer::Text, label, {below, bottom + foot}, dataHeight, 0.0, Item::Anchor::Centre));
    list.items.push_back(text(Layer::Text, label, {x, h - margin + foot}, dataHeight, 0.0, Item::Anchor::Centre));
  }
  for (std::size_t j = 0; j + 1 < rows.size(); ++j) {
    const double y = (rows[j] + rows[j + 1]) / 2.0 - dataHeight / 2.0;
    list.items.push_back(text(Layer::Text, letters(j), {margin - band / 2.0, y}, dataHeight, 0.0, Item::Anchor::Centre));
    list.items.push_back(text(Layer::Text, letters(j), {w - margin + band / 2.0, y}, dataHeight, 0.0, Item::Anchor::Centre));
  }
}

void trimmingMarks(List& list) {
  // An L of two 10 x 5 bars in each corner, listed from its inner corner so that a fan of triangles covers it.
  const std::array<Point, 6> corner{{{5, 5}, {5, 10}, {0, 10}, {0, 0}, {10, 0}, {10, 5}}};
  for (const auto& [sx, sy] : std::array<Point, 4>{{{1, 1}, {-1, 1}, {1, -1}, {-1, -1}}}) {
    Item mark;
    mark.kind = Item::Kind::Fill;
    mark.layer = Layer::Border;
    for (const Point& p : corner) {
      mark.points.push_back({sx > 0 ? p[0] : list.width - p[0], sy > 0 ? p[1] : list.height - p[1]});
    }
    list.items.push_back(mark);
  }
}

void titleBlock(List& list, const Json& sheet) {
  const double right = list.width - margin;
  const double bottom = margin;
  const auto at = [&](double x, double y) { return Point{right + x, bottom + y}; };
  list.items.push_back(rectangle(Layer::Border, frameWidth, right - blockWidth, bottom, blockWidth, blockHeight));
  const auto rule = [&](double x0, double y0, double x1, double y1) { list.items.push_back(line(Layer::Border, fineWidth, at(x0, y0), at(x1, y1))); };
  for (const double y : {12.0, 24.0, 48.0}) {
    rule(-blockWidth, y, 0, y);
  }
  rule(-100, 36, -40, 36);
  rule(-100, 0, -100, 60);
  rule(-40, 0, -40, 60);
  rule(-120, 48, -120, 60);
  rule(-60, 48, -60, 60);
  rule(-20, 48, -20, 60);
  rule(-80, 0, -80, 12);
  rule(-20, 0, -20, 12);

  const Json block = sheet.value("titleBlock", Json::object());
  const Json values = block.value("values", Json::object());
  const bool french = block.value("language", "en") == "fr";
  for (const Field& field : fields) {
    const double room = field.x1 - field.x0 - 2.0;
    const std::string label = french ? field.fr : field.en;
    // The supplementary title goes under the title, in the same cell, without a label of its own.
    if (std::string(field.key) != "supplementaryTitle") {
      list.items.push_back(fitted(text(Layer::Text, label, at(field.x0 + 1.0, field.y1 - 1.0 - labelHeight), labelHeight, 0.0, Item::Anchor::Left), room));
    }
    const std::string key = field.key;
    if (key == "projection") {
      // At the height of the cell's label, so that 1 mm stays clear under it.
      projectionSymbol(list, at(field.x0 + (field.x1 - field.x0 - 2.2 * 2.0 * labelHeight) / 2.0, field.y0 + 3.75), labelHeight, sheet.value("projection", "first") == "first");
      continue;
    }
    std::string value;
    if (key == "scale") {
      value = scaleText(sheet.value("scale", 1.0));
    } else if (key == "sheet") {
      value = std::to_string(sheet.value("index", 1)) + "/" + std::to_string(sheet.value("count", 1));
    } else if (key == "size") {
      value = sheet.value("size", Json()).is_string() ? sheet["size"].get<std::string>() : number(list.width) + " x " + number(list.height);
    } else if (key == "title" && !values.contains("title")) {
      value = sheet.value("title", "");
    } else {
      value = values.value(key, "");
    }
    if (value.empty()) {
      continue;
    }
    const bool tall = field.y1 - field.y0 > 12.0;
    if (key == "supplementaryTitle") {
      // Two lines under the title.
      double foot = field.y1 - 1.0 - labelHeight - 2.0 - 5.0 - 2.0 - field.height;
      std::size_t start = 0;
      while (start <= value.size()) {
        const std::size_t end = std::min(value.find('\n', start), value.size());
        if (end > start) {
          list.items.push_back(fitted(text(Layer::Text, value.substr(start, end - start), at(field.x0 + 1.5, foot), field.height, 0.0, Item::Anchor::Left), room - 1.0));
        }
        foot -= field.height + 1.5;
        start = end + 1;
      }
      continue;
    }
    const double foot = tall ? field.y1 - 1.0 - labelHeight - 2.0 - field.height : field.y0 + (field.y1 - field.y0 - 1.0 - labelHeight - field.height) / 2.0;
    list.items.push_back(fitted(text(Layer::Text, value, at(field.x0 + 1.5, foot), field.height, 0.0, Item::Anchor::Left), room - 1.0));
  }
}

}  // namespace

}  // namespace display

std::string zoneAt(const Json& sheet, double width, double height, const std::array<double, 2>& point) {
  const Json borders = bordersOf(sheet);
  if (!borders["zones"].get<bool>()) {
    return "";
  }
  const display::ZoneGrid grid = display::zoneGrid(width, height, borders["zoneSize"].get<double>());
  // A point outside the band takes the zone nearest to it.
  std::size_t column = 0;
  while (column + 2 < grid.columns.size() && point[0] >= grid.columns[column + 1]) {
    ++column;
  }
  std::size_t row = 0;
  while (row + 2 < grid.rows.size() && point[1] < grid.rows[row + 1]) {
    ++row;
  }
  return display::letters(row) + std::to_string(column + 1);
}

namespace display {

void sheetFrame(List& list, const Json& sheet) {
  const double w = list.width;
  const double h = list.height;
  const double cx = w / 2.0;
  const double cy = h / 2.0;
  const Json borders = bordersOf(sheet);
  list.items.push_back(rectangle(Layer::Border, frameWidth, margin, margin, w - margin - margin, h - 2.0 * margin));
  const bool centring = borders["centringMarks"].get<bool>();
  const bool sizeShown = borders["sizeInBorder"].get<bool>() && sheet.value("size", Json()).is_string();
  if (borders["zones"].get<bool>()) {
    zones(list, borders["zoneSize"].get<double>(), centring, sizeShown ? sheet["size"].get<std::string>() : "");
  }
  if (centring) {
    // On the axes of the trimmed sheet, from the grid border 5 mm into the frame; the lower one
    // stops 1 mm into the frame when the title block lies across the axis, as on an A4 portrait.
    const bool under = borders["titleBlock"].get<bool>() && cx > w - margin - blockWidth;
    list.items.push_back(line(Layer::Border, frameWidth, {cx, margin - band}, {cx, under ? margin + 1.0 : margin + band}));
    list.items.push_back(line(Layer::Border, frameWidth, {cx, h - margin + band}, {cx, h - margin - band}));
    list.items.push_back(line(Layer::Border, frameWidth, {margin - band, cy}, {margin + band, cy}));
    list.items.push_back(line(Layer::Border, frameWidth, {w - margin + band, cy}, {w - margin - band, cy}));
  }
  if (borders["trimmingMarks"].get<bool>()) {
    trimmingMarks(list);
  }
  if (sizeShown) {
    list.items.push_back(text(Layer::Text, sheet["size"].get<std::string>(), {w - margin + band - sizeInset, margin - band + (band - dataHeight) / 2.0}, dataHeight, 0.0,
                              Item::Anchor::Right));
  }
  if (borders["titleBlock"].get<bool>()) {
    titleBlock(list, sheet);
  }
}

Json toJson(const List& list) {
  static constexpr std::array<const char*, 7> kinds{"line", "arc", "ellipse", "polyline", "arrow", "fill", "text"};
  static constexpr std::array<const char*, 3> anchors{"start", "middle", "end"};
  const double em = emPerCap();
  Json items = Json::array();
  for (const Item& item : list.items) {
    Json one = {{"kind", kinds.at(static_cast<std::size_t>(item.kind))}, {"layer", layerNames.at(static_cast<std::size_t>(item.layer))}};
    if (!item.color.empty()) {
      one["color"] = item.color;
    }
    if (!item.layerName.empty()) {
      one["layerName"] = item.layerName;
    }
    if (!item.rings.empty()) {
      one["rings"] = item.rings;
    }
    if (item.style != Item::LineStyle::Continuous) {
      one["dash"] = item.style == Item::LineStyle::Dashed ? "dashed" : "chain";
    }
    switch (item.kind) {
      case Item::Kind::Text:
        one["text"] = item.text;
        one["at"] = item.center;
        one["height"] = item.height;
        one["fontSize"] = item.height * em;
        one["angle"] = item.angle;
        one["anchor"] = anchors.at(static_cast<std::size_t>(item.anchor));
        break;
      case Item::Kind::Arc:
      case Item::Kind::Ellipse:
        one["width"] = item.width;
        one["center"] = item.center;
        one["radius"] = item.radius;
        one["minor"] = item.kind == Item::Kind::Ellipse ? item.minor : item.radius;
        one["rotation"] = item.rotation;
        one["startAngle"] = item.startAngle;
        one["endAngle"] = item.endAngle;
        break;
      default:
        one["width"] = item.width;
        one["points"] = item.points;
        one["closed"] = item.closed || item.kind == Item::Kind::Fill || item.kind == Item::Kind::Arrow;
    }
    items.push_back(std::move(one));
  }
  return {{"width", list.width}, {"height", list.height}, {"emPerCap", em}, {"items", std::move(items)}};
}

}  // namespace display
}  // namespace model::drawing
