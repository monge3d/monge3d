// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "kernel_internal.hpp"

#include <BRepClass3d_SolidClassifier.hxx>
#include <IntCurvesFace_ShapeIntersector.hxx>
#include <gp_Lin.hxx>

#include <BRepBuilderAPI_Sewing.hxx>
#include <ShapeUpgrade_UnifySameDomain.hxx>
#include <gp_Pnt2d.hxx>
#include <algorithm>
#include <numbers>
#include <tuple>
#include <BRepAdaptor_CompCurve.hxx>
#include <BRepBuilderAPI_MakeEdge.hxx>
#include <BRepBuilderAPI_MakeWire.hxx>
#include <GCPnts_AbscissaPoint.hxx>
#include <Geom_BezierCurve.hxx>
#include <TColgp_Array1OfPnt.hxx>
#include <BRepBuilderAPI_MakeEdge.hxx>
#include <BRepBuilderAPI_MakeWire.hxx>
#include <GCPnts_AbscissaPoint.hxx>
#include <Geom_BezierCurve.hxx>
#include <TColgp_Array1OfPnt.hxx>
#include <BRepAdaptor_Curve.hxx>
#include <Geom_BSplineSurface.hxx>
#include <BRepBuilderAPI_GTransform.hxx>
#include <BRepTools.hxx>
#include <gp_Ax3.hxx>
#include <gp_GTrsf.hxx>
#include <gp_Mat.hxx>
#include <BRepBuilderAPI_Transform.hxx>
#include <BRepLib_FindSurface.hxx>
#include <BRepOffsetAPI_MakePipeShell.hxx>
#include <BRepOffsetAPI_ThruSections.hxx>
#include <BRepBuilderAPI_MakeVertex.hxx>
#include <BRepBuilderAPI_MakeFace.hxx>
#include <GeomLProp_SLProps.hxx>
#include <GeomConvert_ApproxSurface.hxx>
#include <TColgp_Array2OfPnt.hxx>
#include <TColStd_Array1OfInteger.hxx>
#include <TColStd_Array1OfReal.hxx>
#include <BRepTools_WireExplorer.hxx>
#include <GeomAPI_ProjectPointOnCurve.hxx>
#include <GeomConvert.hxx>
#include <gp_Quaternion.hxx>
#include <Extrema_LocateExtPC.hxx>
#include <GeomConvert_CompCurveToBSplineCurve.hxx>
#include <Geom_BSplineCurve.hxx>
#include <Geom_Plane.hxx>
#include <Geom_TrimmedCurve.hxx>
#include <BRepOffset_MakeOffset.hxx>
#include <TopoDS_Shell.hxx>

#include <BRepFill.hxx>
#include <BRepLib.hxx>
#include <ElSLib.hxx>
#include <Geom2dConvert.hxx>
#include <Geom2d_BSplineCurve.hxx>
#include <GeomAPI.hxx>
#include <GeomLib.hxx>
#include <Geom_CylindricalSurface.hxx>
#include <gp_Ax2d.hxx>
#include <gp_GTrsf2d.hxx>
#include <gp_Pln.hxx>
#include <ShapeAnalysis_Surface.hxx>
#include <ShapeBuild_ReShape.hxx>
#include <gp_Vec2d.hxx>

