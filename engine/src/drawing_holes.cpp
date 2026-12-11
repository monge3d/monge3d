// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

// The text of a hole callout, its symbols drawn as strokes, and the Hole and
// Thread Callout annotation. Holes are recognised in `drawing_hole_analysis.cpp`.

#include "drawing_holes.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <map>
#include <set>
#include <numbers>
#include <stdexcept>
#include <string>
#include <vector>


namespace model::drawing {

namespace {
using Point = std::array<double, 2>;
}  // namespace

// --- the callout ---------------------------------------------------------------------------------

std::string decimal(double value, int precision) {
  std::array<char, 64> buffer{};
  std::snprintf(buffer.data(), buffer.size(), "%.*f", precision, value);
  std::string text = buffer.data();
  if (text.find('.') != std::string::npos) {
    text.erase(text.find_last_not_of('0') + 1);
    if (text.back() == '.') {
      text.pop_back();
    }
  }
  return text == "-0" ? "0" : text;
}

std::string languageOf(const Json& drawing) { return drawing.value("titleBlock", Json::object()).value("language", "en") == "fr" ? "fr" : "en"; }

std::vector<CalloutLine> calloutOf(const Json& hole, const std::string& language, bool withCount, double lengthUnit) {
  const std::string thru = language == "fr" ? " TRAVERSANT" : " THRU";
  const auto size = [lengthUnit](double value) {
    if (lengthUnit == 1.0) {
      return decimal(value, 2);
    }
    std::array<char, 64> buffer{};
    std::snprintf(buffer.data(), buffer.size(), "%.3f", value / lengthUnit);
    return std::string(buffer.data());
  };
  const auto depthOf = [&](CalloutLine& line, const std::string& before, bool through, const Json& depth) {
    if (through) {
      line.push_back({false, before + thru});
      return;
    }
    line.push_back({false, before + " "});
    line.push_back({true, "depth"});
    line.push_back({false, size(depth.get<double>())});
  };
  std::vector<CalloutLine> lines;
  const int count = hole.value("count", 1);
  // ISO 129-1: the number of features and a multiplication sign, U+00D7.
  const std::string prefix = withCount && count > 1 ? std::to_string(count) + " \xC3\x97 " : "";
  const bool through = hole.at("through").get<bool>();
  const std::string bore = "\xC3\x98" + size(hole.at("diameter").get<double>());
  if (hole.contains("unsupported")) {
    const bool tapered = hole["unsupported"] == "tapered";
    const char* words = language == "fr" ? (tapered ? " PER\xC3\x87" "AGE CONIQUE NON PRIS EN CHARGE" : " COMBINAISON NON PRISE EN CHARGE")
                                         : (tapered ? " TAPERED HOLE NOT SUPPORTED" : " COMBINATION NOT SUPPORTED");
    lines.push_back({{false, prefix + bore + words}});
    return lines;
  }
  if (hole.contains("thread")) {
    const Json& thread = hole["thread"];
    const bool threadThrough = thread.value("through", false);
    lines.emplace_back();
    depthOf(lines.back(), prefix + thread.at("designation").get<std::string>(), threadThrough, thread.value("depth", Json(0.0)));
    if (!(threadThrough && through)) {
      lines.emplace_back();
      depthOf(lines.back(), bore, through, hole.value("depth", Json(0.0)));
    }
  } else {
    lines.emplace_back();
    depthOf(lines.back(), prefix + bore, through, hole.value("depth", Json(0.0)));
  }
  const auto chamfer = [&](const Json& c) {
    return CalloutLine{{true, "countersink"},
                       {false, " \xC3\x98" + size(c.at("diameter").get<double>()) + " \xC3\x97 " + decimal(c.at("angle").get<double>(), 1) + "\xC2\xB0"}};
  };
  CalloutLine entry;
  if (hole.contains("cbore")) {
    const Json& c = hole["cbore"];
    entry = {{true, "counterbore"}, {false, " \xC3\x98" + size(c.at("diameter").get<double>()) + " "}, {true, "depth"}, {false, size(c.at("depth").get<double>())}};
  } else if (hole.contains("csink")) {
    entry = chamfer(hole["csink"]);
  }
  const CalloutLine exit = hole.contains("exitChamfer") ? chamfer(hole["exitChamfer"]) : CalloutLine{};
  // The side the view looks at first, then the far side, marked: Near side and far side.
  const bool farEntry = hole.value("farEntry", false);
  CalloutLine near = farEntry ? exit : entry;
  CalloutLine far = farEntry ? entry : exit;
  if (!near.empty()) {
    lines.push_back(std::move(near));
  }
  if (!far.empty()) {
    far.back().text += language == "fr" ? " C\xC3\x94T\xC3\x89 OPPOS\xC3\x89" : " FAR SIDE";
    lines.push_back(std::move(far));
  }
  return lines;
}

std::string plainOf(const CalloutLine& line) {
  std::string out;
  for (const Token& token : line) {
    if (!token.symbol) {
      out += token.text;
    } else if (token.text == "depth") {
      out += "\xE2\x86\xA7";
    } else if (token.text == "counterbore") {
      out += "\xE2\x8C\xB4";
    } else {
      out += "\xE2\x8C\xB5";
    }
  }
  return out;
}

namespace {
// ISO 129-1 symbols, as wide as a capital is high, and the space they keep each side.
double symbolWidth(const std::string& name, double height) { return name == "depth" ? 0.7 * height : height; }
}  // namespace

double widthOf(const CalloutLine& line, double height) {
  double width = 0.0;
  for (const Token& token : line) {
    width += token.symbol ? symbolWidth(token.text, height) : display::advanceOf(token.text, height);
  }
  return width;
}

void drawLine(std::vector<display::Item>& items, const CalloutLine& line, display::Point foot, double height, double width) {
  using display::Item;
  using display::Layer;
  double x = foot[0];
  const double y = foot[1];
  const auto stroke = [&](std::vector<display::Point> points) {
    Item item;
    item.kind = Item::Kind::Polyline;
    item.layer = Layer::Dimensions;
    item.width = width;
    item.points = std::move(points);
    items.push_back(std::move(item));
  };
  for (const Token& token : line) {
    if (!token.symbol) {
      // SVG collapses the spaces at the ends of a text: they are kept as a shift of the text instead.
      const std::size_t first = token.text.find_first_not_of(' ');
      if (first != std::string::npos) {
        const std::string trimmed = token.text.substr(first, token.text.find_last_not_of(' ') - first + 1);
        items.push_back(display::text(Layer::Dimensions, trimmed, {x + display::advanceOf(token.text.substr(0, first), height), y}, height, 0.0, Item::Anchor::Left));
      }
      x += display::advanceOf(token.text, height);
      continue;
    }
    const double w = symbolWidth(token.text, height);
    const double h = height;
    if (token.text == "depth") {
      // An arrow down onto a bar: the depth symbol of ISO 129-1 (ASME Y14.5 draws it so too).
      const double m = x + w / 2.0;
      stroke({{m, y + h}, {m, y}});
      stroke({{x + 0.1 * w, y + 0.45 * h}, {m, y}, {x + 0.9 * w, y + 0.45 * h}});
      stroke({{x, y}, {x + w, y}});
    } else if (token.text == "counterbore") {
      // A box open at its top, as high as two thirds of a capital.
      stroke({{x + 0.1 * w, y + 0.65 * h}, {x + 0.1 * w, y}, {x + 0.9 * w, y}, {x + 0.9 * w, y + 0.65 * h}});
    } else {
      // A V of 90 degrees standing on the line.
      stroke({{x + 0.1 * w, y + 0.4 * w}, {x + 0.5 * w, y}, {x + 0.9 * w, y + 0.4 * w}});
    }
    x += w;
  }
}

Json holeFrom(const Json& value) {
  const auto number = [](const Json& v, const char* what) {
    if (!v.is_number() || !std::isfinite(v.get<double>()) || std::abs(v.get<double>()) > 1e6) {
      throw std::invalid_argument(std::string("a hole kept by a drawing has a number for its ") + what);
    }
    return v.get<double>();
  };
  if (!value.is_object() || !value.contains("diameter") || !value.contains("through") || !value["through"].is_boolean()) {
    throw std::invalid_argument("a hole kept by a drawing is {diameter, through, ...}");
  }
  Json out = {{"diameter", number(value["diameter"], "diameter")}, {"through", value["through"]}};
  if (value.contains("depth")) {
    out["depth"] = number(value["depth"], "depth");
  }
  for (const char* key : {"cbore", "csink", "exitChamfer"}) {
    if (value.contains(key)) {
      const Json& part = value[key];
      const char* second = std::string(key) == "cbore" ? "depth" : "angle";
      if (!part.is_object() || part.size() != 2 || !part.contains("diameter") || !part.contains(second)) {
        throw std::invalid_argument("a counterbore, countersink or exit chamfer kept by a drawing is {diameter, depth or angle}");
      }
      out[key] = {{"diameter", number(part.at("diameter"), "diameter")}, {second, number(part.at(second), second)}};
    }
  }
  if (value.contains("thread")) {
    const Json& t = value["thread"];
    if (!t.is_object() || !t.contains("designation") || !t["designation"].is_string() || t["designation"].get<std::string>().size() > longestDesignation ||
        !t.contains("through") || !t["through"].is_boolean() || t["through"].get<bool>() == t.contains("depth")) {
      throw std::invalid_argument("a thread kept by a drawing is {designation, through, depth unless through}");
    }
    for (const char c : t["designation"].get<std::string>()) {
      if (static_cast<unsigned char>(c) < 0x20) {
        throw std::invalid_argument("a thread designation has no control character");
      }
    }
    out["thread"] = {{"designation", t["designation"]}, {"through", t["through"]}};
    if (t.contains("depth")) {
      out["thread"]["depth"] = number(t["depth"], "thread depth");
    }
  }
  if (value.contains("count")) {
    const Json& c = value["count"];
    if (!c.is_number_integer() || c.get<std::int64_t>() < 1 || c.get<std::int64_t>() > 100000) {
      throw std::invalid_argument("the count of a hole kept by a drawing is a whole number above 0");
    }
    out["count"] = c;
  }
  if (value.contains("unsupported")) {
    if (value["unsupported"] != "combination" && value["unsupported"] != "tapered") {
      throw std::invalid_argument("a hole kept by a drawing is unsupported as a combination or as tapered");
    }
    out["unsupported"] = value["unsupported"];
  }
  if (out.contains("exitChamfer")) {
    const double angle = out["exitChamfer"]["angle"].get<double>();
    if (!out["through"].get<bool>() || !(angle > 0.0 && angle < 180.0) || !(out["exitChamfer"]["diameter"].get<double>() > out["diameter"].get<double>())) {
      throw std::invalid_argument("an exit chamfer kept by a drawing is on a through hole, wider than its bore, at an angle between 0 and 180 degrees");
    }
  }
  if (value.contains("farEntry")) {
    if (value["farEntry"] != true) {
      throw std::invalid_argument("farEntry kept by a drawing is true");
    }
    out["farEntry"] = true;
  }
  if ((out.contains("depth") == out["through"].get<bool>())) {
    throw std::invalid_argument("a hole kept by a drawing has a depth unless it goes through");
  }
  return out;
}

bool holeKind(const std::string& kind) { return kind == "holeCallout" || kind == "holeTable"; }

// --- what the two files share --------------------------------------------------------------------

namespace holes {

Point pointOf(const Json& value, const char* what) {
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
    p.start = pointOf(value.at("at"), "a point");
  } else if (value["kind"] == "line") {
    p.kind = Primitive::Kind::Line;
    p.start = pointOf(value.at("start"), "a point");
    p.end = pointOf(value.at("end"), "a point");
  } else if (value["kind"] == "circle") {
    p.kind = Primitive::Kind::Circle;
    p.center = pointOf(value.at("center"), "a point");
    const Json& r = value.at("radius");
    if (!r.is_number() || !(r.get<double>() >= 0.0) || r.get<double>() > 1e6) {
      throw std::invalid_argument("a radius is a number from 0 to 1e6");
    }
    p.radius = r.get<double>();
    p.start = pointOf(value.at("start"), "a point");
    p.end = pointOf(value.at("end"), "a point");
    if (!value.at("full").is_boolean()) {
      throw std::invalid_argument("full is true or false");
    }
    p.full = value["full"].get<bool>();
  } else {
    throw std::invalid_argument("a measured primitive is a point, a line or a circle");
  }
  return p;
}

Json sheetOf(const Json& drawing, std::uint32_t sheet) {
  const Json described = describe({{"sheets", drawing.at("sheets")}, {"views", Json::array()}});
  for (const Json& one : described.at("sheets")) {
    if (one.at("id") == sheet) {
      return one;
    }
  }
  throw std::invalid_argument("the drawing has no sheet " + std::to_string(sheet));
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
    if (item.kind == display::Item::Kind::Text) {
      const double width = display::advanceOf(item.text, item.height);
      const double left = item.anchor == display::Item::Anchor::Left ? 0.0 : item.anchor == display::Item::Anchor::Centre ? width / 2.0 : width;
      take({item.center[0] - left, item.center[1]});
      take({item.center[0] - left + width, item.center[1] + item.height});
    } else if (item.kind == display::Item::Kind::Arc) {
      take({item.center[0] - item.radius, item.center[1] - item.radius});
      take({item.center[0] + item.radius, item.center[1] + item.radius});
    } else {
      for (const Point& p : item.points) {
        take(p);
      }
    }
  }
  return x0 > x1 ? Json::array({0.0, 0.0, 0.0, 0.0}) : Json::array({x0, y0, x1, y1});
}

