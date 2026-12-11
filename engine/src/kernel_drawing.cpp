// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "kernel/drawing.hpp"

#include <algorithm>
#include <cmath>
#include <deque>
#include <iterator>
#include <limits>
#include <map>
#include <numbers>
#include <optional>
#include <stdexcept>
#include <tuple>

#include <BRepAdaptor_Curve.hxx>
#include <BRepAdaptor_Surface.hxx>
#include <BRepBndLib.hxx>
#include <BRepLib.hxx>
#include <Bnd_Box.hxx>
#include <Bnd_Box2d.hxx>
#include <GCPnts_QuasiUniformDeflection.hxx>
#include <HLRAlgo_EdgeIterator.hxx>
#include <HLRAlgo_Projector.hxx>
#include <HLRBRep.hxx>
#include <HLRBRep_Algo.hxx>
#include <HLRBRep_Data.hxx>
#include <HLRBRep_EdgeData.hxx>
#include <HLRBRep_ShapeBounds.hxx>
#include <HLRTopoBRep_Data.hxx>
#include <IntCurvesFace_ShapeIntersector.hxx>
#include <HLRTopoBRep_OutLiner.hxx>
#include <Precision.hxx>
#include <TopTools_DataMapOfShapeInteger.hxx>

#include "kernel_internal.hpp"
#include "stage_timing.hpp"

namespace kernel {

using namespace detail;

namespace {

using Point2 = std::array<double, 2>;

constexpr double degrees = 180.0 / std::numbers::pi;

// Where a shape of the data structure comes from: a solid and its id there.
struct Origin {
  std::size_t solid = 0;
  std::uint32_t id = 0;
};

class Sources {
 public:
  Sources(std::span<const TopoDS_Shape> shapes, const Handle(HLRBRep_Algo) & algo) : edges_(shapes.size()), faces_(shapes.size()) {
    for (std::size_t k = 0; k < shapes.size(); ++k) {
      TopExp::MapShapes(shapes[k], TopAbs_EDGE, edges_[k]);
      TopExp::MapShapes(shapes[k], TopAbs_FACE, faces_[k]);
      outliners_.push_back(algo->ShapeBounds(static_cast<int>(k) + 1).Shape());
      if (outliners_.back().IsNull()) {
        continue;
      }
      const HLRTopoBRep_Data& data = outliners_.back()->DataStructure();
      const TopTools_IndexedMapOfShape& faces = faces_[k];
      for (int face = 1; face <= faces.Extent(); ++face) {
        const TopoDS_Face& original = TopoDS::Face(faces(face));
        // A plane seen edge-on is given an outline along its boundary: its edges are drawn instead.
        if (BRepAdaptor_Surface(original).GetType() == GeomAbs_Plane) {
          continue;
        }
        // Outlines on the boundary of the face, and inside it.
        if (data.FaceHasOutL(original)) {
          for (const TopoDS_Shape& edge : data.FaceOutL(original)) {
            bind(silhouettes_, edge, {k, static_cast<std::uint32_t>(face)});
          }
        }
        if (data.FaceHasIntL(original)) {
          for (const TopoDS_Shape& edge : data.FaceIntL(original)) {
            bind(silhouettes_, edge, {k, static_cast<std::uint32_t>(face)});
          }
        }
      }
      for (int edge = 1; edge <= edges_[k].Extent(); ++edge) {
        const TopoDS_Edge& original = TopoDS::Edge(edges_[k](edge));
        if (data.EdgeHasSplE(original)) {
          for (const TopoDS_Shape& piece : data.EdgeSplE(original)) {
            bind(pieces_, piece, {k, static_cast<std::uint32_t>(edge)});
          }
        }
      }
    }
  }

  const TopoDS_Shape& face(const Origin& origin) const { return faces_[origin.solid](static_cast<int>(origin.id)); }

  // The face a silhouette bounds.
  std::optional<Origin> silhouette(const TopoDS_Shape& shape) const { return found(silhouettes_, shape); }