// Sheet bodies: faces that enclose no volume, held by the same class as solids.
namespace kernel {

using namespace detail;

namespace {

constexpr double offsetTolerance = 1e-6;

std::vector<TopoDS_Shape> shellsOf(const TopoDS_Shape& shape) {
  std::vector<TopoDS_Shape> shells;
  for (TopExp_Explorer shell(shape, TopAbs_SHELL); shell.More(); shell.Next()) {
    shells.push_back(shell.Current());
  }
  return shells;
}

// The normal of a face at a point of one of its edges, turned as the face is in its shell.
gp_Vec normalAlong(const TopoDS_Face& face, const TopoDS_Edge& edge, double at) {
  double first = 0.0;
  double last = 0.0;
  const Handle(Geom2d_Curve) trace = BRep_Tool::CurveOnSurface(edge, face, first, last);
  if (trace.IsNull()) {
    throw std::runtime_error("a sewn edge lies on no curve of its face");
  }
  const gp_Pnt2d uv = trace->Value(first + (last - first) * at);
  gp_Pnt point;
  gp_Vec du;
  gp_Vec dv;
  BRepAdaptor_Surface(face).D1(uv.X(), uv.Y(), point, du, dv);
  gp_Vec normal = du.Crossed(dv);
  if (normal.Magnitude() < 1e-12) {
    return normal;
  }
  normal.Normalize();
  return face.Orientation() == TopAbs_REVERSED ? normal.Reversed() : normal;
}

using SourceByFace = NCollection_DataMap<TopoDS_Shape, int, TopTools_ShapeMapHasher>;

// The edges between faces of different sources that meet at a corner.
std::vector<TopoDS_Shape> sewnCorners(const TopoDS_Shape& shell, const SourceByFace& source) {
  constexpr double angularTolerance = 0.5 * std::numbers::pi / 180.0;
  std::vector<TopoDS_Shape> corners;
  TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
  TopExp::MapShapesAndAncestors(shell, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
  for (int k = 1; k <= edgeFaces.Extent(); ++k) {
    const TopoDS_Edge& edge = TopoDS::Edge(edgeFaces.FindKey(k));
    if (BRep_Tool::Degenerated(edge) || edgeFaces(k).Extent() != 2) {
      continue;
    }
    const TopoDS_Face a = TopoDS::Face(edgeFaces(k).First());
    const TopoDS_Face b = TopoDS::Face(edgeFaces(k).Last());
    if (!source.IsBound(a) || !source.IsBound(b) || source.Find(a) == source.Find(b)) {
      continue;
    }
    for (const double at : {0.25, 0.5, 0.75}) {
      const gp_Vec na = normalAlong(a, edge, at);
      const gp_Vec nb = normalAlong(b, edge, at);
      if (na.Magnitude() > 0.5 && nb.Magnitude() > 0.5 && na.Angle(nb) > angularTolerance) {
        corners.push_back(edge);
        break;
      }
    }
  }
  return corners;
}

}  // namespace

std::array<double, 2> Solid::faceExtentAlong(std::uint32_t faceId, const std::array<double, 3>& origin,
                                             const std::array<double, 3>& direction) const {
  return guarded("faceExtent", [&] {
    std::array<double, 2> extent{std::numeric_limits<double>::max(), std::numeric_limits<double>::lowest()};
    for (TopExp_Explorer vertex(faceById(impl_->shape, faceId), TopAbs_VERTEX); vertex.More(); vertex.Next()) {
      const double at = gp_Vec(toPnt(origin), BRep_Tool::Pnt(TopoDS::Vertex(vertex.Current()))).Dot(toVec(direction));
      extent = {std::min(extent[0], at), std::max(extent[1], at)};
    }
    if (extent[0] > extent[1]) {
      throw std::runtime_error("the face has no vertex to measure its extent from");
    }
    return extent;
  });
}

std::array<double, 2> Solid::faceReachAlong(std::uint32_t faceId, const std::array<double, 3>& origin, const std::array<double, 3>& direction) const {
  return guarded("faceReach", [&] {
    constexpr int samples = 64;
    std::array<double, 2> extent{std::numeric_limits<double>::max(), std::numeric_limits<double>::lowest()};
    for (TopExp_Explorer edge(faceById(impl_->shape, faceId), TopAbs_EDGE); edge.More(); edge.Next()) {
      if (BRep_Tool::Degenerated(TopoDS::Edge(edge.Current()))) {
        continue;
      }
      const BRepAdaptor_Curve curve(TopoDS::Edge(edge.Current()));
      for (int k = 0; k <= samples; ++k) {
        const double t = curve.FirstParameter() + (curve.LastParameter() - curve.FirstParameter()) * k / samples;
        const double at = gp_Vec(toPnt(origin), curve.Value(t)).Dot(toVec(direction));
        extent = {std::min(extent[0], at), std::max(extent[1], at)};
      }
    }
    if (extent[0] > extent[1]) {
      throw std::runtime_error("the face has no edge to measure its reach from");
    }
    return extent;
  });
}

bool Solid::encloses(const std::array<double, 3>& point) const {
  return guarded("encloses", [&] {
    BRepClass3d_SolidClassifier classifier(impl_->shape, toPnt(point), Precision::Confusion());
    return classifier.State() == TopAbs_IN;
  });
}

std::vector<double> Solid::rayHits(const std::array<double, 3>& origin, const std::array<double, 3>& direction, double from) const {
  return guarded("rayHits", [&] {
    IntCurvesFace_ShapeIntersector ray;
    ray.Load(impl_->shape, Precision::Confusion());
    ray.Perform(gp_Lin(toPnt(origin), gp_Dir(direction[0], direction[1], direction[2])), from, Precision::Infinite());
    std::vector<double> hits;
    if (ray.IsDone()) {
      for (int hit = 1; hit <= ray.NbPnt(); ++hit) {
        hits.push_back(ray.WParameter(hit));
      }
    }
    std::sort(hits.begin(), hits.end());
    return hits;
  });
}

bool Solid::sheet() const { return !TopExp_Explorer(impl_->shape, TopAbs_SOLID).More(); }

Solid Solid::thickened(double first, double second, const std::string& prefix) const {
  const std::vector<std::array<double, 2>> offsets(impl_->faceNames.size(), {first, second});
  return thickened(offsets, prefix);
}

Solid Solid::thickened(std::span<const std::array<double, 2>> offsets, const std::string& prefix) const {
  if (!sheet()) {
    throw std::invalid_argument("only a sheet body can be thickened");
  }
  if (offsets.empty() || offsets.size() != impl_->faceNames.size()) {
    throw std::invalid_argument("a thickening takes one pair of offsets for each face of the sheet");
  }
  for (const auto& [first, second] : offsets) {
    if (!(std::abs(second - first) > 1e-9)) {
      throw std::invalid_argument("the two offsets of a thickening are the same: the solid would have no thickness");
    }
    if ((second - first > 0.0) != (offsets.front()[1] - offsets.front()[0] > 0.0)) {
      throw std::invalid_argument("the faces of a sheet thickened at once are thickened to the same side of it");
    }
  }
  const auto same = [&](auto value) {
    return std::all_of(offsets.begin(), offsets.end(), [&](const auto& pair) { return std::abs(value(pair) - value(offsets.front())) <= 1e-12; });
  };
  const bool firstUniform = same([](const auto& pair) { return pair[0]; });
  const bool thicknessUniform = same([](const auto& pair) { return pair[1] - pair[0]; });
  return guarded("thicken", [&] {
    const auto shells = shellsOf(impl_->shape);
    if (shells.size() != 1) {
      throw std::runtime_error("only a sheet in one piece can be thickened");
    }
    TopTools_IndexedMapOfShape faces;
    TopExp::MapShapes(impl_->shape, TopAbs_FACE, faces);
    const auto nameOf = [&](const TopoDS_Shape& face) { return impl_->faceNames[static_cast<std::size_t>(faces.FindIndex(face)) - 1]; };
    const char* cannot = "the sheet could not be thickened by this much: an offset exceeds its tightest inward bend, or its faces do not offset together";

    // The skin at the first offset, each of its faces with the name of the face it runs along.
    TopoDS_Shape base = shells.front();
    // Each face of the skin with the name and the offsets of the face of the sheet it runs along.
    std::vector<std::tuple<TopoDS_Shape, std::string, std::array<double, 2>>> baseFaces;
    if (!firstUniform || std::abs(offsets.front()[0]) > 1e-9) {
      BRepOffset_MakeOffset mover;
      mover.Initialize(base, offsets.front()[0], offsetTolerance, BRepOffset_Skin, false, false, GeomAbs_Intersection, false);
      if (!firstUniform) {
        for (int id = 1; id <= faces.Extent(); ++id) {
          mover.SetOffsetOnFace(TopoDS::Face(faces(id)), offsets[static_cast<std::size_t>(id) - 1][0]);
        }
      }
      mover.MakeOffsetShape();
      if (!mover.IsDone() || mover.Shape().IsNull() || shellsOf(mover.Shape()).size() != 1) {
        throw std::runtime_error(cannot);
      }
      for (int id = 1; id <= faces.Extent(); ++id) {
        for (const TopoDS_Shape& image : facesOf(mover.Generated(faces(id)))) {
          baseFaces.emplace_back(image, nameOf(faces(id)), offsets[static_cast<std::size_t>(id) - 1]);
        }
      }
      base = shellsOf(mover.Shape()).front();
    } else {
      for (int id = 1; id <= faces.Extent(); ++id) {
        baseFaces.emplace_back(faces(id), nameOf(faces(id)), offsets[static_cast<std::size_t>(id) - 1]);
      }
    }
    BRepOffset_MakeOffset maker;
    maker.Initialize(base, offsets.front()[1] - offsets.front()[0], offsetTolerance, BRepOffset_Skin, false, false, GeomAbs_Intersection, true);
    if (!thicknessUniform) {
      for (const auto& [face, name, pair] : baseFaces) {
        maker.SetOffsetOnFace(TopoDS::Face(face), pair[1] - pair[0]);
      }
    }
    maker.MakeOffsetShape();
    if (!maker.IsDone() || maker.Shape().IsNull() || solidsOf(maker.Shape()).size() != 1) {
      throw std::runtime_error(cannot);
    }
    auto impl = std::make_unique<Impl>();
    impl->shape = solidsOf(maker.Shape()).front();
    if (volumeOf(impl->shape) < 0.0) {
      impl->shape.Reverse();
    }
    if (!BRepCheck_Analyzer(impl->shape).IsValid() || !(volumeOf(impl->shape) > 0.0)) {
      throw std::runtime_error(cannot);
    }
    FaceNaming naming;
    TopTools_IndexedMapOfShape made;
    TopExp::MapShapes(impl->shape, TopAbs_FACE, made);
    std::map<std::string, std::array<std::vector<TopoDS_Shape>, 2>> skins;
    for (const auto& [face, name, pair] : baseFaces) {
      if (made.Contains(face)) {
        skins[name][0].push_back(face);
      }
      for (const TopoDS_Shape& image : facesOf(maker.Generated(face))) {
        if (made.Contains(image)) {
          skins[name][1].push_back(image);
        }
      }
    }
    for (const auto& [name, sides] : skins) {
      naming.bind(sides[0], std::string(prefix).append(":first:").append(name));
      naming.bind(sides[1], std::string(prefix).append(":second:").append(name));
    }
    bindRemaining(impl->shape, prefix + ":side", naming);
    impl->faceNames = naming.inOrder(impl->shape, prefix + ":");
    return Solid(std::move(impl));
  });
}

Solid Solid::sewn(std::span<const Solid* const> tools, const SewOptions& options) const {
  const double tolerance = options.tolerance;
  if (tools.empty()) {
    throw std::invalid_argument("at least one sheet to sew to the target is needed");
  }
  if (!(tolerance > 0.0)) {
    throw std::invalid_argument("the tolerance of a sewing must be strictly positive");
  }
  if (!sheet() || std::any_of(tools.begin(), tools.end(), [](const Solid* tool) { return !tool->sheet(); })) {
    throw std::invalid_argument("only sheet bodies are sewn: solids are united");
  }
  return guarded("sew", [&] {
    BRepBuilderAPI_Sewing sewing(tolerance);
    sewing.Add(impl_->shape);
    for (const Solid* tool : tools) {
      sewing.Add(tool->impl_->shape);
    }
    sewing.Perform();
    const TopoDS_Shape sewed = sewing.SewedShape();
    const auto shells = sewed.IsNull() ? std::vector<TopoDS_Shape>{} : shellsOf(sewed);
    TopTools_IndexedMapOfShape inShells;
    for (const TopoDS_Shape& shell : shells) {
      TopExp::MapShapes(shell, TopAbs_FACE, inShells);
    }
    TopTools_IndexedMapOfShape all;
    if (!sewed.IsNull()) {
      TopExp::MapShapes(sewed, TopAbs_FACE, all);
    }
    if (shells.size() != 1 || inShells.Extent() != all.Extent()) {
      throw std::runtime_error("the sheets do not all share an edge within the tolerance: they would stay apart");
    }
    struct Named {
      TopoDS_Shape face;
      std::string name;
      int source;
    };
    std::vector<Named> named;
    int sources = 0;
    const auto carry = [&](const Solid& source, const std::string& prefix) {
      TopTools_IndexedMapOfShape faces;
      TopExp::MapShapes(source.impl_->shape, TopAbs_FACE, faces);
      for (int id = 1; id <= faces.Extent(); ++id) {
        TopoDS_Shape image = sewing.IsModified(faces(id)) ? sewing.Modified(faces(id)) : faces(id);
        if (sewing.IsModifiedSubShape(faces(id))) {
          image = sewing.ModifiedSubShape(faces(id));
        }
        named.push_back({image, prefix + source.impl_->faceNames[static_cast<std::size_t>(id) - 1], sources});
      }
      ++sources;
    };
    carry(*this, options.targetPrefix);
    for (const Solid* tool : tools) {
      carry(*tool, options.toolPrefix);
    }
    TopoDS_Shape joined = shells.front();
    // Told before faces are merged: a merged periodic face may no longer show its seam as shared.
    const bool closed = BRep_Tool::IsClosed(joined);
    FaceNaming naming;
    SourceByFace source;
    const auto bind = [&](const TopoDS_Shape& face, const Named& from) {
      naming.bind({face}, from.name);
      if (!source.IsBound(face)) {
        source.Bind(face, from.source);
      }
    };
    TopoDS_Shape body = closed ? TopoDS_Shape(outwardSolid(joined)) : joined;
    if (options.optimizeFaces) {
      ShapeUpgrade_UnifySameDomain unifier(body, true, true, false);
      unifier.Build();
      const TopExp_Explorer unified(unifier.Shape(), closed ? TopAbs_SOLID : TopAbs_SHELL);
      if (!unified.More()) {
        throw std::runtime_error("merging the faces of the sewn sheets lost them");
      }
      body = unified.Current();
      joined = TopExp_Explorer(body, TopAbs_SHELL).Current();
      const auto history = unifier.History();
      for (const Named& from : named) {
        if (history->IsRemoved(from.face)) {
          continue;
        }
        const TopTools_ListOfShape& images = history->Modified(from.face);
        if (images.IsEmpty()) {
          bind(from.face, from);
        }
        for (const TopoDS_Shape& image : images) {
          bind(image, from);
        }
      }
    } else {
      for (const Named& from : named) {
        bind(from.face, from);
      }
    }
    auto impl = std::make_unique<Impl>();
    impl->shape = body;
    if (!BRepCheck_Analyzer(impl->shape).IsValid() || (closed && !(volumeOf(impl->shape) > 0.0))) {
      throw std::runtime_error("sewing the sheets produced an invalid body");
    }
    if (options.notTangent != nullptr) {
      TopTools_IndexedMapOfShape edges;
      TopExp::MapShapes(impl->shape, TopAbs_EDGE, edges);
      options.notTangent->clear();
      for (const TopoDS_Shape& edge : sewnCorners(joined, source)) {
        options.notTangent->push_back(static_cast<std::uint32_t>(edges.FindIndex(edge)));
      }
    }
    impl->faceNames = naming.inOrder(impl->shape, "sew:");
    return Solid(std::move(impl));
  });
}

namespace {

std::vector<TopoDS_Edge> edgesInOrder(const TopoDS_Wire& wire) {
  std::vector<TopoDS_Edge> edges;
  for (BRepTools_WireExplorer edge(wire); edge.More(); edge.Next()) {
    edges.push_back(edge.Current());
  }
  return edges;
}

TopoDS_Wire wireFrom(const std::vector<TopoDS_Edge>& edges) {
  BRepBuilderAPI_MakeWire make;
  for (const TopoDS_Edge& edge : edges) {
    make.Add(edge);
  }
  return make.Wire();
}

TopoDS_Wire reversedWire(const TopoDS_Wire& wire) {
  std::vector<TopoDS_Edge> edges = edgesInOrder(wire);
  std::reverse(edges.begin(), edges.end());
  for (TopoDS_Edge& edge : edges) {
    edge.Reverse();
  }
  return wireFrom(edges);
}

gp_Pnt startOf(const TopoDS_Wire& wire) { return BRep_Tool::Pnt(TopExp::FirstVertex(edgesInOrder(wire).front(), true)); }

gp_Pnt endOf(const TopoDS_Wire& wire) { return BRep_Tool::Pnt(TopExp::LastVertex(edgesInOrder(wire).back(), true)); }

gp_XYZ centreOf(const TopoDS_Shape& wire) {
  GProp_GProps props;
  BRepGProp::LinearProperties(wire, props);
  return props.CentreOfMass().XYZ();
}

// Twice the vector area of a closed wire: its direction tells which way the wire turns.
gp_XYZ turning(const TopoDS_Wire& wire) {
  const BRepAdaptor_CompCurve curve(wire);
  const gp_XYZ centre = centreOf(wire);
  constexpr int samples = 256;
  const double first = curve.FirstParameter();
  const double step = (curve.LastParameter() - first) / samples;
  gp_XYZ previous = curve.Value(first).XYZ() - centre;
  gp_XYZ sum(0.0, 0.0, 0.0);
  for (int k = 1; k <= samples; ++k) {
    const gp_XYZ next = curve.Value(first + step * k).XYZ() - centre;
    sum += previous ^ next;
    previous = next;
  }
  return sum;
}

// The wire as one B-spline edge whose parameter runs through each segment in turn.
TopoDS_Wire wholeOf(const TopoDS_Wire& wire, std::size_t index) {
  const std::vector<TopoDS_Edge> edges = edgesInOrder(wire);
  // A single edge keeps its own parameter: a circle converted to a rational
  // B-spline runs at a speed that varies, which would twist the rulings.
  if (edges.size() == 1) {
    return wire;
  }
  GeomConvert_CompCurveToBSplineCurve joined;
  for (const TopoDS_Edge& edge : edges) {
    double first = 0.0;
    double last = 0.0;
    TopLoc_Location location;
    const Handle(Geom_Curve) curve = BRep_Tool::Curve(edge, location, first, last);
    if (curve.IsNull()) {
      throw std::runtime_error("section " + std::to_string(index + 1) + " has a segment without geometry");
    }
    Handle(Geom_TrimmedCurve) piece = new Geom_TrimmedCurve(Handle(Geom_Curve)::DownCast(curve->Transformed(location.Transformation())), first, last);
    if (edge.Orientation() == TopAbs_REVERSED) {
      piece->Reverse();
    }
    if (!joined.Add(GeomConvert::CurveToBSplineCurve(piece, Convert_QuasiAngular), 1e-6, true, false)) {
      throw std::runtime_error("the segments of section " + std::to_string(index + 1) + " do not follow one another");
    }
  }
  return BRepBuilderAPI_MakeWire(BRepBuilderAPI_MakeEdge(joined.BSplineCurve()).Edge()).Wire();
}

// Whether a closed section turns the other way round from the one before. The
// turning vectors are compared along the axis from one centre to the other when
// both cross it, so that a section square to the one before, as at an elbow, or
// turned past it, as at a sharp bend, still reads the sense of travel.
bool turnsAgainst(const TopoDS_Wire& before, const TopoDS_Wire& wire) {
  const gp_XYZ a = turning(before);
  const gp_XYZ b = turning(wire);
  const gp_XYZ axis = centreOf(wire) - centreOf(before);
  constexpr double crossing = 0.1;
  const double alongA = a.Dot(axis);
  const double alongB = b.Dot(axis);
  if (std::abs(alongA) > crossing * a.Modulus() * axis.Modulus() && std::abs(alongB) > crossing * b.Modulus() * axis.Modulus()) {
    return (alongA < 0.0) != (alongB < 0.0);
  }
  return a.Dot(b) < 0.0;
}

// A closed section of one periodic edge started again at its point nearest to `target`.
TopoDS_Wire startedNear(const TopoDS_Wire& wire, const gp_Pnt& target) {
  const TopoDS_Edge edge = edgesInOrder(wire).front();
  double first = 0.0;
  double last = 0.0;
  const Handle(Geom_Curve) curve = BRep_Tool::Curve(edge, first, last);
  if (curve.IsNull() || !curve->IsPeriodic()) {
    return wire;
  }
  GeomAPI_ProjectPointOnCurve projection(target, curve);
  if (projection.NbPoints() == 0) {
    return wire;
  }
  const double at = projection.LowerDistanceParameter();
  const double period = curve->Period();
  if (edge.Orientation() == TopAbs_REVERSED) {
    TopoDS_Edge restarted = BRepBuilderAPI_MakeEdge(curve, at - period, at).Edge();
    restarted.Reverse();
    return BRepBuilderAPI_MakeWire(restarted).Wire();
  }
  return BRepBuilderAPI_MakeWire(BRepBuilderAPI_MakeEdge(curve, at, at + period).Edge()).Wire();
}

// A closed section started at its edge whose middle lies nearest `origin`, or at its point nearest it when it is one
// periodic curve.
TopoDS_Wire startedAtOrigin(const TopoDS_Wire& wire, const gp_Pnt& origin) {
  std::vector<TopoDS_Edge> edges = edgesInOrder(wire);
  if (edges.size() == 1) {
    return startedNear(wire, origin);
  }
  std::size_t nearest = 0;
  double best = std::numeric_limits<double>::infinity();
  for (std::size_t e = 0; e < edges.size(); ++e) {
    const BRepAdaptor_Curve curve(edges[e]);
    const double gap = curve.Value(0.5 * (curve.FirstParameter() + curve.LastParameter())).Distance(origin);
    if (gap < best) {
      best = gap;
      nearest = e;
    }
  }
  std::rotate(edges.begin(), edges.begin() + static_cast<std::ptrdiff_t>(nearest), edges.end());
  return wireFrom(edges);
}

// The direction a wire leaves its start with.
gp_Vec leaving(const TopoDS_Wire& wire) {
  const TopoDS_Edge edge = edgesInOrder(wire).front();
  const BRepAdaptor_Curve curve(edge);
  const bool reversed = edge.Orientation() == TopAbs_REVERSED;
  gp_Pnt here;
  gp_Vec d1;
  curve.D1(reversed ? curve.LastParameter() : curve.FirstParameter(), here, d1);
  return reversed ? -d1 : d1;
}

// A section started as told: a closed one at its vertex nearest the point, or at its point nearest it when it is one
// periodic curve, running the way the direction points; an open one from its end nearest the point.
TopoDS_Wire startedAs(const TopoDS_Wire& wire, const Solid::SectionOptions::Start& start) {
  const gp_Pnt point = toPnt(start.point);
  if (!BRep_Tool::IsClosed(wire)) {
    return endOf(wire).Distance(point) < startOf(wire).Distance(point) ? reversedWire(wire) : wire;
  }
  std::vector<TopoDS_Edge> edges = edgesInOrder(wire);
  TopoDS_Wire made = wire;
  if (edges.size() == 1) {
    made = startedNear(wire, point);
  } else {
    std::size_t nearest = 0;
    double best = std::numeric_limits<double>::infinity();
    for (std::size_t e = 0; e < edges.size(); ++e) {
      const double gap = BRep_Tool::Pnt(TopExp::FirstVertex(edges[e], true)).Distance(point);
      if (gap < best) {
        best = gap;
        nearest = e;
      }
    }
    std::rotate(edges.begin(), edges.begin() + static_cast<std::ptrdiff_t>(nearest), edges.end());
    made = wireFrom(edges);
  }
  // Of the two ways round, the one that leaves the start nearer the direction: a corner turns either way off it.
  const gp_Vec direction(start.direction[0], start.direction[1], start.direction[2]);
  const TopoDS_Wire other = reversedWire(made);
  const auto along = [&](const TopoDS_Wire& way) {
    const gp_Vec tangent = leaving(way);
    return tangent.Magnitude() > 1e-12 ? tangent.Normalized().Dot(direction) : 0.0;
  };
  return along(other) > along(made) ? other : made;
}

// Turns each section to run as the one before: open ones end to end, closed
// ones the same way round. A section with a start told is taken as told. With `restart`, a closed section starts at its
// corner nearest, about its centre, to the start of the one before, or at its
// nearest point when it is one periodic curve: matched by parameter or by
// points from there, the rulings do not twist. A section with an origin
// starts there instead.
void alignSections(std::vector<TopoDS_Wire>& wires, bool closed, bool restart, std::span<const std::optional<gp_Pnt>> origins = {},
                   std::span<const std::optional<Solid::SectionOptions::Start>> starts = {}) {
  const auto origin = [&](std::size_t k) { return k < origins.size() ? origins[k] : std::nullopt; };
  const auto told = [&](std::size_t k) {
    if (k >= starts.size() || !starts[k]) {
      return false;
    }
    wires[k] = startedAs(wires[k], *starts[k]);
    return true;
  };
  if (const std::optional<gp_Pnt> start = origin(0); !told(0) && closed && start) {
    wires[0] = startedAtOrigin(wires[0], *start);
  }
  for (std::size_t k = 1; k < wires.size(); ++k) {
    if (told(k)) {
      continue;
    }
    const TopoDS_Wire& before = wires[k - 1];
    if (!closed) {
      const gp_Pnt s0 = startOf(before);
      const gp_Pnt e0 = endOf(before);
      const gp_Pnt s1 = startOf(wires[k]);
      const gp_Pnt e1 = endOf(wires[k]);
      if (s0.Distance(s1) + e0.Distance(e1) > s0.Distance(e1) + e0.Distance(s1)) {
        wires[k] = reversedWire(wires[k]);
      }
      continue;
    }
    if (turnsAgainst(before, wires[k])) {
      wires[k] = reversedWire(wires[k]);
    }
    if (const std::optional<gp_Pnt> start = origin(k)) {
      wires[k] = startedAtOrigin(wires[k], *start);
      continue;
    }
    if (!restart) {
      continue;
    }
    gp_XYZ from = startOf(before).XYZ() - centreOf(before);
    const gp_XYZ centre = centreOf(wires[k]);
    // Between sections that are not parallel, as at an elbow, the start is
    // carried over by the least turn from the plane of one to that of the other.
    const gp_Vec normalBefore(turning(before));
    const gp_Vec normal(turning(wires[k]));
    if (normalBefore.Magnitude() > 1e-12 && normal.Magnitude() > 1e-12 && normalBefore.Angle(normal) > 1e-9 &&
        normalBefore.Angle(normal) < std::numbers::pi - 1e-6) {
      from = gp_Quaternion(normalBefore, normal).Multiply(gp_Vec(from)).XYZ();
    }
    std::vector<TopoDS_Edge> edges = edgesInOrder(wires[k]);
    if (edges.size() == 1) {
      wires[k] = startedNear(wires[k], gp_Pnt(centre + from));
      continue;
    }
    std::size_t nearest = 0;
    double best = std::numeric_limits<double>::infinity();
    for (std::size_t e = 0; e < edges.size(); ++e) {
      const double gap = (BRep_Tool::Pnt(TopExp::FirstVertex(edges[e], true)).XYZ() - centre - from).Modulus();
      if (gap < best) {
        best = gap;
        nearest = e;
      }
    }
    std::rotate(edges.begin(), edges.begin() + static_cast<std::ptrdiff_t>(nearest), edges.end());
    wires[k] = wireFrom(edges);
  }
}

// Whether an open wire lies on one straight line, which leaves its plane undefined.
bool straight(const TopoDS_Wire& wire) {
  if (BRep_Tool::IsClosed(wire)) {
    return false;
  }
  const gp_Pnt from = startOf(wire);
  const gp_Pnt to = endOf(wire);
  if (from.Distance(to) < 1e-9) {
    return false;
  }
  const gp_Lin line(from, gp_Dir(gp_Vec(from, to)));
  const BRepAdaptor_CompCurve curve(wire);
  constexpr int samples = 64;
  const double first = curve.FirstParameter();
  const double step = (curve.LastParameter() - first) / samples;
  for (int k = 0; k <= samples; ++k) {
    if (line.Distance(curve.Value(first + step * k)) > 1e-6) {
      return false;
    }
  }
  return true;
}

// A copy of an end section moved a little along the normal of its plane, towards
// the section next to it: the surface then leaves the end square to its plane.
TopoDS_Wire squaringCopy(const TopoDS_Wire& end, const TopoDS_Wire& next, const char* which) {
  if (straight(end)) {
    throw std::invalid_argument(std::string("Normal to End Sections: the plane of the ") + which + " end section is undefined, it is a straight line");
  }
  BRepLib_FindSurface plane(end, 1e-6, true, false);
  if (!plane.Found()) {
    throw std::invalid_argument(std::string("Normal to End Sections needs planar end sections: the ") + which + " one is not planar");
  }
  const gp_Dir normal = Handle(Geom_Plane)::DownCast(plane.Surface())->Axis().Direction();
  const double towards = (centreOf(next) - centreOf(end)).Dot(normal.XYZ());
  if (std::abs(towards) < 1e-6) {
    throw std::invalid_argument(std::string("Normal to End Sections: the section next to the ") + which + " one lies in its plane");
  }
  gp_Trsf move;
  move.SetTranslation(gp_Vec(normal) * (0.05 * towards));
  return TopoDS::Wire(BRepBuilderAPI_Transform(end, move, true).Shape());
}

// Each face of the result made from an edge of the first section, through
// `generated`, takes the name of that edge; the others are sides.
template <typename Generated>
void nameSides(const TopoDS_Shape& result, const Curve::Impl& first, const std::string& label, const std::string& prefix, FaceNaming& naming,
               Generated&& generated) {
  TopTools_IndexedMapOfShape made;
  TopExp::MapShapes(result, TopAbs_FACE, made);
  for (std::size_t k = 0; k < first.edges.size(); ++k) {
    std::vector<TopoDS_Shape> faces;
    for (const TopoDS_Shape& face : generated(k)) {
      if (!face.IsNull() && made.Contains(face)) {
        faces.push_back(face);
      }
    }
    if (!faces.empty()) {
      std::string name = prefix;
      name += ":side:";
      name += label;
      name += first.edgeNames[k];
      naming.bind(faces, name);
    }
  }
  bindRemaining(result, prefix + ":side", naming);
}

std::vector<TopoDS_Wire> sectionWires(std::span<const Curve* const> sections, bool solid, const char* what) {
  std::vector<TopoDS_Wire> wires;
  std::size_t closed = 0;
  for (std::size_t k = 0; k < sections.size(); ++k) {
    const Curve::Impl& impl = sections[k]->impl();
    const auto chain = chainOf(impl);
    if (!chain) {
      throw std::runtime_error("section " + std::to_string(k + 1) + " is not one chain of curves: it branches or is in several pieces");
    }
    closed += chain->closed ? 1 : 0;
    wires.push_back(wireOf(impl, *chain));
  }
  if (closed != 0 && closed != sections.size()) {
    throw std::runtime_error("the sections are not all open or all closed");
  }
  if (solid && closed == 0) {
    throw std::runtime_error(std::string("a solid ") + what + " needs closed sections: these are open");
  }
  return wires;
}

// The middles of the origin curves, one per section or none; only closed sections take one.
std::vector<std::optional<gp_Pnt>> originPoints(std::span<const Curve* const> origins, std::size_t sections, bool closed) {
  if (origins.empty()) {
    return {};
  }
  if (origins.size() != sections) {
    throw std::invalid_argument("the origin curves are one per section: " + std::to_string(origins.size()) + " for " + std::to_string(sections) +
                                " sections");
  }
  std::vector<std::optional<gp_Pnt>> points;
  for (const Curve* origin : origins) {
    if (origin == nullptr) {
      points.emplace_back();
      continue;
    }
    if (!closed) {
      throw std::invalid_argument("an origin curve sets where a closed section starts: these sections are open");
    }
    const Curve::Impl& impl = origin->impl();
    const auto chain = chainOf(impl);
    if (!chain) {
      throw std::invalid_argument("an origin curve must be one chain of curves");
    }
    const BRepAdaptor_CompCurve curve(wireOf(impl, *chain));
    points.emplace_back(curve.Value(0.5 * (curve.FirstParameter() + curve.LastParameter())));
  }
  return points;
}

}  // namespace

namespace {
bool sampledLoftNeeded(const Solid::SectionOptions& options);
TopoDS_Shape sampledLoft(std::vector<TopoDS_Wire> wires, const Curve& first, const std::string& label, const Solid::SectionOptions& options,
                         const std::array<std::vector<TopoDS_Face>, 2>& endFaces, const std::string& prefix, FaceNaming& naming);
}  // namespace

Solid Solid::throughCurves(std::span<const Curve* const> sections, std::span<const std::string> labels, const SectionOptions& options,
                           const std::string& prefix) {
  const std::size_t points = (options.startPoint ? 1 : 0) + (options.endPoint ? 1 : 0);
  if (sections.empty() || sections.size() + points < 2) {
    throw std::invalid_argument("a surface through curves needs two sections at least, one of them a curve");
  }
  if (options.normalToEnds && options.ruled) {
    throw std::invalid_argument("Normal to End Sections does not apply to a ruled surface");
  }
  if (options.normalToEnds && points > 0) {
    throw std::invalid_argument("Normal to End Sections needs a curve at each end: a point has no plane");
  }
  return guarded("throughCurves", [&] {
    using Alignment = SectionOptions::Alignment;
    std::vector<TopoDS_Wire> wires = sectionWires(sections, options.solid, "through curves");
    const bool closed = BRep_Tool::IsClosed(wires.front());
    if (sampledLoftNeeded(options)) {
      std::array<std::vector<TopoDS_Face>, 2> endFaces;
      for (std::size_t end = 0; end < 2; ++end) {
        const SectionOptions::End& given = end == 0 ? options.first : options.last;
        if (given.faceOwner != nullptr) {
          for (const std::uint32_t id : given.faces) {
            endFaces[end].push_back(faceById(given.faceOwner->impl_->shape, id));
          }
        }
      }
      FaceNaming naming;
      auto impl = std::make_unique<Impl>();
      impl->shape = sampledLoft(std::move(wires), *sections.front(), labels.front(), options, endFaces, prefix, naming);
      impl->faceNames = naming.inOrder(impl->shape, prefix + ":");
      return Solid(std::move(impl));
    }
    if (options.alignment == Alignment::ByPoints) {
      const std::size_t segments = edgesInOrder(wires.front()).size();
      for (std::size_t k = 1; k < wires.size(); ++k) {
        const std::size_t count = edgesInOrder(wires[k]).size();
        if (count != segments) {
          throw std::invalid_argument("By Points matches the segments of the sections one to one: section 1 has " + std::to_string(segments) +
                                      ", section " + std::to_string(k + 1) + " has " + std::to_string(count));
        }
      }
    }
    // The kernel's own matching of closed sections reads their sense from the
    // normals of their planes, which is left to rounding when two sections are
    // square to one another, as at an elbow, and then gives a body of no
    // volume. Closed sections of as many segments each are matched here
    // instead; the kernel is left only to share out segments between sections
    // that have different numbers of them.
    const bool kernelMatches = options.alignment == Alignment::Automatic &&
                               (!closed || std::ranges::any_of(wires, [&](const TopoDS_Wire& wire) {
                                  return edgesInOrder(wire).size() != edgesInOrder(wires.front()).size();
                                }));
    alignSections(wires, closed, !kernelMatches);
    if (options.alignment == Alignment::Parameter) {
      for (std::size_t k = 0; k < wires.size(); ++k) {
        wires[k] = wholeOf(wires[k], k);
      }
    }
    BRepOffsetAPI_ThruSections maker(options.solid, options.ruled, 1e-6);
    maker.CheckCompatibility(kernelMatches);
    if (options.startPoint) {
      maker.AddVertex(BRepBuilderAPI_MakeVertex(toPnt(*options.startPoint)).Vertex());
    }
    for (std::size_t k = 0; k < wires.size(); ++k) {
      maker.AddWire(wires[k]);
      if (options.normalToEnds && k == 0) {
        maker.AddWire(squaringCopy(wires.front(), wires[1], "first"));
      }
      if (options.normalToEnds && k + 2 == wires.size()) {
        maker.AddWire(squaringCopy(wires.back(), wires[k], "last"));
      }
    }
    if (options.endPoint) {
      maker.AddVertex(BRepBuilderAPI_MakeVertex(toPnt(*options.endPoint)).Vertex());
    }
    maker.Build();
    if (!maker.IsDone() || maker.Shape().IsNull()) {
      throw std::runtime_error("no surface could be built through these sections");
    }
    auto impl = std::make_unique<Impl>();
    impl->shape = maker.Shape();
    if (options.solid && volumeOf(impl->shape) < 0.0) {
      impl->shape.Reverse();
    }
    // A shell whose faces cancel out passes the checks with a volume of
    // rounding: the volume is measured against the cube of the box round it.
    Bnd_Box box;
    BRepBndLib::Add(impl->shape, box);
    const double size = box.IsVoid() ? 0.0 : std::sqrt(box.SquareExtent());
    if (!BRepCheck_Analyzer(impl->shape).IsValid() ||
        (options.solid && (solidsOf(impl->shape).empty() || !(volumeOf(impl->shape) > 1e-9 * size * size * size)))) {
      throw std::runtime_error("the surface through these sections is invalid: check that the sections do not cross and follow one another in order");
    }
    FaceNaming naming;
    TopTools_IndexedMapOfShape made;
    TopExp::MapShapes(impl->shape, TopAbs_FACE, made);
    if (options.solid) {
      if (!options.startPoint && !maker.FirstShape().IsNull() && made.Contains(maker.FirstShape())) {
        naming.bind({maker.FirstShape()}, prefix + ":start");
      }
      if (!options.endPoint && !maker.LastShape().IsNull() && made.Contains(maker.LastShape())) {
        naming.bind({maker.LastShape()}, prefix + ":end");
      }
    }
    const Curve::Impl& first = sections.front()->impl();
    const std::vector<TopoDS_Edge> firstEdges = edgesInOrder(wires.front());
    nameSides(impl->shape, first, labels.front(), prefix, naming, [&](std::size_t k) {
      std::vector<TopoDS_Shape> faces;
      for (const TopoDS_Edge& edge : firstEdges) {
        if (edge.IsSame(first.edges[k])) {
          faces.push_back(maker.GeneratedFace(edge));
        }
      }
      return faces;
    });
    impl->faceNames = naming.inOrder(impl->shape, prefix + ":");
    return Solid(std::move(impl));
  });
}

namespace {

double nearestOn(const Adaptor3d_Curve& along, const gp_Pnt& point) {
  constexpr int samples = 256;
  const double start = along.FirstParameter();
  const double step = (along.LastParameter() - start) / samples;
  double best = start;
  double gap = std::numeric_limits<double>::infinity();
  for (int k = 0; k <= samples; ++k) {
    const double distance = along.Value(start + step * k).SquareDistance(point);
    if (distance < gap) {
      gap = distance;
      best = start + step * k;
    }
  }
  const Extrema_LocateExtPC refined(point, along, best, 1e-9);
  if (refined.IsDone() && refined.SquareDistance() <= gap) {
    best = refined.Point().Parameter();
  }
  return best;
}

std::string percentOf(double fraction) { return std::to_string(static_cast<int>(std::lround(fraction * 100.0))) + "%"; }

gp_Vec vecOf(const std::array<double, 3>& v) { return {v[0], v[1], v[2]}; }

gp_Vec across(const gp_Vec& v, const gp_Vec& tangent) { return v - tangent * v.Dot(tangent); }

// For an optional whose presence the caller's mode guarantees.
template <class T>
const T& present(const std::optional<T>& value) {
  if (!value) {
    throw std::logic_error("a curve the options require is missing");
  }
  return *value;
}

// A chain of curves read by the fraction of its length, from a table of chords
// fine enough that the fraction is off by less than a millionth on a smooth curve.
class Track {
 public:
  Track(const Curve& curve, const std::string& what, bool smoothOnly) {
    const Curve::Impl& path = curve.impl();
    const auto chain = chainOf(path);
    if (!chain) {
      throw std::invalid_argument(what + " must be one chain of curves: this one branches or is in several pieces");
    }
    if (smoothOnly && !smooth(path, *chain)) {
      throw std::invalid_argument(what + " has corners: with these options a guide must be smooth");
    }
    closed_ = chain->closed;
    curve_ = new BRepAdaptor_CompCurve(wireOf(path, *chain));
    constexpr int steps = 2048;
    const double first = curve_->FirstParameter();
    const double last = curve_->LastParameter();
    gp_Pnt before = curve_->Value(first);
    params_.push_back(first);
    lengths_.push_back(0.0);
    for (int k = 1; k <= steps; ++k) {
      const double u = first + (last - first) * k / steps;
      const gp_Pnt here = curve_->Value(u);
      params_.push_back(u);
      lengths_.push_back(lengths_.back() + here.Distance(before));
      before = here;
    }
    if (!(lengths_.back() > 1e-9)) {
      throw std::invalid_argument(what + " has no length");
    }
  }
  double parameterAt(double fraction) const {
    const double target = std::clamp(fraction, 0.0, 1.0) * lengths_.back();
    const auto above = std::upper_bound(lengths_.begin(), lengths_.end(), target);
    if (above == lengths_.end()) {
      return params_.back();
    }
    const auto k = static_cast<std::size_t>(above - lengths_.begin());
    const double span = lengths_[k] - lengths_[k - 1];
    const double t = span > 0.0 ? (target - lengths_[k - 1]) / span : 0.0;
    return params_[k - 1] + (params_[k] - params_[k - 1]) * t;
  }
  double fractionAt(double parameter) const {
    const auto above = std::upper_bound(params_.begin(), params_.end(), parameter);
    if (above == params_.end()) {
      return 1.0;
    }
    if (above == params_.begin()) {
      return 0.0;
    }
    const auto k = static_cast<std::size_t>(above - params_.begin());
    const double t = (parameter - params_[k - 1]) / (params_[k] - params_[k - 1]);
    return (lengths_[k - 1] + (lengths_[k] - lengths_[k - 1]) * t) / lengths_.back();
  }
  bool closed() const { return closed_; }
  // Read from its end: `point`, `tangent`, `nearest` and `crossing` then run the other way.
  void reverse() { reversed_ = !reversed_; }
  gp_Pnt point(double fraction) const { return curve_->Value(parameterAt(own(fraction))); }
  gp_Vec tangent(double fraction, const std::string& what) const {
    gp_Pnt at;
    gp_Vec d1;
    curve_->D1(parameterAt(own(fraction)), at, d1);
    if (d1.Magnitude() < 1e-12) {
      throw std::invalid_argument(what + " has no direction at " + percentOf(fraction) + " of its length");
    }
    return reversed_ ? -d1.Normalized() : d1.Normalized();
  }
  double nearest(const gp_Pnt& target) const { return own(fractionAt(nearestOn(*curve_, target))); }
  // Where the plane through `origin` square to `normal` crosses the curve: the
  // crossing nearest the fraction `guess` of this curve when there are several.
  gp_Pnt crossing(const gp_Pnt& origin, const gp_Vec& normal, double guess, const std::string& what) const {
    const auto side = [&](double u) { return gp_Vec(origin, curve_->Value(u)).Dot(normal); };
    const double guessU = parameterAt(own(guess));
    std::optional<std::pair<double, double>> best;
    for (std::size_t k = 4; k < params_.size() + 3; k += 4) {
      const double a = params_[k - 4];
      const double b = params_[std::min(k, params_.size() - 1)];
      if (side(a) * side(b) > 0.0) {
        continue;
      }
      if (!best || std::abs(a - guessU) < std::abs(best->first - guessU)) {
        best = std::pair{a, b};
      }
    }
    if (!best) {
      throw std::invalid_argument("the plane square to the spine does not cross " + what + " at " + percentOf(guess) + " of the spine");
    }
    auto [a, b] = *best;
    const bool belowAtA = side(a) <= 0.0;
    for (int k = 0; k < 80 && b - a > 1e-14; ++k) {
      const double m = 0.5 * (a + b);
      if ((side(m) <= 0.0) == belowAtA) {
        a = m;
      } else {
        b = m;
      }
    }
    return curve_->Value(0.5 * (a + b));
  }

