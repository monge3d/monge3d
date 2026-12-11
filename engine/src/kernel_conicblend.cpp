// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "kernel_internal.hpp"

#include <BRepLib.hxx>
#include <BRepTools.hxx>
#include <BRepTools_ReShape.hxx>
#include <ElSLib.hxx>
#include <GeomAdaptor_Surface.hxx>
#include <Geom_BSplineCurve.hxx>
#include <Geom_SurfaceOfRevolution.hxx>
#include <Precision.hxx>
#include <TColStd_Array1OfInteger.hxx>
#include <TColStd_Array1OfReal.hxx>
#include <TColStd_Array2OfReal.hxx>
#include <TColgp_Array1OfPnt.hxx>
#include <TColgp_Array2OfPnt.hxx>
#include <TopoDS_Iterator.hxx>
#include <TopoDS_Wire.hxx>
#include <Geom_OffsetSurface.hxx>
#include <Geom_RectangularTrimmedSurface.hxx>
#include <gp_Mat.hxx>
#include <gp_Trsf.hxx>
#include <math.hxx>
#include <math_Vector.hxx>

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <numbers>
#include <vector>

namespace kernel::detail {

namespace {

constexpr double kParameter = 1e-7;

// A rational quadratic arc from `start` to `end`, tangent there to the lines through `corner`.
Handle(Geom_BSplineCurve) conicArc(const gp_Pnt& start, const gp_Pnt& corner, const gp_Pnt& end, double rho) {
  TColgp_Array1OfPnt poles(1, 3);
  poles(1) = start;
  poles(2) = corner;
  poles(3) = end;
  TColStd_Array1OfReal weights(1, 3);
  weights(1) = 1.0;
  weights(2) = rho / (1.0 - rho);
  weights(3) = 1.0;
  TColStd_Array1OfReal knots(1, 2);
  knots(1) = 0.0;
  knots(2) = 1.0;
  TColStd_Array1OfInteger mults(1, 2);
  mults(1) = 3;
  mults(2) = 3;
  Handle(Geom_BSplineCurve) arc = new Geom_BSplineCurve(poles, weights, knots, mults, 2);
  // Cut, exactly, into spans of equal length: near rho 0 or 1 the parameter runs fast near the ends
  // or the middle, and an integration over one span came 2 % short on the area of the face.
  constexpr int spans = 8;
  constexpr int samples = 4096;
  std::vector<double> length(samples + 1, 0.0);
  gp_Pnt previous = arc->Value(0.0);
  for (int k = 1; k <= samples; ++k) {
    const gp_Pnt point = arc->Value(static_cast<double>(k) / samples);
    length[static_cast<std::size_t>(k)] = length[static_cast<std::size_t>(k) - 1] + point.Distance(previous);
    previous = point;
  }
  std::size_t k = 0;
  for (int span = 1; span < spans; ++span) {
    const double wanted = length.back() * span / spans;
    while (length[k + 1] < wanted) {
      ++k;
    }
    arc->InsertKnot((static_cast<double>(k) + (wanted - length[k]) / (length[k + 1] - length[k])) / samples);
  }
  return arc;
}

// The arc swept along `along` from `low` to `high`, as a spline surface: the offset of a surface of
// extrusion of a spline did not meet the faces around it, and shelling such a body failed.
Handle(Geom_BSplineSurface) extruded(const Handle(Geom_BSplineCurve)& arc, const gp_Dir& along, double low, double high) {
  const int n = arc->NbPoles();
  // Row by row, two poles to a row; arrays over storage of their own leave the analyzer no false free.
  std::vector<gp_Pnt> poleStorage;
  std::vector<double> weightStorage;
  for (int i = 1; i <= n; ++i) {
    poleStorage.push_back(arc->Pole(i).Translated(gp_Vec(along) * low));
    poleStorage.push_back(arc->Pole(i).Translated(gp_Vec(along) * high));
    weightStorage.insert(weightStorage.end(), 2, arc->Weight(i));
  }
  const TColgp_Array2OfPnt poles(poleStorage.front(), 1, n, 1, 2);
  const TColStd_Array2OfReal weights(weightStorage.front(), 1, n, 1, 2);
  TColStd_Array1OfReal uKnots(1, arc->NbKnots());
  TColStd_Array1OfInteger uMults(1, arc->NbKnots());
  arc->Knots(uKnots);
  arc->Multiplicities(uMults);
  TColStd_Array1OfReal vKnots(1, 2);
  vKnots(1) = low;
  vKnots(2) = high;
  TColStd_Array1OfInteger vMults(1, 2);
  vMults(1) = 2;
  vMults(2) = 2;
  return new Geom_BSplineSurface(poles, weights, uKnots, vKnots, uMults, vMults, 2, 1);
}

// The same arc moved by an affine map of its poles: an affine image of a rational arc keeps its weights.
template <typename Map>
Handle(Geom_BSplineCurve) mapped(const Handle(Geom_BSplineCurve)& arc, Map map) {
  Handle(Geom_BSplineCurve) copy = Handle(Geom_BSplineCurve)::DownCast(arc->Copy());
  for (int k = 1; k <= copy->NbPoles(); ++k) {
    copy->SetPole(k, map(arc->Pole(k)), arc->Weight(k));
  }
  return copy;
}

gp_Vec normalAt(const Adaptor3d_Surface& surface, double u, double v) {
  gp_Pnt point;
  gp_Vec du;
  gp_Vec dv;
  surface.D1(u, v, point, du, dv);
  return du.Crossed(dv);
}

// The conic surface replacing one face, and how an edge of that face that is not a contact
// curve is carried onto it.
struct Replacement {
  Handle(Geom_Surface) surface;
  Handle(Geom_BSplineCurve) arc;
  // Cylinder: the arc is extruded along `axis`. Torus: revolved about it, the arc lying in the
  // meridian of `meridian`.
  bool revolved = false;
  gp_Ax1 axis;
  double meridian = 0.0;
  // The way the parameter of the torus turns about `axis`: its frame can be left-handed.
  double turn = 1.0;
};

double rhoOf(const ConicSection& section, double boundary, double sine) {
  double rho = section.rho;
  if (section.method == ConicSection::Method::BoundaryAndCenter) {
    rho = 1.0 - section.centerRadius / boundary / (1.0 + sine);
  } else if (section.method == ConicSection::Method::CenterAndRho &&
             std::abs(boundaryRadius(section.centerRadius, section.rho, sine) - boundary) > 1e-6 * boundary) {
    throw std::runtime_error("a conic blend by center radius and rho needs one angle between the faces along a chain of edges");
  }
  if (!(rho > 1e-6 && rho < 1.0 - 1e-6)) {
    std::array<char, 32> limit{};
    std::snprintf(limit.data(), limit.size(), "%.4g", boundary * (1.0 + sine));
    throw std::runtime_error(std::string("the center radius leaves no conic between the boundaries: here it must be smaller than ") + limit.data() + " mm");
  }
  return rho;
}

Replacement replacementOf(const TopoDS_Face& face, const ConicSection& section) {
  const BRepAdaptor_Surface surface(face);
  double u0 = 0.0;
  double u1 = 0.0;
  double v0 = 0.0;
  double v1 = 0.0;
  BRepTools::UVBounds(face, u0, u1, v0, v1);
  Replacement made;
  gp_Pnt start;
  gp_Pnt middle;
  gp_Pnt end;
  gp_Pnt centre;
  double halfAngle = 0.0;
  double boundary = 0.0;
  double um = 0.0;
  double vm = 0.0;
  if (surface.GetType() == GeomAbs_Cylinder) {
    const gp_Cylinder cylinder = surface.Cylinder();
    made.axis = cylinder.Axis();
    boundary = cylinder.Radius();
    halfAngle = (u1 - u0) / 2.0;
    um = (u0 + u1) / 2.0;
    vm = (v0 + v1) / 2.0;
    start = surface.Value(u0, vm);
    middle = surface.Value(um, vm);
    end = surface.Value(u1, vm);
    const gp_XYZ along = made.axis.Direction().XYZ();
    const gp_XYZ origin = made.axis.Location().XYZ();
    centre = gp_Pnt(origin + along * (middle.XYZ() - origin).Dot(along));
  } else if (surface.GetType() == GeomAbs_Torus) {
    const gp_Torus torus = surface.Torus();
    made.revolved = true;
    made.turn = torus.Position().Direct() ? 1.0 : -1.0;
    made.axis = torus.Axis();
    boundary = torus.MinorRadius();
    halfAngle = (v1 - v0) / 2.0;
    um = (u0 + u1) / 2.0;
    vm = (v0 + v1) / 2.0;
    made.meridian = um;
    start = surface.Value(um, v0);
    middle = surface.Value(um, vm);
    end = surface.Value(um, v1);
    const gp_Ax3& frame = torus.Position();
    centre = gp_Pnt(frame.Location().XYZ() +
                    (frame.XDirection().XYZ() * std::cos(um) + frame.YDirection().XYZ() * std::sin(um)) * torus.MajorRadius());
  } else {
    throw std::runtime_error("a conic blend is built only along straight edges between planes and along circles about an axis");
  }
  if (!(halfAngle > 1e-6 && halfAngle < std::numbers::pi / 2.0 - 1e-6)) {
    throw std::runtime_error("a conic blend needs faces that meet at an angle between 0 and 180 degrees");
  }
  const double sine = std::cos(halfAngle);
  const double rho = rhoOf(section, boundary, sine);
  const gp_Pnt corner(centre.XYZ() + (middle.XYZ() - centre.XYZ()) / std::cos(halfAngle));
  // The new surface faces the way the old one did, so that the wires of the old face bound the new one.
  const gp_Vec wanted = normalAt(surface, um, vm);
  for (const bool reversed : {false, true}) {
    made.arc = reversed ? conicArc(end, corner, start, rho) : conicArc(start, corner, end, rho);
    if (made.revolved) {
      made.surface = new Geom_SurfaceOfRevolution(made.arc, made.axis);
    } else {
      // The arc lies at `vm`; the margin covers the ends of the face on planes aslant to the axis.
      const double margin = (v1 - v0) + 4.0 * boundary;
      made.surface = extruded(made.arc, made.axis.Direction(), v0 - vm - margin, v1 - vm + margin);
    }
    const GeomAdaptor_Surface built(made.surface);
    if (normalAt(built, made.revolved ? 0.0 : 0.5, made.revolved ? 0.5 : 0.0).Dot(wanted) > 0.0) {
      return made;
    }
  }
  throw std::runtime_error("the conic blend could not be oriented");
}

// Where an edge of the face runs in the parameters of the face, at its ends and middle.
std::array<gp_Pnt2d, 3> parametersOf(const TopoDS_Edge& edge, const TopoDS_Face& face) {
  double first = 0.0;
  double last = 0.0;
  const Handle(Geom2d_Curve) curve = BRep_Tool::CurveOnSurface(edge, face, first, last);
  if (curve.IsNull()) {
    throw std::runtime_error("an edge of a blend has no place on its face");
  }
  return {curve->Value(first), curve->Value((first + last) / 2.0), curve->Value(last)};
}

bool constant(const std::array<gp_Pnt2d, 3>& at, bool alongU, double value) {
  return std::all_of(at.begin(), at.end(), [&](const gp_Pnt2d& p) { return std::abs((alongU ? p.X() : p.Y()) - value) < kParameter; });
}

// The arc of the conic surface that replaces an edge of the face which is not a contact curve.
// The other face of such an edge is a plane, another conic face, or the face itself across its seam.
Handle(Geom_BSplineCurve) endArc(const Replacement& made, const TopoDS_Face& face, const TopoDS_Edge& edge,
                                 const TopTools_IndexedDataMapOfShapeListOfShape& facesOfEdges, const TopTools_MapOfShape& conicFaces) {
  const auto at = parametersOf(edge, face);
  for (const TopoDS_Shape& other : facesOfEdges.FindFromKey(edge)) {
    if (!other.IsSame(face) && !conicFaces.Contains(other) && BRepAdaptor_Surface(TopoDS::Face(other)).GetType() != GeomAbs_Plane) {
      throw std::runtime_error("a conic blend ends only on planar faces or on another conic blend, not where blends meet at a corner");
    }
  }
  if (made.revolved) {
    if (!constant(at, true, at[0].X())) {
      throw std::runtime_error("a conic blend about an axis ends only on faces through that axis");
    }
    gp_Trsf turn;
    turn.SetRotation(made.axis, made.turn * (at[0].X() - made.meridian));
    return mapped(made.arc, [&](const gp_Pnt& p) { return p.Transformed(turn); });
  }
  std::optional<gp_Pln> plane;
  for (const TopoDS_Shape& other : facesOfEdges.FindFromKey(edge)) {
    if (!other.IsSame(face) && BRepAdaptor_Surface(TopoDS::Face(other)).GetType() == GeomAbs_Plane) {
      plane = BRepAdaptor_Surface(TopoDS::Face(other)).Plane();
    }
  }
  if (!plane && constant(at, false, at[0].Y())) {
    plane = gp_Pln(BRepAdaptor_Surface(face).Value(at[0].X(), at[0].Y()), made.axis.Direction());
  }
  const gp_XYZ along = made.axis.Direction().XYZ();
  if (!plane || std::abs(plane->Axis().Direction().XYZ().Dot(along)) < 1e-6) {
    throw std::runtime_error("a conic blend along a straight edge ends only on planar faces across it");
  }
  const gp_XYZ normal = plane->Axis().Direction().XYZ();
  const double offset = normal.Dot(plane->Location().XYZ());
  return mapped(made.arc, [&](const gp_Pnt& p) { return gp_Pnt(p.XYZ() + along * ((offset - normal.Dot(p.XYZ())) / normal.Dot(along))); });
}

// An edge on `arc` between the vertices of `old`, running the same way.
TopoDS_Edge edgeAlong(const Handle(Geom_BSplineCurve)& arc, const TopoDS_Edge& old) {
  TopoDS_Vertex first;
  TopoDS_Vertex last;
  TopExp::Vertices(TopoDS::Edge(old.Oriented(TopAbs_FORWARD)), first, last);
  Handle(Geom_BSplineCurve) curve = arc;
  if (curve->StartPoint().Distance(BRep_Tool::Pnt(first)) > curve->EndPoint().Distance(BRep_Tool::Pnt(first))) {
    curve = Handle(Geom_BSplineCurve)::DownCast(arc->Reversed());
  }
  const double gap = std::max(curve->StartPoint().Distance(BRep_Tool::Pnt(first)), curve->EndPoint().Distance(BRep_Tool::Pnt(last)));
  if (gap > 1e-5) {
    throw std::runtime_error("the conic blend does not meet the corners of the circular one");
  }
  BRep_Builder builder;
  TopoDS_Edge edge;
  builder.MakeEdge(edge, curve, std::max(BRep_Tool::Tolerance(old), Precision::Confusion()));
  for (const TopoDS_Vertex& vertex : {first, last}) {
    if (BRep_Tool::Tolerance(vertex) < gap) {
      builder.UpdateVertex(vertex, gap * 1.01);
    }
  }
  builder.Add(edge, first.Oriented(TopAbs_FORWARD));
  builder.Add(edge, last.Oriented(TopAbs_REVERSED));
  builder.Range(edge, curve->FirstParameter(), curve->LastParameter());
  return edge;
}

}  // namespace

double boundaryRadius(double centerRadius, double rho, double sine) { return centerRadius / ((1.0 - rho) * (1.0 + sine)); }

double wedgeSine(const TopoDS_Shape& solid, const TopoDS_Edge& edge) {
  TopTools_IndexedDataMapOfShapeListOfShape facesOfEdges;
  TopExp::MapShapesAndAncestors(solid, TopAbs_EDGE, TopAbs_FACE, facesOfEdges);
  std::vector<TopoDS_Face> faces;
  for (const TopoDS_Shape& face : facesOfEdges.FindFromKey(edge)) {
    if (std::none_of(faces.begin(), faces.end(), [&](const TopoDS_Face& known) { return known.IsSame(face); })) {
      faces.push_back(TopoDS::Face(face));
    }
  }
  if (faces.size() != 2) {
    throw std::runtime_error("a conic blend runs along an edge between two faces");
  }
  double first = 0.0;
  double last = 0.0;
  BRep_Tool::Range(edge, first, last);
  const double middle = (first + last) / 2.0;
  std::array<gp_Vec, 2> normals;
  for (std::size_t k = 0; k < 2; ++k) {
    const gp_Pnt2d uv = BRepAdaptor_Curve2d(edge, faces[k]).Value(middle);
    normals[k] = normalAt(BRepAdaptor_Surface(faces[k]), uv.X(), uv.Y());
    if (faces[k].Orientation() == TopAbs_REVERSED) {
      normals[k].Reverse();
    }
  }
  // The faces meet at the supplement of the angle between their normals, whichever their convexity.
  return std::cos(normals[0].Angle(normals[1]) / 2.0);
}

TopoDS_Shape conicBlended(const TopoDS_Shape& shape, const std::vector<ConicFace>& faces) {
  TopTools_IndexedDataMapOfShapeListOfShape facesOfEdges;
  TopExp::MapShapesAndAncestors(shape, TopAbs_EDGE, TopAbs_FACE, facesOfEdges);
  NCollection_DataMap<TopoDS_Shape, TopoDS_Shape, TopTools_ShapeMapHasher> newEdges;
  TopTools_MapOfShape conicFaces;
  for (const ConicFace& entry : faces) {
    conicFaces.Add(entry.face);
  }
  BRepTools_ReShape reshape;
  std::vector<TopoDS_Shape> built;
  for (const ConicFace& entry : faces) {
    const TopoDS_Face forward = TopoDS::Face(entry.face.Oriented(TopAbs_FORWARD));
    const Replacement made = replacementOf(forward, entry.section);
    double u0 = 0.0;
    double u1 = 0.0;
    double v0 = 0.0;
    double v1 = 0.0;
    BRepTools::UVBounds(forward, u0, u1, v0, v1);
    // A contact curve lies on the conic surface as it is: the arc ends on it.
    const auto contact = [&](const TopoDS_Edge& edge) {
      const auto at = parametersOf(edge, forward);
      return made.revolved ? constant(at, false, v0) || constant(at, false, v1) : constant(at, true, u0) || constant(at, true, u1);
    };
    BRep_Builder builder;
    TopoDS_Face face;
    builder.MakeFace(face, made.surface, Precision::Confusion());
    for (TopoDS_Iterator wires(forward); wires.More(); wires.Next()) {
      TopoDS_Wire wire;
      builder.MakeWire(wire);
      for (TopoDS_Iterator edges(wires.Value()); edges.More(); edges.Next()) {
        const TopoDS_Edge old = TopoDS::Edge(edges.Value());
        if (contact(old)) {
          builder.Add(wire, old);
          continue;
        }
        const Handle(Geom_BSplineCurve) arc = endArc(made, forward, old, facesOfEdges, conicFaces);
        if (const TopoDS_Shape* known = newEdges.Seek(old)) {
          // The edge between two conic faces is made by the first: the second must agree with it.
          double first = 0.0;
          double last = 0.0;
          const Handle(Geom_Curve) curve = BRep_Tool::Curve(TopoDS::Edge(*known), first, last);
          if (curve->Value((first + last) / 2.0).Distance(arc->Value(0.5)) > 1e-6) {
            throw std::runtime_error("conic blends that meet need the same cross-section where they meet");
          }
        } else {
          newEdges.Bind(old, edgeAlong(arc, old));
        }
        builder.Add(wire, newEdges.Find(old).Oriented(old.Orientation()));
      }
      wire.Closed(BRep_Tool::IsClosed(wires.Value()));
      builder.Add(face, wire.Oriented(wires.Value().Orientation()));
    }
    ShapeFix_Face fix(face);
    fix.FixOrientationMode() = 0;
    fix.FixMissingSeamMode() = 0;
    fix.FixSplitFaceMode() = 0;
    fix.Perform();
    built.push_back(fix.Face());
    reshape.Replace(forward, fix.Face());
  }
  for (NCollection_DataMap<TopoDS_Shape, TopoDS_Shape, TopTools_ShapeMapHasher>::Iterator it(newEdges); it.More(); it.Next()) {
    reshape.Replace(it.Key().Oriented(TopAbs_FORWARD), it.Value());
  }
  TopoDS_Shape result = reshape.Apply(shape);
  BRepLib::SameParameter(result, Precision::Confusion());
  BRepLib::UpdateTolerances(result);
  // SameParameter widens a tolerance instead of failing: a wide one says a face does not fit its edges.
  for (const TopoDS_Shape& face : built) {
    for (TopExp_Explorer edges(face, TopAbs_EDGE); edges.More(); edges.Next()) {
      if (BRep_Tool::Tolerance(TopoDS::Edge(edges.Current())) > 1e-4) {
        throw std::runtime_error("the conic blend does not fit the faces around it");
      }
    }
  }
  return result;
}

namespace {

// Untransformed: the located overload copies the surface, poles and all, on every call.
Handle(Geom_BSplineSurface) splineUnder(const TopoDS_Face& face) {
  TopLoc_Location location;
  Handle(Geom_Surface) surface = BRep_Tool::Surface(face, location);
  for (;;) {
    if (const auto trimmed = Handle(Geom_RectangularTrimmedSurface)::DownCast(surface); !trimmed.IsNull()) {
      surface = trimmed->BasisSurface();
    } else if (const auto offset = Handle(Geom_OffsetSurface)::DownCast(surface); !offset.IsNull()) {
      surface = offset->BasisSurface();
    } else {
      return Handle(Geom_BSplineSurface)::DownCast(surface);
    }
  }
}

// Area or volume, its first and second moments about the origin, the area that steers the halving,
// and for a volume the integral of the normal, nought round a closed solid.
using Moments = std::array<double, 14>;
constexpr std::size_t steering = 10;

Moments& operator+=(Moments& sum, const Moments& more) {
  for (std::size_t k = 0; k < sum.size(); ++k) {
    sum[k] += more[k];
  }
  return sum;
}

struct Gauss {
  static constexpr int order = 8;
  std::array<double, order> points{};
  std::array<double, order> weights{};
  Gauss() {
    math_Vector p(1, order);
    math_Vector w(1, order);
    math::GaussPoints(order, p);
    math::GaussWeights(order, w);
    for (int k = 0; k < order; ++k) {
      points[static_cast<std::size_t>(k)] = p(k + 1);
      weights[static_cast<std::size_t>(k)] = w(k + 1);
    }
  }
  template <typename F>
  Moments over(double a, double b, F f) const {
    Moments sum{};
    for (std::size_t k = 0; k < points.size(); ++k) {
      Moments at = f((a + b) / 2.0 + (b - a) / 2.0 * points[k]);
      for (double& value : at) {
        value *= weights[k] * (b - a) / 2.0;
      }
      sum += at;
    }
    return sum;
  }
};

// Green's theorem: the integral over the face is that of `-F du` round its boundary, `F` the
// integral along v, from a fixed `v`, of the moments weighted by the element of area.
struct Boundary {
  const BRepAdaptor_Surface& surface;
  std::vector<double> vKnots;
  double vStart = 0.0;
  Gauss gauss;
  // The moments of the volume, as the flux through the face of a field along X, instead of those of the area.
  bool flux = false;

