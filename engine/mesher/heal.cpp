// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "heal.hpp"

#include <BRepBndLib.hxx>
#include <BRepBuilderAPI_Copy.hxx>
#include <BRepCheck_Analyzer.hxx>
#include <BRepCheck_Result.hxx>
#include <BRepGProp.hxx>
#include <BRepLib.hxx>
#include <BRepTools.hxx>
#include <BRepTools_History.hxx>
#include <BRep_Builder.hxx>
#include <BRep_Tool.hxx>
#include <Bnd_Box.hxx>
#include <Geom2d_Curve.hxx>
#include <GeomConvert.hxx>
#include <Geom_BSplineSurface.hxx>
#include <Geom_BezierSurface.hxx>
#include <Geom_RectangularTrimmedSurface.hxx>
#include <GProp_GProps.hxx>
#include <Message_ProgressIndicator.hxx>
#include <Message_ProgressRange.hxx>
#include <Precision.hxx>
#include <ShapeAnalysis_ShapeTolerance.hxx>
#include <ShapeBuild_ReShape.hxx>
#include <ShapeExtend_Status.hxx>
#include <ShapeFix_FixSmallFace.hxx>
#include <ShapeFix_Shape.hxx>
#include <ShapeFix_Wireframe.hxx>
#include <ShapeUpgrade_UnifySameDomain.hxx>
#include <Standard_Failure.hxx>
#include <TopExp.hxx>
#include <TopExp_Explorer.hxx>
#include <TopTools_IndexedDataMapOfShapeListOfShape.hxx>
#include <TopTools_IndexedMapOfShape.hxx>
#include <TopTools_ListOfShape.hxx>
#include <TopoDS.hxx>
#include <TopoDS_Edge.hxx>
#include <TopoDS_Face.hxx>
#include <TopoDS_Solid.hxx>
#include <TopoDS_Vertex.hxx>
#include <gp_Pnt.hxx>
#include <gp_Pnt2d.hxx>
#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <condition_variable>
#include <exception>
#include <functional>
#include <map>
#include <memory>
#include <mutex>
#include <thread>

namespace mesher {

namespace {

int countOf(const TopoDS_Shape& shape, TopAbs_ShapeEnum type) {
  TopTools_IndexedMapOfShape map;
  TopExp::MapShapes(shape, type, map);
  return map.Extent();
}

double volumeOf(const TopoDS_Shape& shape) {
  GProp_GProps props;
  BRepGProp::VolumeProperties(shape, props);
  return props.Mass();
}

int faultsOf(const TopoDS_Shape& shape) {
  const BRepCheck_Analyzer analyzer(shape);
  if (analyzer.IsValid()) {
    return 0;
  }
  int faults = 0;
  for (const TopAbs_ShapeEnum type : {TopAbs_VERTEX, TopAbs_EDGE, TopAbs_WIRE, TopAbs_FACE, TopAbs_SHELL, TopAbs_SOLID}) {
    TopTools_IndexedMapOfShape map;
    TopExp::MapShapes(shape, type, map);
    for (int i = 1; i <= map.Extent(); ++i) {
      const Handle(BRepCheck_Result)& result = analyzer.Result(map(i));
      if (result.IsNull()) {
        continue;
      }
      for (const BRepCheck_Status status : result->Status()) {
        faults += status != BRepCheck_NoError ? 1 : 0;
      }
      for (result->InitContextIterator(); result->MoreShapeInContext(); result->NextShapeInContext()) {
        for (const BRepCheck_Status status : result->StatusOnShape()) {
          faults += status != BRepCheck_NoError ? 1 : 0;
        }
      }
    }
  }
  return std::max(faults, 1);
}

struct Step {
  TopoDS_Shape shape;
  bool changed = false;
  // The image of a face of the shape before, null when the face was removed.
  std::function<TopoDS_Shape(const TopoDS_Shape&)> image;
};

std::function<TopoDS_Shape(const TopoDS_Shape&)> imagesOf(const Handle(ShapeBuild_ReShape)& context) {
  return [context](const TopoDS_Shape& face) { return context.IsNull() ? face : context->Value(face); };
}

// Held by the caller and by the steps, which run on past a time limit the caller stopped waiting at.
struct Shared {
  std::mutex mutex;
  std::condition_variable over;
  std::atomic<bool> stop{false};
  bool finished = false;
  Healed result;
  const char* step = "the first check";
  // A copy of the shape after the last step kept, which the steps never touch again; null while none.
  TopoDS_Shape last;
  std::vector<std::string> done;
};

class Breaker : public Message_ProgressIndicator {
 public:
  explicit Breaker(const Shared& shared) : shared_(shared) {}
  Standard_Boolean UserBreak() override { return shared_.stop.load(); }
  void Show(const Message_ProgressScope&, const Standard_Boolean) override {}

