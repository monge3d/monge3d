// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "kernel_internal.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <numbers>
#include <optional>
#include <utility>
#include <vector>

#include <BRepAdaptor_Curve.hxx>
#include <BRepAdaptor_Surface.hxx>
#include <BRepBuilderAPI_Copy.hxx>
#include <BRepBuilderAPI_MakeEdge.hxx>
#include <BRepBuilderAPI_MakeVertex.hxx>
#include <BRepCheck_Analyzer.hxx>
#include <BRepLib.hxx>
#include <BRepTools_ReShape.hxx>
#include <BRep_Builder.hxx>
#include <BRep_Tool.hxx>
#include <ElSLib.hxx>
#include <Geom2d_Line.hxx>
#include <Geom_Circle.hxx>
#include <GeomAdaptor_Surface.hxx>
#include <Geom_ElementarySurface.hxx>
#include <Precision.hxx>
#include <TopExp.hxx>
#include <TopExp_Explorer.hxx>
#include <TopTools_IndexedDataMapOfShapeListOfShape.hxx>
#include <TopTools_IndexedMapOfShape.hxx>
#include <TopoDS.hxx>
#include <TopoDS_Iterator.hxx>
#include <gp_Circ.hxx>
#include <gp_Cone.hxx>
#include <gp_Cylinder.hxx>
#include <gp_Dir2d.hxx>
#include <gp_Lin.hxx>
#include <gp_Pnt2d.hxx>
#include <gp_Trsf.hxx>

namespace kernel::detail {
namespace {

constexpr double turn = 2.0 * std::numbers::pi;

std::vector<TopoDS_Shape> distinct(const TopTools_ListOfShape& shapes) {
  std::vector<TopoDS_Shape> out;
  for (const TopoDS_Shape& shape : shapes) {
    if (std::none_of(out.begin(), out.end(), [&](const TopoDS_Shape& known) { return known.IsSame(shape); })) {
      out.push_back(shape);
    }
  }
  return out;
}

struct Topology {
  TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
  TopTools_IndexedDataMapOfShapeListOfShape vertexEdges;
  explicit Topology(const TopoDS_Shape& shape) {
    TopExp::MapShapesAndAncestors(shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
    TopExp::MapShapesAndAncestors(shape, TopAbs_VERTEX, TopAbs_EDGE, vertexEdges);
  }
  std::vector<TopoDS_Shape> facesOf(const TopoDS_Shape& edge) const { return distinct(edgeFaces.FindFromKey(edge)); }
  std::vector<TopoDS_Shape> edgesAt(const TopoDS_Shape& vertex) const { return distinct(vertexEdges.FindFromKey(vertex)); }
  // An edge with one face on both sides, or degenerated: it bounds nothing.
  bool seam(const TopoDS_Shape& edge) const {
    if (BRep_Tool::Degenerated(TopoDS::Edge(edge))) {
      return true;
    }
    const auto faces = facesOf(edge);
    return faces.size() == 1 && BRep_Tool::IsClosed(TopoDS::Edge(edge), TopoDS::Face(faces.front()));
  }
};

bool sameCurve(const TopoDS_Edge& a, const TopoDS_Edge& b) {
  const BRepAdaptor_Curve first(a);
  const BRepAdaptor_Curve second(b);
  const double tolerance = std::max({Precision::Confusion(), BRep_Tool::Tolerance(a), BRep_Tool::Tolerance(b)});
  if (first.GetType() == GeomAbs_Circle && second.GetType() == GeomAbs_Circle) {
    const gp_Circ c1 = first.Circle();
    const gp_Circ c2 = second.Circle();
    return c1.Location().Distance(c2.Location()) <= tolerance && std::abs(c1.Radius() - c2.Radius()) <= tolerance &&
           c1.Axis().Direction().IsParallel(c2.Axis().Direction(), 1e-9);
  }
  if (first.GetType() == GeomAbs_Line && second.GetType() == GeomAbs_Line) {
    const gp_Lin l1 = first.Line();
    return l1.Direction().IsParallel(second.Line().Direction(), 1e-9) && l1.Distance(second.Line().Location()) <= tolerance;
  }
  return false;
}

bool sameFaces(const std::vector<TopoDS_Shape>& a, const std::vector<TopoDS_Shape>& b) {
  return a.size() == 2 && b.size() == 2 && !a[0].IsSame(a[1]) &&
         ((a[0].IsSame(b[0]) && a[1].IsSame(b[1])) || (a[0].IsSame(b[1]) && a[1].IsSame(b[0])));
}

// A cylinder or a cone, its angle `u` about its axis and `v` along it.
struct Turned {
  GeomAbs_SurfaceType type = GeomAbs_OtherSurface;
  gp_Cylinder cylinder;
  gp_Cone cone;

