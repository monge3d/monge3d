// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <chrono>
#include <cmath>
#include <fstream>
#include <functional>
#include <numbers>
#include <string>
#include <vector>

#include <catch2/catch_test_macros.hpp>
#include <catch2/matchers/catch_matchers_floating_point.hpp>
#include <slvs.h>

#include "assembly_solver.hpp"

// The comparison decision 25 of docs/DECISIONS.md owed: small mechanisms and
// placements, each solved by the solver of assemblies and checked against
// poses worked out by hand, then, where the equations have a counterpart
// there, by SolveSpace's solver with every body emulated by four points held
// together by six distances. That second solver is an oracle of these tests
// only; nothing of the engine uses it for assemblies.

using Catch::Matchers::WithinAbs;
using model::assembly::Constraint;
using model::assembly::Equation;
using model::assembly::Options;
using model::assembly::Problem;
using model::assembly::Solution;
using Vec3 = model::assembly::Vec3;
using Pose = kernel::Placement;
using Kind = Equation::Kind;

namespace {

constexpr int ground = Equation::ground;
constexpr double pi = std::numbers::pi;

Vec3 operator+(const Vec3& a, const Vec3& b) { return {a[0] + b[0], a[1] + b[1], a[2] + b[2]}; }
Vec3 operator-(const Vec3& a, const Vec3& b) { return {a[0] - b[0], a[1] - b[1], a[2] - b[2]}; }
Vec3 operator*(const Vec3& a, double k) { return {a[0] * k, a[1] * k, a[2] * k}; }
double dot(const Vec3& a, const Vec3& b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
Vec3 cross(const Vec3& a, const Vec3& b) { return {a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]}; }
double norm(const Vec3& a) { return std::sqrt(dot(a, a)); }

Vec3 turned(const Vec3& v, Vec3 axis, double degrees) {
  axis = axis * (1.0 / norm(axis));
  const double angle = degrees * pi / 180.0;
  return v * std::cos(angle) + cross(axis, v) * std::sin(angle) + axis * (dot(axis, v) * (1.0 - std::cos(angle)));
}

Pose pose(const Vec3& origin, const Vec3& axis = {0.0, 0.0, 1.0}, double degrees = 0.0) {
  return {origin, turned({1.0, 0.0, 0.0}, axis, degrees), turned({0.0, 1.0, 0.0}, axis, degrees), turned({0.0, 0.0, 1.0}, axis, degrees)};
}

Vec3 direction(const Pose& p, const Vec3& local) { return p.x * local[0] + p.y * local[1] + p.z * local[2]; }
Vec3 point(const Pose& p, const Vec3& local) { return p.origin + direction(p, local); }

// What a case expects of the poses found: a number worked out by hand.
struct Expected {
  std::string what;
  std::function<double(const std::vector<Pose>&)> measure;
  double value = 0.0;
};

enum class Oracle {
  // Its equations have no counterpart there, or the constraints are redundant, which that solver refuses.
  None,
  // Compared, and reported; a start it is not expected to leave does not fail the test.
  Reported,
  Required,
};

struct Case {
  std::string name;
  std::vector<Pose> start;
  std::vector<Constraint> constraints;
  std::vector<Expected> expected;
  int dof = 0;
  Oracle oracle = Oracle::Required;
  std::vector<std::uint32_t> conflicting;
  std::vector<std::uint32_t> redundant;

  // Geometry is given in the coordinates of each body, as it is when the case starts.
  Vec3 at(int body, const Vec3& local) const { return body == ground ? local : point(start[static_cast<std::size_t>(body)], local); }
  Vec3 along(int body, const Vec3& local) const { return body == ground ? local : direction(start[static_cast<std::size_t>(body)], local); }

  void add(Kind kind, int a, const Vec3& pa, const Vec3& da, int b, const Vec3& pb, const Vec3& db, double value = 0.0, double sign = 1.0) {
    Equation e;
    e.kind = kind;
    e.a = a;
    e.b = b;
    e.pointA = at(a, pa);
    e.directionA = along(a, da);
    e.pointB = at(b, pb);
    e.directionB = along(b, db);
    e.value = value;
    e.sign = sign;
    constraints.push_back({static_cast<std::uint32_t>(constraints.size() + 1), {e}});
  }

