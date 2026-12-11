// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

// PMI: dimensions, hole callouts, datum feature symbols, feature control frames, notes and surface finish symbols on the 3D model, each laid on its annotation plane. See "PMI" in protocol/README.md.

#include <array>
#include <functional>
#include <optional>
#include <string>
#include <vector>

#include <nlohmann/json.hpp>

#include "kernel/solid.hpp"

namespace model {

class PartView;

namespace drawing {
struct Frame;
}

namespace pmi {

using Json = nlohmann::json;

// A PMI in its stored form, its name trimmed; throws when it is not one. Its references, plane
// and origin are checked for their form only: whether they measure is `lay`'s business.
Json checked(const Json& pmi);

// Where a request is made from: the direction the camera looks along and its up direction.
struct Looking {
  std::array<double, 3> direction{0.0, 0.0, -1.0};
  std::array<double, 3> up{0.0, 1.0, 0.0};
};
Looking lookingFrom(const Json& value);

// A PMI measured on the part as it is now and laid on its plane. A request without a `plane` is
// inferred: the type of a `rapid` one from its references, the candidate planes from the geometry,
// the WCS and the view, the `alternate`-th taken, and an `origin` when it has none. A datum feature
// symbol or a feature control frame is laid on a leader to its first face, or attached to the PMI
// dimension of `kept` it names; `laid.items` is what a drawing draws it with. A note or a surface
// finish symbol is on a leader to a face or an edge, or on none. `kept` is every PMI of the part (a datum letter must not repeat). Throws if one is not found.
Json lay(const Json& pmi, const PartView& view, const kernel::Frame& wcs, const Looking& looking, const Json& kept);

// What a PMI laid out by `lay` is drawn with when it is retained: its plane, origin, layout and value.
Json lastOf(const Json& laid);

// The PMI of the part laid out on it as it is now. One whose reference or dimension is gone is retained:
// listed with `retained`, the reason, and the plane, origin, layout and value of its `last` layout; without
// one, it is listed with `error` and not drawn. `kept` is the PMI with the `last` layout of each one laid out,
// `changed` whether that differs from what the part has.
struct Listing {
  Json pmi;
  Json kept;
  bool changed = false;
};
Listing listed(const Json& kept, const PartView& view, const kernel::Frame& wcs);

// Where a point of the part is in the drawing that shows it.
using Place = std::function<std::array<double, 3>(const std::array<double, 3>&)>;

// The PMI of `listing` (as `listed` gives it) a drawing view inherits, drawn on its sheet: `filter` "modelView" keeps
// those shown in a model view (a standard view or one of `named`, the views the part keeps) seen from where the view
// is seen, "parallel" all of them; either way only those whose plane is square to the view, others being left out.
// A retained PMI is left out. Each is {name, type, items}, items as a sheet draws them, at the scale of the view; a
// text keeps the box it covers but reads from the sheet. `place` takes the part where the drawing shows it.
Json inherited(const Json& listing, const Json& named, const std::string& filter, const drawing::Frame& frame, const Place& place, double thin);

// The PMI of `listing` (as `listed` gives it) as STEP AP242 carries them, on the bodies of `view` in their order:
// dimensions (an angle, a thickness or an ordinate as a distance, an arc length as a length), datum feature symbols
// and feature control frames, with their planes and the lines they are drawn with. `left` counts those left out:
// notes, surface finish symbols, chamfer dimensions, hole callouts, retained PMI, and a dimension along an axis of
// its plane on one edge, which the file has no meaning for.
std::vector<kernel::StepPmi> forStep(const Json& listing, const PartView& view, std::size_t& left);

// What `pmi.lay` takes for a PMI read from a STEP file, `reference` giving the reference of a target, with its
// `plane` and `origin` when the file places it; nothing when it is not one a part keeps.
std::optional<Json> fromStep(const kernel::StepPmi& read, const std::function<Json(const kernel::StepPmiTarget&)>& reference);

}  // namespace pmi
}  // namespace model