  Moments element(double u, double v) const {
    gp_Pnt p;
    gp_Vec du;
    gp_Vec dv;
    surface.D1(u, v, p, du, dv);
    const gp_Vec normal = du.Crossed(dv);
    const double a = normal.Magnitude();
    const double x = p.X();
    const double y = p.Y();
    const double z = p.Z();
    if (flux) {
      const double n = normal.X() * x;
      return {n, n * x / 2.0, n * y, n * z, n * x * x / 3.0, n * y * y, n * z * z, n * x * y / 2.0, n * x * z / 2.0, n * y * z, a,
              normal.X(), normal.Y(), normal.Z()};
    }
    return {a, a * x, a * y, a * z, a * x * x, a * y * y, a * z * z, a * x * y, a * x * z, a * y * z, a, 0.0, 0.0, 0.0};
  }

  Moments alongV(double u, double v) const {
    const double low = std::min(vStart, v);
    const double high = std::max(vStart, v);
    Moments sum{};
    double from = low;
    for (const double knot : vKnots) {
      if (knot > from && knot < high) {
        sum += gauss.over(from, knot, [&](double s) { return element(u, s); });
        from = knot;
      }
    }
    sum += gauss.over(from, high, [&](double s) { return element(u, s); });
    if (v < vStart) {
      for (double& value : sum) {
        value = -value;
      }
    }
    return sum;
  }