  // A body lying in a plane of the ground: 3 freedoms left.
  void planar(int body, double height) {
    add(Kind::Parallel, body, {}, {0, 0, 1}, ground, {}, {0, 0, 1});
    add(Kind::OnPlane, ground, {0, 0, height}, {0, 0, 1}, body, {}, {0, 0, 1});
  }
  // A pin along Z through a point of each of two bodies that are already in a plane.
  void pin(int a, const Vec3& pa, int b, const Vec3& pb) { add(Kind::OnLine, a, pa, {0, 0, 1}, b, pb, {0, 0, 1}); }
  // Three points on a plane, two on a second, one on a third: no freedom left, nothing redundant.
  void fixture(int body, int on, const Vec3& corner) {
    for (const Vec3& p : {Vec3{0, 0, 0}, Vec3{10, 0, 0}, Vec3{0, 20, 0}}) {
      add(Kind::OnPlane, on, corner, {0, 0, 1}, body, p, {0, 0, 1});
    }
    for (const Vec3& p : {Vec3{0, 0, 0}, Vec3{10, 0, 0}}) {
      add(Kind::OnPlane, on, corner, {0, 1, 0}, body, p, {0, 0, 1});
    }
    add(Kind::OnPlane, on, corner, {1, 0, 0}, body, {0, 0, 0}, {0, 0, 1});
  }
  void expect(std::string what, std::function<double(const std::vector<Pose>&)> measure, double value) {
    expected.push_back({std::move(what), std::move(measure), value});
  }
};

Problem problemOf(const Case& c) {
  Problem problem;
  problem.poses = c.start;
  problem.weights.assign(c.start.size(), 1.0);
  problem.constraints = c.constraints;
  problem.scale = 100.0;
  return problem;
}

// SolveSpace's solver on the same equations.
struct Emulated {
  bool translated = true;
  int result = -1;
  int dof = -1;
  double seconds = 0.0;
  std::vector<Pose> poses;
};

class Emulation {
 public:
  explicit Emulation(const Case& c) : case_(c) {
    for (const Pose& start : c.start) {
      std::array<Slvs_hEntity, 4> base{};
      const Vec3 corner = point(start, offset_);
      base[0] = free(corner);
      base[1] = free(corner + start.x * span_);
      base[2] = free(corner + start.y * span_);
      base[3] = free(corner + start.z * span_);
      for (std::size_t i = 0; i < 4; ++i) {
        for (std::size_t j = i + 1; j < 4; ++j) {
          constrain(SLVS_C_PT_PT_DISTANCE, i == 0 ? span_ : span_ * std::numbers::sqrt2, base[i], base[j], 0, 0);
        }
      }
      bases_.push_back(base);
    }
    for (const Constraint& constraint : c.constraints) {
      for (const Equation& e : constraint.equations) {
        translate(e);
      }
    }
  }

  Emulated solve() {
    Emulated out;
    out.translated = translated_;
    if (!translated_) {
      return out;
    }
    Slvs_System system{};
    std::vector<Slvs_hConstraint> failed(constraints_.size() + 1);
    system.param = params_.data();
    system.params = static_cast<int>(params_.size());
    system.entity = entities_.data();
    system.entities = static_cast<int>(entities_.size());
    system.constraint = constraints_.data();
    system.constraints = static_cast<int>(constraints_.size());
    system.failed = failed.data();
    system.faileds = static_cast<int>(failed.size());
    system.calculateFaileds = 0;
    const auto since = std::chrono::steady_clock::now();
    Slvs_Solve(&system, moving_);
    out.seconds = std::chrono::duration<double>(std::chrono::steady_clock::now() - since).count();
    out.result = system.result;
    out.dof = system.dof;
    for (const auto& base : bases_) {
      const Vec3 corner = read(base[0]);
      Pose found;
      found.x = (read(base[1]) - corner) * (1.0 / span_);
      found.y = (read(base[2]) - corner) * (1.0 / span_);
      found.z = (read(base[3]) - corner) * (1.0 / span_);
      found.origin = corner - direction(found, offset_);
      out.poses.push_back(found);
    }
    return out;
  }

 private:
  Slvs_hParam param(Slvs_hGroup group, double value) {
    params_.push_back(Slvs_MakeParam(static_cast<Slvs_hParam>(params_.size() + 1), group, value));
    return params_.back().h;
  }
  Slvs_hEntity made(const Slvs_Entity& entity) {
    entities_.push_back(entity);
    return entity.h;
  }
  Slvs_hEntity next() const { return static_cast<Slvs_hEntity>(entities_.size() + 1); }
  Slvs_hEntity pointIn(Slvs_hGroup group, const Vec3& p) {
    const Slvs_hParam x = param(group, p[0]);
    const Slvs_hParam y = param(group, p[1]);
    const Slvs_hParam z = param(group, p[2]);
    return made(Slvs_MakePoint3d(next(), group, x, y, z));
  }
  Slvs_hEntity free(const Vec3& p) { return pointIn(moving_, p); }
  Vec3 read(Slvs_hEntity point) const {
    const Slvs_Entity& entity = entities_[point - 1];
    return {params_[entity.param[0] - 1].val, params_[entity.param[1] - 1].val, params_[entity.param[2] - 1].val};
  }
  void constrain(int type, double value, Slvs_hEntity ptA, Slvs_hEntity ptB, Slvs_hEntity entityA, Slvs_hEntity entityB) {
    constraints_.push_back(Slvs_MakeConstraint(static_cast<Slvs_hConstraint>(constraints_.size() + 1), moving_, type, SLVS_FREE_IN_3D, value,
                                               ptA, ptB, entityA, entityB));
  }

  // A point that moves with a body: held by its distances to the three base points it is furthest from the plane of.
  Slvs_hEntity attached(int body, const Vec3& world) {
    if (body == ground) {
      return pointIn(fixed_, world);
    }
    const auto& base = bases_[static_cast<std::size_t>(body)];
    std::array<Vec3, 4> at{};
    for (std::size_t k = 0; k < 4; ++k) {
      at[k] = read(base[k]);
    }
    std::size_t left = 0;
    double best = -1.0;
    for (std::size_t out = 0; out < 4; ++out) {
      const std::array<std::size_t, 3> three{(out + 1) % 4, (out + 2) % 4, (out + 3) % 4};
      const double volume = std::abs(dot(cross(at[three[1]] - at[three[0]], at[three[2]] - at[three[0]]), world - at[three[0]]));
      if (volume > best) {
        best = volume;
        left = out;
      }
    }
    const Slvs_hEntity made = free(world);
    for (std::size_t k = 0; k < 4; ++k) {
      if (k != left) {
        constrain(SLVS_C_PT_PT_DISTANCE, norm(world - at[k]), made, base[k], 0, 0);
      }
    }
    return made;
  }