  // Faces that have a silhouette are rebuilt with it, and so are their edges,
  // and edges are cut where a silhouette meets them: what is rebuilt or cut
  // leads back to the solid through the data of the outliner.
  std::optional<Origin> edge(const TopoDS_Shape& shape) const {
    for (std::size_t k = 0; k < edges_.size(); ++k) {
      if (const int index = edges_[k].FindIndex(shape); index > 0) {
        return Origin{k, static_cast<std::uint32_t>(index)};
      }
    }
    for (std::size_t k = 0; k < edges_.size(); ++k) {
      if (outliners_[k].IsNull()) {
        continue;
      }
      const TopoDS_Shape old = outliners_[k]->DataStructure().NewSOldS(shape);
      if (const int index = old.IsNull() ? 0 : edges_[k].FindIndex(old); index > 0) {
        return Origin{k, static_cast<std::uint32_t>(index)};
      }
      if (!old.IsNull()) {
        if (auto piece = found(pieces_, old)) {
          return piece;
        }
      }
    }
    return found(pieces_, shape);
  }

 private:
  using Bound = std::pair<TopTools_DataMapOfShapeInteger, std::vector<Origin>>;

  static void bind(Bound& bound, const TopoDS_Shape& shape, Origin origin) {
    if (!bound.first.IsBound(shape)) {
      bound.first.Bind(shape, static_cast<int>(bound.second.size()));
      bound.second.push_back(origin);
    }
  }

  static std::optional<Origin> found(const Bound& bound, const TopoDS_Shape& shape) {
    const int* index = bound.first.Seek(shape);
    return index != nullptr ? std::optional(bound.second[static_cast<std::size_t>(*index)]) : std::nullopt;
  }

