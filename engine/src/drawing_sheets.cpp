// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

#include <algorithm>
#include <array>
#include <cctype>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <initializer_list>
#include <limits>
#include <map>
#include <optional>
#include <set>
#include <stdexcept>
#include <string>
#include <utility>

#include "drawing_annotations.hpp"
#include "drawing_sketch.hpp"
#include "drawing_table.hpp"
#include "drawing_model.hpp"

namespace model::drawing {

namespace {

using Vector = std::array<double, 3>;

struct StandardSize {
  const char* name;
  double shorter;
  double longer;
};

// ISO 216.
constexpr std::array<StandardSize, 5> standardSizes{{
    {"A0", 841.0, 1189.0}, {"A1", 594.0, 841.0}, {"A2", 420.0, 594.0}, {"A3", 297.0, 420.0}, {"A4", 210.0, 297.0}}};

constexpr double largestSheet = 10000.0;
constexpr std::size_t longestName = 128;

constexpr std::array<const char*, 4> sides{"right", "left", "above", "below"};

Vector cross(const Vector& a, const Vector& b) { return {a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]}; }
Vector negated(const Vector& v) { return {-v[0], -v[1], -v[2]}; }

std::uint32_t idOf(const Json& value, const char* what) {
  if (!value.is_number_integer() || value.get<std::int64_t>() < 1 || value.get<std::int64_t>() > 0xffffffffLL) {
    throw std::invalid_argument(std::string(what) + " is a whole number above 0");
  }
  return value.get<std::uint32_t>();
}

double positive(const Json& value, const char* what, double most) {
  if (!value.is_number() || !std::isfinite(value.get<double>()) || value.get<double>() <= 0.0 || value.get<double>() > most) {
    throw std::invalid_argument(std::string(what) + " is a number above 0 and at most " + std::to_string(static_cast<int>(most)));
  }
  return value.get<double>();
}

constexpr double smallestScale = 1e-4;
constexpr double largestScale = 1e4;

double checkedScale(double scale, const char* what) {
  if (!std::isfinite(scale) || scale < smallestScale || scale > largestScale) {
    throw std::invalid_argument(what);
  }
  return scale;
}

// A number, or a ratio written "1:2".
double scaleFrom(const Json& value) {
  const char* what = "a scale is a number from 0.0001 to 10000, or a ratio such as \"1:2\"";
  if (value.is_string()) {
    const std::string text = value.get<std::string>();
    const auto colon = text.find(':');
    try {
      std::size_t used = 0;
      const double above = std::stod(text.substr(0, colon), &used);
      if (colon == std::string::npos || used != colon) {
        throw std::invalid_argument(what);
      }
      const std::string rest = text.substr(colon + 1);
      const double below = std::stod(rest, &used);
      if (used != rest.size() || !(above > 0.0) || !(below > 0.0) || !std::isfinite(above / below)) {
        throw std::invalid_argument(what);
      }
      return checkedScale(above / below, what);
    } catch (const std::logic_error&) {
      throw std::invalid_argument(what);
    }
  }
  if (!value.is_number()) {
    throw std::invalid_argument(what);
  }
  return checkedScale(value.get<double>(), what);
}

std::array<double, 2> pointFrom(const Json& value, const char* what) {
  if (!value.is_array() || value.size() != 2 || !value[0].is_number() || !value[1].is_number() ||
      !std::isfinite(value[0].get<double>()) || !std::isfinite(value[1].get<double>())) {
    throw std::invalid_argument(std::string(what) + " is [x, y] in millimetres of the sheet");
  }
  return {value[0].get<double>(), value[1].get<double>()};
}

// Those given change those the view has; `label` and `scaleLabel` are kept only once given, their
// default following the type of the view.
Json optionsFrom(const Json& value, Json options = Json::object()) {
  if (!value.is_object()) {
    throw std::invalid_argument("the options of a view are an object");
  }
  options["hidden"] = options.value("hidden", false);
  options["smooth"] = options.value("smooth", false);
  for (const auto& [key, flag] : value.items()) {
    // Only what differs from the default is kept, so that a view saved before them reads the same.
    if (key == "rendering") {
      if (flag != "wireframe" && flag != "shaded") {
        throw std::invalid_argument("the rendering of a view is wireframe or shaded");
      }
      if (flag == "shaded") {
        options["rendering"] = flag;
      } else {
        options.erase("rendering");
      }
      continue;
    }
    if (key == "shadingTolerance") {
      if (flag != "coarse" && flag != "standard" && flag != "fine") {
        throw std::invalid_argument("the shading tolerance of a view is coarse, standard or fine");
      }
      if (flag != "standard") {
        options["shadingTolerance"] = flag;
      } else {
        options.erase("shadingTolerance");
      }
      continue;
    }
    if (key == "wireColor") {
      std::string colour = flag.is_string() ? flag.get<std::string>() : std::string();
      const bool valid = colour.size() == 7 && colour[0] == '#' &&
                         std::all_of(colour.begin() + 1, colour.end(), [](char c) { return std::isxdigit(static_cast<unsigned char>(c)) != 0; });
      if (!flag.is_null() && !valid) {
        throw std::invalid_argument("the visible wire colour of a view is #rrggbb, or null for black");
      }
      std::transform(colour.begin(), colour.end(), colour.begin(), [](char c) { return static_cast<char>(std::tolower(static_cast<unsigned char>(c))); });
      if (flag.is_null() || colour == "#000000") {
        options.erase("wireColor");
      } else {
        options["wireColor"] = colour;
      }
      continue;
    }
    // Inherit PMI: kept only when on. A section or detail view keeps it from its parent but inherits none.
    if (key == "pmi") {
      if (!flag.is_null() && flag != "none" && flag != "modelView" && flag != "parallel") {
        throw std::invalid_argument("the PMI of a view are none, modelView or parallel");
      }
      if (flag.is_null() || flag == "none") {
        options.erase("pmi");
      } else {
        options["pmi"] = flag;
      }
      continue;
    }
    if ((key != "hidden" && key != "smooth" && key != "label" && key != "scaleLabel" && key != "autoUpdate") || !flag.is_boolean()) {
      throw std::invalid_argument("the options of a view are hidden, smooth, label, scaleLabel and autoUpdate, true or false; rendering, shadingTolerance, wireColor and pmi");
    }
    options[key] = flag;
  }
  // Automatic Update, on by default: kept only when off.
  if (options.value("autoUpdate", false)) {
    options.erase("autoUpdate");
  }
  return options;
}

}  // namespace

// What a view of an assembly shows of it: `explosion` and `arrangement` of the part its source shows,
// `hidden` occurrences, and against the default of the attribute `nonSectioned` of components, those
// a section draws whole (`nonSectioned`) or cuts all the same (`sectioned`). Only what is given changes;
// a null or empty value takes it away.
Json assemblyFrom(const Json& value, Json stored) {
  if (!value.is_object()) {
    throw std::invalid_argument("the assembly settings of a view are an object");
  }
  for (const auto& [key, given] : value.items()) {
    if (key == "explosion" || key == "arrangement") {
      if (given.is_null()) {
        stored.erase(key);
      } else {
        stored[key] = idOf(given, key == "explosion" ? "an explosion" : "an arrangement");
      }
      continue;
    }
    if (key != "hidden" && key != "nonSectioned" && key != "sectioned") {
      throw std::invalid_argument("the assembly settings of a view are explosion, arrangement, hidden and nonSectioned");
    }
    if (!given.is_array()) {
      throw std::invalid_argument("the " + key + " components of a view are a list of occurrences");
    }
    Json paths = Json::array();
    for (const Json& path : given) {
      if (!path.is_array() || path.empty()) {
        throw std::invalid_argument("an occurrence is a list of component ids, from the drawing down");
      }
      for (const Json& component : path) {
        idOf(component, "a component id");
      }
      if (std::find(paths.begin(), paths.end(), path) == paths.end()) {
        paths.push_back(path);
      }
    }
    if (paths.empty()) {
      stored.erase(key);
    } else {
      stored[key] = std::move(paths);
    }
  }
  return stored;
}