 private:
  double own(double fraction) const { return reversed_ ? 1.0 - fraction : fraction; }

  Handle(BRepAdaptor_CompCurve) curve_;
  std::vector<double> params_;
  std::vector<double> lengths_;
  bool closed_ = false;
  bool reversed_ = false;
};

// Where a copy of the section goes: a point and three axes, the coordinates of
// the section along the axes at its own place kept at every other.
struct CopyPlace {
  gp_Pnt origin;
  std::array<gp_XYZ, 3> axes;
  // The axes are a right-handed orthonormal frame, the copy turned with it and
  // scaled by `scale` about the origin: a similarity, which keeps circles circles.
  bool similar = true;
  double scale = 1.0;
};

// The frame square to `tangent` whose second axis points along `toward`.
CopyPlace squareFrame(const gp_Pnt& origin, const gp_Vec& tangent, const gp_Vec& toward, const std::string& what, double fraction) {
  const gp_Vec lateral = across(toward, tangent);
  if (lateral.Magnitude() < 1e-9 * std::max(1.0, toward.Magnitude())) {
    throw std::invalid_argument(what + " runs along the guide at " + percentOf(fraction) + " of its length: it must cross the guide everywhere");
  }
  const gp_Vec binormal = lateral.Normalized();
  CopyPlace placed;
  placed.origin = origin;
  placed.axes[0] = binormal.Crossed(tangent).XYZ();
  placed.axes[1] = binormal.XYZ();
  placed.axes[2] = tangent.XYZ();
  return placed;
}

class SampledSweep {
 public:
  using Orientation = Solid::SweptOptions::Orientation;
  using Scaling = Solid::SweptOptions::Scaling;

  SampledSweep(const Curve& guide, const Solid::SweptOptions& options, std::vector<TopoDS_Face> faces, std::vector<std::string> faceNames)
      : options_(options), guide_(guide, "the guide", true), faces_(std::move(faces)), faceNames_(std::move(faceNames)) {
    if (options.guide3 != nullptr && options.guide2 == nullptr) {
      throw std::invalid_argument("a third guide needs a second one");
    }
    if (options.spine != nullptr && options.guide2 == nullptr) {
      throw std::invalid_argument("a spine is taken with two or three guides");
    }
    const bool oneGuide = options.guide2 == nullptr;
    if (!oneGuide && options.orientation != Orientation::Fixed) {
      throw std::invalid_argument("with two or three guides the guides orient the section: no orientation is set");
    }
    const bool lateralOrUniform = options.scaling == Scaling::Uniform || options.scaling == Scaling::Lateral;
    if (options.guide2 != nullptr && options.guide3 == nullptr && !lateralOrUniform) {
      throw std::invalid_argument("with two guides the scaling is uniform or lateral");
    }
    if (oneGuide && lateralOrUniform) {
      throw std::invalid_argument("uniform and lateral scaling take two guides");
    }
    if (options.guide2 != nullptr) {
      guide2_.emplace(*options.guide2, "the second guide", true);
    }
    if (options.guide3 != nullptr) {
      guide3_.emplace(*options.guide3, "the third guide", true);
    }
    if (options.spine != nullptr) {
      spine_.emplace(*options.spine, "the spine", true);
    }
    // Copies placed along a closed guide would meet as two caps at its start, and a section turned by
    // faces, a curve or a law need not come back as it left: the kernel's pipe options sweep these.
    const std::array<std::pair<const Track*, const char*>, 4> tracks{{{&guide_, "the guide"},
                                                                      {guide2_ ? &*guide2_ : nullptr, "the second guide"},
                                                                      {guide3_ ? &*guide3_ : nullptr, "the third guide"},
                                                                      {spine_ ? &*spine_ : nullptr, "the spine"}}};
    for (const auto& [track, what] : tracks) {
      if (track != nullptr && track->closed()) {
        throw std::invalid_argument(std::string(what) +
                                    " is closed: these options take open guides; a closed guide is swept with Fixed or Forced Direction "
                                    "orientation, one guide and Constant scaling");
      }
    }
    // Guides drawn the other way round would pair the start of one with the end of the other.
    for (std::optional<Track>* other : {&guide2_, &guide3_}) {
      if (*other && (*other)->point(0.0).Distance(guide_.point(1.0)) < (*other)->point(0.0).Distance(guide_.point(0.0))) {
        (*other)->reverse();
      }
    }
    if (oneGuide && options.orientation == Orientation::Curve) {
      if (options.curve == nullptr) {
        throw std::invalid_argument("select the curve that orients the section");
      }
      curve_.emplace(*options.curve, "the orientation curve", false);
    }
    if (oneGuide && options.scaling == Scaling::ScaleCurve) {
      if (options.scaleCurve == nullptr) {
        throw std::invalid_argument("select the curve that scales the section");
      }
      scaleCurve_.emplace(*options.scaleCurve, "the scaling curve", false);
    }
    if (oneGuide && options.orientation == Orientation::FaceNormals) {
      if (faces_.empty()) {
        throw std::invalid_argument("select the faces whose normals orient the section");
      }
    }
    if (options.scaling == Scaling::Constant && !(options.scale > 0.0)) {
      throw std::invalid_argument("the scale factor must be positive");
    }
    if (options.scaling == Scaling::Blend && !(options.scaleStart > 0.0 && options.scaleEnd > 0.0)) {
      throw std::invalid_argument("the start and end scale factors must be positive");
    }
    if ((options.scaling == Scaling::Area || options.scaling == Scaling::Perimeter) && !(options.lawStart > 0.0 && options.lawEnd > 0.0)) {
      throw std::invalid_argument(std::string("the start and end ") + (options.scaling == Scaling::Area ? "areas" : "perimeters") + " must be positive");
    }
    if (oneGuide && options.orientation == Orientation::AngularLaw) {
      buildUntwisted();
    }
  }

  // The fraction of the driving curve, the spine or else the first guide, nearest `point`.
  double nearest(const gp_Pnt& point) const { return spine_ ? spine_.value().nearest(point) : guide_.nearest(point); }

  void setSection(const TopoDS_Wire& wire, double fraction) {
    section_ = fraction;
    if (!guide2_ && options_.scaling == Scaling::Area) {
      BRepBuilderAPI_MakeFace face(wire, true);
      if (!face.IsDone()) {
        throw std::invalid_argument("an area law takes a closed section in one plane");
      }
      GProp_GProps props;
      BRepGProp::SurfaceProperties(face.Face(), props);
      drawn_ = std::abs(props.Mass());
    } else if (!guide2_ && options_.scaling == Scaling::Perimeter) {
      GProp_GProps props;
      BRepGProp::LinearProperties(wire, props);
      drawn_ = props.Mass();
    } else if (!guide2_ && (options_.scaling == Scaling::ScaleCurve || options_.scaling == Scaling::ScalePoint)) {
      drawn_ = scaleDistance(fraction);
    } else {
      drawn_ = 1.0;
    }
    if (!(drawn_ > 1e-9)) {
      throw std::invalid_argument("the section has no size to scale from");
    }
    at_ = placement(fraction, true);
  }

  // The laws of scaling and angle run from `from` to `to` of the driving curve, where the body starts and ends.
  void setRange(double from, double to) {
    from_ = from;
    to_ = to;
  }

  // Refuses faces whose nearest one changes across a crease between two steps: the section would turn at once.
  void checkCreases(int steps) const {
    if (options_.orientation != Orientation::FaceNormals || guide2_) {
      return;
    }
    constexpr double crease = 10.0 * std::numbers::pi / 180.0;
    std::size_t before = 0;
    gp_Pnt beforePoint;
    for (int k = 0; k <= steps; ++k) {
      const double fraction = from_ + (to_ - from_) * k / steps;
      const gp_Pnt point = guide_.point(fraction);
      const auto [face, normal] = nearestFace(point, fraction);
      if (k > 0 && face != before) {
        double gap = 0.0;
        std::optional<gp_Vec> previous = normalOn(faces_[before], point, gap);
        if (!previous) {
          previous = normalOn(faces_[before], beforePoint, gap);
        }
        if (previous && previous->Angle(normal) > crease) {
          const long degrees = std::lround(previous->Angle(normal) * 180.0 / std::numbers::pi);
          throw std::invalid_argument("the nearest face changes from " + faceNames_[before] + " to " + faceNames_[face] + " at " +
                                      percentOf(fraction) + " of the guide across a crease of " + std::to_string(degrees) +
                                      " degrees: the faces must meet smoothly along the guide");
        }
      }
      before = face;
      beforePoint = point;
    }
  }

  // The section carried to `fraction` of the driving curve; `edges`, edges of
  // the section, are replaced by their copies.
  TopoDS_Wire copy(const TopoDS_Wire& wire, double fraction, std::vector<TopoDS_Shape>* edges) const {
    const CopyPlace to = placement(fraction, false);
    std::unique_ptr<BRepBuilderAPI_ModifyShape> made;
    if (to.similar && at_.similar) {
      gp_Trsf move;
      move.SetDisplacement(gp_Ax3(at_.origin, gp_Dir(at_.axes[2]), gp_Dir(at_.axes[0])), gp_Ax3(to.origin, gp_Dir(to.axes[2]), gp_Dir(to.axes[0])));
      if (std::abs(to.scale - 1.0) > 1e-15) {
        gp_Trsf scaling;
        scaling.SetScale(to.origin, to.scale);
        move.PreMultiply(scaling);
      }
      made = std::make_unique<BRepBuilderAPI_Transform>(wire, move, true);
    } else {
      const gp_Mat from(at_.axes[0], at_.axes[1], at_.axes[2]);
      const double size = std::max({at_.axes[0].Modulus(), at_.axes[1].Modulus(), at_.axes[2].Modulus()});
      if (std::abs(from.Determinant()) < 1e-9 * size * size * size) {
        throw std::invalid_argument("the guides meet or line up where the section lies: they give it no width");
      }
      const gp_Mat linear = gp_Mat(to.axes[0], to.axes[1], to.axes[2]).Multiplied(from.Inverted());
      gp_XYZ shift = at_.origin.XYZ();
      shift.Multiply(linear);
      const gp_GTrsf move(linear, to.origin.XYZ() - shift);
      made = std::make_unique<BRepBuilderAPI_GTransform>(wire, move, true);
    }
    if (edges != nullptr) {
      for (TopoDS_Shape& edge : *edges) {
        edge = made->ModifiedShape(edge);
      }
    }
    return TopoDS::Wire(made->Shape());
  }

  // Steps of the copies: an angular law adds one per 7.5 degrees turned.
  int steps() const {
    if (guide2_ || options_.orientation != Orientation::AngularLaw) {
      return 32;
    }
    return std::min(240, 32 + static_cast<int>(std::ceil(std::abs(options_.angleEnd - options_.angleStart) / 7.5)));
  }

 private:
  double law(double fraction) const { return (fraction - from_) / (to_ - from_); }

  double scaleDistance(double fraction) const {
    const gp_Pnt on = guide_.point(fraction);
    return on.Distance(options_.scaling == Scaling::ScaleCurve ? present(scaleCurve_).point(fraction) : gp_Pnt(vecOf(options_.scalePoint).XYZ()));
  }

  double scaleAt(double fraction) const {
    switch (options_.scaling) {
      case Scaling::Constant:
        return options_.scale;
      case Scaling::Blend: {
        const double s = law(fraction);
        const double w = options_.cubic ? s * s * (3.0 - 2.0 * s) : s;
        return options_.scaleStart + (options_.scaleEnd - options_.scaleStart) * w;
      }
      case Scaling::ScaleCurve:
      case Scaling::ScalePoint: {
        const double scale = scaleDistance(fraction) / drawn_;
        if (!(scale > 1e-6)) {
          throw std::invalid_argument("the scaling shrinks the section to nothing at " + percentOf(fraction) + " of the guide");
        }
        return scale;
      }
      case Scaling::Area:
        return std::sqrt((options_.lawStart + (options_.lawEnd - options_.lawStart) * law(fraction)) / drawn_);
      case Scaling::Perimeter:
        return (options_.lawStart + (options_.lawEnd - options_.lawStart) * law(fraction)) / drawn_;
      case Scaling::Uniform:
      case Scaling::Lateral:
        break;
    }
    return 1.0;
  }

  // The normal of `face` at its point nearest `point`, and the distance to it in `gap`.
  static std::optional<gp_Vec> normalOn(const TopoDS_Face& face, const gp_Pnt& point, double& gap) {
    const Handle(Geom_Surface) surface = BRep_Tool::Surface(face);
    double u0 = 0.0;
    double u1 = 0.0;
    double v0 = 0.0;
    double v1 = 0.0;
    BRepTools::UVBounds(face, u0, u1, v0, v1);
    // Rather than GeomAPI_ProjectPointOnSurf, whose extrema the static analyser reads as a use after free here.
    const Handle(ShapeAnalysis_Surface) analysis = new ShapeAnalysis_Surface(surface);
    const gp_Pnt2d uv = analysis->ValueOfUV(point, Precision::Confusion());
    const double slack = Precision::PConfusion();
    if (uv.X() < u0 - slack || uv.X() > u1 + slack || uv.Y() < v0 - slack || uv.Y() > v1 + slack) {
      return std::nullopt;
    }
    GeomLProp_SLProps props(surface, uv.X(), uv.Y(), 1, Precision::Confusion());
    if (!props.IsNormalDefined()) {
      return std::nullopt;
    }
    gap = analysis->Gap();
    gp_Vec normal(props.Normal());
    if (face.Orientation() == TopAbs_REVERSED) {
      normal.Reverse();
    }
    return normal;
  }

  // The rank in `faces_` of the face nearest `point`, and its normal there.
  std::pair<std::size_t, gp_Vec> nearestFace(const gp_Pnt& point, double fraction) const {
    double best = std::numeric_limits<double>::infinity();
    std::optional<std::pair<std::size_t, gp_Vec>> found;
    for (std::size_t k = 0; k < faces_.size(); ++k) {
      double gap = 0.0;
      if (const std::optional<gp_Vec> normal = normalOn(faces_[k], point, gap); normal && gap < best) {
        best = gap;
        found = std::pair{k, *normal};
      }
    }
    if (!found) {
      throw std::invalid_argument("no face given has a normal near the guide at " + percentOf(fraction) + " of its length");
    }
    return *found;
  }

  gp_Vec faceNormal(const gp_Pnt& point, double fraction) const { return nearestFace(point, fraction).second; }

  // A normal along the guide that does not twist about it, carried by double
  // reflection; the angular law turns the section from it.
  void buildUntwisted() {
    constexpr int steps = 1024;
    const gp_Vec tangent = guide_.tangent(0.0, "the guide");
    const gp_Vec reference = std::abs(tangent.Z()) < 0.9 ? gp_Vec(0.0, 0.0, 1.0) : gp_Vec(1.0, 0.0, 0.0);
    untwisted_.push_back(across(reference, tangent).Normalized());
    for (int k = 1; k <= steps; ++k) {
      untwisted_.push_back(reflected(static_cast<double>(k - 1) / steps, untwisted_.back(), static_cast<double>(k) / steps));
    }
  }

  gp_Vec reflected(double from, const gp_Vec& normal, double to) const {
    const gp_Vec t1 = guide_.tangent(to, "the guide");
    const gp_Vec v1(guide_.point(from), guide_.point(to));
    gp_Vec r = normal;
    gp_Vec t = guide_.tangent(from, "the guide");
    const double c1 = v1.SquareMagnitude();
    if (c1 > 1e-24) {
      r -= v1 * (2.0 / c1 * v1.Dot(r));
      t -= v1 * (2.0 / c1 * v1.Dot(t));
    }
    const gp_Vec v2 = t1 - t;
    const double c2 = v2.SquareMagnitude();
    if (c2 > 1e-24) {
      r -= v2 * (2.0 / c2 * v2.Dot(r));
    }
    return across(r, t1).Normalized();
  }

