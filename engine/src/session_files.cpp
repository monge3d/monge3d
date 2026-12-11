// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "protocol/session.hpp"

#include <algorithm>
#include <array>
#include <cctype>
#include <deque>
#include <iterator>
#include <limits>
#include <map>
#include <optional>
#include <set>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

#include "assembly.hpp"
#include "facets.hpp"
#include "kernel/solid.hpp"
#include "protocol/wire.hpp"
#include "session_parts.hpp"
#include "stage_timing.hpp"
#include "work_paths.hpp"

namespace protocol {

using model::Json;

namespace {

constexpr const char* extension = ".mprt";

// A file name made of the part name: letters, digits, '-', '_' and '.' kept, anything else '_'.
std::string fileNameOf(const std::string& name) {
  std::string made;
  for (const char c : name) {
    const auto byte = static_cast<unsigned char>(c);
    made += std::isalnum(byte) != 0 || c == '-' || c == '_' || c == '.' ? c : '_';
  }
  while (!made.empty() && made.front() == '.') {
    made.erase(made.begin());
  }
  return made.empty() ? std::string("part") : made;
}

// Folders that differ only by case are one folder on some systems: two parts never share a file there either.
std::string folded(std::string path) {
  std::transform(path.begin(), path.end(), path.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
  return path;
}

using Box = std::optional<std::array<std::array<double, 3>, 2>>;

void grow(Box& box, const std::array<double, 3>& point) {
  if (!box) {
    box = std::array<std::array<double, 3>, 2>{point, point};
    return;
  }
  for (int axis = 0; axis < 3; ++axis) {
    (*box)[0][axis] = std::min((*box)[0][axis], point[axis]);
    (*box)[1][axis] = std::max((*box)[1][axis], point[axis]);
  }
}

// A lightweight part is not built for its box: it takes the exact box its facets carry, else the box the file
// that showed it gave, else that of the vertices of its facets.
Box ownBox(const model::Document& document, const Json& remembered) {
  Box box;
  if (document.lightweight()) {
    const std::string* text = document.currentFacets();
    const std::optional<model::facets::Read> read = text != nullptr ? model::facets::read(*text) : std::nullopt;
    if (read.has_value() && read->box) {
      return read->box;
    }
    if (remembered.is_array() && remembered.size() == 2 &&
        std::all_of(remembered.begin(), remembered.end(), [](const Json& corner) {
          return corner.is_array() && corner.size() == 3 && std::all_of(corner.begin(), corner.end(), [](const Json& value) { return value.is_number(); });
        })) {
      return remembered.get<std::array<std::array<double, 3>, 2>>();
    }
    if (read.has_value()) {
      for (std::size_t at = 0; at + 2 < read->mesh.positions.size(); at += 3) {
        grow(box, {read->mesh.positions[at], read->mesh.positions[at + 1], read->mesh.positions[at + 2]});
      }
      return box;
    }
  }
  for (const model::Body& body : document.bodies()) {
    const auto corners = body.solid.box();
    grow(box, corners[0]);
    grow(box, corners[1]);
  }
  return box;
}

Json boxJson(const Box& box) { return box ? Json(*box) : Json(); }

// What a link to a member keeps of it, so that an assembly can have it made again when its file is missing.
Json memberLink(const Json& member) {
  if (!member.is_object()) {
    return {};
  }
  return {{"template", member.value("template", std::string())},
          {"templateName", member.value("templateName", std::string())},
          {"templateFile", member.value("templateFile", std::string())},
          {"row", member.value("row", std::string())}};
}

}  // namespace

void Session::rememberPlaces(const std::string& identity, const Json& file, const std::string& path, const std::map<std::string, std::string>& renamed) {
  const SessionParts parts(*this);
  const bool copied = std::any_of(renamed.begin(), renamed.end(), [&](const auto& entry) { return entry.second == identity; });
  if (!copied && !path.empty()) {
    locations_[identity].path = paths::normal(path);
  }
  const Json links = file.is_object() ? file.value("links", Json::object()) : Json::object();
  if (!links.is_object()) {
    return;
  }
  const std::string folder = copied ? std::string() : paths::folderOf(path);
  for (auto link = links.begin(); link != links.end(); ++link) {
    if (!link->is_object()) {
      continue;
    }
    const auto renaming = renamed.find(link.key());
    const std::string part = renaming != renamed.end() ? renaming->second : link.key();
    Location& known = locations_[part];
    if (const Json member = link->value("member", Json()); member.is_object() && member.contains("template") && member["template"].is_string()) {
      known.member = member;
    }
    // A part open keeps the place its own file was read from.
    if (parts.find(part) != nullptr && !known.path.empty()) {
      continue;
    }
    if (link->contains("file") && (*link)["file"].is_string()) {
      known.path = paths::joined(folder, (*link)["file"].get<std::string>());
    }
    if (link->contains("box") && ((*link)["box"].is_array() || (*link)["box"].is_null())) {
      known.box = (*link)["box"];
    }
  }
}

Json Session::unresolvedParts() const {
  const SessionParts parts(*this);
  std::map<std::string, Json> waiting;
  for (const auto& [id, document] : documents_) {
    if (!document.assembly().is_object()) {
      continue;
    }
    for (const Json& component : document.assembly().value("components", Json::array())) {
      const std::string part = component.at("part").get<std::string>();
      if (parts.find(part) != nullptr) {
        continue;
      }
      Json& entry = waiting[part];
      if (entry.is_null()) {
        const auto known = locations_.find(part);
        entry = {{"part", part},
                 {"name", component.value("partName", "")},
                 {"file", known != locations_.end() && !known->second.path.empty() ? Json(known->second.path) : Json()},
                 {"box", known != locations_.end() ? known->second.box : Json()},
                 {"assemblies", Json::array()}};
      }
      if (std::find(entry["assemblies"].begin(), entry["assemblies"].end(), Json(id)) == entry["assemblies"].end()) {
        entry["assemblies"].push_back(id);
      }
    }
  }
  Json list = Json::array();
  for (auto& [part, entry] : waiting) {
    list.push_back(std::move(entry));
  }
  return list;
}

std::map<std::string, std::pair<std::string, std::string>> Session::parseFiles(const Json& files) {
  if (!files.is_object()) {
    throw ProtocolError("files must map the identity of each part to its file");
  }
  std::map<std::string, std::pair<std::string, std::string>> pending;
  for (auto file = files.begin(); file != files.end(); ++file) {
    if (file->is_string()) {
      pending[file.key()] = {file->get<std::string>(), ""};
    } else if (file->is_object() && file->contains("content") && (*file)["content"].is_string() &&
               (!file->contains("path") || (*file)["path"].is_string())) {
      pending[file.key()] = {(*file)["content"].get<std::string>(), file->value("path", "")};
    } else {
      throw ProtocolError("each file is the content of a part file, or {content, path}");
    }
    if (const std::string& path = pending[file.key()].second; !path.empty() && !paths::valid(path)) {
      throw ProtocolError("a path must be relative to the work folder and name a file: " + path);
    }
  }
  return pending;
}

Json Session::resolveFiles(std::map<std::string, std::pair<std::string, std::string>> pending, std::vector<std::uint32_t>& loaded, Json& problems, std::size_t lightweightFrom) {
  Json resolved = Json::array();
  Json relinked = Json::array();
  Json rejected = Json::array();
  // One bar for the files: each `open` below would otherwise run its own stages through it.
  const std::size_t total = pending.size();
  std::size_t opened = 0;
  // A subassembly resolved shows parts of its own, which files of the same call may hold.
  for (bool again = true; again && !pending.empty();) {
    again = false;
    std::set<std::string> awaited;
    for (const Json& waiting : unresolvedParts()) {
      awaited.insert(waiting["part"].get<std::string>());
    }
    // The template of a missing member is awaited too: the member is made again from it.
    for (const Json& waiting : awaitedTemplates()) {
      awaited.insert(waiting["part"].get<std::string>());
    }
    for (auto file = pending.begin(); file != pending.end();) {
      if (!awaited.contains(file->first)) {
        ++file;
        continue;
      }
      const std::string& identity = file->first;
      const auto& [content, path] = file->second;
      const auto before = locations_.find(identity);
      const std::string was = before != locations_.end() ? before->second.path : std::string();
      std::vector<std::uint32_t> got;
      progress("building", opened++, total);
      try {
        const bool wasMuted = std::exchange(muted_, true);
        try {
          open(content, got, false, nullptr, &problems, identity, nullptr, {}, path, lightweightFrom);
        } catch (...) {
          muted_ = wasMuted;
          throw;
        }
        muted_ = wasMuted;
        for (const std::uint32_t one : got) {
          savedAt_[one] = revisions_[one];
          loaded.push_back(one);
        }
        resolved.push_back({{"part", identity}, {"doc", got.empty() ? Json() : Json(got.front())}, {"file", paths::normal(path)}});
        if (!path.empty() && !was.empty() && paths::normal(path) != was) {
          relinked.push_back({{"part", identity}, {"from", was}, {"to", paths::normal(path)}});
          // Their files name the place the part was found missing from.
          for (const auto& [id, document] : documents_) {
            const Json components = document.assembly().is_object() ? document.assembly().value("components", Json::array()) : Json::array();
            if (std::any_of(components.begin(), components.end(), [&](const Json& component) { return component.value("part", "") == identity; })) {
              savedAt_.erase(id);
            }
          }
        }
      } catch (const std::exception& error) {
        rejected.push_back({{"part", identity}, {"file", paths::normal(path)}, {"message", error.what()}});
      }
      file = pending.erase(file);
      again = true;
    }
  }
  if (opened > 0) {
    progress("assembling");
  }
  const SessionParts parts(*this);
  for (const auto& [identity, file] : pending) {
    rejected.push_back({{"part", identity},
                        {"file", paths::normal(file.second)},
                        {"message", parts.find(identity) != nullptr ? std::string("this part is already open") : std::string("no component of an open assembly shows this part")}});
  }
  return {{"resolved", std::move(resolved)}, {"relinked", std::move(relinked)}, {"rejected", std::move(rejected)}};
}

std::optional<Json> Session::callFiles(const std::string& method, const Json& params) {
  if (method == "doc.resolve") {
    std::vector<std::uint32_t> loaded;
    Json problems = Json::array();
    auto pending = parseFiles(params.value("files", Json::object()));
    // Counted as at `doc.load`: the components of the open assemblies and of the files given.
    std::size_t from = lightweightFrom(params);
    if (from != 0 && from != std::numeric_limits<std::size_t>::max()) {
      std::size_t components = 0;
      for (const auto& [id, document] : documents_) {
        components += document.assembly().is_object() ? document.assembly().value("components", Json::array()).size() : 0;
      }
      for (const auto& [identity, file] : pending) {
        const Json content = Json::parse(file.first, nullptr, false);
        components += content.is_object() ? componentsIn(content) : 0;
      }
      from = components >= from ? 0 : std::numeric_limits<std::size_t>::max();
    }
    // The members the caller looked for and did not find: made again from their template if it is open.
    const Json asked = params.value("regenerate", Json::array());
    if (!asked.is_array() || std::any_of(asked.begin(), asked.end(), [](const Json& part) { return !part.is_string(); })) {
      throw ProtocolError("regenerate lists the identities of missing members");
    }
    const std::set<std::string> wanted = asked.get<std::set<std::string>>();
    keepMinimal_ = params.value("load", "automatic") == "lightweight";
    struct Reset {
      bool& minimal;
      ~Reset() { minimal = false; }
    } reset{keepMinimal_};
    Json result = resolveFiles(std::move(pending), loaded, problems, from);
    result["regenerated"] = regenerateMembers(wanted, loaded);
    measure(loaded);
    result["documents"] = loaded;
    result["problems"] = std::move(problems);
    result["unresolved"] = unresolvedParts();
    result["lightweight"] = lightweightDocuments();
    result["templates"] = awaitedTemplates();
    return result;
  }
  if (method != "doc.saveFiles") {
    return std::nullopt;
  }
  const timing::Stage saving("save.files");
  const auto rootId = params.at("doc").get<std::uint32_t>();
  const model::Document& root = document(rootId);
  const Json given = params.value("paths", Json::object());
  // `copy`: every file with its content, for a copy elsewhere (Export Assembly): nothing counts as saved, no
  // place is remembered, and the places known in the work folder hold no path for their parts.
  const bool copy = params.value("copy", false);
  const Json known = copy ? Json::object() : params.value("known", Json::object());
  if (!given.is_object() || std::any_of(given.begin(), given.end(), [](const Json& path) { return !path.is_string() || path.get<std::string>().empty(); })) {
    throw ProtocolError("paths must map the identity of each part to the path of its file");
  }
  for (const Json& path : given) {
    if (!paths::valid(path.get<std::string>())) {
      throw ProtocolError("a path must be relative to the work folder and name a file: " + path.get<std::string>());
    }
  }
  if (!known.is_object()) {
    throw ProtocolError("known must map the identity of each part to the key of its file");
  }
  // `only`: the documents whose files are given and which count as saved; the others are listed, keys and
  // reasons included, without content, and stay as they are, so that the caller can save a part alone or
  // ask what changed. Without it, every file under the root is given.
  const Json onlyGiven = params.value("only", Json());
  if (copy && !onlyGiven.is_null()) {
    throw ProtocolError("a copy gives every file: only cannot be given with it");
  }
  if (!onlyGiven.is_null() && (!onlyGiven.is_array() || std::any_of(onlyGiven.begin(), onlyGiven.end(), [](const Json& id) { return !id.is_number_unsigned(); }))) {
    throw ProtocolError("only must list documents");
  }
  std::set<std::uint32_t> only;
  for (const Json& id : onlyGiven.is_array() ? onlyGiven : Json::array()) {
    only.insert(id.get<std::uint32_t>());
  }
  // A member with changes is never written in place: listed as skipped whatever `only` asks.
  const auto skipped = [&](std::uint32_t id) { return (onlyGiven.is_array() && !only.contains(id)) || (!copy && editedMember(id)); };
  const SessionParts parts(*this);

  // Where each file goes: the path given, else where the part was read from or last written, else a name
  // made of the part name in the folder of the root file. Every path known is held for its part before a
  // name is made up, so that a new part never takes the file of one that is not placed yet or not open.
  std::map<std::string, std::string> placed;
  std::map<std::string, std::string> owners;
  const auto take = [&](const std::string& identity, const std::string& path) {
    const auto [owner, added] = owners.try_emplace(folded(path), identity);
    if (added || owner->second == identity) {
      placed[identity] = path;
      return true;
    }
    return false;
  };
  const auto located = [&](const std::string& identity) {
    if (placed.contains(identity)) {
      return;
    }
    if (given.contains(identity)) {
      const std::string path = paths::normal(given[identity].get<std::string>());
      if (!take(identity, path)) {
        throw ProtocolError("two parts would be written to one file: " + path);
      }
      return;
    }
    if (const auto found = locations_.find(identity); found != locations_.end() && !found->second.path.empty()) {
      take(identity, found->second.path);
    }
  };
  std::string rootFolder;
  std::set<std::string> invented;
  const auto invent = [&](const std::string& identity, const std::string& name) {
    if (placed.contains(identity)) {
      return;
    }
    invented.insert(identity);
    const std::string stem = paths::joined(rootFolder, fileNameOf(name));
    for (int rank = 1;; ++rank) {
      if (take(identity, stem + (rank == 1 ? std::string() : "-" + std::to_string(rank)) + extension)) {
        return;
      }
    }
  };

  // The documents written, the root first, then each part under it in the order the tree reaches it.
  std::vector<std::uint32_t> written{rootId};
  std::vector<std::string> missing;
  // The parts left unloaded by Structure Only: their files are written as they were read.
  std::vector<std::string> carried;
  std::vector<std::pair<std::string, std::string>> shown{{root.identity(), root.name()}};
  {
    std::deque<std::string> queue{root.identity()};
    std::set<std::string> seen{root.identity()};
    while (!queue.empty()) {
      const model::Document* holder = parts.find(queue.front());
      queue.pop_front();
      if (holder == nullptr || !holder->assembly().is_object()) {
        continue;
      }
      for (const Json& component : holder->assembly().value("components", Json::array())) {
        const std::string part = component.at("part").get<std::string>();
        if (!seen.insert(part).second) {
          continue;
        }
        const model::Document* open = parts.find(part);
        shown.emplace_back(part, open != nullptr ? open->name() : component.value("partName", ""));
        if (open != nullptr) {
          written.push_back(parts.idOf(part));
          queue.push_back(part);
        } else if (carried_.contains(part)) {
          carried.push_back(part);
        } else {
          missing.push_back(part);
        }
      }
    }
  }
  refuseUncarried(carried);
  for (auto entry = given.begin(); entry != given.end(); ++entry) {
    located(entry.key());
  }
  for (const auto& [identity, name] : shown) {
    located(identity);
  }
  for (const auto& [identity, location] : locations_) {
    if (!copy && !location.path.empty()) {
      owners.try_emplace(folded(location.path), identity);
    }
  }
  invent(root.identity(), root.name());
  rootFolder = paths::folderOf(placed.at(root.identity()));
  for (const auto& [identity, name] : shown) {
    // A part not open and never saved has no file to name.
    if (std::find(missing.begin(), missing.end(), identity) == missing.end()) {
      invent(identity, name);
    }
  }
  // A file given links to the files of its components; a name made up for one here is recorded only once
  // that file is given too, so every such component of an assembly given is given with it.
  // A carried part holds no components and has no document: it is given by its identity.
  std::set<std::uint32_t> included;
  std::set<std::string> carriedIncluded;
  for (bool grown = !only.empty(); grown;) {
    grown = false;
    for (const std::uint32_t id : written) {
      const model::Document& holder = documents_.at(id);
      if (skipped(id) || !holder.assembly().is_object()) {
        continue;
      }
      for (const Json& component : holder.assembly().value("components", Json::array())) {
        const std::string part = component.at("part").get<std::string>();
        if (!invented.contains(part)) {
          continue;
        }
        if (parts.find(part) == nullptr) {
          if (carried_.contains(part)) {
            carriedIncluded.insert(part);
          }
        } else if (only.insert(parts.idOf(part)).second) {
          included.insert(parts.idOf(part));
          grown = true;
        }
      }
    }
  }
  const auto skippedEntry = [&](const std::string& identity, std::uint32_t id) {
    return id != 0 ? skipped(id) : onlyGiven.is_array() && !carriedIncluded.contains(identity);
  };
  progress("facets");
  refreshFacets(written);

  // Boxes in each part's own axes: those of its bodies, and of the bodies of every occurrence it shows.
  std::map<std::string, Box> boxes;
  std::map<std::string, Box> bodiesOf;
  for (const std::uint32_t id : written) {
    const std::string& identity = documents_.at(id).identity();
    const auto known = locations_.find(identity);
    boxes[identity] = bodiesOf[identity] = ownBox(documents_.at(id), known != locations_.end() ? known->second.box : Json());
  }
  std::map<std::string, Json> drawn;
  for (const std::uint32_t id : written) {
    const model::Document& document = documents_.at(id);
    if (!document.assembly().is_object() || document.assembly().value("components", Json::array()).empty()) {
      continue;
    }
    drawn[document.identity()] = model::assembly::drawnOccurrences(document, parts);
    Box box = boxes[document.identity()];
    for (const Json& occurrence : drawn[document.identity()]) {
      const Box& part = bodiesOf[occurrence["part"].get<std::string>()];
      if (!part) {
        continue;
      }
      const auto m = occurrence["matrix"].get<std::vector<double>>();
      for (int corner = 0; corner < 8; ++corner) {
        const double x = (*part)[corner & 1][0];
        const double y = (*part)[(corner >> 1) & 1][1];
        const double z = (*part)[(corner >> 2) & 1][2];
        grow(box, {m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]});
      }
    }
    boxes[document.identity()] = box;
  }