namespace {

// The views made from `id`, however deep, parents before their children.
std::vector<std::uint32_t> descendantsOf(const Json& drawing, std::uint32_t id) {
  std::vector<std::uint32_t> found{id};
  for (std::size_t k = 0; k < found.size(); ++k) {
    for (const Json& view : drawing.at("views")) {
      if (view.value("parent", Json()) == found[k]) {
        found.push_back(view.at("id").get<std::uint32_t>());
      }
    }
  }
  found.erase(found.begin());
  return found;
}

Json sourceFrom(const Json& value) {
  if (!value.is_array()) {
    throw std::invalid_argument("the source of a view is an occurrence: a list of component ids, [] for the whole document");
  }
  for (const Json& component : value) {
    idOf(component, "a component id");
  }
  return value;
}

Json* find(Json& list, std::uint32_t id) {
  for (Json& entry : list) {
    if (entry.at("id") == id) {
      return &entry;
    }
  }
  return nullptr;
}

const Json& sheetIn(const Json& drawing, std::uint32_t id) {
  for (const Json& sheet : drawing.at("sheets")) {
    if (sheet.at("id") == id) {
      return sheet;
    }
  }
  throw std::invalid_argument("the drawing has no sheet " + std::to_string(id));
}

const Json& viewIn(const Json& drawing, std::uint32_t id) {
  for (const Json& view : drawing.at("views")) {
    if (view.at("id") == id) {
      return view;
    }
  }
  throw std::invalid_argument("the drawing has no view " + std::to_string(id));
}

void uniqueName(const Json& list, const std::string& name, std::uint32_t self, const char* what) {
  for (const Json& entry : list) {
    if (entry.at("name") == name && entry.at("id") != self) {
      throw std::invalid_argument(std::string("the drawing already has a ") + what + " named \"" + name + "\"");
    }
  }
}

// The stem followed by the first number from `from` that no entry of the list is named with.
std::string freeName(const Json& list, const std::string& stem, std::uint32_t from) {
  for (std::uint32_t number = from;; ++number) {
    const std::string name = stem + std::to_string(number);
    if (std::none_of(list.begin(), list.end(), [&](const Json& entry) { return entry.at("name") == name; })) {
      return name;
    }
  }
}

void refuseOthers(const Json& params, std::initializer_list<const char*> allowed, const std::string& what) {
  for (const auto& [key, value] : params.items()) {
    if (key == "doc" || std::find_if(allowed.begin(), allowed.end(), [&](const char* one) { return key == one; }) != allowed.end()) {
      continue;
    }
    std::string message = what;
    message += " has no " + key;
    throw std::invalid_argument(message);
  }
}

bool projects(const Json& view) { return view.at("type") == "projected" || view.at("type") == "section"; }

// A projected or section view moved off the sheet of its parent takes the projection angle of both
// sheets: neither may change it.
bool hasProjected(const Json& drawing, std::uint32_t sheet) {
  return std::any_of(drawing["views"].begin(), drawing["views"].end(), [&](const Json& view) {
    if (!projects(view)) {
      return false;
    }
    return view.at("sheet") == sheet || viewIn(drawing, view.at("parent").get<std::uint32_t>()).at("sheet") == sheet;
  });
}

// A detail view enlarges what its parent shows, which is not a detail view; nothing else is made from a detail view.
void checkParent(const Json& type, const Json& parent) {
  if (parent.contains("flatPattern")) {
    throw std::invalid_argument("a flat pattern view has no projected, section or detail view");
  }
  if (parent.at("type") == "detail") {
    throw std::invalid_argument(type == "detail" ? "a detail view is made from a base, projected or section view"
                                                 : "a projected or section view is not made from a detail view");
  }
}

// The deviations of a tolerance are written in the units of its sheet: when they change, the
// deviations of the lengths shown on it are converted, so a tolerance keeps its size. An angle's
// stay in degrees, and a fit's are read from its class.
void keepTolerances(Json& drawing, std::uint32_t sheet, double factor) {
  std::set<std::uint32_t> views;
  for (const Json& view : drawing.at("views")) {
    if (view.at("sheet") == sheet) {
      views.insert(view.at("id").get<std::uint32_t>());
    }
  }
  if (!drawing.contains("dimensions")) {
    return;
  }
  for (Json& dimension : drawing["dimensions"]) {
    if (!dimension.contains("tolerance") || dimension.value("type", "") == "angular" ||
        !views.contains(dimension.at("view").get<std::uint32_t>())) {
      continue;
    }
    for (const char* key : {"upper", "lower"}) {
      if (Json& tolerance = dimension["tolerance"]; tolerance.contains(key)) {
        tolerance[key] = tolerance[key].get<double>() * factor;
      }
    }
  }
}

// Writes into `sheet` what the parameters change, checked.
void applySheet(Json& sheet, const Json& params, const Json& drawing) {
  refuseOthers(params, {"id", "name", "size", "orientation", "scale", "projection", "borders", "units", "dual"}, "a sheet");
  // Dual dimensions by default on the sheet: the secondary unit after, below or above the primary; absent, none.
  if (params.contains("dual")) {
    const std::string dual = params["dual"].is_null() ? "none" : dualFrom(params["dual"]);
    if (dual == "none") {
      sheet.erase("dual");
    } else {
      sheet["dual"] = dual;
    }
  }
  // Kept only for inches: a sheet without `units` is in millimetres.
  if (params.contains("units")) {
    if (params["units"] != "mm" && params["units"] != "in") {
      throw std::invalid_argument("the units of a sheet are mm or in");
    }
    if (params["units"] == "in") {
      sheet["units"] = "in";
    } else {
      sheet.erase("units");
    }
  }
  const auto id = sheet.at("id").get<std::uint32_t>();
  if (params.contains("name")) {
    sheet["name"] = nameFrom(params["name"], "sheet");
    uniqueName(drawing["sheets"], sheet["name"], id, "sheet");
  }
  if (params.contains("size")) {
    const Json& size = params["size"];
    if (size.is_string()) {
      if (std::none_of(standardSizes.begin(), standardSizes.end(), [&](const StandardSize& one) { return size == one.name; })) {
        throw std::invalid_argument("a standard size is A0, A1, A2, A3 or A4");
      }
      sheet["size"] = size;
    } else if (size.is_object() && size.size() == 2 && size.contains("width") && size.contains("height")) {
      sheet["size"] = {{"width", positive(size["width"], "the width of a sheet", largestSheet)},
                       {"height", positive(size["height"], "the height of a sheet", largestSheet)}};
    } else {
      throw std::invalid_argument("the size of a sheet is A0 to A4, or {width, height} in millimetres");
    }
  }
  if (params.contains("orientation")) {
    if (params["orientation"] != "landscape" && params["orientation"] != "portrait") {
      throw std::invalid_argument("the orientation of a sheet is landscape or portrait");
    }
    sheet["orientation"] = params["orientation"];
  }
  if (sheet.at("size").is_object()) {
    if (params.contains("orientation")) {
      throw std::invalid_argument("a sheet of custom size has no orientation: its width and height say it");
    }
    sheet.erase("orientation");
  } else if (!sheet.contains("orientation")) {
    sheet["orientation"] = "landscape";
  }
  if (params.contains("scale")) {
    sheet["scale"] = scaleFrom(params["scale"]);
  }
  if (params.contains("projection") && params["projection"] != sheet.value("projection", Json())) {
    if (params["projection"] != "first" && params["projection"] != "third") {
      throw std::invalid_argument("the projection angle of a sheet is first or third");
    }
    // The views already projected would no longer say what they show.
    if (sheet.contains("projection") && hasProjected(drawing, id)) {
      throw std::invalid_argument("the projection angle of a sheet that holds projected views cannot change");
    }
    sheet["projection"] = params["projection"];
  }
  if (params.contains("borders")) {
    Json borders = bordersFrom(sheet.value("borders", Json::object()), params["borders"]);
    if (borders.empty()) {
      sheet.erase("borders");
    } else {
      sheet["borders"] = std::move(borders);
    }
  }
  // The frame takes 20 x 20 of the sheet (10 on every side), and the 180 x 60 title block sits inside it.
  if (sheet.at("size").is_object()) {
    const bool block = bordersOf(sheet)["titleBlock"].get<bool>();
    const double width = sheet["size"]["width"].get<double>();
    const double height = sheet["size"]["height"].get<double>();
    if (block && (width < 210.0 || height < 90.0)) {
      throw std::invalid_argument("a sheet of custom size is at least 210 x 90 mm, to hold the 180 x 60 title block inside its frame");
    }
    if (width < 50.0 || height < 40.0) {
      throw std::invalid_argument("a sheet of custom size is at least 50 x 40 mm, to hold its frame");
    }
  }
}

// The side of its parent a point of the sheet is on, and how far along it.
std::pair<std::string, double> sideOf(const std::array<double, 2>& from, const std::array<double, 2>& to) {
  const double dx = to[0] - from[0];
  const double dy = to[1] - from[1];
  if (std::abs(dx) < 1e-9 && std::abs(dy) < 1e-9) {
    throw std::invalid_argument("a projected view cannot lie on its parent");
  }
  if (std::abs(dx) >= std::abs(dy)) {
    return {dx > 0.0 ? "right" : "left", std::abs(dx)};
  }
  return {dy > 0.0 ? "above" : "below", std::abs(dy)};
}

// The unit vector from the origin of a projected or section view's parent towards its own.
std::array<double, 2> directionOf(const Json& view) {
  if (view.contains("direction")) {
    return view["direction"].get<std::array<double, 2>>();
  }
  const std::string side = view.at("side").get<std::string>();
  return side == "right" ? std::array{1.0, 0.0} : side == "left" ? std::array{-1.0, 0.0} : side == "above" ? std::array{0.0, 1.0} : std::array{0.0, -1.0};
}

// Writes into `view` what the parameters change, checked.
void applyView(Json& view, const Json& params, const Json& drawing, bool creating) {
  const auto id = view.at("id").get<std::uint32_t>();
  const bool base = view.at("type") == "base";
  const bool section = view.at("type") == "section";
  const bool detail = view.at("type") == "detail";
  if (base) {
    refuseOthers(params,
                 {"id", "type", "sheet", "name", "orientation", "source", "scale", "origin", "options", "breaks", "propagateBreaks", "breakOuts", "flatPattern",
                  "bendTable", "assembly"},
                 "a base view");
  } else if (section) {
    refuseOthers(params,
                 {"id", "type", "sheet", "parent", "name", "origin", "side", "distance", "hinge", "direction", "options", "line", "reversed", "label", "hatch",
                  "breaks", "propagateBreaks", "reference", "assembly"},
                 "a section view, which takes its scale from its parent,");
  } else if (detail) {
    refuseOthers(params, {"id", "type", "sheet", "parent", "name", "origin", "center", "radius", "boundary", "size", "scale", "label", "reference"},
                 "a detail view");
  } else {
    refuseOthers(params,
                 {"id", "type", "sheet", "parent", "name", "origin", "side", "distance", "hinge", "direction", "label", "options", "breaks", "propagateBreaks",
                  "breakOuts", "assembly"},
                 "a projected view, which takes its orientation and scale from its parent,");
  }
  if (params.contains("sheet") && (!creating || !base)) {
    if (!view.contains("sheet") || idOf(params["sheet"], "a sheet") != view["sheet"]) {
      throw std::invalid_argument(creating ? "a projected view is on the sheet of its parent" : "a view goes to another sheet alone in its request");
    }
  }
  // Off the sheet of its parent a projected or section view is not aligned with it: `origin` places it.
  if (!creating && view.contains("origin") && projects(view)) {
    if (params.contains("origin")) {
      view["origin"] = pointFrom(params["origin"], "the origin of a view");
    }
    if (params.contains("hinge")) {
      throw std::invalid_argument("a view off the sheet of its parent takes no hinge line: move it back first");
    }
    Json rest = params;
    rest.erase("origin");
    Json kept = view["origin"];
    view.erase("origin");
    applyView(view, rest, drawing, false);
    view["origin"] = std::move(kept);
    return;
  }
  if (params.contains("name")) {
    view["name"] = nameFrom(params["name"], "view");
    uniqueName(drawing["views"], view["name"], id, "view");
  }
  if (params.contains("options")) {
    view["options"] = optionsFrom(params["options"], view.value("options", Json::object()));
  }
  if (params.contains("assembly")) {
    Json settings = assemblyFrom(params["assembly"], view.value("assembly", Json::object()));
    if (settings.empty()) {
      view.erase("assembly");
    } else {
      view["assembly"] = std::move(settings);
    }
  }
  if (params.contains("reference")) {
    const Json& reference = params["reference"];
    if (!reference.is_string() || (reference != "sheetAndZone" && reference != "sheet" && reference != "zone" && reference != "none")) {
      throw std::invalid_argument("the reference of a view is sheetAndZone, sheet, zone or none");
    }
    // Only what differs from the default is kept, so that giving the default changes nothing.
    if (reference == "sheetAndZone") {
      view.erase("reference");
    } else {
      view["reference"] = reference;
    }
  }
  if (!detail && params.contains("breakOuts") && params["breakOuts"].is_array()) {
    Json given = params;
    given["breakOuts"] = withSketchBoundaries(drawing, view.value("id", 0U), params["breakOuts"]);
    applyBreaks(view, given);
  } else if (!detail) {
    applyBreaks(view, params);
  }
  if (!base && creating) {
    checkParent(view.at("type"), viewIn(drawing, view.at("parent").get<std::uint32_t>()));
  }
  if (detail) {
    if (!creating && params.contains("parent") && params["parent"] != view.at("parent")) {
      throw std::invalid_argument("a detail view keeps its parent: make another one");
    }
    applyDetail(view, params, drawing, creating);
    return;
  }
  if (base) {
    if (params.contains("orientation")) {
      const Json& orientation = params["orientation"];
      viewAxes(orientation);
      view["orientation"] = orientation.is_object() ? Json{{"direction", orientation.at("direction")}, {"up", orientation.at("up")}} : orientation;
    }
    if (params.contains("source")) {
      view["source"] = sourceFrom(params["source"]);
    }
    // A flat pattern view draws the curves of the flat pattern of that name, FLAT-PATTERN#n, read from its part at
    // each layout; its orientation is the pattern's own, whatever `orientation` says.
    if (params.contains("flatPattern")) {
      const Json& pattern = params["flatPattern"];
      if (pattern.is_null()) {
        view.erase("flatPattern");
        view.erase("flatPatternFeature");
        view.erase("bendTable");
      } else if (!pattern.is_string() || !pattern.get<std::string>().starts_with("FLAT-PATTERN#")) {
        throw std::invalid_argument("the flat pattern of a view is named FLAT-PATTERN#n");
      } else if (!creating && !view.contains("flatPattern")) {
        throw std::invalid_argument("a view becomes a flat pattern view only when made");
      } else {
        if (!creating && pattern != view["flatPattern"]) {
          // The session binds the view to the feature of its new name; a default name follows that name.
          view.erase("flatPatternFeature");
          const std::string stem = view["flatPattern"].get<std::string>() + "@";
          const std::string name = view.value("name", "");
          if (!params.contains("name") && name.starts_with(stem) && name.size() > stem.size() &&
              std::all_of(name.begin() + static_cast<std::ptrdiff_t>(stem.size()), name.end(), [](unsigned char c) { return std::isdigit(c) != 0; })) {
            view["name"] = freeName(drawing.at("views"), pattern.get<std::string>() + "@", id);
          }
        }
        view["flatPattern"] = pattern;
      }
    }
    if (params.contains("bendTable")) {
      if (!params["bendTable"].is_boolean()) {
        throw std::invalid_argument("bendTable is true or false");
      }
      if (!view.contains("flatPattern")) {
        throw std::invalid_argument("a Bend Table goes with a flat pattern view");
      }
      // Only what differs from the default is kept.
      if (params["bendTable"].get<bool>()) {
        view["bendTable"] = true;
      } else {
        view.erase("bendTable");
      }
    }
    if (view.contains("flatPattern") && (view.contains("breaks") || view.contains("breakOuts"))) {
      throw std::invalid_argument("a flat pattern view takes no break");
    }
    if (params.contains("scale")) {
      if (params["scale"].is_null()) {
        view.erase("scale");
      } else {
        view["scale"] = scaleFrom(params["scale"]);
      }
    }
    if (params.contains("origin")) {
      const auto origin = pointFrom(params["origin"], "the origin of a view");
      view["origin"] = origin;
    }
    return;
  }
  if (!creating && params.contains("parent") && params["parent"] != view.at("parent")) {
    throw std::invalid_argument(std::string("a ") + view.at("type").get<std::string>() + " view keeps its parent: make another one");
  }
  const Frame parent = frameOf(drawing, view.at("parent").get<std::uint32_t>());
  if (params.contains("origin") && (params.contains("side") || params.contains("distance"))) {
    throw std::invalid_argument("a projected view is placed by its origin, or by its side and distance, not both");
  }
  if ((params.contains("hinge") || params.contains("direction")) && params.contains("side")) {
    throw std::invalid_argument("a projected view is placed on a side of its parent, or along a hinge line, not both");
  }
  if (params.contains("hinge") && params.contains("direction")) {
    throw std::invalid_argument("an auxiliary view is placed by its hinge line or by its direction, not both");
  }
  // An auxiliary view: placed along `direction`, square to an inclined hinge line through its parent.
  if (params.contains("direction")) {
    if (!creating) {
      throw std::invalid_argument("an auxiliary view changes its direction by its hinge line");
    }
    const auto d = pointFrom(params["direction"], "the direction of an auxiliary view");
    if (std::abs(std::hypot(d[0], d[1]) - 1.0) > 1e-9 || std::abs(d[0]) < 1e-6 || std::abs(d[1]) < 1e-6) {
      throw std::invalid_argument("the direction of an auxiliary view is a unit vector [x, y] along neither axis: a view square to its parent has a side");
    }
    view["direction"] = d;
    view.erase("side");
  }
  if (params.contains("hinge")) {
    const auto h = pointFrom(params["hinge"], "the hinge line of a projected view");
    const double length = std::hypot(h[0], h[1]);
    if (!(length > 1e-9)) {
      throw std::invalid_argument("the hinge line of a projected view is a direction [x, y] in its parent, not zero");
    }
    std::array<double, 2> n{-h[1] / length, h[0] / length};
    double towards = 0.0;
    std::optional<std::array<double, 2>> origin;
    if (params.contains("origin")) {
      origin = pointFrom(params["origin"], "the origin of a view");
      towards = ((*origin)[0] - parent.origin[0]) * n[0] + ((*origin)[1] - parent.origin[1]) * n[1];
    } else if (view.contains("direction") || view.contains("side")) {
      const std::array<double, 2> was = directionOf(view);
      towards = was[0] * n[0] + was[1] * n[1];
    } else {
      throw std::invalid_argument("a view made along a hinge line needs its origin: the side of the hinge it goes on and how far from its parent");
    }
    if (std::abs(towards) < 1e-9) {
      throw std::invalid_argument(origin ? "a projected view lies off its hinge line, on one side of it: this origin is on the line through its parent"
                                         : "the new hinge line runs along the axis the view is placed on: give an origin to say which side of it the view goes");
    }
    if (towards < 0.0) {
      n = {-n[0], -n[1]};
    }
    // Within a millionth of a radian of an axis the view is the orthographic one, with its side.
    if (std::abs(n[0]) < 1e-6 || std::abs(n[1]) < 1e-6) {
      view.erase("direction");
      view["side"] = std::abs(n[0]) > std::abs(n[1]) ? (n[0] > 0.0 ? "right" : "left") : (n[1] > 0.0 ? "above" : "below");
    } else {
      view["direction"] = n;
      view.erase("side");
    }
    if (origin) {
      const double distance = ((*origin)[0] - parent.origin[0]) * n[0] + ((*origin)[1] - parent.origin[1]) * n[1];
      view["distance"] = positive(distance, "the distance of a projected view from its parent", largestSheet);
    }
  } else if (params.contains("origin") && view.contains("direction")) {
    // As Monge3D drags a projected view only along its projection axis.
    const auto origin = pointFrom(params["origin"], "the origin of a view");
    const std::array<double, 2> d = view["direction"].get<std::array<double, 2>>();
    const double distance = (origin[0] - parent.origin[0]) * d[0] + (origin[1] - parent.origin[1]) * d[1];
    if (!(distance > 0.0)) {
      throw std::invalid_argument("an auxiliary view moves along its projection axis, on its side of its parent");
    }
    view["distance"] = positive(distance, "the distance of a projected view from its parent", largestSheet);
  } else if (params.contains("origin")) {
    const auto [side, distance] = sideOf(parent.origin, pointFrom(params["origin"], "the origin of a view"));
    // As Monge3D drags a projected view only along its projection axis.
    if (!creating && view.at("side").get<std::string>() != side) {
      throw std::invalid_argument("a projected view moves along its projection axis, on its side of its parent");
    }
    view["side"] = side;
    view["distance"] = positive(distance, "the distance of a projected view from its parent", largestSheet);
  }
  if (params.contains("side")) {
    if (!creating) {
      throw std::invalid_argument("a projected view stays on its side of its parent: make another one");
    }
    if (std::none_of(sides.begin(), sides.end(), [&](const char* one) { return params["side"] == one; })) {
      throw std::invalid_argument("the side of a projected view is right, left, above or below its parent");
    }
    view["side"] = params["side"];
  }
  if (params.contains("distance")) {
    view["distance"] = positive(params["distance"], "the distance of a projected view from its parent", largestSheet);
  }
  if ((!view.contains("side") && !view.contains("direction")) || !view.contains("distance")) {
    throw std::invalid_argument("a projected view is placed by its origin, or by its side and its distance from its parent");
  }
  if (section) {
    // A new hinge line changes what the line means: it is checked again.
    Json given = params;
    if (params.contains("hinge") && !params.contains("line")) {
      given["line"] = view.at("line");
    }
    applySection(view, given, drawing, creating);
  } else {
    applyProjected(view, params, drawing);
  }
}

void checkIds(const Json& list, const Json& next, const char* what) {
  std::set<std::uint32_t> seen;
  const auto limit = idOf(next, what);
  for (const Json& entry : list) {
    const auto id = idOf(entry.at("id"), what);
    if (!seen.insert(id).second || id >= limit) {
      throw std::invalid_argument(std::string("the ids of the ") + what + "s of the drawing are not unique");
    }
  }
}

}  // namespace