display::Item arrowItem(display::Point tip, display::Point towards) {
  const double l = std::hypot(towards[0], towards[1]);
  const Point d = l < 1e-12 ? Point{1.0, 0.0} : Point{towards[0] / l, towards[1] / l};
  constexpr double length = 3.0;
  const double half = length * std::tan(15.0 * std::numbers::pi / 180.0);
  const Point base{tip[0] - d[0] * length, tip[1] - d[1] * length};
  display::Item item;
  item.kind = display::Item::Kind::Arrow;
  item.layer = display::Layer::Dimensions;
  item.points = {tip, {base[0] - d[1] * half, base[1] + d[0] * half}, {base[0] + d[1] * half, base[1] - d[0] * half}};
  return item;
}

}  // namespace holes

// --- the Hole and Thread Callout annotation ----------------------------------------------------------

namespace {

constexpr double capital = 3.5;
constexpr double pitch = 1.6 * capital;
constexpr double stubLength = 5.0;
constexpr double leaderGap = 1.0;

using holes::idOf;
using holes::pointOf;

// Through the breaks of the view, as the annotations place their points.
Point toSheet(const Frame& frame, const Point& p) { return frame.toSheet(p); }
Point fromSheet(const Frame& frame, const Point& p) { return frame.fromSheet(p); }

// The one leader of a callout as the drawing keeps it, and the hole it ends on.
Json leaderKept(const Json& value, std::uint32_t view, const Frame& frame, const Resolver& resolve, const HoleFinder& finder, Json& hole) {
  if (!value.is_array() || value.size() != 1 || !value[0].is_object()) {
    throw std::invalid_argument("a hole callout has one leader, {reference, at}, to a curve of the hole");
  }
  const Json& leader = value[0];
  for (const auto& [key, field] : leader.items()) {
    if (key != "reference" && key != "at") {
      throw std::invalid_argument(key == "point" ? "a hole callout has its leader on a curve of the hole" : "a leader has no " + key);
    }
  }
  if (!leader.contains("reference") || !leader.contains("at")) {
    throw std::invalid_argument("the leader of a hole callout is {reference, at}");
  }
  Json reference = referencesFrom(Json::array({leader["reference"]}), false)[0];
  if (reference.contains("point")) {
    throw std::invalid_argument("a hole callout is on a curve of the hole, not on its ends or centre");
  }
  if (reference.contains("near")) {
    reference["near"] = fromSheet(frame, pointOf(reference["near"], "the point a reference is near"));
  }
  const Primitive p = resolve(view, reference);
  hole = finder.at(view, reference);
  Json kept = {{"reference", reference}, {"measured", holes::primitiveJson(p)}};
  const Point at = fromSheet(frame, pointOf(leader["at"], "the end of a leader"));
  if (p.kind == Primitive::Kind::Line) {
    const Point d{p.end[0] - p.start[0], p.end[1] - p.start[1]};
    const double squared = d[0] * d[0] + d[1] * d[1];
    kept["along"] = squared < 1e-18 ? 0.0 : std::clamp(((at[0] - p.start[0]) * d[0] + (at[1] - p.start[1]) * d[1]) / squared, 0.0, 1.0);
  }
  return kept;
}

Json keptHole(const Json& hole) {
  Json kept = holeFrom(hole);
  kept["count"] = hole.value("count", 1);
  return kept;
}

std::string memoryKey(const Json& annotation) { return Json{"holeCallout", annotation.at("view"), annotation.at("leaders").at(0).at("reference")}.dump(); }

const Json* recalled(const HoleFinder* finder, const Json& annotation) {
  if (finder == nullptr || finder->memory == nullptr) {
    return nullptr;
  }
  const auto found = finder->memory->find(memoryKey(annotation));
  return found == finder->memory->end() ? nullptr : &found->second;
}

}  // namespace