  CopyPlace placement(double fraction, bool atSection) const {
    if (guide2_) {
      return twoGuides(fraction);
    }
    const gp_Pnt origin = guide_.point(fraction);
    const gp_Vec tangent = guide_.tangent(fraction, "the guide");
    CopyPlace placed;
    switch (options_.orientation) {
      case Orientation::Fixed: {
        const gp_Vec start = guide_.tangent(section_, "the guide");
        placed = squareFrame(origin, start, std::abs(start.Z()) < 0.9 ? gp_Vec(0.0, 0.0, 1.0) : gp_Vec(1.0, 0.0, 0.0), "the guide", fraction);
        break;
      }
      case Orientation::Forced: {
        const gp_Vec forced = vecOf(options_.vector).Normalized();
        const gp_Vec lean = across(tangent, forced);
        if (lean.Magnitude() < 1e-9) {
          throw std::invalid_argument("the forced direction runs along the guide at " + percentOf(fraction) +
                                      " of its length: it must cross the guide everywhere");
        }
        placed.origin = origin;
        placed.axes[0] = forced.Crossed(lean.Normalized()).XYZ();
        placed.axes[1] = forced.XYZ();
        placed.axes[2] = lean.Normalized().XYZ();
        break;
      }
      case Orientation::Vector:
        placed = squareFrame(origin, tangent, vecOf(options_.vector), "the orientation vector", fraction);
        break;
      case Orientation::FaceNormals:
        placed = squareFrame(origin, tangent, faceNormal(origin, fraction), "the normal of the faces", fraction);
        break;
      case Orientation::Curve:
        placed = squareFrame(origin, tangent, gp_Vec(origin, present(curve_).point(fraction)), "the line to the orientation curve", fraction);
        break;
      case Orientation::Point:
        placed = squareFrame(origin, tangent, gp_Vec(origin, gp_Pnt(vecOf(options_.point).XYZ())), "the line to the orientation point", fraction);
        break;
      case Orientation::AngularLaw: {
        const auto last = static_cast<double>(untwisted_.size() - 1);
        const auto below = std::min(untwisted_.size() - 2, static_cast<std::size_t>(std::floor(fraction * last)));
        const gp_Vec normal = reflected(static_cast<double>(below) / last, untwisted_[below], fraction);
        const double angle =
            atSection ? 0.0 : (options_.angleStart + (options_.angleEnd - options_.angleStart) * law(fraction)) * std::numbers::pi / 180.0;
        const gp_Vec turned = normal * std::cos(angle) + tangent.Crossed(normal) * std::sin(angle);
        placed = squareFrame(origin, tangent, turned, "the guide", fraction);
        break;
      }
    }
    placed.scale = atSection ? 1.0 : scaleAt(fraction);
    return placed;
  }

  CopyPlace twoGuides(double fraction) const {
    gp_Pnt first;
    gp_Pnt second;
    gp_Pnt third;
    gp_Vec tangent;
    if (spine_) {
      const gp_Pnt on = spine_.value().point(fraction);
      tangent = spine_.value().tangent(fraction, "the spine");
      first = guide_.crossing(on, tangent, fraction, "the guide");
      second = present(guide2_).crossing(on, tangent, fraction, "the second guide");
      if (guide3_) {
        third = guide3_.value().crossing(on, tangent, fraction, "the third guide");
      }
    } else {
      first = guide_.point(fraction);
      tangent = guide_.tangent(fraction, "the guide");
      second = present(guide2_).point(fraction);
      if (guide3_) {
        third = guide3_.value().point(fraction);
      }
    }
    const gp_Vec lateral(first, second);
    if (lateral.Magnitude() < 1e-9) {
      throw std::invalid_argument("the guides meet at " + percentOf(fraction) + " of their length");
    }
    CopyPlace placed;
    placed.similar = false;
    placed.origin = first;
    placed.axes[0] = lateral.XYZ();
    if (guide3_) {
      placed.axes[1] = gp_Vec(first, third).XYZ();
      placed.axes[2] = tangent.XYZ();
      return placed;
    }
    const gp_Vec up = tangent.Crossed(lateral);
    if (up.Magnitude() < 1e-9 * lateral.Magnitude()) {
      throw std::invalid_argument("the second guide runs along the first at " + percentOf(fraction) + " of their length");
    }
    const double width = options_.scaling == Scaling::Uniform ? lateral.Magnitude() : 1.0;
    placed.axes[1] = up.Normalized().XYZ() * width;
    placed.axes[2] = tangent.XYZ() * width;
    return placed;
  }

  const Solid::SweptOptions& options_;
  Track guide_;
  std::optional<Track> guide2_;
  std::optional<Track> guide3_;
  std::optional<Track> spine_;
  std::optional<Track> curve_;
  std::optional<Track> scaleCurve_;
  std::vector<TopoDS_Face> faces_;
  std::vector<std::string> faceNames_;
  std::vector<gp_Vec> untwisted_;
  double section_ = 0.0;
  double from_ = 0.0;
  double to_ = 1.0;
  double drawn_ = 1.0;
  CopyPlace at_;
};

// One section placed along smooth guides at even steps of length, and the body
// made through the copies, its faces named into `naming`.
TopoDS_Shape sampledSweep(const Curve& section, const std::string& label, const Curve& guide, const Solid::SweptOptions& options,
                          std::vector<TopoDS_Face> faces, std::vector<std::string> faceNames, const std::string& prefix,
                          FaceNaming& naming) {
  const std::array<const Curve*, 1> sections{&section};
  const TopoDS_Wire wire = sectionWires(sections, options.solid, "swept body").front();
  SampledSweep sweep(guide, options, std::move(faces), std::move(faceNames));
  const double at = sweep.nearest(gp_Pnt(centreOf(wire)));
  sweep.setSection(wire, at);
  double from = 0.0;
  double to = 1.0;
  if (options.endsOfGuides) {
    (at > 1.0 - 1e-6 ? to : from) = at;
    if (!(to - from > 1e-6)) {
      throw std::invalid_argument("the section lies at the end of the guide: nothing would be swept");
    }
  }
  sweep.setRange(from, to);
  const int steps = sweep.steps();
  sweep.checkCreases(steps);
  const Curve::Impl& first = section.impl();
  std::vector<TopoDS_Shape> firstEdges(first.edges.begin(), first.edges.end());
  BRepOffsetAPI_ThruSections maker(options.solid, false, 1e-6);
  maker.CheckCompatibility(false);
  for (int k = 0; k <= steps; ++k) {
    maker.AddWire(sweep.copy(wire, from + (to - from) * k / steps, k == 0 ? &firstEdges : nullptr));
  }
  maker.Build();
  if (!maker.IsDone() || maker.Shape().IsNull()) {
    throw std::runtime_error("the section could not be swept along these guides");
  }
  TopoDS_Shape shape = maker.Shape();
  if (options.solid && volumeOf(shape) < 0.0) {
    shape.Reverse();
  }
  if (!BRepCheck_Analyzer(shape).IsValid() || (options.solid && (solidsOf(shape).empty() || !(volumeOf(shape) > 0.0)))) {
    throw std::runtime_error("the swept body is invalid: the section may cross itself as it turns or shrinks");
  }
  if (options.solid) {
    TopTools_IndexedMapOfShape made;
    TopExp::MapShapes(shape, TopAbs_FACE, made);
    if (made.Contains(maker.FirstShape())) {
      naming.bind({maker.FirstShape()}, prefix + ":start");
    }
    if (made.Contains(maker.LastShape())) {
      naming.bind({maker.LastShape()}, prefix + ":end");
    }
  }
  nameSides(shape, first, label, prefix, naming, [&](std::size_t k) { return std::vector<TopoDS_Shape>{maker.GeneratedFace(firstEdges[k])}; });
  return shape;
}

// Whether every tangent of the guide is square to `vector`: there, holding the
// section square to the guide and keeping its angle to the vector are one.
bool squareTo(const BRepAdaptor_CompCurve& along, const gp_Dir& vector) {
  constexpr int samples = 128;
  const double start = along.FirstParameter();
  const double step = (along.LastParameter() - start) / samples;
  for (int k = 0; k <= samples; ++k) {
    gp_Pnt point;
    gp_Vec tangent;
    along.D1(start + step * k, point, tangent);
    if (tangent.Magnitude() > 1e-12 && std::abs(vector.Dot(gp_Dir(tangent))) > 1e-9) {
      return false;
    }
  }
  return true;
}

}  // namespace

Solid Solid::swept(std::span<const Curve* const> sections, std::span<const std::string> labels, const Curve& guide, const SweptOptions& options,
                   const std::string& prefix) {
  if (sections.empty()) {
    throw std::invalid_argument("a swept surface needs one section at least");
  }
  if (options.scaling == SweptOptions::Scaling::Constant && !(options.scale > 0.0)) {
    throw std::invalid_argument("the scale factor must be positive");
  }
  return guarded("swept", [&] {
    const Curve::Impl& path = guide.impl();
    const auto chain = chainOf(path);
    if (!chain) {
      throw std::invalid_argument("the guide must be one chain of curves: this one branches or is in several pieces");
    }
    const TopoDS_Wire spine = wireOf(path, *chain);
    const BRepAdaptor_CompCurve along(spine);
    gp_Pnt origin;
    gp_Vec leaving;
    along.D1(along.FirstParameter(), origin, leaving);
    if (leaving.Magnitude() < 1e-12) {
      throw std::invalid_argument("the guide has no direction at its start");
    }
    using Orientation = SweptOptions::Orientation;
    const bool byVector = options.orientation == Orientation::Vector || options.orientation == Orientation::Forced;
    if (byVector) {
      const gp_Dir binormal = toDir(options.vector);
      constexpr int samples = 128;
      const double start = along.FirstParameter();
      const double step = (along.LastParameter() - start) / samples;
      for (int k = 0; k <= samples; ++k) {
        gp_Pnt point;
        gp_Vec tangent;
        along.D1(start + step * k, point, tangent);
        if (tangent.Magnitude() > 1e-12 && std::abs(binormal.Dot(gp_Dir(tangent))) > 1.0 - 1e-6) {
          throw std::invalid_argument("the orientation vector runs along the guide at " + std::to_string(k * 100 / samples) +
                                      "% of its length: it must cross the guide everywhere");
        }
      }
    }
    // The kernel's sweep keeps the angle of the section to a binormal, which is
    // Forced Direction, and is Vector Direction only along a guide square to the
    // vector; every other option is sampled.
    const bool kernelSweep = options.guide2 == nullptr && options.spine == nullptr && !options.endsOfGuides &&
                             options.scaling == SweptOptions::Scaling::Constant &&
                             (options.orientation == Orientation::Fixed || options.orientation == Orientation::Forced ||
                              (options.orientation == Orientation::Vector && squareTo(along, toDir(options.vector))));
    if (!kernelSweep) {
      if (sections.size() != 1) {
        throw std::invalid_argument("these orientation, scaling, guide or location options take one section: " + std::to_string(sections.size()) +
                                    " are given");
      }
      std::vector<TopoDS_Face> faces;
      std::vector<std::string> faceNames;
      if (options.orientation == Orientation::FaceNormals && options.faceOwner != nullptr) {
        const std::vector<std::string>& names = options.faceOwner->impl_->faceNames;
        for (const std::uint32_t id : options.faces) {
          faces.push_back(faceById(options.faceOwner->impl_->shape, id));
          faceNames.push_back(id >= 1 && id <= names.size() ? names[id - 1] : "face " + std::to_string(id));
        }
      }
      FaceNaming naming;
      auto impl = std::make_unique<Impl>();
      impl->shape = sampledSweep(*sections.front(), labels.front(), guide, options, std::move(faces), std::move(faceNames), prefix, naming);
      impl->faceNames = naming.inOrder(impl->shape, prefix + ":");
      return Solid(std::move(impl));
    }
    BRepOffsetAPI_MakePipeShell maker(spine);
    if (byVector) {
      maker.SetMode(toDir(options.vector));
    } else {
      maker.SetMode(gp_Ax2(origin, gp_Dir(leaving)));
    }
    if (!smooth(path, *chain)) {
      maker.SetTransitionMode(BRepBuilderAPI_RightCorner);
    }
    // The kernel's sweep blends the sections in the order it is given them,
    // which has to be their order along the guide: they are sorted by where
    // the guide passes nearest to their centres.
    std::vector<TopoDS_Wire> given = sectionWires(sections, options.solid, "swept body");
    std::vector<std::size_t> order(given.size());
    std::vector<double> where(given.size());
    for (std::size_t k = 0; k < given.size(); ++k) {
      order[k] = k;
      where[k] = nearestOn(along, gp_Pnt(centreOf(given[k])));
    }
    std::stable_sort(order.begin(), order.end(), [&](std::size_t a, std::size_t b) { return where[a] < where[b]; });
    std::vector<TopoDS_Wire> wires;
    wires.reserve(order.size());
    for (const std::size_t k : order) {
      wires.push_back(given[k]);
    }
    alignSections(wires, BRep_Tool::IsClosed(wires.front()), false);
    const Curve::Impl& first = sections[order.front()]->impl();
    const std::string& firstLabel = labels[order.front()];
    std::vector<TopoDS_Shape> firstEdges(first.edges.begin(), first.edges.end());
    for (std::size_t k = 0; k < wires.size(); ++k) {
      if (options.scale != 1.0) {
        gp_Trsf scaling;
        scaling.SetScale(along.Value(where[order[k]]), options.scale);
        BRepBuilderAPI_Transform scaled(wires[k], scaling, true);
        if (k == 0) {
          for (TopoDS_Shape& edge : firstEdges) {
            edge = scaled.ModifiedShape(edge);
          }
        }
        wires[k] = TopoDS::Wire(scaled.Shape());
      }
      maker.Add(wires[k], false, false);
    }
    maker.Build();
    if (!maker.IsDone()) {
      throw std::runtime_error("the sections could not be swept along this guide");
    }
    if (options.solid && !maker.MakeSolid()) {
      throw std::runtime_error("the swept sections could not be closed into a solid");
    }
    auto impl = std::make_unique<Impl>();
    impl->shape = maker.Shape();
    if (options.solid && volumeOf(impl->shape) < 0.0) {
      impl->shape.Reverse();
    }
    if (!BRepCheck_Analyzer(impl->shape).IsValid() ||
        (options.solid && (solidsOf(impl->shape).empty() || !(volumeOf(impl->shape) > 0.0)))) {
      throw std::runtime_error("the swept body is invalid: the sections may cross themselves along the bends of the guide");
    }
    FaceNaming naming;
    if (options.solid) {
      TopTools_IndexedMapOfShape made;
      TopExp::MapShapes(impl->shape, TopAbs_FACE, made);
      const auto caps = [&](const TopoDS_Shape& end, const std::string& name) {
        std::vector<TopoDS_Shape> faces;
        for (TopExp_Explorer face(end, TopAbs_FACE); face.More(); face.Next()) {
          if (made.Contains(face.Current())) {
            faces.push_back(face.Current());
          }
        }
        naming.bind(faces, name);
      };
      caps(maker.FirstShape(), prefix + ":start");
      caps(maker.LastShape(), prefix + ":end");
    }
    nameSides(impl->shape, first, firstLabel, prefix, naming, [&](std::size_t k) {
      std::vector<TopoDS_Shape> faces;
      for (const TopoDS_Shape& face : maker.Generated(firstEdges[k])) {
        faces.push_back(face);
      }
      return faces;
    });
    impl->faceNames = naming.inOrder(impl->shape, prefix + ":");
    return Solid(std::move(impl));
  });
}

Solid Solid::wrappedFace(std::uint32_t faceId, const Frame& flat, double radius, double neutral, double inner, double outer, const std::string& prefix) const {
  if (!(neutral > 0.0) || !(inner > 0.0) || !(outer > inner)) {
    throw std::invalid_argument("a face is wrapped between two radii, the inner one positive, at a positive neutral radius");
  }
  return guarded("wrap", [&] {
    const TopoDS_Face face = faceById(impl_->shape, faceId);
    const gp_Pnt origin = toPnt(flat.origin);
    const gp_Dir along = toDir(flat.x);
    const gp_Dir across = toDir(flat.y);
    const gp_Dir normal = toDir(flat.normal);
    // In this plane X is the arc length across and Y the length along the axis; the cylinder's parameters are the
    // angle and the length along the axis, so the affinity dividing X by the neutral radius maps one onto the other.
    const gp_Pln plane(gp_Ax3(origin, normal.Reversed(), across));
    gp_GTrsf2d squeeze;
    squeeze.SetAffinity(gp_Ax2d(gp_Pnt2d(0.0, 0.0), gp_Dir2d(0.0, 1.0)), 1.0 / neutral);
    // The seam of the cylinder lies opposite the start of the strip: the strip runs from the angle pi, so a cutout that
    // reaches over its start from the web has no edge on the seam.
    const double start = std::numbers::pi;
    const gp_Ax3 axes(origin.Translated(gp_Vec(normal) * radius), along, normal);
    const TopoDS_Wire outerWire = BRepTools::OuterWire(face);
    std::vector<TopoDS_Wire> sources{outerWire};
    for (TopExp_Explorer wire(face, TopAbs_WIRE); wire.More(); wire.Next()) {
      if (!wire.Current().IsSame(outerWire)) {
        sources.push_back(TopoDS::Wire(wire.Current()));
      }
    }

    // Each skin keeps its edges in the order of the source wires, so that the sides pair them one to one; an edge the
    // fix split is a run of pieces, paired piece by piece.
    struct Skin {
      TopoDS_Face face;
      std::vector<std::vector<TopoDS_Edge>> edges;
    };
    const auto skinAt = [&](double r) {
      const Handle(Geom_CylindricalSurface) surface = new Geom_CylindricalSurface(axes, r);
      const gp_Cylinder cylinder(axes, r);
      NCollection_DataMap<TopoDS_Shape, TopoDS_Vertex, TopTools_ShapeMapHasher> vertices;
      const auto vertexOf = [&](const TopoDS_Vertex& source) {
        if (!vertices.IsBound(source)) {
          const gp_Vec d(origin, BRep_Tool::Pnt(source));
          TopoDS_Vertex made;
          BRep_Builder().MakeVertex(made, ElSLib::Value(start + d.Dot(gp_Vec(across)) / neutral, d.Dot(gp_Vec(along)), cylinder),
                                    std::max(1e-6, 2.0 * BRep_Tool::Tolerance(source)));
          vertices.Bind(source, made);
        }
        return vertices.Find(source);
      };
      std::vector<TopoDS_Edge> made;
      std::vector<TopoDS_Wire> wires;
      for (const TopoDS_Wire& source : sources) {
        BRep_Builder builder;
        TopoDS_Wire wire;
        builder.MakeWire(wire);
        // Twice the area the wire encloses in the parameters of the cylinder, positive when it turns counterclockwise.
        double area = 0.0;
        for (BRepTools_WireExplorer explorer(source, face); explorer.More(); explorer.Next()) {
          const TopoDS_Edge& edge = explorer.Current();
          double first = 0.0;
          double last = 0.0;
          const Handle(Geom_Curve) curve = BRep_Tool::Curve(edge, first, last);
          if (curve.IsNull()) {
            throw std::runtime_error("an edge of the face to wrap has no curve");
          }
          const Handle(Geom2d_Curve) drawn = GeomAPI::To2d(new Geom_TrimmedCurve(curve, first, last), plane);
          const Handle(Geom2d_Curve) wrapped = GeomLib::GTransform(Geom2dConvert::CurveToBSplineCurve(drawn), squeeze);
          if (wrapped.IsNull()) {
            throw std::runtime_error("an edge of the face could not be wrapped");
          }
          wrapped->Translate(gp_Vec2d(start, 0.0));
          TopoDS_Vertex from;
          TopoDS_Vertex to;
          TopExp::Vertices(edge, from, to);
          BRepBuilderAPI_MakeEdge maker(wrapped, surface, vertexOf(from), vertexOf(to), wrapped->FirstParameter(), wrapped->LastParameter());
          if (!maker.IsDone()) {
            throw std::runtime_error("an edge of the face could not be wrapped");
          }
          TopoDS_Edge piece = maker.Edge();
          BRepLib::BuildCurves3d(piece);
          piece.Orientation(edge.Orientation());
          builder.Add(wire, piece);
          made.push_back(piece);
          const bool reversed = edge.Orientation() == TopAbs_REVERSED;
          const int samples = 32;
          const double a = wrapped->FirstParameter();
          const double b = wrapped->LastParameter();
          for (int k = 0; k < samples; ++k) {
            const gp_Pnt2d one = wrapped->Value(a + (b - a) * (reversed ? samples - k : k) / samples);
            const gp_Pnt2d two = wrapped->Value(a + (b - a) * (reversed ? samples - k - 1 : k + 1) / samples);
            area += one.X() * two.Y() - two.X() * one.Y();
          }
        }
        // The outer wire turns counterclockwise round the face and a hole the other way, whatever orientation the
        // source face gave its wires.
        if (wires.empty() ? area < 0.0 : area > 0.0) {
          wire.Reverse();
        }
        wires.push_back(wire);
      }
      BRepBuilderAPI_MakeFace maker(surface, wires.front(), Standard_False);
      for (std::size_t k = 1; k < wires.size(); ++k) {
        maker.Add(wires[k]);
      }
      if (!maker.IsDone()) {
        throw std::runtime_error("the wrapped face could not be made");
      }
      ShapeFix_Face fix(maker.Face());
      const Handle(ShapeBuild_ReShape) context = new ShapeBuild_ReShape();
      fix.SetContext(context);
      fix.Perform();
      Skin skin;
      skin.face = fix.Face();
      for (const TopoDS_Edge& edge : made) {
        std::vector<TopoDS_Edge> pieces;
        for (TopExp_Explorer piece(context->Apply(edge), TopAbs_EDGE); piece.More(); piece.Next()) {
          pieces.push_back(TopoDS::Edge(piece.Current()));
        }
        skin.edges.push_back(std::move(pieces));
      }
      return skin;
    };
    const Skin low = skinAt(inner);
    const Skin high = skinAt(outer);

    BRepBuilderAPI_Sewing sewing(1e-6);
    sewing.Add(low.face);
    sewing.Add(high.face);
    std::vector<TopoDS_Face> sides;
    for (std::size_t k = 0; k < low.edges.size(); ++k) {
      if (low.edges[k].size() != high.edges[k].size()) {
        throw std::runtime_error("the wrapped face was mended differently on its two radii");
      }
      for (std::size_t j = 0; j < low.edges[k].size(); ++j) {
        sides.push_back(BRepFill::Face(low.edges[k][j], high.edges[k][j]));
        sewing.Add(sides.back());
      }
    }
    sewing.Perform();
    const TopoDS_Shape sewed = sewing.SewedShape();
    const std::vector<TopoDS_Shape> shells = sewed.IsNull() ? std::vector<TopoDS_Shape>{} : shellsOf(sewed);
    if (shells.size() != 1) {
      throw std::runtime_error("the wrapped face does not close into a solid");
    }
    const TopoDS_Solid solid = outwardSolid(shells.front());
    if (!BRepCheck_Analyzer(solid).IsValid() || !(volumeOf(solid) > 0.0)) {
      throw std::runtime_error("the wrapped face does not give a valid solid");
    }
    FaceNaming naming;
    const auto bindTo = [&](const TopoDS_Shape& made, const std::string& name) {
      std::vector<TopoDS_Shape> images;
      if (sewing.IsModified(made)) {
        for (TopExp_Explorer piece(sewing.Modified(made), TopAbs_FACE); piece.More(); piece.Next()) {
          images.push_back(piece.Current());
        }
      } else {
        images.push_back(made);
      }
      naming.bind(images, name);
    };
    bindTo(low.face, prefix + ":inner");
    bindTo(high.face, prefix + ":outer");
    for (const TopoDS_Face& side : sides) {
      bindTo(side, prefix + ":side");
    }
    auto impl = std::make_unique<Impl>();
    impl->shape = solid;
    impl->faceNames = naming.inOrder(solid, prefix + ":");
    return Solid(std::move(impl));
  });
}

namespace {

// The span of the flat knots `knots` (degree `degree`, `poles` poles) that holds `u`.
int spanOf(const std::vector<double>& knots, int degree, int poles, double u) {
  if (u >= knots[static_cast<std::size_t>(poles)]) {
    return poles - 1;
  }
  if (u <= knots[static_cast<std::size_t>(degree)]) {
    return degree;
  }
  int low = degree;
  int high = poles;
  int mid = (low + high) / 2;
  while (u < knots[static_cast<std::size_t>(mid)] || u >= knots[static_cast<std::size_t>(mid) + 1]) {
    (u < knots[static_cast<std::size_t>(mid)] ? high : low) = mid;
    mid = (low + high) / 2;
  }
  return mid;
}

// The degree + 1 basis functions not zero at `u` in `span`, and their
// derivatives up to `order` (at most the degree): row k holds the k-th.
std::vector<std::vector<double>> basisAt(const std::vector<double>& knots, int degree, int span, double u, int order) {
  const auto p = static_cast<std::size_t>(degree);
  const auto at = [&](int k) { return knots[static_cast<std::size_t>(k)]; };
  std::vector<std::vector<double>> ndu(p + 1, std::vector<double>(p + 1, 0.0));
  std::vector<double> left(p + 1, 0.0);
  std::vector<double> right(p + 1, 0.0);
  ndu[0][0] = 1.0;
  for (std::size_t j = 1; j <= p; ++j) {
    left[j] = u - at(span + 1 - static_cast<int>(j));
    right[j] = at(span + static_cast<int>(j)) - u;
    double saved = 0.0;
    for (std::size_t r = 0; r < j; ++r) {
      ndu[j][r] = right[r + 1] + left[j - r];
      const double temp = ndu[r][j - 1] / ndu[j][r];
      ndu[r][j] = saved + right[r + 1] * temp;
      saved = left[j - r] * temp;
    }
    ndu[j][j] = saved;
  }
  const int n = std::min(order, degree);
  std::vector<std::vector<double>> ders(static_cast<std::size_t>(n) + 1, std::vector<double>(p + 1, 0.0));
  for (std::size_t j = 0; j <= p; ++j) {
    ders[0][j] = ndu[j][p];
  }
  std::array<std::vector<double>, 2> a{std::vector<double>(p + 1, 0.0), std::vector<double>(p + 1, 0.0)};
  for (int r = 0; r <= degree; ++r) {
    std::size_t s1 = 0;
    std::size_t s2 = 1;
    a[0][0] = 1.0;
    for (int k = 1; k <= n; ++k) {
      double d = 0.0;
      const int rk = r - k;
      const int pk = degree - k;
      const auto ix = [](int i) { return static_cast<std::size_t>(i); };
      if (r >= k) {
        a[s2][0] = a[s1][0] / ndu[ix(pk + 1)][ix(rk)];
        d = a[s2][0] * ndu[ix(rk)][ix(pk)];
      }
      const int j1 = rk >= -1 ? 1 : -rk;
      const int j2 = r - 1 <= pk ? k - 1 : degree - r;
      for (int j = j1; j <= j2; ++j) {
        a[s2][ix(j)] = (a[s1][ix(j)] - a[s1][ix(j - 1)]) / ndu[ix(pk + 1)][ix(rk + j)];
        d += a[s2][ix(j)] * ndu[ix(rk + j)][ix(pk)];
      }
      if (r <= pk) {
        a[s2][ix(k)] = -a[s1][ix(k - 1)] / ndu[ix(pk + 1)][ix(r)];
        d += a[s2][ix(k)] * ndu[ix(r)][ix(pk)];
      }
      ders[ix(k)][ix(r)] = d;
      std::swap(s1, s2);
    }
  }
  double factor = degree;
  for (std::size_t k = 1; k <= static_cast<std::size_t>(n); ++k) {
    for (std::size_t j = 0; j <= p; ++j) {
      ders[k][j] *= factor;
    }
    factor *= degree - static_cast<int>(k);
  }
  return ders;
}

// One B-spline through values and derivatives at given parameters of [0, 1],
// or matching a derivative at 0 with the same at 1 (`closure`), with as many
// poles as conditions. The knots average the parameters of the conditions, so
// that the system is well posed; it is solved once for many right-hand sides.
class Interpolation {
 public:
  struct Condition {
    double at = 0.0;
    int order = 0;
    bool closure = false;
  };

