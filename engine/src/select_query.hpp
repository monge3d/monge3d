// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

#include "model/document.hpp"

namespace model {

// `select.query`: the faces, edges or bodies of `bodies` that meet every condition of `params`.
Json selectQuery(const Document& document, const std::vector<Body>& bodies, const Json& params);

// `select.chain`: the edges chained to the seed edges of `params`, by the ids `select.query` gives.
Json selectChain(const std::vector<Body>& bodies, const Json& params);

// `select.nearest`: the name of the one face or edge of `bodies` that a point, with a normal or
// the ends of the edge, designates within a tolerance.
Json selectNearest(const std::vector<Body>& bodies, const Json& params);

}  // namespace model