Json madeHoleCallout(const Json& drawing, const Json& params, const Resolver& resolve, const HoleFinder* finder, const Json* before) {
  if (finder == nullptr) {
    throw std::invalid_argument("hole callouts are made by the session");
  }
  for (const auto& [key, value] : params.items()) {
    const bool known = key == "doc" || key == "origin" || key == "leaders" || key == "arrow" || key == "stub" ||
                       (before == nullptr && (key == "kind" || key == "view")) || (before != nullptr && key == "id") ||
                       (before != nullptr && key == "view" && value == before->at("view"));
    if (!known) {
      throw std::invalid_argument(std::string("a holeCallout ").append(before != nullptr && (key == "view" || key == "kind") ? "keeps its " : "has no ").append(key));
    }
  }
  Json a = before != nullptr ? *before : Json{{"kind", "holeCallout"}};
  if (before == nullptr) {
    if (!params.contains("view")) {
      throw std::invalid_argument("a hole callout belongs to the view of its hole");
    }
    a["view"] = idOf(params["view"], "the view of an annotation");
  }
  const std::uint32_t view = a["view"].get<std::uint32_t>();
  const Frame frame = frameOf(drawing, view);
  if (params.contains("origin")) {
    a["origin"] = fromSheet(frame, pointOf(params["origin"], "the origin of an annotation, on the sheet,"));
    pointOf(a["origin"], "the origin of an annotation, in millimetres of its view, within 1e6,");
  } else if (before == nullptr) {
    throw std::invalid_argument("an annotation needs its origin on the sheet");
  }
  if (params.contains("leaders")) {
    Json hole;
    a["leaders"] = Json::array({leaderKept(params["leaders"], view, frame, resolve, *finder, hole)});
    a["hole"] = keptHole(hole);
  } else if (before == nullptr) {
    throw std::invalid_argument("a hole callout has one leader, {reference, at}, to a curve of the hole");
  } else if (const Json* last = recalled(finder, a)) {
    // Kept as it was last laid out, which a retained callout shows.
    a["hole"] = last->at("hole");
    a["leaders"][0]["measured"] = last->at("measured");
  }
  if (params.contains("arrow")) {
    const Json& arrow = params["arrow"];
    if (arrow.is_null() || arrow == "arrow") {
      a.erase("arrow");
    } else if (arrow == "dot" || arrow == "none") {
      a["arrow"] = arrow;
    } else {
      throw std::invalid_argument("the end of a leader is arrow, dot or none");
    }
  }
  if (params.contains("stub")) {
    if (!params["stub"].is_null() && !params["stub"].is_boolean()) {
      throw std::invalid_argument("stub is true or false");
    }
    if (params["stub"].is_null() || params["stub"].get<bool>()) {
      a.erase("stub");
    } else {
      a["stub"] = false;
    }
  }
  return a;
}

