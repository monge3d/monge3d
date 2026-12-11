// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "assembly_internal.hpp"

#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <list>
#include <optional>
#include <string_view>
#include <unordered_map>

#include "assembly_solver.hpp"
#include "model/visual_materials.hpp"
#include "mass.hpp"
#include "measure_between.hpp"
#include "replay.hpp"
#include "stage_timing.hpp"

namespace model::assembly {

namespace {

using mass::defaultDensity;
// Two bodies nearer than this, in the unit of the parts, touch.
constexpr double touching = 1e-6;
constexpr std::size_t maxDepth = 32;

// Hide and Show, and the display override, of components below the first level, stored in the assembly that
// shows them by path: whether shown, and the color, translucency, font and width it sets.
struct Overrides {
  std::map<std::vector<std::uint32_t>, bool> visible;
  std::map<std::vector<std::uint32_t>, Json> display;
};

Overrides overridesOf(const Json& assembly) {
  Overrides overrides;
  if (assembly.is_object()) {
    for (const Json& entry : assembly.value("occurrenceVisibility", Json::array())) {
      overrides.visible[entry.at("path").get<std::vector<std::uint32_t>>()] = entry.at("visible").get<bool>();
    }
    for (const Json& entry : assembly.value("occurrenceDisplay", Json::array())) {
      Json display = entry;
      display.erase("path");
      overrides.display[entry.at("path").get<std::vector<std::uint32_t>>()] = std::move(display);
    }
  }
  return overrides;
}

bool shownHere(const Overrides& overrides, const std::vector<std::uint32_t>& path, const Json& component) {
  const auto found = overrides.visible.find(path);
  return found != overrides.visible.end() ? found->second : component.value("visible", true);
}

Vec3 vecFrom(const Json& source, const char* what) {
  if (!source.is_array() || source.size() != 3 || !source[0].is_number() || !source[1].is_number() || !source[2].is_number()) {
    throw std::invalid_argument(std::string(what) + " is given by three numbers");
  }
  return {source[0].get<double>(), source[1].get<double>(), source[2].get<double>()};
}

int rankOfSet(const std::string& set) { return set == "empty" ? 0 : set == "model" ? 1 : 2; }

bool listed(const Json& list, std::uint32_t id) { return list.is_array() && std::find(list.begin(), list.end(), Json(id)) != list.end(); }

std::string pathText(const std::vector<std::uint32_t>& path) {
  std::string text;
  for (const std::uint32_t id : path) {
    text += (text.empty() ? "" : "/") + std::to_string(id);
  }
  return text.empty() ? "the assembly itself" : "component " + text;
}

void descend(const Json& assembly, const Parts& parts, const Occurrence& parent, std::vector<std::string>& stack,
             std::vector<Occurrence>& out, const Overrides& overrides) {
  if (!assembly.is_object() || stack.size() > maxDepth) {
    return;
  }
  if (!assembly.contains("components")) {
    return;
  }
  for (const Json& component : assembly["components"]) {
    if (component.value("suppressed", false) || !showsComponent(parent, component.at("id").get<std::uint32_t>())) {
      continue;
    }
    const auto identity = component.at("part").get<std::string>();
    const Document* document = parts.find(identity);
    // A part met again under itself cannot be shown: the tree would not end.
    if (document == nullptr || std::find(stack.begin(), stack.end(), identity) != stack.end()) {
      continue;
    }
    const std::string shown = parent.document != nullptr ? deformedPart(component, *parent.document, parts).first : identity;
    if (shown != identity) {
      document = parts.find(shown);
    }
    Occurrence occurrence;
    occurrence.path = parent.path;
    occurrence.path.push_back(component.at("id").get<std::uint32_t>());
    occurrence.part = shown;
    occurrence.document = document;
    occurrence.placement = compose(parent.placement, placementFrom(component.at("transform")));
    occurrence.visible = parent.visible && shownHere(overrides, occurrence.path, component);
    const Json stored = component.value("referenceSet", Json("model"));
    const std::string own = referenceSetKind(document, stored);
    occurrence.set = shownSet(document, stored);
    occurrence.referenceSet = rankOfSet(own) < rankOfSet(parent.referenceSet) ? own : parent.referenceSet;
    // Nothing of a part that shows Empty is drawn or picked: it has no ids in the assembly.
    if (occurrence.referenceSet != "empty") {
      occurrence.counts = parts.outline(shown)->counts();
    }
    out.push_back(occurrence);
    stack.push_back(identity);
    Json holder;
    descend(arranged(document->assembly(), usedArrangement(component, document), holder), parts, occurrence, stack, out, overrides);
    stack.pop_back();
  }
}

// The components left unloaded, at any depth below the loaded ones, by their paths: what an analysis cannot look at.
void collectUnloaded(const Json& assembly, const Parts& parts, const std::vector<std::uint32_t>& above, std::vector<std::string>& stack,
                     Json& out) {
  if (!assembly.is_object() || stack.size() > maxDepth) {
    return;
  }
  for (const Json& component : assembly.value("components", Json::array())) {
    if (component.value("suppressed", false)) {
      continue;
    }
    std::vector<std::uint32_t> path = above;
    path.push_back(component.at("id").get<std::uint32_t>());
    const auto identity = component.at("part").get<std::string>();
    const Document* document = parts.find(identity);
    if (document == nullptr) {
      out.push_back(path);
    } else if (std::find(stack.begin(), stack.end(), identity) == stack.end()) {
      stack.push_back(identity);
      Json holder;
      collectUnloaded(arranged(document->assembly(), usedArrangement(component, document), holder), parts, path, stack, out);
      stack.pop_back();
    }
  }
}

// Why no occurrence has a path.
[[noreturn]] void explainMissing(const Json& assembly, const Parts& parts, const std::vector<std::uint32_t>& path) {
  const Json* level = &assembly;
  // The levels below, as the arrangement each subassembly is used in places them.
  std::list<Json> held;
  Json set;
  for (const std::uint32_t id : path) {
    const Json* found = nullptr;
    if (level->is_object() && level->contains("components")) {
      for (const Json& component : level->at("components")) {
        if (component.at("id").get<std::uint32_t>() == id) {
          found = &component;
        }
      }
    }
    if (found == nullptr) {
      throw std::runtime_error("component " + std::to_string(id) + " no longer exists in the assembly");
    }
    if (found->value("suppressed", false)) {
      throw Inactive(componentLabel(*found) + " is suppressed");
    }
    if (!setHolds(set, "components", Json(id))) {
      throw Inactive(componentLabel(*found) + " is not in the reference set " + set.value("name", "") + " its subassembly shows");
    }
    const Document* document = parts.find(found->at("part").get<std::string>());
    if (document == nullptr) {
      throw Inactive("the part of " + componentLabel(*found) + " is not loaded");
    }
    set = shownSet(document, found->value("referenceSet", Json("model")));
    held.emplace_back();
    level = &arranged(document->assembly(), usedArrangement(*found, document), held.back());
  }
  throw std::runtime_error(pathText(path) + " cannot be shown: its part holds itself");
}

bool bodyEntity(const Json& ref) {
  const std::string type = ref.value("type", "");
  if (type != "face" && type != "edge" && type != "vertex") {
    return false;
  }
  return !ref.contains("curve") && !(ref.contains("id") && ref["id"].is_number_unsigned() && ref["id"].get<std::uint32_t>() > replay::wireBase);
}

// What a description says of a part, the same for each of its occurrences: looked up once per description.
struct PartFacts {
  const Document* document = nullptr;
  std::uint32_t doc = 0;
  std::size_t bodies = 0;
  Json placeholder;
};

struct Tally {
  int occurrences = 0;
  int unloaded = 0;
  int suppressed = 0;
};

struct Describing {
  const Parts& parts;
  const Overrides& overrides;
  std::unordered_map<std::string, PartFacts> facts;
  Tally tally;

