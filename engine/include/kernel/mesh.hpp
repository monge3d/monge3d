// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

#include <cstdint>
#include <vector>

namespace kernel {

// Display data for one solid. Vertices are never shared between faces, so a face
// is a contiguous run of triangles and an edge a contiguous polyline; the ranges
// are what ties a rendered primitive back to its topological entity.
struct Mesh {
  std::vector<float> positions;
  std::vector<float> normals;
  std::vector<std::uint32_t> indices;
  // Triplets: face id, first index, index count. A count of 0 is a face the
  // mesher could not triangulate: the body is drawn without it.
  std::vector<std::uint32_t> faceRanges;
  std::vector<float> edgePositions;
  // Triplets: edge id, first vertex, vertex count.
  std::vector<std::uint32_t> edgeRanges;
  // When the mesh is that of several bodies, one quadruplet for each: its first
  // face id, its number of faces, its first edge id, its number of edges.
  std::vector<std::uint32_t> bodyRanges;
};

// The chord error of a mesh is the larger of `linear` and `relative` times the
// diagonal of the solid's box; `angular`, in radians, bounds the turn between
// two facets.
struct MeshTolerance {
  double linear = 0.0;
  double relative = 0.0;
  double angular = 0.5;
};

}  // namespace kernel