Json laidHoleCallout(const Json& drawing, const Json& annotation, const Resolver& resolve, const HoleFinder* finder) {
  const std::uint32_t view = annotation.at("view").get<std::uint32_t>();
  const Frame frame = frameOf(drawing, view);
  const Json sheet = holes::sheetOf(drawing, frame.sheet);
  const double thin = display::weightsOf(sheet.at("width").get<double>(), sheet.at("height").get<double>())[1];
  const Json& leader = annotation.at("leaders").at(0);
  bool retained = false;
  Json reference = leader.at("reference");
  Primitive p;
  Json hole;
  try {
    p = resolve(view, reference);
    if (finder == nullptr) {
      throw std::invalid_argument("no hole finder");
    }
    hole = finder->at(view, reference);
    if (finder->memory != nullptr && finder->remember) {
      (*finder->memory)[memoryKey(annotation)] = {{"hole", keptHole(hole)}, {"measured", holes::primitiveJson(p)}};
    }
  } catch (const kernel::GeometryFault&) {
    throw;
  } catch (const std::exception&) {
    retained = true;
    // What it showed when last laid out, else what it kept when last made or changed.
    const Json* last = recalled(finder, annotation);
    p = holes::primitiveOf(last != nullptr ? last->at("measured") : leader.at("measured"));
    hole = last != nullptr ? last->at("hole") : annotation.at("hole");
  }
  const std::vector<CalloutLine> lines = calloutOf(hole, languageOf(drawing), true, frame.lengthUnit);
  const Point origin = toSheet(frame, pointOf(annotation.at("origin"), "an origin"));
  std::vector<display::Item> items;
  double width = 0.0;
  Json plain = Json::array();
  std::string text;
  for (std::size_t i = 0; i < lines.size(); ++i) {
    drawLine(items, lines[i], {origin[0], origin[1] - capital - static_cast<double>(i) * pitch}, capital, thin);
    width = std::max(width, widthOf(lines[i], capital));
    plain.push_back(plainOf(lines[i]));
    text += (i == 0 ? "" : "\n") + plainOf(lines[i]);
  }
  // The leader leaves the side of the text nearer the hole, at the middle of the first line, and ends on
  // the curve picked: on a circle seen along the axis it points at the centre, as ISO 129-1 draws it.
  const double along = leader.value("along", 0.5);
  const Point target = p.kind == Primitive::Kind::Circle ? toSheet(frame, p.center)
                       : p.kind == Primitive::Kind::Line
                           ? toSheet(frame, Point{p.start[0] + along * (p.end[0] - p.start[0]), p.start[1] + along * (p.end[1] - p.start[1])})
                           : toSheet(frame, p.start);
  const bool left = target[0] < origin[0] + width / 2.0;
  const double y = origin[1] - capital / 2.0;
  const Point attach{left ? origin[0] - leaderGap : origin[0] + width + leaderGap, y};
  Point from = attach;
  if (annotation.value("stub", true)) {
    from = {attach[0] + (left ? -stubLength : stubLength), y};
    items.push_back(display::line(display::Layer::Dimensions, thin, attach, from));
  }
  Point end = target;
  if (p.kind == Primitive::Kind::Circle) {
    const Point c = target;
    const double r = p.radius * frame.scale;
    const double away = std::hypot(from[0] - c[0], from[1] - c[1]);
    end = away < 1e-9 ? Point{c[0] + r, c[1]} : Point{c[0] + r * (from[0] - c[0]) / away, c[1] + r * (from[1] - c[1]) / away};
  }
  items.push_back(display::line(display::Layer::Dimensions, thin, from, end));
  const std::string arrow = annotation.value("arrow", "arrow");
  if (arrow == "arrow") {
    items.push_back(holes::arrowItem(end, {end[0] - from[0], end[1] - from[1]}));
  } else if (arrow == "dot") {
    display::Item dot;
    dot.kind = display::Item::Kind::Fill;
    dot.layer = display::Layer::Dimensions;
    for (int k = 0; k < 16; ++k) {
      const double angle = k * std::numbers::pi / 8.0;
      dot.points.push_back({end[0] + 0.6 * std::cos(angle), end[1] + 0.6 * std::sin(angle)});
    }
    items.push_back(std::move(dot));
  }
  Json laid = {{"kind", "holeCallout"}, {"view", view}, {"sheet", frame.sheet}, {"state", retained ? "retained" : "upToDate"},
               {"origin", origin}, {"leaders", Json::array({{{"end", end}}})}, {"hole", hole}, {"lines", plain}, {"text", text}};
  if (annotation.contains("id")) {
    laid["id"] = annotation["id"];
  }
  for (const char* key : {"arrow", "stub"}) {
    if (annotation.contains(key)) {
      laid[key] = annotation[key];
    }
  }
  for (const char* key : {"member", "group", "faces", "occurrence", "body", "opening", "direction", "internal"}) {
    laid["hole"].erase(key);
  }
  display::List list;
  list.items = items;
  laid["items"] = display::toJson(list)["items"];
  laid["box"] = holes::boxOf(items);
  return laid;
}

