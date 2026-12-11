// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "features.hpp"

namespace model::replay {

namespace {

// The first sketch a list of curve references draws from, at any depth.
std::optional<std::uint32_t> sketchIn(const Json& refs, const State& state) {
  if (refs.is_array()) {
    for (const Json& ref : refs) {
      if (auto found = sketchIn(ref, state)) {
        return found;
      }
    }
    return std::nullopt;
  }
  if (!refs.is_object()) {
    return std::nullopt;
  }
  if (refs.contains("sketch") && refs["sketch"].is_number_unsigned() && state.sketches.contains(refs["sketch"].get<std::uint32_t>())) {
    return refs["sketch"].get<std::uint32_t>();
  }
  for (const auto& [key, value] : refs.items()) {
    if (value.is_structured()) {
      if (auto found = sketchIn(value, state)) {
        return found;
      }
    }
  }
  return std::nullopt;
}

Body& ribTarget(Context& ctx, const Json& params, const std::optional<std::uint32_t>& sketch) {
  std::string name;
  if (params.contains("target")) {
    name = bodyNameOf(params["target"]);
  } else if (sketch && !ctx.sketchOf(*sketch).body.empty()) {
    name = ctx.sketchOf(*sketch).body;
  } else {
    const auto solids = std::count_if(ctx.state.bodies.begin(), ctx.state.bodies.end(), [](const Body& body) { return !body.solid.sheet(); });
    if (solids != 1) {
      throw std::invalid_argument(solids == 0 ? "a rib needs a solid body to stand in" : "the target body of the rib must be named: the part has several solid bodies");
    }
    name = std::find_if(ctx.state.bodies.begin(), ctx.state.bodies.end(), [](const Body& body) { return !body.solid.sheet(); })->name;
  }
  Body* body = findBody(ctx.state.bodies, name);
  if (body == nullptr) {
    throw std::runtime_error("the target body of the rib no longer exists");
  }
  if (body->solid.sheet()) {
    throw std::runtime_error("the target of a rib is a solid body, not a sheet");
  }
  return *body;
}

}  // namespace

void applyRib(Context& ctx) {
  const Json& params = ctx.feature.params;
  const Wire section = ctx.wires(params.at("section"), "the section of the rib");
  const auto sketch = sketchIn(params.at("section"), ctx.state);
  const std::optional<kernel::Frame> plane = sketch ? std::optional(ctx.sketchOf(*sketch).frame) : section.curve.plane();
  if (!plane) {
    throw std::invalid_argument("the plane of the section is not known: a straight curve outside a sketch spans no plane");
  }
  Body& target = ribTarget(ctx, params, sketch);

  kernel::Solid::RibOptions options;
  const std::string walls = params.value("walls", "perpendicular");
  if (walls != "perpendicular" && walls != "parallel") {
    throw std::invalid_argument("the walls of a rib are perpendicular or parallel to the section plane");
  }
  options.walls = walls == "parallel" ? kernel::Solid::RibOptions::Walls::Parallel : kernel::Solid::RibOptions::Walls::Perpendicular;
  options.thickness = ctx.num(params, "thickness");
  const std::string dimension = params.value("dimension", "symmetric");
  if (dimension != "symmetric" && dimension != "asymmetric") {
    throw std::invalid_argument("the dimension of a rib is symmetric or asymmetric");
  }
  options.symmetric = dimension == "symmetric";
  options.flipSide = params.value("flipSide", false);
  options.reverse = params.value("reverse", false);
  if (params.contains("capPlane")) {
    options.cap = ctx.plane(params["capPlane"], "the cap of the rib");
  }
  if (params.contains("capOffset")) {
    options.capOffset = ctx.num(params, "capOffset");
  }
  if (params.contains("draftAngle")) {
    options.draftAngle = ctx.num(params, "draftAngle");
  }

  const std::string name = target.name;
  std::vector<kernel::Solid> tools;
  tools.push_back(kernel::Solid::rib(section.curve, *plane, target.solid, options, "rib:" + ctx.tag()));
  const bool combine = params.value("combine", true);
  combineTools(ctx, std::move(tools), Json{{"boolean", combine ? "unite" : "none"}, {"target", name}}, "none");
}

}  // namespace model::replay