  std::vector<TopTools_IndexedMapOfShape> edges_;
  std::vector<TopTools_IndexedMapOfShape> faces_;
  std::vector<Handle(HLRTopoBRep_OutLiner)> outliners_;
  Bound silhouettes_;
  Bound pieces_;
};

Point2 flat(const gp_Pnt& point) { return {point.X(), point.Y()}; }

double normalizedAngle(double radians) {
  const double turn = 2.0 * std::numbers::pi;
  double angle = std::fmod(radians, turn);
  if (angle < 0.0) {
    angle += turn;
  }
  return angle;
}

// What is drawn of a curve: the curve itself, and points along it close
// enough to tell whether another curve runs on it.
struct Drawn {
  ProjectedCurve curve;
  std::vector<Point2> dense;
  Point2 low{};
  Point2 high{};
};

constexpr double denseTolerance = coincidenceTolerance / 10.0;

std::vector<Point2> pointsAlong(const BRepAdaptor_Curve& adaptor, double tolerance) {
  std::vector<Point2> points;
  if (adaptor.GetType() == GeomAbs_Line) {
    points = {flat(adaptor.Value(adaptor.FirstParameter())), flat(adaptor.Value(adaptor.LastParameter()))};
    return points;
  }
  GCPnts_QuasiUniformDeflection sampler(adaptor, tolerance);
  if (!sampler.IsDone() || sampler.NbPoints() < 2) {
    throw std::runtime_error("a projected curve could not be followed");
  }
  for (int k = 1; k <= sampler.NbPoints(); ++k) {
    points.push_back(flat(sampler.Value(k)));
  }
  return points;
}

// The segment points lie on, when they all lie on one: a curve in a plane
// along the view, such as an arc of more than half a turn, may run back on itself.
std::optional<std::array<Point2, 2>> straight(const std::vector<Point2>& points) {
  const Point2& a = points.front();
  const auto distance = [&](const Point2& p) { return std::hypot(p[0] - a[0], p[1] - a[1]); };
  const Point2& b = *std::max_element(points.begin(), points.end(), [&](const Point2& p, const Point2& q) { return distance(p) < distance(q); });
  const double chord = distance(b);
  if (chord < coincidenceTolerance) {
    return std::nullopt;
  }
  const double dx = (b[0] - a[0]) / chord;
  const double dy = (b[1] - a[1]) / chord;
  double low = 0.0;
  double high = 0.0;
  for (const Point2& p : points) {
    if (std::abs((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) > coincidenceTolerance / 10.0) {
      return std::nullopt;
    }
    const double along = (p[0] - a[0]) * dx + (p[1] - a[1]) * dy;
    low = std::min(low, along);
    high = std::max(high, along);
  }
  return std::array<Point2, 2>{Point2{a[0] + low * dx, a[1] + low * dy}, Point2{a[0] + high * dx, a[1] + high * dy}};
}

// The piece of an edge of the data structure between two of its parameters,
// as a typed curve; empty when it projects to a point.
std::optional<Drawn> drawnPiece(const HLRBRep_Curve& geometry, double from, double to) {
  if (std::abs(to - from) < Precision::PConfusion()) {
    return std::nullopt;
  }
  TopoDS_Edge edge = HLRBRep::MakeEdge(geometry, from, to);
  if (edge.IsNull()) {
    return std::nullopt;
  }
  BRepLib::BuildCurve3d(edge);
  const BRepAdaptor_Curve adaptor(edge);
  Drawn drawn;
  ProjectedCurve& curve = drawn.curve;
  curve.length = lengthOf(adaptor);
  if (curve.length < coincidenceTolerance) {
    return std::nullopt;
  }
  const double first = adaptor.FirstParameter();
  const double last = adaptor.LastParameter();
  curve.start = flat(adaptor.Value(first));
  curve.end = flat(adaptor.Value(last));
  // Each conic is put counterclockwise: one whose axis points away from the eye is run backwards.
  const auto arc = [&](const gp_Ax2& position, double startParameter, double endParameter) {
    const bool clockwise = position.Direction().Z() < 0.0;
    const double sweep = endParameter - startParameter;
    const double startAngle = normalizedAngle(clockwise ? -endParameter : startParameter);
    if (clockwise) {
      std::swap(curve.start, curve.end);
    }
    curve.center = flat(position.Location());
    curve.startAngle = startAngle * degrees;
    curve.endAngle = (startAngle + sweep) * degrees;
  };
  switch (adaptor.GetType()) {
    case GeomAbs_Line:
      curve.type = ProjectedCurve::Type::Line;
      break;
    case GeomAbs_Circle: {
      const gp_Circ circle = adaptor.Circle();
      curve.type = ProjectedCurve::Type::Circle;
      curve.radius = circle.Radius();
      const gp_Dir x = circle.XAxis().Direction();
      const double offset = std::atan2(x.Y(), x.X()) * (circle.Axis().Direction().Z() < 0.0 ? -1.0 : 1.0);
      arc(circle.Position(), first + offset, last + offset);
      break;
    }
    case GeomAbs_Ellipse: {
      const gp_Elips ellipse = adaptor.Ellipse();
      const double ratio = ellipse.MinorRadius() / ellipse.MajorRadius();
      if (std::sqrt(std::max(0.0, 1.0 - ratio * ratio)) < sightTolerance) {
        curve.type = ProjectedCurve::Type::Circle;
        curve.radius = ellipse.MajorRadius();
        const gp_Dir x = ellipse.XAxis().Direction();
        const double offset = std::atan2(x.Y(), x.X()) * (ellipse.Axis().Direction().Z() < 0.0 ? -1.0 : 1.0);
        arc(ellipse.Position(), first + offset, last + offset);
        break;
      }
      curve.type = ProjectedCurve::Type::Ellipse;
      curve.radius = ellipse.MajorRadius();
      curve.minorRadius = ellipse.MinorRadius();
      const gp_Dir major = ellipse.XAxis().Direction();
      curve.rotation = std::atan2(major.Y(), major.X()) * degrees;
      arc(ellipse.Position(), first, last);
      // The major axis may point either way: pieces of one ellipse are told by the same axis.
      if (curve.rotation <= -90.0 + 1e-9 || curve.rotation > 90.0 + 1e-9) {
        curve.rotation += curve.rotation > 0.0 ? -180.0 : 180.0;
        curve.startAngle = normalizedAngle((curve.startAngle + 180.0) / degrees) * degrees;
        curve.endAngle = curve.startAngle + (last - first) * degrees;
      }
      break;
    }
    default:
      curve.points = pointsAlong(adaptor, polylineTolerance);
      curve.points.front() = curve.start;
      curve.points.back() = curve.end;
      // A curve seen edge-on, as a circle in a plane along the view, projects onto a segment.
      if (const auto segment = straight(pointsAlong(adaptor, denseTolerance))) {
        curve.type = ProjectedCurve::Type::Line;
        curve.points.clear();
        curve.start = (*segment)[0];
        curve.end = (*segment)[1];
        curve.length = std::hypot(curve.end[0] - curve.start[0], curve.end[1] - curve.start[1]);
      } else {
        curve.type = ProjectedCurve::Type::Polyline;
      }
      break;
  }
  drawn.dense = pointsAlong(adaptor, denseTolerance);
  Bnd_Box box;
  BRepBndLib::AddOptimal(edge, box, false, false);
  double zLow = 0.0;
  double zHigh = 0.0;
  box.Get(drawn.low[0], drawn.low[1], zLow, drawn.high[0], drawn.high[1], zHigh);
  return drawn;
}

// Whether a segment is covered, along its whole length, by the segments of
// the curves given that run on it.
bool segmentCovered(const Point2& from, const Point2& to, const std::vector<const Drawn*>& near) {
  const double length = std::hypot(to[0] - from[0], to[1] - from[1]);
  if (length <= 0.0) {
    return true;
  }
  const double ux = (to[0] - from[0]) / length;
  const double uy = (to[1] - from[1]) / length;
  std::vector<std::pair<double, double>> runs;
  for (const Drawn* other : near) {
    for (std::size_t k = 0; k + 1 < other->dense.size(); ++k) {
      const Point2& a = other->dense[k];
      const Point2& b = other->dense[k + 1];
      const double offsetA = (a[0] - from[0]) * uy - (a[1] - from[1]) * ux;
      const double offsetB = (b[0] - from[0]) * uy - (b[1] - from[1]) * ux;
      if (std::abs(offsetA) > coincidenceTolerance || std::abs(offsetB) > coincidenceTolerance) {
        continue;
      }
      const double alongA = (a[0] - from[0]) * ux + (a[1] - from[1]) * uy;
      const double alongB = (b[0] - from[0]) * ux + (b[1] - from[1]) * uy;
      const double low = std::max(std::min(alongA, alongB), 0.0);
      const double high = std::min(std::max(alongA, alongB), length);
      if (low < high) {
        runs.emplace_back(low, high);
      }
    }
  }
  std::sort(runs.begin(), runs.end());
  double reached = 0.0;
  for (const auto& [low, high] : runs) {
    if (low > reached + coincidenceTolerance) {
      return false;
    }
    reached = std::max(reached, high);
  }
  return reached >= length - coincidenceTolerance;
}

// Whether a curve runs, all along, on curves kept: on a curve made of
// segments within a tenth of the tolerance, each segment is checked against
// the segments of the others that lie along it, so that any gap wider than the
// tolerance in what covers it is found.
bool covered(const Drawn& candidate, const std::vector<const Drawn*>& kept) {
  std::vector<const Drawn*> near;
  for (const Drawn* other : kept) {
    if (other->low[0] <= candidate.high[0] + coincidenceTolerance && candidate.low[0] <= other->high[0] + coincidenceTolerance &&
        other->low[1] <= candidate.high[1] + coincidenceTolerance && candidate.low[1] <= other->high[1] + coincidenceTolerance) {
      near.push_back(other);
    }
  }
  if (near.empty()) {
    return false;
  }
  const auto& dense = candidate.dense;
  for (std::size_t k = 0; k + 1 < dense.size(); ++k) {
    if (!segmentCovered(dense[k], dense[k + 1], near)) {
      return false;
    }
  }
  return true;
}

// The status of an edge is cut wherever another edge or a silhouette passes
// in front of or behind it, even when its visibility does not change there.
std::vector<std::pair<double, double>> joined(std::vector<std::pair<double, double>> intervals) {
  std::sort(intervals.begin(), intervals.end());
  std::vector<std::pair<double, double>> result;
  for (const auto& interval : intervals) {
    if (!result.empty() && std::abs(interval.first - result.back().second) <= Precision::PConfusion()) {
      result.back().second = interval.second;
    } else {
      result.push_back(interval);
    }
  }
  return result;
}

bool near(const Point2& a, const Point2& b) { return std::hypot(a[0] - b[0], a[1] - b[1]) <= coincidenceTolerance; }

// One curve made of two pieces of the same source, the second following the
// first; empty when they are not pieces of one line, conic or polyline.
std::optional<Drawn> followed(const Drawn& first, const Drawn& second) {
  const ProjectedCurve& a = first.curve;
  const ProjectedCurve& b = second.curve;
  if (a.type != b.type || a.solid != b.solid || a.edge != b.edge || a.face != b.face || a.kind != b.kind || a.visible != b.visible ||
      !near(a.end, b.start)) {
    return std::nullopt;
  }
  Drawn joined = first;
  ProjectedCurve& curve = joined.curve;
  switch (a.type) {
    case ProjectedCurve::Type::Line: {
      const double cross = (a.end[0] - a.start[0]) * (b.end[1] - b.start[1]) - (a.end[1] - a.start[1]) * (b.end[0] - b.start[0]);
      const double dot = (a.end[0] - a.start[0]) * (b.end[0] - b.start[0]) + (a.end[1] - a.start[1]) * (b.end[1] - b.start[1]);
      if (std::abs(cross) > a.length * b.length * 1e-9 || dot <= 0.0) {
        return std::nullopt;
      }
      break;
    }
    case ProjectedCurve::Type::Circle:
    case ProjectedCurve::Type::Ellipse: {
      const double sweep = (a.endAngle - a.startAngle) + (b.endAngle - b.startAngle);
      if (!near(a.center, b.center) || std::abs(a.radius - b.radius) > coincidenceTolerance ||
          std::abs(a.minorRadius - b.minorRadius) > coincidenceTolerance || std::abs(std::remainder(a.rotation - b.rotation, 180.0)) > 1e-6 ||
          std::abs(std::remainder(a.endAngle - b.startAngle, 360.0)) > 1e-6 || sweep > 360.0 + 1e-6) {
        return std::nullopt;
      }
      curve.endAngle = curve.startAngle + std::min(sweep, 360.0);
      break;
    }
    case ProjectedCurve::Type::Polyline:
      curve.points.insert(curve.points.end(), b.points.begin() + 1, b.points.end());
      break;
  }
  curve.end = b.end;
  curve.length += b.length;
  joined.dense.insert(joined.dense.end(), second.dense.begin() + 1, second.dense.end());
  for (std::size_t axis = 0; axis < 2; ++axis) {
    joined.low[axis] = std::min(first.low[axis], second.low[axis]);
    joined.high[axis] = std::max(first.high[axis], second.high[axis]);
  }
  return joined;
}

// An edge is cut where silhouettes meet it, and so is its visibility, even
// where nothing changes: its pieces that follow one another are put together.
void joinPieces(std::vector<Drawn>& all) {
  std::map<std::tuple<std::size_t, std::uint32_t, std::uint32_t, int, bool>, std::vector<Drawn>> sources;
  for (Drawn& drawn : all) {
    const ProjectedCurve& c = drawn.curve;
    sources[{c.solid, c.edge, c.face, static_cast<int>(c.kind), c.visible}].push_back(std::move(drawn));
  }
  all.clear();
  for (auto& [source, pieces] : sources) {
    for (bool merged = true; merged;) {
      merged = false;
      for (std::size_t i = 0; i < pieces.size() && !merged; ++i) {
        for (std::size_t j = 0; j < pieces.size() && !merged; ++j) {
          if (i == j) {
            continue;
          }
          if (std::optional<Drawn> joined = followed(pieces[i], pieces[j])) {
            pieces[i] = std::move(*joined);
            pieces.erase(pieces.begin() + static_cast<std::ptrdiff_t>(j));
            merged = true;
          }
        }
      }
    }
    std::move(pieces.begin(), pieces.end(), std::back_inserter(all));
  }
}

constexpr std::array<double, 3> rayPlaces{0.25, 0.5, 0.75};

int rank(const ProjectedCurve& curve) {
  const int kind = curve.kind == LineKind::Sharp ? 0 : curve.kind == LineKind::Silhouette ? 1 : 2;
  return (curve.visible ? 0 : 3) + kind;
}

gp_Dir unit(const std::array<double, 3>& vector, const char* what) {
  const gp_Vec raw(vector[0], vector[1], vector[2]);
  if (raw.Magnitude() < 1e-12) {
    throw std::invalid_argument(std::string("the ") + what + " of a view is not a direction");
  }
  return {raw};
}

}  // namespace

Projection project(std::span<const Solid* const> solids, const ViewAxes& axes, const ProjectionOptions& options) {
  std::vector<TopoDS_Shape> shapes;
  shapes.reserve(solids.size());
  for (const Solid* solid : solids) {
    shapes.push_back(solid->impl_->shape);
  }
  return projectShapes(shapes, axes, options);
}

Projection projectShapes(std::span<const TopoDS_Shape> shapes, const ViewAxes& axes, const ProjectionOptions& options,
                         const std::function<bool(std::size_t, std::uint32_t)>& skip) {
  return guarded("project", [&] {
    const gp_Dir right = unit(axes.right, "right");
    const gp_Dir up = unit(axes.up, "up");
    if (std::abs(right.Dot(up)) > 1e-9) {
      throw std::invalid_argument("the right and up directions of a view must be at right angles");
    }
    if (shapes.empty()) {
      return Projection{};
    }
    Handle(HLRBRep_Algo) algo = new HLRBRep_Algo();
    for (const TopoDS_Shape& shape : shapes) {
      algo->Add(shape);
    }
    // The main direction of the projector points to the eye.
    algo->Projector(HLRAlgo_Projector(gp_Ax2(gp::Origin(), right.Crossed(up), right)));
    {
      const timing::Stage update("hlr.update");
      algo->Update();
    }
    {
      const timing::Stage hide("hlr.hide");
      algo->Hide();
    }

    const Handle(HLRBRep_Data) data = algo->DataStructure();
    if (data.IsNull()) {
      return Projection{};
    }
    const Sources sources(shapes, algo);
    // The algorithm marks visible the profile of a blend round the rim of a
    // hole seen from the side, behind the material in front of the hole (16
    // arcs on the plate of the study): a silhouette is checked by rays from
    // points along it to the eye. The silhouette is an approximation that may
    // lie a little inside its face, so hits on its own face, and hits too near
    // to clear the neighbours of a blend, are not counted.
    const gp_Dir toEye = right.Crossed(up);
    // Built in place: the class allocator of OCCT behind `make_unique` misleads
    // the static analyzer into a use after free inside the class.
    std::deque<IntCurvesFace_ShapeIntersector> rays;
    double clearance = coincidenceTolerance;
    const auto behindMaterial = [&](const HLRBRep_Curve& geometry, double from, double to, const Origin& origin) {
      const timing::Stage cast("hlr.rays");
      if (rays.empty()) {
        Bnd_Box box;
        for (const TopoDS_Shape& shape : shapes) {
          rays.emplace_back().Load(shape, Precision::Confusion());
          BRepBndLib::Add(shape, box, false);
        }
        clearance = std::max(clearance, 0.01 * std::sqrt(box.SquareExtent()));
      }
      const TopoDS_Shape& own = sources.face(origin);
      return std::all_of(std::begin(rayPlaces), std::end(rayPlaces), [&](double place) {
        const gp_Lin line(geometry.Value3D(from + place * (to - from)), toEye);
        return std::any_of(rays.begin(), rays.end(), [&](auto& ray) {
          ray.Perform(line, clearance, Precision::Infinite());
          if (!ray.IsDone()) {
            return false;
          }
          for (int hit = 1; hit <= ray.NbPnt(); ++hit) {
            if (!ray.Face(hit).IsSame(own)) {
              return true;
            }
          }
          return false;
        });
      });
    };

    std::optional<timing::Stage> tracing("hlr.trace");
    Projection projection;
    std::vector<Drawn> all;
    Bnd_Box2d extent;
    bool any = false;
    for (int index = 1; index <= data->NbEdges(); ++index) {
      HLRBRep_EdgeData& edge = data->EDataArray().ChangeValue(index);
      // An edge seen end-on projects to a point.
      if (edge.Vertical()) {
        continue;
      }
      const TopoDS_Shape& shape = data->EdgeMap()(index);
      std::optional<Origin> origin = sources.silhouette(shape);
      const bool silhouette = origin.has_value();
      if (!silhouette) {
        // A seam is not drawn.
        if (edge.RgNLine()) {
          continue;
        }
        origin = sources.edge(shape);
      }
      if (!origin) {
        throw std::runtime_error("a projected edge could not be traced back to the model");
      }
      const LineKind kind = silhouette ? LineKind::Silhouette : edge.Rg1Line() ? LineKind::Smooth : LineKind::Sharp;
      const auto keep = [&](double from, double to, bool visible) {
        if (skip && !silhouette && skip(origin->solid, origin->id)) {
          return;
        }
        std::optional<Drawn> drawn = drawnPiece(edge.Geometry(), from, to);
        if (!drawn) {
          return;
        }
        any = true;
        extent.Update(drawn->low[0], drawn->low[1], drawn->high[0], drawn->high[1]);
        if (visible && silhouette && behindMaterial(edge.Geometry(), from, to, *origin)) {
          visible = false;
        }
        if ((!visible && !options.hidden) || (kind == LineKind::Smooth && !options.smooth)) {
          return;
        }
        drawn->curve.kind = kind;
        drawn->curve.visible = visible;
        drawn->curve.solid = origin->solid;
        (silhouette ? drawn->curve.face : drawn->curve.edge) = origin->id;
        all.push_back(std::move(*drawn));
      };
      double from = 0.0;
      double to = 0.0;
      Standard_ShortReal fromTolerance = 0.0F;
      Standard_ShortReal toTolerance = 0.0F;
      std::vector<std::pair<double, double>> visible;
      std::vector<std::pair<double, double>> hidden;
      HLRAlgo_EdgeIterator pieces;
      for (pieces.InitVisible(edge.Status()); pieces.MoreVisible(); pieces.NextVisible()) {
        pieces.Visible(from, fromTolerance, to, toTolerance);
        visible.emplace_back(from, to);
      }
      for (pieces.InitHidden(edge.Status()); pieces.MoreHidden(); pieces.NextHidden()) {
        pieces.Hidden(from, fromTolerance, to, toTolerance);
        hidden.emplace_back(from, to);
      }
      for (const auto& [low, high] : joined(std::move(visible))) {
        keep(low, high, true);
      }
      for (const auto& [low, high] : joined(std::move(hidden))) {
        keep(low, high, false);
      }
    }
    if (any) {
      extent.Get(projection.low[0], projection.low[1], projection.high[0], projection.high[1]);
    }

    tracing.reset();
    const timing::Stage overlaps("hlr.overlaps");
    joinPieces(all);
    std::vector<std::size_t> order(all.size());
    for (std::size_t k = 0; k < order.size(); ++k) {
      order[k] = k;
    }
    std::stable_sort(order.begin(), order.end(), [&](std::size_t a, std::size_t b) { return rank(all[a].curve) < rank(all[b].curve); });
    std::vector<const Drawn*> kept;
    for (const std::size_t k : order) {
      if (!covered(all[k], kept)) {
        kept.push_back(&all[k]);
        projection.curves.push_back(all[k].curve);
      }
    }
    return projection;
  });
}

}  // namespace kernel
