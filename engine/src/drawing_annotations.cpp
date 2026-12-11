// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "drawing_annotations.hpp"

#include "drawing_crosshatch.hpp"
#include "drawing_holes.hpp"
#include "drawing_lists.hpp"
#include "drawing_table.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <map>
#include <numbers>
#include <numeric>
#include <optional>
#include <set>
#include <stdexcept>
#include <string>
#include <vector>

namespace model::drawing {

namespace {

using Point = std::array<double, 2>;

constexpr std::array<const char*, 13> kinds{"note",       "featureControlFrame", "datumFeature", "datumTarget",        "surfaceFinish",        "weld",   "centerMark",
                                            "centerline", "centerline3d",        "boltCircle",   "circularCenterline", "symmetricalCenterline", "balloon"};
// Aligned Centerlines: the coaxial faces one 3D centreline runs along.
constexpr std::size_t mostCoaxial = 64;
constexpr std::size_t mostOnCircle = 32;
// How far a centre may lie off the circle through the first three of a bolt circle, in millimetres of the view.
constexpr double onCircleTolerance = 1e-4;
constexpr std::array<const char*, 14> characteristics{"straightness", "flatness",       "circularity",   "cylindricity",   "lineProfile",
                                                      "surfaceProfile", "parallelism",  "perpendicularity", "angularity", "position",
                                                      "concentricity",  "symmetry",     "circularRunout",  "totalRunout"};
constexpr std::array<const char*, 4> formCharacteristics{"straightness", "flatness", "circularity", "cylindricity"};
// ASME Y14.5 composite frames, which Monge3D offers beside ISO 1101's stacked ones.
constexpr std::array<const char*, 3> compositeCharacteristics{"position", "lineProfile", "surfaceProfile"};
// The rows of a frame below its first one.
constexpr std::size_t mostSegments = 3;
constexpr double mostTargetDrawn = 1000.0;
// The fields a row of a frame has, the first row holding them at the top level.
constexpr std::array<const char*, 9> rowKeys{"characteristic", "zone", "tolerance", "unequal", "cz", "material", "freeState", "projected", "datums"};
constexpr std::array<const char*, 8> weldSymbols{"fillet", "squareButt", "singleV", "singleBevel", "singleU", "spot", "plug", "seam"};
constexpr std::array<const char*, 7> lays{"parallel", "perpendicular", "crossed", "multidirectional", "circular", "radial", "particulate"};
constexpr std::size_t mostLeaders = 8;
constexpr std::size_t longestNote = 1024;
constexpr std::size_t mostNoteLines = 32;
constexpr double tiny = 1e-9;
// The sine of the angle under which two lines are taken to be parallel, as for dimensions.
constexpr double angularTolerance = 1e-6;

template <std::size_t N>
bool oneOf(const std::array<const char*, N>& names, const std::string& value) {
  return std::any_of(names.begin(), names.end(), [&](const char* name) { return value == name; });
}

Point pointFrom(const Json& value, const char* what) {
  if (!value.is_array() || value.size() != 2 || !value[0].is_number() || !value[1].is_number() || !std::isfinite(value[0].get<double>()) ||
      !std::isfinite(value[1].get<double>()) || std::abs(value[0].get<double>()) > 1e6 || std::abs(value[1].get<double>()) > 1e6) {
    throw std::invalid_argument(std::string(what) + " is [x, y] in millimetres");
  }
  return {value[0].get<double>(), value[1].get<double>()};
}

std::uint32_t idOf(const Json& value, const char* what) {
  if (!value.is_number_unsigned() || value.get<std::uint64_t>() == 0 || value.get<std::uint64_t>() > 0xffffffffULL) {
    throw std::invalid_argument(std::string(what) + " is a whole number above 0");
  }
  return value.get<std::uint32_t>();
}

// A text of 1 to `longest` characters (code points), without control characters but line breaks when `lines` allows them.
std::string textFrom(const Json& value, const char* what, std::size_t longest, std::size_t lines) {
  if (!value.is_string() || value.get<std::string>().empty()) {
    throw std::invalid_argument(std::string(what) + " is a text of 1 to " + std::to_string(longest) + " characters");
  }
  const std::string text = value.get<std::string>();
  std::size_t points = 0;
  std::size_t breaks = 0;
  for (const char c : text) {
    const auto u = static_cast<unsigned char>(c);
    points += (u & 0xC0U) != 0x80U ? 1 : 0;
    breaks += c == '\n' ? 1 : 0;
    if (u < 0x20 && c != '\n') {
      throw std::invalid_argument(std::string(what) + " holds no control character");
    }
  }
  if (points > longest) {
    throw std::invalid_argument(std::string(what) + " is a text of 1 to " + std::to_string(longest) + " characters");
  }
  if (breaks + 1 > lines) {
    throw std::invalid_argument(std::string(what) + (lines == 1 ? " is one line" : " has at most " + std::to_string(lines) + " lines"));
  }
  return text;
}

// A decimal number as written in a frame or symbol: digits with one point at most, as typed, so that 0.050 stays 0.050.
std::string decimalFrom(const Json& value, const char* what) {
  const std::string text = value.is_string() ? value.get<std::string>() : "";
  const bool digits = !text.empty() && text.size() <= 16 && std::count(text.begin(), text.end(), '.') <= 1 && text.front() != '.' && text.back() != '.' &&
                      std::all_of(text.begin(), text.end(), [](char c) { return c == '.' || (c >= '0' && c <= '9'); });
  if (!digits) {
    throw std::invalid_argument(std::string(what) + " is a decimal number such as 0.05, written as a text");
  }
  return text;
}

bool flagFrom(const Json& value, const char* what) {
  if (!value.is_boolean()) {
    throw std::invalid_argument(std::string(what) + " is true or false");
  }
  return value.get<bool>();
}

std::string nameFrom(const Json& value, const char* what, std::initializer_list<const char*> names) {
  if (!value.is_string() || std::none_of(names.begin(), names.end(), [&](const char* name) { return value == name; })) {
    std::string list;
    for (const char* name : names) {
      list += (list.empty() ? "" : ", ") + std::string(*name == '\0' ? "\"\"" : name);
    }
    throw std::invalid_argument(std::string(what) + " is one of " + list);
  }
  return value.get<std::string>();
}

std::string letterFrom(const Json& value, const char* what, std::size_t longest, bool hyphen) {
  const std::string text = value.is_string() ? value.get<std::string>() : "";
  if (text.empty() || text.size() > longest ||
      !std::all_of(text.begin(), text.end(), [&](char c) { return (c >= 'A' && c <= 'Z') || (hyphen && c == '-'); }) || text.front() == '-' || text.back() == '-') {
    throw std::invalid_argument(std::string(what) + " is 1 to " + std::to_string(longest) + " capital letters");
  }
  return text;
}

double numberFrom(const Json& value, const char* what, double low, double high) {
  if (!value.is_number() || !std::isfinite(value.get<double>()) || value.get<double>() < low || value.get<double>() > high) {
    throw std::invalid_argument(std::string(what) + " is a number from " + display::number(low) + " to " + display::number(high));
  }
  return value.get<double>();
}

// The fields of each kind: `parse` checks one, `required` says whether it must be there.
struct Field {
  const char* key;
  bool required;
};

std::vector<Field> fieldsOf(const std::string& kind) {
  if (kind == "note") {
    return {{"text", true}, {"height", false}, {"underline", false}, {"align", false}};
  }
  if (kind == "featureControlFrame") {
    return {{"characteristic", true}, {"zone", false},      {"tolerance", true}, {"unequal", false},   {"cz", false},       {"material", false},
            {"freeState", false},     {"projected", false}, {"datums", false},   {"composite", false}, {"segments", false}, {"between", false},
            {"around", false}};
  }
  if (kind == "datumTarget") {
    return {{"letter", true}, {"number", true}, {"target", true}, {"area", false}, {"width", false}, {"height", false}, {"hatched", false}};
  }
  if (kind == "datumFeature") {
    return {{"letter", true}, {"filled", false}};
  }
  if (kind == "surfaceFinish") {
    return {{"symbol", true}, {"ra", false}, {"allAround", false}, {"lay", false}, {"process", false}};
  }
  if (kind == "weld") {
    return {{"symbol", true},     {"side", false},      {"size", false},        {"length", false},     {"field", false},
            {"allAround", false}, {"process", false},   {"otherSymbol", false}, {"otherSize", false}, {"otherLength", false}};
  }
  if (kind == "balloon") {
    return {{"shape", false}, {"stack", false}, {"stackDirection", false}, {"stackSpacing", false}};
  }
  if (kind == "boltCircle" || kind == "circularCenterline") {
    return {{"extension", false}, {"full", false}};
  }
  return {{"extension", false}};
}

// A field of a datum target (ISO 5459): its sizes are millimetres of the model, written as typed, drawn at the scale of the view.
Json targetFieldFrom(const std::string& key, const Json& value) {
  if (key == "letter") {
    return letterFrom(value, "the letter of a datum target", 2, false);
  }
  if (key == "number") {
    if (!value.is_number_integer() || value.get<std::int64_t>() < 1 || value.get<std::int64_t>() > 99) {
      throw std::invalid_argument("the number of a datum target is a whole number from 1 to 99");
    }
    return value;
  }
  if (key == "target") {
    return nameFrom(value, "a datum target", {"point", "line", "area"});
  }
  if (key == "area") {
    return nameFrom(value, "the shape of a datum target area", {"circle", "rectangle"});
  }
  if (key == "hatched") {
    return flagFrom(value, "hatched");
  }
  std::string text = decimalFrom(value, key == "width" ? "the size of a datum target, in millimetres," : "the height of a rectangular datum target, in millimetres,");
  if (std::stod(text) <= 0.0 || std::stod(text) > 1e4) {
    throw std::invalid_argument("the sizes of a datum target are above 0 and at most 10000 mm");
  }
  return text;
}

Json segmentFrom(const Json& value);

Json fieldFrom(const std::string& kind, const std::string& key, const Json& value) {
  if (kind == "datumTarget") {
    return targetFieldFrom(key, value);
  }
  if (key == "segments") {
    if (!value.is_array() || value.empty() || value.size() > mostSegments) {
      throw std::invalid_argument("the rows of a frame below its first are a list of 1 to 3 {characteristic?, tolerance, ...}");
    }
    Json out = Json::array();
    for (const Json& one : value) {
      out.push_back(segmentFrom(one));
    }
    return out;
  }
  if (key == "unequal") {
    // ISO 1101 UZ: a signed offset of the zone, kept with its sign, + when none was typed.
    const std::string text = value.is_string() ? value.get<std::string>() : "";
    const bool sign = !text.empty() && (text.front() == '+' || text.front() == '-');
    const std::string digits = decimalFrom(Json(sign ? text.substr(1) : text), "the offset of a specified offset zone (UZ)");
    return (sign && text.front() == '-' ? "-" : "+") + digits;
  }
  if (key == "projected") {
    // Empty: the projected length is given by a dimension of the view, as ISO 1101 also allows.
    return value == "" ? Json("") : Json(decimalFrom(value, "the length of a projected tolerance zone (P)"));
  }
  if (key == "cz" || key == "freeState" || key == "composite") {
    return flagFrom(value, key.c_str());
  }
  if (key == "around") {
    return nameFrom(value, "the mark on the leader", {"allAround", "allOver"});
  }
  if (key == "between") {
    if (!value.is_object() || value.size() != 2 || !value.contains("from") || !value.contains("to")) {
      throw std::invalid_argument("a between indicator is {from, to}, the letters of two points or lines of the feature");
    }
    Json out = {{"from", letterFrom(value["from"], "the first letter of a between indicator", 2, false)},
                {"to", letterFrom(value["to"], "the second letter of a between indicator", 2, false)}};
    if (out["from"] == out["to"]) {
      throw std::invalid_argument("a between indicator joins two different letters");
    }
    return out;
  }
  if (key == "text") {
    return textFrom(value, "the text of a note", longestNote, mostNoteLines);
  }
  if (key == "height") {
    return numberFrom(value, "the height of a note", 1.0, 50.0);
  }
  if (key == "underline") {
    return flagFrom(value, "the underline of a note");
  }
  if (key == "align") {
    return nameFrom(value, "the alignment of a note", {"left", "center", "right"});
  }
  if (key == "characteristic") {
    if (!value.is_string() || !oneOf(characteristics, value.get<std::string>())) {
      throw std::invalid_argument("the characteristic of a feature control frame is one of the 14 of ISO 1101, such as flatness or position");
    }
    return value;
  }
  if (key == "zone") {
    return nameFrom(value, "the tolerance zone shape", {"", "diameter", "sphericalDiameter"});
  }
  if (key == "tolerance") {
    return decimalFrom(value, "the tolerance value of a feature control frame");
  }
  if (key == "material") {
    return nameFrom(value, "a material condition", {"", "M", "L"});
  }
  if (key == "datums") {
    if (!value.is_array() || value.size() > 3) {
      throw std::invalid_argument("a feature control frame has up to three datums, each {letter, modifier?}");
    }
    Json datums = Json::array();
    for (const Json& datum : value) {
      if (!datum.is_object() || !datum.contains("letter")) {
        throw std::invalid_argument("a datum of a feature control frame is {letter, modifier?}");
      }
      Json one = {{"letter", letterFrom(datum["letter"], "a datum of a feature control frame", 5, true)}};
      for (const auto& [name, field] : datum.items()) {
        if (name != "letter" && name != "modifier") {
          throw std::invalid_argument("a datum of a feature control frame has no " + name);
        }
      }
      if (datum.contains("modifier") && datum["modifier"] != "") {
        one["modifier"] = nameFrom(datum["modifier"], "a datum modifier", {"M", "L"});
      }
      datums.push_back(std::move(one));
    }
    return datums;
  }
  if (key == "letter") {
    return letterFrom(value, "the letter of a datum feature", 2, false);
  }
  if (key == "filled" || key == "allAround" || key == "field" || key == "full") {
    return flagFrom(value, key.c_str());
  }
  if (key == "symbol" && kind == "surfaceFinish") {
    return nameFrom(value, "a surface finish symbol", {"basic", "removal", "noRemoval"});
  }
  if (key == "symbol" || key == "otherSymbol") {
    if (!value.is_string() || !oneOf(weldSymbols, value.get<std::string>())) {
      throw std::invalid_argument("a weld symbol is fillet, squareButt, singleV, singleBevel, singleU, spot, plug or seam");
    }
    return value;
  }
  if (key == "ra") {
    return decimalFrom(value, "the Ra of a surface finish, in micrometres,");
  }
  if (key == "lay") {
    if (!value.is_string() || !oneOf(lays, value.get<std::string>())) {
      throw std::invalid_argument("the lay of a surface is parallel, perpendicular, crossed, multidirectional, circular, radial or particulate");
    }
    return value;
  }
  if (key == "process" && kind == "surfaceFinish") {
    return textFrom(value, "the manufacturing method of a surface finish", 32, 1);
  }
  if (key == "process") {
    return textFrom(value, "the welding process", 16, 1);
  }
  if (key == "stack" && kind == "balloon") {
    // Made into occurrence paths by `stackBalloon`, which knows the parts list.
    if (!value.is_array() || value.size() > 8) {
      throw std::invalid_argument("the stack of a balloon is a list of at most 8 components, each a path or {reference}");
    }
    return value;
  }
  if (key == "stackDirection" && kind == "balloon") {
    return nameFrom(value, "the direction of a stack of balloons", {"right", "left", "up", "down"});
  }
  if (key == "stackSpacing" && kind == "balloon") {
    return numberFrom(value, "the spacing of a stack of balloons", 0.0, 50.0);
  }
  if (key == "shape" && kind == "balloon") {
    return nameFrom(value, "the shape of a balloon", {"circle", "square", "hexagon", "triangle", "dividedCircle"});
  }
  if (key == "side") {
    return nameFrom(value, "the side of a weld", {"arrow", "other", "both"});
  }
  if (key == "size" || key == "length" || key == "otherSize" || key == "otherLength") {
    return textFrom(value, key == "size" || key == "otherSize" ? "the size of a weld" : "the length of a weld", 16, 1);
  }
  return numberFrom(value, "the extension of a centre line", 0.0, 50.0);
}

// A row of a frame below its first: the fields of a row, false flags and empty choices left out as in the first row.
Json segmentFrom(const Json& value) {
  if (!value.is_object() || !value.contains("tolerance")) {
    throw std::invalid_argument("a row of a frame is {characteristic?, zone?, tolerance, unequal?, cz?, material?, freeState?, projected?, datums?}");
  }
  Json row = Json::object();
  for (const auto& [key, field] : value.items()) {
    if (!oneOf(rowKeys, key)) {
      throw std::invalid_argument("a row of a frame has no " + key);
    }
    if (field.is_null() || field == false || (field == "" && key != "projected") || (key == "datums" && field.empty())) {
      continue;
    }
    row[key] = fieldFrom("featureControlFrame", key, field);
  }
  if (!row.contains("tolerance")) {
    throw std::invalid_argument("each row of a frame has its tolerance value");
  }
  return row;
}

// ISO 1101 writes Ø before the value when the zone is a circle or a cylinder: an axis or a point
// straight, oriented or located; SØ when it is a sphere, a point located. The other zones are bands
// between lines, planes, circles, cylinders or surfaces, measured across.
constexpr std::array<const char*, 6> cylindricalZones{"straightness", "parallelism", "perpendicularity", "angularity", "position", "concentricity"};

void checkZone(const Json& row, const std::string& characteristic) {
  const std::string zone = row.value("zone", "");
  if (zone == "diameter" && !oneOf(cylindricalZones, characteristic)) {
    throw std::invalid_argument("a " + characteristic + " zone is not a cylinder: it takes no Ø");
  }
  if (zone == "sphericalDiameter" && characteristic != "position") {
    throw std::invalid_argument("a spherical zone, SØ, is for a position only");
  }
}

void checkRow(const Json& row, const std::string& characteristic) {
  if (row.contains("characteristic") && oneOf(formCharacteristics, row["characteristic"].get<std::string>()) && row.contains("datums") && !row["datums"].empty()) {
    throw std::invalid_argument("a form tolerance (straightness, flatness, circularity, cylindricity) has no datum");
  }
  checkZone(row, row.value("characteristic", characteristic));
}

// ISO 1101 stacked frames, each row a tolerance of its own; or an ASME Y14.5 composite frame, one symbol over rows whose datums
// repeat the first ones of the row above, the lower rows refining the pattern located by the upper.
void checkFrame(Json& frame) {
  for (const char* flag : {"cz", "freeState", "composite"}) {
    if (frame.contains(flag) && frame[flag] == false) {
      frame.erase(flag);
    }
  }
  checkRow(frame, frame.value("characteristic", "position"));
  const bool composite = frame.value("composite", false);
  if (!frame.contains("segments")) {
    if (composite) {
      throw std::invalid_argument("a composite frame has two rows at least: give its lower rows");
    }
    return;
  }
  if (composite && !oneOf(compositeCharacteristics, frame["characteristic"].get<std::string>())) {
    throw std::invalid_argument("a composite frame is one of position, profile of a line or profile of a surface");
  }
  const Json* above = &frame;
  for (const Json& row : frame["segments"]) {
    if (composite && row.contains("characteristic")) {
      throw std::invalid_argument("the lower rows of a composite frame share its symbol: they have no characteristic");
    }
    if (!composite && !row.contains("characteristic")) {
      throw std::invalid_argument("each row of stacked frames has its characteristic");
    }
    checkRow(row, frame.value("characteristic", "position"));
    if (composite) {
      const Json upper = above->value("datums", Json::array());
      const Json lower = row.value("datums", Json::array());
      bool repeats = lower.size() <= upper.size();
      for (std::size_t i = 0; repeats && i < lower.size(); ++i) {
        repeats = lower[i] == upper[i];
      }
      if (!repeats) {
        throw std::invalid_argument("the datums of a lower row of a composite frame repeat the first datums of the row above, in order");
      }
      // ASME Y14.5: each lower segment refines the one above it.
      if (std::stod(row["tolerance"].get<std::string>()) >= std::stod(above->at("tolerance").get<std::string>())) {
        throw std::invalid_argument("each lower row of a composite frame has a smaller tolerance than the row above");
      }
    }
    above = &row;
  }
}

// The fields of `kind` in `from` written into `into`; null takes an optional one away.
void applyFields(const std::string& kind, const Json& from, Json& into) {
  for (const Field& field : fieldsOf(kind)) {
    if (!from.contains(field.key)) {
      continue;
    }
    const Json& value = from[field.key];
    if (value.is_null() && !field.required) {
      into.erase(field.key);
    } else {
      into[field.key] = fieldFrom(kind, field.key, value);
    }
  }
  for (const Field& field : fieldsOf(kind)) {
    if (field.required && !into.contains(field.key)) {
      throw std::invalid_argument("a " + kind + " needs its " + field.key);
    }
  }
  if (kind == "featureControlFrame") {
    checkFrame(into);
  }
  if (kind == "datumTarget") {
    const std::string target = into["target"].get<std::string>();
    const bool rectangle = into.value("area", "circle") == "rectangle";
    if (target != "area" && (into.contains("area") || into.contains("hatched"))) {
      throw std::invalid_argument("only a datum target area has a shape and a hatch");
    }
    if (target == "point" ? into.contains("width") : !into.contains("width")) {
      throw std::invalid_argument(target == "point" ? "a datum target point has no size" : target == "line" ? "a datum target line needs its length (width)" : "a datum target area needs its size (width)");
    }
    if (into.contains("height") != (target == "area" && rectangle)) {
      throw std::invalid_argument(rectangle ? "a rectangular datum target area needs its height" : "only a rectangular datum target area has a height");
    }
  }
}

Json primitiveJson(const Primitive& p) {
  switch (p.kind) {
    case Primitive::Kind::Point: return {{"kind", "point"}, {"at", p.start}};
    case Primitive::Kind::Line: return {{"kind", "line"}, {"start", p.start}, {"end", p.end}};
    case Primitive::Kind::Circle: break;
  }
  return {{"kind", "circle"}, {"center", p.center}, {"radius", p.radius}, {"start", p.start}, {"end", p.end}, {"full", p.full}};
}

Primitive primitiveOf(const Json& value) {
  Primitive p;
  if (!value.is_object() || !value.contains("kind")) {
    throw std::invalid_argument("a measured primitive is {kind, ...}");
  }
  if (value["kind"] == "point") {
    p.start = pointFrom(value.at("at"), "a point");
  } else if (value["kind"] == "line") {
    p.kind = Primitive::Kind::Line;
    p.start = pointFrom(value.at("start"), "a point");
    p.end = pointFrom(value.at("end"), "a point");
  } else if (value["kind"] == "circle") {
    p.kind = Primitive::Kind::Circle;
    p.center = pointFrom(value.at("center"), "a point");
    p.radius = numberFrom(value.at("radius"), "a radius", 0.0, 1e6);
    p.start = pointFrom(value.at("start"), "a point");
    p.end = pointFrom(value.at("end"), "a point");
    p.full = flagFrom(value.at("full"), "full");
  } else {
    throw std::invalid_argument("a measured primitive is a point, a line or a circle");
  }
  return p;
}


// Where an annotation is anchored: a view, whose frame carries its points, or the sheet itself.
struct Anchor {
  std::uint32_t view = 0;
  std::uint32_t sheet = 0;
  Frame frame;

