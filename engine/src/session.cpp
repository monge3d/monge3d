// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "protocol/session.hpp"
#include "dxf_import.hpp"
#include "facets.hpp"
#include "kernel/interruption.hpp"
#include "loaded_modules.hpp"
#include "markers.hpp"
#include "releaser.hpp"
#include "work_paths.hpp"

#include <algorithm>
#include <array>
#include <atomic>
#include <chrono>
#include <cstdint>
#include <exception>
#include <limits>
#include <map>
#include <memory>
#include <optional>
#include <set>
#include <stdexcept>
#include <string>
#include <utility>

#include "assembly.hpp"
#include "drawing_export.hpp"
#include "model/materials.hpp"
#include "model/visual_materials.hpp"
#include "protocol/wire.hpp"
#include "pmi.hpp"
#include "face_finder.hpp"
#include "select_query.hpp"
#include "session_parts.hpp"
#include "stage_timing.hpp"

namespace protocol {

using model::Json;

namespace {

std::vector<std::byte> respond(std::uint32_t requestId, Status status, std::uint64_t faultsBefore, Writer body, std::uint16_t flags = 0) {
  Writer header;
  header.u32(requestId);
  header.u16(static_cast<std::uint16_t>(status));
  const std::uint16_t tainted = kernel::geometryFaults() > faultsBefore ? static_cast<std::uint16_t>(ResponseFlag::Tainted) : std::uint16_t{0};
  header.u16(static_cast<std::uint16_t>(flags | tainted));
  auto bytes = header.take();
  const auto payload = body.take();
  bytes.insert(bytes.end(), payload.begin(), payload.end());
  return bytes;
}

// `get<std::uint32_t>` would take 5.7 for 5, true for 1 and 2^32 + 1 for 1.
std::uint32_t layerParam(const Json& value) {
  if (!value.is_number_integer() || value.get<std::int64_t>() < 1 || value.get<std::int64_t>() > model::layerCount) {
    throw std::invalid_argument("a layer is a whole number from 1 to 256");
  }
  return value.get<std::uint32_t>();
}

void writeMesh(Writer& out, const kernel::Mesh& mesh) {
  out.array<std::uint32_t>(mesh.faceRanges);
  out.array<std::uint32_t>(mesh.edgeRanges);
  out.array<float>(mesh.positions);
  out.array<float>(mesh.normals);
  out.array<std::uint32_t>(mesh.indices);
  out.array<float>(mesh.edgePositions);
  out.array<std::uint32_t>(mesh.bodyRanges);
}

// ExportStl: the chordal tolerance, binary or text, the length of the file's unit, the rank of one body
// (0 for all), then optionally a count of placed documents, each its id, its 16 numbers column by column and
// the indices of its bodies (all for 0xFFFFFFFF), then optionally the angular tolerance in radians, the adjacency
// tolerance in millimetres and a flag that is 0 to write zero normals. With placed
// documents, they make the file in place of `part`.
// Export3mf: the same without the binary flag, each body an object with its name and colour.
template <class Lookup>
void exportStl(const model::Document& part, Reader& in, Writer& result, Lookup document, bool print = false) {
  const double deflection = in.f64();
  const bool binary = print || in.u32() != 0;
  const double unit = in.f64();
  const auto body = in.u32();
  const std::uint32_t count = in.atEnd() ? 0 : in.u32();
  std::vector<kernel::Solid> placed;
  std::vector<const kernel::Solid*> solids;
  std::vector<kernel::PrintLook> looks;
  const auto lookOf = [](const model::Document& from, const model::Body& each) {
    kernel::PrintLook look{each.attributes.value("name", each.name), std::nullopt};
    if (const auto colour = each.attributes.find("color"); colour != each.attributes.end() && colour->is_array() && colour->size() == 3) {
      look.colour = std::array<double, 4>{(*colour)[0].get<double>(), (*colour)[1].get<double>(), (*colour)[2].get<double>(), 1.0 - each.attributes.value("translucency", 0.0) / 100.0};
    }
    if (from.bodies().size() == 1 && !from.name().empty()) {
      look.name = from.name();
    }
    return look;
  };
  if (count == 0) {
    for (const model::Body& each : part.bodies()) {
      solids.push_back(&each.solid);
      looks.push_back(lookOf(part, each));
    }
    if (body > solids.size()) {
      throw ProtocolError("the part has no body " + std::to_string(body));
    }
    if (body > 0) {
      solids = {solids[body - 1]};
      looks = {looks[body - 1]};
    }
  }
  for (std::uint32_t k = 0; k < count; ++k) {
    const model::Document& from = document(in.u32());
    std::array<double, 16> m{};
    for (double& value : m) {
      value = in.f64();
    }
    const kernel::Placement placement{{m[12], m[13], m[14]}, {m[0], m[1], m[2]}, {m[4], m[5], m[6]}, {m[8], m[9], m[10]}};
    const auto& bodies = from.bodies();
    const std::uint32_t chosen = in.u32();
    std::vector<std::size_t> ranks;
    if (chosen == 0xFFFFFFFFU) {
      for (std::size_t rank = 0; rank < bodies.size(); ++rank) {
        ranks.push_back(rank);
      }
    } else {
      for (std::uint32_t n = 0; n < chosen; ++n) {
        ranks.push_back(in.u32());
      }
    }
    for (const std::size_t rank : ranks) {
      if (rank >= bodies.size()) {
        throw ProtocolError("the part has no body " + std::to_string(rank + 1));
      }
      placed.push_back(bodies[rank].solid.placed(placement));
      looks.push_back(lookOf(from, bodies[rank]));
    }
  }
  kernel::StlWriteOptions options;
  if (!in.atEnd()) {
    options.angular = in.f64();
  }
  if (!in.atEnd()) {
    options.adjacency = in.f64();
  }
  if (!in.atEnd()) {
    options.normals = in.u32() != 0;
  }
  for (const kernel::Solid& each : placed) {
    solids.push_back(&each);
  }
  if (solids.empty()) {
    throw ProtocolError("there is no solid to export");
  }
  if (print) {
    result.array<std::byte>(kernel::export3mf(solids, looks, deflection, options.angular, unit > 0.0 ? unit : 1.0));
    return;
  }
  result.array<std::byte>(kernel::exportStl(solids, deflection, binary, unit > 0.0 ? unit : 1.0, options));
}

}  // namespace

namespace {

double opacityOf(const Json& attributes) { return 1.0 - attributes.value("translucency", 0.0) / 100.0; }

// One look for each body, by `Document::looks`; `coloured` when one gives a colour.
std::vector<kernel::StepBodyLook> stepLooksOf(const model::Document& part, bool& coloured) {
  std::vector<kernel::StepBodyLook> looks;
  coloured = false;
  for (const Json& look : part.looks()) {
    kernel::StepBodyLook one;
    const Json& attributes = look.at("attributes");
    if (attributes.contains("color")) {
      const auto rgb = attributes["color"].get<std::array<double, 3>>();
      one.body = std::array<double, 4>{rgb[0], rgb[1], rgb[2], opacityOf(attributes)};
    }
    for (const Json& face : look.value("visual", Json::object()).value("faces", Json::array())) {
      const auto rgb = face.at("material").at("color").get<std::array<double, 3>>();
      one.faces[face.at("id").get<std::size_t>() - look.at("firstFace").get<std::size_t>() + 1] =
          std::array<double, 4>{rgb[0], rgb[1], rgb[2], 1.0 - face.at("material").value("transmission", 0.0)};
    }
    if (attributes.contains("name") && attributes["name"].is_string()) {
      one.name = attributes["name"].get<std::string>();
    }
    coloured = coloured || one.body || !one.faces.empty();
    looks.push_back(std::move(one));
  }
  return looks;
}

std::vector<kernel::StepPmi> stepPmiOf(const model::Document& part) {
  if (part.pmi().empty()) {
    return {};
  }
  const auto view = part.view();
  std::size_t left = 0;
  return model::pmi::forStep(model::pmi::listed(part.pmi(), *view, part.wcs()).pmi, *view, left);
}

// The product of a file is named after its part, never by the library, so that a part written twice gives one text.
std::string productNameOf(const model::Document& part) { return part.name().empty() ? std::string("part") : part.name(); }

bool heldComponents(const model::Document& document) {
  const Json& assembly = document.assembly();
  return assembly.is_object() && assembly.contains("components") && !assembly["components"].empty();
}

// The products of the assembly `root` as `kernel::exportStepAssembly` writes them, the root first: each
// part and subassembly once for each arrangement it is shown in. A suppressed component, one that shows
// the Empty reference set, and one whose part is not loaded are left out; bodies of an assembly's own are
// a part of its name placed where they are.
std::vector<kernel::StepProductWrite> stepProductsOf(const model::Document& root, const model::assembly::Parts& parts, bool pmi) {
  namespace assembly = model::assembly;
  std::vector<kernel::StepProductWrite> products;
  std::map<std::string, std::optional<std::size_t>> made;
  std::vector<std::string> stack;
  const auto partOf = [&](const model::Document& document) -> std::optional<std::size_t> {
    if (document.bodies().empty()) {
      return std::nullopt;
    }
    kernel::StepProductWrite part;
    part.name = productNameOf(document);
    for (const model::Body& body : document.bodies()) {
      part.solids.push_back(&body.solid);
    }
    bool coloured = false;
    part.looks = stepLooksOf(document, coloured);
    if (pmi) {
      part.pmi = stepPmiOf(document);
    }
    products.push_back(std::move(part));
    return products.size() - 1;
  };
  const auto visit = [&](const auto& self, const model::Document& document, std::uint32_t arrangement) -> std::optional<std::size_t> {
    const std::string key = document.identity() + "/" + std::to_string(arrangement);
    if (const auto found = made.find(key); found != made.end()) {
      return found->second;
    }
    if (std::ranges::find(stack, document.identity()) != stack.end() || stack.size() > 64) {
      return std::nullopt;
    }
    Json holder;
    const Json& placed = assembly::arranged(document.assembly(), arrangement, holder);
    if (!placed.is_object() || placed.value("components", Json::array()).empty()) {
      return made[key] = partOf(document);
    }
    stack.push_back(document.identity());
    kernel::StepProductWrite held;
    held.assembly = true;
    held.name = productNameOf(document);
    const std::array<double, 16> identity{1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
    if (const auto own = partOf(document)) {
      held.components.push_back({*own, identity, held.name, std::nullopt});
    }
    for (const Json& component : placed.at("components")) {
      if (component.value("suppressed", false) || component.value("referenceSet", Json("model")) == Json("empty")) {
        continue;
      }
      const model::Document* part = parts.find(assembly::deformedPart(component, document, parts).first);
      if (part == nullptr) {
        continue;
      }
      const auto child = self(self, *part, assembly::usedArrangement(component, part));
      if (!child) {
        continue;
      }
      kernel::StepProductWrite::Component one;
      one.product = *child;
      const Json matrix = assembly::matrixOf(assembly::placementFrom(component.at("transform")));
      for (std::size_t k = 0; k < 16; ++k) {
        one.matrix[k] = matrix.at(k).get<double>();
      }
      one.name = component.value("name", std::string());
      if (component.contains("color")) {
        const auto rgb = component["color"].get<std::array<double, 3>>();
        one.colour = std::array<double, 4>{rgb[0], rgb[1], rgb[2], opacityOf(component)};
      }
      held.components.push_back(std::move(one));
    }
    stack.pop_back();
    if (held.components.empty()) {
      return made[key] = std::nullopt;
    }
    products.push_back(std::move(held));
    return made[key] = products.size() - 1;
  };
  const auto top = visit(visit, root, assembly::activeArrangement(root.assembly()));
  if (!top || !products[*top].assembly) {
    return {};
  }
  // The root first, the others in the order they were made.
  std::vector<std::size_t> at(products.size());
  std::vector<kernel::StepProductWrite> ordered;
  ordered.reserve(products.size());
  ordered.push_back(std::move(products[*top]));
  at[*top] = 0;
  for (std::size_t k = 0; k < products.size(); ++k) {
    if (k != *top) {
      at[k] = ordered.size();
      ordered.push_back(std::move(products[k]));
    }
  }
  for (kernel::StepProductWrite& product : ordered) {
    for (kernel::StepProductWrite::Component& component : product.components) {
      component.product = at[component.product];
    }
  }
  return ordered;
}

}  // namespace

namespace {

std::uint64_t freshInstance() {
  static std::atomic<std::uint64_t> last{0};
  const auto now = static_cast<std::uint64_t>(
      std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::system_clock::now().time_since_epoch()).count());
  std::uint64_t seen = last.load();
  std::uint64_t mine = 0;
  do {
    mine = std::max(now, seen + 1000000);
  } while (!last.compare_exchange_weak(seen, mine));
  return mine;
}

// The requests that change nothing a later `assembly.state` or `session.save` would give, but for the
// `last` layouts `pmi.list` renews, which follow from the state they are kept with.
bool reading(const std::string& method, const Json& params) {
  static const std::set<std::string> read = {"hello", "engine.modules", "doc.state", "assembly.state", "doc.names", "doc.looks", "doc.vertices", "doc.bodies", "session.save",
                                              "material.library", "visualMaterial.library", "sketch.solve", "sketch.project", "doc.plane", "feature.content", "doc.wireframe", "wcs.get", "doc.steps", "session.links", "sketch.regions", "doc.facets", "select.query", "select.nearest", "select.chain", "select.related", "pmi.lay", "pmi.list", "measurement.list", "sheetMetal.exportFlatPattern",
                                              "family.columns", "family.members", "family.verify", "family.match", "family.report", "library.catalog", "library.fit",
                                              "study.check", "study.gluing", "study.connections", "mesh.generate", "mesh.clear", "mesh.state", "mesh.surface", "solve.run", "results.summary", "results.field"};
  return read.contains(method) || method.starts_with("measure.") || method.starts_with("evaluate.") || (method == "doc.save" && !params.value("file", false)) ||
         (method == "doc.saveFiles" && params.contains("only") && params["only"].is_array() && params["only"].empty());
}

// The direction of a constraint or a load given by a reference of the part is the one it designates
// when the study is saved, kept beside the reference that the dialog reads back.
Json withDirections(Json study, const model::Document& part) {
  std::shared_ptr<const model::PartView> view;
  for (const char* list : {"constraints", "loads"}) {
    if (!study.is_object() || !study.contains(list) || !study[list].is_array()) {
      continue;
    }
    for (Json& item : study[list]) {
      if (!item.is_object() || !item.contains("directionRef") || item.value("mode", "direction") != "direction") {
        continue;
      }
      if (!view) {
        view = part.view();
      }
      try {
        const kernel::Axis axis = view->axis(item["directionRef"]);
        item["direction"] = Json::array({axis.direction[0], axis.direction[1], axis.direction[2]});
      } catch (const Json::exception&) {
        throw std::invalid_argument(item.value("name", std::string("a load")) + " has a direction that is not an axis reference");
      } catch (const std::exception& error) {
        throw std::invalid_argument(item.value("name", std::string("a load")) + ": " + error.what());
      }
    }
  }
  return study;
}

}  // namespace

Json Session::savedFacets(const std::string& content) const {
  const timing::Stage peeking("facets.peek");
  Json file;
  try {
    file = Json::parse(content);
  } catch (const Json::parse_error&) {
    throw ProtocolError("this is not a part or an assembly file");
  }
  const Json embedded = file.is_object() ? file.value("contents", Json::object()) : Json::object();
  Json described = Json::object();
  Json texts = Json::object();
  const auto give = [&](const Json& key) {
    if (key.is_string() && embedded.is_object() && embedded.contains(key.get<std::string>()) && embedded[key.get<std::string>()].is_string()) {
      texts[key.get<std::string>()] = embedded[key.get<std::string>()];
    }
  };
  const auto partOf = [&](const Json& part) {
    const std::string model = model::facets::modelKey(part);
    Json entry = {{"model", model}, {"facets", nullptr}};
    const Json facets = part.is_object() ? part.value("facets", Json()) : Json();
    if (facets.is_object() && facets.value("model", "") == model && facets.contains("key") && facets["key"].is_string()) {
      entry["facets"] = facets["key"];
      give(facets["key"]);
    }
    return entry;
  };
  Json picture;
  if (file.is_object() && markers::is(file.value("format", ""), "part")) {
    const std::string identity = file.value("id", "");
    Json entry = partOf(file);
    // A part file of a work folder that holds components draws them by its own picture.
    if (const Json held = file.value("picture", Json()); held.is_object() && held.contains("key") && held["key"].is_string()) {
      picture = held["key"];
      give(picture);
    } else if (!entry["facets"].is_null()) {
      picture = {{"format", 1},
                 {"parts", Json::array({{{"part", identity}, {"model", entry["model"]}, {"facets", entry["facets"]}}})},
                 {"occurrences", Json::array({Json::array({0, model::assembly::matrixOf(kernel::Placement{}), nullptr})})}};
    }
    described[identity] = std::move(entry);
  } else if (file.is_object() && markers::is(file.value("format", ""), "assembly") && file.contains("parts") && file["parts"].is_array()) {
    for (const Json& part : file["parts"]) {
      if (part.is_object() && part.contains("id") && part["id"].is_string() && part.contains("content")) {
        described[part["id"].get<std::string>()] = partOf(part["content"]);
      }
    }
    if (!file["parts"].empty() && file["parts"][0].is_object()) {
      const Json root = file["parts"][0].value("content", Json::object());
      const Json held = root.is_object() ? root.value("picture", Json()) : Json();
      if (held.is_object() && held.contains("key") && held["key"].is_string()) {
        picture = held["key"];
        give(picture);
      }
    }
  } else {
    throw ProtocolError("this is not a part or an assembly file");
  }
  return {{"parts", std::move(described)}, {"picture", std::move(picture)}, {"texts", std::move(texts)}, {"engine", model::facets::engine()}};
}

Session::Session(std::string engineVersion)
    : engineVersion_(std::move(engineVersion)), faultsBefore_(kernel::geometryFaults()), releaser_(std::make_shared<Releaser>()), instance_(freshInstance()), stateClock_(instance_) {
  kernel::catchGeometryFaults();
}

model::Document& Session::document(std::uint32_t id) {
  const auto found = documents_.find(id);
  if (found == documents_.end()) {
    if (const Variant* variant = variantWithId(id); variant != nullptr) {
      return *variant->document;
    }
    throw ProtocolError("unknown document " + std::to_string(id));
  }
  return found->second;
}

const Session::Variant* Session::variantWithId(std::uint32_t id) const {
  for (const auto& [identity, variant] : variants_) {
    if (variant.id == id && variant.document) {
      return &variant;
    }
  }
  return nullptr;
}

void Session::keepMember(std::uint32_t id) {
  const auto open = documents_.find(id);
  if (open == documents_.end() || !open->second.member().is_object() || editedMember(id)) {
    return;
  }
  const auto revision = revisions_.find(id);
  memberKept_[id] = {open->second.save(), isSaved(id), revision != revisions_.end() ? revision->second : 0};
}

bool Session::editedMember(std::uint32_t id) const {
  const auto open = documents_.find(id);
  const auto kept = memberKept_.find(id);
  return open != documents_.end() && open->second.member().is_object() && kept != memberKept_.end() && !isSaved(id) &&
         (kept->second.content.empty() || !revisions_.contains(id) || kept->second.revision != revisions_.at(id));
}

Json Session::call(const std::string& method, const Json& params) {
  if (method == "hello") {
    return {{"engineVersion", engineVersion_}, {"geometryLibrary", kernel::geometryLibraryVersion()}};
  }
  if (method == "engine.modules") {
    return {{"modules", platform::loadedModules()}};
  }
  if (params.is_object() && params.contains("doc") && params["doc"].is_number_unsigned() && !reading(method, params) &&
      variantWithId(params["doc"].get<std::uint32_t>()) != nullptr) {
    throw ProtocolError("a deformed component shows a copy of its part made for it, which cannot be changed: change the part itself, or the values the component gives it");
  }
  if (params.is_object() && params.contains("doc") && params["doc"].is_number_unsigned() && !reading(method, params) && !method.starts_with("family.") &&
      method != "doc.close" && method != "doc.save" && method != "doc.saveFiles" && method != "doc.loadState") {
    // Save names the part it writes: a member keeps its name, so a rename to it is no change.
    const auto open = documents_.find(params["doc"].get<std::uint32_t>());
    const bool sameName = method == "doc.rename" && open != documents_.end() && params.contains("name") && params["name"] == open->second.name();
    if (!sameName) {
      keepMember(params["doc"].get<std::uint32_t>());
    }
  }
  if (method == "sketch.solve") {
    Json solved = params.at("sketch");
    // With a document, dimensions given as formulas take their values from its expressions.
    Json evaluated = solved;
    if (params.contains("doc") && evaluated.contains("constraints")) {
      const model::Document& owner = document(params["doc"].get<std::uint32_t>());
      const model::Expressions known = owner.expressionValuesWith(params.value("feature", 0U), solved);
      for (auto& constraint : evaluated["constraints"]) {
        if (constraint.contains("value") && constraint["value"].is_string()) {
          constraint["value"] = known.evaluate(constraint["value"].get<std::string>());
        }
      }
    }
    auto sketch = model::sketchFromJson(evaluated);
    std::optional<sketch::Drag> drag;
    if (params.contains("drag")) {
      const auto& d = params["drag"];
      drag = sketch::Drag{d.at("point").get<std::uint32_t>(), d.at("x").get<double>(), d.at("y").get<double>()};
    }
    const bool withStatus = params.value("status", true);
    const auto held = model::holdProjected(evaluated.value("entities", Json::array()), sketch);
    auto outcome = sketch::solve(sketch, drag, withStatus);
    model::releaseProjected(held, sketch, outcome);
    // Only the entities move: the constraints go back as they came, formulas included.
    model::sketchToJson(sketch, evaluated);
    solved["entities"] = evaluated["entities"];
    if (!solved.contains("constraints")) {
      solved["constraints"] = Json::array();
    }
    Json result = {{"sketch", std::move(solved)}, {"solved", outcome.solved}, {"dof", outcome.dof},
                   {"failed", outcome.failed}, {"redundant", outcome.redundant}};
    if (withStatus) {
      result["status"] = model::statusToJson(outcome);
    }
    return result;
  }
  if (method == "doc.create") {
    model::Document fresh;
    fresh.setName(params.value("name", ""), false);
    fresh.setUnits(params.value("units", std::string("mm")));
    const std::uint32_t id = adopt(std::move(fresh));
    // Empty, it holds nothing a file would have to keep.
    savedAt_[id] = revisions_[id];
    return {{"doc", id}, {"part", documents_.at(id).identity()}};
  }
  if (method == "doc.importStep") {
    return importStep(params);
  }
  if (method == "sketch.readDxf") {
    return model::dxf::readSketch(params.at("content").get_ref<const std::string&>(), params);
  }
  if (method == "session.links") {
    return links();
  }
  if (method == "session.updateLinks") {
    // Links follow their sources by themselves; this reads again those whose source was missing.
    std::set<std::string> identities;
    for (const auto& [id, document] : documents_) {
      identities.insert(document.identity());
    }
    refresh(identities);
    return links();
  }
  if (method == "doc.loadState") {
    return setLoadState(params);
  }
  if (method == "doc.facets") {
    return savedFacets(params.at("content").get<std::string>());
  }
  if (method == "doc.load") {
    // A part, or an assembly with its parts in one file.
    std::vector<std::uint32_t> loaded;
    std::vector<std::uint32_t> replaced;
    try {
      Json problems = Json::array();
      std::vector<std::uint32_t> copies;
      const Json given = params.value("contents", Json::object());
      if (!given.is_object() || std::any_of(given.begin(), given.end(), [](const Json& value) { return !value.is_string(); })) {
        throw ProtocolError("contents must map keys to the text of imported files");
      }
      if (const std::string path = params.value("path", std::string()); !path.empty() && !paths::valid(path)) {
        throw ProtocolError("a path must be relative to the work folder and name a file: " + path);
      }
      auto pending = params.contains("files") ? parseFiles(params["files"]) : std::map<std::string, std::pair<std::string, std::string>>();
      // The parts of a work folder open lightweight by the components of every file read, as those of one file do.
      std::size_t from = lightweightFrom(params);
      if (!pending.empty() && from != 0 && from != std::numeric_limits<std::size_t>::max()) {
        std::size_t components = componentsIn(Json::parse(params.at("content").get<std::string>()));
        for (const auto& [identity, file] : pending) {
          const Json content = Json::parse(file.first, nullptr, false);
          components += content.is_object() ? componentsIn(content) : 0;
        }
        from = components >= from ? 0 : std::numeric_limits<std::size_t>::max();
      }
      const std::string scope = params.value("scope", "all");
      if (scope != "all" && scope != "structure") {
        throw ProtocolError(R"(scope is "all" or "structure", not ")" + scope + '"');
      }
      interpartMoved_.clear();
      // Only the building of the file's own parts is interrupted, before anything is taken: a replacement takes the
      // place of open documents, and the files resolved after it remember places and mark assemblies as they open.
      interruptibleOpen_ = !params.value("replace", false);
      displayedOnly_ = params.value("load", "automatic") == "partial" && params.value("part", std::string()).empty();
      keepMinimal_ = params.value("load", "automatic") == "lightweight";
      struct Reset {
        bool& flag;
        bool& displayed;
        bool& minimal;
        ~Reset() { flag = false; displayed = false; minimal = false; }
      } reset{interruptibleOpen_, displayedOnly_, keepMinimal_};
      const std::uint32_t id = open(params.at("content").get<std::string>(), loaded, params.value("replace", false), &replaced, &problems,
                                    params.value("part", std::string()), &copies, given.get<std::map<std::string, std::string>>(),
                                    params.value("path", std::string()), from, scope == "structure");
      interruptibleOpen_ = false;
      displayedOnly_ = false;
      if (params.value("file", false)) {
        for (const std::uint32_t one : loaded) {
          // A part that read a new value of another part as it opened differs from its file.
          if (std::find(copies.begin(), copies.end(), one) == copies.end() && !interpartMoved_.contains(one)) {
            savedAt_[one] = revisions_[one];
          }
        }
      }
      Json resolution = params.contains("files") ? resolveFiles(std::move(pending), loaded, problems, from) : Json::object();
      // A member closed on purpose is made again when a file that shows it is opened and its own is not found.
      for (const std::uint32_t one : loaded) {
        for (const Json& component : documents_.at(one).assembly().is_object() ? documents_.at(one).assembly().value("components", Json::array()) : Json::array()) {
          closedMembers_.erase(component.value("part", std::string()));
        }
      }
      progress("measuring");
      measure(loaded);
      // A feature that could not be rebuilt is said when the file is opened, not found out later.
      for (const std::uint32_t one : loaded) {
        // A lightweight part tells what could not be rebuilt when it is built.
        if (documents_.at(one).lightweight()) {
          continue;
        }
        for (const model::Feature& feature : documents_.at(one).features()) {
          if (!feature.error.empty()) {
            problems.push_back({{"doc", one}, {"part", documents_.at(one).name()}, {"feature", feature.id}, {"type", feature.type}, {"message", feature.error}});
          }
        }
      }
      Json result = {{"doc", id},          {"documents", loaded},           {"replaced", replaced},
                     {"problems", std::move(problems)}, {"unresolved", unresolvedParts()}, {"lightweight", lightweightDocuments()}};
      result.update(resolution);
      result["templates"] = awaitedTemplates();
      return result;
    } catch (...) {
      for (const std::uint32_t kept : replaced) {
        loaded.erase(std::remove(loaded.begin(), loaded.end(), kept), loaded.end());
      }
      for (const std::uint32_t made : loaded) {
        if (const auto open = documents_.find(made); open != documents_.end()) {
          std::erase_if(frozenViews_, [&](const auto& entry) { return std::get<0>(entry.first) == open->second.identity(); });
        }
        documents_.erase(made);
        revisions_.erase(made);
        views_.erase(made);
        status_.erase(made);
      }
      throw;
    }
  }
  if (method == "session.save") {
    Json documents = Json::array();
    // A document whose revision the caller holds, from this engine, with the same options, is not written again.
    const Json since = params.value("since", Json::object());
    const bool skipping = since.is_object() && since.value("instance", Json()) == Json(instance_) && params.value("history", false) && params.value("kept", true);
    const Json held = skipping ? since.value("revisions", Json::object()) : Json::object();
    // A save without history only wants part names (Add Component, Make Unique): it does not mesh.
    std::set<std::uint32_t> facetted;
    if (params.value("history", false)) {
      // Each document as `doc.save` gives it, facets included. The engine answers one request at a time: the
      // facets of a big opening are made over several automatic saves, and a part held by the caller is written
      // again once they are. Facets are optional in an archive.
      std::vector<std::uint32_t> written;
      for (const auto& [id, document] : documents_) {
        const auto at = facetsAt_.find(id);
        if (!(held.is_object() && held.value(std::to_string(id), Json()) == Json(revisions_[id])) || at == facetsAt_.end() || at->second != revisions_[id]) {
          written.push_back(id);
        }
      }
      for (const std::uint32_t id : refreshFacets(written, autosaveFacetSeconds_)) {
        facetted.insert(id);
      }
    }
    for (const auto& [id, document] : documents_) {
      const bool history = params.value("history", false);
      if (held.is_object() && held.value(std::to_string(id), Json()) == Json(revisions_[id]) && !facetted.contains(id)) {
        documents.push_back({{"doc", id}, {"revision", revisions_[id]}, {"saved", isSaved(id)}, {"unchanged", true}});
        continue;
      }
      Json entry = document.archive(history);
      // The page keeps what it was sent: an imported file of tens of megabytes is sent once, not at each save.
      if (entry.contains("contents")) {
        const Json known = params.value("knownContents", Json::array());
        Json keys = Json::array();
        for (auto content = entry["contents"].begin(); content != entry["contents"].end();) {
          keys.push_back(content.key());
          content = std::find(known.begin(), known.end(), Json(content.key())) != known.end() ? entry["contents"].erase(content) : std::next(content);
        }
        entry["contentKeys"] = std::move(keys);
        if (entry["contents"].empty()) {
          entry.erase("contents");
        }
      }
      // Without `kept`, as when only the names of the parts are wanted, no kept view is written.
      if (params.value("kept", true)) {
        if (Json kept = keptViewsOf(document, history); !kept.is_null()) {
          Json content = Json::parse(entry["content"].get<std::string>());
          content["keptViews"] = std::move(kept);
          entry["content"] = content.dump(1);
        }
      }
      entry["doc"] = id;
      entry["revision"] = revisions_[id];
      entry["saved"] = isSaved(id);
      documents.push_back(std::move(entry));
    }
    Json work = Json::array();
    for (const auto& [displayed, path] : workParts_) {
      work.push_back({{"doc", displayed}, {"occurrence", path}});
    }
    Json result = {{"documents", std::move(documents)}, {"nextDocument", nextDocument_}, {"workParts", std::move(work)}, {"instance", instance_}};
    if (params.value("history", false)) {
      // The parts Structure Only left unloaded, with their texts kept apart as those of the documents are.
      Json carried = Json::array();
      const Json known = params.value("knownContents", Json::array());
      for (const auto& [identity, held] : carried_) {
        Json entry = {{"part", identity}, {"name", held.value("name", std::string())}};
        if (!held["file"].is_null()) {
          Json file = held["file"];
          Json keys = Json::array();
          Json texts = Json::object();
          if (file.contains("contents")) {
            for (auto text = file["contents"].begin(); text != file["contents"].end(); ++text) {
              keys.push_back(text.key());
              if (std::find(known.begin(), known.end(), Json(text.key())) == known.end()) {
                texts[text.key()] = *text;
              }
            }
            file.erase("contents");
          }
          entry["content"] = file.dump(1);
          entry["contentKeys"] = std::move(keys);
          entry["contents"] = std::move(texts);
        }
        carried.push_back(std::move(entry));
      }
      result["carried"] = std::move(carried);
    }
    return result;
  }
  if (method == "session.restore") {
    // Every document is rebuilt before any is replaced: one that cannot be read leaves the session as it was.
    std::map<std::uint32_t, model::Document> restored;
    std::set<std::string> identities;
    std::size_t components = 0;
    for (const Json& entry : params.at("documents")) {
      if (entry.is_object() && entry.contains("content") && entry["content"].is_string()) {
        const Json content = Json::parse(entry["content"].get<std::string>(), nullptr, false);
        components += content.is_object() ? componentsIn(content) : 0;
      }
    }
    const bool lightweight = components >= lightweightFrom(params);
    std::uint32_t next = 1;
    Json ids = Json::array();
    const std::size_t count = params.at("documents").size();
    for (const Json& entry : params.at("documents")) {
      progress("building", restored.size(), count);
      const auto id = entry.at("doc").get<std::uint32_t>();
      if (id == 0 || !restored.emplace(id, model::Document::fromArchive(entry, lightweight)).second) {
        throw ProtocolError("a document id is null or given twice: " + std::to_string(id));
      }
      model::assembly::check(restored.at(id).assembly());
      // Components find their part by its identity: two documents cannot share one.
      if (!identities.insert(restored.at(id).identity()).second) {
        throw ProtocolError("two documents of the session to restore are the same part");
      }
      next = std::max(next, id + 1);
      ids.push_back(id);
    }
    documents_ = std::move(restored);
    carried_.clear();
    closedMembers_.clear();
    memberKept_.clear();
    for (const Json& entry : params.value("carried", Json::array())) {
      const std::string identity = entry.is_object() && entry.contains("part") && entry["part"].is_string() ? entry["part"].get<std::string>() : std::string();
      if (identity.empty()) {
        continue;
      }
      Json file;
      // Without its text, or with one of the texts it names missing, the part is named but not held.
      if (entry.contains("content") && entry["content"].is_string()) {
        file = Json::parse(entry["content"].get<std::string>(), nullptr, false);
        if (!file.is_object()) {
          file = Json();
        }
        const Json texts = entry.value("contents", Json::object());
        for (const Json& key : file.is_null() ? Json::array() : entry.value("contentKeys", Json::array())) {
          if (!key.is_string() || !texts.contains(key.get<std::string>())) {
            file = Json();
            break;
          }
          file["contents"][key.get<std::string>()] = texts[key.get<std::string>()];
        }
      }
      carried_[identity] = {{"name", entry.value("name", std::string())}, {"file", std::move(file)}};
    }
    workParts_.clear();
    for (const Json& work : params.value("workParts", Json::array())) {
      if (documents_.contains(work.at("doc").get<std::uint32_t>())) {
        workParts_[work["doc"].get<std::uint32_t>()] = work.at("occurrence").get<std::vector<std::uint32_t>>();
      }
    }
    linkSeen_.clear();
    drawingViews_.clear();
    shadings_.clear();
    dimensionMemory_.clear();
    holeMemory_.clear();
    masses_.clear();
    previews_.clear();
    views_.clear();
    status_.clear();
    interference_.clear();
    revisions_.clear();
    savedAt_.clear();
    variants_.clear();
    for (const auto& [id, document] : documents_) {
      revisions_[id] = ++clock_;
    }
    for (const Json& entry : params.at("documents")) {
      const auto id = entry.at("doc").get<std::uint32_t>();
      if (entry.value("saved", false)) {
        savedAt_[id] = revisions_[id];
      } else if (documents_.contains(id) && documents_.at(id).member().is_object()) {
        memberKept_[id] = KeptMember{};
      }
    }
    exactWorkParts();
    std::set<std::string> assemblies;
    for (const auto& [id, document] : documents_) {
      if (document.assembly().is_object()) {
        assemblies.insert(document.identity());
      }
    }
    // Before the refresh: the copies deformed components show draw their ids from it.
    nextDocument_ = std::max(next, params.value("nextDocument", 1U));
    progress("assembling");
    refresh(assemblies);
    Json problems = Json::array();
    // What the session kept is replaced whole by what the documents restored keep.
    frozenViews_.clear();
    for (const Json& entry : params.at("documents")) {
      const auto restored = entry.at("doc").get<std::uint32_t>();
      Json unread = adoptKeptViews(restored, Json::parse(entry.at("content").get<std::string>()));
      problems.insert(problems.end(), unread.begin(), unread.end());
      for (Json problem : document(restored).loadProblems()) {
        problem["doc"] = restored;
        problem["part"] = document(restored).name();
        problems.push_back(std::move(problem));
      }
    }
    return {{"documents", std::move(ids)}, {"problems", std::move(problems)}};
  }

  if (method == "material.library") {
    return {{"materials", model::materialLibrary()}};
  }
  if (method == "visualMaterial.library") {
    return {{"materials", model::visualMaterialLibrary()}};
  }
  if (auto answered = callAnimation(method, params)) {
    return std::move(*answered);
  }
  if (auto answered = callSimulation(method, params)) {
    return std::move(*answered);
  }
  if (auto answered = callFiles(method, params)) {
    return std::move(*answered);
  }
  if (auto answered = callFamily(method, params)) {
    return std::move(*answered);
  }
  if (auto answered = callLibrary(method, params)) {
    return std::move(*answered);
  }
  if (auto answered = callDrawing(method, params)) {
    return std::move(*answered);
  }
  if (auto answered = callAssembly(method, params)) {
    return std::move(*answered);
  }
  // A displayed assembly whose work part is a component sends it what makes and changes features.
  const bool toWorkPart = method.starts_with("feature.") || method.starts_with("group.") || method.starts_with("expression.") ||
                          method == "body.setAttributes" || method == "body.paste" || method == "material.assign" || method == "sheetMetal.preferences" || method == "sheetMetal.exportFlatPattern" || method == "material.save" || method == "material.remove" || method == "visualMaterial.assign" || method == "visualMaterial.remove" || method == "csys.setDisplay" || method == "display.set" || method == "layer.move" || method == "layer.setWork" || method == "layer.setDefaults" || method == "sketch.regions" ||
                          method == "doc.plane" || method == "sketch.project" || method == "doc.steps" || method == "doc.revert" || method == "select.nearest";
  if (toWorkPart && !context_ && params.contains("doc") && params["doc"].is_number_unsigned()) {
    if (const auto context = workContext(params["doc"].get<std::uint32_t>())) {
      return callInWorkPart(method, params, *context);
    }
  }
  if (auto answered = callAssemblyFeature(method, params)) {
    return std::move(*answered);
  }
  const auto id = params.at("doc").get<std::uint32_t>();
  model::Document& target = document(id);
  // Any change makes a pending preview stale, and is followed by the assemblies that show the part.
  const auto changed = [&] {
    touched(id);
    return Json::object();
  };
  if (method == "doc.state") {
    Json state = target.state(params.value("measured", true));
    state["revision"] = revisions_[id];
    state["saved"] = isSaved(id);
    if (editedMember(id)) {
      state["memberEdited"] = true;
    }
    if (target.assembly().is_object()) {
      // The page that holds the assembly of this revision is not sent it again.
      const AssemblyMemo& memo = assemblyMemo(id);
      state["assemblyRevision"] = memo.revision;
      if (params.value("assemblySince", Json()) != Json(memo.revision)) {
        state["assembly"] = assemblyFor(memo, params.value("assemblySince", Json()));
      }
    }
    return state;
  }
  if (method == "doc.names") {
    const auto before = params.value("before", 0U);
    if (before == 0 && target.lightweight()) {
      if (const std::string* text = target.currentFacets(); text != nullptr) {
        if (std::optional<model::facets::Read> read = model::facets::read(*text); read.has_value()) {
          return std::move(read->names);
        }
      }
    }
    return before != 0 ? model::namesOf(target.bodiesBefore(before), true) : model::namesOf(target.bodies(), true);
  }
  if (method == "doc.looks") {
    return {{"bodies", target.looks()}};
  }
  if (method == "doc.vertices") {
    // Every vertex of the bodies with its position, in the order of the ids that run over them.
    const auto before = params.value("before", 0U);
    const std::vector<model::Body> held = before != 0 ? target.bodiesBefore(before) : std::vector<model::Body>{};
    const std::vector<model::Body>& bodies = before != 0 ? held : target.bodies();
    Json vertices = Json::array();
    std::uint32_t id = 0;
    for (const model::Body& body : bodies) {
      const auto names = body.solid.vertexNames();
      for (std::uint32_t local = 1; local <= names.size(); ++local) {
        vertices.push_back({{"id", ++id}, {"name", names[local - 1]}, {"body", body.name}, {"position", body.solid.vertexPoint(local)}});
      }
    }
    return {{"vertices", std::move(vertices)}};
  }
  if (method == "select.query") {
    return model::selectQuery(target, target.bodies(), params);
  }
  if (method == "select.nearest") {
    return model::selectNearest(target.bodies(), params);
  }
  if (method == "select.chain") {
    return model::selectChain(target.bodies(), params);
  }
  if (method == "select.related") {
    const auto before = params.value("before", 0U);
    if (before != 0) {
      return model::selectRelated(target.bodiesBefore(before), params);
    }
    return model::selectRelated(target.bodies(), params);
  }
  if (method == "doc.bodies") {
    const auto before = params.value("before", 0U);
    const auto describeWithLayers = [&](const std::vector<model::Body>& bodies) {
      Json described = model::describe(bodies);
      for (std::size_t index = 0; index < bodies.size(); ++index) {
        described[index]["layer"] = target.layerOfBody(bodies[index]);
      }
      return described;
    };
    return {{"bodies", before != 0 ? describeWithLayers(target.bodiesBefore(before)) : describeWithLayers(target.bodies())}};
  }
  if (method == "feature.content") {
    // The picture of a raster image, which `doc.state` leaves out as it leaves out an imported file.
    const auto id = params.at("id").get<std::uint32_t>();
    for (const model::Feature& stored : target.features()) {
      if (stored.id == id && stored.type == "rasterImage" && stored.params.contains("content")) {
        return {{"content", stored.params["content"]}};
      }
    }
    throw std::invalid_argument("feature " + std::to_string(id) + " is no raster image");
  }
  if (method == "doc.plane") {
    return target.resolvePlane(params.at("plane"), params.value("before", 0U));
  }
  if (method == "sketch.project") {
    return target.projectOnSketch(params);
  }
  if (method == "doc.wireframe") {
    return target.wireframe(params.value("before", 0U)).description;
  }
  if (method.starts_with("evaluate.")) {
    return target.evaluate(method.substr(9), params);
  }
  if (method == "wcs.get") {
    return {{"wcs", target.state()["wcs"]}};
  }
  if (method == "wcs.set") {
    target.setWcs(params);
    changed();
    return {{"wcs", target.state()["wcs"]}};
  }
  if (method == "doc.undo") {
    const std::size_t steps = target.steps();
    target.undo();
    followUndoneRename(id, steps, true);
    Json result = changed();
    if (const auto held = replacedWork_.find(id); held != replacedWork_.end() && !workParts_.contains(id)) {
      if (const auto path = held->second.find(steps); path != held->second.end()) {
        workParts_[id] = path->second;
        exactWorkParts();
      }
    }
    return result;
  }
  if (method == "doc.redo") {
    target.redo();
    followUndoneRename(id, target.steps(), false);
    Json result = changed();
    if (const auto held = replacedWork_.find(id); held != replacedWork_.end()) {
      if (const auto path = held->second.find(target.steps()); path != held->second.end()) {
        if (const auto work = workParts_.find(id); work != workParts_.end() && work->second == path->second) {
          workParts_.erase(work);
        }
      }
    }
    return result;
  }
  if (method == "doc.steps") {
    return {{"steps", target.steps()}};
  }
  if (method == "doc.revert") {
    target.revertTo(params.at("steps").get<std::size_t>());
    return changed();
  }
  if (method == "doc.join") {
    target.joinSteps(params.at("steps").get<std::size_t>());
    return {{"steps", target.steps()}};
  }
  // What a link copies is worked out by the session, which sees the other parts.
  const auto linked = [&](const Json& given, std::uint32_t feature) {
    if (feature == 0) {
      return params.value("type", "") == "waveLink" ? prepareLink(id, given, nullptr) : given;
    }
    for (const model::Feature& stored : target.features()) {
      if (stored.id == feature && stored.type == "waveLink") {
        return prepareLink(id, given, &stored.params);
      }
    }
    return given;
  };
  if (method == "feature.add") {
    // `more`: further features of the type after it, `names` naming each: one step and one rebuild, as an import of
    // several solids makes them. `suppressed`: placeholders that are never built.
    if (params.contains("more") || params.contains("suppressed")) {
      const auto type = params.at("type").get<std::string>();
      const bool suppressed = params.value("suppressed", false);
      if ((type != "importedBody" && type != "placeholder") || (suppressed && type != "placeholder") || params.contains("after")) {
        throw std::invalid_argument("only imported bodies and placeholders are added several at once, at the end, and only placeholders suppressed");
      }
      std::vector<Json> made{params.at("params")};
      for (const Json& more : params.value("more", Json::array())) {
        made.push_back(more);
      }
      const auto ids = target.add(type, std::move(made), params.value("names", std::vector<std::string>{}), suppressed);
      changed();
      return {{"id", ids.front()}, {"ids", ids}};
    }
    if (!params.contains("after")) {
      const auto feature = target.add(params.at("type").get<std::string>(), linked(params.at("params"), 0));
      changed();
      return {{"id", feature}};
    }
    // Inserted just after that feature, built on the part as it is there, the rollback of the part
    // left as it was: one step of undo, nothing changed if refused.
    const std::size_t steps = target.steps();
    const std::uint32_t current = target.current();
    std::uint32_t feature = 0;
    try {
      const auto after = params.at("after").get<std::uint32_t>();
      target.makeCurrent(after);
      feature = target.add(params.at("type").get<std::string>(), linked(params.at("params"), 0));
      target.makeCurrent(current == after ? feature : current);
    } catch (...) {
      target.revertTo(steps);
      throw;
    }
    target.joinSteps(steps);
    changed();
    return {{"id", feature}};
  }
  if (method == "feature.update") {
    target.update(params.at("id").get<std::uint32_t>(), linked(params.at("params"), params.at("id").get<std::uint32_t>()));
    return changed();
  }
  if (method == "feature.remove") {
    target.remove(params.at("id").get<std::uint32_t>());
    return changed();
  }
  if (method == "feature.rename") {
    target.rename(params.at("id").get<std::uint32_t>(), params.at("name").get<std::string>());
    return changed();
  }
  if (method == "group.add") {
    const auto group = target.addGroup(params.at("name").get<std::string>(), params.value("features", std::vector<std::uint32_t>{}),
                                       params.value("groups", std::vector<std::uint32_t>{}), params.value("parent", 0U));
    Json result = changed();
    result["id"] = group;
    return result;
  }
  if (method == "group.update") {
    target.updateGroup(params.at("id").get<std::uint32_t>(),
                       params.contains("name") ? std::optional(params["name"].get<std::string>()) : std::nullopt,
                       params.contains("features") ? std::optional(params["features"].get<std::vector<std::uint32_t>>()) : std::nullopt,
                       params.contains("groups") ? std::optional(params["groups"].get<std::vector<std::uint32_t>>()) : std::nullopt);
    return changed();
  }
  if (method == "group.remove") {
    target.removeGroup(params.at("id").get<std::uint32_t>());
    return changed();
  }
  if (method == "sheetMetal.preferences") {
    Json given = params;
    given.erase("doc");
    target.setSheetMetal(given);
    return changed();
  }
  if (method == "sheetMetal.exportFlatPattern") {
    // The flat pattern named, or the last one the part built.
    const model::Feature* chosen = nullptr;
    for (const model::Feature& feature : target.features()) {
      const bool named = params.contains("feature") ? params["feature"] == feature.id : feature.error.empty() && !feature.suppressed;
      if (feature.type == "sheetFlatPattern" && named) {
        chosen = &feature;
      }
    }
    if (chosen == nullptr || !chosen->info.contains("flatPattern")) {
      throw std::invalid_argument("the part has no flat pattern to export");
    }
    const std::vector<std::string> kinds = params.value("kinds", std::vector<std::string>{"bendUpCentre", "bendDownCentre", "bendTangent", "interiorCutout"});
    return Json{{"feature", chosen->id}, {"view", chosen->info["flatPattern"].at("view")}, {"dxf", model::drawing::flatPatternDxf(chosen->info["flatPattern"], kinds)}};
  }
  if (method == "material.assign") {
    std::vector<std::string> bodies;
    for (const Json& body : params.value("bodies", Json::array())) {
      bodies.push_back(body.is_string() ? body.get<std::string>() : std::to_string(body.get<std::uint32_t>()));
    }
    const Json& material = params.at("material");
    if (!material.is_null() && !material.is_string()) {
      throw std::invalid_argument("material is the name of a material, or null to take it away");
    }
    target.assignMaterial(bodies, params.value("part", false), material.is_null() ? "" : material.get<std::string>());
    return changed();
  }
  if (method == "visualMaterial.assign") {
    const auto names = [&](const char* key) {
      std::vector<std::string> list;
      for (const Json& name : params.value(key, Json::array())) {
        list.push_back(name.is_string() ? name.get<std::string>() : std::to_string(name.get<std::uint32_t>()));
      }
      return list;
    };
    const Json material = params.value("material", Json());
    if (!material.is_null() && !material.is_string()) {
      throw std::invalid_argument("material is the name of a visual material, or null to take it away");
    }
    target.assignVisualMaterial(names("bodies"), names("faces"), material.is_null() ? "" : material.get<std::string>(), params.value("record", Json()));
    return changed();
  }
  if (method == "visualMaterial.remove") {
    target.removeVisualMaterial(params.at("name").get<std::string>());
    return changed();
  }
  if (method == "material.save") {
    target.saveLocalMaterial(params.at("material"), params.value("previous", ""));
    return changed();
  }
  if (method == "material.remove") {
    target.removeLocalMaterial(params.at("name").get<std::string>());
    return changed();
  }
  if (method == "body.copy") {
    // The clipboard carries each body as STEP, so that it pastes into a part of other units or one opened later.
    const Json wanted = params.value("bodies", Json::array());
    Json bodies = Json::array();
    for (const model::Body& body : target.bodies()) {
      if (wanted.empty() || std::find(wanted.begin(), wanted.end(), Json(body.name)) != wanted.end()) {
        bodies.push_back({{"name", body.name}, {"content", body.solid.toStep(target.units())}});
      }
    }
    if (bodies.empty() || (!wanted.empty() && bodies.size() != wanted.size())) {
      throw std::invalid_argument(wanted.empty() ? "the part has no body to copy" : "the part has no such body to copy");
    }
    return {{"clipboard", {{"part", target.identity()}, {"bodies", std::move(bodies)}}}};
  }
  if (method == "body.paste") {
    const Json& bodies = params.at("clipboard").at("bodies");
    if (!bodies.is_array() || bodies.empty()) {
      throw std::invalid_argument("the clipboard holds no body");
    }
    if (target.drawing().is_object()) {
      throw std::invalid_argument("a drawing takes its parts by Base View: paste the bodies into a part");
    }
    const std::size_t steps = target.steps();
    Json features = Json::array();
    try {
      for (const Json& body : bodies) {
        const Json added = call("feature.add", {{"doc", id}, {"type", "importedBody"}, {"params", {{"format", "step"}, {"content", body.at("content")}}}});
        if (added.contains("error")) {
          throw std::runtime_error("the body " + body.value("name", std::string()) + " could not be pasted: " + added["error"].dump());
        }
        features.push_back(added.at("id"));
      }
    } catch (...) {
      document(id).revertTo(steps);
      touched(id);
      throw;
    }
    document(id).joinSteps(steps);
    return {{"features", std::move(features)}};
  }
  if (method == "body.setAttributes") {
    const Json& body = params.at("body");
    target.setBodyAttributes(body.is_string() ? body.get<std::string>() : std::to_string(body.get<std::uint32_t>()), params.at("attributes"));
    return changed();
  }
  if (method == "csys.setDisplay") {
    target.setCsysDisplay(params.at("feature").get<std::uint32_t>(), params.at("display"));
    return changed();
  }
  if (method == "feature.setVisibility") {
    target.setFeatureVisibility(params.at("visibility"));
    return changed();
  }
  if (method == "display.set") {
    target.setObjectDisplay(params.at("objects"), params.at("display"));
    return changed();
  }
  if (method == "view.save") {
    target.saveView(params.at("view"), params.value("showing", ""));
    return changed();
  }
  if (method == "view.delete") {
    target.deleteView(params.at("name").get<std::string>());
    return changed();
  }
  if (method == "layout.save") {
    target.saveLayout(params.at("layout"));
    return changed();
  }
  if (method == "layout.delete") {
    target.deleteLayout(params.at("name").get<std::string>());
    return changed();
  }
  if (method == "doc.setAttributes") {
    target.setUserAttributes(params.at("attributes"));
    return changed();
  }
  if (method == "selectionSet.save") {
    target.saveSelectionSet(params.at("set"));
    return changed();
  }
  if (method == "selectionSet.rename") {
    target.renameSelectionSet(params.at("name").get<std::string>(), params.at("to").get<std::string>());
    return changed();
  }
  if (method == "selectionSet.delete") {
    target.deleteSelectionSet(params.at("name").get<std::string>());
    return changed();
  }
  if (method == "section.save") {
    target.saveSection(params.at("section"));
    return changed();
  }
  if (method == "section.delete") {
    target.deleteSection(params.at("name").get<std::string>());
    return changed();
  }
  if (method == "study.save") {
    target.saveStudy(withDirections(params.at("study"), target));
    return changed();
  }
  if (method == "study.delete") {
    target.deleteStudy(params.at("name").get<std::string>());
    return changed();
  }
  if (method == "lights.set") {
    target.setLights(params.at("lights"));
    return changed();
  }
  if (method == "floor.set") {
    target.setFloor(params.at("floor"));
    return changed();
  }
  if (method == "scene.set") {
    target.setScene(params.at("scene"));
    return changed();
  }
  if (method == "animation.save") {
    target.saveAnimation(params.at("study"));
    return changed();
  }
  if (method == "analysis.save") {
    target.saveAnalysis(params.at("object"));
    return changed();
  }
  if (method == "measurement.save") {
    target.saveMeasurement(params.at("measurement"));
    return changed();
  }
  if (method == "measurement.delete") {
    target.deleteMeasurement(params.at("name").get<std::string>());
    return changed();
  }
  if (method == "measurement.list") {
    return {{"measurements", target.listMeasurements()}};
  }
  if (method == "analysis.delete") {
    target.deleteAnalysis(params.at("name").get<std::string>());
    return changed();
  }
  if (method == "pmi.save") {
    Json pmi = params.at("pmi");
    const auto view = target.view();
    if (pmi.is_object() && pmi.contains("refs") && pmi["refs"].is_array()) {
      for (Json& ref : pmi["refs"]) {
        ref = view->persistent(ref);
      }
    }
    // Laid out once on its own plane, so that a PMI that measures nothing is refused, and kept with that layout.
    pmi = model::pmi::checked(pmi);
    try {
      pmi["last"] = model::pmi::lastOf(model::pmi::lay(pmi, *view, target.wcs(), {}, target.pmi()));
    } catch (const kernel::interruption::Interrupted&) {
      throw;
    } catch (const std::exception&) {
      // A retained PMI shown in other views keeps its last layout; changed otherwise, it must measure.
      const auto bare = [](Json each) {
        for (const char* key : {"views", "allViews", "last"}) {
          each.erase(key);
        }
        return each;
      };
      const auto& kept = target.pmi();
      const auto before = std::find_if(kept.begin(), kept.end(), [&](const Json& each) { return each.contains("last") && bare(each) == bare(pmi); });
      if (before == kept.end()) {
        throw;
      }
      pmi["last"] = before->at("last");
    }
    target.savePmi(pmi);
    return changed();
  }
  if (method == "pmi.delete") {
    target.deletePmi(params.at("name").get<std::string>());
    return changed();
  }
  if (method == "pmi.lay") {
    return model::pmi::lay(params.at("pmi"), *target.view(), target.wcs(), model::pmi::lookingFrom(params.value("looking", Json())), target.pmi());
  }
  if (method == "pmi.list") {
    model::pmi::Listing listing = model::pmi::listed(target.pmi(), *target.view(), target.wcs());
    if (listing.changed) {
      target.rememberPmiLayouts(listing.kept);
    }
    return {{"pmi", std::move(listing.pmi)}};
  }
  if (method == "animation.delete") {
    target.deleteAnimation(params.at("name").get<std::string>());
    return changed();
  }
  if (method == "animation.rename") {
    target.renameAnimation(params.at("name").get<std::string>(), params.at("to").get<std::string>());
    return changed();
  }
  if (method == "section.rename") {
    target.renameSection(params.at("name").get<std::string>(), params.at("to").get<std::string>());
    return changed();
  }
  if (method == "layer.setWork") {
    target.setWorkLayer(layerParam(params.at("layer")));
    return changed();
  }
  if (method == "layer.setStatus") {
    const Json& given = params.at("layers");
    if (!given.is_array()) {
      throw std::invalid_argument("layers is a list of layers");
    }
    std::vector<std::uint32_t> layers;
    for (const Json& layer : given) {
      layers.push_back(layerParam(layer));
    }
    target.setLayerStatus(layers, params.at("status").get<std::string>());
    return changed();
  }
  if (method == "layer.move") {
    std::vector<std::string> bodies;
    for (const Json& body : params.value("bodies", Json::array())) {
      bodies.push_back(body.is_string() ? body.get<std::string>() : std::to_string(body.get<std::uint32_t>()));
    }
    target.moveToLayer(layerParam(params.at("layer")), params.value("features", std::vector<std::uint32_t>{}), bodies);
    return changed();
  }
  if (method == "layer.setDefaults") {
    model::LayerDefaults defaults = target.layerDefaults();
    defaults.enabled = params.value("enabled", defaults.enabled);
    for (const auto& [key, layer] : {std::pair("solid", &defaults.solid), std::pair("sketch", &defaults.sketch),
                                     std::pair("curve", &defaults.curve), std::pair("datum", &defaults.datum)}) {
      if (params.contains(key)) {
        *layer = layerParam(params[key]);
      }
    }
    target.setLayerDefaults(defaults);
    return changed();
  }
  if (method == "feature.suppress") {
    target.setSuppressed(params.at("id").get<std::uint32_t>(), params.at("suppressed").get<bool>());
    return changed();
  }
  if (method == "feature.reorder") {
    const bool after = params.contains("after");
    target.reorder(params.at("id").get<std::uint32_t>(), params.at(after ? "after" : "before").get<std::uint32_t>(), after);
    return changed();
  }
  if (method == "feature.makeCurrent") {
    target.makeCurrent(params.at("id").get<std::uint32_t>());
    return changed();
  }
  if (method == "feature.dependents") {
    return {{"dependents", target.dependents(params.at("id").get<std::uint32_t>())}};
  }
  if (method == "expression.list") {
    return {{"expressions", target.state()["expressions"]}};
  }
  if (method == "expression.add") {
    const auto formula = params.at("formula").get<std::string>();
    model::Expression made{params.at("name").get<std::string>(), formula, params.value("unit", "none")};
    made.type = params.value("type", "number");
    target.addExpression(made, interpartFor(id, formula));
    return changed();
  }
  if (method == "expression.update") {
    const auto formula = params.at("formula").get<std::string>();
    target.updateExpression(params.at("name").get<std::string>(), formula, params.value("unit", ""), interpartFor(id, formula));
    return changed();
  }
  if (method == "expression.measure") {
    const Json& measure = params.at("measure");
    std::optional<double> elsewhere;
    if (model::Document::measuresComponents(measure)) {
      elsewhere = model::assembly::measuredSum(target, SessionParts(*this), measure);
    }
    const std::string name = target.addMeasuredExpression(params.value("name", ""), params.value("unit", "none"), measure, params.value("associative", false), elsewhere,
                                                         params.value("type", "number"));
    touched(id);
    return {{"name", name}};
  }
  if (method == "expression.rename") {
    return renameExpression(id, params.at("name").get<std::string>(), params.at("to").get<std::string>());
  }
  if (method == "expression.remove") {
    target.removeExpression(params.at("name").get<std::string>());
    return changed();
  }
  if (method == "sketch.regions") {
    return {{"regions", target.regions(params.at("sketch").get<std::uint32_t>(), params.value("curves", Json()))}};
  }
  if (method == "drawing.project") {
    return target.project(params);
  }
  if (method.starts_with("measure.")) {
    return target.measure(method.substr(8), params);
  }
  if (method == "feature.preview") {
    previews_.erase(id);
    const auto preview =
        previews_.emplace(id, target.previewWithTools(params.value("id", 0U), params.value("type", ""), linked(params.at("params"), params.value("id", 0U)))).first;
    Json reply = {{"toolBodies", preview->second.tools.size()}};
    if (!preview->second.failed.empty()) {
      reply["failed"] = preview->second.failed;
    }
    return reply;
  }
  if (method == "feature.direction") {
    return target.extrudeDirection(params.value("id", 0U), params.at("params"));
  }
  if (method == "feature.clearPreview") {
    previews_.erase(id);
    target.forgetPreview();
    return Json::object();
  }
  throw ProtocolError("unknown method " + method);
}

void Session::onProgress(std::function<void(std::vector<std::byte>)> sink, std::chrono::milliseconds interval) {
  progressSink_ = std::move(sink);
  progressInterval_ = interval;
}

void Session::progress(const char* stage, std::size_t done, std::size_t total, const Json& extra, bool always) {
  if (muted_ || !reporting_ || !progressSink_) {
    return;
  }
  const auto now = std::chrono::steady_clock::now();
  if (!always && stage == reportedStage_ && now - reportedAt_ < progressInterval_) {
    return;
  }
  reportedStage_ = stage;
  reportedAt_ = now;
  Writer frame;
  frame.u32(requestId_);
  frame.u16(static_cast<std::uint16_t>(Status::Progress));
  frame.u16(0);
  Json report = {{"stage", stage}, {"done", done}, {"total", total}};
  if (extra.is_object()) {
    report.update(extra);
  }
  frame.string(report.dump());
  progressSink_(frame.take());
}

std::vector<std::byte> Session::handle(std::span<const std::byte> request) {
  deadline_.reset();
  std::uint32_t requestId = 0;
  Writer result;
  timing::Request timed;
  reporting_ = false;
  reportedStage_.clear();
  // The undo steps of each document before a call: what an interrupted call is taken back to.
  std::map<std::uint32_t, std::size_t> stepsBefore;
  try {
    Reader in(request);
    requestId = in.u32();
    requestId_ = requestId;
    const auto opcode = static_cast<Opcode>(in.u16());
    in.u16();

    switch (opcode) {
      case Opcode::Call: {
        const Json message = Json::parse(in.string());
        const auto& method = message.at("method").get_ref<const std::string&>();
        if (timing::enabled()) {
          timed.label(method);
        }
        const Json& params = message.value("params", Json::object());
        reporting_ = method == "doc.load" || method == "doc.importStep" || method == "session.restore" || method == "mesh.generate" || method == "solve.run" ||
                     method == "doc.saveFiles" || (method == "doc.save" && params.value("file", false));
        // Counted before and after: a reading made while the request runs is not taken for the state it leaves.
        struct Counted {
          std::uint64_t& changes;
          bool changing;
          ~Counted() { changes += changing ? 1 : 0; }
        } counted{changes_, !reading(method, params)};
        changes_ += counted.changing ? 1 : 0;
        dropOldVariants();
        for (auto& [id, document] : documents_) {
          document.beginRequest();
          stepsBefore.emplace(id, document.steps());
        }
        struct Written {
          WrittenState& state;
          ~Written() { state = {}; }
        } written{writtenState_};
        writtenState_.allowed = method == "assembly.state" || method == "doc.state";
        result.string(writtenAnswer(call(method, params)));
        // Interrupted on the way, though something caught it: the work is not all done.
        if (kernel::interruption::tripped()) {
          throw kernel::interruption::Interrupted{};
        }
        break;
      }
      case Opcode::Tessellate:
      case Opcode::TessellateBefore: {
        timed.label("tessellate");
        const auto id = in.u32();
        const auto selector = in.u32();
        const double deflection = in.f64();
        std::vector<model::Body> earlier;
        const std::vector<model::Body>* bodies = nullptr;
        if (opcode == Opcode::TessellateBefore) {
          earlier = document(id).bodiesBefore(selector);
          bodies = &earlier;
        } else if (static_cast<Target>(selector) == Target::Preview) {
          const auto found = previews_.find(id);
          bodies = found != previews_.end() ? &found->second.bodies : nullptr;
        } else if (static_cast<Target>(selector) == Target::PreviewTool) {
          const auto found = previews_.find(id);
          bodies = found != previews_.end() ? &found->second.tools : nullptr;
          if (bodies != nullptr && bodies->empty()) {
            throw ProtocolError("the feature previewed has no tool body to display");
          }
        } else if (static_cast<Target>(selector) == Target::Interference) {
          const auto found = interference_.find(id);
          bodies = found != interference_.end() ? &found->second : nullptr;
          if (bodies == nullptr || bodies->empty()) {
            throw ProtocolError("there is no interference body to display");
          }
        } else if (static_cast<Target>(selector) == Target::Solid) {
          bodies = &document(id).bodies();
        } else {
          throw ProtocolError("unknown tessellation target " + std::to_string(selector));
        }
        if (bodies == nullptr || bodies->empty()) {
          throw ProtocolError("there is no solid to display");
        }
        writeMesh(result, model::meshOf(*bodies, deflection));
        break;
      }
      case Opcode::TessellateParts: {
        timed.label("tessellateParts");
        reporting_ = true;
        const auto count = in.u32();
        std::vector<std::uint32_t> ids;
        for (std::uint32_t k = 0; k < count; ++k) {
          ids.push_back(in.u32());
          document(ids.back());
        }
        kernel::MeshTolerance tolerance;
        tolerance.linear = in.f64();
        tolerance.relative = in.f64();
        tolerance.angular = in.f64();
        // A lightweight part at the tolerance of its facets is drawn from them: it stays lightweight.
        std::vector<std::optional<kernel::Mesh>> saved(ids.size());
        std::vector<const std::vector<model::Body>*> sets;
        for (std::size_t k = 0; k < ids.size(); ++k) {
          const model::Document& part = document(ids[k]);
          const std::string* text = part.lightweight() && model::facets::sameTolerance(tolerance, model::facets::componentTolerance) ? part.currentFacets() : nullptr;
          if (std::optional<model::facets::Read> read = text != nullptr ? model::facets::read(*text) : std::nullopt; read.has_value()) {
            saved[k] = std::move(read->mesh);
          } else {
            sets.push_back(&part.bodies());
          }
        }
        progress("meshing");
        auto built = model::meshesOf(sets, tolerance);
        std::vector<kernel::Mesh> meshes;
        for (std::size_t k = 0, next = 0; k < ids.size(); ++k) {
          if (std::optional<kernel::Mesh>& one = saved[k]; one.has_value()) {
            meshes.push_back(std::move(*one));
          } else {
            meshes.push_back(std::move(built[next++]));
          }
        }
        const timing::Stage writing("mesh.write");
        for (auto& mesh : meshes) {
          writeMesh(result, mesh);
          mesh = kernel::Mesh{};
        }
        break;
      }
      case Opcode::TessellateWireframe: {
        const auto id = in.u32();
        const auto target = in.u32();
        const auto feature = in.u32();
        const double deflection = in.f64();
        if (!(deflection > 0.0)) {
          throw ProtocolError("linear deflection must be strictly positive");
        }
        model::Wireframe wireframe;
        if (target == 0) {
          wireframe = document(id).wireframe(0, deflection);
        } else if (target == 1) {
          const auto found = previews_.find(id);
          if (found == previews_.end()) {
            throw ProtocolError("there is no preview to display");
          }
          wireframe = model::describe(found->second.reference, found->second.bodies, found->second.wcs, deflection);
        } else if (target == 3) {
          wireframe = document(id).wireframe(feature, deflection);
        } else {
          throw ProtocolError("unknown wireframe target " + std::to_string(target));
        }
        result.string(wireframe.description.dump());
        result.array<float>(wireframe.positions);
        break;
      }
      case Opcode::ExportStep:
      case Opcode::ExportStl:
      case Opcode::Export3mf:
      case Opcode::ExportIges: {
        const model::Document& exported = document(in.u32());
        if (opcode == Opcode::ExportStl || opcode == Opcode::Export3mf) {
          exportStl(exported, in, result, [&](std::uint32_t id) -> const model::Document& { return document(id); }, opcode == Opcode::Export3mf);
          break;
        }
        // AP214 unless asked: bit 0 AP242, bit 1 with the PMI of the part.
        const std::uint32_t schema = opcode == Opcode::ExportStep && !in.atEnd() ? in.u32() : 0;
        if (opcode == Opcode::ExportStep && heldComponents(exported)) {
          const SessionParts parts(*this);
          const auto products = stepProductsOf(exported, parts, (schema & 2U) != 0);
          if (products.empty()) {
            throw ProtocolError("there is no solid to export");
          }
          result.array<char>(kernel::exportStepAssembly(products, exported.units(), (schema & 1U) != 0));
          break;
        }
        const auto& bodies = exported.bodies();
        if (bodies.empty()) {
          throw ProtocolError("there is no solid to export");
        }
        std::vector<const kernel::Solid*> solids;
        solids.reserve(bodies.size());
        for (const model::Body& body : bodies) {
          solids.push_back(&body.solid);
        }
        if (opcode == Opcode::ExportIges) {
          result.array<char>(kernel::exportIges(solids));
        } else {
          // The colours of the bodies and of their faces are written in the file.
          bool coloured = false;
          const std::vector<kernel::StepBodyLook> looks = stepLooksOf(exported, coloured);
          const std::string product = productNameOf(exported);
          if ((schema & 1U) != 0) {
            const std::vector<kernel::StepPmi> pmi = (schema & 2U) != 0 ? stepPmiOf(exported) : std::vector<kernel::StepPmi>{};
            result.array<char>(kernel::exportStep(solids, exported.units(), looks, true, pmi, product));
          } else if (solids.size() == 1 && !coloured) {
            result.array<char>(solids.front()->toStep(exported.units(), product));
          } else {
            result.array<char>(kernel::exportStep(solids, exported.units(), looks, false, {}, product));
          }
        }
        break;
      }
      case Opcode::ExportDrawing: {
        const auto id = in.u32();
        const auto sheet = in.u32();
        const auto format = in.u32();
        result.array<char>(exportDrawing(id, sheet, format));
        break;
      }
      case Opcode::Piece:
        break;
      default:
        throw ProtocolError("unknown operation " + std::to_string(static_cast<unsigned>(opcode)));
    }
    return respond(requestId, Status::Ok, faultsBefore_, std::move(result));
  } catch (const std::exception& error) {
    Writer message;
    if (kernel::interruption::tripped()) {
      message.string(takeBack(stepsBefore));
      return respond(requestId, Status::Error, faultsBefore_, std::move(message), static_cast<std::uint16_t>(ResponseFlag::Interrupted));
    }
    message.string(error.what());
    return respond(requestId, Status::Error, faultsBefore_, std::move(message));
  }
}

std::string Session::takeBack(const std::map<std::uint32_t, std::size_t>& stepsBefore) {
  const kernel::interruption::Suspended suspended;
  std::string said = "Interrupted: nothing was changed";
  for (auto& [id, document] : documents_) {
    const auto was = stepsBefore.find(id);
    if (was == stepsBefore.end() || document.steps() <= was->second) {
      continue;
    }
    try {
      document.revertTo(was->second);
      document.giveBackRedo();
      // Through `refresh`, the parts that read its expressions read them again, and its assemblies are solved again.
      touched(id);
    } catch (const std::exception& error) {
      said = std::string("Interrupted, but a change already made could not be taken back: ") + error.what();
    }
  }
  return said;
}

}  // namespace protocol
