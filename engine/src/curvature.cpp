// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <algorithm>
#include <cmath>
#include <functional>
#include <stdexcept>

#include "kernel/curve.hpp"
#include "model/document.hpp"

namespace model {

namespace {

Json samplesJson(const std::vector<kernel::CurvatureSample>& samples) {
  Json list = Json::array();
  for (const auto& sample : samples) list.push_back({{"point", sample.point}, {"normal", sample.normal}, {"curvature", sample.curvature}});
  return list;
}

Json continuityJson(const std::vector<kernel::ContinuitySample>& samples) {
  Json list = Json::array();
  for (const auto& sample : samples) {
    list.push_back({{"point", sample.point},       {"normal", sample.normal}, {"gap", sample.gap},           {"angle", sample.angle},
                    {"sectional", sample.sectional}, {"gaussian", sample.gaussian}, {"mean", sample.mean}, {"absolute", sample.absolute}});
  }
  return list;
}

}  // namespace

Json continuityMeasure(const Json& params, const std::function<kernel::Pick(const Json&)>& pickOf) {
  const auto samples = static_cast<std::size_t>(std::clamp(params.value("samples", 40), 2, 5000));
  Json edges = Json::array();
  if (params.contains("faces")) {
    const Json& faces = params.at("faces");
    if (!faces.is_array() || faces.size() < 2) throw std::invalid_argument("a continuity between faces is measured on two faces or more");
    std::vector<std::pair<const kernel::Solid*, std::vector<std::uint32_t>>> bySolid;
    for (const Json& ref : faces) {
      const kernel::Pick face = pickOf(ref);
      if (face.kind != kernel::EntityKind::Face || face.solid == nullptr) throw std::invalid_argument("a continuity between faces is measured on faces of a body");
      auto found = std::find_if(bySolid.begin(), bySolid.end(), [&](const auto& entry) { return entry.first == face.solid; });
      if (found == bySolid.end()) {
        bySolid.emplace_back(face.solid, std::vector<std::uint32_t>{});
        found = std::prev(bySolid.end());
      }
      found->second.push_back(face.id);
    }
    for (const auto& [solid, ids] : bySolid) {
      for (const std::uint32_t edge : solid->edgesBetween(ids)) edges.push_back({{"edge", solid->edgeNames()[edge - 1]}, {"samples", continuityJson(solid->edgeContinuity(edge, samples))}});
    }
    if (edges.empty()) throw std::runtime_error("the faces selected share no edge");
  } else {
    const kernel::Pick edge = pickOf(params.at("entity"));
    if (edge.kind != kernel::EntityKind::Edge || edge.solid == nullptr) throw std::invalid_argument("a continuity is measured on an edge of a body, or between faces");
    edges.push_back({{"edge", edge.solid->edgeNames()[edge.id - 1]}, {"samples", continuityJson(edge.solid->edgeContinuity(edge.id, samples))}});
  }
  return {{"kind", "continuity"}, {"edges", std::move(edges)}};
}

Json deviationMeasure(const Json& params, const std::function<kernel::Pick(const Json&)>& pickOf) {
  const kernel::Pick target = pickOf(params.at("entity"));
  if (target.kind != kernel::EntityKind::Face || target.solid == nullptr) throw std::invalid_argument("a deviation is measured from a face");
  const Json references = params.value("references", Json());
  if (!references.is_array() || references.empty()) throw std::invalid_argument("a deviation is measured to one reference or more");
  std::vector<kernel::Pick> picks;
  for (const Json& reference : references) picks.push_back(pickOf(reference));
  double deflection = params.value("deflection", 0.0);
  if (!(deflection > 0.0)) deflection = std::max(1e-3, std::sqrt(target.solid->faceGeometry(target.id).area) / 60.0);
  const auto found = kernel::measureDeviation(target, picks, deflection);
  return {{"kind", "deviation"}, {"positions", found.positions}, {"triangles", found.triangles}, {"distances", found.distances}, {"signed", found.isSigned}};
}

Json curvatureMeasure(const kernel::Pick& entity, const Json& params) {
  if (entity.kind == kernel::EntityKind::Edge && (entity.solid != nullptr || entity.curve != nullptr)) {
    const auto samples = static_cast<std::size_t>(std::clamp(params.value("samples", 40), 2, 5000));
    std::vector<kernel::CurvatureSample> found;
    if (entity.solid != nullptr) {
      found = entity.solid->edgeCurvature(entity.id, samples);
    } else {
      const auto count = static_cast<std::uint32_t>(entity.curve->edgeNames().size());
      for (std::uint32_t edge = entity.id != 0 ? entity.id : 1; edge <= (entity.id != 0 ? entity.id : count); ++edge) {
        const auto part = entity.curve->edgeCurvature(edge, samples);
        found.insert(found.end(), part.begin(), part.end());
      }
    }
    return {{"kind", "edge"}, {"samples", samplesJson(found)}};
  }
  if (entity.kind == kernel::EntityKind::Face && entity.solid != nullptr && params.contains("section")) {
    const Json& section = params.at("section");
    const auto samples = static_cast<std::size_t>(std::clamp(params.value("samples", 40), 2, 5000));
    const auto normal = section.at("normal").get<std::array<double, 3>>();
    Json pieces = Json::array();
    for (const auto& piece : entity.solid->sectionCurvature(entity.id, normal, section.value("offset", 0.0), section.at("spacing").get<double>(), samples)) {
      pieces.push_back(samplesJson(piece));
    }
    return {{"kind", "sections"}, {"sections", std::move(pieces)}};
  }
  if (entity.kind == kernel::EntityKind::Face && entity.solid != nullptr) {
    double deflection = params.value("deflection", 0.0);
    if (!(deflection > 0.0)) deflection = std::max(1e-3, std::sqrt(entity.solid->faceGeometry(entity.id).area) / 60.0);
    const auto face = entity.solid->faceCurvature(entity.id, deflection);
    return {{"kind", "face"},       {"positions", face.positions}, {"normals", face.normals}, {"triangles", face.triangles}, {"gaussian", face.gaussian},
            {"mean", face.mean},    {"minimum", face.minimum},     {"maximum", face.maximum}};
  }
  throw std::invalid_argument("a curvature is analysed on an edge, a curve or a face");
}

}  // namespace model