  // From the far end to the near one: the vector of a segment is its first point minus its second there.
  Slvs_hEntity line(int body, const Vec3& from, const Vec3& along) {
    const Slvs_hEntity far = attached(body, from + along * span_);
    const Slvs_hEntity near = attached(body, from);
    const Slvs_hGroup group = body == ground ? fixed_ : moving_;
    return made(Slvs_MakeLineSegment(next(), group, SLVS_FREE_IN_3D, far, near));
  }

  void translate(const Equation& e) {
    // A direction alone is carried by a segment somewhere in its body.
    const auto lineA = [&](const Vec3& through) { return line(e.a, through, e.directionA); };
    const auto lineB = [&](const Vec3& through) { return line(e.b, through, e.directionB); };
    const auto anywhere = [&](int body) { return body == ground ? Vec3{1.0, 2.0, 3.0} : point(case_.start[static_cast<std::size_t>(body)], {2.0, 3.0, 5.0}); };
    switch (e.kind) {
      case Kind::Parallel: {
        // The parallel constraint of that library aborts in space (version 3.1): a direction
        // is parallel to another when it is square to two directions that are square to it.
        Vec3 world{};
        world[std::abs(e.directionB[0]) <= std::abs(e.directionB[1]) && std::abs(e.directionB[0]) <= std::abs(e.directionB[2]) ? 0
              : std::abs(e.directionB[1]) <= std::abs(e.directionB[2]) ? 1 : 2] = 1.0;
        Vec3 u = cross(e.directionB, world);
        u = u * (1.0 / norm(u));
        const Vec3 v = cross(e.directionB, u);
        const Slvs_hEntity first = lineA(anywhere(e.a));
        constrain(SLVS_C_PERPENDICULAR, 0.0, 0, 0, first, line(e.b, anywhere(e.b), u));
        constrain(SLVS_C_PERPENDICULAR, 0.0, 0, 0, first, line(e.b, anywhere(e.b), v));
        return;
      }
      case Kind::Perpendicular:
        constrain(SLVS_C_PERPENDICULAR, 0.0, 0, 0, lineA(anywhere(e.a)), lineB(anywhere(e.b)));
        return;
      case Kind::Coincident:
        constrain(SLVS_C_POINTS_COINCIDENT, 0.0, attached(e.a, e.pointA), attached(e.b, e.pointB), 0, 0);
        return;
      case Kind::OnPlane: {
        // The plane is moved by the distance, so that no sign convention of the other solver is relied on.
        const Vec3 through = e.pointA + e.directionA * e.value;
        constrain(SLVS_C_PROJ_PT_DISTANCE, 0.0, attached(e.a, through), attached(e.b, e.pointB), lineA(through), 0);
        return;
      }
      case Kind::OnLine:
        constrain(SLVS_C_PT_ON_LINE, 0.0, attached(e.b, e.pointB), 0, lineA(e.pointA), 0);
        return;
      case Kind::PointDistance:
        constrain(SLVS_C_PT_PT_DISTANCE, e.value, attached(e.a, e.pointA), attached(e.b, e.pointB), 0, 0);
        return;
      case Kind::LineDistance:
        constrain(SLVS_C_PT_LINE_DISTANCE, e.value, attached(e.b, e.pointB), 0, lineA(e.pointA), 0);
        return;
      default:
        translated_ = false;
        return;
    }
  }

