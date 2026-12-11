// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "protocol/session.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <functional>
#include <tuple>
#include <map>
#include <optional>
#include <vector>
#include <set>
#include <string>
#include <string_view>
#include <utility>

#include "assembly.hpp"
#include "kernel/interruption.hpp"
#include "pmi.hpp"
#include "stage_timing.hpp"

namespace protocol {

using model::Json;

namespace {

// What a product's colours become in a part: the colour and translucency of its bodies, and a visual material
// for each distinct colour of a face other than its body's, named after the colour.
struct Looks {
  // By body name: `name`, `color` and `translucency`, as Edit Object Display and the body properties keep them.
  std::map<std::string, Json> bodies;
  // The visual materials the faces use, and the face each is given to, by body name then face name.
  Json materials = Json::array();
  std::vector<std::tuple<std::string, std::string, std::string>> faces;
};

std::string hexOf(const kernel::StepLook& look) {
  static constexpr std::string_view digits = "0123456789ABCDEF";
  std::string text;
  for (const double channel : look.colour) {
    const auto value = static_cast<std::size_t>(std::lround(std::clamp(channel, 0.0, 1.0) * 255.0));
    text += digits[value / 16];
    text += digits[value % 16];
  }
  return text;
}

// How the solids of a product are named in its part: each the body of a feature of its own, named after
// it, its faces ranked from 1; or, a single feature holding them all, `<feature>:<n>` with the faces ranked
// on from one solid to the next, as `importedBody` names them.
struct Naming {
  std::vector<std::string> bodies;
  std::vector<std::string> faces;
  std::vector<std::size_t> from;
};

Naming namingOf(const std::vector<std::string>& features, const std::vector<std::size_t>& faceCounts) {
  Naming naming;
  std::size_t rank = 0;
  const bool own = features.size() == faceCounts.size();
  for (std::size_t k = 0; k < faceCounts.size(); ++k) {
    const std::string& tag = own ? features[k] : features.front();
    naming.bodies.push_back(own || faceCounts.size() == 1 ? tag : tag + ":" + std::to_string(k + 1));
    naming.faces.push_back("imported:" + tag + "#");
    naming.from.push_back(own ? 0 : rank);
    rank += faceCounts[k];
  }
  return naming;
}

std::vector<std::string> tagsOf(const Json& features) {
  std::vector<std::string> tags;
  for (const Json& id : features) {
    tags.push_back(std::to_string(id.get<std::uint32_t>()));
  }
  return tags;
}

// A body of a part of several solids is shown by the name of its item in the file, else as `<part> body <n>`;
// its id stays the one features name.
Looks looksOf(const kernel::StepProduct& product, const Naming& naming, const std::string& part) {
  Looks looks;
  std::set<std::string> known;
  const bool several = product.faceCounts.size() > 1;
  for (std::size_t k = 0; k < product.faceCounts.size(); ++k) {
    const std::string& body = naming.bodies[k];
    const std::string item = k < product.solidNames.size() ? product.solidNames[k] : std::string();
    if (item.find_first_not_of(' ') != std::string::npos) {
      looks.bodies[body]["name"] = item;
    } else if (several) {
      looks.bodies[body]["name"] = (part.empty() ? std::string("part") : part) + " body " + std::to_string(k + 1);
    }
    if (const std::optional<kernel::StepLook>& colour = k < product.colours.size() ? product.colours[k] : std::optional<kernel::StepLook>(); colour) {
      const kernel::StepLook& look = *colour;
      Json attributes = {{"color", look.colour}};
      if (look.alpha < 0.995) {
        attributes["translucency"] = std::clamp(std::round((1.0 - look.alpha) * 100.0), 1.0, 100.0);
      }
      looks.bodies[body].update(attributes);
    }
    if (k < product.faceColours.size()) {
      for (const auto& [face, look] : product.faceColours[k]) {
        const std::string material = "Imported " + hexOf(look) + (look.alpha < 0.995 ? " " + std::to_string(std::lround((1.0 - look.alpha) * 100.0)) + "% clear" : "");
        if (known.insert(material).second) {
          looks.materials.push_back({{"name", material},
                                     {"category", "Imported"},
                                     {"color", look.colour},
                                     {"metalness", 0.0},
                                     {"roughness", 0.5},
                                     {"transmission", std::clamp(1.0 - look.alpha, 0.0, 1.0)},
                                     {"ior", 1.5},
                                     {"clearcoat", 0.0},
                                     {"clearcoatRoughness", 0.1}});
        }
        looks.faces.emplace_back(body, naming.faces[k] + std::to_string(naming.from[k] + face), material);
      }
    }
  }
  return looks;
}

// Keeps in the part `into` the PMI read with the solids named `bodies`, each one step of undo: a target is
// given by its id among all the faces or edges of the part. Laid out on the plane the file gives, else on one
// inferred. Counts those kept and those the part refuses.
std::pair<std::size_t, std::size_t> keepPmi(const std::function<Json(const std::string&, const Json&)>& call, const model::Document& part, const Json& into, const std::vector<std::string>& bodies,
                                            const std::vector<kernel::StepPmi>& read) {
  std::map<std::size_t, std::array<std::uint32_t, 2>> before;
  for (std::size_t k = 0; k < bodies.size(); ++k) {
    const std::string& name = bodies[k];
    std::array<std::uint32_t, 2> counted{0, 0};
    for (const model::Body& body : part.bodies()) {
      if (body.name == name) {
        before[k] = counted;
        break;
      }
      counted[0] += static_cast<std::uint32_t>(body.solid.faceNames().size());
      counted[1] += static_cast<std::uint32_t>(body.solid.edgeNames().size());
    }
  }
  std::set<std::string> taken;
  for (const Json& kept : part.pmi()) {
    taken.insert(kept.value("name", ""));
  }
  const auto fresh = [&](const std::string& type) {
    const std::string base = type == "linear" ? "Linear" : type == "radial" ? "Radial" : type == "angular" ? "Angular" : type == "datumFeature" ? "Datum Feature Symbol" : "Feature Control Frame";
    for (int n = 1;; ++n) {
      std::string name = base + " (" + std::to_string(n) + ")";
      if (taken.insert(name).second) {
        return name;
      }
    }
  };
  std::size_t kept = 0;
  std::size_t refused = 0;
  for (const kernel::StepPmi& one : read) {
    const std::optional<Json> made = model::pmi::fromStep(one, [&](const kernel::StepPmiTarget& target) -> Json {
      const auto found = before.find(target.solid);
      if (found == before.end()) {
        throw std::invalid_argument("a solid of the file is not a body of the part");
      }
      return {{"type", target.edge ? "edge" : "face"}, {"id", found->second[target.edge ? 1 : 0] + target.id}};
    });
    if (!made) {
      ++refused;
      continue;
    }
    try {
      Json pmi = *made;
      const auto lay = [&]() -> std::optional<Json> {
        try {
          Json laid = call("pmi.lay", {{"doc", into}, {"pmi", pmi}});
          return laid.is_object() && !laid.contains("error") ? std::optional<Json>(std::move(laid)) : std::nullopt;
        } catch (const kernel::interruption::Interrupted&) {
          throw;
        } catch (const std::exception&) {
          return std::nullopt;
        }
      };
      // A plane the part cannot lay the PMI on, one that does not hold what a dimension measures, gives way to one inferred.
      std::optional<Json> laid = lay();
      if (!laid && pmi.contains("plane")) {
        pmi.erase("plane");
        pmi.erase("origin");
        laid = lay();
      }
      if (!laid) {
        ++refused;
        continue;
      }
      pmi["plane"] = {{"origin", laid->at("plane").at("origin")}, {"normal", laid->at("plane").at("normal")}, {"xAxis", laid->at("plane").at("xAxis")}};
      pmi["origin"] = laid->at("origin");
      // Limits are kept as deviations from what the part measures.
      if (one.limits && pmi.contains("tolerance") && laid->contains("value")) {
        const double measured = laid->at("value").get<double>();
        pmi["tolerance"]["lower"] = one.value + (*one.deviations)[0] - measured;
        pmi["tolerance"]["upper"] = one.value + (*one.deviations)[1] - measured;
      }
      pmi["name"] = fresh(pmi.at("type").get<std::string>());
      pmi["views"] = Json::array();
      pmi["allViews"] = true;
      if (const Json done = call("pmi.save", {{"doc", into}, {"pmi", pmi}}); done.is_object() && done.contains("error")) {
        ++refused;
      } else {
        ++kept;
      }
    } catch (const kernel::interruption::Interrupted&) {
      throw;
    } catch (const std::exception&) {
      ++refused;
    }
  }
  return {kept, refused};
}

// The name a feature of one solid of several takes: the item's in the file, else none, which shows its number.
std::string itemName(const kernel::StepProduct& product, std::size_t solid) {
  if (product.faceCounts.size() > 1 && solid < product.solidNames.size() && product.solidNames[solid].find_first_not_of(' ') != std::string::npos) {
    return product.solidNames[solid];
  }
  return "";
}

// The part file that keeps a product's shape, a feature for each solid. Where the STEP text is stored is decided here alone.
Json partFile(std::string content, kernel::StepProduct& product, const std::string& identity, const std::string& name) {
  std::vector<std::string> contents = std::move(product.pieces);
  if (contents.empty()) {
    contents.push_back(std::move(content));
  }
  Json features = Json::array();
  Json ids = Json::array();
  for (std::size_t k = 0; k < contents.size(); ++k) {
    const bool stored = kernel::isStoredShapes(contents[k]);
    features.push_back({{"id", k + 1},
                        {"type", "importedBody"},
                        {"params", {{"format", stored ? "shapes" : "step"}, {"content", std::move(contents[k])}}},
                        {"suppressed", false},
                        {"layer", 1}});
    if (const std::string item = contents.size() > 1 ? itemName(product, k) : ""; !item.empty()) {
      features.back()["name"] = item;
    }
    ids.push_back(k + 1);
  }
  Json file = {{"format", "monge3d-part"},
               {"version", 2},
               {"id", identity},
               {"name", name},
               {"nextFeature", contents.size() + 1},
               {"importsSplit", true},
               {"features", std::move(features)}};
  const Looks looks = looksOf(product, namingOf(tagsOf(ids), product.faceCounts), name);
  Json attributes = Json::object();
  for (const auto& [body, own] : looks.bodies) {
    attributes[body] = own;
  }
  for (const auto& [body, face, material] : looks.faces) {
    attributes[body]["faceVisualMaterials"][face] = material;
  }
  if (!attributes.empty()) {
    file["bodyAttributes"] = std::move(attributes);
  }
  if (!looks.materials.empty()) {
    file["visualMaterials"] = looks.materials;
  }
  return file;
}

}  // namespace

Json Session::importStep(const Json& params) {
  const auto& content = params.at("content").get_ref<const std::string&>();
  std::string why;
  progress("reading");
  // An IGES file is read as a STEP file of one part with its colours, its shapes written as STEP text.
  const bool iges = params.value("format", std::string("step")) == "iges";
  std::string units = "mm";
  std::optional<kernel::StepAssembly> read;
  if (iges) {
    read = kernel::readIges(content, units, [this](double done) { progress("transferring", static_cast<std::size_t>(std::clamp(done, 0.0, 1.0) * 100.0), 100); });
  } else {
    read = kernel::readStepAssembly(content, why, [this](double done) { progress("transferring", static_cast<std::size_t>(std::clamp(done, 0.0, 1.0) * 100.0), 100); });
    units = kernel::stepLengthUnit(content);
    // Import To Work Part: an assembly is not opened as parts but flattened, each placed solid a body.
    if (read && !read->single && params.value("bodies", false)) {
      read.reset();
      why.clear();
    }
  }
  // A file of one part that gives colours is kept as the shape it was read as, whose faces the colours
  // follow; the bodies and faces take their colours once it is added.
  const bool single = read && read->single;
  if (!read || single) {
    // An empty part takes the units of the file it is made from; one that holds something keeps its own.
    // A refused import leaves the units as they were.
    const auto doc = params.at("doc").get<std::uint32_t>();
    std::optional<std::string> before;
    if (const auto target = documents_.find(doc);
        target != documents_.end() && target->second.features().empty() && target->second.assembly().is_null()) {
      before = target->second.units();
      target->second.setUnits(units);
    }
    const auto restore = [&] {
      if (const auto target = documents_.find(doc); before && target != documents_.end()) {
        target->second.setUnits(*before);
      }
    };
    // The import and the colours it gives are one step of undo, counted in the part the features go to.
    const std::size_t steps = call("doc.steps", {{"doc", params.at("doc")}}).at("steps").get<std::size_t>();
    const std::string& text = single ? read->products.front().content : content;
    // Read once here, its pieces held for the features: a text that cannot be read is refused by the feature as before.
    std::optional<kernel::SplitImport> split;
    try {
      split = kernel::splitImport(text);
    } catch (const kernel::interruption::Interrupted&) {
      restore();
      throw;
    } catch (const std::exception&) {
      split.reset();
    }
    Json added;
    Json features = Json::array();
    try {
      if (split && split->contents.size() > 1) {
        Json pieces = Json::array();
        Json names = Json::array();
        for (std::size_t k = 0; k < split->contents.size(); ++k) {
          pieces.push_back({{"format", "shapes"}, {"content", std::move(split->contents[k])}});
          names.push_back(single ? itemName(read->products.front(), k) : std::string());
        }
        Json first = std::move(pieces.front());
        pieces.erase(pieces.begin());
        added = call("feature.add", {{"doc", params.at("doc")}, {"type", "importedBody"}, {"params", std::move(first)}, {"more", std::move(pieces)}, {"names", std::move(names)}});
        if (!added.contains("error")) {
          features = added.at("ids");
          added.erase("ids");
          added["features"] = features;
        }
      } else {
        added = call("feature.add", {{"doc", params.at("doc")}, {"type", "importedBody"}, {"params", {{"format", "step"}, {"content", text}}}});
        if (!added.contains("error")) {
          features.push_back(added.at("id"));
        }
      }
    } catch (...) {
      restore();
      throw;
    }
    if (added.contains("error")) {
      restore();
    }
    const Json into = added.value("doc", params.at("doc"));
    if (single && !added.contains("error")) {
      // A colour or a PMI the part cannot take is said in the result; the import stays.
      Json warnings = Json::array();
      const auto apply = [&](const char* method, const Json& given) {
        try {
          if (const Json done = call(method, given); done.is_object() && done.contains("error")) {
            warnings.push_back("a colour of the file was not kept: " + done["error"].dump());
          }
        } catch (const std::exception& error) {
          warnings.push_back(std::string("a colour of the file was not kept: ") + error.what());
        }
      };
      const std::string& named = read->products.front().name;
      const Naming naming = namingOf(tagsOf(features), read->products.front().faceCounts);
      const Looks looks = looksOf(read->products.front(), naming, named.empty() ? document(into.get<std::uint32_t>()).name() : named);
      for (const auto& [body, attributes] : looks.bodies) {
        apply("body.setAttributes", {{"doc", into}, {"body", body}, {"attributes", attributes}});
      }
      for (const Json& material : looks.materials) {
        Json faces = Json::array();
        for (const auto& placed : looks.faces) {
          if (std::get<2>(placed) == material.at("name").get<std::string>()) {
            faces.push_back(std::get<1>(placed));
          }
        }
        apply("visualMaterial.assign", {{"doc", into}, {"faces", std::move(faces)}, {"material", material.at("name")}, {"record", material}});
      }
      if (!read->pmi.empty() || read->pmiSkipped > 0) {
        const auto [kept, refused] = keepPmi([this](const std::string& method, const Json& given) { return call(method, given); }, document(into.get<std::uint32_t>()), into, naming.bodies, read->pmi);
        added["pmi"] = {{"read", kept}, {"skipped", read->pmiSkipped + refused}};
      }
      document(into.get<std::uint32_t>()).joinSteps(steps);
      if (!warnings.empty()) {
        added["warnings"] = std::move(warnings);
      }
    }
    added["assembly"] = false;
    if (!why.empty() && !added.contains("error")) {
      added["structureNotRead"] = why;
    }
    return added;
  }
  std::vector<kernel::StepProduct>& products = read->products;
  // Two products of the same name are two parts: the later ones are numbered.
  std::vector<std::string> names;
  std::set<std::string> used;
  for (std::size_t k = 0; k < products.size(); ++k) {
    std::string base = products[k].name;
    if (base.empty()) {
      base = k == 0 ? params.value("name", std::string("assembly")) : products[k].assembly ? "assembly" : "part";
    }
    std::string name = base;
    for (int n = 2; used.contains(name); ++n) {
      name = base + " (" + std::to_string(n) + ")";
    }
    used.insert(name);
    names.push_back(std::move(name));
  }
  std::vector<std::string> identities;
  for (std::size_t k = 0; k < products.size(); ++k) {
    identities.push_back(model::Document::freshIdentity());
  }
  // Each document is made from its file as `doc.load` makes it, one at a time: the text of a part is
  // moved along and never held twice for the whole assembly.
  std::optional<timing::Stage> loading(std::in_place, "import.load");
  std::vector<model::Document> made;
  for (std::size_t k = 0; k < products.size(); ++k) {
    progress("building", k, products.size());
    kernel::StepProduct& product = products[k];
    if (!product.assembly) {
      made.push_back(model::Document::load(partFile(std::move(product.content), product, identities[k], names[k]).dump()));
      continue;
    }
    Json components = Json::array();
    std::uint32_t id = 0;
    for (const kernel::StepProduct::Component& component : product.components) {
      const Json matrix(std::vector<double>(component.matrix.begin(), component.matrix.end()));
      Json occurrence = {{"id", ++id},
                            {"part", identities[component.product]},
                            {"partName", names[component.product]},
                            {"name", component.name.empty() ? names[component.product] : component.name},
                            {"transform", model::assembly::placementToJson(model::assembly::placementFrom({{"matrix", matrix}}))},
                            {"referenceSet", "model"},
                            {"suppressed", false},
                            {"visible", true}};
      if (component.colour) {
        occurrence["color"] = component.colour->colour;
        if (component.colour->alpha < 0.995) {
          occurrence["translucency"] = std::clamp(std::round((1.0 - component.colour->alpha) * 100.0), 1.0, 100.0);
        }
      }
      components.push_back(std::move(occurrence));
    }
    const Json file = {{"format", "monge3d-part"},
                       {"version", 2},
                       {"id", identities[k]},
                       {"name", names[k]},
                       {"nextFeature", 1},
                       {"features", Json::array()},
                       {"assembly", {{"components", std::move(components)}, {"constraints", Json::array()}, {"nextComponent", id + 1}, {"nextConstraint", 1}}}};
    made.push_back(model::Document::load(file.dump()));
  }
  loading.reset();
  // Nothing is taken into the session before every document is made: a refusal leaves it as it was.
  std::vector<std::uint32_t> loaded;
  std::set<std::string> changed;
  {
    const timing::Stage adopting("import.adopt");
    for (model::Document& document : made) {
      document.setUnits(units);
      changed.insert(document.identity());
      loaded.push_back(adopt(std::move(document)));
    }
  }
  {
    const timing::Stage building("import.build");
    progress("assembling");
    refresh(changed);
  }
  progress("measuring");
  measure(loaded);
  const timing::Stage reporting("import.report");
  Json problems = Json::array();
  for (const std::uint32_t one : loaded) {
    const model::Document& opened = documents_.at(one);
    for (Json problem : opened.loadProblems()) {
      problem["doc"] = one;
      problem["part"] = opened.name();
      problems.push_back(std::move(problem));
    }
    for (const model::Feature& feature : opened.features()) {
      if (!feature.error.empty()) {
        problems.push_back({{"doc", one}, {"part", opened.name()}, {"feature", feature.id}, {"type", feature.type}, {"message", feature.error}});
      }
    }
  }
  Json opened = {{"doc", loaded.front()}, {"documents", loaded}, {"replaced", Json::array()}, {"problems", std::move(problems)}};
  opened["assembly"] = true;
  opened["counts"] = {{"parts", std::count_if(products.begin(), products.end(), [](const auto& p) { return !p.assembly; })},
                      {"assemblies", std::count_if(products.begin(), products.end(), [](const auto& p) { return p.assembly; })},
                      {"empty", read->empty}};
  if (read->pmiSkipped > 0) {
    opened["pmi"] = {{"read", 0}, {"skipped", read->pmiSkipped}};
  }
  return opened;
}

}  // namespace protocol