std::string nameFrom(const Json& value, const char* what) {
  if (!value.is_string()) {
    throw std::invalid_argument(std::string("the name of a ") + what + " is a string");
  }
  std::string name = value.get<std::string>();
  const auto first = name.find_first_not_of(" \t");
  name = first == std::string::npos ? "" : name.substr(first, name.find_last_not_of(" \t") - first + 1);
  if (name.empty() || name.size() > longestName) {
    throw std::invalid_argument(std::string("the name of a ") + what + " has 1 to 128 characters");
  }
  return name;
}

Json empty() { return {{"sheets", Json::array()}, {"views", Json::array()}, {"nextSheet", 1}, {"nextView", 1}}; }

void check(const Json& drawing) {
  try {
    if (!drawing.is_object() || !drawing.at("sheets").is_array() || !drawing.at("views").is_array()) {
      throw std::invalid_argument("");
    }
    checkIds(drawing["sheets"], drawing.at("nextSheet"), "sheet");
    checkIds(drawing["views"], drawing.at("nextView"), "view");
    for (const Json& sheet : drawing["sheets"]) {
      Json fresh = {{"id", sheet["id"]}, {"size", "A3"}};
      Json given = sheet;
      given.erase("id");
      applySheet(fresh, given, drawing);
      if (!sheet.contains("scale") || !sheet.contains("projection") || !sheet.contains("name") || fresh != sheet) {
        throw std::invalid_argument("");
      }
    }
    for (const Json& view : drawing["views"]) {
      const auto id = idOf(view.at("id"), "a view");
      sheetIn(drawing, idOf(view.at("sheet"), "a sheet"));
      Json fresh = {{"id", id}, {"type", view.at("type")}, {"sheet", view["sheet"]}};
      if (view["type"] == "projected" || view["type"] == "section" || view["type"] == "detail") {
        const auto parent = idOf(view.at("parent"), "a view");
        // A parent is made before its projected views: no chain can loop.
        if (parent >= id) {
          throw std::invalid_argument("");
        }
        const Json& parentSheet = viewIn(drawing, parent).at("sheet");
        const bool apart = parentSheet != view["sheet"];
        if (view["type"] != "detail" && apart != view.contains("origin")) {
          throw std::invalid_argument("");
        }
        if (apart && view["type"] != "detail" &&
            sheetIn(drawing, parentSheet.get<std::uint32_t>()).at("projection") != sheetIn(drawing, view["sheet"].get<std::uint32_t>()).at("projection")) {
          throw std::invalid_argument("");
        }
        fresh["parent"] = parent;
      } else if (view["type"] != "base" || !view.contains("orientation") || !view.contains("origin") || !view.contains("source")) {
        throw std::invalid_argument("");
      }
      Json given = view;
      for (const char* key : {"id", "type", "sheet", "parent", "updated", "flatPatternFeature"}) {
        given.erase(key);
      }
      // The flat pattern feature a flat pattern view is bound to, set by the session, never given; a view written
      // before it was kept is bound by its name.
      if (view.contains("flatPatternFeature")) {
        if (!view["flatPatternFeature"].is_number_unsigned() || !view.contains("flatPattern")) {
          throw std::invalid_argument("");
        }
        fresh["flatPatternFeature"] = view["flatPatternFeature"];
      }
      // The stamp of the last update of a view whose Automatic Update is off, and only of such a view.
      // A detail view shows what its parent shows: it has no stamp of its own.
      const bool delayed = view["type"] != "detail" && view.contains("options") && view["options"].is_object() && view["options"].value("autoUpdate", true) == false;
      if (view.contains("updated") != delayed || (delayed && !view["updated"].is_number_unsigned())) {
        throw std::invalid_argument("");
      }
      if (delayed) {
        fresh["updated"] = view["updated"];
      }
      // A detail view keeps the display of its parent when it was made, and has no option of its own.
      if (view["type"] == "detail") {
        fresh["options"] = view.value("options", Json());
        given.erase("options");
      }
      Json apartAt;
      if (projects(view) && view.contains("origin")) {
        apartAt = pointFrom(view["origin"], "the origin of a view");
        given.erase("origin");
      }
      applyView(fresh, given, drawing, true);
      if (!apartAt.is_null()) {
        fresh["origin"] = apartAt;
      }
      if (!view.contains("options") || !view.contains("name") || fresh != view) {
        throw std::invalid_argument("");
      }
    }
    checkDimensions(drawing);
    checkAnnotations(drawing);
    checkTemplates(drawing);
    checkSketches(drawing);
    checkTitleBlock(drawing);
  } catch (const std::exception&) {
    throw std::invalid_argument("the drawing of this file cannot be read");
  }
}

