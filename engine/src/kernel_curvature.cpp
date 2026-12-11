// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "kernel_internal.hpp"

#include <BRepAdaptor_Curve.hxx>
#include <BRepAlgoAPI_Section.hxx>
#include <BRepBndLib.hxx>
#include <BRepAdaptor_Surface.hxx>
#include <BRepBuilderAPI_Copy.hxx>
#include <BRepLProp_CLProps.hxx>
#include <BRepLProp_SLProps.hxx>
#include <BRepMesh_IncrementalMesh.hxx>
#include <BRepTools.hxx>
#include <BRep_Tool.hxx>
#include <GCPnts_UniformAbscissa.hxx>
#include <Geom2d_Curve.hxx>
#include <TopExp.hxx>
#include <TopTools_IndexedDataMapOfShapeListOfShape.hxx>
#include <TopTools_MapOfShape.hxx>
#include <Bnd_Box.hxx>
#include <Poly_Triangulation.hxx>
#include <ShapeAnalysis_Surface.hxx>
#include <TopExp_Explorer.hxx>
#include <TopoDS.hxx>
#include <gp_Pln.hxx>
#include <algorithm>
#include <cmath>
#include <numbers>

namespace kernel {

using namespace detail;

namespace {

std::vector<double> evenParameters(const BRepAdaptor_Curve& curve, std::size_t samples) {
  const std::size_t count = std::clamp<std::size_t>(samples, 2, 5000);
  std::vector<double> parameters;
  const GCPnts_UniformAbscissa spaced(curve, static_cast<int>(count), 1e-7);
  if (spaced.IsDone() && spaced.NbPoints() >= 2) {
    for (int index = 1; index <= spaced.NbPoints(); ++index) parameters.push_back(spaced.Parameter(index));
  } else {
    for (std::size_t index = 0; index < count; ++index) {
      parameters.push_back(curve.FirstParameter() + (curve.LastParameter() - curve.FirstParameter()) * static_cast<double>(index) / static_cast<double>(count - 1));
    }
  }
  return parameters;
}

std::vector<CurvatureSample> sampleCurvature(const TopoDS_Edge& edge, std::size_t samples) {
  const BRepAdaptor_Curve curve(edge);
  const std::vector<double> parameters = evenParameters(curve, samples);
  BRepLProp_CLProps props(curve, 2, 1e-9);
  std::vector<CurvatureSample> found;
  found.reserve(parameters.size());
  for (const double parameter : parameters) {
    props.SetParameter(parameter);
    CurvatureSample sample;
    sample.point = toArray(props.Value().XYZ());
    if (props.IsTangentDefined()) {
      sample.curvature = props.Curvature();
      if (sample.curvature > 1e-12) {
        gp_Pnt centre;
        props.CentreOfCurvature(centre);
        const gp_Vec towards(props.Value(), centre);
        if (towards.Magnitude() > 0.0) sample.normal = toArray(towards.Normalized().XYZ());
      } else {
        sample.curvature = 0.0;
      }
    }
    found.push_back(sample);
  }
  return found;
}

// A face along an edge, with the edge as that face holds it: a seam is held twice by one face.
struct Side {
  TopoDS_Face face;
  TopoDS_Edge edge;
};

std::vector<Side> sidesOf(const TopTools_IndexedDataMapOfShapeListOfShape& ancestors, const TopoDS_Edge& edge) {
  std::vector<Side> sides;
  const int index = ancestors.FindIndex(edge);
  if (index == 0) return sides;
  TopTools_MapOfShape seen;
  for (const TopoDS_Shape& face : ancestors(index)) {
    if (!seen.Add(face)) continue;
    for (TopExp_Explorer edges(face, TopAbs_EDGE); edges.More(); edges.Next()) {
      if (edges.Current().IsSame(edge)) sides.push_back({TopoDS::Face(face), TopoDS::Edge(edges.Current())});
    }
  }
  return sides;
}

struct SideReading {
  gp_Pnt point;
  gp_Dir outward;
  double sectional = 0.0;
  double gaussian = 0.0;
  double mean = 0.0;
  double absolute = 0.0;
};

class SideReader {
 public:
  explicit SideReader(const Side& side) : face_(side.face), surface_(side.face), props_(surface_, 2, 1e-9) {
    double first = 0.0, last = 0.0;
    pcurve_ = BRep_Tool::CurveOnSurface(side.edge, side.face, first, last);
    double u0 = 0.0, u1 = 0.0, v0 = 0.0, v1 = 0.0;
    BRepTools::UVBounds(side.face, u0, u1, v0, v1);
    middle_ = gp_Pnt2d((u0 + u1) / 2.0, (v0 + v1) / 2.0);
  }

