// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "assembly_internal.hpp"

#include <algorithm>
#include <map>
#include <numbers>
#include <set>
#include <string_view>
#include <unordered_map>

// Component patterns and exploded views: where components are put by
// something other than their constraints, and where they are drawn.

namespace model::assembly {

namespace {

constexpr double degree = std::numbers::pi / 180.0;

Placement translation(const Vec3& by) {
  Placement placement;
  placement.origin = by;
  return placement;
}

// A turn about an axis, counter-clockwise seen against it, in degrees.
Placement rotation(const Vec3& point, const Vec3& direction, double angle) {
  const Vec3 axis = unit(direction);
  const double c = std::cos(angle * degree);
  const double s = std::sin(angle * degree);
  const auto turn = [&](const Vec3& v) { return v * c + cross(axis, v) * s + axis * (dot(axis, v) * (1.0 - c)); };
  Placement placement;
  placement.x = turn({1.0, 0.0, 0.0});
  placement.y = turn({0.0, 1.0, 0.0});
  placement.z = turn({0.0, 0.0, 1.0});
  placement.origin = point - turn(point);
  return placement;
}

double number(const Json& value, const Document& root, const std::string& what) {
  if (value.is_number()) {
    return value.get<double>();
  }
  if (value.is_string()) {
    return root.evaluate(value.get<std::string>());
  }
  throw std::invalid_argument(what + " is a number or a formula");
}

struct Spacing {
  int count = 1;
  double pitch = 0.0;
};

// `round` is the span after which an instance would land on the original, a full turn.
Spacing spacingOf(const Json& block, const Document& root, const std::optional<double>& round) {
  Spacing spacing;
  const double count = number(block.at("count"), root, "the count of a pattern");
  if (count < 1.0 || std::abs(count - std::round(count)) > 1e-9 || count > 1000.0) {
    throw std::invalid_argument("the count of a pattern is a whole number from 1 to 1000");
  }
  spacing.count = static_cast<int>(std::lround(count));
  const std::string method = block.value("spacing", "countAndPitch");
  if (method == "countAndPitch") {
    spacing.pitch = number(block.at("pitch"), root, "the pitch of a pattern");
  } else if (method == "countAndSpan") {
    const double span = number(block.at("span"), root, "the span of a pattern");
    const bool closes = round && std::abs(std::abs(span) - *round) < 1e-9;
    spacing.pitch = closes ? span / spacing.count : spacing.count > 1 ? span / (spacing.count - 1) : 0.0;
  } else {
    throw std::invalid_argument("the spacing of a component pattern is countAndPitch or countAndSpan");
  }
  if (spacing.count > 1 && !(std::abs(spacing.pitch) > 1e-9)) {
    throw std::invalid_argument("the instances of a pattern would all be in the same place");
  }
  return spacing;
}

Vec3 directionOf(const Json& source, const Json& assembly, const std::vector<Occurrence>& occurrences, const Parts& parts) {
  if (source.is_array()) {
    return unit({source.at(0).get<double>(), source.at(1).get<double>(), source.at(2).get<double>()});
  }
  const Geo geo = geoOf(sideOf(assembly, occurrences, parts, source));
  if (geo.kind == Geo::Kind::Point || geo.kind == Geo::Kind::Component || geo.kind == Geo::Kind::Sphere) {
    throw std::runtime_error("the direction of the pattern is not a line, a plane or an axis any more");
  }
  return geo.direction * (source.value("reverse", false) ? -1.0 : 1.0);
}

struct Placed {
  std::string label;
  std::array<int, 2> index{};
  Placement motion;
};

std::vector<Placed> layoutOf(const Json& pattern, const Json& assembly, const Document& root, const Parts& parts,
                             const std::vector<Occurrence>& occurrences) {
  std::vector<Placed> placed;
  const std::string layout = pattern.value("layout", "linear");
  const auto add = [&](int i, int j, const Placement& motion) {
    if (i != 0 || j != 0) {
      placed.push_back({std::to_string(i) + "," + std::to_string(j), {i, j}, motion});
    }
  };
  if (layout == "linear") {
    const Json& first = pattern.at("direction1");
    const Vec3 along1 = directionOf(first.at("direction"), assembly, occurrences, parts);
    const Spacing spacing1 = spacingOf(first, root, std::nullopt);
    Vec3 along2{};
    Spacing spacing2;
    if (pattern.contains("direction2")) {
      along2 = directionOf(pattern["direction2"].at("direction"), assembly, occurrences, parts);
      spacing2 = spacingOf(pattern["direction2"], root, std::nullopt);
    }
    for (int i = 0; i < spacing1.count; ++i) {
      for (int j = 0; j < spacing2.count; ++j) {
        add(i, j, translation(along1 * (i * spacing1.pitch) + along2 * (j * spacing2.pitch)));
      }
    }
  } else if (layout == "circular") {
    const Json& axis = pattern.at("axis");
    Vec3 point{};
    Vec3 direction{};
    if (axis.is_object() && axis.contains("direction") && !axis.contains("occurrence")) {
      point = axis.contains("point") ? Vec3{axis["point"].at(0).get<double>(), axis["point"].at(1).get<double>(), axis["point"].at(2).get<double>()} : Vec3{};
      direction = unit({axis["direction"].at(0).get<double>(), axis["direction"].at(1).get<double>(), axis["direction"].at(2).get<double>()});
    } else {
      const Geo geo = geoOf(sideOf(assembly, occurrences, parts, axis));
      if (geo.kind != Geo::Kind::Line && geo.kind != Geo::Kind::Cylinder && geo.kind != Geo::Kind::Circle) {
        throw std::runtime_error("the axis of the pattern is not an axis any more");
      }
      point = geo.point;
      direction = geo.direction;
    }
    const Spacing spacing = spacingOf(pattern.at("angular"), root, 360.0);
    for (int i = 1; i < spacing.count; ++i) {
      add(i, 0, rotation(point, direction, i * spacing.pitch));
    }
  } else if (layout == "reference") {
    // Follows a pattern feature of a part: what makes bolts follow a hole pattern.
    const Json& reference = pattern.at("reference");
    const Side side = sideOf(assembly, occurrences, parts, {{"occurrence", reference.at("occurrence")}});
    const auto featureId = reference.at("feature").get<std::uint32_t>();
    const Feature* feature = nullptr;
    for (const Feature& candidate : side.occurrence->document->features()) {
      feature = candidate.id == featureId ? &candidate : feature;
    }
    if (feature == nullptr) {
      throw std::runtime_error("the pattern feature the components follow no longer exists");
    }
    if (!feature->error.empty() || feature->suppressed || !feature->info.contains("layout")) {
      throw std::runtime_error("the pattern feature the components follow is not built: " +
                               (feature->error.empty() ? std::string("it is suppressed or is not a pattern") : feature->error));
    }
    const Placement& at = side.occurrence->placement;
    for (const Json& instance : feature->info["layout"]) {
      const Json& motion = instance.at("motion");
      Placement inPart = translation(motion.at("translation").get<Vec3>());
      if (motion.contains("axis")) {
        inPart = compose(inPart, rotation(motion["axis"].at("point").get<Vec3>(), motion["axis"].at("direction").get<Vec3>(), motion.at("angle").get<double>()));
      }
      add(instance.at("index").at(0).get<int>(), instance.at("index").at(1).get<int>(), compose(at, compose(inPart, inverse(at))));
    }
  } else {
    throw std::invalid_argument("a component pattern is linear, circular or reference");
  }
  return placed;
}

// Where each component stands in `components` of the assembly, by id: kept up to date as copies come and go, so
// that a pattern of a pattern of many copies does not look each one up from the start.
using Index = std::unordered_map<std::uint32_t, std::size_t>;

Index indexOf(const Json& components) {
  Index index;
  index.reserve(components.size());
  for (std::size_t k = 0; k < components.size(); ++k) {
    index.emplace(components[k].at("id").get<std::uint32_t>(), k);
  }
  return index;
}

const Json& memberOf(const Json& assembly, const Index& index, std::uint32_t id, const std::string& what) {
  const auto found = index.find(id);
  if (found == index.end()) {
    throw std::runtime_error("a component the " + what + " repeats is gone: a smaller count of its pattern took it");
  }
  return assembly.at("components")[found->second];
}

// What a pattern or a mirror repeats is checked on its originals: an instance may be suppressed alone.
void requireShown(const Json& component, const std::string& what) {
  if (!patterned(component) && component.value("suppressed", false)) {
    throw std::runtime_error(componentLabel(component) + ", which the " + what + " repeats, is suppressed");
  }
}

// A reference on a component that is deleted: said plainly, rather than as geometry not found.
void requirePresent(const Index& index, const Json& reference, const std::string& what, const std::string& remedy) {
  if (reference.is_object() && reference.contains("occurrence") && reference["occurrence"].is_array() && !reference["occurrence"].empty() &&
      !index.contains(reference["occurrence"][0].get<std::uint32_t>())) {
    throw std::runtime_error("the " + what + " was on a component that is deleted: " + remedy);
  }
}

// A copy a pattern or a mirror puts in the assembly: of which component, where, under which label.
struct Copy {
  std::string label;
  Json index;
  Placement placement;
  std::uint32_t member = 0;
  // A mirror into a new part: what the copy shows instead of the part of its source.
  Json part;
  std::string partName;
  std::string name;
};

const Json* patternOf(const Json& assembly, std::uint32_t id) {
  if (!assembly.is_object() || !assembly.contains("patterns")) {
    return nullptr;
  }
  for (const Json& pattern : assembly["patterns"]) {
    if (pattern.at("id").get<std::uint32_t>() == id) {
      return &pattern;
    }
  }
  return nullptr;
}

bool mirrorLayout(const Json& pattern) { return pattern.value("layout", "") == "mirror"; }

// The key of a source of a mirror, which the labels of its copies start with.
std::string sourceKey(const Json& source) {
  return source.contains("pattern") ? "p" + std::to_string(source["pattern"].get<std::uint32_t>()) : "c" + std::to_string(source.at("component").get<std::uint32_t>());
}

bool copyOf(const std::string& label, const std::string& key) { return label == key || label.starts_with(key + "/"); }

// A mirror's own part has faces of other names: the colours of the seed's faces follow only a copy of the same part.
constexpr std::array<const char*, 7> followedKeys{"referenceOnly", "color", "translucency", "font", "width", "visualMaterial", "faceDisplay"};

// Puts the copies in place, reusing the components already at their labels, and takes away those whose label is gone.
void placeCopies(Json& assembly, Json& pattern, const std::vector<Copy>& copies, Index& index) {
  const auto id = pattern.at("id").get<std::uint32_t>();
  std::map<std::string, std::uint32_t> existing;
  for (const Json& instance : pattern.value("instances", Json::array())) {
    existing[instance.at("label").get<std::string>()] = instance.at("component").get<std::uint32_t>();
  }
  // The ids of instances taken away by a smaller count, given back when their place returns: what refers to
  // them, a link or an explosion, finds them again.
  Json retired = pattern.value("retired", Json::object());
  Json instances = Json::array();
  std::set<std::uint32_t> kept;
  Json& components = assembly["components"];
  for (const Copy& copy : copies) {
    // Read before a copy is added: adding may move every component in memory.
    Json shown;
    std::string name;
    bool visible = true;
    {
      const Json& source = components[index.at(copy.member)];
      shown = {{"part", copy.part.is_null() ? source.at("part") : copy.part},
               {"partName", copy.part.is_null() ? source.value("partName", "") : copy.partName},
               {"referenceSet", source.value("referenceSet", Json("model"))}};
      for (const char* key : followedKeys) {
        if (source.contains(key) && (copy.part.is_null() || std::string_view(key) != "faceDisplay")) {
          shown[key] = source[key];
        }
      }
      name = copy.part.is_null() ? source.value("name", "") : copy.name;
      visible = source.value("visible", true);
    }
    const auto follow = [&](Json& entry) {
      for (const auto& [key, value] : shown.items()) {
        if (!entry.contains(key) || entry[key] != value) {
          entry[key] = value;
        }
      }
      for (const char* key : followedKeys) {
        if (!shown.contains(key)) {
          entry.erase(key);
        }
      }
    };
    const Json transform = placementToJson(copy.placement);
    std::uint32_t component = 0;
    if (const auto found = existing.find(copy.label); found != existing.end()) {
      component = found->second;
      const auto at = index.find(component);
      if (at == index.end()) {
        throw std::runtime_error("instance " + std::to_string(component) + " of the pattern is missing from the assembly");
      }
      Json& entry = components[at->second];
      follow(entry);
      if (entry["transform"] != transform) {
        entry["transform"] = transform;
      }
    } else {
      if (retired.contains(copy.label)) {
        component = retired[copy.label].get<std::uint32_t>();
        retired.erase(copy.label);
      } else {
        component = assembly.at("nextComponent").get<std::uint32_t>();
        assembly["nextComponent"] = component + 1;
      }
      Json entry = {{"id", component}, {"name", name}, {"transform", transform}, {"suppressed", false}, {"visible", visible}, {"pattern", id}};
      follow(entry);
      components.push_back(std::move(entry));
      index[component] = components.size() - 1;
    }
    kept.insert(component);
    Json instance = {{"label", copy.label}, {"component", component}};
    if (!copy.index.is_null()) {
      instance["index"] = copy.index;
    }
    instances.push_back(std::move(instance));
  }
  for (const auto& [label, component] : existing) {
    if (!kept.contains(component)) {
      retired[label] = component;
    }
  }
  if (retired.empty()) {
    pattern.erase("retired");
  } else {
    pattern["retired"] = std::move(retired);
  }
  pattern["instances"] = std::move(instances);
  // An instance whose place is gone goes, with the constraints that referred to it.
  std::set<std::uint32_t> gone;
  for (const Json& c : components) {
    if (patterned(c) && c["pattern"] == id && !kept.contains(c.at("id").get<std::uint32_t>())) {
      gone.insert(c.at("id").get<std::uint32_t>());
    }
  }
  if (gone.empty()) {
    return;
  }
  components.erase(std::remove_if(components.begin(), components.end(), [&](const Json& c) { return gone.contains(c.at("id").get<std::uint32_t>()); }),
                   components.end());
  index = indexOf(components);
  Json& constraints = assembly["constraints"];
  constraints.erase(std::remove_if(constraints.begin(), constraints.end(),
                                   [&](const Json& constraint) {
                                     for (const char* key : {"a", "b", "a2", "b2", "axis"}) {
                                       if (constraint.contains(key) && constraint[key].is_object() && constraint[key].contains("occurrence") &&
                                           !constraint[key]["occurrence"].empty() && gone.contains(constraint[key]["occurrence"][0].get<std::uint32_t>())) {
                                         return true;
                                       }
                                     }
                                     return false;
                                   }),
                    constraints.end());
}

std::vector<Copy> mirrorCopies(const Json& assembly, const Json& mirror, const Document& root, const Parts& parts, const Index& index) {
  const Json& plane = mirror.at("plane");
  Vec3 origin{};
  Vec3 normal{};
  if (plane.value("type", "") == "frame") {
    origin = plane.at("frame").at("origin").get<Vec3>();
    normal = plane["frame"].at("normal").get<Vec3>();
  } else {
    requirePresent(index, plane, "plane of the mirror", "delete the mirror, keeping its copies or not, and mirror again");
    const auto occurrences = walk(assembly, root, parts);
    const Geo geo = geoOf(sideOf(assembly, occurrences, parts, plane));
    if (geo.kind != Geo::Kind::Plane) {
      throw std::runtime_error("the plane of the mirror is not a plane any more");
    }
    origin = geo.point;
    normal = geo.direction;
  }
  normal = unit(normal);
  std::vector<Copy> copies;
  // Two sources may bring one component, a pattern and a pattern it carries: the first copies it.
  std::set<std::uint32_t> copied;
  for (const Json& source : mirror.at("sources")) {
    const std::string key = sourceKey(source);
    const bool whole = source.contains("pattern");
    const std::vector<std::uint32_t> members = whole ? patternMembers(assembly, source["pattern"].get<std::uint32_t>())
                                                     : std::vector<std::uint32_t>{source.at("component").get<std::uint32_t>()};
    const Json& hands = source.at("hands");
    for (const std::uint32_t member : members) {
      if (!copied.insert(member).second) {
        continue;
      }
      const Json& from = memberOf(assembly, index, member, "mirror");
      requireShown(from, "mirror");
      const std::string shown = from.at("part").get<std::string>();
      if (!hands.contains(shown)) {
        throw std::runtime_error(componentLabel(from) +
                                 " shows a part this mirror has no plane of symmetry or opposite hand for, since it was replaced: delete the mirror and mirror again");
      }
      const Json& hand = hands[shown];
      Copy copy{whole ? key + "/" + std::to_string(member) : key, Json(), mirroredPlacement(placementFrom(from.at("transform")), hand.at("local"), origin, normal), member};
      if (hand.value("type", "reuse") != "reuse") {
        copy.part = hand.at("part");
        copy.partName = hand.value("partName", "");
        copy.name = mirror.value("prefix", "mirror_") + from.value("name", "");
      }
      copies.push_back(std::move(copy));
    }
  }
  return copies;
}

std::vector<Copy> patternCopies(Json& assembly, Json& pattern, const Document& root, const Parts& parts, const Index& index) {
  const std::string remedy = "edit the pattern and pick another";
  for (const char* key : {"direction1", "direction2"}) {
    if (pattern.contains(key) && pattern[key].contains("direction")) {
      requirePresent(index, pattern[key]["direction"], "direction of the pattern", remedy);
    }
  }
  if (pattern.contains("axis")) {
    requirePresent(index, pattern["axis"], "axis of the pattern", remedy);
  }
  if (pattern.contains("reference")) {
    requirePresent(index, pattern["reference"], "pattern feature the components follow", remedy);
  }
  std::vector<std::uint32_t> members;
  const bool whole = pattern.contains("of");
  if (whole) {
    members = patternMembers(assembly, pattern["of"].get<std::uint32_t>());
    if (members.empty()) {
      throw std::runtime_error("the pattern it repeats has no component left");
    }
    for (const std::uint32_t member : members) {
      requireShown(memberOf(assembly, index, member, "pattern"), "pattern");
    }
    // The seed only names the component picked in the dialog among those carried; a smaller count of the
    // carried pattern may take it away, and the first of them stands for it then.
    if (std::find(members.begin(), members.end(), pattern.at("seed").get<std::uint32_t>()) == members.end()) {
      pattern["seed"] = members.front();
    }
  } else {
    const Json& seed = memberOf(assembly, index, pattern.at("seed").get<std::uint32_t>(), "pattern");
    if (seed.value("suppressed", false)) {
      throw std::runtime_error(componentLabel(seed) + ", which the pattern repeats, is suppressed");
    }
    members.push_back(seed.at("id").get<std::uint32_t>());
  }
  // Walked again for each pattern that follows geometry: it may follow an instance that an earlier one has just
  // added or moved. A linear pattern along fixed vectors reads no occurrence.
  const auto fixedVector = [&](const char* key) { return !pattern.contains(key) || pattern[key].value("direction", Json()).is_array(); };
  const bool alongVectors = pattern.value("layout", "linear") == "linear" && fixedVector("direction1") && fixedVector("direction2");
  const auto occurrences = alongVectors ? std::vector<Occurrence>() : walk(assembly, root, parts);
  std::vector<Placement> at;
  at.reserve(members.size());
  for (const std::uint32_t member : members) {
    at.push_back(placementFrom(assembly["components"][index.at(member)].at("transform")));
  }
  std::vector<Copy> copies;
  for (const Placed& place : layoutOf(pattern, assembly, root, parts, occurrences)) {
    for (std::size_t k = 0; k < members.size(); ++k) {
      copies.push_back({whole ? place.label + "/" + std::to_string(members[k]) : place.label, Json(place.index), compose(place.motion, at[k]), members[k]});
    }
  }
  return copies;
}

}  // namespace

bool patterned(const Json& component) { return component.contains("pattern") && component["pattern"].is_number_unsigned(); }

bool mirrorCopy(const Json& assembly, const Json& component) {
  if (!patterned(component)) {
    return false;
  }
  const Json* pattern = patternOf(assembly, component["pattern"].get<std::uint32_t>());
  return pattern != nullptr && mirrorLayout(*pattern);
}

std::string copyRefusal(const Json& assembly, const Json& component, const std::string& mirror, const std::string& pattern) {
  return componentLabel(component) + (mirrorCopy(assembly, component) ? " is a copy of a mirror: " + mirror : " is an instance of a component pattern: " + pattern);
}

Placement mirroredPlacement(const Placement& placed, const Json& local, const Vec3& origin, const Vec3& normal) {
  const Vec3 point = local.at("point").get<Vec3>();
  const Vec3 across = unit(local.at("normal").get<Vec3>());
  const auto map = [&](const Vec3& u) {
    const Vec3 inPart = u - across * (2.0 * dot(u - point, across));
    const Vec3 w = placePoint(placed, inPart);
    return w - normal * (2.0 * dot(w - origin, normal));
  };
  const Vec3 at = map({0.0, 0.0, 0.0});
  return placementFrom(placementToJson(Placement{at, map({1.0, 0.0, 0.0}) - at, map({0.0, 1.0, 0.0}) - at, map({0.0, 0.0, 1.0}) - at}));
}

std::vector<std::uint32_t> patternMembers(const Json& assembly, std::uint32_t id) {
  const Json* pattern = patternOf(assembly, id);
  if (pattern == nullptr) {
    throw std::runtime_error("the pattern it repeats no longer exists");
  }
  std::vector<std::uint32_t> members;
  if (!mirrorLayout(*pattern)) {
    if (pattern->contains("of")) {
      const auto of = (*pattern)["of"].get<std::uint32_t>();
      // Ids grow in the order patterns are made and followed: what is repeated is already in place, and no
      // pattern repeats itself through another.
      if (of >= id) {
        throw std::runtime_error("a pattern repeats a pattern made before it");
      }
      members = patternMembers(assembly, of);
    } else {
      members.push_back(pattern->at("seed").get<std::uint32_t>());
    }
  }
  for (const Json& instance : pattern->value("instances", Json::array())) {
    members.push_back(instance.at("component").get<std::uint32_t>());
  }
  return members;
}

Json applyPatterns(Json& assembly, const Document& root, const Parts& parts) {
  Json problems = Json::object();
  if (!assembly.is_object() || !assembly.contains("patterns")) {
    return problems;
  }
  Index index = indexOf(assembly["components"]);
  for (Json& pattern : assembly["patterns"]) {
    const auto id = pattern.at("id").get<std::uint32_t>();
    try {
      const std::vector<Copy> copies = mirrorLayout(pattern) ? mirrorCopies(assembly, pattern, root, parts, index) : patternCopies(assembly, pattern, root, parts, index);
      placeCopies(assembly, pattern, copies, index);
    } catch (const kernel::GeometryFault&) {
      throw;
    } catch (const MinimallyLoaded&) {
      // Its instances stay where they were saved.
      continue;
    } catch (const std::exception& reason) {
      problems[std::to_string(id)] = reason.what();
    }
  }
  return problems;
}

Removed removePatterns(Json& assembly, std::set<std::uint32_t> components, std::set<std::uint32_t> patterns, bool keepInstances) {
  std::set<std::uint32_t> freed;
  const auto release = [&](std::uint32_t component) {
    if (keepInstances) {
      freed.insert(component);
    } else {
      components.insert(component);
    }
  };
  std::set<std::uint32_t> done;
  if (assembly.contains("patterns")) {
    bool changed = true;
    while (changed) {
      changed = false;
      for (Json& pattern : assembly["patterns"]) {
        const auto id = pattern.at("id").get<std::uint32_t>();
        if (done.contains(id)) {
          continue;
        }
        bool goes = patterns.contains(id);
        if (!goes && mirrorLayout(pattern)) {
          // A mirror loses the sources that go, and their copies; it goes when it has none left.
          Json sources = Json::array();
          for (const Json& source : pattern.at("sources")) {
            const bool lost = source.contains("pattern") ? patterns.contains(source["pattern"].get<std::uint32_t>())
                                                         : components.contains(source.at("component").get<std::uint32_t>());
            if (!lost) {
              sources.push_back(source);
              continue;
            }
            const std::string key = sourceKey(source);
            Json instances = Json::array();
            for (const Json& instance : pattern.value("instances", Json::array())) {
              if (copyOf(instance.at("label").get<std::string>(), key)) {
                release(instance.at("component").get<std::uint32_t>());
              } else {
                instances.push_back(instance);
              }
            }
            pattern["instances"] = std::move(instances);
            changed = true;
          }
          pattern["sources"] = std::move(sources);
          goes = pattern["sources"].empty();
        } else if (!goes) {
          // A pattern that carries another goes with it alone: its seed only names one of what it carries.
          goes = pattern.contains("of") ? patterns.contains(pattern["of"].get<std::uint32_t>()) : components.contains(pattern.at("seed").get<std::uint32_t>());
        }
        if (goes) {
          done.insert(id);
          patterns.insert(id);
          for (const Json& instance : pattern.value("instances", Json::array())) {
            release(instance.at("component").get<std::uint32_t>());
          }
          changed = true;
        }
      }
    }
    Json& list = assembly["patterns"];
    list.erase(std::remove_if(list.begin(), list.end(), [&](const Json& p) { return done.contains(p.at("id").get<std::uint32_t>()); }), list.end());
  }
  Json& all = assembly["components"];
  all.erase(std::remove_if(all.begin(), all.end(), [&](const Json& c) { return components.contains(c.at("id").get<std::uint32_t>()); }), all.end());
  for (Json& component : all) {
    if (freed.contains(component.at("id").get<std::uint32_t>())) {
      component.erase("pattern");
    }
  }
  return {std::move(components), std::move(freed), std::move(done)};
}

Json explosionState(const Json& assembly, const Document& root, const Parts& parts, std::uint32_t explosion) {
  const Json* found = nullptr;
  const Json none = Json::array();
  for (const Json& entry : assembly.is_object() && assembly.contains("explosions") ? assembly["explosions"] : none) {
    found = entry.at("id").get<std::uint32_t>() == explosion ? &entry : found;
  }
  if (found == nullptr) {
    throw std::invalid_argument("unknown explosion " + std::to_string(explosion));
  }
  std::map<std::vector<std::uint32_t>, Placement> offsets;
  for (const Json& offset : found->value("offsets", Json::array())) {
    offsets[offset.at("occurrence").get<std::vector<std::uint32_t>>()] = placementFrom(offset.at("transform"));
  }
  const auto drawnOf = [&](const Occurrence& occurrence) {
    Placement drawn = occurrence.placement;
    // The deepest offset first, so that an offset of a subassembly carries what is under it.
    for (std::size_t length = occurrence.path.size(); length >= 1; --length) {
      const std::vector<std::uint32_t> prefix(occurrence.path.begin(), occurrence.path.begin() + static_cast<std::ptrdiff_t>(length));
      if (const auto offset = offsets.find(prefix); offset != offsets.end()) {
        drawn = compose(offset->second, drawn);
      }
    }
    return drawn;
  };
  const auto occurrences = walk(assembly, root, parts);
  Json listed = Json::array();
  for (const Occurrence& occurrence : occurrences) {
    listed.push_back({{"path", occurrence.path}, {"matrix", matrixOf(drawnOf(occurrence))}});
  }
  Json lines = Json::array();
  for (const Json& line : found->value("tracelines", Json::array())) {
    const auto path = line.at("occurrence").get<std::vector<std::uint32_t>>();
    const auto occurrence = std::find_if(occurrences.begin(), occurrences.end(), [&](const Occurrence& o) { return o.path == path; });
    if (occurrence == occurrences.end()) {
      continue;
    }
    const Vec3 point = line.at("point").get<Vec3>();
    lines.push_back({{"id", line.at("id")},
                     {"occurrence", path},
                     {"points", Json::array({placePoint(occurrence->placement, point), placePoint(drawnOf(*occurrence), point)})}});
  }
  return {{"id", explosion}, {"name", found->value("name", "")}, {"occurrences", std::move(listed)}, {"tracelines", std::move(lines)},
          {"offsets", found->value("offsets", Json::array())}};
}

Json autoExplode(const Json& assembly, const Document& root, const Parts& parts, const Json& params) {
  const double distance = params.at("distance").is_string() ? root.evaluate(params["distance"].get<std::string>()) : params["distance"].get<double>();
  const auto occurrences = walk(assembly, root, parts);
  std::vector<std::vector<std::uint32_t>> chosen;
  if (params.contains("components")) {
    for (const Json& entry : params["components"]) {
      chosen.push_back(entry.is_array() ? entry.get<std::vector<std::uint32_t>>() : std::vector<std::uint32_t>{entry.get<std::uint32_t>()});
    }
  } else {
    for (const Occurrence& occurrence : occurrences) {
      if (occurrence.path.size() == 1) {
        chosen.push_back(occurrence.path);
      }
    }
  }
  // The middle of the box around the bodies under each component.
  std::vector<std::pair<std::vector<std::uint32_t>, Vec3>> centres;
  for (const auto& path : chosen) {
    const Side side = sideOf(assembly, occurrences, parts, {{"occurrence", path}});
    bool any = false;
    Vec3 low{};
    Vec3 high{};
    for (const Occurrence& occurrence : occurrences) {
      if (occurrence.path.size() < path.size() || !std::equal(path.begin(), path.end(), occurrence.path.begin())) {
        continue;
      }
      for (const Body& body : parts.view(occurrence.part)->bodies()) {
        const auto box = body.solid.placed(occurrence.placement).box();
        for (std::size_t k = 0; k < 3; ++k) {
          low[k] = any ? std::min(low[k], box[0][k]) : box[0][k];
          high[k] = any ? std::max(high[k], box[1][k]) : box[1][k];
        }
        any = true;
      }
    }
    centres.emplace_back(path, any ? (low + high) * 0.5 : side.occurrence->placement.origin);
  }
  if (centres.empty()) {
    throw std::invalid_argument("there is no component to explode");
  }
  Json moves = Json::array();
  if (params.contains("direction")) {
    // Spread along the direction, in the order the components come along it; the first stays.
    const Json& d = params["direction"];
    const Vec3 along = unit({d.at(0).get<double>(), d.at(1).get<double>(), d.at(2).get<double>()});
    std::stable_sort(centres.begin(), centres.end(), [&](const auto& a, const auto& b) { return dot(a.second, along) < dot(b.second, along); });
    for (std::size_t rank = 0; rank < centres.size(); ++rank) {
      moves.push_back({{"occurrence", centres[rank].first}, {"translation", along * (distance * static_cast<double>(rank))}});
    }
    return moves;
  }
  // Away from the middle of them all.
  Vec3 middle{};
  for (const auto& [path, centre] : centres) {
    middle = middle + centre * (1.0 / static_cast<double>(centres.size()));
  }
  for (const auto& [path, centre] : centres) {
    const Vec3 away = centre - middle;
    moves.push_back({{"occurrence", path}, {"translation", norm(away) > 1e-9 ? unit(away) * distance : Vec3{0.0, 0.0, distance}}});
  }
  return moves;
}

}  // namespace model::assembly
