// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "assembly_internal.hpp"

#include <cctype>
#include <map>

#include "replay.hpp"

// What a WAVE link copies from another part, in the coordinates of the part
// that holds it.

namespace model::assembly {

namespace {

struct Source {
  const Document* document = nullptr;
  // From the coordinates of the source part to those of the part that holds the link.
  Placement relative;
  // The part that holds the link, and the source part, in the coordinates of the assembly.
  Placement holder;
  Placement source;
  const Document* assembly = nullptr;
};

// Throws `Inactive` when what the link reads is not loaded, and in plain words when it is gone.
Source sourceOf(const Json& params, const std::string& self, const Parts& parts) {
  const Json& link = params.at("link");
  Source source;
  if (!link.contains("assembly")) {
    if (!link.contains("part")) {
      throw std::runtime_error("this copy has no source to follow: New Component moved these bodies here from the assembly");
    }
    source.document = parts.find(link["part"].get<std::string>());
    if (source.document == nullptr) {
      throw Inactive("the part the link copies from is not loaded");
    }
    return source;
  }
  source.assembly = parts.find(link["assembly"].get<std::string>());
  if (source.assembly == nullptr) {
    throw Inactive("the assembly the link was made in is not loaded");
  }
  const Json& tree = source.assembly->assembly();
  const auto occurrences = walk(tree, *source.assembly, parts);
  const Side to = sideOf(tree, occurrences, parts, {{"occurrence", link.at("to")}});
  // The part that holds the link lost the component it was made through (Make Unique, a removal): the link keeps
  // what it copied last, as when its assembly is not open, rather than failing the part that other components still show.
  const char* lost = "no component of the assembly the link was made in shows this part where the link was made from any more: "
                     "it keeps what it copied last; make it again from a component that shows this part";
  std::optional<Side> from;
  try {
    from = sideOf(tree, occurrences, parts, {{"occurrence", link.at("from")}});
  } catch (const Inactive&) {
    throw;
  } catch (const kernel::GeometryFault&) {
    throw;
  } catch (const std::exception&) {
    throw Inactive(lost);
  }
  if (from->occurrence->part != self) {
    throw Inactive(lost);
  }
  if (link.contains("part") && to.occurrence->part != link["part"].get<std::string>()) {
    throw std::runtime_error("the component the link copies from now shows another part");
  }
  source.document = to.occurrence->document;
  source.holder = from->occurrence->placement;
  source.source = to.occurrence->placement;
  source.relative = params.value("positionIndependent", false) ? Placement{} : compose(inverse(from->occurrence->placement), to.occurrence->placement);
  return source;
}

kernel::Frame placedFrame(const Placement& p, const kernel::Frame& frame) {
  return {placePoint(p, frame.origin), placeDirection(p, frame.x), placeDirection(p, frame.y), placeDirection(p, frame.normal)};
}

Json frameJson(const kernel::Frame& frame) { return {{"origin", frame.origin}, {"x", frame.x}, {"y", frame.y}, {"normal", frame.normal}}; }

kernel::Frame frameOf(const Json& json) {
  return {json.at("origin").get<Vec3>(), json.at("x").get<Vec3>(), json.at("y").get<Vec3>(), json.at("normal").get<Vec3>()};
}

// The source as the link reads it: up to the first feature added after the link when it is fixed.
std::shared_ptr<const PartView> viewOf(const Document& source, const Json& params, const Parts& parts, bool sketches) {
  const Json& link = params.at("link");
  if (params.value("fixed", false) && link.contains("timestamp")) {
    const auto stamp = link["timestamp"].get<std::uint32_t>();
    for (const Feature& feature : source.features()) {
      if (feature.id > stamp) {
        return source.replayedView(feature.id);
      }
    }
  }
  return sketches ? source.replayedView(0) : parts.view(source.identity());
}

// The plane a mirror link reflects in, in the coordinates of the part that holds it.
kernel::Frame mirrorPlane(const Json& params, const Source& source, const Parts& parts) {
  const Json& link = params.at("link");
  if (link.contains("localPlane")) {
    return placedFrame(source.relative, frameOf(link["localPlane"]));
  }
  if (!link.contains("plane") || source.assembly == nullptr) {
    throw std::runtime_error("a mirrored body needs the plane it is mirrored in");
  }
  const Json& plane = link["plane"];
  kernel::Frame frame;
  if (plane.contains("frame")) {
    frame = frameOf(plane["frame"]);
  } else {
    const Json& tree = source.assembly->assembly();
    const auto occurrences = walk(tree, *source.assembly, parts);
    const Geo geo = geoOf(sideOf(tree, occurrences, parts, plane));
    if (geo.kind != Geo::Kind::Plane) {
      throw std::runtime_error("the mirror plane of the link is no longer a plane");
    }
    frame = kernel::planeFrame(geo.point, geo.direction);
  }
  // In the coordinates the body is copied in: those of the source part when the link is position independent.
  return placedFrame(inverse(params.value("positionIndependent", false) ? source.source : source.holder), frame);
}

Json solidsOf(const std::vector<kernel::Solid>& solids) {
  Json texts = Json::array();
  for (const kernel::Solid& solid : solids) {
    texts.push_back(solid.toText());
  }
  return {{"solids", std::move(texts)}};
}

Json geometryOf(const Json& params, const Source& source, const Parts& parts) {
  const Json& link = params.at("link");
  const std::string kind = params.value("kind", "body");
  const Json ref = link.value("ref", Json());
  const auto view = viewOf(*source.document, params, parts, kind == "curve" || kind == "sketch");
  const Placement& r = source.relative;
  if (kind == "body" || kind == "mirrorBody") {
    std::vector<std::string> names;
    if (ref.is_string()) {
      names.push_back(ref.get<std::string>());
    } else if (ref.is_array()) {
      names = ref.get<std::vector<std::string>>();
    }
    std::vector<kernel::Solid> solids;
    const std::optional<kernel::Frame> plane = kind == "mirrorBody" ? std::optional(mirrorPlane(params, source, parts)) : std::nullopt;
    for (const Body& body : view->bodies()) {
      if (!names.empty() && std::find(names.begin(), names.end(), body.name) == names.end()) {
        continue;
      }
      kernel::Solid placed = body.solid.placed(r);
      solids.push_back(plane ? placed.mirrored(*plane, "") : std::move(placed));
    }
    if (solids.empty() || (!names.empty() && solids.size() != names.size())) {
      throw std::runtime_error(names.empty() ? "the part the link copies from has no body" : "a body the link copies no longer exists");
    }
    return solidsOf(solids);
  }
  if (kind == "face") {
    std::vector<const kernel::Solid*> order;
    std::map<const kernel::Solid*, std::vector<std::uint32_t>> faces;
    for (const Json& one : ref.is_array() ? ref : Json::array({ref})) {
      const kernel::Pick pick = view->pick(one);
      if (pick.solid == nullptr || pick.kind != kernel::EntityKind::Face) {
        throw std::runtime_error("a face link copies faces of bodies");
      }
      if (!faces.contains(pick.solid)) {
        order.push_back(pick.solid);
      }
      faces[pick.solid].push_back(pick.id);
    }
    std::vector<kernel::Solid> sheets;
    sheets.reserve(order.size());
    for (const kernel::Solid* solid : order) {
      sheets.push_back(solid->facesAsSheet(faces[solid]).placed(r));
    }
    return solidsOf(sheets);
  }
  if (kind == "curve" || kind == "sketch") {
    return {{"curve", view->curve(ref).placed(r).toText()}};
  }
  if (kind == "point") {
    return {{"point", placePoint(r, view->point(ref))}};
  }
  if (kind != "datum") {
    throw std::invalid_argument("a link copies a body, a mirrored body, faces, a curve, a sketch, a datum or a point");
  }
  const std::string type = ref.value("type", "");
  const std::string made = type == "feature" ? view->madeBy(ref.at("id").get<std::uint32_t>()) : "";
  if (const auto system = made == "system" ? view->system(ref["id"].get<std::uint32_t>()) : std::nullopt;
      system && !ref.contains("plane") && !ref.contains("axis")) {
    return {{"system", frameJson(placedFrame(r, *system))}};
  }
  const bool plane = made == "plane" || ref.contains("plane") || (type == "datum" && ref.value("name", "").size() == 2) || type == "face";
  if (plane) {
    return {{"plane", frameJson(placedFrame(r, view->plane(ref)))}};
  }
  const kernel::Axis axis = view->axis(ref);
  return {{"axis", {{"point", placePoint(r, axis.point)}, {"direction", placeDirection(r, axis.direction)}}}};
}

}  // namespace

LinkOutcome linkGeometry(const Json& params, const std::string& self, const Parts& parts) {
  LinkOutcome outcome;
  try {
    const Source source = sourceOf(params, self, parts);
    outcome.geometry = geometryOf(params, source, parts);
  } catch (const Inactive& reason) {
    outcome.state = "notLoaded";
    outcome.message = reason.what();
  } catch (const kernel::GeometryFault&) {
    throw;
  } catch (const std::exception& reason) {
    outcome.state = "broken";
    outcome.message = reason.what();
  }
  return outcome;
}

std::string linkKey(const Json& params, const std::string& self, const Parts& parts) {
  Json given = params;
  for (const char* key : {"geometry", "state", "message"}) {
    given["link"].erase(key);
  }
  std::string key = given.dump();
  try {
    const Source source = sourceOf(params, self, parts);
    key += "|" + std::to_string(parts.revision(source.document->identity())) + "|" + matrixOf(source.relative).dump();
    // A plane picked in the assembly moves with whatever it belongs to.
    if (params.at("link").contains("plane") && source.assembly != nullptr) {
      for (const Occurrence& occurrence : walk(source.assembly->assembly(), *source.assembly, parts)) {
        key += "|" + std::to_string(parts.revision(occurrence.part)) + matrixOf(occurrence.placement).dump();
      }
    }
  } catch (const kernel::GeometryFault&) {
    throw;
  } catch (const std::exception& reason) {
    key += "|" + std::string(reason.what());
  }
  return key;
}

namespace {

// What places geometry, not which body it ends up in: a boss united with a linked body stays where its part puts it.
void withoutBodies(Json& node) {
  if (node.is_object()) {
    for (const char* key : {"target", "tools", "body", "bodies", "targets", "consume"}) {
      node.erase(key);
    }
  }
  if (node.is_object() || node.is_array()) {
    for (auto& [key, child] : node.items()) {
      withoutBodies(child);
    }
  }
}

// The features that made what a reference names: the first `<word>:<feature>:` of each name, which inside a
// linked name is the link, and the features and curves it names by id.
void producersOf(const Json& node, const std::string& key, std::set<std::uint32_t>& found) {
  if (node.is_object()) {
    const std::string type = node.value("type", "");
    if ((type == "feature" || type == "curve") && node.contains("id") && node["id"].is_number_unsigned()) {
      found.insert(node["id"].get<std::uint32_t>());
    }
    if (node.contains("curve") && node["curve"].is_number_unsigned()) {
      found.insert(node["curve"].get<std::uint32_t>());
    }
    for (const auto& [name, child] : node.items()) {
      producersOf(child, type == "body" && name == "name" ? "body" : name, found);
    }
  } else if (node.is_array()) {
    for (const Json& child : node) {
      producersOf(child, key, found);
    }
  } else if (node.is_string() && key == "body") {
    const auto text = node.get<std::string>();
    const std::size_t digits = text.find_first_not_of("0123456789");
    if (digits != 0 && !text.empty()) {
      found.insert(static_cast<std::uint32_t>(std::stoul(text.substr(0, digits))));
    }
  } else if (node.is_string() && (key == "name" || key == "edge" || key == "vertex" || key == "face")) {
    const auto text = node.get<std::string>();
    std::size_t start = 0;
    while (start < text.size()) {
      const std::size_t end = std::min(text.find_first_of("(|),", start), text.size());
      const std::string piece = text.substr(start, end - start);
      const std::size_t colon = piece.find(':');
      if (colon != std::string::npos && colon > 0 && colon + 1 < piece.size() && std::isdigit(static_cast<unsigned char>(piece[colon + 1])) != 0) {
        const std::size_t after = piece.find_first_not_of("0123456789", colon + 1);
        if (after != std::string::npos && piece[after] == ':') {
          found.insert(static_cast<std::uint32_t>(std::stoul(piece.substr(colon + 1, after - colon - 1))));
        }
      }
      start = end + 1;
    }
  }
}

bool startsWith(const std::vector<std::uint32_t>& path, const std::vector<std::uint32_t>& prefix) {
  return path.size() >= prefix.size() && std::equal(prefix.begin(), prefix.end(), path.begin());
}

}  // namespace

std::string followsItsSource(const Occurrence& occurrence, const Json& ref, const Document& root, const Parts& parts) {
  if (occurrence.path.empty() || occurrence.document == nullptr || ref.is_null()) {
    return "";
  }
  const Document& holder = *occurrence.document;
  // The links that a move of this component in `root` makes copy anew, and what is placed on what they copy.
  std::set<std::uint32_t> following;
  std::string source;
  for (const Feature& feature : holder.features()) {
    if (feature.suppressed) {
      continue;
    }
    if (feature.type == "waveLink") {
      const Json& params = feature.params;
      const Json link = params.value("link", Json::object());
      if (!params.value("associative", true) || params.value("positionIndependent", false) || !link.contains("assembly") ||
          !link.contains("from") || !link.contains("to")) {
        continue;
      }
      const Document* made = parts.find(link["assembly"].get<std::string>());
      if (made == nullptr) {
        continue;
      }
      // Where `root` stands in the assembly the link was made in.
      std::vector<std::vector<std::uint32_t>> places;
      if (made->identity() == root.identity()) {
        places.emplace_back();
      } else if (reaches(*made, root.identity(), parts)) {
        for (const Occurrence& under : walk(made->assembly(), *made, parts)) {
          if (under.part == root.identity()) {
            places.push_back(under.path);
          }
        }
      }
      const auto from = link["from"].get<std::vector<std::uint32_t>>();
      const auto to = link["to"].get<std::vector<std::uint32_t>>();
      for (std::vector<std::uint32_t> moving : places) {
        moving.push_back(occurrence.path.front());
        if (startsWith(from, moving) && !startsWith(to, moving)) {
          following.insert(feature.id);
          const Document* part = parts.find(link.value("part", ""));
          source = part != nullptr && !part->name().empty() ? part->name() : "its source";
        }
      }
      continue;
    }
    if (following.empty()) {
      continue;
    }
    Feature placed = feature;
    placed.info = Json::object();
    withoutBodies(placed.params);
    const auto needs = replay::dependencies(placed);
    if (std::any_of(needs.begin(), needs.end(), [&](std::uint32_t id) { return following.contains(id); })) {
      following.insert(feature.id);
    }
  }
  if (following.empty()) {
    return "";
  }
  std::set<std::uint32_t> producers;
  producersOf(ref, "", producers);
  if (std::none_of(producers.begin(), producers.end(), [&](std::uint32_t id) { return following.contains(id); })) {
    return "";
  }
  return "Linked from " + source + " by a position dependent link";
}

std::set<std::string> linkSources(const Document& document) {
  std::set<std::string> sources;
  for (const Feature& feature : document.features()) {
    if (feature.type == "waveLink" && feature.params.contains("link") && feature.params["link"].contains("part")) {
      sources.insert(feature.params["link"]["part"].get<std::string>());
    }
  }
  return sources;
}

bool promotion(const Feature& feature) {
  return feature.type == "waveLink" && !feature.suppressed && feature.params.value("promote", false) && feature.params.contains("link") &&
         feature.params["link"].is_object();
}

std::vector<std::uint32_t> standsFor(const Occurrence& occurrence, const Body& body) {
  std::vector<std::uint32_t> path = occurrence.path;
  if (occurrence.document == nullptr || body.feature == 0) {
    return path;
  }
  for (const Feature& feature : occurrence.document->features()) {
    if (feature.id == body.feature) {
      if (promotion(feature) && feature.params["link"].value("assembly", "") == occurrence.document->identity()) {
        for (const Json& id : feature.params["link"].value("to", Json::array())) {
          path.push_back(id.get<std::uint32_t>());
        }
      }
      break;
    }
  }
  return path;
}

std::vector<std::string> promotedNames(const Json& link, const PartView& view) {
  const Json ref = link.value("ref", Json());
  std::vector<std::string> names;
  for (const Body& body : view.bodies()) {
    if (ref.is_null() || (ref.is_string() && ref.get<std::string>() == body.name) ||
        (ref.is_array() && std::find(ref.begin(), ref.end(), Json(body.name)) != ref.end())) {
      names.push_back(body.name);
    }
  }
  return names;
}

}  // namespace model::assembly