  const PartFacts& of(const std::string& identity) {
    const auto [found, added] = facts.try_emplace(identity);
    if (added) {
      PartFacts& made = found->second;
      made.document = parts.find(identity);
      made.doc = parts.idOf(identity);
      if (made.document != nullptr) {
        made.bodies = parts.outline(identity)->bodies().size();
      } else {
        made.placeholder = parts.placeholder(identity);
      }
    }
    return found->second;
  }
};

const Json& storedSet(const Json& component) {
  static const Json model("model");
  const auto found = component.find("referenceSet");
  return found != component.end() ? *found : model;
}

Json describeComponents(const Json& assembly, const Document* holder, const std::vector<std::uint32_t>& above, std::vector<std::string>& stack,
                        const Json* status, Describing& describing) {
  Json list = Json::array();
  if (!assembly.is_object() || stack.size() > maxDepth || !assembly.contains("components")) {
    return list;
  }
  const Parts& parts = describing.parts;
  // Looked up once: `value` copies what it returns.
  const Json* known = status != nullptr && status->contains("components") ? &(*status)["components"] : nullptr;
  const Json& components = assembly["components"];
  list.get_ref<Json::array_t&>().reserve(components.size());
  for (const Json& component : components) {
    const auto id = component.at("id").get<std::uint32_t>();
    const auto identity = component.at("part").get<std::string>();
    const PartFacts& facts = describing.of(identity);
    const Document* document = facts.document;
    const bool loaded = document != nullptr;
    const bool suppressed = component.value("suppressed", false);
    const Json& stored = storedSet(component);
    std::vector<std::uint32_t> path = above;
    path.push_back(id);
    const Json& transform = component.at("transform");
    Json node = Json::object();
    node["id"] = id;
    node["part"] = identity;
    node["partName"] = loaded && !document->name().empty() ? Json(document->name()) : component.value("partName", Json(""));
    node["name"] = component.value("name", "");
    node["doc"] = facts.doc;
    node["loaded"] = loaded;
    node["transform"] = transform;
    node["matrix"] = matrixOf(placementFrom(transform));
    node["referenceSet"] = referenceSetLabel(document, stored);
    node["suppressed"] = suppressed;
    node["visible"] = shownHere(describing.overrides, path, component);
    node["bodies"] = facts.bodies;
    if (patterned(component)) {
      node["pattern"] = component["pattern"];
    }
    if (!loaded) {
      node["placeholder"] = facts.placeholder;
    }
    if (const Json set = namedSet(document, stored); set.is_object()) {
      node["referenceSetId"] = set["id"];
    }
    if (loaded) {
      if (!document->userAttributes().empty()) {
        node["partAttributes"] = document->userAttributes();
      }
      node["units"] = document->units();
    }
    if (component.contains("deform")) {
      node["deform"] = component["deform"];
      node["deformError"] = loaded && holder != nullptr ? deformedPart(component, *holder, parts).second : "";
    }
    node["individuallyPositioned"] = component.value("individuallyPositioned", false);
    node["referenceOnly"] = component.value("referenceOnly", false);
    node["nonSectioned"] = component.value("nonSectioned", false);
    for (const char* key : {"color", "translucency", "font", "width", "visualMaterial", "faceDisplay", "criteria", "attributes"}) {
      if (const auto found = component.find(key); found != component.end()) {
        node[key] = *found;
      }
    }
    if (const auto found = describing.overrides.display.find(path); found != describing.overrides.display.end()) {
      node["occurrenceDisplay"] = found->second;
    }
    const bool subassembly = loaded && document->assembly().is_object() && document->assembly().contains("components") && !document->assembly()["components"].empty();
    if (subassembly) {
      node["usedArrangement"] = usedArrangement(component, document);
      // An arrangement deleted from the subassembly leaves its default in use, and nothing chosen.
      if (component.contains("arrangement") && component["arrangement"].is_number_unsigned() &&
          hasArrangement(document->assembly(), component["arrangement"].get<std::uint32_t>())) {
        node["arrangement"] = component["arrangement"];
      }
    }
    ++describing.tally.occurrences;
    describing.tally.unloaded += loaded ? 0 : 1;
    describing.tally.suppressed += suppressed ? 1 : 0;
    if (subassembly && std::find(stack.begin(), stack.end(), identity) == stack.end()) {
      stack.push_back(identity);
      Json held;
      node["children"] = describeComponents(arranged(document->assembly(), usedArrangement(component, document), held), document, path, stack, nullptr, describing);
      stack.pop_back();
    } else {
      node["children"] = Json::array();
    }
    node["path"] = std::move(path);
    if (known != nullptr) {
      if (const auto found = known->find(std::to_string(id)); found != known->end()) {
        node.update(*found);
      }
    }
    list.push_back(std::move(node));
  }
  return list;
}

// The indices, among the bodies of its part, of those an occurrence shows.
Json shownBodies(const Occurrence& occurrence, const Parts& parts) {
  Json indices = Json::array();
  const auto& bodies = parts.outline(occurrence.part)->bodies();
  for (std::size_t index = 0; index < bodies.size(); ++index) {
    if (showsBody(occurrence, bodies[index])) {
      indices.push_back(index);
    }
  }
  return indices;
}

// The placed bodies of the occurrences under a path, kept alive for a measurement.
struct Placed {
  std::list<kernel::Solid> solids;
  std::list<kernel::Curve> curves;
};

kernel::Pick placedPick(const Side& side, Placed& held) {
  kernel::Pick pick = side.view->pick(side.ref);
  const Placement& placement = side.occurrence->placement;
  if (side.occurrence->path.empty()) {
    return pick;
  }
  if (pick.solid != nullptr) {
    held.solids.push_back(pick.solid->placed(placement));
    pick.solid = &held.solids.back();
  }
  if (pick.curve != nullptr) {
    held.curves.push_back(pick.curve->placed(placement));
    pick.curve = &held.curves.back();
  }
  if (pick.plane) {
    pick.plane = kernel::Frame{placePoint(placement, pick.plane->origin), placeDirection(placement, pick.plane->x),
                               placeDirection(placement, pick.plane->y), placeDirection(placement, pick.plane->normal)};
  }
  if (pick.axis) {
    pick.axis = kernel::Axis{placePoint(placement, pick.axis->point), placeDirection(placement, pick.axis->direction)};
  }
  pick.point = placePoint(placement, pick.point);
  return pick;
}

bool under(const std::vector<std::uint32_t>& path, const std::vector<std::uint32_t>& prefix) {
  return path.size() >= prefix.size() && std::equal(prefix.begin(), prefix.end(), path.begin());
}

// Every body of the occurrences under a path, placed in the assembly; an empty path, the bodies of the assembly itself.
std::vector<kernel::Solid> bodiesUnder(const std::vector<Occurrence>& occurrences, const Parts& parts, const std::vector<std::uint32_t>& path) {
  std::vector<kernel::Solid> solids;
  for (const Occurrence& occurrence : occurrences) {
    for (const Body& body : parts.view(occurrence.part)->bodies()) {
      if (!showsBody(occurrence, body)) {
        continue;
      }
      const auto stands = standsFor(occurrence, body);
      if (path.empty() ? stands.empty() : under(stands, path)) {
        solids.push_back(body.solid.placed(occurrence.placement));
      }
    }
  }
  return solids;
}

std::vector<const kernel::Solid*> pointersTo(const std::vector<kernel::Solid>& solids) {
  std::vector<const kernel::Solid*> pointers;
  pointers.reserve(solids.size());
  for (const kernel::Solid& solid : solids) {
    pointers.push_back(&solid);
  }
  return pointers;
}

// The mass properties of every body under one of `paths`, or only the body `bodies` names in the occurrence at
// that very path (the assembly's own with an empty path), each with its own density unless one is given for all.
Json massOf(const std::vector<Occurrence>& occurrences, const Parts& parts, const std::vector<std::vector<std::uint32_t>>& paths,
            const std::vector<std::string>& bodies, const Json& params) {
  std::vector<mass::Piece> pieces;
  for (const Occurrence& occurrence : occurrences) {
    if (occurrence.referenceSet == "empty") {
      continue;
    }
    const Placement& at = occurrence.placement;
    const mass::Matrix rotation{Vec3{at.x[0], at.y[0], at.z[0]}, Vec3{at.x[1], at.y[1], at.z[1]}, Vec3{at.x[2], at.y[2], at.z[2]}};
    for (const Body& body : parts.view(occurrence.part)->bodies()) {
      bool taken = false;
      for (std::size_t k = 0; k < paths.size() && !taken; ++k) {
        taken = bodies[k].empty() ? under(standsFor(occurrence, body), paths[k]) : occurrence.path == paths[k] && bodies[k] == body.name;
      }
      if (!showsBody(occurrence, body) || !taken) {
        continue;
      }
      const double density = params.contains("density") ? params["density"].get<double>() : (body.density > 0.0 ? body.density : defaultDensity);
      pieces.push_back(mass::pieceOf(body.solid.massProperties(), density, rotation, at.origin));
    }
  }
  Json measured = mass::combined(pieces);
  measured["kind"] = "assembly";
  return measured;
}

std::vector<std::uint32_t> pathOf(const Json& reference) {
  const Json& source = reference.is_object() && reference.contains("occurrence") ? reference["occurrence"] : reference;
  if (source.is_number_unsigned()) {
    return {source.get<std::uint32_t>()};
  }
  if (!source.is_array()) {
    throw std::invalid_argument("a component is designated by its path: the ids of the components that lead to it");
  }
  return source.get<std::vector<std::uint32_t>>();
}

}  // namespace

std::string componentLabel(const Json& component) {
  const std::string name = component.value("name", "");
  return "component " + (name.empty() ? std::to_string(component.at("id").get<std::uint32_t>()) : name);
}

bool componentColorValid(const Json& color) {
  return color.is_array() && color.size() == 3 &&
         std::all_of(color.begin(), color.end(), [](const Json& value) { return value.is_number() && value.get<double>() >= 0.0 && value.get<double>() <= 1.0; });
}

bool componentTranslucencyValid(const Json& translucency) {
  return translucency.is_number() && translucency.get<double>() > 0.0 && translucency.get<double>() <= 100.0;
}

bool componentFontValid(const Json& font) {
  static const std::set<std::string> fonts = {"solid", "dashed", "phantom", "centerline", "dotted", "longDashed", "dottedDashed"};
  return font.is_string() && fonts.contains(font.get<std::string>());
}

bool componentWidthValid(const Json& width) {
  static constexpr std::array<double, 9> widths = {0.13, 0.18, 0.25, 0.35, 0.5, 0.7, 1.0, 1.4, 2.0};
  return width.is_number() && std::any_of(widths.begin(), widths.end(), [&](double each) { return std::abs(each - width.get<double>()) < 1e-9; });
}

bool componentVisualMaterialValid(const Json& record) {
  try {
    return record.is_object() && !model::checkedVisualMaterial(record).is_null();
  } catch (const std::invalid_argument&) {
    return false;
  }
}

bool displayOverrideKey(const std::string& key) { return key == "color" || key == "translucency" || key == "font" || key == "width" || key == "visualMaterial"; }

bool changesDisplayOverride(const Json& params) {
  for (const auto& item : params.items()) {
    if (displayOverrideKey(item.key())) {
      return true;
    }
  }
  return false;
}

// A default value is kept as no override: no translucency, solid font, Normal width. Every value is
// checked before any is set, so that a refusal leaves the component as it was.
void applyDisplayOverride(Json& component, const Json& params) {
  const auto value = [&](const char* key) { return params.value(key, Json()); };
  const auto none = [&](const char* key) {
    const Json given = value(key);
    return given.is_null() || (std::string_view(key) == "translucency" && given == 0) || (std::string_view(key) == "font" && given == "solid") ||
           (std::string_view(key) == "width" && given.is_number() && std::abs(given.get<double>() - 0.18) < 1e-9);
  };
  const Json record = [&]() -> Json {
    try {
      return value("visualMaterial").is_object() ? model::checkedVisualMaterial(value("visualMaterial")) : Json();
    } catch (const std::invalid_argument&) {
      return {};
    }
  }();
  const std::array<std::pair<const char*, bool>, 5> checks{{{"color", componentColorValid(value("color"))},
                                                           {"translucency", componentTranslucencyValid(value("translucency"))},
                                                           {"font", componentFontValid(value("font"))},
                                                           {"width", componentWidthValid(value("width"))},
                                                           {"visualMaterial", record.is_object()}}};
  for (const auto& [key, valid] : checks) {
    if (params.contains(key) && !none(key) && !valid) {
      throw std::invalid_argument(std::string(key) + ": " +
                                  (std::string_view(key) == "color"          ? "give [r, g, b], each from 0 to 1, or null"
                                   : std::string_view(key) == "translucency" ? "give a number from 0 to 100, or null"
                                   : std::string_view(key) == "font"         ? "give solid, dashed, phantom, centerline, dotted, longDashed or dottedDashed, or null"
                                   : std::string_view(key) == "visualMaterial" ? "give a visual material record, or null"
                                                                             : "give one of 0.13, 0.18, 0.25, 0.35, 0.5, 0.7, 1, 1.4 and 2 millimetres, or null"));
    }
  }
  for (const auto& check : checks) {
    const char* key = check.first;
    if (!params.contains(key)) {
      continue;
    }
    if (none(key)) {
      component.erase(key);
    } else {
      component[key] = std::string_view(key) == "visualMaterial" ? record : params[key];
    }
  }
}

bool faceDisplayValid(const Json& faces) {
  return faces.is_object() && !faces.empty() && std::all_of(faces.begin(), faces.end(), [](const Json& own) {
           return own.is_object() && !own.empty() && std::all_of(own.items().begin(), own.items().end(), [](const auto& item) {
             return (item.key() == "color" && componentColorValid(item.value())) || (item.key() == "translucency" && componentTranslucencyValid(item.value()));
           });
         });
}

void applyFaceDisplay(Json& holder, const Json& params) {
  const Json& faces = params.at("faces");
  if (!faces.is_array() || faces.empty() || !std::all_of(faces.begin(), faces.end(), [](const Json& name) { return name.is_string() && !name.get<std::string>().empty(); })) {
    throw std::invalid_argument("faces: give the names of faces of the part");
  }
  if (params.contains("font") || params.contains("width")) {
    throw std::invalid_argument("faces take a color and a translucency, not a line font or width");
  }
  Json shown = holder.value("faceDisplay", Json::object());
  for (const Json& name : faces) {
    Json own = shown.value(name.get<std::string>(), Json::object());
    applyDisplayOverride(own, params);
    if (own.empty()) {
      shown.erase(name.get<std::string>());
    } else {
      shown[name.get<std::string>()] = std::move(own);
    }
  }
  if (shown.empty()) {
    holder.erase("faceDisplay");
  } else {
    holder["faceDisplay"] = std::move(shown);
  }
}

Placement placementFrom(const Json& source) {
  Placement placement;
  if (source.is_object() && source.contains("matrix")) {
    const Json& m = source["matrix"];
    if (!m.is_array() || m.size() != 16) {
      throw std::invalid_argument("a matrix has sixteen numbers, column by column");
    }
    for (std::size_t i = 0; i < 3; ++i) {
      placement.x[i] = m[i].get<double>();
      placement.y[i] = m[4 + i].get<double>();
      placement.z[i] = m[8 + i].get<double>();
      placement.origin[i] = m[12 + i].get<double>();
    }
  } else if (source.is_object()) {
    placement.origin = source.contains("origin") ? vecFrom(source["origin"], "the origin of a placement") : Vec3{};
    placement.x = source.contains("x") ? vecFrom(source["x"], "the x axis of a placement") : Vec3{1.0, 0.0, 0.0};
    placement.y = source.contains("y") ? vecFrom(source["y"], "the y axis of a placement") : Vec3{0.0, 1.0, 0.0};
    const char* third = source.contains("z") ? "z" : source.contains("normal") ? "normal" : nullptr;
    placement.z = third != nullptr ? vecFrom(source[third], "the z axis of a placement") : cross(placement.x, placement.y);
  } else {
    throw std::invalid_argument("a placement is {origin, x, y, z} or {matrix}");
  }
  // Squared up, so that what is stored is a rotation to the last digit.
  const char* notRigid = "a placement must be rigid: three unit axes at right angles, right-handed";
  for (const Vec3* axis : {&placement.x, &placement.y, &placement.z}) {
    if (std::abs(norm(*axis) - 1.0) > 1e-6) {
      throw std::invalid_argument(notRigid);
    }
  }
  if (std::abs(dot(placement.x, placement.y)) > 1e-6 || norm(cross(placement.x, placement.y) - placement.z) > 1e-6) {
    throw std::invalid_argument(notRigid);
  }
  placement.x = unit(placement.x);
  placement.y = unit(placement.y - placement.x * dot(placement.x, placement.y));
  placement.z = cross(placement.x, placement.y);
  return placement;
}

Json placementToJson(const Placement& placement) {
  return {{"origin", placement.origin}, {"x", placement.x}, {"y", placement.y}, {"z", placement.z}};
}

Json matrixOf(const Placement& p) {
  return Json::array({p.x[0], p.x[1], p.x[2], 0.0, p.y[0], p.y[1], p.y[2], 0.0, p.z[0], p.z[1], p.z[2], 0.0, p.origin[0], p.origin[1],
                      p.origin[2], 1.0});
}

Vec3 placeDirection(const Placement& p, const Vec3& v) { return p.x * v[0] + p.y * v[1] + p.z * v[2]; }
Vec3 placePoint(const Placement& p, const Vec3& v) { return p.origin + placeDirection(p, v); }

Placement compose(const Placement& outer, const Placement& inner) {
  return {placePoint(outer, inner.origin), placeDirection(outer, inner.x), placeDirection(outer, inner.y), placeDirection(outer, inner.z)};
}

Placement inverse(const Placement& p) {
  Placement result;
  result.x = {p.x[0], p.y[0], p.z[0]};
  result.y = {p.x[1], p.y[1], p.z[1]};
  result.z = {p.x[2], p.y[2], p.z[2]};
  result.origin = placeDirection(result, p.origin) * -1.0;
  return result;
}

namespace {

// What arrangements and reference sets add to a file: a value of another type would fail every walk of the assembly.
void checkArrangedAndSets(const Json& assembly, const char* unreadable) {
  const auto fail = [&] { throw std::invalid_argument(unreadable); };
  const auto counted = [&](const char* list, const char* counter, const auto& entryValid) {
    std::set<std::int64_t> ids;
    if (!assembly.contains(list)) {
      return ids;
    }
    if (!assembly[list].is_array() || !assembly.contains(counter) || !assembly[counter].is_number_unsigned()) {
      fail();
    }
    for (const Json& entry : assembly[list]) {
      if (!entry.is_object() || !entry.contains("id") || !entry["id"].is_number_unsigned() || entry["id"].get<std::int64_t>() < 1 ||
          entry["id"].get<std::int64_t>() >= assembly[counter].get<std::int64_t>() || !entry.contains("name") || !entry["name"].is_string() ||
          !entryValid(entry) || !ids.insert(entry["id"].get<std::int64_t>()).second) {
        fail();
      }
    }
    return ids;
  };
  const auto arrangements = counted("arrangements", "nextArrangement", [](const Json&) { return true; });
  if (assembly.contains("arrangements") && arrangements.empty()) {
    fail();
  }
  for (const char* key : {"activeArrangement", "defaultArrangement"}) {
    if (assembly.contains(key) && (!assembly[key].is_number_unsigned() || !arrangements.contains(assembly[key].get<std::int64_t>()))) {
      fail();
    }
  }
  const auto sets = counted("referenceSets", "nextReferenceSet", [](const Json& set) {
    constexpr std::array<const char*, 3> kinds{"bodies", "features", "components"};
    return std::all_of(kinds.begin(), kinds.end(), [&](const char* kind) { return set.contains(kind) && set[kind].is_array(); });
  });
  if (assembly.contains("currentReferenceSet") && (!assembly["currentReferenceSet"].is_number_unsigned() ||
                                                   !sets.contains(assembly["currentReferenceSet"].get<std::int64_t>()))) {
    fail();
  }
  if (assembly.contains("modelSet")) {
    const Json& model = assembly["modelSet"];
    if (!model.is_object() || !model.contains("bodiesOut") || !model["bodiesOut"].is_array() || !model.contains("componentsOut") ||
        !model["componentsOut"].is_array()) {
      fail();
    }
  }
  const auto slotsValid = [](const Json& entry) {
    if (!entry.contains("arrangements")) {
      return true;
    }
    const Json& slots = entry["arrangements"];
    return slots.is_object() && std::all_of(slots.begin(), slots.end(), [](const Json& slot) { return slot.is_object(); });
  };
  const auto userAttributesValid = [](const Json& attributes) {
    try {
      return model::checkedUserAttributes(attributes) == attributes;
    } catch (const std::invalid_argument&) {
      return false;
    }
  };
  for (const Json& component : assembly["components"]) {
    const Json set = component.value("referenceSet", Json("model"));
    if (!(set.is_number_unsigned() || set == "model" || set == "entire" || set == "empty") ||
        (component.contains("arrangement") && !component["arrangement"].is_number_unsigned()) || !slotsValid(component) ||
        (component.contains("color") && !componentColorValid(component["color"])) ||
        (component.contains("translucency") && component["translucency"] != 0 && !componentTranslucencyValid(component["translucency"])) ||
        (component.contains("font") && !componentFontValid(component["font"])) || (component.contains("width") && !componentWidthValid(component["width"])) ||
        (component.contains("visualMaterial") && !componentVisualMaterialValid(component["visualMaterial"])) ||
        (component.contains("faceDisplay") && !faceDisplayValid(component["faceDisplay"])) ||
        (component.contains("referenceOnly") && !component["referenceOnly"].is_boolean()) ||
        (component.contains("nonSectioned") && component["nonSectioned"] != true) ||
        (component.contains("attributes") && !userAttributesValid(component["attributes"]))) {
      fail();
    }
  }
  for (const Json& constraint : assembly["constraints"]) {
    if (!slotsValid(constraint)) {
      fail();
    }
  }
}

}  // namespace

Json emptyAssembly() {
  return {{"components", Json::array()}, {"constraints", Json::array()}, {"nextComponent", 1}, {"nextConstraint", 1}};
}

void check(const Json& assembly) {
  if (assembly.is_null()) {
    return;
  }
  const char* unreadable = "the components and constraints of this file cannot be read";
  if (!assembly.is_object()) {
    throw std::invalid_argument(unreadable);
  }
  for (const char* list : {"components", "constraints"}) {
    const char* counter = std::string_view(list) == "components" ? "nextComponent" : "nextConstraint";
    if (!assembly.contains(list) || !assembly[list].is_array() || !assembly.contains(counter) || !assembly[counter].is_number_integer()) {
      throw std::invalid_argument(unreadable);
    }
    // An id is never used again: the counter is beyond every id in use.
    const auto next = assembly[counter].get<std::int64_t>();
    for (const Json& entry : assembly[list]) {
      if (!entry.is_object() || !entry.contains("id") || !entry["id"].is_number_integer() || entry["id"].get<std::int64_t>() < 1 ||
          entry["id"].get<std::int64_t>() >= next) {
        throw std::invalid_argument(unreadable);
      }
    }
  }
  for (const Json& component : assembly["components"]) {
    if (!component.contains("part") || !component["part"].is_string() || !component.contains("transform")) {
      throw std::invalid_argument(unreadable);
    }
    placementFrom(component["transform"]);
  }
  for (const Json& constraint : assembly["constraints"]) {
    if (!constraint.contains("type") || !constraint["type"].is_string() || !constraint.contains("a")) {
      throw std::invalid_argument(unreadable);
    }
  }
  checkArrangedAndSets(assembly, unreadable);
  const auto pathValid = [](const Json& path) {
    return path.is_array() && path.size() > 1 && std::all_of(path.begin(), path.end(), [](const Json& id) { return id.is_number_unsigned() && id.get<std::uint64_t>() >= 1 && id.get<std::uint64_t>() <= UINT32_MAX; });
  };
  if (assembly.contains("occurrenceVisibility")) {
    const Json& list = assembly["occurrenceVisibility"];
    if (!list.is_array() || !std::all_of(list.begin(), list.end(), [&](const Json& entry) {
          return entry.is_object() && entry.contains("path") && pathValid(entry["path"]) && entry.contains("visible") && entry["visible"].is_boolean();
        })) {
      throw std::invalid_argument(unreadable);
    }
  }
  if (assembly.contains("occurrenceBodies")) {
    const Json& list = assembly["occurrenceBodies"];
    const auto entryValid = [](const Json& entry) {
      if (!entry.is_object() || !entry.contains("path") || !entry["path"].is_array() || entry["path"].empty() || !entry.contains("hidden") || !entry["hidden"].is_array()) {
        return false;
      }
      const Json& path = entry["path"];
      const Json& hidden = entry["hidden"];
      return std::all_of(path.begin(), path.end(), [](const Json& id) { return id.is_number_unsigned() && id.get<std::uint64_t>() >= 1 && id.get<std::uint64_t>() <= UINT32_MAX; }) &&
             std::all_of(hidden.begin(), hidden.end(), [](const Json& name) { return name.is_string(); });
    };
    if (!list.is_array() || !std::all_of(list.begin(), list.end(), entryValid)) {
      throw std::invalid_argument(unreadable);
    }
  }
  if (assembly.contains("occurrenceDisplay")) {
    const Json& list = assembly["occurrenceDisplay"];
    const auto entryValid = [&](const Json& entry) {
      if (!entry.is_object() || !entry.contains("path") || !pathValid(entry["path"]) || entry.size() < 2) {
        return false;
      }
      return std::all_of(entry.items().begin(), entry.items().end(), [](const auto& item) {
        const std::string& key = item.key();
        const Json& value = item.value();
        return key == "path" || (key == "color" && componentColorValid(value)) || (key == "translucency" && componentTranslucencyValid(value)) ||
               (key == "font" && componentFontValid(value)) || (key == "width" && componentWidthValid(value)) || (key == "faceDisplay" && faceDisplayValid(value)) ||
               (key == "visualMaterial" && componentVisualMaterialValid(value));
      });
    };
    if (!list.is_array() || !std::all_of(list.begin(), list.end(), entryValid)) {
      throw std::invalid_argument(unreadable);
    }
  }
}

Json& componentIn(Json& assembly, std::uint32_t id) {
  if (assembly.is_object()) {
    for (Json& component : assembly["components"]) {
      if (component.at("id").get<std::uint32_t>() == id) {
        return component;
      }
    }
  }
  throw std::invalid_argument("unknown component " + std::to_string(id));
}

void dropOverrides(Json& assembly, const std::set<std::uint32_t>& replaced) {
  if (!assembly.is_object()) {
    return;
  }
  std::set<std::uint32_t> held;
  for (const Json& component : assembly.value("components", Json::array())) {
    held.insert(component.at("id").get<std::uint32_t>());
  }
  for (const char* key : {"occurrenceVisibility", "occurrenceDisplay", "occurrenceBodies"}) {
    if (!assembly.contains(key)) {
      continue;
    }
    Json kept = Json::array();
    for (Json& entry : assembly[key]) {
      const auto first = entry.at("path").at(0).get<std::uint32_t>();
      if (held.contains(first) && !replaced.contains(first)) {
        kept.push_back(std::move(entry));
      }
    }
    if (kept.empty()) {
      assembly.erase(key);
    } else {
      assembly[key] = std::move(kept);
    }
  }
}

Json& constraintIn(Json& assembly, std::uint32_t id) {
  if (assembly.is_object()) {
    for (Json& constraint : assembly["constraints"]) {
      if (constraint.at("id").get<std::uint32_t>() == id) {
        return constraint;
      }
    }
  }
  throw std::invalid_argument("unknown constraint " + std::to_string(id));
}

std::set<std::string> partsUnder(const Document& root, const Parts& parts) {
  std::set<std::string> seen{root.identity()};
  std::vector<const Document*> pending{&root};
  while (!pending.empty()) {
    const Document* document = pending.back();
    pending.pop_back();
    if (!document->assembly().is_object()) {
      continue;
    }
    for (const Json& component : document->assembly().value("components", Json::array())) {
      const auto identity = component.at("part").get<std::string>();
      if (seen.insert(identity).second) {
        if (const Document* next = parts.find(identity)) {
          pending.push_back(next);
        }
      }
    }
  }
  return seen;
}

bool reaches(const Document& from, const std::string& identity, const Parts& parts) {
  return from.identity() == identity || partsUnder(from, parts).contains(identity);
}

int height(const Document& document, const Parts& parts) {
  // Bounded like the walk: a file made by hand could hold a part under itself.
  const auto below = [&](const auto& self, const Document& at, std::size_t depth) -> int {
    int deepest = 0;
    if (!at.assembly().is_object() || depth > maxDepth) {
      return deepest;
    }
    for (const Json& component : at.assembly().value("components", Json::array())) {
      const Document* next = parts.find(component.at("part").get<std::string>());
      deepest = std::max(deepest, 1 + (next != nullptr ? self(self, *next, depth + 1) : 0));
    }
    return deepest;
  };
  return below(below, document, 0);
}

std::pair<std::string, std::string> deformedPart(const Json& component, const Document& holder, const Parts& parts) {
  const auto identity = component.at("part").get<std::string>();
  const auto found = component.find("deform");
  if (found == component.end() || !found->is_array() || found->empty()) {
    return {identity, ""};
  }
  std::vector<std::pair<std::string, double>> values;
  for (const Json& entry : *found) {
    const auto name = entry.at("name").get<std::string>();
    try {
      values.emplace_back(name, holder.evaluate(entry.at("formula").get<std::string>()));
    } catch (const std::exception& error) {
      return {identity, "the value of " + name + " has none in the assembly: " + error.what()};
    }
  }
  return parts.deformed(identity, values);
}

Json deformationFor(const Json& requested, const Document* part, const Document& holder) {
  if (requested.is_null() || (requested.is_array() && requested.empty())) {
    return {};
  }
  if (!requested.is_array()) {
    throw std::invalid_argument("deform: give a list of {name, formula}, or null");
  }
  if (part == nullptr) {
    throw std::invalid_argument("the part of this component is not loaded: it cannot be deformed");
  }
  if (part->features().empty()) {
    throw std::invalid_argument(part->name() + " has no history: it cannot be deformed");
  }
  const std::vector<Expression> known = part->expressions();
  Json stored = Json::array();
  std::set<std::string> seen;
  for (const Json& entry : requested) {
    if (!entry.is_object() || !entry.contains("name") || !entry["name"].is_string() || !entry.contains("formula") ||
        !(entry["formula"].is_string() || entry["formula"].is_number())) {
      throw std::invalid_argument("deform: each value is {name, formula}");
    }
    const auto name = entry["name"].get<std::string>();
    const std::string formula = entry["formula"].is_string() ? entry["formula"].get<std::string>() : Json(entry["formula"].get<double>()).dump();
    if (std::none_of(known.begin(), known.end(), [&](const Expression& expression) { return expression.name == name; })) {
      throw std::invalid_argument((part->name().empty() ? std::string("the part") : part->name()) + " has no expression " + name);
    }
    if (!seen.insert(name).second) {
      throw std::invalid_argument(name + " is given twice");
    }
    // Refused here rather than left to show as a deformation that failed: it was typed just now.
    static_cast<void>(holder.evaluate(formula));
    stored.push_back({{"name", name}, {"formula", formula}});
  }
  return stored;
}

std::vector<Occurrence> walk(const Json& assembly, const Document& root, const Parts& parts) {
  std::vector<Occurrence> occurrences;
  Occurrence top;
  top.part = root.identity();
  top.document = &root;
  top.counts = parts.outline(root.identity())->counts();
  occurrences.push_back(top);
  std::vector<std::string> stack{root.identity()};
  descend(assembly, parts, top, stack, occurrences, overridesOf(assembly));
  // A promotion hides what it copies only while its body is there and shown: rolled back, suppressed, failed or left out
  // by the reference set of the assembly that holds it, the original shows.
  for (std::size_t index = 0; index < occurrences.size(); ++index) {
    const Document& document = *occurrences[index].document;
    for (const Feature& feature : document.features()) {
      if (!promotion(feature) || feature.params["link"].value("assembly", "") != document.identity() ||
          std::ranges::none_of(parts.outline(document.identity())->bodies(), [&](const Body& body) { return body.feature == feature.id && setShowsBody(occurrences[index], body.name); })) {
        continue;
      }
      std::vector<std::uint32_t> path = occurrences[index].path;
      for (const Json& id : feature.params["link"].value("to", Json::array())) {
        path.push_back(id.get<std::uint32_t>());
      }
      for (Occurrence& shown : occurrences) {
        if (shown.path == path) {
          for (std::string& name : promotedNames(feature.params["link"], *parts.view(shown.part))) {
            shown.promoted.insert(std::move(name));
          }
        }
      }
    }
  }
  std::array<std::uint32_t, 3> next{};
  for (Occurrence& occurrence : occurrences) {
    occurrence.base = next;
    for (std::size_t kind = 0; kind < 3; ++kind) {
      next[kind] += occurrence.counts[kind];
    }
  }
  return occurrences;
}

Json drawnOccurrences(const Document& root, const Parts& parts) {
  Json drawn = Json::array();
  for (const Occurrence& occurrence : walk(root.assembly(), root, parts)) {
    if (occurrence.visible && occurrence.referenceSet != "empty") {
      drawn.push_back({{"part", occurrence.part}, {"matrix", matrixOf(occurrence.placement)}, {"bodies", shownBodies(occurrence, parts)}});
    }
  }
  return drawn;
}

namespace {

// What `value` would give without copying it: an array or object of a big assembly is read, not copied.
const Json& memberOf(const Json& object, const char* key, const Json& otherwise) {
  if (!object.is_object()) {
    return otherwise;
  }
  const auto found = object.find(key);
  return found != object.end() ? *found : otherwise;
}

}  // namespace

Json describe(const Document& root, const Parts& parts, const Json& status) {
  static const Json noList = Json::array();
  static const Json noMap = Json::object();
  const Json& assembly = root.assembly();
  Json counts = {{"components", memberOf(assembly, "components", noList).size()}, {"occurrences", 0}, {"parts", 0}, {"unloaded", 0}, {"suppressed", 0}};
  std::vector<std::string> stack{root.identity()};
  std::optional<timing::Stage> stage(std::in_place, "describe.components");
  const Overrides overrides = overridesOf(assembly);
  Describing describing{parts, overrides, {}, {}};
  Json result = {{"components", describeComponents(assembly, &root, {}, stack, &status, describing)}};
  counts["occurrences"] = describing.tally.occurrences;
  counts["unloaded"] = describing.tally.unloaded;
  counts["suppressed"] = describing.tally.suppressed;
  stage.emplace("describe.lists");
  Json constraints = Json::array();
  if (assembly.is_object()) {
    const Json& known = memberOf(status, "constraints", noMap);
    for (Json constraint : memberOf(assembly, "constraints", noList)) {
      const auto found = known.find(std::to_string(constraint.at("id").get<std::uint32_t>()));
      constraint["status"] = found != known.end() ? found->value("status", "solved") : "solved";
      constraint["message"] = found != known.end() ? found->value("message", "") : "";
      constraints.push_back(std::move(constraint));
    }
  }
  result["constraints"] = std::move(constraints);
  Json patterns = Json::array();
  Json explosions = Json::array();
  if (assembly.is_object()) {
    const Json& problems = memberOf(status, "patterns", noMap);
    for (Json pattern : memberOf(assembly, "patterns", noList)) {
      Json components = Json::array();
      for (const Json& instance : pattern.value("instances", Json::array())) {
        components.push_back(instance.at("component"));
      }
      pattern["components"] = std::move(components);
      pattern["error"] = problems.value(std::to_string(pattern.at("id").get<std::uint32_t>()), "");
      patterns.push_back(std::move(pattern));
    }
    for (const Json& explosion : memberOf(assembly, "explosions", noList)) {
      explosions.push_back({{"id", explosion.at("id")}, {"name", explosion.value("name", "")},
                            {"offsets", explosion.value("offsets", Json::array()).size()},
                            {"tracelines", explosion.value("tracelines", Json::array()).size()}});
    }
  }
  result["patterns"] = std::move(patterns);
  result["arrangements"] = arrangementsOf(assembly);
  result["activeArrangement"] = activeArrangement(assembly);
  result["defaultArrangement"] = defaultArrangement(assembly);
  result["referenceSets"] = assembly.is_object() ? assembly.value("referenceSets", Json::array()) : Json::array();
  result["currentReferenceSet"] = assembly.is_object() ? assembly.value("currentReferenceSet", Json()) : Json();
  result["modelSet"] = assembly.is_object() ? assembly.value("modelSet", Json{{"bodiesOut", Json::array()}, {"componentsOut", Json::array()}})
                                            : Json{{"bodiesOut", Json::array()}, {"componentsOut", Json::array()}};
  result["explosions"] = std::move(explosions);
  Json listed = Json::array();
  std::map<std::string, Json> used;
  std::map<std::vector<std::uint32_t>, Json> hiddenBodies;
  if (assembly.is_object()) {
    for (const Json& entry : memberOf(assembly, "occurrenceBodies", noList)) {
      hiddenBodies[entry.at("path").get<std::vector<std::uint32_t>>()] = entry.at("hidden");
    }
  }
  stage.emplace("describe.walk");
  const std::vector<Occurrence> occurrences = walk(assembly, root, parts);
  stage.emplace("describe.occurrences");
  listed.get_ref<Json::array_t&>().reserve(occurrences.size());
  // The bodies of a part shown whole, the same for each of its occurrences that no set or promotion narrows.
  std::unordered_map<std::string, Json> wholeBodies;
  for (const Occurrence& occurrence : occurrences) {
    const bool whole = occurrence.set.is_null() && occurrence.promoted.empty() && occurrence.referenceSet != "empty";
    Json one = Json::object();
    one["path"] = occurrence.path;
    one["part"] = occurrence.part;
    one["doc"] = describing.of(occurrence.part).doc;
    one["matrix"] = matrixOf(occurrence.placement);
    one["visible"] = occurrence.visible;
    one["referenceSet"] = occurrence.referenceSet;
    if (whole) {
      auto [found, added] = wholeBodies.try_emplace(occurrence.part);
      if (added) {
        found->second = shownBodies(occurrence, parts);
      }
      one["bodies"] = found->second;
    } else {
      one["bodies"] = shownBodies(occurrence, parts);
    }
    one["features"] = occurrence.referenceSet != "entire" ? Json::array() : occurrence.set.is_object() ? occurrence.set["features"] : Json();
    one["faceBase"] = occurrence.base[0];
    one["edgeBase"] = occurrence.base[1];
    one["vertexBase"] = occurrence.base[2];
    one["faceCount"] = occurrence.counts[0];
    one["edgeCount"] = occurrence.counts[1];
    one["vertexCount"] = occurrence.counts[2];
    if (const auto hidden = hiddenBodies.find(occurrence.path); hidden != hiddenBodies.end()) {
      one["hiddenBodies"] = hidden->second;
    }
    listed.push_back(std::move(one));
    auto [part, added] = used.try_emplace(occurrence.part);
    if (added) {
      part->second = {{"part", occurrence.part},
                      {"doc", parts.idOf(occurrence.part)},
                      {"name", occurrence.document->name()},
                      {"revision", parts.revision(occurrence.part)},
                      {"bodies", parts.outline(occurrence.part)->bodies().size()},
                      {"occurrences", 0}};
    }
    part->second["occurrences"] = part->second["occurrences"].get<int>() + 1;
  }
  Json partList = Json::array();
  for (auto& [identity, part] : used) {
    partList.push_back(std::move(part));
  }
  counts["parts"] = partList.size();
  result["occurrences"] = std::move(listed);
  result["parts"] = std::move(partList);
  result["counts"] = std::move(counts);
  result["solved"] = status.value("solved", true);
  // Null when the freedoms were not worked out.
  result["dof"] = status.contains("dof") ? status["dof"] : Json(0);
  result["timedOut"] = status.value("timedOut", false);
  result["outcome"] = status.value("outcome", status.value("solved", true) ? "solved" : "lost");
  result["analysed"] = status.value("analysed", true);
  if (status.contains("notAnalysed")) {
    result["notAnalysed"] = status["notAnalysed"];
  }
  result["solves"] = status.value("solves", 0);
  result["grounded"] = status.value("grounded", true);
  result["notices"] = status.value("notices", Json::array());
  return result;
}

namespace {

// A face named on a subassembly component belongs to one of its own components: the
// reference has to go down the path to that component, which this message says.
void explainNested(const std::vector<Occurrence>& occurrences, const Parts& parts, const Occurrence& holder, const Json& ref) {
  const auto below = [&](const Occurrence& occurrence) {
    return occurrence.path.size() > holder.path.size() && std::equal(holder.path.begin(), holder.path.end(), occurrence.path.begin());
  };
  if (std::none_of(occurrences.begin(), occurrences.end(), below)) {
    return;
  }
  const auto holds = [&](const Occurrence& occurrence) {
    const auto view = parts.view(occurrence.part);
    if (!view) {
      return false;
    }
    try {
      return view->pick(ref).solid != nullptr;
    } catch (const kernel::GeometryFault&) {
      throw;
    } catch (const std::exception&) {
      return false;
    }
  };
  if (holds(holder)) {
    return;
  }
  std::string candidates;
  for (const Occurrence& occurrence : occurrences) {
    if (below(occurrence) && holds(occurrence)) {
      candidates += (candidates.empty() ? "" : ", ") + pathText(occurrence.path);
    }
  }
  const std::string what = ref.value("type", "") + " " + (ref.contains("name") ? ref["name"].dump() : ref.value("id", Json()).dump());
  throw std::invalid_argument(what + " is not geometry of the part of " + pathText(holder.path) +
                              " itself, which is a subassembly: refer to it through the path of the component that holds it" +
                              (candidates.empty() ? "" : " (" + candidates + ")"));
}

}  // namespace

Side sideOf(const Json& assembly, const std::vector<Occurrence>& occurrences, const Parts& parts, const Json& reference) {
  std::vector<std::uint32_t> path;
  Side side;
  if (reference.is_object() && reference.contains("occurrence")) {
    path = pathOf(reference);
    side.ref = reference.value("ref", Json());
  } else if (reference.is_object() && reference.contains("assemblyId")) {
    const std::string type = reference.value("type", "");
    const std::size_t kind = type == "face" ? 0 : type == "edge" ? 1 : type == "vertex" ? 2 : 3;
    if (kind == 3) {
      throw std::invalid_argument("an id of the assembly designates a face, an edge or a vertex");
    }
    const auto id = reference["assemblyId"].get<std::uint32_t>();
    const auto found = std::find_if(occurrences.begin(), occurrences.end(), [&](const Occurrence& occurrence) {
      return id > occurrence.base[kind] && id - occurrence.base[kind] <= occurrence.counts[kind];
    });
    if (found == occurrences.end()) {
      throw std::invalid_argument("unknown " + type + " " + std::to_string(id) + " of the assembly");
    }
    path = found->path;
    side.ref = {{"type", type}, {"id", id - found->base[kind]}};
    if (kind == 1 && reference.contains("at")) {
      side.ref["at"] = reference["at"];
    }
  } else {
    side.ref = reference;
  }
  const auto found = std::find_if(occurrences.begin(), occurrences.end(), [&](const Occurrence& occurrence) { return occurrence.path == path; });
  if (found == occurrences.end()) {
    explainMissing(assembly, parts, path);
  }
  side.occurrence = &*found;
  // A whole component is placed by its occurrence: a lightweight part is not built for it.
  side.view = side.ref.is_null() ? parts.outline(found->part) : parts.view(found->part);
  if (!path.empty() && !side.ref.is_null()) {
    // Not lost: the reference holds again when the component shows its geometry, and its constraints wait till then.
    if (found->referenceSet == "empty") {
      throw Inactive(pathText(path) + " shows its Empty reference set: nothing of it can be referred to");
    }
    // A point given by coordinates of the part is no object of it, which no reference set can hide.
    const bool placed = side.ref.is_object() && side.ref.value("type", "") == "point";
    if (found->referenceSet == "model" && side.ref.is_object() && !bodyEntity(side.ref) && !placed) {
      throw std::runtime_error(pathText(path) +
                               " shows its Model reference set, which holds its bodies only: show Entire Part to refer to its datums, points and curves");
    }
    if (found->set.is_object() && side.ref.is_object() && !placed) {
      const std::string named = " shows the reference set " + found->set.value("name", "") + ", which does not hold ";
      if (bodyEntity(side.ref)) {
        const kernel::Pick pick = side.view->pick(side.ref);
        for (const Body& body : side.view->bodies()) {
          if (&body.solid == pick.solid && !showsBody(*found, body)) {
            throw Inactive(pathText(path) + named + "body " + body.name);
          }
        }
      } else if (const auto feature = featureOf(side.ref); !feature || !showsFeature(*found, *feature)) {
        throw Inactive(pathText(path) + named + "this object");
      }
    }
    if (bodyEntity(side.ref) && side.view) {
      explainNested(occurrences, parts, *found, side.ref);
    }
  }
  return side;
}

Geo geoOf(const Side& side) {
  const Placement& at = side.occurrence->placement;
  Geo geo;
  if (side.ref.is_null()) {
    geo.kind = Geo::Kind::Component;
    geo.point = at.origin;
    return geo;
  }
  // The pieces a face was cut into lie in one surface, which is all a constraint reads.
  const kernel::Pick pick = side.view->pickSurface(side.ref);
  const char* notSupported = "a constraint takes a planar, cylindrical, conical or spherical face, a straight or circular edge, a vertex, a point or a datum";
  const auto fromEdge = [&](const kernel::EdgeGeometry& edge) {
    if (edge.kind == kernel::EdgeGeometry::Kind::Line) {
      geo.kind = Geo::Kind::Line;
    } else if (edge.kind == kernel::EdgeGeometry::Kind::Circle) {
      geo.kind = Geo::Kind::Circle;
      geo.radius = edge.radius;
    } else {
      throw std::runtime_error(notSupported);
    }
    geo.point = edge.point;
    geo.direction = edge.direction;
  };
  if (pick.solid != nullptr && pick.kind == kernel::EntityKind::Face) {
    const auto face = pick.solid->faceGeometry(pick.id);
    switch (face.kind) {
      case kernel::FaceGeometry::Kind::Plane:
        geo.kind = Geo::Kind::Plane;
        break;
      case kernel::FaceGeometry::Kind::Cylinder:
        geo.kind = Geo::Kind::Cylinder;
        geo.radius = face.radius;
        geo.hole = face.inward;
        break;
      case kernel::FaceGeometry::Kind::Cone:
        geo.kind = Geo::Kind::Line;
        break;
      case kernel::FaceGeometry::Kind::Sphere:
        geo.kind = Geo::Kind::Sphere;
        geo.radius = face.radius;
        geo.hole = face.inward;
        break;
      default:
        throw std::runtime_error(notSupported);
    }
    geo.point = face.point;
    geo.direction = face.direction;
  } else if (pick.solid != nullptr && pick.kind == kernel::EntityKind::Edge) {
    fromEdge(pick.solid->edgeGeometry(pick.id));
  } else if (pick.solid != nullptr) {
    geo.point = pick.solid->vertexPoint(pick.id);
  } else if (pick.curve != nullptr && pick.kind == kernel::EntityKind::Vertex) {
    geo.point = pick.curve->vertexPoint(pick.id);
  } else if (pick.curve != nullptr) {
    if (pick.id == 0 && pick.curve->edgeNames().size() != 1) {
      throw std::runtime_error("a curve made of several edges cannot be constrained as a whole: pick one of its edges");
    }
    fromEdge(pick.curve->edgeGeometry(pick.id != 0 ? pick.id : 1));
  } else if (pick.plane) {
    geo.kind = Geo::Kind::Plane;
    geo.point = pick.plane->origin;
    geo.direction = pick.plane->normal;
  } else if (pick.axis) {
    geo.kind = Geo::Kind::Line;
    geo.point = pick.axis->point;
    geo.direction = pick.axis->direction;
  } else {
    geo.point = pick.point;
  }
  geo.point = placePoint(at, geo.point);
  geo.direction = unit(placeDirection(at, geo.direction));
  return geo;
}

Json persistentReference(const Json& assembly, const Document& root, const Parts& parts, const Json& reference) {
  const auto occurrences = walk(assembly, root, parts);
  const Side side = sideOf(assembly, occurrences, parts, reference);
  Json result = {{"occurrence", side.occurrence->path}};
  if (!side.ref.is_null()) {
    result["ref"] = side.view->persistent(side.ref);
    // Resolved once, so that a reference that designates nothing is refused when it is made.
    side.view->pickSurface(result["ref"]);
  }
  return result;
}

double measuredSum(const Document& root, const Parts& parts, const Json& measure) {
  double sum = 0.0;
  for (const Json& term : measure.at("terms")) {
    const std::string what = term.at("what").get<std::string>();
    if (what != "body" && what != "bodies") {
      throw std::invalid_argument("only bodies of components are measured associatively");
    }
    const Json found = assembly::measure(what, root, parts, term.at("params"));
    const Json::json_pointer key(term.at("key").get<std::string>());
    if (!found.contains(key) || !found.at(key).is_number()) {
      throw std::runtime_error("this measurement gives no " + key.to_string());
    }
    sum += found.at(key).get<double>();
  }
  return sum;
}

Json measure(const std::string& what, const Document& root, const Parts& parts, const Json& params) {
  const Json& assembly = root.assembly();
  const auto occurrences = walk(assembly, root, parts);
  if (what == "body" && !params.contains("occurrences")) {
    std::vector<std::uint32_t> path;
    if (params.contains("occurrence")) {
      path = pathOf(params);
      if (!path.empty()) {
        sideOf(assembly, occurrences, parts, {{"occurrence", path}});
      }
    }
    return massOf(occurrences, parts, {path}, {""}, params);
  }
  if (what == "body" || what == "bodies") {
    std::vector<std::vector<std::uint32_t>> paths;
    std::vector<std::string> bodies;
    for (const Json& item : params.value("occurrences", Json::array())) {
      paths.push_back(pathOf(item));
      bodies.push_back(item.is_object() ? item.value("body", "") : "");
      sideOf(assembly, occurrences, parts, {{"occurrence", paths.back()}});
    }
    if (paths.empty()) {
      paths.emplace_back();
      bodies.emplace_back();
    }
    return massOf(occurrences, parts, paths, bodies, params);
  }
  if (what == "between") {
    Placed held;
    // The views own what the picks of the assembly's own geometry point to.
    std::vector<std::shared_ptr<const PartView>> views;
    return measureBetween(params, [&](const Json& reference) {
      const Side side = sideOf(assembly, occurrences, parts, reference);
      views.push_back(side.view);
      if (side.ref.is_null()) {
        throw std::invalid_argument("between whole components, measure.distance gives the least distance");
      }
      return placedPick(side, held);
    });
  }
  if (what != "distance" && what != "angle") {
    throw std::invalid_argument("across components, a distance, an angle, every measure between objects or the mass of bodies is measured");
  }
  const Side a = sideOf(assembly, occurrences, parts, params.at("a"));
  const Side b = sideOf(assembly, occurrences, parts, params.at("b"));
  const char* both = "is measured between two components, or between two faces, edges, vertices, points or datums";
  if (a.ref.is_null() != b.ref.is_null() || (what == "angle" && a.ref.is_null())) {
    throw std::invalid_argument(what == "angle" ? "an angle is measured between two faces, edges or datums" : std::string("a distance ") + both);
  }
  kernel::Distance distance;
  if (a.ref.is_null()) {
    if (a.occurrence->path.empty() || b.occurrence->path.empty()) {
      throw std::invalid_argument("the distance between two components needs the path of each");
    }
    const auto first = bodiesUnder(occurrences, parts, a.occurrence->path);
    const auto second = bodiesUnder(occurrences, parts, b.occurrence->path);
    if (first.empty() || second.empty()) {
      throw std::invalid_argument("a component without a body, or that shows its Empty reference set, has no distance to anything");
    }
    distance = kernel::distanceBetween(pointersTo(first), pointersTo(second));
  } else {
    Placed held;
    const kernel::Pick first = placedPick(a, held);
    const kernel::Pick second = placedPick(b, held);
    if (what == "angle") {
      return {{"angle", kernel::measureAngle(first, second)}};
    }
    distance = kernel::measureDistance(first, second);
  }
  return {{"distance", distance.value}, {"pointA", distance.a}, {"pointB", distance.b}};
}

namespace {

Json clearanceIn(const Json& assembly, const Document& root, const Parts& parts, const Json& params, bool pair, std::vector<Body>& bodies,
               const std::set<std::uint32_t>* moving = nullptr, std::optional<std::chrono::steady_clock::time_point> until = std::nullopt) {
  using Clock = std::chrono::steady_clock;
  const auto occurrences = walk(assembly, root, parts);
  const double zone = std::max(params.value("clearance", 0.0), 0.0);
  const double limit = std::clamp(params.value("timeLimit", 20.0), 0.0, 120.0);
  const bool keep = params.value("keepBodies", params.value("keepBody", false));
  const auto deadline = until ? *until : Clock::now() + std::chrono::duration_cast<Clock::duration>(std::chrono::duration<double>(limit));
  const auto remaining = [&] { return std::chrono::duration<double>(deadline - Clock::now()).count(); };

  struct Candidate {
    std::vector<std::uint32_t> path;
    std::vector<kernel::Solid> solids;
    Vec3 low{};
    Vec3 high{};
    double volume = 0.0;
  };
  std::vector<Candidate> candidates;
  const auto add = [&](const std::vector<std::uint32_t>& path, std::vector<kernel::Solid> solids) {
    if (solids.empty()) {
      return;
    }
    Candidate candidate{path, std::move(solids)};
    bool first = true;
    for (const kernel::Solid& solid : candidate.solids) {
      const auto box = solid.box();
      candidate.volume += solid.volume();
      for (std::size_t k = 0; k < 3; ++k) {
        candidate.low[k] = first ? box[0][k] : std::min(candidate.low[k], box[0][k]);
        candidate.high[k] = first ? box[1][k] : std::max(candidate.high[k], box[1][k]);
      }
      first = false;
    }
    candidates.push_back(std::move(candidate));
  };
  // Pairs left out of the analysis, or allowed to touch: each side a component and everything under it.
  struct Exception {
    std::vector<std::uint32_t> a;
    std::vector<std::uint32_t> b;
    bool touchingOnly = false;
  };
  std::vector<Exception> exceptions;
  if (!pair) {
    for (const Json& entry : params.value("exceptions", Json::array())) {
      const std::string allow = entry.value("allow", "ignore");
      if (allow != "ignore" && allow != "touching") {
        throw std::invalid_argument("an exception ignores a pair or allows it to touch: allow is ignore or touching");
      }
      // A path no longer in the assembly matches no pair: the set it was kept in outlives a deleted component.
      exceptions.push_back({pathOf(entry.at("a")), pathOf(entry.at("b")), allow == "touching"});
    }
  }
  // The empty path is the bodies of the assembly itself, not everything under it.
  const auto covers = [](const std::vector<std::uint32_t>& path, const std::vector<std::uint32_t>& side) { return side.empty() ? path.empty() : under(path, side); };
  const auto exceptionFor = [&](const std::vector<std::uint32_t>& a, const std::vector<std::uint32_t>& b) -> const Exception* {
    for (const Exception& exception : exceptions) {
      if ((covers(a, exception.a) && covers(b, exception.b)) || (covers(a, exception.b) && covers(b, exception.a))) {
        return &exception;
      }
    }
    return nullptr;
  };
  int excepted = 0;
  std::optional<std::vector<std::vector<std::uint32_t>>> chosen;
  if (pair) {
    for (const char* key : {"a", "b"}) {
      const Side side = sideOf(assembly, occurrences, parts, {{"occurrence", pathOf(params.at(key))}});
      if (side.occurrence->path.empty()) {
        throw std::invalid_argument("an interference is looked for between two components");
      }
      add(side.occurrence->path, bodiesUnder(occurrences, parts, side.occurrence->path));
    }
    if (candidates.size() != 2) {
      throw std::invalid_argument("a component without a body, or that shows its Empty reference set, interferes with nothing");
    }
  } else {
    if (params.contains("components")) {
      chosen.emplace();
      for (const Json& entry : params["components"]) {
        chosen->push_back(sideOf(assembly, occurrences, parts, {{"occurrence", pathOf(entry)}}).occurrence->path);
      }
    }
    // One candidate for each occurrence, a promoted body counted with the component it copies.
    std::vector<std::pair<std::vector<std::uint32_t>, std::vector<kernel::Solid>>> grouped;
    for (const Occurrence& occurrence : occurrences) {
      for (const Body& body : parts.view(occurrence.part)->bodies()) {
        if (!showsBody(occurrence, body)) {
          continue;
        }
        const auto stands = standsFor(occurrence, body);
        if (chosen && std::none_of(chosen->begin(), chosen->end(), [&](const auto& path) { return under(stands, path); })) {
          continue;
        }
        auto group = std::find_if(grouped.begin(), grouped.end(), [&](const auto& entry) { return entry.first == stands; });
        if (group == grouped.end()) {
          grouped.emplace_back(stands, std::vector<kernel::Solid>{});
          group = std::prev(grouped.end());
        }
        group->second.push_back(body.solid.placed(occurrence.placement));
      }
    }
    for (auto& [path, solids] : grouped) {
      add(path, std::move(solids));
    }
  }

  Json pairs = Json::array();
  Json unchecked = Json::array();
  int checked = 0;
  int apart = 0;
  bool complete = true;
  for (std::size_t i = 0; i < candidates.size(); ++i) {
    for (std::size_t j = i + 1; j < candidates.size(); ++j) {
      const Candidate& a = candidates[i];
      const Candidate& b = candidates[j];
      if (moving != nullptr && (a.path.empty() || b.path.empty() || moving->contains(a.path.front()) == moving->contains(b.path.front()))) {
        continue;
      }
      const Exception* exception = exceptionFor(a.path, b.path);
      if (exception != nullptr && !exception->touchingOnly) {
        ++excepted;
        continue;
      }
      // Boxes further apart than the clearance zone settle the pair without looking at its faces.
      bool boxesApart = false;
      for (std::size_t k = 0; k < 3; ++k) {
        boxesApart = boxesApart || a.low[k] > b.high[k] + zone + touching || b.low[k] > a.high[k] + zone + touching;
      }
      if (boxesApart && !pair) {
        ++apart;
        continue;
      }
      if (remaining() <= 0.0) {
        complete = false;
        unchecked.push_back({a.path, b.path});
        continue;
      }
      ++checked;
      double volume = 0.0;
      bool gaveUp = false;
      const std::size_t firstBody = bodies.size();
      for (const kernel::Solid& first : a.solids) {
        for (const kernel::Solid& second : b.solids) {
          if (boxesApart || gaveUp) {
            continue;
          }
          auto common = kernel::interferenceOf(first, second, std::max(remaining(), 0.01), keep);
          gaveUp = common.timedOut;
          volume += common.volume;
          if (common.body) {
            bodies.push_back({"interference:" + std::to_string(bodies.size() + 1), 0, std::move(*common.body), Json::array(), Json::object()});
          }
        }
      }
      if (gaveUp) {
        complete = false;
        bodies.erase(bodies.begin() + static_cast<std::ptrdiff_t>(firstBody), bodies.end());
        unchecked.push_back({a.path, b.path});
        continue;
      }
      Json entry = {{"a", a.path}, {"b", b.path}, {"volume", volume}};
      if (volume > 0.0) {
        entry["type"] = volume >= (1.0 - 1e-6) * std::min(a.volume, b.volume) ? "contained" : "hard";
        entry["distance"] = 0.0;
        if (bodies.size() > firstBody) {
          Json kept = Json::array();
          for (std::size_t body = firstBody; body < bodies.size(); ++body) {
            kept.push_back(body);
          }
          entry["bodies"] = std::move(kept);
        }
      } else {
        const auto distance = kernel::distanceBetween(pointersTo(a.solids), pointersTo(b.solids));
        entry["type"] = distance.value <= touching ? "touching" : distance.value < zone ? "soft" : "clear";
        entry["distance"] = distance.value;
        entry["pointA"] = distance.a;
        entry["pointB"] = distance.b;
      }
      if (pair) {
        entry["complete"] = true;
        return entry;
      }
      if (exception != nullptr && entry["type"] == "touching") {
        ++excepted;
      } else if (entry["type"] != "clear") {
        pairs.push_back(std::move(entry));
      }
    }
  }
  if (pair) {
    throw std::runtime_error("the comparison of the two components was given up after " + std::to_string(static_cast<int>(limit)) +
                             " seconds: their bodies are too intricate to be compared in that time");
  }
  Json unloaded = Json::array();
  {
    Json all = Json::array();
    std::vector<std::string> stack{root.identity()};
    collectUnloaded(assembly, parts, {}, stack, all);
    for (const Json& path : all) {
      const auto at = path.get<std::vector<std::uint32_t>>();
      if (!chosen || std::any_of(chosen->begin(), chosen->end(), [&](const auto& scope) { return under(at, scope); })) {
        unloaded.push_back(path);
      }
    }
  }
  return {{"pairs", std::move(pairs)}, {"checked", checked}, {"apart", apart}, {"complete", complete},
          {"unchecked", std::move(unchecked)}, {"unloaded", std::move(unloaded)}, {"clearance", zone}, {"candidates", candidates.size()}, {"excepted", excepted}};
}

}  // namespace

Json clearance(const Document& root, const Parts& parts, const Json& params, bool pair, std::vector<Body>& bodies) {
  return clearanceIn(root.assembly(), root, parts, params, pair, bodies);
}

Collisions collisions(const Json& assembly, const Document& root, const Parts& parts, const std::set<std::uint32_t>& moving,
                      std::chrono::steady_clock::time_point until) {
  std::vector<Body> unkept;
  const Json found = clearanceIn(assembly, root, parts, Json::object(), false, unkept, &moving, until);
  Collisions result;
  const auto other = [&](const Json& a, const Json& b) {
    const auto first = a.get<std::vector<std::uint32_t>>();
    const auto second = b.get<std::vector<std::uint32_t>>();
    return moving.contains(first.front()) ? second.front() : first.front();
  };
  for (const Json& pair : found.at("unchecked")) {
    result.unchecked.insert(other(pair[0], pair[1]));
  }
  for (const Json& entry : found.at("pairs")) {
    if (entry.value("volume", 0.0) <= 1e-7) {
      continue;
    }
    const auto a = entry.at("a").get<std::vector<std::uint32_t>>();
    const auto b = entry.at("b").get<std::vector<std::uint32_t>>();
    if (a.empty() || b.empty()) {
      continue;
    }
    result.hit.insert(other(entry.at("a"), entry.at("b")));
  }
  return result;
}

}  // namespace model::assembly
