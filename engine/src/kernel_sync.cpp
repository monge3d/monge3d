// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "kernel_internal.hpp"
#include "stage_timing.hpp"

#include <typeinfo>

#include <BRepAlgoAPI_Defeaturing.hxx>
#include <BRepAlgoAPI_Splitter.hxx>
#include <ChFiDS_ErrorStatus.hxx>
#include <ElCLib.hxx>
#include <ElSLib.hxx>
#include <GC_MakeArcOfCircle.hxx>
#include <BRepClass3d_SolidClassifier.hxx>
#include <BRepBuilderAPI_Copy.hxx>
#include <BRepBuilderAPI_MakePolygon.hxx>
#include <BRepOffsetAPI_ThruSections.hxx>
#include <BRepTools_WireExplorer.hxx>
#include <BRepBuilderAPI_Transform.hxx>
#include <BRepOffset_MakeOffset.hxx>
#include <BRepPrimAPI_MakeHalfSpace.hxx>
#include <BRepLib.hxx>
#include <BRepTools.hxx>
#include <BRepTools_History.hxx>
#include <BRepTools_ReShape.hxx>
#include <Geom_SphericalSurface.hxx>
#include <ShapeFix_Edge.hxx>
#include <ShapeFix_Shape.hxx>
#include <ShapeBuild_ReShape.hxx>
#include <TopTools_DataMapOfShapeInteger.hxx>
#include <TopTools_DataMapOfShapeReal.hxx>
#include <Message_ProgressIndicator.hxx>
#include <ShapeAnalysis_Surface.hxx>
#include <TopoDS_Iterator.hxx>
#include <gp_Ax1.hxx>
#include <gp_Ax2d.hxx>
#include <gp_XY.hxx>
#include <gp_Trsf2d.hxx>
#include <BRepBuilderAPI_MakeSolid.hxx>
#include <BRepBuilderAPI_Sewing.hxx>
#include <BRepPrimAPI_MakeRevol.hxx>
#include <GeomAPI_IntSS.hxx>
#include <GeomAPI_ProjectPointOnCurve.hxx>
#include <GeomAdaptor_Curve.hxx>
#include <GeomAdaptor_Surface.hxx>
#include <GeomLib.hxx>
#include <BRepAdaptor_Curve.hxx>
#include <BRepAdaptor_Surface.hxx>
#include <Geom2d_Curve.hxx>
#include <Geom2d_Line.hxx>
#include <Geom2d_TrimmedCurve.hxx>
#include <Geom_BSplineSurface.hxx>
#include <Geom_BoundedSurface.hxx>
#include <TopTools_ListOfShape.hxx>
#include <Geom_Conic.hxx>
#include <Geom_Line.hxx>
#include <Geom_Plane.hxx>
#include <Geom_RectangularTrimmedSurface.hxx>
#include <Geom_TrimmedCurve.hxx>
#include <Precision.hxx>
#include <ShapeFix_Solid.hxx>
#include <TopoDS_Wire.hxx>

#include <cctype>
#include <chrono>
#include <condition_variable>
#include <memory>
#include <mutex>
#include <numeric>
#include <ranges>
#include <thread>
#include <type_traits>
#include <cstdio>
#if defined(__linux__)
#include <unistd.h>
#endif
#include <exception>

// Edits of faces whatever made them: known as synchronous modelling.
namespace kernel {

using namespace detail;

namespace {

constexpr double offsetTolerance = 1e-6;
// Two normals closer than this, in radians, are those of faces that meet tangentially.
constexpr double tangentAngle = 1e-3;
// Imported blends are often tangent only to the exporter's tolerance: a blend named by the user is
// read with this angle, one degree, and its section fitted (`arcSection`).
constexpr double importedTangentAngle = 0.017453292519943295;
constexpr double sameLength = 1e-5;
constexpr double sameAngle = 1e-7;

// The longest an edit of faces may take, in seconds, all its steps together. The engine has one
// thread and the algorithms of the library have no bound of their own: on a body they cannot solve
// they would freeze every document.
std::atomic<double> editTimeLimit{20.0};

// An edit given up because it ran out of time: no caller may take it for a
// refusal of the geometry and try another way.
struct TooLong : std::runtime_error {
  using std::runtime_error::runtime_error;
};

// The most memory an edit may add to what the engine held when it started, in megabytes. Steps of the
// library that cannot solve a body may allocate gigabytes a second until the system kills the
// engine; those that poll their progress are stopped here as if out of time.
std::atomic<long> editMemoryLimit{3072};
// Set by the clock that ran out of memory rather than time, read by the refusal that follows.
std::atomic<bool> outOfMemory{false};

[[noreturn]] void outOfTime(const char* what) {
  if (outOfMemory.exchange(false)) {
    std::ostringstream limit;
    limit << editMemoryLimit.load();
    throw TooLong(std::string(what) + " was given up after taking " + limit.str() +
                  " MB more memory: the body is too intricate there for its faces to be extended, and nothing was changed");
  }
  std::ostringstream limit;
  limit << editTimeLimit.load();
  throw TooLong(std::string(what) + " was given up after " + limit.str() +
                " seconds: the body is too intricate there for its faces to be extended, and nothing was changed");
}

// What the engine holds in memory, in megabytes; -1 where it is not known. Read from `statm`, one
// line of numbers, as often as a clock is polled.
long residentNow() {
#if defined(__linux__)
  std::FILE* file = std::fopen("/proc/self/statm", "r");
  if (file == nullptr) {
    return -1;
  }
  long pages = 0;
  long resident = 0;
  const bool read = std::fscanf(file, "%ld %ld", &pages, &resident) == 2;
  std::fclose(file);
  static const long pageSize = ::sysconf(_SC_PAGESIZE);
  return read ? resident * pageSize / (1024L * 1024L) : -1;
#else
  return -1;
#endif
}

// The clock of one edit: what the algorithms of the library poll to know whether to stop, and what
// the steps they do not poll check before and after they run.
class Deadline : public Message_ProgressIndicator {
 public:
  Deadline() : Deadline(editTimeLimit.load()) {}
  explicit Deadline(double seconds)
      : end_(std::chrono::steady_clock::now() + std::chrono::duration_cast<std::chrono::steady_clock::duration>(std::chrono::duration<double>(seconds))),
        memoryAtStart_(residentNow()) {}

  Standard_Boolean UserBreak() override {
    if (expired_) {
      return true;
    }
    const auto now = std::chrono::steady_clock::now();
    if (now > end_) {
      expired_ = true;
    } else if (memoryAtStart_ >= 0 && now.time_since_epoch().count() >= nextMemoryRead_.load(std::memory_order_relaxed)) {
      nextMemoryRead_.store((now + std::chrono::milliseconds(20)).time_since_epoch().count(), std::memory_order_relaxed);
      if (const long resident = residentNow(); resident >= 0 && resident - memoryAtStart_ > editMemoryLimit.load()) {
        outOfMemory = true;
        expired_ = true;
      }
    }
    return expired_;
  }
  bool expired() const { return expired_; }
  void check(const char* what) {
    if (UserBreak()) {
      outOfTime(what);
    }
  }
  double secondsLeft() const { return std::chrono::duration<double>(end_ - std::chrono::steady_clock::now()).count(); }

 protected:
  void Show(const Message_ProgressScope&, const Standard_Boolean) override {}

 private:
  std::chrono::steady_clock::time_point end_;
  long memoryAtStart_;
  std::atomic<std::chrono::steady_clock::rep> nextMemoryRead_{0};
  std::atomic<bool> expired_{false};
};

// An edit started on this thread, with the depth of `guarded` blocks and the count of faults of
// this thread when it started.
struct EditUnderWay {
  Handle(Deadline) clock;
  int depth = 0;
  std::uint64_t faults = 0;

  // A fault lands in the innermost `guarded` without running the destructors in between: a clock
  // started inside the block it left is left behind.
  bool stale() const { return depth > guardDepth || (threadFaults != faults && depth >= guardDepth); }
};
// Innermost last. An entry is popped by the clock that pushed it, or once stale by the next read.
thread_local std::vector<EditUnderWay> editsUnderWay;

const EditUnderWay* editUnderWay() {
  while (!editsUnderWay.empty() && editsUnderWay.back().stale()) {
    editsUnderWay.pop_back();
  }
  return editsUnderWay.empty() ? nullptr : &editsUnderWay.back();
}

Handle(Deadline) clockOfEdit() {
  const EditUnderWay* under = editUnderWay();
  return under == nullptr ? Handle(Deadline)(new Deadline) : under->clock;
}

// The outcomes of the costly steps of one edit, each kept with what it was given. The fallbacks of an
// edit ask again for what an earlier route asked on the same body (the blends set aside again with
// more or fewer of them, the move tried again without the local route, the same offset), and on
// intricate parts those repeats took most of the clock. The steps are deterministic and none writes
// to the shapes it is given or returns: a step out of time or ended by a fault is not kept. Kept only
// within an edit, on its thread: a body of the part may be meshed between edits.
struct StepMemo {
  struct Entry {
    const char* step;
    TopoDS_Shape body;
    std::vector<std::string> names;
    std::vector<TopoDS_Shape> faces;
    std::vector<double> amounts;
    std::optional<Combined> output;
    std::exception_ptr refusal;
  };
  bool active = false;
  std::vector<Entry> entries;
};
thread_local StepMemo stepMemo;
// Each entry holds a body: past this many an edit computes again rather than hold more of them.
constexpr std::size_t mostStepsKept = 48;

template <typename Result, typename Work>
Result remembered(const char* step, const Combined& input, const std::vector<TopoDS_Shape>& faces, const std::vector<double>& amounts, Work&& work) {
  if (!stepMemo.active) {
    return work();
  }
  const auto same = [&](const StepMemo::Entry& entry) {
    return std::string_view(entry.step) == step && entry.body.IsEqual(input.shape) && entry.amounts == amounts &&
           entry.faces.size() == faces.size() && std::equal(faces.begin(), faces.end(), entry.faces.begin(), [](const TopoDS_Shape& a, const TopoDS_Shape& b) { return a.IsSame(b); }) &&
           entry.names == input.names;
  };
  if (const auto at = std::find_if(stepMemo.entries.begin(), stepMemo.entries.end(), same); at != stepMemo.entries.end()) {
    const std::optional<Combined>& kept = at->output;
    if constexpr (std::is_same_v<Result, Combined>) {
      if (kept.has_value()) {
        return *kept;
      }
    } else if (!at->refusal) {
      return kept;
    }
    std::rethrow_exception(at->refusal);
  }
  const auto keep = [&](std::optional<Combined> output, std::exception_ptr refusal) {
    if (stepMemo.active && stepMemo.entries.size() < mostStepsKept) {
      stepMemo.entries.push_back({step, input.shape, input.names, faces, amounts, std::move(output), std::move(refusal)});
    }
  };
  try {
    Result result = work();
    keep(result, nullptr);
    return result;
  } catch (const TooLong&) {
    throw;
  } catch (const GeometryFault&) {
    throw;
  } catch (...) {
    keep(std::nullopt, std::current_exception());
    throw;
  }
}

// Starts the clock of an edit, unless one is under way that this edit is a step of. The owner
// drops only its own entry and those left above it, so that the clock of an edit it is nested in
// survives it.
class EditClock {
 public:
  EditClock() : owner_(editUnderWay() == nullptr), level_(editsUnderWay.size()) {
    if (owner_) {
      editsUnderWay.push_back({new Deadline, guardDepth, threadFaults});
      stepMemo.entries.clear();
      stepMemo.active = true;
    }
  }
  EditClock(const EditClock&) = delete;
  EditClock& operator=(const EditClock&) = delete;
  ~EditClock() {
    if (owner_ && editsUnderWay.size() > level_) {
      editsUnderWay.resize(level_);
    }
    if (owner_) {
      stepMemo.active = false;
      stepMemo.entries.clear();
    }
  }

 private:
  bool owner_;
  std::size_t level_;
};

// Names a step on the error stream as it starts when timings go there: an edit killed from outside
// leaves the step it was in.
void traced(const char* stage) {
  if (timing::targetText() == "1") {
    std::fprintf(stderr, "[step] %s\n", stage);
  }
}

// The library's own words for a failure stay out of the refusal: a user reads the cause, a trace the class.
void tracedFailure(const Standard_Failure& failure) {
  if (timing::targetText() == "1") {
    std::fprintf(stderr, "[step] failed: %s\n", failureText(failure).c_str());
  }
}

// A step of an edit that the library does not poll: checked against the clock before it starts and
// once it has ended, and timed when timings are on.
class Step {
 public:
  Step(const char* stage, const char* what) : stage_(stage), what_(what), clock_(clockOfEdit()) {
    traced(stage);
    clock_->check(what_);
  }
  Step(const Step&) = delete;
  Step& operator=(const Step&) = delete;
  ~Step() = default;
  void done() { clock_->check(what_); }

 private:
  timing::Stage stage_;
  const char* what_;
  Handle(Deadline) clock_;
};

// Steps left running past the clock of their edit. Each holds a core until it ends: past this many,
// a step runs on the thread of its edit, bounded only by what the library polls.
std::atomic<int> stepsLeftRunning{0};
constexpr int mostStepsLeftRunning = 2;

// Runs `work` on a thread of its own and waits for it within what is left of the clock of the edit:
// some algorithms of the library poll nothing, others poll only between their phases, and one phase
// on a body it could not solve ran for minutes. Past the clock the thread is left to finish, so
// `work` holds by value everything it reads, and writes only to shapes of its own.
template <typename Work>
auto offThread(const char* what, Work work) -> decltype(work()) {
  using Result = decltype(work());
  const Handle(Deadline) clock = clockOfEdit();
  clock->check(what);
  // Refusing every edit while steps of earlier ones run on would refuse edits that take a second.
  if (stepsLeftRunning.load() >= mostStepsLeftRunning) {
    return guarded(what, work);
  }
  struct Shared {
    std::mutex mutex;
    std::condition_variable over;
    bool finished = false;
    bool abandoned = false;
    std::optional<Result> result;
    std::exception_ptr error;
  };
  const auto shared = std::make_shared<Shared>();
  std::thread worker([shared, what, clock, work = std::move(work)]() mutable {
    editsUnderWay.push_back({clock, guardDepth, threadFaults});
    std::optional<Result> result;
    std::exception_ptr error;
    try {
      result.emplace(guarded(what, work));
    } catch (...) {
      error = std::current_exception();
    }
    const std::lock_guard lock(shared->mutex);
    shared->result = std::move(result);
    shared->error = error;
    shared->finished = true;
    if (shared->abandoned) {
      --stepsLeftRunning;
    }
    shared->over.notify_all();
  });
  std::unique_lock lock(shared->mutex);
  shared->over.wait_for(lock, std::chrono::duration<double>(std::max(clock->secondsLeft(), 0.0)), [&] { return shared->finished; });
  if (shared->finished) {
    lock.unlock();
    worker.join();
    if (shared->error) {
      std::rethrow_exception(shared->error);
    }
    std::optional<Result> result = std::move(shared->result);
    if (!result) {
      throw std::logic_error(std::string(what) + ": the step ended without a result");
    }
    return std::move(*result);
  }
  shared->abandoned = true;
  ++stepsLeftRunning;
  lock.unlock();
  worker.detach();
  outOfTime(what);
}

// Whether a shape is valid, and when `withVolume` encloses a volume: the analyser and the
// integration of the library poll nothing, and on shapes built wrong by a step they ran for minutes.
// Read on a copy: the shape shares edges with the body of the part, which meshing and destructive
// booleans write to while a check left past the clock may still be reading them.
// A copy polls nothing but is linear in the size of the shape: it is bounded by the clock read before
// and after it, and not run off the thread, where it would read the shape shared with the part.
TopoDS_Shape copied(const TopoDS_Shape& shape, bool withGeometry) {
  Step step("sync.copy", "copying the body");
  TopoDS_Shape own = BRepBuilderAPI_Copy(shape, withGeometry, false).Shape();
  step.done();
  return own;
}

bool soundShape(const TopoDS_Shape& shape, bool withVolume, const char* what) {
  try {
    const TopoDS_Shape own = copied(shape, false);
    return offThread(what, [own, withVolume] { return BRepCheck_Analyzer(own).IsValid() && (!withVolume || volumeOf(own) > 0.0); });
  } catch (const TooLong&) {
    throw;
  } catch (const GeometryFault&) {
    throw;
  } catch (const std::exception&) {
    return false;
  }
}

// A body and the faces of it given, copied for a step run by `offThread`: the copy has its faces in
// the same order, so that the names of the body follow it.
struct OwnCopy {
  TopoDS_Shape shape;
  std::vector<TopoDS_Shape> faces;
};

OwnCopy ownCopy(const TopoDS_Shape& shape, const std::vector<TopoDS_Shape>& faces) {
  Step step("sync.copy", "copying the body");
  BRepBuilderAPI_Copy copier(shape, true, false);
  OwnCopy own{copier.Shape(), {}};
  own.faces.reserve(faces.size());
  for (const TopoDS_Shape& face : faces) {
    own.faces.push_back(copier.ModifiedShape(face));
  }
  step.done();
  return own;
}

// A spherical patch whose boundary passes within a degree of a pole of its surface without a
// degenerated edge there (the corner of three blends on imported parts): the library's offset
// dereferences a null curve on it (SIGSEGV), whatever face is moved.
bool nearPole(const TopoDS_Face& face) {
  if (BRepAdaptor_Surface(face, false).GetType() != GeomAbs_Sphere) {
    return false;
  }
  for (TopExp_Explorer edge(face, TopAbs_EDGE); edge.More(); edge.Next()) {
    if (BRep_Tool::Degenerated(TopoDS::Edge(edge.Current()))) {
      return false;
    }
  }
  double u0 = 0.0;
  double u1 = 0.0;
  double v0 = 0.0;
  double v1 = 0.0;
  BRepTools::UVBounds(face, u0, u1, v0, v1);
  constexpr double margin = 0.05;
  return v1 > std::numbers::pi / 2 - margin || v0 < -std::numbers::pi / 2 + margin;
}

// The patch on the same sphere parametrised with its poles a quarter turn away from it, every
// edge given a curve on the new surface. Empty when the sphere is indirect or the face built invalid.
std::optional<TopoDS_Face> poleTurnedAway(const TopoDS_Face& face) {
  const gp_Sphere sphere = BRepAdaptor_Surface(face, false).Sphere();
  if (!sphere.Position().Direct()) {
    return std::nullopt;
  }
  gp_Vec mean;
  for (TopExp_Explorer vertex(face, TopAbs_VERTEX); vertex.More(); vertex.Next()) {
    const gp_Vec radial(sphere.Location(), BRep_Tool::Pnt(TopoDS::Vertex(vertex.Current())));
    if (radial.Magnitude() > Precision::Confusion()) {
      mean += radial.Normalized();
    }
  }
  if (mean.Magnitude() < Precision::Confusion()) {
    return std::nullopt;
  }
  const gp_Dir middle(mean);
  const gp_Dir other = std::abs(middle.X()) < 0.9 ? gp_Dir(1.0, 0.0, 0.0) : gp_Dir(0.0, 1.0, 0.0);
  const gp_Dir axis = middle.Crossed(other);
  // The patch faces u = pi, away from the seam at u = 0.
  const Handle(Geom_SphericalSurface) surface = new Geom_SphericalSurface(gp_Ax3(sphere.Location(), axis, middle.Reversed()), sphere.Radius());
  TopoDS_Face turned = TopoDS::Face(face.Oriented(TopAbs_FORWARD).EmptyCopied());
  BRep_Builder builder;
  TopLoc_Location location;
  builder.UpdateFace(turned, surface, location, BRep_Tool::Tolerance(face));
  for (TopoDS_Iterator wire(face.Oriented(TopAbs_FORWARD)); wire.More(); wire.Next()) {
    builder.Add(turned, wire.Value());
  }
  ShapeFix_Edge fixer;
  for (TopExp_Explorer edge(turned, TopAbs_EDGE); edge.More(); edge.Next()) {
    if (!fixer.FixAddPCurve(TopoDS::Edge(edge.Current()), turned, false, BRep_Tool::Tolerance(TopoDS::Edge(edge.Current()))) &&
        fixer.Status(ShapeExtend_FAIL)) {
      return std::nullopt;
    }
    BRepLib::SameParameter(TopoDS::Edge(edge.Current()), BRep_Tool::Tolerance(TopoDS::Edge(edge.Current())));
  }
  if (!BRepCheck_Analyzer(turned).IsValid()) {
    return std::nullopt;
  }
  return TopoDS::Face(turned.Oriented(face.Orientation()));
}

// The copy with every patch `nearPole` rebuilt by `poleTurnedAway`, its faces in the same order and
// the faces given followed. False when one cannot be rebuilt: the library's offset is not run on it.
bool polesTurnedAway(OwnCopy& own) {
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(own.shape, TopAbs_FACE, faces);
  const Handle(BRepTools_ReShape) reshape = new BRepTools_ReShape;
  bool any = false;
  for (int id = 1; id <= faces.Extent(); ++id) {
    const TopoDS_Face face = TopoDS::Face(faces(id));
    if (!nearPole(face)) {
      continue;
    }
    const auto turned = poleTurnedAway(face);
    if (!turned) {
      return false;
    }
    reshape->Replace(face, *turned);
    any = true;
  }
  if (!any) {
    return true;
  }
  const TopoDS_Shape result = reshape->Apply(own.shape);
  if (!BRepCheck_Analyzer(result).IsValid()) {
    return false;
  }
  own.shape = result;
  for (TopoDS_Shape& face : own.faces) {
    face = reshape->Value(face);
  }
  return true;
}

// The edges of a body known by the names of the two faces they part and by where they lie: the
// steps before a rebuild of blends run on copies of the body, so an edge left as it was is no longer
// the same edge.
class EdgesAt {
 public:
  explicit EdgesAt(const Combined& body) {
    TopTools_IndexedMapOfShape faces;
    TopExp::MapShapes(body.shape, TopAbs_FACE, faces);
    TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
    TopExp::MapShapesAndAncestors(body.shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
    for (int id = 1; id <= edgeFaces.Extent(); ++id) {
      if (edgeFaces(id).Extent() != 2) {
        continue;
      }
      if (const auto points = samplesOf(TopoDS::Edge(edgeFaces.FindKey(id)))) {
        known_.push_back({std::minmax(nameOf(body, faces, edgeFaces(id).First()), nameOf(body, faces, edgeFaces(id).Last())), *points});
      }
    }
  }
  bool holds(const TopoDS_Edge& edge, const std::string& one, const std::string& other) const {
    const auto points = samplesOf(edge);
    if (!points) {
      return false;
    }
    const std::pair<std::string, std::string> sides = std::minmax(one, other);
    const auto near = [](const gp_Pnt& a, const gp_Pnt& b) { return a.Distance(b) < sameLength; };
    return std::any_of(known_.begin(), known_.end(), [&](const Known& known) {
      const Samples& at = known.points;
      return known.sides == sides && near(at[1], (*points)[1]) &&
             ((near(at[0], (*points)[0]) && near(at[2], (*points)[2])) || (near(at[0], (*points)[2]) && near(at[2], (*points)[0])));
    });
  }

 private:
  using Samples = std::array<gp_Pnt, 3>;
  struct Known {
    std::pair<std::string, std::string> sides;
    Samples points;
  };
  static const std::string& nameOf(const Combined& body, const TopTools_IndexedMapOfShape& faces, const TopoDS_Shape& face) {
    return body.names[static_cast<std::size_t>(faces.FindIndex(face)) - 1];
  }
  static std::optional<Samples> samplesOf(const TopoDS_Edge& edge) {
    if (BRep_Tool::Degenerated(edge) || !BRep_Tool::IsGeometric(edge)) {
      return std::nullopt;
    }
    const BRepAdaptor_Curve curve(edge);
    const double first = curve.FirstParameter();
    const double last = curve.LastParameter();
    return Samples{curve.Value(first), curve.Value((first + last) / 2.0), curve.Value(last)};
  }
  std::vector<Known> known_;
};

template <typename Impl>
std::unique_ptr<Impl> filled(Combined combined) {
  auto impl = std::make_unique<Impl>();
  impl->shape = std::move(combined.shape);
  impl->faceNames = std::move(combined.names);
  return impl;
}

std::vector<TopoDS_Shape> facesById(const TopoDS_Shape& shape, std::span<const std::uint32_t> ids) {
  if (ids.empty()) {
    throw std::invalid_argument("at least one face is needed");
  }
  std::vector<TopoDS_Shape> faces;
  TopTools_MapOfShape seen;
  for (const std::uint32_t id : ids) {
    const TopoDS_Face face = faceById(shape, id);
    if (seen.Add(face)) {
      faces.push_back(face);
    }
  }
  return faces;
}

// The outward normal in the middle of the parameters of a face, and the point there.
struct Sample {
  gp_Pnt point;
  gp_Vec normal;
};

Sample middleOf(const TopoDS_Face& face) {
  const BRepAdaptor_Surface surface(face);
  Sample sample;
  gp_Vec du;
  gp_Vec dv;
  surface.D1((surface.FirstUParameter() + surface.LastUParameter()) / 2.0, (surface.FirstVParameter() + surface.LastVParameter()) / 2.0,
             sample.point, du, dv);
  sample.normal = du.Crossed(dv);
  if (sample.normal.Magnitude() > 1e-12) {
    sample.normal.Normalize();
  }
  if (face.Orientation() == TopAbs_REVERSED) {
    sample.normal.Reverse();
  }
  return sample;
}

// Whether the material under the faces kept, where they still are, is still material, read
// nearest the faces removed first. The library was found to close a thin tube whose outer wall is
// deleted on its bore: a valid solid, the inside out of the part. Where a face was trimmed away
// nothing is read: a step whose wall is removed loses the material under the higher face.
bool keepsMaterial(BRepAlgoAPI_Defeaturing& maker, const TopoDS_Shape& input, const std::vector<TopoDS_Shape>& removed, const TopoDS_Shape& output) {
  TopTools_IndexedMapOfShape kept;
  TopExp::MapShapes(output, TopAbs_FACE, kept);
  TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
  TopExp::MapShapesAndAncestors(input, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
  TopTools_IndexedMapOfShape reached;
  for (const TopoDS_Shape& face : removed) {
    reached.Add(face);
  }
  Bnd_Box box;
  BRepBndLib::Add(input, box);
  const double step = 1e-4 * std::sqrt(box.SquareExtent());
  int left = 8;
  for (int rank = 1; rank <= reached.Extent() && left > 0; ++rank) {
    const TopoDS_Face face = TopoDS::Face(reached(rank));
    for (TopExp_Explorer edge(face, TopAbs_EDGE); edge.More(); edge.Next()) {
      if (edgeFaces.Contains(edge.Current())) {
        for (const TopoDS_Shape& next : edgeFaces.FindFromKey(edge.Current())) {
          reached.Add(next);
        }
      }
    }
    if (rank <= static_cast<int>(removed.size()) || (!kept.Contains(face) && maker.Modified(face).IsEmpty())) {
      continue;
    }
    // Where the face is still, in itself or in a face made of it.
    const auto stillAt = [&](const gp_Pnt& point) {
      if (kept.Contains(face)) {
        return true;
      }
      for (const TopoDS_Shape& image : maker.Modified(face)) {
        if (image.ShapeType() != TopAbs_FACE || !kept.Contains(image)) {
          continue;
        }
        const Handle(ShapeAnalysis_Surface) on = new ShapeAnalysis_Surface(BRep_Tool::Surface(TopoDS::Face(image)));
        const gp_Pnt2d uv = on->ValueOfUV(point, Precision::Confusion());
        if (on->Gap() < 1e-3 * step && BRepClass_FaceClassifier(TopoDS::Face(image), uv, 1e-9).State() == TopAbs_IN) {
          return true;
        }
      }
      return false;
    };
    double u0 = 0.0;
    double u1 = 0.0;
    double v0 = 0.0;
    double v1 = 0.0;
    BRepTools::UVBounds(face, u0, u1, v0, v1);
    const BRepAdaptor_Surface surface(face);
    for (const double f : {0.5, 0.3, 0.7, 0.1, 0.9}) {
      const gp_Pnt2d uv(u0 + (u1 - u0) * f, v0 + (v1 - v0) * 0.5);
      gp_Pnt point;
      gp_Vec du;
      gp_Vec dv;
      surface.D1(uv.X(), uv.Y(), point, du, dv);
      const gp_Vec normal = du.Crossed(dv);
      if (normal.Magnitude() < 1e-12 || BRepClass_FaceClassifier(face, uv, 1e-9).State() != TopAbs_IN) {
        continue;
      }
      if (!stillAt(point)) {
        break;
      }
      const gp_Pnt under = point.Translated((face.Orientation() == TopAbs_REVERSED ? step : -step) * normal.Normalized());
      if (BRepClass3d_SolidClassifier(input, under, 1e-7).State() == TopAbs_IN) {
        --left;
        if (BRepClass3d_SolidClassifier(output, under, 1e-7).State() != TopAbs_IN) {
          return false;
        }
      }
      break;
    }
  }
  return true;
}

// The removal's history can list among the images of a planar face another face of the body lying in
// its plane and facing the other way, which is the image of a face of its own. A face the removal keeps
// or extends never turns round: such an image is left to that face.
void inheritNamesKeepingSense(BRepAlgoAPI_Defeaturing& maker, const TopoDS_Shape& input, const std::vector<std::string>& names, FaceNaming& naming) {
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(input, TopAbs_FACE, faces);
  TopTools_IndexedMapOfShape made;
  TopExp::MapShapes(maker.Shape(), TopAbs_FACE, made);
  std::vector<std::vector<TopoDS_Shape>> images(static_cast<std::size_t>(faces.Extent()));
  TopTools_DataMapOfShapeInteger claims;
  for (int id = 1; id <= faces.Extent(); ++id) {
    if (maker.IsDeleted(faces(id))) {
      continue;
    }
    auto& own = images[static_cast<std::size_t>(id) - 1];
    own = facesOf(maker.Modified(faces(id)));
    if (own.empty()) {
      own.push_back(faces(id));
    }
    for (const TopoDS_Shape& image : own) {
      claims.Bind(image, claims.IsBound(image) ? claims.Find(image) + 1 : 1);
    }
  }
  // The history gives the images without the orientation they have in the solid.
  const auto turned = [&](const TopoDS_Face& source, const TopoDS_Shape& listed) {
    const int at = made.FindIndex(listed);
    if (at == 0 || claims.Find(listed) < 2) {
      return false;
    }
    const TopoDS_Face image = TopoDS::Face(made(at));
    const BRepAdaptor_Surface a(source);
    const BRepAdaptor_Surface b(image);
    return a.GetType() == GeomAbs_Plane && b.GetType() == GeomAbs_Plane &&
           outwardPlaneNormal(source, a.Plane()).Dot(outwardPlaneNormal(image, b.Plane())) < 0.0;
  };
  for (int id = 1; id <= faces.Extent(); ++id) {
    auto& own = images[static_cast<std::size_t>(id) - 1];
    std::erase_if(own, [&](const TopoDS_Shape& image) { return turned(TopoDS::Face(faces(id)), image); });
    naming.bind(own, names[static_cast<std::size_t>(id) - 1]);
  }
}

// Removes faces and lets the faces around them grow to close the wound.
// `deadline` is shared by the steps of one edit, none given starting a new one.
Combined removedByLibrary(const Combined& input, const std::vector<TopoDS_Shape>& faces, Handle(Deadline) deadline) {
  requireSolid(input.shape, "edited face by face");
  TopTools_IndexedMapOfShape all;
  TopExp::MapShapes(input.shape, TopAbs_FACE, all);
  if (static_cast<int>(faces.size()) >= all.Extent()) {
    throw std::invalid_argument("deleting every face leaves nothing of the body");
  }
  if (deadline.IsNull()) {
    deadline = clockOfEdit();
  }
  const char* cannot = "the faces cannot be deleted: the faces around them do not close the wound when they are extended";
  Combined output;
  {
    const timing::Stage stage("sync.defeature");
    traced("sync.defeature");
    output = offThread("removing the faces", [own = ownCopy(input.shape, faces), names = input.names, deadline, cannot] {
      BRepAlgoAPI_Defeaturing maker;
      maker.SetShape(own.shape);
      for (const TopoDS_Shape& face : own.faces) {
        maker.AddFaceToRemove(face);
      }
      maker.SetRunParallel(false);
      maker.SetToFillHistory(true);
      try {
        maker.Build(deadline->Start());
      } catch (const Standard_Failure& failure) {
        tracedFailure(failure);
        throw std::runtime_error(cannot);
      }
      if (deadline->expired()) {
        outOfTime("removing the faces");
      }
      if (!maker.IsDone() || maker.HasErrors() || maker.HasWarnings() || maker.Shape().IsNull() || solidsOf(maker.Shape()).empty()) {
        throw std::runtime_error(cannot);
      }
      Combined made{maker.Shape(), {}};
      TopTools_IndexedMapOfShape left;
      TopExp::MapShapes(made.shape, TopAbs_FACE, left);
      for (const TopoDS_Shape& face : own.faces) {
        if (left.Contains(face)) {
          throw std::runtime_error(cannot);
        }
      }
      if (!keepsMaterial(maker, own.shape, own.faces, made.shape)) {
        throw std::runtime_error(cannot);
      }
      FaceNaming naming;
      inheritNamesKeepingSense(maker, own.shape, names, naming);
      made.names = naming.inOrder(made.shape, "deleteFace:");
      return made;
    });
  }
  {
    const timing::Stage stage("sync.defeature.check");
    if (!soundShape(output.shape, true, "checking the body without the faces")) {
      throw std::runtime_error(cannot);
    }
  }
  return output;
}

Combined healedWithout(const Combined& input, const std::vector<TopoDS_Shape>& faces, Handle(Deadline) deadline = Handle(Deadline)()) {
  return remembered<Combined>("removal", input, faces, {}, [&] { return removedByLibrary(input, faces, deadline); });
}

// At `fraction` of the parameters of the edge, the middle by default.
gp_Vec outwardNormal(const TopoDS_Face& face, const TopoDS_Edge& edge, double fraction = 0.5) {
  double first = 0.0;
  double last = 0.0;
  const Handle(Geom2d_Curve) onSurface = BRep_Tool::CurveOnSurface(edge, face, first, last);
  if (onSurface.IsNull()) {
    throw std::runtime_error("an edge has no curve on its face");
  }
  const gp_Pnt2d at = onSurface->Value(first + (last - first) * fraction);
  gp_Pnt point;
  gp_Vec du;
  gp_Vec dv;
  // Unrestricted: a restricted adaptor reads the bounds of every edge of the face, and read for each
  // edge of a plate pierced by hundreds of holes it took four seconds per route of a move.
  BRepAdaptor_Surface(face, false).D1(at.X(), at.Y(), point, du, dv);
  gp_Vec normal = du.Crossed(dv);
  if (normal.Magnitude() < 1e-12) {
    return {};
  }
  normal.Normalize();
  return face.Orientation() == TopAbs_REVERSED ? -normal : normal;
}

gp_Pnt footOn(const gp_Ax1& axis, const gp_Pnt& point) {
  return axis.Location().Translated(gp_Vec(axis.Direction()) * gp_Vec(axis.Location(), point).Dot(gp_Vec(axis.Direction())));
}

// The radius a round face grows by when it moves outwards by one: 1 when it
// looks away from its axis or centre (a shaft), -1 when it looks at it (a
// hole), 0 for a face that has no such radius.
double radiusSense(const TopoDS_Face& face) {
  const BRepAdaptor_Surface surface(face);
  const Sample sample = middleOf(face);
  gp_Pnt centre;
  switch (surface.GetType()) {
    case GeomAbs_Cylinder:
      centre = footOn(surface.Cylinder().Axis(), sample.point);
      break;
    case GeomAbs_Sphere:
      centre = surface.Sphere().Location();
      break;
    case GeomAbs_Torus: {
      const gp_Torus torus = surface.Torus();
      const gp_Vec radial(footOn(torus.Axis(), sample.point), sample.point);
      if (radial.Magnitude() < 1e-12) {
        return 0.0;
      }
      centre = footOn(torus.Axis(), sample.point).Translated(radial.Normalized() * torus.MajorRadius());
      break;
    }
    default:
      return 0.0;
  }
  return gp_Vec(centre, sample.point).Dot(sample.normal) > 0.0 ? 1.0 : -1.0;
}

double roundRadius(const TopoDS_Face& face) {
  const BRepAdaptor_Surface surface(face);
  switch (surface.GetType()) {
    case GeomAbs_Cylinder:
      return surface.Cylinder().Radius();
    case GeomAbs_Sphere:
      return surface.Sphere().Radius();
    case GeomAbs_Torus:
      return surface.Torus().MinorRadius();
    default:
      return 0.0;
  }
}


struct PlaneOf {
  gp_Pnt point;
  gp_Dir normal;
};

std::optional<PlaneOf> planeOf(const TopoDS_Shape& face) {
  const BRepAdaptor_Surface surface(TopoDS::Face(face));
  if (surface.GetType() != GeomAbs_Plane) {
    return std::nullopt;
  }
  return PlaneOf{surface.Plane().Location(), outwardPlaneNormal(TopoDS::Face(face), surface.Plane())};
}

// Whether a face lies where another did once moved outwards by a distance:
// where it was when the distance is null. Only planes, cylinders, cones,
// spheres and tori can be told; any other surface is taken to be in place.
bool liesWhere(const TopoDS_Face& before, const TopoDS_Face& after, double distance) {
  const BRepAdaptor_Surface a(before);
  const BRepAdaptor_Surface b(after);
  if (a.GetType() != b.GetType()) {
    return true;
  }
  const double radius = roundRadius(before) + radiusSense(before) * distance;
  switch (a.GetType()) {
    case GeomAbs_Plane: {
      const gp_Dir normal = outwardPlaneNormal(before, a.Plane());
      return normal.IsEqual(outwardPlaneNormal(after, b.Plane()), sameAngle) &&
             std::abs(gp_Vec(a.Plane().Location(), b.Plane().Location()).Dot(gp_Vec(normal)) - distance) < sameLength;
    }
    case GeomAbs_Cylinder:
      return a.Cylinder().Axis().IsParallel(b.Cylinder().Axis(), sameAngle) &&
             footOn(a.Cylinder().Axis(), b.Cylinder().Location()).Distance(b.Cylinder().Location()) < sameLength &&
             std::abs(b.Cylinder().Radius() - radius) < sameLength;
    case GeomAbs_Sphere:
      return a.Sphere().Location().Distance(b.Sphere().Location()) < sameLength && std::abs(b.Sphere().Radius() - radius) < sameLength;
    case GeomAbs_Torus:
      return a.Torus().Axis().IsParallel(b.Torus().Axis(), sameAngle) && a.Torus().Location().Distance(b.Torus().Location()) < sameLength &&
             std::abs(a.Torus().MajorRadius() - b.Torus().MajorRadius()) < sameLength && std::abs(b.Torus().MinorRadius() - radius) < sameLength;
    case GeomAbs_Cone:
      return std::abs(distance) > 0.0 ||
             (a.Cone().Axis().IsParallel(b.Cone().Axis(), sameAngle) && a.Cone().Apex().Distance(b.Cone().Apex()) < sameLength &&
              std::abs(a.Cone().SemiAngle() - b.Cone().SemiAngle()) < sameAngle);
    default:
      return true;
  }
}

// Whether a name is that of a face or of one of the pieces it was cut into.
bool namesFaceOrPiece(const std::string& known, const std::string& name) {
  return known == name || known.starts_with(name + ";(") || known.starts_with(name + "#");
}

// An edit of some faces must leave every other face in the surface it had: the
// library can build a valid solid in which faces nobody asked for have moved.
// `sameType` also refuses a face that comes back as another kind of surface,
// which `liesWhere` cannot compare. A face named in `eitherSense` may come back
// in its plane facing the other way.
void requireInPlace(const Combined& before, const Combined& after, const std::set<std::string>& edited, bool sameType = false,
                    const std::set<std::string>& eitherSense = {}) {
  Step step("sync.inPlace", "checking the faces left in place");
  const auto samePlane = [](const TopoDS_Face& one, const TopoDS_Face& other) {
    const auto a = planeOf(one);
    const auto b = planeOf(other);
    return a && b && a->normal.IsParallel(b->normal, sameAngle) && std::abs(gp_Vec(a->point, b->point).Dot(gp_Vec(a->normal))) < sameLength;
  };
  TopTools_IndexedMapOfShape was;
  TopExp::MapShapes(before.shape, TopAbs_FACE, was);
  TopTools_IndexedMapOfShape is;
  TopExp::MapShapes(after.shape, TopAbs_FACE, is);
  for (int id = 1; id <= was.Extent(); ++id) {
    const std::string& name = before.names[static_cast<std::size_t>(id) - 1];
    if (edited.contains(name)) {
      continue;
    }
    for (int image = 1; image <= is.Extent(); ++image) {
      if (namesFaceOrPiece(after.names[static_cast<std::size_t>(image) - 1], name) &&
          ((sameType && BRepAdaptor_Surface(TopoDS::Face(was(id))).GetType() != BRepAdaptor_Surface(TopoDS::Face(is(image))).GetType()) ||
           !(liesWhere(TopoDS::Face(was(id)), TopoDS::Face(is(image)), 0.0) ||
             (eitherSense.contains(name) && samePlane(TopoDS::Face(was(id)), TopoDS::Face(is(image))))))) {
        throw std::runtime_error("the faces cannot be moved alone: the face " + name +
                                 ", which was not selected, would move with them");
      }
    }
  }
  step.done();
}

struct Blend {
  TopoDS_Shape face;
  std::string name;
  double radius = 0.0;
  // The two faces the blend runs into tangentially.
  std::array<std::string, 2> supports;
  // It rounds an edge off rather than filling a corner.
  bool convex = false;
  // The patch where blends of one radius meet at a vertex: it has no edge of its own to rebuild,
  // the fillet builder makes it again with the blends around it, which it is named after.
  bool corner = false;
  std::set<std::string> touching;
  // When not empty, the faces each side of a blend split in pieces (`chainSides`), in place of `supports`.
  std::array<std::set<std::string>, 2> sides;
  // A side is several faces, split along the blend: it is rebuilt on every edge between its sides.
  bool grouped = false;
};

// The section of a free-form face one way across it, sampled on isolines: a blend as other modelers
// export it, a B-spline or a swept surface whose isolines one way are circular arcs. `radius` is
// that of the arcs when they all have one; `variable` when they are arcs of radii that differ.
struct ArcSection {
  double radius = 0.0;
  bool variable = false;
  bool convex = false;
};

std::optional<std::pair<gp_Pnt, double>> circleThrough(const gp_Pnt& a, const gp_Pnt& b, const gp_Pnt& c) {
  const gp_Vec ab(a, b);
  const gp_Vec ac(a, c);
  const gp_Vec normal = ab.Crossed(ac);
  if (!(normal.Magnitude() > 1e-3 * ab.Magnitude() * ac.Magnitude())) {
    return std::nullopt;
  }
  const gp_Vec toCentre = (normal.Crossed(ab) * ac.SquareMagnitude() + ac.Crossed(normal) * ab.SquareMagnitude()) / (2.0 * normal.SquareMagnitude());
  return std::make_pair(a.Translated(toCentre), toCentre.Magnitude());
}

ArcSection arcSection(const TopoDS_Face& face) {
  const BRepAdaptor_Surface surface(face);
  double u0 = 0.0;
  double u1 = 0.0;
  double v0 = 0.0;
  double v1 = 0.0;
  BRepTools::UVBounds(face, u0, u1, v0, v1);
  if (!(u1 - u0 > 1e-12 && v1 - v0 > 1e-12)) {
    return {};
  }
  constexpr int samples = 9;
  // In millimetres: a tolerance relative to the radius would let large conics and gentle cambers pass.
  const double fit = std::max(1e-3, BRep_Tool::Tolerance(face));
  struct Way {
    bool arcs = true;
    double low = std::numeric_limits<double>::max();
    double high = 0.0;
    std::optional<bool> convex;
  };
  const auto read = [&](bool alongV) {
    Way way;
    for (const double station : {0.15, 0.5, 0.85}) {
      std::array<gp_Pnt, samples> points;
      for (int k = 0; k < samples; ++k) {
        const double across = 0.02 + 0.96 * k / (samples - 1);
        points[k] = alongV ? surface.Value(u0 + (u1 - u0) * station, v0 + (v1 - v0) * across)
                           : surface.Value(u0 + (u1 - u0) * across, v0 + (v1 - v0) * station);
      }
      const auto circle = circleThrough(points.front(), points[samples / 2], points.back());
      if (!circle) {
        way.arcs = false;
        return way;
      }
      const auto& [centre, radius] = *circle;
      const gp_Dir plane = gp_Vec(points.front(), points[samples / 2]).Crossed(gp_Vec(points.front(), points.back()));
      const double tolerance = fit;
      // Under twenty degrees of arc a fit cannot tell a circle from a conic or a cambered panel.
      if (points.front().Distance(points.back()) < 0.347 * radius ||
          std::any_of(points.begin(), points.end(), [&](const gp_Pnt& point) {
            return std::abs(point.Distance(centre) - radius) > tolerance || std::abs(gp_Vec(centre, point).Dot(gp_Vec(plane))) > tolerance;
          })) {
        way.arcs = false;
        return way;
      }
      way.low = std::min(way.low, radius);
      way.high = std::max(way.high, radius);
      if (station == 0.5) {
        const double u = alongV ? u0 + (u1 - u0) * station : u0 + (u1 - u0) * 0.5;
        const double v = alongV ? v0 + (v1 - v0) * 0.5 : v0 + (v1 - v0) * station;
        gp_Pnt point;
        gp_Vec du;
        gp_Vec dv;
        surface.D1(u, v, point, du, dv);
        const gp_Vec normal = face.Orientation() == TopAbs_REVERSED ? dv.Crossed(du) : du.Crossed(dv);
        way.convex = gp_Vec(centre, point).Dot(normal) > 0.0;
      }
    }
    return way;
  };
  const auto constant = [&](const Way& way) { return way.arcs && way.high - way.low <= fit; };
  const Way acrossU = read(false);
  const Way acrossV = read(true);
  // Arcs of one radius both ways are a sphere, the corner where blends meet.
  if (constant(acrossU) && constant(acrossV)) {
    return {};
  }
  for (const Way& way : {acrossU, acrossV}) {
    if (constant(way)) {
      return {0.5 * (way.low + way.high), false, way.convex.value_or(false)};
    }
  }
  return {0.0, acrossU.arcs || acrossV.arcs, false};
}

// `imported`: a free-form face is also read by its section, as a blend named by the user is.
double blendRadius(const TopoDS_Shape& face, bool imported = false) {
  const BRepAdaptor_Surface surface(TopoDS::Face(face));
  if (surface.GetType() == GeomAbs_Cylinder) {
    return surface.Cylinder().Radius();
  }
  if (surface.GetType() == GeomAbs_Torus) {
    return surface.Torus().MinorRadius();
  }
  if (imported && surface.GetType() != GeomAbs_Plane && surface.GetType() != GeomAbs_Cone && surface.GetType() != GeomAbs_Sphere) {
    return arcSection(TopoDS::Face(face)).radius;
  }
  return 0.0;
}

bool sameRadius(double one, double other, bool imported) {
  return std::abs(one - other) < (imported ? std::max(1e-5, 1e-3 * std::max(one, other)) : 1e-7);
}

// The faces that meet a face tangentially along an edge.
std::vector<TopoDS_Shape> tangentNeighbours(const TopoDS_Shape& face, const TopTools_IndexedDataMapOfShapeListOfShape& edgeFaces,
                                            double angle = tangentAngle) {
  std::vector<TopoDS_Shape> found;
  for (TopExp_Explorer edge(face, TopAbs_EDGE); edge.More(); edge.Next()) {
    const TopoDS_Edge current = TopoDS::Edge(edge.Current());
    if (BRep_Tool::Degenerated(current) || !edgeFaces.Contains(current)) {
      continue;
    }
    for (const TopoDS_Shape& other : edgeFaces.FindFromKey(current)) {
      if (other.IsSame(face)) {
        continue;
      }
      const gp_Vec here = outwardNormal(TopoDS::Face(face), current);
      const gp_Vec there = outwardNormal(TopoDS::Face(other), current);
      if (here.Magnitude() > 0.5 && there.Magnitude() > 0.5 && here.Angle(there) < angle &&
          std::none_of(found.begin(), found.end(), [&](const TopoDS_Shape& known) { return known.IsSame(other); })) {
        found.push_back(other);
      }
    }
  }
  return found;
}

// Whether a cylinder runs into a cylinder along its axis that lies inside it, tangent from within: the
// arc of a profile beside a smaller round, since the ball of a blend never holds the face it rolls on.
bool wrapsRound(const TopoDS_Shape& face, const TopoDS_Shape& support) {
  const BRepAdaptor_Surface one(TopoDS::Face(face));
  const BRepAdaptor_Surface other(TopoDS::Face(support));
  if (one.GetType() != GeomAbs_Cylinder || other.GetType() != GeomAbs_Cylinder) {
    return false;
  }
  const gp_Cylinder outer = one.Cylinder();
  const gp_Cylinder inner = other.Cylinder();
  if (!outer.Axis().Direction().IsParallel(inner.Axis().Direction(), importedTangentAngle) || !(inner.Radius() < outer.Radius())) {
    return false;
  }
  const double apart = gp_Lin(outer.Axis()).Distance(inner.Location());
  return std::abs(apart - (outer.Radius() - inner.Radius())) < std::max(1e-5, 1e-3 * outer.Radius());
}

// The blends among the faces given, each with the faces it joins, taken with
// the blends of the same radius that continue them tangentially: one stretch
// of a blend cannot change without the rest. A face that is not a blend of
// constant radius between two faces is refused when `strict`, left out otherwise.
// `imported`: tangency and radii are read to an exporter's tolerance, free-form faces by their section.
// `splitSides`: faces touching along an edge make one side, as a face split along the blend does.
std::vector<Blend> blendsAmong(const Combined& input, const std::vector<TopoDS_Shape>& given, bool strict, bool imported = false,
                               bool splitSides = false) {
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(input.shape, TopAbs_FACE, faces);
  TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
  TopExp::MapShapesAndAncestors(input.shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
  const auto nameOf = [&](const TopoDS_Shape& face) { return input.names[static_cast<std::size_t>(faces.FindIndex(face)) - 1]; };
  TopTools_DataMapOfShapeReal radii;
  const auto radiusOf = [&](const TopoDS_Shape& face) {
    if (!radii.IsBound(face)) {
      radii.Bind(face, blendRadius(face, imported));
    }
    return radii.Find(face);
  };
  const auto same = [&](double one, double other) { return sameRadius(one, other, imported); };
  const auto neighbours = [&](const TopoDS_Shape& face) { return tangentNeighbours(face, edgeFaces, imported ? importedTangentAngle : tangentAngle); };
  const auto touching = [&](const TopoDS_Shape& one, const TopoDS_Shape& other) {
    for (TopExp_Explorer edge(one, TopAbs_EDGE); edge.More(); edge.Next()) {
      if (!BRep_Tool::Degenerated(TopoDS::Edge(edge.Current())) && edgeFaces.Contains(edge.Current())) {
        for (const TopoDS_Shape& face : edgeFaces.FindFromKey(edge.Current())) {
          if (face.IsSame(other)) {
            return true;
          }
        }
      }
    }
    return false;
  };
  // Whether an edge of a cylinder or a torus is one of its sections, an arc round the axis of a
  // cylinder or in the plane of the axis of a torus: across it a face continues the round or ends it,
  // a face rounding the end of a boss or of a hole, and is no face the round joins.
  const auto alongSection = [&](const TopoDS_Shape& face, const TopoDS_Edge& edge) {
    const BRepAdaptor_Surface surface(TopoDS::Face(face));
    if (surface.GetType() != GeomAbs_Cylinder && surface.GetType() != GeomAbs_Torus) {
      return false;
    }
    const BRepAdaptor_Curve curve(edge);
    gp_Pnt point;
    gp_Vec tangent;
    curve.D1((curve.FirstParameter() + curve.LastParameter()) / 2.0, point, tangent);
    if (tangent.Magnitude() < 1e-12) {
      return false;
    }
    const gp_Ax1 axis = surface.GetType() == GeomAbs_Cylinder ? surface.Cylinder().Axis() : surface.Torus().Axis();
    const gp_Vec along(axis.Direction());
    if (surface.GetType() == GeomAbs_Cylinder) {
      return std::abs(tangent.Normalized().Dot(along)) < 1e-3;
    }
    const gp_Vec radial = gp_Vec(axis.Location(), point) - along * gp_Vec(axis.Location(), point).Dot(along);
    if (radial.Magnitude() < 1e-9) {
      return false;
    }
    return std::abs(tangent.Normalized().Dot(along.Crossed(radial).Normalized())) < 1e-3;
  };
  // The faces a round runs into along its length, not across its sections.
  const auto alongside = [&](const TopoDS_Shape& face) {
    std::vector<TopoDS_Shape> found = neighbours(face);
    if (!splitSides) {
      return found;
    }
    std::erase_if(found, [&](const TopoDS_Shape& other) {
      for (TopExp_Explorer edge(face, TopAbs_EDGE); edge.More(); edge.Next()) {
        const TopoDS_Edge current = TopoDS::Edge(edge.Current());
        if (BRep_Tool::Degenerated(current) || !edgeFaces.Contains(current)) {
          continue;
        }
        for (const TopoDS_Shape& one : edgeFaces.FindFromKey(current)) {
          if (one.IsSame(other) && !alongSection(face, current)) {
            return false;
          }
        }
      }
      return true;
    });
    return found;
  };
  // The faces a blend runs into, in sides of faces that touch one another; two faces are two sides.
  const auto sidesOf = [&](const std::vector<TopoDS_Shape>& supports) {
    std::vector<std::vector<TopoDS_Shape>> sides;
    if (supports.size() == 2 || !splitSides) {
      for (const TopoDS_Shape& support : supports) {
        sides.push_back({support});
      }
      return sides;
    }
    for (const TopoDS_Shape& support : supports) {
      std::vector<std::size_t> joined;
      for (std::size_t k = 0; k < sides.size(); ++k) {
        if (std::any_of(sides[k].begin(), sides[k].end(), [&](const TopoDS_Shape& known) { return touching(known, support); })) {
          joined.push_back(k);
        }
      }
      if (joined.empty()) {
        sides.push_back({support});
        continue;
      }
      sides[joined.front()].push_back(support);
      for (auto k = joined.rbegin(); k + 1 != joined.rend(); ++k) {
        sides[joined.front()].insert(sides[joined.front()].end(), sides[*k].begin(), sides[*k].end());
        sides.erase(sides.begin() + static_cast<std::ptrdiff_t>(*k));
      }
    }
    return sides;
  };

  // A face only blends of one radius meet, all tangentially, is the corner where they meet.
  const auto cornerOf = [&](const TopoDS_Shape& face, double radius) {
    if (planeOf(face) || radiusOf(face) > 0.0) {
      return false;
    }
    TopTools_MapOfShape around;
    for (TopExp_Explorer edge(face, TopAbs_EDGE); edge.More(); edge.Next()) {
      if (BRep_Tool::Degenerated(TopoDS::Edge(edge.Current())) || !edgeFaces.Contains(edge.Current())) {
        continue;
      }
      for (const TopoDS_Shape& other : edgeFaces.FindFromKey(edge.Current())) {
        if (other.IsSame(face)) {
          continue;
        }
        if (!same(radiusOf(other), radius)) {
          return false;
        }
        around.Add(other);
      }
    }
    return around.Extent() >= 2 && static_cast<int>(neighbours(face).size()) == around.Extent();
  };
  std::vector<TopoDS_Shape> members;
  std::vector<std::pair<TopoDS_Shape, double>> corners;
  TopTools_MapOfShape taken;
  std::vector<TopoDS_Shape> pending = given;
  while (!pending.empty()) {
    const TopoDS_Shape face = pending.back();
    pending.pop_back();
    if (taken.Contains(face)) {
      continue;
    }
    const double radius = radiusOf(face);
    if (!(radius > 0.0)) {
      // Round in section with radii that change, but a blend only between two faces: a cone is not one.
      if (strict && imported && arcSection(TopoDS::Face(face)).variable && neighbours(face).size() >= 2) {
        throw std::runtime_error("the face " + nameOf(face) + " is a blend of variable radius: only a blend of constant radius can be resized");
      }
      if (strict) {
        throw std::runtime_error("the face " + nameOf(face) + " is not a blend of constant radius: its section is not a circular arc");
      }
      continue;
    }
    taken.Add(face);
    members.push_back(face);
    for (const TopoDS_Shape& next : neighbours(face)) {
      // Blends meeting at a corner are removed and rebuilt together with it.
      if (!taken.Contains(next) && cornerOf(next, radius)) {
        taken.Add(next);
        corners.emplace_back(next, radius);
        for (const TopoDS_Shape& beyond : neighbours(next)) {
          pending.push_back(beyond);
        }
        continue;
      }
      if (!taken.Contains(next) && same(radiusOf(next), radius)) {
        // A neighbour of the same radius continues the blend only if it is itself between two other faces.
        std::vector<TopoDS_Shape> others;
        for (const TopoDS_Shape& around : alongside(next)) {
          if (!same(radiusOf(around), radius) && !cornerOf(around, radius)) {
            others.push_back(around);
          }
        }
        if (sidesOf(others).size() == 2) {
          pending.push_back(next);
        }
      }
    }
  }
  std::vector<Blend> blends;
  for (const TopoDS_Shape& face : members) {
    Blend blend{face, nameOf(face), radiusOf(face), {}};
    std::vector<TopoDS_Shape> supports;
    for (const TopoDS_Shape& around : alongside(face)) {
      if (!taken.Contains(around)) {
        supports.push_back(around);
      }
    }
    const auto sides = sidesOf(supports);
    if (sides.size() != 2) {
      if (strict) {
        throw std::runtime_error("the face " + blend.name + " is not a blend: it does not run tangentially into two faces but into " +
                                 (supports.empty() ? std::string("none") : std::to_string(supports.size())) +
                                 (supports.size() > 2 && splitSides ? " that make " + std::to_string(sides.size()) + " sides" : std::string()));
      }
      continue;
    }
    if (imported && std::any_of(supports.begin(), supports.end(), [&](const TopoDS_Shape& support) { return wrapsRound(face, support); })) {
      if (strict) {
        throw std::runtime_error("the face " + blend.name + " is not a blend: it wraps round a face it runs into");
      }
      continue;
    }
    blend.supports = {nameOf(sides[0].front()), nameOf(sides[1].front())};
    if (supports.size() > 2) {
      blend.grouped = true;
      for (std::size_t k = 0; k < 2; ++k) {
        for (const TopoDS_Shape& support : sides[k]) {
          blend.sides[k].insert(nameOf(support));
        }
      }
    }
    const double sense = radiusSense(TopoDS::Face(face));
    blend.convex = sense != 0.0 ? sense > 0.0 : arcSection(TopoDS::Face(face)).convex;
    blends.push_back(std::move(blend));
  }
  for (const auto& [face, radius] : corners) {
    Blend corner{face, nameOf(face), radius, {}};
    corner.corner = true;
    for (const TopoDS_Shape& around : neighbours(face)) {
      corner.touching.insert(nameOf(around));
    }
    blends.push_back(std::move(corner));
  }
  return blends;
}

// The pieces of a blend split where the faces it joins are split are rebuilt as one: their removal
// may merge the faces each side under the name of any piece's support. Each piece takes, side by
// side, the supports of the pieces it continues, a support going with the side whose faces it touches.
void chainSides(const Combined& input, std::vector<Blend>& blends) {
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(input.shape, TopAbs_FACE, faces);
  TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
  TopExp::MapShapesAndAncestors(input.shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
  std::map<std::string, TopoDS_Shape> named;
  for (int id = 1; id <= faces.Extent(); ++id) {
    named.emplace(input.names[static_cast<std::size_t>(id) - 1], faces(id));
  }
  const auto touch = [&](const TopoDS_Shape& one, const TopoDS_Shape& other) {
    for (TopExp_Explorer edge(one, TopAbs_EDGE); edge.More(); edge.Next()) {
      if (edgeFaces.Contains(edge.Current())) {
        for (const TopoDS_Shape& face : edgeFaces.FindFromKey(edge.Current())) {
          if (face.IsSame(other)) {
            return true;
          }
        }
      }
    }
    return false;
  };
  const auto near = [&](const std::set<std::string>& one, const std::set<std::string>& other) {
    return std::any_of(one.begin(), one.end(), [&](const std::string& a) {
      return std::any_of(other.begin(), other.end(), [&](const std::string& b) {
        return a == b || (named.contains(a) && named.contains(b) && touch(named.at(a), named.at(b)));
      });
    });
  };
  std::vector<Blend*> pieces;
  for (Blend& blend : blends) {
    if (!blend.corner) {
      if (blend.sides[0].empty()) {
        blend.sides = {std::set<std::string>{blend.supports[0]}, std::set<std::string>{blend.supports[1]}};
      }
      pieces.push_back(&blend);
    }
  }
  for (bool grown = true; grown;) {
    grown = false;
    for (Blend* one : pieces) {
      for (const Blend* other : pieces) {
        if (one == other || !sameRadius(one->radius, other->radius, true) || !touch(one->face, other->face)) {
          continue;
        }
        for (std::set<std::string>& side : one->sides) {
          for (const std::set<std::string>& across : other->sides) {
            const std::size_t before = side.size();
            if (near(side, across)) {
              side.insert(across.begin(), across.end());
            }
            grown = grown || side.size() != before;
          }
        }
      }
    }
  }
  for (Blend* piece : pieces) {
    // A side that took the faces of the other is not a blend between two sides any more.
    if (std::any_of(piece->sides[0].begin(), piece->sides[0].end(), [&](const std::string& name) { return piece->sides[1].contains(name); })) {
      piece->sides = {};
      piece->grouped = false;
    }
  }
}

// The blends given and those that touch them, and so on. Where two blends meet
// at a corner, the end of the one is an edge that runs smoothly into the edge
// the other leaves when it is removed: rebuilt alone, that blend would follow
// it round the corner. They are removed and rebuilt together.
std::vector<Blend> withBlendsTouching(const Combined& input, std::vector<Blend> blends, bool imported = false, bool splitSides = false) {
  TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
  TopExp::MapShapesAndAncestors(input.shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
  TopTools_MapOfShape taken;
  for (const Blend& blend : blends) {
    taken.Add(blend.face);
  }
  for (std::size_t k = 0; k < blends.size(); ++k) {
    const TopoDS_Shape face = blends[k].face;
    for (TopExp_Explorer edge(face, TopAbs_EDGE); edge.More(); edge.Next()) {
      if (!edgeFaces.Contains(edge.Current())) {
        continue;
      }
      for (const TopoDS_Shape& other : edgeFaces.FindFromKey(edge.Current())) {
        if (taken.Contains(other) || !(blendRadius(other, imported) > 0.0)) {
          continue;
        }
        for (Blend& more : blendsAmong(input, {other}, false, imported, splitSides)) {
          if (taken.Add(more.face)) {
            blends.push_back(std::move(more));
          }
        }
      }
    }
  }
  return blends;
}

// The blends of constant radius that run tangentially into faces, which are
// not among those faces, with the blends that touch them.
std::vector<Blend> blendsAround(const Combined& input, const std::vector<TopoDS_Shape>& region, bool imported = false) {
  traced("sync.blendsAround");
  TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
  TopExp::MapShapesAndAncestors(input.shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
  const auto inRegion = [&](const TopoDS_Shape& face) {
    return std::any_of(region.begin(), region.end(), [&](const TopoDS_Shape& member) { return member.IsSame(face); });
  };
  std::vector<TopoDS_Shape> around;
  for (const TopoDS_Shape& face : region) {
    for (const TopoDS_Shape& neighbour : tangentNeighbours(face, edgeFaces, imported ? importedTangentAngle : tangentAngle)) {
      if (!inRegion(neighbour) && blendRadius(neighbour, imported) > 0.0) {
        around.push_back(neighbour);
      }
    }
  }
  if (around.empty()) {
    return {};
  }
  std::vector<Blend> blends = withBlendsTouching(input, blendsAmong(input, around, false, imported), imported);
  std::erase_if(blends, [&](const Blend& blend) { return inRegion(blend.face); });
  return blends;
}

// Whether the edge two faces share is convex: from the edge, the first face runs below the second,
// against its outward normal. Seen from outside, a face lies on the left of its edges as they run in
// it, so the way into it is its normal crossed with the edge. Read on the faces alone: a solid
// classifier near the edge was found to answer wrongly on the bodies a move leaves. Read at a few
// points inside the edge, which must agree: none when they do not, or where the faces are tangent.
std::optional<bool> convexEdge(const TopoDS_Edge& edge, const TopoDS_Face& one, const TopoDS_Face& other) {
  std::optional<TopAbs_Orientation> sense;
  for (TopExp_Explorer it(one, TopAbs_EDGE); it.More(); it.Next()) {
    if (it.Current().IsSame(edge)) {
      if (sense && *sense != it.Current().Orientation()) {
        return std::nullopt;
      }
      sense = it.Current().Orientation();
    }
  }
  if (!sense) {
    return std::nullopt;
  }
  const BRepAdaptor_Curve curve(edge);
  int convexSamples = 0;
  int samples = 0;
  for (const double fraction : {0.2, 0.4, 0.6, 0.8}) {
    gp_Pnt point;
    gp_Vec along;
    curve.D1(curve.FirstParameter() + (curve.LastParameter() - curve.FirstParameter()) * fraction, point, along);
    if (along.Magnitude() < 1e-12) {
      return std::nullopt;
    }
    along.Normalize();
    if (*sense == TopAbs_REVERSED) {
      along.Reverse();
    }
    const double side = outwardNormal(one, edge, fraction).Crossed(along).Dot(outwardNormal(other, edge, fraction));
    if (std::abs(side) < 1e-6) {
      return std::nullopt;
    }
    ++samples;
    convexSamples += side < 0.0 ? 1 : 0;
  }
  if (convexSamples != 0 && convexSamples != samples) {
    return std::nullopt;
  }
  return convexSamples == samples;
}

// A rebuild the fillet builder refused or left invalid, which a repaired body or a chain at a time may still build.
struct BlendRefused : std::runtime_error {
  using std::runtime_error::runtime_error;
};

// Why the builder gave up on the blends rebuilt, said of the first blend of a faulty contour.
std::string reblendFailure(const BRepFilletAPI_MakeFillet& maker, const std::vector<std::pair<TopoDS_Edge, std::string>>& rebuilt) {
  for (int k = 1; k <= maker.NbFaultyContours(); ++k) {
    const int contour = maker.FaultyContour(k);
    std::string name = rebuilt.front().second;
    for (int rank = 1; rank <= maker.NbEdges(contour); ++rank) {
      const auto known = std::find_if(rebuilt.begin(), rebuilt.end(), [&](const auto& one) { return one.first.IsSame(maker.Edge(contour, rank)); });
      if (known != rebuilt.end()) {
        name = known->second;
        break;
      }
    }
    switch (maker.StripeStatus(contour)) {
      case ChFiDS_StartsolFailure:
        return "the blend " + name + " could not be rebuilt with its radius: no blend of it fits between the faces of its new edge";
      case ChFiDS_WalkingFailure:
        return "the blend " + name + " could not be rebuilt with its radius: it cannot follow the faces along the whole of its new edge";
      case ChFiDS_TwistedSurface:
        return "the blend " + name + " could not be rebuilt with its radius: it would fold on itself";
      default:
        break;
    }
  }
  if (maker.NbFaultyVertices() > 0) {
    return "the blend " + rebuilt.front().second + " could not be rebuilt with its radius where its new edges meet at a vertex";
  }
  return "the blend " + rebuilt.front().second + " could not be rebuilt with its radius";
}

// Blends rebuilt on the sharp edges their removal left, each with its radius and under its name;
// `original` is the body before the removal, whose edges are left alone. A blend whose faces no longer
// meet along an edge of its sense is refused, or goes into `dropped` when given; one whose edge's
// sense cannot be told is refused. `repaired`: built on a copy whose edges around the new ones agree
// with their faces, as the second try of Edge Blend does on imported edges.
Combined reblendedOnce(const Combined& input, const std::vector<Blend>& blends, const Combined& original, std::vector<std::string>* dropped,
                       bool repaired) {
  traced("sync.route.reblend");
  const EdgesAt sharp(original);
  // The fillet is built off the thread, on a copy, which keeps the faces in their order and so
  // their names.
  const TopoDS_Shape own = copied(input.shape, true);
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(own, TopAbs_FACE, faces);
  TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
  TopExp::MapShapesAndAncestors(own, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
  std::vector<std::pair<TopoDS_Edge, std::string>> rebuilt;
  std::vector<double> radii;
  for (const Blend& blend : blends) {
    if (blend.corner) {
      continue;
    }
    bool found = false;
    // The sides of a split blend are read only where its own supports no longer meet.
    for (const bool bySides : {false, true}) {
      if (found || (bySides && blend.sides[0].empty())) {
        break;
      }
      if (!bySides && blend.grouped) {
        continue;
      }
      for (int id = 1; id <= edgeFaces.Extent(); ++id) {
        const TopoDS_Edge edge = TopoDS::Edge(edgeFaces.FindKey(id));
        if (edgeFaces(id).Extent() != 2 || BRep_Tool::Degenerated(edge)) {
          continue;
        }
        const std::string& one = input.names[static_cast<std::size_t>(faces.FindIndex(edgeFaces(id).First())) - 1];
        const std::string& other = input.names[static_cast<std::size_t>(faces.FindIndex(edgeFaces(id).Last())) - 1];
        if (sharp.holds(edge, one, other)) {
          continue;
        }
        const bool joins = !bySides ? (one == blend.supports[0] && other == blend.supports[1]) || (one == blend.supports[1] && other == blend.supports[0])
                                    : (blend.sides[0].contains(one) && blend.sides[1].contains(other)) || (blend.sides[1].contains(one) && blend.sides[0].contains(other));
        if (!joins) {
          continue;
        }
        const std::optional<bool> convex = convexEdge(edge, TopoDS::Face(edgeFaces(id).First()), TopoDS::Face(edgeFaces(id).Last()));
        if (!convex) {
          throw std::runtime_error("the blend " + blend.name + " cannot be rebuilt: whether the faces it joined meet in a convex or a concave edge cannot be told");
        }
        if (*convex != blend.convex) {
          continue;
        }
        found = true;
        if (std::none_of(rebuilt.begin(), rebuilt.end(), [&](const auto& known) { return known.first.IsSame(edge); })) {
          rebuilt.emplace_back(edge, blend.name);
          radii.push_back(blend.radius);
        }
      }
    }
    if (!found) {
      if (dropped == nullptr) {
        throw std::runtime_error("the blend " + blend.name + " cannot be rebuilt: the faces it joined no longer meet along an edge");
      }
      dropped->push_back(blend.name);
    }
  }
  if (rebuilt.empty()) {
    return input;
  }
  TopoDS_Shape base = own;
  std::optional<double> walking;
  if (repaired) {
    TopTools_IndexedMapOfShape ownEdges;
    TopExp::MapShapes(own, TopAbs_EDGE, ownEdges);
    std::set<int> around;
    for (const auto& [edge, name] : rebuilt) {
      for (const TopoDS_Shape& face : edgeFaces.FindFromKey(edge)) {
        for (TopExp_Explorer it(face, TopAbs_EDGE); it.More(); it.Next()) {
          around.insert(ownEdges.FindIndex(it.Current()));
        }
      }
    }
    const std::vector<int> ranks(around.begin(), around.end());
    base = detail::withEdgesRepaired(own, ranks);
    TopTools_IndexedMapOfShape baseEdges;
    TopExp::MapShapes(base, TopAbs_EDGE, baseEdges);
    for (auto& [edge, name] : rebuilt) {
      edge = TopoDS::Edge(baseEdges(ownEdges.FindIndex(edge)));
    }
    walking = detail::walkingTolerance(base, ranks);
  }
  const auto made = std::make_shared<BRepFilletAPI_MakeFillet>(base);
  BRepFilletAPI_MakeFillet& maker = *made;
  if (walking) {
    maker.SetParams(1e-2, *walking, 1e-5, *walking, 1e-5, 1e-3);
  }
  for (std::size_t k = 0; k < rebuilt.size(); ++k) {
    maker.Add(radii[k], rebuilt[k].first);
  }
  // The library carries a blend along every edge that continues its edge
  // smoothly, whatever faces that edge separates: the end of a neighbouring
  // blend, then a sharp edge of the body, which nobody asked to round.
  for (int contour = 1; contour <= maker.NbContours(); ++contour) {
    for (int rank = 1; rank <= maker.NbEdges(contour); ++rank) {
      const TopoDS_Edge& followed = maker.Edge(contour, rank);
      const auto known = std::find_if(rebuilt.begin(), rebuilt.end(), [&](const auto& one) { return one.first.IsSame(followed); });
      if (known == rebuilt.end()) {
        throw std::runtime_error("a blend cannot be rebuilt alone: its edge runs smoothly into an edge of the body that is not blended, which the new blend would round too");
      }
    }
  }
  bool built = false;
  {
    const timing::Stage stage("sync.fillet");
    built = offThread("rebuilding the blends", [made] {
      made->Build();
      return made->IsDone();
    });
  }
  if (!built) {
    throw BlendRefused(reblendFailure(maker, rebuilt));
  }
  Combined output{maker.Shape(), {}};
  {
    const timing::Stage stage("sync.fillet.check");
    if (!soundShape(output.shape, false, "checking the blends rebuilt")) {
      throw BlendRefused("the blend " + rebuilt.front().second + " rebuilt with its radius leaves an invalid solid");
    }
  }
  FaceNaming naming;
  inheritNames(maker, base, input.names, naming);
  for (const auto& [edge, name] : rebuilt) {
    naming.bind(facesOf(maker.Generated(edge)), name);
  }
  // A corner made again is known by the blends it touches.
  TopTools_IndexedDataMapOfShapeListOfShape madeEdgeFaces;
  TopExp::MapShapesAndAncestors(output.shape, TopAbs_EDGE, TopAbs_FACE, madeEdgeFaces);
  for (TopExp_Explorer made(output.shape, TopAbs_FACE); made.More(); made.Next()) {
    if (naming.names.IsBound(made.Current())) {
      continue;
    }
    std::set<std::string> touching;
    for (const TopoDS_Shape& around : tangentNeighbours(made.Current(), madeEdgeFaces)) {
      if (naming.names.IsBound(around)) {
        touching.insert(naming.names.Find(around));
      }
    }
    const auto corner = std::find_if(blends.begin(), blends.end(), [&](const Blend& blend) { return blend.corner && blend.touching == touching; });
    if (corner != blends.end()) {
      naming.bind({made.Current()}, corner->name);
    }
  }
  bindRemaining(output.shape, "reblend:corner", naming);
  output.names = naming.inOrder(output.shape, "reblend:");
  return output;
}

// The blends in chains that touch one another: a chain is rebuilt by one fillet, which makes its
// corners again.
std::vector<std::vector<Blend>> blendChains(const std::vector<Blend>& blends) {
  std::vector<std::size_t> chainOf(blends.size());
  std::iota(chainOf.begin(), chainOf.end(), std::size_t{0});
  const auto root = [&](std::size_t k) {
    while (chainOf[k] != k) {
      k = chainOf[k] = chainOf[chainOf[k]];
    }
    return k;
  };
  for (std::size_t k = 0; k < blends.size(); ++k) {
    for (std::size_t other = 0; other < blends.size(); ++other) {
      if (blends[k].touching.contains(blends[other].name) || blends[other].touching.contains(blends[k].name)) {
        chainOf[root(k)] = root(other);
      }
    }
  }
  std::map<std::size_t, std::vector<Blend>> chains;
  for (std::size_t k = 0; k < blends.size(); ++k) {
    chains[root(k)].push_back(blends[k]);
  }
  std::vector<std::vector<Blend>> out;
  out.reserve(chains.size());
  for (auto& [key, chain] : chains) {
    out.push_back(std::move(chain));
  }
  return out;
}

// Blends rebuilt on the sharp edges their removal left: all at once, then on edges repaired, then a
// chain at a time, each on the body as it is and then repaired. The first reason the builder gave is
// the one said.
Combined reblended(const Combined& input, const std::vector<Blend>& blends, const Combined& original,
                   std::vector<std::string>* dropped = nullptr) {
  const std::size_t droppedBefore = dropped != nullptr ? dropped->size() : 0;
  const auto tried = [&](auto&& build) -> std::optional<Combined> {
    if (dropped != nullptr) {
      dropped->resize(droppedBefore);
    }
    try {
      return build();
    } catch (const TooLong&) {
      throw;
    } catch (const std::runtime_error&) {
      return std::nullopt;
    } catch (const Standard_Failure&) {
      return std::nullopt;
    }
  };
  try {
    return reblendedOnce(input, blends, original, dropped, false);
  } catch (const BlendRefused& first) {
    const std::string reason = first.what();
    if (auto rebuilt = tried([&] { return reblendedOnce(input, blends, original, dropped, true); })) {
      return std::move(*rebuilt);
    }
    if (const std::vector<std::vector<Blend>> chains = blendChains(blends); chains.size() > 1) {
      if (auto rebuilt = tried([&] {
            Combined working = input;
            for (const std::vector<Blend>& chain : chains) {
              const std::size_t before = dropped != nullptr ? dropped->size() : 0;
              try {
                working = reblendedOnce(working, chain, original, dropped, false);
              } catch (const BlendRefused&) {
                if (dropped != nullptr) {
                  dropped->resize(before);
                }
                working = reblendedOnce(working, chain, original, dropped, true);
              }
            }
            return working;
          })) {
        return std::move(*rebuilt);
      }
    }
    if (dropped != nullptr) {
      dropped->resize(droppedBefore);
    }
    throw std::runtime_error(reason);
  }
}


double areaOf(const TopoDS_Shape& face) {
  GProp_GProps props;
  surfaceProperties(face, props);
  return props.Mass();
}

// Moving faces along their normals changes the volume at each instant by the sum, over the faces
// moved, of the distance times the area the face has there: moves all inward only lose volume,
// moves all outward only gain it, and what a planar face adds or takes lies in the slab it sweeps,
// so no more than the distance times the extent of the body across its normal. Valid solids that
// break this come out of the offset of the library, with volumes off by orders of magnitude.
void requireVolumeFollows(const Combined& input, double before, const std::vector<std::pair<TopoDS_Shape, double>>& offsets,
                          const Combined& output) {
  Step step("sync.volume", "checking the volume");
  const double after = volumeOf(output.shape);
  const double change = after - before;
  const double slack = 1e-7 * std::max({before, after, 1.0});
  const bool inward = std::all_of(offsets.begin(), offsets.end(), [](const auto& pair) { return pair.second < 0.0; });
  const bool outward = std::all_of(offsets.begin(), offsets.end(), [](const auto& pair) { return pair.second > 0.0; });
  bool follows = !(inward && change > slack) && !(outward && change < -slack);
  std::vector<gp_Dir> normals;
  for (const auto& [face, distance] : offsets) {
    const auto plane = planeOf(face);
    if (!plane) {
      normals.clear();
      break;
    }
    normals.push_back(plane->normal);
  }
  const auto within = [&](double bound) { return std::abs(change) <= bound * (1.0 + 1e-6) + slack; };
  // A planar face lies within the extent of the body across its normal, so its area bounds that
  // extent from below: a change within the areas needs no extent measured.
  const auto lower = [&] {
    double bound = 0.0;
    for (const auto& [face, distance] : offsets) {
      bound += std::abs(distance) * areaOf(face);
    }
    return bound;
  };
  if (follows && !normals.empty() && !within(lower())) {
    std::vector<std::pair<gp_Dir, double>> extents;
    double bound = 0.0;
    for (std::size_t k = 0; k < offsets.size(); ++k) {
      auto known = std::find_if(extents.begin(), extents.end(), [&](const auto& seen) { return seen.first.IsParallel(normals[k], 1e-12); });
      if (known == extents.end()) {
        gp_Trsf toPlane;
        toPlane.SetTransformation(gp_Ax3(gp::Origin(), normals[k]));
        // A mesh, where there is one, is read enlarged by its deflection, which keeps the box around the surface.
        Bnd_Box box;
        BRepBndLib::Add(input.shape.Moved(TopLoc_Location(toPlane)), box, true);
        BRepBndLib::Add(output.shape.Moved(TopLoc_Location(toPlane)), box, true);
        double xmin = 0.0;
        double ymin = 0.0;
        double zmin = 0.0;
        double xmax = 0.0;
        double ymax = 0.0;
        double zmax = 0.0;
        box.Get(xmin, ymin, zmin, xmax, ymax, zmax);
        known = extents.insert(extents.end(), {normals[k], (xmax - xmin) * (ymax - ymin)});
      }
      bound += std::abs(offsets[k].second) * known->second;
    }
    follows = within(bound);
  }
  if (!follows) {
    throw std::runtime_error("the faces could not be moved by this distance: the solid built has a volume that no move of these faces can give");
  }
  step.done();
}

// The faces that share an edge with a face, each with one of those edges.
std::vector<std::pair<TopoDS_Shape, TopoDS_Edge>> edgeNeighbours(const TopoDS_Shape& face, const TopTools_IndexedDataMapOfShapeListOfShape& edgeFaces) {
  std::vector<std::pair<TopoDS_Shape, TopoDS_Edge>> found;
  for (TopExp_Explorer edge(face, TopAbs_EDGE); edge.More(); edge.Next()) {
    if (BRep_Tool::Degenerated(TopoDS::Edge(edge.Current())) || !edgeFaces.Contains(edge.Current())) {
      continue;
    }
    for (const TopoDS_Shape& other : edgeFaces.FindFromKey(edge.Current())) {
      if (!other.IsSame(face) && std::none_of(found.begin(), found.end(), [&](const auto& known) { return known.first.IsSame(other); })) {
        found.emplace_back(other, TopoDS::Edge(edge.Current()));
      }
    }
  }
  return found;
}

// The least and the most a face reaches along a direction from a point, read
// on points of its edges: enough for the faces a planar face meets, whose
// extent along its normal is reached on their boundary.
std::pair<double, double> extentAlong(const TopoDS_Shape& face, const gp_Pnt& origin, const gp_Vec& direction) {
  double low = std::numeric_limits<double>::max();
  double high = -std::numeric_limits<double>::max();
  for (TopExp_Explorer edge(face, TopAbs_EDGE); edge.More(); edge.Next()) {
    if (BRep_Tool::Degenerated(TopoDS::Edge(edge.Current()))) {
      continue;
    }
    const BRepAdaptor_Curve curve(TopoDS::Edge(edge.Current()));
    constexpr int samples = 16;
    for (int k = 0; k <= samples; ++k) {
      const double along = gp_Vec(origin, curve.Value(curve.FirstParameter() + (curve.LastParameter() - curve.FirstParameter()) * k / samples)).Dot(direction);
      low = std::min(low, along);
      high = std::max(high, along);
    }
  }
  return {low, high};
}

// A planar face moved along its normal narrows the faces around it on the side it moves to; one it
// passes entirely vanishes, which the library's offset cannot build. Returns those faces, and a
// refusal naming the first, which stands when they can neither be deleted first nor swept by the
// column of the face. A neighbour that also borders another moved face, whose edge with it slides
// along the normal, is not judged from one slab: where it ends depends on both, and the offset decides.
struct Vanishing {
  std::vector<TopoDS_Shape> faces;
  std::string refusal;
};

Vanishing vanishingNeighbours(const Combined& input, const std::vector<std::pair<TopoDS_Shape, double>>& offsets) {
  traced("sync.vanishing");
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(input.shape, TopAbs_FACE, faces);
  TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
  TopExp::MapShapesAndAncestors(input.shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
  const auto nameOf = [&](const TopoDS_Shape& face) { return input.names[static_cast<std::size_t>(faces.FindIndex(face)) - 1]; };
  const auto moved = [&](const TopoDS_Shape& one) {
    return std::any_of(offsets.begin(), offsets.end(), [&](const auto& offset) { return offset.first.IsSame(one); });
  };
  Vanishing vanishing;
  TopTools_MapOfShape seen;
  for (const auto& [face, distance] : offsets) {
    const auto plane = planeOf(face);
    if (!plane.has_value()) {
      continue;
    }
    const gp_Pnt origin = plane->point;
    const gp_Vec towards = gp_Vec(plane->normal) * (distance > 0.0 ? 1.0 : -1.0);
    TopTools_MapOfShape around;
    for (const auto& [neighbour, edge] : edgeNeighbours(face, edgeFaces)) {
      if (moved(neighbour) || !around.Add(neighbour)) {
        continue;
      }
      const auto bordersOtherMoved = [&] {
        const auto next = edgeNeighbours(neighbour, edgeFaces);
        return std::any_of(next.begin(), next.end(), [&](const auto& pair) {
          if (pair.first.IsSame(face) || !moved(pair.first)) {
            return false;
          }
          const auto own = planeOf(neighbour);
          const auto other = planeOf(pair.first);
          if (!own || !other) {
            return true;
          }
          // The edge slides in the plane of the neighbour, square to itself.
          const gp_Vec slide = gp_Vec(own->normal).Crossed(gp_Vec(other->normal)).Crossed(gp_Vec(own->normal));
          const double across = std::abs(slide.Dot(gp_Vec(other->normal)));
          return !(across > sameAngle) || std::abs(slide.Dot(gp_Vec(plane->normal))) > sameAngle * across;
        });
      };
      if (bordersOtherMoved()) {
        continue;
      }
      const auto [low, high] = extentAlong(neighbour, origin, towards);
      if (low > -sameLength && high < std::abs(distance) + sameLength) {
        std::ostringstream text;
        text << "the face " << nameOf(neighbour) << " would vanish: moved by " << distance << ", the face " << nameOf(face)
             << " passes all of it (it reaches " << high << " from the face). Move it less, or delete " << nameOf(neighbour) << " first";
        if (vanishing.refusal.empty()) {
          vanishing.refusal = text.str();
        }
        if (seen.Add(neighbour)) {
          vanishing.faces.push_back(neighbour);
        }
      }
    }
  }
  return vanishing;
}

// A half cylinder, in one or more coaxial pieces, tangent to a planar face and to a parallel face
// across from it, ending on planes square to its axis.
struct FullRound {
  std::vector<std::string> names;
  std::string across;
  // Located at the low end of the full.
  gp_Ax1 axis;
  double length = 0.0;
  double radius = 0.0;
  // Square to the axis and to the face, from the axis toward the full.
  gp_Dir out;
  bool convex = false;
};

// The full rounds between a planar face and a parallel face across. One that is not a half
// cylinder ending on planes square to its axis is refused when `strict`, left out otherwise: it
// cannot be rebuilt to a new gap.
std::vector<FullRound> fullRoundsOf(const Combined& input, const TopoDS_Shape& face, const PlaneOf& plane, bool strict) {
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(input.shape, TopAbs_FACE, faces);
  TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
  TopExp::MapShapesAndAncestors(input.shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
  const auto nameOf = [&](const TopoDS_Shape& one) { return input.names[static_cast<std::size_t>(faces.FindIndex(one)) - 1]; };
  const gp_Vec normal(plane.normal);
  std::vector<FullRound> found;
  TopTools_MapOfShape seen;
  for (const TopoDS_Shape& start : tangentNeighbours(face, edgeFaces)) {
    const BRepAdaptor_Surface surface(TopoDS::Face(start));
    if (seen.Contains(start) || surface.GetType() != GeomAbs_Cylinder) {
      continue;
    }
    const gp_Ax1 axis = surface.Cylinder().Axis();
    const double radius = surface.Cylinder().Radius();
    const double tolerance = 1e-6 * std::max(1.0, radius);
    const double side = gp_Vec(axis.Location(), plane.point).Dot(normal);
    if (std::abs(axis.Direction().Dot(plane.normal)) > 1e-6 || std::abs(std::abs(side) - radius) > tolerance) {
      continue;
    }
    std::vector<TopoDS_Shape> pieces{start};
    seen.Add(start);
    std::string across;
    bool endsElsewhere = false;
    for (std::size_t k = 0; k < pieces.size(); ++k) {
      for (const auto& [neighbour, edge] : edgeNeighbours(pieces[k], edgeFaces)) {
        if (neighbour.IsSame(face)) {
          continue;
        }
        const BRepAdaptor_Surface next(TopoDS::Face(neighbour));
        if (next.GetType() == GeomAbs_Cylinder && next.Cylinder().Axis().IsParallel(axis, 1e-6) &&
            footOn(axis, next.Cylinder().Location()).Distance(next.Cylinder().Location()) < tolerance &&
            std::abs(next.Cylinder().Radius() - radius) < tolerance) {
          if (seen.Add(neighbour)) {
            pieces.push_back(neighbour);
          }
          continue;
        }
        const auto flat = planeOf(neighbour);
        if (flat && flat->normal.IsParallel(axis.Direction(), 1e-6)) {
          continue;
        }
        if (flat && flat->normal.IsParallel(plane.normal, 1e-6) && std::abs(gp_Vec(axis.Location(), flat->point).Dot(normal) + side) < tolerance) {
          across = nameOf(neighbour);
          continue;
        }
        endsElsewhere = true;
      }
    }
    if (across.empty()) {
      continue;
    }
    FullRound full;
    double low = std::numeric_limits<double>::max();
    double high = -std::numeric_limits<double>::max();
    double area = 0.0;
    for (const TopoDS_Shape& piece : pieces) {
      full.names.push_back(nameOf(piece));
      const auto [from, to] = extentAlong(piece, axis.Location(), gp_Vec(axis.Direction()));
      low = std::min(low, from);
      high = std::max(high, to);
      area += areaOf(piece);
    }
    full.length = high - low;
    if (endsElsewhere || !(full.length > tolerance) || std::abs(area - std::numbers::pi * radius * full.length) > 1e-6 * area) {
      if (!strict) {
        continue;
      }
      throw std::runtime_error("the faces cannot be moved: the blend " + full.names.front() +
                               " is a full round between two parallel faces, and only a half cylinder ending on faces square to its axis can be rebuilt to the new gap");
    }
    full.across = across;
    full.axis = gp_Ax1(axis.Location().Translated(gp_Vec(axis.Direction()) * low), axis.Direction());
    full.radius = radius;
    const Sample sample = middleOf(TopoDS::Face(start));
    const gp_Vec radial(footOn(axis, sample.point), sample.point);
    const gp_Dir out = axis.Direction().Crossed(plane.normal);
    full.out = radial.Dot(gp_Vec(out)) > 0.0 ? out : out.Reversed();
    full.convex = radial.Dot(sample.normal) > 0.0;
    found.push_back(std::move(full));
  }
  return found;
}

// A boolean of the checks: never writes to its arguments, which are shared with the part, and is
// tried again with a fuzzy value where coincident faces made it fail. Nothing when both fail.
template <typename Op>
std::optional<TopoDS_Shape> checkBoolean(const TopoDS_Shape& shape, const TopoDS_Shape& tool, const Handle(Deadline)& deadline, const char* what) {
  for (const double fuzzy : {0.0, 1e-5}) {
    Op op;
    TopTools_ListOfShape arguments;
    arguments.Append(shape);
    TopTools_ListOfShape tools;
    tools.Append(tool);
    op.SetArguments(arguments);
    op.SetTools(tools);
    op.SetNonDestructive(true);
    op.SetRunParallel(false);
    if (fuzzy > 0.0) {
      op.SetFuzzyValue(fuzzy);
    }
    op.Build(deadline->Start());
    if (deadline->expired()) {
      outOfTime(what);
    }
    if (op.IsDone() && !op.HasErrors() && !op.Shape().IsNull()) {
      return op.Shape();
    }
  }
  return std::nullopt;
}

// Where a face moved by a distance can change the body, widened by `margin`: for a plane the slab it
// sweeps across the whole body, whatever its neighbours' slope; for a cylinder the annulus between
// its radius less and more the distance, over its length along the axis; for any other surface its
// box. The neighbours change only where they meet the face, which lies there.
TopoDS_Shape sweptRegion(const TopoDS_Shape& face, double distance, double margin, const Bnd_Box& bodies) {
  const double reach = std::abs(distance) + margin;
  const double size = 2.0 * std::sqrt(bodies.SquareExtent()) + 1.0;
  if (const auto plane = planeOf(face)) {
    const gp_Ax3 frame(plane->point, plane->normal);
    const double across = size + 2.0 * bodies.CornerMin().Distance(plane->point);
    const gp_Pnt corner = plane->point.Translated(gp_Vec(frame.XDirection()) * (-across) + gp_Vec(frame.YDirection()) * (-across) +
                                                  gp_Vec(plane->normal) * (std::min(0.0, distance) - margin));
    return BRepPrimAPI_MakeBox(gp_Ax2(corner, plane->normal, frame.XDirection()), 2.0 * across, 2.0 * across, std::abs(distance) + 2.0 * margin).Shape();
  }
  const BRepAdaptor_Surface surface(TopoDS::Face(face));
  if (surface.GetType() == GeomAbs_Cylinder) {
    const gp_Cylinder cylinder = surface.Cylinder();
    const gp_Ax1 axis = cylinder.Axis();
    double low = 0.0;
    double high = 0.0;
    bool first = true;
    for (TopExp_Explorer vertex(face, TopAbs_VERTEX); vertex.More(); vertex.Next()) {
      const double at = gp_Vec(axis.Location(), BRep_Tool::Pnt(TopoDS::Vertex(vertex.Current()))).Dot(gp_Vec(axis.Direction()));
      low = first ? at : std::min(low, at);
      high = first ? at : std::max(high, at);
      first = false;
    }
    if (!first) {
      const gp_Ax2 base(axis.Location().Translated(gp_Vec(axis.Direction()) * (low - reach)), axis.Direction());
      const double length = high - low + 2.0 * reach;
      const TopoDS_Shape outer = BRepPrimAPI_MakeCylinder(base, cylinder.Radius() + reach, length).Shape();
      const double inner = cylinder.Radius() - reach;
      if (!(inner > sameLength)) {
        return outer;
      }
      BRepAlgoAPI_Cut annulus(outer, BRepPrimAPI_MakeCylinder(base, inner, length).Shape());
      if (annulus.IsDone() && !annulus.HasErrors()) {
        return annulus.Shape();
      }
    }
  }
  Bnd_Box box;
  BRepBndLib::Add(face, box, false);
  box.Enlarge(2.0 * std::abs(distance) + margin);
  return BRepPrimAPI_MakeBox(box.CornerMin(), box.CornerMax()).Shape();
}

// The final word on a move of faces along their normals, whatever route built it: moved all out the
// body gains, moved all in it loses. Each face changes the body only in the region it sweeps
// (`sweptRegion`), widened by the radius of the blends rebuilt around it: outside them the body keeps
// its volume. Measured only when the change passes the faces' area times the distance by a quarter,
// which slanting neighbours or riding blends reach without fault; a boolean that fails refuses.
bool filledAsSwept(const Combined& input, const Combined& output, const TopoDS_Shape& face, const PlaneOf& plane, double distance,
                   const Handle(Deadline)& deadline);

// Whether the body built is the body with the column the face sweeps added (moved out) or taken
// away (moved in), shape for shape. Only for a face whose neighbours run along its normal
// (`sweepsPrism`): their extensions then bound the column exactly, whatever the slab holds besides.
bool sweptAsColumn(const Combined& input, const Combined& output, const TopoDS_Shape& face, const PlaneOf& plane, double distance,
                   double tolerance, const Handle(Deadline)& deadline);

// Whether a planar face moved into the body leaves it on the way: points of the face, farther from
// its edges than the distance (where slanting neighbours may narrow the body under it), carried
// halfway and all the way, fall outside it. The offset builds such a move as a valid solid crossing itself.
bool leavesBody(const TopoDS_Shape& shape, const TopoDS_Shape& face, const PlaneOf& plane, double distance) {
  if (!(distance < 0.0)) {
    return false;
  }
  const TopoDS_Face& planar = TopoDS::Face(face);
  double u0 = 0.0;
  double u1 = 0.0;
  double v0 = 0.0;
  double v1 = 0.0;
  BRepTools::UVBounds(planar, u0, u1, v0, v1);
  const BRepAdaptor_Surface surface(planar, false);
  TopoDS_Compound edges;
  BRep_Builder builder;
  builder.MakeCompound(edges);
  for (TopExp_Explorer edge(planar, TopAbs_EDGE); edge.More(); edge.Next()) {
    builder.Add(edges, edge.Current());
  }
  BRepClass3d_SolidClassifier body(shape);
  constexpr int steps = 7;
  for (int i = 0; i < steps; ++i) {
    for (int j = 0; j < steps; ++j) {
      const gp_Pnt2d uv(u0 + (u1 - u0) * (i + 0.5) / steps, v0 + (v1 - v0) * (j + 0.5) / steps);
      if (BRepClass_FaceClassifier(planar, uv, 1e-7).State() != TopAbs_IN) {
        continue;
      }
      const gp_Pnt at = surface.Value(uv.X(), uv.Y());
      BRepExtrema_DistShapeShape near(BRepBuilderAPI_MakeVertex(at).Vertex(), edges);
      if (!near.IsDone() || near.Value() <= std::abs(distance) + sameLength) {
        continue;
      }
      for (const double part : {0.5, 1.0}) {
        body.Perform(at.Translated(gp_Vec(plane.normal) * (distance * part)), sameLength);
        if (body.State() == TopAbs_OUT) {
          return true;
        }
      }
    }
  }
  return false;
}

// Whether a change of volume lies outside half to twice the faces' area times the distance: inside
// that band slanting neighbours and riding blends explain it, outside it the solid is measured.
bool farFromFirstOrder(double change, double firstOrder, double slack) {
  return std::abs(change) < 0.5 * firstOrder - slack || std::abs(change) > 2.0 * firstOrder + slack;
}

void requireSoundMove(const Combined& input, const std::vector<std::pair<TopoDS_Shape, double>>& offsets, const Combined& output) {
  Step step("sync.soundMove", "checking the move");
  const double before = volumeOf(input.shape);
  const double change = volumeOf(output.shape) - before;
  double firstOrder = 0.0;
  for (const auto& [face, distance] : offsets) {
    firstOrder += std::abs(distance) * areaOf(face);
  }
  const double slack = 0.02 * firstOrder + 1e-7 * std::max(before, 1.0);
  const bool inward = std::all_of(offsets.begin(), offsets.end(), [](const auto& pair) { return pair.second < 0.0; });
  const bool outward = std::all_of(offsets.begin(), offsets.end(), [](const auto& pair) { return pair.second > 0.0; });
  const std::string refusal = "the faces could not be moved by this distance: the solid built changes more of the body than the move can";
  // A face that leaves the body opens it into what lies beyond, and takes away no more than the
  // material of its column: a change that counts the void as material is a solid crossing itself.
  for (const auto& [face, distance] : offsets) {
    if (const auto plane = planeOf(face); plane && leavesBody(input.shape, face, *plane, distance)) {
      const TopoDS_Shape column = BRepPrimAPI_MakePrism(face, gp_Vec(plane->normal) * distance).Shape();
      const auto material = checkBoolean<BRepAlgoAPI_Common>(input.shape, column, clockOfEdit(), "checking the move");
      if (offsets.size() == 1 && material && std::abs(change) <= volumeOf(*material) + 0.01 * firstOrder + slack) {
        continue;
      }
      TopTools_IndexedMapOfShape faces;
      TopExp::MapShapes(input.shape, TopAbs_FACE, faces);
      std::ostringstream text;
      text << "the face " << input.names[static_cast<std::size_t>(faces.FindIndex(face)) - 1] << " cannot be moved by " << distance
           << ": it would pass through the body";
      throw std::runtime_error(text.str());
    }
  }
  if ((inward && change > slack) || (outward && change < -slack)) {
    throw std::runtime_error(refusal);
  }
  const bool far = farFromFirstOrder(change, firstOrder, slack);
  if (!far && std::abs(change) <= 1.25 * firstOrder + slack) {
    return;
  }
  std::vector<TopoDS_Shape> moved;
  moved.reserve(offsets.size());
  for (const auto& [face, distance] : offsets) {
    moved.push_back(face);
  }
  double margin = sameLength;
  for (const Blend& blend : blendsAround(input, moved)) {
    margin = std::max(margin, blend.radius);
  }
  for (const Blend& blend : blendsAround(input, vanishingNeighbours(input, offsets).faces)) {
    margin = std::max(margin, blend.radius);
  }
  // A full round rebuilt to the new gap changes the body as far as the face across.
  if (offsets.size() == 1) {
    if (const auto plane = planeOf(offsets.front().first)) {
      for (const FullRound& full : fullRoundsOf(input, offsets.front().first, *plane, false)) {
        margin = std::max(margin, 2.0 * full.radius + sameLength);
      }
    }
  }
  Bnd_Box bodies;
  BRepBndLib::Add(input.shape, bodies, false);
  BRepBndLib::Add(output.shape, bodies, false);
  // Coplanar faces moved alike sweep one slab.
  std::vector<std::pair<PlaneOf, double>> slabs;
  TopTools_ListOfShape regions;
  for (const auto& offset : offsets) {
    if (const auto plane = planeOf(offset.first)) {
      const bool known = std::any_of(slabs.begin(), slabs.end(), [&](const auto& slab) {
        return std::abs(slab.second - offset.second) < 1e-9 && slab.first.normal.IsEqual(plane->normal, sameAngle) &&
               std::abs(gp_Vec(slab.first.point, plane->point).Dot(gp_Vec(plane->normal))) < sameLength;
      });
      if (known) {
        continue;
      }
      slabs.emplace_back(*plane, offset.second);
    }
    regions.Append(sweptRegion(offset.first, offset.second, margin, bodies));
  }
  step.done();
  const Handle(Deadline) deadline = clockOfEdit();
  TopoDS_Shape region = regions.First();
  if (regions.Extent() > 1) {
    BRepAlgoAPI_Fuse all;
    TopTools_ListOfShape tools = regions;
    tools.RemoveFirst();
    TopTools_ListOfShape arguments;
    arguments.Append(region);
    all.SetArguments(arguments);
    all.SetTools(tools);
    all.SetRunParallel(false);
    all.Build(deadline->Start());
    if (deadline->expired()) {
      outOfTime("checking the move");
    }
    if (!all.IsDone() || all.HasErrors()) {
      throw std::runtime_error(refusal);
    }
    region = all.Shape();
  }
  const auto outsideBefore = checkBoolean<BRepAlgoAPI_Cut>(input.shape, region, deadline, "checking the move");
  const auto outsideAfter = checkBoolean<BRepAlgoAPI_Cut>(output.shape, region, deadline, "checking the move");
  if (!outsideBefore || !outsideAfter || std::abs(volumeOf(*outsideAfter) - volumeOf(*outsideBefore)) > slack) {
    throw std::runtime_error(refusal);
  }
  // Far from the first order, a planar face without blends around it is held to the sections of its slab.
  if (const auto plane = offsets.size() == 1 ? planeOf(offsets.front().first) : std::nullopt; far && plane && margin <= sameLength) {
    traced("sync.soundMove.slab");
    // Simpson's rule is exact only while the section changes smoothly across the slab: a face moved
    // past whole features (the web and top flange of a beam) is held to its column instead.
    const double exact = 1e-6 * (std::max(before, 1.0) + firstOrder);
    if (!filledAsSwept(input, output, offsets.front().first, *plane, offsets.front().second, deadline) &&
        !sweptAsColumn(input, output, offsets.front().first, *plane, offsets.front().second, exact, deadline)) {
      throw std::runtime_error(refusal);
    }
  }
}

// Whether every face around a planar face is a plane or a cylinder that runs
// along its normal: moved, the face then sweeps a prism that the faces around
// it border exactly, and the volume changes by its area times the distance.
bool sweepsPrism(const TopoDS_Shape& face, const TopTools_IndexedDataMapOfShapeListOfShape& edgeFaces) {
  const auto plane = planeOf(face);
  if (!plane) {
    return false;
  }
  for (const auto& [neighbour, edge] : edgeNeighbours(face, edgeFaces)) {
    const BRepAdaptor_Surface surface(TopoDS::Face(neighbour));
    if (surface.GetType() == GeomAbs_Plane) {
      if (std::abs(surface.Plane().Axis().Direction().Dot(plane->normal)) > sameAngle) {
        return false;
      }
    } else if (surface.GetType() == GeomAbs_Cylinder) {
      if (!surface.Cylinder().Axis().Direction().IsParallel(plane->normal, sameAngle)) {
        return false;
      }
    } else {
      return false;
    }
  }
  return true;
}

bool sweptAsColumn(const Combined& input, const Combined& output, const TopoDS_Shape& face, const PlaneOf& plane, double distance,
                   double tolerance, const Handle(Deadline)& deadline) {
  TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
  TopExp::MapShapesAndAncestors(input.shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
  if (!sweepsPrism(face, edgeFaces)) {
    return false;
  }
  traced("sync.soundMove.column");
  BRepPrimAPI_MakePrism prism(face, gp_Vec(plane.normal) * distance, true);
  prism.Build();
  if (!prism.IsDone()) {
    return false;
  }
  const auto expected = distance < 0.0 ? checkBoolean<BRepAlgoAPI_Cut>(input.shape, prism.Shape(), deadline, "checking the move")
                                       : checkBoolean<BRepAlgoAPI_Fuse>(input.shape, prism.Shape(), deadline, "checking the move");
  if (!expected) {
    return false;
  }
  const auto extra = checkBoolean<BRepAlgoAPI_Cut>(output.shape, *expected, deadline, "checking the move");
  const auto missing = checkBoolean<BRepAlgoAPI_Cut>(*expected, output.shape, deadline, "checking the move");
  return extra && missing && volumeOf(*extra) <= tolerance && volumeOf(*missing) <= tolerance;
}

// Coplanar or cocylindrical faces merged after a boolean, each merged face
// named after the faces it was made of: `first` if it is among them, then the
// first in alphabetical order, so that the choice does not hang on the order of
// the topology.
// With `keep`, only what it leaves out may merge, and planes are compared with the tolerances that
// found them coplanar.
Combined mergedSameDomain(const Combined& input, const std::string& first, const TopTools_MapOfShape* keep = nullptr) {
  ShapeUpgrade_UnifySameDomain unifier(input.shape, true, true, false);
  if (keep != nullptr) {
    unifier.SetLinearTolerance(sameLength);
    unifier.SetAngularTolerance(sameAngle);
    unifier.KeepShapes(*keep);
  }
  unifier.Build();
  const auto history = unifier.History();
  Combined output{unifier.Shape(), {}};
  TopTools_IndexedMapOfShape before;
  TopExp::MapShapes(input.shape, TopAbs_FACE, before);
  TopTools_IndexedMapOfShape after;
  TopExp::MapShapes(output.shape, TopAbs_FACE, after);
  std::vector<std::vector<std::string>> candidates(static_cast<std::size_t>(after.Extent()));
  for (int id = 1; id <= before.Extent(); ++id) {
    if (history->IsRemoved(before(id))) {
      continue;
    }
    const auto& modified = history->Modified(before(id));
    const int target = after.FindIndex(modified.IsEmpty() ? before(id) : modified.First());
    if (target > 0) {
      candidates[static_cast<std::size_t>(target) - 1].push_back(input.names[static_cast<std::size_t>(id) - 1]);
    }
  }
  for (std::size_t k = 0; k < candidates.size(); ++k) {
    auto& names = candidates[k];
    if (names.empty()) {
      output.names.push_back("offset:untracked;" + std::to_string(k + 1));
      continue;
    }
    std::sort(names.begin(), names.end(), [&](const std::string& a, const std::string& b) { return std::pair(a != first, a) < std::pair(b != first, b); });
    output.names.push_back(names.front());
  }
  return output;
}

// The unifier polls nothing, and on large imported bodies it ran past the clock of the edit: run on a
// copy, whose faces come in the same order, so that the names follow.
Combined mergedOffThread(const Combined& input, const std::string& first) {
  traced("sync.merge");
  return offThread("merging the faces made flush", [own = Combined{copied(input.shape, false), input.names}, first] { return mergedSameDomain(own, first); });
}

// A face moved until flush with a neighbour in its plane becomes one face with it, named after the
// face moved, whatever route made the move: the plug route leaves the two apart. Only the edges
// between a moved face and such a neighbour, and the vertices on them, may go; the rest of the body
// is kept as it is. A merge the analyser refuses leaves the faces apart.
Combined flushMerged(const Combined& input, const std::vector<std::string>& moved) {
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(input.shape, TopAbs_FACE, faces);
  TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
  TopExp::MapShapesAndAncestors(input.shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
  const auto nameOf = [&](const TopoDS_Shape& face) { return input.names[static_cast<std::size_t>(faces.FindIndex(face)) - 1]; };
  const auto movedName = [&](const std::string& name) -> std::optional<std::string> {
    for (const std::string& one : moved) {
      if (namesFaceOrPiece(name, one)) {
        return one;
      }
    }
    return std::nullopt;
  };
  TopTools_MapOfShape keep;
  TopTools_IndexedMapOfShape freed;
  std::string first;
  for (int id = 1; id <= edgeFaces.Extent(); ++id) {
    const TopTools_ListOfShape& around = edgeFaces(id);
    bool joins = false;
    if (around.Extent() == 2 && !around.First().IsSame(around.Last())) {
      const auto one = movedName(nameOf(around.First()));
      const auto other = movedName(nameOf(around.Last()));
      const auto a = planeOf(around.First());
      const auto b = planeOf(around.Last());
      joins = (one || other) && a && b && a->normal.IsParallel(b->normal, sameAngle) &&
              std::abs(gp_Vec(a->point, b->point).Dot(gp_Vec(a->normal))) < sameLength;
      if (joins && first.empty()) {
        first = one ? *one : other.value_or(std::string());
      }
    }
    if (joins) {
      TopExp::MapShapes(edgeFaces.FindKey(id), TopAbs_VERTEX, freed);
    } else {
      keep.Add(edgeFaces.FindKey(id));
    }
  }
  if (first.empty()) {
    return input;
  }
  TopTools_IndexedMapOfShape vertices;
  TopExp::MapShapes(input.shape, TopAbs_VERTEX, vertices);
  for (int id = 1; id <= vertices.Extent(); ++id) {
    if (!freed.Contains(vertices(id))) {
      keep.Add(vertices(id));
    }
  }
  Step step("sync.unify", "merging the faces made flush");
  Combined merged = mergedSameDomain(input, first, &keep);
  if (solidsOf(merged.shape).size() != 1 || !soundShape(merged.shape, false, "merging the faces made flush")) {
    step.done();
    return input;
  }
  step.done();
  return merged;
}

// The face as a prism sweeps it towards one side of its plane. An opening whose walls reach that side
// is swept as solid: a boss the face rises past is swallowed, a hole it sinks past goes. One whose
// walls stay behind is swept open, so that the hole, or the boss standing on the face, carries on.
TopoDS_Face sweptProfile(const TopoDS_Shape& face, const TopTools_IndexedDataMapOfShapeListOfShape& edgeFaces, const gp_Pnt& origin,
                         const gp_Vec& towards, const std::string& name) {
  // Taken forward, the wires keep the sense they have on the surface: those of a reversed face come
  // composed with its orientation, and an inner wire added as it is would bound the hole inside out.
  const TopoDS_Face forward = TopoDS::Face(face.Oriented(TopAbs_FORWARD));
  const TopoDS_Wire outer = BRepTools::OuterWire(forward);
  BRepBuilderAPI_MakeFace profile(BRep_Tool::Surface(forward), outer, true);
  for (TopoDS_Iterator wire(forward); wire.More(); wire.Next()) {
    if (wire.Value().ShapeType() != TopAbs_WIRE || wire.Value().IsSame(outer)) {
      continue;
    }
    bool ahead = false;
    for (TopExp_Explorer edge(wire.Value(), TopAbs_EDGE); edge.More() && !ahead; edge.Next()) {
      if (!edgeFaces.Contains(edge.Current())) {
        continue;
      }
      for (const TopoDS_Shape& other : edgeFaces.FindFromKey(edge.Current())) {
        ahead = ahead || (!other.IsSame(face) && extentAlong(other, origin, towards).second > sameLength);
      }
    }
    if (!ahead) {
      profile.Add(TopoDS::Wire(wire.Value()));
    }
  }
  if (!profile.IsDone()) {
    throw std::runtime_error("the face " + name + " could not be swept");
  }
  return profile.Face();
}

// A side of the prism swept from an edge of a cylindrical neighbour, rebuilt on the neighbour's own
// surface. Open CASCADE 8.0.1 does not unify two coaxial cylinders whose heights run in opposite
// senses, which left a ring round a hole the moved face prolongs; on one surface they unify. Only
// for a cylinder whose angle runs the same way from the same seam: otherwise the side stays as swept.
std::optional<TopoDS_Face> onCylinderOf(const TopoDS_Face& side, const TopoDS_Face& neighbour) {
  const BRepAdaptor_Surface from(side);
  const BRepAdaptor_Surface to(neighbour);
  if (from.GetType() != GeomAbs_Cylinder || to.GetType() != GeomAbs_Cylinder) {
    return std::nullopt;
  }
  const gp_Cylinder swept = from.Cylinder();
  const gp_Cylinder wall = to.Cylinder();
  if (std::abs(swept.Radius() - wall.Radius()) > sameLength || !swept.Axis().IsParallel(wall.Axis(), sameAngle) ||
      gp_Lin(wall.Axis()).Distance(swept.Location()) > sameLength) {
    return std::nullopt;
  }
  const auto onWall = [&](double u, double v) {
    double s = 0.0;
    double t = 0.0;
    ElSLib::Parameters(wall, ElSLib::Value(u, v, swept), s, t);
    return gp_Pnt2d(s, t);
  };
  constexpr double turn = 2.0 * std::numbers::pi;
  const gp_Pnt2d origin = onWall(0.0, 0.0);
  const gp_Pnt2d alongU = onWall(0.5, 0.0);
  const gp_Pnt2d alongV = onWall(0.0, 1.0);
  const double sense = alongV.Y() - origin.Y();
  if (std::abs(std::remainder(origin.X(), turn)) > 1e-9 || std::abs(std::remainder(alongU.X() - origin.X(), turn) - 0.5) > 1e-9 ||
      std::abs(alongU.Y() - origin.Y()) > 1e-9 || std::abs(std::remainder(alongV.X() - origin.X(), turn)) > 1e-9 ||
      std::abs(std::abs(sense) - 1.0) > 1e-9) {
    return std::nullopt;
  }
  // Heights running the other way mirror the parameters: the wires turn the other way round, so
  // each edge is taken reversed, the two curves of a seam swap, and the face is reversed in the solid.
  const bool flip = sense < 0.0;
  gp_Trsf2d map;
  if (flip) {
    map.SetMirror(gp_Ax2d(gp_Pnt2d(0.0, 0.0), gp_Dir2d(1.0, 0.0)));
  }
  gp_Trsf2d shift;
  shift.SetTranslation(gp_Vec2d(0.0, origin.Y()));
  map = shift.Multiplied(map);
  const auto mapped = [&](const Handle(Geom2d_Curve)& curve) {
    return curve.IsNull() ? Handle(Geom2d_Curve)() : Handle(Geom2d_Curve)::DownCast(curve->Transformed(map));
  };
  const TopoDS_Face forward = TopoDS::Face(side.Oriented(TopAbs_FORWARD));
  TopLoc_Location location;
  const Handle(Geom_Surface) surface = BRep_Tool::Surface(neighbour, location);
  BRep_Builder builder;
  TopoDS_Face rebuilt;
  builder.MakeFace(rebuilt, surface, location, BRep_Tool::Tolerance(forward));
  TopTools_IndexedMapOfShape edges;
  TopExp::MapShapes(forward, TopAbs_EDGE, edges);
  for (int id = 1; id <= edges.Extent(); ++id) {
    const TopoDS_Edge edge = TopoDS::Edge(edges(id).Oriented(TopAbs_FORWARD));
    const double tolerance = BRep_Tool::Tolerance(edge);
    double first = 0.0;
    double last = 0.0;
    if (BRep_Tool::IsClosed(edge, forward)) {
      const Handle(Geom2d_Curve) one = mapped(BRep_Tool::CurveOnSurface(edge, forward, first, last));
      const Handle(Geom2d_Curve) other = mapped(BRep_Tool::CurveOnSurface(TopoDS::Edge(edge.Reversed()), forward, first, last));
      if (one.IsNull() || other.IsNull()) {
        return std::nullopt;
      }
      builder.UpdateEdge(edge, flip ? other : one, flip ? one : other, rebuilt, tolerance);
    } else {
      const Handle(Geom2d_Curve) curve = mapped(BRep_Tool::CurveOnSurface(edge, forward, first, last));
      if (curve.IsNull()) {
        return std::nullopt;
      }
      builder.UpdateEdge(edge, curve, rebuilt, tolerance);
    }
  }
  for (TopoDS_Iterator wires(forward); wires.More(); wires.Next()) {
    std::vector<TopoDS_Shape> around;
    for (TopoDS_Iterator edge(wires.Value()); edge.More(); edge.Next()) {
      around.push_back(flip ? edge.Value().Reversed() : edge.Value());
    }
    if (flip) {
      std::reverse(around.begin(), around.end());
    }
    TopoDS_Wire wire;
    builder.MakeWire(wire);
    for (const TopoDS_Shape& edge : around) {
      builder.Add(wire, edge);
    }
    builder.Add(rebuilt, wire);
  }
  return flip ? TopoDS::Face(rebuilt.Reversed()) : rebuilt;
}

// A planar face moved along its normal as a prism added or taken away: the way
// out when the faces it ends up flush with must merge with it, which the
// offset of the library cannot do. Only for a face that `sweepsPrism`.
Combined prismMoved(const Combined& input, const TopoDS_Shape& face, double distance, const Handle(Deadline)& deadline) {
  traced("sync.route.prism");
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(input.shape, TopAbs_FACE, faces);
  TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
  TopExp::MapShapesAndAncestors(input.shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
  const auto nameOf = [&](const TopoDS_Shape& one) { return input.names[static_cast<std::size_t>(faces.FindIndex(one)) - 1]; };
  const std::string name = nameOf(face);
  const auto plane = planeOf(face);
  if (!plane.has_value()) {
    throw std::runtime_error("only a planar face is moved as a prism");
  }
  const gp_Vec towards = gp_Vec(plane->normal) * (distance > 0.0 ? 1.0 : -1.0);
  const TopoDS_Face profile = sweptProfile(face, edgeFaces, plane->point, towards, name);
  BRepPrimAPI_MakePrism prism(profile, gp_Vec(plane->normal) * distance);
  prism.Build();
  if (!prism.IsDone()) {
    throw std::runtime_error("the face " + name + " could not be swept by this distance");
  }
  BRepTools_ReShape onWalls;
  std::vector<std::pair<TopoDS_Shape, TopoDS_Shape>> rebuiltSides;
  for (const auto& [neighbour, edge] : edgeNeighbours(face, edgeFaces)) {
    for (const TopoDS_Shape& side : facesOf(prism.Generated(edge))) {
      if (auto rebuilt = onCylinderOf(TopoDS::Face(side), TopoDS::Face(neighbour))) {
        onWalls.Replace(side.Oriented(TopAbs_FORWARD), *rebuilt);
        rebuiltSides.emplace_back(side, *rebuilt);
      }
    }
  }
  const TopoDS_Shape tool = rebuiltSides.empty() ? prism.Shape() : onWalls.Apply(prism.Shape());
  const auto asBuilt = [&](const TopoDS_Shape& side) {
    for (const auto& [swept, rebuilt] : rebuiltSides) {
      if (swept.IsSame(side)) {
        return rebuilt;
      }
    }
    return side;
  };
  const auto named = [&](BRepAlgoAPI_BooleanOperation& op) {
    if (deadline->expired()) {
      outOfTime("moving the face");
    }
    if (!op.IsDone() || op.HasErrors() || op.Shape().IsNull()) {
      throw std::runtime_error("the face " + name + " could not be moved by this distance: the boolean failed");
    }
    FaceNaming naming;
    auto cap = facesOf(op.Modified(prism.LastShape()));
    if (cap.empty()) {
      cap.push_back(prism.LastShape());
    }
    naming.bind(cap, name);
    inheritNames(op, input.shape, input.names, naming);
    // Each side of the prism lies in the face it prolongs, and merges with it.
    for (const auto& [neighbour, edge] : edgeNeighbours(face, edgeFaces)) {
      for (const TopoDS_Shape& swept : facesOf(prism.Generated(edge))) {
        const TopoDS_Shape side = asBuilt(swept);
        auto images = facesOf(op.Modified(side));
        if (images.empty() && !op.IsDeleted(side)) {
          images.push_back(side);
        }
        naming.bind(images, nameOf(neighbour));
      }
    }
    bindRemaining(op.Shape(), "offset:side", naming);
    // Unified whole, imported bodies came out invalid, or the library read a vertex that is not
    // there ("TopoDS_Vertex hasn't gp_Pnt"), on faces the prism never reached: only the edges of
    // the faces the prism made, and the vertices on them, may go. A side merged with a curved
    // imported wall can still come out invalid: then only planes merge, then nothing does, the
    // side keeping the name of the wall it prolongs.
    TopTools_MapOfShape made;
    for (TopExp_Explorer one(tool, TopAbs_FACE); one.More(); one.Next()) {
      made.Add(one.Current());
      for (const TopoDS_Shape& image : facesOf(op.Modified(one.Current()))) {
        made.Add(image);
      }
    }
    // A face of the body the boolean split comes back whole.
    TopTools_DataMapOfShapeInteger origin;
    for (int id = 1; id <= faces.Extent(); ++id) {
      for (const TopoDS_Shape& image : facesOf(op.Modified(faces(id)))) {
        origin.Bind(image, id);
      }
    }
    const auto onePiece = [&](const TopTools_ListOfShape& around) {
      return around.Extent() == 2 && origin.IsBound(around.First()) && origin.IsBound(around.Last()) &&
             origin.Find(around.First()) == origin.Find(around.Last());
    };
    TopTools_IndexedDataMapOfShapeListOfShape resultEdgeFaces;
    TopExp::MapShapesAndAncestors(op.Shape(), TopAbs_EDGE, TopAbs_FACE, resultEdgeFaces);
    const auto keptOutside = [&](bool planesOnly) {
      const auto seam = [](const TopTools_ListOfShape& around) {
        return std::all_of(around.begin(), around.end(), [&](const TopoDS_Shape& one) { return one.IsSame(around.First()); });
      };
      std::vector<bool> goes(static_cast<std::size_t>(resultEdgeFaces.Extent()) + 1, false);
      TopTools_MapOfShape merging;
      for (int id = 1; id <= resultEdgeFaces.Extent(); ++id) {
        const auto& around = resultEdgeFaces(id);
        goes[static_cast<std::size_t>(id)] =
            (onePiece(around) || std::any_of(around.begin(), around.end(), [&](const TopoDS_Shape& one) { return made.Contains(one); })) &&
            (!planesOnly || std::all_of(around.begin(), around.end(), [](const TopoDS_Shape& one) { return planeOf(one).has_value(); }));
        if (goes[static_cast<std::size_t>(id)] && !seam(around)) {
          for (const TopoDS_Shape& one : around) {
            merging.Add(one);
          }
        }
      }
      // A periodic face merged with another loses its seam, or the two stay apart.
      TopTools_MapOfShape keep;
      TopTools_IndexedMapOfShape freed;
      for (int id = 1; id <= resultEdgeFaces.Extent(); ++id) {
        const auto& around = resultEdgeFaces(id);
        if (goes[static_cast<std::size_t>(id)] || (seam(around) && merging.Contains(around.First()))) {
          TopExp::MapShapes(resultEdgeFaces.FindKey(id), TopAbs_VERTEX, freed);
        } else {
          keep.Add(resultEdgeFaces.FindKey(id));
        }
      }
      TopTools_IndexedMapOfShape vertices;
      TopExp::MapShapes(op.Shape(), TopAbs_VERTEX, vertices);
      for (int id = 1; id <= vertices.Extent(); ++id) {
        if (!freed.Contains(vertices(id))) {
          keep.Add(vertices(id));
        }
      }
      return keep;
    };
    Combined fused{op.Shape(), naming.inOrder(op.Shape(), "offset:")};
    for (const bool planesOnly : {false, true}) {
      try {
        // The unifier writes to the edges and vertices it is given: each try runs on its own copy,
        // whose faces come in the same order.
        BRepBuilderAPI_Copy copier(op.Shape(), false, false);
        const TopTools_MapOfShape outside = keptOutside(planesOnly);
        TopTools_MapOfShape keep;
        for (TopTools_MapOfShape::Iterator kept(outside); kept.More(); kept.Next()) {
          keep.Add(copier.ModifiedShape(kept.Value()));
        }
        Combined merged = mergedSameDomain({copier.Shape(), fused.names}, name, &keep);
        if (solidsOf(merged.shape).size() == 1 && soundShape(merged.shape, false, "merging the faces of the moved face")) {
          return merged;
        }
      } catch (const Standard_Failure& failure) {
        tracedFailure(failure);
      }
    }
    return fused;
  };
  if (distance > 0.0) {
    BRepAlgoAPI_Fuse op(input.shape, tool, deadline->Start());
    return named(op);
  }
  BRepAlgoAPI_Cut op(input.shape, tool, deadline->Start());
  return named(op);
}

// A planar face moved along its normal as the solid its corners sweep, each sliding along the one
// edge that leaves it: every neighbour keeps its plane and grows or narrows, whatever its slope
// (a chamfer, a drafted wall), and a neighbour the face passes is swallowed as by the prism. Only
// for a face of one wire of straight edges whose neighbours are planes; refused when an edge of the
// face would shrink to nothing or turn round, which needs the offset or a deletion.
Combined slidMoved(const Combined& input, const TopoDS_Shape& face, double distance, const Handle(Deadline)& deadline) {
  traced("sync.route.slide");
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(input.shape, TopAbs_FACE, faces);
  TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
  TopExp::MapShapesAndAncestors(input.shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
  TopTools_IndexedDataMapOfShapeListOfShape vertexEdges;
  TopExp::MapShapesAndAncestors(input.shape, TopAbs_VERTEX, TopAbs_EDGE, vertexEdges);
  const auto nameOf = [&](const TopoDS_Shape& one) { return input.names[static_cast<std::size_t>(faces.FindIndex(one)) - 1]; };
  const std::string name = nameOf(face);
  const std::string cannot = "the face " + name + " could not be swept by this distance";
  const auto plane = planeOf(face);
  if (!plane.has_value()) {
    throw std::runtime_error(cannot);
  }
  const gp_Vec normal(plane->normal);
  const TopoDS_Face forward = TopoDS::Face(face.Oriented(TopAbs_FORWARD));
  int wires = 0;
  for (TopoDS_Iterator wire(forward); wire.More(); wire.Next()) {
    wires += wire.Value().ShapeType() == TopAbs_WIRE ? 1 : 0;
  }
  if (wires != 1) {
    throw std::runtime_error(cannot);
  }
  TopTools_IndexedMapOfShape own;
  TopExp::MapShapes(face, TopAbs_EDGE, own);
  std::vector<gp_Pnt> from;
  std::vector<gp_Pnt> to;
  for (BRepTools_WireExplorer it(BRepTools::OuterWire(forward), forward); it.More(); it.Next()) {
    if (BRepAdaptor_Curve(it.Current()).GetType() != GeomAbs_Line) {
      throw std::runtime_error(cannot);
    }
    const TopoDS_Vertex& corner = it.CurrentVertex();
    std::optional<gp_Dir> leaving;
    for (const TopoDS_Shape& edge : vertexEdges.FindFromKey(corner)) {
      if (own.Contains(edge) || BRep_Tool::Degenerated(TopoDS::Edge(edge))) {
        continue;
      }
      const BRepAdaptor_Curve line(TopoDS::Edge(edge));
      if (line.GetType() != GeomAbs_Line || (leaving && !leaving->IsParallel(line.Line().Direction(), sameAngle))) {
        throw std::runtime_error(cannot);
      }
      leaving = line.Line().Direction();
    }
    if (!leaving || std::abs(gp_Vec(*leaving).Dot(normal)) < 1e-6) {
      throw std::runtime_error(cannot);
    }
    const gp_Pnt at = BRep_Tool::Pnt(corner);
    from.push_back(at);
    to.push_back(at.Translated(gp_Vec(*leaving) * (distance / gp_Vec(*leaving).Dot(normal))));
  }
  if (from.size() < 3) {
    throw std::runtime_error(cannot);
  }
  for (const auto& [neighbour, edge] : edgeNeighbours(face, edgeFaces)) {
    if (!planeOf(neighbour)) {
      throw std::runtime_error(cannot);
    }
  }
  BRepBuilderAPI_MakePolygon bottom;
  BRepBuilderAPI_MakePolygon top;
  for (std::size_t k = 0; k < from.size(); ++k) {
    const std::size_t next = (k + 1) % from.size();
    const gp_Vec was(from[k], from[next]);
    const gp_Vec now(to[k], to[next]);
    if (now.Magnitude() < sameLength || now.Dot(was) <= 0.0) {
      throw std::runtime_error(cannot);
    }
    bottom.Add(from[k]);
    top.Add(to[k]);
  }
  bottom.Close();
  top.Close();
  BRepOffsetAPI_ThruSections loft(true, true, 1e-6);
  loft.AddWire(bottom.Wire());
  loft.AddWire(top.Wire());
  loft.Build();
  if (!loft.IsDone() || loft.Shape().IsNull() || solidsOf(loft.Shape()).size() != 1 || !soundShape(loft.Shape(), false, "checking the column")) {
    throw std::runtime_error(cannot);
  }
  // Each side lies in the plane of the neighbour it prolongs, the cap in the plane moved to, the
  // base in the plane of the face. A side in no plane of a neighbour would be a face of nobody's.
  const gp_Pnt arrival = plane->point.Translated(normal * distance);
  std::vector<std::pair<TopoDS_Shape, std::string>> named;
  for (TopExp_Explorer side(loft.Shape(), TopAbs_FACE); side.More(); side.Next()) {
    const auto sidePlane = planeOf(side.Current());
    if (!sidePlane) {
      throw std::runtime_error(cannot);
    }
    const auto lies = [&](const PlaneOf& other) {
      return sidePlane->normal.IsParallel(other.normal, 1e-9) && std::abs(gp_Vec(other.point, sidePlane->point).Dot(gp_Vec(other.normal))) < sameLength;
    };
    if (lies(PlaneOf{arrival, plane->normal})) {
      named.emplace_back(side.Current(), name);
      continue;
    }
    if (lies(*plane)) {
      continue;
    }
    bool prolongs = false;
    for (const auto& [neighbour, edge] : edgeNeighbours(face, edgeFaces)) {
      if (lies(*planeOf(neighbour))) {
        named.emplace_back(side.Current(), nameOf(neighbour));
        prolongs = true;
        break;
      }
    }
    if (!prolongs) {
      throw std::runtime_error(cannot);
    }
  }
  const auto result = [&](BRepAlgoAPI_BooleanOperation& op) {
    if (deadline->expired()) {
      outOfTime("moving the face");
    }
    if (!op.IsDone() || op.HasErrors() || op.Shape().IsNull()) {
      throw std::runtime_error(cannot);
    }
    FaceNaming naming;
    const auto bindSides = [&](bool cap) {
      for (const auto& [side, sideName] : named) {
        if ((sideName == name) != cap) {
          continue;
        }
        auto images = facesOf(op.Modified(side));
        if (images.empty() && !op.IsDeleted(side)) {
          images.push_back(side);
        }
        naming.bind(images, sideName);
      }
    };
    bindSides(true);
    inheritNames(op, input.shape, input.names, naming);
    bindSides(false);
    bindRemaining(op.Shape(), "offset:side", naming);
    return mergedSameDomain({op.Shape(), naming.inOrder(op.Shape(), "offset:")}, name);
  };
  if (distance > 0.0) {
    BRepAlgoAPI_Fuse op(input.shape, loft.Shape(), deadline->Start());
    return result(op);
  }
  BRepAlgoAPI_Cut op(input.shape, loft.Shape(), deadline->Start());
  return result(op);
}

// A neighbour along which the offset of the library has to intersect the moved plane with a round
// surface whose axis lies in it: a flat on a shaft or a cone. There the library refuses what it
// can build, and crashes the process when the plane is moved off the surface. A cylinder the plane
// touches along a line is a blend, left to the offset, which moves it with the face or refuses.
bool besideRoundAlongPlane(const TopoDS_Shape& face, const PlaneOf& plane, const TopTools_IndexedDataMapOfShapeListOfShape& edgeFaces) {
  for (const auto& [neighbour, edge] : edgeNeighbours(face, edgeFaces)) {
    const BRepAdaptor_Surface surface(TopoDS::Face(neighbour));
    switch (surface.GetType()) {
      case GeomAbs_Cylinder: {
        const gp_Ax1 axis = surface.Cylinder().Axis();
        const double fromAxis = std::abs(gp_Vec(plane.point, axis.Location()).Dot(gp_Vec(plane.normal)));
        if (std::abs(axis.Direction().Dot(plane.normal)) < sameAngle && std::abs(fromAxis - surface.Cylinder().Radius()) > sameLength) {
          return true;
        }
        break;
      }
      case GeomAbs_Cone:
        if (std::abs(surface.Cone().Axis().Direction().Dot(plane.normal)) < sameAngle) {
          return true;
        }
        break;
      case GeomAbs_Sphere:
        return true;
      default:
        break;
    }
  }
  return false;
}

// A point on a face, away from its boundary: from a grid of its parameters, so that it lies on the
// surface, where the centre of a curved face does not.
std::optional<gp_Pnt> pointOnFace(const TopoDS_Face& face) {
  double u0 = 0.0;
  double u1 = 0.0;
  double v0 = 0.0;
  double v1 = 0.0;
  BRepTools::UVBounds(face, u0, u1, v0, v1);
  const BRepAdaptor_Surface surface(face);
  constexpr int steps = 8;
  for (int i = 1; i < steps; ++i) {
    for (int j = 1; j < steps; ++j) {
      const gp_Pnt2d uv(u0 + (u1 - u0) * i / steps, v0 + (v1 - v0) * j / steps);
      if (BRepClass_FaceClassifier(face, uv, 1e-7).State() == TopAbs_IN) {
        return surface.Value(uv.X(), uv.Y());
      }
    }
  }
  return std::nullopt;
}

// A planar face moved by deleting it, which lets its neighbours grow back, and cutting what is
// left at the plane it is moved to. The cut is by the whole plane, so it is taken only when it
// stayed within the neighbours of the face: one face left in the plane, bordered by former
// neighbours only, and every other face of the body there with the area and the surface it had.
// Why not this way always: the cut needs the neighbours to close the body once the face is
// deleted, which the offset does not.
Combined recutMoved(const Combined& input, double before, const TopoDS_Shape& face, double distance, const Handle(Deadline)& deadline) {
  traced("sync.route.recut");
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(input.shape, TopAbs_FACE, faces);
  TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
  TopExp::MapShapesAndAncestors(input.shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
  const auto nameOf = [&](const TopoDS_Shape& one) { return input.names[static_cast<std::size_t>(faces.FindIndex(one)) - 1]; };
  const std::string name = nameOf(face);
  const auto plane = planeOf(face);
  if (!plane.has_value()) {
    throw std::runtime_error("only a planar face is moved by a cut");
  }
  std::set<std::string> neighbours;
  for (const auto& [neighbour, edge] : edgeNeighbours(face, edgeFaces)) {
    neighbours.insert(nameOf(neighbour));
  }
  const auto ofNeighbour = [&](const std::string& known) {
    return std::any_of(neighbours.begin(), neighbours.end(), [&](const std::string& one) { return namesFaceOrPiece(known, one); });
  };
  const std::string cannot = "the face " + name + " could not be moved by this distance: its neighbours cannot follow";
  Combined healed;
  try {
    healed = healedWithout(input, {face}, deadline);
  } catch (const TooLong&) {
    throw;
  } catch (const kernel::GeometryFault&) {
    throw;
  } catch (const std::exception&) {
    throw std::runtime_error(cannot);
  } catch (const Standard_Failure&) {
    throw std::runtime_error(cannot);
  }
  // The healing can join neighbours the face kept apart, as the two halves of an imported ball
  // across its seam: such a neighbour is kept when a point of it lies on a face of the healed body.
  std::set<std::string> joined;
  TopTools_IndexedMapOfShape healedFaces;
  TopExp::MapShapes(healed.shape, TopAbs_FACE, healedFaces);
  for (int id = 1; id <= faces.Extent(); ++id) {
    const std::string& kept = input.names[static_cast<std::size_t>(id) - 1];
    if (kept == name || !neighbours.contains(kept) ||
        std::any_of(healed.names.begin(), healed.names.end(), [&](const std::string& known) { return namesFaceOrPiece(known, kept); })) {
      continue;
    }
    const auto inside = pointOnFace(TopoDS::Face(faces(id)));
    if (!inside) {
      continue;
    }
    const TopoDS_Vertex point = BRepBuilderAPI_MakeVertex(*inside).Vertex();
    for (int image = 1; image <= healedFaces.Extent(); ++image) {
      BRepExtrema_DistShapeShape near(point, healedFaces(image));
      if (near.IsDone() && near.Value() < sameLength) {
        joined.insert(kept);
        break;
      }
    }
  }
  const gp_Pnt at = plane->point.Translated(gp_Vec(plane->normal) * distance);
  Combined output;
  try {
    const TopoDS_Face cutter = BRepBuilderAPI_MakeFace(gp_Pln(at, plane->normal)).Face();
    const TopoDS_Shape beyond = BRepPrimAPI_MakeHalfSpace(cutter, at.Translated(gp_Vec(plane->normal))).Solid();
    BRepAlgoAPI_Cut op(healed.shape, beyond, deadline->Start());
    if (deadline->expired()) {
      outOfTime("moving the face");
    }
    if (!op.IsDone() || op.HasErrors() || op.Shape().IsNull() || solidsOf(op.Shape()).size() != 1 || !soundShape(op.Shape(), false, "checking the body cut")) {
      throw std::runtime_error(cannot);
    }
    FaceNaming naming;
    inheritNames(op, healed.shape, healed.names, naming);
    bindRemaining(op.Shape(), name, naming);
    output = Combined{op.Shape(), naming.inOrder(op.Shape(), "offset:")};
  } catch (const Standard_Failure&) {
    throw std::runtime_error(cannot);
  }
  const auto caps = std::count(output.names.begin(), output.names.end(), name);
  if (caps == 0) {
    std::ostringstream text;
    text << "the face " << name << " cannot be moved by " << distance << ": there it would no longer meet the faces around it";
    throw std::runtime_error(text.str());
  }
  if (caps > 1) {
    throw std::runtime_error(cannot);
  }
  TopTools_IndexedMapOfShape after;
  TopExp::MapShapes(output.shape, TopAbs_FACE, after);
  for (const std::string& known : output.names) {
    if (std::none_of(input.names.begin(), input.names.end(), [&](const std::string& kept) { return namesFaceOrPiece(known, kept); })) {
      throw std::runtime_error(cannot);
    }
  }
  for (int id = 1; id <= faces.Extent(); ++id) {
    const std::string& kept = input.names[static_cast<std::size_t>(id) - 1];
    if (kept != name && !joined.contains(kept) &&
        std::none_of(output.names.begin(), output.names.end(), [&](const std::string& known) { return namesFaceOrPiece(known, kept); })) {
      throw std::runtime_error(cannot);
    }
    if (kept == name || neighbours.contains(kept)) {
      continue;
    }
    double area = 0.0;
    for (int image = 1; image <= after.Extent(); ++image) {
      if (namesFaceOrPiece(output.names[static_cast<std::size_t>(image) - 1], kept)) {
        area += areaOf(after(image));
      }
    }
    const double was = areaOf(faces(id));
    if (std::abs(area - was) > 1e-7 * was) {
      throw std::runtime_error(cannot);
    }
  }
  TopTools_IndexedDataMapOfShapeListOfShape afterEdges;
  TopExp::MapShapesAndAncestors(output.shape, TopAbs_EDGE, TopAbs_FACE, afterEdges);
  const auto cap = std::find(output.names.begin(), output.names.end(), name);
  for (const auto& [beside, edge] : edgeNeighbours(after(static_cast<int>(cap - output.names.begin()) + 1), afterEdges)) {
    if (!ofNeighbour(output.names[static_cast<std::size_t>(after.FindIndex(beside)) - 1])) {
      throw std::runtime_error(cannot);
    }
  }
  requireInPlace(input, output, {name}, true);
  requireVolumeFollows(input, before, {{face, distance}}, output);
  return output;
}

Combined offsetByLibrary(const Combined& input, double before, const std::vector<std::pair<TopoDS_Shape, double>>& offsets,
                         const TopoDS_Shape& solid, const Handle(Deadline)& deadline);

// Whether a planar face moved by a distance left the body as it was outside the slab the face
// swept: what the healing of a deleted face filled elsewhere passes every other check of a cut.
bool changedWithin(const Combined& input, const Combined& output, const PlaneOf& plane, double distance, const Handle(Deadline)& deadline) {
  const gp_Vec normal(plane.normal);
  const auto outside = [&](const TopoDS_Shape& body) {
    double volume = 0.0;
    for (const auto& [level, sense] : {std::pair{std::min(0.0, distance), -1.0}, std::pair{std::max(0.0, distance), 1.0}}) {
      const gp_Pnt at = plane.point.Translated(normal * level);
      const TopoDS_Shape half = BRepPrimAPI_MakeHalfSpace(BRepBuilderAPI_MakeFace(gp_Pln(at, plane.normal)).Face(), at.Translated(normal * sense)).Solid();
      BRepAlgoAPI_Common op(body, half, deadline->Start());
      if (deadline->expired()) {
        outOfTime("moving the face");
      }
      if (!op.IsDone() || op.HasErrors()) {
        return -1.0;
      }
      volume += volumeOf(op.Shape());
    }
    return volume;
  };
  const double before = outside(input.shape);
  const double after = outside(output.shape);
  return before >= 0.0 && after >= 0.0 && std::abs(after - before) <= 1e-6 * std::max(volumeOf(input.shape), 1.0);
}

// The area of the section of a body by a plane, or nothing when the boolean fails.
std::optional<double> sectionArea(const TopoDS_Shape& shape, const gp_Pnt& point, const gp_Dir& normal, const Handle(Deadline)& deadline) {
  Bnd_Box box;
  BRepBndLib::Add(shape, box, false);
  const double size = 2.0 * std::sqrt(box.SquareExtent()) + 2.0 * box.CornerMin().Distance(point) + 1.0;
  const TopoDS_Face plane = BRepBuilderAPI_MakeFace(gp_Pln(point, normal), -size, size, -size, size).Face();
  const auto section = checkBoolean<BRepAlgoAPI_Common>(shape, plane, deadline, "moving the face");
  if (!section) {
    return std::nullopt;
  }
  GProp_GProps props;
  surfaceProperties(*section, props);
  return props.Mass();
}

// Whether a planar face moved by a cut changed the body by what its slab holds, the body being
// unchanged outside it (`changedWithin`). Between neighbours that are planes or run along the
// normal, the change of section across the slab is a quadratic of the height, so Simpson's rule
// on its two ends, the face and the cap, and on its middle, measured, is exact; it is off only where
// a vertex sweeps across another face inside the slab, which the cut then refuses.
bool filledAsSwept(const Combined& input, const Combined& output, const TopoDS_Shape& face, const PlaneOf& plane, double distance,
                   const Handle(Deadline)& deadline) {
  TopTools_IndexedMapOfShape after;
  TopExp::MapShapes(output.shape, TopAbs_FACE, after);
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(input.shape, TopAbs_FACE, faces);
  const std::string& name = input.names[static_cast<std::size_t>(faces.FindIndex(face)) - 1];
  const auto cap = std::find(output.names.begin(), output.names.end(), name);
  if (cap == output.names.end()) {
    return false;
  }
  const gp_Pnt middle = plane.point.Translated(gp_Vec(plane.normal) * (distance / 2.0));
  const auto was = sectionArea(input.shape, middle, plane.normal, deadline);
  const auto now = sectionArea(output.shape, middle, plane.normal, deadline);
  if (!was || !now) {
    return false;
  }
  const double ends = areaOf(face) + areaOf(after(static_cast<int>(cap - output.names.begin()) + 1));
  const double expected = distance / 6.0 * ends + std::abs(distance) * 2.0 / 3.0 * (*now - *was);
  const double before = volumeOf(input.shape);
  return std::abs(volumeOf(output.shape) - before - expected) <= 1e-5 * std::abs(distance) * ends + 1e-7 * std::max(before, 1.0);
}

// A whole cylinder whose every edge but its seam runs round it at one of its two ends, on a plane
// square to its axis (imported circles often come as splines), offset:
// the ring between its radius and the new one is added or taken away, and the planes grow or shrink
// over it. The offset of the library faults on some such holes of imported parts (a null edge where
// it intersects the neighbours, a broken solid in its final check); the ring needs no intersection.
// Nothing when the ring holds anything but air or anything but material: the other routes judge then.
std::optional<Combined> ringMoved(const Combined& input, const TopoDS_Shape& face, double distance, const Handle(Deadline)& deadline) {
  traced("sync.route.ring");
  const BRepAdaptor_Surface surface(TopoDS::Face(face));
  if (surface.GetType() != GeomAbs_Cylinder || solidsOf(input.shape).size() != 1) {
    return std::nullopt;
  }
  double u0 = 0.0;
  double u1 = 0.0;
  double v0 = 0.0;
  double v1 = 0.0;
  BRepTools::UVBounds(TopoDS::Face(face), u0, u1, v0, v1);
  if (u1 - u0 < 2.0 * std::numbers::pi - 1e-9) {
    return std::nullopt;
  }
  const gp_Cylinder cylinder = surface.Cylinder();
  const gp_Dir along = cylinder.Axis().Direction();
  TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
  TopExp::MapShapesAndAncestors(input.shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
  for (TopExp_Explorer edge(face, TopAbs_EDGE); edge.More(); edge.Next()) {
    const TopoDS_Edge& one = TopoDS::Edge(edge.Current());
    if (BRep_Tool::Degenerated(one) || BRep_Tool::IsClosed(one, TopoDS::Face(face))) {
      continue;
    }
    if (!edgeFaces.Contains(one)) {
      return std::nullopt;
    }
    const BRepAdaptor_Curve curve(one);
    for (int k = 0; k <= 4; ++k) {
      const gp_Pnt at = curve.Value(curve.FirstParameter() + (curve.LastParameter() - curve.FirstParameter()) * k / 4.0);
      double u = 0.0;
      double v = 0.0;
      ElSLib::Parameters(cylinder, at, u, v);
      if (std::min(std::abs(v - v0), std::abs(v - v1)) > sameLength || ElSLib::Value(u, v, cylinder).Distance(at) > sameLength) {
        return std::nullopt;
      }
    }
    for (const TopoDS_Shape& other : edgeFaces.FindFromKey(one)) {
      if (other.IsSame(face)) {
        continue;
      }
      const auto plane = planeOf(other);
      if (!plane || !plane->normal.IsParallel(along, sameAngle)) {
        return std::nullopt;
      }
    }
  }
  const double radius = cylinder.Radius();
  const double wanted = radius + radiusSense(TopoDS::Face(face)) * distance;
  if (!(wanted > sameLength)) {
    return std::nullopt;
  }
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(input.shape, TopAbs_FACE, faces);
  const std::string name = input.names[static_cast<std::size_t>(faces.FindIndex(face)) - 1];
  try {
    const gp_Ax2 base(cylinder.Location().Translated(gp_Vec(along) * v0), along);
    const double length = v1 - v0;
    const TopoDS_Shape outer = BRepPrimAPI_MakeCylinder(base, std::max(radius, wanted), length).Shape();
    const TopoDS_Shape inner = BRepPrimAPI_MakeCylinder(base, std::min(radius, wanted), length).Shape();
    BRepAlgoAPI_Cut annulus(outer, inner);
    if (!annulus.IsDone() || annulus.HasErrors()) {
      return std::nullopt;
    }
    const TopoDS_Shape ring = annulus.Shape();
    const double held = std::numbers::pi * std::abs(wanted * wanted - radius * radius) * length;
    // A boolean of the whole body polls only between its phases: it runs on a copy, named there, so
    // that the clock of the edit bounds it.
    std::optional<Combined> fused;
    {
      const timing::Stage stage("sync.ring");
      fused = offThread("moving the face", [own = Combined{copied(input.shape, false), input.names}, ring, wanted, name, fuse = distance > 0.0,
                                            deadline]() -> std::optional<Combined> {
        TopTools_ListOfShape arguments;
        arguments.Append(own.shape);
        TopTools_ListOfShape tools;
        tools.Append(ring);
        BRepAlgoAPI_BooleanOperation op;
        op.SetOperation(fuse ? BOPAlgo_FUSE : BOPAlgo_CUT);
        op.SetArguments(arguments);
        op.SetTools(tools);
        op.SetRunParallel(false);
        op.Build(deadline->Start());
        if (deadline->expired()) {
          outOfTime("moving the face");
        }
        if (!op.IsDone() || op.HasErrors() || op.Shape().IsNull() || solidsOf(op.Shape()).size() != 1) {
          return std::nullopt;
        }
        FaceNaming naming;
        for (TopExp_Explorer side(ring, TopAbs_FACE); side.More(); side.Next()) {
          const BRepAdaptor_Surface round(TopoDS::Face(side.Current()));
          if (round.GetType() == GeomAbs_Cylinder && std::abs(round.Cylinder().Radius() - wanted) < sameLength) {
            auto images = facesOf(op.Modified(side.Current()));
            if (images.empty() && !op.IsDeleted(side.Current())) {
              images.push_back(side.Current());
            }
            naming.bind(images, name);
          }
        }
        inheritNames(op, own.shape, own.names, naming);
        bindRemaining(op.Shape(), "offset:side", naming);
        return Combined{op.Shape(), naming.inOrder(op.Shape(), "offset:")};
      });
    }
    if (!fused || !soundShape(fused->shape, false, "checking the face moved")) {
      return std::nullopt;
    }
    const double before = volumeOf(input.shape);
    const double change = offThread("checking the face moved", [own = copied(fused->shape, false)] { return volumeOf(own); }) - before;
    if (std::abs(change - (distance > 0.0 ? held : -held)) > 1e-6 * held + 1e-7 * std::max(before, 1.0)) {
      return std::nullopt;
    }
    Combined output = mergedOffThread(*fused, name);
    if (output.names.size() != input.names.size() || std::count(output.names.begin(), output.names.end(), name) != 1 ||
        std::any_of(output.names.begin(), output.names.end(), [](const std::string& one) { return one.starts_with("offset:"); }) ||
        !soundShape(output.shape, false, "checking the face moved")) {
      return std::nullopt;
    }
    requireInPlace(input, output, {name});
    return output;
  } catch (const TooLong&) {
    throw;
  } catch (const std::runtime_error&) {
    return std::nullopt;
  } catch (const Standard_Failure& failure) {
    tracedFailure(failure);
    return std::nullopt;
  }
}

// A planar face moved into the body where nothing but it and its neighbours reaches the slab it
// sweeps, and nothing of the body lies beyond its plane: the neighbours are trimmed at the new plane,
// which is the body kept on the inner side of it. The offset of the library takes away less than
// the slab under the cap of a loft, and the cap cannot be deleted to cut the body instead.
std::optional<Combined> capCut(const Combined& input, const TopoDS_Shape& face, const PlaneOf& plane, double distance, const Handle(Deadline)& deadline) {
  traced("sync.route.cap");
  if (!(distance < 0.0) || solidsOf(input.shape).size() != 1) {
    return std::nullopt;
  }
  TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
  TopExp::MapShapesAndAncestors(input.shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
  TopTools_MapOfShape near;
  near.Add(face);
  for (const auto& [neighbour, edge] : edgeNeighbours(face, edgeFaces)) {
    near.Add(neighbour);
  }
  gp_Trsf toPlane;
  toPlane.SetTransformation(gp_Ax3(plane.point, plane.normal));
  for (TopExp_Explorer one(input.shape, TopAbs_FACE); one.More(); one.Next()) {
    Bnd_Box box;
    BRepBndLib::AddOptimal(one.Current().Moved(TopLoc_Location(toPlane)), box, false, false);
    const double top = box.CornerMax().Z();
    if (top > sameLength || (!near.Contains(one.Current()) && top > distance + sameLength)) {
      return std::nullopt;
    }
  }
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(input.shape, TopAbs_FACE, faces);
  const std::string name = input.names[static_cast<std::size_t>(faces.FindIndex(face)) - 1];
  try {
    const gp_Pnt at = plane.point.Translated(gp_Vec(plane.normal) * distance);
    const TopoDS_Shape half = BRepPrimAPI_MakeHalfSpace(BRepBuilderAPI_MakeFace(gp_Pln(at, plane.normal)).Face(), at.Translated(gp_Vec(plane.normal) * -1.0)).Solid();
    TopTools_ListOfShape arguments;
    arguments.Append(input.shape);
    TopTools_ListOfShape tools;
    tools.Append(half);
    BRepAlgoAPI_Common op;
    op.SetArguments(arguments);
    op.SetTools(tools);
    op.SetRunParallel(false);
    op.SetNonDestructive(true);
    op.Build(deadline->Start());
    if (deadline->expired()) {
      outOfTime("moving the face");
    }
    if (!op.IsDone() || op.HasErrors() || op.Shape().IsNull() || solidsOf(op.Shape()).size() != 1 || !soundShape(op.Shape(), true, "checking the face moved")) {
      return std::nullopt;
    }
    FaceNaming naming;
    for (TopExp_Explorer side(half, TopAbs_FACE); side.More(); side.Next()) {
      naming.bind(facesOf(op.Modified(side.Current())), name);
    }
    inheritNames(op, input.shape, input.names, naming);
    bindRemaining(op.Shape(), "offset:side", naming);
    Combined output{op.Shape(), naming.inOrder(op.Shape(), "offset:")};
    if (std::count(output.names.begin(), output.names.end(), name) != 1 ||
        std::any_of(output.names.begin(), output.names.end(), [](const std::string& one) { return one.starts_with("offset:"); })) {
      return std::nullopt;
    }
    requireInPlace(input, output, {name});
    return output;
  } catch (const TooLong&) {
    throw;
  } catch (const std::runtime_error&) {
    return std::nullopt;
  } catch (const Standard_Failure& failure) {
    tracedFailure(failure);
    return std::nullopt;
  }
}

// An edge of `curve` from `from` at `start` to `to` at `end`, oriented to run that way whichever
// parameter is the larger. A vertex that misses the curve is widened to it.
TopoDS_Edge edgeAlong(const Handle(Geom_Curve)& curve, double from, const TopoDS_Vertex& start, double to, const TopoDS_Vertex& end) {
  const bool forward = from < to;
  BRep_Builder builder;
  TopoDS_Edge edge;
  builder.MakeEdge(edge, curve, Precision::Confusion());
  builder.Add(edge, (forward ? start : end).Oriented(TopAbs_FORWARD));
  builder.Add(edge, (forward ? end : start).Oriented(TopAbs_REVERSED));
  builder.Range(edge, std::min(from, to), std::max(from, to));
  for (const auto& [vertex, at] : {std::pair{start, from}, std::pair{end, to}}) {
    const double gap = curve->Value(at).Distance(BRep_Tool::Pnt(vertex));
    if (gap > BRep_Tool::Tolerance(vertex)) {
      builder.UpdateVertex(vertex, 1.01 * gap);
    }
  }
  return TopoDS::Edge(forward ? TopoDS_Shape(edge) : edge.Reversed());
}

TopoDS_Face faceOn(const Handle(Geom_Surface)& surface, const TopLoc_Location& location, const std::vector<TopoDS_Wire>& wires, double precision) {
  BRep_Builder builder;
  TopoDS_Face made;
  builder.MakeFace(made, surface, location, Precision::Confusion());
  for (const TopoDS_Wire& wire : wires) {
    builder.Add(made, wire);
  }
  ShapeFix_Face fix(made);
  fix.SetPrecision(precision);
  fix.SetMaxTolerance(std::max(10.0 * precision, 1e-3));
  // Its fix of a cone seen as degenerated at the apex reads a null pointer (SIGSEGV) on a strip of a
  // cone of an imported part: a strip never holds an apex, which `localCell` refuses beforehand.
  fix.FixPeriodicDegeneratedMode() = 0;
  fix.Perform();
  return fix.Face();
}

// The distance from a point to a surface: worked out on its own geometry for planes, cylinders and
// cones, projected within the bounds of the surface otherwise.
double distanceToSurface(const gp_Pnt& point, const Handle(Geom_Surface)& surface) {
  const GeomAdaptor_Surface adaptor(surface);
  switch (adaptor.GetType()) {
    case GeomAbs_Plane:
      return adaptor.Plane().Distance(point);
    case GeomAbs_Cylinder: {
      const gp_Cylinder cylinder = adaptor.Cylinder();
      return std::abs(gp_Lin(cylinder.Axis()).Distance(point) - cylinder.Radius());
    }
    case GeomAbs_Cone: {
      double u = 0.0;
      double v = 0.0;
      ElSLib::Parameters(adaptor.Cone(), point, u, v);
      return ElSLib::Value(u, v, adaptor.Cone()).Distance(point);
    }
    default: {
      const Handle(ShapeAnalysis_Surface) analysis = new ShapeAnalysis_Surface(surface);
      analysis->ValueOfUV(point, Precision::Confusion());
      return analysis->Gap();
    }
  }
}

// The share of the clock of an edit the local move of a face may take, and how many it made on this
// thread: an edit that fails after one is tried again without it (`offsetAdapting`).
constexpr double localShare = 0.25;
thread_local std::uint64_t localMovesMade = 0;
thread_local bool localMoveBarred = false;

// The cell a planar face sweeps when moved locally, and the body with it added or taken away.
struct LocalCell {
  Combined output;
  double swept = 0.0;
  int edgesAdded = 0;
  int verticesAdded = 0;
  // Rails on another curve than the edge they prolong, or one the merge may not join to it: each may
  // leave the old corner between them, one edge and one vertex more.
  int railsApart = 0;
  // The faces a corner ran past the end of, which come back in their surfaces facing the other way.
  std::set<std::string> passedThrough;
  // The names of the walls a step leaves where an edge of the face runs along a face in its plane.
  std::set<std::string> steps;
};

// A refusal of the local move. Its cause is named in the refusal of the whole edit when the routes
// after it fail too (`offsetAdapting`), so that a campaign can count the causes; with timings on,
// its place in the source is traced as well.
struct LocalRefusal : std::runtime_error {
  LocalRefusal(const std::string& cannot, std::string cause) : std::runtime_error(cannot + ": " + cause), why(std::move(cause)) {}
  std::string why;
};

[[noreturn]] void refusedLocally(int line, const std::string& cannot, const std::string& why) {
  if (timing::targetText() == "1") {
    std::fprintf(stderr, "[step] sync.local refused at %d: %s\n", line, why.c_str());
  }
  throw LocalRefusal(cannot, why);
}

// The kind of a face's surface, as the causes of local refusals name it.
std::string surfaceKind(const TopoDS_Face& face) {
  switch (BRepAdaptor_Surface(face, false).GetType()) {
    case GeomAbs_Plane:
      return "a planar";
    case GeomAbs_Cylinder:
      return "a cylindrical";
    case GeomAbs_Cone:
      return "a conical";
    case GeomAbs_Sphere:
      return "a spherical";
    case GeomAbs_Torus:
      return "a toroidal";
    case GeomAbs_BSplineSurface:
      return "a B-spline";
    case GeomAbs_BezierSurface:
      return "a Bezier";
    case GeomAbs_SurfaceOfRevolution:
      return "a revolved";
    case GeomAbs_SurfaceOfExtrusion:
      return "an extruded";
    case GeomAbs_OffsetSurface:
      return "an offset";
    default:
      return "a freeform";
  }
}

std::string beside(const char* step, const TopoDS_Face& face) { return std::string(step) + ", beside " + surfaceKind(face) + " face"; }

// Why the local move of the edit under way was refused, for the refusal of the whole edit.
thread_local std::string localRefusal;

// A B-spline face prolonged by `length` across each of its open bounds, on a surface that keeps the
// parameters of the one it prolongs, so that the curves of its edges on it stand: the strips of
// a face moved out past it are then cut from the surface it now lies on, and merge back into it.
// Changes the face in place: the body is a copy of its own. False when the surface is not a
// non-rational B-spline or its prolongation moves it.
bool prolongedInPlace(const TopoDS_Face& face, double length, double near) {
  TopLoc_Location location;
  const Handle(Geom_BSplineSurface) spline = Handle(Geom_BSplineSurface)::DownCast(BRep_Tool::Surface(face, location));
  if (spline.IsNull() || spline->IsURational() || spline->IsVRational()) {
    return false;
  }
  const Handle(Geom_BSplineSurface) raised = Handle(Geom_BSplineSurface)::DownCast(spline->Copy());
  // The prolongation is made C1 from the poles: a surface of degree 1 (a plane converted) is raised first.
  raised->IncreaseDegree(std::max(raised->UDegree(), 2), std::max(raised->VDegree(), 2));
  Handle(Geom_BoundedSurface) grown(raised);
  try {
    for (const bool inU : {true, false}) {
      if (inU ? spline->IsUPeriodic() || spline->IsUClosed() : spline->IsVPeriodic() || spline->IsVClosed()) {
        continue;
      }
      for (const bool after : {true, false}) {
        GeomLib::ExtendSurfByLength(grown, length, 1, inU, after);
      }
    }
  } catch (const Standard_Failure&) {
    return false;
  }
  double u0 = 0.0;
  double u1 = 0.0;
  double v0 = 0.0;
  double v1 = 0.0;
  spline->Bounds(u0, u1, v0, v1);
  for (int i = 0; i <= 4; ++i) {
    for (int j = 0; j <= 4; ++j) {
      const double u = u0 + (u1 - u0) * i / 4.0;
      const double v = v0 + (v1 - v0) * j / 4.0;
      if (grown->Value(u, v).Distance(spline->Value(u, v)) > near / 10.0) {
        return false;
      }
    }
  }
  BRep_Builder builder;
  TopTools_IndexedMapOfShape edges;
  TopExp::MapShapes(face, TopAbs_EDGE, edges);
  for (int k = 1; k <= edges.Extent(); ++k) {
    const TopoDS_Edge edge = TopoDS::Edge(edges(k).Oriented(TopAbs_FORWARD));
    double from = 0.0;
    double to = 0.0;
    const Handle(Geom2d_Curve) along = BRep_Tool::CurveOnSurface(edge, face, from, to);
    if (along.IsNull()) {
      return false;
    }
    const double tolerance = BRep_Tool::Tolerance(edge);
    if (BRep_Tool::IsClosed(edge, face)) {
      const Handle(Geom2d_Curve) back = BRep_Tool::CurveOnSurface(TopoDS::Edge(edge.Reversed()), face, from, to);
      builder.UpdateEdge(edge, along, back, grown, location, tolerance);
    } else {
      builder.UpdateEdge(edge, along, grown, location, tolerance);
    }
  }
  builder.UpdateFace(face, grown, location, BRep_Tool::Tolerance(face));
  return true;
}

// Where a curve crosses the plane through `origin` square to `normal`, from `start` towards `end` and
// short of it: the sign of the height changes between samples, then bisected.
std::optional<double> crossingOf(const Handle(Geom_Curve)& curve, double start, double end, const gp_Pnt& origin, const gp_Dir& normal, double near) {
  const auto height = [&](double t) { return gp_Vec(origin, curve->Value(t)).Dot(gp_Vec(normal)); };
  constexpr int samples = 64;
  double low = start;
  double atLow = height(low);
  if (std::abs(atLow) < near) {
    return std::nullopt;
  }
  for (int k = 1; k <= samples; ++k) {
    const double high = start + (end - start) * k / samples;
    const double atHigh = height(high);
    if (atLow * atHigh <= 0.0) {
      double a = low;
      double b = high;
      for (int step = 0; step < 60 && std::abs(b - a) > Precision::PConfusion(); ++step) {
        const double middle = (a + b) / 2.0;
        (height(middle) * atLow <= 0.0 ? b : a) = middle;
      }
      return (a + b) / 2.0;
    }
    low = high;
    atLow = atHigh;
  }
  return std::nullopt;
}

// `crossingOf` on the far side of `start` from `end`, as far as the curve runs: a periodic curve up to
// the far end of its edge round the period, an unbounded one in spans doubled from the edge's own.
std::optional<double> crossingBeyond(const Handle(Geom_Curve)& curve, double start, double end, const gp_Pnt& origin, const gp_Dir& normal, double near) {
  const double away = end > start ? -1.0 : 1.0;
  double limit = away < 0.0 ? curve->FirstParameter() : curve->LastParameter();
  if (curve->IsPeriodic()) {
    limit = start + away * (curve->Period() - std::abs(end - start));
  }
  double span = std::max(std::abs(end - start), 1e-3);
  for (int k = 0; k < 16; ++k, span *= 2.0) {
    const bool last = !Precision::IsInfinite(limit) && std::abs(limit - start) <= span;
    if (auto found = crossingOf(curve, start, last ? limit : start + away * span, origin, normal, near)) {
      return found;
    }
    if (last) {
      break;
    }
  }
  return std::nullopt;
}

// A neighbour prolonged along its own surface before the cell was built (`prolongedInPlace`).
struct ProlongedFace {
  Handle(Geom_Surface) surface;
  TopLoc_Location location;
  std::string name;
};

// The faces of a body that lie on the surface of a prolonged neighbour, its strips and itself, made
// one face on that surface again, bounded by the edges they do not share, under the neighbour's
// name. The merge of the library would rebuild a B-spline that is flat on a plane. The vertices of
// the edges shared go into `freed`, so that the edges they split may join.
Combined prolongedMerged(const Combined& input, const std::vector<ProlongedFace>& prolonged, TopTools_IndexedMapOfShape& freed, const std::string& cannot) {
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(input.shape, TopAbs_FACE, faces);
  Handle(BRepTools_ReShape) reshape = new BRepTools_ReShape();
  std::vector<std::pair<TopoDS_Face, std::string>> made;
  for (const ProlongedFace& one : prolonged) {
    // The sewing of the cell and the boolean may carry a strip over to a copy of the surface: a
    // face whose surface gives the same points at the same parameters is on it, and the curves of
    // its edges stand on the prolonged surface as they are.
    const Handle(Geom_Surface) placed = Handle(Geom_Surface)::DownCast(one.surface->Transformed(one.location.Transformation()));
    BRep_Builder builder;
    std::vector<TopoDS_Face> group;
    for (int id = 1; id <= faces.Extent(); ++id) {
      const TopoDS_Face& face = TopoDS::Face(faces(id));
      TopLoc_Location location;
      const Handle(Geom_Surface) surface = BRep_Tool::Surface(face, location);
      if (surface == one.surface && location == one.location) {
        group.push_back(face);
        continue;
      }
      if (surface.IsNull() || surface->DynamicType() != one.surface->DynamicType()) {
        continue;
      }
      double u0 = 0.0;
      double u1 = 0.0;
      double v0 = 0.0;
      double v1 = 0.0;
      BRepTools::UVBounds(face, u0, u1, v0, v1);
      const Handle(Geom_Surface) own = BRep_Tool::Surface(face);
      bool same = true;
      for (int i = 0; i <= 2 && same; ++i) {
        for (int j = 0; j <= 2 && same; ++j) {
          const double u = u0 + (u1 - u0) * i / 2.0;
          const double v = v0 + (v1 - v0) * j / 2.0;
          same = own->Value(u, v).Distance(placed->Value(u, v)) < Precision::Confusion();
        }
      }
      if (!same) {
        continue;
      }
      for (TopExp_Explorer edge(face, TopAbs_EDGE); edge.More(); edge.Next()) {
        const TopoDS_Edge& one2d = TopoDS::Edge(edge.Current());
        double from = 0.0;
        double to = 0.0;
        const Handle(Geom2d_Curve) along = BRep_Tool::CurveOnSurface(TopoDS::Edge(one2d.Oriented(TopAbs_FORWARD)), face, from, to);
        if (along.IsNull()) {
          refusedLocally(__LINE__, cannot, "the strip of a prolonged neighbour cannot be merged back into it");
        }
        if (BRep_Tool::IsClosed(one2d, face)) {
          const Handle(Geom2d_Curve) back = BRep_Tool::CurveOnSurface(TopoDS::Edge(one2d.Oriented(TopAbs_REVERSED)), face, from, to);
          builder.UpdateEdge(one2d, along, back, one.surface, one.location, BRep_Tool::Tolerance(one2d));
        } else {
          builder.UpdateEdge(one2d, along, one.surface, one.location, BRep_Tool::Tolerance(one2d));
        }
        builder.Range(one2d, one.surface, one.location, from, to);
      }
      group.push_back(face);
    }
    if (group.size() < 2) {
      continue;
    }
    if (std::any_of(group.begin(), group.end(), [&](const TopoDS_Face& face) { return face.Orientation() != group.front().Orientation(); })) {
      refusedLocally(__LINE__, cannot, "the strip of a prolonged neighbour faces the other way");
    }
    // An edge in two faces of the group is shared; the others bound the face made, run as the faces
    // run them on their common surface.
    TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
    for (const TopoDS_Face& face : group) {
      TopExp::MapShapesAndAncestors(face, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
    }
    std::vector<TopoDS_Edge> bounding;
    double tolerance = Precision::Confusion();
    for (const TopoDS_Face& face : group) {
      tolerance = std::max(tolerance, BRep_Tool::Tolerance(face));
      for (TopExp_Explorer edge(face.Oriented(TopAbs_FORWARD), TopAbs_EDGE); edge.More(); edge.Next()) {
        TopTools_MapOfShape owners;
        for (const TopoDS_Shape& owner : edgeFaces.FindFromKey(edge.Current())) {
          owners.Add(owner);
        }
        if (owners.Extent() > 1) {
          TopExp::MapShapes(edge.Current(), TopAbs_VERTEX, freed);
        } else {
          bounding.push_back(TopoDS::Edge(edge.Current()));
        }
      }
    }
    TopoDS_Face merged;
    builder.MakeFace(merged, one.surface, one.location, tolerance);
    while (!bounding.empty()) {
      TopoDS_Wire wire;
      builder.MakeWire(wire);
      const TopoDS_Vertex start = TopExp::FirstVertex(bounding.front(), true);
      TopoDS_Vertex reached = TopExp::LastVertex(bounding.front(), true);
      builder.Add(wire, bounding.front());
      bounding.erase(bounding.begin());
      while (!reached.IsSame(start)) {
        const auto next = std::find_if(bounding.begin(), bounding.end(), [&](const TopoDS_Edge& edge) { return TopExp::FirstVertex(edge, true).IsSame(reached); });
        if (next == bounding.end()) {
          refusedLocally(__LINE__, cannot, "the strip of a prolonged neighbour does not close round it");
        }
        builder.Add(wire, *next);
        reached = TopExp::LastVertex(*next, true);
        bounding.erase(next);
      }
      wire.Closed(true);
      builder.Add(merged, wire);
    }
    if (!BRepCheck_Analyzer(merged).IsValid()) {
      refusedLocally(__LINE__, cannot, "the strip of a prolonged neighbour cannot be merged back into it");
    }
    merged.Orientation(group.front().Orientation());
    reshape->Replace(group.front(), merged);
    for (std::size_t k = 1; k < group.size(); ++k) {
      reshape->Remove(group[k]);
    }
    made.emplace_back(merged, one.name);
  }
  if (made.empty()) {
    return input;
  }
  Combined output{reshape->Apply(input.shape), {}};
  TopTools_IndexedMapOfShape after;
  TopExp::MapShapes(output.shape, TopAbs_FACE, after);
  for (int id = 1; id <= after.Extent(); ++id) {
    const auto rebuilt = std::find_if(made.begin(), made.end(), [&](const auto& pair) { return pair.first.IsSame(after(id)); });
    const int was = faces.FindIndex(after(id));
    if (rebuilt == made.end() && was == 0) {
      refusedLocally(__LINE__, cannot, "the strip of a prolonged neighbour cannot be merged back into it");
    }
    output.names.push_back(rebuilt != made.end() ? rebuilt->second : input.names[static_cast<std::size_t>(was) - 1]);
  }
  return output;
}

// A planar face moved by rebuilding only around it: each neighbour keeps its surface, extended where
// the face moves out past it, each edge leaving a corner is slid or prolonged to the plane the face
// goes to, and the cell those faces bound between the two planes is added to the body or taken from
// it. A corner where several edges leave gains an edge on each face between them. Refused, for the
// other routes, where a neighbour would vanish, and around faces other than planes, cylinders and
// cones. Runs on a body of its own: `localMoved` checks what it gives.
LocalCell localCell(const Combined& input, const TopoDS_Shape& face, double distance, const Handle(Deadline)& deadline) {
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(input.shape, TopAbs_FACE, faces);
  TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
  TopExp::MapShapesAndAncestors(input.shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
  TopTools_IndexedDataMapOfShapeListOfShape vertexEdges;
  TopExp::MapShapesAndAncestors(input.shape, TopAbs_VERTEX, TopAbs_EDGE, vertexEdges);
  const auto nameOf = [&](const TopoDS_Shape& one) {
    const int index = faces.FindIndex(one);
    if (index == 0) {
      throw std::runtime_error("a face around the one moved is not in the body");
    }
    return input.names[static_cast<std::size_t>(index) - 1];
  };
  const std::string name = nameOf(face);
  const std::string cannot = "the face " + name + " could not be moved by this distance around its neighbours";
  const auto plane = planeOf(face);
  if (!plane.has_value()) {
    refusedLocally(__LINE__, cannot, "the face is not planar");
  }
  const gp_Vec shift = gp_Vec(plane->normal) * distance;
  const Handle(Geom_Plane) target = new Geom_Plane(gp_Pln(plane->point.Translated(shift), plane->normal));
  TopTools_IndexedMapOfShape own;
  TopExp::MapShapes(face, TopAbs_EDGE, own);
  TopTools_IndexedMapOfShape corners;
  TopExp::MapShapes(face, TopAbs_VERTEX, corners);
  double tolerance = Precision::Confusion();
  for (int k = 1; k <= own.Extent(); ++k) {
    tolerance = std::max(tolerance, BRep_Tool::Tolerance(TopoDS::Edge(own(k))));
  }
  for (int k = 1; k <= corners.Extent(); ++k) {
    tolerance = std::max(tolerance, BRep_Tool::Tolerance(TopoDS::Vertex(corners(k))));
  }
  const double near = std::max(1e-5, 2.0 * tolerance);
  const auto otherFace = [&](const TopoDS_Shape& edge, const TopoDS_Shape& one) {
    const TopTools_ListOfShape& around = edgeFaces.FindFromKey(edge);
    if (around.Extent() != 2 || around.First().IsSame(around.Last())) {
      refusedLocally(__LINE__, cannot, "an edge of it does not lie between two faces");
    }
    return TopoDS::Face(around.First().IsSame(one) ? around.Last() : around.First());
  };
  const auto neighbourOf = [&](const TopoDS_Shape& edge) { return otherFace(edge, face); };
  for (int k = 1; k <= own.Extent(); ++k) {
    if (BRep_Tool::Degenerated(TopoDS::Edge(own(k)))) {
      refusedLocally(__LINE__, cannot, "the face has a degenerated edge");
    }
  }
  // The face along an edge leaving a corner that a refusal names: one that is not planar first.
  const auto alongEdge = [&](const TopoDS_Shape& edge) {
    TopoDS_Face named;
    for (const TopoDS_Shape& side : edgeFaces.FindFromKey(edge)) {
      if (named.IsNull() || BRepAdaptor_Surface(TopoDS::Face(side), false).GetType() != GeomAbs_Plane) {
        named = TopoDS::Face(side);
      }
    }
    return named;
  };
  // A face lying in the plane of the face moved, across one of its edges: the step it leaves gets a
  // wall of its own, swept from that edge.
  const auto inPlane = [&](const TopoDS_Face& other) {
    const auto at = planeOf(other);
    return at && at->normal.IsParallel(plane->normal, sameAngle) && std::abs(gp_Vec(plane->point, at->point).Dot(gp_Vec(plane->normal))) < near;
  };
  std::vector<ProlongedFace> prolonged;
  // Moved out, the faces round it that are bounded B-splines are prolonged first, so that the plane
  // moved to still meets them; inward, it meets them within their bounds.
  if (distance > 0.0) {
    TopTools_IndexedMapOfShape around;
    for (int k = 1; k <= corners.Extent(); ++k) {
      for (const TopoDS_Shape& edge : vertexEdges.FindFromKey(corners(k))) {
        for (const TopoDS_Shape& side : edgeFaces.FindFromKey(edge)) {
          if (!side.IsSame(face)) {
            around.Add(side);
          }
        }
      }
    }
    for (int k = 1; k <= around.Extent(); ++k) {
      const TopoDS_Face& side = TopoDS::Face(around(k));
      if (prolongedInPlace(side, 4.0 * distance + near, near)) {
        TopLoc_Location location;
        const Handle(Geom_Surface) surface = BRep_Tool::Surface(side, location);
        prolonged.push_back({surface, location, nameOf(side)});
      }
    }
  }
  // The cell is built on a copy of the face, so that the boolean shares nothing with the body.
  BRepBuilderAPI_Copy copier(face, true, false);
  const TopoDS_Face base = TopoDS::Face(copier.Shape());
  const auto copied = [&](const TopoDS_Shape& shape) { return copier.ModifiedShape(shape); };

  // Where an edge leaving a corner meets the plane the face goes to, and the rail from the corner to
  // there along it: prolonged past the corner where the face moves out, short of its far end inward.
  struct Rail {
    TopoDS_Vertex arrival;
    TopoDS_Edge edge;
    // Climbs along the normal beside a step, as a new edge.
    bool step = false;
  };
  int stepCorners = 0;
  int railsApart = 0;
  std::set<std::string> passedThrough;
  TopTools_IndexedMapOfShape outline;
  TopExp::MapShapes(BRepTools::OuterWire(TopoDS::Face(face)), TopAbs_VERTEX, outline);
  const auto railAlong = [&](const TopoDS_Vertex& corner, const TopoDS_Edge& leaving, bool single) -> Rail {
    const gp_Pnt at = BRep_Tool::Pnt(corner);
    TopoDS_Vertex first;
    TopoDS_Vertex last;
    TopExp::Vertices(leaving, first, last);
    if (first.IsNull() || last.IsNull() || first.IsSame(last)) {
      refusedLocally(__LINE__, cannot, "an edge leaving a corner is closed");
    }
    double from = 0.0;
    double to = 0.0;
    Handle(Geom_Curve) curve = BRep_Tool::Curve(leaving, from, to);
    if (curve.IsNull()) {
      refusedLocally(__LINE__, cannot, "an edge leaving a corner has no curve");
    }
    while (curve->IsKind(STANDARD_TYPE(Geom_TrimmedCurve))) {
      curve = Handle(Geom_TrimmedCurve)::DownCast(curve)->BasisCurve();
    }
    double start = BRep_Tool::Parameter(corner, leaving);
    const TopoDS_Vertex& other = first.IsSame(corner) ? last : first;
    double end = BRep_Tool::Parameter(other, leaving);
    double reach = 0.0;
    bool prolongedAlong = false;
    const GeomAdaptor_Curve adaptor(curve);
    if (adaptor.GetType() == GeomAbs_Line) {
      const double along = gp_Vec(adaptor.Line().Direction()).Dot(gp_Vec(plane->normal));
      if (std::abs(along) < 1e-6) {
        // The edge of a face in the plane of the face, which stays where it is: the corner climbs
        // along the normal on the other faces along that edge, bounding the wall of the step.
        const TopTools_ListOfShape& sides = edgeFaces.FindFromKey(leaving);
        if (!single || std::none_of(sides.begin(), sides.end(), [&](const TopoDS_Shape& side) { return inPlane(TopoDS::Face(side)); })) {
          refusedLocally(__LINE__, cannot, beside("an edge leaving a corner lies in the plane of the face", alongEdge(leaving)));
        }
        const Handle(Geom_Curve) climb = new Geom_Line(gp_Lin(at, plane->normal));
        for (const TopoDS_Shape& side : sides) {
          if (inPlane(TopoDS::Face(side))) {
            continue;
          }
          for (const double fraction : {0.25, 0.5, 0.75, 1.0}) {
            if (distanceToSurface(climb->Value(fraction * distance), BRep_Tool::Surface(TopoDS::Face(side))) > near) {
              refusedLocally(__LINE__, cannot, beside("the wall of a step leaves a face along a corner", TopoDS::Face(side)));
            }
          }
        }
        Rail made;
        made.arrival = BRepBuilderAPI_MakeVertex(climb->Value(distance));
        made.edge = edgeAlong(climb, 0.0, TopoDS::Vertex(copied(corner)), distance, made.arrival);
        made.step = true;
        ++stepCorners;
        return made;
      }
      reach = start + distance / along;
    } else if (adaptor.GetType() == GeomAbs_Circle) {
      // Where the circle crosses the plane: a cos t + b sin t = c in the frame of the circle.
      const gp_Circ circle = adaptor.Circle();
      const gp_Vec normal(plane->normal);
      const double a = circle.Radius() * normal.Dot(gp_Vec(circle.XAxis().Direction()));
      const double b = circle.Radius() * normal.Dot(gp_Vec(circle.YAxis().Direction()));
      const double c = normal.Dot(gp_Vec(circle.Location(), target->Pln().Location()));
      const double reachable = std::hypot(a, b);
      if (!(reachable > Precision::Confusion()) || std::abs(c) > reachable) {
        refusedLocally(__LINE__, cannot, beside("an arc leaving a corner does not reach the plane moved to", alongEdge(leaving)));
      }
      std::optional<double> best;
      for (const double sign : {1.0, -1.0}) {
        const double w = ElCLib::InPeriod(std::atan2(b, a) + sign * std::acos(c / reachable), start - std::numbers::pi, start + std::numbers::pi);
        if (!best || std::abs(w - start) < std::abs(*best - start)) {
          best = w;
        }
      }
      reach = *best;
    } else {
      // Any other curve is followed within its edge, or, where it must be prolonged past the corner
      // (moved out, or moved in with the edge rising from the corner), along its trace on a face along
      // it when that trace is a line of the face's parameters: the iso of that surface, or a line of a
      // plane. A B-spline face is followed within its bounds, prolonged above when moved out.
      auto crossing = crossingOf(curve, start, end, target->Pln().Location(), plane->normal, near);
      const double rising = gp_Vec(plane->point, curve->Value(start + 0.05 * (end - start))).Dot(gp_Vec(plane->normal));
      const bool beyond = distance > 0.0 || rising * distance < 0.0;
      for (TopTools_ListIteratorOfListOfShape side(edgeFaces.FindFromKey(leaving)); !crossing && beyond && side.More(); side.Next()) {
        const TopoDS_Face& one = TopoDS::Face(side.Value());
        Handle(Geom_Surface) on = BRep_Tool::Surface(one);
        while (on->IsKind(STANDARD_TYPE(Geom_RectangularTrimmedSurface))) {
          on = Handle(Geom_RectangularTrimmedSurface)::DownCast(on)->BasisSurface();
        }
        const Handle(Geom_BSplineSurface) spline = Handle(Geom_BSplineSurface)::DownCast(on);
        double first2d = 0.0;
        double last2d = 0.0;
        Handle(Geom2d_Curve) trace = BRep_Tool::CurveOnSurface(leaving, one, first2d, last2d);
        while (!trace.IsNull() && trace->IsKind(STANDARD_TYPE(Geom2d_TrimmedCurve))) {
          trace = Handle(Geom2d_TrimmedCurve)::DownCast(trace)->BasisCurve();
        }
        const Handle(Geom2d_Line) line = Handle(Geom2d_Line)::DownCast(trace);
        // A seam of a closed elementary surface is followed too: both its traces give the same iso.
        if (line.IsNull() || (!spline.IsNull() && (BRep_Tool::IsClosed(leaving, one) || !(distance > 0.0)))) {
          continue;
        }
        const Handle(Geom_Plane) flat = Handle(Geom_Plane)::DownCast(on);
        const bool alongV = std::abs(line->Direction().X()) < 1e-9;
        const bool alongU = std::abs(line->Direction().Y()) < 1e-9;
        if (!alongV && !alongU) {
          if (flat.IsNull()) {
            continue;
          }
          // A line of the plane's parameters is a line in space, with the same parameter.
          const gp_Ax3 frame = flat->Pln().Position();
          const gp_Vec direction = gp_Vec(frame.XDirection()) * line->Direction().X() + gp_Vec(frame.YDirection()) * line->Direction().Y();
          const Handle(Geom_Curve) across = new Geom_Line(gp_Lin(flat->Value(line->Location().X(), line->Location().Y()), gp_Dir(direction)));
          crossing = crossingBeyond(across, start, end, target->Pln().Location(), plane->normal, near);
          if (crossing) {
            curve = across;
            prolongedAlong = true;
            ++railsApart;
          }
          continue;
        }
        const gp_Pnt2d from2d = trace->Value(start);
        const gp_Pnt2d to2d = trace->Value(end);
        const double s = alongV ? from2d.Y() : from2d.X();
        const double e = alongV ? to2d.Y() : to2d.X();
        const Handle(Geom_Curve) iso = alongV ? on->UIso(from2d.X()) : on->VIso(from2d.Y());
        if (spline.IsNull()) {
          crossing = crossingBeyond(iso, s, e, target->Pln().Location(), plane->normal, near);
        } else {
          double u0 = 0.0;
          double u1 = 0.0;
          double v0 = 0.0;
          double v1 = 0.0;
          spline->Bounds(u0, u1, v0, v1);
          const double bound = s > e ? (alongV ? v1 : u1) : (alongV ? v0 : u0);
          crossing = crossingOf(iso, s, bound, target->Pln().Location(), plane->normal, near);
        }
        if (crossing) {
          curve = iso;
          start = s;
          end = e;
          prolongedAlong = true;
          // The iso of an elementary surface is another curve than the edge's, which the merge may
          // not join to it.
          railsApart += spline.IsNull() ? 1 : 0;
        }
      }
      // Prolonged past the corner, an edge between two faces of elementary surfaces runs on where they
      // meet: along its own curve when that is a conic, else along the branch of the intersection of
      // their surfaces through the corner.
      const TopTools_ListOfShape& sides = edgeFaces.FindFromKey(leaving);
      const auto elementary = [](const TopoDS_Shape& side) {
        const GeomAbs_SurfaceType kind = GeomAdaptor_Surface(BRep_Tool::Surface(TopoDS::Face(side))).GetType();
        return kind == GeomAbs_Plane || kind == GeomAbs_Cylinder || kind == GeomAbs_Cone || kind == GeomAbs_Sphere || kind == GeomAbs_Torus;
      };
      if (!crossing && beyond && sides.Extent() == 2 && !sides.First().IsSame(sides.Last()) &&
          std::all_of(sides.begin(), sides.end(), elementary)) {
        if (curve->IsKind(STANDARD_TYPE(Geom_Conic))) {
          crossing = crossingBeyond(curve, start, end, target->Pln().Location(), plane->normal, near);
        }
        const auto basis = [](const TopoDS_Shape& side) {
          Handle(Geom_Surface) surface = BRep_Tool::Surface(TopoDS::Face(side));
          while (surface->IsKind(STANDARD_TYPE(Geom_RectangularTrimmedSurface))) {
            surface = Handle(Geom_RectangularTrimmedSurface)::DownCast(surface)->BasisSurface();
          }
          return surface;
        };
        GeomAPI_IntSS meet;
        if (!crossing) {
          meet.Perform(basis(sides.First()), basis(sides.Last()), Precision::Confusion());
        }
        const gp_Pnt inside = curve->Value(start + 0.05 * (end - start));
        for (int k = 1; !crossing && meet.IsDone() && k <= meet.NbLines(); ++k) {
          const Handle(Geom_Curve)& branch = meet.Line(k);
          GeomAPI_ProjectPointOnCurve atCorner(at, branch);
          GeomAPI_ProjectPointOnCurve within(inside, branch);
          if (atCorner.NbPoints() == 0 || within.NbPoints() == 0 || atCorner.LowerDistance() > near || within.LowerDistance() > near) {
            continue;
          }
          const double s = atCorner.LowerDistanceParameter();
          double e = within.LowerDistanceParameter();
          if (branch->IsPeriodic()) {
            e = ElCLib::InPeriod(e, s - branch->Period() / 2.0, s + branch->Period() / 2.0);
          }
          if (std::abs(e - s) < Precision::PConfusion()) {
            continue;
          }
          crossing = crossingBeyond(branch, s, e, target->Pln().Location(), plane->normal, near);
          if (crossing) {
            curve = branch;
            start = s;
            end = e;
          }
        }
        if (crossing) {
          prolongedAlong = true;
          ++railsApart;
        }
      }
      if (!crossing) {
        refusedLocally(__LINE__, cannot, beside("an edge leaving a corner ends short of the plane moved to", alongEdge(leaving)));
      }
      reach = *crossing;
    }
    const gp_Pnt arrival = curve->Value(reach);
    // Towards the far end of its edge, the corner stops short of it, or, moved out along a line or a
    // circle, runs on past it: the faces along the edge are then passed through and come back beyond
    // in their own surfaces, facing the other way (the floor of a step raised above the step).
    if ((reach - start) * (end - start) > 0.0 && (std::abs(reach - start) >= std::abs(end - start) || arrival.Distance(BRep_Tool::Pnt(other)) < near)) {
      const bool prolonged = adaptor.GetType() == GeomAbs_Line || (adaptor.GetType() == GeomAbs_Circle && std::abs(reach - start) < std::numbers::pi);
      if (!(distance > 0.0) || !prolonged || arrival.Distance(BRep_Tool::Pnt(other)) < near) {
        refusedLocally(__LINE__, cannot, beside("a corner would run past the far end of its edge", alongEdge(leaving)));
      }
      // Within the outline, the wall rises round a boss standing on the face, which the face
      // swallows: passed through, it would leave a pocket where the boss stood.
      if (!outline.Contains(corner)) {
        refusedLocally(__LINE__, cannot, beside("the face would pass a boss standing on it", alongEdge(leaving)));
      }
      for (const TopoDS_Shape& side : edgeFaces.FindFromKey(leaving)) {
        passedThrough.insert(nameOf(side));
      }
    }
    if (target->Pln().Distance(arrival) > near || arrival.Distance(at) < near) {
      refusedLocally(__LINE__, cannot, beside("a corner does not reach the plane moved to", alongEdge(leaving)));
    }
    // A line or circle prolonged past its corner stays on a plane, cylinder or cone, not on a freeform
    // face; an iso prolonged stays on the face it is taken from, and must hold to the others.
    for (const TopoDS_Shape& side : edgeFaces.FindFromKey(leaving)) {
      const Handle(Geom_Surface) surface = BRep_Tool::Surface(TopoDS::Face(side));
      const GeomAbs_SurfaceType kind = GeomAdaptor_Surface(surface).GetType();
      if (!prolongedAlong && (kind == GeomAbs_Plane || kind == GeomAbs_Cylinder || kind == GeomAbs_Cone)) {
        continue;
      }
      for (const double fraction : {0.25, 0.5, 0.75, prolongedAlong ? 1.0 : 0.5}) {
        if (distanceToSurface(curve->Value(start + fraction * (reach - start)), surface) > near) {
          refusedLocally(__LINE__, cannot, beside("an edge prolonged past its corner leaves a face along it", TopoDS::Face(side)));
        }
      }
    }
    Rail made;
    made.arrival = BRepBuilderAPI_MakeVertex(arrival);
    made.edge = edgeAlong(curve, start, TopoDS::Vertex(copied(corner)), reach, made.arrival);
    return made;
  };

  // Where the plane moved to meets a surface, from one vertex to another: the arc nearest `middle`
  // when given, the shortest otherwise. Null when they do not lie on one curve of the intersection.
  constexpr std::array<double, 3> samples{0.25, 0.5, 0.75};
  const auto meeting = [&](const Handle(Geom_Surface)& surface, const TopoDS_Vertex& startsAt, const TopoDS_Vertex& endsAt,
                           const std::optional<gp_Pnt>& middle, const Handle(Geom_Curve)& sense) -> TopoDS_Edge {
    const gp_Pnt startPoint = BRep_Tool::Pnt(startsAt);
    const gp_Pnt endPoint = BRep_Tool::Pnt(endsAt);
    const bool closed = startsAt.IsSame(endsAt);
    TopoDS_Edge image;
    if (!closed && GeomAdaptor_Surface(surface).GetType() == GeomAbs_Plane) {
      const gp_Vec chord(startPoint, endPoint);
      if (chord.Magnitude() < near) {
        return image;
      }
      const Handle(Geom_Curve) line = new Geom_Line(gp_Lin(startPoint, gp_Dir(chord)));
      const bool onBoth = std::all_of(samples.begin(), samples.end(), [&](double fraction) {
        const gp_Pnt point = line->Value(fraction * chord.Magnitude());
        return distanceToSurface(point, surface) < near && target->Pln().Distance(point) < near;
      });
      return onBoth ? edgeAlong(line, 0.0, startsAt, chord.Magnitude(), endsAt) : image;
    }
    GeomAPI_IntSS meet(target, surface, Precision::Confusion());
    if (!meet.IsDone()) {
      return image;
    }
    double best = std::numeric_limits<double>::infinity();
    for (int line = 1; line <= meet.NbLines(); ++line) {
      Handle(Geom_Curve) cut = meet.Line(line);
      while (cut->IsKind(STANDARD_TYPE(Geom_TrimmedCurve))) {
        cut = Handle(Geom_TrimmedCurve)::DownCast(cut)->BasisCurve();
      }
      const GeomAdaptor_Curve kind(cut);
      const bool conic = kind.GetType() == GeomAbs_Line || kind.GetType() == GeomAbs_Circle || kind.GetType() == GeomAbs_Ellipse;
      // A cut of a freeform surface is fitted by the library: it is held to a looser tolerance.
      const double onCut = conic ? near : 10.0 * near;
      const auto parameterOf = [&](const gp_Pnt& point) -> std::optional<double> {
        double u = 0.0;
        if (kind.GetType() == GeomAbs_Line) {
          u = ElCLib::Parameter(kind.Line(), point);
        } else if (kind.GetType() == GeomAbs_Circle) {
          u = ElCLib::Parameter(kind.Circle(), point);
        } else if (kind.GetType() == GeomAbs_Ellipse) {
          u = ElCLib::Parameter(kind.Ellipse(), point);
        } else {
          GeomAPI_ProjectPointOnCurve foot(point, cut);
          if (foot.NbPoints() == 0) {
            return std::nullopt;
          }
          u = foot.LowerDistanceParameter();
        }
        return cut->Value(u).Distance(point) < onCut ? std::optional<double>(u) : std::nullopt;
      };
      const auto onStart = parameterOf(startPoint);
      const auto onEnd = parameterOf(endPoint);
      if (!onStart || !onEnd) {
        continue;
      }
      const double a = *onStart;
      std::vector<double> ends;
      if (closed) {
        if (cut->IsPeriodic() && !sense.IsNull()) {
          gp_Pnt point;
          gp_Vec along;
          gp_Vec was;
          cut->D1(a, point, along);
          sense->D1(sense->FirstParameter(), point, was);
          ends.push_back(along.Dot(was) >= 0.0 ? a + cut->Period() : a - cut->Period());
        }
      } else if (cut->IsPeriodic()) {
        const double b = ElCLib::InPeriod(*onEnd, a, a + cut->Period());
        ends.push_back(b);
        ends.push_back(b - cut->Period());
      } else {
        ends.push_back(*onEnd);
      }
      for (const double b : ends) {
        const gp_Pnt halfway = cut->Value((a + b) / 2.0);
        const double score = middle ? halfway.Distance(*middle) : (kind.GetType() == GeomAbs_Line ? std::abs(b - a) : GCPnts_AbscissaPoint::Length(kind, std::min(a, b), std::max(a, b)));
        if (std::abs(b - a) > Precision::PConfusion() && score < best) {
          best = score;
          image = edgeAlong(cut, a, startsAt, b, endsAt);
        }
      }
    }
    return image;
  };

  // At each corner, the rails from the side of one edge of the face to the side of the other, and the
  // faces met only at the corner between two rails in a row.
  struct Fan {
    std::vector<Rail> rails;
    std::vector<TopoDS_Face> between;
    std::vector<TopoDS_Edge> across;
    TopoDS_Shape startEdge;
  };
  std::vector<Fan> fans(static_cast<std::size_t>(corners.Extent()));
  for (int k = 1; k <= corners.Extent(); ++k) {
    deadline->check("moving the face");
    const TopoDS_Vertex corner = TopoDS::Vertex(corners(k));
    const gp_Pnt at = BRep_Tool::Pnt(corner);
    std::vector<TopoDS_Edge> sides;
    std::vector<TopoDS_Edge> leaving;
    for (const TopoDS_Shape& edge : vertexEdges.FindFromKey(corner)) {
      auto& into = own.Contains(edge) ? sides : leaving;
      if (!BRep_Tool::Degenerated(TopoDS::Edge(edge)) &&
          std::none_of(into.begin(), into.end(), [&](const TopoDS_Edge& known) { return known.IsSame(edge); })) {
        into.push_back(TopoDS::Edge(edge));
      }
    }
    Fan& fan = fans[static_cast<std::size_t>(k) - 1];
    if (sides.empty() || sides.size() > 2) {
      refusedLocally(__LINE__, cannot, "a corner has more than two edges of the face");
    }
    fan.startEdge = sides.front();
    if (leaving.empty() && std::all_of(sides.begin(), sides.end(), [&](const TopoDS_Edge& side) { return inPlane(neighbourOf(side)); })) {
      // A corner inside a face in its plane, or on a closed edge along one, which then bears the
      // seam of the wall of the step: it climbs along the normal.
      const Handle(Geom_Curve) climb = new Geom_Line(gp_Lin(at, plane->normal));
      Rail rail;
      rail.arrival = BRepBuilderAPI_MakeVertex(climb->Value(distance));
      rail.edge = edgeAlong(climb, 0.0, TopoDS::Vertex(copied(corner)), distance, rail.arrival);
      rail.step = true;
      stepCorners += sides.size() == 2 ? 1 : 0;
      fan.rails.push_back(rail);
      continue;
    }
    if (leaving.empty()) {
      // An edge of the face split with the same neighbour on both sides: the corner goes straight
      // across that neighbour to where the plane moved to meets it.
      if (sides.size() != 2 || !neighbourOf(sides[0]).IsSame(neighbourOf(sides[1]))) {
        refusedLocally(__LINE__, cannot, "a corner where no edge leaves joins two neighbours");
      }
      const Handle(Geom_Surface) surface = BRep_Tool::Surface(neighbourOf(sides[0]));
      std::optional<gp_Pnt> best;
      const GeomAdaptor_Surface kind(surface);
      if (kind.GetType() == GeomAbs_Plane) {
        // The two planes meet along a line square to the normal of the face; the corner goes across.
        const gp_Dir across = gp_Dir(gp_Vec(plane->normal).Crossed(gp_Vec(kind.Plane().Axis().Direction())));
        const gp_Lin climb(at, gp_Dir(gp_Vec(kind.Plane().Axis().Direction()).Crossed(gp_Vec(across))));
        const double along = gp_Vec(climb.Direction()).Dot(gp_Vec(plane->normal));
        if (std::abs(along) > 1e-6) {
          best = ElCLib::Value(distance / along, climb);
        }
      }
      if (!best || best->Distance(at) < near || distanceToSurface(*best, surface) > near ||
          distanceToSurface(gp_Pnt((at.XYZ() + best->XYZ()) / 2.0), surface) > near) {
        refusedLocally(__LINE__, cannot, beside("a corner cannot go across its neighbour", neighbourOf(sides[0])));
      }
      Rail rail;
      rail.arrival = BRepBuilderAPI_MakeVertex(*best);
      const Handle(Geom_Curve) across = new Geom_Line(gp_Lin(at, gp_Dir(gp_Vec(at, *best))));
      rail.edge = edgeAlong(across, 0.0, TopoDS::Vertex(copied(corner)), at.Distance(*best), rail.arrival);
      fan.rails.push_back(rail);
      continue;
    }
    if (leaving.size() == 1) {
      fan.rails.push_back(railAlong(corner, leaving.front(), true));
      continue;
    }
    if (sides.size() != 2) {
      refusedLocally(__LINE__, cannot, "edges leave a corner of a closed edge");
    }
    // From the neighbour along the first side to the neighbour along the other, one edge leaving the
    // corner at a time.
    const TopoDS_Face last = neighbourOf(sides[1]);
    TopoDS_Face current = neighbourOf(sides[0]);
    TopoDS_Shape previous = sides[0];
    for (std::size_t step = 0; step < leaving.size(); ++step) {
      std::optional<TopoDS_Edge> next;
      for (TopExp_Explorer edge(current, TopAbs_EDGE); edge.More(); edge.Next()) {
        const TopoDS_Shape& one = edge.Current();
        if (own.Contains(one) || one.IsSame(previous) || BRep_Tool::Degenerated(TopoDS::Edge(one)) || (next && next->IsSame(one))) {
          continue;
        }
        TopoDS_Vertex first;
        TopoDS_Vertex end;
        TopExp::Vertices(TopoDS::Edge(one), first, end);
        if (!first.IsSame(corner) && !end.IsSame(corner)) {
          continue;
        }
        if (next) {
          refusedLocally(__LINE__, cannot, "the faces round a corner cannot be followed");
        }
        next = TopoDS::Edge(one);
      }
      if (!next) {
        refusedLocally(__LINE__, cannot, "the faces round a corner cannot be followed");
      }
      fan.rails.push_back(railAlong(corner, *next, false));
      const TopoDS_Face beyond = otherFace(*next, current);
      if (beyond.IsSame(last) && step + 1 == leaving.size()) {
        break;
      }
      if (beyond.IsSame(face) || beyond.IsSame(last)) {
        refusedLocally(__LINE__, cannot, "the faces round a corner cannot be followed");
      }
      fan.between.push_back(beyond);
      current = beyond;
      previous = *next;
    }
    if (fan.rails.size() != leaving.size() || fan.between.size() + 1 != fan.rails.size()) {
      refusedLocally(__LINE__, cannot, "the faces round a corner cannot be followed");
    }
  }
  // The rail of a corner on the side of an edge of the face.
  const auto railAt = [&](const TopoDS_Vertex& vertex, const TopoDS_Shape& edge) -> const Rail& {
    const int index = corners.FindIndex(vertex);
    if (index == 0) {
      refusedLocally(__LINE__, cannot, "the faces round a corner cannot be followed");
    }
    const Fan& fan = fans[static_cast<std::size_t>(index) - 1];
    return edge.IsSame(fan.startEdge) ? fan.rails.front() : fan.rails.back();
  };

  // A strip of a cone whose apex lies between the two planes is no strip.
  const auto apexWithin = [&](const Handle(Geom_Surface)& surface) {
    const GeomAdaptor_Surface kind(surface);
    if (kind.GetType() != GeomAbs_Cone) {
      return false;
    }
    const double height = gp_Vec(plane->point, kind.Cone().Apex()).Dot(gp_Vec(plane->normal));
    return height > std::min(0.0, distance) - near && height < std::max(0.0, distance) + near;
  };
  // Each edge of the face where the plane moved to meets its neighbour, run the way the edge runs,
  // and the strip of the neighbour between the two.
  std::vector<TopoDS_Edge> arrived(static_cast<std::size_t>(own.Extent()));
  std::vector<std::pair<TopoDS_Face, std::string>> strips;
  std::vector<TopoDS_Face> walls;
  int edgesAdded = stepCorners;
  int verticesAdded = stepCorners;
  for (int k = 1; k <= own.Extent(); ++k) {
    deadline->check("moving the face");
    const TopoDS_Edge edge = TopoDS::Edge(own(k).Oriented(TopAbs_FORWARD));
    const TopoDS_Face neighbour = neighbourOf(edge);
    TopLoc_Location location;
    const Handle(Geom_Surface) stored = BRep_Tool::Surface(neighbour, location);
    const Handle(Geom_Surface) surface = BRep_Tool::Surface(neighbour);
    TopoDS_Vertex first;
    TopoDS_Vertex last;
    TopExp::Vertices(edge, first, last);
    const bool closed = first.IsSame(last);
    const Rail& startRail = railAt(first, edge);
    const Rail& endRail = closed ? startRail : railAt(last, edge);
    const gp_Pnt startPoint = BRep_Tool::Pnt(startRail.arrival);
    const gp_Pnt endPoint = BRep_Tool::Pnt(endRail.arrival);
    if (apexWithin(surface)) {
      refusedLocally(__LINE__, cannot, "the apex of a cone lies between the two planes");
    }
    double from = 0.0;
    double to = 0.0;
    const Handle(Geom_Curve) curve = BRep_Tool::Curve(edge, from, to);
    if (curve.IsNull()) {
      refusedLocally(__LINE__, cannot, "an edge of the face has no curve");
    }
    if (!closed) {
      // An edge that would shrink to nothing or turn round needs a change of topology.
      const gp_Vec was(curve->Value(from), curve->Value(to));
      const gp_Vec now(startPoint, endPoint);
      if (now.Magnitude() < near || (was.Magnitude() > near && now.Dot(was) <= 0.0)) {
        refusedLocally(__LINE__, cannot, beside("an edge of the face would shrink to nothing or turn round", neighbour));
      }
    }
    if (inPlane(neighbour)) {
      // The wall of a step is the sweep of the edge, between the rails that climb from its corners.
      if (!startRail.step || !endRail.step) {
        refusedLocally(__LINE__, cannot, "an edge along a face in the plane of the face ends at a corner that does not climb");
      }
      const Handle(Geom_Curve) raised = Handle(Geom_Curve)::DownCast(curve->Translated(shift));
      arrived[static_cast<std::size_t>(k) - 1] = edgeAlong(raised, from, startRail.arrival, to, endRail.arrival);
      BRepPrimAPI_MakePrism sweep(TopoDS::Edge(copied(edge).Oriented(TopAbs_FORWARD)), shift, true);
      TopExp_Explorer side(sweep.IsDone() ? sweep.Shape() : TopoDS_Shape(), TopAbs_FACE);
      if (!side.More()) {
        refusedLocally(__LINE__, cannot, "the wall of a step cannot be swept");
      }
      walls.push_back(TopoDS::Face(side.Current()));
      // Its edge where the face goes, and on a closed edge its seam and the vertex atop it.
      edgesAdded += closed ? 2 : 1;
      verticesAdded += closed ? 1 : 0;
      continue;
    }
    TopoDS_Edge image;
    // A neighbour along the normal holds the edge translated: the wall of a hole, a square side.
    const Handle(Geom_Curve) translated = Handle(Geom_Curve)::DownCast(curve->Translated(shift));
    const bool holds = !translated.IsNull() && translated->Value(from).Distance(startPoint) < near && translated->Value(to).Distance(endPoint) < near &&
                       std::all_of(samples.begin(), samples.end(), [&](double fraction) {
                         return distanceToSurface(translated->Value(from + fraction * (to - from)), surface) < near;
                       });
    if (holds) {
      image = edgeAlong(translated, from, startRail.arrival, to, endRail.arrival);
    } else {
      const Handle(Geom_Curve) sense = new Geom_TrimmedCurve(curve, from, to);
      image = meeting(surface, startRail.arrival, endRail.arrival, curve->Value((from + to) / 2.0).Translated(shift), sense);
      if (image.IsNull()) {
        refusedLocally(__LINE__, cannot, beside("the plane moved to does not meet a neighbour between its corners", neighbour));
      }
    }
    arrived[static_cast<std::size_t>(k) - 1] = image;
    const TopoDS_Edge origin = TopoDS::Edge(copied(edge).Oriented(TopAbs_FORWARD));
    // A strip along the normal is the sweep of the edge, a band round a closed edge the turn of its
    // rail about the axis of its neighbour; only the others are fitted on the surface, and so is a
    // strip of a freeform neighbour, which merges back only into its own surface.
    const GeomAbs_SurfaceType neighbourKind = GeomAdaptor_Surface(surface).GetType();
    if (holds && (closed || neighbourKind == GeomAbs_Plane || neighbourKind == GeomAbs_Cylinder || neighbourKind == GeomAbs_Cone)) {
      BRepPrimAPI_MakePrism sweep(origin, shift, true);
      if (!sweep.IsDone()) {
        refusedLocally(__LINE__, cannot, "a strip along the normal cannot be swept");
      }
      TopExp_Explorer side(sweep.Shape(), TopAbs_FACE);
      if (!side.More()) {
        refusedLocally(__LINE__, cannot, "a strip along the normal cannot be swept");
      }
      strips.emplace_back(TopoDS::Face(side.Current()), nameOf(neighbour));
      continue;
    }
    // A band round a closed edge of a cylinder or cone is the turn of its rail; round any other
    // surface, a torus or a sphere, it is cut from that surface, its rail taken twice as its seam.
    if (closed && (neighbourKind == GeomAbs_Cone || neighbourKind == GeomAbs_Cylinder)) {
      const GeomAdaptor_Surface kind(surface);
      const gp_Ax1 axis = kind.GetType() == GeomAbs_Cone ? kind.Cone().Axis() : kind.Cylinder().Axis();
      if (!axis.IsParallel(gp_Ax1(plane->point, plane->normal), 1e-9)) {
        refusedLocally(__LINE__, cannot, beside("a closed edge runs round a neighbour whose axis is not the normal", neighbour));
      }
      BRepPrimAPI_MakeRevol turn(startRail.edge, axis, 2.0 * std::numbers::pi, true);
      if (!turn.IsDone()) {
        refusedLocally(__LINE__, cannot, "a band round a closed edge cannot be turned");
      }
      TopExp_Explorer side(turn.Shape(), TopAbs_FACE);
      if (!side.More()) {
        refusedLocally(__LINE__, cannot, "a band round a closed edge cannot be turned");
      }
      strips.emplace_back(TopoDS::Face(side.Current()), nameOf(neighbour));
      continue;
    }
    BRep_Builder builder;
    TopoDS_Wire wire;
    builder.MakeWire(wire);
    builder.Add(wire, origin);
    builder.Add(wire, endRail.edge);
    builder.Add(wire, image.Reversed());
    builder.Add(wire, startRail.edge.Reversed());
    strips.emplace_back(faceOn(stored, location, {wire}, near), nameOf(neighbour));
  }
  // The faces met only at a corner gain a triangle each, between two rails and where the plane moved
  // to meets them; the cap gains that edge.
  for (Fan& fan : fans) {
    for (std::size_t k = 0; k < fan.between.size(); ++k) {
      const TopoDS_Face& met = fan.between[k];
      TopLoc_Location location;
      const Handle(Geom_Surface) stored = BRep_Tool::Surface(met, location);
      if (apexWithin(BRep_Tool::Surface(met))) {
        refusedLocally(__LINE__, cannot, "the apex of a cone lies between the two planes");
      }
      const TopoDS_Edge across = meeting(BRep_Tool::Surface(met), fan.rails[k].arrival, fan.rails[k + 1].arrival, std::nullopt, Handle(Geom_Curve)());
      if (across.IsNull()) {
        refusedLocally(__LINE__, cannot, beside("the plane moved to does not meet a face met at a corner", met));
      }
      fan.across.push_back(across);
      ++edgesAdded;
      ++verticesAdded;
      BRep_Builder builder;
      TopoDS_Wire wire;
      builder.MakeWire(wire);
      builder.Add(wire, fan.rails[k].edge);
      builder.Add(wire, across);
      builder.Add(wire, fan.rails[k + 1].edge.Reversed());
      strips.emplace_back(faceOn(stored, location, {wire}, near), nameOf(met));
    }
  }

  const TopoDS_Face forward = TopoDS::Face(face.Oriented(TopAbs_FORWARD));
  std::vector<TopoDS_Wire> capWires;
  for (TopoDS_Iterator wire(forward); wire.More(); wire.Next()) {
    if (wire.Value().ShapeType() != TopAbs_WIRE) {
      continue;
    }
    BRep_Builder builder;
    TopoDS_Wire made;
    builder.MakeWire(made);
    for (BRepTools_WireExplorer edge(TopoDS::Wire(wire.Value()), forward); edge.More(); edge.Next()) {
      const TopoDS_Edge& one = edge.Current();
      const int index = own.FindIndex(one);
      if (index == 0 || arrived[static_cast<std::size_t>(index) - 1].IsNull()) {
        refusedLocally(__LINE__, cannot, "the face moved cannot be closed");
      }
      const TopoDS_Edge& image = arrived[static_cast<std::size_t>(index) - 1];
      builder.Add(made, one.Orientation() == TopAbs_REVERSED ? image.Reversed() : TopoDS_Shape(image));
      // Round the corner the edge runs to, from its side of the fan to the other.
      const int at = corners.FindIndex(TopExp::LastVertex(one, true));
      if (at == 0) {
        refusedLocally(__LINE__, cannot, "the face moved cannot be closed");
      }
      const Fan& fan = fans[static_cast<std::size_t>(at) - 1];
      if (one.IsSame(fan.startEdge)) {
        for (const TopoDS_Edge& across : fan.across) {
          builder.Add(made, across);
        }
      } else {
        for (const TopoDS_Edge& across : std::views::reverse(fan.across)) {
          builder.Add(made, across.Reversed());
        }
      }
    }
    capWires.push_back(made);
  }
  const Handle(Geom_Surface) capSurface = Handle(Geom_Surface)::DownCast(BRep_Tool::Surface(forward)->Translated(shift));
  const TopoDS_Face cap = faceOn(capSurface, TopLoc_Location(), capWires, near);

  BRepBuilderAPI_Sewing sewing(near);
  sewing.Add(base);
  sewing.Add(cap);
  for (const auto& [strip, neighbourName] : strips) {
    sewing.Add(strip);
  }
  for (const TopoDS_Face& wall : walls) {
    sewing.Add(wall);
  }
  sewing.Perform();
  if (sewing.NbFreeEdges() != 0 || sewing.NbMultipleEdges() != 0 || sewing.SewedShape().ShapeType() != TopAbs_SHELL) {
    refusedLocally(__LINE__, cannot, "the cell swept does not close");
  }
  BRepBuilderAPI_MakeSolid closing(TopoDS::Shell(sewing.SewedShape()));
  if (!closing.IsDone()) {
    refusedLocally(__LINE__, cannot, "the cell swept does not close");
  }
  ShapeFix_Solid orienting(closing.Solid());
  orienting.Perform();
  const TopoDS_Shape cell = orienting.Solid();
  if (cell.IsNull() || !BRepCheck_Analyzer(cell).IsValid()) {
    refusedLocally(__LINE__, cannot, "the cell swept is not valid");
  }
  LocalCell made;
  made.edgesAdded = edgesAdded;
  made.verticesAdded = verticesAdded;
  made.railsApart = railsApart;
  made.passedThrough = passedThrough;
  made.swept = volumeOf(cell);
  if (!(made.swept > 0.0)) {
    refusedLocally(__LINE__, cannot, "the cell swept is empty");
  }
  TopTools_IndexedMapOfShape cellFaces;
  TopExp::MapShapes(cell, TopAbs_FACE, cellFaces);
  // A face given to the sewing is found in the cell through the faces the sewing made of it and
  // what the fix of the cell's orientation made of those: that fix rebuilds the faces whose edges
  // it mends, and reverses others.
  const Handle(ShapeBuild_ReShape) fixed = orienting.Context();
  const auto inCell = [&](const TopoDS_Shape& part) -> std::optional<TopoDS_Shape> {
    const TopoDS_Shape sewn = fixed.IsNull() ? sewing.Modified(part) : fixed->Value(sewing.Modified(part));
    std::vector<TopoDS_Shape> images;
    for (TopExp_Explorer one(sewn, TopAbs_FACE); one.More(); one.Next()) {
      images.push_back(one.Current());
    }
    if (images.size() != 1) {
      return std::nullopt;
    }
    int index = cellFaces.FindIndex(images.front());
    if (index == 0 && !fixed.IsNull() && !fixed->History().IsNull()) {
      const TopTools_ListOfShape& modified = fixed->History()->Modified(images.front());
      if (modified.Extent() == 1) {
        index = cellFaces.FindIndex(modified.First());
      }
    }
    return index > 0 ? std::optional<TopoDS_Shape>(cellFaces(index)) : std::nullopt;
  };

  const auto result = [&](BRepAlgoAPI_BooleanOperation& op) {
    if (deadline->expired()) {
      outOfTime("moving the face");
    }
    if (!op.IsDone() || op.HasErrors() || op.Shape().IsNull()) {
      refusedLocally(__LINE__, cannot, "the cell swept cannot be joined to the body");
    }
    FaceNaming naming;
    const auto bindPart = [&](const TopoDS_Shape& part, const std::string& partName) {
      const auto found = inCell(part);
      if (!found) {
        return;
      }
      auto images = facesOf(op.Modified(*found));
      if (images.empty() && !op.IsDeleted(*found)) {
        images.push_back(*found);
      }
      naming.bind(images, partName);
    };
    bindPart(cap, name);
    inheritNames(op, input.shape, input.names, naming);
    for (const auto& [strip, neighbourName] : strips) {
      bindPart(strip, neighbourName);
    }
    // The walls of the steps are new faces, bound together so that each is named apart.
    std::vector<TopoDS_Shape> wallImages;
    for (const TopoDS_Face& wall : walls) {
      const auto found = inCell(wall);
      if (!found) {
        refusedLocally(__LINE__, cannot, "the wall of a step is lost in the cell");
      }
      auto images = facesOf(op.Modified(*found));
      if (images.empty() && !op.IsDeleted(*found)) {
        images.push_back(*found);
      }
      if (images.size() != 1) {
        refusedLocally(__LINE__, cannot, "the wall of a step is split or swallowed by the body");
      }
      wallImages.push_back(images.front());
    }
    naming.bind(wallImages, "step:" + name);
    bindRemaining(op.Shape(), "offset:side", naming);
    Combined raw{op.Shape(), naming.inOrder(op.Shape(), "offset:")};
    TopTools_IndexedMapOfShape named;
    TopExp::MapShapes(raw.shape, TopAbs_FACE, named);
    for (const TopoDS_Shape& wall : wallImages) {
      const int at = named.FindIndex(wall);
      if (at == 0) {
        refusedLocally(__LINE__, cannot, "the wall of a step is lost in the cell");
      }
      made.steps.insert(raw.names[static_cast<std::size_t>(at) - 1]);
    }
    TopTools_IndexedMapOfShape freed;
    raw = prolongedMerged(raw, prolonged, freed, cannot);
    // Only a strip and the neighbour it prolongs may merge, with the edges they leave in line.
    TopTools_IndexedMapOfShape rawFaces;
    TopExp::MapShapes(raw.shape, TopAbs_FACE, rawFaces);
    if (static_cast<std::size_t>(rawFaces.Extent()) != raw.names.size()) {
      refusedLocally(__LINE__, cannot, "the cell swept leaves faces unnamed");
    }
    TopTools_IndexedDataMapOfShapeListOfShape rawEdges;
    TopExp::MapShapesAndAncestors(raw.shape, TopAbs_EDGE, TopAbs_FACE, rawEdges);
    std::vector<bool> joins(static_cast<std::size_t>(rawEdges.Extent()) + 1, false);
    std::vector<bool> seams(static_cast<std::size_t>(rawEdges.Extent()) + 1, false);
    const auto stripNamed = [&](const std::string& one) {
      return std::any_of(strips.begin(), strips.end(), [&](const auto& strip) { return strip.second == one; });
    };
    for (int id = 1; id <= rawEdges.Extent(); ++id) {
      const TopTools_ListOfShape& around = rawEdges(id);
      if (around.Extent() == 2 && around.First().IsSame(around.Last())) {
        // A seam kept is an edge inside the faces to merge, and the merge then leaves out the face
        // it closes: the strip of a cylinder stays apart from it. The merge lays its own seam.
        const int at = rawFaces.FindIndex(around.First());
        seams[static_cast<std::size_t>(id)] = at > 0 && stripNamed(raw.names[static_cast<std::size_t>(at) - 1]);
      } else if (around.Extent() == 2) {
        const int oneAt = rawFaces.FindIndex(around.First());
        const int twoAt = rawFaces.FindIndex(around.Last());
        if (oneAt == 0 || twoAt == 0) {
          refusedLocally(__LINE__, cannot, "the cell swept leaves faces unnamed");
        }
        const std::string& one = raw.names[static_cast<std::size_t>(oneAt) - 1];
        const std::string& two = raw.names[static_cast<std::size_t>(twoAt) - 1];
        // Joining back the pieces of a face of the body that the cell split too left the merge of
        // the library running without end on a shelled box: a split face refuses the route.
        joins[static_cast<std::size_t>(id)] = one == two && stripNamed(one);
      }
      if (joins[static_cast<std::size_t>(id)]) {
        TopExp::MapShapes(rawEdges.FindKey(id), TopAbs_VERTEX, freed);
      }
    }
    if (freed.IsEmpty()) {
      return raw;
    }
    TopTools_MapOfShape keep;
    for (int id = 1; id <= rawEdges.Extent(); ++id) {
      bool touches = false;
      for (TopExp_Explorer vertex(rawEdges.FindKey(id), TopAbs_VERTEX); vertex.More() && !touches; vertex.Next()) {
        touches = freed.Contains(vertex.Current());
      }
      if (!joins[static_cast<std::size_t>(id)] && !seams[static_cast<std::size_t>(id)] && !touches) {
        keep.Add(rawEdges.FindKey(id));
      }
    }
    TopTools_IndexedMapOfShape vertices;
    TopExp::MapShapes(raw.shape, TopAbs_VERTEX, vertices);
    for (int id = 1; id <= vertices.Extent(); ++id) {
      if (!freed.Contains(vertices(id))) {
        keep.Add(vertices(id));
      }
    }
    return mergedSameDomain(raw, name, &keep);
  };
  if (distance > 0.0) {
    BRepAlgoAPI_Fuse op(input.shape, cell, deadline->Start());
    made.output = result(op);
  } else {
    BRepAlgoAPI_Cut op(input.shape, cell, deadline->Start());
    made.output = result(op);
  }
  return made;
}

// `localCell` on a copy of the body, off the thread of the edit, and checked: one solid, the same
// faces under the same names, the face in its new plane and the volume changed by the cell alone,
// anything else being a cell that ran into the body.
Combined localMoved(const Combined& input, double before, const TopoDS_Shape& face, double distance, const Handle(Deadline)& deadline,
                    std::set<std::string>* passedThrough = nullptr) {
  const timing::Stage stage("sync.local");
  traced("sync.local");
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(input.shape, TopAbs_FACE, faces);
  const std::string name = input.names[static_cast<std::size_t>(faces.FindIndex(face)) - 1];
  const std::string cannot = "the face " + name + " could not be moved by this distance around its neighbours";
  // Run on the thread of the edit, a step that the clock does not stop would hold the edit past it.
  if (stepsLeftRunning.load() >= mostStepsLeftRunning) {
    refusedLocally(__LINE__, cannot, "steps of earlier edits still run");
  }
  // A share of the clock of the edit, run as an edit of its own: past it the routes after this one
  // still have the rest.
  const Handle(Deadline) local = new Deadline(std::min(localShare * editTimeLimit.load(), deadline->secondsLeft()));
  editsUnderWay.push_back({local, guardDepth, threadFaults});
  const std::size_t level = editsUnderWay.size() - 1;
  const auto restore = [level] {
    if (editsUnderWay.size() > level) {
      editsUnderWay.resize(level);
    }
  };
  LocalCell made;
  try {
    // The copy of a face comes back forward: its normal, and so the side the cell is built on, is read
    // with the orientation the face has in the body.
    made = offThread("moving the face", [own = ownCopy(input.shape, {face}), names = input.names, distance, local, sense = face.Orientation()] {
      return localCell(Combined{own.shape, names}, own.faces.front().Oriented(sense), distance, local);
    });
  } catch (...) {
    restore();
    throw;
  }
  restore();
  ++localMovesMade;
  const Combined& output = made.output;
  TopTools_IndexedMapOfShape after;
  TopExp::MapShapes(output.shape, TopAbs_FACE, after);
  std::set<std::string> named(input.names.begin(), input.names.end());
  named.insert(made.steps.begin(), made.steps.end());
  if (solidsOf(output.shape).size() != 1 || after.Extent() != faces.Extent() + static_cast<int>(made.steps.size()) ||
      output.names.size() != static_cast<std::size_t>(after.Extent()) || std::set<std::string>(output.names.begin(), output.names.end()) != named) {
    refusedLocally(__LINE__, cannot, "the cell swept splits or swallows a face");
  }
  // The edges and vertices of the body, but for one more of each per face met only at a corner and
  // those of the walls of steps: an edge split where a strip ends is a vertex the merge left behind.
  TopTools_IndexedMapOfShape edgesBefore;
  TopTools_IndexedMapOfShape edgesAfter;
  TopTools_IndexedMapOfShape verticesBefore;
  TopTools_IndexedMapOfShape verticesAfter;
  TopExp::MapShapes(input.shape, TopAbs_EDGE, edgesBefore);
  TopExp::MapShapes(output.shape, TopAbs_EDGE, edgesAfter);
  TopExp::MapShapes(input.shape, TopAbs_VERTEX, verticesBefore);
  TopExp::MapShapes(output.shape, TopAbs_VERTEX, verticesAfter);
  const int edgesApart = edgesAfter.Extent() - edgesBefore.Extent() - made.edgesAdded;
  if (edgesApart < 0 || edgesApart > made.railsApart || verticesAfter.Extent() - verticesBefore.Extent() - made.verticesAdded != edgesApart) {
    refusedLocally(__LINE__, cannot, "the cell swept adds edges where it should not");
  }
  const auto capAt = std::find(output.names.begin(), output.names.end(), name);
  if (!liesWhere(TopoDS::Face(face), TopoDS::Face(after(static_cast<int>(capAt - output.names.begin()) + 1)), distance)) {
    refusedLocally(__LINE__, cannot, "the face moved does not land in its plane");
  }
  const double expected = before + (distance > 0.0 ? made.swept : -made.swept);
  if (std::abs(volumeOf(output.shape) - expected) > 1e-6 * std::max(before, 1.0) + 1e-4 * made.swept) {
    refusedLocally(__LINE__, cannot, "the cell swept runs into the body");
  }
  if (!soundShape(output.shape, false, "checking the body moved")) {
    refusedLocally(__LINE__, cannot, "the body moved is not sound");
  }
  requireInPlace(input, output, {name}, true, made.passedThrough);
  requireVolumeFollows(input, before, {{face, distance}}, output);
  if (passedThrough != nullptr) {
    passedThrough->insert(made.passedThrough.begin(), made.passedThrough.end());
  }
  return output;
}

// Several planar faces moved locally one after another, each step checked as one move and the whole
// against the body it started from, within one share of the clock. Two faces in one plane that share
// an edge are refused: the first moved would leave a step that the second takes away.
Combined localMovedEach(const Combined& input, double before, const std::vector<std::pair<TopoDS_Shape, double>>& offsets, const Handle(Deadline)& deadline) {
  const std::string cannot = "the faces could not be moved by this distance around their neighbours";
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(input.shape, TopAbs_FACE, faces);
  TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
  TopExp::MapShapesAndAncestors(input.shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
  std::vector<std::string> names;
  std::set<std::string> moved;
  for (const auto& [face, distance] : offsets) {
    const int index = faces.FindIndex(face);
    if (index == 0) {
      refusedLocally(__LINE__, cannot, "a face given is not in the body");
    }
    names.push_back(input.names[static_cast<std::size_t>(index) - 1]);
    moved.insert(names.back());
    const auto plane = planeOf(face);
    if (!plane.has_value()) {
      refusedLocally(__LINE__, cannot, "the face is not planar");
    }
    const gp_Vec normal(plane->normal);
    for (const auto& [neighbour, edge] : edgeNeighbours(face, edgeFaces)) {
      bool alongToo = false;
      for (const auto& pair : offsets) {
        alongToo = alongToo || pair.first.IsSame(neighbour);
      }
      const auto its = planeOf(neighbour);
      if (!alongToo || !its.has_value()) {
        continue;
      }
      if (std::abs(gp_Vec(its->normal).Dot(normal)) > 1.0 - 1e-9) {
        refusedLocally(__LINE__, cannot, "two faces moved in one plane share an edge");
      }
    }
  }
  const Handle(Deadline) budget = new Deadline(std::min(localShare * editTimeLimit.load(), deadline->secondsLeft()));
  if (moved.size() != offsets.size()) {
    refusedLocally(__LINE__, cannot, "a face is given twice");
  }
  // Counted as one local move made only when all of them are.
  const std::uint64_t madeBefore = localMovesMade;
  std::set<std::string> passedThrough;
  try {
    Combined working = input;
    double volume = before;
    for (std::size_t k = 0; k < offsets.size(); ++k) {
      budget->check("moving the faces");
      TopTools_IndexedMapOfShape now;
      TopExp::MapShapes(working.shape, TopAbs_FACE, now);
      const auto at = std::find(working.names.begin(), working.names.end(), names[k]);
      if (at == working.names.end()) {
        refusedLocally(__LINE__, cannot, "a face moved earlier was lost");
      }
      working = localMoved(working, volume, now(static_cast<int>(at - working.names.begin()) + 1), offsets[k].second, budget, &passedThrough);
      volume = volumeOf(working.shape);
    }
    requireInPlace(input, working, moved, true, passedThrough);
    requireVolumeFollows(input, before, offsets, working);
    localMovesMade = madeBefore + 1;
    return working;
  } catch (...) {
    localMovesMade = madeBefore;
    throw;
  }
}

// Moves faces along their normals. Refused rather than built wrong: a round
// face moved through its own axis, which the library turns inside out; a face
// that runs smoothly into one that stays, which the library moves with it,
// and whatever that one touches after it. The blends a move drops with the
// edge they rounded are named in `dropped`.
Combined offsetFaces(const Combined& input, const std::vector<std::pair<TopoDS_Shape, double>>& offsets, Handle(Deadline) deadline = Handle(Deadline)(),
                     std::vector<std::string>* dropped = nullptr) {
  requireSolid(input.shape, "edited face by face");
  if (deadline.IsNull()) {
    deadline = clockOfEdit();
  }
  const TopoDS_Shape solid = soleSolid(input.shape, "only a body in one piece can have its faces moved");
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(input.shape, TopAbs_FACE, faces);
  TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
  TopExp::MapShapesAndAncestors(input.shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
  const auto nameOf = [&](const TopoDS_Shape& face) { return input.names[static_cast<std::size_t>(faces.FindIndex(face)) - 1]; };
  const auto distanceOf = [&](const TopoDS_Shape& face) -> std::optional<double> {
    for (const auto& [moved, distance] : offsets) {
      if (moved.IsSame(face)) {
        return distance;
      }
    }
    return std::nullopt;
  };
  // A face in the plane of a planar face moved is left to the local move, which raises a step
  // between them; the routes after it would carry that face along.
  std::string smoothRefusal;
  for (const auto& [face, distance] : offsets) {
    const double radius = roundRadius(TopoDS::Face(face));
    if (radius > 0.0 && !(radius + radiusSense(TopoDS::Face(face)) * distance > sameLength)) {
      std::ostringstream text;
      text << "the face " << nameOf(face) << " has a radius of " << radius << ": moved by " << distance
           << " it would pass through its own axis";
      throw std::runtime_error(text.str());
    }
    for (const TopoDS_Shape& neighbour : tangentNeighbours(face, edgeFaces)) {
      const auto other = distanceOf(neighbour);
      if (!other || std::abs(*other - distance) > 1e-9) {
        const std::string refusal = "the face " + nameOf(face) + " runs smoothly into " + nameOf(neighbour) +
                                    ", which does not move with it: move both by the same distance, or offset the region, which rebuilds the blends around it";
        const auto here = planeOf(face);
        const auto there = planeOf(neighbour);
        if (!other && here && there && here->normal.IsParallel(there->normal, sameAngle) &&
            std::abs(gp_Vec(here->point, there->point).Dot(gp_Vec(here->normal))) < sameLength) {
          smoothRefusal = smoothRefusal.empty() ? refusal : smoothRefusal;
          continue;
        }
        throw std::runtime_error(refusal);
      }
    }
  }
  // One planar face bordered by faces along its normal changes the volume by
  // its area times the distance, unless it runs into another part of the body,
  // which the offset of the library builds wrong without a word: the column
  // under the face is then the answer.
  std::optional<double> inputVolume;
  const auto volumeBefore = [&] {
    if (!inputVolume) {
      inputVolume = volumeOf(input.shape);
    }
    return *inputVolume;
  };
  // The local move comes first for planar faces: it rebuilds the neighbours alone, where the routes
  // below rebuild the body or delete faces.
  const auto movedLocally = [&]() -> std::optional<Combined> {
    try {
      return offsets.size() == 1 ? localMoved(input, volumeBefore(), offsets.front().first, offsets.front().second, deadline)
                                 : localMovedEach(input, volumeBefore(), offsets, deadline);
    } catch (const TooLong&) {
      if (deadline->expired()) {
        throw;
      }
      localRefusal = "it ran out of its share of the time";
      return std::nullopt;
    } catch (const kernel::GeometryFault&) {
      throw;
    } catch (const LocalRefusal& refusal) {
      localRefusal = refusal.why;
      return std::nullopt;
    } catch (const std::runtime_error& refusal) {
      localRefusal = refusal.what();
      return std::nullopt;
    } catch (const Standard_Failure& failure) {
      tracedFailure(failure);
      localRefusal = "the geometry library failed";
      return std::nullopt;
    }
  };
  if (!localMoveBarred && std::all_of(offsets.begin(), offsets.end(), [](const auto& pair) { return planeOf(pair.first).has_value(); })) {
    if (auto local = movedLocally()) {
      return std::move(*local);
    }
  }
  if (!smoothRefusal.empty()) {
    throw std::runtime_error(smoothRefusal);
  }
  const bool prismatic = offsets.size() == 1 && sweepsPrism(offsets.front().first, edgeFaces);
  const double expected = prismatic ? volumeBefore() + areaOf(offsets.front().first) * offsets.front().second : 0.0;
  const auto asExpected = [&](const Combined& output) {
    return std::abs(volumeOf(output.shape) - expected) <= 1e-7 * std::max(std::abs(expected), 1.0);
  };
  // The column under the face, between where it is and where it goes, added or
  // taken away: what lies in it is swallowed, a face it ends flush with merges
  // with it, and a face it cuts across is trimmed by it.
  const auto sweptOrRefused = [&](const std::string& refusal) {
    const TopoDS_Shape& face = offsets.front().first;
    const double distance = offsets.front().second;
    const std::string name = nameOf(face);
    Combined swept;
    try {
      swept = prismatic ? prismMoved(input, face, distance, deadline) : slidMoved(input, face, distance, deadline);
    } catch (const TooLong&) {
      throw;
    } catch (const std::runtime_error&) {
      throw std::runtime_error(refusal);
    } catch (const Standard_Failure& failure) {
      tracedFailure(failure);
      throw std::runtime_error(refusal);
    }
    if (solidsOf(swept.shape).size() != 1 || !soundShape(swept.shape, false, "checking the body moved")) {
      throw std::runtime_error(refusal);
    }
    // The face gone, moved out it ended inside material of the body, moved in it left the body.
    if (std::none_of(swept.names.begin(), swept.names.end(), [&](const std::string& known) { return namesFaceOrPiece(known, name); })) {
      std::ostringstream text;
      text << "the face " << name << " cannot be moved by " << distance << ": "
           << (distance > 0.0 ? "where it would go, it runs into another part of the body" : "it would pass through the body");
      throw std::runtime_error(text.str());
    }
    // A neighbour gives its name to the side of the column that prolongs it, which may face the other way.
    std::set<std::string> flipped;
    for (const auto& [neighbour, edge] : edgeNeighbours(face, edgeFaces)) {
      flipped.insert(nameOf(neighbour));
    }
    requireInPlace(input, swept, {name}, false, flipped);
    requireVolumeFollows(input, volumeBefore(), offsets, swept);
    return swept;
  };
  // A neighbour the face passes entirely is deleted first, its own neighbours
  // grown to close the body, and the face is moved on what is left; what that
  // move refuses is the answer. When they cannot grow, as a blend whose other
  // side the face also passes, a face that sweeps a prism takes away or adds
  // that prism, which swallows them.
  if (const Vanishing vanishing = vanishingNeighbours(input, offsets); !vanishing.faces.empty()) {
    // Moved in as deep as the body goes, the face leaves it whatever is deleted first: said before
    // a deletion that can take minutes.
    if (const auto plane = offsets.size() == 1 ? planeOf(offsets.front().first) : std::nullopt; plane && offsets.front().second < 0.0) {
      const double distance = offsets.front().second;
      const auto facePlane = *plane;
      Bnd_Box box;
      BRepBndLib::AddOptimal(input.shape, box, false, false);
      double deepest = 0.0;
      for (int corner = 0; corner < 8; ++corner) {
        const gp_Pnt at((corner & 1) != 0 ? box.CornerMax().X() : box.CornerMin().X(), (corner & 2) != 0 ? box.CornerMax().Y() : box.CornerMin().Y(),
                        (corner & 4) != 0 ? box.CornerMax().Z() : box.CornerMin().Z());
        deepest = std::max(deepest, gp_Vec(at, facePlane.point).Dot(gp_Vec(facePlane.normal)));
      }
      if (deepest < -distance + sameLength) {
        std::ostringstream text;
        text << "the face " << nameOf(offsets.front().first) << " cannot be moved by " << distance << ": it would pass through the body";
        throw std::runtime_error(text.str());
      }
    }
    using Offsets = std::vector<std::pair<TopoDS_Shape, double>>;
    const auto renamed = [&](const Combined& healed) -> std::optional<Offsets> {
      TopTools_IndexedMapOfShape left;
      TopExp::MapShapes(healed.shape, TopAbs_FACE, left);
      Offsets again;
      for (const auto& [face, distance] : offsets) {
        const auto at = std::find(healed.names.begin(), healed.names.end(), nameOf(face));
        if (at == healed.names.end()) {
          return std::nullopt;
        }
        again.emplace_back(left(static_cast<int>(at - healed.names.begin()) + 1), distance);
      }
      return again;
    };
    // A blend running into a face that vanishes goes with the edge it rounds: the blends around those
    // faces are set aside, the move is made on the sharp body, and they come back where their faces
    // still meet the same way (a fillet at the foot of a boss whose top is lowered onto the block).
    if (const std::vector<Blend> aside = blendsAround(input, vanishing.faces);
        !aside.empty() && std::none_of(aside.begin(), aside.end(), [&](const Blend& blend) { return distanceOf(blend.face).has_value(); })) {
      std::vector<TopoDS_Shape> removed;
      std::set<std::string> edited;
      for (const Blend& blend : aside) {
        removed.push_back(blend.face);
        edited.insert(blend.name);
      }
      // Blends that cannot be removed leave the move to the routes below.
      const auto sharpened = [&]() -> std::optional<Combined> {
        try {
          return healedWithout(input, removed, deadline);
        } catch (const TooLong&) {
          throw;
        } catch (const kernel::GeometryFault&) {
          throw;
        } catch (const std::exception&) {
          return std::nullopt;
        }
      };
      if (const auto sharp = sharpened()) {
        if (const auto again = renamed(*sharp)) {
          for (const auto& [face, distance] : offsets) {
            edited.insert(nameOf(face));
          }
          // A face seen vanishing that the sharp body keeps was passed only through a blend (a side
          // moved under the round on the far edge of the top): rebuilding that blend on what is left
          // of the face is not the answer, the routes below are.
          std::vector<std::string> droppedOnSharp;
          const auto movedSharp = [&]() -> std::optional<Combined> {
            try {
              Combined moved = offsetFaces(*sharp, *again, deadline, &droppedOnSharp);
              for (const TopoDS_Shape& face : vanishing.faces) {
                if (std::find(moved.names.begin(), moved.names.end(), nameOf(face)) != moved.names.end()) {
                  return std::nullopt;
                }
              }
              return moved;
            } catch (const TooLong&) {
              throw;
            } catch (const kernel::GeometryFault&) {
              throw;
            } catch (const std::exception&) {
              return std::nullopt;
            }
          };
          if (const auto moved = movedSharp()) {
            std::vector<std::string> gone = std::move(droppedOnSharp);
            Combined result = reblended(*moved, aside, input, &gone);
            requireInPlace(input, result, edited);
            if (dropped != nullptr) {
              dropped->insert(dropped->end(), gone.begin(), gone.end());
            }
            return result;
          }
        }
      }
    }
    const auto healedFirst = [&]() -> std::optional<std::pair<Combined, Offsets>> {
      Combined healed;
      try {
        healed = healedWithout(input, vanishing.faces, deadline);
      } catch (const TooLong&) {
        throw;
      } catch (const kernel::GeometryFault&) {
        throw;
      } catch (const std::exception&) {
        return std::nullopt;
      }
      TopTools_IndexedMapOfShape left;
      TopExp::MapShapes(healed.shape, TopAbs_FACE, left);
      Offsets again;
      for (const auto& [face, distance] : offsets) {
        const auto at = std::find(healed.names.begin(), healed.names.end(), nameOf(face));
        if (at == healed.names.end()) {
          return std::nullopt;
        }
        again.emplace_back(left(static_cast<int>(at - healed.names.begin()) + 1), distance);
      }
      return std::pair{std::move(healed), std::move(again)};
    };
    if (const auto healed = healedFirst()) {
      return offsetFaces(healed->first, healed->second, deadline, dropped);
    }
    if (offsets.size() != 1) {
      throw std::runtime_error(vanishing.refusal);
    }
    return sweptOrRefused(vanishing.refusal);
  }
  const std::optional<PlaneOf> alone = offsets.size() == 1 ? planeOf(offsets.front().first) : std::nullopt;
  // Where the offset of the library fails on the whole body, as it does on many imported ones
  // whatever its tolerance, and the column under the face cannot be built either, the face is
  // deleted and the body cut at the plane it goes to: slower, but checked as strictly.
  const auto sweptOrRecut = [&](const std::string& refusal) {
    try {
      return sweptOrRefused(refusal);
    } catch (const TooLong&) {
      throw;
    } catch (const std::runtime_error&) {
      const std::exception_ptr refused = std::current_exception();
      if (auto cut = capCut(input, offsets.front().first, *alone, offsets.front().second, deadline)) {
        return std::move(*cut);
      }
      try {
        const TopoDS_Shape& face = offsets.front().first;
        const double distance = offsets.front().second;
        Combined recut = recutMoved(input, volumeBefore(), face, distance, deadline);
        if (changedWithin(input, recut, *alone, distance, deadline) && filledAsSwept(input, recut, face, *alone, distance, deadline)) {
          return recut;
        }
      } catch (const std::runtime_error&) {
        std::rethrow_exception(refused);
      } catch (const Standard_Failure& failure) {
        tracedFailure(failure);
        std::rethrow_exception(refused);
      }
      std::rethrow_exception(refused);
    }
  };
  if (alone && besideRoundAlongPlane(offsets.front().first, *alone, edgeFaces)) {
    return recutMoved(input, volumeBefore(), offsets.front().first, offsets.front().second, deadline);
  }
  // The cut is tried after a refusal only beside a curved face, where the offset is known to
  // refuse what it could build; around planes its refusal stands without paying for a deletion.
  const auto curvedNeighbour = [&] {
    const auto around = edgeNeighbours(offsets.front().first, edgeFaces);
    return std::any_of(around.begin(), around.end(), [](const auto& pair) { return !planeOf(pair.first).has_value(); });
  };
  if (offsets.size() == 1) {
    if (auto ring = ringMoved(input, offsets.front().first, offsets.front().second, deadline)) {
      return std::move(*ring);
    }
  }
  try {
    std::vector<TopoDS_Shape> offsetFacesGiven;
    std::vector<double> offsetDistances;
    for (const auto& [face, distance] : offsets) {
      offsetFacesGiven.push_back(face);
      offsetDistances.push_back(distance);
    }
    auto output = remembered<Combined>("offset", input, offsetFacesGiven, offsetDistances,
                                           [&] { return offsetByLibrary(input, volumeBefore(), offsets, solid, deadline); });
    // The offset of a plane bordered by a freeform face takes away less than the slab without a word:
    // far from the first order its slab is measured, and the cut is tried when it does not hold.
    const auto heldToSlab = [&] {
      const double firstOrder = std::abs(offsets.front().second) * areaOf(offsets.front().first);
      const double slack = 1e-7 * std::max(volumeBefore(), 1.0);
      return !alone || !farFromFirstOrder(volumeOf(output.shape) - volumeBefore(), firstOrder, slack) ||
             filledAsSwept(input, output, offsets.front().first, *alone, offsets.front().second, deadline);
    };
    if (!prismatic && heldToSlab()) {
      return output;
    }
    if (prismatic && asExpected(output)) {
      return output;
    }
  } catch (const TooLong&) {
    throw;
  } catch (const std::runtime_error& error) {
    if (!prismatic && !alone) {
      throw;
    }
    if (!prismatic && !curvedNeighbour()) {
      return sweptOrRecut(error.what());
    }
    if (!prismatic) {
      // A cut out of time is the offset's refusal, not a timeout of an edit that was refused.
      const std::exception_ptr refused = std::current_exception();
      try {
        return recutMoved(input, volumeBefore(), offsets.front().first, offsets.front().second, deadline);
      } catch (const std::runtime_error&) {
        std::rethrow_exception(refused);
      }
    }
  }
  std::ostringstream text;
  text << "the face " << nameOf(offsets.front().first) << " cannot be moved by " << offsets.front().second
       << ": on its way it would cut into another face of the body, which a move of faces does not reshape";
  return sweptOrRecut(text.str());
}

// A body the offset of the library built a tolerance short of valid, healed by the shape fixer, each
// face named after the one it replaces. Empty when the fixer splits, merges or drops a face, or what
// it gives is still not one sound solid: a fix that reshapes the body is not a move of faces.
std::optional<Combined> repairedOffset(const Combined& made) {
  traced("sync.offset.repair");
  try {
    // The fixer writes tolerances in place: it works on a copy, faces in the same order.
    const Combined own{copied(made.shape, true), made.names};
    return offThread("repairing the body moved", [made = own]() -> std::optional<Combined> {
      TopTools_IndexedMapOfShape before;
      TopExp::MapShapes(made.shape, TopAbs_FACE, before);
      ShapeFix_Shape fix(made.shape);
      fix.SetPrecision(Precision::Confusion());
      fix.SetMaxTolerance(1e-4);
      fix.Perform();
      const TopoDS_Shape fixed = fix.Shape();
      if (solidsOf(fixed).size() != 1 || !BRepCheck_Analyzer(fixed).IsValid() || !(volumeOf(fixed) > 0.0)) {
        return std::nullopt;
      }
      TopTools_IndexedMapOfShape after;
      TopExp::MapShapes(fixed, TopAbs_FACE, after);
      if (after.Extent() != before.Extent()) {
        return std::nullopt;
      }
      NameByShape names;
      for (int id = 1; id <= before.Extent(); ++id) {
        std::vector<TopoDS_Shape> images;
        for (TopExp_Explorer image(fix.Context()->Apply(before(id)), TopAbs_FACE); image.More(); image.Next()) {
          images.push_back(image.Current());
        }
        if (images.size() != 1 || !after.Contains(images.front()) || names.IsBound(images.front())) {
          return std::nullopt;
        }
        names.Bind(images.front(), made.names[static_cast<std::size_t>(id) - 1]);
      }
      Combined repaired{fixed, {}};
      for (int id = 1; id <= after.Extent(); ++id) {
        repaired.names.push_back(names.Find(after(id)));
      }
      return repaired;
    });
  } catch (const TooLong&) {
    throw;
  } catch (const GeometryFault&) {
    throw;
  } catch (const std::exception&) {
    return std::nullopt;
  } catch (const Standard_Failure& failure) {
    tracedFailure(failure);
    return std::nullopt;
  }
}

// The offset of the library, checked: the faces moved lie where they were
// asked to go and the others where they were.
Combined offsetByLibrary(const Combined& input, double before, const std::vector<std::pair<TopoDS_Shape, double>>& offsets,
                         const TopoDS_Shape& solid, const Handle(Deadline)& deadline) {
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(input.shape, TopAbs_FACE, faces);
  const auto distanceOf = [&](const TopoDS_Shape& face) -> std::optional<double> {
    for (const auto& [moved, distance] : offsets) {
      if (moved.IsSame(face)) {
        return distance;
      }
    }
    return std::nullopt;
  };
  std::vector<TopoDS_Shape> moved;
  std::vector<double> distances;
  for (const auto& [face, distance] : offsets) {
    moved.push_back(face);
    distances.push_back(distance);
  }
  std::set<std::string> movedNames;
  for (int id = 1; id <= faces.Extent(); ++id) {
    if (distanceOf(faces(id))) {
      movedNames.insert(input.names[static_cast<std::size_t>(id) - 1]);
    }
  }
  OwnCopy own = ownCopy(input.shape, moved);
  if (!solid.IsSame(input.shape)) {
    own.shape = soleSolid(own.shape, "only a body in one piece can have its faces moved");
  }
  Combined output;
  {
    const timing::Stage stage("sync.offset");
    traced("sync.offset");
    output = offThread("moving the faces", [own, distances, names = input.names, deadline]() mutable {
      if (!polesTurnedAway(own)) {
        throw std::runtime_error("the faces could not be moved by this distance: a spherical corner of the body cannot be offset");
      }
      BRepOffset_MakeOffset maker;
      maker.Initialize(own.shape, 0.0, offsetTolerance, BRepOffset_Skin, false, false, GeomAbs_Intersection);
      for (std::size_t k = 0; k < own.faces.size(); ++k) {
        maker.SetOffsetOnFace(TopoDS::Face(own.faces[k]), distances[k]);
      }
      try {
        maker.MakeOffsetShape(deadline->Start());
      } catch (const Standard_Failure& failure) {
        tracedFailure(failure);
        throw std::runtime_error("the faces could not be moved by this distance: their neighbours cannot follow");
      }
      if (deadline->expired()) {
        outOfTime("moving the faces");
      }
      if (!maker.IsDone() || maker.Shape().IsNull() || solidsOf(maker.Shape()).empty()) {
        throw std::runtime_error("the faces could not be moved by this distance: their neighbours cannot follow");
      }
      Combined made{maker.Shape(), {}};
      TopTools_IndexedMapOfShape copied;
      TopExp::MapShapes(own.shape, TopAbs_FACE, copied);
      FaceNaming naming;
      for (int id = 1; id <= copied.Extent(); ++id) {
        auto images = facesOf(maker.Generated(copied(id)));
        for (const TopoDS_Shape& image : facesOf(maker.Modified(copied(id)))) {
          images.push_back(image);
        }
        if (images.empty()) {
          images.push_back(copied(id));
        }
        const auto at = std::find_if(own.faces.begin(), own.faces.end(), [&](const TopoDS_Shape& face) { return face.IsSame(copied(id)); });
        if (at != own.faces.end()) {
          for (const TopoDS_Shape& image : images) {
            if (!liesWhere(TopoDS::Face(copied(id)), TopoDS::Face(image), distances[static_cast<std::size_t>(at - own.faces.begin())])) {
              throw std::runtime_error("the face " + names[static_cast<std::size_t>(id) - 1] + " could not be moved by this distance: its neighbours cannot follow");
            }
          }
        }
        naming.bind(images, names[static_cast<std::size_t>(id) - 1]);
      }
      made.names = naming.inOrder(made.shape, "offset:");
      return made;
    });
  }
  if (!soundShape(output.shape, true, "checking the body moved")) {
    auto repaired = repairedOffset(output);
    if (!repaired) {
      throw std::runtime_error("moving the faces produced an invalid solid");
    }
    output = std::move(*repaired);
  }
  requireInPlace(input, output, movedNames);
  requireVolumeFollows(input, before, offsets, output);
  return output;
}

std::vector<TopoDS_Shape> facesNamed(const Combined& combined, const std::vector<std::string>& names) {
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(combined.shape, TopAbs_FACE, faces);
  std::vector<TopoDS_Shape> found;
  for (const std::string& name : names) {
    const auto at = std::find(combined.names.begin(), combined.names.end(), name);
    if (at == combined.names.end()) {
      throw std::runtime_error("the face " + name + " did not survive the removal of the blends around it");
    }
    found.push_back(faces(static_cast<int>(at - combined.names.begin()) + 1));
  }
  return found;
}

// A cylindrical blend between two planes, ending on planes square to its axis, filled back to the
// sharp edge by hand: the wedge between the planes and the blend, swept along the axis, is fused to
// the body for a convex blend and cut from it for a concave one. The library extends the neighbours
// over a reach it takes from the blend's size, short of the edge where the planes meet at a narrow
// angle. Nothing unless the body changes by the wedge exactly.
std::optional<Combined> wedgeFilledOnce(const Combined& input, const Blend& blend, const Handle(Deadline)& deadline) {
  traced("sync.route.wedge");
  if (blend.corner) {
    return std::nullopt;
  }
  const TopoDS_Face face = TopoDS::Face(facesNamed(input, {blend.name}).front());
  const BRepAdaptor_Surface surface(face);
  const std::vector<TopoDS_Shape> supports = facesNamed(input, {blend.supports[0], blend.supports[1]});
  const auto one = planeOf(supports[0]);
  const auto other = planeOf(supports[1]);
  if (surface.GetType() != GeomAbs_Cylinder || !one || !other || one->normal.IsParallel(other->normal, sameAngle)) {
    return std::nullopt;
  }
  const gp_Cylinder cylinder = surface.Cylinder();
  const gp_Dir axis = cylinder.Axis().Direction();
  if (std::abs(axis.Dot(one->normal)) > 1e-6 || std::abs(axis.Dot(other->normal)) > 1e-6) {
    return std::nullopt;
  }
  TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
  TopExp::MapShapesAndAncestors(input.shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
  for (TopExp_Explorer edge(face, TopAbs_EDGE); edge.More(); edge.Next()) {
    if (BRep_Tool::Degenerated(TopoDS::Edge(edge.Current())) || !edgeFaces.Contains(edge.Current())) {
      return std::nullopt;
    }
    for (const TopoDS_Shape& beside : edgeFaces.FindFromKey(edge.Current())) {
      if (beside.IsSame(face) || beside.IsSame(supports[0]) || beside.IsSame(supports[1])) {
        continue;
      }
      const auto end = planeOf(beside);
      if (!end || !end->normal.IsParallel(axis, 1e-6)) {
        return std::nullopt;
      }
    }
  }
  double u0 = 0.0;
  double u1 = 0.0;
  double v0 = 0.0;
  double v1 = 0.0;
  BRepTools::UVBounds(face, u0, u1, v0, v1);
  const gp_Pnt centre = ElCLib::Value(v0, cylinder.Axis());
  const double radius = cylinder.Radius();
  const auto touching = [&](const PlaneOf& plane) {
    return centre.Translated(-gp_Vec(plane.normal) * gp_Vec(plane.point, centre).Dot(gp_Vec(plane.normal)));
  };
  const gp_Pnt first = touching(*one);
  const gp_Pnt second = touching(*other);
  // Where the two planes meet the section square to the axis through `centre`.
  const gp_XYZ n1 = one->normal.XYZ();
  const gp_XYZ n2 = other->normal.XYZ();
  const gp_XYZ a = axis.XYZ();
  const gp_XYZ sharp = (n2.Crossed(a) * n1.Dot(one->point.XYZ()) + a.Crossed(n1) * n2.Dot(other->point.XYZ()) + n1.Crossed(n2) * a.Dot(centre.XYZ())) /
                       n1.Dot(n2.Crossed(a));
  const gp_Pnt corner(sharp);
  const double tolerance = 1e-6 * std::max(1.0, radius);
  if (std::abs(first.Distance(centre) - radius) > tolerance || std::abs(second.Distance(centre) - radius) > tolerance || !(v1 - v0 > tolerance)) {
    return std::nullopt;
  }
  const gp_Pnt middle = centre.Translated(gp_Vec(centre, corner).Normalized() * radius);
  const GC_MakeArcOfCircle arc(second, middle, first);
  if (!arc.IsDone()) {
    return std::nullopt;
  }
  BRepBuilderAPI_MakeWire wire(BRepBuilderAPI_MakeEdge(first, corner).Edge(), BRepBuilderAPI_MakeEdge(corner, second).Edge(), BRepBuilderAPI_MakeEdge(arc.Value()).Edge());
  if (!wire.IsDone()) {
    return std::nullopt;
  }
  BRepBuilderAPI_MakeFace section(wire.Wire(), true);
  if (!section.IsDone()) {
    return std::nullopt;
  }
  BRepPrimAPI_MakePrism prism(section.Face(), gp_Vec(axis) * (v1 - v0));
  prism.Build();
  if (!prism.IsDone()) {
    return std::nullopt;
  }
  TopoDS_Shape wedge = prism.Shape();
  const double filled = volumeOf(wedge);
  if (filled < 0.0) {
    wedge.Reverse();
  }
  const auto filledBy = [&](auto&& op) -> std::optional<Combined> {
    TopTools_ListOfShape arguments;
    arguments.Append(input.shape);
    TopTools_ListOfShape tools;
    tools.Append(wedge);
    op.SetArguments(arguments);
    op.SetTools(tools);
    op.SetRunParallel(false);
    op.SetNonDestructive(true);
    op.Build(deadline->Start());
    if (deadline->expired()) {
      outOfTime("removing the blends");
    }
    if (!op.IsDone() || op.HasErrors() || op.Shape().IsNull() || solidsOf(op.Shape()).size() != solidsOf(input.shape).size()) {
      return std::nullopt;
    }
    const double before = volumeOf(input.shape);
    const double change = volumeOf(op.Shape()) - before;
    if (std::abs(change - (blend.convex ? std::abs(filled) : -std::abs(filled))) > 1e-6 * std::abs(filled) + 1e-9 * std::max(before, 1.0)) {
      return std::nullopt;
    }
    FaceNaming naming;
    inheritNames(op, input.shape, input.names, naming);
    // Sorts after every name a face of the body has, so that a face the piece merges into keeps its own.
    const std::string piece = "~wedge:";
    Combined output = mergedSameDomain({op.Shape(), naming.inOrder(op.Shape(), piece)}, blend.supports[0]);
    if (!soundShape(output.shape, false, "checking the blend filled")) {
      return std::nullopt;
    }
    if (std::any_of(output.names.begin(), output.names.end(), [&](const std::string& name) { return name.starts_with(piece) || name == blend.name; })) {
      return std::nullopt;
    }
    return output;
  };
  return blend.convex ? filledBy(BRepAlgoAPI_Fuse()) : filledBy(BRepAlgoAPI_Cut());
}

std::optional<Combined> wedgeFilled(const Combined& input, const Blend& blend, const Handle(Deadline)& deadline) {
  return remembered<std::optional<Combined>>("wedge", input, {blend.face}, {}, [&] { return wedgeFilledOnce(input, blend, deadline); });
}

// The body with the blends removed: by the library, or where it fails, each filled by `wedgeFilled`.
// On a refusal, `failed` gets the name of the blend that could not be removed.
Combined blendsRemoved(const Combined& input, const std::vector<Blend>& blends, std::string* failed = nullptr) {
  std::vector<TopoDS_Shape> faces;
  faces.reserve(blends.size());
  for (const Blend& blend : blends) {
    faces.push_back(blend.face);
  }
  const Handle(Deadline) deadline = clockOfEdit();
  try {
    return healedWithout(input, faces, deadline);
  } catch (const TooLong&) {
    throw;
  } catch (const std::runtime_error& error) {
    Combined working = input;
    const auto present = [&](const std::string& name) { return std::find(working.names.begin(), working.names.end(), name) != working.names.end(); };
    // A blend laid on another blend goes first, as it would be undone last to first; one that still
    // fails waits for the others: removing them changes the faces its neighbours grow into.
    std::vector<const Blend*> pending;
    pending.reserve(blends.size());
    for (const Blend& blend : blends) {
      pending.push_back(&blend);
    }
    std::stable_partition(pending.begin(), pending.end(), [&](const Blend* blend) {
      return std::none_of(blends.begin(), blends.end(), [&](const Blend& other) {
        return &other != blend && std::find(other.supports.begin(), other.supports.end(), blend->name) != other.supports.end();
      });
    });
    // A blend that failed is tried again only once a removal has changed a face it or its supports
    // border: each removal records the faces it took away and those along their edges.
    const auto aroundRemoved = [](const Combined& before, const Combined& after) {
      std::set<std::string> around;
      TopTools_IndexedMapOfShape faces;
      TopExp::MapShapes(before.shape, TopAbs_FACE, faces);
      TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
      TopExp::MapShapesAndAncestors(before.shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
      for (int k = 1; k <= faces.Extent(); ++k) {
        const std::string& name = before.names[static_cast<std::size_t>(k) - 1];
        if (std::find(after.names.begin(), after.names.end(), name) != after.names.end()) {
          continue;
        }
        around.insert(name);
        for (TopExp_Explorer edge(faces(k), TopAbs_EDGE); edge.More(); edge.Next()) {
          if (edgeFaces.Contains(edge.Current())) {
            for (const TopoDS_Shape& beside : edgeFaces.FindFromKey(edge.Current())) {
              around.insert(before.names[static_cast<std::size_t>(faces.FindIndex(beside)) - 1]);
            }
          }
        }
      }
      return around;
    };
    const auto zoneOf = [&](const Blend& blend) {
      std::set<std::string> zone{blend.name};
      zone.insert(blend.supports.begin(), blend.supports.end());
      for (const std::set<std::string>& side : blend.sides) {
        zone.insert(side.begin(), side.end());
      }
      for (const Blend& corner : blends) {
        if (corner.corner && corner.touching.contains(blend.name)) {
          zone.insert(corner.name);
        }
      }
      zone.erase(std::string());
      return zone;
    };
    std::vector<std::set<std::string>> removals;
    std::map<const Blend*, std::size_t> triedAt;
    const auto unchangedSince = [&](const Blend* blend) {
      const auto at = triedAt.find(blend);
      if (at == triedAt.end()) {
        return false;
      }
      const std::set<std::string> zone = zoneOf(*blend);
      return std::none_of(removals.begin() + static_cast<std::ptrdiff_t>(at->second), removals.end(), [&](const std::set<std::string>& around) {
        return std::any_of(zone.begin(), zone.end(), [&](const std::string& name) { return around.contains(name); });
      });
    };
    std::vector<const Blend*> waiting;
    while (!pending.empty()) {
      for (const Blend* each : pending) {
        const Blend& blend = *each;
        if (unchangedSince(each)) {
          if (present(blend.name)) {
            waiting.push_back(each);
          }
          continue;
        }
        triedAt[each] = removals.size();
        std::optional<Combined> next;
        try {
          next = wedgeFilled(working, blend, deadline);
        } catch (const TooLong&) {
          throw;
        } catch (const std::runtime_error&) {
          next.reset();
        } catch (const Standard_Failure&) {
          next.reset();
        }
        // One blend at a time, with the corners it is the first to reach: the library heals a single
        // wound where the whole set leaves faces that cannot all be extended at once.
        if (!next && std::find(working.names.begin(), working.names.end(), blend.name) != working.names.end()) {
          std::vector<std::string> wound{blend.name};
          for (const Blend& corner : blends) {
            if (corner.corner && corner.touching.contains(blend.name) &&
                std::find(working.names.begin(), working.names.end(), corner.name) != working.names.end()) {
              wound.push_back(corner.name);
            }
          }
          try {
            next = healedWithout(working, facesNamed(working, wound), deadline);
          } catch (const TooLong&) {
            throw;
          } catch (const std::runtime_error&) {
            next.reset();
          }
        }
        if (!next && !present(blend.name)) {
          continue;
        }
        if (!next) {
          waiting.push_back(each);
          continue;
        }
        removals.push_back(aroundRemoved(working, *next));
        working = std::move(*next);
      }
      if (waiting.size() == pending.size()) {
        // What is left, removed at once on the body the others left: their wounds may close only together.
        if (waiting.size() > 1 && waiting.size() < blends.size()) {
          std::vector<std::string> left;
          left.reserve(waiting.size());
          for (const Blend* blend : waiting) {
            left.push_back(blend->name);
          }
          std::optional<Combined> together;
          try {
            together = healedWithout(working, facesNamed(working, left), deadline);
          } catch (const TooLong&) {
            throw;
          } catch (const std::runtime_error&) {
            together.reset();
          }
          if (together) {
            return std::move(*together);
          }
        }
        if (failed != nullptr) {
          *failed = waiting.front()->name;
        }
        throw std::runtime_error(error.what());
      }
      pending = std::exchange(waiting, {});
    }
    return working;
  }
}

// Edits faces with the blends that run into them set aside: they are removed,
// the faces are edited, and the blends are rebuilt with their radius on the
// edges the edit left. `edit` is given the body without the blends, and the
// faces as they are in it. A blend whose edge the edit made vanish is refused,
// unless `dropped` is given (see `reblended`).
template <typename Edit>
Combined withBlendsAside(const Combined& input, const std::vector<TopoDS_Shape>& region, Edit&& edit, std::vector<std::string>* dropped = nullptr) {
  requireSolid(input.shape, "edited face by face");
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(input.shape, TopAbs_FACE, faces);
  std::vector<std::string> names;
  names.reserve(region.size());
  for (const TopoDS_Shape& face : region) {
    names.push_back(input.names[static_cast<std::size_t>(faces.FindIndex(face)) - 1]);
  }
  const auto asideWith = [&](const std::vector<Blend>& blends) {
    std::set<std::string> edited(names.begin(), names.end());
    for (const Blend& blend : blends) {
      edited.insert(blend.name);
    }
    Combined working;
    std::string failed;
    try {
      working = blendsRemoved(input, blends, &failed);
    } catch (const TooLong&) {
      throw;
    } catch (const std::runtime_error&) {
      // A blend between two parallel planes is a full round: removed, its faces never meet.
      for (const Blend& blend : blends) {
        if (blend.corner || std::none_of(blend.supports.begin(), blend.supports.end(), [&](const std::string& support) {
              return std::find(names.begin(), names.end(), support) != names.end();
            })) {
          continue;
        }
        std::vector<PlaneOf> sides;
        for (const std::string& support : blend.supports) {
          const auto at = std::find(input.names.begin(), input.names.end(), support);
          if (at != input.names.end()) {
            if (const auto side = planeOf(faces(static_cast<int>(at - input.names.begin()) + 1))) {
              sides.push_back(*side);
            }
          }
        }
        if (sides.size() == 2 && sides[0].normal.IsParallel(sides[1].normal, sameAngle)) {
          throw std::runtime_error("the faces cannot be moved: the blend " + blend.name +
                                   " is a full round between two parallel faces, and only a half cylinder ending on faces square to its axis can be rebuilt to the new gap");
        }
      }
      throw std::runtime_error("the faces cannot be moved: the blend " + (failed.empty() ? blends.front().name : failed) +
                               " runs into them, and the faces it joins do not meet when it is removed");
    }
    Combined result = reblended(edit(working, facesNamed(working, names)), blends, input, dropped);
    requireInPlace(input, result, edited);
    return result;
  };
  const std::size_t droppedBefore = dropped != nullptr ? dropped->size() : 0;
  // A round face whose two tangent neighbours are blends of the set is the rounded end of a rib or a
  // boss those blends lie on, not a blend between faces: removed, the faces around it close the wound
  // over its feature. Where the whole set fails it stays where it is and only the blends are set aside.
  const auto asideOrUnstacked = [&](const std::vector<Blend>& blends) {
    try {
      return asideWith(blends);
    } catch (const TooLong&) {
      throw;
    } catch (const std::runtime_error&) {
      const std::exception_ptr refused = std::current_exception();
      const auto inSet = [&](const std::string& name) {
        return std::any_of(blends.begin(), blends.end(), [&](const Blend& blend) { return blend.name == name; });
      };
      std::vector<Blend> unstacked;
      for (const Blend& blend : blends) {
        if (blend.corner || !inSet(blend.supports[0]) || !inSet(blend.supports[1])) {
          unstacked.push_back(blend);
        }
      }
      if (unstacked.empty() || unstacked.size() == blends.size()) {
        throw;
      }
      if (dropped != nullptr) {
        dropped->resize(droppedBefore);
      }
      try {
        return asideWith(unstacked);
      } catch (const TooLong&) {
        throw;
      } catch (const std::runtime_error&) {
        if (dropped != nullptr) {
          dropped->resize(droppedBefore);
        }
      }
      std::rethrow_exception(refused);
    }
  };
  // The whole network of blends touching one another may be removed by the library only blend by blend
  // and refused as a whole, as on a body rounded all over: then only the blends joining a face moved,
  // with the corners they reach, are set aside, then those with the blends of their radius continuing
  // them. The blends left keep their ends where the move does not reach.
  const auto asideOrNearer = [&](const std::vector<Blend>& blends, bool imported) -> Combined {
    try {
      return asideOrUnstacked(blends);
    } catch (const TooLong&) {
      throw;
    } catch (const std::runtime_error&) {
      const std::exception_ptr refused = std::current_exception();
      const std::set<std::string> moved(names.begin(), names.end());
      std::vector<Blend> near;
      std::set<std::string> joining;
      for (const Blend& blend : blends) {
        if (!blend.corner && (moved.contains(blend.supports[0]) || moved.contains(blend.supports[1]))) {
          near.push_back(blend);
          joining.insert(blend.name);
        }
      }
      for (const Blend& blend : blends) {
        if (blend.corner && std::any_of(blend.touching.begin(), blend.touching.end(), [&](const std::string& one) { return joining.contains(one); })) {
          near.push_back(blend);
        }
      }
      if (near.empty() || near.size() >= blends.size()) {
        throw;
      }
      std::vector<TopoDS_Shape> nearFaces;
      nearFaces.reserve(near.size());
      for (const Blend& blend : near) {
        nearFaces.push_back(blend.face);
      }
      std::vector<Blend> continued = blendsAmong(input, nearFaces, false, imported);
      std::erase_if(continued, [&](const Blend& blend) { return moved.contains(blend.name); });
      for (const std::vector<Blend>* fewer : {&near, &continued}) {
        if (fewer != &near && (fewer->size() <= near.size() || fewer->size() >= blends.size())) {
          continue;
        }
        if (dropped != nullptr) {
          dropped->resize(droppedBefore);
        }
        std::optional<Combined> done;
        try {
          done = asideOrUnstacked(*fewer);
        } catch (const TooLong&) {
          throw;
        } catch (const std::runtime_error&) {
          done.reset();
        }
        if (done) {
          return std::move(*done);
        }
      }
      if (dropped != nullptr) {
        dropped->resize(droppedBefore);
      }
      std::rethrow_exception(refused);
    }
  };
  const std::vector<Blend> blends = blendsAround(input, region);
  try {
    return blends.empty() ? edit(input, region) : asideOrNearer(blends, false);
  } catch (const TooLong&) {
    throw;
  } catch (const std::runtime_error&) {
    // Blends an exporter wrote as free-form faces, or tangent only to its tolerance, are set aside
    // too, only where the edit failed without them: their rebuilt faces are circular.
    const std::vector<Blend> imported = blendsAround(input, region, true);
    if (imported.size() <= blends.size()) {
      throw;
    }
    if (dropped != nullptr) {
      dropped->resize(droppedBefore);
    }
    try {
      return asideOrNearer(imported, true);
    } catch (const TooLong&) {
      throw;
    } catch (const std::runtime_error&) {
      if (dropped != nullptr) {
        dropped->resize(droppedBefore);
      }
    }
    throw;
  }
}

// Whether a face holds every line along `direction` through its points, so that a face bordering
// it slides along it: a plane parallel to the direction, a cylinder or an extrusion along it.
// Imported faces drawn square to each other are off by a few 1e-8 radians.
bool ruledAlong(const TopoDS_Shape& face, const gp_Dir& direction) {
  constexpr double squareAngle = 1e-6;
  const BRepAdaptor_Surface surface(TopoDS::Face(face));
  switch (surface.GetType()) {
    case GeomAbs_Plane:
      return std::abs(surface.Plane().Axis().Direction().Dot(direction)) < squareAngle;
    case GeomAbs_Cylinder:
      return surface.Cylinder().Axis().Direction().IsParallel(direction, squareAngle);
    case GeomAbs_SurfaceOfExtrusion:
      return surface.Direction().IsParallel(direction, squareAngle);
    default:
      return false;
  }
}

// A planar face moved along its normal with its blends translated rigidly: when every face bordering
// them holds the normal's direction, those faces only grow or shrink and the blends keep their radius
// and tangency, so the body changes by exactly what they sweep. No blend is removed, which fails on
// thin walls, where the sharp corner would pierce the wall behind. Nothing when the faces around do
// not allow it or the sweep reaches another part of the body: the other routes judge then.
std::optional<Combined> ridingMoved(const Combined& input, const TopoDS_Shape& face, double distance) {
  traced("sync.route.riding");
  const auto plane = planeOf(face);
  if (!plane || solidsOf(input.shape).size() != 1) {
    return std::nullopt;
  }
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(input.shape, TopAbs_FACE, faces);
  TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
  TopExp::MapShapesAndAncestors(input.shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
  const auto nameOf = [&](const TopoDS_Shape& one) { return input.names[static_cast<std::size_t>(faces.FindIndex(one)) - 1]; };
  const std::string name = nameOf(face);
  const std::vector<TopoDS_Shape> tangent = tangentNeighbours(face, edgeFaces);
  if (tangent.empty() || std::any_of(tangent.begin(), tangent.end(), [](const TopoDS_Shape& one) { return !(blendRadius(one) > 0.0); })) {
    return std::nullopt;
  }
  std::vector<TopoDS_Shape> members{face};
  std::set<std::string> riding{name};
  TopTools_MapOfShape region;
  region.Add(face);
  const std::vector<Blend> blends = blendsAmong(input, tangent, false);
  for (const Blend& blend : blends) {
    if (!blend.corner && (blend.supports[0] == name || blend.supports[1] == name) && region.Add(blend.face)) {
      members.push_back(blend.face);
      riding.insert(blend.name);
    }
  }
  for (const Blend& blend : blends) {
    if (blend.corner && std::any_of(blend.touching.begin(), blend.touching.end(), [&](const std::string& one) { return riding.contains(one); }) &&
        region.Add(blend.face)) {
      members.push_back(blend.face);
      riding.insert(blend.name);
    }
  }
  if (std::any_of(tangent.begin(), tangent.end(), [&](const TopoDS_Shape& one) { return !region.Contains(one); })) {
    return std::nullopt;
  }
  std::vector<std::pair<TopoDS_Shape, std::string>> border;
  for (const TopoDS_Shape& member : members) {
    for (TopExp_Explorer edge(member, TopAbs_EDGE); edge.More(); edge.Next()) {
      if (BRep_Tool::Degenerated(TopoDS::Edge(edge.Current())) || !edgeFaces.Contains(edge.Current())) {
        continue;
      }
      for (const TopoDS_Shape& other : edgeFaces.FindFromKey(edge.Current())) {
        if (region.Contains(other)) {
          continue;
        }
        if (!ruledAlong(other, plane->normal)) {
          return std::nullopt;
        }
        border.emplace_back(edge.Current(), nameOf(other));
      }
    }
  }
  const Handle(Deadline) deadline = clockOfEdit();
  try {
    TopoDS_Compound cap;
    BRep_Builder builder;
    builder.MakeCompound(cap);
    for (const TopoDS_Shape& member : members) {
      builder.Add(cap, member);
    }
    // Swept from a copy: the boolean may widen the tolerances of what its tools share with the body,
    // which the history of the part still holds.
    BRepBuilderAPI_Copy copier(cap);
    const auto copyOf = [&](const TopoDS_Shape& shape) {
      const TopTools_ListOfShape& images = copier.Modified(shape);
      return images.IsEmpty() ? shape : images.First();
    };
    BRepPrimAPI_MakePrism prism(copier.Shape(), gp_Vec(plane->normal) * distance);
    prism.Build();
    if (!prism.IsDone()) {
      return std::nullopt;
    }
    TopTools_ListOfShape tools;
    double swept = 0.0;
    for (TopExp_Explorer solid(prism.Shape(), TopAbs_SOLID); solid.More(); solid.Next()) {
      const double volume = volumeOf(solid.Current());
      tools.Append(volume < 0.0 ? solid.Current().Reversed() : solid.Current());
      swept += std::abs(volume);
    }
    if (tools.IsEmpty()) {
      return std::nullopt;
    }
    TopTools_ListOfShape arguments;
    arguments.Append(input.shape);
    std::unique_ptr<BRepAlgoAPI_BooleanOperation> op;
    if (distance > 0.0) {
      op = std::make_unique<BRepAlgoAPI_Fuse>();
    } else {
      op = std::make_unique<BRepAlgoAPI_Cut>();
    }
    op->SetArguments(arguments);
    op->SetTools(tools);
    op->SetRunParallel(false);
    op->SetNonDestructive(true);
    op->Build(deadline->Start());
    if (deadline->expired()) {
      outOfTime("moving the face");
    }
    if (!op->IsDone() || op->HasErrors() || op->Shape().IsNull() || solidsOf(op->Shape()).size() != 1 || !soundShape(op->Shape(), false, "checking the face moved")) {
      return std::nullopt;
    }
    // Swept through nothing but air, or nothing but the body: otherwise the move meets another part of it.
    const double before = volumeOf(input.shape);
    const double change = offThread("checking the face moved", [own = copied(op->Shape(), false)] { return volumeOf(own); }) - before;
    if (std::abs(change - (distance > 0.0 ? swept : -swept)) > 1e-4 * swept + 1e-7 * std::max(before, 1.0)) {
      return std::nullopt;
    }
    FaceNaming naming;
    for (const TopoDS_Shape& member : members) {
      const TopoDS_Shape moved = prism.LastShape(copyOf(member));
      auto images = facesOf(op->Modified(moved));
      if (images.empty() && !op->IsDeleted(moved)) {
        images.push_back(moved);
      }
      naming.bind(images, nameOf(member));
    }
    inheritNames(*op, input.shape, input.names, naming);
    for (const auto& [edge, wall] : border) {
      for (const TopoDS_Shape& side : facesOf(prism.Generated(copyOf(edge)))) {
        auto images = facesOf(op->Modified(side));
        if (images.empty() && !op->IsDeleted(side)) {
          images.push_back(side);
        }
        naming.bind(images, wall);
      }
    }
    bindRemaining(op->Shape(), "offset:side", naming);
    Combined output = mergedOffThread({op->Shape(), naming.inOrder(op->Shape(), "offset:")}, name);
    // A wall split where the sweep met it is one whose side the sweep built only close to its surface.
    if (!soundShape(output.shape, false, "checking the face moved") || output.names.size() > input.names.size()) {
      return std::nullopt;
    }
    requireInPlace(input, output, riding);
    for (const std::string& rode : riding) {
      if (std::find(output.names.begin(), output.names.end(), rode) == output.names.end()) {
        return std::nullopt;
      }
    }
    return output;
  } catch (const TooLong&) {
    throw;
  } catch (const std::runtime_error&) {
    return std::nullopt;
  } catch (const Standard_Failure&) {
    return std::nullopt;
  }
}

// A planar face moved along its normal, each cylindrical blend into a plane holding the direction `w`
// square to the blend's axis rolled by distance / (w . n) along `w`: radius and tangency kept, no blend
// removed (the sharp corner would pierce a thin wall). Each piece is swept along its own translation;
// where the face and a blend part along a straight edge, the triangle between the two paths of the edge
// is added to the face's sweep, or taken from it where they cross. Blends meeting each other or a
// corner patch with different translations are left to the other routes.
std::optional<Combined> rollingMoved(const Combined& input, const TopoDS_Shape& face, double distance) {
  traced("sync.route.rolling");
  const auto plane = planeOf(face);
  if (!plane || solidsOf(input.shape).size() != 1) {
    return std::nullopt;
  }
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(input.shape, TopAbs_FACE, faces);
  TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
  TopExp::MapShapesAndAncestors(input.shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
  const auto nameOf = [&](const TopoDS_Shape& one) { return input.names[static_cast<std::size_t>(faces.FindIndex(one)) - 1]; };
  const auto byName = [&](const std::string& wanted) -> std::optional<TopoDS_Shape> {
    const auto at = std::find(input.names.begin(), input.names.end(), wanted);
    if (at == input.names.end()) {
      return std::nullopt;
    }
    return faces(static_cast<int>(at - input.names.begin()) + 1);
  };
  const std::string name = nameOf(face);
  const gp_Vec normal(plane->normal);
  const std::vector<TopoDS_Shape> tangent = tangentNeighbours(face, edgeFaces);
  if (tangent.empty() || std::any_of(tangent.begin(), tangent.end(), [](const TopoDS_Shape& one) { return !(blendRadius(one) > 0.0); })) {
    return std::nullopt;
  }
  std::vector<TopoDS_Shape> members{face};
  std::vector<gp_Vec> moves{normal * distance};
  std::map<std::string, gp_Vec> rolled;
  TopTools_MapOfShape region;
  region.Add(face);
  bool rolls = false;
  const std::vector<Blend> blends = blendsAmong(input, tangent, false);
  for (const Blend& blend : blends) {
    if (blend.corner || (blend.supports[0] != name && blend.supports[1] != name) || region.Contains(blend.face)) {
      continue;
    }
    const BRepAdaptor_Surface surface(TopoDS::Face(blend.face));
    const auto other = byName(blend.supports[0] == name ? blend.supports[1] : blend.supports[0]);
    const auto side = other ? planeOf(*other) : std::nullopt;
    if (surface.GetType() != GeomAbs_Cylinder || !side) {
      return std::nullopt;
    }
    const gp_Dir axis = surface.Cylinder().Axis().Direction();
    if (std::abs(axis.Dot(plane->normal)) > 1e-9 || std::abs(axis.Dot(side->normal)) > 1e-9) {
      return std::nullopt;
    }
    const gp_Vec along = gp_Vec(side->normal).Crossed(gp_Vec(axis));
    // The other face parallel to the moved one: a full round, which no translation keeps.
    if (std::abs(along.Dot(normal)) < 1e-6) {
      return std::nullopt;
    }
    const gp_Vec move = along * (distance / along.Dot(normal));
    rolls = rolls || (move - normal * distance).Magnitude() > sameLength;
    region.Add(blend.face);
    members.push_back(blend.face);
    moves.push_back(move);
    rolled.emplace(blend.name, move);
  }
  // Every blend translated along the normal is the ride `ridingMoved` tried.
  if (!rolls) {
    return std::nullopt;
  }
  for (const Blend& blend : blends) {
    if (!blend.corner || region.Contains(blend.face)) {
      continue;
    }
    std::optional<gp_Vec> move;
    for (const std::string& touching : blend.touching) {
      if (const auto at = rolled.find(touching); at != rolled.end()) {
        if (move && (*move - at->second).Magnitude() > sameLength) {
          return std::nullopt;
        }
        move = at->second;
      }
    }
    if (move) {
      region.Add(blend.face);
      members.push_back(blend.face);
      moves.push_back(*move);
    }
  }
  if (std::any_of(tangent.begin(), tangent.end(), [&](const TopoDS_Shape& one) { return !region.Contains(one); })) {
    return std::nullopt;
  }
  const auto indexOf = [&](const TopoDS_Shape& one) {
    return static_cast<std::size_t>(std::find_if(members.begin(), members.end(), [&](const TopoDS_Shape& member) { return member.IsSame(one); }) -
                                    members.begin());
  };
  struct Junction {
    gp_Pnt start;
    gp_Vec length;
    gp_Vec blendMove;
    bool gap = false;
  };
  std::vector<Junction> junctions;
  TopTools_MapOfShape seen;
  for (std::size_t k = 0; k < members.size(); ++k) {
    for (TopExp_Explorer edge(members[k], TopAbs_EDGE); edge.More(); edge.Next()) {
      const TopoDS_Edge current = TopoDS::Edge(edge.Current());
      if (BRep_Tool::Degenerated(current) || !edgeFaces.Contains(current)) {
        continue;
      }
      for (const TopoDS_Shape& other : edgeFaces.FindFromKey(current)) {
        if (other.IsSame(members[k])) {
          continue;
        }
        if (!region.Contains(other)) {
          if (!ruledAlong(other, gp_Dir(moves[k]))) {
            return std::nullopt;
          }
          continue;
        }
        const std::size_t j = indexOf(other);
        const gp_Vec difference = moves[j] - moves[k];
        if (difference.Magnitude() < sameLength || !seen.Add(current)) {
          continue;
        }
        if ((k != 0 && j != 0) || BRepAdaptor_Curve(current).GetType() != GeomAbs_Line) {
          return std::nullopt;
        }
        const gp_Pnt start = BRep_Tool::Pnt(TopExp::FirstVertex(current));
        const gp_Vec length(start, BRep_Tool::Pnt(TopExp::LastVertex(current)));
        if (std::abs(difference.Dot(length)) > 1e-9 * std::max(1.0, length.Magnitude() * difference.Magnitude())) {
          return std::nullopt;
        }
        const std::size_t blend = k == 0 ? j : k;
        // Across the edge into the blend, in the plane of the face.
        gp_Vec into(start.Translated(length * 0.5), middleOf(TopoDS::Face(members[blend])).point);
        into -= normal * into.Dot(normal);
        junctions.push_back({start, length, moves[blend], (moves[blend] - moves[0]).Dot(into) > 0.0});
      }
    }
  }
  const Handle(Deadline) deadline = new Deadline;
  try {
    TopoDS_Compound cap;
    BRep_Builder builder;
    builder.MakeCompound(cap);
    for (const TopoDS_Shape& member : members) {
      builder.Add(cap, member);
    }
    BRepBuilderAPI_Copy copier(cap);
    const auto copyOf = [&](const TopoDS_Shape& shape) {
      const TopTools_ListOfShape& images = copier.Modified(shape);
      return images.IsEmpty() ? shape : images.First();
    };
    const auto oriented = [](const TopoDS_Shape& solid) { return volumeOf(solid) < 0.0 ? solid.Reversed() : solid; };
    std::vector<TopoDS_Shape> gaps;
    TopTools_ListOfShape crossings;
    for (const Junction& junction : junctions) {
      BRepBuilderAPI_MakePolygon triangle(junction.start, junction.start.Translated(normal * distance), junction.start.Translated(junction.blendMove), true);
      BRepBuilderAPI_MakeFace section(triangle.Wire(), true);
      if (!section.IsDone()) {
        return std::nullopt;
      }
      BRepPrimAPI_MakePrism prism(section.Face(), junction.length);
      prism.Build();
      if (!prism.IsDone() || solidsOf(prism.Shape()).size() != 1) {
        return std::nullopt;
      }
      const TopoDS_Shape piece = oriented(solidsOf(prism.Shape()).front());
      if (junction.gap) {
        gaps.push_back(piece);
      } else {
        crossings.Append(piece);
      }
    }
    std::vector<TopoDS_Shape> tops;
    TopTools_ListOfShape tools;
    double swept = 0.0;
    for (std::size_t k = 0; k < members.size(); ++k) {
      BRepPrimAPI_MakePrism prism(copyOf(members[k]), moves[k]);
      prism.Build();
      if (!prism.IsDone() || solidsOf(prism.Shape()).size() != 1) {
        return std::nullopt;
      }
      TopoDS_Shape solid = oriented(solidsOf(prism.Shape()).front());
      TopoDS_Shape top = prism.LastShape(copyOf(members[k]));
      if (k == 0 && !crossings.IsEmpty()) {
        BRepAlgoAPI_Cut trimmed;
        TopTools_ListOfShape arguments;
        arguments.Append(solid);
        trimmed.SetArguments(arguments);
        trimmed.SetTools(crossings);
        trimmed.SetRunParallel(false);
        trimmed.Build();
        if (!trimmed.IsDone() || trimmed.HasErrors() || solidsOf(trimmed.Shape()).size() != 1) {
          return std::nullopt;
        }
        const auto images = facesOf(trimmed.Modified(top));
        if (images.size() > 1) {
          return std::nullopt;
        }
        if (!images.empty()) {
          top = images.front();
        }
        solid = solidsOf(trimmed.Shape()).front();
      }
      tools.Append(solid);
      swept += std::abs(volumeOf(solid));
      tops.push_back(top);
    }
    for (const TopoDS_Shape& gap : gaps) {
      tools.Append(gap);
      swept += std::abs(volumeOf(gap));
    }
    TopTools_ListOfShape arguments;
    arguments.Append(input.shape);
    std::unique_ptr<BRepAlgoAPI_BooleanOperation> op;
    if (distance > 0.0) {
      op = std::make_unique<BRepAlgoAPI_Fuse>();
    } else {
      op = std::make_unique<BRepAlgoAPI_Cut>();
    }
    op->SetArguments(arguments);
    op->SetTools(tools);
    op->SetRunParallel(false);
    op->SetNonDestructive(true);
    op->Build(deadline->Start());
    if (deadline->expired()) {
      outOfTime("moving the face");
    }
    if (!op->IsDone() || op->HasErrors() || op->Shape().IsNull() || solidsOf(op->Shape()).size() != 1 || !BRepCheck_Analyzer(op->Shape()).IsValid()) {
      return std::nullopt;
    }
    // The pieces only touch one another, and sweep nothing but air or nothing but the body.
    const double before = volumeOf(input.shape);
    const double change = volumeOf(op->Shape()) - before;
    if (std::abs(change - (distance > 0.0 ? swept : -swept)) > 1e-4 * swept + 1e-7 * std::max(before, 1.0)) {
      return std::nullopt;
    }
    FaceNaming naming;
    std::set<std::string> riding;
    for (std::size_t k = 0; k < members.size(); ++k) {
      auto images = facesOf(op->Modified(tops[k]));
      if (images.empty() && !op->IsDeleted(tops[k])) {
        images.push_back(tops[k]);
      }
      naming.bind(images, nameOf(members[k]));
      riding.insert(nameOf(members[k]));
    }
    inheritNames(*op, input.shape, input.names, naming);
    // Sorts after every name a face of the body has, so that a wall a side merges into keeps its own.
    const std::string piece = "~roll:";
    bindRemaining(op->Shape(), piece + "side", naming);
    Combined output = mergedSameDomain({op->Shape(), naming.inOrder(op->Shape(), piece)}, name);
    if (!BRepCheck_Analyzer(output.shape).IsValid() || output.names.size() > input.names.size() ||
        std::any_of(output.names.begin(), output.names.end(), [&](const std::string& one) { return one.starts_with(piece); })) {
      return std::nullopt;
    }
    requireInPlace(input, output, riding);
    TopTools_IndexedMapOfShape after;
    TopExp::MapShapes(output.shape, TopAbs_FACE, after);
    for (std::size_t k = 0; k < members.size(); ++k) {
      const auto at = std::find(output.names.begin(), output.names.end(), nameOf(members[k]));
      if (at == output.names.end()) {
        return std::nullopt;
      }
      // Each piece lies where its own translation takes it: a blend keeps its radius and its tangency.
      gp_Trsf shift;
      shift.SetTranslation(moves[k]);
      const TopoDS_Face moved = TopoDS::Face(BRepBuilderAPI_Transform(members[k], shift, true).Shape());
      if (!liesWhere(moved, TopoDS::Face(after(static_cast<int>(at - output.names.begin()) + 1)), 0.0) ||
          BRepAdaptor_Surface(moved).GetType() != BRepAdaptor_Surface(TopoDS::Face(after(static_cast<int>(at - output.names.begin()) + 1))).GetType()) {
        return std::nullopt;
      }
    }
    return output;
  } catch (const TooLong&) {
    throw;
  } catch (const std::runtime_error&) {
    return std::nullopt;
  } catch (const Standard_Failure&) {
    return std::nullopt;
  }
}

Combined offsetAdapting(const Combined& input, const std::vector<std::pair<TopoDS_Shape, double>>& offsets, std::vector<std::string>* dropped = nullptr);

// A planar face moved along its normal when full rounds join it to a parallel face across: each
// round is taken out down to the plane through its axis, the face is moved, and a half cylinder of
// half the new gap is put back over the round's length, its axis moved by half the distance,
// tangent to the face and to the face across. Nothing when the face has no full full.
std::optional<Combined> fullRoundMoved(const Combined& input, const TopoDS_Shape& face, double distance, std::vector<std::string>* dropped) {
  traced("sync.route.fullRound");
  const auto plane = planeOf(face);
  if (!plane || solidsOf(input.shape).size() != 1) {
    return std::nullopt;
  }
  const std::vector<FullRound> rounds = fullRoundsOf(input, face, *plane, true);
  if (rounds.empty()) {
    return std::nullopt;
  }
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(input.shape, TopAbs_FACE, faces);
  const std::string name = input.names[static_cast<std::size_t>(faces.FindIndex(face)) - 1];
  std::set<std::string> edited{name};
  const auto sideOf = [&](const FullRound& full) { return gp_Vec(full.axis.Location(), plane->point).Dot(gp_Vec(plane->normal)); };
  for (const FullRound& full : rounds) {
    const double side = sideOf(full);
    if ((side > 0.0 ? 1.0 : -1.0) * (side + distance / 2.0) < 10.0 * sameLength) {
      throw std::runtime_error("the face cannot be moved by this distance: the full round " + full.names.front() + " between it and the face " +
                               full.across + " would close");
    }
    edited.insert(full.names.begin(), full.names.end());
  }
  const Handle(Deadline) deadline = new Deadline;
  // Sorts after every name a face of the body has, so that a face the piece merges into keeps its own.
  const std::string piece = "~round:";
  const auto halfCylinder = [&](const FullRound& full, double shift, double radius) {
    const gp_Dir x = full.axis.Direction().Crossed(plane->normal).IsEqual(full.out, 1e-6) ? plane->normal : plane->normal.Reversed();
    const gp_Pnt centre = full.axis.Location().Translated(gp_Vec(plane->normal) * shift);
    return BRepPrimAPI_MakeCylinder(gp_Ax2(centre, full.axis.Direction(), x), radius, full.length, std::numbers::pi).Shape();
  };
  // The faces each boolean makes are named apart from those of the others: two alike would be taken for one face.
  int booleans = 0;
  const auto applied = [&](const Combined& body, const TopoDS_Shape& tool, bool fuse) -> std::optional<Combined> {
    ++booleans;
    std::unique_ptr<BRepAlgoAPI_BooleanOperation> op;
    if (fuse) {
      op = std::make_unique<BRepAlgoAPI_Fuse>();
    } else {
      op = std::make_unique<BRepAlgoAPI_Cut>();
    }
    const double held = volumeOf(tool);
    TopTools_ListOfShape arguments;
    arguments.Append(body.shape);
    TopTools_ListOfShape tools;
    tools.Append(held < 0.0 ? tool.Reversed() : tool);
    op->SetArguments(arguments);
    op->SetTools(tools);
    op->SetRunParallel(false);
    op->SetNonDestructive(true);
    op->Build(deadline->Start());
    if (deadline->expired()) {
      outOfTime("rebuilding the full rounds");
    }
    if (!op->IsDone() || op->HasErrors() || op->Shape().IsNull() || solidsOf(op->Shape()).size() != 1) {
      return std::nullopt;
    }
    const double before = volumeOf(body.shape);
    const double change = volumeOf(op->Shape()) - before;
    if (std::abs(change - (fuse ? std::abs(held) : -std::abs(held))) > 1e-6 * std::abs(held) + 1e-9 * std::max(before, 1.0)) {
      return std::nullopt;
    }
    FaceNaming naming;
    inheritNames(*op, body.shape, body.names, naming);
    Combined output = mergedSameDomain({op->Shape(), naming.inOrder(op->Shape(), piece + std::to_string(booleans) + ":")}, name);
    if (!BRepCheck_Analyzer(output.shape).IsValid()) {
      return std::nullopt;
    }
    return output;
  };
  try {
    Combined working = input;
    for (const FullRound& full : rounds) {
      auto next = applied(working, halfCylinder(full, 0.0, full.radius), !full.convex);
      if (!next) {
        return std::nullopt;
      }
      working = std::move(*next);
    }
    working = offsetAdapting(working, {{facesNamed(working, {name}).front(), distance}}, dropped);
    for (const FullRound& full : rounds) {
      auto next = applied(working, halfCylinder(full, distance / 2.0, std::abs(sideOf(full) + distance / 2.0)), full.convex);
      if (!next) {
        return std::nullopt;
      }
      TopTools_IndexedMapOfShape built;
      TopExp::MapShapes(next->shape, TopAbs_FACE, built);
      for (std::size_t k = 0; k < next->names.size(); ++k) {
        if (next->names[k].starts_with(piece) && BRepAdaptor_Surface(TopoDS::Face(built(static_cast<int>(k) + 1))).GetType() == GeomAbs_Cylinder) {
          next->names[k] = full.names.front();
        }
      }
      working = std::move(*next);
    }
    if (std::any_of(working.names.begin(), working.names.end(), [&](const std::string& one) { return one.starts_with(piece); })) {
      return std::nullopt;
    }
    requireInPlace(input, working, edited);
    return working;
  } catch (const TooLong&) {
    throw;
  } catch (const Standard_Failure&) {
    return std::nullopt;
  }
}

// Planar faces moved together, some joined by full rounds to a face across (both sides of a rib
// with a rounded top widened): each of those is moved alone, by the route that rebuilds its rounds
// to the new gap, then the others together. Faces moved along their normals end on the same planes
// in any order; `requireSoundMove` still judges the whole move. Nothing when no face has a full round.
std::optional<Combined> fullRoundsApart(const Combined& input, const std::vector<std::pair<TopoDS_Shape, double>>& offsets,
                                        std::vector<std::string>* dropped) {
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(input.shape, TopAbs_FACE, faces);
  std::vector<std::pair<std::string, double>> rounded;
  std::vector<std::pair<std::string, double>> rest;
  for (const auto& [face, distance] : offsets) {
    const auto plane = planeOf(face);
    if (!plane) {
      return std::nullopt;
    }
    const std::string& name = input.names[static_cast<std::size_t>(faces.FindIndex(face)) - 1];
    (fullRoundsOf(input, face, *plane, false).empty() ? rest : rounded).emplace_back(name, distance);
  }
  if (rounded.empty()) {
    return std::nullopt;
  }
  traced("sync.route.fullRoundsApart");
  Combined working = input;
  for (const auto& [name, distance] : rounded) {
    working = offsetAdapting(working, {{facesNamed(working, {name}).front(), distance}}, dropped);
  }
  if (!rest.empty()) {
    std::vector<std::pair<TopoDS_Shape, double>> others;
    others.reserve(rest.size());
    for (const auto& [name, distance] : rest) {
      others.emplace_back(facesNamed(working, {name}).front(), distance);
    }
    working = offsetAdapting(working, others, dropped);
  }
  return working;
}

// A move of faces along their normals is the one edit that may drop a blend with the edge it
// made vanish; resizing a blend or laying a face in a plane refuses instead.
Combined offsetRouted(const Combined& input, const std::vector<std::pair<TopoDS_Shape, double>>& offsets, std::vector<std::string>* dropped) {
  if (offsets.size() == 1) {
    if (auto riding = ridingMoved(input, offsets.front().first, offsets.front().second)) {
      return std::move(*riding);
    }
    if (auto rebuilt = fullRoundMoved(input, offsets.front().first, offsets.front().second, dropped)) {
      return std::move(*rebuilt);
    }
    if (auto rolling = rollingMoved(input, offsets.front().first, offsets.front().second)) {
      return std::move(*rolling);
    }
  } else if (auto apart = fullRoundsApart(input, offsets, dropped)) {
    return std::move(*apart);
  }
  std::vector<TopoDS_Shape> region;
  region.reserve(offsets.size());
  for (const auto& [face, distance] : offsets) {
    region.push_back(face);
  }
  const auto aside = [&] {
    return withBlendsAside(input, region, [&](const Combined& working, const std::vector<TopoDS_Shape>& moved) {
      std::vector<std::pair<TopoDS_Shape, double>> each;
      each.reserve(moved.size());
      for (std::size_t k = 0; k < moved.size(); ++k) {
        each.emplace_back(moved[k], offsets[k].second);
      }
      return offsetFaces(working, each, Handle(Deadline)(), dropped);
    }, dropped);
  };
  // A local move that a later step refuses (the blends set aside not fitting back on it) leaves the
  // edit to the other routes.
  const std::uint64_t localBefore = localMovesMade;
  const std::size_t droppedBefore = dropped != nullptr ? dropped->size() : 0;
  try {
    return aside();
  } catch (const TooLong&) {
    throw;
  } catch (const std::runtime_error&) {
    if (localMoveBarred || localMovesMade == localBefore) {
      throw;
    }
    if (dropped != nullptr) {
      dropped->resize(droppedBefore);
    }
  }
  localMoveBarred = true;
  try {
    Combined output = aside();
    localMoveBarred = false;
    return output;
  } catch (...) {
    localMoveBarred = false;
    throw;
  }
}

// `offsetRouted`, its refusal that the neighbours cannot follow naming why the local move, tried
// first, was refused as well.
Combined offsetAdapting(const Combined& input, const std::vector<std::pair<TopoDS_Shape, double>>& offsets, std::vector<std::string>* dropped) {
  const std::string outer = std::exchange(localRefusal, std::string());
  try {
    Combined output = offsetRouted(input, offsets, dropped);
    localRefusal = outer;
    return output;
  } catch (const std::runtime_error& refusal) {
    const std::string why = std::exchange(localRefusal, outer);
    const std::string text = refusal.what();
    if (why.empty() || typeid(refusal) != typeid(std::runtime_error) || text.find("cannot follow") == std::string::npos ||
        text.find(" (locally: ") != std::string::npos) {
      throw;
    }
    throw std::runtime_error(text + " (locally: " + why + ")");
  }
}

// The surface of a face around a point, wide enough to cross a region of that size: planes, cylinders,
// cones on the side of their apex the face is on, spheres and tori. Nothing for other surfaces.
std::optional<TopoDS_Face> extendedSurface(const TopoDS_Face& face, const gp_Pnt& near, double size) {
  const BRepAdaptor_Surface surface(face);
  double u = 0.0;
  double v = 0.0;
  switch (surface.GetType()) {
    case GeomAbs_Plane:
      ElSLib::Parameters(surface.Plane(), near, u, v);
      return BRepBuilderAPI_MakeFace(surface.Plane(), u - size, u + size, v - size, v + size).Face();
    case GeomAbs_Cylinder:
      ElSLib::Parameters(surface.Cylinder(), near, u, v);
      return BRepBuilderAPI_MakeFace(surface.Cylinder(), 0.0, 2.0 * std::numbers::pi, v - size, v + size).Face();
    case GeomAbs_Cone: {
      // Past its apex a cone turns into another nappe, which no neighbour prolongs into.
      const gp_Cone cone = surface.Cone();
      const double apex = -cone.RefRadius() / std::sin(cone.SemiAngle());
      double u0 = 0.0;
      double u1 = 0.0;
      double v0 = 0.0;
      double v1 = 0.0;
      BRepTools::UVBounds(face, u0, u1, v0, v1);
      const double margin = 1e-3 * std::max(v1 - v0, sameLength);
      double from = v0 - size;
      double to = v1 + size;
      if (apex <= v0) {
        from = std::max(from, apex + margin);
      } else {
        to = std::min(to, apex - margin);
      }
      return BRepBuilderAPI_MakeFace(cone, 0.0, 2.0 * std::numbers::pi, from, to).Face();
    }
    case GeomAbs_Sphere:
      return BRepBuilderAPI_MakeFace(surface.Sphere()).Face();
    case GeomAbs_Torus:
      return BRepBuilderAPI_MakeFace(surface.Torus()).Face();
    default:
      return std::nullopt;
  }
}

// A point inside a face, its centre when that lies in it.
std::optional<gp_Pnt> pointIn(const TopoDS_Face& face) {
  GProp_GProps props;
  surfaceProperties(face, props);
  if (BRepClass_FaceClassifier(face, props.CentreOfMass(), 1e-7).State() == TopAbs_IN) {
    return props.CentreOfMass();
  }
  double u0 = 0.0;
  double u1 = 0.0;
  double v0 = 0.0;
  double v1 = 0.0;
  BRepTools::UVBounds(face, u0, u1, v0, v1);
  const BRepAdaptor_Surface surface(face);
  constexpr int steps = 12;
  for (int i = 1; i < steps; ++i) {
    for (int j = 1; j < steps; ++j) {
      const gp_Pnt2d uv(u0 + (u1 - u0) * i / steps, v0 + (v1 - v0) * j / steps);
      if (BRepClass_FaceClassifier(face, uv, 1e-7).State() == TopAbs_IN) {
        return surface.Value(uv.X(), uv.Y());
      }
    }
  }
  return std::nullopt;
}

// The column a face sweeps through a wedge between its plane and another, when its neighbours are not
// all planes or the face is not convex: the wedge split by the neighbours' surfaces, each prolonged
// across it, keeps the cells that stand on the profile. The traces of those surfaces in the face's
// plane hold the profile's boundary, so a cell stands wholly on it or wholly off it, and the cells
// of a concave corner join across the prolonged surfaces.
TopoDS_Shape cellColumn(const TopoDS_Shape& wedge, const TopoDS_Face& profile, const PlaneOf& base,
                        const std::vector<std::pair<TopoDS_Shape, TopoDS_Edge>>& neighbours, double size, const Handle(Deadline)& deadline,
                        const std::string& name) {
  const std::string cannot = "the face " + name + " cannot be turned as a column";
  TopTools_ListOfShape tools;
  std::vector<Handle(Geom_Surface)> seen;
  for (const auto& [neighbour, edge] : neighbours) {
    const Handle(Geom_Surface) own = BRep_Tool::Surface(TopoDS::Face(neighbour));
    if (std::any_of(seen.begin(), seen.end(), [&](const Handle(Geom_Surface)& known) { return known == own; })) {
      continue;
    }
    seen.push_back(own);
    const BRepAdaptor_Curve curve(edge);
    const auto wall = extendedSurface(TopoDS::Face(neighbour), curve.Value((curve.FirstParameter() + curve.LastParameter()) / 2.0), 4.0 * size);
    if (!wall) {
      throw std::runtime_error(cannot);
    }
    tools.Append(*wall);
  }
  TopTools_ListOfShape arguments;
  arguments.Append(wedge);
  BRepAlgoAPI_Splitter splitter;
  splitter.SetArguments(arguments);
  splitter.SetTools(tools);
  splitter.Build(deadline->Start());
  if (deadline->expired()) {
    outOfTime("turning the face");
  }
  if (!splitter.IsDone() || splitter.HasErrors()) {
    throw std::runtime_error(cannot);
  }
  const gp_Pln floor(base.point, base.normal);
  TopTools_ListOfShape cells;
  for (TopExp_Explorer cell(splitter.Shape(), TopAbs_SOLID); cell.More(); cell.Next()) {
    bool stands = false;
    for (TopExp_Explorer side(cell.Current(), TopAbs_FACE); side.More() && !stands; side.Next()) {
      const auto own = planeOf(side.Current());
      if (!own || !own->normal.IsParallel(base.normal, sameAngle) || floor.Distance(own->point) > sameLength) {
        continue;
      }
      const auto at = pointIn(TopoDS::Face(side.Current()));
      stands = at && BRepClass_FaceClassifier(profile, *at, 1e-7).State() == TopAbs_IN;
    }
    if (stands) {
      cells.Append(cell.Current());
    }
  }
  if (cells.IsEmpty()) {
    throw std::runtime_error(cannot);
  }
  if (cells.Extent() == 1) {
    return cells.First();
  }
  TopTools_ListOfShape first;
  first.Append(cells.First());
  cells.RemoveFirst();
  BRepAlgoAPI_Fuse joined;
  joined.SetArguments(first);
  joined.SetTools(cells);
  joined.Build(deadline->Start());
  if (!joined.IsDone() || joined.HasErrors()) {
    throw std::runtime_error(cannot);
  }
  return joined.Shape();
}

// A planar face turned into another plane as the two columns it sweeps, each ended by that plane: where
// the plane passes above the face the column up to it is added, where it passes below the column down to
// it is taken away. A face that `sweepsPrism` sweeps the prism of itself; a convex face of one wire bounded
// by planes, the intersection of their half-spaces, whatever their slope; any other, the `cellColumn` of
// its neighbours' surfaces. The neighbours keep their surfaces and grow or narrow, and one the plane
// passes wholly is swallowed.
Combined prismTurned(const Combined& input, const TopoDS_Shape& face, const gp_Pln& target, const Handle(Deadline)& deadline) {
  traced("sync.route.turn");
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(input.shape, TopAbs_FACE, faces);
  TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
  TopExp::MapShapesAndAncestors(input.shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
  const auto nameOf = [&](const TopoDS_Shape& one) { return input.names[static_cast<std::size_t>(faces.FindIndex(one)) - 1]; };
  const std::string name = nameOf(face);
  const auto plane = planeOf(face);
  const gp_Dir normal = target.Axis().Direction();
  if (!plane || gp_Vec(plane->normal).Dot(gp_Vec(normal)) < 0.02) {
    throw std::runtime_error("the face " + name + " cannot be turned as a prism");
  }
  const double slope = gp_Vec(plane->normal).Dot(gp_Vec(normal));
  const auto neighbours = edgeNeighbours(face, edgeFaces);
  const bool square = sweepsPrism(face, edgeFaces);
  // Each neighbour's plane facing away from the face, when the face is convex, of one wire and bounded by
  // planes only: the column is then the intersection of their half-spaces. Otherwise it is read on the
  // cells the neighbours' surfaces split the wedge into.
  std::vector<gp_Pln> walls;
  bool convex = !square;
  if (!square) {
    const TopoDS_Face forward = TopoDS::Face(face.Oriented(TopAbs_FORWARD));
    int wires = 0;
    for (TopExp_Explorer wire(face, TopAbs_WIRE); wire.More(); wire.Next()) {
      ++wires;
    }
    convex = wires == 1;
    for (const auto& [neighbour, edge] : neighbours) {
      const auto wall = convex ? planeOf(neighbour) : std::nullopt;
      if (!wall) {
        convex = false;
        break;
      }
      const BRepAdaptor_Curve curve(edge);
      const gp_Pnt middle = curve.Value((curve.FirstParameter() + curve.LastParameter()) / 2.0);
      const gp_Vec across = gp_Vec(wall->normal).Crossed(gp_Vec(plane->normal)).Crossed(gp_Vec(plane->normal));
      if (across.Magnitude() < 1e-9) {
        convex = false;
        break;
      }
      const gp_Pnt one = middle.Translated(across.Normalized() * 1e-3);
      const gp_Pnt inside = BRepClass_FaceClassifier(forward, one, 1e-7).State() == TopAbs_IN ? one : middle.Translated(across.Normalized() * -1e-3);
      const double depth = gp_Vec(wall->point, inside).Dot(gp_Vec(wall->normal));
      if (BRepClass_FaceClassifier(forward, inside, 1e-7).State() != TopAbs_IN || std::abs(depth) < 1e-7) {
        convex = false;
        break;
      }
      const gp_Pln away(wall->point, depth < 0.0 ? wall->normal : wall->normal.Reversed());
      for (TopExp_Explorer vertex(face, TopAbs_VERTEX); vertex.More() && convex; vertex.Next()) {
        convex = gp_Vec(away.Location(), BRep_Tool::Pnt(TopoDS::Vertex(vertex.Current()))).Dot(gp_Vec(away.Axis().Direction())) < 1e3 * sameLength;
      }
      if (!convex) {
        break;
      }
      walls.push_back(away);
    }
  }
  // Along the old normal, the new plane's height over a point of the face: linear, so its extremes are on the boundary.
  const auto height = [&](const gp_Pnt& p) { return gp_Vec(p, target.Location()).Dot(gp_Vec(normal)) / slope; };
  double low = 0.0;
  double high = 0.0;
  for (TopExp_Explorer edge(face, TopAbs_EDGE); edge.More(); edge.Next()) {
    if (BRep_Tool::Degenerated(TopoDS::Edge(edge.Current()))) {
      continue;
    }
    const BRepAdaptor_Curve curve(TopoDS::Edge(edge.Current()));
    constexpr int samples = 16;
    for (int k = 0; k <= samples; ++k) {
      const double h = height(curve.Value(curve.FirstParameter() + (curve.LastParameter() - curve.FirstParameter()) * k / samples));
      low = std::min(low, h);
      high = std::max(high, h);
    }
  }
  Bnd_Box bounds;
  BRepBndLib::Add(face, bounds);
  const double reach = 2.0 * std::max(high, -low) + 1.0;
  const double size = std::sqrt(bounds.SquareExtent()) + 2.0 * reach;
  GProp_GProps props;
  surfaceProperties(face, props);
  const gp_Pnt centre = props.CentreOfMass();
  const gp_Pnt foot = centre.Translated(gp_Vec(plane->normal) * height(centre));
  // The side of a plane towards a direction, as a box around the face.
  const auto side = [&](const gp_Pnt& origin, const gp_Vec& towards) {
    const gp_Dir along(towards);
    const gp_Pnt base = foot.Translated(gp_Vec(along) * -gp_Vec(origin, foot).Dot(gp_Vec(along)));
    const gp_Ax3 box(base, along);
    const gp_Pnt corner = base.Translated(-size * gp_Vec(box.XDirection()) - size * gp_Vec(box.YDirection()));
    return BRepPrimAPI_MakeBox(gp_Ax2(corner, along, box.XDirection()), 2.0 * size, 2.0 * size, 2.0 * size).Shape();
  };
  const auto common = [&](const TopoDS_Shape& one, const TopoDS_Shape& other) {
    BRepAlgoAPI_Common op(one, other, deadline->Start());
    if (!op.IsDone() || op.HasErrors()) {
      throw std::runtime_error("the face " + name + " could not be swept");
    }
    return op.Shape();
  };
  // Below the new plane where the column is added, above it where it is taken away.
  const auto wedge = [&](double sense) {
    const gp_Vec towards = gp_Vec(plane->normal) * sense;
    if (convex) {
      TopoDS_Shape column = common(side(plane->point, towards), side(target.Location(), gp_Vec(normal) * -sense));
      for (const gp_Pln& wall : walls) {
        column = common(column, side(wall.Location(), -gp_Vec(wall.Axis().Direction())));
      }
      return column;
    }
    if (!square) {
      return cellColumn(common(side(plane->point, towards), side(target.Location(), gp_Vec(normal) * -sense)),
                        sweptProfile(face, edgeFaces, plane->point, towards, name), *plane, neighbours, size, deadline, name);
    }
    BRepPrimAPI_MakePrism prism(sweptProfile(face, edgeFaces, plane->point, towards, name), towards * reach);
    prism.Build();
    if (!prism.IsDone()) {
      throw std::runtime_error("the face " + name + " could not be swept");
    }
    return common(prism.Shape(), side(target.Location(), gp_Vec(normal) * -sense));
  };
  // What a prism brings is named by the surface it lies in: the new plane, or that of a neighbour it prolongs.
  const auto named = [&](BRepAlgoAPI_BooleanOperation& op, const Combined& from) {
    if (deadline->expired()) {
      outOfTime("turning the face");
    }
    if (!op.IsDone() || op.HasErrors() || op.Shape().IsNull()) {
      throw std::runtime_error("the face " + name + " could not be turned: the boolean failed");
    }
    FaceNaming naming;
    inheritNames(op, from.shape, from.names, naming);
    std::map<std::string, std::vector<TopoDS_Shape>> brought;
    for (TopExp_Explorer piece(op.Shape(), TopAbs_FACE); piece.More(); piece.Next()) {
      if (naming.names.IsBound(piece.Current())) {
        continue;
      }
      const TopoDS_Face one = TopoDS::Face(piece.Current());
      const auto own = planeOf(one);
      std::string as = "turn:side";
      if (own && own->normal.IsParallel(normal, sameAngle) && target.Distance(own->point) < sameLength) {
        as = name;
      } else {
        for (const auto& [neighbour, edge] : neighbours) {
          if (BRepAdaptor_Surface(TopoDS::Face(neighbour)).GetType() == BRepAdaptor_Surface(one).GetType() &&
              liesWhere(TopoDS::Face(neighbour), one, 0.0)) {
            as = nameOf(neighbour);
            break;
          }
        }
      }
      brought[as].push_back(one);
    }
    for (const auto& [as, pieces] : brought) {
      naming.bind(pieces, as);
    }
    return Combined{op.Shape(), naming.inOrder(op.Shape(), "turn:")};
  };
  const TopoDS_Shape up = high > sameLength ? wedge(1.0) : TopoDS_Shape();
  const TopoDS_Shape down = low < -sameLength ? wedge(-1.0) : TopoDS_Shape();
  const auto turnedBy = [&](double fuzzy) {
    Combined result = input;
    const auto booleaned = [&](BRepAlgoAPI_BooleanOperation& op, const TopoDS_Shape& prism) {
      TopTools_ListOfShape arguments;
      arguments.Append(result.shape);
      TopTools_ListOfShape tools;
      tools.Append(prism);
      op.SetArguments(arguments);
      op.SetTools(tools);
      op.SetFuzzyValue(fuzzy);
      op.Build(deadline->Start());
      result = named(op, result);
    };
    if (!up.IsNull()) {
      BRepAlgoAPI_Fuse op;
      booleaned(op, up);
    }
    if (!down.IsNull()) {
      BRepAlgoAPI_Cut op;
      booleaned(op, down);
    }
    // Left unmerged when the merge throws, the neighbours stay in pieces in their surfaces.
    const Combined unmerged = result;
    try {
      result = mergedSameDomain(unmerged, name);
    } catch (const Standard_Failure&) {
      result = unmerged;
    }
    return result;
  };
  const auto sound = [](const Combined& made) { return solidsOf(made.shape).size() == 1 && soundShape(made.shape, false, "checking the face turned"); };
  Combined result = turnedBy(0.0);
  // Imported edges stray from their faces by their tolerance, and exact booleans then leave gaps.
  double tolerance = 0.0;
  for (TopExp_Explorer edge(face, TopAbs_EDGE); edge.More(); edge.Next()) {
    tolerance = std::min(std::max(tolerance, BRep_Tool::Tolerance(TopoDS::Edge(edge.Current()))), 1e-2);
  }
  if (!sound(result) && tolerance > 10.0 * Precision::Confusion()) {
    result = turnedBy(2.0 * tolerance);
  }
  if (!sound(result)) {
    throw std::runtime_error("the face " + name + " could not be turned: the result is not one valid solid");
  }
  // The column added is all material after, the column taken away all air, and the body changed by
  // what each held of air or material before: measured by booleans on the columns, which bodies of
  // splines answer as fast as others; the volume of the whole body is integrated off the thread.
  const std::string wrong = "the face " + name + " could not be turned: the body changed otherwise than the face swept";
  const auto within = [&](const TopoDS_Shape& body, const TopoDS_Shape& column) {
    if (column.IsNull()) {
      return 0.0;
    }
    const auto inside = checkBoolean<BRepAlgoAPI_Common>(body, column, deadline, "checking the face turned");
    if (!inside) {
      throw std::runtime_error(wrong);
    }
    return volumeOf(*inside);
  };
  const double upVolume = up.IsNull() ? 0.0 : volumeOf(up);
  const double downVolume = down.IsNull() ? 0.0 : volumeOf(down);
  const double tight = 1e-5 * (upVolume + downVolume) + 1e-9;
  if (std::abs(within(result.shape, up) - upVolume) > tight || within(result.shape, down) > tight) {
    throw std::runtime_error(wrong);
  }
  const double expected = upVolume - within(input.shape, up) - within(input.shape, down);
  const TopoDS_Shape own = copied(input.shape, false);
  const auto [before, change] = offThread("checking the face turned", [own, after = result.shape] {
    const double was = volumeOf(own);
    return std::pair{was, volumeOf(after) - was};
  });
  if (std::abs(change - expected) > 1e-6 * before + tight) {
    throw std::runtime_error(wrong);
  }
  return result;
}

// A planar face laid in another plane: moved along its normal when the two are
// parallel, tilted about the line where they meet otherwise.
Combined planarFaceLaid(const Combined& input, const TopoDS_Shape& face, const gp_Pnt& point, gp_Dir normal, bool eitherSense) {
  traced("sync.route.laid");
  requireSolid(input.shape, "edited face by face");
  // Started before the turns are tried, so that a deletion after them gets what is left of the edit's time.
  const Handle(Deadline) deadline = clockOfEdit();
  const auto current = planeOf(face);
  if (!current) {
    throw std::runtime_error("only a planar face can be laid in another plane");
  }
  // A plane given for itself faces whichever way keeps the face nearest to how it faced.
  if (eitherSense && normal.Dot(current->normal) < 0.0) {
    normal.Reverse();
  }
  const gp_Vec axis = gp_Vec(current->normal).Crossed(gp_Vec(normal));
  if (axis.Magnitude() < 1e-9 && normal.Dot(current->normal) > 0.0) {
    const double distance = gp_Vec(current->point, point).Dot(gp_Vec(current->normal));
    if (std::abs(distance) < 1e-9) {
      throw std::runtime_error("the face already lies in that plane: nothing would change");
    }
    return offsetFaces(input, {{face, distance}});
  }
  const double angle = gp_Vec(current->normal).Angle(gp_Vec(normal)) * 180.0 / std::numbers::pi;
  if (angle > 89.0 || axis.Magnitude() < 1e-9) {
    throw std::runtime_error("the face would turn by a right angle or more: its neighbours cannot follow");
  }
  // A point common to both planes: the line of the tilt goes through it.
  const gp_Dir along(axis);
  const gp_Vec across = gp_Vec(along).Crossed(gp_Vec(current->normal));
  const double slope = across.Dot(gp_Vec(normal));
  const gp_Pnt hinge = current->point.Translated(across * (gp_Vec(current->point, point).Dot(gp_Vec(normal)) / slope));
  TopTools_IndexedMapOfShape before;
  TopExp::MapShapes(input.shape, TopAbs_FACE, before);
  const std::string name = input.names[static_cast<std::size_t>(before.FindIndex(face)) - 1];
  TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
  TopExp::MapShapesAndAncestors(input.shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
  if (const auto smooth = tangentNeighbours(face, edgeFaces); !smooth.empty()) {
    throw std::runtime_error("the face " + name + " runs smoothly into " + input.names[static_cast<std::size_t>(before.FindIndex(smooth.front())) - 1] +
                             ", which cannot follow it into another plane");
  }
  const gp_Dir pull(gp_Vec(along).Crossed(gp_Vec(current->normal)));
  const gp_Pln stationary(hinge, pull);
  std::string failure = "the face cannot be turned into that plane: its neighbours cannot follow";
  // The draft reads the curve in space of the edges of the faces round the face and faults on an
  // edge that has none (degenerated at an apex or a pole, or drawn on its faces only): the columns
  // below need no such curve.
  const bool draftable = [&] {
    TopTools_IndexedDataMapOfShapeListOfShape vertexFaces;
    TopExp::MapShapesAndAncestors(input.shape, TopAbs_VERTEX, TopAbs_FACE, vertexFaces);
    for (TopExp_Explorer vertex(face, TopAbs_VERTEX); vertex.More(); vertex.Next()) {
      for (const TopoDS_Shape& touching : vertexFaces.FindFromKey(vertex.Current())) {
        for (TopExp_Explorer edge(touching, TopAbs_EDGE); edge.More(); edge.Next()) {
          double first = 0.0;
          double last = 0.0;
          if (BRep_Tool::Curve(TopoDS::Edge(edge.Current()), first, last).IsNull()) {
            return false;
          }
        }
      }
    }
    return true;
  }();
  for (const double signedAngle : draftable ? std::vector<double>{angle, -angle} : std::vector<double>{}) {
    try {
      // Off the thread of the edit: the draft polls nothing, and on some faces it ran for minutes.
      Combined tilted = offThread("turning the face", [own = ownCopy(input.shape, {face}), names = input.names, pull, signedAngle, stationary] {
        return draftedFaces(Combined{own.shape, names}, own.faces, pull, signedAngle, stationary);
      });
      const auto image = facesNamed(tilted, {name});
      const auto now = planeOf(image.front());
      if (now && now->normal.Dot(normal) > 1.0 - 1e-9) {
        requireInPlace(input, tilted, {name});
        return tilted;
      }
    } catch (const TooLong&) {
      throw;
    } catch (const std::runtime_error& error) {
      failure = std::string("the face cannot be turned into that plane: ") + error.what();
    }
  }
  // The draft keeps the topology and fails where the tilt must change it or on the tolerances of
  // imported edges; booleans with the columns the face sweeps do neither.
  {
    try {
      Combined turned = offThread("turning the face", [own = ownCopy(input.shape, {face}), names = input.names, target = gp_Pln(point, normal), deadline] {
        try {
          // The copy gives its faces forward: the outward normal reads the orientation the body holds.
          TopTools_IndexedMapOfShape copied;
          TopExp::MapShapes(own.shape, TopAbs_FACE, copied);
          return prismTurned(Combined{own.shape, names}, copied(copied.FindIndex(own.faces.front())), target, deadline);
        } catch (const Standard_Failure&) {
          throw std::runtime_error("its neighbours cannot follow");
        }
      });
      const auto image = facesNamed(turned, {name});
      const auto now = image.size() == 1 ? planeOf(image.front()) : std::nullopt;
      if (now && now->normal.Dot(normal) > 1.0 - 1e-9) {
        requireInPlace(input, turned, {name});
        return turned;
      }
    } catch (const TooLong&) {
      throw;
    } catch (const std::runtime_error& error) {
      failure = std::string("the face cannot be turned into that plane: ") + error.what();
    } catch (const Standard_Failure&) {
      failure = "the face cannot be turned into that plane: its neighbours cannot follow";
    }
  }
  // A neighbour left wholly beyond the new plane, on the side of the body, is swallowed by the
  // turn: it is deleted first, the faces around it grown to close the body, and the face turned
  // on what is left.
  const gp_Pln target(point, normal);
  std::vector<TopoDS_Shape> swallowed;
  for (const auto& [neighbour, edge] : edgeNeighbours(face, edgeFaces)) {
    const auto [lowNew, highNew] = extentAlong(neighbour, target.Location(), gp_Vec(normal));
    const auto [lowOld, highOld] = extentAlong(neighbour, current->point, gp_Vec(current->normal));
    if (lowNew > -sameLength && highOld < sameLength) {
      swallowed.push_back(neighbour);
    }
  }
  if (!swallowed.empty()) {
    Combined healed;
    try {
      healed = healedWithout(input, swallowed, deadline);
    } catch (const TooLong&) {
      throw;
    } catch (const kernel::GeometryFault&) {
      throw;
    } catch (const std::exception&) {
      throw std::runtime_error(failure);
    }
    const auto again = std::find(healed.names.begin(), healed.names.end(), name);
    if (again != healed.names.end()) {
      TopTools_IndexedMapOfShape left;
      TopExp::MapShapes(healed.shape, TopAbs_FACE, left);
      Combined result = planarFaceLaid(healed, left(static_cast<int>(again - healed.names.begin()) + 1), point, normal, false);
      std::set<std::string> edited{name};
      for (const TopoDS_Shape& gone : swallowed) {
        edited.insert(input.names[static_cast<std::size_t>(before.FindIndex(gone)) - 1]);
      }
      requireInPlace(input, result, edited);
      return result;
    }
  }
  throw std::runtime_error(failure);
}

// Laid in a parallel plane, the face is moved along its normal, and checked as every such move.
Combined planarFaceTo(const Combined& input, const TopoDS_Shape& face, const gp_Pnt& point, const gp_Dir& normal, bool eitherSense) {
  std::optional<double> along;
  if (const auto current = planeOf(face); current && current->normal.IsParallel(normal, sameAngle)) {
    const double distance = gp_Vec(current->point, point).Dot(gp_Vec(current->normal));
    if (std::abs(distance) > 1e-9 && (eitherSense || current->normal.Dot(normal) > 0.0)) {
      along = distance;
      if (auto riding = ridingMoved(input, face, distance)) {
        requireSoundMove(input, {{face, distance}}, *riding);
        return std::move(*riding);
      }
      if (auto rebuilt = fullRoundMoved(input, face, distance, nullptr)) {
        return std::move(*rebuilt);
      }
      if (auto rolling = rollingMoved(input, face, distance)) {
        return std::move(*rolling);
      }
    }
  }
  Combined result = withBlendsAside(input, {face}, [&](const Combined& working, const std::vector<TopoDS_Shape>& moved) {
    return planarFaceLaid(working, moved.front(), point, normal, eitherSense);
  });
  if (along) {
    requireSoundMove(input, {{face, *along}}, result);
  }
  return result;
}

constexpr const char* capMark = "plug:cap:";
constexpr const char* extensionMark = "plug:extension";

gp_Trsf transformOf(const Motion& motion) {
  gp_Trsf rotation;
  if (motion.axis && std::abs(motion.angle) > 1e-12) {
    rotation.SetRotation(gp_Ax1(toPnt(motion.axis->point), toDir(motion.axis->direction)), motion.angle * std::numbers::pi / 180.0);
  }
  gp_Trsf translation;
  translation.SetTranslation(toVec(motion.translation));
  gp_Trsf reflection;
  if (motion.mirror) {
    reflection.SetMirror(gp_Ax2(toPnt(motion.mirror->origin), toDir(motion.mirror->normal)));
  }
  return translation * rotation * reflection;
}

}  // namespace

double setEditTimeLimit(double seconds) { return editTimeLimit.exchange(seconds); }

long setEditMemoryLimit(long megabytes) { return editMemoryLimit.exchange(megabytes); }

double detail::editTimeLimitNow() { return editTimeLimit.load(); }

std::optional<detail::UnifiedBody> detail::unifiedForBlend(const TopoDS_Shape& shape, const std::vector<std::string>& faceNames,
                                                           std::span<const std::uint32_t> edgeIds) {
  traced("blend.merge");
  const std::vector<std::uint32_t> wanted(edgeIds.begin(), edgeIds.end());
  try {
    return offThread("merging the faces split around the blend", [own = copied(shape, false), faceNames, wanted]() -> std::optional<UnifiedBody> {
      TopTools_IndexedMapOfShape faces;
      TopExp::MapShapes(own, TopAbs_FACE, faces);
      TopTools_IndexedMapOfShape edges;
      TopExp::MapShapes(own, TopAbs_EDGE, edges);
      TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
      TopExp::MapShapesAndUniqueAncestors(own, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
      // Only the faces beside the edges and two rings of neighbours may merge, those the blend runs on
      // and those its ends cut, split as well: a merge elsewhere would rename faces that later
      // features hold for no gain to the blend.
      TopTools_MapOfShape free;
      for (const std::uint32_t id : wanted) {
        if (id < 1 || id > static_cast<std::uint32_t>(edges.Extent())) {
          return std::nullopt;
        }
        for (const TopoDS_Shape& face : edgeFaces.FindFromKey(edges(static_cast<int>(id)))) {
          free.Add(face);
        }
      }
      for (int ring = 0; ring < 2; ++ring) {
        TopTools_MapOfShape grown = free;
        for (TopTools_MapOfShape::Iterator face(free); face.More(); face.Next()) {
          for (TopExp_Explorer it(face.Key(), TopAbs_EDGE); it.More(); it.Next()) {
            for (const TopoDS_Shape& next : edgeFaces.FindFromKey(it.Current())) {
              grown.Add(next);
            }
          }
        }
        free = grown;
      }
      // The unifier keeps edges and vertices, not faces: a face stays whole when its edges and their
      // vertices are kept.
      TopTools_MapOfShape keep;
      for (int k = 1; k <= faces.Extent(); ++k) {
        if (!free.Contains(faces(k))) {
          for (TopExp_Explorer it(faces(k), TopAbs_EDGE); it.More(); it.Next()) {
            keep.Add(it.Current());
          }
          for (TopExp_Explorer it(faces(k), TopAbs_VERTEX); it.More(); it.Next()) {
            keep.Add(it.Current());
          }
        }
      }
      ShapeUpgrade_UnifySameDomain unifier(own, true, true, false);
      unifier.KeepShapes(keep);
      unifier.Build();
      const Handle(BRepTools_History) history = unifier.History();
      UnifiedBody body{unifier.Shape(), {}, {}};
      TopTools_IndexedMapOfShape now;
      TopExp::MapShapes(body.shape, TopAbs_FACE, now);
      if (history.IsNull() || now.Extent() == faces.Extent()) {
        return std::nullopt;
      }
      const auto image = [&](const TopoDS_Shape& old) {
        if (history->IsRemoved(old)) {
          return TopoDS_Shape();
        }
        const TopTools_ListOfShape& modified = history->Modified(old);
        return modified.IsEmpty() ? old : modified.First();
      };
      // A merged face answers to none of the names of its pieces, each of which meant a part of it: a
      // feature holding one of them is refused rather than moved onto the whole face.
      std::vector<std::vector<std::string>> gathered(static_cast<std::size_t>(now.Extent()));
      for (int k = 1; k <= faces.Extent(); ++k) {
        const int j = now.FindIndex(image(faces(k)));
        if (j > 0) {
          gathered[static_cast<std::size_t>(j) - 1].push_back(faceNames[static_cast<std::size_t>(k) - 1]);
        }
      }
      for (auto& names : gathered) {
        if (names.empty()) {
          return std::nullopt;
        }
        std::sort(names.begin(), names.end());
        std::string name = names.front();
        for (std::size_t k = 1; k < names.size(); ++k) {
          name += "+" + names[k];
        }
        body.faceNames.push_back(name);
      }
      TopTools_IndexedMapOfShape nowEdges;
      TopExp::MapShapes(body.shape, TopAbs_EDGE, nowEdges);
      for (int k = 1; k <= edges.Extent(); ++k) {
        const TopoDS_Shape after = image(edges(k));
        body.edgeIds.push_back(after.IsNull() ? 0U : static_cast<std::uint32_t>(nowEdges.FindIndex(after)));
      }
      if (std::any_of(wanted.begin(), wanted.end(), [&](std::uint32_t id) { return body.edgeIds[id - 1] == 0; })) {
        return std::nullopt;
      }
      return body;
    });
  } catch (const TooLong&) {
    throw;
  } catch (const kernel::GeometryFault&) {
    throw;
  } catch (const std::exception&) {
    // A merge the library refuses leaves the refusal of the earlier tries, which says more.
    return std::nullopt;
  } catch (const Standard_Failure&) {
    return std::nullopt;
  }
}

std::vector<std::uint32_t> Solid::tangentFaces(std::uint32_t faceId) const {
  return guarded("tangentFaces", [&] {
    TopTools_IndexedMapOfShape faces;
    TopExp::MapShapes(impl_->shape, TopAbs_FACE, faces);
    TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
    TopExp::MapShapesAndAncestors(impl_->shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
    TopTools_IndexedMapOfShape reached;
    reached.Add(faceById(impl_->shape, faceId));
    for (int rank = 1; rank <= reached.Extent(); ++rank) {
      for (const TopoDS_Shape& next : tangentNeighbours(reached(rank), edgeFaces)) {
        reached.Add(next);
      }
    }
    std::vector<std::uint32_t> ids;
    for (int rank = 1; rank <= reached.Extent(); ++rank) {
      ids.push_back(static_cast<std::uint32_t>(faces.FindIndex(reached(rank))));
    }
    std::sort(ids.begin(), ids.end());
    return ids;
  });
}

namespace {

// The faces that the faces deleted cut off from the rest of their shell: the top of a boss whose
// side is deleted, the floor of a blind hole. The faces around cannot close the body while they
// stay; the largest piece of each shell is the body, the others go with the faces deleted.
std::vector<TopoDS_Shape> cutOff(const TopoDS_Shape& shape, const TopTools_MapOfShape& deleted) {
  std::vector<TopoDS_Shape> found;
  for (TopExp_Explorer shell(shape, TopAbs_SHELL); shell.More(); shell.Next()) {
    TopTools_IndexedMapOfShape faces;
    TopExp::MapShapes(shell.Current(), TopAbs_FACE, faces);
    TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
    TopExp::MapShapesAndAncestors(shell.Current(), TopAbs_EDGE, TopAbs_FACE, edgeFaces);
    std::vector<std::size_t> pieceOf(static_cast<std::size_t>(faces.Extent()) + 1, 0);
    std::vector<std::pair<double, std::vector<TopoDS_Shape>>> pieces;
    bool touched = false;
    for (int first = 1; first <= faces.Extent(); ++first) {
      touched = touched || deleted.Contains(faces(first));
      if (pieceOf[static_cast<std::size_t>(first)] != 0 || deleted.Contains(faces(first))) {
        continue;
      }
      pieces.emplace_back();
      pieceOf[static_cast<std::size_t>(first)] = pieces.size();
      std::vector<int> pending{first};
      while (!pending.empty()) {
        const TopoDS_Shape& face = faces(pending.back());
        pending.pop_back();
        pieces.back().first += areaOf(face);
        pieces.back().second.push_back(face);
        for (TopExp_Explorer edge(face, TopAbs_EDGE); edge.More(); edge.Next()) {
          for (const TopoDS_Shape& next : edgeFaces.FindFromKey(edge.Current())) {
            const auto index = static_cast<std::size_t>(faces.FindIndex(next));
            if (pieceOf[index] == 0 && !deleted.Contains(next)) {
              pieceOf[index] = pieces.size();
              pending.push_back(static_cast<int>(index));
            }
          }
        }
      }
    }
    if (!touched || pieces.size() < 2) {
      continue;
    }
    const auto body = std::max_element(pieces.begin(), pieces.end(), [](const auto& a, const auto& b) { return a.first < b.first; });
    for (auto piece = pieces.begin(); piece != pieces.end(); ++piece) {
      if (piece != body) {
        found.insert(found.end(), piece->second.begin(), piece->second.end());
      }
    }
  }
  return found;
}

// The faces given with the rest of the feature they belong to, as far as it can be told from the
// faces: the blend each one continues tangentially, the blends that ran into it, and the faces
// left cut off from the body.
std::vector<TopoDS_Shape> wholeFeature(const Combined& input, const std::vector<TopoDS_Shape>& faces) {
  TopTools_MapOfShape taken;
  std::vector<TopoDS_Shape> whole;
  const auto add = [&](const TopoDS_Shape& face) {
    if (taken.Add(face)) {
      whole.push_back(face);
    }
  };
  std::for_each(faces.begin(), faces.end(), add);
  for (const Blend& blend : blendsAmong(input, faces, false)) {
    add(blend.face);
  }
  // A blend that ran into a face deleted has nothing left to run into.
  for (std::size_t before = 0; before != whole.size();) {
    before = whole.size();
    for (const Blend& blend : blendsAround(input, whole)) {
      add(blend.face);
    }
    for (const TopoDS_Shape& face : cutOff(input.shape, taken)) {
      add(face);
    }
  }
  return whole;
}

// A time limit spent is not a refusal: the faces are not tried again.
std::optional<Combined> healedIfCan(const Combined& input, const std::vector<TopoDS_Shape>& faces, const Handle(Deadline)& deadline) {
  try {
    return healedWithout(input, faces, deadline);
  } catch (const TooLong&) {
    throw;
  } catch (const std::runtime_error&) {
    return std::nullopt;
  }
}

// Why the faces cannot be deleted, said of what the user sees around them. A planar face whose
// neighbours all stand square to it is a wall of the body that nothing else closes.
std::string undeletable(const TopoDS_Shape& shape, const std::vector<TopoDS_Shape>& faces) {
  TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
  TopExp::MapShapesAndAncestors(shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
  bool square = true;
  for (const TopoDS_Shape& face : faces) {
    const std::optional<PlaneOf> plane = planeOf(face);
    if (!plane.has_value()) {
      square = false;
      break;
    }
    const gp_Vec normal(plane->normal);
    for (const auto& [other, edge] : edgeNeighbours(face, edgeFaces)) {
      const gp_Vec there = outwardNormal(TopoDS::Face(other), edge);
      square = square && there.Magnitude() > 0.5 && std::abs(there.Normalized().Dot(normal)) < 0.05;
    }
  }
  const bool one = faces.size() == 1;
  if (square) {
    return std::string(one ? "the face cannot be deleted: the faces around it stand square to it" : "the faces cannot be deleted: the faces around them stand square to them") +
           ", and extended they never meet to close the part";
  }
  return one ? "the face cannot be deleted: extended, the faces around it do not meet to close the part"
             : "the faces cannot be deleted: extended, the faces around them do not meet to close the part";
}

// The cap as a face wide enough to cross the whole body, centred where `near` falls on it.
TopoDS_Face boundedCap(const gp_Pln& cap, const gp_Pnt& near, double size) {
  const gp_Vec normal(cap.Axis().Direction());
  const gp_Pnt at = near.Translated(normal * -gp_Vec(cap.Location(), near).Dot(normal));
  return BRepBuilderAPI_MakeFace(gp_Pln(at, cap.Axis().Direction()), -size, size, -size, size).Face();
}

bool inPlane(const TopoDS_Shape& face, const gp_Pln& plane) {
  const auto own = planeOf(face);
  return own && own->normal.IsParallel(plane.Axis().Direction(), sameAngle) && plane.Distance(own->point) < sameLength;
}

// Faces deleted where a cap trims their neighbours: the body split by the cap, the cells holding a
// piece of a face deleted are taken away when each of their faces is a piece of a face deleted, of a
// neighbour of one, or lies in the cap. A cell with any other face would take away what the deletion
// never touched, and is refused.
std::optional<Combined> trimmedDeleted(const Combined& input, const std::vector<TopoDS_Shape>& gone, const gp_Pln& cap,
                                       const Handle(Deadline)& deadline) {
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(input.shape, TopAbs_FACE, faces);
  TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
  TopExp::MapShapesAndAncestors(input.shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
  Bnd_Box bounds;
  BRepBndLib::Add(input.shape, bounds);
  const double reach = std::sqrt(bounds.SquareExtent());
  GProp_GProps props;
  surfaceProperties(gone.front(), props);
  TopTools_ListOfShape arguments;
  arguments.Append(input.shape);
  TopTools_ListOfShape tools;
  tools.Append(boundedCap(cap, props.CentreOfMass(), 4.0 * reach));
  BRepAlgoAPI_Splitter splitter;
  splitter.SetArguments(arguments);
  splitter.SetTools(tools);
  splitter.SetNonDestructive(true);
  splitter.SetRunParallel(false);
  splitter.Build(deadline->Start());
  if (deadline->expired()) {
    outOfTime("removing the faces");
  }
  if (!splitter.IsDone() || splitter.HasErrors()) {
    return std::nullopt;
  }
  const auto images = [&](const TopoDS_Shape& face, TopTools_MapOfShape& into) {
    if (splitter.IsDeleted(face)) {
      return;
    }
    const TopTools_ListOfShape& modified = splitter.Modified(face);
    if (modified.IsEmpty()) {
      into.Add(face);
    }
    for (TopTools_ListIteratorOfListOfShape it(modified); it.More(); it.Next()) {
      into.Add(it.Value());
    }
  };
  TopTools_MapOfShape deleted;
  TopTools_MapOfShape allowed;
  std::vector<std::string> names;
  for (const TopoDS_Shape& face : gone) {
    names.push_back(input.names[static_cast<std::size_t>(faces.FindIndex(face)) - 1]);
    images(face, deleted);
    images(face, allowed);
    for (const auto& [neighbour, edge] : edgeNeighbours(face, edgeFaces)) {
      images(neighbour, allowed);
    }
  }
  TopTools_ListOfShape cells;
  for (TopExp_Explorer cell(splitter.Shape(), TopAbs_SOLID); cell.More(); cell.Next()) {
    bool holds = false;
    bool bounded = true;
    for (TopExp_Explorer side(cell.Current(), TopAbs_FACE); side.More(); side.Next()) {
      const TopoDS_Shape& one = side.Current();
      holds = holds || deleted.Contains(one);
      bounded = bounded && (allowed.Contains(one) || inPlane(one, cap));
    }
    if (holds && !bounded) {
      return std::nullopt;
    }
    if (holds) {
      cells.Append(cell.Current());
    }
  }
  if (cells.IsEmpty()) {
    return std::nullopt;
  }
  BRepAlgoAPI_Cut op;
  op.SetArguments(arguments);
  op.SetTools(cells);
  op.SetNonDestructive(true);
  op.SetRunParallel(false);
  op.Build(deadline->Start());
  if (deadline->expired()) {
    outOfTime("removing the faces");
  }
  if (!op.IsDone() || op.HasErrors() || op.Shape().IsNull()) {
    return std::nullopt;
  }
  FaceNaming naming;
  inheritNames(op, input.shape, input.names, naming);
  Combined made{op.Shape(), naming.inOrder(op.Shape(), "deleteFace:")};
  try {
    made = mergedSameDomain(made, "");
  } catch (const Standard_Failure&) {
    made = Combined{op.Shape(), naming.inOrder(op.Shape(), "deleteFace:")};
  }
  for (const std::string& name : names) {
    if (std::find(made.names.begin(), made.names.end(), name) != made.names.end()) {
      return std::nullopt;
    }
  }
  if (solidsOf(made.shape).size() != 1 || !soundShape(made.shape, false, "checking the body without the faces")) {
    return std::nullopt;
  }
  // The body loses exactly the cells taken away.
  double taken = 0.0;
  for (TopTools_ListIteratorOfListOfShape it(cells); it.More(); it.Next()) {
    taken += volumeOf(it.Value());
  }
  const TopoDS_Shape own = copied(input.shape, false);
  const auto [was, change] = offThread("checking the body without the faces", [own, after = made.shape] {
    const double first = volumeOf(own);
    return std::pair{first, volumeOf(after) - first};
  });
  if (!(taken > 1e-9 * was) || std::abs(change + taken) > 1e-6 * was) {
    return std::nullopt;
  }
  return made;
}

// Whether a face lies in the surface of another, whichever way it faces.
bool inSurfaceOf(const TopoDS_Face& face, const TopoDS_Face& piece) {
  const BRepAdaptor_Surface own(face);
  const BRepAdaptor_Surface other(piece);
  if (own.GetType() != other.GetType()) {
    return false;
  }
  if (own.GetType() == GeomAbs_Plane) {
    return own.Plane().Axis().Direction().IsParallel(other.Plane().Axis().Direction(), sameAngle) &&
           own.Plane().Distance(other.Plane().Location()) < sameLength;
  }
  return liesWhere(face, piece, 0.0);
}

// The columns that the surfaces of a face and of its neighbours, prolonged across a box round the body,
// close on the face: the cells standing on it outside the body (first) and inside it (second). The
// traces of the neighbours on the face's surface hold its boundary, so a cell stands wholly on the face
// or off it. A column reaching the box never closes, and is left out. A cap is one more surface.
std::pair<std::optional<TopoDS_Shape>, std::optional<TopoDS_Shape>> columnsOn(
    const TopoDS_Shape& body, const TopoDS_Face& face, const std::vector<std::pair<TopoDS_Shape, TopoDS_Edge>>& neighbours,
    const Handle(Deadline)& deadline, const std::string& name, const std::optional<gp_Pln>& cap = std::nullopt) {
  const std::string cannot = "the face " + name + " cannot be turned as a column";
  Bnd_Box bounds;
  BRepBndLib::Add(body, bounds);
  const double reach = std::sqrt(bounds.SquareExtent());
  double x0 = 0.0;
  double y0 = 0.0;
  double z0 = 0.0;
  double x1 = 0.0;
  double y1 = 0.0;
  double z1 = 0.0;
  bounds.Get(x0, y0, z0, x1, y1, z1);
  const gp_Pnt low(x0 - reach, y0 - reach, z0 - reach);
  const gp_Pnt high(x1 + reach, y1 + reach, z1 + reach);
  const double size = 4.0 * reach;
  GProp_GProps props;
  surfaceProperties(face, props);
  TopTools_ListOfShape tools;
  std::vector<Handle(Geom_Surface)> seen{BRep_Tool::Surface(face)};
  const auto own = extendedSurface(face, props.CentreOfMass(), size);
  if (!own) {
    throw std::runtime_error(cannot);
  }
  tools.Append(*own);
  if (cap) {
    tools.Append(boundedCap(*cap, props.CentreOfMass(), size));
  }
  for (const auto& [neighbour, edge] : neighbours) {
    const Handle(Geom_Surface) surface = BRep_Tool::Surface(TopoDS::Face(neighbour));
    if (std::any_of(seen.begin(), seen.end(), [&](const Handle(Geom_Surface)& known) { return known == surface; })) {
      continue;
    }
    seen.push_back(surface);
    const BRepAdaptor_Curve curve(edge);
    const auto wall = extendedSurface(TopoDS::Face(neighbour), curve.Value((curve.FirstParameter() + curve.LastParameter()) / 2.0), size);
    if (!wall) {
      throw std::runtime_error(cannot);
    }
    tools.Append(*wall);
  }
  TopTools_ListOfShape arguments;
  arguments.Append(BRepPrimAPI_MakeBox(low, high).Shape());
  BRepAlgoAPI_Splitter splitter;
  splitter.SetArguments(arguments);
  splitter.SetTools(tools);
  splitter.Build(deadline->Start());
  if (deadline->expired()) {
    outOfTime("turning the face");
  }
  if (!splitter.IsDone() || splitter.HasErrors()) {
    throw std::runtime_error(cannot);
  }
  const BRepAdaptor_Surface surface(face);
  const Handle(ShapeAnalysis_Surface) analysis = new ShapeAnalysis_Surface(BRep_Tool::Surface(face));
  const double step = 1e-5 * reach + 1e-6;
  std::array<TopTools_ListOfShape, 2> sides;
  for (TopExp_Explorer cell(splitter.Shape(), TopAbs_SOLID); cell.More(); cell.Next()) {
    for (TopExp_Explorer side(cell.Current(), TopAbs_FACE); side.More(); side.Next()) {
      const TopoDS_Face piece = TopoDS::Face(side.Current());
      if (!inSurfaceOf(face, piece)) {
        continue;
      }
      const auto at = pointIn(piece);
      if (!at || BRepClass_FaceClassifier(face, *at, 1e-7).State() != TopAbs_IN) {
        continue;
      }
      const gp_Pnt2d uv = analysis->ValueOfUV(*at, 1e-7);
      gp_Pnt foot;
      gp_Vec du;
      gp_Vec dv;
      surface.D1(uv.X(), uv.Y(), foot, du, dv);
      gp_Vec out = du.Crossed(dv);
      if (out.Magnitude() < 1e-12) {
        continue;
      }
      out.Normalize();
      if (face.Orientation() == TopAbs_REVERSED) {
        out.Reverse();
      }
      const bool outside = BRepClass3d_SolidClassifier(cell.Current(), at->Translated(out * step), 1e-7).State() == TopAbs_IN;
      sides[outside ? 0 : 1].Append(cell.Current());
      break;
    }
  }
  const double margin = 1e-3 * reach;
  const auto closed = [&](TopTools_ListOfShape& cells) -> std::optional<TopoDS_Shape> {
    if (cells.IsEmpty()) {
      return std::nullopt;
    }
    TopoDS_Shape column = cells.First();
    if (cells.Extent() > 1) {
      TopTools_ListOfShape first;
      first.Append(cells.First());
      cells.RemoveFirst();
      BRepAlgoAPI_Fuse joined;
      joined.SetArguments(first);
      joined.SetTools(cells);
      joined.Build(deadline->Start());
      if (!joined.IsDone() || joined.HasErrors()) {
        return std::nullopt;
      }
      column = joined.Shape();
    }
    for (TopExp_Explorer vertex(column, TopAbs_VERTEX); vertex.More(); vertex.Next()) {
      const gp_Pnt p = BRep_Tool::Pnt(TopoDS::Vertex(vertex.Current()));
      if (p.X() < low.X() + margin || p.Y() < low.Y() + margin || p.Z() < low.Z() + margin || p.X() > high.X() - margin ||
          p.Y() > high.Y() - margin || p.Z() > high.Z() - margin) {
        return std::nullopt;
      }
    }
    return column;
  };
  return {closed(sides[0]), closed(sides[1])};
}

std::optional<Combined> columnApplied(const Combined& input, const TopoDS_Shape& face, const TopoDS_Shape& column, bool adding,
                                      const std::vector<std::pair<TopoDS_Shape, TopoDS_Edge>>& neighbours, const Handle(Deadline)& deadline,
                                      const std::optional<gp_Pln>& cap = std::nullopt);

// A face deleted as the column its neighbours and a cap close: of the columns `columnsOn` finds with the
// cap among the surfaces, the one side with a face in the cap, added outside the body, cut inside. A
// planar face with a neighbour tangent to it is refused: that neighbour lies wholly on one side of the
// face's plane and never bounds the column, which would leave a ridge of it standing.
std::optional<Combined> cappedColumn(const Combined& input, const TopoDS_Shape& face, const gp_Pln& cap, const Handle(Deadline)& deadline) {
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(input.shape, TopAbs_FACE, faces);
  TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
  TopExp::MapShapesAndAncestors(input.shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
  const std::string name = input.names[static_cast<std::size_t>(faces.FindIndex(face)) - 1];
  const auto neighbours = edgeNeighbours(face, edgeFaces);
  if (const auto plane = planeOf(face)) {
    for (const auto& [neighbour, edge] : neighbours) {
      const BRepAdaptor_Surface surface(TopoDS::Face(neighbour));
      if ((surface.GetType() == GeomAbs_Plane && std::abs(surface.Plane().Axis().Direction().Dot(plane->normal)) < sameAngle) ||
          (surface.GetType() == GeomAbs_Cylinder && surface.Cylinder().Axis().Direction().IsParallel(plane->normal, sameAngle))) {
        continue;
      }
      if (!convexEdge(edge, TopoDS::Face(face), TopoDS::Face(neighbour))) {
        return std::nullopt;
      }
    }
  }
  const auto [outside, inside] = columnsOn(input.shape, TopoDS::Face(face), neighbours, deadline, name, cap);
  const auto reaches = [&](const std::optional<TopoDS_Shape>& column) {
    if (!column) {
      return false;
    }
    for (TopExp_Explorer side(*column, TopAbs_FACE); side.More(); side.Next()) {
      if (inPlane(side.Current(), cap)) {
        return true;
      }
    }
    return false;
  };
  const bool out = reaches(outside);
  if (out == reaches(inside)) {
    return std::nullopt;
  }
  const std::optional<TopoDS_Shape>& column = out ? outside : inside;
  if (!column) {
    return std::nullopt;
  }
  return columnApplied(input, face, *column, out, neighbours, deadline, cap);
}

// A planar face whose neighbours all stand square to it, deleted as its prism up to the faces the
// neighbours prolonged first meet: edges all concave (the floor of a blind pocket or hole), the
// material under it is cut; all convex (an end facing another part of the body across air), the air
// over it is filled. The column is the piece of the prism touching the face, so that the neighbours
// stop at the first faces closing them; filled, a piece reaching the prism's end never closes. Edges
// both ways (a step, a wall across a slot) leave which way the neighbours run untold: refused.
std::optional<Combined> prismDeleted(const Combined& input, const TopoDS_Shape& face, const PlaneOf& plane,
                                     const std::vector<std::pair<TopoDS_Shape, TopoDS_Edge>>& neighbours, const Handle(Deadline)& deadline) {
  int convex = 0;
  int concave = 0;
  for (const auto& [neighbour, edge] : neighbours) {
    const auto sharp = convexEdge(edge, TopoDS::Face(face), TopoDS::Face(neighbour));
    if (!sharp) {
      return std::nullopt;
    }
    (*sharp ? convex : concave) += 1;
  }
  if ((convex == 0) == (concave == 0)) {
    return std::nullopt;
  }
  const bool adding = convex != 0;
  Bnd_Box bounds;
  BRepBndLib::Add(input.shape, bounds);
  const double reach = std::sqrt(bounds.SquareExtent());
  const gp_Dir towards = adding ? plane.normal : plane.normal.Reversed();
  const double length = 2.0 * reach;
  const TopoDS_Shape prism = BRepPrimAPI_MakePrism(copied(face, false), gp_Vec(towards) * length, true).Shape();
  const auto pieces = adding ? checkBoolean<BRepAlgoAPI_Cut>(prism, input.shape, deadline, "removing the faces")
                             : checkBoolean<BRepAlgoAPI_Common>(input.shape, prism, deadline, "removing the faces");
  const auto at = pointIn(TopoDS::Face(face));
  if (!pieces || !at) {
    return std::nullopt;
  }
  const gp_Pnt probe = at->Translated(gp_Vec(towards) * (1e-5 * reach + 1e-6));
  std::optional<TopoDS_Shape> column;
  for (TopExp_Explorer cell(*pieces, TopAbs_SOLID); cell.More() && !column; cell.Next()) {
    if (BRepClass3d_SolidClassifier(cell.Current(), probe, 1e-7).State() == TopAbs_IN) {
      column = cell.Current();
    }
  }
  if (!column) {
    return std::nullopt;
  }
  if (adding) {
    const double margin = 1e-3 * reach;
    for (TopExp_Explorer vertex(*column, TopAbs_VERTEX); vertex.More(); vertex.Next()) {
      if (gp_Vec(plane.point, BRep_Tool::Pnt(TopoDS::Vertex(vertex.Current()))).Dot(gp_Vec(towards)) > length - margin) {
        return std::nullopt;
      }
    }
  }
  return columnApplied(input, face, *column, adding, neighbours, deadline);
}

// A face deleted as the column its neighbours close, where the library refuses because their meeting
// runs past faces not theirs. Planar with edges all convex, the `cellColumn` over it is added; all
// concave, the one under it is cut. Planar with edges both ways, or a cylinder, cone, sphere or torus:
// the one side `columnsOn` closes, added outside the body, cut inside; closed both ways, which is meant
// cannot be told. A tangent neighbour of a planar face lies wholly on one side of its plane and never
// bounds the column: refused.
std::optional<Combined> columnDeleted(const Combined& input, const TopoDS_Shape& face, const Handle(Deadline)& deadline) {
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(input.shape, TopAbs_FACE, faces);
  TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
  TopExp::MapShapesAndAncestors(input.shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
  const std::string name = input.names[static_cast<std::size_t>(faces.FindIndex(face)) - 1];
  const auto neighbours = edgeNeighbours(face, edgeFaces);
  const auto plane = planeOf(face);
  const auto eitherSide = [&]() -> std::optional<Combined> {
    const auto [outside, inside] = columnsOn(input.shape, TopoDS::Face(face), neighbours, deadline, name);
    if (outside.has_value() == inside.has_value()) {
      return std::nullopt;
    }
    return columnApplied(input, face, outside ? *outside : *inside, outside.has_value(), neighbours, deadline);
  };
  if (!plane) {
    const GeomAbs_SurfaceType type = BRepAdaptor_Surface(TopoDS::Face(face)).GetType();
    if (type != GeomAbs_Cylinder && type != GeomAbs_Cone && type != GeomAbs_Sphere && type != GeomAbs_Torus) {
      return std::nullopt;
    }
    return eitherSide();
  }
  if (sweepsPrism(face, edgeFaces)) {
    return prismDeleted(input, face, *plane, neighbours, deadline);
  }
  // A neighbour square to the face runs on alike both ways, whatever its edge: only the others vote.
  int convex = 0;
  int concave = 0;
  for (const auto& [neighbour, edge] : neighbours) {
    const BRepAdaptor_Surface surface(TopoDS::Face(neighbour));
    if ((surface.GetType() == GeomAbs_Plane && std::abs(surface.Plane().Axis().Direction().Dot(plane->normal)) < sameAngle) ||
        (surface.GetType() == GeomAbs_Cylinder && surface.Cylinder().Axis().Direction().IsParallel(plane->normal, sameAngle))) {
      continue;
    }
    const auto sharp = convexEdge(edge, TopoDS::Face(face), TopoDS::Face(neighbour));
    if (!sharp) {
      return std::nullopt;
    }
    (*sharp ? convex : concave) += 1;
  }
  if (convex == 0 && concave == 0) {
    return std::nullopt;
  }
  if (convex != 0 && concave != 0) {
    return eitherSide();
  }
  const bool adding = convex != 0;
  const gp_Vec towards = gp_Vec(plane->normal) * (adding ? 1.0 : -1.0);
  Bnd_Box bounds;
  BRepBndLib::Add(input.shape, bounds);
  const double reach = std::sqrt(bounds.SquareExtent());
  const double size = 2.0 * reach;
  GProp_GProps props;
  surfaceProperties(face, props);
  const gp_Pnt base = props.CentreOfMass();
  const gp_Ax3 frame(base.Translated(gp_Vec(plane->normal) * -gp_Vec(plane->point, base).Dot(gp_Vec(plane->normal))), gp_Dir(towards));
  const gp_Pnt corner = frame.Location().Translated(-size * gp_Vec(frame.XDirection()) - size * gp_Vec(frame.YDirection()));
  const TopoDS_Shape slab = BRepPrimAPI_MakeBox(gp_Ax2(corner, frame.Direction(), frame.XDirection()), 2.0 * size, 2.0 * size, reach).Shape();
  const TopoDS_Shape column =
      cellColumn(slab, sweptProfile(face, edgeFaces, plane->point, towards, name), *plane, neighbours, size, deadline, name);
  const double margin = 1e-3 * reach;
  for (TopExp_Explorer vertex(column, TopAbs_VERTEX); vertex.More(); vertex.Next()) {
    const gp_Vec at(frame.Location(), BRep_Tool::Pnt(TopoDS::Vertex(vertex.Current())));
    if (at.Dot(gp_Vec(frame.Direction())) > reach - margin || std::abs(at.Dot(gp_Vec(frame.XDirection()))) > size - margin ||
        std::abs(at.Dot(gp_Vec(frame.YDirection()))) > size - margin) {
      return std::nullopt;
    }
  }
  return columnApplied(input, face, column, adding, neighbours, deadline);
}

// The body with a column added or cut, kept only if one valid solid, every face the column brings lying
// in the surface of a neighbour it prolongs (named after it), no piece of the face left, the column all
// material after an addition and all air after a cut, and the body changed by the column less what it
// held of material before, within 1e-6 of the volume. With a cap, the column brings a face in it, a new
// face of the body.
std::optional<Combined> columnApplied(const Combined& input, const TopoDS_Shape& face, const TopoDS_Shape& column, bool adding,
                                      const std::vector<std::pair<TopoDS_Shape, TopoDS_Edge>>& neighbours, const Handle(Deadline)& deadline,
                                      const std::optional<gp_Pln>& cap) {
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(input.shape, TopAbs_FACE, faces);
  const auto nameOf = [&](const TopoDS_Shape& one) { return input.names[static_cast<std::size_t>(faces.FindIndex(one)) - 1]; };
  const std::string name = nameOf(face);
  const auto booleaned = [&]<typename Op>(double fuzzy) -> std::optional<Combined> {
    Op op;
    TopTools_ListOfShape arguments;
    arguments.Append(input.shape);
    TopTools_ListOfShape tools;
    tools.Append(column);
    op.SetArguments(arguments);
    op.SetTools(tools);
    op.SetNonDestructive(true);
    op.SetRunParallel(false);
    if (fuzzy > 0.0) {
      op.SetFuzzyValue(fuzzy);
    }
    op.Build(deadline->Start());
    if (deadline->expired()) {
      outOfTime("removing the faces");
    }
    if (!op.IsDone() || op.HasErrors() || op.Shape().IsNull()) {
      return std::nullopt;
    }
    // What the column brings lies in the surface of a neighbour it prolongs.
    FaceNaming naming;
    inheritNames(op, input.shape, input.names, naming);
    std::map<std::string, std::vector<TopoDS_Shape>> brought;
    bool capped = false;
    for (TopExp_Explorer piece(op.Shape(), TopAbs_FACE); piece.More(); piece.Next()) {
      if (naming.names.IsBound(piece.Current())) {
        continue;
      }
      const TopoDS_Face one = TopoDS::Face(piece.Current());
      if (cap && inPlane(one, *cap)) {
        capped = true;
        continue;
      }
      std::string as;
      for (const auto& [neighbour, edge] : neighbours) {
        if (BRepAdaptor_Surface(TopoDS::Face(neighbour)).GetType() == BRepAdaptor_Surface(one).GetType() && liesWhere(TopoDS::Face(neighbour), one, 0.0)) {
          as = nameOf(neighbour);
          break;
        }
      }
      if (as.empty()) {
        return std::nullopt;
      }
      brought[as].push_back(one);
    }
    if (cap && !capped) {
      return std::nullopt;
    }
    for (const auto& [as, pieces] : brought) {
      naming.bind(pieces, as);
    }
    Combined made{op.Shape(), naming.inOrder(op.Shape(), "deleteFace:")};
    // Left unmerged when the merge throws, the neighbours stay in pieces in their surfaces.
    try {
      made = mergedSameDomain(made, "");
    } catch (const Standard_Failure&) {
      made = Combined{op.Shape(), naming.inOrder(op.Shape(), "deleteFace:")};
    }
    if (std::find(made.names.begin(), made.names.end(), name) != made.names.end() || solidsOf(made.shape).size() != 1 ||
        !soundShape(made.shape, false, "checking the body without the faces")) {
      return std::nullopt;
    }
    return made;
  };
  const auto applied = [&](double fuzzy) {
    return adding ? booleaned.template operator()<BRepAlgoAPI_Fuse>(fuzzy) : booleaned.template operator()<BRepAlgoAPI_Cut>(fuzzy);
  };
  std::optional<Combined> result = applied(0.0);
  double tolerance = 0.0;
  for (TopExp_Explorer edge(face, TopAbs_EDGE); edge.More(); edge.Next()) {
    tolerance = std::min(std::max(tolerance, BRep_Tool::Tolerance(TopoDS::Edge(edge.Current()))), 1e-2);
  }
  if (!result && tolerance > 10.0 * Precision::Confusion()) {
    result = applied(2.0 * tolerance);
  }
  if (!result) {
    return std::nullopt;
  }
  // The column is all material after an addition and all air after a cut, and the body changed by what
  // it held of air or material before.
  const auto within = [&](const TopoDS_Shape& body) {
    const auto inside = checkBoolean<BRepAlgoAPI_Common>(body, column, deadline, "checking the body without the faces");
    return inside ? std::optional<double>(volumeOf(*inside)) : std::nullopt;
  };
  const double whole = volumeOf(column);
  const double tight = 1e-6 * whole + 1e-9;
  const auto after = within(result->shape);
  const auto before = within(input.shape);
  if (!after || !before || std::abs(*after - (adding ? whole : 0.0)) > 10.0 * tight) {
    return std::nullopt;
  }
  const TopoDS_Shape own = copied(input.shape, false);
  const auto [was, change] = offThread("checking the body without the faces", [own, made = result->shape] {
    const double first = volumeOf(own);
    return std::pair{first, volumeOf(made) - first};
  });
  const double expected = adding ? whole - *before : -*before;
  if (std::abs(change - expected) > 1e-6 * was + 10.0 * tight) {
    return std::nullopt;
  }
  return result;
}

// The faces of `input` a move of faces left out of `moved`, other than those it moved and the
// blends it dropped: every route of such a move keeps the name of any face it does not swallow.
std::vector<std::string> absorbedFaces(const Combined& input, const Combined& moved, const std::vector<std::pair<TopoDS_Shape, double>>& offsets,
                                       const std::vector<std::string>& dropped) {
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(input.shape, TopAbs_FACE, faces);
  std::vector<std::string> absorbed;
  for (int id = 1; id <= faces.Extent(); ++id) {
    const std::string& name = input.names[static_cast<std::size_t>(id) - 1];
    const bool kept = std::any_of(moved.names.begin(), moved.names.end(), [&](const std::string& known) { return namesFaceOrPiece(known, name); });
    const bool own = std::any_of(offsets.begin(), offsets.end(), [&](const auto& offset) { return offset.first.IsSame(faces(id)); });
    if (!kept && !own && std::find(dropped.begin(), dropped.end(), name) == dropped.end() &&
        std::find(absorbed.begin(), absorbed.end(), name) == absorbed.end()) {
      absorbed.push_back(name);
    }
  }
  return absorbed;
}

}  // namespace

// Each route checks the solid it builds, but what runs after it (faces made flush merged, blends put
// back, names bound) may hand on a shape no check saw. A body imported invalid is not held to it.
// The checks read a copy (`soundShape`), which rebuilds every edge and vertex from the faces of the
// shape; the result keeps those it shares with the body before, and the analyser may refuse it
// where it accepts the copy. The result is then the copy that was checked, its faces in the same order.
Solid Solid::soundEdit(Solid result) const {
  if (!stats().valid) {
    return result;
  }
  if (!soundShape(result.impl_->shape, true, "checking the body edited")) {
    throw std::runtime_error("the edit cannot be made: the solid built is not valid");
  }
  result.checked();
  const std::optional<StatsMemo>& memo = result.impl_->stats->stats;
  if (memo && memo->hasValidity && !memo->stats.valid && reusableFor(*memo, result.impl_->shape)) {
    result.impl_->shape = copied(result.impl_->shape, false);
    result.impl_->stats = std::make_shared<SharedMeasures>();
  }
  return result;
}

// The faces as given first; refused, with the rest of their feature.
// With a cap, only the cap closes the wound: the neighbours trimmed to it, else the column it ends.
Solid Solid::facesDeleted(std::span<const std::uint32_t> faceIds, const std::optional<Frame>& cap) const {
  const EditClock clock;
  return soundEdit(guarded("deleteFace", [&] {
    requireSolid(impl_->shape, "edited face by face");
    const Combined input{impl_->shape, impl_->faceNames};
    const std::vector<TopoDS_Shape> faces = facesById(impl_->shape, faceIds);
    const Handle(Deadline) deadline = new Deadline;
    if (cap) {
      const gp_Pln plane(toPnt(cap->origin), toDir(cap->normal));
      std::optional<Combined> capped;
      // A route that cannot be built leaves the refusal below.
      const auto tried = [&](const auto& route) {
        try {
          capped = route();
        } catch (const TooLong&) {
          throw;
        } catch (const std::runtime_error&) {
          capped.reset();
        } catch (const Standard_Failure&) {
          capped.reset();
        }
      };
      tried([&] { return trimmedDeleted(input, faces, plane, deadline); });
      if (!capped && faces.size() == 1) {
        tried([&] { return cappedColumn(input, faces.front(), plane, deadline); });
      }
      if (!capped) {
        throw std::runtime_error(faces.size() == 1 ? "the face cannot be deleted: the faces around it, trimmed or extended, do not close on the cap"
                                                   : "the faces cannot be deleted: the faces around them, trimmed or extended, do not close on the cap");
      }
      return Solid(filled<Impl>(std::move(*capped)));
    }
    std::optional<Combined> healed = healedIfCan(input, faces, deadline);
    if (!healed) {
      if (const std::vector<TopoDS_Shape> whole = wholeFeature(input, faces); whole.size() > faces.size()) {
        healed = healedIfCan(input, whole, deadline);
      }
    }
    if (!healed && faces.size() == 1) {
      // A column that cannot be built leaves the refusal of the library's deletion, which says why.
      try {
        healed = columnDeleted(input, faces.front(), deadline);
      } catch (const TooLong&) {
        throw;
      } catch (const std::runtime_error&) {
        healed.reset();
      } catch (const Standard_Failure&) {
        healed.reset();
      }
    }
    if (healed) {
      return Solid(filled<Impl>(std::move(*healed)));
    }
    throw std::runtime_error(undeletable(impl_->shape, faces));
  }));
}

Solid Solid::facesOffset(std::span<const std::uint32_t> faceIds, double distance) const {
  const EditClock clock;
  if (!(std::abs(distance) > 1e-9)) {
    throw std::invalid_argument("an offset of zero changes nothing");
  }
  return soundEdit(guarded("offsetFace", [&] {
    requireSolid(impl_->shape, "offset");
    std::vector<std::pair<TopoDS_Shape, double>> each;
    for (const TopoDS_Shape& face : facesById(impl_->shape, faceIds)) {
      each.emplace_back(face, distance);
    }
    std::vector<std::string> dropped;
    const Combined input{impl_->shape, impl_->faceNames};
    Combined moved = offsetFaces(input, each, Handle(Deadline)(), &dropped);
    requireSoundMove(input, each, moved);
    std::vector<std::string> absorbed = absorbedFaces(input, moved, each, dropped);
    auto impl = filled<Impl>(std::move(moved));
    impl->blendsDropped = std::move(dropped);
    impl->facesAbsorbed = std::move(absorbed);
    return Solid(std::move(impl));
  }));
}

std::vector<std::string> Solid::blendsDropped() const { return impl_->blendsDropped; }

std::vector<std::string> Solid::facesAbsorbed() const { return impl_->facesAbsorbed; }

std::vector<std::string> Solid::facesAdded() const { return impl_->facesAdded; }

Solid Solid::facesOffsetEach(std::span<const std::pair<std::uint32_t, double>> offsets) const {
  const EditClock clock;
  return soundEdit(guarded("offsetFace", [&] {
    requireSolid(impl_->shape, "offset");
    std::vector<std::pair<TopoDS_Shape, double>> each;
    each.reserve(offsets.size());
    for (const auto& [id, distance] : offsets) {
      each.emplace_back(faceById(impl_->shape, id), distance);
    }
    std::vector<std::string> dropped;
    const Combined input{impl_->shape, impl_->faceNames};
    Combined moved = offsetFaces(input, each, Handle(Deadline)(), &dropped);
    requireSoundMove(input, each, moved);
    std::vector<std::string> absorbed = absorbedFaces(input, moved, each, dropped);
    auto impl = filled<Impl>(std::move(moved));
    impl->blendsDropped = std::move(dropped);
    impl->facesAbsorbed = std::move(absorbed);
    return Solid(std::move(impl));
  }));
}

Solid Solid::regionOffset(std::span<const std::uint32_t> faceIds, double distance) const {
  const EditClock clock;
  if (!(std::abs(distance) > 1e-9)) {
    throw std::invalid_argument("an offset of zero changes nothing");
  }
  return soundEdit(guarded("offsetRegion", [&] {
    std::vector<std::pair<TopoDS_Shape, double>> each;
    for (const TopoDS_Shape& face : facesById(impl_->shape, faceIds)) {
      each.emplace_back(face, distance);
    }
    std::vector<std::string> dropped;
    const Combined input{impl_->shape, impl_->faceNames};
    Combined moved = offsetAdapting(input, each, &dropped);
    requireSoundMove(input, each, moved);
    std::vector<std::string> absorbed = absorbedFaces(input, moved, each, dropped);
    auto impl = filled<Impl>(std::move(moved));
    impl->blendsDropped = std::move(dropped);
    impl->facesAbsorbed = std::move(absorbed);
    return Solid(std::move(impl));
  }));
}

namespace {

// The wedges of one piece of a blend resized without being removed: that of the new radius and, to
// shrink, that of the old, between the supports and the blend, swept over the piece and, when `extend`,
// past its ends that are on planes and join no other piece of `chain`.
struct PieceWedges {
  std::string name;
  GeomAbs_SurfaceType type = GeomAbs_OtherSurface;
  bool convex = false;
  TopoDS_Shape made;
  std::optional<TopoDS_Shape> old;
  std::vector<std::string> beside;
};

std::optional<PieceWedges> pieceWedges(const Combined& input, const Blend& blend, double radius, const std::set<std::string>& chain, bool extend) {
  if (blend.corner || blend.grouped) {
    return std::nullopt;
  }
  const TopoDS_Face face = TopoDS::Face(facesNamed(input, {blend.name}).front());
  const BRepAdaptor_Surface surface(face);
  const bool torus = surface.GetType() == GeomAbs_Torus;
  if (!torus && surface.GetType() != GeomAbs_Cylinder) {
    return std::nullopt;
  }
  const gp_Ax3 position = torus ? surface.Torus().Position() : surface.Cylinder().Position();
  const double was = torus ? surface.Torus().MinorRadius() : surface.Cylinder().Radius();
  const gp_Pnt origin = position.Location();
  const gp_Dir axis = position.Direction();
  double u0 = 0.0;
  double u1 = 0.0;
  double v0 = 0.0;
  double v1 = 0.0;
  BRepTools::UVBounds(face, u0, u1, v0, v1);
  if (std::abs(radius - was) < 1e-9 || !(u1 > u0) || !(v1 > v0)) {
    return std::nullopt;
  }
  const auto radial = [&](double angle) {
    return gp_Dir(gp_Vec(position.XDirection()) * std::cos(angle) + gp_Vec(position.YDirection()) * std::sin(angle));
  };
  // The section is square to the axis of a cylinder, through the axis of a torus where its arc starts.
  const gp_Dir startAcross = torus ? radial(u0) : position.XDirection();
  const gp_Dir up = torus ? axis : position.YDirection();
  // A support in the section: a line `normal . x = offset`, or a circle of radius `offset` round `centre`.
  struct Trace {
    bool round = false;
    gp_XY normal;
    double offset = 0.0;
    gp_XY centre;
  };
  const auto inSection = [&](const gp_Pnt& point) {
    return gp_XY(gp_Vec(origin, point).Dot(gp_Vec(startAcross)), gp_Vec(origin, point).Dot(gp_Vec(up)));
  };
  const auto traceOf = [&](const TopoDS_Shape& support) -> std::optional<Trace> {
    const BRepAdaptor_Surface on(TopoDS::Face(support));
    const auto coaxial = [&](const gp_Ax1& other) {
      return other.Direction().IsParallel(axis, sameAngle) && gp_Lin(gp_Ax1(origin, axis)).Distance(other.Location()) < sameLength;
    };
    switch (on.GetType()) {
      case GeomAbs_Plane: {
        const gp_Dir normal = on.Plane().Axis().Direction();
        if (torus ? !normal.IsParallel(axis, sameAngle) : std::abs(normal.Dot(axis)) > 1e-6) {
          return std::nullopt;
        }
        const gp_XY flat(normal.Dot(startAcross), normal.Dot(up));
        return Trace{false, flat / flat.Modulus(), gp_Vec(origin, on.Plane().Location()).Dot(gp_Vec(normal)) / flat.Modulus(), {}};
      }
      case GeomAbs_Cylinder:
        if (torus && coaxial(on.Cylinder().Axis())) {
          return Trace{false, gp_XY(1.0, 0.0), on.Cylinder().Radius(), {}};
        }
        // A cylinder along the axis of a cylindrical blend: an arc of the profile it rounds.
        if (!torus && on.Cylinder().Axis().Direction().IsParallel(axis, sameAngle)) {
          return Trace{true, {}, on.Cylinder().Radius(), inSection(on.Cylinder().Location())};
        }
        return std::nullopt;
      case GeomAbs_Cone: {
        const gp_Cone cone = on.Cone();
        if (!torus || !coaxial(cone.Axis())) {
          return std::nullopt;
        }
        const gp_Pnt start = cone.Location().Translated(gp_Vec(startAcross) * cone.RefRadius());
        const gp_Pnt end =
            start.Translated(gp_Vec(cone.Axis().Direction()) * std::cos(cone.SemiAngle()) + gp_Vec(startAcross) * std::sin(cone.SemiAngle()));
        const gp_XY a = inSection(start);
        const gp_XY along = inSection(end) - a;
        const gp_XY normal = gp_XY(-along.Y(), along.X()) / along.Modulus();
        return Trace{false, normal, normal.Dot(a), {}};
      }
      default:
        return std::nullopt;
    }
  };
  const std::vector<TopoDS_Shape> supports = facesNamed(input, {blend.supports[0], blend.supports[1]});
  const auto first = traceOf(supports[0]);
  const auto second = traceOf(supports[1]);
  if (!first || !second) {
    return std::nullopt;
  }
  const gp_XY centre = torus ? gp_XY(surface.Torus().MajorRadius(), 0.0) : gp_XY(0.0, 0.0);
  const auto side = [](const Trace& trace, const gp_XY& p) {
    return trace.round ? (p - trace.centre).Modulus() - trace.offset : trace.normal.Dot(p) - trace.offset;
  };
  const double sideFirst = side(*first, centre);
  const double sideSecond = side(*second, centre);
  const double tangency = 1e-4 * std::max(1.0, was);
  if (std::abs(std::abs(sideFirst) - was) > tangency || std::abs(std::abs(sideSecond) - was) > tangency) {
    return std::nullopt;
  }
  // Where the two supports moved by `d` towards the blend meet, nearest `near`.
  const auto meeting = [&](double d, const gp_XY& near) -> std::optional<gp_XY> {
    const double one = first->offset + std::copysign(d, sideFirst);
    const double other = second->offset + std::copysign(d, sideSecond);
    std::vector<gp_XY> found;
    const auto onLine = [&](const Trace& line, double h, const Trace& circle, double rho) {
      const gp_XY foot = line.normal * h;
      const gp_XY along(-line.normal.Y(), line.normal.X());
      const gp_XY from = foot - circle.centre;
      const double b = along.Dot(from);
      const double disc = b * b - (from.SquareModulus() - rho * rho);
      if (disc >= 0.0 && rho > 0.0) {
        for (const double sign : {-1.0, 1.0}) {
          found.push_back(foot + along * (-b + sign * std::sqrt(disc)));
        }
      }
    };
    if (!first->round && !second->round) {
      const double det = first->normal.X() * second->normal.Y() - first->normal.Y() * second->normal.X();
      if (std::abs(det) > 1e-6) {
        found.emplace_back((one * second->normal.Y() - other * first->normal.Y()) / det, (first->normal.X() * other - second->normal.X() * one) / det);
      }
    } else if (!first->round) {
      onLine(*first, one, *second, other);
    } else if (!second->round) {
      onLine(*second, other, *first, one);
    } else {
      const gp_XY between = second->centre - first->centre;
      const double gap = between.Modulus();
      if (gap > 1e-9 && one > 0.0 && other > 0.0) {
        const double a = (one * one - other * other + gap * gap) / (2.0 * gap);
        const double h2 = one * one - a * a;
        if (h2 >= 0.0) {
          const gp_XY base = first->centre + between * (a / gap);
          const gp_XY across(-between.Y() / gap, between.X() / gap);
          for (const double sign : {-1.0, 1.0}) {
            found.push_back(base + across * (sign * std::sqrt(h2)));
          }
        }
      }
    }
    if (found.empty()) {
      return std::nullopt;
    }
    return *std::min_element(found.begin(), found.end(), [&](const gp_XY& a, const gp_XY& b) { return (a - near).Modulus() < (b - near).Modulus(); });
  };
  const gp_XY onOld = inSection(torus ? surface.Value(u0, (v0 + v1) / 2.0) : surface.Value((u0 + u1) / 2.0, v0));
  const auto sharp = meeting(0.0, onOld);
  const auto oldCentre = meeting(was, centre);
  if (!sharp || !oldCentre || (*oldCentre - centre).Modulus() > tangency) {
    return std::nullopt;
  }
  const auto touching = [](const Trace& trace, const gp_XY& middle) {
    return trace.round ? trace.centre + (middle - trace.centre) / (middle - trace.centre).Modulus() * trace.offset
                       : middle - trace.normal * (trace.normal.Dot(middle) - trace.offset);
  };
  const double reach = (centre - *sharp).Modulus() * radius / was + radius;
  // The wedge between the supports and the blend of radius `r`, its section swept along the blend and
  // `margins` past its start and its end.
  const auto wedge = [&](double r, std::array<double, 2> margins) -> std::optional<TopoDS_Shape> {
    const auto middle = meeting(r, centre);
    if (!middle) {
      return std::nullopt;
    }
    const gp_XY touchFirst = touching(*first, *middle);
    const gp_XY touchSecond = touching(*second, *middle);
    const gp_XY bisector = (touchFirst - *middle) + (touchSecond - *middle);
    if (bisector.Modulus() < 1e-6 * r) {
      return std::nullopt;
    }
    const gp_XY toward = bisector / bisector.Modulus() * r;
    const gp_XY apex = (*middle + toward - *sharp).Modulus() < (*middle - toward - *sharp).Modulus() ? *middle + toward : *middle - toward;
    double span = v1 - v0 + margins[0] + margins[1];
    double start = v0 - margins[0];
    if (torus) {
      if (std::min({sharp->X(), touchFirst.X(), touchSecond.X(), middle->X() - r}) < sameLength) {
        return std::nullopt;
      }
      const double perLength = 1.0 / (middle->X() - r);
      span = u1 - u0 + (margins[0] + margins[1]) * perLength;
      start = u0 - margins[0] * perLength;
      if (u1 - u0 > 2.0 * std::numbers::pi - 1e-6 || span > 2.0 * std::numbers::pi) {
        span = 2.0 * std::numbers::pi;
        start = u0;
      }
    }
    const gp_Dir across = torus ? radial(start) : startAcross;
    const gp_Pnt base = torus ? origin : origin.Translated(gp_Vec(axis) * start);
    const auto at = [&](const gp_XY& p) { return base.Translated(gp_Vec(across) * p.X() + gp_Vec(up) * p.Y()); };
    // Along a support from where the blend touches it to the sharp edge, the short way round a circle.
    const auto along = [&](const Trace& trace, const gp_XY& from, const gp_XY& to) -> std::optional<TopoDS_Edge> {
      if ((to - from).Modulus() < sameLength) {
        return std::nullopt;
      }
      if (!trace.round) {
        return BRepBuilderAPI_MakeEdge(at(from), at(to)).Edge();
      }
      const gp_XY half = (from - trace.centre) + (to - trace.centre);
      if (half.Modulus() < 1e-9) {
        return std::nullopt;
      }
      const GC_MakeArcOfCircle arc(at(from), at(trace.centre + half / half.Modulus() * trace.offset), at(to));
      return arc.IsDone() ? std::optional<TopoDS_Edge>(BRepBuilderAPI_MakeEdge(arc.Value()).Edge()) : std::nullopt;
    };
    const auto toSharp = along(*first, touchFirst, *sharp);
    const auto fromSharp = along(*second, *sharp, touchSecond);
    const GC_MakeArcOfCircle arc(at(touchSecond), at(apex), at(touchFirst));
    if (!toSharp || !fromSharp || !arc.IsDone()) {
      return std::nullopt;
    }
    BRepBuilderAPI_MakeWire wire(*toSharp, *fromSharp, BRepBuilderAPI_MakeEdge(arc.Value()).Edge());
    if (!wire.IsDone()) {
      return std::nullopt;
    }
    BRepBuilderAPI_MakeFace section(wire.Wire(), true);
    if (!section.IsDone()) {
      return std::nullopt;
    }
    TopoDS_Shape swept;
    if (torus) {
      BRepPrimAPI_MakeRevol revol(section.Face(), gp_Ax1(origin, position.Direct() ? axis : axis.Reversed()), span);
      revol.Build();
      if (!revol.IsDone()) {
        return std::nullopt;
      }
      swept = revol.Shape();
    } else {
      BRepPrimAPI_MakePrism prism(section.Face(), gp_Vec(axis) * span);
      prism.Build();
      if (!prism.IsDone()) {
        return std::nullopt;
      }
      swept = prism.Shape();
    }
    if (volumeOf(swept) < 0.0) {
      swept.Reverse();
    }
    return swept;
  };
  // The faces a wedge can bring a piece of: the blend's neighbours, in whose surfaces it lies.
  std::vector<std::string> beside;
  // An end joining another piece of the chain stays where it is: the wedges meet there in one section.
  std::array<bool, 2> joined{false, false};
  // A wedge swept past the ends would cut into a face continuing the blend round a corner.
  bool planarEnds = true;
  {
    TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
    TopExp::MapShapesAndAncestors(input.shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
    TopTools_IndexedMapOfShape faces;
    TopExp::MapShapes(input.shape, TopAbs_FACE, faces);
    for (const auto& [other, edge] : edgeNeighbours(face, edgeFaces)) {
      const std::string& name = input.names[static_cast<std::size_t>(faces.FindIndex(other)) - 1];
      if (std::find(beside.begin(), beside.end(), name) == beside.end()) {
        beside.push_back(name);
      }
      if (name != blend.name && chain.contains(name)) {
        const BRepAdaptor_Curve curve(edge);
        const gp_Vec mid(origin, curve.Value((curve.FirstParameter() + curve.LastParameter()) / 2.0));
        double at = mid.Dot(gp_Vec(axis));
        double low = v0;
        double high = v1;
        if (torus) {
          at = std::atan2(mid.Dot(gp_Vec(position.YDirection())), mid.Dot(gp_Vec(position.XDirection())));
          at += 2.0 * std::numbers::pi * std::round(((u0 + u1) / 2.0 - at) / (2.0 * std::numbers::pi));
          low = u0;
          high = u1;
        }
        joined[std::abs(at - low) < std::abs(at - high) ? 0 : 1] = true;
        continue;
      }
      if (name != blend.supports[0] && name != blend.supports[1] && !planeOf(other)) {
        planarEnds = false;
      }
    }
  }
  if (extend && (!planarEnds || (joined[0] && joined[1]))) {
    return std::nullopt;
  }
  const std::array<double, 2> margins{extend && !joined[0] ? reach : 0.0, extend && !joined[1] ? reach : 0.0};
  PieceWedges pieces{blend.name, surface.GetType(), blend.convex, {}, std::nullopt, beside};
  try {
    const auto made = wedge(radius, margins);
    if (!made) {
      return std::nullopt;
    }
    pieces.made = *made;
    if (radius < was) {
      pieces.old = wedge(was, margins);
      if (!pieces.old) {
        return std::nullopt;
      }
    }
  } catch (const Standard_Failure&) {
    return std::nullopt;
  }
  return pieces;
}

// Blends of one radius resized together without being removed, each piece of `chain` a cylinder between
// planes or cylinders along its axis, or a torus between faces of revolution about its axis whose
// sections are lines. The wedges between the supports and the new blend are cut for a convex blend that
// grows and fused for a concave one, the old wedges filled back first to shrink; pieces that continue
// one another share the section where they meet, so their wedges close there. The result must keep
// every face, edge and name, each piece at its radius.
std::optional<Combined> blendResizedInPlace(const Combined& input, const std::vector<Blend>& chain, double radius, const Handle(Deadline)& deadline) {
  traced("sync.route.resizeInPlace");
  if (chain.empty() || std::any_of(chain.begin(), chain.end(), [&](const Blend& blend) { return blend.convex != chain.front().convex; })) {
    return std::nullopt;
  }
  std::set<std::string> members;
  for (const Blend& blend : chain) {
    members.insert(blend.name);
  }
  const bool convex = chain.front().convex;
  std::vector<std::string> beside;
  // `pieces`, when not null, gives the faces of the wedges that become the blends their names.
  const auto applied = [&](const Combined& working, const TopTools_ListOfShape& tools, bool fuse,
                           const std::vector<PieceWedges>* pieces) -> std::optional<Combined> {
    const auto run = [&](auto&& op) -> std::optional<Combined> {
      TopTools_ListOfShape arguments;
      arguments.Append(working.shape);
      op.SetArguments(arguments);
      op.SetTools(tools);
      op.SetRunParallel(false);
      op.SetNonDestructive(true);
      op.Build(deadline->Start());
      if (deadline->expired()) {
        outOfTime("resizing the blend");
      }
      if (!op.IsDone() || op.HasErrors() || op.Shape().IsNull() || solidsOf(op.Shape()).size() != 1) {
        return std::nullopt;
      }
      FaceNaming naming;
      inheritNames(op, working.shape, working.names, naming);
      TopTools_IndexedMapOfShape known;
      TopExp::MapShapes(working.shape, TopAbs_FACE, known);
      std::map<std::string, std::vector<TopoDS_Shape>> brought;
      for (TopExp_Explorer piece(op.Shape(), TopAbs_FACE); piece.More(); piece.Next()) {
        if (naming.names.IsBound(piece.Current())) {
          continue;
        }
        const TopoDS_Face one = TopoDS::Face(piece.Current());
        const GeomAbs_SurfaceType type = BRepAdaptor_Surface(one).GetType();
        std::string as;
        for (const std::string& name : beside) {
          const auto where = std::find(working.names.begin(), working.names.end(), name);
          if (where == working.names.end()) {
            continue;
          }
          const TopoDS_Face neighbour = TopoDS::Face(known(static_cast<int>(where - working.names.begin()) + 1));
          if (BRepAdaptor_Surface(neighbour).GetType() == type && liesWhere(neighbour, one, 0.0)) {
            as = name;
            break;
          }
        }
        // A face of a new blend takes the name of the piece whose wedge it bounds.
        if (as.empty() && pieces && std::abs(roundRadius(one) - radius) < sameLength) {
          double u0 = 0.0;
          double u1 = 0.0;
          double v0 = 0.0;
          double v1 = 0.0;
          BRepTools::UVBounds(one, u0, u1, v0, v1);
          const TopoDS_Vertex inside = BRepBuilderAPI_MakeVertex(BRepAdaptor_Surface(one).Value((u0 + u1) / 2.0, (v0 + v1) / 2.0)).Vertex();
          for (const PieceWedges& wedges : *pieces) {
            if (wedges.type != type) {
              continue;
            }
            BRepExtrema_DistShapeShape near(inside, wedges.made);
            if (near.IsDone() && near.Value() < sameLength) {
              as = wedges.name;
              break;
            }
          }
        }
        if (as.empty()) {
          return std::nullopt;
        }
        brought[as].push_back(one);
      }
      for (const auto& [as, faces] : brought) {
        naming.bind(faces, as);
      }
      try {
        return mergedSameDomain({op.Shape(), naming.inOrder(op.Shape(), "resizeBlend:")}, "");
      } catch (const Standard_Failure&) {
        return std::nullopt;
      }
    };
    return fuse ? run(BRepAlgoAPI_Fuse()) : run(BRepAlgoAPI_Cut());
  };
  const auto countOf = [](const TopoDS_Shape& shape, TopAbs_ShapeEnum kind) {
    TopTools_IndexedMapOfShape found;
    TopExp::MapShapes(shape, kind, found);
    return found.Extent();
  };
  std::vector<std::string> names = input.names;
  std::sort(names.begin(), names.end());
  const double before = volumeOf(input.shape);
  for (const bool extend : {false, true}) {
    try {
      std::vector<PieceWedges> pieces;
      bool extended = false;
      for (const Blend& blend : chain) {
        std::optional<PieceWedges> wedges = pieceWedges(input, blend, radius, members, extend);
        if (wedges && extend) {
          extended = true;
        } else if (extend) {
          wedges = pieceWedges(input, blend, radius, members, false);
        }
        if (!wedges) {
          break;
        }
        pieces.push_back(std::move(*wedges));
      }
      if (pieces.size() != chain.size() || (extend && !extended)) {
        continue;
      }
      const bool grows = !pieces.front().old;
      if (std::any_of(pieces.begin(), pieces.end(), [&](const PieceWedges& wedges) { return !wedges.old != grows; })) {
        return std::nullopt;
      }
      beside.clear();
      TopTools_ListOfShape made;
      TopTools_ListOfShape old;
      double most = 0.0;
      for (const PieceWedges& wedges : pieces) {
        for (const std::string& name : wedges.beside) {
          if (!members.contains(name) && std::find(beside.begin(), beside.end(), name) == beside.end()) {
            beside.push_back(name);
          }
        }
        made.Append(wedges.made);
        most += volumeOf(wedges.made);
        if (wedges.old) {
          old.Append(*wedges.old);
          most += volumeOf(*wedges.old);
        }
      }
      // A convex blend cuts the wedges of its new radius, a concave one fills them.
      std::optional<Combined> result = grows ? std::optional<Combined>(input) : applied(input, old, convex, nullptr);
      if (result) {
        result = applied(*result, made, !convex, &pieces);
      }
      if (!result || countOf(result->shape, TopAbs_FACE) != countOf(input.shape, TopAbs_FACE) ||
          countOf(result->shape, TopAbs_EDGE) != countOf(input.shape, TopAbs_EDGE)) {
        continue;
      }
      std::vector<std::string> after = result->names;
      std::sort(after.begin(), after.end());
      if (after != names) {
        continue;
      }
      if (std::any_of(pieces.begin(), pieces.end(), [&](const PieceWedges& wedges) {
            const TopoDS_Face resized = TopoDS::Face(facesNamed(*result, {wedges.name}).front());
            return BRepAdaptor_Surface(resized).GetType() != wedges.type || std::abs(roundRadius(resized) - radius) > sameLength;
          })) {
        continue;
      }
      const double change = volumeOf(result->shape) - before;
      if ((change < 0.0) != (convex == grows) || std::abs(change) > most + 1e-9 * std::max(before, 1.0) ||
          !soundShape(result->shape, false, "checking the blend resized")) {
        continue;
      }
      requireInPlace(input, *result, members);
      return result;
    } catch (const TooLong&) {
      throw;
    } catch (const std::runtime_error&) {
      continue;
    } catch (const Standard_Failure&) {
      continue;
    }
  }
  return std::nullopt;
}

}  // namespace

Solid Solid::blendsResized(std::span<const std::uint32_t> faceIds, double radius) const {
  const EditClock clock;
  if (!(radius > 0.0)) {
    throw std::invalid_argument("the radius of a blend must be strictly positive");
  }
  return guarded("resizeBlend", [&] {
    const Combined input{impl_->shape, impl_->faceNames};
    // Faces split along a blend are read as its sides first; where the blends so found cannot all be
    // removed and rebuilt, the blends of two faces each are tried alone, as they were before.
    const auto chosen = [&](bool splitSides) {
      auto blends = blendsAmong(input, facesById(impl_->shape, faceIds), true, true, splitSides);
      if (std::all_of(blends.begin(), blends.end(), [&](const Blend& blend) { return std::abs(blend.radius - radius) < 1e-9; })) {
        throw std::runtime_error("the blend already has this radius: nothing would change");
      }
      for (Blend& blend : blends) {
        blend.radius = radius;
      }
      // The blends that touch them keep their radius, and are rebuilt with them.
      blends = withBlendsTouching(input, std::move(blends), true, splitSides);
      chainSides(input, blends);
      return blends;
    };
    const auto resized = [&](const std::vector<Blend>& blends) {
      std::set<std::string> edited;
      for (const Blend& blend : blends) {
        edited.insert(blend.name);
      }
      Combined sharp;
      try {
        sharp = blendsRemoved(input, blends);
      } catch (const TooLong&) {
        throw;
      } catch (const std::runtime_error&) {
        throw std::runtime_error("the blend cannot be resized: the faces it joins do not meet when it is removed");
      }
      Combined result = reblended(sharp, blends, input);
      requireInPlace(input, result, edited);
      return result;
    };
    const std::vector<Blend> split = chosen(true);
    std::set<std::string> changed;
    for (const Blend& blend : blendsAmong(input, facesById(impl_->shape, faceIds), true, true, true)) {
      changed.insert(blend.name);
    }
    // The blends of the new radius, pieces of one chain or not, are resized together; one by one
    // where that fails, as blends far apart may be.
    const auto inPlace = [&]() -> std::optional<Combined> {
      std::vector<Blend> chain;
      for (const Blend& blend : split) {
        if (changed.contains(blend.name)) {
          chain.push_back(blend);
        }
      }
      if (std::optional<Combined> done = blendResizedInPlace(input, chain, radius, clockOfEdit()); done || chain.size() < 2) {
        return done;
      }
      Combined working = input;
      for (const Blend& blend : chain) {
        std::optional<Combined> next = blendResizedInPlace(working, {blend}, radius, clockOfEdit());
        if (!next) {
          return std::nullopt;
        }
        working = std::move(*next);
      }
      return working;
    };
    // Resized where it lies first when no other blend touches it; else the blends touching it are
    // rebuilt with it, and it is resized in place only where that fails.
    if (split.size() == changed.size()) {
      if (std::optional<Combined> done = inPlace()) {
        return Solid(filled<Impl>(std::move(*done)));
      }
    }
    try {
      return Solid(filled<Impl>(resized(split)));
    } catch (const TooLong&) {
      throw;
    } catch (const std::runtime_error&) {
      const std::exception_ptr first = std::current_exception();
      if (split.size() != changed.size()) {
        if (std::optional<Combined> done = inPlace()) {
          return Solid(filled<Impl>(std::move(*done)));
        }
      }
      std::vector<Blend> alone;
      try {
        alone = chosen(false);
      } catch (const std::runtime_error&) {
        std::rethrow_exception(first);
      }
      const auto namesOf = [](const std::vector<Blend>& blends) {
        std::set<std::string> names;
        for (const Blend& blend : blends) {
          names.insert(blend.name);
        }
        return names;
      };
      if (namesOf(alone) == namesOf(split) && std::none_of(split.begin(), split.end(), [](const Blend& blend) { return blend.grouped; })) {
        throw;
      }
      try {
        return Solid(filled<Impl>(resized(alone)));
      } catch (const TooLong&) {
        throw;
      } catch (const std::runtime_error&) {
        std::rethrow_exception(first);
      }
    }
  });
}

Solid Solid::faceReplaced(std::uint32_t faceId, const Frame& plane) const {
  const EditClock clock;
  return soundEdit(guarded("replaceFace", [&] {
    return Solid(filled<Impl>(planarFaceTo({impl_->shape, impl_->faceNames}, faceById(impl_->shape, faceId), toPnt(plane.origin), toDir(plane.normal), true)));
  }));
}

Solid Solid::transformed(const Motion& motion, const std::string& namePrefix) const {
  return guarded("move", [&] {
    BRepBuilderAPI_Transform mover(impl_->shape, transformOf(motion), true);
    return Solid(filled<Impl>(carried(mover, impl_->shape, impl_->faceNames, namePrefix)));
  });
}

namespace {

// A boolean of two bodies within the clock of the edit, on copies of them, its faces named after those
// they come from; refused with `refusal` when the library fails.
Combined boundedBoolean(BOPAlgo_Operation operation, const Combined& body, const Combined& tool, const std::string& refusal) {
  const Handle(Deadline) deadline = clockOfEdit();
  return offThread("taking the faces out as a whole", [a = Combined{copied(body.shape, false), body.names}, b = Combined{copied(tool.shape, false), tool.names},
                                                       operation, deadline, refusal] {
    TopTools_ListOfShape arguments;
    arguments.Append(a.shape);
    TopTools_ListOfShape tools;
    tools.Append(b.shape);
    BRepAlgoAPI_BooleanOperation maker;
    maker.SetOperation(operation);
    maker.SetArguments(arguments);
    maker.SetTools(tools);
    maker.SetRunParallel(false);
    maker.Build(deadline->Start());
    if (deadline->expired()) {
      outOfTime("taking the faces out as a whole");
    }
    if (!maker.IsDone() || maker.HasErrors() || maker.Shape().IsNull()) {
      throw std::runtime_error(refusal);
    }
    FaceNaming naming;
    inheritNames(maker, a.shape, a.names, naming);
    inheritNames(maker, b.shape, b.names, naming);
    return Combined{maker.Shape(), naming.inOrder(maker.Shape(), "boolean:")};
  });
}

}  // namespace

// A pocket, hole or boss taken out of its body: the body healed without it,
// and the material the healing added (a pocket) or removed (a boss), whose
// faces other than those of the feature, where it met the body, are marked.
struct Solid::Plug {
  Solid healed;
  Solid tool;
  bool pocket = false;
};

Solid::Plug Solid::plugOf(std::span<const std::uint32_t> faceIds, const std::string& whole) const {
  traced("sync.route.plug");
  const EditClock clock;
  const auto faces = guarded("moveFace", [&] { return facesById(impl_->shape, faceIds); });
  std::optional<Solid> healed;
  try {
    healed = guarded("moveFace", [&] { return Solid(filled<Impl>(healedWithout({impl_->shape, impl_->faceNames}, faces))); });
  } catch (const TooLong&) {
    throw;
  } catch (const std::runtime_error&) {
    throw std::runtime_error(whole);
  }
  const Handle(Deadline) deadline = clockOfEdit();
  deadline->check("taking the faces out as a whole");
  const double before = volume();
  const double after = healed->volume();
  // Booleans of the whole body: within the clock, on copies, as the library polls it there.
  const Combined body{impl_->shape, impl_->faceNames};
  const Combined cured{healed->impl_->shape, healed->impl_->faceNames};
  const double common = volumeOf(boundedBoolean(BOPAlgo_COMMON, body, cured, whole).shape);
  const bool pocket = std::abs(common - before) <= negligibleVolume(before) && after > before;
  const bool boss = std::abs(common - after) <= negligibleVolume(after) && before > after;
  if (!pocket && !boss) {
    throw std::runtime_error(whole);
  }
  Combined cut = pocket ? boundedBoolean(BOPAlgo_CUT, cured, body, whole) : boundedBoolean(BOPAlgo_CUT, body, cured, whole);
  const double minuend = pocket ? after : before;
  if (minuend - volumeOf(cut.shape) <= negligibleVolume(minuend) || solidsOf(cut.shape).empty() ||
      !soundShape(cut.shape, false, "taking the faces out as a whole")) {
    throw std::runtime_error(whole);
  }
  Solid plug(filled<Impl>(std::move(cut)));
  deadline->check("taking the faces out as a whole");
  // What is left of the plug besides the faces given is where it met the body.
  std::set<std::string> given;
  for (const std::uint32_t id : faceIds) {
    given.insert(impl_->faceNames[id - 1]);
  }
  for (std::string& name : plug.impl_->faceNames) {
    if (std::none_of(given.begin(), given.end(), [&](const std::string& one) { return namesFaceOrPiece(name, one); })) {
      name.insert(0, capMark);
    }
  }
  return {std::move(*healed), std::move(plug), pocket};
}

// A pocket whose walls are one cylinder that the body cuts off at both ends is a hole through
// it: moved, it is the same cylinder through the body where it goes, whatever it opens on there,
// a slanted face, a round, a side it breaks out of, or another hole. Its ends lie off the body.
std::optional<Solid> Solid::throughHoleAt(const Plug& taken, const Motion& motion) const {
  const EditClock clock;
  const Solid& plug = taken.tool;
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(plug.impl_->shape, TopAbs_FACE, faces);
  std::optional<gp_Cylinder> wall;
  std::string name;
  for (int id = 1; id <= faces.Extent(); ++id) {
    const std::string& known = plug.impl_->faceNames[static_cast<std::size_t>(id) - 1];
    if (known.starts_with(capMark)) {
      continue;
    }
    const BRepAdaptor_Surface surface(TopoDS::Face(faces(id)));
    if (surface.GetType() != GeomAbs_Cylinder) {
      return std::nullopt;
    }
    const gp_Cylinder cylinder = surface.Cylinder();
    if (wall && !(wall->Axis().IsParallel(cylinder.Axis(), sameAngle) && std::abs(wall->Radius() - cylinder.Radius()) < sameLength &&
                  footOn(wall->Axis(), cylinder.Location()).Distance(cylinder.Location()) < sameLength)) {
      return std::nullopt;
    }
    if (!wall) {
      wall = cylinder;
      name = known.substr(0, std::min(known.find(";("), known.find('#')));
    }
  }
  if (!wall) {
    return std::nullopt;
  }
  Bnd_Box box;
  BRepBndLib::AddOptimal(impl_->shape, box, false, false);
  const double length = 3.0 * std::sqrt(box.SquareExtent()) + 1.0;
  const gp_Dir axis = wall->Axis().Direction();
  const gp_Pnt middle = footOn(wall->Axis(), gp_Pnt((box.CornerMin().XYZ() + box.CornerMax().XYZ()) / 2.0));
  // Seamed where the wall was, so that the wall moved is cut where it was cut.
  BRepPrimAPI_MakeCylinder maker(gp_Ax2(middle.Translated(gp_Vec(axis) * (-length / 2.0)), axis, wall->Position().XDirection()), wall->Radius(), length);
  maker.Build();
  if (!maker.IsDone()) {
    return std::nullopt;
  }
  Combined whole{maker.Shape(), {}};
  TopTools_IndexedMapOfShape sides;
  TopExp::MapShapes(whole.shape, TopAbs_FACE, sides);
  for (int side = 1; side <= sides.Extent(); ++side) {
    whole.names.push_back(BRepAdaptor_Surface(TopoDS::Face(sides(side))).GetType() == GeomAbs_Cylinder ? name : std::string(capMark) + "end");
  }
  Solid cylinder(filled<Impl>(std::move(whole)));
  // Looser than a boolean's own noise: the two volumes come from faces cut differently through a round.
  if (std::abs(commonVolume(cylinder) - plug.volume()) > 1e-6 * plug.volume()) {
    return std::nullopt;
  }
  BRepBuilderAPI_Transform mover(cylinder.impl_->shape, transformOf(motion), true);
  return Solid(filled<Impl>(carried(mover, cylinder.impl_->shape, cylinder.impl_->faceNames, "")));
}

Solid Solid::pluggedAt(const Plug& taken, const Motion& motion, const std::string& prefix, bool prolong) const {
  traced("sync.route.plugged");
  const EditClock clock;
  const Solid& plug = taken.tool;
  const char* lost = "moved there, the faces no longer open on the face they opened on, and their walls cannot be prolonged straight to it";
  const char* closed = "moved there, the faces no longer open on the face they opened on: they would leave a closed void, or stand off the body";
  if (prolong && taken.pocket) {
    if (auto through = throughHoleAt(taken, motion)) {
      Solid result = subtracted(*through);
      const auto& names = through->impl_->faceNames;
      const std::string wall = *std::find_if(names.begin(), names.end(), [](const std::string& known) { return !known.starts_with(capMark); });
      if (std::none_of(result.impl_->faceNames.begin(), result.impl_->faceNames.end(), [&](const std::string& known) {
            return namesFaceOrPiece(known, wall) || namesFaceOrPiece(wall, known);
          })) {
        throw std::runtime_error(closed);
      }
      return result;
    }
  }
  Solid tool = guarded("moveFace", [&] {
    const gp_Trsf transform = transformOf(motion);
    BRepBuilderAPI_Transform mover(plug.impl_->shape, transform, true);
    Combined placed = carried(mover, plug.impl_->shape, plug.impl_->faceNames, "");
    Solid moved(filled<Impl>(std::move(placed)));
    if (!prolong) {
      return moved;
    }
    // A cap the motion took into the body, or off it, is brought back to where
    // it lay by a prism raised on it: a wall the prism continues merges with it,
    // and one it does not continue shows under its mark. Walls that all run
    // along one direction, as those of a hole or a round boss, are continued
    // along it, whatever the cap is: a slanted plane, as a chamfer the hole
    // came through, or a round. Other walls are continued along a planar cap's normal.
    TopTools_IndexedMapOfShape faces;
    TopExp::MapShapes(plug.impl_->shape, TopAbs_FACE, faces);
    std::optional<gp_Dir> along;
    bool straight = true;
    for (int id = 1; id <= faces.Extent(); ++id) {
      const BRepAdaptor_Surface surface(TopoDS::Face(faces(id)));
      if (plug.impl_->faceNames[static_cast<std::size_t>(id) - 1].starts_with(capMark) || surface.GetType() == GeomAbs_Plane) {
        continue;
      }
      if (surface.GetType() != GeomAbs_Cylinder || (along && !along->IsParallel(surface.Cylinder().Axis().Direction(), sameAngle))) {
        straight = false;
        break;
      }
      along = surface.Cylinder().Axis().Direction();
    }
    for (int id = 1; id <= faces.Extent() && straight && along; ++id) {
      const auto plane = planeOf(faces(id));
      const double cosine = plane ? std::abs(plane->normal.Dot(*along)) : 1.0;
      if (!plug.impl_->faceNames[static_cast<std::size_t>(id) - 1].starts_with(capMark) && cosine > sameAngle && cosine < 1.0 - sameAngle) {
        straight = false;
      }
    }
    if (!straight) {
      along.reset();
    }
    const auto cornersOf = [](const TopoDS_Shape& shape) {
      Bnd_Box box;
      BRepBndLib::AddOptimal(shape, box, false, false);
      std::array<gp_Pnt, 8> corners;
      for (int corner = 0; corner < 8; ++corner) {
        corners[static_cast<std::size_t>(corner)] =
            gp_Pnt((corner & 1) != 0 ? box.CornerMax().X() : box.CornerMin().X(), (corner & 2) != 0 ? box.CornerMax().Y() : box.CornerMin().Y(),
                   (corner & 4) != 0 ? box.CornerMax().Z() : box.CornerMin().Z());
      }
      return corners;
    };
    for (int id = 1; id <= faces.Extent(); ++id) {
      const std::string& name = plug.impl_->faceNames[static_cast<std::size_t>(id) - 1];
      const auto was = planeOf(faces(id));
      if (!name.starts_with(capMark) || (!was && !along)) {
        continue;
      }
      const gp_Vec facing = was ? gp_Vec(was->normal) : middleOf(TopoDS::Face(faces(id))).normal;
      if (facing.Magnitude() < 0.5) {
        continue;
      }
      gp_Dir raise = along ? *along : gp_Dir(facing);
      if (gp_Vec(raise).Dot(facing) < 0.0) {
        raise.Reverse();
      }
      // The image of a face does not come back with the sense the face had: its direction is carried by hand.
      raise.Transform(transform);
      const double cosine = gp_Vec(raise).Dot(facing);
      if (cosine < 0.2) {
        continue;
      }
      const TopoDS_Shape cap = mover.ModifiedShape(faces(id));
      double depth = 0.0;
      if (was) {
        for (const gp_Pnt& at : cornersOf(cap)) {
          depth = std::max(depth, gp_Vec(at, was->point).Dot(gp_Vec(was->normal)) / cosine);
        }
      } else {
        double reached = -std::numeric_limits<double>::max();
        for (const gp_Pnt& at : cornersOf(faces(id))) {
          reached = std::max(reached, gp_Vec(at.XYZ()).Dot(gp_Vec(raise)));
        }
        for (const gp_Pnt& at : cornersOf(cap)) {
          depth = std::max(depth, reached - gp_Vec(at.XYZ()).Dot(gp_Vec(raise)));
        }
      }
      if (depth < 1e-7) {
        continue;
      }
      // Past where it lay by a little: flush with it, a tilted prism would only graze it.
      BRepPrimAPI_MakePrism prism(cap, gp_Vec(raise) * (depth * 1.01 + 1e-3));
      Combined raised{prism.Shape(), {}};
      TopTools_IndexedMapOfShape sides;
      TopExp::MapShapes(raised.shape, TopAbs_FACE, sides);
      for (int side = 1; side <= sides.Extent(); ++side) {
        raised.names.push_back(sides(side).IsSame(prism.FirstShape()) || sides(side).IsSame(prism.LastShape()) ? name : extensionMark);
      }
      moved = moved.united(Solid(filled<Impl>(std::move(raised))));
    }
    return moved;
  });
  for (std::string& name : tool.impl_->faceNames) {
    if (!name.starts_with(capMark) && !name.starts_with(extensionMark)) {
      name.insert(0, prefix);
    }
  }
  // A side of a raised prism between two caps stands where the body is not, and goes with the boolean.
  clockOfEdit()->check("putting the faces back where they go");
  Solid result = taken.pocket ? subtracted(tool) : united(tool);
  for (const std::string& name : result.impl_->faceNames) {
    if (name.starts_with(extensionMark)) {
      throw std::runtime_error(lost);
    }
    if (name.starts_with(capMark)) {
      throw std::runtime_error(closed);
    }
  }
  return result;
}

Solid Solid::facesCopied(std::span<const std::uint32_t> faceIds, std::span<const Motion> motions,
                         std::span<const std::string> prefixes) const {
  const EditClock clock;
  const Plug plug = plugOf(faceIds, "the faces cannot be copied as a whole: select every face of the pocket, hole or boss they belong to");
  Solid result = copy();
  for (std::size_t k = 0; k < motions.size(); ++k) {
    try {
      result = result.pluggedAt(plug, motions[k], prefixes[k], false);
    } catch (const TooLong&) {
      throw;
    } catch (const std::runtime_error& error) {
      throw std::runtime_error("copy " + std::to_string(k + 1) + " does not fit the body: " + error.what());
    }
  }
  return result;
}

namespace {

// The axis a round face turns about: cylinders, cones and tori. A sphere has none of its own.
std::optional<gp_Ax1> turnAxis(const TopoDS_Shape& face) {
  const BRepAdaptor_Surface surface(TopoDS::Face(face));
  switch (surface.GetType()) {
    case GeomAbs_Cylinder:
      return surface.Cylinder().Axis();
    case GeomAbs_Cone:
      return surface.Cone().Axis();
    case GeomAbs_Torus:
      return surface.Torus().Axis();
    default:
      return std::nullopt;
  }
}

bool aboutAxis(const TopoDS_Shape& face, const gp_Ax1& axis) {
  const BRepAdaptor_Surface surface(TopoDS::Face(face));
  const gp_Lin line(axis);
  if (surface.GetType() == GeomAbs_Sphere) {
    return line.Distance(surface.Sphere().Location()) < sameLength;
  }
  const auto own = turnAxis(face);
  return own && own->Direction().IsParallel(axis.Direction(), 1e-7) && line.Distance(own->Location()) < sameLength;
}

// 1 for a face that looks away from the axis in its middle (a boss, the round at its foot, its
// chamfer), -1 for one that looks at it (a hole, the tip of a drill), 0 for one whose middle is on it.
double senseAbout(const TopoDS_Shape& face, const gp_Ax1& axis) {
  const Sample sample = middleOf(TopoDS::Face(face));
  const gp_Vec radial(footOn(axis, sample.point), sample.point);
  if (radial.Magnitude() < sameLength) {
    return 0.0;
  }
  const double along = radial.Dot(sample.normal);
  return along > 1e-9 ? 1.0 : (along < -1e-9 ? -1.0 : 0.0);
}

// The faces given grown stage by stage to their feature, as ids of the body. Each stage closes
// what it holds (faces running smoothly into it, planar caps it borders all, then `wholeFeature`);
// each next stage first takes the round faces about the axis given that look the same way, so a
// boss stacked on a boss is tried alone first. A sphere given alone takes the axis of the faces it
// runs smoothly into. Past `maxFacesAdded` faces added or half the body's area, no feature.
constexpr std::size_t maxFacesAdded = 24;

std::vector<std::vector<std::uint32_t>> featureStages(const Combined& input, const std::vector<TopoDS_Shape>& given) {
  TopTools_IndexedMapOfShape all;
  TopExp::MapShapes(input.shape, TopAbs_FACE, all);
  TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
  TopExp::MapShapesAndAncestors(input.shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
  double bodyArea = 0.0;
  for (int k = 1; k <= all.Extent(); ++k) {
    bodyArea += areaOf(all(k));
  }
  TopTools_IndexedMapOfShape taken;
  for (const TopoDS_Shape& face : given) {
    taken.Add(face);
  }
  std::optional<gp_Ax1> axis;
  double sense = 0.0;
  const auto axisFrom = [&] {
    for (int k = 1; k <= taken.Extent() && !axis; ++k) {
      if (auto own = turnAxis(taken(k))) {
        axis = own;
        sense = senseAbout(taken(k), *own);
      }
    }
  };
  axisFrom();
  const bool sphereOnly = !axis && std::any_of(given.begin(), given.end(), [](const TopoDS_Shape& face) {
    return BRepAdaptor_Surface(TopoDS::Face(face)).GetType() == GeomAbs_Sphere;
  });
  const auto round = [&](const TopoDS_Shape& face) {
    if (!axis || !aboutAxis(face, *axis)) {
      return false;
    }
    const double own = senseAbout(face, *axis);
    return own == 0.0 || sense == 0.0 || own == sense;
  };
  const auto cap = [&](const TopoDS_Shape& face) {
    const auto plane = planeOf(face);
    if (!plane || (axis && !plane->normal.IsParallel(axis->Direction(), 1e-7))) {
      return false;
    }
    const auto around = edgeNeighbours(face, edgeFaces);
    return !around.empty() && std::all_of(around.begin(), around.end(), [&](const auto& pair) { return taken.Contains(pair.first); });
  };
  const auto closed = [&] {
    for (std::size_t before = 0; before != static_cast<std::size_t>(taken.Extent());) {
      before = static_cast<std::size_t>(taken.Extent());
      for (int rank = 1; rank <= taken.Extent(); ++rank) {
        const TopoDS_Shape face = taken(rank);
        for (const TopoDS_Shape& next : tangentNeighbours(face, edgeFaces)) {
          taken.Add(next);
        }
        if (sphereOnly && !axis) {
          axisFrom();
        }
        for (const auto& [next, edge] : edgeNeighbours(face, edgeFaces)) {
          if (!taken.Contains(next) && cap(next)) {
            taken.Add(next);
          }
        }
      }
      std::vector<TopoDS_Shape> now;
      for (int rank = 1; rank <= taken.Extent(); ++rank) {
        now.push_back(taken(rank));
      }
      for (const TopoDS_Shape& face : wholeFeature(input, now)) {
        taken.Add(face);
      }
    }
  };
  std::vector<std::vector<std::uint32_t>> stages;
  for (std::size_t last = given.size();;) {
    closed();
    double area = 0.0;
    for (int rank = 1; rank <= taken.Extent(); ++rank) {
      area += areaOf(taken(rank));
    }
    const auto count = static_cast<std::size_t>(taken.Extent());
    if (count - given.size() > maxFacesAdded || area > bodyArea / 2.0) {
      break;
    }
    if (count > last) {
      std::vector<std::uint32_t> ids;
      for (int rank = 1; rank <= taken.Extent(); ++rank) {
        ids.push_back(static_cast<std::uint32_t>(all.FindIndex(taken(rank))));
      }
      stages.push_back(std::move(ids));
      last = count;
    }
    std::vector<TopoDS_Shape> rounds;
    for (int rank = 1; rank <= taken.Extent(); ++rank) {
      for (const auto& [next, edge] : edgeNeighbours(taken(rank), edgeFaces)) {
        if (!taken.Contains(next) && round(next)) {
          rounds.push_back(next);
        }
      }
    }
    if (rounds.empty()) {
      break;
    }
    for (const TopoDS_Shape& face : rounds) {
      taken.Add(face);
    }
  }
  return stages;
}

}  // namespace

Solid Solid::facesMoved(std::span<const std::uint32_t> faceIds, const Motion& motion, bool cutAndPaste) const {
  const EditClock clock;
  const gp_Vec shift = toVec(motion.translation);
  const bool turns = motion.axis.has_value() && std::abs(motion.angle) > 1e-9;
  if (!turns && shift.Magnitude() < 1e-9) {
    throw std::invalid_argument("the motion is null: the faces would stay where they are");
  }
  const auto faces = guarded("moveFace", [&] { return facesById(impl_->shape, faceIds); });
  const Combined input{impl_->shape, impl_->faceNames};
  std::vector<std::string> movedNames;
  for (const std::uint32_t id : faceIds) {
    movedNames.push_back(impl_->faceNames.at(static_cast<std::size_t>(id) - 1));
  }
  const bool planar = std::all_of(faces.begin(), faces.end(), [](const TopoDS_Shape& face) { return planeOf(face).has_value(); });
  std::string adapting;
  if (!cutAndPaste && planar && !turns) {
    // Each plane moves by what the translation has along its normal; sliding in itself changes nothing.
    try {
      return soundEdit(guarded("moveFace", [&] {
        std::vector<std::pair<TopoDS_Shape, double>> offsets;
        for (const TopoDS_Shape& face : faces) {
          const double along = shift.Dot(gp_Vec(planeOf(face)->normal));
          if (std::abs(along) > 1e-9) {
            offsets.emplace_back(face, along);
          }
        }
        if (offsets.empty()) {
          throw std::invalid_argument("the motion slides each face in its own plane: nothing would change");
        }
        std::vector<std::string> dropped;
        Combined moved = flushMerged(offsetAdapting(input, offsets, &dropped), movedNames);
        requireSoundMove(input, offsets, moved);
        std::vector<std::string> absorbed = absorbedFaces(input, moved, offsets, dropped);
        auto impl = filled<Impl>(std::move(moved));
        impl->blendsDropped = std::move(dropped);
        impl->facesAbsorbed = std::move(absorbed);
        return Solid(std::move(impl));
      }));
    } catch (const std::invalid_argument&) {
      throw;
    } catch (const TooLong&) {
      throw;
    } catch (const std::runtime_error& error) {
      adapting = error.what();
    }
  }
  if (!cutAndPaste && planar && turns && faces.size() == 1) {
    return soundEdit(guarded("moveFace", [&] {
      const gp_Trsf transform = transformOf(motion);
      const auto current = planeOf(faces.front());
      return Solid(filled<Impl>(planarFaceTo(input, faces.front(), current->point.Transformed(transform), current->normal.Transformed(transform), false)));
    }));
  }
  // The faces are taken as a pocket or a boss: the body is healed without
  // them, and what the healing added or removed is put back where they go.
  const std::string whole = "the faces cannot be moved as a whole: select every face of the pocket, hole or boss they belong to";
  std::optional<Plug> plug;
  std::vector<std::string> added;
  Motion placing = motion;
  try {
    plug.emplace(plugOf(faceIds, whole));
  } catch (const TooLong&) {
    throw;
  } catch (const std::runtime_error& error) {
    // Planar faces grow only by what they run smoothly into, and only along their common normal:
    // the planar route ignores what slides a face in its plane, and so does the feature moved for them.
    std::optional<gp_Dir> normal;
    bool grows = error.what() == whole;
    if (grows && planar) {
      normal = planeOf(faces.front())->normal;
      grows = adapting.find("runs smoothly into") != std::string::npos &&
              std::all_of(faces.begin(), faces.end(), [&](const TopoDS_Shape& face) { return planeOf(face)->normal.IsParallel(*normal, 1e-7); });
    }
    if (grows) {
      if (normal) {
        const gp_Vec along = gp_Vec(*normal) * shift.Dot(gp_Vec(*normal));
        placing.translation = {along.X(), along.Y(), along.Z()};
      }
      try {
        for (const auto& stage : guarded("moveFace", [&] { return featureStages(input, faces); })) {
          try {
            plug.emplace(plugOf(stage, whole));
            for (const std::uint32_t id : stage) {
              const std::string& name = impl_->faceNames.at(static_cast<std::size_t>(id) - 1);
              if (std::find(movedNames.begin(), movedNames.end(), name) == movedNames.end()) {
                added.push_back(name);
              }
            }
            break;
          } catch (const TooLong&) {
            throw;
          } catch (const std::runtime_error&) {
            // Not whole yet: the next stage is tried.
            plug.reset();
          }
        }
      } catch (const TooLong&) {
        throw;
      } catch (const std::runtime_error&) {
        plug.reset();
      }
    }
    if (!plug) {
      throw std::runtime_error(adapting.empty() ? whole : adapting);
    }
    movedNames.insert(movedNames.end(), added.begin(), added.end());
  }
  try {
    const Solid placed = plug->healed.pluggedAt(*plug, placing, "", true);
    return soundEdit(guarded("moveFace", [&] {
      auto impl = filled<Impl>(flushMerged({placed.impl_->shape, placed.impl_->faceNames}, movedNames));
      impl->facesAdded = added;
      return Solid(std::move(impl));
    }));
  } catch (const TooLong&) {
    throw;
  } catch (const std::runtime_error& error) {
    if (!adapting.empty()) {
      throw std::runtime_error(adapting);
    }
    throw std::runtime_error(std::string("where they are moved to, the faces no longer fit the body: ") + error.what());
  }
}

namespace {

// A hole recognised, with its faces and the name of the face that plays each role
// ("wall", "tip", "end", "cbore", "cboreFloor", "csink"), as a tool of revolution names them.
struct Recognised {
  HoleForm form;
  std::vector<TopoDS_Shape> faces;
  std::map<std::string, std::string> names;
};

// The least and the most distance from an axis of the points of the edges of a face.
std::pair<double, double> radialSpan(const TopoDS_Shape& face, const gp_Ax1& axis) {
  double low = std::numeric_limits<double>::max();
  double high = 0.0;
  const gp_Lin line(axis);
  for (TopExp_Explorer edge(face, TopAbs_EDGE); edge.More(); edge.Next()) {
    if (BRep_Tool::Degenerated(TopoDS::Edge(edge.Current()))) {
      low = 0.0;
      continue;
    }
    const BRepAdaptor_Curve curve(TopoDS::Edge(edge.Current()));
    for (int k = 0; k <= 8; ++k) {
      const double away = line.Distance(curve.Value(curve.FirstParameter() + (curve.LastParameter() - curve.FirstParameter()) * k / 8.0));
      low = std::min(low, away);
      high = std::max(high, away);
    }
  }
  return {low, high};
}

Recognised recognisedHole(const Combined& input, const std::vector<TopoDS_Shape>& given) {
  TopTools_IndexedMapOfShape all;
  TopExp::MapShapes(input.shape, TopAbs_FACE, all);
  TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
  TopExp::MapShapesAndAncestors(input.shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
  const auto nameOf = [&](const TopoDS_Shape& face) { return input.names[static_cast<std::size_t>(all.FindIndex(face)) - 1]; };
  std::optional<gp_Ax1> axis;
  for (const TopoDS_Shape& face : given) {
    const BRepAdaptor_Surface surface(TopoDS::Face(face));
    if (surface.GetType() == GeomAbs_Cylinder) {
      axis = surface.Cylinder().Axis();
      break;
    }
    if (surface.GetType() == GeomAbs_Cone) {
      axis = surface.Cone().Axis();
      break;
    }
  }
  if (!axis) {
    throw std::invalid_argument("select a cylindrical or conical face of the hole");
  }
  const gp_Lin line(*axis);
  const auto coaxial = [&](const gp_Ax1& other) { return other.Direction().IsParallel(axis->Direction(), 1e-7) && line.Distance(other.Location()) < sameLength; };
  // A round face of a hole looks at its axis.
  const auto round = [&](const TopoDS_Shape& face) {
    const BRepAdaptor_Surface surface(TopoDS::Face(face));
    const bool along = (surface.GetType() == GeomAbs_Cylinder && coaxial(surface.Cylinder().Axis())) ||
                       (surface.GetType() == GeomAbs_Cone && coaxial(surface.Cone().Axis()));
    if (!along) {
      return false;
    }
    const Sample sample = middleOf(TopoDS::Face(face));
    return gp_Vec(footOn(*axis, sample.point), sample.point).Dot(sample.normal) < 0.0;
  };
  // A flat face of a hole, the floor of a counterbore or a flat bottom, is square to the axis and
  // bordered by round faces of the hole only: the face the hole opens from is not.
  const auto flat = [&](const TopoDS_Shape& face) {
    const auto plane = planeOf(face);
    if (!plane || !plane->normal.IsParallel(axis->Direction(), 1e-7)) {
      return false;
    }
    const auto around = edgeNeighbours(face, edgeFaces);
    return !around.empty() && std::all_of(around.begin(), around.end(), [&](const auto& pair) { return round(pair.first); });
  };
  Recognised hole;
  TopTools_MapOfShape taken;
  std::vector<TopoDS_Shape> pending;
  for (const TopoDS_Shape& face : given) {
    if (!round(face) && !flat(face)) {
      throw std::invalid_argument("the face " + nameOf(face) + " is not a face of a round hole coaxial with the others");
    }
    pending.push_back(face);
  }
  const auto flood = [&] {
    while (!pending.empty()) {
      const TopoDS_Shape face = pending.back();
      pending.pop_back();
      if (!taken.Add(face)) {
        continue;
      }
      hole.faces.push_back(face);
      for (const auto& [neighbour, edge] : edgeNeighbours(face, edgeFaces)) {
        if (!taken.Contains(neighbour) && (round(neighbour) || flat(neighbour))) {
          pending.push_back(neighbour);
        }
      }
    }
  };
  flood();
  const gp_Pnt origin = axis->Location();
  // A feature across the hole (a slot, a cross bore) cuts its wall into pieces that do not touch.
  // A coaxial round face of a radius the hole has belongs to it when the axis between the two is
  // out of the body all along; with material between them, it is another hole on the same axis.
  const auto radiusOf = [](const TopoDS_Shape& face) {
    const BRepAdaptor_Surface surface(TopoDS::Face(face));
    return surface.GetType() == GeomAbs_Cylinder ? surface.Cylinder().Radius() : 0.0;
  };
  const auto voidBetween = [&](double from, double to) {
    for (int k = 1; k < 16; ++k) {
      const gp_Pnt at = origin.Translated(gp_Vec(axis->Direction()) * (from + (to - from) * k / 16.0));
      if (BRepClass3d_SolidClassifier(input.shape, at, 1e-7).State() != TopAbs_OUT) {
        return false;
      }
    }
    return true;
  };
  for (bool grown = true; grown;) {
    grown = false;
    double low = std::numeric_limits<double>::max();
    double high = -std::numeric_limits<double>::max();
    std::vector<double> radii;
    for (const TopoDS_Shape& face : hole.faces) {
      const auto [from, to] = extentAlong(face, origin, gp_Vec(axis->Direction()));
      low = std::min(low, from);
      high = std::max(high, to);
      if (const double radius = radiusOf(face); radius > 0.0) {
        radii.push_back(radius);
      }
    }
    for (int id = 1; id <= all.Extent(); ++id) {
      const TopoDS_Shape& face = all(id);
      const double radius = radiusOf(face);
      if (taken.Contains(face) || !round(face) ||
          std::none_of(radii.begin(), radii.end(), [&](double known) { return std::abs(known - radius) < sameLength; })) {
        continue;
      }
      const auto [from, to] = extentAlong(face, origin, gp_Vec(axis->Direction()));
      if (to < low ? voidBetween(to, low) : from > high ? voidBetween(high, from) : true) {
        pending.push_back(face);
        grown = true;
      }
    }
    flood();
  }
  // The bottom, a tip or a flat end, says which way the hole goes; without one, the widest face is
  // at the entry. A flat end covers the axis, whether the hole was turned or cut out of a circle.
  gp_Dir direction = axis->Direction();
  const auto tip = [&](const TopoDS_Shape& face) {
    return BRepAdaptor_Surface(TopoDS::Face(face)).GetType() == GeomAbs_Cone && radialSpan(face, *axis).first < 1e-4;
  };
  const auto coversAxis = [&](const TopoDS_Shape& face) {
    const auto plane = planeOf(face);
    if (!plane) {
      return false;
    }
    const gp_Vec along(axis->Direction());
    const double across = along.Dot(gp_Vec(plane->normal));
    if (std::abs(across) < 1e-9) {
      return false;
    }
    const gp_Pnt foot = origin.Translated(along * (gp_Vec(origin, plane->point).Dot(gp_Vec(plane->normal)) / across));
    const TopAbs_State state = BRepClass_FaceClassifier(TopoDS::Face(face), foot, 1e-6).State();
    return state == TopAbs_IN || state == TopAbs_ON;
  };
  const auto bottom = [&](const TopoDS_Shape& face) { return tip(face) || coversAxis(face); };
  double low = std::numeric_limits<double>::max();
  double high = -std::numeric_limits<double>::max();
  std::optional<double> closed;
  double widest = 0.0;
  double widestAt = 0.0;
  for (const TopoDS_Shape& face : hole.faces) {
    const auto [from, to] = extentAlong(face, origin, gp_Vec(direction));
    low = std::min(low, from);
    high = std::max(high, to);
    if (bottom(face)) {
      closed = (from + to) / 2.0;
    }
    if (const double wide = radialSpan(face, *axis).second; wide > widest + sameLength) {
      widest = wide;
      widestAt = (from + to) / 2.0;
    }
  }
  if ((closed && *closed < (low + high) / 2.0) || (!closed && widestAt > (low + high) / 2.0 + sameLength)) {
    direction.Reverse();
    low = -high;
  }
  HoleForm& form = hole.form;
  form.through = !closed.has_value();
  const gp_Pnt entry = origin.Translated(gp_Vec(direction) * low);
  form.entry = {entry.X(), entry.Y(), entry.Z()};
  form.direction = {direction.X(), direction.Y(), direction.Z()};
  // The bore is the narrowest cylinder; a wider one is a counterbore.
  double bore = std::numeric_limits<double>::max();
  for (const TopoDS_Shape& face : hole.faces) {
    const BRepAdaptor_Surface surface(TopoDS::Face(face));
    if (surface.GetType() == GeomAbs_Cylinder) {
      bore = std::min(bore, surface.Cylinder().Radius());
    }
  }
  if (bore == std::numeric_limits<double>::max()) {
    throw std::invalid_argument("the hole has no cylindrical wall");
  }
  form.diameter = 2.0 * bore;
  const auto role = [&](const std::string& name, const TopoDS_Shape& face) { hole.names.emplace(name, nameOf(face)); };
  for (const TopoDS_Shape& face : hole.faces) {
    const BRepAdaptor_Surface surface(TopoDS::Face(face));
    const double deepest = extentAlong(face, entry, gp_Vec(direction)).second;
    if (surface.GetType() == GeomAbs_Cylinder && surface.Cylinder().Radius() < bore + sameLength) {
      form.depth = std::max(form.depth, deepest);
      role("wall", face);
    } else if (surface.GetType() == GeomAbs_Cylinder) {
      if (form.counterboreDiameter > 0.0 && std::abs(form.counterboreDiameter - 2.0 * surface.Cylinder().Radius()) > sameLength) {
        throw std::invalid_argument("a hole stepped more than once is not recognised");
      }
      form.counterboreDiameter = 2.0 * surface.Cylinder().Radius();
      form.counterboreDepth = std::max(form.counterboreDepth, deepest);
      role("cbore", face);
    } else if (tip(face)) {
      form.tipAngle = 2.0 * std::abs(surface.Cone().SemiAngle()) * 180.0 / std::numbers::pi;
      role("tip", face);
    } else if (surface.GetType() == GeomAbs_Cone) {
      form.countersinkDiameter = 2.0 * radialSpan(face, *axis).second;
      form.countersinkAngle = 2.0 * std::abs(surface.Cone().SemiAngle()) * 180.0 / std::numbers::pi;
      role("csink", face);
    } else if (bottom(face)) {
      role("end", face);
    } else {
      role("cboreFloor", face);
    }
  }
  if (form.counterboreDiameter > 0.0 && form.countersinkDiameter > 0.0) {
    throw std::invalid_argument("a hole both counterbored and countersunk is not recognised");
  }
  form.kind = form.counterboreDiameter > 0.0   ? HoleForm::Kind::Counterbored
              : form.countersinkDiameter > 0.0 ? HoleForm::Kind::Countersunk
                                               : HoleForm::Kind::Simple;
  return hole;
}

}  // namespace

HoleForm Solid::holeOf(std::span<const std::uint32_t> faceIds) const {
  return guarded("holeOf", [&] {
    const Combined input{impl_->shape, impl_->faceNames};
    Recognised hole = recognisedHole(input, facesById(impl_->shape, faceIds));
    TopTools_IndexedMapOfShape all;
    TopExp::MapShapes(impl_->shape, TopAbs_FACE, all);
    for (const TopoDS_Shape& face : hole.faces) {
      hole.form.faces.push_back(static_cast<std::uint32_t>(all.FindIndex(face)));
    }
    std::sort(hole.form.faces.begin(), hole.form.faces.end());
    return hole.form;
  });
}

std::vector<HoleForm> Solid::holes() const {
  return guarded("holes", [&] {
    const Combined input{impl_->shape, impl_->faceNames};
    TopTools_IndexedMapOfShape all;
    TopExp::MapShapes(impl_->shape, TopAbs_FACE, all);
    TopTools_MapOfShape seen;
    std::vector<HoleForm> found;
    for (int id = 1; id <= all.Extent(); ++id) {
      const TopoDS_Face face = TopoDS::Face(all(id));
      if (seen.Contains(face) || BRepAdaptor_Surface(face).GetType() != GeomAbs_Cylinder) {
        continue;
      }
      Recognised hole;
      try {
        hole = recognisedHole(input, {face});
      } catch (const std::invalid_argument&) {
        continue;
      } catch (const Standard_Failure&) {
        continue;
      }
      for (const TopoDS_Shape& member : hole.faces) {
        seen.Add(member);
      }
      // The bore walls, by the angle of each about the axis in one frame, must go all round.
      const gp_Dir along(hole.form.direction[0], hole.form.direction[1], hole.form.direction[2]);
      const gp_Pnt entry(hole.form.entry[0], hole.form.entry[1], hole.form.entry[2]);
      const gp_Ax3 frame(entry, along);
      constexpr int bins = 720;
      std::vector<bool> covered(bins, false);
      for (const TopoDS_Shape& member : hole.faces) {
        const BRepAdaptor_Surface surface(TopoDS::Face(member));
        if (surface.GetType() != GeomAbs_Cylinder || surface.Cylinder().Radius() > hole.form.diameter / 2.0 + sameLength) {
          continue;
        }
        double u0 = 0.0, u1 = 0.0, v0 = 0.0, v1 = 0.0;
        BRepTools::UVBounds(TopoDS::Face(member), u0, u1, v0, v1);
        const int steps = static_cast<int>(std::ceil((u1 - u0) / (std::numbers::pi / bins))) + 1;
        for (int k = 0; k <= steps; ++k) {
          const gp_Vec out(entry, surface.Value(u0 + (u1 - u0) * k / steps, (v0 + v1) / 2.0));
          const double angle = std::atan2(out.Dot(gp_Vec(frame.YDirection())), out.Dot(gp_Vec(frame.XDirection())));
          const int bin = static_cast<int>(std::floor((angle + std::numbers::pi) / (2.0 * std::numbers::pi) * bins));
          covered[static_cast<std::size_t>(std::clamp(bin, 0, bins - 1))] = true;
        }
      }
      if (std::find(covered.begin(), covered.end(), false) != covered.end()) {
        continue;
      }
      for (const TopoDS_Shape& member : hole.faces) {
        hole.form.faces.push_back(static_cast<std::uint32_t>(all.FindIndex(member)));
      }
      std::sort(hole.form.faces.begin(), hole.form.faces.end());
      found.push_back(std::move(hole.form));
    }
    return found;
  });
}

Solid Solid::holeResized(std::span<const std::uint32_t> faceIds, const HoleForm& wanted, const std::string& namePrefix) const {
  const EditClock clock;
  const Combined input{impl_->shape, impl_->faceNames};
  const Recognised hole = guarded("resizeHole", [&] { return recognisedHole(input, facesById(impl_->shape, faceIds)); });
  const double radius = wanted.diameter / 2.0;
  if (!(radius > 0.0)) {
    throw std::invalid_argument("the diameter of a hole must be strictly positive");
  }
  if (wanted.tipAngle < 0.0 || wanted.tipAngle >= 180.0) {
    throw std::invalid_argument("the tip angle of a hole lies between 0 and 180 degrees");
  }
  const Solid healed = guarded("resizeHole", [&] { return Solid(filled<Impl>(healedWithout(input, hole.faces))); });
  double bore = wanted.depth;
  double tip = 0.0;
  if (wanted.through) {
    bore = healed.extentAlong(wanted.entry, wanted.direction)[1] + 1.0;
  } else if (wanted.tipAngle > 0.0) {
    tip = radius / std::tan(wanted.tipAngle / 2.0 * std::numbers::pi / 180.0);
  }
  std::vector<OutlinePoint> outline{{0.0, 0.0, "start"}};
  double shoulder = 0.0;
  if (wanted.kind == HoleForm::Kind::Counterbored) {
    const double wide = wanted.counterboreDiameter / 2.0;
    shoulder = wanted.counterboreDepth;
    if (!(wide > radius) || !(shoulder > 0.0)) {
      throw std::invalid_argument("a counterbore is wider than its hole and has a depth");
    }
    outline.push_back({wide, 0.0, "cbore"});
    outline.push_back({wide, shoulder, "cboreFloor"});
  } else if (wanted.kind == HoleForm::Kind::Countersunk) {
    const double wide = wanted.countersinkDiameter / 2.0;
    if (!(wide > radius) || !(wanted.countersinkAngle > 0.0 && wanted.countersinkAngle < 180.0)) {
      throw std::invalid_argument("a countersink is wider than its hole, with an angle between 0 and 180 degrees");
    }
    shoulder = (wide - radius) / std::tan(wanted.countersinkAngle / 2.0 * std::numbers::pi / 180.0);
    outline.push_back({wide, 0.0, "csink"});
  }
  if (!(bore > shoulder + 1e-9)) {
    throw std::invalid_argument(shoulder > 0.0 ? "the hole is not deep enough for its counterbore or countersink" : "the depth of a hole must be strictly positive");
  }
  outline.push_back({radius, shoulder, "wall"});
  if (tip > 0.0) {
    outline.push_back({radius, bore, "tip"});
    outline.push_back({0.0, bore + tip, ""});
  } else {
    outline.push_back({radius, bore, "end"});
    outline.push_back({0.0, bore, ""});
  }
  const Solid tool = Solid::revolvedOutline(Axis{wanted.entry, wanted.direction}, outline, namePrefix);
  Solid result = healed.subtracted(tool);
  // A face of the new hole takes the name of the face that had its role, without the rank of a
  // piece; a role the body cuts into pieces (a wall across a slot) keeps the mark of each piece the
  // subtraction gave it, and pieces left with one name are ranked, so that each has its own.
  const std::string mark = namePrefix + ":";
  const auto whole = [](std::string name) {
    if (const auto signature = name.find(";("); signature != std::string::npos) {
      name.erase(signature);
    }
    if (const auto hash = name.rfind('#'); hash != std::string::npos && hash + 1 < name.size() &&
                                           std::all_of(name.begin() + static_cast<std::ptrdiff_t>(hash) + 1, name.end(), [](char c) { return std::isdigit(static_cast<unsigned char>(c)) != 0; })) {
      name.erase(hash);
    }
    return name;
  };
  std::map<std::string, std::vector<std::size_t>> pieces;
  std::vector<std::string>& names = result.impl_->faceNames;
  for (std::size_t k = 0; k < names.size(); ++k) {
    if (names[k].starts_with(mark)) {
      const std::string rest = names[k].substr(mark.size());
      const std::size_t cut = std::min(rest.find(";("), rest.find('#'));
      if (const auto known = hole.names.find(rest.substr(0, cut)); known != hole.names.end()) {
        names[k] = whole(known->second) + (cut == std::string::npos ? std::string() : rest.substr(cut));
      }
      pieces[names[k]].push_back(k);
    }
  }
  for (const auto& [name, places] : pieces) {
    if (places.size() > 1) {
      for (std::size_t rank = 0; rank < places.size(); ++rank) {
        names[places[rank]] = name + "#" + std::to_string(rank + 1);
      }
    }
  }
  return result;
}

int stepsStillRunning() { return stepsLeftRunning.load(); }

}  // namespace kernel