  // `tangent` is that of the edge at `onEdge`, the point of parameter `t`.
  SideReading read(double t, const gp_Pnt& onEdge, const gp_Vec& tangent) {
    gp_Pnt2d uv;
    if (!pcurve_.IsNull()) {
      uv = pcurve_->Value(t);
    } else {
      if (projector_.IsNull()) projector_ = new ShapeAnalysis_Surface(BRep_Tool::Surface(face_, location_));
      uv = projector_->ValueOfUV(onEdge.Transformed(location_.Transformation().Inverted()), 1e-7);
    }
    for (int attempt = 0; attempt < 4; ++attempt) {
      props_.SetParameters(uv.X(), uv.Y());
      if (props_.IsCurvatureDefined()) break;
      uv = gp_Pnt2d(uv.XY() + (middle_.XY() - uv.XY()) * (attempt == 0 ? 1e-6 : 1e-3 * attempt));
    }
    SideReading reading;
    reading.point = props_.Value();
    const bool reversed = face_.Orientation() == TopAbs_REVERSED;
    if (props_.IsNormalDefined()) reading.outward = reversed ? props_.Normal().Reversed() : props_.Normal();
    if (!props_.IsCurvatureDefined()) return reading;
    const double high = props_.MaxCurvature();
    const double low = props_.MinCurvature();
    const double sign = reversed ? 1.0 : -1.0;
    double across = (high + low) / 2.0;
    const gp_Vec square = gp_Vec(reading.outward).Crossed(tangent);
    if (square.Magnitude() > 1e-12 && !props_.IsUmbilic()) {
      gp_Dir most, least;
      props_.CurvatureDirections(most, least);
      const double cosine = square.Normalized().Dot(gp_Vec(most));
      across = high * cosine * cosine + low * (1.0 - cosine * cosine);
    }
    reading.sectional = sign * across;
    reading.gaussian = high * low;
    reading.mean = sign * (high + low) / 2.0;
    reading.absolute = std::abs(high) + std::abs(low);
    return reading;
  }

