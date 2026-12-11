// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "kernel_internal.hpp"

#include <BRepBndLib.hxx>
#include <BRepExtrema_DistShapeShape.hxx>
#include <BRep_Tool.hxx>
#include <Bnd_Box.hxx>
#include <TopExp.hxx>
#include <TopoDS.hxx>
#include <algorithm>
#include <cmath>

namespace kernel {

using namespace detail;

namespace {

// Bounds from the geometry, not from a triangulation, which can lie inside a curved face.
bool outOfReach(const TopoDS_Shape& shape, const gp_Pnt& point, double within) {
  Bnd_Box box;
  BRepBndLib::Add(shape, box, false);
  box.Enlarge(within);
  return box.IsVoid() || box.IsOut(point);
}

}  // namespace

std::vector<Solid::FaceNear> Solid::facesNear(const std::array<double, 3>& point, double within) const {
  const auto candidates = guarded("facesNear", [&] {
    const gp_Pnt from = toPnt(point);
    TopTools_IndexedMapOfShape faces;
    TopExp::MapShapes(impl_->shape, TopAbs_FACE, faces);
    const TopoDS_Vertex probe = BRepBuilderAPI_MakeVertex(from).Vertex();
    std::vector<FaceNear> near;
    for (int id = 1; id <= faces.Extent(); ++id) {
      if (outOfReach(faces(id), from, within)) {
        continue;
      }
      BRepExtrema_DistShapeShape distance(probe, faces(id));
      if (distance.IsDone() && distance.NbSolution() > 0 && distance.Value() <= within) {
        near.push_back({static_cast<std::uint32_t>(id), distance.Value(), toArray(distance.PointOnShape2(1).XYZ()), {}});
      }
    }
    return near;
  });
  std::vector<FaceNear> found = candidates;
  for (FaceNear& face : found) {
    try {
      face.normal = nearestOnFace(face.face, point).normal;
    } catch (const std::runtime_error&) {
      face.normal = {0.0, 0.0, 0.0};
    }
  }
  return found;
}

std::vector<Solid::EdgeNear> Solid::edgesNear(const std::array<double, 3>& point, double within) const {
  return guarded("edgesNear", [&] {
    const gp_Pnt from = toPnt(point);
    TopTools_IndexedMapOfShape edges;
    TopExp::MapShapes(impl_->shape, TopAbs_EDGE, edges);
    TopTools_IndexedDataMapOfShapeListOfShape faces;
    TopExp::MapShapesAndAncestors(impl_->shape, TopAbs_EDGE, TopAbs_FACE, faces);
    // A seam is where a periodic face closes on itself: other modelers have none to record.
    const auto seam = [&](const TopoDS_Edge& edge) {
      const int index = faces.FindIndex(edge);
      return index > 0 && std::any_of(faces(index).begin(), faces(index).end(), [&](const TopoDS_Shape& face) { return BRep_Tool::IsClosed(edge, TopoDS::Face(face)); });
    };
    const TopoDS_Vertex probe = BRepBuilderAPI_MakeVertex(from).Vertex();
    std::vector<EdgeNear> near;
    for (int id = 1; id <= edges.Extent(); ++id) {
      const TopoDS_Edge edge = TopoDS::Edge(edges(id));
      if (BRep_Tool::Degenerated(edge) || outOfReach(edge, from, within)) {
        continue;
      }
      BRepExtrema_DistShapeShape distance(probe, edge);
      if (!distance.IsDone() || distance.NbSolution() < 1 || distance.Value() > within || seam(edge)) {
        continue;
      }
      TopoDS_Vertex first;
      TopoDS_Vertex last;
      TopExp::Vertices(edge, first, last, true);
      EdgeNear found{static_cast<std::uint32_t>(id), distance.Value(), toArray(distance.PointOnShape2(1).XYZ()), {}, {}, false};
      if (!first.IsNull() && !last.IsNull()) {
        found.start = toArray(BRep_Tool::Pnt(first).XYZ());
        found.end = toArray(BRep_Tool::Pnt(last).XYZ());
        found.closed = first.IsSame(last);
      }
      near.push_back(found);
    }
    return near;
  });
}

}  // namespace kernel