  Interpolation(const std::vector<Condition>& conditions, int maxDegree) {
    const int count = static_cast<int>(conditions.size());
    if (count < 2) {
      throw std::invalid_argument("a surface through curves needs two sections at least");
    }
    degree_ = std::min(maxDegree, count - 1);
    poles_ = count;
    std::vector<double> sites;
    for (const Condition& condition : conditions) {
      if (condition.closure) {
        sites.push_back(condition.order == 1 ? 0.0 : 1.0);
      } else {
        sites.push_back(condition.at);
      }
    }
    std::sort(sites.begin(), sites.end());
    knots_.assign(static_cast<std::size_t>(degree_) + 1, 0.0);
    for (int j = 1; j <= poles_ - degree_ - 1; ++j) {
      double sum = 0.0;
      for (int i = j; i < j + degree_; ++i) {
        sum += sites[static_cast<std::size_t>(i)];
      }
      knots_.push_back(sum / degree_);
    }
    knots_.insert(knots_.end(), static_cast<std::size_t>(degree_) + 1, 1.0);
    factor(conditions);
  }

  // Of the degree given, with its inner knots at `breaks`: as many conditions as the degree plus the breaks plus one.
  Interpolation(const std::vector<Condition>& conditions, int degree, const std::vector<double>& breaks) {
    degree_ = degree;
    poles_ = static_cast<int>(conditions.size());
    if (poles_ != static_cast<int>(breaks.size()) + degree + 1) {
      throw std::logic_error("the knots given do not match the conditions");
    }
    knots_.assign(static_cast<std::size_t>(degree_) + 1, 0.0);
    knots_.insert(knots_.end(), breaks.begin(), breaks.end());
    knots_.insert(knots_.end(), static_cast<std::size_t>(degree_) + 1, 1.0);
    factor(conditions);
  }

  void factor(const std::vector<Condition>& conditions) {
    const std::size_t n = conditions.size();
    lu_.assign(n * n, 0.0);
    for (std::size_t row = 0; row < n; ++row) {
      const Condition& condition = conditions[row];
      addBasis(row, condition.closure ? 0.0 : condition.at, condition.order, 1.0);
      if (condition.closure) {
        addBasis(row, 1.0, condition.order, -1.0);
      }
    }
    pivots_.resize(n);
    for (std::size_t c = 0; c < n; ++c) {
      std::size_t best = c;
      for (std::size_t r = c + 1; r < n; ++r) {
        if (std::abs(lu_[r * n + c]) > std::abs(lu_[best * n + c])) {
          best = r;
        }
      }
      pivots_[c] = best;
      if (best != c) {
        for (std::size_t k = 0; k < n; ++k) {
          std::swap(lu_[c * n + k], lu_[best * n + k]);
        }
      }
      const double pivot = lu_[c * n + c];
      if (std::abs(pivot) < 1e-12) {
        throw std::runtime_error("the sections cannot be interpolated with these conditions: the system is singular");
      }
      for (std::size_t r = c + 1; r < n; ++r) {
        const double ratio = lu_[r * n + c] / pivot;
        lu_[r * n + c] = ratio;
        for (std::size_t k = c + 1; k < n; ++k) {
          lu_[r * n + k] -= ratio * lu_[c * n + k];
        }
      }
    }
  }

  std::vector<gp_XYZ> solve(std::vector<gp_XYZ> rhs) const {
    const std::size_t n = pivots_.size();
    for (std::size_t c = 0; c < n; ++c) {
      std::swap(rhs[c], rhs[pivots_[c]]);
    }
    for (std::size_t c = 0; c < n; ++c) {
      for (std::size_t r = c + 1; r < n; ++r) {
        rhs[r] -= rhs[c] * lu_[r * n + c];
      }
    }
    for (std::size_t c = n; c-- > 0;) {
      for (std::size_t k = c + 1; k < n; ++k) {
        rhs[c] -= rhs[k] * lu_[c * n + k];
      }
      rhs[c] /= lu_[c * n + c];
    }
    return rhs;
  }

  gp_XYZ value(const std::vector<gp_XYZ>& poles, double u) const {
    const int span = spanOf(knots_, degree_, poles_, u);
    const auto basis = basisAt(knots_, degree_, span, u, 0);
    gp_XYZ sum(0.0, 0.0, 0.0);
    for (int j = 0; j <= degree_; ++j) {
      sum += poles[static_cast<std::size_t>(span) - static_cast<std::size_t>(degree_) + static_cast<std::size_t>(j)] * basis[0][static_cast<std::size_t>(j)];
    }
    return sum;
  }

  int degree() const { return degree_; }
  int poles() const { return poles_; }

  // The distinct knots and their multiplicities, as the kernel takes them.
  std::pair<TColStd_Array1OfReal, TColStd_Array1OfInteger> knots() const {
    std::vector<double> values;
    std::vector<int> counts;
    for (const double knot : knots_) {
      if (!values.empty() && std::abs(knot - values.back()) < 1e-12) {
        ++counts.back();
      } else {
        values.push_back(knot);
        counts.push_back(1);
      }
    }
    TColStd_Array1OfReal distinct(1, static_cast<int>(values.size()));
    TColStd_Array1OfInteger multiplicities(1, static_cast<int>(values.size()));
    for (std::size_t k = 0; k < values.size(); ++k) {
      distinct(static_cast<int>(k) + 1) = values[k];
      multiplicities(static_cast<int>(k) + 1) = counts[k];
    }
    return {distinct, multiplicities};
  }

 private:
  void addBasis(std::size_t row, double u, int order, double sign) {
    if (order > degree_) {
      return;
    }
    const int span = spanOf(knots_, degree_, poles_, u);
    const auto basis = basisAt(knots_, degree_, span, u, order);
    const auto n = static_cast<std::size_t>(poles_);
    for (int j = 0; j <= degree_; ++j) {
      lu_[row * n + static_cast<std::size_t>(span - degree_ + j)] += sign * basis[static_cast<std::size_t>(order)][static_cast<std::size_t>(j)];
    }
  }

  int degree_ = 0;
  int poles_ = 0;
  std::vector<double> knots_;
  std::vector<double> lu_;
  std::vector<std::size_t> pivots_;
};

using Alignment = Solid::SectionOptions::Alignment;
using EndContinuity = Solid::SectionOptions::EndContinuity;
using Flow = Solid::SectionOptions::Flow;
using Construction = Solid::SectionOptions::Construction;

// A section of a sampled loft: a point, or a curve read through the common
// fraction `s` of the alignment, by a table of the parameters of the curve at
// increasing values of `s`. A closed curve's table may run past its last
// parameter, read again from its first.
struct LoftSection {
  std::optional<gp_Pnt> point;
  TopoDS_Wire wire;
  Handle(BRepAdaptor_CompCurve) curve;
  bool closed = false;
  std::vector<double> s;
  std::vector<double> t;
  // The fractions of its corners, between segments.
  std::vector<double> corners;

  double period() const { return curve->LastParameter() - curve->FirstParameter(); }

  double parameterAt(double fraction) const {
    if (closed) {
      fraction -= std::floor(fraction);
    }
    fraction = std::clamp(fraction, s.front(), s.back());
    // Where a section runs on past the range shared, its table stays at 0 or 1
    // over that stretch: the range is entered at the last 0 and left at the first 1.
    const auto above = std::upper_bound(s.begin(), s.end(), fraction);
    double at = t[static_cast<std::size_t>(std::lower_bound(s.begin(), s.end(), fraction) - s.begin())];
    if (above != s.end()) {
      const auto k = static_cast<std::size_t>(above - s.begin());
      const double span = s[k] - s[k - 1];
      at = t[k - 1] + (t[k] - t[k - 1]) * (span > 0.0 ? (fraction - s[k - 1]) / span : 0.0);
    }
    if (closed && at > curve->LastParameter()) {
      at -= period();
    }
    return at;
  }

  double fractionAt(double parameter) const {
    if (closed && parameter < t.front()) {
      parameter += period();
    }
    const auto above = std::upper_bound(t.begin(), t.end(), parameter);
    if (above == t.end()) {
      return s.back();
    }
    if (above == t.begin()) {
      return s.front();
    }
    const auto k = static_cast<std::size_t>(above - t.begin());
    return s[k - 1] + (s[k] - s[k - 1]) * (parameter - t[k - 1]) / (t[k] - t[k - 1]);
  }

  gp_Pnt at(double fraction) const { return point ? *point : curve->Value(parameterAt(fraction)); }

  gp_Vec tangent(double fraction) const {
    gp_Pnt here;
    gp_Vec d1;
    curve->D1(parameterAt(fraction), here, d1);
    return d1;
  }
};

// The parameters of `curve`, the adaptor of `wire`, where its segments meet, from its first to its last. The adaptor
// gives each segment a unit span rather than its own range (a circle runs over 0 to 1, not 0 to 2 pi): the spacing whose
// joints land on the vertices of the wire is kept, so that neither reading is taken on trust.
std::vector<double> junctions(const TopoDS_Wire& wire, const Adaptor3d_Curve& curve) {
  const std::vector<TopoDS_Edge> edges = edgesInOrder(wire);
  const double first = curve.FirstParameter();
  const double last = curve.LastParameter();
  const std::size_t n = edges.size();
  std::vector<double> byUnit{first};
  std::vector<double> byRange{first};
  for (std::size_t k = 0; k < n; ++k) {
    double from = 0.0;
    double to = 0.0;
    BRep_Tool::Range(edges[k], from, to);
    byRange.push_back(byRange.back() + (to - from));
    byUnit.push_back(first + (last - first) * static_cast<double>(k + 1) / static_cast<double>(n));
  }
  std::vector<gp_Pnt> vertices;
  for (TopExp_Explorer vertex(wire, TopAbs_VERTEX); vertex.More(); vertex.Next()) {
    vertices.push_back(BRep_Tool::Pnt(TopoDS::Vertex(vertex.Current())));
  }
  const auto miss = [&](const std::vector<double>& at) {
    double worst = 0.0;
    for (std::size_t k = 1; k < n; ++k) {
      const gp_Pnt here = curve.Value(at[k]);
      double nearest = std::numeric_limits<double>::infinity();
      for (const gp_Pnt& vertex : vertices) {
        nearest = std::min(nearest, here.Distance(vertex));
      }
      worst = std::max(worst, nearest);
    }
    return worst;
  };
  std::vector<double> at = miss(byUnit) <= miss(byRange) ? byUnit : byRange;
  at.back() = last;
  return at;
}

// The table of a section from values of the alignment measure at a dense run of
// parameters, increasing.
void tabulate(LoftSection& section, const std::function<double(const gp_Pnt&)>& measure, std::vector<double>& values) {
  constexpr int steps = 1024;
  const double first = section.curve->FirstParameter();
  const double step = section.period() / steps;
  section.t.clear();
  values.clear();
  for (int k = 0; k <= steps; ++k) {
    section.t.push_back(first + step * k);
    values.push_back(measure(section.curve->Value(section.t.back())));
  }
}

struct EndField {
  std::vector<gp_XYZ> first;
  std::vector<gp_XYZ> second;
};

struct LoftPiece {
  double from = 0.0;
  double to = 1.0;
  bool periodic = false;
};

class SampledLoft {
 public:
  SampledLoft(std::vector<TopoDS_Wire> wires, const Solid::SectionOptions& options, const std::array<std::vector<TopoDS_Face>, 2>& endFaces,
              std::span<const std::optional<gp_Pnt>> origins)
      : options_(options), endFaces_(endFaces) {
    checkOptions(wires);
    const bool closed = BRep_Tool::IsClosed(wires.front());
    if (!options.starts.empty() && options.starts.size() != wires.size()) {
      throw std::invalid_argument("the section starts are one per section: " + std::to_string(options.starts.size()) + " for " +
                                  std::to_string(wires.size()) + " sections");
    }
    alignSections(wires, closed, true, origins, options.starts);
    if (options.startPoint) {
      sections_.push_back(pointSection(*options.startPoint));
    }
    for (const TopoDS_Wire& wire : wires) {
      LoftSection section;
      section.wire = wire;
      section.curve = new BRepAdaptor_CompCurve(wire);
      section.closed = closed;
      sections_.push_back(std::move(section));
    }
    if (options.endPoint) {
      sections_.push_back(pointSection(*options.endPoint));
    }
    firstCurve_ = options.startPoint ? 1 : 0;
    if (options.construction == Construction::SplinePoints) {
      splineSections();
    }
    measure();
    spacing();
    for (std::size_t end = 0; end < 2; ++end) {
      if ((end == 0 ? options.first : options.last).flow == Flow::AdjacentEdges && constrained(end)) {
        sideEdges_[end] = sideEdges(end);
      }
    }
  }

  // The faces of the loft between its pieces, each with the fraction its piece starts at.
  std::vector<std::pair<TopoDS_Face, double>> faces() {
    std::vector<std::pair<TopoDS_Face, double>> made;
    for (const LoftPiece& piece : pieces()) {
      Handle(Geom_BSplineSurface) surface = pieceSurface(piece);
      if (options_.rebuildDegree > 0) {
        surface = options_.rebuildAutoFit ? autoFitted(surface) : rebuilt(surface);
      }
      std::vector<std::pair<Handle(Geom_BSplineSurface), double>> spans{{surface, 0.5 * (piece.from + piece.to)}};
      // Round sections that start on a corner the one surface closes without being smooth across its seam: it is cut
      // in two halves, each a face.
      if (whole() && sections_[firstCurve_].closed && !piece.periodic) {
        spans.clear();
        double u0 = 0.0;
        double u1 = 0.0;
        double v0 = 0.0;
        double v1 = 0.0;
        surface->Bounds(u0, u1, v0, v1);
        const double middle = 0.5 * (u0 + u1);
        for (const bool second : {false, true}) {
          Handle(Geom_BSplineSurface) half = Handle(Geom_BSplineSurface)::DownCast(surface->Copy());
          half->Segment(second ? middle : u0, second ? u1 : middle, v0, v1);
          spans.emplace_back(half, piece.from + (second ? 0.75 : 0.25) * (piece.to - piece.from));
        }
      }
      if (options_.splitOutput && v_.size() > 2) {
        const auto along = std::move(spans);
        spans.clear();
        for (const auto& [each, at] : along) {
          for (std::size_t k = 0; k + 1 < v_.size(); ++k) {
            Handle(Geom_BSplineSurface) span = Handle(Geom_BSplineSurface)::DownCast(each->Copy());
            span->Segment(each->UKnot(1), each->UKnot(each->NbUKnots()), v_[k], v_[k + 1]);
            spans.emplace_back(span, at);
          }
        }
      }
      for (const auto& [span, at] : spans) {
        BRepBuilderAPI_MakeFace face(span, 1e-7);
        if (!face.IsDone()) {
          throw std::runtime_error("no face could be made of the surface through these sections");
        }
        made.emplace_back(face.Face(), at);
      }
    }
    return made;
  }