Json layHoleCalloutOnPlane(const Json& hole, const std::array<double, 2>& centre, double radius, const std::array<double, 2>& origin, double thin) {
  const std::vector<CalloutLine> lines = calloutOf(hole, "en", true);
  std::vector<display::Item> items;
  double width = 0.0;
  Json plain = Json::array();
  std::string text;
  for (std::size_t i = 0; i < lines.size(); ++i) {
    drawLine(items, lines[i], {origin[0], origin[1] - capital - static_cast<double>(i) * pitch}, capital, thin);
    width = std::max(width, widthOf(lines[i], capital));
    plain.push_back(plainOf(lines[i]));
    text += (i == 0 ? "" : "\n") + plainOf(lines[i]);
  }
  const bool left = centre[0] < origin[0] + width / 2.0;
  const double y = origin[1] - capital / 2.0;
  const Point attach{left ? origin[0] - leaderGap : origin[0] + width + leaderGap, y};
  const Point from{attach[0] + (left ? -stubLength : stubLength), y};
  items.push_back(display::line(display::Layer::Dimensions, thin, attach, from));
  const double away = std::hypot(from[0] - centre[0], from[1] - centre[1]);
  const Point end = away < 1e-9 ? Point{centre[0] + radius, centre[1]} : Point{centre[0] + radius * (from[0] - centre[0]) / away, centre[1] + radius * (from[1] - centre[1]) / away};
  items.push_back(display::line(display::Layer::Dimensions, thin, from, end));
  items.push_back(holes::arrowItem(end, {end[0] - from[0], end[1] - from[1]}));
  display::List list;
  list.items = items;
  return {{"items", display::toJson(list)["items"]}, {"lines", plain}, {"text", text}, {"end", end}};
}