  static std::optional<Turned> of(const Handle(Geom_Surface) & surface) {
    const GeomAdaptor_Surface adaptor(surface);
    Turned out;
    out.type = adaptor.GetType();
    if (out.type == GeomAbs_Cylinder) {
      out.cylinder = adaptor.Cylinder();
    } else if (out.type == GeomAbs_Cone) {
      out.cone = adaptor.Cone();
    } else {
      return std::nullopt;
    }
    return out;
  }
  const gp_Ax3& position() const { return type == GeomAbs_Cylinder ? cylinder.Position() : cone.Position(); }
  gp_Pnt2d uv(const gp_Pnt& p) const {
    double u = 0.0;
    double v = 0.0;
    if (type == GeomAbs_Cylinder) {
      ElSLib::Parameters(cylinder, p, u, v);
    } else {
      ElSLib::Parameters(cone, p, u, v);
    }
    return {u, v};
  }
};

std::optional<Turned> turnedFace(const TopoDS_Face& face) { return Turned::of(BRep_Tool::Surface(face)); }

double signedAngle(const gp_Ax1& axis, const gp_Pnt& from, const gp_Pnt& to) {
  const gp_Vec along(axis.Direction());
  const gp_Vec a = gp_Vec(axis.Location(), from) - along * gp_Vec(axis.Location(), from).Dot(along);
  const gp_Vec b = gp_Vec(axis.Location(), to) - along * gp_Vec(axis.Location(), to).Dot(along);
  return std::atan2(a.Crossed(b).Dot(along), a.Dot(b));
}

TopoDS_Vertex startOf(const TopoDS_Edge& edge) { return TopExp::FirstVertex(edge, true); }

// The pcurves of a closed loop of edges on a turned surface, the loop starting at angle `u0`; nothing when an
// edge is not a circle about the axis or a line along the surface, or the loop does not follow on.
std::optional<std::vector<Handle(Geom2d_Curve)>> walked(const Turned& surface, const std::vector<TopoDS_Edge>& loop, double u0,
                                                        std::vector<double>* after = nullptr) {
  const gp_Ax3& frame = surface.position();
  const gp_Ax1 axis = frame.Axis();
  std::vector<Handle(Geom2d_Curve)> out;
  double u = u0;
  for (const TopoDS_Edge& edge : loop) {
    double f = 0.0;
    double l = 0.0;
    BRep_Tool::Range(edge, f, l);
    const bool back = edge.Orientation() == TopAbs_REVERSED;
    const double from = back ? l : f;
    const double to = back ? f : l;
    const BRepAdaptor_Curve curve(edge);
    const double tolerance = std::max({1e-7, BRep_Tool::Tolerance(edge), BRep_Tool::Tolerance(startOf(edge))});
    // Each edge from the angle of its own start, which its vertex may leave short of the end of the last by
    // its tolerance.
    const auto angleNear = [&](const gp_Pnt& point, double near) {
      const double gap = std::remainder(surface.uv(point).X() - near, turn);
      return std::abs(gap) * gp_Lin(axis).Distance(point) <= tolerance ? std::optional<double>(near + gap) : std::nullopt;
    };
    const gp_Pnt start = curve.Value(from);
    const auto here = angleNear(start, u);
    if (!here) {
      return std::nullopt;
    }
    if (curve.GetType() == GeomAbs_Circle) {
      const gp_Circ circle = curve.Circle();
      if (!circle.Axis().Direction().IsParallel(axis.Direction(), 1e-9) || gp_Lin(axis).Distance(circle.Location()) > tolerance) {
        return std::nullopt;
      }
      const double sense = (circle.Axis().Direction().Dot(axis.Direction()) > 0.0 ? 1.0 : -1.0) * (frame.Direct() ? 1.0 : -1.0);
      out.push_back(new Geom2d_Line(gp_Pnt2d(*here - sense * from, surface.uv(start).Y()), gp_Dir2d(sense, 0.0)));
      u = *here + sense * (to - from);
    } else if (curve.GetType() == GeomAbs_Line) {
      const double vf = surface.uv(curve.Value(f)).Y();
      const double k = (surface.uv(curve.Value(l)).Y() - vf) / (l - f);
      if (std::abs(std::abs(k) - 1.0) > 1e-7) {
        return std::nullopt;
      }
      out.push_back(new Geom2d_Line(gp_Pnt2d(*here, vf - k * f), gp_Dir2d(0.0, k > 0.0 ? 1.0 : -1.0)));
      u = *here;
    } else {
      return std::nullopt;
    }
    if (after != nullptr) {
      after->push_back(u);
    }
  }
  return out;
}

// The edges of a face seen forward but its seam, as the face runs them: the loop from `top` back to it, then
// what is left. Nothing when the face has holes or the loop is not one chain.
std::optional<std::pair<std::vector<TopoDS_Edge>, std::vector<TopoDS_Edge>>> loopsOf(const TopoDS_Face& face, const TopoDS_Edge& seam,
                                                                                    const TopoDS_Vertex& top) {
  int wires = 0;
  for (TopoDS_Iterator it(face); it.More(); it.Next()) {
    ++wires;
  }
  std::vector<TopoDS_Edge> left;
  for (TopExp_Explorer edge(face, TopAbs_EDGE); edge.More(); edge.Next()) {
    if (!edge.Current().IsSame(seam)) {
      left.push_back(TopoDS::Edge(edge.Current()));
    }
  }
  if (wires != 1) {
    return std::nullopt;
  }
  std::vector<TopoDS_Edge> upper;
  TopoDS_Vertex at = top;
  do {
    const auto from = [&](const TopoDS_Edge& edge) { return startOf(edge).IsSame(at); };
    const auto next = std::find_if(left.begin(), left.end(), from);
    if (next == left.end() || std::find_if(next + 1, left.end(), from) != left.end()) {
      return std::nullopt;
    }
    upper.push_back(*next);
    at = TopExp::LastVertex(*next, true);
    left.erase(next);
  } while (!at.IsSame(top));
  return std::make_pair(upper, left);
}

// One face of the chain: its seam runs from `bottom` up to `top`, and is moved to run from `newBottom` up to `newTop`.
struct Link {
  TopoDS_Face face;
  TopoDS_Edge seam;
  TopoDS_Vertex top;
  TopoDS_Vertex bottom;
  TopoDS_Edge circle;
  TopoDS_Vertex newTop;
  TopoDS_Vertex newBottom;
  TopoDS_Edge newCircle;
};

// The face rebuilt on its surface turned to start at the new seam, its seam and its closed circles replaced.
std::optional<TopoDS_Face> rebuilt(const Link& link, const TopoDS_Edge& newSeam, const TopoDS_Edge* oldTopCircle,
                                   const TopoDS_Edge* newTopCircle) {
  const TopoDS_Face face = TopoDS::Face(link.face.Oriented(TopAbs_FORWARD));
  auto loops = loopsOf(face, link.seam, link.top);
  if (!loops) {
    return std::nullopt;
  }
  std::vector<TopoDS_Edge> upper = std::move(loops->first);
  std::vector<TopoDS_Edge> lower = std::move(loops->second);
  if (lower.size() != 1 || !lower.front().IsSame(link.circle)) {
    return std::nullopt;
  }
  lower.front() = TopoDS::Edge(link.newCircle.Oriented(lower.front().Orientation()));
  if (oldTopCircle != nullptr) {
    if (upper.size() != 1 || !upper.front().IsSame(*oldTopCircle)) {
      return std::nullopt;
    }
    upper.front() = TopoDS::Edge(newTopCircle->Oriented(upper.front().Orientation()));
  } else {
    const auto start = std::find_if(upper.begin(), upper.end(), [&](const TopoDS_Edge& edge) { return startOf(edge).IsSame(link.newTop); });
    if (start == upper.end()) {
      return std::nullopt;
    }
    std::rotate(upper.begin(), start, upper.end());
  }

  const Handle(Geom_ElementarySurface) old = Handle(Geom_ElementarySurface)::DownCast(BRep_Tool::Surface(face));
  const auto oldTurned = turnedFace(face);
  if (old.IsNull() || !oldTurned) {
    return std::nullopt;
  }
  const gp_Pnt top = BRep_Tool::Pnt(link.newTop);
  const double u = oldTurned->uv(top).X();
  const Handle(Geom_ElementarySurface) surface =
      Handle(Geom_ElementarySurface)::DownCast(old->Rotated(old->Position().Axis(), old->Position().Direct() ? u : -u));
  const auto turned = Turned::of(surface);
  if (!turned || std::abs(std::remainder(turned->uv(top).X(), turn)) > 1e-9) {
    return std::nullopt;
  }

  std::vector<TopoDS_Edge> wire{TopoDS::Edge(newSeam.Oriented(TopAbs_FORWARD))};
  wire.insert(wire.end(), upper.begin(), upper.end());
  wire.push_back(TopoDS::Edge(newSeam.Oriented(TopAbs_REVERSED)));
  wire.insert(wire.end(), lower.begin(), lower.end());
  std::vector<double> through;
  auto curves = walked(*turned, wire, 0.0, &through);
  if (!curves) {
    return std::nullopt;
  }
  const double rise = through[upper.size()];
  if (std::abs(std::abs(rise) - turn) > 1e-4) {
    return std::nullopt;
  }
  if (rise < 0.0) {
    through.clear();
    curves = walked(*turned, wire, turn, &through);
    if (!curves) {
      return std::nullopt;
    }
  }
  if (std::abs(through.back() - (rise < 0.0 ? turn : 0.0)) > 1e-4) {
    return std::nullopt;
  }

  BRep_Builder builder;
  const double tolerance = BRep_Tool::Tolerance(face);
  TopoDS_Face out;
  builder.MakeFace(out, surface, tolerance);
  TopoDS_Wire made;
  builder.MakeWire(made);
  for (const TopoDS_Edge& edge : wire) {
    builder.Add(made, edge);
  }
  made.Closed(true);
  builder.Add(out, made);
  const std::size_t down = upper.size() + 1;
  builder.UpdateEdge(newSeam, (*curves)[0], (*curves)[down], out, BRep_Tool::Tolerance(newSeam));
  for (std::size_t k = 0; k < wire.size(); ++k) {
    if (k != 0 && k != down) {
      builder.UpdateEdge(wire[k], (*curves)[k], out, BRep_Tool::Tolerance(wire[k]));
    }
  }
  return out;
}

// A face with one closed edge put in place of another.
TopoDS_Face substituted(const TopoDS_Face& face, const TopoDS_Edge& old, const TopoDS_Edge& replacement) {
  const TopoDS_Face forward = TopoDS::Face(face.Oriented(TopAbs_FORWARD));
  TopLoc_Location location;
  const Handle(Geom_Surface) surface = BRep_Tool::Surface(forward, location);
  BRep_Builder builder;
  TopoDS_Face out;
  builder.MakeFace(out, surface, location, BRep_Tool::Tolerance(forward));
  for (TopoDS_Iterator wire(forward); wire.More(); wire.Next()) {
    TopoDS_Wire made;
    builder.MakeWire(made);
    for (TopoDS_Iterator edge(wire.Value().Oriented(TopAbs_FORWARD)); edge.More(); edge.Next()) {
      builder.Add(made, edge.Value().IsSame(old) ? replacement.Oriented(edge.Value().Orientation()) : edge.Value());
    }
    made.Closed(true);
    builder.Add(out, made.Oriented(wire.Value().Orientation()));
  }
  BRepLib::BuildPCurveForEdgeOnPlane(replacement, out);
  return out;
}

// The one seam of a cylinder or cone, when it has one.
std::optional<TopoDS_Edge> seamOf(const TopoDS_Face& face) {
  if (!turnedFace(face)) {
    return std::nullopt;
  }
  std::vector<TopoDS_Edge> seams;
  for (TopExp_Explorer edge(face, TopAbs_EDGE); edge.More(); edge.Next()) {
    const TopoDS_Edge& e = TopoDS::Edge(edge.Current());
    if (!BRep_Tool::Degenerated(e) && BRep_Tool::IsClosed(e, face) &&
        std::none_of(seams.begin(), seams.end(), [&](const TopoDS_Edge& known) { return known.IsSame(e); })) {
      seams.push_back(e);
    }
  }
  if (seams.size() != 1) {
    return std::nullopt;
  }
  return seams.front();
}

// The two pieces of one curve between the same two faces that alone meet at `vertex` besides seams.
std::optional<std::array<TopoDS_Edge, 2>> piecesAt(const Topology& topology, const TopoDS_Vertex& vertex) {
  std::vector<TopoDS_Edge> pieces;
  for (const TopoDS_Shape& edge : topology.edgesAt(vertex)) {
    if (!topology.seam(edge)) {
      pieces.push_back(TopoDS::Edge(edge));
    }
  }
  if (pieces.size() != 2 || !sameCurve(pieces[0], pieces[1]) || !sameFaces(topology.facesOf(pieces[0]), topology.facesOf(pieces[1]))) {
    return std::nullopt;
  }
  return std::array<TopoDS_Edge, 2>{pieces[0], pieces[1]};
}

bool seamEndsInCurve(const TopoDS_Shape& shape) {
  const Topology topology(shape);
  for (TopExp_Explorer explorer(shape, TopAbs_FACE); explorer.More(); explorer.Next()) {
    if (const auto seam = seamOf(TopoDS::Face(explorer.Current()))) {
      TopoDS_Vertex a;
      TopoDS_Vertex b;
      TopExp::Vertices(*seam, a, b);
      if (piecesAt(topology, a) || piecesAt(topology, b)) {
        return true;
      }
    }
  }
  return false;
}

// The seam of `face` that ends at `split` moved to `target`, with the chain of seams below it: each ends on a
// closed circle about the axis, shared with the next face of revolution whose seam starts there, down to a plane.
std::optional<TopoDS_Shape> movedTo(const TopoDS_Shape& shape, const Topology& topology, const TopoDS_Face& face,
                                    const TopoDS_Edge& faceSeam, const TopoDS_Vertex& split, const TopoDS_Vertex& target) {
  const gp_Ax1 axis = turnedFace(face)->position().Axis();
  std::vector<Link> chain;
  TopoDS_Face current = face;
  TopoDS_Edge seam = faceSeam;
  TopoDS_Vertex top = split;
  TopoDS_Face plane;
  for (int depth = 0; depth < 16 && plane.IsNull(); ++depth) {
    TopoDS_Vertex v1;
    TopoDS_Vertex v2;
    TopExp::Vertices(seam, v1, v2);
    const TopoDS_Vertex bottom = v1.IsSame(top) ? v2 : v1;
    if (bottom.IsSame(top)) {
      return std::nullopt;
    }
    std::vector<TopoDS_Edge> circles;
    std::vector<TopoDS_Edge> next;
    for (const TopoDS_Shape& edge : topology.edgesAt(bottom)) {
      if (!edge.IsSame(seam)) {
        (topology.seam(edge) ? next : circles).push_back(TopoDS::Edge(edge));
      }
    }
    if (circles.size() != 1 || next.size() > 1 || !BRep_Tool::IsClosed(circles.front()) ||
        BRepAdaptor_Curve(circles.front()).GetType() != GeomAbs_Circle) {
      return std::nullopt;
    }
    const auto sides = topology.facesOf(circles.front());
    if (sides.size() != 2) {
      return std::nullopt;
    }
    const TopoDS_Face other = TopoDS::Face(sides[0].IsSame(current) ? sides[1] : sides[0]);
    chain.push_back({current, seam, top, bottom, circles.front(), {}, {}, {}});
    if (next.empty()) {
      if (BRepAdaptor_Surface(other, false).GetType() != GeomAbs_Plane) {
        return std::nullopt;
      }
      plane = other;
      continue;
    }
    const auto turned = turnedFace(other);
    if (!turned || !topology.facesOf(next.front()).front().IsSame(other) ||
        !turned->position().Direction().IsParallel(axis.Direction(), 1e-9) ||
        gp_Lin(axis).Distance(turned->position().Location()) > Precision::Confusion()) {
      return std::nullopt;
    }
    current = other;
    seam = next.front();
    top = bottom;
  }
  if (plane.IsNull()) {
    return std::nullopt;
  }

  gp_Trsf turning;
  turning.SetRotation(axis, signedAngle(axis, BRep_Tool::Pnt(split), BRep_Tool::Pnt(target)));
  for (std::size_t k = 0; k < chain.size(); ++k) {
    Link& link = chain[k];
    link.newTop = k == 0 ? target : chain[k - 1].newBottom;
    const gp_Pnt moved = BRep_Tool::Pnt(link.bottom).Transformed(turning);
    link.newBottom = BRepBuilderAPI_MakeVertex(moved).Vertex();
    BRep_Builder().UpdateVertex(link.newBottom, BRep_Tool::Tolerance(link.bottom));
    const gp_Circ circle = BRepAdaptor_Curve(link.circle).Circle();
    const gp_Circ placed(gp_Ax2(circle.Location(), circle.Axis().Direction(), gp_Dir(gp_Vec(circle.Location(), moved))), circle.Radius());
    const Handle(Geom_Curve) closed = new Geom_Circle(placed);
    BRepBuilderAPI_MakeEdge edge(closed, link.newBottom, link.newBottom, 0.0, turn);
    if (!edge.IsDone()) {
      return std::nullopt;
    }
    link.newCircle = edge.Edge();
    BRep_Builder().UpdateEdge(link.newCircle, BRep_Tool::Tolerance(link.circle));
  }
  BRepTools_ReShape reshape;
  for (std::size_t k = 0; k < chain.size(); ++k) {
    const Link& link = chain[k];
    BRepBuilderAPI_MakeEdge seamEdge(link.newBottom, link.newTop);
    if (!seamEdge.IsDone()) {
      return std::nullopt;
    }
    const auto remade = rebuilt(link, seamEdge.Edge(), k == 0 ? nullptr : &chain[k - 1].circle, k == 0 ? nullptr : &chain[k - 1].newCircle);
    if (!remade) {
      return std::nullopt;
    }
    reshape.Replace(link.face.Oriented(TopAbs_FORWARD), *remade);
  }
  reshape.Replace(plane.Oriented(TopAbs_FORWARD), substituted(plane, chain.back().circle, chain.back().newCircle));
  return reshape.Apply(shape);
}

// Moves one seam that ends inside a curve to one end of that curve; nothing when there is none to move.
std::optional<TopoDS_Shape> movedOnce(const TopoDS_Shape& shape) {
  const Topology topology(shape);
  for (TopExp_Explorer explorer(shape, TopAbs_FACE); explorer.More(); explorer.Next()) {
    const TopoDS_Face& face = TopoDS::Face(explorer.Current());
    const auto seam = seamOf(face);
    if (!seam) {
      continue;
    }
    std::array<TopoDS_Vertex, 2> ends;
    TopExp::Vertices(*seam, ends[0], ends[1]);
    for (const TopoDS_Vertex& split : ends) {
      const auto pieces = piecesAt(topology, split);
      if (!pieces) {
        continue;
      }
      for (const TopoDS_Edge& piece : *pieces) {
        TopoDS_Vertex a;
        TopoDS_Vertex b;
        TopExp::Vertices(piece, a, b);
        const TopoDS_Vertex target = a.IsSame(split) ? b : a;
        if (target.IsSame(split)) {
          continue;
        }
        if (auto moved = movedTo(shape, topology, face, *seam, split, target)) {
          return moved;
        }
      }
    }
  }
  return std::nullopt;
}

}  // namespace

TopTools_MapOfShape needlessVertices(const TopoDS_Shape& shape) {
  const Topology topology(shape);
  TopTools_MapOfShape out;
  for (int v = 1; v <= topology.vertexEdges.Extent(); ++v) {
    const auto edges = topology.edgesAt(topology.vertexEdges.FindKey(v));
    if (edges.size() == 2 && !topology.seam(edges[0]) && !topology.seam(edges[1]) &&
        sameCurve(TopoDS::Edge(edges[0]), TopoDS::Edge(edges[1])) && sameFaces(topology.facesOf(edges[0]), topology.facesOf(edges[1]))) {
      out.Add(topology.vertexEdges.FindKey(v));
    }
  }
  return out;
}

Combined seamsOffCurves(const Combined& input) {
  if (!seamEndsInCurve(input.shape)) {
    return input;
  }
  BRepBuilderAPI_Copy copy(input.shape);
  TopoDS_Shape shape = copy.Shape();
  bool moved = false;
  for (int round = 0; round < 8; ++round) {
    const auto next = movedOnce(shape);
    if (!next) {
      break;
    }
    shape = *next;
    moved = true;
  }
  if (!moved || !BRepCheck_Analyzer(shape).IsValid() ||
      countSubshapes(shape, TopAbs_FACE) != countSubshapes(input.shape, TopAbs_FACE) ||
      std::abs(volumeOf(shape) - volumeOf(input.shape)) > 1e-9 * std::max(1.0, std::abs(volumeOf(input.shape)))) {
    return input;
  }
  return {shape, input.names};
}

}  // namespace kernel::detail