  const Case& case_;
  const Slvs_hGroup fixed_ = 1;
  const Slvs_hGroup moving_ = 2;
  const double span_ = 37.0;
  const Vec3 offset_{3.1, 4.3, 5.7};
  bool translated_ = true;
  std::vector<Slvs_Param> params_;
  std::vector<Slvs_Entity> entities_;
  std::vector<Slvs_Constraint> constraints_;
  std::vector<std::array<Slvs_hEntity, 4>> bases_;
};

// The figures of a run are kept beside the logs of the gate when there is such a place, in the working directory otherwise.
std::string reportPath(const char* name) {
  const std::string logs = "/work/.logs/";
  return (std::ifstream(logs + "engine-tests.log").good() ? logs : std::string()) + name;
}

std::vector<Case> corpus() {
  std::vector<Case> all;
  const auto begin = [&](std::string name, std::vector<Pose> start, int dof, Oracle oracle = Oracle::Required) -> Case& {
    all.push_back({std::move(name), std::move(start), {}, {}, dof, oracle, {}, {}});
    return all.back();
  };
  const auto originOf = [](std::size_t body, std::size_t k) { return [=](const std::vector<Pose>& p) { return p[body].origin[k]; }; };
  const Pose tilted = pose({37.0, 41.0, 55.0}, {1.0, 2.0, 3.0}, 25.0);

  {
    Case& c = begin("1 brick laid on a plate", {tilted}, 3);
    c.add(Kind::Parallel, 0, {}, {0, 0, -1}, ground, {}, {0, 0, 1}, 0.0, -1.0);
    c.add(Kind::OnPlane, ground, {0, 0, 10}, {0, 0, 1}, 0, {}, {0, 0, 1});
    c.expect("height", originOf(0, 2), 10.0);
    c.expect("upright", [](const std::vector<Pose>& p) { return p[0].z[2]; }, 1.0);
  }
  {
    Case& c = begin("2 brick in a corner, 3-2-1", {tilted}, 0);
    c.fixture(0, ground, {5.0, 0.0, 10.0});
    c.expect("x", originOf(0, 0), 5.0);
    c.expect("y", originOf(0, 1), 0.0);
    c.expect("z", originOf(0, 2), 10.0);
    c.expect("upright", [](const std::vector<Pose>& p) { return p[0].z[2]; }, 1.0);
    c.expect("square", [](const std::vector<Pose>& p) { return p[0].x[0]; }, 1.0);
  }
  {
    Case& c = begin("3 hinge: door on its pin, resting on a plane", {pose({12.0, -7.0, 31.0}, {2.0, 1.0, 0.5}, 40.0)}, 1);
    c.add(Kind::Parallel, ground, {}, {0, 0, 1}, 0, {}, {0, 0, 1});
    c.add(Kind::OnLine, ground, {20, 30, 0}, {0, 0, 1}, 0, {}, {0, 0, 1});
    c.add(Kind::OnPlane, ground, {0, 0, 4}, {0, 0, 1}, 0, {}, {0, 0, 1});
    c.expect("on the axis, x", originOf(0, 0), 20.0);
    c.expect("on the axis, y", originOf(0, 1), 30.0);
    c.expect("height", originOf(0, 2), 4.0);
    c.expect("axis", [](const std::vector<Pose>& p) { return p[0].z[2]; }, 1.0);
  }
  {
    Case& c = begin("4 slider on a rail", {pose({3.0, 9.0, -4.0}, {1.0, 1.0, 0.0}, 20.0)}, 1);
    c.add(Kind::Parallel, ground, {}, {1, 0, 0}, 0, {}, {1, 0, 0});
    c.add(Kind::OnLine, ground, {0, 5, 2}, {1, 0, 0}, 0, {}, {1, 0, 0});
    c.add(Kind::Perpendicular, ground, {}, {0, 0, 1}, 0, {}, {0, 1, 0});
    c.expect("on the rail, y", originOf(0, 1), 5.0);
    c.expect("on the rail, z", originOf(0, 2), 2.0);
    c.expect("not turned about the rail", [](const std::vector<Pose>& p) { return std::abs(p[0].y[1]); }, 1.0);
  }
  {
    Case& c = begin("5 pin in a hole, shoulder on the face", {pose({70.0, 20.0, 60.0}, {1.0, 0.0, 0.0}, 100.0)}, 1, Oracle::Reported);
    c.add(Kind::Parallel, 0, {}, {0, 0, 1}, ground, {}, {0, 0, 1}, 0.0, -1.0);
    c.add(Kind::OnLine, ground, {50, 50, 0}, {0, 0, 1}, 0, {}, {0, 0, 1});
    c.add(Kind::OnPlane, ground, {0, 0, 10}, {0, 0, 1}, 0, {0, 0, 0}, {0, 0, 1});
    c.expect("x", originOf(0, 0), 50.0);
    c.expect("y", originOf(0, 1), 50.0);
    c.expect("z", originOf(0, 2), 10.0);
    c.expect("pointing down", [](const std::vector<Pose>& p) { return p[0].z[2]; }, -1.0);
  }
  // Four-bar: ground 100, crank 30, coupler 90, rocker 60, each bar along its own X from its origin.
  const auto fourBar = [&](Case& c) {
    for (int bar = 0; bar < 3; ++bar) {
      c.planar(bar, 10.0);
    }
    c.pin(ground, {0, 0, 0}, 0, {0, 0, 0});
    c.pin(ground, {100, 0, 0}, 2, {0, 0, 0});
    c.pin(0, {30, 0, 0}, 1, {0, 0, 0});
    c.pin(1, {90, 0, 0}, 2, {60, 0, 0});
    c.expect("loop closed", [](const std::vector<Pose>& p) { return norm(point(p[1], {90, 0, 0}) - point(p[2], {60, 0, 0})); }, 0.0);
    c.expect("crank on its pivot", [](const std::vector<Pose>& p) { return norm(p[0].origin - Vec3{0, 0, 10}); }, 0.0);
    c.expect("rocker on its pivot", [](const std::vector<Pose>& p) { return norm(p[2].origin - Vec3{100, 0, 10}); }, 0.0);
  };
  {
    // The bars as they are added, all along X: a dead centre, 40 short of closing.
    Case& c = begin("6 four-bar closed from its bars in line", {pose({0, 0, 10}), pose({30, 0, 10}), pose({100, 0, 10})}, 1, Oracle::Reported);
    fourBar(c);
  }
  {
    Case& c = begin("7 four-bar, crank at 60 degrees", {pose({0, 0, 10}, {0, 0, 1}, 50.0), pose({20, 20, 10}, {0, 0, 1}, 20.0), pose({100, 0, 10}, {0, 0, 1}, 100.0)}, 0);
    fourBar(c);
    // The crank is held at 60 degrees by the distance from its tip to the pivot of the rocker: sqrt(85^2 + 30^2 sin^2 60).
    c.add(Kind::PointDistance, ground, {100, 0, 10}, {0, 0, 1}, 0, {30, 0, 0}, {0, 0, 1}, std::sqrt(7900.0));
    c.expect("crank tip, x", [](const std::vector<Pose>& p) { return point(p[0], {30, 0, 0})[0]; }, 15.0);
    // Law of cosines in the triangle tip, coupler end, rocker pivot: (60^2 + 7900 - 90^2) / 2.
    c.expect("rocker against the crank tip", [](const std::vector<Pose>& p) {
      const Vec3 pivot{100, 0, 10};
      return dot(point(p[0], {30, 0, 0}) - pivot, point(p[2], {60, 0, 0}) - pivot);
    }, 1700.0);
  }
  {
    // Crank 20 about the origin, rod 50, slider along X. The crank tip is held on the plane x = 10: 60 degrees.
    Case& c = begin("8 slider-crank", {pose({0, 0, 0}, {0, 0, 1}, 50.0), pose({12, 15, 0}, {0, 0, 1}, -15.0), pose({60, 0, 0})}, 0);
    c.planar(0, 0.0);
    c.planar(1, 0.0);
    c.pin(ground, {0, 0, 0}, 0, {0, 0, 0});
    c.pin(0, {20, 0, 0}, 1, {0, 0, 0});
    c.add(Kind::Parallel, ground, {}, {1, 0, 0}, 2, {}, {1, 0, 0});
    c.add(Kind::OnLine, ground, {0, 0, 0}, {1, 0, 0}, 2, {}, {1, 0, 0});
    c.add(Kind::Perpendicular, ground, {}, {0, 0, 1}, 2, {}, {0, 1, 0});
    c.pin(1, {50, 0, 0}, 2, {0, 0, 0});
    c.add(Kind::OnPlane, ground, {10, 0, 0}, {1, 0, 0}, 0, {20, 0, 0}, {0, 0, 1});
    c.expect("slider", originOf(2, 0), 10.0 + std::sqrt(2500.0 - 300.0));
    c.expect("crank tip, height", [](const std::vector<Pose>& p) { return std::abs(point(p[0], {20, 0, 0})[1]); }, 20.0 * std::sin(pi / 3.0));
  }
  {
    // Bricks 30 high, each in the corner the one below offers, 2 further along X and 3 along Y.
    std::vector<Pose> start;
    start.reserve(5);
    for (int k = 0; k < 5; ++k) {
      start.push_back(pose({4.0 * k - 3.0, 7.0 - 2.0 * k, 35.0 * k + 12.0}, {1.0, k + 1.0, 2.0}, 10.0 + 7.0 * k));
    }
    Case& c = begin("9 tower of five bricks", start, 0);
    c.fixture(0, ground, {0.0, 0.0, 10.0});
    for (int k = 1; k < 5; ++k) {
      c.fixture(k, k - 1, {2.0, 3.0, 30.0});
    }
    c.expect("top, x", originOf(4, 0), 8.0);
    c.expect("top, y", originOf(4, 1), 12.0);
    c.expect("top, z", originOf(4, 2), 130.0);
    c.expect("top upright", [](const std::vector<Pose>& p) { return p[4].z[2]; }, 1.0);
  }
  {
    // Six bricks 10 wide in a row, 5 apart, the first 5 from the edge.
    std::vector<Pose> start;
    start.reserve(6);
    for (int k = 0; k < 6; ++k) {
      start.push_back(pose({3.0 + 16.0 * k, 4.0, 59.0}, {0.3, 1.0, 0.2}, 8.0));
    }
    Case& c = begin("10 row of six bricks", start, 0);
    for (int k = 0; k < 6; ++k) {
      for (const Vec3& p : {Vec3{0, 0, 0}, Vec3{10, 0, 0}, Vec3{0, 20, 0}}) {
        c.add(Kind::OnPlane, ground, {0, 0, 10}, {0, 0, 1}, k, p, {0, 0, 1});
      }
      for (const Vec3& p : {Vec3{0, 0, 0}, Vec3{10, 0, 0}}) {
        c.add(Kind::OnPlane, ground, {0, 0, 0}, {0, 1, 0}, k, p, {0, 0, 1});
      }
      if (k == 0) {
        c.add(Kind::OnPlane, ground, {0, 0, 0}, {1, 0, 0}, 0, {0, 0, 0}, {0, 0, 1}, 5.0);
      } else {
        c.add(Kind::OnPlane, k - 1, {10, 0, 0}, {1, 0, 0}, k, {0, 0, 0}, {0, 0, 1}, 5.0);
      }
    }
    c.expect("last, x", originOf(5, 0), 80.0);
    c.expect("last, z", originOf(5, 2), 10.0);
  }
  // Three bricks sliding along X on a plate, tied in a ring by four distances.
  const auto ring = [&](Case& c, double closing) {
    for (int k = 0; k < 3; ++k) {
      c.add(Kind::Parallel, ground, {}, {0, 0, 1}, k, {}, {0, 0, 1});
      c.add(Kind::OnPlane, ground, {0, 0, 10}, {0, 0, 1}, k, {}, {0, 0, 1});
      c.add(Kind::Parallel, ground, {}, {0, 1, 0}, k, {}, {0, 1, 0});
      c.add(Kind::OnPlane, ground, {0, 0, 0}, {0, 1, 0}, k, {}, {0, 0, 1});
    }
    c.add(Kind::OnPlane, 0, {10, 0, 0}, {1, 0, 0}, 1, {}, {0, 0, 1}, 5.0);
    c.add(Kind::OnPlane, 1, {10, 0, 0}, {1, 0, 0}, 2, {}, {0, 0, 1}, 5.0);
    c.add(Kind::OnPlane, ground, {100, 0, 0}, {1, 0, 0}, 2, {10, 0, 0}, {0, 0, 1}, -50.0);
    c.add(Kind::OnPlane, ground, {0, 0, 0}, {1, 0, 0}, 0, {}, {0, 0, 1}, closing);
  };
  const std::vector<Pose> three{pose({0, 5, 50}), pose({30, 5, 50}), pose({60, 5, 50})};
  {
    Case& c = begin("11 ring of distances that agree", three, 0, Oracle::None);
    ring(c, 10.0);
    c.redundant = {13, 14, 15, 16};
    c.expect("first", originOf(0, 0), 10.0);
    c.expect("last", originOf(2, 0), 40.0);
  }
  {
    Case& c = begin("12 ring of distances that do not agree", three, 0, Oracle::None);
    ring(c, 12.0);
    c.conflicting = {13, 14, 15, 16};
    // The last made gives way: the three others place the bricks.
    c.expect("first", originOf(0, 0), 10.0);
    c.expect("last", originOf(2, 0), 40.0);
  }
  {
    // Sides 30 and 40 on a base of 50: the apex is at (18, 24) or (18, -24).
    Case& c = begin("13 triangle 3-4-5 closed by its apex", {pose({0, 0, 0}, {0, 0, 1}, 40.0), pose({50, 0, 0}, {0, 0, 1}, 150.0)}, 0);
    c.planar(0, 0.0);
    c.planar(1, 0.0);
    c.pin(ground, {0, 0, 0}, 0, {0, 0, 0});
    c.pin(ground, {50, 0, 0}, 1, {0, 0, 0});
    c.pin(0, {30, 0, 0}, 1, {40, 0, 0});
    c.expect("apex, x", [](const std::vector<Pose>& p) { return point(p[0], {30, 0, 0})[0]; }, 18.0);
    c.expect("apex, y", [](const std::vector<Pose>& p) { return std::abs(point(p[0], {30, 0, 0})[1]); }, 24.0);
  }
  {
    Case& c = begin("14 two balls touching", {pose({40.0, 10.0, 5.0}, {1.0, 0.0, 1.0}, 33.0)}, 5, Oracle::Reported);
    c.add(Kind::PointDistance, ground, {0, 0, 0}, {0, 0, 1}, 0, {0, 0, 0}, {0, 0, 1}, 25.0);
    c.expect("centres apart", [](const std::vector<Pose>& p) { return norm(p[0].origin); }, 25.0);
    // The nearest solution: along the line the centre was on.
    c.expect("straight in", [](const std::vector<Pose>& p) { return dot(p[0].origin, Vec3{40.0, 10.0, 5.0}) / (25.0 * std::sqrt(1725.0)); }, 1.0);
  }
  {
    Case& c = begin("15 half a degree between faces that start parallel", {pose({10, 10, 10})}, 5, Oracle::None);
    c.add(Kind::Angle, ground, {}, {1, 0, 0}, 0, {}, {1, 0, 0}, std::cos(0.5 * pi / 180.0));
    c.expect("angle", [](const std::vector<Pose>& p) { return std::acos(std::min(1.0, p[0].x[0])) * 180.0 / pi; }, 0.5);
  }
  {
    Case& c = begin("16 perpendicular from parallel", {pose({10, 10, 10})}, 5, Oracle::Reported);
    c.add(Kind::Perpendicular, ground, {}, {1, 0, 0}, 0, {}, {1, 0, 0});
    c.expect("at right angles", [](const std::vector<Pose>& p) { return p[0].x[0]; }, 0.0);
  }
  {
    Case& c = begin("17 a mate reversed: the brick turns over", {pose({10, 10, 10})}, 3, Oracle::None);
    c.add(Kind::Parallel, ground, {}, {0, 0, 1}, 0, {}, {0, 0, 1}, 0.0, -1.0);
    c.add(Kind::OnPlane, ground, {0, 0, 10}, {0, 0, 1}, 0, {}, {0, 0, 1});
    c.expect("upside down", [](const std::vector<Pose>& p) { return p[0].z[2]; }, -1.0);
    c.expect("height", originOf(0, 2), 10.0);
  }
  {
    // A key 10 wide centred in a slot between two jaws that are 40 apart, each free to slide: one equation over three bodies.
    Case& c = begin("18 centre of one between two", {pose({3, 0, 0}), pose({-12, 0, 0}), pose({31, 0, 0})}, 2, Oracle::None);
    for (int k = 0; k < 3; ++k) {
      c.add(Kind::Parallel, ground, {}, {1, 0, 0}, k, {}, {1, 0, 0});
      c.add(Kind::OnLine, ground, {0, 0, 0}, {1, 0, 0}, k, {}, {1, 0, 0});
      c.add(Kind::Perpendicular, ground, {}, {0, 0, 1}, k, {}, {0, 1, 0});
    }
    Equation e;
    e.kind = Kind::MidPlane;
    e.a = 0;
    e.a2 = 0;
    e.b = 1;
    e.b2 = 2;
    e.pointA = c.at(0, {0, 0, 0});
    e.pointA2 = c.at(0, {10, 0, 0});
    e.pointB = c.at(1, {0, 0, 0});
    e.pointB2 = c.at(2, {0, 0, 0});
    e.directionB = c.along(1, {1, 0, 0});
    c.constraints.push_back({static_cast<std::uint32_t>(c.constraints.size() + 1), {e}});
    c.expect("in the middle", [](const std::vector<Pose>& p) { return p[0].origin[0] + 5.0 - (p[1].origin[0] + p[2].origin[0]) / 2.0; }, 0.0);
    // 1.5 to make up, each of the three giving way as little as possible: the key by 1, the jaws by half as much each.
    c.expect("key", originOf(0, 0), 4.0);
    c.expect("first jaw", originOf(1, 0), -12.5);
  }
  {
    Case& c = begin("19 turned by a signed angle about an axis", {pose({10, 10, 10})}, 5, Oracle::None);
    Equation e;
    e.kind = Kind::Turn;
    e.a = ground;
    e.b = 0;
    e.directionA = {1, 0, 0};
    e.directionB = c.along(0, {1, 0, 0});
    e.directionC = {0, 0, 1};
    e.value = -40.0 * pi / 180.0;
    c.constraints.push_back({1, {e}});
    c.expect("angle", [](const std::vector<Pose>& p) { return std::atan2(p[0].x[1], p[0].x[0]) * 180.0 / pi; }, -40.0);
    c.expect("not tipped", [](const std::vector<Pose>& p) { return p[0].z[2]; }, 1.0);
  }
  {
    // Two bars of 30 and 20 on pivots 100 apart cannot meet.
    Case& c = begin("20 bars too short to meet", {pose({0, 0, 0}), pose({100, 0, 0}, {0, 0, 1}, 180.0)}, 2, Oracle::None);
    c.planar(0, 0.0);
    c.planar(1, 0.0);
    c.pin(ground, {0, 0, 0}, 0, {0, 0, 0});
    c.pin(ground, {100, 0, 0}, 1, {0, 0, 0});
    c.pin(0, {30, 0, 0}, 1, {20, 0, 0});
    // The pin that cannot close, and the two it shares the gap with.
    c.conflicting = {5, 6, 7};
    c.expect("first bar on its pivot", [](const std::vector<Pose>& p) { return norm(p[0].origin); }, 0.0);
  }
  {
    Case& c = begin("21 brought from 3 m away, turned 170 degrees", {pose({2900.0, -800.0, 400.0}, {1.0, -2.0, 0.5}, 170.0)}, 0, Oracle::Reported);
    c.fixture(0, ground, {5.0, 0.0, 10.0});
    c.expect("x", originOf(0, 0), 5.0);
    c.expect("y", originOf(0, 1), 0.0);
    c.expect("z", originOf(0, 2), 10.0);
    // It arrives nearly upside down, and the corner takes it that way as well as the other.
    c.expect("flat", [](const std::vector<Pose>& p) { return std::abs(p[0].z[2]); }, 1.0);
  }
  {
    Case& c = begin("22 welded: a point, an axis and a direction", {pose({-5.0, 12.0, 3.0}, {3.0, 1.0, 2.0}, 75.0)}, 0);
    c.add(Kind::Coincident, ground, {7, 8, 9}, {0, 0, 1}, 0, {}, {0, 0, 1});
    c.add(Kind::Parallel, ground, {}, {0, 0, 1}, 0, {}, {0, 0, 1});
    c.add(Kind::Perpendicular, ground, {}, {0, 1, 0}, 0, {}, {1, 0, 0});
    c.expect("x", originOf(0, 0), 7.0);
    c.expect("z", originOf(0, 2), 9.0);
    c.expect("axis", [](const std::vector<Pose>& p) { return p[0].z[2]; }, 1.0);
    c.expect("direction", [](const std::vector<Pose>& p) { return std::abs(p[0].x[0]); }, 1.0);
  }
  return all;
}

}  // namespace