Json addSheet(Json drawing, const Json& params, std::uint32_t& id) {
  id = drawing.at("nextSheet").get<std::uint32_t>();
  // ISO: first angle, as drafting standard sets it.
  Json sheet = {{"id", id}, {"name", freeName(drawing.at("sheets"), "Sheet ", id)}, {"size", "A3"}, {"scale", 1.0}, {"projection", "first"}};
  if (params.contains("id")) {
    throw std::invalid_argument("a new sheet takes the next id");
  }
  applySheet(sheet, params, drawing);
  drawing["sheets"].push_back(std::move(sheet));
  drawing["nextSheet"] = id + 1;
  return drawing;
}

Json updateSheet(Json drawing, const Json& params) {
  const auto id = idOf(params.at("id"), "a sheet");
  Json* sheet = find(drawing.at("sheets"), id);
  if (sheet == nullptr) {
    throw std::invalid_argument("the drawing has no sheet " + std::to_string(id));
  }
  Json changed = *sheet;
  applySheet(changed, params, drawing);
  const bool wasInches = sheet->value("units", "mm") == "in";
  const bool inches = changed.value("units", "mm") == "in";
  *sheet = std::move(changed);
  if (wasInches != inches) {
    keepTolerances(drawing, id, inches ? 1.0 / 25.4 : 25.4);
  }
  return drawing;
}