  const LoftSection& section(std::size_t k) const { return sections_[k]; }
  std::size_t count() const { return sections_.size(); }

  bool pointed() const { return !options_.alignPoints.empty() || !options_.alignLengths.empty(); }

  // Preserve Shape cleared: one surface round the sections, corners and joints included, rather than a piece
  // between each two of them.
  bool whole() const { return !options_.preserveShape && options_.construction == Construction::Normal; }

  // The edge of the first curve section a fraction lies on.
  TopoDS_Edge edgeAt(double fraction) const {
    const LoftSection& first = sections_[firstCurve_];
    TopoDS_Edge edge;
    double on = 0.0;
    first.curve->Edge(first.parameterAt(fraction), edge, on);
    for (const auto& [made, original] : standsFor_) {
      if (made.IsSame(edge)) {
        return original;
      }
    }
    return edge;
  }

 private:
  static LoftSection pointSection(const std::array<double, 3>& at) {
    LoftSection section;
    section.point = toPnt(at);
    return section;
  }

  void checkOptions(const std::vector<TopoDS_Wire>& wires) const {
    const bool closed = BRep_Tool::IsClosed(wires.front());
    const std::array<const Solid::SectionOptions::End*, 2> ends{&options_.first, &options_.last};
    const std::array<bool, 2> atPoint{options_.startPoint.has_value(), options_.endPoint.has_value()};
    for (std::size_t end = 0; end < 2; ++end) {
      if (ends[end]->continuity == EndContinuity::G0) {
        continue;
      }
      const std::string which = end == 0 ? "first" : "last";
      if (atPoint[end]) {
        throw std::invalid_argument("the " + which + " section is a point: it takes G0 continuity only");
      }
      if (endFaces_[end].empty()) {
        throw std::invalid_argument("select the faces the " + which + " section takes its continuity from");
      }
      if (options_.normalToEnds) {
        throw std::invalid_argument("Normal to End Sections sets the ends: the continuity of the " + which + " section must stay G0");
      }
      if (options_.closedV) {
        throw std::invalid_argument("a surface closed in V has no end sections to hold G1 or G2 continuity");
      }
      if (options_.ruled) {
        throw std::invalid_argument("a ruled surface is straight between sections: it holds no G1 or G2 continuity");
      }
    }
    if (options_.closedV && (options_.startPoint || options_.endPoint)) {
      throw std::invalid_argument("a surface closed in V runs from the last section back into the first: neither may be a point");
    }
    const std::size_t total = wires.size() + (options_.startPoint ? 1 : 0) + (options_.endPoint ? 1 : 0);
    if (options_.closedV && total < 3) {
      throw std::invalid_argument("a surface closed in V needs three sections at least");
    }
    if (options_.singlePatch && total > 25) {
      throw std::invalid_argument("a single patch takes 25 sections at most: " + std::to_string(total) + " are given");
    }
    if (options_.solid && options_.closedV && !closed) {
      throw std::invalid_argument("a solid closed in V needs closed sections");
    }
    const bool absolute = options_.alignment == Alignment::Distance || options_.alignment == Alignment::Angle || options_.alignment == Alignment::Spine;
    if (absolute && closed) {
      throw std::invalid_argument("the Distance, Angle and Spine Curve alignments take open sections: these are closed");
    }
    if (options_.alignment == Alignment::Spine && options_.spine == nullptr) {
      throw std::invalid_argument("select the spine curve of the alignment");
    }
    if (options_.alignment == Alignment::Developable && !options_.ruled) {
      throw std::invalid_argument("the Developable alignment is one of a ruled surface");
    }
    if (!options_.alignPoints.empty() && !options_.alignLengths.empty()) {
      throw std::invalid_argument("the alignment points are given as points or as lengths along the sections, not both");
    }
    if (options_.alignment == Alignment::ByPoints && pointed()) {
      const auto count = [&](std::size_t k) { return options_.alignPoints.empty() ? options_.alignLengths[k].size() : options_.alignPoints[k].size(); };
      const std::size_t lists = std::max(options_.alignPoints.size(), options_.alignLengths.size());
      if (lists != wires.size()) {
        throw std::invalid_argument("By Points takes points on each curve section: " + std::to_string(lists) + " lists for " +
                                    std::to_string(wires.size()) + " sections");
      }
      for (std::size_t k = 1; k < wires.size(); ++k) {
        if (count(k) != count(0)) {
          throw std::invalid_argument("By Points matches the points in order: section 1 has " + std::to_string(count(0)) + ", section " +
                                      std::to_string(k + 1) + " has " + std::to_string(count(k)));
        }
      }
      if (count(0) == 0) {
        throw std::invalid_argument("By Points needs one point at least on each section");
      }
    }
    if (options_.rebuildDegree != 0 && (options_.rebuildDegree < 1 || options_.rebuildDegree > 9)) {
      throw std::invalid_argument("the rebuild degree runs from 1 to 9");
    }
    if (options_.rebuildAutoFit && (options_.rebuildSegments < 1 || options_.rebuildSegments > 200)) {
      throw std::invalid_argument("the maximum number of rebuild segments runs from 1 to 200");
    }
    if (!(options_.toleranceG0 > 0.0) || !(options_.toleranceG1 > 0.0)) {
      throw std::invalid_argument("the G0 and G1 tolerances must be greater than zero");
    }
    if (options_.construction != Construction::Normal && options_.rebuildDegree > 0) {
      throw std::invalid_argument("Rebuild applies to the Normal construction only");
    }
    if (options_.sectionTemplate >= 0 && options_.construction != Construction::Simple) {
      throw std::invalid_argument("the Section Template applies to the Simple construction only");
    }
    if (options_.sectionTemplate >= static_cast<int>(wires.size())) {
      throw std::invalid_argument("the Section Template is section " + std::to_string(options_.sectionTemplate + 1) + ", past the " +
                                  std::to_string(wires.size()) + " curve sections");
    }
  }

  // Spline Points: each curve section made again as the cubic through the
  // points at its knots, at fractions shared by all sections, the mean of
  // their chord lengths.
  void splineSections() {
    std::vector<std::vector<gp_Pnt>> points;
    std::vector<LoftSection*> curves;
    for (LoftSection& section : sections_) {
      if (section.point) {
        continue;
      }
      const std::string which = "section " + std::to_string(curves.size() + 1);
      const std::vector<TopoDS_Edge> edges = edgesInOrder(section.wire);
      if (edges.size() != 1) {
        throw std::invalid_argument("Spline Points takes sections of one spline each: " + which + " has " + std::to_string(edges.size()) + " curves");
      }
      double first = 0.0;
      double last = 0.0;
      Handle(Geom_Curve) curve = BRep_Tool::Curve(edges.front(), first, last);
      while (!curve.IsNull() && curve->IsKind(STANDARD_TYPE(Geom_TrimmedCurve))) {
        curve = Handle(Geom_TrimmedCurve)::DownCast(curve)->BasisCurve();
      }
      Handle(Geom_BSplineCurve) spline = Handle(Geom_BSplineCurve)::DownCast(curve);
      if (spline.IsNull() && !curve.IsNull() && curve->IsKind(STANDARD_TYPE(Geom_BezierCurve))) {
        spline = GeomConvert::CurveToBSplineCurve(curve);
      }
      if (spline.IsNull()) {
        throw std::invalid_argument("Spline Points takes splines: " + which + " is not one");
      }
      std::vector<gp_Pnt> at{spline->Value(first)};
      for (int knot = 1; knot <= spline->NbKnots(); ++knot) {
        const double u = spline->Knot(knot);
        if (u > first + 1e-9 && u < last - 1e-9) {
          at.push_back(spline->Value(u));
        }
      }
      at.push_back(spline->Value(last));
      if (edges.front().Orientation() == TopAbs_REVERSED) {
        std::reverse(at.begin(), at.end());
      }
      if (!points.empty() && at.size() != points.front().size()) {
        throw std::invalid_argument("Spline Points matches the points of the splines in order: section 1 has " + std::to_string(points.front().size()) +
                                    ", " + which + " has " + std::to_string(at.size()));
      }
      points.push_back(std::move(at));
      curves.push_back(&section);
    }
    const std::size_t count = points.front().size();
    sites_.assign(count, 0.0);
    for (const std::vector<gp_Pnt>& at : points) {
      std::vector<double> run{0.0};
      for (std::size_t j = 1; j < count; ++j) {
        run.push_back(run.back() + at[j].Distance(at[j - 1]));
      }
      if (!(run.back() > 1e-9)) {
        throw std::invalid_argument("a section of Spline Points has no length");
      }
      for (std::size_t j = 0; j < count; ++j) {
        sites_[j] += run[j] / run.back() / static_cast<double>(points.size());
      }
    }
    sites_.front() = 0.0;
    sites_.back() = 1.0;
    const bool periodic = curves.front()->closed;
    const Interpolation along(alongPiece(sites_, periodic), 3);
    const auto [knots, multiplicities] = along.knots();
    for (std::size_t k = 0; k < curves.size(); ++k) {
      std::vector<gp_XYZ> values;
      for (const gp_Pnt& point : points[k]) {
        values.push_back(point.XYZ());
      }
      if (periodic) {
        values.emplace_back(0.0, 0.0, 0.0);
        values.emplace_back(0.0, 0.0, 0.0);
      }
      const std::vector<gp_XYZ> solved = along.solve(values);
      TColgp_Array1OfPnt poles(1, static_cast<int>(solved.size()));
      for (std::size_t j = 0; j < solved.size(); ++j) {
        poles(static_cast<int>(j) + 1) = gp_Pnt(solved[j]);
      }
      if (periodic) {
        poles(poles.Upper()) = poles(1);
      }
      const TopoDS_Edge original = edgesInOrder(curves[k]->wire).front();
      const TopoDS_Edge made = BRepBuilderAPI_MakeEdge(Handle(Geom_Curve)(new Geom_BSplineCurve(poles, knots, multiplicities, along.degree()))).Edge();
      curves[k]->wire = BRepBuilderAPI_MakeWire(made).Wire();
      curves[k]->curve = new BRepAdaptor_CompCurve(curves[k]->wire);
      if (curves[k] == &sections_[firstCurve_]) {
        standsFor_ = {{edgesInOrder(curves[k]->wire).front(), original}};
      }
    }
  }

  // At each end of an end section, the unit direction of the side edge of its
  // faces that meets it there, toward the next section.
  std::array<gp_Vec, 2> sideEdges(std::size_t end) const {
    const std::size_t k = end == 0 ? 0 : sections_.size() - 1;
    const std::size_t next = end == 0 ? 1 : sections_.size() - 2;
    const LoftSection& section = sections_[k];
    const std::string which = end == 0 ? "first" : "last";
    if (section.closed) {
      throw std::invalid_argument("Adjacent Edges follows the side edges at the ends of the " + which + " section: it must be open");
    }
    std::array<gp_Vec, 2> found;
    const double along = std::cos(std::numbers::pi / 180.0);
    for (std::size_t side = 0; side < 2; ++side) {
      const double s = side == 0 ? section.s.front() : section.s.back();
      const gp_Pnt here = section.at(s);
      const gp_Vec tangent = section.tangent(s);
      gp_Vec chord(here, sections_[next].at(s));
      if (end == 1) {
        chord.Reverse();
      }
      double best = -1.0;
      for (const TopoDS_Face& face : endFaces_[end]) {
        for (TopExp_Explorer explorer(face, TopAbs_EDGE); explorer.More(); explorer.Next()) {
          const TopoDS_Edge& edge = TopoDS::Edge(explorer.Current());
          if (BRep_Tool::Degenerated(edge)) {
            continue;
          }
          double first = 0.0;
          double last = 0.0;
          const Handle(Geom_Curve) curve = BRep_Tool::Curve(edge, first, last);
          if (curve.IsNull()) {
            continue;
          }
          for (const double at : {first, last}) {
            gp_Pnt point;
            gp_Vec d1;
            curve->D1(at, point, d1);
            if (point.Distance(here) > options_.toleranceG0 || d1.Magnitude() < 1e-12) {
              continue;
            }
            const gp_Vec away = (at == first ? d1 : -d1).Normalized();
            if (tangent.Magnitude() > 1e-12 && std::abs(away.Dot(tangent.Normalized())) > along) {
              continue;
            }
            const double score = chord.Magnitude() > 1e-12 ? std::abs(away.Dot(chord.Normalized())) : 1.0;
            if (score > best) {
              best = score;
              found[side] = away.Dot(chord) < 0.0 ? -away : away;
            }
          }
        }
      }
      if (best < 0.0) {
        throw std::invalid_argument("Adjacent Edges: no side edge of the faces of the " + which + " section meets its " + (side == 0 ? "start" : "end"));
      }
    }
    return found;
  }

  // The tables that read each curve section by the common fraction, and the fractions of its corners.
  void measure() {
    std::vector<LoftSection*> curves;
    for (LoftSection& section : sections_) {
      if (!section.point) {
        curves.push_back(&section);
      }
    }
    const bool closed = curves.front()->closed;
    if (options_.construction == Construction::SplinePoints) {
      for (LoftSection* section : curves) {
        section->t = {section->curve->FirstParameter(), section->curve->LastParameter()};
        section->s = {0.0, 1.0};
      }
      return;
    }
    const auto segments = [](const LoftSection& section) { return edgesInOrder(section.wire).size(); };
    Alignment alignment = options_.alignment;
    // To a point every matching gives the same cone.
    if (alignment == Alignment::Developable && curves.size() < 2) {
      alignment = Alignment::Parameter;
    }
    if (alignment == Alignment::Automatic) {
      const bool alike = std::ranges::all_of(curves, [&](const LoftSection* section) { return segments(*section) == segments(*curves.front()); });
      alignment = alike ? Alignment::ByPoints : Alignment::Parameter;
    }
    if (alignment == Alignment::ByPoints && !pointed()) {
      for (std::size_t k = 1; k < curves.size(); ++k) {
        if (segments(*curves[k]) != segments(*curves.front())) {
          throw std::invalid_argument("By Points matches the segments of the sections one to one: section 1 has " +
                                      std::to_string(segments(*curves.front())) + ", section " + std::to_string(k + 1) + " has " +
                                      std::to_string(segments(*curves[k])));
        }
      }
    }
    std::vector<std::vector<double>> values(curves.size());
    for (std::size_t k = 0; k < curves.size(); ++k) {
      LoftSection& section = *curves[k];
      const double first = section.curve->FirstParameter();
      const double last = section.curve->LastParameter();
      const std::vector<double> joints = junctions(section.wire, *section.curve);
      switch (alignment) {
        case Alignment::Parameter:
          section.t = {first, last};
          section.s = {0.0, 1.0};
          break;
        case Alignment::ArcLength: {
          tabulate(section, [](const gp_Pnt&) { return 0.0; }, values[k]);
          section.s.assign(1, 0.0);
          for (std::size_t j = 1; j < section.t.size(); ++j) {
            section.s.push_back(section.s.back() + section.curve->Value(section.t[j]).Distance(section.curve->Value(section.t[j - 1])));
          }
          const double length = section.s.back();
          if (!(length > 1e-9)) {
            throw std::invalid_argument("section " + std::to_string(k + 1) + " has no length");
          }
          for (double& s : section.s) {
            s /= length;
          }
          break;
        }
        case Alignment::ByPoints:
          if (!pointed()) {
            section.t = joints;
            section.s.clear();
            for (std::size_t j = 0; j < joints.size(); ++j) {
              section.s.push_back(static_cast<double>(j) / static_cast<double>(joints.size() - 1));
            }
          } else {
            pointTable(section, k);
          }
          break;
        case Alignment::Developable:
          break;
        default:
          tabulate(section, absoluteMeasure(alignment), values[k]);
          break;
      }
      for (std::size_t j = 1; j + 1 < joints.size(); ++j) {
        section.corners.push_back(joints[j]);
      }
      if (closed && joints.size() > 2) {
        section.corners.push_back(first);
      }
    }
    if (alignment == Alignment::Distance || alignment == Alignment::Angle || alignment == Alignment::Spine) {
      commonRange(curves, values, alignment == Alignment::Angle, alignment == Alignment::Spine);
    }
    if (alignment == Alignment::Developable) {
      developable(curves);
    }
    for (LoftSection* section : curves) {
      for (double& corner : section->corners) {
        corner = section->fractionAt(corner);
      }
    }
    if (alignment == Alignment::ByPoints && pointed()) {
      for (const double s : curves.front()->s) {
        cuts_.push_back(s);
      }
    }
    for (const LoftSection* section : curves) {
      cuts_.insert(cuts_.end(), section->corners.begin(), section->corners.end());
    }
    for (double& cut : cuts_) {
      if (closed) {
        cut -= std::floor(cut);
        if (cut > 1.0 - 1e-9) {
          cut = 0.0;
        }
      }
    }
    std::erase_if(cuts_, [&](double cut) { return closed ? cut < -1e-12 || cut >= 1.0 : !(cut > 1e-9 && cut < 1.0 - 1e-9); });
    std::sort(cuts_.begin(), cuts_.end());
    cuts_.erase(std::unique(cuts_.begin(), cuts_.end(), [](double a, double b) { return b - a < 1e-6; }), cuts_.end());
  }

  // By Points with points picked: the fractions k / (count + 1) at the points
  // of an open section, k / count from the first of a closed one, which starts there.
  void pointTable(LoftSection& section, std::size_t k) {
    const double first = section.curve->FirstParameter();
    const double last = section.curve->LastParameter();
    std::vector<double> at;
    if (options_.alignLengths.empty()) {
      for (const auto& point : options_.alignPoints[k]) {
        at.push_back(nearestOn(*section.curve, toPnt(point)));
      }
    } else {
      const double total = GCPnts_AbscissaPoint::Length(*section.curve);
      for (const double length : options_.alignLengths[k]) {
        if (!(length >= 0.0) || length > total + 1e-6) {
          throw std::invalid_argument("an alignment point of section " + std::to_string(k + 1) + " lies " + std::to_string(length) +
                                      " mm along it, past its end");
        }
        const GCPnts_AbscissaPoint along(*section.curve, std::min(length, total), first);
        if (!along.IsDone()) {
          throw std::runtime_error("an alignment point of section " + std::to_string(k + 1) + " could not be placed along it");
        }
        at.push_back(along.Parameter());
      }
    }
    const std::string which = "the points of section " + std::to_string(k + 1);
    section.t.clear();
    section.s.clear();
    if (section.closed) {
      for (std::size_t j = 1; j < at.size(); ++j) {
        while (at[j] <= at[j - 1]) {
          at[j] += section.period();
        }
      }
      if (at.back() >= at.front() + section.period()) {
        throw std::invalid_argument(which + " go round it more than once: pick them in order round the section");
      }
      for (std::size_t j = 0; j < at.size(); ++j) {
        section.t.push_back(at[j]);
        section.s.push_back(static_cast<double>(j) / static_cast<double>(at.size()));
      }
      section.t.push_back(at.front() + section.period());
      section.s.push_back(1.0);
      return;
    }
    section.t.push_back(first);
    section.s.push_back(0.0);
    for (std::size_t j = 0; j < at.size(); ++j) {
      if (!(at[j] > section.t.back() + 1e-9) || !(at[j] < last - 1e-9)) {
        throw std::invalid_argument(which + " must lie inside it, in order from its start");
      }
      section.t.push_back(at[j]);
      section.s.push_back(static_cast<double>(j + 1) / static_cast<double>(at.size() + 1));
    }
    section.t.push_back(last);
    section.s.push_back(1.0);
  }

  std::function<double(const gp_Pnt&)> absoluteMeasure(Alignment alignment) {
    const gp_Vec direction = toVec(options_.alignVector);
    if (direction.Magnitude() < 1e-12) {
      throw std::invalid_argument("the alignment vector has no length");
    }
    const gp_Dir along(direction);
    if (alignment == Alignment::Distance) {
      return [along](const gp_Pnt& p) { return gp_Vec(p.XYZ()).Dot(gp_Vec(along)); };
    }
    if (alignment == Alignment::Angle) {
      const gp_Ax3 frame(toPnt(options_.alignOrigin), along);
      const gp_Pnt origin = frame.Location();
      const gp_Vec x(frame.XDirection());
      const gp_Vec y(frame.YDirection());
      return [origin, x, y](const gp_Pnt& p) {
        const gp_Vec from(origin, p);
        return std::atan2(from.Dot(y), from.Dot(x));
      };
    }
    spineTrack_ = std::make_unique<Track>(*options_.spine, "the spine", false);
    const Curve::Impl& path = options_.spine->impl();
    const double length = lengthOf(BRepAdaptor_CompCurve(wireOf(path, *chainOf(path))));
    // Past its ends the spine is read along its end tangents, so that the
    // measure keeps rising where the sections run on beyond it.
    return [this, length](const gp_Pnt& p) {
      const double fraction = spineTrack_->nearest(p);
      if (fraction <= 1e-12) {
        return gp_Vec(spineTrack_->point(0.0), p).Dot(spineTrack_->tangent(0.0, "the spine")) / length;
      }
      if (fraction >= 1.0 - 1e-12) {
        return 1.0 + gp_Vec(spineTrack_->point(1.0), p).Dot(spineTrack_->tangent(1.0, "the spine")) / length;
      }
      return fraction;
    };
  }

