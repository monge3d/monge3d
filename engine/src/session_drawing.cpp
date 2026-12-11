// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <functional>
#include <limits>
#include <map>
#include <numbers>
#include <optional>
#include <set>
#include <span>
#include <stdexcept>
#include <tuple>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "drawing_annotations.hpp"
#include "drawing_export.hpp"
#include "drawing_crosshatch.hpp"
#include "drawing_holes.hpp"
#include "drawing_lists.hpp"
#include "drawing_model.hpp"
#include "drawing_sketch.hpp"
#include "drawing_table.hpp"
#include "kernel/interruption.hpp"
#include "kernel/solid.hpp"
#include "pmi.hpp"
#include "protocol/session.hpp"
#include "protocol/wire.hpp"
#include "session_parts.hpp"

namespace protocol {

using model::Json;

namespace {

// The bodies a view shows, placed in the coordinates of the drawing, with the occurrence each is seen through.
struct Shown {
  std::vector<model::Body> bodies;
  std::vector<Json> occurrences;
  // What the projection follows from, besides the view: each part, its revision and its placement.
  Json key = Json::array();
};

bool under(const std::vector<std::uint32_t>& path, const Json& source) {
  if (path.size() < source.size()) {
    return false;
  }
  for (std::size_t index = 0; index < source.size(); ++index) {
    if (source[index] != path[index]) {
      return false;
    }
  }
  return true;
}

// The bodies of the occurrences that `wanted` keeps, but those hidden in their part or, by `occurrenceBodies` of
// the assembly whose paths start `strip` components below the drawing's, in that assembly.
Shown shownAmong(const std::vector<assembly::Occurrence>& occurrences, const assembly::Parts& parts, const std::function<bool(const std::vector<std::uint32_t>&)>& wanted,
                 const Json& occurrenceBodies = Json::array(), std::size_t strip = 0) {
  Shown shown;
  std::map<std::vector<std::uint32_t>, std::set<std::string>> hiddenIn;
  for (const Json& entry : occurrenceBodies) {
    hiddenIn[entry.at("path").get<std::vector<std::uint32_t>>()] = entry.at("hidden").get<std::set<std::string>>();
  }
  for (const assembly::Occurrence& occurrence : occurrences) {
    if (occurrence.referenceSet == "empty") {
      continue;
    }
    const auto view = parts.view(occurrence.part);
    // The occurrence, the part as it is now and where it is, and which of its bodies its reference set shows.
    Json entry = {{"path", occurrence.path}, {"part", occurrence.part}, {"revision", parts.revision(occurrence.part)},
                  {"placement", assembly::matrixOf(occurrence.placement)}, {"bodies", Json::array()}};
    for (const model::Body& body : view->bodies()) {
      // A promoted body is drawn with the component it copies.
      const auto stands = assembly::standsFor(occurrence, body);
      if (!assembly::showsBody(occurrence, body) || !wanted(stands) || body.attributes.value("visible", true) == false) {
        continue;
      }
      if (occurrence.path.size() > strip) {
        const auto here = hiddenIn.find(std::vector<std::uint32_t>(occurrence.path.begin() + static_cast<std::ptrdiff_t>(strip), occurrence.path.end()));
        if (here != hiddenIn.end() && here->second.contains(body.name)) {
          continue;
        }
      }
      if (body.solid.stats().faces == 0) {
        throw std::invalid_argument("the body " + body.name + " has no geometry to project");
      }
      entry["bodies"].push_back(body.name);
      // The ends of threads and drillings are kept in the coordinates of their part: placed with its body.
      const auto placed = [&](Json entries) {
        for (Json& entry : entries) {
          for (const char* end : {"start", "end"}) {
            if (entry.contains(end) && entry[end].is_array()) {
              entry[end] = assembly::placePoint(occurrence.placement, entry[end].get<assembly::Vec3>());
            }
          }
        }
        return entries;
      };
      shown.bodies.emplace_back(body.name, body.feature, body.solid.placed(occurrence.placement), placed(body.threads), body.attributes, placed(body.drills));
      shown.occurrences.emplace_back(occurrence.path);
    }
    // Only what shows bodies: the drawing itself, whose revision follows every change of its sheets, mostly shows none.
    if (!entry["bodies"].empty()) {
      shown.key.push_back(std::move(entry));
    }
  }
  return shown;
}

bool underAny(const std::vector<std::uint32_t>& path, const Json& sources) {
  return std::any_of(sources.begin(), sources.end(), [&](const Json& source) { return under(path, source); });
}

// The occurrences of the drawing as a view sees them: with the arrangement its settings choose for
// the part its source shows, moved by the explosion they choose of that part.
std::vector<assembly::Occurrence> occurrencesFor(const model::Document& drawing, const assembly::Parts& parts, const Json& source, const Json& settings) {
  Json tree = drawing.assembly().is_object() ? drawing.assembly() : assembly::emptyAssembly();
  if (settings.contains("arrangement")) {
    const auto chosen = settings["arrangement"].get<std::uint32_t>();
    Json* component = nullptr;
    for (Json& each : tree["components"]) {
      component = source.size() == 1 && each.at("id") == source[0] ? &each : component;
    }
    const model::Document* part = component == nullptr ? nullptr : parts.find(component->at("part").get<std::string>());
    if (part == nullptr || !assembly::hasArrangement(part->assembly(), chosen)) {
      throw std::invalid_argument("the assembly the view shows has no arrangement " + std::to_string(chosen));
    }
    (*component)["arrangement"] = chosen;
  }
  std::vector<assembly::Occurrence> occurrences = assembly::walk(tree, drawing, parts);
  const auto top = std::find_if(occurrences.begin(), occurrences.end(), [&](const assembly::Occurrence& one) { return Json(one.path) == source; });
  if (top == occurrences.end()) {
    throw std::invalid_argument("the drawing shows no occurrence " + source.dump() + ": its component is gone, suppressed or not loaded");
  }
  if (!settings.contains("explosion")) {
    return occurrences;
  }
  const auto chosen = settings["explosion"].get<std::uint32_t>();
  Json explosion;
  if (top->document != nullptr && top->document->assembly().is_object()) {
    for (const Json& each : top->document->assembly().value("explosions", Json::array())) {
      if (each.at("id") == chosen) {
        explosion = each;
      }
    }
  }
  if (explosion.is_null()) {
    throw std::invalid_argument("the assembly the view shows has no explosion " + std::to_string(chosen));
  }
  // The offsets are in the coordinates of the exploded assembly, the deepest applied first, as `assembly::explosionState` draws them.
  const assembly::Placement into = top->placement;
  const assembly::Placement outOf = assembly::inverse(into);
  std::map<std::vector<std::uint32_t>, assembly::Placement> offsets;
  for (const Json& offset : explosion.value("offsets", Json::array())) {
    offsets[offset.at("occurrence").get<std::vector<std::uint32_t>>()] =
        assembly::compose(into, assembly::compose(assembly::placementFrom(offset.at("transform")), outOf));
  }
  const std::size_t depth = source.size();
  for (assembly::Occurrence& occurrence : occurrences) {
    if (occurrence.path.size() <= depth || !under(occurrence.path, source)) {
      continue;
    }
    for (std::size_t length = occurrence.path.size(); length > depth; --length) {
      const std::vector<std::uint32_t> prefix(occurrence.path.begin() + static_cast<std::ptrdiff_t>(depth),
                                              occurrence.path.begin() + static_cast<std::ptrdiff_t>(length));
      if (const auto found = offsets.find(prefix); found != offsets.end()) {
        occurrence.placement = assembly::compose(found->second, occurrence.placement);
      }
    }
  }
  return occurrences;
}

const Json& settingsOf(const Json& view) {
  static const Json none = Json::object();
  return view.contains("assembly") ? view["assembly"] : none;
}

// What the view `id` of `drawingJson` shows: the bodies under its source but those it hides.
Shown shownBy(const model::Document& drawing, const assembly::Parts& parts, const Json& drawingJson, std::uint32_t id) {
  const Json source = model::drawing::frameOf(drawingJson, id).source;
  const Json& settings = settingsOf(model::drawing::viewOf(drawingJson, id));
  const Json hidden = settings.value("hidden", Json::array());
  const std::vector<assembly::Occurrence> occurrences = occurrencesFor(drawing, parts, source, settings);
  const auto top = std::find_if(occurrences.begin(), occurrences.end(), [&](const assembly::Occurrence& one) { return Json(one.path) == source; });
  const Json held = top != occurrences.end() && top->document != nullptr && top->document->assembly().is_object()
                        ? top->document->assembly().value("occurrenceBodies", Json::array())
                        : Json::array();
  return shownAmong(occurrences, parts, [&](const std::vector<std::uint32_t>& path) { return under(path, source) && !underAny(path, hidden); }, held, source.size());
}

// The component an occurrence is seen through, in the assembly of the occurrence above it; null when not found.
Json componentOf(const std::vector<assembly::Occurrence>& occurrences, const assembly::Occurrence& occurrence) {
  if (occurrence.path.empty()) {
    return {};
  }
  const std::vector<std::uint32_t> above(occurrence.path.begin(), occurrence.path.end() - 1);
  const auto holder = std::find_if(occurrences.begin(), occurrences.end(), [&](const assembly::Occurrence& one) { return one.path == above; });
  if (holder == occurrences.end() || holder->document == nullptr) {
    return {};
  }
  const Json tree = holder->document->assembly();
  if (!tree.is_object()) {
    return {};
  }
  for (const Json& component : tree.value("components", Json::array())) {
    if (component.at("id") == occurrence.path.back()) {
      return component;
    }
  }
  return {};
}

// The occurrences under the source of a view whose component has the attribute `nonSectioned`.
Json nonSectionedByDefault(const std::vector<assembly::Occurrence>& occurrences, const Json& source) {
  Json out = Json::array();
  for (const assembly::Occurrence& occurrence : occurrences) {
    if (occurrence.path.size() <= source.size() || !under(occurrence.path, source)) {
      continue;
    }
    const Json component = componentOf(occurrences, occurrence);
    if (component.is_object() && component.value("nonSectioned", false)) {
      out.push_back(occurrence.path);
    }
  }
  return out;
}

// The occurrences a section view draws whole: those of the attribute, those added, not those taken back.
Json nonSectionedOf(const std::vector<assembly::Occurrence>& occurrences, const Json& source, const Json& settings) {
  Json out = Json::array();
  const Json removed = settings.value("sectioned", Json::array());
  for (const Json& path : nonSectionedByDefault(occurrences, source)) {
    if (std::find(removed.begin(), removed.end(), path) == removed.end()) {
      out.push_back(path);
    }
  }
  for (const Json& path : settings.value("nonSectioned", Json::array())) {
    if (std::find(out.begin(), out.end(), path) == out.end()) {
      out.push_back(path);
    }
  }
  return out;
}

// The PMI a base or projected view inherits from the parts it shows, as its option `pmi` filters them.
Json inheritedPmi(const model::Document& drawing, const assembly::Parts& parts, const Json& view, const model::drawing::Frame& frame, double thin) {
  const std::string filter = view.value("options", Json::object()).value("pmi", "");
  if (filter.empty() || (view.at("type") != "base" && view.at("type") != "projected")) {
    return Json::array();
  }
  const Json tree = drawing.assembly().is_object() ? drawing.assembly() : assembly::emptyAssembly();
  Json out = Json::array();
  for (const assembly::Occurrence& occurrence : assembly::walk(tree, drawing, parts)) {
    if (occurrence.referenceSet == "empty" || occurrence.path.empty() || !under(occurrence.path, frame.source)) {
      continue;
    }
    const model::Document* part = parts.find(occurrence.part);
    const auto shown = parts.view(occurrence.part);
    if (part == nullptr || !shown || part->pmi().empty()) {
      continue;
    }
    const auto place = [&](const std::array<double, 3>& point) { return assembly::placePoint(occurrence.placement, point); };
    // PMI that cannot be drawn leave the view drawn without them.
    try {
      const model::pmi::Listing listing = model::pmi::listed(part->pmi(), *shown, part->wcs());
      for (Json& one : model::pmi::inherited(listing.pmi, part->namedViews(), filter, frame, place, thin)) {
        one["occurrence"] = occurrence.path;
        out.push_back(std::move(one));
      }
    } catch (const kernel::interruption::Interrupted&) {
      throw;
    } catch (const kernel::GeometryFault&) {
      throw;
    } catch (const std::exception&) {
      continue;
    }
  }
  return out;
}

// The flat pattern feature a flat pattern view draws, in the first part it shows that holds it: the one of id
// `flatPatternFeature`, else (a view written before that id was kept) the built one named `flatPattern`.
const model::Feature& flatPatternOf(const model::Document& drawing, const assembly::Parts& parts, const Json& view, const Json& source) {
  const std::string name = view.at("flatPattern").get<std::string>();
  const std::optional<std::uint32_t> bound =
      view.contains("flatPatternFeature") ? std::optional{view.at("flatPatternFeature").get<std::uint32_t>()} : std::nullopt;
  const Json tree = drawing.assembly().is_object() ? drawing.assembly() : assembly::emptyAssembly();
  bool unloaded = false;
  for (const assembly::Occurrence& occurrence : assembly::walk(tree, drawing, parts)) {
    if (occurrence.referenceSet == "empty" || occurrence.path.empty() || !under(occurrence.path, source)) {
      continue;
    }
    const model::Document* part = parts.find(occurrence.part);
    if (part == nullptr) {
      unloaded = true;
      continue;
    }
    for (const model::Feature& feature : part->features()) {
      if (feature.type != "sheetFlatPattern") {
        continue;
      }
      const bool built = !feature.suppressed && feature.error.empty() && feature.info.contains("flatPattern");
      if (bound) {
        if (feature.id != *bound) {
          continue;
        }
        if (!built) {
          throw std::invalid_argument("the flat pattern " + name + " of the view is suppressed or failed in its part");
        }
        return feature;
      }
      if (built && feature.info.at("flatPattern").value("view", "") == name) {
        return feature;
      }
    }
  }
  if (unloaded) {
    throw std::invalid_argument("the part of the flat pattern " + name + " is not loaded: open it to lay the view out");
  }
  throw std::invalid_argument(bound ? "the flat pattern " + name + " of the view is gone from its part" : "the part shows no flat pattern " + name);
}

// The box of the curves of a flat pattern: an arc by its ends and the extremes of its circle it passes.
std::array<std::array<double, 2>, 2> flatPatternBox(const Json& pattern) {
  std::array<double, 2> low{std::numeric_limits<double>::max(), std::numeric_limits<double>::max()};
  std::array<double, 2> high{std::numeric_limits<double>::lowest(), std::numeric_limits<double>::lowest()};
  const auto take = [&](double x, double y) {
    low = {std::min(low[0], x), std::min(low[1], y)};
    high = {std::max(high[0], x), std::max(high[1], y)};
  };
  for (const Json& curve : pattern.at("curves")) {
    if (curve.contains("points")) {
      for (const Json& point : curve.at("points")) {
        take(point.at(0).get<double>(), point.at(1).get<double>());
      }
    } else if (curve.contains("center")) {
      const double cx = curve.at("center").at(0).get<double>();
      const double cy = curve.at("center").at(1).get<double>();
      const double r = curve.at("radius").get<double>();
      const double degree = std::numbers::pi / 180.0;
      const double start = curve.value("startAngle", 0.0);
      const double sweep = curve.value("endAngle", 360.0) - start;
      const bool full = !curve.contains("startAngle") || sweep >= 360.0 - 1e-9;
      if (!full) {
        take(cx + r * std::cos(start * degree), cy + r * std::sin(start * degree));
        take(cx + r * std::cos((start + sweep) * degree), cy + r * std::sin((start + sweep) * degree));
      }
      for (int quarter = 0; quarter < 4; ++quarter) {
        const double at = 90.0 * quarter;
        // Arcs turn counterclockwise from `startAngle`.
        const double past = std::fmod(std::fmod(at - start, 360.0) + 360.0, 360.0);
        if (full || past <= sweep + 1e-9) {
          take(cx + r * std::cos(at * degree), cy + r * std::sin(at * degree));
        }
      }
    }
  }
  if (low[0] > high[0]) {
    return {};
  }
  return {low, high};
}

// What `drawing.project` would give of a flat pattern view: no curve of a body, the box of the pattern in its own frame,
// and the pattern itself, whose curves the view draws as items.
Json flatPatternProjection(const Json& pattern, const model::drawing::Frame& frame) {
  const auto [low, high] = flatPatternBox(pattern);
  Json curves = Json::object();
  for (const char* category : {"visibleSharp", "hiddenSharp", "visibleSmooth", "hiddenSmooth", "visibleSilhouette", "hiddenSilhouette"}) {
    curves[category] = Json::array();
  }
  return {{"curves", std::move(curves)},     {"bounds", {{"min", low}, {"max", high}}}, {"right", frame.axes.right},
          {"up", frame.axes.up},             {"tolerance", 0.005},                      {"flatPattern", pattern}};
}

using model::drawing::Primitive;
using Flat = std::array<double, 2>;

double dot3(const std::array<double, 3>& a, const std::array<double, 3>& b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
std::array<double, 3> cross3(const std::array<double, 3>& a, const std::array<double, 3>& b) {
  return {a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]};
}
Flat flat(const std::array<double, 3>& p, const kernel::ViewAxes& axes) { return {dot3(p, axes.right), dot3(p, axes.up)}; }

Primitive pointAt(const Flat& at) {
  Primitive primitive;
  primitive.start = at;
  return primitive;
}

Primitive lineOrPoint(const Flat& start, const Flat& end) {
  if (std::hypot(end[0] - start[0], end[1] - start[1]) < 1e-9) {
    return pointAt(start);
  }
  Primitive line;
  line.kind = Primitive::Kind::Line;
  line.start = start;
  line.end = end;
  return line;
}

// The axis of the cylindrical or conical face a curve shows, a silhouette of it or an edge it bounds, over the
// length of the face (its vertices projected on the axis): {start, end, radius} in the coordinates of the view.
Json axisIn(const std::vector<model::Body>& bodies, const std::vector<Json>& occurrences, const Json& source, const kernel::ViewAxes& axes) {
  const bool silhouette = source.contains("silhouette");
  const Json& named = silhouette ? source["silhouette"].at("face") : source;
  const Json path = named.contains("occurrence") ? named["occurrence"] : Json::array();
  const Json& ref = named.contains("occurrence") ? named.at("ref") : named;
  if (!ref.is_object() || ref.value("type", "") != (silhouette ? "face" : "edge") || !ref.contains("name") || !ref["name"].is_string() || !ref.contains("body")) {
    throw std::invalid_argument("a 3D centreline references a silhouette or an edge as drawingView.curves names it");
  }
  for (std::size_t index = 0; index < bodies.size(); ++index) {
    if (occurrences[index] != path || Json(bodies[index].name) != ref["body"]) {
      continue;
    }
    const kernel::Solid& solid = bodies[index].solid;
    std::vector<std::uint32_t> faces;
    if (silhouette) {
      if (const auto face = solid.faceByName(ref["name"].get<std::string>())) {
        faces.push_back(*face);
      }
    } else if (const auto edge = solid.edgeByName(ref["name"].get<std::string>())) {
      for (const std::uint32_t face : solid.neighbours(kernel::EntityKind::Edge, *edge, kernel::EntityKind::Face)) {
        faces.push_back(face);
      }
    }
    for (const std::uint32_t face : faces) {
      const kernel::FaceGeometry geometry = solid.faceGeometry(face, false);
      if (geometry.kind != kernel::FaceGeometry::Kind::Cylinder && geometry.kind != kernel::FaceGeometry::Kind::Cone) {
        continue;
      }
      if (model::drawing::alongSight(dot3(geometry.direction, cross3(axes.up, axes.right)))) {
        throw std::invalid_argument("the axis of a 3D centreline is seen end on: mark its centre with a center mark");
      }
      const auto [low, high] = solid.faceReachAlong(face, geometry.point, geometry.direction);
      const auto at = [&](double t) {
        return flat({geometry.point[0] + geometry.direction[0] * t, geometry.point[1] + geometry.direction[1] * t, geometry.point[2] + geometry.direction[2] * t}, axes);
      };
      return Json{{"start", at(low)}, {"end", at(high)}, {"radius", geometry.radius}, {"cone", geometry.kind == kernel::FaceGeometry::Kind::Cone}};
    }
    break;
  }
  throw std::invalid_argument("a 3D centreline is on a cylindrical or conical face the view shows");
}

// Automatic Centerline on the views `params.views`: a center mark on each hole or pin seen along its
// axis (on the largest whole circle about each centre, its pieces hidden or not), and a 3D centreline along
// each run of coaxial cylindrical or conical faces seen from the side (a face showing two outlines symmetric
// about its axis). Ordinary annotations, added at once to the drawing returned, their ids under `made`. A
// centre a center mark of the view has already, or an axis a centreline of the view lies on, is not marked
// again, so that running it twice adds nothing; nor is a hole in a span a break takes away.
Json automaticCenterlines(Json drawing, const Json& params, const model::drawing::Resolver& resolve, const model::drawing::HoleFinder& holes,
                          const std::function<const Json&(std::uint32_t)>& projectionOf) {
  for (const auto& [key, value] : params.items()) {
    if (key != "doc" && key != "views" && key != "extension") {
      throw std::invalid_argument("drawingAnnotation.automatic has no " + key);
    }
  }
  const Json& views = params.contains("views") ? params["views"] : Json();
  if (!views.is_array() || views.empty() || views.size() > 64) {
    throw std::invalid_argument("views are 1 to 64 views of the drawing");
  }
  Json extension = Json::object();
  if (params.contains("extension")) {
    const Json& value = params["extension"];
    if (!value.is_number() || value.get<double>() < 0.0 || value.get<double>() > 50.0) {
      throw std::invalid_argument("the extension of a centre line is a number from 0 to 50");
    }
    extension["extension"] = value;
  }
  constexpr double same = 1e-3;
  struct Line {
    Flat point{};
    Flat direction{};
  };
  const auto unit = [](const Flat& a, const Flat& b) {
    const double l = std::hypot(b[0] - a[0], b[1] - a[1]);
    return l < 1e-12 ? Flat{0.0, 0.0} : Flat{(b[0] - a[0]) / l, (b[1] - a[1]) / l};
  };
  const auto off = [](const Line& line, const Flat& p) {
    return std::abs((p[0] - line.point[0]) * line.direction[1] - (p[1] - line.point[1]) * line.direction[0]);
  };
  const auto mirrored = [](const Line& line, const Flat& p) {
    const double t = (p[0] - line.point[0]) * line.direction[0] + (p[1] - line.point[1]) * line.direction[1];
    const Flat foot{line.point[0] + line.direction[0] * t, line.point[1] + line.direction[1] * t};
    return Flat{2.0 * foot[0] - p[0], 2.0 * foot[1] - p[1]};
  };
  std::vector<Json> requests;
  for (const Json& one : views) {
    if (!one.is_number_unsigned()) {
      throw std::invalid_argument("a view is given by its id");
    }
    const auto view = one.get<std::uint32_t>();
    model::drawing::viewOf(drawing, view);
    const model::drawing::Frame frame = model::drawing::frameOf(drawing, view);
    const auto removed = [&](const Flat& p) {
      return std::any_of(frame.breaks.begin(), frame.breaks.end(), [&](const model::drawing::Break& cut) {
        const auto axis = static_cast<std::size_t>(cut.axis);
        return p[axis] > cut.from + 1e-9 && p[axis] < cut.to - 1e-9;
      });
    };
    // What the view marks already: the centres of its center marks, the axes of its centre lines.
    std::vector<Flat> marked;
    std::vector<Line> axes;
    for (const Json& annotation : drawing.value("annotations", Json::array())) {
      if (annotation.value("view", 0U) != view || !annotation.contains("measured")) {
        continue;
      }
      const std::string kind = annotation.at("kind").get<std::string>();
      std::vector<Primitive> refs;
      for (const Json& measured : annotation["measured"]) {
        refs.push_back(model::drawing::holes::primitiveOf(measured));
      }
      if (kind == "centerMark" && refs.size() == 1) {
        marked.push_back(refs[0].center);
      } else if (kind == "centerline3d") {
        for (const Primitive& line : refs) {
          axes.push_back({line.start, unit(line.start, line.end)});
        }
      } else if (kind == "centerline" && refs.size() == 2) {
        const Line first{refs[0].start, unit(refs[0].start, refs[0].end)};
        const Flat across = mirrored(first, refs[1].start);
        axes.push_back({{(refs[1].start[0] + (refs[1].start[0] + across[0]) / 2.0) / 2.0, (refs[1].start[1] + (refs[1].start[1] + across[1]) / 2.0) / 2.0}, first.direction});
      }
    }
    const Json& curves = projectionOf(view).at("curves");

    // Whole circles of edges, put together from their visible and hidden pieces, the largest about each centre.
    struct Ring {
      Json source;
      Flat center{};
      double radius = 0.0;
      double span = 0.0;
      bool visible = false;
    };
    std::vector<Ring> rings;
    for (const char* category : {"visibleSharp", "visibleSmooth", "hiddenSharp", "hiddenSmooth"}) {
      for (const Json& curve : curves.at(category)) {
        if (curve.at("type") != "circle" || curve.at("source").is_null() || curve.at("source").contains("silhouette")) {
          continue;
        }
        const Flat c = curve.at("center").get<Flat>();
        const double r = curve.at("radius").get<double>();
        auto ring = std::find_if(rings.begin(), rings.end(), [&](const Ring& known) {
          return known.source == curve.at("source") && std::hypot(known.center[0] - c[0], known.center[1] - c[1]) < same && std::abs(known.radius - r) < same;
        });
        if (ring == rings.end()) {
          ring = rings.insert(rings.end(), Ring{curve.at("source"), c, r, 0.0, false});
        }
        ring->span += curve.at("endAngle").get<double>() - curve.at("startAngle").get<double>();
        ring->visible = ring->visible || std::string(category).starts_with("visible");
      }
    }
    std::vector<const Ring*> centres;
    for (const Ring& ring : rings) {
      if (ring.span < 360.0 - 1e-6 || !ring.visible || removed(ring.center)) {
        continue;
      }
      const auto at = std::find_if(centres.begin(), centres.end(), [&](const Ring* other) { return std::hypot(other->center[0] - ring.center[0], other->center[1] - ring.center[1]) < same; });
      if (at == centres.end()) {
        centres.push_back(&ring);
      } else if (ring.radius > (*at)->radius) {
        *at = &ring;
      }
    }
    for (const Ring* ring : centres) {
      if (std::none_of(marked.begin(), marked.end(), [&](const Flat& c) { return std::hypot(c[0] - ring->center[0], c[1] - ring->center[1]) < same; })) {
        Json request = {{"kind", "centerMark"}, {"view", view}, {"references", Json::array({{{"source", ring->source}}})}};
        request.update(extension);
        requests.push_back(std::move(request));
      }
    }

    // The outlines of each face, pieces on one line joined.
    struct Face {
      Json source;
      std::vector<std::pair<Flat, Flat>> lines;
    };
    std::map<std::string, Face> faces;
    for (const char* category : {"visibleSilhouette", "hiddenSilhouette"}) {
      for (const Json& curve : curves.at(category)) {
        if (curve.at("type") != "line" || curve.at("source").is_null()) {
          continue;
        }
        const Flat a = curve.at("start").get<Flat>();
        const Flat b = curve.at("end").get<Flat>();
        Face& face = faces[curve.at("source").dump()];
        face.source = curve.at("source");
        const auto on = std::find_if(face.lines.begin(), face.lines.end(), [&](const std::pair<Flat, Flat>& line) {
          const Line l{line.first, unit(line.first, line.second)};
          return off(l, a) < same && off(l, b) < same;
        });
        if (on == face.lines.end()) {
          face.lines.emplace_back(a, b);
        }
      }
    }
    struct Run {
      Json references = Json::array();
      Line axis;
    };
    std::vector<Run> runs;
    for (const auto& [key, face] : faces) {
      if (face.lines.size() < 2) {
        continue;
      }
      Json found;
      try {
        found = holes.axis(view, face.source);
      } catch (const kernel::GeometryFault&) {
        throw;
      } catch (const std::exception&) {
        // A face of no axis, or one seen end on, takes no 3D centreline.
        continue;
      }
      const Flat a = found.at("start").get<Flat>();
      const Flat b = found.at("end").get<Flat>();
      const Line axis{a, unit(a, b)};
      if (axis.direction == Flat{0.0, 0.0}) {
        continue;
      }
      const bool cone = found.value("cone", false);
      const double radius = found.at("radius").get<double>();
      // Two outlines, each the mirror of the other about the axis, at the radius of a cylinder.
      bool pair = false;
      for (std::size_t i = 0; i < face.lines.size() && !pair; ++i) {
        const auto& [p, q] = face.lines[i];
        const Flat middle{(p[0] + q[0]) / 2.0, (p[1] + q[1]) / 2.0};
        if (off(axis, middle) < same || (!cone && std::abs(off(axis, middle) - radius) > same)) {
          continue;
        }
        for (std::size_t j = 0; j < face.lines.size() && !pair; ++j) {
          const Line other{face.lines[j].first, unit(face.lines[j].first, face.lines[j].second)};
          pair = j != i && off(other, mirrored(axis, p)) < same && off(other, mirrored(axis, q)) < same;
        }
      }
      if (!pair || std::any_of(axes.begin(), axes.end(), [&](const Line& known) { return off(known, a) < same && off(known, b) < same; })) {
        continue;
      }
      const auto& [p, q] = face.lines.front();
      const Json reference = {{"source", face.source}, {"near", frame.toSheet({(p[0] + q[0]) / 2.0, (p[1] + q[1]) / 2.0})}};
      const auto run = std::find_if(runs.begin(), runs.end(), [&](const Run& known) { return off(known.axis, a) < same && off(known.axis, b) < same; });
      Run& into = run != runs.end() ? *run : runs.emplace_back(Run{Json::array(), axis});
      into.references.push_back(reference);
    }
    for (const Run& run : runs) {
      Json request = {{"kind", "centerline3d"}, {"view", view}, {"references", run.references}};
      request.update(extension);
      requests.push_back(std::move(request));
    }
  }
  std::vector<std::uint32_t> ids;
  drawing = model::drawing::addAnnotations(std::move(drawing), requests, resolve, ids, &holes);
  drawing["made"] = ids;
  return drawing;
}

// An edge of a body the view shows, as a reference names it, in the coordinates of the view.
Primitive edgeIn(const std::vector<model::Body>& bodies, const std::vector<Json>& occurrences, const Json& source, const std::string& point,
                 const kernel::ViewAxes& axes) {
  const Json path = source.contains("occurrence") ? source["occurrence"] : Json::array();
  const Json& ref = source.contains("occurrence") ? source.at("ref") : source;
  if (!ref.is_object() || ref.value("type", "") != "edge" || !ref.contains("name") || !ref["name"].is_string() || !ref.contains("body")) {
    throw std::invalid_argument("a dimension references an edge or a silhouette as drawingView.curves names it");
  }
  for (std::size_t index = 0; index < bodies.size(); ++index) {
    if (occurrences[index] != path || Json(bodies[index].name) != ref["body"]) {
      continue;
    }
    const kernel::Solid& solid = bodies[index].solid;
    const auto edge = solid.edgeByName(ref["name"].get<std::string>());
    if (!edge) {
      break;
    }
    const kernel::EdgeGeometry geometry = solid.edgeGeometry(*edge);
    if (point == "start" || point == "end") {
      return pointAt(flat(point == "start" ? geometry.start : geometry.end, axes));
    }
    if (geometry.kind == kernel::EdgeGeometry::Kind::Line) {
      if (point == "center") {
        throw std::invalid_argument("a line has no centre");
      }
      return lineOrPoint(flat(geometry.start, axes), flat(geometry.end, axes));
    }
    if (geometry.kind != kernel::EdgeGeometry::Kind::Circle) {
      throw std::invalid_argument("only lines, circles and arcs are dimensioned whole; the ends of another curve are");
    }
    const Flat center = flat(geometry.point, axes);
    if (point == "center") {
      return pointAt(center);
    }
    const std::array<double, 3> eye = cross3(axes.up, axes.right);
    const double along = dot3(geometry.direction, eye);
    const bool full = std::abs(geometry.length - 2.0 * std::numbers::pi * geometry.radius) < 1e-6 * std::max(1.0, geometry.radius);
    if (model::drawing::alongSight(along)) {
      Primitive circle;
      circle.kind = Primitive::Kind::Circle;
      circle.center = center;
      circle.radius = geometry.radius;
      circle.full = full;
      circle.start = flat(geometry.start, axes);
      circle.end = flat(geometry.end, axes);
      if (!full) {
        // An arc runs counterclockwise in the view from `start` to `end`, as an Arc Length dimension reads it: its middle, a
        // half sweep about the axis from the start, tells which way the edge turns as seen.
        const double half = geometry.length / geometry.radius / 2.0;
        std::array<double, 3> radial{};
        for (std::size_t k = 0; k < 3; ++k) {
          radial[k] = geometry.start[k] - geometry.point[k];
        }
        const std::array<double, 3> turned = cross3(geometry.direction, radial);
        std::array<double, 3> middle{};
        for (std::size_t k = 0; k < 3; ++k) {
          middle[k] = geometry.point[k] + radial[k] * std::cos(half) + turned[k] * std::sin(half);
        }
        const Flat m = flat(middle, axes);
        const auto angle = [&](const Flat& p) { return std::atan2(p[1] - center[1], p[0] - center[0]); };
        const auto ccw = [](double from, double to) { return std::fmod(to - from + 4.0 * std::numbers::pi, 2.0 * std::numbers::pi); };
        if (ccw(angle(circle.start), angle(m)) > ccw(angle(circle.start), angle(circle.end))) {
          std::swap(circle.start, circle.end);
        }
      }
      return circle;
    }
    if (model::drawing::acrossSight(along)) {
      // Seen edge on, a circle or an arc is the line it covers across the view.
      const std::array<double, 3> u = cross3(geometry.direction, eye);
      const std::array<double, 3> v = cross3(geometry.direction, u);
      const Flat across = flat(u, axes);
      const double r = geometry.radius;
      double low = -1.0;
      double high = 1.0;
      if (!full) {
        const auto angleOf = [&](const std::array<double, 3>& p) {
          const std::array<double, 3> d{p[0] - geometry.point[0], p[1] - geometry.point[1], p[2] - geometry.point[2]};
          return std::atan2(dot3(d, v), dot3(d, u));
        };
        const auto turn = [](double a) { return a - 2.0 * std::numbers::pi * std::floor(a / (2.0 * std::numbers::pi)); };
        const double from = angleOf(geometry.start);
        const double to = turn(angleOf(geometry.end) - from);
        // The middle of the edge tells which way it runs from its start to its end.
        const bool forward = turn(angleOf(solid.edgePointAt(*edge, geometry.length / 2.0).point) - from) < to;
        const auto covers = [&](double a) {
          const double t = turn(a - from);
          return forward ? t <= to : t >= to || t < 1e-12;
        };
        low = std::min(std::cos(from), std::cos(from + to));
        high = std::max(std::cos(from), std::cos(from + to));
        high = covers(0.0) ? 1.0 : high;
        low = covers(std::numbers::pi) ? -1.0 : low;
      }
      return lineOrPoint({center[0] + r * low * across[0], center[1] + r * low * across[1]}, {center[0] + r * high * across[0], center[1] + r * high * across[1]});
    }
    throw std::invalid_argument("a circle seen aslant is dimensioned in a view along its axis, or by its centre");
  }
  throw std::invalid_argument("the edge " + source.dump() + " is not in the view");
}

double distanceTo(const Json& curve, const Flat& at) {
  const Flat start = curve.at("start").get<Flat>();
  if (curve["type"] == "circle") {
    const Flat c = curve["center"].get<Flat>();
    return std::abs(std::hypot(at[0] - c[0], at[1] - c[1]) - curve["radius"].get<double>());
  }
  const Flat end = curve.at("end").get<Flat>();
  const Flat d{end[0] - start[0], end[1] - start[1]};
  const double squared = d[0] * d[0] + d[1] * d[1];
  const double t = squared < 1e-18 ? 0.0 : std::clamp(((at[0] - start[0]) * d[0] + (at[1] - start[1]) * d[1]) / squared, 0.0, 1.0);
  return std::hypot(at[0] - start[0] - t * d[0], at[1] - start[1] - t * d[1]);
}

// Whether two lines or two circles of a projection lie on one line or one circle.
bool together(const Json& a, const Json& b) {
  if (a["type"] != b["type"]) {
    return false;
  }
  if (a["type"] == "circle") {
    const Flat ca = a["center"].get<Flat>();
    const Flat cb = b["center"].get<Flat>();
    return std::hypot(ca[0] - cb[0], ca[1] - cb[1]) < kernel::coincidenceTolerance &&
           std::abs(a["radius"].get<double>() - b["radius"].get<double>()) < kernel::coincidenceTolerance;
  }
  const Flat s = a["start"].get<Flat>();
  const Flat e = a["end"].get<Flat>();
  const double l = std::hypot(e[0] - s[0], e[1] - s[1]);
  if (l < kernel::coincidenceTolerance) {
    return distanceTo(b, s) < kernel::coincidenceTolerance;
  }
  const auto off = [&](const Flat& p) { return std::abs((e[0] - s[0]) * (p[1] - s[1]) - (e[1] - s[1]) * (p[0] - s[0])) / l; };
  return off(b["start"].get<Flat>()) < kernel::coincidenceTolerance && off(b["end"].get<Flat>()) < kernel::coincidenceTolerance;
}

// One curve of a silhouette: its pieces along one line or circle, joined.
struct Outline {
  std::vector<const Json*> pieces;
  Primitive joined;
  Flat middle{};
};

void join(Outline& outline) {
  const Json& first = *outline.pieces.front();
  if (first["type"] == "line") {
    Flat start = first["start"].get<Flat>();
    Flat end = first["end"].get<Flat>();
    const double length = std::hypot(end[0] - start[0], end[1] - start[1]);
    Flat d = length < 1e-12 ? Flat{1.0, 0.0} : Flat{(end[0] - start[0]) / length, (end[1] - start[1]) / length};
    // Runs to the right, or up, whatever order the projection gave its pieces in.
    if (d[0] < -1e-9 || (std::abs(d[0]) <= 1e-9 && d[1] < 0.0)) {
      d = {-d[0], -d[1]};
    }
    double low = 0.0;
    double high = 0.0;
    for (const Json* piece : outline.pieces) {
      for (const char* key : {"start", "end"}) {
        const Flat at = (*piece)[key].get<Flat>();
        const double along = (at[0] - start[0]) * d[0] + (at[1] - start[1]) * d[1];
        low = std::min(low, along);
        high = std::max(high, along);
      }
    }
    end = {start[0] + high * d[0], start[1] + high * d[1]};
    start = {start[0] + low * d[0], start[1] + low * d[1]};
    outline.joined = lineOrPoint(start, end);
    outline.middle = {(start[0] + end[0]) / 2.0, (start[1] + end[1]) / 2.0};
    return;
  }
  Primitive circle;
  circle.kind = Primitive::Kind::Circle;
  circle.center = first["center"].get<Flat>();
  circle.radius = first["radius"].get<double>();
  double sweep = 0.0;
  const Json* lowest = &first;
  const Json* highest = &first;
  for (const Json* piece : outline.pieces) {
    sweep += (*piece)["endAngle"].get<double>() - (*piece)["startAngle"].get<double>();
    lowest = (*piece)["startAngle"].get<double>() < (*lowest)["startAngle"].get<double>() ? piece : lowest;
    highest = (*piece)["endAngle"].get<double>() > (*highest)["endAngle"].get<double>() ? piece : highest;
  }
  circle.full = sweep > 360.0 - 1e-6;
  const Flat east{circle.center[0] + circle.radius, circle.center[1]};
  circle.start = circle.full ? east : (*lowest)["start"].get<Flat>();
  circle.end = circle.full ? east : (*highest)["end"].get<Flat>();
  outline.joined = circle;
  outline.middle = circle.center;
}

// A silhouette, from the projection at full scale. A face may show several
// curves, as the two outlines of a cylinder. A request says which by `near`, a
// point of the view; the reference then keeps instead `outward`, the direction
// of the model from the middle of all of them to the middle of the one meant,
// which survives the part moving and the view turning or mirroring. Two that
// are about as near, or as much outward, are not told apart.
Primitive silhouetteIn(const Json& projection, Json& reference, const kernel::ViewAxes& axes) {
  const Json& source = reference.at("source");
  const std::string point = reference.value("point", "");
  std::vector<Outline> outlines;
  for (const auto& [category, curves] : projection.at("curves").items()) {
    for (const Json& curve : curves) {
      if (curve.at("source") != source) {
        continue;
      }
      if (curve["type"] != "line" && curve["type"] != "circle") {
        throw std::invalid_argument("a silhouette is dimensioned when it is a line or a circle");
      }
      const auto into = std::find_if(outlines.begin(), outlines.end(), [&](const Outline& one) { return together(*one.pieces.front(), curve); });
      if (into == outlines.end()) {
        outlines.push_back({{&curve}, {}, {}});
      } else {
        into->pieces.push_back(&curve);
      }
    }
  }
  if (outlines.empty()) {
    throw std::invalid_argument("the silhouette " + source.dump() + " is not in the view");
  }
  for (Outline& outline : outlines) {
    join(outline);
  }
  std::size_t chosen = 0;
  if (outlines.size() > 1) {
    Flat centre{};
    for (const Outline& outline : outlines) {
      centre = {centre[0] + outline.middle[0] / static_cast<double>(outlines.size()), centre[1] + outline.middle[1] / static_cast<double>(outlines.size())};
    }
    const auto outwardOf = [&](const Outline& outline) {
      const Flat d{outline.middle[0] - centre[0], outline.middle[1] - centre[1]};
      const double l = std::hypot(d[0], d[1]);
      const Flat w = l < 1e-9 ? Flat{0.0, 0.0} : Flat{d[0] / l, d[1] / l};
      return std::array<double, 3>{w[0] * axes.right[0] + w[1] * axes.up[0], w[0] * axes.right[1] + w[1] * axes.up[1], w[0] * axes.right[2] + w[1] * axes.up[2]};
    };
    // Scores, the best the greatest, and the margin by which the best must win.
    std::vector<double> scores;
    double margin = 0.0;
    if (reference.contains("near")) {
      const Flat at = reference["near"].get<Flat>();
      for (const Outline& outline : outlines) {
        double nearest = std::numeric_limits<double>::infinity();
        for (const Json* piece : outline.pieces) {
          nearest = std::min(nearest, distanceTo(*piece, at));
        }
        scores.push_back(-nearest);
      }
      margin = kernel::coincidenceTolerance;
    } else if (reference.contains("outward")) {
      const std::array<double, 3> kept = reference["outward"].get<std::array<double, 3>>();
      for (const Outline& outline : outlines) {
        scores.push_back(dot3(outwardOf(outline), kept));
      }
      margin = 0.1;
    } else {
      throw std::invalid_argument("the silhouette " + source.dump() + " shows more than one curve in the view: say which by near");
    }
    chosen = static_cast<std::size_t>(std::max_element(scores.begin(), scores.end()) - scores.begin());
    for (std::size_t index = 0; index < scores.size(); ++index) {
      if (index != chosen && scores[chosen] - scores[index] < margin) {
        throw std::invalid_argument("the silhouette " + source.dump() + " shows two curves that cannot be told apart");
      }
    }
    if (reference.contains("near")) {
      reference.erase("near");
      reference["outward"] = outwardOf(outlines[chosen]);
    }
  } else {
    reference.erase("near");
  }
  const Primitive& joined = outlines[chosen].joined;
  if (point == "center") {
    if (joined.kind != Primitive::Kind::Circle) {
      throw std::invalid_argument("a line has no centre");
    }
    return pointAt(joined.center);
  }
  if (point.empty()) {
    return joined;
  }
  return pointAt(point == "start" ? joined.start : joined.end);
}

// The point of an edge a break-out depth names `{source, point}`, in the bodies given; none when not found.
std::optional<std::array<double, 3>> edgePointIn(const Json& depth, const std::vector<model::Body>& bodies, const std::vector<Json>& occurrences) {
  const Json& source = depth.at("source");
  const Json path = source.contains("occurrence") ? source["occurrence"] : Json::array();
  const Json& ref = source.contains("occurrence") ? source.at("ref") : source;
  for (std::size_t index = 0; index < bodies.size(); ++index) {
    if (occurrences[index] != path || Json(bodies[index].name) != ref.at("body")) {
      continue;
    }
    const kernel::Solid& solid = bodies[index].solid;
    const auto edge = solid.edgeByName(ref.at("name").get<std::string>());
    if (!edge) {
      continue;
    }
    const kernel::EdgeGeometry geometry = solid.edgeGeometry(*edge);
    const std::string point = depth.at("point").get<std::string>();
    if (point != "center") {
      return point == "start" ? geometry.start : geometry.end;
    }
    return geometry.kind == kernel::EdgeGeometry::Kind::Circle
               ? geometry.point
               : std::array<double, 3>{(geometry.start[0] + geometry.end[0]) / 2.0, (geometry.start[1] + geometry.end[1]) / 2.0,
                                       (geometry.start[2] + geometry.end[2]) / 2.0};
  }
  return std::nullopt;
}

// Whether what a cut left differs from the bodies before it: a face of the cut, or a body gone.
bool cutSomething(const std::vector<model::Body>& left, std::size_t before) {
  if (left.size() != before) {
    return true;
  }
  return std::any_of(left.begin(), left.end(), [](const model::Body& body) {
    const std::vector<std::string> names = body.solid.faceNames();
    return std::any_of(names.begin(), names.end(), [](const std::string& name) { return name.starts_with(kernel::sectionFacePrefix); });
  });
}

std::uint32_t idParam(const Json& params, const char* key) {
  const Json& value = params.at(key);
  if (!value.is_number_unsigned() || value.get<std::uint64_t>() == 0 || value.get<std::uint64_t>() > 0xffffffffULL) {
    throw std::invalid_argument(std::string(key) + " is a whole number above 0");
  }
  return value.get<std::uint32_t>();
}

}  // namespace

std::optional<Json> Session::callDrawing(const std::string& method, const Json& params) {
  if (!method.starts_with("sheet.") && !method.starts_with("drawingView.") && !method.starts_with("drawingDimension.") &&
      !method.starts_with("drawingAnnotation.") && !method.starts_with("drawingSketch.") && method != "drawing.create" &&
      method != "drawing.project" && method != "drawing.titleBlock" && method != "drawing.updateTitleBlock" && method != "drawing.outOfDate" &&
      method != "drawing.updateViews" && method != "drawing.removeRetained" && method != "drawing.defineTitleBlock" && method != "drawing.placeTitleBlock") {
    return std::nullopt;
  }
  const SessionParts parts(*this);
  if (method == "drawing.project" && params.contains("doc")) {
    // A master that is an assembly holds components, not bodies: its preview shows them placed, as the view will.
    const model::Document& master = document(idParam(params, "doc"));
    if (master.bodies().empty() && master.assembly().is_object() && !master.assembly().value("components", Json::array()).empty()) {
      const Shown shown = shownAmong(assembly::walk(master.assembly(), master, parts), parts, [](const std::vector<std::uint32_t>&) { return true; },
                                       master.assembly().value("occurrenceBodies", Json::array()));
      if (shown.bodies.empty()) {
        throw std::invalid_argument("the assembly shows no body to project");
      }
      const Json options = params.value("options", Json::object());
      const kernel::ProjectionOptions chosen{options.value("hidden", false), options.value("smooth", false)};
      std::vector<const model::Body*> bodies;
      bodies.reserve(shown.bodies.size());
      for (const model::Body& body : shown.bodies) {
        bodies.push_back(&body);
      }
      return model::drawing::project(bodies, shown.occurrences, model::drawing::viewAxes(params.at("view")), chosen);
    }
    return std::nullopt;
  }
  if (method == "drawing.create") {
    const std::uint32_t partId = idParam(params, "part");
    const model::Document& part = document(partId);
    if (part.drawing().is_object()) {
      throw std::invalid_argument("a drawing is made of a part, not of another drawing");
    }
    // An unsaved part has no name in the engine: the interface gives the one its tab shows.
    const std::string partName =
        part.name().empty() && params.contains("partName") ? model::drawing::nameFrom(params["partName"], "part") : part.name();
    Json tree = assembly::emptyAssembly();
    tree["components"].push_back({{"id", 1},
                                  {"part", part.identity()},
                                  {"partName", partName},
                                  {"name", partName},
                                  {"transform", assembly::placementToJson(assembly::Placement{})},
                                  {"referenceSet", "model"},
                                  {"suppressed", false},
                                  {"visible", true}});
    tree["nextComponent"] = 2;
    std::uint32_t sheet = 0;
    Json firstSheet = params.value("sheet", Json::object());
    if (firstSheet.is_object() && !firstSheet.contains("units")) {
      firstSheet["units"] = part.units();
    }
    Json drawing = model::drawing::addSheet(model::drawing::empty(), firstSheet, sheet);
    // ISO 7200: the date of issue, set by the system when the drawing is made, then typed over.
    drawing = model::drawing::updateTitleBlock(std::move(drawing), {{"fields", {{"dateOfIssue", model::drawing::today()}}}});
    model::Document made;
    made.setUnits(part.units());
    // Monge3D names a non-master drawing after its part with _dwg.
    made.setName(params.contains("name") ? model::drawing::nameFrom(params["name"], "drawing") : part.name().empty() ? "" : part.name() + "_dwg", false);
    made.settleAssembly(std::move(tree));
    made.setDrawing(std::move(drawing), false);
    const std::uint32_t id = adopt(std::move(made));
    return Json{{"doc", id}, {"part", documents_.at(id).identity()}, {"component", 1}, {"sheet", sheet}};
  }

  const std::uint32_t id = idParam(params, "doc");
  model::Document& target = document(id);
  // A request on a drawing never turns a part into one: only drawing.create makes a drawing.
  if (!target.drawing().is_object()) {
    throw std::invalid_argument("the document holds no drawing");
  }
  const Json current = target.drawing();
  // Entry 69 of the decisions. A view whose Automatic Update is off shows the bodies as they were at its
  // last update, kept under its stamp; a detail view shows what its parent shows. The bodies are saved
  // with the drawing; a stamp whose bodies a file could not give shows the model, out of date.
  const auto ownerOf = [](const Json& drawing, std::uint32_t view) {
    const Json* stored = &model::drawing::viewOf(drawing, view);
    while (stored->at("type") == "detail") {
      stored = &model::drawing::viewOf(drawing, stored->at("parent").get<std::uint32_t>());
    }
    return stored;
  };
  // A solid is moved, never copied implicitly: `kernel::Solid::copy` shares the shape underneath.
  const auto copied = [](const std::vector<model::Body>& bodies) {
    std::vector<model::Body> out;
    out.reserve(bodies.size());
    for (const model::Body& body : bodies) {
      out.push_back({body.name, body.feature, body.solid.copy(), body.threads, body.attributes, body.drills});
    }
    return out;
  };
  const auto delayed = [](const Json& view) { return view.at("type") != "detail" && !view.at("options").value("autoUpdate", true); };
  const auto keyOf = [&](const Json& owner) {
    return std::tuple{target.identity(), owner.at("id").get<std::uint32_t>(), owner.at("updated").get<std::uint64_t>()};
  };
  const auto snapshot = [&](const Json& owner, const Shown& shown) { frozenViews_[keyOf(owner)] = {copied(shown.bodies), shown.occurrences, shown.key}; };
  struct Resolved {
    Shown shown;
    // The view names a stamp whose bodies are not held (a file written before they were saved, or whose copy of them is unreadable): it shows the model as it is, out of date.
    bool lost = false;
  };
  std::function<Resolved(const Json&, std::uint32_t)> resolve = [&](const Json& drawing, std::uint32_t view) -> Resolved {
    const Json& owner = *ownerOf(drawing, view);
    const auto ownerId = owner.at("id").get<std::uint32_t>();
    if (owner.contains("updated")) {
      const auto kept = frozenViews_.find(keyOf(owner));
      if (kept == frozenViews_.end()) {
        return {shownBy(target, parts, drawing, ownerId), true};
      }
      Resolved out;
      out.shown.bodies = copied(kept->second.bodies);
      out.shown.occurrences = kept->second.occurrences;
      out.shown.key = kept->second.key;
      return out;
    }
    // Being made: a delayed view made from another starts with what that one shows, kept or not.
    if (delayed(owner) && owner.contains("parent")) {
      return resolve(drawing, owner.at("parent").get<std::uint32_t>());
    }
    return {shownBy(target, parts, drawing, ownerId), false};
  };
  const auto shownOf = [&](const Json& drawing, std::uint32_t view, const model::drawing::Frame& /*frame*/) { return resolve(drawing, view).shown; };
  const auto stamp = [&] {
    raiseUpdateStamp(0);
    return nextUpdateStamp_++;
  };
  // The geometry of the bodies shown, apart from names and revisions: a feature renamed, a layer or an
  // attribute changed leave it alone. Cached by part, revision, placement and body.
  const auto geometryOf = [&](const Shown& shown) {
    Json out = Json::array();
    for (std::size_t k = 0; k < shown.bodies.size(); ++k) {
      const model::Body& body = shown.bodies[k];
      std::string cacheKey;
      for (const Json& entry : shown.key) {
        if (entry.at("path") == shown.occurrences[k]) {
          cacheKey = Json{entry.at("part"), entry.at("revision"), entry.at("placement"), body.name}.dump();
        }
      }
      auto found = geometryKeys_.find(cacheKey);
      if (found == geometryKeys_.end()) {
        if (geometryKeys_.size() > 512) {
          geometryKeys_.clear();
        }
        const auto rounded = [](double value) { return std::round(value * 1e6) / 1e6; };
        const kernel::ShapeStats stats = body.solid.stats();
        const kernel::MassProperties mass = body.solid.massProperties();
        Json inertia = Json::array();
        for (const auto& row : mass.inertia) {
          for (const double value : row) {
            inertia.push_back(rounded(value));
          }
        }
        Json print = {{"faces", stats.faces},
                      {"edges", stats.edges},
                      {"vertices", stats.vertices},
                      {"volume", rounded(stats.volume)},
                      {"area", rounded(stats.area)},
                      {"centroid", {rounded(mass.centroid[0]), rounded(mass.centroid[1]), rounded(mass.centroid[2])}},
                      {"inertia", std::move(inertia)},
                      {"threads", body.threads},
                      {"drills", body.drills}};
        found = geometryKeys_.emplace(cacheKey, std::move(print)).first;
      }
      out.push_back({shown.occurrences[k], body.name, found->second});
    }
    return out;
  };
  // Whether a delayed view shows other geometry than it would now; worked out once per view and request.
  std::map<std::uint32_t, bool> lateness;
  const auto outOfDate = [&](const Json& drawing, const Json& owner) {
    if (!owner.contains("updated")) {
      return false;
    }
    const auto viewId = owner.at("id").get<std::uint32_t>();
    if (const auto known = lateness.find(viewId); known != lateness.end()) {
      return known->second;
    }
    bool late = true;
    try {
      const Resolved kept = resolve(drawing, viewId);
      late = kept.lost || geometryOf(kept.shown) != geometryOf(shownBy(target, parts, drawing, viewId));
    } catch (const kernel::GeometryFault&) {
      throw;
    } catch (const std::exception&) {
      // What it shows is gone from the model, closed or suppressed: out of date, and an update is refused.
      late = true;
    }
    lateness[viewId] = late;
    return late;
  };
  // The bodies of a stamp neither the drawing nor its undo and redo steps name any more are freed.
  const auto prune = [&] {
    std::set<std::uint64_t> named;
    const auto collect = [&](const Json& drawing) {
      if (drawing.is_object() && drawing.contains("views") && drawing["views"].is_array()) {
        for (const Json& view : drawing["views"]) {
          if (view.contains("updated") && view["updated"].is_number_unsigned()) {
            named.insert(view["updated"].get<std::uint64_t>());
          }
        }
      }
    };
    collect(target.drawing());
    target.visitHistory([&](const Json& step) { collect(step.contains("drawing") ? step["drawing"] : step); });
    std::erase_if(frozenViews_, [&](const auto& entry) { return std::get<0>(entry.first) == target.identity() && !named.contains(std::get<2>(entry.first)); });
  };
  const auto change = [&](Json next) {
    // A view whose Automatic Update was just turned off, or made so, keeps what it shows now; one made
    // from a delayed view, what that one keeps.
    for (Json& view : next["views"]) {
      if (delayed(view) && !view.contains("updated")) {
        try {
          const Resolved now = resolve(next, view.at("id").get<std::uint32_t>());
          view["updated"] = stamp();
          if (!now.lost) {
            snapshot(view, now.shown);
          }
        } catch (const kernel::GeometryFault&) {
          throw;
        } catch (const std::exception&) {
          // What it would show is gone: its stamp names no bodies, and it is out of date.
          view["updated"] = stamp();
        }
      }
    }
    if (next != current) {
      target.setDrawing(std::move(next));
      touched(id);
    }
  };
  if (method == "drawing.updateTitleBlock") {
    change(model::drawing::updateTitleBlock(current, params));
    return Json::object();
  }
  if (method == "drawing.outOfDate" || method == "drawing.updateViews") {
    for (const auto& [name, value] : params.items()) {
      if (name != "doc" && (name != "views" || method != "drawing.updateViews")) {
        throw std::invalid_argument(method + std::string(" has no ").append(name));
      }
    }
    // The views named, each once, their details standing for the view they follow; all of them by default.
    std::set<std::uint32_t> asked;
    if (params.contains("views")) {
      if (!params["views"].is_array() || params["views"].empty()) {
        throw std::invalid_argument("views is a list of the views to update, absent to update every view out of date");
      }
      for (const Json& view : params["views"]) {
        if (!view.is_number_unsigned()) {
          throw std::invalid_argument("views is a list of view ids");
        }
        asked.insert(ownerOf(current, view.get<std::uint32_t>())->at("id").get<std::uint32_t>());
      }
    }
    Json late = Json::array();
    std::set<std::uint32_t> lateOwners;
    for (const Json& view : current.at("views")) {
      if (outOfDate(current, *ownerOf(current, view.at("id").get<std::uint32_t>()))) {
        late.push_back(view.at("id"));
        lateOwners.insert(ownerOf(current, view.at("id").get<std::uint32_t>())->at("id").get<std::uint32_t>());
      }
    }
    if (method == "drawing.outOfDate") {
      Json sheets = Json::array();
      for (const Json& sheet : current.at("sheets")) {
        if (std::any_of(late.begin(), late.end(), [&](const Json& view) { return model::drawing::viewOf(current, view.get<std::uint32_t>()).at("sheet") == sheet.at("id"); })) {
          sheets.push_back(sheet.at("id"));
        }
      }
      return Json{{"views", std::move(late)}, {"sheets", std::move(sheets)}};
    }
    // Updating a view that is up to date, or follows the model by itself, changes nothing.
    Json next = current;
    Json updated = Json::array();
    for (Json& view : next["views"]) {
      const auto viewId = view.at("id").get<std::uint32_t>();
      if (lateOwners.contains(viewId) && (asked.empty() || asked.contains(viewId))) {
        Shown live;
        try {
          live = shownBy(target, parts, current, viewId);
        } catch (const kernel::GeometryFault&) {
          throw;
        } catch (const std::exception&) {
          // Its occurrence gone: nothing to update it to; it stays out of date.
          continue;
        }
        // Its part closed or suppressed shows no body: updating would blank the view.
        if (live.bodies.empty()) {
          continue;
        }
        view["updated"] = stamp();
        snapshot(view, live);
        updated.push_back(viewId);
      }
    }
    change(std::move(next));
    prune();
    return Json{{"updated", std::move(updated)}};
  }
  if (method == "drawing.titleBlock" || method == "sheet.frame") {
    const char* key = method == "sheet.frame" ? "id" : "sheet";
    for (const auto& [name, value] : params.items()) {
      if (name != "doc" && name != key) {
        throw std::invalid_argument(method + std::string(" has no ").append(name));
      }
    }
    if (current.at("sheets").empty()) {
      throw std::invalid_argument("the document holds no sheet");
    }
    const std::uint32_t sheet = params.contains(key) ? idParam(params, key) : current["sheets"][0]["id"].get<std::uint32_t>();
    Json input = sheetInput(id, sheet);
    if (method == "drawing.titleBlock") {
      return input["titleBlockFields"];
    }
    model::drawing::display::List list;
    list.width = input.at("width").get<double>();
    list.height = input.at("height").get<double>();
    model::drawing::display::sheetFrame(list, input);
    return model::drawing::display::toJson(list);
  }
  if (method == "sheet.add") {
    std::uint32_t sheet = 0;
    // A sheet added without units takes those of its drawing, as the first sheet does.
    Json fields = params;
    if (!fields.contains("units")) {
      fields["units"] = target.units();
    }
    change(model::drawing::addSheet(current, fields, sheet));
    return Json{{"id", sheet}};
  }
  if (method == "sheet.move") {
    for (const auto& [key, value] : params.items()) {
      if (key != "doc" && key != "id" && key != "to") {
        throw std::invalid_argument("sheet.move has no " + key);
      }
    }
    change(model::drawing::moveSheet(current, idParam(params, "id"), params.contains("to") ? params["to"] : Json()));
    return Json::object();
  }
  if (method == "sheet.remove") {
    change(model::drawing::removeSheet(current, idParam(params, "id")));
    return Json::object();
  }
  // The drawing the projections are worked out from: the one held, or one a request would make.
  const Json* drawingNow = &current;
  // The projection of a view at full scale, kept until what it follows from changes. That of a
  // section view is of what its cut leaves, whose bodies are kept beside it for its dimensions; that
  // of a detail view is its parent's, clipped. A projection that failed is kept failed under its key.
  std::function<const Json&(std::uint32_t, const model::drawing::Frame&, const Shown&, bool&)> fullScale;
  // Where the plane of a break-out of `view` lies, towards the eye: its number, or the point of the edge
  // it names in the bodies the view shows, else in what the cut of another view leaves (a depth picked
  // on a section or a break-out). None when the edge is not found.
  std::set<std::uint32_t> resolving;
  const auto depthFor = [&](std::uint32_t view, const Json& breakOut, const Shown& shown, const kernel::ViewAxes& axes) -> std::optional<double> {
    const Json& depth = breakOut.at("depth");
    if (depth.is_number()) {
      return depth.get<double>();
    }
    const std::array<double, 3> eye = cross3(axes.right, axes.up);
    if (const auto at = edgePointIn(depth, shown.bodies, shown.occurrences)) {
      return dot3(*at, eye);
    }
    resolving.insert(view);
    std::optional<double> found;
    for (const Json& other : drawingNow->at("views")) {
      const auto otherId = other.at("id").get<std::uint32_t>();
      if (found || resolving.contains(otherId) || (other.at("type") != "section" && !other.contains("breakOuts"))) {
        continue;
      }
      try {
        const model::drawing::Frame frame = model::drawing::frameOf(*drawingNow, otherId);
        const Shown seen = shownOf(*drawingNow, otherId, frame);
        bool hit = false;
        fullScale(otherId, frame, seen, hit);
        const auto left = sectionBodies_.find({id, otherId});
        if (left != sectionBodies_.end()) {
          if (const auto at = edgePointIn(depth, left->second.first, left->second.second)) {
            found = dot3(*at, eye);
          }
        }
      } catch (const kernel::GeometryFault&) {
        throw;
      } catch (const std::exception&) {
        // A view that cannot be computed holds no edge to find.
        continue;
      }
    }
    resolving.erase(view);
    return found;
  };
  // The occurrences a section view draws whole; when the drawing no longer shows its source, those it names.
  const auto wholeIn = [&](const Json& drawing, std::uint32_t view, const Json& source) -> Json {
    const Json& settings = settingsOf(model::drawing::viewOf(drawing, view));
    try {
      return nonSectionedOf(occurrencesFor(target, parts, source, settings), source, settings);
    } catch (const kernel::GeometryFault&) {
      throw;
    } catch (const std::exception&) {
      return settings.value("nonSectioned", Json::array());
    }
  };
  fullScale = [&](std::uint32_t view, const model::drawing::Frame& frame, const Shown& shown, bool& hit) -> const Json& {
    const Json& drawing = *drawingNow;
    const Json& stored = model::drawing::viewOf(drawing, view);
    const std::string type = stored.at("type").get<std::string>();
    if (stored.contains("flatPattern")) {
      const Json pattern = flatPatternOf(target, parts, stored, frame.source).info.at("flatPattern");
      const std::string written = Json{{"flatPattern", pattern}}.dump();
      auto& cached = drawingViews_[{id, view}];
      hit = cached.first == written;
      if (!hit) {
        cached = {written, flatPatternProjection(pattern, frame)};
      }
      return cached.second;
    }
    Json key = {{"source", frame.source},       {"right", frame.axes.right}, {"up", frame.axes.up}, {"hidden", frame.options.hidden},
                {"smooth", frame.options.smooth}, {"parts", shown.key}};
    const Json* parent = nullptr;
    if (type == "detail") {
      const auto parentId = stored.at("parent").get<std::uint32_t>();
      bool parentHit = false;
      parent = &fullScale(parentId, model::drawing::frameOf(drawing, parentId), shown, parentHit);
      key = {{"parent", drawingViews_[{id, parentId}].first}, {"own", key}, {"cut", model::drawing::detailBoundary(stored)}};
    } else if (type == "section") {
      // The cut follows from the axes of the parent, not from what it shows: not its break-outs.
      const model::drawing::Frame parentFrame = model::drawing::frameOf(drawing, stored.at("parent").get<std::uint32_t>());
      key = {{"parentAxes", Json{parentFrame.axes.right, parentFrame.axes.up}},
             {"own", key},
             {"cut", Json{stored.at("line"), stored.at("reversed"), stored.value("side", Json()), stored.value("direction", Json())}},
             {"whole", wholeIn(drawing, view, frame.source)}};
    }
    std::vector<kernel::BreakOutPrism> prisms;
    if (stored.contains("breakOuts")) {
      key["breakOuts"] = Json::array();
      for (const Json& breakOut : stored["breakOuts"]) {
        const std::optional<double> found = depthFor(view, breakOut, shown, frame.axes);
        if (!found && !breakOut.contains("at")) {
          throw std::invalid_argument("the depth point of a break-out section is not an edge of the part: pick an arc centre or an edge end");
        }
        const double depth = found ? *found : breakOut["at"].get<double>();
        prisms.push_back(model::drawing::prismOf(breakOut, frame.axes, depth));
        key["breakOuts"].push_back({breakOut.at("boundary"), breakOut.at("spline"), breakOut.at("reversed"), depth});
      }
    }
    const std::string written = key.dump();
    auto& cached = drawingViews_[{id, view}];
    hit = cached.first == written;
    if (!hit) {
      std::vector<const model::Body*> bodies;
      bodies.reserve(shown.bodies.size());
      for (const model::Body& body : shown.bodies) {
        bodies.push_back(&body);
      }
      sectionBodies_.erase({id, view});
      try {
        if (type == "detail") {
          cached = {written, model::drawing::clipDetail(*parent, stored)};
        } else if (type == "section") {
          const model::drawing::Cut cut = model::drawing::cutOf(drawing, view, bodies);
          const Json whole = wholeIn(drawing, view, frame.source);
          std::vector<std::size_t> uncut;
          for (std::size_t k = 0; k < shown.occurrences.size(); ++k) {
            if (shown.occurrences[k].is_array() && underAny(shown.occurrences[k].get<std::vector<std::uint32_t>>(), whole)) {
              uncut.push_back(k);
            }
          }
          model::drawing::Section section = model::drawing::projectSection(bodies, shown.occurrences, frame.axes, frame.options, cut, uncut);
          cached = {written, std::move(section.projection)};
          sectionBodies_[{id, view}] = {std::move(section.bodies), std::move(section.occurrences)};
        } else if (!prisms.empty()) {
          std::vector<const kernel::Solid*> solids;
          solids.reserve(bodies.size());
          for (const model::Body* body : bodies) {
            solids.push_back(&body->solid);
          }
          model::drawing::Section section =
              model::drawing::sectionOf(kernel::projectBreakOut(solids, prisms, frame.axes, frame.options), bodies, shown.occurrences, frame.axes);
          // A freehand line lies within the material: the boundary is drawn where the part is behind it.
          const std::array<double, 3> eye = cross3(frame.axes.right, frame.axes.up);
          const auto over = [&](const std::vector<std::array<double, 2>>& points) {
            std::vector<std::array<double, 3>> placed;
            placed.reserve(points.size());
            for (const auto& p : points) {
              placed.push_back({p[0] * frame.axes.right[0] + p[1] * frame.axes.up[0], p[0] * frame.axes.right[1] + p[1] * frame.axes.up[1],
                                p[0] * frame.axes.right[2] + p[1] * frame.axes.up[2]});
            }
            return kernel::overMaterial(solids, placed, eye);
          };
          section.projection["boundaries"] = Json::array();
          for (const Json& breakOut : stored["breakOuts"]) {
            for (Json& run : model::drawing::boundaryRuns(breakOut, over)) {
              section.projection["boundaries"].push_back(std::move(run));
            }
          }
          cached = {written, std::move(section.projection)};
          sectionBodies_[{id, view}] = {std::move(section.bodies), std::move(section.occurrences)};
        } else {
          cached = {written, model::drawing::project(bodies, shown.occurrences, frame.axes, frame.options)};
        }
      } catch (const kernel::GeometryFault&) {
        throw;
      } catch (const std::exception& failure) {
        cached = {written, Json{{"failed", failure.what()}}};
      }
    }
    if (cached.second.contains("failed")) {
      throw std::runtime_error("the view " + stored.at("name").get<std::string>() + " cannot be computed: " + cached.second["failed"].get<std::string>());
    }
    return cached.second;
  };
  // The holes of what a view shows, recognised once for as long as it shows the same.
  const auto analysisOf = [&](const std::string& key, std::span<const model::Body> bodies, std::span<const Json> occurrences) -> Json {
    auto found = holeAnalyses_.find(key);
    if (found == holeAnalyses_.end()) {
      if (holeAnalyses_.size() >= 64) {
        holeAnalyses_.clear();
      }
      found = holeAnalyses_.emplace(key, model::drawing::analyseHoles(bodies, occurrences)).first;
    }
    return found->second;
  };
  const auto shownKey = [&](const Shown& shown) { return std::to_string(id) + "|" + shown.key.dump(); };
  // Whether the wall of a hole is cut by the section a view shows, so that its thread is seen.
  const auto wallCut = [&](std::uint32_t cut) {
    return [this, id, cut](const std::string& wall) {
      if (cut == 0) {
        return false;
      }
      const auto found = sectionBodies_.find({id, cut});
      if (found == sectionBodies_.end()) {
        return false;
      }
      for (const model::Body& body : found->second.first) {
        const std::vector<std::string> names = body.solid.faceNames();
        for (std::size_t k = 0; k < names.size(); ++k) {
          if (names[k].substr(0, names[k].find_first_of(";#")) != wall) {
            continue;
          }
          for (const std::uint32_t next : body.solid.neighbours(kernel::EntityKind::Face, static_cast<std::uint32_t>(k) + 1, kernel::EntityKind::Face)) {
            if (names[next - 1].starts_with("section:cut")) {
              return true;
            }
          }
        }
      }
      return false;
    };
  };
  // The bodies the holes and threads of a view are found on, and what is found: those shown, or for
  // a revolved section each leg's own, the second's turned with it, each kept to its half.
  struct Analysed {
    // Set for a revolved section only: the bodies of both legs.
    std::optional<Shown> legs;
    Json analysis;
  };
  const auto analysedFor = [&](std::uint32_t cut, const Shown& shown) {
    const std::vector<model::drawing::Half> halves = cut == 0 ? std::vector<model::drawing::Half>{} : model::drawing::revolvedHalves(current, cut);
    if (halves.empty()) {
      return Analysed{std::nullopt, analysisOf(shownKey(shown), shown.bodies, shown.occurrences)};
    }
    Analysed out{Shown{{}, {}, shown.key}, {{"holes", Json::array()}, {"threads", Json::array()}}};
    const kernel::Placement still;
    for (const model::drawing::Half& half : halves) {
      Shown leg;
      for (std::size_t k = 0; k < shown.bodies.size(); ++k) {
        const model::Body& body = shown.bodies[k];
        leg.bodies.push_back(half.turn ? model::drawing::turnedBody(body, *half.turn, half.suffix)
                                       : model::Body{body.name, body.feature, body.solid.placed(still), body.threads, body.attributes, body.drills});
        leg.occurrences.push_back(shown.occurrences[k]);
      }
      const std::string key = shownKey(shown) + (half.turn ? "|turned|" + half.suffix + Json(half.turn->x).dump() + Json(half.turn->origin).dump() : "");
      const Json analysis = analysisOf(key, leg.bodies, leg.occurrences);
      const auto kept = [&](const Json& at) {
        const auto p = at.get<std::array<double, 3>>();
        const double along = (p[0] - half.pivot[0]) * half.keep[0] + (p[1] - half.pivot[1]) * half.keep[1] + (p[2] - half.pivot[2]) * half.keep[2];
        return along >= -1e-6 && along <= half.length + 1e-6;
      };
      for (const Json& hole : analysis.at("holes")) {
        if (kept(hole.at("opening"))) {
          out.analysis["holes"].push_back(hole);
        }
      }
      for (const Json& thread : analysis.at("threads")) {
        if (kept(thread.at("start"))) {
          out.analysis["threads"].push_back(thread);
        }
      }
      out.legs->bodies.insert(out.legs->bodies.end(), std::make_move_iterator(leg.bodies.begin()), std::make_move_iterator(leg.bodies.end()));
      out.legs->occurrences.insert(out.legs->occurrences.end(), leg.occurrences.begin(), leg.occurrences.end());
    }
    return out;
  };
  // Each break of a view inside it, something of the view left on each side, taking away more than its gap.
  const auto checkBreaks = [&](const Json& next, std::uint32_t view, const std::string& why) {
    const model::drawing::Frame frame = model::drawing::frameOf(next, view);
    const Shown shown = shownOf(next, view, frame);
    drawingNow = &next;
    bool hit = false;
    try {
      const Json& projection = fullScale(view, frame, shown, hit);
      drawingNow = &current;
      const Json& bounds = projection.at("bounds");
      for (const Json& one : model::drawing::viewOf(next, view).at("breaks")) {
        const std::size_t axis = one.at("direction") == "horizontal" ? 0 : 1;
        const double from = one.at("from").get<double>();
        const double to = one.at("to").get<double>();
        if (!bounds.at("min").is_array() || from <= bounds["min"][axis].get<double>() || to >= bounds["max"][axis].get<double>()) {
          throw std::invalid_argument(why + "a view break lies inside its view, with something of the view left on each side");
        }
        if ((to - from) * frame.scale <= one.at("gap").get<double>()) {
          throw std::invalid_argument(why + "a view break takes away more of the view than its gap on the sheet");
        }
      }
    } catch (...) {
      drawingNow = &current;
      throw;
    }
  };
  if (method == "sheet.update") {
    Json next = model::drawing::updateSheet(current, params);
    if (params.contains("scale")) {
      for (const Json& view : next.at("views")) {
        if (view.contains("breaks") && view.at("sheet") == params.at("id")) {
          checkBreaks(next, view.at("id").get<std::uint32_t>(), "the change would leave a view break of " + view.at("name").get<std::string>() + " invalid: ");
        }
      }
    }
    change(std::move(next));
    return Json::object();
  }
  if (method == "drawingView.add" || method == "drawingView.update") {
    if (params.contains("assembly") && params["assembly"].is_object() && params["assembly"].contains("sectioned")) {
      throw std::invalid_argument("the assembly settings of a view give nonSectioned, the components a section draws whole, not sectioned");
    }
    std::uint32_t view = 0;
    Json next = method == "drawingView.add" ? model::drawing::addView(current, params, view) : model::drawing::updateView(current, params);
    if (view == 0) {
      view = idParam(params, "id");
    }
    // `nonSectioned` is given as the whole set; it is kept as what it adds to and takes from the
    // components whose attribute says so, so that a component marked later follows.
    if (params.contains("assembly") && params["assembly"].contains("nonSectioned")) {
      Json& made = *std::find_if(next["views"].begin(), next["views"].end(), [&](const Json& one) { return one.at("id") == view; });
      const Json source = model::drawing::frameOf(next, view).source;
      Json settings = made.value("assembly", Json::object());
      const Json wanted = settings.value("nonSectioned", Json::array());
      const Json byDefault = nonSectionedByDefault(occurrencesFor(target, parts, source, settings), source);
      Json added = Json::array();
      Json removed = Json::array();
      for (const Json& path : wanted) {
        if (std::find(byDefault.begin(), byDefault.end(), path) == byDefault.end()) {
          added.push_back(path);
        }
      }
      for (const Json& path : byDefault) {
        if (std::find(wanted.begin(), wanted.end(), path) == wanted.end()) {
          removed.push_back(path);
        }
      }
      settings = model::drawing::assemblyFrom({{"nonSectioned", added}, {"sectioned", removed}}, settings);
      if (settings.empty()) {
        made.erase("assembly");
      } else {
        made["assembly"] = std::move(settings);
      }
    }
    // A delayed view given another source or other assembly settings shows it from now on: it is updated by that edit.
    if (params.contains("source") || params.contains("assembly")) {
      for (Json& each : next["views"]) {
        if (each.at("id") == view) {
          each.erase("updated");
        }
      }
    }
    // A view whose component went is still renamed or moved; only a source given is checked.
    if (method == "drawingView.add" || params.contains("source") || params.contains("assembly")) {
      // A view made from a delayed one is checked against what that one keeps, even when its part is closed.
      resolve(next, view);
    }
    // A flat pattern view follows its feature by id, found by name when made, given another name or another source:
    // numbers shift when a pattern before it is suppressed or moved.
    if (model::drawing::viewOf(next, view).contains("flatPattern") &&
        (method == "drawingView.add" || params.contains("source") || params.contains("flatPattern"))) {
      Json& bound = *std::find_if(next["views"].begin(), next["views"].end(), [&](const Json& one) { return one.at("id") == view; });
      if (params.contains("source")) {
        bound.erase("flatPatternFeature");
      }
      const std::uint32_t feature = flatPatternOf(target, parts, bound, model::drawing::frameOf(next, view).source).id;
      bound["flatPatternFeature"] = feature;
    }
    // A section that would show nothing is refused when it is made or its line changes; one that comes
    // to show nothing after a change of the part stays, and draws nothing.
    if (model::drawing::viewOf(next, view).at("type") == "section" && (method == "drawingView.add" || params.contains("line") || params.contains("reversed"))) {
      const model::drawing::Frame frame = model::drawing::frameOf(next, view);
      const Shown shown = shownOf(next, view, frame);
      drawingNow = &next;
      bool hit = false;
      try {
        const Json& section = fullScale(view, frame, shown, hit);
        drawingNow = &current;
        if (section.value("empty", false)) {
          throw std::invalid_argument("the section takes away all the view shows: reverse its cut direction or move its line");
        }
        if (section.at("regions").empty()) {
          throw std::invalid_argument("the section line crosses no material: move it across the part");
        }
      } catch (...) {
        drawingNow = &current;
        throw;
      }
    }
    Json& made = *std::find_if(next["views"].begin(), next["views"].end(), [&](const Json& one) { return one.at("id") == view; });
    if (made.contains("breakOuts") && (method == "drawingView.add" || params.contains("breakOuts"))) {
      // Where each depth point is now, kept for when its edge is lost.
      const model::drawing::Frame frame = model::drawing::frameOf(next, view);
      const Shown shown = shownOf(next, view, frame);
      const Json before = method == "drawingView.update" ? model::drawing::viewOf(current, view).value("breakOuts", Json::array()) : Json::array();
      drawingNow = &next;
      bool hit = false;
      try {
        for (std::size_t k = 0; k < made["breakOuts"].size(); ++k) {
          Json& breakOut = made["breakOuts"][k];
          breakOut.erase("at");
          if (const std::optional<double> found = depthFor(view, breakOut, shown, frame.axes)) {
            breakOut["at"] = *found;
            continue;
          }
          // A depth edge lost since keeps where it was last found; only a new or changed depth must be found.
          if (k >= before.size() || before[k].at("depth") != breakOut.at("depth") || !before[k].contains("at")) {
            throw std::invalid_argument("the depth point of a break-out section is not an edge of the part: pick an arc centre or an edge end");
          }
          breakOut["at"] = before[k].at("at");
        }
        fullScale(view, frame, shown, hit);
        drawingNow = &current;
        const auto left = sectionBodies_.find({id, view});
        if (left == sectionBodies_.end() || !cutSomething(left->second.first, shown.bodies.size())) {
          throw std::invalid_argument("the break-out section takes away no material: move its boundary over the part or its depth point into it");
        }
      } catch (...) {
        drawingNow = &current;
        throw;
      }
    }
    // Monge3D keeps the breaks of a view: a change of what it shows or of its scale that would leave one invalid is refused.
    if (made.contains("breaks") && (params.contains("breaks") || params.contains("scale") || params.contains("orientation") || params.contains("source"))) {
      checkBreaks(next, view, params.contains("breaks") ? "" : "the change would leave a view break of " + made.at("name").get<std::string>() + " invalid: ");
    }
    change(std::move(next));
    return method == "drawingView.add" ? Json{{"id", view}} : Json::object();
  }
  if (method == "drawingView.remove") {
    const std::uint32_t view = idParam(params, "id");
    change(model::drawing::removeView(current, view));
    prune();
    return Json::object();
  }
  if (method == "drawingView.copy") {
    const std::uint32_t source = idParam(params, "id");
    Json rest = params;
    rest.erase("doc");
    rest.erase("id");
    std::uint32_t view = 0;
    Json next = model::drawing::copyView(current, source, rest, view);
    // A delayed copy keeps what the original keeps, under a stamp of its own.
    if (model::drawing::viewOf(current, source).contains("updated")) {
      Json& made = next["views"].back();
      const Resolved kept = resolve(current, source);
      made["updated"] = stamp();
      if (!kept.lost) {
        snapshot(made, kept.shown);
      }
    }
    change(std::move(next));
    return Json{{"id", view}};
  }
  // What the assembly settings of a view choose from: the components under its source, the explosions
  // and arrangements of the part it shows, and what the view does with each now.
  if (method == "drawingView.components") {
    const std::uint32_t view = idParam(params, "id");
    const Json& stored = *ownerOf(current, view);
    const Json source = model::drawing::frameOf(current, view).source;
    const Json& settings = settingsOf(stored);
    // The arrangement chosen decides which components are there; the explosion only moves them.
    Json arranged = Json::object();
    if (settings.contains("arrangement")) {
      arranged["arrangement"] = settings["arrangement"];
    }
    const std::vector<assembly::Occurrence> occurrences = occurrencesFor(target, parts, source, arranged);
    const Json byDefault = nonSectionedByDefault(occurrences, source);
    const Json whole = nonSectionedOf(occurrences, source, settings);
    const Json hidden = settings.value("hidden", Json::array());
    Json components = Json::array();
    const assembly::Occurrence* top = nullptr;
    for (const assembly::Occurrence& occurrence : occurrences) {
      if (Json(occurrence.path) == source) {
        top = &occurrence;
      }
      if (occurrence.path.size() <= source.size() || !under(occurrence.path, source)) {
        continue;
      }
      const Json component = componentOf(occurrences, occurrence);
      components.push_back({{"path", occurrence.path},
                            {"name", component.is_object() ? component.value("name", occurrence.part) : occurrence.part},
                            {"depth", occurrence.path.size() - source.size()},
                            {"nonSectionedByDefault", std::find(byDefault.begin(), byDefault.end(), Json(occurrence.path)) != byDefault.end()},
                            {"nonSectioned", underAny(occurrence.path, whole)},
                            {"hidden", underAny(occurrence.path, hidden)}});
    }
    Json explosions = Json::array();
    Json arrangements = Json::array();
    if (top != nullptr && top->document != nullptr && top->document->assembly().is_object() &&
        !top->document->assembly().value("components", Json::array()).empty()) {
      for (const Json& explosion : top->document->assembly().value("explosions", Json::array())) {
        explosions.push_back({{"id", explosion.at("id")}, {"name", explosion.value("name", "")}});
      }
      // Arrangements belong to a component of the drawing, whose Used Arrangement a view overrides.
      if (source.size() == 1) {
        for (const Json& arrangement : assembly::arrangementsOf(top->document->assembly())) {
          arrangements.push_back({{"id", arrangement.at("id")}, {"name", arrangement.at("name")}, {"default", arrangement.at("default")}});
        }
      }
    }
    return Json{{"components", std::move(components)},
                {"explosions", std::move(explosions)},
                {"arrangements", std::move(arrangements)},
                {"explosion", settings.value("explosion", Json())},
                {"arrangement", settings.value("arrangement", Json())}};
  }
  if (method == "drawingView.curves") {
    const std::uint32_t view = idParam(params, "id");
    const model::drawing::Frame frame = model::drawing::frameOf(current, view);
    const Shown shown = shownOf(current, view, frame);
    bool hit = false;
    const Json& whole = fullScale(view, frame, shown, hit);
    Json laid = model::drawing::onSheet(model::drawing::breakProjection(whole, frame), frame);
    const Json described = model::drawing::describe(current);
    for (const Json& sheet : described.at("sheets")) {
      if (sheet.at("id") != frame.sheet) {
        continue;
      }
      const model::drawing::ViewBounds boundsOf = [&](std::uint32_t other) -> std::optional<std::array<std::array<double, 2>, 2>> {
        try {
          const model::drawing::Frame placed = model::drawing::frameOf(current, other);
          bool cached = false;
          const Json bounds = model::drawing::onSheet(model::drawing::breakProjection(fullScale(other, placed, shownOf(current, other, placed), cached), placed), placed).at("bounds");
          return std::array<std::array<double, 2>, 2>{bounds.at("min").get<std::array<double, 2>>(), bounds.at("max").get<std::array<double, 2>>()};
        } catch (const kernel::GeometryFault&) {
          throw;
        } catch (const std::exception&) {
          // A view that cannot be laid out gives its reference from its frame.
          return std::nullopt;
        }
      };
      laid["items"] = model::drawing::viewItems(current, view, laid, sheet.at("width").get<double>(), sheet.at("height").get<double>(), boundsOf);
      if (laid.contains("flatPattern")) {
        // The curves of the flat pattern in the line types of their kinds, its bend labels on the centre lines, and
        // its Bend Table beside the view; nothing of a body.
        const auto weights = model::drawing::display::weightsOf(sheet.at("width").get<double>(), sheet.at("height").get<double>());
        const Json& stored = model::drawing::viewOf(current, view);
        const Json pattern = laid.at("flatPattern");
        model::drawing::display::List list;
        list.items = model::drawing::flatPatternItems(pattern, model::drawing::flatPatternKinds(), frame.origin, frame.scale, weights[0], weights[1], true);
        if (stored.value("bendTable", false)) {
          const auto& top = laid.at("bounds").at("max");
          const std::vector<model::drawing::display::Item> table =
              model::drawing::bendTableItems(pattern, {top.at(0).get<double>() + 10.0, top.at(1).get<double>()}, weights[0], weights[1]);
          list.items.insert(list.items.end(), table.begin(), table.end());
        }
        const Json drawn = model::drawing::display::toJson(list).at("items");
        laid["items"].insert(laid["items"].end(), drawn.begin(), drawn.end());
        laid["pmi"] = Json::array();
        laid["bends"] = pattern.at("bends");
        laid.erase("flatPattern");
        laid["view"] = view;
        laid["fromCache"] = hit;
        return laid;
      }
      // The threads, ISO 6410.
      if (!laid.value("empty", false)) {
        const auto weights = model::drawing::display::weightsOf(sheet.at("width").get<double>(), sheet.at("height").get<double>());
        const Json& stored = model::drawing::viewOf(current, view);
        const Json* detail = stored.at("type") == "detail" ? &stored : nullptr;
        const std::uint32_t cut = model::drawing::cutBehind(current, view);
        const auto walls = wallCut(cut);
        const auto seenCut = [&](const std::string& wall, const std::array<double, 3>& at) { return walls(wall) && (cut == 0 || model::drawing::onCutSide(current, cut, at)); };
        const Analysed analysed = analysedFor(cut, shown);
        const Json threads = model::drawing::threadItems(analysed.analysis, frame.axes, frame, detail, seenCut, frame.options.hidden, weights[0], weights[1]);
        laid["items"].insert(laid["items"].end(), threads.begin(), threads.end());
        laid["pmi"] = inheritedPmi(target, parts, stored, frame, weights[1]);
        // The visible whole circles a Hole and Thread Callout takes, marked `hole`: a click inside one picks its hole,
        // and no other circle (a flange, a boss, a hole seen aslant or one the callout refuses) is offered.
        std::span<const model::Body> seen;
        std::span<const Json> seenOccurrences;
        if (cut != 0) {
          if (const auto left = sectionBodies_.find({id, cut}); left != sectionBodies_.end()) {
            seen = left->second.first;
            seenOccurrences = left->second.second;
          }
        }
        const Shown& on = analysed.legs ? *analysed.legs : shown;
        model::drawing::HoleCurves holeCurves(analysed.analysis, on.bodies, on.occurrences, seen, seenOccurrences, frame.axes);
        // The lines of a hole seen across its axis (its walls cut lengthwise, its outline, its rims edge on) carry
        // the number of their hole in the view, so that a click between two walls of the same hole picks it.
        std::vector<Json> numbered;
        const auto numberOf = [&](const Json& hole) {
          const Json key = {hole.at("occurrence"), hole.at("body"), hole.at("faces")};
          const auto found = std::find(numbered.begin(), numbered.end(), key);
          if (found != numbered.end()) {
            return static_cast<int>(found - numbered.begin()) + 1;
          }
          numbered.push_back(key);
          return static_cast<int>(numbered.size());
        };
        for (const char* category : {"visibleSharp", "visibleSmooth", "visibleSilhouette", "hiddenSharp", "hiddenSmooth", "hiddenSilhouette"}) {
          if (holeCurves.empty() || !laid.contains("curves") || !laid["curves"].contains(category)) {
            continue;
          }
          const bool visible = std::string_view(category).starts_with("visible");
          for (Json& curve : laid["curves"][category]) {
            if (!curve.contains("source")) {
              continue;
            }
            const std::string type = curve.value("type", "");
            const bool wholeCircle = type == "circle" && std::abs(curve.value("endAngle", 0.0) - curve.value("startAngle", 0.0)) >= 359.999;
            if (!(wholeCircle && visible) && type != "line") {
              continue;
            }
            const Json hole = holeCurves.at(curve["source"]);
            if (hole.is_null()) {
              continue;
            }
            if (wholeCircle && hole.value("axis", "") == "along") {
              curve["hole"] = true;
            } else if (type == "line" && hole.value("axis", "") == "across") {
              curve["hole"] = numberOf(hole);
            }
          }
        }
      }
    }
    if (laid.contains("regions")) {
      // The true areas of the faces of the cut, before the breaks take part of them away.
      laid["regions"] = model::drawing::regionAreas(whole);
    }
    laid.erase("clip");
    if (frame.shaded && !laid.value("empty", false)) {
      const Json& stored = model::drawing::viewOf(current, view);
      const bool detail = stored.at("type") == "detail";
      Json breaks = Json::array();
      for (const model::drawing::Break& one : frame.breaks) {
        breaks.push_back({one.axis, one.from, one.to, one.gap, one.freehand});
      }
      // What the polygons on the sheet follow from: the projection (its geometry, and the boundary of a
      // detail view), the tolerance, and where the view lies and is broken.
      const std::string key = Json{drawingViews_[{id, view}].first, frame.shadingTolerance, frame.scale, frame.origin, breaks, laid.at("bounds")}.dump();
      ShadingCache& cache = shadings_[{id, view}];
      if (cache.key != key) {
        cache = {key, Json::object(), ++shadingStamps_};
        try {
          std::vector<const model::Body*> bodies;
          // What the view draws its edges of: what a cut leaves, or for a detail view what its parent shows.
          const auto left = sectionBodies_.find({id, detail ? stored.at("parent").get<std::uint32_t>() : view});
          if (left != sectionBodies_.end()) {
            for (const model::Body& body : left->second.first) {
              bodies.push_back(&body);
            }
          } else {
            for (const model::Body& body : shown.bodies) {
              bodies.push_back(&body);
            }
          }
          model::drawing::Shading shaded = model::drawing::shadeView(
              bodies, frame.axes, frame.shadingTolerance, frame.scale,
              detail ? std::optional(model::drawing::detailBox(stored)) : std::nullopt);
          const Json polygons = detail ? model::drawing::clipShadingTo(shaded.polygons, stored) : std::move(shaded.polygons);
          cache.laid = {{"polygons", model::drawing::layShading(polygons, frame, laid["bounds"]["min"].get<std::array<double, 2>>(),
                                                                laid["bounds"]["max"].get<std::array<double, 2>>())},
                        {"tolerance", shaded.tolerance}};
        } catch (const kernel::GeometryFault&) {
          throw;
        } catch (const std::exception& failure) {
          // The view keeps its lines.
          cache.laid = {{"failed", failure.what()}};
        }
      }
      if (cache.laid.contains("failed")) {
        laid["shadingFailed"] = cache.laid["failed"];
      } else {
        laid["shadingStamp"] = cache.stamp;
        if (params.value("shadingKnown", std::uint64_t{0}) == cache.stamp) {
          laid["shadingUnchanged"] = true;
        } else {
          laid["shading"] = cache.laid["polygons"];
        }
        if (cache.laid["tolerance"] != frame.shadingTolerance) {
          laid["shadingTolerance"] = cache.laid["tolerance"];
        }
      }
      if (!frame.wireColor.empty()) {
        laid["wireColor"] = frame.wireColor;
        for (Json& item : laid.contains("items") ? laid["items"] : Json::array()) {
          if (item.value("layer", "") == "VISIBLE" && item.value("kind", "") != "text" && !item.contains("dash") && !item.contains("color")) {
            item["color"] = frame.wireColor;
          }
        }
      }
    }
    laid["view"] = view;
    laid["fromCache"] = hit;
    return laid;
  }
  if (method.starts_with("drawingDimension.") || method.starts_with("drawingAnnotation.") || method.starts_with("drawingSketch.") ||
      method == "drawing.removeRetained" || method == "drawing.defineTitleBlock" || method == "drawing.placeTitleBlock") {
    std::map<std::uint32_t, Shown> shownIn;
    const model::drawing::Resolver resolve = [&](std::uint32_t view, Json& reference) {
      const model::drawing::Frame frame = model::drawing::frameOf(current, view);
      auto found = shownIn.find(view);
      if (found == shownIn.end()) {
        found = shownIn.emplace(view, shownOf(current, view, frame)).first;
      }
      const Json& source = reference.at("source");
      if (source.contains("silhouette")) {
        bool hit = false;
        return silhouetteIn(fullScale(view, frame, found->second, hit), reference, frame.axes);
      }
      // On a section, or a detail of one, an edge is that of what the cut leaves: its ends where the cut is.
      std::uint32_t cut = model::drawing::cutBehind(current, view);
      cut = cut != 0 ? cut : model::drawing::breakOutBehind(current, view);
      if (cut != 0) {
        bool hit = false;
        fullScale(cut, model::drawing::frameOf(current, cut), found->second, hit);
        const auto& left = sectionBodies_.at({id, cut});
        return edgeIn(left.first, left.second, source, reference.value("point", ""), frame.axes);
      }
      return edgeIn(found->second.bodies, found->second.occurrences, source, reference.value("point", ""), frame.axes);
    };
    // Holes are recognised on the bodies the view shows whole; a curve of a section is found on what the cut leaves.
    const auto shownFor = [&](std::uint32_t view) -> const Shown& {
      auto found = shownIn.find(view);
      if (found == shownIn.end()) {
        found = shownIn.emplace(view, shownOf(current, view, model::drawing::frameOf(current, view))).first;
      }
      return found->second;
    };
    model::drawing::HoleFinder holes{
        [&](std::uint32_t view, const Json& reference) {
          const model::drawing::Frame frame = model::drawing::frameOf(current, view);
          const Shown& shown = shownFor(view);
          std::span<const model::Body> seen;
          std::span<const Json> seenOccurrences;
          const std::uint32_t cut = model::drawing::cutBehind(current, view);
          if (cut != 0) {
            bool hit = false;
            fullScale(cut, model::drawing::frameOf(current, cut), shown, hit);
            const auto& left = sectionBodies_.at({id, cut});
            seen = left.first;
            seenOccurrences = left.second;
          }
          const Analysed found = analysedFor(cut, shown);
          const Shown& on = found.legs ? *found.legs : shown;
          return model::drawing::holeAt(found.analysis, on.bodies, on.occurrences, seen, seenOccurrences, reference.at("source"), frame.axes);
        },
        [&](std::uint32_t view) {
          const model::drawing::Frame frame = model::drawing::frameOf(current, view);
          const Shown& shown = shownFor(view);
          const Json& stored = model::drawing::viewOf(current, view);
          const Json circle = stored.at("type") == "detail" ? model::drawing::detailBoundary(stored) : Json();
          // A section lists what its cut leaves.
          if (const std::uint32_t cut = model::drawing::cutBehind(current, view); cut != 0) {
            bool hit = false;
            fullScale(cut, model::drawing::frameOf(current, cut), shown, hit);
            const auto& left = sectionBodies_.at({id, cut});
            const std::string key = shownKey(shown) + "|cut|" + drawingViews_[{id, cut}].first;
            return model::drawing::holesAlong(analysisOf(key, left.first, left.second), frame.axes, circle);
          }
          return model::drawing::holesAlong(analysisOf(shownKey(shown), shown.bodies, shown.occurrences), frame.axes, circle);
        },
        &holeMemory_[target.identity()], true, {}};
    // On a section the face is looked up in what the cut leaves, else, for a silhouette of the whole, in what the view shows.
    holes.axis = [&](std::uint32_t view, const Json& source) {
      const model::drawing::Frame frame = model::drawing::frameOf(current, view);
      const Shown& shown = shownFor(view);
      std::uint32_t cut = model::drawing::cutBehind(current, view);
      cut = cut != 0 ? cut : model::drawing::breakOutBehind(current, view);
      if (cut != 0) {
        bool hit = false;
        fullScale(cut, model::drawing::frameOf(current, cut), shown, hit);
        const auto& left = sectionBodies_.at({id, cut});
        try {
          return axisIn(left.first, left.second, source, frame.axes);
        } catch (const std::invalid_argument&) {
          if (!source.contains("silhouette")) {
            throw;
          }
        }
      }
      return axisIn(shown.bodies, shown.occurrences, source, frame.axes);
    };
    // The assembly under the master, walked once a request, and the rows of the parts list once a scope.
    model::drawing::Structure structure;
    structure.walk = [&]() { return model::drawing::structureOf(target, parts); };
    model::drawing::ViewCurves viewCurves{[&](std::uint32_t view) {
      Json laid = callDrawing("drawingView.curves", {{"doc", id}, {"id", view}}).value_or(Json::object());
      if (laid.contains("curves")) {
        laid["curves"]["sketch"] = model::drawing::sketchCurvesOf(current, view, resolve);
      }
      return laid;
    }};
    viewCurves.memory = &hatchMemory_[target.identity()];
    // What the references in the texts of notes read: the title block and sheet as the frame shows them,
    // and the expressions of the master part, each gathered once a request.
    std::map<std::uint32_t, Json> sheetsRead;
    const auto sheetRead = [&](std::uint32_t sheet) -> const Json& {
      auto found = sheetsRead.find(sheet);
      if (found == sheetsRead.end()) {
        found = sheetsRead.emplace(sheet, sheetInput(id, sheet)).first;
      }
      return found->second;
    };
    std::optional<std::vector<std::pair<std::string, model::drawing::ExpressionValue>>> masterExpressions;
    const auto expressionsRead = [&]() -> const std::vector<std::pair<std::string, model::drawing::ExpressionValue>>& {
      if (!masterExpressions) {
        masterExpressions.emplace();
        const Json& tree = target.assembly();
        const std::string master = tree.is_object() && !tree.value("components", Json::array()).empty() ? tree["components"][0].value("part", "") : "";
        for (const auto& [open, part] : documents_) {
          if (master.empty() || part.identity() != master) {
            continue;
          }
          // The table evaluated once; an expression with no value now is left out, and reads as unknown.
          const model::Expressions values = part.expressionValues();
          for (const model::Expression& expression : part.expressions()) {
            if (values.errorOf(expression.name).empty()) {
              masterExpressions->push_back({expression.name, {values.valueOf(expression.name), expression.formula, values.lengthOf(expression.name)}});
            }
          }
        }
      }
      return *masterExpressions;
    };
    model::drawing::TextReferences references;
    references.attribute = [&](std::uint32_t sheet, const std::string& title) { return model::drawing::sheetAttribute(sheetRead(sheet), title); };
    references.expression = [&](const std::string& name) -> std::optional<model::drawing::ExpressionValue> {
      for (const auto& [known, value] : expressionsRead()) {
        if (known == name) {
          return value;
        }
      }
      return std::nullopt;
    };
    if (method == "drawingAnnotation.references") {
      for (const auto& [key, value] : params.items()) {
        if (key != "doc" && key != "sheet") {
          throw std::invalid_argument("drawingAnnotation.references has no " + key);
        }
      }
      return model::drawing::referenceList(sheetRead(idParam(params, "sheet")), expressionsRead());
    }
    if (method == "drawingDimension.add") {
      std::uint32_t dimension = 0;
      change(model::drawing::addDimension(current, params, resolve, dimension));
      return Json{{"id", dimension}};
    }
    if (method == "drawingDimension.update") {
      change(model::drawing::updateDimension(current, params, resolve, dimensionMemory_[target.identity()]));
      return Json::object();
    }
    if (method == "drawingDimension.reassociate") {
      change(model::drawing::reassociateDimension(current, params, resolve));
      return Json::object();
    }
    if (method == "drawingDimension.remove") {
      for (const auto& [key, value] : params.items()) {
        if (key != "doc" && key != "id") {
          throw std::invalid_argument("drawingDimension.remove has no " + key);
        }
      }
      change(model::drawing::removeDimension(current, idParam(params, "id")));
      return Json::object();
    }
    if (method == "drawingDimension.infer") {
      return model::drawing::inferDimension(current, params, resolve);
    }
    if (method == "drawingDimension.list") {
      return model::drawing::layDimensions(current, params, resolve, dimensionMemory_[target.identity()]);
    }
    if (method == "drawingSketch.set") {
      Json outcome;
      change(model::drawing::setSketch(current, params, resolve, outcome));
      return outcome;
    }
    if (method == "drawingSketch.list") {
      for (const auto& [key, value] : params.items()) {
        if (key != "doc" && key != "sheet") {
          throw std::invalid_argument("drawingSketch.list has no " + key);
        }
      }
      return model::drawing::laySketches(current, params, resolve);
    }
    // At each move of a drag: what `update` with this position would lay out, stored nowhere and remembering nothing.
    if (method == "drawingDimension.previewMove") {
      for (const auto& [key, value] : params.items()) {
        if (key != "doc" && key != "id" && key != "position" && key != "member") {
          throw std::invalid_argument("drawingDimension.previewMove has no " + key);
        }
      }
      auto memory = dimensionMemory_[target.identity()];
      Json moved = model::drawing::updateDimension(current, params, resolve, memory);
      const Json& dimension = params.at("id");
      Json kept = Json::array();
      for (const Json& one : moved.at("dimensions")) {
        if (one.at("id") == dimension) {
          kept.push_back(one);
        }
      }
      moved["dimensions"] = kept;
      Json laid = model::drawing::layDimensions(moved, Json::object(), resolve, memory);
      Json attached = Json::array();
      for (const Json& one : moved.value("annotations", Json::array())) {
        if (one.contains("attach") && one["attach"].value("dimension", Json()) == dimension) {
          attached.push_back(one);
        }
      }
      moved["annotations"] = attached;
      model::drawing::HoleFinder looking = holes;
      looking.remember = false;
      laid["annotations"] = model::drawing::layAnnotations(moved, Json::object(), resolve, laid.at("dimensions"), &looking, &structure, nullptr, &references).at("annotations");
      return laid;
    }
    // A frame attached to a dimension follows it as laid out now.
    const auto laidDimensions = [&](const Json& asked) {
      const Json sheet = asked.contains("sheet") ? Json{{"sheet", asked["sheet"]}} : Json::object();
      return model::drawing::layDimensions(current, sheet, resolve, dimensionMemory_[target.identity()]).at("dimensions");
    };
    if (method == "drawingAnnotation.automatic") {
      Json next = automaticCenterlines(current, params, resolve, holes, [&](std::uint32_t view) -> const Json& {
        bool hit = false;
        return fullScale(view, model::drawing::frameOf(current, view), shownFor(view), hit);
      });
      Json made = next.value("made", Json::array());
      next.erase("made");
      if (!made.empty()) {
        change(std::move(next));
      }
      return Json{{"annotations", made}};
    }
    if (method == "drawingAnnotation.add") {
      std::uint32_t annotation = 0;
      change(model::drawing::addAnnotation(current, params, resolve, annotation, &holes, &structure, &viewCurves));
      return Json{{"id", annotation}};
    }
    if (method == "drawing.defineTitleBlock") {
      for (const auto& [key, value] : params.items()) {
        if (key != "doc" && key != "id" && key != "name") {
          throw std::invalid_argument("drawing.defineTitleBlock has no " + key);
        }
      }
      Json note;
      for (const Json& one : current.value("annotations", Json::array())) {
        if (one.at("id") == params.value("id", Json())) {
          note = one;
        }
      }
      if (note.is_null()) {
        throw std::invalid_argument("the drawing has no annotation " + params.value("id", Json()).dump());
      }
      change(model::drawing::definedTemplate(current, note, params.value("name", "")));
      return Json::object();
    }
    if (method == "drawing.placeTitleBlock") {
      for (const auto& [key, value] : params.items()) {
        if (key != "doc" && key != "sheet" && key != "name") {
          throw std::invalid_argument("drawing.placeTitleBlock has no " + key);
        }
      }
      const std::uint32_t sheet = idParam(params, "sheet");
      // The block of the standard goes in the same step: two title blocks on one sheet would disagree.
      Json drawing = model::drawing::updateSheet(current, {{"id", sheet}, {"borders", {{"titleBlock", false}}}});
      std::uint32_t annotation = 0;
      drawing = model::drawing::addAnnotation(std::move(drawing), model::drawing::templateNote(current, params.value("name", ""), sheet), resolve, annotation,
                                              &holes, &structure, &viewCurves);
      change(std::move(drawing));
      return Json{{"id", annotation}};
    }
    if (method == "drawingAnnotation.update") {
      change(model::drawing::updateAnnotation(current, params, resolve, &holes, &structure, &viewCurves));
      return Json::object();
    }
    if (method == "drawingAnnotation.reassociate") {
      change(model::drawing::reassociateAnnotation(current, params, resolve, &holes, &structure, &viewCurves));
      return Json::object();
    }
    if (method == "drawing.removeRetained") {
      for (const auto& [key, value] : params.items()) {
        if (key != "doc" && key != "sheet") {
          throw std::invalid_argument("drawing.removeRetained has no " + key);
        }
      }
      Json scope = Json::object();
      if (params.contains("sheet")) {
        model::drawing::holes::sheetOf(current, idParam(params, "sheet"));
        scope["sheet"] = params["sheet"];
      }
      // Each sheet is laid out as the list lays it out, so that what goes is what is drawn retained.
      const Json dimensionsLaid = laidDimensions(scope);
      const Json annotationsLaid =
          model::drawing::layAnnotations(current, scope, resolve, dimensionsLaid, &holes, &structure, &viewCurves, &references).at("annotations");
      std::set<std::uint32_t> dimensionIds;
      std::set<std::uint32_t> annotationIds;
      for (const Json& laid : dimensionsLaid) {
        if (laid.value("state", "upToDate") == "retained") {
          dimensionIds.insert(laid.at("id").get<std::uint32_t>());
        }
      }
      for (const Json& laid : annotationsLaid) {
        if (laid.value("state", "upToDate") == "retained") {
          annotationIds.insert(laid.at("id").get<std::uint32_t>());
        }
      }
      // All in one step of undo; a frame attached to a dimension that goes goes with it.
      Json next = current;
      for (const std::uint32_t one : dimensionIds) {
        next = model::drawing::removeDimension(std::move(next), one);
      }
      Json removedAnnotations = Json::array();
      for (const std::uint32_t one : annotationIds) {
        const bool still = next.contains("annotations") &&
                           std::any_of(next["annotations"].begin(), next["annotations"].end(), [&](const Json& each) { return each.at("id") == one; });
        if (still) {
          next = model::drawing::removeAnnotation(std::move(next), one);
        }
        removedAnnotations.push_back(one);
      }
      if (!dimensionIds.empty() || !annotationIds.empty()) {
        change(std::move(next));
      }
      return Json{{"dimensions", Json(dimensionIds)}, {"annotations", removedAnnotations}};
    }
    if (method == "drawingAnnotation.remove") {
      for (const auto& [key, value] : params.items()) {
        if (key != "doc" && key != "id") {
          throw std::invalid_argument("drawingAnnotation.remove has no " + key);
        }
      }
      change(model::drawing::removeAnnotation(current, idParam(params, "id")));
      return Json::object();
    }
    if (method == "drawingAnnotation.autoBalloon") {
      for (const auto& [key, value] : params.items()) {
        if (key != "doc" && key != "view") {
          throw std::invalid_argument("drawingAnnotation.autoBalloon has no " + key);
        }
      }
      const std::uint32_t view = idParam(params, "view");
      model::drawing::viewOf(current, view);
      const Json curves = callDrawing("drawingView.curves", {{"doc", id}, {"id", view}}).value_or(Json::object());
      // Every balloon in one step of undo, or none.
      Json next = current;
      Json ids = Json::array();
      const Json laid = model::drawing::layAnnotations(current, {{"sheet", model::drawing::frameOf(current, view).sheet}}, resolve, laidDimensions(params), &holes, &structure, &viewCurves,
                                                          &references)
                            .at("annotations");
      for (const Json& request : model::drawing::autoBalloons(current, view, curves, laid, &structure)) {
        std::uint32_t annotation = 0;
        next = model::drawing::addAnnotation(std::move(next), request, resolve, annotation, &holes, &structure, &viewCurves);
        ids.push_back(annotation);
      }
      change(std::move(next));
      return Json{{"ids", ids}};
    }
    if (method == "drawingAnnotation.preview") {
      // At each move of the cursor: only the dimension a frame is attached to is laid out.
      Json attached = Json::array();
      const Json* dimension = nullptr;
      if (params.contains("attach") && params["attach"].is_object() && params["attach"].contains("dimension") && current.contains("dimensions")) {
        for (const Json& one : current["dimensions"]) {
          dimension = one.at("id") == params["attach"]["dimension"] ? &one : dimension;
        }
      }
      if (dimension != nullptr) {
        Json only = current;
        only["dimensions"] = Json::array({*dimension});
        attached = model::drawing::layDimensions(only, Json::object(), resolve, dimensionMemory_[target.identity()]).at("dimensions");
      }
      model::drawing::HoleFinder looking = holes;
      looking.remember = false;
      viewCurves.remember = false;
      // A hatch leaves the texts of the dimensions of its sheet unhatched, as the list does.
      if (params.contains("kind") && params["kind"].is_string() && model::drawing::hatchKind(params["kind"].get<std::string>())) {
        attached = laidDimensions(Json::object());
      }
      return model::drawing::previewAnnotation(current, params, resolve, attached, &looking, &structure, &viewCurves, &references);
    }
    if (method == "drawingAnnotation.previewMove") {
      for (const auto& [key, value] : params.items()) {
        if (key != "doc" && key != "id" && key != "origin") {
          throw std::invalid_argument("drawingAnnotation.previewMove has no " + key);
        }
      }
      model::drawing::HoleFinder looking = holes;
      looking.remember = false;
      viewCurves.remember = false;
      const Json moved = model::drawing::updateAnnotation(current, params, resolve, &looking, &structure, &viewCurves);
      return model::drawing::layAnnotation(moved, idParam(params, "id"), resolve, Json::array(), &looking, &structure, &viewCurves, &references);
    }
    if (method == "drawingAnnotation.list") {
      // What removed annotations, or those of a removed view, showed is forgotten.
      model::drawing::forgetHoleMemory(current, holeMemory_[target.identity()]);
      return model::drawing::layAnnotations(current, params, resolve, laidDimensions(params), &holes, &structure, &viewCurves, &references);
    }
  }
  throw ProtocolError("unknown method " + method);
}

Json Session::sheetInput(std::uint32_t doc, std::uint32_t sheet) {
  const model::Document& target = document(doc);
  if (!target.drawing().is_object()) {
    throw std::invalid_argument("the document holds no drawing");
  }
  const Json described = model::drawing::describe(target.drawing());
  const Json& sheets = described.at("sheets");
  const auto found = std::find_if(sheets.begin(), sheets.end(), [&](const Json& one) { return one.at("id") == sheet; });
  if (found == sheets.end()) {
    throw std::invalid_argument("the drawing has no sheet " + std::to_string(sheet));
  }
  Json input = *found;
  input["index"] = std::distance(sheets.begin(), found) + 1;
  input["count"] = sheets.size();
  model::drawing::TitleContext context;
  context.documentName = target.name();
  // The title block names the master part as the interface does: by the name of its open document, else of its component.
  context.partName = target.name();
  const Json& tree = target.assembly();
  if (tree.is_object() && !tree.value("components", Json::array()).empty()) {
    const Json& master = tree["components"][0];
    const std::string partName = master.value("partName", "");
    context.partName = partName.empty() ? context.partName : partName;
    for (const auto& [id, open] : documents_) {
      if (open.identity() != master.value("part", "")) {
        continue;
      }
      context.partName = open.name().empty() ? context.partName : open.name();
      const Json& own = open.assembly();
      context.assembly = own.is_object() && !own.value("components", Json::array()).empty();
      // The material of the master when its bodies say one and the same.
      std::set<std::string> materials;
      bool ownDensity = false;
      for (const model::Body& body : open.bodies()) {
        materials.insert(body.material);
        ownDensity = ownDensity || body.density > 0.0;
      }
      if (materials.size() == 1) {
        context.material = *materials.begin();
        context.defaultSteel = context.material.empty() && !ownDensity;
      }
    }
    // Measured again only when the drawing or a part it shows has changed since.
    std::vector<std::uint64_t> seen{revisions_[doc]};
    for (const Json& component : tree["components"]) {
      for (const auto& [id, open] : documents_) {
        if (open.identity() == component.value("part", "")) {
          seen.push_back(revisions_[id]);
        }
      }
    }
    auto& cached = masses_[doc];
    if (cached.first != seen) {
      cached = {seen, std::nullopt};
      try {
        const Json measured = call("measure.body", {{"doc", doc}, {"assembly", true}});
        if (measured.value("mass", 0.0) > 0.0) {
          cached.second = measured["mass"].get<double>();
        }
      } catch (const kernel::GeometryFault&) {
        throw;
      } catch (const std::exception&) {
        // A master not loaded, or with no solid, has no mass to write.
        cached.second.reset();
      }
    }
    context.mass = cached.second;
  }
  const Json block = model::drawing::titleBlockOf(target.drawing(), input, context);
  Json values = Json::object();
  for (const Json& field : block["fields"]) {
    values[field["key"].get<std::string>()] = field["value"];
  }
  input["titleBlock"] = {{"language", block["language"]}, {"values", std::move(values)}};
  input["partName"] = context.partName;
  input["titleBlockFields"] = block;
  return input;
}

Json Session::exportInput(std::uint32_t doc, std::uint32_t sheet) {
  Json input = sheetInput(doc, sheet);
  const Json described = model::drawing::describe(document(doc).drawing());
  const auto drawingCall = [&](const std::string& method, const Json& params) {
    std::optional<Json> result = callDrawing(method, params);
    if (!result) {
      throw ProtocolError("unknown method " + method);
    }
    return std::move(*result);
  };
  input["views"] = Json::array();
  for (const Json& view : described.at("views")) {
    if (view.at("sheet") != sheet) {
      continue;
    }
    // A view whose occurrence is not loaded is left out, as the sheet on screen shows it: blank.
    try {
      input["views"].push_back(drawingCall("drawingView.curves", {{"doc", doc}, {"id", view.at("id")}}));
    } catch (const kernel::GeometryFault&) {
      throw;
    } catch (const std::exception&) {
      // A view that cannot be computed, as a cut that fails, is left out rather than the whole sheet.
      continue;
    }
  }
  const Json dimensions = drawingCall("drawingDimension.list", {{"doc", doc}, {"sheet", sheet}});
  input["dimensions"] = dimensions.at("dimensions");
  input["style"] = dimensions.at("style");
  input["annotations"] = drawingCall("drawingAnnotation.list", {{"doc", doc}, {"sheet", sheet}}).at("annotations");
  input["sketches"] = drawingCall("drawingSketch.list", {{"doc", doc}, {"sheet", sheet}}).at("sketches");
  return input;
}

std::string Session::exportDrawing(std::uint32_t doc, std::uint32_t sheet, std::uint32_t format) {
  if (format > static_cast<std::uint32_t>(model::drawing::ExportFormat::Dxf)) {
    throw ProtocolError("unknown drawing export format " + std::to_string(format) + ": 0 SVG, 1 PDF, 2 DXF");
  }
  if (sheet != 0) {
    return model::drawing::exportSheet(exportInput(doc, sheet), static_cast<model::drawing::ExportFormat>(format));
  }
  // Sheet 0: the whole drawing, which only a PDF holds, one page per sheet in the order of the drawing.
  if (format != static_cast<std::uint32_t>(model::drawing::ExportFormat::Pdf)) {
    throw std::invalid_argument("an SVG or DXF file holds one sheet: name the sheet to export");
  }
  const model::Document& target = document(doc);
  if (!target.drawing().is_object() || target.drawing().at("sheets").empty()) {
    throw std::invalid_argument("the document holds no sheet");
  }
  std::vector<Json> inputs;
  const Json described = model::drawing::describe(target.drawing());
  for (const Json& each : described.at("sheets")) {
    inputs.push_back(exportInput(doc, each.at("id").get<std::uint32_t>()));
  }
  return model::drawing::exportPdf(inputs);
}

namespace {

// The stamps of the last updates the delayed views of a drawing name.
void collectStamps(const Json& drawing, std::set<std::uint64_t>& named) {
  if (!drawing.is_object() || !drawing.contains("views") || !drawing["views"].is_array()) {
    return;
  }
  for (const Json& view : drawing["views"]) {
    if (view.contains("updated") && view["updated"].is_number_unsigned()) {
      named.insert(view["updated"].get<std::uint64_t>());
    }
  }
}

const Json& checkedField(const Json& object, const char* name, bool (Json::*kind)() const noexcept) {
  if (!object.is_object() || !object.contains(name) || !(object[name].*kind)()) {
    throw std::invalid_argument(std::string("no ") + name);
  }
  return object[name];
}

// `get<std::uint32_t>` would wrap a larger number round instead of refusing it.
std::uint32_t checkedId(const Json& object, const char* name) {
  const auto value = checkedField(object, name, &Json::is_number_unsigned).get<std::uint64_t>();
  if (value > std::numeric_limits<std::uint32_t>::max()) {
    throw std::invalid_argument(std::string("no ") + name);
  }
  return static_cast<std::uint32_t>(value);
}

}  // namespace

Json Session::keptViewsOf(const model::Document& document, bool withHistory) const {
  std::set<std::uint64_t> named;
  collectStamps(document.drawing(), named);
  if (withHistory) {
    document.visitHistory([&](const Json& step) { collectStamps(step.contains("drawing") ? step["drawing"] : step, named); });
  }
  // A body state frozen by several views, or by one view at several steps of undo, is written once. The
  // texts stay where `KeptView::texts` holds them; `written` points into them.
  Json solids = Json::array();
  std::map<std::string_view, std::size_t> written;
  Json views = Json::array();
  for (const auto& [key, kept] : frozenViews_) {
    const auto& [identity, view, stamp] = key;
    if (identity != document.identity() || !named.contains(stamp)) {
      continue;
    }
    if (kept.texts.size() != kept.bodies.size()) {
      try {
        std::vector<std::string> texts;
        texts.reserve(kept.bodies.size());
        for (const model::Body& body : kept.bodies) {
          texts.push_back(body.solid.toText());
        }
        kept.texts = std::move(texts);
      } catch (const kernel::GeometryFault&) {
        throw;
      } catch (const std::exception&) {
        continue;
      }
    }
    const std::vector<std::string>& texts = kept.texts;
    Json listed = Json::array();
    for (std::size_t k = 0; k < kept.bodies.size(); ++k) {
      const model::Body& body = kept.bodies[k];
      const auto [at, fresh] = written.try_emplace(texts[k], solids.size());
      if (fresh) {
        solids.push_back(texts[k]);
      }
      listed.push_back({{"name", body.name}, {"feature", body.feature}, {"solid", at->second}, {"threads", body.threads},
                        {"attributes", body.attributes}, {"drills", body.drills}});
    }
    views.push_back({{"view", view}, {"updated", stamp}, {"bodies", std::move(listed)}, {"occurrences", kept.occurrences}, {"parts", kept.key}});
  }
  if (views.empty()) {
    return {};
  }
  return {{"solids", std::move(solids)}, {"views", std::move(views)}};
}

std::string Session::savedContent(const model::Document& document, bool withHistory, std::vector<std::string>* pooled) const {
  Json kept = keptViewsOf(document, withHistory);
  if (kept.is_null()) {
    return document.save(pooled);
  }
  Json file = Json::parse(document.save(pooled));
  file["keptViews"] = std::move(kept);
  return file.dump(1);
}

std::uint64_t Session::raiseUpdateStamp(std::uint64_t above) {
  if (nextUpdateStamp_ == 0) {
    // Above any stamp an earlier session wrote, so that a file reopened never meets bodies kept for another drawing state.
    nextUpdateStamp_ = static_cast<std::uint64_t>(std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::system_clock::now().time_since_epoch()).count());
  }
  if (above != std::numeric_limits<std::uint64_t>::max()) {
    nextUpdateStamp_ = std::max(nextUpdateStamp_, above + 1);
  }
  return nextUpdateStamp_;
}