Json removeSheet(Json drawing, std::uint32_t id) {
  sheetIn(drawing, id);
  // Each view goes as `removeView` takes it, so that a view made from it on another sheet is not left
  // with a parent gone: a projected view becomes a base view, a section or detail view goes too.
  for (;;) {
    const Json& views = drawing.at("views");
    const auto on = std::find_if(views.begin(), views.end(), [&](const Json& view) { return view.at("sheet") == id; });
    if (on == views.end()) {
      break;
    }
    const auto view = on->at("id").get<std::uint32_t>();
    drawing = removeView(std::move(drawing), view);
  }
  Json& sheets = drawing["sheets"];
  sheets.erase(std::remove_if(sheets.begin(), sheets.end(), [&](const Json& sheet) { return sheet["id"] == id; }), sheets.end());
  return dropOrphanDimensions(std::move(drawing));
}

Json addView(Json drawing, const Json& params, std::uint32_t& id) {
  if (params.contains("id")) {
    throw std::invalid_argument("a new view takes the next id");
  }
  id = drawing.at("nextView").get<std::uint32_t>();
  const Json type = params.value("type", Json("base"));
  Json view = {{"id", id}, {"type", type}};
  if (type == "base") {
    view["sheet"] = idOf(params.contains("sheet") ? params["sheet"] : Json(), "a sheet");
    sheetIn(drawing, view["sheet"]);
    view["source"] = Json::array();
    view["orientation"] = "front";
    view["options"] = optionsFrom(Json::object());
    if (!params.contains("origin")) {
      throw std::invalid_argument("a base view needs its origin on the sheet");
    }
  } else if (type == "projected") {
    const Json& parent = viewIn(drawing, idOf(params.contains("parent") ? params["parent"] : Json(), "the parent of a projected view"));
    view["sheet"] = parent["sheet"];
    view["parent"] = parent["id"];
    // A child view starts with the display of its parent.
    view["options"] = parent["options"];
    if (parent.contains("assembly")) {
      view["assembly"] = parent["assembly"];
    }
  } else if (type == "section" || type == "detail") {
    const Json& parent = viewIn(drawing, idOf(params.contains("parent") ? params["parent"] : Json(), "the parent of a view"));
    view["sheet"] = parent["sheet"];
    view["parent"] = parent["id"];
    view["options"] = parent["options"];
    if (type == "section" && parent.contains("assembly")) {
      view["assembly"] = parent["assembly"];
    }
  } else {
    throw std::invalid_argument("the type of a view is base, projected, section or detail");
  }
  applyView(view, params, drawing, true);
  if (!view.contains("name")) {
    std::string label = type == "section" ? "SECTION" : type == "detail" ? "DETAIL" : "ORTHO";
    if (type == "base" && view.contains("flatPattern")) {
      label = view["flatPattern"].get<std::string>();
    } else if (type == "base") {
      label = view["orientation"].is_string() ? view["orientation"].get<std::string>() : "VIEW";
      std::transform(label.begin(), label.end(), label.begin(), [](unsigned char c) { return static_cast<char>(std::toupper(c)); });
    }
    view["name"] = freeName(drawing["views"], label + "@", id);
  }
  drawing["views"].push_back(std::move(view));
  drawing["nextView"] = id + 1;
  return drawing;
}

