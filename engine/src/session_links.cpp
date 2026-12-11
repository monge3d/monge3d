// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "protocol/session.hpp"

#include <algorithm>
#include <array>
#include <cctype>
#include <chrono>
#include <cmath>
#include <functional>
#include <map>
#include <set>
#include <stdexcept>
#include <string>
#include <utility>

#include "assembly_internal.hpp"
#include "features.hpp"
#include "protocol/wire.hpp"
#include "session_parts.hpp"

// Working in the context of an assembly: the work part, WAVE links between
// parts, new components made in place, and mirrored components.

namespace protocol {

using model::Json;
using assembly::Placement;
using assembly::Vec3;
using assembly::operator+;
using assembly::operator-;
using assembly::operator*;

namespace {

// A solid's text past its first line, the header of `Solid::toText`.
std::string pastHeader(const Json& text) {
  if (!text.is_string()) {
    return text.dump();
  }
  const auto& whole = text.get_ref<const std::string&>();
  return whole.substr(std::min(whole.find('\n'), whole.size()));
}

// Whether two copies of linked geometry hold the same solids and curves. The header of a solid's text
// changed (size and checksum added) with nothing after it: a link written before must not count as
// changed on its first refresh, which would replay its part and mark it modified.
bool sameGeometry(const Json& kept, const Json& now) {
  if (!kept.is_object() || !now.is_object() || !kept.contains("solids") || !now.contains("solids") || !kept["solids"].is_array() ||
      !now["solids"].is_array() || kept["solids"].size() != now["solids"].size()) {
    return kept == now;
  }
  for (std::size_t k = 0; k < kept["solids"].size(); ++k) {
    if (pastHeader(kept["solids"][k]) != pastHeader(now["solids"][k])) {
      return false;
    }
  }
  Json keptRest = kept;
  Json nowRest = now;
  keptRest.erase("solids");
  nowRest.erase("solids");
  return keptRest == nowRest;
}

kernel::Frame placedFrame(const Placement& p, const kernel::Frame& frame) {
  return {assembly::placePoint(p, frame.origin), assembly::placeDirection(p, frame.x), assembly::placeDirection(p, frame.y),
          assembly::placeDirection(p, frame.normal)};
}

Json frameJson(const kernel::Frame& frame) { return {{"origin", frame.origin}, {"x", frame.x}, {"y", frame.y}, {"normal", frame.normal}}; }

std::vector<std::uint32_t> pathFrom(const Json& source) {
  if (source.is_number_unsigned()) {
    return {source.get<std::uint32_t>()};
  }
  if (!source.is_array()) {
    throw std::invalid_argument("a component is designated by its path: the ids of the components that lead to it");
  }
  return source.get<std::vector<std::uint32_t>>();
}

const std::set<std::string>& linkKinds() {
  static const std::set<std::string> kinds{"body", "mirrorBody", "face", "curve", "sketch", "datum", "point"};
  return kinds;
}

// The keys under which nothing is a reference to geometry the work part sees.
bool opaque(const std::string& key) { return key == "entities" || key == "constraints" || key == "content" || key == "link" || key == "source"; }

// How long the search for a plane of symmetry of one part may take before the part is mirrored into a new one.
constexpr double symmetrySeconds = 2.0;

// A plane through a point that a part is symmetric about: through the centre of
// its bodies, square to one of their principal axes or of its own axes. None
// when the search fails or runs out of time: the part is then mirrored into a new part.
std::optional<std::pair<Vec3, Vec3>> symmetryOf(const model::Document& part) {
  const auto& bodies = part.bodies();
  if (bodies.empty()) {
    return std::nullopt;
  }
  const auto end = std::chrono::steady_clock::now() + std::chrono::duration_cast<std::chrono::steady_clock::duration>(std::chrono::duration<double>(symmetrySeconds));
  double total = 0.0;
  Vec3 centre{};
  std::vector<Vec3> normals;
  std::vector<kernel::MassProperties> properties;
  for (const model::Body& body : bodies) {
    properties.push_back(body.solid.massProperties());
    const kernel::MassProperties& mass = properties.back();
    if (!(mass.volume > 0.0)) {
      return std::nullopt;
    }
    total += mass.volume;
    centre = centre + mass.centroid * mass.volume;
    if (normals.empty()) {
      normals.assign(mass.principalAxes.begin(), mass.principalAxes.end());
    }
  }
  centre = centre * (1.0 / total);
  for (const Vec3& axis : {Vec3{1.0, 0.0, 0.0}, Vec3{0.0, 1.0, 0.0}, Vec3{0.0, 0.0, 1.0}}) {
    normals.push_back(axis);
  }
  // The image of a body's mass properties in a plane: the reflection of its centroid, and R I R with R = 1 - 2 n n.
  const auto imageMatches = [](const kernel::MassProperties& a, const kernel::MassProperties& b, const Vec3& point, const Vec3& normal) {
    const double size = std::cbrt(a.volume);
    if (std::abs(a.volume - b.volume) > 1e-6 * a.volume || std::abs(a.area - b.area) > 1e-6 * a.area) {
      return false;
    }
    const Vec3 c = a.centroid;
    const Vec3 mirrored = c - normal * (2.0 * assembly::dot(c - point, normal));
    if (assembly::norm(mirrored - b.centroid) > 1e-6 * size) {
      return false;
    }
    double scale = 0.0;
    for (std::size_t k = 0; k < 3; ++k) {
      scale = std::max(scale, std::abs(a.inertia[k][k]));
    }
    for (std::size_t i = 0; i < 3; ++i) {
      for (std::size_t j = 0; j < 3; ++j) {
        // (R I R)_ij = I_ij - 2 n_i (n I)_j - 2 (I n)_i n_j + 4 n_i n_j (n I n)
        double nI_j = 0.0;
        double In_i = 0.0;
        double nIn = 0.0;
        for (std::size_t k = 0; k < 3; ++k) {
          nI_j += normal[k] * a.inertia[k][j];
          In_i += a.inertia[i][k] * normal[k];
          for (std::size_t l = 0; l < 3; ++l) {
            nIn += normal[k] * a.inertia[k][l] * normal[l];
          }
        }
        const double image = a.inertia[i][j] - 2.0 * normal[i] * nI_j - 2.0 * In_i * normal[j] + 4.0 * normal[i] * normal[j] * nIn;
        if (std::abs(image - b.inertia[i][j]) > 1e-6 * scale) {
          return false;
        }
      }
    }
    return true;
  };
  std::vector<Vec3> tried;
  for (const Vec3& candidate : normals) {
    const Vec3 normal = assembly::unit(candidate);
    if (std::any_of(tried.begin(), tried.end(), [&](const Vec3& done) { return std::abs(std::abs(assembly::dot(done, normal)) - 1.0) < 1e-9; })) {
      continue;
    }
    tried.push_back(normal);
    const kernel::Frame plane = kernel::planeFrame(centre, normal);
    bool symmetric = true;
    for (std::size_t a = 0; a < bodies.size() && symmetric; ++a) {
      bool matched = false;
      std::optional<kernel::Solid> image;
      for (std::size_t b = 0; b < bodies.size() && !matched; ++b) {
        if (!imageMatches(properties[a], properties[b], centre, normal)) {
          continue;
        }
        const double left = std::chrono::duration<double>(end - std::chrono::steady_clock::now()).count();
        if (left <= 0.0) {
          return std::nullopt;
        }
        try {
          if (!image) {
            image = bodies[a].solid.mirrored(plane, "");
          }
          const kernel::Interference common = kernel::interferenceOf(bodies[b].solid, *image, left, false);
          if (common.timedOut) {
            return std::nullopt;
          }
          matched = common.volume >= (1.0 - 1e-6) * properties[a].volume;
        } catch (const kernel::GeometryFault&) {
          throw;
        } catch (const std::exception&) {
          matched = false;
        }
      }
      symmetric = matched;
    }
    if (symmetric) {
      return std::pair{centre, normal};
    }
  }
  return std::nullopt;
}

}  // namespace

std::optional<Session::WorkContext> Session::workContext(std::uint32_t displayed) {
  const auto found = workParts_.find(displayed);
  if (found == workParts_.end() || found->second.empty()) {
    return std::nullopt;
  }
  const model::Document& root = document(displayed);
  const SessionParts parts(*this);
  for (const assembly::Occurrence& occurrence : assembly::walk(root.assembly(), root, parts)) {
    if (occurrence.path == found->second) {
      return WorkContext{displayed, occurrence.path, parts.idOf(occurrence.part), occurrence.placement};
    }
  }
  workParts_.erase(found);
  throw std::runtime_error("the work part is no longer shown in the assembly: the assembly itself is the work part again");
}

Json Session::workPartJson(std::uint32_t displayed) {
  const auto found = workParts_.find(displayed);
  if (found != workParts_.end() && !found->second.empty()) {
    const model::Document& root = document(displayed);
    const SessionParts parts(*this);
    for (const assembly::Occurrence& occurrence : assembly::walk(root.assembly(), root, parts)) {
      if (occurrence.path == found->second) {
        const std::uint32_t doc = parts.idOf(occurrence.part);
        return {{"occurrence", occurrence.path}, {"doc", doc}, {"part", occurrence.part}, {"matrix", assembly::matrixOf(occurrence.placement)}};
      }
    }
  }
  Json result = {{"occurrence", Json::array()}, {"doc", displayed}, {"part", document(displayed).identity()},
                 {"matrix", assembly::matrixOf(Placement{})}};
  // Kept until a call to the work part is refused for it: reading the state must not let the next feature land in the assembly unsaid.
  if (found != workParts_.end() && !found->second.empty()) {
    result["lost"] = found->second;
  }
  return result;
}

Json Session::callInWorkPart(const std::string& method, const Json& params, const WorkContext& context) {
  const Json made = params.value("params", Json::object());
  if (params.value("type", "") == "assemblyCut" || (made.is_object() && (made.value("promote", false) || made.value("cutTool", false)))) {
    throw std::invalid_argument("promoted bodies and assembly cuts belong to the displayed assembly: make it the work part again");
  }
  Json given = params;
  given["doc"] = context.doc;
  model::Document& work = document(context.doc);
  const std::size_t steps = work.steps();
  context_ = context;
  try {
    const bool changes = method == "feature.add" || method == "feature.update";
    if (given.contains("params") && (changes || method == "feature.preview" || method == "feature.direction")) {
      const std::uint32_t edited = method == "feature.update" ? given.value("id", 0U) : 0U;
      given["params"] = inContext(context, given["params"], changes, edited);
    }
    Json result = call(method, given);
    context_.reset();
    // The links made for the feature and the feature are one step of undo.
    work.joinSteps(steps);
    if (result.is_object()) {
      result["doc"] = context.doc;
    }
    return result;
  } catch (...) {
    context_.reset();
    if (work.steps() > steps) {
      work.revertTo(steps);
      touched(context.doc);
    }
    throw;
  }
}

Json Session::inContext(const WorkContext& context, Json params, bool link, std::uint32_t edited) {
  const SessionParts parts(*this);
  const model::Document& root = document(context.assembly);
  const auto occurrences = assembly::walk(root.assembly(), root, parts);
  const Placement back = assembly::inverse(context.placement);
  // Plain coordinates are the work part's; `relativeTo` and the WCS read the displayed part, as WCS does.
  const kernel::Frame wcs = placedFrame(back, root.wcs());
  const kernel::Frame absolute = placedFrame(back, kernel::Frame{});
  std::map<std::string, std::uint32_t> made;

  // `single` when the reference stands where one body goes, a target: a whole component of several bodies is not one.
  const auto relinked = [&](const Json& node, bool single) -> Json {
    std::vector<std::uint32_t> path;
    Json inner;
    if (node.contains("assemblyId")) {
      const Json persistent = assembly::persistentReference(root.assembly(), root, parts, node);
      path = persistent.at("occurrence").get<std::vector<std::uint32_t>>();
      inner = persistent.value("ref", Json());
    } else {
      path = pathFrom(node.at("occurrence"));
      inner = node.value("ref", Json());
    }
    if (path == context.path) {
      if (inner.is_null()) {
        throw std::invalid_argument("the work part as a whole is not a reference: name one of its bodies");
      }
      return inner;
    }
    const auto found = std::find_if(occurrences.begin(), occurrences.end(), [&](const assembly::Occurrence& o) { return o.path == path; });
    if (found == occurrences.end()) {
      assembly::sideOf(root.assembly(), occurrences, parts, {{"occurrence", path}});
      throw std::invalid_argument("there is no such component");
    }
    if (!link) {
      throw std::invalid_argument("geometry of another component is linked into the work part when the feature is made, not for a preview");
    }
    const auto view = parts.view(found->part);
    if (inner.is_object() && inner.contains("id") && inner.value("type", "") != "feature" && inner.value("type", "") != "curve") {
      inner = view->persistent(inner);
    }
    const std::string type = inner.is_object() ? inner.value("type", "") : "";
    const auto identity = [&](std::initializer_list<const char*> keys) {
      Json kept = Json::object();
      for (const char* key : keys) {
        if (inner.contains(key)) {
          kept[key] = inner[key];
        }
      }
      return kept;
    };
    std::string kind;
    Json source;
    // What stands for the linked geometry in the work part, given the id of the link.
    std::function<Json(std::uint32_t)> replacement;
    const auto asFeature = [&](std::uint32_t id) {
      Json out = {{"type", "feature"}, {"id", id}};
      if (inner.contains("reverse")) {
        out["reverse"] = inner["reverse"];
      }
      return out;
    };
    if (inner.is_null()) {
      kind = "body";
      const std::size_t count = view->bodies().size();
      if (single && count > 1) {
        throw std::invalid_argument("component " + Json(path).dump() + " has " + std::to_string(count) +
                                    " bodies and this takes one: pick one of its bodies");
      }
      // A link of several bodies names them `<link>:1`, `<link>:2`...: a list of bodies takes them all.
      replacement = [count](std::uint32_t id) {
        if (count <= 1) {
          return Json(std::to_string(id));
        }
        Json names = Json::array();
        for (std::size_t k = 1; k <= count; ++k) {
          names.push_back(std::to_string(id) + ":" + std::to_string(k));
        }
        return names;
      };
    } else if (type == "face") {
      kind = "face";
      source = Json::array({identity({"type", "name", "body"})});
      replacement = [inner](std::uint32_t id) {
        Json out = inner;
        out["name"] = "link:" + std::to_string(id) + ":" + inner.at("name").get<std::string>();
        out["body"] = std::to_string(id);
        return out;
      };
    } else if ((type == "edge" || type == "vertex") && inner.contains("curve")) {
      kind = "curve";
      source = {{"type", "curve"}, {"id", inner["curve"]}};
      replacement = [inner](std::uint32_t id) {
        Json out = inner;
        out["curve"] = id;
        return out;
      };
    } else if (type == "edge") {
      kind = "curve";
      source = identity({"type", "name", "body"});
      replacement = [inner](std::uint32_t id) {
        Json out = inner;
        out.erase("name");
        out.erase("body");
        out["type"] = "curve";
        out["id"] = id;
        return out;
      };
    } else if (type == "vertex" || type == "point") {
      kind = "point";
      source = inner;
      replacement = asFeature;
    } else if (type == "curve") {
      kind = "curve";
      source = {{"type", "curve"}, {"id", inner.at("id")}};
      replacement = [inner](std::uint32_t id) {
        Json out = inner;
        out["id"] = id;
        return out;
      };
    } else if (type == "datum") {
      kind = "datum";
      source = identity({"type", "name"});
      replacement = asFeature;
    } else if (type == "feature") {
      const std::string what = view->madeBy(inner.at("id").get<std::uint32_t>());
      source = {{"type", what == "curve" ? "curve" : "feature"}, {"id", inner["id"]}};
      if (what == "curve" || what == "system") {
        kind = what == "curve" ? "curve" : "datum";
        replacement = [inner](std::uint32_t id) {
          Json out = inner;
          out["id"] = id;
          return out;
        };
      } else if (what == "point" || what == "plane" || what == "axis") {
        kind = what == "point" ? "point" : "datum";
        replacement = asFeature;
      } else {
        throw std::invalid_argument("feature " + inner["id"].dump() + " of that component is not a point, a curve or a datum");
      }
    } else {
      throw std::invalid_argument("this geometry of another component cannot be used in the work part" +
                                  (type == "sketch" ? std::string(": link the sketch first, with a waveLink of kind sketch") : std::string()));
    }
    const std::string key = kind + Json(path).dump() + source.dump();
    auto [entry, fresh] = made.emplace(key, 0);
    if (fresh) {
      Json request = {{"kind", kind}, {"source", {{"occurrence", path}, {"ref", source}}}};
      const Json prepared = prepareLink(context.doc, request, nullptr);
      model::Document& work = document(context.doc);
      // A link already made of the same geometry, earlier than the feature edited, serves again.
      const auto same = [&](const model::Feature& feature) {
        if (feature.type != "waveLink" || feature.suppressed || !feature.error.empty() || feature.params.value("kind", "body") != kind ||
            feature.params.value("promote", false) || feature.params.value("cutTool", false) ||
            !feature.params.value("associative", true) || feature.params.value("fixed", false) ||
            feature.params.value("positionIndependent", false) || !feature.params.contains("link")) {
          return false;
        }
        const Json& stored = feature.params["link"];
        static constexpr std::array<const char*, 5> keys{"assembly", "from", "to", "part", "ref"};
        return std::all_of(keys.begin(), keys.end(), [&](const char* key) { return stored.value(key, Json()) == prepared["link"].value(key, Json()); }) &&
               !stored.contains("plane");
      };
      std::uint32_t reused = 0;
      for (const model::Feature& feature : work.features()) {
        if (feature.id == edited) {
          break;
        }
        reused = reused == 0 && same(feature) ? feature.id : reused;
      }
      if (reused != 0) {
        entry->second = reused;
      } else {
        entry->second = work.add("waveLink", prepared);
        // Appended, the link would come after the feature edited, which could not use it.
        if (edited != 0) {
          const auto& features = work.features();
          const auto at = [&](std::uint32_t id) {
            return std::find_if(features.begin(), features.end(), [&](const model::Feature& f) { return f.id == id; }) - features.begin();
          };
          if (at(entry->second) > at(edited)) {
            work.reorder(entry->second, edited, false);
          }
        }
      }
    }
    return replacement(entry->second);
  };

  const auto reference = [](const Json& node) { return node.is_object() && (node.contains("occurrence") || node.contains("assemblyId")); };
  std::function<void(Json&)> visit = [&](Json& node) {
    if (node.is_array()) {
      Json spread = Json::array();
      for (Json& child : node) {
        if (reference(child) && child.value("ref", Json()).is_null() && !child.contains("assemblyId")) {
          const Json linked = relinked(child, false);
          for (const Json& name : linked.is_array() ? linked : Json::array({linked})) {
            spread.push_back(name);
          }
          continue;
        }
        visit(child);
        spread.push_back(std::move(child));
      }
      node = std::move(spread);
      return;
    }
    if (!node.is_object()) {
      return;
    }
    if (reference(node)) {
      node = relinked(node, true);
      return;
    }
    if (node.contains("relativeTo") && node["relativeTo"].is_string()) {
      const auto to = node["relativeTo"].get<std::string>();
      if (to == "displayed" || to == "wcs") {
        node.erase("relativeTo");
        node["frame"] = frameJson(to == "wcs" ? wcs : absolute);
      }
    }
    if (node.value("type", "") == "wcs") {
      const bool reverse = node.value("reverse", false);
      if (node.contains("axis")) {
        const auto name = node["axis"].get<std::string>();
        node = {{"type", "vector"}, {"direction", name == "X" ? wcs.x : name == "Y" ? wcs.y : wcs.normal}, {"point", wcs.origin}};
      } else {
        node = {{"type", "frame"}, {"frame", frameJson(model::replay::systemPlane(wcs, node.value("plane", "XY")))}};
      }
      if (reverse) {
        node["reverse"] = true;
      }
      return;
    }
    for (auto& [key, child] : node.items()) {
      if (!opaque(key)) {
        visit(child);
      }
    }
  };
  visit(params);
  return params;
}

Json Session::prepareLink(std::uint32_t docId, const Json& given, const Json* stored) {
  const SessionParts parts(*this);
  const model::Document& holder = document(docId);
  Json result = stored != nullptr ? *stored : Json::object();
  Json link = stored != nullptr && stored->contains("link") ? (*stored)["link"] : Json::object();
  for (const auto& [key, value] : given.items()) {
    if (key != "link") {
      result[key] = value;
    }
  }
  const std::string kind = result.value("kind", "body");
  if (!linkKinds().contains(kind)) {
    throw std::invalid_argument("a link copies a body, a mirrored body, faces, a curve, a sketch, a datum or a point: unknown kind " + kind);
  }
  if (given.contains("source")) {
    std::uint32_t assemblyId = 0;
    std::vector<std::uint32_t> from;
    if (context_ && context_->doc == docId) {
      assemblyId = context_->assembly;
      from = context_->path;
    } else if (given.contains("assembly")) {
      assemblyId = given["assembly"].get<std::uint32_t>();
      from = pathFrom(given.at("from"));
    } else if (link.contains("assembly") && parts.idOf(link["assembly"].get<std::string>()) != 0) {
      assemblyId = parts.idOf(link["assembly"].get<std::string>());
      from = link.at("from").get<std::vector<std::uint32_t>>();
    } else if (holder.assembly().is_object() && !holder.assembly().value("components", Json::array()).empty()) {
      // An assembly that is its own work part links geometry of its components into itself.
      assemblyId = docId;
    } else {
      throw std::invalid_argument("a link is made in an assembly: give the assembly and the component that shows this part (from), "
                                  "or make the link with this part as the work part");
    }
    const model::Document& root = document(assemblyId);
    const auto occurrences = assembly::walk(root.assembly(), root, parts);
    const auto at = [&](const std::vector<std::uint32_t>& path) -> const assembly::Occurrence& {
      const auto found = std::find_if(occurrences.begin(), occurrences.end(), [&](const assembly::Occurrence& o) { return o.path == path; });
      if (found == occurrences.end()) {
        assembly::sideOf(root.assembly(), occurrences, parts, {{"occurrence", path}});
        throw std::invalid_argument("there is no such component in the assembly");
      }
      return *found;
    };
    if (at(from).part != holder.identity()) {
      throw std::invalid_argument("the component the link is made from does not show the part that is to hold it");
    }
    Json source = given["source"];
    if (source.is_object() && source.contains("assemblyId")) {
      source = assembly::persistentReference(root.assembly(), root, parts, source);
    }
    const auto path = pathFrom(source.at("occurrence"));
    const assembly::Occurrence& to = at(path);
    if (path == from) {
      throw std::invalid_argument("that geometry is the part's own: it needs no link");
    }
    if (to.part == holder.identity()) {
      throw std::invalid_argument("a part cannot link to its own geometry through another of its components");
    }
    // A part that already takes geometry from this one, directly or not, cannot give it any: neither would settle.
    std::set<std::string> reached;
    std::vector<std::string> pending{to.part};
    while (!pending.empty()) {
      const std::string next = pending.back();
      pending.pop_back();
      if (next == holder.identity()) {
        throw std::invalid_argument("the part linked from takes geometry from this part already, directly or through its own links");
      }
      if (const model::Document* part = parts.find(next); part != nullptr && reached.insert(next).second) {
        for (const std::string& further : assembly::linkSources(*part)) {
          pending.push_back(further);
        }
      }
    }
    const auto view = parts.view(to.part);
    Json ref = source.value("ref", Json());
    if (kind == "body" || kind == "mirrorBody") {
      const auto nameOf = [](const Json& entry) {
        return entry.is_object() ? entry.at("name").get<std::string>()
                                 : entry.is_number_unsigned() ? std::to_string(entry.get<std::uint32_t>()) : entry.get<std::string>();
      };
      if (ref.is_array()) {
        Json names = Json::array();
        for (const Json& entry : ref) {
          names.push_back(nameOf(entry));
        }
        ref = std::move(names);
      } else if (!ref.is_null()) {
        ref = nameOf(ref);
      }
    } else if (kind == "face") {
      Json faces = Json::array();
      for (const Json& entry : ref.is_array() ? ref : Json::array({ref})) {
        faces.push_back(view->persistent(entry));
      }
      ref = std::move(faces);
    } else if (kind != "sketch" && ref.is_object()) {
      ref = view->persistent(ref);
    } else if (ref.is_null()) {
      throw std::invalid_argument("a link of kind " + kind + " needs the geometry it copies: give it as the ref of its source");
    }
    if (kind == "body" && (result.value("promote", false) || result.value("cutTool", false))) {
      // The names are kept, so that a body added to the part later is neither promoted nor renames those promoted.
      Json shown = Json::array();
      for (const model::Body& body : view->bodies()) {
        const bool named = ref.is_null() || ref == Json(body.name) || (ref.is_array() && std::find(ref.begin(), ref.end(), Json(body.name)) != ref.end());
        if (named && assembly::setShowsBody(to, body.name)) {
          shown.push_back(body.name);
        }
      }
      if (shown.empty() || (!ref.is_null() && shown.size() != (ref.is_array() ? ref.size() : 1))) {
        throw std::invalid_argument(ref.is_null() ? "component " + Json(path).dump() + " shows no body"
                                                  : "component " + Json(path).dump() + " does not show every body named: it has no such body, or its reference set leaves it out");
      }
      ref = std::move(shown);
    }
    link = {{"assembly", root.identity()}, {"from", from}, {"to", path}, {"part", to.part}, {"ref", std::move(ref)}};
    if (kind == "mirrorBody") {
      const Json& plane = given.at("plane");
      link["plane"] = plane.value("type", "") == "frame" ? Json{{"frame", plane.at("frame")}}
                                                         : assembly::persistentReference(root.assembly(), root, parts, plane);
    }
    for (const char* key : {"source", "assembly", "from", "plane"}) {
      result.erase(key);
    }
  } else if (stored == nullptr) {
    throw std::invalid_argument("a link needs its source: a reference to geometry of another component");
  }
  if (result.value("promote", false) || result.value("cutTool", false)) {
    if (kind != "body") {
      throw std::invalid_argument("a promoted body copies bodies: its kind is body");
    }
    if (result.value("positionIndependent", false)) {
      throw std::invalid_argument("a promoted body stands where its component stands: it cannot be made position independent");
    }
    if (!link.value("from", Json::array()).empty() || link.value("assembly", "") != holder.identity()) {
      throw std::invalid_argument("a promoted body is made in the assembly that shows the component, with that assembly as the work part");
    }
  }
  const model::Document* source = link.contains("part") ? parts.find(link["part"].get<std::string>()) : nullptr;
  if (!result.value("fixed", false)) {
    link.erase("timestamp");
  } else if (!link.contains("timestamp") && source != nullptr) {
    link["timestamp"] = source->lastFeatureId();
  }
  result["link"] = link;
  if (result.value("associative", true) || !link.contains("geometry")) {
    const assembly::LinkOutcome outcome = assembly::linkGeometry(result, holder.identity(), parts);
    if (outcome.state != "upToDate") {
      throw std::runtime_error("the link cannot be made: " + outcome.message);
    }
    link["geometry"] = outcome.geometry;
    link["state"] = "upToDate";
    link.erase("message");
  }
  result["link"] = std::move(link);
  return result;
}

namespace {

// Whether part `reader` reads expressions of part `source`, directly or through other parts loaded.
bool readsExpressionsOf(const std::map<std::uint32_t, model::Document>& documents, const std::string& reader, const std::string& source) {
  std::set<std::string> reached;
  std::vector<std::string> pending{reader};
  while (!pending.empty()) {
    const std::string next = pending.back();
    pending.pop_back();
    if (next == source) {
      return true;
    }
    if (!reached.insert(next).second) {
      continue;
    }
    for (const auto& [id, document] : documents) {
      if (document.identity() == next) {
        for (const model::InterpartReference& reference : document.interpartReferences()) {
          pending.push_back(reference.identity);
        }
      }
    }
  }
  return false;
}

// The name an expression of the source has, told apart without regard to case; empty when it has none.
std::string sourceName(const model::Expressions& values, const std::string& expression) {
  if (values.contains(expression)) {
    return expression;
  }
  for (const model::Expression& known : values.table()) {
    if (model::Expressions::sameName(known.name, expression)) {
      return known.name;
    }
  }
  return {};
}

}  // namespace

std::vector<model::InterpartReference> Session::interpartFor(std::uint32_t doc, const std::string& formula) const {
  const model::Document& holder = documents_.at(doc);
  std::vector<model::InterpartReference> found;
  for (const std::string& name : model::Expressions::references(formula)) {
    if (!model::Expressions::isInterpart(name)) {
      continue;
    }
    const auto [partName, expression] = model::Expressions::interpartOf(name);
    std::vector<const model::Document*> named;
    for (const auto& [id, document] : documents_) {
      if (document.name() == partName) {
        named.push_back(&document);
      }
    }
    // A reference held is kept while the name still stands for its part, or for no part loaded: the source renamed or closed.
    const auto held = std::find_if(holder.interpartReferences().begin(), holder.interpartReferences().end(), [&](const model::InterpartReference& r) {
      return r.part == partName && model::Expressions::sameName(r.expression, expression) &&
             (named.empty() || std::any_of(named.begin(), named.end(), [&](const model::Document* d) { return d->identity() == r.identity; }));
    });
    if (held != holder.interpartReferences().end()) {
      continue;
    }
    if (named.size() > 1) {
      throw std::invalid_argument("two parts loaded are named " + partName + ": the reference to one of them cannot be read");
    }
    if (named.empty()) {
      throw std::invalid_argument("no part named " + partName + " is loaded: an expression of another part is read from a part of the session");
    }
    const model::Document* source = named.front();
    if (source == &holder) {
      throw std::invalid_argument(std::string("part ").append(partName).append(" is this part: its expression ").append(expression).append(" is written without the part name"));
    }
    const model::Expressions values = source->expressionValues();
    const std::string read = sourceName(values, expression);
    if (read.empty()) {
      throw std::invalid_argument(std::string("part ").append(partName).append(" has no expression named ").append(expression));
    }
    if (const std::string error = values.errorOf(read); !error.empty()) {
      throw std::runtime_error(std::string("expression ").append(expression).append(" of part ").append(partName).append(" has no value: ").append(error));
    }
    if (readsExpressionsOf(documents_, source->identity(), holder.identity())) {
      throw std::invalid_argument("part " + partName + " reads expressions of this part already, directly or through other parts: "
                                  "neither value would settle");
    }
    found.push_back({partName, source->identity(), expression, values.valueOf(read), "upToDate", "", values.lengthOf(read)});
  }
  return found;
}

model::Json Session::renameExpression(std::uint32_t doc, const std::string& from, const std::string& to) {
  model::Document& source = documents_.at(doc);
  source.renameExpression(from, to);
  touched(doc);
  auto& renames = renames_[doc];
  renames.erase(renames.upper_bound(source.steps()), renames.end());
  renames[source.steps()] = {from, to};
  const RenameFollowed follow = followRename(doc, from, to, true);
  model::Json result = {{"followed", follow.followed.size()}};
  if (!follow.unseen.empty()) {
    result["warning"] = std::to_string(follow.unseen.size()) + (follow.unseen.size() == 1 ? " file is" : " files are") +
                        " not loaded: one that uses " + from + " still uses the old name";
  }
  return result;
}

Session::RenameFollowed Session::followRename(std::uint32_t doc, const std::string& from, const std::string& to, bool undoable) {
  const std::string identity = documents_.at(doc).identity();
  std::set<std::string> loaded;
  for (const auto& [id, document] : documents_) {
    loaded.insert(document.identity());
  }
  RenameFollowed result;
  for (auto& [id, document] : documents_) {
    bool follows = false;
    if (id != doc) {
      follows = document.followRenamedSource(identity, from, to, undoable);
    }
    if (!document.assembly().is_object() || !document.assembly().contains("components")) {
      if (follows) {
        result.followed.push_back(id);
      }
      continue;
    }
    model::Json next = document.assembly();
    bool deforms = false;
    for (model::Json& component : next["components"]) {
      const std::string part = component.value("part", "");
      if (!part.empty() && !loaded.contains(part)) {
        result.unseen.insert(part);
      }
      if (part != identity || !component.contains("deform") || !component["deform"].is_array()) {
        continue;
      }
      for (model::Json& entry : component["deform"]) {
        if (entry.value("name", "") == from) {
          entry["name"] = to;
          deforms = true;
        }
      }
    }
    if (deforms) {
      if (undoable) {
        document.setAssembly(std::move(next));
      } else {
        document.settleAssembly(std::move(next));
      }
    }
    if (follows || deforms) {
      result.followed.push_back(id);
    }
  }
  // Touched once the walk is over: a refresh may change what the session holds.
  for (const std::uint32_t id : result.followed) {
    touched(id);
  }
  return result;
}

void Session::followUndoneRename(std::uint32_t doc, std::size_t steps, bool undone) {
  const auto renames = renames_.find(doc);
  if (renames == renames_.end()) {
    return;
  }
  const auto rename = renames->second.find(steps);
  if (rename == renames->second.end()) {
    return;
  }
  auto [from, to] = rename->second;
  if (undone) {
    std::swap(from, to);
  }
  // The step may be another change made after the rename was undone: the files are only taken from a name the part
  // no longer has to one it now has, which never breaks a reference.
  const std::vector<model::Expression> held = documents_.at(doc).expressions();
  const auto holds = [&](const std::string& name) {
    return std::any_of(held.begin(), held.end(), [&](const model::Expression& expression) { return expression.name == name; });
  };
  if (holds(from) || !holds(to)) {
    return;
  }
  followRename(doc, from, to, false);
}

std::set<std::string> Session::updateInterpart() {
  std::map<std::string, std::uint32_t> byIdentity;
  for (const auto& [id, document] : documents_) {
    byIdentity[document.identity()] = id;
  }
  // Sources before the parts that read them. A cycle is refused when a reference is made, but an undo or a part
  // opened later may close one: its references keep their values, read again only once the cycle is broken.
  std::vector<std::uint32_t> order;
  std::set<std::uint32_t> placed;
  std::set<std::uint32_t> visiting;
  std::function<void(std::uint32_t)> place = [&](std::uint32_t id) {
    if (placed.contains(id) || !visiting.insert(id).second) {
      return;
    }
    for (const model::InterpartReference& reference : documents_.at(id).interpartReferences()) {
      if (const auto source = byIdentity.find(reference.identity); source != byIdentity.end()) {
        place(source->second);
      }
    }
    visiting.erase(id);
    placed.insert(id);
    order.push_back(id);
  };
  for (const auto& [id, document] : documents_) {
    place(id);
  }
  std::set<std::string> changed;
  for (const std::uint32_t id : order) {
    model::Document& document = documents_.at(id);
    if (document.interpartReferences().empty()) {
      continue;
    }
    std::vector<model::InterpartReference> references = document.interpartReferences();
    for (model::InterpartReference& reference : references) {
      const auto source = byIdentity.find(reference.identity);
      // Until it can be read again a reference keeps the value it read last.
      if (source == byIdentity.end()) {
        reference.state = "notLoaded";
        reference.message = "part " + reference.part + " is not loaded: " + reference.expression + " keeps the value it had";
        continue;
      }
      if (readsExpressionsOf(documents_, reference.identity, document.identity())) {
        reference.state = "cycle";
        reference.message = "part " + reference.part + " reads expressions of this part, directly or through other parts: " +
                            reference.expression + " keeps the value it had";
        continue;
      }
      const model::Expressions values = documents_.at(source->second).expressionValues();
      const std::string read = sourceName(values, reference.expression);
      if (read.empty()) {
        reference.state = "missing";
        reference.message = "part " + reference.part + " has no expression named " + reference.expression + " any more: it keeps the value it had";
      } else if (const std::string error = values.errorOf(read); !error.empty()) {
        reference.state = "noValue";
        reference.message = "expression " + reference.expression + " of part " + reference.part + " has no value (" + error + "): it keeps the value it had";
      } else {
        reference.value = values.valueOf(read);
        reference.length = values.lengthOf(read);
        reference.state = "upToDate";
        reference.message.clear();
      }
    }
    if (document.settleInterpart(std::move(references))) {
      previews_.erase(id);
      interference_.erase(id);
      revisions_[id] = ++clock_;
      interpartMoved_.insert(id);
      changed.insert(document.identity());
    }
  }
  return changed;
}

std::set<std::string> Session::updateLinks() {
  const SessionParts parts(*this);
  std::set<std::string> changed;
  // Sources before the parts that copy them, so that a chain of links settles in one pass. Links that would
  // make a cycle are refused when they are made; a cycle met all the same is visited in id order.
  std::vector<std::uint32_t> order;
  std::set<std::uint32_t> placed;
  std::set<std::uint32_t> visiting;
  std::function<void(std::uint32_t)> place = [&](std::uint32_t id) {
    if (placed.contains(id) || !visiting.insert(id).second) {
      return;
    }
    for (const std::string& source : assembly::linkSources(documents_.at(id))) {
      if (const std::uint32_t before = parts.idOf(source); before != 0) {
        place(before);
      }
    }
    visiting.erase(id);
    placed.insert(id);
    order.push_back(id);
  };
  for (const auto& [id, document] : documents_) {
    place(id);
  }
  for (const std::uint32_t id : order) {
    model::Document& document = documents_.at(id);
    std::map<std::uint32_t, Json> settled;
    for (const model::Feature& feature : document.features()) {
      if (feature.type != "waveLink" || feature.suppressed || !feature.params.value("associative", true) || !feature.params.contains("link")) {
        continue;
      }
      std::string key = assembly::linkKey(feature.params, document.identity(), parts);
      std::string& seen = linkSeen_[{id, feature.id}];
      if (seen == key) {
        continue;
      }
      seen = std::move(key);
      const assembly::LinkOutcome outcome = assembly::linkGeometry(feature.params, document.identity(), parts);
      Json params = feature.params;
      Json& link = params["link"];
      // Until its source is loaded again a link keeps what it copied last.
      if (outcome.state == "upToDate" && !(link.contains("geometry") && sameGeometry(link["geometry"], outcome.geometry))) {
        link["geometry"] = outcome.geometry;
      }
      link["state"] = outcome.state;
      if (outcome.message.empty()) {
        link.erase("message");
      } else {
        link["message"] = outcome.message;
      }
      if (params != feature.params) {
        settled[feature.id] = std::move(params);
      }
    }
    if (!settled.empty()) {
      document.settle(settled);
      previews_.erase(id);
      interference_.erase(id);
      revisions_[id] = ++clock_;
      changed.insert(document.identity());
    }
  }
  return changed;
}

namespace {

bool cutTool(const model::Feature& feature) { return feature.type == "waveLink" && feature.params.value("cutTool", false); }

// The names the bodies of a body link take, in the order it copies them.
std::vector<std::string> linkedNames(std::uint32_t id, std::size_t count) {
  if (count == 1) {
    return {std::to_string(id)};
  }
  std::vector<std::string> names;
  for (std::size_t k = 1; k <= count; ++k) {
    names.push_back(std::to_string(id) + ":" + std::to_string(k));
  }
  return names;
}

std::size_t solidCount(const model::Feature& feature) {
  const Json link = feature.params.value("link", Json::object());
  return link.contains("geometry") ? link["geometry"].value("solids", Json::array()).size() : 0;
}

// A body is shown in its component by one promotion at most: two would both stand in its place.
void promotedOnce(const model::Document& work, const assembly::Parts& parts) {
  std::map<std::pair<std::vector<std::uint32_t>, std::string>, std::uint32_t> seen;
  for (const model::Feature& feature : work.features()) {
    if (!assembly::promotion(feature)) {
      continue;
    }
    const Json& link = feature.params["link"];
    const auto path = link.at("to").get<std::vector<std::uint32_t>>();
    const auto view = parts.view(link.at("part").get<std::string>());
    for (const std::string& name : assembly::promotedNames(link, *view)) {
      if (const auto [at, fresh] = seen.emplace(std::make_pair(path, name), feature.id); !fresh) {
        throw std::invalid_argument("body " + name + " of component " + Json(path).dump() + " is promoted already, by feature " +
                                    std::to_string(at->second) + ": features of the assembly use that promoted body");
      }
    }
  }
}

// Whether a body name of the assembly is one that feature `id` makes.
bool madeBy(const Json& name, std::uint32_t id) {
  if (!name.is_string()) {
    return false;
  }
  const std::string text = name.get<std::string>();
  return text.substr(0, text.find(':')) == std::to_string(id);
}

}  // namespace

std::optional<Json> Session::callAssemblyFeature(const std::string& method, const Json& params) {
  if (context_ || !params.contains("doc") || !params["doc"].is_number_unsigned() ||
      (method != "feature.add" && method != "feature.update" && method != "feature.remove")) {
    return std::nullopt;
  }
  const auto id = params["doc"].get<std::uint32_t>();
  model::Document& work = document(id);
  std::string type;
  bool promote = false;
  const std::uint32_t edited = method == "feature.add" ? 0U : params.at("id").get<std::uint32_t>();
  if (edited == 0) {
    type = params.value("type", "");
    promote = params.value("params", Json::object()).value("promote", false);
  } else {
    for (const model::Feature& feature : work.features()) {
      if (feature.id == edited) {
        type = feature.type;
        promote = feature.params.value("promote", false);
      }
    }
  }
  if (type != "assemblyCut" && !(type == "waveLink" && promote)) {
    return std::nullopt;
  }
  if (method != "feature.remove" && (!work.assembly().is_object() || work.assembly().value("components", Json::array()).empty())) {
    throw std::invalid_argument(type == "assemblyCut" ? "an assembly cut is made in an assembly that holds components"
                                                      : "a promoted body is made in an assembly that holds components");
  }
  const std::size_t steps = work.steps();
  context_ = WorkContext{id, {}, id, Placement{}};
  try {
    Json result;
    if (method == "feature.remove") {
      // The cuts that use a promoted body go with it, in the same step.
      std::vector<std::uint32_t> users;
      for (const model::Feature& feature : work.features()) {
        if (type != "assemblyCut" && feature.type == "assemblyCut") {
          const auto uses = [&](const char* key) {
            const Json listed = feature.params.value(key, Json::array());
            return std::any_of(listed.begin(), listed.end(), [&](const Json& name) { return madeBy(name, edited); });
          };
          if (uses("targets") || uses("tools")) {
            users.push_back(feature.id);
          }
        }
      }
      std::reverse(users.begin(), users.end());
      for (const std::uint32_t user : users) {
        work.remove(user);
      }
      work.remove(edited);
      dropUnusedCutTools(id);
      result = {{"removed", users}};
    } else if (type == "assemblyCut") {
      Json given = params;
      given["params"] = assemblyCutParams(id, params.at("params"), edited);
      result = call(method, given);
      dropUnusedCutTools(id);
      promotedOnce(work, SessionParts(*this));
    } else {
      const Json sources = params.at("params").value("source", Json());
      if (edited == 0 && sources.is_array()) {
        if (sources.empty()) {
          throw std::invalid_argument("select the bodies to promote");
        }
        Json ids = Json::array();
        for (const Json& source : sources) {
          Json one = params;
          one["params"]["source"] = source;
          ids.push_back(call(method, one).at("id"));
        }
        result = {{"id", ids.front()}, {"ids", ids}};
      } else {
        result = call(method, params);
      }
      promotedOnce(work, SessionParts(*this));
    }
    context_.reset();
    work.joinSteps(steps);
    touched(id);
    return result;
  } catch (...) {
    context_.reset();
    if (work.steps() > steps) {
      work.revertTo(steps);
      touched(id);
    }
    throw;
  }
}

Json Session::assemblyCutParams(std::uint32_t doc, Json params, std::uint32_t edited) {
  const SessionParts parts(*this);
  model::Document& work = document(doc);
  const auto occurrences = assembly::walk(work.assembly(), work, parts);
  const auto putBefore = [&](std::uint32_t made) {
    if (edited == 0) {
      return;
    }
    const auto& features = work.features();
    const auto at = [&](std::uint32_t id) { return std::find_if(features.begin(), features.end(), [&](const model::Feature& f) { return f.id == id; }) - features.begin(); };
    if (at(made) > at(edited)) {
      work.reorder(made, edited, false);
    }
  };
  const auto bodiesOf = [&](const Json& entry, bool target) -> std::vector<std::string> {
    if (entry.is_string() || entry.is_number_unsigned()) {
      return {entry.is_string() ? entry.get<std::string>() : std::to_string(entry.get<std::uint32_t>())};
    }
    if (!entry.is_object() || !(entry.contains("occurrence") || entry.contains("assemblyId"))) {
      throw std::invalid_argument("a body of an assembly cut is a body of the assembly, or {occurrence, ref} for a body of a component");
    }
    std::vector<std::uint32_t> path;
    Json inner;
    if (entry.contains("assemblyId")) {
      const Json persistent = assembly::persistentReference(work.assembly(), work, parts, entry);
      path = persistent.at("occurrence").get<std::vector<std::uint32_t>>();
      inner = persistent.value("ref", Json());
    } else {
      path = pathFrom(entry.at("occurrence"));
      inner = entry.value("ref", Json());
    }
    if (inner.is_object()) {
      inner = inner.contains("body") ? inner["body"] : inner.value("type", "") == "body" ? inner.value("name", Json()) : Json();
      if (inner.is_null()) {
        throw std::invalid_argument("an assembly cut takes bodies: name the body, or give a face of it");
      }
    }
    if (inner.is_number_unsigned()) {
      inner = std::to_string(inner.get<std::uint32_t>());
    }
    if (path.empty()) {
      if (!inner.is_string()) {
        throw std::invalid_argument("name a body of the assembly");
      }
      return {inner.get<std::string>()};
    }
    const auto found = std::find_if(occurrences.begin(), occurrences.end(), [&](const assembly::Occurrence& o) { return o.path == path; });
    if (found == occurrences.end()) {
      assembly::sideOf(work.assembly(), occurrences, parts, {{"occurrence", path}});
      throw std::invalid_argument("there is no such component");
    }
    const auto view = parts.view(found->part);
    std::vector<std::string> wanted;
    for (const model::Body& body : view->bodies()) {
      if ((inner.is_null() || inner.get<std::string>() == body.name) && assembly::setShowsBody(*found, body.name)) {
        wanted.push_back(body.name);
      }
    }
    if (wanted.empty()) {
      throw std::invalid_argument(inner.is_null() ? "component " + Json(path).dump() + " shows no body"
                                                  : "component " + Json(path).dump() + " shows no body " + inner.get<std::string>());
    }
    // A body promoted already, earlier than the feature edited, is cut, or cuts, as its promoted body.
    std::map<std::string, std::string> promoted;
    for (const model::Feature& feature : work.features()) {
      if (feature.id == edited) {
        break;
      }
      if (!assembly::promotion(feature) || feature.params["link"].value("to", Json()) != Json(path) || !feature.error.empty()) {
        continue;
      }
      const auto names = assembly::promotedNames(feature.params["link"], *view);
      const auto produced = linkedNames(feature.id, names.size());
      for (std::size_t k = 0; k < names.size(); ++k) {
        promoted.emplace(names[k], produced[k]);
      }
    }
    Json missing = Json::array();
    for (const std::string& name : wanted) {
      if (!promoted.contains(name)) {
        missing.push_back(name);
      }
    }
    if (!missing.empty()) {
      Json request = {{"kind", "body"}, {"source", {{"occurrence", path}, {"ref", missing}}}};
      request[target ? "promote" : "cutTool"] = true;
      const std::uint32_t made = work.add("waveLink", prepareLink(doc, request, nullptr));
      putBefore(made);
      const auto produced = linkedNames(made, missing.size());
      for (std::size_t k = 0; k < missing.size(); ++k) {
        promoted.emplace(missing[k].get<std::string>(), produced[k]);
      }
    }
    std::vector<std::string> result;
    result.reserve(wanted.size());
    for (const std::string& name : wanted) {
      result.push_back(promoted.at(name));
    }
    return result;
  };
  const auto listOf = [&](const char* key, bool target) {
    Json names = Json::array();
    for (const Json& entry : params.value(key, Json::array())) {
      for (const std::string& name : bodiesOf(entry, target)) {
        if (std::find(names.begin(), names.end(), Json(name)) == names.end()) {
          names.push_back(name);
        }
      }
    }
    return names;
  };
  params["targets"] = listOf("targets", true);
  params["tools"] = listOf("tools", false);
  for (const Json& tool : params["tools"]) {
    if (std::find(params["targets"].begin(), params["targets"].end(), tool) != params["targets"].end()) {
      throw std::invalid_argument("body " + tool.get<std::string>() + " is both a target and a tool: a body cannot cut itself");
    }
  }
  params.erase("consume");
  return params;
}

void Session::dropUnusedCutTools(std::uint32_t doc) {
  model::Document& work = document(doc);
  std::set<std::string> used;
  for (const model::Feature& feature : work.features()) {
    for (const Json& tool : feature.params.value("tools", Json::array())) {
      if (tool.is_string()) {
        used.insert(tool.get<std::string>());
      }
    }
  }
  std::vector<std::uint32_t> unused;
  for (const model::Feature& feature : work.features()) {
    const auto names = linkedNames(feature.id, std::max<std::size_t>(solidCount(feature), 1));
    if (cutTool(feature) && std::none_of(names.begin(), names.end(), [&](const std::string& name) { return used.contains(name); })) {
      unused.push_back(feature.id);
    }
  }
  for (const std::uint32_t id : unused) {
    work.remove(id);
  }
}

Json Session::createComponent(std::uint32_t id, const Json& params) {
  model::Document& target = document(id);
  std::vector<std::string> names;
  for (const Json& entry : params.value("bodies", Json::array())) {
    names.push_back(entry.is_string() ? entry.get<std::string>() : std::to_string(entry.get<std::uint32_t>()));
    if (target.body(names.back()) == nullptr) {
      throw std::invalid_argument("there is no body " + names.back() + " to move into the new component");
    }
  }
  Placement at;
  const std::string origin = params.value("origin", "wcs");
  if (params.contains("transform")) {
    at = assembly::placementFrom(params["transform"]);
  } else if (origin == "wcs") {
    const kernel::Frame& wcs = target.wcs();
    at = {wcs.origin, wcs.x, wcs.y, wcs.normal};
  } else if (origin != "absolute") {
    throw std::invalid_argument("the origin of a new component is wcs or absolute");
  }
  model::Document fresh;
  fresh.setName(params.value("name", "component"), false);
  const std::uint32_t made = adopt(std::move(fresh));
  const std::size_t steps = target.steps();
  try {
    model::Document& part = documents_.at(made);
    // The bodies arrive without their history, where they were in the assembly.
    Json features = Json::array();
    const Placement back = assembly::inverse(at);
    for (const std::string& name : names) {
      const auto& bodies = target.bodies();
      const auto body = std::find_if(bodies.begin(), bodies.end(), [&](const model::Body& b) { return b.name == name; });
      const Json copy = {{"kind", "body"},
                         {"associative", false},
                         {"link", {{"geometry", {{"solids", Json::array({body->solid.placed(back).toText()})}}},
                                   {"state", "upToDate"},
                                   {"copiedFrom", {{"part", target.identity()}, {"body", name}}}}}};
      const std::uint32_t feature = part.add("waveLink", copy);
      features.push_back(feature);
      // The body stays on its layer, which may be that of the feature that made it rather than an attribute.
      if (const std::uint32_t layer = target.layerOfBody(*body); layer != part.layerFor("waveLink", copy)) {
        part.moveToLayer(layer, {feature}, {});
      }
      if (!body->attributes.empty()) {
        part.setBodyAttributes(std::to_string(feature), body->attributes);
      }
    }
    Json next = target.assembly().is_object() ? target.assembly() : assembly::emptyAssembly();
    const auto component = next.at("nextComponent").get<std::uint32_t>();
    next["nextComponent"] = component + 1;
    next["components"].push_back({{"id", component},
                                  {"part", part.identity()},
                                  {"partName", part.name()},
                                  {"name", params.value("componentName", part.name())},
                                  {"transform", assembly::placementToJson(at)},
                                  {"referenceSet", params.value("referenceSet", Json("model"))},
                                  {"suppressed", false},
                                  {"visible", true}});
    assembly::joinNewComponents(target.assembly(), next);
    target.setAssembly(std::move(next));
    std::uint32_t deleted = 0;
    if (!names.empty() && params.value("deleteOriginal", true)) {
      deleted = target.add("deleteBody", {{"bodies", names}});
    }
    target.joinSteps(steps);
    touched(made);
    touched(id);
    return {{"id", component}, {"doc", made}, {"part", part.identity()}, {"features", std::move(features)}, {"deleted", deleted}};
  } catch (...) {
    target.revertTo(steps);
    documents_.erase(made);
    revisions_.erase(made);
    views_.erase(made);
    status_.erase(made);
    throw;
  }
}

std::optional<std::pair<Vec3, Vec3>> Session::symmetryOfPart(std::uint32_t doc) {
  const std::uint64_t revision = revisions_[doc];
  auto found = symmetry_.find(doc);
  if (found == symmetry_.end() || found->second.first != revision) {
    found = symmetry_.insert_or_assign(doc, std::pair{revision, symmetryOf(documents_.at(doc))}).first;
  }
  return found->second.second;
}

void Session::followMirrorHands(Json& assembly, const std::map<std::string, std::string>& renamed, bool sameShape) {
  if (!assembly.is_object() || !assembly.contains("patterns")) {
    return;
  }
  const SessionParts parts(*this);
  for (Json& pattern : assembly["patterns"]) {
    if (pattern.value("layout", "") != "mirror") {
      continue;
    }
    for (Json& source : pattern["sources"]) {
      Json& hands = source["hands"];
      for (const auto& [before, after] : renamed) {
        if (!hands.contains(before) || hands.contains(after)) {
          continue;
        }
        if (sameShape) {
          hands[after] = hands[before];
        } else if (hands[before].value("type", "") == "reuse") {
          // Left without a hand, as a copy into a new part is, the mirror says in its error that it cannot follow.
          if (const auto symmetry = symmetryOfPart(parts.idOf(after))) {
            hands[after] = {{"type", "reuse"}, {"local", {{"point", symmetry->first}, {"normal", symmetry->second}}}};
          }
        }
      }
    }
  }
}

Json Session::mirrorSetup(std::uint32_t id, const Json& params) {
  const SessionParts parts(*this);
  const model::Document& target = document(id);
  Json next = target.assembly().is_object() ? target.assembly() : assembly::emptyAssembly();
  const std::string prefix = params.value("prefix", "mirror_");
  Json rows = Json::array();
  for (const Json& entry : params.at("components")) {
    const auto source = entry.get<std::uint32_t>();
    const Json component = assembly::componentIn(next, source);
    const std::string identity = component.at("part").get<std::string>();
    Json row = {{"component", source}};
    const model::Document* part = parts.find(identity);
    if (part == nullptr) {
      row["refused"] = "the part of " + assembly::componentLabel(component) + " is not loaded: it cannot be mirrored";
    } else if (part->assembly().is_object() && !part->assembly().value("components", Json::array()).empty()) {
      row["refused"] = assembly::componentLabel(component) + " is a subassembly: subassemblies are not mirrored yet";
    } else {
      const bool symmetric = symmetryOfPart(parts.idOf(identity)).has_value();
      row["symmetric"] = symmetric;
      row["type"] = symmetric ? "reuse" : "associative";
      row["partName"] = part->name();
      row["name"] = prefix + part->name();
    }
    rows.push_back(std::move(row));
  }
  return {{"components", std::move(rows)}};
}

Json Session::mirrorAssembly(std::uint32_t id, const Json& params) {
  const SessionParts parts(*this);
  model::Document& target = document(id);
  Json next = target.assembly().is_object() ? target.assembly() : assembly::emptyAssembly();
  const auto occurrences = assembly::walk(next, target, parts);
  Json plane = params.at("plane");
  if (plane.value("type", "") != "frame") {
    const assembly::Geo geo = assembly::geoOf(assembly::sideOf(next, occurrences, parts, plane));
    if (geo.kind != assembly::Geo::Kind::Plane) {
      throw std::invalid_argument("components are mirrored in a plane: a planar face, a datum plane or a frame");
    }
    plane = assembly::persistentReference(next, target, parts, plane);
  }
  const std::string prefix = params.value("prefix", "mirror_");
  const Json types = params.value("types", Json::object());
  const Json carry = params.value("carry", Json::object());
  // A component of a pattern named in `carry` brings that pattern whole. A pattern whose components another
  // brings already is dropped, as is a component brought; two that share some components copy them once.
  std::vector<std::pair<std::uint32_t, std::uint32_t>> carriedFrom;
  std::vector<std::set<std::uint32_t>> carriedMembers;
  for (const Json& entry : params.at("components")) {
    const auto source = entry.get<std::uint32_t>();
    const std::string key = std::to_string(source);
    if (types.value(key, "") == "exclude" || !carry.contains(key)) {
      continue;
    }
    const auto pattern = carry[key].get<std::uint32_t>();
    const std::vector<std::uint32_t> members = assembly::patternMembers(next, pattern);
    if (std::find(members.begin(), members.end(), source) == members.end()) {
      throw std::invalid_argument(assembly::componentLabel(assembly::componentIn(next, source)) + " is not one of the components of the pattern it would bring");
    }
    if (std::none_of(carriedFrom.begin(), carriedFrom.end(), [&](const auto& each) { return each.first == pattern; })) {
      carriedFrom.emplace_back(pattern, source);
      carriedMembers.emplace_back(members.begin(), members.end());
    }
  }
  Json picked = Json::array();
  std::set<std::uint32_t> brought;
  for (std::size_t k = 0; k < carriedFrom.size(); ++k) {
    bool within = false;
    for (std::size_t other = 0; other < carriedFrom.size(); ++other) {
      const auto& mine = carriedMembers[k];
      const auto& theirs = carriedMembers[other];
      within = within || (other != k && std::includes(theirs.begin(), theirs.end(), mine.begin(), mine.end()) && (theirs.size() > mine.size() || other < k));
    }
    if (!within) {
      picked.push_back({{"pattern", carriedFrom[k].first}, {"from", carriedFrom[k].second}});
      brought.insert(carriedMembers[k].begin(), carriedMembers[k].end());
    }
  }
  for (const Json& entry : params.at("components")) {
    const auto source = entry.get<std::uint32_t>();
    const std::string key = std::to_string(source);
    if (types.value(key, "") != "exclude" && !brought.contains(source) && !carry.contains(key)) {
      picked.push_back({{"component", source}, {"from", source}});
    }
  }
  Json sources = Json::array();
  std::vector<std::uint32_t> created;
  // One opposite hand for each part and type, shared by every component of that part mirrored so.
  std::map<std::pair<std::string, std::string>, std::uint32_t> opposites;
  const Json xy = {{"point", {0.0, 0.0, 0.0}}, {"normal", {0.0, 0.0, 1.0}}};
  // How a component is mirrored: `type` as asked, empty for the default of its part.
  const auto handOf = [&](const Json& component, std::string type) {
    const model::Document* part = parts.find(component.at("part").get<std::string>());
    if (part == nullptr) {
      throw std::runtime_error("the part of " + assembly::componentLabel(component) + " is not loaded: it cannot be mirrored");
    }
    if (part->assembly().is_object() && !part->assembly().value("components", Json::array()).empty()) {
      throw std::runtime_error(assembly::componentLabel(component) + " is a subassembly: subassemblies are not mirrored yet");
    }
    std::optional<std::pair<Vec3, Vec3>> symmetry;
    if (type.empty() || type == "reuse") {
      symmetry = symmetryOfPart(parts.idOf(component.at("part").get<std::string>()));
    }
    if (type.empty()) {
      type = symmetry ? "reuse" : "associative";
    }
    Json hand = {{"type", type}};
    if (type == "reuse") {
      // Reuse asked for a part found symmetric about no plane (the search may have run out of time on a
      // part that is): its own XY plane stands for the plane of symmetry, keeping the placement a rotation.
      hand["local"] = symmetry ? Json{{"point", symmetry->first}, {"normal", symmetry->second}} : xy;
      return hand;
    }
    if (type != "associative" && type != "nonAssociative") {
      throw std::invalid_argument("a component is mirrored as reuse, associative, nonAssociative or exclude");
    }
    // An opposite-hand part: the source reflected in its own XY plane, placed back by the mirror.
    hand["local"] = xy;
    const std::pair<std::string, std::string> key{component.at("part").get<std::string>(), type};
    std::uint32_t partDoc = 0;
    if (const auto found = opposites.find(key); found != opposites.end()) {
      partDoc = found->second;
    } else {
      model::Document fresh;
      fresh.setName(prefix + part->name(), false);
      partDoc = adopt(std::move(fresh));
      created.push_back(partDoc);
      model::Document& copy = documents_.at(partDoc);
      Json stored = {{"kind", "mirrorBody"},
                     {"positionIndependent", true},
                     {"associative", type == "associative"},
                     {"link", {{"part", component.at("part")}, {"localPlane", frameJson(kernel::Frame{})}}}};
      const assembly::LinkOutcome outcome = assembly::linkGeometry(stored, copy.identity(), parts);
      if (outcome.state != "upToDate") {
        throw std::runtime_error(assembly::componentLabel(component) + " cannot be mirrored: " + outcome.message);
      }
      stored["link"]["geometry"] = outcome.geometry;
      stored["link"]["state"] = "upToDate";
      copy.add("waveLink", stored);
      opposites[key] = partDoc;
    }
    hand["part"] = documents_.at(partDoc).identity();
    hand["partName"] = documents_.at(partDoc).name();
    return hand;
  };
  try {
    for (Json& source : picked) {
      const auto from = source["from"].get<std::uint32_t>();
      source.erase("from");
      const Json component = assembly::componentIn(next, from);
      // A pattern brought may repeat components of other parts: each part gets its own hand, the default of
      // its part, the type of its row going to the part of the component picked.
      Json hands = Json::object();
      hands[component.at("part").get<std::string>()] = handOf(component, types.value(std::to_string(from), ""));
      if (source.contains("pattern")) {
        for (const std::uint32_t member : assembly::patternMembers(next, source["pattern"].get<std::uint32_t>())) {
          const Json& other = assembly::componentIn(next, member);
          if (!hands.contains(other.at("part").get<std::string>())) {
            hands[other.at("part").get<std::string>()] = handOf(other, "");
          }
        }
      }
      source["hands"] = std::move(hands);
      sources.push_back(std::move(source));
    }
    Json made = Json::array();
    if (!sources.empty()) {
      if (!next.contains("patterns")) {
        next["patterns"] = Json::array();
        next["nextPattern"] = 1;
      }
      // Kept among the patterns, in the order they are followed: a mirror may copy instances of a pattern made
      // before it, and a later pattern repeat its copies.
      const auto mirror = next["nextPattern"].get<std::uint32_t>();
      next["nextPattern"] = mirror + 1;
      next["patterns"].push_back({{"id", mirror}, {"layout", "mirror"}, {"plane", plane}, {"prefix", prefix}, {"sources", sources}, {"instances", Json::array()}});
      const Json problems = assembly::applyPatterns(next, target, parts);
      if (problems.contains(std::to_string(mirror))) {
        throw std::runtime_error("the components cannot be mirrored: " + problems[std::to_string(mirror)].get<std::string>());
      }
      std::map<std::string, Json> bySource;
      for (const Json& source : sources) {
        bySource[source.contains("pattern") ? "p" + std::to_string(source["pattern"].get<std::uint32_t>()) : "c" + std::to_string(source["component"].get<std::uint32_t>())] = source;
      }
      for (const Json& instance : next["patterns"].back().at("instances")) {
        const std::string label = instance.at("label").get<std::string>();
        const auto slash = label.find('/');
        const Json& source = bySource.at(label.substr(0, slash));
        const auto original = static_cast<std::uint32_t>(std::stoul(slash == std::string::npos ? label.substr(1) : label.substr(slash + 1)));
        const std::string originalPart = assembly::componentIn(next, original).at("part").get<std::string>();
        const Json& shown = assembly::componentIn(next, instance.at("component").get<std::uint32_t>());
        const std::string identity = shown.at("part").get<std::string>();
        made.push_back({{"source", original}, {"component", instance.at("component")}, {"type", source.at("hands").at(originalPart).at("type")}, {"doc", parts.idOf(identity)}, {"part", identity}});
      }
    }
    assembly::joinNewComponents(target.assembly(), next);
    target.setAssembly(std::move(next));
    for (const std::uint32_t doc : created) {
      touched(doc);
    }
    touched(id);
    return {{"components", std::move(made)}};
  } catch (...) {
    for (const std::uint32_t doc : created) {
      documents_.erase(doc);
      revisions_.erase(doc);
      views_.erase(doc);
      status_.erase(doc);
    }
    throw;
  }
}

Json Session::links() const {
  std::map<std::string, std::string> names;
  std::map<std::string, std::uint32_t> lastFeature;
  for (const auto& [id, document] : documents_) {
    names[document.identity()] = document.name();
    lastFeature[document.identity()] = document.lastFeatureId();
  }
  Json result = Json::array();
  for (const auto& [id, document] : documents_) {
    const std::vector<model::Expression> expressions = document.expressions();
    for (const model::InterpartReference& reference : document.interpartReferences()) {
      const std::string token = "\"" + reference.part + "\"::" + reference.expression;
      Json holders = Json::array();
      // `"p"::len` is not read by a formula that only reads `"p"::length`.
      const auto reads = [&](const std::string& formula) {
        for (std::size_t at = formula.find(token); at != std::string::npos; at = formula.find(token, at + 1)) {
          const std::size_t end = at + token.size();
          if (end == formula.size() || (std::isalnum(static_cast<unsigned char>(formula[end])) == 0 && formula[end] != '_')) {
            return true;
          }
        }
        return false;
      };
      for (const model::Expression& expression : expressions) {
        if (reads(expression.formula)) {
          holders.push_back(expression.name);
        }
      }
      const bool loaded = names.contains(reference.identity);
      result.push_back({{"doc", id}, {"part", document.name()}, {"kind", "expression"}, {"expression", reference.expression},
                        {"holders", std::move(holders)}, {"token", token}, {"value", reference.value}, {"length", reference.length},
                        {"source", loaded ? names[reference.identity] : reference.part}, {"sourceLoaded", loaded},
                        {"state", !loaded ? "notLoaded" : reference.state == "upToDate" ? "upToDate" : "outOfDate"}, {"message", reference.message}});
    }
    for (const model::Feature& feature : document.features()) {
      if (feature.type != "waveLink" || !feature.params.contains("link")) {
        continue;
      }
      const Json& link = feature.params["link"];
      const std::string source = link.value("part", "");
      const bool loaded = names.contains(source);
      std::string state = link.value("state", "upToDate");
      if (!feature.params.value("associative", true)) {
        state = "unlinked";
      } else if (!source.empty() && !loaded) {
        // What the link last settled on may predate the close of its source.
        state = "notLoaded";
      } else if (state == "upToDate" && loaded && link.contains("timestamp") && link["timestamp"].get<std::uint32_t>() < lastFeature[source]) {
        state = "outOfDate";
      }
      const std::string message = !feature.error.empty() ? feature.error : link.value("message", "");
      result.push_back({{"doc", id}, {"part", document.name()}, {"kind", "geometry"}, {"feature", feature.id},
                        {"object", feature.params.value("kind", "body")}, {"source", loaded ? names[source] : std::string("not loaded")},
                        {"sourceLoaded", loaded}, {"fixed", link.contains("timestamp")}, {"suppressed", feature.suppressed}, {"state", state}, {"message", message}});
    }
  }
  return Json{{"links", std::move(result)}};
}

}  // namespace protocol