TEST_CASE("the solver of assemblies agrees with poses worked out by hand, and with SolveSpace's solver on emulated bodies") {
  std::ofstream report(reportPath("assembly-corpus.txt"));
  report << "case | in-house: outcome, dof, ms | SolveSpace on emulated bodies: result, dof, ms, agrees\n";
  int compared = 0;
  int agreed = 0;
  int own = 0;
  for (const Case& c : corpus()) {
    INFO(c.name);
    const auto since = std::chrono::steady_clock::now();
    const Solution solution = model::assembly::solve(problemOf(c), Options{});
    const double seconds = std::chrono::duration<double>(std::chrono::steady_clock::now() - since).count();
    CHECK(solution.conflicting == c.conflicting);
    CHECK(solution.unsolved.empty());
    CHECK(solution.solved == c.conflicting.empty());
    CHECK(!solution.timedOut);
    REQUIRE(solution.analysed);
    if (c.conflicting.empty()) {
      CHECK(solution.dof == c.dof);
      CHECK(solution.redundant == c.redundant);
    }
    for (const Expected& e : c.expected) {
      INFO(e.what);
      CHECK_THAT(e.measure(solution.poses), WithinAbs(e.value, 1e-6));
    }
    ++own;
    report << c.name << " | " << (solution.solved ? "solved" : "conflicting") << ", " << solution.dof << ", " << seconds * 1000.0 << " | ";
    if (c.oracle == Oracle::None) {
      report << "not compared\n";
      continue;
    }
    Emulation emulation(c);
    const Emulated other = emulation.solve();
    REQUIRE(other.translated);
    bool agrees = other.result == SLVS_RESULT_OKAY;
    for (const Expected& e : c.expected) {
      agrees = agrees && std::abs(e.measure(other.poses) - e.value) < 1e-5;
    }
    agrees = agrees && other.dof == c.dof;
    report << other.result << ", " << other.dof << ", " << other.seconds * 1000.0 << ", " << (agrees ? "yes" : "no") << "\n";
    ++compared;
    agreed += agrees ? 1 : 0;
    if (c.oracle == Oracle::Required) {
      CHECK(other.result == SLVS_RESULT_OKAY);
      CHECK(other.dof == solution.dof);
      for (const Expected& e : c.expected) {
        INFO("SolveSpace's solver: " << e.what);
        CHECK_THAT(e.measure(other.poses), WithinAbs(e.value, 1e-5));
      }
    }
  }
  report << own << " cases solved in-house as worked out by hand; " << agreed << " of " << compared << " compared agree with SolveSpace's solver\n";
  CHECK(own >= 20);
}

