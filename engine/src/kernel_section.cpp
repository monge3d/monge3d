// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

#include <algorithm>
#include <cmath>
#include <memory>
#include <optional>
#include <set>
#include <string>
#include <stdexcept>

#include <BRepBuilderAPI_MakePolygon.hxx>
#include <BRepTools.hxx>
#include <BRepTools_WireExplorer.hxx>
#include <GCPnts_QuasiUniformDeflection.hxx>
#include <BRepClass3d_SolidClassifier.hxx>
#include <IntCurvesFace_ShapeIntersector.hxx>
#include <TopTools_DataMapOfShapeInteger.hxx>

#include "kernel_internal.hpp"

namespace kernel {

using namespace detail;

namespace {

gp_Dir direction(const std::array<double, 3>& v, const char* what) {
  const gp_Vec raw(v[0], v[1], v[2]);
  if (raw.Magnitude() < 1e-12) {
    throw std::invalid_argument(what);
  }
  return {raw};
}

// Each shape of `original` of the given type, mapped from what it became in the result of `cut`.
TopTools_DataMapOfShapeInteger lineage(const TopoDS_Shape& original, BRepAlgoAPI_Cut& cut, TopAbs_ShapeEnum type) {
  TopTools_IndexedMapOfShape shapes;
  TopExp::MapShapes(original, type, shapes);
  TopTools_DataMapOfShapeInteger from;
  for (int index = 1; index <= shapes.Extent(); ++index) {
    const TopTools_ListOfShape& modified = cut.Modified(shapes(index));
    for (const TopoDS_Shape& shape : modified) {
      from.Bind(shape, index);
    }
    if (modified.IsEmpty() && !cut.IsDeleted(shapes(index))) {
      from.Bind(shapes(index), index);
    }
  }
  return from;
}

std::vector<std::array<double, 2>> loopOf(const TopoDS_Wire& wire, const TopoDS_Face& face, const gp_Dir& right, const gp_Dir& up) {
  std::vector<std::array<double, 2>> loop;
  const auto add = [&](const gp_Pnt& p) {
    const std::array<double, 2> at{gp_Vec(p.XYZ()).Dot(right), gp_Vec(p.XYZ()).Dot(up)};
    if (loop.empty() || std::hypot(at[0] - loop.back()[0], at[1] - loop.back()[1]) > 1e-9) {
      loop.push_back(at);
    }
  };
  for (BRepTools_WireExplorer edges(wire, face); edges.More(); edges.Next()) {
    const BRepAdaptor_Curve adaptor(edges.Current());
    std::vector<gp_Pnt> points;
    if (adaptor.GetType() == GeomAbs_Line) {
      points = {adaptor.Value(adaptor.FirstParameter()), adaptor.Value(adaptor.LastParameter())};
    } else {
      GCPnts_QuasiUniformDeflection sampler(adaptor, polylineTolerance);
      if (!sampler.IsDone() || sampler.NbPoints() < 2) {
        throw std::runtime_error("the outline of a section face could not be followed");
      }
      for (int k = 1; k <= sampler.NbPoints(); ++k) {
        points.push_back(sampler.Value(k));
      }
    }
    if (edges.Orientation() == TopAbs_REVERSED) {
      std::reverse(points.begin(), points.end());
    }
    for (const gp_Pnt& p : points) {
      add(p);
    }
  }
  if (loop.size() > 1 && std::hypot(loop.front()[0] - loop.back()[0], loop.front()[1] - loop.back()[1]) <= 1e-9) {
    loop.pop_back();
  }
  return loop;
}

}  // namespace

struct CutAccess {
// The extent of the solids along `along`, a millimetre past them at each end.
static std::pair<double, double> spanAlong(std::span<const Solid* const> solids, const gp_Dir& along) {
  Bnd_Box box;
  for (const Solid* solid : solids) {
    BRepBndLib::Add(solid->impl_->shape, box, false);
  }
  double x0 = 0.0;
  double y0 = 0.0;
  double z0 = 0.0;
  double x1 = 0.0;
  double y1 = 0.0;
  double z1 = 0.0;
  box.Get(x0, y0, z0, x1, y1, z1);
  double low = 0.0;
  double high = 0.0;
  bool first = true;
  for (const double x : {x0, x1}) {
    for (const double y : {y0, y1}) {
      for (const double z : {z0, z1}) {
        const double t = gp_Vec(x, y, z).Dot(gp_Vec(along));
        low = first ? t : std::min(low, t);
        high = first ? t : std::max(high, t);
        first = false;
      }
    }
  }
  return {low - 1.0, high + 1.0};
}

// The polygon of `corners` laid in the plane across `along` at `start`, swept `length` along it.
static TopoDS_Shape prismOf(std::span<const std::array<double, 3>> corners, const gp_Dir& along, double start, double length) {
  BRepBuilderAPI_MakePolygon polygon;
  for (const auto& corner : corners) {
    gp_Vec p(corner[0], corner[1], corner[2]);
    p -= gp_Vec(along) * (p.Dot(gp_Vec(along)) - start);
    polygon.Add(gp_Pnt(p.XYZ()));
  }
  polygon.Close();
  if (!polygon.IsDone()) {
    throw std::invalid_argument("the prism of a cut could not be made from its corners");
  }
  BRepBuilderAPI_MakeFace base(polygon.Wire(), true);
  if (!base.IsDone()) {
    throw std::invalid_argument("the corners of the prism of a cut do not make a face");
  }
  return BRepPrimAPI_MakePrism(base.Face(), gp_Vec(along) * length).Shape();
}

// The solids with `tool` taken away, projected: see `projectSection`.
// `frontOnly`: only the faces of the cut that face the eye are hatched; all those of a section do.
static SectionProjection cutBy(std::span<const Solid* const> solids, const TopoDS_Shape& tool, const ViewAxes& axes, const ProjectionOptions& options,
                               bool frontOnly) {
  const std::array<std::pair<gp_Trsf, TopoDS_Shape>, 1> pieces{std::pair{gp_Trsf(), tool}};
  return cutBy(solids, pieces, axes, options, frontOnly, {});
}

// Each piece moves the solids, then cuts them by its tool; what all pieces leave is projected together.
// The solids indexed by `uncut` are not cut: each is kept once, moved by the first piece.
static SectionProjection cutBy(std::span<const Solid* const> solids, std::span<const std::pair<gp_Trsf, TopoDS_Shape>> pieces, const ViewAxes& axes,
                               const ProjectionOptions& options, bool frontOnly, std::span<const std::size_t> uncut) {
  const gp_Dir right = direction(axes.right, "the right of a view is not a direction");
  const gp_Dir up = direction(axes.up, "the up of a view is not a direction");
  const gp_Dir toEye = right.Crossed(up);
  SectionProjection out;
  std::vector<TopoDS_Shape> kept;
  std::vector<std::set<std::uint32_t>> hidden;
  for (std::size_t rank = 0; rank < pieces.size(); ++rank) {
    const auto& [moved, tool] = pieces[rank];
    TopTools_IndexedMapOfShape toolFaces;
    TopExp::MapShapes(tool, TopAbs_FACE, toolFaces);
    for (std::size_t index = 0; index < solids.size(); ++index) {
      const Solid::Impl& original = *solids[index]->impl_;
      const TopoDS_Shape shape = moved.Form() == gp_Identity ? original.shape : original.shape.Moved(TopLoc_Location(moved));
      if (std::find(uncut.begin(), uncut.end(), index) != uncut.end()) {
        if (rank == 0) {
          auto impl = std::make_unique<Solid::Impl>();
          impl->shape = shape;
          impl->faceNames = original.faceNames;
          out.solids.push_back(Solid(std::move(impl)));
          out.from.push_back(index);
          out.piece.push_back(rank);
          kept.push_back(shape);
          hidden.emplace_back();
        }
        continue;
      }
      BRepAlgoAPI_Cut cut(shape, tool);
      if (!cut.IsDone()) {
        throw std::runtime_error("the cut of a section view failed");
      }
      const TopoDS_Shape& result = cut.Shape();
      if (!TopExp_Explorer(result, TopAbs_FACE).More()) {
        continue;
      }
      // A face of the result that is an image of a face of the solid keeps its name, even when it also
      // lies on the prism (a section line along a face): only the others are faces of the cut.
      const TopTools_DataMapOfShapeInteger fromSolid = lineage(shape, cut, TopAbs_FACE);
      TopTools_DataMapOfShapeInteger fromTool;
      for (int face = 1; face <= toolFaces.Extent(); ++face) {
        for (const TopoDS_Shape& made : cut.Modified(toolFaces(face))) {
          fromTool.Bind(made, face);
        }
      }
      TopTools_IndexedMapOfShape faces;
      TopExp::MapShapes(result, TopAbs_FACE, faces);
      std::vector<std::string> names;
      TopTools_MapOfShape ofCut;
      for (int face = 1; face <= faces.Extent(); ++face) {
        const TopoDS_Shape& one = faces(face);
        if (fromSolid.IsBound(one)) {
          names.push_back(original.faceNames.at(static_cast<std::size_t>(fromSolid.Find(one) - 1)));
          continue;
        }
        int rank = 0;
        for (int tooled = 1; tooled <= toolFaces.Extent() && rank == 0; ++tooled) {
          rank = one.IsSame(toolFaces(tooled)) ? tooled : 0;
        }
        rank = fromTool.IsBound(one) ? fromTool.Find(one) : rank;
        names.push_back(std::string(sectionFacePrefix) + std::to_string(rank));
        ofCut.Add(one);
      }
      std::set<std::uint32_t> unseen;
      TopTools_IndexedMapOfShape edges;
      TopExp::MapShapes(result, TopAbs_EDGE, edges);
      for (int face = 1; face <= faces.Extent(); ++face) {
        if (!ofCut.Contains(faces(face))) {
          continue;
        }
        const TopoDS_Face cutFace = TopoDS::Face(faces(face));
        const BRepAdaptor_Surface surface(cutFace);
        const double facing = surface.GetType() == GeomAbs_Plane ? std::abs(surface.Plane().Axis().Direction().Dot(toEye)) : 0.5;
        if (facing < 1e-9) {
          // A bend, seen edge-on: none of its edges is drawn.
          for (TopExp_Explorer bounding(cutFace, TopAbs_EDGE); bounding.More(); bounding.Next()) {
            unseen.insert(static_cast<std::uint32_t>(edges.FindIndex(bounding.Current())));
          }
        }
        if (facing < 1.0 - 1e-9) {
          continue;
        }
        if (frontOnly) {
          // A reversed break-out leaves its face at the depth plane looking away from the eye, hidden.
          gp_Dir normal = surface.Plane().Axis().Direction();
          if (cutFace.Orientation() == TopAbs_REVERSED) {
            normal.Reverse();
          }
          if (normal.Dot(toEye) < 0.0) {
            continue;
          }
        }
        SectionRegion region;
        region.solid = index;
        const TopoDS_Wire outer = BRepTools::OuterWire(cutFace);
        region.loops.push_back(loopOf(outer, cutFace, right, up));
        for (TopExp_Explorer wires(cutFace, TopAbs_WIRE); wires.More(); wires.Next()) {
          if (!wires.Current().IsSame(outer)) {
            region.loops.push_back(loopOf(TopoDS::Wire(wires.Current()), cutFace, right, up));
          }
        }
        out.regions.push_back(std::move(region));
      }
      TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
      TopExp::MapShapesAndAncestors(result, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
      for (int edge = 1; edge <= edgeFaces.Extent(); ++edge) {
        const TopTools_ListOfShape& around = edgeFaces(edge);
        if (around.Extent() >= 2 && std::all_of(around.begin(), around.end(), [&](const TopoDS_Shape& face) { return ofCut.Contains(face); })) {
          unseen.insert(static_cast<std::uint32_t>(edges.FindIndex(edgeFaces.FindKey(edge))));
        }
      }
      auto impl = std::make_unique<Solid::Impl>();
      impl->shape = result;
      impl->faceNames = std::move(names);
      out.solids.push_back(Solid(std::move(impl)));
      out.from.push_back(index);
      out.piece.push_back(rank);
      kept.push_back(result);
      hidden.push_back(std::move(unseen));
    }
  }

  out.projection = projectShapes(kept, axes, options, [&](std::size_t solid, std::uint32_t edge) { return hidden.at(solid).contains(edge); });
  return out;
}

static const TopoDS_Shape& shapeOf(const Solid& solid) { return solid.impl_->shape; }

// The solids projected whole, as copies of themselves.
static SectionProjection whole(std::span<const Solid* const> solids, const ViewAxes& axes, const ProjectionOptions& options) {
  std::vector<TopoDS_Shape> shapes;
  SectionProjection out;
  for (std::size_t index = 0; index < solids.size(); ++index) {
    shapes.push_back(solids[index]->impl_->shape);
    out.solids.push_back(Solid(std::make_unique<Solid::Impl>(*solids[index]->impl_)));
    out.from.push_back(index);
  }
  out.projection = projectShapes(shapes, axes, options, [](std::size_t, std::uint32_t) { return false; });
  return out;
}
};

SectionProjection projectSection(std::span<const Solid* const> solids, std::span<const std::array<double, 3>> removed,
                                 const std::array<double, 3>& depth, const ViewAxes& axes, const ProjectionOptions& options) {
  return guarded("section", [&] {
    const gp_Dir along = direction(depth, "the depth of a section is not a direction");
    if (removed.size() < 3) {
      throw std::invalid_argument("the prism a section takes away has at least three corners");
    }
    if (solids.empty()) {
      return SectionProjection{};
    }
    const auto [low, high] = CutAccess::spanAlong(solids, along);
    return CutAccess::cutBy(solids, CutAccess::prismOf(removed, along, low, high - low), axes, options, false);
  });
}

SectionProjection projectSection(std::span<const Solid* const> solids, std::span<const SectionPiece> pieces, const std::array<double, 3>& depth,
                                 const ViewAxes& axes, const ProjectionOptions& options, std::span<const std::size_t> uncut) {
  return guarded("section", [&] {
    const gp_Dir along = direction(depth, "the depth of a section is not a direction");
    if (pieces.empty()) {
      throw std::invalid_argument("a section cuts at least one piece");
    }
    if (solids.empty()) {
      return SectionProjection{};
    }
    // The span along the depth does not change by a turn about an axis along it.
    const auto [low, high] = CutAccess::spanAlong(solids, along);
    std::vector<std::pair<gp_Trsf, TopoDS_Shape>> tools;
    for (const SectionPiece& piece : pieces) {
      if (piece.removed.size() < 3) {
        throw std::invalid_argument("the prism a section takes away has at least three corners");
      }
      gp_Trsf turn;
      if (std::abs(piece.angle) > 1e-12) {
        turn.SetRotation(gp_Ax1(gp_Pnt(piece.pivot[0], piece.pivot[1], piece.pivot[2]), along), piece.angle * std::numbers::pi / 180.0);
      }
      if (std::abs(piece.shift[0]) + std::abs(piece.shift[1]) + std::abs(piece.shift[2]) > 1e-12) {
        gp_Trsf move;
        move.SetTranslation(gp_Vec(piece.shift[0], piece.shift[1], piece.shift[2]));
        turn.PreMultiply(move);
      }
      tools.emplace_back(turn, CutAccess::prismOf(piece.removed, along, low, high - low));
    }
    return CutAccess::cutBy(solids, tools, axes, options, false, uncut);
  });
}

std::vector<bool> overMaterial(std::span<const Solid* const> solids, std::span<const std::array<double, 3>> points, const std::array<double, 3>& direction) {
  return guarded("material along a line", [&] {
    const gp_Dir along = kernel::direction(direction, "the direction of sight is not a direction");
    std::vector<bool> over(points.size(), false);
    for (const Solid* solid : solids) {
      IntCurvesFace_ShapeIntersector intersector;
      intersector.Load(CutAccess::shapeOf(*solid), 1e-7);
      for (std::size_t k = 0; k < points.size(); ++k) {
        if (over[k]) {
          continue;
        }
        intersector.Perform(gp_Lin(gp_Pnt(points[k][0], points[k][1], points[k][2]), along), -1e9, 1e9);
        over[k] = intersector.IsDone() && intersector.NbPnt() > 0;
      }
    }
    return over;
  });
}

std::vector<std::array<double, 2>> stretchesInside(const Solid& solid, const std::array<double, 3>& point, const std::array<double, 3>& direction) {
  return guarded("material along a line", [&] {
    const gp_Vec along(direction[0], direction[1], direction[2]);
    if (along.Magnitude() < 1e-12) {
      throw std::invalid_argument("the direction of a line is not a direction");
    }
    const TopoDS_Shape& shape = CutAccess::shapeOf(solid);
    const gp_Pnt origin(point[0], point[1], point[2]);
    const double scale = along.Magnitude();
    IntCurvesFace_ShapeIntersector intersector;
    intersector.Load(shape, 1e-7);
    intersector.Perform(gp_Lin(origin, gp_Dir(along)), -1e9, 1e9);
    std::vector<double> crossings;
    for (int k = 1; intersector.IsDone() && k <= intersector.NbPnt(); ++k) {
      crossings.push_back(intersector.WParameter(k) / scale);
    }
    std::sort(crossings.begin(), crossings.end());
    crossings.erase(std::unique(crossings.begin(), crossings.end(), [](double a, double b) { return b - a < 1e-7; }), crossings.end());
    std::vector<std::array<double, 2>> inside;
    BRepClass3d_SolidClassifier classifier(shape);
    for (std::size_t k = 0; k + 1 < crossings.size(); ++k) {
      classifier.Perform(origin.Translated(along * (0.5 * (crossings[k] + crossings[k + 1]))), 1e-7);
      if (classifier.State() != TopAbs_IN) {
        continue;
      }
      if (!inside.empty() && std::abs(inside.back()[1] - crossings[k]) < 1e-7) {
        inside.back()[1] = crossings[k + 1];
      } else {
        inside.push_back({crossings[k], crossings[k + 1]});
      }
    }
    return inside;
  });
}

SectionProjection projectBreakOut(std::span<const Solid* const> solids, std::span<const BreakOutPrism> prisms, const ViewAxes& axes,
                                  const ProjectionOptions& options) {
  return guarded("break-out section", [&] {
    if (prisms.empty()) {
      throw std::invalid_argument("a break-out section takes away at least one prism");
    }
    if (solids.empty()) {
      return SectionProjection{};
    }
    TopoDS_Shape tool;
    for (const BreakOutPrism& prism : prisms) {
      if (prism.boundary.size() < 3) {
        throw std::invalid_argument("the boundary of a break-out section has at least three corners");
      }
      const gp_Dir along = direction(prism.along, "the depth of a break-out section is not a direction");
      const double high = CutAccess::spanAlong(solids, along).second;
      if (high <= prism.from) {
        continue;
      }
      const TopoDS_Shape one = CutAccess::prismOf(prism.boundary, along, prism.from, high - prism.from);
      if (tool.IsNull()) {
        tool = one;
        continue;
      }
      BRepAlgoAPI_Fuse fused(tool, one);
      if (!fused.IsDone()) {
        throw std::runtime_error("the prisms of two break-out sections could not be joined");
      }
      tool = fused.Shape();
    }
    if (tool.IsNull()) {
      // Every depth lies past the bodies: nothing is taken away, and nothing is cut.
      return CutAccess::whole(solids, axes, options);
    }
    return CutAccess::cutBy(solids, tool, axes, options, true);
  });
}

}  // namespace kernel