Json updateView(Json drawing, const Json& params) {
  const auto id = idOf(params.at("id"), "a view");
  Json changed = viewIn(drawing, id);
  if (params.contains("type") && params["type"] != changed["type"]) {
    throw std::invalid_argument("a view keeps its type");
  }
  if (params.contains("sheet") && idOf(params["sheet"], "a sheet") != changed.at("sheet")) {
    Json rest = params;
    rest.erase("sheet");
    drawing = moveView(std::move(drawing), id, idOf(params["sheet"], "a sheet"));
    rest["id"] = id;
    return rest.size() == 1 ? drawing : updateView(std::move(drawing), rest);
  }
  const Json before = viewIn(drawing, id).at("options");
  applyView(changed, params, drawing, false);
  const Json after = changed.at("options");
  if (after.value("autoUpdate", true)) {
    changed.erase("updated");
  }
  *find(drawing["views"], id) = std::move(changed);
  // The views made from this one follow a change of its display unless they were set otherwise.
  // An option left at its default is absent: null here.
  const auto optionOf = [](const Json& options, const char* key) { return options.contains(key) ? options.at(key) : Json(); };
  for (const char* key : {"hidden", "smooth", "rendering", "wireColor", "shadingTolerance"}) {
    if (optionOf(before, key) == optionOf(after, key)) {
      continue;
    }
    std::set<std::uint32_t> following{id};
    for (const std::uint32_t child : descendantsOf(drawing, id)) {
      Json& view = *find(drawing["views"], child);
      if (following.contains(view.at("parent").get<std::uint32_t>()) && optionOf(view["options"], key) == optionOf(before, key)) {
        if (after.contains(key)) {
          view["options"][key] = after.at(key);
        } else {
          view["options"].erase(key);
        }
        following.insert(child);
      }
    }
  }
  return drawing;
}

Json moveView(Json drawing, std::uint32_t id, std::uint32_t sheet) {
  sheetIn(drawing, sheet);
  std::map<std::uint32_t, std::array<double, 2>> origins;
  for (const Json& view : drawing.at("views")) {
    const auto each = view.at("id").get<std::uint32_t>();
    origins[each] = frameOf(drawing, each).origin;
  }
  Json& moving = *find(drawing["views"], id);
  // A view keeps its scale: one that followed its sheet keeps that of the sheet it leaves.
  if (moving.at("type") == "base" && !moving.contains("scale") &&
      sheetIn(drawing, moving.at("sheet").get<std::uint32_t>()).at("scale") != sheetIn(drawing, sheet).at("scale")) {
    moving["scale"] = sheetIn(drawing, moving.at("sheet").get<std::uint32_t>()).at("scale");
  }
  moving["sheet"] = sheet;
  // A projected or section view is aligned with its parent on its sheet only; elsewhere it stays where it
  // was. Moved back beside its parent, it is aligned again, at the distance it had.
  for (Json& view : drawing["views"]) {
    if (!projects(view)) {
      continue;
    }
    const Json& parent = viewIn(drawing, view.at("parent").get<std::uint32_t>());
    if (parent.at("sheet") == view.at("sheet")) {
      view.erase("origin");
    } else if (!view.contains("origin")) {
      view["origin"] = origins.at(view.at("id").get<std::uint32_t>());
    }
  }
  for (const Json& view : drawing["views"]) {
    if (!projects(view)) {
      continue;
    }
    const Json& parent = viewIn(drawing, view.at("parent").get<std::uint32_t>());
    if (sheetIn(drawing, parent.at("sheet").get<std::uint32_t>()).at("projection") != sheetIn(drawing, view.at("sheet").get<std::uint32_t>()).at("projection")) {
      throw std::invalid_argument("the sheets of " + view.at("name").get<std::string>() + " and of its parent " + parent.at("name").get<std::string>() +
                                  " would differ in projection angle: a projected or section view keeps the angle it was projected in");
    }
  }
  return drawing;
}

