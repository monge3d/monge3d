// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "kernel_internal.hpp"
#include <TColgp_Array1OfPnt.hxx>
#include <TColStd_Array1OfReal.hxx>
#include <TColStd_Array1OfInteger.hxx>
#include <Geom_BSplineCurve.hxx>
#include <Geom_BezierCurve.hxx>
#include "markers.hpp"

#include <BRepAlgoAPI_Section.hxx>
#include <BRepBuilderAPI_Copy.hxx>
#include <BRepLib.hxx>
#include <BRepTools.hxx>
#include <TopoDS_Iterator.hxx>
#include <BRepOffsetAPI_MakeOffset.hxx>
#include <BRepOffsetAPI_NormalProjection.hxx>
#include <BRepProj_Projection.hxx>
#include <GCPnts_TangentialDeflection.hxx>
#include <Geom2dAPI_InterCurveCurve.hxx>
#include <Geom2d_Circle.hxx>
#include <Geom2d_Line.hxx>
#include <Geom2d_OffsetCurve.hxx>
#include <Geom2d_TrimmedCurve.hxx>
#include <GeomAPI.hxx>
#include <GeomAPI_IntCS.hxx>
#include <GeomAPI_Interpolate.hxx>
#include <GeomAPI_ProjectPointOnCurve.hxx>
#include <GeomAdaptor_Curve.hxx>
#include <GeomConvert_ApproxCurve.hxx>
#include <GeomProjLib.hxx>
#include <Geom_CylindricalSurface.hxx>
#include <Geom_OffsetCurve.hxx>
#include <Geom_Plane.hxx>
#include <Geom_TrimmedCurve.hxx>
#include <TColStd_HArray1OfBoolean.hxx>
#include <TColgp_Array1OfVec.hxx>
#include <TColgp_HArray1OfPnt.hxx>