  std::map<std::string, Json> contents;
  for (std::size_t k = 0; k < written.size(); ++k) {
    const model::Document& saved = documents_.at(written[k]);
    progress("saving", k, written.size(), {{"part", saved.name()}}, true);
    contents[saved.identity()] = Json::parse(savedContent(saved, false));
  }
  for (const std::string& identity : carried) {
    contents[identity] = carried_.at(identity)["file"];
  }
  const auto linkTo = [&](const std::string& folder, const std::string& part) {
    const auto at = placed.find(part);
    if (at == placed.end()) {
      return Json();
    }
    const std::optional<std::string> made = paths::relative(folder, at->second);
    if (!made) {
      throw ProtocolError("a file above the work folder cannot name " + at->second + ": the name of the work folder is not known");
    }
    return Json(*made);
  };
  Json files = Json::array();
  // Each written document, then each carried part, which has no document: `doc` 0.
  std::vector<std::pair<std::string, std::uint32_t>> writing;
  writing.reserve(written.size() + carried.size());
  for (const std::uint32_t id : written) {
    writing.emplace_back(documents_.at(id).identity(), id);
  }
  for (const std::string& identity : carried) {
    writing.emplace_back(identity, 0);
  }
  for (const auto& [identity, id] : writing) {
    const std::string name = id != 0 ? documents_.at(id).name() : carried_.at(identity).value("name", std::string());
    Json& content = contents[identity];
    // The texts are named by keys that are hashes of them: the file without them tells what changed.
    Json pool = content.contains("contents") ? std::move(content["contents"]) : Json();
    content.erase("contents");
    const std::string own = kernel::textKey(content.dump(1));
    if (!pool.is_null()) {
      content["contents"] = std::move(pool);
    }
    std::string shown;
    if (drawn.contains(identity)) {
      const std::string folder = paths::folderOf(placed.at(identity));
      Json links = Json::object();
      for (const Json& component : documents_.at(id).assembly()["components"]) {
        const std::string part = component.at("part").get<std::string>();
        if (links.contains(part)) {
          continue;
        }
        const model::Document* held = parts.find(part);
        const auto location = locations_.find(part);
        links[part] = {{"file", linkTo(folder, part)},
                       {"name", held != nullptr ? held->name() : component.value("partName", "")},
                       {"box", held != nullptr ? boxJson(boxes[part]) : (location != locations_.end() ? location->second.box : Json())}};
        if (const Json member = held != nullptr ? memberLink(held->member()) : (location != locations_.end() ? location->second.member : Json()); member.is_object()) {
          links[part]["member"] = member;
        }
      }
      // The facets of each part are in that part's file, which `file` names from this one.
      Json picture = {{"format", 1}, {"parts", Json::array()}, {"occurrences", Json::array()}};
      std::map<std::string, std::size_t> ranks;
      for (const Json& occurrence : drawn[identity]) {
        const std::string part = occurrence["part"].get<std::string>();
        const auto held = contents.find(part);
        const Json facets = held != contents.end() ? held->second.value("facets", Json()) : Json();
        if (!facets.is_object()) {
          continue;
        }
        const auto [rank, added] = ranks.try_emplace(part, picture["parts"].size());
        if (added) {
          picture["parts"].push_back({{"part", part}, {"model", facets["model"]}, {"facets", facets["key"]}, {"file", linkTo(folder, part)}});
        }
        picture["occurrences"].push_back({rank->second, occurrence["matrix"], occurrence["bodies"]});
      }
      const std::string pictureText = "monge3d-picture 1\n" + picture.dump();
      const std::string pictureKey = kernel::textKey(pictureText);
      content["contents"][pictureKey] = pictureText;
      content["picture"] = {{"key", pictureKey}};
      content["links"] = std::move(links);
      shown = kernel::textKey(content["links"].dump() + pictureText);
    }
    std::string key = own;
    if (!shown.empty()) {
      key += "+";
      key += shown;
    }
    const std::string before = known.value(identity, Json("")).is_string() ? known.value(identity, "") : std::string();
    const auto last = locations_.find(identity);
    const bool moved = last != locations_.end() && !last->second.path.empty() && last->second.path != placed.at(identity);
    const bool changed = before != key || moved;
    // A carried part has no document: it is as its file holds it.
    Json entry = {{"part", identity}, {"doc", id}, {"name", name}, {"file", placed.at(identity)}, {"key", key}, {"changed", changed}, {"saved", id == 0 || isSaved(id)}};  // `saved`: before this call
    if (skippedEntry(identity, id)) {
      entry["skipped"] = true;
    }
    if (id != 0 && editedMember(id)) {
      entry["memberEdited"] = true;
    }
    if (id != 0 ? included.contains(id) : carriedIncluded.contains(identity)) {
      entry["included"] = true;
    }
    if (const Json& member = id != 0 ? documents_.at(id).member() : last != locations_.end() ? last->second.member : Json::object(); member.is_object() && member.contains("template")) {
      entry["template"] = member["template"];
    }
    if (changed) {
      // What made it change: `new` without a key to compare, `content` for the part itself, `components`
      // for what it shows of its components alone (their facets, boxes or files), `path` for a file that
      // goes elsewhere than where it was last written.
      entry["why"] = before.empty() ? "new" : before.substr(0, before.find('+')) != own ? "content" : before != key ? "components" : "path";
      if (!skippedEntry(identity, id)) {
        entry["content"] = content.dump(1);
      }
    }
    files.push_back(std::move(entry));
  }
  if (copy) {
    return Json{{"files", std::move(files)}, {"missing", std::move(missing)}};
  }
  for (const std::uint32_t id : written) {
    if (skipped(id)) {
      continue;
    }
    savedAt_[id] = revisions_[id];
    const std::string& identity = documents_.at(id).identity();
    locations_[identity] = {placed.at(identity), boxJson(boxes[identity]), memberLink(documents_.at(id).member())};
  }
  for (const std::string& identity : carried) {
    if (skippedEntry(identity, 0)) {
      continue;
    }
    const auto last = locations_.find(identity);
    locations_[identity] = {placed.at(identity), last != locations_.end() ? last->second.box : Json(), last != locations_.end() ? last->second.member : Json()};
  }
  std::vector<std::uint32_t> taken;
  std::copy_if(written.begin(), written.end(), std::back_inserter(taken), [&](std::uint32_t id) { return !skipped(id); });
  carryWritten(taken);
  return Json{{"files", std::move(files)}, {"missing", std::move(missing)}};
}

}  // namespace protocol
