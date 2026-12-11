// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "kernel_internal.hpp"

#include <Approx_Curve3d.hxx>
#include <BRepAdaptor_CompCurve.hxx>
#include <BRepBuilderAPI_Copy.hxx>
#include <BRepBuilderAPI_MakeEdge.hxx>
#include <BRepBuilderAPI_MakeFace.hxx>
#include <BRepBuilderAPI_MakeVertex.hxx>
#include <BRepBuilderAPI_MakeWire.hxx>
#include <BRepBuilderAPI_Sewing.hxx>
#include <BRepFill_Filling.hxx>
#include <BRepLib.hxx>
#include <BRepLib_FindSurface.hxx>
#include <Geom_Plane.hxx>
#include <ShapeFix_Face.hxx>
#include <TopoDS_Compound.hxx>
#include <gp_Pln.hxx>
#include <optional>
#include <BRepTools.hxx>
#include <BRepTools_WireExplorer.hxx>
#include <Extrema_LocateExtPC.hxx>
#include <GCE2d_MakeSegment.hxx>
#include <GeomAPI_Interpolate.hxx>
#include <GeomAPI_PointsToBSplineSurface.hxx>
#include <Geom_BSplineCurve.hxx>
#include <Geom_BSplineSurface.hxx>
#include <Geom_BezierSurface.hxx>
#include <TColStd_Array1OfInteger.hxx>
#include <TColStd_HArray1OfInteger.hxx>
#include <TColStd_HArray1OfReal.hxx>
#include <TColgp_HArray1OfPnt.hxx>
#include <TColgp_HArray2OfPnt.hxx>
#include <GeomAPI_ProjectPointOnCurve.hxx>
#include <GeomAPI_ProjectPointOnSurf.hxx>
#include <math_Gauss.hxx>
#include <math_Matrix.hxx>
#include <math_Vector.hxx>
#include <ShapeAnalysis_FreeBounds.hxx>
#include <ShapeFix_Edge.hxx>
#include <TColStd_Array1OfReal.hxx>
#include <TColgp_Array1OfPnt.hxx>
#include <TColgp_Array2OfPnt.hxx>
#include <TopTools_HSequenceOfShape.hxx>
#include <TopoDS_Shell.hxx>
#include <iomanip>
#include <numbers>
#include <numeric>
#include <sstream>

