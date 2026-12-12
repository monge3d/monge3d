// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "kernel_internal.hpp"

#include <BRepAdaptor_Curve.hxx>
#include <BRepAdaptor_Surface.hxx>
#include <BRepAlgoAPI_Common.hxx>
#include <BRepAlgoAPI_Cut.hxx>
#include <BRepBuilderAPI_MakeSolid.hxx>
#include <BRepBuilderAPI_Sewing.hxx>
#include <BRepLib.hxx>
#include <BRepPrimAPI_MakeHalfSpace.hxx>
#include <ElSLib.hxx>
#include <GeomAPI_Interpolate.hxx>
#include <Geom_BSplineCurve.hxx>
#include <Geom_BSplineSurface.hxx>
#include <Precision.hxx>
#include <Standard_Failure.hxx>
#include <TColStd_Array1OfInteger.hxx>
#include <TColStd_Array1OfReal.hxx>
#include <TColStd_Array2OfReal.hxx>
#include <TColStd_HArray1OfReal.hxx>
#include <TColgp_Array2OfPnt.hxx>
#include <TColgp_HArray1OfPnt.hxx>
#include <TopoDS_Shell.hxx>
#include <TopoDS_Solid.hxx>
#include <BRepAlgoAPI_Fuse.hxx>
#include <BRepBuilderAPI_MakeEdge.hxx>
#include <BRepBuilderAPI_MakeFace.hxx>
#include <BRepBuilderAPI_MakeShape.hxx>
#include <BRepBuilderAPI_MakeVertex.hxx>
#include <BRepBuilderAPI_MakeWire.hxx>
#include <BRepCheck_Analyzer.hxx>
#include <BRepClass3d_SolidClassifier.hxx>
#include <BRepClass_FaceClassifier.hxx>
#include <BRepPrimAPI_MakePrism.hxx>
#include <BRepPrimAPI_MakeRevol.hxx>
#include <BRepTools.hxx>
#include <BRep_Tool.hxx>
#include <GC_MakeArcOfCircle.hxx>
#include <Geom_TrimmedCurve.hxx>
#include <TopExp.hxx>
#include <TopExp_Explorer.hxx>
#include <TopTools_IndexedDataMapOfShapeListOfShape.hxx>
#include <TopTools_IndexedMapOfShape.hxx>
#include <TopTools_ListOfShape.hxx>
#include <TopoDS.hxx>
#include <gp_Ax1.hxx>
#include <gp_Ax2.hxx>
#include <gp_Circ.hxx>
#include <gp_Cone.hxx>
#include <gp_Cylinder.hxx>
#include <gp_Lin.hxx>
#include <gp_Pln.hxx>

#include <algorithm>
#include <array>
#include <cmath>
#include <limits>
#include <numbers>
#include <optional>
#include <string>
#include <tuple>
#include <utility>
#include <vector>

