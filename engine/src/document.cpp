// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "simulation_study.hpp"
#include "model/document.hpp"
#include "kernel/interruption.hpp"
#include "facets.hpp"
#include "markers.hpp"
#include "mass.hpp"
#include "measure_between.hpp"
#include "stage_timing.hpp"

#include <algorithm>
#include <functional>
#include <iterator>
#include <array>
#include <cctype>
#include <cstddef>
#include <cstdio>
#include <cstdlib>
#include <cmath>
#include <exception>
#include <iomanip>
#include <initializer_list>
#include <limits>
#include <map>
#include <optional>
#include <random>
#include <regex>
#include <set>
#include <sstream>
#include <stdexcept>
#include <string_view>
#include <utility>

#include "drawing_model.hpp"
#include "model/materials.hpp"
#include "model/visual_materials.hpp"
#include "features.hpp"
#include "pmi.hpp"
#include "replay.hpp"

namespace model {

namespace {

std::uint32_t checkedLayer(const Json& layer) {
  if (!layer.is_number_integer() || layer.get<std::int64_t>() < 1 || layer.get<std::int64_t>() > layerCount) {
    throw std::invalid_argument("a layer is a whole number from 1 to 256");
  }
  return layer.get<std::uint32_t>();
}

std::string checkedStatus(const std::string& status) {
  if (status != "selectable" && status != "visibleOnly" && status != "invisible") {
    throw std::invalid_argument(R"(the status of a layer is "selectable", "visibleOnly" or "invisible")");
  }
  return status;
}

// The bounds are those the CSYS Display dialog of the interface clamps to.
Json checkedCsysDisplay(Json merged, const Json& display) {
  if (!display.is_object()) {
    throw std::invalid_argument("the display of a CSYS is an object");
  }
  const auto positive = [](const Json& value, double most, const char* what) {
    if (!value.is_number() || !(value.get<double>() > 0.0) || value.get<double>() > most) {
      throw std::invalid_argument(std::string(what) + " is a number of pixels above 0 and up to " + std::to_string(static_cast<int>(most)));
    }
  };
  for (const auto& [key, value] : display.items()) {
    if (value.is_null()) {
      merged.erase(key);
      continue;
    }
    if (key == "size") {
      positive(value, 400.0, "the size of a CSYS");
    } else if (key == "width") {
      positive(value, 10.0, "the axis width of a CSYS");
    } else if (key == "color") {
      const bool rgb = value.is_array() && value.size() == 3 && std::all_of(value.begin(), value.end(), [](const Json& c) {
                         return c.is_number_integer() && c.get<std::int64_t>() >= 0 && c.get<std::int64_t>() <= 255;
                       });
      if (!rgb) {
        throw std::invalid_argument("the color of a CSYS is [r, g, b], whole numbers from 0 to 255");
      }
    } else if (key == "hidden") {
      static const std::set<std::string> parts = {"X", "Y", "Z", "XY", "XZ", "YZ"};
      const bool named = value.is_array() && std::all_of(value.begin(), value.end(), [](const Json& part) {
                           return part.is_string() && parts.count(part.get<std::string>()) == 1;
                         });
      if (!named || std::set<Json>(value.begin(), value.end()).size() != value.size()) {
        throw std::invalid_argument("the hidden parts of a CSYS are a list of distinct names among X, Y, Z, XY, XZ, YZ");
      }
      if (value.empty()) {
        merged.erase(key);
        continue;
      }
    } else {
      throw std::invalid_argument("a CSYS display has no setting " + key + ": only size, width, color and hidden");
    }
    merged[key] = value;
  }
  return merged;
}

Json featureVisibilityToJson(const std::map<std::uint32_t, bool>& visibility) {
  Json result = Json::object();
  for (const auto& [feature, visible] : visibility) {
    result[std::to_string(feature)] = visible;
  }
  return result;
}

Json csysDisplaysToJson(const std::map<std::uint32_t, Json>& displays) {
  Json result = Json::object();
  for (const auto& [feature, display] : displays) {
    result[std::to_string(feature)] = display;
  }
  return result;
}

const std::set<std::string>& displayKeys() {
  static const std::set<std::string> keys = {"color", "translucency", "font", "width"};
  return keys;
}

// The line fonts and widths (millimetres) Edit Object Display offers; the interface lists the same.
void checkDisplaySetting(const std::string& key, const Json& value) {
  if (key == "color") {
    const bool triple = value.is_array() && value.size() == 3 && std::all_of(value.begin(), value.end(), [](const Json& part) {
      return part.is_number() && part.get<double>() >= 0.0 && part.get<double>() <= 1.0;
    });
    if (!triple) {
      throw std::invalid_argument("a color is three numbers from 0 to 1: red, green, blue");
    }
  } else if (key == "translucency") {
    if (!value.is_number() || value.get<double>() < 0.0 || value.get<double>() > 100.0) {
      throw std::invalid_argument("a translucency is a number from 0 to 100");
    }
  } else if (key == "font") {
    static const std::set<std::string> fonts = {"solid", "dashed", "phantom", "centerline", "dotted", "longDashed", "dottedDashed"};
    if (!value.is_string() || fonts.count(value.get<std::string>()) == 0) {
      throw std::invalid_argument("a line font is solid, dashed, phantom, centerline, dotted, longDashed or dottedDashed");
    }
  } else if (key == "width") {
    static const std::array<double, 9> widths = {0.13, 0.18, 0.25, 0.35, 0.5, 0.7, 1.0, 1.4, 2.0};
    const bool listed = value.is_number() && std::any_of(widths.begin(), widths.end(), [&](double width) { return std::abs(width - value.get<double>()) < 1e-9; });
    if (!listed) {
      throw std::invalid_argument("a line width is one of 0.13, 0.18, 0.25, 0.35, 0.5, 0.7, 1, 1.4 and 2 millimetres");
    }
  }
}

void checkedCsysPart(const std::string& part) {
  static const std::set<std::string> parts = {"X", "Y", "Z", "XY", "XZ", "YZ"};
  if (parts.count(part) == 0) {
    throw std::invalid_argument("a part of a datum coordinate system is X, Y, Z, XY, XZ or YZ, not " + part);
  }
}

// `display` merged into `merged`, a null taking a setting away; only the settings in `keys` are kept.
Json checkedObjectDisplay(Json merged, const Json& display, const std::set<std::string>& keys) {
  if (!display.is_object()) {
    throw std::invalid_argument("the display of an object is an object");
  }
  for (const auto& [key, value] : display.items()) {
    if (displayKeys().count(key) == 0) {
      throw std::invalid_argument("an object display has no setting " + key + ": only color, translucency, font and width");
    }
    if (!value.is_null()) {
      checkDisplaySetting(key, value);
    }
    if (keys.count(key) == 0) {
      continue;
    }
    if (value.is_null()) {
      merged.erase(key);
    } else {
      merged[key] = value;
    }
  }
  return merged;
}

std::uint32_t displayKey(const std::string& key, const char* what) {
  // `std::stoul` alone would take "-1" or "7x" and wrap a number above 32 bits.
  const bool whole = !key.empty() && key.size() <= 10 && std::all_of(key.begin(), key.end(), [](char c) { return c >= '0' && c <= '9'; });
  if (!whole || std::stoull(key) > std::numeric_limits<std::uint32_t>::max()) {
    throw std::invalid_argument(std::string("the display of ") + what + " is kept by feature id, not by \"" + key + "\"");
  }
  return static_cast<std::uint32_t>(std::stoull(key));
}

bool sameViewName(const std::string& a, const std::string& b) {
  return a.size() == b.size() && std::equal(a.begin(), a.end(), b.begin(), [](char x, char y) {
           return std::tolower(static_cast<unsigned char>(x)) == std::tolower(static_cast<unsigned char>(y));
         });
}

std::string trimmed(const std::string& text) {
  const auto first = text.find_first_not_of(" \t\r\n");
  return first == std::string::npos ? std::string() : text.substr(first, text.find_last_not_of(" \t\r\n") - first + 1);
}

// `{orientation, centre, half}` of a camera as `what` names it; throws when it is not one.
Json checkedCamera(const Json& camera, const std::string& what) {
  const auto finite = [](const Json& value) { return value.is_number() && std::isfinite(value.get<double>()); };
  const auto list = [&](const char* key, std::size_t size) {
    const Json& value = camera.contains(key) ? camera[key] : Json();
    if (!value.is_array() || value.size() != size || !std::all_of(value.begin(), value.end(), finite)) {
      throw std::invalid_argument(std::string("the ") + key + " of " + what + " is " + std::to_string(size) + " finite numbers");
    }
    return value;
  };
  const Json orientation = list("orientation", 4);
  const Json centre = list("centre", 3);
  if (!camera.contains("half") || !finite(camera["half"]) || !(camera["half"].get<double>() > 0.0)) {
    throw std::invalid_argument("the half height of " + what + " is a number above 0");
  }
  return {{"orientation", orientation}, {"centre", centre}, {"half", camera["half"]}};
}

void onlyKeys(const Json& object, std::initializer_list<const char*> keys, const std::string& what) {
  for (const auto& [key, value] : object.items()) {
    if (std::none_of(keys.begin(), keys.end(), [&](const char* allowed) { return key == allowed; })) {
      std::string message = what;
      message += " has no ";
      message += key;
      message += ": only";
      const char* separator = " ";
      for (const char* allowed : keys) {
        message += separator;
        message += allowed;
        separator = ", ";
      }
      throw std::invalid_argument(message);
    }
  }
}

// The named view in its stored form, its name trimmed; throws when it is not one.
Json checkedView(const Json& view) {
  if (!view.is_object()) {
    throw std::invalid_argument("a named view is an object");
  }
  onlyKeys(view, {"name", "orientation", "centre", "half"}, "a named view");
  const std::string name = view.contains("name") && view["name"].is_string() ? trimmed(view["name"].get<std::string>()) : std::string();
  if (name.empty()) {
    throw std::invalid_argument("a named view has a name");
  }
  Json checked = {{"name", name}};
  checked.update(checkedCamera(view, "a named view"));
  return checked;
}

// A member names what a selection kept: a face, an edge or a body by its name, a feature by its id, a
// component by the ids of its path from the document shown; nothing else, so that a reload finds it again.
Json checkedSetMember(const Json& member) {
  if (!member.is_object() || !member.contains("kind") || !member["kind"].is_string()) {
    throw std::invalid_argument("a member of a selection set is an object with a kind");
  }
  const std::string kind = member["kind"].get<std::string>();
  if (kind == "face" || kind == "edge" || kind == "body") {
    onlyKeys(member, {"kind", "name"}, "a member of a selection set");
    if (!member.contains("name") || !member["name"].is_string() || member["name"].get<std::string>().empty()) {
      throw std::invalid_argument("a " + kind + " of a selection set has a name");
    }
    return member;
  }
  if (kind == "feature") {
    onlyKeys(member, {"kind", "id"}, "a member of a selection set");
    if (!member.contains("id") || !member["id"].is_number_unsigned() || member["id"].get<std::uint64_t>() == 0) {
      throw std::invalid_argument("a feature of a selection set has an id");
    }
    return member;
  }
  if (kind == "component") {
    onlyKeys(member, {"kind", "path"}, "a member of a selection set");
    const Json& path = member.contains("path") ? member["path"] : Json();
    if (!path.is_array() || path.empty() ||
        std::any_of(path.begin(), path.end(), [](const Json& id) { return !id.is_number_unsigned() || id.get<std::uint64_t>() == 0; })) {
      throw std::invalid_argument("a component of a selection set has a path of ids");
    }
    return member;
  }
  throw std::invalid_argument("a member of a selection set is a face, an edge, a body, a feature or a component, not " + kind);
}

}  // namespace

Json checkedUserAttributes(const Json& attributes) {
  if (!attributes.is_object()) {
    throw std::invalid_argument("attributes are an object of titles and values");
  }
  Json checked = Json::object();
  for (const auto& [title, value] : attributes.items()) {
    const std::string clean = trimmed(title);
    if (clean.empty() || clean.size() > 128) {
      throw std::invalid_argument("an attribute has a title of 1 to 128 characters");
    }
    if (!value.is_string() && !value.is_number() && !value.is_boolean()) {
      throw std::invalid_argument("the attribute " + clean + " is text, a number, or true or false");
    }
    if (checked.contains(clean)) {
      throw std::invalid_argument("two attributes are titled " + clean);
    }
    checked[clean] = value;
  }
  return checked;
}

namespace {

// The selection set in its stored form, its name trimmed and each member once; throws when it is not one.
Json checkedSelectionSet(const Json& set) {
  if (!set.is_object()) {
    throw std::invalid_argument("a selection set is an object");
  }
  onlyKeys(set, {"name", "members"}, "a selection set");
  const std::string name = set.contains("name") && set["name"].is_string() ? trimmed(set["name"].get<std::string>()) : std::string();
  if (name.empty()) {
    throw std::invalid_argument("a selection set has a name");
  }
  if (!set.contains("members") || !set["members"].is_array() || set["members"].empty()) {
    throw std::invalid_argument("a selection set has members");
  }
  Json members = Json::array();
  for (const Json& member : set["members"]) {
    Json checked = checkedSetMember(member);
    if (std::find(members.begin(), members.end(), checked) == members.end()) {
      members.push_back(std::move(checked));
    }
  }
  return {{"name", name}, {"members", std::move(members)}};
}

struct LayoutShape {
  const char* name;
  std::size_t columns;
  std::size_t rows;
  std::size_t views;
};

// Must match `LAYOUTS` of the interface: a layout's views fill its grid, L3 joining two cells.
constexpr std::array<LayoutShape, 6> layoutShapes{{{"L1", 1, 1, 1}, {"L2", 2, 1, 2}, {"L3", 2, 2, 3}, {"L4", 2, 2, 4}, {"L6", 3, 2, 6}, {"L9", 3, 3, 9}}};
constexpr std::array<const char*, 8> standardViews{"trimetric", "isometric", "top", "front", "right", "back", "bottom", "left"};

// The saved layout in its stored form, its name trimmed; throws when it is not one.
Json checkedLayout(const Json& saved) {
  if (!saved.is_object()) {
    throw std::invalid_argument("a saved layout is an object");
  }
  onlyKeys(saved, {"name", "layout", "cameras"}, "a saved layout");
  const std::string name = saved.contains("name") && saved["name"].is_string() ? trimmed(saved["name"].get<std::string>()) : std::string();
  if (name.empty()) {
    throw std::invalid_argument("a saved layout has a name");
  }
  if (std::any_of(layoutShapes.begin(), layoutShapes.end(), [&](const LayoutShape& shape) { return sameViewName(shape.name, name); })) {
    throw std::invalid_argument(name + " is a standard layout and cannot be a name");
  }
  const Json& layout = saved.contains("layout") ? saved["layout"] : Json();
  if (!layout.is_object()) {
    throw std::invalid_argument("the layout of a saved layout is an object");
  }
  onlyKeys(layout, {"name", "views", "work", "columns", "rows"}, "the layout of a saved layout");
  const std::string kind = layout.contains("name") && layout["name"].is_string() ? layout["name"].get<std::string>() : std::string();
  const auto shape = std::find_if(layoutShapes.begin(), layoutShapes.end(), [&](const LayoutShape& each) { return kind == each.name; });
  if (shape == layoutShapes.end()) {
    throw std::invalid_argument("a saved layout is L1, L2, L3, L4, L6 or L9");
  }
  const Json& views = layout.contains("views") ? layout["views"] : Json();
  const auto standard = [](const Json& view) {
    return view.is_string() && std::any_of(standardViews.begin(), standardViews.end(), [&](const char* each) { return view.get<std::string>() == each; });
  };
  if (!views.is_array() || views.size() != shape->views || !std::all_of(views.begin(), views.end(), standard)) {
    throw std::invalid_argument("the views of layout " + kind + " are " + std::to_string(shape->views) + " standard views");
  }
  const Json& work = layout.contains("work") ? layout["work"] : Json();
  if (!work.is_number_unsigned() || work.get<std::size_t>() >= shape->views) {
    throw std::invalid_argument("the Work View of a saved layout is the index of one of its views");
  }
  const auto shares = [&](const char* key, std::size_t size) {
    const Json& value = layout.contains(key) ? layout[key] : Json();
    const auto share = [](const Json& each) { return each.is_number() && std::isfinite(each.get<double>()) && each.get<double>() > 0.0; };
    if (!value.is_array() || value.size() != size || !std::all_of(value.begin(), value.end(), share)) {
      throw std::invalid_argument(std::string("the ") + key + " of layout " + kind + " are " + std::to_string(size) + " shares above 0");
    }
    return value;
  };
  const Json columns = shares("columns", shape->columns);
  const Json rows = shares("rows", shape->rows);
  const Json& cameras = saved.contains("cameras") ? saved["cameras"] : Json();
  if (!cameras.is_array() || cameras.size() != shape->views) {
    throw std::invalid_argument("a saved layout has a camera for each of its views");
  }
  Json checkedCameras = Json::array();
  for (const Json& camera : cameras) {
    if (!camera.is_object()) {
      throw std::invalid_argument("the camera of a view of a saved layout is an object");
    }
    onlyKeys(camera, {"orientation", "centre", "half"}, "the camera of a view of a saved layout");
    checkedCameras.push_back(checkedCamera(camera, "the camera of a view of a saved layout"));
  }
  return {{"name", name}, {"layout", {{"name", kind}, {"views", views}, {"work", work}, {"columns", columns}, {"rows", rows}}}, {"cameras", std::move(checkedCameras)}};
}

// The view section in its stored form, its name trimmed; throws when it is not one.
Json checkedSection(const Json& section) {
  if (!section.is_object()) {
    throw std::invalid_argument("a view section is an object");
  }
  onlyKeys(section, {"name", "type", "origin", "normal", "xAxis", "offset", "thickness", "size", "cap", "curves", "manipulator"}, "a view section");
  const std::string name = section.contains("name") && section["name"].is_string() ? trimmed(section["name"].get<std::string>()) : std::string();
  if (name.empty()) {
    throw std::invalid_argument("a view section has a name");
  }
  const auto finite = [](const Json& value) { return value.is_number() && std::isfinite(value.get<double>()); };
  const auto at = [&](const Json& object, const char* key) -> const Json& {
    static const Json none;
    return object.contains(key) ? object[key] : none;
  };
  const std::string type = at(section, "type").is_string() ? at(section, "type").get<std::string>() : std::string();
  if (type != "one" && type != "two" && type != "box") {
    throw std::invalid_argument("the type of a view section is one, two or box");
  }
  const auto vector = [&](const char* key) {
    const Json& value = at(section, key);
    if (!value.is_array() || value.size() != 3 || !std::all_of(value.begin(), value.end(), finite)) {
      throw std::invalid_argument(std::string("the ") + key + " of a view section is 3 finite numbers");
    }
    return std::array<double, 3>{value[0].get<double>(), value[1].get<double>(), value[2].get<double>()};
  };
  vector("origin");
  const auto normal = vector("normal");
  const auto xAxis = vector("xAxis");
  const double normalLength = std::hypot(normal[0], normal[1], normal[2]);
  const double xLength = std::hypot(xAxis[0], xAxis[1], xAxis[2]);
  const double cosine = normalLength > 0.0 && xLength > 0.0 ? (normal[0] * xAxis[0] + normal[1] * xAxis[1] + normal[2] * xAxis[2]) / (normalLength * xLength) : 1.0;
  if (normalLength < 1e-12 || xLength < 1e-12 || std::abs(cosine) > 1e-6) {
    throw std::invalid_argument("the normal and the X axis of a view section are perpendicular and not zero");
  }
  if (!finite(at(section, "offset"))) {
    throw std::invalid_argument("the offset of a view section is a finite number");
  }
  if (!finite(at(section, "thickness")) || !(at(section, "thickness").get<double>() > 0.0)) {
    throw std::invalid_argument("the thickness of a view section is a number above 0");
  }
  const Json& size = at(section, "size");
  if (!size.is_array() || size.size() != 2 || !std::all_of(size.begin(), size.end(), [&](const Json& each) { return finite(each) && each.get<double>() > 0.0; })) {
    throw std::invalid_argument("the size of a view section is 2 numbers above 0");
  }
  const auto colour = [&](const Json& value, const std::string& what) {
    const auto unit = [&](const Json& each) { return finite(each) && each.get<double>() >= 0.0 && each.get<double>() <= 1.0; };
    if (!(value.is_string() && value.get<std::string>() == "body") && !(value.is_array() && value.size() == 3 && std::all_of(value.begin(), value.end(), unit))) {
      throw std::invalid_argument("the colour of " + what + " is \"body\" or 3 numbers from 0 to 1");
    }
  };
  const Json& cap = at(section, "cap");
  if (!cap.is_object()) {
    throw std::invalid_argument("the cap of a view section is an object");
  }
  onlyKeys(cap, {"show", "colour"}, "the cap of a view section");
  if (!at(cap, "show").is_boolean()) {
    throw std::invalid_argument("the cap of a view section is shown or not");
  }
  colour(at(cap, "colour"), "the cap of a view section");
  const Json& curves = at(section, "curves");
  if (!curves.is_object()) {
    throw std::invalid_argument("the curves of a view section are an object");
  }
  onlyKeys(curves, {"show", "colour", "width"}, "the curves of a view section");
  if (!at(curves, "show").is_boolean()) {
    throw std::invalid_argument("the curves of a view section are shown or not");
  }
  colour(at(curves, "colour"), "the curves of a view section");
  const Json& width = at(curves, "width");
  if (!width.is_number_integer() || width.get<int>() < 1 || width.get<int>() > 5) {
    throw std::invalid_argument("the width of the curves of a view section is a whole number from 1 to 5");
  }
  if (!at(section, "manipulator").is_boolean()) {
    throw std::invalid_argument("the manipulator of a view section is shown or not");
  }
  Json checked = section;
  checked["name"] = name;
  return checked;
}

Json checkedAnalysis(const Json& object) {
  if (!object.is_object() || !object.value("name", Json()).is_string() || trimmed(object["name"].get<std::string>()).empty()) {
    throw std::invalid_argument("an analysis object is an object with a name");
  }
  const std::string kind = object.value("kind", Json()).is_string() ? object["kind"].get<std::string>() : "";
  if (kind != "comb" && kind != "shade" && kind != "reflection" && kind != "draft" && kind != "section" && kind != "continuity" && kind != "deviation") {
    throw std::invalid_argument("an analysis object is a comb, a shade, a reflection, a draft, a section, a continuity or a deviation");
  }
  const Json refs = object.value("refs", Json());
  if (!refs.is_array() || refs.empty() ||
      !std::all_of(refs.begin(), refs.end(), [](const Json& ref) { return ref.is_object() && ref.value("type", Json()).is_string(); })) {
    throw std::invalid_argument("an analysis object analyses one or more edges, curves or faces");
  }
  if (!object.value("settings", Json()).is_object() || !object.value("visible", Json()).is_boolean()) {
    throw std::invalid_argument("an analysis object has its settings and is shown or not");
  }
  onlyKeys(object, {"name", "kind", "refs", "settings", "visible"}, "an analysis object");
  Json kept = object;
  kept["name"] = trimmed(object["name"].get<std::string>());
  return kept;
}

Json checkedMeasurement(const Json& object) {
  if (!object.is_object() || !object.value("name", Json()).is_string() || trimmed(object["name"].get<std::string>()).empty()) {
    throw std::invalid_argument("a kept measurement is an object with a name");
  }
  const auto isPoint = [](const Json& at) { return at.is_array() && at.size() == 3 && std::all_of(at.begin(), at.end(), [](const Json& c) { return c.is_number(); }); };
  const auto isTerm = [](const Json& term) { return term.is_object() && term.value("what", Json()).is_string() && term.contains("params") && term.value("key", Json()).is_string(); };
  const Json rows = object.value("rows", Json());
  if (!rows.is_array() || rows.empty() || !std::all_of(rows.begin(), rows.end(), [&](const Json& row) {
        if (!row.is_object() || !row.value("label", Json()).is_string() || !row.value("text", Json()).is_string()) return false;
        const Json terms = row.value("terms", Json::array());
        return terms.is_array() && std::all_of(terms.begin(), terms.end(), isTerm);
      })) {
    throw std::invalid_argument("a kept measurement has one or more rows, each a label, a text and the terms it is measured by");
  }
  const Json lines = object.value("lines", Json::array());
  if (!lines.is_array() || lines.size() % 6 != 0 || !std::all_of(lines.begin(), lines.end(), [](const Json& c) { return c.is_number(); })) {
    throw std::invalid_argument("the lines of a kept measurement are pairs of points");
  }
  if (!isPoint(object.value("at", Json())) || !object.value("associative", Json()).is_boolean() || !object.value("visible", Json()).is_boolean()) {
    throw std::invalid_argument("a kept measurement is written at a point, associative or not, shown or not");
  }
  if (object.contains("leader")) {
    const Json& leader = object["leader"];
    if (!leader.is_object() || !leader.value("what", Json()).is_string() || !leader.contains("params") || !leader.value("a", Json()).is_string() || !leader.value("b", Json()).is_string()) {
      throw std::invalid_argument("the leader of a kept measurement is a measure and the pointers to its two ends");
    }
  }
  onlyKeys(object, {"name", "rows", "leader", "lines", "at", "associative", "visible"}, "a kept measurement");
  Json kept = object;
  kept["name"] = trimmed(object["name"].get<std::string>());
  kept["lines"] = lines;
  return kept;
}

Json checkedLight(const Json& light) {
  if (!light.is_object() || !light.value("name", Json()).is_string() || trimmed(light["name"].get<std::string>()).empty()) {
    throw std::invalid_argument("a light is an object with a name");
  }
  const std::string kind = light.value("kind", Json()).is_string() ? light["kind"].get<std::string>() : "";
  if (kind != "distant" && kind != "point" && kind != "spot" && kind != "area") {
    throw std::invalid_argument("a light is distant, point, spot or area");
  }
  const std::string fixed = light.value("fixed", Json()).is_string() ? light["fixed"].get<std::string>() : "";
  if (!light.value("on", Json()).is_boolean() || (fixed != "observer" && fixed != "part")) {
    throw std::invalid_argument("a light is on or off and fixed to the observer or to the part");
  }
  const auto numbers = [&](const char* key, double low, double high) {
    const Json list = light.value(key, Json());
    return list.is_array() && list.size() == 3 &&
           std::all_of(list.begin(), list.end(), [&](const Json& k) { return k.is_number() && std::isfinite(k.get<double>()) && k.get<double>() >= low && k.get<double>() <= high; });
  };
  const double huge = std::numeric_limits<double>::max();
  if (!numbers("color", 0.0, 255.0) || !numbers("position", -huge, huge) || !numbers("target", -huge, huge)) {
    throw std::invalid_argument("a light has a colour of three values from 0 to 255, a position and a target");
  }
  const double intensity = light.value("intensity", -1.0);
  if (!(intensity >= 0.0 && intensity <= 1.0)) {
    throw std::invalid_argument("the intensity of a light is from 0 to 1");
  }
  if (kind == "spot" && !(light.value("cone", 0.0) >= 1.0 && light.value("cone", 0.0) <= 179.0)) {
    throw std::invalid_argument("the cone angle of a spot light is from 1 to 179 degrees");
  }
  if (kind == "area" && !(light.value("width", 0.0) > 0.0 && light.value("height", 0.0) > 0.0)) {
    throw std::invalid_argument("an area light has a width and a height above 0");
  }
  onlyKeys(light, {"name", "kind", "on", "color", "intensity", "fixed", "position", "target", "cone", "width", "height"}, "a light");
  Json kept = light;
  kept["name"] = trimmed(light["name"].get<std::string>());
  return kept;
}

// The scene of Studio and Ray Traced Studio kept with the part. The environment's name is the
// interface's to resolve: one it no longer knows falls back to its default there, not here.
Json checkedScene(const Json& scene) {
  if (!scene.is_object()) {
    throw std::invalid_argument("a scene is an object");
  }
  const Json map = scene.value("map", Json());
  if (!map.is_string() || map.get<std::string>().empty()) {
    throw std::invalid_argument("the environment of a scene is a name");
  }
  const double environment = scene.value("environment", -1.0);
  if (!(environment > 0.0 && environment <= 4.0)) {
    throw std::invalid_argument("the intensity of a scene is above 0, at most 4");
  }
  const std::string background = scene.value("background", Json()).is_string() ? scene["background"].get<std::string>() : "";
  if (background != "window" && background != "environment") {
    throw std::invalid_argument("the background of a scene is the window's or the environment");
  }
  if (!scene.value("groundShadow", Json()).is_boolean()) {
    throw std::invalid_argument("the ground shadow of a scene is on or off");
  }
  const double rotation = scene.value("rotation", -1.0);
  if (!(rotation >= 0.0 && rotation < 360.0)) {
    throw std::invalid_argument("the rotation of a scene is from 0 to 360 degrees");
  }
  onlyKeys(scene, {"map", "environment", "background", "groundShadow", "rotation"}, "a scene");
  return scene;
}

Json checkedFloor(const Json& floor) {
  if (!floor.is_object() || !floor.value("on", Json()).is_boolean()) {
    throw std::invalid_argument("a floor is an object, on or off");
  }
  const std::string plane = floor.value("plane", Json()).is_string() ? floor["plane"].get<std::string>() : "";
  const bool custom = plane == "face" || plane == "vector";
  if (plane != "xy" && plane != "xz" && plane != "yz" && !custom) {
    throw std::invalid_argument("a floor lies on xy, xz, yz, a face or a vector");
  }
  const Json normal = floor.value("normal", Json());
  const bool triple = normal.is_array() && normal.size() == 3 &&
                      std::all_of(normal.begin(), normal.end(), [](const Json& k) { return k.is_number() && std::isfinite(k.get<double>()); });
  if (custom != (triple && std::hypot(normal[0].get<double>(), normal[1].get<double>(), normal[2].get<double>()) > 1e-9) || (!custom && !normal.is_null())) {
    throw std::invalid_argument("a floor on a face or a vector has a normal of three numbers, not zero; another has none");
  }
  const Json offset = floor.value("offset", Json());
  if (!offset.is_null() && !(offset.is_number() && std::isfinite(offset.get<double>()))) {
    throw std::invalid_argument("the offset of a floor is a number or null");
  }
  const std::string material = floor.value("material", Json()).is_string() ? floor["material"].get<std::string>() : "";
  if (material != "shadowCatcher" && material != "matte" && material != "glossy" && material != "mirror") {
    throw std::invalid_argument("a floor is a shadow catcher, matte, glossy or a mirror");
  }
  const double roughness = floor.value("roughness", -1.0);
  if (!(roughness >= 0.0 && roughness <= 1.0)) {
    throw std::invalid_argument("the roughness of a floor is from 0 to 1");
  }
  const Json color = floor.value("color", Json());
  if (!color.is_array() || color.size() != 3 ||
      !std::all_of(color.begin(), color.end(), [](const Json& k) { return k.is_number() && k.get<double>() >= 0.0 && k.get<double>() <= 255.0; })) {
    throw std::invalid_argument("the colour of a floor is three values from 0 to 255");
  }
  // The reference of the face or datum plane the floor was laid on, which the interface resolves again
  // at each change of the part; the engine keeps it as given, `normal` and `offset` being the fallback.
  const Json ref = floor.value("ref", Json());
  if (!ref.is_null() && (!ref.is_object() || plane != "face")) {
    throw std::invalid_argument("the reference of a floor is an object, on a floor laid on a face or a plane");
  }
  onlyKeys(floor, {"on", "plane", "normal", "offset", "material", "roughness", "color", "ref"}, "a floor");
  Json kept = floor;
  kept.erase("ref");
  if (!ref.is_null()) {
    kept["ref"] = ref;
  }
  kept["normal"] = normal;
  kept["offset"] = offset;
  return kept;
}

// Keeps the entries of `stored` that `check` accepts, the first of each name.
Json checkedAnimation(const Json& study) {
  if (!study.is_object() || !study.contains("name") || !study["name"].is_string() || trimmed(study["name"].get<std::string>()).empty()) {
    throw std::invalid_argument("an animation study is an object with a name");
  }
  const double rate = study.value("fps", 0.0);
  const double length = study.value("duration", 0.0);
  if (!(rate >= 1.0 && rate <= 120.0) || !(length > 0.0 && length <= 3600.0) || !study.value("tracks", Json()).is_array()) {
    throw std::invalid_argument("an animation study has 1 to 120 frames per second, a duration of up to an hour and a list of tracks");
  }
  for (const Json& track : study["tracks"]) {
    if (!track.is_object() || !track.value("from", Json()).is_number() || !track.value("to", Json()).is_number() || !(track.value("duration", 0.0) > 0.0) ||
        !(track.value("start", -1.0) >= 0.0) || !(track.contains("expression") || track.contains("constraint"))) {
      throw std::invalid_argument("a track drives an expression or a constraint from a value to another, from a start time over a duration");
    }
  }
  const auto numberAt = [](const Json& entry, const char* key) { return entry.contains(key) && entry[key].is_number() ? entry[key].get<double>() : std::nan(""); };
  const auto numbers = [](const Json& entry, const char* key, std::size_t count) {
    return entry.contains(key) && entry[key].is_array() && entry[key].size() == count && std::all_of(entry[key].begin(), entry[key].end(), [](const Json& value) { return value.is_number(); });
  };
  if ((study.contains("camera") && !study["camera"].is_array()) || (study.contains("effects") && !study["effects"].is_array())) {
    throw std::invalid_argument("the camera keys and the effects of an animation study are lists");
  }
  for (const Json& key : study.value("camera", Json::array())) {
    if (!key.is_object() || !(numberAt(key, "time") >= 0.0) || !numbers(key, "orientation", 4) || !numbers(key, "centre", 3) || !(numberAt(key, "half") > 0.0)) {
      throw std::invalid_argument("a camera key has a time of 0 or more, an orientation, a centre and a size");
    }
  }
  const auto colour = [](const Json& entry, const char* key) {
    const std::string text = entry.contains(key) && entry[key].is_string() ? entry[key].get<std::string>() : std::string();
    return text.size() == 7 && text[0] == '#' && std::all_of(text.begin() + 1, text.end(), [](char c) { return std::isxdigit(static_cast<unsigned char>(c)) != 0; });
  };
  const auto points = [&](const Json& entry) {
    if (!entry.contains("points") || !entry["points"].is_array() || entry["points"].size() < 2 || entry["points"].size() > 4096) {
      return false;
    }
    return std::all_of(entry["points"].begin(), entry["points"].end(), [&](const Json& point) { return point.is_array() && point.size() == 3 && std::all_of(point.begin(), point.end(), [](const Json& value) { return value.is_number(); }); });
  };
  for (const Json& effect : study.value("effects", Json::array())) {
    const std::string kind = effect.is_object() && effect.contains("kind") && effect["kind"].is_string() ? effect["kind"].get<std::string>() : std::string();
    const bool percent = numberAt(effect, "from") >= 0.0 && numberAt(effect, "from") <= 100.0 && numberAt(effect, "to") >= 0.0 && numberAt(effect, "to") <= 100.0;
    const Json orientation = effect.is_object() ? effect.value("orientation", Json()) : Json();
    const bool read = (kind == "move" && numbers(effect, "direction", 3) && std::isfinite(numberAt(effect, "distance")) && std::isfinite(numberAt(effect, "spin"))) ||
                      (kind == "translucency" && percent) || (kind == "colour" && colour(effect, "from") && colour(effect, "to")) ||
                      (kind == "path" && points(effect) && (orientation == "fixed" || orientation == "follow")) ||
                      (kind == "section" && numbers(effect, "direction", 3) && std::isfinite(numberAt(effect, "from")) && std::isfinite(numberAt(effect, "to")));
    // A section cuts the whole view; every other effect acts on one top component of an assembly or one body of a part.
    const bool component = effect.is_object() && effect.value("component", Json()).is_number_integer();
    const bool body = effect.is_object() && effect.value("body", Json()).is_string() && !effect["body"].get<std::string>().empty();
    const bool target = kind == "section" ? !component && !body : component != body;
    if (!read || !target || !(numberAt(effect, "start") >= 0.0) || !(numberAt(effect, "duration") > 0.0)) {
      throw std::invalid_argument("an effect moves, fades, colours or carries along a path a component or a body, or moves a section, from a start time over a duration");
    }
  }
  Json kept = study;
  kept["name"] = trimmed(study["name"].get<std::string>());
  return kept;
}

Json leniently(const Json& stored, Json (*check)(const Json&)) {
  Json kept = Json::array();
  if (!stored.is_array()) {
    return kept;
  }
  for (const Json& source : stored) {
    try {
      Json entry = check(source);
      const std::string name = entry["name"].get<std::string>();
      if (std::none_of(kept.begin(), kept.end(), [&](const Json& other) { return sameViewName(other["name"].get<std::string>(), name); })) {
        kept.push_back(std::move(entry));
      }
    } catch (const std::invalid_argument&) {
      continue;
    }
  }
  return kept;
}

// Adds `entry` to `list`, or puts it in the place of the one of the same name; false when that one is the same.
bool keptByName(Json& list, Json entry) {
  const std::string name = entry["name"].get<std::string>();
  const auto kept = std::find_if(list.begin(), list.end(), [&](const Json& other) { return sameViewName(other["name"].get<std::string>(), name); });
  if (kept == list.end()) {
    list.push_back(std::move(entry));
  } else if (*kept == entry) {
    return false;
  } else {
    *kept = std::move(entry);
  }
  return true;
}

bool droppedByName(Json& list, const std::string& name) {
  const auto kept = std::find_if(list.begin(), list.end(), [&](const Json& other) { return sameViewName(other["name"].get<std::string>(), name); });
  if (kept == list.end()) {
    return false;
  }
  list.erase(kept);
  return true;
}

constexpr std::size_t maxUndo = 100;
// The member of a feature of an undo or redo step, or of a saved file, that names, in `Document::contents_`
// or the file's `contents`, the content its `params` were written without.
constexpr const char* pooledContent = "pooledContent";
// Beside it, the key of the pieces read from that content in the geometry library's binary form
// (`kernel::importedShapes`): read instead of the content when the library and the content are those
// it was written for. Optional: a file without it, or whose stored form is refused, reads the content.
constexpr const char* pooledShapes = "pooledShapes";
// The features whose `content` is pooled: an imported file, the picture of a raster image.
bool poolsContent(const std::string& type) { return type == "importedBody" || type == "frozenBody" || type == "rasterImage"; }
// The features whose content is a file of shapes read through `kernel::importStep`.
bool readsShapes(const std::string& type) { return type == "importedBody" || type == "frozenBody"; }

// `base`, the `kernel::textKey` of the content, made distinct from another content that has the same.
// Stable across builds and platforms: a saved session names its contents by these keys.
// A content given as an rvalue is moved into the pool only when it is added.
template <class Text>
std::string poolKeyAs(std::map<std::string, std::string>& pool, const std::string& base, Text&& content) {
  for (std::size_t rank = 0;; ++rank) {
    const auto [found, added] = pool.try_emplace(rank == 0 ? base : base + ":" + std::to_string(rank), std::forward<Text>(content));
    if (added || found->second == content) {
      return found->first;
    }
  }
}

template <class Text>
std::string poolKey(std::map<std::string, std::string>& pool, Text&& content) {
  return poolKeyAs(pool, kernel::textKey(content), std::forward<Text>(content));
}
// How `contents` and `pooledContent` of a saved history are written.
constexpr int contentsVersion = 1;
// 3: an imported body names its file by `pooledContent`, a key of the file's own `contents`.
// 4: a part file may be one file of a work folder, its components in files of their own named by `links`.
// 5: a part in inches (`units`), which readers of 4 refuse. A part in millimetres is still written as 4.
// 6: a `swept` of orientation `vector` holds the section square to the guide (below 6 it is read as
// `forced`). Only a part holding such a sweep is written as 6, so readers of 4 and 5 refuse it.
constexpr int partVersion = 6;
constexpr int squareVectorVersion = 6;
// Written by an engine that gives each solid of an import a feature: a file without it is split on opening (`splitImports`).
constexpr const char* splitMarker = "importsSplit";

bool holdsVectorSweep(const Json& snapshot) {
  const Json features = snapshot.value("features", Json::array());
  return std::any_of(features.begin(), features.end(), [](const Json& feature) {
    return feature.is_object() && feature.value("type", "") == "swept" && feature.contains("params") && feature["params"].is_object() &&
           feature["params"].value("orientation", Json()) == "vector";
  });
}

// The parents a feature lists: DCS (0) is no feature of the history, its users are found by `Document::dependents`.
std::set<std::uint32_t> listedParents(const Feature& feature, const replay::NameOwners& owners) {
  std::set<std::uint32_t> parents = replay::dependencies(feature, owners);
  parents.erase(0U);
  return parents;
}

bool internalSketch(const Feature& feature) {
  return feature.type == "sketch" && feature.params.is_object() && feature.params.value("internal", false) == true;
}

// Each internal sketch belongs to the first feature that uses it.
std::map<std::uint32_t, std::uint32_t> sketchOwners(const std::vector<Feature>& features, const replay::NameOwners& owners, std::uint32_t except = 0) {
  std::set<std::uint32_t> internal;
  for (const Feature& feature : features) {
    if (internalSketch(feature)) {
      internal.insert(feature.id);
    }
  }
  std::map<std::uint32_t, std::uint32_t> found;
  if (internal.empty()) {
    return found;
  }
  for (const Feature& feature : features) {
    if (feature.id == except) {
      continue;
    }
    for (const std::uint32_t parent : replay::dependencies(feature, owners)) {
      if (internal.contains(parent)) {
        found.try_emplace(parent, feature.id);
      }
    }
  }
  return found;
}

std::vector<std::uint32_t> ownedSketches(const std::vector<Feature>& features, std::uint32_t owner) {
  std::vector<std::uint32_t> owned;
  if (std::none_of(features.begin(), features.end(), internalSketch)) {
    return owned;
  }
  for (const auto& [sketch, by] : sketchOwners(features, replay::nameOwners(features))) {
    if (by == owner) {
      owned.push_back(sketch);
    }
  }
  return owned;
}

int versionOf(const std::string& units, const Json& snapshot) {
  if (holdsVectorSweep(snapshot)) {
    return squareVectorVersion;
  }
  return units == "mm" ? 4 : 5;
}

// The Vector Direction a sweep saved before version 6 had: the angle to the vector kept, which is `forced`.
void migrateVectorSweeps(Json& snapshot) {
  if (!snapshot.is_object() || !snapshot.contains("features") || !snapshot["features"].is_array()) {
    return;
  }
  for (Json& feature : snapshot["features"]) {
    if (feature.is_object() && feature.value("type", "") == "swept" && feature.contains("params") && feature["params"].is_object() &&
        feature["params"].value("orientation", Json()) == "vector") {
      feature["params"]["orientation"] = "forced";
    }
  }
}

std::string checkedUnits(const Json& units) {
  if (!units.is_string() || (units != "mm" && units != "in")) {
    throw std::invalid_argument("the units of a part are mm or in");
  }
  return units.get<std::string>();
}
constexpr const char* fileContents = "contents";
// The volume, area and validity of the pieces of each imported file, by the key of `contents`: a
// part opened again takes them instead of working them out, which takes minutes on a big assembly.
constexpr const char* fileMeasures = "measures";
using mass::defaultDensity;

// A sketch is kept even when its constraints conflict, so that it can be
// repaired; any other feature that cannot be applied is refused.
bool unusable(const Feature& feature) {
  return !feature.error.empty() && !(feature.type == "sketch" && feature.info.contains("frame"));
}

bool isAbsolute(const kernel::Frame& frame) {
  const kernel::Frame absolute;
  return frame.origin == absolute.origin && frame.x == absolute.x && frame.y == absolute.y && frame.normal == absolute.normal;
}

kernel::Frame frameFrom(const Json& source) {
  kernel::Frame frame;
  frame.origin = source.at("origin").get<std::array<double, 3>>();
  frame.x = source.at("x").get<std::array<double, 3>>();
  frame.y = source.at("y").get<std::array<double, 3>>();
  frame.normal = source.at("normal").get<std::array<double, 3>>();
  return frame;
}

std::string titleOf(const Feature& feature) { return "feature " + std::to_string(feature.id) + " (" + feature.type + ")"; }

// An internal sketch serves the feature that owns it only.
void refuseSharedSketch(const std::vector<Feature>& features, const Feature& user) {
  // A feature being added has id 0, which names the DCS: it has no users yet.
  const bool madeInternal = user.id != 0 && internalSketch(user);
  if (!madeInternal && std::none_of(features.begin(), features.end(), internalSketch)) {
    return;
  }
  const replay::NameOwners names = replay::nameOwners(features);
  if (madeInternal) {
    std::vector<std::string> users;
    for (const Feature& feature : features) {
      if (feature.id != user.id && replay::dependencies(feature, names).contains(user.id)) {
        users.push_back(titleOf(feature));
      }
    }
    if (users.size() > 1) {
      throw std::invalid_argument("sketch " + std::to_string(user.id) + " is used by " + users[0] + " and " + users[1] + ": it cannot be made internal");
    }
  }
  const auto owned = sketchOwners(features, names, user.id);
  for (const std::uint32_t parent : replay::dependencies(user, names)) {
    const auto owner = owned.find(parent);
    if (owner != owned.end()) {
      const auto by = std::find_if(features.begin(), features.end(), [&](const Feature& f) { return f.id == owner->second; });
      throw std::invalid_argument("sketch " + std::to_string(parent) + " is internal to " + titleOf(*by) + ": make it external to use it elsewhere");
    }
  }
}

Json statsToJson(const kernel::ShapeStats& stats) {
  return {{"volume", stats.volume}, {"area", stats.area}, {"faces", stats.faces}, {"edges", stats.edges},
          {"vertices", stats.vertices}, {"valid", stats.valid}};
}

struct Extent {
  std::uint32_t faces = 0;
  std::uint32_t edges = 0;
  std::uint32_t vertices = 0;
};

Extent extentOf(const kernel::Solid& solid) {
  return {static_cast<std::uint32_t>(solid.faceNames().size()), static_cast<std::uint32_t>(solid.edgeCount()),
          static_cast<std::uint32_t>(solid.vertexCount())};
}

// Where each body starts in the ids that run over all of them.
Json rangesOf(const std::vector<Body>& bodies, bool withStats, bool measured = true) {
  Json list = Json::array();
  Extent before;
  for (const Body& body : bodies) {
    const Extent own = extentOf(body.solid);
    Json entry = {{"name", body.name},          {"feature", body.feature}, {"kind", body.solid.sheet() ? "sheet" : "solid"},
                  {"firstFace", before.faces + 1},   {"faceCount", own.faces},
                  {"firstEdge", before.edges + 1},   {"edgeCount", own.edges},
                  {"firstVertex", before.vertices + 1}, {"vertexCount", own.vertices}};
    if (body.facet) {
      entry["facet"] = true;
    }
    if (withStats) {
      if (measured) {
        entry["stats"] = statsToJson(body.solid.stats());
      }
      entry["threads"] = body.threads;
      entry["attributes"] = body.attributes;
    }
    list.push_back(std::move(entry));
    before.faces += own.faces;
    before.edges += own.edges;
    before.vertices += own.vertices;
  }
  return list;
}

std::vector<Expression> expressionsFrom(const Json& list) {
  std::vector<Expression> table;
  for (const auto& source : list) {
    table.push_back({source.at("name").get<std::string>(), source.at("formula").get<std::string>(),
                     source.value("unit", "none")});
    if (source.contains("measure") && source["measure"].is_object()) {
      table.back().measure = source["measure"].dump();
    }
    table.back().type = source.value("type", "number");
  }
  return table;
}

void checkUnit(const std::string& unit) {
  if (unit != "length" && unit != "angle" && unit != "none") {
    throw std::invalid_argument("the unit of an expression is length, angle or none");
  }
}

void checkType(const std::string& type) {
  if (type != "number" && type != "point" && type != "vector") {
    throw std::invalid_argument("the type of an expression is number, point or vector");
  }
}

void checkName(const std::string& name) {
  if (!Expressions::validName(name)) {
    throw std::invalid_argument("\"" + name + "\" cannot name an expression: a name is a letter followed by letters, digits "
                                "and underscores, and is not the name of a function");
  }
}

// The features whose parameters use an expression in a formula.
std::vector<std::uint32_t> featuresUsing(const std::vector<Feature>& features, const std::string& name) {
  std::vector<std::uint32_t> users;
  for (const Feature& feature : features) {
    Json params = feature.params;
    bool uses = false;
    replay::forEachFormula(params, [&](std::string& formula) {
      const auto names = Expressions::references(formula);
      uses = uses || std::find(names.begin(), names.end(), name) != names.end();
    });
    if (uses) {
      users.push_back(feature.id);
    }
  }
  return users;
}

std::vector<std::string> expressionsUsing(const std::vector<Expression>& table, const std::string& name) {
  std::vector<std::string> users;
  for (const Expression& expression : table) {
    const auto names = Expressions::references(expression.formula);
    if (expression.name != name && std::find(names.begin(), names.end(), name) != names.end()) {
      users.push_back(expression.name);
    }
  }
  return users;
}

// The references to other parts the expressions of the part read: only they hold references, a feature and a
// sketch dimension naming an expression of the part.
// A formula that cannot be read uses nothing; its error is told where it is evaluated.
std::vector<std::string> namesRead(const std::string& formula) {
  try {
    return Expressions::references(formula);
  } catch (const std::runtime_error&) {
    return {};
  }
}

std::set<std::string> interpartUsed(const std::vector<Expression>& table) {
  std::set<std::string> used;
  for (const Expression& expression : table) {
    for (const std::string& name : namesRead(expression.formula)) {
      if (Expressions::isInterpart(name)) {
        used.insert(name);
      }
    }
  }
  return used;
}

void refuseInterpart(Json params) {
  replay::forEachFormula(params, [](std::string& formula) {
    if (formula.find('"') != std::string::npos) {
      throw std::invalid_argument("a value of a feature or a sketch dimension does not take an expression of another part: make an "
                                  "expression of the part with Create Interpart Expression and use its name");
    }
  });
}

// Names of expressions differ by more than case: `Len` and `len` would read alike to a person.
bool nameTaken(const std::vector<Expression>& table, const std::string& name, const std::string& except = "") {
  return std::any_of(table.begin(), table.end(), [&](const Expression& e) { return e.name != except && sameViewName(e.name, name); });
}

// What an item of a list holds besides its numeric parameters: how it is found again once the list changed.
std::string itemKey(const Json& item) {
  Json bare = item;
  std::vector<std::string> paths;
  replay::forEachParameter(item, [&](const std::string& path, const Json&) { paths.push_back(path); });
  // Setting a value to null removes nothing, so the order of the paths does not matter.
  for (const std::string& path : paths) {
    std::string pointer = "/" + path;
    std::replace(pointer.begin(), pointer.end(), '.', '/');
    bare[Json::json_pointer(pointer)] = nullptr;
  }
  return bare.dump();
}

// Where item `index` of the list `before` is in the list `now`: the item holding the same, in the same rank among
// equal ones; else, the list keeping its length, the same place.
std::optional<std::size_t> movedItem(const Json& now, const Json& before, std::size_t index) {
  const std::string key = itemKey(before[index]);
  std::size_t rank = 0;
  for (std::size_t k = 0; k < index; ++k) {
    rank += itemKey(before[k]) == key ? 1 : 0;
  }
  std::vector<std::size_t> found;
  for (std::size_t k = 0; k < now.size(); ++k) {
    if (itemKey(now[k]) == key) {
      found.push_back(k);
    }
  }
  if (rank < found.size()) {
    return found[rank];
  }
  if (now.size() == before.size()) {
    return index;
  }
  return std::nullopt;
}

// The names of the parameters `before` had, at the paths the same parameters have in `now`: one of an item
// removed from its list goes.
Json movedNames(const Json& had, const Json& now, const Json& before) {
  Json moved = Json::object();
  for (const auto& [path, name] : had.items()) {
    const Json* there = &now;
    const Json* was = &before;
    std::string at;
    bool lost = false;
    for (std::size_t start = 0; start <= path.size() && !lost;) {
      const std::size_t dot = std::min(path.find('.', start), path.size());
      std::string part = path.substr(start, dot - start);
      start = dot + 1;
      if (was != nullptr && was->is_array() && there != nullptr && there->is_array() && !part.empty() &&
          std::all_of(part.begin(), part.end(), [](char c) { return c >= '0' && c <= '9'; })) {
        const std::size_t index = std::stoul(part);
        const auto to = index < was->size() ? movedItem(*there, *was, index) : std::nullopt;
        if (!to) {
          lost = true;
          break;
        }
        part = std::to_string(*to);
        was = &(*was)[index];
        there = *to < there->size() ? &(*there)[*to] : nullptr;
      } else {
        was = was != nullptr && was->is_object() && was->contains(part) ? &(*was)[part] : nullptr;
        there = there != nullptr && there->is_object() && there->contains(part) ? &(*there)[part] : nullptr;
      }
      at += (at.empty() ? "" : ".") + part;
    }
    if (!lost) {
      moved[at] = name;
    }
  }
  return moved;
}

// The value of a dimension written as a formula: a number as the shortest text that reads back the same.
std::string formulaOf(const Json& value) {
  if (value.is_string()) {
    return value.get<std::string>();
  }
  const double number = value.is_number() ? value.get<double>() : 0.0;
  for (int digits = 6; digits <= 17; ++digits) {
    std::ostringstream text;
    text << std::setprecision(digits) << number;
    if (digits == 17 || std::stod(text.str()) == number) {
      return text.str();
    }
  }
  return {};
}

// A formula that is only a number is kept as one in a dimension.
std::optional<double> plainNumber(const std::string& formula) {
  static const std::regex number(R"(\s*[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?\s*)");
  if (!std::regex_match(formula, number)) {
    return std::nullopt;
  }
  return std::stod(formula);
}

bool isSketch(const std::string& type) { return type == "sketch"; }

// The dimensions of a sketch that carry a name, as expressions.
void sketchExpressions(std::uint32_t owner, const Json& params, std::vector<Expression>& table) {
  for (const Json& constraint : params.value("constraints", Json::array())) {
    if (!constraint.contains("name") || !constraint["name"].is_string() || constraint["name"].get<std::string>().empty()) {
      continue;
    }
    table.push_back({constraint["name"].get<std::string>(), formulaOf(constraint.value("value", Json(0.0))),
                     constraint.value("type", "") == "angle" ? "angle" : "length", owner, constraint.value("id", 0U)});
  }
}

std::set<std::string> sketchNames(const Json& params) {
  std::vector<Expression> table;
  sketchExpressions(0, params, table);
  std::set<std::string> names;
  for (const Expression& expression : table) {
    names.insert(expression.name);
  }
  return names;
}

// The numeric parameters of a feature that carry a name in `expressionNames`, as expressions.
void parameterExpressions(std::uint32_t owner, const std::string& type, const Json& params, std::vector<Expression>& table) {
  if (!params.is_object() || !params.contains("expressionNames") || !params["expressionNames"].is_object()) {
    return;
  }
  const Json& names = params["expressionNames"];
  replay::forEachParameter(params, [&](const std::string& path, const Json& value) {
    if (const auto found = names.find(path); found != names.end() && found->is_string()) {
      table.push_back({found->get<std::string>(), formulaOf(value), replay::parameterUnit(type, params, path), owner, 0, path});
    }
  });
}

// What a feature owns: the named dimensions of a sketch, or the named parameters of any other feature.
void ownExpressions(const Feature& feature, std::vector<Expression>& table) {
  if (isSketch(feature.type)) {
    sketchExpressions(feature.id, feature.params, table);
  } else {
    parameterExpressions(feature.id, feature.type, feature.params, table);
  }
}

std::set<std::string> ownNames(const Feature& feature) {
  std::vector<Expression> table;
  ownExpressions(feature, table);
  std::set<std::string> names;
  for (const Expression& expression : table) {
    names.insert(expression.name);
  }
  return names;
}

// The number of a name made as `p<n>`; -1 for any other name.
long automaticNumber(const std::string& name) {
  if (name.size() < 2 || name.size() > 10 || (name[0] != 'p' && name[0] != 'P') ||
      !std::all_of(name.begin() + 1, name.end(), [](char c) { return c >= '0' && c <= '9'; })) {
    return -1;
  }
  return std::stol(name.substr(1));
}

// Files of version 1 gave every dimension a name of its own sketch, p<id>, that no formula could use:
// a dimension given as a number loses it, one given as a formula keeps it as an expression, under
// another name where two sketches, or a sketch and the part, had the same.
void migrateSketchNames(Json& snapshot) {
  std::set<std::string> taken;
  for (const Json& expression : snapshot.value("expressions", Json::array())) {
    taken.insert(expression.value("name", ""));
  }
  std::uint32_t next = 0;
  for (Json& feature : snapshot["features"]) {
    if (!isSketch(feature.value("type", "")) || !feature.contains("params") || !feature["params"].contains("constraints")) {
      continue;
    }
    for (Json& constraint : feature["params"]["constraints"]) {
      if (!constraint.contains("name")) {
        continue;
      }
      if (!constraint.contains("value") || !constraint["value"].is_string()) {
        constraint.erase("name");
        continue;
      }
      std::string name = constraint["name"].is_string() ? constraint["name"].get<std::string>() : "";
      while (!Expressions::validName(name) || taken.contains(name)) {
        name = "p" + std::to_string(next++);
      }
      constraint["name"] = name;
      taken.insert(name);
    }
    // A reference dimension follows the geometry and never was an expression.
    if (feature["params"].contains("references") && feature["params"]["references"].is_array()) {
      for (Json& reference : feature["params"]["references"]) {
        if (reference.is_object()) {
          reference.erase("name");
        }
      }
    }
  }
}

// The ids a sketch entity or constraint lists under `key`. A copy the interface
// made wrongly can hold null in place of an id: refused in words here, where
// the parser would otherwise throw its own type error.
std::vector<std::uint32_t> sketchIds(const Json& source, const char* key, const std::string& owner) {
  std::vector<std::uint32_t> ids;
  if (!source.contains(key)) {
    return ids;
  }
  const Json& list = source[key];
  if (!list.is_array()) {
    throw std::invalid_argument(owner + " lists its " + key + " as an array of ids");
  }
  for (const Json& id : list) {
    if (!id.is_number_integer() || id.get<std::int64_t>() < 0) {
      throw std::invalid_argument(owner + " refers to an object that does not exist");
    }
    ids.push_back(id.get<std::uint32_t>());
  }
  return ids;
}

}  // namespace

sketch::Sketch sketchFromJson(const Json& params) {
  sketch::Sketch result;
  for (const auto& source : params.value("entities", Json::array())) {
    sketch::Entity entity;
    entity.id = source.at("id").get<std::uint32_t>();
    entity.type = source.at("type").get<std::string>();
    entity.x = source.value("x", 0.0);
    entity.y = source.value("y", 0.0);
    const auto idAt = [&](const char* key) {
      if (source.contains(key) && (!source[key].is_number_integer() || source[key].get<std::int64_t>() < 0)) {
        throw std::invalid_argument(entity.type + " " + std::to_string(entity.id) + " refers to an object that does not exist");
      }
      return source.value(key, 0U);
    };
    entity.p1 = idAt("p1");
    entity.p2 = idAt("p2");
    entity.center = idAt("center");
    entity.radius = source.value("radius", 0.0);
    entity.minorRadius = source.value("minorRadius", 0.0);
    entity.rotation = source.value("rotation", 0.0);
    entity.construction = source.value("construction", false);
    entity.points = sketchIds(source, "points", "spline " + std::to_string(entity.id));
    entity.closed = source.value("closed", false);
    entity.byPoles = source.value("poles", false);
    entity.degree = source.value("degree", 3);
    entity.knots = source.value("knots", std::vector<double>{});
    result.entities.push_back(std::move(entity));
  }
  for (const auto& source : params.value("constraints", Json::array())) {
    // A value given as a formula is evaluated by the document, which knows
    // the expressions; here only a formula that uses none has a value.
    const double value = source.contains("value") && source["value"].is_string()
                             ? Expressions().evaluate(source["value"].get<std::string>())
                             : source.value("value", 0.0);
    sketch::Constraint constraint;
    constraint.id = source.at("id").get<std::uint32_t>();
    constraint.type = source.at("type").get<std::string>();
    constraint.refs = sketchIds(source, "refs", "constraint " + std::to_string(constraint.id));
    constraint.value = value;
    if (source.contains("sector")) {
      const Json& sector = source["sector"];
      if (!sector.is_array() || sector.size() != 2 || !sector[0].is_number_integer() || !sector[1].is_number_integer()) {
        throw std::invalid_argument("the sector of an angle is two signs, each 1 or -1");
      }
      constraint.sector = {sector[0].get<int>(), sector[1].get<int>()};
    }
    constraint.ends = source.value("ends", "");
    result.constraints.push_back(std::move(constraint));
  }
  return result;
}

std::vector<std::uint32_t> holdProjected(const Json& entities, sketch::Sketch& sketch) {
  std::uint32_t next = 1;
  for (const auto& constraint : sketch.constraints) {
    next = std::max(next, constraint.id + 1);
  }
  for (const auto& entity : sketch.entities) {
    next = std::max(next, entity.id + 1);
  }
  std::vector<std::uint32_t> added;
  std::vector<sketch::Constraint> holds;
  for (const Json& entity : entities) {
    if (!entity.is_object() || !entity.contains("projected")) {
      continue;
    }
    const std::string type = entity.value("type", "");
    if (type == "point") {
      added.push_back(next);
      holds.push_back({next++, "fixed", {entity.at("id").get<std::uint32_t>()}});
    }
    for (const char* key : {"p1", "p2", "center"}) {
      if (entity.contains(key)) {
        added.push_back(next);
        holds.push_back({next++, "fixed", {entity[key].get<std::uint32_t>()}});
      }
    }
    if (type == "circle") {
      added.push_back(next);
      holds.push_back({next++, "radius", {entity.at("id").get<std::uint32_t>()}, entity.value("radius", 0.0)});
    }
  }
  // First: the search for a conflict keeps the constraints in order and blames those that come
  // after, which must be the user's, never the model's.
  sketch.constraints.insert(sketch.constraints.begin(), holds.begin(), holds.end());
  return added;
}

void releaseProjected(const std::vector<std::uint32_t>& added, sketch::Sketch& sketch, sketch::Outcome& outcome) {
  if (added.empty()) {
    return;
  }
  const std::set<std::uint32_t> ids(added.begin(), added.end());
  const auto ours = [&](std::uint32_t id) { return ids.contains(id); };
  std::erase_if(sketch.constraints, [&](const sketch::Constraint& constraint) { return ours(constraint.id); });
  std::erase_if(outcome.failed, ours);
  std::erase_if(outcome.redundant, ours);
  std::erase_if(outcome.constraints, [&](const sketch::ConstraintStatus& status) { return ours(status.id); });
}

Json statusToJson(const sketch::Outcome& outcome) {
  Json points = Json::array();
  for (const auto& point : outcome.points) {
    Json entry = {{"id", point.id}, {"dof", point.dof}, {"state", point.state}};
    if (point.dof == 1) {
      entry["direction"] = point.direction;
    }
    points.push_back(std::move(entry));
  }
  Json curves = Json::array();
  for (const auto& curve : outcome.curves) {
    curves.push_back({{"id", curve.id}, {"constrained", curve.constrained}, {"dof", curve.dof}, {"state", curve.state}});
  }
  Json constraints = Json::array();
  for (const auto& constraint : outcome.constraints) {
    constraints.push_back({{"id", constraint.id}, {"state", constraint.state}});
  }
  return {{"points", std::move(points)}, {"curves", std::move(curves)}, {"constraints", std::move(constraints)}};
}

void sketchToJson(const sketch::Sketch& sketch, Json& params) {
  Json entities = Json::array();
  for (const auto& entity : sketch.entities) {
    Json out = {{"id", entity.id}, {"type", entity.type}};
    if (entity.type == "point") {
      out["x"] = entity.x;
      out["y"] = entity.y;
    } else if (entity.type == "line") {
      out["p1"] = entity.p1;
      out["p2"] = entity.p2;
    } else if (entity.type == "circle") {
      out["center"] = entity.center;
      out["radius"] = entity.radius;
    } else if (entity.type == "ellipse") {
      out["center"] = entity.center;
      out["radius"] = entity.radius;
      out["minorRadius"] = entity.minorRadius;
      out["rotation"] = entity.rotation;
      if (entity.p1 != 0) {
        out["p1"] = entity.p1;
        out["p2"] = entity.p2;
      }
    } else if (entity.type == "spline") {
      out["points"] = entity.points;
      if (entity.closed) {
        out["closed"] = true;
      }
      if (entity.byPoles) {
        out["poles"] = true;
        out["degree"] = entity.degree;
      }
      if (!entity.knots.empty()) {
        out["knots"] = entity.knots;
      }
    } else {
      out["center"] = entity.center;
      out["p1"] = entity.p1;
      out["p2"] = entity.p2;
    }
    if (entity.construction) {
      out["construction"] = true;
    }
    entities.push_back(std::move(out));
  }
  Json constraints = Json::array();
  for (const auto& constraint : sketch.constraints) {
    Json out = {{"id", constraint.id}, {"type", constraint.type}, {"refs", constraint.refs}, {"value", constraint.value}};
    if (constraint.sector != std::array<int, 2>{1, 1}) {
      out["sector"] = constraint.sector;
    }
    if (!constraint.ends.empty()) {
      out["ends"] = constraint.ends;
    }
    constraints.push_back(std::move(out));
  }
  params["entities"] = std::move(entities);
  params["constraints"] = std::move(constraints);
}

namespace {

void putVarint(std::string& out, std::uint64_t value) {
  while (value >= 0x80U) {
    out.push_back(static_cast<char>((value & 0x7FU) | 0x80U));
    value >>= 7U;
  }
  out.push_back(static_cast<char>(value));
}

// Per name: its count of faces, then the first face id and the zigzag differences of the next ones,
// as LEB128 varints, in base64. Neighbouring triangles are mostly close in the file: two bytes a face.
std::string facetLists(const std::vector<std::uint32_t>& start, const std::vector<std::uint32_t>& faces) {
  std::string out;
  out.reserve(faces.size() * 2 + start.size());
  for (std::size_t owner = 0; owner + 1 < start.size(); ++owner) {
    putVarint(out, start[owner + 1] - start[owner]);
    std::int64_t previous = 0;
    for (std::uint32_t at = start[owner]; at < start[owner + 1]; ++at) {
      const std::int64_t step = static_cast<std::int64_t>(faces[at]) - previous;
      putVarint(out, (static_cast<std::uint64_t>(step) << 1U) ^ static_cast<std::uint64_t>(step >> 63));
      previous = faces[at];
    }
  }
  return kernel::base64Of(out);
}

std::vector<std::string> facetNamesOf(const std::string& lists, std::string_view kind, const std::string& prefix, std::size_t count) {
  const std::optional<std::string> bytes = kernel::bytesOfBase64(lists);
  if (!bytes.has_value()) {
    throw std::invalid_argument("the names of a facet body are damaged");
  }
  std::size_t at = 0;
  const auto next = [&]() {
    std::uint64_t value = 0;
    for (unsigned shift = 0;; shift += 7) {
      if (at >= bytes->size() || shift > 63) {
        throw std::invalid_argument("the names of a facet body are damaged");
      }
      const auto byte = static_cast<unsigned char>((*bytes)[at++]);
      value |= static_cast<std::uint64_t>(byte & 0x7FU) << shift;
      if ((byte & 0x80U) == 0) {
        return value;
      }
    }
  };
  std::vector<std::string> names;
  names.reserve(count);
  for (std::size_t k = 0; k < count; ++k) {
    const std::uint64_t size = next();
    std::string name(kind);
    name += '(';
    std::int64_t number = 0;
    for (std::uint64_t n = 0; n < size; ++n) {
      const std::uint64_t coded = next();
      number += static_cast<std::int64_t>(coded >> 1U) ^ -static_cast<std::int64_t>(coded & 1U);
      if (n != 0) {
        name += '|';
      }
      name += prefix;
      name += '#';
      name += std::to_string(number);
    }
    name += ')';
    names.push_back(std::move(name));
  }
  return names;
}

}  // namespace

Json namesOf(const std::vector<Body>& bodies, bool compact) {
  Json faces = Json::array();
  Json edges = Json::array();
  Json vertices = Json::array();
  Json facets = Json::array();
  for (std::size_t index = 0; index < bodies.size(); ++index) {
    const Body& body = bodies[index];
    if (const auto naming = compact && body.facet ? body.solid.facetNaming() : std::shared_ptr<const kernel::FacetNaming>(); naming != nullptr) {
      facets.push_back({{"body", index}, {"prefix", naming->prefix}, {"edges", facetLists(naming->edgeStart, naming->edgeFaces)},
                        {"vertices", facetLists(naming->vertexStart, naming->vertexFaces)}});
      continue;
    }
    for (auto& name : body.solid.faceNames()) {
      faces.push_back(std::move(name));
    }
    for (auto& name : body.solid.edgeNames()) {
      edges.push_back(std::move(name));
    }
    for (auto& name : body.solid.vertexNames()) {
      vertices.push_back(std::move(name));
    }
  }
  Json names = {{"faces", std::move(faces)}, {"edges", std::move(edges)}, {"vertices", std::move(vertices)}, {"bodies", rangesOf(bodies, false)}};
  if (!facets.empty()) {
    names["facets"] = std::move(facets);
  }
  return names;
}

Json expandedNames(const Json& names, bool faceNamesOnly) {
  if (!names.contains("facets")) {
    return names;
  }
  std::map<std::size_t, const Json*> compact;
  for (const Json& entry : names["facets"]) {
    compact[entry.at("body").get<std::size_t>()] = &entry;
  }
  Json out = {{"faces", Json::array()}, {"edges", Json::array()}, {"vertices", Json::array()}, {"bodies", names.at("bodies")}};
  std::array<std::size_t, 3> listed{};
  const std::array<const char*, 3> kinds{"faces", "edges", "vertices"};
  const std::array<const char*, 3> counts{"faceCount", "edgeCount", "vertexCount"};
  const Json& bodies = names.at("bodies");
  for (std::size_t index = 0; index < bodies.size(); ++index) {
    const auto found = compact.find(index);
    for (std::size_t kind = 0; kind < (faceNamesOnly ? 1U : 3U); ++kind) {
      const auto count = bodies[index].at(counts[kind]).get<std::size_t>();
      Json& into = out[kinds[kind]];
      if (found == compact.end()) {
        const Json& given = names.at(kinds[kind]);
        for (std::size_t k = 0; k < count && listed[kind] < given.size(); ++k) {
          into.push_back(given[listed[kind]++]);
        }
        continue;
      }
      const Json& entry = *found->second;
      const std::string prefix = entry.at("prefix").get<std::string>();
      if (kind == 0) {
        for (std::size_t k = 1; k <= count; ++k) {
          into.push_back(prefix + "#" + std::to_string(k));
        }
        continue;
      }
      for (auto& name : facetNamesOf(entry.at(kinds[kind]).get<std::string>(), kind == 1 ? "edge" : "vertex", prefix, count)) {
        into.push_back(std::move(name));
      }
    }
  }
  return out;
}

std::array<std::uint32_t, 3> namedCounts(const Json& names) {
  std::array<std::uint32_t, 3> counts{};
  for (const Json& body : names.value("bodies", Json::array())) {
    counts[0] += body.value("faceCount", 0U);
    counts[1] += body.value("edgeCount", 0U);
    counts[2] += body.value("vertexCount", 0U);
  }
  return counts;
}

Json describe(const std::vector<Body>& bodies, bool measured) { return rangesOf(bodies, true, measured); }

Wireframe describe(const Reference& reference, const std::vector<Body>& bodies, const kernel::Frame& wcs, double linearDeflection) {
  using Vec = std::array<double, 3>;
  Wireframe result;
  const auto dotted = [](const Vec& a, const Vec& b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; };
  const auto typeOf = [&](std::uint32_t feature) {
    const auto note = reference.notes.find(feature);
    return note != reference.notes.end() ? note->second.value("type", "") : std::string();
  };
  const auto noted = [&](std::uint32_t feature) -> const Json* {
    const auto note = reference.notes.find(feature);
    return note != reference.notes.end() && note->second.contains("extent") ? &note->second["extent"] : nullptr;
  };
  // How far everything the part holds reaches along a direction from a point; empty when it holds nothing.
  const auto reach = [&](const Vec& from, const Vec& along) -> std::optional<std::array<double, 2>> {
    std::array<double, 2> range{std::numeric_limits<double>::max(), std::numeric_limits<double>::lowest()};
    const auto add = [&](double at) {
      range[0] = std::min(range[0], at);
      range[1] = std::max(range[1], at);
    };
    for (const Body& body : bodies) {
      const auto extent = body.solid.extentAlong(from, along);
      add(extent[0]);
      add(extent[1]);
    }
    for (const auto& [feature, curve] : reference.curves) {
      const auto box = curve.bounds();
      for (int corner = 0; corner < 8; ++corner) {
        const Vec point{box[(corner & 1) != 0 ? 1 : 0][0], box[(corner & 2) != 0 ? 1 : 0][1], box[(corner & 4) != 0 ? 1 : 0][2]};
        add(dotted({point[0] - from[0], point[1] - from[1], point[2] - from[2]}, along));
      }
    }
    for (const auto& [feature, point] : reference.points) {
      add(dotted({point[0] - from[0], point[1] - from[1], point[2] - from[2]}, along));
    }
    if (range[0] > range[1]) {
      return std::nullopt;
    }
    return range;
  };
  // What is drawn of a datum goes a little past what it was built on, and is never smaller than this.
  constexpr double least = 5.0;
  const auto padded = [&](double low, double high) {
    const double margin = std::max(0.1 * (high - low), (2.0 * least - (high - low)) / 2.0);
    return std::array<double, 2>{low - std::max(margin, 0.0), high + std::max(margin, 0.0)};
  };

  Json points = Json::array();
  for (const auto& [feature, at] : reference.points) {
    points.push_back({{"feature", feature}, {"at", at}, {"ref", {{"type", "feature"}, {"id", feature}}}});
  }
  Json curves = Json::array();
  std::uint32_t edgeId = replay::wireBase;
  std::uint32_t vertexId = replay::wireBase;
  for (const auto& [feature, curve] : reference.curves) {
    const auto edgeNames = curve.edgeNames();
    const auto vertexNames = curve.vertexNames();
    kernel::Polyline lines;
    if (linearDeflection > 0.0) {
      lines = curve.polyline(linearDeflection);
    }
    const auto base = static_cast<std::uint32_t>(result.positions.size() / 3);
    result.positions.insert(result.positions.end(), lines.positions.begin(), lines.positions.end());
    Json edges = Json::array();
    for (std::size_t k = 0; k < edgeNames.size(); ++k) {
      const auto geometry = curve.edgeGeometry(static_cast<std::uint32_t>(k + 1));
      Json edge = {{"id", ++edgeId},
                   {"name", edgeNames[k]},
                   {"kind", geometry.kind == kernel::EdgeGeometry::Kind::Line ? "line" : geometry.kind == kernel::EdgeGeometry::Kind::Circle ? "circle" : "other"},
                   {"length", geometry.length},
                   {"start", geometry.start},
                   {"end", geometry.end},
                   {"ref", {{"type", "edge"}, {"curve", feature}, {"name", edgeNames[k]}}}};
      if (geometry.kind == kernel::EdgeGeometry::Kind::Circle) {
        edge["center"] = geometry.point;
        edge["radius"] = geometry.radius;
        edge["axis"] = geometry.direction;
      }
      if (linearDeflection > 0.0) {
        edge["first"] = base + lines.edgeRanges[k * 3 + 1];
        edge["count"] = lines.edgeRanges[k * 3 + 2];
      }
      edges.push_back(std::move(edge));
    }
    Json vertices = Json::array();
    for (std::size_t k = 0; k < vertexNames.size(); ++k) {
      vertices.push_back({{"id", ++vertexId},
                          {"name", vertexNames[k]},
                          {"at", curve.vertexPoint(static_cast<std::uint32_t>(k + 1))},
                          {"ref", {{"type", "vertex"}, {"curve", feature}, {"name", vertexNames[k]}}}});
    }
    Json entry = {{"feature", feature},       {"type", typeOf(feature)},         {"length", curve.length()},
                  {"closed", curve.closed()}, {"edges", std::move(edges)},       {"vertices", std::move(vertices)},
                  {"ref", {{"type", "curve"}, {"id", feature}}}};
    if (const auto plane = curve.plane()) {
      entry["frame"] = replay::frameToJson(*plane);
    }
    curves.push_back(std::move(entry));
  }
  Json planes = Json::array();
  for (const auto& [feature, frame] : reference.planes) {
    std::array<double, 2> low{-25.0, -25.0};
    std::array<double, 2> high{25.0, 25.0};
    if (const Json* extent = noted(feature)) {
      low = extent->at("min").get<std::array<double, 2>>();
      high = extent->at("max").get<std::array<double, 2>>();
    } else {
      const auto alongX = reach(frame.origin, frame.x);
      const auto alongY = reach(frame.origin, frame.y);
      if (alongX && alongY) {
        low = {(*alongX)[0], (*alongY)[0]};
        high = {(*alongX)[1], (*alongY)[1]};
      }
    }
    const auto u = padded(low[0], high[0]);
    const auto v = padded(low[1], high[1]);
    planes.push_back({{"feature", feature},
                      {"frame", replay::frameToJson(frame)},
                      {"extent", {{"min", {u[0], v[0]}}, {"max", {u[1], v[1]}}}},
                      {"ref", {{"type", "feature"}, {"id", feature}}}});
  }
  Json axes = Json::array();
  for (const auto& [feature, axis] : reference.axes) {
    std::array<double, 2> range{-25.0, 25.0};
    if (const Json* extent = noted(feature)) {
      range = extent->get<std::array<double, 2>>();
    } else if (const auto along = reach(axis.point, axis.direction)) {
      range = *along;
    }
    axes.push_back({{"feature", feature},
                    {"point", axis.point},
                    {"direction", axis.direction},
                    {"extent", padded(range[0], range[1])},
                    {"ref", {{"type", "feature"}, {"id", feature}}}});
  }
  Json systems = Json::array();
  for (const auto& [feature, frame] : reference.systems) {
    systems.push_back({{"feature", feature},
                       {"origin", frame.origin},
                       {"x", frame.x},
                       {"y", frame.y},
                       {"z", frame.normal},
                       {"ref", {{"type", "feature"}, {"id", feature}}}});
  }
  result.description = {{"points", std::move(points)},   {"curves", std::move(curves)}, {"planes", std::move(planes)},
                        {"axes", std::move(axes)},       {"systems", std::move(systems)}, {"wcs", replay::frameToJson(wcs)},
                        {"firstEdge", replay::wireBase + 1}, {"firstVertex", replay::wireBase + 1}};
  return result;
}

namespace {

// `meshes` holds the mesh of each body, in order; each is released once copied.
kernel::Mesh joined(const std::vector<Body>& bodies, std::span<kernel::Mesh> meshes) {
  kernel::Mesh all;
  Extent before;
  for (std::size_t k = 0; k < bodies.size(); ++k) {
    const Body& body = bodies[k];
    const kernel::Mesh& mesh = meshes[k];
    const Extent own = extentOf(body.solid);
    const auto vertexBase = static_cast<std::uint32_t>(all.positions.size() / 3);
    const auto indexBase = static_cast<std::uint32_t>(all.indices.size());
    const auto edgeVertexBase = static_cast<std::uint32_t>(all.edgePositions.size() / 3);
    all.positions.insert(all.positions.end(), mesh.positions.begin(), mesh.positions.end());
    all.normals.insert(all.normals.end(), mesh.normals.begin(), mesh.normals.end());
    for (const std::uint32_t index : mesh.indices) {
      all.indices.push_back(index + vertexBase);
    }
    for (std::size_t k = 0; k + 2 < mesh.faceRanges.size(); k += 3) {
      all.faceRanges.insert(all.faceRanges.end(),
                            {mesh.faceRanges[k] + before.faces, mesh.faceRanges[k + 1] + indexBase, mesh.faceRanges[k + 2]});
    }
    // A facet body draws the edges where its surface folds only; the others stay edges of its faces.
    const std::vector<bool> drawn =
        body.facet && !body.solid.drawnFromFacets() ? body.solid.foldEdges(body.facetAngle) : std::vector<bool>{};
    if (drawn.empty()) {
      all.edgePositions.insert(all.edgePositions.end(), mesh.edgePositions.begin(), mesh.edgePositions.end());
    }
    for (std::size_t k = 0; k + 2 < mesh.edgeRanges.size(); k += 3) {
      const std::uint32_t id = mesh.edgeRanges[k];
      if (drawn.empty()) {
        all.edgeRanges.insert(all.edgeRanges.end(), {id + before.edges, mesh.edgeRanges[k + 1] + edgeVertexBase, mesh.edgeRanges[k + 2]});
      } else if (id < drawn.size() && drawn[id]) {
        const auto at = static_cast<std::uint32_t>(all.edgePositions.size() / 3);
        const auto from = mesh.edgePositions.begin() + static_cast<std::ptrdiff_t>(mesh.edgeRanges[k + 1]) * 3;
        all.edgePositions.insert(all.edgePositions.end(), from, from + static_cast<std::ptrdiff_t>(mesh.edgeRanges[k + 2]) * 3);
        all.edgeRanges.insert(all.edgeRanges.end(), {id + before.edges, at, mesh.edgeRanges[k + 2]});
      }
    }
    all.bodyRanges.insert(all.bodyRanges.end(), {before.faces + 1, own.faces, before.edges + 1, own.edges});
    before.faces += own.faces;
    before.edges += own.edges;
    meshes[k] = kernel::Mesh{};
  }
  return all;
}

}  // namespace

kernel::Mesh meshOf(const std::vector<Body>& bodies, double linearDeflection) {
  std::vector<kernel::Mesh> meshes;
  meshes.reserve(bodies.size());
  for (const Body& body : bodies) {
    meshes.push_back(body.solid.tessellate(linearDeflection));
  }
  return joined(bodies, meshes);
}

std::vector<kernel::Mesh> meshesOf(std::span<const std::vector<Body>* const> sets, const kernel::MeshTolerance& tolerance) {
  std::vector<const kernel::Solid*> solids;
  for (const auto* bodies : sets) {
    for (const Body& body : *bodies) {
      solids.push_back(&body.solid);
    }
  }
  std::vector<kernel::Mesh> meshes = kernel::tessellateAll(solids, tolerance);
  std::vector<kernel::Mesh> result;
  result.reserve(sets.size());
  std::size_t first = 0;
  for (const auto* bodies : sets) {
    result.push_back(joined(*bodies, std::span(meshes).subspan(first, bodies->size())));
    first += bodies->size();
  }
  return result;
}

std::size_t Document::indexOf(std::uint32_t featureId) const {
  const auto found = std::find_if(features_.begin(), features_.end(),
                                  [&](const Feature& feature) { return feature.id == featureId; });
  if (found == features_.end()) {
    throw std::invalid_argument("unknown feature " + std::to_string(featureId));
  }
  return static_cast<std::size_t>(found - features_.begin());
}

Expressions Document::evaluated() const { return valuesOf(expressions()); }

Expressions Document::valuesOf(std::vector<Expression> table, const std::vector<InterpartReference>& references) const {
  std::map<std::string, ExternalValue> external;
  for (const InterpartReference& reference : references) {
    external[Expressions::interpartName(reference.part, reference.expression)] = {reference.value, reference.length};
  }
  Expressions values(std::move(table), std::move(external));
  std::map<std::string, double> defaults;
  const Json preferences = sheetMetal();
  for (const auto& [key, value] : preferences.items()) {
    defaults["sheetMetal." + key] = value.get<double>();
  }
  values.setDefaults(std::move(defaults));
  return values;
}

bool Document::settleInterpart(std::vector<InterpartReference> references) {
  bool changed = references.size() != interpart_.size();
  for (std::size_t k = 0; !changed && k < references.size(); ++k) {
    changed = references[k].value != interpart_[k].value || references[k].length != interpart_[k].length ||
              references[k].part != interpart_[k].part;
  }
  interpart_ = std::move(references);
  if (changed) {
    settle({});
  }
  return changed;
}

std::vector<Expression> Document::expressions() const {
  std::vector<Expression> table = expressions_;
  for (const Feature& feature : features_) {
    ownExpressions(feature, table);
  }
  return table;
}

Expressions Document::expressionValuesWith(std::uint32_t sketchId, const Json& sketch) const {
  std::vector<Expression> own;
  sketchExpressions(sketchId, sketch, own);
  std::set<std::string> names;
  for (const Expression& expression : own) {
    names.insert(expression.name);
  }
  std::vector<Expression> table = expressions();
  std::erase_if(table, [&](const Expression& e) { return (sketchId != 0 && e.owner == sketchId) || names.contains(e.name); });
  table.insert(table.end(), own.begin(), own.end());
  return valuesOf(std::move(table));
}

void Document::checkSketchNames(std::uint32_t featureId, const Json& params) const {
  std::vector<Expression> own;
  sketchExpressions(featureId, params, own);
  std::set<std::string> seen;
  for (const Expression& expression : own) {
    checkName(expression.name);
    if (std::any_of(seen.begin(), seen.end(), [&](const std::string& other) { return sameViewName(other, expression.name); })) {
      throw std::invalid_argument("two dimensions of the sketch are named " + expression.name);
    }
    seen.insert(expression.name);
  }
  std::vector<Expression> others = expressions_;
  std::set<std::string> dropped;
  for (const Feature& feature : features_) {
    if (feature.id == featureId) {
      dropped = sketchNames(feature.params);
    } else {
      ownExpressions(feature, others);
    }
  }
  for (const std::string& name : seen) {
    if (nameTaken(others, name)) {
      throw std::invalid_argument("an expression named " + name + " already exists");
    }
  }
  for (const std::string& name : dropped) {
    if (seen.contains(name)) {
      continue;
    }
    std::string users;
    for (const std::string& user : expressionsUsing(others, name)) {
      users += (users.empty() ? "" : ", ") + ("expression " + user);
    }
    for (const std::uint32_t user : featuresUsing(features_, name)) {
      if (user != featureId) {
        users += (users.empty() ? "" : ", ") + titleOf(features_[indexOf(user)]);
      }
    }
    if (!users.empty()) {
      std::string message = "expression " + name;
      message.append(" is used by ").append(users).append(": its dimension cannot lose it");
      throw std::runtime_error(message);
    }
  }
}

const kernel::Solid* Document::body(const std::string& name) const {
  exact();
  const auto found = std::find_if(bodies_.begin(), bodies_.end(), [&](const Body& body) { return body.name == name; });
  return found == bodies_.end() ? nullptr : &found->solid;
}

Json Document::snapshot() const {
  Json features = Json::array();
  for (const Feature& feature : features_) {
    const auto content = feature.params.find("content");
    if (poolsContent(feature.type) && content != feature.params.end() && content->is_string()) {
      Json params = Json::object();
      for (const auto& [key, value] : feature.params.items()) {
        if (key != "content") {
          params[key] = value;
        }
      }
      features.push_back({{"id", feature.id}, {"type", feature.type}, {"params", std::move(params)},
                          {pooledContent, poolKeyHeld(feature, content->get_ref<const std::string&>())},
                          {"suppressed", feature.suppressed}, {"layer", feature.layer}});
      if (const auto shapes = readsShapes(feature.type) ? kernel::importedShapes(feature.source) : std::nullopt) {
        features.back()[pooledShapes] = poolKeyAs(contents_, shapes->key, *shapes->text);
      } else if (lightweight_ && readsShapes(feature.type)) {
        const auto& text = features.back()[pooledContent].get_ref<const std::string&>();
        const auto stored = std::ranges::find_if(storedForms_, [&](const auto& form) { return form.first == text; });
        if (stored != storedForms_.end()) {
          features.back()[pooledShapes] = stored->second;
        }
      }
    } else {
      features.push_back({{"id", feature.id}, {"type", feature.type}, {"params", feature.params},
                          {"suppressed", feature.suppressed}, {"layer", feature.layer}});
    }
    if (!feature.name.empty()) {
      features.back()["name"] = feature.name;
    }
  }
  Json result = {{"nextFeature", nextFeature_}, {"features", std::move(features)}};
  if (nextParameter_ != 0) {
    result["nextParameter"] = nextParameter_;
  }
  if (!groups_.empty()) {
    Json groups = Json::array();
    for (const FeatureGroup& group : groups_) {
      groups.push_back({{"id", group.id}, {"name", group.name}, {"features", group.features}});
      if (!group.groups.empty()) {
        groups.back()["groups"] = group.groups;
      }
    }
    result["groups"] = std::move(groups);
    result["nextGroup"] = nextGroup_;
  }
  if (!bodyAttributes_.empty()) {
    result["bodyAttributes"] = bodyAttributes_;
  }
  if (!copiedMaterials_.empty()) {
    result["copiedMaterials"] = copiedMaterials_;
  }
  if (!localMaterials_.empty() || !partMaterial_.empty()) {
    result["materials"] = {{"local", localMaterials_}};
    if (!partMaterial_.empty()) {
      result["materials"]["part"] = partMaterial_;
    }
  }
  if (!visualMaterials_.empty()) {
    result["visualMaterials"] = visualMaterials_;
  }
  if (!expressions_.empty()) {
    Json table = Json::array();
    for (const Expression& expression : expressions_) {
      table.push_back({{"name", expression.name}, {"formula", expression.formula}, {"unit", expression.unit}});
      if (!expression.measure.empty()) {
        table.back()["measure"] = Json::parse(expression.measure);
      }
      if (expression.type != "number") {
        table.back()["type"] = expression.type;
      }
    }
    result["expressions"] = std::move(table);
  }
  if (!interpart_.empty()) {
    Json references = Json::array();
    for (const InterpartReference& reference : interpart_) {
      Json entry = {{"part", reference.part}, {"id", reference.identity}, {"expression", reference.expression}, {"value", reference.value}};
      if (reference.length != 0) {
        entry["length"] = reference.length;
      }
      references.push_back(std::move(entry));
    }
    result["interpart"] = std::move(references);
  }
  if (current_ != 0) {
    result["current"] = current_;
  }
  if (!isAbsolute(wcs_)) {
    result["wcs"] = replay::frameToJson(wcs_);
  }
  if (!name_.empty()) {
    result["name"] = name_;
  }
  if (units_ != "mm") {
    result["units"] = units_;
  }
  if (!assembly_.is_null()) {
    result["assembly"] = assembly_;
  }
  if (!drawing_.is_null()) {
    result["drawing"] = drawing_;
  }
  result["layers"] = layersToJson();
  if (!csysDisplays_.empty()) {
    result["csysDisplay"] = csysDisplaysToJson(csysDisplays_);
  }
  if (!objectDisplays_.empty()) {
    result["objectDisplay"] = csysDisplaysToJson(objectDisplays_);
  }
  if (!featureVisibility_.empty()) {
    result["featureVisibility"] = featureVisibilityToJson(featureVisibility_);
  }
  if (!absoluteCsys_) {
    result["absoluteCsys"] = false;
  }
  if (!sheetMetal_.empty()) {
    result["sheetMetal"] = sheetMetal_;
  }
  if (!namedViews_.empty()) {
    result["namedViews"] = namedViews_;
  }
  if (!layouts_.empty()) {
    result["layouts"] = layouts_;
  }
  if (!selectionSets_.empty()) {
    result["selectionSets"] = selectionSets_;
  }
  if (!userAttributes_.empty()) {
    result["userAttributes"] = userAttributes_;
  }
  if (!sections_.empty()) {
    result["sections"] = sections_;
  }
  if (!animations_.empty()) {
    result["animations"] = animations_;
  }
  if (!lights_.empty()) {
    result["lights"] = lights_;
  }
  if (!floor_.is_null()) {
    result["floor"] = floor_;
  }
  if (!scene_.is_null()) {
    result["scene"] = scene_;
  }
  if (!studies_.empty()) {
    result["studies"] = studies_;
  }
  if (!analyses_.empty()) {
    result["analyses"] = analyses_;
  }
  if (!measurements_.empty()) {
    result["measurements"] = measurements_;
  }
  if (!pmi_.empty()) {
    result["pmi"] = pmi_;
  }
  if (!family_.is_null()) {
    result["family"] = family_;
  }
  if (!member_.is_null()) {
    result["member"] = member_;
  }
  return result;
}

namespace {

// A formula that is a plain number: what a column of a family may change.
bool constantFormula(const std::string& formula) {
  const std::string text = trimmed(formula);
  if (text.empty()) {
    return false;
  }
  char* end = nullptr;
  const double value = std::strtod(text.c_str(), &end);
  return end == text.c_str() + text.size() && std::isfinite(value);
}

// A member name becomes a file name: what a work folder refuses in one is refused here.
void checkMemberName(const std::string& name) {
  if (name != trimmed(name) || name == "." || name == ".." || name.size() > 200) {
    throw std::invalid_argument("\"" + name + "\" cannot name a member file");
  }
  for (const char c : name) {
    if (static_cast<unsigned char>(c) < 32) {
      throw std::invalid_argument("a member name cannot hold a control character: " + name);
    }
    if (std::string_view("/\\:*?\"<>|").find(c) != std::string_view::npos) {
      throw std::invalid_argument("a member name cannot hold \"" + std::string(1, c) + "\": " + name);
    }
  }
}

std::set<std::string> constantExpressions(const std::vector<Expression>& expressions) {
  std::set<std::string> constants;
  for (const Expression& expression : expressions) {
    if (constantFormula(expression.formula)) {
      constants.insert(expression.name);
    }
  }
  return constants;
}

std::set<std::uint32_t> featureIdsOf(const std::vector<Feature>& features) {
  std::set<std::uint32_t> ids;
  for (const Feature& feature : features) {
    ids.insert(feature.id);
  }
  return ids;
}

// A table read from a file whose feature columns name features since deleted: those columns dropped, the rest kept.
Json withoutLostFeatures(Json family, const std::set<std::uint32_t>& ids, std::vector<std::uint32_t>& lost) {
  if (!family.is_object() || !family.contains("features") || !family["features"].is_array()) {
    return family;
  }
  Json kept = Json::array();
  std::vector<bool> keep;
  for (const Json& feature : family["features"]) {
    keep.push_back(!feature.is_number_unsigned() || ids.contains(feature.get<std::uint32_t>()));
    if (keep.back()) {
      kept.push_back(feature);
    } else {
      lost.push_back(feature.get<std::uint32_t>());
    }
  }
  if (lost.empty()) {
    return family;
  }
  family["features"] = kept;
  for (Json& row : family["rows"]) {
    if (row.is_object() && row.contains("features") && row["features"].is_array() && row["features"].size() == keep.size()) {
      Json cells = Json::array();
      for (std::size_t column = 0; column < keep.size(); ++column) {
        if (keep[column]) {
          cells.push_back(row["features"][column]);
        }
      }
      row["features"] = std::move(cells);
    }
  }
  return family;
}

// A feature cell: Yes keeps the feature, No suppresses it, empty takes the template's state.
std::string featureCell(const Json& value) {
  std::string text = value.is_boolean() ? (value.get<bool>() ? "yes" : "no") : value.is_string() ? trimmed(value.get<std::string>()) : std::string("?");
  std::transform(text.begin(), text.end(), text.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
  if (text == "yes" || text == "no") {
    return text == "yes" ? "Yes" : "No";
  }
  if (!text.empty()) {
    throw std::invalid_argument("a feature cell of a family is Yes or No, not " + (value.is_string() ? value.get<std::string>() : value.dump()));
  }
  return text;
}

// The family table as it is kept; throws for one that is not one, as `setFamily` refuses it and a file read drops it.
Json checkedFamily(const Json& family, const std::set<std::string>& constants, const std::set<std::uint32_t>& featureIds) {
  if (!family.is_object() || !family.contains("columns") || !family["columns"].is_array() || !family.contains("rows") || !family["rows"].is_array()) {
    throw std::invalid_argument("a family table has columns and rows");
  }
  std::set<std::string> columns;
  for (const Json& column : family["columns"]) {
    if (!column.is_string() || !constants.contains(column.get<std::string>())) {
      throw std::invalid_argument("a column of a family names a constant expression of the part: " + (column.is_string() ? column.get<std::string>() : column.dump()));
    }
    if (!columns.insert(column.get<std::string>()).second) {
      throw std::invalid_argument("the column " + column.get<std::string>() + " is chosen twice");
    }
  }
  const Json featureColumns = family.value("features", Json::array());
  if (!featureColumns.is_array()) {
    throw std::invalid_argument("the feature columns of a family list feature ids");
  }
  std::set<std::uint32_t> suppressible;
  for (const Json& feature : featureColumns) {
    if (!feature.is_number_unsigned() || !featureIds.contains(feature.get<std::uint32_t>())) {
      throw std::invalid_argument("a feature column of a family names a feature of the part: " + feature.dump());
    }
    if (!suppressible.insert(feature.get<std::uint32_t>()).second) {
      throw std::invalid_argument("the feature " + feature.dump() + " is chosen twice");
    }
  }
  std::set<std::string> names;
  Json rows = Json::array();
  for (const Json& row : family["rows"]) {
    if (!row.is_object() || !row.contains("values") || !row["values"].is_array() || row["values"].size() != columns.size()) {
      throw std::invalid_argument("each row of a family gives a value for every column");
    }
    // A row without feature cells takes the template's state for each.
    const Json featureCells = row.value("features", Json::array());
    if (!featureCells.is_array() || (row.contains("features") && featureCells.size() != suppressible.size())) {
      throw std::invalid_argument("each row of a family gives a cell for every feature column");
    }
    if ((row.contains("name") && !row["name"].is_string()) || (row.contains("description") && !row["description"].is_string())) {
      throw std::invalid_argument("the name and description of a row of a family are texts");
    }
    const std::string name = trimmed(row.value("name", std::string()));
    if (!name.empty()) {
      checkMemberName(name);
      std::string folded = name;
      std::transform(folded.begin(), folded.end(), folded.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
      if (!names.insert(folded).second) {
        throw std::invalid_argument("two rows name the member " + name);
      }
    }
    Json values = Json::array();
    for (const Json& value : row["values"]) {
      const std::string text = value.is_number() ? value.dump() : value.is_string() ? trimmed(value.get<std::string>()) : std::string("?");
      // Empty: the template's own value.
      if (!text.empty() && !constantFormula(text)) {
        throw std::invalid_argument("the value " + text + " of member " + (name.empty() ? std::string("(no name)") : name) + " is not a number");
      }
      values.push_back(text);
    }
    Json kept = {{"name", name}, {"description", row.value("description", std::string())}, {"values", std::move(values)}};
    if (!suppressible.empty()) {
      Json cells = Json::array();
      for (std::size_t column = 0; column < suppressible.size(); ++column) {
        cells.push_back(column < featureCells.size() ? featureCell(featureCells[column]) : std::string());
      }
      kept["features"] = std::move(cells);
    }
    rows.push_back(std::move(kept));
  }
  const Json folder = family.value("folder", Json(""));
  if (!folder.is_string()) {
    throw std::invalid_argument("the save folder of a family is a path");
  }
  // Absent when empty, so that a table of expressions alone is kept as before.
  Json checked = {{"columns", family["columns"]}, {"rows", std::move(rows)}, {"folder", folder}};
  if (!suppressible.empty()) {
    checked["features"] = featureColumns;
  }
  return checked;
}

}  // namespace

void Document::restoreDeclared(const Json& snapshot) {
  // Checked before anything is assigned.
  Json drawing = snapshot.value("drawing", Json());
  if (!drawing.is_null()) {
    drawing::check(drawing);
  }
  const std::string units = checkedUnits(snapshot.value("units", Json("mm")));
  for (const auto& source : snapshot.at("features")) {
    if (source.contains(pooledContent) && !contents_.contains(source[pooledContent].get<std::string>())) {
      throw std::invalid_argument("the history of the document cannot be read");
    }
  }
  // The state of a reference is the session's: an undo leaves it as it was until the session reads the source again.
  std::vector<InterpartReference> references;
  {
    const std::set<std::string> used = interpartUsed(expressionsFrom(snapshot.value("expressions", Json::array())));
    for (const Json& source : snapshot.value("interpart", Json::array())) {
      const auto text = [&](const char* key) { return source.is_object() && source.contains(key) && source[key].is_string(); };
      if (!text("part") || !text("id") || !text("expression") || !source.contains("value") || !source["value"].is_number()) {
        throw std::invalid_argument("a reference to an expression of another part cannot be read: it needs a part, an id, an expression and a value");
      }
      InterpartReference reference{source["part"].get<std::string>(), source["id"].get<std::string>(), source["expression"].get<std::string>(),
                                   source["value"].get<double>(), "upToDate", ""};
      if (source.contains("length")) {
        if (!source["length"].is_number_integer()) {
          throw std::invalid_argument("a reference to an expression of another part cannot be read: its length is not a whole number");
        }
        reference.length = source["length"].get<int>();
      }
      if (!used.contains(Expressions::interpartName(reference.part, reference.expression))) {
        continue;
      }
      const auto held = std::find_if(interpart_.begin(), interpart_.end(), [&](const InterpartReference& r) {
        return r.identity == reference.identity && r.expression == reference.expression;
      });
      if (held != interpart_.end()) {
        reference.state = held->state;
        reference.message = held->message;
      }
      references.push_back(std::move(reference));
    }
  }
  units_ = units;
  features_.clear();
  storedForms_.clear();
  for (const auto& source : snapshot.at("features")) {
    Json params = source.at("params");
    if (source.contains(pooledContent)) {
      const std::string& text = contents_.at(source[pooledContent].get<std::string>());
      params["content"] = text;
      if (source.contains(pooledShapes) && source[pooledShapes].is_string() && contents_.contains(source[pooledShapes].get<std::string>())) {
        storedForms_.emplace_back(source[pooledContent].get<std::string>(), source[pooledShapes].get<std::string>());
      }
    }
    features_.push_back({source.at("id").get<std::uint32_t>(), source.at("type").get<std::string>(),
                         std::move(params), source.value("suppressed", false), {}, Json::object(), source.value("name", "")});
    features_.back().layer = checkedLayer(source.value("layer", Json(1)));
  }
  groups_.clear();
  for (const auto& source : snapshot.value("groups", Json::array())) {
    groups_.push_back({source.at("id").get<std::uint32_t>(), source.at("name").get<std::string>(),
                       source.at("features").get<std::vector<std::uint32_t>>(), source.value("groups", std::vector<std::uint32_t>{})});
  }
  nextGroup_ = snapshot.value("nextGroup", 1U);
  bodyAttributes_ = snapshot.value("bodyAttributes", std::map<std::string, Json>{});
  copiedMaterials_ = snapshot.value("copiedMaterials", std::map<std::string, Json>{});
  for (auto* held : {&bodyAttributes_, &copiedMaterials_}) {
    for (auto& [body, attributes] : *held) {
      if (attributes.contains("material") && attributes["material"].is_string()) {
        attributes["material"] = currentLibraryName(attributes["material"].get<std::string>());
      }
    }
  }
  localMaterials_ = Json::array();
  partMaterial_.clear();
  loadProblems_ = Json::array();
  if (const Json materials = snapshot.value("materials", Json::object()); materials.is_object()) {
    if (materials.contains("part") && materials["part"].is_string()) {
      partMaterial_ = currentLibraryName(materials["part"].get<std::string>());
    }
    for (const Json& record : materials.value("local", Json::array())) {
      readLocalMaterial(record);
    }
  }
  // A withdrawn library material the file holds no copy of has no values left: its bodies go unassigned.
  std::set<std::string> unassigned;
  for (auto* held : {&bodyAttributes_, &copiedMaterials_}) {
    for (auto& [body, attributes] : *held) {
      if (attributes.contains("material") && attributes["material"].is_string()) {
        const std::string material = attributes["material"].get<std::string>();
        if (withdrawnLibraryMaterial(material) && findMaterial(material) == nullptr) {
          attributes.erase("material");
          unassigned.insert(material);
        }
      }
    }
  }
  if (withdrawnLibraryMaterial(partMaterial_) && findMaterial(partMaterial_) == nullptr) {
    unassigned.insert(partMaterial_);
    partMaterial_.clear();
  }
  for (const std::string& material : unassigned) {
    loadProblems_.push_back({{"type", "material"}, {"material", material}, {"message", material + " is no longer in the library: left unassigned"}});
  }
  visualMaterials_ = Json::array();
  for (const Json& record : snapshot.value("visualMaterials", Json::array())) {
    try {
      Json checked = checkedVisualMaterial(record);
      const bool taken = std::any_of(visualMaterials_.begin(), visualMaterials_.end(), [&](const Json& other) { return other["name"] == checked["name"]; });
      if (!taken) {
        visualMaterials_.push_back(std::move(checked));
      }
    } catch (const std::invalid_argument& error) {
      const std::string name = record.is_object() && record.contains("name") && record["name"].is_string() ? record["name"].get<std::string>() : "";
      loadProblems_.push_back({{"type", "visualMaterial"}, {"material", name}, {"message", std::string("the visual material cannot be read: ") + error.what()}});
    }
  }
  expressions_ = expressionsFrom(snapshot.value("expressions", Json::array()));
  measureErrors_.clear();
  interpart_ = std::move(references);
  current_ = snapshot.value("current", 0U);
  nextFeature_ = snapshot.at("nextFeature").get<std::uint32_t>();
  // Files written before the counter was kept go on after the highest number they use.
  if (snapshot.contains("nextParameter")) {
    nextParameter_ = snapshot["nextParameter"].get<std::uint32_t>();
  } else {
    long next = 0;
    for (const Expression& expression : expressions()) {
      next = std::max(next, automaticNumber(expression.name) + 1);
    }
    nextParameter_ = static_cast<std::uint32_t>(next);
  }
  wcs_ = snapshot.contains("wcs") ? frameFrom(snapshot["wcs"]) : kernel::Frame{};
  name_ = snapshot.value("name", "");
  assembly_ = snapshot.value("assembly", Json());
  drawing_ = std::move(drawing);
  layersFromJson(snapshot.value("layers", Json()));
  csysDisplays_.clear();
  // Kept in a variable: `items()` of a temporary would outlive it in the loop.
  const Json displays = snapshot.value("csysDisplay", Json::object());
  for (const auto& [key, display] : displays.items()) {
    // `std::stoul` alone would take "-1" or "7x" and wrap a number above 32 bits.
    const bool whole = !key.empty() && key.size() <= 10 && std::all_of(key.begin(), key.end(), [](char c) { return c >= '0' && c <= '9'; });
    if (!whole || std::stoull(key) > std::numeric_limits<std::uint32_t>::max()) {
      throw std::invalid_argument("the display of a CSYS is kept by feature id, not by \"" + key + "\"");
    }
    csysDisplays_[static_cast<std::uint32_t>(std::stoull(key))] = checkedCsysDisplay(Json::object(), display);
  }
  objectDisplays_.clear();
  const Json objectDisplays = snapshot.value("objectDisplay", Json::object());
  for (const auto& [key, display] : objectDisplays.items()) {
    Json own = display;
    const Json parts = own.is_object() ? own.value("parts", Json()) : Json();
    if (own.is_object()) {
      own.erase("parts");
    }
    Json checked = checkedObjectDisplay(Json::object(), own, displayKeys());
    if (parts.is_object()) {
      for (const auto& [part, look] : parts.items()) {
        checkedCsysPart(part);
        if (Json piece = checkedObjectDisplay(Json::object(), look, displayKeys()); !piece.empty()) {
          checked["parts"][part] = std::move(piece);
        }
      }
    }
    objectDisplays_[displayKey(key, "an object")] = std::move(checked);
  }
  featureVisibility_.clear();
  // A file written before the setting existed has none: every datum and sketch drawn as the interface decides.
  const Json visibility = snapshot.value("featureVisibility", Json::object());
  for (const auto& [key, visible] : visibility.items()) {
    if (!visible.is_boolean()) {
      throw std::invalid_argument("the visibility of feature " + key + " is true or false");
    }
    featureVisibility_[displayKey(key, "a feature")] = visible.get<bool>();
  }
  absoluteCsys_ = snapshot.value("absoluteCsys", true);
  // Read leniently: the interface wrote `namedViews` into part files before the
  // engine kept it, and an entry that is not well formed is dropped, not the part.
  namedViews_ = leniently(snapshot.value("namedViews", Json::array()), checkedView);
  sheetMetal_ = Json::object();
  if (const Json stored = snapshot.value("sheetMetal", Json::object()); stored.is_object()) {
    const Json known = replay::sheetMetalPreferences(Json::object());
    for (const auto& [key, value] : known.items()) {
      if (stored.contains(key) && stored[key].is_number()) {
        sheetMetal_[key] = stored[key];
      }
    }
  }
  layouts_ = leniently(snapshot.value("layouts", Json::array()), checkedLayout);
  selectionSets_ = leniently(snapshot.value("selectionSets", Json::array()), checkedSelectionSet);
  try {
    userAttributes_ = checkedUserAttributes(snapshot.value("userAttributes", Json::object()));
  } catch (const std::invalid_argument&) {
    userAttributes_ = Json::object();
  }
  sections_ = leniently(snapshot.value("sections", Json::array()), checkedSection);
  animations_ = leniently(snapshot.value("animations", Json::array()), checkedAnimation);
  lights_ = leniently(snapshot.value("lights", Json::array()), checkedLight);
  floor_ = Json();
  if (const Json stored = snapshot.value("floor", Json()); !stored.is_null()) {
    try {
      floor_ = checkedFloor(stored);
    } catch (const std::invalid_argument&) {
      // A floor the program no longer reads gives the default floor, as a part saved without one.
      floor_ = Json();
    }
  }
  scene_ = Json();
  if (const Json stored = snapshot.value("scene", Json()); !stored.is_null()) {
    try {
      scene_ = checkedScene(stored);
    } catch (const std::invalid_argument&) {
      scene_ = Json();
    }
  }
  studies_ = leniently(snapshot.value("studies", Json::array()), simulation::checkedStudy);
  analyses_ = leniently(snapshot.value("analyses", Json::array()), checkedAnalysis);
  measurements_ = leniently(snapshot.value("measurements", Json::array()), checkedMeasurement);
  pmi_ = leniently(snapshot.value("pmi", Json::array()), pmi::checked);
  member_ = snapshot.value("member", Json());
  if (!member_.is_object() || !member_.contains("template") || !member_["template"].is_string()) {
    member_ = Json();
  }
  family_ = Json();
  if (const Json family = snapshot.value("family", Json()); !family.is_null() && member_.is_null()) {
    try {
      std::vector<std::uint32_t> lost;
      const std::set<std::uint32_t> ids = featureIdsOf(features_);
      family_ = checkedFamily(withoutLostFeatures(family, ids, lost), constantExpressions(expressions()), ids);
      for (const std::uint32_t feature : lost) {
        loadProblems_.push_back({{"type", "family"}, {"message", "the family column of feature " + std::to_string(feature) + " was left out: the part no longer has it"}});
      }
    } catch (const std::invalid_argument& error) {
      loadProblems_.push_back({{"type", "family"}, {"message", std::string("the family table cannot be read and was left out: ") + error.what()}});
    }
  }
}

struct PreviewCheckpoint {
  // The features before the point of the checkpoint, as they were when it was taken.
  std::vector<Feature> before;
  Expressions expressions;
  std::uint32_t last = 0;
  replay::Resumption checkpoint;

  bool holds(const std::vector<Feature>& features, std::size_t index, const Expressions& known, std::uint32_t limit) const {
    return checkpoint.index == index && before.size() == index && last == limit && expressions == known && startsOf(features);
  }

  // Whether `features` are those of the checkpoint, followed or not by others, under expressions that at most
  // gained names. A new name may be the one a failed feature was missing.
  bool begins(const std::vector<Feature>& features, const Expressions& known) const {
    if (before.size() > features.size() || !startsOf(features)) {
      return false;
    }
    return expressions == known || (known.extends(expressions) && std::all_of(before.begin(), before.end(), [](const Feature& f) { return f.error.empty(); }));
  }

  bool startsOf(const std::vector<Feature>& features) const {
    return std::equal(before.begin(), before.end(), features.begin(), [](const Feature& a, const Feature& b) {
      return a.id == b.id && a.type == b.type && a.suppressed == b.suppressed && a.source == b.source && a.params == b.params;
    });
  }
};

replay::State Document::replayToEnd(std::vector<Feature>& features, const Expressions& known,
                                    std::shared_ptr<PreviewCheckpoint>* reached) const {
  if (current_ != 0) {
    return replay::run(features, known, 0, current_);
  }
  // A mirror new since the checkpoint repeats edge blends and chamfers the checkpoint did not keep tools for.
  bool mirrorNew = false;
  if (built_) {
    const std::size_t kept = std::min(built_->before.size(), features.size());
    mirrorNew = std::any_of(features.begin() + static_cast<std::ptrdiff_t>(kept), features.end(),
                            [](const Feature& f) { return f.type == "mirrorFeature"; });
  }
  const replay::Resumption* resume = built_ && !mirrorNew && built_->begins(features, known) ? &built_->checkpoint : nullptr;
  std::shared_ptr<PreviewCheckpoint> next;
  if (reached != nullptr) {
    next = std::make_shared<PreviewCheckpoint>();
    next->checkpoint.index = features.size();
  }
  auto state = replay::run(features, known, 0, 0, 0, resume, next ? &next->checkpoint : nullptr);
  if (reached != nullptr) {
    // A copy of a facet body would work its names out again, longer than the replay it saves.
    if (std::any_of(state.bodies.begin(), state.bodies.end(), [](const Body& body) { return body.facet; })) {
      next.reset();
    } else {
      next->before = features;
      next->expressions = known;
    }
    *reached = std::move(next);
  }
  return state;
}

void Document::restore(const Json& snapshot, bool lightweight) {
  built_.reset();
  restoreDeclared(snapshot);
  outline_.reset();
  bodies_.clear();
  reference_ = Reference{};
  lightweight_ = true;
  if (!(lightweight && canBeLightweight())) {
    replayDeferred();
  }
}

void Document::putBack(const Json& snapshot, Built built) {
  restoreDeclared(snapshot);
  outline_.reset();
  lightweight_ = false;
  bodies_ = std::move(built.bodies);
  reference_ = std::move(built.reference);
  for (Feature& feature : features_) {
    if (auto found = built.outcomes.find(feature.id); found != built.outcomes.end()) {
      feature.error = std::move(found->second.first);
      feature.info = std::move(found->second.second);
    }
  }
  loadLibraryCopies();
}

void Document::restoreStep(const Json& target, const Json& current) {
  Json wanted = target;
  Json now = current;
  wanted.erase("studies");
  now.erase("studies");
  if (lightweight_ || wanted != now) {
    restore(target);
    return;
  }
  Built built{std::move(bodies_), std::move(reference_), {}};
  bodies_.clear();
  reference_ = Reference{};
  for (const Feature& feature : features_) {
    built.outcomes.emplace(feature.id, std::pair{feature.error, feature.info});
  }
  putBack(target, std::move(built));
}

void Document::replayDeferred() const {
  // The documents of a session are never const objects: reading the geometry of a lightweight one builds it.
  auto& self = const_cast<Document&>(*this);
  const std::vector<std::shared_ptr<const void>> stored = self.leaveLightweight();
  auto state = replay::run(self.features_, evaluated(), 0, current_);
  if (self.migrateSplitImports()) {
    state = replay::run(self.features_, evaluated(), 0, current_);
  }
  if (const std::vector<std::shared_ptr<const void>> split = std::exchange(self.splitOnBuild_, false) ? self.splitImports() : std::vector<std::shared_ptr<const void>>{}; !split.empty()) {
    state = replay::run(self.features_, evaluated(), 0, current_);
  }
  self.remeasure(state, false);
  self.bodies_ = std::move(state.bodies);
  adorn(self.bodies_);
  self.loadLibraryCopies();
  self.reference_ = replay::referenceOf(state, features_);
  if (!deferredMeasures_.empty()) {
    std::map<std::string, std::string> same;
    for (const auto& [key, measure] : deferredMeasures_.items()) {
      same[key] = key;
    }
    self.seedMeasures(deferredMeasures_, same);
    self.deferredMeasures_ = Json::object();
  }
}

std::vector<std::shared_ptr<const void>> Document::leaveLightweight() {
  // Held until the features are built, which then hold what they take.
  std::vector<std::shared_ptr<const void>> stored;
  if (!lightweight_) {
    return stored;
  }
  const timing::Stage building("document.replay");
  for (const auto& [text, shapes] : storedForms_) {
    if (contents_.contains(text) && contents_.contains(shapes)) {
      stored.push_back(kernel::holdShapes(contents_.at(text), contents_.at(shapes)));
    }
  }
  lightweight_ = false;
  outline_.reset();
  return stored;
}

bool Document::canBeLightweight() const {
  // Reference sets live in `assembly_` too: only components make an assembly.
  const bool components = assembly_.is_object() && !assembly_.value("components", Json::array()).empty();
  if (facets_.empty() || components || !drawing_.is_null() || !interpart_.empty()) {
    return false;
  }
  return std::none_of(features_.begin(), features_.end(), [](const Feature& feature) { return feature.type == "waveLink"; });
}

namespace {

Json measuresJson(const kernel::ImportedMeasures& found) {
  Json pieces = Json::array();
  for (const kernel::ShapeStats& piece : found.pieces) {
    pieces.push_back({{"volume", piece.volume}, {"area", piece.area}, {"faces", piece.faces}, {"edges", piece.edges}});
  }
  return {{"engine", found.engine}, {"pieces", std::move(pieces)}};
}

}  // namespace

bool Document::makeLightweight() {
  if (lightweight_) {
    return true;
  }
  if (!canBeLightweight() || currentFacets() == nullptr) {
    return false;
  }
  // Pools the stored forms of the imports built since the part was read, and holds their files in `sources_`.
  const Json held = snapshot();
  storedForms_.clear();
  for (const Json& feature : held["features"]) {
    if (!feature.contains(pooledContent)) {
      continue;
    }
    const std::string key = feature[pooledContent].get<std::string>();
    if (feature.contains(pooledShapes) && feature[pooledShapes].is_string()) {
      storedForms_.emplace_back(key, feature[pooledShapes].get<std::string>());
    }
    // `save` writes the measures of the imports of the content as it is, not of those its undo holds.
    const auto source = sources_.find(key);
    const std::optional<kernel::ImportedMeasures> known = source != sources_.end() ? kernel::importedMeasures(source->second) : std::nullopt;
    if (known && !deferredMeasures_.contains(key)) {
      deferredMeasures_[key] = measuresJson(*known);
    }
  }
  for (Feature& feature : features_) {
    feature.source.reset();
  }
  sources_.clear();
  forgetPreview();
  built_.reset();
  bodies_.clear();
  reference_ = Reference{};
  outline_.reset();
  lightweight_ = true;
  return true;
}

std::size_t Document::heldSources() const {
  return sources_.size() + static_cast<std::size_t>(std::ranges::count_if(features_, [](const Feature& feature) { return feature.source != nullptr; }));
}

const std::string* Document::currentFacets() const {
  if (facets_.empty()) {
    return nullptr;
  }
  const std::string key = facetsKey(modelKey());
  return key.empty() ? nullptr : &contents_.at(key);
}


namespace {

constexpr std::array<const char*, 6> bodyKeys{"body", "target", "tools", "bodies", "targets", "consume"};

bool namesBody(const Json& value, const std::string& body) {
  return (value.is_string() && value.get<std::string>() == body) ||
         (value.is_number_unsigned() && std::to_string(value.get<std::uint64_t>()) == body);
}

// Every place in `params` where the body `body` is designated, under the keys that name bodies.
void bodyReferences(Json& params, const std::string& body, std::vector<Json*>& found) {
  if (params.is_array()) {
    for (Json& item : params) {
      bodyReferences(item, body, found);
    }
    return;
  }
  if (!params.is_object()) {
    return;
  }
  for (auto& [key, value] : params.items()) {
    if (std::find(bodyKeys.begin(), bodyKeys.end(), key) != bodyKeys.end()) {
      if (namesBody(value, body)) {
        found.push_back(&value);
        continue;
      }
      if (value.is_array()) {
        for (Json& item : value) {
          if (namesBody(item, body)) {
            found.push_back(&item);
          }
        }
        continue;
      }
    }
    bodyReferences(value, body, found);
  }
}

// The faces of an import `params` names, as "<prefix>#<rank>", wherever they are written.
void importedFaces(const Json& params, const std::string& prefix, std::set<std::string>& found) {
  if (params.is_string()) {
    const auto& text = params.get_ref<const std::string&>();
    for (std::size_t at = text.find(prefix); at != std::string::npos; at = text.find(prefix, at + 1)) {
      std::size_t end = at + prefix.size();
      while (end < text.size() && std::isdigit(static_cast<unsigned char>(text[end])) != 0) {
        ++end;
      }
      if (end > at + prefix.size()) {
        found.insert(text.substr(at, end - at));
      }
    }
  } else if (params.is_structured()) {
    for (const Json& item : params) {
      importedFaces(item, prefix, found);
    }
  }
}

}  // namespace

// A part saved when an import of several solids made one body of them all: the
// attributes of that body go to each body the import now makes, and a later
// feature that named it is given the one body holding every imported face it
// names. A feature naming none, or faces of several, keeps the name and fails
// in sight; one that took the only body of the part now finds several and
// fails too, rather than working on another. Each import is reported.
bool Document::migrateSplitImports() {
  bool retargeted = false;
  for (std::size_t index = 0; index < features_.size(); ++index) {
    const Feature& import = features_[index];
    if (import.type != "importedBody" || !import.info.contains("bodies") || import.info["bodies"].size() < 2) {
      continue;
    }
    const std::string tag = std::to_string(import.id);
    std::vector<std::string> pieces;
    for (const Json& name : import.info["bodies"]) {
      pieces.push_back(name.get<std::string>());
    }
    const auto attributes = bodyAttributes_.find(tag);
    bool named = attributes != bodyAttributes_.end();
    if (named) {
      const Json kept = attributes->second;
      bodyAttributes_.erase(attributes);
      for (const std::string& piece : pieces) {
        bodyAttributes_.try_emplace(piece, kept);
      }
    }
    // Which body each imported face is on, as the import alone makes them.
    std::map<std::string, std::string> pieceOf;
    std::vector<Feature> upTo(features_.begin(), features_.begin() + static_cast<std::ptrdiff_t>(index) + 1);
    for (const Body& body : replay::run(upTo, evaluated()).bodies) {
      if (std::find(pieces.begin(), pieces.end(), body.name) != pieces.end()) {
        for (const std::string& face : body.solid.faceNames()) {
          pieceOf[face] = body.name;
        }
      }
    }
    std::size_t moved = 0;
    std::size_t left = 0;
    // Failing for want of a body: counted only in a part known to be of that time,
    // since a part saved since may well hold such a feature.
    std::size_t onlyBody = 0;
    for (std::size_t later = index + 1; later < features_.size(); ++later) {
      std::vector<Json*> references;
      bodyReferences(features_[later].params, tag, references);
      if (references.empty()) {
        if (features_[later].error.find("several bodies") != std::string::npos) {
          ++onlyBody;
        }
        continue;
      }
      named = true;
      std::set<std::string> faces;
      importedFaces(features_[later].params, "imported:" + tag + "#", faces);
      std::set<std::string> holding;
      for (const std::string& face : faces) {
        const auto found = pieceOf.find(face);
        holding.insert(found == pieceOf.end() ? std::string() : found->second);
      }
      if (holding.size() != 1 || holding.begin()->empty()) {
        ++left;
        continue;
      }
      for (Json* reference : references) {
        *reference = *holding.begin();
      }
      ++moved;
      retargeted = true;
    }
    if (!named) {
      continue;
    }
    left += onlyBody;
    std::string message = "the STEP file imported by feature " + tag + " now gives " + std::to_string(pieces.size()) +
                          " bodies, one for each of its solids, where it gave one: the attributes of that body are on each";
    if (moved > 0) {
      message += "; " + std::to_string(moved) + " later feature" + (moved == 1 ? "" : "s") + " given the body holding the faces named";
    }
    if (left > 0) {
      message += "; " + std::to_string(left) + " later feature" + (left == 1 ? "" : "s") + " to be given one of them";
    }
    loadProblems_.push_back({{"type", "import"}, {"feature", import.id}, {"bodies", pieces}, {"message", message}});
  }
  return retargeted;
}

// A part saved when an import of several solids was one feature: each solid becomes a feature of its own,
// in its place, holding that solid alone as its stored form and keeping the names its body and faces had,
// so that every reference, attribute and annotation naming them still finds them. Returns what holds the
// pieces until they are built again; empty when nothing was split.
std::vector<std::shared_ptr<const void>> Document::splitImports() {
  std::vector<std::shared_ptr<const void>> held;
  for (std::size_t index = 0; index < features_.size(); ++index) {
    const Feature& import = features_[index];
    const auto content = import.params.find("content");
    if (import.type != "importedBody" || import.params.contains("names") || import.params.value("format", "step") == "stl" || content == import.params.end() ||
        !content->is_string()) {
      continue;
    }
    if (!import.source || !import.info.contains("bodies")) {
      importsUnsplit_ = true;
      continue;
    }
    if (import.info["bodies"].size() < 2) {
      continue;
    }
    kernel::SplitImport pieces;
    try {
      pieces = kernel::splitImport(content->get_ref<const std::string&>());
    } catch (const kernel::interruption::Interrupted&) {
      throw;
    } catch (const std::exception&) {
      continue;
    }
    const Json bodies = import.info["bodies"];
    if (pieces.contents.size() != bodies.size()) {
      continue;
    }
    held.push_back(pieces.held);
    const std::string tag = std::to_string(import.id);
    std::vector<Feature> made;
    std::size_t from = 0;
    for (std::size_t k = 0; k < bodies.size(); ++k) {
      const std::string body = bodies[k].get<std::string>();
      Feature piece{k == 0 ? import.id : nextFeature_++, import.type,
                    Json{{"format", "shapes"}, {"content", std::move(pieces.contents[k])}, {"names", {{"body", body}, {"faces", "imported:" + tag}, {"from", from}}}},
                    import.suppressed, {}, Json::object()};
      piece.layer = import.layer;
      piece.name = k == 0 ? import.name : "";
      // The name the file gave the solid, not the one made up for it.
      if (const auto attributes = bodyAttributes_.find(body); piece.name.empty() && attributes != bodyAttributes_.end() && attributes->second.contains("name") && attributes->second["name"].is_string()) {
        const std::string given = attributes->second["name"].get<std::string>();
        if (!given.ends_with(" body " + std::to_string(k + 1))) {
          piece.name = given;
        }
      }
      from += pieces.faces[k];
      made.push_back(std::move(piece));
    }
    std::vector<std::uint32_t> added;
    for (std::size_t k = 1; k < made.size(); ++k) {
      added.push_back(made[k].id);
    }
    for (FeatureGroup& group : groups_) {
      if (const auto at = std::find(group.features.begin(), group.features.end(), made.front().id); at != group.features.end()) {
        group.features.insert(std::next(at), added.begin(), added.end());
      }
    }
    if (current_ == made.front().id) {
      current_ = made.back().id;
    }
    const std::size_t count = made.size();
    features_[index] = std::move(made.front());
    features_.insert(features_.begin() + static_cast<std::ptrdiff_t>(index) + 1, std::make_move_iterator(made.begin() + 1), std::make_move_iterator(made.end()));
    index += count - 1;
  }
  return held;
}

namespace {

std::string folded(std::string text) {
  std::transform(text.begin(), text.end(), text.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
  return text;
}

// Material names are told apart without regard to case, as a user reads them.
bool sameName(const Json& record, const std::string& name) { return folded(record["name"].get<std::string>()) == folded(name); }

bool inLibrary(const std::string& name) {
  const Json& library = materialLibrary();
  return std::any_of(library.begin(), library.end(), [&](const Json& record) { return sameName(record, name); });
}

// The features whose new bodies are copies of a source body: Monge3D copies the source's attributes,
// its material among them, onto the body a link or a copy creates.
bool copiesBodies(const std::string& type) { return type == "splitBody" || type == "trimSheet" || type == "trimAndExtend" || type == "unsew" || type == "sew" || type == "mirrorBody" || type == "patternGeometry" || type == "moveObject" || type == "extractBody"; }

// The body `body` was cut from when it is a piece a feature cut off one, else "".
std::string cutFrom(const Feature& feature, const std::string& body) {
  if (!feature.info.contains("body") || !feature.info["body"].is_string()) {
    return "";
  }
  std::string parent = feature.info["body"].get<std::string>();
  if (feature.type == "splitBody") {
    const std::string tag = std::to_string(feature.id);
    return body == tag || body.starts_with(tag + ":") ? parent : "";
  }
  if ((feature.type == "trimSheet" || feature.type == "trimAndExtend" || feature.type == "unsew" || feature.type == "sew") && feature.info.contains("bodies")) {
    for (const Json& piece : feature.info["bodies"]) {
      if (piece == body) {
        return parent;
      }
    }
  }
  return "";
}

}  // namespace

// A local material read from a file. One that cannot be read is left out, one whose
// name the library or an earlier local material has is renamed, the bodies naming it
// following when the name was the library's; each is reported in `loadProblems`.
void Document::readLocalMaterial(const Json& record) {
  Json checked;
  try {
    checked = checkedMaterial(record);
  } catch (const std::invalid_argument& error) {
    const std::string name = record.is_object() && record.contains("name") && record["name"].is_string() ? record["name"].get<std::string>() : "";
    loadProblems_.push_back({{"type", "material"}, {"material", name}, {"message", std::string("the local material cannot be read: ") + error.what()}});
    return;
  }
  checked["name"] = currentLibraryName(checked["name"].get<std::string>());
  const std::string name = checked["name"].get<std::string>();
  // A copy loaded from the library keeps the library's name; a library name on any other record is a clash.
  const bool fromLibrary = record.contains("library") && record["library"] == true;
  const bool loaded = fromLibrary && libraryMaterial(name) != nullptr;
  if (loaded) {
    checked["library"] = true;
  }
  const bool library = !loaded && inLibrary(name);
  const bool taken = std::any_of(localMaterials_.begin(), localMaterials_.end(), [&](const Json& other) { return sameName(other, name); });
  if (library || taken) {
    std::string renamed = name + " (local)";
    for (int index = 2; inLibrary(renamed) || std::any_of(localMaterials_.begin(), localMaterials_.end(), [&](const Json& other) { return sameName(other, renamed); }); ++index) {
      renamed = name + " (local " + std::to_string(index) + ")";
    }
    checked["name"] = renamed;
    // Under another name it is no longer the library's: an ordinary local material, editable.
    checked.erase("library");
    if (library) {
      for (auto* held : {&bodyAttributes_, &copiedMaterials_}) {
        for (auto& [body, attributes] : *held) {
          if (attributes.value("material", "") == name) {
            attributes["material"] = renamed;
          }
        }
      }
      if (partMaterial_ == name) {
        partMaterial_ = renamed;
      }
    }
    loadProblems_.push_back({{"type", "material"}, {"material", name}, {"renamed", renamed},
                                 {"message", "the local material " + name + " has the name of " + (library ? "a library material" : "another local material") + ": it is renamed " + renamed}});
  }
  if (fromLibrary && !loaded && !taken) {
    loadProblems_.push_back({{"type", "material"}, {"material", name}, {"message", name + " is no longer in the library: kept as a local material"}});
  }
  localMaterials_.push_back(std::move(checked));
}

// What the document holds about a body. A piece cut off a body (`cutFrom`), as
// long as nothing was set on it, has the colour and the rest of the body it was
// cut from; not its name, nor its material, copied once when it was cut, nor whether
// it is shown, so that hiding the body leaves the piece in sight.
Json Document::attributesOf(const std::string& body) const {
  if (const auto found = bodyAttributes_.find(body); found != bodyAttributes_.end()) {
    return found->second;
  }
  Json result = Json::object();
  for (const Feature& feature : features_) {
    if (const std::string parent = cutFrom(feature, body); !parent.empty()) {
      result = attributesOf(parent);
      for (const char* key : {"name", "material", "density", "visible"}) {
        result.erase(key);
      }
      break;
    }
  }
  if (const auto copied = copiedMaterials_.find(body); copied != copiedMaterials_.end()) {
    result.update(copied->second);
  }
  return result;
}

// The bodies a copying feature has just created take the material of their source, once:
// afterwards each keeps its own. `previous` lists those the feature had before the change.
void Document::seedCopiedMaterials(const Feature& feature, const Json& previous) {
  if (!copiesBodies(feature.type) || !feature.info.contains("body") || !feature.info.contains("bodies")) {
    return;
  }
  const Json source = attributesOf(feature.info["body"].get<std::string>());
  for (const Json& created : feature.info["bodies"]) {
    const std::string name = created.get<std::string>();
    if (std::find(previous.begin(), previous.end(), created) != previous.end() || bodyAttributes_.contains(name) || copiedMaterials_.contains(name)) {
      continue;
    }
    Json copied = Json::object();
    for (const char* key : {"material", "density"}) {
      if (source.contains(key)) {
        copied[key] = source[key];
      }
    }
    if (!copied.empty()) {
      copiedMaterials_[name] = std::move(copied);
    }
  }
}

void Document::adorn(std::vector<Body>& bodies) const {
  for (Body& body : bodies) {
    body.attributes = attributesOf(body.name);
    const bool own = body.attributes.contains("material");
    body.material = own ? body.attributes["material"].get<std::string>() : partMaterial_;
    body.materialSource = body.material.empty() ? "" : own ? "body" : "part";
    const Json* record = body.material.empty() ? nullptr : findMaterial(body.material);
    // A known material's density is the one used: the `density` attribute of files from
    // before the library counts only for a body whose material the part does not know.
    if (record != nullptr) {
      body.density = (*record)["density"].get<double>() * 1e-9;
      body.densitySource = "material";
    } else if (body.attributes.contains("density")) {
      body.density = body.attributes["density"].get<double>();
      body.densitySource = "body";
    } else {
      body.density = 0.0;
      body.densitySource.clear();
    }
  }
}

// Every library material the part default or a body there names gets its copy in the part, so
// that the file holds the values its masses were computed with. Runs after `adorn`: a body
// suppressed or after the current feature keeps naming the library material, and gets its copy
// back, with the library's values, when it is there again.
void Document::loadLibraryCopies() {
  std::vector<std::string> named;
  if (!partMaterial_.empty()) {
    named.push_back(partMaterial_);
  }
  for (const Body& body : bodies_) {
    if (body.materialSource == "body") {
      named.push_back(body.material);
    }
  }
  for (const std::string& name : named) {
    const bool local = std::any_of(localMaterials_.begin(), localMaterials_.end(), [&](const Json& record) { return record["name"] == name; });
    if (const Json* source = libraryMaterial(name); source != nullptr && !local) {
      Json copy = *source;
      copy["library"] = true;
      localMaterials_.push_back(std::move(copy));
    }
  }
}

const Json* Document::findMaterial(const std::string& name) const {
  for (const Json& record : localMaterials_) {
    if (record["name"] == name) {
      return &record;
    }
  }
  return libraryMaterial(name);
}

void Document::assignMaterial(const std::vector<std::string>& bodies, bool part, const std::string& material) {
  exact();
  if (!material.empty() && findMaterial(material) == nullptr) {
    throw std::invalid_argument("there is no material named " + material + " in the library or the part");
  }
  if (bodies.empty() && !part) {
    throw std::invalid_argument("select the bodies to assign a material to, or the part");
  }
  for (const std::string& body : bodies) {
    if (this->body(body) == nullptr) {
      throw std::invalid_argument("there is no body named " + body);
    }
  }
  Json before = snapshot();
  for (const std::string& body : bodies) {
    Json merged = attributesOf(body);
    merged.erase("density");
    if (material.empty()) {
      merged.erase("material");
    } else {
      merged["material"] = material;
    }
    if (merged.empty()) {
      bodyAttributes_.erase(body);
    } else {
      bodyAttributes_[body] = std::move(merged);
    }
  }
  if (part) {
    partMaterial_ = material;
    // A density of its own would make a body without a material weigh other than the part default says.
    for (auto* held : {&bodyAttributes_, &copiedMaterials_}) {
      for (auto it = held->begin(); it != held->end();) {
        if (!it->second.contains("material")) {
          it->second.erase("density");
        }
        it = it->second.empty() ? held->erase(it) : std::next(it);
      }
    }
  }
  adorn(bodies_);
  loadLibraryCopies();
  followMaterials();
  record(std::move(before));
}

void Document::followMaterials() {
  bool changed = false;
  for (Feature& feature : features_) {
    if (feature.type == "point" && feature.params.value("type", "") == "centroid" && !feature.params.contains("occurrences")) {
      Json densities = replay::centroidDensities(feature.params, bodies_);
      changed = changed || densities != feature.params.value("densities", Json::object());
      feature.params["densities"] = std::move(densities);
    }
  }
  const bool measured = std::any_of(expressions_.begin(), expressions_.end(), [](const Expression& e) { return !e.measure.empty(); });
  if (!changed && !measured) {
    return;
  }
  // A mass measured associatively reads the densities: it is measured again as after a change of the part.
  built_.reset();
  const auto held = leaveLightweight();
  auto state = replay::run(features_, evaluated(), 0, current_);
  if (remeasure(state, true)) {
    state = replay::run(features_, evaluated(), 0, current_);
    remeasure(state, false);
  }
  bodies_ = std::move(state.bodies);
  adorn(bodies_);
  loadLibraryCopies();
  reference_ = replay::referenceOf(state, features_);
}

const Json* Document::findVisualMaterial(const std::string& name) const {
  for (const Json& record : visualMaterials_) {
    if (record["name"] == name) {
      return &record;
    }
  }
  return libraryVisualMaterial(name);
}

// The aspect a body shows, {material, source: "body" or "material"}, and the faces with their own,
// [{id, name, material}]; empty when it has neither.
Json Document::visualOf(const Body& body, std::uint32_t firstFace) const {
  return visualFrom(body.attributes, body.material, body.solid.faceNames(), firstFace);
}

Json Document::visualFrom(const Json& attributes, const std::string& material, const std::vector<std::string>& names, std::uint32_t firstFace) const {
  Json visual = Json::object();
  const Json* own = attributes.contains("visualMaterial") ? findVisualMaterial(attributes["visualMaterial"].get<std::string>()) : nullptr;
  const Json* physical = material.empty() ? nullptr : findMaterial(material);
  const Json* aspect = own != nullptr ? own : physical != nullptr ? libraryVisualMaterial(defaultVisualMaterial(*physical)) : nullptr;
  if (aspect != nullptr) {
    visual["material"] = *aspect;
    visual["source"] = own != nullptr ? "body" : "material";
  }
  const Json faces = attributes.value("faceVisualMaterials", Json::object());
  const Json shown = attributes.value("faceDisplay", Json::object());
  if (!faces.empty() || !shown.empty()) {
    Json list = Json::array();
    for (std::size_t index = 0; index < names.size(); ++index) {
      const auto found = faces.find(names[index]);
      const Json* record = found != faces.end() && found->is_string() ? findVisualMaterial(found->get<std::string>()) : nullptr;
      if (record != nullptr) {
        list.push_back({{"id", firstFace + index}, {"name", names[index]}, {"material", *record}});
        continue;
      }
      // A face's own visual material wins over its Edit Object Display colour, which is drawn as a
      // plain look: the transmission giving the translucency through the 0.75 the view takes of it.
      const auto own = shown.find(names[index]);
      if (own == shown.end() || !own->is_object()) {
        continue;
      }
      static const Json plain = Json::array({179.0 / 255.0, 200.0 / 255.0, 206.0 / 255.0});
      const Json colour = own->value("color", attributes.value("color", plain));
      const double transmission = std::min(1.0, own->value("translucency", attributes.value("translucency", 0.0)) / 100.0 / 0.75);
      list.push_back({{"id", firstFace + index},
                      {"name", names[index]},
                      {"material", {{"name", ""}, {"category", ""}, {"color", colour}, {"metalness", 0.0}, {"roughness", 0.5}, {"transmission", transmission}, {"ior", 1.5}, {"clearcoat", 0.0}, {"clearcoatRoughness", 0.1}}}});
    }
    if (!list.empty()) {
      visual["faces"] = std::move(list);
    }
  }
  return visual;
}

Json Document::looks() const {
  Json list = Json::array();
  const auto entry = [&](const Json& range, const Json& attributes, const std::string& material, const std::vector<std::string>& faces) {
    const auto first = range.at("firstFace").get<std::uint32_t>();
    Json shown = Json::object();
    for (const char* key : {"color", "translucency", "name", "visible"}) {
      if (attributes.contains(key)) {
        shown[key] = attributes[key];
      }
    }
    Json one = {{"firstFace", first}, {"faceCount", range.at("faceCount")}, {"attributes", std::move(shown)}};
    if (Json visual = visualFrom(attributes, material, faces, first); !visual.empty()) {
      one["visual"] = std::move(visual);
    }
    list.push_back(std::move(one));
  };
  if (lightweight_) {
    const std::string* text = currentFacets();
    const std::optional<facets::Read> read = text != nullptr ? facets::read(*text) : std::nullopt;
    if (read.has_value()) {
      const std::vector<std::string> all = expandedNames(read->names, true).value("faces", std::vector<std::string>{});
      for (const Json& range : read->names.value("bodies", Json::array())) {
        const auto first = range.at("firstFace").get<std::size_t>();
        const auto count = range.at("faceCount").get<std::size_t>();
        std::vector<std::string> own;
        for (std::size_t k = first - 1; k < first - 1 + count && k < all.size(); ++k) {
          own.push_back(all[k]);
        }
        const auto found = bodyAttributes_.find(range.value("name", ""));
        const Json attributes = found != bodyAttributes_.end() ? found->second : Json::object();
        entry(range, attributes, attributes.value("material", partMaterial_), own);
      }
    }
    // Without facets a lightweight part is drawn by its outline only: nothing is built for its looks.
    return list;
  }
  const std::vector<Body>& held = bodies();
  const Json ranges = rangesOf(held, false);
  for (std::size_t index = 0; index < held.size(); ++index) {
    entry(ranges[index], held[index].attributes, held[index].material, held[index].solid.faceNames());
  }
  return list;
}

void Document::assignVisualMaterial(const std::vector<std::string>& bodies, const std::vector<std::string>& faces, const std::string& material, const Json& given) {
  Json checked = given.is_object() ? checkedVisualMaterial(given) : Json();
  if (checked.is_object() && !material.empty() && checked["name"] != material) {
    throw std::invalid_argument("the visual material given is not the one assigned");
  }
  if (!material.empty() && checked.is_null() && findVisualMaterial(material) == nullptr) {
    throw std::invalid_argument("there is no visual material named " + material + " in the library or the part");
  }
  if (bodies.empty() && faces.empty() && checked.is_null()) {
    throw std::invalid_argument("select the bodies or faces to give a visual material to");
  }
  for (const std::string& body : bodies) {
    if (this->body(body) == nullptr) {
      throw std::invalid_argument("there is no body named " + body);
    }
  }
  std::vector<std::pair<std::string, std::string>> owned;
  for (const std::string& face : faces) {
    const auto owner = std::find_if(bodies_.begin(), bodies_.end(), [&](const Body& body) {
      const std::vector<std::string> names = body.solid.faceNames();
      return std::find(names.begin(), names.end(), face) != names.end();
    });
    if (owner == bodies_.end()) {
      throw std::invalid_argument("there is no face named " + face);
    }
    owned.emplace_back(owner->name, face);
  }
  Json before = snapshot();
  if (checked.is_object()) {
    const auto existing = std::find_if(visualMaterials_.begin(), visualMaterials_.end(), [&](const Json& record) { return record["name"] == checked["name"]; });
    if (existing != visualMaterials_.end()) {
      *existing = std::move(checked);
    } else {
      visualMaterials_.push_back(std::move(checked));
    }
  } else if (!material.empty()) {
    const bool kept = std::any_of(visualMaterials_.begin(), visualMaterials_.end(), [&](const Json& record) { return record["name"] == material; });
    if (!kept) {
      visualMaterials_.push_back(*libraryVisualMaterial(material));
    }
  }
  const auto store = [&](const std::string& body, Json merged) {
    if (merged.empty()) {
      bodyAttributes_.erase(body);
    } else {
      bodyAttributes_[body] = std::move(merged);
    }
  };
  for (const std::string& body : bodies) {
    Json merged = attributesOf(body);
    if (material.empty()) {
      merged.erase("visualMaterial");
    } else {
      merged["visualMaterial"] = material;
    }
    store(body, std::move(merged));
  }
  for (const auto& [body, face] : owned) {
    Json merged = attributesOf(body);
    Json map = merged.value("faceVisualMaterials", Json::object());
    if (material.empty()) {
      map.erase(face);
    } else {
      map[face] = material;
    }
    if (map.empty()) {
      merged.erase("faceVisualMaterials");
    } else {
      merged["faceVisualMaterials"] = std::move(map);
    }
    store(body, std::move(merged));
  }
  adorn(bodies_);
  record(std::move(before));
}

void Document::removeVisualMaterial(const std::string& name) {
  const auto found = std::find_if(visualMaterials_.begin(), visualMaterials_.end(), [&](const Json& record) { return record["name"] == name; });
  if (found == visualMaterials_.end()) {
    throw std::invalid_argument("the part has no visual material named " + name);
  }
  Json before = snapshot();
  visualMaterials_.erase(found);
  for (auto it = bodyAttributes_.begin(); it != bodyAttributes_.end();) {
    Json& attributes = it->second;
    if (attributes.value("visualMaterial", "") == name) {
      attributes.erase("visualMaterial");
    }
    if (attributes.contains("faceVisualMaterials")) {
      Json& map = attributes["faceVisualMaterials"];
      for (auto face = map.begin(); face != map.end();) {
        face = *face == name ? map.erase(face) : std::next(face);
      }
      if (map.empty()) {
        attributes.erase("faceVisualMaterials");
      }
    }
    it = attributes.empty() ? bodyAttributes_.erase(it) : std::next(it);
  }
  adorn(bodies_);
  record(std::move(before));
}

void Document::saveLocalMaterial(const Json& given, const std::string& previous) {
  exact();
  const bool loaded = std::any_of(localMaterials_.begin(), localMaterials_.end(), [&](const Json& record) {
    return !previous.empty() && record["name"] == previous && record.value("library", false);
  });
  // Its name says the library's values: changed, it would lie. A copy under another name is editable.
  if (loaded) {
    throw std::invalid_argument("the material " + previous + " is loaded from the library: library materials are copied, not edited");
  }
  Json checked = checkedMaterial(given);
  const std::string name = checked["name"].get<std::string>();
  if (inLibrary(name)) {
    throw std::invalid_argument("the library has a material named " + name + ": give the local one another name");
  }
  auto existing = localMaterials_.end();
  if (!previous.empty()) {
    existing = std::find_if(localMaterials_.begin(), localMaterials_.end(), [&](const Json& record) { return record["name"] == previous; });
    if (existing == localMaterials_.end()) {
      throw std::invalid_argument("the part has no local material named " + previous + ": library materials are copied, not edited");
    }
  }
  for (auto it = localMaterials_.begin(); it != localMaterials_.end(); ++it) {
    if (it != existing && sameName(*it, name)) {
      throw std::invalid_argument("the part already has a material named " + (*it)["name"].get<std::string>());
    }
  }
  if (existing != localMaterials_.end() && *existing == checked) {
    return;
  }
  Json before = snapshot();
  if (existing != localMaterials_.end()) {
    *existing = std::move(checked);
    if (name != previous) {
      for (auto* held : {&bodyAttributes_, &copiedMaterials_}) {
        for (auto& [body, attributes] : *held) {
          if (attributes.value("material", "") == previous) {
            attributes["material"] = name;
          }
        }
      }
      if (partMaterial_ == previous) {
        partMaterial_ = name;
      }
    }
  } else {
    localMaterials_.push_back(std::move(checked));
  }
  adorn(bodies_);
  followMaterials();
  record(std::move(before));
}

void Document::removeLocalMaterial(const std::string& name) {
  exact();
  auto found = std::find_if(localMaterials_.begin(), localMaterials_.end(), [&](const Json& record) { return record["name"] == name; });
  if (found == localMaterials_.end()) {
    throw std::invalid_argument("the part has no local material named " + name);
  }
  Json before = snapshot();
  const bool loaded = found->value("library", false);
  localMaterials_.erase(found);
  // In use, as Manage Materials deletes it after asking: the bodies there and the part default lose it,
  // so that a library copy is not loaded again for them.
  for (const Body& body : bodies_) {
    if (body.materialSource == "body" && body.material == name) {
      for (auto* held : {&bodyAttributes_, &copiedMaterials_}) {
        if (const auto it = held->find(body.name); it != held->end()) {
          it->second.erase("material");
        }
      }
    }
  }
  if (partMaterial_ == name) {
    partMaterial_.clear();
  }
  // What bodies no longer there kept of a material of the part's own goes with it: back, they take
  // the part default. A library material stays named: back, such a body is given its copy again.
  for (auto* held : {&bodyAttributes_, &copiedMaterials_}) {
    for (auto it = held->begin(); it != held->end();) {
      if (!loaded && it->second.value("material", "") == name) {
        it->second.erase("material");
      }
      it = it->second.empty() ? held->erase(it) : std::next(it);
    }
  }
  adorn(bodies_);
  followMaterials();
  record(std::move(before));
}

void Document::record(Json before) {
  previewCheckpoint_.reset();
  undo_.push_back(std::move(before));
  if (undo_.size() > maxUndo) {
    undo_.erase(undo_.begin());
    ++trimmed_;
  }
  if (!redoDropped_) {
    droppedRedo_ = std::move(redo_);
    redoDropped_ = true;
  }
  redo_.clear();
  prunePool();
}

void Document::adoptImage(Json& params) const {
  if (!params.is_object() || !params.contains("imageOf")) {
    return;
  }
  const Json of = params["imageOf"];
  params.erase("imageOf");
  if (params.contains("content")) {
    return;
  }
  const auto found = of.is_number_unsigned() ? std::ranges::find_if(features_, [&](const Feature& f) { return f.id == of.get<std::uint32_t>(); }) : features_.end();
  if (found == features_.end() || found->type != "rasterImage" || !found->params.contains("content")) {
    throw std::invalid_argument("imageOf names no raster image of the part");
  }
  params["content"] = found->params["content"];
}

std::string Document::poolKeyHeld(const Feature& feature, const std::string& content) const {
  std::string key = poolKey(contents_, content);
  if (feature.source) {
    sources_[key] = feature.source;
  }
  return key;
}

void Document::prunePool() {
  if (contents_.empty() && sources_.empty()) {
    return;
  }
  std::set<std::string> named;
  visitHistory([&](const Json& step) {
    const auto listed = step.find("features");
    if (listed == step.end()) {
      return;
    }
    // By reference: a copy of the list of each of a hundred steps takes a second in a long history.
    for (const Json& feature : *listed) {
      if (feature.contains(pooledContent)) {
        named.insert(feature[pooledContent].get<std::string>());
      }
      if (feature.contains(pooledShapes) && feature[pooledShapes].is_string()) {
        named.insert(feature[pooledShapes].get<std::string>());
      }
    }
  });
  for (const auto& held : facets_) {
    named.insert(held.second);
  }
  std::erase_if(contents_, [&](const auto& entry) { return !named.contains(entry.first); });
  std::erase_if(sources_, [&](const auto& entry) { return !named.contains(entry.first); });
}

std::string Document::freshIdentity() {
  static std::mt19937_64 generator{std::random_device{}()};
  constexpr std::string_view digits = "0123456789abcdef";
  std::string identity;
  for (int word = 0; word < 2; ++word) {
    std::uint64_t bits = generator();
    for (int digit = 0; digit < 16; ++digit, bits >>= 4U) {
      identity.push_back(digits[bits & 15U]);
    }
  }
  return identity;
}

void Document::setUnits(const std::string& units) { units_ = checkedUnits(Json(units)); }

void Document::setName(const std::string& name, bool undoable) {
  if (!undoable) {
    name_ = name;
    return;
  }
  Json before = snapshot();
  name_ = name;
  record(std::move(before));
}

void Document::setDrawing(Json drawing, bool undoable) {
  if (drawing == drawing_) {
    return;
  }
  Json before = snapshot();
  drawing_ = std::move(drawing);
  if (undoable) {
    record(std::move(before));
  }
}

void Document::setAssembly(Json assembly) {
  Json before = snapshot();
  assembly_ = std::move(assembly);
  record(std::move(before));
}

struct PartView::Impl {
  // Resolving a reference notes what it touched in the state.
  mutable replay::State state;
  Expressions expressions;
  kernel::Frame wcs;
  std::array<std::uint32_t, 3> counts{};
};

PartView::PartView(std::unique_ptr<Impl> impl) : impl_(std::move(impl)) {}
PartView::PartView(PartView&&) noexcept = default;
PartView::~PartView() = default;

const std::vector<Body>& PartView::bodies() const { return impl_->state.bodies; }
std::array<std::uint32_t, 3> PartView::counts() const { return impl_->counts; }

kernel::Pick PartView::pick(const Json& reference) const {
  if (!reference.is_object() || !reference.contains("type") || !reference["type"].is_string()) {
    throw std::invalid_argument("a reference to geometry is an object with a type");
  }
  if (reference["type"] == "sketch") {
    throw std::invalid_argument("a curve of a sketch cannot be referred to from outside its part");
  }
  return replay::pickOf(reference, impl_->state, impl_->expressions);
}

kernel::Pick PartView::pickSurface(const Json& reference) const {
  if (reference.is_object() && reference.value("type", "") == "face" && reference.contains("name")) {
    return replay::pickOf(reference, impl_->state, impl_->expressions, true);
  }
  return pick(reference);
}

Json PartView::persistent(Json reference) const {
  Json params = {{"entity", std::move(reference)}};
  replay::normalise("measure", params, {impl_->state.bodies, impl_->state.curves, impl_->wcs});
  return params["entity"];
}

kernel::Curve PartView::curve(const Json& reference) const {
  Feature scratch;
  replay::Context ctx{scratch, impl_->state, impl_->expressions};
  return ctx.wires(reference, "the curve").curve;
}

kernel::Frame PartView::plane(const Json& reference) const {
  Feature scratch;
  replay::Context ctx{scratch, impl_->state, impl_->expressions};
  return ctx.plane(reference, "the plane");
}

kernel::Axis PartView::axis(const Json& reference) const {
  Feature scratch;
  replay::Context ctx{scratch, impl_->state, impl_->expressions};
  return ctx.axis(reference, "the axis");
}

std::array<double, 3> PartView::point(const Json& reference) const {
  Feature scratch;
  replay::Context ctx{scratch, impl_->state, impl_->expressions};
  return ctx.point(reference, "the point");
}

std::optional<kernel::Frame> PartView::system(std::uint32_t feature) const {
  const auto found = impl_->state.systems.find(feature);
  return found != impl_->state.systems.end() ? std::optional(found->second) : std::nullopt;
}

std::string PartView::madeBy(std::uint32_t feature) const {
  const replay::State& state = impl_->state;
  return state.points.contains(feature)    ? "point"
         : state.curves.contains(feature)  ? "curve"
         : state.planes.contains(feature)  ? "plane"
         : state.axes.contains(feature)    ? "axis"
         : state.systems.contains(feature) ? "system"
                                           : "";
}

std::shared_ptr<const PartView> Document::replayedView(std::uint32_t beforeFeature) const {
  exact();
  std::vector<Feature> features = features_;
  auto impl = std::make_unique<PartView::Impl>();
  impl->expressions = evaluated();
  impl->wcs = wcs_;
  impl->state = replay::run(features, impl->expressions, beforeFeature, beforeFeature == 0 ? current_ : 0);
  impl->state.features = nullptr;
  adorn(impl->state.bodies);
  for (const Body& body : impl->state.bodies) {
    const Extent extent = extentOf(body.solid);
    impl->counts[0] += extent.faces;
    impl->counts[1] += extent.edges;
    impl->counts[2] += extent.vertices;
  }
  return std::shared_ptr<const PartView>(new PartView(std::move(impl)));
}

void Document::settle(const std::map<std::uint32_t, Json>& params) {
  exact();
  for (const auto& [id, given] : params) {
    features_[indexOf(id)].params = given;
  }
  built_.reset();
  const auto held = leaveLightweight();
  auto state = replay::run(features_, evaluated(), 0, current_);
  bodies_ = std::move(state.bodies);
  adorn(bodies_);
  loadLibraryCopies();
  reference_ = replay::referenceOf(state, features_);
}

void Document::revertTo(std::size_t steps) {
  if (this->steps() <= steps) {
    return;
  }
  // The snapshot taken at that count, unless the cap of undo has dropped it since: then the oldest one left.
  const std::size_t kept = steps > trimmed_ ? steps - trimmed_ : 0;
  const Json target = undo_[kept];
  undo_.resize(kept);
  restore(target);
  prunePool();
}

void Document::beginRequest() {
  if (redoDropped_) {
    droppedRedo_.clear();
    redoDropped_ = false;
  }
}

void Document::giveBackRedo() {
  if (redoDropped_) {
    redo_ = std::move(droppedRedo_);
    droppedRedo_.clear();
    redoDropped_ = false;
  }
}

void Document::joinSteps(std::size_t since) {
  if (steps() > since + 1) {
    const std::size_t kept = since + 1 > trimmed_ ? since + 1 - trimmed_ : 1;
    undo_.erase(undo_.begin() + static_cast<std::ptrdiff_t>(std::min(kept, undo_.size())), undo_.end());
    prunePool();
  }
}

std::shared_ptr<const PartView> Document::view() const {
  exact();
  auto impl = std::make_unique<PartView::Impl>();
  impl->expressions = evaluated();
  impl->wcs = wcs_;
  for (const Body& body : bodies_) {
    impl->state.bodies.push_back({body.name, body.feature, body.solid.copy(), body.threads, body.attributes, body.drills, body.material, body.materialSource, body.density, body.densitySource});
    const Extent extent = extentOf(body.solid);
    impl->counts[0] += extent.faces;
    impl->counts[1] += extent.edges;
    impl->counts[2] += extent.vertices;
  }
  impl->state.points = reference_.points;
  impl->state.curves = reference_.curves;
  impl->state.planes = reference_.planes;
  impl->state.axes = reference_.axes;
  impl->state.systems = reference_.systems;
  return std::shared_ptr<const PartView>(new PartView(std::move(impl)));
}

std::shared_ptr<const PartView> Document::outline() const {
  if (!lightweight_) {
    return view();
  }
  if (outline_ != nullptr) {
    return outline_;
  }
  const std::string* text = currentFacets();
  const std::optional<facets::Read> read = text != nullptr ? facets::read(*text) : std::nullopt;
  if (!read.has_value()) {
    // Facets that cannot be read any more cannot stand for the part: it is built.
    return view();
  }
  auto impl = std::make_unique<PartView::Impl>();
  impl->expressions = evaluated();
  impl->wcs = wcs_;
  for (const Json& body : read->names.value("bodies", Json::array())) {
    Body named{body.value("name", ""), body.value("feature", 0U), kernel::Solid::none()};
    if (const auto found = bodyAttributes_.find(named.name); found != bodyAttributes_.end()) {
      named.attributes = found->second;
    }
    impl->state.bodies.push_back(std::move(named));
  }
  const auto counted = namedCounts(read->names);
  impl->counts = {counted[0], counted[1], counted[2]};
  auto& self = const_cast<Document&>(*this);
  self.outline_ = std::shared_ptr<const PartView>(new PartView(std::move(impl)));
  return outline_;
}

void Document::rename(std::uint32_t featureId, const std::string& name) {
  const auto index = indexOf(featureId);
  Json before = snapshot();
  features_[index].name = name;
  record(std::move(before));
}

// The members of a group exist, are listed once, and are in no other group; a group it holds does not hold it.
void Document::checkGroup(const std::vector<std::uint32_t>& features, const std::vector<std::uint32_t>& groups, std::uint32_t groupId, std::uint32_t parent) const {
  if (features.empty() && groups.empty()) {
    throw std::invalid_argument("a group holds one feature or group at least");
  }
  std::set<std::uint32_t> seen;
  for (const std::uint32_t feature : features) {
    indexOf(feature);
    if (!seen.insert(feature).second) {
      throw std::invalid_argument("feature " + std::to_string(feature) + " is listed twice in the group");
    }
    for (const FeatureGroup& other : groups_) {
      if (other.id != groupId && other.id != parent && std::find(other.features.begin(), other.features.end(), feature) != other.features.end()) {
        throw std::invalid_argument("feature " + std::to_string(feature) + " is already in the group " + other.name);
      }
    }
  }
  const auto find = [&](std::uint32_t id) { return std::find_if(groups_.begin(), groups_.end(), [&](const FeatureGroup& group) { return group.id == id; }); };
  seen.clear();
  for (const std::uint32_t sub : groups) {
    const auto found = find(sub);
    if (found == groups_.end()) {
      throw std::invalid_argument("there is no group " + std::to_string(sub));
    }
    if (sub == groupId) {
      throw std::invalid_argument("the group " + found->name + " cannot hold itself");
    }
    if (!seen.insert(sub).second) {
      throw std::invalid_argument("the group " + found->name + " is listed twice in the group");
    }
    for (const FeatureGroup& other : groups_) {
      if (other.id != groupId && other.id != parent && std::find(other.groups.begin(), other.groups.end(), sub) != other.groups.end()) {
        throw std::invalid_argument("the group " + found->name + " is already in the group " + other.name);
      }
    }
    const std::uint32_t holder = groupId != 0 ? groupId : parent;
    std::vector<std::uint32_t> below = {sub};
    while (holder != 0 && !below.empty()) {
      const std::uint32_t next = below.back();
      below.pop_back();
      if (next == holder) {
        throw std::invalid_argument("the group " + found->name + " holds the group " + find(holder)->name + ": it cannot go inside it");
      }
      if (const auto deeper = find(next); deeper != groups_.end()) {
        below.insert(below.end(), deeper->groups.begin(), deeper->groups.end());
      }
    }
  }
}

void Document::dropEmptyGroups() {
  for (bool dropped = true; dropped;) {
    dropped = false;
    for (auto group = groups_.begin(); group != groups_.end(); ++group) {
      if (group->features.empty() && group->groups.empty()) {
        const std::uint32_t id = group->id;
        groups_.erase(group);
        for (FeatureGroup& other : groups_) {
          std::erase(other.groups, id);
        }
        dropped = true;
        break;
      }
    }
  }
}

std::uint32_t Document::addGroup(const std::string& name, const std::vector<std::uint32_t>& features, const std::vector<std::uint32_t>& groups,
                                 std::uint32_t parent) {
  if (name.empty()) {
    throw std::invalid_argument("a group has a name");
  }
  if (parent != 0 && std::none_of(groups_.begin(), groups_.end(), [&](const FeatureGroup& group) { return group.id == parent; })) {
    throw std::invalid_argument("there is no group " + std::to_string(parent) + " to make the group in");
  }
  checkGroup(features, groups, 0, parent);
  Json before = snapshot();
  for (FeatureGroup& group : groups_) {
    if (group.id == parent) {
      std::erase_if(group.features, [&](std::uint32_t id) { return std::find(features.begin(), features.end(), id) != features.end(); });
      std::erase_if(group.groups, [&](std::uint32_t id) { return std::find(groups.begin(), groups.end(), id) != groups.end(); });
      group.groups.push_back(nextGroup_);
    }
  }
  groups_.push_back({nextGroup_, name, features, groups});
  record(std::move(before));
  return nextGroup_++;
}

void Document::updateGroup(std::uint32_t groupId, const std::optional<std::string>& name,
                           const std::optional<std::vector<std::uint32_t>>& features, const std::optional<std::vector<std::uint32_t>>& groups) {
  const auto found = std::find_if(groups_.begin(), groups_.end(), [&](const FeatureGroup& group) { return group.id == groupId; });
  if (found == groups_.end()) {
    throw std::invalid_argument("there is no group " + std::to_string(groupId));
  }
  if (name && name->empty()) {
    throw std::invalid_argument("a group has a name");
  }
  if (features || groups) {
    checkGroup(features ? *features : found->features, groups ? *groups : found->groups, groupId);
  }
  Json before = snapshot();
  if (name) {
    found->name = *name;
  }
  if (features) {
    found->features = *features;
  }
  if (groups) {
    found->groups = *groups;
  }
  record(std::move(before));
}

void Document::removeGroup(std::uint32_t groupId) {
  const auto found = std::find_if(groups_.begin(), groups_.end(), [&](const FeatureGroup& group) { return group.id == groupId; });
  if (found == groups_.end()) {
    throw std::invalid_argument("there is no group " + std::to_string(groupId));
  }
  Json before = snapshot();
  const FeatureGroup gone = *found;
  groups_.erase(found);
  for (FeatureGroup& parent : groups_) {
    if (const auto at = std::find(parent.groups.begin(), parent.groups.end(), groupId); at != parent.groups.end()) {
      parent.groups.erase(at);
      parent.features.insert(parent.features.end(), gone.features.begin(), gone.features.end());
      parent.groups.insert(parent.groups.end(), gone.groups.begin(), gone.groups.end());
      break;
    }
  }
  record(std::move(before));
}

// A layer attribute built in C++ from an `int` is a signed JSON number: `is_number_unsigned` would miss it.
std::uint32_t Document::layerOfBody(const Body& body) const {
  if (body.attributes.contains("layer") && body.attributes["layer"].is_number_integer()) {
    return body.attributes["layer"].get<std::uint32_t>();
  }
  const auto found = std::find_if(features_.begin(), features_.end(), [&](const Feature& feature) { return feature.id == body.feature; });
  if (found == features_.end()) {
    return 1;
  }
  // A piece cut off a body stays with the body it was cut from, as its other attributes do.
  if (const std::string parent = cutFrom(*found, body.name); !parent.empty()) {
    const auto source = std::find_if(bodies_.begin(), bodies_.end(), [&](const Body& other) { return other.name == parent; });
    if (source != bodies_.end()) {
      return layerOfBody(*source);
    }
  }
  return found->layer;
}

Json Document::layersToJson() const {
  Json statuses = Json::object();
  for (const auto& [layer, status] : layerStatuses_) {
    statuses[std::to_string(layer)] = status;
  }
  return {{"work", workLayer_},
          {"statuses", std::move(statuses)},
          {"defaults",
           {{"enabled", layerDefaults_.enabled},
            {"solid", layerDefaults_.solid},
            {"sketch", layerDefaults_.sketch},
            {"curve", layerDefaults_.curve},
            {"datum", layerDefaults_.datum}}}};
}

// A part saved before layers has everything on layer 1, the work layer, and no defaults by kind.
void Document::layersFromJson(const Json& layers) {
  workLayer_ = 1;
  layerStatuses_.clear();
  layerDefaults_ = LayerDefaults{};
  if (!layers.is_object()) {
    layerDefaults_.enabled = false;
    return;
  }
  workLayer_ = checkedLayer(layers.value("work", Json(1)));
  const Json statuses = layers.value("statuses", Json::object());
  for (const auto& [key, status] : statuses.items()) {
    // `std::stoul` would read "5x" as 5 and answer "stoul" to "x".
    if (key.empty() || key.size() > 3 || !std::all_of(key.begin(), key.end(), [](char c) { return c >= '0' && c <= '9'; })) {
      throw std::invalid_argument("a layer is a whole number from 1 to 256");
    }
    const std::uint32_t layer = checkedLayer(Json(std::stoul(key)));
    if (layer != workLayer_ && status.get<std::string>() != "selectable") {
      layerStatuses_[layer] = checkedStatus(status.get<std::string>());
    }
  }
  const Json defaults = layers.value("defaults", Json::object());
  layerDefaults_.enabled = defaults.value("enabled", false);
  layerDefaults_.solid = checkedLayer(defaults.value("solid", Json(layerDefaults_.solid)));
  layerDefaults_.sketch = checkedLayer(defaults.value("sketch", Json(layerDefaults_.sketch)));
  layerDefaults_.curve = checkedLayer(defaults.value("curve", Json(layerDefaults_.curve)));
  layerDefaults_.datum = checkedLayer(defaults.value("datum", Json(layerDefaults_.datum)));
}

std::uint32_t Document::layerFor(const std::string& type, const Json& params) const {
  if (!layerDefaults_.enabled) {
    return workLayer_;
  }
  // A link makes what it copies, so it goes where that goes. A linked sketch is curves, not a sketch.
  if (type == "waveLink") {
    const std::string kind = params.is_object() ? params.value("kind", "body") : "body";
    if (kind == "curve" || kind == "sketch" || kind == "point") {
      return layerDefaults_.curve;
    }
    return kind == "datum" ? layerDefaults_.datum : layerDefaults_.solid;
  }
  static const std::set<std::string> curves = {"point",          "line",         "arc",          "circle",       "rectangle",
                                               "polygon",        "helix",        "spline",       "projectCurve", "intersectionCurve",
                                               "offsetCurve",    "extractCurve", "compositeCurve", "bridgeCurve"};
  if (type == "sketch" || type == "text") {
    return layerDefaults_.sketch;
  }
  if (type == "datumPlane" || type == "datumAxis" || type == "datumCsys") {
    return layerDefaults_.datum;
  }
  return curves.contains(type) ? layerDefaults_.curve : layerDefaults_.solid;
}

std::string Document::layerStatus(std::uint32_t layer) const {
  checkedLayer(Json(layer));
  if (layer == workLayer_) {
    return "work";
  }
  const auto found = layerStatuses_.find(layer);
  return found == layerStatuses_.end() ? "selectable" : found->second;
}

// The layer that was the work layer becomes selectable.
void Document::setWorkLayer(std::uint32_t layer) {
  checkedLayer(Json(layer));
  if (layer == workLayer_) {
    return;
  }
  Json before = snapshot();
  workLayer_ = layer;
  layerStatuses_.erase(layer);
  record(std::move(before));
}

void Document::setLayerStatus(const std::vector<std::uint32_t>& layers, const std::string& status) {
  checkedStatus(status);
  if (layers.empty()) {
    throw std::invalid_argument("no layer is given");
  }
  for (const std::uint32_t layer : layers) {
    checkedLayer(Json(layer));
    if (layer == workLayer_ && status != "selectable") {
      throw std::invalid_argument("layer " + std::to_string(layer) + " is the work layer: make another layer the work layer first");
    }
  }
  const bool changes = std::any_of(layers.begin(), layers.end(), [&](std::uint32_t layer) { return layerStatus(layer) != status && !(layer == workLayer_); });
  if (!changes) {
    return;
  }
  Json before = snapshot();
  for (const std::uint32_t layer : layers) {
    if (status == "selectable") {
      layerStatuses_.erase(layer);
    } else {
      layerStatuses_[layer] = status;
    }
  }
  record(std::move(before));
}

void Document::moveToLayer(std::uint32_t layer, const std::vector<std::uint32_t>& features, const std::vector<std::string>& bodies) {
  exact();
  checkedLayer(Json(layer));
  if (features.empty() && bodies.empty()) {
    throw std::invalid_argument("nothing is given to move to layer " + std::to_string(layer));
  }
  std::vector<std::size_t> indices;
  indices.reserve(features.size());
  for (const std::uint32_t feature : features) {
    indices.push_back(indexOf(feature));
  }
  for (const std::string& body : bodies) {
    if (this->body(body) == nullptr) {
      throw std::invalid_argument("there is no body named " + body);
    }
  }
  Json before = snapshot();
  for (const std::size_t index : indices) {
    features_[index].layer = layer;
  }
  for (const std::string& body : bodies) {
    Json merged = attributesOf(body);
    merged["layer"] = layer;
    bodyAttributes_[body] = std::move(merged);
  }
  adorn(bodies_);
  record(std::move(before));
}

void Document::setLayerDefaults(const LayerDefaults& defaults) {
  for (const std::uint32_t layer : {defaults.solid, defaults.sketch, defaults.curve, defaults.datum}) {
    checkedLayer(Json(layer));
  }
  if (defaults == layerDefaults_) {
    return;
  }
  Json before = snapshot();
  layerDefaults_ = defaults;
  record(std::move(before));
}

void Document::setBodyAttributes(const std::string& body, const Json& attributes) {
  exact();
  if (this->body(body) == nullptr) {
    throw std::invalid_argument("there is no body named " + body);
  }
  if (!attributes.is_object()) {
    throw std::invalid_argument("the attributes of a body are an object");
  }
  Json merged = attributesOf(body);
  for (const auto& [key, value] : attributes.items()) {
    if (value.is_null()) {
      merged.erase(key);
      continue;
    }
    if (key == "color") {
      const bool triple = value.is_array() && value.size() == 3 && std::all_of(value.begin(), value.end(), [](const Json& part) {
        return part.is_number() && part.get<double>() >= 0.0 && part.get<double>() <= 1.0;
      });
      if (!triple) {
        throw std::invalid_argument("a color is three numbers from 0 to 1: red, green, blue");
      }
    } else if (key == "translucency") {
      if (!value.is_number() || value.get<double>() < 0.0 || value.get<double>() > 100.0) {
        throw std::invalid_argument("a translucency is a number from 0 to 100");
      }
    } else if (key == "visible") {
      if (!value.is_boolean()) {
        throw std::invalid_argument("visible is true or false");
      }
    } else if (key == "layer") {
      if (!value.is_number_integer() || value.get<std::int64_t>() < 1 || value.get<std::int64_t>() > 256) {
        throw std::invalid_argument("a layer is a whole number from 1 to 256");
      }
    } else if (key == "font" || key == "width") {
      checkDisplaySetting(key, value);
    } else if (key == "faceDisplay" || key == "edgeDisplay") {
      if (!value.is_object()) {
        throw std::invalid_argument("the " + key + " of a body is an object by name");
      }
    } else if (key == "material" || key == "name") {
      if (!value.is_string()) {
        throw std::invalid_argument("the " + key + " of a body is a text");
      }
    } else if (key == "density") {
      if (!value.is_number() || !(value.get<double>() > 0.0)) {
        throw std::invalid_argument("a density is a strictly positive number");
      }
    } else {
      throw std::invalid_argument("unknown attribute of a body: " + key);
    }
    merged[key] = value;
  }
  Json before = snapshot();
  if (merged.empty()) {
    bodyAttributes_.erase(body);
  } else {
    bodyAttributes_[body] = std::move(merged);
  }
  adorn(bodies_);
  loadLibraryCopies();
  record(std::move(before));
}

// Replays after a change and either keeps it, recording how to undo it, or
// puts the document back and throws if the changed feature cannot be applied.
void Document::commit(Json before, std::uint32_t changedFeature, const std::set<std::uint32_t>& readers) {
  const Json previous = changedFeature != 0 ? features_[indexOf(changedFeature)].info.value("bodies", Json::array()) : Json::array();
  // What the replay replaces, put back when the change is refused or interrupted: replaying `before` again would take
  // as long again. Moved out: bodies are not copied, and nothing reads them until the replay gives the new ones.
  const bool wasLightweight = lightweight_;
  Built built{std::move(bodies_), std::move(reference_), {}};
  bodies_.clear();
  reference_ = Reference{};
  for (const Feature& feature : features_) {
    built.outcomes.emplace(feature.id, std::pair{feature.error, feature.info});
  }
  const auto held = leaveLightweight();
  const auto backToBefore = [&] {
    const kernel::interruption::Suspended suspended;
    if (wasLightweight) {
      restore(before, true);
    } else {
      putBack(before, std::move(built));
    }
  };
  replay::State state;
  std::shared_ptr<PreviewCheckpoint> reached;
  try {
    const kernel::interruption::Armed armed;
    state = replayToEnd(features_, evaluated(), &reached);
  } catch (...) {
    backToBefore();
    throw;
  }
  if (changedFeature != 0) {
    const Feature& changed = features_[indexOf(changedFeature)];
    if (unusable(changed)) {
      const std::string error = changed.error;
      backToBefore();
      throw std::runtime_error(error);
    }
    seedCopiedMaterials(changed, previous);
  }
  for (const std::uint32_t reader : readers) {
    if (const Feature& feature = features_[indexOf(reader)]; unusable(feature)) {
      const std::string error = titleOf(feature) + " reads it and would fail: " + feature.error;
      backToBefore();
      throw std::runtime_error(error);
    }
  }
  // Measured on the part as it ends, as a measurement placed after the last feature; a feature that reads
  // the value is replayed once with it, not until it settles, so that a value that reads itself cannot loop.
  const std::map<std::string, std::string> measureErrors = measureErrors_;
  if (remeasure(state, true)) {
    try {
      const kernel::interruption::Armed armed;
      state = replayToEnd(features_, evaluated(), &reached);
    } catch (...) {
      measureErrors_ = measureErrors;
      backToBefore();
      throw;
    }
    if (changedFeature != 0 && unusable(features_[indexOf(changedFeature)])) {
      const std::string error = features_[indexOf(changedFeature)].error;
      measureErrors_ = measureErrors;
      backToBefore();
      throw std::runtime_error(error);
    }
    remeasure(state, false);
  }
  bodies_ = std::move(state.bodies);
  adorn(bodies_);
  loadLibraryCopies();
  reference_ = replay::referenceOf(state, features_);
  record(std::move(before));
  built_ = std::move(reached);
}

std::uint32_t Document::add(const std::string& type, Json params) {
  std::vector<Json> one;
  one.push_back(std::move(params));
  return add(type, std::move(one), {}).front();
}

std::vector<std::uint32_t> Document::add(const std::string& type, std::vector<Json> given, const std::vector<std::string>& names,
                                         bool suppressed) {
  exact();
  if (given.empty()) {
    throw std::invalid_argument("no feature to add");
  }
  for (Json& params : given) {
    refuseInterpart(params);
    if (isSketch(type)) {
      checkSketchNames(0, params);
    }
    if (type == "rasterImage") {
      adoptImage(params);
    }
    replay::normalise(type, params, {bodies_, reference_.curves, wcs_});
    replay::keyPoints(type, params, nullptr, features_);
    nameParameters(0, type, params, Json::object());
    refuseSharedSketch(features_, Feature{0, type, params});
  }
  Json before = snapshot();
  const std::uint32_t first = nextFeature_;
  std::vector<std::uint32_t> ids;
  for (std::size_t k = 0; k < given.size(); ++k) {
    const auto id = nextFeature_++;
    ids.push_back(id);
    Feature feature{id, type, std::move(given[k]), suppressed, {}, Json::object()};
    feature.layer = layerFor(type, feature.params);
    if (k < names.size()) {
      feature.name = names[k];
    }
    if (current_ != 0) {
      features_.insert(features_.begin() + static_cast<std::ptrdiff_t>(indexOf(current_)) + 1, std::move(feature));
      current_ = id;
    } else {
      // A flat solid or flat pattern not fixed at its timestamp stays last, so that it shows the part as it is.
      const auto flat = [](const Feature& one) { return one.type == "sheetFlatSolid" || one.type == "sheetFlatPattern"; };
      const auto trailing = [&](const Feature& one) { return flat(one) && !one.params.value("fixed", false); };
      auto at = features_.end();
      while (!flat(feature) && at != features_.begin() && trailing(*std::prev(at))) {
        --at;
      }
      features_.insert(at, std::move(feature));
    }
  }
  commit(std::move(before), first, std::set<std::uint32_t>(ids.begin() + 1, ids.end()));
  return ids;
}

void Document::update(std::uint32_t featureId, Json params) { change(featureId, std::move(params), {}); }

void Document::change(std::uint32_t featureId, Json params, const std::set<std::uint32_t>& readers) {
  exact();
  const auto index = indexOf(featureId);
  refuseInterpart(params);
  if (isSketch(features_[index].type)) {
    checkSketchNames(featureId, params);
  }
  normaliseBefore(featureId, params);
  nameParameters(featureId, features_[index].type, params, features_[index].params);
  refuseSharedSketch(features_, Feature{featureId, features_[index].type, params});
  // `doc.state` leaves the file out of the params a page sends back.
  adoptImage(params);
  if (poolsContent(features_[index].type) && params.is_object() && !params.contains("content") && features_[index].params.contains("content")) {
    params["content"] = features_[index].params["content"];
  }
  Json before = snapshot();
  features_[index].params = std::move(params);
  commit(std::move(before), featureId, readers);
}

// A name given is refused unless it is valid and free; a name the feature had is kept while it is free, moved
// with the item of a list it belongs to; any other parameter takes the next number of the part's counter.
void Document::nameParameters(std::uint32_t featureId, const std::string& type, Json& params, const Json& previous) {
  const auto namesIn = [](const Json& holder) {
    return holder.is_object() && holder.contains("expressionNames") && holder["expressionNames"].is_object() ? holder["expressionNames"] : Json();
  };
  const Json given = namesIn(params);
  const Json had = namesIn(previous);
  if (isSketch(type) && params.is_object()) {
    params.erase("expressionNames");
  }
  if (isSketch(type) || !params.is_object() || (given.is_null() && had.is_null())) {
    return;
  }
  std::vector<std::string> paths;
  replay::forEachParameter(params, [&](const std::string& path, const Json&) { paths.push_back(path); });
  std::vector<Expression> taken = expressions();
  std::erase_if(taken, [&](const Expression& e) { return featureId != 0 && e.owner == featureId; });
  // A page sends back the names it was given: only a name that differs from the one the feature had there is a choice.
  std::map<std::string, std::string> chosen;
  if (!given.is_null()) {
    for (const auto& [path, name] : given.items()) {
      if (!name.is_string()) {
        throw std::invalid_argument("expressionNames: the name of " + path + " is not a string");
      }
      if ((had.is_null() || !had.contains(path) || had[path] != name) && std::find(paths.begin(), paths.end(), path) != paths.end()) {
        const auto text = name.get<std::string>();
        checkName(text);
        if (nameTaken(taken, text)) {
          throw std::invalid_argument("an expression named " + text + " already exists");
        }
        if (std::any_of(chosen.begin(), chosen.end(), [&](const auto& other) { return sameViewName(other.second, text); })) {
          throw std::invalid_argument("two values of the feature are named " + text);
        }
        chosen[path] = text;
      }
    }
  }
  const Json kept = had.is_null() ? Json::object() : movedNames(had, params, previous);
  for (const auto& entry : chosen) {
    taken.push_back({entry.second, "0"});
  }
  Json names = Json::object();
  for (const std::string& path : paths) {
    std::string name;
    if (const auto found = chosen.find(path); found != chosen.end()) {
      name = found->second;
    } else {
      const auto held = kept.find(path);
      name = held != kept.end() && held->is_string() ? held->get<std::string>() : "";
      while (!Expressions::validName(name) || nameTaken(taken, name)) {
        name = "p" + std::to_string(nextParameter_++);
      }
      taken.push_back({name, "0"});
    }
    names[path] = name;
  }
  params.erase("expressionNames");
  if (!names.empty()) {
    params["expressionNames"] = names;
  }
  // A name that goes is refused while anything else reads it.
  if (had.is_null()) {
    return;
  }
  std::set<std::string> going;
  for (const Json& name : had) {
    if (name.is_string() && std::none_of(names.begin(), names.end(), [&](const Json& now) { return now == name; })) {
      going.insert(name.get<std::string>());
    }
  }
  for (const std::string& name : going) {
    std::string users = readersOf(name, featureId);
    Json own = params;
    bool reads = false;
    replay::forEachFormula(own, [&](std::string& formula) {
      const auto used = namesRead(formula);
      reads = reads || std::find(used.begin(), used.end(), name) != used.end();
    });
    if (reads) {
      users += users.empty() ? "this feature" : ", this feature";
    }
    if (!users.empty()) {
      std::string message = "expression " + name + " is used by ";
      message += users;
      message += ": the value it names cannot go";
      throw std::runtime_error(message);
    }
  }
}

std::string Document::readersOf(const std::string& name, std::uint32_t exceptFeature) const {
  std::string users;
  for (const std::string& user : expressionsUsing(expressions_, name)) {
    users += (users.empty() ? "" : ", ") + ("expression " + user);
  }
  for (const std::uint32_t user : featuresUsing(features_, name)) {
    if (user != exceptFeature) {
      users += (users.empty() ? "" : ", ") + titleOf(features_[indexOf(user)]);
    }
  }
  return users;
}

void Document::remove(std::uint32_t featureId) {
  exact();
  if (featureId == 0) {
    if (!absoluteCsys_) {
      throw std::invalid_argument("DCS (0) is deleted already");
    }
    Json before = snapshot();
    absoluteCsys_ = false;
    csysDisplays_.erase(0);
    objectDisplays_.erase(0);
    featureVisibility_.erase(0);
    commit(std::move(before), 0);
    return;
  }
  indexOf(featureId);
  // Its internal sketches go with it.
  std::set<std::uint32_t> going{featureId};
  for (const std::uint32_t sketch : ownedSketches(features_, featureId)) {
    going.insert(sketch);
  }
  // The expressions of a feature go with it: refused while anything else uses one.
  {
    std::vector<Expression> others = expressions();
    // Those of features are reported as their features.
    std::erase_if(others, [](const Expression& e) { return e.owner != 0; });
    for (const std::uint32_t id : going) {
      const Feature& gone = features_[indexOf(id)];
      for (const std::string& name : ownNames(gone)) {
        std::string users;
        for (const std::string& user : expressionsUsing(others, name)) {
          users += (users.empty() ? "" : ", ") + ("expression " + user);
        }
        for (const std::uint32_t user : featuresUsing(features_, name)) {
          if (!going.contains(user)) {
            users += (users.empty() ? "" : ", ") + titleOf(features_[indexOf(user)]);
          }
        }
        if (!users.empty()) {
          std::string message = titleOf(gone);
          message.append(" cannot be deleted: its expression ").append(name).append(" is used by ").append(users);
          throw std::runtime_error(message);
        }
      }
    }
  }
  Json before = snapshot();
  if (going.contains(current_)) {
    const auto at = std::find_if(features_.begin(), features_.end(), [&](const Feature& f) { return f.id == current_; });
    auto kept = std::find_if(std::make_reverse_iterator(at), features_.rend(), [&](const Feature& f) { return !going.contains(f.id); });
    current_ = kept != features_.rend() ? kept->id : 0;
  }
  std::erase_if(features_, [&](const Feature& f) { return going.contains(f.id); });
  for (const std::uint32_t id : going) {
    for (FeatureGroup& group : groups_) {
      std::erase(group.features, id);
    }
    csysDisplays_.erase(id);
    objectDisplays_.erase(id);
    featureVisibility_.erase(id);
  }
  dropEmptyGroups();
  commit(std::move(before), 0);
}

void Document::setSuppressed(std::uint32_t featureId, bool suppressed) {
  exact();
  const auto index = indexOf(featureId);
  Json before = snapshot();
  features_[index].suppressed = suppressed;
  // Its internal sketches follow it.
  for (const std::uint32_t sketch : ownedSketches(features_, featureId)) {
    features_[indexOf(sketch)].suppressed = suppressed;
  }
  commit(std::move(before), 0);
}

void Document::reorder(std::uint32_t featureId, std::uint32_t otherId, bool after) {
  exact();
  const auto from = indexOf(featureId);
  indexOf(otherId);
  if (featureId == otherId) {
    throw std::invalid_argument("a feature cannot be placed relative to itself");
  }
  std::vector<Feature> order = features_;
  Feature moved = std::move(order[from]);
  order.erase(order.begin() + static_cast<std::ptrdiff_t>(from));
  const auto other = std::find_if(order.begin(), order.end(), [&](const Feature& feature) { return feature.id == otherId; });
  const auto to = static_cast<std::size_t>(other - order.begin()) + (after ? 1 : 0);
  order.insert(order.begin() + static_cast<std::ptrdiff_t>(to), std::move(moved));
  if (to == from) {
    throw std::invalid_argument("the feature is already there");
  }

  // A feature may only refer to what exists when it is built.
  const replay::NameOwners owners = replay::nameOwners(order);
  const auto needs = replay::dependencies(order[to], owners);
  for (std::size_t k = to + 1; k < order.size(); ++k) {
    if (needs.contains(order[k].id)) {
      throw std::runtime_error(titleOf(order[to]) + " uses " + titleOf(order[k]) + " and cannot be placed before it");
    }
  }
  for (std::size_t k = 0; k < to; ++k) {
    if (replay::dependencies(order[k], owners).contains(featureId)) {
      throw std::runtime_error(titleOf(order[k]) + " uses " + titleOf(order[to]) + ", which cannot be placed after it");
    }
  }
  Json before = snapshot();
  features_ = std::move(order);
  commit(std::move(before), featureId);
}

void Document::makeCurrent(std::uint32_t featureId) {
  exact();
  std::uint32_t target = featureId;
  if (target != 0 && indexOf(target) + 1 == features_.size()) {
    target = 0;
  }
  if (target == current_) {
    return;
  }
  Json before = snapshot();
  current_ = target;
  commit(std::move(before), 0);
}

std::vector<std::uint32_t> Document::dependents(std::uint32_t featureId) const {
  std::set<std::uint32_t> reached{featureId};
  std::vector<std::uint32_t> ordered;
  // A feature whose formula uses an expression of a feature reached depends on it too.
  std::set<std::string> names = featureId == 0 ? std::set<std::string>{} : ownNames(features_[indexOf(featureId)]);
  // Features only refer to earlier ones, but a formula may read the expression of a later feature:
  // passes in order go on until one reaches nothing more.
  const replay::NameOwners owners = replay::nameOwners(features_);
  for (bool grew = true; grew;) {
    grew = false;
    for (const Feature& feature : features_) {
      if (reached.contains(feature.id)) {
        continue;
      }
      const auto needs = replay::dependencies(feature, owners);
      bool uses = std::any_of(needs.begin(), needs.end(), [&](std::uint32_t id) { return reached.contains(id); });
      if (!uses) {
        Json params = feature.params;
        replay::forEachFormula(params, [&](std::string& formula) {
          for (const std::string& name : namesRead(formula)) {
            uses = uses || names.contains(name);
          }
        });
      }
      if (uses) {
        reached.insert(feature.id);
        ordered.push_back(feature.id);
        names.merge(ownNames(feature));
        grew = true;
      }
    }
  }
  return ordered;
}

// Replaces the table if the expression changed has a value in it, and replays.
void Document::changeExpressions(std::vector<Expression> table, const std::string& changed, const std::vector<InterpartReference>& found) {
  exact();
  // A formula of the part may use the expressions of the sketches and of the feature parameters.
  std::vector<Expression> all = table;
  for (const Feature& feature : features_) {
    ownExpressions(feature, all);
  }
  // The references no formula uses any more go; those given, read just now, come before those held.
  const std::set<std::string> used = interpartUsed(table);
  std::vector<InterpartReference> references;
  const auto keep = [&](const InterpartReference& reference) {
    const std::string name = Expressions::interpartName(reference.part, reference.expression);
    if (used.contains(name) && std::none_of(references.begin(), references.end(), [&](const InterpartReference& r) {
          return Expressions::interpartName(r.part, r.expression) == name;
        })) {
      references.push_back(reference);
    }
  };
  for (const InterpartReference& reference : found) {
    keep(reference);
  }
  for (const InterpartReference& reference : interpart_) {
    keep(reference);
  }
  if (!changed.empty()) {
    const std::string error = valuesOf(all, references).errorOf(changed);
    if (!error.empty()) {
      throw std::runtime_error(error);
    }
  }
  Json before = snapshot();
  expressions_ = std::move(table);
  interpart_ = std::move(references);
  commit(std::move(before), 0);
}

void Document::addExpression(const Expression& expression, const std::vector<InterpartReference>& found) {
  checkName(expression.name);
  checkUnit(expression.unit);
  checkType(expression.type);
  if (nameTaken(expressions(), expression.name)) {
    throw std::invalid_argument("an expression named " + expression.name + " already exists");
  }
  std::vector<Expression> table = expressions_;
  table.push_back(expression);
  if (expression.type != "number") {
    table.back().unit = expression.type == "point" ? "length" : "none";
  }
  changeExpressions(std::move(table), expression.name, found);
}

void Document::updateExpression(const std::string& name, const std::string& formula, const std::string& unit,
                                const std::vector<InterpartReference>& interpartFound) {
  exact();
  std::vector<Expression> table = expressions_;
  const auto found = std::find_if(table.begin(), table.end(), [&](const Expression& e) { return e.name == name; });
  if (found == table.end()) {
    std::vector<Expression> all = expressions();
    const auto owned = std::find_if(all.begin(), all.end(), [&](const Expression& e) { return e.name == name; });
    if (owned == all.end()) {
      throw std::invalid_argument("there is no expression named " + name);
    }
    const auto names = Expressions::references(formula);
    if (std::any_of(names.begin(), names.end(), [](const std::string& used) { return Expressions::isInterpart(used); })) {
      throw std::invalid_argument("a dimension does not take an expression of another part: make an expression of the part with "
                                  "Create Interpart Expression and use its name");
    }
    owned->formula = formula;
    const Expressions known = valuesOf(all);
    if (const std::string error = known.errorOf(name); !error.empty()) {
      throw std::runtime_error(error);
    }
    if (!owned->parameter.empty()) {
      // Changed as its feature's dialog would change it; and refused where a feature reading it, directly or
      // through other expressions, would no longer build.
      std::string pointer = "/" + owned->parameter;
      std::replace(pointer.begin(), pointer.end(), '.', '/');
      Json params = features_[indexOf(owned->owner)].params;
      const auto number = plainNumber(formula);
      params[Json::json_pointer(pointer)] = number ? Json(*number) : Json(formula);
      std::set<std::string> reading{name};
      for (bool grew = true; grew;) {
        grew = false;
        for (const Expression& expression : all) {
          const auto used = namesRead(expression.formula);
          if (!reading.contains(expression.name) &&
              std::any_of(used.begin(), used.end(), [&](const std::string& n) { return reading.contains(n); })) {
            grew = reading.insert(expression.name).second || grew;
          }
        }
      }
      std::set<std::uint32_t> readers;
      for (const std::string& read : reading) {
        for (const std::uint32_t user : featuresUsing(features_, read)) {
          if (user != owned->owner && !unusable(features_[indexOf(user)])) {
            readers.insert(user);
          }
        }
      }
      change(owned->owner, std::move(params), readers);
      return;
    }
    // The ranges the sketcher holds a dimension typed to.
    const double value = known.valueOf(name);
    if (owned->unit == "angle" ? !(value > 0.0 && value < 180.0) : !(value > 0.0)) {
      throw std::invalid_argument(owned->unit == "angle" ? "an angle dimension must be between 0 and 180 degrees, and " + name + " would be " + formulaOf(value)
                                                         : "a dimension must be greater than 0, and " + name + " would be " + formulaOf(value));
    }
    Json before = snapshot();
    for (Json& constraint : features_[indexOf(owned->owner)].params["constraints"]) {
      if (constraint.value("id", 0U) == owned->dimension) {
        const auto number = plainNumber(formula);
        constraint["value"] = number ? Json(*number) : Json(formula);
      }
    }
    commit(std::move(before), owned->owner);
    return;
  }
  if (!found->measure.empty()) {
    throw std::invalid_argument(name + " is measured");
  }
  found->formula = formula;
  if (!unit.empty()) {
    checkUnit(unit);
    found->unit = unit;
  }
  changeExpressions(std::move(table), name, interpartFound);
}

void Document::renameExpression(const std::string& from, const std::string& to) {
  exact();
  checkName(to);
  const Expressions known = evaluated();
  if (!known.contains(from)) {
    throw std::invalid_argument("there is no expression named " + from);
  }
  if (nameTaken(expressions(), to, from)) {
    throw std::invalid_argument("an expression named " + to + " already exists");
  }
  Json before = snapshot();
  for (Expression& expression : expressions_) {
    if (expression.name == from) {
      expression.name = to;
    }
    expression.formula = Expressions::renamed(expression.formula, from, to);
  }
  for (Feature& feature : features_) {
    replay::forEachFormula(feature.params, [&](std::string& formula) { formula = Expressions::renamed(formula, from, to); });
    if (isSketch(feature.type) && feature.params.contains("constraints")) {
      for (Json& constraint : feature.params["constraints"]) {
        if (constraint.value("name", "") == from) {
          constraint["name"] = to;
        }
      }
    }
    if (feature.params.contains("expressionNames") && feature.params["expressionNames"].is_object()) {
      for (Json& name : feature.params["expressionNames"]) {
        if (name == from) {
          name = to;
        }
      }
    }
  }
  commit(std::move(before), 0);
}

bool Document::followRenamedSource(const std::string& identity, const std::string& from, const std::string& to, bool undoable) {
  std::vector<InterpartReference> references = interpart_;
  std::set<std::string> parts;
  for (InterpartReference& reference : references) {
    if (reference.identity == identity && Expressions::sameName(reference.expression, from)) {
      parts.insert(reference.part);
      reference.expression = to;
    }
  }
  if (parts.empty()) {
    return false;
  }
  std::vector<Expression> table = expressions_;
  for (Expression& expression : table) {
    for (const std::string& name : namesRead(expression.formula)) {
      const auto [part, read] = Expressions::interpartOf(name);
      if (Expressions::isInterpart(name) && parts.contains(part) && Expressions::sameName(read, from)) {
        expression.formula = Expressions::renamed(expression.formula, name, Expressions::interpartName(part, to));
      }
    }
  }
  Json before = undoable ? snapshot() : Json();
  expressions_ = std::move(table);
  interpart_ = std::move(references);
  if (undoable) {
    record(std::move(before));
  }
  return true;
}

void Document::removeExpression(const std::string& name) {
  exact();
  std::vector<Expression> table = expressions_;
  const auto found = std::find_if(table.begin(), table.end(), [&](const Expression& e) { return e.name == name; });
  const std::vector<Expression> all = expressions();
  const auto owned = std::find_if(all.begin(), all.end(), [&](const Expression& e) { return e.name == name; });
  if (owned == all.end()) {
    throw std::invalid_argument("there is no expression named " + name);
  }
  std::string users;
  for (const std::string& user : expressionsUsing(all, name)) {
    users += (users.empty() ? "" : ", ") + ("expression " + user);
  }
  for (const std::uint32_t user : featuresUsing(features_, name)) {
    users += (users.empty() ? "" : ", ") + titleOf(features_[indexOf(user)]);
  }
  if (!users.empty()) {
    throw std::runtime_error("expression " + name + " is used by " + users + ": it cannot be deleted");
  }
  if (!owned->parameter.empty()) {
    throw std::invalid_argument("expression " + name + " is a parameter of " + titleOf(features_[indexOf(owned->owner)]) +
                                ": it goes with its feature");
  }
  if (found == table.end()) {
    const Expressions known = evaluated();
    if (const std::string error = known.errorOf(name); !error.empty()) {
      throw std::runtime_error("expression " + name + " has no value to leave its dimension: " + error);
    }
    const double value = known.valueOf(name);
    Json before = snapshot();
    for (Json& constraint : features_[indexOf(owned->owner)].params["constraints"]) {
      if (constraint.value("id", 0U) == owned->dimension) {
        constraint.erase("name");
        constraint["value"] = value;
      }
    }
    commit(std::move(before), owned->owner);
    return;
  }
  table.erase(found);
  changeExpressions(std::move(table), "");
}

void Document::undo() {
  if (undo_.empty()) {
    throw std::runtime_error("nothing to undo");
  }
  // All or nothing: a snapshot that cannot be restored leaves the document as it was, and the step where it was.
  Json current = snapshot();
  try {
    restoreStep(undo_.back(), current);
  } catch (...) {
    restore(current);
    throw;
  }
  undo_.pop_back();
  redo_.push_back(std::move(current));
  prunePool();
}

void Document::redo() {
  if (redo_.empty()) {
    throw std::runtime_error("nothing to redo");
  }
  // All or nothing: a snapshot that cannot be restored leaves the document as it was, and the step where it was.
  Json current = snapshot();
  try {
    restoreStep(redo_.back(), current);
  } catch (...) {
    restore(current);
    throw;
  }
  redo_.pop_back();
  undo_.push_back(std::move(current));
  prunePool();
}

Json Document::state(bool measured) const {
  exact();
  const timing::Stage stating("document.state");
  Json features = Json::array();
  bool inactive = false;
  const replay::NameOwners owners = replay::nameOwners(features_);
  const auto sketchOwner = sketchOwners(features_, owners);
  for (const Feature& feature : features_) {
    // The copy a link keeps of its geometry is the engine's: it would only weigh on every state.
    Json params = feature.params;
    if (feature.type == "waveLink" && params.contains("link") && params["link"].is_object()) {
      params["link"].erase("geometry");
    }
    // Likewise the imported file, tens of megabytes sent at every change; `doc.save` keeps it.
    if (poolsContent(feature.type)) {
      params.erase("content");
    }
    features.push_back({{"id", feature.id}, {"type", feature.type}, {"params", std::move(params)},
                        {"suppressed", feature.suppressed}, {"error", feature.error}, {"info", feature.info},
                        {"inactive", inactive}, {"dependsOn", listedParents(feature, owners)}, {"name", feature.name},
                        {"layer", feature.layer}});
    if (const auto owner = sketchOwner.find(feature.id); owner != sketchOwner.end()) {
      features.back()["owner"] = owner->second;
    }
    inactive = inactive || feature.id == current_;
  }
  const std::vector<Expression> all = expressions();
  const Expressions known = valuesOf(all);
  // An expression is out of date when what it reads is, through other expressions of the part too.
  std::map<std::string, std::string> outOfDate;
  for (const InterpartReference& reference : interpart_) {
    if (reference.state != "upToDate") {
      outOfDate[Expressions::interpartName(reference.part, reference.expression)] = reference.message;
    }
  }
  for (bool grew = !outOfDate.empty(); grew;) {
    grew = false;
    for (const Expression& expression : all) {
      if (outOfDate.contains(expression.name)) {
        continue;
      }
      std::vector<std::string> messages;
      for (const std::string& name : namesRead(expression.formula)) {
        if (const auto stale = outOfDate.find(name); stale != outOfDate.end() &&
                                                     std::find(messages.begin(), messages.end(), stale->second) == messages.end()) {
          messages.push_back(stale->second);
        }
      }
      if (!messages.empty()) {
        std::string joined;
        for (const std::string& message : messages) {
          joined += (joined.empty() ? "" : "; ") + message;
        }
        outOfDate[expression.name] = joined;
        grew = true;
      }
    }
  }
  // Who reads each name, found in one pass: every numeric parameter may be an expression.
  std::map<std::string, std::vector<std::string>> readByExpressions;
  for (const Expression& expression : all) {
    for (const std::string& name : namesRead(expression.formula)) {
      if (name != expression.name) {
        readByExpressions[name].push_back(expression.name);
      }
    }
  }
  std::map<std::string, std::vector<std::uint32_t>> readByFeatures;
  for (const Feature& feature : features_) {
    Json params = feature.params;
    std::set<std::string> read;
    replay::forEachFormula(params, [&](std::string& formula) {
      for (const std::string& name : namesRead(formula)) {
        read.insert(name);
      }
    });
    for (const std::string& name : read) {
      readByFeatures[name].push_back(feature.id);
    }
  }
  Json table = Json::array();
  for (const Expression& expression : all) {
    const auto byExpressions = readByExpressions.find(expression.name);
    const auto byFeatures = readByFeatures.find(expression.name);
    Json entry = {{"name", expression.name},
                  {"formula", expression.formula},
                  {"unit", expression.unit},
                  {"length", known.lengthOf(expression.name)},
                  {"value", known.valueOf(expression.name)},
                  {"error", known.errorOf(expression.name)},
                  {"usedBy",
                   {{"expressions", byExpressions != readByExpressions.end() ? byExpressions->second : std::vector<std::string>{}},
                    {"features", byFeatures != readByFeatures.end() ? byFeatures->second : std::vector<std::uint32_t>{}}}}};
    if (expression.owner != 0) {
      entry["owner"] = expression.owner;
      if (expression.parameter.empty()) {
        entry["dimension"] = expression.dimension;
      } else {
        entry["parameter"] = expression.parameter;
      }
    }
    if (const auto stale = outOfDate.find(expression.name); stale != outOfDate.end()) {
      entry["outOfDate"] = stale->second;
    }
    if (expression.type != "number") {
      entry["type"] = expression.type;
      if (known.holdsTriple(expression.name)) {
        entry["xyz"] = known.tripleOf(expression.name, expression.type);
      }
    }
    if (!expression.measure.empty()) {
      entry["measure"] = Json::parse(expression.measure);
      if (const auto failed = measureErrors_.find(expression.name); failed != measureErrors_.end()) {
        entry["measureError"] = failed->second;
      }
    }
    table.push_back(std::move(entry));
  }
  Json interpart = Json::array();
  for (const InterpartReference& reference : interpart_) {
    interpart.push_back({{"part", reference.part}, {"expression", reference.expression}, {"value", reference.value}, {"length", reference.length}, {"state", reference.state}, {"message", reference.message}});
  }
  Json bodies = describe(bodies_, measured);
  for (std::size_t index = 0; index < bodies_.size(); ++index) {
    bodies[index]["layer"] = layerOfBody(bodies_[index]);
    const Body& body = bodies_[index];
    if (!body.material.empty() || body.density > 0.0) {
      Json material = {{"density", (body.density > 0.0 ? body.density : defaultDensity) * 1e9}, {"densitySource", body.densitySource.empty() ? "default" : body.densitySource}};
      if (!body.material.empty()) {
        material["name"] = body.material;
        material["source"] = body.materialSource;
      }
      bodies[index]["material"] = std::move(material);
    }
    if (Json visual = visualOf(body, bodies[index]["firstFace"].get<std::uint32_t>()); !visual.empty()) {
      bodies[index]["visual"] = std::move(visual);
    }
  }
  Json state = {{"features", std::move(features)}, {"hasSolid", !bodies_.empty()}, {"canUndo", canUndo()},
                {"canRedo", canRedo()},            {"current", current_},          {"expressions", std::move(table)}, {"interpart", std::move(interpart)},
                {"wcs", replay::frameToJson(wcs_)}, {"part", {{"id", identity_}, {"name", name_}}}, {"units", units_}};
  if (measured && !bodies_.empty()) {
    // The measures of the part: those of its body, or the sum over its bodies.
    kernel::ShapeStats total;
    total.valid = true;
    for (const auto& body : bodies) {
      const Json& stats = body["stats"];
      total.volume += stats["volume"].get<double>();
      total.area += stats["area"].get<double>();
      total.faces += stats["faces"].get<int>();
      total.edges += stats["edges"].get<int>();
      total.vertices += stats["vertices"].get<int>();
      total.valid = total.valid && stats["valid"].get<bool>();
    }
    state["stats"] = statsToJson(total);
  }
  state["bodies"] = std::move(bodies);
  state["materials"] = {{"local", localMaterials_}, {"part", partMaterial_.empty() ? Json() : Json(partMaterial_)}};
  state["visualMaterials"] = visualMaterials_;
  Json groups = Json::array();
  for (const FeatureGroup& group : groups_) {
    groups.push_back({{"id", group.id}, {"name", group.name}, {"features", group.features}});
    if (!group.groups.empty()) {
      groups.back()["groups"] = group.groups;
    }
  }
  state["groups"] = std::move(groups);
  state["layers"] = layersToJson();
  state["csysDisplay"] = csysDisplaysToJson(csysDisplays_);
  state["objectDisplay"] = csysDisplaysToJson(objectDisplays_);
  state["featureVisibility"] = featureVisibilityToJson(featureVisibility_);
  state["absoluteCsys"] = absoluteCsys_;
  state["namedViews"] = namedViews_;
  state["sheetMetal"] = sheetMetal();
  state["layouts"] = layouts_;
  state["selectionSets"] = selectionSets_;
  state["userAttributes"] = userAttributes_;
  state["sections"] = sections_;
  state["animations"] = animations_;
  state["lights"] = lights_;
  state["floor"] = floor_;
  state["scene"] = scene_;
  state["studies"] = studies_;
  state["analyses"] = analyses_;
  state["measurements"] = measurements_;
  // Without the last layouts, which only `pmi.list` draws.
  state["pmi"] = pmi_;
  for (Json& pmi : state["pmi"]) {
    pmi.erase("last");
  }
  if (!drawing_.is_null()) {
    state["drawing"] = drawing::describe(drawing_);
  }
  if (!family_.is_null()) {
    state["family"] = family_;
  }
  if (!member_.is_null()) {
    state["member"] = member_;
  }
  return state;
}

bool Document::setFamily(Json family) {
  exact();
  if (!member_.is_null()) {
    throw std::invalid_argument("a member of a family cannot be the template of another");
  }
  if (!family.is_null()) {
    family = checkedFamily(family, constantExpressions(expressions()), featureIdsOf(features_));
  }
  if (family == family_) {
    return false;
  }
  Json before = snapshot();
  family_ = std::move(family);
  record(std::move(before));
  return true;
}

Json Document::sheetMetal() const { return replay::sheetMetalPreferences(sheetMetal_); }

void Document::setSheetMetal(const Json& preferences) {
  exact();
  if (!preferences.is_object() || preferences.empty()) {
    throw std::invalid_argument("give the sheet metal preferences to set");
  }
  const Json known = replay::sheetMetalPreferences(Json::object());
  Json next = sheetMetal_;
  for (const auto& [key, value] : preferences.items()) {
    if (!known.contains(key)) {
      throw std::invalid_argument("unknown sheet metal preference: " + key);
    }
    if (!value.is_number()) {
      throw std::invalid_argument(std::string("the sheet metal preference ").append(key).append(" is a number"));
    }
    const double number = value.get<double>();
    const bool fits = key == "neutralFactor" ? number >= 0.0 && number <= 1.0 : key == "reliefDepth" ? number >= 0.0 : number > 0.0;
    if (!std::isfinite(number) || !fits) {
      if (key == "neutralFactor") {
        throw std::invalid_argument("the neutral factor lies from 0 to 1");
      }
      throw std::invalid_argument(std::string("the sheet metal preference ").append(key).append(key == "reliefDepth" ? " cannot be negative" : " must be positive"));
    }
    next[key] = number;
  }
  if (next == sheetMetal_) {
    return;
  }
  Json before = snapshot();
  sheetMetal_ = std::move(next);
  commit(std::move(before), 0);
}

void Document::saveView(const Json& view, const std::string& showing) {
  Json views = namedViews_;
  const Json checked = checkedView(view);
  const bool saved = keptByName(views, checked);
  Json pmi = pmi_;
  bool shown = false;
  if (const std::string from = trimmed(showing); !from.empty()) {
    const std::string name = checked.at("name").get<std::string>();
    for (Json& each : pmi) {
      Json& in = each["views"];
      const bool there = std::find(in.begin(), in.end(), Json(from)) != in.end();
      if (!each.value("allViews", false) && there && std::find(in.begin(), in.end(), Json(name)) == in.end()) {
        in.push_back(name);
        shown = true;
      }
    }
  }
  if (saved || shown) {
    Json before = snapshot();
    namedViews_ = std::move(views);
    pmi_ = std::move(pmi);
    record(std::move(before));
  }
}

void Document::deleteView(const std::string& name) {
  Json views = namedViews_;
  if (!droppedByName(views, trimmed(name))) {
    throw std::invalid_argument("the part has no view named \"" + trimmed(name) + "\"");
  }
  Json before = snapshot();
  namedViews_ = std::move(views);
  record(std::move(before));
}

void Document::saveLayout(const Json& layout) {
  Json layouts = layouts_;
  if (keptByName(layouts, checkedLayout(layout))) {
    Json before = snapshot();
    layouts_ = std::move(layouts);
    record(std::move(before));
  }
}

void Document::deleteLayout(const std::string& name) {
  Json layouts = layouts_;
  if (!droppedByName(layouts, trimmed(name))) {
    throw std::invalid_argument("the part has no layout named \"" + trimmed(name) + "\"");
  }
  Json before = snapshot();
  layouts_ = std::move(layouts);
  record(std::move(before));
}

void Document::saveSelectionSet(const Json& set) {
  Json sets = selectionSets_;
  if (keptByName(sets, checkedSelectionSet(set))) {
    Json before = snapshot();
    selectionSets_ = std::move(sets);
    record(std::move(before));
  }
}

void Document::setUserAttributes(const Json& attributes) {
  Json checked = checkedUserAttributes(attributes);
  if (checked == userAttributes_) {
    return;
  }
  Json before = snapshot();
  userAttributes_ = std::move(checked);
  record(std::move(before));
}

void Document::renameSelectionSet(const std::string& name, const std::string& to) {
  const std::string from = trimmed(name);
  const std::string next = trimmed(to);
  const auto named = [&](const std::string& wanted) {
    return std::find_if(selectionSets_.begin(), selectionSets_.end(), [&](const Json& set) { return sameViewName(set["name"].get<std::string>(), wanted); });
  };
  const auto found = named(from);
  if (found == selectionSets_.end()) {
    throw std::invalid_argument("the part has no selection set named \"" + from + "\"");
  }
  if (next.empty()) {
    throw std::invalid_argument("a selection set has a name");
  }
  const auto taken = named(next);
  if (taken != selectionSets_.end() && taken != found) {
    throw std::invalid_argument("the part already has a selection set named \"" + next + "\"");
  }
  if ((*found)["name"] == next) {
    return;
  }
  Json before = snapshot();
  (*found)["name"] = next;
  record(std::move(before));
}

void Document::deleteSelectionSet(const std::string& name) {
  Json sets = selectionSets_;
  if (!droppedByName(sets, trimmed(name))) {
    throw std::invalid_argument("the part has no selection set named \"" + trimmed(name) + "\"");
  }
  Json before = snapshot();
  selectionSets_ = std::move(sets);
  record(std::move(before));
}

void Document::saveSection(const Json& section) {
  Json sections = sections_;
  if (keptByName(sections, checkedSection(section))) {
    Json before = snapshot();
    sections_ = std::move(sections);
    record(std::move(before));
  }
}

void Document::deleteSection(const std::string& name) {
  Json sections = sections_;
  if (!droppedByName(sections, trimmed(name))) {
    throw std::invalid_argument("the part has no section named \"" + trimmed(name) + "\"");
  }
  Json before = snapshot();
  sections_ = std::move(sections);
  record(std::move(before));
}

void Document::saveAnimation(const Json& study) {
  Json studies = animations_;
  if (keptByName(studies, checkedAnimation(study))) {
    Json before = snapshot();
    animations_ = std::move(studies);
    record(std::move(before));
  }
}

void Document::renameAnimation(const std::string& name, const std::string& to) {
  const std::string from = trimmed(name);
  const std::string clean = trimmed(to);
  if (clean.empty()) {
    throw std::invalid_argument("an animation study is an object with a name");
  }
  const auto same = [](const std::string& wanted) { return [wanted](const Json& other) { return sameViewName(other["name"].get<std::string>(), wanted); }; };
  const auto found = std::find_if(animations_.begin(), animations_.end(), same(from));
  if (found == animations_.end()) {
    throw std::invalid_argument("the part has no animation study named \"" + from + "\"");
  }
  const auto taken = std::find_if(animations_.begin(), animations_.end(), same(clean));
  if (taken != animations_.end() && taken != found) {
    throw std::invalid_argument("the part already has an animation study named \"" + clean + "\"");
  }
  if ((*found)["name"].get<std::string>() == clean) {
    return;
  }
  Json before = snapshot();
  (*found)["name"] = clean;
  record(std::move(before));
}

void Document::setLights(const Json& lights) {
  if (!lights.is_array()) {
    throw std::invalid_argument("lights is a list of lights");
  }
  Json kept = Json::array();
  for (const Json& light : lights) {
    Json checked = checkedLight(light);
    const std::string name = checked["name"].get<std::string>();
    if (std::any_of(kept.begin(), kept.end(), [&](const Json& other) { return sameViewName(other["name"].get<std::string>(), name); })) {
      throw std::invalid_argument("two lights are named \"" + name + "\"");
    }
    kept.push_back(std::move(checked));
  }
  if (kept == lights_) {
    return;
  }
  Json before = snapshot();
  lights_ = std::move(kept);
  record(std::move(before));
}

void Document::setFloor(const Json& floor) {
  Json kept = floor.is_null() ? Json() : checkedFloor(floor);
  if (kept == floor_) {
    return;
  }
  Json before = snapshot();
  floor_ = std::move(kept);
  record(std::move(before));
}

void Document::setScene(const Json& scene) {
  Json kept = scene.is_null() ? Json() : checkedScene(scene);
  if (kept == scene_) {
    return;
  }
  Json before = snapshot();
  scene_ = std::move(kept);
  record(std::move(before));
}

void Document::saveStudy(const Json& study) {
  Json studies = studies_;
  if (keptByName(studies, simulation::checkedStudy(study))) {
    Json before = snapshot();
    studies_ = std::move(studies);
    record(std::move(before));
  }
}

void Document::deleteStudy(const std::string& name) {
  Json studies = studies_;
  if (!droppedByName(studies, trimmed(name))) {
    throw std::invalid_argument("the part has no simulation study named \"" + trimmed(name) + "\"");
  }
  Json before = snapshot();
  studies_ = std::move(studies);
  record(std::move(before));
}

void Document::deleteAnimation(const std::string& name) {
  Json studies = animations_;
  if (!droppedByName(studies, trimmed(name))) {
    throw std::invalid_argument("the part has no animation study named \"" + trimmed(name) + "\"");
  }
  Json before = snapshot();
  animations_ = std::move(studies);
  record(std::move(before));
}

void Document::saveAnalysis(const Json& object) {
  Json objects = analyses_;
  if (keptByName(objects, checkedAnalysis(object))) {
    Json before = snapshot();
    analyses_ = std::move(objects);
    record(std::move(before));
  }
}

void Document::savePmi(const Json& pmi) {
  Json entry = pmi::checked(pmi);
  // Saved as it is but for its last layout, it changes nothing of the part: the layout is kept without a step of undo.
  const auto bare = [](Json each) {
    each.erase("last");
    return each;
  };
  for (Json& each : pmi_) {
    if (bare(each) == bare(entry)) {
      if (entry.contains("last")) {
        each["last"] = entry["last"];
      }
      return;
    }
  }
  Json kept = pmi_;
  if (keptByName(kept, std::move(entry))) {
    Json before = snapshot();
    pmi_ = std::move(kept);
    record(std::move(before));
  }
}

void Document::rememberPmiLayouts(const Json& laidOut) {
  for (Json& pmi : pmi_) {
    for (const Json& each : laidOut) {
      if (each.is_object() && each.value("name", Json()) == pmi["name"] && each.contains("last")) {
        pmi["last"] = each["last"];
      }
    }
  }
}

void Document::deletePmi(const std::string& name) {
  Json kept = pmi_;
  if (!droppedByName(kept, trimmed(name))) {
    throw std::invalid_argument("the part has no PMI named \"" + trimmed(name) + "\"");
  }
  Json before = snapshot();
  pmi_ = std::move(kept);
  record(std::move(before));
}

namespace {
double measuredValue(const Json& measure, replay::State& state, const Expressions& known);
}  // namespace

void Document::saveMeasurement(const Json& measurement) {
  Json entry = checkedMeasurement(measurement);
  if (entry["associative"].get<bool>()) {
    exact();
    std::vector<Feature> features = features_;
    const Expressions known = evaluated();
    auto state = replay::run(features, known, 0, current_);
    adorn(state.bodies);
    for (Json& row : entry["rows"]) {
      if (!row.contains("terms")) {
        continue;
      }
      for (Json& term : row["terms"]) {
        replay::normalise("measure", term["params"], {state.bodies, state.curves, wcs_});
      }
    }
    if (entry.contains("leader")) {
      replay::normalise("measure", entry["leader"]["params"], {state.bodies, state.curves, wcs_});
    }
  }
  Json kept = measurements_;
  if (keptByName(kept, std::move(entry))) {
    Json before = snapshot();
    measurements_ = std::move(kept);
    record(std::move(before));
  }
}

void Document::deleteMeasurement(const std::string& name) {
  Json kept = measurements_;
  if (!droppedByName(kept, trimmed(name))) {
    throw std::invalid_argument("the part has no measurement named \"" + trimmed(name) + "\"");
  }
  Json before = snapshot();
  measurements_ = std::move(kept);
  record(std::move(before));
}

Json Document::listMeasurements() const {
  Json listed = Json::array();
  const bool measured = !lightweight_ && std::any_of(measurements_.begin(), measurements_.end(), [](const Json& kept) { return kept["associative"].get<bool>(); });
  if (measured) {
    exact();
  }
  std::vector<Feature> features = measured ? features_ : std::vector<Feature>{};
  const Expressions known = measured ? evaluated() : Expressions{};
  replay::State state = measured ? replay::run(features, known, 0, current_) : replay::State{};
  if (measured) {
    adorn(state.bodies);
  }
  for (const Json& kept : measurements_) {
    Json entry = kept;
    entry.erase("leader");
    for (Json& row : entry["rows"]) {
      row.erase("terms");
    }
    if (measured && kept["associative"].get<bool>()) {
      for (std::size_t k = 0; k < kept["rows"].size(); ++k) {
        const Json& terms = kept["rows"][k].value("terms", Json::array());
        if (terms.empty()) {
          continue;
        }
        try {
          entry["rows"][k]["value"] = measuredValue({{"terms", terms}}, state, known);
        } catch (const std::exception& error) {
          entry["rows"][k]["error"] = error.what();
        }
      }
      if (kept.contains("leader")) {
        try {
          const Json& leader = kept["leader"];
          const Json found = measureIn(leader["what"].get<std::string>(), leader["params"], state, known);
          const auto a = found.at(Json::json_pointer(leader["a"].get<std::string>())).get<std::array<double, 3>>();
          const auto b = found.at(Json::json_pointer(leader["b"].get<std::string>())).get<std::array<double, 3>>();
          entry["lines"] = {a[0], a[1], a[2], b[0], b[1], b[2]};
          entry["at"] = {(a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0, (a[2] + b[2]) / 2.0};
        } catch (const std::exception& error) {
          entry["error"] = error.what();
        }
      }
    }
    listed.push_back(std::move(entry));
  }
  return listed;
}

void Document::deleteAnalysis(const std::string& name) {
  Json objects = analyses_;
  if (!droppedByName(objects, trimmed(name))) {
    throw std::invalid_argument("the part has no analysis object named \"" + trimmed(name) + "\"");
  }
  Json before = snapshot();
  analyses_ = std::move(objects);
  record(std::move(before));
}

void Document::renameSection(const std::string& name, const std::string& to) {
  const std::string from = trimmed(name);
  const std::string clean = trimmed(to);
  if (clean.empty()) {
    throw std::invalid_argument("a view section has a name");
  }
  const auto same = [](const std::string& wanted) { return [wanted](const Json& other) { return sameViewName(other["name"].get<std::string>(), wanted); }; };
  const auto found = std::find_if(sections_.begin(), sections_.end(), same(from));
  if (found == sections_.end()) {
    throw std::invalid_argument("the part has no section named \"" + from + "\"");
  }
  const auto taken = std::find_if(sections_.begin(), sections_.end(), same(clean));
  if (taken != sections_.end() && taken != found) {
    throw std::invalid_argument("the part already has a section named \"" + clean + "\"");
  }
  if ((*found)["name"].get<std::string>() == clean) {
    return;
  }
  Json before = snapshot();
  (*found)["name"] = clean;
  record(std::move(before));
}

void Document::setCsysDisplay(std::uint32_t feature, const Json& display) {
  if (feature != 0) {
    const auto found = std::find_if(features_.begin(), features_.end(), [&](const Feature& f) { return f.id == feature; });
    if (found == features_.end() || found->type != "datumCsys") {
      throw std::invalid_argument("feature " + std::to_string(feature) + " is not a datum coordinate system");
    }
  }
  const auto existing = csysDisplays_.find(feature);
  Json merged = checkedCsysDisplay(existing == csysDisplays_.end() ? Json::object() : existing->second, display);
  if (merged == (existing == csysDisplays_.end() ? Json::object() : existing->second)) {
    return;
  }
  Json before = snapshot();
  if (merged.empty()) {
    csysDisplays_.erase(feature);
  } else {
    csysDisplays_[feature] = std::move(merged);
  }
  record(std::move(before));
}

void Document::setFeatureVisibility(const Json& visibility) {
  if (!visibility.is_object() || visibility.empty()) {
    throw std::invalid_argument("select the features to show or hide");
  }
  std::map<std::uint32_t, bool> next = featureVisibility_;
  for (const auto& [key, visible] : visibility.items()) {
    const std::uint32_t id = displayKey(key, "a feature");
    if (std::none_of(features_.begin(), features_.end(), [&](const Feature& f) { return f.id == id; })) {
      throw std::invalid_argument("there is no feature " + key);
    }
    if (visible.is_null()) {
      next.erase(id);
    } else if (visible.is_boolean()) {
      next[id] = visible.get<bool>();
    } else {
      throw std::invalid_argument("the visibility of feature " + key + " is true, false or null");
    }
  }
  if (next == featureVisibility_) {
    return;
  }
  Json before = snapshot();
  featureVisibility_ = std::move(next);
  record(std::move(before));
}

void Document::setObjectDisplay(const Json& objects, const Json& display) {
  exact();
  if (!objects.is_array() || objects.empty()) {
    throw std::invalid_argument("select the objects whose display to change");
  }
  static const std::set<std::string> forFace = {"color", "translucency"};
  static const std::set<std::string> forEdge = {"color", "font", "width"};
  checkedObjectDisplay(Json::object(), display, displayKeys());
  std::map<std::string, Json> attributes;
  std::map<std::uint32_t, Json> features = objectDisplays_;
  const auto attributesFor = [&](const std::string& body) -> Json& {
    auto found = attributes.find(body);
    if (found == attributes.end()) {
      found = attributes.emplace(body, attributesOf(body)).first;
    }
    return found->second;
  };
  const auto ownerOf = [&](const std::string& name, bool face) -> std::string {
    for (const Body& body : bodies_) {
      const std::vector<std::string> names = face ? body.solid.faceNames() : body.solid.edgeNames();
      if (std::find(names.begin(), names.end(), name) != names.end()) {
        return body.name;
      }
    }
    throw std::invalid_argument(std::string("there is no ") + (face ? "face" : "edge") + " named " + name);
  };
  const auto byName = [&](Json& owner, const char* table, const std::string& name, const std::set<std::string>& keys) {
    Json map = owner.value(table, Json::object());
    Json merged = checkedObjectDisplay(map.value(name, Json::object()), display, keys);
    if (merged.empty()) {
      map.erase(name);
    } else {
      map[name] = std::move(merged);
    }
    if (map.empty()) {
      owner.erase(table);
    } else {
      owner[table] = std::move(map);
    }
  };
  for (const Json& object : objects) {
    if (object.is_object() && object.contains("body")) {
      const Json& named = object["body"];
      const std::string name = named.is_string() ? named.get<std::string>() : std::to_string(named.get<std::uint32_t>());
      if (body(name) == nullptr) {
        throw std::invalid_argument("there is no body named " + name);
      }
      Json& owner = attributesFor(name);
      owner = checkedObjectDisplay(owner, display, displayKeys());
    } else if (object.is_object() && (object.contains("face") || object.contains("edge"))) {
      const bool face = object.contains("face");
      const std::string name = object.at(face ? "face" : "edge").get<std::string>();
      byName(attributesFor(ownerOf(name, face)), face ? "faceDisplay" : "edgeDisplay", name, face ? forFace : forEdge);
    } else if (object.is_object() && object.contains("feature")) {
      const auto id = object["feature"].get<std::uint32_t>();
      const bool absolute = id == 0 && absoluteCsys_;
      if (!absolute && std::none_of(features_.begin(), features_.end(), [&](const Feature& f) { return f.id == id; })) {
        throw std::invalid_argument("there is no feature " + std::to_string(id));
      }
      const auto existing = features.find(id);
      Json merged = existing == features.end() ? Json::object() : existing->second;
      if (object.contains("part")) {
        // An axis or a plane of a datum coordinate system is an object of its own, kept under its system.
        const std::string part = object["part"].get<std::string>();
        checkedCsysPart(part);
        if (!absolute && features_[indexOf(id)].type != "datumCsys") {
          throw std::invalid_argument("only a datum coordinate system has axes and planes of its own");
        }
        Json piece = checkedObjectDisplay(merged.value("parts", Json::object()).value(part, Json::object()), display, displayKeys());
        if (piece.empty()) {
          if (merged.contains("parts")) {
            merged["parts"].erase(part);
            if (merged["parts"].empty()) {
              merged.erase("parts");
            }
          }
        } else {
          merged["parts"][part] = std::move(piece);
        }
      } else {
        Json parts = merged.value("parts", Json());
        merged.erase("parts");
        merged = checkedObjectDisplay(std::move(merged), display, displayKeys());
        if (!parts.is_null()) {
          merged["parts"] = std::move(parts);
        }
      }
      if (merged.empty()) {
        features.erase(id);
      } else {
        features[id] = std::move(merged);
      }
    } else {
      throw std::invalid_argument("an object of Edit Object Display is {body}, {face}, {edge} or {feature}");
    }
  }
  bool changed = features != objectDisplays_;
  for (const auto& [body, merged] : attributes) {
    changed = changed || merged != attributesOf(body);
  }
  if (!changed) {
    return;
  }
  Json before = snapshot();
  for (auto& [body, merged] : attributes) {
    if (merged.empty()) {
      bodyAttributes_.erase(body);
    } else {
      bodyAttributes_[body] = std::move(merged);
    }
  }
  objectDisplays_ = std::move(features);
  adorn(bodies_);
  record(std::move(before));
}

std::string Document::modelKey() const {
  Json file = snapshot();
  file["format"] = "monge3d-part";
  file["version"] = versionOf(units_, file);
  file["id"] = identity_;
  return facets::modelKey(std::move(file));
}

void Document::setFacets(const std::string& model, const std::string& text) {
  std::erase_if(facets_, [&](const auto& held) { return held.first == model; });
  facets_.emplace_back(model, poolKey(contents_, text));
  constexpr std::size_t kept = 3;
  if (facets_.size() > kept) {
    const std::string dropped = facets_.front().second;
    facets_.erase(facets_.begin());
    if (std::none_of(facets_.begin(), facets_.end(), [&](const auto& held) { return held.second == dropped; })) {
      contents_.erase(dropped);
    }
  }
}

std::string Document::facetsKey(const std::string& model) const {
  const auto found = std::find_if(facets_.begin(), facets_.end(), [&](const auto& held) { return held.first == model; });
  return found != facets_.end() && contents_.contains(found->second) ? found->second : std::string();
}

std::string Document::save(std::vector<std::string>* pooled) const {
  Json file = snapshot();
  file["format"] = "monge3d-part";
  file["version"] = versionOf(units_, file);
  file["id"] = identity_;
  const std::string model = facets_.empty() ? std::string() : facets::modelKey(file);
  if (const std::string key = model.empty() ? std::string() : facetsKey(model); !key.empty()) {
    file["facets"] = {{"key", key}, {"model", model}};
  }
  // An import not split yet, the part not built or the import not, is split at a later opening.
  if (!splitOnBuild_ && !importsUnsplit_) {
    file[splitMarker] = true;
  }
  Json contents = Json::object();
  for (const Json& feature : file["features"]) {
    for (const char* member : {pooledContent, pooledShapes}) {
      if (!feature.contains(member)) {
        continue;
      }
      const auto& key = feature[member].get_ref<const std::string&>();
      if (pooled != nullptr) {
        pooled->push_back(key);
      } else if (!contents.contains(key)) {
        contents[key] = contents_.at(key);
      }
    }
  }
  if (file.contains("facets")) {
    const auto& key = file["facets"]["key"].get_ref<const std::string&>();
    if (pooled != nullptr) {
      pooled->push_back(key);
    } else {
      contents[key] = contents_.at(key);
    }
  }
  if (!contents.empty()) {
    file[fileContents] = std::move(contents);
  }
  Json measures = Json::object();
  for (const Json& feature : file["features"]) {
    const auto held = feature.contains(pooledContent) ? sources_.find(feature[pooledContent].get<std::string>()) : sources_.end();
    if (held == sources_.end() || measures.contains(held->first)) {
      continue;
    }
    const std::optional<kernel::ImportedMeasures> known = kernel::importedMeasures(held->second);
    if (!known.has_value()) {
      continue;
    }
    measures[held->first] = measuresJson(known.value());
  }
  for (const auto& [key, measure] : deferredMeasures_.items()) {
    if (lightweight_ && !measures.contains(key)) {
      measures[key] = measure;
    }
  }
  if (!measures.empty()) {
    file[fileMeasures] = std::move(measures);
  }
  return file.dump(1);
}

Json Document::archive(bool withHistory) const {
  Json result = {{"content", save()}};
  if (withHistory) {
    result["undo"] = undo_;
    result["redo"] = redo_;
    result["vectorSweeps"] = "square";
    if (!contents_.empty()) {
      result["contents"] = contents_;
      result["contentsVersion"] = contentsVersion;
    }
    if (!facets_.empty()) {
      result["facets"] = facets_;
    }
  }
  return result;
}

namespace {

// Why the history of a saved session cannot be used with its `contents`, or empty when it can.
std::string unreadableHistory(const Json& archive) {
  if (const Json version = archive.value("contentsVersion", Json(contentsVersion)); version != Json(contentsVersion)) {
    return "it was written by a later version";
  }
  const Json contents = archive.value("contents", Json::object());
  if (!contents.is_object() || std::any_of(contents.begin(), contents.end(), [](const Json& value) { return !value.is_string(); })) {
    return "its imported files cannot be read";
  }
  for (const char* key : {"undo", "redo"}) {
    const Json stack = archive.value(key, Json::array());
    if (!stack.is_array()) {
      return "it cannot be read";
    }
    for (const Json& snapshot : stack) {
      if (!snapshot.is_object() || !snapshot.contains("features") || !snapshot.contains("nextFeature") || !snapshot["features"].is_array()) {
        return "it cannot be read";
      }
      for (const Json& feature : snapshot["features"]) {
        if (!feature.is_object() || !feature.contains(pooledContent)) {
          continue;
        }
        if (!feature[pooledContent].is_string() || !contents.contains(feature[pooledContent].get<std::string>())) {
          return "an imported file it names is missing";
        }
      }
    }
  }
  return "";
}

}  // namespace

Document Document::fromArchive(const Json& archive, bool lightweight) {
  const auto& content = archive.at("content").get_ref<const std::string&>();
  Document document = load(content, {}, {}, lightweight);
  if (const std::string why = unreadableHistory(archive); !why.empty()) {
    document.loadProblems_.push_back({{"type", "history"}, {"message", "the undo history of the part was not restored: " + why}});
    return document;
  }
  const bool before2 = Json::parse(content).value("version", 0) == 1;
  // A history saved before `vectorSweeps` held each sweep of orientation `vector` as `forced` holds it now.
  const bool oldVectorSweeps = archive.value("vectorSweeps", "") != "square";
  if (archive.contains("contents")) {
    document.contents_ = archive["contents"].get<std::map<std::string, std::string>>();
  }
  // The facets of the undo and redo steps; those whose text the archive lacks are made again when needed.
  std::vector<std::pair<std::string, std::string>> facets;
  for (const Json& held : archive.value("facets", Json::array())) {
    if (held.is_array() && held.size() == 2 && held[0].is_string() && held[1].is_string() && document.contents_.contains(held[1].get<std::string>())) {
      facets.emplace_back(held[0].get<std::string>(), held[1].get<std::string>());
    }
  }
  for (const auto& loaded : document.facets_) {
    if (document.contents_.contains(loaded.second) && std::none_of(facets.begin(), facets.end(), [&](const auto& held) { return held.first == loaded.first; })) {
      facets.push_back(loaded);
    }
  }
  document.facets_ = std::move(facets);
  for (const auto& [key, stack] : {std::pair("undo", &document.undo_), std::pair("redo", &document.redo_)}) {
    for (Json snapshot : archive.value(key, Json::array())) {
      if (before2) {
        migrateSketchNames(snapshot);
      }
      if (oldVectorSweeps) {
        migrateVectorSweeps(snapshot);
      }
      stack->push_back(std::move(snapshot));
    }
  }
  return document;
}

// A file written by hand, or by an engine that compared names with their case, may give a dimension
// a name that cannot be read or that another expression has: it is renamed the first free p<n>, in
// the order of the features, and reported. Formulas that used the old name are left as they are.
void Document::renameClashingSketchNames() {
  std::vector<Expression> taken = expressions_;
  std::uint32_t next = 0;
  for (Feature& feature : features_) {
    if (!isSketch(feature.type) || !feature.params.contains("constraints") || !feature.params["constraints"].is_array()) {
      continue;
    }
    for (Json& constraint : feature.params["constraints"]) {
      if (!constraint.is_object() || !constraint.contains("name")) {
        continue;
      }
      const std::string name = constraint["name"].is_string() ? constraint["name"].get<std::string>() : "";
      if (Expressions::validName(name) && !nameTaken(taken, name)) {
        taken.push_back({name, "0"});
        continue;
      }
      std::string renamed;
      do {
        renamed = "p" + std::to_string(next++);
      } while (nameTaken(taken, renamed) || sketchNames(feature.params).contains(renamed));
      constraint["name"] = renamed;
      taken.push_back({renamed, "0"});
      std::string message = "the dimension " + std::to_string(constraint.value("id", 0U));
      message.append(" of ").append(titleOf(feature)).append(" was named ").append(name);
      message.append(", which another expression has or which cannot name one: it is renamed ").append(renamed);
      loadProblems_.push_back({{"type", "expression"}, {"feature", feature.id}, {"name", name}, {"renamed", renamed}, {"message", message}});
    }
  }
}

std::map<std::string, std::string> Document::takeContents(Json& file) {
  std::map<std::string, std::string> taken;
  if (!file.is_object() || !file.contains(fileContents)) {
    return taken;
  }
  Json& section = file[fileContents];
  if (!section.is_object() || std::any_of(section.begin(), section.end(), [](const Json& value) { return !value.is_string(); })) {
    throw std::invalid_argument("the imported files of the file cannot be read");
  }
  for (auto entry = section.begin(); entry != section.end(); ++entry) {
    taken.emplace(entry.key(), std::move(entry->get_ref<std::string&>()));
  }
  file.erase(fileContents);
  return taken;
}

Document Document::load(const std::string& content, const std::map<std::string, std::string>& contents,
                        const std::map<std::string, std::string>& more, bool lightweight) {
  return loadParsed(Json::parse(content), contents, more, lightweight);
}

Document Document::loadParsed(Json file, const std::map<std::string, std::string>& contents, const std::map<std::string, std::string>& more,
                              bool lightweight) {
  const timing::Stage loading("document.load");
  const int version = file.value("version", 0);
  if (!markers::is(file.value("format", ""), "part") || version < 1 || version > partVersion) {
    throw std::invalid_argument("this is not a part file this version can read");
  }
  // An engine that reads version 4 reads every length in millimetres: inches only come with version 5.
  const bool inches = file.value("units", Json("mm")) == "in";
  if (inches && version < 5) {
    throw std::invalid_argument("this is not a part file this version can read");
  }
  const bool split = file.value(splitMarker, false);
  file.erase(splitMarker);
  const std::string model = facets::modelKey(file);
  if (version < squareVectorVersion) {
    migrateVectorSweeps(file);
  }
  // The key covers the version of the file: facets kept by an older file are made current under the key this version gives.
  // The sweeps read as `forced` are built as they were, so their facets still hold.
  const std::string current = [&] {
    Json upgraded = file;
    upgraded["format"] = "monge3d-part";
    upgraded["version"] = versionOf(inches ? "in" : "mm", upgraded);
    return facets::modelKey(std::move(upgraded));
  }();
  const Json savedFacets = file.value("facets", Json());
  file.erase("facets");
  file.erase("picture");
  file.erase("links");
  if (version == 1 && file.contains("features")) {
    migrateSketchNames(file);
  }
  std::map<std::string, std::string> own = takeContents(file);
  Json measures = file.value(fileMeasures, Json::object());
  file.erase(fileMeasures);
  // Only the files this part names: those of the other parts of an assembly file are not copied into it.
  // Each is kept under the key this engine gives its text, so that a later save does not hold it twice
  // when the file named it otherwise.
  std::map<std::string, std::string> pool;
  std::map<std::string, std::string> rekeyed;
  if (file.contains("features") && file["features"].is_array()) {
    for (Json& feature : file["features"]) {
      if (!feature.is_object() || !feature.contains(pooledContent)) {
        continue;
      }
      const std::string key = feature[pooledContent].is_string() ? feature[pooledContent].get<std::string>() : "";
      if (const auto done = rekeyed.find(key); done != rekeyed.end()) {
        feature[pooledContent] = done->second;
        continue;
      }
      std::string fresh;
      if (const auto held = own.find(key); held != own.end()) {
        fresh = poolKey(pool, std::move(held->second));
      } else if (const auto given = contents.find(key); given != contents.end()) {
        fresh = poolKey(pool, given->second);
      } else if (const auto extra = more.find(key); extra != more.end()) {
        fresh = poolKey(pool, extra->second);
      } else {
        const Json& id = feature.contains("id") ? feature["id"] : Json();
        throw std::invalid_argument("an imported file the part names is missing from the file: feature " +
                                    (id.is_number_integer() ? std::to_string(id.get<std::int64_t>()) : std::string("without an id")) +
                                    " names " + (key.empty() ? "no valid key" : key));
      }
      rekeyed[key] = fresh;
      feature[pooledContent] = std::move(fresh);
    }
    // A stored form that is missing is not needed: the content is read instead.
    std::map<std::string, std::string> shapesKeyed;
    for (Json& feature : file["features"]) {
      if (!feature.is_object() || !feature.contains(pooledShapes)) {
        continue;
      }
      const std::string key = feature[pooledShapes].is_string() ? feature[pooledShapes].get<std::string>() : "";
      if (const auto done = shapesKeyed.find(key); done != shapesKeyed.end()) {
        feature[pooledShapes] = done->second;
        continue;
      }
      std::string fresh;
      if (const auto held = own.find(key); held != own.end()) {
        fresh = poolKey(pool, std::move(held->second));
      } else if (const auto given = contents.find(key); given != contents.end()) {
        fresh = poolKey(pool, given->second);
      } else if (const auto extra = more.find(key); extra != more.end()) {
        fresh = poolKey(pool, extra->second);
      } else {
        feature.erase(pooledShapes);
        continue;
      }
      shapesKeyed[key] = fresh;
      feature[pooledShapes] = std::move(fresh);
    }
  }
  Document document;
  // Facets of another content, tolerance or format, altered or missing are left out: the next save makes them anew.
  if (savedFacets.is_object() && savedFacets.value("model", "") == model && savedFacets.contains("key") && savedFacets["key"].is_string()) {
    const std::string key = savedFacets["key"].get<std::string>();
    const std::string* text = nullptr;
    const std::array<const std::map<std::string, std::string>*, 3> sources{&own, &contents, &more};
    for (const auto* from : sources) {
      if (const auto found = from->find(key); text == nullptr && found != from->end()) {
        text = &found->second;
      }
    }
    const std::optional<facets::Read> read = text != nullptr ? facets::read(*text) : std::nullopt;
    if (read.has_value() && read->model == model && facets::sameTolerance(read->tolerance, facets::componentTolerance)) {
      const std::optional<std::string> upgraded = model == current ? std::nullopt : facets::withModel(*text, current);
      document.facets_.emplace_back(upgraded ? current : model, poolKey(pool, upgraded ? *upgraded : *text));
    } else {
      const timing::Stage refused("facets.refused");
    }
  }
  document.contents_ = std::move(pool);
  document.splitOnBuild_ = !split;
  document.restore(file, lightweight);
  if (document.lightweight_) {
    // Kept to be seeded at the replay, and saved as read meanwhile.
    for (const auto& [saved, fresh] : rekeyed) {
      if (measures.is_object() && measures.contains(saved)) {
        document.deferredMeasures_[fresh] = measures[saved];
      }
    }
  } else {
    document.seedMeasures(measures, rekeyed);
  }
  document.renameClashingSketchNames();
  // A file written before parts had an identity gets one now.
  if (file.contains("id") && file["id"].is_string() && !file["id"].get<std::string>().empty()) {
    document.identity_ = file["id"].get<std::string>();
  }
  return document;
}

void Document::seedMeasures(const Json& measures, const std::map<std::string, std::string>& rekeyed) {
  if (!measures.is_object()) {
    return;
  }
  const auto number = [](const Json& object, const char* name) { return object.contains(name) && object.at(name).is_number(); };
  const auto count = [](const Json& object, const char* name) { return object.contains(name) && object.at(name).is_number_integer(); };
  for (const auto& [saved, fresh] : rekeyed) {
    const auto found = measures.find(saved);
    if (found == measures.end() || !found->is_object() || !found->contains("engine") || !found->at("engine").is_string() ||
        !found->contains("pieces") || !found->at("pieces").is_array()) {
      continue;
    }
    kernel::ImportedMeasures known{found->at("engine").get<std::string>(), {}};
    for (const Json& piece : found->at("pieces")) {
      // Fixed-point measures saved by earlier builds are left out, so the import measures exactly.
      if (!piece.is_object() || !number(piece, "volume") || !number(piece, "area") || !count(piece, "faces") || !count(piece, "edges") ||
          (piece.contains("approximate") && piece.at("approximate") == true)) {
        known.pieces.clear();
        break;
      }
      kernel::ShapeStats stats;
      stats.volume = piece.at("volume").get<double>();
      stats.area = piece.at("area").get<double>();
      stats.faces = piece.at("faces").get<int>();
      stats.edges = piece.at("edges").get<int>();
      known.pieces.push_back(stats);
    }
    if (known.pieces.empty()) {
      continue;
    }
    // Measures of another text are not taken: the key is that of the content the feature reads.
    for (const Feature& feature : features_) {
      const auto content = feature.params.find("content");
      if (readsShapes(feature.type) && feature.source && content != feature.params.end() && content->is_string() &&
          contents_.contains(fresh) && contents_.at(fresh) == content->get_ref<const std::string&>()) {
        kernel::seedMeasures(feature.source, known);
      }
    }
  }
}

// Against the part as it is just before the feature: what the feature was built on.
void Document::normaliseBefore(std::uint32_t featureId, Json& params) const {
  const auto index = indexOf(featureId);
  std::vector<Feature> features = features_;
  const auto state = replay::run(features, evaluated(), featureId);
  replay::normalise(features_[index].type, params, {state.bodies, state.curves, wcs_});
  replay::keyPoints(features_[index].type, params, &features_[index].params, features_);
}

std::vector<Body> Document::bodiesBefore(std::uint32_t featureId) const {
  exact();
  indexOf(featureId);
  std::vector<Feature> features = features_;
  std::vector<Body> bodies = std::move(replay::run(features, evaluated(), featureId).bodies);
  adorn(bodies);
  return bodies;
}

std::vector<Body> Document::preview(std::uint32_t featureId, const std::string& type, Json params) const {
  return std::move(previewWithTools(featureId, type, std::move(params)).bodies);
}

void Document::forgetPreview() const { previewCheckpoint_.reset(); }

Preview Document::previewWithTools(std::uint32_t featureId, const std::string& type, Json params) const {
  exact();
  std::vector<Feature> features = features_;
  std::size_t index = features.size();
  std::uint32_t last = current_;
  if (featureId == 0) {
    if (type == "rasterImage") {
      adoptImage(params);
    }
    replay::normalise(type, params, {bodies_, reference_.curves, wcs_});
    replay::keyPoints(type, params, nullptr, features_);
    Feature feature{nextFeature_, type, std::move(params), false, {}, Json::object()};
    if (current_ != 0) {
      index = indexOf(current_) + 1;
      last = nextFeature_;
    }
    features.insert(features.begin() + static_cast<std::ptrdiff_t>(index), std::move(feature));
  } else {
    index = indexOf(featureId);
    normaliseBefore(featureId, params);
    // As in `update`: a page editing a raster image or an imported body sends no file back.
    adoptImage(params);
    if (poolsContent(features[index].type) && params.is_object() && !params.contains("content") && features[index].params.contains("content")) {
      params["content"] = features[index].params["content"];
    }
    features[index].params = std::move(params);
  }
  const std::uint32_t previewed = features[index].id;
  const Expressions known = evaluated();
  const PreviewCheckpoint* resume = previewCheckpoint_ && previewCheckpoint_->holds(features_, index, known, last) ? previewCheckpoint_.get() : nullptr;
  std::shared_ptr<PreviewCheckpoint> taken;
  if (resume == nullptr) {
    taken = std::make_shared<PreviewCheckpoint>();
    taken->checkpoint.index = index;
  }
  auto state = replay::run(features, known, 0, last, previewed, resume != nullptr ? &resume->checkpoint : nullptr, taken ? &taken->checkpoint : nullptr);
  // A prefix that came out otherwise than in the document's own replay, a synchronous edit stopped by
  // the time limit for one, would be resumed with the document's errors: such a checkpoint is not kept.
  const bool asReplayed = std::equal(features_.begin(), features_.begin() + static_cast<std::ptrdiff_t>(index), features.begin(),
                                     [](const Feature& a, const Feature& b) { return a.error == b.error; });
  if (taken && asReplayed) {
    taken->before.assign(features_.begin(), features_.begin() + static_cast<std::ptrdiff_t>(index));
    taken->expressions = known;
    taken->last = last;
    previewCheckpoint_ = std::move(taken);
  }
  if (!features[index].error.empty()) {
    throw std::runtime_error(features[index].error);
  }
  // A raster image is drawn by the interface from its corners: it leaves nothing in the replay state.
  const bool drawn = state.points.contains(previewed) || state.curves.contains(previewed) || state.planes.contains(previewed) ||
                     state.axes.contains(previewed) || state.systems.contains(previewed) || features[index].type == "rasterImage";
  if (state.bodies.empty() && !drawn) {
    throw std::runtime_error("there is nothing to show yet");
  }
  Preview result;
  if (features[index].info.contains("failed")) {
    result.failed = features[index].info["failed"];
  }
  result.bodies = std::move(state.bodies);
  result.reference = replay::referenceOf(state, features);
  result.wcs = wcs_;
  if (const auto found = state.tools.find(previewed); found != state.tools.end()) {
    for (replay::ToolEntry& entry : found->second) {
      result.tools.push_back({"tool:" + std::to_string(result.tools.size() + 1), previewed, std::move(entry.tool)});
    }
  }
  for (kernel::Solid& solid : state.shown) {
    result.tools.push_back({"tool:" + std::to_string(result.tools.size() + 1), previewed, std::move(solid)});
  }
  return result;
}

Json Document::resolvePlane(Json plane, std::uint32_t beforeFeature) const {
  if (beforeFeature != 0) {
    indexOf(beforeFeature);
  }
  std::vector<Feature> features = features_;
  const Expressions known = evaluated();
  auto state = beforeFeature != 0 ? replay::run(features, known, beforeFeature) : replayToEnd(features, known);
  return replay::resolvePlane(std::move(plane), state, known, wcs_);
}

Json Document::projectOnSketch(const Json& params) const {
  const std::uint32_t beforeFeature = params.value("before", 0U);
  if (beforeFeature != 0) {
    indexOf(beforeFeature);
  }
  std::vector<Feature> features = features_;
  const Expressions known = evaluated();
  auto state = beforeFeature != 0 ? replay::run(features, known, beforeFeature) : replayToEnd(features, known);
  return replay::projectCurves(params, state, known, wcs_);
}

void Document::setWcs(const Json& params) {
  std::vector<Feature> features = features_;
  const Expressions known = evaluated();
  auto state = replay::run(features, known, 0, current_);
  const kernel::Frame frame = replay::resolveWcs(params, state, known, wcs_);
  Json before = snapshot();
  wcs_ = frame;
  record(std::move(before));
}

Wireframe Document::wireframe(std::uint32_t beforeFeature, double linearDeflection) const {
  exact();
  Wireframe result;
  if (beforeFeature == 0) {
    result = describe(reference_, bodies_, wcs_, linearDeflection);
  } else {
    indexOf(beforeFeature);
    std::vector<Feature> features = features_;
    auto state = replay::run(features, evaluated(), beforeFeature);
    const Reference reference = replay::referenceOf(state, features);
    result = describe(reference, state.bodies, wcs_, linearDeflection);
  }
  // DCS (0) is listed first while the part keeps it, also before any replay: a new part has no reference yet.
  Json kept = Json::array();
  if (absoluteCsys_) {
    const kernel::Frame absolute{};
    kept.push_back({{"feature", 0U}, {"origin", absolute.origin}, {"x", absolute.x}, {"y", absolute.y}, {"z", absolute.normal},
                    {"ref", {{"type", "feature"}, {"id", 0U}}}});
  }
  for (const Json& system : result.description["systems"]) {
    if (system.value("feature", 1U) != 0U) {
      kept.push_back(system);
    }
  }
  result.description["systems"] = std::move(kept);
  return result;
}

Json Document::extrudeDirection(std::uint32_t featureId, const Json& params) const {
  if (featureId != 0 && features_[indexOf(featureId)].type != "extrude") {
    throw std::invalid_argument("feature " + std::to_string(featureId) + " is not an extrusion");
  }
  const auto builds = [&](const Json& candidate) {
    try {
      preview(featureId, "extrude", candidate);
      return true;
    } catch (const kernel::GeometryFault&) {
      throw;
    } catch (const std::exception&) {
      return false;
    }
  };
  // Limits given as plain numbers are reversed by their signs, as they always
  // were; any other limit by turning the direction round.
  Json mirrored = params;
  const bool plain = (!params.contains("start") || params["start"].is_number()) && params.contains("end") &&
                     params["end"].is_number() && !params.contains("direction");
  if (plain) {
    mirrored["start"] = -params.value("start", 0.0);
    mirrored["end"] = -params["end"].get<double>();
  } else if (!params.contains("direction") || params["direction"] == "normal") {
    mirrored["direction"] = "reversed";
  } else if (params["direction"] == "reversed") {
    mirrored["direction"] = "normal";
  } else {
    mirrored["direction"]["reverse"] = !params["direction"].value("reverse", false);
  }
  const bool forward = builds(params);
  const bool backward = builds(mirrored);
  return {{"direction", forward == backward ? 0 : forward ? 1 : -1}, {"forward", forward}, {"backward", backward}};
}

Json Document::regions(std::uint32_t sketchId, const Json& curves) const {
  indexOf(sketchId);
  std::vector<Feature> features = features_;
  const Expressions known = evaluated();
  auto state = features.back().id == sketchId && current_ == 0 ? replayToEnd(features, known) : replay::run(features, known, 0, sketchId);
  Json params = {{"sketch", sketchId}};
  if (curves.is_array()) {
    params["curves"] = curves;
  }
  return replay::regionsOf(params, state);
}

Json Document::evaluate(const std::string& what, const Json& params) const {
  exact();
  if (what == "normal") {
    std::vector<Feature> copied = features_;
    const Expressions known = evaluated();
    auto state = replay::run(copied, known, 0, current_);
    Json face = params.value("normal", Json());
    if (!face.is_null()) {
      Json wrapped = {{"entity", std::move(face)}};
      replay::normalise("measure", wrapped, {state.bodies, state.curves, wcs_});
      face = wrapped["entity"];
    }
    const std::optional<std::array<double, 3>> at =
        params.contains("at") ? std::optional(params["at"].get<std::array<double, 3>>()) : std::nullopt;
    return replay::normalAt(face, at, state, known);
  }
  if (what != "point" && what != "axis" && what != "plane") {
    throw std::invalid_argument("a point, an axis, a plane or a normal can be evaluated");
  }
  std::vector<Feature> features = features_;
  const Expressions known = evaluated();
  if (params.contains("feature")) {
    const std::string type = what == "point" ? "point" : what == "plane" ? "datumPlane" : "datumAxis";
    Json own = params["feature"];
    replay::normalise(type, own, {bodies_, reference_.curves, wcs_});
    const std::uint32_t id = nextFeature_;
    const std::size_t index = current_ != 0 ? indexOf(current_) + 1 : features.size();
    features.insert(features.begin() + static_cast<std::ptrdiff_t>(index), Feature{id, type, std::move(own), false, {}, Json::object()});
    auto state = replay::run(features, known, 0, id);
    if (!features[index].error.empty()) {
      throw std::runtime_error(features[index].error);
    }
    if (what == "point" && state.points.contains(id)) {
      return {{"point", state.points.at(id)}};
    }
    if (what == "axis" && state.axes.contains(id)) {
      return {{"point", state.axes.at(id).point}, {"direction", state.axes.at(id).direction}};
    }
    if (what == "plane" && state.planes.contains(id)) {
      return replay::frameToJson(state.planes.at(id));
    }
    throw std::runtime_error("these parameters do not give " + std::string(what == "axis" ? "an axis" : what == "plane" ? "a plane" : "a point"));
  }
  auto state = replay::run(features, known, 0, current_);
  Json wrapped = {{"entity", params.at(what)}};
  replay::normalise("measure", wrapped, {state.bodies, state.curves, wcs_});
  return replay::evaluate(what, wrapped["entity"], state, known);
}

namespace {

// Measure Body on `bodies`: the mass properties of the one named, or of the only one.
Json measureBody(const std::vector<Body>& bodies, const Json& params) {
  const auto named = [&](const std::string& wanted) -> const Body* {
    const auto found = std::find_if(bodies.begin(), bodies.end(), [&](const Body& body) { return body.name == wanted; });
    return found == bodies.end() ? nullptr : &*found;
  };
  const kernel::Solid* solid = nullptr;
  std::string name;
  if (params.contains("body")) {
    const Body* found = named(params["body"].is_string() ? params["body"].get<std::string>() : std::to_string(params["body"].get<std::uint32_t>()));
    solid = found != nullptr ? &found->solid : nullptr;
    name = found != nullptr ? found->name : "";
  } else if (bodies.size() == 1) {
    solid = &bodies.front().solid;
    name = bodies.front().name;
  }
  if (solid == nullptr) {
    throw std::invalid_argument(bodies.empty() ? "there is no body to measure" : "the body to measure must be named");
  }
  // The density asked for, else that of the body or its material, else the default steel.
  const Body* measuredBody = named(name);
  const double held = measuredBody != nullptr ? measuredBody->density : 0.0;
  const double density = params.value("density", held > 0.0 ? held : defaultDensity);
  const auto properties = solid->massProperties();
  const auto& moments = properties.principalMoments;
  Json inertia = Json::array();
  for (const auto& row : properties.inertia) {
    inertia.push_back({row[0] * density, row[1] * density, row[2] * density});
  }
  // About the origin of the world, by the theorem of parallel axes. The
  // moments of a sheet are those of its area: so is what the theorem adds.
  const double measure = solid->sheet() ? properties.area : properties.volume;
  const double mass = properties.volume * density;
  const auto& c = properties.centroid;
  const double square = c[0] * c[0] + c[1] * c[1] + c[2] * c[2];
  Json atOrigin = Json::array();
  for (std::size_t row = 0; row < 3; ++row) {
    Json line = Json::array();
    for (std::size_t column = 0; column < 3; ++column) {
      line.push_back(density * (properties.inertia[row][column] + measure * ((row == column ? square : 0.0) - c[row] * c[column])));
    }
    atOrigin.push_back(std::move(line));
  }
  const auto gyration = [&](double moment) { return measure > 0.0 ? std::sqrt(moment / measure) : 0.0; };
  Json measured = {{"kind", solid->sheet() ? "sheet" : "solid"},
                   {"volume", properties.volume},
                   {"area", properties.area},
                   {"centroid", properties.centroid},
                   {"density", density},
                   {"mass", mass},
                   {"principalMoments", {moments[0] * density, moments[1] * density, moments[2] * density}},
                   {"principalAxes", properties.principalAxes},
                   {"radiiOfGyration", {gyration(moments[0]), gyration(moments[1]), gyration(moments[2])}},
                   {"inertia", std::move(inertia)},
                   {"inertiaAtOrigin", std::move(atOrigin)}};
  const auto corners = solid->box();
  measured["box"] = {{corners[0][0], corners[0][1], corners[0][2]}, {corners[1][0], corners[1][1], corners[1][2]}};
  if (params.value("unified", false)) {
    const auto unified = solid->unified();
    measured["unified"] = {{"faces", unified.faces}, {"edges", unified.edges}, {"seams", unified.seams}};
  }
  if (measuredBody != nullptr && !measuredBody->material.empty()) {
    measured["material"] = measuredBody->material;
    measured["materialSource"] = measuredBody->materialSource;
  }
  measured["densitySource"] = params.contains("density")                                  ? "given"
                              : measuredBody != nullptr && !measuredBody->densitySource.empty() ? measuredBody->densitySource
                                                                                                : "default";
  if (measuredBody != nullptr && measuredBody->facet) {
    // Volume and area on the triangles; a mesh that is not closed has an area and no volume, nor a mass.
    const kernel::FacetMeasures triangles = solid->triangleMeasures();
    measured["kind"] = "facet";
    measured["triangles"] = triangles.triangles;
    measured["closed"] = triangles.closed;
    measured["area"] = triangles.area;
    measured["box"] = triangles.box;
    if (triangles.closed) {
      measured["volume"] = triangles.volume;
      measured["mass"] = triangles.volume * density;
    } else {
      measured.erase("volume");
      measured.erase("mass");
    }
  }
  return measured;
}

// Several bodies, by `measure.body` with `bodies` or by `measure.bodies`: each body as Measure Body reads it
// alone (its density, a facet body's triangles), then the set about its centre of mass.
Json measureSet(const std::vector<Body>& bodies, const Json& params) {
  const Json& names = params.at("bodies");
  if (!names.is_array() || names.empty()) {
    throw std::invalid_argument("select a body to measure");
  }
  std::vector<mass::Piece> pieces;
  Json each = Json::array();
  std::set<std::string> taken;
  for (const Json& wanted : names) {
    const std::string name = wanted.is_string() ? wanted.get<std::string>() : std::to_string(wanted.get<std::uint32_t>());
    if (!taken.insert(name).second) {
      continue;
    }
    if (std::none_of(bodies.begin(), bodies.end(), [&](const Body& body) { return body.name == name; })) {
      throw std::invalid_argument("the part has no body " + name);
    }
    Json one = params;
    one.erase("bodies");
    one["body"] = name;
    const Json found = measureBody(bodies, one);
    mass::Piece piece;
    piece.mass = found.value("mass", 0.0);
    piece.volume = found.value("volume", 0.0);
    piece.area = found.at("area").get<double>();
    piece.centre = found.at("centroid").get<mass::Vec3>();
    // The moments of a sheet are those of its area, which a sum of masses cannot take: it adds its area alone.
    if (found["kind"] != "sheet") {
      piece.inertia = found.at("inertia").get<mass::Matrix>();
    }
    pieces.push_back(piece);
    each.push_back({{"body", name}, {"volume", piece.volume}, {"area", piece.area}, {"mass", piece.mass}, {"densitySource", found["densitySource"]}});
  }
  Json measured = mass::combined(pieces);
  measured["kind"] = "set";
  measured["each"] = std::move(each);
  return measured;
}

}  // namespace

Json curvatureMeasure(const kernel::Pick& entity, const Json& params);
Json continuityMeasure(const Json& params, const std::function<kernel::Pick(const Json&)>& pickOf);
Json deviationMeasure(const Json& params, const std::function<kernel::Pick(const Json&)>& pickOf);

Json Document::measure(const std::string& what, const Json& params) const {
  exact();
  const auto before = params.value("before", 0U);
  // The bodies of the current state are kept built and adorned: replaying the whole part to
  // read the mass of one of them took seconds on a part of some size.
  if ((what == "body" || what == "bodies") && before == 0) {
    return params.contains("bodies") ? measureSet(bodies_, params) : measureBody(bodies_, params);
  }
  if (before != 0) {
    indexOf(before);
  }
  std::vector<Feature> features = features_;
  const Expressions known = evaluated();
  auto state = replay::run(features, known, before, before != 0 ? 0 : current_);
  adorn(state.bodies);
  return measureIn(what, params, state, known);
}

Json Document::measureIn(const std::string& what, const Json& params, replay::State& state, const Expressions& known) {
  const auto pick = [&](const char* key) { return replay::pickOf(params.at(key), state, known); };
  if (what == "distance") {
    const auto distance = kernel::measureDistance(pick("a"), pick("b"));
    return {{"distance", distance.value}, {"pointA", distance.a}, {"pointB", distance.b}};
  }
  if (what == "angle") {
    return {{"angle", kernel::measureAngle(pick("a"), pick("b"))}};
  }
  if (what == "between") {
    return measureBetween(params, [&](const Json& entity) { return replay::pickOf(entity, state, known); });
  }
  if (what == "body" || what == "bodies") {
    return params.contains("bodies") ? measureSet(state.bodies, params) : measureBody(state.bodies, params);
  }
  if (what == "axis") {
    const auto found = replay::pickOf({{"type", "axis"}, {"of", params.at("entity")}}, state, known);
    if (found.axis) {
      return {{"point", found.axis->point}, {"direction", found.axis->direction}};
    }
    return {{"centre", found.point}};
  }
  const auto pickOf = [&](const Json& ref) { return replay::pickOf(ref, state, known); };
  if (what == "continuity") return continuityMeasure(params, pickOf);
  if (what == "deviation") return deviationMeasure(params, pickOf);
  const kernel::Pick entity = pick("entity");
  if (what == "curvature") {
    return curvatureMeasure(entity, params);
  }
  if (entity.curve != nullptr && entity.kind == kernel::EntityKind::Edge && what == "length") {
    return {{"length", entity.id != 0 ? entity.curve->edgeGeometry(entity.id).length : entity.curve->length()}};
  }
  if (entity.curve != nullptr && entity.kind == kernel::EntityKind::Edge && what == "radius") {
    const bool one = entity.id != 0 || entity.curve->edgeNames().size() == 1;
    const auto edge = one ? entity.curve->edgeGeometry(entity.id != 0 ? entity.id : 1) : kernel::EdgeGeometry{};
    if (edge.kind != kernel::EdgeGeometry::Kind::Circle) {
      throw std::runtime_error("a radius is measured on a cylindrical or spherical face, or on a circular edge");
    }
    return {{"radius", edge.radius}, {"diameter", 2.0 * edge.radius}};
  }
  if (entity.solid == nullptr) {
    throw std::invalid_argument(std::string(entity.curve != nullptr || entity.plane || entity.axis ? "this" : "a point") + " has no " + what);
  }
  if (what == "radius") {
    double radius = 0.0;
    if (entity.kind == kernel::EntityKind::Face) {
      const auto face = entity.solid->faceGeometry(entity.id);
      radius = face.kind == kernel::FaceGeometry::Kind::Cylinder || face.kind == kernel::FaceGeometry::Kind::Sphere ? face.radius : 0.0;
    } else if (entity.kind == kernel::EntityKind::Edge) {
      const auto edge = entity.solid->edgeGeometry(entity.id);
      radius = edge.kind == kernel::EdgeGeometry::Kind::Circle ? edge.radius : 0.0;
    }
    if (!(radius > 0.0)) {
      throw std::runtime_error("a radius is measured on a cylindrical or spherical face, or on a circular edge");
    }
    return {{"radius", radius}, {"diameter", 2.0 * radius}};
  }
  if (what == "length") {
    if (entity.kind != kernel::EntityKind::Edge) {
      throw std::invalid_argument("a length is measured on an edge");
    }
    return {{"length", entity.solid->edgeGeometry(entity.id).length}};
  }
  if (what == "area") {
    if (entity.kind != kernel::EntityKind::Face) {
      throw std::invalid_argument("an area is measured on a face");
    }
    return {{"area", entity.solid->faceGeometry(entity.id).area}};
  }
  throw std::invalid_argument("unknown measurement: " + what);
}

}  // namespace model

namespace model {

namespace {

// The value of a measurement as `Expression::measure` describes it.
double measuredValue(const Json& measure, replay::State& state, const Expressions& known) {
  double sum = 0.0;
  for (const Json& term : measure.at("terms")) {
    const Json found = Document::measureIn(term.at("what").get<std::string>(), term.at("params"), state, known);
    const Json::json_pointer key(term.at("key").get<std::string>());
    if (!found.contains(key) || !found.at(key).is_number()) {
      throw std::runtime_error("this measurement gives no " + key.to_string());
    }
    sum += found.at(key).get<double>();
  }
  return sum;
}

// A measured value written as a formula: lengths in millimetres whatever the units of the part.
std::string measuredFormula(double value, const std::string& unit) {
  std::ostringstream text;
  text.precision(12);
  text << value;
  return unit == "length" ? text.str() + "[mm]" : text.str();
}

// The point of a measured point expression: the three numbers its one term gives at its key.
std::array<double, 3> measuredPoint(const Json& measure, replay::State& state, const Expressions& known) {
  const Json& terms = measure.at("terms");
  if (terms.size() != 1) {
    throw std::invalid_argument("a measured point has one term");
  }
  const Json found = Document::measureIn(terms[0].at("what").get<std::string>(), terms[0].at("params"), state, known);
  const Json::json_pointer key(terms[0].at("key").get<std::string>());
  if (!found.contains(key) || !found.at(key).is_array() || found.at(key).size() != 3 ||
      !std::all_of(found.at(key).begin(), found.at(key).end(), [](const Json& c) { return c.is_number(); })) {
    throw std::runtime_error("this measurement gives no point at " + key.to_string());
  }
  return found.at(key).get<std::array<double, 3>>();
}

std::string pointFormula(const std::array<double, 3>& at) {
  std::ostringstream text;
  text.precision(12);
  text << "point(" << at[0] << ", " << at[1] << ", " << at[2] << ")";
  return text.str();
}

}  // namespace

bool Document::measuresComponents(const Json& measure) {
  const Json terms = measure.is_object() ? measure.value("terms", Json::array()) : Json::array();
  return std::any_of(terms.begin(), terms.end(), [](const Json& term) { return term.is_object() && term.value("params", Json::object()).contains("occurrences"); });
}

std::string Document::addMeasuredExpression(const std::string& name, const std::string& unit, Json measure, bool associative, std::optional<double> elsewhere,
                                            const std::string& type) {
  exact();
  checkUnit(unit);
  if (type != "number" && type != "point") {
    throw std::invalid_argument("a measured expression is a number or a point");
  }
  if (!measure.is_object() || !measure.contains("terms") || !measure["terms"].is_array() || measure["terms"].empty()) {
    throw std::invalid_argument("a measured expression needs the terms of its measurement");
  }
  for (const Json& term : measure["terms"]) {
    if (!term.is_object() || !term.contains("what") || !term.contains("params") || !term.contains("key")) {
      throw std::invalid_argument("a term of a measured expression needs what, params and key");
    }
  }
  const bool point = type == "point";
  if (point && elsewhere) {
    throw std::invalid_argument("a measured point reads bodies of this part");
  }
  std::string formula;
  if (elsewhere) {
    formula = measuredFormula(*elsewhere, unit);
    // The components are measured as the assembly stands: no timestamp of this part's history applies.
    measure.erase("fixed");
  } else {
    std::vector<Feature> features = features_;
    const Expressions known = evaluated();
    auto state = replay::run(features, known, 0, current_);
    adorn(state.bodies);
    for (Json& term : measure["terms"]) {
      replay::normalise("measure", term["params"], {state.bodies, state.curves, wcs_});
    }
    formula = point ? pointFormula(measuredPoint(measure, state, known)) : measuredFormula(measuredValue(measure, state, known), unit);
  }
  std::string chosen = name;
  if (chosen.empty()) {
    std::uint32_t highest = 0;
    for (const Expression& expression : expressions()) {
      const std::string& held = expression.name;
      if (held.size() > 1 && held.size() < 10 && (held[0] == 'p' || held[0] == 'P') && std::all_of(held.begin() + 1, held.end(), [](char c) { return c >= '0' && c <= '9'; })) {
        highest = std::max(highest, static_cast<std::uint32_t>(std::stoul(held.substr(1))));
      }
    }
    chosen = "p" + std::to_string(highest + 1);
  }
  Expression made{chosen, formula, point ? "length" : unit};
  made.type = type;
  const bool fixed = measure.value("fixed", false);
  measure.erase("fixed");
  if (const std::uint32_t last = current_ != 0 ? current_ : (features_.empty() ? 0 : features_.back().id); fixed && last != 0) {
    measure["timestamp"] = last;
  }
  if (associative) {
    made.measure = measure.dump();
  }
  addExpression(made);
  return chosen;
}

bool Document::settleMeasured(const std::map<std::string, double>& values, const std::map<std::string, std::string>& errors,
                              const std::map<std::uint32_t, Json>& points) {
  bool changed = !points.empty();
  for (Expression& expression : expressions_) {
    if (const auto failed = errors.find(expression.name); failed != errors.end()) {
      measureErrors_[expression.name] = failed->second;
    }
    const auto found = values.find(expression.name);
    if (found == values.end()) {
      continue;
    }
    measureErrors_.erase(expression.name);
    if (std::abs(found->second - std::stod(expression.formula)) <= 1e-9 * std::max(1.0, std::abs(found->second))) {
      continue;
    }
    expression.formula = measuredFormula(found->second, expression.unit);
    changed = true;
  }
  if (changed) {
    // A replay by `settle` does not run `remeasure`: the errors just written stay.
    settle(points);
  }
  return changed;
}

bool Document::remeasure(replay::State& state, bool write) {
  measureErrors_.clear();
  if (std::none_of(expressions_.begin(), expressions_.end(), [](const Expression& e) { return !e.measure.empty(); })) {
    return false;
  }
  adorn(state.bodies);
  const Expressions known = evaluated();
  const auto position = [this](std::uint32_t id) {
    return std::find_if(features_.begin(), features_.end(), [id](const Feature& f) { return f.id == id; }) - features_.begin();
  };
  // A measure fixed at a feature is taken on the part as that feature left it, or as the rollback left it before.
  std::map<std::uint32_t, replay::State> fixedAt;
  const auto stateOf = [&](const Json& measure) -> replay::State& {
    const std::uint32_t at = measure.value("timestamp", 0U);
    if (at == 0 || (current_ != 0 && position(current_) <= position(at))) {
      return state;
    }
    if (position(at) == static_cast<std::ptrdiff_t>(features_.size())) {
      throw std::runtime_error("the feature it is fixed at is deleted");
    }
    auto found = fixedAt.find(at);
    if (found == fixedAt.end()) {
      std::vector<Feature> features = features_;
      replay::State reached = replay::run(features, known, 0, at);
      adorn(reached.bodies);
      found = fixedAt.emplace(at, std::move(reached)).first;
    }
    return found->second;
  };
  bool read = false;
  for (Expression& expression : expressions_) {
    if (expression.measure.empty()) {
      continue;
    }
    try {
      const Json measure = Json::parse(expression.measure);
      if (measuresComponents(measure)) {
        continue;
      }
      if (expression.type == "point") {
        const auto at = measuredPoint(measure, stateOf(measure), known);
        const auto held = known.tripleOf(expression.name, "point");
        const auto same = [&](std::size_t k) { return std::abs(at.at(k) - held.at(k)) <= 1e-9 * std::max(1.0, std::abs(at.at(k))); };
        if (same(0) && same(1) && same(2)) {
          continue;
        }
        if (!write) {
          measureErrors_[expression.name] = "it changes what it measures";
          continue;
        }
        expression.formula = pointFormula(at);
        read = read || !featuresUsing(features_, expression.name).empty() || !expressionsUsing(expressions_, expression.name).empty();
        continue;
      }
      const double value = measuredValue(measure, stateOf(measure), known);
      // The formula is a number written by `measuredFormula`; `stod` stops at its unit.
      const double held = std::stod(expression.formula);
      if (std::abs(value - held) <= 1e-9 * std::max(1.0, std::abs(value))) {
        continue;
      }
      if (!write) {
        // Measured on the part its own value has just rebuilt: the value drives what it measures.
        measureErrors_[expression.name] = "it changes what it measures";
        continue;
      }
      expression.formula = measuredFormula(value, expression.unit);
      read = read || !featuresUsing(features_, expression.name).empty() || !expressionsUsing(expressions_, expression.name).empty();
    } catch (const std::exception& error) {
      measureErrors_[expression.name] = error.what();
    }
  }
  return read;
}

}  // namespace model