// Sheets that fill a loop of edges or bridge two edges, and the holes of a sheet filled.
namespace kernel {

using namespace detail;

namespace {

// How near an edge of a curve lies to the edge of a body it was taken from.
constexpr double matchTolerance = 1e-5;
// How far apart the ends of the edges of a boundary may be and still close it.
constexpr double loopTolerance = 1e-4;
// How far the edges of a bridge may stray from the edges it joins.
constexpr double bridgeTolerance = 1e-5;

GeomAbs_Shape orderOf(Solid::Continuity continuity) {
  switch (continuity) {
    case Solid::Continuity::G0:
      return GeomAbs_C0;
    case Solid::Continuity::G1:
      return GeomAbs_G1;
    case Solid::Continuity::G2:
      return GeomAbs_G2;
  }
  return GeomAbs_C0;
}

double edgeLength(const TopoDS_Edge& edge) { return lengthOf(BRepAdaptor_Curve(edge)); }

bool coincide(const TopoDS_Edge& a, const TopoDS_Edge& b) {
  const double length = edgeLength(a);
  if (std::abs(length - edgeLength(b)) > matchTolerance * std::max(1.0, length)) {
    return false;
  }
  const BRepAdaptor_Curve curve(a);
  for (const double at : {0.0, 0.5, 1.0}) {
    const gp_Pnt point = curve.Value(curve.FirstParameter() + at * (curve.LastParameter() - curve.FirstParameter()));
    BRepExtrema_DistShapeShape distance(BRepBuilderAPI_MakeVertex(point).Vertex(), b);
    if (!distance.IsDone() || distance.Value() > matchTolerance) {
      return false;
    }
  }
  return true;
}

// An edge of a boundary, with the face its continuity is taken from; none at G0.
struct Bound {
  TopoDS_Edge edge;
  TopoDS_Face face;
  GeomAbs_Shape order = GeomAbs_C0;
};

// Whether every sample of an edge lies on a face, within its bounds.
bool liesOn(const TopoDS_Edge& edge, const TopoDS_Face& face) {
  const BRepAdaptor_Curve curve(edge);
  for (const double at : {0.0, 0.25, 0.5, 0.75, 1.0}) {
    const gp_Pnt point = curve.Value(curve.FirstParameter() + at * (curve.LastParameter() - curve.FirstParameter()));
    BRepExtrema_DistShapeShape distance(BRepBuilderAPI_MakeVertex(point).Vertex(), face);
    if (!distance.IsDone() || distance.Value() > loopTolerance) {
      return false;
    }
  }
  return true;
}

// The edge as the fill takes it along a face: the face's own edge where they
// coincide, which carries its curve on the face; otherwise a copy given one.
TopoDS_Edge edgeOnFace(const TopoDS_Edge& edge, const TopoDS_Face& face, const std::string& name) {
  for (TopExp_Explorer walk(face, TopAbs_EDGE); walk.More(); walk.Next()) {
    if (coincide(edge, TopoDS::Edge(walk.Current()))) {
      return TopoDS::Edge(walk.Current());
    }
  }
  TopoDS_Edge copy = TopoDS::Edge(BRepBuilderAPI_Copy(edge).Shape());
  ShapeFix_Edge fix;
  fix.FixAddPCurve(copy, face, Standard_False, loopTolerance);
  double first = 0.0;
  double last = 0.0;
  if (BRep_Tool::CurveOnSurface(copy, face, first, last).IsNull()) {
    throw std::runtime_error("the edge " + name + " cannot be laid on its constraint face");
  }
  return copy;
}

std::vector<Bound> boundsOf(const Solid::FillSide& side, const TopoDS_Shape* support, std::span<const TopoDS_Face> constraints, std::vector<bool>& used) {
  if (side.curve == nullptr) {
    throw std::invalid_argument("a side of the fill has no curve");
  }
  const Curve::Impl& impl = side.curve->impl();
  TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
  // At G0 too, so that the edges of one body all come from its topology: its
  // edges mixed with copies of them leave gaps that make the fill invalid.
  if (support != nullptr) {
    TopExp::MapShapesAndAncestors(*support, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
  }
  std::vector<Bound> bounds;
  for (std::size_t k = 0; k < impl.edges.size(); ++k) {
    const TopoDS_Edge& edge = impl.edges[k];
    if (BRep_Tool::Degenerated(edge)) {
      continue;
    }
    Bound bound{edge, {}, GeomAbs_C0};
    std::size_t chosen = constraints.size();
    if (side.continuity != Solid::Continuity::G0) {
      for (std::size_t c = 0; c < constraints.size(); ++c) {
        if (liesOn(edge, constraints[c])) {
          if (chosen != constraints.size()) {
            throw std::runtime_error("the edge " + impl.edgeNames[k] + " lies on two constraint faces");
          }
          chosen = c;
        }
      }
    }
    if (chosen != constraints.size()) {
      used[chosen] = true;
      bound = {edgeOnFace(edge, constraints[chosen], impl.edgeNames[k]), constraints[chosen], orderOf(side.continuity)};
    } else if (edgeFaces.Extent() > 0) {
      int found = 0;
      for (; found < edgeFaces.Extent() && !coincide(edge, TopoDS::Edge(edgeFaces.FindKey(found + 1))); ++found) {
      }
      const bool past = side.continuity != Solid::Continuity::G0;
      if (found == edgeFaces.Extent()) {
        if (past) {
          throw std::runtime_error("the edge " + impl.edgeNames[k] + " lies on no face of its body");
        }
      } else if (!past) {
        bound = {TopoDS::Edge(edgeFaces.FindKey(found + 1)), {}, GeomAbs_C0};
      } else if (edgeFaces(found + 1).Extent() != 1) {
        // Of the two faces of an edge of a solid, nothing tells which one the fill continues.
        throw std::runtime_error("the edge " + impl.edgeNames[k] + " joins two faces: select the one the fill continues as a constraint face");
      } else {
        bound = {TopoDS::Edge(edgeFaces.FindKey(found + 1)), TopoDS::Face(edgeFaces(found + 1).First()), orderOf(side.continuity)};
      }
    }
    bounds.push_back(bound);
  }
  return bounds;
}

// The edges of all sides; every constraint face must hold one past G0.
std::vector<Bound> boundsOf(std::span<const Solid::FillSide> boundary, const std::vector<const TopoDS_Shape*>& supports, std::span<const TopoDS_Face> faces) {
  std::vector<bool> used(faces.size(), false);
  std::vector<Bound> bounds;
  for (std::size_t k = 0; k < boundary.size(); ++k) {
    const auto some = boundsOf(boundary[k], supports[k], faces, used);
    bounds.insert(bounds.end(), some.begin(), some.end());
  }
  if (std::find(used.begin(), used.end(), false) != used.end()) {
    throw std::runtime_error("a constraint face holds no edge of the boundary past G0");
  }
  return bounds;
}

void requireOneLoop(const std::vector<Bound>& bounds, const char* refusal = "the boundary is not one closed loop of curves and edges") {
  Handle(TopTools_HSequenceOfShape) edges = new TopTools_HSequenceOfShape();
  for (const Bound& bound : bounds) {
    edges->Append(bound.edge);
  }
  Handle(TopTools_HSequenceOfShape) wires;
  ShapeAnalysis_FreeBounds::ConnectEdgesToWires(edges, loopTolerance, Standard_False, wires);
  bool closed = wires->Length() == 1;
  if (closed) {
    TopoDS_Vertex first;
    TopoDS_Vertex last;
    TopExp::Vertices(TopoDS::Wire(wires->Value(1)), first, last);
    closed = !first.IsNull() && BRep_Tool::Pnt(first).Distance(BRep_Tool::Pnt(last)) < loopTolerance;
  }
  if (!closed) {
    throw std::runtime_error(refusal);
  }
}

// A constraint at the centre of an n-sided surface: through `point`, or with
// `face` the position and tangency of `face` at (0.5, 0.5), and through `ring`.
struct CentreHold {
  gp_Pnt point;
  TopoDS_Face face;
  std::vector<gp_Pnt> ring;
  // What the fill is asked for at its centre; `point` and the normal of
  // `face` are moved off it to make up for what the plate misses.
  gp_Pnt target;
  gp_Dir targetNormal;
};

// The face over the loop of `bounds`, passing through `points` and along `inner`.
TopoDS_Face fillOf(const std::vector<Bound>& bounds, std::span<const std::array<double, 3>> points, std::span<const TopoDS_Edge> inner = {},
                   const CentreHold* hold = nullptr) {
  BRepFill_Filling filler;
  for (const Bound& bound : bounds) {
    if (bound.face.IsNull()) {
      filler.Add(bound.edge, GeomAbs_C0, Standard_True);
    } else {
      filler.Add(bound.edge, bound.face, bound.order, Standard_True);
    }
  }
  for (const TopoDS_Edge& edge : inner) {
    filler.Add(edge, GeomAbs_C0, Standard_False);
  }
  for (const auto& point : points) {
    filler.Add(toPnt(point));
  }
  if (hold != nullptr) {
    if (hold->face.IsNull()) {
      filler.Add(hold->point);
    } else {
      filler.Add(0.5, 0.5, hold->face, GeomAbs_G1);
    }
    for (const gp_Pnt& point : hold->ring) {
      filler.Add(point);
    }
  }
  filler.Build();
  if (!filler.IsDone()) {
    throw std::runtime_error("the boundary could not be filled");
  }
  return filler.Face();
}

// A loop in one plane, held at G0 through no point: that plane, the face every fill of it tends to, made exactly.
std::optional<TopoDS_Face> planarFill(const std::vector<Bound>& bounds) {
  constexpr double flat = 1e-6;
  BRep_Builder builder;
  TopoDS_Compound loop;
  builder.MakeCompound(loop);
  Handle(TopTools_HSequenceOfShape) edges = new TopTools_HSequenceOfShape();
  for (const Bound& bound : bounds) {
    if (!bound.face.IsNull()) {
      return std::nullopt;
    }
    // The edges belong to the bodies around: the face is made on copies, which it may change.
    const TopoDS_Shape copy = BRepBuilderAPI_Copy(bound.edge).Shape();
    builder.Add(loop, copy);
    edges->Append(copy);
  }
  BRepLib_FindSurface found(loop, flat, Standard_True);
  const Handle(Geom_Plane) plane = found.Found() ? Handle(Geom_Plane)::DownCast(found.Surface()) : Handle(Geom_Plane)();
  if (plane.IsNull()) {
    return std::nullopt;
  }
  gp_Pln pln = plane->Pln();
  if (!found.Location().IsIdentity()) {
    pln.Transform(found.Location().Transformation());
  }
  Handle(TopTools_HSequenceOfShape) wires;
  ShapeAnalysis_FreeBounds::ConnectEdgesToWires(edges, loopTolerance, Standard_False, wires);
  if (wires->Length() != 1) {
    return std::nullopt;
  }
  BRepBuilderAPI_MakeFace made(pln, TopoDS::Wire(wires->Value(1)), Standard_True);
  if (!made.IsDone()) {
    return std::nullopt;
  }
  ShapeFix_Face fix(made.Face());
  fix.Perform();
  TopoDS_Face face = fix.Face();
  if (face.IsNull() || !BRepCheck_Analyzer(face).IsValid()) {
    return std::nullopt;
  }
  return face;
}

// One face as a sheet: a shell in a compound, as the other sheets are held.
TopoDS_Shape sheetOf(const TopoDS_Face& face, const char* what) {
  BRep_Builder builder;
  TopoDS_Shell shell;
  builder.MakeShell(shell);
  builder.Add(shell, face);
  const TopoDS_Shape sheet = compoundOf({shell});
  if (!BRepCheck_Analyzer(sheet).IsValid()) {
    throw std::runtime_error(std::string(what) + " gives an invalid face");
  }
  return sheet;
}

bool closedEdge(const TopoDS_Edge& edge) {
  TopoDS_Vertex first;
  TopoDS_Vertex last;
  TopExp::Vertices(edge, first, last);
  return first.IsNull() || last.IsNull() || first.IsSame(last) || BRep_Tool::Pnt(first).Distance(BRep_Tool::Pnt(last)) < loopTolerance;
}

// An edge a bridge starts from, with the face it leaves tangent to.
struct Rail {
  TopoDS_Edge edge;
  TopoDS_Face face;
  bool curvature = false;
};

Rail railOf(const Solid::FillSide& side, const TopoDS_Shape* support, const char* which) {
  std::vector<bool> none;
  const auto bounds = boundsOf(side, support, {}, none);
  if (bounds.size() != 1) {
    throw std::invalid_argument(std::string(which) + " must be one edge or curve, not a chain of " + std::to_string(bounds.size()));
  }
  if (closedEdge(bounds.front().edge)) {
    throw std::invalid_argument(std::string(which) + " is closed, as a circle is: a bridge runs between the ends of open edges");
  }
  return {bounds.front().edge, bounds.front().face, !bounds.front().face.IsNull() && side.continuity == Solid::Continuity::G2};
}

// The direction across an edge in the tangent plane of its face, away from the
// face, at the parameter `t` of the edge, as `flow` takes it (`toward` the
// matched point of the other edge for `NotSpecified`), with the face's normal
// and its normal curvature along that direction. The face lies on the left of
// an edge run in its sense in the face, seen against the normal.
struct Leaving {
  gp_Vec away;
  gp_Vec normal;
  double curvature = 0.0;
};

Leaving leaving(const TopoDS_Face& face, const TopoDS_Edge& edge, double t, Solid::BridgeOptions::Flow flow = Solid::BridgeOptions::Flow::Perpendicular, const gp_Vec& toward = gp_Vec()) {
  TopoDS_Edge oriented;
  for (TopExp_Explorer explorer(face, TopAbs_EDGE); explorer.More() && oriented.IsNull(); explorer.Next()) {
    if (explorer.Current().IsSame(edge)) {
      oriented = TopoDS::Edge(explorer.Current());
    }
  }
  double first = 0.0;
  double last = 0.0;
  const Handle(Geom2d_Curve) pcurve = oriented.IsNull() ? Handle(Geom2d_Curve)() : BRep_Tool::CurveOnSurface(oriented, face, first, last);
  if (pcurve.IsNull()) {
    throw std::runtime_error("an edge to bridge has no trace on its face");
  }
  gp_Pnt2d uv;
  gp_Vec2d duv;
  pcurve->D1(t, uv, duv);
  gp_Pnt on;
  gp_Vec du;
  gp_Vec dv;
  gp_Vec duu;
  gp_Vec dvv;
  gp_Vec duv2;
  BRepAdaptor_Surface(face, Standard_False).D2(uv.X(), uv.Y(), on, du, dv, duu, dvv, duv2);
  gp_Vec normal = du.Crossed(dv);
  if (face.Orientation() == TopAbs_REVERSED) {
    normal.Reverse();
  }
  gp_Vec along = du * duv.X() + dv * duv.Y();
  if (oriented.Orientation() == TopAbs_REVERSED) {
    along.Reverse();
  }
  const gp_Vec away = along.Crossed(normal);
  if (away.Magnitude() < 1e-12 || normal.Magnitude() < 1e-12) {
    throw std::runtime_error("the face of an edge to bridge has no tangent plane along it");
  }
  gp_Vec unit = away.Normalized();
  const gp_Vec n = normal.Normalized();
  if (flow == Solid::BridgeOptions::Flow::Isoparametric) {
    const gp_Vec tangent = along.Normalized();
    const double slantU = du.Magnitude() < 1e-12 ? 1.0 : std::abs(du.Normalized().Dot(tangent));
    const double slantV = dv.Magnitude() < 1e-12 ? 1.0 : std::abs(dv.Normalized().Dot(tangent));
    const gp_Vec iso = slantU < slantV ? du : dv;
    if (std::min(slantU, slantV) > 0.999) {
      throw std::runtime_error("the lines of parameters of the face of an edge to bridge run along it: choose another Flow Direction");
    }
    unit = (iso.Dot(unit) < 0.0 ? iso.Reversed() : iso).Normalized();
  } else if (flow == Solid::BridgeOptions::Flow::NotSpecified) {
    // Past 80 degrees from square, the bridge would leave nearly along the edge.
    const gp_Vec flat = toward - n * toward.Dot(n);
    if (flat.Magnitude() < 1e-9 || flat.Dot(unit) < std::cos(80.0 * std::numbers::pi / 180.0) * flat.Magnitude()) {
      throw std::runtime_error("the other edge lies behind or beside the face of an edge to bridge: choose another Flow Direction");
    }
    unit = flat.Normalized();
  }
  // `unit` as a * du + b * dv: its normal curvature is the second fundamental form over the first.
  const double e = du.Dot(du);
  const double f = du.Dot(dv);
  const double g = dv.Dot(dv);
  const double det = e * g - f * f;
  const double a = (g * unit.Dot(du) - f * unit.Dot(dv)) / det;
  const double b = (e * unit.Dot(dv) - f * unit.Dot(du)) / det;
  const double metric = (du * a + dv * b).SquareMagnitude();
  const double second = a * a * duu.Dot(n) + 2.0 * a * b * duv2.Dot(n) + b * b * dvv.Dot(n);
  return {unit, n, second / metric};
}

// The surface whose rows of poles interpolate the columns of `poles` at even
// parameters from 0 to 1, each row of `poles` a Bezier across from 0 to 1.
Handle(Geom_BSplineSurface) rowsInterpolated(const TColgp_Array2OfPnt& poles) {
  const int along = poles.ColLength();
  const int across = poles.RowLength();
  if (along < 2 || across < 2) {
    throw std::runtime_error("no surface fits through the sections sampled");
  }
  Handle(TColStd_HArray1OfReal) at = new TColStd_HArray1OfReal(1, along);
  for (int i = 1; i <= along; ++i) {
    at->SetValue(i, static_cast<double>(i - 1) / (along - 1));
  }
  std::vector<Handle(Geom_BSplineCurve)> columns;
  for (int j = 1; j <= across; ++j) {
    Handle(TColgp_HArray1OfPnt) points = new TColgp_HArray1OfPnt(1, along);
    for (int i = 1; i <= along; ++i) {
      points->SetValue(i, poles(i, j));
    }
    GeomAPI_Interpolate interpolation(points, at, Standard_False, 1e-12);
    interpolation.Perform();
    if (!interpolation.IsDone()) {
      throw std::runtime_error("no surface fits through the sections sampled");
    }
    columns.push_back(interpolation.Curve());
  }
  const Handle(Geom_BSplineCurve)& model = columns.front();
  // Over storage of its own: the static analyser reads the array's allocator as a use after free.
  std::vector<gp_Pnt> storage(static_cast<std::size_t>(model->NbPoles() * across));
  TColgp_Array2OfPnt grid(storage.front(), 1, model->NbPoles(), 1, across);
  for (int j = 1; j <= across; ++j) {
    const Handle(Geom_BSplineCurve)& column = columns[static_cast<std::size_t>(j - 1)];
    if (column->NbPoles() != model->NbPoles()) {
      throw std::runtime_error("no surface fits through the sections sampled");
    }
    for (int i = 1; i <= model->NbPoles(); ++i) {
      grid(i, j) = column->Pole(i);
    }
  }
  TColStd_Array1OfReal vKnots(1, 2);
  vKnots(1) = 0.0;
  vKnots(2) = 1.0;
  TColStd_Array1OfInteger vMults(1, 2);
  vMults(1) = across;
  vMults(2) = across;
  return new Geom_BSplineSurface(grid, model->Knots(), vKnots, model->Multiplicities(), vMults, model->Degree(), across - 1);
}

// The parameters of `count` points of a curve at equal steps of length, ends
// included, between the fractions `from` and `to` of its length.
std::vector<double> byLength(const BRepAdaptor_Curve& curve, int count, double from = 0.0, double to = 1.0) {
  const double length = lengthOf(curve);
  const auto parameterAt = [&](double fraction) {
    if (fraction <= 0.0) {
      return curve.FirstParameter();
    }
    if (fraction >= 1.0) {
      return curve.LastParameter();
    }
    const GCPnts_AbscissaPoint point(1e-9 * std::max(1.0, length), curve, length * fraction, curve.FirstParameter());
    if (!point.IsDone()) {
      throw std::runtime_error("an edge to bridge cannot be measured along its length");
    }
    return point.Parameter();
  };
  std::vector<double> at;
  at.reserve(static_cast<std::size_t>(count));
  for (int i = 0; i < count; ++i) {
    at.push_back(parameterAt(from + (to - from) * i / (count - 1)));
  }
  return at;
}

// The fractions of an edge a bridge spans: its limits moved on by the offset, kept on the edge.
std::pair<double, double> windowOf(double start, double end, double offset) {
  if (!(start >= 0.0 && end <= 1.0 && start < end) || !std::isfinite(offset)) {
    throw std::invalid_argument("an edge limit of a bridge runs from a start to a later end, between 0% and 100%");
  }
  const double from = std::clamp(start + offset, 0.0, 1.0);
  const double to = std::clamp(end + offset, 0.0, 1.0);
  if (to - from < 1e-6) {
    throw std::invalid_argument("the offset moves the bridge off its edge");
  }
  return {from, to};
}

// How far the points of a curve at `at` lie from a curve, at most.
double strayOf(const BRepAdaptor_Curve& curve, const std::vector<double>& at, const Handle(Geom_Curve)& from) {
  double most = 0.0;
  for (const double t : at) {
    const gp_Pnt point = curve.Value(t);
    GeomAPI_ProjectPointOnCurve projection(point, from);
    double nearest = std::min(point.Distance(from->Value(from->FirstParameter())), point.Distance(from->Value(from->LastParameter())));
    if (projection.NbPoints() > 0) {
      nearest = std::min(nearest, projection.LowerDistance());
    }
    most = std::max(most, nearest);
  }
  return most;
}

// Orders names as text, but runs of digits by their value: "#2" before "#10".
bool naturalLess(const std::string& a, const std::string& b) {
  std::size_t i = 0;
  std::size_t j = 0;
  while (i < a.size() && j < b.size()) {
    if (std::isdigit(static_cast<unsigned char>(a[i])) != 0 && std::isdigit(static_cast<unsigned char>(b[j])) != 0) {
      std::size_t ei = i;
      std::size_t ej = j;
      while (ei < a.size() && std::isdigit(static_cast<unsigned char>(a[ei])) != 0) {
        ++ei;
      }
      while (ej < b.size() && std::isdigit(static_cast<unsigned char>(b[ej])) != 0) {
        ++ej;
      }
      const std::string da = a.substr(i, ei - i);
      const std::string db = b.substr(j, ej - j);
      if (da.size() != db.size() || da != db) {
        return da.size() != db.size() ? da.size() < db.size() : da < db;
      }
      i = ei;
      j = ej;
    } else {
      if (a[i] != b[j]) {
        return a[i] < b[j];
      }
      ++i;
      ++j;
    }
  }
  return a.size() - i < b.size() - j;
}

// A name without the rank by position that edges sharing it are given.
std::string unranked(const std::string& name) {
  const auto hash = name.rfind('#');
  if (hash == std::string::npos || hash + 1 == name.size()) {
    return name;
  }
  for (std::size_t k = hash + 1; k < name.size(); ++k) {
    if (std::isdigit(static_cast<unsigned char>(name[k])) == 0) {
      return name;
    }
  }
  return name.substr(0, hash);
}

// A loop of free edges of a sheet.
struct Opening {
  TopoDS_Shape wire;
  std::vector<Bound> bounds;
  std::vector<std::uint32_t> ids;
  // Some edge of it lies on an inner wire of its face: a hole in that face.
  bool inner = false;
  double length = 0.0;
  std::string name;
};

bool hollow(const TopoDS_Shape& shape) {
  GProp_GProps volume;
  volumeProperties(shape, volume, Integrated::Volume);
  GProp_GProps area;
  BRepGProp::SurfaceProperties(shape, area);
  return std::abs(volume.Mass()) < 1e-6 * std::pow(area.Mass(), 1.5);
}

bool shaping(const Solid::CenterControl& control) {
  return control.x != 50.0 || control.y != 50.0 || control.flat != 50.0 || (control.mode == Solid::CenterControl::Mode::Position && control.z != 50.0);
}

// The centre of a fill, its frame and the second fundamental form there in
// that frame.
struct Hub {
  gp_Pnt point;
  gp_Dir normal;
  gp_Dir x;
  gp_Dir y;
  double kxx = 0.0;
  double kxy = 0.0;
  double kyy = 0.0;
  double reach = 0.0;
};

Hub hubOf(const TopoDS_Face& fill, const std::optional<gp_Pnt>& center, const TopoDS_Edge& first) {
  TopLoc_Location location;
  const Handle(Geom_Surface) surface = BRep_Tool::Surface(fill, location);
  GProp_GProps props;
  BRepGProp::SurfaceProperties(fill, props);
  GeomAPI_ProjectPointOnSurf onSurface((center ? *center : props.CentreOfMass()).Transformed(location.Transformation().Inverted()), surface);
  if (onSurface.NbPoints() == 0) {
    throw std::runtime_error("the centre cannot be placed on the surface");
  }
  double u = 0.0;
  double v = 0.0;
  onSurface.LowerDistanceParameters(u, v);
  gp_Pnt point;
  gp_Vec du;
  gp_Vec dv;
  gp_Vec duu;
  gp_Vec dvv;
  gp_Vec duv;
  surface->D2(u, v, point, du, dv, duu, dvv, duv);
  const gp_Vec cross = du.Crossed(dv);
  if (cross.Magnitude() < Precision::Confusion()) {
    throw std::runtime_error("the surface has no normal at its centre");
  }
  Hub hub;
  hub.point = point.Transformed(location.Transformation());
  gp_Vec normal = cross.Normalized();
  if (fill.Orientation() == TopAbs_REVERSED) {
    normal.Reverse();
  }
  const gp_Pnt corner = BRep_Tool::Pnt(TopExp::FirstVertex(first, Standard_True));
  gp_Vec toward(hub.point, corner);
  const gp_Vec normalOut = normal.Transformed(location.Transformation());
  toward -= normalOut * toward.Dot(normalOut);
  if (toward.Magnitude() < Precision::Confusion()) {
    throw std::runtime_error("the start of the outer loop is above the centre");
  }
  hub.normal = gp_Dir(normalOut);
  hub.x = gp_Dir(toward);
  hub.y = hub.normal.Crossed(hub.x);
  hub.reach = std::sqrt(props.Mass() / std::numbers::pi);
  // A unit direction of the tangent plane in parameters, the form read there.
  const double e = du.Dot(du);
  const double f = du.Dot(dv);
  const double g = dv.Dot(dv);
  const double det = e * g - f * f;
  const auto inParameters = [&](const gp_Dir& d) {
    const gp_Vec local = gp_Vec(d).Transformed(location.Transformation().Inverted());
    const double p = local.Dot(du);
    const double q = local.Dot(dv);
    return std::pair{(g * p - f * q) / det, (e * q - f * p) / det};
  };
  const double l = duu.Dot(normal);
  const double m = duv.Dot(normal);
  const double n = dvv.Dot(normal);
  const auto form = [&](std::pair<double, double> a, std::pair<double, double> b) {
    return l * a.first * b.first + m * (a.first * b.second + a.second * b.first) + n * a.second * b.second;
  };
  const auto ax = inParameters(hub.x);
  const auto ay = inParameters(hub.y);
  hub.kxx = form(ax, ax);
  hub.kxy = form(ax, ay);
  hub.kyy = form(ay, ay);
  return hub;
}

// The constraint `control` puts at the centre of the fill `hub` was read on.
CentreHold holdOf(const Hub& hub, const Solid::CenterControl& control, const gp_Vec& pointShift, const gp_Vec& normalShift) {
  const auto slide = [](double value) { return (value - 50.0) / 50.0; };
  CentreHold hold;
  hold.point = hub.point;
  gp_Vec normal(hub.normal);
  if (control.mode == Solid::CenterControl::Mode::Position) {
    const double step = 0.5 * hub.reach;
    hold.point.Translate(gp_Vec(hub.x) * (slide(control.x) * step) + gp_Vec(hub.y) * (slide(control.y) * step) +
                         gp_Vec(hub.normal) * (slide(control.z) * step));
  } else {
    const double quarter = std::numbers::pi / 4.0;
    normal += gp_Vec(hub.x) * std::tan(slide(control.x) * quarter) + gp_Vec(hub.y) * std::tan(slide(control.y) * quarter);
  }
  hold.target = hold.point;
  hold.targetNormal = gp_Dir(normal);
  hold.point.Translate(pointShift);
  const bool tilted = control.mode == Solid::CenterControl::Mode::Tilting && (control.x != 50.0 || control.y != 50.0);
  if (!tilted && control.flat == 50.0) {
    return hold;
  }
  const gp_Dir n(gp_Vec(hold.targetNormal) + normalShift);
  gp_Vec x = gp_Vec(hub.x) - gp_Vec(n) * gp_Vec(hub.x).Dot(gp_Vec(n));
  x.Normalize();
  const gp_Vec y = gp_Vec(n).Crossed(x);
  const double scale = control.flat >= 50.0 ? (100.0 - control.flat) / 50.0 : 1.0 + 2.0 * (50.0 - control.flat) / 50.0;
  const double kxx = scale * hub.kxx;
  const double kxy = scale * hub.kxy;
  const double kyy = scale * hub.kyy;
  // A biquadratic patch whose centre has the point, normal and curvature
  // asked: z = (kxx x^2 + 2 kxy x y + kyy y^2) / 2 over x, y in [-half, half].
  const double half = 0.25 * hub.reach;
  const auto at = [&](double u, double v) {
    const double a = half * (2.0 * u - 1.0);
    const double b = half * (2.0 * v - 1.0);
    return hold.point.Translated(x * a + y * b + gp_Vec(n) * (0.5 * (kxx * a * a + 2.0 * kxy * a * b + kyy * b * b)));
  };
  const auto alongU = [&](double u, double v) {
    const double a = half * (2.0 * u - 1.0);
    const double b = half * (2.0 * v - 1.0);
    return (x + gp_Vec(n) * (kxx * a + kxy * b)) * (2.0 * half);
  };
  const auto alongV = [&](double u, double v) {
    const double a = half * (2.0 * u - 1.0);
    const double b = half * (2.0 * v - 1.0);
    return (y + gp_Vec(n) * (kxy * a + kyy * b)) * (2.0 * half);
  };
  const gp_Vec twist = gp_Vec(n) * (4.0 * half * half * kxy);
  TColgp_Array2OfPnt poles(1, 3, 1, 3);
  poles(1, 1) = at(0, 0);
  poles(3, 1) = at(1, 0);
  poles(1, 3) = at(0, 1);
  poles(3, 3) = at(1, 1);
  poles(2, 1) = at(0, 0).Translated(alongU(0, 0) * 0.5);
  poles(2, 3) = at(0, 1).Translated(alongU(0, 1) * 0.5);
  poles(1, 2) = at(0, 0).Translated(alongV(0, 0) * 0.5);
  poles(3, 2) = at(1, 0).Translated(alongV(1, 0) * 0.5);
  poles(2, 2) = at(0, 0).Translated(alongU(0, 0) * 0.5 + alongV(0, 0) * 0.5 + twist * 0.25);
  const Handle(Geom_BezierSurface) patch = new Geom_BezierSurface(poles);
  hold.face = BRepBuilderAPI_MakeFace(patch, Precision::Confusion()).Face();
  // A plate holds no curvature at a point: its energy has no bound there, and
  // a G2 point constraint gives a ripple flat at the point alone. The
  // curvature is held over two rings of points on the patch instead.
  if (control.flat != 50.0) {
    for (const double radius : {0.5, 1.0}) {
      for (int k = 0; k < 8; ++k) {
        const double angle = k * std::numbers::pi / 4.0;
        hold.ring.push_back(at(0.5 + 0.5 * radius * std::cos(angle), 0.5 + 0.5 * radius * std::sin(angle)));
      }
    }
  }
  return hold;
}

// The fill held at its centre as `control` asks. The plate keeps a point
// constraint only to its approximation, 0.003 and a degree off here, so what
// it misses is fed back into the constraint twice.
TopoDS_Face heldFill(const std::vector<Bound>& bounds, const Hub& hub, const Solid::CenterControl& control, CentreHold& hold) {
  hold = holdOf(hub, control, gp_Vec(), gp_Vec());
  TopoDS_Face face = fillOf(bounds, {}, {}, &hold);
  gp_Vec pointShift;
  gp_Vec normalShift;
  for (int pass = 0; pass < 2; ++pass) {
    TopLoc_Location location;
    const Handle(Geom_Surface) surface = BRep_Tool::Surface(face, location);
    GeomAPI_ProjectPointOnSurf onSurface(hold.target.Transformed(location.Transformation().Inverted()), surface);
    if (onSurface.NbPoints() == 0) {
      break;
    }
    double u = 0.0;
    double v = 0.0;
    onSurface.LowerDistanceParameters(u, v);
    gp_Pnt got;
    gp_Vec du;
    gp_Vec dv;
    surface->D1(u, v, got, du, dv);
    gp_Vec normal = du.Crossed(dv);
    if (normal.Magnitude() < Precision::Confusion()) {
      break;
    }
    normal = normal.Normalized().Transformed(location.Transformation());
    if (normal.Dot(gp_Vec(hold.targetNormal)) < 0.0) {
      normal.Reverse();
    }
    const gp_Vec missPoint(got.Transformed(location.Transformation()), hold.target);
    const gp_Vec missNormal = hold.face.IsNull() ? gp_Vec() : gp_Vec(hold.targetNormal) - normal;
    if (missPoint.Magnitude() < 1e-6 && missNormal.Magnitude() < 1e-6) {
      break;
    }
    pointShift += missPoint;
    normalShift += missNormal;
    hold = holdOf(hub, control, pointShift, normalShift);
    face = fillOf(bounds, {}, {}, &hold);
  }
  return face;
}

std::vector<Bound> boundsFor(std::span<const Solid::FillSide> boundary, const std::vector<const TopoDS_Shape*>& supports, const TopoDS_Shape* owner,
                             std::span<const std::uint32_t> ids) {
  std::vector<TopoDS_Face> faces;
  if (owner != nullptr) {
    faces.reserve(ids.size());
    for (const std::uint32_t id : ids) {
      faces.push_back(faceById(*owner, id));
    }
  }
  std::vector<Bound> bounds = boundsOf(boundary, supports, faces);
  requireOneLoop(bounds);
  return bounds;
}

}  // namespace

Solid Solid::fillSurface(std::span<const FillSide> boundary, std::span<const std::array<double, 3>> points, const std::string& prefix) {
  return fillSurface(boundary, points, prefix, ConstraintFaces{});
}

Solid Solid::fillSurface(std::span<const FillSide> boundary, std::span<const std::array<double, 3>> points, const std::string& prefix,
                         const ConstraintFaces& constraints) {
  if (boundary.empty()) {
    throw std::invalid_argument("select the curves or edges of the boundary");
  }
  return guarded("fill", [&] {
    std::vector<const TopoDS_Shape*> supports;
    supports.reserve(boundary.size());
    for (const FillSide& side : boundary) {
      supports.push_back(side.support != nullptr ? &side.support->impl_->shape : nullptr);
    }
    std::vector<TopoDS_Face> faces;
    if (constraints.owner != nullptr) {
      faces.reserve(constraints.faces.size());
      for (const std::uint32_t id : constraints.faces) {
        faces.push_back(faceById(constraints.owner->impl_->shape, id));
      }
    }
    const std::vector<Bound> bounds = boundsOf(boundary, supports, faces);
    requireOneLoop(bounds);
    auto impl = std::make_unique<Impl>();
    const std::optional<TopoDS_Face> flat = points.empty() ? planarFill(bounds) : std::nullopt;
    impl->shape = sheetOf(flat ? *flat : fillOf(bounds, points), "the fill");
    impl->faceNames = {prefix + ":face"};
    return Solid(std::move(impl));
  });
}

Solid Solid::nSidedTrimmed(std::span<const FillSide> boundary, const std::optional<std::array<double, 3>>& center, const std::string& prefix,
                           const ConstraintFaces& constraints, double centerFlat) {
  std::vector<std::array<double, 3>> through;
  if (center) {
    through.push_back(*center);
  }
  if (centerFlat == 50.0) {
    return fillSurface(boundary, through, prefix, constraints);
  }
  if (boundary.empty()) {
    throw std::invalid_argument("select the curves or edges of the outer loop");
  }
  return guarded("nSidedSurface", [&] {
    std::vector<const TopoDS_Shape*> supports;
    for (const FillSide& side : boundary) {
      supports.push_back(side.support != nullptr ? &side.support->impl_->shape : nullptr);
    }
    const std::vector<Bound> bounds =
        boundsFor(boundary, supports, constraints.owner != nullptr ? &constraints.owner->impl_->shape : nullptr, constraints.faces);
    const TopoDS_Face plain = fillOf(bounds, through);
    CenterControl control;
    control.z = centerFlat;
    const std::optional<gp_Pnt> given = center ? std::optional<gp_Pnt>(toPnt(*center)) : std::nullopt;
    CentreHold hold;
    const TopoDS_Face held = heldFill(bounds, hubOf(plain, given, bounds.front().edge), control, hold);
    auto impl = std::make_unique<Impl>();
    impl->shape = sheetOf(held, "the fill");
    impl->faceNames = {prefix + ":face"};
    return Solid(std::move(impl));
  });
}

Solid Solid::nSidedTriangular(std::span<const FillSide> boundary, const std::optional<std::array<double, 3>>& center, const std::string& prefix,
                              const ConstraintFaces& constraints, const CenterControl& control) {
  if (boundary.empty()) {
    throw std::invalid_argument("select the curves or edges of the outer loop");
  }
  return guarded("nSidedSurface", [&] {
    std::vector<const TopoDS_Shape*> supports;
    supports.reserve(boundary.size());
    for (const FillSide& side : boundary) {
      supports.push_back(side.support != nullptr ? &side.support->impl_->shape : nullptr);
    }
    const std::vector<Bound> bounds =
        boundsFor(boundary, supports, constraints.owner != nullptr ? &constraints.owner->impl_->shape : nullptr, constraints.faces);
    std::vector<std::array<double, 3>> through;
    if (center) {
      through.push_back(*center);
    }
    std::optional<CentreHold> hold;
    TopoDS_Face filled = fillOf(bounds, through);
    if (shaping(control)) {
      const std::optional<gp_Pnt> given = center ? std::optional<gp_Pnt>(toPnt(*center)) : std::nullopt;
      CentreHold made;
      filled = heldFill(bounds, hubOf(filled, given, bounds.front().edge), control, made);
      hold = made;
    }
    const TopoDS_Face fill = TopoDS::Face(filled.Oriented(TopAbs_FORWARD));
    TopLoc_Location location;
    const Handle(Geom_Surface) surface = BRep_Tool::Surface(fill, location);
    if (!location.IsIdentity()) {
      throw std::runtime_error("the fill cannot be cut into triangles");
    }
    gp_Pnt middle;
    if (hold) {
      middle = hold->target;
    } else if (center) {
      middle = toPnt(*center);
    } else {
      GProp_GProps props;
      BRepGProp::SurfaceProperties(fill, props);
      middle = props.CentreOfMass();
    }
    GeomAPI_ProjectPointOnSurf onSurface(middle, surface);
    if (onSurface.NbPoints() == 0) {
      throw std::runtime_error("the centre cannot be placed on the surface");
    }
    double cu = 0.0;
    double cv = 0.0;
    onSurface.LowerDistanceParameters(cu, cv);
    const gp_Pnt2d hubUv(cu, cv);
    if (BRepClass_FaceClassifier(fill, hubUv, Precision::PConfusion()).State() != TopAbs_IN) {
      throw std::runtime_error("the centre lies outside the outer loop");
    }
    std::vector<TopoDS_Edge> sides;
    for (BRepTools_WireExplorer walk(BRepTools::OuterWire(fill), fill); walk.More(); walk.Next()) {
      sides.push_back(walk.Current());
    }
    if (sides.size() < 2) {
      throw std::runtime_error("the outer loop is one closed edge: a triangular surface runs from its centre to corners");
    }
    // Straight in the parameters of the fill: every triangle is a piece of the
    // one surface, so the faces meet across these curves at any continuity.
    const TopoDS_Vertex hub = BRepBuilderAPI_MakeVertex(surface->Value(cu, cv)).Vertex();
    std::vector<TopoDS_Edge> spokes;
    for (const TopoDS_Edge& side : sides) {
      TopoDS_Vertex start;
      TopoDS_Vertex end;
      TopExp::Vertices(side, start, end, Standard_True);
      const gp_Pnt2d corner = BRep_Tool::Parameters(start, fill);
      const GCE2d_MakeSegment segment(hubUv, corner);
      if (!segment.IsDone()) {
        throw std::runtime_error("a corner of the outer loop is at the centre");
      }
      const Handle(Geom2d_Curve) line(segment.Value());
      BRepBuilderAPI_MakeEdge made(line, surface, hub, start, line->FirstParameter(), line->LastParameter());
      if (!made.IsDone()) {
        throw std::runtime_error("no curve runs on the surface from the centre to a corner of the outer loop");
      }
      TopoDS_Edge spoke = made.Edge();
      BRepLib::BuildCurves3d(spoke);
      spokes.push_back(spoke);
    }
    BRep_Builder builder;
    TopoDS_Shell shell;
    builder.MakeShell(shell);
    std::vector<std::string> names;
    for (std::size_t k = 0; k < sides.size(); ++k) {
      TopoDS_Wire wire;
      builder.MakeWire(wire);
      builder.Add(wire, sides[k]);
      builder.Add(wire, spokes[(k + 1) % sides.size()].Reversed());
      builder.Add(wire, spokes[k]);
      wire.Closed(Standard_True);
      TopoDS_Face face;
      builder.MakeFace(face, surface, Precision::Confusion());
      builder.Add(face, wire);
      builder.Add(shell, face);
      names.push_back(prefix + ":face:" + std::to_string(k + 1));
    }
    const TopoDS_Shape sheet = compoundOf({shell});
    const auto areaOf = [](const TopoDS_Shape& shape) {
      GProp_GProps props;
      surfaceProperties(shape, props);
      return props.Mass();
    };
    const double whole = areaOf(fill);
    if (!BRepCheck_Analyzer(sheet).IsValid() || std::abs(areaOf(sheet) - whole) > 1e-6 * std::max(1.0, whole)) {
      throw std::runtime_error("a curve from the centre to a corner leaves the outer loop: move the centre");
    }
    auto impl = std::make_unique<Impl>();
    impl->shape = sheet;
    impl->faceNames = std::move(names);
    return Solid(std::move(impl));
  });
}

Solid Solid::bridge(const FillSide& first, const FillSide& second, const BridgeOptions& options, const std::string& prefix) {
  if (!(options.magnitude1 > 0.0) || !(options.magnitude2 > 0.0) || (options.linear && (!(options.magnitude1End > 0.0) || !(options.magnitude2End > 0.0)))) {
    throw std::invalid_argument("the tangent magnitudes of a bridge must be strictly positive");
  }
  return guarded("bridge", [&] {
    const Rail one = railOf(first, first.support != nullptr ? &first.support->impl_->shape : nullptr, "the first edge");
    const Rail two = railOf(second, second.support != nullptr ? &second.support->impl_->shape : nullptr, "the second edge");
    const BRepAdaptor_Curve curve1(one.edge);
    const BRepAdaptor_Curve curve2(two.edge);
    const auto end = [](const BRepAdaptor_Curve& curve, bool last) { return curve.Value(last ? curve.LastParameter() : curve.FirstParameter()); };
    const double straight = end(curve1, false).Distance(end(curve2, false)) + end(curve1, true).Distance(end(curve2, true));
    const double crossed = end(curve1, false).Distance(end(curve2, true)) + end(curve1, true).Distance(end(curve2, false));
    const bool flip = (crossed < straight) != options.reverse;
    const auto [from1, to1] = windowOf(options.start1, options.end1, options.offset1);
    const auto [from2, to2] = windowOf(options.start2, options.end2, options.offset2);
    constexpr int between = 17;
    const bool quintic = one.curvature || two.curvature;
    // Sampled at equal steps of length along each edge, then refined until the
    // edges of the fitted surface follow both edges within `bridgeTolerance`.
    // Past G1 each sample across is a quintic Bezier of the end points, tangents
    // and normal curvatures, its poles interpolated row by row through the same
    // parameters, so that the surface meets every sampled section exactly: a fit
    // through points would round the second derivatives at the edges.
    Handle(Geom_BSplineSurface) surface;
    double stray = 0.0;
    for (int across = 41;; across = 2 * across - 1) {
      const auto at1 = byLength(curve1, 2 * across - 1, from1, to1);
      auto at2 = flip ? byLength(curve2, 2 * across - 1, 1.0 - to2, 1.0 - from2) : byLength(curve2, 2 * across - 1, from2, to2);
      if (flip) {
        std::reverse(at2.begin(), at2.end());
      }
      TColgp_Array2OfPnt grid(1, across, 1, quintic ? 6 : between);
      for (int i = 1; i <= across; ++i) {
        const double t1 = at1[2 * static_cast<std::size_t>(i - 1)];
        const double t2 = at2[2 * static_cast<std::size_t>(i - 1)];
        gp_Pnt start;
        gp_Vec startAlong;
        curve1.D1(t1, start, startAlong);
        const gp_Pnt finish = curve2.Value(t2);
        const gp_Vec span(start, finish);
        const double gap = span.Magnitude();
        if (gap < 1e-7) {
          throw std::runtime_error("the edges meet: there is no gap to bridge there");
        }
        const Leaving from = one.face.IsNull() ? Leaving{span, {}, 0.0} : leaving(one.face, one.edge, t1, options.flow, span);
        const Leaving to = two.face.IsNull() ? Leaving{span.Reversed(), {}, 0.0} : leaving(two.face, two.edge, t2, options.flow, span.Reversed());
        const double s = static_cast<double>(i - 1) / (across - 1);
        const double magnitude1 = options.linear ? options.magnitude1 + (options.magnitude1End - options.magnitude1) * s : options.magnitude1;
        const double magnitude2 = options.linear ? options.magnitude2 + (options.magnitude2End - options.magnitude2) * s : options.magnitude2;
        const gp_Vec leave = one.face.IsNull() ? span : from.away * (magnitude1 * gap);
        const gp_Vec arrive = two.face.IsNull() ? span : to.away.Reversed() * (magnitude2 * gap);
        if (quintic) {
          // C''(0) and C''(1): the normal curvature of each face carried on, nothing along the tangent.
          const gp_Vec bend1 = one.curvature ? from.normal * (from.curvature * leave.SquareMagnitude()) : gp_Vec();
          const gp_Vec bend2 = two.curvature ? to.normal * (to.curvature * arrive.SquareMagnitude()) : gp_Vec();
          grid(i, 1) = start;
          grid(i, 2) = gp_Pnt(start.XYZ() + leave.XYZ() / 5.0);
          grid(i, 3) = gp_Pnt(start.XYZ() + leave.XYZ() * 0.4 + bend1.XYZ() / 20.0);
          grid(i, 4) = gp_Pnt(finish.XYZ() - arrive.XYZ() * 0.4 + bend2.XYZ() / 20.0);
          grid(i, 5) = gp_Pnt(finish.XYZ() - arrive.XYZ() / 5.0);
          grid(i, 6) = finish;
          continue;
        }
        for (int j = 1; j <= between; ++j) {
          const double v = static_cast<double>(j - 1) / (between - 1);
          const double h00 = 2 * v * v * v - 3 * v * v + 1;
          const double h10 = v * v * v - 2 * v * v + v;
          const double h01 = -2 * v * v * v + 3 * v * v;
          const double h11 = v * v * v - v * v;
          grid(i, j) = gp_Pnt(start.XYZ() * h00 + leave.XYZ() * h10 + finish.XYZ() * h01 + arrive.XYZ() * h11);
        }
      }
      if (quintic) {
        surface = rowsInterpolated(grid);
      } else {
        GeomAPI_PointsToBSplineSurface fit(grid, 3, 8, GeomAbs_C2, 1e-6);
        if (!fit.IsDone()) {
          throw std::runtime_error("no surface fits the bridge between the edges");
        }
        surface = fit.Surface();
      }
      double u1 = 0.0;
      double u2 = 0.0;
      double v1 = 0.0;
      double v2 = 0.0;
      surface->Bounds(u1, u2, v1, v2);
      stray = std::max(strayOf(curve1, at1, surface->VIso(v1)), strayOf(curve2, at2, surface->VIso(v2)));
      if (stray <= bridgeTolerance) {
        break;
      }
      if (across > 600) {
        throw std::runtime_error("the bridge strays " + std::to_string(stray) + " mm from the edges it joins, more than 0.00001 mm");
      }
    }
    BRepBuilderAPI_MakeFace face(surface, 1e-6);
    if (!face.IsDone()) {
      throw std::runtime_error("the bridge gives no face");
    }
    auto impl = std::make_unique<Impl>();
    impl->shape = sheetOf(face.Face(), "the bridge");
    impl->faceNames = {prefix + ":face"};
    return Solid(std::move(impl));
  });
}

namespace {

// One open chain of a mesh: its edges, and its wire run as one curve from its start.
struct MeshCurve {
  std::vector<Bound> bounds;
  TopoDS_Shape shape;
  TopoDS_Wire wire;
  // A point as a primary: `shape` is its vertex, and it has no wire.
  std::optional<gp_Pnt> point;
  bool closed = false;
};

// `supports` holds the shape of the support of each side, or null.
std::vector<MeshCurve> meshCurvesOf(std::span<const Solid::FillSide> sides, const std::vector<const TopoDS_Shape*>& supports, const char* what,
                                    bool closedAllowed) {
  std::vector<MeshCurve> curves;
  for (std::size_t k = 0; k < sides.size(); ++k) {
    const Solid::FillSide& side = sides[k];
    const std::string name = std::string(what) + " " + std::to_string(k + 1);
    if (side.curve == nullptr) {
      throw std::invalid_argument(name + " has no curve");
    }
    const auto chain = chainOf(side.curve->impl());
    if (!chain) {
      throw std::invalid_argument(name + " is not one chain of curves: it branches or is in several pieces");
    }
    if (chain->closed && !closedAllowed) {
      throw std::invalid_argument(name + " is closed: the cross curves of a mesh are open");
    }
    const bool bounding = k == 0 || k + 1 == sides.size();
    std::vector<bool> none;
    MeshCurve curve{boundsOf(side, bounding ? supports[k] : nullptr, {}, none), {}, wireOf(side.curve->impl(), *chain), std::nullopt, chain->closed};
    std::vector<TopoDS_Shape> edges;
    edges.reserve(curve.bounds.size());
    for (const Bound& bound : curve.bounds) {
      edges.push_back(bound.edge);
    }
    curve.shape = compoundOf(edges);
    curves.push_back(std::move(curve));
  }
  return curves;
}

// A closed wire run from its point nearest to `point`, the edge there split in two.
TopoDS_Wire startedAt(const TopoDS_Wire& wire, const gp_Pnt& point) {
  std::vector<TopoDS_Edge> edges;
  for (BRepTools_WireExplorer explorer(wire); explorer.More(); explorer.Next()) {
    edges.push_back(explorer.Current());
  }
  std::size_t nearest = 0;
  double at = 0.0;
  double best = std::numeric_limits<double>::max();
  for (std::size_t k = 0; k < edges.size(); ++k) {
    double first = 0.0;
    double last = 0.0;
    const Handle(Geom_Curve) curve = BRep_Tool::Curve(edges[k], first, last);
    if (curve.IsNull()) {
      continue;
    }
    const auto consider = [&](double t) {
      const double d = curve->Value(t).Distance(point);
      if (d < best) {
        best = d;
        nearest = k;
        at = t;
      }
    };
    consider(first);
    consider(last);
    const GeomAPI_ProjectPointOnCurve projection(point, curve, first, last);
    for (int n = 1; n <= projection.NbPoints(); ++n) {
      consider(projection.Parameter(n));
    }
  }
  const TopoDS_Edge& edge = edges[nearest];
  double first = 0.0;
  double last = 0.0;
  const Handle(Geom_Curve) curve = BRep_Tool::Curve(edge, first, last);
  const bool forward = edge.Orientation() != TopAbs_REVERSED;
  const double nearEnd = 1e-9 * std::max(1.0, last - first);
  std::vector<TopoDS_Edge> run;
  if (at - first < nearEnd || last - at < nearEnd) {
    // At a vertex: the edge that leaves it runs first.
    const std::size_t start = ((at - first < nearEnd) == forward) ? nearest : (nearest + 1) % edges.size();
    for (std::size_t k = 0; k < edges.size(); ++k) {
      run.push_back(edges[(start + k) % edges.size()]);
    }
  } else {
    TopoDS_Vertex from;
    TopoDS_Vertex to;
    TopExp::Vertices(edge, from, to);
    const TopoDS_Vertex middle = BRepBuilderAPI_MakeVertex(curve->Value(at)).Vertex();
    TopoDS_Edge head = BRepBuilderAPI_MakeEdge(curve, from, middle, first, at).Edge();
    TopoDS_Edge tail = BRepBuilderAPI_MakeEdge(curve, middle, to, at, last).Edge();
    if (!forward) {
      head.Reverse();
      tail.Reverse();
      std::swap(head, tail);
    }
    run.push_back(tail);
    for (std::size_t k = 1; k < edges.size(); ++k) {
      run.push_back(edges[(nearest + k) % edges.size()]);
    }
    run.push_back(head);
  }
  BRepBuilderAPI_MakeWire made;
  for (const TopoDS_Edge& piece : run) {
    made.Add(piece);
  }
  if (!made.IsDone()) {
    throw std::runtime_error("a closed primary cannot be run from its meeting with the first cross");
  }
  return made.Wire();
}

// Where each primary meets each cross, half-way between their nearest points,
// and the widest gap between the two at a meeting.
struct Meetings {
  std::vector<std::vector<gp_Pnt>> points;
  double gap = 0.0;
};

// Refused when a pair passes further apart than the tolerance, naming at most
// four, or meets more than once.
Meetings meetings(const std::vector<MeshCurve>& primaries, const std::vector<MeshCurve>& crosses, double tolerance) {
  Meetings found{std::vector<std::vector<gp_Pnt>>(primaries.size(), std::vector<gp_Pnt>(crosses.size())), 0.0};
  auto& met = found.points;
  std::vector<std::string> apart;
  std::size_t count = 0;
  for (std::size_t i = 0; i < primaries.size(); ++i) {
    for (std::size_t j = 0; j < crosses.size(); ++j) {
      const BRepExtrema_DistShapeShape distance(primaries[i].shape, crosses[j].shape);
      if (distance.IsDone() && distance.NbSolution() > 0 && distance.Value() <= tolerance) {
        const auto halfway = [&](int k) { return gp_Pnt((distance.PointOnShape1(k).XYZ() + distance.PointOnShape2(k).XYZ()) / 2.0); };
        met[i][j] = halfway(1);
        found.gap = std::max(found.gap, distance.Value());
        // A meeting at a vertex of a chain is found once on each edge of the vertex.
        for (int k = 2; k <= distance.NbSolution(); ++k) {
          if (halfway(k).Distance(met[i][j]) > tolerance) {
            throw std::runtime_error("primary " + std::to_string(i + 1) + " and cross " + std::to_string(j + 1) +
                                     " meet more than once: each curve of a mesh crosses each curve of the other set once");
          }
        }
        continue;
      }
      ++count;
      if (apart.size() < 4) {
        apart.push_back("primary " + std::to_string(i + 1) + " and cross " + std::to_string(j + 1) +
                        (distance.IsDone() ? " are " + lengthText(distance.Value()) + " apart" : " cannot be measured"));
      }
    }
  }
  if (count == 0) {
    return found;
  }
  std::string message = "the primary and cross curves do not all meet within the intersection tolerance of " + lengthText(tolerance) + ": ";
  for (std::size_t k = 0; k < apart.size(); ++k) {
    message += (k == 0 ? "" : ", ") + apart[k];
  }
  if (count > apart.size()) {
    message += ", and " + std::to_string(count - apart.size()) + " more pairs";
  }
  throw std::runtime_error(message);
}

// The parameter of the point of a curve nearest to a point.
double parameterNear(const BRepAdaptor_CompCurve& curve, const gp_Pnt& point) {
  constexpr int samples = 200;
  const double first = curve.FirstParameter();
  const double last = curve.LastParameter();
  double best = first;
  double nearest = std::numeric_limits<double>::max();
  for (int k = 0; k <= samples; ++k) {
    const double t = first + (last - first) * k / samples;
    const double d = curve.Value(t).SquareDistance(point);
    if (d < nearest) {
      nearest = d;
      best = t;
    }
  }
  const Extrema_LocateExtPC refine(point, curve, best, 1e-10);
  if (refine.IsDone() && refine.SquareDistance() < nearest) {
    best = refine.Point().Parameter();
  }
  return best;
}

// A set of curves of a mesh run along one common parameter: curve k meets
// curve n of the other set at `nodes[n]`, at its own parameter `at[k][n]`,
// and is run linearly in its own parameter between meetings.
struct Family {
  // Null for a point, which `points` holds.
  std::vector<Handle(BRepAdaptor_CompCurve)> curves;
  std::vector<gp_Pnt> points;
  std::vector<std::vector<double>> at;
  std::vector<double> nodes;
  // Along a spine: the parameters of curve k in each span at even steps of
  // the spine, which the curve is then run through instead of linearly.
  std::vector<std::vector<std::vector<double>>> runs;