  // Distance, Angle and Spine: the fraction 0 to 1 over the range all the
  // sections share; each must run one way along the measure.
  // The tangent plane stays the same along a ruling whose end tangents lie in
  // one plane with it: each sample of the second section is matched where
  // det(t1, t2, p2 - p1) changes sign, tangents the same way, nearest the match
  // before. An open body spans what is matched; a closed one matches once round.
  void developable(std::vector<LoftSection*>& curves) {
    constexpr int steps = 1024;
    struct Sample {
      double t = 0.0;
      gp_Pnt p;
      gp_Vec d;
    };
    std::array<std::vector<Sample>, 2> samples;
    for (std::size_t k = 0; k < 2; ++k) {
      const LoftSection& section = *curves[k];
      const std::vector<double> joints = junctions(section.wire, *section.curve);
      const double h = section.period() * 1e-6;
      for (std::size_t j = section.closed ? 0 : 1; j + 1 < joints.size(); ++j) {
        const double before = j == 0 ? section.curve->LastParameter() : joints[j];
        gp_Pnt p;
        gp_Vec in;
        gp_Vec out;
        section.curve->D1(before - h, p, in);
        section.curve->D1(joints[j] + h, p, out);
        if (in.Magnitude() > 1e-12 && out.Magnitude() > 1e-12 && in.Angle(out) > 1e-3) {
          throw std::invalid_argument("the Developable alignment takes sections without corners: section " + std::to_string(k + 1) + " has one");
        }
      }
      const double step = section.period() / steps;
      for (int j = 0; j <= steps; ++j) {
        Sample sample;
        sample.t = section.curve->FirstParameter() + step * j;
        section.curve->D1(sample.t, sample.p, sample.d);
        samples[k].push_back(sample);
      }
    }
    const std::vector<Sample>& one = samples[0];
    const std::vector<Sample>& two = samples[1];
    LoftSection& first = *curves[0];
    LoftSection& second = *curves[1];
    if (first.closed != second.closed) {
      throw std::invalid_argument("the Developable alignment takes two open sections or two closed ones");
    }
    const bool closed = first.closed;
    const double t0 = first.curve->FirstParameter();
    const double period = first.period();
    const auto coplanarity = [](const Sample& p, const Sample& q) {
      const gp_Vec chord(p.p, q.p);
      const double scale = p.d.Magnitude() * q.d.Magnitude() * std::max(chord.Magnitude(), 1e-12);
      return scale > 0.0 ? p.d.Crossed(q.d).Dot(chord) / scale : 0.0;
    };
    std::vector<double> matched(two.size(), std::numeric_limits<double>::quiet_NaN());
    std::optional<double> previous;
    for (std::size_t i = 0; i < two.size(); ++i) {
      const Sample& q = two[i];
      double target = previous ? *previous : t0 + (q.t - two.front().t) / second.period() * period;
      std::optional<double> best;
      double before = coplanarity(one.front(), q);
      for (std::size_t j = 1; j < one.size(); ++j) {
        const double now = coplanarity(one[j], q);
        if (((before <= 0.0 && now > 0.0) || (before >= 0.0 && now < 0.0)) && one[j].d.Dot(q.d) > 0.0) {
          double root = one[j - 1].t + (one[j].t - one[j - 1].t) * (before / (before - now));
          if (closed) {
            root += period * std::round((target - root) / period);
          }
          if ((closed || !previous || root >= *previous - 1e-9 * period) && (!best || std::abs(root - target) < std::abs(*best - target))) {
            best = root;
          }
        }
        before = now;
      }
      if (!best && previous && !closed) {
        break;
      }
      if (best) {
        if (previous && *best < *previous - 1e-9 * period) {
          throw std::invalid_argument("the Developable alignment turns back along the sections: no developable surface joins them");
        }
        matched[i] = *best;
        previous = best;
      }
    }
    const auto from = std::ranges::find_if(matched, [](double value) { return !std::isnan(value); });
    if (from == matched.end()) {
      throw std::invalid_argument("no ruling joins the sections with both tangents in its plane: no developable surface joins them");
    }
    std::vector<double> at(two.size());
    std::ranges::transform(two, at.begin(), &Sample::t);
    const auto lone = static_cast<std::size_t>(std::ranges::count_if(matched, [](double value) { return std::isnan(value); }));
    if (closed) {
      // A sample missed between two matched ones, where a root falls on a sample, is read between them.
      if (lone * 100 > matched.size()) {
        throw std::invalid_argument("the Developable alignment finds no ruling for part of section 2: no developable surface joins them all round");
      }
      const std::size_t n = matched.size();
      for (std::size_t i = 0; i < n; ++i) {
        if (!std::isnan(matched[i])) {
          continue;
        }
        std::size_t back = 1;
        while (std::isnan(matched[(i + n - back) % n])) {
          ++back;
        }
        std::size_t ahead = 1;
        while (std::isnan(matched[(i + ahead) % n])) {
          ++ahead;
        }
        const double low = matched[(i + n - back) % n] - (i < back ? period : 0.0);
        const double high = matched[(i + ahead) % n] + (i + ahead >= n ? period : 0.0);
        matched[i] = low + (high - low) * static_cast<double>(back) / static_cast<double>(back + ahead);
      }
    } else {
      // Where the matched run stops inside section 2, the end of section 1 is matched between the samples either side.
      const auto ends = [&](std::size_t inside, std::size_t outside, const Sample& end) {
        const double a = coplanarity(end, two[inside]);
        const double b = coplanarity(end, two[outside]);
        if ((a <= 0.0) != (b <= 0.0)) {
          at[outside] = two[inside].t + (two[outside].t - two[inside].t) * (a / (a - b));
          matched[outside] = end.t;
        }
      };
      const auto start = static_cast<std::size_t>(from - matched.begin());
      std::size_t stop = start;
      while (stop + 1 < matched.size() && !std::isnan(matched[stop + 1])) {
        ++stop;
      }
      if (start > 0) {
        ends(start, start - 1, one.front());
      }
      if (stop + 1 < matched.size()) {
        ends(stop, stop + 1, one.back());
      }
    }
    const auto run = std::ranges::find_if(matched, [](double value) { return !std::isnan(value); });
    std::fill(matched.begin(), run, *run);
    double tail = *run;
    for (double& value : matched) {
      if (std::isnan(value)) {
        value = tail;
      }
      tail = value;
    }
    first.t.resize(one.size());
    std::ranges::transform(one, first.t.begin(), &Sample::t);
    if (!closed) {
      std::vector<std::vector<double>> values{first.t, matched};
      second.t = at;
      commonRange(curves, values, false, false);
      return;
    }
    if (std::abs(matched.back() - matched.front() - period) > 1e-3 * period) {
      throw std::invalid_argument("the Developable alignment does not go once round the sections: no developable surface joins them");
    }
    first.s.clear();
    for (const double t : first.t) {
      first.s.push_back((t - t0) / period);
    }
    // Section 2 read over three turns, kept from the last sample at or below 0 to the first at or above 1.
    std::vector<std::pair<double, double>> turns;
    for (const int turn : {-1, 0, 1}) {
      for (std::size_t i = 0; i < two.size(); ++i) {
        turns.emplace_back(two[i].t + turn * second.period(), (matched[i] - t0) / period + turn);
      }
    }
    std::size_t low = 0;
    while (low + 1 < turns.size() && turns[low + 1].second <= 0.0) {
      ++low;
    }
    std::size_t high = turns.size() - 1;
    while (high > low + 1 && turns[high - 1].second >= 1.0) {
      --high;
    }
    const double shift = turns[low].first < second.curve->FirstParameter() - 1e-12 ? second.period() : 0.0;
    second.t.clear();
    second.s.clear();
    for (std::size_t i = low; i <= high; ++i) {
      if (i > low && turns[i].first <= turns[i - 1].first) {
        continue;
      }
      second.t.push_back(turns[i].first + shift);
      second.s.push_back(turns[i].second);
    }
  }

  void commonRange(std::vector<LoftSection*>& curves, std::vector<std::vector<double>>& values, bool angular, bool bySpine) {
    for (std::vector<double>& run : values) {
      if (angular) {
        for (std::size_t j = 1; j < run.size(); ++j) {
          while (run[j] - run[j - 1] > std::numbers::pi) {
            run[j] -= 2.0 * std::numbers::pi;
          }
          while (run[j] - run[j - 1] < -std::numbers::pi) {
            run[j] += 2.0 * std::numbers::pi;
          }
        }
      }
    }
    if (angular) {
      for (std::size_t k = 1; k < values.size(); ++k) {
        double shift = 0.0;
        while (values[k].front() + shift - values[0].front() > std::numbers::pi) {
          shift -= 2.0 * std::numbers::pi;
        }
        while (values[k].front() + shift - values[0].front() < -std::numbers::pi) {
          shift += 2.0 * std::numbers::pi;
        }
        for (double& value : values[k]) {
          value += shift;
        }
      }
    }
    const double sense = values[0].back() >= values[0].front() ? 1.0 : -1.0;
    double low = -std::numeric_limits<double>::infinity();
    double high = std::numeric_limits<double>::infinity();
    for (std::size_t k = 0; k < values.size(); ++k) {
      for (double& value : values[k]) {
        value *= sense;
      }
      for (std::size_t j = 1; j < values[k].size(); ++j) {
        if (values[k][j] < values[k][j - 1] - 1e-12) {
          throw std::invalid_argument("section " + std::to_string(k + 1) +
                                      " turns back along the alignment: each section must run one way along its vector, axis or spine");
        }
      }
      low = std::max(low, values[k].front());
      high = std::min(high, values[k].back());
    }
    if (bySpine) {
      low = std::max(low, sense > 0.0 ? 0.0 : -1.0);
      high = std::min(high, sense > 0.0 ? 1.0 : 0.0);
    }
    if (!(high - low > 1e-9 * std::max(1.0, std::abs(high)))) {
      throw std::invalid_argument("the sections share no range along the alignment");
    }
    for (std::size_t k = 0; k < values.size(); ++k) {
      curves[k]->s.clear();
      for (const double value : values[k]) {
        curves[k]->s.push_back((value - low) / (high - low));
      }
    }
  }

  // The parameters of the sections across them, by the distance between their centres.
  void spacing() {
    std::vector<gp_Pnt> centres;
    centres.reserve(sections_.size());
    for (const LoftSection& section : sections_) {
      centres.push_back(section.point ? *section.point : gp_Pnt(centreOf(section.wire)));
    }
    if (options_.closedV) {
      centres.push_back(centres.front());
    }
    std::vector<double> run{0.0};
    for (std::size_t k = 1; k < centres.size(); ++k) {
      run.push_back(run.back() + centres[k].Distance(centres[k - 1]));
    }
    bool degenerate = false;
    for (std::size_t k = 1; k < run.size(); ++k) {
      degenerate = degenerate || !(run[k] - run[k - 1] > 1e-9 * std::max(1.0, run.back()));
    }
    v_.clear();
    for (std::size_t k = 0; k < run.size(); ++k) {
      v_.push_back(degenerate ? static_cast<double>(k) / static_cast<double>(run.size() - 1) : run[k] / run.back());
    }
  }

  std::vector<LoftPiece> pieces() const {
    const bool closed = sections_[firstCurve_].closed;
    if (whole()) {
      return {LoftPiece{0.0, 1.0, closed && smoothStart()}};
    }
    std::vector<LoftPiece> made;
    if (closed) {
      if (cuts_.empty()) {
        return {LoftPiece{0.0, 1.0, true}};
      }
      for (std::size_t k = 0; k < cuts_.size(); ++k) {
        made.push_back({cuts_[k], k + 1 < cuts_.size() ? cuts_[k + 1] : cuts_.front() + 1.0, false});
      }
      return made;
    }
    double from = 0.0;
    for (const double cut : cuts_) {
      made.push_back({from, cut, false});
      from = cut;
    }
    made.push_back({from, 1.0, false});
    return made;
  }

  // Whether every section runs smooth through its start, within the G1 tolerance: the surface round them is then
  // periodic.
  bool smoothStart() const {
    constexpr double beside = 1e-9;
    const double limit = options_.toleranceG1 * std::numbers::pi / 180.0;
    return std::ranges::all_of(sections_, [&](const LoftSection& section) {
      if (section.point) {
        return true;
      }
      const gp_Vec in = section.tangent(1.0 - beside);
      const gp_Vec out = section.tangent(beside);
      return in.Magnitude() > 1e-12 && out.Magnitude() > 1e-12 && in.Angle(out) <= limit;
    });
  }

  static std::vector<Interpolation::Condition> alongPiece(const std::vector<double>& sites, bool periodic) {
    std::vector<Interpolation::Condition> conditions;
    conditions.reserve(sites.size() + 2);
    for (const double site : sites) {
      conditions.push_back({site, 0, false});
    }
    if (periodic) {
      conditions.push_back({0.0, 1, true});
      conditions.push_back({0.0, 2, true});
    }
    return conditions;
  }

  // The direction and the second derivative the surface leaves an end section
  // with at the fraction `s`: from the faces given, or square to its plane.
  std::pair<gp_XYZ, gp_XYZ> endField(std::size_t end, double s) const {
    const std::size_t k = end == 0 ? 0 : sections_.size() - 1;
    const std::size_t next = end == 0 ? 1 : sections_.size() - 2;
    const gp_Pnt here = sections_[k].at(s);
    gp_Vec chord(here, sections_[next].at(s));
    if (end == 1) {
      chord.Reverse();
    }
    const double dv = end == 0 ? v_[1] - v_[0] : v_[sections_.size() - 1] - v_[sections_.size() - 2];
    const double magnitude = chord.Magnitude() / dv;
    const std::string which = end == 0 ? "first" : "last";
    if (options_.normalToEnds) {
      gp_Vec normal = planeNormal(k, which);
      if (normal.Dot(chord) < 0.0) {
        normal.Reverse();
      }
      return {(normal * magnitude).XYZ(), gp_XYZ(0.0, 0.0, 0.0)};
    }
    const Solid::SectionOptions::End& given = end == 0 ? options_.first : options_.last;
    const FaceFrame frame = faceFrame(end, here, which);
    gp_Vec direction;
    switch (given.flow) {
      case Flow::Perpendicular:
        direction = gp_Vec(frame.normal).Crossed(sections_[k].tangent(s));
        break;
      case Flow::Isoparametric: {
        const gp_Vec along = sections_[k].tangent(s);
        const double alongU = frame.du.Magnitude() > 1e-12 ? std::abs(frame.du.Normalized().Dot(along)) : 1e9;
        const double alongV = frame.dv.Magnitude() > 1e-12 ? std::abs(frame.dv.Normalized().Dot(along)) : 1e9;
        direction = alongU < alongV ? frame.du : frame.dv;
        break;
      }
      case Flow::NotSpecified:
        direction = chord - gp_Vec(frame.normal) * chord.Dot(gp_Vec(frame.normal));
        break;
      case Flow::AdjacentEdges: {
        const std::array<gp_Vec, 2>& sides = sideEdges_[end];
        const LoftSection& section = sections_[k];
        const double t = (s - section.s.front()) / (section.s.back() - section.s.front());
        direction = sides[0] * (1.0 - t) + sides[1] * t;
        direction -= gp_Vec(frame.normal) * direction.Dot(gp_Vec(frame.normal));
        break;
      }
    }
    if (direction.Magnitude() < 1e-12) {
      throw std::invalid_argument("the flow direction is undefined on the faces of the " + which + " section at " + percentOf(s) + " of it");
    }
    direction.Normalize();
    if (direction.Dot(chord) < 0.0) {
      direction.Reverse();
    }
    gp_XYZ second(0.0, 0.0, 0.0);
    if (given.continuity == EndContinuity::G2) {
      // Meusnier: the curvature across the joint matches when the normal part
      // of the second derivative is the normal curvature of the face in that
      // direction times the square of the speed.
      const double uu = frame.du.Dot(frame.du);
      const double uv = frame.du.Dot(frame.dv);
      const double vv = frame.dv.Dot(frame.dv);
      const double det = uu * vv - uv * uv;
      if (std::abs(det) < 1e-18) {
        throw std::invalid_argument("the faces of the " + which + " section have no curvature defined at " + percentOf(s) + " of it");
      }
      const double du = direction.Dot(frame.du);
      const double dvv = direction.Dot(frame.dv);
      const double a = (vv * du - uv * dvv) / det;
      const double b = (uu * dvv - uv * du) / det;
      const gp_Vec n(frame.normal);
      const double curvature = a * a * frame.duu.Dot(n) + 2.0 * a * b * frame.duv.Dot(n) + b * b * frame.dvv.Dot(n);
      second = (n * (curvature * magnitude * magnitude)).XYZ();
    }
    return {(direction * magnitude).XYZ(), second};
  }

  struct FaceFrame {
    gp_Dir normal;
    gp_Vec du;
    gp_Vec dv;
    gp_Vec duu;
    gp_Vec duv;
    gp_Vec dvv;
  };

  // The derivatives of the face of an end nearest a point of its section.
  FaceFrame faceFrame(std::size_t end, const gp_Pnt& point, const std::string& which) const {
    double best = std::numeric_limits<double>::infinity();
    std::optional<FaceFrame> found;
    for (const TopoDS_Face& face : endFaces_[end]) {
      const Handle(Geom_Surface) surface = BRep_Tool::Surface(face);
      double u0 = 0.0;
      double u1 = 0.0;
      double v0 = 0.0;
      double v1 = 0.0;
      BRepTools::UVBounds(face, u0, u1, v0, v1);
      const Handle(ShapeAnalysis_Surface) analysis = new ShapeAnalysis_Surface(surface);
      const gp_Pnt2d uv = analysis->ValueOfUV(point, Precision::Confusion());
      const double u = std::clamp(uv.X(), u0, u1);
      const double v = std::clamp(uv.Y(), v0, v1);
      const double gap = surface->Value(u, v).Distance(point);
      if (!(gap < best)) {
        continue;
      }
      GeomLProp_SLProps props(surface, u, v, 2, Precision::Confusion());
      if (!props.IsNormalDefined()) {
        continue;
      }
      best = gap;
      gp_Dir normal = props.Normal();
      if (face.Orientation() == TopAbs_REVERSED) {
        normal.Reverse();
      }
      found = FaceFrame{normal, props.D1U(), props.D1V(), props.D2U(), props.DUV(), props.D2V()};
    }
    if (!found) {
      throw std::invalid_argument("no face given for the " + which + " section has a normal near it");
    }
    if (best > options_.toleranceG0) {
      throw std::invalid_argument("the " + which + " section does not lie on the faces given for its continuity: it passes " + std::to_string(best) +
                                  " mm from them");
    }
    return *found;
  }

  gp_Vec planeNormal(std::size_t k, const std::string& which) const {
    if (straight(sections_[k].wire)) {
      throw std::invalid_argument("Normal to End Sections: the plane of the " + which + " end section is undefined, it is a straight line");
    }
    BRepLib_FindSurface plane(sections_[k].wire, 1e-6, true, false);
    if (!plane.Found()) {
      throw std::invalid_argument("Normal to End Sections needs planar end sections: the " + which + " one is not planar");
    }
    return {Handle(Geom_Plane)::DownCast(plane.Surface())->Axis().Direction()};
  }

  bool constrained(std::size_t end) const {
    if (options_.normalToEnds) {
      return true;
    }
    return (end == 0 ? options_.first : options_.last).continuity != EndContinuity::G0;
  }

  bool curvature(std::size_t end) const {
    return !options_.normalToEnds && (end == 0 ? options_.first : options_.last).continuity == EndContinuity::G2;
  }

  // The surface over one piece: each section fitted at evenly spaced fractions
  // of it, finer until it keeps to the section within the G0 tolerance, then
  // each column of poles interpolated across the sections.
  Handle(Geom_BSplineSurface) pieceSurface(const LoftPiece& piece) const {
    const auto fractionAt = [&](double u) { return piece.from + (piece.to - piece.from) * u; };
    const bool bySites = options_.construction == Construction::SplinePoints;
    const bool templated = options_.construction == Construction::Simple && options_.sectionTemplate >= 0;
    const bool gathered = whole();
    for (int samples = options_.construction == Construction::Simple ? (piece.periodic ? 4 : 3) : 16;; samples *= 2) {
      std::vector<double> sites = sites_;
      if (templated) {
        sites = templateSites(piece);
      } else if (gathered) {
        sites = gatheredSites(piece);
      } else if (!bySites) {
        sites.clear();
        for (int j = 0; j <= samples; ++j) {
          sites.push_back(static_cast<double>(j) / samples);
        }
      }
      const Interpolation along(alongPiece(sites, piece.periodic), 3);
      const auto fit = [&](const std::function<gp_XYZ(double)>& sample) {
        std::vector<gp_XYZ> values;
        values.reserve(sites.size() + 2);
        for (const double site : sites) {
          values.push_back(sample(fractionAt(site)));
        }
        if (piece.periodic) {
          values.emplace_back(0.0, 0.0, 0.0);
          values.emplace_back(0.0, 0.0, 0.0);
        }
        return along.solve(values);
      };
      std::vector<std::vector<gp_XYZ>> rows;
      double worst = 0.0;
      for (const LoftSection& section : sections_) {
        if (section.point) {
          rows.emplace_back(static_cast<std::size_t>(along.poles()), section.point->XYZ());
          continue;
        }
        rows.push_back(fit([&](double s) { return section.at(s).XYZ(); }));
        for (std::size_t j = 0; j + 1 < sites.size(); ++j) {
          const double u = 0.5 * (sites[j] + sites[j + 1]);
          worst = std::max(worst, (along.value(rows.back(), u) - section.at(fractionAt(u)).XYZ()).Modulus());
        }
      }
      if (!bySites && !templated && !gathered && worst > 0.5 * options_.toleranceG0) {
        if (samples >= 384) {
          throw std::runtime_error("the sections could not be followed within the G0 tolerance of " + std::to_string(options_.toleranceG0) + " mm");
        }
        continue;
      }
      std::array<EndField, 2> fields;
      for (std::size_t end = 0; end < 2; ++end) {
        if (!constrained(end)) {
          continue;
        }
        fields[end].first = fit([&](double s) { return endField(end, s).first; });
        if (curvature(end)) {
          fields[end].second = fit([&](double s) { return endField(end, s).second; });
        }
      }
      // An open section spans 0 to 1 in one piece too: only a closed one comes back to its start.
      const bool closedU = piece.periodic || (sections_[firstCurve_].closed && piece.to - piece.from > 1.0 - 1e-12);
      return across(rows, fields, along, closedU);
    }
  }