 private:
  TopoDS_Face face_;
  BRepAdaptor_Surface surface_;
  BRepLProp_SLProps props_;
  Handle(Geom2d_Curve) pcurve_;
  Handle(ShapeAnalysis_Surface) projector_;
  TopLoc_Location location_;
  gp_Pnt2d middle_;
};

}  // namespace

std::vector<ContinuitySample> Solid::edgeContinuity(std::uint32_t edgeId, std::size_t samples) const {
  return guarded("edgeContinuity", [&] {
    const TopoDS_Edge edge = edgeById(impl_->shape, edgeId);
    TopTools_IndexedDataMapOfShapeListOfShape ancestors;
    TopExp::MapShapesAndAncestors(impl_->shape, TopAbs_EDGE, TopAbs_FACE, ancestors);
    const std::vector<Side> sides = sidesOf(ancestors, edge);
    if (sides.size() < 2) throw std::invalid_argument("the continuity of an edge is measured between two faces, and this edge borders one");
    if (BRep_Tool::Degenerated(edge)) throw std::invalid_argument("a degenerate edge has no continuity to measure");
    SideReader first(sides[0]);
    SideReader second(sides[1]);
    const BRepAdaptor_Curve curve(edge);
    std::vector<ContinuitySample> found;
    for (const double t : evenParameters(curve, samples)) {
      gp_Pnt onEdge;
      gp_Vec tangent;
      curve.D1(t, onEdge, tangent);
      const SideReading a = first.read(t, onEdge, tangent);
      const SideReading b = second.read(t, onEdge, tangent);
      ContinuitySample sample;
      sample.point = toArray(onEdge.XYZ());
      const gp_Vec sum = gp_Vec(a.outward) + gp_Vec(b.outward);
      sample.normal = toArray((sum.Magnitude() > 1e-9 ? gp_Dir(sum) : a.outward).XYZ());
      sample.gap = a.point.Distance(b.point);
      sample.angle = a.outward.Angle(b.outward) * 180.0 / std::numbers::pi;
      sample.sectional = {a.sectional, b.sectional};
      sample.gaussian = {a.gaussian, b.gaussian};
      sample.mean = {a.mean, b.mean};
      sample.absolute = {a.absolute, b.absolute};
      found.push_back(sample);
    }
    return found;
  });
}

std::vector<std::uint32_t> Solid::edgesBetween(std::span<const std::uint32_t> faceIds) const {
  return guarded("edgesBetween", [&] {
    TopTools_MapOfShape chosen;
    for (const std::uint32_t id : faceIds) chosen.Add(faceById(impl_->shape, id));
    TopTools_IndexedMapOfShape edges;
    TopExp::MapShapes(impl_->shape, TopAbs_EDGE, edges);
    TopTools_IndexedDataMapOfShapeListOfShape ancestors;
    TopExp::MapShapesAndAncestors(impl_->shape, TopAbs_EDGE, TopAbs_FACE, ancestors);
    std::vector<std::uint32_t> found;
    for (int index = 1; index <= edges.Extent(); ++index) {
      const int at = ancestors.FindIndex(edges(index));
      if (at == 0) continue;
      TopTools_MapOfShape among;
      for (const TopoDS_Shape& face : ancestors(at)) {
        if (chosen.Contains(face)) among.Add(face);
      }
      if (among.Extent() >= 2) found.push_back(static_cast<std::uint32_t>(index));
    }
    return found;
  });
}

std::vector<CurvatureSample> Solid::edgeCurvature(std::uint32_t edgeId, std::size_t samples) const {
  return guarded("edgeCurvature", [&] { return sampleCurvature(edgeById(impl_->shape, edgeId), samples); });
}

std::vector<CurvatureSample> Curve::edgeCurvature(std::uint32_t edgeId, std::size_t samples) const {
  return guarded("edgeCurvature", [&] {
    if (edgeId < 1 || edgeId > impl_->edges.size()) throw std::invalid_argument("unknown edge " + std::to_string(edgeId) + " of the curve");
    return sampleCurvature(impl_->edges[edgeId - 1], samples);
  });
}

FaceCurvature Solid::faceCurvature(std::uint32_t faceId, double deflection) const {
  return guarded("faceCurvature", [&] {
    if (!(deflection > 0.0)) throw std::invalid_argument("the deflection of a curvature mesh must be positive");
    // Meshed on a copy: the faces of the solid are shared with its copies and with the meshing threads.
    const TopoDS_Face face = TopoDS::Face(BRepBuilderAPI_Copy(faceById(impl_->shape, faceId), true, false).Shape());
    const BRepMesh_IncrementalMesh meshed(face, deflection, false, 0.3, false);
    TopLoc_Location location;
    const Handle(Poly_Triangulation) mesh = BRep_Tool::Triangulation(face, location);
    if (mesh.IsNull() || mesh->NbTriangles() == 0) throw std::runtime_error("the face could not be meshed for its curvature");
    const BRepAdaptor_Surface surface(face);
    const bool reversed = face.Orientation() == TopAbs_REVERSED;
    double u0 = 0.0, u1 = 0.0, v0 = 0.0, v1 = 0.0;
    BRepTools::UVBounds(face, u0, u1, v0, v1);
    const gp_Pnt2d middle((u0 + u1) / 2.0, (v0 + v1) / 2.0);
    Handle(ShapeAnalysis_Surface) projector;
    BRepLProp_SLProps props(surface, 2, 1e-9);
    FaceCurvature result;
    const int nodes = mesh->NbNodes();
    for (int index = 1; index <= nodes; ++index) {
      const gp_Pnt node = mesh->Node(index).Transformed(location.Transformation());
      gp_Pnt2d uv;
      if (mesh->HasUVNodes()) {
        uv = mesh->UVNode(index);
      } else {
        if (projector.IsNull()) projector = new ShapeAnalysis_Surface(BRep_Tool::Surface(face));
        uv = projector->ValueOfUV(node, 1e-7);
      }
      // At a pole the surface has no normal: the curvature is read a hair towards the middle of the face.
      for (int attempt = 0; attempt < 4; ++attempt) {
        props.SetParameters(uv.X(), uv.Y());
        if (props.IsCurvatureDefined()) break;
        uv = gp_Pnt2d(uv.XY() + (middle.XY() - uv.XY()) * (attempt == 0 ? 1e-6 : 1e-3 * attempt));
      }
      double low = 0.0;
      double high = 0.0;
      gp_Dir outward = props.IsNormalDefined() ? props.Normal() : gp_Dir(0.0, 0.0, 1.0);
      if (reversed) outward.Reverse();
      if (props.IsCurvatureDefined()) {
        // Curvatures of the surface are taken about its own normal; signed here against the outward one.
        const double sign = reversed ? 1.0 : -1.0;
        low = std::min(sign * props.MinCurvature(), sign * props.MaxCurvature());
        high = std::max(sign * props.MinCurvature(), sign * props.MaxCurvature());
      }
      result.positions.insert(result.positions.end(), {node.X(), node.Y(), node.Z()});
      result.normals.insert(result.normals.end(), {outward.X(), outward.Y(), outward.Z()});
      result.minimum.push_back(low);
      result.maximum.push_back(high);
      result.gaussian.push_back(low * high);
      result.mean.push_back((low + high) / 2.0);
    }
    for (int index = 1; index <= mesh->NbTriangles(); ++index) {
      int a = 0, b = 0, c = 0;
      mesh->Triangle(index).Get(a, b, c);
      if (reversed) std::swap(b, c);
      result.triangles.insert(result.triangles.end(), {static_cast<std::uint32_t>(a - 1), static_cast<std::uint32_t>(b - 1), static_cast<std::uint32_t>(c - 1)});
    }
    return result;
  });
}

std::vector<std::vector<CurvatureSample>> Solid::sectionCurvature(std::uint32_t faceId, const std::array<double, 3>& normal, double offset, double spacing,
                                                                  std::size_t samples) const {
  return guarded("sectionCurvature", [&] {
    const gp_Vec along(normal[0], normal[1], normal[2]);
    if (!(spacing > 0.0) || along.Magnitude() < 1e-12) throw std::invalid_argument("sections need a direction and a spacing greater than 0");
    const gp_Dir direction(along);
    const TopoDS_Face face = faceById(impl_->shape, faceId);
    Bnd_Box box;
    BRepBndLib::AddOptimal(face, box, false, false);
    double x0 = 0.0, y0 = 0.0, z0 = 0.0, x1 = 0.0, y1 = 0.0, z1 = 0.0;
    box.Get(x0, y0, z0, x1, y1, z1);
    double low = std::numeric_limits<double>::infinity();
    double high = -low;
    for (const double x : {x0, x1}) {
      for (const double y : {y0, y1}) {
        for (const double z : {z0, z1}) {
          const double level = gp_XYZ(x, y, z).Dot(direction.XYZ());
          low = std::min(low, level);
          high = std::max(high, level);
        }
      }
    }
    const double first = std::ceil((low - offset) / spacing);
    const double last = std::floor((high - offset) / spacing);
    if (last - first >= 500.0) throw std::invalid_argument("more than 500 sections cross the face: widen the spacing");
    std::vector<std::vector<CurvatureSample>> found;
    for (auto k = static_cast<long long>(first); k <= static_cast<long long>(last); ++k) {
      const gp_Pnt origin(direction.XYZ() * (offset + static_cast<double>(k) * spacing));
      // Without the approximation a freeform face yields a polyline, whose curvature reads 0.
      BRepAlgoAPI_Section section(face, gp_Pln(origin, direction), false);
      section.Approximation(true);
      section.Build();
      if (!section.IsDone()) continue;
      for (TopExp_Explorer edges(section.Shape(), TopAbs_EDGE); edges.More(); edges.Next()) {
        found.push_back(sampleCurvature(TopoDS::Edge(edges.Current()), samples));
      }
    }
    return found;
  });
}

}  // namespace kernel
