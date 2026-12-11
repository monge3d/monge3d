// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <algorithm>
#include <cctype>
#include <stdexcept>

#include "assembly_internal.hpp"

// Arrangements and reference sets: see "Arrangements" and "Reference sets" in
// protocol/README.md.
//
// The `transform` and `suppressed` of a component, and the `slotKeys` fields of a constraint, always
// hold what the active arrangement gives: whatever solves, moves or measures reads them and knows
// nothing of arrangements. A component made individually positioned, or a constraint made arrangement
// specific, keeps one slot per arrangement under `arrangements`; the slot of the active arrangement
// is stale until another arrangement is used, when the fields are written back into it.

namespace model::assembly {

namespace {

constexpr std::array<const char*, 2> componentKeys{"transform", "suppressed"};
constexpr std::array<const char*, 4> slotKeys{"suppressed", "value", "flip", "aligned"};

std::string lowered(std::string text) {
  std::transform(text.begin(), text.end(), text.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
  return text;
}

Json slotOf(const Json& entry, bool component) {
  Json slot = Json::object();
  if (component) {
    for (const char* key : componentKeys) {
      slot[key] = entry.contains(key) ? entry[key] : Json(false);
    }
  } else {
    for (const char* key : slotKeys) {
      if (entry.contains(key)) {
        slot[key] = entry[key];
      }
    }
  }
  return slot;
}

bool flagged(const Json& entry, bool component) {
  return entry.value(component ? "individuallyPositioned" : "arrangementSpecific", false) && entry.contains("arrangements");
}

// Calls `apply(entry, isComponent)` for every component and constraint that keeps slots.
template <typename F>
void eachFlagged(Json& assembly, F apply) {
  for (const char* list : {"components", "constraints"}) {
    const bool component = std::string_view(list) == "components";
    for (Json& entry : assembly[list]) {
      if (flagged(entry, component)) {
        apply(entry, component);
      }
    }
  }
}

Json& arrangementIn(Json& assembly, std::uint32_t id) {
  for (Json& arrangement : assembly["arrangements"]) {
    if (arrangement.at("id").get<std::uint32_t>() == id) {
      return arrangement;
    }
  }
  throw std::invalid_argument("unknown arrangement " + std::to_string(id));
}

void checkArrangementName(const Json& assembly, const std::string& name, std::uint32_t self) {
  if (name.empty()) {
    throw std::invalid_argument("an arrangement needs a name");
  }
  for (const Json& arrangement : assembly["arrangements"]) {
    if (arrangement.at("id").get<std::uint32_t>() != self && lowered(arrangement.value("name", "")) == lowered(name)) {
      throw std::invalid_argument("there is already an arrangement named " + name);
    }
  }
}

bool listed(const Json& list, const Json& value) {
  return list.is_array() && std::find(list.begin(), list.end(), value) != list.end();
}

Json& setIn(Json& assembly, std::uint32_t id) {
  for (Json& set : assembly["referenceSets"]) {
    if (set.at("id").get<std::uint32_t>() == id) {
      return set;
    }
  }
  throw std::invalid_argument("unknown reference set " + std::to_string(id));
}

// A list of members, checked against the part: bodies by name, features by id, components by id.
Json membersFrom(const Json& given, const char* kind, Json& assembly, const Document& part) {
  Json members = Json::array();
  const auto add = [&](const Json& member) {
    if (!listed(members, member)) {
      members.push_back(member);
    }
  };
  for (const Json& entry : given) {
    const std::string what = kind;
    if (what == "bodies") {
      const std::string name = entry.is_number() ? std::to_string(entry.get<std::int64_t>()) : entry.get<std::string>();
      if (part.body(name) == nullptr) {
        throw std::invalid_argument("the part has no body named " + name);
      }
      add(name);
    } else if (what == "features") {
      const auto id = entry.get<std::uint32_t>();
      const auto& features = part.features();
      const auto found = std::find_if(features.begin(), features.end(), [&](const Feature& feature) { return feature.id == id; });
      if (found == features.end()) {
        throw std::invalid_argument("the part has no feature " + std::to_string(id));
      }
      // A body joins a set by its name: a feature is there for what it adds besides bodies.
      if (found->type != "sketch" && part.view()->madeBy(id).empty()) {
        throw std::invalid_argument("feature " + std::to_string(id) + " makes no datum, point, curve or sketch: add its bodies by name");
      }
      add(id);
    } else {
      const auto id = entry.get<std::uint32_t>();
      componentIn(assembly, id);
      add(id);
    }
  }
  return members;
}

}  // namespace

void ensureArrangements(Json& assembly) {
  if (!assembly.contains("arrangements") || !assembly["arrangements"].is_array() || assembly["arrangements"].empty()) {
    assembly["arrangements"] = Json::array({{{"id", 1}, {"name", "Arrangement 1"}}});
    assembly["nextArrangement"] = 2;
    assembly["activeArrangement"] = 1;
    assembly["defaultArrangement"] = 1;
  }
}

std::uint32_t activeArrangement(const Json& assembly) {
  return assembly.is_object() ? assembly.value("activeArrangement", 1U) : 1U;
}

std::uint32_t defaultArrangement(const Json& assembly) {
  return assembly.is_object() ? assembly.value("defaultArrangement", 1U) : 1U;
}

bool hasArrangement(const Json& assembly, std::uint32_t id) {
  if (!assembly.is_object() || !assembly.contains("arrangements")) {
    return id == 1;
  }
  const Json& list = assembly["arrangements"];
  return std::any_of(list.begin(), list.end(), [&](const Json& arrangement) { return arrangement.at("id") == id; });
}

Json arrangementsOf(const Json& assembly) {
  // Only what is read here is copied: the components of a big assembly would double the time of its description.
  const Json empty = assembly.is_object() ? Json() : emptyAssembly();
  const Json& from = assembly.is_object() ? assembly : empty;
  Json copy = Json::object();
  for (const char* key : {"arrangements", "nextArrangement", "activeArrangement", "defaultArrangement"}) {
    if (from.contains(key)) {
      copy[key] = from[key];
    }
  }
  ensureArrangements(copy);
  Json list = Json::array();
  for (const Json& arrangement : copy["arrangements"]) {
    const auto id = arrangement.at("id").get<std::uint32_t>();
    list.push_back({{"id", id}, {"name", arrangement.value("name", "")}, {"active", id == activeArrangement(copy)}, {"default", id == defaultArrangement(copy)}});
  }
  return list;
}

std::uint32_t usedArrangement(const Json& component, const Document* part) {
  if (part == nullptr) {
    return 1;
  }
  const Json& inner = part->assembly();
  if (component.contains("arrangement") && component["arrangement"].is_number_unsigned()) {
    const auto chosen = component["arrangement"].get<std::uint32_t>();
    if (hasArrangement(inner, chosen)) {
      return chosen;
    }
  }
  return defaultArrangement(inner);
}

const Json& arranged(const Json& assembly, std::uint32_t id, Json& holder) {
  if (!assembly.is_object() || id == activeArrangement(assembly)) {
    return assembly;
  }
  holder = assembly;
  const std::string key = std::to_string(id);
  eachFlagged(holder, [&](Json& entry, bool) {
    if (entry["arrangements"].contains(key)) {
      for (const auto& [field, value] : entry["arrangements"][key].items()) {
        entry[field] = value;
      }
    }
  });
  return holder;
}

void useArrangement(Json& assembly, std::uint32_t id) {
  ensureArrangements(assembly);
  arrangementIn(assembly, id);
  const std::string from = std::to_string(activeArrangement(assembly));
  const std::string to = std::to_string(id);
  eachFlagged(assembly, [&](Json& entry, bool component) {
    entry["arrangements"][from] = slotOf(entry, component);
    if (entry["arrangements"].contains(to)) {
      for (const auto& [field, value] : entry["arrangements"][to].items()) {
        entry[field] = value;
      }
    }
  });
  assembly["activeArrangement"] = id;
}

void setPerArrangement(Json& entry, const Json& assembly, bool component, bool on) {
  const char* flag = component ? "individuallyPositioned" : "arrangementSpecific";
  if (!on) {
    entry.erase(flag);
    entry.erase("arrangements");
    return;
  }
  if (flagged(entry, component)) {
    return;
  }
  Json copy = assembly;
  ensureArrangements(copy);
  entry[flag] = true;
  entry["arrangements"] = Json::object();
  for (const Json& arrangement : copy["arrangements"]) {
    entry["arrangements"][std::to_string(arrangement.at("id").get<std::uint32_t>())] = slotOf(entry, component);
  }
}

std::vector<std::uint32_t> individuallyPositioned(const Json& assembly) {
  std::vector<std::uint32_t> ids;
  for (const Json& component : assembly.value("components", Json::array())) {
    if (flagged(component, true)) {
      ids.push_back(component.at("id").get<std::uint32_t>());
    }
  }
  return ids;
}

Json changeArrangements(Json& assembly, const std::string& method, const Json& params) {
  ensureArrangements(assembly);
  if (method == "arrangement.create") {
    const auto id = assembly["nextArrangement"].get<std::uint32_t>();
    const auto from = params.value("from", activeArrangement(assembly));
    const std::string source = params.contains("from") ? arrangementIn(assembly, from).value("name", "") : "";
    const std::string name = params.value("name", source.empty() ? "Arrangement " + std::to_string(id) : source + " copy");
    checkArrangementName(assembly, name, 0);
    // New and Copy both start from where an arrangement has its components: the active one unless another is named.
    eachFlagged(assembly, [&](Json& entry, bool component) {
      const std::string key = std::to_string(from);
      entry["arrangements"][std::to_string(id)] =
          from != activeArrangement(assembly) && entry["arrangements"].contains(key) ? entry["arrangements"][key] : slotOf(entry, component);
    });
    assembly["arrangements"].push_back({{"id", id}, {"name", name}});
    assembly["nextArrangement"] = id + 1;
    return Json{{"id", id}};
  }
  const auto id = params.at("id").get<std::uint32_t>();
  Json& arrangement = arrangementIn(assembly, id);
  if (method == "arrangement.rename") {
    const auto name = params.at("name").get<std::string>();
    checkArrangementName(assembly, name, id);
    arrangement["name"] = name;
  } else if (method == "arrangement.setDefault") {
    assembly["defaultArrangement"] = id;
  } else if (method == "arrangement.remove") {
    if (assembly["arrangements"].size() == 1) {
      throw std::invalid_argument("an assembly keeps one arrangement at least");
    }
    if (id == activeArrangement(assembly)) {
      throw std::invalid_argument(arrangement.value("name", "") + " is the arrangement in use: use another one before deleting it");
    }
    Json& list = assembly["arrangements"];
    list.erase(std::remove_if(list.begin(), list.end(), [&](const Json& entry) { return entry.at("id") == id; }), list.end());
    if (defaultArrangement(assembly) == id) {
      assembly["defaultArrangement"] = activeArrangement(assembly);
    }
    eachFlagged(assembly, [&](Json& entry, bool) { entry["arrangements"].erase(std::to_string(id)); });
  } else {
    throw std::invalid_argument("unknown method " + method);
  }
  return Json::object();
}

Json namedSet(const Document* part, const Json& stored) {
  if (part == nullptr || !stored.is_number_unsigned() || !part->assembly().is_object()) {
    return nullptr;
  }
  for (const Json& set : part->assembly().value("referenceSets", Json::array())) {
    if (set.at("id") == stored) {
      return set;
    }
  }
  return nullptr;
}

Json modelSet(const Document* part) {
  if (part == nullptr || !part->assembly().is_object() || !part->assembly().contains("modelSet")) {
    return nullptr;
  }
  Json set = part->assembly()["modelSet"];
  set["name"] = "Model";
  return set;
}

bool setHolds(const Json& set, const char* kind, const Json& member) {
  if (!set.is_object()) {
    return true;
  }
  // Model lists what it leaves out, so that the bodies and components made later join it.
  if (const std::string out = std::string(kind) + "Out"; set.contains(out)) {
    return !listed(set[out], member);
  }
  return listed(set[kind], member);
}

std::string referenceSetKind(const Document* part, const Json& stored) {
  if (stored.is_string()) {
    return stored.get<std::string>();
  }
  // A set deleted from its part leaves the components that showed it with the default, Model.
  return namedSet(part, stored).is_object() ? "entire" : "model";
}

Json shownSet(const Document* part, const Json& stored) { return referenceSetKind(part, stored) == "model" ? modelSet(part) : namedSet(part, stored); }

Json referenceSetLabel(const Document* part, const Json& stored) {
  const Json set = namedSet(part, stored);
  return set.is_object() ? set.at("name") : Json(referenceSetKind(part, stored));
}

Json referenceSetFor(const Json& requested, const Document* part, const Json& current) {
  if (requested.is_string()) {
    auto name = lowered(requested.get<std::string>());
    if (name == "maintain") {
      return current.is_null() ? Json("model") : current;
    }
    if (name == "entirepart" || name == "entire part" || name == "entire") {
      return "entire";
    }
    if (name == "model" || name == "empty") {
      return name;
    }
  }
  if (part != nullptr && part->assembly().is_object()) {
    for (const Json& set : part->assembly().value("referenceSets", Json::array())) {
      if (set.at("id") == requested || (requested.is_string() && lowered(set.value("name", "")) == lowered(requested.get<std::string>()))) {
        return set.at("id");
      }
    }
  }
  throw std::invalid_argument("a reference set is model, entire or empty, or the name of one of the sets of its part: there is no set " +
                              (requested.is_string() ? requested.get<std::string>() : requested.dump()));
}

Json referenceSetAcross(const Document* from, const Document* to, const Json& stored) {
  const Json set = namedSet(from, stored);
  if (!set.is_object()) {
    return stored.is_string() ? stored : Json("model");
  }
  try {
    return referenceSetFor(set.at("name"), to, Json());
  } catch (const std::invalid_argument&) {
    return "model";
  }
}

namespace {

// Model is edited by what it leaves out; Entire Part and Empty are what their names say and are not edited.
Json changeModelSet(Json& assembly, const std::string& method, const Json& params, const Document& part) {
  const std::string which = lowered(params["id"].get<std::string>());
  if (which == "entire" || which == "entire part" || which == "entirepart") {
    throw std::invalid_argument("Entire Part always holds every object of the part: it cannot be edited");
  }
  if (which == "empty") {
    throw std::invalid_argument("Empty never holds anything: it cannot be edited");
  }
  if (which != "model") {
    throw std::invalid_argument("unknown reference set " + params["id"].get<std::string>());
  }
  if (method != "referenceSet.update") {
    throw std::invalid_argument("Model is a set every part has: it can be edited, not removed or made current");
  }
  if (params.contains("name")) {
    throw std::invalid_argument("Model keeps its name: make a set of your own to give it another");
  }
  if (params.contains("autoComponents")) {
    throw std::invalid_argument("Model takes the bodies and components made later by itself");
  }
  for (const char* kind : {"bodies", "features", "components"}) {
    if (params.contains(kind)) {
      throw std::invalid_argument("Model is edited by add and remove");
    }
  }
  const bool features = (params.contains("add") && params["add"].contains("features")) || (params.contains("remove") && params["remove"].contains("features"));
  if (features) {
    throw std::invalid_argument("Model holds bodies and components only: show Entire Part, or make a set of your own, for datums, points, curves and sketches");
  }
  Json model = assembly.value("modelSet", Json{{"bodiesOut", Json::array()}, {"componentsOut", Json::array()}});
  for (const char* kind : {"bodies", "components"}) {
    Json& out = model[std::string(kind) + "Out"];
    if (params.contains("remove") && params["remove"].contains(kind)) {
      for (const Json& member : membersFrom(params["remove"][kind], kind, assembly, part)) {
        if (!listed(out, member)) {
          out.push_back(member);
        }
      }
    }
    if (params.contains("add") && params["add"].contains(kind)) {
      for (const Json& member : membersFrom(params["add"][kind], kind, assembly, part)) {
        out.erase(std::remove(out.begin(), out.end(), member), out.end());
      }
    }
  }
  if (model["bodiesOut"].empty() && model["componentsOut"].empty()) {
    assembly.erase("modelSet");
  } else {
    assembly["modelSet"] = std::move(model);
  }
  return Json::object();
}

}  // namespace

Json changeReferenceSets(Json& assembly, const std::string& method, const Json& params, const Document& part) {
  if (!assembly.contains("referenceSets")) {
    assembly["referenceSets"] = Json::array();
    assembly["nextReferenceSet"] = 1;
  }
  const auto checkName = [&](const std::string& name, std::uint32_t self) {
    const std::string low = lowered(name);
    if (name.empty() || low == "model" || low == "entire" || low == "entire part" || low == "entirepart" || low == "empty" || low == "maintain") {
      throw std::invalid_argument("a reference set needs a name other than Model, Entire Part and Empty");
    }
    for (const Json& set : assembly["referenceSets"]) {
      if (set.at("id").get<std::uint32_t>() != self && lowered(set.value("name", "")) == low) {
        throw std::invalid_argument("the part already has a reference set named " + name);
      }
    }
  };
  const auto fill = [&](Json& set) {
    for (const char* kind : {"bodies", "features", "components"}) {
      if (params.contains(kind)) {
        set[kind] = membersFrom(params[kind], kind, assembly, part);
      }
      if (params.contains("add") && params["add"].contains(kind)) {
        for (const Json& member : membersFrom(params["add"][kind], kind, assembly, part)) {
          if (!listed(set[kind], member)) {
            set[kind].push_back(member);
          }
        }
      }
      if (params.contains("remove") && params["remove"].contains(kind)) {
        for (const Json& entry : params["remove"][kind]) {
          const Json member = std::string(kind) == "bodies" && entry.is_number() ? Json(std::to_string(entry.get<std::int64_t>())) : entry;
          Json& list = set[kind];
          list.erase(std::remove(list.begin(), list.end(), member), list.end());
        }
      }
    }
    if (params.contains("autoComponents")) {
      set["autoComponents"] = params["autoComponents"].get<bool>();
    }
  };
  if (params.contains("id") && params["id"].is_string()) {
    return changeModelSet(assembly, method, params, part);
  }
  if (method == "referenceSet.create") {
    const auto id = assembly["nextReferenceSet"].get<std::uint32_t>();
    const std::string name = params.value("name", "Reference Set " + std::to_string(id));
    checkName(name, 0);
    Json set = {{"id", id}, {"name", name}, {"bodies", Json::array()}, {"features", Json::array()}, {"components", Json::array()}, {"autoComponents", false}};
    fill(set);
    assembly["referenceSets"].push_back(std::move(set));
    assembly["nextReferenceSet"] = id + 1;
    return Json{{"id", id}};
  }
  if (method == "referenceSet.setCurrent") {
    if (params.contains("id") && !params["id"].is_null()) {
      setIn(assembly, params["id"].get<std::uint32_t>());
      assembly["currentReferenceSet"] = params["id"];
    } else {
      assembly.erase("currentReferenceSet");
    }
    return Json::object();
  }
  const auto id = params.at("id").get<std::uint32_t>();
  Json& set = setIn(assembly, id);
  if (method == "referenceSet.update") {
    if (params.contains("name")) {
      checkName(params["name"].get<std::string>(), id);
      set["name"] = params["name"];
    }
    fill(set);
  } else if (method == "referenceSet.remove") {
    Json& list = assembly["referenceSets"];
    list.erase(std::remove_if(list.begin(), list.end(), [&](const Json& entry) { return entry.at("id") == id; }), list.end());
    if (assembly.value("currentReferenceSet", Json()) == id) {
      assembly.erase("currentReferenceSet");
    }
  } else {
    throw std::invalid_argument("unknown method " + method);
  }
  return Json::object();
}

void joinNewComponents(const Json& before, Json& after) {
  if (!after.is_object() || !after.contains("referenceSets")) {
    return;
  }
  std::set<std::uint32_t> known;
  if (before.is_object()) {
    for (const Json& component : before.value("components", Json::array())) {
      known.insert(component.at("id").get<std::uint32_t>());
    }
  }
  for (const Json& component : after.value("components", Json::array())) {
    const auto id = component.at("id").get<std::uint32_t>();
    if (known.contains(id)) {
      continue;
    }
    for (Json& set : after["referenceSets"]) {
      if (set.value("autoComponents", false) && !listed(set["components"], Json(id))) {
        set["components"].push_back(id);
      }
    }
  }
}

bool setShowsBody(const Occurrence& occurrence, const std::string& body) {
  return occurrence.referenceSet != "empty" && setHolds(occurrence.set, "bodies", Json(body));
}

bool showsBody(const Occurrence& occurrence, const Body& body) { return !occurrence.promoted.contains(body.name) && setShowsBody(occurrence, body.name); }

bool showsFeature(const Occurrence& occurrence, std::uint32_t feature) {
  return occurrence.referenceSet == "entire" && (!occurrence.set.is_object() || listed(occurrence.set["features"], Json(feature)));
}

bool showsComponent(const Occurrence& occurrence, std::uint32_t component) {
  return setHolds(occurrence.set, "components", Json(component));
}

std::optional<std::uint32_t> featureOf(const Json& ref) {
  if (ref.contains("curve") && ref["curve"].is_number_unsigned()) {
    return ref["curve"].get<std::uint32_t>();
  }
  const std::string type = ref.value("type", "");
  if ((type == "feature" || type == "curve" || type == "point") && ref.contains("id") && ref["id"].is_number_unsigned()) {
    return ref["id"].get<std::uint32_t>();
  }
  return std::nullopt;
}

}  // namespace model::assembly
