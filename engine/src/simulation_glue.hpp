// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

#include <TopoDS_Shape.hxx>

#include <cstddef>
#include <string>
#include <vector>

namespace protocol::simulation_glue {

struct FacePair {
  std::string source;
  std::string target;
};

// The faces of different solids that touch over some area: facing each other, within `distance` of each
// other at points inside both. `names[b]` names the faces of `solids[b]` by rank. On up to `threads` threads.
std::vector<FacePair> touchingFaces(const std::vector<TopoDS_Shape>& solids, const std::vector<std::vector<std::string>>& names, double distance,
                                    std::size_t threads = 1);

}  // namespace protocol::simulation_glue