 private:
  const Shared& shared_;
};

// Steps left running are joined at exit, before the geometry library's own statics go: the mesher
// ends with `std::_Exit` and never waits for them.
struct Abandoned {
  std::mutex mutex;
  std::vector<std::thread> threads;
  Abandoned() = default;
  Abandoned(const Abandoned&) = delete;
  Abandoned& operator=(const Abandoned&) = delete;
  ~Abandoned() {
    for (std::thread& thread : threads) {
      thread.join();
    }
  }
};

void abandon(std::thread thread) {
  static Abandoned abandoned;
  const std::lock_guard lock(abandoned.mutex);
  abandoned.threads.push_back(std::move(thread));
}

std::string summary(const TopoDS_Shape& original, const TopoDS_Shape& shape, const std::vector<std::string>& done) {
  std::string what = std::to_string(countOf(original, TopAbs_FACE)) + " faces to " + std::to_string(countOf(shape, TopAbs_FACE)) + ", " +
                     std::to_string(countOf(original, TopAbs_EDGE)) + " edges to " + std::to_string(countOf(shape, TopAbs_EDGE)) + " (";
  for (std::size_t k = 0; k < done.size(); ++k) {
    what += (k == 0 ? "" : ", ") + done[k];
  }
  return what + ")";
}

Healed healSteps(const TopoDS_Shape& original, double tolerance, const std::vector<int>& keep, Shared& shared) {
  Healed out{.shape = original, .changed = false, .what = "unchanged"};
  try {
    TopTools_IndexedMapOfShape faces;
    TopExp::MapShapes(original, TopAbs_FACE, faces);
    std::vector<TopoDS_Shape> kept;
    for (const int k : keep) {
      if (k >= 1 && k <= faces.Extent()) {
        kept.push_back(faces(k));
      }
    }
    const int solids = countOf(original, TopAbs_SOLID);
    const double volume = volumeOf(original);
    const int faults = faultsOf(original);
    TopoDS_Shape shape = original;
    std::vector<std::string> done;
    std::vector<std::string> failed;
    const auto attempt = [&](const char* what, const std::function<Step(const TopoDS_Shape&)>& run) {
      if (shared.stop) {
        return;
      }
      {
        const std::lock_guard lock(shared.mutex);
        shared.step = what;
      }
      try {
        const Step step = run(shape);
        // A step broken off may leave a shape half made.
        if (shared.stop || !step.changed || step.shape.IsNull() || countOf(step.shape, TopAbs_SOLID) != solids) {
          return;
        }
        std::vector<TopoDS_Shape> images;
        for (const TopoDS_Shape& face : kept) {
          TopoDS_Shape image = step.image(face);
          if (image.IsNull()) {
            return;
          }
          images.push_back(image);
        }
        const double next = volumeOf(step.shape);
        if (std::abs(std::abs(next) - std::abs(volume)) > 1e-3 * std::abs(volume) || (next < 0 && volumeOf(shape) > 0) || faultsOf(step.shape) > faults) {
          return;
        }
        shape = step.shape;
        kept = std::move(images);
        done.emplace_back(what);
        TopoDS_Shape last = BRepBuilderAPI_Copy(shape).Shape();
        const std::lock_guard lock(shared.mutex);
        shared.last = last;
        shared.done = done;
      } catch (const Standard_Failure& error) {
        failed.emplace_back(std::string(what) + " failed: " + error.GetMessageString());
      } catch (const std::exception& error) {
        failed.emplace_back(std::string(what) + " failed: " + error.what());
      }
    };
    const auto same = [](const TopoDS_Shape& face) { return face; };
    attempt("orientation", [&](const TopoDS_Shape& s) {
      Step step{.shape = s, .changed = false, .image = same};
      const TopExp_Explorer it(s, TopAbs_SOLID);
      if (solids == 1 && it.More() && volumeOf(s) < 0) {
        TopoDS_Solid solid = TopoDS::Solid(it.Current());
        step.changed = BRepLib::OrientClosedSolid(solid);
        step.shape = solid;
      }
      return step;
    });
    attempt("same-surface faces", [&](const TopoDS_Shape& s) {
      ShapeUpgrade_UnifySameDomain unify(s, true, true, false);
      for (const TopoDS_Shape& face : kept) {
        unify.KeepShape(face);
      }
      unify.Build();
      const Handle(BRepTools_History) history = unify.History();
      return Step{.shape = unify.Shape(),
                  .changed = !history.IsNull() && (history->HasModified() || history->HasRemoved()),
                  .image = [history](const TopoDS_Shape& face) {
                    if (history.IsNull()) {
                      return face;
                    }
                    if (history->IsRemoved(face)) {
                      return TopoDS_Shape();
                    }
                    const TopTools_ListOfShape& modified = history->Modified(face);
                    return modified.IsEmpty() ? face : modified.First();
                  }};
    });
    attempt("small edges", [&](const TopoDS_Shape& s) {
      const Handle(ShapeFix_Wireframe) wires = new ShapeFix_Wireframe(s);
      wires->SetPrecision(tolerance);
      wires->SetMaxTolerance(tolerance);
      wires->ModeDropSmallEdges() = Standard_True;
      wires->FixSmallEdges();
      wires->FixWireGaps();
      return Step{.shape = wires->Shape(),
                  .changed = wires->StatusSmallEdges(ShapeExtend_DONE) || wires->StatusWireGaps(ShapeExtend_DONE),
                  .image = imagesOf(wires->Context())};
    });
    attempt("strip faces", [&](const TopoDS_Shape& s) {
      const Handle(ShapeFix_FixSmallFace) small = new ShapeFix_FixSmallFace();
      small->Init(s);
      small->SetPrecision(tolerance);
      small->SetMaxTolerance(tolerance);
      small->Perform();
      const TopoDS_Shape next = small->FixShape();
      return Step{.shape = next,
                  .changed = countOf(next, TopAbs_FACE) != countOf(s, TopAbs_FACE) || countOf(next, TopAbs_EDGE) != countOf(s, TopAbs_EDGE),
                  .image = imagesOf(small->Context())};
    });
    attempt("wires", [&](const TopoDS_Shape& s) {
      const Handle(ShapeFix_Shape) fix = new ShapeFix_Shape(s);
      fix->SetMaxTolerance(tolerance);
      const Handle(Breaker) breaker = new Breaker(shared);
      fix->Perform(breaker->Start());
      // Its status reports work done on any solid, a plain block included: a new topology, fewer
      // faults or another largest tolerance count. The last mesh bodies Netgen crashed on.
      const TopoDS_Shape next = fix->Shape();
      ShapeAnalysis_ShapeTolerance tolerances;
      const double before = tolerances.Tolerance(s, 1);
      return Step{.shape = next,
                  .changed = countOf(next, TopAbs_FACE) != countOf(s, TopAbs_FACE) || countOf(next, TopAbs_EDGE) != countOf(s, TopAbs_EDGE) ||
                             countOf(next, TopAbs_WIRE) != countOf(s, TopAbs_WIRE) || faultsOf(next) < faultsOf(s) ||
                             std::abs(tolerances.Tolerance(next, 1) - before) > 0.01 * before,
                  .image = imagesOf(fix->Context())};
    });
    if (done.empty()) {
      for (const std::string& failure : failed) {
        out.what += ", " + failure;
      }
      return out;
    }
    out.shape = shape;
    out.changed = true;
    out.what = summary(original, shape, done);
  } catch (const Standard_Failure& error) {
    out = Healed{.shape = original, .changed = false, .what = std::string("unchanged, healing failed: ") + error.GetMessageString()};
  } catch (const std::exception& error) {
    out = Healed{.shape = original, .changed = false, .what = std::string("unchanged, healing failed: ") + error.what()};
  }
  return out;
}

// A hundredth of Netgen's limit: its box holds the tolerances, so is never smaller than this one.
constexpr double pointLength = 1e-12;

double lengthOf(const TopoDS_Edge& edge) {
  GProp_GProps props;
  BRepGProp::LinearProperties(edge, props);
  return props.Mass();
}

// The basis of a face's surface, which its edges' curves on it name: a replaced one would leave them.
Handle(Geom_Surface) basisOf(const TopoDS_Face& face, TopLoc_Location& location) {
  Handle(Geom_Surface) basis = BRep_Tool::Surface(face, location);
  if (const Handle(Geom_RectangularTrimmedSurface) trimmed = Handle(Geom_RectangularTrimmedSurface)::DownCast(basis); !trimmed.IsNull()) {
    basis = trimmed->BasisSurface();
  }
  return basis;
}

// Puts on `apex` the side of the face's spline surface under the iso line of `edge`, cutting the surface
// there first; false, the surface untouched, unless that side bounds the face and lies within `within`.
bool collapse(const TopoDS_Face& face, const TopoDS_Edge& edge, const gp_Pnt& apex, double within) {
  TopLoc_Location location;
  const Handle(Geom_Surface) basis = basisOf(face, location);
  const Handle(Geom_BSplineSurface) spline = Handle(Geom_BSplineSurface)::DownCast(basis);
  const Handle(Geom_BezierSurface) bezier = Handle(Geom_BezierSurface)::DownCast(basis);
  double first = 0;
  double last = 0;
  const Handle(Geom2d_Curve) pcurve = BRep_Tool::CurveOnSurface(edge, face, first, last);
  if ((spline.IsNull() && bezier.IsNull()) || pcurve.IsNull()) {
    return false;
  }
  const gp_Pnt local = apex.Transformed(location.Transformation().Inverted());
  double spread = 0;
  for (int k = 0; k <= 16; ++k) {
    const gp_Pnt2d uv = pcurve->Value(first + (last - first) * k / 16.0);
    spread = std::max(spread, basis->Value(uv.X(), uv.Y()).Distance(local));
  }
  double u1 = 0;
  double u2 = 0;
  double v1 = 0;
  double v2 = 0;
  basis->Bounds(u1, u2, v1, v2);
  const gp_Pnt2d a = pcurve->Value(first);
  const gp_Pnt2d m = pcurve->Value(0.5 * (first + last));
  const gp_Pnt2d b = pcurve->Value(last);
  // An iso-u side is a row of poles, an iso-v side a column.
  const bool isoU = std::max(std::abs(a.X() - b.X()), std::abs(a.X() - m.X())) < 1e-9 * (u2 - u1);
  const bool isoV = std::max(std::abs(a.Y() - b.Y()), std::abs(a.Y() - m.Y())) < 1e-9 * (v2 - v1);
  if (spread > within || isoU == isoV || (isoU ? basis->IsUPeriodic() : basis->IsVPeriodic())) {
    return false;
  }
  const double at = isoU ? a.X() : a.Y();
  const double low = isoU ? u1 : v1;
  const double high = isoU ? u2 : v2;
  const bool upper = at - low > high - at;
  double f1 = 0;
  double f2 = 0;
  double g1 = 0;
  double g2 = 0;
  BRepTools::UVBounds(face, f1, f2, g1, g2);
  const double margin = 1e-9 * (high - low);
  const double end = upper ? high : low;
  // A side a hair from the end of the parameters, either way, moves the end knot there: a cut so near
  // it is refused.
  int knot = 0;
  bool move = false;
  if (!spline.IsNull()) {
    knot = isoU ? (upper ? spline->LastUKnotIndex() : spline->FirstUKnotIndex()) : (upper ? spline->LastVKnotIndex() : spline->FirstVKnotIndex());
    const int next = upper ? knot - 1 : knot + 1;
    const double span = std::abs(end - (isoU ? spline->UKnot(next) : spline->VKnot(next)));
    move = std::abs(end - at) < 1e-3 * span;
  }
  const bool cut = std::abs(end - at) > Precision::PConfusion() && !move;
  // A Bezier surface cut would take other parameters, which the edges' curves on it would not follow.
  if ((upper ? (isoU ? f2 : g2) > at + margin : (isoU ? f1 : g1) < at - margin) || ((cut || move) && spline.IsNull()) || (cut && (at <= low || at >= high))) {
    return false;
  }
  if (move && isoU) {
    spline->SetUKnot(knot, at);
  } else if (move) {
    spline->SetVKnot(knot, at);
  } else if (cut) {
    const double from = upper ? low : at;
    const double to = upper ? at : high;
    if (isoU) {
      spline->Segment(from, to, v1, v2);
    } else {
      spline->Segment(u1, u2, from, to);
    }
  }
  const int us = spline.IsNull() ? bezier->NbUPoles() : spline->NbUPoles();
  const int vs = spline.IsNull() ? bezier->NbVPoles() : spline->NbVPoles();
  for (int k = 1; k <= (isoU ? vs : us); ++k) {
    const int i = isoU ? (upper ? us : 1) : k;
    const int j = isoU ? k : (upper ? vs : 1);
    if (spline.IsNull()) {
      bezier->SetPole(i, j, local);
    } else {
      spline->SetPole(i, j, local);
    }
  }
  return true;
}

}  // namespace

Healed collapseSides(const TopoDS_Shape& original) {
  Healed unchanged{.shape = original, .changed = false, .what = "unchanged"};
  try {
    TopTools_IndexedMapOfShape edges;
    TopExp::MapShapes(original, TopAbs_EDGE, edges);
    double diagonal = -1;
    bool wide = false;
    for (int i = 1; i <= edges.Extent() && !wide; ++i) {
      const TopoDS_Edge& edge = TopoDS::Edge(edges(i));
      if (BRep_Tool::Degenerated(edge)) {
        if (diagonal < 0) {
          Bnd_Box box;
          BRepBndLib::Add(original, box);
          diagonal = box.IsVoid() ? 0 : std::sqrt(box.SquareExtent());
        }
        wide = lengthOf(edge) > pointLength * diagonal;
      }
    }
    if (!wide) {
      return unchanged;
    }
    // Its surfaces are its own, changed in place.
    const TopoDS_Shape shape = BRepBuilderAPI_Copy(original).Shape();
    TopTools_IndexedMapOfShape faces;
    TopExp::MapShapes(shape, TopAbs_FACE, faces);
    std::map<const Geom_Surface*, int> uses;
    for (int i = 1; i <= faces.Extent(); ++i) {
      TopLoc_Location location;
      ++uses[basisOf(TopoDS::Face(faces(i)), location).get()];
    }
    TopTools_IndexedDataMapOfShapeListOfShape owners;
    TopExp::MapShapesAndAncestors(shape, TopAbs_EDGE, TopAbs_FACE, owners);
    int sides = 0;
    for (int i = 1; i <= owners.Extent(); ++i) {
      const TopoDS_Edge& edge = TopoDS::Edge(owners.FindKey(i));
      if (!BRep_Tool::Degenerated(edge) || owners(i).IsEmpty() || lengthOf(edge) <= pointLength * diagonal) {
        continue;
      }
      const TopoDS_Face& face = TopoDS::Face(owners(i).First());
      TopLoc_Location location;
      const TopoDS_Vertex vertex = TopExp::FirstVertex(edge);
      if (uses[basisOf(face, location).get()] != 1 || !collapse(face, edge, BRep_Tool::Pnt(vertex), BRep_Tool::Tolerance(vertex))) {
        continue;
      }
      if (lengthOf(edge) > pointLength * diagonal) {
        return unchanged;
      }
      ++sides;
    }
    const double volume = volumeOf(original);
    if (sides == 0 || countOf(shape, TopAbs_SOLID) != countOf(original, TopAbs_SOLID) || faultsOf(shape) > faultsOf(original) ||
        std::abs(volumeOf(shape) - volume) > 1e-3 * std::abs(volume)) {
      return unchanged;
    }
    return Healed{.shape = shape, .changed = true, .what = std::to_string(sides) + (sides == 1 ? " collapsed side" : " collapsed sides") + " made a point"};
  } catch (const Standard_Failure&) {
    return unchanged;
  } catch (const std::exception&) {
    return unchanged;
  }
}

Healed heal(const TopoDS_Shape& original, double tolerance, const std::vector<int>& keep, double seconds) {
  const auto shared = std::make_shared<Shared>();
  const auto start = std::chrono::steady_clock::now();
  try {
    // The steps update the edges they read, and may run on while the caller reads its shape: they get
    // a copy of their own, whose faces come in the same order.
    const TopoDS_Shape own = BRepBuilderAPI_Copy(original).Shape();
    std::thread worker([shared, own, tolerance, keep] {
      Healed result = healSteps(own, tolerance, keep, *shared);
      const std::lock_guard lock(shared->mutex);
      shared->result = std::move(result);
      shared->finished = true;
      shared->over.notify_all();
    });
    std::unique_lock lock(shared->mutex);
    const auto finished = [&] { return shared->finished; };
    if (seconds <= 0) {
      shared->over.wait(lock, finished);
    } else {
      shared->over.wait_for(lock, std::chrono::duration<double>(seconds), finished);
    }
    if (shared->finished) {
      lock.unlock();
      worker.join();
      if (!shared->result.changed) {
        shared->result.shape = original;
      }
      return shared->result;
    }
    // Only the last step of the geometry library can be interrupted: the one running is left to finish.
    shared->stop = true;
    abandon(std::move(worker));
    const long long took = std::llround(std::chrono::duration<double>(std::chrono::steady_clock::now() - start).count());
    const std::string stopped = std::string(shared->step) + " stopped after " + std::to_string(took) + " s";
    if (shared->last.IsNull()) {
      return Healed{.shape = original, .changed = false, .what = "unchanged, " + stopped};
    }
    return Healed{.shape = shared->last, .changed = true, .what = summary(original, shared->last, shared->done) + ", " + stopped};
  } catch (const Standard_Failure& error) {
    return Healed{.shape = original, .changed = false, .what = std::string("unchanged, healing failed: ") + error.GetMessageString()};
  } catch (const std::exception& error) {
    return Healed{.shape = original, .changed = false, .what = std::string("unchanged, healing failed: ") + error.what()};
  }
}

}  // namespace mesher
