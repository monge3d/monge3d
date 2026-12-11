// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "kernel_internal.hpp"

#include <BRepLib.hxx>
#include <Geom2dAPI_PointsToBSpline.hxx>
#include <Geom2d_BSplineCurve.hxx>
#include <Geom_BSplineCurve.hxx>
#include <Geom_CylindricalSurface.hxx>
#include <Geom_Plane.hxx>
#include <Message_ProgressIndicator.hxx>
#include <Message_ProgressScope.hxx>
#include <Precision.hxx>
#include <TColStd_Array1OfInteger.hxx>
#include <TColStd_Array1OfReal.hxx>
#include <TColgp_Array1OfPnt.hxx>
#include <TColgp_Array1OfPnt2d.hxx>
#include <TColgp_Array2OfPnt.hxx>
#include <TopExp_Explorer.hxx>
#include <TopoDS.hxx>
#include <TopoDS_Shell.hxx>
#include <gp_Ax3.hxx>

#include <atomic>
#include <chrono>

#include "kernel/interruption.hpp"
#include "stage_timing.hpp"

namespace kernel {

using namespace detail;
namespace {

// Stops the cut when the time given runs out, or when the user stops the update. Polled from the
// threads of the boolean.
class Clock : public Message_ProgressIndicator {
 public:
  explicit Clock(double seconds)
      : end_(std::chrono::steady_clock::now() +
             std::chrono::duration_cast<std::chrono::steady_clock::duration>(std::chrono::duration<double>(seconds))) {}

  Standard_Boolean UserBreak() override {
    if (std::chrono::steady_clock::now() > end_) {
      expired_ = true;
    }
    return expired_ || interruption::requested();
  }
  bool expired() {
    if (std::chrono::steady_clock::now() > end_) {
      expired_ = true;
    }
    return expired_;
  }

 protected:
  void Show(const Message_ProgressScope&, const Standard_Boolean) override {}

