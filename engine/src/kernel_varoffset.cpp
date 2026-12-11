// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "kernel_internal.hpp"

#include <BRepBuilderAPI_MakeEdge.hxx>
#include <BRepBuilderAPI_MakeFace.hxx>
#include <BRepLib.hxx>
#include <BRepTools.hxx>
#include <BRepTools_WireExplorer.hxx>
#include <Geom2dConvert.hxx>
#include <Geom2d_BSplineCurve.hxx>
#include <Geom2d_TrimmedCurve.hxx>
#include <GeomAPI_PointsToBSplineSurface.hxx>
#include <GeomAdaptor_Surface.hxx>
#include <GeomLProp_SLProps.hxx>
#include <Geom_BSplineSurface.hxx>
#include <ShapeFix_Face.hxx>
#include <TColgp_Array2OfPnt.hxx>
#include <TopTools_DataMapOfShapeShape.hxx>
#include <TopoDS_Iterator.hxx>
#include <TopoDS_Shell.hxx>
#include <gp_Cone.hxx>

#include <algorithm>
#include <cmath>
#include <functional>
#include <optional>
#include <sstream>

namespace kernel {

using namespace detail;

namespace {

double eased(double x, bool cubic) { return cubic ? x * x * (3.0 - 2.0 * x) : x; }

// The coefficients of the law through the four points, or nothing when they do
// not fix one.
std::optional<std::array<double, 4>> lawThrough(const Solid::VariableOffset& offset) {
  std::array<std::array<double, 5>, 4> rows{};
  for (std::size_t k = 0; k < 4; ++k) {
    const double s = eased(offset.points[k][0], offset.cubic);
    const double t = eased(offset.points[k][1], offset.cubic);
    rows[k] = {1.0, s, t, s * t, offset.distances[k]};
  }
  for (std::size_t column = 0; column < 4; ++column) {
    std::size_t pivot = column;
    for (std::size_t row = column + 1; row < 4; ++row) {
      if (std::abs(rows[row][column]) > std::abs(rows[pivot][column])) {
        pivot = row;
      }
    }
    if (std::abs(rows[pivot][column]) < 1e-9) {
      return std::nullopt;
    }
    std::swap(rows[pivot], rows[column]);
    for (std::size_t row = 0; row < 4; ++row) {
      if (row == column) {
        continue;
      }
      const double factor = rows[row][column] / rows[column][column];
      for (std::size_t k = column; k < 5; ++k) {
        rows[row][k] -= factor * rows[column][k];
      }
    }
  }
  return std::array<double, 4>{rows[0][4] / rows[0][0], rows[1][4] / rows[1][1], rows[2][4] / rows[2][2], rows[3][4] / rows[3][3]};
}

}  // namespace

TopoDS_Face detail::movedFace(const TopoDS_Face& face, const DistanceAt& distanceAt, int samples, double margin) {
  const TopoDS_Face forward = TopoDS::Face(face.Oriented(TopAbs_FORWARD));
  const Handle(Geom_Surface) surface = BRep_Tool::Surface(forward);
  double u0 = 0.0;
  double u1 = 0.0;
  double v0 = 0.0;
  double v1 = 0.0;
  BRepTools::UVBounds(forward, u0, u1, v0, v1);
  if (!(u1 - u0 > Precision::PConfusion() && v1 - v0 > Precision::PConfusion())) {
    throw std::runtime_error("the face has no extent to offset");
  }
  // The grid widens only on surfaces that go on unchanged beyond any box, and a
  // cone's stops short of its apex, where the normal is lost.
  double a0 = u0;
  double a1 = u1;
  double b0 = v0;
  double b1 = v1;
  const GeomAdaptor_Surface adaptor(surface);
  const GeomAbs_SurfaceType kind = adaptor.GetType();
  if (margin > 0.0 && (kind == GeomAbs_Plane || kind == GeomAbs_Cylinder || kind == GeomAbs_Cone)) {
    a0 -= margin * (u1 - u0);
    a1 += margin * (u1 - u0);
    b0 -= margin * (v1 - v0);
    b1 += margin * (v1 - v0);
    if (kind == GeomAbs_Cone) {
      const gp_Cone cone = adaptor.Cone();
      const double apex = -cone.RefRadius() / std::sin(cone.SemiAngle());
      if (apex <= v0) {
        b0 = std::max(b0, (v0 + apex) / 2.0);
      } else {
        b1 = std::min(b1, (v1 + apex) / 2.0);
      }
    }
  }
  const double sense = face.Orientation() == TopAbs_REVERSED ? -1.0 : 1.0;
  TColgp_Array2OfPnt grid(1, samples, 1, samples);
  GeomLProp_SLProps props(surface, 2, Precision::Confusion());
  for (int i = 1; i <= samples; ++i) {
    for (int j = 1; j <= samples; ++j) {
      const double u = a0 + (i - 1) / (samples - 1.0) * (a1 - a0);
      const double v = b0 + (j - 1) / (samples - 1.0) * (b1 - b0);
      const double s = (u - u0) / (u1 - u0);
      const double t = (v - v0) / (v1 - v0);
      props.SetParameters(u, v);
      if (!props.IsNormalDefined()) {
        throw std::runtime_error("the face has no normal at a point to offset along: it comes to a point there");
      }
      const double d = distanceAt(s, t, props.Value());
      if (props.IsCurvatureDefined()) {
        for (const double curvature : {props.MaxCurvature(), props.MinCurvature()}) {
          if (d * curvature * sense >= 1.0 - 1e-9) {
            std::ostringstream text;
            text << "the offset reaches the centre of curvature of the face, " << 1.0 / std::abs(curvature)
                 << " away: the surface would turn inside out";
            throw std::runtime_error(text.str());
          }
        }
      }
      grid(i, j) = props.Value().Translated(gp_Vec(props.Normal()) * (d * sense));
    }
  }
  GeomAPI_PointsToBSplineSurface fit;
  fit.Interpolate(grid, Approx_IsoParametric);
  if (!fit.IsDone()) {
    throw std::runtime_error("no surface goes through the offset points");
  }
  const Handle(Geom_BSplineSurface) moved = fit.Surface();
  double U0 = 0.0;
  double U1 = 0.0;
  double V0 = 0.0;
  double V1 = 0.0;
  moved->Bounds(U0, U1, V0, V1);
  const auto mapped = [&](const gp_Pnt2d& uv) {
    return gp_Pnt2d(U0 + (uv.X() - a0) / (a1 - a0) * (U1 - U0), V0 + (uv.Y() - b0) / (b1 - b0) * (V1 - V0));
  };
  // The affine map holds only if the interpolation took its parameters
  // uniformly from the rows and columns.
  const int middle = (samples + 1) / 2;
  for (const auto& [i, j] : {std::pair{1, 1}, std::pair{samples, 1}, std::pair{samples, samples}, std::pair{middle, middle}}) {
  const gp_Pnt2d at = mapped(gp_Pnt2d(a0 + (i - 1) / (samples - 1.0) * (a1 - a0), b0 + (j - 1) / (samples - 1.0) * (b1 - b0)));
    if (moved->Value(at.X(), at.Y()).Distance(grid(i, j)) > 1e-7 * (1.0 + grid(i, j).XYZ().Modulus())) {
      throw std::runtime_error("the offset surface does not keep the parameters of the face");
    }
  }

  TopTools_DataMapOfShapeShape vertices;
  const auto vertexOf = [&](const TopoDS_Vertex& source, const gp_Pnt2d& uv) {
    if (!vertices.IsBound(source)) {
      TopoDS_Vertex made;
      BRep_Builder().MakeVertex(made, moved->Value(uv.X(), uv.Y()), std::max(1e-6, 2.0 * BRep_Tool::Tolerance(source)));
      vertices.Bind(source, made);
    }
    return TopoDS::Vertex(vertices.Find(source));
  };
  std::vector<TopoDS_Wire> sources{BRepTools::OuterWire(forward)};
  for (TopoDS_Iterator wire(forward); wire.More(); wire.Next()) {
    if (wire.Value().ShapeType() == TopAbs_WIRE && !wire.Value().IsSame(sources.front())) {
      sources.push_back(TopoDS::Wire(wire.Value()));
    }
  }
  struct Seam {
    TopoDS_Edge source;
    TopoDS_Edge piece;
    Handle(Geom2d_BSplineCurve) carried;
    TopAbs_Orientation orientation;
  };
  std::vector<Seam> seams;
  std::vector<TopoDS_Wire> wires;
  for (const TopoDS_Wire& source : sources) {
    BRep_Builder builder;
    TopoDS_Wire wire;
    builder.MakeWire(wire);
    // Twice the area the wire encloses in the parameters, positive counterclockwise.
    double area = 0.0;
    for (BRepTools_WireExplorer explorer(source, forward); explorer.More(); explorer.Next()) {
      const TopoDS_Edge& edge = explorer.Current();
      double first = 0.0;
      double last = 0.0;
      const Handle(Geom2d_Curve) drawn = BRep_Tool::CurveOnSurface(edge, forward, first, last);
      if (drawn.IsNull()) {
        throw std::runtime_error("an edge of the face has no curve on it");
      }
      const Handle(Geom2d_BSplineCurve) carried = Geom2dConvert::CurveToBSplineCurve(new Geom2d_TrimmedCurve(drawn, first, last));
      for (int k = 1; k <= carried->NbPoles(); ++k) {
        carried->SetPole(k, mapped(carried->Pole(k)));
      }
      const double a = carried->FirstParameter();
      const double b = carried->LastParameter();
      TopoDS_Vertex from;
      TopoDS_Vertex to;
      TopExp::Vertices(edge, from, to);
      // The seam of a closed face stays one edge, with a curve on each side.
      const bool seam = BRep_Tool::IsClosed(edge, forward);
      const auto other = std::find_if(seams.begin(), seams.end(), [&](const Seam& known) { return known.source.IsSame(edge); });
      if (seam && other != seams.end()) {
        const bool firstForward = other->orientation == TopAbs_FORWARD;
        builder.UpdateEdge(other->piece, firstForward ? other->carried : carried, firstForward ? carried : other->carried, moved, TopLoc_Location(),
                           BRep_Tool::Tolerance(other->piece));
        TopoDS_Edge piece = other->piece;
        piece.Orientation(edge.Orientation());
        builder.Add(wire, piece);
      } else {
        BRepBuilderAPI_MakeEdge maker(carried, moved, vertexOf(from, carried->Value(a)), vertexOf(to, carried->Value(b)), a, b);
        if (!maker.IsDone()) {
          throw std::runtime_error("an edge of the face could not be carried onto its offset");
        }
        TopoDS_Edge piece = maker.Edge();
        BRepLib::BuildCurves3d(piece);
        if (seam) {
          seams.push_back({edge, piece, carried, edge.Orientation()});
        }
        piece.Orientation(edge.Orientation());
        builder.Add(wire, piece);
      }
      const bool reversed = edge.Orientation() == TopAbs_REVERSED;
      constexpr int steps = 32;
      for (int k = 0; k < steps; ++k) {
        const gp_Pnt2d one = carried->Value(a + (b - a) * (reversed ? steps - k : k) / steps);
        const gp_Pnt2d two = carried->Value(a + (b - a) * (reversed ? steps - k - 1 : k + 1) / steps);
        area += one.X() * two.Y() - two.X() * one.Y();
      }
    }
    if (wires.empty() ? area < 0.0 : area > 0.0) {
      wire.Reverse();
    }
    wires.push_back(wire);
  }
  BRepBuilderAPI_MakeFace maker(moved, wires.front(), Standard_False);
  for (std::size_t k = 1; k < wires.size(); ++k) {
    maker.Add(wires[k]);
  }
  if (!maker.IsDone()) {
    throw std::runtime_error("the offset face could not be made");
  }
  ShapeFix_Face fix(maker.Face());
  fix.Perform();
  TopoDS_Face made = fix.Face();
  made.Orientation(face.Orientation());
  return made;
}

Solid Solid::variableOffset(const VariableOffset& offset, const std::string& prefix) const {
  for (const auto& point : offset.points) {
    if (!(point[0] >= 0.0 && point[0] <= 1.0 && point[1] >= 0.0 && point[1] <= 1.0)) {
      throw std::invalid_argument("a point of a variable offset lies at fractions from 0 to 1 of the ranges of the face");
    }
  }
  if (std::all_of(offset.distances.begin(), offset.distances.end(), [](double d) { return !(std::abs(d) > 1e-9); })) {
    throw std::invalid_argument("the offsets are all null: the surface would lie on the face");
  }
  const auto law = lawThrough(offset);
  if (!law) {
    throw std::invalid_argument("the four points do not fix the offset between them: three lie on one line of the face, or two at one place");
  }
  const auto distanceAt = [&](double s, double t) {
    const double a = eased(s, offset.cubic);
    const double b = eased(t, offset.cubic);
    return (*law)[0] + (*law)[1] * a + (*law)[2] * b + (*law)[3] * a * b;
  };
  return guarded("variableOffset", [&] {
    const TopoDS_Face face = faceById(impl_->shape, offset.face);
    const bool plane = GeomAdaptor_Surface(BRep_Tool::Surface(face)).GetType() == GeomAbs_Plane;
    TopoDS_Face made = movedFace(face, [&](double s, double t, const gp_Pnt&) { return distanceAt(s, t); }, plane && !offset.cubic ? 9 : 33);
    BRep_Builder builder;
    TopoDS_Shell shell;
    builder.MakeShell(shell);
    builder.Add(shell, made);
    if (!BRepCheck_Analyzer(shell).IsValid() || countSubshapes(shell, TopAbs_FACE) != 1) {
      throw std::runtime_error("the variable offset of the face is invalid");
    }
    auto impl = std::make_unique<Impl>();
    impl->shape = shell;
    impl->faceNames = {prefix + ":" + impl_->faceNames[static_cast<std::size_t>(offset.face) - 1]};
    return Solid(std::move(impl));
  });
}

}  // namespace kernel