  // Preserve Shape cleared: the spans of the one surface, each split in two where a section strays past half the G0
  // tolerance, so that they gather at the corners the surface smooths and stay wide elsewhere.
  std::vector<double> gatheredSites(const LoftPiece& piece) const {
    constexpr int spans = 8;
    constexpr std::size_t most = 2048;
    std::vector<double> sites;
    for (int j = 0; j <= spans; ++j) {
      sites.push_back(static_cast<double>(j) / spans);
    }
    for (;;) {
      const Interpolation along(alongPiece(sites, piece.periodic), 3);
      std::vector<bool> split(sites.size() - 1, false);
      for (const LoftSection& section : sections_) {
        if (section.point) {
          continue;
        }
        const auto at = [&](double u) { return section.at(piece.from + (piece.to - piece.from) * u).XYZ(); };
        std::vector<gp_XYZ> values;
        values.reserve(sites.size() + 2);
        for (const double site : sites) {
          values.push_back(at(site));
        }
        if (piece.periodic) {
          values.emplace_back(0.0, 0.0, 0.0);
          values.emplace_back(0.0, 0.0, 0.0);
        }
        const std::vector<gp_XYZ> row = along.solve(values);
        for (std::size_t j = 0; j + 1 < sites.size(); ++j) {
          for (const double w : {0.25, 0.5, 0.75}) {
            const double u = sites[j] + w * (sites[j + 1] - sites[j]);
            split[j] = split[j] || (along.value(row, u) - at(u)).Modulus() > 0.5 * options_.toleranceG0;
          }
        }
      }
      if (std::ranges::none_of(split, [](bool each) { return each; })) {
        return sites;
      }
      if (sites.size() > most) {
        throw std::runtime_error("the sections could not be followed within the G0 tolerance of " + std::to_string(options_.toleranceG0) + " mm");
      }
      std::vector<double> finer{sites.front()};
      for (std::size_t j = 0; j + 1 < sites.size(); ++j) {
        if (split[j]) {
          finer.push_back(0.5 * (sites[j] + sites[j + 1]));
        }
        finer.push_back(sites[j + 1]);
      }
      sites = std::move(finer);
    }
  }

  // Simple with a Section Template: the template splits its spans in two where it strays past half the G0
  // tolerance, and the other sections are fitted at those spans however far they stray, as the help has it: a
  // smooth template takes the ripple out of an uneven section. The end sections of a solid alone then split the
  // spans they stray in, so that the caps still sew to the sides (decision 373).
  std::vector<double> templateSites(const LoftPiece& piece) const {
    const int samples = piece.periodic ? 4 : 3;
    std::vector<double> sites;
    for (int j = 0; j <= samples; ++j) {
      sites.push_back(static_cast<double>(j) / samples);
    }
    const std::size_t chosen = firstCurve_ + static_cast<std::size_t>(options_.sectionTemplate);
    const std::size_t lastCurve = sections_.size() - (options_.endPoint ? 2 : 1);
    for (const bool others : {false, true}) {
      for (;;) {
        const Interpolation along(alongPiece(sites, piece.periodic), 3);
        std::vector<bool> split(sites.size() - 1, false);
        for (std::size_t k = 0; k < sections_.size(); ++k) {
          const bool capped = options_.solid && (k == firstCurve_ || k == lastCurve);
          if (sections_[k].point || (others ? k == chosen || !capped : k != chosen)) {
            continue;
          }
          const LoftSection& section = sections_[k];
          const auto at = [&](double u) { return section.at(piece.from + (piece.to - piece.from) * u).XYZ(); };
          std::vector<gp_XYZ> values;
          values.reserve(sites.size() + 2);
          for (const double site : sites) {
            values.push_back(at(site));
          }
          if (piece.periodic) {
            values.emplace_back(0.0, 0.0, 0.0);
            values.emplace_back(0.0, 0.0, 0.0);
          }
          const std::vector<gp_XYZ> row = along.solve(values);
          for (std::size_t j = 0; j + 1 < sites.size(); ++j) {
            for (const double w : {0.25, 0.5, 0.75}) {
              const double u = sites[j] + w * (sites[j + 1] - sites[j]);
              split[j] = split[j] || (along.value(row, u) - at(u)).Modulus() > 0.5 * options_.toleranceG0;
            }
          }
        }
        if (std::ranges::none_of(split, [](bool each) { return each; })) {
          break;
        }
        if (sites.size() > 384) {
          throw std::runtime_error("the sections could not be followed within the G0 tolerance of " + std::to_string(options_.toleranceG0) + " mm");
        }
        std::vector<double> finer{sites.front()};
        for (std::size_t j = 0; j + 1 < sites.size(); ++j) {
          if (split[j]) {
            finer.push_back(0.5 * (sites[j] + sites[j + 1]));
          }
          finer.push_back(sites[j + 1]);
        }
        sites = std::move(finer);
      }
    }
    return sites;
  }

  Handle(Geom_BSplineSurface) across(const std::vector<std::vector<gp_XYZ>>& rows, const std::array<EndField, 2>& fields, const Interpolation& along,
                                     bool closedU) const {
    std::vector<Interpolation::Condition> conditions;
    const std::size_t n = rows.size();
    for (std::size_t k = 0; k < n; ++k) {
      conditions.push_back({v_[k], 0, false});
    }
    if (options_.closedV) {
      conditions.push_back({1.0, 0, false});
      if (!options_.ruled) {
        conditions.push_back({0.0, 1, true});
        conditions.push_back({0.0, 2, true});
      }
    }
    for (std::size_t end = 0; end < 2; ++end) {
      const double at = end == 0 ? 0.0 : 1.0;
      if (!fields[end].first.empty()) {
        conditions.push_back({at, 1, false});
      }
      if (!fields[end].second.empty()) {
        conditions.push_back({at, 2, false});
      }
    }
    const int maxDegree = options_.ruled ? 1 : options_.singlePatch ? static_cast<int>(conditions.size()) - 1 : 3;
    if (maxDegree > 25) {
      throw std::invalid_argument("a single patch of degree " + std::to_string(maxDegree) + " is past the degree 25 the kernel takes");
    }
    // Match String: a knot at each section, cubic or of one more than the derivatives the ends hold, the
    // curvature of a free end set to zero for what a cubic lacks.
    const bool matched = options_.matchString && !options_.singlePatch && !options_.ruled;
    std::size_t padded = 0;
    if (matched) {
      const auto holds = [&](double at, int least) {
        return std::ranges::any_of(conditions, [&](const Interpolation::Condition& each) { return !each.closure && each.order >= least && each.at == at; });
      };
      while (static_cast<int>(conditions.size() - v_.size()) + 1 < 3) {
        const double at = !holds(0.0, 1) ? 0.0 : !holds(1.0, 1) ? 1.0 : holds(0.0, 2) ? 1.0 : 0.0;
        conditions.push_back({at, 2, false});
        ++padded;
      }
    }
    const Interpolation spread = matched ? Interpolation(conditions, static_cast<int>(conditions.size() - v_.size()) + 1,
                                                         std::vector<double>(v_.begin() + 1, v_.end() - 1))
                                         : Interpolation(conditions, maxDegree);
    const int columns = along.poles();
    // Filled in a vector the array only borrows: the static analyser reads the destruction of an array that owns its
    // points as a use after free.
    const int rowLength = spread.poles();
    std::vector<gp_Pnt> storage(static_cast<std::size_t>(columns) * static_cast<std::size_t>(rowLength));
    const auto pole = [&](int i, int j) -> gp_Pnt& {
      return storage[static_cast<std::size_t>(i - 1) * static_cast<std::size_t>(rowLength) + static_cast<std::size_t>(j - 1)];
    };
    for (int i = 0; i < columns; ++i) {
      const auto at = static_cast<std::size_t>(i);
      std::vector<gp_XYZ> values;
      for (std::size_t k = 0; k < n; ++k) {
        values.push_back(rows[k][at]);
      }
      if (options_.closedV) {
        values.push_back(rows.front()[at]);
        if (!options_.ruled) {
          values.emplace_back(0.0, 0.0, 0.0);
          values.emplace_back(0.0, 0.0, 0.0);
        }
      }
      for (std::size_t end = 0; end < 2; ++end) {
        if (!fields[end].first.empty()) {
          values.push_back(fields[end].first[at]);
        }
        if (!fields[end].second.empty()) {
          values.push_back(fields[end].second[at]);
        }
      }
      values.insert(values.end(), padded, gp_XYZ(0.0, 0.0, 0.0));
      const std::vector<gp_XYZ> column = spread.solve(values);
      for (int j = 0; j < spread.poles(); ++j) {
        pole(i + 1, j + 1) = gp_Pnt(column[static_cast<std::size_t>(j)]);
      }
      if (options_.closedV) {
        pole(i + 1, rowLength) = pole(i + 1, 1);
      }
    }
    // The kernel reads a surface as closed only when its first and last rows of poles are the same.
    if (closedU) {
      for (int j = 1; j <= rowLength; ++j) {
        pole(columns, j) = pole(1, j);
      }
    }
    const TColgp_Array2OfPnt poles(storage.front(), 1, columns, 1, rowLength);
    const auto [uKnots, uMults] = along.knots();
    const auto [vKnots, vMults] = spread.knots();
    return new Geom_BSplineSurface(poles, uKnots, vKnots, uMults, vMults, along.degree(), spread.degree());
  }

  Handle(Geom_BSplineSurface) rebuilt(const Handle(Geom_BSplineSurface)& surface) const {
    const int degree = options_.rebuildDegree;
    const GeomAbs_Shape continuity = degree >= 5 ? GeomAbs_C2 : degree >= 3 ? GeomAbs_C1 : GeomAbs_C0;
    GeomConvert_ApproxSurface approx(surface, options_.toleranceG0, continuity, continuity, degree, degree, 200, 0);
    if (!approx.HasResult() || approx.MaxError() > options_.toleranceG0) {
      throw std::runtime_error("the surface could not be rebuilt at degree " + std::to_string(degree) + " within the G0 tolerance");
    }
    Handle(Geom_BSplineSurface) made = approx.Surface();
    made->IncreaseDegree(std::max(made->UDegree(), degree), std::max(made->VDegree(), degree));
    return made;
  }

  Handle(Geom_BSplineSurface) autoFitted(const Handle(Geom_BSplineSurface)& surface) const {
    for (int degree = 1; degree <= options_.rebuildDegree; ++degree) {
      const GeomAbs_Shape continuity = degree >= 5 ? GeomAbs_C2 : degree >= 3 ? GeomAbs_C1 : GeomAbs_C0;
      GeomConvert_ApproxSurface approx(surface, options_.toleranceG0, continuity, continuity, degree, degree, options_.rebuildSegments, 0);
      if (approx.HasResult() && approx.MaxError() <= options_.toleranceG0) {
        return approx.Surface();
      }
    }
    throw std::runtime_error("the surface could not be fitted within the G0 tolerance at degree " + std::to_string(options_.rebuildDegree) + " in " +
                             std::to_string(options_.rebuildSegments) + " segments at most");
  }

  const Solid::SectionOptions& options_;
  const std::array<std::vector<TopoDS_Face>, 2>& endFaces_;
  std::vector<LoftSection> sections_;
  std::size_t firstCurve_ = 0;
  std::vector<double> cuts_;
  std::vector<double> v_;
  // Spline Points: the fractions of the points at the knots, shared by all sections.
  std::vector<double> sites_;
  std::vector<std::pair<TopoDS_Edge, TopoDS_Edge>> standsFor_;
  std::array<std::array<gp_Vec, 2>, 2> sideEdges_;
  std::unique_ptr<Track> spineTrack_;
};

// The largest angle, in radians, between the normals of the surface along an
// end section and those of the faces it leaves.
double jointAngle(const TopoDS_Face& loft, double v, const std::vector<TopoDS_Face>& faces) {
  const Handle(Geom_Surface) surface = BRep_Tool::Surface(loft);
  double worst = 0.0;
  constexpr int samples = 32;
  for (int j = 0; j <= samples; ++j) {
    gp_Pnt point;
    gp_Vec du;
    gp_Vec dv;
    surface->D1(static_cast<double>(j) / samples, v, point, du, dv);
    const gp_Vec normal = du.Crossed(dv);
    if (normal.Magnitude() < 1e-12) {
      continue;
    }
    double gap = std::numeric_limits<double>::infinity();
    gp_Vec nearest;
    bool found = false;
    for (const TopoDS_Face& face : faces) {
      const Handle(Geom_Surface) other = BRep_Tool::Surface(face);
      double u0 = 0.0;
      double u1 = 0.0;
      double v0 = 0.0;
      double v1 = 0.0;
      BRepTools::UVBounds(face, u0, u1, v0, v1);
      const Handle(ShapeAnalysis_Surface) analysis = new ShapeAnalysis_Surface(other);
      const gp_Pnt2d uv = analysis->ValueOfUV(point, Precision::Confusion());
      const double u = std::clamp(uv.X(), u0, u1);
      const double w = std::clamp(uv.Y(), v0, v1);
      const double distance = other->Value(u, w).Distance(point);
      if (!(distance < gap)) {
        continue;
      }
      GeomLProp_SLProps props(other, u, w, 1, Precision::Confusion());
      if (props.IsNormalDefined()) {
        gap = distance;
        nearest = gp_Vec(props.Normal());
        found = true;
      }
    }
    if (found) {
      worst = std::max(worst, std::acos(std::min(1.0, std::abs(normal.Normalized().Dot(nearest)))));
    }
  }
  return worst;
}

bool sampledLoftNeeded(const Solid::SectionOptions& options) {
  return options.first.continuity != EndContinuity::G0 || options.last.continuity != EndContinuity::G0 || options.singlePatch || options.closedV ||
         options.matchString || !options.preserveShape || options.construction != Construction::Normal ||
         options.rebuildDegree > 0 || options.splitOutput || !options.origins.empty() || !options.starts.empty() || options.alignment == Alignment::ArcLength || options.alignment == Alignment::Distance ||
         options.alignment == Alignment::Angle || options.alignment == Alignment::Spine || options.alignment == Alignment::Developable ||
         (options.alignment == Alignment::ByPoints && (!options.alignPoints.empty() || !options.alignLengths.empty()));
}

// The ends of the side faces at their first or their last section, as one wire.
TopoDS_Wire endWire(const std::vector<std::pair<TopoDS_Face, double>>& sides, bool last) {
  std::vector<std::pair<Handle(Geom_Surface), double>> ends;
  double extreme = last ? -std::numeric_limits<double>::infinity() : std::numeric_limits<double>::infinity();
  for (const auto& side : sides) {
    const Handle(Geom_Surface) surface = BRep_Tool::Surface(side.first);
    double u0 = 0.0;
    double u1 = 0.0;
    double v0 = 0.0;
    double v1 = 0.0;
    surface->Bounds(u0, u1, v0, v1);
    ends.emplace_back(surface, last ? v1 : v0);
    extreme = last ? std::max(extreme, v1) : std::min(extreme, v0);
  }
  BRepBuilderAPI_MakeWire wire;
  for (const auto& [surface, v] : ends) {
    if (std::abs(v - extreme) < 1e-12) {
      wire.Add(BRepBuilderAPI_MakeEdge(surface->VIso(v)).Edge());
    }
  }
  if (!wire.IsDone()) {
    throw std::runtime_error("the end of the surface through these sections is not one loop");
  }
  return wire.Wire();
}

TopoDS_Shape sampledLoft(std::vector<TopoDS_Wire> wires, const Curve& first, const std::string& label, const Solid::SectionOptions& options,
                         const std::array<std::vector<TopoDS_Face>, 2>& endFaces, const std::string& prefix, FaceNaming& naming) {
  const std::vector<std::optional<gp_Pnt>> origins = originPoints(options.origins, wires.size(), BRep_Tool::IsClosed(wires.front()));
  SampledLoft loft(std::move(wires), options, endFaces, origins);
  const std::vector<std::pair<TopoDS_Face, double>> sides = loft.faces();
  const double toleranceG1 = options.toleranceG1 * std::numbers::pi / 180.0;
  for (std::size_t end = 0; end < 2; ++end) {
    const auto& given = end == 0 ? options.first : options.last;
    if (given.continuity == EndContinuity::G0 || options.normalToEnds) {
      continue;
    }
    for (const auto& [face, at] : sides) {
      const double angle = jointAngle(face, end == 0 ? 0.0 : 1.0, endFaces[end]);
      if (angle > toleranceG1) {
        throw std::runtime_error("the surface leaves the faces of the " + std::string(end == 0 ? "first" : "last") + " section at " +
                                 std::to_string(angle * 180.0 / std::numbers::pi) + " degrees, past the G1 tolerance");
      }
    }
  }
  // The faces of the one surface of Preserve Shape cleared share their ends exactly, and its spans at a corner are
  // finer than the G0 tolerance.
  BRepBuilderAPI_Sewing sewing(loft.whole() ? 1e-6 : std::max(1e-6, options.toleranceG0));
  for (const auto& side : sides) {
    sewing.Add(side.first);
  }
  std::array<TopoDS_Face, 2> caps;
  if (options.solid && !options.closedV) {
    const std::array<std::size_t, 2> ends{0, loft.count() - 1};
    for (std::size_t end = 0; end < 2; ++end) {
      const LoftSection& section = loft.section(ends[end]);
      if (section.point) {
        continue;
      }
      // The surface of Preserve Shape cleared strays from its sections: a cap is bounded by the surface itself.
      BRepBuilderAPI_MakeFace cap(loft.whole() ? endWire(sides, end == 1) : section.wire, true);
      if (!cap.IsDone()) {
        throw std::invalid_argument(std::string("a solid through curves needs a planar ") + (end == 0 ? "first" : "last") +
                                    " section to close: give the body type Sheet");
      }
      caps[end] = cap.Face();
      sewing.Add(caps[end]);
    }
  }
  sewing.Perform();
  TopoDS_Shape shape = sewing.SewedShape();
  // Sewing gives back a lone face as it is: a body closed in V and round its sections is one face.
  if (shape.ShapeType() == TopAbs_FACE) {
    BRep_Builder builder;
    TopoDS_Shell shell;
    builder.MakeShell(shell);
    builder.Add(shell, shape);
    shape = shell;
  }
  if (options.solid) {
    TopExp_Explorer shell(shape, TopAbs_SHELL);
    if (!shell.More() || !BRep_Tool::IsClosed(shell.Current())) {
      throw std::runtime_error("the faces through these sections do not close a solid");
    }
    shape = outwardSolid(shell.Current());
    if (!(volumeOf(shape) > 0.0)) {
      throw std::runtime_error("the faces through these sections do not close a solid");
    }
  }
  if (!BRepCheck_Analyzer(shape).IsValid()) {
    throw std::runtime_error("the surface through these sections is invalid: check that the sections do not cross and follow one another in order");
  }
  TopTools_IndexedMapOfShape made;
  TopExp::MapShapes(shape, TopAbs_FACE, made);
  for (std::size_t end = 0; end < 2; ++end) {
    if (!caps[end].IsNull() && made.Contains(sewing.Modified(caps[end]))) {
      naming.bind({sewing.Modified(caps[end])}, prefix + (end == 0 ? ":start" : ":end"));
    }
  }
  const Curve::Impl& firstImpl = first.impl();
  std::map<std::size_t, std::vector<TopoDS_Shape>> byEdge;
  for (const auto& [face, at] : sides) {
    const TopoDS_Edge edge = loft.edgeAt(at);
    for (std::size_t k = 0; k < firstImpl.edges.size(); ++k) {
      if (edge.IsSame(firstImpl.edges[k]) && made.Contains(sewing.Modified(face))) {
        byEdge[k].push_back(sewing.Modified(face));
      }
    }
  }
  const std::string side = prefix + ":side:" + label;
  for (const auto& [k, faces] : byEdge) {
    naming.bind(faces, side + firstImpl.edgeNames[k]);
  }
  bindRemaining(shape, prefix + ":side", naming);
  return shape;
}

}  // namespace

}  // namespace kernel
