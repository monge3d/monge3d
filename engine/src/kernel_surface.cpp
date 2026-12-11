// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "kernel_internal.hpp"

#include <functional>
#include <numeric>
#include <variant>

#include <BRepAlgoAPI_Splitter.hxx>
#include <BRepAlgoAPI_Section.hxx>
#include <BRepBuilderAPI_Copy.hxx>
#include <BRepBuilderAPI_MakePolygon.hxx>
#include <BRepBuilderAPI_Sewing.hxx>
#include <BRepBuilderAPI_Transform.hxx>
#include <BRepLProp_SLProps.hxx>
#include <BRepOffsetAPI_NormalProjection.hxx>
#include <BRepOffset_MakeOffset.hxx>
#include <BRepTools.hxx>
#include <BRepTools_WireExplorer.hxx>
#include <ElSLib.hxx>
#include <TopTools_IndexedDataMapOfShapeListOfShape.hxx>
#include <GeomConvert.hxx>
#include <GeomLib.hxx>
#include <Geom_BSplineSurface.hxx>
#include <Geom_BezierSurface.hxx>
#include <Geom_Line.hxx>
#include <Geom_Plane.hxx>
#include <Geom_RectangularTrimmedSurface.hxx>
#include <Geom_SweptSurface.hxx>
#include <TopTools_DataMapOfShapeInteger.hxx>
#include <GeomAPI_ProjectPointOnSurf.hxx>
#include <TopTools_DataMapOfShapeShape.hxx>
#include <TopoDS_Iterator.hxx>
#include <gp_Pnt2d.hxx>
#include <TopoDS_Shell.hxx>