  Point toSheet(const Point& p) const { return view == 0 ? p : frame.toSheet(p); }
  Point fromSheet(const Point& p) const {
    return view == 0 ? p : frame.fromSheet(p);
  }
};

void requireSheet(const Json& drawing, std::uint32_t sheet) {
  const Json& sheets = drawing.at("sheets");
  if (std::none_of(sheets.begin(), sheets.end(), [&](const Json& one) { return one.at("id") == sheet; })) {
    throw std::invalid_argument("the drawing has no sheet " + std::to_string(sheet));
  }
}

const Json* dimensionIn(const Json& drawing, std::uint32_t id) {
  if (drawing.contains("dimensions")) {
    for (const Json& dimension : drawing["dimensions"]) {
      if (dimension.at("id") == id) {
        return &dimension;
      }
    }
  }
  return nullptr;
}

Anchor anchorOf(const Json& drawing, const Json& annotation) {
  Anchor anchor;
  if (annotation.contains("view")) {
    anchor.view = idOf(annotation["view"], "the view of an annotation");
    anchor.frame = frameOf(drawing, anchor.view);
    anchor.sheet = anchor.frame.sheet;
  } else {
    anchor.sheet = idOf(annotation.contains("sheet") ? annotation["sheet"] : Json(), "the sheet of an annotation");
    requireSheet(drawing, anchor.sheet);
  }
  return anchor;
}

Point direction(const Primitive& line) {
  const Point d{line.end[0] - line.start[0], line.end[1] - line.start[1]};
  const double l = std::hypot(d[0], d[1]);
  return l < tiny ? Point{1.0, 0.0} : Point{d[0] / l, d[1] / l};
}

// Where along a primitive the point `at` of the view falls: a fraction of a line, an angle of a circle.
std::optional<double> alongOf(const Primitive& p, const Point& at, bool beyond) {
  if (p.kind == Primitive::Kind::Line) {
    const Point d{p.end[0] - p.start[0], p.end[1] - p.start[1]};
    const double squared = d[0] * d[0] + d[1] * d[1];
    const double t = squared < tiny ? 0.0 : ((at[0] - p.start[0]) * d[0] + (at[1] - p.start[1]) * d[1]) / squared;
    // A datum feature may stand on the extension of its edge, within a few lengths of it.
    return beyond ? std::clamp(t, -3.0, 4.0) : std::clamp(t, 0.0, 1.0);
  }
  if (p.kind == Primitive::Kind::Circle) {
    return std::atan2(at[1] - p.center[1], at[0] - p.center[0]) * 180.0 / std::numbers::pi;
  }
  return std::nullopt;
}

struct Terminal {
  Point end{};
  Point tangent{1.0, 0.0};
  std::optional<Point> base;
};

Terminal terminalOf(const Primitive& p, const Json& along) {
  Terminal out;
  if (p.kind == Primitive::Kind::Line) {
    const double t = along.is_number() ? along.get<double>() : 0.5;
    out.end = {p.start[0] + t * (p.end[0] - p.start[0]), p.start[1] + t * (p.end[1] - p.start[1])};
    out.tangent = direction(p);
    if (t < 0.0 || t > 1.0) {
      out.base = t < 0.0 ? p.start : p.end;
    }
  } else if (p.kind == Primitive::Kind::Circle) {
    const double a = (along.is_number() ? along.get<double>() : 90.0) * std::numbers::pi / 180.0;
    out.end = {p.center[0] + p.radius * std::cos(a), p.center[1] + p.radius * std::sin(a)};
    out.tangent = {-std::sin(a), std::cos(a)};
  } else {
    out.end = p.start;
  }
  return out;
}

// A reference of a request in the form a drawing keeps it, resolved in the view of `anchor`.
Json referenceKept(const Json& given, const Anchor& anchor, const Resolver& resolve, Primitive& resolved) {
  if (anchor.view == 0) {
    throw std::invalid_argument("an annotation on an object of a view needs that view");
  }
  Json reference = referencesFrom(Json::array({given}), false)[0];
  if (reference.contains("near")) {
    reference["near"] = anchor.fromSheet(pointFrom(reference["near"], "the point a reference is near"));
  }
  // The resolver keeps, in place of `near`, which side of its face a silhouette is on.
  resolved = resolve(anchor.view, reference);
  return reference;
}

// The leaders of a request in the form a drawing keeps them.
Json leadersFrom(const Json& value, const Anchor& anchor, const Resolver& resolve, bool beyond) {
  if (!value.is_array() || value.size() > mostLeaders) {
    throw std::invalid_argument("the leaders of an annotation are a list of up to 8 {reference, at} or {point}");
  }
  Json out = Json::array();
  for (const Json& leader : value) {
    if (!leader.is_object()) {
      throw std::invalid_argument("a leader is {reference, at} or {point}");
    }
    if (leader.contains("point")) {
      if (leader.size() != 1) {
        throw std::invalid_argument("a leader to a point of the sheet is {point} alone");
      }
      out.push_back({{"point", anchor.fromSheet(pointFrom(leader["point"], "the point of a leader"))}});
      continue;
    }
    for (const auto& [key, field] : leader.items()) {
      if (key != "reference" && key != "at") {
        throw std::invalid_argument("a leader has no " + key);
      }
    }
    if (!leader.contains("reference") || !leader.contains("at")) {
      throw std::invalid_argument("a leader is {reference, at} or {point}: at, on the sheet, says where on the object it ends");
    }
    Primitive p;
    Json stored = {{"reference", referenceKept(leader["reference"], anchor, resolve, p)}};
    const std::optional<double> along = alongOf(p, anchor.fromSheet(pointFrom(leader["at"], "the end of a leader")), beyond);
    if (along) {
      stored["along"] = *along;
    }
    stored["measured"] = primitiveJson(p);
    out.push_back(std::move(stored));
  }
  return out;
}

bool centred(const std::string& kind) {
  return kind == "centerMark" || kind == "centerline" || kind == "centerline3d" || kind == "boltCircle" || kind == "circularCenterline" ||
         kind == "symmetricalCenterline";
}
bool circular(const std::string& kind) { return kind == "boltCircle" || kind == "circularCenterline"; }
// Whether a reference of the kind may name a point of a curve (an end or a centre) rather than the curve whole.
bool takesPoints(const std::string& kind) { return circular(kind) || kind == "symmetricalCenterline"; }

std::size_t mostReferences(const std::string& kind) {
  if (kind == "centerMark") {
    return 1;
  }
  if (kind == "centerline3d") {
    return mostCoaxial;
  }
  return circular(kind) ? mostOnCircle : 2;
}

// The point a bolt circle or a symmetrical centreline passes through: a point, or the centre of a circle or arc.
Point centreOf(const Primitive& p) {
  if (p.kind == Primitive::Kind::Circle) {
    return p.center;
  }
  if (p.kind != Primitive::Kind::Point) {
    throw std::invalid_argument("a bolt circle, circular or symmetrical centreline passes through points or the centres of circles and arcs");
  }
  return p.start;
}

struct Circle {
  Point center{};
  double radius = 0.0;
};
// The circle through the first three centres, every other centre on it.
Circle pitchCircle(const std::vector<Primitive>& refs) {
  std::vector<Point> at;
  at.reserve(refs.size());
  for (const Primitive& p : refs) {
    at.push_back(centreOf(p));
  }
  for (std::size_t i = 0; i < at.size(); ++i) {
    for (std::size_t j = i + 1; j < at.size(); ++j) {
      if (std::hypot(at[i][0] - at[j][0], at[i][1] - at[j][1]) < onCircleTolerance) {
        throw std::invalid_argument("two centres of a circular centreline are one: each hole or point is picked once");
      }
    }
  }
  const Point& a = at[0];
  const Point& b = at[1];
  const Point& c = at[2];
  const double d = 2.0 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  const double size = std::max({1.0, std::hypot(b[0] - a[0], b[1] - a[1]), std::hypot(c[0] - a[0], c[1] - a[1])});
  if (std::abs(d) < 1e-6 * size * size) {
    throw std::invalid_argument("the first three centres of a circular centreline lie on one line");
  }
  const double a2 = a[0] * a[0] + a[1] * a[1];
  const double b2 = b[0] * b[0] + b[1] * b[1];
  const double c2 = c[0] * c[0] + c[1] * c[1];
  Circle circle;
  circle.center = {(a2 * (b[1] - c[1]) + b2 * (c[1] - a[1]) + c2 * (a[1] - b[1])) / d, (a2 * (c[0] - b[0]) + b2 * (a[0] - c[0]) + c2 * (b[0] - a[0])) / d};
  circle.radius = std::hypot(a[0] - circle.center[0], a[1] - circle.center[1]);
  for (const Point& p : at) {
    if (std::abs(std::hypot(p[0] - circle.center[0], p[1] - circle.center[1]) - circle.radius) > onCircleTolerance) {
      throw std::invalid_argument("every centre of a circular centreline lies on the circle through the first three");
    }
  }
  return circle;
}

// A partial circle runs counterclockwise from the first centre to the last: every other centre lies on that arc.
void requireSpan(const std::vector<Primitive>& refs) {
  const Circle circle = pitchCircle(refs);
  const auto angleOf = [&](const Primitive& p) {
    const Point at = centreOf(p);
    return std::atan2(at[1] - circle.center[1], at[0] - circle.center[0]);
  };
  const auto fromFirst = [&](const Primitive& p) {
    double a = angleOf(p) - angleOf(refs.front());
    while (a < 0.0) {
      a += 2.0 * std::numbers::pi;
    }
    return a;
  };
  const double span = fromFirst(refs.back());
  for (std::size_t index = 1; index + 1 < refs.size(); ++index) {
    if (fromFirst(refs[index]) > span) {
      throw std::invalid_argument("a partial circular centreline runs counterclockwise from the first centre to the last: pick the centres in that order");
    }
  }
}

// The axes of a 3D centreline, one per face, run along one line of the view.
void requireCoaxial(const std::vector<Primitive>& refs) {
  const Primitive& first = refs[0];
  const Point d = direction(first);
  for (const Primitive& line : refs) {
    if (line.kind != Primitive::Kind::Line) {
      throw std::invalid_argument("the axis of a 3D centreline is seen end on: mark its centre with a center mark");
    }
    const Point e = direction(line);
    for (const Point& p : {line.start, line.end}) {
      if (std::abs((p[0] - first.start[0]) * d[1] - (p[1] - first.start[1]) * d[0]) > onCircleTolerance || std::abs(d[0] * e[1] - d[1] * e[0]) > angularTolerance) {
        throw std::invalid_argument("the faces of one 3D centreline are coaxial in the view");
      }
    }
  }
}

void requireCentreFit(const std::string& kind, const std::vector<Primitive>& refs) {
  if (kind == "centerMark") {
    if (refs.size() != 1 || refs[0].kind != Primitive::Kind::Circle) {
      throw std::invalid_argument("a centre mark is on one circle or arc seen along its axis");
    }
    return;
  }
  if (kind == "centerline3d") {
    if (refs.empty() || refs.size() > mostCoaxial) {
      throw std::invalid_argument("a 3D centreline runs along 1 to 64 coaxial cylindrical or conical faces");
    }
    requireCoaxial(refs);
    return;
  }
  if (circular(kind)) {
    if (refs.size() < 3 || refs.size() > mostOnCircle) {
      throw std::invalid_argument("a bolt circle or circular centreline passes through 3 to 32 centres");
    }
    pitchCircle(refs);
    return;
  }
  if (kind == "symmetricalCenterline") {
    if (refs.size() != 2) {
      throw std::invalid_argument("a symmetrical centreline runs from a start point to an end point");
    }
    const Point a = centreOf(refs[0]);
    const Point b = centreOf(refs[1]);
    if (std::hypot(b[0] - a[0], b[1] - a[1]) < tiny) {
      throw std::invalid_argument("the start and end of a symmetrical centreline are apart");
    }
    return;
  }
  if (refs.size() != 2 || refs[0].kind != Primitive::Kind::Line || refs[1].kind != Primitive::Kind::Line) {
    throw std::invalid_argument("a 2D centreline is between two lines");
  }
  const Point a = direction(refs[0]);
  const Point b = direction(refs[1]);
  if (std::abs(a[0] * b[1] - a[1] * b[0]) > angularTolerance) {
    throw std::invalid_argument("the two lines of a 2D centreline are parallel");
  }
  const Point d{refs[1].start[0] - refs[0].start[0], refs[1].start[1] - refs[0].start[1]};
  if (std::abs(a[0] * d[1] - a[1] * d[0]) < tiny) {
    throw std::invalid_argument("the two lines of a 2D centreline lie on one line");
  }
}

// What one reference of a centre line stands for now: for a 3D centreline the axis of its face over the
// length of the face, which the session gives through the hole finder; else what the resolver gives.
Primitive centreRef(const std::string& kind, std::uint32_t view, Json& reference, const Resolver& resolve, const HoleFinder* holes) {
  if (kind != "centerline3d") {
    const Primitive p = resolve(view, reference);
    if (circular(kind) && !reference.contains("point") && p.kind != Primitive::Kind::Circle) {
      throw std::invalid_argument("a bolt circle or circular centreline takes circles and arcs seen along their axis, or points");
    }
    return p;
  }
  if (holes == nullptr || !holes->axis) {
    throw std::invalid_argument("the axes of the faces of a view are not known here");
  }
  const Json axis = holes->axis(view, reference.at("source"));
  Primitive line;
  line.kind = Primitive::Kind::Line;
  line.start = axis.at("start").get<Point>();
  line.end = axis.at("end").get<Point>();
  if (std::hypot(line.end[0] - line.start[0], line.end[1] - line.start[1]) < tiny) {
    throw std::invalid_argument("the axis of a 3D centreline is seen end on: mark its centre with a center mark");
  }
  return line;
}

// A centre line of a detail view stops at its boundary, as its curves do: the longest piece within it.
void clipToView(const Json& view, Point& a, Point& b) {
  if (view.value("type", "") != "detail") {
    return;
  }
  const Json line = {{"type", "line"}, {"start", a}, {"end", b}, {"length", std::hypot(b[0] - a[0], b[1] - a[1])}, {"source", nullptr}};
  const Json clipped = clipDetail({{"curves", {{"visibleSharp", Json::array({line})}}}}, view);
  double longest = -1.0;
  for (const Json& piece : clipped.at("curves").at("visibleSharp")) {
    const Point s = piece.at("start").get<Point>();
    const Point e = piece.at("end").get<Point>();
    if (std::hypot(e[0] - s[0], e[1] - s[1]) > longest) {
      longest = std::hypot(e[0] - s[0], e[1] - s[1]);
      a = s;
      b = e;
    }
  }
}

// The laid fields of a centre line from what its references stand for, `refs` in millimetres of the view.
void layCentre(Json& laid, const std::string& kind, const std::vector<Primitive>& refs, const Anchor& anchor, const Json& view, double extension) {
  const double run = extension / anchor.frame.scale;
  if (kind == "centerMark") {
    laid["center"] = anchor.toSheet(refs[0].center);
    laid["radius"] = refs[0].radius * anchor.frame.scale;
    return;
  }
  if (circular(kind)) {
    const Circle circle = pitchCircle(refs);
    const Point c = anchor.toSheet(circle.center);
    const double r = circle.radius * anchor.frame.scale;
    laid["center"] = c;
    laid["radius"] = r;
    const auto angleOf = [&](const Primitive& p) {
      const Point at = anchor.toSheet(centreOf(p));
      return std::atan2(at[1] - c[1], at[0] - c[0]) * 180.0 / std::numbers::pi;
    };
    // A partial circle runs counterclockwise from the first centre to the last, on by the extension.
    if (!laid.value("full", true)) {
      const double from = angleOf(refs.front());
      double span = angleOf(refs.back()) - from;
      while (span <= 0.0) {
        span += 360.0;
      }
      const double over = extension / r * 180.0 / std::numbers::pi;
      laid["startAngle"] = from - over;
      laid["endAngle"] = from + std::min(span + over, 360.0 - over);
    }
    laid["full"] = laid.value("full", true);
    if (kind == "boltCircle") {
      // A radial centre line through each hole, crossing the pitch circle, over the hole and on by the extension.
      Json marks = Json::array();
      for (const Primitive& p : refs) {
        const double hole = p.kind == Primitive::Kind::Circle ? p.radius * anchor.frame.scale : 0.0;
        marks.push_back({{"angle", angleOf(p)}, {"reach", hole + extension}});
      }
      laid["marks"] = marks;
    }
    return;
  }
  const auto along = [&](Point from, Point to, double by) {
    const double l = std::hypot(to[0] - from[0], to[1] - from[1]);
    return Point{to[0] + (to[0] - from[0]) / l * by, to[1] + (to[1] - from[1]) / l * by};
  };
  if (kind == "symmetricalCenterline") {
    const Point a = centreOf(refs[0]);
    const Point b = centreOf(refs[1]);
    laid["start"] = anchor.toSheet(along(b, a, run));
    laid["end"] = anchor.toSheet(along(a, b, run));
    laid["ends"] = Json::array({anchor.toSheet(a), anchor.toSheet(b)});
    return;
  }
  if (kind == "centerline3d") {
    // Over the length of every face, run on by the extension.
    const Point d = direction(refs[0]);
    double low = 1e18;
    double high = -1e18;
    for (const Primitive& line : refs) {
      for (const Point& p : {line.start, line.end}) {
        const double t = (p[0] - refs[0].start[0]) * d[0] + (p[1] - refs[0].start[1]) * d[1];
        low = std::min(low, t);
        high = std::max(high, t);
      }
    }
    Point a{refs[0].start[0] + d[0] * (low - run), refs[0].start[1] + d[1] * (low - run)};
    Point b{refs[0].start[0] + d[0] * (high + run), refs[0].start[1] + d[1] * (high + run)};
    clipToView(view, a, b);
    laid["start"] = anchor.toSheet(a);
    laid["end"] = anchor.toSheet(b);
    return;
  }
  // Midway between the lines, over the length both cover, run on by the extension.
  const Point d = direction(refs[0]);
  const Point n{-d[1], d[0]};
  const double offset = ((refs[1].start[0] - refs[0].start[0]) * n[0] + (refs[1].start[1] - refs[0].start[1]) * n[1]) / 2.0;
  double low = 1e18;
  double high = -1e18;
  for (const Primitive& line : refs) {
    for (const Point& p : {line.start, line.end}) {
      const double t = (p[0] - refs[0].start[0]) * d[0] + (p[1] - refs[0].start[1]) * d[1];
      low = std::min(low, t);
      high = std::max(high, t);
    }
  }
  const auto at = [&](double t) { return Point{refs[0].start[0] + d[0] * t + n[0] * offset, refs[0].start[1] + d[1] * t + n[1] * offset}; };
  Point a = at(low - run);
  Point b = at(high + run);
  clipToView(view, a, b);
  laid["start"] = anchor.toSheet(a);
  laid["end"] = anchor.toSheet(b);
}

std::vector<Primitive> measuredOf(const Json& annotation) {
  std::vector<Primitive> out;
  for (const Json& one : annotation.at("measured")) {
    out.push_back(primitiveOf(one));
  }
  return out;
}

bool keptKey(const std::string& key) { return key == "kind" || key == "sheet" || key == "attach" || key == "references"; }

// An annotation made from `params`, or `before` changed by them.
Json made(const Json& drawing, const Json& params, const Resolver& resolve, const Json* before, const HoleFinder* holes, const Structure* structure,
          const ViewCurves* curves) {
  if (!params.is_object()) {
    throw std::invalid_argument("an annotation is given as an object");
  }
  std::string kind;
  if (before != nullptr) {
    kind = before->at("kind").get<std::string>();
  } else {
    if (!params.contains("kind") || !params["kind"].is_string() ||
        (!oneOf(kinds, params["kind"].get<std::string>()) && !holeKind(params["kind"].get<std::string>()) && !listKind(params["kind"].get<std::string>()) &&
         !hatchKind(params["kind"].get<std::string>()) && !tabularKind(params["kind"].get<std::string>()))) {
      throw std::invalid_argument(
          "the kind of an annotation is note, featureControlFrame, datumFeature, datumTarget, surfaceFinish, weld, centerMark, centerline, centerline3d, boltCircle, "
          "circularCenterline, symmetricalCenterline, balloon, holeCallout, holeTable, "
          "partsList, revisionTable, tabularNote, crosshatch or areaFill");
    }
    kind = params["kind"].get<std::string>();
  }
  if (holeKind(kind)) {
    return kind == "holeCallout" ? madeHoleCallout(drawing, params, resolve, holes, before) : madeHoleTable(drawing, params, resolve, holes, before);
  }
  if (listKind(kind)) {
    return madeList(drawing, params, structure, before);
  }
  if (tabularKind(kind)) {
    return madeTabularNote(drawing, params, before);
  }
  if (hatchKind(kind)) {
    return madeHatch(drawing, params, curves, before);
  }
  const std::vector<Field> fields = fieldsOf(kind);
  for (const auto& [key, value] : params.items()) {
    const bool common = key == "doc" || key == "view" || key == "origin" || key == "leaders" || key == "arrow" || key == "stub" ||
                        (before == nullptr && keptKey(key)) || (before != nullptr && key == "id");
    if (!common && std::none_of(fields.begin(), fields.end(), [&](const Field& field) { return key == field.key; })) {
      std::string problem = "a " + kind;
      problem.append(before != nullptr && keptKey(key) ? " keeps its " : " has no ").append(key);
      throw std::invalid_argument(problem);
    }
  }
  const bool centre = centred(kind);
  Json a = before != nullptr ? *before : Json{{"kind", kind}};
  std::optional<Anchor> old;
  if (before != nullptr) {
    old = anchorOf(drawing, *before);
  }
  if (before == nullptr) {
    if (params.contains("attach")) {
      const Json& attach = params["attach"];
      if (kind != "featureControlFrame" || !attach.is_object() || attach.size() != 1 || !attach.contains("dimension")) {
        throw std::invalid_argument("only a feature control frame is attached, to a dimension: attach is {dimension}");
      }
      const std::uint32_t id = idOf(attach["dimension"], "the dimension a frame is attached to");
      const Json* dimension = dimensionIn(drawing, id);
      if (dimension == nullptr) {
        throw std::invalid_argument("the drawing has no dimension " + std::to_string(id));
      }
      // A set is laid out as several dimensions: the frame would have no single one to follow.
      if (dimension->contains("set")) {
        throw std::invalid_argument("a feature control frame is attached to a dimension of its own, not to a chain, baseline or ordinate set");
      }
      a["attach"] = {{"dimension", id}};
      a["view"] = dimension->at("view");
    } else if (params.contains("view")) {
      a["view"] = idOf(params["view"], "the view of an annotation");
    } else if (centre) {
      throw std::invalid_argument("a " + kind + " belongs to a view");
    } else {
      a["sheet"] = idOf(params.contains("sheet") ? params["sheet"] : Json(), "the sheet of an annotation");
    }
    if (params.contains("sheet") && a.contains("view")) {
      throw std::invalid_argument("an annotation in a view is on the sheet of its view");
    }
  } else if (params.contains("view")) {
    if (centre || a.contains("attach")) {
      throw std::invalid_argument("a " + kind + " keeps its view");
    }
    if (params["view"].is_null()) {
      a.erase("view");
      a["sheet"] = old->sheet;
    } else {
      a["view"] = idOf(params["view"], "the view of an annotation");
      a.erase("sheet");
    }
  }
  const Anchor anchor = anchorOf(drawing, a);
  if (old && anchor.sheet != old->sheet) {
    throw std::invalid_argument("an annotation stays on its sheet: the view is on another one");
  }
  const bool moved = old && old->view != anchor.view;

  if (centre || a.contains("attach")) {
    if (params.contains("origin")) {
      throw std::invalid_argument(a.contains("attach") ? "a frame attached to a dimension is placed by it" : "a " + kind + " is placed by what it marks");
    }
  } else if (params.contains("origin")) {
    a["origin"] = anchor.fromSheet(pointFrom(params["origin"], "the origin of an annotation, on the sheet,"));
  } else if (moved) {
    a["origin"] = anchor.fromSheet(old->toSheet(pointFrom(before->at("origin"), "the origin of an annotation")));
  } else if (before == nullptr) {
    throw std::invalid_argument("an annotation needs its origin on the sheet");
  }

  if (params.contains("leaders")) {
    if (centre || a.contains("attach")) {
      throw std::invalid_argument("a " + kind + (centre ? " has no leader" : " attached to a dimension has no leader"));
    }
    a["leaders"] = leadersFrom(params["leaders"], anchor, resolve, kind == "datumFeature");
  } else if (moved && a.contains("leaders")) {
    for (Json& leader : a["leaders"]) {
      if (!leader.contains("point")) {
        throw std::invalid_argument("an annotation moved to another view is given its leaders again");
      }
      leader["point"] = anchor.fromSheet(old->toSheet(pointFrom(leader["point"], "a point")));
    }
  }
  if (a.contains("leaders") && a["leaders"].empty()) {
    a.erase("leaders");
  }
  const std::size_t leaders = a.contains("leaders") ? a["leaders"].size() : 0;
  if ((kind == "datumFeature" || kind == "weld" || kind == "datumTarget") && leaders != 1) {
    throw std::invalid_argument(kind == "weld"          ? "a weld symbol has one arrow line, to the joint"
                                : kind == "datumTarget" ? "a datum target has one leader, to the target on the view"
                                                        : "a datum feature symbol has one leader, to its feature");
  }
  if (kind == "datumTarget" && (params.contains("arrow") || params.contains("stub"))) {
    throw std::invalid_argument("the leader of a datum target has no arrowhead and no stub (ISO 5459)");
  }
  if (kind == "surfaceFinish" && leaders > 1) {
    throw std::invalid_argument("a surface finish symbol has one leader at most");
  }

  if (params.contains("arrow")) {
    if (params["arrow"].is_null() || params["arrow"] == "arrow") {
      a.erase("arrow");
    } else {
      a["arrow"] = nameFrom(params["arrow"], "the end of a leader", {"arrow", "dot", "none"});
    }
  }
  if (params.contains("stub")) {
    if (params["stub"].is_null() || flagFrom(params["stub"], "stub")) {
      a.erase("stub");
    } else {
      a["stub"] = false;
    }
  }

  if (centre && before == nullptr) {
    const Json& given = params.contains("references") ? params["references"] : Json();
    const bool fixed = kind == "centerMark" || kind == "centerline" || kind == "symmetricalCenterline";
    if (!given.is_array() || given.empty() || given.size() > mostReferences(kind) || (fixed && given.size() != mostReferences(kind)) || (circular(kind) && given.size() < 3)) {
      throw std::invalid_argument(kind == "centerMark"              ? "a centre mark references one circle or arc"
                                  : kind == "centerline"            ? "a 2D centreline references two lines"
                                  : kind == "centerline3d"          ? "a 3D centreline references 1 to 64 silhouettes or edges of coaxial cylindrical or conical faces"
                                  : kind == "symmetricalCenterline" ? "a symmetrical centreline references a start and an end point"
                                                                    : "a bolt circle or circular centreline references 3 to 32 circles, arcs or points");
    }
    Json references = Json::array();
    Json measured = Json::array();
    std::vector<Primitive> refs;
    for (const Json& reference : given) {
      if (reference.is_object() && reference.contains("point") && !takesPoints(kind)) {
        throw std::invalid_argument("a " + kind + " references whole curves, not their ends or centres");
      }
      Primitive p;
      if (kind == "centerline3d") {
        if (anchor.view == 0) {
          throw std::invalid_argument("an annotation on an object of a view needs that view");
        }
        // The axis is that of the face: which outline of it was picked says nothing more.
        Json kept = referencesFrom(Json::array({reference}), false)[0];
        kept.erase("near");
        // The curve picked must be drawn in the view; the resolver also tells which outline `near` meant.
        Primitive drawn;
        referenceKept(reference, anchor, resolve, drawn);
        p = centreRef(kind, anchor.view, kept, resolve, holes);
        references.push_back(kept);
      } else {
        references.push_back(referenceKept(reference, anchor, resolve, p));
      }
      measured.push_back(primitiveJson(p));
      refs.push_back(p);
    }
    requireCentreFit(kind, refs);
    a["references"] = references;
    a["measured"] = measured;
  } else if (!centre && params.contains("references")) {
    throw std::invalid_argument("a " + kind + " has no references: its leaders end on objects");
  }
  applyFields(kind, params, a);
  if (circular(kind) && !a.value("full", true)) {
    requireSpan(measuredOf(a));
  }
  if (kind == "datumTarget") {
    // Larger than an A0 sheet once drawn, a target is a mistake, and its hatch would be lines by the hundred thousand.
    for (const char* size : {"width", "height"}) {
      if (a.contains(size) && std::stod(a[size].get<std::string>()) * anchor.frame.scale > mostTargetDrawn) {
        throw std::invalid_argument("a datum target drawn at the scale of its view is at most 1000 mm across on the sheet");
      }
    }
  }
  if (a.contains("around") && leaders == 0) {
    throw std::invalid_argument("all around and all over are marked on a leader: give the frame a leader");
  }
  if (kind == "balloon") {
    if (before == nullptr || params.contains("leaders")) {
      numberBalloon(drawing, a, structure);
    } else if (const std::optional<std::string> item = balloonItem(drawing, a, structure)) {
      a["item"] = *item;
    }
    stackBalloon(drawing, a, structure);
  }
  // Points of a view far from it at a small scale could pass what a file is read with: refused here.
  if (a.contains("origin")) {
    pointFrom(a["origin"], "the origin of an annotation, in millimetres of its view, within 1e6,");
  }
  for (const Json& leader : a.value("leaders", Json::array())) {
    if (leader.contains("point")) {
      pointFrom(leader["point"], "the point of a leader, in millimetres of its view, within 1e6,");
    }
  }
  return a;
}

Json* findAnnotation(Json& drawing, std::uint32_t id) {
  if (drawing.contains("annotations")) {
    for (Json& annotation : drawing["annotations"]) {
      if (annotation.at("id") == id) {
        return &annotation;
      }
    }
  }
  throw std::invalid_argument("the drawing has no annotation " + std::to_string(id));
}

// The sheets with their sizes, without the frames of the views `describe` would work out too.
Json sizedSheets(const Json& drawing) { return describe({{"sheets", drawing.at("sheets")}, {"views", Json::array()}}); }

double thinOf(const Json& described, std::uint32_t sheet) {
  for (const Json& one : described.at("sheets")) {
    if (one.at("id") == sheet) {
      // ISO 128-2, as the exports: 0.25 up to A3, 0.35 from A2.
      return std::max(one.at("width").get<double>(), one.at("height").get<double>()) >= 594.0 - 0.5 ? 0.35 : 0.25;
    }
  }
  return 0.25;
}

Json boxOf(const std::vector<display::Item>& items) {
  double x0 = 1e18;
  double y0 = 1e18;
  double x1 = -1e18;
  double y1 = -1e18;
  const auto take = [&](const Point& p) {
    x0 = std::min(x0, p[0]);
    y0 = std::min(y0, p[1]);
    x1 = std::max(x1, p[0]);
    y1 = std::max(y1, p[1]);
  };
  for (const display::Item& item : items) {
    switch (item.kind) {
      case display::Item::Kind::Arc:
      case display::Item::Kind::Ellipse:
        take({item.center[0] - item.radius, item.center[1] - item.radius});
        take({item.center[0] + item.radius, item.center[1] + item.radius});
        break;
      case display::Item::Kind::Text: {
        const double width = display::advanceOf(item.text, item.height);
        const double left = item.anchor == display::Item::Anchor::Left ? 0.0 : item.anchor == display::Item::Anchor::Centre ? width / 2.0 : width;
        take({item.center[0] - left, item.center[1]});
        take({item.center[0] - left + width, item.center[1] + item.height});
        break;
      }
      default:
        for (const Point& p : item.points) {
          take(p);
        }
    }
  }
  if (x0 > x1) {
    return Json::array({0.0, 0.0, 0.0, 0.0});
  }
  return Json::array({x0, y0, x1, y1});
}

// The annotation laid on its sheet, with the items that draw it.
Json laidOf(const Json& drawing, const Json& described, const Json& annotation, const Resolver& resolve, const std::map<std::uint32_t, Json>& dimensions,
            const HoleFinder* holes, const Structure* structure, const ViewCurves* curves = nullptr, const std::vector<std::array<double, 4>>& islands = {},
            const TextReferences* references = nullptr) {
  const std::string kind = annotation.at("kind").get<std::string>();
  if (hatchKind(kind)) {
    return laidHatch(drawing, annotation, curves, islands);
  }
  if (kind == "holeTable" && !annotation.contains("origin")) {
    Json placed = annotation;
    placed["origin"] = stackedCorner(drawing, frameOf(drawing, annotation.at("view").get<std::uint32_t>()).sheet, kind, structure);
    Json laid = laidHoleTable(drawing, placed, resolve, holes);
    laid["placed"] = false;
    return laid;
  }
  if (holeKind(kind)) {
    return kind == "holeCallout" ? laidHoleCallout(drawing, annotation, resolve, holes) : laidHoleTable(drawing, annotation, resolve, holes);
  }
  if (listKind(kind)) {
    return laidList(drawing, annotation, structure);
  }
  if (tabularKind(kind)) {
    return laidTabularNote(drawing, annotation, references);
  }
  const Anchor anchor = anchorOf(drawing, annotation);
  Json laid = annotation;
  for (const char* key : {"measured", "leaders", "references", "attach", "origin"}) {
    laid.erase(key);
  }
  laid["sheet"] = anchor.sheet;
  bool retained = false;
  if (annotation.contains("origin")) {
    laid["origin"] = anchor.toSheet(pointFrom(annotation["origin"], "an origin"));
  }
  laid["leaders"] = Json::array();
  for (const Json& leader : annotation.value("leaders", Json::array())) {
    if (leader.contains("point")) {
      laid["leaders"].push_back({{"end", anchor.toSheet(pointFrom(leader["point"], "a point"))}});
      continue;
    }
    Json reference = leader.at("reference");
    Primitive p;
    try {
      p = resolve(anchor.view, reference);
    } catch (const kernel::GeometryFault&) {
      throw;
    } catch (const std::exception&) {
      retained = true;
      p = primitiveOf(leader.at("measured"));
    }
    const Terminal t = terminalOf(p, leader.value("along", Json()));
    Json one = {{"end", anchor.toSheet(t.end)}, {"tangent", t.tangent}};
    if (t.base && kind == "datumFeature") {
      one["base"] = anchor.toSheet(*t.base);
    }
    laid["leaders"].push_back(std::move(one));
  }
  if (annotation.contains("attach")) {
    const std::uint32_t id = annotation["attach"].at("dimension").get<std::uint32_t>();
    laid["attachedTo"] = id;
    const auto found = dimensions.find(id);
    if (found != dimensions.end()) {
      const Json& dimension = found->second;
      const double angle = dimension.value("textAngle", 0.0) * std::numbers::pi / 180.0;
      // The middle of the whole text, stacked deviations and appended text included.
      const Point foot = dimension.contains("textCentre") ? dimension["textCentre"].get<Point>() : dimension.at("textPosition").get<Point>();
      // Under the dimension line, which runs a text gap below the foot of the text.
      const Point top{foot[0] + std::sin(angle) * 2.5, foot[1] - std::cos(angle) * 2.5};
      laid["topCentre"] = top;
      laid["frameAngle"] = dimension.value("textAngle", 0.0);
      laid["origin"] = top;
      retained = dimension.value("state", "upToDate") == "retained";
    } else {
      laid["origin"] = Point{0.0, 0.0};
      retained = true;
    }
  }
  if (centred(kind)) {
    std::vector<Primitive> refs;
    try {
      for (Json reference : annotation.at("references")) {
        refs.push_back(centreRef(kind, anchor.view, reference, resolve, holes));
      }
      requireCentreFit(kind, refs);
      if (circular(kind) && !annotation.value("full", true)) {
        requireSpan(refs);
      }
    } catch (const kernel::GeometryFault&) {
      throw;
    } catch (const std::exception&) {
      retained = true;
      refs = measuredOf(annotation);
    }
    layCentre(laid, kind, refs, anchor, viewOf(drawing, anchor.view), annotation.value("extension", 3.0));
  }
  if (kind == "balloon") {
    // The item of the parts list the component is counted in now; when it left the list, the one last shown.
    const std::optional<std::string> item = balloonItem(drawing, annotation, structure);
    retained = retained || !item;
    laid["text"] = item.value_or(annotation.value("item", ""));
    laid["stack"] = stackedItems(drawing, annotation, structure);
    if (annotation.value("shape", "") == "dividedCircle") {
      laid["lower"] = balloonQuantity(drawing, annotation, structure).value_or("");
    }
    laid.erase("item");
    laid.erase("part");
  }
  if (kind == "datumTarget") {
    // The target is drawn at its size in the model.
    laid["scale"] = anchor.frame.scale;
  }
  if (kind == "note") {
    std::vector<std::string> unknown;
    laid["resolved"] = resolvedText(laid.at("text").get<std::string>(), anchor.sheet, references, unknown);
    laid["unresolved"] = unknown;
  }
  laid["state"] = retained ? "retained" : "upToDate";
  const std::vector<display::Item> items = display::annotationItems(laid, thinOf(described, anchor.sheet));
  display::List list;
  list.items = items;
  laid["items"] = display::toJson(list)["items"];
  laid["box"] = boxOf(items);
  return laid;
}

// What a hatch on `sheet` leaves unhatched: the boxes of the other annotations laid there, centre lines apart
// (they run over what they mark), and of the texts of its dimensions.
std::vector<std::array<double, 4>> islandsOf(const Json& laid, const Json& dimensions, std::uint32_t sheet) {
  std::vector<std::array<double, 4>> boxes;
  for (const Json& one : laid) {
    const std::string kind = one.value("kind", "");
    if (one.value("sheet", 0U) != sheet || hatchKind(kind) || centred(kind) || one.value("failed", false)) {
      continue;
    }
    const auto box = one.at("box").get<std::array<double, 4>>();
    if (box[2] > box[0] || box[3] > box[1]) {
      boxes.push_back(box);
    }
  }
  for (const Json& dimension : dimensions) {
    if (dimension.contains("sheet") && dimension["sheet"] != sheet) {
      continue;
    }
    if (const auto box = hatching::textBox(dimension)) {
      boxes.push_back(*box);
    }
  }
  return boxes;
}

std::map<std::uint32_t, Json> dimensionsById(const Json& dimensions) {
  std::map<std::uint32_t, Json> out;
  for (const Json& one : dimensions) {
    if (one.contains("id")) {
      out[one["id"].get<std::uint32_t>()] = one;
    }
  }
  return out;
}

}  // namespace

Json addAnnotation(Json drawing, const Json& params, const Resolver& resolve, std::uint32_t& id, const HoleFinder* holes, const Structure* structure,
                   const ViewCurves* curves) {
  if (params.contains("id")) {
    throw std::invalid_argument("a new annotation takes the next id");
  }
  Json annotation = made(drawing, params, resolve, nullptr, holes, structure, curves);
  id = drawing.value("nextAnnotation", 1U);
  annotation["id"] = id;
  if (!drawing.contains("annotations")) {
    drawing["annotations"] = Json::array();
  }
  drawing["annotations"].push_back(std::move(annotation));
  drawing["nextAnnotation"] = id + 1;
  return drawing;
}

Json addAnnotations(Json drawing, const std::vector<Json>& requests, const Resolver& resolve, std::vector<std::uint32_t>& ids, const HoleFinder* holes) {
  std::vector<Json> added;
  for (const Json& params : requests) {
    try {
      added.push_back(made(drawing, params, resolve, nullptr, holes, nullptr, nullptr));
    } catch (const kernel::GeometryFault&) {
      throw;
    } catch (const std::exception&) {
      // One request that does not fit leaves the others: a candidate of Automatic Centerline, say.
      continue;
    }
  }
  if (added.empty()) {
    return drawing;
  }
  if (!drawing.contains("annotations")) {
    drawing["annotations"] = Json::array();
  }
  std::uint32_t id = drawing.value("nextAnnotation", 1U);
  for (Json& annotation : added) {
    annotation["id"] = id;
    ids.push_back(id++);
    drawing["annotations"].push_back(std::move(annotation));
  }
  drawing["nextAnnotation"] = id;
  return drawing;
}

Json updateAnnotation(Json drawing, const Json& params, const Resolver& resolve, const HoleFinder* holes, const Structure* structure, const ViewCurves* curves) {
  const std::uint32_t id = idOf(params.contains("id") ? params["id"] : Json(), "an annotation");
  Json& annotation = *findAnnotation(drawing, id);
  Json changed = made(drawing, params, resolve, &annotation, holes, structure, curves);
  changed["id"] = id;
  annotation = std::move(changed);
  return drawing;
}

Json reassociateAnnotation(Json drawing, const Json& params, const Resolver& resolve, const HoleFinder* holes, const Structure* structure, const ViewCurves* curves) {
  const std::uint32_t id = idOf(params.contains("id") ? params["id"] : Json(), "an annotation");
  for (const auto& [key, value] : params.items()) {
    if (key != "doc" && key != "id" && key != "leaders" && key != "references" && key != "boundary") {
      throw std::invalid_argument("drawingAnnotation.reassociate has no " + key);
    }
  }
  const Json annotation = *findAnnotation(drawing, id);
  const std::string kind = annotation.at("kind").get<std::string>();
  if (listKind(kind) || tabularKind(kind) || kind == "holeTable") {
    throw std::invalid_argument("a " + kind + " has no object to reassociate: it lists what the model holds now");
  }
  if (annotation.contains("attach")) {
    throw std::invalid_argument("a frame attached to a dimension follows it: reassociate the dimension");
  }
  if (hatchKind(kind)) {
    if (!params.contains("boundary") || params.contains("leaders") || params.contains("references")) {
      throw std::invalid_argument("a " + kind + " is reassociated by its boundary: a point inside a region, or the curves around it");
    }
    return updateAnnotation(std::move(drawing), {{"id", id}, {"boundary", params["boundary"]}}, resolve, holes, structure, curves);
  }
  if (params.contains("boundary")) {
    throw std::invalid_argument("only a crosshatch or an area fill has a boundary");
  }
  const bool centre = centred(kind);
  const char* field = centre ? "references" : "leaders";
  if (params.contains(centre ? "leaders" : "references")) {
    throw std::invalid_argument(centre ? "a " + kind + " has no leader: its references are reassociated" : "a " + kind + " has no references: its leaders are reassociated");
  }
  const Json kept = annotation.value(field, Json::array());
  const Json given = params.contains(field) ? params[field] : Json();
  if (kept.empty()) {
    throw std::invalid_argument("annotation " + std::to_string(id) + " has no leader to an object");
  }
  if (!given.is_array() || given.size() != kept.size()) {
    throw std::invalid_argument(std::string("the ") + field + " of a reassociation are as many as the annotation has, null for each one kept");
  }
  if (std::all_of(given.begin(), given.end(), [](const Json& one) { return one.is_null(); })) {
    throw std::invalid_argument("a reassociation picks a new object for at least one reference");
  }
  for (std::size_t index = 0; index < given.size(); ++index) {
    if (given[index].is_null()) {
      continue;
    }
    const std::string which = std::string(centre ? "reference " : "leader ") + std::to_string(index + 1);
    if (!centre && kept[index].contains("point")) {
      throw std::invalid_argument(which + " ends on a point of the sheet: it has no object to reassociate");
    }
    if (!centre && (!given[index].is_object() || given[index].contains("point"))) {
      throw std::invalid_argument(which + " is reassociated to an object of its view: {reference, at}");
    }
  }
  if (kind == "holeCallout") {
    // Its one leader names the hole; the callout reads that hole again.
    return updateAnnotation(std::move(drawing), {{"id", id}, {"leaders", given}}, resolve, holes, structure, curves);
  }
  const Anchor anchor = anchorOf(drawing, annotation);
  Json a = annotation;
  if (!centre) {
    for (std::size_t index = 0; index < given.size(); ++index) {
      if (!given[index].is_null()) {
        a["leaders"][index] = leadersFrom(Json::array({given[index]}), anchor, resolve, kind == "datumFeature")[0];
        continue;
      }
      if (kept[index].contains("point")) {
        continue;
      }
      Json reference = kept[index].at("reference");
      try {
        resolve(anchor.view, reference);
      } catch (const kernel::GeometryFault&) {
        throw;
      } catch (const std::exception&) {
        throw std::invalid_argument("leader " + std::to_string(index + 1) + " is still lost: pick a new object for it");
      }
    }
    if (kind == "balloon") {
      // The occurrence, part and item of the component the leader now ends on; refused when it is not in the parts list.
      numberBalloon(drawing, a, structure);
    }
  } else {
    std::vector<Primitive> refs;
    for (std::size_t index = 0; index < given.size(); ++index) {
      const std::string which = "reference " + std::to_string(index + 1);
      Primitive p;
      if (given[index].is_null()) {
        Json reference = kept[index];
        try {
          p = centreRef(kind, anchor.view, reference, resolve, holes);
        } catch (const kernel::GeometryFault&) {
          throw;
        } catch (const std::exception&) {
          throw std::invalid_argument(which + " is still lost: pick a new object for it");
        }
      } else {
        const Json& reference = given[index];
        if (reference.is_object() && reference.contains("point") && !takesPoints(kind)) {
          throw std::invalid_argument("a " + kind + " references whole curves, not their ends or centres");
        }
        if (kind == "centerline3d") {
          Json stored = referencesFrom(Json::array({reference}), false)[0];
          stored.erase("near");
          Primitive drawn;
          referenceKept(reference, anchor, resolve, drawn);
          p = centreRef(kind, anchor.view, stored, resolve, holes);
          a["references"][index] = stored;
        } else {
          a["references"][index] = referenceKept(reference, anchor, resolve, p);
        }
      }
      a["measured"][index] = primitiveJson(p);
      refs.push_back(p);
    }
    requireCentreFit(kind, refs);
    if (circular(kind) && !a.value("full", true)) {
      requireSpan(refs);
    }
  }
  // The checks of an edit, and for a balloon the item of the component its leader now ends on.
  Json changed = made(drawing, Json{{"id", id}}, resolve, &a, holes, structure, curves);
  changed["id"] = id;
  *findAnnotation(drawing, id) = std::move(changed);
  return drawing;
}

Json removeAnnotation(Json drawing, std::uint32_t id) {
  findAnnotation(drawing, id);
  Json& annotations = drawing["annotations"];
  annotations.erase(std::remove_if(annotations.begin(), annotations.end(), [&](const Json& one) { return one["id"] == id; }), annotations.end());
  return drawing;
}

Json dropOrphanAnnotations(Json drawing) {
  if (!drawing.contains("annotations")) {
    return drawing;
  }
  std::set<std::uint32_t> views;
  std::set<std::uint32_t> sheets;
  std::set<std::uint32_t> dimensions;
  for (const Json& view : drawing.at("views")) {
    views.insert(view.at("id").get<std::uint32_t>());
  }
  for (const Json& sheet : drawing.at("sheets")) {
    sheets.insert(sheet.at("id").get<std::uint32_t>());
  }
  for (const Json& dimension : drawing.value("dimensions", Json::array())) {
    dimensions.insert(dimension.at("id").get<std::uint32_t>());
  }
  Json& annotations = drawing["annotations"];
  annotations.erase(std::remove_if(annotations.begin(), annotations.end(),
                                   [&](const Json& one) {
                                     return (one.contains("view") && !views.contains(one["view"].get<std::uint32_t>())) ||
                                            (one.contains("sheet") && !sheets.contains(one["sheet"].get<std::uint32_t>())) ||
                                            (one.contains("attach") && !dimensions.contains(one["attach"]["dimension"].get<std::uint32_t>()));
                                   }),
                    annotations.end());
  return drawing;
}

Json layAnnotations(const Json& drawing, const Json& params, const Resolver& resolve, const Json& dimensions, const HoleFinder* holes, const Structure* structure,
                    const ViewCurves* curves, const TextReferences* references) {
  for (const auto& [key, value] : params.items()) {
    if (key != "doc" && key != "sheet") {
      throw std::invalid_argument("drawingAnnotation.list has no " + key);
    }
  }
  std::uint32_t sheet = 0;
  if (params.contains("sheet")) {
    sheet = idOf(params["sheet"], "a sheet");
    requireSheet(drawing, sheet);
  }
  Json laid = Json::array();
  if (!drawing.contains("annotations")) {
    return {{"annotations", laid}};
  }
  const Json described = sizedSheets(drawing);
  const std::map<std::uint32_t, Json> byId = dimensionsById(dimensions);
  // The hatches last, each leaving unhatched the boxes of what else is drawn on its sheet; listed in the order kept.
  std::map<std::uint32_t, std::vector<std::array<double, 4>>> boxes;
  std::vector<std::size_t> later;
  bool islanded = false;
  for (std::size_t pass = 0; pass < 2; ++pass) {
    for (std::size_t i = 0; i < drawing["annotations"].size(); ++i) {
      const Json& annotation = drawing["annotations"][i];
      const std::string kind = annotation.at("kind").get<std::string>();
      const bool hatch = hatchKind(kind);
      if (hatch != (pass == 1)) {
        continue;
      }
      const Anchor anchor = anchorOf(drawing, annotation);
      if (sheet != 0 && anchor.sheet != sheet) {
        continue;
      }
      if (hatch && !islanded) {
        for (const Json& sheetOf : drawing.at("sheets")) {
          const auto id = sheetOf.at("id").get<std::uint32_t>();
          boxes[id] = islandsOf(laid, dimensions, id);
        }
        islanded = true;
      }
      // One annotation that cannot be laid out leaves the others and the sheet drawn: it is listed retained, drawing nothing.
      try {
        laid.push_back(laidOf(drawing, described, annotation, resolve, byId, holes, structure, curves, boxes[anchor.sheet], references));
      } catch (const kernel::GeometryFault&) {
        throw;
      } catch (const std::exception&) {
        laid.push_back({{"id", annotation.at("id")}, {"kind", annotation.at("kind")}, {"sheet", anchor.sheet}, {"state", "retained"}, {"failed", true},
                        {"leaders", Json::array()}, {"items", Json::array()}, {"box", Json::array({0.0, 0.0, 0.0, 0.0})}});
      }
      later.push_back(i);
    }
  }
  std::vector<std::size_t> order(later.size());
  std::iota(order.begin(), order.end(), 0);
  std::sort(order.begin(), order.end(), [&](std::size_t a, std::size_t b) { return later[a] < later[b]; });
  Json ordered = Json::array();
  for (const std::size_t k : order) {
    ordered.push_back(std::move(laid[k]));
  }
  return {{"annotations", ordered}};
}

Json layAnnotation(const Json& drawing, std::uint32_t id, const Resolver& resolve, const Json& dimensions, const HoleFinder* holes, const Structure* structure,
                   const ViewCurves* curves, const TextReferences* references) {
  for (const Json& annotation : drawing.value("annotations", Json::array())) {
    if (annotation.at("id") == id) {
      return laidOf(drawing, sizedSheets(drawing), annotation, resolve, dimensionsById(dimensions), holes, structure, curves, {}, references);
    }
  }
  throw std::invalid_argument("the drawing has no annotation " + std::to_string(id));
}

Json previewAnnotation(const Json& drawing, const Json& params, const Resolver& resolve, const Json& dimensions, const HoleFinder* holes, const Structure* structure,
                       const ViewCurves* curves, const TextReferences* references) {
  const Json annotation = made(drawing, params, resolve, nullptr, holes, structure, curves);
  std::vector<std::array<double, 4>> islands;
  if (hatchKind(annotation.at("kind").get<std::string>())) {
    // The same islands as the list leaves: the other annotations of the sheet laid out, and its dimensions.
    const std::uint32_t sheet = anchorOf(drawing, annotation).sheet;
    Json others = Json::array();
    for (const Json& one : drawing.value("annotations", Json::array())) {
      if (!hatchKind(one.at("kind").get<std::string>()) && anchorOf(drawing, one).sheet == sheet) {
        try {
          others.push_back(laidOf(drawing, sizedSheets(drawing), one, resolve, dimensionsById(dimensions), holes, structure, nullptr, {}, references));
        } catch (const kernel::GeometryFault&) {
          throw;
        } catch (const std::exception&) {
          continue;
        }
      }
    }
    islands = islandsOf(others, dimensions, sheet);
  }
  return laidOf(drawing, sizedSheets(drawing), annotation, resolve, dimensionsById(dimensions), holes, structure, curves, islands, references);
}

void checkAnnotations(const Json& drawing) {
  if (!drawing.contains("annotations") && !drawing.contains("nextAnnotation")) {
    return;
  }
  const std::uint32_t next = idOf(drawing.at("nextAnnotation"), "an annotation");
  std::set<std::uint32_t> seen;
  for (const Json& annotation : drawing.at("annotations")) {
    const std::uint32_t id = idOf(annotation.at("id"), "an annotation");
    if (!seen.insert(id).second || id >= next) {
      throw std::invalid_argument("the ids of the annotations of the drawing are not unique");
    }
    const std::string kind = annotation.at("kind").get<std::string>();
    if (holeKind(kind)) {
      if (kind == "holeCallout") {
        checkHoleCallout(drawing, annotation);
      } else {
        checkHoleTable(drawing, annotation);
      }
      continue;
    }
    if (listKind(kind)) {
      checkList(drawing, annotation);
      continue;
    }
    if (tabularKind(kind)) {
      checkTabularNote(drawing, annotation);
      continue;
    }
    if (hatchKind(kind)) {
      checkHatch(drawing, annotation);
      continue;
    }
    if (!oneOf(kinds, kind)) {
      throw std::invalid_argument("an annotation of an unknown kind");
    }
    const std::vector<Field> fields = fieldsOf(kind);
    for (const auto& [key, value] : annotation.items()) {
      const bool common = key == "id" || key == "kind" || key == "sheet" || key == "view" || key == "origin" || key == "leaders" || key == "arrow" ||
                          key == "stub" || key == "attach" || key == "references" || key == "measured" || (kind == "balloon" && balloonKey(key));
      if (!common && std::none_of(fields.begin(), fields.end(), [&](const Field& field) { return key == field.key; })) {
        throw std::invalid_argument("an annotation has no " + key);
      }
    }
    if (annotation.contains("view") == annotation.contains("sheet")) {
      throw std::invalid_argument("an annotation is in a view or on a sheet");
    }
    anchorOf(drawing, annotation);
    Json copy = {{"kind", kind}};
    applyFields(kind, annotation, copy);
    for (const Field& field : fields) {
      if (annotation.contains(field.key) && copy[field.key] != annotation[field.key]) {
        throw std::invalid_argument("a field of an annotation is not in its form");
      }
    }
    if (annotation.contains("attach")) {
      const Json* attached = kind == "featureControlFrame" ? dimensionIn(drawing, idOf(annotation["attach"].at("dimension"), "a dimension")) : nullptr;
      if (attached == nullptr || attached->contains("set")) {
        throw std::invalid_argument("an annotation is attached to a dimension that is not there");
      }
    } else if (!centred(kind)) {
      pointFrom(annotation.at("origin"), "an origin");
    }
    for (const Json& leader : annotation.value("leaders", Json::array())) {
      if (leader.contains("point")) {
        pointFrom(leader["point"], "a point");
      } else {
        referencesFrom(Json::array({leader.at("reference")}), true);
        primitiveOf(leader.at("measured"));
        if (leader.contains("along") && !leader["along"].is_number()) {
          throw std::invalid_argument("where a leader ends along its object is a number");
        }
      }
    }
    if (annotation.contains("arrow")) {
      nameFrom(annotation["arrow"], "the end of a leader", {"dot", "none"});
    }
    if (annotation.contains("stub") && annotation["stub"] != false) {
      throw std::invalid_argument("a stub kept is false");
    }
    if (kind == "balloon") {
      checkBalloon(annotation);
    }
    if (centred(kind)) {
      const std::vector<Primitive> refs = measuredOf(annotation);
      requireCentreFit(kind, refs);
      referencesFrom(annotation.at("references"), true, mostReferences(kind));
      if (refs.size() != annotation["references"].size()) {
        throw std::invalid_argument("a centre line keeps what each of its references measured");
      }
    }
  }
}

Json annotationFields(const std::string& kind, const Json& params) {
  Json fields = Json::object();
  applyFields(kind, params, fields);
  return fields;
}

}  // namespace model::drawing