  gp_Pnt value(std::size_t k, double u) const {
    if (curves[k].IsNull()) {
      return points[k];
    }
    std::size_t span = 0;
    while (span + 2 < nodes.size() && u > nodes[span + 1]) {
      ++span;
    }
    const double f = (u - nodes[span]) / (nodes[span + 1] - nodes[span]);
    if (!runs.empty()) {
      const std::vector<double>& steps = runs[k][span];
      const double x = std::clamp(f, 0.0, 1.0) * static_cast<double>(steps.size() - 1);
      const std::size_t n = std::min(static_cast<std::size_t>(x), steps.size() - 2);
      return curves[k]->Value(steps[n] + (x - static_cast<double>(n)) * (steps[n + 1] - steps[n]));
    }
    return curves[k]->Value(at[k][span] + f * (at[k][span + 1] - at[k][span]));
  }
};

// `met(k, n)` is where curve k of the set meets curve n of the other set. The
// nodes are the fractions of length at the meetings, averaged over the set.
template <typename Met>
Family familyOf(const std::vector<MeshCurve>& set, std::size_t others, Met&& met, const char* what, const char* other, bool wraps = false) {
  Family family;
  family.nodes.assign(others, 0.0);
  const auto curveCount = static_cast<double>(std::count_if(set.begin(), set.end(), [](const MeshCurve& curve) { return !curve.point; }));
  for (std::size_t k = 0; k < set.size(); ++k) {
    family.points.push_back(set[k].point.value_or(gp_Pnt()));
    if (set[k].point) {
      family.curves.emplace_back();
      family.at.emplace_back(others, 0.0);
      continue;
    }
    // Its parameter by length along the edges: by default each edge spans
    // one unit, and a circle split in a short and a long edge would run at
    // two speeds between its meetings, each closed primary at its own.
    family.curves.push_back(new BRepAdaptor_CompCurve(set[k].wire, Standard_True));
    const BRepAdaptor_CompCurve& curve = *family.curves.back();
    std::vector<double> at;
    for (std::size_t n = 0; n < others; ++n) {
      at.push_back(parameterNear(curve, met(k, n)));
    }
    if (set[k].closed) {
      // Run from its meeting with the first cross, which is then at an end;
      // the meetings inside tell the sense, a single one the sense it runs.
      const std::size_t inner = wraps ? others - 2 : others - 1;
      const double sense = inner >= 2 && at[inner] < at[1] ? -1.0 : 1.0;
      at.front() = sense > 0.0 ? curve.FirstParameter() : curve.LastParameter();
      if (wraps) {
        at.back() = sense > 0.0 ? curve.LastParameter() : curve.FirstParameter();
      }
    }
    const double sense = at.back() > at.front() ? 1.0 : -1.0;
    std::vector<double> lengths{0.0};
    for (std::size_t n = 1; n < others; ++n) {
      if (!((at[n] - at[n - 1]) * sense > 1e-9)) {
        throw std::runtime_error(std::string("the ") + other + " curves are not met in their order along " + what + " " + std::to_string(k + 1) +
                                 ": give them in the order they cross it");
      }
      lengths.push_back(lengths.back() + GCPnts_AbscissaPoint::Length(curve, std::min(at[n - 1], at[n]), std::max(at[n - 1], at[n]), lengthTolerance));
    }
    for (std::size_t n = 0; n < others; ++n) {
      family.nodes[n] += lengths[n] / lengths.back() / curveCount;
    }
    family.at.push_back(std::move(at));
  }
  return family;
}

// The weights of the natural cubic splines through 1 at one node and 0 at the
// others: they add up to 1 everywhere, and are linear for two nodes.
class Blend {
 public:
  // Periodic: the first and last nodes are one, which the weight of the
  // first stands for, the last weighing nothing.
  explicit Blend(std::vector<double> nodes, bool periodic = false)
      : nodes_(std::move(nodes)), second_(nodes_.size(), std::vector<double>(nodes_.size(), 0.0)), periodic_(periodic) {
    const std::size_t n = nodes_.size();
    if (n < 3) {
      return;
    }
    if (periodic_) {
      const std::size_t m = n - 1;
      for (std::size_t j = 0; j < m; ++j) {
        // The cyclic system of the second derivatives, solved whole: it is small.
        std::vector<std::vector<double>> a(m, std::vector<double>(m + 1, 0.0));
        for (std::size_t k = 0; k < m; ++k) {
          const double before = k == 0 ? nodes_[n - 1] - nodes_[n - 2] : nodes_[k] - nodes_[k - 1];
          const double after = nodes_[k + 1] - nodes_[k];
          a[k][(k + m - 1) % m] += before;
          a[k][k] += 2.0 * (before + after);
          a[k][(k + 1) % m] += after;
          a[k][m] = 6.0 * ((unit(j, (k + 1) % m) - unit(j, k)) / after - (unit(j, k) - unit(j, (k + m - 1) % m)) / before);
        }
        for (std::size_t c = 0; c < m; ++c) {
          std::size_t pivot = c;
          for (std::size_t r = c + 1; r < m; ++r) {
            if (std::abs(a[r][c]) > std::abs(a[pivot][c])) {
              pivot = r;
            }
          }
          std::swap(a[c], a[pivot]);
          for (std::size_t r = 0; r < m; ++r) {
            if (r != c) {
              const double factor = a[r][c] / a[c][c];
              for (std::size_t q = c; q <= m; ++q) {
                a[r][q] -= factor * a[c][q];
              }
            }
          }
        }
        for (std::size_t k = 0; k < n; ++k) {
          second_[j][k] = a[k % m][m] / a[k % m][k % m];
        }
      }
      return;
    }
    for (std::size_t j = 0; j < n; ++j) {
      // The second derivatives at the inner nodes, by elimination down the tridiagonal system.
      std::vector<double> diagonal(n, 0.0);
      std::vector<double> rhs(n, 0.0);
      std::vector<double> upper(n, 0.0);
      const auto y = [&](std::size_t k) { return k == j ? 1.0 : 0.0; };
      for (std::size_t k = 1; k + 1 < n; ++k) {
        const double h0 = nodes_[k] - nodes_[k - 1];
        const double h1 = nodes_[k + 1] - nodes_[k];
        diagonal[k] = 2.0 * (h0 + h1);
        upper[k] = h1;
        rhs[k] = 6.0 * ((y(k + 1) - y(k)) / h1 - (y(k) - y(k - 1)) / h0);
        if (k > 1) {
          const double m = h0 / diagonal[k - 1];
          diagonal[k] -= m * upper[k - 1];
          rhs[k] -= m * rhs[k - 1];
        }
      }
      std::vector<double>& second = second_[j];
      for (std::size_t k = n - 2; k >= 1; --k) {
        second[k] = (rhs[k] - upper[k] * second[k + 1]) / diagonal[k];
      }
    }
  }