// Editing sheet bodies: trimming, extending, offsetting, taking apart, untrimming.
namespace kernel {

using namespace detail;

namespace {

constexpr double sheetTolerance = 1e-6;

using Groups = std::vector<std::vector<TopoDS_Shape>>;

// The faces of `shape` given, grouped into the pieces that hold together across
// the edges they share, an edge of `cuts` holding nothing together. Groups come
// in the order of their first face.
Groups piecesOf(const TopoDS_Shape& shape, const std::vector<TopoDS_Shape>& faces, const TopTools_MapOfShape& cuts) {
  TopTools_IndexedMapOfShape index;
  for (const TopoDS_Shape& face : faces) {
    index.Add(face);
  }
  std::vector<int> parent(static_cast<std::size_t>(index.Extent()));
  std::iota(parent.begin(), parent.end(), 0);
  const auto root = [&](int at) {
    while (parent[static_cast<std::size_t>(at)] != at) {
      at = parent[static_cast<std::size_t>(at)] = parent[static_cast<std::size_t>(parent[static_cast<std::size_t>(at)])];
    }
    return at;
  };
  TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
  TopExp::MapShapesAndAncestors(shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
  for (int edge = 1; edge <= edgeFaces.Extent(); ++edge) {
    if (cuts.Contains(edgeFaces.FindKey(edge))) {
      continue;
    }
    int first = -1;
    for (const TopoDS_Shape& face : edgeFaces(edge)) {
      const int at = index.FindIndex(face) - 1;
      if (at < 0) {
        continue;
      }
      if (first < 0) {
        first = at;
      } else {
        parent[static_cast<std::size_t>(root(at))] = root(first);
      }
    }
  }
  std::map<int, std::size_t> slot;
  Groups groups;
  for (int at = 0; at < index.Extent(); ++at) {
    const auto [found, added] = slot.try_emplace(root(at), groups.size());
    if (added) {
      groups.emplace_back();
    }
    groups[found->second].push_back(index(at + 1));
  }
  return groups;
}

// A sheet of the faces of one group, copied together: they keep the edges they
// share with one another and share none with what they are copied from.
Combined sheetOf(const std::vector<TopoDS_Shape>& group, const std::function<std::string(const TopoDS_Shape&)>& nameOf, const std::string& tag) {
  BRep_Builder builder;
  TopoDS_Compound together;
  builder.MakeCompound(together);
  for (const TopoDS_Shape& face : group) {
    builder.Add(together, face);
  }
  BRepBuilderAPI_Copy copier(together);
  TopoDS_Shell shell;
  builder.MakeShell(shell);
  // The copy is walked beside the original, child by child: `ModifiedShape` does
  // not give back the orientation a face had in its shell.
  std::map<std::string, std::vector<TopoDS_Shape>> byName;
  TopoDS_Iterator original(together);
  for (TopoDS_Iterator copied(copier.Shape()); copied.More() && original.More(); copied.Next(), original.Next()) {
    builder.Add(shell, copied.Value());
    byName[nameOf(original.Value())].push_back(copied.Value());
  }
  shell.Closed(BRep_Tool::IsClosed(shell));
  if (!BRepCheck_Analyzer(shell).IsValid()) {
    throw std::runtime_error("a piece of the sheet came out invalid");
  }
  FaceNaming naming;
  for (const auto& [name, images] : byName) {
    naming.bind(images, name);
  }
  return {shell, naming.inOrder(shell, tag)};
}

double pointDistance(const TopoDS_Shape& shape, const gp_Pnt& point) {
  BRepExtrema_DistShapeShape distance(BRepBuilderAPI_MakeVertex(point).Vertex(), shape);
  if (!distance.IsDone()) {
    throw std::runtime_error("the distance to a piece of the sheet could not be measured");
  }
  return distance.Value();
}

gp_Pnt middleOf(const TopoDS_Edge& edge) {
  const BRepAdaptor_Curve curve(edge);
  return curve.Value((curve.FirstParameter() + curve.LastParameter()) / 2.0);
}

int distinctFaces(const TopTools_ListOfShape& faces) {
  TopTools_MapOfShape seen;
  for (const TopoDS_Shape& face : faces) {
    seen.Add(face);
  }
  return seen.Extent();
}

double areaOf(const TopoDS_Shape& shape) {
  GProp_GProps props;
  BRepGProp::SurfaceProperties(shape, props);
  return props.Mass();
}

// The planar face with the straight edges given pushed out across themselves by
// `distance`. The boundaries next to them go on as `sides` says to the new
// corners; the other edges are kept as they are.
TopoDS_Face pushedOut(const TopoDS_Face& face, const std::vector<TopoDS_Edge>& pushed, double distance, Solid::EdgeExtension sides) {
  TopTools_MapOfShape moving;
  for (const TopoDS_Edge& edge : pushed) {
    moving.Add(edge);
  }
  // Rebuilt forward, its wires as the forward face holds them, then given back its orientation.
  const TopoDS_Face forward = TopoDS::Face(face.Oriented(TopAbs_FORWARD));
  const TopoDS_Wire outer = BRepTools::OuterWire(forward);
  const gp_Vec normal(BRepAdaptor_Surface(forward).Plane().Axis().Direction());
  struct Side {
    TopoDS_Edge edge;
    bool line = false;
    bool moved = false;
    gp_Pnt start;
    gp_Pnt at;
    gp_Vec along;
    gp_Vec out;
  };
  std::vector<Side> walked;
  std::size_t found = 0;
  for (BRepTools_WireExplorer walk(outer, forward); walk.More(); walk.Next()) {
    const TopoDS_Edge& edge = walk.Current();
    const gp_Pnt start = BRep_Tool::Pnt(TopExp::FirstVertex(edge, true));
    const gp_Pnt end = BRep_Tool::Pnt(TopExp::LastVertex(edge, true));
    Side side{edge, BRepAdaptor_Curve(edge).GetType() == GeomAbs_Line, moving.Contains(edge), start, start, gp_Vec(start, end), gp_Vec()};
    if (side.line) {
      if (side.along.Magnitude() < Precision::Confusion()) {
        continue;
      }
      side.along.Normalize();
    }
    if (side.moved) {
      ++found;
      // Out of the face: the side of the edge on which a point just across it is not in the face.
      side.out = side.along.Crossed(normal);
      const double probe = std::max(1e-4, 1e-3 * start.Distance(end));
      BRepClass_FaceClassifier inside(forward, middleOf(edge).Translated(side.out * probe), Precision::Confusion());
      if (inside.State() == TopAbs_IN) {
        side.out.Reverse();
      }
      side.at.Translate(side.out * distance);
    }
    walked.push_back(side);
  }
  if (found != pushed.size()) {
    throw std::runtime_error("an edge to extend is not on the outer boundary of its face");
  }
  const std::size_t count = walked.size();
  const auto next = [&](std::size_t k) { return (k + 1) % count; };
  const auto previous = [&](std::size_t k) { return (k + count - 1) % count; };
  // The tangent of a kept boundary where it meets an extended edge, at `corner`.
  const auto tangentAt = [](const Side& side, const gp_Pnt& corner) {
    if (side.line) {
      return side.along;
    }
    const BRepAdaptor_Curve curve(side.edge);
    const double t = curve.Value(curve.FirstParameter()).Distance(corner) < curve.Value(curve.LastParameter()).Distance(corner) ? curve.FirstParameter() : curve.LastParameter();
    gp_Pnt point;
    gp_Vec tangent;
    curve.D1(t, point, tangent);
    if (tangent.Magnitude() < 1e-12) {
      throw std::runtime_error("the boundary next to an extended edge has no tangent at their corner");
    }
    return tangent.Normalized();
  };
  // The point of the line from `from` along `direction` that lies on the line of `side` pushed out.
  const auto meeting = [](const gp_Pnt& from, const gp_Vec& direction, const Side& side) {
    const gp_Vec cross = direction.Crossed(side.along);
    if (cross.Magnitude() < 1e-6) {
      throw std::runtime_error("the boundary next to an extended edge runs along it: its tangent never reaches the extension, extend it orthogonally");
    }
    return from.Translated(direction * (gp_Vec(from, side.at).Crossed(side.along).Dot(cross) / cross.SquareMagnitude()));
  };
  // At each corner, where the side before it ends and where this side starts: apart
  // when a straight edge is added between a kept boundary and an extended edge.
  std::vector<gp_Pnt> ends(count);
  std::vector<gp_Pnt> starts(count);
  std::vector<bool> keptEnd(count, true);
  std::vector<bool> keptStart(count, true);
  for (std::size_t k = 0; k < count; ++k) {
    const Side& before = walked[previous(k)];
    const Side& side = walked[k];
    ends[k] = side.start;
    starts[k] = side.start;
    if (!before.moved && !side.moved) {
      continue;
    }
    keptEnd[k] = false;
    keptStart[k] = false;
    if (before.moved && side.moved) {
      const gp_Vec cross = before.along.Crossed(side.along);
      starts[k] = side.at;
      if (cross.Magnitude() > 1e-9) {
        // The point of the line before that lies on this one: before.at + t before.along.
        const double t = gp_Vec(before.at, side.at).Crossed(side.along).Dot(cross) / cross.SquareMagnitude();
        starts[k] = before.at.Translated(before.along * t);
      }
      ends[k] = starts[k];
      continue;
    }
    const Side& kept = before.moved ? side : before;
    const Side& extended = before.moved ? before : side;
    if (sides == Solid::EdgeExtension::Automatic && !kept.line) {
      throw std::runtime_error("the edges next to an extended edge of a planar face must be straight");
    }
    const gp_Vec direction = sides == Solid::EdgeExtension::Orthogonal ? extended.out : tangentAt(kept, side.start);
    if (sides == Solid::EdgeExtension::Automatic && direction.Crossed(extended.along).Magnitude() <= 1e-9) {
      ends[k] = side.at;
      starts[k] = side.at;
      continue;
    }
    const gp_Pnt corner = meeting(side.start, direction, extended);
    if (kept.line && kept.along.Crossed(direction).Magnitude() < 1e-9) {
      // The kept boundary is straight along the way out: it is drawn on to the corner.
      ends[k] = corner;
      starts[k] = corner;
    } else if (before.moved) {
      ends[k] = corner;
      keptStart[k] = true;
    } else {
      starts[k] = corner;
      keptEnd[k] = true;
    }
  }
  BRepBuilderAPI_MakeWire boundary;
  for (std::size_t k = 0; k < count; ++k) {
    if (ends[k].Distance(starts[k]) > Precision::Confusion()) {
      boundary.Add(BRepBuilderAPI_MakeEdge(ends[k], starts[k]).Edge());
    }
    const gp_Pnt& to = ends[next(k)];
    if (keptStart[k] && keptEnd[next(k)]) {
      boundary.Add(walked[k].edge);
    } else if (starts[k].Distance(to) > Precision::Confusion()) {
      boundary.Add(BRepBuilderAPI_MakeEdge(starts[k], to).Edge());
    }
  }
  if (!boundary.IsDone()) {
    throw std::runtime_error("the extended boundary of the face could not be built");
  }
  BRepBuilderAPI_MakeFace maker(BRep_Tool::Surface(forward), boundary.Wire(), true);
  for (TopoDS_Iterator wire(forward); wire.More(); wire.Next()) {
    if (!wire.Value().IsSame(outer)) {
      maker.Add(TopoDS::Wire(wire.Value()));
    }
  }
  if (!maker.IsDone()) {
    throw std::runtime_error("the extended face could not be built");
  }
  ShapeFix_Face fix(maker.Face());
  fix.Perform();
  TopoDS_Face extended = fix.Face();
  extended.Orientation(face.Orientation());
  if (!BRepCheck_Analyzer(extended).IsValid() || !(areaOf(extended) > areaOf(face))) {
    throw std::runtime_error("the extended face crosses itself: the distance is too large for the edges around it");
  }
  return extended;
}

// The face without the edges that bound nothing: loose in it, or met on both
// sides within it without being the seam of a closed surface.
TopoDS_Face withoutLooseEdges(const TopoDS_Face& face) {
  TopTools_MapOfShape dropped;
  for (TopExp_Explorer edge(face, TopAbs_EDGE); edge.More(); edge.Next()) {
    const TopoDS_Edge& current = TopoDS::Edge(edge.Current());
    const bool inside = current.Orientation() == TopAbs_INTERNAL || current.Orientation() == TopAbs_EXTERNAL;
    int seen = 0;
    for (TopExp_Explorer again(face, TopAbs_EDGE); again.More(); again.Next()) {
      seen += again.Current().IsSame(current) ? 1 : 0;
    }
    if (inside || (seen > 1 && !BRep_Tool::IsClosed(current, face))) {
      dropped.Add(current);
    }
  }
  if (dropped.IsEmpty()) {
    return face;
  }
  BRep_Builder builder;
  TopoDS_Face clean = TopoDS::Face(face.EmptyCopied());
  for (TopoDS_Iterator wire(face, false); wire.More(); wire.Next()) {
    TopoDS_Wire kept;
    builder.MakeWire(kept);
    int count = 0;
    for (TopoDS_Iterator edge(wire.Value(), false); edge.More(); edge.Next()) {
      if (!dropped.Contains(edge.Value())) {
        builder.Add(kept, edge.Value());
        ++count;
      }
    }
    if (count > 0) {
      kept.Closed(BRep_Tool::IsClosed(kept));
      kept.Orientation(wire.Value().Orientation());
      builder.Add(clean, kept);
    }
  }
  return clean;
}

struct UvSides {
  bool uMin = false;
  bool uMax = false;
  bool vMin = false;
  bool vMax = false;
};

// The face rebuilt on its surface, or on the surface continued, past the sides given.
// The sides of the extension are the lines of parameters through the ends of the
// edge, which go on the boundaries next to it: Orthogonal holds only where they
// are square to the edge.
TopoDS_Face grownOnSurface(const TopoDS_Face& face, const UvSides& sides, double distance, Solid::SheetExtension shape, Solid::EdgeExtension edgeShape) {
  Handle(Geom_Surface) surface = BRep_Tool::Surface(face);
  double u0 = 0.0;
  double u1 = 0.0;
  double v0 = 0.0;
  double v1 = 0.0;
  BRepTools::UVBounds(face, u0, u1, v0, v1);
  if (edgeShape == Solid::EdgeExtension::Orthogonal) {
    const auto square = [&](double u, double v) {
      gp_Pnt point;
      gp_Vec du;
      gp_Vec dv;
      surface->D1(u, v, point, du, dv);
      return std::abs(du.Dot(dv)) <= 1e-6 * du.Magnitude() * dv.Magnitude();
    };
    const bool uSquare = (!sides.uMin || (square(u0, v0) && square(u0, v1))) && (!sides.uMax || (square(u1, v0) && square(u1, v1)));
    const bool vSquare = (!sides.vMin || (square(u0, v0) && square(u1, v0))) && (!sides.vMax || (square(u0, v1) && square(u1, v1)));
    if (!uSquare || !vSquare) {
      throw std::runtime_error("the boundaries next to the edge are not square to it on this surface: it cannot be extended orthogonally");
    }
  }
  const bool freeform = !Handle(Geom_BSplineSurface)::DownCast(surface).IsNull() || !Handle(Geom_BezierSurface)::DownCast(surface).IsNull();
  // Across a side whose lines of parameter are straight, the tangent is the surface itself.
  const GeomAbs_SurfaceType type = BRepAdaptor_Surface(face).GetType();
  const bool straightAcross = !sides.uMin && !sides.uMax && (type == GeomAbs_Cylinder || type == GeomAbs_Cone || type == GeomAbs_SurfaceOfExtrusion);
  bool onSurface = (shape == Solid::SheetExtension::NaturalCurvature || straightAcross) && !freeform;
  TopoDS_Face grown;
  if (onSurface) {
    // On the surface itself: across each side, the parameter step that covers
    // the distance at the speed the surface has at the middle of that side.
    const auto speed = [&](double u, double v, bool inU) {
      gp_Pnt point;
      gp_Vec du;
      gp_Vec dv;
      surface->D1(u, v, point, du, dv);
      const double size = (inU ? du : dv).Magnitude();
      if (size < 1e-12) {
        throw std::runtime_error("the surface is degenerate along the edge: it cannot be extended there");
      }
      return size;
    };
    const double um = (u0 + u1) / 2.0;
    const double vm = (v0 + v1) / 2.0;
    double nu0 = sides.uMin ? u0 - distance / speed(u0, vm, true) : u0;
    double nu1 = sides.uMax ? u1 + distance / speed(u1, vm, true) : u1;
    double nv0 = sides.vMin ? v0 - distance / speed(um, v0, false) : v0;
    double nv1 = sides.vMax ? v1 + distance / speed(um, v1, false) : v1;
    if ((surface->IsUPeriodic() && nu1 - nu0 > surface->UPeriod() + 1e-9) || (surface->IsVPeriodic() && nv1 - nv0 > surface->VPeriod() + 1e-9)) {
      throw std::runtime_error("the extension would wrap the face over itself around the surface");
    }
    double su0 = 0.0;
    double su1 = 0.0;
    double sv0 = 0.0;
    double sv1 = 0.0;
    surface->Bounds(su0, su1, sv0, sv1);
    const double slack = 1e-9;
    if ((!surface->IsUPeriodic() && (nu0 < su0 - slack || nu1 > su1 + slack)) || (!surface->IsVPeriodic() && (nv0 < sv0 - slack || nv1 > sv1 + slack))) {
      // A swept surface ends where its bounded basis curve does: continued as a freeform copy instead.
      if (Handle(Geom_SweptSurface)::DownCast(surface).IsNull()) {
        throw std::runtime_error("the surface ends before the extension does");
      }
      onSurface = false;
    } else {
      BRepBuilderAPI_MakeFace maker(surface, nu0, nu1, nv0, nv1, Precision::Confusion());
      if (!maker.IsDone()) {
        throw std::runtime_error("the extended face could not be built");
      }
      grown = maker.Face();
    }
  }
  if (!onSurface) {
    Handle(Geom_BSplineSurface) spline = GeomConvert::SurfaceToBSplineSurface(new Geom_RectangularTrimmedSurface(surface, u0, u1, v0, v1));
    if (spline.IsNull()) {
      throw std::runtime_error("the surface of the face could not be continued");
    }
    const int continuity = shape == Solid::SheetExtension::Tangent ? 1 : 2;
    Handle(Geom_BoundedSurface) bounded = spline;
    const std::array<std::pair<bool, std::pair<bool, bool>>, 4> steps{{{sides.uMin, {true, false}}, {sides.uMax, {true, true}}, {sides.vMin, {false, false}}, {sides.vMax, {false, true}}}};
    for (const auto& [asked, how] : steps) {
      if (asked) {
        GeomLib::ExtendSurfByLength(bounded, distance, continuity, how.first, how.second);
      }
    }
    BRepBuilderAPI_MakeFace maker(bounded, Precision::Confusion());
    if (!maker.IsDone()) {
      throw std::runtime_error("the extended face could not be built");
    }
    grown = maker.Face();
  }
  grown.Orientation(face.Orientation());
  if (!BRepCheck_Analyzer(grown).IsValid() || !(areaOf(grown) > areaOf(face))) {
    throw std::runtime_error("the extended face is invalid");
  }
  return grown;
}

}  // namespace

std::vector<Solid> Solid::trimmedSheet(std::span<const SheetBoundary> boundaries, const std::array<double, 3>& point, bool keep) const {
  if (!sheet()) {
    throw std::invalid_argument("only a sheet is trimmed this way: a solid is trimmed by Trim Body");
  }
  if (boundaries.empty()) {
    throw std::invalid_argument("at least one boundary object is needed to trim the sheet");
  }
  return guarded("trimSheet", [&] {
    Bnd_Box box;
    BRepBndLib::Add(impl_->shape, box);
    for (const SheetBoundary& boundary : boundaries) {
      if (boundary.kind == SheetBoundary::Kind::Curve) {
        for (const TopoDS_Edge& edge : boundary.curve->impl().edges) {
          BRepBndLib::Add(edge, box);
        }
      }
    }
    const double reach = std::sqrt(box.SquareExtent()) + 1.0;
    TopTools_ListOfShape tools;
    for (const SheetBoundary& boundary : boundaries) {
      switch (boundary.kind) {
        case SheetBoundary::Kind::Plane:
          tools.Append(planeAround(boundary.plane, box));
          break;
        case SheetBoundary::Kind::Face:
          tools.Append(faceById(boundary.owner->impl_->shape, boundary.face));
          break;
        case SheetBoundary::Kind::Curve: {
          const auto& edges = boundary.curve->impl().edges;
          if (boundary.projection == SheetBoundary::Projection::AlongVector) {
            gp_Vec along = toVec(boundary.direction);
            if (along.Magnitude() < 1e-12) {
              throw std::invalid_argument("the projection vector has no direction");
            }
            along.Normalize();
            for (const TopoDS_Edge& edge : edges) {
              TopoDS_Shape from = edge;
              if (boundary.bothSides) {
                gp_Trsf back;
                back.SetTranslation(along * -reach);
                from = BRepBuilderAPI_Transform(edge, back, true).Shape();
              }
              tools.Append(BRepPrimAPI_MakePrism(from, along * (boundary.bothSides ? 2.0 * reach : reach)).Shape());
            }
          } else {
            BRepOffsetAPI_NormalProjection projection(impl_->shape);
            for (const TopoDS_Edge& edge : edges) {
              projection.Add(edge);
            }
            projection.Build();
            if (!projection.IsDone() || countSubshapes(projection.Projection(), TopAbs_EDGE) == 0) {
              throw std::runtime_error("a boundary curve does not project onto the sheet along its normals");
            }
            tools.Append(projection.Projection());
          }
          break;
        }
      }
    }
    BRepAlgoAPI_Splitter splitter;
    TopTools_ListOfShape arguments;
    arguments.Append(impl_->shape);
    splitter.SetArguments(arguments);
    splitter.SetTools(tools);
    splitter.Build();
    if (!splitter.IsDone() || splitter.Shape().IsNull()) {
      throw std::runtime_error("the boundary objects could not cut the sheet");
    }
    const TopoDS_Shape split = splitter.Shape();
    TopTools_IndexedMapOfShape before;
    TopExp::MapShapes(impl_->shape, TopAbs_FACE, before);
    NameByShape origin;
    for (int id = 1; id <= before.Extent(); ++id) {
      const std::string& name = impl_->faceNames[static_cast<std::size_t>(id) - 1];
      const TopTools_ListOfShape& images = splitter.Modified(before(id));
      if (images.IsEmpty()) {
        origin.Bind(before(id), name);
      }
      for (const TopoDS_Shape& image : images) {
        origin.Bind(image, name);
      }
    }
    // The edges that run along a boundary: those the cut made, and those of the
    // sheet a boundary passes along.
    TopTools_MapOfShape kept;
    TopTools_IndexedMapOfShape edgesBefore;
    TopExp::MapShapes(impl_->shape, TopAbs_EDGE, edgesBefore);
    for (int id = 1; id <= edgesBefore.Extent(); ++id) {
      const TopTools_ListOfShape& images = splitter.Modified(edgesBefore(id));
      if (images.IsEmpty()) {
        kept.Add(edgesBefore(id));
      }
      for (const TopoDS_Shape& image : images) {
        kept.Add(image);
      }
    }
    TopTools_MapOfShape cuts;
    TopTools_IndexedMapOfShape edgesAfter;
    TopExp::MapShapes(split, TopAbs_EDGE, edgesAfter);
    for (int id = 1; id <= edgesAfter.Extent(); ++id) {
      const TopoDS_Edge& edge = TopoDS::Edge(edgesAfter(id));
      if (BRep_Tool::Degenerated(edge)) {
        continue;
      }
      bool along = !kept.Contains(edge);
      if (!along) {
        const gp_Pnt middle = middleOf(edge);
        for (const TopoDS_Shape& tool : tools) {
          if (pointDistance(tool, middle) < std::max(sheetTolerance, 2.0 * BRep_Tool::Tolerance(edge))) {
            along = true;
            break;
          }
        }
      }
      if (along) {
        cuts.Add(edge);
      }
    }
    if (cuts.IsEmpty()) {
      throw std::runtime_error("the boundary objects do not cross the sheet: there is nothing to trim");
    }
    std::vector<TopoDS_Shape> faces;
    for (TopExp_Explorer face(split, TopAbs_FACE); face.More(); face.Next()) {
      faces.push_back(face.Current());
    }
    const Groups regions = piecesOf(split, faces, cuts);
    if (regions.size() < 2) {
      throw std::runtime_error("the boundary objects do not cut the sheet in separate regions: a boundary must run from edge to edge of the sheet, or close on itself");
    }
    const gp_Pnt at = toPnt(point);
    std::vector<double> distances;
    for (const auto& region : regions) {
      distances.push_back(pointDistance(compoundOf(region), at));
    }
    std::vector<std::size_t> order(regions.size());
    std::iota(order.begin(), order.end(), 0);
    std::sort(order.begin(), order.end(), [&](std::size_t a, std::size_t b) { return distances[a] < distances[b]; });
    if (distances[order[1]] - distances[order[0]] < sheetTolerance) {
      throw std::runtime_error("the point that designates the region is at the same distance from two regions: pick it inside the region to keep or discard");
    }
    std::vector<TopoDS_Shape> remaining;
    for (std::size_t k = 0; k < regions.size(); ++k) {
      if ((k == order[0]) == keep) {
        remaining.insert(remaining.end(), regions[k].begin(), regions[k].end());
      }
    }
    const auto nameOf = [&](const TopoDS_Shape& face) { return origin.IsBound(face) ? origin.Find(face) : std::string("trimSheet:untracked"); };
    // Edges of a boundary that part nothing go: those that end inside a face,
    // whether loose in it or running into it from its boundary and back.
    std::vector<TopoDS_Shape> loose;
    NameByShape looseOrigin;
    for (const TopoDS_Shape& face : remaining) {
      const TopoDS_Face clean = withoutLooseEdges(TopoDS::Face(face));
      loose.push_back(clean);
      looseOrigin.Bind(clean, nameOf(face));
    }
    const auto looseName = [&](const TopoDS_Shape& face) { return looseOrigin.Find(face); };
    // Pieces of one face of the sheet that remain side by side are one face
    // again; the edges between faces of different origins stay.
    const TopoDS_Shape together = compoundOf(loose);
    TopTools_MapOfShape between;
    TopTools_IndexedDataMapOfShapeListOfShape remainingEdges;
    TopExp::MapShapesAndAncestors(together, TopAbs_EDGE, TopAbs_FACE, remainingEdges);
    for (int edge = 1; edge <= remainingEdges.Extent(); ++edge) {
      std::set<std::string> names;
      for (const TopoDS_Shape& face : remainingEdges(edge)) {
        names.insert(looseName(face));
      }
      if (names.size() > 1) {
        between.Add(remainingEdges.FindKey(edge));
      }
    }
    ShapeUpgrade_UnifySameDomain unifier(together, true, true, false);
    unifier.KeepShapes(between);
    unifier.Build();
    const auto history = unifier.History();
    NameByShape mergedOrigin;
    for (const TopoDS_Shape& face : loose) {
      if (history->IsRemoved(face)) {
        continue;
      }
      const TopTools_ListOfShape& images = history->Modified(face);
      if (images.IsEmpty()) {
        mergedOrigin.Bind(face, looseName(face));
      }
      for (const TopoDS_Shape& image : images) {
        if (!mergedOrigin.IsBound(image)) {
          mergedOrigin.Bind(image, looseName(face));
        }
      }
    }
    std::vector<TopoDS_Shape> cleaned;
    NameByShape cleanedOrigin;
    for (TopExp_Explorer face(unifier.Shape(), TopAbs_FACE); face.More(); face.Next()) {
      cleaned.push_back(face.Current());
      cleanedOrigin.Bind(face.Current(), mergedOrigin.IsBound(face.Current()) ? mergedOrigin.Find(face.Current()) : std::string("trimSheet:untracked"));
    }
    const TopoDS_Shape result = compoundOf(cleaned);
    Groups pieces = piecesOf(result, cleaned, TopTools_MapOfShape());
    struct Rank {
      double distance;
      gp_Pnt centre;
    };
    std::vector<Rank> ranks;
    for (const auto& piece : pieces) {
      GProp_GProps props;
      BRepGProp::SurfaceProperties(compoundOf(piece), props);
      ranks.push_back({pointDistance(compoundOf(piece), at), props.CentreOfMass()});
    }
    // Pieces as near to the point as one another are ranked by their centres, x first, so
    // that which one keeps the body does not hang on the order of the topology.
    const auto ahead = [&](std::size_t a, std::size_t b) {
      if (std::abs(ranks[a].distance - ranks[b].distance) > sheetTolerance) {
        return ranks[a].distance < ranks[b].distance;
      }
      const std::array<double, 3> ca{ranks[a].centre.X(), ranks[a].centre.Y(), ranks[a].centre.Z()};
      const std::array<double, 3> cb{ranks[b].centre.X(), ranks[b].centre.Y(), ranks[b].centre.Z()};
      for (std::size_t axis = 0; axis < 3; ++axis) {
        if (std::abs(ca[axis] - cb[axis]) > sheetTolerance) {
          return ca[axis] < cb[axis];
        }
      }
      return false;
    };
    std::vector<std::size_t> rank(pieces.size());
    std::iota(rank.begin(), rank.end(), 0);
    std::stable_sort(rank.begin(), rank.end(), ahead);
    const auto cleanedName = [&](const TopoDS_Shape& face) { return cleanedOrigin.IsBound(face) ? cleanedOrigin.Find(face) : std::string("trimSheet:untracked"); };
    std::vector<Solid> sheets;
    for (const std::size_t k : rank) {
      Combined made = sheetOf(pieces[k], cleanedName, "trimSheet:");
      auto impl = std::make_unique<Impl>();
      impl->shape = made.shape;
      impl->faceNames = std::move(made.names);
      sheets.push_back(Solid(std::move(impl)));
    }
    return sheets;
  });
}

Solid Solid::sheetExtended(std::span<const std::uint32_t> edgeIds, double distance, SheetExtension shape, EdgeExtension edgeShape) const {
  if (!sheet()) {
    throw std::invalid_argument("only the edges of a sheet are extended: a solid has no open edge");
  }
  if (edgeIds.empty()) {
    throw std::invalid_argument("select the edges to extend");
  }
  if (!(distance > 0.0)) {
    throw std::invalid_argument("the distance of an extension must be strictly positive");
  }
  return guarded("extendSheet", [&] {
    TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
    TopExp::MapShapesAndAncestors(impl_->shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
    TopTools_IndexedMapOfShape faces;
    TopExp::MapShapes(impl_->shape, TopAbs_FACE, faces);
    std::map<int, UvSides> onSurface;
    std::map<int, std::vector<TopoDS_Edge>> straight;
    for (const std::uint32_t id : edgeIds) {
      const TopoDS_Edge edge = edgeById(impl_->shape, id);
      const TopTools_ListOfShape& owners = edgeFaces.FindFromKey(edge);
      if (owners.Extent() != 1) {
        throw std::runtime_error(distinctFaces(owners) == 1 ? "a seam edge closes its face on itself: it cannot be extended"
                                                            : "an edge shared by two faces is inside the sheet: only an edge on its boundary is extended");
      }
      const TopoDS_Face face = TopoDS::Face(owners.First());
      const int index = faces.FindIndex(face);
      if (BRepAdaptor_Surface(face).GetType() == GeomAbs_Plane) {
        if (BRepAdaptor_Curve(edge).GetType() != GeomAbs_Line) {
          throw std::runtime_error("only a straight edge of a planar face is extended");
        }
        straight[index].push_back(edge);
        continue;
      }
      double u0 = 0.0;
      double u1 = 0.0;
      double v0 = 0.0;
      double v1 = 0.0;
      BRepTools::UVBounds(face, u0, u1, v0, v1);
      double first = 0.0;
      double last = 0.0;
      const Handle(Geom2d_Curve) trace = BRep_Tool::CurveOnSurface(edge, face, first, last);
      const double tu = 1e-6 * std::max(1.0, u1 - u0);
      const double tv = 1e-6 * std::max(1.0, v1 - v0);
      UvSides on{true, true, true, true};
      for (int k = 0; k <= 4; ++k) {
        const gp_Pnt2d uv = trace->Value(first + (last - first) * k / 4.0);
        on.uMin = on.uMin && std::abs(uv.X() - u0) < tu;
        on.uMax = on.uMax && std::abs(uv.X() - u1) < tu;
        on.vMin = on.vMin && std::abs(uv.Y() - v0) < tv;
        on.vMax = on.vMax && std::abs(uv.Y() - v1) < tv;
      }
      const double whole = areaOf(BRepBuilderAPI_MakeFace(BRep_Tool::Surface(face), u0, u1, v0, v1, Precision::Confusion()).Face());
      const bool boxed = std::abs(whole - areaOf(face)) <= 1e-7 * std::max(1.0, whole);
      if (!boxed || static_cast<int>(on.uMin) + static_cast<int>(on.uMax) + static_cast<int>(on.vMin) + static_cast<int>(on.vMax) != 1) {
        throw std::runtime_error("the edge is not a side of a face bounded by lines of its parameters: it cannot be extended");
      }
      UvSides& sides = onSurface[index];
      sides.uMin = sides.uMin || on.uMin;
      sides.uMax = sides.uMax || on.uMax;
      sides.vMin = sides.vMin || on.vMin;
      sides.vMax = sides.vMax || on.vMax;
    }
    std::vector<std::pair<TopoDS_Shape, std::string>> made;
    for (int id = 1; id <= faces.Extent(); ++id) {
      const TopoDS_Face face = TopoDS::Face(faces(id));
      TopoDS_Shape result = face;
      if (onSurface.contains(id)) {
        result = grownOnSurface(face, onSurface[id], distance, shape, edgeShape);
      } else if (straight.contains(id)) {
        result = pushedOut(face, straight[id], distance, edgeShape);
      }
      made.emplace_back(result, impl_->faceNames[static_cast<std::size_t>(id) - 1]);
    }
    auto impl = std::make_unique<Impl>();
    FaceNaming naming;
    if (made.size() == 1) {
      BRep_Builder builder;
      TopoDS_Shell shell;
      builder.MakeShell(shell);
      builder.Add(shell, made.front().first);
      impl->shape = shell;
      naming.bind({made.front().first}, made.front().second);
    } else {
      BRepBuilderAPI_Sewing sewing(1e-5);
      for (const auto& [face, name] : made) {
        sewing.Add(face);
      }
      sewing.Perform();
      const TopoDS_Shape sewed = sewing.SewedShape();
      if (sewed.IsNull() || countSubshapes(sewed, TopAbs_SHELL) != countSubshapes(impl_->shape, TopAbs_SHELL) ||
          countSubshapes(sewed, TopAbs_FACE) != static_cast<int>(made.size())) {
        throw std::runtime_error("the extended faces no longer meet their neighbours: extend the edges next to them too");
      }
      impl->shape = countSubshapes(sewed, TopAbs_SHELL) == 1 ? TopoDS_Shape(TopExp_Explorer(sewed, TopAbs_SHELL).Current()) : sewed;
      for (const auto& [face, name] : made) {
        naming.bind({sewing.IsModifiedSubShape(face) ? sewing.ModifiedSubShape(face) : face}, name);
      }
    }
    if (!BRepCheck_Analyzer(impl->shape).IsValid()) {
      throw std::runtime_error("extending the sheet produced an invalid body");
    }
    impl->faceNames = naming.inOrder(impl->shape, "extendSheet:");
    return Solid(std::move(impl));
  });
}

std::vector<Solid> Solid::offsetSurface(std::span<const std::uint32_t> faceIds, double distance, const std::string& prefix) const {
  const OffsetSet set{{faceIds.begin(), faceIds.end()}, distance};
  return offsetSurface(std::span<const OffsetSet>(&set, 1), prefix);
}

namespace {

// A face that bends towards the side it moves to collapses once the distance
// reaches its radius of curvature: the offset would turn it inside out.
std::optional<std::string> curvatureReached(const TopoDS_Face& face, double distance) {
  const BRepAdaptor_Surface surface(face);
  double u0 = 0.0;
  double u1 = 0.0;
  double v0 = 0.0;
  double v1 = 0.0;
  BRepTools::UVBounds(face, u0, u1, v0, v1);
  const double sense = face.Orientation() == TopAbs_REVERSED ? -1.0 : 1.0;
  for (int i = 0; i <= 4; ++i) {
    for (int j = 0; j <= 4; ++j) {
      const gp_Pnt2d uv(u0 + (u1 - u0) * i / 4.0, v0 + (v1 - v0) * j / 4.0);
      if (BRepClass_FaceClassifier(face, uv, Precision::PConfusion()).State() != TopAbs_IN) {
        continue;
      }
      BRepLProp_SLProps props(surface, uv.X(), uv.Y(), 2, Precision::Confusion());
      if (!props.IsCurvatureDefined()) {
        continue;
      }
      for (const double curvature : {props.MaxCurvature(), props.MinCurvature()}) {
        if (distance * curvature * sense >= 1.0 - 1e-9) {
          std::ostringstream text;
          text << "the offset reaches the centre of curvature of a face, " << 1.0 / std::abs(curvature) << " away: the surface would turn inside out";
          return text.str();
        }
      }
    }
  }
  return std::nullopt;
}

// The faces of `group`, which touch, offset together as one shell; the shell,
// or why not.
std::variant<TopoDS_Shape, std::string> offsetShell(const std::vector<TopoDS_Shape>& group, double distance, BRepOffset_MakeOffset& mover) {
  BRep_Builder builder;
  TopoDS_Shell shell;
  builder.MakeShell(shell);
  for (const TopoDS_Shape& face : group) {
    builder.Add(shell, face);
  }
  mover.Initialize(shell, distance, sheetTolerance, BRepOffset_Skin, false, false, GeomAbs_Intersection, false);
  mover.MakeOffsetShape();
  if (!mover.IsDone() || mover.Shape().IsNull() || countSubshapes(mover.Shape(), TopAbs_SHELL) != 1) {
    return std::string("the faces could not be offset by this much: they do not move together as one surface");
  }
  TopoDS_Shape moved = TopExp_Explorer(mover.Shape(), TopAbs_SHELL).Current();
  if (!BRepCheck_Analyzer(moved).IsValid() || countSubshapes(moved, TopAbs_FACE) != static_cast<int>(group.size())) {
    return std::string("the offset of the faces is invalid: the distance is too large for the way they meet");
  }
  return moved;
}

}  // namespace

std::vector<Solid> Solid::offsetSurface(std::span<const OffsetSet> sets, const std::string& prefix, std::vector<OffsetSkip>* skipped) const {
  if (sets.empty() || std::any_of(sets.begin(), sets.end(), [](const OffsetSet& set) { return set.faces.empty(); })) {
    throw std::invalid_argument("select the faces to offset");
  }
  for (const OffsetSet& set : sets) {
    if (!(std::abs(set.distance) > 1e-9)) {
      throw std::invalid_argument("the offset distance is null: the surface would lie on the faces");
    }
  }
  if (skipped != nullptr) {
    skipped->clear();
  }
  return guarded("offsetSurface", [&] {
    TopTools_IndexedMapOfShape all;
    TopExp::MapShapes(impl_->shape, TopAbs_FACE, all);
    std::vector<Solid> sheets;
    TopTools_MapOfShape taken;
    const auto skip = [&](const TopoDS_Shape& face, std::string reason) {
      skipped->push_back({static_cast<std::uint32_t>(all.FindIndex(face)), std::move(reason)});
    };
    for (const OffsetSet& set : sets) {
      const double distance = set.distance;
      std::vector<TopoDS_Shape> chosen;
      for (const std::uint32_t id : set.faces) {
        const TopoDS_Face face = faceById(impl_->shape, id);
        if (std::none_of(chosen.begin(), chosen.end(), [&](const TopoDS_Shape& other) { return other.IsSame(face); })) {
          if (!taken.Add(face)) {
            throw std::invalid_argument("a face is in two offset sets: each face moves by one distance");
          }
          chosen.push_back(face);
        }
      }
      std::vector<TopoDS_Shape> movable;
      for (const TopoDS_Shape& face : chosen) {
        if (const auto reached = curvatureReached(TopoDS::Face(face), distance)) {
          if (skipped == nullptr) {
            throw std::runtime_error(*reached);
          }
          skip(face, *reached);
        } else {
          movable.push_back(face);
        }
      }
      // Without `skipped` the first failure throws; with it, false.
      const auto attempt = [&](const std::vector<TopoDS_Shape>& group) {
        BRepOffset_MakeOffset mover;
        std::variant<TopoDS_Shape, std::string> moved;
        try {
          moved = offsetShell(group, distance, mover);
        } catch (const OSD_Signal&) {
          throw;
        } catch (const Standard_Failure& failure) {
          if (skipped == nullptr) {
            throw;
          }
          moved = failureText(failure);
        }
        if (const auto* shell = std::get_if<TopoDS_Shape>(&moved)) {
          auto impl = std::make_unique<Impl>();
          impl->shape = *shell;
          FaceNaming naming;
          for (const TopoDS_Shape& face : group) {
            naming.bind(facesOf(mover.Generated(face)), prefix + ":" + impl_->faceNames[static_cast<std::size_t>(all.FindIndex(face)) - 1]);
          }
          impl->faceNames = naming.inOrder(impl->shape, prefix + ":");
          sheets.push_back(Solid(std::move(impl)));
          return true;
        }
        if (skipped == nullptr) {
          throw std::runtime_error(std::get<std::string>(moved));
        }
        return false;
      };
      // Partial: a group that fails is tried face by face; the faces that fail
      // alone are skipped and the others regrouped. A regrouped piece that still
      // fails gives one sheet for each of its faces rather than losing them, as
      // each moved alone: the reference drops faces that do not edge match, but
      // a sheet too many is deleted in one click and a face lost is not got back.
      for (const auto& group : piecesOf(impl_->shape, movable, TopTools_MapOfShape())) {
        if (attempt(group)) {
          continue;
        }
        std::vector<TopoDS_Shape> alone;
        for (const TopoDS_Shape& face : group) {
          BRepOffset_MakeOffset mover;
          bool moves = false;
          try {
            moves = group.size() > 1 && std::holds_alternative<TopoDS_Shape>(offsetShell({face}, distance, mover));
          } catch (const OSD_Signal&) {
            throw;
          } catch (const Standard_Failure&) {
            moves = false;
          }
          if (moves) {
            alone.push_back(face);
          } else {
            skip(face, "the face cannot be offset by this distance");
          }
        }
        for (const auto& piece : piecesOf(impl_->shape, alone, TopTools_MapOfShape())) {
          if (attempt(piece)) {
            continue;
          }
          for (const TopoDS_Shape& face : piece) {
            if (!attempt({face})) {
              skip(face, "the face cannot be offset by this distance");
            }
          }
        }
      }
    }
    if (skipped != nullptr && sheets.empty()) {
      throw std::runtime_error("none of the faces could be offset: " + skipped->front().reason);
    }
    return sheets;
  });
}

namespace {

std::vector<TopoDS_Shape> allFaces(const TopTools_IndexedMapOfShape& faces) {
  std::vector<TopoDS_Shape> list;
  for (int id = 1; id <= faces.Extent(); ++id) {
    list.push_back(faces(id));
  }
  return list;
}

}  // namespace

std::vector<Solid> Solid::unsewn(std::span<const std::uint32_t> edgeIds) const {
  if (edgeIds.empty()) {
    throw std::invalid_argument("select the edges to unsew along");
  }
  return guarded("unsew", [&] {
    TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
    TopExp::MapShapesAndAncestors(impl_->shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
    TopTools_IndexedMapOfShape faces;
    TopExp::MapShapes(impl_->shape, TopAbs_FACE, faces);
    TopTools_MapOfShape cuts;
    std::vector<TopoDS_Shape> cutList;
    for (const std::uint32_t id : edgeIds) {
      const TopoDS_Edge edge = edgeById(impl_->shape, id);
      if (distinctFaces(edgeFaces.FindFromKey(edge)) < 2) {
        throw std::runtime_error("an edge joins no two faces: there is nothing to unsew along it");
      }
      cuts.Add(edge);
      cutList.push_back(edge);
    }
    const Groups groups = piecesOf(impl_->shape, allFaces(faces), cuts);
    TopTools_DataMapOfShapeInteger groupOf;
    for (std::size_t k = 0; k < groups.size(); ++k) {
      for (const TopoDS_Shape& face : groups[k]) {
        groupOf.Bind(face, static_cast<int>(k));
      }
    }
    for (const TopoDS_Shape& edge : cutList) {
      std::set<int> sides;
      for (const TopoDS_Shape& face : edgeFaces.FindFromKey(edge)) {
        sides.insert(groupOf.Find(face));
      }
      if (sides.size() < 2) {
        throw std::runtime_error("the edges do not close a cut: the faces on both sides of an edge still hold together around it");
      }
    }
    const auto nameOf = [&](const TopoDS_Shape& face) { return impl_->faceNames[static_cast<std::size_t>(faces.FindIndex(face)) - 1]; };
    std::vector<Solid> sheets;
    for (const auto& group : groups) {
      Combined made = sheetOf(group, nameOf, "unsew:");
      auto impl = std::make_unique<Impl>();
      impl->shape = made.shape;
      impl->faceNames = std::move(made.names);
      sheets.push_back(Solid(std::move(impl)));
    }
    return sheets;
  });
}

std::vector<Solid> Solid::facesUnsewn(std::span<const std::uint32_t> faceIds) const {
  if (faceIds.empty()) {
    throw std::invalid_argument("select the faces to unsew");
  }
  return guarded("unsew", [&] {
    TopTools_IndexedMapOfShape faces;
    TopExp::MapShapes(impl_->shape, TopAbs_FACE, faces);
    TopTools_MapOfShape chosen;
    for (const std::uint32_t id : faceIds) {
      chosen.Add(faceById(impl_->shape, id));
    }
    if (chosen.Extent() == faces.Extent()) {
      throw std::runtime_error("every face of the body is given: there is nothing to unsew them from");
    }
    TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
    TopExp::MapShapesAndAncestors(impl_->shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
    TopTools_MapOfShape cuts;
    for (int edge = 1; edge <= edgeFaces.Extent(); ++edge) {
      bool in = false;
      bool out = false;
      for (const TopoDS_Shape& face : edgeFaces(edge)) {
        (chosen.Contains(face) ? in : out) = true;
      }
      if (in && out) {
        cuts.Add(edgeFaces.FindKey(edge));
      }
    }
    if (cuts.IsEmpty()) {
      throw std::runtime_error("the faces given share no edge with the others: they are already apart");
    }
    Groups groups = piecesOf(impl_->shape, allFaces(faces), cuts);
    std::stable_partition(groups.begin(), groups.end(), [&](const std::vector<TopoDS_Shape>& group) { return !chosen.Contains(group.front()); });
    const auto nameOf = [&](const TopoDS_Shape& face) { return impl_->faceNames[static_cast<std::size_t>(faces.FindIndex(face)) - 1]; };
    std::vector<Solid> sheets;
    for (const auto& group : groups) {
      Combined made = sheetOf(group, nameOf, "unsew:");
      auto impl = std::make_unique<Impl>();
      impl->shape = made.shape;
      impl->faceNames = std::move(made.names);
      sheets.push_back(Solid(std::move(impl)));
    }
    return sheets;
  });
}

Solid Solid::untrimmedFace(std::uint32_t faceId, const std::string& name) const {
  return guarded("untrim", [&] {
    const TopoDS_Face face = faceById(impl_->shape, faceId);
    const Handle(Geom_Surface) surface = BRep_Tool::Surface(face);
    std::array<double, 4> own{};
    BRepTools::UVBounds(face, own[0], own[1], own[2], own[3]);
    std::array<double, 4> natural{};
    surface->Bounds(natural[0], natural[1], natural[2], natural[3]);
    const auto range = [&](bool periodic, double period, std::size_t low) -> std::pair<double, double> {
      if (periodic) {
        return {own[low], own[low] + period};
      }
      return {Precision::IsInfinite(natural[low]) ? own[low] : natural[low], Precision::IsInfinite(natural[low + 1]) ? own[low + 1] : natural[low + 1]};
    };
    const auto [u0, u1] = range(surface->IsUPeriodic(), surface->IsUPeriodic() ? surface->UPeriod() : 0.0, 0);
    const auto [v0, v1] = range(surface->IsVPeriodic(), surface->IsVPeriodic() ? surface->VPeriod() : 0.0, 2);
    BRepBuilderAPI_MakeFace maker(surface, u0, u1, v0, v1, Precision::Confusion());
    if (!maker.IsDone()) {
      throw std::runtime_error("the surface of the face could not be bounded");
    }
    TopoDS_Face whole = maker.Face();
    whole.Orientation(face.Orientation());
    if (!(areaOf(whole) > areaOf(face) * (1.0 + 1e-9))) {
      throw std::runtime_error("the face already covers the whole of its surface: there is nothing to untrim");
    }
    if (!BRepCheck_Analyzer(whole).IsValid()) {
      throw std::runtime_error("the untrimmed face is invalid");
    }
    BRep_Builder builder;
    TopoDS_Shell shell;
    builder.MakeShell(shell);
    builder.Add(shell, whole);
    auto impl = std::make_unique<Impl>();
    impl->shape = shell;
    impl->faceNames = {name};
    return Solid(std::move(impl));
  });
}

namespace {

double diagonalOf(const Bnd_Box& box) { return box.IsVoid() ? 0.0 : std::sqrt(box.SquareExtent()); }

// The vertex of a body farthest from a shape.
gp_Pnt farthestFrom(const TopoDS_Shape& body, const TopoDS_Shape& from) {
  gp_Pnt best;
  double farthest = -1.0;
  for (TopExp_Explorer vertex(body, TopAbs_VERTEX); vertex.More(); vertex.Next()) {
    const gp_Pnt point = BRep_Tool::Pnt(TopoDS::Vertex(vertex.Current()));
    const double distance = pointDistance(from, point);
    if (distance > farthest + sheetTolerance) {
      farthest = distance;
      best = point;
    }
  }
  if (farthest < 0.0) {
    throw std::runtime_error("the body has no vertex to tell its sides apart");
  }
  return best;
}

double shapeDistance(const TopoDS_Shape& a, const TopoDS_Shape& b) {
  BRepExtrema_DistShapeShape distance(a, b);
  if (!distance.IsDone()) {
    throw std::runtime_error("the distance between the sheets could not be measured");
  }
  return distance.Value();
}

// A point `step` behind the faces of a limit where a sheet meets them: on the
// side their normals look away from.
gp_Pnt behind(const TopoDS_Shape& sheet, const std::vector<TopoDS_Shape>& limit, double step) {
  BRepExtrema_DistShapeShape distance(sheet, compoundOf(limit));
  if (!distance.IsDone() || distance.NbSolution() == 0) {
    throw std::runtime_error("where the sheet meets the tool could not be found");
  }
  const gp_Pnt at = distance.PointOnShape2(1);
  double nearest = Precision::Infinite();
  gp_Vec normal;
  const TopoDS_Vertex where = BRepBuilderAPI_MakeVertex(at);
  for (const TopoDS_Shape& shape : limit) {
    const TopoDS_Face& face = TopoDS::Face(shape);
    BRepExtrema_DistShapeShape onFace(where, face);
    if (!onFace.IsDone() || onFace.NbSolution() == 0 || onFace.Value() >= nearest) {
      continue;
    }
    double u = 0.0;
    double v = 0.0;
    if (onFace.SupportTypeShape2(1) == BRepExtrema_IsInFace) {
      onFace.ParOnFaceS2(1, u, v);
    } else if (onFace.SupportTypeShape2(1) == BRepExtrema_IsOnEdge) {
      double along = 0.0;
      onFace.ParOnEdgeS2(1, along);
      double first = 0.0;
      double last = 0.0;
      const auto curve = BRep_Tool::CurveOnSurface(TopoDS::Edge(onFace.SupportOnShape2(1)), face, first, last);
      if (curve.IsNull()) {
        continue;
      }
      curve->Value(along).Coord(u, v);
    } else {
      BRep_Tool::Parameters(TopoDS::Vertex(onFace.SupportOnShape2(1)), face).Coord(u, v);
    }
    gp_Pnt point;
    gp_Vec du;
    gp_Vec dv;
    BRepAdaptor_Surface(face).D1(u, v, point, du, dv);
    gp_Vec n = du.Crossed(dv);
    if (n.Magnitude() < 1e-12) {
      continue;
    }
    n.Normalize();
    normal = face.Orientation() == TopAbs_REVERSED ? n.Reversed() : n;
    nearest = onFace.Value();
  }
  if (Precision::IsInfinite(nearest)) {
    throw std::runtime_error("the tool has no normal where the sheet meets it");
  }
  return at.Translated(normal * -step);
}

std::vector<TopoDS_Shape> openEdges(const TopoDS_Shape& sheet) {
  TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
  TopExp::MapShapesAndAncestors(sheet, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
  std::vector<TopoDS_Shape> open;
  for (int k = 1; k <= edgeFaces.Extent(); ++k) {
    if (edgeFaces(k).Extent() == 1 && !BRep_Tool::Degenerated(TopoDS::Edge(edgeFaces.FindKey(k)))) {
      open.push_back(edgeFaces.FindKey(k));
    }
  }
  return open;
}

// Whether a limit crosses a sheet inside it, rather than only along its open edges.
bool crossesInside(const TopoDS_Shape& sheet, const TopoDS_Shape& limit) {
  BRepAlgoAPI_Section section(sheet, limit);
  section.Build();
  const std::vector<TopoDS_Shape> open = openEdges(sheet);
  if (!section.IsDone() || open.empty()) {
    return true;
  }
  const TopoDS_Shape rim = compoundOf(open);
  bool met = false;
  for (TopExp_Explorer edge(section.Shape(), TopAbs_EDGE); edge.More(); edge.Next()) {
    met = true;
    if (pointDistance(rim, middleOf(TopoDS::Edge(edge.Current()))) > 1e-5) {
      return true;
    }
  }
  return !met;
}

}  // namespace

std::vector<std::uint32_t> Solid::trimmingFaces(const TrimSide& side, const Solid& grown) {
  std::vector<std::string> names;
  names.reserve(side.faces.size() + 2 * side.edges.size());
  const auto own = side.body->faceNames();
  for (const std::uint32_t id : side.faces) {
    names.push_back(own[id - 1]);
  }
  for (const std::uint32_t edge : side.edges) {
    for (const std::uint32_t face : side.body->neighbours(EntityKind::Edge, edge, EntityKind::Face)) {
      names.push_back(own[face - 1]);
    }
  }
  if (names.empty()) {
    throw std::invalid_argument("select the edges or the faces of each side");
  }
  const auto now = grown.faceNames();
  std::vector<std::uint32_t> ids;
  for (const std::string& name : names) {
    const auto found = std::find(now.begin(), now.end(), name);
    if (found == now.end()) {
      throw std::runtime_error("a face of the sheet was lost when it was extended");
    }
    const auto id = static_cast<std::uint32_t>(found - now.begin() + 1);
    if (std::find(ids.begin(), ids.end(), id) == ids.end()) {
      ids.push_back(id);
    }
  }
  return ids;
}

std::vector<Solid> Solid::trimmedToTool(const TrimSide& target, const TrimSide& tool, SheetExtension shape, EdgeExtension edgeShape) {
  if (target.body == nullptr || !target.body->sheet()) {
    throw std::invalid_argument("the target of a trim and extend is a sheet");
  }
  if (tool.body == nullptr && !tool.plane) {
    throw std::invalid_argument("select the tool that limits the target");
  }
  if (tool.body == target.body) {
    throw std::invalid_argument("the tool must be another body than the target");
  }
  if (!tool.edges.empty() && (tool.body == nullptr || !tool.body->sheet())) {
    throw std::invalid_argument("only the edges of a sheet are extended: select a face of the solid as the tool");
  }
  return guarded("trimAndExtend", [&] { return trimmedAndExtended(target, tool, shape, edgeShape, false); });
}

std::vector<Solid> Solid::cornered(const TrimSide& target, const TrimSide& tool, SheetExtension shape) {
  if (target.body == nullptr || tool.body == nullptr || !target.body->sheet() || !tool.body->sheet()) {
    throw std::invalid_argument("a corner is made between two sheets");
  }
  if (tool.body == target.body) {
    throw std::invalid_argument("a corner is made between two sheets: the tool must be another body than the target");
  }
  return guarded("trimAndExtend", [&] { return trimmedAndExtended(target, tool, shape, EdgeExtension::Automatic, true); });
}

std::vector<Solid> Solid::trimmedAndExtended(const TrimSide& target, const TrimSide& tool, SheetExtension shape, EdgeExtension edgeShape, bool corner) {
  Bnd_Box box;
  BRepBndLib::Add(target.body->impl_->shape, box);
  if (tool.body != nullptr) {
    BRepBndLib::Add(tool.body->impl_->shape, box);
  }
  const double diagonal = diagonalOf(box);
  const double margin = std::max(1.0, 0.05 * diagonal);
  const auto edgesOf = [](const TrimSide& side) {
    std::vector<TopoDS_Shape> edges;
    edges.reserve(side.edges.size());
    for (const std::uint32_t id : side.edges) {
      edges.push_back(edgeById(side.body->impl_->shape, id));
    }
    return edges;
  };
  const std::vector<TopoDS_Shape> targetEdges = edgesOf(target);
  const std::vector<TopoDS_Shape> toolEdges = tool.body != nullptr ? edgesOf(tool) : std::vector<TopoDS_Shape>{};
  // Extensions start a margin past where they would meet the other side and
  // double until they cross it: longer ones wrap round curved faces or run
  // converging sides past their meeting point.
  constexpr int doublings = 6;
  std::optional<TopoDS_Face> plane;
  double targetReach = 0.0;
  if (tool.plane) {
    const TopoDS_Face near = planeAround(*tool.plane, box);
    targetReach = targetEdges.empty() ? 0.0 : shapeDistance(compoundOf(targetEdges), near) + margin;
    Bnd_Box wide = box;
    wide.Enlarge(targetReach * std::pow(2.0, doublings));
    plane = planeAround(*tool.plane, wide);
  } else if (!targetEdges.empty()) {
    targetReach = shapeDistance(compoundOf(targetEdges), tool.body->impl_->shape) + margin;
  }
  const double toolReach = toolEdges.empty() ? 0.0 : shapeDistance(compoundOf(toolEdges), target.body->impl_->shape) + margin;
  const std::string unreached = corner ? "the two sheets do not reach each other" : "the target does not reach the tool";
  std::unique_ptr<Solid> grownTarget;
  std::unique_ptr<Solid> grownTool;
  std::vector<TopoDS_Shape> limit;
  for (int k = 0;; ++k) {
    const double scale = std::pow(2.0, k);
    try {
      grownTarget = std::make_unique<Solid>(targetEdges.empty() ? target.body->copy() : target.body->sheetExtended(target.edges, targetReach * scale, shape, edgeShape));
      if (tool.body != nullptr) {
        grownTool = std::make_unique<Solid>(toolEdges.empty() ? tool.body->copy() : tool.body->sheetExtended(tool.edges, toolReach * scale, shape));
      }
    } catch (const kernel::GeometryFault&) {
      throw;
    } catch (const std::exception&) {
      if (k == 0) {
        throw;
      }
      throw std::runtime_error(unreached + ", even extended");
    }
    limit.clear();
    if (plane) {
      limit.push_back(*plane);
    } else {
      for (const std::uint32_t id : trimmingFaces(tool, *grownTool)) {
        limit.push_back(faceById(grownTool->impl_->shape, id));
      }
    }
    if (shapeDistance(grownTarget->impl_->shape, compoundOf(limit)) < 1e-6) {
      break;
    }
    if (targetEdges.empty() && toolEdges.empty()) {
      throw std::runtime_error(unreached + ": select edges to extend");
    }
    if (k == doublings) {
      throw std::runtime_error(unreached + ", even extended");
    }
  }
  const double step = 0.01 * std::max(1.0, diagonal);
  if (!corner) {
    std::vector<SheetBoundary> boundaries;
    if (tool.plane) {
      SheetBoundary boundary;
      boundary.kind = SheetBoundary::Kind::Plane;
      boundary.plane = *tool.plane;
      boundaries.push_back(boundary);
    } else {
      for (const std::uint32_t id : trimmingFaces(tool, *grownTool)) {
        SheetBoundary boundary;
        boundary.kind = SheetBoundary::Kind::Face;
        boundary.owner = grownTool.get();
        boundary.face = id;
        boundaries.push_back(boundary);
      }
    }
    const gp_Pnt side = targetEdges.empty() ? behind(grownTarget->impl_->shape, limit, step) : farthestFrom(target.body->impl_->shape, compoundOf(targetEdges));
    return grownTarget->trimmedSheet(boundaries, {side.X(), side.Y(), side.Z()}, !tool.reverse);
  }
  const auto trimmedBy = [&](const Solid& sheet, const TrimSide& own, const std::vector<TopoDS_Shape>& ownEdges, const Solid& other, const TrimSide& by) {
    std::vector<SheetBoundary> boundaries;
    std::vector<TopoDS_Shape> faces;
    for (const std::uint32_t id : trimmingFaces(by, other)) {
      SheetBoundary boundary;
      boundary.kind = SheetBoundary::Kind::Face;
      boundary.owner = &other;
      boundary.face = id;
      boundaries.push_back(boundary);
      faces.push_back(faceById(other.impl_->shape, id));
    }
    if (!crossesInside(sheet.impl_->shape, compoundOf(faces))) {
      std::vector<Solid> whole;
      whole.push_back(sheet.copy());
      return whole;
    }
    const gp_Pnt side = ownEdges.empty() ? behind(sheet.impl_->shape, faces, step) : farthestFrom(own.body->impl_->shape, compoundOf(ownEdges));
    return sheet.trimmedSheet(boundaries, {side.X(), side.Y(), side.Z()}, !own.reverse);
  };
  std::vector<Solid> kept = trimmedBy(*grownTarget, target, targetEdges, *grownTool, tool);
  std::vector<Solid> other = trimmedBy(*grownTool, tool, toolEdges, *grownTarget, target);
  const std::array<const Solid*, 1> joined{&other.front()};
  SewOptions options;
  options.tolerance = 1e-4;
  std::vector<Solid> made;
  try {
    made.push_back(kept.front().sewn(joined, options));
  } catch (const std::runtime_error&) {
    throw std::runtime_error("the two sheets, trimmed, do not meet along an edge: reverse the side kept of one of them");
  }
  for (std::size_t k = 1; k < kept.size(); ++k) {
    made.push_back(std::move(kept[k]));
  }
  for (std::size_t k = 1; k < other.size(); ++k) {
    made.push_back(std::move(other[k]));
  }
  return made;
}

Solid Solid::patched(const Solid& tool, bool reverse, double tolerance) const {
  if (!tool.sheet()) {
    throw std::invalid_argument("the tool of a patch is a sheet");
  }
  if (&tool == this) {
    throw std::invalid_argument("a body cannot patch itself");
  }
  if (!(tolerance > 0.0)) {
    throw std::invalid_argument("the tolerance of a patch must be strictly positive");
  }
  return guarded("patch", [&] {
    const std::vector<TopoDS_Shape> open = openEdges(tool.impl_->shape);
    if (open.empty()) {
      throw std::runtime_error("the tool sheet is closed: it has no open edge to patch along");
    }
    const TopoDS_Shape rim = compoundOf(open);
    TopTools_IndexedDataMapOfShapeListOfShape vertexEdges;
    TopExp::MapShapesAndAncestors(rim, TopAbs_VERTEX, TopAbs_EDGE, vertexEdges);
    TopTools_MapOfShape reached;
    reached.Add(open.front());
    std::vector<TopoDS_Shape> walk{open.front()};
    while (!walk.empty()) {
      const TopoDS_Shape edge = walk.back();
      walk.pop_back();
      for (TopExp_Explorer vertex(edge, TopAbs_VERTEX); vertex.More(); vertex.Next()) {
        for (const TopoDS_Shape& next : vertexEdges.FindFromKey(vertex.Current())) {
          if (reached.Add(next)) {
            walk.push_back(next);
          }
        }
      }
    }
    if (reached.Extent() != static_cast<int>(open.size())) {
      throw std::runtime_error("the open edges of the tool form more than one closed loop: a patch replaces the region inside one");
    }
    for (const TopoDS_Shape& edge : open) {
      if (pointDistance(impl_->shape, middleOf(TopoDS::Edge(edge))) > tolerance) {
        throw std::runtime_error("an open edge of the tool does not lie on the body within the tolerance");
      }
    }
    BRepAlgoAPI_Splitter splitter;
    TopTools_ListOfShape arguments;
    arguments.Append(impl_->shape);
    TopTools_ListOfShape tools;
    for (const TopoDS_Shape& edge : open) {
      tools.Append(edge);
    }
    splitter.SetArguments(arguments);
    splitter.SetTools(tools);
    splitter.SetFuzzyValue(tolerance);
    splitter.Build();
    if (!splitter.IsDone() || splitter.Shape().IsNull()) {
      throw std::runtime_error("the open edges of the tool could not cut the faces of the body");
    }
    const TopoDS_Shape split = splitter.Shape();
    TopTools_IndexedMapOfShape before;
    TopExp::MapShapes(impl_->shape, TopAbs_FACE, before);
    NameByShape origin;
    for (int id = 1; id <= before.Extent(); ++id) {
      const std::string& name = impl_->faceNames[static_cast<std::size_t>(id) - 1];
      const TopTools_ListOfShape& images = splitter.Modified(before(id));
      if (images.IsEmpty()) {
        origin.Bind(before(id), name);
      }
      for (const TopoDS_Shape& image : images) {
        origin.Bind(image, name);
      }
    }
    TopTools_MapOfShape cuts;
    for (TopExp_Explorer edge(split, TopAbs_EDGE); edge.More(); edge.Next()) {
      const TopoDS_Edge& current = TopoDS::Edge(edge.Current());
      if (!BRep_Tool::Degenerated(current) && pointDistance(rim, middleOf(current)) < std::max(tolerance, 2.0 * BRep_Tool::Tolerance(current))) {
        cuts.Add(current);
      }
    }
    std::vector<TopoDS_Shape> faces;
    for (TopExp_Explorer face(split, TopAbs_FACE); face.More(); face.Next()) {
      faces.push_back(face.Current());
    }
    const Groups regions = piecesOf(split, faces, cuts);
    if (regions.size() != 2) {
      throw std::runtime_error("the open edges of the tool must close one loop on the faces of the body");
    }
    // Of the two regions the loop parts, the smaller is the one inside it: a
    // tool's own shape (a wall standing on its rim, a rim curving back on
    // itself) does not say which side it covers.
    const bool firstSmaller = areaOf(compoundOf(regions[0])) <= areaOf(compoundOf(regions[1]));
    const std::size_t removed = firstSmaller != reverse ? 0 : 1;
    BRepAlgoAPI_Section crossing(tool.impl_->shape, compoundOf(regions[1 - removed]));
    crossing.Build();
    for (TopExp_Explorer edge(crossing.Shape(), TopAbs_EDGE); crossing.IsDone() && edge.More(); edge.Next()) {
      const TopoDS_Edge& current = TopoDS::Edge(edge.Current());
      if (pointDistance(rim, middleOf(current)) > std::max(tolerance, 2.0 * BRep_Tool::Tolerance(current))) {
        throw std::runtime_error("the tool runs through the faces of the body it would join");
      }
    }
    BRepBuilderAPI_Sewing sewing(tolerance);
    std::vector<std::pair<TopoDS_Shape, std::string>> named;
    for (std::size_t r = 0; r < regions.size(); ++r) {
      if (r == removed) {
        continue;
      }
      for (const TopoDS_Shape& face : regions[r]) {
        sewing.Add(face);
        named.emplace_back(face, origin.IsBound(face) ? origin.Find(face) : std::string("patch:untracked"));
      }
    }
    sewing.Add(tool.impl_->shape);
    TopTools_IndexedMapOfShape toolFaces;
    TopExp::MapShapes(tool.impl_->shape, TopAbs_FACE, toolFaces);
    for (int id = 1; id <= toolFaces.Extent(); ++id) {
      named.emplace_back(toolFaces(id), tool.impl_->faceNames[static_cast<std::size_t>(id) - 1]);
    }
    sewing.Perform();
    const TopoDS_Shape sewed = sewing.SewedShape();
    if (sewed.IsNull() || countSubshapes(sewed, TopAbs_SHELL) != 1 ||
        countSubshapes(TopExp_Explorer(sewed, TopAbs_SHELL).Current(), TopAbs_FACE) != countSubshapes(sewed, TopAbs_FACE)) {
      throw std::runtime_error("the tool does not join the body along its open edges within the tolerance");
    }
    TopoDS_Shape result = TopExp_Explorer(sewed, TopAbs_SHELL).Current();
    if (BRep_Tool::IsClosed(result)) {
      result = outwardSolid(result);
    }
    if (!sheet() && result.ShapeType() != TopAbs_SOLID) {
      throw std::runtime_error("the patched faces do not close: the solid would become a sheet");
    }
    if (!BRepCheck_Analyzer(result).IsValid()) {
      throw std::runtime_error("patching the body produced an invalid body");
    }
    std::map<std::string, std::vector<TopoDS_Shape>> byName;
    for (const auto& [face, name] : named) {
      byName[name].push_back(sewing.IsModifiedSubShape(face) ? sewing.ModifiedSubShape(face) : face);
    }
    FaceNaming naming;
    for (const auto& [name, images] : byName) {
      naming.bind(images, name);
    }
    auto impl = std::make_unique<Impl>();
    impl->shape = result;
    impl->faceNames = naming.inOrder(result, "patch:");
    return Solid(std::move(impl));
  });
}

}  // namespace kernel

namespace kernel {

using namespace detail;

namespace {

struct SplitShape {
  TopoDS_Shape shape;
  std::vector<std::string> names;
  bool ahead = false;
  // Cut faces on both sides of the tool, as the middle piece of two parallel sheets.
  bool mixed = false;
};

gp_Dir outwardNormal(const BRepAdaptor_Surface& surface, const TopoDS_Face& face, double u, double v) {
  BRepLProp_SLProps props(surface, u, v, 1, Precision::Confusion());
  if (!props.IsNormalDefined()) {
    throw std::runtime_error("the side of the tool a piece lies on could not be told: the normal is undefined on the cut");
  }
  gp_Dir normal = props.Normal();
  if (face.Orientation() == TopAbs_REVERSED) {
    normal.Reverse();
  }
  return normal;
}

// Why geometry and not the history's orientations: a face image keeps the orientation of its
// tool face or loses it depending on the splitter's internal paths. The piece's outward normal on
// its cut face is compared with the tool's normal at the projection of a point of that face: +1
// when the piece lies behind the tool, -1 when ahead, 0 when no point could decide.
int sideOfCut(const TopoDS_Face& cut, const TopoDS_Face& toolFace) {
  const BRepAdaptor_Surface own(cut);
  const BRepAdaptor_Surface tool(toolFace);
  const Handle(Geom_Surface) toolSurface = BRep_Tool::Surface(toolFace);
  double u0 = 0.0;
  double u1 = 0.0;
  double v0 = 0.0;
  double v1 = 0.0;
  BRepTools::UVBounds(cut, u0, u1, v0, v1);
  for (const double fu : {0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8}) {
    for (const double fv : {0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8}) {
      const double u = u0 + (u1 - u0) * fu;
      const double v = v0 + (v1 - v0) * fv;
      if (BRepClass_FaceClassifier(cut, gp_Pnt2d(u, v), Precision::PConfusion()).State() != TopAbs_IN) {
        continue;
      }
      const gp_Pnt point = own.Value(u, v);
      GeomAPI_ProjectPointOnSurf projection(point, toolSurface);
      if (projection.NbPoints() < 1) {
        continue;
      }
      double tu = 0.0;
      double tv = 0.0;
      projection.LowerDistanceParameters(tu, tv);
      const double dot = outwardNormal(own, cut, u, v).Dot(outwardNormal(tool, toolFace, tu, tv));
      if (std::abs(dot) > 1e-6) {
        return dot > 0.0 ? 1 : -1;
      }
    }
  }
  return 0;
}

// Pieces are ordered by side, then along the first tool face's normal, then by volume, so that
// the names given in that order stay on the same positions after an upstream edit.
void orderPieces(std::vector<SplitShape>& pieces, const TopoDS_Shape& firstTool) {
  gp_Dir axis(1.0, 0.0, 0.0);
  if (!firstTool.IsNull() && firstTool.ShapeType() == TopAbs_FACE) {
    const TopoDS_Face face = TopoDS::Face(firstTool);
    const BRepAdaptor_Surface surface(face);
    double u0 = 0.0;
    double u1 = 0.0;
    double v0 = 0.0;
    double v1 = 0.0;
    BRepTools::UVBounds(face, u0, u1, v0, v1);
    BRepLProp_SLProps props(surface, 0.5 * (u0 + u1), 0.5 * (v0 + v1), 1, Precision::Confusion());
    if (props.IsNormalDefined()) {
      axis = props.Normal();
    }
  }
  struct Key {
    bool ahead;
    double along;
    double volume;
  };
  std::vector<std::pair<Key, SplitShape>> keyed;
  for (SplitShape& piece : pieces) {
    GProp_GProps props;
    volumeProperties(piece.shape, props, Integrated::Centre);
    const gp_Pnt centre = props.CentreOfMass();
    keyed.emplace_back(Key{piece.ahead, gp_Vec(centre.XYZ()).Dot(gp_Vec(axis)), props.Mass()}, std::move(piece));
  }
  std::stable_sort(keyed.begin(), keyed.end(), [](const auto& a, const auto& b) {
    if (a.first.ahead != b.first.ahead) {
      return !a.first.ahead;
    }
    constexpr double tie = 1e-7;
    if (std::abs(a.first.along - b.first.along) > tie) {
      return a.first.along < b.first.along;
    }
    return a.first.volume < b.first.volume;
  });
  for (std::size_t k = 0; k < keyed.size(); ++k) {
    pieces[k] = std::move(keyed[k].second);
  }
}

// Empty when the faces leave the solid whole or end inside it.
std::vector<SplitShape> splitShape(const TopoDS_Shape& shape, const std::vector<std::string>& names, const std::vector<TopoDS_Shape>& tools,
                                   const std::string& cutName) {
  BRepAlgoAPI_Splitter splitter;
  TopTools_ListOfShape arguments;
  arguments.Append(shape);
  TopTools_ListOfShape toolList;
  for (const TopoDS_Shape& tool : tools) {
    toolList.Append(tool);
  }
  splitter.SetArguments(arguments);
  splitter.SetTools(toolList);
  splitter.Build();
  if (!splitter.IsDone() || splitter.Shape().IsNull()) {
    throw std::runtime_error("the body could not be cut by the tool");
  }
  const TopoDS_Shape split = splitter.Shape();
  const auto solids = solidsOf(split);
  if (solids.size() < 2) {
    return {};
  }
  TopTools_DataMapOfShapeShape origin;
  for (const TopoDS_Shape& tool : tools) {
    TopTools_ListOfShape images = splitter.Modified(tool);
    if (images.IsEmpty()) {
      images.Append(tool);
    }
    for (const TopoDS_Shape& image : images) {
      origin.Bind(image, tool);
    }
  }
  std::vector<SplitShape> pieces;
  for (const TopoDS_Shape& solid : solids) {
    int ahead = 0;
    int behind = 0;
    for (TopExp_Explorer face(solid, TopAbs_FACE); face.More(); face.Next()) {
      const TopAbs_Orientation orientation = face.Current().Orientation();
      if (orientation == TopAbs_INTERNAL || orientation == TopAbs_EXTERNAL) {
        return {};
      }
      if (origin.IsBound(face.Current())) {
        const int side = sideOfCut(TopoDS::Face(face.Current()), TopoDS::Face(origin.Find(face.Current())));
        ahead += side < 0 ? 1 : 0;
        behind += side > 0 ? 1 : 0;
      }
    }
    if (ahead + behind == 0) {
      throw std::runtime_error("the side of the tool a piece lies on could not be told");
    }
    FaceNaming naming;
    inheritNames(splitter, shape, names, naming);
    naming.keepOnly(solid);
    bindRemaining(solid, cutName, naming);
    SplitShape piece{solid, naming.inOrder(solid, cutName), ahead > 0 && behind == 0};
    piece.mixed = ahead > 0 && behind > 0;
    pieces.push_back(std::move(piece));
  }
  orderPieces(pieces, tools.empty() ? TopoDS_Shape() : tools.front());
  return pieces;
}

std::vector<TopoDS_Shape> facesIn(const TopoDS_Shape& shape) {
  std::vector<TopoDS_Shape> faces;
  for (TopExp_Explorer face(shape, TopAbs_FACE); face.More(); face.Next()) {
    faces.push_back(face.Current());
  }
  return faces;
}

// `extended` gives the faces to try again with, or none.
std::vector<SplitShape> splitOrRefuse(const TopoDS_Shape& shape, const std::vector<std::string>& names, const std::vector<TopoDS_Shape>& faces,
                                      const std::function<std::vector<TopoDS_Shape>()>& extended, const std::string& cutName) {
  requireSolid(shape, "split");
  auto pieces = splitShape(shape, names, faces, cutName);
  if (pieces.empty()) {
    if (const auto again = extended(); !again.empty()) {
      pieces = splitShape(shape, names, again, cutName);
    }
  }
  if (pieces.empty()) {
    throw std::runtime_error("the tool does not cut through the body: it must divide it into pieces, not end inside it nor miss it");
  }
  const double before = volumeOf(shape);
  for (const SplitShape& piece : pieces) {
    if (!(volumeOf(piece.shape) > negligibleVolume(before)) || !BRepCheck_Analyzer(piece.shape).IsValid()) {
      throw std::runtime_error("cutting the body by the tool produced an invalid solid");
    }
  }
  return pieces;
}

}  // namespace

struct SplitAccess {
  static std::vector<TopoDS_Shape> toolFaces(const Solid& tool, std::span<const std::uint32_t> faceIds) {
    if (faceIds.empty()) {
      return facesIn(tool.impl_->shape);
    }
    std::vector<TopoDS_Shape> faces;
    for (const std::uint32_t id : faceIds) {
      faces.push_back(faceById(tool.impl_->shape, id));
    }
    return faces;
  }

  // A single face of a solid stands for its surface: a blend or a trimmed spline may reach across a body only once extended.
  static std::vector<TopoDS_Shape> extendedFace(const Solid& tool, std::span<const std::uint32_t> faceIds) {
    if (faceIds.size() != 1 || tool.sheet()) {
      return {};
    }
    try {
      return facesIn(tool.untrimmedFace(faceIds.front(), "").impl_->shape);
    } catch (const std::runtime_error&) {
      return {};
    }
  }
};

std::vector<SolidPiece> Solid::splitBy(const Solid& tool, std::span<const std::uint32_t> faceIds, const std::string& cutName) const {
  return guarded("split", [&] {
    std::vector<SolidPiece> made;
    for (SplitShape& piece : splitOrRefuse(impl_->shape, impl_->faceNames, SplitAccess::toolFaces(tool, faceIds), [&] { return SplitAccess::extendedFace(tool, faceIds); }, cutName)) {
      auto impl = std::make_unique<Impl>();
      impl->shape = std::move(piece.shape);
      impl->faceNames = std::move(piece.names);
      made.push_back({Solid(std::move(impl)).detached(), piece.ahead});
    }
    return made;
  });
}

std::vector<SolidPiece> Solid::sheetSplitBy(const Frame& plane) const {
  return guarded("split", [&] {
    if (!sheet()) {
      throw std::logic_error("sheetSplitBy takes a sheet");
    }
    Bnd_Box box;
    BRepBndLib::Add(impl_->shape, box);
    const gp_Pln pln = toPln(plane);
    double u = 0.0;
    double v = 0.0;
    ElSLib::Parameters(pln, box.CornerMin().XYZ().Added(box.CornerMax().XYZ()).Multiplied(0.5), u, v);
    const double reach = std::sqrt(box.SquareExtent()) + 1.0;
    BRepAlgoAPI_Splitter splitter;
    TopTools_ListOfShape arguments;
    arguments.Append(impl_->shape);
    TopTools_ListOfShape tools;
    tools.Append(BRepBuilderAPI_MakeFace(pln, u - reach, u + reach, v - reach, v + reach).Face());
    splitter.SetArguments(arguments);
    splitter.SetTools(tools);
    splitter.Build();
    if (!splitter.IsDone() || splitter.Shape().IsNull()) {
      throw std::runtime_error("the sheet could not be cut by the plane");
    }
    TopTools_IndexedMapOfShape faces;
    TopExp::MapShapes(splitter.Shape(), TopAbs_FACE, faces);
    std::vector<int> side(static_cast<std::size_t>(faces.Extent()) + 1);
    std::vector<int> root(side.size());
    std::iota(root.begin(), root.end(), 0);
    const std::function<int(int)> find = [&](int k) { return root[k] == k ? k : root[k] = find(root[k]); };
    for (int k = 1; k <= faces.Extent(); ++k) {
      GProp_GProps props;
      BRepGProp::SurfaceProperties(faces(k), props);
      const double along = gp_Vec(toPnt(plane.origin), props.CentreOfMass()).Dot(toVec(plane.normal));
      if (std::abs(along) < 1e-7) {
        throw std::runtime_error("a face of the sheet lies across the plane: the side it falls on cannot be told");
      }
      side[k] = along > 0.0 ? 1 : -1;
    }
    TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
    TopExp::MapShapesAndAncestors(splitter.Shape(), TopAbs_EDGE, TopAbs_FACE, edgeFaces);
    for (int e = 1; e <= edgeFaces.Extent(); ++e) {
      int first = 0;
      for (const TopoDS_Shape& face : edgeFaces(e)) {
        const int k = faces.FindIndex(face);
        if (first == 0) {
          first = k;
        } else if (side[k] == side[first]) {
          root[find(k)] = find(first);
        }
      }
    }
    std::map<int, std::vector<int>> groups;
    for (int k = 1; k <= faces.Extent(); ++k) {
      groups[find(k)].push_back(k);
    }
    if (groups.size() < 2) {
      throw std::runtime_error("the plane does not cut the sheet: it must divide it into pieces");
    }
    std::vector<SolidPiece> made;
    for (const auto& [group, members] : groups) {
      BRep_Builder builder;
      TopoDS_Shell shell;
      builder.MakeShell(shell);
      for (const int k : members) {
        builder.Add(shell, faces(k));
      }
      shell.Closed(BRep_Tool::IsClosed(shell));
      if (!BRepCheck_Analyzer(shell).IsValid()) {
        throw std::runtime_error("cutting the sheet by the plane produced an invalid piece");
      }
      FaceNaming naming;
      inheritNames(splitter, impl_->shape, impl_->faceNames, naming);
      naming.keepOnly(shell);
      auto impl = std::make_unique<Impl>();
      impl->shape = shell;
      impl->faceNames = naming.inOrder(shell, "split");
      made.push_back({Solid(std::move(impl)).detached(), side[group] > 0});
    }
    std::stable_partition(made.begin(), made.end(), [](const SolidPiece& piece) { return !piece.ahead; });
    return made;
  });
}

Solid Solid::trimmedBy(const Solid& tool, std::span<const std::uint32_t> faceIds, bool keepAhead, const std::string& cutName) const {
  return guarded("trim", [&] {
    std::vector<TopoDS_Shape> kept;
    NameByShape named;
    for (SplitShape& piece : splitOrRefuse(impl_->shape, impl_->faceNames, SplitAccess::toolFaces(tool, faceIds), [&] { return SplitAccess::extendedFace(tool, faceIds); }, cutName)) {
      if (piece.mixed) {
        throw std::runtime_error("a piece has cut faces on both sides of the tool: the tool must not cross the body more than once to trim it");
      }
      if (piece.ahead == keepAhead) {
        TopTools_IndexedMapOfShape own;
        TopExp::MapShapes(piece.shape, TopAbs_FACE, own);
        for (int id = 1; id <= own.Extent(); ++id) {
          named.Bind(own(id), piece.names[static_cast<std::size_t>(id) - 1]);
        }
        kept.push_back(piece.shape);
      }
    }
    if (kept.empty()) {
      throw std::runtime_error("nothing would remain of the body: it lies entirely on the side removed");
    }
    auto impl = std::make_unique<Impl>();
    impl->shape = compoundOf(kept);
    TopTools_IndexedMapOfShape faces;
    TopExp::MapShapes(impl->shape, TopAbs_FACE, faces);
    for (int id = 1; id <= faces.Extent(); ++id) {
      impl->faceNames.push_back(named.Find(faces(id)));
    }
    return Solid(std::move(impl)).detached();
  });
}

}  // namespace kernel
