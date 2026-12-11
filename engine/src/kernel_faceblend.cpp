// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "kernel_internal.hpp"

#include <BRepAlgoAPI_Section.hxx>
#include <BRepAlgoAPI_Splitter.hxx>
#include <BRepBuilderAPI_MakeEdge.hxx>
#include <BRepBuilderAPI_MakeFace.hxx>
#include <BRepBuilderAPI_MakeVertex.hxx>
#include <BRepBuilderAPI_MakeWire.hxx>
#include <BRepBuilderAPI_Sewing.hxx>
#include <BRepCheck_Analyzer.hxx>
#include <BRepClass3d_SolidClassifier.hxx>
#include <BRepClass_FaceClassifier.hxx>
#include <BRepExtrema_DistShapeShape.hxx>
#include <BRepOffsetAPI_MakeOffsetShape.hxx>
#include <BRepPrimAPI_MakeBox.hxx>
#include <BRepTools.hxx>
#include <BRep_Builder.hxx>
#include <BRep_Tool.hxx>
#include <GCPnts_AbscissaPoint.hxx>
#include <GeomAPI_Interpolate.hxx>
#include <GeomAdaptor_Curve.hxx>
#include <GeomAPI_PointsToBSpline.hxx>
#include <Geom_BSplineSurface.hxx>
#include <Geom_BSplineCurve.hxx>
#include <GeomAPI_ProjectPointOnCurve.hxx>
#include <GeomFill_Pipe.hxx>
#include <GeomLProp_SLProps.hxx>
#include <GeomLib.hxx>
#include <Geom_BoundedSurface.hxx>
#include <Geom_TrimmedCurve.hxx>
#include <ShapeAnalysis_Surface.hxx>
#include <ShapeUpgrade_UnifySameDomain.hxx>
#include <TColStd_Array1OfInteger.hxx>
#include <TColStd_Array1OfReal.hxx>
#include <TColStd_Array2OfReal.hxx>
#include <TColStd_HArray1OfReal.hxx>
#include <TColgp_Array2OfPnt.hxx>
#include <TColgp_HArray1OfPnt.hxx>
#include <TColgp_Array1OfPnt.hxx>
#include <TopExp.hxx>
#include <TopTools_IndexedDataMapOfShapeListOfShape.hxx>
#include <TopTools_MapOfShape.hxx>
#include <TopoDS.hxx>
#include <TopoDS_Shell.hxx>
#include <gp_Mat.hxx>

#include <optional>