  Moments edgeAt(const BRepAdaptor_Curve2d& curve, double t) const {
    gp_Pnt2d uv;
    gp_Vec2d d;
    curve.D1(t, uv, d);
    Moments at = alongV(uv.X(), uv.Y());
    for (double& value : at) {
      value *= -d.X();
    }
    return at;
  }

  Moments adaptive(const BRepAdaptor_Curve2d& curve, double a, double b, const Moments& whole, int depth) const {
    const double m = (a + b) / 2.0;
    const Moments left = gauss.over(a, m, [&](double t) { return edgeAt(curve, t); });
    const Moments right = gauss.over(m, b, [&](double t) { return edgeAt(curve, t); });
    Moments halves = left;
    halves += right;
    if (depth >= 18 || std::abs(halves[steering] - whole[steering]) <= 1e-10 * std::abs(halves[steering]) + 1e-13) {
      return halves;
    }
    Moments sum = adaptive(curve, a, m, left, depth + 1);
    sum += adaptive(curve, m, b, right, depth + 1);
    return sum;
  }

  // Over the whole face, taken forward, positive whichever way its loops run in the parameters.
  Moments overFace(const TopoDS_Face& forward) {
    Moments sum{};
    bool first = true;
    for (TopExp_Explorer edges(forward, TopAbs_EDGE); edges.More(); edges.Next()) {
      const TopoDS_Edge& edge = TopoDS::Edge(edges.Current());
      if (edge.Orientation() != TopAbs_FORWARD && edge.Orientation() != TopAbs_REVERSED) {
        continue;
      }
      const BRepAdaptor_Curve2d curve(edge, forward);
      if (first) {
        vStart = curve.Value(curve.FirstParameter()).Y();
        first = false;
      }
      constexpr int pieces = 16;
      const double a = curve.FirstParameter();
      const double step = (curve.LastParameter() - a) / pieces;
      Moments along{};
      for (int k = 0; k < pieces; ++k) {
        const double from = a + step * k;
        const Moments whole = gauss.over(from, from + step, [&](double t) { return edgeAt(curve, t); });
        along += adaptive(curve, from, from + step, whole, 0);
      }
      const double sign = edge.Orientation() == TopAbs_REVERSED ? -1.0 : 1.0;
      for (std::size_t k = 0; k < sum.size(); ++k) {
        sum[k] += sign * along[k];
      }
    }
    if (sum[steering] < 0.0) {
      for (double& value : sum) {
        value = -value;
      }
    }
    return sum;
  }
};

// The library's properties, set from the moments: the inertia is held about `loc`, the origin.
struct Measured : GProp_GProps {
  explicit Measured(const Moments& m) {
    dim = m[0];
    if (m[0] != 0.0) {
      g = gp_Pnt(m[1] / m[0], m[2] / m[0], m[3] / m[0]);
    }
    inertia = gp_Mat(m[5] + m[6], -m[7], -m[8], -m[7], m[4] + m[6], -m[9], -m[8], -m[9], m[4] + m[5]);
  }
};

// Where the integral along v is cut: the knots of a spline, halved and repeated round a closed one,
// and eighths of a turn where v turns.
std::vector<double> cutsAlongV(const TopoDS_Face& face, const BRepAdaptor_Surface& surface) {
  std::vector<double> cuts;
  const auto turns = [&cuts] {
    for (int k = -16; k <= 16; ++k) {
      cuts.push_back(k * std::numbers::pi / 4.0);
    }
  };
  const auto spans = [&cuts](const std::vector<double>& knots, bool periodic) {
    const double period = knots.back() - knots.front();
    for (int turn = periodic ? -1 : 0; turn <= (periodic ? 1 : 0); ++turn) {
      for (std::size_t k = 0; k + 1 < knots.size(); ++k) {
        cuts.push_back(knots[k] + turn * period);
        cuts.push_back((knots[k] + knots[k + 1]) / 2.0 + turn * period);
      }
      cuts.push_back(knots.back() + turn * period);
    }
    std::sort(cuts.begin(), cuts.end());
  };
  std::vector<double> knots;
  if (const Handle(Geom_BSplineSurface) spline = splineUnder(face); !spline.IsNull()) {
    for (int k = 1; k <= spline->NbVKnots(); ++k) {
      knots.push_back(spline->VKnot(k));
    }
    spans(knots, spline->IsVPeriodic());
  } else if (surface.GetType() == GeomAbs_Sphere || surface.GetType() == GeomAbs_Torus) {
    turns();
  } else if (surface.GetType() == GeomAbs_SurfaceOfRevolution) {
    const auto meridian = surface.BasisCurve();
    if (meridian->GetType() == GeomAbs_BSplineCurve) {
      const auto curve = meridian->BSpline();
      for (int k = 1; k <= curve->NbKnots(); ++k) {
        knots.push_back(curve->Knot(k));
      }
      spans(knots, curve->IsPeriodic());
    } else if (meridian->GetType() == GeomAbs_Circle || meridian->GetType() == GeomAbs_Ellipse) {
      turns();
    }
  }
  return cuts;
}

}  // namespace

bool boundaryVolumeProperties(const TopoDS_Shape& shape, GProp_GProps& props) {
  Moments total{};
  for (TopExp_Explorer faces(shape, TopAbs_FACE); faces.More(); faces.Next()) {
    const TopoDS_Face& face = TopoDS::Face(faces.Current());
    const TopoDS_Face forward = TopoDS::Face(face.Oriented(TopAbs_FORWARD));
    const BRepAdaptor_Surface surface(forward, false);
    Boundary boundary{surface, cutsAlongV(forward, surface), 0.0, {}, true};
    const Moments one = boundary.overFace(forward);
    const double side = face.Orientation() == TopAbs_REVERSED ? -1.0 : 1.0;
    for (std::size_t k = 0; k < total.size(); ++k) {
      total[k] += (k == steering ? 1.0 : side) * one[k];
    }
  }
  // A shell that is open, a face turned wrong or a boundary that does not close in the parameters shows here.
  const double gap = std::hypot(total[11], total[12], total[13]);
  if (!(total[steering] > 0.0) || !(gap <= 1e-6 * total[steering])) {
    return false;
  }
  props = Measured(total);
  return true;
}

bool rationalFace(const TopoDS_Face& face) {
  const Handle(Geom_BSplineSurface) spline = splineUnder(face);
  if (spline.IsNull() || !(spline->IsURational() || spline->IsVRational())) {
    return false;
  }
  double low = spline->Weight(1, 1);
  double high = low;
  for (int i = 1; i <= spline->NbUPoles(); ++i) {
    for (int j = 1; j <= spline->NbVPoles(); ++j) {
      low = std::min(low, spline->Weight(i, j));
      high = std::max(high, spline->Weight(i, j));
    }
  }
  return high > low * (1.0 + 1e-3);
}
void boundaryFaceProperties(const TopoDS_Face& face, GProp_GProps& props) {
  const TopoDS_Face forward = TopoDS::Face(face.Oriented(TopAbs_FORWARD));
  const BRepAdaptor_Surface surface(forward, false);
  Boundary boundary{surface, {}, 0.0, {}, false};
  const Handle(Geom_BSplineSurface) spline = splineUnder(forward);
  for (int k = 1; !spline.IsNull() && k <= spline->NbVKnots(); ++k) {
    boundary.vKnots.push_back(spline->VKnot(k));
  }
  props = Measured(boundary.overFace(forward));
}

void elementaryVolumeProperties(const TopoDS_Shape& shape, GProp_GProps& props) {
  Moments total{};
  for (TopExp_Explorer faces(shape, TopAbs_FACE); faces.More(); faces.Next()) {
    const TopoDS_Face& face = TopoDS::Face(faces.Current());
    const TopoDS_Face forward = TopoDS::Face(face.Oriented(TopAbs_FORWARD));
    const BRepAdaptor_Surface surface(forward, false);
    const GeomAbs_SurfaceType type = surface.GetType();
    if (type != GeomAbs_Plane && type != GeomAbs_Cylinder && type != GeomAbs_Cone && type != GeomAbs_Sphere && type != GeomAbs_Torus) {
      return;
    }
    Boundary boundary{surface, {}, 0.0, {}, true};
    // Along v a sphere and a torus turn: the points are laid on eighths of a turn.
    if (type == GeomAbs_Sphere || type == GeomAbs_Torus) {
      for (int k = -16; k <= 16; ++k) {
        boundary.vKnots.push_back(k * std::numbers::pi / 4.0);
      }
    }
    const Moments one = boundary.overFace(forward);
    const double side = face.Orientation() == TopAbs_REVERSED ? -1.0 : 1.0;
    for (std::size_t k = 0; k < total.size(); ++k) {
      total[k] += side * one[k];
    }
  }
  // A boundary that does not close in the parameters would show here: the library's reading then stands.
  if (std::abs(total[0] - props.Mass()) <= 1e-4 * std::abs(props.Mass())) {
    props = Measured(total);
  }
}

}  // namespace kernel::detail
