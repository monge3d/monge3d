// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

#include <algorithm>
#include <array>
#include <cmath>
#include <numbers>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

#include "drawing_model.hpp"
#include "kernel/drawing.hpp"
#include "model/document.hpp"

namespace model {

namespace {

using Vector = std::array<double, 3>;

struct StandardView {
  const char* name;
  kernel::ViewAxes axes;
};

// Must match `VIEW_ORIENTATIONS` of the interface.
const std::array<StandardView, 8>& standardViews() {
  static const double s2 = std::sqrt(0.5);
  static const double s6 = 1.0 / std::sqrt(6.0);
  static const double s3 = std::numbers::sqrt3;
  static const std::array<StandardView, 8> views{{
      {"top", {{1.0, 0.0, 0.0}, {0.0, 1.0, 0.0}}},
      {"front", {{1.0, 0.0, 0.0}, {0.0, 0.0, 1.0}}},
      {"right", {{0.0, 1.0, 0.0}, {0.0, 0.0, 1.0}}},
      {"back", {{-1.0, 0.0, 0.0}, {0.0, 0.0, 1.0}}},
      {"left", {{0.0, -1.0, 0.0}, {0.0, 0.0, 1.0}}},
      {"bottom", {{1.0, 0.0, 0.0}, {0.0, -1.0, 0.0}}},
      {"isometric", {{s2, s2, 0.0}, {-s6, s6, 2.0 * s6}}},
      {"trimetric", {{s3 / 2.0, 0.5, 0.0}, {-0.25, s3 / 4.0, s3 / 2.0}}},
  }};
  return views;
}

Vector vectorParam(const Json& given, const char* what) {
  if (!given.is_array() || given.size() != 3 || !given[0].is_number() || !given[1].is_number() || !given[2].is_number()) {
    throw std::invalid_argument(std::string("the ") + what + " of a view is [x, y, z]");
  }
  return {given[0].get<double>(), given[1].get<double>(), given[2].get<double>()};
}

double dot(const Vector& a, const Vector& b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }

Vector normalized(const Vector& v, const char* what) {
  const double length = std::sqrt(dot(v, v));
  if (length < 1e-9) {
    throw std::invalid_argument(what);
  }
  return {v[0] / length, v[1] / length, v[2] / length};
}

const char* categoryOf(const kernel::ProjectedCurve& curve) {
  switch (curve.kind) {
    case kernel::LineKind::Sharp:
      return curve.visible ? "visibleSharp" : "hiddenSharp";
    case kernel::LineKind::Smooth:
      return curve.visible ? "visibleSmooth" : "hiddenSmooth";
    case kernel::LineKind::Silhouette:
      break;
  }
  return curve.visible ? "visibleSilhouette" : "hiddenSilhouette";
}

Json describeCurve(const kernel::ProjectedCurve& curve) {
  Json described = {{"start", curve.start}, {"end", curve.end}, {"length", curve.length}};
  switch (curve.type) {
    case kernel::ProjectedCurve::Type::Line:
      described["type"] = "line";
      break;
    case kernel::ProjectedCurve::Type::Circle:
      described["type"] = "circle";
      described["center"] = curve.center;
      described["radius"] = curve.radius;
      described["startAngle"] = curve.startAngle;
      described["endAngle"] = curve.endAngle;
      break;
    case kernel::ProjectedCurve::Type::Ellipse:
      described["type"] = "ellipse";
      described["center"] = curve.center;
      described["majorRadius"] = curve.radius;
      described["minorRadius"] = curve.minorRadius;
      described["rotation"] = curve.rotation;
      described["startAngle"] = curve.startAngle;
      described["endAngle"] = curve.endAngle;
      break;
    case kernel::ProjectedCurve::Type::Polyline:
      described["type"] = "polyline";
      described["points"] = curve.points;
      break;
  }
  return described;
}

}  // namespace

kernel::ViewAxes drawing::viewAxes(const Json& view) {
  if (view.is_string()) {
    for (const StandardView& standard : standardViews()) {
      if (view.get<std::string>() == standard.name) {
        return standard.axes;
      }
    }
    throw std::invalid_argument("unknown view " + view.get<std::string>());
  }
  if (!view.is_object() || !view.contains("direction") || !view.contains("up")) {
    throw std::invalid_argument("a view is the name of a standard view, or a direction and an up vector");
  }
  const Vector direction = normalized(vectorParam(view["direction"], "direction"), "the direction of a view is not a direction");
  Vector up = vectorParam(view["up"], "up");
  const double along = dot(up, direction);
  up = normalized({up[0] - along * direction[0], up[1] - along * direction[1], up[2] - along * direction[2]},
                  "the up vector of a view must not be along its direction");
  // The eye looks along right x up.
  const Vector right{up[1] * -direction[2] - up[2] * -direction[1], up[2] * -direction[0] - up[0] * -direction[2],
                     up[0] * -direction[1] - up[1] * -direction[0]};
  return {right, up};
}

Json Document::project(const Json& params) const {
  exact();
  const kernel::ViewAxes axes = drawing::viewAxes(params.at("view"));
  const Json options = params.value("options", Json::object());
  if (!options.is_object()) {
    throw std::invalid_argument("the options of a view are an object");
  }
  const kernel::ProjectionOptions chosen{options.value("hidden", false), options.value("smooth", false)};
  std::vector<const Body*> shown;
  if (params.contains("bodies")) {
    if (!params["bodies"].is_array()) {
      throw std::invalid_argument("bodies is a list of body names");
    }
    for (const Json& name : params["bodies"]) {
      if (!name.is_string() && !(name.is_number_integer() && name.get<std::int64_t>() > 0)) {
        throw std::invalid_argument("a body is named by a string, or by a number that is a feature id: " + name.dump());
      }
      const std::string wanted = name.is_string() ? name.get<std::string>() : std::to_string(name.get<std::uint32_t>());
      const auto found = std::find_if(bodies_.begin(), bodies_.end(), [&](const Body& body) { return body.name == wanted; });
      if (found == bodies_.end()) {
        throw std::invalid_argument("there is no body " + wanted);
      }
      if (std::find(shown.begin(), shown.end(), &*found) != shown.end()) {
        throw std::invalid_argument("the body " + wanted + " is listed twice");
      }
      shown.push_back(&*found);
    }
  } else {
    for (const Body& body : bodies_) {
      shown.push_back(&body);
    }
  }
  for (const Body* body : shown) {
    if (body->solid.stats().faces == 0) {
      throw std::invalid_argument("the body " + body->name + " has no geometry to project");
    }
  }
  return drawing::project(shown, {}, axes, chosen);
}

Json drawing::project(std::span<const Body* const> shown, std::span<const Json> occurrences, const kernel::ViewAxes& axes,
                      const kernel::ProjectionOptions& chosen) {
  std::vector<const kernel::Solid*> solids;
  solids.reserve(shown.size());
  for (const Body* body : shown) {
    solids.push_back(&body->solid);
  }
  return describeProjection(kernel::project(solids, axes, chosen), shown, occurrences, axes);
}

Json drawing::describeProjection(const kernel::Projection& projection, std::span<const Body* const> shown, std::span<const Json> occurrences,
                                 const kernel::ViewAxes& axes) {
  const auto seenThrough = [&](std::size_t solid, Json reference) {
    if (solid < occurrences.size() && !occurrences[solid].empty()) {
      return Json{{"occurrence", occurrences[solid]}, {"ref", std::move(reference)}};
    }
    return reference;
  };

  std::vector<std::vector<std::string>> edgeNames(shown.size());
  std::vector<std::vector<std::string>> faceNames(shown.size());
  Json curves = Json::object();
  for (const char* category : {"visibleSharp", "hiddenSharp", "visibleSmooth", "hiddenSmooth", "visibleSilhouette", "hiddenSilhouette"}) {
    curves[category] = Json::array();
  }
  for (const kernel::ProjectedCurve& curve : projection.curves) {
    Json described = describeCurve(curve);
    const std::string& body = shown[curve.solid]->name;
    if ((curve.kind == kernel::LineKind::Silhouette ? curve.face : curve.edge) == 0) {
      // Made by the cut of a section view: nothing of the model to name.
      described["source"] = nullptr;
    } else if (curve.kind == kernel::LineKind::Silhouette) {
      auto& names = faceNames[curve.solid];
      if (names.empty()) {
        names = shown[curve.solid]->solid.faceNames();
      }
      described["source"] = {{"silhouette", {{"face", seenThrough(curve.solid, {{"type", "face"}, {"name", names.at(curve.face - 1)}, {"body", body}})}}}};
    } else {
      auto& names = edgeNames[curve.solid];
      if (names.empty()) {
        names = shown[curve.solid]->solid.edgeNames();
      }
      described["source"] = seenThrough(curve.solid, {{"type", "edge"}, {"name", names.at(curve.edge - 1)}, {"body", body}});
    }
    curves[categoryOf(curve)].push_back(std::move(described));
  }
  return {{"curves", std::move(curves)},
          {"bounds", {{"min", projection.low}, {"max", projection.high}}},
          {"right", axes.right},
          {"up", axes.up},
          {"tolerance", kernel::polylineTolerance}};
}

}  // namespace model