namespace kernel {

using namespace detail;

namespace {

// Two ends of edges closer than this are one vertex.
constexpr double sameVertex = 1e-7;
// A point further than this from a plane is not in it.
constexpr double offPlane = 1e-6;
constexpr double degree = std::numbers::pi / 180.0;

struct Trimmed {
  Handle(Geom_Curve) curve;
  double first = 0.0;
  double last = 0.0;
};

Trimmed geometryOf(const TopoDS_Edge& edge) {
  Trimmed trimmed;
  trimmed.curve = BRep_Tool::Curve(edge, trimmed.first, trimmed.last);
  if (trimmed.curve.IsNull()) {
    throw std::runtime_error("an edge has no curve in space");
  }
  return trimmed;
}

// Appends '#' and a rank, in the order given, to the names that several entries share.
void rankDuplicates(std::vector<std::string>& names) {
  std::map<std::string, std::vector<std::size_t>> sharing;
  for (std::size_t k = 0; k < names.size(); ++k) {
    sharing[names[k]].push_back(k);
  }
  for (const auto& [name, places] : sharing) {
    if (places.size() < 2) {
      continue;
    }
    for (std::size_t rank = 0; rank < places.size(); ++rank) {
      names[places[rank]] = name + "#" + std::to_string(rank + 1);
    }
  }
}

std::shared_ptr<const Curve::Impl> assemble(const std::vector<TopoDS_Edge>& raw, std::vector<std::string> names,
                                            const std::optional<Frame>& support) {
  auto impl = std::make_shared<Curve::Impl>();
  impl->support = support;
  std::vector<gp_Pnt> places;
  const auto vertexAt = [&](const gp_Pnt& point) {
    for (std::size_t k = 0; k < places.size(); ++k) {
      if (places[k].Distance(point) < sameVertex) {
        return k;
      }
    }
    places.push_back(point);
    impl->vertices.push_back(BRepBuilderAPI_MakeVertex(point).Vertex());
    return places.size() - 1;
  };
  for (const TopoDS_Edge& edge : raw) {
    const Trimmed geometry = geometryOf(edge);
    if (!(lengthOf(GeomAdaptor_Curve(geometry.curve, geometry.first, geometry.last)) > sameVertex)) {
      throw std::invalid_argument("a curve has no length");
    }
    const std::size_t from = vertexAt(geometry.curve->Value(geometry.first));
    const std::size_t to = vertexAt(geometry.curve->Value(geometry.last));
    BRepBuilderAPI_MakeEdge maker(geometry.curve, impl->vertices[from], impl->vertices[to], geometry.first, geometry.last);
    if (!maker.IsDone()) {
      throw std::runtime_error("an edge of the curve could not be built");
    }
    impl->edges.push_back(maker.Edge());
    impl->edgeEnds.push_back({from, to});
  }
  if (impl->edges.empty()) {
    throw std::invalid_argument("the curve has no edge");
  }
  rankDuplicates(names);
  impl->edgeNames = std::move(names);

  for (std::size_t vertex = 0; vertex < impl->vertices.size(); ++vertex) {
    std::set<std::string> met;
    std::size_t ends = 0;
    bool starts = false;
    for (std::size_t edge = 0; edge < impl->edges.size(); ++edge) {
      const auto& [from, to] = impl->edgeEnds[edge];
      if (from == vertex || to == vertex) {
        met.insert(impl->edgeNames[edge]);
        ends += (from == vertex ? 1 : 0) + (to == vertex ? 1 : 0);
        starts = from == vertex;
      }
    }
    if (met.size() == 1) {
      impl->vertexNames.push_back((starts || ends == 2 ? "start(" : "end(") + *met.begin() + ")");
    } else {
      impl->vertexNames.push_back("vertex(" + joined(met) + ")");
    }
  }
  rankDuplicates(impl->vertexNames);
  return impl;
}

const TopoDS_Edge& edgeOf(const Curve::Impl& curve, std::uint32_t id) {
  if (id < 1 || id > curve.edges.size()) {
    throw std::invalid_argument("unknown edge " + std::to_string(id) + " of the curve");
  }
  return curve.edges[id - 1];
}

TopoDS_Shape compoundOfEdges(const Curve::Impl& curve) {
  BRep_Builder builder;
  TopoDS_Compound compound;
  builder.MakeCompound(compound);
  for (const TopoDS_Edge& edge : curve.edges) {
    builder.Add(compound, edge);
  }
  return compound;
}

std::vector<gp_Pnt> samplesOf(const Curve::Impl& curve) {
  std::vector<gp_Pnt> points;
  for (const TopoDS_Edge& edge : curve.edges) {
    const BRepAdaptor_Curve adaptor(edge);
    const int steps = adaptor.GetType() == GeomAbs_Line ? 1 : 12;
    for (int k = 0; k <= steps; ++k) {
      points.push_back(adaptor.Value(adaptor.FirstParameter() + (adaptor.LastParameter() - adaptor.FirstParameter()) * k / steps));
    }
  }
  return points;
}

Curve::Place placeAt(const BRepAdaptor_Curve& curve, double parameter) {
  gp_Pnt point;
  gp_Vec first;
  gp_Vec second;
  curve.D2(parameter, point, first, second);
  if (first.Magnitude() < 1e-12) {
    throw std::runtime_error("the curve has no tangent at that point");
  }
  const gp_Vec tangent = first.Normalized();
  gp_Vec bend = second - tangent * second.Dot(tangent);
  Curve::Place place;
  place.point = toArray(point.XYZ());
  place.tangent = toArray(tangent.XYZ());
  if (bend.Magnitude() > 1e-9 * std::max(1.0, second.Magnitude())) {
    place.normal = toArray(bend.Normalized().XYZ());
    place.curvature = bend.Magnitude() / first.SquareMagnitude();
  }
  return place;
}

double arcLengthTo(const BRepAdaptor_Curve& curve, double parameter) {
  return GCPnts_AbscissaPoint::Length(curve, curve.FirstParameter(), parameter, lengthTolerance);
}

struct Met {
  gp_Pnt point;
  std::size_t edge = 0;
  double along = 0.0;
};

std::vector<std::array<double, 3>> ordered(std::vector<Met> met) {
  std::sort(met.begin(), met.end(), [](const Met& a, const Met& b) { return std::pair(a.edge, a.along) < std::pair(b.edge, b.along); });
  std::vector<std::array<double, 3>> points;
  for (const Met& one : met) {
    const auto same = [&](const std::array<double, 3>& known) { return toPnt(known).Distance(one.point) < sameVertex; };
    if (std::none_of(points.begin(), points.end(), same)) {
      points.push_back(toArray(one.point.XYZ()));
    }
  }
  return points;
}

// Where the edges of a curve touch a shape.
std::vector<Met> touching(const Curve::Impl& curve, const TopoDS_Shape& shape) {
  std::vector<Met> met;
  for (std::size_t k = 0; k < curve.edges.size(); ++k) {
    BRepExtrema_DistShapeShape extrema(curve.edges[k], shape);
    if (!extrema.IsDone() || extrema.NbSolution() < 1 || extrema.Value() > sameVertex) {
      continue;
    }
    const BRepAdaptor_Curve adaptor(curve.edges[k]);
    for (int solution = 1; solution <= extrema.NbSolution(); ++solution) {
      double parameter = adaptor.FirstParameter();
      if (extrema.SupportTypeShape1(solution) == BRepExtrema_IsOnEdge) {
        extrema.ParOnEdgeS1(solution, parameter);
      } else if (extrema.PointOnShape1(solution).Distance(adaptor.Value(adaptor.LastParameter())) < sameVertex) {
        parameter = adaptor.LastParameter();
      }
      met.push_back({extrema.PointOnShape1(solution), k, arcLengthTo(adaptor, parameter)});
    }
  }
  return met;
}

// The normal of a plane through points, with its first component that is not
// null, among z, y and x, positive; empty when the points are in line.
std::optional<Frame> planeThrough(const std::vector<gp_Pnt>& points) {
  if (points.size() < 3) {
    return std::nullopt;
  }
  double scale = 1.0;
  std::size_t far = 0;
  for (std::size_t k = 1; k < points.size(); ++k) {
    if (points[k].Distance(points[0]) > points[far].Distance(points[0])) {
      far = k;
    }
  }
  scale = std::max(scale, points[far].Distance(points[0]));
  const gp_Vec along(points[0], points[far]);
  if (along.Magnitude() < sameVertex) {
    return std::nullopt;
  }
  gp_Vec normal;
  double widest = 0.0;
  for (const gp_Pnt& point : points) {
    const gp_Vec candidate = along.Crossed(gp_Vec(points[0], point));
    if (candidate.Magnitude() > widest) {
      widest = candidate.Magnitude();
      normal = candidate;
    }
  }
  if (widest < offPlane * scale * along.Magnitude()) {
    return std::nullopt;
  }
  normal.Normalize();
  for (const gp_Pnt& point : points) {
    if (std::abs(gp_Vec(points[0], point).Dot(normal)) > offPlane * scale) {
      return std::nullopt;
    }
  }
  for (const double component : {normal.Z(), normal.Y(), normal.X()}) {
    if (std::abs(component) > 1e-9) {
      if (component < 0.0) {
        normal.Reverse();
      }
      break;
    }
  }
  return planeFrame(toArray(points[0].XYZ()), toArray(normal.XYZ()));
}

// One edge of a chain flattened into its plane: a segment from a to b, or an
// arc from a to b about a centre, counter-clockwise or not.
struct Flat {
  bool line = true;
  gp_Pnt2d a;
  gp_Pnt2d b;
  gp_Pnt2d centre;
  double radius = 0.0;
  bool counterClockwise = true;
  bool whole = false;
};

std::vector<gp_Pnt2d> crossings(const Flat& one, const Flat& other) {
  std::vector<gp_Pnt2d> found;
  if (one.line && other.line) {
    const gp_Vec2d u(one.a, one.b);
    const gp_Vec2d v(other.a, other.b);
    const double determinant = u.Crossed(v);
    if (std::abs(determinant) > 1e-12 * u.Magnitude() * v.Magnitude()) {
      const double t = gp_Vec2d(one.a, other.a).Crossed(v) / determinant;
      found.push_back(one.a.Translated(u * t));
    }
    return found;
  }
  if (one.line != other.line) {
    const Flat& line = one.line ? one : other;
    const Flat& arc = one.line ? other : one;
    const gp_Vec2d u = gp_Vec2d(line.a, line.b).Normalized();
    const gp_Vec2d toCentre(line.a, arc.centre);
    const double along = toCentre.Dot(u);
    const double away = toCentre.Crossed(u);
    const double inside = arc.radius * arc.radius - away * away;
    if (inside >= -1e-12) {
      const double reach = std::sqrt(std::max(inside, 0.0));
      found.push_back(line.a.Translated(u * (along - reach)));
      found.push_back(line.a.Translated(u * (along + reach)));
    }
    return found;
  }
  const gp_Vec2d between(one.centre, other.centre);
  const double apart = between.Magnitude();
  if (apart < 1e-12) {
    return found;
  }
  const double along = (apart * apart + one.radius * one.radius - other.radius * other.radius) / (2.0 * apart);
  const double inside = one.radius * one.radius - along * along;
  if (inside >= -1e-12) {
    const double reach = std::sqrt(std::max(inside, 0.0));
    const gp_Vec2d u = between / apart;
    const gp_Vec2d side(-u.Y(), u.X());
    found.push_back(one.centre.Translated(u * along + side * reach));
    found.push_back(one.centre.Translated(u * along - side * reach));
  }
  return found;
}

// The angle an arc turns through from a to b, in its own sense.
double sweepOf(const Flat& arc) {
  const double from = std::atan2(arc.a.Y() - arc.centre.Y(), arc.a.X() - arc.centre.X());
  const double to = std::atan2(arc.b.Y() - arc.centre.Y(), arc.b.X() - arc.centre.X());
  double sweep = arc.counterClockwise ? to - from : from - to;
  while (sweep <= 0.0) {
    sweep += 2.0 * std::numbers::pi;
  }
  return sweep;
}

std::vector<std::string> namesAlong(const Curve::Impl& curve, const Chain& chain) {
  std::vector<std::string> names;
  names.reserve(chain.order.size());
  for (const std::size_t edge : chain.order) {
    names.push_back(curve.edgeNames[edge]);
  }
  return names;
}

// One curve of a chain laid in its plane, travelled in the sense of the chain
// from `first` to `last`. Lines and circles are kept whole, so that their
// offsets can be extended to a corner; any other curve stops at its ends.
struct FlatCurve {
  Handle(Geom2d_Curve) curve;
  double first = 0.0;
  double last = 0.0;
  bool extensible = false;
  bool periodic = false;
  // The same curve in space, with the same parameters, for the curves that are not extensible.
  Handle(Geom_Curve) spatial;
};

gp_Vec2d rightOf(const Handle(Geom2d_Curve)& curve, double parameter) {
  gp_Pnt2d point;
  gp_Vec2d tangent;
  curve->D1(parameter, point, tangent);
  if (tangent.Magnitude() < 1e-12) {
    throw std::runtime_error("a curve to offset has a point where it has no direction");
  }
  tangent.Normalize();
  return {tangent.Y(), -tangent.X()};
}

// The offset of a chain that has curves other than lines and arcs: each curve
// is moved to its parallel curve, and neighbours are cut where they cross at a
// corner. The library's own offset of a wire cuts edges of an open chain in
// two and does not say which side a positive distance goes to.
std::vector<TopoDS_Edge> offsetByHand(const Curve::Impl& impl, const Chain& chain, double distance, const Frame& plane) {
  const gp_Pln surface = toPln(plane);
  const std::size_t count = chain.order.size();
  if (count == 0) {
    throw std::invalid_argument("the curve has no edge");
  }
  std::vector<FlatCurve> flats;
  for (std::size_t k = 0; k < count; ++k) {
    const Trimmed source = geometryOf(impl.edges[chain.order[k]]);
    FlatCurve flat;
    const GeomAdaptor_Curve adaptor(source.curve, source.first, source.last);
    flat.extensible = adaptor.GetType() == GeomAbs_Line || adaptor.GetType() == GeomAbs_Circle;
    flat.periodic = adaptor.GetType() == GeomAbs_Circle;
    Handle(Geom_Curve) basis = source.curve;
    while (flat.extensible && basis->IsKind(STANDARD_TYPE(Geom_TrimmedCurve))) {
      basis = Handle(Geom_TrimmedCurve)::DownCast(basis)->BasisCurve();
    }
    if (!flat.extensible) {
      basis = new Geom_TrimmedCurve(source.curve, source.first, source.last);
    }
    flat.curve = GeomAPI::To2d(basis, surface);
    if (flat.curve.IsNull()) {
      throw std::runtime_error("a curve could not be laid in the plane it is offset in");
    }
    flat.first = source.first;
    flat.last = source.last;
    flat.spatial = basis;
    if (chain.reversed[k]) {
      flat.first = flat.curve->ReversedParameter(source.last);
      flat.last = flat.curve->ReversedParameter(source.first);
      flat.curve = flat.curve->Reversed();
      flat.spatial = basis->Reversed();
    }
    flats.push_back(flat);
  }

  // For a loop, the right of the curve is outside when it runs counter-clockwise.
  double toRight = distance;
  if (chain.closed) {
    constexpr int samples = 64;
    double area = 0.0;
    for (const FlatCurve& flat : flats) {
      for (int k = 0; k < samples; ++k) {
        const gp_Pnt2d a = flat.curve->Value(flat.first + (flat.last - flat.first) * k / samples);
        const gp_Pnt2d b = flat.curve->Value(flat.first + (flat.last - flat.first) * (k + 1) / samples);
        area += a.X() * b.Y() - b.X() * a.Y();
      }
    }
    toRight = area > 0.0 ? distance : -distance;
  }

  std::vector<FlatCurve> moved;
  for (std::size_t k = 0; k < count; ++k) {
    const FlatCurve& flat = flats[k];
    const std::string& name = impl.edgeNames[chain.order[k]];
    FlatCurve result = flat;
    const double middle = (flat.first + flat.last) / 2.0;
    const gp_Pnt2d wanted = flat.curve->Value(middle).Translated(rightOf(flat.curve, middle) * toRight);
    Handle(Geom2d_Curve) parallel;
    if (flat.periodic) {
      // A circle stays a circle, so that what is built on the offset still finds an arc.
      const Handle(Geom2d_Circle) circle = Handle(Geom2d_Circle)::DownCast(flat.curve->Copy());
      const gp_Vec2d radial(circle->Location(), flat.curve->Value(middle));
      const double radius = circle->Radius() + toRight * (radial.Dot(rightOf(flat.curve, middle)) > 0.0 ? 1.0 : -1.0);
      if (!(radius > sameVertex)) {
        throw std::runtime_error("the offset is as large as the radius of an arc of the curve: the arc would vanish");
      }
      circle->SetRadius(radius);
      parallel = circle;
    } else if (flat.extensible) {
      parallel = Handle(Geom2d_Curve)::DownCast(flat.curve->Translated(rightOf(flat.curve, middle) * toRight));
    } else {
      parallel = new Geom2d_OffsetCurve(flat.curve, toRight);
      if (parallel->Value(middle).Distance(wanted) > 1e-6 * std::max(1.0, std::abs(toRight))) {
        parallel = new Geom2d_OffsetCurve(flat.curve, -toRight);
      }
    }
    // A parallel curve folds back on itself where the distance exceeds the radius of curvature.
    constexpr int samples = 48;
    for (int sample = 0; sample <= samples; ++sample) {
      const double parameter = flat.first + (flat.last - flat.first) * sample / samples;
      gp_Pnt2d point;
      gp_Vec2d was;
      gp_Vec2d now;
      flat.curve->D1(parameter, point, was);
      parallel->D1(parameter, point, now);
      if (!(now.Dot(was) > 1e-9 * was.SquareMagnitude())) {
        throw std::runtime_error(flat.periodic ? "the offset is as large as the radius of an arc of the curve: the arc would vanish"
                                               : "the curve " + name + " bends more tightly than this distance: its offset would fold back on itself");
      }
    }
    result.curve = parallel;
    moved.push_back(result);
  }

  const std::size_t corners = chain.closed && count > 1 ? count : count - 1;
  for (std::size_t k = 0; k < corners; ++k) {
    FlatCurve& before = moved[k];
    FlatCurve& after = moved[(k + 1) % count];
    const gp_Pnt2d end = before.curve->Value(before.last);
    const gp_Pnt2d start = after.curve->Value(after.first);
    if (end.Distance(start) < 1e-9) {
      continue;
    }
    const gp_Pnt2d between((end.XY() + start.XY()) / 2.0);
    // Curves that cannot be extended are only searched between their ends.
    const Handle(Geom2d_Curve) one = before.extensible ? before.curve : new Geom2d_TrimmedCurve(before.curve, before.first, before.last);
    const Handle(Geom2d_Curve) other = after.extensible ? after.curve : new Geom2d_TrimmedCurve(after.curve, after.first, after.last);
    Geom2dAPI_InterCurveCurve crossing(one, other, 1e-9);
    int best = 0;
    for (int candidate = 1; candidate <= crossing.NbPoints(); ++candidate) {
      if (best == 0 || crossing.Point(candidate).Distance(between) < crossing.Point(best).Distance(between)) {
        best = candidate;
      }
    }
    if (best == 0) {
      throw std::runtime_error(before.extensible && after.extensible
                                   ? "the offset curves no longer meet at a corner: the distance is too large"
                                   : "the offset curves do not meet at a corner: a spline cannot be extended to reach its neighbour");
    }
    const auto nearTo = [](const FlatCurve& flat, double parameter, double reference) {
      if (flat.periodic) {
        const double period = 2.0 * std::numbers::pi;
        parameter += period * std::round((reference - parameter) / period);
      }
      return parameter;
    };
    before.last = nearTo(before, crossing.Intersector().Point(best).ParamOnFirst(), before.last);
    after.first = nearTo(after, crossing.Intersector().Point(best).ParamOnSecond(), after.first);
  }

  std::vector<TopoDS_Edge> edges;
  for (std::size_t k = 0; k < count; ++k) {
    const FlatCurve& flat = moved[k];
    if (!(flat.last - flat.first > 1e-9)) {
      throw std::runtime_error("the curve " + impl.edgeNames[chain.order[k]] + " vanishes at this distance");
    }
    Handle(Geom_Curve) lifted;
    if (flat.extensible) {
      lifted = GeomAPI::To3d(flat.curve, surface);
    } else {
      // The library does not lift a parallel curve out of its plane: it is rebuilt on the curve in space.
      const double middle = (flat.first + flat.last) / 2.0;
      const gp_Pnt2d flatMiddle = flat.curve->Value(middle);
      const gp_Pnt wanted = toPnt(plane.origin).Translated(toVec(plane.x) * flatMiddle.X() + toVec(plane.y) * flatMiddle.Y());
      lifted = new Geom_OffsetCurve(flat.spatial, toRight, toDir(plane.normal));
      if (lifted->Value(middle).Distance(wanted) > 1e-6 * std::max(1.0, std::abs(toRight))) {
        lifted = new Geom_OffsetCurve(flat.spatial, -toRight, toDir(plane.normal));
      }
    }
    double first = flat.first;
    double last = flat.last;
    if (!flat.extensible) {
      // A sweep of an edge that lies on a parallel curve is not always valid: the edge is given a spline of its own.
      GeomConvert_ApproxCurve approximation(new Geom_TrimmedCurve(lifted, first, last), 1e-8, GeomAbs_C2, 400, 8);
      if (!approximation.HasResult()) {
        throw std::runtime_error("the curve " + impl.edgeNames[chain.order[k]] + " could not be offset");
      }
      lifted = approximation.Curve();
      first = lifted->FirstParameter();
      last = lifted->LastParameter();
    }
    BRepBuilderAPI_MakeEdge maker(lifted, first, last);
    if (!maker.IsDone()) {
      throw std::runtime_error("the curve " + impl.edgeNames[chain.order[k]] + " could not be offset");
    }
    edges.push_back(maker.Edge());
  }
  return edges;
}


}  // namespace

std::optional<Chain> detail::chainOf(const Curve::Impl& curve) {
  const std::size_t count = curve.edges.size();
  std::vector<std::vector<std::size_t>> around(curve.vertices.size());
  for (std::size_t edge = 0; edge < count; ++edge) {
    around[curve.edgeEnds[edge][0]].push_back(edge);
    if (curve.edgeEnds[edge][1] != curve.edgeEnds[edge][0]) {
      around[curve.edgeEnds[edge][1]].push_back(edge);
    }
  }
  std::optional<std::size_t> start;
  for (std::size_t vertex = 0; vertex < around.size(); ++vertex) {
    if (around[vertex].size() > 2) {
      return std::nullopt;
    }
    if (around[vertex].size() == 1 && curve.edgeEnds[around[vertex][0]][0] != curve.edgeEnds[around[vertex][0]][1]) {
      // Of the two free ends, the one on the edge of lowest rank, and the start of that edge if both are its ends.
      const std::size_t edge = around[vertex][0];
      if (!start || edge < around[*start][0] || (edge == around[*start][0] && curve.edgeEnds[edge][0] == vertex)) {
        start = vertex;
      }
    }
  }
  Chain chain;
  chain.closed = !start;
  std::size_t vertex = start ? *start : curve.edgeEnds[0][0];
  std::vector<bool> used(count, false);
  std::size_t edge = start ? around[*start][0] : 0;
  while (!used[edge]) {
    used[edge] = true;
    const bool against = curve.edgeEnds[edge][0] != vertex;
    chain.order.push_back(edge);
    chain.reversed.push_back(against);
    vertex = curve.edgeEnds[edge][against ? 0 : 1];
    const auto& next = around[vertex];
    if (next.size() < 2) {
      break;
    }
    edge = next[0] == edge ? next[1] : next[0];
  }
  if (chain.order.size() != count) {
    return std::nullopt;
  }
  return chain;
}

TopoDS_Wire detail::wireOf(const Curve::Impl& curve, const Chain& chain) {
  BRepBuilderAPI_MakeWire wire;
  for (std::size_t k = 0; k < chain.order.size(); ++k) {
    const TopoDS_Edge& edge = curve.edges[chain.order[k]];
    wire.Add(chain.reversed[k] ? TopoDS::Edge(edge.Reversed()) : edge);
  }
  if (!wire.IsDone()) {
    throw std::runtime_error("the curves could not be chained");
  }
  return wire.Wire();
}

bool detail::smooth(const Curve::Impl& curve, const Chain& chain) {
  const auto leaving = [&](std::size_t k, bool atEnd) {
    const BRepAdaptor_Curve adaptor(curve.edges[chain.order[k]]);
    const bool last = atEnd != chain.reversed[k];
    gp_Pnt point;
    gp_Vec tangent;
    adaptor.D1(last ? adaptor.LastParameter() : adaptor.FirstParameter(), point, tangent);
    return chain.reversed[k] ? -tangent : tangent;
  };
  const std::size_t count = chain.order.size();
  const std::size_t joints = count == 1 ? 0 : chain.closed ? count : count - 1;
  for (std::size_t k = 0; k < joints; ++k) {
    const gp_Vec before = leaving(k, true);
    const gp_Vec after = leaving((k + 1) % count, false);
    if (before.Magnitude() < 1e-12 || after.Magnitude() < 1e-12 || before.Angle(after) > 1e-4) {
      return false;
    }
  }
  return true;
}

Curve::Curve(std::shared_ptr<const Impl> impl) : impl_(std::move(impl)) {}
Curve::Curve(const Curve&) = default;
Curve::Curve(Curve&&) noexcept = default;
Curve& Curve::operator=(const Curve&) = default;
Curve& Curve::operator=(Curve&&) noexcept = default;
Curve::~Curve() = default;

Curve Curve::segment(const std::array<double, 3>& from, const std::array<double, 3>& to, const std::string& name) {
  if (toPnt(from).Distance(toPnt(to)) < sameVertex) {
    throw std::invalid_argument("the two ends of the line are the same point: it has no length");
  }
  return guarded("line", [&] { return Curve(assemble({BRepBuilderAPI_MakeEdge(toPnt(from), toPnt(to)).Edge()}, {name}, std::nullopt)); });
}

Curve Curve::arc(const Frame& frame, double radius, double startAngle, double endAngle, const std::string& name) {
  if (!(radius > sameVertex)) {
    throw std::invalid_argument("the radius must be strictly positive");
  }
  const double sweep = endAngle - startAngle;
  if (!(sweep > 1e-9) || sweep > 360.0 + 1e-9) {
    throw std::invalid_argument("the end angle of an arc must be greater than its start angle, by 360 degrees at most");
  }
  return guarded("arc", [&] {
    const Handle(Geom_Circle) circle = new Geom_Circle(gp_Ax2(toPnt(frame.origin), toDir(frame.normal), toDir(frame.x)), radius);
    const TopoDS_Edge edge = sweep > 360.0 - 1e-9 ? BRepBuilderAPI_MakeEdge(circle, startAngle * degree, startAngle * degree + 2.0 * std::numbers::pi).Edge()
                                                  : BRepBuilderAPI_MakeEdge(circle, startAngle * degree, endAngle * degree).Edge();
    return Curve(assemble({edge}, {name}, frame));
  });
}

Curve Curve::ellipse(const Frame& frame, double xRadius, double yRadius, double startAngle, double endAngle, const std::string& name) {
  if (!(xRadius > sameVertex) || !(yRadius > sameVertex)) {
    throw std::invalid_argument("the radii of an ellipse must be strictly positive");
  }
  const double sweep = endAngle - startAngle;
  if (!(sweep > 1e-9) || sweep > 360.0 + 1e-9) {
    throw std::invalid_argument("the end angle of an arc must be greater than its start angle, by 360 degrees at most");
  }
  return guarded("ellipse", [&] {
    gp_Dir x = toDir(frame.x);
    double major = xRadius;
    double minor = yRadius;
    double shift = 0.0;
    // The geometry library takes the major radius along the x direction:
    // turning the axes a quarter turn shifts the parameter by as much.
    if (minor > major) {
      std::swap(major, minor);
      x = toDir(frame.normal).Crossed(x);
      shift = -90.0;
    }
    const Handle(Geom_Ellipse) shape = new Geom_Ellipse(gp_Ax2(toPnt(frame.origin), toDir(frame.normal), x), major, minor);
    const double from = (startAngle + shift) * degree;
    const TopoDS_Edge edge = sweep > 360.0 - 1e-9 ? BRepBuilderAPI_MakeEdge(shape, from, from + 2.0 * std::numbers::pi).Edge()
                                                  : BRepBuilderAPI_MakeEdge(shape, from, (endAngle + shift) * degree).Edge();
    return Curve(assemble({edge}, {name}, frame));
  });
}

Curve Curve::polygon(std::span<const std::array<double, 3>> corners, bool closed, const std::string& sidePrefix,
                     const std::optional<Frame>& support) {
  if (corners.size() < 2 || (closed && corners.size() < 3)) {
    throw std::invalid_argument("too few corners");
  }
  return guarded("polygon", [&] {
    std::vector<TopoDS_Edge> edges;
    std::vector<std::string> names;
    const std::size_t sides = closed ? corners.size() : corners.size() - 1;
    for (std::size_t k = 0; k < sides; ++k) {
      const gp_Pnt from = toPnt(corners[k]);
      const gp_Pnt to = toPnt(corners[(k + 1) % corners.size()]);
      if (from.Distance(to) < sameVertex) {
        throw std::invalid_argument("two corners in a row are the same point: a side would have no length");
      }
      edges.push_back(BRepBuilderAPI_MakeEdge(from, to).Edge());
      names.push_back(sidePrefix + std::to_string(k + 1));
    }
    return Curve(assemble(edges, std::move(names), support));
  });
}

Curve Curve::helix(const Frame& frame, double radius, double pitch, double turns, bool leftHanded, const std::string& name) {
  if (!(radius > sameVertex)) {
    throw std::invalid_argument("the diameter of a helix must be strictly positive");
  }
  if (!(pitch > sameVertex)) {
    throw std::invalid_argument("the pitch of a helix must be strictly positive");
  }
  if (!(turns > 1e-9)) {
    throw std::invalid_argument("a helix needs a positive number of turns, or a positive length");
  }
  if (turns > 10000.0) {
    throw std::invalid_argument("a helix is limited to 10000 turns");
  }
  return guarded("helix", [&] {
    const Handle(Geom_CylindricalSurface) cylinder =
        new Geom_CylindricalSurface(gp_Ax3(toPnt(frame.origin), toDir(frame.normal), toDir(frame.x)), radius);
    const double turn = 2.0 * std::numbers::pi;
    const Handle(Geom2d_Line) line = new Geom2d_Line(gp_Pnt2d(0.0, 0.0), gp_Dir2d(leftHanded ? -turn : turn, pitch));
    TopoDS_Edge edge = BRepBuilderAPI_MakeEdge(line, cylinder, 0.0, turns * std::hypot(turn, pitch)).Edge();
    if (!BRepLib::BuildCurves3d(edge, 1e-7)) {
      throw std::runtime_error("the helix could not be built");
    }
    return Curve(assemble({edge}, {name}, std::nullopt));
  });
}

Curve Curve::spline(std::span<const std::array<double, 3>> points, const std::optional<std::array<double, 3>>& startTangent,
                    const std::optional<std::array<double, 3>>& endTangent, bool closed, const std::string& name) {
  std::vector<gp_Pnt> through;
  for (const auto& point : points) {
    if (!through.empty() && through.back().Distance(toPnt(point)) < sameVertex) {
      throw std::invalid_argument("two points in a row of the spline are the same");
    }
    through.push_back(toPnt(point));
  }
  if (closed && through.size() > 1 && through.front().Distance(through.back()) < sameVertex) {
    through.pop_back();
  }
  if (through.size() < 2 || (closed && through.size() < 3)) {
    throw std::invalid_argument(closed ? "a closed spline needs three points at least" : "a spline needs two points at least");
  }
  if (closed && (startTangent || endTangent)) {
    throw std::invalid_argument("a closed spline takes no end tangent");
  }
  for (const auto* tangent : {&startTangent, &endTangent}) {
    if (*tangent && toVec(**tangent).Magnitude() < 1e-12) {
      throw std::invalid_argument("an end tangent of the spline has no direction");
    }
  }
  return guarded("spline", [&] {
    const int count = static_cast<int>(through.size());
    Handle(TColgp_HArray1OfPnt) nodes = new TColgp_HArray1OfPnt(1, count);
    for (int k = 1; k <= count; ++k) {
      nodes->SetValue(k, through[static_cast<std::size_t>(k) - 1]);
    }
    GeomAPI_Interpolate interpolation(nodes, closed, 1e-9);
    if (startTangent || endTangent) {
      TColgp_Array1OfVec tangents(1, count);
      Handle(TColStd_HArray1OfBoolean) given = new TColStd_HArray1OfBoolean(1, count);
      given->Init(false);
      tangents.Init(gp_Vec(1.0, 0.0, 0.0));
      if (startTangent) {
        tangents.SetValue(1, toVec(*startTangent));
        given->SetValue(1, true);
      }
      if (endTangent) {
        tangents.SetValue(count, toVec(*endTangent));
        given->SetValue(count, true);
      }
      interpolation.Load(tangents, given, true);
    }
    interpolation.Perform();
    if (!interpolation.IsDone()) {
      throw std::runtime_error("no spline could be passed through the points");
    }
    return Curve(assemble({BRepBuilderAPI_MakeEdge(interpolation.Curve()).Edge()}, {name}, std::nullopt));
  });
}

Curve Curve::bezier(std::span<const std::array<double, 3>> poles, const std::string& name) {
  if (poles.size() < 2 || poles.size() > static_cast<std::size_t>(Geom_BezierCurve::MaxDegree()) + 1) {
    throw std::invalid_argument("a Bezier curve has 2 to " + std::to_string(Geom_BezierCurve::MaxDegree() + 1) + " poles");
  }
  if (toPnt(poles.front()).Distance(toPnt(poles.back())) < sameVertex) {
    throw std::invalid_argument("the two ends of the curve are the same point");
  }
  return guarded("bezier", [&] {
    TColgp_Array1OfPnt array(1, static_cast<int>(poles.size()));
    for (std::size_t k = 0; k < poles.size(); ++k) {
      array.SetValue(static_cast<int>(k) + 1, toPnt(poles[k]));
    }
    return Curve(assemble({BRepBuilderAPI_MakeEdge(Handle(Geom_BezierCurve)(new Geom_BezierCurve(array))).Edge()}, {name}, std::nullopt));
  });
}

TopoDS_Edge detail::planeSplineEdge(const PlaneSpline& spline, const std::function<gp_Pnt(const std::array<double, 2>&)>& lift) {
  const int poleCount = static_cast<int>(spline.poles.size());
  const int knotCount = static_cast<int>(spline.knots.size());
  if (poleCount < 2 || knotCount < 2 || spline.multiplicities.size() != spline.knots.size()) {
    throw std::invalid_argument("a spline of the profile is malformed");
  }
  TColgp_Array1OfPnt poles(1, poleCount);
  for (int k = 1; k <= poleCount; ++k) {
    poles.SetValue(k, lift(spline.poles[static_cast<std::size_t>(k) - 1]));
  }
  TColStd_Array1OfReal knots(1, knotCount);
  TColStd_Array1OfInteger multiplicities(1, knotCount);
  for (int k = 1; k <= knotCount; ++k) {
    knots.SetValue(k, spline.knots[static_cast<std::size_t>(k) - 1]);
    multiplicities.SetValue(k, spline.multiplicities[static_cast<std::size_t>(k) - 1]);
  }
  const Handle(Geom_BSplineCurve) curve = new Geom_BSplineCurve(poles, knots, multiplicities, spline.degree, spline.periodic);
  BRepBuilderAPI_MakeEdge edge(curve);
  if (!edge.IsDone()) {
    throw std::invalid_argument("a spline of the profile could not be made an edge");
  }
  return edge.Edge();
}

Curve Curve::planeSpline(const Frame& frame, const PlaneSpline& spline, const std::string& name) {
  return guarded("spline", [&] {
    const gp_Pnt origin = toPnt(frame.origin);
    const gp_Vec x = gp_Vec(toDir(frame.x));
    const gp_Vec y = gp_Vec(toDir(frame.y));
    const TopoDS_Edge edge = planeSplineEdge(spline, [&](const std::array<double, 2>& p) { return origin.Translated(x * p[0] + y * p[1]); });
    return Curve(assemble({edge}, {name}, std::nullopt));
  });
}

Curve Curve::ofEdges(const Solid& solid, std::span<const std::uint32_t> edgeIds) {
  return guarded("extract", [&] {
    const auto known = nameEdges(solid.impl_->shape, solid.impl_->faceNames).canonical;
    std::vector<TopoDS_Edge> edges;
    std::vector<std::string> names;
    for (const std::uint32_t id : edgeIds) {
      edges.push_back(edgeById(solid.impl_->shape, id));
      names.push_back(known[id - 1]);
    }
    return Curve(assemble(edges, std::move(names), std::nullopt));
  });
}

Curve Curve::boundaryOf(const Solid& solid, std::uint32_t faceId) {
  return guarded("extract", [&] {
    const auto known = nameEdges(solid.impl_->shape, solid.impl_->faceNames).canonical;
    TopTools_IndexedMapOfShape all;
    TopExp::MapShapes(solid.impl_->shape, TopAbs_EDGE, all);
    TopTools_IndexedMapOfShape own;
    TopExp::MapShapes(faceById(solid.impl_->shape, faceId), TopAbs_EDGE, own);
    std::vector<TopoDS_Edge> edges;
    std::vector<std::string> names;
    for (int id = 1; id <= own.Extent(); ++id) {
      if (BRep_Tool::Degenerated(TopoDS::Edge(own(id)))) {
        continue;
      }
      edges.push_back(TopoDS::Edge(own(id)));
      names.push_back(known[static_cast<std::size_t>(all.FindIndex(own(id))) - 1]);
    }
    return Curve(assemble(edges, std::move(names), solid.planarFaceFrame(faceId)));
  });
}

Curve Curve::joined(std::span<const Curve> parts, std::span<const std::string> prefixes) {
  return guarded("join", [&] {
    std::vector<TopoDS_Edge> edges;
    std::vector<std::string> names;
    for (std::size_t k = 0; k < parts.size(); ++k) {
      const Impl& part = *parts[k].impl_;
      for (std::size_t edge = 0; edge < part.edges.size(); ++edge) {
        const bool known = std::any_of(edges.begin(), edges.end(), [&](const TopoDS_Edge& other) { return other.IsSame(part.edges[edge]); });
        if (!known) {
          edges.push_back(part.edges[edge]);
          names.push_back((k < prefixes.size() ? prefixes[k] : "") + part.edgeNames[edge]);
        }
      }
    }
    return Curve(assemble(edges, std::move(names), parts.size() == 1 ? parts[0].impl_->support : std::nullopt));
  });
}

Curve Curve::detached() const {
  return guarded("detached", [&] {
    TopoDS_Compound all;
    BRep_Builder builder;
    builder.MakeCompound(all);
    for (const TopoDS_Edge& edge : impl_->edges) {
      builder.Add(all, edge);
    }
    for (const TopoDS_Vertex& vertex : impl_->vertices) {
      builder.Add(all, vertex);
    }
    BRepBuilderAPI_Copy copier(all, Standard_False, Standard_True);
    auto impl = std::make_shared<Impl>(*impl_);
    for (TopoDS_Edge& edge : impl->edges) {
      edge = TopoDS::Edge(copier.ModifiedShape(edge));
    }
    for (TopoDS_Vertex& vertex : impl->vertices) {
      vertex = TopoDS::Vertex(copier.ModifiedShape(vertex));
    }
    return Curve(std::shared_ptr<const Impl>(std::move(impl)));
  });
}

Curve Curve::intersection(const SectionOperand& a, const SectionOperand& b) {
  if (a.plane && b.plane) {
    throw std::invalid_argument("two planes meet along a line without ends: a datum axis is what holds it");
  }
  return guarded("intersection", [&] {
    const auto finite = [](const SectionOperand& operand) -> TopoDS_Shape {
      if (operand.solid == nullptr) {
        return {};
      }
      return operand.face != 0 ? TopoDS_Shape(faceById(operand.solid->impl_->shape, operand.face)) : operand.solid->impl_->shape;
    };
    TopoDS_Shape first = finite(a);
    TopoDS_Shape second = finite(b);
    Bnd_Box box;
    BRepBndLib::Add(a.plane ? second : first, box);
    if (a.plane) {
      first = planeAround(*a.plane, box);
    }
    if (b.plane) {
      second = planeAround(*b.plane, box);
    }
    BRepAlgoAPI_Section section(first, second, false);
    section.Build();
    if (!section.IsDone()) {
      throw std::runtime_error("the intersection could not be computed");
    }
    const auto nameOn = [](const SectionOperand& operand, const TopoDS_Shape& face) -> std::string {
      if (operand.plane) {
        return "plane";
      }
      if (operand.face != 0) {
        return operand.solid->impl_->faceNames[operand.face - 1];
      }
      TopTools_IndexedMapOfShape faces;
      TopExp::MapShapes(operand.solid->impl_->shape, TopAbs_FACE, faces);
      const int index = faces.FindIndex(face);
      return index > 0 ? operand.solid->impl_->faceNames[static_cast<std::size_t>(index) - 1] : "face";
    };
    std::vector<TopoDS_Edge> edges;
    std::vector<std::string> names;
    TopTools_IndexedMapOfShape found;
    TopExp::MapShapes(section.Shape(), TopAbs_EDGE, found);
    for (int id = 1; id <= found.Extent(); ++id) {
      TopoDS_Shape onFirst;
      TopoDS_Shape onSecond;
      std::set<std::string> sides;
      // An operand that is one face or a plane needs no ancestor to be named.
      if (section.HasAncestorFaceOn1(found(id), onFirst) || a.plane || a.face != 0) {
        sides.insert(nameOn(a, onFirst));
      }
      if (section.HasAncestorFaceOn2(found(id), onSecond) || b.plane || b.face != 0) {
        sides.insert(nameOn(b, onSecond));
      }
      edges.push_back(TopoDS::Edge(found(id)));
      names.push_back("intersection(" + detail::joined(sides) + ")");
    }
    if (edges.empty()) {
      throw std::runtime_error("the two do not meet: there is no intersection curve");
    }
    return Curve(assemble(edges, std::move(names), a.plane ? a.plane : b.plane));
  });
}

std::vector<std::uint32_t> Curve::chainThrough(std::uint32_t edgeId, bool tangent) const {
  std::vector<std::uint32_t> ids;
  for (const auto& [part, edge] : chainAcross(std::span(this, 1), 0, edgeId, tangent)) {
    ids.push_back(edge);
  }
  return ids;
}

std::vector<std::array<std::uint32_t, 2>> Curve::chainAcross(std::span<const Curve> parts, std::size_t part, std::uint32_t edgeId,
                                                             bool tangent) {
  return guarded("curve", [&] {
    if (part >= parts.size() || edgeId < 1 || edgeId > parts[part].impl_->edges.size()) {
      throw std::invalid_argument("unknown edge of a curve: " + std::to_string(edgeId));
    }
    struct End {
      gp_Pnt point;
      // The direction the edge leaves this end in.
      gp_Vec leaving;
    };
    std::vector<std::array<std::uint32_t, 2>> owners;
    std::vector<End> ends;
    std::size_t seed = 0;
    for (std::size_t k = 0; k < parts.size(); ++k) {
      const Impl& curve = *parts[k].impl_;
      for (std::size_t edge = 0; edge < curve.edges.size(); ++edge) {
        if (k == part && edge + 1 == edgeId) {
          seed = owners.size();
        }
        owners.push_back({static_cast<std::uint32_t>(k), static_cast<std::uint32_t>(edge) + 1});
        const BRepAdaptor_Curve adaptor(curve.edges[edge]);
        for (const bool last : {false, true}) {
          End end;
          adaptor.D1(last ? adaptor.LastParameter() : adaptor.FirstParameter(), end.point, end.leaving);
          if (last) {
            end.leaving.Reverse();
          }
          ends.push_back(end);
        }
      }
    }
    // Ends are bucketed in cells wider than the tolerance, so that an end only
    // meets those of its own cell and of the cells around it.
    constexpr double cell = 10.0 * sameVertex;
    using Cell = std::array<long long, 3>;
    const auto cellOf = [](const gp_Pnt& point) {
      return Cell{static_cast<long long>(std::floor(point.X() / cell)), static_cast<long long>(std::floor(point.Y() / cell)),
                  static_cast<long long>(std::floor(point.Z() / cell))};
    };
    std::map<Cell, std::vector<std::size_t>> cells;
    for (std::size_t end = 0; end < ends.size(); ++end) {
      cells[cellOf(ends[end].point)].push_back(end);
    }
    std::vector<bool> reached(owners.size(), false);
    std::vector<std::size_t> pending{seed};
    reached[seed] = true;
    while (!pending.empty()) {
      const std::size_t edge = pending.back();
      pending.pop_back();
      for (std::size_t side = 0; side < 2; ++side) {
        const End& here = ends[2 * edge + side];
        const Cell centre = cellOf(here.point);
        for (long long dx = -1; dx <= 1; ++dx) {
          for (long long dy = -1; dy <= 1; ++dy) {
            for (long long dz = -1; dz <= 1; ++dz) {
              const auto found = cells.find({centre[0] + dx, centre[1] + dy, centre[2] + dz});
              if (found == cells.end()) {
                continue;
              }
              for (const std::size_t end : found->second) {
                const std::size_t other = end / 2;
                const End& there = ends[end];
                if (reached[other] || here.point.Distance(there.point) >= sameVertex) {
                  continue;
                }
                const bool smooth = here.leaving.Magnitude() > 1e-12 && there.leaving.Magnitude() > 1e-12 &&
                                    here.leaving.Angle(-there.leaving) < 1e-4;
                if (!tangent || smooth) {
                  reached[other] = true;
                  pending.push_back(other);
                }
              }
            }
          }
        }
      }
    }
    std::vector<std::array<std::uint32_t, 2>> chain;
    for (std::size_t edge = 0; edge < owners.size(); ++edge) {
      if (reached[edge]) {
        chain.push_back(owners[edge]);
      }
    }
    return chain;
  });
}

Curve Curve::only(std::span<const std::uint32_t> edgeIds) const {
  return guarded("curve", [&] {
    std::vector<TopoDS_Edge> edges;
    std::vector<std::string> names;
    for (const std::uint32_t id : edgeIds) {
      edges.push_back(edgeOf(*impl_, id));
      names.push_back(impl_->edgeNames[id - 1]);
    }
    return Curve(assemble(edges, std::move(names), impl_->support));
  });
}

Curve Curve::projectedOnPlane(const Frame& plane, const std::optional<std::array<double, 3>>& direction) const {
  return guarded("project", [&] {
    const gp_Vec along = direction ? toVec(*direction) : toVec(plane.normal);
    if (along.Magnitude() < 1e-12) {
      throw std::invalid_argument("the direction of projection has no direction");
    }
    if (std::abs(along.Normalized().Dot(toVec(plane.normal))) < 1e-9) {
      throw std::invalid_argument("the direction of projection lies in the plane projected onto");
    }
    const Handle(Geom_Plane) target = new Geom_Plane(toPln(plane));
    std::vector<TopoDS_Edge> edges;
    for (std::size_t k = 0; k < impl_->edges.size(); ++k) {
      const Trimmed geometry = geometryOf(impl_->edges[k]);
      const Handle(Geom_Curve) projected =
          GeomProjLib::ProjectOnPlane(new Geom_TrimmedCurve(geometry.curve, geometry.first, geometry.last), target, gp_Dir(along), true);
      const gp_Pnt from = geometry.curve->Value(geometry.first);
      const gp_Pnt to = geometry.curve->Value(geometry.last);
      const auto landed = [&](const gp_Pnt& point) {
        const double off = gp_Vec(toPnt(plane.origin), point).Dot(toVec(plane.normal)) / along.Dot(toVec(plane.normal));
        return point.Translated(along * -off);
      };
      const bool whole = from.Distance(to) < sameVertex;
      if (!whole && landed(from).Distance(landed(to)) < sameVertex) {
        throw std::runtime_error("the curve " + impl_->edgeNames[k] + " projects onto a single point");
      }
      BRepBuilderAPI_MakeEdge edge = whole ? BRepBuilderAPI_MakeEdge(projected) : BRepBuilderAPI_MakeEdge(projected, landed(from), landed(to));
      if (!edge.IsDone()) {
        throw std::runtime_error("the curve " + impl_->edgeNames[k] + " could not be projected");
      }
      edges.push_back(edge.Edge());
    }
    return Curve(assemble(edges, impl_->edgeNames, plane));
  });
}

Curve Curve::projectedOnFace(const Solid& solid, std::uint32_t faceId, const std::optional<std::array<double, 3>>& direction) const {
  return guarded("project", [&] {
    if (direction && toVec(*direction).Magnitude() < 1e-12) {
      throw std::invalid_argument("the direction of projection has no direction");
    }
    const TopoDS_Face face = faceById(solid.impl_->shape, faceId);
    std::vector<TopoDS_Edge> edges;
    std::vector<std::string> names;
    for (std::size_t k = 0; k < impl_->edges.size(); ++k) {
      TopoDS_Shape landed;
      if (direction) {
        BRepProj_Projection projection(impl_->edges[k], face, toDir(*direction));
        if (projection.IsDone()) {
          landed = projection.Shape();
        }
      } else {
        BRepOffsetAPI_NormalProjection projection(face);
        projection.Add(impl_->edges[k]);
        projection.Build();
        if (projection.IsDone()) {
          landed = projection.Shape();
        }
      }
      if (landed.IsNull()) {
        continue;
      }
      // Pieces of one edge are ranked by where they lie along it.
      const Trimmed source = geometryOf(impl_->edges[k]);
      std::vector<std::pair<double, TopoDS_Edge>> pieces;
      TopTools_IndexedMapOfShape found;
      TopExp::MapShapes(landed, TopAbs_EDGE, found);
      for (int id = 1; id <= found.Extent(); ++id) {
        const TopoDS_Edge piece = TopoDS::Edge(found(id));
        const BRepAdaptor_Curve adaptor(piece);
        if (!(lengthOf(adaptor) > sameVertex)) {
          continue;
        }
        const gp_Pnt middle = adaptor.Value((adaptor.FirstParameter() + adaptor.LastParameter()) / 2.0);
        GeomAPI_ProjectPointOnCurve foot(middle, source.curve, source.first, source.last);
        pieces.emplace_back(foot.NbPoints() > 0 ? foot.LowerDistanceParameter() + 1e-6 * foot.LowerDistance() : 0.0, piece);
      }
      std::stable_sort(pieces.begin(), pieces.end(), [](const auto& one, const auto& other) { return one.first < other.first; });
      for (const auto& [key, piece] : pieces) {
        edges.push_back(piece);
        names.push_back(impl_->edgeNames[k]);
      }
    }
    if (edges.empty()) {
      throw std::runtime_error("the curve does not land on the face it is projected onto");
    }
    return Curve(assemble(edges, std::move(names), solid.planarFaceFrame(faceId)));
  });
}

Curve Curve::offset(double distance, const Frame& plane) const {
  if (!(std::abs(distance) > 1e-9)) {
    throw std::invalid_argument("the offset distance is null: the curve would stay where it is");
  }
  if (!liesIn(plane)) {
    throw std::invalid_argument("the curve does not lie in the plane it is offset in");
  }
  return guarded("offset", [&] {
    const auto chain = chainOf(*impl_);
    if (!chain) {
      throw std::invalid_argument("only one chain of curves can be offset: this one branches or is in several pieces");
    }
    const gp_Pnt origin = toPnt(plane.origin);
    const gp_Vec x = toVec(plane.x);
    const gp_Vec y = toVec(plane.y);
    const gp_Vec normal = toVec(plane.normal);
    const auto drop = [&](const gp_Pnt& point) { return gp_Pnt2d(gp_Vec(origin, point).Dot(x), gp_Vec(origin, point).Dot(y)); };
    const auto lift = [&](const gp_Pnt2d& point) { return origin.Translated(x * point.X() + y * point.Y()); };
    const std::size_t count = chain->order.size();

    bool plain = true;
    std::vector<Flat> flats;
    for (std::size_t k = 0; k < count && plain; ++k) {
      const BRepAdaptor_Curve adaptor(impl_->edges[chain->order[k]]);
      Flat flat;
      flat.a = drop(adaptor.Value(chain->reversed[k] ? adaptor.LastParameter() : adaptor.FirstParameter()));
      flat.b = drop(adaptor.Value(chain->reversed[k] ? adaptor.FirstParameter() : adaptor.LastParameter()));
      if (adaptor.GetType() == GeomAbs_Circle) {
        flat.line = false;
        flat.centre = drop(adaptor.Circle().Location());
        flat.radius = adaptor.Circle().Radius();
        flat.counterClockwise = (gp_Vec(adaptor.Circle().Axis().Direction()).Dot(normal) > 0.0) != chain->reversed[k];
        flat.whole = flat.a.Distance(flat.b) < sameVertex;
      } else if (adaptor.GetType() != GeomAbs_Line) {
        plain = false;
      }
      flats.push_back(flat);
    }

    if (!plain) {
      return Curve(assemble(offsetByHand(*impl_, *chain, distance, plane), namesAlong(*impl_, *chain), plane));
    }

    // For a loop, the right of the curve is outside when it runs counter-clockwise.
    double toRight = distance;
    if (chain->closed && !(count == 1 && !flats[0].line)) {
      double area = 0.0;
      for (const Flat& flat : flats) {
        area += flat.a.X() * flat.b.Y() - flat.b.X() * flat.a.Y();
        if (!flat.line) {
          const double sweep = sweepOf(flat);
          area += (flat.counterClockwise ? 1.0 : -1.0) * flat.radius * flat.radius * (sweep - std::sin(sweep));
        }
      }
      toRight = area > 0.0 ? distance : -distance;
    } else if (chain->closed) {
      toRight = flats[0].counterClockwise ? distance : -distance;
    }

    std::vector<Flat> moved = flats;
    for (Flat& flat : moved) {
      if (flat.line) {
        const gp_Vec2d along = gp_Vec2d(flat.a, flat.b).Normalized();
        const gp_Vec2d shift = gp_Vec2d(along.Y(), -along.X()) * toRight;
        flat.a.Translate(shift);
        flat.b.Translate(shift);
      } else {
        const double radius = flat.radius + (flat.counterClockwise ? toRight : -toRight);
        if (!(radius > sameVertex)) {
          throw std::runtime_error("the offset is as large as the radius of an arc of the curve: the arc would vanish");
        }
        flat.a = flat.centre.Translated(gp_Vec2d(flat.centre, flat.a) * (radius / flat.radius));
        flat.b = flat.centre.Translated(gp_Vec2d(flat.centre, flat.b) * (radius / flat.radius));
        flat.radius = radius;
      }
    }
    for (std::size_t k = 0; k + 1 < count + (chain->closed && count > 1 ? 1 : 0); ++k) {
      Flat& before = moved[k];
      Flat& after = moved[(k + 1) % count];
      if (before.b.Distance(after.a) < 1e-9) {
        continue;
      }
      const gp_Pnt2d middle((before.b.XY() + after.a.XY()) / 2.0);
      std::optional<gp_Pnt2d> corner;
      for (const gp_Pnt2d& candidate : crossings(before, after)) {
        if (!corner || candidate.Distance(middle) < corner->Distance(middle)) {
          corner = candidate;
        }
      }
      if (!corner) {
        throw std::runtime_error("the offset curves no longer meet at a corner: the distance is too large");
      }
      before.b = *corner;
      after.a = *corner;
    }

    std::vector<TopoDS_Edge> edges;
    std::vector<std::string> names;
    for (std::size_t k = 0; k < count; ++k) {
      const Flat& flat = moved[k];
      const std::string& name = impl_->edgeNames[chain->order[k]];
      if (flat.line) {
        const gp_Vec2d was(flats[k].a, flats[k].b);
        if (!(gp_Vec2d(flat.a, flat.b).Dot(was) > sameVertex * was.Magnitude())) {
          throw std::runtime_error("the side " + name + " vanishes at this distance");
        }
        edges.push_back(BRepBuilderAPI_MakeEdge(lift(flat.a), lift(flat.b)).Edge());
      } else {
        const gp_Ax2 axes(lift(flat.centre), flat.counterClockwise ? gp_Dir(normal) : gp_Dir(-normal), gp_Dir(x));
        const Handle(Geom_Circle) circle = new Geom_Circle(axes, flat.radius);
        if (flat.whole) {
          edges.push_back(BRepBuilderAPI_MakeEdge(circle).Edge());
        } else {
          if (std::abs(sweepOf(flat) - sweepOf(flats[k])) > std::numbers::pi) {
            throw std::runtime_error("the arc " + name + " vanishes at this distance");
          }
          BRepBuilderAPI_MakeEdge arc(circle, lift(flat.a), lift(flat.b));
          if (!arc.IsDone()) {
            throw std::runtime_error("the arc " + name + " could not be offset");
          }
          edges.push_back(arc.Edge());
        }
      }
      names.push_back(name);
    }
    return Curve(assemble(edges, std::move(names), plane));
  });
}

std::vector<std::string> Curve::edgeNames() const { return impl_->edgeNames; }
std::vector<std::string> Curve::vertexNames() const { return impl_->vertexNames; }

std::optional<std::uint32_t> Curve::edgeByName(std::string_view name) const {
  const auto found = std::find(impl_->edgeNames.begin(), impl_->edgeNames.end(), name);
  if (found == impl_->edgeNames.end()) {
    return std::nullopt;
  }
  return static_cast<std::uint32_t>(found - impl_->edgeNames.begin()) + 1;
}

std::optional<std::uint32_t> Curve::vertexByName(std::string_view name) const {
  const auto found = std::find(impl_->vertexNames.begin(), impl_->vertexNames.end(), name);
  if (found == impl_->vertexNames.end()) {
    return std::nullopt;
  }
  return static_cast<std::uint32_t>(found - impl_->vertexNames.begin()) + 1;
}

Curve::SplinePoints Curve::edgeSplinePoints(std::uint32_t edgeId) const {
  return guarded("edgeSplinePoints", [&] {
    const BRepAdaptor_Curve curve(edgeOf(*impl_, edgeId));
    const double first = curve.FirstParameter();
    const double last = curve.LastParameter();
    const double slack = 1e-9 * std::max(1.0, last - first);
    SplinePoints found;
    if (curve.GetType() == GeomAbs_BezierCurve) {
      const Handle(Geom_BezierCurve) bezier = curve.Bezier();
      for (int k = 1; k <= bezier->NbPoles(); ++k) {
        found.poles.push_back(toArray(bezier->Pole(k).XYZ()));
      }
      found.knots = {toArray(curve.Value(first).XYZ()), toArray(curve.Value(last).XYZ())};
    } else if (curve.GetType() == GeomAbs_BSplineCurve) {
      const Handle(Geom_BSplineCurve) spline = curve.BSpline();
      for (int k = 1; k <= spline->NbPoles(); ++k) {
        found.poles.push_back(toArray(spline->Pole(k).XYZ()));
      }
      for (int k = 1; k <= spline->NbKnots(); ++k) {
        const double u = spline->Knot(k);
        if (u >= first - slack && u <= last + slack) {
          found.knots.push_back(toArray(curve.Value(u).XYZ()));
        }
      }
    }
    return found;
  });
}

EdgeGeometry Curve::edgeGeometry(std::uint32_t edgeId) const {
  return guarded("edgeGeometry", [&] {
    const BRepAdaptor_Curve curve(edgeOf(*impl_, edgeId));
    EdgeGeometry geometry;
    geometry.start = toArray(curve.Value(curve.FirstParameter()).XYZ());
    geometry.end = toArray(curve.Value(curve.LastParameter()).XYZ());
    geometry.length = lengthOf(curve);
    if (curve.GetType() == GeomAbs_Line) {
      geometry.kind = EdgeGeometry::Kind::Line;
      geometry.point = geometry.start;
      geometry.direction = toArray(curve.Line().Direction().XYZ());
    } else if (curve.GetType() == GeomAbs_Circle) {
      geometry.kind = EdgeGeometry::Kind::Circle;
      geometry.point = toArray(curve.Circle().Location().XYZ());
      geometry.direction = toArray(curve.Circle().Axis().Direction().XYZ());
      geometry.radius = curve.Circle().Radius();
    }
    return geometry;
  });
}

std::array<double, 3> Curve::vertexPoint(std::uint32_t vertexId) const {
  if (vertexId < 1 || vertexId > impl_->vertices.size()) {
    throw std::invalid_argument("unknown vertex " + std::to_string(vertexId) + " of the curve");
  }
  return toArray(BRep_Tool::Pnt(impl_->vertices[vertexId - 1]).XYZ());
}

double Curve::length() const {
  return guarded("length", [&] {
    double total = 0.0;
    for (const TopoDS_Edge& edge : impl_->edges) {
      total += lengthOf(BRepAdaptor_Curve(edge));
    }
    return total;
  });
}

bool Curve::closed() const {
  const auto chain = chainOf(*impl_);
  return chain && chain->closed;
}

bool Curve::chained() const { return chainOf(*impl_).has_value(); }

std::optional<std::array<std::array<double, 3>, 2>> Curve::ends() const {
  const auto chain = chainOf(*impl_);
  if (!chain || chain->closed) {
    return std::nullopt;
  }
  const auto vertexAt = [&](std::size_t k, bool atEnd) {
    return toArray(BRep_Tool::Pnt(impl_->vertices[impl_->edgeEnds[chain->order[k]][atEnd != chain->reversed[k] ? 1 : 0]]).XYZ());
  };
  return std::array{vertexAt(0, false), vertexAt(chain->order.size() - 1, true)};
}

std::optional<Frame> Curve::plane() const {
  if (impl_->support) {
    return impl_->support;
  }
  return guarded("plane", [&] { return planeThrough(samplesOf(*impl_)); });
}

bool Curve::liesIn(const Frame& plane) const {
  return guarded("plane", [&] {
    const auto points = samplesOf(*impl_);
    return std::all_of(points.begin(), points.end(), [&](const gp_Pnt& point) {
      return std::abs(gp_Vec(toPnt(plane.origin), point).Dot(toVec(plane.normal))) < offPlane;
    });
  });
}

std::array<std::array<double, 3>, 2> Curve::bounds() const {
  return guarded("bounds", [&] {
    Bnd_Box box;
    BRepBndLib::AddOptimal(compoundOfEdges(*impl_), box, false, false);
    return std::array{toArray(box.CornerMin().XYZ()), toArray(box.CornerMax().XYZ())};
  });
}

Curve::Place Curve::edgePlaceAt(std::uint32_t edgeId, double arcLength) const {
  return guarded("edgePlaceAt", [&] {
    const BRepAdaptor_Curve curve(edgeOf(*impl_, edgeId));
    const double whole = lengthOf(curve);
    if (arcLength < -1e-9 || arcLength > whole + 1e-9) {
      throw std::runtime_error("the curve is " + std::to_string(whole) + " long: there is no point of it at " + std::to_string(arcLength));
    }
    const GCPnts_AbscissaPoint at(lengthTolerance, curve, std::clamp(arcLength, 0.0, whole), curve.FirstParameter());
    if (!at.IsDone()) {
      throw std::runtime_error("the point could not be found on the curve");
    }
    return placeAt(curve, at.Parameter());
  });
}

Curve::Place Curve::placeAlong(double arcLength) const {
  return guarded("placeAlong", [&] {
    const auto chain = chainOf(*impl_);
    if (!chain) {
      throw std::runtime_error("a place along a curve needs one chain: this curve branches or is in several pieces");
    }
    double before = 0.0;
    for (std::size_t k = 0; k < chain->order.size(); ++k) {
      const BRepAdaptor_Curve curve(impl_->edges[chain->order[k]]);
      const double own = lengthOf(curve);
      if (arcLength <= before + own + 1e-9 || k + 1 == chain->order.size()) {
        const double within = std::clamp(arcLength - before, 0.0, own);
        if (arcLength > before + own + 1e-7) {
          throw std::runtime_error("the curve is " + std::to_string(before + own) + " long: there is no point of it at " + std::to_string(arcLength));
        }
        // An edge travelled against its own sense is measured from its end, and its tangent turned round.
        const GCPnts_AbscissaPoint at(lengthTolerance, curve, chain->reversed[k] ? own - within : within, curve.FirstParameter());
        if (!at.IsDone()) {
          throw std::runtime_error("the point could not be found on the curve");
        }
        Place place = placeAt(curve, at.Parameter());
        if (chain->reversed[k]) {
          place.tangent = {-place.tangent[0], -place.tangent[1], -place.tangent[2]};
        }
        return place;
      }
      before += own;
    }
    throw std::runtime_error("the curve has no edge");
  });
}

Curve::Place Curve::edgePlaceAtParameter(std::uint32_t edgeId, double fraction) const {
  if (fraction < -1e-9 || fraction > 1.0 + 1e-9) {
    throw std::runtime_error("a place along a curve by its parameter lies between 0 and 100 percent");
  }
  return guarded("edgePlaceAt", [&] {
    const BRepAdaptor_Curve curve(edgeOf(*impl_, edgeId));
    return placeAt(curve, curve.FirstParameter() + (curve.LastParameter() - curve.FirstParameter()) * std::clamp(fraction, 0.0, 1.0));
  });
}

Curve::Nearest Curve::nearestTo(const std::array<double, 3>& point) const {
  return guarded("nearest", [&] {
    Nearest nearest;
    nearest.distance = std::numeric_limits<double>::max();
    const TopoDS_Vertex probe = BRepBuilderAPI_MakeVertex(toPnt(point)).Vertex();
    for (std::size_t k = 0; k < impl_->edges.size(); ++k) {
      BRepExtrema_DistShapeShape extrema(probe, impl_->edges[k]);
      if (!extrema.IsDone() || extrema.NbSolution() < 1 || !(extrema.Value() < nearest.distance - 1e-12)) {
        continue;
      }
      const BRepAdaptor_Curve adaptor(impl_->edges[k]);
      double parameter = adaptor.FirstParameter();
      if (extrema.SupportTypeShape2(1) == BRepExtrema_IsOnEdge) {
        extrema.ParOnEdgeS2(1, parameter);
      } else if (extrema.PointOnShape2(1).Distance(adaptor.Value(adaptor.LastParameter())) < sameVertex) {
        parameter = adaptor.LastParameter();
      }
      nearest = {static_cast<std::uint32_t>(k + 1), arcLengthTo(adaptor, parameter), toArray(extrema.PointOnShape2(1).XYZ()), extrema.Value()};
    }
    if (nearest.edge == 0) {
      throw std::runtime_error("the nearest point of the curve could not be found");
    }
    return nearest;
  });
}

std::vector<std::array<double, 3>> Curve::meetingPoints(const Curve& other) const {
  return guarded("intersection", [&] { return ordered(touching(*impl_, compoundOfEdges(*other.impl_))); });
}

std::vector<std::array<double, 3>> Curve::meetingPoints(const Frame& plane) const {
  return guarded("intersection", [&] {
    const Handle(Geom_Plane) surface = new Geom_Plane(toPln(plane));
    std::vector<Met> met;
    for (std::size_t k = 0; k < impl_->edges.size(); ++k) {
      const Trimmed geometry = geometryOf(impl_->edges[k]);
      const BRepAdaptor_Curve adaptor(impl_->edges[k]);
      const gp_Vec normal = toVec(plane.normal);
      const auto off = [&](double parameter) { return gp_Vec(toPnt(plane.origin), adaptor.Value(parameter)).Dot(normal); };
      if (adaptor.GetType() == GeomAbs_Line) {
        // A line parallel to the plane, in it or beside it, meets it nowhere in particular.
        const double from = off(geometry.first);
        const double to = off(geometry.last);
        if (std::abs(from - to) < 1e-12 * std::max(1.0, geometry.last - geometry.first)) {
          continue;
        }
        const double t = from / (from - to);
        if (t > -1e-9 && t < 1.0 + 1e-9) {
          const double parameter = geometry.first + (geometry.last - geometry.first) * std::clamp(t, 0.0, 1.0);
          met.push_back({adaptor.Value(parameter), k, arcLengthTo(adaptor, parameter)});
        }
        continue;
      }
      GeomAPI_IntCS crossing(new Geom_TrimmedCurve(geometry.curve, geometry.first, geometry.last), surface);
      if (!crossing.IsDone()) {
        continue;
      }
      for (int n = 1; n <= crossing.NbPoints(); ++n) {
        double u = 0.0;
        double v = 0.0;
        double parameter = 0.0;
        crossing.Parameters(n, u, v, parameter);
        met.push_back({crossing.Point(n), k, arcLengthTo(adaptor, parameter)});
      }
    }
    return ordered(std::move(met));
  });
}

std::vector<std::array<double, 3>> Curve::meetingPoints(const Solid& solid, std::uint32_t faceId) const {
  return guarded("intersection", [&] { return ordered(touching(*impl_, faceById(solid.impl_->shape, faceId))); });
}

Polyline Curve::polyline(double linearDeflection) const {
  if (!(linearDeflection > 0.0)) {
    throw std::invalid_argument("linear deflection must be strictly positive");
  }
  return guarded("polyline", [&] {
    Polyline lines;
    const auto add = [&](const gp_Pnt& point) {
      lines.positions.insert(lines.positions.end(),
                             {static_cast<float>(point.X()), static_cast<float>(point.Y()), static_cast<float>(point.Z())});
    };
    for (std::size_t k = 0; k < impl_->edges.size(); ++k) {
      const BRepAdaptor_Curve curve(impl_->edges[k]);
      const auto first = static_cast<std::uint32_t>(lines.positions.size() / 3);
      if (curve.GetType() == GeomAbs_Line) {
        add(curve.Value(curve.FirstParameter()));
        add(curve.Value(curve.LastParameter()));
      } else {
        const GCPnts_TangentialDeflection sampler(curve, 0.1, linearDeflection);
        for (int n = 1; n <= sampler.NbPoints(); ++n) {
          add(sampler.Value(n));
        }
      }
      lines.edgeRanges.insert(lines.edgeRanges.end(),
                              {static_cast<std::uint32_t>(k + 1), first, static_cast<std::uint32_t>(lines.positions.size() / 3) - first});
    }
    return lines;
  });
}

namespace {
constexpr const char* curveHeader = "monge3d-curve 1";
const char* unreadableCurve = "the copy of the curve kept in the part cannot be read";
}  // namespace

std::string Curve::toText() const {
  return guarded("write", [&] {
    std::ostringstream out;
    out.precision(17);
    out << curveHeader << '\n';
    if (impl_->support) {
      const Frame& f = *impl_->support;
      out << "plane";
      for (const auto* v : {&f.origin, &f.x, &f.y, &f.normal}) {
        out << ' ' << (*v)[0] << ' ' << (*v)[1] << ' ' << (*v)[2];
      }
      out << '\n';
    } else {
      out << "free\n";
    }
    out << impl_->edgeNames.size() << '\n';
    for (const std::string& name : impl_->edgeNames) {
      out << name << '\n';
    }
    // A compound even of one edge: the edges are read back as its children.
    BRep_Builder builder;
    TopoDS_Compound compound;
    builder.MakeCompound(compound);
    for (const TopoDS_Edge& edge : impl_->edges) {
      builder.Add(compound, edge);
    }
    BRepTools::Write(compound, out, Standard_False, Standard_False, TopTools_FormatVersion_VERSION_1);
    return out.str();
  });
}

Curve Curve::fromText(const std::string& text) {
  return guarded("read", [&] {
    std::istringstream in(text);
    std::string line;
    std::getline(in, line);
    if (!markers::is(line, "curve 1")) {
      throw std::runtime_error(unreadableCurve);
    }
    std::getline(in, line);
    std::optional<Frame> support;
    if (line.starts_with("plane")) {
      std::istringstream numbers(line.substr(5));
      Frame f;
      for (auto* v : {&f.origin, &f.x, &f.y, &f.normal}) {
        numbers >> (*v)[0] >> (*v)[1] >> (*v)[2];
      }
      support = f;
    }
    std::size_t count = 0;
    in >> count;
    in.ignore(1);
    std::vector<std::string> names;
    for (std::size_t k = 0; k < count && in; ++k) {
      std::getline(in, line);
      names.push_back(line);
    }
    TopoDS_Shape shape;
    BRep_Builder builder;
    BRepTools::Read(shape, in, builder);
    std::vector<TopoDS_Edge> edges;
    for (TopoDS_Iterator item(shape); item.More(); item.Next()) {
      edges.push_back(TopoDS::Edge(item.Value()));
    }
    if (edges.size() != names.size() || edges.empty()) {
      throw std::runtime_error(unreadableCurve);
    }
    return Curve(assemble(edges, std::move(names), support));
  });
}

}  // namespace kernel