// Face blend: a ball rolled between two sets of faces that need not share an edge.
namespace kernel {

using namespace detail;

namespace {

constexpr double blendTolerance = 1e-6;
// The blend is approximated from its contact curves: its edges and those cut in
// the faces it touches agree to the tolerance of the approximation only.
constexpr double sewTolerance = 1e-5;
// The contact curves follow the feet of the centre within this, checked half
// way between the samples they are fitted through.
constexpr double fitTolerance = 1e-6;
constexpr int firstSamples = 25;
constexpr int mostSamples = 801;

struct Side {
  std::vector<TopoDS_Face> faces;
  bool reverse = false;
};

// The point of `face` nearest `point`, and the normal there turned toward the centre of the ball.
gp_Vec normalAt(const TopoDS_Face& face, bool reverse, const gp_Pnt& point, gp_Pnt& foot) {
  const Handle(Geom_Surface) surface = BRep_Tool::Surface(face);
  // Rather than GeomAPI_ProjectPointOnSurf, whose extrema the static analyser reads as a use after free.
  const Handle(ShapeAnalysis_Surface) analysis = new ShapeAnalysis_Surface(surface);
  const gp_Pnt2d uv = analysis->ValueOfUV(point, Precision::Confusion());
  GeomLProp_SLProps props(surface, uv.X(), uv.Y(), 1, 1e-9);
  if (!props.IsNormalDefined()) {
    throw std::runtime_error("a face of the blend has no normal where the ball touches it");
  }
  foot = props.Value();
  gp_Vec normal(props.Normal());
  if ((face.Orientation() == TopAbs_REVERSED) != reverse) {
    normal.Reverse();
  }
  return normal;
}

double clearance(const gp_Pnt& point, const TopoDS_Shape& shape) {
  BRepExtrema_DistShapeShape distance(BRepBuilderAPI_MakeVertex(point).Vertex(), shape);
  return distance.IsDone() && distance.NbSolution() > 0 ? distance.Value() : std::numeric_limits<double>::infinity();
}

struct Blend {
  TopoDS_Face face;
  // Where the ball touches each side, parametrized as the path of its centre.
  std::array<Handle(Geom_Curve), 2> contacts;
  std::array<TopoDS_Face, 2> touched;
  gp_Pnt centre;
  Handle(Geom_Surface) surface;
  // The surface runs along the path in U, unless the pipe exchanged its parameters.
  bool alongU = true;
  // The ends of the path of the centre, its direction there and the feet of the ball.
  std::array<gp_Pnt, 2> ends;
  std::array<gp_Vec, 2> directions;
  std::array<std::array<gp_Pnt, 2>, 2> feet;
  // An end met by another blend, or by the other end of a closed path, is not open.
  std::array<bool, 2> open = {true, true};
  // Not circular, the section is no arc about the centre, and the surface runs along the path in V from its start.
  bool circular = true;
};

// The poles across a section that is not circular, from the first contact to the second, and their weights.
struct Section {
  std::vector<gp_Pnt> poles;
  std::vector<double> weights;
};

// The normal curvature of `face` at `foot` in the direction `across`, positive where the face bends toward `inward`.
double crossCurvature(const TopoDS_Face& face, const gp_Pnt& foot, const gp_Vec& inward, const gp_Vec& across) {
  const Handle(Geom_Surface) surface = BRep_Tool::Surface(face);
  const Handle(ShapeAnalysis_Surface) analysis = new ShapeAnalysis_Surface(surface);
  const gp_Pnt2d uv = analysis->ValueOfUV(foot, Precision::Confusion());
  gp_Pnt point;
  gp_Vec du, dv, duu, dvv, duv;
  surface->D2(uv.X(), uv.Y(), point, du, dv, duu, dvv, duv);
  const double e = du.Dot(du);
  const double f = du.Dot(dv);
  const double g = dv.Dot(dv);
  const double det = e * g - f * f;
  if (!(det > 1e-24)) {
    throw std::runtime_error("a face of the blend has no curvature where the ball touches it");
  }
  const double a = (g * across.Dot(du) - f * across.Dot(dv)) / det;
  const double b = (e * across.Dot(dv) - f * across.Dot(du)) / det;
  const gp_Vec n = inward.Normalized();
  return (a * a * duu.Dot(n) + 2.0 * a * b * duv.Dot(n) + b * b * dvv.Dot(n)) / (a * a * e + 2.0 * a * b * f + b * b * g);
}

// The section at a centre `radii` from the faces, touching them at `feet`, or why there is none in `reason`.
// `given` is the rho there of a conic by rho.
std::optional<Section> sectionOf(const Solid::BlendShape& shape, const gp_Pnt& centre, const std::array<gp_Pnt, 2>& feet, const std::array<TopoDS_Face, 2>& touched,
                                 const std::array<double, 2>& radii, double given, std::string& reason) {
  const double radius = radii[0];
  const gp_XYZ o = centre.XYZ();
  const std::array<gp_XYZ, 2> inward = {(o - feet[0].XYZ()).Normalized(), (o - feet[1].XYZ()).Normalized()};
  const gp_XYZ plane = inward[0].Crossed(inward[1]).Normalized();
  gp_Mat rows(inward[0], inward[1], plane);
  rows.Transpose();
  const gp_Mat solve = rows.Inverted();
  // Where the tangents at the contacts meet: for equal offsets, the pole of the chord.
  gp_XYZ corner;
  if (radii[0] == radii[1]) {
    const gp_XYZ middle = (feet[0].XYZ() + feet[1].XYZ()) / 2.0;
    corner = o + (middle - o) * (radius * radius / (middle - o).SquareModulus());
  } else {
    corner = gp_XYZ(inward[0].Dot(feet[0].XYZ()), inward[1].Dot(feet[1].XYZ()), plane.Dot(o));
    corner.Multiply(solve);
  }
  Section section;
  if (shape.kind == Solid::BlendShape::Kind::Conic) {
    const ConicSection& conic = shape.conic;
    const double sine = std::sqrt(std::max(0.0, (1.0 + inward[0].Dot(inward[1])) / 2.0));
    const double rho = conic.method == ConicSection::Method::BoundaryAndCenter ? 1.0 - conic.centerRadius / radius / (1.0 + sine) : given;
    if (conic.method == ConicSection::Method::BoundaryAndRho && !(rho > 0.0 && rho < 1.0)) {
      std::array<char, 32> value{};
      std::snprintf(value.data(), value.size(), "%.4g", rho);
      reason = std::string("rho must lie strictly between 0 and 1 along the blend, not ") + value.data();
      return std::nullopt;
    }
    if (conic.method == ConicSection::Method::CenterAndRho && std::abs(conic.centerRadius / ((1.0 - rho) * (1.0 + sine)) - radius) > 1e-6 * radius) {
      reason = "a conic blend by center radius and rho needs one angle between the faces along the blend";
      return std::nullopt;
    }
    if (!(rho > 1e-6 && rho < 1.0 - 1e-6)) {
      std::array<char, 32> limit{};
      std::snprintf(limit.data(), limit.size(), "%.4g", radius * (1.0 + sine));
      reason = std::string("the center radius leaves no conic between the boundaries: here it must be smaller than ") + limit.data() + " mm";
      return std::nullopt;
    }
    section.poles = {feet[0], gp_Pnt(corner), feet[1]};
    section.weights = {1.0, rho / (1.0 - rho), 1.0};
    return section;
  }
  // Degree 4: the curvature at an end is 3/4 of the height of the third pole over the tangent, over the square of the second's distance.
  std::array<gp_XYZ, 2> second;
  std::array<double, 2> height{};
  for (std::size_t k = 0; k < 2; ++k) {
    const gp_XYZ towards = corner - feet[k].XYZ();
    second[k] = feet[k].XYZ() + towards * shape.depth;
    const double reach = shape.depth * towards.Modulus();
    height[k] = 4.0 / 3.0 * crossCurvature(touched[k], feet[k], gp_Vec(inward[k]), gp_Vec(towards)) * reach * reach;
  }
  gp_XYZ third(inward[0].Dot(feet[0].XYZ()) + height[0], inward[1].Dot(feet[1].XYZ()) + height[1], plane.Dot(o));
  third.Multiply(solve);
  section.poles = {feet[0], gp_Pnt(second[0]), gp_Pnt(third), gp_Pnt(second[1]), feet[1]};
  section.weights.assign(5, 1.0);
  return section;
}

gp_Pnt sectionPoint(const Section& section, double u) {
  const std::size_t degree = section.poles.size() - 1;
  gp_XYZ sum(0.0, 0.0, 0.0);
  double weight = 0.0;
  double binomial = 1.0;
  for (std::size_t j = 0; j <= degree; ++j) {
    const double basis = binomial * std::pow(u, static_cast<double>(j)) * std::pow(1.0 - u, static_cast<double>(degree - j)) * section.weights[j];
    sum += section.poles[j].XYZ() * basis;
    weight += basis;
    binomial = binomial * static_cast<double>(degree - j) / static_cast<double>(j + 1);
  }
  return {sum / weight};
}

// The sections at `params` swept along the path: each row of poles in homogeneous coordinates, and its
// weight, interpolated through the same parameters, so that the rows share their knots and each section
// at a parameter given is exact. Null when an interpolation fails.
Handle(Geom_BSplineSurface) sweptSections(const std::vector<Section>& sections, const TColStd_Array1OfReal& params) {
  const int count = params.Length();
  const int rows = static_cast<int>(sections.front().poles.size());
  const Handle(TColStd_HArray1OfReal) at = new TColStd_HArray1OfReal(1, count);
  for (int i = 1; i <= count; ++i) {
    at->SetValue(i, params(i));
  }
  std::vector<Handle(Geom_BSplineCurve)> homogeneous;
  std::vector<Handle(Geom_BSplineCurve)> weights;
  bool rational = false;
  for (int j = 0; j < rows; ++j) {
    const auto row = static_cast<std::size_t>(j);
    const Handle(TColgp_HArray1OfPnt) points = new TColgp_HArray1OfPnt(1, count);
    // A weight rides as the Y of a point whose X is the parameter, so that no two points coincide.
    const Handle(TColgp_HArray1OfPnt) weight = new TColgp_HArray1OfPnt(1, count);
    bool unit = true;
    for (int i = 1; i <= count; ++i) {
      const Section& section = sections[static_cast<std::size_t>(i - 1)];
      const double w = section.weights[row];
      unit = unit && w == 1.0;
      points->SetValue(i, gp_Pnt(section.poles[row].XYZ() * w));
      weight->SetValue(i, gp_Pnt(params(i), w, 0.0));
    }
    GeomAPI_Interpolate along(points, at, false, Precision::Confusion());
    along.Perform();
    if (!along.IsDone()) {
      return nullptr;
    }
    homogeneous.push_back(along.Curve());
    if (unit) {
      weights.emplace_back();
      continue;
    }
    GeomAPI_Interpolate scaled(weight, at, false, Precision::Confusion());
    scaled.Perform();
    if (!scaled.IsDone()) {
      return nullptr;
    }
    weights.push_back(scaled.Curve());
    rational = true;
  }
  const Handle(Geom_BSplineCurve)& model = homogeneous.front();
  const int poles = model->NbPoles();
  // Over storage of their own: the static analyser reads the arrays' allocator as a use after free.
  std::vector<gp_Pnt> netStorage(static_cast<std::size_t>(rows * poles));
  std::vector<double> weightStorage(netStorage.size(), 1.0);
  TColgp_Array2OfPnt net(netStorage.front(), 1, rows, 1, poles);
  TColStd_Array2OfReal netWeights(weightStorage.front(), 1, rows, 1, poles);
  for (int j = 0; j < rows; ++j) {
    const auto row = static_cast<std::size_t>(j);
    for (int k = 1; k <= poles; ++k) {
      const double w = weights[row].IsNull() ? 1.0 : weights[row]->Pole(k).Y();
      if (!(w > 0.0)) {
        return nullptr;
      }
      net(j + 1, k) = gp_Pnt(homogeneous[row]->Pole(k).XYZ() / w);
      netWeights(j + 1, k) = w;
    }
  }
  TColStd_Array1OfReal acrossKnots(1, 2);
  acrossKnots(1) = 0.0;
  acrossKnots(2) = 1.0;
  TColStd_Array1OfInteger acrossMults(1, 2);
  acrossMults.Init(rows);
  if (rational) {
    return new Geom_BSplineSurface(net, netWeights, acrossKnots, model->Knots(), acrossMults, model->Multiplicities(), rows - 1, model->Degree());
  }
  return new Geom_BSplineSurface(net, acrossKnots, model->Knots(), acrossMults, model->Multiplicities(), rows - 1, model->Degree());
}

// A disc square to the path at an end of a blend, wide enough to close the
// corner between the faces the ball touches there: past the line where the
// planes tangent to them at the feet of the ball meet.
TopoDS_Face capAt(const Blend& blend, std::size_t end, double radius, double widest) {
  const gp_Pnt& centre = blend.ends[end];
  const gp_Dir along(blend.directions[end]);
  const gp_Vec n0(blend.feet[end][0], centre);
  const gp_Vec n1(blend.feet[end][1], centre);
  const gp_Mat planes(n0.X(), n0.Y(), n0.Z(), n1.X(), n1.Y(), n1.Z(), along.X(), along.Y(), along.Z());
  double size = widest;
  if (std::abs(planes.Determinant()) > 1e-9 * n0.Magnitude() * n1.Magnitude()) {
    gp_XYZ apex(n0.XYZ().Dot(blend.feet[end][0].XYZ()), n1.XYZ().Dot(blend.feet[end][1].XYZ()), along.XYZ().Dot(centre.XYZ()));
    apex.Multiply(planes.Inverted());
    size = std::min(widest, 2.0 * apex.Subtracted(centre.XYZ()).Modulus() + radius);
  }
  const gp_Circ circle(gp_Ax2(centre, along), size);
  return BRepBuilderAPI_MakeFace(BRepBuilderAPI_MakeWire(BRepBuilderAPI_MakeEdge(circle).Edge()).Wire()).Face();
}

// The blend run on past its open ends by the larger of `radii`. The faces it
// ends on are cut reliably only when it crosses them: ending exactly on them,
// it is left out of the cut within the tolerance of its approximation.
TopoDS_Face prolonged(const Blend& blend, const std::array<double, 2>& radii) {
  const double length = std::max(radii[0], radii[1]);
  if (!blend.open[0] && !blend.open[1]) {
    return blend.face;
  }
  Handle(Geom_BoundedSurface) surface = Handle(Geom_BoundedSurface)::DownCast(blend.surface->Copy());
  if (surface.IsNull()) {
    return blend.face;
  }
  double u0 = 0.0;
  double u1 = 0.0;
  double v0 = 0.0;
  double v1 = 0.0;
  surface->Bounds(u0, u1, v0, v1);
  // The bounds across the path are the sections at its ends: their contacts an
  // offset from an end, and every point of an arc of the ball a radius. What
  // the pipe says of its parameters is checked so: its rule has exceptions for
  // particular surfaces.
  const auto section = [&](bool inU, double s, const gp_Pnt& end) {
    for (const double f : {0.0, 0.5, 1.0}) {
      if (f == 0.5 && !blend.circular) {
        continue;
      }
      const gp_Pnt p = inU ? surface->Value(s, v0 + (v1 - v0) * f) : surface->Value(u0 + (u1 - u0) * f, s);
      const double offset = f == 1.0 ? radii[1] : radii[0];
      if (std::abs(p.Distance(end) - offset) > 1e-3 * offset) {
        return false;
      }
    }
    return true;
  };
  for (const bool inU : {blend.alongU, !blend.alongU}) {
    const double low = inU ? u0 : v0;
    const double high = inU ? u1 : v1;
    for (const bool startsLow : {true, false}) {
      if (!section(inU, startsLow ? low : high, blend.ends[0]) || !section(inU, startsLow ? high : low, blend.ends[1])) {
        continue;
      }
      for (std::size_t end = 0; end < 2; ++end) {
        if (blend.open[end]) {
          GeomLib::ExtendSurfByLength(surface, length, 1, inU, (end == 1) == startsLow);
        }
      }
      BRepBuilderAPI_MakeFace face(surface, blendTolerance);
      return face.IsDone() ? face.Face() : blend.face;
    }
  }
  return blend.face;
}

bool parallelPlanes(const std::array<Side, 2>& sides) {
  for (const TopoDS_Face& one : sides[0].faces) {
    for (const TopoDS_Face& other : sides[1].faces) {
      BRepAdaptor_Surface a(one);
      BRepAdaptor_Surface b(other);
      if (a.GetType() != GeomAbs_Plane || b.GetType() != GeomAbs_Plane || !a.Plane().Axis().IsParallel(b.Plane().Axis(), 1e-9)) {
        return false;
      }
    }
  }
  return true;
}

std::string cannot(const std::array<double, 2>& radii) {
  std::ostringstream text;
  if (radii[0] == radii[1]) {
    text << "no ball of radius " << radii[0] << " touches both sets of faces on the sides their normals point to";
  } else {
    text << "no centre " << radii[0] << " from the first set of faces and " << radii[1] << " from the second lies on the sides their normals point to";
  }
  return text.str();
}

// For each edge of a crossing, the fraction of the length of the crossing from
// its start at a parameter of the edge; empty, with `refusal`, when the edges
// do not run in one piece. The start is the free end of least X, then Y, then
// Z; closed, the end of a piece so.
std::vector<std::function<double(double)>> fractionsAlong(const std::vector<TopoDS_Edge>& edges, const std::function<double(double)>& law, std::string& refusal) {
  struct Span {
    Handle(Geom_Curve) curve;
    double first = 0.0;
    double last = 0.0;
    double length = 0.0;
    std::array<gp_Pnt, 2> ends;
  };
  constexpr double meet = 1e-4;
  std::vector<Span> spans;
  for (const TopoDS_Edge& edge : edges) {
    Span span;
    span.curve = BRep_Tool::Curve(edge, span.first, span.last);
    span.length = GCPnts_AbscissaPoint::Length(GeomAdaptor_Curve(span.curve), span.first, span.last);
    span.ends = {span.curve->Value(span.first), span.curve->Value(span.last)};
    spans.push_back(span);
  }
  const auto lower = [](const gp_Pnt& p, const gp_Pnt& q) {
    for (int k = 1; k <= 3; ++k) {
      if (std::abs(p.Coord(k) - q.Coord(k)) > meet) {
        return p.Coord(k) < q.Coord(k);
      }
    }
    return false;
  };
  std::vector<gp_Pnt> loose;
  std::vector<gp_Pnt> all;
  for (std::size_t i = 0; i < spans.size(); ++i) {
    for (std::size_t e = 0; e < 2; ++e) {
      const gp_Pnt& end = spans[i].ends[e];
      all.push_back(end);
      bool met = spans[i].ends[0].Distance(spans[i].ends[1]) <= meet;
      for (std::size_t j = 0; j < spans.size() && !met; ++j) {
        met = j != i && (spans[j].ends[0].Distance(end) <= meet || spans[j].ends[1].Distance(end) <= meet);
      }
      if (!met) {
        loose.push_back(end);
      }
    }
  }
  const std::vector<gp_Pnt>& candidates = loose.empty() ? all : loose;
  gp_Pnt at = candidates.front();
  for (const gp_Pnt& p : candidates) {
    at = lower(p, at) ? p : at;
  }
  std::vector<std::function<double(double)>> fractions(spans.size());
  std::vector<bool> used(spans.size(), false);
  std::vector<std::pair<std::size_t, bool>> order;
  for (bool found = true; found;) {
    found = false;
    for (std::size_t i = 0; i < spans.size() && !found; ++i) {
      for (std::size_t e = 0; e < 2 && !found && !used[i]; ++e) {
        if (spans[i].ends[e].Distance(at) <= meet) {
          used[i] = true;
          found = true;
          order.emplace_back(i, e == 1);
          at = spans[i].ends[1 - e];
        }
      }
    }
  }
  if (loose.size() > 2 || order.size() != spans.size()) {
    refusal = "a rho that varies along the blend needs the blend to run in one piece";
    return {};
  }
  if (loose.empty() && std::abs(law(0.0) - law(1.0)) > 1e-9) {
    refusal = "a rho that varies round a closed blend must end with the value it starts with";
    return {};
  }
  double total = 0.0;
  for (const Span& span : spans) {
    total += span.length;
  }
  double offset = 0.0;
  for (const auto& [index, backward] : order) {
    const Span span = spans[index];
    const bool reversed = backward;
    fractions[index] = [span, reversed, offset, total](double t) {
      const double along = GCPnts_AbscissaPoint::Length(GeomAdaptor_Curve(span.curve), span.first, t);
      return std::clamp((offset + (reversed ? span.length - along : along)) / total, 0.0, 1.0);
    };
    offset += span.length;
  }
  return fractions;
}

// The blend along one edge of the crossing of the offsets, or why there is none
// there in `reason`. `fraction` gives where a parameter of the edge lies along
// the whole crossing, for a law of rho.
std::optional<Blend> blendAlong(const TopoDS_Edge& edge, const std::array<TopoDS_Face, 2>& touched, const std::array<Side, 2>& sides, const std::array<double, 2>& radii,
                               const Solid::BlendShape& shape, const std::function<double(double)>& fraction, std::string& reason) {
  const double radius = radii[0];
  double start = 0.0;
  double end = 0.0;
  const Handle(Geom_Curve) curve = BRep_Tool::Curve(edge, start, end);
  if (curve.IsNull() || !(end - start > Precision::PConfusion())) {
    return std::nullopt;
  }
  // The crossing is approximated: the centre is a radius away from the faces to its tolerance only.
  const double tolerance = std::max(10.0 * BRep_Tool::Tolerance(edge), 1e-6 * std::max({1.0, radii[0], radii[1]}));
  const Handle(Geom_TrimmedCurve) path = new Geom_TrimmedCurve(curve, start, end);
  const auto feetAt = [&](double t, std::array<gp_Pnt, 2>& feet) {
    const gp_Pnt centre = path->Value(t);
    std::array<gp_Vec, 2> normals;
    for (std::size_t k = 0; k < 2; ++k) {
      normals[k] = normalAt(touched[k], sides[k].reverse, centre, feet[k]);
      const gp_Vec towards(feet[k], centre);
      if (std::abs(towards.Magnitude() - radii[k]) > tolerance || towards.Dot(normals[k]) <= 0.0) {
        reason = "its centre is not an offset away from a face on the side its normal points to";
        return false;
      }
      if (BRepClass_FaceClassifier(touched[k], feet[k], tolerance).State() == TopAbs_OUT) {
        reason = "the ball would leave a face";
        return false;
      }
    }
    if (normals[0].IsParallel(normals[1], 1e-6)) {
      reason = "the faces are parallel where the ball touches them: a constant radius blend cannot run between them";
      return false;
    }
    return true;
  };
  Blend blend;
  blend.touched = touched;
  int count = firstSamples;
  for (;; count = 2 * count - 1) {
    std::array<TColgp_Array1OfPnt, 2> feet = {TColgp_Array1OfPnt(1, count), TColgp_Array1OfPnt(1, count)};
    TColStd_Array1OfReal params(1, count);
    for (int i = 1; i <= count; ++i) {
      params(i) = start + (end - start) * (i - 1) / (count - 1);
      std::array<gp_Pnt, 2> at;
      if (!feetAt(params(i), at)) {
        return std::nullopt;
      }
      feet[0](i) = at[0];
      feet[1](i) = at[1];
    }
    for (std::size_t k = 0; k < 2; ++k) {
      GeomAPI_PointsToBSpline fit(feet[k], params, 3, 8, GeomAbs_C2, fitTolerance / 10.0);
      if (!fit.IsDone()) {
        reason = "the curve where the ball touches a face could not be followed";
        return std::nullopt;
      }
      blend.contacts[k] = fit.Curve();
    }
    double worst = 0.0;
    for (int i = 1; i < count; ++i) {
      const double t = (params(i) + params(i + 1)) / 2.0;
      std::array<gp_Pnt, 2> at;
      if (!feetAt(t, at)) {
        return std::nullopt;
      }
      for (std::size_t k = 0; k < 2; ++k) {
        worst = std::max(worst, blend.contacts[k]->Value(t).Distance(at[k]));
      }
    }
    if (worst <= fitTolerance) {
      break;
    }
    if (count >= mostSamples) {
      std::ostringstream text;
      text << "the curve where the ball touches a face strays from it by " << worst;
      reason = text.str();
      return std::nullopt;
    }
  }
  for (int i = 0; i < count; ++i) {
    const gp_Pnt centre = path->Value(start + (end - start) * i / (count - 1));
    for (std::size_t k = 0; k < 2; ++k) {
      for (const TopoDS_Face& face : sides[k].faces) {
        if (!face.IsSame(touched[0]) && !face.IsSame(touched[1]) && clearance(centre, face) < radii[k] - tolerance) {
          reason = "the ball would cut into another face of the sets";
          return std::nullopt;
        }
      }
    }
  }
  if (shape.kind == Solid::BlendShape::Kind::Circular) {
    GeomFill_Pipe pipe(path, blend.contacts[0], blend.contacts[1], radius);
    pipe.Perform(1e-7, false);
    if (!pipe.IsDone() || pipe.Surface().IsNull()) {
      reason = "the surface of the blend could not be built";
      return std::nullopt;
    }
    blend.surface = pipe.Surface();
    blend.alongU = !pipe.ExchangeUV();
  } else {
    const auto sectionAt = [&](double t) -> std::optional<Section> {
      std::array<gp_Pnt, 2> at;
      const double rho = shape.rhoLaw && fraction ? shape.rhoLaw(fraction(t)) : shape.conic.rho;
      return feetAt(t, at) ? sectionOf(shape, path->Value(t), at, touched, radii, rho, reason) : std::nullopt;
    };
    Handle(Geom_BSplineSurface) swept;
    for (int samples = count;; samples = 2 * samples - 1) {
      TColStd_Array1OfReal params(1, samples);
      std::vector<Section> sections;
      for (int i = 1; i <= samples; ++i) {
        params(i) = start + (end - start) * (i - 1) / (samples - 1);
        auto made = sectionAt(params(i));
        if (!made) {
          return std::nullopt;
        }
        sections.push_back(std::move(*made));
      }
      swept = sweptSections(sections, params);
      if (swept.IsNull()) {
        reason = "the surface of the blend could not be built";
        return std::nullopt;
      }
      double worst = 0.0;
      for (int i = 1; i < samples; ++i) {
        const double t = (params(i) + params(i + 1)) / 2.0;
        const auto exact = sectionAt(t);
        if (!exact) {
          return std::nullopt;
        }
        for (const double u : {0.0, 0.25, 0.5, 0.75, 1.0}) {
          worst = std::max(worst, swept->Value(u, t).Distance(sectionPoint(*exact, u)));
        }
      }
      if (worst <= fitTolerance) {
        break;
      }
      if (samples >= mostSamples) {
        std::ostringstream text;
        text << "the surface of the blend strays from its sections by " << worst;
        reason = text.str();
        return std::nullopt;
      }
    }
    blend.surface = swept;
    blend.alongU = false;
    blend.circular = false;
    blend.contacts = {swept->UIso(0.0), swept->UIso(1.0)};
  }
  BRepBuilderAPI_MakeFace face(blend.surface, blendTolerance);
  if (!face.IsDone()) {
    reason = "the surface of the blend gives no face";
    return std::nullopt;
  }
  blend.face = face.Face();
  blend.centre = path->Value((start + end) / 2.0);
  blend.ends = {path->Value(start), path->Value(end)};
  blend.directions = {path->DN(start, 1), path->DN(end, 1)};
  for (std::size_t k = 0; k < 2; ++k) {
    blend.feet[0][k] = blend.contacts[k]->Value(start);
    blend.feet[1][k] = blend.contacts[k]->Value(end);
  }
  return blend;
}

struct Attempt {
  std::vector<Blend> blends;
  std::string refusal;
};

// The blends between the sides with their normals as `sides` turns them.
Attempt blendsBetween(const std::array<Side, 2>& sides, const std::array<double, 2>& radii, const Solid::BlendShape& shape) {
  Attempt attempt;
  std::array<TopoDS_Compound, 2> offsets;
  std::array<std::vector<std::pair<TopoDS_Shape, TopoDS_Face>>, 2> origins;
  BRep_Builder builder;
  for (std::size_t k = 0; k < 2; ++k) {
    builder.MakeCompound(offsets[k]);
    for (const TopoDS_Face& face : sides[k].faces) {
      BRepOffsetAPI_MakeOffsetShape maker;
      maker.PerformBySimple(face, sides[k].reverse ? -radii[k] : radii[k]);
      if (!maker.IsDone() || maker.Shape().IsNull()) {
        attempt.refusal = "a face of the blend cannot be offset by its radius";
        return attempt;
      }
      for (TopExp_Explorer offset(maker.Shape(), TopAbs_FACE); offset.More(); offset.Next()) {
        builder.Add(offsets[k], offset.Current());
        origins[k].emplace_back(offset.Current(), face);
      }
    }
  }
  const auto originOf = [&](std::size_t k, const TopoDS_Shape& offset) -> const TopoDS_Face* {
    for (const auto& [shape, face] : origins[k]) {
      if (shape.IsSame(offset)) {
        return &face;
      }
    }
    return nullptr;
  };
  BRepAlgoAPI_Section section(offsets[0], offsets[1], false);
  section.Approximation(true);
  section.ComputePCurveOn1(true);
  section.ComputePCurveOn2(true);
  section.Build();
  if (!section.IsDone()) {
    attempt.refusal = "the offsets of the faces of the blend could not be intersected";
    return attempt;
  }
  std::vector<TopoDS_Edge> edges;
  std::vector<std::array<TopoDS_Face, 2>> touched;
  for (TopExp_Explorer explorer(section.Shape(), TopAbs_EDGE); explorer.More(); explorer.Next()) {
    const TopoDS_Edge& edge = TopoDS::Edge(explorer.Current());
    TopoDS_Shape on1;
    TopoDS_Shape on2;
    if (BRep_Tool::Degenerated(edge) || !section.HasAncestorFaceOn1(edge, on1) || !section.HasAncestorFaceOn2(edge, on2)) {
      continue;
    }
    const TopoDS_Face* first = originOf(0, on1);
    const TopoDS_Face* second = originOf(1, on2);
    if (first == nullptr || second == nullptr) {
      continue;
    }
    edges.push_back(edge);
    touched.push_back({*first, *second});
  }
  std::vector<std::function<double(double)>> fractions(edges.size());
  if (shape.rhoLaw && !edges.empty()) {
    fractions = fractionsAlong(edges, shape.rhoLaw, attempt.refusal);
    if (fractions.empty()) {
      return attempt;
    }
  }
  std::string reason;
  for (std::size_t i = 0; i < edges.size(); ++i) {
    if (auto blend = blendAlong(edges[i], touched[i], sides, radii, shape, fractions[i], reason)) {
      attempt.blends.push_back(std::move(*blend));
    }
  }
  if (attempt.blends.empty()) {
    attempt.refusal = reason.empty() && parallelPlanes(sides) ? "the faces are parallel: a constant radius blend cannot run between them"
                                                              : cannot(radii) + (reason.empty() ? "" : ": " + reason);
  }
  for (std::size_t b = 0; b < attempt.blends.size(); ++b) {
    for (std::size_t e = 0; e < 2; ++e) {
      for (std::size_t other = 0; other < attempt.blends.size(); ++other) {
        for (std::size_t f = 0; f < 2; ++f) {
          if ((other != b || f != e) && attempt.blends[b].ends[e].Distance(attempt.blends[other].ends[f]) <= sewTolerance) {
            attempt.blends[b].open[e] = false;
          }
        }
      }
    }
  }
  return attempt;
}

// A point inside a face, away from its boundary when the face allows.
gp_Pnt insideOf(const TopoDS_Face& face) {
  double u0 = 0.0;
  double u1 = 0.0;
  double v0 = 0.0;
  double v1 = 0.0;
  BRepTools::UVBounds(face, u0, u1, v0, v1);
  const BRepAdaptor_Surface surface(face);
  for (const double a : {0.5, 0.3, 0.7, 0.1, 0.9}) {
    for (const double b : {0.5, 0.3, 0.7, 0.1, 0.9}) {
      const gp_Pnt2d uv(u0 + (u1 - u0) * a, v0 + (v1 - v0) * b);
      if (BRepClass_FaceClassifier(face, uv, 1e-9).State() == TopAbs_IN) {
        return surface.Value(uv.X(), uv.Y());
      }
    }
  }
  return toPnt(centroid(face));
}

// Whether a piece of a face of side `k` lies between where the ball touches it and the other side.
bool beyondContact(const TopoDS_Face& piece, const TopoDS_Face& origin, std::size_t k, bool reverse, const std::vector<Blend>& blends) {
  const gp_Pnt inside = insideOf(piece);
  double nearest = std::numeric_limits<double>::infinity();
  bool beyond = false;
  for (const Blend& blend : blends) {
    if (!blend.touched[k].IsSame(origin)) {
      continue;
    }
    GeomAPI_ProjectPointOnCurve projector(inside, blend.contacts[k]);
    if (projector.NbPoints() == 0 || projector.LowerDistance() >= nearest) {
      continue;
    }
    nearest = projector.LowerDistance();
    const double t = projector.LowerDistanceParameter();
    const gp_Pnt contact = blend.contacts[k]->Value(t);
    gp_Pnt foot;
    const gp_Vec normal = normalAt(origin, reverse, contact, foot);
    gp_Vec across(contact, blend.contacts[1 - k]->Value(t));
    across -= normal * across.Dot(normal);
    beyond = gp_Vec(contact, inside).Dot(across) > 0.0;
  }
  return beyond;
}

void sewnWhole(BRepBuilderAPI_Sewing& sewing, int count, TopoDS_Shape& shell) {
  sewing.Perform();
  const TopoDS_Shape sewed = sewing.SewedShape();
  std::vector<TopoDS_Shape> shells;
  for (TopExp_Explorer explorer(sewed, TopAbs_SHELL); !sewed.IsNull() && explorer.More(); explorer.Next()) {
    shells.push_back(explorer.Current());
  }
  if (shells.size() != 1 || countSubshapes(shells.front(), TopAbs_FACE) != count) {
    throw std::runtime_error("the blend does not join the faces it touches into one body");
  }
  shell = shells.front();
}

// The blend faces as a sheet body: those that meet sewn, those apart in shells of their own.
TopoDS_Shape sheetOf(const std::vector<Blend>& blends) {
  BRep_Builder builder;
  std::vector<TopoDS_Shape> shells;
  // Sewn even alone: a blend round a closed path is sewn to itself.
  BRepBuilderAPI_Sewing sewing(sewTolerance);
  for (const Blend& blend : blends) {
    sewing.Add(blend.face);
  }
  sewing.Perform();
  const TopoDS_Shape sewed = sewing.SewedShape();
  for (TopExp_Explorer explorer(sewed, TopAbs_SHELL); explorer.More(); explorer.Next()) {
    shells.push_back(explorer.Current());
  }
  for (TopExp_Explorer explorer(sewed, TopAbs_FACE, TopAbs_SHELL); explorer.More(); explorer.Next()) {
    TopoDS_Shell shell;
    builder.MakeShell(shell);
    builder.Add(shell, explorer.Current());
    shells.push_back(shell);
  }
  const TopoDS_Shape sheet = compoundOf(shells);
  if (countSubshapes(sheet, TopAbs_FACE) != static_cast<int>(blends.size())) {
    throw std::runtime_error("the blend faces could not be gathered into a sheet");
  }
  return sheet;
}

// A shell held as sheets are, or the solid it encloses.
TopoDS_Shape bodyOfShell(const TopoDS_Shape& shell) {
  if (BRep_Tool::IsClosed(shell)) {
    return outwardSolid(shell);
  }
  return compoundOf({shell});
}

TopoDS_Shape sewingImage(const BRepBuilderAPI_Sewing& sewing, const TopoDS_Shape& face) {
  if (sewing.IsModifiedSubShape(face)) {
    return sewing.ModifiedSubShape(face);
  }
  return sewing.IsModified(face) ? sewing.Modified(face) : face;
}

// Whether a face of `piece` other than a blend face lies on a face of `faces`.
bool touches(const TopoDS_Shape& piece, const std::vector<TopoDS_Face>& faces, const TopTools_IndexedMapOfShape& blendFaces) {
  for (TopExp_Explorer face(piece, TopAbs_FACE); face.More(); face.Next()) {
    if (blendFaces.Contains(face.Current())) {
      continue;
    }
    const gp_Pnt inside = insideOf(TopoDS::Face(face.Current()));
    for (const TopoDS_Face& own : faces) {
      if (clearance(inside, own) <= 10.0 * sewTolerance) {
        return true;
      }
    }
  }
  return false;
}

std::vector<TopoDS_Shape> imagesOf(const TopTools_ListOfShape& modified, const TopoDS_Shape& shape) {
  return modified.IsEmpty() ? std::vector<TopoDS_Shape>{shape} : facesOf(modified);
}

}  // namespace

Solid Solid::faceBlended(const BlendFaces& first, const BlendFaces& second, double radius, bool trim, const std::string& prefix) {
  return faceBlended(first, second, radius, trim, prefix, BlendShape{});
}

Solid Solid::faceBlended(const BlendFaces& first, const BlendFaces& second, double radius, bool trim, const std::string& prefix, const BlendShape& shape) {
  const bool conic = shape.kind == BlendShape::Kind::Conic;
  const bool fromCenter = conic && shape.conic.method == ConicSection::Method::CenterAndRho;
  if (!fromCenter && !(radius > 0.0)) {
    throw std::invalid_argument("the radius of a blend must be strictly positive");
  }
  if (conic && shape.conic.method != ConicSection::Method::BoundaryAndRho && !(shape.conic.centerRadius > 0.0)) {
    throw std::invalid_argument("the center radius of a blend must be strictly positive");
  }
  const bool asymmetric = shape.secondOffset > 0.0;
  if (asymmetric && !(shape.kind == BlendShape::Kind::Curvature || (conic && shape.conic.method == ConicSection::Method::BoundaryAndRho))) {
    throw std::invalid_argument("an asymmetric blend is a conic by offsets and rho, or curvature continuous");
  }
  if (shape.rhoLaw && !(conic && shape.conic.method == ConicSection::Method::BoundaryAndRho)) {
    throw std::invalid_argument("a rho that varies along the blend is of a conic by boundary radius or offsets and rho");
  }
  if (conic && !shape.rhoLaw && shape.conic.method != ConicSection::Method::BoundaryAndCenter && !(shape.conic.rho > 0.0 && shape.conic.rho < 1.0)) {
    throw std::invalid_argument("rho must lie strictly between 0 and 1");
  }
  if (shape.kind == BlendShape::Kind::Curvature && !(shape.depth > 0.0 && shape.depth < 1.0)) {
    throw std::invalid_argument("the depth of a blend must lie strictly between 0 and 1");
  }
  if (first.faces.empty() || second.faces.empty()) {
    throw std::invalid_argument("select the faces of both sides of the blend");
  }
  return guarded("faceBlend", [&] {
    std::array<Side, 2> sides;
    std::array<const BlendFaces*, 2> given = {&first, &second};
    for (std::size_t k = 0; k < 2; ++k) {
      for (const std::uint32_t id : given[k]->faces) {
        sides[k].faces.push_back(faceById(given[k]->body->impl_->shape, id));
      }
    }
    for (const TopoDS_Face& one : sides[0].faces) {
      for (const TopoDS_Face& other : sides[1].faces) {
        if (one.IsSame(other)) {
          throw std::invalid_argument("a face cannot be on both sides of a blend");
        }
      }
    }
    // Bit k of a way turns the normals of side k from those of its faces.
    std::array<Attempt, 4> attempts;
    unsigned way = 0;
    const auto attempt = [&](const std::array<double, 2>& ball, const BlendShape& section) {
      std::vector<unsigned> fitting;
      for (unsigned each = 0; each < 4; ++each) {
        std::array<Side, 2> turned = sides;
        turned[0].reverse = (each & 1U) != 0;
        turned[1].reverse = (each & 2U) != 0;
        attempts[each] = blendsBetween(turned, ball, section);
        if (!attempts[each].blends.empty()) {
          fitting.push_back(each);
        }
      }
      const unsigned inferred = fitting.size() == 1 ? fitting.front() : 0U;
      way = inferred ^ (first.reverse ? 1U : 0U) ^ (second.reverse ? 2U : 0U);
      if (attempts[way].blends.empty()) {
        throw std::runtime_error(attempts[way].refusal + (fitting.empty() ? "" : "; a ball fits on another side of the faces: try Reverse Direction"));
      }
    };
    if (fromCenter) {
      // The boundary radius follows from the angle between the faces at the middle of the first blend,
      // which on curved faces moves with the radius.
      radius = shape.conic.centerRadius;
      for (int pass = 0; pass < 30; ++pass) {
        attempt({radius, radius}, BlendShape{});
        const Blend& probe = attempts[way].blends.front();
        const double t = (probe.contacts[0]->FirstParameter() + probe.contacts[0]->LastParameter()) / 2.0;
        const double halfChord = probe.contacts[0]->Value(t).Distance(probe.contacts[1]->Value(t)) / (2.0 * radius);
        const double sine = std::sqrt(std::max(0.0, 1.0 - halfChord * halfChord));
        const double next = shape.conic.centerRadius / ((1.0 - shape.conic.rho) * (1.0 + sine));
        const bool settled = std::abs(next - radius) <= 1e-9 * next;
        radius = next;
        if (settled) {
          break;
        }
      }
    }
    const std::array<double, 2> radii = {radius, asymmetric ? shape.secondOffset : radius};
    // The side is found by the circular blend, whose contacts the other symmetric shapes share; an
    // asymmetric section has no circular blend, and is tried itself.
    attempt(radii, asymmetric ? shape : BlendShape{});
    if (shape.kind != BlendShape::Kind::Circular && !asymmetric) {
      std::array<Side, 2> turned = sides;
      turned[0].reverse = (way & 1U) != 0;
      turned[1].reverse = (way & 2U) != 0;
      attempts[way] = blendsBetween(turned, radii, shape);
      if (attempts[way].blends.empty()) {
        throw std::runtime_error(attempts[way].refusal);
      }
    }
    sides[0].reverse = (way & 1U) != 0;
    sides[1].reverse = (way & 2U) != 0;
    const std::vector<Blend> blends = std::move(attempts[way].blends);
    auto impl = std::make_unique<Impl>();
    FaceNaming naming;
    const std::string blendName = prefix + ":face";

    if (!trim) {
      impl->shape = sheetOf(blends);
    } else {
      const bool sheets = first.body->sheet() && second.body->sheet();
      if (!sheets && first.body != second.body) {
        throw std::invalid_argument("a blend between faces of two bodies that are not both sheets cannot be trimmed: leave it untrimmed");
      }
      const Solid& body = *first.body;
      if (!sheets) {
        // A solid: the blend cuts off the corner between the sides, or, when its
        // centre lies outside, cuts it off the space around the solid to be added.
        const TopoDS_Shape solid = soleSolid(body.impl_->shape, "the blend cannot be trimmed into the body");
        const auto inside = [&](const TopoDS_Shape& shape, const gp_Pnt& point) { return BRepClass3d_SolidClassifier(shape, point, 1e-7).State() == TopAbs_IN; };
        const bool removes = inside(solid, blends.front().centre);
        for (const Blend& blend : blends) {
          if (inside(solid, blend.centre) != removes) {
            throw std::invalid_argument("these blends would take material off the body in one place and add it in another: blend each corner apart, or leave the blend untrimmed");
          }
        }
        Bnd_Box box;
        BRepBndLib::Add(solid, box);
        const double reach = std::max(radii[0], radii[1]);
        box.Enlarge(4.0 * reach + 1.0);
        const double widest = box.CornerMin().Distance(box.CornerMax());
        TopoDS_Shape target = solid;
        if (!removes) {
          BRepAlgoAPI_Cut around(BRepPrimAPI_MakeBox(box.CornerMin(), box.CornerMax()).Shape(), solid);
          if (!around.IsDone()) {
            throw std::runtime_error("the space around the body could not be worked out");
          }
          target = around.Shape();
        }
        BRepAlgoAPI_Splitter splitter;
        TopTools_ListOfShape arguments;
        arguments.Append(target);
        TopTools_ListOfShape tools;
        std::vector<TopoDS_Shape> blendTools;
        std::vector<TopoDS_Shape> caps;
        // Sewn, the blends that meet end to end, or a blend round a closed path
        // with itself, leave no slit between them for the space to leak through.
        BRepBuilderAPI_Sewing joined(sewTolerance);
        for (const Blend& blend : blends) {
          joined.Add(prolonged(blend, radii));
        }
        joined.Perform();
        for (TopExp_Explorer face(joined.SewedShape(), TopAbs_FACE); face.More(); face.Next()) {
          tools.Append(face.Current());
          blendTools.push_back(face.Current());
          for (TopExp_Explorer edge(face.Current(), TopAbs_EDGE); edge.More(); edge.Next()) {
            tools.Append(edge.Current());
          }
        }
        for (const Blend& blend : blends) {
          for (std::size_t end = 0; end < 2 && !removes; ++end) {
            // The space around the solid has no faces where the blend ends.
            if (blend.open[end]) {
              caps.push_back(capAt(blend, end, reach, widest));
              tools.Append(caps.back());
            }
          }
        }
        splitter.SetArguments(arguments);
        splitter.SetTools(tools);
        splitter.SetFuzzyValue(sewTolerance);
        splitter.Build();
        if (!splitter.IsDone()) {
          throw std::runtime_error("the blend could not cut the body");
        }
        TopTools_IndexedMapOfShape blendFaces;
        for (const TopoDS_Shape& tool : blendTools) {
          for (const TopoDS_Shape& image : imagesOf(splitter.Modified(tool), tool)) {
            blendFaces.Add(image);
          }
        }
        std::vector<TopoDS_Shape> kept;
        std::vector<TopoDS_Shape> corners;
        for (const TopoDS_Shape& piece : solidsOf(splitter.Shape())) {
          if (inside(piece, blends.front().centre)) {
            kept.push_back(piece);
            continue;
          }
          bool bounded = false;
          for (TopExp_Explorer face(piece, TopAbs_FACE); face.More() && !bounded; face.Next()) {
            bounded = blendFaces.Contains(face.Current());
          }
          if (!bounded || !touches(piece, sides[0].faces, blendFaces) || !touches(piece, sides[1].faces, blendFaces)) {
            throw std::runtime_error("the blend would cut off more than the corner between the sets: a face beyond its ends stands within a radius of them");
          }
          corners.push_back(piece);
        }
        if (kept.size() != 1 || corners.empty() || !std::all_of(blends.begin(), blends.end(), [&](const Blend& blend) { return inside(kept.front(), blend.centre); })) {
          throw std::runtime_error("the blend does not cut the corner off the body: its ends do not reach the faces around it");
        }
        TopTools_IndexedMapOfShape faces;
        TopExp::MapShapes(solid, TopAbs_FACE, faces);
        if (removes) {
          impl->shape = kept.front();
          for (int id = 1; id <= faces.Extent(); ++id) {
            naming.bind(imagesOf(splitter.Modified(faces(id)), faces(id)), body.impl_->faceNames[static_cast<std::size_t>(id) - 1]);
          }
          naming.keepOnly(impl->shape);
        } else {
          BRepAlgoAPI_Fuse fuse(solid, compoundOf(corners));
          if (!fuse.IsDone()) {
            throw std::runtime_error("the blend could not be added to the body");
          }
          // Faces merge across the edges of the corners only: elsewhere two coplanar
          // faces of the body keep their own names.
          TopTools_MapOfShape fromCorners;
          for (const TopoDS_Shape& corner : corners) {
            for (TopExp_Explorer face(corner, TopAbs_FACE); face.More(); face.Next()) {
              for (const TopoDS_Shape& image : imagesOf(fuse.Modified(face.Current()), face.Current())) {
                fromCorners.Add(image);
              }
            }
          }
          TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
          TopExp::MapShapesAndAncestors(fuse.Shape(), TopAbs_EDGE, TopAbs_FACE, edgeFaces);
          TopTools_MapOfShape keep;
          for (int i = 1; i <= edgeFaces.Extent(); ++i) {
            const TopTools_ListOfShape& around = edgeFaces(i);
            if (std::none_of(around.begin(), around.end(), [&](const TopoDS_Shape& face) { return fromCorners.Contains(face); })) {
              keep.Add(edgeFaces.FindKey(i));
            }
          }
          ShapeUpgrade_UnifySameDomain unifier(fuse.Shape(), true, true, false);
          unifier.KeepShapes(keep);
          unifier.Build();
          impl->shape = soleSolid(unifier.Shape(), "the blend added to the body");
          const auto history = unifier.History();
          const auto finalImages = [&](const TopoDS_Shape& face) {
            std::vector<TopoDS_Shape> images;
            for (const TopoDS_Shape& piece : imagesOf(fuse.Modified(face), face)) {
              if (history->IsRemoved(piece)) {
                continue;
              }
              const TopTools_ListOfShape& unified = history->Modified(piece);
              if (unified.IsEmpty()) {
                images.push_back(piece);
              }
              for (const TopoDS_Shape& image : unified) {
                images.push_back(image);
              }
            }
            return images;
          };
          for (int id = 1; id <= faces.Extent(); ++id) {
            naming.bind(finalImages(faces(id)), body.impl_->faceNames[static_cast<std::size_t>(id) - 1]);
          }
          // A cap left a face of its own, not merged into a face of the body.
          for (std::size_t cap = 0; cap < caps.size(); ++cap) {
            std::vector<TopoDS_Shape> images;
            for (const TopoDS_Shape& piece : imagesOf(splitter.Modified(caps[cap]), caps[cap])) {
              for (const TopoDS_Shape& image : finalImages(piece)) {
                images.push_back(image);
              }
            }
            naming.bind(images, prefix + ":end:" + std::to_string(cap + 1));
          }
          naming.keepOnly(impl->shape);
        }
      } else {
        std::vector<const Solid*> bodies = {first.body};
        if (second.body != first.body) {
          bodies.push_back(second.body);
        }
        BRepAlgoAPI_Splitter splitter;
        TopTools_ListOfShape arguments;
        for (const Solid* sheet : bodies) {
          arguments.Append(sheet->impl_->shape);
        }
        TopTools_ListOfShape tools;
        for (const Blend& blend : blends) {
          for (const Handle(Geom_Curve)& contact : blend.contacts) {
            tools.Append(BRepBuilderAPI_MakeEdge(contact).Edge());
          }
        }
        splitter.SetArguments(arguments);
        splitter.SetTools(tools);
        splitter.SetFuzzyValue(sewTolerance);
        splitter.Build();
        if (!splitter.IsDone()) {
          throw std::runtime_error("the faces could not be cut where the ball touches them");
        }
        const auto sideOf = [&](const TopoDS_Shape& face) -> int {
          for (std::size_t k = 0; k < 2; ++k) {
            for (const TopoDS_Face& own : sides[k].faces) {
              if (own.IsSame(face)) {
                return static_cast<int>(k);
              }
            }
          }
          return -1;
        };
        BRepBuilderAPI_Sewing sewing(sewTolerance);
        std::vector<std::pair<TopoDS_Shape, std::string>> named;
        for (const Solid* sheet : bodies) {
          TopTools_IndexedMapOfShape faces;
          TopExp::MapShapes(sheet->impl_->shape, TopAbs_FACE, faces);
          for (int id = 1; id <= faces.Extent(); ++id) {
            const TopTools_ListOfShape& images = splitter.Modified(faces(id));
            const int k = sideOf(faces(id));
            const bool touched = k >= 0 && std::any_of(blends.begin(), blends.end(), [&](const Blend& blend) {
                                   return blend.touched[static_cast<std::size_t>(k)].IsSame(faces(id));
                                 });
            if (touched && images.Extent() < 2) {
              throw std::runtime_error("the ball does not run across a face it touches, so it cannot trim it: leave the blend untrimmed");
            }
            for (const TopoDS_Shape& piece : imagesOf(images, faces(id))) {
              if (touched && beyondContact(TopoDS::Face(piece), TopoDS::Face(faces(id)), static_cast<std::size_t>(k), sides[static_cast<std::size_t>(k)].reverse, blends)) {
                continue;
              }
              sewing.Add(piece);
              named.emplace_back(piece, sheet->impl_->faceNames[static_cast<std::size_t>(id) - 1]);
            }
          }
        }
        for (const Blend& blend : blends) {
          sewing.Add(blend.face);
        }
        TopoDS_Shape shell;
        sewnWhole(sewing, static_cast<int>(named.size() + blends.size()), shell);
        impl->shape = bodyOfShell(shell);
        std::map<std::string, std::vector<TopoDS_Shape>> byName;
        for (const auto& [piece, name] : named) {
          byName[name].push_back(sewingImage(sewing, piece));
        }
        for (const auto& [name, pieces] : byName) {
          naming.bind(pieces, name);
        }
      }
    }
    if (!BRepCheck_Analyzer(impl->shape).IsValid()) {
      throw std::runtime_error("the blend gives an invalid body");
    }
    bindRemaining(impl->shape, blendName, naming);
    impl->faceNames = naming.inOrder(impl->shape, prefix + ":");
    return Solid(std::move(impl));
  });
}

}  // namespace kernel
