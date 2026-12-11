// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "drawing_sketch.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <functional>
#include <map>
#include <numbers>
#include <optional>
#include <set>
#include <stdexcept>
#include <string>
#include <vector>

#include "kernel/solid.hpp"
#include "sketch/sketch.hpp"

namespace model::drawing {

namespace {

bool sheetExists(const Json& drawing, const Json& sheet) {
  const Json& sheets = drawing.at("sheets");
  return std::any_of(sheets.begin(), sheets.end(), [&](const Json& one) { return one.at("id") == sheet; });
}

bool viewExists(const Json& drawing, const Json& view) {
  const Json& views = drawing.at("views");
  return std::any_of(views.begin(), views.end(), [&](const Json& one) { return one.at("id") == view; });
}

std::uint32_t idFrom(const Json& value, const char* what) {
  if (!value.is_number_unsigned() || value.get<std::uint64_t>() > 0xFFFFFFFFULL) {
    throw std::invalid_argument(std::string("a sketch of a drawing names its ") + what + " by its id");
  }
  return value.get<std::uint32_t>();
}

// The entities and constraints as the sketcher reads them, the reference of each entity checked.
void checkContent(const Json& entities, const Json& constraints, bool ofView, bool kept) {
  if (!entities.is_array() || !constraints.is_array()) {
    throw std::invalid_argument("a sketch of a drawing has entities and constraints, two arrays");
  }
  for (const Json& entity : entities) {
    if (!entity.is_object()) {
      throw std::invalid_argument("an entity of a sketch is an object");
    }
    if (!entity.contains("reference")) {
      continue;
    }
    if (!ofView) {
      throw std::invalid_argument("only the sketch of a view references its edges");
    }
    const std::string type = entity.value("type", "");
    if (type != "point" && type != "line" && type != "circle" && type != "arc") {
      throw std::invalid_argument("a reference of a sketch is a point, a line, a circle or an arc");
    }
    // A sketch given back as `list` laid it keeps its references as the drawing does.
    referencesFrom(Json::array({entity["reference"]}), kept || (entity["reference"].is_object() && entity["reference"].contains("outward")), 1);
  }
  for (const Json& constraint : constraints) {
    if (!constraint.is_object() || (constraint.contains("value") && !constraint["value"].is_number())) {
      throw std::invalid_argument("a constraint of a sketch of a drawing is an object whose value is a number");
    }
  }
  // Solving refuses an entity or a constraint that refers to something of the wrong kind or that does not exist.
  sketch::Sketch parsed = sketchFromJson({{"entities", entities}, {"constraints", constraints}});
  sketch::solve(parsed, std::nullopt, false);
}

// The fields a sketch keeps beside its content: `csys`, five of its entities that make its
// coordinate system, `references`, dimensions shown and never solved, `nextId`, the next id the
// sketcher gives, and `constraintSymbols`, whether the sheet shows its constraint symbols.
constexpr std::array<const char*, 4> keptFields{"csys", "references", "nextId", "constraintSymbols"};

bool keptField(const std::string& key) {
  return std::any_of(keptFields.begin(), keptFields.end(), [&](const char* one) { return key == one; });
}

void checkKeptFields(const Json& holder, const Json& entities) {
  if (holder.contains("csys")) {
    const Json& csys = holder["csys"];
    std::set<std::uint32_t> ids;
    for (const Json& entity : entities) {
      ids.insert(entity.value("id", 0U));
    }
    const bool named = csys.is_object() && csys.size() == 5 && std::all_of(csys.begin(), csys.end(), [&](const Json& id) {
                         return id.is_number_unsigned() && ids.contains(id.get<std::uint32_t>());
                       });
    if (!named || !csys.contains("origin") || !csys.contains("xEnd") || !csys.contains("yEnd") || !csys.contains("x") || !csys.contains("y")) {
      throw std::invalid_argument("the coordinate system of a sketch names five of its entities: origin, xEnd, yEnd, x and y");
    }
  }
  if (holder.contains("references")) {
    const Json& references = holder["references"];
    if (!references.is_array() || !std::all_of(references.begin(), references.end(), [](const Json& one) { return one.is_object(); })) {
      throw std::invalid_argument("the reference dimensions of a sketch are an array of objects");
    }
  }
  if (holder.contains("nextId") && !holder["nextId"].is_number_unsigned()) {
    throw std::invalid_argument("the next id of a sketch is a whole number");
  }
  if (holder.contains("constraintSymbols") && !holder["constraintSymbols"].is_boolean()) {
    throw std::invalid_argument("constraintSymbols of a sketch is true or false");
  }
}

std::set<std::uint32_t> csysOf(const Json& stored) {
  std::set<std::uint32_t> ids;
  if (stored.contains("csys")) {
    for (const Json& id : stored["csys"]) {
      ids.insert(id.get<std::uint32_t>());
    }
  }
  return ids;
}

Json& entityById(Json& entities, std::uint32_t id) {
  for (Json& entity : entities) {
    if (entity.value("id", 0U) == id) {
      return entity;
    }
  }
  throw std::invalid_argument("a reference of a sketch ends on a point it does not hold");
}

void place(Json& entities, std::uint32_t point, const std::array<double, 2>& at) {
  Json& found = entityById(entities, point);
  found["x"] = at[0];
  found["y"] = at[1];
}

// Writes where each reference entity is now; one that cannot be found, or that stands for a curve of
// another kind, throws when `strict`, else keeps where it was and is listed in `lost`.
void resolveReferences(Json& entities, std::uint32_t view, const Resolver& resolve, bool strict, std::vector<std::uint32_t>& lost) {
  for (Json& entity : entities) {
    if (!entity.contains("reference")) {
      continue;
    }
    const std::string type = entity.at("type").get<std::string>();
    try {
      Json reference = entity["reference"];
      const Primitive found = resolve(view, reference);
      reference.erase("near");
      using Kind = Primitive::Kind;
      if (type == "point" && found.kind == Kind::Point) {
        entity["x"] = found.start[0];
        entity["y"] = found.start[1];
      } else if (type == "line" && found.kind == Kind::Line) {
        place(entities, entity.at("p1").get<std::uint32_t>(), found.start);
        place(entities, entity.at("p2").get<std::uint32_t>(), found.end);
      } else if (type == "circle" && found.kind == Kind::Circle && found.full) {
        place(entities, entity.at("center").get<std::uint32_t>(), found.center);
        entity["radius"] = found.radius;
      } else if (type == "arc" && found.kind == Kind::Circle && !found.full) {
        place(entities, entity.at("center").get<std::uint32_t>(), found.center);
        place(entities, entity.at("p1").get<std::uint32_t>(), found.start);
        place(entities, entity.at("p2").get<std::uint32_t>(), found.end);
      } else {
        throw std::invalid_argument("a " + type + " of a sketch references a curve of the view of another kind");
      }
      entity["reference"] = std::move(reference);
    } catch (const kernel::GeometryFault&) {
      throw;
    } catch (const std::exception&) {
      if (strict) {
        throw;
      }
      lost.push_back(entity.at("id").get<std::uint32_t>());
    }
  }
}

// Solves the entities in place, every point of a reference held where it is: the edges of the view
// are not the sketch's to move.
sketch::Outcome solveHeld(Json& entities, const Json& constraints) {
  sketch::Sketch held = sketchFromJson({{"entities", entities}, {"constraints", constraints}});
  std::uint32_t next = 1;
  for (const auto& constraint : held.constraints) {
    next = std::max(next, constraint.id + 1);
  }
  for (const Json& entity : entities) {
    if (!entity.contains("reference")) {
      continue;
    }
    for (const char* key : {"p1", "p2", "center"}) {
      if (entity.contains(key)) {
        held.constraints.push_back({next++, "fixed", {entity[key].get<std::uint32_t>()}});
      }
    }
    if (entity.at("type") == "point") {
      held.constraints.push_back({next++, "fixed", {entity["id"].get<std::uint32_t>()}});
    }
    if (entity.at("type") == "circle") {
      held.constraints.push_back({next++, "radius", {entity["id"].get<std::uint32_t>()}, entity.value("radius", 0.0)});
    }
  }
  const std::size_t own = constraints.size();
  sketch::Outcome outcome = sketch::solve(held, std::nullopt, false);
  std::map<std::uint32_t, const sketch::Entity*> byId;
  for (const auto& entity : held.entities) {
    byId[entity.id] = &entity;
  }
  for (Json& entity : entities) {
    const sketch::Entity& solved = *byId.at(entity.at("id").get<std::uint32_t>());
    if (solved.type == "point") {
      entity["x"] = solved.x;
      entity["y"] = solved.y;
    } else if (solved.type == "circle") {
      entity["radius"] = solved.radius;
    }
  }
  // Only the constraints of the sketch are named back: those holding the references are not its own.
  const auto owned = [&](std::uint32_t id) {
    return std::any_of(held.constraints.begin(), held.constraints.begin() + static_cast<std::ptrdiff_t>(own),
                       [&](const sketch::Constraint& one) { return one.id == id; });
  };
  std::erase_if(outcome.failed, [&](std::uint32_t id) { return !owned(id); });
  std::erase_if(outcome.redundant, [&](std::uint32_t id) { return !owned(id); });
  return outcome;
}

Json outcomeJson(const sketch::Outcome& outcome) {
  return {{"solved", outcome.solved}, {"dof", outcome.dof}, {"failed", outcome.failed}, {"redundant", outcome.redundant}};
}

bool sameOwner(const Json& one, const Json& params) {
  return one.contains("view") ? params.contains("view") && one["view"] == params["view"] : !params.contains("view") && one.at("sheet") == params.at("sheet");
}

std::array<double, 2> pointOf(const std::map<std::uint32_t, const Json*>& byId, const Json& entity, const char* key) {
  const Json& point = *byId.at(entity.at(key).get<std::uint32_t>());
  return {point.value("x", 0.0), point.value("y", 0.0)};
}

constexpr double chainGap = 1e-4;
constexpr double arcStep = std::numbers::pi / 24.0;

using Flat = std::array<double, 2>;

std::vector<Flat> arcSamples(const Flat& center, double radius, double from, double sweep) {
  std::vector<Flat> points;
  const int steps = std::max(2, static_cast<int>(std::ceil(sweep / arcStep - 1e-9)));
  for (int i = 0; i <= steps; ++i) {
    const double angle = from + sweep * i / steps;
    points.push_back({center[0] + radius * std::cos(angle), center[1] + radius * std::sin(angle)});
  }
  return points;
}

const Json* sketchOfView(const Json& drawing, std::uint32_t view) {
  if (!drawing.contains("sketches")) {
    return nullptr;
  }
  for (const Json& one : drawing.at("sketches")) {
    if (one.value("view", 0U) == view) {
      return &one;
    }
  }
  return nullptr;
}

}  // namespace

Json sketchBoundary(const Json& drawing, std::uint32_t view, const Json& ids) {
  const Json* sketch = sketchOfView(drawing, view);
  if (sketch == nullptr) {
    throw std::invalid_argument("the view has no sketch to bound a break-out section");
  }
  std::map<std::uint32_t, const Json*> byId;
  for (const Json& entity : sketch->at("entities")) {
    byId[entity.at("id").get<std::uint32_t>()] = &entity;
  }
  std::vector<std::vector<Flat>> pieces;
  for (const Json& id : ids) {
    const auto found = id.is_number_unsigned() ? byId.find(id.get<std::uint32_t>()) : byId.end();
    const std::string type = found != byId.end() ? found->second->value("type", "") : "";
    if (type != "line" && type != "arc" && type != "circle") {
      throw std::invalid_argument("a break-out section is bounded by lines, arcs and circles of the sketch of its view");
    }
    const Json& entity = *found->second;
    if (type == "line") {
      pieces.push_back({pointOf(byId, entity, "p1"), pointOf(byId, entity, "p2")});
      continue;
    }
    const Flat center = pointOf(byId, entity, "center");
    if (type == "circle") {
      if (ids.size() != 1) {
        throw std::invalid_argument("a circle bounds a break-out section alone");
      }
      std::vector<Flat> loop = arcSamples(center, entity.value("radius", 0.0), 0.0, 2.0 * std::numbers::pi);
      loop.pop_back();
      return loop;
    }
    const Flat start = pointOf(byId, entity, "p1");
    const Flat end = pointOf(byId, entity, "p2");
    const double from = std::atan2(start[1] - center[1], start[0] - center[0]);
    double sweep = std::atan2(end[1] - center[1], end[0] - center[0]) - from;
    if (sweep <= 0.0) {
      sweep += 2.0 * std::numbers::pi;
    }
    pieces.push_back(arcSamples(center, std::hypot(start[0] - center[0], start[1] - center[1]), from, sweep));
  }
  const auto near = [](const Flat& a, const Flat& b) { return std::hypot(a[0] - b[0], a[1] - b[1]) < chainGap; };
  if (pieces.size() < 2) {
    throw std::invalid_argument("the sketch curves of a break-out section make one closed loop");
  }
  std::vector<Flat> loop = pieces.front();
  std::vector<bool> used(pieces.size(), false);
  used[0] = true;
  for (std::size_t joined = 1; joined < pieces.size(); ++joined) {
    bool found = false;
    for (std::size_t k = 0; k < pieces.size() && !found; ++k) {
      if (used[k] || !(near(pieces[k].front(), loop.back()) || near(pieces[k].back(), loop.back()))) {
        continue;
      }
      std::vector<Flat> next = pieces[k];
      if (!near(next.front(), loop.back())) {
        std::reverse(next.begin(), next.end());
      }
      loop.insert(loop.end(), next.begin() + 1, next.end());
      used[k] = found = true;
    }
    if (!found) {
      throw std::invalid_argument("the sketch curves of a break-out section make one closed loop");
    }
  }
  if (!near(loop.front(), loop.back())) {
    throw std::invalid_argument("the sketch curves of a break-out section make one closed loop");
  }
  loop.pop_back();
  return loop;
}

Json withSketchBoundaries(const Json& drawing, std::uint32_t view, Json breakOuts) {
  for (Json& breakOut : breakOuts) {
    if (!breakOut.is_object() || !breakOut.contains("sketch")) {
      continue;
    }
    // A boundary given with curves that no longer close is the one kept since: a reopening or another
    // break-out of the view changed must not refuse it.
    try {
      breakOut["boundary"] = sketchBoundary(drawing, view, breakOut["sketch"]);
    } catch (const std::invalid_argument&) {
      if (breakOut.value("boundary", Json::array()).size() < 3) {
        throw;
      }
    }
  }
  return breakOuts;
}

namespace {

// The break-outs of the view bounded by its sketch take the loop of their curves again; one whose
// curves no longer close a valid loop keeps the boundary it had.
void followSketch(Json& drawing, std::uint32_t view) {
  for (Json& stored : drawing.at("views")) {
    if (stored.at("id") != view || !stored.contains("breakOuts")) {
      continue;
    }
    for (Json& breakOut : stored["breakOuts"]) {
      if (!breakOut.contains("sketch")) {
        continue;
      }
      Json probe = Json::object();
      try {
        Json changed = breakOut;
        changed["boundary"] = sketchBoundary(drawing, view, breakOut["sketch"]);
        applyBreaks(probe, {{"breakOuts", Json::array({changed})}});
      } catch (const std::invalid_argument&) {
        probe = Json::object();
      }
      if (probe.contains("breakOuts")) {
        breakOut = probe["breakOuts"][0];
      }
    }
  }
}


using SheetPoint = std::function<std::array<double, 2>(const std::array<double, 2>&)>;
using Vec = std::array<double, 2>;

Vec plus(const Vec& a, const Vec& b) { return {a[0] + b[0], a[1] + b[1]}; }
Vec minus(const Vec& a, const Vec& b) { return {a[0] - b[0], a[1] - b[1]}; }
Vec times(const Vec& a, double k) { return {a[0] * k, a[1] * k}; }
Vec unitOr(const Vec& a, const Vec& fallback) {
  const double l = std::hypot(a[0], a[1]);
  return l > 1e-12 ? Vec{a[0] / l, a[1] / l} : fallback;
}

// The sketch dimensions a finished sketch shows, by the type of drawing dimension each is laid out as.
const std::map<std::string, std::string> laidAs{{"length", "aligned"},   {"distance", "aligned"}, {"hdistance", "horizontal"},
                                                 {"vdistance", "vertical"}, {"radius", "radius"},    {"diameter", "diameter"},
                                                 {"pointLineDistance", "perpendicular"}, {"angle", "angular"}};

std::optional<Primitive> sketchPrimitive(const std::map<std::uint32_t, const Json*>& byId, std::uint32_t id, const SheetPoint& toSheet, double scale) {
  const auto found = byId.find(id);
  if (found == byId.end()) {
    return std::nullopt;
  }
  const Json& entity = *found->second;
  const std::string type = entity.value("type", "");
  Primitive p;
  if (type == "point") {
    p.start = toSheet({entity.value("x", 0.0), entity.value("y", 0.0)});
  } else if (type == "line") {
    p.kind = Primitive::Kind::Line;
    p.start = toSheet(pointOf(byId, entity, "p1"));
    p.end = toSheet(pointOf(byId, entity, "p2"));
  } else if (type == "circle" || type == "arc") {
    p.kind = Primitive::Kind::Circle;
    const Vec center = pointOf(byId, entity, "center");
    p.center = toSheet(center);
    p.full = type == "circle";
    double radius = entity.value("radius", 0.0);
    if (type == "arc") {
      const Vec start = pointOf(byId, entity, "p1");
      radius = std::hypot(start[0] - center[0], start[1] - center[1]);
      p.start = toSheet(start);
      p.end = toSheet(pointOf(byId, entity, "p2"));
    }
    p.radius = scale * radius;
  } else {
    return std::nullopt;
  }
  return p;
}

Vec placeOf(const Primitive& p) {
  return p.kind == Primitive::Kind::Point ? p.start : p.kind == Primitive::Kind::Line ? times(plus(p.start, p.end), 0.5) : p.center;
}

// Where the text of a dimension the sketcher never placed goes, in millimetres of the sheet beside what it measures.
constexpr double defaultTextOffset = 8.0;

Vec defaultCursor(const std::string& as, const std::vector<Primitive>& refs) {
  if (as == "radius" || as == "diameter") {
    return plus(refs[0].center, times({std::numbers::sqrt2 / 2.0, std::numbers::sqrt2 / 2.0}, 1.5 * refs[0].radius));
  }
  if (as == "angular") {
    const Vec da = unitOr(minus(refs[0].end, refs[0].start), {1.0, 0.0});
    const Vec db = unitOr(minus(refs[1].end, refs[1].start), {0.0, 1.0});
    const double across = da[0] * db[1] - da[1] * db[0];
    if (std::abs(across) < 1e-9) {
      return placeOf(refs[0]);
    }
    const Vec gap = minus(refs[1].start, refs[0].start);
    const Vec o = plus(refs[0].start, times(da, (gap[0] * db[1] - gap[1] * db[0]) / across));
    const Vec ua = unitOr(minus(placeOf(refs[0]), o), da);
    const Vec ub = unitOr(minus(placeOf(refs[1]), o), db);
    return plus(o, times(unitOr(plus(ua, ub), ua), 2.0 * defaultTextOffset));
  }
  const Vec a = refs.size() == 1 ? refs[0].start : placeOf(refs[0]);
  const Vec b = refs.size() == 1 ? refs[0].end : placeOf(refs[1]);
  const Vec u = unitOr(minus(b, a), {1.0, 0.0});
  return plus(times(plus(a, b), 0.5), times({-u[1], u[0]}, defaultTextOffset));
}

// The sketch's own dimensions and its reference dimensions laid out as drawing dimensions, each with the
// `constraint` it shows and its `label` in the coordinates of the sketch.
Json sketchDimensions(const Json& stored, const std::map<std::uint32_t, const Json*>& byId, const SheetPoint& toSheet, const SheetPoint& fromSheet,
                      const Frame& frame) {
  Json laid = Json::array();
  for (const bool reference : {false, true}) {
    for (const Json& constraint : stored.value(reference ? "references" : "constraints", Json::array())) {
      const auto as = laidAs.find(constraint.value("type", ""));
      if (as == laidAs.end()) {
        continue;
      }
      std::vector<Primitive> refs;
      for (const Json& ref : constraint.value("refs", Json::array())) {
        if (const auto p = sketchPrimitive(byId, ref.get<std::uint32_t>(), toSheet, frame.scale)) {
          refs.push_back(*p);
        }
      }
      const bool round = as->second == "radius" || as->second == "diameter";
      if (refs.empty() || refs.size() != constraint.at("refs").size() || (round && refs[0].kind != Primitive::Kind::Circle) ||
          (as->second == "angular" && (refs.size() != 2 || refs[0].kind != Primitive::Kind::Line || refs[1].kind != Primitive::Kind::Line))) {
        continue;
      }
      const Vec cursor = constraint.contains("label") ? toSheet(constraint["label"].get<Vec>()) : defaultCursor(as->second, refs);
      Json one;
      try {
        one = laySketchDimension(as->second, refs, cursor, frame, reference);
      } catch (const std::invalid_argument&) {
        // Two points that coincide measure nothing to draw.
        continue;
      }
      one["constraint"] = constraint.at("id");
      one["reference"] = reference;
      one["label"] = constraint.contains("label") ? constraint["label"].get<Vec>() : fromSheet(cursor);
      laid.push_back(std::move(one));
    }
  }
  return laid;
}

// Constraint symbols in millimetres of the sheet: their size, their distance from the curve they
// mark, and the pitch of several on one place. Monge3D's own sizes.
constexpr double symbolSize = 2.0;
constexpr double symbolGap = 2.5;
constexpr double symbolPitch = 3.0;

const std::map<std::string, std::string> symbolKinds{
    {"horizontal", "horizontal"},     {"vertical", "vertical"},       {"parallel", "parallel"},       {"perpendicular", "perpendicular"},
    {"tangent", "tangent"},           {"equal", "equalLength"},       {"equalRadius", "equalRadius"}, {"concentric", "concentric"},
    {"coincident", "coincident"},     {"collinear", "collinear"},     {"midpoint", "midpoint"},       {"pointOnLine", "pointOnCurve"},
    {"pointOnCircle", "pointOnCurve"}, {"fixed", "fixed"}};

std::vector<display::Item> symbolItems(const std::string& kind, const Vec& c, double thin) {
  const double h = symbolSize / 2.0;
  const auto at = [&](double x, double y) { return Vec{c[0] + x * h, c[1] + y * h}; };
  const auto stroke = [&](const Vec& a, const Vec& b) { return display::line(display::Layer::Dimensions, thin, a, b); };
  const auto ring = [&](const Vec& centre, double radius) { return display::circle(display::Layer::Dimensions, thin, centre, radius * h); };
  const auto closed = [&](std::vector<Vec> points) {
    display::Item item;
    item.kind = display::Item::Kind::Polyline;
    item.layer = display::Layer::Dimensions;
    item.width = thin;
    points.push_back(points.front());
    item.points = std::move(points);
    return item;
  };
  if (kind == "horizontal") return {stroke(at(-1, 0), at(1, 0))};
  if (kind == "vertical") return {stroke(at(0, -1), at(0, 1))};
  if (kind == "parallel") return {stroke(at(-0.65, -1), at(-0.05, 1)), stroke(at(0.05, -1), at(0.65, 1))};
  if (kind == "perpendicular") return {stroke(at(-1, -1), at(1, -1)), stroke(at(0, -1), at(0, 1))};
  if (kind == "equalLength") return {stroke(at(-1, 0.35), at(1, 0.35)), stroke(at(-1, -0.35), at(1, -0.35))};
  if (kind == "equalRadius") {
    display::Item arc = ring(at(0, -0.3), 1.2);
    arc.startAngle = 30.0;
    arc.endAngle = 150.0;
    return {stroke(at(-1, 0.1), at(1, 0.1)), stroke(at(-1, -0.5), at(1, -0.5)), arc};
  }
  if (kind == "collinear") return {stroke(at(-1, 0), at(-0.25, 0)), stroke(at(0.25, 0), at(1, 0))};
  if (kind == "tangent") return {stroke(at(-1, -1), at(1, -1)), ring(at(0, -0.4), 0.6)};
  if (kind == "concentric") return {ring(c, 1.0), ring(c, 0.5)};
  if (kind == "coincident") return {closed({at(-0.4, -0.4), at(0.4, -0.4), at(0.4, 0.4), at(-0.4, 0.4)})};
  if (kind == "pointOnCurve") return {ring(c, 0.45)};
  if (kind == "midpoint") return {closed({at(-0.55, -0.45), at(0.55, -0.45), at(0, 0.55)})};
  return {stroke(at(-1, -0.2), at(1, -0.2)), stroke(at(0, 0.6), at(0, -0.2)), stroke(at(-0.8, -0.2), at(-1.1, -0.8)),
          stroke(at(0, -0.2), at(-0.3, -0.8)), stroke(at(0.8, -0.2), at(0.5, -0.8))};
}

// One symbol for each geometric constraint on each object it constrains, beside the object, or on the
// point itself for a constraint of a point, which marks only the point.
Json constraintSymbolsOf(const Json& stored, const std::map<std::uint32_t, const Json*>& byId, const std::set<std::uint32_t>& csys,
                         const SheetPoint& toSheet, double scale, double thin) {
  Json symbols = Json::array();
  std::map<std::pair<long long, long long>, int> used;
  for (const Json& constraint : stored.value("constraints", Json::array())) {
    const auto kind = symbolKinds.find(constraint.value("type", ""));
    if (kind == symbolKinds.end()) {
      continue;
    }
    const Json& refs = constraint.at("refs");
    if (std::all_of(refs.begin(), refs.end(), [&](const Json& ref) { return csys.contains(ref.get<std::uint32_t>()); })) {
      continue;
    }
    const bool onPoint = kind->second == "coincident" || kind->second == "pointOnCurve" || kind->second == "midpoint";
    display::List list;
    for (std::size_t k = 0; k < (onPoint ? std::min<std::size_t>(1, refs.size()) : refs.size()); ++k) {
      const auto p = sketchPrimitive(byId, refs[k].get<std::uint32_t>(), toSheet, scale);
      if (!p) {
        continue;
      }
      Vec anchor = placeOf(*p);
      Vec out{0.0, 1.0};
      Vec along{1.0, 0.0};
      if (p->kind == Primitive::Kind::Line) {
        along = unitOr(minus(p->end, p->start), along);
        out = {-along[1], along[0]};
      } else if (p->kind == Primitive::Kind::Circle) {
        out = {std::numbers::sqrt2 / 2.0, std::numbers::sqrt2 / 2.0};
        if (!p->full) {
          const double from = std::atan2(p->start[1] - p->center[1], p->start[0] - p->center[0]);
          double sweep = std::atan2(p->end[1] - p->center[1], p->end[0] - p->center[0]) - from;
          if (sweep <= 0.0) {
            sweep += 2.0 * std::numbers::pi;
          }
          out = {std::cos(from + sweep / 2.0), std::sin(from + sweep / 2.0)};
        }
        anchor = plus(p->center, times(out, p->radius));
      }
      Vec centre = anchor;
      if (!onPoint) {
        const std::pair<long long, long long> key{std::llround(anchor[0] * 1e4), std::llround(anchor[1] * 1e4)};
        const int slot = used[key]++;
        centre = plus(plus(anchor, times(out, symbolGap)), times(along, slot * symbolPitch));
      }
      for (display::Item& item : symbolItems(kind->second, centre, thin)) {
        list.items.push_back(std::move(item));
      }
    }
    if (!list.items.empty()) {
      symbols.push_back({{"constraint", constraint.at("id")}, {"kind", kind->second}, {"items", display::toJson(list).at("items")}});
    }
  }
  return symbols;
}
}  // namespace

Json sketchCurvesOf(const Json& drawing, std::uint32_t view, const Resolver& resolve) {
  Json curves = Json::array();
  if (sketchOfView(drawing, view) == nullptr || !viewExists(drawing, view)) {
    return curves;
  }
  const Json laid = laySketches(drawing, {{"sheet", frameOf(drawing, view).sheet}}, resolve);
  for (const Json& one : laid.at("sketches")) {
    if (one.value("view", 0U) != view) {
      continue;
    }
    for (const Json& item : one.at("items")) {
      const std::string kind = item.value("kind", "");
      Json curve = {{"source", {{"sketch", item.at("entity")}}}};
      if (kind == "arc") {
        curve.update({{"type", "circle"},
                      {"center", item.at("center")},
                      {"radius", item.at("radius")},
                      {"startAngle", item.value("startAngle", 0.0)},
                      {"endAngle", item.value("endAngle", 360.0)}});
      } else if (kind == "line" || kind == "polyline") {
        const Json& points = item.at("points");
        curve.update({{"type", points.size() == 2 ? "line" : "polyline"}, {"start", points.front()}, {"end", points.back()}});
        if (points.size() != 2) {
          curve["points"] = points;
        }
      } else {
        continue;
      }
      curves.push_back(std::move(curve));
    }
  }
  return curves;
}

Json setSketch(Json drawing, const Json& params, const Resolver& resolve, Json& outcome) {
  for (const auto& [key, value] : params.items()) {
    if (key != "doc" && key != "sheet" && key != "view" && key != "entities" && key != "constraints" && !keptField(key)) {
      throw std::invalid_argument("drawingSketch.set has no " + key);
    }
  }
  if (params.contains("sheet") == params.contains("view")) {
    throw std::invalid_argument("a sketch of a drawing belongs to a sheet or to a view: name one");
  }
  Json owner = Json::object();
  std::uint32_t view = 0;
  if (params.contains("view")) {
    view = idFrom(params["view"], "view");
    if (!viewExists(drawing, view)) {
      throw std::invalid_argument("the drawing has no view " + std::to_string(view));
    }
    owner["view"] = view;
  } else {
    const std::uint32_t sheet = idFrom(params["sheet"], "sheet");
    if (!sheetExists(drawing, sheet)) {
      throw std::invalid_argument("the drawing has no sheet " + std::to_string(sheet));
    }
    owner["sheet"] = sheet;
  }
  Json entities = params.value("entities", Json::array());
  const Json constraints = params.value("constraints", Json::array());
  checkContent(entities, constraints, view != 0, false);
  checkKeptFields(params, entities);
  std::vector<std::uint32_t> lost;
  resolveReferences(entities, view, resolve, true, lost);
  const sketch::Outcome solved = solveHeld(entities, constraints);
  outcome = outcomeJson(solved);
  outcome["entities"] = entities;
  Json& sketches = drawing["sketches"];
  if (!sketches.is_array()) {
    sketches = Json::array();
  }
  sketches.erase(std::remove_if(sketches.begin(), sketches.end(), [&](const Json& one) { return sameOwner(one, owner); }), sketches.end());
  if (!entities.empty()) {
    Json kept = owner;
    kept["entities"] = std::move(entities);
    kept["constraints"] = constraints;
    for (const char* key : keptFields) {
      if (params.contains(key)) {
        kept[key] = params[key];
      }
    }
    sketches.push_back(std::move(kept));
  }
  if (sketches.empty()) {
    drawing.erase("sketches");
  }
  if (view != 0) {
    followSketch(drawing, view);
  }
  return drawing;
}

Json laySketches(const Json& drawing, const Json& params, const Resolver& resolve) {
  Json laid = Json::array();
  for (const Json& stored : drawing.value("sketches", Json::array())) {
    const std::uint32_t view = stored.value("view", 0U);
    if (view != 0 && !viewExists(drawing, view)) {
      continue;
    }
    Frame frame = view != 0 ? frameOf(drawing, view) : Frame{};
    const std::uint32_t sheet = view != 0 ? frame.sheet : stored.at("sheet").get<std::uint32_t>();
    if (params.contains("sheet") && params["sheet"] != sheet) {
      continue;
    }
    if (view == 0) {
      for (const Json& one : drawing.at("sheets")) {
        if (one.at("id") == sheet) {
          frame.lengthUnit = one.value("units", "mm") == "in" ? 25.4 : 1.0;
          frame.dual = one.value("dual", "");
        }
      }
    }
    Json entities = stored.at("entities");
    std::vector<std::uint32_t> lost;
    resolveReferences(entities, view, resolve, false, lost);
    const sketch::Outcome solved = solveHeld(entities, stored.at("constraints"));
    const auto toSheet = [&](const std::array<double, 2>& p) { return view != 0 ? frame.toSheet(p) : p; };
    const double scale = view != 0 ? frame.scale : 1.0;
    std::array<double, 2> size{420.0, 297.0};
    for (const Json& one : drawing.at("sheets")) {
      if (one.at("id") == sheet) {
        size = sizeOf(one);
      }
    }
    const double thin = display::weightsOf(size[0], size[1])[1];
    std::map<std::uint32_t, const Json*> byId;
    for (const Json& entity : entities) {
      byId[entity.at("id").get<std::uint32_t>()] = &entity;
    }
    display::List list;
    std::vector<std::uint32_t> drawnEntities;
    const std::set<std::uint32_t> csys = csysOf(stored);
    for (const Json& entity : entities) {
      const std::string type = entity.at("type").get<std::string>();
      // A reference is drawn by its view already, a point by nothing, the coordinate system and the
      // reference curves only by the sketcher.
      if (entity.contains("reference") || type == "point" || entity.value("construction", false) || csys.contains(entity.at("id").get<std::uint32_t>())) {
        continue;
      }
      std::vector<std::array<double, 2>> path;
      double radius = 0.0;
      std::array<double, 2> center{};
      double from = 0.0;
      double sweep = 2.0 * std::numbers::pi;
      if (type == "line") {
        path = {pointOf(byId, entity, "p1"), pointOf(byId, entity, "p2")};
      } else {
        center = pointOf(byId, entity, "center");
        radius = entity.value("radius", 0.0);
        if (type == "arc") {
          const auto start = pointOf(byId, entity, "p1");
          const auto end = pointOf(byId, entity, "p2");
          radius = std::hypot(start[0] - center[0], start[1] - center[1]);
          from = std::atan2(start[1] - center[1], start[0] - center[0]);
          sweep = std::atan2(end[1] - center[1], end[0] - center[0]) - from;
          if (sweep <= 0.0) {
            sweep += 2.0 * std::numbers::pi;
          }
        }
        const int steps = std::max(8, static_cast<int>(std::ceil(sweep / (std::numbers::pi / 90.0))));
        for (int i = 0; i <= steps; ++i) {
          const double angle = from + sweep * i / steps;
          path.push_back({center[0] + radius * std::cos(angle), center[1] + radius * std::sin(angle)});
        }
      }
      std::vector<display::Item> made;
      const bool cut = view != 0 && std::any_of(frame.breaks.begin(), frame.breaks.end(), [&](const Break& one) {
        return std::any_of(path.begin(), path.end(), [&](const auto& p) { return p[one.axis] > one.from - radius && p[one.axis] < one.to + radius; }) ||
               (type == "line" && (path[0][one.axis] - one.from) * (path[1][one.axis] - one.from) <= 0.0);
      });
      if (!cut && type == "line") {
        made.push_back(display::line(display::Layer::Visible, thin, toSheet(path[0]), toSheet(path[1])));
      } else if (!cut) {
        display::Item item = display::circle(display::Layer::Visible, thin, toSheet(center), scale * radius);
        if (type == "arc") {
          const double degrees = 180.0 / std::numbers::pi;
          item.startAngle = from * degrees;
          item.endAngle = (from + sweep) * degrees;
        }
        made.push_back(std::move(item));
      } else {
        // What lies inside the span a break takes away is not drawn: each run between breaks is drawn where its side moved.
        std::vector<std::array<double, 2>> run;
        const auto flush = [&]() {
          if (run.size() >= 2) {
            display::Item item;
            item.kind = run.size() == 2 ? display::Item::Kind::Line : display::Item::Kind::Polyline;
            item.layer = display::Layer::Visible;
            item.width = thin;
            for (const auto& p : run) {
              item.points.push_back(toSheet(p));
            }
            made.push_back(std::move(item));
          }
          run.clear();
        };
        const auto inside = [&](const std::array<double, 2>& p) {
          return std::any_of(frame.breaks.begin(), frame.breaks.end(), [&](const Break& one) { return p[one.axis] > one.from && p[one.axis] < one.to; });
        };
        for (std::size_t i = 0; i + 1 < path.size(); ++i) {
          const auto a = path[i];
          const auto b = path[i + 1];
          std::vector<double> ts{0.0, 1.0};
          for (const Break& one : frame.breaks) {
            for (const double at : {one.from, one.to}) {
              const double d = b[one.axis] - a[one.axis];
              if (std::abs(d) > 1e-12) {
                const double t = (at - a[one.axis]) / d;
                if (t > 0.0 && t < 1.0) {
                  ts.push_back(t);
                }
              }
            }
          }
          std::sort(ts.begin(), ts.end());
          for (std::size_t k = 0; k + 1 < ts.size(); ++k) {
            const auto lerp = [&](double t) { return std::array<double, 2>{a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t}; };
            const auto p = lerp(ts[k]);
            const auto q = lerp(ts[k + 1]);
            if (inside(lerp((ts[k] + ts[k + 1]) / 2.0))) {
              flush();
              continue;
            }
            // A run stops where a break begins: its two sides are drawn apart.
            if (!run.empty() && std::hypot(run.back()[0] - p[0], run.back()[1] - p[1]) > 1e-9) {
              flush();
            }
            if (run.empty()) {
              run.push_back(p);
            }
            run.push_back(q);
            if (std::any_of(frame.breaks.begin(), frame.breaks.end(), [&](const Break& one) { return std::abs(q[one.axis] - one.from) < 1e-9 || std::abs(q[one.axis] - one.to) < 1e-9; })) {
              flush();
            }
          }
        }
        flush();
      }
      for (display::Item& item : made) {
        list.items.push_back(std::move(item));
        drawnEntities.push_back(entity.at("id").get<std::uint32_t>());
      }
    }
    Json one = stored;
    one["sheet"] = sheet;
    one["entities"] = std::move(entities);
    one.update(outcomeJson(solved));
    one["lost"] = lost;
    one["origin"] = view != 0 ? Json(frame.origin) : Json::array({0.0, 0.0});
    one["scale"] = scale;
    one["items"] = display::toJson(list).at("items");
    for (std::size_t i = 0; i < drawnEntities.size(); ++i) {
      one["items"][i]["entity"] = drawnEntities[i];
    }
    const SheetPoint fromSheet = [&](const std::array<double, 2>& p) { return view != 0 ? frame.fromSheet(p) : p; };
    one["dimensions"] = sketchDimensions(one, byId, toSheet, fromSheet, frame);
    one["symbols"] = stored.value("constraintSymbols", false) ? constraintSymbolsOf(one, byId, csys, toSheet, scale, thin) : Json::array();
    laid.push_back(std::move(one));
  }
  return {{"sketches", std::move(laid)}};
}

Json dropOrphanSketches(Json drawing) {
  if (!drawing.contains("sketches")) {
    return drawing;
  }
  Json& sketches = drawing["sketches"];
  const auto orphan = [&](const Json& one) { return one.contains("view") ? !viewExists(drawing, one["view"]) : !sheetExists(drawing, one.at("sheet")); };
  sketches.erase(std::remove_if(sketches.begin(), sketches.end(), orphan), sketches.end());
  if (sketches.empty()) {
    drawing.erase("sketches");
  }
  return drawing;
}

void checkSketches(const Json& drawing) {
  if (!drawing.contains("sketches")) {
    return;
  }
  const Json& sketches = drawing["sketches"];
  if (!sketches.is_array() || sketches.empty()) {
    throw std::invalid_argument("");
  }
  std::set<std::pair<bool, std::uint32_t>> owners;
  for (const Json& one : sketches) {
    if (!one.is_object() || one.contains("sheet") == one.contains("view")) {
      throw std::invalid_argument("");
    }
    for (const auto& [key, value] : one.items()) {
      if (key != "sheet" && key != "view" && key != "entities" && key != "constraints" && !keptField(key)) {
        throw std::invalid_argument("");
      }
    }
    const bool ofView = one.contains("view");
    const std::uint32_t owner = idFrom(ofView ? one["view"] : one["sheet"], ofView ? "view" : "sheet");
    if (ofView ? !viewExists(drawing, owner) : !sheetExists(drawing, owner)) {
      throw std::invalid_argument("");
    }
    if (!owners.insert({ofView, owner}).second || !one.contains("entities") || one["entities"].empty() || !one.contains("constraints")) {
      throw std::invalid_argument("");
    }
    checkContent(one["entities"], one["constraints"], ofView, true);
    checkKeptFields(one, one["entities"]);
  }
}

}  // namespace model::drawing