Json moveSheet(Json drawing, std::uint32_t id, const Json& to) {
  sheetIn(drawing, id);
  Json& sheets = drawing["sheets"];
  if (!to.is_number_integer() || to.get<std::int64_t>() < 0 || to.get<std::int64_t>() >= static_cast<std::int64_t>(sheets.size())) {
    throw std::invalid_argument("a sheet moves to a place from 0 to " + std::to_string(sheets.size() - 1));
  }
  const auto from = std::find_if(sheets.begin(), sheets.end(), [&](const Json& sheet) { return sheet.at("id") == id; });
  Json moved = std::move(*from);
  sheets.erase(from);
  sheets.insert(sheets.begin() + to.get<std::ptrdiff_t>(), std::move(moved));
  return drawing;
}

namespace {

// A projected view made a base view of the orientation, source, scale and place its frame gives.
void asBase(Json& view, const Frame& frame) {
  const auto& [right, up] = frame.axes;
  view["type"] = "base";
  for (const char* key : {"parent", "side", "direction", "label", "distance"}) {
    view.erase(key);
  }
  view["orientation"] = {{"direction", cross(up, right)}, {"up", up}};
  view["source"] = frame.source;
  view["scale"] = frame.scale;
  view["origin"] = frame.origin;
}

}  // namespace

Json copyView(Json drawing, std::uint32_t source, const Json& params, std::uint32_t& id) {
  refuseOthers(params, {"sheet", "origin", "name"}, "a copy of a view");
  const Json original = viewIn(drawing, source);
  const std::string type = original.at("type").get<std::string>();
  // Neither a section nor a detail view has a meaning without the cut or boundary on its parent.
  if (type == "section" || type == "detail") {
    throw std::invalid_argument("a " + type + " view is not copied alone: it shows the " + (type == "section" ? "cut" : "boundary") +
                                " drawn on its parent. Copy the parent view, then add a " + type + " view to the copy");
  }
  const std::uint32_t sheet = params.contains("sheet") ? idOf(params["sheet"], "a sheet") : original.at("sheet").get<std::uint32_t>();
  sheetIn(drawing, sheet);
  const Frame frame = frameOf(drawing, source);
  id = drawing.at("nextView").get<std::uint32_t>();
  Json copy = original;
  copy["id"] = id;
  // The copy of a view alone has no parent: a projected view becomes a base view seen as it was.
  if (type == "projected") {
    asBase(copy, frame);
    // A scale equal to that of the destination is left to follow it, as a base view copied that followed its sheet.
    if (sheetIn(drawing, sheet).at("scale") == frame.scale) {
      copy.erase("scale");
    }
  } else if (!copy.contains("scale") && sheetIn(drawing, sheet).at("scale") != frame.scale) {
    copy["scale"] = frame.scale;
  }
  copy["sheet"] = sheet;
  copy["origin"] = frame.origin;
  if (params.contains("origin")) {
    copy["origin"] = pointFrom(params["origin"], "the origin of a view");
  }
  // A delayed copy is given its own stamp by the session, with what the original keeps.
  copy.erase("updated");
  if (params.contains("name")) {
    copy["name"] = nameFrom(params["name"], "view");
    uniqueName(drawing["views"], copy["name"], id, "view");
  } else {
    const std::string name = original.at("name").get<std::string>();
    // The stem is shortened so that `@` and any number of an id still fit in a name.
    const std::string stem = name.substr(0, std::min(name.find('@'), longestName - 1 - std::to_string(std::numeric_limits<std::uint32_t>::max()).size()));
    copy["name"] = freeName(drawing["views"], stem + "@", id);
  }
  drawing["views"].push_back(std::move(copy));
  drawing["nextView"] = id + 1;
  // What is drawn in the view comes with the copy: its dimensions and the annotations placed in
  // it, a frame attached to one of them following its copy. Tables are not drawn in a view.
  std::map<std::uint32_t, std::uint32_t> dimensions;
  if (drawing.contains("dimensions")) {
    Json added = Json::array();
    for (const Json& dimension : drawing["dimensions"]) {
      if (dimension.at("view") == source) {
        const auto next = drawing.at("nextDimension").get<std::uint32_t>();
        dimensions[dimension.at("id").get<std::uint32_t>()] = next;
        Json one = dimension;
        one["id"] = next;
        one["view"] = id;
        added.push_back(std::move(one));
        drawing["nextDimension"] = next + 1;
      }
    }
    for (Json& one : added) {
      drawing["dimensions"].push_back(std::move(one));
    }
  }
  if (drawing.contains("annotations")) {
    static const std::set<std::string> tables{"holeTable", "partsList", "revisionTable"};
    Json added = Json::array();
    for (const Json& annotation : drawing["annotations"]) {
      if (annotation.value("view", Json()) != source || tables.contains(annotation.at("kind").get<std::string>())) {
        continue;
      }
      const auto next = drawing.at("nextAnnotation").get<std::uint32_t>();
      Json one = annotation;
      one["id"] = next;
      one["view"] = id;
      if (one.contains("attach")) {
        one["attach"]["dimension"] = dimensions.at(one["attach"].at("dimension").get<std::uint32_t>());
      }
      added.push_back(std::move(one));
      drawing["nextAnnotation"] = next + 1;
    }
    for (Json& one : added) {
      drawing["annotations"].push_back(std::move(one));
    }
  }
  return drawing;
}

Json removeView(Json drawing, std::uint32_t id) {
  viewIn(drawing, id);
  // Section and detail views go with the view they were made from, as their section line and boundary do.
  std::set<std::uint32_t> gone{id};
  for (bool grown = true; grown;) {
    grown = false;
    for (const Json& view : drawing["views"]) {
      const std::string type = view.at("type").get<std::string>();
      if ((type == "section" || type == "detail") && gone.contains(view.at("parent").get<std::uint32_t>()) &&
          gone.insert(view.at("id").get<std::uint32_t>()).second) {
        grown = true;
      }
    }
  }
  for (Json& view : drawing["views"]) {
    if (view.at("type") != "projected" || gone.contains(view.at("id").get<std::uint32_t>()) || !gone.contains(view.at("parent").get<std::uint32_t>())) {
      continue;
    }
    asBase(view, frameOf(drawing, view["id"].get<std::uint32_t>()));
  }
  Json& views = drawing["views"];
  views.erase(std::remove_if(views.begin(), views.end(), [&](const Json& view) { return gone.contains(view["id"].get<std::uint32_t>()); }), views.end());
  return dropOrphanDimensions(std::move(drawing));
}

const Json& viewOf(const Json& drawing, std::uint32_t id) { return viewIn(drawing, id); }

double scaleOf(const Json& value) { return scaleFrom(value); }

namespace {
Frame alignedFrame(const Json& drawing, std::uint32_t id);
}  // namespace

Frame frameOf(const Json& drawing, std::uint32_t id) {
  Frame frame = alignedFrame(drawing, id);
  const Json& view = viewIn(drawing, id);
  frame.sheet = view.at("sheet").get<std::uint32_t>();
  frame.lengthUnit = sheetIn(drawing, frame.sheet).value("units", "mm") == "in" ? 25.4 : 1.0;
  frame.dual = sheetIn(drawing, frame.sheet).value("dual", "");
  if (projects(view) && view.contains("origin")) {
    frame.origin = pointFrom(view["origin"], "the origin of a view");
  }
  return frame;
}

