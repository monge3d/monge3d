// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "kernel_internal.hpp"

#include <BRepAdaptor_Curve.hxx>
#include <BRepAlgoAPI_Splitter.hxx>
#include <BRepBuilderAPI_MakeVertex.hxx>
#include <BRepBuilderAPI_Sewing.hxx>
#include <BRepCheck_Analyzer.hxx>
#include <BRepExtrema_DistShapeShape.hxx>
#include <BRepOffsetAPI_NormalProjection.hxx>
#include <Geom2d_Curve.hxx>
#include <GeomAPI_ProjectPointOnSurf.hxx>
#include <GeomAdaptor_Surface.hxx>
#include <Geom_Surface.hxx>
#include <TopExp.hxx>
#include <TopTools_IndexedDataMapOfShapeListOfShape.hxx>
#include <TopoDS_Shell.hxx>
#include <gp_Pnt2d.hxx>
#include <gp_Vec2d.hxx>

#include <algorithm>
#include <cmath>
#include <iterator>
#include <limits>
#include <numeric>

namespace kernel {

using namespace detail;

namespace {

// The edges a bridge shares with one region around it.
struct Border {
  std::size_t region = 0;
  std::vector<TopoDS_Edge> edges;
};

// The distance from a point to the border, negative on the side away from the
// bridge, whose face, taken forward, gives each edge its orientation.
double signedDistance(const Border& border, const TopoDS_Face& bridge, const gp_Pnt& at) {
  double best = std::numeric_limits<double>::infinity();
  double sign = 1.0;
  const Handle(Geom_Surface) surface = BRep_Tool::Surface(bridge);
  for (const TopoDS_Edge& edge : border.edges) {
    const BRepAdaptor_Curve curve(edge);
    const double first = curve.FirstParameter();
    const double last = curve.LastParameter();
    const bool closed = BRep_Tool::IsClosed(edge);
    // A straight border goes on past an end that no other edge of it meets, so
    // that the law stays smooth over the margin the bridge is sampled on.
    const auto alone = [&](const TopoDS_Vertex& end) {
      return std::none_of(border.edges.begin(), border.edges.end(), [&](const TopoDS_Edge& other) {
        TopoDS_Vertex a;
        TopoDS_Vertex b;
        TopExp::Vertices(other, a, b);
        return !other.IsSame(edge) && (a.IsSame(end) || b.IsSame(end));
      });
    };
    TopoDS_Vertex head;
    TopoDS_Vertex tail;
    TopExp::Vertices(edge, head, tail);
    const bool straight = curve.GetType() == GeomAbs_Line;
    constexpr double endless = std::numeric_limits<double>::infinity();
    const double low = straight && alone(head) ? -endless : first;
    const double high = straight && alone(tail) ? endless : last;
    constexpr int coarse = 32;
    double t = first;
    double nearest = std::numeric_limits<double>::infinity();
    for (int k = 0; k <= coarse; ++k) {
      const double candidate = first + (last - first) * k / coarse;
      const double d = curve.Value(candidate).Distance(at);
      if (d < nearest) {
        nearest = d;
        t = candidate;
      }
    }
    for (int k = 0; k < 12; ++k) {
      gp_Pnt point;
      gp_Vec d1;
      gp_Vec d2;
      curve.D2(t, point, d1, d2);
      const gp_Vec gap(at, point);
      const double bend = d1.SquareMagnitude() + gap.Dot(d2);
      if (!(bend > 0.0)) {
        break;
      }
      t -= gap.Dot(d1) / bend;
      // A closed edge goes on past its ends: clamped there, a point beside its
      // seam would measure to the end rather than to its nearest point.
      t = closed ? first + std::fmod(std::fmod(t - first, last - first) + (last - first), last - first) : std::clamp(t, low, high);
    }
    const gp_Pnt foot = curve.Value(t);
    const double d = foot.Distance(at);
    if (d >= best) {
      continue;
    }
    best = d;
    double from = 0.0;
    double to = 0.0;
    const Handle(Geom2d_Curve) drawn = BRep_Tool::CurveOnSurface(edge, bridge, from, to);
    if (drawn.IsNull()) {
      throw std::runtime_error("a border of a bridge region has no curve on the face");
    }
    gp_Pnt2d uv;
    gp_Vec2d duv;
    drawn->D1(std::clamp(t, first, last), uv, duv);
    gp_Pnt point;
    gp_Vec du;
    gp_Vec dv;
    surface->D1(uv.X(), uv.Y(), point, du, dv);
    gp_Vec tangent = du * duv.X() + dv * duv.Y();
    if (edge.Orientation() == TopAbs_REVERSED) {
      tangent.Reverse();
    }
    // A forward face lies to the left of its edges, looking down its normal.
    const gp_Vec inward = (du ^ dv) ^ tangent;
    sign = gp_Vec(foot, at).Dot(inward) < 0.0 ? -1.0 : 1.0;
  }
  return sign * best;
}

double pointDistance(const TopoDS_Shape& shape, const gp_Pnt& at) {
  BRepExtrema_DistShapeShape distance(shape, BRepBuilderAPI_MakeVertex(at).Vertex());
  if (!distance.IsDone()) {
    throw std::runtime_error("the distance to a region could not be measured");
  }
  return distance.Value();
}

}  // namespace

Solid Solid::variableOffsetFace(const VariableOffsetFace& offset, const std::string& prefix) const {
  if (offset.boundaries.empty()) {
    throw std::invalid_argument("select the curves that bound the regions of the face");
  }
  return guarded("variableOffsetFace", [&] {
    const TopoDS_Face face = faceById(impl_->shape, offset.face);
    const std::string& name = impl_->faceNames[static_cast<std::size_t>(offset.face) - 1];
    // The bridges measure their distances to the boundaries: a curve already
    // on the face cuts it as it is, a circle staying a circle, and the others
    // are projected to 1e-7 mm, the default 0.0001 mm of the approximation
    // bending a tangent bridge visibly at its borders.
    const Handle(Geom_Surface) surface = BRep_Tool::Surface(face);
    const auto onFace = [&](const TopoDS_Edge& edge) {
      const BRepAdaptor_Curve curve(edge);
      for (int k = 0; k <= 8; ++k) {
        GeomAPI_ProjectPointOnSurf foot(curve.Value(curve.FirstParameter() + (curve.LastParameter() - curve.FirstParameter()) * k / 8.0), surface);
        if (foot.NbPoints() == 0 || foot.LowerDistance() > Precision::Confusion()) {
          return false;
        }
      }
      return true;
    };
    TopTools_ListOfShape tools;
    BRepOffsetAPI_NormalProjection projection(face);
    projection.SetParams(1e-7, 1e-7, GeomAbs_C2, 14, 64);
    bool projected = false;
    for (const Curve* curve : offset.boundaries) {
      for (const TopoDS_Edge& edge : curve->impl().edges) {
        if (onFace(edge)) {
          tools.Append(edge);
        } else {
          projection.Add(edge);
          projected = true;
        }
      }
    }
    if (projected) {
      projection.Build();
      if (!projection.IsDone() || countSubshapes(projection.Projection(), TopAbs_EDGE) == 0) {
        throw std::runtime_error("the region boundaries do not project onto the face along its normals");
      }
      tools.Append(projection.Projection());
    }
    BRepAlgoAPI_Splitter splitter;
    TopTools_ListOfShape arguments;
    arguments.Append(face);
    splitter.SetArguments(arguments);
    splitter.SetTools(tools);
    splitter.Build();
    if (!splitter.IsDone() || splitter.Shape().IsNull()) {
      throw std::runtime_error("the region boundaries could not cut the face");
    }
    const TopoDS_Shape split = splitter.Shape();
    std::vector<TopoDS_Face> pieces;
    for (TopExp_Explorer piece(split, TopAbs_FACE); piece.More(); piece.Next()) {
      pieces.push_back(TopoDS::Face(piece.Current()));
    }
    if (pieces.size() < 2) {
      throw std::runtime_error("the boundaries do not cut the face in regions: a boundary must run from edge to edge of the face, or close on itself");
    }
    const std::size_t count = pieces.size();
    std::vector<double> distance(count, offset.offset);
    std::vector<bool> bridge(count, false);
    std::vector<int> designated(count, -1);
    for (std::size_t k = 0; k < offset.regions.size(); ++k) {
      const OffsetFaceRegion& region = offset.regions[k];
      std::vector<double> gaps;
      gaps.reserve(count);
      for (const TopoDS_Face& piece : pieces) {
        gaps.push_back(pointDistance(piece, toPnt(region.point)));
      }
      std::vector<std::size_t> order(count);
      std::iota(order.begin(), order.end(), 0);
      std::sort(order.begin(), order.end(), [&](std::size_t a, std::size_t b) { return gaps[a] < gaps[b]; });
      if (gaps[order[1]] - gaps[order[0]] < 1e-6) {
        throw std::invalid_argument("the point of region " + std::to_string(k + 1) + " is as near to two regions of the face: pick it inside one");
      }
      const std::size_t at = order[0];
      if (designated[at] >= 0) {
        throw std::invalid_argument("regions " + std::to_string(designated[at] + 1) + " and " + std::to_string(k + 1) + " designate the same region of the face");
      }
      designated[at] = static_cast<int>(k);
      bridge[at] = region.bridge;
      distance[at] = region.bridge ? 0.0 : region.offset;
    }
    // Only a region designated is a bridge.
    const auto nameOf = [&](std::size_t i) { return std::to_string(designated[i] + 1); };

    TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
    TopExp::MapShapesAndUniqueAncestors(split, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
    const auto indexOf = [&](const TopoDS_Shape& piece) {
      return static_cast<std::size_t>(std::find_if(pieces.begin(), pieces.end(), [&](const TopoDS_Face& known) { return known.IsSame(piece); }) - pieces.begin());
    };
    std::vector<std::vector<Border>> borders(count);
    std::vector<TopoDS_Face> forwards(count);
    for (std::size_t i = 0; i < count; ++i) {
      forwards[i] = TopoDS::Face(pieces[i].Oriented(TopAbs_FORWARD));
      if (!bridge[i]) {
        continue;
      }
      for (TopExp_Explorer explorer(forwards[i], TopAbs_EDGE); explorer.More(); explorer.Next()) {
        const TopoDS_Edge& edge = TopoDS::Edge(explorer.Current());
        if (BRep_Tool::Degenerated(edge) || !edgeFaces.Contains(edge)) {
          continue;
        }
        for (const TopoDS_Shape& other : edgeFaces.FindFromKey(edge)) {
          const std::size_t j = indexOf(other);
          if (j == i || j == count) {
            continue;
          }
          if (bridge[j]) {
            throw std::invalid_argument("the bridge of region " + nameOf(i) + " touches the bridge of region " + nameOf(j) + ": a bridge lies between regions that are offset");
          }
          auto border = std::find_if(borders[i].begin(), borders[i].end(), [&](const Border& known) { return known.region == j; });
          if (border == borders[i].end()) {
            borders[i].push_back({j, {}});
            border = std::prev(borders[i].end());
          }
          border->edges.push_back(edge);
        }
      }
      if (borders[i].size() < 2) {
        if (borders[i].empty()) {
          throw std::invalid_argument("the bridge of region " + nameOf(i) + " touches no region: a bridge joins the regions around it");
        }
        throw std::invalid_argument("the bridge of region " + nameOf(i) + " touches only one region: a bridge joins the regions around it");
      }
    }
    if (std::none_of(distance.begin(), distance.end(), [](double d) { return std::abs(d) > 1e-9; })) {
      throw std::invalid_argument("every region stays on the face: give one an offset");
    }
    // Inverse distances, squared for a tangent bridge so that the offset leaves
    // each border level with its region. The bridge's surface is sampled over
    // its parameter box widened by an eighth, as cubic interpolation is least
    // accurate near the grid's edge: beyond a border the law goes on smoothly, by
    // signed distances, since a crease there, as the region's own constant
    // offset would make, bends the interpolated surface inside the face too.
    const auto bridged = [&](std::size_t i, const gp_Pnt& at) {
      const auto& around = borders[i];
      std::vector<double> delta;
      for (const Border& border : around) {
        delta.push_back(signedDistance(border, forwards[i], at));
      }
      const auto on = std::find_if(delta.begin(), delta.end(), [](double d) { return std::abs(d) <= 1e-12; });
      if (on != delta.end()) {
        return distance[around[static_cast<std::size_t>(on - delta.begin())].region];
      }
      const auto weighted = [&](bool magnitude) {
        double sum = 0.0;
        double total = 0.0;
        for (std::size_t k = 0; k < around.size(); ++k) {
          double weight = 1.0;
          for (std::size_t j = 0; j < around.size(); ++j) {
            if (j != k) {
              const double d = magnitude ? std::abs(delta[j]) : delta[j];
              weight *= offset.tangent ? d * d : d;
            }
          }
          sum += weight;
          total += weight * distance[around[k].region];
        }
        return std::pair{sum, total};
      };
      auto mean = weighted(false);
      if (std::abs(mean.first) < 1e-9) {
        mean = weighted(true);
      }
      return mean.second / mean.first;
    };

    std::vector<TopoDS_Face> moved(count);
    for (std::size_t i = 0; i < count; ++i) {
      if (bridge[i]) {
        moved[i] = movedFace(pieces[i], [&](double, double, const gp_Pnt& at) { return bridged(i, at); }, 129, 0.125);
      } else if (std::abs(distance[i]) <= 1e-12) {
        moved[i] = pieces[i];
      } else {
        const bool plane = GeomAdaptor_Surface(BRep_Tool::Surface(pieces[i])).GetType() == GeomAbs_Plane;
        moved[i] = movedFace(pieces[i], [&](double, double, const gp_Pnt&) { return distance[i]; }, plane ? 9 : 33);
      }
    }

    TopTools_IndexedMapOfShape faces;
    TopExp::MapShapes(impl_->shape, TopAbs_FACE, faces);
    if (offset.original && faces.Extent() > 1) {
      for (int k = 1; k <= edgeFaces.Extent(); ++k) {
        const TopoDS_Edge& edge = TopoDS::Edge(edgeFaces.FindKey(k));
        const TopTools_ListOfShape& owners = edgeFaces(k);
        if (owners.Extent() != 1 || BRep_Tool::Degenerated(edge) || BRep_Tool::IsClosed(edge, TopoDS::Face(owners.First()))) {
          continue;
        }
        const std::size_t i = indexOf(owners.First());
        const BRepAdaptor_Curve curve(edge);
        for (int step = 0; step <= 4; ++step) {
          const gp_Pnt at = curve.Value(curve.FirstParameter() + (curve.LastParameter() - curve.FirstParameter()) * step / 4.0);
          if (std::abs(bridge[i] ? bridged(i, at) : distance[i]) > 1e-7) {
            throw std::invalid_argument("the offset moves the edges of the face, which the faces around it share: to offset the original body, the regions along its edges stay at 0");
          }
        }
      }
    }

    BRepBuilderAPI_Sewing sewing(1e-4);
    std::vector<std::pair<TopoDS_Shape, std::string>> sources;
    const std::string pieceName = offset.original ? name : prefix + ":" + name;
    if (offset.original) {
      for (int k = 1; k <= faces.Extent(); ++k) {
        if (k != static_cast<int>(offset.face)) {
          sewing.Add(faces(k));
          sources.emplace_back(faces(k), impl_->faceNames[static_cast<std::size_t>(k) - 1]);
        }
      }
    }
    for (const TopoDS_Face& piece : moved) {
      sewing.Add(piece);
      sources.emplace_back(piece, pieceName);
    }
    sewing.Perform();
    TopoDS_Shape sewn = sewing.SewedShape();
    if (sewn.ShapeType() == TopAbs_FACE) {
      BRep_Builder builder;
      TopoDS_Shell shell;
      builder.MakeShell(shell);
      builder.Add(shell, sewn);
      sewn = shell;
    }
    if (sewn.ShapeType() != TopAbs_SHELL) {
      throw std::runtime_error("the regions of the offset face could not be joined into one");
    }
    const TopoDS_Shape result = offset.original && !sheet() ? TopoDS_Shape(outwardSolid(sewn)) : sewn;
    const int expected = static_cast<int>(count) + (offset.original ? faces.Extent() - 1 : 0);
    if (countSubshapes(result, TopAbs_FACE) != expected || !BRepCheck_Analyzer(result).IsValid()) {
      throw std::runtime_error("the variable offset of the face is invalid");
    }
    auto impl = std::make_unique<Impl>();
    TopTools_IndexedMapOfShape made;
    TopExp::MapShapes(result, TopAbs_FACE, made);
    for (int k = 1; k <= made.Extent(); ++k) {
      const auto source = std::find_if(sources.begin(), sources.end(), [&](const auto& known) {
        return known.first.IsSame(made(k)) || (sewing.IsModified(known.first) && sewing.Modified(known.first).IsSame(made(k)));
      });
      impl->faceNames.push_back(source == sources.end() ? pieceName : source->second);
    }
    impl->shape = result;
    return Solid(std::move(impl));
  });
}

}  // namespace kernel
