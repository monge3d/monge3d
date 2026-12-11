// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <array>
#include <cstdio>
#include <map>
#include <set>
#include <stdexcept>
#include <string>
#include <string_view>
#include <vector>

#include "protocol/session.hpp"
#include "protocol/wire.hpp"

// `animation.frames`: a batch of frames of an animation study, evaluated on the model itself and
// handed back as what changes from one frame to the next. The model is as it was once the call ends.

namespace protocol {

using model::Json;

namespace {

std::string meshText(const kernel::Mesh& mesh) {
  Writer out;
  out.array<std::uint32_t>(mesh.faceRanges);
  out.array<std::uint32_t>(mesh.edgeRanges);
  out.array<float>(mesh.positions);
  out.array<float>(mesh.normals);
  out.array<std::uint32_t>(mesh.indices);
  out.array<float>(mesh.edgePositions);
  out.array<std::uint32_t>(mesh.bodyRanges);
  const auto bytes = out.take();
  return kernel::base64Of(std::string_view(reinterpret_cast<const char*>(bytes.data()), bytes.size()));
}

std::string formulaOf(double value) {
  std::array<char, 32> text{};
  std::snprintf(text.data(), text.size(), "%.12g", value);
  return text.data();
}

}  // namespace

std::optional<Json> Session::callAnimation(const std::string& method, const Json& params) {
  if (method != "animation.frames") {
    return std::nullopt;
  }
  const auto root = params.at("doc").get<std::uint32_t>();
  const Json& drives = params.at("drives");
  const Json& frames = params.at("frames");
  for (const Json& frame : frames) {
    if (!frame.is_array() || frame.size() != drives.size()) {
      throw std::invalid_argument("each frame gives one value, or null, for each drive");
    }
  }
  for (const Json& drive : drives) {
    if (drive.contains("expression")) {
      document(drive.at("doc").get<std::uint32_t>());
    } else if (!drive.contains("constraint") || !document(root).assembly().is_object()) {
      throw std::invalid_argument("a drive is an expression of an open document or a constraint of the assembly");
    }
  }
  kernel::MeshTolerance tolerance;
  const Json given = params.value("tolerance", Json::object());
  tolerance.linear = given.value("linear", 0.05);
  tolerance.relative = given.value("relative", 0.0);
  tolerance.angular = given.value("angular", 0.5);
  std::set<std::string> known;
  for (const Json& key : params.value("known", Json::array())) {
    known.insert(key.get<std::string>());
  }

  const bool isAssembly = document(root).assembly().is_object();
  const auto shownDocs = [&] {
    std::vector<std::uint32_t> docs;
    if (isAssembly) {
      const Json state = call("assembly.state", {{"doc", root}, {"fresh", true}});
      for (const Json& part : state["parts"]) {
        docs.push_back(part.at("doc").get<std::uint32_t>());
      }
    } else {
      docs.push_back(root);
    }
    return docs;
  };
  std::map<std::uint32_t, std::string> originKeys;
  std::map<std::uint32_t, bool> wasSaved;
  for (const std::uint32_t doc : shownDocs()) {
    originKeys[doc] = document(doc).bodies().empty() ? std::string() : document(doc).modelKey();
  }
  for (const auto& [doc, held] : documents_) {
    wasSaved[doc] = isSaved(doc);
  }
  const Json originAssembly = document(root).assembly();
  // The undo steps each changed document had: every frame is folded into one step above them, taken back at the end.
  std::map<std::uint32_t, std::size_t> originSteps;
  std::map<std::uint32_t, std::set<std::uint32_t>> originFailures;
  const auto failing = [&](std::uint32_t doc) {
    std::set<std::uint32_t> ids;
    for (const model::Feature& feature : document(doc).features()) {
      if (!feature.suppressed && !feature.error.empty()) {
        ids.insert(feature.id);
      }
    }
    return ids;
  };
  // A lightweight part is built before its first change: the undo history it returns by holds exact states only.
  const auto changing = [&](std::uint32_t doc) {
    if (!originSteps.contains(doc)) {
      document(doc).exact();
      originSteps.emplace(doc, document(doc).steps());
      originFailures.emplace(doc, failing(doc));
    }
  };

  const auto restore = [&] {
    deadline_.reset();
    for (const auto& [doc, steps] : originSteps) {
      document(doc).revertTo(steps);
    }
    for (const auto& [doc, steps] : originSteps) {
      touched(doc);
    }
    if (isAssembly) {
      document(root).settleAssembly(originAssembly);
    }
    for (const auto& [doc, saved] : wasSaved) {
      if (saved && documents_.contains(doc)) {
        savedAt_[doc] = revisions_[doc];
      }
    }
  };

  Json results = Json::array();
  Json meshes = Json::object();
  try {
    for (const Json& frame : frames) {
      // The solves of a call share one time limit: each frame has its own, as a call of its own would.
      deadline_.reset();
      Json result = Json::object();
      try {
        for (std::size_t k = 0; k < drives.size(); ++k) {
          if (frame[k].is_null()) {
            continue;
          }
          const double value = frame[k].get<double>();
          const Json& drive = drives[k];
          if (drive.contains("expression")) {
            const auto doc = drive.at("doc").get<std::uint32_t>();
            changing(doc);
            document(doc).updateExpression(drive.at("expression").get<std::string>(), formulaOf(value), "");
            touched(doc);
          } else {
            changing(root);
            const Json outcome = call("constraint.update", {{"doc", root}, {"id", drive.at("constraint")}, {"value", value}});
            if (outcome.contains("status") && outcome["status"] != "solved" && outcome["status"] != "redundant") {
              result["error"] = "the constraint is " + outcome["status"].get<std::string>();
            }
          }
        }
      } catch (const kernel::GeometryFault&) {
        throw;
      } catch (const std::exception& error) {
        result["error"] = error.what();
      }
      for (const auto& [doc, steps] : originSteps) {
        document(doc).joinSteps(steps);
        // A feature that fails where it did not is a frame that failed, though the change was kept.
        for (const model::Feature& feature : document(doc).features()) {
          if (!result.contains("error") && !feature.suppressed && !feature.error.empty() && !originFailures[doc].contains(feature.id)) {
            result["error"] = feature.error;
          }
        }
      }
      Json parts = Json::array();
      std::vector<std::uint32_t> docs;
      if (isAssembly) {
        const Json state = call("assembly.state", {{"doc", root}, {"fresh", true}});
        Json placements = Json::array();
        for (const Json& occurrence : state["occurrences"]) {
          placements.push_back({{"path", occurrence["path"]}, {"matrix", occurrence["matrix"]}});
        }
        result["placements"] = std::move(placements);
        if (!state.value("solved", true) && !result.contains("error")) {
          result["error"] = "the constraints are not solved: " + state.value("outcome", std::string("notConverged"));
        }
        for (const Json& part : state["parts"]) {
          docs.push_back(part.at("doc").get<std::uint32_t>());
        }
      } else {
        docs.push_back(root);
      }
      for (const std::uint32_t doc : docs) {
        const model::Document& shown = document(doc);
        const std::string key = shown.bodies().empty() ? std::string() : shown.modelKey();
        if (key == originKeys[doc]) {
          continue;
        }
        double volume = 0.0;
        for (const model::Body& body : shown.bodies()) {
          volume += body.solid.volume();
        }
        parts.push_back({{"doc", doc}, {"key", key}, {"volume", volume}});
        if (!key.empty() && !known.contains(key) && !meshes.contains(key)) {
          const std::vector<model::Body>* set = &shown.bodies();
          meshes[key] = meshText(model::meshesOf(std::span(&set, 1), tolerance).front());
        }
      }
      result["parts"] = std::move(parts);
      results.push_back(std::move(result));
    }
  } catch (...) {
    restore();
    throw;
  }
  restore();
  return Json{{"frames", std::move(results)}, {"meshes", std::move(meshes)}};
}

}  // namespace protocol