namespace {

void shadingInto(Frame& frame, const Json& options) {
  frame.shaded = options.value("rendering", "wireframe") == "shaded";
  frame.wireColor = options.value("wireColor", "");
  frame.shadingTolerance = options.value("shadingTolerance", "standard");
}

// Where a view would be on the sheet of its parent: a projected or section view is aligned with it there.
Frame alignedFrame(const Json& drawing, std::uint32_t id) {
  const Json& view = viewIn(drawing, id);
  const Json& options = view.at("options");
  if (view.at("type") == "base") {
    const Json& sheet = sheetIn(drawing, view.at("sheet").get<std::uint32_t>());
    Frame frame{viewAxes(view.at("orientation")), view.contains("scale") ? view["scale"].get<double>() : sheet.at("scale").get<double>(),
                pointFrom(view.at("origin"), "the origin of a view"), view["sheet"].get<std::uint32_t>(), view.at("source"),
                {options.at("hidden").get<bool>(), options.at("smooth").get<bool>()}, {}};
    shadingInto(frame, options);
    breaksInto(frame, nullptr, nullptr, view);
    return frame;
  }
  const Json& parentView = viewIn(drawing, view.at("parent").get<std::uint32_t>());
  Frame frame = frameOf(drawing, view.at("parent").get<std::uint32_t>());
  const Frame parent = frame;
  frame.options = {options.at("hidden").get<bool>(), options.at("smooth").get<bool>()};
  // A detail view shows the shading of its parent, whatever its own options say.
  if (view["type"] != "detail") {
    shadingInto(frame, options);
  }
  frame.breaks.clear();
  if (view["type"] == "detail") {
    const std::array<double, 2> centre = pointFrom(view.at("center"), "the centre of a detail view");
    const std::array<double, 2> at = pointFrom(view.at("origin"), "the origin of a view");
    frame.scale = view.at("scale").get<double>();
    frame.origin = {at[0] - frame.scale * centre[0], at[1] - frame.scale * centre[1]};
    return frame;
  }
  const double distance = view.at("distance").get<double>();
  const Vector right = frame.axes.right;
  const Vector up = frame.axes.up;
  const Vector eye = cross(up, right);
  // ISO 5456-2: in third angle a view goes on the side it is seen from; in
  // first angle on the opposite side.
  const bool first = sheetIn(drawing, frame.sheet).at("projection") == "first";
  if (view.contains("direction")) {
    // An auxiliary view: the parent turned about its hinge line, which keeps its direction on the sheet,
    // the axis across it becoming the direction of sight.
    const std::array<double, 2> d = view["direction"].get<std::array<double, 2>>();
    const double fx = first ? -d[0] : d[0];
    const double fy = first ? -d[1] : d[1];
    const Vector hinge{-fy * right[0] + fx * up[0], -fy * right[1] + fx * up[1], -fy * right[2] + fx * up[2]};
    // Reverse Cut Direction sees the view from the other side: the eye is turned round, the hinge kept,
    // so that the hinge keeps its slope on the sheet (negating `right` would mirror it).
    const double e = view.value("reversed", false) ? -1.0 : 1.0;
    frame.axes = {{e * fx * eye[0] - fy * hinge[0], e * fx * eye[1] - fy * hinge[1], e * fx * eye[2] - fy * hinge[2]},
                  {e * fy * eye[0] + fx * hinge[0], e * fy * eye[1] + fx * hinge[1], e * fy * eye[2] + fx * hinge[2]}};
    frame.origin[0] += distance * d[0];
    frame.origin[1] += distance * d[1];
    breaksInto(frame, &parent, &parentView, view);
    return frame;
  }
  const std::string side = view.at("side").get<std::string>();
  const std::string from = !first ? side : side == "right" ? "left" : side == "left" ? "right" : side == "above" ? "below" : "above";
  if (from == "right") {
    frame.axes = {eye, up};
  } else if (from == "left") {
    frame.axes = {negated(eye), up};
  } else if (from == "above") {
    frame.axes = {right, eye};
  } else {
    frame.axes = {right, negated(eye)};
  }
  // Reverse Cut Direction: the section is seen from the other side, and stays where it stands.
  if (view.value("reversed", false)) {
    frame.axes.right = negated(frame.axes.right);
  }
  if (side == "right" || side == "left") {
    frame.origin[0] += side == "right" ? distance : -distance;
  } else {
    frame.origin[1] += side == "above" ? distance : -distance;
  }
  breaksInto(frame, &parent, &parentView, view);
  return frame;
}

}  // namespace

std::array<double, 2> sizeOf(const Json& sheet) {
  if (sheet.at("size").is_object()) {
    return {sheet["size"].at("width").get<double>(), sheet["size"].at("height").get<double>()};
  }
  const auto standard = std::find_if(standardSizes.begin(), standardSizes.end(), [&](const StandardSize& one) { return sheet["size"] == one.name; });
  const bool landscape = sheet.value("orientation", Json()) == "landscape";
  return {landscape ? standard->longer : standard->shorter, landscape ? standard->shorter : standard->longer};
}

Json describe(const Json& drawing) {
  Json described = drawing;
  for (Json& sheet : described["sheets"]) {
    const auto [width, height] = sizeOf(sheet);
    sheet["width"] = width;
    sheet["height"] = height;
  }
  for (Json& view : described["views"]) {
    const Frame frame = frameOf(drawing, view["id"].get<std::uint32_t>());
    view["frame"] = {{"right", frame.axes.right}, {"up", frame.axes.up}, {"scale", frame.scale}, {"origin", frame.origin}, {"source", frame.source}};
    if (!frame.breaks.empty()) {
      view["frame"]["breaks"] = Json::array();
      for (const Break& one : frame.breaks) {
        view["frame"]["breaks"].push_back({{"axis", one.axis}, {"from", one.from}, {"to", one.to}, {"gap", one.gap}});
      }
    }
  }
  return described;
}

Json onSheet(const Json& projection, const Frame& frame) {
  const double s = frame.scale;
  const auto point = [&](const Json& at) { return Json::array({frame.origin[0] + s * at[0].get<double>(), frame.origin[1] + s * at[1].get<double>()}); };
  Json laid = projection;
  for (auto& [category, curves] : laid["curves"].items()) {
    for (Json& curve : curves) {
      for (const char* key : {"start", "end", "center"}) {
        if (curve.contains(key)) {
          curve[key] = point(curve[key]);
        }
      }
      for (const char* key : {"length", "radius", "majorRadius", "minorRadius"}) {
        if (curve.contains(key)) {
          curve[key] = s * curve[key].get<double>();
        }
      }
      if (curve.contains("points")) {
        for (Json& at : curve["points"]) {
          at = point(at);
        }
      }
    }
  }
  laid["bounds"] = {{"min", point(projection["bounds"]["min"])}, {"max", point(projection["bounds"]["max"])}};
  laid["origin"] = frame.origin;
  laid["scale"] = s;
  laid["sheet"] = frame.sheet;
  return laid;
}

}  // namespace model::drawing