namespace {

// A row of bricks on a plate as an assembly makes it: touch, align, distance to the one before.
Problem rowOf(int count, bool conflict) {
  Problem problem;
  problem.scale = 16.0 * count;
  std::uint32_t id = 0;
  const auto planes = [&](int a, const Vec3& pa, const Vec3& na, int b, const Vec3& pb, const Vec3& nb, double value, double sign) {
    Equation parallel;
    parallel.kind = Kind::Parallel;
    parallel.a = a;
    parallel.b = b;
    parallel.directionA = na;
    parallel.directionB = nb;
    parallel.sign = sign;
    Equation on;
    on.kind = Kind::OnPlane;
    on.a = a;
    on.b = b;
    on.pointA = pa;
    on.directionA = na;
    on.pointB = pb;
    on.value = value;
    problem.constraints.push_back({++id, {parallel, on}});
  };
  for (int k = 0; k < count; ++k) {
    const Vec3 origin{3.0 + 16.0 * k, 4.0, 59.0};
    problem.poses.push_back(pose(origin));
    problem.weights.push_back(1.0);
    planes(ground, {0, 0, 10}, {0, 0, 1}, k, origin, {0, 0, -1}, 0.0, -1.0);
    planes(ground, {0, 0, 0}, {0, -1, 0}, k, origin, {0, -1, 0}, 0.0, 1.0);
    if (k == 0) {
      planes(ground, {0, 0, 0}, {1, 0, 0}, k, origin, {-1, 0, 0}, 5.0, -1.0);
    } else {
      const Vec3 before{3.0 + 16.0 * (k - 1) + 10.0, 4.0, 59.0};
      planes(k - 1, before, {1, 0, 0}, k, origin, {-1, 0, 0}, 5.0, -1.0);
    }
  }
  if (conflict) {
    const Vec3 last{3.0 + 16.0 * (count - 1) + 10.0, 4.0, 59.0};
    planes(ground, {16.0 * count + 100.0, 0, 0}, {1, 0, 0}, count - 1, last, {1, 0, 0}, -3.0, 1.0);
  }
  return problem;
}

double timed(const Problem& problem, const Options& options, Solution& solution) {
  const auto since = std::chrono::steady_clock::now();
  solution = model::assembly::solve(problem, options);
  return std::chrono::duration<double>(std::chrono::steady_clock::now() - since).count();
}

}  // namespace