Json Session::adoptKeptViews(std::uint32_t id, const Json& file) {
  const model::Document& target = document(id);
  const std::string identity = target.identity();
  // A document a file replaces keeps nothing of what the session held for it.
  std::erase_if(frozenViews_, [&](const auto& entry) { return std::get<0>(entry.first) == identity; });
  // A stamp handed out later must name none the drawing or its steps name, kept bodies or not.
  std::set<std::uint64_t> named;
  collectStamps(target.drawing(), named);
  target.visitHistory([&](const Json& step) { collectStamps(step.contains("drawing") ? step["drawing"] : step, named); });
  if (!named.empty()) {
    raiseUpdateStamp(*named.rbegin());
  }
  Json problems = Json::array();
  if (!file.is_object() || !file.contains("keptViews")) {
    return problems;
  }
  const auto problem = [&](const Json& view) {
    const std::string which = view.is_number_unsigned() ? "view " + std::to_string(view.get<std::uint32_t>()) : "a view";
    problems.push_back({{"doc", id}, {"part", target.name()}, {"view", view}, {"type", "keptView"},
                        {"message", "the geometry " + which + " kept at its last update cannot be read: it shows the part as it is, out of date"}});
  };
  const Json& kept = file["keptViews"];
  if (!kept.is_object() || !kept.contains("solids") || !kept["solids"].is_array() || !kept.contains("views") || !kept["views"].is_array()) {
    problem(Json());
    return problems;
  }
  // Each solid read once, when a view first needs it; one that cannot be read fails every view that needs it.
  std::map<std::size_t, std::optional<kernel::Solid>> read;
  const auto solidAt = [&](const Json& index) -> const kernel::Solid& {
    if (!index.is_number_unsigned() || index.get<std::size_t>() >= kept["solids"].size()) {
      throw std::invalid_argument("no such solid");
    }
    const auto at = index.get<std::size_t>();
    auto found = read.find(at);
    if (found == read.end()) {
      std::optional<kernel::Solid> solid;
      try {
        if (kept["solids"][at].is_string()) {
          solid = kernel::Solid::fromText(kept["solids"][at].get<std::string>(), "", true);
        }
      } catch (const kernel::GeometryFault&) {
        throw;
      } catch (const std::exception&) {
        solid.reset();
      }
      found = read.emplace(at, std::move(solid)).first;
    }
    if (!found->second) {
      throw std::invalid_argument("unreadable solid");
    }
    return *found->second;
  };
  for (const Json& entry : kept["views"]) {
    const Json view = entry.is_object() ? entry.value("view", Json()) : Json();
    try {
      const Json& listed = checkedField(entry, "bodies", &Json::is_array);
      const Json& occurrences = checkedField(entry, "occurrences", &Json::is_array);
      Json parts = checkedField(entry, "parts", &Json::is_array);
      const auto viewId = checkedId(entry, "view");
      const auto stamp = checkedField(entry, "updated", &Json::is_number_unsigned).get<std::uint64_t>();
      if (occurrences.size() != listed.size()) {
        throw std::invalid_argument("one occurrence per body");
      }
      raiseUpdateStamp(stamp);
      std::vector<model::Body> bodies;
      std::vector<Json> seen;
      std::vector<std::string> texts;
      for (std::size_t k = 0; k < listed.size(); ++k) {
        const Json& body = listed[k];
        if (!occurrences[k].is_array()) {
          throw std::invalid_argument("no occurrence");
        }
        const Json index = body.value("solid", Json());
        bodies.push_back({checkedField(body, "name", &Json::is_string).get<std::string>(),
                          checkedId(body, "feature"),
                          solidAt(index).copy(), checkedField(body, "threads", &Json::is_array),
                          checkedField(body, "attributes", &Json::is_object), checkedField(body, "drills", &Json::is_array)});
        seen.push_back(occurrences[k]);
        texts.push_back(kept["solids"][index.get<std::size_t>()].get<std::string>());
      }
      // What the bodies follow from names revisions of the session that saved them, which this one counts
      // anew: a revision of the file's own keeps what is cached for the part as it is now (projections,
      // fingerprints, hole analyses) from ever being taken for what the kept bodies give.
      for (Json& part : parts) {
        checkedField(part, "path", &Json::is_array);
        checkedField(part, "part", &Json::is_string);
        checkedField(part, "placement", &Json::is_array);
        part["revision"] = "kept " + identity + " " + std::to_string(stamp);
      }
      frozenViews_[{identity, viewId, stamp}] = {std::move(bodies), std::move(seen), std::move(parts), std::move(texts)};
    } catch (const kernel::GeometryFault&) {
      throw;
    } catch (const std::exception&) {
      problem(view);
    }
  }
  return problems;
}

}  // namespace protocol
