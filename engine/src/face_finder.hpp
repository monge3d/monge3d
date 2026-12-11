// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

#include "kernel/solid.hpp"
#include "model/document.hpp"

#include <array>
#include <cstdint>
#include <span>
#include <string>
#include <vector>

namespace model {

// Face Finder: the faces of a body bearing a geometric relation to faces selected on it. Related
// faces: coplanar, coaxial, tangent, coplanarAxes, equalRadius, symmetric, offset; clones:
// exactMatch, looseMatch.
const std::vector<std::string>& finderRelations();

struct FinderOptions {
  // Symmetric is about the three planes of this frame through `origin`.
  std::array<double, 3> origin{};
  std::array<std::array<double, 3>, 3> axes{{{1.0, 0.0, 0.0}, {0.0, 1.0, 0.0}, {0.0, 0.0, 1.0}}};
  double distance = 1e-3;
  // Radians.
  double angle = 1e-4;
};

// From a rule or a query: `reference` {origin, x, y, normal}, `tolerance` (length), `angleTolerance` (degrees).
FinderOptions finderOptionsOf(const Json& params);

// The faces other than the seeds bearing `relation` to one seed at least, ascending.
std::vector<std::uint32_t> relatedFaces(const kernel::Solid& solid, std::span<const std::uint32_t> seeds, const std::string& relation,
                                        const FinderOptions& options);

// The same for each relation, in their order, the faces of the body measured once.
std::vector<std::vector<std::uint32_t>> relatedFaces(const kernel::Solid& solid, std::span<const std::uint32_t> seeds,
                                                     std::span<const std::string> relations, const FinderOptions& options);

// `select.related`: for faces given by document id, the faces related to them, relation by relation.
Json selectRelated(const std::vector<Body>& bodies, const Json& params);

}  // namespace model