  std::vector<double> weights(double x) const {
    const std::size_t n = nodes_.size();
    std::size_t k = 0;
    while (k + 2 < n && x > nodes_[k + 1]) {
      ++k;
    }
    const double h = nodes_[k + 1] - nodes_[k];
    const double a = nodes_[k + 1] - x;
    const double b = x - nodes_[k];
    std::vector<double> w(n, 0.0);
    for (std::size_t j = 0; j < n; ++j) {
      const double m0 = second_[j][k];
      const double m1 = second_[j][k + 1];
      const double y0 = unit(j, k);
      const double y1 = unit(j, k + 1);
      w[j] = m0 * a * a * a / (6.0 * h) + m1 * b * b * b / (6.0 * h) + (y0 / h - m0 * h / 6.0) * a + (y1 / h - m1 * h / 6.0) * b;
    }
    return w;
  }

 private:
  double unit(std::size_t j, std::size_t k) const {
    if (periodic_) {
      return j + 1 < nodes_.size() && k % (nodes_.size() - 1) == j ? 1.0 : 0.0;
    }
    return j == k ? 1.0 : 0.0;
  }

  std::vector<double> nodes_;
  std::vector<std::vector<double>> second_;
  bool periodic_ = false;
};

// The Gordon surface of the mesh at (u, v): the primaries blended across v
// and the crosses across u, less the surface their meetings span, which both
// would otherwise count.
gp_Pnt gordon(const Family& primary, const Family& cross, const Blend& acrossU, const Blend& acrossV, const std::vector<std::vector<gp_Pnt>>& met,
              double u, double v) {
  const auto wu = acrossU.weights(u);
  const auto wv = acrossV.weights(v);
  gp_XYZ point(0.0, 0.0, 0.0);
  for (std::size_t i = 0; i < wv.size(); ++i) {
    point += primary.value(i, u).XYZ() * wv[i];
  }
  for (std::size_t j = 0; j < wu.size(); ++j) {
    point += cross.value(j, v).XYZ() * wu[j];
  }
  for (std::size_t i = 0; i < wv.size(); ++i) {
    for (std::size_t j = 0; j < wu.size(); ++j) {
      point -= met[i][j].XYZ() * (wu[j] * wv[i]);
    }
  }
  return {point};
}

// How far along a spine a point stands: the length of the spine to the foot
// of the point square to it, found from the parameter `seed` it moves there.
// Refused when the point has no such foot, past the ends of the spine.
double stationOf(const BRepAdaptor_CompCurve& spine, const gp_Pnt& point, double& seed, double tolerance) {
  double t = std::isnan(seed) ? parameterNear(spine, point) : seed;
  const Extrema_LocateExtPC near(point, spine, t, 1e-10);
  if (near.IsDone()) {
    t = near.Point().Parameter();
  }
  gp_Pnt foot;
  gp_Vec tangent;
  spine.D1(t, foot, tangent);
  if (tangent.Magnitude() < 1e-12 || std::abs(gp_Vec(foot, point).Dot(tangent.Normalized())) > tolerance) {
    throw std::invalid_argument("the spine is not long enough to cross every cross curve between the first and last primaries");
  }
  seed = t;
  return GCPnts_AbscissaPoint::Length(spine, spine.FirstParameter(), t, lengthTolerance);
}

// Runs the crosses along a spine: between two primaries each cross passes
// through even steps of the spine, and the nodes are the fractions of the
// spine at the primaries, averaged over the crosses.
void alongSpine(Family& cross, const BRepAdaptor_CompCurve& spine, double tolerance) {
  const std::size_t primaries = cross.nodes.size();
  const std::size_t count = cross.curves.size();
  double seed = std::numeric_limits<double>::quiet_NaN();
  std::vector<std::vector<double>> stations(count, std::vector<double>(primaries));
  double start = 0.0;
  double end = 0.0;
  for (std::size_t k = 0; k < count; ++k) {
    for (std::size_t n = 0; n < primaries; ++n) {
      stations[k][n] = stationOf(spine, cross.curves[k]->Value(cross.at[k][n]), seed, tolerance);
    }
    start += stations[k].front() / static_cast<double>(count);
    end += stations[k].back() / static_cast<double>(count);
  }
  if (!(std::abs(end - start) > tolerance)) {
    throw std::invalid_argument("the spine does not run from the first primary to the last");
  }
  for (std::size_t n = 0; n < primaries; ++n) {
    cross.nodes[n] = 0.0;
    for (std::size_t k = 0; k < count; ++k) {
      cross.nodes[n] += (stations[k][n] - start) / (end - start) / static_cast<double>(count);
    }
    if (n > 0 && !(cross.nodes[n] > cross.nodes[n - 1] + 1e-9)) {
      throw std::invalid_argument("the primary curves are not met in their order along the spine");
    }
  }
  const double sense = end > start ? 1.0 : -1.0;
  constexpr int steps = 64;
  cross.runs.assign(count, {});
  for (std::size_t k = 0; k < count; ++k) {
    const BRepAdaptor_CompCurve& curve = *cross.curves[k];
    const auto stationAt = [&](double t) { return sense * stationOf(spine, curve.Value(t), seed, tolerance); };
    for (std::size_t n = 0; n + 1 < primaries; ++n) {
      const double a = cross.at[k][n];
      const double b = cross.at[k][n + 1];
      double previous = sense * stations[k][n];
      for (int m = 1; m <= steps; ++m) {
        const double here = stationAt(a + (b - a) * m / steps);
        if (!(here > previous)) {
          throw std::invalid_argument("cross " + std::to_string(k + 1) + " turns back along the spine: the spine must not run square to the cross curves");
        }
        previous = here;
      }
      std::vector<double> run{a};
      for (int m = 1; m < steps; ++m) {
        const double target = sense * (stations[k][n] + (stations[k][n + 1] - stations[k][n]) * m / steps);
        double low = run.back();
        double high = b;
        for (int halving = 0; halving < 52; ++halving) {
          const double middle = (low + high) / 2.0;
          (stationAt(middle) < target ? low : high) = middle;
        }
        run.push_back((low + high) / 2.0);
      }
      run.push_back(b);
      cross.runs[k].push_back(std::move(run));
    }
  }
}

// Cubics through each list of points at `params`, which share their knots.
std::vector<Handle(Geom_BSplineCurve)> cubicsThrough(const std::vector<std::vector<gp_Pnt>>& lists, const std::vector<double>& params) {
  const int count = static_cast<int>(params.size());
  const Handle(TColStd_HArray1OfReal) at = new TColStd_HArray1OfReal(1, count);
  for (int k = 1; k <= count; ++k) {
    at->SetValue(k, params[static_cast<std::size_t>(k) - 1]);
  }
  std::vector<Handle(Geom_BSplineCurve)> curves;
  for (const std::vector<gp_Pnt>& list : lists) {
    const Handle(TColgp_HArray1OfPnt) points = new TColgp_HArray1OfPnt(1, count);
    for (int k = 1; k <= count; ++k) {
      points->SetValue(k, list[static_cast<std::size_t>(k) - 1]);
    }
    GeomAPI_Interpolate interpolate(points, at, Standard_False, 1e-12);
    interpolate.Perform();
    if (!interpolate.IsDone()) {
      throw std::runtime_error("no surface fits the mesh of curves");
    }
    curves.push_back(interpolate.Curve());
  }
  return curves;
}

// The surface interpolating the rows of points held in `grid` at `us`
// across, where the last row repeats the first, and at `vs` along. The
// periodic cubic is solved here, its knots at `us`: the periodic
// interpolation of `GeomAPI_PointsToBSplineSurface` is a clamped cubic closed
// with an estimated tangent, on a surface that is not periodic.
Handle(Geom_BSplineSurface) periodicThrough(const std::vector<gp_Pnt>& grid, const std::vector<double>& us, const std::vector<double>& vs) {
  const std::size_t rows = us.size();
  const std::size_t columns = vs.size();
  const auto point = [&](std::size_t i, std::size_t j) { return grid[i * columns + j]; };
  std::vector<std::vector<gp_Pnt>> across;
  const int m = static_cast<int>(rows) - 1;
  // Held by handles, as in `fittedThrough`.
  const Handle(TColStd_HArray1OfReal) knots = new TColStd_HArray1OfReal(1, m + 1);
  const Handle(TColStd_HArray1OfInteger) mults = new TColStd_HArray1OfInteger(1, m + 1, 1);
  for (int k = 1; k <= m + 1; ++k) {
    knots->SetValue(k, us[static_cast<std::size_t>(k) - 1]);
  }
  TColgp_Array1OfPnt unit(1, m);
  unit.Init(gp_Pnt(0.0, 0.0, 0.0));
  const Handle(Geom_BSplineCurve) basis = new Geom_BSplineCurve(unit, knots->Array1(), mults->Array1(), 3, Standard_True);
  math_Matrix weights(1, m, 1, m, 0.0);
  for (int k = 1; k <= m; ++k) {
    basis->SetPole(k, gp_Pnt(1.0, 0.0, 0.0));
    for (int i = 1; i <= m; ++i) {
      weights(i, k) = basis->Value(knots->Value(i)).X();
    }
    basis->SetPole(k, gp_Pnt(0.0, 0.0, 0.0));
  }
  const math_Gauss solver(weights);
  if (!solver.IsDone()) {
    throw std::runtime_error("no surface fits the mesh of curves");
  }
  across.assign(static_cast<std::size_t>(m), std::vector<gp_Pnt>(columns));
  math_Vector rhs(1, m);
  math_Vector solved(1, m);
  for (std::size_t j = 0; j < columns; ++j) {
    for (int c = 1; c <= 3; ++c) {
      for (int i = 1; i <= m; ++i) {
        rhs(i) = point(static_cast<std::size_t>(i) - 1, j).Coord(c);
      }
      solver.Solve(rhs, solved);
      for (int i = 1; i <= m; ++i) {
        across[static_cast<std::size_t>(i) - 1][j].SetCoord(c, solved(i));
      }
    }
  }
  const auto along = cubicsThrough(across, vs);
  const Handle(Geom_BSplineCurve)& first = along.front();
  const Handle(TColgp_HArray2OfPnt) poles = new TColgp_HArray2OfPnt(1, static_cast<int>(across.size()), 1, first->NbPoles());
  for (int i = 1; i <= poles->ColLength(); ++i) {
    for (int p = 1; p <= first->NbPoles(); ++p) {
      poles->SetValue(i, p, along[static_cast<std::size_t>(i) - 1]->Pole(p));
    }
  }
  return new Geom_BSplineSurface(poles->Array2(), knots->Array1(), first->Knots(), mults->Array1(), first->Multiplicities(), 3, first->Degree(), Standard_True, Standard_False);
}

// The surface fitted through `rows` rows of points held in `grid`. Held by a
// handle: an array on the stack, owning its storage or viewing the grid, is
// read by the analyzer as used after free when it is destroyed.
Handle(Geom_BSplineSurface) fittedThrough(const std::vector<gp_Pnt>& grid, int rows, int columns) {
  const Handle(TColgp_HArray2OfPnt) array = new TColgp_HArray2OfPnt(1, rows, 1, columns);
  for (int i = 1; i <= rows; ++i) {
    for (int j = 1; j <= columns; ++j) {
      array->SetValue(i, j, grid[(static_cast<std::size_t>(i) - 1) * static_cast<std::size_t>(columns) + static_cast<std::size_t>(j) - 1]);
    }
  }
  GeomAPI_PointsToBSplineSurface fit;
  fit.Init(array->Array2(), 3, 8, GeomAbs_C2, 1e-6);
  if (!fit.IsDone()) {
    throw std::runtime_error("no surface fits the mesh of curves");
  }
  return fit.Surface();
}

// Parameters over the nodes, `perSpan` equal steps in each span, ends included.
std::vector<double> stepsOver(const std::vector<double>& nodes, int perSpan) {
  std::vector<double> steps{nodes.front()};
  for (std::size_t n = 1; n < nodes.size(); ++n) {
    for (int k = 1; k <= perSpan; ++k) {
      steps.push_back(nodes[n - 1] + (nodes[n] - nodes[n - 1]) * k / perSpan);
    }
  }
  return steps;
}

// How far the face strays from the curves of a family between their first
// and last meetings, at most, at points of equal length along each curve
// placed between the steps the surface was fitted through.
double strayFrom(const TopoDS_Face& face, const Family& family) {
  const int count = 13 * static_cast<int>(family.nodes.size() - 1);
  double most = 0.0;
  for (std::size_t k = 0; k < family.curves.size(); ++k) {
    if (family.curves[k].IsNull()) {
      continue;
    }
    const BRepAdaptor_CompCurve& curve = *family.curves[k];
    const double first = std::min(family.at[k].front(), family.at[k].back());
    const double length = GCPnts_AbscissaPoint::Length(curve, first, std::max(family.at[k].front(), family.at[k].back()), lengthTolerance);
    for (int n = 0; n < count; ++n) {
      const GCPnts_AbscissaPoint along(lengthTolerance, curve, length * (n + 0.5) / count, first);
      if (!along.IsDone()) {
        throw std::runtime_error("the surface through the mesh cannot be measured against its curves");
      }
      const BRepExtrema_DistShapeShape distance(BRepBuilderAPI_MakeVertex(curve.Value(along.Parameter())).Vertex(), face);
      if (!distance.IsDone()) {
        throw std::runtime_error("the surface through the mesh cannot be measured against its curves");
      }
      most = std::max(most, distance.Value());
    }
  }
  return most;
}

// Curve k of a family between its first and last meetings, as edges split
// where the curve is not smooth.
std::vector<TopoDS_Edge> trimmedOf(const Family& family, std::size_t k) {
  const Handle(BRepAdaptor_CompCurve)& curve = family.curves[k];
  const double first = std::min(family.at[k].front(), family.at[k].back());
  const double last = std::max(family.at[k].front(), family.at[k].back());
  TColStd_Array1OfReal breaks(1, curve->NbIntervals(GeomAbs_C1) + 1);
  curve->Intervals(breaks, GeomAbs_C1);
  std::vector<double> cuts{first};
  for (const double at : breaks) {
    if (at > first + 1e-9 && at < last - 1e-9) {
      cuts.push_back(at);
    }
  }
  cuts.push_back(last);
  std::vector<TopoDS_Edge> edges;
  for (std::size_t n = 1; n < cuts.size(); ++n) {
    const Approx_Curve3d approx(curve->Trim(cuts[n - 1], cuts[n], 1e-9), 1e-7, GeomAbs_C1, 32, 8);
    if (!approx.IsDone() || !approx.HasResult()) {
      throw std::runtime_error("an inner curve of the mesh cannot be trimmed to its meetings");
    }
    edges.push_back(BRepBuilderAPI_MakeEdge(approx.Curve()).Edge());
  }
  return edges;
}

}  // namespace

Solid Solid::throughCurveMesh(std::span<const FillSide> primaries, std::span<const FillSide> crosses, double tolerance, const std::string& prefix) {
  return throughCurveMesh(primaries, crosses, tolerance, prefix, MeshOptions{});
}

Solid Solid::throughCurveMesh(std::span<const FillSide> primaries, std::span<const FillSide> crosses, double tolerance, const std::string& prefix,
                              const MeshOptions& options) {
  const std::size_t points = (options.startPoint ? 1 : 0) + (options.endPoint ? 1 : 0);
  if (primaries.empty() || primaries.size() + points < 2) {
    throw std::invalid_argument("a curve mesh needs two primary curves at least");
  }
  if (crosses.size() < 2) {
    throw std::invalid_argument("a curve mesh needs two cross curves at least");
  }
  if (!(tolerance > 0.0)) {
    throw std::invalid_argument("the intersection tolerance must be greater than zero");
  }
  const auto pastG0 = [](std::span<const FillSide> sides) {
    return std::any_of(sides.begin(), sides.end(), [](const FillSide& side) { return side.continuity != Continuity::G0; });
  };
  if (points > 0 && (pastG0(primaries) || pastG0(crosses))) {
    throw std::invalid_argument("a point as a primary is G0 only: past G0 the mesh is bounded by four curves");
  }
  if (options.spine != nullptr && points > 0) {
    throw std::invalid_argument("a spine needs the first and last primaries flat and square to it, not points");
  }
  if (options.spine != nullptr && (pastG0(primaries) || pastG0(crosses))) {
    throw std::invalid_argument("a spine is taken at G0 only: past G0 the mesh is filled between its four bounding curves");
  }
  return guarded("throughCurveMesh", [&] {
    const auto supportsOf = [](std::span<const FillSide> sides) {
      std::vector<const TopoDS_Shape*> shapes;
      for (const FillSide& side : sides) {
        shapes.push_back(side.support != nullptr ? &side.support->impl_->shape : nullptr);
      }
      return shapes;
    };
    auto primary = meshCurvesOf(primaries, supportsOf(primaries), "primary", true);
    const bool anyClosed = std::any_of(primary.begin(), primary.end(), [](const MeshCurve& curve) { return curve.closed; });
    if (anyClosed && (pastG0(primaries) || pastG0(crosses))) {
      throw std::invalid_argument("closed primaries are taken at G0 only: past G0 the mesh is filled between its four bounding curves");
    }
    const auto pointCurve = [](const std::array<double, 3>& at) {
      MeshCurve curve;
      curve.point = toPnt(at);
      curve.shape = BRepBuilderAPI_MakeVertex(*curve.point).Vertex();
      return curve;
    };
    if (options.startPoint) {
      primary.insert(primary.begin(), pointCurve(*options.startPoint));
    }
    if (options.endPoint) {
      primary.push_back(pointCurve(*options.endPoint));
    }
    const auto cross = meshCurvesOf(crosses, supportsOf(crosses), "cross", false);
    const auto [met, gap] = meetings(primary, cross, tolerance);
    // The first cross given again as the last meets each primary where the
    // last does: the mesh closes round, through closed primaries.
    bool wraps = true;
    for (std::size_t i = 0; i < primary.size(); ++i) {
      wraps = wraps && (primary[i].point || met[i].front().Distance(met[i].back()) <= tolerance);
    }
    if (wraps) {
      for (std::size_t i = 0; i < primary.size(); ++i) {
        if (!primary[i].point && !primary[i].closed) {
          throw std::invalid_argument("the first and last cross meet primary " + std::to_string(i + 1) +
                                      " at one point: a mesh closes round through closed primaries only");
        }
      }
      if (cross.size() < 3) {
        throw std::invalid_argument("a mesh that closes round needs a cross curve besides the one given first and last");
      }
    }
    for (std::size_t i = 0; i < primary.size(); ++i) {
      if (primary[i].closed) {
        primary[i].wire = startedAt(primary[i].wire, met[i].front());
      }
    }
    const Family alongU = familyOf(primary, cross.size(), [&](std::size_t i, std::size_t j) { return met[i][j]; }, "primary", "cross", wraps);
    Family alongV = familyOf(cross, primary.size(), [&](std::size_t j, std::size_t i) { return met[i][j]; }, "cross", "primary");
    if (options.spine != nullptr) {
      const auto chain = chainOf(options.spine->impl());
      if (!chain) {
        throw std::invalid_argument("the spine is not one chain of curves: it branches or is in several pieces");
      }
      const BRepAdaptor_CompCurve spine(wireOf(options.spine->impl(), *chain));
      for (const std::size_t i : {std::size_t{0}, primary.size() - 1}) {
        // Flat and square to the spine: every point of the primary stands at one place along it.
        const BRepAdaptor_CompCurve& curve = *alongU.curves[i];
        double seed = std::numeric_limits<double>::quiet_NaN();
        double low = std::numeric_limits<double>::max();
        double high = std::numeric_limits<double>::lowest();
        for (int n = 0; n <= 32; ++n) {
          const double t = curve.FirstParameter() + (curve.LastParameter() - curve.FirstParameter()) * n / 32;
          const double station = stationOf(spine, curve.Value(t), seed, tolerance);
          low = std::min(low, station);
          high = std::max(high, station);
        }
        if (high - low > tolerance && i == 0) {
          throw std::invalid_argument("the first primary does not lie in a plane square to the spine");
        }
        if (high - low > tolerance) {
          throw std::invalid_argument("the last primary does not lie in a plane square to the spine");
        }
      }
      alongSpine(alongV, spine, tolerance);
    }
    const auto strayText = [](double stray, double limit, const char* what) {
      return "the surface through the mesh strays " + lengthText(stray) + " from its curves, more than " + what + lengthText(limit) +
             ": add curves where it bends, or raise the tolerance";
    };
    const auto strayOf = [&](const TopoDS_Face& face) { return std::max(strayFrom(face, alongU), strayFrom(face, alongV)); };
    std::vector<Bound> bounds;
    for (const MeshCurve* side : std::array<const MeshCurve*, 4>{&primary.front(), &cross.back(), &primary.back(), &cross.front()}) {
      bounds.insert(bounds.end(), side->bounds.begin(), side->bounds.end());
    }
    TopoDS_Face face;
    if (std::any_of(bounds.begin(), bounds.end(), [](const Bound& bound) { return !bound.face.IsNull(); })) {
      // Past G0 the plate fills the loop of the bounding curves through the
      // inner ones. Not loaded with the Gordon surface as its initial surface:
      // given one, the plate kept to it and did not bend to leave the faces.
      requireOneLoop(bounds, "the first and last primary and cross curves do not close a loop: past G0 they bound the mesh, and must meet end to end");
      std::vector<TopoDS_Edge> inner;
      for (const Family* family : std::array<const Family*, 2>{&alongU, &alongV}) {
        for (std::size_t k = 1; k + 1 < family->curves.size(); ++k) {
          const auto edges = trimmedOf(*family, k);
          inner.insert(inner.end(), edges.begin(), edges.end());
        }
      }
      face = fillOf(bounds, {}, inner);
      const double stray = strayOf(face);
      if (stray > tolerance) {
        throw std::runtime_error(strayText(stray, tolerance, "the intersection tolerance of "));
      }
    } else {
      const Blend acrossU(alongU.nodes, wraps);
      const Blend acrossV(alongV.nodes);
      // The surface the meetings span, taken on the curves emphasized: the
      // other set is then bent at each meeting to pass through them.
      auto spanned = met;
      for (std::size_t i = 0; i < primary.size(); ++i) {
        for (std::size_t j = 0; j < cross.size(); ++j) {
          if (options.emphasis == MeshOptions::Emphasis::Primary) {
            spanned[i][j] = alongV.value(j, alongV.nodes[i]);
          } else if (options.emphasis == MeshOptions::Emphasis::Cross) {
            spanned[i][j] = alongU.value(i, alongU.nodes[j]);
          }
        }
      }
      // Fitted through steps of each span, doubled until the surface follows
      // the curves within a tenth of the tolerance beyond the widest gap at a
      // meeting, which a surface passing half-way between two curves cannot
      // close; past 128 steps along a side the fit is no longer refined, and
      // the mesh is refused.
      const double target = 0.1 * tolerance + gap;
      const auto stepsFor = [](std::size_t curves, int doubling) {
        const int spans = static_cast<int>(curves) - 1;
        return std::min(std::max(8, 24 / spans) * doubling, std::max(1, 128 / spans));
      };
      double stray = 0.0;
      int lastU = 0;
      int lastV = 0;
      for (int doubling = 1;; doubling *= 2) {
        const int perU = stepsFor(cross.size(), doubling);
        const int perV = stepsFor(primary.size(), doubling);
        if (perU == lastU && perV == lastV) {
          throw std::runtime_error(strayText(stray, target, "the gap at its meetings and a tenth of the intersection tolerance, "));
        }
        lastU = perU;
        lastV = perV;
        const auto us = stepsOver(alongU.nodes, perU);
        const auto vs = stepsOver(alongV.nodes, perV);
        std::vector<gp_Pnt> grid;
        grid.reserve(us.size() * vs.size());
        for (const double u : us) {
          for (const double v : vs) {
            grid.push_back(gordon(alongU, alongV, acrossU, acrossV, spanned, u, v));
          }
        }
        const auto faceOf = [](const Handle(Geom_BSplineSurface)& surface) {
          BRepBuilderAPI_MakeFace made(surface, 1e-6);
          if (!made.IsDone()) {
            throw std::runtime_error("the surface through the mesh gives no face");
          }
          return made.Face();
        };
        face = faceOf(wraps ? periodicThrough(grid, us, vs) : fittedThrough(grid, static_cast<int>(us.size()), static_cast<int>(vs.size())));
        stray = strayOf(face);
        if (stray <= target) {
          break;
        }
      }
    }
    auto impl = std::make_unique<Impl>();
    std::vector<std::pair<TopoDS_Face, std::string>> faces{{face, prefix + ":face"}};
    // Closed round, the ends are points or closed curves, each capped when flat.
    bool closes = wraps && !options.sheet;
    for (TopExp_Explorer explorer(face, TopAbs_EDGE); closes && explorer.More(); explorer.Next()) {
      const TopoDS_Edge& edge = TopoDS::Edge(explorer.Current());
      if (BRep_Tool::Degenerated(edge) || BRep_Tool::IsClosed(edge, face)) {
        continue;
      }
      BRepBuilderAPI_MakeFace cap(BRepBuilderAPI_MakeWire(edge).Wire(), Standard_True);
      closes = cap.IsDone();
      if (closes) {
        const BRepAdaptor_Curve end(edge);
        const TopoDS_Vertex middle = BRepBuilderAPI_MakeVertex(end.Value((end.FirstParameter() + end.LastParameter()) / 2.0)).Vertex();
        const bool start = BRepExtrema_DistShapeShape(middle, primary.front().shape).Value() < BRepExtrema_DistShapeShape(middle, primary.back().shape).Value();
        faces.emplace_back(cap.Face(), prefix + (start ? ":start" : ":end"));
      }
    }
    if (!closes) {
      impl->shape = sheetOf(face, "the curve mesh");
      impl->faceNames = {prefix + ":face"};
      return Solid(std::move(impl));
    }
    BRepBuilderAPI_Sewing sewing(1e-6);
    for (const auto& [piece, name] : faces) {
      sewing.Add(piece);
    }
    sewing.Perform();
    const TopoDS_Shape sewed = sewing.SewedShape();
    if (sewed.IsNull() || countSubshapes(sewed, TopAbs_SHELL) != 1 || countSubshapes(sewed, TopAbs_FACE) != static_cast<int>(faces.size())) {
      throw std::runtime_error("the curve mesh and its ends do not close a solid");
    }
    FaceNaming naming;
    for (const auto& [piece, name] : faces) {
      naming.bind({sewing.IsModifiedSubShape(piece) ? sewing.ModifiedSubShape(piece) : TopoDS_Shape(piece)}, name);
    }
    impl->shape = outwardSolid(TopExp_Explorer(sewed, TopAbs_SHELL).Current());
    if (!BRepCheck_Analyzer(impl->shape).IsValid()) {
      throw std::runtime_error("the curve mesh and its ends give an invalid solid");
    }
    impl->faceNames = naming.inOrder(impl->shape, prefix + ":");
    return Solid(std::move(impl));
  });
}

Solid Solid::openingsPatched(std::span<const std::uint32_t> edgeIds, Continuity continuity, const std::string& prefix) const {
  if (!sheet()) {
    throw std::invalid_argument("only the openings of a sheet are patched: the body is a solid");
  }
  return guarded("patchOpenings", [&] {
    const auto names = nameEdges(impl_->shape, impl_->faceNames).qualified;
    TopTools_IndexedMapOfShape allEdges;
    TopExp::MapShapes(impl_->shape, TopAbs_EDGE, allEdges);
    TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
    TopExp::MapShapesAndAncestors(impl_->shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
    TopTools_IndexedMapOfShape onOuterWires;
    for (TopExp_Explorer explorer(impl_->shape, TopAbs_FACE); explorer.More(); explorer.Next()) {
      const TopoDS_Wire outer = BRepTools::OuterWire(TopoDS::Face(explorer.Current()));
      if (!outer.IsNull()) {
        TopExp::MapShapes(outer, TopAbs_EDGE, onOuterWires);
      }
    }
    Handle(TopTools_HSequenceOfShape) open = new TopTools_HSequenceOfShape();
    for (int k = 1; k <= edgeFaces.Extent(); ++k) {
      const TopoDS_Edge& edge = TopoDS::Edge(edgeFaces.FindKey(k));
      if (!BRep_Tool::Degenerated(edge) && edgeFaces(k).Extent() == 1 && !BRep_Tool::IsClosed(edge, TopoDS::Face(edgeFaces(k).First()))) {
        open->Append(edge);
      }
    }
    if (open->IsEmpty()) {
      throw std::runtime_error("the sheet has no opening");
    }
    for (const std::uint32_t id : edgeIds) {
      const TopoDS_Shape edge = edgeById(impl_->shape, id);
      if (!edgeFaces.Contains(edge) || edgeFaces.FindFromKey(edge).Extent() != 1) {
        throw std::invalid_argument("the edge " + names[id - 1] + " is not on an opening of the sheet");
      }
    }
    Handle(TopTools_HSequenceOfShape) loops;
    ShapeAnalysis_FreeBounds::ConnectEdgesToWires(open, 1e-7, Standard_True, loops);
    std::vector<Opening> openings;
    for (int k = 1; k <= loops->Length(); ++k) {
      Opening opening;
      opening.wire = loops->Value(k);
      std::string lowest;
      for (TopExp_Explorer explorer(opening.wire, TopAbs_EDGE); explorer.More(); explorer.Next()) {
        const TopoDS_Edge& edge = TopoDS::Edge(explorer.Current());
        const int id = allEdges.FindIndex(edge);
        if (id <= 0) {
          throw std::runtime_error("an edge of an opening is not an edge of the sheet");
        }
        opening.ids.push_back(static_cast<std::uint32_t>(id));
        opening.inner = opening.inner || !onOuterWires.Contains(edge);
        opening.length += lengthOf(BRepAdaptor_Curve(edge));
        const std::string name = unranked(names[static_cast<std::size_t>(id) - 1]);
        lowest = lowest.empty() || naturalLess(name, lowest) ? name : lowest;
        opening.bounds.push_back({edge, continuity == Continuity::G0 ? TopoDS_Face() : TopoDS::Face(edgeFaces.FindFromKey(edge).First()), orderOf(continuity)});
      }
      requireOneLoop(opening.bounds, "the free edges of the sheet around an opening do not close into one loop");
      opening.name = lowest;
      openings.push_back(std::move(opening));
    }
    // Patches whose holes bear the same name are told apart by size, the
    // longest first, then by position; the first keeps the bare name, so a
    // smaller hole added beside it leaves its name alone.
    const auto rounded = [](double value) { return std::round(value * 1e6) / 1e6; };
    const auto before = [&](const Opening* a, const Opening* b) {
      if (a->name != b->name) {
        return naturalLess(a->name, b->name);
      }
      if (rounded(a->length) != rounded(b->length)) {
        return rounded(a->length) > rounded(b->length);
      }
      auto ca = centroid(a->wire);
      auto cb = centroid(b->wire);
      for (std::size_t c = 0; c < 3; ++c) {
        ca[c] = rounded(ca[c]);
        cb[c] = rounded(cb[c]);
      }
      return ca < cb;
    };
    const auto patched = [&](std::vector<const Opening*> chosen) {
      std::stable_sort(chosen.begin(), chosen.end(), before);
      std::map<std::string, int> seen;
      std::vector<Solid> fills;
      for (const Opening* opening : chosen) {
        const int rank = ++seen[opening->name];
        auto impl = std::make_unique<Impl>();
        impl->shape = sheetOf(fillOf(opening->bounds, {}), "the fill of an opening");
        impl->faceNames = {prefix + ":hole:" + opening->name + (rank > 1 ? "#" + std::to_string(rank) : "")};
        fills.push_back(Solid(std::move(impl)));
      }
      std::vector<const Solid*> tools;
      tools.reserve(fills.size());
      for (const Solid& fill : fills) {
        tools.push_back(&fill);
      }
      SewOptions sewing;
      sewing.tolerance = loopTolerance;
      return sewn(tools, sewing);
    };
    const auto real = [](const Solid& made) { return made.sheet() || !hollow(made.impl_->shape); };

    if (!edgeIds.empty()) {
      std::vector<const Opening*> chosen;
      for (const Opening& opening : openings) {
        if (std::any_of(opening.ids.begin(), opening.ids.end(), [&](std::uint32_t id) { return std::find(edgeIds.begin(), edgeIds.end(), id) != edgeIds.end(); })) {
          chosen.push_back(&opening);
        }
      }
      TopTools_IndexedMapOfShape faces;
      TopExp::MapShapes(impl_->shape, TopAbs_FACE, faces);
      if (faces.Extent() == 1 && std::any_of(chosen.begin(), chosen.end(), [](const Opening* opening) { return !opening->inner; })) {
        throw std::runtime_error("the outer edge of a sheet of one face is not an opening");
      }
      Solid made = patched(chosen);
      if (!real(made)) {
        throw std::runtime_error("patching that opening closes the sheet on itself with no volume: the outer edge of a sheet is not an opening");
      }
      return made;
    }
    // All of them: the outer edge of the sheet is an opening only when filling
    // every loop closes it into a solid of some volume, as the rims of an open
    // box do. Otherwise the openings are the holes inside faces and every loop
    // on outer wires but the longest, which bounds the sheet.
    std::vector<const Opening*> every;
    every.reserve(openings.size());
    for (const Opening& opening : openings) {
      every.push_back(&opening);
    }
    std::string failure;
    try {
      Solid made = patched(every);
      if (!made.sheet() && !hollow(made.impl_->shape)) {
        return made;
      }
      failure = "patching every loop of free edges closes the sheet on itself with no volume";
    } catch (const kernel::GeometryFault&) {
      throw;
    } catch (const std::exception& error) {
      failure = error.what();
    } catch (const Standard_Failure& error) {
      failure = error.GetMessageString();
    }
    const Opening* outer = nullptr;
    for (const Opening& opening : openings) {
      if (!opening.inner && (outer == nullptr || opening.length > outer->length)) {
        outer = &opening;
      }
    }
    std::vector<const Opening*> holes;
    for (const Opening& opening : openings) {
      if (&opening != outer) {
        holes.push_back(&opening);
      }
    }
    if (holes.empty()) {
      throw std::runtime_error("the sheet has no hole inside its outer edge, and " + failure);
    }
    return patched(holes);
  });
}

std::function<double(double)> Solid::lawOfCurve(std::span<const FillSide> curve, const FillSide& baseLine, bool reverse) {
  if (baseLine.curve == nullptr || baseLine.curve->impl().edges.size() != 1) {
    throw std::invalid_argument("the base line of a law curve is one straight line");
  }
  const BRepAdaptor_Curve line(baseLine.curve->impl().edges.front());
  if (line.GetType() != GeomAbs_Line) {
    throw std::invalid_argument("the base line of a law curve is one straight line");
  }
  gp_Pnt from = line.Value(line.FirstParameter());
  gp_Pnt to = line.Value(line.LastParameter());
  if (reverse) {
    std::swap(from, to);
  }
  const double span = from.Distance(to);
  if (span < loopTolerance) {
    throw std::invalid_argument("the base line of a law curve has no length");
  }
  const gp_Vec along = gp_Vec(from, to) / span;
  struct Piece {
    TopoDS_Edge edge;
    double first;
    double last;
    double xFirst;
    double xLast;
  };
  const auto fractionOf = [&](const gp_Pnt& point) { return gp_Vec(from, point).Dot(along) / span; };
  std::vector<Piece> pieces;
  gp_Vec side;
  double farthest = -1.0;
  for (const FillSide& one : curve) {
    if (one.curve == nullptr) {
      throw std::invalid_argument("select the law curve");
    }
    for (const TopoDS_Edge& edge : one.curve->impl().edges) {
      if (BRep_Tool::Degenerated(edge)) {
        continue;
      }
      const BRepAdaptor_Curve adaptor(edge);
      const double first = adaptor.FirstParameter();
      const double last = adaptor.LastParameter();
      constexpr int samples = 200;
      double previous = 0.0;
      double sign = 0.0;
      for (int k = 0; k <= samples; ++k) {
        const gp_Pnt point = adaptor.Value(first + (last - first) * k / samples);
        const double x = fractionOf(point);
        if (k > 0) {
          const double step = x - previous;
          if (sign == 0.0 && std::abs(step) > 1e-12) {
            sign = step > 0.0 ? 1.0 : -1.0;
          } else if (step * sign < -1e-9) {
            throw std::invalid_argument("the law curve turns back along its base line: it gives more than one value at a point");
          }
        }
        previous = x;
        const gp_Vec off(from, point);
        const gp_Vec square = off - along * off.Dot(along);
        if (square.Magnitude() > farthest) {
          farthest = square.Magnitude();
          side = square;
        }
      }
      pieces.push_back({edge, first, last, fractionOf(adaptor.Value(first)), fractionOf(adaptor.Value(last))});
    }
  }
  if (pieces.empty()) {
    throw std::invalid_argument("select the law curve");
  }
  std::sort(pieces.begin(), pieces.end(), [](const Piece& a, const Piece& b) { return std::min(a.xFirst, a.xLast) < std::min(b.xFirst, b.xLast); });
  const double reach = loopTolerance / span;
  double covered = std::min(pieces.front().xFirst, pieces.front().xLast);
  if (covered > reach) {
    throw std::invalid_argument("the law curve does not run the whole length of its base line");
  }
  for (const Piece& piece : pieces) {
    if (std::abs(std::min(piece.xFirst, piece.xLast) - covered) > reach) {
      throw std::invalid_argument("the law curve does not run the whole length of its base line once");
    }
    covered = std::max(piece.xFirst, piece.xLast);
  }
  if (covered < 1.0 - reach) {
    throw std::invalid_argument("the law curve does not run the whole length of its base line");
  }
  if (side.Magnitude() > 1e-12) {
    side.Normalize();
  }
  return [pieces, from, along, span, side](double s) {
    const Piece* chosen = &pieces.back();
    for (const Piece& piece : pieces) {
      if (s <= std::max(piece.xFirst, piece.xLast)) {
        chosen = &piece;
        break;
      }
    }
    const BRepAdaptor_Curve adaptor(chosen->edge);
    double low = chosen->first;
    double high = chosen->last;
    const bool rising = chosen->xLast > chosen->xFirst;
    gp_Pnt point;
    for (int k = 0; k < 60; ++k) {
      const double middle = (low + high) / 2.0;
      point = adaptor.Value(middle);
      const double x = gp_Vec(from, point).Dot(along) / span;
      ((x < s) == rising ? low : high) = middle;
    }
    const gp_Vec off(from, point);
    const gp_Vec square = off - along * off.Dot(along);
    return square.Magnitude() * (square.Dot(side) < 0.0 ? -1.0 : 1.0);
  };
}

Solid Solid::lawExtension(std::span<const FillSide> base, const LawExtensionOptions& options, const std::string& prefix) {
  if (!options.length || !options.angle) {
    throw std::invalid_argument("an extension has a law of length and a law of angle");
  }
  const gp_Vec vector(options.vector[0], options.vector[1], options.vector[2]);
  if (options.alongVector && vector.Magnitude() < 1e-12) {
    throw std::invalid_argument("the reference vector of an extension has no length");
  }
  return guarded("lawExtension", [&] {
    std::vector<TopoDS_Face> picked;
    if (options.faces.owner != nullptr) {
      for (const std::uint32_t id : options.faces.faces) {
        picked.push_back(faceById(options.faces.owner->impl_->shape, id));
      }
    }
    std::vector<bool> used(picked.size(), false);
    std::vector<Bound> loose;
    for (const FillSide& side : base) {
      const auto some = boundsOf(side, side.support != nullptr ? &side.support->impl_->shape : nullptr, picked, used);
      loose.insert(loose.end(), some.begin(), some.end());
    }
    if (loose.empty()) {
      throw std::invalid_argument("select the base curve of the extension");
    }
    if (std::find(used.begin(), used.end(), false) != used.end()) {
      throw std::invalid_argument("a face picked for the extension holds none of its base curve");
    }
    // Put in the order of the chain, from an end of it when it is open.
    const auto ends = [](const Bound& bound) {
      const BRepAdaptor_Curve curve(bound.edge);
      return std::pair{curve.Value(curve.FirstParameter()), curve.Value(curve.LastParameter())};
    };
    const auto touches = [&](const Bound& bound, const gp_Pnt& point) {
      const auto [first, last] = ends(bound);
      return first.Distance(point) < loopTolerance || last.Distance(point) < loopTolerance;
    };
    std::size_t start = 0;
    gp_Pnt tip = ends(loose.front()).second;
    for (std::size_t k = 0; k < loose.size(); ++k) {
      const auto [first, last] = ends(loose[k]);
      const auto shared = [&](const gp_Pnt& point) {
        return std::any_of(loose.begin(), loose.end(), [&](const Bound& other) { return &other != &loose[k] && touches(other, point); });
      };
      if (!shared(first) || !shared(last)) {
        start = k;
        tip = shared(first) ? first : last;
        break;
      }
    }
    std::vector<Bound> bounds{loose[start]};
    std::vector<bool> chained(loose.size(), false);
    chained[start] = true;
    while (bounds.size() < loose.size()) {
      const std::size_t before = bounds.size();
      for (std::size_t k = 0; k < loose.size() && bounds.size() == before; ++k) {
        if (!chained[k] && touches(loose[k], tip)) {
          chained[k] = true;
          bounds.push_back(loose[k]);
          const auto [first, last] = ends(loose[k]);
          tip = first.Distance(tip) < last.Distance(tip) ? last : first;
        }
      }
      if (bounds.size() == before) {
        throw std::invalid_argument("the base curve is not one chain of curves and edges");
      }
    }
    if (!options.alongVector && std::any_of(bounds.begin(), bounds.end(), [](const Bound& bound) { return bound.face.IsNull(); })) {
      throw std::invalid_argument("a curve has no face to extend from: take the edge of a sheet, or a vector");
    }
    // Each edge in the order of the chain, with whether it runs against it.
    std::vector<bool> against(bounds.size(), false);
    std::vector<double> lengths;
    for (std::size_t k = 0; k < bounds.size(); ++k) {
      const BRepAdaptor_Curve curve(bounds[k].edge);
      lengths.push_back(lengthOf(curve));
      const gp_Pnt first = curve.Value(curve.FirstParameter());
      const gp_Pnt last = curve.Value(curve.LastParameter());
      if (k + 1 < bounds.size()) {
        const BRepAdaptor_Curve next(bounds[k + 1].edge);
        const double toNext = std::min(last.Distance(next.Value(next.FirstParameter())), last.Distance(next.Value(next.LastParameter())));
        const double fromFirst = std::min(first.Distance(next.Value(next.FirstParameter())), first.Distance(next.Value(next.LastParameter())));
        against[k] = fromFirst < toNext;
      } else if (k > 0) {
        const BRepAdaptor_Curve previous(bounds[k - 1].edge);
        const gp_Pnt end = previous.Value(against[k - 1] ? previous.FirstParameter() : previous.LastParameter());
        against[k] = last.Distance(end) < first.Distance(end);
      }
    }
    const double total = std::accumulate(lengths.begin(), lengths.end(), 0.0);
    std::vector<std::pair<TopoDS_Shape, std::string>> made;
    double before = 0.0;
    for (std::size_t k = 0; k < bounds.size(); ++k) {
      const Bound& bound = bounds[k];
      const BRepAdaptor_Curve curve(bound.edge);
      bool own = false;
      for (TopExp_Explorer walk(bound.face, TopAbs_EDGE); !bound.face.IsNull() && walk.More() && !own; walk.Next()) {
        own = walk.Current().IsSame(bound.edge);
      }
      const Handle(Geom_Surface) support = !bound.face.IsNull() && !own ? BRep_Tool::Surface(bound.face) : Handle(Geom_Surface)();
      Handle(Geom_BSplineSurface) surface;
      for (int across = 33;; across = 2 * across - 1) {
        const auto at = byLength(curve, 2 * across - 1);
        TColgp_Array2OfPnt grid(1, across, 1, 2);
        for (int i = 1; i <= across; ++i) {
          const double t = at[2 * static_cast<std::size_t>(i - 1)];
          const double run = lengths[k] * (i - 1) / (across - 1);
          const double s = (before + (against[k] ? lengths[k] - run : run)) / total;
          const double length = options.length(s);
          const double angle = options.angle(s) * std::numbers::pi / 180.0;
          const double other = options.otherLength ? options.otherLength(s) : options.symmetric ? length : 0.0;
          if (!(length > 0.0) || (options.otherLength && !(other > 0.0))) {
            throw std::invalid_argument("the length of an extension must be strictly positive: its law gives " + std::to_string(length > 0.0 ? other : length) + " at " +
                                        std::to_string(std::lround(s * 100.0)) + "% of the base curve");
          }
          if (!std::isfinite(angle)) {
            throw std::invalid_argument("the angle law of the extension gives no number");
          }
          gp_Pnt point;
          gp_Vec tangent;
          curve.D1(t, point, tangent);
          if (tangent.Magnitude() < 1e-12) {
            throw std::runtime_error("the base curve has no tangent at a point");
          }
          tangent.Normalize();
          if (against[k]) {
            tangent.Reverse();
          }
          gp_Vec zero;
          gp_Vec quarter;
          if (options.alongVector) {
            zero = vector - tangent * vector.Dot(tangent);
            if (zero.Magnitude() < 1e-9 * vector.Magnitude()) {
              throw std::runtime_error("the reference vector runs along the base curve: the extension has no direction there");
            }
            zero.Normalize();
            quarter = tangent.Crossed(zero);
          } else if (own) {
            const Leaving off = leaving(bound.face, bound.edge, t);
            zero = off.away;
            quarter = off.normal;
          } else {
            GeomAPI_ProjectPointOnSurf onto(point, support);
            if (onto.NbPoints() == 0) {
              throw std::runtime_error("the base curve leaves the face picked for it");
            }
            double u = 0.0;
            double v = 0.0;
            onto.LowerDistanceParameters(u, v);
            gp_Pnt on;
            gp_Vec du;
            gp_Vec dv;
            support->D1(u, v, on, du, dv);
            quarter = du.Crossed(dv);
            if (quarter.Magnitude() < 1e-12) {
              throw std::runtime_error("the face picked for the extension has no normal under the base curve");
            }
            quarter.Normalize();
            if (bound.face.Orientation() == TopAbs_REVERSED) {
              quarter.Reverse();
            }
            zero = tangent.Crossed(quarter);
            zero.Normalize();
          }
          const gp_Vec direction = zero * std::cos(angle) + quarter * std::sin(angle);
          grid(i, 1) = other > 0.0 ? point.Translated(direction * -other) : point;
          grid(i, 2) = point.Translated(direction * length);
        }
        surface = rowsInterpolated(grid);
        double u1 = 0.0;
        double u2 = 0.0;
        double v1 = 0.0;
        double v2 = 0.0;
        surface->Bounds(u1, u2, v1, v2);
        double stray = 0.0;
        if (options.otherLength) {
          // The curve parts each ruling where the two laws share it, on no one line of parameters.
          for (const double t : at) {
            const gp_Pnt point = curve.Value(t);
            GeomAPI_ProjectPointOnSurf onto(point, surface);
            stray = std::max(stray, onto.NbPoints() > 0 ? onto.LowerDistance() : std::numeric_limits<double>::infinity());
          }
        } else {
          stray = strayOf(curve, at, surface->VIso(options.symmetric ? (v1 + v2) / 2.0 : v1));
        }
        if (stray <= bridgeTolerance) {
          break;
        }
        if (across > 600) {
          throw std::runtime_error("the extension strays " + std::to_string(stray) + " mm from its base curve, more than 0.00001 mm");
        }
      }
      BRepBuilderAPI_MakeFace face(surface, 1e-6);
      if (!face.IsDone()) {
        throw std::runtime_error("the extension gives no face");
      }
      made.emplace_back(face.Face(), bounds.size() == 1 ? prefix + ":face" : prefix + ":face:" + std::to_string(k + 1));
      before += lengths[k];
    }
    auto impl = std::make_unique<Impl>();
    if (made.size() == 1) {
      impl->shape = sheetOf(TopoDS::Face(made.front().first), "the extension");
      impl->faceNames = {made.front().second};
      return Solid(std::move(impl));
    }
    BRepBuilderAPI_Sewing sewing(bridgeTolerance);
    for (const auto& [face, name] : made) {
      sewing.Add(face);
    }
    sewing.Perform();
    const TopoDS_Shape sewed = sewing.SewedShape();
    if (sewed.IsNull() || countSubshapes(sewed, TopAbs_SHELL) != 1 || countSubshapes(sewed, TopAbs_FACE) != static_cast<int>(made.size())) {
      throw std::runtime_error("the extensions of the edges part at a corner of the base curve: they do not make one sheet");
    }
    FaceNaming naming;
    for (const auto& [face, name] : made) {
      naming.bind({sewing.IsModifiedSubShape(face) ? sewing.ModifiedSubShape(face) : face}, name);
    }
    impl->shape = compoundOf({TopExp_Explorer(sewed, TopAbs_SHELL).Current()});
    if (!BRepCheck_Analyzer(impl->shape).IsValid()) {
      throw std::runtime_error("the extension gives an invalid sheet");
    }
    impl->faceNames = naming.inOrder(impl->shape, prefix + ":");
    return Solid(std::move(impl));
  });
}

}  // namespace kernel
