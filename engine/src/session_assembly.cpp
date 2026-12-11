// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "protocol/session.hpp"

#include <algorithm>
#include <chrono>
#include <array>
#include <map>
#include <optional>
#include <set>
#include <stdexcept>
#include <string>
#include <string_view>
#include <tuple>
#include <utility>
#include <vector>

#include "assembly.hpp"
#include "facets.hpp"
#include "kernel/interruption.hpp"
#include "markers.hpp"
#include "protocol/wire.hpp"
#include "releaser.hpp"
#include "session_parts.hpp"
#include "stage_timing.hpp"

// The part of the session that relates documents to one another: components,
// constraints, and what is measured across them.

namespace protocol {

using model::Json;
namespace assembly = model::assembly;

namespace {

// A document as a message calls it.
std::string labelOf(const model::Document& document, std::uint32_t id) {
  return document.name().empty() ? "document " + std::to_string(id) : document.name();
}

// The keys under which a constraint refers to geometry.
constexpr std::array<const char*, 5> objectKeys{"a", "b", "a2", "b2", "axis"};

std::uint32_t firstOf(const Json& constraint, const char* key) {
  if (!constraint.contains(key) || !constraint[key].is_object() || !constraint[key].contains("occurrence")) {
    return 0;
  }
  const Json& path = constraint[key]["occurrence"];
  return path.is_array() && !path.empty() ? path[0].get<std::uint32_t>() : 0;
}

// The criteria of Choose Family Member a component keeps, by column, empty ones left out; only a member keeps any.
Json familyCriteria(const Json& given, const model::Document& part) {
  if (!given.is_null() && !given.is_object()) {
    throw std::invalid_argument("criteria gives a criterion by column, as a text");
  }
  Json kept = Json::object();
  const Json criteria = given.is_object() ? given : Json::object();
  for (const auto& [column, text] : criteria.items()) {
    if (!text.is_string()) {
      throw std::invalid_argument("criteria: the criterion of " + column + " is a text");
    }
    if (text.get<std::string>().find_first_not_of(" \t") != std::string::npos) {
      kept[column] = text;
    }
  }
  if (!kept.empty() && !part.member().is_object()) {
    throw std::invalid_argument(part.name() + " is not a member of a family: only a member keeps criteria");
  }
  return kept;
}

// The components a replacement changes: those named, every one of the same part with `all`, and the copies
// that show the part of what they repeat at every solve: instances of patterns and copies a mirror reuses the
// part of, in the order the patterns are followed.
std::set<std::uint32_t> replacedComponents(Json& assembly, const Json& params, const char* action = "replace") {
  std::set<std::uint32_t> chosen;
  if (params.contains("components")) {
    for (const Json& id : params["components"]) {
      chosen.insert(id.get<std::uint32_t>());
    }
  } else {
    chosen.insert(params.at("component").get<std::uint32_t>());
  }
  if (chosen.empty()) {
    throw std::invalid_argument("components must list at least one component to " + std::string(action));
  }
  std::set<std::string> partsChosen;
  for (const std::uint32_t id : chosen) {
    partsChosen.insert(assembly::componentIn(assembly, id).at("part").get<std::string>());
  }
  std::map<std::uint32_t, std::string> shown;
  for (const Json& component : assembly.at("components")) {
    shown[component.at("id").get<std::uint32_t>()] = component.at("part").get<std::string>();
  }
  if (params.value("all", false)) {
    for (const auto& [id, part] : shown) {
      if (partsChosen.contains(part)) {
        chosen.insert(id);
      }
    }
  }
  std::set<std::uint32_t> following = chosen;
  std::set<std::uint32_t> follows;
  for (const Json& pattern : assembly.value("patterns", Json::array())) {
    const bool mirror = pattern.value("layout", "") == "mirror";
    for (const Json& instance : pattern.value("instances", Json::array())) {
      // Labels: `i,j` for a pattern of its seed, `i,j/member` for one that carries a pattern, `c<id>` and `p<id>/member` for a mirror.
      const std::string label = instance.at("label").get<std::string>();
      const auto slash = label.find('/');
      const std::uint32_t source = slash != std::string::npos ? static_cast<std::uint32_t>(std::stoul(label.substr(slash + 1)))
                                   : mirror                   ? static_cast<std::uint32_t>(std::stoul(label.substr(1)))
                                                              : pattern.at("seed").get<std::uint32_t>();
      const auto copy = instance.at("component").get<std::uint32_t>();
      // A copy a mirror made into a new part shows that part, whatever its original shows.
      if (!following.contains(source) || (mirror && shown[copy] != shown[source])) {
        continue;
      }
      following.insert(copy);
      follows.insert(copy);
    }
  }
  for (const std::uint32_t id : chosen) {
    const Json& component = assembly::componentIn(assembly, id);
    if (assembly::patterned(component) && !follows.contains(id)) {
      throw std::runtime_error(assembly::copyRefusal(assembly, component, std::string(action) + " its original, which the copy follows",
                                                     std::string(action) + " its seed, which the instances follow"));
    }
  }
  return following;
}

// Where the components no pattern places stand: what a solve moves.
Json freePlacements(const Json& assembly) {
  Json placed = Json::array();
  for (const Json& component : assembly.at("components")) {
    if (!assembly::patterned(component)) {
      placed.push_back(component.at("transform"));
    }
  }
  return placed;
}

bool fixedIn(const Json& assembly, std::uint32_t component) {
  for (const Json& constraint : assembly.at("constraints")) {
    if (constraint.at("type") == "fix" && !constraint.value("suppressed", false) && firstOf(constraint, "a") == component) {
      return true;
    }
  }
  return false;
}

Json placedList(const Json& assembly) {
  Json list = Json::array();
  for (const Json& component : assembly.at("components")) {
    list.push_back({{"id", component.at("id")},
                    {"transform", component.at("transform")},
                    {"matrix", assembly::matrixOf(assembly::placementFrom(component.at("transform")))}});
  }
  return list;
}

// How little a component that was just put somewhere gives way to its
// constraints, next to the others, when they cannot simply follow it.
constexpr double held = 0.05;

// Solves after components were put somewhere. The others come to them when
// that is enough, and they stay exactly where they were put; otherwise they
// give way too, as little as the constraints allow.
Json solvePlaced(Json& assembly, const model::Document& root, const assembly::Parts& parts, const std::set<std::uint32_t>& placed,
                 std::chrono::steady_clock::time_point deadline) {
  assembly::SolveRequest request;
  request.analyse = false;
  request.deadline = deadline;
  // Whether the others can follow is all this first solve is asked.
  request.classify = false;
  request.only.emplace();
  for (const Json& component : assembly.at("components")) {
    if (!placed.contains(component.at("id").get<std::uint32_t>())) {
      request.only->insert(component.at("id").get<std::uint32_t>());
    }
  }
  Json trial = assembly;
  Json status = assembly::solve(trial, root, parts, request);
  if (status["solved"] == true) {
    assembly = std::move(trial);
    return status;
  }
  request.only.reset();
  request.classify = true;
  for (const std::uint32_t component : placed) {
    request.weights[component] = held;
  }
  return assembly::solve(assembly, root, parts, request);
}

}  // namespace

std::uint32_t Session::adopt(model::Document document) {
  const SessionParts parts(*this);
  if (parts.find(document.identity()) != nullptr) {
    document.setIdentity(model::Document::freshIdentity());
  }
  const std::uint32_t id = nextDocument_++;
  documents_.emplace(id, std::move(document));
  revisions_[id] = ++clock_;
  return id;
}

std::string Session::componentPartName(const std::string& identity) const {
  for (const auto& [id, document] : documents_) {
    if (!document.assembly().is_object()) {
      continue;
    }
    for (const Json& component : document.assembly().value("components", Json::array())) {
      if (component.value("part", "") == identity && !component.value("partName", "").empty()) {
        return component["partName"].get<std::string>();
      }
    }
  }
  return {};
}

bool Session::isSaved(std::uint32_t id) const {
  const auto saved = savedAt_.find(id);
  const auto revision = revisions_.find(id);
  return saved != savedAt_.end() && revision != revisions_.end() && saved->second == revision->second;
}

std::chrono::steady_clock::time_point Session::solveDeadline(double seconds) {
  if (!deadline_) {
    deadline_ = std::chrono::steady_clock::now() +
                std::chrono::duration_cast<std::chrono::steady_clock::duration>(std::chrono::duration<double>(seconds));
  }
  return *deadline_;
}

std::size_t Session::componentsIn(const Json& file) {
  const auto componentsOf = [](const Json& part) -> std::size_t {
    return part.is_object() && part.contains("assembly") && part["assembly"].is_object() && part["assembly"].contains("components") && part["assembly"]["components"].is_array()
               ? part["assembly"]["components"].size()
               : 0;
  };
  if (!markers::is(file.value("format", ""), "assembly")) {
    return componentsOf(file);
  }
  std::size_t components = 0;
  if (file.contains("parts") && file["parts"].is_array()) {
    for (const Json& part : file["parts"]) {
      components += componentsOf(part.value("content", Json::object()));
    }
  }
  return components;
}

std::uint32_t Session::open(const std::string& content, std::vector<std::uint32_t>& loaded, bool replace, std::vector<std::uint32_t>* replaced, Json* problems, const std::string& only, std::vector<std::uint32_t>* copies, const std::map<std::string, std::string>& contents, const std::string& path, std::size_t lightweightFrom, bool structureOnly) {
  const timing::Stage opening("session.open");
  Json file = Json::parse(content);
  std::vector<model::Document> documents;
  const bool lightweight = lightweightFrom == 0 || componentsIn(file) >= lightweightFrom;
  // The file of each document, for what it keeps besides the document.
  std::vector<const Json*> sources;
  std::string wanted;
  // What Structure Only leaves unloaded, held once the file is opened.
  std::map<std::string, Json> carrying;
  const bool single = !markers::is(file.value("format", ""), "assembly");
  // Nothing is taken into the session until every part is built: an interruption leaves it as it was.
  std::optional<kernel::interruption::Armed> armed;
  if (interruptibleOpen_) {
    armed.emplace();
  }
  if (single) {
    progress("building", 0, 1);
    documents.push_back(model::Document::load(content, contents, {}, lightweight));
    sources.push_back(&file);
    assembly::check(documents.back().assembly());
    wanted = documents.back().identity();
  } else {
    const int version = file.value("version", 0);
    if (version < 1 || version > 2 || !file.contains("parts") || !file["parts"].is_array() || file["parts"].empty()) {
      throw std::invalid_argument("this is not an assembly file this version can read");
    }
    const std::map<std::string, std::string> held = model::Document::takeContents(file);
    // Structure Only reads the assemblies alone: a part without components is left unloaded, as `doc.close`
    // leaves it, and `doc.load` with its identity brings it in later. The root is always read.
    const std::string named = file.value("root", std::string());
    const std::set<std::string> displayed = displayedOnly_ ? displayedParts(file) : std::set<std::string>();
    const auto skipped = [&](const Json& part) {
      const Json& content = part.at("content");
      return (structureOnly || (displayedOnly_ && !displayed.contains(content.value("id", std::string())))) && componentsIn(content) == 0 &&
             content.value("id", std::string()) != named && !(named.empty() && &part == &file["parts"].front());
    };
    // Every part is read before any is taken: a file that cannot be read leaves the session as it was.
    std::set<std::string> identities;
    for (const Json& part : file["parts"]) {
      if (only.empty() && skipped(part)) {
        if (const std::string identity = part.at("content").value("id", std::string()); !identity.empty()) {
          carrying[identity] = {{"name", part.value("name", std::string())}, {"file", carriedFile(part.at("content"), held, contents)}};
        }
        continue;
      }
      progress("building", documents.size(), file["parts"].size());
      documents.push_back(model::Document::loadParsed(part.at("content"), held, contents, lightweight));
      sources.push_back(&part.at("content"));
      assembly::check(documents.back().assembly());
      if (!identities.insert(documents.back().identity()).second) {
        throw std::invalid_argument("the assembly file holds the same part twice");
      }
    }
    wanted = file.value("root", documents.front().identity());
    if (!identities.contains(wanted)) {
      throw std::invalid_argument("the assembly file does not hold the assembly it names");
    }
  }
  armed.reset();
  if (!only.empty()) {
    const auto held = std::find_if(documents.begin(), documents.end(), [&](const model::Document& document) { return document.identity() == only; });
    if (held == documents.end()) {
      const std::string expected = componentPartName(only);
      const bool namesake = !expected.empty() && std::any_of(documents.begin(), documents.end(), [&](const model::Document& document) { return document.name() == expected; });
      if (namesake) {
        throw std::invalid_argument("this file holds a part named " + expected +
                                    " that is not the one the components show: the two were made apart and only share the name");
      }
      throw std::invalid_argument("this file does not hold the part asked for: it holds " +
                                  (documents.size() == 1 ? documents.front().name() : std::to_string(documents.size()) + " other parts"));
    }
    if (!replace && SessionParts(*this).idOf(only) != 0) {
      throw std::invalid_argument(held->name() + " is already open");
    }
    const std::size_t index = static_cast<std::size_t>(held - documents.begin());
    std::vector<model::Document> taken;
    taken.push_back(std::move(*held));
    documents = std::move(taken);
    sources = {sources[index]};
    wanted = only;
  }
  // A part whose identity a document of the session already has is a copy of
  // it, unless it is to replace it: it gets an identity of its own, and the
  // components of the file follow.
  std::map<std::string, std::string> renamed;
  std::map<std::string, std::uint32_t> taken;
  {
    const SessionParts parts(*this);
    for (model::Document& document : documents) {
      const std::uint32_t open = parts.idOf(document.identity());
      if (open != 0 && replace) {
        taken[document.identity()] = open;
      } else if (open != 0) {
        const std::string fresh = model::Document::freshIdentity();
        renamed[document.identity()] = fresh;
        document.setIdentity(fresh);
      }
    }
  }
  std::uint32_t root = 0;
  std::set<std::string> changed;
  for (std::size_t index = 0; index < documents.size(); ++index) {
    model::Document& document = documents[index];
    if (document.assembly().is_object() && !renamed.empty()) {
      Json rewritten = document.assembly();
      for (Json& component : rewritten["components"]) {
        const auto found = renamed.find(component.at("part").get<std::string>());
        if (found != renamed.end()) {
          component["part"] = found->second;
        }
      }
      document.settleAssembly(std::move(rewritten));
    }
    // Links of the copies read the copies.
    std::map<std::uint32_t, Json> relinked;
    for (const model::Feature& feature : document.features()) {
      if (feature.type != "waveLink" || !feature.params.contains("link") || renamed.empty()) {
        continue;
      }
      Json params = feature.params;
      for (const char* key : {"assembly", "part"}) {
        if (params["link"].contains(key)) {
          if (const auto found = renamed.find(params["link"][key].get<std::string>()); found != renamed.end()) {
            params["link"][key] = found->second;
          }
        }
      }
      if (params != feature.params) {
        relinked[feature.id] = std::move(params);
      }
    }
    if (!relinked.empty()) {
      document.settle(relinked);
    }
    if (!renamed.empty() && !document.interpartReferences().empty()) {
      std::vector<model::InterpartReference> references = document.interpartReferences();
      for (model::InterpartReference& reference : references) {
        if (const auto found = renamed.find(reference.identity); found != renamed.end()) {
          reference.identity = found->second;
        }
      }
      document.settleInterpart(std::move(references));
    }
    const auto found = renamed.find(wanted);
    const bool isRoot = document.identity() == (found != renamed.end() ? found->second : wanted);
    changed.insert(document.identity());
    if (const auto open = taken.find(document.identity()); open != taken.end()) {
      const std::uint32_t id = open->second;
      documents_.at(id) = std::move(document);
      previews_.erase(id);
      interference_.erase(id);
      views_.erase(id);
      revisions_[id] = ++clock_;
      loaded.push_back(id);
      if (replaced != nullptr) {
        replaced->push_back(id);
      }
    } else {
      const bool copy = std::any_of(renamed.begin(), renamed.end(), [&](const auto& entry) { return entry.second == document.identity(); });
      loaded.push_back(adopt(std::move(document)));
      if (copy && copies != nullptr) {
        copies->push_back(loaded.back());
      }
    }
    root = isRoot ? loaded.back() : root;
    if (keepMinimal_ && documents_.at(loaded.back()).lightweight()) {
      minimal_.insert(loaded.back());
    } else {
      minimal_.erase(loaded.back());
    }
    if (single) {
      rememberPlaces(documents_.at(loaded.back()).identity(), *sources[index], path, renamed);
    }
    Json unread = adoptKeptViews(loaded.back(), *sources[index]);
    if (problems != nullptr) {
      problems->insert(problems->end(), unread.begin(), unread.end());
      const model::Document& opened = documents_.at(loaded.back());
      for (Json problem : opened.loadProblems()) {
        problem["doc"] = loaded.back();
        problem["part"] = opened.name();
        problems->push_back(std::move(problem));
      }
    }
  }
  for (auto& [identity, held] : carrying) {
    carried_[identity] = std::move(held);
  }
  progress("assembling");
  refresh(changed);
  return root;
}

Json Session::carriedFile(const Json& content, const std::map<std::string, std::string>& held, const std::map<std::string, std::string>& given) {
  Json file = content;
  Json texts = file.contains("contents") && file["contents"].is_object() ? file["contents"] : Json::object();
  const auto keep = [&](const Json& key) {
    if (!key.is_string() || texts.contains(key.get<std::string>())) {
      return;
    }
    for (const std::map<std::string, std::string>* from : {&held, &given}) {
      if (const auto found = from->find(key.get<std::string>()); found != from->end()) {
        texts[found->first] = found->second;
        return;
      }
    }
  };
  if (file.contains("facets") && file["facets"].is_object()) {
    keep(file["facets"].value("key", Json()));
  }
  if (file.contains("features") && file["features"].is_array()) {
    for (const Json& feature : file["features"]) {
      for (const char* member : {"pooledContent", "pooledShapes"}) {
        if (feature.is_object() && feature.contains(member)) {
          keep(feature[member]);
        }
      }
    }
  }
  if (!texts.empty()) {
    file["contents"] = std::move(texts);
  }
  return file;
}

void Session::refuseUncarried(const std::vector<std::string>& under) const {
  std::string names;
  for (const std::string& identity : under) {
    const auto found = carried_.find(identity);
    if (found != carried_.end() && found->second["file"].is_null()) {
      const std::string name = found->second.value("name", std::string());
      names += (names.empty() ? "" : ", ") + (name.empty() ? identity : name);
    }
  }
  if (!names.empty()) {
    throw std::invalid_argument("not saved: the content of " + names +
                                ", left unloaded by Structure Only, is not held, and the file would lose it. Open it with Open > Component, then save");
  }
}

void Session::carryWritten(const std::vector<std::uint32_t>& written) {
  for (const std::uint32_t id : written) {
    const model::Document& document = documents_.at(id);
    if (const auto found = carried_.find(document.identity()); found != carried_.end()) {
      found->second = {{"name", document.name()}, {"file", Json::parse(savedContent(document, false))}};
    }
  }
}

namespace {

constexpr std::string_view revisionKey = "assemblyRevision";
// Stands for the memo's text in an answer; a control character keeps it out of any name.
constexpr std::string_view writtenStatePlaceholder = "\x01assembly.state\x01";

// `state` as `dump` writes it, and where `"assemblyRevision":<n>,` goes for the dump of the state given that key.
std::pair<std::string, std::size_t> writtenState(const Json& state) {
  std::string text = "{";
  std::optional<std::size_t> at;
  for (const auto& [key, value] : state.items()) {
    if (!at && key > revisionKey) {
      at = text.size();
    }
    text += text.size() > 1 ? "," : "";
    text += Json(key).dump();
    text += ':';
    text += value.dump();
  }
  text += '}';
  const std::size_t end = text.size() - 1;
  return {std::move(text), at.value_or(end)};
}

}  // namespace

const Session::AssemblyMemo& Session::assemblyMemo(std::uint32_t id) {
  AssemblyMemo& memo = assemblyMemo_[id];
  const std::size_t lightweight = lightweightDocuments().size();
  if (memo.revision == 0 || memo.changes != changes_ || memo.lightweight != lightweight) {
    std::optional<Json> described = callAssembly("assembly.state", {{"doc", id}, {"fresh", true}});
    Json state = described ? std::move(*described) : Json::object();
    const timing::Stage writing("assembly.write");
    auto [text, revisionAt] = writtenState(state);
    // Texts that differ where trees are equal (0 and -0, 1 and 1.0) give a revision with nothing in its delta, which
    // costs a page nothing; equal texts are what a page would hold either way.
    if (memo.revision == 0 || text != memo.text) {
      memo.previousRevision = memo.revision;
      memo.previous = std::exchange(memo.state, std::move(state));
      memo.text = std::move(text);
      memo.revisionAt = revisionAt;
      memo.revision = ++stateClock_;
    }
    memo.changes = changes_;
    memo.lightweight = lightweight;
  }
  return memo;
}

namespace {

// The keys of `to` that `from` does not hold as they are, and those it holds that `to` dropped; null when that is
// most of `to`, which then goes whole.
std::optional<std::pair<Json, Json>> objectPatch(const Json& from, const Json& to) {
  Json keys = Json::object();
  Json gone = Json::array();
  for (const auto& [name, field] : to.items()) {
    if (const auto was = from.find(name); was == from.end() || *was != field) {
      keys[name] = field;
    }
  }
  for (const auto& item : from.items()) {
    if (!to.contains(item.key())) {
      gone.push_back(item.key());
    }
  }
  if (keys.size() + gone.size() >= to.size()) {
    return std::nullopt;
  }
  return std::pair{std::move(keys), std::move(gone)};
}

// What turns `from` into `to`: the top-level values that changed, and of an array only the items that changed, by
// index, when fewer than half of it are replaced. An object item that keeps most of its keys goes as a patch: a solve
// stopped before the freedoms are worked out changes the status of every component, and no more of it.
Json assemblyDelta(const Json& from, const Json& to) {
  Json set = Json::object();
  Json items = Json::object();
  Json removed = Json::array();
  for (const auto& [key, value] : to.items()) {
    const auto old = from.find(key);
    if (old != from.end() && *old == value) {
      continue;
    }
    if (old != from.end() && old->is_array() && value.is_array() && !value.empty()) {
      Json changed = Json::array();
      Json patched = Json::array();
      for (std::size_t k = 0; k < value.size() && changed.size() * 2 < value.size(); ++k) {
        if (k < old->size() && (*old)[k] == value[k]) {
          continue;
        }
        if (k < old->size() && (*old)[k].is_object() && value[k].is_object()) {
          if (auto patch = objectPatch((*old)[k], value[k])) {
            patched.push_back(Json::array({k, std::move(patch->first), std::move(patch->second)}));
            continue;
          }
        }
        changed.push_back({k, value[k]});
      }
      if (changed.size() * 2 < value.size()) {
        items[key] = {{"length", value.size()}, {"changed", std::move(changed)}, {"patched", std::move(patched)}};
        continue;
      }
    }
    set[key] = value;
  }
  for (const auto& [key, value] : from.items()) {
    if (!to.contains(key)) {
      removed.push_back(key);
    }
  }
  return {{"set", std::move(set)}, {"items", std::move(items)}, {"removed", std::move(removed)}};
}

}  // namespace

Json Session::assemblyFor(const AssemblyMemo& memo, const Json& since) {
  if (since == Json(memo.revision)) {
    return Json{{"unchanged", true}, {"assemblyRevision", memo.revision}};
  }
  if (memo.previousRevision != 0 && since == Json(memo.previousRevision)) {
    Json delta = assemblyDelta(memo.previous, memo.state);
    delta["base"] = memo.previousRevision;
    return Json{{"delta", std::move(delta)}, {"assemblyRevision", memo.revision}};
  }
  if (writtenState_.allowed) {
    writtenState_.memo = &memo;
    // Braces would make it an array of one string.
    Json placeholder = std::string(writtenStatePlaceholder);
    return placeholder;
  }
  Json result = memo.state;
  result["assemblyRevision"] = memo.revision;
  return result;
}

std::string Session::writtenAnswer(const Json& answer) {
  std::string text = answer.dump();
  if (const AssemblyMemo* memo = std::exchange(writtenState_.memo, nullptr); memo != nullptr) {
    const std::string placeholder = Json(std::string(writtenStatePlaceholder)).dump();
    const std::size_t at = text.find(placeholder);
    if (at == std::string::npos) {
      return text;
    }
    std::string field = "\"assemblyRevision\":" + std::to_string(memo->revision);
    field = memo->revisionAt == 1 ? field + (memo->text.size() > 2 ? "," : "") : "," + field;
    std::string whole;
    whole.reserve(text.size() + memo->text.size() + field.size());
    whole.append(text, 0, at).append(memo->text, 0, memo->revisionAt).append(field).append(memo->text, memo->revisionAt).append(text, at + placeholder.size());
    return whole;
  }
  return text;
}

std::set<std::string> Session::displayedParts(const Json& file) {
  std::map<std::string, const Json*> contents;
  for (const Json& part : file.at("parts")) {
    contents[part.at("content").value("id", std::string())] = &part.at("content");
  }
  const std::string root = file.value("root", file.at("parts").front().at("content").value("id", std::string()));
  std::set<std::string> displayed;
  // Hide and Show below the first level are kept by path in the root, and win over the component's own.
  std::map<std::vector<std::uint32_t>, bool> visible;
  if (const auto found = contents.find(root); found != contents.end() && found->second->contains("assembly")) {
    for (const Json& entry : found->second->at("assembly").value("occurrenceVisibility", Json::array())) {
      visible[entry.at("path").get<std::vector<std::uint32_t>>()] = entry.at("visible").get<bool>();
    }
  }
  std::vector<std::string> stack;
  std::vector<std::uint32_t> path;
  const auto visit = [&](const auto& self, const std::string& identity) -> void {
    const auto found = contents.find(identity);
    if (found == contents.end() || std::ranges::find(stack, identity) != stack.end() || !found->second->contains("assembly") ||
        !(*found->second)["assembly"].is_object()) {
      return;
    }
    stack.push_back(identity);
    for (const Json& component : (*found->second)["assembly"].value("components", Json::array())) {
      path.push_back(component.at("id").get<std::uint32_t>());
      const auto shown = visible.find(path);
      const bool hidden = shown != visible.end() ? !shown->second : !component.value("visible", true);
      // An arrangement may show what the active one hides: such a component is counted displayed.
      const bool arranged = component.contains("arrangements") && !component["arrangements"].empty();
      if (arranged || (!component.value("suppressed", false) && !hidden && component.value("referenceSet", Json("model")) != Json("empty"))) {
        const std::string part = component.at("part").get<std::string>();
        displayed.insert(part);
        self(self, part);
      }
      path.pop_back();
    }
    stack.pop_back();
  };
  visit(visit, root);
  return displayed;
}

std::size_t Session::lightweightFrom(const Json& params) {
  const std::string load = params.value("load", "automatic");
  if (load == "partial") {
    return automaticLightweight;
  }
  if (load == "lightweight") {
    return 0;
  }
  if (load == "exact") {
    return std::numeric_limits<std::size_t>::max();
  }
  if (load != "automatic") {
    throw std::invalid_argument(R"(load is "automatic", "partial", "lightweight" or "exact", not ")" + load + '"');
  }
  return automaticLightweight;
}

Json Session::lightweightDocuments() const {
  Json ids = Json::array();
  for (const auto& [id, document] : documents_) {
    if (document.lightweight()) {
      ids.push_back(id);
    }
  }
  return ids;
}

void Session::exactWorkParts() {
  const SessionParts parts(*this);
  for (const auto& [displayed, path] : workParts_) {
    const auto open = documents_.find(displayed);
    if (open == documents_.end()) {
      continue;
    }
    for (const assembly::Occurrence& occurrence : assembly::walk(open->second.assembly(), open->second, parts)) {
      if (occurrence.path == path) {
        occurrence.document->exact();
      }
    }
  }
}

Json Session::setLoadState(const Json& params) {
  const std::string state = params.at("state").get<std::string>();
  if (state != "exact" && state != "lightweight") {
    throw std::invalid_argument(R"(a part is shown "exact" or "lightweight", not ")" + state + '"');
  }
  std::set<std::uint32_t> working;
  {
    const SessionParts parts(*this);
    for (const auto& [displayed, path] : workParts_) {
      if (const auto open = documents_.find(displayed); open != documents_.end()) {
        for (const assembly::Occurrence& occurrence : assembly::walk(open->second.assembly(), open->second, parts)) {
          if (occurrence.path == path) {
            working.insert(parts.idOf(occurrence.part));
          }
        }
      }
    }
  }
  for (const Json& given : params.at("docs")) {
    document(given.get<std::uint32_t>());
  }
  Json refused = Json::array();
  std::set<std::string> released;
  for (const Json& given : params.at("docs")) {
    const auto id = given.get<std::uint32_t>();
    model::Document& part = document(id);
    if (state == "exact") {
      part.exact();
      if (minimal_.erase(id) > 0) {
        released.insert(part.identity());
      }
      continue;
    }
    if (working.contains(id)) {
      refused.push_back({{"doc", id}, {"message", part.name() + " is the work part, which is always shown exact"}});
      continue;
    }
    if (variantWithId(id) != nullptr) {
      refused.push_back({{"doc", id}, {"message", part.name() + " as a deformed component shows it is a copy, which is always exact"}});
      continue;
    }
    // Facets are made as a save makes them, for the content as it is now.
    if (!part.lightweight() && part.currentFacets() == nullptr) {
      refreshFacets({id});
    }
    // The box a work folder writes for it, which a lightweight part gives without being built.
    Json box;
    if (!part.lightweight()) {
      for (const model::Body& body : part.bodies()) {
        const auto corners = body.solid.box();
        if (box.is_null()) {
          box = Json(corners);
          continue;
        }
        for (int axis = 0; axis < 3; ++axis) {
          box[0][axis] = std::min(box[0][axis].get<double>(), corners[0][axis]);
          box[1][axis] = std::max(box[1][axis].get<double>(), corners[1][axis]);
        }
      }
    }
    const bool wasExact = !part.lightweight();
    if (!part.makeLightweight()) {
      refused.push_back({{"doc", id}, {"message", part.name() + (part.assembly().is_object() && !part.assembly().value("components", Json::array()).empty()
                                                                     ? " is an assembly: its components are shown lightweight one by one"
                                                                 : part.currentFacets() == nullptr ? " has no facets to show: its bodies could not be meshed"
                                                                                                   : " holds links, references to other parts or a drawing, which need its exact bodies")}});
      continue;
    }
    if (wasExact) {
      locations_[part.identity()].box = std::move(box);
    }
    views_.erase(id);
    previews_.erase(id);
    interference_.erase(id);
  }
  // The constraints that waited for these parts are solved now.
  if (!released.empty()) {
    keepMinimal_ = true;
    struct Reset {
      bool& minimal;
      ~Reset() { minimal = false; }
    } reset{keepMinimal_};
    refresh(released);
  }
  return {{"lightweight", lightweightDocuments()}, {"refused", std::move(refused)}};
}

std::pair<std::string, std::string> Session::deformedPart(const std::string& identity, const std::vector<std::pair<std::string, double>>& values) {
  auto sorted = values;
  std::ranges::sort(sorted);
  std::string key = identity + "#deform";
  for (const auto& [name, value] : sorted) {
    key += ";" + name + "=" + Json(value).dump();
  }
  std::uint32_t sourceId = 0;
  for (const auto& [id, document] : documents_) {
    sourceId = document.identity() == identity ? id : sourceId;
  }
  if (sourceId == 0) {
    return {identity, ""};
  }
  const std::uint64_t now = revisions_[sourceId];
  Variant& entry = variants_[key];
  entry.used = ++variantUses_;
  if (entry.source.empty() || entry.sourceRevision != now) {
    if (entry.id == 0) {
      entry.id = nextDocument_++;
    }
    entry.source = identity;
    entry.sourceRevision = now;
    entry.error.clear();
    entry.document.reset();
    try {
      model::Document copy = model::Document::load(documents_.at(sourceId).save());
      for (const auto& [name, value] : sorted) {
        copy.updateExpression(name, Json(value).dump(), "");
      }
      copy.setIdentity(key);
      entry.document = std::make_unique<model::Document>(std::move(copy));
    } catch (const std::exception& error) {
      entry.error = error.what();
    }
    revisions_[entry.id] = ++clock_;
    views_.erase(entry.id);
  }
  return entry.document ? std::pair<std::string, std::string>{key, ""} : std::pair<std::string, std::string>{identity, entry.error};
}

void Session::dropOldVariants() {
  // An expression of the assembly that is dragged makes a copy per value: those no component asked for in a long while go.
  constexpr std::size_t kept = 64;
  while (variants_.size() > kept) {
    const auto oldest = std::ranges::min_element(variants_, {}, [](const auto& held) { return held.second.used; });
    revisions_.erase(oldest->second.id);
    views_.erase(oldest->second.id);
    variants_.erase(oldest);
  }
}

void Session::touched(std::uint32_t id) {
  // A change of a part that holds links, an undo above all, may bring back what they copied some time ago.
  std::erase_if(linkSeen_, [&](const auto& entry) { return entry.first.first == id; });
  previews_.erase(id);
  interference_.erase(id);
  // The solids in common an assembly keeps are of its components as they were: an interference body made from them would be stale.
  if (!interference_.empty()) {
    const SessionParts parts(*this);
    const std::string& changed = documents_.at(id).identity();
    std::erase_if(interference_, [&](const auto& entry) {
      const auto holder = documents_.find(entry.first);
      return holder == documents_.end() || assembly::reaches(holder->second, changed, parts);
    });
  }
  revisions_[id] = ++clock_;
  // The projections of views that are gone, by a change or an undo, go with them.
  const Json& drawing = documents_.at(id).drawing();
  std::erase_if(drawingViews_, [&](const auto& entry) {
    return entry.first.first == id &&
           (!drawing.is_object() || std::none_of(drawing["views"].begin(), drawing["views"].end(),
                                                 [&](const Json& view) { return view["id"] == entry.first.second; }));
  });
  refresh(documents_.at(id).identity());
}

void Session::measure(const std::vector<std::uint32_t>& ids) {
  std::vector<const kernel::Solid*> solids;
  for (const std::uint32_t id : ids) {
    if (documents_.at(id).lightweight()) {
      continue;
    }
    for (const model::Body& body : documents_.at(id).bodies()) {
      solids.push_back(&body.solid);
    }
  }
  kernel::measureAll(solids, 0, false);
}

void Session::refresh(const std::string& identity) { refresh(std::set<std::string>{identity}); }

void Session::refresh(const std::set<std::string>& identities) {
  // Links follow what assemblies settle on, and assemblies what links bring: a few rounds, never an endless chase.
  std::set<std::string> changed = identities;
  for (int round = 0; round < 4; ++round) {
    // Values of other parts first: a part they replay is then solved and linked from in the same round.
    {
      const timing::Stage interpart("refresh.interpart");
      changed.merge(updateInterpart());
    }
    solveAssemblies(changed);
    std::set<std::string> measured = updateComponentMeasures(changed);
    const timing::Stage links("refresh.links");
    changed = updateLinks();
    changed.merge(measured);
    if (changed.empty()) {
      break;
    }
  }
}

std::set<std::string> Session::updateComponentMeasures(const std::set<std::string>& identities) {
  const SessionParts parts(*this, keepMinimal_);
  std::set<std::string> changed;
  for (auto& [id, document] : documents_) {
    if (!document.assembly().is_object() || document.lightweight() ||
        std::none_of(identities.begin(), identities.end(), [&](const std::string& identity) { return identity == document.identity() || assembly::reaches(document, identity, parts); })) {
      continue;
    }
    std::map<std::string, double> values;
    std::map<std::string, std::string> errors;
    for (const model::Expression& expression : document.expressions()) {
      if (expression.measure.empty()) {
        continue;
      }
      const Json measure = Json::parse(expression.measure);
      if (!model::Document::measuresComponents(measure)) {
        continue;
      }
      try {
        values[expression.name] = assembly::measuredSum(document, parts, measure);
      } catch (const kernel::GeometryFault&) {
        throw;
      } catch (const assembly::MinimallyLoaded&) {
        // Keeps the value it was saved with.
        continue;
      } catch (const std::exception& error) {
        errors[expression.name] = error.what();
      }
    }
    std::map<std::uint32_t, Json> points;
    for (const model::Feature& feature : document.features()) {
      if (feature.type != "point" || feature.suppressed || feature.params.value("type", "") != "centroid" || !feature.params.contains("occurrences")) {
        continue;
      }
      try {
        Json params = feature.params;
        params["at"] = assembly::measure("body", document, parts, {{"occurrences", feature.params["occurrences"]}}).at("centerOfMass");
        if (params != feature.params) {
          points[feature.id] = std::move(params);
        }
      } catch (const kernel::GeometryFault&) {
        throw;
      } catch (const std::exception&) {
        // A component gone or unloaded: the point stays where it was last measured, as a link keeps what it copied.
        continue;
      }
    }
    if ((!values.empty() || !errors.empty() || !points.empty()) && document.settleMeasured(values, errors, points)) {
      previews_.erase(id);
      interference_.erase(id);
      revisions_[id] = ++clock_;
      changed.insert(document.identity());
    }
  }
  return changed;
}

void Session::solveAssemblies(const std::set<std::string>& identities) {
  const timing::Stage reaching("settle.reach");
  const SessionParts parts(*this, keepMinimal_);
  // Assemblies low in the tree first: one above reads the positions they settle on.
  std::vector<std::pair<int, std::uint32_t>> affected;
  for (const auto& [id, document] : documents_) {
    if (!document.assembly().is_object()) {
      status_.erase(id);
      continue;
    }
    const std::set<std::string> under = assembly::partsUnder(document, parts);
    if (identities.contains(document.identity()) ||
        std::any_of(identities.begin(), identities.end(), [&](const std::string& identity) { return under.contains(identity); })) {
      affected.emplace_back(assembly::height(document, parts), id);
    }
  }
  std::sort(affected.begin(), affected.end());
  for (const auto& [depth, id] : affected) {
    model::Document& document = documents_.at(id);
    // The change that led here is made: a solve that fails is told in the status, not by refusing it.
    try {
      Json next = document.assembly();
      assembly::SolveRequest request;
      request.deadline = solveDeadline();
      // Instances of patterns are put in place before the solve, which holds them, and again after it when it moved
      // what they repeat.
      std::optional<timing::Stage> stage(std::in_place, "settle.patterns");
      Json patterns = assembly::applyPatterns(next, document, parts);
      const Json placed = freePlacements(next);
      stage.emplace("settle.solve");
      Json status = assembly::solve(next, document, parts, request);
      stage.emplace("settle.patterns");
      if (freePlacements(next) != placed) {
        patterns = assembly::applyPatterns(next, document, parts);
      }
      stage.emplace("settle.store");
      if (next != document.assembly()) {
        document.settleAssembly(std::move(next));
        // Its components stand elsewhere than its file has them.
        savedAt_.erase(id);
      }
      status["patterns"] = std::move(patterns);
      status["solves"] = ++solves_[id];
      status_[id] = std::move(status);
    } catch (const kernel::GeometryFault&) {
      throw;
    } catch (const std::exception& error) {
      status_[id] = {{"solved", false}, {"error", error.what()}};
    }
  }
}

std::uint32_t Session::partFor(const Json& source, std::vector<std::uint32_t>& created) {
  if (source.is_number_unsigned()) {
    document(source.get<std::uint32_t>());
    return source.get<std::uint32_t>();
  }
  if (!source.is_object()) {
    throw std::invalid_argument("the part of a component is an open document, the content of a file, or a new part");
  }
  if (source.contains("doc")) {
    const auto id = source["doc"].get<std::uint32_t>();
    document(id);
    return id;
  }
  if (source.contains("content")) {
    const std::uint32_t id = open(source["content"].get<std::string>(), created);
    if (source.contains("name")) {
      documents_.at(id).setName(source["name"].get<std::string>(), false);
    }
    return id;
  }
  if (source.value("new", false)) {
    model::Document fresh;
    fresh.setName(source.value("name", ""), false);
    fresh.setUnits(source.value("units", std::string("mm")));
    created.push_back(adopt(std::move(fresh)));
    savedAt_[created.back()] = revisions_[created.back()];
    return created.back();
  }
  throw std::invalid_argument("the part of a component is an open document, the content of a file, or a new part");
}

// Solves after a constraint was made or changed. What was picked
// first comes to what was picked second: the component of the first object
// moves alone if that is enough, and everything moves otherwise.
Json Session::solveFavouring(Json& assembly, const model::Document& root, const Json& constraint) {
  const SessionParts parts(*this);
  const auto id = std::to_string(constraint.at("id").get<std::uint32_t>());
  // A constraint over three or four objects has no first pick that comes to a second: everything moves.
  const bool pairwise = !constraint.contains("a2") && !constraint.contains("b2") && !constraint.contains("axis");
  for (const char* key : {"a", "b"}) {
    const std::uint32_t component = firstOf(constraint, key);
    if (!pairwise) {
      break;
    }
    if (component == 0 || fixedIn(assembly, component)) {
      continue;
    }
    Json trial = assembly;
    assembly::SolveRequest request;
    request.analyse = false;
    request.classify = false;
    request.deadline = solveDeadline();
    request.only = std::set<std::uint32_t>{component};
    const Json status = assembly::solve(trial, root, parts, request);
    const std::string outcome = status["constraints"].value(id, Json::object()).value("status", "");
    if (outcome == "solved" || outcome == "redundant") {
      assembly = std::move(trial);
      return status;
    }
    break;
  }
  assembly::SolveRequest request;
  request.analyse = false;
  request.deadline = solveDeadline();
  return assembly::solve(assembly, root, parts, request);
}

Json Session::inWorkAssembly(const std::string& method, const Json& params, const WorkContext& context) {
  const SessionParts parts(*this);
  const model::Document& root = document(context.assembly);
  const std::string label = "component " + Json(context.path).dump();
  // A reference given in the displayed assembly, made a reference of the work part.
  const auto local = [&](const Json& reference) -> Json {
    if (!reference.is_object()) {
      return reference;
    }
    Json given = reference;
    if (given.contains("assemblyId")) {
      given = assembly::persistentReference(root.assembly(), root, parts, given);
    }
    if (!given.contains("occurrence")) {
      if (given.contains("direction") || given.contains("point")) {
        return given;
      }
      throw std::invalid_argument("the work part is " + label + ": geometry of the displayed assembly itself is outside it");
    }
    const Json& at = given["occurrence"];
    const auto path = at.is_number_unsigned() ? std::vector<std::uint32_t>{at.get<std::uint32_t>()} : at.get<std::vector<std::uint32_t>>();
    if (path.size() < context.path.size() || !std::equal(context.path.begin(), context.path.end(), path.begin())) {
      throw std::invalid_argument("the work part is " + label + ": its constraints and patterns are made with what is under it; " +
                                  "make the displayed assembly the work part to use " + Json(path).dump());
    }
    given["occurrence"] = std::vector<std::uint32_t>(path.begin() + static_cast<std::ptrdiff_t>(context.path.size()), path.end());
    return given;
  };
  Json given = params;
  given["doc"] = context.doc;
  if (method.starts_with("constraint.")) {
    const auto relocate = [&](Json& one) {
      for (const char* key : {"a", "b", "a2", "b2", "axis"}) {
        if (one.contains(key)) {
          one[key] = local(one[key]);
        }
      }
    };
    if (given.contains("constraints") && given["constraints"].is_array()) {
      for (Json& one : given["constraints"]) {
        relocate(one);
      }
    } else {
      relocate(given);
    }
  } else if (method.starts_with("componentPattern.")) {
    for (const char* key : {"direction1", "direction2"}) {
      if (given.contains(key) && given[key].contains("direction")) {
        given[key]["direction"] = local(given[key]["direction"]);
      }
    }
    if (given.contains("axis")) {
      given["axis"] = local(given["axis"]);
    }
    if (given.contains("reference") && given["reference"].contains("occurrence")) {
      given["reference"]["occurrence"] = local({{"occurrence", given["reference"]["occurrence"]}})["occurrence"];
    }
    // A seed given by its path in the displayed assembly: a child of the work part.
    if (given.contains("seed") && given["seed"].is_array()) {
      const Json seed = local({{"occurrence", given["seed"]}})["occurrence"];
      if (seed.size() != 1) {
        throw std::invalid_argument("the seed of a pattern of the work part is one of its own components");
      }
      given["seed"] = seed[0];
    }
  } else if (method == "component.create" && given.contains("bodies") && !given["bodies"].empty()) {
    // Body names are those of the displayed assembly: looked up in the work part they could name
    // another body, which Delete Original Objects would then remove.
    throw std::invalid_argument("the work part is " + label + ": bodies cannot be moved into a new component of it; " +
                                "make the displayed assembly the work part to move its bodies");
  }
  if (method == "component.setTransform" || method == "assembly.drag") {
    // Placements are given in the displayed assembly; the motion of `component.move` is read there by the call itself.
    const kernel::Placement into = assembly::inverse(context.placement);
    const auto inWork = [&](const Json& transform) { return assembly::placementToJson(assembly::compose(into, assembly::placementFrom(transform))); };
    if (given.contains("transform")) {
      given["transform"] = inWork(given["transform"]);
    }
    if (given.contains("from") && given["from"].is_array()) {
      for (Json& placed : given["from"]) {
        if (placed.is_object() && placed.contains("transform")) {
          placed["transform"] = inWork(placed["transform"]);
        }
      }
    }
  }
  if (method == "component.paste" && given.contains("clipboard") && given["clipboard"].is_object() && given["clipboard"].contains("components") &&
      given["clipboard"]["components"].is_array()) {
    // Copied places and the offset are the displayed assembly's: each copy stands there, as Add Component places it.
    std::array<double, 3> offset{0.0, 0.0, 0.0};
    if (given.contains("offset")) {
      offset = given["offset"].get<std::array<double, 3>>();
      given.erase("offset");
    }
    const kernel::Placement into = assembly::inverse(context.placement);
    for (Json& source : given["clipboard"]["components"]) {
      if (!source.is_object()) {
        continue;
      }
      kernel::Placement placement = assembly::placementFrom(source.value("transform", Json::object()));
      for (std::size_t axis = 0; axis < 3; ++axis) {
        placement.origin[axis] += offset[axis];
      }
      source["transform"] = assembly::placementToJson(assembly::compose(into, placement));
    }
  }
  if (method == "component.create" && !given.contains("transform") && given.value("origin", "wcs") == "wcs") {
    // The WCS is the displayed part's.
    const kernel::Frame& wcs = root.wcs();
    given["transform"] = assembly::placementToJson(assembly::compose(assembly::inverse(context.placement), {wcs.origin, wcs.x, wcs.y, wcs.normal}));
  }
  return given;
}

void Session::workPartFreedoms(Json& state) {
  const Json& work = state["workPart"];
  const auto path = work.value("occurrence", std::vector<std::uint32_t>{});
  if (path.empty() || work.contains("lost")) {
    return;
  }
  const auto doc = work.at("doc").get<std::uint32_t>();
  const model::Document& held = document(doc);
  if (!held.assembly().is_object() || held.assembly().value("components", Json::array()).empty()) {
    return;
  }
  Json* children = &state["components"];
  for (const std::uint32_t step : path) {
    const auto found = std::find_if(children->begin(), children->end(), [&](const Json& node) { return node.at("id") == step; });
    if (found == children->end()) {
      return;
    }
    children = &(*found)["children"];
  }
  if (!status_.contains(doc)) {
    const timing::Stage solving("assembly.status");
    Json copy = held.assembly();
    assembly::SolveRequest request;
    request.deadline = solveDeadline();
    status_[doc] = assembly::solve(copy, held, SessionParts(*this, true), request);
  }
  const Json known = status_[doc].value("components", Json::object());
  const assembly::Placement at = assembly::placementFrom(work);
  for (Json& node : *children) {
    const auto found = known.find(std::to_string(node.at("id").get<std::uint32_t>()));
    if (found == known.end()) {
      continue;
    }
    Json own = *found;
    if (own.contains("dof")) {
      Json& dof = own["dof"];
      for (Json& along : dof["translations"]) {
        along = assembly::placeDirection(at, along.get<assembly::Vec3>());
      }
      for (Json& rotation : dof["rotations"]) {
        rotation["axis"] = assembly::placeDirection(at, rotation["axis"].get<assembly::Vec3>());
        rotation["point"] = assembly::placePoint(at, rotation["point"].get<assembly::Vec3>());
      }
    }
    node.update(own);
  }
}

std::optional<Json> Session::callAssembly(const std::string& method, const Json& params) {
  const bool measuring = method.starts_with("measure.");
  if (!measuring && !method.starts_with("component.") && !method.starts_with("constraint.") && !method.starts_with("assembly.") &&
      !method.starts_with("componentPattern.") && !method.starts_with("explosion.") && !method.starts_with("arrangement.") &&
      !method.starts_with("referenceSet.") && method != "doc.close" && method != "doc.rename" && method != "doc.save") {
    return std::nullopt;
  }
  // Arrangements and reference sets are those of the work part, as dialogs edit them.
  if ((method.starts_with("arrangement.") || method.starts_with("referenceSet.")) && !context_ && params.contains("doc") &&
      params["doc"].is_number_unsigned()) {
    if (const auto context = workContext(params["doc"].get<std::uint32_t>())) {
      keepMember(context->doc);
      Json given = params;
      given["doc"] = context->doc;
      std::optional<Json> result = callAssembly(method, given);
      if (result && result->is_object()) {
        (*result)["assembly"] = context->doc;
      }
      return result;
    }
  }
  // A component at any depth, by its path, is replaced in the assembly that holds it, its constraints kept there. With
  // `all`, every assembly of the displayed tree that shows the same part replaces its components too, each one step
  // of undo in its own assembly.
  if (method == "component.replace" && params.contains("occurrence") && !context_ && params.contains("doc") && params["doc"].is_number_unsigned()) {
    const Json& at = params["occurrence"];
    if (!at.is_array() || at.empty() || !std::all_of(at.begin(), at.end(), [](const Json& one) { return one.is_number_unsigned() && one.get<std::uint64_t>() <= UINT32_MAX; })) {
      throw std::invalid_argument("occurrence: give the path of a component from the assembly down");
    }
    const auto path = at.get<std::vector<std::uint32_t>>();
    const auto root = params["doc"].get<std::uint32_t>();
    const SessionParts parts(*this);
    std::uint32_t owner = root;
    std::string shown;
    for (std::size_t index = 0; index < path.size(); ++index) {
      Json held = document(owner).assembly();
      const Json& component = assembly::componentIn(held, path[index]);
      shown = component.at("part").get<std::string>();
      if (index + 1 == path.size()) {
        break;
      }
      owner = parts.idOf(shown);
      if (owner == 0 || !documents_.contains(owner)) {
        throw std::invalid_argument(assembly::componentLabel(component) + " is not loaded: what lies under it cannot be replaced");
      }
    }
    Json given = params;
    given.erase("occurrence");
    given.erase("component");
    given["doc"] = owner;
    given["components"] = Json::array({path.back()});
    std::vector<std::uint32_t> owners{owner};
    if (params.value("all", false)) {
      std::set<std::uint32_t> seen{owner};
      std::vector<std::uint32_t> assemblies{root};
      for (const assembly::Occurrence& occurrence : assembly::walk(document(root).assembly(), document(root), parts)) {
        if (!occurrence.path.empty() && occurrence.document != nullptr && occurrence.document->assembly().is_object()) {
          assemblies.push_back(parts.idOf(occurrence.part));
        }
      }
      for (const std::uint32_t one : assemblies) {
        if (one == 0 || !documents_.contains(one) || !seen.insert(one).second) {
          continue;
        }
        const Json components = document(one).assembly().value("components", Json::array());
        if (std::any_of(components.begin(), components.end(), [&](const Json& each) { return each.at("part") == shown; })) {
          owners.push_back(one);
        }
      }
    }
    Json result;
    for (const std::uint32_t one : owners) {
      Json request = given;
      request["doc"] = one;
      if (one != owner) {
        const Json components = document(one).assembly().at("components");
        const auto first = std::find_if(components.begin(), components.end(), [&](const Json& each) { return each.at("part") == shown; });
        request["components"] = Json::array({first->at("id")});
      }
      Json done = callAssembly(method, request).value_or(Json::object());
      if (result.is_null()) {
        result = std::move(done);
        result["assemblies"] = Json::array();
      } else {
        for (const char* key : {"replaced", "lost", "removed"}) {
          for (const Json& each : done.value(key, Json::array())) {
            result[key].push_back(each);
          }
        }
      }
      result["assemblies"].push_back(one);
    }
    return result;
  }
  // Components, constraints and patterns belong to the work part when it is a subassembly.
  static const std::set<std::string> toWorkPart{"component.add",        "component.addMany",    "component.paste",    "component.create",     "constraint.add",       "constraint.addMany",   "constraint.update",
                                                "constraint.remove",    "constraint.suppress",  "constraint.reverse",   "componentPattern.add",
                                                "componentPattern.update", "componentPattern.remove", "component.move",     "component.setTransform",
                                                "assembly.drag"};
  if (toWorkPart.contains(method) && !context_ && params.contains("doc") && params["doc"].is_number_unsigned()) {
    if (const auto context = workContext(params["doc"].get<std::uint32_t>())) {
      // A part made the work part takes new components even before it holds any; constraints and
      // patterns need components of its own to act on.
      const Json& held = document(context->doc).assembly();
      const bool adds = method == "component.add" || method == "component.addMany" || method == "component.create" || method == "component.paste";
      if (adds || (held.is_object() && !held.value("components", Json::array()).empty())) {
        keepMember(context->doc);
        const Json given = inWorkAssembly(method, params, *context);
        context_ = context;
        try {
          std::optional<Json> result = callAssembly(method, given);
          context_.reset();
          if (result && result->is_object()) {
            (*result)["assembly"] = context->doc;
            // Placements are answered where the components stand in the displayed assembly, as they were asked.
            if (result->contains("components") && (method == "component.move" || method == "component.setTransform" || method == "assembly.drag")) {
              for (Json& placed : (*result)["components"]) {
                const assembly::Placement shown = assembly::compose(context->placement, assembly::placementFrom(placed.at("transform")));
                placed["transform"] = assembly::placementToJson(shown);
                placed["matrix"] = assembly::matrixOf(shown);
              }
            }
          }
          return result;
        } catch (...) {
          context_.reset();
          throw;
        }
      }
    }
  }
  const auto id = params.at("doc").get<std::uint32_t>();
  model::Document& target = document(id);
  const SessionParts parts(*this);

  if (measuring) {
    const auto acrossOne = [](const Json& reference) { return reference.is_object() && (reference.contains("occurrence") || reference.contains("assemblyId")); };
    // A set of `measure.between` is an array of references.
    const auto across = [&](const char* key) {
      return params.contains(key) && (acrossOne(params[key]) || (params[key].is_array() && std::any_of(params[key].begin(), params[key].end(), acrossOne)));
    };
    const std::string what = method.substr(8);
    if (params.contains("occurrence") || params.contains("occurrences") || params.value("assembly", false) || across("a") || across("b")) {
      return assembly::measure(what, target, parts, params);
    }
    if (across("entity")) {
      // A radius, a length or an area is the same wherever the component is: it is measured in its part.
      const Json reference = assembly::persistentReference(target.assembly(), target, parts, params["entity"]);
      const auto path = reference["occurrence"].get<std::vector<std::uint32_t>>();
      for (const assembly::Occurrence& occurrence : assembly::walk(target.assembly(), target, parts)) {
        if (occurrence.path == path) {
          return occurrence.document->measure(what, {{"entity", reference.at("ref")}});
        }
      }
    }
    return std::nullopt;
  }

  if (method == "doc.save") {
    const timing::Stage saving("save");
    const bool holds = target.assembly().is_object() && !target.assembly().value("components", Json::array()).empty();
    const bool toFile = params.value("file", false);
    if (toFile) {
      const SessionParts held(*this);
      std::vector<std::uint32_t> shown{id};
      if (holds && !params.value("alone", false)) {
        for (const std::string& identity : assembly::partsUnder(target, held)) {
          if (held.find(identity) != nullptr) {
            shown.push_back(held.idOf(identity));
          }
        }
      }
      for (const std::uint32_t one : shown) {
        if (editedMember(one)) {
          throw ProtocolError(documents_.at(one).name() + " is a member of a family with changes: save it under another name");
        }
      }
    }
    // With `pooled`, the imported files are named by key and sent apart, those of `knownContents` left out.
    const bool pooling = params.value("pooled", false);
    {
      std::vector<std::uint32_t> facetted{id};
      if (holds && !params.value("alone", false)) {
        for (const std::string& identity : assembly::partsUnder(target, parts)) {
          if (parts.find(identity) != nullptr) {
            facetted.push_back(parts.idOf(identity));
          }
        }
      }
      progress("facets");
      // Only the automatic save of the page pools: it leaves the facets past its budget to the next one.
      refreshFacets(facetted, pooling ? autosaveFacetSeconds_ : 0);
    }
    std::vector<std::pair<std::string, const std::string*>> pooledFrom;
    const auto contentOf = [&](const model::Document& document) {
      if (!pooling) {
        return savedContent(document, false);
      }
      std::vector<std::string> keys;
      std::string content = savedContent(document, false, &keys);
      for (std::string& key : keys) {
        const std::string* text = &document.pooledFile(key);
        pooledFrom.emplace_back(std::move(key), text);
      }
      return content;
    };
    const auto withContents = [&](Json saved) {
      if (!pooling) {
        return saved;
      }
      const Json known = params.value("knownContents", Json::array());
      Json named = Json::array();
      Json contents = Json::object();
      for (const auto& [key, text] : pooledFrom) {
        if (std::find(named.begin(), named.end(), Json(key)) != named.end()) {
          continue;
        }
        named.push_back(key);
        if (std::find(known.begin(), known.end(), Json(key)) == known.end()) {
          contents[key] = *text;
        }
      }
      saved["contentKeys"] = std::move(named);
      saved["contents"] = std::move(contents);
      return saved;
    };
    if (!holds || params.value("alone", false)) {
      progress("saving", 0, 1, {{"part", target.name()}}, true);
      Json saved = {{"content", contentOf(target)}};
      if (toFile) {
        savedAt_[id] = revisions_[id];
      }
      return withContents(std::move(saved));
    }
    // One file for the assembly and every part it shows, the assembly first.
    Json file = {{"format", "monge3d-assembly"}, {"version", 2}, {"root", target.identity()}, {"parts", Json::array()}};
    Json missing = Json::array();
    // Each part keys its texts in its own pool: two parts may give one key to two different texts,
    // the later one is then keyed anew in the file.
    std::map<std::string, const std::string*> keyed;
    const auto keyIn = [&](const std::string& key, const std::string& text) {
      std::string given = key;
      for (int rank = 1;; ++rank) {
        const auto [found, added] = keyed.try_emplace(given, &text);
        if (added) {
          pooledFrom.emplace_back(given, &text);
        }
        if (added || *found->second == text) {
          return given;
        }
        given = key + ":" + std::to_string(rank);
      }
    };
    // `textOf` gives the text a part names by a key, null when it does not hold it.
    const auto entryOf = [&](const std::string& identity, const std::string& name, Json content, const auto& textOf) {
      if (content.contains("facets")) {
        if (const std::string* text = textOf(content["facets"].value("key", std::string()))) {
          content["facets"]["key"] = keyIn(content["facets"]["key"].get<std::string>(), *text);
        } else {
          content.erase("facets");
        }
      }
      for (Json& feature : content["features"]) {
        for (const char* member : {"pooledContent", "pooledShapes"}) {
          if (!feature.contains(member)) {
            continue;
          }
          const std::string key = feature[member].get<std::string>();
          const std::string* text = textOf(key);
          if (text == nullptr) {
            continue;
          }
          const std::string given = keyIn(key, *text);
          feature[member] = given;
          // The measures of a content follow its key.
          if (given != key && content.contains("measures") && content["measures"].contains(key)) {
            content["measures"][given] = content["measures"][key];
          }
        }
      }
      return Json{{"id", identity}, {"name", name}, {"content", std::move(content)}};
    };
    const std::set<std::string> under = assembly::partsUnder(target, parts);
    std::size_t toWrite = 1;
    for (const std::string& identity : under) {
      toWrite += identity != target.identity() && parts.find(identity) != nullptr ? 1 : 0;
    }
    std::size_t entered = 0;
    const auto entry = [&](const model::Document& document) {
      progress("saving", entered++, toWrite, {{"part", document.name()}}, true);
      std::vector<std::string> keys;
      return entryOf(document.identity(), document.name(), Json::parse(savedContent(document, false, &keys)),
                     [&](const std::string& key) -> const std::string* { return &document.pooledFile(key); });
    };
    refuseUncarried(std::vector<std::string>(under.begin(), under.end()));
    file["parts"].push_back(entry(target));
    std::vector<std::uint32_t> written{id};
    for (const std::string& identity : under) {
      if (identity == target.identity()) {
        continue;
      }
      if (const model::Document* part = parts.find(identity)) {
        file["parts"].push_back(entry(*part));
        written.push_back(parts.idOf(identity));
      } else if (const auto held = carried_.find(identity); held != carried_.end()) {
        // Written through as it was read: the part is in the file though no document holds it.
        const Json& heldFile = held->second["file"];
        Json content = heldFile;
        content.erase("contents");
        // The texts stay where `carried_` holds them: the file takes them by address until it is written.
        file["parts"].push_back(entryOf(identity, held->second.value("name", std::string()), std::move(content), [&](const std::string& key) -> const std::string* {
          if (!heldFile.contains("contents") || !heldFile["contents"].contains(key) || !heldFile["contents"][key].is_string()) {
            return nullptr;
          }
          return &heldFile["contents"][key].get_ref<const std::string&>();
        }));
      } else {
        missing.push_back(identity);
      }
    }
    // What a reopening draws before any part is built: every occurrence drawn, placed, by the facets of its part.
    Json picture = {{"format", 1}, {"parts", Json::array()}, {"occurrences", Json::array()}};
    std::map<std::string, std::size_t> ranks;
    for (const Json& part : file["parts"]) {
      if (part["content"].contains("facets")) {
        ranks[part["id"].get<std::string>()] = picture["parts"].size();
        picture["parts"].push_back({{"part", part["id"]}, {"model", part["content"]["facets"]["model"]}, {"facets", part["content"]["facets"]["key"]}});
      }
    }
    for (const Json& occurrence : assembly::drawnOccurrences(target, parts)) {
      if (const auto rank = ranks.find(occurrence["part"].get<std::string>()); rank != ranks.end()) {
        picture["occurrences"].push_back({rank->second, occurrence["matrix"], occurrence["bodies"]});
      }
    }
    const std::string pictureText = "monge3d-picture 1\n" + picture.dump();
    file["parts"][0]["content"]["picture"] = {{"key", keyIn(kernel::textKey(pictureText), pictureText)}};
    if (!pooling) {
      Json held = Json::object();
      for (const auto& [key, text] : pooledFrom) {
        held[key] = *text;
      }
      if (!held.empty()) {
        file["contents"] = std::move(held);
      }
    }
    if (toFile) {
      for (const std::uint32_t one : written) {
        savedAt_[one] = revisions_[one];
      }
    }
    Json saved = withContents(Json{{"content", file.dump(1)}, {"parts", file["parts"].size()}, {"missing", std::move(missing)}});
    if (toFile) {
      carryWritten(written);
    }
    return saved;
  }
  if (method == "doc.rename") {
    target.setName(params.at("name").get<std::string>());
    touched(id);
    return Json::object();
  }
  if (method == "doc.close") {
    if (params.value("ifSaved", false) && !isSaved(id)) {
      return Json{{"closed", false}, {"unsaved", true}};
    }
    const std::string closing = target.identity();
    for (const auto& [other, document] : documents_) {
      if (other != id && document.assembly().is_object() && assembly::reaches(document, closing, parts)) {
        interference_.erase(other);
      }
    }
    // A work part under the part closed goes back to its displayed assembly now: the close was asked for, nothing is to be refused for it.
    std::erase_if(workParts_, [&](const auto& entry) {
      if (entry.first == id) {
        return true;
      }
      const model::Document& displayed = documents_.at(entry.first);
      const auto occurrences = assembly::walk(displayed.assembly(), displayed, parts);
      return std::any_of(occurrences.begin(), occurrences.end(), [&](const assembly::Occurrence& occurrence) {
        return occurrence.part == closing && entry.second.size() >= occurrence.path.size() &&
               std::equal(occurrence.path.begin(), occurrence.path.end(), entry.second.begin());
      });
    });
    if (target.member().is_object()) {
      closedMembers_.insert(closing);
    }
    memberKept_.erase(id);
    holeMemory_.erase(target.identity());
    std::erase_if(frozenViews_, [&](const auto& entry) { return std::get<0>(entry.first) == target.identity(); });
    std::erase_if(drawingViews_, [&](const auto& entry) { return entry.first.first == id; });
    std::vector<std::shared_ptr<StudyCache>> studies;
    for (auto it = studyCaches_.lower_bound({id, std::string()}); it != studyCaches_.end() && it->first.first == id;) {
      studies.push_back(std::move(it->second));
      it = studyCaches_.erase(it);
    }
    releaser_->release(std::make_tuple(documents_.extract(id), previews_.extract(id), views_.extract(id), interference_.extract(id), std::move(studies)));
    symmetry_.erase(id);
    assemblyMemo_.erase(id);
    minimal_.erase(id);
    replacedWork_.erase(id);
    renames_.erase(id);
    revisions_.erase(id);
    savedAt_.erase(id);
    status_.erase(id);
    // The assemblies that showed it keep their components, unloaded.
    std::set<std::string> assemblies;
    for (const auto& [other, document] : documents_) {
      if (document.assembly().is_object()) {
        assemblies.insert(document.identity());
      }
    }
    refresh(assemblies);
    return Json{{"closed", true}};
  }

  const auto statusNow = [&]() -> const Json& {
    const auto found = status_.find(id);
    if (found == status_.end()) {
      const timing::Stage solving("assembly.status");
      Json copy = target.assembly();
      assembly::SolveRequest request;
      request.deadline = solveDeadline();
      status_[id] = assembly::solve(copy, target, SessionParts(*this, true), request);
    }
    return status_[id];
  };

  // Before the copy of the assembly that the edits below change: a state of a big assembly only reads it.
  if (method == "assembly.state" && !params.value("fresh", false)) {
    return assemblyFor(assemblyMemo(id), params.value("since", Json()));
  }
  if (method == "assembly.state" || method == "assembly.solve") {
    if (method == "assembly.solve") {
      solveDeadline(std::clamp(params.value("timeLimit", 2.0), 0.0, 20.0));
      refresh(target.identity());
    }
    const Json& status = statusNow();
    Json result = [&] {
      const timing::Stage describing("assembly.describe");
      return assembly::describe(target, parts, status);
    }();
    result["workPart"] = workPartJson(id);
    workPartFreedoms(result);
    const timing::Stage listing("assembly.parts");
    for (Json& part : result["parts"]) {
      const auto doc = part["doc"].get<std::uint32_t>();
      const model::Document& shown = document(doc);
      if (const Variant* variant = variantWithId(doc); variant != nullptr) {
        part["deformedFrom"] = parts.idOf(variant->source);
      }
      int links = 0;
      Json outOfDate = Json::array();
      for (const model::InterpartReference& reference : shown.interpartReferences()) {
        ++links;
        if (reference.state != "upToDate") {
          outOfDate.push_back(reference.message.empty() ? "\"" + reference.part + "\"::" + reference.expression + " is not up to date" : reference.message);
        }
      }
      for (const model::Feature& feature : shown.features()) {
        if (feature.type != "waveLink" || !feature.params.contains("link")) {
          continue;
        }
        ++links;
        // The state is read from the parameters: a broken link fails before its `info` is written.
        // An unlinked one (not `associative`) was broken on purpose: it keeps its geometry and waits for nothing.
        const Json& link = feature.params["link"];
        const std::string state = link.value("state", "upToDate");
        if (!feature.suppressed && feature.params.value("associative", true) && (state == "broken" || state == "notLoaded")) {
          const std::string message = !feature.error.empty() ? feature.error : link.value("message", "");
          outOfDate.push_back(message.empty() ? "a linked geometry is not up to date" : message);
        }
      }
      part["saved"] = part.contains("deformedFrom") || isSaved(doc);
      if (editedMember(doc)) {
        part["memberEdited"] = true;
      }
      part["loadState"] = shown.lightweight() ? "lightweight" : "exact";
      part["links"] = links;
      part["outOfDate"] = std::move(outOfDate);
    }
    return result;
  }
  Json next = target.assembly().is_object() ? target.assembly() : assembly::emptyAssembly();
  const auto commit = [&] {
    assembly::dropOverrides(next, {});
    assembly::joinNewComponents(target.assembly(), next);
    target.setAssembly(std::move(next));
    touched(id);
  };
  // Promoted bodies and cut tools of components that now show another part copy the bodies of the same names in it,
  // in the step that changed the part; a name the new part lacks breaks the link, which says so.
  const auto retarget = [&](const std::set<std::uint32_t>& chosen, std::size_t since) {
    std::vector<std::pair<std::uint32_t, Json>> changes;
    Json tree = target.assembly();
    for (const model::Feature& feature : target.features()) {
      if (feature.type != "waveLink" || !(feature.params.value("promote", false) || feature.params.value("cutTool", false)) ||
          !feature.params.contains("link")) {
        continue;
      }
      const Json& link = feature.params["link"];
      const Json to = link.value("to", Json::array());
      if (link.value("assembly", "") != target.identity() || to.size() != 1 || !chosen.contains(to[0].get<std::uint32_t>())) {
        continue;
      }
      const Json shown = assembly::componentIn(tree, to[0].get<std::uint32_t>()).at("part");
      if (link.value("part", Json()) != shown) {
        Json params = feature.params;
        params["link"]["part"] = shown;
        // What it copied last stands until the links are followed again: the link broken by the change of part is not.
        params["link"]["state"] = "upToDate";
        params["link"].erase("message");
        changes.emplace_back(feature.id, std::move(params));
      }
    }
    for (auto& [feature, params] : changes) {
      target.update(feature, std::move(params));
    }
    if (!changes.empty()) {
      target.joinSteps(since);
      touched(id);
    }
  };
  if (method == "assembly.setWorkPart") {
    const auto path = params.value("occurrence", Json::array()).get<std::vector<std::uint32_t>>();
    if (path.empty()) {
      workParts_.erase(id);
      return Json{{"workPart", workPartJson(id)}};
    }
    const auto occurrences = assembly::walk(next, target, parts);
    const auto found = std::find_if(occurrences.begin(), occurrences.end(), [&](const assembly::Occurrence& o) { return o.path == path; });
    if (found == occurrences.end()) {
      throw std::invalid_argument("there is no such component to make the work part: it is missing, suppressed, or its part is not loaded");
    }
    if (parts.find(found->part) != nullptr && !documents_.contains(parts.idOf(found->part))) {
      throw std::invalid_argument("a deformed component cannot be the work part: what it shows is a copy of its part; open the part itself to change it");
    }
    workParts_[id] = path;
    found->document->exact();
    return Json{{"workPart", workPartJson(id)}};
  }
  if (method == "component.create") {
    Json given = params;
    if (given.contains("referenceSet")) {
      given["referenceSet"] = assembly::referenceSetFor(given["referenceSet"], nullptr, Json());
    }
    return createComponent(id, given);
  }
  if (method == "assembly.mirror") {
    return mirrorAssembly(id, params);
  }
  if (method == "assembly.mirrorSetup") {
    return mirrorSetup(id, params);
  }
  if (method == "assembly.pick") {
    const std::string type = params.at("type").get<std::string>();
    const Json reference = assembly::persistentReference(next, target, parts, {{"type", type}, {"assemblyId", params.at("id")}});
    const auto path = reference["occurrence"].get<std::vector<std::uint32_t>>();
    const std::size_t kind = type == "face" ? 0 : type == "edge" ? 1 : 2;
    for (const assembly::Occurrence& occurrence : assembly::walk(next, target, parts)) {
      if (occurrence.path == path) {
        return Json{{"occurrence", path},
                    {"ref", reference.at("ref")},
                    {"doc", parts.idOf(occurrence.part)},
                    {"id", params["id"].get<std::uint32_t>() - occurrence.base[kind]}};
      }
    }
    throw std::invalid_argument("unknown entity of the assembly");
  }
  if (method == "assembly.reference") {
    return Json{{"reference", assembly::persistentReference(next, target, parts, params.at("reference"))}};
  }
  if (method == "assembly.interferenceBody") {
    // The solids are in the coordinates of the displayed assembly: a component made the work part would take them misplaced.
    if (workContext(id)) {
      throw std::invalid_argument("an interference body is made in the displayed assembly: make it the work part again");
    }
    const auto kept = interference_.find(id);
    if (kept == interference_.end() || kept->second.empty()) {
      throw std::invalid_argument("no solid in common is kept: perform the analysis again");
    }
    // Written out before any feature is added: a change of the assembly drops the solids kept.
    std::vector<std::string> contents;
    if (params.contains("bodies")) {
      if (!params["bodies"].is_array() || params["bodies"].empty()) {
        throw std::invalid_argument("the solids in common to make bodies of are a list of their numbers, not empty");
      }
      for (const Json& index : params["bodies"]) {
        const auto k = index.get<std::size_t>();
        if (k >= kept->second.size()) {
          throw std::invalid_argument("no solid in common " + std::to_string(k) + ": the analysis kept " + std::to_string(kept->second.size()));
        }
        contents.push_back(kept->second[k].solid.toStep(target.units()));
      }
    } else {
      for (const model::Body& body : kept->second) {
        contents.push_back(body.solid.toStep(target.units()));
      }
    }
    // Several bodies are one step of undo, as a single one.
    const std::size_t steps = call("doc.steps", {{"doc", id}}).at("steps").get<std::size_t>();
    Json features = Json::array();
    for (const std::string& content : contents) {
      const Json added = call("feature.add", {{"doc", id}, {"type", "importedBody"}, {"params", {{"format", "step"}, {"content", content}}}});
      if (added.contains("error")) {
        throw std::runtime_error("the interference body could not be made: " + added["error"].dump());
      }
      features.push_back(added.at("id"));
    }
    document(id).joinSteps(steps);
    return Json{{"features", std::move(features)}};
  }
  if (method == "assembly.interference" || method == "assembly.clearance") {
    std::vector<model::Body> bodies;
    Json result = assembly::clearance(target, parts, params, method == "assembly.interference", bodies);
    result["keptBodies"] = bodies.size();
    interference_[id] = std::move(bodies);
    return result;
  }
  if (method == "assembly.drag") {
    const auto component = params.at("component").get<std::uint32_t>();
    assembly::componentIn(next, component);
    for (const Json& from : params.value("from", Json::array())) {
      assembly::componentIn(next, from.at("id").get<std::uint32_t>())["transform"] =
          assembly::placementToJson(assembly::placementFrom(from.at("transform")));
    }
    if (!fixedIn(next, component)) {
      assembly::componentIn(next, component)["transform"] = assembly::placementToJson(assembly::placementFrom(params.at("transform")));
    }
    Json status = solvePlaced(next, target, parts, {component}, solveDeadline(0.25));
    Json result = {{"components", placedList(next)}, {"solved", status["solved"]}, {"timedOut", status["timedOut"]}};
    if (params.value("status", false)) {
      assembly::SolveRequest request;
      request.deadline = solveDeadline();
      result["status"] = assembly::solve(next, target, parts, request);
    }
    return result;
  }

  const auto placeablePart = [&](const Json& source, std::vector<std::uint32_t>& created) -> std::uint32_t {
    const std::uint32_t partId = partFor(source, created);
    const model::Document& part = documents_.at(partId);
    if (partId == id) {
      throw std::invalid_argument("a part cannot be a component of itself");
    }
    if (assembly::reaches(part, target.identity(), parts)) {
      throw std::invalid_argument(labelOf(part, partId) + " cannot be a component of " + labelOf(target, id) + ": it holds " +
                                  labelOf(target, id) + " itself, directly or through its own components");
    }
    return partId;
  };
  const auto addComponent = [&](const Json& entry, std::vector<std::uint32_t>& created) -> Json {
    const std::uint32_t partId = placeablePart(entry.at("part"), created);
    const model::Document& part = documents_.at(partId);
    const auto component = next["nextComponent"].get<std::uint32_t>();
    next["nextComponent"] = component + 1;
    next["components"].push_back(
        {{"id", component},
         {"part", part.identity()},
         {"partName", part.name()},
         {"name", entry.contains("name") ? entry["name"].get<std::string>() : part.name()},
         {"transform", assembly::placementToJson(entry.contains("transform") ? assembly::placementFrom(entry["transform"]) : assembly::Placement{})},
         {"referenceSet", entry.contains("referenceSet") ? assembly::referenceSetFor(entry["referenceSet"], &part, Json()) : Json("model")},
         {"suppressed", false},
         {"visible", true}});
    if (Json criteria = familyCriteria(entry.value("criteria", Json()), part); !criteria.empty()) {
      next["components"].back()["criteria"] = std::move(criteria);
    }
    return Json{{"id", component}, {"doc", partId}, {"part", part.identity()}};
  };
  const auto forgetCreated = [&](const std::vector<std::uint32_t>& created) {
    for (const std::uint32_t made : created) {
      documents_.erase(made);
      revisions_.erase(made);
      views_.erase(made);
      status_.erase(made);
    }
  };

  // Every component of the list is one step of undo.
  if (method == "component.addMany") {
    const Json& entries = params.at("components");
    if (!entries.is_array() || entries.empty()) {
      throw std::invalid_argument("components must list at least one part to place");
    }
    std::vector<std::uint32_t> created;
    try {
      Json added = Json::array();
      for (const Json& entry : entries) {
        added.push_back(addComponent(entry, created));
      }
      commit();
      return Json{{"components", std::move(added)}};
    } catch (...) {
      forgetCreated(created);
      throw;
    }
  }

  if (method == "component.add" || method == "component.replace") {
    const bool adding = method == "component.add";
    std::vector<std::uint32_t> created;
    try {
      Json result;
      if (adding) {
        result = addComponent(params, created);
      } else {
        const std::uint32_t partId = placeablePart(params.at("part"), created);
        const model::Document& part = documents_.at(partId);
        result = {{"doc", partId}, {"part", part.identity()}};
        std::set<std::uint32_t> chosen = replacedComponents(next, params);
        // A component that shows the part already is left as it is: replacing it would change nothing but its constraints.
        std::erase_if(chosen, [&](std::uint32_t one) { return assembly::componentIn(next, one).at("part") == part.identity(); });
        if (chosen.empty()) {
          throw std::invalid_argument(labelOf(part, partId) + " is the part the components show already: choose another part");
        }
        std::set<std::uint32_t> lostBefore;
        const Json statesBefore = statusNow().value("constraints", Json::object());
        for (const auto& [constraint, state] : statesBefore.items()) {
          if (state.value("status", "") == "lost") {
            lostBefore.insert(static_cast<std::uint32_t>(std::stoul(constraint)));
          }
        }
        Json replaced = Json::array();
        std::map<std::string, std::string> renamed;
        for (Json& component : next["components"]) {
          if (!chosen.contains(component["id"].get<std::uint32_t>())) {
            continue;
          }
          renamed[component.at("part").get<std::string>()] = part.identity();
          // A component that was called after its part is called after the new one.
          if (params.contains("name")) {
            component["name"] = params["name"];
          } else if (component.value("name", "") == component.value("partName", "")) {
            component["name"] = part.name();
          }
          // A named set is an id among the sets of the old part: Maintain finds the set of the same name in the new one.
          const Json shown = assembly::referenceSetAcross(parts.find(component.at("part").get<std::string>()), &part,
                                                          component.value("referenceSet", Json("model")));
          const bool maintain = !params.contains("referenceSet") || params["referenceSet"] == "maintain";
          component["referenceSet"] = maintain ? shown : assembly::referenceSetFor(params["referenceSet"], &part, shown);
          component["part"] = part.identity();
          component["partName"] = part.name();
          // Criteria hold for the member they chose: a replacement keeps those given with it only.
          if (Json criteria = familyCriteria(params.value("criteria", Json()), part); !criteria.empty()) {
            component["criteria"] = std::move(criteria);
          } else {
            component.erase("criteria");
          }
          replaced.push_back(component["id"]);
        }
        result["replaced"] = std::move(replaced);
        followMirrorHands(next, renamed, false);
        // Without Maintain Relationships the constraints of the replaced components go, as a removal takes them.
        Json removed = Json::array();
        if (!params.value("maintainRelationships", true)) {
          Json kept = Json::array();
          for (Json& constraint : next["constraints"]) {
            if (std::any_of(objectKeys.begin(), objectKeys.end(), [&](const char* key) { return chosen.contains(firstOf(constraint, key)); })) {
              removed.push_back(constraint["id"]);
            } else {
              kept.push_back(std::move(constraint));
            }
          }
          next["constraints"] = std::move(kept);
        }
        result["removed"] = std::move(removed);
        assembly::dropOverrides(next, chosen);
        const std::size_t since = target.steps();
        commit();
        retarget(chosen, since);
        // A work part inside a replaced component that the new part does not hold goes back to the assembly in this step.
        if (const auto work = workParts_.find(id); work != workParts_.end() && work->second.size() > 1 && chosen.contains(work->second.front())) {
          const auto occurrences = assembly::walk(target.assembly(), target, parts);
          if (std::none_of(occurrences.begin(), occurrences.end(), [&](const assembly::Occurrence& o) { return o.path == work->second; })) {
            replacedWork_[id][target.steps()] = work->second;
            workParts_.erase(work);
          }
        }
        // Constraints stay on the geometry of the same name; those the replacement left with nothing say so.
        std::set<std::uint32_t> lost;
        const Json states = statusNow().value("constraints", Json::object());
        for (const auto& [constraint, state] : states.items()) {
          const auto constraintId = static_cast<std::uint32_t>(std::stoul(constraint));
          if (state.value("status", "") == "lost" && !lostBefore.contains(constraintId)) {
            lost.insert(constraintId);
          }
        }
        result["lost"] = lost;
        return result;
      }
      commit();
      return result;
    } catch (...) {
      forgetCreated(created);
      throw;
    }
  }
  // Takes components away with their constraints, the patterns that repeat them and what repeats those in turn. An
  // instance of a pattern or a copy of a mirror goes only with what places it.
  const auto removeComponents = [&](const std::set<std::uint32_t>& chosen) {
    std::set<std::uint32_t> heads;
    for (const std::uint32_t component : chosen) {
      if (!assembly::patterned(assembly::componentIn(next, component))) {
        heads.insert(component);
      }
    }
    Json trial = next;
    const std::set<std::uint32_t> gone = assembly::removePatterns(trial, heads, {}, false).components;
    for (const std::uint32_t component : chosen) {
      if (!gone.contains(component)) {
        throw std::runtime_error(assembly::copyRefusal(next, assembly::componentIn(next, component), "delete the mirror, or remove its original",
                                                       "remove the pattern, or change its count"));
      }
    }
    next = std::move(trial);
    Json removed = Json::array();
    Json kept = Json::array();
    for (Json& constraint : next["constraints"]) {
      if (std::any_of(objectKeys.begin(), objectKeys.end(), [&](const char* key) { return gone.contains(firstOf(constraint, key)); })) {
        removed.push_back(constraint["id"]);
      } else {
        kept.push_back(std::move(constraint));
      }
    }
    next["constraints"] = std::move(kept);
    return std::pair{std::move(removed), gone};
  };
  if ((method == "component.copy" || method == "component.cut" || method == "component.paste") &&
      (target.drawing().is_object() || (context_ && document(context_->assembly).drawing().is_object()))) {
    throw std::invalid_argument("a drawing takes its components by Add Component and Base View, not by Cut, Copy and Paste");
  }
  // What Copy and Cut put on the clipboard: the components as they stand, every constraint that refers to one, and the
  // part of each other component those constraints refer to, so that a paste does not take another component of the same id for it.
  const auto clipboardOf = [&]() {
    const Json& list = params.at("components");
    if (!list.is_array() || list.empty()) {
      throw std::invalid_argument("components must list at least one component to copy");
    }
    std::set<std::uint32_t> chosen;
    for (const Json& one : list) {
      chosen.insert(one.get<std::uint32_t>());
    }
    const std::set<std::uint32_t> copied = chosen;
    Json clipboard = {{"assembly", target.identity()},  {"components", Json::array()},           {"constraints", Json::array()},
                      {"neighbours", Json::object()},    {"occurrenceVisibility", Json::array()}};
    std::map<std::uint32_t, std::string> partOf;
    for (const Json& component : next.at("components")) {
      const auto componentId = component.at("id").get<std::uint32_t>();
      partOf[componentId] = component.value("part", "");
      if (!chosen.erase(componentId)) {
        continue;
      }
      // What places it (a pattern, a mirror, an arrangement of its own) stays behind: the copy is a component where it stands.
      Json entry = {{"source", componentId}};
      for (const char* key : {"part", "partName", "name", "transform", "referenceSet", "suppressed", "visible", "color", "translucency", "font", "width", "visualMaterial", "faceDisplay", "referenceOnly", "nonSectioned", "arrangement", "deform", "criteria", "attributes"}) {
        if (component.contains(key)) {
          entry[key] = component[key];
        }
      }
      clipboard["components"].push_back(std::move(entry));
    }
    if (!chosen.empty()) {
      throw std::invalid_argument("there is no component " + std::to_string(*chosen.begin()) + " in " + labelOf(target, id));
    }
    for (const Json& constraint : next.at("constraints")) {
      if (std::none_of(objectKeys.begin(), objectKeys.end(), [&](const char* key) { return copied.contains(firstOf(constraint, key)); })) {
        continue;
      }
      clipboard["constraints"].push_back(constraint);
      for (const char* key : objectKeys) {
        const std::uint32_t other = firstOf(constraint, key);
        if (other != 0 && !copied.contains(other)) {
          clipboard["neighbours"][std::to_string(other)] = partOf[other];
        }
      }
    }
    for (const Json& entry : next.value("occurrenceVisibility", Json::array())) {
      const Json path = entry.value("path", Json::array());
      if (path.is_array() && !path.empty() && path[0].is_number_unsigned() && copied.contains(path[0].get<std::uint32_t>())) {
        clipboard["occurrenceVisibility"].push_back(entry);
      }
    }
    return clipboard;
  };
  if (method == "component.copy") {
    return Json{{"clipboard", clipboardOf()}};
  }
  if (method == "component.cut") {
    Json clipboard = clipboardOf();
    std::set<std::uint32_t> chosen;
    for (const Json& component : clipboard["components"]) {
      chosen.insert(component["source"].get<std::uint32_t>());
    }
    auto [removed, gone] = removeComponents(chosen);
    commit();
    return Json{{"clipboard", std::move(clipboard)}, {"constraints", std::move(removed)}, {"components", gone}};
  }
  if (method == "component.paste") {
    const Json& clipboard = params.at("clipboard");
    const std::string unreadable = "the clipboard holds no components to paste";
    if (!clipboard.is_object() || !clipboard.contains("components") || !clipboard["components"].is_array() || clipboard["components"].empty()) {
      throw std::invalid_argument(unreadable);
    }
    std::array<double, 3> offset{0.0, 0.0, 0.0};
    if (params.contains("offset")) {
      offset = params["offset"].get<std::array<double, 3>>();
    }
    // A constraint to a component that was not copied, or to the assembly's own geometry, holds only in the assembly it was made in.
    const bool sameAssembly = clipboard.value("assembly", "") == target.identity();
    std::map<std::uint32_t, std::uint32_t> made;
    Json pasted = Json::array();
    std::vector<std::uint32_t> created;
    std::set<std::uint32_t> placeable;
    const auto firstComponent = next["nextComponent"].get<std::uint32_t>();
    const auto firstConstraint = next["nextConstraint"].get<std::uint32_t>();
    for (const Json& source : clipboard["components"]) {
      if (!source.is_object() || !source.contains("source") || !source["source"].is_number_unsigned() || !source.contains("part") ||
          !source["part"].is_string()) {
        throw std::invalid_argument(unreadable);
      }
      const std::string identity = source["part"].get<std::string>();
      const std::uint32_t partDoc = parts.idOf(identity);
      if (partDoc == 0) {
        throw std::invalid_argument("the part " + source.value("partName", identity) + " of a copied component is not open: open it to paste");
      }
      if (placeable.insert(partDoc).second) {
        placeablePart(Json(partDoc), created);
      }
      const model::Document& part = documents_.at(partDoc);
      const auto component = next["nextComponent"].get<std::uint32_t>();
      next["nextComponent"] = component + 1;
      kernel::Placement placement = assembly::placementFrom(source.value("transform", Json::object()));
      for (std::size_t axis = 0; axis < 3; ++axis) {
        placement.origin[axis] += offset[axis];
      }
      Json added = {{"id", component},
                    {"part", identity},
                    {"partName", part.name()},
                    {"name", source.value("name", part.name())},
                    {"transform", assembly::placementToJson(placement)},
                    {"referenceSet", assembly::referenceSetAcross(&part, &part, source.value("referenceSet", Json("model")))},
                    {"suppressed", source.value("suppressed", false)},
                    {"visible", source.value("visible", true)}};
      for (const char* key : {"color", "translucency", "font", "width", "visualMaterial", "faceDisplay", "referenceOnly", "nonSectioned", "arrangement", "deform", "criteria", "attributes"}) {
        if (source.contains(key)) {
          added[key] = source[key];
        }
      }
      next["components"].push_back(std::move(added));
      made[source["source"].get<std::uint32_t>()] = component;
      pasted.push_back({{"source", source["source"]}, {"id", component}});
    }
    std::map<std::uint32_t, std::string> present;
    for (const Json& each : next["components"]) {
      present[each.at("id").get<std::uint32_t>()] = each.value("part", "");
    }
    const Json neighbours = clipboard.value("neighbours", Json::object());
    // A component that was not copied is the same one while a component of its part has its id: an id freed by Undo is given again.
    const auto stillThere = [&](std::uint32_t component) {
      const auto found = present.find(component);
      return found != present.end() && neighbours.is_object() && found->second == neighbours.value(std::to_string(component), "");
    };
    // Copied constraints were made, their references and their sense settled, where they came from: they are carried over as they
    // are, so that a Bond keeps its relative place and a large paste does not prepare each again.
    Json constraints = Json::array();
    Json dropped = Json::array();
    for (const Json& source : clipboard.value("constraints", Json::array())) {
      if (!source.is_object() || !source.contains("type")) {
        throw std::invalid_argument(unreadable);
      }
      Json constraint = source;
      bool keep = true;
      for (const char* key : objectKeys) {
        if (!constraint.contains(key) || !constraint[key].is_object()) {
          continue;
        }
        if (!constraint[key].contains("occurrence")) {
          keep = keep && (sameAssembly || constraint[key].contains("direction") || constraint[key].contains("point"));
          continue;
        }
        Json& path = constraint[key]["occurrence"];
        const std::uint32_t first = path.is_array() && !path.empty() && path[0].is_number_unsigned() ? path[0].get<std::uint32_t>() : 0;
        if (made.contains(first)) {
          path[0] = made[first];
        } else if (!sameAssembly || (first != 0 && !stillThere(first))) {
          keep = false;
        }
      }
      if (keep && constraint.contains("value") && constraint["value"].is_string()) {
        // An expression of the assembly it came from may name nothing here.
        try {
          target.evaluate(constraint["value"].get<std::string>());
        } catch (const std::exception&) {
          keep = false;
        }
      }
      if (!keep) {
        dropped.push_back(source.value("id", Json()));
        continue;
      }
      const auto constraintId = next["nextConstraint"].get<std::uint32_t>();
      constraint.erase("arrangements");
      constraint.erase("arrangementSpecific");
      constraint["id"] = constraintId;
      constraint["suppressed"] = source.value("suppressed", false);
      next["nextConstraint"] = constraintId + 1;
      next["constraints"].push_back(std::move(constraint));
      constraints.push_back({{"source", source.value("id", Json())}, {"id", constraintId}});
    }
    Json hidden = Json::array();
    for (const Json& entry : clipboard.value("occurrenceVisibility", Json::array())) {
      if (!entry.is_object() || !entry.contains("path") || !entry["path"].is_array() || entry["path"].empty() || !entry["path"][0].is_number_unsigned()) {
        throw std::invalid_argument(unreadable);
      }
      const auto first = entry["path"][0].get<std::uint32_t>();
      if (made.contains(first)) {
        Json kept = entry;
        kept["path"][0] = made[first];
        hidden.push_back(std::move(kept));
      }
    }
    // What the clipboard brought is checked as a file would be, alone: the assembly it joins was checked when it was read, and
    // its own counters, written in memory, are not always of the type a file gives them.
    Json brought = {{"components", Json::array()}, {"constraints", Json::array()}, {"nextComponent", next["nextComponent"]}, {"nextConstraint", next["nextConstraint"]}};
    for (const Json& component : next["components"]) {
      if (component.at("id").get<std::uint32_t>() >= firstComponent) {
        brought["components"].push_back(component);
      }
    }
    for (const Json& constraint : next["constraints"]) {
      if (constraint.at("id").get<std::uint32_t>() >= firstConstraint) {
        brought["constraints"].push_back(constraint);
      }
    }
    if (!hidden.empty()) {
      brought["occurrenceVisibility"] = hidden;
    }
    assembly::check(brought);
    if (!context_) {
      for (Json& entry : hidden) {
        next["occurrenceVisibility"].push_back(std::move(entry));
      }
    }
    if (!constraints.empty()) {
      // The copies come to what they are constrained to; the components already there stay where they are.
      std::set<std::uint32_t> moving;
      for (const auto& [from, to] : made) {
        moving.insert(to);
      }
      assembly::SolveRequest request;
      request.analyse = false;
      request.classify = false;
      request.deadline = solveDeadline();
      request.only = moving;
      assembly::solve(next, target, parts, request);
    }
    commit();
    if (context_) {
      // Overrides are read from the displayed assembly only (decision 144): those under the copies go there, below the work part,
      // without a step of undo of their own. Those left under the work part by a paste undone since would land on a component given
      // the same id again, and go.
      model::Document& displayed = document(context_->assembly);
      Json above = displayed.assembly();
      const std::vector<std::uint32_t>& work = context_->path;
      Json overrides = Json::array();
      bool changed = !hidden.empty();
      for (const Json& entry : above.value("occurrenceVisibility", Json::array())) {
        const auto path = entry.at("path").get<std::vector<std::uint32_t>>();
        if (path.size() > work.size() && std::equal(work.begin(), work.end(), path.begin()) && !present.contains(path[work.size()])) {
          changed = true;
          continue;
        }
        overrides.push_back(entry);
      }
      for (Json& entry : hidden) {
        std::vector<std::uint32_t> path = work;
        for (const Json& step : entry["path"]) {
          path.push_back(step.get<std::uint32_t>());
        }
        overrides.push_back({{"path", path}, {"visible", entry["visible"]}});
      }
      if (changed) {
        if (overrides.empty()) {
          above.erase("occurrenceVisibility");
        } else {
          above["occurrenceVisibility"] = std::move(overrides);
        }
        displayed.settleAssembly(std::move(above));
        touched(context_->assembly);
      }
    }
    return Json{{"components", std::move(pasted)}, {"constraints", std::move(constraints)}, {"dropped", std::move(dropped)}};
  }
  if (method == "component.remove") {
    auto [removed, gone] = removeComponents({params.at("component").get<std::uint32_t>()});
    commit();
    return Json{{"constraints", std::move(removed)}};
  }
  if (method == "component.makeUnique") {
    // Components that show the same part share the one copy made for them; the instances of a pattern follow their seed.
    const std::set<std::uint32_t> chosen = replacedComponents(next, params, "make unique");
    std::vector<std::string> order;
    for (const std::uint32_t one : chosen) {
      const Json& component = assembly::componentIn(next, one);
      const std::string shown = component.at("part").get<std::string>();
      if (parts.find(shown) == nullptr) {
        throw std::runtime_error("the part of " + assembly::componentLabel(component) + " is not loaded: it cannot be copied");
      }
      if (std::find(order.begin(), order.end(), shown) == order.end()) {
        order.push_back(shown);
      }
    }
    std::vector<std::string> names;
    const auto taken = [&](const std::string& name) {
      return std::find(names.begin(), names.end(), name) != names.end() ||
             std::any_of(documents_.begin(), documents_.end(), [&](const auto& entry) { return entry.second.name() == name; });
    };
    if (params.contains("name") && order.size() > 1) {
      throw std::invalid_argument("name names one part: give names, by part, when several parts are copied");
    }
    for (const std::string& shown : order) {
      const model::Document& source = *parts.find(shown);
      std::string name;
      if (params.contains("names") && params["names"].contains(shown)) {
        name = params["names"][shown].get<std::string>();
      } else if (params.contains("name") && order.size() == 1) {
        name = params["name"].get<std::string>();
      } else {
        for (int n = 2; name.empty() || taken(name); ++n) {
          name = source.name() + " " + std::to_string(n);
        }
      }
      if (name.empty() || taken(name)) {
        throw std::invalid_argument(name.empty() ? "a new part needs a name" : "a part called " + name + " is open already: choose another name");
      }
      names.push_back(name);
    }
    Json made = Json::array();
    std::vector<std::uint32_t> created;
    try {
      for (std::size_t n = 0; n < order.size(); ++n) {
        model::Document copy = model::Document::load(parts.find(order[n])->save());
        // A copy of a member is an ordinary part: no table makes it again, and its edits are its own.
        copy.setMember(Json());
        copy.setIdentity(model::Document::freshIdentity());
        copy.setName(names[n], false);
        const std::string identity = copy.identity();
        const std::uint32_t doc = adopt(std::move(copy));
        created.push_back(doc);
        Json components = Json::array();
        for (Json& component : next["components"]) {
          if (!chosen.contains(component["id"].get<std::uint32_t>()) || component.at("part") != order[n]) {
            continue;
          }
          if (component.value("name", "") == component.value("partName", "")) {
            component["name"] = names[n];
          }
          component["part"] = identity;
          component["partName"] = names[n];
          component.erase("criteria");
          components.push_back(component["id"]);
        }
        made.push_back({{"doc", doc}, {"part", identity}, {"name", names[n]}, {"components", std::move(components)}});
        followMirrorHands(next, {{order[n], identity}}, true);
      }
      const std::size_t since = target.steps();
      commit();
      retarget(chosen, since);
    } catch (...) {
      forgetCreated(created);
      throw;
    }
    return Json{{"doc", made[0]["doc"]}, {"part", made[0]["part"]}, {"parts", std::move(made)}};
  }
  if (method == "component.update" && params.contains("occurrences")) {
    for (const auto& [key, value] : params.items()) {
      if (key != "doc" && key != "occurrences") {
        throw std::invalid_argument("component.update of occurrences takes only their paths, visible, hidden bodies and the display override, not " + key);
      }
    }
    const Json& entries = params["occurrences"];
    if (!entries.is_array() || entries.empty()) {
      throw std::invalid_argument("occurrences: give at least one {path, visible} or {path, color, translucency, font, width}");
    }
    using Path = std::vector<std::uint32_t>;
    std::map<Path, bool> held;
    for (const Json& entry : next.value("occurrenceVisibility", Json::array())) {
      held[entry.at("path").get<Path>()] = entry.at("visible").get<bool>();
    }
    std::map<Path, Json> displays;
    for (const Json& entry : next.value("occurrenceDisplay", Json::array())) {
      Json display = entry;
      display.erase("path");
      displays[entry.at("path").get<Path>()] = std::move(display);
    }
    // The bodies of a part hidden in one occurrence, by name, at any depth: kept in this assembly, the part untouched.
    std::map<Path, std::set<std::string>> bodies;
    for (const Json& entry : next.value("occurrenceBodies", Json::array())) {
      bodies[entry.at("path").get<Path>()] = entry.at("hidden").get<std::set<std::string>>();
    }
    const Json components = next.value("components", Json::array());
    const auto heldBefore = held;
    const auto displaysBefore = displays;
    const auto bodiesBefore = bodies;
    for (const Json& entry : entries) {
      const Json given = entry.is_object() ? entry.value("path", Json()) : Json();
      if (!given.is_array() || given.empty() ||
          !std::all_of(given.begin(), given.end(), [](const Json& id) { return id.is_number_unsigned() && id.get<std::uint64_t>() <= UINT32_MAX; })) {
        throw std::invalid_argument("occurrences: each has a path of component ids from the assembly down");
      }
      const bool display = assembly::changesDisplayOverride(entry);
      const bool faces = entry.contains("faces");
      if (faces && !display) {
        throw std::invalid_argument("occurrences: faces take a color or a translucency");
      }
      for (const auto& item : entry.items()) {
        if (item.key() != "path" && item.key() != "visible" && item.key() != "hiddenBodies" && item.key() != "faces" && !assembly::displayOverrideKey(item.key())) {
          throw std::invalid_argument("occurrences: each takes a path, visible, hidden bodies and the display override, not " + item.key());
        }
      }
      const bool hides = entry.contains("hiddenBodies");
      if (hides && (!entry["hiddenBodies"].is_array() ||
                    !std::all_of(entry["hiddenBodies"].begin(), entry["hiddenBodies"].end(), [](const Json& name) { return name.is_string(); }))) {
        throw std::invalid_argument("occurrences: hiddenBodies lists the names of bodies");
      }
      if (entry.contains("visible") ? !entry["visible"].is_boolean() : !display && !hides) {
        throw std::invalid_argument("occurrences: each says visible, true or false, sets hidden bodies or a display override");
      }
      const auto path = given.get<Path>();
      if (hides) {
        auto names = entry["hiddenBodies"].get<std::set<std::string>>();
        if (names.empty()) {
          bodies.erase(path);
        } else {
          bodies[path] = std::move(names);
        }
      }
      if (path.size() == 1) {
        Json& own = assembly::componentIn(next, path[0]);
        if (entry.contains("visible")) {
          own["visible"] = entry["visible"].get<bool>();
        }
        if (display) {
          if (assembly::patterned(own)) {
            throw std::invalid_argument(assembly::copyRefusal(next, own, "its display follows its original", "its display follows its seed"));
          }
          if (faces) {
            assembly::applyFaceDisplay(own, entry);
          } else {
            assembly::applyDisplayOverride(own, entry);
          }
        }
        continue;
      }
      // The component the path ends on, in the part of its parent: it says whether it is shown when nothing overrides it.
      const Json* level = &next;
      for (std::size_t index = 0;; ++index) {
        const Json* found = nullptr;
        for (const Json& each : (*level)["components"]) {
          if (each.at("id").get<std::uint32_t>() == path[index]) {
            found = &each;
            break;
          }
        }
        if (found == nullptr) {
          throw std::invalid_argument("unknown component " + std::to_string(path[index]));
        }
        if (index + 1 == path.size()) {
          if (entry.contains("visible")) {
            const bool visible = entry["visible"].get<bool>();
            held.erase(path);
            if (found->value("visible", true) != visible) {
              held[path] = visible;
            }
          }
          if (display) {
            // Kept in the displayed assembly, the subassembly and the part untouched; a default value is no override.
            Json override = displays.contains(path) ? displays[path] : Json::object();
            if (faces) {
              assembly::applyFaceDisplay(override, entry);
            } else {
              assembly::applyDisplayOverride(override, entry);
            }
            if (override.empty()) {
              displays.erase(path);
            } else {
              displays[path] = std::move(override);
            }
          }
          break;
        }
        const model::Document* part = parts.find(found->at("part").get<std::string>());
        if (part == nullptr) {
          throw std::invalid_argument(assembly::componentLabel(*found) + " is not loaded: what lies under it cannot be changed");
        }
        level = &part->assembly();
      }
    }
    if (next.value("components", Json::array()) == components && held == heldBefore && displays == displaysBefore && bodies == bodiesBefore) {
      return Json::object();
    }
    Json hiddenBodies = Json::array();
    for (const auto& [path, names] : bodies) {
      hiddenBodies.push_back({{"path", path}, {"hidden", names}});
    }
    if (hiddenBodies.empty()) {
      next.erase("occurrenceBodies");
    } else {
      next["occurrenceBodies"] = std::move(hiddenBodies);
    }
    Json overrides = Json::array();
    for (const auto& [path, visible] : held) {
      overrides.push_back({{"path", path}, {"visible", visible}});
    }
    if (overrides.empty()) {
      next.erase("occurrenceVisibility");
    } else {
      next["occurrenceVisibility"] = std::move(overrides);
    }
    Json shown = Json::array();
    for (const auto& [path, display] : displays) {
      Json entry = display;
      entry["path"] = path;
      shown.push_back(std::move(entry));
    }
    if (shown.empty()) {
      next.erase("occurrenceDisplay");
    } else {
      next["occurrenceDisplay"] = std::move(shown);
    }
    commit();
    return Json::object();
  }
  if (method == "component.update" && params.contains("components")) {
    const auto ids = params["components"].get<std::vector<std::uint32_t>>();
    if (ids.empty()) {
      throw std::invalid_argument("components: give at least one component");
    }
    for (const auto& [key, value] : params.items()) {
      if (key != "doc" && key != "components" && key != "suppressed" && key != "visible" && !assembly::displayOverrideKey(key)) {
        throw std::invalid_argument("component.update of several components takes only suppressed, visible and the display override, not " + key);
      }
    }
    for (const std::uint32_t id : ids) {
      Json& component = assembly::componentIn(next, id);
      for (const char* key : {"suppressed", "visible"}) {
        if (params.contains(key)) {
          component[key] = params[key].get<bool>();
        }
      }
    }
    if (assembly::changesDisplayOverride(params)) {
      for (const std::uint32_t id : ids) {
        const Json& component = assembly::componentIn(next, id);
        if (assembly::patterned(component)) {
          throw std::invalid_argument(assembly::copyRefusal(next, component, "its display follows its original", "its display follows its seed"));
        }
      }
      for (const std::uint32_t id : ids) {
        assembly::applyDisplayOverride(assembly::componentIn(next, id), params);
      }
    }
    commit();
    return Json::object();
  }
  if (method == "component.update" || method == "component.rename") {
    Json& component = assembly::componentIn(next, params.at("component").get<std::uint32_t>());
    if (params.contains("name")) {
      component["name"] = params["name"].get<std::string>();
    }
    if (assembly::patterned(component) && (assembly::changesDisplayOverride(params) || params.contains("faceDisplay") || params.contains("referenceOnly"))) {
      throw std::invalid_argument(assembly::copyRefusal(next, component, "its display and Reference Only follow its original",
                                                        "its display and Reference Only follow its seed"));
    }
    assembly::applyDisplayOverride(component, params);
    if (params.contains("faceDisplay")) {
      if (!params["faceDisplay"].is_null()) {
        throw std::invalid_argument("faceDisplay: give null to take the colours of its faces away; faces are coloured by occurrences");
      }
      component.erase("faceDisplay");
    }
    if (params.contains("referenceOnly")) {
      if (!params["referenceOnly"].is_boolean()) {
        throw std::invalid_argument("referenceOnly: give true or false");
      }
      // Absent means false, so that files of components never flagged stay as they were written.
      if (params["referenceOnly"].get<bool>()) {
        component["referenceOnly"] = true;
      } else {
        component.erase("referenceOnly");
      }
    }
    if (params.contains("attributes")) {
      if (Json attributes = model::checkedUserAttributes(params["attributes"]); attributes.empty()) {
        component.erase("attributes");
      } else {
        component["attributes"] = std::move(attributes);
      }
    }
    // Drawn whole in the section views of a drawing that do not say otherwise. Absent means false.
    if (params.contains("nonSectioned")) {
      if (!params["nonSectioned"].is_boolean()) {
        throw std::invalid_argument("nonSectioned: give true or false");
      }
      if (params["nonSectioned"].get<bool>()) {
        component["nonSectioned"] = true;
      } else {
        component.erase("nonSectioned");
      }
    }
    const model::Document* part = parts.find(component.at("part").get<std::string>());
    if (params.contains("deform")) {
      if (Json stored = assembly::deformationFor(params["deform"], part, target); stored.is_null()) {
        component.erase("deform");
      } else {
        component["deform"] = std::move(stored);
      }
    }
    if (params.contains("referenceSet")) {
      component["referenceSet"] = assembly::referenceSetFor(params["referenceSet"], part, component.value("referenceSet", Json("model")));
    }
    if (params.contains("criteria")) {
      if (part == nullptr) {
        throw std::invalid_argument("the part of " + assembly::componentLabel(component) + " is not loaded: load it to edit its criteria");
      }
      if (Json criteria = familyCriteria(params["criteria"], *part); !criteria.empty()) {
        component["criteria"] = std::move(criteria);
      } else {
        component.erase("criteria");
      }
    }
    for (const char* key : {"suppressed", "visible"}) {
      if (params.contains(key)) {
        component[key] = params[key].get<bool>();
      }
    }
    if (params.contains("arrangement")) {
      if (params["arrangement"].is_null()) {
        component.erase("arrangement");
      } else {
        const auto chosen = params["arrangement"].get<std::uint32_t>();
        if (part == nullptr || !part->assembly().is_object() || part->assembly().value("components", Json::array()).empty()) {
          throw std::invalid_argument(assembly::componentLabel(component) + " is not a subassembly: it has no arrangement to use");
        }
        if (!assembly::hasArrangement(part->assembly(), chosen)) {
          throw std::invalid_argument("the part of " + assembly::componentLabel(component) + " has no arrangement " + std::to_string(chosen));
        }
        component["arrangement"] = chosen;
      }
    }
    if (params.contains("individuallyPositioned")) {
      assembly::setPerArrangement(component, next, true, params["individuallyPositioned"].get<bool>());
      assembly::ensureArrangements(next);
    }
    commit();
    return Json::object();
  }
  if (method == "component.setTransform" || method == "component.move") {
    std::vector<std::uint32_t> ids;
    if (params.contains("components")) {
      ids = params["components"].get<std::vector<std::uint32_t>>();
    } else {
      ids.push_back(params.at("component").get<std::uint32_t>());
    }
    const bool moving = method == "component.move";
    const int copies = moving ? params.value("copies", 0) : 0;
    if (copies < 0 || copies > 1000) {
      throw std::invalid_argument("the number of copies runs from 1 to 1000");
    }
    if (static_cast<std::size_t>(copies) * ids.size() > 1000) {
      throw std::invalid_argument("copies of the selected components come to " + std::to_string(static_cast<std::size_t>(copies) * ids.size()) + " new components: at most 1000 at a time");
    }
    const std::string collision = moving ? params.value("collision", "none") : "none";
    if (collision != "none" && collision != "highlight" && collision != "stop") {
      throw std::invalid_argument("the collision action is none, highlight or stop");
    }
    // A check answers where the motion would end and what it would run into, and changes nothing: a drag in progress.
    const bool checkOnly = moving && params.value("check", false);
    if (checkOnly && copies > 0) {
      throw std::invalid_argument("a check moves no copy");
    }
    const Json before = next;
    // In a subassembly work part the motion is read in the displayed assembly, where its references and its WCS are, then
    // brought into the work part's coordinates.
    const auto stepOf = [&](double share) {
      if (context_ && context_->doc == id) {
        const model::Document& shown = document(context_->assembly);
        const assembly::Placement& at = context_->placement;
        return assembly::compose(assembly::inverse(at), assembly::compose(assembly::motionStep(shown.assembly(), shown, parts, params.at("motion"), share), at));
      }
      return assembly::motionStep(before, target, parts, params.at("motion"), share);
    };
    const assembly::Placement step = moving ? stepOf(1.0) : assembly::Placement{};
    std::map<std::uint32_t, assembly::Placement> from;
    for (const std::uint32_t component : ids) {
      const Json& entry = assembly::componentIn(next, component);
      // A copy leaves its original where it is: only a component that moves must be free to.
      if (copies == 0 && fixedIn(before, component)) {
        throw std::runtime_error(assembly::componentLabel(entry) + " is fixed: remove or suppress its Fix constraint to move it");
      }
      if (copies == 0 && assembly::patterned(entry)) {
        throw std::runtime_error(assembly::copyRefusal(next, entry, "it goes where the mirror puts it, opposite its original", "it goes where the pattern puts it"));
      }
      from[component] = assembly::placementFrom(entry.at("transform"));
    }
    std::vector<std::uint32_t> placed = ids;
    Json collided;
    Json stoppedAt;
    std::string uncheckedNote;
    if (copies > 0) {
      placed.clear();
      for (const std::uint32_t component : ids) {
        const Json source = assembly::componentIn(next, component);
        assembly::Placement at = from.at(component);
        for (int k = 0; k < copies; ++k) {
          at = assembly::compose(step, at);
          const auto made = next["nextComponent"].get<std::uint32_t>();
          next["nextComponent"] = made + 1;
          Json copy = {{"id", made}, {"transform", assembly::placementToJson(at)}, {"suppressed", false}, {"visible", true}};
          for (const char* key : {"part", "partName", "name", "referenceSet", "color", "translucency", "font", "width", "visualMaterial", "faceDisplay", "referenceOnly", "nonSectioned", "arrangement", "deform", "criteria", "attributes"}) {
            if (source.contains(key)) {
              copy[key] = source[key];
            }
          }
          next["components"].push_back(std::move(copy));
          placed.push_back(made);
        }
      }
    } else {
      // Stop Before Collision samples the path, then halves between the first sample that collides and the one before it
      // (a move ending beyond a thin part would pass through it otherwise), to a share where no new volume is shared.
      const std::set<std::uint32_t> movingSet(ids.begin(), ids.end());
      const auto at = [&](double share) {
        Json trial = before;
        const assembly::Placement part = moving ? stepOf(share) : assembly::Placement{};
        for (const std::uint32_t component : ids) {
          assembly::componentIn(trial, component)["transform"] = assembly::placementToJson(moving ? assembly::compose(part, from.at(component)) : assembly::placementFrom(params.at("transform")));
        }
        return trial;
      };
      double share = 1.0;
      if (collision != "none") {
        // One budget for the whole Apply; a check made while dragging must answer before the next frame of the drag is far off.
        const auto until = std::chrono::steady_clock::now() + std::chrono::seconds(checkOnly ? 2 : 20);
        const std::set<std::uint32_t> already = assembly::collisions(before, target, parts, movingSet, until).hit;
        std::set<std::uint32_t> notChecked;
        const auto fresh = [&](double tried) {
          assembly::Collisions found = assembly::collisions(at(tried), target, parts, movingSet, until);
          std::erase_if(found.hit, [&](std::uint32_t one) { return already.contains(one); });
          found.hit.insert(found.unchecked.begin(), found.unchecked.end());
          notChecked.insert(found.unchecked.begin(), found.unchecked.end());
          return found.hit;
        };
        std::set<std::uint32_t> hit;
        if (collision == "stop") {
          constexpr int samples = 8;
          double low = 0.0;
          double high = 1.0;
          for (int k = 1; k <= samples && hit.empty(); ++k) {
            const double tried = static_cast<double>(k) / samples;
            hit = fresh(tried);
            (hit.empty() ? low : high) = tried;
          }
          if (!hit.empty()) {
            for (int halving = 0; halving < 12; ++halving) {
              const double middle = (low + high) / 2.0;
              (fresh(middle).empty() ? low : high) = middle;
            }
            share = low;
          }
        } else {
          hit = fresh(1.0);
        }
        collided = Json(hit);
        stoppedAt = collision == "stop" && !hit.empty() ? Json(share) : Json();
        if (!notChecked.empty()) {
          uncheckedNote = "a collision with " + std::to_string(notChecked.size()) + " component(s) could not be checked in time and is taken as one";
        }
      }
      Json chosen = at(share);
      if (checkOnly) {
        Json result = Json::array();
        for (const std::uint32_t component : ids) {
          const Json& transform = assembly::componentIn(chosen, component).at("transform");
          result.push_back({{"id", component}, {"transform", transform}, {"matrix", assembly::matrixOf(assembly::placementFrom(transform))}});
        }
        Json answer{{"components", std::move(result)}, {"collisions", collided.is_null() ? Json::array() : collided}};
        if (!stoppedAt.is_null()) {
          answer["stopped"] = stoppedAt;
        }
        return answer;
      }
      for (const std::uint32_t component : ids) {
        assembly::componentIn(next, component)["transform"] = assembly::componentIn(chosen, component).at("transform");
      }
    }
    solvePlaced(next, target, parts, {placed.begin(), placed.end()}, solveDeadline());
    Json result = Json::array();
    for (const std::uint32_t component : placed) {
      const Json& entry = assembly::componentIn(next, component);
      result.push_back({{"id", component}, {"transform", entry.at("transform")},
                        {"matrix", assembly::matrixOf(assembly::placementFrom(entry.at("transform")))}});
    }
    commit();
    Json answer{{"components", std::move(result)}};
    if (copies > 0) {
      answer["copies"] = placed;
    }
    if (!collided.is_null()) {
      answer["collisions"] = std::move(collided);
    }
    if (!uncheckedNote.empty()) {
      answer["collisionNote"] = uncheckedNote;
    }
    if (!stoppedAt.is_null()) {
      answer["stopped"] = std::move(stoppedAt);
    }
    return answer;
  }

  const auto outcome = [&](std::uint32_t constraint) {
    const Json state = statusNow().value("constraints", Json::object()).value(std::to_string(constraint), Json::object());
    return Json{{"id", constraint}, {"status", state.value("status", "solved")}, {"message", state.value("message", "")}};
  };
  if (method == "constraint.add" || method == "constraint.addMany") {
    // Several constraints are one request: any of them refused leaves none, and one undo takes them all.
    std::vector<Json> given;
    if (method == "constraint.add") {
      given.push_back(params);
    } else {
      if (!params.contains("constraints") || !params["constraints"].is_array() || params["constraints"].empty()) {
        throw std::invalid_argument("constraints must list at least one constraint to make");
      }
      for (const Json& entry : params["constraints"]) {
        given.push_back(entry);
      }
    }
    std::vector<std::uint32_t> made;
    for (Json constraint : given) {
      constraint.erase("doc");
      // The values by arrangement are the engine's to keep: given, they would be taken as they are.
      constraint.erase("arrangements");
      const auto constraintId = next["nextConstraint"].get<std::uint32_t>();
      constraint["id"] = constraintId;
      constraint["suppressed"] = false;
      constraint = assembly::prepareConstraint(next, target, parts, std::move(constraint));
      if (constraint.value("arrangementSpecific", false)) {
        assembly::setPerArrangement(constraint, next, false, true);
        assembly::ensureArrangements(next);
      }
      next["nextConstraint"] = constraintId + 1;
      next["constraints"].push_back(constraint);
      solveFavouring(next, target, constraint);
      made.push_back(constraintId);
    }
    commit();
    if (method == "constraint.add") {
      return outcome(made.front());
    }
    Json all = Json::array();
    for (const std::uint32_t id : made) {
      all.push_back(outcome(id));
    }
    return Json{{"constraints", std::move(all)}};
  }
  if (method == "constraint.update") {
    const auto constraintId = params.at("id").get<std::uint32_t>();
    Json& stored = assembly::constraintIn(next, constraintId);
    // A name alone is no edit of the constraint: preparing and solving it again could re-derive its
    // sense, move a component of a conflicting set, or refuse a constraint whose reference is lost.
    bool nameOnly = params.contains("name");
    for (const auto& entry : params.items()) {
      nameOnly = nameOnly && (entry.key() == "doc" || entry.key() == "id" || entry.key() == "name");
    }
    if (nameOnly) {
      const std::string name = params.at("name").get<std::string>();
      if (name.empty()) {
        stored.erase("name");
      } else {
        stored["name"] = name;
      }
      commit();
      return outcome(constraintId);
    }
    Json constraint = stored;
    // Another pair of objects, or another kind of constraint, has its sense read anew.
    const bool reshaped = params.contains("a") || params.contains("b") || params.contains("a2") || params.contains("b2") ||
                          params.contains("type") || params.contains("orientation") || params.contains("subtype");
    if (reshaped && !params.contains("aligned")) {
      constraint.erase("aligned");
      constraint.erase("lock");
      constraint.erase("relative");
    }
    if (reshaped && !params.contains("inside")) {
      constraint.erase("inside");
    }
    if (reshaped && !params.contains("parallel")) {
      constraint.erase("parallel");
    }
    for (const auto& [key, value] : params.items()) {
      if (key != "doc" && key != "id" && key != "arrangements") {
        constraint[key] = value;
      }
    }
    constraint = assembly::prepareConstraint(next, target, parts, std::move(constraint));
    if (params.contains("arrangementSpecific")) {
      constraint.erase("arrangements");
      if (stored.contains("arrangements") && params["arrangementSpecific"] == true) {
        constraint["arrangements"] = stored["arrangements"];
      }
      assembly::setPerArrangement(constraint, next, false, params["arrangementSpecific"].get<bool>());
      assembly::ensureArrangements(next);
    }
    stored = constraint;
    solveFavouring(next, target, constraint);
    commit();
    return outcome(constraintId);
  }
  if (method == "constraint.remove") {
    const auto constraintId = params.at("id").get<std::uint32_t>();
    assembly::constraintIn(next, constraintId);
    Json& constraints = next["constraints"];
    constraints.erase(std::remove_if(constraints.begin(), constraints.end(), [&](const Json& entry) { return entry["id"] == constraintId; }),
                      constraints.end());
    commit();
    return Json::object();
  }
  if (method == "constraint.suppress") {
    const auto constraintId = params.at("id").get<std::uint32_t>();
    Json& stored = assembly::constraintIn(next, constraintId);
    stored["suppressed"] = params.at("suppressed").get<bool>();
    const Json constraint = stored;
    solveFavouring(next, target, constraint);
    commit();
    return outcome(constraintId);
  }
  if (method == "constraint.reverse") {
    const auto constraintId = params.at("id").get<std::uint32_t>();
    Json& stored = assembly::constraintIn(next, constraintId);
    Json constraint = stored;
    const bool distance = constraint.at("type") == "distance";
    if (!constraint.contains("aligned") && !distance) {
      throw std::runtime_error("this constraint has one solution only: there is nothing to reverse");
    }
    // Cycle goes through the sides of a distance, then through the senses; Reverse turns the sense round.
    bool turn = constraint.contains("aligned");
    if (distance && (params.value("cycle", false) || !turn)) {
      constraint["flip"] = !constraint.value("flip", false);
      turn = turn && !constraint["flip"].get<bool>();
    }
    if (turn) {
      const bool wanted = !constraint["aligned"].get<bool>();
      constraint["aligned"] = wanted;
      Json prepared = assembly::prepareConstraint(next, target, parts, constraint);
      if (prepared.value("aligned", wanted) != wanted) {
        // Between two planes the orientation says the sense: a Touch reversed is an Align.
        constraint["orientation"] = wanted ? "align" : "touch";
        prepared = assembly::prepareConstraint(next, target, parts, constraint);
      }
      constraint = std::move(prepared);
    }
    stored = constraint;
    solveFavouring(next, target, constraint);
    commit();
    Json result = outcome(constraintId);
    result["constraint"] = constraint;
    return result;
  }
  if (method == "componentPattern.add" || method == "componentPattern.update") {
    const bool adding = method == "componentPattern.add";
    if (!next.contains("patterns")) {
      next["patterns"] = Json::array();
      next["nextPattern"] = 1;
    }
    Json* stored = nullptr;
    for (Json& pattern : next["patterns"]) {
      stored = !adding && pattern.at("id") == params.at("id") ? &pattern : stored;
    }
    if (!adding && stored == nullptr) {
      throw std::invalid_argument("unknown component pattern " + params.at("id").dump());
    }
    if ((!adding && stored->value("layout", "") == "mirror") || params.value("layout", "") == "mirror") {
      throw std::invalid_argument("a mirror of components is not edited as a pattern: delete it and mirror again");
    }
    Json pattern = adding ? Json::object() : *stored;
    for (const auto& [key, value] : params.items()) {
      if (key == "doc" || key == "id" || key == "instances" || key == "retired") {
        continue;
      }
      // Null takes an optional field away, as `direction2` when Use Direction 2 is turned off.
      if (value.is_null()) {
        pattern.erase(key);
      } else {
        pattern[key] = value;
      }
    }
    auto seedId = pattern.at("seed").get<std::uint32_t>();
    const bool seedShown = std::any_of(next["components"].begin(), next["components"].end(), [&](const Json& c) { return c.at("id") == seedId; });
    // A pattern carries a pattern made before it whole, the seed being one of what it repeats.
    if (pattern.contains("of")) {
      const auto of = pattern["of"].get<std::uint32_t>();
      if (!adding && of >= pattern.at("id").get<std::uint32_t>()) {
        throw std::invalid_argument("a pattern repeats a pattern made before it");
      }
      const std::vector<std::uint32_t> members = assembly::patternMembers(next, of);
      if (members.empty()) {
        throw std::invalid_argument("the pattern it would carry has no component left");
      }
      // An edit of a pattern whose picked component a smaller count took away: the first of what it carries stands for it.
      if (!seedShown && !adding) {
        seedId = members.front();
        pattern["seed"] = seedId;
      } else if (std::find(members.begin(), members.end(), seedId) == members.end()) {
        throw std::invalid_argument(assembly::componentLabel(assembly::componentIn(next, seedId)) + " is not one of the components of the pattern it would carry");
      }
    } else {
      const Json& seed = assembly::componentIn(next, seedId);
      if (!adding && assembly::patterned(seed) && seed["pattern"].get<std::uint32_t>() >= pattern.at("id").get<std::uint32_t>()) {
        throw std::invalid_argument(assembly::componentLabel(seed) + " is an instance of a pattern made after this one");
      }
    }
    // Directions, axes and the feature followed are references, kept by name like those of constraints.
    for (const char* key : {"direction1", "direction2"}) {
      if (pattern.contains(key) && pattern[key].contains("direction") && pattern[key]["direction"].is_object()) {
        // `persistentReference` keeps the occurrence and the entity only: `reverse` would be lost with it.
        const bool reverse = pattern[key]["direction"].value("reverse", false);
        pattern[key]["direction"] = assembly::persistentReference(next, target, parts, pattern[key]["direction"]);
        if (reverse) {
          pattern[key]["direction"]["reverse"] = true;
        }
      }
    }
    if (pattern.contains("axis") && pattern["axis"].is_object() && !pattern["axis"].contains("direction")) {
      pattern["axis"] = assembly::persistentReference(next, target, parts, pattern["axis"]);
    }
    if (adding) {
      pattern["id"] = next["nextPattern"];
      next["nextPattern"] = next["nextPattern"].get<std::uint32_t>() + 1;
      pattern["instances"] = Json::array();
      next["patterns"].push_back(pattern);
    } else {
      *stored = pattern;
    }
    const Json problems = assembly::applyPatterns(next, target, parts);
    const std::string key = std::to_string(pattern["id"].get<std::uint32_t>());
    if (problems.contains(key)) {
      throw std::runtime_error("the pattern cannot be made: " + problems[key].get<std::string>());
    }
    Json instances = Json::array();
    for (const Json& entry : next["patterns"]) {
      if (entry["id"] == pattern["id"]) {
        for (const Json& instance : entry["instances"]) {
          instances.push_back(instance.at("component"));
        }
      }
    }
    commit();
    return Json{{"id", pattern["id"]}, {"components", std::move(instances)}};
  }
  if (method == "componentPattern.remove") {
    const auto patternId = params.at("id").get<std::uint32_t>();
    if (!next.contains("patterns") || std::none_of(next["patterns"].begin(), next["patterns"].end(), [&](const Json& pattern) { return pattern.at("id").get<std::uint32_t>() == patternId; })) {
      throw std::invalid_argument("unknown component pattern " + std::to_string(patternId));
    }
    // `keepInstances` chooses whether the instances are kept: kept, they become ordinary components where they are.
    // What repeats the pattern, another pattern or a mirror, goes with it, its instances kept or not alike.
    // `dryRun` answers what would go without changing anything: what a confirmation lists.
    if (params.value("dryRun", false)) {
      Json trial = next;
      const assembly::Removed removed = assembly::removePatterns(trial, {}, {patternId}, params.value("keepInstances", false));
      return Json{{"deleted", removed.components}, {"kept", removed.kept}, {"patterns", removed.patterns}};
    }
    const assembly::Removed removed = assembly::removePatterns(next, {}, {patternId}, params.value("keepInstances", false));
    Json& constraints = next["constraints"];
    constraints.erase(std::remove_if(constraints.begin(), constraints.end(),
                                     [&](const Json& c) {
                                       return std::any_of(objectKeys.begin(), objectKeys.end(),
                                                          [&](const char* key) { return removed.components.contains(firstOf(c, key)); });
                                     }),
                      constraints.end());
    std::set<std::uint32_t> affected = removed.components;
    affected.insert(removed.kept.begin(), removed.kept.end());
    commit();
    return Json{{"components", affected}, {"deleted", removed.components}, {"kept", removed.kept}, {"patterns", removed.patterns}};
  }

  if (method.starts_with("referenceSet.")) {
    Json result = assembly::changeReferenceSets(next, method, params, target);
    commit();
    return result;
  }
  if (method.starts_with("arrangement.")) {
    if (method != "arrangement.use") {
      Json result = assembly::changeArrangements(next, method, params);
      commit();
      return result;
    }
    assembly::useArrangement(next, params.at("id").get<std::uint32_t>());
    // Only what is positioned for each arrangement may differ between them: the other components hold.
    const auto movable = assembly::individuallyPositioned(next);
    assembly::SolveRequest request;
    request.analyse = false;
    request.deadline = solveDeadline();
    request.only = std::set<std::uint32_t>(movable.begin(), movable.end());
    assembly::solve(next, target, parts, request);
    commit();
    return Json{{"active", params["id"]}, {"components", placedList(target.assembly())}};
  }
  if (method.starts_with("explosion.")) {
    if (!next.contains("explosions")) {
      next["explosions"] = Json::array();
      next["nextExplosion"] = 1;
    }
    if (method == "explosion.create") {
      const auto explosion = next["nextExplosion"].get<std::uint32_t>();
      next["nextExplosion"] = explosion + 1;
      next["explosions"].push_back({{"id", explosion},
                                    {"name", params.value("name", "Explosion " + std::to_string(explosion))},
                                    {"offsets", Json::array()},
                                    {"tracelines", Json::array()}});
      target.setAssembly(std::move(next));
      revisions_[id] = ++clock_;
      return Json{{"id", explosion}};
    }
    Json* explosion = nullptr;
    for (Json& entry : next["explosions"]) {
      explosion = entry.at("id") == params.at("id") ? &entry : explosion;
    }
    if (explosion == nullptr) {
      throw std::invalid_argument("unknown explosion " + params.at("id").dump());
    }
    if (method == "explosion.state") {
      return assembly::explosionState(next, target, parts, params["id"].get<std::uint32_t>());
    }
    const auto pathOf = [](const Json& entry) {
      return entry.is_array() ? entry.get<std::vector<std::uint32_t>>() : std::vector<std::uint32_t>{entry.get<std::uint32_t>()};
    };
    const auto offsetOf = [&](const std::vector<std::uint32_t>& path) -> Json& {
      for (Json& offset : (*explosion)["offsets"]) {
        if (offset.at("occurrence").get<std::vector<std::uint32_t>>() == path) {
          return offset;
        }
      }
      (*explosion)["offsets"].push_back({{"occurrence", path}, {"transform", assembly::placementToJson({})}});
      return (*explosion)["offsets"].back();
    };
    const auto occurrences = assembly::walk(next, target, parts);
    const auto check = [&](const std::vector<std::uint32_t>& path) {
      if (path.empty() || std::none_of(occurrences.begin(), occurrences.end(), [&](const assembly::Occurrence& o) { return o.path == path; })) {
        throw std::invalid_argument("an explosion moves components that are shown: there is none at that path");
      }
    };
    if (method == "explosion.rename") {
      (*explosion)["name"] = params.at("name").get<std::string>();
    } else if (method == "explosion.remove") {
      Json& list = next["explosions"];
      list.erase(std::remove_if(list.begin(), list.end(), [&](const Json& entry) { return entry.at("id") == params["id"]; }), list.end());
    } else if (method == "explosion.move") {
      // A motion of the component as it is drawn, in the coordinates of the assembly.
      for (const Json& entry : params.at("components")) {
        const auto path = pathOf(entry);
        check(path);
        Json& offset = offsetOf(path);
        offset["transform"] = assembly::placementToJson(assembly::moved(next, target, parts, params.at("motion"), assembly::placementFrom(offset["transform"])));
      }
    } else if (method == "explosion.auto") {
      for (const Json& move : assembly::autoExplode(next, target, parts, params)) {
        const auto path = move.at("occurrence").get<std::vector<std::uint32_t>>();
        check(path);
        Json& offset = offsetOf(path);
        assembly::Placement by;
        by.origin = move.at("translation").get<assembly::Vec3>();
        offset["transform"] = assembly::placementToJson(assembly::compose(by, assembly::placementFrom(offset["transform"])));
      }
    } else if (method == "explosion.unexplode") {
      std::set<std::vector<std::uint32_t>> back;
      for (const Json& entry : params.at("components")) {
        back.insert(pathOf(entry));
      }
      Json& offsets = (*explosion)["offsets"];
      offsets.erase(std::remove_if(offsets.begin(), offsets.end(),
                                   [&](const Json& o) { return back.contains(o.at("occurrence").get<std::vector<std::uint32_t>>()); }),
                    offsets.end());
    } else if (method == "explosion.addTraceline") {
      const auto path = pathOf(params.at("component"));
      check(path);
      const auto lineId = explosion->value("nextTraceline", 1U);
      (*explosion)["nextTraceline"] = lineId + 1;
      // Without a point, the middle of the box around the bodies of the part.
      assembly::Vec3 point{};
      if (params.contains("point")) {
        point = params["point"].get<assembly::Vec3>();
      } else {
        const auto found = std::find_if(occurrences.begin(), occurrences.end(), [&](const assembly::Occurrence& o) { return o.path == path; });
        const auto& bodies = parts.view(found->part)->bodies();
        for (std::size_t k = 0; k < bodies.size(); ++k) {
          const auto box = bodies[k].solid.box();
          for (std::size_t axis = 0; axis < 3; ++axis) {
            point[axis] = k == 0 ? (box[0][axis] + box[1][axis]) / 2.0 : point[axis];
          }
        }
      }
      (*explosion)["tracelines"].push_back({{"id", lineId}, {"occurrence", path}, {"point", point}});
    } else if (method == "explosion.removeTraceline") {
      Json& lines = (*explosion)["tracelines"];
      lines.erase(std::remove_if(lines.begin(), lines.end(), [&](const Json& l) { return l.at("id") == params.at("traceline"); }), lines.end());
    } else {
      throw ProtocolError("unknown method " + method);
    }
    const auto explosionId = params["id"].get<std::uint32_t>();
    const bool removed = method == "explosion.remove";
    // An explosion is where components are drawn: nothing is solved again.
    target.setAssembly(std::move(next));
    revisions_[id] = ++clock_;
    return removed ? Json::object() : assembly::explosionState(target.assembly(), target, parts, explosionId);
  }
  throw ProtocolError("unknown method " + method);
}


std::vector<std::uint32_t> Session::refreshFacets(const std::vector<std::uint32_t>& ids, double budgetSeconds) {
  std::vector<std::uint32_t> pending;
  for (const std::uint32_t id : ids) {
    if (const auto revision = revisions_.find(id); revision != revisions_.end()) {
      if (const auto at = facetsAt_.find(id); at == facetsAt_.end() || at->second != revision->second) {
        pending.push_back(id);
      }
    }
  }
  // Slices of parts, so that a budget is checked between them; one slice still keeps the meshing threads busy.
  constexpr std::size_t slice = 8;
  const auto start = std::chrono::steady_clock::now();
  std::vector<std::uint32_t> done;
  for (std::size_t first = 0; first < pending.size(); first += slice) {
    if (budgetSeconds > 0 && first > 0 && std::chrono::duration<double>(std::chrono::steady_clock::now() - start).count() > budgetSeconds) {
      break;
    }
    const std::vector<std::uint32_t> part(pending.begin() + static_cast<std::ptrdiff_t>(first),
                                          pending.begin() + static_cast<std::ptrdiff_t>(std::min(pending.size(), first + slice)));
    refreshFacetsOf(part);
    done.insert(done.end(), part.begin(), part.end());
  }
  return done;
}

void Session::refreshFacetsOf(const std::vector<std::uint32_t>& ids) {
  std::vector<std::uint32_t> making;
  std::vector<std::string> models;
  std::vector<const std::vector<model::Body>*> sets;
  for (const std::uint32_t id : ids) {
    const auto revision = revisions_.find(id);
    if (revision == revisions_.end()) {
      continue;
    }
    if (const auto at = facetsAt_.find(id); at != facetsAt_.end() && at->second == revision->second) {
      continue;
    }
    const model::Document& document = documents_.at(id);
    // Asking a lightweight part for its bodies would build it.
    if (document.lightweight() && document.currentFacets() != nullptr) {
      facetsAt_[id] = revision->second;
      continue;
    }
    const timing::Stage keyed("facets.model");
    std::string model = document.bodies().empty() ? std::string() : document.modelKey();
    if (model.empty() || !document.facetsKey(model).empty()) {
      facetsAt_[id] = revision->second;
      continue;
    }
    making.push_back(id);
    models.push_back(std::move(model));
    sets.push_back(&document.bodies());
  }
  if (sets.empty()) {
    return;
  }
  const timing::Stage made("facets.make");
  // The exact boxes of spline solids take longer than their meshes: they are worked out on the meshing threads.
  std::vector<std::vector<std::array<std::array<double, 3>, 2>>> boxes;
  try {
    std::vector<const kernel::Solid*> solids;
    for (const auto* bodies : sets) {
      for (const model::Body& body : *bodies) {
        solids.push_back(&body.solid);
      }
    }
    const auto all = kernel::boxesOf(solids);
    std::size_t at = 0;
    for (const auto* bodies : sets) {
      boxes.emplace_back(all.begin() + static_cast<std::ptrdiff_t>(at), all.begin() + static_cast<std::ptrdiff_t>(at + bodies->size()));
      at += bodies->size();
    }
  } catch (const std::exception&) {
    boxes.clear();
  }
  const auto keep = [&](std::size_t k, const kernel::Mesh& mesh) {
    model::Document& document = documents_.at(making[k]);
    model::facets::Box box;
    const std::vector<model::Body>& bodies = document.bodies();
    for (std::size_t b = 0; b < bodies.size(); ++b) {
      const auto corners = boxes.empty() ? bodies[b].solid.box() : boxes[k][b];
      if (!box) {
        box = corners;
        continue;
      }
      for (int axis = 0; axis < 3; ++axis) {
        (*box)[0][axis] = std::min((*box)[0][axis], corners[0][axis]);
        (*box)[1][axis] = std::max((*box)[1][axis], corners[1][axis]);
      }
    }
    Json names;
    {
      const timing::Stage naming("facets.names");
      names = model::namesOf(document.bodies(), true);
    }
    const timing::Stage writing("facets.write");
    document.setFacets(models[k], model::facets::write(mesh, names, models[k], model::facets::componentTolerance, box));
    facetsAt_[making[k]] = revisions_.at(making[k]);
  };
  try {
    std::vector<kernel::Mesh> meshes;
    {
      const timing::Stage meshing("facets.mesh");
      meshes = model::meshesOf(sets, model::facets::componentTolerance);
    }
    for (std::size_t k = 0; k < making.size(); ++k) {
      keep(k, meshes[k]);
      meshes[k] = kernel::Mesh{};
    }
    return;
  } catch (const std::exception&) {
    // One part that fails throws for the whole batch: each is then meshed alone, so that only it goes without.
    const timing::Stage alone("facets.oneByOne");
  }
  for (std::size_t k = 0; k < making.size(); ++k) {
    if (const auto at = facetsAt_.find(making[k]); at != facetsAt_.end() && at->second == revisions_.at(making[k])) {
      continue;
    }
    try {
      const std::array<const std::vector<model::Body>*, 1> alone{sets[k]};
      keep(k, model::meshesOf(alone, model::facets::componentTolerance).at(0));
    } catch (const std::exception&) {
      // Saved without facets, as a file written before them: a reopening reads the exact bodies. The
      // revision is marked all the same, since the same bodies fail the same way and every autosave
      // would mesh them again; the next change of the part tries again.
      const timing::Stage failed("facets.failed");
      facetsAt_[making[k]] = revisions_.at(making[k]);
    }
  }
}

}  // namespace protocol