TEST_CASE("forty components tied in one chain are solved and analysed, with or without a constraint at odds, in bounded time") {
  std::ofstream report(reportPath("assembly-timing.txt"));
  report << "bricks | constraints | solve + analysis, s | with one distance at odds, s (sanitizers, no optimisation)\n";
  for (const int count : {10, 20, 40}) {
    INFO(count << " bricks");
    Options options;
    options.seconds = 60.0;
    Solution sound;
    const double plain = timed(rowOf(count, false), options, sound);
    CHECK(sound.solved);
    CHECK(sound.analysed);
    CHECK(sound.dof == 0);
    CHECK(sound.redundant.empty());
    CHECK_THAT(sound.poses.back().origin[0], WithinAbs(5.0 + 15.0 * (count - 1), 1e-8));
    CHECK_THAT(sound.poses.back().origin[2], WithinAbs(10.0, 1e-8));
    Solution odd;
    const double conflicting = timed(rowOf(count, true), options, odd);
    CHECK(!odd.solved);
    CHECK(odd.unsolved.empty());
    // The distances of the chain and the one that closes it; no touch, no align.
    CHECK(odd.conflicting.size() == static_cast<std::size_t>(count) + 1);
    CHECK(!odd.timedOut);
    CHECK_THAT(odd.poses.back().origin[0], WithinAbs(5.0 + 15.0 * (count - 1), 1e-8));
    report << count << " | " << 3 * count << " | " << plain << " | " << conflicting << "\n";
  }
}

TEST_CASE("an analysis that is too large or out of time is said to be missing, not empty") {
  const Problem problem = rowOf(6, false);
  Options options;
  options.analysedUpTo = 30;
  Solution solution = model::assembly::solve(problem, options);
  CHECK(solution.solved);
  CHECK(!solution.analysed);
  CHECK(solution.tooLarge);
  CHECK(!solution.timedOut);
  CHECK(solution.freedoms.empty());
  CHECK_THAT(solution.poses.back().origin[0], WithinAbs(80.0, 1e-8));

  options = Options{};
  options.seconds = 0.0;
  solution = model::assembly::solve(problem, options);
  CHECK(!solution.solved);
  CHECK(solution.timedOut);
  CHECK(!solution.analysed);
  CHECK(solution.conflicting.empty());
  CHECK(solution.unsolved.size() == 18);
  // Nothing moved: a row half put together would be worse than one left where it was.
  CHECK_THAT(solution.poses.back().origin[0], WithinAbs(3.0 + 16.0 * 5, 1e-12));
}
