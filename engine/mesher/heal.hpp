// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

#include <string>
#include <vector>

#include <TopoDS_Shape.hxx>

namespace mesher {

struct Healed {
  // The original when no step changed it.
  TopoDS_Shape shape;
  bool changed = false;
  // Starts with "unchanged" when no step changed it; otherwise faces and edges before and after, and the steps.
  std::string what;
};

// A copy of `shape` for the mesher alone: the closed solid oriented, faces of one surface merged,
// edges and strip faces under `tolerance` dropped, wires fixed. A step is kept only when it leaves as
// many solids, no more faults and the volume within 0.1 %, and keeps every face of `keep` (ranks from
// 1 in `TopExp::MapShapes` order), which are never merged either. Never throws.
// Returns within `seconds` when positive, with the steps kept so far and the step stopped named in
// `what`; that step may go on running on a thread of its own.
Healed heal(const TopoDS_Shape& shape, double tolerance, const std::vector<int>& keep, double seconds = 0);

// A copy of `shape` whose degenerated edges Netgen takes for points. It divides a closed edge, reading a
// 3D curve a degenerated edge has not, unless the edge measures under 1e-10 x its box's diagonal along
// its curve on the face; the collapsed side of a spline patch may spread wider, within its vertex's
// tolerance. Such a side's poles are put on the vertex. Faces keep their order. Never throws.
Healed collapseSides(const TopoDS_Shape& shape);

}  // namespace mesher
