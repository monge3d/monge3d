// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

// Crosshatch and Area Fill, kept as annotations of the kinds `crosshatch` and `areaFill`:
// see "Crosshatch and area fill" in protocol/README.md. Private to the engine.

#include <array>
#include <cstdint>
#include <functional>
#include <map>
#include <memory>
#include <optional>
#include <string>
#include <vector>

#include "drawing_export.hpp"
#include "drawing_model.hpp"

namespace model::drawing {

// What the session gives of the views a region is found in, for one request.
struct ViewCurves {
  // `drawingView.curves` of a view: its curves laid on its sheet.
  std::function<Json(std::uint32_t view)> of;
  // By view, its curves as segments and the loops they close, worked out once a request and shared by its hatches.
  struct Prepared;
  mutable std::map<std::uint32_t, std::shared_ptr<Prepared>> cache;
  // The loops each hatch was last found with, in millimetres of its view: neither saved nor undone.
  std::map<std::string, Json>* memory = nullptr;
  // False for a preview, which reads the memory without writing it.
  bool remember = true;
};

bool hatchKind(const std::string& kind);
// As the annotations do with theirs: an annotation of a hatch kind made from `params`, or `before` changed by them.
Json madeHatch(const Json& drawing, const Json& params, const ViewCurves* curves, const Json* before);
// Laid on its sheet, with the items that draw it and its `box`. `islands` are the boxes [x0, y0, x1, y1]
// of what else is drawn on the sheet: those wholly inside the region, merged where they overlap, are left
// unhatched, as text islands.
Json laidHatch(const Json& drawing, const Json& annotation, const ViewCurves* curves, const std::vector<std::array<double, 4>>& islands);
void checkHatch(const Json& drawing, const Json& annotation);

namespace hatching {
using Flat = std::array<double, 2>;
using Loop = std::vector<Flat>;
// The curves of a view as `drawingView.curves` gives them (lines, circles, ellipses, polylines), as
// segments, conics within `tolerance` of their chords.
std::vector<std::array<Flat, 2>> segmentsOf(const std::vector<Json>& curves, double tolerance);
// The region about `seed` the segments bound: the smallest closed loop around it, then the outer loop
// of each set of segments, apart from it, that lies inside it and in no other loop there: the holes.
// Empty when no closed loop is around the seed.
std::vector<Loop> regionAround(const std::vector<std::array<Flat, 2>>& segments, const Flat& seed);
// The region the segments bound by themselves: the outer loop of each set of them joined end to end.
std::vector<Loop> regionOf(const std::vector<std::array<Flat, 2>>& segments);
// Lines `angle` degrees from x on a grid through the origin, `spacing` apart and moved `offset` along the
// grid, inside the loops by the even-odd rule.
std::vector<std::array<Flat, 2>> hatchLines(const std::vector<Loop>& loops, double spacing, double angle, double offset);
// The loops cut into trapezoids, which together fill them by the even-odd rule.
std::vector<Loop> trapezoids(const std::vector<Loop>& loops);
bool inside(const std::vector<Loop>& loops, const Flat& point);
// What the loops enclose by the even-odd rule, by the shoelace formula, each loop counted by how deep it lies.
double areaOf(const std::vector<Loop>& loops);
// The box [x0, y0, x1, y1] round the text of a dimension laid out, turned with it; none without a text.
std::optional<std::array<double, 4>> textBox(const Json& dimension);
}  // namespace hatching

}  // namespace model::drawing