void forgetHoleMemory(const Json& drawing, std::map<std::string, Json>& memory) {
  std::set<std::string> kept;
  for (const Json& a : drawing.value("annotations", Json::array())) {
    const std::string kind = a.value("kind", "");
    if (kind == "holeCallout" && a.contains("leaders") && !a["leaders"].empty()) {
      kept.insert(memoryKey(a));
    } else if (kind == "holeTable" && a.contains("references")) {
      kept.insert(Json{"holeTable", a.at("view"), a.at("references")}.dump());
    }
  }
  std::erase_if(memory, [&](const auto& entry) { return !kept.contains(entry.first); });
}

void checkHoleCallout(const Json& drawing, const Json& annotation) {
  for (const auto& [key, value] : annotation.items()) {
    if (key != "id" && key != "kind" && key != "view" && key != "origin" && key != "leaders" && key != "arrow" && key != "stub" && key != "hole") {
      throw std::invalid_argument("a hole callout has no " + key);
    }
  }
  frameOf(drawing, idOf(annotation.at("view"), "the view of an annotation"));
  pointOf(annotation.at("origin"), "an origin");
  const Json& leaders = annotation.at("leaders");
  if (!leaders.is_array() || leaders.size() != 1 || !leaders[0].is_object() || !leaders[0].contains("reference")) {
    throw std::invalid_argument("a hole callout has one leader to a curve of the hole");
  }
  referencesFrom(Json::array({leaders[0]["reference"]}), true);
  holes::primitiveOf(leaders[0].at("measured"));
  if (leaders[0].contains("along") && (!leaders[0]["along"].is_number() || !(leaders[0]["along"].get<double>() >= 0.0) || leaders[0]["along"].get<double>() > 1.0)) {
    throw std::invalid_argument("where a leader ends along its line is a fraction from 0 to 1");
  }
  if (holeFrom(annotation.at("hole")) != annotation["hole"]) {
    throw std::invalid_argument("the hole a callout keeps is not in its form");
  }
  if (annotation.contains("arrow") && annotation["arrow"] != "dot" && annotation["arrow"] != "none") {
    throw std::invalid_argument("the end of a leader kept is dot or none");
  }
  if (annotation.contains("stub") && annotation["stub"] != false) {
    throw std::invalid_argument("a stub kept is false");
  }
}

}  // namespace model::drawing
