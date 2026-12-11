// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

// The documents of a session seen as the parts assemblies are made of.
// Private to the engine.

#include <memory>
#include <stdexcept>
#include <string>
#include <unordered_map>

#include "assembly.hpp"
#include "protocol/session.hpp"

namespace protocol {

namespace assembly = model::assembly;

class SessionParts : public assembly::Parts {
 public:
  // `settling`: the parts are read to settle assemblies, which leaves a minimally loaded part unbuilt.
  explicit SessionParts(const Session& session, bool settling = false) : session_(session), settling_(settling) {}

  const model::Document* find(const std::string& identity) const override {
    if (const std::uint32_t id = documentOf(identity); id != 0) {
      return &session_.documents_.at(id);
    }
    const auto variant = session_.variants_.find(identity);
    return variant != session_.variants_.end() ? variant->second.document.get() : nullptr;
  }

  std::uint32_t idOf(const std::string& identity) const override {
    if (const std::uint32_t id = documentOf(identity); id != 0) {
      return id;
    }
    const auto variant = session_.variants_.find(identity);
    return variant != session_.variants_.end() && variant->second.document ? variant->second.id : 0;
  }

  // Walking an assembly is a reading; the copies it makes on the way are a cache of the session, as `views_` is.
  std::pair<std::string, std::string> deformed(const std::string& identity, const std::vector<std::pair<std::string, double>>& values) const override {
    return const_cast<Session&>(session_).deformedPart(identity, values);
  }

  std::uint64_t revision(const std::string& identity) const override {
    const auto found = session_.revisions_.find(idOf(identity));
    return found != session_.revisions_.end() ? found->second : 0;
  }

  model::Json placeholder(const std::string& identity) const override {
    const auto found = session_.locations_.find(identity);
    if (found == session_.locations_.end()) {
      return {{"file", nullptr}, {"box", nullptr}};
    }
    return {{"file", found->second.path.empty() ? model::Json() : model::Json(found->second.path)}, {"box", found->second.box}};
  }

  std::shared_ptr<const model::PartView> view(const std::string& identity) const override {
    const std::uint32_t id = idOf(identity);
    const model::Document* document = find(identity);
    if (document == nullptr) {
      throw std::runtime_error("a part of the assembly is not loaded");
    }
    if (settling_ && document->lightweight() && session_.minimal_.contains(id)) {
      throw assembly::MinimallyLoaded(document->name() + " is minimally loaded");
    }
    const std::uint64_t now = revision(identity);
    auto& cached = session_.views_[id];
    if (cached.second == nullptr || cached.first != now) {
      cached = {now, document->view()};
    }
    return cached.second;
  }

  std::shared_ptr<const model::PartView> outline(const std::string& identity) const override {
    const model::Document* document = find(identity);
    return document != nullptr && document->lightweight() ? document->outline() : view(identity);
  }

 private:
  // The open document of an identity, 0 for none. Documents come, go and change identity while this lives: an
  // entry of the index is trusted only once checked against the session, and a miss scans it again.
  std::uint32_t documentOf(const std::string& identity) const {
    if (const auto known = index_.find(identity); known != index_.end()) {
      const auto found = session_.documents_.find(known->second);
      if (found != session_.documents_.end() && found->second.identity() == identity) {
        return known->second;
      }
    }
    for (const auto& [id, document] : session_.documents_) {
      if (document.identity() == identity) {
        index_[identity] = id;
        return id;
      }
    }
    return 0;
  }

  const Session& session_;
  bool settling_ = false;
  mutable std::unordered_map<std::string, std::uint32_t> index_;
};

}  // namespace protocol
