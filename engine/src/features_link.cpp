// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "features.hpp"

#include <algorithm>
#include <cmath>
#include <string_view>

// Geometry that a part holds without building it: what a WAVE link copies
// from another part, kept in the feature and rewritten by the session when the
// source changes, and the removal of bodies.

namespace model::replay {

void applyWaveLink(Context& ctx) {
  const Json& params = ctx.feature.params;
  const Json& link = params.at("link");
  const std::string state = link.value("state", "upToDate");
  if (state == "broken") {
    throw std::runtime_error("the link is broken: " + link.value("message", std::string("its source designates nothing")));
  }
  if (!link.contains("geometry")) {
    throw std::runtime_error("the link has no geometry yet: the part it copies from has never been loaded with it");
  }
  const Json& geometry = link["geometry"];
  const std::string prefix = "link:" + ctx.tag() + ":";
  Json bodies = Json::array();
  const bool cutTool = params.value("cutTool", false);
  // A component suppressed or left out by its reference set shows nothing: its promotion and its tool neither.
  const bool inactive = (cutTool || params.value("promote", false)) && state == "notLoaded";
  if (geometry.contains("solids")) {
    const Json& solids = geometry["solids"];
    for (std::size_t k = 0; k < solids.size(); ++k) {
      const std::string name = solids.size() == 1 ? ctx.tag() : ctx.tag() + ":" + std::to_string(k + 1);
      if (inactive) {
        ctx.state.inactive.insert(name);
        continue;
      }
      Body body{name, ctx.feature.id, kernel::Solid::fromText(solids[k].get<std::string>(), prefix)};
      (cutTool ? ctx.state.cutTools : ctx.state.bodies).push_back(std::move(body));
      if (!cutTool) {
        bodies.push_back(name);
      }
    }
    ctx.feature.info["bodies"] = std::move(bodies);
  } else if (geometry.contains("curve")) {
    ctx.state.curves.emplace(ctx.feature.id, kernel::Curve::fromText(geometry["curve"].get<std::string>()));
  } else if (geometry.contains("plane")) {
    ctx.state.planes[ctx.feature.id] = frameFromJson(geometry["plane"]);
  } else if (geometry.contains("axis")) {
    const Json& axis = geometry["axis"];
    ctx.state.axes[ctx.feature.id] = kernel::Axis{axis.at("point").get<Vec>(), axis.at("direction").get<Vec>()};
  } else if (geometry.contains("system")) {
    ctx.state.systems[ctx.feature.id] = frameFromJson(geometry["system"]);
  } else if (geometry.contains("point")) {
    ctx.state.points[ctx.feature.id] = geometry["point"].get<Vec>();
  } else {
    throw std::runtime_error("the copy of the geometry kept in the part cannot be read");
  }
  Json source = Json::object();
  for (const char* key : {"assembly", "from", "to", "part", "ref", "timestamp"}) {
    if (link.contains(key)) {
      source[key] = link[key];
    }
  }
  ctx.feature.info["link"] = {{"state", params.value("associative", true) ? state : "unlinked"},
                              {"kind", params.value("kind", "")},
                              {"fixed", params.value("fixed", false)},
                              {"message", link.value("message", "")},
                              {"source", std::move(source)}};
}

void applyDeleteBody(Context& ctx) {
  const Json& listed = ctx.feature.params.at("bodies");
  if (!listed.is_array() || listed.empty()) {
    throw std::invalid_argument("the bodies to delete are a list of their names");
  }
  Json deleted = Json::array();
  for (const Json& entry : listed) {
    const std::string name = bodyNameOf(entry);
    if (std::find(deleted.begin(), deleted.end(), name) != deleted.end()) {
      continue;
    }
    const auto found = std::find_if(ctx.state.bodies.begin(), ctx.state.bodies.end(), [&](const Body& body) { return body.name == name; });
    if (found == ctx.state.bodies.end()) {
      throw std::runtime_error("there is no body " + name + " to delete");
    }
    ctx.state.bodies.erase(found);
    deleted.push_back(name);
  }
  ctx.feature.info["bodies"] = Json::array();
  ctx.feature.info["deleted"] = std::move(deleted);
}

void applyAssemblyCut(Context& ctx) {
  const Json& params = ctx.feature.params;
  const auto find = [&](std::vector<Body>& pool, const std::string& name) {
    const auto found = std::find_if(pool.begin(), pool.end(), [&](const Body& body) { return body.name == name; });
    return found == pool.end() ? nullptr : &*found;
  };
  // Tools linked to cut are read from their pool; a body of the assembly may be a tool too. Files written before
  // the pool list those links in `consume`, which changes nothing now.
  const auto names = [&](const char* key, const char* what, bool tool) {
    const Json& listed = params.at(key);
    if (!listed.is_array() || listed.empty()) {
      throw std::invalid_argument(std::string("an assembly cut needs at least one ") + what + " body");
    }
    std::vector<Body*> found;
    for (const Json& entry : listed) {
      const std::string name = bodyNameOf(entry);
      if (ctx.state.inactive.contains(name)) {
        continue;
      }
      Body* body = tool ? find(ctx.state.cutTools, name) : nullptr;
      body = body != nullptr ? body : find(ctx.state.bodies, name);
      if (body == nullptr) {
        throw std::runtime_error(std::string("a ") + what + " body no longer exists: " + name);
      }
      if (body->solid.sheet()) {
        throw std::invalid_argument(std::string("body ") + name + " is a sheet: an assembly cut takes solid bodies as " + what + "s");
      }
      found.push_back(body);
    }
    return found;
  };
  const std::vector<Body*> targets = names("targets", "target", false);
  const std::vector<Body*> tools = names("tools", "tool", true);
  for (const Body* target : targets) {
    if (std::find(tools.begin(), tools.end(), target) != tools.end()) {
      throw std::invalid_argument("body " + target->name + " is both a target and a tool: a body cannot cut itself");
    }
  }
  Json cut = Json::array();
  // What a suppressed component takes away is left out: with no target or no tool left, the cut does nothing.
  for (Body* target : tools.empty() ? std::vector<Body*>{} : targets) {
    kernel::Solid result = target->solid.copy();
    const double before = result.volume();
    for (const Body* tool : tools) {
      // A tool that misses this target may cut another one: only a target that no tool cuts fails the feature.
      try {
        result = result.subtracted(tool->solid);
      } catch (const std::runtime_error& reason) {
        if (!std::string_view(reason.what()).starts_with("nothing would be removed")) {
          throw;
        }
      }
    }
    if (std::abs(result.volume() - before) <= 1e-9 * std::max(1.0, before)) {
      throw std::runtime_error("the tools do not cut target body " + target->name + ": move them into it or take it out of the targets");
    }
    target->solid = std::move(result);
    cut.push_back(target->name);
  }
  ctx.feature.info["targets"] = std::move(cut);
}

}  // namespace model::replay
