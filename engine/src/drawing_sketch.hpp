// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

// The sketches of a drawing, one for a sheet or for a view, as the drawing stores them under
// `sketches`: see "Sketches of a drawing" in protocol/README.md. Private to the engine.

#include "drawing_model.hpp"

namespace model::drawing {

// Replaces the sketch of the sheet or view `params` names by the one it gives, solved with its
// references to the edges of the view found again; an empty one takes the sketch away. `outcome`
// is {solved, dof, failed, redundant}. Returns the drawing changed, or throws, the drawing untouched.
Json setSketch(Json drawing, const Json& params, const Resolver& resolve, Json& outcome);
// The sketches of the drawing, or of one sheet, solved again with their references found anew and
// laid on their sheets with the display items that draw them.
Json laySketches(const Json& drawing, const Json& params, const Resolver& resolve);
// The closed loop that the lines and arcs `ids` of the sketch of `view` make, or a circle alone, as
// stored (solved when last set), sampled as points of the view at full scale. Throws when they close
// no single loop.
Json sketchBoundary(const Json& drawing, std::uint32_t view, const Json& ids);
// The break-outs given, each that names curves of the view's sketch (`sketch`) bounded by their loop.
Json withSketchBoundaries(const Json& drawing, std::uint32_t view, Json breakOuts);
// The curves of the sketch of `view` as `drawingView.curves` gives curves, on the sheet, each with
// `source` `{sketch: id}`: crosshatches find regions in them.
Json sketchCurvesOf(const Json& drawing, std::uint32_t view, const Resolver& resolve);
// Drops the sketches of sheets and views that are gone.
Json dropOrphanSketches(Json drawing);
void checkSketches(const Json& drawing);
// A dimension of a drawing sketch laid out as a drawing dimension of `type` (`aligned`, `horizontal`,
// `vertical`, `perpendicular`, `radius`, `diameter` or `angular`) between `refs` on the sheet, its text
// at `cursor`; a `reference` dimension is written in parentheses.
Json laySketchDimension(const std::string& type, const std::vector<Primitive>& refs, const std::array<double, 2>& cursor, const Frame& frame, bool reference);

}  // namespace model::drawing