 private:
  std::chrono::steady_clock::time_point end_;
  std::atomic<bool> expired_ = false;
};

struct SectionPoint {
  double along;
  double radius;
};

// tan(30 degrees): each flank of the 60 degree profile leans by it from the radius.
constexpr double flankSlope = std::numbers::inv_sqrt3;

// The section of the groove in the half-plane through the axis, centred on the middle of the groove,
// closed. Its flanks run on a little past the diameter the face stands at, so that no corner of the
// section slides along the face, a tangency the boolean fails on; then straight out, so that the turns
// of the groove never meet.
std::vector<SectionPoint> grooveSection(const Solid::HelicalThread& thread) {
  const double pitch = thread.pitch;
  const double major = thread.majorDiameter / 2.0;
  const double minor = thread.minorDiameter / 2.0;
  const double depth = major - minor;
  const double margin = 0.2 * pitch;
  if (!thread.internal) {
    // Round a shaft: 7P/8 wide at the major diameter, the crest flat being P/8.
    const double crest = 7.0 * pitch / 16.0;
    const double root = crest - depth * flankSlope;
    if (root < pitch / 32.0) {
      throw std::invalid_argument("the minor diameter is too far under the major diameter for a 60 degree profile of this pitch");
    }
    const double past = major + 0.05 * pitch;
    const double wide = crest + 0.05 * pitch * flankSlope;
    const double out = std::max(past, thread.faceRadius) + margin;
    return {{-root, minor}, {root, minor}, {wide, past}, {wide, out}, {-wide, out}, {-wide, past}};
  }
  // In a hole: P/8 wide at the major diameter, the root flat of the nut; wider towards the minor diameter.
  const double root = pitch / 16.0;
  const double crest = root + depth * flankSlope;
  if (crest + 0.05 * pitch * flankSlope > pitch / 2.0 - pitch / 32.0) {
    throw std::invalid_argument("the minor diameter is too far under the major diameter for a 60 degree profile of this pitch");
  }
  const double past = minor - 0.05 * pitch;
  const double wide = crest + 0.05 * pitch * flankSlope;
  const double in = std::min(past, thread.faceRadius) - margin;
  if (!(in > 0.0)) {
    throw std::invalid_argument("the hole is too small for a thread of this pitch");
  }
  return {{-wide, in}, {wide, in}, {wide, past}, {root, major}, {-root, major}, {-wide, past}};
}

// The integral of the radius over the area of the section: one turn of the groove sweeps 2 pi times it.
double firstMoment(const std::vector<SectionPoint>& section) {
  double moment = 0.0;
  for (std::size_t k = 0; k < section.size(); ++k) {
    const SectionPoint& a = section[k];
    const SectionPoint& b = section[(k + 1) % section.size()];
    moment += (a.radius + b.radius) * (a.along * b.radius - b.along * a.radius);
  }
  return std::abs(moment) / 6.0;
}

// The unit circle from angle 0 to `span` as a polynomial spline whose parameter is affine in the angle.
// Its poles, turned, scaled and lifted, give the helix of every corner of the section on the same knots,
// so that two corners bound one ruled surface exactly; lifted at the Greville abscissae of the knots,
// the poles rise exactly in proportion to the angle.
struct UnitArc {
  Handle(Geom2d_BSplineCurve) curve;
  double span = 0.0;
  std::vector<double> abscissae;
  double first() const { return curve->FirstParameter(); }
  double last() const { return curve->LastParameter(); }
  double angleAt(double t) const { return (t - first()) / (last() - first()) * span; }
};

UnitArc unitArc(double span, double& deviation) {
  constexpr int samples = 25;
  TColgp_Array1OfPnt2d points(1, samples);
  TColStd_Array1OfReal parameters(1, samples);
  for (int k = 0; k < samples; ++k) {
    const double u = span * k / (samples - 1);
    points.SetValue(k + 1, gp_Pnt2d(std::cos(u), std::sin(u)));
    parameters.SetValue(k + 1, u);
  }
  const Geom2dAPI_PointsToBSpline fit(points, parameters, 3, 8, GeomAbs_C2, 1e-10);
  if (!fit.IsDone() || fit.Curve()->IsRational()) {
    throw std::runtime_error("the helix of the thread could not be built");
  }
  UnitArc arc{fit.Curve(), span, {}};
  const int degree = arc.curve->Degree();
  const int poles = arc.curve->NbPoles();
  TColStd_Array1OfReal flat(1, poles + degree + 1);
  arc.curve->KnotSequence(flat);
  for (int j = 1; j <= poles; ++j) {
    double sum = 0.0;
    for (int m = 1; m <= degree; ++m) {
      sum += flat(j + m);
    }
    arc.abscissae.push_back(sum / degree);
  }
  for (int k = 0; k <= 400; ++k) {
    const double t = arc.first() + (arc.last() - arc.first()) * k / 400.0;
    const double u = arc.angleAt(t);
    deviation = std::max(deviation, arc.curve->Value(t).Distance(gp_Pnt2d(std::cos(u), std::sin(u))));
  }
  return arc;
}

Handle(Geom2d_BSplineCurve) segment2d(const gp_Pnt2d& a, const gp_Pnt2d& b, double first, double last) {
  TColgp_Array1OfPnt2d poles(1, 2);
  poles.SetValue(1, a);
  poles.SetValue(2, b);
  TColStd_Array1OfReal knots(1, 2);
  knots.SetValue(1, first);
  knots.SetValue(2, last);
  TColStd_Array1OfInteger mults(1, 2);
  mults.Init(2);
  return new Geom2d_BSplineCurve(poles, knots, mults, 1);
}

Handle(Geom_BSplineCurve) segment3d(const gp_Pnt& a, const gp_Pnt& b) {
  TColgp_Array1OfPnt poles(1, 2);
  poles.SetValue(1, a);
  poles.SetValue(2, b);
  TColStd_Array1OfReal knots(1, 2);
  knots.SetValue(1, 0.0);
  knots.SetValue(2, 1.0);
  TColStd_Array1OfInteger mults(1, 2);
  mults.Init(2);
  return new Geom_BSplineCurve(poles, knots, mults, 1);
}

struct Bound {
  TopoDS_Edge edge;
  bool forward;
  Handle(Geom2d_Curve) pcurve;
};

// `ccw` says whether the loop, as listed, turns counter-clockwise in the parameters of the surface;
// otherwise the face is built on the reversed loop and turned over, which leaves each edge used in the
// shell as listed, opposite to the neighbour that shares it.
TopoDS_Face boundedFace(const Handle(Geom_Surface)& surface, const std::vector<Bound>& loop, bool ccw, double tolerance) {
  BRep_Builder builder;
  TopoDS_Face face;
  builder.MakeFace(face, surface, tolerance);
  TopoDS_Wire wire;
  builder.MakeWire(wire);
  for (std::size_t k = 0; k < loop.size(); ++k) {
    const Bound& bound = ccw ? loop[k] : loop[loop.size() - 1 - k];
    builder.UpdateEdge(bound.edge, bound.pcurve, surface, TopLoc_Location(), tolerance);
    builder.Add(wire, bound.edge.Oriented(bound.forward == ccw ? TopAbs_FORWARD : TopAbs_REVERSED));
  }
  wire.Closed(Standard_True);
  builder.Add(face, wire);
  return ccw ? face : TopoDS::Face(face.Reversed());
}

[[noreturn]] void outOfTime(double seconds) {
  std::ostringstream limit;
  limit << seconds;
  throw std::runtime_error("the detailed thread was given up after " + limit.str() + " seconds: make it symbolic, or shorter");
}

}  // namespace

Solid Solid::threadCut(const HelicalThread& thread, const std::string& prefix) const {
  if (sheet()) {
    throw std::runtime_error("a thread is cut in a solid body");
  }
  if (!(thread.pitch > 0.0) || !(thread.minorDiameter > 0.0) || !(thread.majorDiameter > thread.minorDiameter)) {
    throw std::invalid_argument("a thread has a pitch, and a minor diameter less than its major diameter");
  }
  if (!(thread.to > thread.from)) {
    throw std::invalid_argument("the thread is too short for its pitch");
  }
  if (thread.internal ? !(thread.faceRadius < thread.majorDiameter / 2.0) : !(thread.faceRadius > thread.minorDiameter / 2.0)) {
    throw std::invalid_argument(thread.internal ? "the hole is as large as the major diameter of the thread: nothing would be cut"
                                                : "the shaft is as thin as the minor diameter of the thread: nothing would be cut");
  }
  const std::vector<SectionPoint> section = grooveSection(thread);
  return guarded("thread", [&] {
    const Handle(Clock) clock = new Clock(thread.seconds);
    std::optional<timing::Stage> stage(std::in_place, "thread tool");
    gp_Vec along = toVec(thread.axis.direction);
    if (along.Magnitude() < 1e-12) {
      throw std::invalid_argument("the axis of the thread has no direction");
    }
    along.Normalize();
    const gp_Dir axis(along);
    const gp_Pnt first = toPnt(thread.axis.point).Translated(along * thread.from);
    const gp_Ax3 frame(first, axis);
    const gp_Vec radial(frame.XDirection());
    const gp_Vec across(frame.YDirection());
    const double hand = thread.leftHand ? -1.0 : 1.0;
    const auto place = [&](double x, double y, double z) { return first.Translated(radial * x + across * (hand * y) + along * z); };

    // The groove is the screw motion of its section, so each side of the section sweeps exactly the
    // ruled surface between the helices of its two corners, a cylinder where both stand at one radius.
    // It is built in pieces of at most half a turn: on a face of many turns, the intersections of the
    // boolean were seen to lose most of the groove.
    const double pitch = thread.pitch;
    const double span = thread.to - thread.from;
    const double turn = 2.0 * std::numbers::pi;
    const double total = turn * span / pitch;
    const int pieces = std::max(1, static_cast<int>(std::ceil(total / std::numbers::pi - 1e-9)));
    const double step = total / pieces;
    double deviation = 0.0;
    const UnitArc arc = unitArc(step, deviation);
    double outer = 0.0;
    for (const SectionPoint& corner : section) {
      outer = std::max(outer, corner.radius);
    }
    // An order under the tolerance of the edges a boolean leaves on a thread.
    if (deviation * outer > 1e-6) {
      throw std::runtime_error("the helix of the thread could not be approximated closely enough");
    }
    const double tolerance = std::max(Precision::Confusion(), 4.0 * deviation * outer);
    const auto rise = [&](double angle) { return pitch * angle / turn; };

    BRep_Builder builder;
    const std::size_t sides = section.size();
    std::vector<std::vector<TopoDS_Vertex>> corners(sides, std::vector<TopoDS_Vertex>(pieces + 1));
    for (std::size_t i = 0; i < sides; ++i) {
      for (int k = 0; k <= pieces; ++k) {
        const double angle = step * k;
        builder.MakeVertex(corners[i][k], place(section[i].radius * std::cos(angle), section[i].radius * std::sin(angle), section[i].along + rise(angle)), tolerance);
      }
    }
    TColStd_Array1OfReal knots(1, arc.curve->NbKnots());
    arc.curve->Knots(knots);
    TColStd_Array1OfInteger mults(1, arc.curve->NbKnots());
    arc.curve->Multiplicities(mults);
    const int degree = arc.curve->Degree();
    const int poleCount = arc.curve->NbPoles();
    std::vector<std::vector<Handle(Geom_BSplineCurve)>> helixCurves(sides, std::vector<Handle(Geom_BSplineCurve)>(pieces));
    std::vector<std::vector<TopoDS_Edge>> helices(sides, std::vector<TopoDS_Edge>(pieces));
    for (int k = 0; k < pieces; ++k) {
      const double start = step * k;
      for (std::size_t i = 0; i < sides; ++i) {
        TColgp_Array1OfPnt poles(1, poleCount);
        for (int j = 1; j <= poleCount; ++j) {
          const gp_Pnt2d unit = arc.curve->Pole(j).Rotated(gp::Origin2d(), start);
          poles.SetValue(j, place(section[i].radius * unit.X(), section[i].radius * unit.Y(), section[i].along + rise(start + arc.angleAt(arc.abscissae[j - 1]))));
        }
        helixCurves[i][k] = new Geom_BSplineCurve(poles, knots, mults, degree);
        builder.MakeEdge(helices[i][k], helixCurves[i][k], tolerance);
        builder.Add(helices[i][k], corners[i][k].Oriented(TopAbs_FORWARD));
        builder.Add(helices[i][k], corners[i][k + 1].Oriented(TopAbs_REVERSED));
      }
    }
    // The sides of the section at each end of a piece, from corner i to corner i + 1.
    std::vector<std::vector<TopoDS_Edge>> profiles(sides, std::vector<TopoDS_Edge>(pieces + 1));
    for (std::size_t i = 0; i < sides; ++i) {
      for (int k = 0; k <= pieces; ++k) {
        builder.MakeEdge(profiles[i][k], segment3d(BRep_Tool::Pnt(corners[i][k]), BRep_Tool::Pnt(corners[(i + 1) % sides][k])), tolerance);
        builder.Add(profiles[i][k], corners[i][k].Oriented(TopAbs_FORWARD));
        builder.Add(profiles[i][k], corners[(i + 1) % sides][k].Oriented(TopAbs_REVERSED));
      }
    }

    const double t0 = arc.first();
    const double t1 = arc.last();
    std::vector<std::vector<TopoDS_Shape>> sideFaces(sides);
    for (std::size_t i = 0; i < sides; ++i) {
      const std::size_t j = (i + 1) % sides;
      const SectionPoint& a = section[i];
      const SectionPoint& b = section[j];
      for (int k = 0; k < pieces; ++k) {
        const double u0 = step * k;
        const double u1 = u0 + step;
        if (std::abs(a.radius - b.radius) < 1e-12) {
          // Its own surface for each face: two faces on one surface would make their shared edge a seam.
          const Handle(Geom_CylindricalSurface) cylinder = new Geom_CylindricalSurface(gp_Ax3(first, axis, gp_Dir(radial)), a.radius);
          const double shift = turn * std::floor(std::min(hand * u0, hand * u1) / turn);
          const double U0 = hand * u0 - shift;
          const double U1 = hand * u1 - shift;
          const std::vector<Bound> loop = {
              {helices[i][k], true, segment2d({U0, a.along + rise(u0)}, {U1, a.along + rise(u1)}, t0, t1)},
              {profiles[i][k + 1], true, segment2d({U1, a.along + rise(u1)}, {U1, b.along + rise(u1)}, 0.0, 1.0)},
              {helices[j][k], false, segment2d({U0, b.along + rise(u0)}, {U1, b.along + rise(u1)}, t0, t1)},
              {profiles[i][k], false, segment2d({U0, a.along + rise(u0)}, {U0, b.along + rise(u0)}, 0.0, 1.0)},
          };
          sideFaces[i].push_back(boundedFace(cylinder, loop, hand * (b.along - a.along) > 0.0, tolerance));
          continue;
        }
        TColgp_Array2OfPnt poles(1, poleCount, 1, 2);
        for (int p = 1; p <= poleCount; ++p) {
          poles.SetValue(p, 1, helixCurves[i][k]->Pole(p));
          poles.SetValue(p, 2, helixCurves[j][k]->Pole(p));
        }
        TColStd_Array1OfReal vKnots(1, 2);
        vKnots.SetValue(1, 0.0);
        vKnots.SetValue(2, 1.0);
        TColStd_Array1OfInteger vMults(1, 2);
        vMults.Init(2);
        const Handle(Geom_BSplineSurface) ruled = new Geom_BSplineSurface(poles, knots, vKnots, mults, vMults, degree, 1);
        const std::vector<Bound> loop = {
            {helices[i][k], true, segment2d({t0, 0.0}, {t1, 0.0}, t0, t1)},
            {profiles[i][k + 1], true, segment2d({t1, 0.0}, {t1, 1.0}, 0.0, 1.0)},
            {helices[j][k], false, segment2d({t0, 1.0}, {t1, 1.0}, t0, t1)},
            {profiles[i][k], false, segment2d({t0, 0.0}, {t0, 1.0}, 0.0, 1.0)},
        };
        sideFaces[i].push_back(boundedFace(ruled, loop, true, tolerance));
      }
    }

    // The ends: the section itself, in the half-plane through the axis at the first and the last angle,
    // whose parameters are the radius and the height along the axis.
    double area = 0.0;
    for (std::size_t i = 0; i < sides; ++i) {
      const SectionPoint& a = section[i];
      const SectionPoint& b = section[(i + 1) % sides];
      area += a.radius * b.along - b.radius * a.along;
    }
    const auto endFace = [&](int k, bool atStart) {
      const double angle = step * k;
      const gp_Dir outward(gp_Vec(first, place(std::cos(angle), std::sin(angle), 0.0)));
      const Handle(Geom_Plane) plane = new Geom_Plane(gp_Ax3(first, outward.Crossed(axis), outward));
      std::vector<Bound> loop;
      for (std::size_t m = 0; m < sides; ++m) {
        const std::size_t i = atStart ? m : sides - 1 - m;
        const SectionPoint& a = section[i];
        const SectionPoint& b = section[(i + 1) % sides];
        loop.push_back({profiles[i][k], atStart, segment2d({a.radius, a.along + rise(angle)}, {b.radius, b.along + rise(angle)}, 0.0, 1.0)});
      }
      return boundedFace(plane, loop, (area > 0.0) == atStart, tolerance);
    };
    const TopoDS_Face startCap = endFace(0, true);
    const TopoDS_Face endCap = endFace(pieces, false);

    for (std::size_t i = 0; i < sides; ++i) {
      for (int k = 0; k < pieces; ++k) {
        builder.Range(helices[i][k], t0, t1);
      }
      for (int k = 0; k <= pieces; ++k) {
        builder.Range(profiles[i][k], 0.0, 1.0);
      }
    }
    TopoDS_Shell shell;
    builder.MakeShell(shell);
    for (const auto& faces : sideFaces) {
      for (const TopoDS_Shape& face : faces) {
        builder.Add(shell, face);
      }
    }
    builder.Add(shell, startCap);
    builder.Add(shell, endCap);
    shell.Closed(Standard_True);
    BRepLib::SameParameter(shell, tolerance);
    TopoDS_Shape tool = outwardSolid(shell);
    const double expected = span / pitch * turn * firstMoment(section);
    // Its volume is checked, not its validity: the analysis of several hundred ruled faces took longer
    // than the cut, and the result is analysed anyway.
    stage.emplace("thread tool volume");
    const double swept = volumeOf(tool);
    if (std::abs(swept - expected) > 0.01 * expected) {
      throw std::runtime_error("the helical groove of the thread came out wrong: make it symbolic");
    }

    stage.emplace("thread tool names");
    FaceNaming toolNaming;
    // Numbered by piece rather than by position: ordering hundreds of curved
    // faces by their centroids took seconds.
    for (std::size_t i = 0; i < sides; ++i) {
      for (std::size_t k = 0; k < sideFaces[i].size(); ++k) {
        toolNaming.bind({sideFaces[i][k]}, prefix + ":flank:" + std::to_string(i + 1) + "#" + std::to_string(k + 1));
      }
    }
    toolNaming.bind({startCap}, prefix + ":start");
    toolNaming.bind({endCap}, prefix + ":end");
    const std::vector<std::string> toolNames = toolNaming.inOrder(tool, prefix + ":");
    if (clock->expired()) {
      outOfTime(thread.seconds);
    }

    stage.emplace("thread cut");
    BRepAlgoAPI_Cut maker;
    TopTools_ListOfShape arguments;
    arguments.Append(impl_->shape);
    TopTools_ListOfShape tools;
    tools.Append(tool);
    maker.SetArguments(arguments);
    maker.SetTools(tools);
    maker.SetUseOBB(Standard_True);
    maker.Build(clock->Start());
    if (interruption::requested()) {
      interruption::check();
    }
    if (clock->expired()) {
      outOfTime(thread.seconds);
    }
    if (!maker.IsDone()) {
      throw std::runtime_error("the thread could not be cut in the body");
    }
    stage.emplace("thread volumes");
    auto impl = std::make_unique<Impl>();
    impl->shape = maker.Shape();
    const double before = volumeOf(impl_->shape);
    const double removed = before - volumeOf(impl->shape);
    if (removed <= negligibleVolume(before)) {
      throw std::runtime_error("the thread does not go into the body");
    }
    // The boolean has been seen to drop most of the body on a helical tool: a cut never takes more
    // than the tool holds, nor leaves the body without a solid.
    if (removed > swept * (1.0 + 1e-6) || !TopExp_Explorer(impl->shape, TopAbs_SOLID).More()) {
      throw std::runtime_error("cutting the thread gave a wrong body: make it symbolic");
    }
    stage.emplace("thread check");
    if (!BRepCheck_Analyzer(impl->shape).IsValid()) {
      throw std::runtime_error("cutting the thread produced an invalid solid: make it symbolic");
    }
    ShapeStats checked;
    checked.valid = true;
    impl->stats->stats = StatsMemo{impl->shape, checked, true, false, false};
    stage.emplace("thread names");
    FaceNaming naming;
    inheritNames(maker, impl_->shape, impl_->faceNames, naming);
    inheritNames(maker, tool, toolNames, naming);
    impl->faceNames = naming.inOrder(impl->shape, "boolean:");
    return Solid(std::move(impl));
  });
}

}  // namespace kernel
