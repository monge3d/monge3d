// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

// The Parts List of an assembly drawing and the balloons numbered from it.

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <functional>
#include <map>
#include <optional>
#include <numbers>
#include <set>
#include <stdexcept>
#include <string>
#include <vector>

#include "drawing_holes.hpp"
#include "drawing_lists.hpp"
#include "drawing_table.hpp"

namespace model::drawing {

namespace {

using Point = std::array<double, 2>;
using holes::idOf;
using holes::pointOf;

constexpr double capital = 3.5;
constexpr double rowHeight = 2.0 * capital;
constexpr double cellPad = 2.0;
constexpr std::size_t longestDescription = 64;
constexpr std::size_t longestPath = 64;
// ISO 6433: the item number larger than the dimensions, in a circle twice as wide.
constexpr double balloonRadius = 5.0;
constexpr double balloonText = 5.0;
constexpr double dotRadius = 0.6;
// Auto Balloon: how far out of the view the balloons stand, and how far apart at least.
constexpr double ringMargin = 12.0;
constexpr double ringSpacing = 2.0 * balloonRadius + 2.0;

std::string scopeOf(const Json& annotation) { return annotation.value("scope", "allLevels"); }

std::string scopeFrom(const Json& value) {
  if (value == "allLevels" || value == "topLevelOnly" || value == "leavesOnly") {
    return value.get<std::string>();
  }
  throw std::invalid_argument("the scope of a parts list is allLevels, topLevelOnly or leavesOnly");
}

std::size_t codePoints(const std::string& utf8) {
  return static_cast<std::size_t>(std::count_if(utf8.begin(), utf8.end(), [](char c) { return (static_cast<unsigned char>(c) & 0xc0U) != 0x80U; }));
}

std::string lineFrom(const Json& value, const char* what, std::size_t longest) {
  if (!value.is_string() || codePoints(value.get<std::string>()) > longest) {
    throw std::invalid_argument(std::string(what) + " is a text of at most " + std::to_string(longest) + " characters");
  }
  const auto& text = value.get_ref<const std::string&>();
  if (std::any_of(text.begin(), text.end(), [](char c) { return static_cast<unsigned char>(c) < 0x20 || c == 0x7f; })) {
    throw std::invalid_argument(std::string(what) + " is one line without control characters");
  }
  return text;
}

// A name or material as a row writes it: one line, at most 256 characters.
std::string cleaned(std::string text) {
  std::replace_if(text.begin(), text.end(), [](char c) { return static_cast<unsigned char>(c) < 0x20 || c == 0x7f; }, ' ');
  std::size_t count = 0;
  for (std::size_t i = 0; i < text.size(); ++i) {
    if ((static_cast<unsigned char>(text[i]) & 0xc0U) != 0x80U && ++count > 256) {
      text.resize(i);
      break;
    }
  }
  return text;
}

const Json* annotationOfKind(const Json& drawing, const char* kind) {
  if (drawing.contains("annotations")) {
    for (const Json& one : drawing["annotations"]) {
      if (one.at("kind") == kind) {
        return &one;
      }
    }
  }
  return nullptr;
}

// The rows of the parts list of the drawing as the assembly is now.
const Json& currentRows(const Json& drawing, const Structure* structure) {
  const Json* list = annotationOfKind(drawing, "partsList");
  if (list == nullptr) {
    throw std::invalid_argument("a balloon numbers an item of the parts list: add a parts list first");
  }
  if (structure == nullptr) {
    throw std::invalid_argument("balloons are numbered by the session");
  }
  return structure->rows(scopeOf(*list));
}

// The rows a parts list keeps, written when it is made or changed, for when the assembly is not there.
Json keptRows(const Json& rows) {
  if (!rows.is_array() || rows.size() > 10000) {
    throw std::invalid_argument("the rows a parts list keeps are a list");
  }
  Json out = Json::array();
  for (const Json& row : rows) {
    const Json& item = row.at("item");
    const Json& quantity = row.at("quantity");
    if (!item.is_number_unsigned() || !quantity.is_number_unsigned() || item.get<std::uint64_t>() == 0 || item.get<std::uint64_t>() > 100000 ||
        quantity.get<std::uint64_t>() > 1000000) {
      throw std::invalid_argument("the item and quantity of a row are whole numbers");
    }
    out.push_back({{"item", item},
                   {"part", lineFrom(row.at("part"), "the part of a row", 256)},
                   {"name", lineFrom(row.at("name"), "the name of a part", 256)},
                   {"quantity", quantity},
                   {"material", lineFrom(row.at("material"), "the material of a part", 256)}});
  }
  return out;
}

// The rows a parts list shows: counted now, or, its master not loaded, those it keeps (`retained`).
Json partsRows(const Json& list, const Structure* structure, bool* retained) {
  try {
    if (structure == nullptr) {
      throw std::invalid_argument("no structure");
    }
    return keptRows(structure->rows(scopeOf(list)));
  } catch (const kernel::GeometryFault&) {
    throw;
  } catch (const std::exception&) {
    if (retained != nullptr) {
      *retained = true;
    }
    return list.value("rows", Json::array());
  }
}

Json descriptionsFrom(const Json& stored, const Json& given) {
  if (!given.is_object() || given.size() > 10000) {
    throw std::invalid_argument("the descriptions of a parts list are an object of texts by part");
  }
  Json out = stored.is_object() ? stored : Json::object();
  for (const auto& [part, text] : given.items()) {
    if (part.empty() || part.size() > 256) {
      throw std::invalid_argument("a description is given for a part by its identity");
    }
    if (text.is_null() || text == "") {
      out.erase(part);
    } else {
      out[part] = lineFrom(text, "the description of a part", longestDescription);
    }
  }
  return out;
}

const char* partsHeader(int column, const std::string& language) {
  static const std::array<const char*, 5> english{"ITEM", "QTY", "PART NAME", "MATERIAL", "DESCRIPTION"};
  static const std::array<const char*, 5> french{"REP.", "QTÉ", "DÉSIGNATION", "MATIÈRE", "OBSERVATIONS"};
  return language == "fr" ? french.at(column) : english.at(column);
}

constexpr std::array<const char*, 5> builtinColumns{"item", "quantity", "name", "material", "description"};
constexpr std::size_t mostColumns = 12;

int builtinIndex(const std::string& key) {
  const auto at = std::find(builtinColumns.begin(), builtinColumns.end(), key);
  return at == builtinColumns.end() ? -1 : static_cast<int>(at - builtinColumns.begin());
}

// The columns of a parts list in their stored form: [{key, title?}] for the five of ISO 7573, [{title,
// values?}] for a column of the user, its texts typed by part identity as the descriptions are.
Json columnsFrom(const Json& value) {
  if (!value.is_array() || value.empty() || value.size() > mostColumns) {
    throw std::invalid_argument("the columns of a parts list are a list of 1 to 12");
  }
  Json out = Json::array();
  std::set<std::string> keys;
  for (const Json& one : value) {
    if (!one.is_object()) {
      throw std::invalid_argument("a column of a parts list is {key, title?} or {title, values?}");
    }
    Json column = Json::object();
    for (const auto& [key, unused] : one.items()) {
      if (key != "key" && key != "title" && key != "values") {
        throw std::invalid_argument("a column of a parts list has no " + key);
      }
    }
    if (one.contains("key")) {
      const std::string key = one["key"].is_string() ? one["key"].get<std::string>() : "";
      if (builtinIndex(key) < 0) {
        throw std::invalid_argument("the key of a column is item, quantity, name, material or description");
      }
      if (!keys.insert(key).second) {
        throw std::invalid_argument("a column of a parts list is shown once");
      }
      if (one.contains("values")) {
        throw std::invalid_argument("only a column of the user has values typed by part");
      }
      column["key"] = key;
    } else if (!one.contains("title") || one["title"] == "") {
      throw std::invalid_argument("a column of the user has a title");
    }
    if (one.contains("title") && one["title"] != "") {
      column["title"] = lineFrom(one["title"], "the title of a column", 32);
    }
    if (one.contains("values")) {
      Json values = descriptionsFrom(Json::object(), one["values"]);
      if (!values.empty()) {
        column["values"] = std::move(values);
      }
    }
    out.push_back(std::move(column));
  }
  return out;
}

Json defaultColumns() {
  Json out = Json::array();
  for (const char* key : builtinColumns) {
    out.push_back({{"key", key}});
  }
  return out;
}

Json sortFrom(const Json& value, std::size_t columns) {
  if (!value.is_object() || !value.contains("column") || !value["column"].is_number_unsigned() || value["column"].get<std::size_t>() >= columns ||
      (value.contains("descending") && !value["descending"].is_boolean()) || value.size() != (value.contains("descending") ? 2U : 1U)) {
    throw std::invalid_argument("the sort of a parts list is {column, descending?}, a column it shows");
  }
  Json out = {{"column", value["column"]}};
  if (value.value("descending", false)) {
    out["descending"] = true;
  }
  return out;
}

Json madePartsList(const Json& drawing, const Json& params, const Structure* structure, const Json* before) {
  for (const auto& [key, value] : params.items()) {
    const bool known = key == "doc" || key == "origin" || key == "scope" || key == "descriptions" || key == "columns" || key == "sort" ||
                       (before == nullptr && (key == "kind" || key == "sheet")) ||
                       (before != nullptr && key == "id");
    if (!known) {
      throw std::invalid_argument(std::string("a partsList ").append(before != nullptr && (key == "sheet" || key == "kind") ? "keeps its " : "has no ").append(key));
    }
  }
  if (structure == nullptr) {
    throw std::invalid_argument("parts lists are made by the session");
  }
  Json a = before != nullptr ? *before : Json{{"kind", "partsList"}};
  if (before == nullptr) {
    if (annotationOfKind(drawing, "partsList") != nullptr) {
      throw std::invalid_argument("the drawing has a parts list already");
    }
    a["sheet"] = idOf(params.contains("sheet") ? params["sheet"] : Json(), "the sheet of a parts list");
    holes::sheetOf(drawing, a["sheet"].get<std::uint32_t>());
  }
  if (params.contains("scope")) {
    if (params["scope"].is_null() || scopeFrom(params["scope"]) == "allLevels") {
      a.erase("scope");
    } else {
      a["scope"] = params["scope"];
    }
  }
  if (params.contains("origin")) {
    if (params["origin"].is_null()) {
      a.erase("origin");
    } else {
      a["origin"] = pointOf(params["origin"], "the origin of a parts list, its lower right corner on the sheet,");
    }
  }
  if (params.contains("descriptions")) {
    a["descriptions"] = descriptionsFrom(a.value("descriptions", Json::object()), params["descriptions"]);
    if (a["descriptions"].empty()) {
      a.erase("descriptions");
    }
  }
  if (params.contains("columns")) {
    if (params["columns"].is_null() || columnsFrom(params["columns"]) == defaultColumns()) {
      a.erase("columns");
    } else {
      a["columns"] = columnsFrom(params["columns"]);
    }
    // A sort on a column taken away goes with it.
    if (a.contains("sort") && a["sort"]["column"].get<std::size_t>() >= a.value("columns", defaultColumns()).size()) {
      a.erase("sort");
    }
  }
  if (params.contains("sort")) {
    if (params["sort"].is_null()) {
      a.erase("sort");
    } else {
      a["sort"] = sortFrom(params["sort"], a.value("columns", defaultColumns()).size());
    }
  }
  if (before == nullptr) {
    if (structure->occurrences().at("occurrences").empty()) {
      throw std::invalid_argument("a parts list is made of an assembly: the master part of the drawing holds no component");
    }
    a["rows"] = keptRows(structure->rows(scopeOf(a)));
  } else {
    // A parts list whose assembly is not loaded is still moved, keeping the rows it last kept.
    a["rows"] = partsRows(a, structure, nullptr);
  }
  return a;
}

Json laidPartsList(const Json& drawing, const Json& annotation, const Structure* structure) {
  const std::uint32_t sheetId = annotation.at("sheet").get<std::uint32_t>();
  const Json sheet = holes::sheetOf(drawing, sheetId);
  const auto weights = display::weightsOf(sheet.at("width").get<double>(), sheet.at("height").get<double>());
  const std::string language = languageOf(drawing);
  // A master emptied of its components lists nothing; only one not loaded is written from the rows kept.
  bool retained = false;
  const Json rows = partsRows(annotation, structure, &retained);
  const Json descriptions = annotation.value("descriptions", Json::object());
  const Json columns = annotation.value("columns", defaultColumns());
  Grid grid;
  // ISO 7573 on an A4 or larger: the five columns as wide as the title block, 180.
  static const std::array<double, 5> least{15.0, 15.0, 60.0, 45.0, 45.0};
  for (const Json& column : columns) {
    const int builtin = builtinIndex(column.value("key", ""));
    grid.header.push_back(column.contains("title") ? column["title"].get<std::string>() : std::string(partsHeader(builtin, language)));
    grid.least.push_back(builtin >= 0 ? least.at(static_cast<std::size_t>(builtin)) : 30.0);
    grid.left.push_back(builtin < 0 || builtin >= 2);
  }
  Json parts = Json::array();
  std::vector<std::vector<std::string>> cells;
  for (const Json& row : rows) {
    const std::string part = row.at("part").get<std::string>();
    const std::string description = descriptions.value(part, "");
    const std::array<std::string, 5> builtins{std::to_string(row.at("item").get<std::uint64_t>()), std::to_string(row.at("quantity").get<std::uint64_t>()),
                                              row.at("name").get<std::string>(), row.at("material").get<std::string>(), description};
    std::vector<std::string> texts;
    for (const Json& column : columns) {
      const int builtin = builtinIndex(column.value("key", ""));
      texts.push_back(builtin >= 0 ? builtins.at(static_cast<std::size_t>(builtin)) : column.value("values", Json::object()).value(part, ""));
    }
    parts.push_back({{"item", row["item"]}, {"quantity", row["quantity"]}, {"name", row["name"]}, {"material", row["material"]}, {"description", description}, {"part", part}, {"cells", texts}});
    cells.push_back(std::move(texts));
  }
  // Sorted for reading, the items keeping their numbers so that the balloons still name their rows.
  if (annotation.contains("sort")) {
    const std::size_t by = annotation["sort"]["column"].get<std::size_t>();
    const bool descending = annotation["sort"].value("descending", false);
    const int builtin = builtinIndex(columns.at(by).value("key", ""));
    const bool numeric = builtin == 0 || builtin == 1;
    std::vector<std::size_t> order(cells.size());
    for (std::size_t i = 0; i < order.size(); ++i) {
      order[i] = i;
    }
    std::stable_sort(order.begin(), order.end(), [&](std::size_t a, std::size_t b) {
      const std::string& x = cells[descending ? b : a][by];
      const std::string& y = cells[descending ? a : b][by];
      return numeric ? std::stoull(x) < std::stoull(y) : x < y;
    });
    Json sortedParts = Json::array();
    std::vector<std::vector<std::string>> sortedCells;
    for (const std::size_t i : order) {
      sortedParts.push_back(parts[i]);
      sortedCells.push_back(cells[i]);
    }
    parts = std::move(sortedParts);
    cells = std::move(sortedCells);
  }
  grid.rows = cells;
  const Point corner = annotation.contains("origin") ? pointOf(annotation["origin"], "the origin of a parts list") : stackedCorner(drawing, sheetId, "partsList", structure);
  std::vector<display::Item> items;
  gridItems(items, grid, corner, weights);
  Json laid = {{"kind", "partsList"},
               {"sheet", sheetId},
               {"state", retained ? "retained" : "upToDate"},
               {"origin", corner},
               {"placed", annotation.contains("origin")},
               {"scope", scopeOf(annotation)},
               {"columns", grid.header},
               {"columnFields", columns},
               {"parts", parts}};
  if (annotation.contains("sort")) {
    laid["sort"] = annotation["sort"];
  }
  if (annotation.contains("id")) {
    laid["id"] = annotation["id"];
  }
  display::List list;
  list.items = items;
  laid["items"] = display::toJson(list)["items"];
  laid["box"] = holes::boxOf(items);
  return laid;
}

void checkPartsList(const Json& drawing, const Json& annotation) {
  for (const auto& [key, value] : annotation.items()) {
    if (key != "id" && key != "kind" && key != "sheet" && key != "origin" && key != "scope" && key != "descriptions" && key != "rows" && key != "columns" &&
        key != "sort") {
      throw std::invalid_argument("a parts list has no " + key);
    }
  }
  holes::sheetOf(drawing, idOf(annotation.at("sheet"), "the sheet of a parts list"));
  if (annotation.contains("origin")) {
    pointOf(annotation["origin"], "an origin");
  }
  if (annotation.contains("scope") && scopeFrom(annotation["scope"]) == "allLevels") {
    throw std::invalid_argument("the default scope of a parts list is not kept");
  }
  if (annotation.contains("descriptions") && descriptionsFrom(Json::object(), annotation["descriptions"]) != annotation["descriptions"]) {
    throw std::invalid_argument("the descriptions of a parts list are not in their form");
  }
  if (annotation.contains("columns") && (columnsFrom(annotation["columns"]) != annotation["columns"] || annotation["columns"] == defaultColumns())) {
    throw std::invalid_argument("the columns of a parts list are not in their form");
  }
  if (annotation.contains("sort") && sortFrom(annotation["sort"], annotation.value("columns", defaultColumns()).size()) != annotation["sort"]) {
    throw std::invalid_argument("the sort of a parts list is not in its form");
  }
  if (keptRows(annotation.at("rows")) != annotation["rows"]) {
    throw std::invalid_argument("the rows a parts list keeps are not in their form");
  }
}

// The occurrence path of what a leader's reference names: an edge or the face of a silhouette.
Json occurrenceOf(const Json& reference) {
  const Json& source = reference.at("source");
  const Json* named = &source;
  if (source.contains("silhouette")) {
    named = &source["silhouette"].at("face");
  }
  if (!named->is_object() || !named->contains("occurrence") || !(*named)["occurrence"].is_array() || (*named)["occurrence"].empty()) {
    throw std::invalid_argument("a balloon points at a component: the curve picked is of no component of the drawing");
  }
  return (*named)["occurrence"];
}

Json pathFrom(const Json& value) {
  if (!value.is_array() || value.empty() || value.size() > longestPath) {
    throw std::invalid_argument("the occurrence of a balloon is a list of component ids");
  }
  for (const Json& id : value) {
    idOf(id, "a component of an occurrence");
  }
  return value;
}

Point plus(const Point& a, const Point& b) { return {a[0] + b[0], a[1] + b[1]}; }
Point minus(const Point& a, const Point& b) { return {a[0] - b[0], a[1] - b[1]}; }
Point times(const Point& a, double s) { return {a[0] * s, a[1] * s}; }
Point unit(const Point& a) {
  const double l = std::hypot(a[0], a[1]);
  return l < 1e-12 ? Point{0.0, 1.0} : times(a, 1.0 / l);
}

// Where a leader of Auto Balloon ends on a curve of the view, on the sheet: the middle of a line, the
// point of a circle facing away from the middle of the view.
Point anchorOn(const Json& curve, const Point& middle) {
  const std::string type = curve.at("type").get<std::string>();
  const Point start = curve.at("start").get<Point>();
  const Point end = curve.at("end").get<Point>();
  if (type == "line") {
    return times(plus(start, end), 0.5);
  }
  if (type == "circle") {
    const Point c = curve.at("center").get<Point>();
    const double r = curve.at("radius").get<double>();
    const double from = curve.at("startAngle").get<double>();
    const double to = curve.at("endAngle").get<double>();
    const Point away = minus(c, middle);
    double angle = std::hypot(away[0], away[1]) < 1e-9 ? 90.0 : std::atan2(away[1], away[0]) * 180.0 / std::numbers::pi;
    while (angle < from) {
      angle += 360.0;
    }
    if (angle > to) {
      angle = (from + to) / 2.0;
    }
    const double a = angle * std::numbers::pi / 180.0;
    return {c[0] + r * std::cos(a), c[1] + r * std::sin(a)};
  }
  return start;
}

// How well a curve carries the leader of a balloon: lines and circles first, the longest of them.
double preference(const Json& curve) {
  const std::string type = curve.at("type").get<std::string>();
  const double length = curve.value("length", 0.0);
  return (type == "line" || type == "circle") ? 1e6 + length : length;
}

// A point of the rectangle [x0, x1] x [y0, y1] from its distance along the outline, counterclockwise from its lower left corner.
Point onOutline(double t, double x0, double y0, double x1, double y1) {
  const double w = x1 - x0;
  const double h = y1 - y0;
  const double perimeter = 2.0 * (w + h);
  t = std::fmod(std::fmod(t, perimeter) + perimeter, perimeter);
  if (t < w) {
    return {x0 + t, y0};
  }
  if (t < w + h) {
    return {x1, y0 + t - w};
  }
  if (t < 2.0 * w + h) {
    return {x1 - (t - w - h), y1};
  }
  return {x0, y1 - (t - 2.0 * w - h)};
}

// Where the ray from `from` along `d` leaves the rectangle, as a distance along its outline.
double outlineAt(const Point& from, const Point& d, double x0, double y0, double x1, double y1) {
  double s = 1e18;
  if (d[0] > 1e-12) {
    s = std::min(s, (x1 - from[0]) / d[0]);
  } else if (d[0] < -1e-12) {
    s = std::min(s, (x0 - from[0]) / d[0]);
  }
  if (d[1] > 1e-12) {
    s = std::min(s, (y1 - from[1]) / d[1]);
  } else if (d[1] < -1e-12) {
    s = std::min(s, (y0 - from[1]) / d[1]);
  }
  const Point p = plus(from, times(d, s));
  const double w = x1 - x0;
  const double h = y1 - y0;
  const double e = 1e-9;
  if (std::abs(p[1] - y0) < e) {
    return p[0] - x0;
  }
  if (std::abs(p[0] - x1) < e) {
    return w + (p[1] - y0);
  }
  if (std::abs(p[1] - y1) < e) {
    return w + h + (x1 - p[0]);
  }
  return 2.0 * w + h + (y1 - p[1]);
}

}  // namespace

const Json& Structure::occurrences() const {
  if (!walked_) {
    walked_ = walk();
  }
  return *walked_;
}

const Json& Structure::rows(const std::string& scope) const {
  const auto found = rows_.find(scope);
  if (found != rows_.end()) {
    return found->second;
  }
  return rows_.emplace(scope, partRows(occurrences(), scope)).first->second;
}

Json structureOf(const Document& drawing, const assembly::Parts& parts) {
  const Json& tree = drawing.assembly();
  if (!tree.is_object() || !tree.contains("components") || tree["components"].empty()) {
    throw std::invalid_argument("the drawing shows no part");
  }
  const Json& masterComponent = tree["components"][0];
  const Document* master = parts.find(masterComponent.at("part").get<std::string>());
  if (master == nullptr || masterComponent.value("suppressed", false)) {
    throw std::invalid_argument("the master part of the drawing is not loaded or is suppressed");
  }
  const auto described = [](const Document* document, const Json& component, std::vector<std::uint32_t> path) {
    std::string name = document != nullptr ? document->name() : "";
    if (name.empty()) {
      name = component.value("partName", component.value("name", ""));
    }
    bool assembled = false;
    std::string material;
    if (document != nullptr) {
      const Json& own = document->assembly();
      assembled = own.is_object() && own.contains("components") && !own["components"].empty();
      // The material of the part when its bodies say one and the same, as the title block takes it.
      std::set<std::string> materials;
      for (const Body& body : document->bodies()) {
        materials.insert(body.material);
      }
      if (materials.size() == 1) {
        material = *materials.begin();
      }
    }
    return Json{{"path", std::move(path)}, {"part", component.at("part")}, {"name", cleaned(name)}, {"assembly", assembled},
                {"material", cleaned(material)}, {"loaded", document != nullptr}};
  };
  // The components as they are kept, not as `assembly::walk` shows them: it leaves out what is not loaded
  // and what a reference set hides, which a parts list counts. The arrangement a subassembly is used in
  // is not looked at: a component it alone suppresses is counted (provisional).
  Json occurrences = Json::array();
  std::vector<std::string> stack{masterComponent.at("part").get<std::string>()};
  const std::function<void(const Document&, const std::vector<std::uint32_t>&)> visit = [&](const Document& holder, const std::vector<std::uint32_t>& at) {
    const Json& own = holder.assembly();
    if (!own.is_object() || !own.contains("components") || stack.size() > 64) {
      return;
    }
    for (const Json& component : own["components"]) {
      if (component.value("suppressed", false) || component.value("referenceOnly", false)) {
        continue;
      }
      const std::string identity = component.at("part").get<std::string>();
      std::vector<std::uint32_t> path = at;
      path.push_back(component.at("id").get<std::uint32_t>());
      const Document* document = parts.find(identity);
      // A part met again under itself is counted once there, its tree not entered again.
      const bool looped = std::find(stack.begin(), stack.end(), identity) != stack.end();
      occurrences.push_back(described(document, component, path));
      if (document != nullptr && !looped) {
        stack.push_back(identity);
        visit(*document, path);
        stack.pop_back();
      }
    }
  };
  const std::vector<std::uint32_t> masterPath{masterComponent.at("id").get<std::uint32_t>()};
  visit(*master, masterPath);
  return {{"master", described(master, masterComponent, masterPath)}, {"occurrences", std::move(occurrences)}};
}

Json partRows(const Json& structure, const std::string& scope) {
  Json rows = Json::array();
  std::map<std::string, std::size_t> index;
  for (const Json& one : structure.at("occurrences")) {
    const std::size_t depth = one.at("path").size();
    if ((scope == "topLevelOnly" && depth != 2) || (scope == "leavesOnly" && one.at("assembly").get<bool>())) {
      continue;
    }
    const std::string part = one.at("part").get<std::string>();
    const auto [at, fresh] = index.emplace(part, rows.size());
    if (fresh) {
      rows.push_back({{"item", rows.size() + 1},
                      {"part", part},
                      {"name", one.at("name")},
                      {"quantity", 0U},
                      {"material", one.at("material")},
                      {"assembly", one.at("assembly")},
                      {"paths", Json::array()}});
    }
    Json& row = rows[at->second];
    row["quantity"] = row["quantity"].get<std::uint64_t>() + 1;
    row["paths"].push_back(one["path"]);
  }
  return rows;
}

const Json* rowOf(const Json& rows, const Json& occurrence) {
  const Json* best = nullptr;
  std::size_t longest = 0;
  for (const Json& row : rows) {
    for (const Json& path : row.at("paths")) {
      if (path.size() > occurrence.size() || path.size() <= longest) {
        continue;
      }
      if (std::equal(path.begin(), path.end(), occurrence.begin())) {
        best = &row;
        longest = path.size();
      }
    }
  }
  return best;
}

void gridItems(std::vector<display::Item>& items, const Grid& grid, const std::array<double, 2>& corner, const std::array<double, 2>& weights) {
  const std::size_t columns = grid.header.size();
  // Read upwards: the header is the bottom row, the first row of `grid.rows` stands on it.
  table::Table laid = table::sized(grid.least, std::vector<double>(grid.rows.size() + 1, rowHeight));
  const auto fill = [&](std::size_t row, const std::vector<std::string>& texts) {
    for (std::size_t c = 0; c < columns; ++c) {
      table::Cell& cell = laid.cells[row][c];
      cell.text = texts.at(c);
      cell.height = capital;
      cell.align = grid.left.at(c) ? table::Align::Left : table::Align::Centre;
    }
  };
  for (std::size_t r = 0; r < grid.rows.size(); ++r) {
    fill(grid.rows.size() - 1 - r, grid.rows[r]);
  }
  fill(grid.rows.size(), grid.header);
  if (!grid.rows.empty()) {
    laid.thickBelow.insert(grid.rows.size() - 1);
  }
  table::fit(laid, cellPad);
  table::items(items, laid, {corner[0] - table::widthOf(laid), corner[1] + table::heightOf(laid)}, weights, cellPad);
}

std::array<double, 2> stackedCorner(const Json& drawing, std::uint32_t sheet, const std::string& kind, const Structure* structure) {
  // Against the right of the frame (ISO 5457, 10 mm) on the title block (ISO 7200, 60 high).
  const Json described = holes::sheetOf(drawing, sheet);
  const bool block = bordersOf(described).value("titleBlock", true);
  Point corner{described.at("width").get<double>() - 10.0, block ? 70.0 : 10.0};
  for (const char* below : {"partsList", "revisionTable"}) {
    if (kind == below) {
      break;
    }
    for (const Json& one : drawing.value("annotations", Json::array())) {
      if (one.at("kind") != below || one.contains("origin") || one.at("sheet") != sheet) {
        continue;
      }
      std::size_t rows = 0;
      if (one.at("kind") == "partsList") {
        try {
          rows = partsRows(one, structure, nullptr).size();
        } catch (const kernel::GeometryFault&) {
          throw;
        } catch (const std::exception&) {
          rows = one.value("rows", Json::array()).size();
        }
      } else {
        rows = one.value("revisions", Json::array()).size();
      }
      corner[1] += rowHeight * static_cast<double>(rows + 1);
    }
  }
  return corner;
}

bool listKind(const std::string& kind) { return kind == "partsList" || kind == "revisionTable"; }

Json madeList(const Json& drawing, const Json& params, const Structure* structure, const Json* before) {
  const std::string kind = before != nullptr ? before->at("kind").get<std::string>() : params.at("kind").get<std::string>();
  return kind == "partsList" ? madePartsList(drawing, params, structure, before) : madeRevisionTable(drawing, params, before);
}

Json laidList(const Json& drawing, const Json& annotation, const Structure* structure) {
  return annotation.at("kind") == "partsList" ? laidPartsList(drawing, annotation, structure) : laidRevisionTable(drawing, annotation, structure);
}

void checkList(const Json& drawing, const Json& annotation) {
  const Json& all = drawing.at("annotations");
  if (std::count_if(all.begin(), all.end(), [&](const Json& one) { return one.at("kind") == annotation.at("kind"); }) > 1) {
    throw std::invalid_argument("a drawing holds one parts list and one revision table at most");
  }
  if (annotation.at("kind") == "partsList") {
    checkPartsList(drawing, annotation);
  } else {
    checkRevisionTable(drawing, annotation);
  }
}

bool balloonKey(const std::string& key) { return key == "occurrence" || key == "part" || key == "item"; }

void numberBalloon(const Json& drawing, Json& balloon, const Structure* structure) {
  if (balloon.contains("stub")) {
    throw std::invalid_argument("a balloon has no stub: its leader runs to the centre of its circle");
  }
  const Json& leaders = balloon.value("leaders", Json::array());
  if (leaders.size() != 1 || !leaders[0].contains("reference")) {
    throw std::invalid_argument("a balloon has one leader, to an edge of a component");
  }
  const Json occurrence = occurrenceOf(leaders[0]["reference"]);
  const Json& rows = currentRows(drawing, structure);
  const Json* row = rowOf(rows, occurrence);
  if (row == nullptr) {
    throw std::invalid_argument("the component picked is not in the parts list");
  }
  balloon["occurrence"] = occurrence;
  balloon["part"] = row->at("part");
  balloon["item"] = std::to_string(row->at("item").get<std::uint64_t>());
}

std::optional<std::string> balloonItem(const Json& drawing, const Json& balloon, const Structure* structure) {
  try {
    const Json& rows = currentRows(drawing, structure);
    const Json* row = rowOf(rows, balloon.at("occurrence"));
    if (row == nullptr) {
      return std::nullopt;
    }
    return std::to_string(row->at("item").get<std::uint64_t>());
  } catch (const kernel::GeometryFault&) {
    throw;
  } catch (const std::exception&) {
    return std::nullopt;
  }
}

void stackBalloon(const Json& drawing, Json& balloon, const Structure* structure) {
  if (!balloon.contains("stack")) {
    return;
  }
  Json paths = Json::array();
  for (const Json& one : balloon["stack"]) {
    const Json path = one.is_object() && one.contains("reference") ? occurrenceOf(one["reference"]) : pathFrom(one);
    if (rowOf(currentRows(drawing, structure), path) == nullptr) {
      throw std::invalid_argument("a component stacked on a balloon is in the parts list");
    }
    paths.push_back(path);
  }
  if (paths.empty()) {
    balloon.erase("stack");
  } else {
    balloon["stack"] = std::move(paths);
  }
}

Json stackedItems(const Json& drawing, const Json& balloon, const Structure* structure) {
  Json items = Json::array();
  for (const Json& path : balloon.value("stack", Json::array())) {
    Json one = balloon;
    one["occurrence"] = path;
    items.push_back(balloonItem(drawing, one, structure).value_or("?"));
  }
  return items;
}

std::optional<std::string> balloonQuantity(const Json& drawing, const Json& balloon, const Structure* structure) {
  try {
    const Json* row = rowOf(currentRows(drawing, structure), balloon.at("occurrence"));
    return row == nullptr ? std::nullopt : std::optional<std::string>(std::to_string(row->at("quantity").get<std::uint64_t>()));
  } catch (const kernel::GeometryFault&) {
    throw;
  } catch (const std::exception&) {
    return std::nullopt;
  }
}

void checkBalloon(const Json& balloon) {
  pathFrom(balloon.at("occurrence"));
  lineFrom(balloon.at("part"), "the part of a balloon", 256);
  const std::string item = lineFrom(balloon.at("item"), "the item of a balloon", 8);
  if (item.empty()) {
    throw std::invalid_argument("a balloon keeps the item it showed");
  }
  if (balloon.contains("stub")) {
    throw std::invalid_argument("a balloon has no stub");
  }
  if (balloon.contains("stack")) {
    if (!balloon["stack"].is_array() || balloon["stack"].empty() || balloon["stack"].size() > 8) {
      throw std::invalid_argument("the stack of a balloon is a list of 1 to 8 components");
    }
    for (const Json& path : balloon["stack"]) {
      pathFrom(path);
    }
  }
  const Json& leaders = balloon.value("leaders", Json::array());
  if (leaders.size() != 1 || !leaders[0].contains("reference") || occurrenceOf(leaders[0]["reference"]) != balloon["occurrence"]) {
    throw std::invalid_argument("a balloon has one leader, to an edge of its component");
  }
}

std::vector<Json> autoBalloons(const Json& drawing, std::uint32_t view, const Json& curves, const Json& laid, const Structure* structure) {
  const Json& rows = currentRows(drawing, structure);
  std::set<std::uint64_t> ballooned;
  for (const Json& one : drawing.value("annotations", Json::array())) {
    if (one.at("kind") == "balloon") {
      if (const Json* row = rowOf(rows, one.at("occurrence")); row != nullptr) {
        ballooned.insert(row->at("item").get<std::uint64_t>());
      }
    }
  }
  // The curve each item not ballooned yet is best pointed at by, in the order of the parts list.
  std::map<std::uint64_t, const Json*> chosen;
  for (const char* category : {"visibleSharp", "visibleSmooth"}) {
    for (const Json& curve : curves.at("curves").at(category)) {
      const Json& source = curve.at("source");
      if (!source.is_object() || !source.contains("occurrence")) {
        continue;
      }
      const Json* row = rowOf(rows, source["occurrence"]);
      if (row == nullptr) {
        continue;
      }
      const std::uint64_t item = row->at("item").get<std::uint64_t>();
      if (ballooned.contains(item)) {
        continue;
      }
      const auto found = chosen.find(item);
      if (found == chosen.end() || preference(curve) > preference(*found->second)) {
        chosen[item] = &curve;
      }
    }
  }
  if (chosen.empty()) {
    throw std::invalid_argument(ballooned.empty() ? "the view shows no component of the parts list" : "every item of the parts list the view shows has a balloon already");
  }
  const std::uint32_t sheetId = frameOf(drawing, view).sheet;
  const Json sheet = holes::sheetOf(drawing, sheetId);
  const double width = sheet.at("width").get<double>();
  const double height = sheet.at("height").get<double>();
  // What a balloon must keep clear of: the boxes of the other annotations, the title block, the centres of
  // the balloons there are; and it stays within the frame (10 from every edge).
  struct Box {
    double x0, y0, x1, y1;
  };
  std::vector<Box> boxes;
  std::vector<Point> centres;
  for (const Json& one : laid) {
    if (one.value("sheet", 0U) != sheetId) {
      continue;
    }
    if (one.value("kind", "") == "balloon") {
      centres.push_back(one.at("origin").get<Point>());
    } else if (one.contains("box") && one["box"].size() == 4 && one["box"][2].get<double>() > one["box"][0].get<double>()) {
      boxes.push_back({one["box"][0].get<double>(), one["box"][1].get<double>(), one["box"][2].get<double>(), one["box"][3].get<double>()});
    }
    // A hole table's origin and labels stand in its view, apart from its box.
    for (const Json& box : one.value("viewBoxes", Json::array())) {
      boxes.push_back({box[0].get<double>(), box[1].get<double>(), box[2].get<double>(), box[3].get<double>()});
    }
  }
  if (bordersOf(sheet).value("titleBlock", true)) {
    boxes.push_back({width - 190.0, 10.0, width - 10.0, 70.0});
  }
  const Point low = curves.at("bounds").at("min").get<Point>();
  const Point high = curves.at("bounds").at("max").get<Point>();
  boxes.push_back({low[0], low[1], high[0], high[1]});
  const Point middle = times(plus(low, high), 0.5);
  const double gap = 2.0;
  const double least = 2.0 * balloonRadius + gap + 0.01;
  const auto free = [&](const Point& c) {
    if (c[0] < 10.0 + balloonRadius + 1.0 || c[0] > width - 10.0 - balloonRadius - 1.0 || c[1] < 10.0 + balloonRadius + 1.0 ||
        c[1] > height - 10.0 - balloonRadius - 1.0) {
      return false;
    }
    for (const Box& b : boxes) {
      if (c[0] + balloonRadius + gap > b.x0 && c[0] - balloonRadius - gap < b.x1 && c[1] + balloonRadius + gap > b.y0 && c[1] - balloonRadius - gap < b.y1) {
        return false;
      }
    }
    return std::all_of(centres.begin(), centres.end(), [&](const Point& o) { return std::hypot(c[0] - o[0], c[1] - o[1]) >= least; });
  };
  struct Wanted {
    Json source;
    Point anchor{};
    double angle = 0.0;
  };
  std::vector<Wanted> wanted;
  for (const auto& [item, curve] : chosen) {
    const Point anchor = anchorOn(*curve, middle);
    const Point d = minus(anchor, middle);
    wanted.push_back({curve->at("source"), anchor, std::atan2(d[1], d[0])});
  }
  // Round the view in the order of the directions they point to, so that neighbours stay neighbours.
  std::sort(wanted.begin(), wanted.end(), [](const Wanted& a, const Wanted& b) { return a.angle < b.angle; });
  std::vector<Json> out;
  const auto round = [](double value) { return std::round(value * 1000.0) / 1000.0; };
  for (const Wanted& one : wanted) {
    // The free place nearest the point the ray from the middle through the anchor leaves each ring at,
    // on rings 12 apart growing outwards, sampled every 2 along them; nearer rings first.
    std::optional<Point> best;
    for (int ring = 1; ring <= 12 && !best; ++ring) {
      const double margin = ringMargin * ring;
      const double x0 = low[0] - margin;
      const double y0 = low[1] - margin;
      const double x1 = high[0] + margin;
      const double y1 = high[1] + margin;
      const double perimeter = 2.0 * ((x1 - x0) + (y1 - y0));
      const Point ideal = onOutline(outlineAt(middle, unit(minus(one.anchor, middle)), x0, y0, x1, y1), x0, y0, x1, y1);
      double nearest = 1e18;
      const auto samples = static_cast<int>(perimeter / 2.0);
      for (int k = 0; k < samples; ++k) {
        const Point c = onOutline(2.0 * k, x0, y0, x1, y1);
        const double distance = std::hypot(c[0] - ideal[0], c[1] - ideal[1]);
        if (distance < nearest && free(c)) {
          nearest = distance;
          best = c;
        }
      }
    }
    if (!best) {
      throw std::invalid_argument("there is no room on the sheet for the balloons of this view");
    }
    centres.push_back(*best);
    out.push_back({{"kind", "balloon"},
                   {"view", view},
                   {"origin", {round((*best)[0]), round((*best)[1])}},
                   {"leaders", Json::array({{{"reference", {{"source", one.source}}}, {"at", {round(one.anchor[0]), round(one.anchor[1])}}}})}});
  }
  return out;
}

namespace display {

namespace {

// The corners of a balloon's polygon round `c`, none for a circle: a square and a hexagon hold the circle
// of the item, a triangle (pointing up) holds it in its lower part.
std::vector<Point> shapeCorners(const std::string& shape, const Point& c) {
  std::vector<Point> corners;
  const auto ring = [&](int count, double radius, double start) {
    for (int k = 0; k < count; ++k) {
      const double a = start + 2.0 * std::numbers::pi * k / count;
      corners.push_back({c[0] + radius * std::cos(a), c[1] + radius * std::sin(a)});
    }
  };
  if (shape == "square") {
    ring(4, balloonRadius * std::numbers::sqrt2, std::numbers::pi / 4.0);
  } else if (shape == "hexagon") {
    ring(6, balloonRadius * 2.0 / std::numbers::sqrt3, 0.0);
  } else if (shape == "triangle") {
    ring(3, 2.0 * balloonRadius, std::numbers::pi / 2.0);
  }
  return corners;
}

// Where a ray from `c` along the unit `d` leaves the polygon.
double polygonReach(const std::vector<Point>& corners, const Point& c, const Point& d) {
  double best = balloonRadius;
  for (std::size_t k = 0; k < corners.size(); ++k) {
    const Point a = minus(corners[k], c);
    const Point e = minus(corners[(k + 1) % corners.size()], corners[k]);
    const double den = d[0] * e[1] - d[1] * e[0];
    if (std::abs(den) < 1e-12) {
      continue;
    }
    const double t = (a[0] * e[1] - a[1] * e[0]) / den;
    const double u = (a[0] * d[1] - a[1] * d[0]) / den;
    if (t > 0.0 && u >= -1e-9 && u <= 1.0 + 1e-9) {
      best = t;
    }
  }
  return best;
}

// Half the width of a shape, where the next balloon of a stack stands against it.
double halfWidth(const std::string& shape) {
  if (shape == "triangle") {
    return balloonRadius * std::numbers::sqrt3;
  }
  if (shape == "hexagon") {
    return balloonRadius * 2.0 / std::numbers::sqrt3;
  }
  return balloonRadius;
}

// Half the height a shape takes in a stack going up or down; a triangle points up, so it leans on its base.
double stackHalfHeight(const std::string& shape) {
  return shape == "triangle" ? 1.5 * balloonRadius : balloonRadius;
}

}  // namespace

void balloonItems(std::vector<Item>& items, const Json& laid, double thin) {
  const Point c = laid.at("origin").get<Point>();
  const std::string shape = laid.value("shape", "circle");
  const bool divided = shape == "dividedCircle";
  const auto outline = [&](const Point& at) {
    const std::vector<Point> corners = shapeCorners(shape, at);
    if (corners.empty()) {
      items.push_back(circle(Layer::Dimensions, thin, at, balloonRadius));
    } else {
      Item polygon;
      polygon.kind = Item::Kind::Polyline;
      polygon.layer = Layer::Dimensions;
      polygon.width = thin;
      polygon.points = corners;
      polygon.closed = true;
      items.push_back(std::move(polygon));
    }
    if (divided) {
      items.push_back(line(Layer::Dimensions, thin, {at[0] - balloonRadius, at[1]}, {at[0] + balloonRadius, at[1]}));
    }
  };
  const auto number = [&](const std::string& text, const Point& at, const std::string& lower) {
    if (divided) {
      // The item above the line, the quantity below, each in its half.
      constexpr double half = 2.5;
      if (!text.empty()) {
        items.push_back(display::text(Layer::Dimensions, text, {at[0], at[1] + 1.0}, half, 0.0, Item::Anchor::Centre));
      }
      if (!lower.empty()) {
        items.push_back(display::text(Layer::Dimensions, lower, {at[0], at[1] - 1.0 - half}, half, 0.0, Item::Anchor::Centre));
      }
      return;
    }
    // Three figures and more are written smaller, to stay in the shape.
    const double height = text.size() > 2 ? 3.5 : balloonText;
    const double drop = shape == "triangle" ? balloonRadius / 2.0 : 0.0;
    if (!text.empty()) {
      items.push_back(display::text(Layer::Dimensions, text, {at[0], at[1] - height / 2.0 - drop}, height, 0.0, Item::Anchor::Centre));
    }
  };
  outline(c);
  number(laid.value("text", ""), c, laid.value("lower", ""));
  // A stack: one shape per item, side by side from the one the leader ends on, `stackSpacing` apart.
  const std::string direction = laid.value("stackDirection", "right");
  const bool across = direction == "right" || direction == "left";
  const double sign = direction == "right" || direction == "up" ? 1.0 : -1.0;
  const double pitch = (across ? 2.0 * halfWidth(shape) : 2.0 * stackHalfHeight(shape)) + laid.value("stackSpacing", 0.0);
  Point next = c;
  for (const Json& item : laid.value("stack", Json::array())) {
    next[across ? 0 : 1] += sign * pitch;
    outline(next);
    number(item.get<std::string>(), next, "");
  }
  const std::string style = laid.value("arrow", "arrow");
  const std::vector<Point> corners = shapeCorners(shape, c);
  for (const Json& leader : laid.value("leaders", Json::array())) {
    const Point end = leader.at("end").get<Point>();
    const Point d = minus(end, c);
    const double reach = corners.empty() ? balloonRadius : polygonReach(corners, c, unit(d));
    if (std::hypot(d[0], d[1]) <= reach) {
      continue;
    }
    // ISO 6433: the leader points at the centre of the shape.
    const Point start = plus(c, times(unit(d), reach));
    items.push_back(line(Layer::Dimensions, thin, start, end));
    if (style == "dot") {
      Item disc;
      disc.kind = Item::Kind::Fill;
      disc.layer = Layer::Dimensions;
      for (int k = 0; k < 16; ++k) {
        const double a = k * std::numbers::pi / 8.0;
        disc.points.push_back({end[0] + dotRadius * std::cos(a), end[1] + dotRadius * std::sin(a)});
      }
      items.push_back(std::move(disc));
    } else if (style != "none") {
      items.push_back(holes::arrowItem(end, d));
    }
  }
}

}  // namespace display

}  // namespace model::drawing