namespace kernel::detail {

namespace {

constexpr double parallel = 1.0 - 1e-9;

struct Side {
  TopoDS_Face face;
  gp_Dir into;    // in the face, square to the edge, away from it
  // How far the face runs square to the edge, to the nearest straight edge parallel to it that spans
  // it (`bounded`), else `reach`.
  double width = 0.0;
  bool bounded = false;
};

std::optional<gp_Dir> planeNormal(const TopoDS_Face& face) {
  const BRepAdaptor_Surface surface(face);
  if (surface.GetType() != GeomAbs_Plane) {
    return std::nullopt;
  }
  gp_Dir normal = surface.Plane().Axis().Direction();
  if (face.Orientation() == TopAbs_REVERSED) {
    normal.Reverse();
  }
  return normal;
}

bool inside(const TopoDS_Face& face, const gp_Pnt& point) {
  const BRepClass_FaceClassifier classifier(face, point, 1e-7);
  return classifier.State() == TopAbs_IN;
}

std::optional<Side> sideOf(const TopoDS_Face& face, const TopoDS_Edge& edge, const gp_Pnt& start, const gp_Dir& along, double length,
                           double reach) {
  const std::optional<gp_Dir> normal = planeNormal(face);
  if (!normal) {
    return std::nullopt;
  }
  Side side{face, gp_Dir(normal->Crossed(along))};
  const double step = 1e-3 * std::min(reach, length);
  if (!inside(face, start.Translated(gp_Vec(along) * (length / 2.0) + gp_Vec(side.into) * step))) {
    side.into.Reverse();
  }
  double nearest = reach;
  for (TopExp_Explorer it(face, TopAbs_EDGE); it.More(); it.Next()) {
    const TopoDS_Edge& other = TopoDS::Edge(it.Current());
    if (other.IsSame(edge)) {
      continue;
    }
    const BRepAdaptor_Curve curve(other);
    if (curve.GetType() != GeomAbs_Line || std::abs(curve.Line().Direction().Dot(along)) < parallel) {
      continue;
    }
    const gp_Vec offset(start, curve.Value(curve.FirstParameter()));
    const double across = offset.Dot(gp_Vec(side.into));
    const double a = gp_Vec(start, curve.Value(curve.FirstParameter())).Dot(gp_Vec(along));
    const double b = gp_Vec(start, curve.Value(curve.LastParameter())).Dot(gp_Vec(along));
    // Only an edge that spans the whole length bounds the strip: a shorter one leaves a step in it.
    if (across > 1e-7 && across < nearest && std::min(a, b) < 1e-7 && std::max(a, b) > length - 1e-7) {
      nearest = across;
      side.bounded = true;
    }
  }
  side.width = nearest;
  return side;
}

// The strip of the face from the edge out to `extent` lies inside it: no other edge cuts into it. Where
// the region is cut away (`body` given), a hole or a pocket of the face may open in the strip: the cut
// leaves its void as it is, as the chamfer or the blend trimmed by its walls would. A chamfer's strip
// may also run past the outer boundary of the face onto void (`pastOutline`); a blend's may not. Onto
// material, as at a boss, the strip is refused.
// `pointAt(at, across)` is the point of the strip a fraction `at` along the edge, `across` away from it.
template <class PointAt>
bool stripInside(const Side& side, const std::vector<double>& positions, const PointAt& pointAt, double extent,
                 const TopoDS_Shape* body, bool pastOutline) {
  std::optional<TopoDS_Face> outline;
  for (const double at : positions) {
    for (const double across : {0.02, 0.5, 0.98}) {
      const gp_Pnt point = pointAt(at, across * extent);
      if (inside(side.face, point)) {
        continue;
      }
      if (body == nullptr) {
        return false;
      }
      if (pastOutline) {
        if (BRepClass3d_SolidClassifier(*body, point, 1e-7).State() != TopAbs_OUT) {
          return false;
        }
        continue;
      }
      if (!outline) {
        if (!planeNormal(side.face)) {
          return false;
        }
        const TopoDS_Face forward = TopoDS::Face(side.face.Oriented(TopAbs_FORWARD));
        BRepBuilderAPI_MakeFace filled(BRep_Tool::Surface(forward), BRepTools::OuterWire(forward), true);
        if (!filled.IsDone()) {
          return false;
        }
        outline = filled.Face();
      }
      if (!inside(*outline, point) || BRepClass3d_SolidClassifier(*body, point, 1e-7).State() != TopAbs_OUT) {
        return false;
      }
    }
  }
  return true;
}

gp_Dir tangentAt(const TopoDS_Edge& edge, const TopoDS_Vertex& vertex) {
  const BRepAdaptor_Curve curve(edge);
  gp_Pnt point;
  gp_Vec tangent;
  curve.D1(BRep_Tool::Parameter(vertex, edge), point, tangent);
  return {tangent};
}

// Another edge of the set, of the same symmetric distance and on a face of this one, leaves the vertex
// along the same line: their sections are the same there and meet.
bool continued(const TopTools_IndexedDataMapOfShapeListOfShape& edgeFaces, const std::vector<OverflowEdge>& all, const OverflowEdge& given,
               const TopoDS_Vertex& vertex) {
  if (!given.first.IsNull() || !edgeFaces.Contains(given.edge)) {
    return false;
  }
  const gp_Dir own = tangentAt(given.edge, vertex);
  const TopTools_ListOfShape& faces = edgeFaces.FindFromKey(given.edge);
  for (const OverflowEdge& other : all) {
    if (other.edge.IsSame(given.edge) || !other.first.IsNull() || std::abs(other.size - given.size) > 1e-9 * std::max(1.0, given.size) ||
        !edgeFaces.Contains(other.edge)) {
      continue;
    }
    const TopTools_ListOfShape& beside = edgeFaces.FindFromKey(other.edge);
    if (std::none_of(beside.begin(), beside.end(), [&](const TopoDS_Shape& face) {
          return std::any_of(faces.begin(), faces.end(), [&](const TopoDS_Shape& mine) { return mine.IsSame(face); });
        })) {
      continue;
    }
    TopoDS_Vertex first;
    TopoDS_Vertex last;
    TopExp::Vertices(other.edge, first, last);
    for (const TopoDS_Vertex& end : {first, last}) {
      if (end.IsSame(vertex) && std::abs(tangentAt(other.edge, end).Dot(own)) >= parallel) {
        return true;
      }
    }
  }
  return false;
}

// The faces at an end of the edge other than its own two must be planes square to it, so that the
// section swept from one end to the other ends where the body does, unless the edge goes on there
// into another of the set (`joined`).
template <class Joined>
bool squareEnds(const TopTools_IndexedDataMapOfShapeListOfShape& vertexFaces, const TopoDS_Edge& edge, const TopoDS_Face& a,
                const TopoDS_Face& b, const Joined& joined) {
  TopoDS_Vertex first;
  TopoDS_Vertex last;
  TopExp::Vertices(edge, first, last);
  for (const TopoDS_Vertex& vertex : {first, last}) {
    if (!vertexFaces.Contains(vertex)) {
      return false;
    }
    if (joined(vertex)) {
      continue;
    }
    const gp_Dir along = tangentAt(edge, vertex);
    int ends = 0;
    for (const TopoDS_Shape& shape : vertexFaces.FindFromKey(vertex)) {
      if (shape.IsSame(a) || shape.IsSame(b)) {
        continue;
      }
      const std::optional<gp_Dir> normal = planeNormal(TopoDS::Face(shape));
      if (!normal || std::abs(normal->Dot(along)) < parallel) {
        return false;
      }
      ++ends;
    }
    if (ends == 0) {
      return false;
    }
  }
  return true;
}

struct Section {
  TopoDS_Shape region;
  TopoDS_Shape blendFace;
  bool convex = false;
  double volume = 0.0;
  std::string name;
};

std::vector<TopoDS_Face> facesBeside(const TopTools_IndexedDataMapOfShapeListOfShape& edgeFaces, const TopoDS_Edge& edge) {
  std::vector<TopoDS_Face> faces;
  for (const TopoDS_Shape& face : edgeFaces.FindFromKey(edge)) {
    if (std::none_of(faces.begin(), faces.end(), [&](const TopoDS_Face& known) { return known.IsSame(face); })) {
      faces.push_back(TopoDS::Face(face));
    }
  }
  return faces;
}

// How far along a face beside the edge the chamfer reaches.
double setback(const OverflowEdge& given, const TopoDS_Face& face) {
  return given.first.IsNull() || face.IsSame(given.first) ? given.size : given.second;
}

// Read on the body, not on the normals of the faces, whose senses an imported or rebuilt face may
// not keep: the wedge between the faces is material where the edge is convex.
std::optional<bool> convexAt(const TopoDS_Shape& shape, const gp_Pnt& inWedge) {
  const BRepClass3d_SolidClassifier material(shape, inWedge, 1e-7);
  if (material.State() != TopAbs_IN && material.State() != TopAbs_OUT) {
    return std::nullopt;
  }
  return material.State() == TopAbs_IN;
}

struct Profile {
  TopoDS_Face face;
  TopoDS_Edge across;  // the edge that sweeps into the blend face
};

std::optional<Profile> profileOf(const gp_Pnt& corner, const gp_Pnt& onA, const gp_Pnt& onB, const gp_Vec& ua, const gp_Dir& normal,
                                 bool chamfer) {
  // The edges share their vertices: a wire that welded them itself would replace the edges, and
  // the face swept from the arc would no longer be found by it.
  const TopoDS_Vertex atCorner = BRepBuilderAPI_MakeVertex(corner);
  const TopoDS_Vertex atA = BRepBuilderAPI_MakeVertex(onA);
  const TopoDS_Vertex atB = BRepBuilderAPI_MakeVertex(onB);
  TopoDS_Edge across;
  if (chamfer) {
    across = BRepBuilderAPI_MakeEdge(atA, atB);
  } else {
    const GC_MakeArcOfCircle arc(onA, -ua, onB);
    if (!arc.IsDone()) {
      return std::nullopt;
    }
    BRepBuilderAPI_MakeEdge made(arc.Value(), atA, atB);
    if (!made.IsDone()) {
      return std::nullopt;
    }
    across = made.Edge();
  }
  BRepBuilderAPI_MakeWire wire(BRepBuilderAPI_MakeEdge(atCorner, atA), across, BRepBuilderAPI_MakeEdge(atB, atCorner));
  if (!wire.IsDone()) {
    return std::nullopt;
  }
  BRepBuilderAPI_MakeFace face(gp_Pln(corner, normal), wire.Wire(), true);
  if (!face.IsDone()) {
    return std::nullopt;
  }
  return Profile{face.Face(), across};
}

std::optional<Section> sweptSection(BRepBuilderAPI_MakeShape& sweep, const TopoDS_Edge& across, bool convex, const std::string& name) {
  if (!sweep.IsDone()) {
    return std::nullopt;
  }
  Section section;
  section.region = sweep.Shape();
  section.convex = convex;
  section.volume = volumeOf(section.region);
  section.name = name;
  for (const TopoDS_Shape& face : sweep.Generated(across)) {
    if (face.ShapeType() == TopAbs_FACE) {
      section.blendFace = face;
    }
  }
  if (section.blendFace.IsNull() || !(section.volume > 0.0)) {
    return std::nullopt;
  }
  return section;
}

// A face beside a full circle, read in the half-plane through the axis and the vertex of the circle:
// a plane square to the axis, or a cylinder or cone on it, each a straight line there.
// `span` is the angle of the arc from `start`; on a part of a circle, arcs on the axis bound the face too.
std::optional<Side> turnedSideOf(const TopoDS_Face& face, const TopoDS_Edge& edge, const gp_Ax1& axis, const gp_Pnt& start,
                                 const gp_Dir& radial, double step, double reach, double span) {
  const bool full = span >= 2.0 * std::numbers::pi - 1e-7;
  const gp_Lin line(axis);
  const auto onAxis = [&](const gp_Ax1& other) {
    return std::abs(other.Direction().Dot(axis.Direction())) >= parallel && line.Distance(other.Location()) < 1e-6;
  };
  const BRepAdaptor_Surface surface(face);
  std::optional<gp_Dir> meridian;
  if (surface.GetType() == GeomAbs_Plane) {
    if (std::abs(surface.Plane().Axis().Direction().Dot(axis.Direction())) >= parallel) {
      meridian = radial;
    }
  } else if (surface.GetType() == GeomAbs_Cylinder) {
    if (onAxis(surface.Cylinder().Axis())) {
      meridian = axis.Direction();
    }
  } else if (surface.GetType() == GeomAbs_Cone) {
    if (onAxis(surface.Cone().Axis()) && start.Distance(surface.Cone().Apex()) > 1e-6) {
      meridian = gp_Dir(gp_Vec(surface.Cone().Apex(), start));
    }
  }
  if (!meridian) {
    return std::nullopt;
  }
  Side side{face, *meridian};
  bool found = false;
  // Away from the vertex, where a seam runs, and at more than one place, should a hole touch the edge.
  const std::array<double, 3> probes = full ? std::array<double, 3>{1.0, 2.7, 4.4} : std::array<double, 3>{0.3 * span, 0.5 * span, 0.7 * span};
  for (const double angle : probes) {
    const gp_Vec offset = gp_Vec(*meridian) * step;
    if (inside(face, start.Translated(offset).Rotated(axis, angle))) {
      found = true;
    } else if (inside(face, start.Translated(-offset).Rotated(axis, angle))) {
      side.into.Reverse();
      found = true;
    }
    if (found) {
      break;
    }
  }
  if (!found) {
    return std::nullopt;
  }
  double nearest = reach;
  for (TopExp_Explorer it(face, TopAbs_EDGE); it.More(); it.Next()) {
    const TopoDS_Edge& other = TopoDS::Edge(it.Current());
    if (other.IsSame(edge) || BRep_Tool::Degenerated(other)) {
      continue;
    }
    const BRepAdaptor_Curve curve(other);
    if (curve.GetType() != GeomAbs_Circle || !onAxis(curve.Circle().Axis()) ||
        (full && curve.LastParameter() - curve.FirstParameter() < 2.0 * std::numbers::pi - 1e-7)) {
      continue;
    }
    const gp_Pnt there = curve.Circle().Location().Translated(gp_Vec(radial) * curve.Circle().Radius());
    const double across = gp_Vec(start, there).Dot(gp_Vec(side.into));
    if (across > 1e-7 && across < nearest) {
      nearest = across;
      side.bounded = true;
    }
  }
  side.width = nearest;
  return side;
}

// The chamfer of a circle or an arc of it: its section turned about the axis of the circle. An arc
// ends where it goes on into another edge of the set or on planes through the axis.
std::optional<Section> turnedSectionOf(const TopoDS_Shape& shape, const TopTools_IndexedDataMapOfShapeListOfShape& edgeFaces,
                                       const TopTools_IndexedDataMapOfShapeListOfShape& vertexFaces, const std::vector<OverflowEdge>& all,
                                       const OverflowEdge& given) {
  const TopoDS_Edge& edge = given.edge;
  const BRepAdaptor_Curve curve(edge);
  const double span = std::min(curve.LastParameter() - curve.FirstParameter(), 2.0 * std::numbers::pi);
  const bool full = span >= 2.0 * std::numbers::pi - 1e-7;
  if (!(span > 1e-6)) {
    return std::nullopt;
  }
  const std::vector<TopoDS_Face> faces = facesBeside(edgeFaces, edge);
  if (faces.size() != 2) {
    return std::nullopt;
  }
  if (!full && !squareEnds(vertexFaces, edge, faces[0], faces[1],
                           [&](const TopoDS_Vertex& vertex) { return continued(edgeFaces, all, given, vertex); })) {
    return std::nullopt;
  }
  const gp_Ax1 axis = curve.Circle().Axis();
  const double radius = curve.Circle().Radius();
  TopoDS_Vertex first;
  TopoDS_Vertex last;
  TopExp::Vertices(edge, first, last);
  const gp_Pnt start = full ? BRep_Tool::Pnt(first) : curve.Value(curve.FirstParameter());
  const gp_Dir radial(gp_Vec(axis.Location(), start));
  const double reach = 4.0 * std::max(given.size, given.second);
  const double step = 1e-3 * std::min(given.size, radius);
  const std::optional<Side> a = turnedSideOf(faces[0], edge, axis, start, radial, step, reach, span);
  const std::optional<Side> b = turnedSideOf(faces[1], edge, axis, start, radial, step, reach, span);
  if (!a || !b) {
    return std::nullopt;
  }
  const double angle = std::acos(std::clamp(a->into.Dot(b->into), -1.0, 1.0));
  if (angle < 1e-3 || angle > std::numbers::pi - 1e-3) {
    return std::nullopt;
  }
  const gp_Vec bisector = gp_Vec(a->into) + gp_Vec(b->into);
  const std::optional<bool> convex = convexAt(shape, start.Translated(bisector.Normalized() * step).Rotated(axis, full ? 1.0 : span / 2.0));
  if (!convex) {
    return std::nullopt;
  }
  const double contactA = setback(given, a->face);
  const double contactB = setback(given, b->face);
  // A contact may reach the far edge of its face, which it then swallows, but not pass it.
  if (a->width < contactA - 1e-7 || b->width < contactB - 1e-7) {
    return std::nullopt;
  }
  const gp_Pnt onA = start.Translated(gp_Vec(a->into) * contactA);
  const gp_Pnt onB = start.Translated(gp_Vec(b->into) * contactB);
  for (const gp_Pnt& point : {onA, onB}) {
    if (!(gp_Vec(axis.Location(), point).Dot(gp_Vec(radial)) > 1e-6)) {
      return std::nullopt;
    }
  }
  std::vector<double> positions(16);
  for (std::size_t k = 0; k < positions.size(); ++k) {
    positions[k] = (static_cast<double>(k) + 0.37) / static_cast<double>(positions.size());
  }
  const TopoDS_Shape* voids = *convex ? &shape : nullptr;
  const auto fits = [&](const Side& side, double contact) {
    const auto pointAt = [&](double at, double across) {
      return start.Translated(gp_Vec(side.into) * across).Rotated(axis, span * at);
    };
    return stripInside(side, positions, pointAt, contact, voids, true);
  };
  if (!fits(*a, contactA) || !fits(*b, contactB)) {
    return std::nullopt;
  }
  const std::optional<Profile> profile = profileOf(start, onA, onB, gp_Vec(a->into), axis.Direction().Crossed(radial), true);
  if (!profile) {
    return std::nullopt;
  }
  if (full) {
    BRepPrimAPI_MakeRevol revol(profile->face, axis);
    return sweptSection(revol, profile->across, *convex, given.name);
  }
  BRepPrimAPI_MakeRevol revol(profile->face, axis, span);
  return sweptSection(revol, profile->across, *convex, given.name);
}

// The region between the faces of an edge and its blend or chamfer: inside the body where the edge is
// convex, outside where it is concave. On a face narrower than the blend asks, the ball keeps the
// other face and rolls on the far edge of the narrow one.
std::optional<Section> sectionOf(const TopoDS_Shape& shape, const TopTools_IndexedDataMapOfShapeListOfShape& edgeFaces,
                                 const TopTools_IndexedDataMapOfShapeListOfShape& vertexFaces, const std::vector<OverflowEdge>& all,
                                 const OverflowEdge& given, bool chamfer) {
  const TopoDS_Edge& edge = given.edge;
  const double size = given.size;
  if (!edgeFaces.Contains(edge)) {
    return std::nullopt;
  }
  const BRepAdaptor_Curve curve(edge);
  if (chamfer && curve.GetType() == GeomAbs_Circle) {
    return turnedSectionOf(shape, edgeFaces, vertexFaces, all, given);
  }
  if (curve.GetType() != GeomAbs_Line) {
    return std::nullopt;
  }
  const std::vector<TopoDS_Face> faces = facesBeside(edgeFaces, edge);
  if (faces.size() != 2) {
    return std::nullopt;
  }
  TopoDS_Vertex first;
  TopoDS_Vertex last;
  TopExp::Vertices(edge, first, last);
  const gp_Pnt start = BRep_Tool::Pnt(first);
  const gp_Vec span(start, BRep_Tool::Pnt(last));
  const double length = span.Magnitude();
  if (length < 1e-6) {
    return std::nullopt;
  }
  const gp_Dir along(span);
  const double reach = 4.0 * std::max(size, given.second);
  std::optional<Side> a = sideOf(faces[0], edge, start, along, length, reach);
  std::optional<Side> b = sideOf(faces[1], edge, start, along, length, reach);
  const auto joined = [&](const TopoDS_Vertex& vertex) { return chamfer && continued(edgeFaces, all, given, vertex); };
  if (!a || !b || !squareEnds(vertexFaces, edge, a->face, b->face, joined)) {
    return std::nullopt;
  }
  const double cosine = std::clamp(a->into.Dot(b->into), -1.0, 1.0);
  const double angle = std::acos(cosine);
  if (angle < 1e-3 || angle > std::numbers::pi - 1e-3) {
    return std::nullopt;
  }
  const gp_Vec bisector = gp_Vec(a->into) + gp_Vec(b->into);
  const std::optional<bool> wedge =
      convexAt(shape, start.Translated(gp_Vec(along) * (length / 2.0) + bisector.Normalized() * (1e-3 * std::min(size, length))));
  if (!wedge) {
    return std::nullopt;
  }
  const bool convex = *wedge;
  // A chamfer or a blend whose two contacts fit is the ordinary section; it is built here when the
  // library refused the set, as where sections of one feature overlap.
  double contactA = chamfer ? setback(given, a->face) : size / std::tan(angle / 2.0);
  double contactB = chamfer ? setback(given, b->face) : contactA;
  if (a->width < contactA - 1e-9 && b->width >= contactB - 1e-9) {
    std::swap(a, b);
    std::swap(contactA, contactB);
  }
  if (a->width < contactA - 1e-9) {
    return std::nullopt;
  }
  const bool rolls = b->width < contactB - 1e-9;
  if (rolls && (chamfer || !b->bounded)) {
    return std::nullopt;
  }
  const gp_Vec ua(a->into);
  const gp_Vec ub(b->into);
  const gp_Pnt corner = start;
  gp_Pnt onA = corner.Translated(ua * contactA);
  gp_Pnt onB = corner.Translated(ub * contactB);
  if (rolls) {
    // In the section, with the edge at the origin and the face kept along x, the ball touches y = 0 at
    // s and passes through the far edge (px, py) of the narrow face: (s - px)^2 + (r - py)^2 = r^2.
    const double px = b->width * cosine;
    const double py = b->width * std::sin(angle);
    const double rest = size * size - (size - py) * (size - py);
    if (rest < 0.0) {
      return std::nullopt;
    }
    const double s = px + std::sqrt(rest);
    if (!(s > 1e-7) || s > a->width - 1e-9) {
      return std::nullopt;
    }
    onA = corner.Translated(ua * s);
    onB = corner.Translated(ub * b->width);
  }
  const TopoDS_Shape* voids = convex ? &shape : nullptr;
  const auto fits = [&](const Side& side, double extent) {
    const auto pointAt = [&](double at, double across) {
      return start.Translated(gp_Vec(along) * (at * length) + gp_Vec(side.into) * across);
    };
    return stripInside(side, {0.02, 0.25, 0.5, 0.75, 0.98}, pointAt, extent, voids, chamfer);
  };
  if (!fits(*a, corner.Distance(onA)) || !fits(*b, corner.Distance(onB))) {
    return std::nullopt;
  }
  const std::optional<Profile> profile = profileOf(corner, onA, onB, ua, along, chamfer);
  if (!profile) {
    return std::nullopt;
  }
  BRepPrimAPI_MakePrism prism(profile->face, span);
  return sweptSection(prism, profile->across, convex, given.name);
}

}  // namespace

std::optional<Overflowed> sectionBlended(const TopoDS_Shape& shape, const std::vector<std::string>& faceNames,
                                         const std::vector<OverflowEdge>& edges, bool chamfer, const std::string& tag) {
  if (edges.empty()) {
    return std::nullopt;
  }
  TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
  TopExp::MapShapesAndAncestors(shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
  TopTools_IndexedDataMapOfShapeListOfShape vertexFaces;
  TopExp::MapShapesAndAncestors(shape, TopAbs_VERTEX, TopAbs_FACE, vertexFaces);
  std::vector<Section> sections;
  for (const OverflowEdge& edge : edges) {
    std::optional<Section> section = sectionOf(shape, edgeFaces, vertexFaces, edges, edge, chamfer);
    if (!section) {
      return std::nullopt;
    }
    sections.push_back(std::move(*section));
  }
  // Mixed convexities would need a cut and a fusion, whose histories this does not chain.
  const bool convex = sections.front().convex;
  if (std::any_of(sections.begin(), sections.end(), [&](const Section& section) { return section.convex != convex; })) {
    return std::nullopt;
  }
  TopTools_ListOfShape object;
  object.Append(shape);
  TopTools_ListOfShape tools;
  double most = 0.0;
  for (const Section& section : sections) {
    tools.Append(section.region);
    most += section.volume;
  }
  std::optional<BRepAlgoAPI_Cut> cut;
  std::optional<BRepAlgoAPI_Fuse> fuse;
  BRepAlgoAPI_BooleanOperation& maker = convex ? static_cast<BRepAlgoAPI_BooleanOperation&>(cut.emplace())
                                               : static_cast<BRepAlgoAPI_BooleanOperation&>(fuse.emplace());
  maker.SetArguments(object);
  maker.SetTools(tools);
  maker.SetNonDestructive(true);
  maker.Build();
  if (!maker.IsDone() || maker.HasErrors()) {
    return std::nullopt;
  }
  // The caps of the regions lie on the end faces: merged back into them.
  maker.SimplifyResult(true, true);
  const TopoDS_Shape result = maker.Shape();
  int solids = 0;
  for (TopExp_Explorer it(result, TopAbs_SOLID); it.More(); it.Next()) {
    ++solids;
  }
  if (solids != 1 || !BRepCheck_Analyzer(result).IsValid()) {
    return std::nullopt;
  }
  // Overlapping regions change the volume by less than their sum, never by more nor the other way.
  const double before = volumeOf(shape);
  const double change = convex ? before - volumeOf(result) : volumeOf(result) - before;
  // The volumes of the bodies are integrated to a tolerance relative to them, not to the sections.
  const double slack = 1e-6 * std::max(std::abs(before), 1.0);
  if (!(change > slack) || change > most + slack) {
    return std::nullopt;
  }
  FaceNaming naming;
  inheritNames(maker, shape, faceNames, naming);
  for (const Section& section : sections) {
    auto images = facesOf(maker.Modified(section.blendFace));
    if (images.empty() && !maker.IsDeleted(section.blendFace)) {
      images.push_back(section.blendFace);
    }
    naming.bind(images, tag + section.name);
  }
  return Overflowed{result, naming.inOrder(result, tag)};
}

namespace {

struct Floor {
  TopoDS_Face face;
  std::vector<std::size_t> members;
  std::size_t line = 0;
  // The middle line of the floor runs from `origin` along `along`; `up` leaves the body.
  gp_Pnt origin;
  gp_Dir along;
  gp_Dir across;
  gp_Dir up;
  double radius = 0.0;
  double start = 0.0;
  double end = 0.0;
  std::optional<std::size_t> startArc;
  std::optional<std::size_t> endArc;
};

gp_Pnt pointOf(const Floor& floor, double along, double across, double up) {
  return floor.origin.Translated(gp_Vec(floor.along) * along + gp_Vec(floor.across) * across + gp_Vec(floor.up) * up);
}

TopAbs_State stateOf(const TopoDS_Shape& shape, const gp_Pnt& point) {
  return BRepClass3d_SolidClassifier(shape, point, 1e-7).State();
}

std::optional<Floor> floorOf(const TopoDS_Shape& shape, const TopTools_IndexedDataMapOfShapeListOfShape& edgeFaces, const TopoDS_Face& face,
                             const std::vector<OverflowEdge>& edges) {
  const std::optional<gp_Dir> normal = planeNormal(face);
  if (!normal) {
    return std::nullopt;
  }
  TopTools_IndexedMapOfShape own;
  TopExp::MapShapes(face, TopAbs_EDGE, own);
  std::vector<std::size_t> lines;
  std::vector<std::size_t> arcs;
  for (std::size_t k = 0; k < edges.size(); ++k) {
    if (!own.Contains(edges[k].edge)) {
      continue;
    }
    const GeomAbs_CurveType type = BRepAdaptor_Curve(edges[k].edge).GetType();
    if (type == GeomAbs_Line) {
      lines.push_back(k);
    } else if (type == GeomAbs_Circle) {
      arcs.push_back(k);
    } else {
      return std::nullopt;
    }
  }
  if (lines.size() < 2 || arcs.size() > 2) {
    return std::nullopt;
  }
  Floor floor;
  floor.face = face;
  floor.up = *normal;
  floor.radius = edges[lines[0]].size;
  floor.line = lines[0];
  floor.members = lines;
  floor.members.insert(floor.members.end(), arcs.begin(), arcs.end());
  const double r = floor.radius;
  const double tolerance = 1e-6 * std::max(1.0, r);
  for (const std::size_t k : floor.members) {
    if (std::abs(edges[k].size - r) > 1e-9 * std::max(1.0, r)) {
      return std::nullopt;
    }
  }
  // The lines lie on two rails, each perhaps in pieces.
  const BRepAdaptor_Curve first(edges[lines[0]].edge);
  floor.along = first.Line().Direction();
  const gp_Pnt p0 = first.Value(first.FirstParameter());
  std::optional<gp_Vec> gap;
  for (const std::size_t k : lines) {
    const gp_Lin line = BRepAdaptor_Curve(edges[k].edge).Line();
    if (std::abs(line.Direction().Dot(floor.along)) < parallel) {
      return std::nullopt;
    }
    gp_Vec offset(p0, line.Location());
    offset -= gp_Vec(floor.along) * offset.Dot(gp_Vec(floor.along));
    if (offset.Magnitude() <= tolerance) {
      continue;
    }
    if (gap && (offset - *gap).Magnitude() > tolerance) {
      return std::nullopt;
    }
    gap = gap.value_or(offset);
  }
  if (!gap || std::abs(gap->Magnitude() - 2.0 * r) > tolerance || std::abs(gap->Dot(gp_Vec(floor.up))) > tolerance) {
    return std::nullopt;
  }
  floor.across = gp_Dir(*gap);
  floor.origin = p0.Translated(*gap * 0.5);
  const auto local = [&](const gp_Pnt& point) { return gp_Vec(floor.origin, point); };

  double low = std::numeric_limits<double>::infinity();
  double high = -low;
  for (TopExp_Explorer it(face, TopAbs_EDGE); it.More(); it.Next()) {
    const BRepAdaptor_Curve curve(TopoDS::Edge(it.Current()));
    for (int k = 0; k <= 8; ++k) {
      const gp_Vec v = local(curve.Value(curve.FirstParameter() + (curve.LastParameter() - curve.FirstParameter()) * k / 8.0));
      if (std::abs(v.Dot(gp_Vec(floor.across))) > r + tolerance || std::abs(v.Dot(gp_Vec(floor.up))) > tolerance) {
        return std::nullopt;
      }
      low = std::min(low, v.Dot(gp_Vec(floor.along)));
      high = std::max(high, v.Dot(gp_Vec(floor.along)));
    }
  }
  for (const std::size_t k : arcs) {
    const BRepAdaptor_Curve curve(edges[k].edge);
    const gp_Circ circle = curve.Circle();
    const gp_Vec centre = local(circle.Location());
    if (std::abs(circle.Radius() - r) > tolerance || std::abs(circle.Axis().Direction().Dot(floor.up)) < parallel ||
        std::abs(centre.Dot(gp_Vec(floor.across))) > tolerance || std::abs(centre.Dot(gp_Vec(floor.up))) > tolerance) {
      return std::nullopt;
    }
    const double at = centre.Dot(gp_Vec(floor.along));
    const double tip = local(curve.Value((curve.FirstParameter() + curve.LastParameter()) / 2.0)).Dot(gp_Vec(floor.along));
    if (std::abs(std::abs(tip - at) - r) > tolerance) {
      return std::nullopt;
    }
    std::optional<std::size_t>& end = tip < at ? floor.startArc : floor.endArc;
    if (end) {
      return std::nullopt;
    }
    end = k;
    (tip < at ? floor.start : floor.end) = at;
  }
  if (!floor.startArc) {
    floor.start = low - r;
  }
  if (!floor.endArc) {
    floor.end = high + r;
  }
  if (!(floor.end - floor.start > tolerance)) {
    return std::nullopt;
  }

  // The walls rise square to the floor, at least as high as the radius, and leave the slot empty.
  const double step = 1e-3 * r;
  for (const std::size_t k : floor.members) {
    const TopoDS_Edge& edge = edges[k].edge;
    const std::vector<TopoDS_Face> beside = facesBeside(edgeFaces, edge);
    if (beside.size() != 2) {
      return std::nullopt;
    }
    const TopoDS_Face& wall = beside[0].IsSame(face) ? beside[1] : beside[0];
    const BRepAdaptor_Surface surface(wall);
    const BRepAdaptor_Curve curve(edge);
    const bool straight = curve.GetType() == GeomAbs_Line;
    if (straight ? surface.GetType() != GeomAbs_Plane || std::abs(surface.Plane().Axis().Direction().Dot(floor.up)) > 1.0 - parallel
                 : surface.GetType() != GeomAbs_Cylinder || std::abs(surface.Cylinder().Axis().Direction().Dot(floor.up)) < parallel ||
                       std::abs(surface.Cylinder().Radius() - r) > tolerance) {
      return std::nullopt;
    }
    for (const double at : {0.02, 0.5, 0.98}) {
      const gp_Pnt point = curve.Value(curve.FirstParameter() + (curve.LastParameter() - curve.FirstParameter()) * at);
      gp_Vec out = straight ? gp_Vec(floor.across) * (local(point).Dot(gp_Vec(floor.across)) > 0.0 ? 1.0 : -1.0)
                            : gp_Vec(curve.Circle().Location(), point).Normalized();
      for (const double height : {0.02, 0.98}) {
        if (stateOf(shape, point.Translated(out * step + gp_Vec(floor.up) * (height * r))) != TopAbs_IN) {
          return std::nullopt;
        }
      }
      if (stateOf(shape, point.Translated(out * (-0.5 * r) + gp_Vec(floor.up) * (0.5 * r))) != TopAbs_OUT) {
        return std::nullopt;
      }
    }
  }
  // Where no half circle closes it, the floor ends on faces past which nothing is left.
  for (TopExp_Explorer it(face, TopAbs_EDGE); it.More(); it.Next()) {
    const TopoDS_Edge& edge = TopoDS::Edge(it.Current());
    if (std::any_of(floor.members.begin(), floor.members.end(), [&](std::size_t k) { return edges[k].edge.IsSame(edge); })) {
      continue;
    }
    const BRepAdaptor_Curve curve(edge);
    gp_Pnt point;
    gp_Vec tangent;
    curve.D1((curve.FirstParameter() + curve.LastParameter()) / 2.0, point, tangent);
    if (tangent.Magnitude() < 1e-12) {
      return std::nullopt;
    }
    gp_Vec out = gp_Vec(floor.up).Crossed(tangent).Normalized();
    if (inside(face, point.Translated(out * step))) {
      out.Reverse();
    }
    for (const double height : {0.02, 0.5, 0.98}) {
      if (stateOf(shape, point.Translated(out * step + gp_Vec(floor.up) * (height * r))) != TopAbs_OUT) {
        return std::nullopt;
      }
    }
  }
  for (const auto& [arc, beyond] : {std::pair{floor.startArc, low - 0.5 * r}, std::pair{floor.endArc, high + 0.5 * r}}) {
    if (arc) {
      continue;
    }
    for (const double across : {-0.9, 0.0, 0.9}) {
      for (const double height : {0.1, 0.9}) {
        if (stateOf(shape, pointOf(floor, beyond, across * r, height * r)) != TopAbs_OUT) {
          return std::nullopt;
        }
      }
    }
  }
  return floor;
}

struct RoundTool {
  TopoDS_Shape solid;
  TopoDS_Shape face;
  std::string name;
};

// The half cylinder under the middle line, its flat face at the height of the radius.
std::optional<RoundTool> halfRound(const Floor& floor) {
  const double r = floor.radius;
  const gp_Pnt left = pointOf(floor, floor.start, -r, r);
  const gp_Pnt right = pointOf(floor, floor.start, r, r);
  const GC_MakeArcOfCircle arc(left, pointOf(floor, floor.start, 0.0, 0.0), right);
  if (!arc.IsDone()) {
    return std::nullopt;
  }
  const TopoDS_Vertex atLeft = BRepBuilderAPI_MakeVertex(left);
  const TopoDS_Vertex atRight = BRepBuilderAPI_MakeVertex(right);
  BRepBuilderAPI_MakeEdge curved(arc.Value(), atLeft, atRight);
  if (!curved.IsDone()) {
    return std::nullopt;
  }
  BRepBuilderAPI_MakeWire wire(curved.Edge(), BRepBuilderAPI_MakeEdge(atRight, atLeft));
  if (!wire.IsDone()) {
    return std::nullopt;
  }
  BRepBuilderAPI_MakeFace section(gp_Pln(left, floor.along), wire.Wire(), true);
  if (!section.IsDone()) {
    return std::nullopt;
  }
  BRepPrimAPI_MakePrism prism(section.Face(), gp_Vec(floor.along) * (floor.end - floor.start));
  if (!prism.IsDone()) {
    return std::nullopt;
  }
  RoundTool tool{prism.Shape(), {}, {}};
  for (const TopoDS_Shape& face : prism.Generated(curved.Edge())) {
    if (face.ShapeType() == TopAbs_FACE) {
      tool.face = face;
    }
  }
  if (tool.face.IsNull()) {
    return std::nullopt;
  }
  return tool;
}

// The quarter of the ball at an end of the middle line below it and beyond it. Its sphere is turned so
// that neither its poles nor its seam fall on that quarter.
std::optional<RoundTool> quarterBall(const Floor& floor, double at, const gp_Dir& out) {
  const double r = floor.radius;
  const gp_Pnt centre = pointOf(floor, at, 0.0, r);
  BRepPrimAPI_MakeSphere ball(gp_Ax2(centre, gp_Dir(gp_Vec(out) + gp_Vec(floor.up)), gp_Dir(gp_Vec(floor.up) - gp_Vec(out))), r);
  const gp_Dir down = floor.up.Reversed();
  const gp_Vec side(down.Crossed(out));
  BRepPrimAPI_MakeBox box(gp_Ax2(centre.Translated(side * (-2.0 * r)), down, out), 2.0 * r, 4.0 * r, 2.0 * r);
  BRepAlgoAPI_Common common(ball.Shape(), box.Shape());
  if (!common.IsDone() || common.HasErrors()) {
    return std::nullopt;
  }
  RoundTool tool{common.Shape(), {}, {}};
  for (TopExp_Explorer it(tool.solid, TopAbs_FACE); it.More(); it.Next()) {
    if (BRepAdaptor_Surface(TopoDS::Face(it.Current())).GetType() == GeomAbs_Sphere) {
      if (!tool.face.IsNull()) {
        return std::nullopt;
      }
      tool.face = it.Current();
    }
  }
  if (tool.face.IsNull()) {
    return std::nullopt;
  }
  return tool;
}

TopoDS_Edge edgeImage(BRepAlgoAPI_BooleanOperation& maker, const TopoDS_Edge& edge) {
  if (maker.IsDeleted(edge)) {
    return {};
  }
  std::vector<TopoDS_Edge> images;
  for (const TopoDS_Shape& shape : maker.Modified(edge)) {
    if (shape.ShapeType() == TopAbs_EDGE) {
      images.push_back(TopoDS::Edge(shape));
    }
  }
  if (images.empty()) {
    return edge;
  }
  return images.size() == 1 ? images.front() : TopoDS_Edge();
}

bool singleValidSolid(const TopoDS_Shape& shape) {
  int solids = 0;
  for (TopExp_Explorer it(shape, TopAbs_SOLID); it.More(); it.Next()) {
    ++solids;
  }
  return solids == 1 && BRepCheck_Analyzer(shape).IsValid();
}

}  // namespace

std::optional<FullRounded> fullRounded(const TopoDS_Shape& shape, const std::vector<std::string>& faceNames,
                                       const std::vector<OverflowEdge>& edges, const std::string& tag) {
  TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
  TopExp::MapShapesAndAncestors(shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(shape, TopAbs_FACE, faces);
  std::vector<Floor> floors;
  std::vector<bool> rounded(edges.size(), false);
  for (int id = 1; id <= faces.Extent(); ++id) {
    std::optional<Floor> floor = floorOf(shape, edgeFaces, TopoDS::Face(faces(id)), edges);
    if (!floor || std::any_of(floor->members.begin(), floor->members.end(), [&](std::size_t k) { return rounded[k]; })) {
      continue;
    }
    for (const std::size_t k : floor->members) {
      rounded[k] = true;
    }
    floors.push_back(std::move(*floor));
  }
  if (floors.empty()) {
    return std::nullopt;
  }

  // Each floor is raised by the radius, then the half cylinder and the balls are cut from it.
  TopTools_ListOfShape object;
  object.Append(shape);
  TopTools_ListOfShape slabs;
  double raisedBy = 0.0;
  std::vector<RoundTool> tools;
  for (const Floor& floor : floors) {
    BRepPrimAPI_MakePrism slab(floor.face, gp_Vec(floor.up) * floor.radius, true);
    if (!slab.IsDone()) {
      return std::nullopt;
    }
    slabs.Append(slab.Shape());
    raisedBy += volumeOf(slab.Shape());
    std::optional<RoundTool> round = halfRound(floor);
    if (!round) {
      return std::nullopt;
    }
    round->name = tag + edges[floor.line].name;
    tools.push_back(std::move(*round));
    for (const auto& [arc, at, out] : {std::tuple{floor.startArc, floor.start, floor.along.Reversed()}, std::tuple{floor.endArc, floor.end, floor.along}}) {
      if (!arc) {
        continue;
      }
      std::optional<RoundTool> ball = quarterBall(floor, at, out);
      if (!ball) {
        return std::nullopt;
      }
      ball->name = tag + edges[*arc].name;
      tools.push_back(std::move(*ball));
    }
  }
  BRepAlgoAPI_Fuse raise;
  raise.SetArguments(object);
  raise.SetTools(slabs);
  raise.SetNonDestructive(true);
  raise.Build();
  if (!raise.IsDone() || raise.HasErrors()) {
    return std::nullopt;
  }
  raise.SimplifyResult(true, true);
  const TopoDS_Shape raised = raise.Shape();
  if (!singleValidSolid(raised)) {
    return std::nullopt;
  }
  FaceNaming raisedNaming;
  inheritNames(raise, shape, faceNames, raisedNaming);
  const std::vector<std::string> raisedNames = raisedNaming.unresolved(raised, tag);

  TopTools_ListOfShape lowered;
  lowered.Append(raised);
  TopTools_ListOfShape cutters;
  for (const RoundTool& tool : tools) {
    cutters.Append(tool.solid);
  }
  BRepAlgoAPI_Cut cut;
  cut.SetArguments(lowered);
  cut.SetTools(cutters);
  cut.SetNonDestructive(true);
  cut.Build();
  if (!cut.IsDone() || cut.HasErrors()) {
    return std::nullopt;
  }
  cut.SimplifyResult(true, true);
  const TopoDS_Shape result = cut.Shape();
  if (!singleValidSolid(result)) {
    return std::nullopt;
  }
  const double before = volumeOf(shape);
  const double added = volumeOf(result) - before;
  const double slack = 1e-6 * std::max(std::abs(before), 1.0);
  if (!(added > slack) || added > raisedBy + slack) {
    return std::nullopt;
  }

  FaceNaming naming;
  inheritNames(cut, raised, raisedNames, naming);
  for (const RoundTool& tool : tools) {
    auto images = facesOf(cut.Modified(tool.face));
    if (images.empty() && !cut.IsDeleted(tool.face)) {
      images.push_back(tool.face);
    }
    naming.bind(images, tool.name);
  }
  FullRounded done{result, naming.inOrder(result, tag), std::vector<TopoDS_Edge>(edges.size())};
  for (std::size_t k = 0; k < edges.size(); ++k) {
    if (rounded[k]) {
      continue;
    }
    const TopoDS_Edge raisedEdge = edgeImage(raise, edges[k].edge);
    const TopoDS_Edge image = raisedEdge.IsNull() ? raisedEdge : edgeImage(cut, raisedEdge);
    if (image.IsNull()) {
      return std::nullopt;
    }
    done.rest[k] = image;
  }
  return done;
}

namespace {

struct CornerPiece {
  TopoDS_Shape solid;
  TopoDS_Shape blendFace;
  std::string name;
};

// A mirrored plane keeps its axis in a left-handed frame, whose normal is the axis reversed.
std::optional<gp_Dir> outwardNormal(const TopoDS_Face& face) {
  const BRepAdaptor_Surface surface(face);
  if (surface.GetType() != GeomAbs_Plane) {
    return std::nullopt;
  }
  const gp_Pln plane = surface.Plane();
  gp_Dir normal = plane.Axis().Direction();
  if (!plane.Position().Direct()) {
    normal.Reverse();
  }
  if (face.Orientation() == TopAbs_REVERSED) {
    normal.Reverse();
  }
  return normal;
}

TopoDS_Shape faceOfType(const TopoDS_Shape& shape, GeomAbs_SurfaceType type) {
  TopoDS_Shape found;
  for (TopExp_Explorer it(shape, TopAbs_FACE); it.More(); it.Next()) {
    if (BRepAdaptor_Surface(TopoDS::Face(it.Current())).GetType() == type) {
      if (!found.IsNull()) {
        return {};
      }
      found = it.Current();
    }
  }
  return found;
}

Handle(Geom_BSplineCurve) interpolated(const std::vector<gp_Pnt>& points, const Handle(TColStd_HArray1OfReal)& parameters) {
  Handle(TColgp_HArray1OfPnt) given = new TColgp_HArray1OfPnt(1, static_cast<int>(points.size()));
  for (std::size_t k = 0; k < points.size(); ++k) {
    given->SetValue(static_cast<int>(k) + 1, points[k]);
  }
  GeomAPI_Interpolate interpolation(given, parameters, false, 1e-12);
  interpolation.Perform();
  if (!interpolation.IsDone()) {
    return {};
  }
  return interpolation.Curve();
}

bool sameKnots(const Handle(Geom_BSplineCurve)& a, const Handle(Geom_BSplineCurve)& b) {
  if (a->NbPoles() != b->NbPoles() || a->NbKnots() != b->NbKnots() || a->Degree() != b->Degree()) {
    return false;
  }
  for (int k = 1; k <= a->NbKnots(); ++k) {
    if (std::abs(a->Knot(k) - b->Knot(k)) > 1e-12 || a->Multiplicity(k) != b->Multiplicity(k)) {
      return false;
    }
  }
  return true;
}

// The blend of an arc of radius `R` under the radius `r` between the lines ending at `a0` and `b0`,
// their contacts with the floor crossing at `apex`. Each section, at angle `alpha` on the slanted ends
// of the lines' blends, is the arc of radius `R` through them tangent to both; it closes on the apex.
std::optional<TopoDS_Face> cornerPatch(const gp_Pnt& a0, const gp_Pnt& b0, const gp_Pnt& apex, const gp_Dir& up, double r, double R,
                                       const gp_Lin& spineA) {
  constexpr int rows = 32;
  std::vector<gp_Pnt> sideA;
  std::vector<gp_Pnt> middle;
  std::vector<gp_Pnt> sideB;
  std::vector<gp_Pnt> weights;
  Handle(TColStd_HArray1OfReal) parameters = new TColStd_HArray1OfReal(1, rows + 1);
  const auto onSide = [&](const gp_Pnt& end, double alpha) {
    return end.Translated(gp_Vec(end, apex) * (1.0 + std::cos(alpha)) + gp_Vec(up) * (r * (1.0 + std::sin(alpha))));
  };
  for (int k = 0; k <= rows; ++k) {
    const double alpha = std::numbers::pi * (1.0 + 0.5 * k / rows);
    parameters->SetValue(k + 1, alpha);
    if (k == rows) {
      sideA.push_back(apex);
      sideB.push_back(apex);
      middle.push_back(apex);
      weights.emplace_back(1.0, alpha, 0.0);
      continue;
    }
    const gp_Pnt e1 = onSide(a0, alpha);
    const gp_Pnt e2 = onSide(b0, alpha);
    const gp_Vec chord(e1, e2);
    const double h = chord.Magnitude() / 2.0;
    if (!(h > 1e-9) || h >= R) {
      return std::nullopt;
    }
    const gp_Vec e = chord.Normalized();
    const gp_Pnt m = e1.Translated(chord * 0.5);
    gp_Vec normal(spineA.Location(), e1);
    normal -= gp_Vec(spineA.Direction()) * normal.Dot(gp_Vec(spineA.Direction()));
    gp_Vec toCentre = -(normal - e * normal.Dot(e));
    if (toCentre.Magnitude() < 1e-12) {
      return std::nullopt;
    }
    toCentre.Normalize();
    const double d = std::sqrt(R * R - h * h);
    const gp_Pnt centre = m.Translated(toCentre * d);
    const double w = d / R;
    const gp_Pnt control = centre.Translated(gp_Vec(centre, m) * (R * R / (d * d)));
    sideA.push_back(e1);
    sideB.push_back(e2);
    middle.emplace_back(control.XYZ() * w);
    weights.emplace_back(w, alpha, 0.0);
  }
  const Handle(Geom_BSplineCurve) a = interpolated(sideA, parameters);
  const Handle(Geom_BSplineCurve) b = interpolated(sideB, parameters);
  const Handle(Geom_BSplineCurve) mid = interpolated(middle, parameters);
  const Handle(Geom_BSplineCurve) w = interpolated(weights, parameters);
  if (a.IsNull() || b.IsNull() || mid.IsNull() || w.IsNull() || !sameKnots(a, b) || !sameKnots(a, mid) || !sameKnots(a, w)) {
    return std::nullopt;
  }
  const int n = a->NbPoles();
  TColgp_Array2OfPnt poles(1, n, 1, 3);
  TColStd_Array2OfReal heights(1, n, 1, 3);
  for (int i = 1; i <= n; ++i) {
    const double weight = w->Pole(i).X();
    if (!(weight > 0.0)) {
      return std::nullopt;
    }
    poles.SetValue(i, 1, a->Pole(i));
    poles.SetValue(i, 2, gp_Pnt(mid->Pole(i).XYZ() / weight));
    poles.SetValue(i, 3, b->Pole(i));
    heights.SetValue(i, 1, 1.0);
    heights.SetValue(i, 2, weight);
    heights.SetValue(i, 3, 1.0);
  }
  TColStd_Array1OfReal uKnots(1, a->NbKnots());
  TColStd_Array1OfInteger uMults(1, a->NbKnots());
  a->Knots(uKnots);
  a->Multiplicities(uMults);
  TColStd_Array1OfReal vKnots(1, 2);
  vKnots.SetValue(1, 0.0);
  vKnots.SetValue(2, 1.0);
  TColStd_Array1OfInteger vMults(1, 2);
  vMults.SetValue(1, 3);
  vMults.SetValue(2, 3);
  Handle(Geom_BSplineSurface) surface;
  try {
    surface = new Geom_BSplineSurface(poles, heights, uKnots, vKnots, uMults, vMults, a->Degree(), 2);
  } catch (const Standard_Failure&) {
    return std::nullopt;
  }
  BRepBuilderAPI_MakeFace face(surface, Precision::Confusion());
  if (!face.IsDone()) {
    return std::nullopt;
  }
  return face.Face();
}

std::optional<TopoDS_Face> planarFace(const gp_Pnt& at, const gp_Dir& normal, const std::vector<TopoDS_Edge>& edges) {
  BRepBuilderAPI_MakeWire wire;
  for (const TopoDS_Edge& edge : edges) {
    wire.Add(edge);
    if (!wire.IsDone()) {
      return std::nullopt;
    }
  }
  BRepBuilderAPI_MakeFace face(gp_Pln(at, normal), wire.Wire(), true);
  if (!face.IsDone()) {
    return std::nullopt;
  }
  return face.Face();
}

// The region between the floor, the wall of the arc, the slanted ends of the lines' blends and the patch.
std::optional<CornerPiece> cornerPiece(const TopoDS_Face& wall, const gp_Pnt& a0, const gp_Pnt& b0, const gp_Pnt& arcMiddle, double span,
                                       const gp_Pnt& apex, const gp_Dir& up, double r, double R, const gp_Lin& spineA) {
  const std::optional<TopoDS_Face> patch = cornerPatch(a0, b0, apex, up, r, R, spineA);
  if (!patch) {
    return std::nullopt;
  }
  const Handle(Geom_Surface) surface = BRep_Tool::Surface(*patch);
  double u1 = 0.0;
  double u2 = 0.0;
  double v1 = 0.0;
  double v2 = 0.0;
  surface->Bounds(u1, u2, v1, v2);
  const gp_Pnt a = a0.Translated(gp_Vec(up) * r);
  const gp_Pnt b = b0.Translated(gp_Vec(up) * r);
  const TopoDS_Vertex atA0 = BRepBuilderAPI_MakeVertex(a0);
  const TopoDS_Vertex atB0 = BRepBuilderAPI_MakeVertex(b0);
  const TopoDS_Vertex atA = BRepBuilderAPI_MakeVertex(a);
  const TopoDS_Vertex atB = BRepBuilderAPI_MakeVertex(b);
  const TopoDS_Vertex atApex = BRepBuilderAPI_MakeVertex(apex);
  const GC_MakeArcOfCircle bottom(b0, arcMiddle, a0);
  if (!bottom.IsDone()) {
    return std::nullopt;
  }
  BRepBuilderAPI_MakeEdge arc(bottom.Value(), atB0, atA0);
  BRepBuilderAPI_MakeEdge slantA(surface->VIso(v1), atA, atApex);
  BRepBuilderAPI_MakeEdge slantB(surface->VIso(v2), atB, atApex);
  if (!arc.IsDone() || !slantA.IsDone() || !slantB.IsDone()) {
    return std::nullopt;
  }
  const TopoDS_Edge floorA = BRepBuilderAPI_MakeEdge(atA0, atApex);
  const TopoDS_Edge floorB = BRepBuilderAPI_MakeEdge(atApex, atB0);
  const std::optional<TopoDS_Face> floor = planarFace(a0, up, {floorA, floorB, arc.Edge()});
  const std::optional<TopoDS_Face> endA = planarFace(a0, gp_Dir(gp_Vec(up).Crossed(gp_Vec(a0, apex))),
                                                     {floorA, slantA.Edge(), BRepBuilderAPI_MakeEdge(atA, atA0).Edge()});
  const std::optional<TopoDS_Face> endB = planarFace(b0, gp_Dir(gp_Vec(up).Crossed(gp_Vec(b0, apex))),
                                                     {floorB, slantB.Edge(), BRepBuilderAPI_MakeEdge(atB, atB0).Edge()});
  if (!floor || !endA || !endB) {
    return std::nullopt;
  }
  const gp_Cylinder cylinder = BRepAdaptor_Surface(wall).Cylinder();
  double ua = 0.0;
  double va = 0.0;
  double ub = 0.0;
  double vb = 0.0;
  ElSLib::Parameters(cylinder, a0, ua, va);
  ElSLib::Parameters(cylinder, b0, ub, vb);
  const double turn = 2.0 * std::numbers::pi;
  const double fromA = std::fmod(ub - ua + 2.0 * turn, turn);
  const double start = std::abs(fromA - span) < 1e-6 ? ua : ub;
  const double rise = r * gp_Vec(cylinder.Axis().Direction()).Dot(gp_Vec(up));
  BRepBuilderAPI_MakeFace side(cylinder, start, start + span, std::min(va, va + rise), std::max(va, va + rise));
  if (!side.IsDone()) {
    return std::nullopt;
  }
  BRepBuilderAPI_Sewing sewing(1e-6);
  for (const TopoDS_Face& face : {*patch, *floor, *endA, *endB, side.Face()}) {
    sewing.Add(face);
  }
  sewing.Perform();
  if (sewing.NbFreeEdges() != 0 || sewing.NbMultipleEdges() != 0) {
    return std::nullopt;
  }
  TopoDS_Shell shell;
  int shells = 0;
  for (TopExp_Explorer it(sewing.SewedShape(), TopAbs_SHELL); it.More(); it.Next()) {
    shell = TopoDS::Shell(it.Current());
    ++shells;
  }
  if (shells != 1) {
    return std::nullopt;
  }
  BRepBuilderAPI_MakeSolid made(shell);
  if (!made.IsDone()) {
    return std::nullopt;
  }
  TopoDS_Solid solid = made.Solid();
  if (!BRepLib::OrientClosedSolid(solid) || !(volumeOf(solid) > 0.0)) {
    return std::nullopt;
  }
  CornerPiece piece{solid, faceOfType(solid, GeomAbs_BSplineSurface), {}};
  if (piece.blendFace.IsNull()) {
    return std::nullopt;
  }
  return piece;
}

struct ChainEdge {
  bool line = false;
  std::array<TopoDS_Vertex, 2> ends;
  std::array<std::optional<std::size_t>, 2> next;
  TopoDS_Face floor;
  TopoDS_Face wall;
};

std::optional<Overflowed> cornerBlendedOf(const TopoDS_Shape& shape, const std::vector<std::string>& faceNames,
                                          const std::vector<OverflowEdge>& edges, const std::string& tag);

}  // namespace

std::optional<Overflowed> cornerBlended(const TopoDS_Shape& shape, const std::vector<std::string>& faceNames,
                                        const std::vector<OverflowEdge>& edges, const std::string& tag) {
  try {
    return cornerBlendedOf(shape, faceNames, edges, tag);
  } catch (const Standard_Failure&) {
    return std::nullopt;
  }
}

namespace {

std::optional<Overflowed> cornerBlendedOf(const TopoDS_Shape& shape, const std::vector<std::string>& faceNames,
                                          const std::vector<OverflowEdge>& edges, const std::string& tag) {
  if (edges.empty()) {
    return std::nullopt;
  }
  const double r = edges.front().size;
  const double tolerance = 1e-7 * std::max(1.0, r);
  TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
  TopExp::MapShapesAndAncestors(shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
  TopTools_IndexedDataMapOfShapeListOfShape vertexFaces;
  TopExp::MapShapesAndAncestors(shape, TopAbs_VERTEX, TopAbs_FACE, vertexFaces);
  std::vector<ChainEdge> chain(edges.size());
  for (std::size_t k = 0; k < edges.size(); ++k) {
    if (!edges[k].first.IsNull() || std::abs(edges[k].size - r) > 1e-9 * std::max(1.0, r) || !edgeFaces.Contains(edges[k].edge) ||
        facesBeside(edgeFaces, edges[k].edge).size() != 2) {
      return std::nullopt;
    }
    const GeomAbs_CurveType type = BRepAdaptor_Curve(edges[k].edge).GetType();
    if (type != GeomAbs_Line && type != GeomAbs_Circle) {
      return std::nullopt;
    }
    chain[k].line = type == GeomAbs_Line;
    TopExp::Vertices(TopoDS::Edge(edges[k].edge.Oriented(TopAbs_FORWARD)), chain[k].ends[0], chain[k].ends[1]);
  }
  for (std::size_t k = 0; k < edges.size(); ++k) {
    for (int end = 0; end < 2; ++end) {
      for (std::size_t other = 0; other < edges.size(); ++other) {
        if (other == k || !(chain[other].ends[0].IsSame(chain[k].ends[end]) || chain[other].ends[1].IsSame(chain[k].ends[end]))) {
          continue;
        }
        if (chain[k].next[end] || chain[other].line == chain[k].line) {
          return std::nullopt;
        }
        chain[k].next[end] = other;
      }
    }
  }
  // The floor of an arc is its plane; a line shares it with the arc it meets.
  bool corner = false;
  for (std::size_t k = 0; k < edges.size(); ++k) {
    if (chain[k].line) {
      continue;
    }
    if (!chain[k].next[0] || !chain[k].next[1]) {
      return std::nullopt;
    }
    for (const TopoDS_Face& face : facesBeside(edgeFaces, edges[k].edge)) {
      (BRepAdaptor_Surface(face).GetType() == GeomAbs_Plane ? chain[k].floor : chain[k].wall) = face;
    }
    if (chain[k].floor.IsNull() || chain[k].wall.IsNull()) {
      return std::nullopt;
    }
    corner = corner || BRepAdaptor_Curve(edges[k].edge).Circle().Radius() < r - tolerance;
  }
  if (!corner) {
    return std::nullopt;
  }
  for (std::size_t k = 0; k < edges.size(); ++k) {
    if (!chain[k].line) {
      continue;
    }
    for (const std::optional<std::size_t>& arc : chain[k].next) {
      if (!arc) {
        continue;
      }
      if (!chain[k].floor.IsNull() && !chain[k].floor.IsSame(chain[*arc].floor)) {
        return std::nullopt;
      }
      chain[k].floor = chain[*arc].floor;
    }
    if (chain[k].floor.IsNull()) {
      return std::nullopt;
    }
    const std::vector<TopoDS_Face> beside = facesBeside(edgeFaces, edges[k].edge);
    if (!beside[0].IsSame(chain[k].floor) && !beside[1].IsSame(chain[k].floor)) {
      return std::nullopt;
    }
    chain[k].wall = beside[0].IsSame(chain[k].floor) ? beside[1] : beside[0];
  }

  // Lines: the wall a plane square to the floor, the edge concave, an end that meets no arc on planes square to it.
  struct LineFrame {
    gp_Pnt start;
    gp_Dir along;
    double length = 0.0;
    gp_Dir up;
    gp_Dir away;  // from the wall over the floor
  };
  std::vector<std::optional<LineFrame>> frames(edges.size());
  for (std::size_t k = 0; k < edges.size(); ++k) {
    if (!chain[k].line) {
      continue;
    }
    const std::optional<gp_Dir> up = outwardNormal(chain[k].floor);
    const std::optional<gp_Dir> away = outwardNormal(chain[k].wall);
    if (!up || !away || std::abs(up->Dot(*away)) > 1e-9) {
      return std::nullopt;
    }
    const gp_Pnt start = BRep_Tool::Pnt(chain[k].ends[0]);
    const gp_Vec span(start, BRep_Tool::Pnt(chain[k].ends[1]));
    if (span.Magnitude() < 1e-6) {
      return std::nullopt;
    }
    LineFrame frame{start, gp_Dir(span), span.Magnitude(), *up, *away};
    const gp_Pnt middle = start.Translated(span * 0.5);
    // The floor runs on the side the wall faces and the wall rises on the side the floor faces: the edge is
    // concave, and both are wide enough for the blend.
    if (!inside(chain[k].floor, middle.Translated(gp_Vec(*away) * (0.95 * r))) || !inside(chain[k].wall, middle.Translated(gp_Vec(*up) * (0.95 * r)))) {
      return std::nullopt;
    }
    const auto joined = [&](const TopoDS_Vertex& vertex) {
      return (chain[k].next[0] && vertex.IsSame(chain[k].ends[0])) || (chain[k].next[1] && vertex.IsSame(chain[k].ends[1]));
    };
    if (!squareEnds(vertexFaces, edges[k].edge, chain[k].floor, chain[k].wall, joined)) {
      return std::nullopt;
    }
    frames[k] = frame;
  }

  // Arcs: on the floor about an axis square to it, the void inside, the lines tangent to it.
  struct Apex {
    gp_Pnt point;
    std::array<gp_Pnt, 2> ends;
  };
  std::vector<std::optional<Apex>> apexes(edges.size());
  std::vector<double> used(edges.size(), 0.0);
  std::vector<CornerPiece> pieces;
  for (std::size_t k = 0; k < edges.size(); ++k) {
    if (chain[k].line) {
      continue;
    }
    const BRepAdaptor_Curve curve(edges[k].edge);
    const gp_Circ circle = curve.Circle();
    const double R = circle.Radius();
    const std::optional<gp_Dir> up = outwardNormal(chain[k].floor);
    const BRepAdaptor_Surface wall(chain[k].wall);
    if (!up || R >= r - tolerance || std::abs(circle.Axis().Direction().Dot(*up)) < parallel || wall.GetType() != GeomAbs_Cylinder ||
        std::abs(wall.Cylinder().Radius() - R) > tolerance || gp_Lin(wall.Cylinder().Axis()).Distance(circle.Location()) > tolerance ||
        std::abs(wall.Cylinder().Axis().Direction().Dot(*up)) < parallel) {
      return std::nullopt;
    }
    const gp_Pnt centre = circle.Location();
    std::array<gp_Pnt, 2> ends;
    std::array<gp_Pnt, 2> contact;
    std::array<gp_Dir, 2> along;
    for (int end = 0; end < 2; ++end) {
      const std::size_t line = *chain[k].next[end];
      const LineFrame& frame = *frames[line];
      ends[end] = BRep_Tool::Pnt(chain[k].ends[end]);
      if (frame.up.Dot(*up) < parallel || gp_Vec(ends[end], centre).Normalized().Dot(gp_Vec(frame.away)) < parallel) {
        return std::nullopt;
      }
      contact[end] = ends[end].Translated(gp_Vec(frame.away) * r);
      // Into the line from the end it shares with the arc.
      along[end] = chain[k].ends[end].IsSame(chain[line].ends[0]) ? frame.along : frame.along.Reversed();
    }
    const gp_Vec cross = gp_Vec(along[0]).Crossed(gp_Vec(along[1]));
    if (cross.Magnitude() < 1e-6) {
      return std::nullopt;
    }
    const double s = gp_Vec(contact[0], contact[1]).Crossed(gp_Vec(along[1])).Dot(cross) / cross.SquareMagnitude();
    const gp_Pnt apex = contact[0].Translated(gp_Vec(along[0]) * s);
    if (apex.Distance(contact[1].Translated(gp_Vec(along[1]) * gp_Vec(contact[1], apex).Dot(gp_Vec(along[1])))) > tolerance) {
      return std::nullopt;
    }
    for (int end = 0; end < 2; ++end) {
      const double reach = gp_Vec(contact[end], apex).Dot(gp_Vec(along[end]));
      if (!(reach > tolerance)) {
        return std::nullopt;
      }
      used[*chain[k].next[end]] += reach;
    }
    const gp_Pnt middle = curve.Value((curve.FirstParameter() + curve.LastParameter()) / 2.0);
    if (!inside(chain[k].floor, apex) || !inside(chain[k].wall, middle.Translated(gp_Vec(*up) * (0.95 * r)))) {
      return std::nullopt;
    }
    const LineFrame& first = *frames[*chain[k].next[0]];
    const gp_Lin spine(contact[0].Translated(gp_Vec(*up) * r), first.along);
    std::optional<CornerPiece> piece =
        cornerPiece(chain[k].wall, ends[0], ends[1], middle, curve.LastParameter() - curve.FirstParameter(), apex, *up, r, R, spine);
    if (!piece) {
      return std::nullopt;
    }
    piece->name = tag + edges[k].name;
    pieces.push_back(std::move(*piece));
    apexes[k] = Apex{apex, ends};
  }

  // Lines: their sections swept from end to end, cut where they meet an arc's blend.
  for (std::size_t k = 0; k < edges.size(); ++k) {
    if (!chain[k].line) {
      continue;
    }
    const LineFrame& frame = *frames[k];
    if (used[k] > frame.length - tolerance) {
      return std::nullopt;
    }
    const std::optional<Profile> profile = profileOf(frame.start, frame.start.Translated(gp_Vec(frame.away) * r),
                                                     frame.start.Translated(gp_Vec(frame.up) * r), gp_Vec(frame.away), frame.along, false);
    if (!profile) {
      return std::nullopt;
    }
    BRepPrimAPI_MakePrism prism(profile->face, gp_Vec(frame.along) * frame.length);
    if (!prism.IsDone()) {
      return std::nullopt;
    }
    TopoDS_Shape swept = prism.Shape();
    const gp_Pnt inside = frame.start.Translated(gp_Vec(frame.along) * (frame.length / 2.0));
    for (const std::optional<std::size_t>& arc : chain[k].next) {
      if (!arc) {
        continue;
      }
      const Apex& at = *apexes[*arc];
      const int end = chain[*arc].ends[0].IsSame(chain[k].ends[0]) || chain[*arc].ends[0].IsSame(chain[k].ends[1]) ? 0 : 1;
      const gp_Pnt& from = at.ends[end];
      const gp_Dir normal(gp_Vec(frame.up).Crossed(gp_Vec(from, at.point)));
      const TopoDS_Face plane = BRepBuilderAPI_MakeFace(gp_Pln(from, normal));
      const TopoDS_Solid half = BRepPrimAPI_MakeHalfSpace(plane, inside).Solid();
      BRepAlgoAPI_Common common(swept, half);
      if (!common.IsDone() || common.HasErrors()) {
        return std::nullopt;
      }
      swept = common.Shape();
    }
    CornerPiece piece{swept, faceOfType(swept, GeomAbs_Cylinder), tag + edges[k].name};
    if (piece.blendFace.IsNull()) {
      return std::nullopt;
    }
    pieces.push_back(std::move(piece));
  }

  TopTools_ListOfShape object;
  object.Append(shape);
  TopTools_ListOfShape tools;
  double most = 0.0;
  for (const CornerPiece& piece : pieces) {
    tools.Append(piece.solid);
    most += volumeOf(piece.solid);
  }
  BRepAlgoAPI_Fuse fuse;
  fuse.SetArguments(object);
  fuse.SetTools(tools);
  fuse.SetNonDestructive(true);
  fuse.SetFuzzyValue(1e-6);
  fuse.Build();
  if (!fuse.IsDone() || fuse.HasErrors()) {
    return std::nullopt;
  }
  fuse.SimplifyResult(true, true);
  const TopoDS_Shape result = fuse.Shape();
  if (!singleValidSolid(result)) {
    return std::nullopt;
  }
  // The pieces fill void and meet only on their ends: the body grows by their sum.
  const double before = volumeOf(shape);
  const double added = volumeOf(result) - before;
  const double slack = 1e-6 * std::max(std::abs(before), 1.0);
  if (!(added > slack) || std::abs(added - most) > slack + 1e-6 * most) {
    return std::nullopt;
  }
  FaceNaming naming;
  inheritNames(fuse, shape, faceNames, naming);
  for (const CornerPiece& piece : pieces) {
    auto images = facesOf(fuse.Modified(piece.blendFace));
    if (images.empty() && !fuse.IsDeleted(piece.blendFace)) {
      images.push_back(piece.blendFace);
    }
    naming.bind(images, piece.name);
  }
  return Overflowed{result, naming.inOrder(result, tag)};
}

}  // namespace

}  // namespace kernel::detail
